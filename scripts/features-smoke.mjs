import { launchTestApp } from './electron-test.mjs';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
const output = resolve('artifacts'); await mkdir(output, { recursive: true });
const file = resolve(output, `features-${Date.now()}.ygg`), errors = [];
const app = await launchTestApp();
const page = await app.firstWindow(); page.setDefaultTimeout(15000); page.on('pageerror', e => errors.push(e.message));
await app.evaluate(({ dialog }, path) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: path }); }, file);
async function save() {
  await page.locator('#save').click();
  await page.waitForFunction(() => document.querySelector('#save-state').textContent === 'Все изменения сохранены');
  return JSON.parse(await readFile(file, 'utf8'));
}
async function quick(name, dates, sex, life) {
  await page.locator('#canvas').focus(); await page.keyboard.press('F2');
  await page.locator('#quick-name').fill(name); await page.keyboard.press('Shift+Enter');
  assert.equal(await page.locator('#quick-dates').evaluate(el => el === document.activeElement), true);
  await page.locator('#quick-dates').fill(dates); await page.keyboard.press('Shift+Enter');
  assert.equal(await page.locator('#sex').evaluate(el => el === document.activeElement), true);
  await page.locator('#sex').selectOption(sex); await page.locator('#life').selectOption(life); await page.keyboard.press('Escape');
}
async function select(id) {
  await page.locator('#fit').click(); const p = await save(); const n = p.view.nodes[id], c = p.view.camera, box = await page.locator('#canvas').boundingBox();
  await page.mouse.click(box.x + c.x + (n.x + 125) * c.zoom, box.y + c.y + (n.y + 43) * c.zoom);
}
async function capture(name) {
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const data = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].capturePage(undefined, { stayHidden: true, stayAwake: true })).toPNG().toString('base64'));
  await writeFile(resolve(output, name), Buffer.from(data, 'base64'));
}
try {
  await page.waitForSelector('#first-root'); await page.locator('#first-root').click();
  await quick('Иван Пушкин Петрович', '01.01.1900 — 01.01.1970', 'male', 'dead');
  await page.locator('#person-form details').first().locator('summary').click();
  await page.locator('#house-name').fill('Пушкины'); await page.locator('#add-house').click();
  let p = await save(); const root = p.people[0].id, house = p.people[0].houseId;
  assert.ok(house); assert.equal(p.people[0].names.patronymic, 'Петрович');
  await page.locator('#canvas').focus(); for (let i = 0; i < 3; i++) await page.keyboard.press('Tab');
  p = await save(); assert.equal(p.people.length, 4); assert.ok(p.people.slice(1).every(x => x.houseId === house && !Object.keys(x.names).length));
  const child = p.people[1].id, blank = p.people[2].id;
  await page.locator('#canvas').focus(); await page.keyboard.press('ArrowDown');
  await quick('Иван Пушкин Иванович', '1925 — 1990', 'male', 'dead');
  assert.match(await page.locator('#auto-suffix').textContent(), /II/);
  await page.locator('#root').click(); await quick('Мария Волкова Сергеевна', '01.01.1903 — 01.01.1980', 'female', 'dead');
  p = await save(); const mom = p.people.at(-1).id;
  await select(child); await page.locator('#parents-details summary').click(); await page.locator('#change-secondary').click(); await page.locator('#mother').selectOption(mom);
  p = await save(); assert.equal(p.relationships.find(r => r.role === 'secondary').parentId, mom); assert.equal(p.relationships.find(r => r.childId === child && !r.role).parentId, root);
  assert.equal(p.people.find(x => x.id === child).houseId, house);
  console.log('PASS: quick entry, sex, inherited house, automatic II and existing mother');
  await page.locator('#show-stats').click();
  assert.match(await page.locator('#stats-scope').textContent(), /5 чел/);
  assert.match(await page.locator('#stats-coverage').textContent(), /В расчёте 2 из 3/);
  assert.match(await page.locator('#stats-values').textContent(), /73,5/);
  await page.locator('#stats-estimates').check(); assert.match(await page.locator('#stats-coverage').textContent(), /В расчёте 3 из 3/);
  await page.locator('#house-filter').selectOption(house); assert.match(await page.locator('#stats-scope').textContent(), /4 чел/);
  await capture('statistics-dark.png');
  await page.locator('#close-stats').click(); await select(root);
  await page.locator('#filter [data-filter="descendants"]').click(); p = await save(); assert.equal(p.view.focusId, root);
  await page.locator('#show-stats').click(); assert.match(await page.locator('#stats-scope').textContent(), /4 чел/); await page.locator('#close-stats').click();
  await page.locator('#house-filter').selectOption(''); await page.locator('#filter [data-filter="all"]').click();
  await select(blank); await page.keyboard.press('F2'); await page.locator('#quick-name').fill('Некто');
  await page.locator('#quick-dates').fill('29.02.1900'); await page.locator('#quick-apply').click();
  assert.equal(await page.locator('#quick-editor').isVisible(), true); assert.match(await page.locator('#message').textContent(), /даты не существует/);
  await page.locator('#quick-cancel').click(); p = await save(); assert.deepEqual(p.people.find(x => x.id === blank).names, {});
  if (!await page.locator('#change-secondary').isVisible()) await page.locator('#parents-details summary').click(); await page.locator('#change-secondary').click(); await page.locator('#new-mother').click(); assert.equal(await page.locator('#quick-editor').isVisible(), true);
  await page.locator('#quick-cancel').click(); p = await save(); assert.equal(p.people.length, 6); assert.equal(p.people.at(-1).sex, 'unknown');
  assert.equal(p.people.at(-1).houseId, undefined); assert.equal(p.relationships.filter(r => r.role === 'secondary').length, 2);
  await page.locator('#fit').click(); await save(); await capture('iteration2-dark.png');
  console.log('PASS: projection statistics, estimates, invalid quick date, new mother');
  const legacyPath = resolve(output, `migration-v1-${Date.now()}.ygg`), original = await readFile(new URL('../tests/fixtures/v1.json', import.meta.url), 'utf8');
  await writeFile(legacyPath, original);
  await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, legacyPath);
  await page.locator('#open').click(); await page.locator('#open-other').click(); await page.waitForFunction(() => document.querySelector('#save-state').textContent.includes('Обновлён формат'));
  assert.equal(await readFile(legacyPath, 'utf8'), original);
  assert.ok((await readdir(output)).some(name => name.startsWith(legacyPath.split(/[\\/]/).at(-1)) && name.endsWith('.bak')));
  assert.equal(await page.locator('#sex').inputValue(), 'unknown'); assert.equal(await page.locator('#suffix-mode').inputValue(), 'manual');
  assert.deepEqual(errors, []); console.log('PASS: desktop migration v1 backup and old manual suffix');
} catch (error) { console.error(error); await capture('features-failure.png').catch(() => {}); process.exitCode = 1; }
finally { await app.evaluate(({ app }) => app.exit(0)).catch(() => {}); }
