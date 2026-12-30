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
const root=addPerson(p);
let a=root;
for(let i=0;i<14;i++)a=addPerson(p,a);
const other=addPerson(p),partner=addPerson(p,other),kid=addPerson(p,a);
assignSecondaryParent(p,kid,partner);
let last=a;
for(let i=0;i<180;i++){
 const next=i?addPerson(p):partner;
 p.marriages.push({id:'m'+i,partnerIds:[last,next]});last=next;
}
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
  await page.locator('#open').click(); await page.locator('#open-other').click(); await page.waitForFunction(() => document.querySelector('#count').textContent.startsWith('197 '));

  await page.selectOption('#layout-mode','ego');
  await page.locator('[data-filter=blood]').click();
  await page.locator('[data-filter=all]').click();
  const saved=await save();
  assert.equal(saved.view.nodes[a].y,saved.view.nodes[partner].y);
  assert.equal(saved.view.nodes[other].y-saved.view.nodes[root].y,13*166);
  assert.deepEqual(errors,[]);console.log('PASS ego via EXE');
}finally{await app.close();}
