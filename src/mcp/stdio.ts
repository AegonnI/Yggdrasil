import {existsSync} from 'node:fs';
import {spawn} from 'node:child_process';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {serve} from './protocol.js';

const script=new URL('./owner.ps1',import.meta.url);
const ownerFile=fileURLToPath(existsSync(script)?script:new URL('../../scripts/mcp-owner.ps1',import.meta.url));
function local(action:string,data:object={}):Promise<string>{
  return new Promise((resolve,reject)=>{
    const child=spawn(join(process.env.SystemRoot!,'System32','WindowsPowerShell','v1.0','powershell.exe'),
      ['-WindowStyle','Hidden','-NoProfile','-NonInteractive','-STA','-ExecutionPolicy','Bypass','-File',ownerFile,action],
      {windowsHide:false,stdio:['pipe','pipe','ignore'],timeout:300000});
    let result='';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data',s=>result+=s);
    child.on('error',reject);
    child.on('close',code=>code===0?resolve(result.trim()):reject(Error('OWNER_DIALOG_FAILED')));
    child.stdin.on('error',reject);
    child.stdin.end(JSON.stringify(data));
  });
}
if(process.argv.slice(2).some(x=>x!=='--write'))throw Error('Only --write is supported');
await serve({
  choose:write=>local('choose',{write}),
  editorClosed:async()=>await local('closed',{pid:process.pid})==='yes',
  approve:async(file,preview)=>await local('approve',{file,preview})==='yes'
},process.argv.includes('--write'));
