import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname } from 'node:path';
import { timingSafeEqual } from 'node:crypto';
import { ConflictError } from './model.mjs';

export class HttpError extends Error {
  constructor(status,message) { super(message); this.status=status; }
}
export const tokenMatches = (a,b) => typeof a==='string' && typeof b==='string' && a.length===b.length
  && Buffer.byteLength(a)===Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a),Buffer.from(b));

export function protect(response) {
  response.setHeader('Cache-Control','no-store');
  response.setHeader('X-Content-Type-Options','nosniff');
  response.setHeader('Referrer-Policy','no-referrer');
  response.setHeader('Cross-Origin-Resource-Policy','same-origin');
  response.setHeader('X-Frame-Options','DENY');
  response.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; font-src 'self'; connect-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
}
export function send(response,status,data) {
  response.writeHead(status,{ 'Content-Type':'application/json; charset=utf-8' }); response.end(JSON.stringify(data));
}
export async function body(request,max=128*1024) {
  if (request.headers['content-type']?.split(';')[0]!=='application/json') throw new HttpError(415,'Ожидался JSON.');
  const parts=[]; let bytes=0;
  if (Number(request.headers['content-length'])>max) throw new HttpError(413,'Запрос слишком велик.');
  for await (const part of request.iterator({ destroyOnReturn:false })) {
    bytes+=part.length;
    if (bytes>max) throw new HttpError(413,'Запрос слишком велик.');
    parts.push(part);
  }
  try { return JSON.parse(Buffer.concat(parts).toString('utf8')); }
  catch { throw new HttpError(400,'Некорректный JSON.'); }
}
export function sameOrigin(request) {
  let origin;
  try { origin=new URL(request.headers.origin); } catch { throw new HttpError(403,'Неверный источник запроса.'); }
  const localHttp=origin.protocol==='http:' && ['127.0.0.1','localhost'].includes(origin.hostname);
  if (origin.host!==request.headers.host || (!localHttp && origin.protocol!=='https:')) throw new HttpError(403,'Неверный источник запроса.');
  return origin;
}
export function endpoint(handler, log) {
  return (req,res) => {
    protect(res);
    Promise.resolve().then(()=>handler(req,res,new URL(req.url,'http://127.0.0.1'))).catch(error=>{
      if (res.headersSent) { res.destroy(); return; }
      if (req.aborted || res.destroyed) return;
      const status=error instanceof HttpError ? error.status : error instanceof ConflictError ? 409 : 500;
      if (status===500) log?.('Ошибка обработчика: '+(error.code ?? error.name));
      if (!req.complete) res.setHeader('Connection','close');
      send(res,status,{ error:status===500?'Внутренняя ошибка сервера. Проверьте журнал.':error.message });
    });
  };
}
const types={ '.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8',
  '.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.woff2':'font/woff2', '.ttf':'font/ttf', '.png':'image/png' };
export async function file(request,response,path,headers={},revalidate=false) {
  const info=await stat(path).catch(()=>null);
  if (!info?.isFile()) throw new HttpError(404,'Файл не найден.');
  if (revalidate) {
    const tag=`"${info.size.toString(16)}-${Math.trunc(info.mtimeMs).toString(16)}"`;
    response.setHeader('Cache-Control','private, no-cache');
    response.setHeader('Vary','Cookie');
    response.setHeader('ETag',tag);
    if (request.headers['if-none-match']===tag) { response.writeHead(304); response.end(); return; }
  }
  response.writeHead(200,{ 'Content-Type':types[extname(path)] ?? 'application/octet-stream','Content-Length':info.size,...headers });
  if (request.method==='HEAD') { response.end(); return; }
  const stream=createReadStream(path);
  response.on('close',()=>stream.destroy());
  stream.on('error',()=>response.destroy());
  stream.pipe(response);
}

export function limiter(limit,windowMs) {
  const seen=new Map();
  return key=>{
    const now=Date.now();
    if (seen.size>2048) for (const [key,item] of seen) if (item.until<=now) seen.delete(key);
    const old=seen.get(key);
    const item=old && old.until>now ? old : { count:0, until:now+windowMs };
    if (!old && seen.size>=4096) throw new HttpError(429,'Слишком много запросов. Попробуйте позже.');
    if (++item.count>limit) throw new HttpError(429,'Слишком много запросов. Попробуйте позже.');
    seen.set(key,item);
  };
}
