import type { PhotoMarker } from './domain.js';
import type { cardStyle } from './presentation.js';

const ns = 'http://www.w3.org/2000/svg';
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max));

// A rounded rectangle is its inset rectangle expanded by a circle of radius r.
export function markerTail(dx: number, dy: number, halfWidth: number, halfHeight: number) {
  const radius = Math.min(6, halfWidth, halfHeight);
  const nearest = (x: number, y: number) => {
    const ix = clamp(x, radius - halfWidth, halfWidth - radius);
    const iy = clamp(y, radius - halfHeight, halfHeight - radius);
    const distance = Math.hypot(x - ix, y - iy);
    const factor = distance ? Math.min(1, radius / distance) : 0;
    return { x: ix + (x - ix) * factor, y: iy + (y - iy) * factor };
  };
  const root = nearest(dx, dy);
  const gap = Math.hypot(dx - root.x, dy - root.y);
  if (gap <= 7) return '';

  const nx = (dx - root.x) / gap, ny = (dy - root.y) / gap;
  const height = Math.min((gap - 7) * .55, 44 * -Math.expm1(-(gap - 7) / 85));
  const spread = Math.min(halfHeight * .42, 3.2 + 2.4 * -Math.expm1(-height / 18));
  // Measured from the tip, y = H(1 - exp(-x² / (2a²))).
  // Sample the shoulders on the actual outline so they can wrap around a corner.
  const path: string[] = [];
  const extent = 3.5, cutoff = Math.exp(-extent * extent / 2);
  for (let i = -28; i <= 28; i++) {
    const t = extent * i / 28;
    const edge = nearest(root.x - ny * t * spread, root.y + nx * t * spread);
    const lift = height * (Math.exp(-t * t / 2) - cutoff) / (1 - cutoff);
    path.push((i === -28 ? 'M ' : 'L ') + (edge.x + nx * lift) + ' ' + (edge.y + ny * lift));
  }
  // Close under the opaque plaque to keep the shoulders attached at every angle.
  path.push('L ' + (root.x * .9) + ' ' + (root.y * .9) + ' Z');
  return path.join(' ');
}

export function photoMarkers(layer: HTMLElement, markers: PhotoMarker[], describe: (id:string) => {name:string; patronymic?:string} & ReturnType<typeof cardStyle>, onSelect?: (id: string) => void) {
  const svg = document.createElementNS(ns,'svg'); svg.classList.add('pin-map'); layer.replaceChildren(svg);
  const painters: (() => void)[] = [];
  const measure = document.createElement('canvas').getContext('2d')!;
  measure.font = '500 14px "Segoe UI",sans-serif';
  const frames = new Set<number>();
  let w = layer.clientWidth, h = layer.clientHeight;
  for (const point of markers) {
    const {name, patronymic = '', fill, stroke, dashed} = describe(point.personId);
    const group = document.createElementNS(ns,'g'), drop = document.createElementNS(ns,'path');
    const card = document.createElementNS(ns,'foreignObject'), plaque = document.createElement('div'), label = document.createElement('span');
    const anchor = document.createElementNS(ns,'circle');
    const fullName = [name, patronymic].filter(Boolean).join(' ');
    const widthFor = (text: string) => Math.ceil(measure.measureText(text).width) + 18;
    const compactWidth = widthFor(name), fullWidth = widthFor(fullName);
    group.classList.add('photo-pin'); group.style.setProperty('--pin-color',stroke);
    plaque.className = 'pin-card'; plaque.style.setProperty('--pin-fill',fill);
    plaque.classList.toggle('unknown', dashed); label.textContent = fullName; plaque.append(label); card.append(plaque);
    card.setAttribute('aria-label',fullName);
    if (patronymic) card.setAttribute('tabindex','0');
    group.append(drop,card);
    if (onSelect) {
      anchor.classList.add('pin-anchor'); anchor.setAttribute('r','6'); group.append(anchor);
    }
    svg.append(group);
    let cx = 0, cy = 0, progress = 0, frame = 0, dragFrame = 0;
    const paint = () => {
      if (!w || !h) return;
      const base = Math.min(w,compactWidth), expanded = Math.min(w,fullWidth);
      const rx = (base + (expanded-base)*progress)/2, ry = Math.min(13,h/2);
      const x = point.x*w, y = point.y*h;
      cx = clamp(point.labelX === undefined ? x : point.labelX*w, base/2, w-base/2);
      const left = Math.min(cx-base/2,w-2*rx);
      cy = clamp(point.labelY === undefined ? y + (y < ry * 2 + 20 ? 1 : -1) * (ry + 24) : point.labelY*h, ry,h-ry);
      drop.setAttribute('transform','translate('+(left+rx)+' '+cy+')'); drop.setAttribute('d',markerTail(x-left-rx,y-cy,rx,ry));
      card.setAttribute('x',String(left)); card.setAttribute('y',String(cy-ry));
      card.setAttribute('width',String(2*rx)); card.setAttribute('height',String(2*ry));
      anchor.setAttribute('cx',String(x)); anchor.setAttribute('cy',String(y));
    };
    let hovered = false;
    const animate = () => {
      const target = Number(hovered || card.matches(':focus-visible'));
      cancelAnimationFrame(frame); frames.delete(frame);
      const from = progress, start = performance.now();
      const duration = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 220 * Math.abs(target-from);
      const step = (now: number) => {
        frames.delete(frame);
        const t = duration ? clamp((now-start)/duration,0,1) : 1;
        progress = from + (target-from)*t*t*(3-2*t);
        const text = progress === 0 ? name : fullName;
        if (label.textContent !== text) label.textContent = text;
        paint();
        if (t < 1) { frame = requestAnimationFrame(step); frames.add(frame); }
      };
      step(start);
    };
    label.textContent = name;
    if (patronymic) {
      card.onpointerenter = () => { hovered = true; animate(); };
      card.onpointerleave = () => { hovered = false; animate(); };
      card.onfocus = card.onblur = animate;
    }
    painters.push(paint);
    if (!onSelect) continue;
    group.classList.add('editable');
    group.onpointerdown = e => {
      if (e.button !== 0 || !e.isPrimary) return;
      onSelect(point.personId);
      const rect = svg.getBoundingClientRect(), atTip = e.target === anchor || e.altKey;
      const startX = atTip ? point.x : cx/rect.width, startY = atTip ? point.y : cy/rect.height;
      const labelX = cx/rect.width, labelY = cy/rect.height;
      const clientX = e.clientX, clientY = e.clientY;
      group.setPointerCapture(e.pointerId); e.preventDefault();
      group.onpointermove = move => {
        if (move.pointerId !== e.pointerId) return;
        const x = clamp(startX+(move.clientX-clientX)/rect.width,0,1), y = clamp(startY+(move.clientY-clientY)/rect.height,0,1);
        if (atTip) { point.labelX = labelX; point.labelY = labelY; point.x = x; point.y = y; }
        else { point.labelX = x; point.labelY = y; }
        if (!dragFrame) {
          dragFrame=requestAnimationFrame(() => { frames.delete(dragFrame); dragFrame=0; paint(); });
          frames.add(dragFrame);
        }
      };
      group.onlostpointercapture = () => { group.onpointermove = null; };
    };
  }
  const paint = () => { w=layer.clientWidth; h=layer.clientHeight; painters.forEach(draw => draw()); };
  const observer = new ResizeObserver(paint); observer.observe(layer); paint();
  return () => { observer.disconnect(); frames.forEach(cancelAnimationFrame); };
}
