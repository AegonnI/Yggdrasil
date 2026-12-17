// Only fixed control and area names may be written to the local summary.
const CONTROLS = [
  'preferences', 'view-mode', 'ui-font', 'tree-font', 'selection-sparks', 'jump-relatives',
  'root', 'first-root', 'child', 'create-primary-parent', 'open', 'save', 'save-as', 'undo', 'redo',
  'tree-search', 'filter', 'house-filter', 'house-lists', 'fit', 'zoom-in', 'zoom-out', 'layout-mode',
  'gallery', 'person-gallery', 'birth-map', 'show-stats', 'card-biography', 'edit-biography',
  'change-primary', 'change-secondary', 'mother', 'repeat-parent-search', 'new-mother',
  'gallery-query', 'sex-list', 'event-density', 'mobile-mode', 'mobile-person'
] as const;
const AREAS = ['area.inspector', 'area.dialog', 'area.statistics', 'area.preferences', 'area.tools', 'area.relatives'] as const;
const TREE_ACTIONS = ['tree.card', 'tree.edge', 'tree.background'] as const;
export const ACTIONS = [...CONTROLS, ...AREAS, ...TREE_ACTIONS];
export type Action = typeof ACTIONS[number];
export type CanvasAction = typeof TREE_ACTIONS[number];
const emptyMetrics = () => ({
  draws: 0, drawMs: 0, drawMaxMs: 0, slowDraws: 0,
  frameIntervals: 0, frameMs: 0, slowFrames: 0,
  queuedFrames: 0, waitMs: 0, waitMaxMs: 0, longTasks: 0, longTaskMs: 0
});
type Metrics = ReturnType<typeof emptyMetrics>;
export type UsageDay = { actions: Partial<Record<Action, number>>; metrics: Metrics };
export const emptyDay = (): UsageDay => ({ actions: {}, metrics: emptyMetrics() });
const metricKeys = Object.keys(emptyMetrics()) as (keyof Metrics)[];
const maxMetrics = new Set<keyof Metrics>(['drawMaxMs', 'waitMaxMs']);
function safeNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.min(value, 1_000_000_000) : 0;
}
export function mergeDay(target: UsageDay, source: UsageDay): void {
  for (const action of ACTIONS) {
    const count = safeNumber(source.actions?.[action]);
    if (count) target.actions[action] = safeNumber((target.actions[action] ?? 0) + count);
  }
  for (const metric of metricKeys) {
    const value = safeNumber(source.metrics?.[metric]);
    if (maxMetrics.has(metric)) target.metrics[metric] = Math.max(target.metrics[metric], value);
    else target.metrics[metric] = safeNumber(target.metrics[metric] + value);
  }
}

export type UsageBatch = UsageDay & { schemaVersion: 1 };
const actionKeys = new Set<string>(ACTIONS);
const allowedMetrics = new Set<string>(metricKeys);
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function numberEntries(value: Record<string, unknown>, keys: ReadonlySet<string>, integers = false): boolean {
  return Object.entries(value).every(([key, count]) => keys.has(key) && typeof count === 'number'
    && Number.isFinite(count) && count >= 0 && count <= 1_000_000_000 && (!integers || Number.isInteger(count)));
}
export function validatedBatch(input: unknown): UsageBatch | undefined {
  if (!record(input) || input.schemaVersion !== 1 || Object.keys(input).length !== 3
    || !record(input.actions) || !record(input.metrics)) return;
  if (!numberEntries(input.actions, actionKeys, true) || !numberEntries(input.metrics, allowedMetrics)) return;
  const day = emptyDay();
  mergeDay(day, input as unknown as UsageBatch);
  if (!Object.keys(day.actions).length && !metricKeys.some(key => day.metrics[key] > 0)) return;
  return { schemaVersion: 1, ...day };
}
