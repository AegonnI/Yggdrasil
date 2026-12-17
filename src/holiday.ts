let hat: HTMLCanvasElement | undefined;

export function drawHolidayHat(ctx: CanvasRenderingContext2D, x: number, y: number, width: number): void {
  if (!hat) {
    hat = document.createElement('canvas');
    hat.width = 120; hat.height = 84;
    const paint = hat.getContext('2d')!;
    paint.scale(2, 2);
    paint.lineWidth = 1.5;
    paint.lineJoin = 'round';
    const cap = new Path2D('M8 32 C 13 15 23 3 35 4 C 45 4 52 13 54 21 L47 23 C44 18 42 17 39 17 L44 31 Z');
    paint.fillStyle = '#d63742'; paint.strokeStyle = '#671b27';
    paint.fill(cap); paint.stroke(cap);
    paint.fillStyle = '#aa2436';
    paint.fill(new Path2D('M29 30 Q31 17 39 17 L44 31 Z'));
    const trim = new Path2D('M8 30 Q25 26 44 29 Q50 30 49 35 Q48 39 43 39 Q24 36 8 40 Q3 40 3 35 Q3 31 8 30 Z M59 23 A6 6 0 1 1 47 23 A6 6 0 1 1 59 23 Z');
    paint.fillStyle = '#fff6e8'; paint.strokeStyle = '#947879';
    paint.fill(trim); paint.stroke(trim);
  }
  ctx.drawImage(hat, x, y, width, width * .7);
}

export function installHoliday(redraw: () => void) {
  const hats = document.querySelector<HTMLInputElement>('#holiday-hats')!;
  const snow = document.querySelector<HTMLInputElement>('#holiday-snow')!;
  const logo = document.querySelector<HTMLCanvasElement>('#holiday-logo')!;
  const snowfall = document.getElementById('holiday-snowfall')!;
  const preference = 'ygg-holiday-v1';
  try {
    const saved = JSON.parse(localStorage.getItem(preference) ?? 'null');
    if (saved?.schemaVersion === 1) {
      hats.checked = saved.hats !== false;
      snow.checked = saved.snow !== false;
    }
  } catch { /* Use defaults if the profile is unavailable. */ }
  drawHolidayHat(logo.getContext('2d')!, 0, 0, logo.width);
  function showSnow(): void { snowfall.hidden = !snow.checked || document.hidden; }
  function apply(): void { logo.hidden = !hats.checked; showSnow(); redraw(); }
  function save(): void {
    try { localStorage.setItem(preference, JSON.stringify({ schemaVersion: 1, hats: hats.checked, snow: snow.checked })); }
    catch { /* Apply for this session. */ }
    apply();
  }
  hats.addEventListener('change', save);
  snow.addEventListener('change', save);
  document.addEventListener('visibilitychange', showSnow);
  apply();
  return { hatsEnabled: () => hats.checked };
}
