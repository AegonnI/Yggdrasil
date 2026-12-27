import { launchTestApp } from './electron-test.mjs';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { newProject, addPerson, assignSecondaryParent, children, visiblePeople } from '../dist/domain.js';
import { autoLayout } from '../dist/layout.js';
import { encode } from '../dist/persistence.js';
const output = resolve('artifacts'); await mkdir(output, { recursive: true });
const file = resolve(output, `layout-${Date.now()}.ygg`), p = newProject();
p.houses.push({ id: 'a', name: 'Соколовы', color: '#e0bf58' }, { id: 'b', name: 'Волковы', color: '#da83c5' });
function person(name, par, house, year) {
  const id = addPerson(p, par), x = p.people.at(-1); x.names.given = name; if (house) x.houseId = house; if (year) x.birth = { year }; return id;
}
const gf1 = person('Алексей', undefined, 'a', 1910), gm1 = person('Анна', undefined, 'a', 1912), gf2 = person('Пётр', undefined, 'b', 1911), gm2 = person('Елена', undefined, 'b', 1913);
const father = person('Иван', gf1, 'a', 1940); assignSecondaryParent(p, father, gm1);
const mom = person('Мария', gf2, 'b', 1945); assignSecondaryParent(p, mom, gm2);
const young = person('Младший', father, 'a', 1980), unknown = person('Без даты', father, 'a'), old = person('Старший', father, 'a', 1970);
assignSecondaryParent(p, young, mom); person('Внук', old, 'a', 2000); person('Внучка', old, 'a', 2005);
const stranger = person('Другая ветвь'); for (let i = 0; i < 6; i++) person('Другой ' + i, stranger);
autoLayout(p, true); await writeFile(file, encode(p)); const genealogy = JSON.stringify(p.relationships);
const errors = []; let app, page;
async function launch() {
  app = await launchTestApp();
  page = await app.firstWindow(); page.setDefaultTimeout(15000); page.on('pageerror', e => errors.push(e.message));
  await page.waitForSelector('#open');
  await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); dialog.showSaveDialog = async () => ({ canceled: false, filePath: path }); }, file);
  await page.locator('#open').click(); await page.locator('#open-other').click(); await page.waitForFunction(() => document.querySelector('#save-state').textContent === 'Проект открыт');
}
async function save() {
  await page.locator('#save').click(); await page.waitForFunction(() => document.querySelector('#save-state').textContent === 'Все изменения сохранены');
  return JSON.parse(await readFile(file, 'utf8'));
}
async function point(id) {
  const tree = await save(), box = await page.locator('#canvas').boundingBox(), n = tree.view.nodes[id], c = tree.view.camera;
  return { x: box.x + c.x + (n.x + 125) * c.zoom, y: box.y + c.y + (n.y + 40) * c.zoom, zoom: c.zoom };
}
async function select(id) { await page.locator('#fit').click(); const a = await point(id); await page.mouse.click(a.x, a.y); }
async function capture(name) {
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const data = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].capturePage(undefined, { stayHidden: true, stayAwake: true })).toPNG().toString('base64'));
  await writeFile(resolve(output, name), Buffer.from(data, 'base64'));
}
try {
  await launch(); await select(young); await page.locator('#filter [data-filter="ancestors"]').click(); let tree = await save();
  assert.equal(visiblePeople(tree).size, 7); assert.equal(tree.view.nodes[young].y, 332);
  assert.equal(tree.view.nodes[father].y, tree.view.nodes[mom].y);
  assert.equal(tree.view.nodes[young].x, (tree.view.nodes[father].x + tree.view.nodes[mom].x) / 2);
  await capture('ancestors-layout.png');
  await select(father);
  assert.equal(await page.locator('#filter [data-filter="ancestors"]').getAttribute('aria-pressed'), 'true');
  assert.equal((await save()).view.focusId, young);
  await page.locator('#filter [data-filter="ancestors"]').click(); tree = await save();
  assert.equal(tree.view.focusId, father); assert.equal(visiblePeople(tree).size, 3);
  await page.locator('#filter [data-filter="all"]').click(); await select(young);
  await page.locator('#filter [data-filter="descendants"]').click(); tree = await save();
  assert.equal(visiblePeople(tree).size, 1); assert.equal(tree.view.nodes[young].x, 0); assert.equal(tree.view.nodes[young].y, 0);
  await page.locator('#filter [data-filter="family"]').click(); tree = await save(); assert.equal(visiblePeople(tree).size, 9);
  await page.locator('#house-filter').selectOption('a'); tree = await save(); assert.equal(visiblePeople(tree).size, 6);
  console.log('PASS: every filter automatically recomputes and fits a compact visible layout');
  await page.locator('#house-filter').selectOption(''); await page.locator('#filter [data-filter="all"]').click(); await select(father);
  await page.locator('#filter [data-filter="descendants"]').click(); tree = await save(); assert.deepEqual(children(tree, father), [old, young, unknown]);
  const from = await point(young), to = await point(unknown);
  await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(to.x + 70 * to.zoom, to.y, { steps: 8 }); await page.mouse.up();
  const afterPan=await save();
  assert.deepEqual(afterPan.view.nodes,tree.view.nodes);
  assert.deepEqual(afterPan.view.childOrder,tree.view.childOrder);
  assert.equal(JSON.stringify(afterPan.relationships),genealogy);
  await page.locator('#filter [data-filter="all"]').click(); await page.locator('#layout-mode').selectOption('ego'); tree = await save(); assert.equal(tree.view.layoutMode, 'ego'); assert.equal(tree.view.egoId, young);
  await capture('ego-layout.png'); const expected = await save(); await app.close(); app = undefined;
  await launch(); tree = await save(); assert.deepEqual(tree, expected);
  assert.equal(await page.locator('#reset-layout').count(), 0); assert.deepEqual(children(tree, father), [old, young, unknown]);
  assert.deepEqual(errors, []); console.log('PASS: fixed sibling order, ego focus and save/restart preserve layout intent');
} catch (e) { console.error(e); if (app) await capture('layout-failure.png').catch(() => {}); process.exitCode = 1; }
finally { if (app) await app.evaluate(({ app }) => app.exit(0)).catch(() => {}); }
