import type { Media, PortraitFrame } from './domain.js';
import { cropRectangle, defaultPortraitFrame } from './portrait.js';

interface Entry { media: Media; frame: PortraitFrame; bitmap?: ImageBitmap; failed?: boolean }
/** Only small, already cropped card thumbnails survive decoding. Originals stay in media. */
export class PortraitCache {
  private entries = new Map<string, Entry>();
  private queue: { key: string; entry: Entry }[] = [];
  private wanted = new Set<string>();
  private decoding = 0;
  constructor(private ready: () => void, private cardImage?: (media: Media, frame: PortraitFrame) => string | undefined) {}
  beginFrame(): void { this.wanted.clear(); }
  get(media: Media, frame = defaultPortraitFrame()): ImageBitmap | undefined {
    const key = JSON.stringify([media.id, frame]); this.wanted.add(key);
    let entry = this.entries.get(key);
    if (entry && entry.media.dataUrl !== media.dataUrl) { entry.bitmap?.close(); this.entries.delete(key); entry = undefined; }
    if (!entry) {
      entry = { media, frame: { ...frame } }; this.entries.set(key, entry);
      this.queue.push({ key, entry }); this.decodeQueued();
    }
    this.entries.delete(key); this.entries.set(key,entry);
    return entry.bitmap;
  }
  endFrame(): void {
    let spare = Math.max(0,this.entries.size-this.wanted.size-128);
    for (const [key,entry] of this.entries) {
      if (this.wanted.has(key) || (entry.bitmap && spare <= 0)) continue;
      if (entry.bitmap) { entry.bitmap.close(); }
      this.entries.delete(key); spare--;
    }
    this.queue = this.queue.filter(({ key, entry }) => this.entries.get(key) === entry);
  }
  clear(): void {
    for (const entry of this.entries.values()) entry.bitmap?.close();
    this.entries.clear(); this.wanted.clear(); this.queue.length=0;
  }
  private decodeQueued(): void {
    while (this.decoding < (this.cardImage ? 4 : 1) && this.queue.length) {
      const {key,entry} = this.queue.shift()!;
      if (this.entries.get(key) !== entry) continue;
      this.decoding++; void this.decode(key,entry);
    }
  }
  private async decode(key: string, entry: Entry): Promise<void> {
    try {
      const image = new Image(), small = this.cardImage?.(entry.media,entry.frame);
      image.src = small ?? entry.media.dataUrl;
      try { await image.decode(); }
      catch (error) {
        if (!small || this.entries.get(key)!==entry) throw error;
        image.src=entry.media.dataUrl; await image.decode();
      }
      if (this.entries.get(key)!==entry) return;
      const crop = cropRectangle(image.naturalWidth, image.naturalHeight, entry.frame);
      const canvas = new OffscreenCanvas(160, 160), ctx = canvas.getContext('2d')!;
      ctx.drawImage(image, crop.x, crop.y, crop.size, crop.size, 0, 0, 160, 160);
      entry.bitmap=canvas.transferToImageBitmap(); this.ready();
    } catch { entry.failed=true; }
    finally { this.decoding--; this.decodeQueued(); }
  }
}
