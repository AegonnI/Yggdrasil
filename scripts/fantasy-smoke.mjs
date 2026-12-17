import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { launchTestApp } from './electron-test.mjs';
import { newProject, addPerson } from '../dist/domain.js';
import { autoLayout } from '../dist/layout.js';
import { encode } from '../dist/persistence.js';

const output = resolve('artifacts'); await mkdir(output, { recursive: true });
const file = resolve(output, `fantasy-${Date.now()}.ygg`), p = newProject();
addPerson(p); addPerson(p);
p.people[0].names.given = 'Основатель'; p.people[0].lifeStatus = 'dead'; p.people[0].birth = { year: 1900 }; p.people[0].death = { year: 1992 };
p.people[1].names.given = 'Живущий'; p.people[1].lifeStatus = 'alive'; p.people[1].birth = { year: 1800 };
autoLayout(p); await writeFile(file, encode(p));
const errors = [], app = await launchTestApp(), page = await app.firstWindow(); page.setDefaultTimeout(15000);
page.on('pageerror', e => errors.push(e.message)); page.on('dialog', d => d.accept());
await app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); dialog.showSaveDialog = async () => ({ canceled: false, filePath: file }); }, file);
async function save() {
  await page.locator('#save').click(); await page.waitForFunction(() => document.querySelector('#save-state').textContent === 'Все изменения сохранены');
  return JSON.parse(await readFile(file, 'utf8'));
}
async function settings() { await page.locator('#calendar-settings').click(); }
async function capture(name) {
  const base64 = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].capturePage(undefined, { stayHidden: true, stayAwake: true })).toPNG().toString('base64'));
  await writeFile(resolve(output, name), Buffer.from(base64, 'base64'));
}
try {
  await page.locator('#open').click(); await page.locator('#open-other').click(); await page.waitForFunction(() => document.querySelector('#count').textContent.startsWith('2 '));
  await page.locator('.view-settings summary').click(); await settings();
  await page.locator('#fantasy-enabled').check(); await page.locator('#fantasy-current-year').fill('1992');
  const main = page.locator('.year-calendar[data-calendar-id="main"]');
  await main.locator('[data-era-field="abbreviation"]').first().fill('О.П.');
  await main.locator('[data-calendar-action="add-era"]').click();
  const secondEra = main.locator('.calendar-era').nth(1), secondEraId = await secondEra.getAttribute('data-era-id');
  await secondEra.locator('[data-era-field="start"]').fill('1993'); await secondEra.locator('[data-era-field="abbreviation"]').fill('II');
  await page.locator('#calendar-add').click(); const empire = page.locator('.year-calendar').nth(1), empireId = await empire.getAttribute('data-calendar-id');
  await empire.locator('[data-calendar-field="name"]').fill('От основания Ринской империи');
  await empire.locator('[data-era-field="name"]').fill('От основания'); await empire.locator('[data-era-field="abbreviation"]').fill('Р.И.'); await empire.locator('[data-era-field="start"]').fill('1622');
  await page.locator('#fantasy-active-calendar').selectOption(empireId); await capture('fantasy-settings.png'); await page.locator('#calendar-apply').click();
  assert.equal(await page.locator('#birth').inputValue(), '279'); assert.equal(await page.locator('#death').inputValue(), '371');
  assert.match(await page.locator('#calendar-summary').textContent(), /371 Р.И./);
  await page.locator('#show-stats').click(); assert.match(await page.locator('#stats-histogram').textContent(), /92/);
  await page.locator('#stats-age-group').selectOption('alive'); assert.match(await page.locator('#stats-histogram').textContent(), /192/); await page.locator('#close-stats').click();
  const base = await save(); assert.deepEqual(base.people[0].birth, { year: 1900 }); assert.deepEqual(base.people[0].death, { year: 1992 });
  await settings(); await page.locator('#fantasy-active-calendar').selectOption('main'); await page.locator('#fantasy-show-abbreviations').uncheck(); await page.locator('#calendar-apply').click();
  assert.equal(await page.locator('#birth').inputValue(), '1900');
  await page.locator('#undo').click(); assert.equal(await page.locator('#birth').inputValue(), '279'); await page.locator('#redo').click(); assert.equal(await page.locator('#birth').inputValue(), '1900');
  await page.locator('#root').click(); await page.locator('#given').fill('Вторая эра'); await page.locator('#given').blur();
  await page.locator('#birth-era').selectOption(secondEraId); await page.locator('#birth').fill('5'); await page.locator('#birth').blur();
  assert.equal(await page.locator('#death-era').inputValue(), secondEraId);
  await page.locator('#death').fill('10'); await page.locator('#death').blur(); await page.locator('#life').selectOption('dead');
  let saved = await save(); assert.equal(saved.people[2].birth.year, 1997); assert.equal(saved.people[2].death.year, 2002); assert.equal(saved.people[2].birth.eraId, secondEraId); assert.equal(saved.calendar.calendars[0].defaultEraId, secondEraId);
  await page.locator('#root').click(); assert.equal(await page.locator('#birth-era').inputValue(), secondEraId);
  await page.locator('#canvas').focus(); await page.keyboard.press('F2'); assert.equal(await page.locator('#quick-era').inputValue(), secondEraId);
  await page.locator('#quick-name').fill('Быстрый'); await page.locator('#quick-dates').fill('7 — 12'); await page.locator('#quick-apply').click(); await page.locator('#life').selectOption('dead');
  saved = await save(); assert.equal(saved.people[3].birth.year, 1999); assert.equal(saved.people[3].death.year, 2004);
  await page.locator('#show-stats').click(); await page.locator('#stats-age-group').selectOption('dead'); assert.match(await page.locator('#stats-histogram').textContent(), /5.*2/); await page.locator('#close-stats').click(); await capture('fantasy-tree.png');
  await page.locator('#open').click(); await page.locator('#open-other').click(); await page.waitForFunction(() => document.querySelector('#save-state').textContent === 'Проект открыт');
  const reopened = await save(); assert.deepEqual(reopened.calendar, saved.calendar); assert.deepEqual(reopened.people, saved.people);
  await page.locator('#root').click(); assert.equal(await page.locator('#birth-era').inputValue(), secondEraId);
  await page.locator('#canvas').focus(); await page.keyboard.press('F2'); await page.locator('#quick-era').selectOption('era-1');
  await page.locator('#quick-name').fill('Имя Без Даты'); await page.locator('#quick-apply').click();
  const nameOnly = await save(); assert.equal(nameOnly.people[4].birth, undefined); assert.equal(nameOnly.people[4].death, undefined); assert.equal(nameOnly.calendar.calendars[0].defaultEraId, 'era-1');
  await page.locator('#root').click(); assert.equal(await page.locator('#birth-era').inputValue(), 'era-1');
  await settings(); await page.locator('.year-calendar[data-calendar-id="main"] .calendar-era').nth(1).locator('[data-era-field="end"]').fill('2100');
  await page.locator('#calendar-add').click(); const early = page.locator('.year-calendar').nth(2), earlyId = await early.getAttribute('data-calendar-id');
  await early.locator('[data-calendar-field="name"]').fill('Ранняя шкала'); await early.locator('[data-era-field="start"]').fill('-100');
  await page.locator('#fantasy-active-calendar').selectOption(earlyId); await page.locator('#calendar-apply').click();
  await page.locator('#given').fill('Ранний'); await page.locator('#given').blur(); await page.locator('#birth').fill('1'); await page.locator('#birth').blur();
  await page.locator('#death').fill('10102'); await page.locator('#death').blur(); saved = await save(); assert.equal(saved.people[5].birth.year, -100); assert.equal(saved.people[5].death.year, 10001);
  await settings(); await page.locator('#fantasy-active-calendar').selectOption('main'); await page.locator('#calendar-apply').click();
  assert.equal(await page.locator('#birth-era').inputValue(), 'base'); assert.equal(await page.locator('#death-era').inputValue(), 'base');
  await page.locator('#birth').fill('-99'); await page.locator('#birth').blur(); await page.locator('#death').fill('10002'); await page.locator('#death').blur();
  saved = await save(); assert.deepEqual(saved.people[5].birth, { year: -99 }); assert.deepEqual(saved.people[5].death, { year: 10002 });
  assert.deepEqual(errors, []); console.log('PASS: fantasy UI, calendars/eras/current year, shifted display, exact ages and statistics, last era defaults, quick entry, undo/redo, save/reopen');
} catch (e) { console.error(e); await capture('fantasy-failure.png').catch(() => {}); process.exitCode = 1; }
finally { await app.evaluate(({ app }) => app.exit(0)).catch(() => {}); }
