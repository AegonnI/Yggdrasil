import test from 'node:test';
import assert from 'node:assert/strict';
import {newProject,addPerson,assignSecondaryParent} from '../dist/domain.js';
import {calculateLayout} from '../dist/layout.js';
import {STEP_Y} from '../dist/layout-packing.js';

for(const size of [180,700])test('Ego places asymmetric houses at their shared child, '+size+' branches',()=>{
  const p=newProject(),root=addPerson(p);
  let parent=root;
  for(let i=0;i<14;i++)parent=addPerson(p,parent);
  const partnerRoot=addPerson(p),partner=addPerson(p,partnerRoot);
  const child=addPerson(p,parent);
  assignSecondaryParent(p,child,partner);
  const marry=(a,b)=>p.marriages.push({id:'m'+p.marriages.length,partnerIds:[a,b]});
  marry(parent,partner);marry(parent,partner);
  let last=partner;
  for(let i=0;i<size;i++){const next=addPerson(p);marry(last,next);last=next;}
  marry(last,parent);
  p.view.layoutMode='ego';p.view.egoId=child;
  const n=calculateLayout(p);
  assert.equal(n[partner].y,n[parent].y);
  assert.equal(n[partnerRoot].y-n[root].y,13*STEP_Y);
  assert.equal(n[child].y-n[partner].y,STEP_Y);
  assert.equal(n[last].y,n[parent].y);
  assert.deepEqual(calculateLayout(p),n);
  assert.equal(new Set(Object.values(n).map(x=>x.x+','+x.y)).size,p.people.length);
  p.view.filter='blood';p.view.focusId=child;
  const blood=calculateLayout(p);
  assert.equal(blood[partner].y,blood[parent].y);
  assert.ok(!blood[last]);
});
