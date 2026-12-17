import { launchTestApp } from './electron-test.mjs';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { newProject, addPerson } from '../dist/domain.js';
import { autoLayout } from '../dist/layout.js';
import { encode } from '../dist/persistence.js';

const output = resolve('artifacts'); await mkdir(output, { recursive: true });
const savePath = resolve(output, `smoke-${Date.now()}.ygg`);
const errors = [];
async function launch() {
  const packaged = process.env.YGG_PACKAGED_EXE;
  const app = await launchTestApp({ packaged });
  if (packaged) {
    const paths = await app.evaluate(({ app }) => ({ packaged: app.isPackaged, data: app.getPath('userData'), testProfile: process.env.YGG_TEST_PROFILE }));
    assert.equal(paths.packaged, true);
    assert.equal(paths.data, paths.testProfile);
  }
  const page = await app.firstWindow();
  page.setDefaultTimeout(15_000);
  page.on('pageerror', e => errors.push(e.message));
  await page.waitForSelector('#first-root');
  await app.evaluate(({ dialog }, file) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
  }, savePath);
  return { app, page };
}
async function save(page) {
  await page.locator('#save').click();
  await page.waitForFunction(() => document.querySelector('#save-state').textContent === 'Все изменения сохранены');
  return JSON.parse(await readFile(savePath, 'utf8'));
}
async function capture(app, name) {
  await (await app.firstWindow()).evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const data = await app.evaluate(async ({ BrowserWindow }) => {
    const image = await BrowserWindow.getAllWindows()[0].capturePage(undefined, { stayHidden: true, stayAwake: true });
    return image.toPNG().toString('base64');
  });
  await writeFile(resolve(output, name), Buffer.from(data, 'base64'));
}
let running;
try {
  running = await launch(); let { page, app } = running;
  console.log('Launched Electron');
  await page.locator('#preferences').click(); await page.locator('#quick-mode').uncheck(); await page.locator('#preferences').click();
  await capture(app, 'empty.png');
  await page.locator('#first-root').click();
  await page.keyboard.press('F2'); await page.locator('#given').fill('Анна'); await page.locator('#given').press('Tab');
  await page.locator('#birth').fill('1950'); await page.locator('#birth').press('Tab');
  await page.locator('#life').selectOption('alive'); await page.keyboard.press('Escape');
  for (let i = 0; i < 3; i++) await page.keyboard.press('Tab');
  let saved = await save(page);
  assert.equal(saved.people.length, 4); assert.equal(saved.relationships.length, 3);
  assert.ok(saved.people.slice(1).every(p => !Object.keys(p.names).length && p.biography === ''));
  console.log('Created three blank children');
  await page.locator('#canvas').focus(); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Shift+Tab');
  saved = await save(page); assert.equal(saved.people.length, 5);
  const [root, first, second, third, grandchild] = saved.people;
  assert.equal(saved.relationships.at(-1).parentId, first.id);
  await page.locator('#canvas').focus(); await page.keyboard.press('F3'); await page.keyboard.press('F2');
  await page.locator('#given').fill('Михаил'); await page.locator('#given').press('Tab'); await page.keyboard.press('Escape');
  saved = await save(page); assert.equal(saved.people.find(p => p.id === second.id).names.given, 'Михаил');
  console.log('Depth-first navigation and F3 verified');
  // Invalid date must block both saving and switching to another person.
  await page.keyboard.press('F2'); await page.locator('#birth').fill('2023-02-29'); await page.locator('#birth').press('Tab');
  await page.locator('#save').click(); assert.equal(await page.locator('#birth').getAttribute('aria-invalid'), 'true');
  assert.equal(JSON.parse(await readFile(savePath, 'utf8')).people.find(p => p.id === second.id).birth, undefined);
  await page.locator('#birth').focus(); await page.keyboard.press('Escape');
  await page.locator('#fit').click(); saved = await save(page);
  const box = await page.locator('#canvas').boundingBox(), pos = saved.view.nodes[second.id], camera = saved.view.camera;
  const sx = box.x + camera.x + (pos.x + 50) * camera.zoom, sy = box.y + camera.y + (pos.y + 40) * camera.zoom;
  await page.mouse.move(sx, sy); await page.mouse.down(); await page.mouse.move(sx + 35, sy + 45, { steps: 5 }); await page.mouse.up();
  saved = await save(page); assert.deepEqual(saved.view.nodes[second.id],pos);
  assert.equal(await page.locator('#layout,#lock-cards,#showAge').count(),0);
  assert.notDeepEqual(saved.view.camera,camera);
  console.log('Fixed cards and camera pan verified');
  const beforeZoom = saved.view.camera.zoom;
  await page.locator('#zoom-in').click();
  // Save the camera after the 180 ms animated zoom has completed.
  await page.evaluate(() => new Promise(resolve => setTimeout(() => requestAnimationFrame(resolve), 200)));
  saved = await save(page); assert.ok(saved.view.camera.zoom > beforeZoom);
  // Pan an empty area, preserving the graph.
  const oldX = saved.view.camera.x;
  await page.mouse.move(box.x + 40, box.y + box.height - 100); await page.mouse.down({ button: 'middle' });
  await page.mouse.move(box.x + 95, box.y + box.height - 85, { steps: 4 }); await page.mouse.up({ button: 'middle' });
  saved = await save(page); assert.equal(Math.round(saved.view.camera.x - oldX), 55);
  console.log('Pan and zoom verified');
  const expected = saved;
  await capture(app, 'tree.png');
  await app.close(); running = await launch(); ({ page, app } = running);
  await page.locator('#open').click(); await page.locator('#open-other').click(); await page.waitForFunction(() => document.querySelector('#save-state').textContent === 'Проект открыт');
  const reopened = await save(page); assert.deepEqual(reopened, expected);
  console.log('Restart and reopen exact equality verified');
  assert.equal(await page.locator('#count').textContent(), '5 чел. · 5 на холсте');
  // Verify restricted renderer and preload bridge are actually active.
  assert.equal(await page.evaluate(() => typeof window.require), 'undefined');
  assert.equal(await page.evaluate(() => typeof window.desktop.save), 'function');
  // Meaningful screenshot using a separate fixture, preserving smoke project evidence.
  const demo = newProject();
  const a = addPerson(demo), b = addPerson(demo, a), c = addPerson(demo, a), d = addPerson(demo, a);
  addPerson(demo, b); addPerson(demo, b); addPerson(demo, c);
  demo.people[0].names = { given: 'Анна', family: 'Соколова' }; demo.people[0].birth = { year: 1938 }; demo.people[0].lifeStatus = 'alive';
  demo.people[1].names = { given: 'Александр', family: 'Соколов' }; demo.people[1].birth = { year: 1961, month: 4, day: 12 }; demo.people[1].lifeStatus = 'alive';
  demo.people[2].names = { given: 'Елена', family: 'Соколова' }; demo.people[2].birth = { year: 1964 }; demo.people[2].lifeStatus = 'alive';
  demo.people[3].names = { given: 'Михаил', family: 'Соколов' }; demo.people[3].birth = { year: 1968 }; demo.people[3].death = { year: 2020 }; demo.people[3].lifeStatus = 'dead';
  demo.people[4].names = { given: 'София' }; demo.people[4].birth = { year: 1990 }; demo.people[4].lifeStatus = 'alive';
  autoLayout(demo); const demoPath = resolve(output, 'demo.ygg'); await writeFile(demoPath, encode(demo));
  await app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, demoPath);
  await page.locator('#open').click(); await page.locator('#open-other').click(); await page.waitForFunction(() => document.querySelector('#count').textContent.startsWith('7 '));
  await page.locator('#fit').click(); await page.waitForTimeout(100); await capture(app, 'demo.png');
  assert.deepEqual(errors, []);
  // Close smoke without interactive unsaved prompt.
  await app.evaluate(({ ipcMain }) => { ipcMain.emit('project:dirty', {}, false); });
  await app.close(); running = undefined;
  console.log('PASS: Electron blank-node workflow, F3, date validation, fixed cards, layout, pan/zoom, save and restart/reopen equality.');
  console.log(`Evidence: ${output}`);
} catch (error) {
  console.error(error);
  if (running) await capture(running.app, 'failure.png').catch(() => {});
  process.exitCode = 1;
} finally { if (running) { await running.app.evaluate(({ app }) => app.exit(0)).catch(() => {}); } }
