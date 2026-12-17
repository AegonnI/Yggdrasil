import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { newProject, addPerson, addDescentLink, assignPrimaryParent, assignSecondaryParent, deletePerson, visiblePeople, parent, children, bloodScores } from '../dist/domain.js';
import { calculateLayout, CARD_W, CARD_H } from '../dist/layout.js';
import { chronologyDate, eventDensity } from '../dist/calendar-statistics.js';
import { parentAgeDensity, statistics } from '../dist/statistics.js';
import { decode, encode } from '../dist/persistence.js';
import { edgePaths } from '../dist/edges.js';
import { cloneProject, restoreSnapshot, snapshot } from '../dist/snapshot.js';

test('v6 migration preserves dates, coordinates and unknown extensions; v7 survives history and recovery', async () => {
  const original = JSON.parse(await readFile(new URL('./fixtures/v6.json', import.meta.url), 'utf8'));
  const { project: p, migrated } = decode(JSON.stringify(original));
  assert.ok(migrated); assert.equal(p.schemaVersion, 7); assert.deepEqual(p.descentLinks, []);
  for (const key of Object.keys(original).filter(k => k !== 'schemaVersion')) assert.deepEqual(p[key], original[key]);
  p.view.hiddenFields = ['patronymic', 'additionalNames'];
  const a = addPerson(p), b = addPerson(p); addDescentLink(p, a, b);
  for (const copy of [decode(encode(p)).project, cloneProject(p), restoreSnapshot(snapshot(p, new Map()))]) assert.deepEqual(copy, p);
  assert.throws(() => decode(JSON.stringify({ ...p, schemaVersion: 8 })), /новой/);
  assert.throws(() => encode({ ...p, view: { ...p.view, hiddenFields: ['invalid'] } }), /видимость/);
});
test('unspecified descent filters and draws without creating parentage or parent statistics; mixed cycles are rejected', () => {
  const p = newProject(), a = addPerson(p), b = addPerson(p), child = addPerson(p, b);
  p.people[0].birth = { year: 1800 }; p.people[1].birth = { year: 1900 }; p.people[2].birth = { year: 1930 };
  addDescentLink(p, a, b); assert.equal(parent(p, b), undefined); assert.deepEqual(children(p, a), []);
  assert.equal(parentAgeDensity(p, true).total, 1); assert.equal(bloodScores(p, b).get(a), 0);
  p.view.filter = 'descendants'; p.view.focusId = a; assert.deepEqual(visiblePeople(p), new Set([a, b, child]));
  p.view.filter = 'ancestors'; p.view.focusId = child; assert.deepEqual(visiblePeople(p), new Set([child, b, a]));
  p.view.filter = 'all'; p.view.nodes = calculateLayout(p); assert.equal(Object.keys(p.view.nodes).length, 3);
  assert.ok(p.view.nodes[b].y > p.view.nodes[a].y); assert.ok(edgePaths(p, visiblePeople(p)).some(e => e.descent));
  const before = encode(p);
  assert.throws(() => addDescentLink(p, child, a), /цикл/);
  assert.throws(() => assignPrimaryParent(p, a, child), /цикл/);
  assert.throws(() => assignSecondaryParent(p, a, child), /цикл/); assert.equal(encode(p), before);
  assert.throws(() => addDescentLink(p, a, b), /существует/);
  assert.throws(() => encode({ ...p, descentLinks: [...p.descentLinks, { id: 'bad', ancestorId: child, descendantId: a }] }), /цикл/);
  deletePerson(p, b); assert.deepEqual(p.descentLinks, []); assert.ok(p.people.some(x => x.id === child)); encode(p);
});
test('event density respects full date/year precision, uncertainty, selection and canonical calendars', () => {
  const p = newProject(); for (let i = 0; i < 5; i++) addPerson(p);
  p.people[0].birth = { year: 1900, month: 12, day: 31 }; p.people[0].death = { year: 1950 };
  p.people[1].birth = { year: 1901 }; p.people[2].birth = { month: 5, day: 12 };
  p.people[3].birth = { alternatives: [{ year: 1900 }, { year: 1902 }] }; p.people[4].birth = { year: 1903, approximate: true };
  const full = eventDensity(p, 'birth', 'date'); assert.equal(full.samples.length, 1); assert.equal(full.excluded, 4);
  assert.ok(full.samples[0].x > 1900.99); assert.equal(full.exclusions.incompleteDate, 1);
  assert.deepEqual(chronologyDate(full.samples[0].x), { year: 1900, month: 12, day: 31 });
  const years = eventDensity(p, 'both', 'year'); assert.equal(years.samples.length, 3); assert.equal(years.total, 10);
  assert.deepEqual(years.samples.map(s => s.x), [1900, 1950, 1901]); assert.ok(years.series.every(s => s.points.every(p => Number.isFinite(p.y))));
  p.calendar.mode = 'fantasy'; p.calendar.calendars[0].eras[0].startYear = 100;
  assert.deepEqual(eventDensity(p, 'both', 'year'), years);
  p.houses.push({ id: 'h', name: 'H', color: '#ffffff' }); p.people[0].houseId = 'h'; p.view.houseId = 'h';
  const filtered = eventDensity(p, 'death', 'date'); assert.equal(filtered.total, 1); assert.equal(filtered.samples.length, 0);
  assert.equal(eventDensity(p, 'death', 'year').samples.length, 1);
});
test('a lone second parent of a deep shared family occupies the free slot next to the co-parent', () => {
  const p = newProject(), root = addPerson(p), elder = addPerson(p, root), branch = addPerson(p, elder), partner = addPerson(p, branch);
  const a = addPerson(p, partner), b = addPerson(p, partner), second = addPerson(p); addPerson(p, a); addPerson(p, b);
  assignSecondaryParent(p, a, second); assignSecondaryParent(p, b, second);
  const before = JSON.stringify(p.relationships), n = calculateLayout(p);
  assert.equal(n[second].y, n[partner].y); assert.ok(Math.abs(n[second].x - n[partner].x) <= CARD_W + 55);
  const nodes = Object.values(n);
  for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
    const a = nodes[i], b = nodes[j]; assert.ok(a.x + CARD_W <= b.x || b.x + CARD_W <= a.x || a.y + CARD_H <= b.y || b.y + CARD_H <= a.y);
  }
  assert.equal(JSON.stringify(p.relationships), before); assert.deepEqual(calculateLayout(p), n);
});

test('birth cohorts follow the house filter independently of descent', () => {
  const p = newProject(), a = addPerson(p), b = addPerson(p,a), c = addPerson(p,b), d = addPerson(p);
  addDescentLink(p,c,d);
  p.houses.push({id:'h',name:'Дом',color:'#ccaabb'});
  for (const person of p.people) if ([c,d].includes(person.id)) person.houseId = 'h';
  p.view.houseId = 'h';
  p.people[2].birth={year:2024}; p.people[3].birth={year:2025};
  assert.deepEqual(statistics(p).generations, [
    {name:'Альфа · 2010–2024',count:1,ids:[c]}, {name:'Бета · 2025–2039',count:1,ids:[d]}
  ]);
});

test('places of birth and residence retain separate precision and coordinates in v7', () => {
  const p = newProject(); addPerson(p);
  p.people[0].birthplace = { latitude: 52.09, longitude: 5.12 };
  p.people[0].residence = { latitude: 51.50, longitude: -0.12, label: 'Лондон', precision: 'city' };
  assert.deepEqual(decode(encode(p)).project.people,p.people);
  p.people[0].residence.latitude=91;
  assert.throws(() => encode(p), /место на карте/);
});
