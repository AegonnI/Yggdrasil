import type { Position } from './domain.js';

export const CARD_W = 250, CARD_H = 72, STEP_X = 290, STEP_Y = 166, TREE_GAP = 55;
export type LayoutNodes = Record<string, Position>;
export type LayoutBlock = { ids: string[]; width: number };
export type LayoutLink = { a: string; b: string; weight: number; dy: number; parent?: boolean };
type Offset = { x: number; row: number };
type Interval = { left: number; right: number };
type Profile = Map<number, Interval[]>;

function merge(intervals: Interval[]): Interval[] {
  intervals.sort((a, b) => a.left - b.left);
  const result: Interval[] = [];
  for (const interval of intervals) {
    const last = result.at(-1);
    if (last && interval.left < last.right - 0.01) last.right = Math.max(last.right, interval.right);
    else result.push({ ...interval });
  }
  return result;
}
function median(values: { value: number; weight: number }[]): number {
  values.sort((a, b) => a.value - b.value);
  const half = values.reduce((sum, x) => sum + x.weight, 0) / 2;
  let cumulative = 0;
  for (const x of values) { cumulative += x.weight; if (cumulative >= half) return x.value; }
  return 0;
}

/** Stage two has only translation variables. Local positions are read-only:
 * no rank repair, moving individual ancestors, scaling or stretching is allowed.
 * Profiles reserve cards and internal line corridors, including holes between
 * siblings. Disconnected families retain separate horizontal spans. */
export function packTrees(local: Readonly<LayoutNodes>, blocks: LayoutBlock[], blockOf: Map<string, number>, links: LayoutLink[],
  internalEdges: { parentId: string; childId: string }[], siblingOrder: [string, string][], ego?: number, alignHouses = false): LayoutNodes {
  const contacts = blocks.map(() => new Map<number, number>()), incident = blocks.map(() => [] as LayoutLink[]);
  for (const link of links) {
    const a = blockOf.get(link.a)!, b = blockOf.get(link.b)!; if (a === b) continue;
    contacts[a]!.set(b, (contacts[a]!.get(b) ?? 0) + link.weight); contacts[b]!.set(a, (contacts[b]!.get(a) ?? 0) + link.weight);
    incident[a]!.push(link); incident[b]!.push(link);
  }
  const seen = new Set<number>(), groups: number[][] = [];
  for (const seed of ego === undefined ? blocks.map((_, i) => i) : [ego, ...blocks.map((_, i) => i)]) {
    if (seen.has(seed)) continue;
    const group = [seed]; seen.add(seed);
    for (let i = 0; i < group.length; i++) for (const next of contacts[group[i]!]!.keys()) if (!seen.has(next)) { seen.add(next); group.push(next); }
    groups.push(group);
  }
  const compactGroups = new Set(groups.filter(group => {
    const size = group.reduce((sum, b) => sum + blocks[b]!.ids.length, 0);
    // Keep contour packing for fragmented families within the existing work budget.
    return size <= 5000 && (group.length <= 160 || (alignHouses && group.length * size <= 400000));
  }));
  const compactBlocks = new Set([...compactGroups].flat());
  const profiles = blocks.map(() => new Map() as Profile);
  const add = (b: number, row: number, left: number, right: number) => {
    const intervals = profiles[b]!.get(row) ?? []; intervals.push({ left, right }); profiles[b]!.set(row, intervals);
  };
  for (const b of compactBlocks) for (const id of blocks[b]!.ids) add(b, Math.round(local[id]!.y / STEP_Y) * 2, local[id]!.x, local[id]!.x + CARD_W);
  for (const r of internalEdges) {
    const b = blockOf.get(r.parentId)!; if (!compactBlocks.has(b) || b !== blockOf.get(r.childId)) continue;
    const a = local[r.parentId]!, c = local[r.childId]!;
    const from = Math.round(a.y / STEP_Y) * 2, to = Math.round(c.y / STEP_Y) * 2;
    if (to <= from) continue; // Extra secondary links never reshape the local tree.
    const x1 = a.x + CARD_W / 2, x2 = c.x + CARD_W / 2;
    add(b, from + 1, Math.min(x1, x2), Math.max(x1, x2));
    for (let row = from + 2; row < to; row++) add(b, row, x2 - 1, x2 + 1);
  }
  for (const profile of profiles) for (const [row, intervals] of profile) profile.set(row, merge(intervals));
  const heights = blocks.map(block => block.ids.reduce((height,id) => Math.max(height,local[id]!.y / STEP_Y),0));
  const siblingConstraints = blocks.map(() => [] as { other: number; delta: number; upper: boolean }[]);
  for (const [a,c] of siblingOrder) {
    const first = blockOf.get(a)!, second = blockOf.get(c)!;
    if (first === second) continue;
    const delta = local[c]!.x - STEP_X - local[a]!.x;
    siblingConstraints[first]!.push({other:second,delta,upper:true});
    siblingConstraints[second]!.push({other:first,delta:-delta,upper:false});
  }
  const nodes: LayoutNodes = {}; let cursor = 0;
  for (const group of groups) {
    const anchor = ego !== undefined && group.includes(ego) ? ego : [...group].sort((a, b) => blocks[b]!.ids.length - blocks[a]!.ids.length || a - b)[0]!;
    const order = [anchor], queued = new Set(order);
    for (let i = 0; i < order.length; i++) for (const [next] of [...contacts[order[i]!]!].sort((a, b) => b[1] - a[1] || a[0] - b[0])) if (!queued.has(next)) { queued.add(next); order.push(next); }
    const offsets = new Map<number, Offset>(), compact = compactGroups.has(group);
    const span = (b: number, candidate: Offset) => {
      let left = candidate.x, right = left + blocks[b]!.width, top = candidate.row, bottom = top + heights[b]!;
      for (const [other, offset] of offsets) if (other !== b) {
        left = Math.min(left, offset.x); right = Math.max(right, offset.x + blocks[other]!.width); top = Math.min(top, offset.row);
        bottom = Math.max(bottom,offset.row + heights[other]!);
      }
      return right - left + (bottom - top) * STEP_Y;
    };
    const targetsFor = (b: number) => {
      const targets: { x: number; row: number; weight: number; parent: boolean; ownParent: boolean }[] = [];
      for (const link of incident[b]!) {
        const ownParent = blockOf.get(link.a) === b, own = ownParent ? link.a : link.b, other = ownParent ? link.b : link.a;
        const offset = offsets.get(blockOf.get(other)!); if (!offset) continue;
        targets.push({ x: offset.x + local[other]!.x - local[own]!.x,
          row: offset.row + (local[other]!.y - local[own]!.y + (ownParent ? -link.dy : link.dy)) / STEP_Y,
          weight: link.weight, parent: !!link.parent, ownParent });
      }
      return targets;
    };
    const bestPosition = (b: number) => {
      const targets = targetsFor(b);
      const cost = (offset: Offset) => targets.reduce((sum, t) => {
        const vertical = (offset.row - t.row) * STEP_Y;
        // Prefer a normal downward link. Contradictory cross-tree links use the
        // fixed bottom/top routing ports; they never stretch either house.
        const inversion = t.parent ? Math.max(0, t.ownParent ? vertical : -vertical) : 0;
        return sum + t.weight * (Math.abs(offset.x - t.x) + Math.abs(vertical) + 3 * inversion);
      }, 0);
      const desiredX = median(targets.map(t => ({ value: t.x, weight: t.weight }))), desiredRow = Math.round(median(targets.map(t => ({ value: t.row, weight: t.weight }))));
      const rows = new Set([desiredRow]);
      const old = offsets.get(b); if (old) rows.add(old.row);
      for (const t of [...targets].sort((a, c) => Math.abs(a.row - desiredRow) - Math.abs(c.row - desiredRow)).slice(0, 20)) rows.add(Math.round(t.row));
      const occupied: Profile = new Map();
      for (const [other, offset] of offsets) if (other !== b) for (const [row, intervals] of profiles[other]!) {
        const key = row + offset.row * 2, list = occupied.get(key) ?? [];
        for (const i of intervals) list.push({ left: i.left + offset.x, right: i.right + offset.x }); occupied.set(key, list);
      }
      let low = -Infinity, high = Infinity;
      for (const constraint of siblingConstraints[b]!) {
        const other = offsets.get(constraint.other); if (!other) continue;
        const limit = other.x + constraint.delta;
        if (constraint.upper) high = Math.min(high, limit);
        else low = Math.max(low, limit);
      }
      let best: Offset | undefined, bestCost = Infinity, bestSpan = Infinity;
      for (const row of rows) {
        const forbidden: Interval[] = [];
        for (const [ownRow, intervals] of profiles[b]!) for (const a of intervals) for (const c of occupied.get(ownRow + row * 2) ?? []) {
          const gap = ownRow % 2 ? 12 : 40; forbidden.push({ left: c.left - a.right - gap, right: c.right - a.left + gap });
        }
        const intervals = merge(forbidden), desired = Math.max(low, Math.min(high, desiredX));
        let xs = [desired];
        for (const interval of intervals) if (desired > interval.left + 0.01 && desired < interval.right - 0.01) { xs = [interval.left, interval.right]; break; }
        for (const x of xs) {
          if (x < low - 0.01 || x > high + 0.01) continue;
          const candidate = { x, row }, candidateCost = cost(candidate), candidateSpan = span(b, candidate);
          if (candidateCost < bestCost - 0.01 || (Math.abs(candidateCost - bestCost) < 0.01 && (candidateSpan < bestSpan - 0.01 || (Math.abs(candidateSpan - bestSpan) < 0.01 && x < (best?.x ?? Infinity))))) {
            best = candidate; bestCost = candidateCost; bestSpan = candidateSpan;
          }
        }
      }
      // Separate rectangles remain a finite safe fallback for an incompatible
      // horizontal sibling constraint; local tree geometry is still untouched.
      if (!best) { let right = 0; for (const [other, offset] of offsets) if (other !== b) right = Math.max(right, offset.x + blocks[other]!.width + TREE_GAP); best = { x: right, row: desiredRow }; }
      return { offset: best, cost };
    };
    let fallbackX = 0;
    for (const b of order) {
      if (compact && b !== anchor) offsets.set(b, bestPosition(b).offset);
      else {
        // Large groups keep disjoint horizontal spans. Solve only the translation
        // in rows, relative to already placed endpoints, never to the global top.
        let row = 0;
        if (alignHouses && b !== anchor) {
          const targets = targetsFor(b);
          let low = -Infinity, high = Infinity;
          for (const t of targets) if (t.parent) {
            if (t.ownParent) high = Math.min(high, t.row);
            else low = Math.max(low, t.row);
          }
          row = median(targets.map(t => ({value:t.row, weight:t.weight})));
          if (low <= high) row = Math.max(low, Math.min(high, row));
        }
        offsets.set(b, {x:fallbackX, row});
      }
      fallbackX += blocks[b]!.width + TREE_GAP;
    }
    if (compact && group.length <= 80) for (let pass = 0; pass < 4; pass++) {
      let changed = false;
      for (const b of [...order].reverse()) if (b !== anchor) {
        const old = offsets.get(b)!, best = bestPosition(b);
        if (best.cost(best.offset) < best.cost(old) - 0.01 || (Math.abs(best.cost(best.offset) - best.cost(old)) < 0.01 && span(b, best.offset) < span(b, old) - 0.01)) { offsets.set(b, best.offset); changed = true; }
      }
      if (!changed) break;
    }
    let left = Infinity, right = -Infinity, top = Infinity;
    for (const b of group) for (const id of blocks[b]!.ids) {
      const offset = offsets.get(b)!, x = local[id]!.x + offset.x, y = local[id]!.y + offset.row * STEP_Y;
      left = Math.min(left, x); right = Math.max(right, x + CARD_W); top = Math.min(top, y);
    }
    for (const b of group) for (const id of blocks[b]!.ids) { const offset = offsets.get(b)!; nodes[id] = { ...local[id]!, x: local[id]!.x + offset.x - left + cursor, y: local[id]!.y + offset.row * STEP_Y - top }; }
    cursor += right - left + TREE_GAP;
  }
  return nodes;
}
