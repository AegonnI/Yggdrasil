import { visiblePeople, type Project, type PartialDate } from './domain.js';
import { dateBounds } from './dates.js';
import type { DateEstimates } from './experimental-dates.js';
export type CalendarMode = 'birth' | 'death' | 'both';
export type CalendarBins = 'month' | 'day' | 'date';
export type EventPrecision = 'date' | 'year';
function monthLengths(year: number): number[] {
  return [31, year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
}
/** Axis coordinates only; this never fills missing components in a record. */
export function chronologyDate(x: number): PartialDate {
  const year = Math.floor(x), months = monthLengths(year), length = months.reduce((a, b) => a + b, 0);
  let day = Math.min(length - 1, Math.floor((x - year) * length + 0.00001)), month = 1;
  while (day >= months[month - 1]!) { day -= months[month - 1]!; month++; }
  return { year, month, day: day + 1 };
}
/** Chronological density. Missing components are excluded, never imputed. */
export function eventDensity(p: Project, mode: CalendarMode, precision: EventPrecision, experiment?: DateEstimates, visible: ReadonlySet<string> = visiblePeople(p)) {
  const samples: { id: string; kind: 'birth' | 'death'; x: number; estimated?: PartialDate }[] = [];
  const exclusions = { missingYear: 0, incompleteDate: 0, uncertain: 0 };
  let total = 0;
  for (const person of p.people) if (visible.has(person.id)) for (const kind of (mode === 'both' ? ['birth', 'death'] : [mode]) as ('birth' | 'death')[]) {
    total++; const date = person[kind], guess=experiment?.get(person.id)?.[kind];
    if (guess && precision === 'year') {
      const range=dateBounds(guess)!;
      samples.push({id:person.id,kind,x:(range[0][0]!+range[1][0]!)/2,estimated:guess});
      continue;
    }
    if (date?.range || date?.alternatives || date?.approximate) { exclusions.uncertain++; continue; }
    if (date?.year === undefined) { exclusions.missingYear++; continue; }
    if (precision === 'date' && (date.month === undefined || date.day === undefined)) { exclusions.incompleteDate++; continue; }
    let fraction = 0;
    if (precision === 'date') {
      const months = monthLengths(date.year);
      fraction = (months.slice(0, date.month! - 1).reduce((a, b) => a + b, 0) + date.day! - 1) / months.reduce((a, b) => a + b, 0);
    }
    samples.push({ id: person.id, kind, x: date.year + fraction });
  }
  const values = samples.map(x => x.x), n = values.length, mean = n ? values.reduce((a, b) => a + b, 0) / n : 0;
  const sd = n ? Math.sqrt(values.reduce((sum, x) => sum + (x - mean) ** 2, 0) / n) : 0;
  const bandwidth = Math.max(precision === 'year' ? 1 : 1 / 365.25, 1.06 * sd * Math.max(1, n) ** -0.2);
  let low = Infinity, high = -Infinity;
  for (const value of values) { low = Math.min(low, value); high = Math.max(high, value); }
  const min = n ? low - 3 * bandwidth : 0, max = n ? high + 3 * bandwidth : 1;
  const series = (mode === 'both' ? ['birth', 'death'] : [mode]).map(kind => {
    const frequency = new Map<number, number>();
    let count = 0;
    for (const sample of samples) if (sample.kind === kind) {
      frequency.set(sample.x, (frequency.get(sample.x) ?? 0) + 1); count++;
    }
    const group = [...frequency];
    const points = Array.from({ length: 401 }, (_, i) => {
      const x = min + (max - min) * i / 400;
      return { x, y: count ? group.reduce((sum, [value, weight]) => sum + weight * Math.exp(-0.5 * ((x - value) / bandwidth) ** 2), 0) / (count * bandwidth * Math.sqrt(2 * Math.PI)) : 0 };
    });
    return { kind, count, points };
  });
  return { samples, series, total, excluded: total - n, exclusions, bandwidth, min, max };
}
export function calendarStatistics(p: Project, mode: CalendarMode, bins: CalendarBins, visible: ReadonlySet<string> = visiblePeople(p)) {
  const rows = new Map<string, { name: string; count: number; ids: string[] }>();
  const points: { id: string; kind: 'birth' | 'death'; year: number; month: number; day: number; approximate: boolean; alternative: boolean }[] = [];
  let events = 0, included = 0, chartEvents = 0;
  for (const person of p.people) if (visible.has(person.id)) for (const kind of (mode === 'both' ? ['birth', 'death'] : [mode]) as ('birth' | 'death')[]) {
    events++;
    const date: PartialDate | undefined = person[kind];
    if (!date) continue;
    const ps = date.alternatives ?? (date.range ? [] : [date]); let plotted = false;
    for (const point of ps) if (point.year !== undefined && point.month !== undefined && point.day !== undefined) {
      points.push({ id: person.id, kind, year: point.year, month: point.month, day: point.day, approximate: !!point.approximate, alternative: !!date.alternatives }); plotted = true;
    }
    if (plotted) chartEvents++;
    if (date.range || date.alternatives || date.approximate) continue;
    const key = bins === 'month' ? date.month : bins === 'day' ? date.day : date.month && date.day ? date.month * 100 + date.day : undefined;
    if (key === undefined) continue;
    included++;
    const name = bins === 'date' ? String(date.day).padStart(2, '0') + '.' + String(date.month).padStart(2, '0') : String(key).padStart(2, '0');
    const row = rows.get(String(key)) ?? { name, count: 0, ids: [] }; row.count++; if (!row.ids.includes(person.id)) row.ids.push(person.id); rows.set(String(key), row);
  }
  return { events, included, excluded: events - included, chartEvents, chartExcluded: events - chartEvents, points,
    rows: [...rows.entries()].sort((a, b) => Number(a[0]) - Number(b[0])).map(x => x[1]) };
}

/** Common chronological bins, including empty intervals, with bounded output for long timelines. */
export function eventHistogram(samples: ReturnType<typeof eventDensity>['samples']) {
  let first = Infinity, last = -Infinity;
  for (const {x} of samples) { first=Math.min(first,Math.floor(x)); last=Math.max(last,Math.floor(x)); }
  if (!samples.length) return [];
  let step=1;
  for (let scale=1; last-first+1>step*32; scale*=10) {
    step=[1,2,5,10].map(n=>n*scale).find(n=>last-first+1<=n*32) ?? 10*scale;
  }
  const start=Math.floor(first/step)*step;
  const bins=Array.from({length:Math.floor((last-start)/step)+1},(_,i)=>({
    from:start+i*step, to:start+(i+1)*step-1, birth:0, death:0
  }));
  for (const {x,kind} of samples) bins[Math.floor((x-start)/step)]![kind]++;
  return bins;
}
