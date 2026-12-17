import test from 'node:test';
import assert from 'node:assert/strict';
import { addPerson, assignSecondaryParent, deletePerson, newProject, parent, setActiveOwner, visiblePeople } from '../dist/domain.js';
import { edgePaths } from '../dist/edges.js';
import { calculateLayout } from '../dist/layout.js';
import { decode, encode } from '../dist/persistence.js';
import { cardStyle } from '../dist/presentation.js';
import { statistics, statisticsSelection } from '../dist/statistics.js';
import { browserDraft, mergeProject } from '../server/model.mjs';

const person = (project, id) => project.people.find(record => record.id === id);

test('blood layout groups and orders children under a visible second parent across houses', () => {
  const project = newProject(), grandparent = addPerson(project);
  const aunt = addPerson(project, grandparent), father = addPerson(project, grandparent);
  const focus = addPerson(project, father), spouse = addPerson(project);
  addPerson(project, focus);
  person(project, aunt).houseId = 'first';
  const children = [2007, 1999, 2002].map(year => {
    const id = addPerson(project, spouse);
    Object.assign(person(project,id), { birth:{year}, houseId:'other' });
    assignSecondaryParent(project,id,aunt);
    return id;
  });
  project.view.filter='blood'; project.view.focusId=focus;
  const nodes=calculateLayout(project);
  assert.equal(nodes[spouse],undefined);
  assert.deepEqual(children.map(id=>nodes[id].y),Array(3).fill(nodes[children[0]].y));
  assert.ok(nodes[children[1]].x < nodes[children[2]].x && nodes[children[2]].x < nodes[children[0]].x);
  assert.equal(Math.abs(nodes[children[0]].x-nodes[children[2]].x),Math.abs(nodes[children[2]].x-nodes[children[1]].x));
  for (const id of children) assert.equal(parent(project,id),spouse);
});

test('pet ownership history, visibility, taxonomy and colors round-trip independently of genealogy', () => {
  const project=newProject(), former=addPerson(project), owner=addPerson(project,former), outsider=addPerson(project);
  const cat=addPerson(project), record=person(project,cat);
  project.houses.push({ id:'owner-house', name:'Лес', color:'#123456' },{id:'pet-house',name:'Поле',color:'#765432'});
  person(project,owner).houseId='owner-house';
  project.species=[{id:'cat',name:'Кот'},{id:'elf',name:'Эльф'}];
  project.races=[{id:'british',speciesId:'cat',name:'Британская'},{id:'high',speciesId:'elf',name:'Высший эльф'}];
  Object.assign(record,{speciesId:'cat',raceId:'british',houseId:'pet-house',pet:{activeOwnerId:former,previousOwnerIds:[]}});
  setActiveOwner(record.pet,owner);
  const kitten=addPerson(project,cat);
  const ownerless=addPerson(project); person(project,ownerless).pet={previousOwnerIds:[former]};
  assert.deepEqual(person(project,kitten).pet,{previousOwnerIds:[]});
  assert.equal(cardStyle(record,project).stroke,'#123456');
  assert.equal(cardStyle(record,project).fill,'#242424');
  record.lifeStatus='alive';
  assert.equal(cardStyle(record,project).fill,'#242424');
  record.lifeStatus='dead';
  assert.equal(cardStyle(record,project).fill,'#12345626');
  record.lifeStatus='unknown';
  project.view.nodes=calculateLayout(project);
  assert.deepEqual(edgePaths(project,visiblePeople(project)).filter(edge=>edge.ownership).map(({a,b})=>[a,b]),[[owner,cat]]);
  project.view.showPets=false;
  assert.deepEqual(visiblePeople(project),new Set([former,owner,outsider]));
  project.view.filter='pets';
  assert.deepEqual(visiblePeople(project),new Set([former,owner,cat,kitten,ownerless]));
  project.view.nodes=calculateLayout(project);
  assert.deepEqual(edgePaths(project,visiblePeople(project)).map(({a,b,ownership,formerOwner})=>[a,b,!!ownership,!!formerOwner]),[
    [cat,kitten,false,false],[owner,cat,true,false],[former,cat,true,true],[former,ownerless,true,true]
  ]);
  assert.equal(statistics(project,'all',false,new Date(),undefined,statisticsSelection(project,'cat','british')).total,1);
  const reopened=decode(encode(project)).project;
  assert.deepEqual(person(reopened,cat).pet,{activeOwnerId:owner,previousOwnerIds:[former]});
  assert.throws(()=>encode({...project,races:[{id:'british',speciesId:'elf',name:'Неверная раса'}]}),/раса/);
  deletePerson(reopened,owner);
  assert.deepEqual(person(reopened,cat).pet,{previousOwnerIds:[former]});
  assert.equal(cardStyle(person(reopened,cat),reopened).fill,'#242424');
  deletePerson(reopened,former);
  assert.deepEqual(decode(encode(reopened)).project.people.find(p=>p.id===cat).pet,{previousOwnerIds:[]});
});

test('family approval merges taxonomy and keeps earlier browser proposals compatible', () => {
  const base=newProject(), owner=addPerson(base), pet=addPerson(base);
  const oldBrowser=structuredClone(base); person(oldBrowser,owner).biography='Биография';
  const newBrowser=structuredClone(base);
  newBrowser.species=[{id:'cat',name:'Кот'}];
  newBrowser.races=[{id:'british',name:'Британская',speciesId:'cat'}];
  Object.assign(person(newBrowser,pet),{speciesId:'cat',raceId:'british',pet:{activeOwnerId:owner,previousOwnerIds:[]}});
  const published=mergeProject(base,browserDraft(newBrowser,base),base);
  const updated=mergeProject(base,browserDraft(oldBrowser,base),published);
  assert.equal(person(updated,owner).biography,'Биография');
  assert.equal(person(updated,pet).pet.activeOwnerId,owner);
  assert.deepEqual(updated.races,newBrowser.races);
  assert.doesNotThrow(()=>encode(updated));
});
