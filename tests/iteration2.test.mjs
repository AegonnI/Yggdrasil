import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { newProject, addPerson, assignSecondaryParent, secondaryParent, parent, canAssignSecondaryParent, isBlank, visiblePeople } from '../dist/domain.js';
import { decode, encode } from '../dist/persistence.js';
import { autoLayout } from '../dist/layout.js';
import { automaticSuffixes } from '../dist/naming.js';
import { statistics } from '../dist/statistics.js';
import { cardLines } from '../dist/presentation.js';
import { applyQuickEntry } from '../dist/quick-entry.js';
import { keyIntent } from '../dist/interaction.js';

test('v1 migration preserves manual suffix, unknown extensions and pinned positions', async () => {
  const original = await readFile(new URL('./fixtures/v1.json', import.meta.url), 'utf8');
  const { project: p, migrated } = decode(original);
  assert.ok(migrated); assert.equal(p.schemaVersion, 7); assert.equal(p.people[0].suffixMode, 'manual'); assert.equal(p.people[0].names.suffix, 'III');
  assert.equal(p.people[1].sex, 'unknown'); assert.equal(p.people[1].suffixMode, 'auto');
  assert.deepEqual(p.people[0].extension, { keep: true }); assert.deepEqual(p.view.nodes.p1, { x: 17, y: 29, pinned: true });
  assert.equal(p.view.nodes.p2.y, 166); assert.deepEqual(decode(encode(p)).project, p);
});
test('house inheritance is a default, leaves cards blank and remains independently editable', () => {
  const p = newProject(), a = addPerson(p); p.houses.push({ id: 'h', name: 'House', color: '#ffcc55' }); p.people[0].houseId = 'h';
  const b = addPerson(p, a), child = p.people[1];
  assert.equal(child.houseId, 'h'); assert.ok(isBlank(child)); assert.deepEqual(cardLines(child, p.view.settings), ['', '']);
  delete child.houseId; assert.equal(p.people[0].houseId, 'h'); assert.equal(parent(p, b), a);
});
test('mother assignment preserves primary branch, rejects cycles, supports replacing and clearing', () => {
  const p = newProject(), a = addPerson(p), b = addPerson(p, a), c = addPerson(p, b), m = addPerson(p), other = addPerson(p);
  assignSecondaryParent(p, b, m); assert.equal(parent(p, b), a); assert.equal(secondaryParent(p, b), m); assert.equal(p.people[3].sex, 'unknown');
  assert.equal(canAssignSecondaryParent(p, a, c), false); assert.throws(() => assignSecondaryParent(p, a, c), /цикл/);
  const before = encode(p); assert.throws(() => assignSecondaryParent(p, b, b)); assert.equal(encode(p), before);
  assignSecondaryParent(p, b, other); assert.equal(secondaryParent(p, b), other); assert.equal(parent(p, b), a);
  autoLayout(p); for (const r of p.relationships) assert.ok(p.view.nodes[r.childId].y > p.view.nodes[r.parentId].y);
  assignSecondaryParent(p, b); assert.equal(secondaryParent(p, b), undefined); assert.equal(parent(p, b), a); decode(encode(p));
});
test('automatic Roman suffixes use same given name and house, births then creation, independent of filters', () => {
  const p = newProject(); p.houses.push({ id: 'h', name: 'House', color: '#ffcc55' }, { id: 'j', name: 'Other', color: '#ff77ff' });
  for (let i = 0; i < 5; i++) { addPerson(p); p.people[i].names.given = i === 1 ? ' иВан ' : 'Иван'; p.people[i].houseId = i === 4 ? 'j' : 'h'; }
  p.people[0].birth = { year: 1980 }; p.people[1].birth = { year: 1900 };
  const suffixes = automaticSuffixes(p);
  assert.deepEqual(p.people.map(x => suffixes.get(x.id)), ['II', 'I', 'III', 'IV', undefined]);
  p.view.filter = 'descendants'; p.view.focusId = p.people[2].id; p.view.houseId = 'h';
  assert.deepEqual(automaticSuffixes(p), suffixes); assert.match(cardLines(p.people[2], p.view.settings, suffixes.get(p.people[2].id))[0], /III/);
  assert.equal(p.people[2].names.suffix, undefined);
});
test('statistics share projection and house intersection; population variance and exact coverage are explicit', () => {
  const p = newProject(); p.houses.push({ id: 'h', name: 'House', color: '#ffcc55' });
  const a = addPerson(p), b = addPerson(p, a), c = addPerson(p, a), d = addPerson(p);
  p.people.forEach((x, i) => { x.lifeStatus = 'dead'; x.birth = { year: 1900, month: 1, day: 1 }; x.death = { year: 1910 + i * 10, month: 1, day: 1 }; x.names.given = i < 2 ? 'Анна' : 'Иван'; x.sex = i < 2 ? 'female' : 'male'; });
  p.people[0].houseId = 'h'; p.people[1].houseId = 'h'; p.people[2].houseId = 'h';
  p.view.filter = 'descendants'; p.view.focusId = a;
  let s = statistics(p); assert.equal(s.total, 3); assert.equal(s.mean, 20); assert.equal(s.median, 20); assert.equal(s.variance, 200 / 3); assert.equal(s.sexes.female, 2);
  p.view.houseId = 'h'; assert.deepEqual(visiblePeople(p), new Set([a, b, c]));
  delete p.people[2].houseId; s = statistics(p); assert.equal(s.total, 2); assert.equal(s.mean, 15); assert.equal(s.variance, 25); assert.equal(s.names[0].count, 2);
  p.view.camera.zoom = 0.2; assert.deepEqual(statistics(p), s);
  p.people[1].birth = { year: 1900 }; s = statistics(p); assert.equal(s.n, 1); assert.equal(s.excluded, 1);
  s = statistics(p, 'dead', true); assert.equal(s.n, 2); assert.equal(s.estimated, 1); assert.equal(s.mean, 14.75);
});
test('empty statistics have no fabricated zeros; unknown life status never contributes a current age', () => {
  const p = newProject(); assert.equal(statistics(p).mean, undefined); assert.equal(statistics(p).variance, undefined);
  addPerson(p); p.people[0].birth = { year: 1980, month: 1, day: 1 };
  const s = statistics(p, 'all', true); assert.equal(s.n, 0); assert.equal(s.sexes.unknown, 1); assert.equal(s.excluded, 1);
});
test('quick entry parses Russian names and partial dates without inferring sex/status or erasing extensions', () => {
  const p = newProject(); addPerson(p); const old = p.people[0]; old.extra = 'keep';
  const person = applyQuickEntry(old, 'Иван Пушкин Петрович', '12.04.1900 — ~1980');
  assert.deepEqual(person.names, { given: 'Иван', family: 'Пушкин', patronymic: 'Петрович' });
  assert.deepEqual(person.birth, { year: 1900, month: 4, day: 12 }); assert.deepEqual(person.death, { year: 1980, approximate: true });
  assert.equal(person.sex, 'unknown'); assert.equal(person.lifeStatus, 'unknown'); assert.equal(person.extra, 'keep'); assert.ok(isBlank(old));
  assert.throws(() => applyQuickEntry(old, 'Иван', '29.02.1900')); assert.throws(() => applyQuickEntry(old, 'Mary Jane van Doe', ''));
  assert.deepEqual(applyQuickEntry(old, 'Cher', '1980').birth, { year: 1980 });
});
test('vertical navigation maps directions to the visible generation axis', () => {
  const key = k => keyIntent({ key: k, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false }, false);
  assert.equal(key('ArrowDown'), 'deeper'); assert.equal(key('ArrowUp'), 'parent'); assert.equal(key('ArrowLeft'), 'previous'); assert.equal(key('ArrowRight'), 'next');
});

test('project and visible numbering include people without a house and preserve manual suffixes', () => {
  const p = newProject(), root = addPerson(p), child = addPerson(p, root), other = addPerson(p);
  for (const person of p.people) person.names = { given: 'Анна', family: 'Север' };
  p.view.filter = 'descendants'; p.view.focusId = root;
  p.view.settings.suffixScope = 'project';
  assert.equal(automaticSuffixes(p).get(child), 'III');
  assert.equal(automaticSuffixes(p).get(other), 'II');
  p.view.settings.suffixScope = 'visible';
  assert.equal(automaticSuffixes(p).get(child), 'II');
  p.view.settings.suffixAfterFamily = true;
  assert.equal(cardLines(p.people[1], p.view.settings, 'II')[0], 'Анна Север II');
  p.people[1].suffixMode = 'manual'; p.people[1].names.suffix = 'VII';
  assert.equal(cardLines(p.people[1], p.view.settings, 'II')[0], 'Анна Север VII');
});

test('a new child can change house while the descendant and house filters stay active', () => {
  const p = newProject(), root = addPerson(p), hidden = addPerson(p);
  p.view.filter = 'descendants'; p.view.focusId = root;
  p.view.houseFilter = { mode: 'include', ids: ['a', 'b'] }; p.people[0].houseId = 'a';
  const child = addPerson(p, root); p.people[2].houseId = 'c';
  assert.deepEqual(visiblePeople(p), new Set([root, child]));
  p.view.settings.showAdded = false;
  assert.deepEqual(visiblePeople(p), new Set([root]));
  p.people[2].houseId = 'b';
  assert.deepEqual(visiblePeople(p), new Set([root, child]));
  assert.ok(!visiblePeople(p).has(hidden));
});
