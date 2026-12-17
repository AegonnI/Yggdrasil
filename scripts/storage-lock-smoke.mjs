import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { join, resolve } from 'node:path';
import { newProject, addPerson } from '../dist/domain.js';
import { encode } from '../dist/persistence.js';
import { saveProject } from '../dist/storage.js';

if (process.platform === 'win32') {
  const artifacts = resolve('artifacts'); await mkdir(artifacts, { recursive: true });
  const folder = await mkdtemp(join(artifacts, 'storage-lock-')), file = join(folder, 'locked.ygg');
  const p = newProject(); addPerson(p); const original = encode(p); await writeFile(file, original);
  const script = [
    '$stream = [IO.File]::Open($env:YGG_LOCK_FILE, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)',
    'try { [Console]::Out.WriteLine("LOCKED"); [Console]::Out.Flush(); Start-Sleep -Milliseconds 450 } finally { $stream.Dispose() }',
  ].join('\n');
  const child = spawn(join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
    { cwd: folder, env: { ...process.env, YGG_LOCK_FILE: file }, windowsHide: true });
  const completion = once(child, 'exit');
  try {
    let output = '';
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Native file lock did not start')), 10000);
      child.on('error', reject); child.on('exit', code => { if (!output.includes('LOCKED')) reject(new Error(`Lock helper exited ${code}: ${output}`)); });
      child.stdout.on('data', chunk => { output += chunk; if (output.includes('LOCKED')) { clearTimeout(timeout); resolve(); } });
      child.stderr.on('data', chunk => { output += chunk; });
    });
    p.title = 'Сохранено после временной блокировки';
    const contents = await saveProject(file, p, original); assert.equal(await readFile(file, 'utf8'), contents);
    const backups = (await readdir(folder)).filter(name => name.endsWith('.bak'));
    assert.equal(backups.length, 1); assert.equal(await readFile(join(folder, backups[0]), 'utf8'), original);
    assert.ok(!(await readdir(folder)).some(name => name.endsWith('.tmp')));
    console.log('PASS: actual Windows file handle blocks replacement; retry saves after release with exact backup');
  } finally { await completion; }
} else console.log('SKIP: native Windows file lock test');
