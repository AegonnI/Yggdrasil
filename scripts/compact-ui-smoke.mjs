import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { launchTestApp } from './electron-test.mjs';
import { newProject, addPerson } from '../dist/domain.js';
import { autoLayout } from '../dist/layout.js';
import { encode } from '../dist/persistence.js';

const output = resolve('artifacts'); await mkdir(output, { recursive: true });
const file = resolve(output, `compact-ui-${Date.now()}.ygg`), p = newProject(), root = addPerson(p);
for (let i = 0; i < 14; i++) addPerson(p, root);
p.people.forEach((x, i) => { x.names.given = `Имя ${i + 1}`; x.lifeStatus = 'dead'; x.birth = { year: 1900 + i, month: 1, day: 1 }; x.death = { year: 1940 + 2 * i, month: 1, day: 1 }; });
p.people[0].biography = ' А ';
p.people[1].biography = 'Семья 🌳';
p.people[2].biography = '  ';
autoLayout(p); await writeFile(file, encode(p));
const app = await launchTestApp({ packaged: process.env.YGG_PACKAGED_EXE }), page = await app.firstWindow(), errors = []; page.setDefaultTimeout(15000);
page.on('pageerror', e => errors.push(e.message)); page.on('dialog', d => d.accept());
await app.evaluate(({ dialog, ipcMain }, file) => {
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
  globalThis.cameraDirtyEvents = []; ipcMain.on('project:dirty', (_e, value) => globalThis.cameraDirtyEvents.push(value));
}, file);
async function save() { await page.locator('#save').click(); await page.waitForFunction(() => document.querySelector('#save-state').textContent === 'Все изменения сохранены'); return JSON.parse(await readFile(file, 'utf8')); }
async function capture(name) { await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))); const bytes = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].capturePage(undefined, { stayHidden: true, stayAwake: true })).toPNG().toString('base64')); await writeFile(resolve(output, name), Buffer.from(bytes, 'base64')); }
async function pan() { const b = await page.locator('#canvas').boundingBox(); await page.mouse.move(b.x + 70, b.y + b.height - 80); await page.mouse.down({ button: 'middle' }); await page.mouse.move(b.x + 160, b.y + b.height - 65, { steps: 5 }); await page.mouse.up({ button: 'middle' }); }
async function photoButtons() {
  await page.locator('#person-gallery').scrollIntoViewIfNeeded();
  const a = await page.locator('#person-gallery').boundingBox(), b = await page.locator('#edit-biography').boundingBox(), c = await page.locator('#delete-person').boundingBox();
  assert.equal(a.width, b.width); assert.equal(a.x, b.x); assert.ok(b.y - a.y - a.height >= 11.9); assert.equal(c.y-b.y-b.height,b.y-a.y-a.height); assert.equal(c.width,a.width);
}
try {
  await page.locator('#open').click(); await page.locator('#open-other').click(); await page.waitForFunction(() => document.querySelector('#save-state').textContent === 'Проект открыт');
  const help = page.locator('#keyboard-help'), helpButton = page.locator('#keyboard-help-button');
  assert.equal(await help.isVisible(), false); await helpButton.hover(); assert.equal(await help.isVisible(), true); assert.match(await help.textContent(), /Shift\+Tab/);
  await helpButton.focus(); await page.keyboard.press('Escape'); assert.equal(await help.isVisible(), false); await page.keyboard.press('Enter'); assert.equal(await help.isVisible(), true);
  await page.keyboard.press('Escape'); await page.locator('#canvas').focus();
  await photoButtons(); await page.locator('#parents-details summary').click();
  assert.equal((await page.locator('#change-secondary').boundingBox()).width, (await page.locator('#change-primary').boundingBox()).width);

  await page.locator('#show-stats').click();
  await page.locator('#open-biographies').click();
  const biographies = page.locator('#stats-biographies button');
  assert.equal(await biographies.count(), 2);
  assert.match(await biographies.nth(0).textContent(), /Имя 2.*7 зн\./);
  assert.match(await biographies.nth(1).textContent(), /Имя 1.*1 зн\./);
  await biographies.nth(1).click();
  assert.equal((await page.locator('.markdown-preview').textContent()).trim(), 'А');
  await page.locator('#dialog-close').click(); await page.locator('#show-stats').click();
  const ageCount = await page.locator('#stats-histogram .bar-row').count(), nameCount = await page.locator('#stats-names .bar-row').count();
  assert.equal(ageCount, 15); assert.equal(nameCount, 16);
  await page.locator('#stats-age-details summary').click(); await page.locator('#stats-names-details summary').click();
  assert.equal(await page.locator('#stats-values').isVisible(), false); assert.equal(await page.locator('#stats-histogram').isVisible(), false); assert.equal(await page.locator('#stats-names').isVisible(), false);
  assert.equal(await page.locator('#event-density').isVisible(), false);
  await page.locator('#stats-age-details summary').focus(); await page.keyboard.press('Enter'); assert.equal(await page.locator('#open-histogram').isVisible(), true);
  await page.locator('#open-histogram').click();
  assert.equal(await page.locator('#dialog-body #stats-histogram').isVisible(), true);
  await page.locator('#dialog-close').click(); await page.locator('#stats-age-details summary').focus();
  await page.keyboard.press('Enter'); assert.equal(await page.locator('#stats-histogram').isVisible(), false);
  await page.locator('#close-stats').click(); await page.locator('#show-stats').click();
  assert.equal(await page.locator('#stats-age-details').getAttribute('open'), null); assert.equal(await page.locator('#stats-names-details').getAttribute('open'), null);
  assert.equal(await page.locator('#stats-histogram .bar-row').count(), ageCount); assert.equal(await page.locator('#stats-names .bar-row').count(), nameCount);
  await capture('compact-statistics.png'); await page.locator('#close-stats').click();
  assert.equal(await page.locator('#save-state').textContent(), 'Проект открыт');

  const original = await readFile(file, 'utf8'); await app.evaluate(() => { globalThis.cameraDirtyEvents = []; });
  await page.locator('#fit').click(); await page.locator('#zoom-in').click(); await page.locator('#zoom-out').click(); await pan();
  const box = await page.locator('#canvas').boundingBox(); await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.wheel(0, -40);
  await page.keyboard.down('Control'); await page.mouse.wheel(0, 80); await page.keyboard.up('Control');
  await page.locator('#canvas').focus(); await page.keyboard.press('Home');
  assert.equal(await page.locator('#save-state').textContent(), 'Проект открыт'); assert.equal(await readFile(file, 'utf8'), original);
  assert.ok((await app.evaluate(() => globalThis.cameraDirtyEvents)).every(v => !v));
  let saved = await save(); assert.notDeepEqual(saved.view.camera, p.view.camera); assert.deepEqual(saved.people, p.people);

  await page.locator('#given').fill('Изменённое имя'); await page.locator('#given').blur(); assert.match(await page.locator('#save-state').textContent(), /несохранённые/);
  await pan(); await page.locator('#zoom-in').click(); assert.match(await page.locator('#save-state').textContent(), /несохранённые/); await save();
  await page.locator('#fit').click(); saved = await save();
  const c = saved.view.camera, n = saved.view.nodes[root], canvas = await page.locator('#canvas').boundingBox(), x = canvas.x + c.x + (n.x + 125) * c.zoom, y = canvas.y + c.y + (n.y + 36) * c.zoom;
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 25, y + 30, { steps: 4 }); await page.mouse.up();
  assert.equal(await page.locator('#save-state').textContent(),'Все изменения сохранены'); saved = await save(); assert.deepEqual(saved.view.nodes[root],n);

  await page.locator('#preferences').click(); await page.locator('input[name=interface-layout][value=horizontal] + span').click(); await page.locator('#preferences').click(); await save(); await photoButtons();
  assert.equal((await page.locator('#change-secondary').boundingBox()).width, (await page.locator('#change-primary').boundingBox()).width);
  await helpButton.hover(); assert.equal(await help.isVisible(), true);
  const popup = await help.boundingBox(), viewport = page.viewportSize() ?? await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  assert.ok(popup.x >= 0 && popup.y >= 0 && popup.x + popup.width <= viewport.width && popup.y + popup.height <= viewport.height);
  await capture('compact-help-horizontal.png'); await helpButton.focus(); await page.keyboard.press('Escape'); await page.locator('#canvas').focus();
  await page.locator('#preferences').click(); await page.locator('input[name=interface-layout][value=vertical] + span').click(); await page.locator('#preferences').click(); await save(); await photoButtons(); await capture('compact-person-buttons.png');
  await pan(); assert.equal(await page.locator('#save-state').textContent(), 'Все изменения сохранены');
  assert.deepEqual(errors, []);
  // Native close is cancelled by this stub if an unwanted unsaved prompt occurs.
  const closed = page.waitForEvent('close', { timeout: 5000 });
  await app.evaluate(({ dialog, BrowserWindow }) => { dialog.showMessageBoxSync = () => 1; BrowserWindow.getAllWindows()[0].close(); }); await closed;
  console.log('PASS: compact hover/focus help in both layouts, equally spaced/full-width buttons, independent statistics folding with keyboard access, camera navigation stays clean, edits stay dirty, explicit save keeps camera, native close without unsaved prompt');
} catch (e) { console.error(e); await capture('compact-ui-failure.png').catch(() => {}); process.exitCode = 1; }
finally { await app.evaluate(({ app }) => app.exit(0)).catch(() => {}); }
