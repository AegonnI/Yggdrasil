import test from 'node:test';
import assert from 'node:assert/strict';
import { newProject, addPerson, children, depthFirst, isBlank, visiblePeople } from '../dist/domain.js';
import { autoLayout } from '../dist/layout.js';
import { age, cardLines, parseDate } from '../dist/presentation.js';
import { encode, decode } from '../dist/persistence.js';
import { keyIntent } from '../dist/interaction.js';

test('depth-first construction preserves completely empty cards and stable child order across layout and save', () => {
  const p = newProject(), root = addPerson(p), a = addPerson(p, root), b = addPerson(p, root), c = addPerson(p, root), aa = addPerson(p, a);
  assert.deepEqual(children(p, root), [a, b, c]); assert.deepEqual(depthFirst(p), [root, a, aa, b, c]);
  assert.ok(p.people.every(isBlank)); assert.deepEqual(cardLines(p.people[1], p.view.settings), ['', '']);
  autoLayout(p); const coords = structuredClone(p.view.nodes); autoLayout(p); assert.deepEqual(p.view.nodes, coords);
  assert.ok(coords[a].x < coords[b].x && coords[b].x < coords[c].x);
  assert.ok(coords[a].y > coords[root].y && coords[aa].y > coords[a].y);
  p.view.nodes[a] = { x: 991, y: -100, pinned: true }; autoLayout(p); assert.equal(p.view.nodes[a].x, 991);
  const restored = decode(encode(p)).project; assert.deepEqual(restored, p);
  autoLayout(p, true); assert.equal(p.view.nodes[a].pinned, false); assert.equal(p.view.nodes[a].y, 166);
});
test('names and presentation switches never alter domain data', () => {
  const p = newProject(); addPerson(p); const person = p.people[0];
  person.names = { given: 'John', middle: 'Henry', family: 'Smith', suffix: 'III' };
  const before = structuredClone(person); p.view.settings.showSuffix = false;
  assert.equal(cardLines(person, p.view.settings)[0], 'John Henry Smith'); assert.deepEqual(person, before);
  person.names = { given: 'Cher' }; assert.equal(cardLines(person, p.view.settings)[0], 'Cher');
});
test('partial dates retain precision, handle leap years and do not fabricate age', () => {
  assert.deepEqual(parseDate('1980'), { year: 1980 }); assert.deepEqual(parseDate('~1980-02'), { year: 1980, month: 2, approximate: true });
  assert.throws(() => parseDate('1900-02-29')); assert.ok(parseDate('2000-02-29')); assert.throws(() => parseDate('2020-13'));
  const p = { id: 'p', names: {}, biography: '', lifeStatus: 'alive', birth: { year: 1980 } };
  assert.equal(age(p, new Date(2026, 8, 10)), '45–46 лет');
  p.birth = { year: 1980, month: 9, day: 11 }; assert.equal(age(p, new Date(2026, 8, 10)), '45 лет');
  assert.equal(age(p, new Date(2026, 8, 11)), '46 лет');
  p.lifeStatus = 'unknown'; assert.equal(age(p), ''); p.lifeStatus = 'dead'; assert.equal(age(p), '');
  p.death = { year: 2020, month: 9, day: 11 }; assert.equal(age(p), '40 лет');
});
test('view filters keep original people and relationships, including two parents', () => {
  const p = newProject(), root = addPerson(p), a = addPerson(p, root), b = addPerson(p, a), other = addPerson(p);
  p.relationships.push({ id: 'second-parent', kind: 'parent-child', parentId: other, childId: a, order: 0 });
  const data = JSON.stringify(p.people); p.view.filter = 'ancestors'; p.view.focusId = a;
  assert.deepEqual(visiblePeople(p), new Set([a, root, other]));
  p.view.filter = 'descendants'; assert.deepEqual(visiblePeople(p), new Set([a, b]));
  p.view.filter = 'family'; assert.deepEqual(visiblePeople(p), new Set([a, root, b, other]));
  assert.equal(JSON.stringify(p.people), data); autoLayout(p); assert.equal(Object.keys(p.view.nodes).length, 4); decode(encode(p));
});
test('key mapping supports repeated child entry and respects form editing', () => {
  const e = { key: 'Tab', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false };
  assert.equal(keyIntent(e, false), 'child-stay'); assert.equal(keyIntent({ ...e, shiftKey: true }, false), 'child');
  assert.equal(keyIntent(e, true), undefined); assert.equal(keyIntent({ ...e, key: 'Enter' }, false), 'sibling');
  assert.equal(keyIntent({ ...e, key: 's', ctrlKey: true }, true), 'save');
});
test('deep layout uses no recursive call stack', () => {
  const p = newProject();
  for (let i = 0; i < 5000; i++) {
    p.people.push({ id: `p${i}`, names: {}, biography: '', lifeStatus: 'unknown', sex: 'unknown', suffixMode: 'auto' });
    if (i) p.relationships.push({ id: `r${i}`, kind: 'parent-child', parentId: `p${i - 1}`, childId: `p${i}`, order: 0 });
  }
  autoLayout(p); assert.equal(depthFirst(p).length, 5000); assert.equal(Object.keys(p.view.nodes).length, 5000); decode(encode(p));
});
