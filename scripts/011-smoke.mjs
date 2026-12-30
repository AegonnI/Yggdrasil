import {execFileSync} from 'node:child_process';
import { launchTestApp } from './electron-test.mjs';
import assert from 'node:assert/strict';
import { readFile,writeFile,readdir,mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { newProject,addPerson } from '../dist/domain.js';
import { encode,decode } from '../dist/persistence.js';
import { autoLayout } from '../dist/layout.js';

const project=newProject(), root=addPerson(project), kid=addPerson(project,root);
addPerson(project,root);
project.people.forEach((p,i)=>{p.names.given=['Пётр','Анна','Мария'][i];});
project.people[1].birth={year:1912};
project.people[1].biography='Семейная летопись';
project.people[1].biographyTabs=[{id:'tab',title:'Закрытая запись',text:'ИСКЛЮЧЕНО'}];
autoLayout(project);
const dir=resolve('artifacts','archive-'+Date.now()); await mkdir(dir,{recursive:true});
const path=resolve(dir,'project.ygg'),pdf=resolve(dir,'book.pdf'),input=encode(project);
await writeFile(path,input);
const app=await launchTestApp({packaged:process.env.YGG_PACKAGED_EXE});
try {
  const page=await app.firstWindow(),errors=[];
  page.setDefaultTimeout(9000); page.on('pageerror',e=>{errors.push(e.message);console.error(e.message);});
  await app.evaluate(({dialog},[path,pdf])=>{
    dialog.showOpenDialog=async()=>({canceled:false,filePaths:[path]});
    dialog.showSaveDialog=async()=>({canceled:false,filePath:pdf});
    dialog.showMessageBoxSync=()=>2;
  },[path,pdf]);
  const click=selector=>page.locator(selector).click();
  const action=name=>page.getByRole('button',{name,exact:true}).click();
  await click('#open');await click('#open-other');
  await page.locator('#save-state').filter({hasText:'Проект открыт'}).waitFor();

  page.on('console',m=>{if(m.type()==='error')console.log(m.text().slice(0,120));});
  console.log(dir);
  const resize=async width=>{
    await app.evaluate(({BrowserWindow},w)=>{const win=BrowserWindow.getAllWindows()[0];win.unmaximize();win.setMinimumSize(320,400);win.setContentSize(w,840);},width);
    await page.waitForTimeout(300);
  };
  const capture=async name=>{
    const data=await app.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].capturePage(undefined,{stayHidden:true,stayAwake:true})).toPNG().toString('base64'));
    await writeFile(resolve(dir,name+'.png'),Buffer.from(data,'base64'));
  };
  for(const w of [1350,420]){
    await resize(w);await click('#preferences');
    assert.equal(await page.inputValue('#card-shape'),'patronymic');
    for(const id of ['age-below-dates','jump-relatives'])assert.ok(await page.isChecked('#'+id));
    await capture('settings-'+w);
    assert.ok(await page.locator('#preferences-panel').evaluate(p=>p.scrollWidth<=p.clientWidth+1));
    await click('#preferences');
  }
  await resize(1350);
  if(!await page.locator('#house-name').isVisible())await click('#additional-details summary');
  await page.fill('#house-name','Янтарные');await page.fill('#house-color','#c28a21');
  await capture('house');await click('#add-house');
  assert.equal(await page.inputValue('#house-name'),'Янтарные');
  await page.fill('#house-name','янтар');await page.press('#house-name','ArrowDown');await page.press('#house-name','Enter');
  await page.fill('#house-name','иной');await page.press('#house-name','Escape');
  assert.equal(await page.inputValue('#house-name'),'Янтарные');
  await click('#person-gallery');
  for(const ext of ['gif','webm']){
    const file=resolve(dir,'demo.'+ext);
    execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=size=320x180:rate=8','-t','3','-threads','1',...(ext==='webm'?['-c:v','libvpx-vp9']:[]),file],{windowsHide:true});
    const chooser=page.waitForEvent('filechooser');await action('Загрузить изображение');await (await chooser).setFiles(file);
    await action('Сохранить изображение');
  }
  await click('#dialog-close');await click('#save');
  await page.locator('#save-state').filter({hasText:'Все изменения сохранены'}).waitFor();
  const saved=decode(await readFile(path,'utf8')).project;
  assert.equal(saved.houses.length,1);assert.equal(saved.houses[0].color.toLowerCase(),'#c28a21');
  assert.equal(saved.media.length,2);
  for(const m of saved.media)assert.deepEqual(Buffer.from(m.dataUrl.split(',')[1],'base64'),await readFile(resolve(dir,'demo.'+m.motion)));
  await click('#open');await click('#open-other');
  await page.locator('#save-state').filter({hasText:'Проект открыт'}).waitFor();
  await click('#book');await page.getByLabel('Оформление книги').selectOption('news');
  await page.locator('.newspaper .book-cover').scrollIntoViewIfNeeded();await page.waitForTimeout(350);await capture('news');
  const controls=page.locator('.newspaper .live-photo button');
  assert.equal(await controls.count(),2);
  for(const control of await controls.all())await control.click();
  await page.waitForFunction(()=>{const v=document.querySelector('.newspaper video');return v.muted&&v.currentTime>0.1&&document.querySelector('.newspaper img[src^="data:image/gif"]')?.naturalWidth>0;});
  await capture('motion');
  await action('Сохранить PDF');await page.getByText('PDF сохранён',{exact:true}).waitFor();
  assert.equal((await readFile(pdf)).subarray(0,4).toString(),'%PDF');
  assert.deepEqual(errors,[]);console.log('PASS',pdf);
}finally{await app.close();}
