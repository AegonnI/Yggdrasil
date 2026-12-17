import type { Media } from './domain.js';

/** Decode only preview tiles near the viewport, one original at a time. */
export class GalleryPreviews {
  private readonly media = new WeakMap<HTMLImageElement, Media>();
  private readonly cache = new Map<Media,string>();
  private readonly queue = new Set<HTMLImageElement>();
  private active = false;
  private generation = 0;
  private readonly observer = new IntersectionObserver(entries => {
    for (const entry of entries) if (entry.isIntersecting) {
      const img = entry.target as HTMLImageElement;
      this.observer.unobserve(img);
      this.queue.add(img);
    }
    void this.drain();
  }, { rootMargin: '160px' });

  observe(img: HTMLImageElement, media: Media): void {
    this.media.set(img,media);
    this.observer.observe(img);
  }
  resume(root: HTMLElement): void {
    root.querySelectorAll('img').forEach(img => {
      if (this.media.has(img) && !img.hasAttribute('src')) this.observer.observe(img);
    });
  }
  pause(): void { this.observer.disconnect(); this.queue.clear(); this.generation++; }
  clear(): void { this.pause(); this.cache.clear(); }

  private async drain(): Promise<void> {
    if (this.active) return;
    this.active = true;
    try {
      for (const img of this.queue) {
        this.queue.delete(img);
        const media = this.media.get(img);
        if (!media || !img.isConnected) continue;
        const generation = this.generation;
        try {
          let url = this.cache.get(media);
          if (!url) {
            const source = new Image(); source.src = media.dataUrl;
            await source.decode();
            if (generation !== this.generation) continue;
            const scale = Math.min(1,480/Math.max(source.naturalWidth,source.naturalHeight));
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1,Math.round(source.naturalWidth*scale));
            canvas.height = Math.max(1,Math.round(source.naturalHeight*scale));
            canvas.getContext('2d')!.drawImage(source,0,0,canvas.width,canvas.height);
            url = canvas.toDataURL('image/webp',.83);
            this.cache.set(media,url);
            if (this.cache.size > 96) this.cache.delete(this.cache.keys().next().value!);
          }
          if (img.isConnected) img.src = url;
        } catch {
          if (generation === this.generation && img.isConnected) img.src = media.dataUrl;
        }
      }
    } finally { this.active = false; }
  }
}
