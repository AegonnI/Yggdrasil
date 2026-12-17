import test from 'node:test';
import assert from 'node:assert/strict';
import {newProject, addPerson} from '../dist/domain.js';
import {statistics} from '../dist/statistics.js';
import {eventHistogram} from '../dist/calendar-statistics.js';
import {cardDateParts} from '../dist/presentation.js';

test('named cohorts respect boundaries and leave uncertain years unclassified',()=>{
  const p=newProject();
  for(const year of [1900,1901,1928,1946,1965,1980,1995,2010,2025,2040]) {
    addPerson(p); p.people.at(-1).birth={year};
  }
  for(const birth of [undefined,{month:8},{year:2000,approximate:true},{range:[{year:2009},{year:2010}]}]){
    addPerson(p);p.people.at(-1).birth=birth;
  }
  const s=statistics(p);
  assert.equal(s.missingGeneration,4);
  assert.equal(s.generations.length,10);
  assert.ok(s.generations.every(row=>row.count===1));
  assert.match(s.generations[6].name,/Зумеры/);
  const oldSettings={...p.view.settings,showAge:false};
  assert.match(cardDateParts({...p.people[0],lifeStatus:'dead',death:{year:1980}},oldSettings)[1],/лет/);
});
test('histogram counts both event types on one bounded timeline with gaps',()=>{
  assert.deepEqual(eventHistogram([]),[]);
  const samples=[{x:1999.9,kind:'birth'},{x:1999,kind:'death'},{x:2001,kind:'birth'}];
  assert.deepEqual(eventHistogram(samples),[
    {from:1999,to:1999,birth:1,death:1},{from:2000,to:2000,birth:0,death:0},{from:2001,to:2001,birth:1,death:0}
  ]);
  const long=eventHistogram([...samples,{x:-5000,kind:'death'},{x:80000,kind:'birth'}]);
  assert.ok(long.length<=33); assert.equal(long.reduce((n,b)=>n+b.birth+b.death,0),5);
});
