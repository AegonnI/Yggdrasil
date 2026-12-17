import type { View } from './domain.js';

type Camera = View['camera'];
let hat: HTMLCanvasElement | undefined;

export function drawHolidayHat(ctx: CanvasRenderingContext2D, x: number, y: number, width: number): void {
  if (!hat) {
    hat = document.createElement('canvas');
    hat.width = 120; hat.height = 84;
    const paint = hat.getContext('2d')!;
    paint.scale(2, 2);
    paint.lineWidth = 1.5;
    paint.lineJoin = 'round';
    const cap = new Path2D('M7 32 C 11 19 17 5 31 4 C 45 2 50 16 54 20 L48 24 C44 21 43 16 38 16 L51 31 Q29 18 7 32 Z');
    paint.fillStyle = '#d63742'; paint.strokeStyle = '#671b27';
    paint.fill(cap); paint.stroke(cap);
    paint.fillStyle = '#aa2436';
    paint.fill(new Path2D('M30 25 Q31 13 38 16 L51 31 Z'));
    const trim = new Path2D('M7 31 Q30 17 51 31 Q57 34 54 39 Q52 42 48 39 Q30 27 11 39 Q4 43 3 38 Q1 35 7 31 Z M59 23 A6 6 0 1 1 47 23 A6 6 0 1 1 59 23 Z');
    paint.fillStyle = '#fff6e8'; paint.strokeStyle = '#947879';
    paint.fill(trim); paint.stroke(trim);
  }
  ctx.drawImage(hat, x, y, width, width * .7);
}

export function drawPortraitHat(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, circle: boolean): void {
  const width = size * .96;
  ctx.save();
  ctx.translate(x + size / 2, y + size / 2);
  ctx.rotate(-.15);
  drawHolidayHat(ctx, -width / 2, -size * (circle ? .48 : .41) - width * .50, width);
  ctx.restore();
}

// Every world cell has its own stable random positions and sizes. Larger,
// sparser flakes remain visible when the small ones become subpixel.
const snowLayers = [
  { cell:155, radius:1.15, speed:21, opacity:.58 },
  { cell:290, radius:2.1, speed:29, opacity:.48 },
  { cell:555, radius:3.8, speed:38, opacity:.40 },
  { cell:1050, radius:6.5, speed:49, opacity:.30 },
];

function randomUnit(value: number): number {
  value = Math.imul(value ^ (value >>> 16), 0x7feb352d);
  value = Math.imul(value ^ (value >>> 15), 0x846ca68b);
  return ((value ^ (value >>> 16)) >>> 0) / 0x100000000;
}

export function drawSnow(ctx: CanvasRenderingContext2D, camera: Camera, width: number, height: number, seconds: number, seed: number): void {
  const { x, y, zoom } = camera;
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = '#e8f4ff';
  for (const [layer, { cell, radius, speed, opacity }] of snowLayers.entries()) {
    const screenRadius = radius * zoom;
    const alpha = Math.min(1, (screenRadius - .38) * 4, (7 - screenRadius) / 3);
    if (alpha <= 0) continue;
    const fall = seconds * speed, span = cell * zoom;
    const firstX = Math.floor(-x / span) - 1, firstY = Math.floor((-y / zoom - fall) / cell) - 1;
    const columns = Math.ceil(width / span) + 3, rows = Math.ceil(height / span) + 3;
    ctx.globalAlpha = opacity * alpha;
    ctx.beginPath();
    for (let row = 0; row < rows; row++) for (let column = 0; column < columns; column++) {
      const cellX = firstX + column, cellY = firstY + row;
      const key = seed ^ Math.imul(cellX, 0x9e3779b1) ^ Math.imul(cellY, 0x85ebca77) ^ Math.imul(layer + 1, 0xc2b2ae3d);
      const variation = randomUnit(key);
      const drift = Math.sin(seconds * .8 + variation * Math.PI * 2) * 12;
      const px = x + ((cellX + randomUnit(key ^ 0x51fa07)) * cell + drift) * zoom;
      const py = y + ((cellY + randomUnit(key ^ 0xaa907d)) * cell + fall) * zoom;
      const r = screenRadius * (.65 + .55 * variation);
      if (px < -r || px > width + r || py < -r || py > height + r) continue;
      ctx.moveTo(px + r, py); ctx.arc(px, py, r, 0, Math.PI * 2);
    }
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

export function installHoliday(redraw: () => void, camera: () => Camera, treeCanvas: HTMLCanvasElement) {
  const hats = document.querySelector<HTMLInputElement>('#holiday-hats')!;
  const snow = document.querySelector<HTMLInputElement>('#holiday-snow')!;
  const logo = document.querySelector<HTMLCanvasElement>('#holiday-logo')!;
  const snowfall = document.querySelector<HTMLCanvasElement>('#holiday-snowfall')!;
  const context = snowfall.getContext('2d')!;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const seed = Math.floor(Math.random() * 0x100000000);
  const preference = 'ygg-holiday-v1';
  try {
    const saved = JSON.parse(localStorage.getItem(preference) ?? 'null');
    if (saved?.schemaVersion === 1) {
      hats.checked = saved.hats !== false;
      snow.checked = saved.snow !== false;
    }
  } catch { /* Use defaults if the profile is unavailable. */ }
  drawHolidayHat(logo.getContext('2d')!, 0, 0, logo.width);
  let seconds = 0, previousTime = 0, timer: number | undefined;
  let lastCamera: Camera | undefined;
  let lastWidth = 0, lastHeight = 0;
  function paint(force: boolean): void {
    if (snowfall.hidden) return;
    const view = camera(), { width, height } = treeCanvas.getBoundingClientRect();
    if (!force && width === lastWidth && height === lastHeight && lastCamera
        && lastCamera.x === view.x && lastCamera.y === view.y && lastCamera.zoom === view.zoom) return;
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 1.5);
    const pixelsWide = Math.round(width * pixelRatio), pixelsHigh = Math.round(height * pixelRatio);
    if (width !== lastWidth) snowfall.style.width = width + 'px';
    if (height !== lastHeight) snowfall.style.height = height + 'px';
    if (snowfall.width !== pixelsWide) snowfall.width = pixelsWide;
    if (snowfall.height !== pixelsHigh) snowfall.height = pixelsHigh;
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    drawSnow(context, view, width, height, seconds, seed);
    lastCamera = { ...view }; lastWidth = width; lastHeight = height;
  }
  function showSnow(): void {
    snowfall.hidden = !snow.checked || document.hidden || reducedMotion.matches;
    if (snowfall.hidden) { window.clearInterval(timer); timer = undefined; return; }
    if (timer !== undefined) return;
    previousTime = performance.now();
    paint(true);
    timer = window.setInterval(() => {
      const now = performance.now();
      seconds += (now - previousTime) / 1000;
      previousTime = now;
      paint(true);
    }, 1000 / 28);
  }
  function apply(): void { logo.hidden = !hats.checked; showSnow(); redraw(); }
  function save(): void {
    try { localStorage.setItem(preference, JSON.stringify({ schemaVersion: 1, hats: hats.checked, snow: snow.checked })); }
    catch { /* Apply for this session. */ }
    apply();
  }
  hats.addEventListener('change', save);
  snow.addEventListener('change', save);
  document.addEventListener('visibilitychange', showSnow);
  reducedMotion.addEventListener('change', showSnow);
  apply();
  return { hatsEnabled: () => hats.checked, syncSnow: () => paint(false) };
}
