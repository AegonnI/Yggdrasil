import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { launchTestApp } from './electron-test.mjs';
import { newProject, addPerson, assignSecondaryParent, visiblePeople } from '../dist/domain.js';
import { autoLayout, CARD_W, CARD_H } from '../dist/layout.js';
import { encode } from '../dist/persistence.js';
import { edgePaths } from '../dist/edges.js';

const output = resolve('artifacts'); await mkdir(output, { recursive: true });
const app = await launchTestApp({ packaged: process.env.YGG_PACKAGED_EXE }), page = await app.firstWindow(), errors = [];
page.setDefaultTimeout(15000); page.on('pageerror', e => errors.push(e.message)); page.on('dialog', d => d.accept());
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1500, 1050));
let file;
function person(p, name, parent) {
  const id = addPerson(p, parent); p.people.at(-1).names.given = name; p.people.at(-1).lifeStatus = 'alive'; return id;
}
async function open(p) {
  file = resolve(output, `layout-rows-${Date.now()}.ygg`); autoLayout(p); await writeFile(file, encode(p));
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
  }, file);
  await page.locator('#open').click(); await page.locator('#open-other').click(); await page.waitForFunction(() => document.querySelector('#save-state').textContent === 'Проект открыт');
}
async function save() {
  await page.locator('#save').click(); await page.waitForFunction(() => document.querySelector('#save-state').textContent === 'Все изменения сохранены');
  return JSON.parse(await readFile(file, 'utf8'));
}
async function capture(name) {
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const bytes = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].capturePage(undefined, { stayHidden: true, stayAwake: true })).toPNG().toString('base64'));
  await writeFile(resolve(output, name), Buffer.from(bytes, 'base64'));
}
function checkPorts(p) {
  for (const path of edgePaths(p, visiblePeople(p)).filter(e => !e.marriage)) {
    const points = path.points;
    assert.ok(points[1][1] > points[0][1]); assert.ok(points.at(-2)[1] < points.at(-1)[1]);
  }
}
try {
  const p = newProject(), garm = person(p, 'Гарм Четырехрукий'), leylorro = person(p, 'Лейлорро Гармерио', garm);
  const meyrok = person(p, 'Мейрок Гармерио'), rikeyro = person(p, 'Рикейро Гармерио', meyrok), mother = person(p, 'Лира');
  const ken = person(p, 'Кенкайро Гармерио', rikeyro), jey = person(p, 'Джейдиз Гармерио', rikeyro); assignSecondaryParent(p, ken, mother);
  const deyro = person(p, 'Дейрио Гармерио', jey); person(p, 'Лира Гармерио', jey); person(p, 'Кайо Гармерио', jey); person(p, 'Гебрио Гармерио', deyro);
  await open(p); await page.locator('#fit').click(); const initial = await save(), box = await page.locator('#canvas').boundingBox(), c = initial.view.camera, n = initial.view.nodes[meyrok];
  await page.mouse.click(box.x + c.x + (n.x + CARD_W / 2) * c.zoom, box.y + c.y + (n.y + CARD_H / 2) * c.zoom);
  await page.locator('#parents-details summary').click(); await page.locator('#edit-descent').click();
  await page.locator('#descent-direction').selectOption('ancestor'); await page.getByLabel('Другой человек', { exact: true }).selectOption(leylorro);
  await page.getByRole('button', { name: 'Добавить связь «потомок»', exact: true }).click(); await page.locator('#dialog-close').click();
  await page.locator('#fit').click(); let data = await save(); checkPorts(data);
  assert.deepEqual(data.relationships, p.relationships); assert.equal(data.people.length, p.people.length);
  assert.equal(data.descentLinks[0].ancestorId, leylorro); assert.equal(data.descentLinks[0].descendantId, meyrok);
  for (const [i, id] of [garm, leylorro, meyrok, rikeyro].entries()) { assert.equal(data.view.nodes[id].y, i * 166); assert.equal(data.view.nodes[id].x, data.view.nodes[garm].x); }
  await capture('layout-descent-073.png');
  await page.locator('#open').click(); await page.locator('#open-other').click(); await page.waitForFunction(() => document.querySelector('#save-state').textContent === 'Проект открыт');
  assert.deepEqual((await save()).view.nodes, data.view.nodes);

  // Create the exact same direction from the other endpoint as well. Both
  // dropdown choices must give the same spine, not just the same domain labels.
  await page.locator('#fit').click(); const otherSide = await save(), otherBox = await page.locator('#canvas').boundingBox(), otherCamera = otherSide.view.camera, ancestorNode = otherSide.view.nodes[leylorro];
  await page.mouse.click(otherBox.x + otherCamera.x + (ancestorNode.x + CARD_W / 2) * otherCamera.zoom, otherBox.y + otherCamera.y + (ancestorNode.y + CARD_H / 2) * otherCamera.zoom);
  if (!(await page.locator('#parents-details').evaluate(el => el.open))) await page.locator('#parents-details summary').click();
  await page.locator('#edit-descent').click(); await page.getByRole('button', { name: 'Удалить связь', exact: true }).click();
  await page.locator('#descent-direction').selectOption('descendant'); await page.getByLabel('Другой человек', { exact: true }).selectOption(meyrok);
  assert.match(await page.locator('#descent-preview').textContent(), /Сверху: Лейлорро.*предок.*снизу: Мейрок.*потомок/);
  await page.getByRole('button', { name: 'Добавить связь «потомок»', exact: true }).click(); await page.locator('#dialog-close').click();
  const fromAncestor = await save(); assert.equal(fromAncestor.descentLinks[0].ancestorId, leylorro); assert.equal(fromAncestor.descentLinks[0].descendantId, meyrok);
  assert.deepEqual(fromAncestor.view.nodes, data.view.nodes);

  const q = newProject(), a = person(q, 'Ветвь A'), a1 = person(q, 'A1', a), a2 = person(q, 'A2', a1), aSide = person(q, 'A3', a);
  const b = person(q, 'Ветвь B'), b1 = person(q, 'B1', b), b2 = person(q, 'B2', b1), bSide = person(q, 'B3', b);
  assignSecondaryParent(q, aSide, b2); assignSecondaryParent(q, bSide, a2);
  const m0 = person(q, 'Предок Бейлы'), m1 = person(q, 'Следующая ветвь', m0), m2 = person(q, 'Родитель Бейлы', m1), beyla = person(q, 'Бейла', m2);
  const vayron = person(q, 'Вайрон Калсион'), beyron = person(q, 'Бейрон Калсион', vayron), veylis = person(q, 'Вейлис Калсион', vayron);
  const beylis = person(q, 'Бейлис Калсион', beyron), valerius = person(q, 'Валериус Калсион', veylis); assignSecondaryParent(q, beylis, beyla);
  await open(q); await page.locator('#fit').click(); data = await save(); checkPorts(data);
  assert.equal(data.view.nodes[beyron].y, data.view.nodes[veylis].y); assert.equal(data.view.nodes[beylis].y, data.view.nodes[valerius].y);
  assert.equal(data.view.nodes[beylis].y - data.view.nodes[beyron].y, 166); assert.ok(data.view.nodes[beyla].y + CARD_H < data.view.nodes[beylis].y);
  assert.deepEqual(data.relationships, q.relationships); await capture('layout-siblings-073.png');
  await page.locator('#fit').click(); assert.deepEqual((await save()).view.nodes, data.view.nodes);
  assert.deepEqual(errors, []);
  console.log('PASS: both UI endpoint choices create the same ancestor-to-descendant spine, save/reopen, intact sibling trees despite conflicting branches and top-entry ports');
} catch (e) { console.error(e); await capture('layout-rows-failure.png').catch(() => {}); process.exitCode = 1; }
finally { await app.evaluate(({ app }) => app.exit(0)).catch(() => {}); }
