import assert from 'node:assert/strict';
import { writeFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { launchTestApp } from './electron-test.mjs';
import { newProject, addPerson } from '../dist/domain.js';
import { autoLayout } from '../dist/layout.js';
import { encode } from '../dist/persistence.js';

const project = newProject();
project.view.uiFont = 'nordic';
project.houses.push({ id: 'red', name: 'Красный дом', color: '#df5544' }, { id: 'green', name: 'Зелёный дом', color: '#44aa66' });
const root = addPerson(project);
for (let i = 1; i < 9; i++) addPerson(project, root);
project.people.forEach((person, i) => {
  person.names = { given: i < 5 ? 'Анна' : i < 7 ? 'Борис' : 'Вера', family: 'Лес', patronymic: 'Иванович' };
  person.houseId = i < 5 ? 'red' : 'green';
  person.birth = { year: 2000, month: 10, day: 3 };
  if (i === 0 || i === 5) person.birthplace = { latitude: 25, longitude: 10 };
});
project.people[0].lifeStatus = 'dead';
project.people[0].death = { year: 2036, month: 10, day: 3 };
const portrait = { id:'root-portrait', kind:'portrait', title:'', caption:'', personIds:[root], authorIds:[],
  dataUrl:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j4wQAAAAASUVORK5CYII=' };
project.media.push(portrait); project.people[0].portraitId = portrait.id;
autoLayout(project);
const app = await launchTestApp({ packaged: process.env.YGG_PACKAGED_EXE });
const page = await app.firstWindow(), errors = [];
page.setDefaultTimeout(10000);
page.on('pageerror', error => errors.push(error.message));
const file = resolve('artifacts', `map-and-style-${Date.now()}.ygg`);
const click = id => page.locator('#' + id).click();
const close = () => click('dialog-close');
async function save() {
  await click('save');
  await page.waitForFunction(() => document.querySelector('#save-state').textContent === 'Все изменения сохранены');
  return JSON.parse(await readFile(file, 'utf8'));
}

try {
  await writeFile(file, encode(project));
  await page.route('https://tile.openstreetmap.org/**', route => route.abort());
  await app.evaluate(({ dialog, BrowserWindow, shell }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
    const session = BrowserWindow.getAllWindows()[0].webContents.session, fetch = session.fetch.bind(session);
    session.fetch = (input, options) => {
      const url = new URL(input);
      if (url.hostname !== 'photon.komoot.io') return fetch(input, options);
      globalThis.lastPlaceQuery = Object.fromEntries(url.searchParams);
      return Promise.resolve(new Response(JSON.stringify({features:[
        {properties:{name:'Екатеринбург',type:'city',state:'Свердловская область',country:'Россия'},geometry:{coordinates:[60.6007886,56.8382071]}}
      ]})));
    };
    shell.openExternal = async url => { globalThis.googleMapsUrl = url; };
  }, file);
  await page.waitForLoadState('domcontentloaded');
  await click('open'); await click('open-other');
  await page.waitForFunction(() => document.querySelector('#save-state').textContent === 'Проект открыт');

  await click('house-lists');
  await page.getByRole('button',{name:'Скрывать',exact:true}).click();
  assert.equal(await page.locator('.house-switch').getAttribute('data-mode'),'exclude');
  assert.equal(await page.getByRole('button',{name:'Скрывать',exact:true}).getAttribute('aria-pressed'),'true');
  assert.equal(await page.locator('.house-switch').evaluate(el=>getComputedStyle(el,'::before').transitionProperty),'transform');
  await close();
  await click('show-stats'); await click('open-pie');
  assert.deepEqual(await page.locator('#house-shares .pie-labels text').allTextContents(), ['Красный дом','Зелёный дом']);
  await close(); await click('open-frequency');
  assert.deepEqual(await page.locator('.frequency-table tbody tr').allTextContents(), ['2 2', '5 1']);
  await close(); await click('open-names');
  assert.equal(await page.locator('#dialog-body #name-columns button').count(), 3);
  await close(); await click('close-stats');

  await click('manage-houses');
  const plane = await page.locator('.house-plane').boundingBox();
  const dot = await page.getByRole('button', { name: 'Красный дом', exact: true }).boundingBox();
  await page.mouse.move(dot.x + dot.width / 2, dot.y + dot.height / 2);
  await page.mouse.down();
  await page.mouse.move(plane.x + plane.width * .58, plane.y + plane.height * .38, { steps: 6 });
  await page.mouse.up(); await close();
  assert.notEqual((await save()).houses[0].color, project.houses[0].color);
  await click('undo');
  assert.equal((await save()).houses[0].color, project.houses[0].color);

  await click('preferences');
  assert.equal(await page.locator('#ui-font').inputValue(), 'pt-serif');
  assert.equal(await page.locator('#ui-font option[value=nordic]').count(), 0);
  assert.ok(await page.evaluate(async () => (await document.fonts.load('14px "PT Serif"', 'Ёлка')).length === 1));
  assert.equal(await page.locator('#usage-collection').isChecked(), true);
  for (const picker of ['interface-layout','portrait-shape']) {
    const controls = page.locator('.segmented-switch').filter({ has: page.locator('input[name="' + picker + '"]') });
    assert.equal(await controls.evaluate(el=>getComputedStyle(el,'::before').transitionProperty),'transform');
    const isRight = () => controls.evaluate(el=>new DOMMatrix(getComputedStyle(el,'::before').transform).m41 > 0);
    const alternative = picker === 'interface-layout' ? 'horizontal' : 'circle';
    await controls.locator('input[value="'+alternative+'"] + span').click();
    await page.waitForFunction(({ picker, alternative }) => document.querySelector('input[name="'+picker+'"][value="'+alternative+'"]').checked, {picker, alternative});
    await controls.evaluate(el=>Promise.all(el.getAnimations({subtree:true}).map(animation=>animation.finished.catch(()=>{}))));
    assert.equal(await isRight(), picker === 'interface-layout');
  }
  await page.locator('#ui-font').selectOption('standard');
  await page.locator('#ui-font').selectOption('pt-serif');
  await page.locator('#quick-calendar').selectOption('hebrew');
  assert.equal(await page.locator('#lock-cards').count(),0);
  await click('preferences');
  assert.equal(await page.locator('#birth').inputValue(), '2000-10-03');
  await click('fit');
  const saved = await save(), camera = saved.view.camera, node = saved.view.nodes[root];
  assert.equal(saved.calendar.historicalDisplay, 'hebrew');
  assert.equal(saved.view.uiFont, 'pt-serif');
  const canvas = await page.locator('#canvas').boundingBox();
  const x = canvas.x + camera.x + (node.x + 125) * camera.zoom;
  const y = canvas.y + camera.y + (node.y + 36) * camera.zoom;
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 50, y + 25, { steps: 5 }); await page.mouse.up();
  assert.deepEqual((await save()).view.nodes[root], node);
  for (const shape of ['vertical', 'soft', 'leaf', 'patronymic']) {
    await click('preferences'); await page.locator('#card-shape').selectOption(shape); await click('preferences');
    assert.equal((await save()).view.cardShape, shape);
  }
  await click('preferences'); await page.locator('#quick-calendar').selectOption('gregorian');
  for (const id of ['tree-animations','tree-float','tree-attraction','tree-lightning']) {
    assert.equal(await page.locator('#'+id).evaluate(el=>getComputedStyle(el).opacity),'1');
    assert.ok((await page.locator('#'+id).boundingBox()).width>=12);
  }
  await click('preferences');
  await page.evaluate(({ x, y }) => {
    const ctx=document.querySelector('#canvas').getContext('2d'), fill=ctx.fillText.bind(ctx), clear=ctx.clearRect.bind(ctx);
    window.ageRows=[];
    ctx.clearRect=(...args)=>{window.ageRows=[]; clear(...args);};
    ctx.fillText=(text,left,baseline,...args)=>{
      if (left===x && baseline>=y+10 && baseline<=y+68 && text) window.ageRows.push([text,baseline-y]);
      fill(text,left,baseline,...args);
    };
  },{ x:node.x+158, y:node.y });
  await click('fit');
  await page.waitForFunction(()=>window.ageRows.some(([text])=>text.endsWith('(36 лет)')));
  const inline = await page.evaluate(()=>window.ageRows);
  await click('preferences'); await page.locator('#age-below-dates').check(); await click('preferences');
  await page.waitForFunction(()=>window.ageRows.some(([text])=>text==='(36 лет)'));
  const separate = await page.evaluate(()=>window.ageRows);
  assert.deepEqual(separate.slice(0,2),inline.slice(0,2));
  assert.deepEqual(separate.slice(2),[['(03.10.2000–03.10.2036)',inline[2][1]],['(36 лет)',inline[2][1]+13]]);
  await click('preferences'); await page.locator('#age-below-dates').uncheck(); await click('preferences');
  await click('tree-search');
  await page.getByRole('searchbox',{name:'Поиск карточки'}).fill('Анна Л');
  assert.equal(await page.locator('.person-result').count(),5);
  assert.match((await page.locator('.person-result').allTextContents()).join(' '),/Анна II Лес/);
  await close();

  await page.evaluate(() => {
    const ctx=document.querySelector('#canvas').getContext('2d');
    window.treeAnimationTest={angles:0,patronymic:false,lightning:false};
    const rotate=ctx.rotate.bind(ctx), fillText=ctx.fillText.bind(ctx), stroke=ctx.stroke.bind(ctx);
    ctx.rotate=(angle)=>{ if (angle) window.treeAnimationTest.angles++; rotate(angle); };
    ctx.fillText=(...args)=>{ if (args[0]==='Иванович') window.treeAnimationTest.patronymic=true; fillText(...args); };
    ctx.stroke=(...args)=>{ if (ctx.shadowBlur===10 && ctx.shadowColor==='#df5544') window.treeAnimationTest.lightning=true; stroke(...args); };
  });
  await click('preferences'); await page.locator('#date-input-order').selectOption('dmy');
  await page.locator('#tree-float').check(); await page.locator('#tree-animations').check(); await click('preferences');
  assert.equal(await page.locator('#birth').inputValue(),'03-10-2000');
  await page.waitForFunction(()=>window.treeAnimationTest.angles>4 && window.treeAnimationTest.patronymic && window.treeAnimationTest.lightning);
  const animated=await save();
  assert.equal(animated.view.dateInputOrder,'dmy'); assert.equal(animated.view.animateGrowth,true); assert.equal(animated.view.animateFloat,true);
  assert.deepEqual(animated.people.map(p=>p.birth),project.people.map(p=>p.birth));
  assert.deepEqual(animated.view.nodes,saved.view.nodes);
  await click('preferences'); await page.locator('#tree-animations').uncheck(); await page.locator('#tree-float').uncheck(); await click('preferences');

  await page.evaluate(expectedColor => {
    const ctx=document.querySelector('#canvas').getContext('2d');
    window.selectionEffect={rim:false,sparks:false};
    const stroke=ctx.stroke.bind(ctx), arc=ctx.arc.bind(ctx);
    ctx.stroke=(...args)=>{ if (ctx.shadowBlur>0 && ctx.shadowColor===expectedColor) window.selectionEffect.rim=true; stroke(...args); };
    ctx.arc=(...args)=>{ if (ctx.shadowBlur>0 && ctx.shadowColor===expectedColor) window.selectionEffect.sparks=true; arc(...args); };
  }, project.houses.find(h=>h.id===project.people[0].houseId)?.color ?? '#9b8b55');
  await click('preferences');
  assert.equal(await page.locator('#house-selection').count(),0);
  assert.equal(await page.locator('#selection-sparks').isChecked(),true);
  await click('preferences');
  await click('fit');
  const selectionView=(await save()).view, selectedNode=selectionView.nodes[root], canvasBox=await page.locator('#canvas').boundingBox();
  await page.mouse.click(canvasBox.x+selectionView.camera.x+(selectedNode.x+125)*selectionView.camera.zoom,
    canvasBox.y+selectionView.camera.y+(selectedNode.y+36)*selectionView.camera.zoom);
  await page.waitForFunction(()=>window.selectionEffect.rim && window.selectionEffect.sparks);

  await click('birth-map');
  const group = page.locator('.map-cluster');
  await group.waitFor();
  assert.equal(await page.locator('.map-pin:not(.map-cluster):visible').count(), 0);
  await group.click();
  await page.waitForFunction(() => document.querySelectorAll('.map-pin.spread:not([hidden])').length === 2);
  await group.dblclick(); await close();
  const key = 'ygg-map-v1:' + project.id + ':overview';
  const mapCamera = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)), key);
  const location = await mapCamera();
  assert.ok(location.z > 3);
  await click('birth-map'); await group.waitFor(); await close();
  const reopened = await mapCamera();
  assert.equal(reopened.z, location.z);
  assert.ok(Math.abs(reopened.x - location.x) < 1e-8);
  await click('birth-map');
  const query = page.getByRole('searchbox',{name:'Место, координаты или человек'});
  await query.fill('Yekaterinburg');
  await query.press('Enter');
  const result = page.getByRole('button',{name:'Екатеринбург, Свердловская область, Россия',exact:true});
  await result.click();
  assert.equal((await app.evaluate(()=>globalThis.lastPlaceQuery)).lang,'default');
  await page.getByRole('button',{name:'Открыть в Google Maps',exact:true}).click();
  const maps = new URL(await app.evaluate(()=>globalThis.googleMapsUrl));
  assert.equal(maps.origin,'https://www.google.com');
  assert.equal(maps.searchParams.get('query'),'56.838207,60.600789');
  const lastPlaceQuery = await app.evaluate(() => globalThis.lastPlaceQuery);
  await query.fill('56,84; 60,61');
  await query.press('Enter');
  assert.equal(await page.locator('.atlas-target:visible').textContent(), '56,84; 60,61');
  await query.fill('99.1, 60.61');
  await query.press('Enter');
  assert.match(await page.locator('#map-search-status').textContent(), /Широта должна быть/);
  await close();
  await click('edit-biography');
  await page.getByRole('button', { name: 'Места человека на карте' }).click();
  const personQuery = page.getByRole('searchbox', { name: 'Страна, город, адрес или роддом' });
  await group.click();
  const referencePin = page.locator('.map-pin.spread:not(.editable)');
  await referencePin.click();
  assert.match(await page.locator('#dialog-body p').last().textContent(), /Борис/);
  await personQuery.fill('Борис');
  await page.locator('.map-results button').filter({ hasText: /Борис/ }).click();
  await personQuery.fill('56.8382071, 60.6007886');
  await personQuery.press('Enter');
  await page.getByRole('button', { name: 'Поставить метку в найденном месте' }).click();
  await close();
  const point = (await save()).people.find(person => person.id === root).birthplace;
  assert.equal(point.latitude, 56.8382071);
  assert.equal(point.longitude, 60.6007886);
  assert.deepEqual((await save()).people[5].birthplace, project.people[5].birthplace);
  assert.deepEqual(await app.evaluate(() => globalThis.lastPlaceQuery), lastPlaceQuery);
  await page.evaluate(()=>window.finishUsageStatistics());
  const profile = await app.evaluate(({ app }) => app.getPath('userData'));
  const day = new Date().toISOString().slice(0,10);
  const diagnostics = await readFile(resolve(profile,'diagnostics',day+'.jsonl'),'utf8');
  assert.doesNotMatch(diagnostics,/Екатеринбург|Борис|Yekaterinburg/);
  const usage = JSON.parse(diagnostics.trim().split('\n').at(-1));
  assert.ok(usage.metrics.draws>0 && usage.actions['birth-map']>0);
  assert.deepEqual(errors, []);
  console.log('PASS: chart windows, colors, card shapes, visible animation checkboxes, age below the unchanged date line, animated growth and map view');
} finally {
  await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
}
