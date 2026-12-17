import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { validate } from '../dist/persistence.js';
import { buildProject, readDynasties, readSave, selectBloodDynasties } from '../scripts/import-ck2.mjs';

test('CK2 import follows blood and expands each newly reached dynasty', () => {
  const records = [
    { id: '1', dnt: '10', fat: '10', spouses: ['9'] },
    { id: '2', fat: '1' },
    { id: '3', dnt: '20', fat: '2', rfat: '2' },
    { id: '4', dnt: '20', spouses: ['9'] },
    { id: '5', dnt: '30', fat: '9', rfat: '4' },
    { id: '6', dnt: '30' },
    { id: '7', fat: '6', mot: '9' },
    { id: '8', dnt: '40', fat: '10' },
    { id: '9', dnt: '50' },
    { id: '10' },
    { id: '11' }
  ];
  const people = new Map(records.map(record => [record.id, record]));
  const result = selectBloodDynasties(people, '10');
  assert.deepEqual([...result.houses].sort(), ['10', '20', '30', '40']);
  assert.deepEqual([...result.included].sort((a, b) => Number(a) - Number(b)), ['1', '2', '3', '4', '5', '6', '7', '8', '10']);
  assert.throws(() => selectBloodDynasties(people, '99'), /99/);
});

test('formatted CK2 text keeps the source IDs, known dates, parents and recorded spouses', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ygg-ck2-'));
  try {
    await writeFile(join(dir, 'names.txt'), `# a comment
496 = { name = "Таргариен" coat = { name = "Nested name" } }
52 = {
  coat = { name = "Nested name" }
  name = "Веларион"
}
`);
    const path = join(dir, 'campaign.ck2');
    await writeFile(path, [
      'CK2txt', '\tdate="8193.7.17"', '\tplayer=', '\t{', '\t\tid=3', '\t}',
      '\tcharacter=', '\t{',
      '\t\t1=', '\t\t{', '\t\t\tbn="Корлис"', '\t\t\tdnt=52', '\t\t\tb_d="8130.2.30"', '\t\t\tspouse=2', '\t\t}',
      '\t\t2=', '\t\t{', '\t\t\tbn="Рейнис"', '\t\t\tdnt=496', '\t\t\tfem=yes', '\t\t\tb_d="8135.05.03"',
      '\t\t\td_d="8184.5.21"', '\t\t\tspouse=1', '\t\t}',
      '\t\t3=', '\t\t{', '\t\t\tbn="Лейна"', '\t\t\tdnt=496', '\t\t\tfem=yes', '\t\t\tfat=1', '\t\t\tmot=2', '\t\t\tb_d="8160"',
      '\t\t\tvars=', '\t\t\t{', '\t\t\t\tfat=4', '\t\t\t}', '\t\t}', '\t}',
      '\tdynasties =', '\t{', '\t\t52=', '\t\t{', '\t\t\tname="Веларион из сейва"', '\t\t}', '\t}'
    ].join('\n'));
    const save = await readSave(path, 'utf8');
    const definitions = await readDynasties([dir], 'utf8');
    const { project, partialDates } = buildProject(save, definitions, '496', 'CK2 import');
    validate(project);
    assert.equal(project.calendar.currentYear, 8193);
    assert.equal(project.view.houseId, 'ck2-dynasty-496');
    assert.equal(project.people[0].id, 'ck2-person-3');
    assert.deepEqual(project.people[0].birth, { year: 8160 });
    const corlys = project.people.find(p => p.id === 'ck2-person-1');
    assert.equal(corlys.names.family, 'Веларион из сейва');
    assert.deepEqual(corlys.birth, { year: 8130, month: 2 });
    assert.equal(corlys.sex, 'male');
    const rhaenys = project.people.find(p => p.id === 'ck2-person-2');
    assert.equal(rhaenys.names.family, 'Таргариен');
    assert.deepEqual(rhaenys.birth, { year: 8135, month: 5, day: 3 });
    assert.equal(rhaenys.lifeStatus, 'dead');
    assert.equal(partialDates, 1);
    assert.equal(project.relationships.find(r => r.role === 'secondary').parentId, 'ck2-person-1');
    assert.equal(project.relationships.find(r => !r.role).parentId, 'ck2-person-2');
    assert.deepEqual(project.marriages.map(m => m.partnerIds), [['ck2-person-1', 'ck2-person-2']]);
    await writeFile(path, 'CK2bin\n');
    await assert.rejects(readSave(path, 'utf8'), /CK2txt/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
