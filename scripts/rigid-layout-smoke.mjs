import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { launchTestApp } from './electron-test.mjs';
import { newProject, addPerson, assignSecondaryParent, visiblePeople } from '../dist/domain.js';
import { autoLayout, calculateLayout, CARD_W, CARD_H } from '../dist/layout.js';
import { encode, decode } from '../dist/persistence.js';
import { edgePaths } from '../dist/edges.js';

const output = resolve('artifacts'); await mkdir(output, { recursive: true });
const app = await launchTestApp({ packaged: process.env.YGG_PACKAGED_EXE }), page = await app.firstWindow(), errors = [];
page.setDefaultTimeout(15000); page.on('pageerror', e => errors.push(e.message)); page.on('dialog', d => d.accept());
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1500, 1050));
let file;
async function open(p) {
  file = resolve(output, `rigid-layout-${Date.now()}.ygg`); await writeFile(file, encode(p));
  await app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); dialog.showSaveDialog = async () => ({ canceled: false, filePath: file }); }, file);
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
async function select(id) {
  const p = await save(), n = p.view.nodes[id], c = p.view.camera, box = await page.locator('#canvas').boundingBox();
  await page.mouse.click(box.x + c.x + (n.x + CARD_W / 2) * c.zoom, box.y + c.y + (n.y + CARD_H / 2) * c.zoom);
}
function validate(p) {
  const all = Object.values(p.view.nodes);
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
    const a = all[i], b = all[j]; assert.ok(a.x + CARD_W <= b.x || b.x + CARD_W <= a.x || a.y + CARD_H <= b.y || b.y + CARD_H <= a.y);
  }
  for (const edge of edgePaths(p, visiblePeople(p)).filter(e => !e.marriage)) { assert.ok(edge.points[1][1] > edge.points[0][1]); assert.ok(edge.points.at(-2)[1] < edge.points.at(-1)[1]); }
}
function relative(nodes, ids) { const origin = nodes[ids[0]]; return ids.map(id => ({ id, x: nodes[id].x - origin.x, y: nodes[id].y - origin.y })); }
try {
  const p = newProject();
  function branch(house, depth) {
    p.houses.push({ id: house, name: house, color: '#ffff00' }); const root = addPerson(p), ids = [root]; p.people.at(-1).houseId = house;
    for (let i = 1; i < depth; i++) ids.push(addPerson(p, ids.at(-1)));
    return ids;
  }
  const a = branch('Дом A', 3), aSide = addPerson(p, a[0]), b = branch('Дом B', 3), bSide = addPerson(p, b[0]); a.push(aSide); b.push(bSide);
  const baris = branch('Барис', 7), father = baris.at(-1), kids = Array.from({ length: 5 }, () => addPerson(p, father)); baris.push(...kids);
  p.people.forEach((x, i) => { x.names.given = `Персонаж ${i + 1}`; x.lifeStatus = 'alive'; });
  p.people.find(x => x.id === father).names.given = 'Берион VI Барис';
  for (const [i, id] of kids.entries()) p.people.find(x => x.id === id).names.given = ['Берион VII Барис', 'Версио II Барис', 'Берианна II Барис', 'Танити Барис', 'Тритио III Барис'][i];
  const local = calculateLayout(p), expected = [a, b, baris].map(ids => relative(local, ids));
  assignSecondaryParent(p, aSide, b[2]); assignSecondaryParent(p, bSide, a[2]); for (const id of kids) assignSecondaryParent(p, id, bSide);
  p.marriages.push({ id: 'm', partnerIds: [father, bSide] }); autoLayout(p, true); await open(p);
  await page.locator('#fit').click(); let data = await save(); validate(data);
  for (const [i, ids] of [a, b, baris].entries()) assert.deepEqual(relative(data.view.nodes, ids), expected[i]);
  for (const id of kids) assert.equal(data.view.nodes[id].y - data.view.nodes[father].y, 166);
  await capture('rigid-baris-074.png'); await page.locator('#fit').click(); assert.deepEqual((await save()).view.nodes, data.view.nodes);

  if (process.env.YGG_LAYOUT_PROJECT) {
    const source = resolve(process.env.YGG_LAYOUT_PROJECT), bytes = await readFile(source), original = decode(bytes.toString('utf8')).project;
    const actual = decode(bytes.toString('utf8')).project, leylorro = actual.people.find(x => x.names.given === 'Лейлорро').id, meyrok = actual.people.find(x => x.names.given === 'Мейрок').id;
    const link = actual.descentLinks.find(r => [r.ancestorId, r.descendantId].includes(leylorro) && [r.ancestorId, r.descendantId].includes(meyrok)); assert.ok(link);
    const pos = actual.view.nodes[meyrok]; actual.view.camera = { zoom: 0.8, x: 50 - pos.x * 0.8, y: 150 - pos.y * 0.8 };
    await open(actual); await select(meyrok);
    if (!(await page.locator('#parents-details').evaluate(el => el.open))) await page.locator('#parents-details summary').click();
    await page.locator('#edit-descent').click();
    if (link.ancestorId !== leylorro) await page.locator(`[data-descent-id="${link.id}"]`).getByRole('button', { name: 'Поменять направление', exact: true }).click();
    assert.match(await page.locator(`[data-descent-id="${link.id}"]`).textContent(), /Предок сверху: Лейлорро.*→ потомок: Мейрок/);
    await page.locator('#descent-direction').selectOption('ancestor'); await page.getByLabel('Другой человек', { exact: true }).selectOption(leylorro);
    assert.match(await page.locator('#descent-preview').textContent(), /Сверху: Лейлорро.*предок.*снизу: Мейрок.*потомок/);
    await capture('descent-direction-074.png'); await page.locator('#dialog-close').click(); data = await save();
    assert.equal(data.descentLinks.find(r => r.id === link.id).ancestorId, leylorro);
    assert.equal(data.view.nodes[meyrok].y - data.view.nodes[leylorro].y, 166); assert.equal(data.view.nodes[meyrok].x, data.view.nodes[leylorro].x);
    if (link.ancestorId !== leylorro) {
      await page.locator('#undo').click(); assert.equal((await save()).descentLinks.find(r => r.id === link.id).ancestorId, link.ancestorId);
      await page.locator('#redo').click(); data = await save(); assert.equal(data.descentLinks.find(r => r.id === link.id).ancestorId, leylorro);
    }
    await page.locator('#fit').click(); data = await save(); validate(data);
    const byId = new Map(data.people.map(x => [x.id, x])); let checked = 0;
    for (const r of data.relationships) if (r.role !== 'secondary' && byId.get(r.parentId).houseId === byId.get(r.childId).houseId) { assert.equal(data.view.nodes[r.childId].y - data.view.nodes[r.parentId].y, 166); checked++; }
    for (const key of ['people', 'relationships', 'marriages', 'media', 'calendar', 'houses']) assert.deepEqual(data[key], original[key]);
    await page.locator('#open').click(); await page.locator('#open-other').click(); await page.waitForFunction(() => document.querySelector('#save-state').textContent === 'Проект открыт'); assert.deepEqual((await save()).view.nodes, data.view.nodes);
    if (process.env.YGG_LAYOUT_OUTPUT) {
      const destination = resolve(process.env.YGG_LAYOUT_OUTPUT);
      await app.evaluate(({ dialog }, destination) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: destination }); }, destination);
      await page.locator('#save-as').click(); await page.waitForFunction(() => document.querySelector('#save-state').textContent === 'Все изменения сохранены');
      assert.deepEqual(JSON.parse(await readFile(destination, 'utf8')).descentLinks, data.descentLinks);
    }
    const hash = x => createHash('sha256').update(x).digest('hex'); assert.equal(hash(await readFile(source)), hash(bytes));
    console.log(`PASS: actual ${data.people.length}-person project, existing descent reversed through UI/undo/redo/save/reopen, ${checked} exact internal generation gaps, no overlaps, source SHA-256 unchanged`);
  }
  assert.deepEqual(errors, []); console.log('PASS: full house geometry survives placement, five Baris children exactly one row below father, deterministic placement and fixed line ports');
} catch (e) { console.error(e); await capture('rigid-layout-failure.png').catch(() => {}); process.exitCode = 1; }
finally { await app.evaluate(({ app }) => app.exit(0)).catch(() => {}); }
