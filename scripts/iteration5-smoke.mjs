import { launchTestApp } from './electron-test.mjs';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { newProject, addPerson, assignSecondaryParent } from '../dist/domain.js';
import { autoLayout } from '../dist/layout.js';
import { edgePaths } from '../dist/edges.js';
import { visiblePeople } from '../dist/domain.js';
import { encode } from '../dist/persistence.js';
const output=resolve('artifacts');await mkdir(output,{recursive:true});const file=resolve(output,`iteration5-${Date.now()}.ygg`);
const p=newProject(),father=addPerson(p),mother=addPerson(p),child=addPerson(p,father);assignSecondaryParent(p,child,mother);
for(const [i,name] of ['Отец','Мать','Ребёнок'].entries()){p.people[i].names.given=name;p.people[i].birth={year:[1970,1972,2000][i],month:1,day:1};p.people[i].lifeStatus='alive';}
autoLayout(p);await writeFile(file,encode(p));
const errors=[];
const app=await launchTestApp();const page=await app.firstWindow();page.setDefaultTimeout(15000);page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});dialog.showSaveDialog=async()=>({canceled:false,filePath:file});},file);
async function save(){await page.locator('#save').click();await page.waitForFunction(()=>document.querySelector('#save-state').textContent==='Все изменения сохранены');return JSON.parse(await readFile(file,'utf8'));}
async function capture(name){const b64=await app.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].capturePage(undefined,{stayHidden:true,stayAwake:true})).toPNG().toString('base64'));await writeFile(resolve(output,name),Buffer.from(b64,'base64'));}
const png=Buffer.from(await page.evaluate(()=>{ const c=document.createElement('canvas');c.width=400;c.height=800;const ctx=c.getContext('2d');for(const [i,color] of ['#dc5555','#5599dc','#e0bf58','#72b781'].entries()){ctx.fillStyle=color;ctx.fillRect(0,i*200,400,200);}return c.toDataURL('image/png').split(',')[1];}),'base64');
try{
 await page.locator('#open').click(); await page.locator('#open-other').click();await page.waitForFunction(()=>document.querySelector('#count').textContent.startsWith('3 '));
 await page.locator('#preferences').click();await page.locator('input[name=portrait-shape][value=circle] + span').click();await page.locator('#preferences').click();
 await page.locator('#person-gallery').click();
 const chooser=page.waitForEvent('filechooser');await page.locator('#upload-portrait').click();await(await chooser).setFiles({name:'portrait.png',mimeType:'image/png',buffer:png});await page.waitForFunction(()=>document.querySelector('#message').textContent.includes('Основное фото добавлено'));
 await page.locator('#portrait-zoom').fill('2');await page.locator('#portrait-y').fill('0');
 await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 const pixels=await page.locator('#portrait-preview').evaluate(c=>{const ctx=c.getContext('2d');return {corner:[...ctx.getImageData(0,0,1,1).data],center:[...ctx.getImageData(280,280,1,1).data]};});assert.equal(pixels.corner[3],0);assert.deepEqual(pixels.center,[220,85,85,255]);
 await capture('portrait-crop-editor.png');
 await page.getByRole('button',{name:'Применить кадрирование',exact:true}).click(); await page.locator('#dialog-close').click();
 let saved=await save();assert.equal(saved.media.length,1);assert.equal(saved.people[0].portraitId,saved.media[0].id);assert.equal(saved.view.portraitShape,'circle');assert.equal(saved.view.portraits[father].zoom,2);assert.equal(saved.view.portraits[father].y,0);
 await page.locator('#person-gallery').click(); await page.locator('#frame-portrait').click();assert.equal(await page.locator('#portrait-y').inputValue(),'0');await page.locator('#portrait-y').fill('0.5');
 const cropBox=await page.locator('#portrait-preview').boundingBox();await page.mouse.move(cropBox.x+140,cropBox.y+140);await page.mouse.down();await page.mouse.move(cropBox.x+160,cropBox.y+180);await page.mouse.up();assert.ok(Number(await page.locator('#portrait-y').inputValue())<0.5);
 await page.locator('#dialog-close').click();saved=await save();assert.equal(saved.view.portraits[father].y,0);
 await page.locator('#preferences').click();await page.locator('input[name=portrait-shape][value=rounded] + span').click();await page.locator('#preferences').click();await page.locator('#undo').click();saved=await save();assert.equal(saved.view.portraitShape,'circle');
 await page.locator('#gallery').click();assert.equal(await page.locator('.media-grid article').count(),1);await page.getByRole('button',{name:'Открыть / редактировать'}).click();
 await page.getByLabel('Подпись изображения').fill('**Семейное фото** ');await page.getByLabel('Добавить человека',{exact:true}).selectOption(child);await page.getByRole('button',{name:'Вставить ссылку в текст'}).click();await page.getByRole('button',{name:'Отметить изображённого'}).click();await page.getByRole('button',{name:'Сохранить изображение',exact:true}).click();
 await page.locator('#gallery-query').fill('ребенок');await page.locator('.gallery-matches button').first().click();assert.equal(await page.locator('.media-grid article').count(),1);await capture('iteration5-gallery.png');await page.locator('#dialog-close').click();saved=await save();assert.ok(saved.media[0].caption.includes(`person:${child}`));
 await page.locator('#edit-biography').click();assert.equal(await page.locator('#biography-sheet').count(),0);await page.getByLabel('Редактировать биографию').click();await page.locator('#biography-sheet').fill('# История\n**Важное событие**\n<script>bad()</script>');await page.locator('#biography-sheet').press('Control+End');await page.locator('#biography-sheet').press('Enter');await page.getByText('Вставить изображение',{exact:true}).click();await page.getByText('Готово',{exact:true}).click();assert.equal(await page.locator('.markdown-preview [data-embed] img').count(),1);assert.equal(await page.locator('.markdown-preview h1').count(),1);assert.equal(await page.locator('.markdown-preview script').count(),0);assert.equal(await page.locator('.media-grid article').count(),1);await capture('iteration5-biography.png');await page.locator('#dialog-close').click();
 await page.locator('#parents-details summary').click();await page.locator('#edit-marriages').click();await page.getByRole('button',{name:'Добавить брак',exact:true}).click();await page.getByLabel('Супруг / супруга',{exact:true}).selectOption(mother);await page.getByLabel('Начало брака').fill('1990');await page.getByLabel('Окончание брака').fill('2001');await page.getByRole('button',{name:'Сохранить брак',exact:true}).click();await page.locator('#dialog-close').click();saved=await save();assert.equal(saved.marriages.length,1);
 // Select child through gallery link, then swap primary and secondary.
 await page.locator('#gallery').click();await page.locator('.image-button').click();await page.locator('.person-link').click();if (!await page.locator('#change-primary').isVisible()) await page.locator('#parents-details summary').click(); await page.locator('#change-primary').click();await page.getByLabel('Основной родитель',{exact:true}).selectOption(mother);await page.getByRole('button',{name:'Применить родителя',exact:true}).click();saved=await save();assert.equal(saved.relationships.find(r=>r.childId===child&&!r.role).parentId,mother);
 await page.locator('#filter [data-filter="blood"]').click();await page.locator('#show-stats').click();await page.locator('#stats-age-group').selectOption('alive');assert.ok((await page.locator('#stats-values').textContent()).includes('Стандартное отклонение'));
 await page.locator('#stats-names button').first().click();assert.equal(await page.locator('.person-result').count(),1);await page.locator('#dialog-close').click();await page.locator('#open-histogram').click();await page.locator('#stats-histogram button').first().click();assert.ok(await page.locator('.person-result').count());await page.locator('#dialog-close').click();
 await page.locator('#parent-density').click();assert.equal(await page.locator('#dialog-body svg').count(),1);await capture('iteration5-density.png');await page.locator('#dialog-close').click();await page.locator('#close-stats').click();await page.locator('#filter [data-filter="all"]').click();await page.locator('#fit').click();await capture('iteration5-tree.png');saved=await save();
 const edge=edgePaths(saved,visiblePeople(saved)).find(e=>e.a===mother&&!e.marriage), point=edge.points[0], box=await page.locator('#canvas').boundingBox(), camera=saved.view.camera;
 await page.mouse.click(box.x+camera.x+point[0]*camera.zoom,box.y+camera.y+(point[1]+10)*camera.zoom);assert.equal(await page.locator('#given').inputValue(),'Мать');
 await page.locator('#gallery').click();await page.getByRole('button',{name:'Открыть / редактировать'}).click();await page.getByLabel('Добавить человека',{exact:true}).selectOption(mother);await page.getByRole('button',{name:'Отметить автора работы'}).click();await page.getByRole('button',{name:'Сохранить изображение',exact:true}).click();
 await page.getByLabel('Тип изображения',{exact:true}).selectOption('work');assert.equal(await page.locator('.media-grid article').count(),1);await page.getByLabel('Тип изображения',{exact:true}).selectOption('portrait');assert.equal(await page.locator('.media-grid article').count(),0);await page.locator('#dialog-close').click();saved=await save();assert.equal(saved.people[0].portraitId,undefined);assert.deepEqual(saved.media[0].authorIds,[mother]);
 await page.locator('#undo').click();saved=await save();assert.ok(saved.people[0].portraitId);

 await page.locator('#open').click(); await page.locator('#open-other').click();await page.waitForFunction(()=>document.querySelector('#save-state').textContent==='Проект открыт');await page.locator('#gallery').click();assert.equal(await page.locator('.media-grid article').count(),1);await page.locator('#dialog-close').click();saved=await save();assert.equal(saved.view.portraitShape,'circle');assert.equal(saved.view.portraits[father].y,0);assert.deepEqual(errors,[]);
 const priorRelations=structuredClone(saved.relationships);
 await page.locator('#root').click();saved=await save();const oldRoot=saved.people.at(-1).id;
 await page.locator('#create-primary-parent').click();saved=await save();const ancestor=saved.people.at(-1);
 assert.deepEqual(ancestor.names,{});assert.equal(ancestor.sex,'unknown');assert.equal(ancestor.lifeStatus,'unknown');
 assert.deepEqual(saved.relationships.slice(0,priorRelations.length),priorRelations);
 assert.ok(saved.relationships.some(r=>r.parentId===ancestor.id&&r.childId===oldRoot&&!r.role));
 assert.ok(saved.view.nodes[ancestor.id].y<saved.view.nodes[oldRoot].y);
 await page.locator('#canvas').focus();await page.keyboard.press('ArrowDown');assert.equal(await page.locator('#create-primary-parent').isDisabled(),true);
 await page.locator('#undo').click();saved=await save();assert.equal(saved.people.length,4);assert.ok(!saved.relationships.some(r=>r.parentId===ancestor.id));
 await page.locator('#redo').click();saved=await save();assert.equal(saved.people.length,5);assert.ok(saved.relationships.some(r=>r.parentId===ancestor.id&&r.childId===oldRoot));
 await page.locator('#fit').click();await capture('primary-parent-tree.png');assert.deepEqual(errors,[]);
 console.log('PASS: photo upload and persistence, portrait, gallery filters and person links, safe Markdown and biography photos, marriage dates, primary swap, blood filter, age/name drilldowns, parent density, reopen and new primary ancestor with undo/redo');
}catch(e){console.error(e);await capture('iteration5-failure.png').catch(()=>{});process.exitCode=1;}finally{await app.evaluate(({app})=>app.exit(0)).catch(()=>{});}
