import assert from 'node:assert/strict';
import { test } from 'node:test';
import { drawSnow } from '../dist/holiday.js';

const width = 1100, height = 800;
function flakes(camera, time = 3, seed = 913) {
  const points = [];
  const context = {
    clearRect() {}, beginPath() {}, moveTo() {}, fill() {},
    arc(x, y, radius) { points.push({ x, y, radius }); },
  };
  drawSnow(context, camera, width, height, time, seed);
  return points;
}

function contains(points, x, y, radius) {
  return points.some(p => Math.abs(p.x - x) < .001 && Math.abs(p.y - y) < .001
    && Math.abs(p.radius - radius) < .001);
}

test('snow stays in world coordinates through camera pan and zoom', () => {
  const original = flakes({ x: 0, y: 0, zoom: 1 });
  const camera = { x: 74, y: -37, zoom: 1.06 };
  const moved = flakes(camera);
  const inside = original.map(({ x, y, radius }) => ({ x: camera.x + x * camera.zoom,
    y: camera.y + y * camera.zoom, radius: radius * camera.zoom }))
    .filter(p => p.x > 10 && p.x < width - 10 && p.y > 10 && p.y < height - 10);
  assert.ok(inside.length > 10);
  for (const p of inside) assert.ok(contains(moved, p.x, p.y, p.radius));
});

test('snow falls in a stable random field without repeating a fixed strip', () => {
  const camera = { x: 0, y: 0, zoom: 1 };
  const original = flakes(camera);
  assert.deepEqual(flakes(camera), original);
  assert.notDeepEqual(flakes(camera, 3, 971), original);
  assert.notDeepEqual(flakes(camera, 4), original);
  assert.ok(original.every(p => !contains(original, p.x + 211, p.y + 230, p.radius)));
});
