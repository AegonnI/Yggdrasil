import { cp, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import electronPath from 'electron';

if (process.platform !== 'win32' || process.arch !== 'x64') {
  throw new Error('Build this Windows x64 package on Windows x64.');
}
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
// A new directory for every build: never overwrite an existing portable profile or project.
const output = join(root, 'release', `Yggdrasil-${manifest.version}-win-x64-${Date.now()}`);
await mkdir(output, { recursive: true });
await cp(dirname(electronPath), output, {
  recursive: true,
  filter: source => !source.endsWith('default_app.asar'),
});
await rename(join(output, 'electron.exe'), join(output, 'Yggdrasil.exe'));
execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',
  join(root,'scripts','windows-icon.ps1'),'-Executable',join(output,'Yggdrasil.exe'),'-Icon',join(root,'assets','yggdrasil.ico')],
  {windowsHide:true,stdio:'inherit'});
const app = join(output, 'resources', 'app');
await mkdir(app, { recursive: true });
for (const file of ['dist', 'index.html', 'styles.css', 'world-map.svg', 'assets']) {
  await cp(join(root, file), join(app, file), { recursive: true });
}
await cp(join(root,'scripts','mcp-owner.ps1'),join(app,'dist','mcp','owner.ps1'));
const guide = await readFile(join(root,'docs','MCP.md'),'utf8');
await writeFile(join(output,'MCP.md'), guide);
const toml = guide.replaceAll('\r\n','\n').split('```toml\n')[1].split('```')[0];
await writeFile(join(output,'codex-mcp.example.toml'),toml);
for (const write of [false,true]) {
  const cmd = ['@echo off','setlocal','set "ELECTRON_RUN_AS_NODE=1"',
    '"%~dp0Yggdrasil.exe" "%~dp0resources\\app\\dist\\mcp\\stdio.js"' + (write?' --write':''),
    'exit /b %errorlevel%',''].join('\r\n');
  await writeFile(join(output,write?'MCP-write.cmd':'MCP.cmd'),cmd,'ascii');
}
await writeFile(join(app, 'package.json'), JSON.stringify({
  name: manifest.name, productName: 'Иггдрасиль', version: manifest.version,
  type: 'module', main: 'dist/main.js',
}, null, 2));
await writeFile(join(output, 'Прочитайте.txt'), '\ufeff' + [
  'Иггдрасиль — переносная версия для Windows 11 x64',
  '',
  'Откройте Yggdrasil.exe. Установка и Node.js не нужны.',
  'Локальный MCP для ИИ запускается отдельно. См. MCP.md.',
  'Переносите всю папку целиком: EXE нужны соседние файлы.',
  'Расположите приложение в папке, доступной для записи.',
  'Служебные данные создаются в папке data рядом с EXE.',
  'Деревья открываются и сохраняются через кнопки приложения в файлах .ygg.',
  'Сохраняйте дерево кнопкой «Сохранить». Резервные .bak находятся рядом с .ygg.',
  'Несохранённые изменения копируются в data/recovery каждые 10 секунд.',
  'После сбоя приложение предлагает восстановление; затем сохраните дерево.',
  'После перезапуска восстанавливаются применённые данные; последние секунды и черновики могут быть потеряны.',
  'При переносе на другой компьютер скопируйте также ваши файлы .ygg.',
  'При обновлении используйте новую папку; сохраните свои деревья и резервные копии.',
  'Сборка без цифровой подписи. Windows 8/8.1 не поддерживаются.',
].join('\r\n'), 'utf8');
console.log(output);
