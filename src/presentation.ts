import type { PartialDate, Person, Project, Settings, ProjectCalendar } from './domain.js';
import { withEstimatedDates, type DateEstimate } from './experimental-dates.js';
import { ageInterval } from './ages.js';
export { validDate, parseDate, dateInput, formatDate } from './dates.js';
import { formatDate } from './dates.js';
export function age(p: Person, now = new Date(), calendar?: ProjectCalendar): string {
  const interval = ageInterval(p, now, calendar); if (!interval) return '';
  const value = interval.min === interval.max ? `${interval.min}` : `${interval.min}–${interval.max}`;
  return `${interval.approximate ? '≈ ' : ''}${value} лет`;
}
export function displayName(p: Person, s: Settings, autoSuffix = ''): string {
  const suffix = s.showSuffix ? (p.suffixMode === 'manual' ? p.names.suffix : autoSuffix) : '';
  return p.names.display?.trim() || [p.names.given, !s.suffixAfterFamily && suffix, ...(p.additionalNames ?? []), p.names.middle, p.names.family, s.suffixAfterFamily && suffix,
    s.showPatronymic ? p.names.patronymic : ''].filter(Boolean).join(' ');
}
export function formatEstimatedDate(date: PartialDate, calendar?: ProjectCalendar): string {
  const label=formatDate(date,true,calendar);
  return label.startsWith('≈')?label:'≈ '+label;
}
export function cardDateParts(p: Person, s: Settings, calendar?: ProjectCalendar, estimate?: DateEstimate): [string, string] {
  const dates = (['birth','death'] as const).map(kind=>{
    const guess=estimate?.[kind];
    return guess?formatEstimatedDate(guess,calendar):formatDate(p[kind],s.yearsOnly || calendar?.mode === 'fantasy',calendar);
  });
  const range = dates[1] ? `${dates[0]}–${dates[1]}` : dates[0]!;
  const a = age(withEstimatedDates(p,estimate), new Date(), calendar);
  return [range && `(${range})`, a && `(${a})`];
}
export function cardLines(p: Person, s: Settings, autoSuffix = '', calendar?: ProjectCalendar, estimate?: DateEstimate): [string, string] {
  return [displayName(p, s, autoSuffix), cardDateParts(p, s, calendar, estimate).join('')];
}
export function cardStyle(person: Person, project: Project, colors?: ReadonlyMap<string, string>, people?: ReadonlyMap<string, Person>): { fill: string; stroke: string; dashed: boolean } {
  const ownerId = person.pet?.activeOwnerId;
  const owner = ownerId ? (people ? people.get(ownerId) : project.people.find(p => p.id === ownerId)) : undefined;
  const houseId = owner ? owner.houseId : person.houseId;
  const houseColor = colors ? colors.get(houseId ?? '') : project.houses.find(h => h.id === houseId)?.color;
  const tinted = person.lifeStatus === 'dead';
  return { fill: tinted ? (houseColor ?? '#d8ba59') + '26' : '#242424',
    stroke: houseColor ?? '#9b8b55', dashed: person.lifeStatus === 'unknown' };
}
