import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { request } from 'node:http';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { newProject, addPerson } from '../dist/domain.js';
import { autoLayout } from '../dist/layout.js';
import { encode } from '../dist/persistence.js';

const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const bundle=process.env.YGG_SERVER_PACKAGE;
const until=async fn=>{
  for (let i=0;i<100;i++) { if (await fn().catch(()=>false)) return; await delay(100); }
  throw Error('Timed out waiting for the server.');
};
function call(pipe,port,path,{ data,bytes,method= data||bytes?'POST':'GET',token,cookie,origin,etag }={}) {
  const body=bytes ?? (data && Buffer.from(JSON.stringify(data)));
  const headers={ Host:`127.0.0.1:${port}` };
  if (method==='POST') headers.Origin=origin ?? `http://${headers.Host}`;
  if (token) headers.Authorization=`Bearer ${token}`;
  if (cookie) headers.Cookie=cookie;
  if (etag) headers['If-None-Match']=etag;
  if (body) { headers['Content-Length']=body.length; headers['Content-Type']=bytes?'application/octet-stream':'application/json'; }
  return new Promise((resolve,reject)=>{
    const req=request({ socketPath:pipe,path,headers,method,agent:false },res=>{
      const chunks=[];
      res.on('data',chunk=>chunks.push(chunk));
      res.on('end',()=>{
        const bytes=Buffer.concat(chunks);
        resolve({ code:res.statusCode,headers:res.headers,bytes,json:()=>JSON.parse(bytes) });
      });
      res.on('error',reject);
    });
    req.on('error',reject); req.end(body);
  });
}

test('family server moderates access and revisions, preserves the exact photo, and restarts with its state', {timeout:100_000}, async()=>{
  const directory=await mkdtemp(join(tmpdir(),'ygg-family-server-'));
  const adminDirectory=join(directory,'admin'), dataDirectory=join(directory,'data');
  const host=process.platform==='win32'?String.raw`\\.\pipe\ygg-${randomUUID()}`:join(directory,'http');
  const port=4381, adminPort=4383, code='test_code_in_fixture_only_9385';
  const pipe=n=>`${host}-${n}`;
  const ffmpeg=process.env.YGG_FFMPEG ?? 'ffmpeg';
  const preload=join(directory,'transport.mjs');
  // Our Windows CI sandbox denies loopback TCP connections. Exercise actual HTTP over private test pipes.
  await writeFile(preload,`import {Server} from 'node:http';\nconst listen=Server.prototype.listen;Server.prototype.listen=function(port,host,ready){return typeof port==='number' ? listen.call(this,process.env.YGG_TEST_PIPE+'-'+port,ready) : listen.apply(this,arguments);};`);
  await mkdir(adminDirectory);
  await writeFile(join(adminDirectory,'.env'),`YGG_FAMILY_CODE=${code}\n`);
  const binary=bundle ? join(bundle,'Server','runtime','node.exe') : process.execPath;
  const entry=bundle ? join(bundle,'Admin','server','admin.mjs') : resolve('server/admin.mjs');
  const guest=bundle ? join(bundle,'Server','server','public.mjs') : resolve('server/public.mjs');
  const start=()=>spawn(binary,['--import',pathToFileURL(preload).href,entry,'--no-browser'],{ windowsHide:true,
    stdio:['ignore','ignore','pipe'],env:{ ...process.env,YGG_ADMIN_DIR:adminDirectory,YGG_DATA_DIR:dataDirectory,YGG_PUBLIC_SCRIPT:guest,YGG_TEST_PIPE:host,YGG_FFMPEG:ffmpeg } });
  let controller=start(), stderr=''; controller.stderr.on('data',data=>{ stderr+=data.toString(); });
  try {
    let token;
    await until(async()=>{ const record=JSON.parse(await readFile(join(adminDirectory,'admin-access.json'),'utf8')); token=new URL(record.url).hash.slice(1); return true; });
    const admin=(path,data)=>call(pipe(adminPort),adminPort,path,{token,data});
    const publicSite=(path,options)=>call(pipe(port),port,path,options);
    const ok=async promise=>{ const response=await promise; assert.ok(response.code<300,`${response.code}: ${response.bytes.toString()}`); return response; };
    assert.equal((await call(pipe(adminPort),adminPort,'/api/status')).code,401);
    assert.equal((await admin('/assets/yggdrasil.svg')).code,200);
    const project=newProject(), first=addPerson(project), second=addPerson(project,first);
    project.people[0].birth={year:1910,month:3,day:3};project.people[1].birth={year:1937,month:2,day:1};
    project.people[0].names={given:'Анна'}; project.people[1].names={given:'Мария'}; autoLayout(project);
    const originalProject=join(directory,'Family.ygg'); await writeFile(originalProject,encode(project));
    await ok(admin('/api/import',{path:originalProject}));
    await ok(admin('/api/start',{}));
    await until(async()=> (await admin('/api/status')).json().phase==='running');
    assert.equal((await publicSite('/assets/yggdrasil.svg')).headers['content-type'],'image/svg+xml');
    assert.equal((await publicSite('/api/workspace')).code,401);
    assert.equal((await publicSite('/api/request-access',{data:{name:'Анна',code},origin:'https://example.org'})).code,403);
    assert.equal((await publicSite('/api/request-access',{data:{name:'Анна',code:'wrong'}})).code,403);
    async function member(name,id) {
      const response=await ok(publicSite('/api/request-access',{data:{name,code}}));
      const cookie=response.headers['set-cookie'][0].split(';')[0];
      assert.match(response.headers['set-cookie'][0],/HttpOnly/);
      assert.equal((await publicSite('/api/workspace',{cookie})).code,401);
      const pending=(await ok(admin('/api/sessions'))).json().sessions.find(row=>row.name===name&&row.status==='waiting');
      await ok(admin('/api/approve-session',{id:pending.id,person:id}));
      return cookie;
    }
    const a=await member('Анна',first), b=await member('Мария',second);
    const treeHtml=(await ok(publicSite('/tree',{cookie:a}))).bytes.toString();
    assert.match(treeHtml,/bridge\.js/);
    assert.match(treeHtml,/id="project-name">Family</);
    assert.equal((await publicSite('/admin.js',{cookie:a})).code,404);
    const metric = { schemaVersion:1, actions:{'tree.card':2}, metrics:{draws:3,drawMs:20} };
    const diagnostics = join(dataDirectory,'diagnostics');
    assert.equal((await publicSite('/api/diagnostics',{data:metric})).code,401);
    assert.equal((await publicSite('/api/diagnostics',{cookie:a,data:metric,origin:'https://example.test'})).code,403);
    assert.equal((await publicSite('/api/diagnostics',{cookie:a,data:{...metric,name:'ignored'}})).code,400);
    assert.equal((await publicSite('/api/diagnostics',{cookie:a,data:{...metric,actions:{ arbitrary:'private text' }}})).code,400);
    assert.equal((await publicSite('/api/diagnostics',{cookie:a,data:{...metric,actions:{ oversized:'x'.repeat(4500) }}})).code,413);
    await ok(publicSite('/api/diagnostics',{cookie:a,data:metric}));
    const [dayFile]=await readdir(diagnostics);
    assert.equal(JSON.parse((await readFile(join(diagnostics,dayFile),'utf8')).trim()).actions['tree.card'],2);
    assert.equal((await publicSite('/api/diagnostics',{cookie:a})).code,404);
    assert.equal((await publicSite('/data/diagnostics/'+dayFile,{cookie:a})).code,404);
    assert.equal((await publicSite('/dist/usage-log.js',{cookie:a})).code,404);
    assert.equal((await publicSite('/api/photos',{cookie:a,bytes:Buffer.from('<svg/>')})).code,415);
    const png=execFileSync(ffmpeg,['-v','error','-f','lavfi','-i','color=gold:s=32x32','-threads','1','-frames:v','1','-c:v','png','-f','image2pipe','pipe:1'],{windowsHide:true});
    const uploaded=(await ok(publicSite('/api/photos',{cookie:a,bytes:png}))).json();
    const original=`/api/media/${uploaded.id}/original`;
    const thumbnail=`/api/media/${uploaded.id}/thumbnail`;
    assert.equal((await publicSite(original,{cookie:b})).code,404);
    assert.equal((await publicSite(original)).code,401);
    assert.deepEqual((await ok(publicSite(original,{cookie:a}))).bytes,png);
    assert.equal((await ok(publicSite(uploaded.dataUrl,{cookie:a}))).headers['content-type'],'image/png');
    const small=await ok(publicSite(thumbnail,{cookie:a}));
    assert.equal(small.headers['content-type'],'image/webp');
    assert.ok(small.headers.etag);
    assert.equal((await publicSite(thumbnail,{cookie:a,etag:small.headers.etag})).code,304);
    assert.equal((await publicSite(thumbnail,{cookie:b,etag:small.headers.etag})).code,404);
    assert.equal((await publicSite(thumbnail,{etag:small.headers.etag})).code,401);
    async function propose(cookie,edit) {
      const {project,revision,pendingVersion}=(await ok(publicSite('/api/workspace',{cookie}))).json();
      edit(project);
      return (await ok(publicSite('/api/proposals',{cookie,data:{project,revision,pendingVersion}}))).json();
    }
    const animations=[];
    for(const motion of ['gif','webm']){
      const path=join(directory,'sample.'+motion);
      execFileSync(ffmpeg,['-v','error','-f','lavfi','-i','testsrc2=size=128x96:rate=5','-t','2','-threads','1',...(motion==='webm'?['-c:v','libvpx-vp9']:[]),path],{windowsHide:true});
      const bytes=await readFile(path);
      const {id}=(await ok(publicSite('/api/photos',{cookie:a,bytes}))).json();
      const url='/api/media/'+id+'/motion';
      assert.equal((await publicSite(url,{cookie:b})).code,404);
      animations.push({id,motion,url,bytes});
    }
    const documentImage=(await ok(publicSite('/api/photos',{cookie:a,bytes:png}))).json();
    const documentUrl='/api/media/'+documentImage.id+'/original';
    const archive={date:{month:6,year:1920,approximate:true},source:'https://example.org/archive'};
    const firstFrame={shape:'rounded',x:.26,y:.75,zoom:2.35};
    const firstSubmission=await propose(a,p=>{
      p.people[0].biography='Семейная запись';
      p.media.push({ id:uploaded.id,title:'Оригинал',caption:'',kind:'portrait',personIds:[first],authorIds:[] });
      for(const {id,motion} of animations)p.media.push({id,motion,title:motion,caption:'',kind:'portrait',personIds:[first],authorIds:[]});
      p.media.push({id:documentImage.id,title:'Письмо',caption:'Текст',kind:'document',personIds:[second],authorIds:[],archive});
      p.people[0].portraitId=uploaded.id;
      p.view.portraits={ [first]:firstFrame };
      p.view.treeAnimations=true;
    });
    assert.equal((await publicSite(documentUrl,{cookie:b})).code,404);
    await propose(b,p=>{ p.people[0].names.family='Лес'; });
    assert.equal((await ok(publicSite('/api/workspace',{cookie:b}))).json().project.people[0].biography,'');
    await ok(admin('/api/stop',{}));
    await until(async()=> (await admin('/api/status')).json().phase==='stopped');
    await ok(admin('/api/start',{}));
    await until(async()=> (await admin('/api/status')).json().phase==='running');
    assert.equal((await ok(publicSite('/api/session',{cookie:a}))).json().proposal,'pending');
    for (const row of (await ok(admin('/api/proposals'))).json()) await ok(admin('/api/decide',{ id:row.id,version:row.version,accept:true }));
    const published=(await ok(publicSite('/api/workspace',{cookie:b}))).json().project;
    assert.equal(published.people[0].names.family,'Лес'); assert.equal(published.people[0].biography,'Семейная запись');
    assert.notEqual(published.view.treeAnimations,true);
    assert.deepEqual(published.view.portraits[first],firstFrame);
    for(const {id,motion,url,bytes} of animations){
      assert.equal(published.media.find(m=>m.id===id).motion,motion);
      const response=await ok(publicSite(url,{cookie:b}));
      assert.deepEqual(response.bytes,bytes);
    }
    assert.deepEqual(published.media.find(m=>m.id===documentImage.id).archive,archive);
    assert.deepEqual((await ok(publicSite(documentUrl,{cookie:b}))).bytes,png);
    const download=await ok(publicSite(original,{cookie:b}));
    assert.deepEqual(download.bytes,png); assert.match(download.headers['content-disposition'],/^attachment/);

    const continueInSameTab=(submission,biography)=>publicSite('/api/proposals',{cookie:a,data:{
      revision:submission.revision,pendingVersion:submission.pendingVersion,
      project:{ ...submission.project,people:submission.project.people.map((p,i)=>i ? p : { ...p,biography }) }
    }});
    const rebased=(await ok(continueInSameTab(firstSubmission,'Дополненная запись'))).json();
    assert.equal(rebased.status,'pending');
    assert.equal(rebased.refreshRequired,true);
    assert.equal(rebased.pendingVersion,undefined);
    assert.equal(rebased.project.people[0].names.family,'Лес');
    assert.equal((await continueInSameTab(firstSubmission,'Правка из другого окна')).code,409);
    const pending=(await ok(publicSite('/api/workspace',{cookie:a}))).json();
    const approvePending=async()=>{
      const proposal=(await ok(admin('/api/proposals'))).json().find(p=>p.status==='pending');
      await ok(admin('/api/decide',{id:proposal.id,version:proposal.version,accept:true}));
    };
    const next=(await ok(admin('/api/proposals'))).json().find(p=>p.status==='pending');
    const review=(await ok(admin('/api/proposal?id='+next.id))).json();
    assert.deepEqual(review.changes.map(({before,after,conflict})=>({before,after,conflict})),[
      {before:'Семейная запись',after:'Дополненная запись',conflict:undefined}
    ]);
    await approvePending();
    const sameTab=(await ok(continueInSameTab(pending,'Продолжение после принятия'))).json();
    assert.equal(sameTab.status,'pending');
    assert.ok(sameTab.pendingVersion);
    assert.equal(sameTab.refreshRequired,undefined);
    await approvePending();
    await propose(b,p=>{ p.people[0].biography='Одновременная правка'; });
    await approvePending();
    assert.equal((await continueInSameTab(sameTab,'Конфликтующая правка')).code,409);
    const actual=(await ok(publicSite('/api/workspace',{cookie:a}))).json();
    assert.equal(actual.pendingVersion,null);
    assert.equal(actual.project.people[0].biography,'Одновременная правка');

    const nextFrame={...firstFrame,zoom:3.6};
    const frameOnly=await propose(a,p=>{ p.view.portraits[first]=nextFrame; p.view.camera.zoom=2; });
    assert.deepEqual(frameOnly.project.view.portraits[first],nextFrame);
    const frameRow=(await ok(admin('/api/proposals'))).json().find(p=>p.status==='pending');
    const frameReview=(await ok(admin('/api/proposal?id='+frameRow.id))).json();
    assert.equal(frameReview.changes.length,1);
    assert.match(frameReview.changes[0].path,/Кадрирование аватарки/);
    await approvePending();
    const otherDevice=(await ok(publicSite('/api/workspace',{cookie:b}))).json().project;
    assert.deepEqual(otherDevice.view.portraits[first],nextFrame);
    assert.equal(otherDevice.view.camera.zoom,published.view.camera.zoom);
    await propose(b,p=>{ p.view=undefined; p.people[1].biography='Правка из старой вкладки'; });
    await approvePending();
    assert.deepEqual((await ok(publicSite('/api/workspace',{cookie:a}))).json().project.view.portraits[first],nextFrame);
    await propose(a,p=>{ p.view.portraits[first]={...nextFrame,x:.1}; });
    await propose(b,p=>{ p.view.portraits[first]={...nextFrame,x:.9}; });
    await approvePending();
    const conflictingFrame=(await ok(admin('/api/proposals'))).json().find(p=>p.status==='pending');
    assert.equal((await admin('/api/decide',{id:conflictingFrame.id,version:conflictingFrame.version,accept:true})).code,409);
    await ok(admin('/api/decide',{id:conflictingFrame.id,version:conflictingFrame.version,accept:false}));

    await propose(a,p=>{ p.people[0].names.given='Черновик'; });
    const row=(await ok(admin('/api/proposals'))).json().find(row=>row.status==='pending');
    await ok(admin('/api/decide',{ id:row.id,version:row.version,accept:false }));
    assert.equal((await ok(publicSite('/api/workspace',{cookie:a}))).json().project.people[0].names.given,'Анна');
    if (process.env.YGG_VERIFY_BROWSER) {
      const {chromium}=await import('playwright');
      const browser=await chromium.launch({ channel:'chrome',headless:true });
      try {
        const page=await browser.newPage({viewport:{width:1400,height:850}}), errors=[];
        page.on('pageerror',error=>errors.push(error.message));
        const profile=(await ok(publicSite('/api/session',{cookie:a}))).json().profile;
        const oldFrame={...nextFrame,zoom:4.2};
        await page.addInitScript(({key,person,frame})=>{
          if (sessionStorage.getItem('fixture-seeded')) return;
          sessionStorage.setItem('fixture-seeded','1');
          localStorage.setItem(key,JSON.stringify({schemaVersion:1,view:{portraits:{[person]:frame}}}));
        },{key:`ygg-web-v1:${profile}:${project.id}`,person:first,frame:oldFrame});
        let queue=Promise.resolve();
        const routeTree=target=>target.route(`http://127.0.0.1:${port}/**`,async route=>{
          const req=route.request(), url=new URL(req.url()), data=req.postData();
          const transfer=queue.then(async()=>{
            const response=await publicSite(url.pathname+url.search,{ cookie:a,method:req.method(),data:data ? JSON.parse(data) : undefined });
            const headers=Object.fromEntries(Object.entries(response.headers).filter(([key,value])=>typeof value==='string' && !['connection','transfer-encoding'].includes(key)));
            await route.fulfill({status:response.code,headers,body:response.bytes});
          });
          queue=transfer.catch(async error=>{ errors.push(`${url.pathname}: ${error.message}`); await route.abort().catch(()=>{}); });
          await queue;
        });
        await routeTree(page);
        await page.goto(`http://127.0.0.1:${port}/tree`);
        await page.locator('#person-heading').filter({hasText:'Анна'}).waitFor({timeout:8000});
        assert.equal(await page.locator('#project-name').innerText(),'Family');
        await page.locator('#book').click();
        await page.getByLabel('Оформление книги').selectOption('news');
        await page.locator('.newspaper .live-photo:has(video) button').click({timeout:4000});
        await page.waitForFunction(()=>document.querySelector('.newspaper video')?.currentTime>0.05,null,{timeout:5000});
        await page.locator('#dialog-close').click();
        await page.locator('#tree-search').click();
        await page.getByRole('searchbox',{name:'Поиск карточки'}).fill('Личное имя в запросе');
        await page.locator('#dialog-close').click();
        await page.locator('#preferences').click();
        assert.equal(await page.locator('#usage-collection').isChecked(),true);
        assert.equal(await page.locator('#usage-export').count(),0);
        const sent=page.waitForResponse(response=>response.url().endsWith('/api/diagnostics'));
        await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')));
        assert.equal((await sent).status(),200);
        const history=await readFile(join(diagnostics,dayFile),'utf8');
        assert.doesNotMatch(history,/Личное имя|Анна|Мария|Борис/);
        const usage=JSON.parse(history.trim().split('\n').at(-1));
        assert.ok(usage.actions['tree-search']>0);
        assert.ok(usage.metrics.draws>0);
        await page.locator('#usage-collection').uncheck();
        await page.locator('#preferences').click();
        const phone=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1});
        phone.setDefaultTimeout(5000);
        phone.on('pageerror',error=>errors.push(error.message));
        await routeTree(phone);
        await phone.goto(page.url());
        await phone.locator('body.family-mobile.viewing').waitFor();
        await phone.locator('#save-state').filter({hasText:'Проект открыт'}).waitFor({state:'attached'});
        await phone.waitForFunction(() => {
          const tree=document.querySelector('#canvas').getBoundingClientRect();
          const snow=document.querySelector('#holiday-snowfall').getBoundingClientRect();
          return tree.x===snow.x && tree.y===snow.y && tree.width===snow.width && tree.height===snow.height;
        });
        const tapFirstCard=async()=>{
          await phone.screenshot({path:'artifacts/011-mobile-tap.png'});
          const b=await phone.locator('#canvas').boundingBox();
          await phone.touchscreen.tap(b.x+b.width/2,b.y+b.height*.30);
          assert.equal(await phone.locator('#family-mobile-sheet').isVisible(),false);
        };
        await tapFirstCard();
        await phone.locator('#card-biography').waitFor();
        await phone.screenshot({path:'artifacts/094-phone.png'});
        await phone.locator('#card-biography').tap();
        assert.equal(await phone.getByRole('button',{name:'Редактировать биографию'}).count(),0);
        await phone.locator('#dialog-close').tap();
        await phone.locator('#filter [data-filter="blood"]').click();
        assert.equal(await phone.locator('#filter [data-filter="blood"]').getAttribute('aria-pressed'),'true');
        await phone.locator('#tree-search').tap();
        await phone.locator('.person-result').filter({hasText:'Мария'}).first().tap();
        assert.equal(await phone.locator('#filter [data-filter="blood"]').getAttribute('aria-pressed'),'true');
        await phone.locator('#filter [data-filter="blood"]').click();
        assert.equal(await phone.locator('#filter [data-filter="blood"]').getAttribute('aria-pressed'),'true');

        await phone.locator('#timeline').tap();
        assert.equal(await phone.getByText('Добавить событие',{exact:true}).count(),0);
        await phone.locator('#dialog-close').tap();
        await phone.locator('#book').tap();
        await phone.locator('.book-pages h1').waitFor();
        await phone.locator('#dialog-close').tap();
        await phone.locator('#gallery').tap();
        assert.equal(await phone.locator('#dialog-body .person-picker').count(),0);
        await phone.locator('.gallery-bar select').selectOption('document');
        assert.equal(await phone.locator('.media-grid article').count(),1);
        await phone.locator('.media-grid .image-button').first().tap();
        await phone.getByText('Показать оригинал',{exact:true}).tap();
        await phone.waitForFunction(()=>{const img=document.querySelector('.image-viewport img');return img?.src.startsWith('blob:') && img.naturalWidth>0;});
        await phone.locator('#dialog-close').tap();
        await phone.locator('.gallery-bar select').selectOption('');
        await phone.locator('#gallery-query').fill('анна');
        await phone.locator('.gallery-matches button').first().waitFor();
        await phone.screenshot({path:'artifacts/094-gallery.png'});
        await phone.locator('#gallery-query').fill('zzzzxyz');
        assert.equal(await phone.locator('.media-grid article').count(),0);
        await phone.locator('#dialog-close').tap();
        await phone.locator('#show-stats').tap();
        await phone.screenshot({path:'artifacts/094-stats.png'});
        await phone.locator('#close-stats').tap();
        await phone.locator('#mobile-mode').tap();
        await tapFirstCard();
        await phone.locator('#mobile-person').tap();
        await phone.locator('#given').waitFor();
        await phone.screenshot({path:'artifacts/094-edit.png'});
        await phone.getByRole('button',{name:'Готово',exact:true}).tap();
        await phone.locator('#mobile-mode').tap();
        await phone.setViewportSize({width:320,height:650});
        await phone.screenshot({path:'artifacts/094-small.png'});
        await phone.setViewportSize({width:844,height:390});
        await phone.screenshot({path:'artifacts/094-landscape.png'});
        await phone.getByRole('button',{name:'Меню',exact:true}).tap();
        await phone.locator('#birth-map').tap();
        await phone.locator('.atlas').waitFor();
        await phone.locator('#dialog-close').tap();
        await phone.setViewportSize({width:390,height:844});
        await phone.getByRole('button',{name:'Меню',exact:true}).tap();
        await phone.locator('#preferences').tap();
        await phone.locator('#jump-relatives').check();
        await phone.locator('#close-preferences').tap();
        assert.ok(await phone.locator('#family-mobile-sheet .relative-jump').count());
        await phone.locator('#family-mobile-sheet .relative-jump').first().tap();
        await phone.locator('#family-mobile-sheet').waitFor({state:'hidden'});
        await phone.getByRole('button',{name:'Меню',exact:true}).tap();
        await phone.locator('#preferences').tap();
        await phone.locator('#compact-filters').check();
        await phone.locator('#fan-mode').tap();
        await phone.locator('#close-preferences').tap();
        await phone.locator('#family-mobile-sheet .relative-jump').first().tap();
        await phone.locator('#filter.compact [data-filter=fan]').tap();
        await phone.locator('.ancestor-fan circle').waitFor();
        await phone.screenshot({path:'artifacts/rc-phone-fan.png'});
        await phone.getByText('К дереву',{exact:true}).tap();
        await phone.locator('#filter.compact [data-filter=fan]').tap();
        await phone.locator('#dialog-close').tap();
        await phone.locator('#filter [data-filter=all]').tap();
        await phone.waitForFunction(()=>getComputedStyle(document.querySelector('[data-filter=all]')).backgroundColor==='rgb(224, 191, 88)');
        await phone.screenshot({path:'artifacts/rc-phone-tree.png'});
        await phone.locator('#show-stats').tap();
        await phone.locator('#parent-density').tap();
        await phone.locator('#parent-style').selectOption('histogram');
        await phone.locator('#parent-chart rect[data-count]').tap({position:{x:10,y:2}});
        await phone.locator('.point-value').waitFor();
        await phone.screenshot({path:'artifacts/rc-phone-age.png'});
        await phone.locator('#dialog-close').tap();
        await phone.locator('#open-names').tap();
        assert.equal(await phone.locator('#name-columns button').count(),2);
        await phone.close();
        await page.locator('#preferences').click();
        await page.locator('#fan-mode').click();
        await page.locator('#preferences').click();
        await page.locator('#filter [data-filter=fan]').click();
        await page.locator('.ancestor-fan circle').waitFor();
        await page.locator('#dialog-close').click();
        await page.locator('#preferences').click();await page.locator('#fan-mode').uncheck();
        await page.locator('#preferences').click();
        await page.locator('#show-stats').click();
        await page.locator('#open-calendar').click();
        await page.locator('.calendar-chart circle').first().hover();
        await page.locator('.point-value').waitFor({timeout:3000});
        await page.locator('#dialog-close').click();await page.locator('#close-stats').click();
        await page.locator('#preferences').click(); await page.locator('#view-mode').check(); await page.locator('#preferences').click();
        assert.equal(await page.locator('.inspector').isVisible(),false);
        assert.equal(await page.locator('.tools > button:visible').count(),5);
        await page.locator('#canvas').focus();
        for(const key of ['n','F2','Enter','Tab']) await page.keyboard.press(key);
        assert.equal(await page.locator('#quick-editor').isVisible(),false);
        assert.equal(await page.locator('#count').innerText(),'2 чел. · 2 на холсте');
        await page.locator('#preferences').click(); await page.locator('#view-mode').uncheck(); await page.locator('#preferences').click();
        const openCrop=async()=>{ await page.locator('#person-gallery').click(); await page.locator('#frame-portrait').click(); };
        await openCrop();
        assert.equal(await page.locator('#portrait-zoom').inputValue(),String(nextFrame.zoom));
        await page.locator('#dialog-close').click();
        assert.equal(await page.locator('#save').evaluate(button=>getComputedStyle(button).borderTopStyle),'dashed');
        await page.locator('#preferences').click();
        await page.locator('#holiday-hats').uncheck();
        assert.equal(await page.locator('#holiday-logo').isVisible(),false);
        assert.equal(await page.locator('#holiday-snow').isChecked(),true);
        await page.locator('#holiday-snow').uncheck();
        await page.locator('#preferences').click();
        await page.locator('#preferences').click(); await page.locator('#tree-animations').check(); await page.locator('#preferences').click();
        await page.reload(); await page.locator('#person-heading').filter({hasText:'Анна'}).waitFor();
        await page.locator('#preferences').click();
        assert.equal(await page.locator('#tree-animations').isChecked(),true);
        assert.equal(await page.locator('#holiday-hats').isChecked(),false);
        assert.equal(await page.locator('#holiday-snow').isChecked(),false);
        await page.locator('#preferences').click();
        await page.getByRole('button',{name:'Восстановить местное кадрирование'}).click();
        await openCrop();
        assert.equal(await page.locator('#portrait-zoom').inputValue(),String(oldFrame.zoom));
        await page.locator('#dialog-close').click();
        await page.locator('#edit-biography').click();
        await page.getByRole('button',{name:'＋ Вкладка'}).click();
        await page.getByLabel('Название вкладки').fill('Архивная запись');
        await page.getByLabel('Источник',{exact:true}).fill('Письмо');
        await page.getByLabel('Автор',{exact:true}).selectOption(second);
        await page.getByRole('button',{name:'Создать вкладку'}).click();
        await page.locator('#biography-sheet').fill('Запись из архива');
        await page.getByRole('button',{name:'Готово',exact:true}).click();
        const archiveTab=page.getByRole('tab',{name:'Архивная запись'});
        assert.ok(await archiveTab.evaluate(button=>button.style.getPropertyValue('--tab-color')));
        await archiveTab.press('ArrowLeft');
        assert.equal(await page.getByRole('tab',{name:'Основная'}).getAttribute('aria-selected'),'true');
        await page.getByRole('tab',{name:'Основная'}).press('ArrowRight');
        assert.equal(await archiveTab.getAttribute('aria-selected'),'true');
        assert.equal(await page.locator('#biography-tab-panel .markdown-preview').innerText(),'Запись из архива');
        await page.locator('#dialog-close').click();
        await page.locator('#life-events').click();
        await page.getByText('Добавить событие',{exact:true}).click();
        await page.getByLabel('Событие',{exact:true}).fill('Переезд');
        await page.locator('#dialog-body input[aria-label="Дата"]').fill('~1982');
        await page.getByText('Сохранить событие',{exact:true}).click();
        await page.locator('.history-list').filter({hasText:'Переезд'}).waitFor();
        await page.locator('#dialog-close').click();
        await page.locator('#given').fill('Анна из браузера'); await page.locator('#given').press('Tab');
        assert.equal(await page.locator('#save').evaluate(button=>getComputedStyle(button).borderTopStyle),'solid');
        await page.locator('#save').click();
        await page.locator('#family-proposal-status').filter({hasText:'Правки ждут подтверждения'}).waitFor();
        assert.equal(await page.locator('.project-title #family-proposal-status').count(),1);
        assert.deepEqual((await ok(publicSite('/api/workspace',{cookie:a}))).json().project.view.portraits[first],oldFrame);
        await page.locator('#given').fill('Анна, следующая правка'); await page.locator('#given').press('Tab');
        await approvePending();
        await page.locator('#family-proposal-status').filter({hasText:'Предыдущие правки приняты'}).waitFor();
        await page.locator('#save').click();
        await page.locator('#family-proposal-status').filter({hasText:'Правки ждут подтверждения'}).waitFor();
        assert.equal((await ok(publicSite('/api/workspace',{cookie:a}))).json().project.people[0].names.given,'Анна, следующая правка');
        await approvePending();
        await page.reload();
        await page.locator('#person-heading').filter({hasText:'Анна, следующая правка'}).waitFor();
        assert.deepEqual((await ok(publicSite('/api/workspace',{cookie:a}))).json().project.people[0].events[0].date,{year:1982,approximate:true});
        const savedTab=(await ok(publicSite('/api/workspace',{cookie:a}))).json().project.people[0].biographyTabs[0];
        assert.deepEqual({ ...savedTab,id:undefined,history:undefined },
          { id:undefined,history:undefined,title:'Архивная запись',authorId:second,source:'Письмо',text:'Запись из архива' });
        await page.locator('#species-details summary').click();
        await page.locator('#create-pet').click();
        await page.locator('#given').fill('Барсик'); await page.locator('#given').press('Tab');
        await page.locator('#new-species').fill('Кот'); await page.locator('#add-species').click();
        await page.locator('#new-race').fill('Британская'); await page.locator('#add-race').click();
        await page.locator('#edit-pet-owners').click();
        await page.getByLabel('Добавить прошлого владельца',{exact:true}).selectOption(second);
        await page.getByRole('button',{name:'Добавить в список',exact:true}).click();
        await page.getByRole('button',{name:'Сохранить',exact:true}).click();
        await page.locator('#filter [data-filter="pets"]').click();
        assert.equal(await page.locator('#count').innerText(),'2 чел. · 2 на холсте');
        assert.equal(await page.locator('#pet-count').innerText(),'Питомцы: 1 · 1 на холсте');
        await page.locator('#show-stats').click();
        await page.locator('#stats-species').selectOption({label:'Кот'});
        await page.locator('#stats-race').selectOption({label:'Британская'});
        await page.locator('#stats-scope').filter({hasText:'1 чел.'}).waitFor();
        await page.locator('#close-stats').click();
        await page.locator('#save').click();
        await page.locator('#family-proposal-status').filter({hasText:'Правки ждут подтверждения'}).waitFor();
        const draft=(await ok(publicSite('/api/workspace',{cookie:a}))).json().project;
        const pet=draft.people.find(person=>person.names.given==='Барсик');
        assert.deepEqual(pet.pet,{activeOwnerId:first,previousOwnerIds:[second]});
        assert.equal(draft.races.find(race=>race.id===pet.raceId).name,'Британская');
        await page.locator('#tree-search').click();
        await page.getByRole('searchbox',{name:'Поиск карточки'}).fill('Анна');
        await page.locator('.person-result').filter({hasText:'Анна'}).click();
        await page.locator('#tree-search').click();
        await page.getByRole('searchbox',{name:'Поиск карточки'}).fill('Барсик');
        await page.locator('.person-result').filter({hasText:'Барсик'}).click();
        if (!(await page.locator('#parents-details').evaluate(el=>el.open))) await page.locator('#parents-details summary').click();
        await page.locator('#change-secondary').click();
        const card=page.locator('#parent-recent-cards .relative-card').filter({hasText:'Анна'});
        await card.waitFor();
        assert.equal(await card.locator('canvas').count(),1);
        assert.equal(await page.locator('#parent-recent-cards .relative-card').filter({hasText:'Барсик'}).count(),0);
        await page.locator('#dialog-close').click();
        assert.deepEqual(errors,[]);
      } finally { await browser.close(); }
    }
    await ok(admin('/api/stop',{}));
    await until(async()=> (await admin('/api/status')).json().phase==='stopped');
    if(process.env.YGG_SYNTHETIC_MEDIA){
      const path=resolve('artifacts',process.env.YGG_SYNTHETIC_MEDIA,'project.ygg');
      assert.match(process.env.YGG_SYNTHETIC_MEDIA,/^archive-\d+$/);
      await ok(admin('/api/import',{path}));
      const files=await readdir(join(dataDirectory,'photos'));
      const originals=await Promise.all(files.filter(f=>f.endsWith('.original')).map(f=>readFile(join(dataDirectory,'photos',f))));
      for(const ext of ['gif','webm']){
        const input=await readFile(join('artifacts',process.env.YGG_SYNTHETIC_MEDIA,'demo.'+ext));
        assert.ok(originals.some(x=>x.equals(input)));
      }
    }
    assert.match((await ok(admin('/api/log'))).json().log,/Сервер остановлен/);
  } catch (error) { if (stderr) console.error(stderr); throw error; }
  finally {
    if (controller.exitCode===null) {
      const ended=new Promise(resolve=>controller.once('exit',resolve)); controller.kill(); await ended;
    }
    await rm(directory,{recursive:true,force:true,maxRetries:4,retryDelay:75});
  }
});
