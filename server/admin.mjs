import { createServer } from 'node:http';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { open, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { randomBytes } from 'node:crypto';
import { fork, spawn } from 'node:child_process';
import { dirname, extname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decode } from '../dist/persistence.js';
import { Store, hash } from './store.mjs';
import { body, endpoint, file, HttpError, sameOrigin, send, tokenMatches } from './http.mjs';
import { previewPath, removePhoto, savePhoto } from './photos.mjs';
import { ConflictError, previewUrl } from './model.mjs';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const adminDirectory=resolve(process.env.YGG_ADMIN_DIR ?? join(root,'..','Admin'));
const data=resolve(process.env.YGG_DATA_DIR ?? join(root,'data'));
const accessFile=join(adminDirectory,'admin-access.json');
const controlKey=join(adminDirectory,'.env');
const adminPort=Number(process.env.YGG_ADMIN_PORT ?? 4383), port=Number(process.env.YGG_PORT ?? 4381);
const ffmpeg=process.env.YGG_FFMPEG ?? (existsSync(join(root,'runtime','ffmpeg.exe')) ? join(root,'runtime','ffmpeg.exe') : 'ffmpeg');
if (![port,adminPort].every(p=>Number.isInteger(p) && p>=1024 && p<=65535) || port===adminPort) throw new Error('Задайте два разных порта от 1024 до 65535.');
mkdirSync(adminDirectory,{ recursive:true }); mkdirSync(data,{ recursive:true });
const logPath=join(data,'server.log');
const log=message=>appendFileSync(logPath,`${new Date().toISOString()} ${message}\n`);
const key=()=>randomBytes(32).toString('base64url');
const authorization=key();
let store, child, importing=false, phase='stopped', lastExit=null, closing=false;
const status=()=>({ phase,port,pid:child?.pid ?? null, lastExit,importing });
function familyCodeHash() {
  if (!existsSync(controlKey)) writeFileSync(controlKey,`YGG_FAMILY_CODE=${key()}\n`,{ flag:'wx',mode:0o600 });
  const value=/^YGG_FAMILY_CODE=([A-Za-z0-9_-]{24,128})\r?$/m.exec(readFileSync(controlKey,'utf8'))?.[1];
  if (!value) throw new HttpError(400,'В .env нужен YGG_FAMILY_CODE из 24–128 латинских букв, цифр, дефисов или подчёркиваний.');
  return hash(value);
}
function start() {
  if (phase!=='stopped' || importing) throw new HttpError(409,'Дождитесь завершения текущей операции.');
  const codeHash=familyCodeHash();
  phase='starting'; lastExit=null;
  const running=child=fork(process.env.YGG_PUBLIC_SCRIPT ?? join(root,'server','public.mjs'),[],{ cwd:root,windowsHide:true,
    env:{ ...process.env,YGG_RUN:JSON.stringify({ port,data,ffmpeg,codeHash }) },stdio:['ignore','ignore','pipe','ipc'] });
  running.stderr.setEncoding('utf8').on('data',chunk=>log(`Процесс сервера: ${chunk.trim().slice(0,2000)}`));
  running.on('message',msg=>{
    if (child!==running || msg?.listening!==port) return;
    if (phase==='starting') phase='running';
    else if (phase==='stopping' && running.connected) running.send('stop');
  });
  running.once('error',error=>{ log(`Не удалось запустить процесс: ${error.code ?? error.name}`); stopped(null); });
  running.once('exit',(code,signal)=>{ if (code!==0) log(`Процесс сервера завершился: ${code ?? signal}.`); stopped(code ?? signal); });
  const timeout=setTimeout(()=>{ if (child===running && phase==='starting') { log('Сервер не подтвердил запуск.'); running.kill(); } },15_000);
  function stopped(result) {
    clearTimeout(timeout);
    if (child===running) { lastExit=result; child=undefined; phase='stopped'; }
  }
}
function stop() {
  if (!child || phase==='stopping') return;
  const running=child;
  phase='stopping';
  if (running.connected) running.send('stop',error=>{ if (error) log('Не удалось передать запрос остановки.'); });
  const timeout=setTimeout(()=>{ if (child===running) { log('Процесс не завершил остановку вовремя.'); running.kill(); } },26_000);
  running.once('exit',()=>clearTimeout(timeout));
}
async function replaceProject(source) {
  if (phase!=='stopped' || importing) throw new HttpError(409,'Остановите сервер перед заменой проекта.');
  if (typeof source!=='string' || !isAbsolute(source) || source.startsWith('\\') || extname(source).toLowerCase()!=='.ygg') throw new HttpError(400,'Укажите полный путь к локальному файлу .ygg.');
  importing=true;
  const files=[];
  try {
    const info=await stat(source).catch(()=>null);
    if (!info?.isFile() || info.size>450*1024**2) throw new HttpError(400,'Нужен читаемый файл .ygg размером до 450 МиБ.');
    const originalBytes=await readFile(source);
    if (originalBytes.length>450*1024**2) throw new HttpError(400,'Файл превышает 450 МиБ.');
    let project;
    try { ({project}=decode(new TextDecoder('utf8',{fatal:true}).decode(originalBytes))); } catch (error) { throw new HttpError(422,error.message); }
    const copy=join(adminDirectory,'backups');
    mkdirSync(copy,{ recursive:true });
    if (store.latest()) {
      const latest=store.latest();
      writeFileSync(join(copy,`revision-${latest.revision}-${Date.now()}.json`),latest.project,{ flag:'wx' });
    }
    await writeFile(join(copy,`import-${Date.now()}-${key().slice(0,8)}.ygg`),originalBytes,{ flag:'wx' });
    const mediaIds=new Map();
    for (const photo of project.media) {
      const raw=photo.dataUrl.slice(photo.dataUrl.indexOf(',')+1), binary=Buffer.from(raw,'base64');
      const id=await savePhoto(store,Readable.from([binary]),{ bytes:binary.length,ffmpeg,imported:true });
      delete photo.poster;
      if(['gif','webm'].includes(store.photo(id)?.extension))photo.motion=store.photo(id).extension;
      files.push(id); mediaIds.set(photo.id,id); photo.id=id; photo.dataUrl=previewUrl(id);
    }
    for (const person of project.people) if (person.portraitId) person.portraitId=mediaIds.get(person.portraitId);
    const result=store.transaction(()=>{
      const old=store.latest();
      const revision=store.publish(project);
      if (old && JSON.parse(old.project).id!==project.id) store.db.exec("UPDATE sessions SET status='revoked' WHERE status IN ('approved','waiting'); UPDATE proposals SET status='rejected' WHERE status='pending';");
      return revision;
    });
    log(`Проект опубликован. Ревизия ${result}, карточек ${project.people.length}.`);
    return { revision:result, people:project.people.length };
  } catch (error) {
    for (const id of files) await removePhoto(store,id);
    throw error;
  } finally { importing=false; }
}
async function recentLog() {
  const fd=await open(logPath,'r').catch(()=>null);
  if (!fd) return '';
  try {
    const { size }=await fd.stat(), pointer=Math.max(0,size-256*1024), bytes=Buffer.alloc(size-pointer);
    const { bytesRead }=await fd.read(bytes,0,bytes.length,pointer);
    return bytes.subarray(0,bytesRead).toString('utf8');
  } finally { await fd.close(); }
}

const web=join(root,'server','web');
const service=createServer({ maxHeaderSize:12*1024 },endpoint(async(req,res,url)=>{
  if (req.headers.host!==`127.0.0.1:${adminPort}`) throw new HttpError(403,'Панель доступна по локальному адресу.');
  if (req.method==='GET' && url.pathname==='/assets/yggdrasil.svg') return file(req,res,join(root,'assets','yggdrasil.svg'));
  if (req.method==='GET' && url.pathname==='/') return file(req,res,join(web,'admin.html'));
  if (req.method==='GET' && ['/admin.js','/shell.css'].includes(url.pathname)) return file(req,res,join(web,url.pathname.slice(1)));
  if (!tokenMatches(req.headers.authorization,`Bearer ${authorization}`)) throw new HttpError(401,'Откройте админку через launcher.');
  if (req.method==='GET') {
    if (url.pathname==='/api/status') {
      const latest=store.latest();
      return send(res,200,{ ...status(),revision:latest?.revision ?? null });
    }
    if (url.pathname==='/api/sessions') {
      const tree=JSON.parse(store.latest()?.project ?? '{"people":[]}');
      const people=tree.people.map(p=>({ id:p.id,name:p.names.display || [p.names.family,p.names.given,p.names.patronymic].filter(Boolean).join(' ') || p.id }));
      return send(res,200,{ people, sessions:store.sessions() });
    }
    if (url.pathname==='/api/proposals') return send(res,200,store.proposals());
    if (url.pathname==='/api/proposal') return send(res,200,store.proposal(url.searchParams.get('id')));
    if (url.pathname==='/api/log') return send(res,200,{ log:await recentLog() });
    if (url.pathname==='/api/photo-preview') {
      const id=url.searchParams.get('id');
      if (!id || !/^[a-f\d-]{36}$/.test(id) || !store.photo(id)) throw new HttpError(404,'Фото не найдено.');
      return file(req,res,previewPath(store,id));
    }
  } else if (req.method==='POST') {
    sameOrigin(req);
    const payload=await body(req);
    if (url.pathname==='/api/start') start();
    else if (url.pathname==='/api/stop') stop();
    else if (url.pathname==='/api/import') return send(res,200,await replaceProject(payload?.path));
    else if (url.pathname==='/api/approve-session') store.approveSession(payload?.id,payload?.person);
    else if (url.pathname==='/api/revoke-session') store.revoke(payload?.id);
    else if (url.pathname==='/api/decide') {
      if (typeof payload?.accept!=='boolean') throw new HttpError(400,'Укажите решение.');
      try { store.decide(payload.id,payload.version,payload.accept); }
      catch (error) { if (error instanceof ConflictError) throw error; throw new HttpError(422,'После применения нарушаются связи или данные проекта.'); }
    } else if (url.pathname==='/api/rotate-code') {
      if (phase!=='stopped') throw new HttpError(409,'Остановите сервер перед сменой кода.');
      writeFileSync(controlKey,`YGG_FAMILY_CODE=${key()}\n`,{ mode:0o600 });
      store.db.exec("UPDATE sessions SET status='revoked' WHERE status='waiting';");
      log('Общий код заменён.');
    } else throw new HttpError(404,'Операция не найдена.');
    return send(res,200,status());
  }
  throw new HttpError(404,'Операция не найдена.');
},log));

service.once('error',error=>{ console.error(`Панель не запущена: ${error.code ?? error.name}`); process.exitCode=1; });
service.listen(adminPort,'127.0.0.1',()=>{
  store=new Store(data,true);
  familyCodeHash();
  writeFileSync(accessFile,JSON.stringify({ schemaVersion:1,url:`http://127.0.0.1:${adminPort}/#${authorization}` }),{ mode:0o600 });
  console.log(`Админка слушает 127.0.0.1:${adminPort}.`);
  if (process.argv.includes('--start')) start();
  if (process.platform==='win32' && !process.argv.includes('--no-browser')) {
    const browser=spawn('rundll32.exe',['url.dll,FileProtocolHandler',`http://127.0.0.1:${adminPort}/#${authorization}`],{ windowsHide:true,stdio:'ignore' });
    browser.on('error',()=>{});
  }
});
async function shutdown() {
  if (closing) return;
  closing=true;
  const running=child;
  if (running) {
    const finish=new Promise(resolve=>running.once('exit',resolve)); stop();
    const timeout=setTimeout(()=>running.kill(),25_000);
    await finish; clearTimeout(timeout);
  }
  await unlink(accessFile).catch(()=>{});
  service.close(); store?.close(); process.exit(0);
}
for (const signal of ['SIGINT','SIGTERM']) process.on(signal,()=>void shutdown());
