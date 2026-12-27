import { launchTestApp } from './electron-test.mjs';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { newProject, addPerson, assignSecondaryParent } from '../dist/domain.js';
import { autoLayout } from '../dist/layout.js';
import { encode } from '../dist/persistence.js';
const output = resolve('artifacts'); await mkdir(output, { recursive: true });
const file = resolve(output, `iteration4-${Date.now()}.ygg`), p = newProject();
p.houses.push({ id: 'h', name: 'Валуа', color: '#dfbf59' }, { id: 'other', name: 'Бурбоны', color: '#bb99dd' });
function person(name, par, house, birth) { const id = addPerson(p, par), x = p.people.at(-1); x.names.given = name; x.houseId = house; if (birth) x.birth = birth; return id; }
const root = person('Луиза', undefined, 'h', { year: 1800, month: 5, day: 12 });
p.people[0].death = { year: 1870, month: 9, day: 14 }; p.people[0].lifeStatus = 'dead';
const child = person('Анри', root, 'h', { year: 1830, month: 2, day: 28 });
const secondary = person('Филипп', undefined, 'other', { year: 1798, month: 5, day: 20 }); p.people[2].sex = 'male';
for (let i = 0; i < 266; i++) person(i === 0 ? '' : `Архив ${i}`, undefined, 'other');
autoLayout(p); await writeFile(file, encode(p));
const errors = [];
const app = await launchTestApp();
const page = await app.firstWindow(); page.setDefaultTimeout(15000); page.on('pageerror', e => errors.push(e.message)); page.on('dialog', d => d.accept());
await app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); dialog.showSaveDialog = async () => ({ canceled: false, filePath: file }); }, file);
async function save() { await page.locator('#save').click(); await page.waitForFunction(() => document.querySelector('#save-state').textContent === 'Все изменения сохранены'); return JSON.parse(await readFile(file, 'utf8')); }
async function capture(name) { await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))); const b64 = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].capturePage(undefined, { stayHidden: true, stayAwake: true })).toPNG().toString('base64')); await writeFile(resolve(output, name), Buffer.from(b64, 'base64')); }
async function select(id) { const tree = await save(), n = tree.view.nodes[id], c = tree.view.camera, box = await page.locator('#canvas').boundingBox(); await page.mouse.click(box.x + c.x + (n.x + 125) * c.zoom, box.y + c.y + (n.y + 40) * c.zoom); }
try {
  await page.locator('#open').click(); await page.locator('#open-other').click(); await page.waitForFunction(() => document.querySelector('#count').textContent.startsWith('269 '));
  await page.locator('#house-filter').selectOption('h'); await select(child);
  await page.locator('#filter [data-filter="ancestors"]').click(); await page.locator('#house-filter').selectOption('');
  const before = await save(), beforePoint = before.view.nodes[child];
  await page.locator('#parents-details summary').click(); await page.locator('#change-secondary').click(); await page.locator('#parent-search').fill('Филипп'); await page.locator('#parent-sex').selectOption('male');
  assert.equal(await page.locator('#mother option').count(), 2);
  await page.locator('#mother').selectOption(secondary); let tree = await save();
  assert.equal(tree.relationships.find(r => r.role === 'secondary').parentId, secondary);
  assert.equal(tree.view.camera.zoom, before.view.camera.zoom); assert.notEqual(tree.view.nodes[child].x, beforePoint.x);
  for (const axis of ['x', 'y']) assert.ok(Math.abs(tree.view.nodes[child][axis] * tree.view.camera.zoom + tree.view.camera[axis] - (beforePoint[axis] * before.view.camera.zoom + before.view.camera[axis])) < 0.01);
  await page.locator('#house-filter').selectOption('h'); await page.locator('#filter [data-filter="all"]').click();
  await page.locator('#birth').fill('12.05'); await page.locator('#death').fill('1955 | 1956'); await page.locator('#death').press('Tab'); tree = await save();
  assert.deepEqual(tree.people.find(x => x.id === child).birth, { month: 5, day: 12 }); assert.equal(tree.people.find(x => x.id === child).death.alternatives.length, 2);
  await page.locator('#person-form details').first().locator('summary').click();
  await page.locator('#add-name').click(); await page.locator('#additional-names input').nth(0).fill('Жан'); await page.locator('#additional-names input').nth(0).press('Tab');
  await page.locator('#add-name').click(); await page.locator('#additional-names input').nth(1).fill('Луи'); await page.locator('#additional-names input').nth(1).press('Tab');
  tree = await save(); assert.deepEqual(tree.people.find(x => x.id === child).additionalNames, ['Жан', 'Луи']);
  await page.locator('#edit-biography').click(); await page.getByLabel('Редактировать биографию').click(); await page.locator('#biography-sheet').fill('История семьи\n\nБольшой текст биографии.');
  await page.locator('#dialog-close').click(); tree = await save(); assert.match(tree.people.find(x => x.id === child).biography, /Большой текст/);
  await page.locator('#manage-houses').click(); const house = page.locator('.house-edit-row').filter({ has: page.getByLabel('Палитра дома Валуа', { exact: true }) }); await house.getByLabel('Название дома', { exact: true }).fill('Новый Валуа'); await house.getByLabel('Цвет дома HEX').fill('#c9a45a'); await house.getByRole('button', { name: 'Применить', exact: true }).click(); await page.locator('#dialog-close').click(); tree = await save(); assert.equal(tree.houses[0].name, 'Новый Валуа'); assert.equal(tree.houses[0].color, '#c9a45a');
  await page.locator('#canvas').focus(); await page.keyboard.press('Tab'); await page.keyboard.press('Tab'); tree = await save(); assert.equal(tree.people.length, 271); assert.ok(tree.relationships.slice(-2).every(r => r.parentId === child));
  const box = await page.locator('#canvas').boundingBox(); await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); const previousZoom = tree.view.camera.zoom; await page.mouse.wheel(0, 100); await page.evaluate(() => new Promise(resolve => setTimeout(() => requestAnimationFrame(resolve), 200))); tree = await save(); assert.ok(tree.view.camera.zoom < previousZoom);
  const c = { ...tree.view.camera }; await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.keyboard.down('Control'); await page.mouse.wheel(0, 100); await page.keyboard.up('Control'); tree = await save(); assert.equal(tree.view.camera.zoom, c.zoom); assert.equal(tree.view.camera.y, c.y); assert.ok(tree.view.camera.x < c.x);
  await page.locator('#show-stats').click(); await page.locator('#open-pie').click(); const sector = page.locator('#house-shares path[fill="#c9a45a"]');
  assert.match(await sector.locator('title').textContent(), /Новый Валуа.+4 из 271/);
  await sector.dispatchEvent('pointerenter');
  assert.match(await sector.getAttribute('class'), /highlight/);
  assert.deepEqual(await page.locator('#house-shares .pie-labels text').allTextContents(), ['Бурбоны']);
  assert.equal(await page.locator('#house-shares path').first().getAttribute('fill'),'#bb99dd');
  assert.equal(await page.locator('#house-shares select').inputValue(), 'h');
  await page.locator('#dialog-close').click();
  await page.getByRole('button', {name: /^Пол не указан:/}).click(); assert.ok(await page.locator('.person-result').count() >= 4); await page.locator('#dialog-close').click();
  await page.locator('#calendar-mode').selectOption('both'); await page.locator('#open-calendar').click(); assert.equal(await page.locator('.calendar-chart').count(), 1); await capture('calendar-chart.png'); await page.locator('#dialog-close').click(); await page.locator('#close-stats').click();
  await page.locator('#preferences').click(); await page.locator('input[name=interface-layout][value=horizontal] + span').click(); await page.locator('#preferences').click(); await page.locator('#fit').click(); tree = await save(); assert.equal(tree.view.interfaceLayout, 'horizontal');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1920, 1080)); await page.waitForTimeout(100); await page.locator('#fit').click(); await capture('horizontal-interface.png');
  await page.locator('#delete-person').click(); await page.getByRole('button', { name: 'Удалить карточку', exact: true }).click(); tree = await save(); assert.ok(!tree.people.some(x => x.id === child)); assert.equal(tree.people.length, 270);
  await page.locator('#undo').click(); tree = await save(); assert.ok(tree.people.some(x => x.id === child));
  await page.locator('#manage-houses').click(); await page.locator('.house-edit-row').filter({ has: page.getByLabel('Палитра дома Новый Валуа', { exact: true }) }).getByRole('button', { name: 'Удалить', exact: true }).click(); await page.locator('#dialog-close').click(); tree = await save(); assert.ok(!tree.houses.some(x => x.id === 'h')); assert.ok(tree.people.every(x => x.houseId !== 'h'));
  assert.deepEqual(errors, []); console.log('PASS: 269-person search, neutral parent, camera anchor, partial/alternative dates, extra names, biography, house edit/delete, repeated Tab, wheel, calendar, issue lists, horizontal UI, person delete/undo');
} catch (e) { console.error(e); await capture('iteration4-failure.png').catch(() => {}); process.exitCode = 1; }
finally { await app.evaluate(({ app }) => app.exit(0)).catch(() => {}); }
