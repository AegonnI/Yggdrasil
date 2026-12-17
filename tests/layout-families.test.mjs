import test from 'node:test';
import assert from 'node:assert/strict';
import { newProject, addPerson, assignSecondaryParent, addDescentLink, visiblePeople, children } from '../dist/domain.js';
import { calculateLayout, autoLayout, CARD_W, CARD_H } from '../dist/layout.js';
import { decode, encode } from '../dist/persistence.js';
import { edgePaths } from '../dist/edges.js';
import { cloneProject, restoreSnapshot, snapshot } from '../dist/snapshot.js';

function validateGeometry(p, nodes) {
  const visible = new Set(Object.keys(nodes)), adj = new Map([...visible].map(id => [id, []]));
  for (const [a, b] of [...p.relationships.map(r => [r.parentId, r.childId]), ...p.descentLinks.map(r => [r.ancestorId, r.descendantId]), ...p.marriages.map(m => m.partnerIds)]) {
    if (visible.has(a) && visible.has(b)) { adj.get(a).push(b); adj.get(b).push(a); }
  }
  const seen = new Set(), bounds = [];
  for (const id of visible) {
    if (seen.has(id)) continue; const q = [id]; seen.add(id);
    for (let i = 0; i < q.length; i++) for (const next of adj.get(q[i])) if (!seen.has(next)) { seen.add(next); q.push(next); }
    bounds.push({ left: Math.min(...q.map(id => nodes[id].x)), right: Math.max(...q.map(id => nodes[id].x)) + CARD_W });
  }
  bounds.sort((a, b) => a.left - b.left);
  for (let i = 1; i < bounds.length; i++) assert.ok(bounds[i - 1].right < bounds[i].left, 'independent families interleave');
  const entries = Object.values(nodes);
  for (let i = 0; i < entries.length; i++) for (let j = i + 1; j < entries.length; j++) {
    const a = entries[i], b = entries[j];
    assert.ok(a.x + CARD_W <= b.x || b.x + CARD_W <= a.x || a.y + CARD_H <= b.y || b.y + CARD_H <= a.y, 'cards overlap');
  }
  // External secondary links can conflict with each other. They use routed
  // bottom/top ports instead of stretching the pre-built primary trees.
  for (const r of [...p.relationships.filter(r => r.role !== 'secondary'), ...p.descentLinks.map(r => ({ parentId: r.ancestorId, childId: r.descendantId }))]) {
    if (visible.has(r.parentId) && visible.has(r.childId)) assert.ok(nodes[r.parentId].y + CARD_H < nodes[r.childId].y);
  }
}

test('spouse fills the real free slot between a sibling and the partner with three children', () => {
  const p = newProject(), root = addPerson(p), older = addPerson(p, root), partner = addPerson(p, root);
  addPerson(p, older); const kids = [addPerson(p, partner), addPerson(p, partner), addPerson(p, partner)], spouse = addPerson(p);
  for (const child of kids) assignSecondaryParent(p, child, spouse);
  p.marriages.push({ id: 'm', partnerIds: [partner, spouse] });
  const before = encode(p), n = calculateLayout(p); validateGeometry(p, n);
  assert.equal(n[partner].y, n[spouse].y);
  assert.equal(n[partner].x - n[spouse].x, 290);
  assert.ok(n[older].x + CARD_W < n[spouse].x);
  assert.deepEqual(children(p, partner), kids); assert.equal(encode(p), before);
});

test('connected trees stay together across unrelated houses and disconnected branches of the same house', () => {
  const p = newProject(); p.houses.push({ id: 'a', name: 'A', color: '#ff0000' }, { id: 'b', name: 'B', color: '#00ff00' });
  function branch(size, house) {
    const root = addPerson(p); p.people.at(-1).houseId = house; const ids = [root];
    for (let i = 1; i < size; i++) { ids.push(addPerson(p, ids[Math.floor((i - 1) / 2)])); p.people.at(-1).houseId = house; }
    return ids;
  }
  const a = branch(18, 'a'), unrelated = branch(12, 'b'), b = branch(8, 'b');
  branch(6, 'a'); branch(4, 'b');
  assignSecondaryParent(p, a.at(-1), b[1]);
  const before = encode(p), n = calculateLayout(p); validateGeometry(p, n);
  const linkedLeft = Math.min(...[...a, ...b].map(id => n[id].x)), linkedRight = Math.max(...[...a, ...b].map(id => n[id].x)) + CARD_W;
  assert.ok(unrelated.every(id => n[id].x + CARD_W < linkedLeft || n[id].x > linkedRight));
  assert.deepEqual(calculateLayout(p), n); assert.equal(encode(p), before);
  for (const mode of ['basic', 'ego']) for (const houseId of [undefined, 'a', 'b']) {
    p.view.layoutMode = mode; p.view.egoId = a[1]; p.view.houseId = houseId;
    validateGeometry(p, calculateLayout(p));
  }
});

test('a co-parent is placed beside its partner without reshaping either conflicting tree', () => {
  const p = newProject(), a = addPerson(p), a1 = addPerson(p, a), a2 = addPerson(p, a1), aSide = addPerson(p, a);
  const b = addPerson(p), b1 = addPerson(p, b), b2 = addPerson(p, b1), bSide = addPerson(p, b);
  // The person graph is acyclic, but rigid tree offsets cannot satisfy both
  // cross-links. Neither primary tree may be stretched to force that alignment.
  assignSecondaryParent(p, aSide, b2); assignSecondaryParent(p, bSide, a2);
  const spouse = addPerson(p), child1 = addPerson(p, spouse), child2 = addPerson(p, spouse); addPerson(p, child1);
  assignSecondaryParent(p, child1, a2); assignSecondaryParent(p, child2, a2);
  p.marriages.push({ id: 'couple', partnerIds: [a2, spouse] });
  const n = calculateLayout(p); validateGeometry(p, n);
  assert.equal(n[a2].y, n[spouse].y); assert.ok(Math.abs(n[a2].x - n[spouse].x) <= 305);
  assert.equal(n[child1].y - n[spouse].y, 166);
  assert.deepEqual(calculateLayout(p), n);
});

test('independent deep trees cannot cross each other through empty generations at any forest size', () => {
  const p = newProject();
  for (let i = 0; i < 170; i++) {
    const root = addPerson(p), child = addPerson(p, root); if (i % 2) { addPerson(p, root); addPerson(p, child); }
  }
  const n = calculateLayout(p); validateGeometry(p, n); assert.equal(Object.keys(n).length, p.people.length);
  assert.deepEqual(calculateLayout(p), n);
});

test('descent and hidden marriages still connect families for placement; visibility is reversible and backward compatible', () => {
  const p = newProject(), a = addPerson(p), aa = addPerson(p, a), b = addPerson(p), unrelated = addPerson(p); addPerson(p, b);
  p.marriages.push({ id: 'm', partnerIds: [aa, b] }); addDescentLink(p, b, unrelated);
  p.view.nodes = calculateLayout(p); const n = structuredClone(p.view.nodes);
  p.view.settings.showMarriages = false;
  assert.deepEqual(calculateLayout(p), n); assert.ok(!edgePaths(p, visiblePeople(p)).some(e => e.marriage));
  for (const copy of [decode(encode(p)).project, cloneProject(p), restoreSnapshot(snapshot(p, new Map()))]) {
    assert.equal(copy.view.settings.showMarriages, false); assert.deepEqual(copy.marriages, p.marriages);
  }
  delete p.view.settings.showMarriages;
  const old = decode(encode(p)); assert.equal(old.migrated, false); assert.equal(old.project.view.settings.showMarriages, undefined);
  assert.equal(edgePaths(old.project, visiblePeople(old.project)).filter(e => e.marriage).length, 1);
  p.view.settings.showMarriages = 'no'; assert.throws(() => encode(p), /видимость брачных/);
});

test('a descent chain is a vertical layout spine, including above a person with a secondary parent', () => {
  const p = newProject(), garm = addPerson(p), leylorro = addPerson(p, garm), meyrok = addPerson(p), rikeyro = addPerson(p, meyrok);
  const mother = addPerson(p), a = addPerson(p, rikeyro), b = addPerson(p, rikeyro);
  assignSecondaryParent(p, a, mother); addPerson(p, b); addPerson(p, b); addPerson(p, b);
  addDescentLink(p, leylorro, meyrok);
  const before = encode(p);
  for (const mode of ['basic', 'ego']) {
    p.view.layoutMode = mode; p.view.egoId = meyrok;
    const n = calculateLayout(p); validateGeometry(p, n);
    for (const [i, id] of [garm, leylorro, meyrok, rikeyro].entries()) {
      assert.equal(n[id].y, i * 166); assert.equal(n[id].x, n[garm].x);
    }
    assert.equal(n[a].y, n[b].y);
  }
  p.view.layoutMode = 'basic'; delete p.view.egoId; assert.equal(encode(p), before);
  // Direct primary parenthood retains priority; a secondary parent must not
  // turn the unspecified ancestor into a side branch instead of the spine.
  const second = addPerson(p); assignSecondaryParent(p, meyrok, second);
  const n = calculateLayout(p); validateGeometry(p, n);
  assert.equal(n[leylorro].x, n[meyrok].x); assert.equal(n[meyrok].y - n[leylorro].y, 166);
  p.view.nodes[meyrok] = { x: -1000, y: -1000, pinned: true }; autoLayout(p, true);
  assert.deepEqual(p.view.nodes, n); assert.deepEqual(calculateLayout(decode(encode(p)).project), n);
  p.view.filter = 'ancestors'; p.view.focusId = rikeyro; validateGeometry(p, calculateLayout(p));
});

test('a conflict in other trees cannot split brothers or stretch their descendants into separate rows', () => {
  const p = newProject(), a = addPerson(p), a1 = addPerson(p, a), a2 = addPerson(p, a1), aSide = addPerson(p, a);
  const b = addPerson(p), b1 = addPerson(p, b), b2 = addPerson(p, b1), bSide = addPerson(p, b);
  assignSecondaryParent(p, aSide, b2); assignSecondaryParent(p, bSide, a2);
  const motherRoot = addPerson(p), mother1 = addPerson(p, motherRoot), mother2 = addPerson(p, mother1), mother = addPerson(p, mother2);
  const father = addPerson(p), beyron = addPerson(p, father), veylis = addPerson(p, father), beylis = addPerson(p, beyron), valerius = addPerson(p, veylis);
  assignSecondaryParent(p, beylis, mother);
  const before = encode(p);
  for (const mode of ['basic', 'ego']) {
    p.view.layoutMode = mode; p.view.egoId = beyron;
    const n = calculateLayout(p); validateGeometry(p, n);
    assert.equal(n[beyron].y, n[veylis].y); assert.equal(n[beylis].y, n[valerius].y);
    assert.equal(n[beyron].y - n[father].y, 166); assert.equal(n[beylis].y - n[beyron].y, 166);
    assert.ok(n[mother].y + CARD_H < n[beylis].y);
    assert.deepEqual(calculateLayout(p), n);
  }
  p.view.layoutMode = 'basic'; delete p.view.egoId; assert.equal(encode(p), before);
});

test('a secondary link inside a primary tree leaves siblings aligned and enters the child from above', () => {
  const p = newProject(), root = addPerson(p), a = addPerson(p, root), b = addPerson(p, root);
  assignSecondaryParent(p, a, b);
  p.view.nodes = calculateLayout(p); validateGeometry(p, p.view.nodes);
  assert.equal(p.view.nodes[a].y, p.view.nodes[b].y);
  const edge = edgePaths(p, visiblePeople(p)).find(e => e.secondary);
  assert.ok(edge.points[1][1] > edge.points[0][1]); assert.ok(edge.points.at(-2)[1] < edge.points.at(-1)[1]);
});
