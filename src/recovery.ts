import { mkdir, readdir, readFile, open, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { cloneProject } from './snapshot.js';
import type { Project } from './domain.js';
import { decode, validate } from './persistence.js';
import { commitTemporaryFile } from './storage.js';

// New files are committed atomically; retain the previous complete generation.
// Recovery never overwrites a user's .ygg or silently migrates newer schemas.
export class RecoveryStore {
  private queue: Promise<unknown> = Promise.resolve();
  private lastTime = 0;
  private owned: Set<string>;
  private knownMedia = new Map<string, string>();
  constructor(private directory: string, public session: string = randomUUID(), files: string[] = []) { this.owned = new Set(files); }
  write(project: Project, verifiedMedia = this.knownMedia): Promise<void> {
    return this.enqueue(() => {
      const value = cloneProject(project);
      validate(value,verifiedMedia);
      return value;
    });
  }
  /** Main owns this validated snapshot and replaces it wholesale on the next update. */
  writeValidated(project: Project): Promise<void> { return this.enqueue(() => project); }
  private enqueue(project: () => Project): Promise<void> {
    const run = async () => {
      const value = project();
      this.knownMedia = new Map(value.media.map(image => [image.id, image.dataUrl]));
      await mkdir(this.directory, { recursive: true });
      this.lastTime = Math.max(Date.now(), this.lastTime + 1);
      const path = join(this.directory, `${this.lastTime}-${randomUUID()}-${this.session}.ygg`), temp = `${path}.tmp`;
      try {
        const file = await open(temp, 'wx');
        try {
          const { media, ...metadata } = value;
          await file.writeFile('{"media":[');
          for (const [index,image] of media.entries()) {
            const { dataUrl, ...fields } = image;
            await file.writeFile((index ? ',' : '') + '{"dataUrl":"');
            // Validation guarantees that dataUrl has no characters to escape.
            for (let offset=0; offset<dataUrl.length; offset+=524288) await file.writeFile(dataUrl.slice(offset,offset+524288));
            await file.writeFile('",' + JSON.stringify(fields).slice(1));
          }
          await file.writeFile('],' + JSON.stringify(metadata).slice(1) + '\n');
          await file.sync();
        } finally { await file.close(); }
        await commitTemporaryFile(temp, path);
        this.owned.add(path.slice(this.directory.length + 1));
        const files = [...this.owned].sort().reverse();
        await Promise.all(files.slice(2).map(async f => { await unlink(join(this.directory, f)); this.owned.delete(f); }));
      } finally { await unlink(temp).catch(() => {}); }
    };
    const result = this.queue.then(run); this.queue = result.catch(() => {}); return result;
  }
  clear(): Promise<void> {
    const result = this.queue.then(async () => {
      await Promise.all([...this.owned].map(async f => { await unlink(join(this.directory, f)); this.owned.delete(f); }));
      this.knownMedia.clear();
    });
    this.queue = result.catch(() => {}); return result;
  }
}
export async function findRecovery(directory: string): Promise<{ project: Project; session: string; files: string[] } | undefined> {
  await mkdir(directory, { recursive: true });
  const files = (await readdir(directory)).filter(f => /^\d+-[\da-f-]+\.ygg$/.test(f)).sort().reverse();
  for (const file of files) {
    try {
      const result = decode(await readFile(join(directory, file), 'utf8'));
      const session = file.slice(-40, -4), owned = [file];
      for (const other of files) if (other !== file && other.endsWith(`-${session}.ygg`)) {
        try { decode(await readFile(join(directory, other), 'utf8')); owned.push(other); } catch { /* Never delete unreadable or newer generations. */ }
      }
      return { project: result.project, session, files: owned };
    } catch { /* Keep unreadable/newer files untouched and try the previous generation. */ }
  }
}
