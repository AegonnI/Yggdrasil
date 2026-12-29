import { cardBox, cardOutline, type CardBox } from './card-geometry.js';
import { SmoothZoom } from './smooth-zoom.js';
import { drawPortrait } from './portrait.js';
import { drawPortraitHat } from './holiday.js';
import { edgePaths, distanceToEdge, type EdgePath } from './edges.js';
import { bloodScores, visiblePeople, type Project, type Position, type Person, type Media, type PortraitFrame } from './domain.js';
import { CARD_H, CARD_W } from './layout.js';
import type { DateEstimates } from './experimental-dates.js';
import { cardDateParts, cardStyle, displayName } from './presentation.js';
import { automaticSuffixes } from './naming.js';
import { PortraitCache } from './portrait-cache.js';
import { SpatialIndex, intersects, type Bounds } from './spatial-index.js';
import { cardMotion, edgeGrowth, flexBetweenCards, growthTimes, GROWTH_MS, MOTION_MARGIN, transformCardPoint, type CardMotion } from './tree-animation.js';
export interface CanvasCallbacks {
  dismiss?(): void; select(id?: string): void; edit(): void; anchor?(box?: CardBox): void; cameraChanged(): void;
  touch?: { enabled(): boolean; open(id: string): void };
  personPicked?(id: string): void;
  canvasAction?(action: 'tree.card' | 'tree.edge' | 'tree.background'): void;
  measureFrames?(): boolean;
  holidayHats?(): boolean;
  syncSnow?(): void;
  measureFrame?(frameTime: number, drawMs: number, queuedAt: number, waitMs: number): void;
}
type ScreenPoint = { x: number; y: number };
interface CardEntry extends Bounds { person: Person; box: CardBox; order: number }
interface OverviewPaths extends Bounds {
  selected: string | undefined;
  lineage: Path2D;
  marriages: Path2D;
}
interface EdgeEntry extends Bounds { edge: EdgePath; order: number }
interface MotionFrame {
  elapsed: number;
  start(id: string): number;
  card(entry: CardEntry): CardMotion;
}
function cardEntry(person: Person, box: CardBox, order: number): CardEntry {
  return { person, box, order, left: box.x, top: box.y, right: box.x + box.width, bottom: box.y + box.height };
}
function edgeEntry(edge: EdgePath, order: number): EdgeEntry {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const [x, y] of edge.points) {
    left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x); bottom = Math.max(bottom, y);
  }
  return { edge, order, left, top, right, bottom };
}
function ellipsis(ctx: CanvasRenderingContext2D, value: string, max: number): string {
  if (ctx.measureText(value).width<=max) return value;
  if (max<ctx.measureText('…').width) return '';
  let low=0, high=value.length;
  while (high-low>1) {
    const mid=(low+high)>>1;
    if (ctx.measureText(value.slice(0,mid)+'…').width<=max) low=mid; else high=mid;
  }
  return value.slice(0,low)+'…';
}
export function drawEdge(ctx: CanvasRenderingContext2D, edge: EdgePath, colors: [string, string], zoom: number, highlight = false): void {
  ctx.save();
  if (edge.marriage) {
    const start = edge.points[0]!, end = edge.points.at(-1)!;
    const gradient = ctx.createLinearGradient(start[0], start[1], end[0], end[1]);
    gradient.addColorStop(0, colors[0]); gradient.addColorStop(1, colors[1]);
    ctx.strokeStyle = gradient; ctx.lineCap = 'round';
    ctx.lineWidth = (highlight ? 4.5 : 3) / zoom;
    // Zero-length dashes with round caps are separate circular dots. Chromium
    // applies the house gradient to every dot, including bends in the route.
    ctx.setLineDash([0, 7 / zoom]);
  } else {
    ctx.strokeStyle = highlight ? '#ffda68' : colors[0]; ctx.lineCap = 'butt';
    ctx.lineWidth = (highlight ? 4 : 1.3) / zoom;
    if (edge.formerOwner && !highlight) ctx.globalAlpha *= .65;
    ctx.setLineDash(edge.ownership ? [(edge.formerOwner ? 7 : 2) / zoom, 6 / zoom] : edge.descent ? [10 / zoom, 4 / zoom, 2 / zoom, 4 / zoom] : edge.secondary ? [4 / zoom, 4 / zoom] : []);
  }
  ctx.beginPath(); edge.points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)); ctx.stroke();
  ctx.restore();
}
export class TreeCanvas {
  private ctx: CanvasRenderingContext2D;
  private pending = false;
  private drag?: { x: number; y: number; moved: boolean; cardId?: string; primary: boolean };
  private sparks?: { id: string; project: Project; started: number; particles: number[] };
  private space = false;
  private content?: ReturnType<TreeCanvas['buildContent']>;
  private geometry?: ReturnType<TreeCanvas['buildGeometry']>;
  invalidate(): void {
    if (this.content?.project !== this.project()) { this.images.clear(); this.motion=undefined; }
    this.content=undefined; this.geometry=undefined; this.request();
  }
  private buildContent() {
    const project=this.project(), visible=visiblePeople(project);
    const people=project.people.filter(p=>visible.has(p.id));
    const colors=new Map(project.houses.map(h=>[h.id,h.color]));
    const cards = new Map<string, { style: ReturnType<typeof cardStyle>; text?: [string, string, string]; clipped?: [string, string, string] }>();
    const byId=new Map(people.map(person=>[person.id,person]));
    const allPeople = people.length === project.people.length ? byId : new Map(project.people.map(person => [person.id, person]));
    const detailSettings=project.view.cardShape && project.view.cardShape!=='classic' ? {...project.view.settings,showPatronymic:false} : project.view.settings;
    let suffixes: ReadonlyMap<string,string> | undefined, guessed: DateEstimates | undefined;
    const styleFor = (id: string) => {
      let entry=cards.get(id);
      if (!entry) { entry={style:cardStyle(byId.get(id)!,project,colors,allPeople)}; cards.set(id,entry); }
      return entry;
    };
    const detailFor = (person: Person) => {
      const entry=styleFor(person.id);
      if (!entry.text) {
        if (!suffixes) { suffixes=detailSettings.showSuffix ? this.suffixes() : new Map(); guessed=this.estimates(); }
        entry.text=[displayName(person,detailSettings,suffixes.get(person.id)),
          ...cardDateParts(person,detailSettings,project.calendar,guessed?.get(person.id))];
      }
      return entry;
    };
    return {project,visible,people,byId,styleFor,detailFor,
      media:new Map(project.media.map(item=>[item.id,item])),
      scores: project.view.filter==='blood' && project.view.focusId ? bloodScores(project,project.view.focusId) : undefined};
  }
  private scene() {
    if(this.content?.project!==this.project()) { this.content=this.buildContent(); this.geometry=undefined; }
    return this.content;
  }
  private buildGeometry(p: Project, visible: Set<string>) {
    const projected=p;
    const cards: CardEntry[] = [], byId = new Map<string, CardEntry>(), boxes = new Map<string, CardBox>();
    for (const person of this.scene().people) {
      const node=projected.view.nodes[person.id]; if (!node) continue;
      const box=cardBox(projected,person,node), entry=cardEntry(person,box,cards.length);
      boxes.set(person.id,box); byId.set(person.id,entry); cards.push(entry);
    }
    const edges=edgePaths(projected,visible,boxes).map(edgeEntry);
    const byEdge=new Map(edges.map(entry=>[entry.edge.id,entry]));
    return {projected,edges,byEdge,byId,boxes,overview:undefined as OverviewPaths | undefined, previousArea:undefined as Bounds | undefined,cards:new SpatialIndex(cards),edgeIndex:new SpatialIndex(edges)};
  }
  private routes() {
    const {project,visible}=this.scene();
    return this.geometry ??= this.buildGeometry(project,visible);
  }
  private itemsIn(area: Bounds, geometry = this.routes()) {
    const cards=geometry.cards.find(area), edges=geometry.edgeIndex.find(area);
    cards.sort((a,b)=>a.order-b.order); edges.sort((a,b)=>a.order-b.order);
    return { cards, edges };
  }
  // The paths belong to this layout, in world coordinates. Pan and zoom
  // change only the canvas transform. Keep just one overscanned viewport.
  private overviewItems(area: Bounds, geometry: ReturnType<TreeCanvas['buildGeometry']>, zoom: number) {
    const previous = geometry.previousArea;
    geometry.previousArea = area;
    let paths = geometry.overview;
    if (!paths || paths.selected !== this.selectedEdge || area.left < paths.left || area.right > paths.right ||
        area.top < paths.top || area.bottom > paths.bottom) {
      // A large jump will miss the buffer again. Avoid preparing offscreen
      // routes until camera movement is small enough to reuse them.
      const margin = 96 / zoom;
      const pad = previous && (Math.abs(previous.left-area.left)>margin ||
        Math.abs(previous.top-area.top)>margin) ? 0 : margin;
      paths = { left:area.left-pad, right:area.right+pad, top:area.top-pad, bottom:area.bottom+pad,
        selected:this.selectedEdge, lineage:new Path2D(), marriages:new Path2D() };
      const entries = geometry.edgeIndex.find(paths).sort((a,b)=>a.order-b.order);
      for (const {edge} of entries) {
        if (edge.id === this.selectedEdge) continue;
        const path = edge.marriage ? paths.marriages : paths.lineage;
        path.moveTo(...edge.points[0]!);
        for (let i=1;i<edge.points.length;i++) path.lineTo(...edge.points[i]!);
      }
      geometry.overview = paths;
    }
    const selected = geometry.byEdge.get(this.selectedEdge ?? '');
    const cards = geometry.cards.find(area).sort((a,b)=>a.order-b.order);
    return {cards, edges:selected && intersects(selected,area) ? [selected] : []};
  }
  private lastFrame = 0;
  private motionProject?: Project;
  private reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  private mouse?: { x:number; y:number };
  private mouseMotion = { x:0, y:0, strength:0 };
  private growth?: { started:number; times?: Map<string,number> };
  private lightning?: { started: number; geometry: ReturnType<TreeCanvas['buildGeometry']>; times: Map<string, number> };
  private lightningTimer = 0;
  private motion?: MotionFrame;
  replayGrowth(): void {
    const view = this.project().view;
    if ((view.animateGrowth ?? view.treeAnimations) && !this.reducedMotion.matches) this.growth = { started:performance.now() };
    this.request();
  }
  private prepareMotion(geometry: ReturnType<TreeCanvas['buildGeometry']>, now: number, dt: number, overview: boolean): MotionFrame | undefined {
    const p = this.project();
    const grow = p.view.animateGrowth ?? p.view.treeAnimations, floating = p.view.animateFloat ?? p.view.treeAnimations;
    const attract = p.view.animateAttraction ?? p.view.treeAnimations;
    if (this.reducedMotion.matches || overview || !geometry.byId.size) { this.growth=undefined; return; }
    if (this.motionProject!==p) { this.motionProject=p; this.growth=grow ? { started:now } : undefined; }
    if (!grow) this.growth=undefined;
    if (this.growth && now-this.growth.started>=GROWTH_MS) this.growth=undefined;
    const elapsed = this.growth ? now-this.growth.started : Infinity;
    const times = this.growth && (this.growth.times ??= growthTimes(geometry.byId.keys(),geometry.edges.map(item=>item.edge)));
    const start = (id: string) => times?.get(id) ?? 0;
    const c = p.view.camera, mouse = this.mouseMotion, smoothing = 1-Math.exp(-dt/110);
    if (this.mouse) {
      if (mouse.strength<.01) { mouse.x=this.mouse.x; mouse.y=this.mouse.y; }
      mouse.x+=(this.mouse.x-mouse.x)*smoothing; mouse.y+=(this.mouse.y-mouse.y)*smoothing;
    }
    mouse.strength=attract ? mouse.strength+((this.mouse ? 1 : 0)-mouse.strength)*smoothing : 0;
    if (!this.growth && !floating && !this.mouseMotion.strength) return;
    if (!this.growth && !floating && !this.mouse && mouse.strength<.005) { mouse.strength=0; return; }
    const localMouse = attract ? { x:(mouse.x-c.x)/c.zoom, y:(mouse.y-c.y)/c.zoom, strength:mouse.strength } : undefined;
    const moves = new Map<string,CardMotion>();
    return { elapsed, start, card: (entry) => {
      const id = entry.person.id;
      let move = moves.get(id);
      if (!move) { move=cardMotion(entry.box,entry.order,now,elapsed-start(id),localMouse,floating); moves.set(id,move); }
      return move;
    } };
  }
  private prepareLightning(geometry: ReturnType<TreeCanvas['buildGeometry']>, now: number, overview: boolean): void {
    if (!this.project().view.animateLightning || this.reducedMotion.matches || overview || !geometry.edges.length) {
      window.clearTimeout(this.lightningTimer); this.lightningTimer=0; this.lightning=undefined; return;
    }
    if (this.lightning && (this.lightning.geometry!==geometry || now-this.lightning.started>=GROWTH_MS)) this.lightning=undefined;
    if (this.lightning || this.lightningTimer) return;
    this.lightningTimer=window.setTimeout(() => {
      this.lightningTimer=0;
      const routes=this.routes();
      if (!document.hidden && this.project().view.animateLightning && !this.reducedMotion.matches) {
        this.lightning={ started:performance.now(), geometry:routes, times:growthTimes(routes.byId.keys(),routes.edges.map(({edge})=>edge)) };
      }
      this.request();
    }, 30000+Math.random()*25000);
  }
  private movingRoute(edge: EdgePath, geometry: ReturnType<TreeCanvas['buildGeometry']>, motion?: MotionFrame) {
    if (!motion) return { edge };
    const a = geometry.byId.get(edge.a)!, b = geometry.byId.get(edge.b)!;
    const start = transformCardPoint(edge.points[0]!,a.box,motion.card(a));
    const end = transformCardPoint(edge.points.at(-1)!,b.box,motion.card(b));
    const path = flexBetweenCards(edge,start,end);
    return edgeGrowth(path,motion.elapsed,motion.start(edge.a),motion.start(edge.b),this.project().view.camera.zoom);
  }
  position(id: string): Position | undefined { return this.project().view.nodes[id]; }
  private zoomMotion = new SmoothZoom();
  private inkTimer = 0;
  private ink?: { id: string; project: Project; camera: { x:number; y:number; zoom:number }; started:number };
  highlightSearch(id: string): void {
    const project = this.project();
    this.ink = {id, project, camera: {...project.view.camera}, started: performance.now()};
    this.request();
  }
  private selectedEdge?: string;
  private images: PortraitCache;
  constructor(public element: HTMLCanvasElement, private project: () => Project, private selected: () => string | undefined, private callbacks: CanvasCallbacks, private estimates: () => DateEstimates | undefined = () => undefined, private suffixes: () => ReadonlyMap<string, string> = () => automaticSuffixes(this.project()), cardImage?: (media: Media, frame: PortraitFrame) => string | undefined) {
    this.images = new PortraitCache(() => this.request(),cardImage);
    this.ctx = element.getContext('2d')!;
    let width = element.clientWidth, height = element.clientHeight;
    new ResizeObserver(() => {
      const nextWidth = element.clientWidth, nextHeight = element.clientHeight;
      if (width && height && nextWidth && nextHeight && (width !== nextWidth || height !== nextHeight) && callbacks.touch?.enabled()) {
        const camera = project().view.camera;
        camera.x += (nextWidth - width) / 2;
        camera.y += (nextHeight - height) / 2;
        callbacks.cameraChanged();
      }
      width = nextWidth; height = nextHeight;
      this.request();
    }).observe(element);
    this.reducedMotion.addEventListener('change', () => this.request());
    element.addEventListener('pointerleave', () => { this.mouse=undefined; this.request(); });
    if (callbacks.touch) this.bindTouch(callbacks.touch);
    element.addEventListener('pointerdown', e => {
      if (![0, 1].includes(e.button)) return;
      this.zoomMotion.cancel(); element.focus(); const pos = this.local(e), id = !this.space && e.button === 0 ? this.hit(pos.x, pos.y) : undefined;
      if (id) { this.selectedEdge = undefined; callbacks.select(id); }
      else if (!this.space && e.button === 0) {
        const p = project(), c = p.view.camera, x = (pos.x - c.x) / c.zoom, y = (pos.y - c.y) / c.zoom;
        const radius=7/c.zoom, margin=radius+(this.motion ? MOTION_MARGIN : 0), geometry=this.routes();
        const edges = this.itemsIn({left:x-margin,right:x+margin,top:y-margin,bottom:y+margin},geometry).edges
          .flatMap(({edge}) => {
            const path=this.movingRoute(edge,geometry,this.motion)?.edge;
            return path ? [{ edge, distance:distanceToEdge(x,y,path) }] : [];
          }).filter(x => x.distance <= radius).sort((a, b) => a.distance - b.distance);
        if (edges.length) { const index = edges.findIndex(x => x.edge.id === this.selectedEdge); const next = edges[(index + 1) % edges.length]!; this.selectedEdge = next.edge.id; callbacks.select(next.edge.a); callbacks.canvasAction?.('tree.edge'); this.request(); e.preventDefault(); return; }
        this.selectedEdge = undefined; callbacks.dismiss?.(); this.request();
      }
      this.drag = { ...pos, moved: false, cardId: id, primary: e.button === 0 && !this.space }; element.setPointerCapture(e.pointerId); e.preventDefault();
    });
    element.addEventListener('pointermove', e => {
      const point = this.local(e);
      if (e.pointerType==='mouse' || e.pointerType==='pen') {
        this.mouse=point;
        if (project().view.animateAttraction ?? project().view.treeAnimations) this.request();
      }
      if (!this.drag) return;
      const dx = point.x - this.drag.x, dy = point.y - this.drag.y;
      if (!this.drag.moved && Math.hypot(dx, dy) < 3) return;
      const p = project();
      this.drag.moved = true;
      p.view.camera.x += dx; p.view.camera.y += dy;
      this.drag.x = point.x; this.drag.y = point.y; this.request();
    });
    const end = (event: Event) => {
      const drag = this.drag;
      this.drag = undefined;
      if (drag?.moved) callbacks.cameraChanged();
      else if (drag?.primary && event.type === 'pointerup') this.cardTap(drag.cardId);
    };
    element.addEventListener('pointerup', end); element.addEventListener('pointercancel', end);
    element.addEventListener('lostpointercapture', end);
    element.addEventListener('dblclick', e => { const p = this.local(e); const id = this.hit(p.x, p.y); if (id) { callbacks.select(id); callbacks.edit(); } });
    element.addEventListener('wheel', e => {
      e.preventDefault();
      const factor = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? element.clientHeight : 1;
      if (!e.ctrlKey && !e.metaKey) this.zoom(Math.exp(-e.deltaY * factor * 0.0025), this.local(e));
      else {
        this.zoomMotion.cancel(); const c = project().view.camera;
        c.x -= (e.deltaY || e.deltaX) * factor;
        callbacks.cameraChanged(); this.request();
      }
    }, { passive: false });
    element.addEventListener('keydown', e => { if (e.code === 'Space') { this.space = true; element.style.cursor = 'grab'; e.preventDefault(); } });
    window.addEventListener('keyup', e => { if (e.code === 'Space') { this.space = false; element.style.cursor = ''; } });
    window.addEventListener('blur', () => { this.space = false; this.mouse=undefined; end(new Event('blur')); element.style.cursor = ''; });
  }
  private bindTouch(touch: NonNullable<CanvasCallbacks['touch']>): void {
    const element = this.element, points = new Map<number, ScreenPoint>();
    let moved = false;
    const frame = () => {
      const [a, b] = points.values();
      return b && a ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, span: Math.hypot(a.x - b.x, a.y - b.y) }
        : { x: a!.x, y: a!.y, span: 0 };
    };
    const consume = (event: PointerEvent) => { event.preventDefault(); event.stopImmediatePropagation(); };
    element.addEventListener('pointerdown', event => {
      if (event.pointerType !== 'touch' || (!points.size && !touch.enabled()) || this.drag) return;
      consume(event);
      this.zoomMotion.cancel();
      this.mouse = undefined;
      moved = points.size > 0;
      points.set(event.pointerId, this.local(event));
      element.setPointerCapture(event.pointerId);
    });
    element.addEventListener('pointermove', event => {
      const previous = points.get(event.pointerId);
      if (!previous) return;
      consume(event);
      const point = this.local(event);
      if (!moved && Math.hypot(point.x - previous.x, point.y - previous.y) < 7) return;
      const before = frame();
      moved = true;
      points.set(event.pointerId, point);
      const after = frame();
      if (before.x === after.x && before.y === after.y && before.span === after.span) return;
      const camera = this.project().view.camera;
      const zoom = before.span && after.span ? Math.max(.1, Math.min(3, camera.zoom * after.span / before.span)) : camera.zoom;
      this.zoomAt(camera, zoom, before, after);
    });
    const end = (event: PointerEvent) => {
      const start = points.get(event.pointerId);
      if (!start) return;
      consume(event);
      points.delete(event.pointerId);
      if (event.type !== 'pointerup') moved = true;
      if (points.size || moved) return;
      const point = this.local(event);
      if (Math.hypot(point.x - start.x, point.y - start.y) >= 7) return;
      const id = this.hit(point.x, point.y);
      if (id) { this.selectedEdge = undefined; touch.open(id); }
      else { this.callbacks.dismiss?.(); this.request(); }
      this.cardTap(id);
    };
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) element.addEventListener(type, end);
    window.addEventListener('blur', () => points.clear());
  }
  private cardTap(id?: string): void {
    this.callbacks.canvasAction?.(id ? 'tree.card' : 'tree.background');
    const project = this.project();
    if (!id || id !== this.selected()) return;
    this.callbacks.personPicked?.(id);
    if (project.view.selectionSparks === false || this.reducedMotion.matches) return;
    this.sparks = { id, project, started: performance.now(), particles: Array.from({ length: 14 }, () => Math.random()) };
    this.request();
  }
  private drawSparks(center: CardBox, color: string, elapsed: number, dpr: number): void {
    const sparks = this.sparks!;
    const ctx = this.ctx, progress = elapsed / 410;
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, center.x * dpr, center.y * dpr);
    ctx.fillStyle = color;
    ctx.shadowColor = color;
    ctx.shadowBlur = 5 * dpr;
    for (const [index, variation] of sparks.particles.entries()) {
      const angle = (index + variation * 0.6) / sparks.particles.length * Math.PI * 2;
      const dx = Math.cos(angle), dy = Math.sin(angle);
      const boundary = Math.min(center.width / 2 / Math.abs(dx), center.height / 2 / Math.abs(dy));
      const distance = boundary + 6 + (14 + variation * 25) * progress;
      const size = (1 + 1.8 * variation) * (1 - 0.6 * progress);
      ctx.globalAlpha = (1 - progress) * (0.55 + 0.45 * variation);
      ctx.beginPath();
      ctx.arc(dx * distance, dy * distance, size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
  private local(e: MouseEvent): ScreenPoint { const r = this.element.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
  hit(x: number, y: number): string | undefined {
    const geometry=this.routes(), p=geometry.projected, c=this.project().view.camera;
    x = (x - c.x) / c.zoom; y = (y - c.y) / c.zoom;
    const margin = this.motion ? MOTION_MARGIN : 0;
    const cards=geometry.cards.find({left:x-margin,right:x+margin,top:y-margin,bottom:y+margin}).sort((a,b)=>b.order-a.order);
    for (const entry of cards) {
      const {person,box} = entry, motion = this.motion?.card(entry);
      if (motion && motion.alpha<.15) continue;
      const [localX,localY] = motion ? transformCardPoint([x,y],box,motion,true) : [x,y];
      if (!p.view.cardShape || p.view.cardShape==='classic' || p.view.cardShape==='patronymic') {
        if (localX>=box.x && localX<=box.x+box.width && localY>=box.y && localY<=box.y+box.height) return person.id;
        continue;
      }
      this.ctx.save(); this.ctx.resetTransform();
      const hit=this.ctx.isPointInPath(cardOutline(p.view.cardShape,box,!!person.portraitId),localX,localY);
      this.ctx.restore(); if(hit)return person.id;
    }
  }
  zoom(factor: number, point = { x: this.element.clientWidth / 2, y: this.element.clientHeight / 2 }): void {
    const camera = this.project().view.camera;
    this.zoomMotion.by(camera.zoom, factor, 0.1, 3, zoom => {
      if (camera !== this.project().view.camera) return;
      this.zoomAt(camera, zoom, point);
    });
  }
  private zoomAt(camera: Project['view']['camera'], zoom: number, anchor: ScreenPoint, point = anchor): void {
    const ratio = zoom / camera.zoom;
    camera.x = point.x - (anchor.x - camera.x) * ratio;
    camera.y = point.y - (anchor.y - camera.y) * ratio;
    camera.zoom = zoom; this.callbacks.cameraChanged(); this.request();
  }
  focus(id: string, centeredZoom?: number): void {
    this.zoomMotion.cancel();
    const p = this.project(), n = this.position(id), c = p.view.camera; if (!n) return;
    const person=this.scene().byId.get(id); if(!person)return;
    const box=cardBox(p,person,n);
    const x = box.x * c.zoom + c.x, y = box.y * c.zoom + c.y;
    if (centeredZoom !== undefined || x < 30 || x + box.width * c.zoom > this.element.clientWidth - 30 || y < 30 || y + box.height * c.zoom > this.element.clientHeight - 30) {
      c.zoom = centeredZoom ?? c.zoom;
      c.x = this.element.clientWidth / 2 - (box.x + box.width / 2) * c.zoom;
      c.y = this.element.clientHeight / 2 - (box.y + box.height / 2) * c.zoom;
      this.callbacks.cameraChanged();
    }
    this.request();
  }
  fit(subset?: Set<string>): void {
    this.zoomMotion.cancel();
    const {people}=this.scene(), p = this.project();
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (const person of people) {
      const node=p.view.nodes[person.id]; if (!node || (subset && !subset.has(person.id))) continue;
      const n=cardBox(p,person,node);
      left = Math.min(left, n.x); top = Math.min(top, n.y); right = Math.max(right, n.x + n.width); bottom = Math.max(bottom, n.y + n.height);
    }
    if (!Number.isFinite(left)) return;
    const zoom = Math.max(0.1, Math.min(1.3, (this.element.clientWidth - 100) / (right - left), (this.element.clientHeight - 100) / (bottom - top)));
    this.project().view.camera = { zoom, x: (this.element.clientWidth - (right + left) * zoom) / 2, y: (this.element.clientHeight - (bottom + top) * zoom) / 2 };
    this.callbacks.cameraChanged(); this.request();
  }
  request(): void {
    if (this.pending) return; this.pending = true;
    const measure = this.callbacks.measureFrame;
    if (!measure || !this.callbacks.measureFrames?.()) {
      requestAnimationFrame(() => { this.pending = false; this.draw(); this.callbacks.syncSnow?.(); });
      return;
    }
    const queuedAt = performance.now();
    requestAnimationFrame(frameTime => {
      const started = performance.now();
      this.pending = false;
      this.draw();
      measure(frameTime, performance.now() - started, queuedAt, started - queuedAt);
      this.callbacks.syncSnow?.();
    });
  }
  private draw(): void {
    const el = this.element, dpr = window.devicePixelRatio || 1, w = el.clientWidth, h = el.clientHeight;
    if (el.width !== Math.round(w * dpr) || el.height !== Math.round(h * dpr)) { el.width = Math.round(w * dpr); el.height = Math.round(h * dpr); }
    const now = performance.now(), dt = Math.min(50,now-this.lastFrame);
    this.lastFrame = now;
    const {project: original, byId, styleFor, detailFor, media, visible, scores} = this.scene();
    const geometry=this.routes(), p=geometry.projected, ctx=this.ctx, c=original.view.camera;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#37373a';
    const grid = 24 * c.zoom * (c.zoom < 0.4 ? 4 : 1);
    for (let x = ((c.x % grid) + grid) % grid; x < w; x += grid) for (let y = ((c.y % grid) + grid) % grid; y < h; y += grid) ctx.fillRect(x, y, 1, 1);
    ctx.translate(c.x, c.y); ctx.scale(c.zoom, c.zoom);
    ctx.strokeStyle = '#c5ad5b'; ctx.lineWidth = 1.3 / c.zoom;
    const face = p.view.treeFont === false ? 'standard' : p.view.uiFont ?? 'pt-serif';
    const font = face === 'bold' ? '"Segoe UI Semibold", sans-serif' : (face === 'pt-serif' || face === 'nordic') ? '"PT Serif", Georgia, serif' : '"Segoe UI", sans-serif';
    const overview=visible.size>=5000 && c.zoom<=.20;
    const hats = c.zoom >= .32 && this.callbacks.holidayHats?.();
    const motion=this.motion=this.prepareMotion(geometry,now,dt,overview), margin=8/c.zoom+(motion ? MOTION_MARGIN : 0);
    this.prepareLightning(geometry,now,overview);
    const left=-c.x/c.zoom-margin, right=(w-c.x)/c.zoom+margin, top=-c.y/c.zoom-margin;
    const bottom=(h-c.y)/c.zoom+margin+(hats ? CARD_H/2 : 0);
    const area = {left,right,top,bottom};
    const {cards,edges}=overview ? this.overviewItems(area,geometry,c.zoom) : this.itemsIn(area,geometry);
    if ((motion || this.lightning) && (cards.length || edges.length)) this.request();
    const active=geometry.byEdge.get(this.selectedEdge ?? '')?.edge;
    const selectedId=this.selected();
    const target=selectedId ? geometry.byId.get(selectedId) : undefined;
    if (target && (this.callbacks.anchor || this.sparks)) {
      const {x,y,width,height}=target.box;
      const offset=motion?.card(target);
      const [cx,cy]=offset ? transformCardPoint([x+width/2,y+height/2],target.box,offset) : [x+width/2,y+height/2];
      this.callbacks.anchor?.({ x:c.x+(cx-width/2)*c.zoom, y:c.y+(cy-height/2)*c.zoom, width:width*c.zoom, height:height*c.zoom });
    } else this.callbacks.anchor?.();
    if (overview) {
      ctx.lineWidth=.75/c.zoom;
      ctx.strokeStyle='#c5ad5b75'; ctx.stroke(geometry.overview!.lineage);
      ctx.strokeStyle='#81734d88'; ctx.stroke(geometry.overview!.marriages);
    }
    for (const bounds of edges) {
      const highlight = bounds.edge.id === this.selectedEdge;
      if (overview && !highlight) continue;
      const route = this.movingRoute(bounds.edge,geometry,motion);
      if (!route) continue;
      const edge = route.edge;
      const colors: [string,string] = [styleFor(edge.a).style.stroke,styleFor(edge.b).style.stroke];
      const flash = this.lightning;
      const spark = route.spark ?? (flash && !edge.marriage && !edge.ownership
        ? edgeGrowth(edge,now-flash.started,flash.times.get(edge.a) ?? 0,flash.times.get(edge.b) ?? 0,c.zoom)?.spark : undefined);
      if (spark) {
        ctx.save(); ctx.strokeStyle=colors[0]; ctx.shadowColor=colors[0]; ctx.shadowBlur=10;
        ctx.lineWidth=2.8/c.zoom; ctx.lineCap='round'; ctx.lineJoin='round'; ctx.beginPath();
        spark.forEach(([x,y],i) => i ? ctx.lineTo(x,y) : ctx.moveTo(x,y));
        ctx.stroke(); ctx.restore();
      }
      if(p.view.cardShape==='leaf' && !edge.marriage && !edge.ownership) {
        ctx.save(); ctx.strokeStyle=highlight?'#ffda68':styleFor(edge.a).style.stroke; ctx.lineCap='round';
        for(let i=1;i<edge.points.length;i++){
          const a=edge.points[i-1]!, b=edge.points[i]!;
          if((edge.secondary || edge.descent) && Math.floor(i/3)%2)continue;
          ctx.lineWidth=(1+3*(1-i/edge.points.length))/Math.sqrt(c.zoom);
          ctx.beginPath();ctx.moveTo(...a);ctx.lineTo(...b);ctx.stroke();
        }
        ctx.restore();continue;
      }
      drawEdge(ctx, edge, colors, c.zoom, highlight);
    }
    this.images.beginFrame();
    ctx.setLineDash([]);
    const circle = p.view.portraitShape === 'circle';
    for (const entry of cards) {
      const {person,box} = entry, move = motion?.card(entry);
      const n = p.view.nodes[person.id]; if (!n) continue;
      if (move && !move.alpha) continue;
      const selected = person.id === selectedId || person.id === active?.a || person.id === active?.b;
      if (overview) {
        ctx.fillStyle = styleFor(person.id).style.stroke;
        ctx.fillRect(box.x,box.y,box.width,box.height);
        if (selected) {
          ctx.save();
          ctx.strokeStyle = ctx.shadowColor = ctx.fillStyle;
          ctx.shadowBlur = 6 * dpr;
          ctx.lineWidth = 3 / c.zoom;
          ctx.strokeRect(box.x,box.y,box.width,box.height);
          ctx.restore();
        }
        continue;
      }
      const detail=detailFor(person), style=detail.style, [name,range,ageLabel]=detail.text!;
      const below = !!p.view.ageBelowDates && !!ageLabel;
      const dates = below ? range : range+ageLabel, shape = p.view.cardShape;
      const patronymic=p.view.settings.showPatronymic ? person.names.patronymic?.trim() ?? '' : '';
      ctx.save(); ctx.fillStyle = style.fill; ctx.strokeStyle = style.stroke;
      if (move) {
        const cx=box.x+box.width/2, cy=box.y+box.height/2;
        ctx.translate(cx+move.x,cy+move.y); ctx.rotate(move.angle); ctx.scale(move.scale,move.scale); ctx.translate(-cx,-cy);
        ctx.globalAlpha=move.alpha;
      }
      ctx.lineWidth = (selected ? 4 : 1.2) / c.zoom; ctx.setLineDash(style.dashed ? [5, 4] : []);
      const outline=cardOutline(p.view.cardShape,box,!!person.portraitId);
      // The house tint is translucent. Mask the edge layer first so lines cannot
      // show through deceased cards, including highlighted and marriage lines.
      ctx.fillStyle = '#1c1c1c'; ctx.fill(outline);
      ctx.fillStyle = style.fill; ctx.fill(outline);
      if (selected) { ctx.shadowColor = style.stroke; ctx.shadowBlur = 9 * dpr; }
      ctx.stroke(outline);
      ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.setLineDash([]);
      if (person.lifeStatus === 'unknown') {
        ctx.save(); ctx.clip(outline);
        ctx.strokeStyle = '#dadada12'; ctx.lineWidth = 1;
        for (let x = -box.height; x < box.width; x += 11) { ctx.beginPath(); ctx.moveTo(box.x + x, box.y + box.height); ctx.lineTo(box.x + x + box.height, box.y); ctx.stroke(); }
        ctx.restore();
      }
      if (shape && shape!=='classic' && shape!=='patronymic') {
        ctx.save(); ctx.clip(outline); ctx.textAlign='center'; const mid=box.x+box.width/2;
        if (p.view.cardShape==='leaf') {
          ctx.save(); ctx.globalAlpha=.24; ctx.strokeStyle=style.stroke; ctx.lineWidth=1;
          ctx.beginPath(); ctx.moveTo(mid,box.y+box.height);
          ctx.quadraticCurveTo(box.x+box.width*.86,box.y+box.height*.65,mid,box.y);
          for (const t of [.35,.55,.72]) {
            ctx.moveTo(mid+box.width*.16,box.y+box.height*t);
            ctx.quadraticCurveTo(box.x+box.width*.82,box.y+box.height*(t-.03),box.x+box.width*.94,box.y+box.height*(t-.15));
          }
          ctx.stroke(); ctx.restore();
        }
        const rows=[name,patronymic,dates].filter(Boolean);
        const score = scores && (rows.length || person.portraitId) ? (scores.get(person.id)??0).toLocaleString('ru',{maximumFractionDigits:2})+'%' : '';
        const baseRows = rows.length + Number(!!score) + Number(below && !dates);
        if (below) rows.push(ageLabel);
        if (score) rows.push(score);
        const photo=person.portraitId && media.get(person.portraitId);
        const size=photo?Math.min(48,box.height*.36):0;
        const restingTop = (box.height-size-baseRows*15)/2;
        const lastRowFits = box.height-size-(photo ? 2 : 0)-rows.length*15;
        let y=box.y+Math.max(4,below ? Math.min(restingTop,lastRowFits) : restingTop);
        const portraitTop = y;
        const image = photo && this.images.get(photo,p.view.portraits?.[person.id]);
        if(photo) {
          if (image) drawPortrait(ctx,image,{shape:p.view.portraitShape??'rounded',x:.5,y:.5,zoom:1},mid-size/2,y,size);
          y+=size+2;
        }
        for(const [i,row] of rows.entries()){
          ctx.font=(i===0?'500 14px ':'12px ')+font;ctx.fillStyle=i===0?'#dadada':'#c3bcaa';
          ctx.fillText(row,mid,y+12,box.width*(p.view.cardShape==='vertical'?.92:.72));y+=15;
        }
        ctx.restore();
        if (hats && image) drawPortraitHat(ctx,mid-size/2,portraitTop,size,circle);
        ctx.restore();continue;
      }
      ctx.save();
      ctx.beginPath(); ctx.rect(n.x + 3, n.y + 3, CARD_W - 6, CARD_H - 6); ctx.clip();
      let inset = 0;
      const portrait = person.portraitId ? media.get(person.portraitId) : undefined;
      const image = portrait && this.images.get(portrait,p.view.portraits?.[person.id]);
      const size = CARD_H - 8;
      if (portrait) {
        inset = CARD_H - 6;
        if (image) drawPortrait(ctx, image, { shape: p.view.portraitShape ?? 'rounded', x: 0.5, y: 0.5, zoom: 1 }, n.x + 4, n.y + 4, size);
      }
      const subline = shape==='patronymic' ? patronymic : '', width = CARD_W - 24 - inset;
      const mid = n.x + (CARD_W + inset) / 2;
      ctx.textAlign = 'center';
      ctx.fillStyle = '#dadada'; ctx.font = '500 14px ' + font;
      const shortName=detail.clipped?.[0] ?? ellipsis(ctx,name,width);
      const hasDates = !!(range || ageLabel);
      const nameY = subline ? (hasDates ? 20 : 28) : (hasDates ? 28 : 41);
      const dateY = subline ? 51 : 49;
      ctx.fillText(shortName,mid,n.y+nameY);
      ctx.fillStyle = '#c3bcaa'; ctx.font = '12px ' + font;
      const shortMiddle=detail.clipped?.[1] ?? ellipsis(ctx,subline,width);
      const shortDates=detail.clipped?.[2] ?? (below ? range : ellipsis(ctx,range,width-ctx.measureText(ageLabel).width)+ageLabel);
      detail.clipped ??= [shortName,shortMiddle,shortDates];
      if (shortMiddle) ctx.fillText(shortMiddle,mid,n.y+nameY+15);
      ctx.fillText(shortDates,mid,n.y+dateY,width);
      const ageWidth = below ? ctx.measureText(ageLabel).width : 0;
      if (below) ctx.fillText(ageLabel,mid,n.y+dateY+(range ? 13 : 0),width);
      if (scores && (name || subline || hasDates || portrait)) {
        const score = (scores.get(person.id) ?? 0).toLocaleString('ru', { maximumFractionDigits: 2 }) + '%';
        ctx.font = '10px ' + font; ctx.fillStyle = '#dfbf59';
        if (below && range) {
          ctx.textAlign = 'right';
          const scoreWidth = (width - ageWidth)/2 - 6;
          if (scoreWidth > 0) ctx.fillText(score,mid + width/2,n.y+dateY+13,scoreWidth);
        } else ctx.fillText('Родословная: ' + score,mid,n.y+64);
      }
      ctx.restore();
      if (hats && image) drawPortraitHat(ctx,n.x+4,n.y+4,size,circle);
      ctx.restore();
    }
    this.images.endFrame();
    const sparks = this.sparks;
    if (sparks) {
      const elapsed = now - sparks.started;
      if (!target || sparks.id !== selectedId || sparks.project !== original || elapsed >= 410
        || overview || p.view.selectionSparks === false || this.reducedMotion.matches) {
        this.sparks = undefined;
      } else {
        const { x, y, width, height } = target.box;
        const offset = motion?.card(target);
        const center: CardBox = { x: c.x + (x + width / 2 + (offset?.x ?? 0)) * c.zoom,
          y: c.y + (y + height / 2 + (offset?.y ?? 0)) * c.zoom, width: width * c.zoom, height: height * c.zoom };
        this.drawSparks(center, styleFor(target.person.id).style.stroke, Math.max(0,elapsed), dpr);
        this.request();
      }
    }
    const ink = this.ink;
    if (ink) {
      const node = p.view.nodes[ink.id];
      if (!node || !visible.has(ink.id) || original !== ink.project || ink.id !== this.selected()
        || ink.camera.x !== c.x || ink.camera.y !== c.y || ink.camera.zoom !== c.zoom) { this.ink = undefined; return; }
      const elapsed = performance.now() - ink.started, frame = Math.min(11, Math.floor(elapsed * 7 / 1000) + 1);
      const person=byId.get(ink.id)!;
      const box=cardBox(p,person,node);
      const card=geometry.byId.get(ink.id)!;
      const move=motion?.card(card);
      const cx = (box.x + box.width / 2 + (move?.x ?? 0)) * c.zoom + c.x;
      const cy = (box.y + box.height / 2 + (move?.y ?? 0)) * c.zoom + c.y;
      const rx = box.width * c.zoom * .69 + 4, ry = box.height * c.zoom * .73 + 4;
      ctx.save(); ctx.setTransform(dpr,0,0,dpr,cx*dpr,cy*dpr); ctx.lineWidth = 3; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#ff5148';
      ctx.beginPath();
      for (let i=0; i<=Math.min(frame,7)*12; i++) {
        const a = i / 80 * Math.PI * 2 - 1.1;
        const wobble = 1 + .027*Math.sin(5*a) + .014*Math.cos(9*a);
        const x = rx*Math.cos(a)*wobble, y = ry*Math.sin(a)*wobble + 1.5*Math.sin(3*a);
        if (!i) ctx.moveTo(x,y); else ctx.lineTo(x,y);
      }
      ctx.stroke();
      if (frame > 7) {
        const sx = cx > w/2 ? -1 : 1, sy = cy > h/2 ? -1 : 1;
        ctx.scale(sx,sy); ctx.translate(rx*.60,ry*.87); ctx.beginPath(); ctx.moveTo(54,44);
        ctx.quadraticCurveTo(45,34,32,28);
        if (frame >= 9) ctx.quadraticCurveTo(16,19,0,0);
        if (frame >= 10) ctx.lineTo(5,16);
        if (frame >= 11) { ctx.moveTo(0,0); ctx.lineTo(16,6); }
        ctx.stroke();
      }
      ctx.restore();
      if (frame < 11 && !this.inkTimer) this.inkTimer = window.setTimeout(() => { this.inkTimer = 0; this.request(); }, Math.max(1,frame*1000/7-elapsed));
    }
  }
}
