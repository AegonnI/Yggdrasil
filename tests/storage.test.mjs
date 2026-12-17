import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { newProject, addPerson } from '../dist/domain.js';
import { encode, decode } from '../dist/persistence.js';
import { saveProject, loadProject } from '../dist/storage.js';
import filesystem from 'node:fs/promises';
import timers from 'node:timers/promises';
import { syncBuiltinESMExports } from 'node:module';

function interceptRename(t, implementation) {
  t.mock.method(filesystem, 'rename', implementation);
  t.mock.method(timers, 'setTimeout', async () => {});
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
}

test('reject future versions, broken edges, duplicate IDs, cycles and invalid views without repair', () => {
  const p = newProject(), a = addPerson(p), b = addPerson(p, a);
  assert.throws(() => decode(JSON.stringify({ ...p, schemaVersion: 999 })), /новой/);
  assert.throws(() => decode('{'), /JSON/);
  const cycle = structuredClone(p); cycle.relationships.push({ id: 'cycle', kind: 'parent-child', parentId: b, childId: a, order: 0 }); assert.throws(() => encode(cycle), /цикл/);
  const missing = structuredClone(p); missing.relationships[0].childId = 'missing'; assert.throws(() => encode(missing), /ребёнок/);
  const duplicate = structuredClone(p); duplicate.people.push(duplicate.people[0]); assert.throws(() => encode(duplicate), /человек/);
  const bad = structuredClone(p); bad.view.camera.zoom = 0; assert.throws(() => encode(bad), /камера/);
});
test('migration fixture, original backup, atomic overwrite and external conflict', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ygg-test-'));
  try {
    const file = join(dir, 'tree.ygg'), legacy = await readFile(new URL('./fixtures/v0.json', import.meta.url), 'utf8');
    await writeFile(file, legacy); const loaded = await loadProject(file);
    assert.equal(loaded.project.schemaVersion, newProject().schemaVersion); assert.equal(await readFile(loaded.backupPath, 'utf8'), legacy); assert.equal(await readFile(file, 'utf8'), legacy);
    addPerson(loaded.project, 'root'); const saved = await saveProject(file, loaded.project, legacy);
    assert.deepEqual((await loadProject(file)).project, loaded.project); assert.equal(await readFile(file, 'utf8'), saved);
    await writeFile(file, 'external data'); await assert.rejects(saveProject(file, loaded.project, saved), /другим приложением/);
    assert.equal(await readFile(file, 'utf8'), 'external data'); assert.ok(!(await readdir(dir)).some(f => f.endsWith('.tmp')));
    const path = join(dir, 'new.ygg'); await saveProject(path, loaded.project, undefined); assert.deepEqual((await loadProject(path)).project, loaded.project);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
test('unknown current-schema extensions round trip intact', () => {
  const p = newProject(); addPerson(p); p.extension = { custom: 7 }; p.people[0].futureNotes = ['keep'];
  assert.deepEqual(decode(encode(p)).project, p);
});
test('invalid UTF-8 and invalid save do not destroy original content', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ygg-integrity-'));
  try {
    const file = join(dir, 'damaged.ygg'), bytes = Buffer.from([0x7b, 0x22, 0xff, 0x22, 0x7d]);
    await writeFile(file, bytes); await assert.rejects(loadProject(file), /UTF-8/);
    assert.deepEqual(await readFile(file), bytes);
    const valid = newProject(); await writeFile(file, encode(valid)); const original = await readFile(file, 'utf8');
    const invalid = structuredClone(valid); invalid.view.camera.zoom = -1;
    await assert.rejects(saveProject(file, invalid, original), /камера/);
    assert.equal(await readFile(file, 'utf8'), original); assert.deepEqual(await readdir(dir), ['damaged.ygg']);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('Windows replacement retries transient locks, preserving the old file and one exact backup', { skip: process.platform !== 'win32' }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'ygg-lock-'));
  try {
    const file = join(dir, 'tree.ygg'), p = newProject(), original = encode(p);
    await writeFile(file, original); addPerson(p);
    const actualRename = filesystem.rename; let attempts = 0;
    interceptRename(t, async (temp, target) => {
      attempts++; assert.equal(await readFile(file, 'utf8'), original);
      assert.equal(await readFile(temp, 'utf8'), encode(p));
      if (attempts <= 3) throw Object.assign(new Error('held by another reader'), { code: ['EPERM', 'EACCES', 'EBUSY'][attempts - 1] });
      return actualRename(temp, target);
    });
    const result = await saveProject(file, p, original);
    assert.equal(attempts, 4); assert.equal(await readFile(file, 'utf8'), result);
    const files = await readdir(dir), copies = files.filter(f => f.endsWith('.bak'));
    assert.equal(copies.length, 1); assert.equal(await readFile(join(dir, copies[0]), 'utf8'), original);
    assert.ok(!files.some(f => f.endsWith('.tmp')));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('Windows persistent lock preserves source and backup, cleans temporary bytes and allows a later save', { skip: process.platform !== 'win32' }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'ygg-locked-'));
  try {
    const file = join(dir, 'tree.ygg'), p = newProject(), original = encode(p);
    await writeFile(file, original); addPerson(p);
    const actualRename = filesystem.rename; let attempts = 0, locked = true;
    interceptRename(t, async (temp, target) => {
      attempts++;
      if (locked) throw Object.assign(new Error('still locked'), { code: 'EPERM' });
      return actualRename(temp, target);
    });
    await assert.rejects(saveProject(file, p, original), /файл занят/);
    assert.equal(attempts, 9); assert.equal(await readFile(file, 'utf8'), original);
    const files = await readdir(dir), copy = files.find(f => f.endsWith('.bak'));
    assert.equal(await readFile(join(dir, copy), 'utf8'), original); assert.ok(!files.some(f => f.endsWith('.tmp')));
    locked = false; await saveProject(file, p, original);
    assert.deepEqual((await loadProject(file)).project, p);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('an external edit between Windows rename retries cancels replacement without changing either version', { skip: process.platform !== 'win32' }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'ygg-retry-conflict-'));
  try {
    const file = join(dir, 'tree.ygg'), p = newProject(), original = encode(p);
    await writeFile(file, original); addPerson(p); let attempts = 0;
    interceptRename(t, async () => {
      attempts++; await writeFile(file, 'external edit during retry');
      throw Object.assign(new Error('brief lock'), { code: 'EPERM' });
    });
    await assert.rejects(saveProject(file, p, original), /изменился во время/);
    assert.equal(attempts, 1); assert.equal(await readFile(file, 'utf8'), 'external edit during retry');
    const files = await readdir(dir), copy = files.find(f => f.endsWith('.bak'));
    assert.equal(await readFile(join(dir, copy), 'utf8'), original); assert.ok(!files.some(f => f.endsWith('.tmp')));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('same-path saves are serialized and capture requested contents before waiting', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'ygg-save-queue-'));
  try {
    const file = join(dir, 'tree.ygg'), p = newProject(), original = encode(p);
    await writeFile(file, original); p.title = 'First'; const firstContents = encode(p);
    const second = structuredClone(p); second.title = 'Second';
    const actualRename = filesystem.rename;
    let release, entered; const gate = new Promise(resolve => { release = resolve; });
    const started = new Promise(resolve => { entered = resolve; }); let attempts = 0;
    interceptRename(t, async (temp, target) => {
      if (++attempts === 1) { entered(); await gate; }
      return actualRename(temp, target);
    });
    const first = saveProject(file, p, original); await started;
    const next = saveProject(file, second, firstContents);
    p.title = 'Mutation after request'; second.title = 'Also too late'; release();
    const results = await Promise.all([first, next]);
    assert.equal(results[0], firstContents); assert.equal(JSON.parse(results[1]).title, 'Second');
    assert.equal(await readFile(file, 'utf8'), results[1]);
    const files = await readdir(dir), backups = await Promise.all(files.filter(f => f.endsWith('.bak')).map(f => readFile(join(dir, f), 'utf8')));
    assert.equal(backups.length, 2); assert.ok(backups.includes(original)); assert.ok(backups.includes(firstContents));
    await assert.rejects(saveProject(file, p, original), /другим приложением/);
    assert.equal(await readFile(file, 'utf8'), results[1]); assert.ok(!(await readdir(dir)).some(f => f.endsWith('.tmp')));
  } finally { await rm(dir, { recursive: true, force: true }); }
});
