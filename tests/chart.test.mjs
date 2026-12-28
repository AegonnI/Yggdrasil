import test from 'node:test';
import assert from 'node:assert/strict';
import {parentAgeBins,parentAgeDensity} from '../dist/statistics.js';
import {nearestPoint} from '../dist/chart-inspector.js';
import {newProject,addPerson,assignSecondaryParent} from '../dist/domain.js';

test('nearest point uses actual two-dimensional samples, respects gaps and radius',()=>{
  const points=[{x:1,y:2},{x:1,y:4},{x:6,y:5}];
  assert.equal(nearestPoint(points,1,3.8,2),1);
  assert.equal(nearestPoint(points,6,6,1),2);
  assert.equal(nearestPoint(points,3,7,1),-1);
  assert.equal(nearestPoint([],1,2,9),-1);
});
test('age bins include estimated halves and empty gaps with bounded bin count',()=>{
  for(const ages of [[],[17],[24,24.5,26,26],[0.5,18,19.5,20,50,1000000000]]){
    const bins=parentAgeBins(ages.map(age=>({age})));
    assert.ok(bins.length<=30);
    assert.equal(bins.reduce((n,b)=>n+b.count,0),ages.length);
    bins.forEach((b,i)=>{
      if(i)assert.equal(bins[i-1].until,b.from);
      assert.equal(b.count,ages.filter(a=>a>=b.from && a<b.until).length);
    });
  }
});
test('both parents use completed years, same visibility and estimate rules for both charts',()=>{
  const p=newProject(),a=addPerson(p),b=addPerson(p),kid=addPerson(p,a);
  assignSecondaryParent(p,kid,b);
  p.people[0].birth={year:1900,month:6,day:2};
  p.people[1].birth={year:1895};
  p.people[2].birth={year:1920,month:6,day:1};
  assert.deepEqual(parentAgeDensity(p).samples.map(s=>s.age),[19]);
  const all=parentAgeDensity(p,true);
  assert.deepEqual(all.samples.map(s=>s.age),[19,24.5]);
  assert.equal(all.estimated,1);
  assert.equal(parentAgeDensity(p,true,undefined,new Set([b,kid])).samples.length,1);
  assert.deepEqual(parentAgeBins(all.samples).map(b=>b.count),[1,0,0,0,0,1]);
});
