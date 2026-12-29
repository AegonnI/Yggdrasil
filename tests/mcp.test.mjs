import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,readdir,unlink,mkdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {newProject,addPerson} from '../dist/domain.js';
import {encode,decode} from '../dist/persistence.js';
import {session} from '../dist/mcp/session.js';

async function fixture(write=false){
  await mkdir('artifacts',{recursive:true});
  const dir=await mkdtemp(resolve('artifacts/mcp-unit-')),file=join(dir,'пример.ygg');
  const p=newProject(),root=addPerson(p),child=addPerson(p,root),other=addPerson(p);
  Object.assign(p.people[0],{names:{given:'Фёдор',family:'Лесной'},additionalNames:['Север'],birth:{year:1911},biography:'Старый текст'});
  p.people[1].birth={year:1940};
  p.media.push({id:'doc',personIds:[root],authorIds:[],title:'Запись',caption:'Страница',kind:'document',dataUrl:'data:image/png;base64,QQ=='});
  const raw=encode(p);await writeFile(file,raw);
  const gates={approve:async()=>true,editorClosed:async()=>true,choose:async()=>file};
  const api=session(gates,write);
  const {revision}=await api.call('connect',{});
  return {dir,file,raw,root,child,other,gates,revision,...api};
}
test('MCP read-only bounded queries, no paths, no media bytes or hidden writes',async()=>{
  const {call,tools,root,child,raw,file}=await fixture();
  assert.ok(!tools.some(t=>t.name.startsWith('plan_')));
  await assert.rejects(call('apply_plan',{}),/READ_ONLY/);
  await assert.rejects(call('connect',{path:'elsewhere.ygg'}),/UNKNOWN_FIELD/);
  await assert.rejects(call('person',{id:root,includeImage:true}),/UNKNOWN_FIELD/);
  await assert.rejects(call('ancestors',{id:root,depth:9}),/INVALID/);
  assert.equal((await call('search_people',{query:'лесной федор север'})).rows[0].id,root);
  assert.equal((await call('ancestors',{id:child})).rows[0].id,root);
  assert.equal((await call('descendants',{id:root})).rows[0].id,child);
  assert.equal((await call('relatives',{id:child})).rows[0].role,'primary');
  assert.equal((await call('review',{limit:1})).next,1);
  assert.equal((await call('read_biography',{id:root,limit:2})).text,'Ст');
  assert.equal((await call('events',{id:root})).rows[0].date.year,1911);
  assert.equal((await call('document_text',{documentId:'doc'})).text,'Страница');
  assert.doesNotMatch(JSON.stringify(await call('documents',{id:root})),/dataUrl|base64/);
  assert.equal(await readFile(file,'utf8'),raw);
});
test('MCP plans preserve unrelated fields, media and each backup, no replay',async()=>{
  const f=await fixture(true);let revision=f.revision;
  async function apply(name,fields){
    const original=await readFile(f.file,'utf8');
    const before=await readdir(f.dir);
    const plan=await f.call(name,{revision,...fields});
    assert.equal(await readFile(f.file,'utf8'),original);
    f.gates.approve=async(file,preview)=>{assert.equal(file,f.file);assert.deepEqual(JSON.parse(preview),JSON.parse(JSON.stringify(plan)));return true;};
    const args={planId:plan.planId,revision};
    const result=await f.call('apply_plan',args);revision=result.revision;
    await assert.rejects(f.call('apply_plan',args),/STALE/);
    const backups=(await readdir(f.dir)).filter(n=>!before.includes(n));
    assert.equal(backups.length,1);assert.match(backups[0],/\.bak$/);
    assert.equal(await readFile(join(f.dir,backups[0]),'utf8'),original);
    return plan;
  }
  await apply('plan_update_person',{id:f.child,given:'Анна'});
  await apply('plan_link',{parentId:f.other,childId:f.child,role:'secondary'});
  await apply('plan_primary_parent',{parentId:f.other,childId:f.child});
  assert.equal((await f.call('relatives',{id:f.child})).rows.find(r=>r.id===f.other).role,'primary');
  await apply('plan_marriage',{firstId:f.root,secondId:f.other,start:'1935'});
  const marriageId=(await f.call('relatives',{id:f.root})).rows.find(r=>r.relation==='spouse').marriageId;
  await apply('plan_marriage',{firstId:f.root,secondId:f.other,marriageId,end:'1965'});
  await apply('plan_create_person',{given:'Юрий',birth:'~1990'});
  await apply('plan_biography',{id:f.root,text:'Изменение'});
  await apply('plan_biography',{id:f.child,title:'Документ',text:'Исходный',authorId:f.root});
  const tabId=(await f.call('biographies',{id:f.child})).rows[1].tabId;
  await apply('plan_biography',{id:f.child,tabId,text:'Новый текст'});
  await apply('plan_event',{id:f.root,date:'1930..1932',title:'Переезд'});
  await apply('plan_document',{documentId:'doc',date:'~1932',source:'https://example.org/'});
  const p=decode(await readFile(f.file,'utf8')).project;
  assert.equal(p.media[0].dataUrl,'data:image/png;base64,QQ==');
  assert.equal(p.people[0].biographyHistory[0],'Старый текст');
  assert.equal(p.people[1].biographyTabs[0].history[0],'Исходный');
  assert.equal(p.people[0].events[0].date.range[1].year,1932);
  assert.equal(p.relationships.length,2);assert.equal(p.people.length,4);
});
test('MCP rejects cycles, occupied roles, bulk, wrong revision, open editor and external locks',async()=>{
  const {call,file,revision,other,root,child,raw,gates}=await fixture(true);
  for(const [parentId,childId] of [[root,root],[child,root],[other,child],[root,child]])
    await assert.rejects(call('plan_link',{revision,parentId,childId,role:'primary'}));
  await assert.rejects(call('plan_link',{revision,parentId:child,childId:root,role:'descent'}));
  await assert.rejects(call('plan_create_person',{revision,people:[]}));
  await assert.rejects(call('plan_update_person',{revision,id:root,death:'1900'}));
  await assert.rejects(call('plan_create_person',{revision:'wrong'}));
  const plan=async()=>({revision,planId:(await call('plan_create_person',{revision})).planId});
  for(const suffix of ['.lock','.mcp.lock']){
    await writeFile(file+suffix,'busy');
    await assert.rejects(call('apply_plan',await plan()),/LOCKED/);
    await unlink(file+suffix);
  }
  gates.editorClosed=async()=>false;
  await assert.rejects(call('apply_plan',await plan()),/EDITOR_OPEN/);
  gates.editorClosed=async()=>true;
  gates.approve=async()=>false;
  await assert.rejects(call('apply_plan',await plan()),/CANCELLED/);
  assert.equal(await readFile(file,'utf8'),raw);
  gates.approve=async()=>{await writeFile(file,raw+' ');return true;};
  await assert.rejects(call('apply_plan',await plan()),/STALE_REVISION/);
  assert.equal(await readFile(file,'utf8'),raw+' ');
});
