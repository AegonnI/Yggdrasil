import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { launchTestApp } from './electron-test.mjs';
import { newProject, addPerson, visiblePeople } from '../dist/domain.js';
import { autoLayout, recordSiblingDrop } from '../dist/layout.js';
import { edgePaths } from '../dist/edges.js';
import { encode } from '../dist/persistence.js';

const dir = await mkdtemp(resolve('artifacts/scale-'));
for (const exe of process.argv.slice(2).length ? process.argv.slice(2) : ['dev']) {
  const app = await launchTestApp({ packaged: exe === 'dev' ? undefined : exe });
  try {
    const page = await app.firstWindow();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    for (const n of [12,500,1000,4000]) {
      const p = newProject();
      for (let i=0;i<n;i++) {
        addPerson(p,i ? p.people[Math.floor((i-1)/(n===500?8:3))].id : undefined);
        if (i%5) p.people[i].names.given='Имя'+i;
      }
      Object.assign(p.people.at(-1),{names:{given:'Фёдор',family:'Лесной',suffix:'IV'},suffixMode:'manual',birth:{year:1987}});
      const time = fn => {const t=performance.now();fn();return +(performance.now()-t).toFixed(2);};
      const layout=time(()=>autoLayout(p,true));
      const edges=time(()=>assert.equal(edgePaths(p,visiblePeople(p)).length,n-1));
      const copy=structuredClone(p);
      copy.view.nodes[copy.people[1].id].x=1e7;
      const drop=time(()=>assert.ok(recordSiblingDrop(copy,copy.people[1].id)));
      assert.deepEqual(copy.relationships,p.relationships);
      const file=join(dir,p.id+'.ygg');
      await writeFile(file,encode(p),{flag:'wx'});
      await app.evaluate(({dialog},path)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[path]});},file);
      await page.locator('#open').click();
      await page.locator('#open-other').click();
      await page.waitForFunction(n=>document.querySelector('#count').textContent.startsWith(n+' чел.'),n);
      await page.locator('#tree-search').click();
      const samples=await page.evaluate(()=>{
        const input=document.querySelector('dialog[open] input[type=search]');
        return ['xyz','xyzz','xyzzz','федор лесной','ФЁДОР IV','1987','карточка 1 (',''].map(value=>{
          input.value=value;
          const start=performance.now();
          input.dispatchEvent(new Event('input'));
          return [+(performance.now()-start).toFixed(2),document.querySelectorAll('dialog[open] .person-result').length];
        });
      });
      console.log(JSON.stringify({version:exe==='dev'?'dev':'exe',n,layout,edges,drop,samples}));
      assert.deepEqual(samples.map(x=>x[1]),[0,0,0,1,1,n>1987?2:1,1,Math.min(300,n)]);
      await page.keyboard.press('Escape');
    }
    assert.deepEqual(errors,[]);
  } finally {await app.close();}
}
