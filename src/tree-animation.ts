import type { CardBox } from './card-geometry.js';
import type { EdgePath } from './edges.js';

export const GROWTH_MS = 1430;
export const MOTION_MARGIN = 32;
type Point = EdgePath['points'][number];
export interface CardMotion { x: number; y: number; angle: number; scale: number; alpha: number }
export const restingCard: CardMotion = { x:0, y:0, angle:0, scale:1, alpha:1 };
const unit = (value: number) => Math.max(0, Math.min(1, value));
const ease = (value: number) => value*value*(3-2*value);
const mix = (a: number, b: number, t: number) => a+(b-a)*t;

export function growthTimes(ids: Iterable<string>, edges: readonly EdgePath[]): Map<string, number> {
  const depth = new Map(Array.from(ids,id=>[id,0])), degree = new Map<string,number>(), next = new Map<string,string[]>();
  for (const edge of edges) {
    if (edge.marriage || edge.ownership) continue;
    const children = next.get(edge.a) ?? [];
    children.push(edge.b); next.set(edge.a,children);
    degree.set(edge.b,(degree.get(edge.b) ?? 0)+1);
  }
  const queue = [...depth.keys()].filter(id=>!degree.has(id));
  let deepest = 0;
  for (let i=0;i<queue.length;i++) for (const child of next.get(queue[i]!) ?? []) {
    const level = Math.max(depth.get(child)!,depth.get(queue[i]!)!+1);
    deepest = Math.max(deepest,level); depth.set(child,level);
    const remaining = degree.get(child)!-1;
    degree.set(child,remaining);
    if (!remaining) queue.push(child);
  }
  const step = Math.min(200, 1050/Math.max(1,deepest));
  for (const [id,level] of depth) depth.set(id,level*step);
  return depth;
}

export function cardMotion(box: CardBox, order: number, now: number, revealedFor: number,
  mouse?: { x:number; y:number; strength:number }, floating = true): CardMotion {
  const cx = box.x+box.width/2, cy = box.y+box.height/2;
  const dx = (mouse?.x ?? cx)-cx, dy = (mouse?.y ?? cy)-cy, distance = Math.hypot(dx,dy);
  const attraction = (mouse?.strength ?? 0)*7*Math.exp(-distance/300)/Math.max(40,distance);
  const phase = now/1300+order*2.399963;
  const appear = ease(unit(revealedFor/250));
  return { x:(floating ? 2.4*Math.cos(phase*.82) : 0)+dx*attraction,
    y:(floating ? 3.5*Math.sin(phase) : 0)+dy*attraction+(1-appear)*5,
    angle:(floating ? .018*Math.sin(phase*.87) : 0)+dx*attraction*.002, scale:.84+.16*appear, alpha:appear };
}

export function transformCardPoint([x,y]: Point, box: CardBox, motion: CardMotion, inverse = false): Point {
  const cx = box.x+box.width/2, cy = box.y+box.height/2;
  const angle = inverse ? -motion.angle : motion.angle, cos = Math.cos(angle), sin = Math.sin(angle);
  const dx = x-cx-(inverse ? motion.x : 0), dy = y-cy-(inverse ? motion.y : 0);
  const scale = inverse ? 1/motion.scale : motion.scale;
  return [cx+(dx*cos-dy*sin)*scale+(inverse ? 0 : motion.x),cy+(dx*sin+dy*cos)*scale+(inverse ? 0 : motion.y)];
}

export function flexBetweenCards(edge: EdgePath, start: Point, end: Point): EdgePath {
  const points = edge.points, first = points[0]!, last = points.at(-1)!;
  return { ...edge, points: points.map(([x,y],i) => {
    const t = ease(i/(points.length-1));
    return [x+mix(start[0]-first[0],end[0]-last[0],t),y+mix(start[1]-first[1],end[1]-last[1],t)];
  }) };
}

export function edgeGrowth(edge: EdgePath, elapsed: number, start: number, end: number, zoom: number) {
  const sameLevel = edge.marriage || edge.ownership;
  const from = sameLevel ? Math.max(start,end)+65 : start+70;
  const duration = sameLevel ? 210 : Math.max(100,end-from+65);
  const progress = ease(unit((elapsed-from)/duration));
  if (!progress) return;
  if (progress===1) return { edge };
  const points = edge.points, distances = [0];
  for (let i=1;i<points.length;i++) {
    const [x,y] = points[i]!, [a,b] = points[i-1]!;
    distances.push(distances[i-1]!+Math.hypot(x-a,y-b));
  }
  const head = distances.at(-1)!*progress;
  let segment=1;
  while (segment<points.length-1 && distances[segment]!<head) segment++;
  const before = distances[segment-1]!, t = (head-before)/(distances[segment]!-before || 1);
  const [a,b] = points[segment-1]!, [x,y] = points[segment]!;
  const tip: Point = [mix(a,x,t),mix(b,y,t)];
  const tail = Math.max(0,head-32/zoom), spark: Point[] = [];
  let index=1;
  for (let i=0;i<=7;i++) {
    const position=mix(tail,head,i/7);
    while (index<segment && distances[index]!<position) index++;
    const [x1,y1]=points[index-1]!, [x2,y2]=points[index]!;
    const length=distances[index]!-distances[index-1]!, u=(position-distances[index-1]!)/(length || 1);
    const offset=i===0 || i===7 ? 0 : Math.min(2.2/zoom,(head-tail)/10)*(i%2 ? 1 : -1);
    spark.push([mix(x1,x2,u)-(y2-y1)*offset/(length || 1),mix(y1,y2,u)+(x2-x1)*offset/(length || 1)]);
  }
  return { edge:{ ...edge, points:[...points.slice(0,segment),tip] }, spark };
}
