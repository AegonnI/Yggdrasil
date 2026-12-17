import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { newProject, addPerson, assignSecondaryParent, assignPrimaryParent, parent, secondaryParent, visiblePeople, bloodScore, deletePerson } from '../dist/domain.js';
import { encode, decode } from '../dist/persistence.js';
import { autoLayout } from '../dist/layout.js';
import { statistics, parentAgeDensity } from '../dist/statistics.js';
import { markdown } from '../dist/markdown.js';
import { edgePaths, distanceToEdge } from '../dist/edges.js';
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aS1cAAAAASUVORK5CYII=';
test('v4 migration retains source and extensions, validates media and marriage references', async () => {
  const bytes = await readFile(new URL('./fixtures/v4.json', import.meta.url), 'utf8'); const { project:p, migrated } = decode(bytes);
  assert.ok(migrated); assert.equal(p.schemaVersion, 7); assert.deepEqual(p.media, []); assert.deepEqual(p.marriages, []);
  const [a,b] = p.people; p.media.push({id:'image', dataUrl:png,title:'Семья',caption:`[Человек](person:${a.id})`,personIds:[a.id],authorIds:[b.id],kind:'portrait'}); a.portraitId='image';
  p.marriages.push({id:'m',partnerIds:[a.id,b.id],start:{year:1900},end:{year:1910}}); p.marriages.push({id:'m2',partnerIds:[a.id,b.id],start:{year:1920}});
  assert.deepEqual(decode(encode(p)).project,p);
  const invalid=structuredClone(p); invalid.media[0].dataUrl='data:text/html;base64,AAAA';assert.throws(()=>encode(invalid));
  invalid.media[0].dataUrl=png;invalid.marriages[0].partnerIds[1]=a.id;assert.throws(()=>encode(invalid));
  deletePerson(p,a.id);assert.equal(p.marriages.length,0);assert.deepEqual(p.media[0].personIds,[]);assert.equal(p.media[0].caption,'Человек');encode(p);
});
test('large image payloads and formats beyond PNG, JPEG and WebP survive save and reopen', () => {
  const p = newProject();
  const dataUrl = 'data:image/bmp;base64,' + 'AAAA'.repeat(4_000_001);
  p.media.push({ id:'scan', dataUrl, title:'scan.bmp', caption:'', kind:'portrait', personIds:[], authorIds:[] });
  assert.equal(decode(encode(p)).project.media[0].dataUrl, dataUrl);
});
test('primary replacement swaps secondary without cycles, preserves house and cleans manual order',()=>{
  const p=newProject(),a=addPerson(p),b=addPerson(p),c=addPerson(p,a),d=addPerson(p,c),e=addPerson(p);
  assignSecondaryParent(p,c,b);assignPrimaryParent(p,c,b);assert.equal(parent(p,c),b);assert.equal(secondaryParent(p,c),a);
  assert.throws(()=>assignPrimaryParent(p,c,d));p.view.childOrder[b]=[c];assignPrimaryParent(p,c,e);assert.deepEqual(p.view.childOrder[b],[]);assert.equal(secondaryParent(p,c),a);encode(p);
});
test('blood projection excludes spouses and maternal relatives from father focus; custom scores',()=>{
  const p=newProject(),father=addPerson(p),mother=addPerson(p),me=addPerson(p,father),sister=addPerson(p,father),husband=addPerson(p),nephew=addPerson(p,sister),grandma=addPerson(p);
  assignSecondaryParent(p,me,mother);assignSecondaryParent(p,sister,mother);assignSecondaryParent(p,nephew,husband);assignPrimaryParent(p,mother,grandma);
  p.view.filter='blood';p.view.focusId=me;assert.ok(visiblePeople(p).has(nephew));assert.ok(!visiblePeople(p).has(husband));
  assert.equal(bloodScore(p,me,sister),100);assert.equal(bloodScore(p,me,father),100);assert.equal(bloodScore(p,me,mother),100);assert.equal(bloodScore(p,me,nephew),50);
  p.view.focusId=father;assert.ok(!visiblePeople(p).has(mother));assert.ok(!visiblePeople(p).has(grandma));assert.ok(visiblePeople(p).has(me));
});
test('descendants retain birth ordering across house boundaries',()=>{
  const p=newProject(),root=addPerson(p),young=addPerson(p,root),old=addPerson(p,root),middle=addPerson(p,root);
  p.houses.push({id:'a',name:'A',color:'#ffffff'},{id:'b',name:'B',color:'#eeeeee'});
  p.people[0].houseId='a';p.people[1].birth={year:2000};p.people[1].houseId='a';p.people[2].birth={year:1980};p.people[2].houseId='b';p.people[3].birth={year:1990};
  p.view.filter='descendants';p.view.focusId=root;autoLayout(p);assert.ok(p.view.nodes[old].x<p.view.nodes[middle].x);assert.ok(p.view.nodes[middle].x<p.view.nodes[young].x);
});
test('age drilldowns match standard deviation and density includes all children and both parents',()=>{
  const p=newProject(),a=addPerson(p),b=addPerson(p),c=addPerson(p,a),d=addPerson(p,a);assignSecondaryParent(p,c,b);assignSecondaryParent(p,d,b);
  for(const [i,year] of [1970,1972,2000,2005].entries())p.people[i].birth={year,month:1,day:1};
  p.people[0].lifeStatus='dead';p.people[0].death={year:2020,month:1,day:1};p.people[1].lifeStatus='dead';p.people[1].death={year:2012,month:1,day:1};p.people[0].names.given='A';p.people[1].names.given='A';
  const s=statistics(p);assert.equal(s.standardDeviation,5);assert.deepEqual(s.names[0].ids,[a,b]);assert.equal(s.ageRows.length,2);
  const density=parentAgeDensity(p);assert.equal(density.samples.length,4);assert.deepEqual(density.samples.map(x=>x.age).sort((a,b)=>a-b),[28,30,33,35]);
  delete p.people[2].birth.year;assert.equal(parentAgeDensity(p).excluded,2);
  p.view.filter='descendants';p.view.focusId=a;assert.equal(parentAgeDensity(p).total,2);
});
test('markdown escapes executable HTML and edge hit geometry uses visible side ports',()=>{
  const html=markdown('# Заголовок\n**жирный**\n<script>alert(1)</script>\n[x](javascript:alert(1))');assert.ok(html.includes('<h1>'));assert.ok(!html.includes('<script>'));assert.ok(!html.includes('href='));
  const p=newProject(),a=addPerson(p),b=addPerson(p,a);autoLayout(p);p.marriages.push({id:'m',partnerIds:[a,b]});const edges=edgePaths(p,visiblePeople(p));assert.equal(edges.length,2);
  assert.equal(distanceToEdge(...edges[0].points[0],edges[0]),0);assert.equal(edges[1].points[0][1],p.view.nodes[a].y+36);assert.equal(edgePaths(p,new Set([a])).length,0);
});
