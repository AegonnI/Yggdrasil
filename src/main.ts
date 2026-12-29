import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import { fileURLToPath } from 'node:url';
import { dirname, join, basename } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { mkdirSync, appendFileSync, existsSync } from 'node:fs';
import { loadProject, readOptional, saveProject } from './storage.js';
import type { Place, Project, View } from './domain.js';
import { restoreSnapshot, type Snapshot } from './snapshot.js';
import { validate, validateProjectView } from './persistence.js';
import { RecentProjects } from './recent-projects.js';
import { RecoveryStore, findRecovery } from './recovery.js';
import { validatedBatch } from './usage-data.js';
import { UsageLog } from './usage-log.js';

const here = dirname(fileURLToPath(import.meta.url));
if (app.isPackaged && !process.env.YGG_SMOKE) {
  const data = join(dirname(process.execPath), 'data');
  mkdirSync(data, { recursive: true });
  app.setPath('userData', data);
  app.setPath('sessionData', data);
  app.setAppLogsPath(join(data, 'logs'));
}
if (process.env.YGG_SMOKE) {
  app.disableHardwareAcceleration();
  const profile = process.env.YGG_TEST_PROFILE ?? join(here, '..', 'artifacts', `smoke-profile-${process.pid}`);
  mkdirSync(profile, { recursive: true }); app.setPath('userData', profile); app.setPath('sessionData', profile);
  app.setAppLogsPath(join(profile, 'logs'));
}
let window: BrowserWindow;
let recent: RecentProjects;
let currentPath: string | undefined, original: string | undefined, dirty = false, busy = false;
let latest: Project | undefined, recovery: RecoveryStore, recoveryVersion = 0, writtenVersion = 0;
let recoveryWrite: Promise<void> | undefined;
let rendererFailed = false, restoring = false, closing = false;
let initial: { project: Project; name: string; migrated: boolean } | undefined;
const filters = [{ name: 'Дерево Иггдрасиль', extensions: ['ygg'] }];
function log(text: string): void {
  try { appendFileSync(join(app.getPath('userData'), 'recovery.log'), `${new Date().toISOString()} ${text}\n`); } catch { /* Logging cannot prevent recovery. */ }
}
async function flushRecovery(waitForLatest = false): Promise<void> {
  if (recoveryWrite) {
    if (!waitForLatest) return;
    await recoveryWrite;
  }
  if (closing || !dirty || !latest || writtenVersion === recoveryVersion) return;
  const version = recoveryVersion, store = recovery;
  const task = store.writeValidated(latest).then(() => { if (store === recovery) writtenVersion = version; });
  recoveryWrite = task;
  try { await task; } finally { if (recoveryWrite === task) recoveryWrite = undefined; }
}
async function recoverRenderer(unresponsive = false): Promise<void> {
  if (restoring || closing) return;
  restoring = true; rendererFailed = true;
  try {
    await flushRecovery(true).catch(e => log(`Recovery write failed: ${String(e)}`));
    const result = await dialog.showMessageBox(window, { type: 'error', title: 'Восстановление дерева',
      message: `${unresponsive ? 'Окно приложения не отвечает.' : 'Окно приложения завершило работу.'}${latest ? ' Полученные изменения доступны для восстановления.' : ''}`,
      buttons: latest ? ['Восстановить окно', 'Сохранить отдельную копию', unresponsive ? 'Подождать' : 'Закрыть'] : ['Восстановить окно', unresponsive ? 'Подождать' : 'Закрыть'], defaultId: 0, cancelId: latest ? 2 : 1 });
    if (latest && result.response === 1) {
      await save(latest, true); // Works in main even when the renderer is gone.
    } else if (result.response !== 0) {
      if (unresponsive) { rendererFailed = false; return; }
      closing = true; window.destroy(); return;
    }
    if (latest) initial = { project: latest, name: currentPath ? basename(currentPath) : 'Восстановленное дерево', migrated: dirty };
    rendererFailed = false;
    if (unresponsive) window.webContents.forcefullyCrashRenderer();
    await window.loadFile(join(here, '..', 'index.html'));
  } catch (e) {
    log(`Renderer recovery failed: ${String(e)}`);
    await dialog.showMessageBox(window, { type: 'error', message: `Не удалось восстановить окно: ${String(e)}. Копии восстановления сохранены в ${join(app.getPath('userData'), 'recovery')}.` });
  } finally { restoring = false; }
}

function assertNoAgentWrite(path: string) {
  if (existsSync(path + '.mcp.lock')) throw new Error('Идёт запись MCP. Повторите после её завершения.');
}
async function save(project: Project, saveAs = false) {
  let path = currentPath;
  if (!path || saveAs) {
    const result = await dialog.showSaveDialog(window, { filters, defaultPath: currentPath ?? 'Моё дерево.ygg' });
    if (result.canceled || !result.filePath) return null;
    path = result.filePath;
  }
  assertNoAgentWrite(path);
  const expected = path === currentPath ? original : await readOptional(path);
  const saved = await saveProject(path, project, expected, new Map(latest?.media.map(image => [image.id,image.dataUrl])));
  currentPath = path; original = saved;
  await recent.remember(path).catch(e => log('Recent projects: ' + String(e)));
  return { name: basename(path) };
}
app.whenReady().then(async () => {
  recent = new RecentProjects(join(app.getPath('userData'), 'recent-projects.json'));
  await recent.load().catch(e => log('Recent projects: ' + String(e)));
  const recoveryDirectory = join(app.getPath('userData'), 'recovery');
  recovery = new RecoveryStore(recoveryDirectory);
  window = new BrowserWindow({ width: 1440, height: 920, minWidth: 1000, minHeight: 650,
    icon: join(here, '..', 'assets', 'yggdrasil.ico'), title: 'Иггдрасиль', backgroundColor: '#1c1c1c', show: !process.env.YGG_SMOKE,
    webPreferences: { preload: join(here, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false,
      backgroundThrottling: !process.env.YGG_SMOKE, offscreen: !!process.env.YGG_SMOKE } });
  window.webContents.session.webRequest.onBeforeSendHeaders({ urls: ['https://tile.openstreetmap.org/*'] }, (details, callback) => {
    callback({ requestHeaders: { ...details.requestHeaders, 'User-Agent': 'Yggdrasil/' + app.getVersion() } });
  });
  window.setMenuBarVisibility(false);
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.webContents.on('render-process-gone', (_, details) => {
    log(`Renderer gone: ${details.reason}, exitCode=${details.exitCode}`);
    void recoverRenderer();
  });
  window.on('unresponsive', () => { log('Renderer unresponsive'); void recoverRenderer(true); });
  const usageLog = new UsageLog(join(app.getPath('userData'), 'diagnostics'));
  let lastUsageWrite = -Infinity;
  ipcMain.handle('usage:record', async (event, data: unknown) => {
    if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) return false;
    const batch = validatedBatch(data);
    if (!batch || Date.now() - lastUsageWrite < 1000) return false;
    lastUsageWrite = Date.now();
    try { await usageLog.append(batch); return true; } catch { return false; }
  });
  async function finishUsage(): Promise<void> {
    if (window.webContents.isDestroyed()) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        window.webContents.executeJavaScript('window.finishUsageStatistics?.()'),
        new Promise(resolve => { timer = setTimeout(resolve, 700); })
      ]);
    } catch { /* Diagnostics cannot block normal exit. */ }
    finally { clearTimeout(timer); }
  }
  ipcMain.handle('book:pdf', async event => {
    if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) return false;
    const target = await dialog.showSaveDialog(window, { title:'Семейная книга', defaultPath:'Семейная книга.pdf',
      filters:[{name:'PDF',extensions:['pdf']}] });
    if (target.canceled || !target.filePath) return false;
    if (!/\.pdf$/i.test(target.filePath)) throw Error('Требуется файл PDF');
    const pdf = await window.webContents.printToPDF({ pageSize:'A4', preferCSSPageSize:true, printBackground:true });
    await writeFile(target.filePath,pdf,{flag:'wx'});
    return true;
  });
  ipcMain.handle('map:credits', () => shell.openExternal('https://www.openstreetmap.org/copyright'));
  ipcMain.handle('map:google', async (_event, query: unknown) => {
    if (typeof query !== 'string' || !query.trim() || query.length > 240) return;
    const url = new URL('https://www.google.com/maps/search/');
    url.search = new URLSearchParams({ api: '1', query: query.trim() }).toString();
    await shell.openExternal(url.href);
  });
  ipcMain.handle('map:search', async (_event, query: unknown, near?: Place): Promise<Place[]> => {
    if (typeof query !== 'string' || query.trim().length < 2 || query.length > 240) return [];
    const url = new URL('https://photon.komoot.io/api/');
    url.searchParams.set('q', query.trim());
    url.searchParams.set('limit', '12');
    // The public instance supports only its default language, de, en and fr.
    // Its default preserves local names, including Russian names in Russia.
    url.searchParams.set('lang', 'default');
    if (near && Number.isFinite(near.longitude) && Math.abs(near.longitude) <= 180 &&
        Number.isFinite(near.latitude) && Math.abs(near.latitude) <= 90) {
      url.searchParams.set('lon', near.longitude.toFixed(2));
      url.searchParams.set('lat', near.latitude.toFixed(2));
      url.searchParams.set('zoom', '9');
    }
    const response = await window.webContents.session.fetch(url.href, {
      signal: AbortSignal.timeout(8000), headers: { 'User-Agent': 'Yggdrasil/' + app.getVersion() }
    });
    if (!response.ok) throw new Error('Поиск места недоступен');
    const data = await response.json() as { features?: { geometry?: { coordinates?: number[] }; properties?: Record<string, string> }[] };
    const places: Place[] = [], seen = new Set<string>();
    for (const feature of data.features ?? []) {
      const [longitude, latitude] = feature.geometry?.coordinates ?? [], props = feature.properties;
      if (!props || longitude === undefined || latitude === undefined || !Number.isFinite(longitude) || !Number.isFinite(latitude)
        || Math.abs(longitude) > 180 || Math.abs(latitude) > 90) continue;
      const label = [...new Set([props.name, [props.street, props.housenumber].filter(Boolean).join(' '),
        props.district, props.city, props.state, props.postcode, props.country].filter(Boolean))].join(', ');
      if (!label || seen.has(label)) continue;
      seen.add(label);
      const precision = props.type === 'country' ? 'country' : ['city','district','locality','county','state'].includes(props.type ?? '') ? 'city' : 'address';
      places.push({ longitude, latitude, label, precision });
    }
    return places;
  });
  ipcMain.handle('project:initial', () => { const value = initial; initial = undefined; return value ?? null; });
  ipcMain.handle('project:checkpoint', (_, data: Snapshot) => {
    if (latest && latest.id !== data.project.id) throw new Error('Проект сменился во время получения копии восстановления.');
    const value = restoreSnapshot(data, latest);
    validate(value, new Map(latest?.media.map(m => [m.id, m.dataUrl])));
    latest = value; recoveryVersion++; return true;
  });
  ipcMain.handle('project:checkpoint-view', (_, id: string, view: View) => {
    if (!latest || latest.id !== id) throw new Error('Проект сменился во время получения копии восстановления.');
    const value = { ...latest, view };
    validateProjectView(value);
    latest = value; recoveryVersion++; return true;
  });
  ipcMain.handle('project:recent', () => recent.list());
  ipcMain.handle('project:open', async (_, requested?: unknown) => {
    if (busy) return null; busy = true;
    try {
      let path = recent.find(requested);
      if (requested !== undefined && !path) throw new Error('Этот проект отсутствует в списке недавних.');
      if (!path) {
        const result = await dialog.showOpenDialog(window, { filters, defaultPath: recent.directory() ?? app.getPath('documents'), properties: ['openFile'] });
        path = result.canceled ? undefined : result.filePaths[0];
        if (!path) return null;
      }
      assertNoAgentWrite(path);
      const loaded = await loadProject(path);
      await recovery.clear(); recovery = new RecoveryStore(recoveryDirectory);
      latest = loaded.project; recoveryVersion++; writtenVersion = recoveryVersion;
      currentPath = path; original = loaded.original;
      await recent.remember(path).catch(e => log('Recent projects: ' + String(e)));
      return { project: loaded.project, name: basename(path), migrated: !!loaded.backupPath };
    } finally { busy = false; }
  });
  ipcMain.handle('project:save', async (_, data: Snapshot, saveAs: boolean) => {
    if (busy) return null; busy = true;
    try {
      const value = restoreSnapshot(data, latest);
      const result = await save(value, saveAs);
      if (result) { latest = value; recoveryVersion++; }
      return result;
    } finally { busy = false; }
  });
  ipcMain.on('project:dirty', (_, value: boolean) => { dirty = value === true; window.setDocumentEdited(dirty); });
  ipcMain.handle('project:recovery-clear', async () => { if (!dirty) await recovery.clear(); });
  setInterval(() => { void flushRecovery().catch(e => {
    log(`Recovery write failed: ${String(e)}`);
    if (!rendererFailed) window.webContents.send('project:recovery-error', 'Не удалось записать копию восстановления. Сохраните проект вручную.');
  }); }, 10_000).unref();
  window.on('close', event => {
    if (closing) return;
    if (rendererFailed) { event.preventDefault(); void recoverRenderer(); return; }
    if (busy) { event.preventDefault(); return; }
    if (!dirty) { event.preventDefault(); busy = true; void Promise.allSettled([recovery.clear().catch(e => log(String(e))), finishUsage()]).finally(() => { closing = true; window.close(); }); return; }
    const choice = dialog.showMessageBoxSync(window, { type: 'warning', title: 'Несохранённые изменения',
      message: 'Сохранить изменения перед закрытием?', buttons: ['Сохранить', 'Отмена', 'Закрыть без сохранения'], defaultId: 0, cancelId: 1 });
    event.preventDefault();
    if (choice === 2) { busy = true; void Promise.allSettled([recovery.clear().catch(e => log(String(e))), finishUsage()]).finally(() => { closing = true; window.close(); }); }
    if (choice === 0) window.webContents.send('project:save-before-close');
  });
  ipcMain.on('project:close-saved', () => { if (!dirty) window.close(); });
  if (!process.env.YGG_SMOKE || process.env.YGG_RECOVERY_TEST) {
    const recovered = await findRecovery(recoveryDirectory).catch(e => { log(`Recovery scan failed: ${String(e)}`); return undefined; });
    if (recovered) {
      const choice = process.env.YGG_SMOKE && process.env.YGG_RECOVERY_TEST ? { response: 0 } : await dialog.showMessageBox(window, { type: 'warning', title: 'Найдены несохранённые изменения',
        message: 'Открыть последнее дерево из копии восстановления?', buttons: ['Восстановить', 'Позже'], defaultId: 0, cancelId: 1 });
      if (choice.response === 0) {
        recovery = new RecoveryStore(recoveryDirectory, recovered.session, recovered.files);
        latest = recovered.project; dirty = true; recoveryVersion++;
        initial = { project: latest, name: 'Восстановленное дерево — сохраните как', migrated: true };
      }
    }
  }
  void window.loadFile(join(here, '..', 'index.html'));
});
app.on('window-all-closed', () => app.quit());
