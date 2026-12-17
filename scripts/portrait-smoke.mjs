import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { launchTestApp } from './electron-test.mjs';

// Generated JPEGs exercise every EXIF orientation without embedding private photos.
const app = await launchTestApp();
try {
  const page = await app.firstWindow();
  const results = await page.evaluate(async () => {
    const { PortraitCache } = await import('./dist/portrait-cache.js');
    const { cropRectangle } = await import('./dist/portrait.js');
    window.comparePortrait = async (media, frame) => {
      const image = new Image(); image.src = media.dataUrl; await image.decode();
      let cache;
      const bitmap = await Promise.race([
        new Promise(resolve => {
          cache = new PortraitCache(() => resolve(cache.get(media, frame)));
          cache.beginFrame(); cache.get(media, frame); cache.endFrame();
        }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('Portrait decoding timed out')), 10000)),
      ]);
      const a = new OffscreenCanvas(160, 160), b = new OffscreenCanvas(160, 160);
      const ac = a.getContext('2d'), bc = b.getContext('2d');
      const crop = cropRectangle(image.naturalWidth, image.naturalHeight, frame);
      ac.drawImage(image, crop.x, crop.y, crop.size, crop.size, 0, 0, 160, 160);
      bc.drawImage(bitmap, 0, 0);
      const x = ac.getImageData(0, 0, 160, 160).data, y = bc.getImageData(0, 0, 160, 160).data;
      let error = 0; for (let i = 0; i < x.length; i++) error += Math.abs(x[i] - y[i]);
      cache.beginFrame(); cache.endFrame();
      return error / x.length;
    };
    const source = new OffscreenCanvas(480, 800), ctx = source.getContext('2d');
    for (let y = 0; y < 800; y += 40) for (let x = 0; x < 480; x += 40) {
      ctx.fillStyle = `rgb(${x / 480 * 255},${y / 800 * 255},${(x + y) % 255})`; ctx.fillRect(x, y, 40, 40);
    }
    const jpeg = new Uint8Array(await (await source.convertToBlob({ type: 'image/jpeg', quality: .95 })).arrayBuffer()), results = [];
    for (let orientation = 1; orientation <= 8; orientation++) {
      // JPEG APP1: Exif + little-endian TIFF with one Orientation tag.
      const exif = Uint8Array.from([255,225,0,34,69,120,105,102,0,0,73,73,42,0,8,0,0,0,1,0,18,1,3,0,1,0,0,0,orientation,0,0,0,0,0,0,0]);
      const data = new Uint8Array(jpeg.length + exif.length); data.set(jpeg.subarray(0, 2)); data.set(exif, 2); data.set(jpeg.subarray(2), 2 + exif.length);
      let binary = ''; for (const byte of data) binary += String.fromCharCode(byte);
      const media = { id: `orientation-${orientation}`, dataUrl: 'data:image/jpeg;base64,' + btoa(binary) };
      results.push({ orientation, error: await window.comparePortrait(media, { shape: 'rounded', x: .67, y: .07, zoom: 2.98 }) });
    }
    return results;
  });
  for (const result of results) assert.ok(result.error < 1, `EXIF orientation ${result.orientation}: crop differs by ${result.error}`);
  if (process.env.YGG_PORTRAIT_PROJECT) {
    const path = process.env.YGG_PORTRAIT_PROJECT, before = await readFile(path), project = JSON.parse(before);
    const person = project.people.find(p => p.names.given === 'Роман' && p.names.family === 'Якшин');
    assert.ok(person?.portraitId, 'Expected Roman Yakshin portrait');
    const media = project.media.find(m => m.id === person.portraitId), frame = project.view.portraits[person.id];
    const error = await page.evaluate(({ media, frame }) => window.comparePortrait(media, frame), { media, frame });
    // Large JPEGs can use different downsampling in HTMLImageElement/ImageBitmap.
    // Allow raster filtering differences; the old wrong crop differs by >50.
    assert.ok(error < 5, `Real portrait crop differs by ${error}`);
    assert.equal(createHash('sha256').update(await readFile(path)).digest('hex'), createHash('sha256').update(before).digest('hex'));
    console.log(`PASS: real portrait matches preview (mean pixel difference ${error}); source SHA-256 unchanged`);
  }
  console.log('PASS: preview and card thumbnail crops match for all eight JPEG orientations');
} finally { await app.close(); }
