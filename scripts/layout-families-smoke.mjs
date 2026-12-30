import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { launchTestApp } from './electron-test.mjs';
import { newProject, addPerson, assignSecondaryParent, visiblePeople } from '../dist/domain.js';
import { autoLayout } from '../dist/layout.js';
import { encode } from '../dist/persistence.js';
import { edgePaths } from '../dist/edges.js';

const output = resolve('artifacts'); await mkdir(output, { recursive: true });
const file = resolve(output, `layout-families-${Date.now()}.ygg`), p = newProject();
const root = addPerson(p), older = addPerson(p, root), partner = addPerson(p, root); addPerson(p, older);
const kids = [addPerson(p, partner), addPerson(p, partner), addPerson(p, partner)], spouse = addPerson(p);
for (const child of kids) assignSecondaryParent(p, child, spouse);
p.marriages.push({ id: 'm', partnerIds: [partner, spouse] });
const other = addPerson(p); addPerson(p, other); addPerson(p, other);
p.people.forEach((x, i) => { x.names.given = `Персонаж ${i + 1}`; x.lifeStatus = 'alive'; });
p.people[2].names.given = 'Муж'; p.people[7].names.given = 'Жена';
autoLayout(p); await writeFile(file, encode(p));
const app = await launchTestApp({ packaged: process.env.YGG_PACKAGED_EXE }), page = await app.firstWindow(), errors = []; page.setDefaultTimeout(15000);
page.on('pageerror', e => errors.push(e.message)); page.on('dialog', d => d.accept());
await app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); dialog.showSaveDialog = async () => ({ canceled: false, filePath: file }); }, file);
async function save() { await page.locator('#save').click(); await page.waitForFunction(() => document.querySelector('#save-state').textContent === 'Все изменения сохранены'); return JSON.parse(await readFile(file, 'utf8')); }
async function paint() { await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))); }
async function capture(name) { await paint(); const bytes = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].capturePage(undefined, { stayHidden: true, stayAwake: true })).toPNG().toString('base64')); await writeFile(resolve(output, name), Buffer.from(bytes, 'base64')); }
try {
  await page.waitForLoadState('domcontentloaded');
  await page.locator('#open').click(); await page.locator('#open-other').click(); await page.waitForFunction(() => document.querySelector('#count').textContent.startsWith('11 '));
  await page.locator('#parents-details summary').click();
  await page.locator('#change-secondary').click();
  assert.match(await page.locator('#parent-results').textContent(), /^Найдено: \d+\.$/);
  assert.doesNotMatch(await page.locator('#parents-details').textContent(), /Поиск не меняет|Выбор создаёт|поколения неизвестны/);
  await page.locator('#dialog-close').click();
  await page.locator('#preferences').click(); assert.equal(await page.locator('#showMarriages').isChecked(), true);
  const before = await save(); await page.locator('#preferences').click(); await page.locator('#showMarriages').uncheck(); let data = await save();
  assert.equal(data.view.settings.showMarriages, false); assert.deepEqual(data.marriages, before.marriages); assert.deepEqual(data.view.nodes, before.view.nodes);
  assert.ok(!edgePaths(data, visiblePeople(data)).some(e => e.marriage));
  await page.locator('#undo').click(); assert.equal((await save()).view.settings.showMarriages, true);
  await page.locator('#redo').click(); await save();
  await page.waitForLoadState('domcontentloaded');
  await page.locator('#open').click(); await page.locator('#open-other').click(); await page.waitForFunction(() => document.querySelector('#save-state').textContent === 'Проект открыт');
  assert.equal(await page.locator('#showMarriages').isChecked(), false); await page.locator('#preferences').click(); await page.locator('#showMarriages').check();
  await page.locator('#preferences').click(); await page.locator('#fit').click(); data = await save();
  assert.equal(data.view.nodes[partner].x - data.view.nodes[spouse].x, 290);
  await capture('layout-families.png'); await capture('layout-marriage-setting.png');

  // Exercise the actual canvas compositor with deliberately crossing lines.
  // Compare flat interior pixels, away from the border/text, for every life state
  // and highlighted edge. The opaque card must completely mask the edge layer.
  const samples = await page.evaluate(async () => {
    const { TreeCanvas } = await import('./dist/canvas.js'), { newProject, addPerson } = await import('./dist/domain.js');
    const p = newProject(), a = addPerson(p), b = addPerson(p), blocker = addPerson(p);
    p.houses.push({ id: 'h', name: 'H', color: '#f08010' }); p.people[2].houseId = 'h';
    const host = document.createElement('div'); host.style.cssText = 'position:fixed;inset:0;width:1000px;height:500px;z-index:1000;background:#1c1c1c';
    const canvas = document.createElement('canvas'); host.append(canvas); document.body.append(host);
    p.view.camera = { x: 30, y: 30, zoom: 1 };
    const tree = new TreeCanvas(canvas, () => p, () => undefined, { select() {}, edit() {}, beginMove() {}, changed() {}, cameraChanged() {} });
    const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const pixel = (x, y) => [...canvas.getContext('2d').getImageData(Math.round((x + 30) * devicePixelRatio), Math.round((y + 30) * devicePixelRatio), 1, 1).data];
    const rows = [];
    for (const kind of ['marriage', 'parent', 'descent']) for (const life of ['alive', 'dead', 'unknown']) for (const highlight of [false, true]) {
      p.people[2].lifeStatus = life; p.relationships = []; p.marriages = []; p.descentLinks = [];
      let y;
      if (kind === 'marriage') {
        p.view.nodes = { [a]: { x: 0, y: 100, pinned: true }, [b]: { x: 700, y: 100, pinned: true }, [blocker]: { x: 350, y: 100, pinned: true } };
        p.marriages.push({ id: 'edge', partnerIds: [a, b] }); y = 136;
      } else {
        p.view.nodes = { [a]: { x: 0, y: 0, pinned: true }, [b]: { x: 700, y: 240, pinned: true }, [blocker]: { x: 350, y: kind === 'parent' ? 90 : 120, pinned: true } };
        if (kind === 'parent') p.relationships.push({ id: 'edge', kind: 'parent-child', parentId: a, childId: b, order: 0 });
        else p.descentLinks.push({ id: 'edge', ancestorId: a, descendantId: b }); y = kind === 'parent' ? 119 : 156;
      }
      tree.selectedEdge = highlight ? 'edge' : undefined; tree.invalidate(); await frame();
      // Unknown status has diagonal hatching, so compare against the same card
      // with its edge hidden rather than a neighbouring pixel.
      const covered = Array.from({ length: 80 }, (_, i) => pixel(400 + i, y));
      const links = [p.relationships, p.marriages, p.descentLinks]; p.relationships = []; p.marriages = []; p.descentLinks = []; tree.invalidate(); await frame();
      const clean = Array.from({ length: 80 }, (_, i) => pixel(400 + i, y));
      rows.push({ kind, life, highlight, covered, clean });
      [p.relationships, p.marriages, p.descentLinks] = links;
    }
    host.remove(); return rows;
  });
  for (const sample of samples) { assert.deepEqual(sample.covered, sample.clean, `${sample.kind}/${sample.life}/${sample.highlight} bleeds through card`); assert.ok(sample.covered.every(rgba => rgba[3] === 255)); }
  assert.deepEqual(errors, []); console.log('PASS: spouse occupies free gap, independent family stays separate, removed labels, marriage visibility persists/undo/reopen without relayout, 18 opaque canvas occlusion cases');
} catch (e) { console.error(e); await capture('layout-families-failure.png').catch(() => {}); process.exitCode = 1; }
finally { await app.evaluate(({ app }) => app.exit(0)).catch(() => {}); }
