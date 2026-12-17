import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { addPerson, newProject, children } from '../dist/domain.js';
import { baseYear, rememberDateEra, validateCalendars } from '../dist/calendars.js';
import { dateInput, formatDate, parseDate, datesReversed } from '../dist/dates.js';
import { ageInterval } from '../dist/ages.js';
import { cardLines } from '../dist/presentation.js';
import { decode, encode } from '../dist/persistence.js';
import { cloneProject, restoreSnapshot, snapshot } from '../dist/snapshot.js';
import { applyQuickEntry } from '../dist/quick-entry.js';
import { statistics, parentAgeDensity } from '../dist/statistics.js';

function fantasy() {
  const p = newProject(); p.calendar.mode = 'fantasy'; p.calendar.currentYear = 1992;
  p.calendar.calendars[0].eras[0].abbreviation = 'О.П.';
  p.calendar.calendars.push({ id: 'empire', name: 'От основания империи', defaultEraId: 'founding', eras: [{ id: 'founding', name: 'Основание', abbreviation: 'Р.И.', startYear: 1622 }] });
  return p;
}
test('v5 migration keeps all old dates, media metadata, extensions and view; future schemas stay rejected', async () => {
  const text = await readFile(new URL('./fixtures/v5.json', import.meta.url), 'utf8'), original = JSON.parse(text);
  const { project: p, migrated } = decode(text); assert.ok(migrated); assert.equal(p.schemaVersion, 7); assert.equal(p.calendar.mode, 'historical');
  for (const key of ['people', 'marriages', 'media', 'view', 'extension']) assert.deepEqual(p[key], original[key]);
  assert.deepEqual(decode(encode(p)).project, p); assert.throws(() => decode(JSON.stringify({ ...p, schemaVersion: 8 })), /новой/);
});
test('calendars transform presentation only and age is the same across shifted calendars', () => {
  const p = fantasy(); addPerson(p); const who = p.people[0]; who.lifeStatus = 'dead';
  who.birth = parseDate('1900', { calendar: p.calendar }); who.death = parseDate('1992', { calendar: p.calendar });
  const before = structuredClone(who); assert.deepEqual(ageInterval(who, new Date(2000, 0, 1), p.calendar), { min: 92, max: 92, approximate: false });
  assert.equal(formatDate(who.death, true, p.calendar), '1992 О.П.'); p.calendar.activeCalendarId = 'empire';
  assert.equal(formatDate(who.death, true, p.calendar), '371 Р.И.'); assert.equal(dateInput(who.birth, { calendar: p.calendar }), '279');
  assert.match(cardLines(who, p.view.settings, '', p.calendar)[1], /279 Р.И.–371 Р.И.*92 лет/); assert.deepEqual(who, before);
  assert.deepEqual(ageInterval(who, new Date(2000, 0, 1), p.calendar), { min: 92, max: 92, approximate: false });
  p.calendar.showAbbreviations = false; assert.equal(formatDate(who.death, true, p.calendar), '371');
  who.lifeStatus = 'alive'; assert.equal(ageInterval(who, new Date(2050, 0, 1), p.calendar).min, 92);
  who.birth = parseDate('--05-12', { calendar: p.calendar }); assert.equal(ageInterval(who, undefined, p.calendar), undefined);
});
test('day-first input round trips partial dates, date expressions and fantasy eras', () => {
  const historical = { calendar:newProject().calendar, inputOrder:'dmy' };
  const expr = '01-02-2000..12-03-2002';
  assert.deepEqual(parseDate(expr,historical).range,[{day:1,month:2,year:2000},{day:12,month:3,year:2002}]);
  assert.equal(dateInput(parseDate(expr,historical),historical),expr);
  for (const value of ['~05-1955 | 02.03', '---12', '--05', '29-02-2000']) {
    const date=parseDate(value,historical);
    assert.deepEqual(parseDate(dateInput(date,historical),historical),date);
  }
  assert.throws(() => parseDate('29-02-1900',historical), /не существует/);
  const p = fantasy(); p.calendar.activeCalendarId='empire'; addPerson(p);
  const context={calendar:p.calendar, inputOrder:'dmy'};
  const date=parseDate('09-06-0001 [Основание] | 02-05-1621 [основная шкала]',context);
  assert.deepEqual(date.alternatives.map(point=>point.year),[1622,1621]);
  assert.deepEqual(parseDate(dateInput(date,context),context),date);
  const who=applyQuickEntry(p.people[0],'Анна','12-05-0190 — 06.0200',context);
  assert.equal(who.birth.year,1811); assert.equal(who.death.year,1821); assert.equal(who.death.month,6);
});
test('era ends, alternatives and explicit era entry retain canonical chronology and remembered defaults', () => {
  const p = fantasy(), c = p.calendar.calendars[0]; c.eras[0].endYear = 1992; c.eras.push({ id: 'second', name: '2 эра', abbreviation: 'II', startYear: 1993 });
  const first = parseDate('1992', { calendar: p.calendar }); const second = parseDate('5', { calendar: p.calendar, eraId: 'second' });
  assert.equal(second.year, 1997); assert.equal(second.eraId, 'second'); assert.equal(first.year, 1992); assert.ok(!datesReversed(first, second));
  assert.throws(() => parseDate('1993', { calendar: p.calendar, eraId: 'era-1' }), /границы/);
  rememberDateEra(p.calendar, second); assert.equal(c.defaultEraId, 'second'); assert.equal(parseDate('7', { calendar: p.calendar }).year, 1999); assert.equal(first.eraId, 'era-1');
  const mixed = parseDate('1992 [1 эра]..5 [2 эра]', { calendar: p.calendar }); assert.deepEqual(mixed.range.map(x => x.year), [1992, 1997]);
  assert.deepEqual(parseDate(dateInput(mixed, { calendar: p.calendar }), { calendar: p.calendar }), mixed);
  const alts = parseDate('1 | ~3', { calendar: p.calendar }); assert.deepEqual(alts.alternatives.map(x => x.year), [1993, 1995]);
  assert.ok(decode(encode({ ...p, people: [{ id: 'p', names: {}, biography: '', sex: 'unknown', suffixMode: 'auto', lifeStatus: 'unknown', birth: alts }] })).project);
});
test('fantasy exact years feed visible statistics and parent ages without birthday uncertainty', () => {
  const p = fantasy(), a = addPerson(p), b = addPerson(p, a); p.people[0].lifeStatus = 'dead'; p.people[0].birth = { year: 1800 }; p.people[0].death = { year: 1992 }; p.people[1].birth = { year: 1850 }; p.people[1].lifeStatus = 'alive';
  assert.equal(statistics(p).mean, 192); assert.equal(statistics(p, 'alive').mean, 142); assert.equal(parentAgeDensity(p).samples[0].age, 50);
  p.view.houseId = 'missing-house'; assert.equal(statistics(p, 'all').n, 0); delete p.view.houseId;
  const another = addPerson(p, a); p.people[2].birth = parseDate('100', { calendar: p.calendar, calendarId: 'empire', eraId: 'founding' });
  assert.deepEqual(children(p, a), [another, b]);
});
test('quick entry, undo snapshots and recovery keep fantasy settings and date references', () => {
  const p = fantasy(); addPerson(p); p.calendar.activeCalendarId = 'empire';
  p.people[0] = applyQuickEntry(p.people[0], 'Анна', '100 — 200', { calendar: p.calendar }); assert.equal(p.people[0].birth.year, 1721); assert.equal(p.people[0].death.year, 1821);
  const copied = cloneProject(p); p.calendar.calendars[1].eras[0].startYear = 1000; assert.equal(copied.calendar.calendars[1].eras[0].startYear, 1622);
  const restored = restoreSnapshot(snapshot(copied, new Map())); assert.deepEqual(decode(encode(restored)).project, copied);
  assert.deepEqual(copied.people[0].birth, { year: 1721, calendarId: 'empire', eraId: 'founding' });
});
test('invalid calendar boundaries and dangling era references are rejected', () => {
  const p = fantasy(); p.calendar.calendars[0].eras.push({ id: 'b', name: '2 эра', abbreviation: 'II', startYear: 1 }); assert.throws(() => validateCalendars(p.calendar));
  p.calendar.calendars[0].eras.pop(); addPerson(p); p.people[0].birth = { year: 1700, calendarId: 'empire', eraId: 'missing' }; assert.throws(() => encode(p), /эру/);
  const calendar = p.calendar.calendars[1], era = calendar.eras[0]; era.endYear = 1700; assert.throws(() => baseYear(100, calendar, era));
});
test('explicit base scale edits signed and large years outside display eras without fabricating an era', () => {
  const p = fantasy(); p.calendar.calendars[0].eras[0].endYear = 9999;
  p.calendar.calendars.push({ id: 'early', name: 'Ранняя шкала', defaultEraId: 'early-era', eras: [{ id: 'early-era', name: 'Ранняя эра', abbreviation: '', startYear: -100 }] });
  const source = { calendar: p.calendar, calendarId: 'early', eraId: 'early-era' }, base = { calendar: p.calendar, baseScale: true };
  assert.equal(parseDate('1', source).year, -100); assert.equal(dateInput({ year: -1 }, base), '-1');
  assert.deepEqual(parseDate('-99', base), { year: -99 }); assert.deepEqual(parseDate('10001', base), { year: 10001 });
  assert.throws(() => parseDate('-99')); assert.throws(() => parseDate('10001'));
  const mixed = { alternatives: [parseDate('200', source), { year: -99 }, { year: 10001 }] };
  const text = dateInput(mixed, { calendar: p.calendar }); assert.match(text, /-99 \[основная шкала\]/); assert.match(text, /10001 \[основная шкала\]/);
  const parsed = parseDate(text, { calendar: p.calendar }); assert.deepEqual(parsed.alternatives.map(x => x.year), [99, -99, 10001]);
  addPerson(p); p.people[0].birth = parseDate('-99', base); p.people[0].death = parseDate('10001', base); assert.deepEqual(decode(encode(p)).project, p);
});
test('era names with whitespace and extreme supported offsets round trip through date inputs', () => {
  const p = fantasy(), calendar = p.calendar.calendars[0]; calendar.eras[0].endYear = 1992;
  calendar.eras.push({ id: 'second', name: ' 2 эра ', abbreviation: ' II ', startYear: 1993 });
  const d = parseDate('1992..1 [2 эра]', { calendar: p.calendar }); assert.deepEqual(parseDate(dateInput(d, { calendar: p.calendar }), { calendar: p.calendar }), d);
  calendar.eras[0].startYear = -999999999; calendar.eras[0].endYear = 999999999; calendar.eras.pop();
  const context = { calendar: p.calendar, eraId: 'era-1' }, extreme = parseDate('1999999999', context);
  assert.equal(extreme.year, 999999999); assert.deepEqual(parseDate(dateInput(extreme, context), context), extreme);
});
test('duplicate or bracketed era names use stable case-sensitive IDs in mixed date inputs', () => {
  const p = fantasy(), c = p.calendar.calendars[0]; c.eras[0].name = 'Повтор'; c.eras[0].endYear = 1992;
  c.eras.push({ id: 'Second-ERA', name: ' Повтор ', abbreviation: '', startYear: 1993, endYear: 2100 }, { id: 'bracket-id', name: 'Эра ] новая', abbreviation: '', startYear: 2101 });
  validateCalendars(p.calendar);
  const context = { calendar: p.calendar }, d = parseDate('1992..1 [Second-ERA]', context);
  assert.match(dateInput(d, context), /\[Second-ERA\]/); assert.deepEqual(parseDate(dateInput(d, context), context), d);
  const alts = parseDate('1992 | 1 [bracket-id]', context); assert.match(dateInput(alts, context), /\[bracket-id\]/); assert.deepEqual(parseDate(dateInput(alts, context), context), alts);
  assert.throws(() => parseDate('1 [second-era]', context), /однозначное/);
});

test('historical displays follow new-year boundaries and keep partial dates and input precision', () => {
  const calendar = newProject().calendar;
  calendar.historicalDisplay = 'byzantine';
  assert.equal(formatDate({year:2024, month:9, day:13}, false, calendar), '31.08.7532 от С. М.');
  assert.equal(formatDate({year:2024, month:9, day:14}, false, calendar), '01.09.7533 от С. М.');
  assert.equal(formatDate({year:2024}, true, calendar), '7532–7533 от С. М.');
  calendar.historicalDisplay = 'hebrew';
  assert.match(formatDate({year:2024, month:10, day:3}, false, calendar), /^1 .+ 5785/);
  assert.match(formatDate({year:2024, month:10, day:2}, true, calendar), /^5784/);
  assert.match(formatDate({month:10, day:3}, false, calendar), /григ/);
  calendar.historicalDisplay = 'roman';
  assert.equal(formatDate({year:1, month:2, day:3}, false, calendar), '03.02.754 AUC');
  assert.equal(dateInput({year:1, month:2, day:3}, {calendar}), '0001-02-03');
});
