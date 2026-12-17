// Optional Windows fallback for slow single-connection downloads. Verifies the
// official npm package checksum before extraction. Normal setup uses postinstall.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFile, stat, mkdir, open, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
const require = createRequire(import.meta.url);
const base = dirname(require.resolve('electron/package.json'));
const { version } = JSON.parse(await readFile(resolve(base, 'package.json'), 'utf8'));
if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('This fallback is for Windows x64. Use the normal installer on other platforms.');
const name = `electron-v${version}-win32-x64.zip`, cache = resolve('.electron-cache');
await mkdir(cache, { recursive: true });
const url = `https://github.com/electron/electron/releases/download/v${version}/${name}`;
function run(command, args, capture = false) {
  return new Promise((res, rej) => {
    const child = spawn(command, args, { windowsHide: true, stdio: ['ignore', capture ? 'pipe' : 'inherit', 'inherit'] });
    let text = ''; child.stdout?.on('data', b => { text += b; });
    child.on('error', rej); child.on('exit', code => code === 0 ? res(text) : rej(new Error(`${command} exited ${code}`)));
  });
}
const headers = await run('curl.exe', ['-sS', '-I', '-L', '--fail', '--max-time', '30', url], true);
const size = Number([...headers.matchAll(/content-length:\s*(\d+)/gi)].at(-1)?.[1]);
if (!size) throw new Error('No content length');
const chunks = 16, width = Math.ceil(size / chunks);
await Promise.all(Array.from({ length: chunks }, async (_, i) => {
  const start = i * width, end = Math.min(size - 1, start + width - 1), file = resolve(cache, `${name}.part${i}`);
  if ((await stat(file).catch(() => ({ size: 0 }))).size !== end - start + 1) {
    await run('curl.exe', ['-sS', '-L', '--fail', '--retry', '2', '--connect-timeout', '20', '--max-time', '600', '-r', `${start}-${end}`, '-o', file, url]);
  }
  if ((await stat(file)).size !== end - start + 1) throw new Error(`Range ${i} size mismatch`);
  console.log(`Downloaded part ${i + 1}/${chunks}`);
}));
const combined = resolve(cache, name), handle = await open(combined, 'w'), hash = createHash('sha256');
try { for (let i = 0; i < chunks; i++) { const bytes = await readFile(resolve(cache, `${name}.part${i}`)); hash.update(bytes); await handle.writeFile(bytes); } } finally { await handle.close(); }
const checksums = JSON.parse(await readFile(resolve(base, 'checksums.json'), 'utf8'));
if (hash.digest('hex') !== checksums[name]) throw new Error('Checksum mismatch');
const electronRequire = createRequire(resolve(base, 'package.json'));
const { extract } = electronRequire('@electron-internal/extract-zip');
await extract(combined, { dir: resolve(base, 'dist') });
await writeFile(resolve(base, 'path.txt'), 'electron.exe');
console.log('Electron extracted; official SHA-256 verified.');
