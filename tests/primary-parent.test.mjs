import test from 'node:test';
import assert from 'node:assert/strict';
import { newProject, addPerson, createPrimaryParent, assignSecondaryParent, parent, children, isBlank, depthFirst } from '../dist/domain.js';
import { encode, decode } from '../dist/persistence.js';
import { autoLayout } from '../dist/layout.js';

test('a newly discovered primary ancestor extends the whole existing dynasty upward', () => {
  const p = newProject(), root = addPerson(p), a = addPerson(p, root), b = addPerson(p, root), grandchild = addPerson(p, a);
  p.houses.push({ id: 'house', name: 'Дом', color: '#aabbcc' });
  p.people[0].houseId = 'house';
  p.view.childOrder[root] = [b, a];
  const existingPeople = structuredClone(p.people), existingRelations = structuredClone(p.relationships);
  const ancestor = createPrimaryParent(p, root), person = p.people.find(x => x.id === ancestor);
  assert.ok(isBlank(person)); assert.deepEqual(person.names, {}); assert.equal(person.sex, 'unknown');
  assert.equal(person.houseId, 'house'); assert.equal(parent(p, root), ancestor);
  assert.deepEqual(p.people.slice(0, existingPeople.length), existingPeople);
  assert.deepEqual(p.relationships.slice(0, existingRelations.length), existingRelations);
  assert.deepEqual(children(p, root), [b, a]);
  assert.deepEqual(depthFirst(p), [ancestor, root, b, a, grandchild]);
  autoLayout(p); assert.ok(p.view.nodes[ancestor].y < p.view.nodes[root].y);
  const older = createPrimaryParent(p, ancestor);
  assert.equal(parent(p, ancestor), older);
  assert.deepEqual(decode(encode(p)).project, p);
});

test('creating a primary ancestor preserves the secondary parent and rejects replacing a known primary atomically', () => {
  const p = newProject(), child = addPerson(p), second = addPerson(p);
  assignSecondaryParent(p, child, second);
  const secondRelation = structuredClone(p.relationships[0]);
  const primary = createPrimaryParent(p, child);
  assert.equal(parent(p, child), primary);
  assert.deepEqual(p.relationships[0], secondRelation);
  const before = encode(p);
  assert.throws(() => createPrimaryParent(p, child), /Основной родитель уже/);
  assert.throws(() => createPrimaryParent(p, 'missing'), /не найден/);
  assert.equal(encode(p), before);
});
