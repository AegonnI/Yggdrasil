export interface Bounds { left: number; top: number; right: number; bottom: number }
interface Bucket<T extends Bounds> extends Bounds { items?: T[]; children?: Bucket<T>[] }

export function intersects(a: Bounds, b: Bounds): boolean {
  return a.left <= b.right && a.right >= b.left && a.top <= b.bottom && a.bottom >= b.top;
}

/** Packed rectangles. Keep long connections once instead of inserting them into every cell. */
export class SpatialIndex<T extends Bounds> {
  private readonly roots: Bucket<T>[];

  constructor(items: T[]) {
    const size = 16;
    const pack = <R extends Bounds>(values: R[], make: (group: R[]) => Bucket<T>): Bucket<T>[] => {
      const ordered = [...values].sort((a, b) => a.left + a.right - b.left - b.right);
      const sliceSize = size * Math.ceil(Math.sqrt(ordered.length / size));
      const result: Bucket<T>[] = [];
      for (let i = 0; i < ordered.length; i += sliceSize) {
        const slice = ordered.slice(i, i + sliceSize).sort((a, b) => a.top + a.bottom - b.top - b.bottom);
        for (let j = 0; j < slice.length; j += size) result.push(make(slice.slice(j, j + size)));
      }
      return result;
    };
    const bounds = (values: Bounds[]) => {
      let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
      for (const value of values) {
        left = Math.min(left, value.left); top = Math.min(top, value.top);
        right = Math.max(right, value.right); bottom = Math.max(bottom, value.bottom);
      }
      return { left, top, right, bottom };
    };
    if (items.length <= 256) { this.roots = items.length ? [{ ...bounds(items), items }] : []; return; }
    let level = pack(items, group => ({ ...bounds(group), items: group }));
    while (level.length > size) level = pack(level, group => ({ ...bounds(group), children: group }));
    this.roots = level;
  }

  find(area: Bounds): T[] {
    const result: T[] = [], pending = [...this.roots];
    while (pending.length) {
      const bucket = pending.pop()!;
      if (!intersects(bucket, area)) continue;
      if (bucket.children) pending.push(...bucket.children);
      else for (const item of bucket.items!) if (intersects(item, area)) result.push(item);
    }
    return result;
  }
}
