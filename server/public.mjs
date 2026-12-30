import { createServer } from 'node:http';
import { appendFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store, hash } from './store.mjs';
import { body, endpoint, file, HttpError, limiter, sameOrigin, send, tokenMatches } from './http.mjs';
import { MAX_PHOTO, cardThumbnail, originalPath, previewPath, removePhoto, savePhoto } from './photos.mjs';
import { ConflictError, previewUrl } from './model.mjs';
import { validatedBatch } from '../dist/usage-data.js';
import { UsageLog } from '../dist/usage-log.js';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const config=JSON.parse(process.env.YGG_RUN ?? '{}');
const port=config.port ?? 4381;
const store=new Store(config.data ?? join(root,'data'));
const usageLog = new UsageLog(join(store.directory, 'diagnostics'));
const diagnosticsPerMember = limiter(5,120_000), diagnosticsGlobal = limiter(30,60_000);
const log = message => appendFileSync(join(store.directory,'server.log'),`${new Date().toISOString()} ${message}\n`);
const site=join(root,'server','web');
const token=() => randomBytes(32).toString('base64url');
const loginLimiter=limiter(35,5*60_000), requestLimiter=limiter(900,60_000), editingLimiter=limiter(20,60_000);
const schema=await readFile(join(root,'index.html'),'utf8');
const html=schema.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/,'')
  .replace('initial-scale=1','initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content')
  .replace('<link rel="stylesheet" href="styles.css">','<link rel="stylesheet" href="styles.css">\n  <link rel="stylesheet" href="/server/web/mobile.css">')
  .replace('src="dist/renderer.js"','src="/server/web/bridge.js"')
  .replace('>Моё семейное дерево</span>','>Family</span>')
  .replace(/Локальный проект · [0-9.]+/,'Иггдрасиль · 0.9.11 / сервер 0.0.4.9');
const guests=new Set(['waiting','revoked']);
const authCookie='ygg_family';
let uploading=false, closing=false;
const sockets=new Set();
const decoding=new AbortController();
function credentials(request) {
  const cookies=request.headers.cookie ?? '';
  return new RegExp(`(?:^|; *)${authCookie}=([A-Za-z0-9_-]{43})(?:;|$)`).exec(cookies)?.[1];
}
function cookie(response,value,origin,maxAge=180*86400) {
  response.setHeader('Set-Cookie',`${authCookie}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${origin.protocol==='https:'?'; Secure':''}`);
}
function status(member) {
  if (!member) return { state:'guest' };
  const state=member.status==='approved'?'approved':guests.has(member.status)?member.status:'guest';
  if (state!=='approved') return { state };
  const pending=store.pending(member.member);
  const publication=store.readOnly.prepare('SELECT MAX(revision) AS revision FROM trees').get().revision ?? 0;
  return { state,profile:member.member,publication,pendingVersion:pending?.version ?? null,proposal:pending?.status ?? store.proposalStatus(member.member) ?? null };
}

const service=createServer({ maxHeaderSize:16*1024, headersTimeout:12_000, requestTimeout:20*60_000, keepAliveTimeout:4000 },endpoint(async (req,res,url)=>{
  const path=url.pathname, open=['GET','HEAD'].includes(req.method);
  if (closing) throw new HttpError(503,'Сервер останавливается.');
  // Funnel is a loopback proxy, so the aggregate limit works even if there is no trustworthy client IP.
  requestLimiter(req.socket.remoteAddress);
  const member=store.session(credentials(req));
  if (open && path==='/assets/yggdrasil.svg') return file(req,res,join(root,'assets','yggdrasil.svg'));
  if (open && path==='/health') return send(res,200,{ alive:true,application:'0.9.11',server:'0.0.4.9' });
  if (open && path==='/') return file(req,res,join(site,'login.html'));
  if (open && path==='/api/session') return send(res,200,status(member));
  if (!open) {
    if (req.method!=='POST') throw new HttpError(405,'Метод недоступен.');
    const origin=sameOrigin(req);
    if (path==='/api/request-access') {
      loginLimiter(req.socket.remoteAddress);
      if (['approved','waiting'].includes(member?.status)) return send(res,200,status(member));
      const payload=await body(req,4096);
      const name=typeof payload?.name==='string' ? payload.name.trim() : '';
      if (!name || name.length>120 || typeof payload.code!=='string' || payload.code.length>200) throw new HttpError(400,'Укажите своё имя и общий код.');
      if (!tokenMatches(hash(payload.code.trim()),config.codeHash)) throw new HttpError(403,'Код не подошёл.');
      const waiting=store.db.prepare("SELECT COUNT(*) AS total FROM sessions WHERE status='waiting' AND expires>?").get(Date.now()).total;
      if (waiting>=100) throw new HttpError(429,'Очередь заявок заполнена. Повторите позже.');
      const secret=token();
      store.petition(secret,name,(req.headers['user-agent'] ?? '').slice(0,240));
      cookie(res,secret,origin); log('Получена заявка на доступ.');
      return send(res,201,{ state:'waiting' });
    }
    if (path==='/api/logout') {
      if (member) store.revoke(member.digest);
      cookie(res,'',origin,0);
      return send(res,200,{ ok:true });
    }
  }
  if (open && path==='/server/web/login.js') return file(req,res,join(site,'login.js'));
  if (open && path==='/server/web/shell.css') return file(req,res,join(site,'shell.css'));
  if (member?.status!=='approved') {
    if (open && path==='/tree') { res.writeHead(303,{ Location:'/' }); return res.end(); }
    throw new HttpError(401,'Требуется подтверждённый доступ.');
  }
  if (open && path==='/tree') {
    res.writeHead(200,{ 'Content-Type':'text/html; charset=utf-8' }); return res.end(req.method==='HEAD'?'':html);
  }
  if (open && (path==='/styles.css' || path==='/world-map.svg')) return file(req,res,join(root,path.slice(1)));
  if (open && /^\/assets\/[\w.\/-]+\.(?:woff2|ttf|svg|png)$/.test(path) && !path.includes('..')) return file(req,res,join(root,path.slice(1)));
  if (open && /^\/dist\/[a-z][a-z-]*\.js$/.test(path) && !['main','storage','recovery','usage-log'].some(name=>path===`/dist/${name}.js`)) return file(req,res,join(root,path.slice(1)));
  if (open && ['/server/web/bridge.js','/server/web/mobile.js','/server/web/mobile.css'].includes(path)) return file(req,res,join(site,path.slice('/server/web/'.length)));
  if (open && path==='/api/workspace') {
    const person=store.db.prepare('SELECT person FROM members WHERE id=?').get(member.member)?.person;
    return send(res,200,{ ...store.treeFor(member.member),person });
  }
  if (!open && path==='/api/diagnostics') {
    diagnosticsPerMember(member.member);
    diagnosticsGlobal('all');
    req.setTimeout(5000, () => { if (!req.complete) req.destroy(); });
    const batch = validatedBatch(await body(req,4096));
    if (!batch) throw new HttpError(400,'Недопустимый формат диагностики.');
    await usageLog.append(batch);
    return send(res,200,{ ok:true });
  }
  if (!open && path==='/api/proposals') {
    editingLimiter(member.member);
    const data=await body(req,32*1024**2);
    if (!Number.isSafeInteger(data?.revision) || !(data.pendingVersion===null || typeof data.pendingVersion==='string')) throw new HttpError(400,'Неверный номер редакции.');
    try { const result=store.submit(member.member,data); log('Сохранено предложение.'); return send(res,200,result); }
    catch(error) {
      if (error instanceof ConflictError) throw error;
      if (error.name==='Error' && !error.code) throw new HttpError(422,error.message);
      throw error;
    }
  }
  if (!open && path==='/api/photos') {
    editingLimiter(member.member);
    if (!store.latest()) throw new HttpError(409,'Сначала администратор должен опубликовать дерево.');
    if (uploading) throw new HttpError(429,'Сейчас обрабатывается другое фото.');
    if (req.headers['content-type']!=='application/octet-stream') throw new HttpError(415,'Ожидался файл изображения.');
    const length=Number(req.headers['content-length']);
    if (!Number.isSafeInteger(length) || length<1 || length>MAX_PHOTO) throw new HttpError(413,'Допустимый размер фото — до 500 МиБ.');
    uploading=true;
    try {
      const id=await savePhoto(store,req,{ owner:member.member,bytes:length,ffmpeg:config.ffmpeg ?? 'ffmpeg',signal:decoding.signal });
      log('Сохранён оригинал фотографии.'); return send(res,201,{ id,dataUrl:previewUrl(id) });
    } finally { uploading=false; }
  }
  const photo=/^\/api\/media\/([a-f\d-]{36})\/(preview|original|thumbnail|motion)$/.exec(path);
  if (open && photo) {
    const [,id,kind]=photo, info=store.canReadPhoto(id,member.member);
    if (!info) throw new HttpError(404,'Фото не найдено.');
    if(kind==='motion'){
      if(!['gif','webm'].includes(info.extension))throw new HttpError(404,'Нет анимации.');
      return file(req,res,originalPath(store,id),{'Content-Type':info.extension==='gif'?'image/gif':'video/webm'});
    }
    if (kind==='original') return file(req,res,originalPath(store,id),{
      'Content-Type':'application/octet-stream','Content-Disposition':`attachment; filename="photo-${id}.${info.extension}"`
    });
    if (kind==='thumbnail') {
      const thumbnail=await cardThumbnail(store,id,config.ffmpeg,decoding.signal);
      return file(req,res,thumbnail,{ 'Content-Type':'image/webp' },true);
    }
    return file(req,res,previewPath(store,id),{ 'Content-Type':'image/png' });
  }
  throw new HttpError(404,'Страница не найдена.');
},log));

service.maxConnections=64;
service.on('connection',socket=>{ sockets.add(socket); socket.on('close',()=>sockets.delete(socket)); });
async function stop() {
  if (closing) return;
  closing=true;
  const drained=new Promise(resolve=>service.close(resolve));
  const timer=setTimeout(()=>{ decoding.abort(); for (const socket of sockets) socket.destroy(); },12_000);
  await drained;
  while (uploading) await new Promise(resolve=>setTimeout(resolve,30));
  clearTimeout(timer); log('Сервер остановлен.'); store.close(); process.exit(0);
}
for (const signal of ['SIGINT','SIGTERM','disconnect']) process.on(signal,()=>void stop());
process.on('message',msg=>{ if (msg==='stop') void stop(); });
for (const {id} of store.db.prepare("SELECT id FROM photos WHERE state='writing'").all()) await removePhoto(store,id);
service.once('error',error=>{ log(`Запуск не удался: ${error.code ?? error.name}`); process.exit(1); });
service.listen(port,'127.0.0.1',()=>{ log(`Сервер запущен на 127.0.0.1:${port}.`); process.send?.({ listening:port }); });
