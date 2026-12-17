import { launchTestApp } from './electron-test.mjs';
import assert from 'node:assert/strict';
import { mkdir, readFile, readdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const profile = resolve('artifacts', `restart-profile-${Date.now()}`), destination = join(profile, 'saved.ygg');
await mkdir(profile, { recursive: true });
const launch = () => launchTestApp({ profile, environment: { YGG_RECOVERY_TEST: '1' } });
let app = await launch();
try {
  let page = await app.firstWindow(); await page.locator('#first-root').click();
  await page.locator('#given').fill('Сохранить после перезапуска'); await page.locator('#birth').focus();
  for (let i = 0; i < 120; i++) {
    const files = await readdir(join(profile, 'recovery')).catch(() => []);
    if (files.some(f => f.endsWith('.ygg'))) break;
    await delay(100);
  }
  const files = await readdir(join(profile, 'recovery')); assert.ok(files.some(f => f.endsWith('.ygg')));
  // Main exit bypasses the normal close/save path, leaving committed recovery generations.
  await app.evaluate(({ app }) => app.exit(0));
  app = await launch(); page = await app.firstWindow();
  await page.waitForFunction(() => document.querySelector('#save-state').textContent.includes('Дерево восстановлено'));
  assert.equal(await page.locator('#given').inputValue(), 'Сохранить после перезапуска');
  await app.evaluate(({ dialog }, file) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: file }); }, destination);
  await page.locator('#save').click(); await page.waitForFunction(() => document.querySelector('#save-state').textContent === 'Все изменения сохранены');
  assert.equal(JSON.parse(await readFile(destination, 'utf8')).people[0].names.given, 'Сохранить после перезапуска');
  assert.deepEqual(await readdir(join(profile, 'recovery')), []);
  console.log('PASS: durable recovery after full app exit, explicit Save As after restart, cleanup after save');
} finally { await app.evaluate(({ app }) => app.exit(0)).catch(() => {}); }
