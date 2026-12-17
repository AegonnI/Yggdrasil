import type { Project } from './domain.js';
import { cardBox, type CardBox } from './card-geometry.js';
export interface EdgePath { id: string; a: string; b: string; marriage: boolean; secondary: boolean; descent?: boolean; ownership?: boolean; formerOwner?: boolean; repeat?: number; flexible?: boolean; lane?: number; points: [number, number][] }
interface BranchLane { parent: string; from: EdgePath['points'][number]; to: EdgePath['points'][number]; y: number }
function between(value: number, a: number, b: number): boolean {
  return Math.min(a,b)<value && value<Math.max(a,b);
}
function laneConflict(a: BranchLane, b: BranchLane): number {
  if (a.parent===b.parent) return 0;
  const [x1,y1]=a.from, [x2,y2]=a.to, [u1,v1]=b.from, [u2,v2]=b.to;
  const overlap=Math.max(Math.min(x1,x2),Math.min(u1,u2))<Math.min(Math.max(x1,x2),Math.max(u1,u2));
  const crossings=[
    between(u1,x1,x2) && between(a.y,v1,b.y), between(u2,x1,x2) && between(a.y,b.y,v2),
    between(x1,u1,u2) && between(b.y,y1,a.y), between(x2,u1,u2) && between(b.y,a.y,y2),
  ].filter(Boolean).length;
  return crossings*3 + Number(overlap && Math.abs(a.y-b.y)<10);
}
/** Fixed ports: leave the ancestor downward and enter the descendant downward
 * from above, even when manual pins put the child above or beside the parent. */
function lineagePath(a: CardBox, b: CardBox, descent = false): [number, number][] {
  const x1 = a.x + a.width / 2, y1 = a.y + a.height, x2 = b.x + b.width / 2, y2 = b.y;
  if (y2 > y1) {
    const mid = descent ? (y1 + y2) / 2 : y1 + Math.min(47, (y2 - y1) / 2);
    return [[x1, y1], [x1, mid], [x2, mid], [x2, y2]];
  }
  const below = Math.max(a.y+a.height, b.y+b.height) + 36, above = Math.min(a.y, b.y) - 36;
  const side = b.x >= a.x ? Math.max(a.x+a.width,b.x+b.width) + 36 : Math.min(a.x, b.x) - 36;
  return [[x1, y1], [x1, below], [side, below], [side, above], [x2, above], [x2, y2]];
}
export function edgePaths(p: Project, visible: Set<string>, knownBoxes?: ReadonlyMap<string, CardBox>): EdgePath[] {
  const paths: EdgePath[] = [];
  const boxes = knownBoxes ?? new Map(p.people.filter(person=>visible.has(person.id) && p.view.nodes[person.id]).map(person=>[person.id,cardBox(p,person,p.view.nodes[person.id]!)]));
  const lineage = p.view.filter === 'pets' ? new Set(p.people.filter(person => person.pet && visible.has(person.id)).map(person => person.id)) : visible;
  for (const r of p.relationships) {
    const a = boxes.get(r.parentId), b = boxes.get(r.childId); if (!a || !b || !lineage.has(r.parentId) || !lineage.has(r.childId)) continue;
    paths.push({ id: r.id, a: r.parentId, b: r.childId, marriage: false, secondary: r.role === 'secondary', points: lineagePath(a, b) });
  }
  for (const r of p.descentLinks) {
    const a = boxes.get(r.ancestorId), b = boxes.get(r.descendantId);
    if (!a || !b || !lineage.has(r.ancestorId) || !lineage.has(r.descendantId)) continue;
    paths.push({ id: r.id, a: r.ancestorId, b: r.descendantId, marriage: false, secondary: false, descent: true, points: lineagePath(a, b, true) });
  }
  const repeats = new Map<string, number>();
  for (const m of p.view.settings.showMarriages === false ? [] : p.marriages) {
    const [aId, bId] = m.partnerIds, a = boxes.get(aId), b = boxes.get(bId); if (!a || !b || !lineage.has(aId) || !lineage.has(bId)) continue;
    const key = [...m.partnerIds].sort().join('|'), index = repeats.get(key) ?? 0; repeats.set(key, index + 1);
    paths.push({ id: m.id, a: aId, b: bId, marriage: true, secondary: false, repeat: index, points: marriagePath(a, b, index) });
  }
  for (const person of p.people) {
    const pet = person.pet, b = boxes.get(person.id);
    if (!pet || !b || !visible.has(person.id)) continue;
    const addOwner = (owner: string, formerOwner: boolean) => {
      const a = boxes.get(owner);
      if (!a || !visible.has(owner)) return;
      const id = formerOwner ? `former-owner:${JSON.stringify([owner,person.id])}` : `ownership:${person.id}`;
      paths.push({ id, a: owner, b: person.id, marriage: false, secondary: false, ownership: true, formerOwner, points: marriagePath(a,b,0) });
    };
    if (pet.activeOwnerId) addOwner(pet.activeOwnerId,false);
    if (p.view.filter==='pets') for (const owner of pet.previousOwnerIds) addOwner(owner,true);
  }
  if (p.view.animateGrowth ?? p.view.treeAnimations) {
    // Nearby branches claim a lane once. Earlier routes are kept unchanged.
    const rows = new Map<number, BranchLane[]>();
    for (const edge of paths) {
      edge.flexible = true;
      const from = edge.points[0]!, to = edge.points.at(-1)!, y1=from[1], y2=to[1];
      if (!edge.marriage && !edge.ownership && y2 > y1) {
        const row = Math.round(y1/24), earlier = rows.get(row) ?? [];
        const lanes = edge.secondary ? [.72,.52,.32] : [.32,.52,.72];
        const branch = { parent:edge.a, from, to, y:y1 };
        let best = Infinity;
        for (const lane of lanes) {
          branch.y=y1+lane*(y2-y1);
          const score=earlier.reduce((sum,other)=>sum+laneConflict(branch,other),0);
          if (score<best) { edge.lane=lane; best=score; }
          if (score===0) break;
        }
        earlier.push({ ...branch, y:y1+edge.lane!*(y2-y1) });
        if (earlier.length>16) earlier.shift();
        rows.set(row,earlier);
      }
      edge.points = flexibleRoute(edge,edge.points);
    }
  } else if (p.view.cardShape==='leaf') for (const edge of paths) {
    const start = edge.points[0]!, end = edge.points.at(-1)!;
    if (edge.marriage || edge.ownership || end[1] <= start[1]) { edge.points = roundedRoute(edge.points); continue; }
    const mid = (start[1]+end[1])/2;
    edge.points = Array.from({length:33}, (_,i) => {
      const t=i/32, s=1-t, blend=t*t*(3-2*t);
      return [start[0]+(end[0]-start[0])*blend, s*s*s*start[1]+3*s*t*mid+t*t*t*end[1]];
    });
  }
  return paths;
}
function marriagePath(a: CardBox, b: CardBox, index: number): EdgePath['points'] {
  const right = b.x >= a.x, x1 = a.x + (right ? a.width : 0), x2 = b.x + (right ? 0 : b.width), y1 = a.y + a.height / 2, y2 = b.y + b.height / 2;
  const mid = (x1 + x2) / 2 + index * 12;
  return [[x1, y1], [x1 + (right ? 12 : -12), y1], [x1 + (right ? 12 : -12), y1 - index * 10], [mid, y1 - index * 10], [mid, y2 - index * 10], [x2 + (right ? -12 : 12), y2 - index * 10], [x2 + (right ? -12 : 12), y2], [x2, y2]];
}
export function moveEdge(edge: EdgePath, a: CardBox, b: CardBox): EdgePath {
  const points = edge.marriage || edge.ownership ? marriagePath(a, b, edge.repeat ?? 0) : lineagePath(a, b, edge.descent);
  return { ...edge, points: edge.flexible ? flexibleRoute(edge,points) : points };
}
function flexibleRoute(edge: EdgePath, points: EdgePath['points']): EdgePath['points'] {
  const [x1,y1] = points[0]!, [x2,y2] = points.at(-1)!;
  if (edge.marriage || edge.ownership || y2<=y1) return roundedRoute(points);
  const mid = y1 + (edge.lane ?? .5)*(y2-y1);
  return roundedRoute([[x1,y1],[x1,mid],[x2,mid],[x2,y2]]);
}
export function distanceToEdge(x: number, y: number, path: EdgePath): number {
  let distance = Infinity;
  for (let i = 1; i < path.points.length; i++) { const [ax, ay] = path.points[i - 1]!, [bx, by] = path.points[i]!, dx = bx - ax, dy = by - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    distance = Math.min(distance, Math.hypot(x - ax - t * dx, y - ay - t * dy));
  }
  return distance;
}

// Sample a quadratic at each corner so picking and drawing share the same route.
function roundedRoute(points: [number, number][]): [number, number][] {
  const clean = points.filter(([x,y],i) => !i || x !== points[i-1]![0] || y !== points[i-1]![1]);
  const result: [number, number][] = [clean[0]!];
  for (let i=1;i<clean.length-1;i++) {
    const [x,y]=clean[i]!, a=clean[i-1]!, b=clean[i+1]!;
    const toward = ([u,v]: [number,number]): [number,number] => {
      const ratio = Math.min(.49,90/Math.hypot(u-x,v-y)); return [x+(u-x)*ratio,y+(v-y)*ratio];
    };
    const start=toward(a), end=toward(b);
    for (let j=0;j<=10;j++) {
      const t=j/10, s=1-t;
      result.push([s*s*start[0]+2*s*t*x+t*t*end[0],s*s*start[1]+2*s*t*y+t*t*end[1]]);
    }
  }
  result.push(clean.at(-1)!); return result;
}
