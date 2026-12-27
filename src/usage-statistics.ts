import { ACTIONS, emptyDay, mergeDay, validatedBatch, type Action, type CanvasAction, type UsageBatch } from './usage-data.js';

const actionSet = new Set<string>(ACTIONS);
const preferenceKey = 'ygg-usage-enabled-v1';
const flushInterval = 120_000;

export function installUsageStatistics(send: (batch: UsageBatch) => Promise<boolean>) {
  const preference = document.querySelector<HTMLInputElement>('#usage-collection')!;
  const status = document.getElementById('usage-status')!;
  try { preference.checked = localStorage.getItem(preferenceKey) !== '0'; } catch { /* Defaults for this session. */ }

  let pending = emptyDay(), collecting = 0;
  let previousFrame = 0, lastFlush = -Infinity;
  let sending: Promise<void> | undefined;
  let observer: PerformanceObserver | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  function count(action: Action): void {
    if (!preference.checked || document.hidden) return;
    const day = pending;
    day.actions[action] = (day.actions[action] ?? 0) + 1;
  }
  function control(event: Event): void {
    if (!event.isTrusted || !(event.target instanceof Element)) return;
    const selector = event.type === 'change' ? 'input,select' : 'button,summary';
    const target = event.target.closest(selector);
    if (!target || (target instanceof HTMLElement && target.id.startsWith('usage-'))) return;
    if (target.matches('#filter button[data-filter]')) { count('filter'); return; }
    if (actionSet.has(target.id)) { count(target.id as Action); return; }
    const area = target.closest('#preferences-panel,#relatives-panel,.inspector,#editor-dialog,#stats-panel,.tools');
    if (!area) return;
    if (area.id === 'preferences-panel') count('area.preferences');
    else if (area.id === 'relatives-panel') count('area.relatives');
    else if (area.id === 'editor-dialog') count('area.dialog');
    else if (area.id === 'stats-panel') count('area.statistics');
    else if (area.classList.contains('inspector')) count('area.inspector');
    else count('area.tools');
  }
  function reset(): void {
    pending = emptyDay();
    previousFrame = 0;
  }
  function flush(force = false): Promise<void> | undefined {
    if (!preference.checked) return;
    if (sending) return sending;
    if (!force && performance.now() - lastFlush < flushInterval) return;
    const batch = validatedBatch({ schemaVersion: 1, ...pending });
    if (!batch) return;
    lastFlush = performance.now();
    const generation = collecting;
    pending = emptyDay();
    sending = Promise.resolve().then(() => send(batch)).catch(() => false).then(saved => {
      if (!saved && collecting === generation && preference.checked) mergeDay(pending, batch);
    }).finally(() => { sending = undefined; });
    return sending;
  }
  const pageHide = () => { void flush(); };
  function visibility(): void {
    previousFrame = 0;
    if (document.hidden) void flush();
  }
  function collectionChanged(): void {
    observer?.disconnect();
    clearInterval(timer);
    document.removeEventListener('click', control, true);
    document.removeEventListener('change', control, true);
    document.removeEventListener('visibilitychange', visibility);
    window.removeEventListener('pagehide', pageHide);
    observer = undefined;
    collecting++;
    if (!preference.checked) { reset(); return; }
    document.addEventListener('click', control, true);
    document.addEventListener('change', control, true);
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', pageHide);
    timer = setInterval(() => { void flush(); }, flushInterval);
    if (typeof PerformanceObserver !== 'undefined' && PerformanceObserver.supportedEntryTypes.includes('longtask')) {
      observer = new PerformanceObserver(list => {
        if (!preference.checked || document.hidden) return;
        const metrics = pending.metrics;
        for (const task of list.getEntries()) { metrics.longTasks++; metrics.longTaskMs += Math.round(task.duration); }
      });
      observer.observe({ type: 'longtask' });
    }
  }

  window.addEventListener('storage', event => {
    if (event.key === preferenceKey) {
      preference.checked = event.newValue !== '0';
      collectionChanged();
    }
  });
  preference.onchange = () => {
    try { localStorage.setItem(preferenceKey, preference.checked ? '1' : '0'); } catch { /* Session only. */ }
    collectionChanged();
    status.textContent = preference.checked ? 'Сбор включён.' : 'Сбор остановлен.';
  };
  collectionChanged();
  return {
    enabled: () => preference.checked,
    finish: async () => { await sending; await flush(true); },
    canvasAction: (action: CanvasAction) => count(action),
    measureFrame(frameTime: number, drawMs: number, queuedAt: number, waitMs: number): void {
      if (!preference.checked || document.hidden) return;
      const metrics = pending.metrics;
      metrics.draws++;
      metrics.drawMs += drawMs;
      metrics.drawMaxMs = Math.max(metrics.drawMaxMs, drawMs);
      if (drawMs > 16.7) metrics.slowDraws++;
      metrics.queuedFrames++;
      metrics.waitMs += waitMs;
      metrics.waitMaxMs = Math.max(metrics.waitMaxMs, waitMs);
      const interval = frameTime - previousFrame;
      // FPS only uses frames requested promptly after the previous frame, excluding idle time.
      if (previousFrame && queuedAt - previousFrame <= 28 && interval > 0) {
        metrics.frameIntervals++;
        metrics.frameMs += interval;
        if (interval > 33.4) metrics.slowFrames++;
      }
      previousFrame = frameTime;
    }
  };
}
