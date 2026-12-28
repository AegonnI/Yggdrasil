import test from 'node:test';
import assert from 'node:assert/strict';
import { newProject, addPerson, assignSecondaryParent } from '../dist/domain.js';
import { decode, encode, validate } from '../dist/persistence.js';
import { browserDraft, mergeProject, validateShared, previewUrl } from '../server/model.mjs';
import { branch, fanSlots, historyEntries, siblingReview } from '../dist/history.js';

test('review groups visible children, with unknown, different and reversed parents',()=>{
  const p=newProject(), root=addPerson(p), other=addPerson(p), third=addPerson(p);
  const a=addPerson(p,root), b=addPerson(p,other), c=addPerson(p,root), d=addPerson(p,root);
  assignSecondaryParent(p,a,other); assignSecondaryParent(p,b,root); assignSecondaryParent(p,c,third);
  const before=encode(p);
  assert.equal(siblingReview(p,new Set([a,b])).people.size,0);
  const result=siblingReview(p,new Set([a,b,c,d]));
  assert.equal(result.families.size,1);
  assert.deepEqual(result.families.get(root).get(undefined),[d]);
  assert.deepEqual(result.people,new Set([a,b,c,d]));
  assert.equal(encode(p),before);
});

test('fan preserves both paths to a repeated ancestor and never expands missing parents',()=>{
  const p=newProject(), top=addPerson(p), a=addPerson(p,top), b=addPerson(p,top), kid=addPerson(p,a);
  assignSecondaryParent(p,kid,b);
  const slots=fanSlots(p,kid);
  assert.equal(slots.filter(s=>s.id===top).length,2);
  assert.equal(slots.filter(s=>!s.id).length,2);
  assert.deepEqual(branch(p,kid,'ancestors'),new Set([a,b,kid,top]));
  assert.deepEqual(branch(p,top,'descendants'),new Set([a,b,kid,top]));
});

test('archive and dates round trip, older proposals retain fields, latest ones can clear them',()=>{
  const p=newProject(), id=addPerson(p), other=addPerson(p);
  p.people[0].events=[{id:'one',date:{year:1988,approximate:true},title:'Переезд'}];
  p.people[0].birth={year:1940}; p.people[1].death={month:5,day:4};
  p.media.push({id:'m',dataUrl:'data:image/png;base64,QQ==',title:'Письмо',caption:'Текст',kind:'document',
    personIds:[id],authorIds:[],archive:{date:{year:1958,month:12},source:'https://example.org/1'}});
  const after=decode(encode(p)).project;
  assert.deepEqual(after,p);
  assert.deepEqual(historyEntries(after).map(e=>e.title),['Рождение','Письмо','Переезд','Смерть']);
  assert.deepEqual(historyEntries(after,new Set([other])).map(e=>e.date),[{month:5,day:4}]);
  after.media[0].archive.source='javascript:alert(1)';assert.throws(()=>validate(after));
  after.media[0].archive={}; after.people[0].events[0].date={month:13};assert.throws(()=>validate(after));
  p.media[0].dataUrl=previewUrl('m');
  const old=structuredClone(p);delete old.media[0].archive;delete old.people[0].events;
  const draft=browserDraft(old,p);
  validateShared(draft);
  assert.deepEqual(draft.media[0].archive,p.media[0].archive);
  assert.deepEqual(draft.people[0].events,p.people[0].events);
  const cleared=structuredClone(p);cleared.people[0].events=[];cleared.media[0].archive={};
  const merged=mergeProject(p,browserDraft(cleared,p),p);
  assert.deepEqual(merged.people[0].events,[]);assert.deepEqual(merged.media[0].archive,{});
});

test('large sibling sets stay grouped with a bounded fan',()=>{
  const p=newProject(),id=addPerson(p),visible=new Set();
  for(let i=0;i<20000;i++){
    const childId=String(i);visible.add(childId);
    p.relationships.push({childId,parentId:id,kind:'parent-child',order:i,id:childId});
  }
  assert.equal(siblingReview(p,visible).people.size,20000);
  assert.equal(fanSlots(p,'1',100).length,3);
});

test('fan defaults to the deepest known generation, with manual limits and usable long branches',()=>{
  const p=newProject();
  for(let i=0;i<120;i++) p.relationships.push({childId:String(i),parentId:String(i+1)});
  const full=fanSlots(p,'0');
  assert.equal(full[1].span,0.5);
  assert.equal(full[2].span,0.5);
  assert.ok(full.slice(1).every(s=>s.span>0 && s.span<=0.5 && s.start+s.span<=1.000001));
  assert.equal(full.at(-2).id,'120');
  assert.equal(full.at(-2).level,120);
  assert.ok(full.at(-2).span>0.001);
  assert.equal(fanSlots(p,'0',9).at(-2).id,'9');
  assert.equal(fanSlots(p,'0',1).length,3);
  assert.equal(fanSlots(p,'120').length,3);
});

test('collapsed ancestry does not enumerate exponentially many paths or cut off the last ring',()=>{
  const p=newProject();
  for(let i=0;i<60;i++)for(const child of ['a','b'])for(const parent of ['a','b'])
    p.relationships.push({childId:child+i,parentId:parent+(i+1)});
  const slots=fanSlots(p,'a0');
  assert.equal(slots.at(-1).level,60);
  assert.ok(slots.length<250);
});
