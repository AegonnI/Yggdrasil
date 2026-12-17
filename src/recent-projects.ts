import { readFile, writeFile, unlink } from 'node:fs/promises';
import { basename, dirname, isAbsolute, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { commitTemporaryFile } from './storage.js';

export interface RecentProject { path: string; name: string }
const pathKey = (path: string) => process.platform === 'win32' ? path.toLowerCase() : path;

export class RecentProjects {
  private newerFormat = false;
  private paths: string[] = [];
  constructor(private file: string) {}
  async load(): Promise<void> {
    try {
      const data = JSON.parse(await readFile(this.file, 'utf8'));
      this.newerFormat = Number.isInteger(data?.schemaVersion) && data.schemaVersion > 1;
      if (data?.schemaVersion !== 1 || !Array.isArray(data.paths)) return;
      this.paths = data.paths.filter((path: unknown): path is string => typeof path === 'string' && isAbsolute(path)).slice(0,12);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  list(): RecentProject[] { return this.paths.map(path => ({ path, name: basename(path) })); }
  directory(): string | undefined { return this.paths[0] && dirname(this.paths[0]); }
  find(path: unknown): string | undefined {
    return typeof path === 'string' ? this.paths.find(item => pathKey(item) === pathKey(path)) : undefined;
  }
  async remember(path: string): Promise<void> {
    path = resolve(path);
    this.paths = [path, ...this.paths.filter(item => pathKey(item) !== pathKey(path))].slice(0,12);
    if (this.newerFormat) return;
    const temp = this.file + '.' + randomUUID() + '.tmp';
    try {
      await writeFile(temp, JSON.stringify({ schemaVersion: 1, paths: this.paths }), { flag: 'wx' });
      await commitTemporaryFile(temp, this.file);
    } finally { await unlink(temp).catch(() => {}); }
  }
}
