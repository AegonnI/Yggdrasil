import { children, compareBirth, orderedChildMap, visiblePeople, type Position, type Project, type ProjectGraph, type Relationship, type View } from './domain.js';
import { packTrees, CARD_W, CARD_H, STEP_X, STEP_Y, type LayoutBlock, type LayoutLink } from './layout-packing.js';
export { CARD_W, CARD_H } from './layout-packing.js';
type Nodes = Record<string, Position>;
export type LayoutProject = ProjectGraph & Pick<Project,'marriages'>;

/** Pure calculation over the visible graph: hidden people never reserve space. */
export function calculateLayout(p: LayoutProject): Nodes {
  const visible = visiblePeople(p), visibleRecords=p.people.filter(x=>visible.has(x.id)), ids=visibleRecords.map(x=>x.id);
  const petsOnly = p.view.filter === 'pets', petIds = new Set(visibleRecords.filter(person => person.pet).map(person => person.id));
  const lineageVisible = petsOnly ? petIds : visible;
  // Descent is a layout constraint only; it never enters the actual parent graph.
  const relationships=p.relationships.filter(r=>lineageVisible.has(r.parentId) && lineageVisible.has(r.childId));
  const descentLinks=p.descentLinks.filter(r=>lineageVisible.has(r.ancestorId) && lineageVisible.has(r.descendantId));
  const edges: Relationship[] = [...relationships, ...descentLinks.map(r => ({ id: r.id, kind: 'parent-child' as const, parentId: r.ancestorId, childId: r.descendantId, order: 0 }))];
  if (!ids.length) return {};
  if (p.view.filter === 'ancestors') return ancestorLayout(ids, edges, p.view.focusId);
  const people = new Map(visibleRecords.map(x => [x.id, x]));
  const ordered = orderedChildMap({people:visibleRecords,relationships,view:p.view}), primary = new Map<string, string>();
  for (const r of descentLinks) {
    const list = ordered.get(r.ancestorId) ?? []; if (!list.includes(r.descendantId)) list.push(r.descendantId); ordered.set(r.ancestorId, list);
  }
  const storedPrimary = new Set(p.relationships.filter(r => r.role !== 'secondary').map(r => r.childId));
  const promoted = new Set<string>();
  for (const r of relationships) if (r.role !== 'secondary' && !primary.has(r.childId)) primary.set(r.childId, r.parentId);
  for (const r of relationships) if (!primary.has(r.childId) && storedPrimary.has(r.childId)) { primary.set(r.childId, r.parentId); promoted.add(r.childId); }
  for (const r of descentLinks) if (!primary.has(r.descendantId)) primary.set(r.descendantId, r.ancestorId);
  for (const r of relationships) if (!primary.has(r.childId)) primary.set(r.childId, r.parentId);
  // A named house has its own immutable tree. A known primary link into another
  // named house remains an external connection; an ancestor without a house can
  // still continue the same spine. House membership itself is never changed.
  const unified = p.view.filter === 'descendants' && !!p.view.focusId;
  const unitParent = unified ? primary : new Map([...primary].filter(([child, par]) => {
    const a = people.get(par)!.houseId, b = people.get(child)!.houseId;
    return promoted.has(child) || !a || !b || a === b;
  }));
  const adj = new Map<string, string[]>();
  for (const [par, kids] of ordered) adj.set(par, kids.filter(id => visible.has(id) && unitParent.get(id) === par));
  const roots = ids.filter(id => !unitParent.has(id)).sort((a, b) => compareBirth(people.get(a)!, people.get(b)!));
  const nodes: Nodes = {}, blockOf = new Map<string, number>();
  const blocks: LayoutBlock[] = [];
  for (const root of roots) {
    const block = blocks.length, members: string[] = [], stack = [{ id: root, depth: 0, exit: false }]; let leaf = 0;
    while (stack.length) {
      const item = stack.pop()!, kids = adj.get(item.id) ?? [];
      if (!item.exit) { members.push(item.id); blockOf.set(item.id, block); }
      if (!item.exit && kids.length) {
        stack.push({ ...item, exit: true });
        for (const id of [...kids].reverse()) stack.push({ id, depth: item.depth + 1, exit: false });
      } else {
        const x = kids.length ? (nodes[kids[0]!]!.x + nodes[kids.at(-1)!]!.x) / 2 : leaf++ * STEP_X;
        nodes[item.id] = { x, y: item.depth * STEP_Y, pinned: false };
      }
    }
    blocks.push({ ids: members, width: Math.max(CARD_W, (leaf - 1) * STEP_X + CARD_W) });
  }
  // Repeated marriages remain separate records and lines, but do not pull the
  // same pair together more strongly merely because it married twice.
  const spousePairs: [string, string][] = [], seenPairs = new Set<string>();
  for (const marriage of p.marriages) {
    const [a, b] = marriage.partnerIds, key = JSON.stringify([...marriage.partnerIds].sort());
    if (!lineageVisible.has(a) || !lineageVisible.has(b) || seenPairs.has(key)) continue;
    seenPairs.add(key); spousePairs.push([a, b]);
  }
  const distance = kinshipDistances(ids, edges, p.view.egoId, spousePairs);
  const proximityWeight = (a: string, b: string) => p.view.layoutMode === 'ego' && p.view.egoId
    ? 1 + 30 / (1 + Math.min(distance.get(a) ?? 1000, distance.get(b) ?? 1000)) ** 2 : 1;
  const weight = (r: Relationship) => proximityWeight(r.parentId, r.childId);
  const cross = edges.filter(r => blockOf.get(r.parentId) !== blockOf.get(r.childId));
  const coParents = new Map<string, { a: string; b: string; count: number }>();
  for (const r of relationships) if (r.role === 'secondary' && primary.has(r.childId) && primary.get(r.childId) !== r.parentId) {
    const a = r.parentId, b = primary.get(r.childId)!, key = JSON.stringify([a, b]);
    const pair = coParents.get(key) ?? { a, b, count: 0 }; pair.count++; coParents.set(key, pair);
  }
  const attractions: LayoutLink[] = [
    ...cross.map(r => ({ a: r.parentId, b: r.childId, weight: (r.role === 'secondary' ? 1 : 4) * weight(r), dy: STEP_Y, parent: true })),
    ...[...coParents.values()].filter(r => r.count > 1 && blockOf.get(r.a) !== blockOf.get(r.b)).map(r => ({ a: r.a, b: r.b, weight: 2 * r.count * proximityWeight(r.a, r.b), dy: 0 })),
    ...spousePairs.filter(([a, b]) => blockOf.get(a) !== blockOf.get(b)).map(([a, b]) => ({ a, b, weight: 2 * proximityWeight(a, b), dy: 0 }))
  ];
  for (const person of visibleRecords) {
    const pet = person.pet;
    if (!pet) continue;
    const owner = pet.activeOwnerId;
    if (owner && visible.has(owner) && blockOf.get(owner) !== blockOf.get(person.id)) {
      attractions.push({ a: owner, b: person.id, weight: 2, dy: 0 });
    }
    if (petsOnly) for (const former of pet.previousOwnerIds) {
      if (visible.has(former) && blockOf.get(former) !== blockOf.get(person.id)) {
        attractions.push({ a: former, b: person.id, weight: 1, dy: 0 });
      }
    }
  }
  const egoBlock = p.view.layoutMode === 'ego' && p.view.egoId ? blockOf.get(p.view.egoId) : undefined;
  const siblingOrder: [string, string][] = [];
  for (const [par, list] of ordered) {
    const kids = list.filter(id => visible.has(id) && primary.get(id) === par);
    for (let i = 1; i < kids.length; i++) siblingOrder.push([kids[i - 1]!, kids[i]!]);
  }
  return packTrees(nodes, blocks, blockOf, attractions, edges, siblingOrder, egoBlock, egoBlock !== undefined && p.view.filter === 'all');
}

function ranks(ids: string[], edges: Relationship[], reverse = false): Map<string, number> {
  const result = new Map(ids.map(id => [id, 0])), degree = new Map(ids.map(id => [id, 0])), adj = new Map<string, string[]>();
  for (const r of edges) {
    const a = reverse ? r.childId : r.parentId, b = reverse ? r.parentId : r.childId;
    degree.set(b, degree.get(b)! + 1); const list = adj.get(a) ?? []; list.push(b); adj.set(a, list);
  }
  const queue = ids.filter(id => !degree.get(id));
  for (let i = 0; i < queue.length; i++) for (const id of adj.get(queue[i]!) ?? []) {
    result.set(id, Math.max(result.get(id)!, result.get(queue[i]!)! + 1)); degree.set(id, degree.get(id)! - 1); if (!degree.get(id)) queue.push(id);
  }
  return result;
}
function ancestorLayout(ids: string[], edges: Relationship[], focus?: string): Nodes {
  const parents = new Map<string, string[]>(), hasChild = new Set<string>();
  for (const r of [...edges].sort((a, b) => Number(a.role === 'secondary') - Number(b.role === 'secondary'))) {
    const list = parents.get(r.childId) ?? []; list.push(r.parentId); parents.set(r.childId, list); hasChild.add(r.parentId);
  }
  const roots = ids.filter(id => !hasChild.has(id)).sort((a, b) => Number(b === focus) - Number(a === focus));
  const seen = new Set<string>(), tree = new Map<string, string[]>(), queue = [...roots]; roots.forEach(id => seen.add(id));
  for (let i = 0; i < queue.length; i++) for (const id of parents.get(queue[i]!) ?? []) if (!seen.has(id)) {
    seen.add(id); queue.push(id); const list = tree.get(queue[i]!) ?? []; list.push(id); tree.set(queue[i]!, list);
  }
  const depth = ranks(ids, edges, true); let max = 0;
  for (const value of depth.values()) max = Math.max(max, value);
  const nodes: Nodes = {}; let leaf = 0;
  for (const root of roots) {
    const stack = [{ id: root, exit: false }];
    while (stack.length) {
      const item = stack.pop()!, kids = tree.get(item.id) ?? [];
      if (!item.exit && kids.length) { stack.push({ ...item, exit: true }); for (const id of [...kids].reverse()) stack.push({ id, exit: false }); }
      else nodes[item.id] = { x: kids.length ? (nodes[kids[0]!]!.x + nodes[kids.at(-1)!]!.x) / 2 : leaf++ * STEP_X, y: (max - depth.get(item.id)!) * STEP_Y, pinned: false };
    }
    leaf += 0.2;
  }
  return nodes;
}
function kinshipDistances(ids: string[], edges: Relationship[], focus?: string, spouses: [string, string][] = []): Map<string, number> {
  const result = new Map<string, number>(); if (!focus || !ids.includes(focus)) return result;
  const adj = new Map<string, string[]>();
  for (const [a, b] of [...edges.map(r => [r.parentId, r.childId] as [string, string]), ...spouses]) {
    const aa = adj.get(a) ?? [], bb = adj.get(b) ?? []; aa.push(b); bb.push(a); adj.set(a, aa); adj.set(b, bb);
  }
  const queue = [focus]; result.set(focus, 0);
  for (let i = 0; i < queue.length; i++) for (const id of adj.get(queue[i]!) ?? []) if (!result.has(id)) { result.set(id, result.get(queue[i]!)! + 1); queue.push(id); }
  return result;
}
export function autoLayout(p: Project, reset = false): void {
  applyLayout(p.view, calculateLayout(p), reset);
}
export function applyLayout(view: View, computed: Nodes, reset: boolean): void {
  const filtered = view.filter !== 'all' || !!view.houseId || !!view.houseFilter;
  for (const [id, position] of Object.entries(computed)) if (reset || filtered || !view.nodes[id]?.pinned) view.nodes[id] = { ...view.nodes[id], ...position };
}
/** Continue a manually positioned branch upward without putting its new ancestor
 * on top of the pinned child. Creating an ancestor is not a filter reset. */
export function layoutNewPrimaryParent(p: Project, childId: string, parentId: string): void {
  const pins = Object.entries(p.view.nodes).filter(([, node]) => node.pinned);
  autoLayout(p);
  for (const [id, node] of pins) p.view.nodes[id] = node;
  const child = p.view.nodes[childId], ancestor = p.view.nodes[parentId];
  if (!child?.pinned || !ancestor) return;
  const occupied = [...visiblePeople(p)].filter(id => id !== parentId).map(id => p.view.nodes[id]).filter((node): node is Position => !!node);
  const position = { ...ancestor, x: child.x, y: child.y - STEP_Y, pinned: true };
  while (occupied.some(node => position.x < node.x + CARD_W && position.x + CARD_W > node.x && position.y < node.y + CARD_H && position.y + CARD_H > node.y)) position.y -= STEP_Y;
  p.view.nodes[parentId] = position;
}
/** A drop changes visible same-house sibling slots, not genealogy or hidden siblings. */
export function recordSiblingDrop(p: Project, id: string): boolean {
  const visible = visiblePeople(p), people = new Map(p.people.map(x => [x.id, x]));
  if (!p.view.nodes[id] || p.view.filter === 'ancestors') return false;
  const parents = new Map<string, Relationship>();
  for (const r of p.relationships) {
    if (!visible.has(r.parentId) || !visible.has(r.childId)) continue;
    if (p.view.filter === 'pets' && !(people.get(r.parentId)?.pet && people.get(r.childId)?.pet)) continue;
    if (!parents.has(r.childId) || r.role !== 'secondary') parents.set(r.childId, r);
  }
  const par = parents.get(id)?.parentId;
  if (!par) return false;
  const all = children(p, par);
  const peers = all.filter(x => parents.get(x)?.parentId === par && p.view.nodes[x] &&
    (parents.get(id)?.role === 'secondary' || parents.get(x)?.role === 'secondary' || p.view.filter === 'descendants' || people.get(x)?.houseId === people.get(id)?.houseId));
  if (!peers.includes(id) || peers.length < 2) return false;
  const sorted = [...peers].sort((a, b) => p.view.nodes[a]!.x - p.view.nodes[b]!.x || peers.indexOf(a) - peers.indexOf(b));
  if (sorted.every((x, i) => x === peers[i])) return false;
  const peerSet = new Set(peers); let i = 0;
  p.view.childOrder[par] = all.map(x => peerSet.has(x) ? sorted[i++]! : x);
  for (const peer of peers) if (p.view.nodes[peer]) p.view.nodes[peer] = { ...p.view.nodes[peer]!, pinned: false };
  return true;
}

