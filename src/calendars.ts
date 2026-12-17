import type { CalendarEra, DatePoint, PartialDate, ProjectCalendar, YearCalendar } from './domain.js';

export interface DateContext { calendar: ProjectCalendar; calendarId?: string; eraId?: string; baseScale?: boolean; inputOrder?: 'ymd' | 'dmy' }
export const YEAR_LIMIT = 999999999;
export function activeCalendar(calendar: ProjectCalendar): YearCalendar {
  return calendar.calendars.find(c => c.id === calendar.activeCalendarId)!;
}
export function contextEra(context: DateContext): { calendar: YearCalendar; era: CalendarEra } {
  const calendar = context.calendar.calendars.find(c => c.id === (context.calendarId ?? context.calendar.activeCalendarId));
  const era = calendar?.eras.find(e => e.id === (context.eraId ?? calendar.defaultEraId));
  if (!calendar || !era) throw new Error('Выберите существующий календарь и эру.');
  return { calendar, era };
}
/** An era with no explicit end continues until the next era, or indefinitely. */
export function eraEnd(calendar: YearCalendar, era: CalendarEra): number {
  const next = calendar.eras.filter(e => e.startYear > era.startYear).sort((a, b) => a.startYear - b.startYear)[0];
  return era.endYear ?? (next ? next.startYear - 1 : YEAR_LIMIT);
}
export function eraAtYear(calendar: YearCalendar, year: number): CalendarEra | undefined {
  return calendar.eras.find(e => year >= e.startYear && year <= eraEnd(calendar, e));
}
export function localYear(year: number, era: CalendarEra): number { return year - era.startYear + 1; }
export function baseYear(year: number, calendar: YearCalendar, era: CalendarEra): number {
  const value = era.startYear + year - 1;
  if (!Number.isSafeInteger(year) || year < 1 || !Number.isSafeInteger(value) || Math.abs(value) > YEAR_LIMIT || value > eraEnd(calendar, era)) {
    throw new Error('Год выходит за границы выбранной эры. Укажите положительный год этой эры.');
  }
  return value;
}
export function datePoints(date?: PartialDate): DatePoint[] { return date ? date.range ?? date.alternatives ?? [date] : []; }
export function rememberDateEra(calendar: ProjectCalendar, date?: PartialDate): void {
  if (calendar.mode !== 'fantasy') return;
  for (const point of datePoints(date)) {
    const target = calendar.calendars.find(c => c.id === point.calendarId);
    if (target && target.eras.some(e => e.id === point.eraId)) target.defaultEraId = point.eraId!;
  }
}
/** Data changes only on explicit Apply; changing scale is a presentation choice. */
export function validateCalendars(value: ProjectCalendar): void {
  const idValid = (s: unknown) => typeof s === 'string' && s.length > 0 && s.length <= 200 && !['__proto__', 'constructor', 'prototype'].includes(s);
  const yearValid = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && Math.abs(n) <= YEAR_LIMIT;
  if (value?.historicalDisplay !== undefined && !['gregorian','byzantine','hebrew','roman'].includes(value.historicalDisplay)) throw new Error('Неизвестный календарь отображения.');
  if (!value || !['historical', 'fantasy'].includes(value.mode) || !yearValid(value.currentYear) || typeof value.showAbbreviations !== 'boolean' || !Array.isArray(value.calendars) || !value.calendars.length || value.calendars.length > 100) throw new Error('Проверьте режим, текущий год и список календарей.');
  const ids = new Set<string>();
  for (const c of value.calendars) {
    if (!c || !idValid(c.id) || ids.has(c.id) || typeof c.name !== 'string' || !c.name.trim() || !Array.isArray(c.eras) || !c.eras.length || c.eras.length > 1000) throw new Error('Календарю нужны название и хотя бы одна эра.');
    ids.add(c.id); const eras = new Set<string>(), sorted = c.eras.slice().sort((a, b) => a.startYear - b.startYear);
    for (const [i, e] of sorted.entries()) {
      const next = sorted[i + 1];
      if (!e || !idValid(e.id) || eras.has(e.id) || typeof e.name !== 'string' || !e.name.trim() || typeof e.abbreviation !== 'string' || !yearValid(e.startYear) || (e.endYear !== undefined && (!yearValid(e.endYear) || e.endYear < e.startYear)) || (next && (next.startYear <= e.startYear || (e.endYear !== undefined && e.endYear >= next.startYear)))) throw new Error('Проверьте названия и границы эр: они не должны пересекаться.');
      eras.add(e.id);
    }
    if (!eras.has(c.defaultEraId)) throw new Error('Укажите эру по умолчанию.');
  }
  if (!ids.has(value.activeCalendarId) || value.calendars[0]!.id !== 'main' || !value.calendars[0]!.eras.some(e => e.startYear === 1)) throw new Error('Основной календарь должен содержать эру с началом в 1 году основной шкалы.');
}
export function dateCalendarValid(date: PartialDate, calendar: ProjectCalendar): boolean {
  return datePoints(date).every(point => {
    if (point.calendarId === undefined && point.eraId === undefined) return true;
    const c = calendar.calendars.find(c => c.id === point.calendarId);
    return !!c && point.year !== undefined && !!c.eras.find(e => e.id === point.eraId);
  });
}
