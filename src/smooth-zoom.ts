export class SmoothZoom {
  private frame = 0;
  private target?: number;

  cancel(): void {
    cancelAnimationFrame(this.frame); this.target = undefined;
  }
  by(current: number, factor: number, min: number, max: number, apply: (zoom: number) => void): void {
    const target = Math.min(max, Math.max(min, (this.target ?? current) * factor));
    this.cancel(); this.target = target;
    const start = performance.now();
    const step = (time: number) => {
      const t = Math.min(1, Math.max(0, (time - start) / 180));
      apply(t === 1 ? target : current * Math.pow(target / current, 1 - (1 - t) ** 3));
      if (t < 1) this.frame = requestAnimationFrame(step);
      else this.target = undefined;
    };
    this.frame = requestAnimationFrame(step);
  }
}
