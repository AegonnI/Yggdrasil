import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, basename, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

if (process.platform!=='win32' || process.arch!=='x64') throw new Error('Сборка рассчитана на Windows x64.');
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const application=JSON.parse(await readFile(join(root,'package.json'),'utf8')).version, version='0.0.4.9';
const output=join(root,'release',`Yggdrasil-${application}-server${version}-win-x64-${Date.now()}`);
const server=join(output,'Server'), admin=join(output,'Admin');
const ffmpeg=process.env.YGG_FFMPEG ?? execFileSync('where.exe',['ffmpeg.exe'],{encoding:'utf8'}).trim().split(/\r?\n/)[0];
const codecs=execFileSync(ffmpeg,['-hide_banner','-demuxers'],{encoding:'utf8'});
if (!['jpeg_pipe','png_pipe','webp_pipe'].every(name=>codecs.includes(name))) throw new Error('Нужен FFmpeg с поддержкой JPEG, PNG и WebP.');
const manifest=JSON.stringify({ private:true,type:'module',version,application },null,2);
for (const part of [server,admin]) {
  await mkdir(join(part,'server','web'),{ recursive:true });
  await writeFile(join(part,'package.json'),manifest);
  await cp(join(root,'dist'),join(part,'dist'),{ recursive:true,filter:path=>!['main.js','preload.cjs','mcp'].includes(basename(path)) });
  for (const file of ['model.mjs','store.mjs','photos.mjs','http.mjs']) await cp(join(root,'server',file),join(part,'server',file));
  await cp(join(root,'server','web','shell.css'),join(part,'server','web','shell.css'));
}
await mkdir(join(server,'dist','mcp'),{recursive:true});
for(const f of ['tools','plan','read'])await cp(join(root,'dist','mcp',f+'.js'),join(server,'dist','mcp',f+'.js'));
await cp(join(root,'server','private-mcp.mjs'),join(server,'server','private-mcp.mjs'));
for (const file of ['index.html','styles.css','world-map.svg','assets']) await cp(join(root,file),join(server,file),{ recursive:true });
await cp(join(root,'assets','yggdrasil.svg'),join(admin,'assets','yggdrasil.svg'));
await mkdir(join(server,'runtime'),{ recursive:true });
await cp(process.execPath,join(server,'runtime','node.exe'));
await cp(ffmpeg,join(server,'runtime','ffmpeg.exe'));
await cp(join(dirname(ffmpeg),'ffprobe.exe'),join(server,'runtime','ffprobe.exe'));
for (const file of ['LICENSE','README.txt']) {
  const contents=await readFile(join(dirname(ffmpeg),'..',file)).catch(()=>null);
  if (contents) await writeFile(join(server,'runtime',`FFmpeg-${file}`),contents);
}
await writeFile(join(server,'runtime','Node-runtime.txt'),`Node.js ${process.version}\r\nhttps://nodejs.org/dist/${process.version}/\r\nhttps://github.com/nodejs/node/blob/${process.version}/LICENSE\r\n`);
for (const [part,entry,web] of [[server,'public.mjs',['login.html','login.js','bridge.js','mobile.js','mobile.css']],[admin,'admin.mjs',['admin.html','admin.js']]]) {
  await cp(join(root,'server',entry),join(part,'server',entry));
  for (const file of web) await cp(join(root,'server','web',file),join(part,'server','web',file));
}
for (const file of ['Start-Admin.cmd','Start-Admin.ps1']) await cp(join(root,'server','windows',file),join(admin,file));
await cp(join(root,'docs','SERVER.md'),join(output,'README.md'));
console.log(output);
