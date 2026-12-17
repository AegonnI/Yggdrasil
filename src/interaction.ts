export type Intent = 'root' | 'child' | 'sibling' | 'child-stay' | 'parent' | 'deeper' | 'previous' | 'next' | 'blank' | 'edit' | 'fit' | 'save' | 'open' | 'undo' | 'redo';
export function keyIntent(e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>, editing: boolean): Intent | undefined {
  const mod = e.ctrlKey || e.metaKey;
  if (mod && !e.altKey) {
    if (e.key.toLowerCase() === 's') return 'save';
    if (e.key.toLowerCase() === 'o') return 'open';
    if (!editing && e.key.toLowerCase() === 'z') return e.shiftKey ? 'redo' : 'undo';
  }
  if (editing || mod || e.altKey) return;
  if (e.key === 'Tab') return e.shiftKey ? 'child' : 'child-stay';
  const map: Record<string, Intent> = { n: 'root', N: 'root', Enter: 'sibling', ArrowUp: 'parent',
    ArrowDown: 'deeper', ArrowLeft: 'previous', ArrowRight: 'next', F3: 'blank', F2: 'edit', Home: 'fit' };
  return map[e.key];
}
