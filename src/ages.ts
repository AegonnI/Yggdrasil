import type { PartialDate, Person, ProjectCalendar } from './domain.js';
import { dateBounds } from './dates.js';
import { datePoints } from './calendars.js';
function years(b: number[], e: number[]): number {
  return e[0]! - b[0]! - (e[1]! < b[1]! || (e[1] === b[1] && e[2]! < b[2]!) ? 1 : 0);
}
export function ageInterval(p: Person, now = new Date(), calendar?: ProjectCalendar): { min: number; max: number; approximate: boolean } | undefined {
  if (!p.birth || p.lifeStatus === 'unknown') return;
  const end: PartialDate | undefined = p.lifeStatus === 'dead' ? p.death : calendar?.mode === 'fantasy' ? { year: calendar.currentYear } : { year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() };
  if (!end) return;
  const b = dateBounds(p.birth), e = dateBounds(end); if (!b || !e) return;
  const [b0, b1] = b, [e0, e1] = e;
  const min = calendar?.mode === 'fantasy' ? e0[0]! - b1[0]! : years(b1, e0), max = calendar?.mode === 'fantasy' ? e1[0]! - b0[0]! : years(b0, e1);
  if (max < 0) return;
  return { min: Math.max(0, min), max, approximate: !!([...datePoints(p.birth), ...datePoints(end)].some(p => p.approximate) || p.birth.range || p.birth.alternatives || end.range || end.alternatives) };
}
