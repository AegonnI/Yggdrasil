import type { PortraitFrame } from './domain.js';
export const MAX_PORTRAIT_ZOOM = 32;
export const defaultPortraitFrame = (): PortraitFrame => ({ shape: 'rounded', x: 0.5, y: 0.5, zoom: 1 });
export function cropRectangle(width: number, height: number, frame = defaultPortraitFrame()) {
  const size = Math.min(width, height) / frame.zoom;
  return { x: (width - size) * frame.x, y: (height - size) * frame.y, size };
}
/** Identical crop and mask for the editor preview and the actual card. Original media stays intact. */
export function drawPortrait(ctx: CanvasRenderingContext2D, image: HTMLImageElement | ImageBitmap, frame = defaultPortraitFrame(), x = 0, y = 0, size = 280): void {
  const crop = cropRectangle('naturalWidth' in image ? image.naturalWidth : image.width, 'naturalHeight' in image ? image.naturalHeight : image.height, frame);
  ctx.save(); ctx.beginPath();
  if (frame.shape === 'circle') ctx.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2);
  else ctx.roundRect(x, y, size, size, size * 0.18);
  ctx.clip(); ctx.fillStyle = '#202020'; ctx.fillRect(x, y, size, size);
  ctx.drawImage(image, crop.x, crop.y, crop.size, crop.size, x, y, size, size); ctx.restore();
}
