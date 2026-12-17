import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { newProject, addPerson, createPrimaryParent, assignSecondaryParent, children, visiblePeople } from '../dist/domain.js';
import { calculateLayout, autoLayout, layoutNewPrimaryParent, recordSiblingDrop, CARD_W, CARD_H } from '../dist/layout.js';
import { decode, encode } from '../dist/persistence.js';

function noOverlap(nodes) {
  const list = Object.values(nodes);
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const a = list[i], b = list[j];
    assert.ok(a.x + CARD_W <= b.x || b.x + CARD_W <= a.x || a.y + CARD_H <= b.y || b.y + CARD_H <= a.y, 'cards overlap');
  }
}
function allParentsAbove(p, nodes) { for (const r of p.relationships) if (nodes[r.childId] && nodes[r.parentId]) assert.ok(nodes[r.childId].y > nodes[r.parentId].y); }

test('birth order, creation fallback and drag override survive auto placement and save', () => {
  const p = newProject(), root = addPerson(p), young = addPerson(p, root), unknown1 = addPerson(p, root), old = addPerson(p, root), unknown2 = addPerson(p, root);
  p.people[1].birth = { year: 2000 }; p.people[3].birth = { year: 1980 };
  assert.deepEqual(children(p, root), [old, young, unknown1, unknown2]); autoLayout(p, true);
  assert.ok(p.view.nodes[old].x < p.view.nodes[young].x);
  p.view.nodes[unknown2].x = p.view.nodes[old].x - 100;
  assert.ok(recordSiblingDrop(p, unknown2)); autoLayout(p, true);
  assert.deepEqual(children(p, root), [unknown2, old, young, unknown1]); noOverlap(p.view.nodes);
  const restored = decode(encode(p)).project; autoLayout(restored, true); assert.deepEqual(restored.view.nodes, p.view.nodes);
  assert.deepEqual(restored.relationships, p.relationships);
  restored.view.childOrder = {}; autoLayout(restored, true); assert.deepEqual(children(restored, root), [old, young, unknown1, unknown2]);
});
test('filter layout is independent of hidden nodes and stale pinned coordinates', () => {
  const p = newProject(), root = addPerson(p), child = addPerson(p, root), grandchild = addPerson(p, child);
  for (let i = 0; i < 20; i++) addPerson(p, root);
  autoLayout(p); p.view.nodes[child] = { x: 90000, y: 90000, pinned: true };
  p.view.filter = 'descendants'; p.view.focusId = child; autoLayout(p);
  const subset = structuredClone(p); subset.people = p.people.filter(x => visiblePeople(p).has(x.id)); subset.relationships = p.relationships.filter(r => r.parentId === child);
  const expected = calculateLayout(subset); assert.deepEqual(calculateLayout(p), expected);
  assert.equal(p.view.nodes[child].x, 0); assert.equal(p.view.nodes[child].y, 0); assert.equal(p.view.nodes[grandchild].y, 166);
  assert.equal(p.view.nodes[child].pinned, false);
});
test('ancestors form a compact binary pedigree; shared ancestors are not duplicated', () => {
  const p = newProject(), gf1 = addPerson(p), gm1 = addPerson(p), gf2 = addPerson(p), gm2 = addPerson(p);
  const father = addPerson(p, gf1); assignSecondaryParent(p, father, gm1);
  const mom = addPerson(p, gf2); assignSecondaryParent(p, mom, gm2);
  const ego = addPerson(p, father); assignSecondaryParent(p, ego, mom);
  p.view.filter = 'ancestors'; p.view.focusId = ego;
  const nodes = calculateLayout(p); assert.equal(Object.keys(nodes).length, 7); noOverlap(nodes); allParentsAbove(p, nodes);
  assert.equal(nodes[ego].x, (nodes[father].x + nodes[mom].x) / 2); assert.equal(nodes[father].y, nodes[mom].y);
  assert.equal(nodes[ego].y, 332); assert.equal(nodes[gf1].y, 0);
  assignSecondaryParent(p, mom, gm1); const shared = calculateLayout(p); assert.equal(Object.keys(shared).length, 6); noOverlap(shared); allParentsAbove(p, shared);
});
test('nearby houses replace unrelated gaps and mother is aligned with the co-parent generation', () => {
  const p = newProject(), root = addPerson(p), a = addPerson(p, root), b = addPerson(p, a), child = addPerson(p, b);
  const unrelated = addPerson(p), mom = addPerson(p); assignSecondaryParent(p, child, mom);
  const nodes = calculateLayout(p); allParentsAbove(p, nodes); noOverlap(nodes);
  assert.equal(nodes[mom].y, nodes[b].y);
  assert.ok(Math.abs(nodes[mom].x - nodes[child].x) < Math.abs(nodes[unrelated].x - nodes[child].x));
  assert.deepEqual(calculateLayout(p), nodes);
});
test('house projection packs siblings without holes and drag preserves hidden slots', () => {
  const p = newProject(); p.houses.push({ id: 'h', name: 'H', color: '#ffdd66' });
  const root = addPerson(p), a = addPerson(p, root), b = addPerson(p, root), c = addPerson(p, root);
  p.people[0].houseId = 'h'; p.people[1].houseId = 'h'; p.people[3].houseId = 'h'; p.view.houseId = 'h'; autoLayout(p, true);
  assert.equal(p.view.nodes[c].x - p.view.nodes[a].x, 290);
  p.view.nodes[c].x = p.view.nodes[a].x - 30; recordSiblingDrop(p, c); assert.deepEqual(children(p, root), [c, b, a]);
  assert.equal(p.people.length, 4); assert.equal(p.relationships.length, 3);
});
test('v2 migration and validation protect order references', async () => {
  const { project: p } = decode(await readFile(new URL('./fixtures/v2.json', import.meta.url), 'utf8'));
  assert.equal(p.schemaVersion, 7); assert.equal(p.view.layoutMode, 'basic'); assert.deepEqual(p.view.childOrder, {});
  assert.deepEqual(p.view.nodes.p1, { x: 17, y: 29, pinned: true });
  p.view.childOrder.p1 = ['p2', 'p2']; assert.throws(() => encode(p), /ручной порядок/);
  p.view.childOrder.p1 = ['p1']; assert.throws(() => encode(p), /ручной порядок/);
  p.view.childOrder.p1 = ['p2']; p.view.egoId = 'missing'; assert.throws(() => encode(p), /режим раскладки/);
});
test('ego mode shortens immediate relative links in a ring of houses without changing data', () => {
  const p = newProject(), roots = [], kids = [];
  for (let i = 0; i < 6; i++) { const root = addPerson(p); roots.push(root); kids.push(addPerson(p, root)); }
  for (let i = 0; i < 6; i++) assignSecondaryParent(p, kids[i], roots[(i + 1) % 6]);
  const basic = calculateLayout(p), before = JSON.stringify([p.people, p.relationships]); let improvements = 0;
  for (let i = 0; i < roots.length; i++) {
    p.view.layoutMode = 'ego'; p.view.egoId = roots[i]; const ego = calculateLayout(p);
    const links = p.relationships.filter(r => r.role === 'secondary' && (r.parentId === roots[i] || r.childId === kids[i]));
    const cost = nodes => links.reduce((sum, r) => sum + Math.abs(nodes[r.parentId].x - nodes[r.childId].x), 0);
    assert.ok(cost(ego) <= cost(basic)); if (cost(ego) < cost(basic)) improvements++; noOverlap(ego); allParentsAbove(p, ego);
  }
  assert.equal(JSON.stringify([p.people, p.relationships]), before);
  assert.ok(improvements > 0);
});
test('a short maternal branch fits into unused generation space without widening the tree', () => {
  const p = newProject(), root = addPerson(p), kids = [];
  for (let i = 0; i < 5; i++) kids.push(addPerson(p, root));
  const mom = addPerson(p); assignSecondaryParent(p, kids[4], mom);
  const nodes = calculateLayout(p); noOverlap(nodes); allParentsAbove(p, nodes);
  assert.equal(nodes[mom].x, nodes[kids[4]].x); assert.equal(nodes[mom].y, nodes[root].y);
  assert.equal(Math.max(...Object.values(nodes).map(x => x.x)), 4 * 290);
});

test('marriage aligns an independent spouse with a deep partner and keeps their descendants below', () => {
  const p = newProject(), founder = addPerson(p), parent = addPerson(p, founder), partner = addPerson(p, parent);
  const unrelated = addPerson(p), spouse = addPerson(p), child = addPerson(p, spouse);
  p.marriages.push({ id: 'marriage', partnerIds: [partner, spouse] });
  const before = JSON.stringify([p.people, p.relationships, p.marriages]), nodes = calculateLayout(p);
  assert.equal(nodes[partner].y, nodes[spouse].y);
  assert.ok(Math.abs(nodes[partner].x - nodes[spouse].x) <= CARD_W + 55);
  assert.ok(Math.abs(nodes[partner].x - nodes[spouse].x) < Math.abs(nodes[partner].x - nodes[unrelated].x));
  assert.ok(nodes[child].y > nodes[spouse].y); noOverlap(nodes); allParentsAbove(p, nodes);
  assert.deepEqual(calculateLayout(p), nodes);
  assert.equal(JSON.stringify([p.people, p.relationships, p.marriages]), before);
});

test('marriage draws separate roots of the same house together without reordering children', () => {
  const p = newProject(), partner = addPerson(p), old = addPerson(p, partner), young = addPerson(p, partner);
  const unrelated = addPerson(p), spouse = addPerson(p);
  p.houses.push({ id: 'h', name: 'House', color: '#123456' }); p.people.forEach(person => { person.houseId = 'h'; });
  p.view.childOrder[partner] = [young, old];
  p.marriages.push({ id: 'marriage', partnerIds: [partner, spouse] });
  const nodes = calculateLayout(p); noOverlap(nodes); allParentsAbove(p, nodes);
  assert.equal(nodes[partner].y, nodes[spouse].y);
  assert.ok(Math.abs(nodes[partner].x - nodes[spouse].x) < Math.abs(nodes[partner].x - nodes[unrelated].x));
  assert.ok(nodes[young].x < nodes[old].x); assert.deepEqual(children(p, partner), [young, old]);
});

test('multiple and repeated marriages keep parent hierarchy, filters and pinned positions intact', () => {
  const p = newProject(), root = addPerson(p), child = addPerson(p, root), spouse = addPerson(p), otherSpouse = addPerson(p);
  const grandchild = addPerson(p, child); assignSecondaryParent(p, grandchild, spouse);
  p.marriages.push({ id: 'first', partnerIds: [child, spouse] }, { id: 'second', partnerIds: [child, otherSpouse] });
  const nodes = calculateLayout(p); noOverlap(nodes); allParentsAbove(p, nodes);
  assert.equal(nodes[child].y, nodes[spouse].y); assert.equal(nodes[child].y, nodes[otherSpouse].y);
  p.marriages.push({ id: 'repeat', partnerIds: [spouse, child] }); assert.deepEqual(calculateLayout(p), nodes);
  // Contradictory cross-generation marriage may not move a parent below its child.
  p.marriages.push({ id: 'cross-generation', partnerIds: [root, grandchild] });
  const conflicting = calculateLayout(p); noOverlap(conflicting); allParentsAbove(p, conflicting);
  p.view.nodes[child] = { x: 12345, y: 4567, pinned: true }; autoLayout(p);
  assert.deepEqual(p.view.nodes[child], { x: 12345, y: 4567, pinned: true });
  p.view.filter = 'descendants'; p.view.focusId = child;
  const filtered = calculateLayout(p), noMarriages = structuredClone(p); noMarriages.marriages = [];
  assert.deepEqual(filtered, calculateLayout(noMarriages));
  assert.deepEqual(Object.keys(filtered).sort(), [child, grandchild].sort());
});

test('spouses with their own ancestor trees remain near each other and repeated layout is stable in ego mode', () => {
  const p = newProject(), firstRoot = addPerson(p), firstPartner = addPerson(p, firstRoot);
  const secondRoot = addPerson(p), secondPartner = addPerson(p, secondRoot), unrelated = addPerson(p);
  const a = addPerson(p, firstPartner), b = addPerson(p, firstPartner);
  assignSecondaryParent(p, a, secondPartner); assignSecondaryParent(p, b, secondPartner);
  p.marriages.push({ id: 'parents', partnerIds: [firstPartner, secondPartner] });
  p.view.layoutMode = 'ego'; p.view.egoId = firstPartner;
  const nodes = calculateLayout(p); noOverlap(nodes); allParentsAbove(p, nodes);
  assert.equal(nodes[firstPartner].y, nodes[secondPartner].y);
  assert.ok(Math.abs(nodes[firstPartner].x - nodes[secondPartner].x) < Math.abs(nodes[firstPartner].x - nodes[unrelated].x));
  assert.ok(nodes[a].x < nodes[b].x); assert.deepEqual(calculateLayout(p), nodes);
});

test('a marriage cycle across generations has deterministic finite placement with parents above children', () => {
  const p = newProject(), a = addPerson(p), aa = addPerson(p, a), b = addPerson(p), bb = addPerson(p, b), c = addPerson(p), cc = addPerson(p, c);
  p.marriages.push({ id: 'ab', partnerIds: [aa, b] }, { id: 'bc', partnerIds: [bb, c] }, { id: 'ca', partnerIds: [cc, a] });
  const nodes = calculateLayout(p); noOverlap(nodes); allParentsAbove(p, nodes);
  assert.ok(Object.values(nodes).every(node => Number.isFinite(node.x) && Number.isFinite(node.y) && node.y >= 0));
  assert.deepEqual(calculateLayout(p), nodes);
  assert.ok(p.marriages.some(({ partnerIds: [first, second] }) => nodes[first].y !== nodes[second].y), 'incompatible spouses cannot all share a row');
});

test('new ancestors extend a pinned root upward around occupied space and stay pinned until explicit placement', () => {
  const p = newProject(), root = addPerson(p), firstChild = addPerson(p, root), secondChild = addPerson(p, root), blocker = addPerson(p);
  p.view.childOrder[root] = [secondChild, firstChild];
  p.view.nodes[root] = { x: 0, y: 0, pinned: true }; p.view.nodes[blocker] = { x: 0, y: -166, pinned: true };
  const originalPins = structuredClone({ root: p.view.nodes[root], blocker: p.view.nodes[blocker] });
  const ancestor = createPrimaryParent(p, root), before = JSON.stringify([p.people, p.relationships, p.view.childOrder]);
  layoutNewPrimaryParent(p, root, ancestor);
  assert.deepEqual(p.view.nodes[ancestor], { x: 0, y: -332, pinned: true });
  assert.deepEqual(p.view.nodes[root], originalPins.root); assert.deepEqual(p.view.nodes[blocker], originalPins.blocker);
  assert.equal(JSON.stringify([p.people, p.relationships, p.view.childOrder]), before); noOverlap(p.view.nodes);
  const earlierAncestor = createPrimaryParent(p, ancestor); layoutNewPrimaryParent(p, ancestor, earlierAncestor);
  assert.deepEqual(p.view.nodes[earlierAncestor], { x: 0, y: -498, pinned: true });
  autoLayout(p); assert.equal(p.view.nodes[ancestor].y, -332); assert.equal(p.view.nodes[earlierAncestor].y, -498);
  assert.deepEqual(p.view.nodes[root], originalPins.root); assert.deepEqual(p.view.nodes[blocker], originalPins.blocker);
  assert.deepEqual(children(p, root), [secondChild, firstChild]); noOverlap(p.view.nodes);
  autoLayout(p, true); assert.ok(Object.values(p.view.nodes).every(node => !node.pinned)); noOverlap(p.view.nodes); allParentsAbove(p, p.view.nodes);
  assert.ok(p.view.nodes[secondChild].x < p.view.nodes[firstChild].x);
});

test('new ancestor creation preserves existing pins with an unchanged house filter', () => {
  const p = newProject(), root = addPerson(p), blocker = addPerson(p);
  p.houses.push({ id: 'h', name: 'House', color: '#123456' }); p.people.forEach(person => { person.houseId = 'h'; }); p.view.houseId = 'h';
  p.view.nodes[root] = { x: 900, y: 20, pinned: true }; p.view.nodes[blocker] = { x: 900, y: -146, pinned: true };
  const ancestor = createPrimaryParent(p, root); layoutNewPrimaryParent(p, root, ancestor);
  assert.deepEqual(p.view.nodes[root], { x: 900, y: 20, pinned: true }); assert.deepEqual(p.view.nodes[blocker], { x: 900, y: -146, pinned: true });
  assert.deepEqual(p.view.nodes[ancestor], { x: 900, y: -312, pinned: true }); noOverlap(p.view.nodes);
});
