import type { PartialDate, DatePoint, CalendarEra, YearCalendar } from './domain.js';
import { activeCalendar, baseYear, contextEra, eraAtYear, localYear, YEAR_LIMIT, type DateContext } from './calendars.js';
export function pointValid(d: DatePoint): boolean {
  if (!d || typeof d !== 'object' || Array.isArray(d)) return false;
  if (d.year === undefined && d.month === undefined && d.day === undefined) return false;
  if (d.year !== undefined && (!Number.isSafeInteger(d.year) || Math.abs(d.year) > YEAR_LIMIT)) return false;
  if ((d.calendarId === undefined) !== (d.eraId === undefined) || (d.calendarId !== undefined && (typeof d.calendarId !== 'string' || typeof d.eraId !== 'string' || d.year === undefined))) return false;
  if (d.month !== undefined && (!Number.isInteger(d.month) || d.month < 1 || d.month > 12)) return false;
  if (d.year !== undefined && d.day !== undefined && d.month === undefined) return false;
  if (d.day !== undefined && (!Number.isInteger(d.day) || d.day < 1 || d.day > (d.month ? days(d.year ?? 2000, d.month) : 31))) return false;
  return d.approximate === undefined || typeof d.approximate === 'boolean';
}
function days(y: number, m: number): number { return [31, y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0) ? 29 : 28,31,30,31,30,31,31,30,31,30,31][m - 1]!; }
export function dateBounds(d?: PartialDate): [number[], number[]] | undefined {
  if (!d) return;
  const ps = d.range ?? d.alternatives ?? [d];
  if (ps.some(p => p.year === undefined)) return;
  const lows = ps.map(p => [p.year!, p.month ?? 1, p.day ?? 1]);
  const highs = ps.map(p => [p.year!, p.month ?? 12, p.day ?? days(p.year!, p.month ?? 12)]);
  const cmp = (a: number[], b: number[]) => a[0]! - b[0]! || a[1]! - b[1]! || a[2]! - b[2]!;
  return [lows.sort(cmp)[0]!, highs.sort(cmp).at(-1)!];
}
export function validDate(d: PartialDate): boolean {
  if (!d || typeof d !== 'object' || Array.isArray(d)) return false;
  if (d.range !== undefined || d.alternatives !== undefined) {
    if (d.year !== undefined || d.month !== undefined || d.day !== undefined || d.approximate !== undefined || d.calendarId !== undefined || d.eraId !== undefined || (d.range !== undefined && d.alternatives !== undefined)) return false;
    const ps = d.range ?? d.alternatives;
    if (!Array.isArray(ps) || ps.length < 2 || ps.length > 20 || (d.range && ps.length !== 2)) return false;
    if (!ps.every(p => pointValid(p) && !('range' in p) && !('alternatives' in p))) return false;
    if (d.range) {
      const a = dateBounds(ps[0]), b = dateBounds(ps[1]);
      if (!a || !b || a[0][0]! * 10000 + a[0][1]! * 100 + a[0][2]! > b[1][0]! * 10000 + b[1][1]! * 100 + b[1][2]!) return false;
    }
    return true;
  }
  return pointValid(d);
}
export function parseDate(raw: string, context?: DateContext): PartialDate | undefined {
  const s = raw.trim(); if (!s) return;
  const separator = s.includes('..') ? '..' : /\||\sили\s/i.test(s) ? /\s*\|\s*|\s+или\s+/i : undefined;
  if (separator) {
    const parts = s.split(separator).map(x => parseDate(x, context));
    if (parts.some(x => !x || x.range || x.alternatives)) throw new Error('Варианты и границы должны быть отдельными датами.');
    const d: PartialDate = separator === '..' ? { range: parts as [DatePoint, DatePoint] } : { alternatives: parts as DatePoint[] };
    if (!validDate(d)) throw new Error('Проверьте границы диапазона или варианты дат. Диапазон требует годы.');
    return d;
  }
  const d: PartialDate = {}; let text = s.replace(/^~/, ''); if (s.startsWith('~')) d.approximate = true;
  const fantasy = context?.calendar.mode === 'fantasy';
  let selectedEra = fantasy && !context?.baseScale ? contextEra(context!) : undefined;
  const eraLabel = /\s*\[([^\]]+)\]\s*$/.exec(text);
  if (eraLabel) {
    if (!fantasy) throw new Error('Эры доступны в режиме фэнтези.');
    const calendar = selectedEra?.calendar ?? activeCalendar(context!.calendar), rawLabel = eraLabel[1]!.trim(), label = rawLabel.toLocaleLowerCase('ru');
    if (label === 'основная шкала') selectedEra = undefined;
    else {
      let id = rawLabel; if (rawLabel.startsWith('#')) { try { id = decodeURIComponent(rawLabel.slice(1)); } catch { throw new Error('Некорректный идентификатор эры.'); } }
      const byId = calendar.eras.find(e => e.id === id);
      const matches = byId ? [byId] : calendar.eras.filter(e => e.name.trim().toLocaleLowerCase('ru') === label || (!!e.abbreviation && e.abbreviation.trim().toLocaleLowerCase('ru') === label));
      if (matches.length !== 1) throw new Error('Укажите однозначное название эры в квадратных скобках.');
      selectedEra = { calendar, era: matches[0]! };
    }
    text = text.slice(0, eraLabel.index).trim();
  }
  let m: RegExpExecArray | null;
  if ((m = /^(\d{1,2})\.(\d{1,2})\.(\d{1,4})$/.exec(text))) { d.day = +m[1]!; d.month = +m[2]!; d.year = +m[3]!; }
  else if ((m = /^(\d{1,2})\.(\d{1,2})\.?$/.exec(text))) { d.day = +m[1]!; d.month = +m[2]!; }
  else if ((m = /^--(\d{1,2})(?:-(\d{1,2}))?$/.exec(text))) { d.month = +m[1]!; if (m[2]) d.day = +m[2]; }
  else if ((m = /^---(\d{1,2})$/.exec(text))) d.day = +m[1]!;
  else if (context?.inputOrder === 'dmy' && (m = /^(\d{1,2})-(\d{1,2})-(-?\d{1,10})$/.exec(text))) { d.day = +m[1]!; d.month = +m[2]!; d.year = +m[3]!; }
  else if (context?.inputOrder === 'dmy' && (m = /^(\d{1,2})-(-?\d{4,10})$/.exec(text))) { d.month = +m[1]!; d.year = +m[2]!; }
  else if ((m = /^(-?\d{1,10})(?:-(\d{1,2})(?:-(\d{1,2}))?)?$/.exec(text))) { d.year = +m[1]!; if (m[2]) d.month = +m[2]; if (m[3]) d.day = +m[3]; }
  else throw new Error(`Дата: 1955, ${context?.inputOrder === 'dmy' ? '12-05-1955' : '1955-05-12'}, 12.05, --05 (месяц), ---12 (день), 1955..1956 или 1955 | 1956.`);
  if (selectedEra && d.year !== undefined) {
    d.year = baseYear(d.year, selectedEra.calendar, selectedEra.era); d.calendarId = selectedEra.calendar.id; d.eraId = selectedEra.era.id;
  }
  if (!fantasy && d.year !== undefined && (d.year < 1 || d.year > 9999)) throw new Error('В обычном режиме год должен быть от 1 до 9999. Для другой шкалы включите режим фэнтези.');
  if (!validDate(d)) throw new Error('Такой даты не существует. Проверьте год, месяц и день.');
  return d;
}
const pad = (n: number) => String(n).padStart(2, '0');
function eraInputLabel(calendar: YearCalendar, era: CalendarEra): string {
  const name = era.name.trim(), normalized = name.toLocaleLowerCase('ru');
  const matches = calendar.eras.filter(e => e.name.trim().toLocaleLowerCase('ru') === normalized || (!!e.abbreviation && e.abbreviation.trim().toLocaleLowerCase('ru') === normalized));
  if (!/[\[\]|]|\.\.|\sили\s/i.test(name) && normalized !== 'основная шкала' && matches.length === 1 && !calendar.eras.some(e => e.id === name && e.id !== era.id)) return name;
  return /[\[\]|]|\.\.|\sили\s/i.test(era.id) || era.id.startsWith('#') || era.id.trim() !== era.id || era.id.toLocaleLowerCase('ru') === 'основная шкала'
    ? '#' + encodeURIComponent(era.id).replace(/\./g, '%2E') : era.id;
}
export function dateInput(d?: PartialDate, context?: DateContext): string {
  if (!d) return '';
  if (d.range || d.alternatives) {
    const points = (d.range ?? d.alternatives)!;
    return points.map(point => {
      if (context?.calendar.mode !== 'fantasy' || context.baseScale || point.year === undefined) return dateInput(point, context);
      const calendar = contextEra(context).calendar, era = eraAtYear(calendar, point.year);
      if (!era) return dateInput(point, { ...context, baseScale: true }) + ' [основная шкала]';
      const value = dateInput(point, { ...context, eraId: era.id });
      return value + (era.id !== contextEra(context).era.id ? ` [${eraInputLabel(calendar, era)}]` : '');
    }).join(d.range ? '..' : ' | ');
  }
  const fantasy = context?.calendar.mode === 'fantasy';
  const era = fantasy && !context?.baseScale ? (context?.eraId ? contextEra(context).era : d.year !== undefined ? eraAtYear(activeCalendar(context!.calendar), d.year) : undefined) : undefined;
  const year = d.year === undefined ? undefined : era ? localYear(d.year, era) : d.year;
  if (context?.inputOrder === 'dmy' && year !== undefined && d.month !== undefined) {
    const yearText = (year < 0 ? '-' : '') + String(Math.abs(year)).padStart(4, '0');
    return (d.approximate ? '~' : '') + [d.day === undefined ? undefined : pad(d.day), pad(d.month), yearText].filter(Boolean).join('-');
  }
  return (d.approximate ? '~' : '') + (year !== undefined ? (fantasy || year < 0 ? String(year) : String(year).padStart(4, '0')) + (d.month ? '-' + pad(d.month) : '') + (d.day ? '-' + pad(d.day) : '') : d.month ? '--' + pad(d.month) + (d.day ? '-' + pad(d.day) : '') : '---' + pad(d.day!));
}
const hebrewDate = new Intl.DateTimeFormat('ru-u-ca-hebrew', {
  timeZone: 'UTC', year: 'numeric', month: 'long', day: 'numeric'
});

// Convert a Gregorian civil day through its Julian day number.
function julianDate(year: number, month: number, day: number) {
  const shift = Math.floor((14 - month) / 12), y = year + 4800 - shift, m = month + 12 * shift - 3;
  const jdn = day + Math.floor((153*m + 2)/5) + 365*y + Math.floor(y/4) - Math.floor(y/100) + Math.floor(y/400) - 32045;
  const c = jdn + 32082, cycle = Math.floor((4*c + 3)/1461);
  const offset = c - Math.floor(1461*cycle/4), marchMonth = Math.floor((5*offset + 2)/153);
  return { year: cycle - 4800 + Math.floor(marchMonth/10), month: marchMonth + 3 - 12*Math.floor(marchMonth/10),
    day: offset - Math.floor((153*marchMonth + 2)/5) + 1 };
}

function historicalPoint(d: DatePoint, yearsOnly: boolean, system: 'byzantine' | 'hebrew' | 'roman'): string | undefined {
  if (d.year === undefined || d.year < 1 || d.year > 9999) return;
  if (system === 'roman') return formatDate({ ...d, year: d.year + 753 }, yearsOnly) + ' AUC';
  const showMonth = !yearsOnly && d.month !== undefined, showDay = showMonth && d.day !== undefined;
  function label(month: number, day: number) {
    if (system === 'byzantine') {
      const j = julianDate(d.year!, month, day);
      return [showDay && pad(j.day), showMonth && pad(j.month), j.year + (j.month >= 9 ? 5509 : 5508)].filter(Boolean).join('.');
    }
    const date = new Date(0); date.setUTCFullYear(d.year!, month-1, day);
    const parts = hebrewDate.formatToParts(date);
    const part = (type: string) => parts.find(p => p.type === type)?.value;
    return [showDay && part('day'), showMonth && part('month'), part('year')].filter(Boolean).join(' ');
  }
  const first = label(d.month ?? 1, d.day ?? 1);
  const last = d.day ? first : label(d.month ?? 12, days(d.year, d.month ?? 12));
  return (d.approximate ? '≈ ' : '') + first + (last === first ? '' : '–' + last) + (system === 'byzantine' ? ' от С. М.' : ' (евр.)');
}
export function formatDate(d: PartialDate | undefined, yearsOnly: boolean, calendar?: import('./domain.js').ProjectCalendar): string {
  if (!d) return '';
  if (d.range) return d.range.map(x => formatDate(x, yearsOnly, calendar)).join('…');
  if (d.alternatives) return d.alternatives.map(x => formatDate(x, yearsOnly, calendar)).join(' / ');
  const system = calendar?.historicalDisplay;
  if (calendar?.mode === 'historical' && system && system !== 'gregorian') {
    return historicalPoint(d, yearsOnly, system) ?? (formatDate(d, yearsOnly) + ' (григ.)');
  }
  if (calendar?.mode === 'fantasy' && d.year !== undefined) {
    const era = eraAtYear(activeCalendar(calendar), d.year);
    if (!era) return `${d.approximate ? '≈ ' : ''}${d.year} (основная шкала)`;
    const year = localYear(d.year, era), suffix = calendar.showAbbreviations ? ' ' + (era.abbreviation || era.name) : '';
    return (d.approximate ? '≈ ' : '') + (yearsOnly ? year : [d.day && pad(d.day), d.month && pad(d.month), year].filter(x => x !== undefined).join('.')) + suffix;
  }
  return (d.approximate ? '≈ ' : '') + (yearsOnly && d.year !== undefined ? String(d.year) : d.year === undefined ? (d.day ? pad(d.day) + (d.month ? '.' + pad(d.month) : ' число') : 'месяц ' + pad(d.month!)) : [d.day && pad(d.day), d.month && pad(d.month), d.year].filter(Boolean).join('.'));
}
/** Reject only a provable reversal; missing years and overlapping intervals stay unknown. */
export function datesReversed(start?: PartialDate, end?: PartialDate): boolean {
  if (!start || !end) return false;
  const a = dateBounds(start), b = dateBounds(end); if (!a || !b) return false;
  const value = (x: number[]) => x[0]! * 10000 + x[1]! * 100 + x[2]!;
  return value(b[1]) < value(a[0]);
}
