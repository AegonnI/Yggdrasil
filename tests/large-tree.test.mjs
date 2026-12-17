import assert from 'node:assert/strict';
import test from 'node:test';
import { SpatialIndex, intersects } from '../dist/spatial-index.js';
import { newProject, visiblePeople } from '../dist/domain.js';
import { eventDensity } from '../dist/calendar-statistics.js';
import { parentAgeDensity } from '../dist/statistics.js';
import { validateProjectView } from '../dist/persistence.js';

test('spatial queries match a linear scan including boundaries and very long lines', () => {
  const boxes = Array.from({ length: 1536 }, (_, i) => {
    const left = 30 * (i % 64) - 1010, top = 25 * Math.floor(i / 64) - 300;
    return { id: i, left, top, right: left + 19, bottom: top + 20 };
  });
  boxes.push({ id: -1, left: -10_000_000, top: -40, right: 10_000_000, bottom: -40 });
  const index = new SpatialIndex(boxes);
  const ids = values => values.map(value => value.id).sort((a,b)=>a-b);
  for (const area of [
    { left: 0, top: -40, right: 0, bottom: -40 },
    { left: -100, top: -80, right: 500, bottom: 90 },
    { left: 800, top: -320, right: 1500, bottom: 550 },
    { left: -9000, top: 1200, right: 3500, bottom: 5000 }
  ]) assert.deepEqual(ids(index.find(area)), ids(boxes.filter(box=>intersects(box,area))));
});

test('lineage projection follows parent edges and descent links in the correct direction', () => {
  const p = newProject();
  p.people = ['a','b','c','d'].map(id=>({id}));
  p.relationships = [{ parentId: 'a', childId: 'b' }, { parentId: 'a', childId: 'd' }];
  p.descentLinks = [{ ancestorId: 'b', descendantId: 'c' }];
  p.view.focusId='b'; p.view.filter='ancestors';
  assert.deepEqual([...visiblePeople(p)],['b','a']);
  p.view.filter='descendants';
  assert.deepEqual([...visiblePeople(p)],['b','c']);
});

test('density uses all samples at sizes above the JavaScript argument limit', () => {
  const p = newProject();
  p.calendar.mode='fantasy';
  p.people=Array.from({length:66000},(_,i)=>({
    id:String(i),birth:{year:8000+i%2},death:{year:8060+i%2},lifeStatus:'dead'
  }));
  const events=eventDensity(p,'both','year');
  assert.equal(events.samples.length,132000);
  assert.deepEqual(events.series.map(series=>series.count),[66000,66000]);
  const a=p.people[0], b=p.people[1];
  p.people=[a,b];
  p.relationships=Array.from({length:130000},()=>({parentId:a.id,childId:b.id}));
  const parents=parentAgeDensity(p);
  assert.equal(parents.samples.length,130000);
  assert.ok(parents.points.every(point=>Number.isFinite(point.y)));
});

test('view checkpoints still reject dangling pins and invalid manual order', () => {
  const p = newProject();
  p.people = [{id:'parent'},{id:'child'}];
  p.view.nodes={child:{x:1,y:2,pinned:true}};
  validateProjectView(p);
  p.view.nodes.missing={x:0,y:0,pinned:true};
  assert.throws(()=>validateProjectView(p),/позиция карточки/);
  delete p.view.nodes.missing;
  p.view.childOrder={parent:['child']};
  assert.throws(()=>validateProjectView(p),/ручной порядок/);
  p.relationships=[{parentId:'parent',childId:'child'}];
  validateProjectView(p);
});
