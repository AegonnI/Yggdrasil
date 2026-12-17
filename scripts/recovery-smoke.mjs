import { launchTestApp } from './electron-test.mjs';
import assert from 'node:assert/strict';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

const output = resolve('artifacts', `recovery-${Date.now()}`); await mkdir(output, { recursive: true });
const source = resolve('projects/Family.ygg'), destination = join(output, 'recovered.ygg');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const original = hash(await readFile(source));
const app = await launchTestApp({ profile: join(output, 'profile'), packaged: process.env.YGG_PACKAGED_EXE });
const page = await app.firstWindow(); page.setDefaultTimeout(30000);
const errors = []; page.on('pageerror', e => errors.push(e.message));
let recoveryDirectory;
try {
  recoveryDirectory = await app.evaluate(({ app }) => app.getPath('userData') + '/recovery');
  await app.evaluate(({ dialog }, files) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [files.source] });
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: files.destination });
    dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false });
  }, { source, destination });
  await page.locator('#open').click(); await page.locator('#open-other').click(); await page.waitForFunction(() => document.querySelector('#count').textContent.startsWith('397 '));
  await page.locator('#fit').click();
  // Keep all 60 undo slots populated with the real 79 MB photo archive.
  const started = Date.now();
  for (let i = 0; i < 70; i++) { await page.locator('#given').fill(`Проверка восстановления ${i}`); await page.locator('#birth').focus(); }
  const editsMs = Date.now() - started;
  await page.locator('#undo').click(); assert.equal(await page.locator('#given').inputValue(), 'Проверка восстановления 68');
  await page.locator('#redo').click(); assert.equal(await page.locator('#given').inputValue(), 'Проверка восстановления 69');
  await page.waitForTimeout(600); // Wait for the acknowledged metadata checkpoint before killing only this test renderer.
  const crashed = page.waitForEvent('crash');
  const loaded = app.evaluate(({ BrowserWindow }) => new Promise(resolve => BrowserWindow.getAllWindows()[0].webContents.once('did-finish-load', () => resolve(true))));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.forcefullyCrashRenderer());
  await crashed;
  await loaded;
  const evaluateRecovered = expression => app.evaluate(({ BrowserWindow }, expression) => BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(expression), expression);
  // Playwright marks the original Page permanently crashed; inspect the restarted
  // renderer through Electron rather than hiding a failed Page operation.
  for (let i = 0; i < 100 && !(await evaluateRecovered("document.querySelector('#save-state')?.textContent.includes('Дерево восстановлено')")); i++) await delay(100);
  assert.equal(await evaluateRecovered("document.querySelector('#given').value"), 'Проверка восстановления 69');
  const copies = (await readdir(recoveryDirectory)).filter(f => f.endsWith('.ygg'));
  assert.ok(copies.length);
  const persisted = JSON.parse(await readFile(join(recoveryDirectory, copies.sort().at(-1)), 'utf8'));
  assert.equal(persisted.people[0].names.given, 'Проверка восстановления 69');
  await evaluateRecovered("document.querySelector('#save-as').click()");
  for (let i = 0; i < 100 && (await evaluateRecovered("document.querySelector('#save-state').textContent")) !== 'Все изменения сохранены'; i++) await delay(100);
  assert.equal(await evaluateRecovered("document.querySelector('#save-state').textContent"), 'Все изменения сохранены');
  const saved = JSON.parse(await readFile(destination, 'utf8'));
  const input = JSON.parse(await readFile(source, 'utf8'));
  assert.equal(saved.people.length, input.people.length); assert.deepEqual(saved.media, input.media);
  assert.equal(hash(await readFile(source)), original); assert.deepEqual(errors, []);
  assert.equal((await readdir(recoveryDirectory)).filter(f => copies.includes(f)).length, 0);
  // Exercise the other crash-dialog action: saving must work entirely in main.
  const offline = join(output, 'saved-without-renderer.ygg');
  await evaluateRecovered("document.querySelector('#given').value = 'Сохранено без окна'; document.querySelector('#given').dispatchEvent(new Event('change', { bubbles: true }))");
  await delay(600);
  await app.evaluate(({ dialog }, file) => {
    dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false });
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
  }, offline);
  const reloaded = app.evaluate(({ BrowserWindow }) => new Promise(resolve => BrowserWindow.getAllWindows()[0].webContents.once('did-finish-load', () => resolve(true))));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.forcefullyCrashRenderer());
  await reloaded;
  assert.equal(JSON.parse(await readFile(offline, 'utf8')).people[0].names.given, 'Сохранено без окна');
  assert.equal(hash(await readFile(source)), original);
  const metrics = await app.evaluate(({ app }) => app.getAppMetrics().map(m => ({ type: m.type, memory: m.memory })));
  const result = { people: saved.people.length, media: saved.media.length, edits: 70, editsMs, originalUnchanged: true, forcedRendererCrashRecovered: true, savedWithoutRenderer: true, metrics };
  await writeFile(join(output, 'result.json'), JSON.stringify(result, null, 2));
  console.log('PASS:', JSON.stringify(result));
} finally { await app.evaluate(({ app }) => app.exit(0)).catch(() => {}); }
