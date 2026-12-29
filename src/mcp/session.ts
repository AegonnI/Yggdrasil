import {createHash,randomUUID} from 'node:crypto';
import {open,lstat,realpath,unlink} from 'node:fs/promises';
import {extname,isAbsolute} from 'node:path';
import {readOptional, saveProject} from '../storage.js';
import {decode} from '../persistence.js';
import {reader} from './read.js';
import {change} from './plan.js';
import {reads,writes,argumentsFor} from './tools.js';

export interface Owner {
  choose:(write:boolean)=>Promise<string>;
  approve:(file:string,preview:string)=>Promise<boolean>;
  editorClosed:()=>Promise<boolean>;
}
async function identity(file:string) {
  const stat=await lstat(file,{bigint:true});
  if(!stat.isFile()||stat.nlink!==1n||await realpath(file)!==file)throw Error('UNSAFE_FILE');
  return [stat.dev,stat.ino,stat.size,stat.mtimeNs,stat.ctimeNs].join(':');
}
async function snapshot(file:string){
  const key=await identity(file);
  const raw=await readOptional(file);
  if(!raw||await identity(file)!==key)throw Error('STALE_REVISION');
  const {project,migrated}=decode(raw);
  return {key,raw,project,migrated,revision:createHash('sha256').update(raw).digest('hex'),read:reader(project)};
}
async function unlocked(file:string,held=false){
  for(const name of held?[file+'.lock']:[file+'.lock',file+'.mcp.lock']){
    try {await lstat(name);throw Error('LOCKED');}catch(e:any){if(e.code!=='ENOENT')throw e;}
  }
}
export function session(owner:Owner,write=false){
  const tools=write?[...reads,...writes]:reads;
  let file='', state:Awaited<ReturnType<typeof snapshot>>|undefined;
  let plan:{planId:string;revision:string;expires:number;preview:string;project:ReturnType<typeof decode>['project']}|undefined;
  async function call(name:string,input:unknown){
    if(!write&&writes.some(t=>t.name===name))throw Error('READ_ONLY');
    const a=argumentsFor(tools.find(t=>t.name===name),input);
    if(name==='connect'){
      if(file)throw Error('ALREADY_CONNECTED');
      const path=await owner.choose(write);
      if(!path)throw Error('CANCELLED');
      if(!isAbsolute(path)||extname(path).toLowerCase()!=='.ygg'||path.startsWith('\\\\')||
          (process.platform==='win32'&&path.slice(2).includes(':'))||(await lstat(path)).isSymbolicLink())throw Error('UNSAFE_FILE');
      const selected=await realpath(path);
      if(selected.startsWith('\\\\'))throw Error('UNSAFE_FILE');
      state=await snapshot(selected);file=selected;
    }
    if(!file||!state){
      if(name==='status')return {connected:false,write};
      throw Error('CONNECT_FIRST');
    }
    const edit=name.startsWith('plan_')||name==='apply_plan';
    if(await identity(file)!==state.key){
      plan=undefined;
      if(edit)throw Error('STALE_REVISION');
      // A replacement may be a different project. Require a fresh human selection.
      file='';state=undefined;throw Error('RECONNECT_REQUIRED');
    }
    const {revision,project,migrated}=state;
    if(name==='connect'||name==='status')return {connected:true,revision,write:write&&!migrated,people:project.people.length,schemaVersion:project.schemaVersion,migrated};
    if(!edit)return {revision,...state.read(name,a)};
    if(!write||migrated)throw Error('READ_ONLY');
    if(a.revision!==revision)throw Error('STALE_REVISION');
    if(name!=='apply_plan'){
      plan=undefined;
      const next=JSON.parse(state.raw);
      let result;
      try{result=change(next,name,a);}catch(e){
        if(e instanceof Error&&/^[A-Z_]+$/.test(e.message))throw e;
        throw Error('INVALID_CHANGE');
      }
      const planId=randomUUID(),expires=Date.now()+300000;
      const response={planId,revision,expires,...result};
      const preview=JSON.stringify(response,null,2).replace(/[\u202a-\u202e\u2066-\u2069]/g,c=>'\\u'+c.charCodeAt(0).toString(16));
      if(preview.length>48000)throw Error('DIFF_TOO_LARGE');
      plan={planId,revision,expires,preview,project:next};
      return response;
    }
    const pending=plan;plan=undefined;
    if(!pending||pending.planId!==a.planId||pending.revision!==revision||Date.now()>pending.expires)throw Error('INVALID_PLAN');
    await unlocked(file);
    if(!await owner.editorClosed())throw Error('EDITOR_OPEN');
    if(!await owner.approve(file,pending.preview))throw Error('CANCELLED');
    if(Date.now()>pending.expires)throw Error('INVALID_PLAN');
    await unlocked(file);
    const lock=file+'.mcp.lock';
    const handle=await open(lock,'wx').catch(()=>{throw Error('LOCKED');});
    try{
      const key=state.key, lockKey=await identity(lock);
      const guard=async()=>{
        if(!await owner.editorClosed())throw Error('EDITOR_OPEN');
        await unlocked(file,true);
        if(await identity(lock)!==lockKey)throw Error('LOCKED');
        if(await identity(file)!==key)throw Error('STALE_REVISION');
      };
      await guard();
      const raw=await saveProject(file,pending.project,state.raw,undefined,guard);
      state=undefined;
      const saved=await snapshot(file);
      if(saved.raw!==raw)throw Error('RECHECK_FILE');
      state=saved;
      return {applied:pending.planId,revision:saved.revision};
    }finally{
      await handle.close();
      await unlink(lock);
    }
  }
  return {tools,call};
}
