import test from 'node:test';
import assert from 'node:assert/strict';
import { newProject, addPerson, assignSecondaryParent, visiblePeople, deletePerson } from '../dist/domain.js';
import { familyCompleteness } from '../dist/statistics.js';
import { decode, encode } from '../dist/persistence.js';
import { markdown } from '../dist/markdown.js';

test('review candidates use recorded parent pairs and never assume a spouse is a parent', () => {
  const p = newProject(), a = addPerson(p), b = addPerson(p), c = addPerson(p);
  const x = addPerson(p, a), y = addPerson(p, a);
  p.marriages.push({ id: 'm', partnerIds: [a, b] });
  assignSecondaryParent(p, y, c);
  assert.deepEqual(familyCompleteness(p), { missingParent: new Set([x]), missingMarriage: new Set([a,c]) });
  assignSecondaryParent(p, x, b);
  assert.equal(familyCompleteness(p).missingParent.size, 0);
});

test('both house list modes intersect nearest family including grandchildren', () => {
  const p = newProject(), a = addPerson(p), b = addPerson(p, a), grandchild = addPerson(p,b), stranger = addPerson(p);
  p.houses.push({id:'h', name:'Дом', color:'#ff0000'});
  for (const person of p.people) if ([grandchild,stranger].includes(person.id)) person.houseId = 'h';
  Object.assign(p.view,{filter:'family',focusId:a,houseFilter:{mode:'include',ids:['h']}});
  assert.deepEqual(visiblePeople(p), new Set([grandchild]));
  p.view.houseFilter.mode = 'exclude';
  assert.deepEqual(visiblePeople(p),new Set([a,b]));
});

test('image labels, biography revisions and reduced crop survive saving; removed people lose markers', () => {
  const p = newProject(), id = addPerson(p);
  p.people[0].biographyHistory = ['earlier'];
  p.media.push({id:'img',title:'scan.png',caption:'',kind:'portrait',personIds:[id],authorIds:[],
    dataUrl:'data:image/png;base64,AAAA',markers:[{personId:id,x:.32,y:.25}]});
  p.people[0].portraitId = 'img';
  p.view.portraits = {[id]:{shape:'rounded',x:.5,y:.5,zoom:.5}};
  assert.deepEqual(decode(encode(p)).project,p);
  assert.match(markdown('![[scan.png]]'), /data-embed="scan.png"/);
  assert.match(markdown('---'), /<hr>/);
  const marker = p.media[0].markers[0];
  marker.labelX = .65; assert.throws(() => encode(p));
  marker.labelY = .4; p.view.settings.experimentalDesign = true;
  assert.deepEqual(decode(encode(p)).project,p);
  p.media[0].markers[0].x = 2;
  assert.throws(() => encode(p));
  deletePerson(p,id); assert.deepEqual(p.media[0].markers,[]); encode(p);
});

test('birth year filter distinguishes alternatives, intervals and missing years', async () => {
  const { birthMatches } = await import('../dist/person-filters.js');
  assert.equal(birthMatches({alternatives:[{year:1900},{year:1920}]},1908,1912,false),false);
  assert.equal(birthMatches({range:[{year:1900},{year:1920}]},1920,1930,false),true);
  assert.equal(birthMatches({month:7},1900,1920,false),false);
  assert.equal(birthMatches({month:7},-Infinity,Infinity,true),true);
  assert.equal(birthMatches({year:0},0,0,false),true);
});
