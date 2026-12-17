import test from 'node:test';
import assert from 'node:assert/strict';
import { newProject, addPerson, addDescentLink, reverseDescentLink, assignSecondaryParent, visiblePeople } from '../dist/domain.js';
import { calculateLayout, CARD_H, CARD_W } from '../dist/layout.js';
import { edgePaths } from '../dist/edges.js';
import { encode, decode } from '../dist/persistence.js';

function relative(nodes, ids) {
  const origin = nodes[ids[0]];
  return ids.map(id => ({ id, x: nodes[id].x - origin.x, y: nodes[id].y - origin.y }));
}
function noOverlap(nodes) {
  const all = Object.values(nodes);
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
    const a = all[i], b = all[j];
    assert.ok(a.x + CARD_W <= b.x || b.x + CARD_W <= a.x || a.y + CARD_H <= b.y || b.y + CARD_H <= a.y);
  }
}
function houseTree(p, house, count) {
  p.houses.push({ id: house, name: house, color: '#abcdef' });
  const ids = [addPerson(p)]; p.people.at(-1).houseId = house;
  for (let i = 1; i < count; i++) ids.push(addPerson(p, ids[i - 1]));
  return ids;
}
function isolated(p, ids) {
  const set = new Set(ids);
  return { ...p, people: p.people.filter(x => set.has(x.id)), marriages: [],
    relationships: p.relationships.filter(r => r.role !== 'secondary' && set.has(r.parentId) && set.has(r.childId)),
    descentLinks: p.descentLinks.filter(r => set.has(r.ancestorId) && set.has(r.descendantId)),
    view: { ...p.view, filter: 'all', houseId: undefined, egoId: undefined } };
}

test('external parenthood and marriages may translate houses but never change any internal coordinate difference', () => {
  const p = newProject(), a = houseTree(p, 'a', 3), aSide = addPerson(p, a[0]), b = houseTree(p, 'b', 3), bSide = addPerson(p, b[0]);
  a.push(aSide); b.push(bSide);
  const baris = houseTree(p, 'baris', 7), father = baris.at(-1), kids = Array.from({ length: 5 }, () => addPerson(p, father)); baris.push(...kids);
  const local = [a, b, baris].map(ids => relative(calculateLayout(isolated(p, ids)), ids));
  assignSecondaryParent(p, aSide, b[2]); assignSecondaryParent(p, bSide, a[2]);
  for (const child of kids) assignSecondaryParent(p, child, bSide);
  p.marriages.push({ id: 'external', partnerIds: [father, bSide] }, { id: 'other', partnerIds: [aSide, b[1]] });
  const domain = JSON.stringify([p.people, p.relationships, p.descentLinks, p.marriages]);
  for (const mode of ['basic', 'ego']) {
    p.view.layoutMode = mode; p.view.egoId = father;
    const nodes = calculateLayout(p); noOverlap(nodes);
    for (const [i, ids] of [a, b, baris].entries()) assert.deepEqual(relative(nodes, ids), local[i]);
    for (const child of kids) assert.equal(nodes[child].y - nodes[father].y, 166, 'Baris children must be exactly one row below father');
    assert.deepEqual(calculateLayout(p), nodes);
    p.view.nodes = nodes;
    for (const path of edgePaths(p, visiblePeople(p)).filter(e => !e.marriage)) {
      assert.ok(path.points[1][1] > path.points[0][1]); assert.ok(path.points.at(-2)[1] < path.points.at(-1)[1]);
    }
  }
  assert.equal(JSON.stringify([p.people, p.relationships, p.descentLinks, p.marriages]), domain);
});

test('a primary house change places a separate rigid tree while preserving the real relationship and child order', () => {
  const p = newProject(), a = houseTree(p, 'a', 2), bRoot = addPerson(p, a[0]);
  p.houses.push({ id: 'b', name: 'B', color: '#123456' }); p.people.at(-1).houseId = 'b';
  const b = [bRoot, addPerson(p, bRoot), addPerson(p, bRoot)], before = relative(calculateLayout(isolated(p, b)), b);
  p.view.childOrder[a[0]] = [bRoot, a[1]];
  const other = houseTree(p, 'c', 5); p.marriages.push({ id: 'm', partnerIds: [b[1], other.at(-1)] });
  const nodes = calculateLayout(p); noOverlap(nodes);
  assert.deepEqual(relative(nodes, b), before); assert.ok(nodes[bRoot].x < nodes[a[1]].x);
  assert.ok(p.relationships.some(r => r.parentId === a[0] && r.childId === bRoot));
});

test('reversing descent preserves its ID and source data, survives saving, and rejects alternate-path cycles atomically', () => {
  const p = newProject(), garm = addPerson(p), leylorro = addPerson(p, garm), meyrok = addPerson(p), child = addPerson(p, meyrok);
  const id = addDescentLink(p, meyrok, leylorro), domain = JSON.stringify([p.people, p.relationships]);
  reverseDescentLink(p, id); assert.deepEqual(p.descentLinks[0], { id, ancestorId: leylorro, descendantId: meyrok });
  const nodes = calculateLayout(p);
  assert.equal(nodes[leylorro].x, nodes[meyrok].x); assert.equal(nodes[meyrok].y - nodes[leylorro].y, 166); assert.equal(nodes[child].y - nodes[meyrok].y, 166);
  assert.equal(JSON.stringify([p.people, p.relationships]), domain); assert.deepEqual(decode(encode(p)).project.descentLinks, p.descentLinks);
  addDescentLink(p, leylorro, child); const before = encode(p);
  assert.throws(() => reverseDescentLink(p, p.descentLinks[1].id), /цикл/); assert.equal(encode(p), before);
  assert.throws(() => reverseDescentLink(p, 'missing'), /не найдена/);
});

test('descendant view keeps each branch together across houses and respects manual sibling order', () => {
  const p = newProject(), root = addPerson(p), left = addPerson(p,root), right = addPerson(p,root);
  const a = addPerson(p,left), b = addPerson(p,right), c = addPerson(p,left), d = addPerson(p,right);
  for (const [i,person] of p.people.entries()) person.houseId = ['one','one','two','two','one','one','two'][i];
  p.view.childOrder[root] = [left,right]; p.view.childOrder[left] = [c,a];
  p.view.filter = 'descendants'; p.view.focusId = root;
  const nodes = calculateLayout(p);
  assert.deepEqual([a,b,c,d].sort((u,v)=>nodes[u].x-nodes[v].x),[c,a,b,d]);
  assert.equal(new Set([a,b,c,d].map(id=>nodes[id].y)).size,1);
});
