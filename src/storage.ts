import { readFile, writeFile, open, rename, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { decode, encode } from './persistence.js';
import type { Project } from './domain.js';
async function readExactUtf8(path: string): Promise<string> {
  const bytes = await readFile(path), text = bytes.toString('utf8');
  if (!bytes.equals(Buffer.from(text, 'utf8'))) throw new Error('Файл содержит повреждённый UTF-8. Исходные байты не изменены.');
  return text;
}
export async function readOptional(path: string): Promise<string | undefined> {
  try { return await readExactUtf8(path); } catch (e: any) { if (e.code === 'ENOENT') return undefined; throw e; }
}
export async function backup(path: string, contents: string): Promise<string> {
  const name = `${path}.${Date.now()}-${randomUUID()}.bak`;
  await writeFile(name, contents, { encoding: 'utf8', flag: 'wx' }); return name;
}
export async function loadProject(path: string): Promise<{ project: Project; original: string; backupPath?: string }> {
  const original = await readExactUtf8(path);
  const result = decode(original);
  const backupPath = result.migrated ? await backup(path, original) : undefined;
  return { project: result.project, original, backupPath };
}
const saveQueues = new Map<string, Promise<string>>();
const renameDelays = [40, 80, 160, 320, 640, 1000, 1000, 1000];
const transientRenameCodes = new Set(['EPERM', 'EACCES', 'EBUSY']);

// Windows readers, indexers and virus scanners can briefly deny replacement.
// Never delete the destination to work around this: the old file must survive
// every failed attempt, and an external change must still stop the save.
export async function commitTemporaryFile(temp: string, path: string, verify: () => Promise<void> = async () => {}): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    await verify();
    try { await rename(temp, path); return; } catch (error: any) {
      if (process.platform !== 'win32' || !transientRenameCodes.has(error.code)) throw error;
      const wait = renameDelays[attempt];
      if (wait === undefined) throw new Error('Сохранение не завершено: файл занят или нет доступа к его замене. Повторите сохранение или выберите «Сохранить как».', { cause: error });
      await delay(wait);
    }
  }
}

async function saveContents(path: string, contents: string, expected: string | undefined, guard?: () => Promise<void>): Promise<string> {
  const current = await readOptional(path);
  if (current !== expected) throw new Error('Файл изменён другим приложением. Сохраните отдельную копию через «Сохранить как».');
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    const file = await open(temp, 'wx');
    try { await file.writeFile(contents, 'utf8'); await file.sync(); } finally { await file.close(); }
    if (current !== undefined) await backup(path, current);
    await commitTemporaryFile(temp, path, async () => {
      await guard?.();
      if (await readOptional(path) !== current) throw new Error('Файл изменился во время сохранения. Исходный файл не заменён.');
    });
    return contents;
  } finally { await unlink(temp).catch(() => {}); }
}

export async function saveProject(path: string, project: Project, expected: string | undefined, knownMedia?: ReadonlyMap<string,string>, guard?: () => Promise<void>): Promise<string> {
  // Capture the validated state at the caller's request, before waiting behind
  // another save. A failed operation must not poison subsequent saves.
  const contents = encode(project, knownMedia), absolute = resolve(path);
  const key = process.platform === 'win32' ? absolute.toLowerCase() : absolute;
  const previous = saveQueues.get(key);
  const result = (previous ? previous.catch(() => {}) : Promise.resolve()).then(() => saveContents(absolute, contents, expected, guard));
  saveQueues.set(key, result);
  try { return await result; } finally { if (saveQueues.get(key) === result) saveQueues.delete(key); }
}
