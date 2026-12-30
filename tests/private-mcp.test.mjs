import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {once} from 'node:events';
import {Store} from '../server/store.mjs';
import {newProject,addPerson} from '../dist/domain.js';
const {issue,revoke,privateMcp}=await import(process.env.YGG_SERVER_PACKAGE?pathToFileURL(resolve(process.env.YGG_SERVER_PACKAGE,'Server/server/private-mcp.mjs')).href:'../server/private-mcp.mjs');
test('private MCP scope, read-only, proposals, stale changes, revocation and restart',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'ygg-mcp-')),admin=new Store(dir,true);
 const p=newProject(),id=addPerson(p);p.people[0].names.given='Лада';admin.publish(p);
 admin.db.prepare('INSERT INTO members VALUES (?,?,?)').run('member',id,'Тест');
 assert.throws(()=>privateMcp(dir));
 let grant=issue(dir),server=privateMcp(dir);
 async function listen(){server.listen(0,'127.0.0.1');await once(server,'listening');}
 async function close(){server.close();await once(server,'close');}
 await listen();
 const request=(method,params={},token=grant.token)=>fetch('http://127.0.0.1:'+server.address().port+'/mcp',{method:'POST',
 headers:{'Content-Type':'application/json',Accept:'application/json, text/event-stream',...token?{Authorization:'Bearer '+token}:{}},
 body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
 const rpc=async(method,params)=>(await (await request(method,params)).json()).result;
 const call=(name,args)=>rpc('tools/call',{name,arguments:args});
 try{
  assert.equal((await request('tools/list',{},'')).status,401);
  assert.equal((await rpc('initialize',{protocolVersion:'2025-06-18'})).serverInfo.version,'0.0.4.9');
  assert.equal((await rpc('tools/list')).tools.some(x=>x.name==='submit_plan'),false);
  assert.equal((await call('search_people',{query:'лада'})).structuredContent.rows[0].id,id);
  const fields={revision:'1',id,given:'Веста'};
  assert.ok((await call('plan_update_person',fields)).isError);
  const old=grant.token;revoke(dir);grant=issue(dir,'member');
  assert.equal((await request('tools/list',{},old)).status,401);
  const make=async revision=>(await call('plan_update_person',{...fields,revision})).structuredContent;
  const first=await make('1');admin.publish(p);
  assert.ok((await call('submit_plan',{revision:'1',planId:first.planId})).isError);
  const plan=await make('2');
  const results=await Promise.all([1,2].map(()=>call('submit_plan',{revision:'2',planId:plan.planId})));
  assert.equal(results.filter(r=>r.structuredContent?.status==='pending').length,1);
  assert.equal(admin.latest().revision,2);
  assert.equal(await readFile(join(dir,'mcp-backups/tree-2.json'),'utf8'),admin.latest().project);
  const proposal=admin.pending('member');admin.decide(proposal.id,proposal.version,true);
  await close();server=privateMcp(dir);await listen();
  assert.equal((await call('person',{id})).structuredContent.given,'Веста');
  assert.equal(admin.tree(1).project,JSON.stringify(p));
  admin.publish(newProject());assert.ok((await call('person',{id})).isError);
  revoke(dir);assert.equal((await request('tools/list')).status,401);
  const audit=await readFile(join(dir,'mcp-audit.log'),'utf8');
  assert.ok(!audit.includes(old)&&!audit.includes(grant.token)&&!audit.includes('Веста'));
 }finally{await close();admin.close();}
});