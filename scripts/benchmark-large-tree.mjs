import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';
import { launchTestApp } from './electron-test.mjs';

const [file, ...executables] = process.argv.slice(2);
if (!file || !executables.length) throw new Error('Usage: node scripts/benchmark-large-tree.mjs <project.ygg> <Yggdrasil.exe> [<Yggdrasil.exe>...]');
const path = resolve(file);
const input = await readFile(path, 'utf8');
const seed = 'ck2-dynasty-496', second = 'ck2-dynasty-52';

for (const executable of executables) {
  const packaged = resolve(executable);
  const directory = join(dirname(packaged), 'resources', 'app');
  const { version } = JSON.parse(await readFile(join(directory, 'package.json'), 'utf8'));
  console.error(`Starting ${version}`);
  const app = await launchTestApp({ packaged });
  const measurements = { version };
  try {
    const page = await app.firstWindow(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await app.evaluate(({ dialog, BrowserWindow }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
      dialog.showMessageBoxSync = () => 2;
      dialog.showMessageBox = async () => ({ response: 2, checkboxChecked: false });
      BrowserWindow.getAllWindows()[0].webContents.setFrameRate?.(60);
    }, path);
    await page.evaluate(async () => {
      const { TreeCanvas } = await import(new URL('./dist/canvas.js', location.href).href);
      window.treeBenchmark = { draws: 0, workers: 0, tree: undefined };
      const draw = TreeCanvas.prototype.draw;
      TreeCanvas.prototype.draw = function () {
        window.treeBenchmark.tree = this;
        draw.call(this);
        window.treeBenchmark.draws++;
      };
      let clickStart = 0;
      document.addEventListener('pointerdown', event => {
        if (event.target.id === 'canvas') clickStart = performance.now();
      }, true);
      document.addEventListener('pointerdown', event => {
        if (event.target.id === 'canvas') window.treeBenchmark.selectHandlerMs = performance.now() - clickStart;
      });
      const NativeWorker = window.Worker;
      window.Worker = class extends NativeWorker {
        constructor(url, options) {
          super(url, options);
          this.addEventListener('message', event => { if (event.data?.nodes) window.treeBenchmark.workers++; });
        }
      };
    });
    const measure = async (key, action, count) => {
      const draws = await page.evaluate(() => window.treeBenchmark.draws);
      const start = performance.now();
      await action();
      await page.waitForFunction(({ count, draws }) => window.treeBenchmark.draws > draws &&
        document.querySelector('#count').textContent.endsWith(`· ${count} на холсте`),
      { count, draws }, { timeout: 90_000, polling: 20 });
      measurements[key] = Math.round(performance.now() - start);
      console.error(`${version} ${key} ${measurements[key]} ms`);
    };
    await page.waitForSelector('#first-root');
    await page.locator('#open').click();
    await measure('openMs', () => page.locator('#open-other').click(), 899);
    const filter = page.locator('#house-filter');
    assert.equal(await filter.inputValue(), seed);
    const point = await page.evaluate(() => {
      const tree = window.treeBenchmark.tree, project = tree.project(), camera = project.view.camera;
      const canvas = tree.element.getBoundingClientRect();
      for (const person of project.people) {
        if (person.id === tree.selected() || person.houseId !== project.view.houseId) continue;
        const node = project.view.nodes[person.id];
        if (!node) continue;
        const x = (node.x + 20) * camera.zoom + camera.x, y = (node.y + 20) * camera.zoom + camera.y;
        if (x > 0 && x < canvas.width && y > 0 && y < canvas.height) return [canvas.x + x, canvas.y + y];
      }
      throw new Error('No second card in the initial viewport');
    });
    await measure('selectMs', () => page.mouse.click(...point), 899);
    measurements.selectHandlerMs = +(await page.evaluate(() => window.treeBenchmark.selectHandlerMs)).toFixed(1);
    await measure('switchHouseMs', () => filter.selectOption(second), 221);
    await measure('allHousesMs', () => filter.selectOption(''), 97907);
    measurements.canvas = await page.evaluate(() => {
      const tree = window.treeBenchmark.tree, camera = tree.project().view.camera, originalY = camera.y, draws = [];
      for (let i = 0; i < 4; i++) {
        camera.y = originalY + i * 20;
        const start = performance.now(); tree.draw(); draws.push(performance.now() - start);
      }
      camera.y = originalY;
      draws.sort((a, b) => a - b);
      return { viewport: [tree.element.clientWidth, tree.element.clientHeight], zoom: camera.zoom,
        medianMs: +((draws[1] + draws[2]) / 2).toFixed(1), maxMs: +draws.at(-1).toFixed(1) };
    });
    measurements.workerResults = await page.evaluate(() => window.treeBenchmark.workers);
    console.error(`${version} canvas ${JSON.stringify(measurements.canvas)}, worker results ${measurements.workerResults}`);
    assert.deepEqual(errors, []);
  } finally { await app.close(); }

  const module = name => import(pathToFileURL(join(directory, 'dist', name + '.js')).href);
  const { decode } = await module('persistence'), { visiblePeople } = await module('domain');
  const project = decode(input).project;
  const ancestor = project.people.find(p => p.houseId === seed && p.birth?.year === 7846 && p.names.given === 'Эйнар');
  assert.ok(ancestor);
  project.view.houseId = undefined;
  project.view.filter = 'descendants';
  project.view.focusId = ancestor.id;
  const start = performance.now();
  assert.equal(visiblePeople(project).size, 1937);
  measurements.descendantsMs = Math.round(performance.now() - start);
  console.log(JSON.stringify(measurements));
}
