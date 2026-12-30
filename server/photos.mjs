import { createReadStream, createWriteStream } from 'node:fs';
import { open, rename, stat, statfs, unlink } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {dirname} from 'node:path';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { HttpError } from './http.mjs';

export const MAX_PHOTO=500*1024*1024;
const formats={ gif:['gif','gif'],webm:['matroska',null], jpg:['jpeg_pipe','mjpeg'], png:['png_pipe','png'], webp:['webp_pipe','webp'] };
export const originalPath=(store,id)=>join(store.pictures,`${id}.original`);
export const previewPath=(store,id)=>join(store.pictures,`${id}.png`);
const thumbnailPath=(store,id)=>join(store.pictures,`${id}.card.webp`);
const thumbnailJobs=new Map(), thumbnailQueue=[];
let thumbnailsRunning=0;

function boundedBytes(max,onEnd) {
  let total=0;
  return new Transform({ transform(chunk,_encoding,callback) {
    total+=chunk.length;
    callback(total>max ? new HttpError(413,'Превышен лимит размера файла.') : null,chunk);
  }, flush(callback) { callback(onEnd?.(total)); } });
}

async function format(path) {
  const fd=await open(path,'r');
  const bytes=Buffer.alloc(12);
  try { await fd.read(bytes,0,bytes.length,0); } finally { await fd.close(); }
  if (['GIF87a','GIF89a'].includes(bytes.toString('ascii',0,6))) return 'gif';
  if(bytes.readUInt32BE(0)===0x1a45dfa3)return 'webm';
  if (bytes.subarray(0,3).equals(Buffer.from([0xff,0xd8,0xff]))) return 'jpg';
  if (bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return 'png';
  if (bytes.toString('ascii',0,4)==='RIFF' && bytes.toString('ascii',8,12)==='WEBP') return 'webp';
}

async function makePreview(input,output,kind,ffmpeg,signal,thumbnail=false) {
  const [mux,codec]=formats[kind];
  const limit=thumbnail ? 512 : 1800;
  const worker=spawn(ffmpeg,['-hide_banner','-loglevel','error','-xerror','-max_alloc','268435456',
    '-protocol_whitelist','pipe','-f',mux,...(codec?['-c:v',codec]:[]),'-threads','1','-max_pixels','100000000',
    '-i','pipe:0','-map','0:v:0','-map_metadata','-1','-frames:v','1','-filter_threads','1',
    '-vf',`scale='min(${limit},iw)':'min(${limit},ih)':force_original_aspect_ratio=decrease`,'-threads','1','-f','image2pipe',
    ...(thumbnail ? ['-c:v','libwebp','-quality','82'] : ['-c:v','png']),'pipe:1'],
  { windowsHide:true, stdio:['pipe','pipe','ignore'], signal });
  const finish=new Promise((resolve,reject)=>{
    worker.once('error',reject);
    worker.once('close',code=>code===0 ? resolve() : reject(new Error('Ошибка декодирования.')));
  });
  const timeout=setTimeout(()=>worker.kill(),45_000);
  try {
    const feeding=pipeline(createReadStream(input),worker.stdin).catch(error=>{
      // The decoder can close input after the first frame.
      if (!['EPIPE','ERR_STREAM_PREMATURE_CLOSE'].includes(error.code)) throw error;
    });
    const preview=pipeline(worker.stdout,boundedBytes(20*1024**2,bytes=>bytes===0 ? new Error('Пустое превью.') : undefined),createWriteStream(output,{ flags:'wx' }));
    await Promise.all([feeding,preview,finish]);
  } catch(error) {
    worker.kill(); await finish.catch(()=>{});
    if (error.code==='ENOENT') throw new HttpError(503,'На сервере недоступен обработчик фотографий FFmpeg.');
    throw new HttpError(422,'Изображение не читается или превышает лимит декодирования (100 Мп, 45 секунд).');
  } finally { clearTimeout(timeout); }
}

function runThumbnailQueue() {
  while (thumbnailsRunning<3 && thumbnailQueue.length) {
    const job=thumbnailQueue.shift(); thumbnailsRunning++;
    void job().finally(()=>{ thumbnailsRunning--; runThumbnailQueue(); });
  }
}

export async function cardThumbnail(store,id,ffmpeg,signal) {
  const output=thumbnailPath(store,id);
  if ((await stat(output).catch(()=>null))?.isFile()) return output;
  if (thumbnailJobs.has(output)) return thumbnailJobs.get(output);
  if (thumbnailQueue.length>=64) throw new HttpError(503,'Превью пока недоступно.');
  const input=previewPath(store,id), temporary=`${output}.${randomUUID()}.part`;
  const task=new Promise((resolve,reject)=>{
    thumbnailQueue.push(async ()=>{
      try {
        if (!(await stat(input).catch(()=>null))?.isFile()) throw new HttpError(404,'Превью не найдено.');
        await makePreview(input,temporary,'png',ffmpeg,signal,true);
        await rename(temporary,output); resolve(output);
      } catch (error) { await unlink(temporary).catch(()=>{}); reject(error); }
      finally { thumbnailJobs.delete(output); }
    });
  });
  thumbnailJobs.set(output,task); runThumbnailQueue();
  return task;
}

export async function savePhoto(store,stream,{ owner=null,bytes,ffmpeg,signal,imported=false }) {
  if (!Number.isSafeInteger(bytes) || bytes<1 || bytes>MAX_PHOTO) throw new HttpError(413,'Допустимый размер фотографии — до 500 МиБ.');
  const space=await statfs(store.pictures).catch(()=>null);
  if (space && space.bavail*space.bsize<bytes+512*1024**2) throw new HttpError(507,'На диске недостаточно свободного места.');
  const id=randomUUID(), original=originalPath(store,id), rendered=previewPath(store,id), temporary=`${original}.part`;
  try { store.reservePhoto(id,owner,bytes,'bin'); }
  catch(error) { throw new HttpError(413,error.message); }
  try {
    await pipeline(stream,boundedBytes(bytes,total=>total!==bytes ? new Error('Размер файла не совпал.') : undefined),createWriteStream(temporary,{ flags:'wx' }),{ signal });
    const kind=await format(temporary);
    if(kind==='gif'||kind==='webm'){
      if(bytes>20*1024**2)throw new HttpError(413,'Максимум 20 МиБ.');
      const probe=dirname(ffmpeg)==='.'?'ffprobe':join(dirname(ffmpeg),process.platform==='win32'?'ffprobe.exe':'ffprobe');
      try{
        const {stdout}=await promisify(execFile)(probe,['-v','error','-protocol_whitelist','file','-max_alloc','134217728',
          '-f',formats[kind][0],'-show_entries','stream=codec_name,codec_type,width,height:format=duration','-of','json',temporary],
          {windowsHide:true,timeout:12000,maxBuffer:64000,signal});
        const info=JSON.parse(stdout), v=info.streams.find(x=>x.codec_type==='video');
        if(!v||!(v.width>0&&v.height>0)||Math.max(v.width,v.height)>1920||v.width*v.height>2073600||
           (kind==='webm'&&(!['vp8','vp9'].includes(v.codec_name)||!(+info.format.duration>0&&+info.format.duration<=30))))throw Error();
      }catch{throw new HttpError(415,'Проверьте размер и формат GIF или WebM (VP8/VP9 до 30 с).');}
    }
    if (kind) {
      try { await makePreview(temporary,rendered,kind,ffmpeg,signal); }
      catch(error) { if (!imported || kind==='gif'||kind==='webm'||error.status===503) throw error; await unlink(rendered).catch(()=>{}); }
    } else if (!imported) throw new HttpError(415,'Поддерживаются JPEG, PNG, GIF, WebP и WebM.');
    await rename(temporary,original);
    store.db.prepare('UPDATE photos SET extension=? WHERE id=?').run(kind ?? 'bin',id);
    store.readyPhoto(id);
    return id;
  } catch(error) {
    await Promise.all([temporary,original,rendered].map(path=>unlink(path).catch(()=>{})));
    store.forgetPhoto(id);
    throw error;
  }
}

export async function removePhoto(store,id) {
  await Promise.all([originalPath(store,id),`${originalPath(store,id)}.part`,previewPath(store,id),thumbnailPath(store,id)].map(path=>unlink(path).catch(error=>{
    if (error.code!=='ENOENT') throw error;
  })));
  store.forgetPhoto(id);
}
