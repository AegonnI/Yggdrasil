import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newProject, addPerson } from '../dist/domain.js';
import { cloneProject, snapshot, restoreSnapshot } from '../dist/snapshot.js';
import { RecoveryStore, findRecovery } from '../dist/recovery.js';
import { encode } from '../dist/persistence.js';
import { saveProject } from '../dist/storage.js';
import filesystem from 'node:fs/promises';
import timers from 'node:timers/promises';
import { syncBuiltinESMExports } from 'node:module';

test('history shares image bytes while deeply isolating metadata and unknown extensions', () => {
  const p = newProject(), id = addPerson(p);
  p.media.push({ id: 'photo', dataUrl: 'data:image/png;base64,AAAA', title: '', caption: '', kind: 'portrait', personIds: [id], authorIds: [] });
  p.extension = { nested: [1] }; p.media[0].extension = { nested: [2] };
  const saved = cloneProject(p);
  p.people[0].names.given = 'Changed'; p.media[0].personIds.length = 0; p.media[0].extension.nested.push(3); p.extension.nested.push(4);
  assert.deepEqual(saved.people[0].names, {}); assert.deepEqual(saved.media[0].personIds, [id]);
  assert.deepEqual(saved.extension.nested, [1]); assert.deepEqual(saved.media[0].extension.nested, [2]);
  assert.equal(saved.media[0].dataUrl, p.media[0].dataUrl);
  const full = snapshot(saved, new Map()); assert.deepEqual(restoreSnapshot(full), saved);
  const delta = snapshot(saved, new Map(saved.media.map(m => [m.id, m.dataUrl])));
  assert.equal(delta.project.media[0].dataUrl, undefined); assert.deepEqual(restoreSnapshot(delta, saved), saved);
  assert.throws(() => restoreSnapshot(delta), /изображения/);
  saved.media.length = 0; assert.equal(restoreSnapshot(snapshot(saved, new Map()), p).media.length, 0);
});

test('recovery retains two complete generations, survives invalid latest, and never changes source', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ygg-recovery-'));
  try {
    const store = new RecoveryStore(directory), p = newProject(); addPerson(p);
    const source = join(directory, 'source.ygg'), original = encode(p); await writeFile(source, original);
    await store.write(p); addPerson(p); await store.write(p); addPerson(p); await store.write(p);
    const files = (await readdir(directory)).filter(f => f.endsWith(`-${store.session}.ygg`)).sort().reverse();
    assert.equal(files.length, 2); assert.deepEqual((await findRecovery(directory)).project, p);
    assert.equal((await findRecovery(directory)).session, store.session);
    await writeFile(join(directory, files[0]), '{broken');
    assert.equal((await findRecovery(directory)).project.people.length, 2);
    const future = { ...p, schemaVersion: 999 }; await writeFile(join(directory, files[0]), JSON.stringify(future));
    assert.equal((await findRecovery(directory)).project.people.length, 2);
    assert.equal(JSON.parse(await readFile(join(directory, files[0]), 'utf8')).schemaVersion, 999);
    assert.equal(await readFile(source, 'utf8'), original);
    const found = await findRecovery(directory), adopted = new RecoveryStore(directory, found.session, found.files);
    await adopted.write(p); await adopted.clear();
    assert.equal(JSON.parse(await readFile(join(directory, files[0]), 'utf8')).schemaVersion, 999);
    assert.deepEqual((await readdir(directory)).sort(), [files[0], 'source.ygg'].sort());
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('recovery clear waits for in-flight writes and validation failure leaves previous copy', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ygg-recovery-'));
  try {
    const store = new RecoveryStore(directory), p = newProject(); addPerson(p); await store.write(p);
    const bad = cloneProject(p); bad.schemaVersion = 999;
    await assert.rejects(store.write(bad), /формат/); assert.deepEqual((await findRecovery(directory)).project, p);
    await Promise.all([store.write(p), store.clear()]); assert.deepEqual(await readdir(directory), []);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('manual save and queued recovery writes retain independent complete generations', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ygg-save-recovery-'));
  try {
    const p = newProject(), source = join(directory, 'source.ygg'), original = encode(p);
    await writeFile(source, original); addPerson(p);
    const next = cloneProject(p); addPerson(next);
    const store = new RecoveryStore(join(directory, 'recovery'));
    const [saved] = await Promise.all([saveProject(source, p, original), store.write(p), store.write(next)]);
    assert.equal(await readFile(source, 'utf8'), saved); assert.deepEqual((await findRecovery(join(directory, 'recovery'))).project, next);
    const files = await readdir(join(directory, 'recovery'));
    assert.equal(files.length, 2); assert.ok(files.every(f => f.endsWith('.ygg')));
    const copy = (await readdir(directory)).find(f => f.endsWith('.bak'));
    assert.equal(await readFile(join(directory, copy), 'utf8'), original);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('Windows recovery retry failure preserves the previous complete generation', { skip: process.platform !== 'win32' }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'ygg-recovery-lock-'));
  try {
    const p = newProject(), store = new RecoveryStore(directory); addPerson(p); await store.write(p);
    const previous = (await readdir(directory))[0], actualRename = filesystem.rename;
    let locked = true, attempts = 0;
    t.mock.method(filesystem, 'rename', async (temp, target) => {
      attempts++; if (locked) throw Object.assign(new Error('locked'), { code: 'EPERM' });
      return actualRename(temp, target);
    });
    t.mock.method(timers, 'setTimeout', async () => {}); syncBuiltinESMExports();
    t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
    const changed = cloneProject(p); addPerson(changed);
    await assert.rejects(store.write(changed), /файл занят/);
    assert.equal(attempts, 9); assert.deepEqual(await readdir(directory), [previous]); assert.deepEqual((await findRecovery(directory)).project, p);
    locked = false; await store.write(changed); assert.deepEqual((await findRecovery(directory)).project, changed);
    await store.clear(); assert.deepEqual(await readdir(directory), []);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('streamed recovery preserves original image bytes and extension fields across chunks', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ygg-recovery-media-'));
  try {
    const p = newProject(), id = addPerson(p);
    const dataUrl = 'data:image/jpeg;base64,' + 'AAAA'.repeat(400000);
    p.media.push({ id:'scan', dataUrl, title:'Снимок "архив"', caption:'Строка\nПеренос', kind:'portrait', personIds:[id], authorIds:[], extension:{extra:'yes'} });
    await new RecoveryStore(directory).write(p);
    assert.deepEqual((await findRecovery(directory)).project,p);
  } finally { await rm(directory,{recursive:true,force:true}); }
});
