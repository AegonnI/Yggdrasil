import test from 'node:test';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { newProject, addPerson, assignSecondaryParent, secondaryParent, parent, visiblePeople, deletePerson, deleteHouse } from '../dist/domain.js';
import { parseDate, dateInput, validDate } from '../dist/dates.js';
import { ageInterval } from '../dist/ages.js';
import { automaticSuffixes } from '../dist/naming.js';
import { calendarStatistics } from '../dist/calendar-statistics.js';
import { decode, encode } from '../dist/persistence.js';
import { autoLayout } from '../dist/layout.js';

test('partial calendar dates, alternatives and ranges round trip without invented precision', () => {
  for (const value of ['--02-29', '--05', '---12', '12.05', '1955 | 1956', '1955..1956', '~1955-05', '1900-01-01 | 1901-02-03']) {
    const d = parseDate(value); assert.ok(validDate(d), value); assert.deepEqual(parseDate(dateInput(d)), d);
  }
  for (const value of ['1900-02-29', '--02-30', '1956..1955', '--05..--06', '1955 | ', '1955..1956..1957']) assert.throws(() => parseDate(value), value);
  assert.equal(validDate({ alternatives: [{ year: 1955 }, { year: 1956 }], year: 1900 }), false);
  assert.equal(validDate({ range: [{ year: 1900 }, { alternatives: [{ year: 1901 }, { year: 1902 }] }] }), false);
  const p = newProject(); addPerson(p); const person = p.people[0]; person.lifeStatus = 'dead'; person.birth = parseDate('--05-12'); person.death = parseDate('1955 | 1956');
  assert.equal(ageInterval(person), undefined);
  person.birth = parseDate('1900-01-01'); assert.deepEqual(ageInterval(person), { min: 55, max: 56, approximate: true });
  assert.deepEqual(decode(encode(p)).project, p);
});
test('v3 roles migrate without sex inference and secondary cannot replace primary', () => {
  const p = newProject(), a = addPerson(p), b = addPerson(p, a), c = addPerson(p);
  p.people[0].sex = 'female'; p.people[2].sex = 'male'; assignSecondaryParent(p, b, c);
  const old = structuredClone(p); old.schemaVersion = 3; old.relationships.find(r => r.role).role = 'mother';
  const migrated = decode(JSON.stringify(old)); assert.equal(migrated.project.schemaVersion, 7); assert.equal(secondaryParent(migrated.project, b), c);
  assert.equal(migrated.project.people[2].sex, 'male'); assert.equal(parent(migrated.project, b), a);
  const before = encode(p); assert.throws(() => assignSecondaryParent(p, b, a)); assert.equal(encode(p), before);
});
test('closest family includes both grandparents, siblings and first cousins but not cousins children', () => {
  const p = newProject(), gp = addPerson(p), grandma = addPerson(p), dad = addPerson(p, gp), aunt = addPerson(p, gp);
  assignSecondaryParent(p, dad, grandma); const me = addPerson(p, dad), sibling = addPerson(p, dad), cousin = addPerson(p, aunt), cousinChild = addPerson(p, cousin), child = addPerson(p, me), stranger = addPerson(p);
  p.view.filter = 'family'; p.view.focusId = me;
  assert.deepEqual(visiblePeople(p), new Set([me, dad, gp, grandma, aunt, sibling, cousin, child]));
  assert.ok(!visiblePeople(p).has(cousinChild)); assert.ok(!visiblePeople(p).has(stranger));
});
test('deleting a person or house cleans references while preserving descendants and valid save', () => {
  const p = newProject(), a = addPerson(p), b = addPerson(p, a), c = addPerson(p, b), second = addPerson(p); assignSecondaryParent(p, b, second);
  p.houses.push({ id: 'h', name: 'H', color: '#abcdef' }); for (const x of p.people) x.houseId = 'h';
  p.view.childOrder[a] = [b]; p.view.childOrder[b] = [c]; p.view.focusId = b; p.view.filter = 'ancestors'; p.view.egoId = b; autoLayout(p);
  deletePerson(p, b); assert.deepEqual(p.people.map(x => x.id), [a, c, second]); assert.equal(p.relationships.length, 0); assert.equal(p.view.egoId, undefined); assert.equal(p.view.filter, 'all');
  p.view.houseId = 'h'; deleteHouse(p, 'h'); assert.ok(p.people.every(x => !x.houseId)); assert.equal(p.view.houseId, undefined); decode(encode(p));
});
test('undated ancestors precede dated descendants in same house suffixes across filters', () => {
  const p = newProject(), a = addPerson(p), b = addPerson(p, a), c = addPerson(p, b);
  p.houses.push({ id: 'h', name: 'H', color: '#abcdef' }); for (const x of p.people) { x.houseId = 'h'; x.names.given = 'Louis'; }
  p.people[2].birth = { year: 1800 }; const numbers = automaticSuffixes(p); assert.deepEqual([a,b,c].map(id => numbers.get(id)), ['I','II','III']);
  p.view.filter = 'descendants'; p.view.focusId = c; assert.deepEqual(automaticSuffixes(p), numbers);
});
test('calendar distribution respects projection and counts dates without years, not uncertain alternatives', () => {
  const p = newProject(), a = addPerson(p), b = addPerson(p, a), c = addPerson(p);
  p.people[0].birth = parseDate('--05-12'); p.people[0].death = parseDate('1955-05-12 | 1956-05-12'); p.people[1].birth = parseDate('1900-05-12'); p.people[2].birth = parseDate('1880-06-01');
  p.view.filter = 'descendants'; p.view.focusId = a;
  let s = calendarStatistics(p, 'both', 'date'); assert.equal(s.events, 4); assert.equal(s.included, 2); assert.equal(s.rows[0].count, 2); assert.deepEqual(s.rows[0].ids, [a,b]);
  assert.equal(s.points.length, 3); assert.equal(s.chartEvents, 2); assert.equal(s.points.filter(x => x.alternative).length, 2);
  p.view.camera.zoom = 0.2; assert.deepEqual(calendarStatistics(p, 'both', 'date'), s);
});

test('v3 fixture preserves manual order, legacy name components and unknown extensions', async () => {
  const p = decode(await readFile(new URL('./fixtures/v3.json', import.meta.url), 'utf8')).project;
  assert.equal(p.schemaVersion, 7); assert.equal(secondaryParent(p, 'p2'), 'p3');
  assert.equal(p.people[2].sex, 'unknown'); assert.equal(p.people[2].names.middle, 'Луи');
  assert.deepEqual(p.people[2].extension, { keep: true }); assert.deepEqual(p.view.childOrder.p1, ['p2']);
  assert.deepEqual(decode(encode(p)).project, p);
});
