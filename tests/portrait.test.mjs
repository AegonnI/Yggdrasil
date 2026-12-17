import test from 'node:test';
import assert from 'node:assert/strict';
import { newProject, addPerson, assignSecondaryParent, bloodScore, bloodScores, setPortrait, deletePerson } from '../dist/domain.js';
import { cropRectangle, defaultPortraitFrame } from '../dist/portrait.js';
import { encode, decode } from '../dist/persistence.js';
test('ancestry membership: all direct ancestors 100, full sibling 100, cousin 50, outsider 0',()=>{
 const p=newProject(),grandpa=addPerson(p),grandma=addPerson(p),father=addPerson(p,grandpa),uncle=addPerson(p,grandpa),mother=addPerson(p),aunt=addPerson(p),me=addPerson(p,father),sibling=addPerson(p,father),cousin=addPerson(p,uncle),child=addPerson(p,me),stranger=addPerson(p);
 assignSecondaryParent(p,father,grandma);assignSecondaryParent(p,uncle,grandma);assignSecondaryParent(p,me,mother);assignSecondaryParent(p,sibling,mother);assignSecondaryParent(p,cousin,aunt);assignSecondaryParent(p,child,stranger);
 const scores=bloodScores(p,me);
 for(const id of [me,father,mother,grandpa,grandma,sibling,uncle])assert.equal(scores.get(id),100);
 assert.equal(scores.get(cousin),50);assert.equal(scores.get(child),50);assert.equal(scores.get(aunt),0);assert.equal(scores.get(stranger),0);
 const half=addPerson(p,father);assignSecondaryParent(p,half,stranger);assert.equal(bloodScore(p,me,half),50);
 const next=addPerson(p,cousin);assert.equal(bloodScore(p,me,next),25);
 p.view.filter='all';assert.equal(bloodScore(p,me,cousin),50);p.people.reverse();assert.equal(bloodScore(p,me,cousin),50);
});
test('portrait geometry bounds, zoom and default frame do not modify source',()=>{
 assert.deepEqual(cropRectangle(400,800),{x:0,y:200,size:400});
 assert.deepEqual(cropRectangle(400,800,{shape:'circle',x:1,y:0,zoom:2}),{x:200,y:0,size:200});
 for(const w of [400,800])for(const h of [400,800])for(const zoom of [1,2,5,32])for(const x of [0,.5,1])for(const y of [0,.5,1]){const r=cropRectangle(w,h,{shape:'rounded',x,y,zoom});assert.ok(r.x>=0&&r.y>=0&&r.x+r.size<=w&&r.y+r.size<=h);}
 assert.equal(defaultPortraitFrame().shape,'rounded');
});
test('independent portrait crops round trip in v5, reject invalid values, clear on photo replacement/removal',()=>{
 const p=newProject(),a=addPerson(p),b=addPerson(p),dataUrl='data:image/png;base64,AAAA';
 p.media.push({id:'photo',dataUrl,title:'',caption:'',kind:'portrait',personIds:[a,b],authorIds:[]},{id:'other',dataUrl,title:'',caption:'',kind:'portrait',personIds:[a],authorIds:[]});setPortrait(p,a,'photo');setPortrait(p,b,'photo');
 p.view.portraits={[a]:{shape:'circle',x:.2,y:.8,zoom:2},[b]:{shape:'rounded',x:.7,y:.3,zoom:32}};
 assert.deepEqual(decode(encode(p)).project,p);assert.equal(p.media[0].dataUrl,dataUrl);
 for(const [key,value] of [['zoom',0],['zoom',33],['x',-1],['y',2],['shape','square']]){const bad=structuredClone(p);bad.view.portraits[a][key]=value;assert.throws(()=>encode(bad));}
 setPortrait(p,a,'other');assert.equal(p.view.portraits[a],undefined);assert.ok(p.view.portraits[b]);setPortrait(p,b);assert.equal(p.view.portraits[b],undefined);encode(p);
 setPortrait(p,a,'photo');p.view.portraits[a]=defaultPortraitFrame();deletePerson(p,a);assert.equal(p.view.portraits[a],undefined);encode(p);
});
