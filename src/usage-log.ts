import { appendFile, mkdir, readdir, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import type { UsageBatch } from './usage-data.js';

const dailyByteLimit = 2 * 1024 * 1024;
const retentionMs = 6 * 86_400_000;
const dateKey = (now: number) => new Date(now).toISOString().slice(0, 10);

/** Writes bounded aggregates. File names and locations come only from the host. */
export class UsageLog {
  private lastDay = '';
  private dailyBytes = 0;
  private queue = Promise.resolve();
  constructor(private directory: string) {}

  append(batch: UsageBatch): Promise<void> {
    const now = Date.now(), day = dateKey(now);
    const path = join(this.directory, day + '.jsonl');
    const task = this.queue.then(async () => {
      if (this.lastDay !== day) {
        await mkdir(this.directory, { recursive: true, mode: 0o700 });
        const first = dateKey(now - retentionMs);
        const entries = await readdir(this.directory, { withFileTypes: true });
        for (const entry of entries) {
          if (entry.isFile() && /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(entry.name) && entry.name.slice(0, 10) < first) {
            await unlink(join(this.directory, entry.name)).catch(() => {});
          }
        }
        this.dailyBytes = await stat(path).then(file => file.size, error => {
          if (error.code === 'ENOENT') return 0;
          throw error;
        });
        this.lastDay = day;
      }
      const { frameIntervals, frameMs, draws, drawMs } = batch.metrics;
      const row = { ...batch, activeCanvasFps: frameMs > 0 ? Math.round(frameIntervals * 1000 / frameMs) : null,
        averageDrawMs: draws > 0 ? Math.round(drawMs / draws * 10) / 10 : null };
      const line = JSON.stringify(row) + '\n', bytes = Buffer.byteLength(line);
      if (this.dailyBytes + bytes > dailyByteLimit) return;
      await appendFile(path, line, { mode: 0o600 });
      this.dailyBytes += bytes;
    });
    this.queue = task.catch(() => {});
    return task;
  }
}
