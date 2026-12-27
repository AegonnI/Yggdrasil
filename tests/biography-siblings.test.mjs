import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addPerson, assignSecondaryParent, deletePerson, newProject } from '../dist/domain.js';
import { decode, encode, validate } from '../dist/persistence.js';
import { siblingStatistics, statistics } from '../dist/statistics.js';
import { browserDraft, mergeProject, validateShared } from '../server/model.mjs';

test('sibling statistics distinguish different parents from missing records and count each pair once', () => {
  const project=newProject();
  const common=addPerson(project), other=addPerson(project), different=addPerson(project);
  const a=addPerson(project,common), b=addPerson(project,other), c=addPerson(project,common), d=addPerson(project,common);
  assignSecondaryParent(project,a,other);
  assignSecondaryParent(project,b,common);
  assignSecondaryParent(project,c,different);
  assert.deepEqual(siblingStatistics(project,new Set([a,b,c,d])),{same:1,different:2,incomplete:3});
  assert.deepEqual(siblingStatistics(project,new Set([b,d])),{same:0,different:0,incomplete:1});
  assert.deepEqual(siblingStatistics(project,new Set([b])),{same:0,different:0,incomplete:0});
});

test('biography tabs round trip and survive older family proposals and author deletion', () => {
  const base=newProject(), person=addPerson(base), author=addPerson(base);
  const tab={ id:'source-1',title:'Письмо',text:'Текст',authorId:author,source:'Архив',history:['Черновик'] };
  base.people[0].biographyTabs=[tab];
  assert.deepEqual(decode(encode(base)).project.people[0].biographyTabs,[tab]);
  assert.equal(statistics(base).biographies[0].length,5);
  const older=structuredClone(base);
  delete older.people[0].biographyTabs;
  older.people[0].biography='Основная';
  const draft=browserDraft(older,base);
  assert.deepEqual(mergeProject(base,draft,base).people[0].biographyTabs,[tab]);
  const invalid=structuredClone(base);
  invalid.people[0].biographyTabs[0].authorId='missing';
  assert.throws(()=>validate(invalid),/вкладка биографии/);
  const edited=structuredClone(base);
  edited.people[0].biographyTabs.push({id:'source-2',title:'Свободная',text:'Запись',authorId:author});
  const current=structuredClone(base);
  current.people[0].names.given='Имя';
  const merged=mergeProject(base,browserDraft(edited,base),current);
  assert.equal(merged.people[0].names.given,'Имя');
  assert.equal(merged.people[0].biographyTabs[1].title,'Свободная');
  validateShared(merged);
  deletePerson(base,author);
  assert.equal(base.people.find(p=>p.id===person).biographyTabs[0].authorId,undefined);
  assert.equal(base.people[0].biographyTabs[0].text,'Текст');
  validate(base);
});
