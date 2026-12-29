import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,readdir,mkdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {newProject,addPerson} from '../dist/domain.js';
import {encode} from '../dist/persistence.js';

if(process.platform!=='win32')throw Error('Windows lock test');
const dist=process.argv[2]?join(process.argv[2],'resources/app/dist'):resolve('dist');
const {session}=await import(pathToFileURL(join(dist,'mcp/session.js')));
await mkdir('artifacts',{recursive:true});
const dir=await mkdtemp(resolve('artifacts/mcp-lock-'));
const file=join(dir,'fixture.ygg'),tree=newProject(),id=addPerson(tree);
const raw=encode(tree);
await writeFile(file,raw,{flag:'wx'});
const api=session({choose:async()=>file,editorClosed:async()=>true,approve:async()=>true},true);
const {revision}=await api.call('connect',{});
const {planId}=await api.call('plan_update_person',{revision,id,given:'Test'});
const code=[
  '$ErrorActionPreference="Stop"',
  '$stream=[IO.File]::Open($env:YGG_FILE,"Open","Read","Read")',
  'try { [Console]::WriteLine("ready");[Console]::Out.Flush();[Console]::In.ReadLine() | Out-Null } finally {$stream.Dispose()}'
].join('\n');
const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(code,'utf16le').toString('base64')],
  {env:{...process.env,YGG_FILE:file},windowsHide:true,timeout:20000});
const exit=once(child,'exit');
try{
  const [buf]=await once(child.stdout,'data');
  assert.match(buf.toString(),/ready/);
  await assert.rejects(api.call('apply_plan',{revision,planId}),/файл занят|EPERM|EBUSY|EACCES/);
  assert.equal(await readFile(file,'utf8'),raw);
  assert.ok(!(await readdir(dir)).some(n=>n.endsWith('.lock')||n.endsWith('.tmp')));
}finally{child.stdin.end('\n');await exit;}
console.log('PASS synthetic MCP update blocked by native Windows file handle, original intact');
