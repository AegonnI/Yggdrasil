import test from 'node:test';
import assert from 'node:assert/strict';
import {addPerson,newProject} from '../dist/domain.js';
import {inferDates,withEstimatedDates} from '../dist/experimental-dates.js';
import {suggestHouseColor} from '../dist/house-colors.js';
import {statistics} from '../dist/statistics.js';
import {eventDensity,calendarStatistics} from '../dist/calendar-statistics.js';

test('date estimates use recorded relatives and marriages, track spread and preserve the project', () => {
  const p=newProject(), parent=addPerson(p), child=addPerson(p,parent), partner=addPerson(p);
  p.calendar.mode='fantasy';p.calendar.currentYear=200;
  p.people[0].birth={year:50};p.people[0].death={year:125};
  p.people[1].lifeStatus='dead';
  p.people[2].lifeStatus='alive';p.people[2].birth={year:78};
  p.marriages.push({id:'m',partnerIds:[child,partner],start:{year:104}});
  const original=structuredClone(p), guesses=inferDates(p,8), wider=inferDates(p,14);
  assert.deepEqual(guesses.get(child)?.birth,{range:[{year:70},{year:86}]});
  assert.ok(guesses.get(child)?.death);
  assert.equal(guesses.has(parent),false);
  assert.equal(guesses.has(partner),false);
  assert.equal(withEstimatedDates(p.people[1],wider.get(child)).birth.range[0].year,64);
  assert.equal(statistics(p,'dead',false,new Date(),guesses).experimental,1);
  assert.equal(statistics(p,'dead').experimental,0);
  assert.ok(eventDensity(p,'both','year',guesses).samples.some(sample=>sample.id===child&&sample.estimated));
  assert.ok(eventDensity(p,'both','date',guesses).samples.every(sample=>!sample.estimated));
  assert.equal(calendarStatistics(p,'both','date').points.length,0);
  assert.deepEqual(p,original);
});

test('unknown status stays unknown and a recent unknown with a birth year gets no death estimate',()=>{
  const p=newProject(), a=addPerson(p), b=addPerson(p);
  p.calendar.mode='fantasy';p.calendar.currentYear=250;
  p.people[0].birth={year:100};p.people[1].birth={year:230};
  const guesses=inferDates(p,10);
  assert.ok(guesses.get(a)?.death);
  assert.equal(guesses.has(b),false);
  assert.equal(withEstimatedDates(p.people[0],guesses.get(a)).lifeStatus,'unknown');
  assert.equal(statistics(p,'dead',false,new Date(),guesses).eligible,0);
});

test('experimental years cover distant relatives, disconnected branches and isolated cards',()=>{
  const p=newProject(), a=addPerson(p), b=addPerson(p,a), c=addPerson(p,b), d=addPerson(p), e=addPerson(p,d), f=addPerson(p);
  p.people[0].birth={year:1900}; p.people[3].lifeStatus='dead'; p.people[4].lifeStatus='alive';
  p.people[5].birth={day:12,month:5};
  const original=structuredClone(p), now=new Date(2026,0,1), guesses=inferDates(p,10,now);
  assert.deepEqual(guesses.get(c).birth.range,[{year:1946},{year:1966}]);
  assert.ok(guesses.get(b).birth);
  assert.ok(guesses.get(d).death);
  assert.ok(guesses.get(e).birth); assert.equal(guesses.get(e).death,undefined);
  assert.deepEqual(guesses.get(f).birth.range,[{year:1976,day:12,month:5},{year:1996,day:12,month:5}]);
  assert.ok(eventDensity(p,'birth','year',guesses).samples.some(sample=>sample.id===f&&sample.estimated));
  assert.deepEqual(p,original);
});

test('house color generation ignores neutral relatives and reacts to the closest real colors',()=>{
  const p=newProject(), parent=addPerson(p), child=addPerson(p,parent), spouse=addPerson(p);
  p.houses.push({id:'family',name:'Family',color:'#dfbf59'},{id:'child',name:'Child',color:'#ee5577'},{id:'spouse',name:'Spouse',color:'#dfbf59'});
  p.people[0].houseId='family';p.people[1].houseId='child';p.people[2].houseId='spouse';
  p.marriages.push({id:'m',partnerIds:[parent,spouse]});
  const color=suggestHouseColor(p,'family','#dfbf59');
  assert.match(color,/^#[a-f0-9]{6}$/);assert.ok(!['#ee5577','#000000','#dfbf59'].includes(color));
  p.houses[2].color='#000000';
  assert.equal(suggestHouseColor(p,'family','#dfbf59'),color);
  p.houses[1].color='#1db7e8';
  const next=suggestHouseColor(p,'family','#dfbf59');
  assert.notEqual(next,color);
  assert.notEqual(suggestHouseColor(p,'family',next),next);
});
