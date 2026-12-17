import { visiblePeople, type Person, type Project } from './domain.js';
export const normalizedName = (s: string) => s.trim().replace(/\s+/g, ' ').normalize('NFC').toLocaleLowerCase('ru');
export function roman(number: number): string {
  if (number > 3999) return String(number);
  let result = '';
  for (const [n, text] of [[1000,'M'],[900,'CM'],[500,'D'],[400,'CD'],[100,'C'],[90,'XC'],[50,'L'],[40,'XL'],[10,'X'],[9,'IX'],[5,'V'],[4,'IV'],[1,'I']] as const) {
    while (number >= n) { result += text; number -= n; }
  }
  return result;
}
export function generationDepths(p: Project): Map<string, number> {
  const generations = new Map(p.people.map(x => [x.id, 0]));
  const degrees = new Map(p.people.map(x => [x.id, 0])), outgoing = new Map<string, string[]>();
  for (const r of p.relationships) { degrees.set(r.childId, (degrees.get(r.childId) ?? 0) + 1); const ids = outgoing.get(r.parentId) ?? []; ids.push(r.childId); outgoing.set(r.parentId, ids); }
  const queue = p.people.filter(x => !degrees.get(x.id)).map(x => x.id);
  for (let i = 0; i < queue.length; i++) for (const child of outgoing.get(queue[i]!) ?? []) {
    generations.set(child, Math.max(generations.get(child)!, generations.get(queue[i]!)! + 1));
    degrees.set(child, degrees.get(child)! - 1); if (!degrees.get(child)) queue.push(child);
  }
  return generations;
}
export function automaticSuffixes(p: Project): Map<string, string> {
  const groups = new Map<string, { person: Person; index: number }[]>(), result = new Map<string, string>();
  const scope = p.view.settings.suffixScope ?? 'house';
  const visible = scope === 'visible' ? visiblePeople(p) : undefined;
  p.people.forEach((person, index) => {
    const name = normalizedName(person.names.given ?? '');
    if (!name || (scope === 'house' && !person.houseId) || (visible && !visible.has(person.id))) return;
    const key = scope === 'house' ? JSON.stringify([person.houseId, name]) : name, group = groups.get(key) ?? [];
    group.push({ person, index }); groups.set(key, group);
  });
  const generations = generationDepths(p);
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    group.sort((a, b) => {
      const generation = generations.get(a.person.id)! - generations.get(b.person.id)!;
      if (generation) return generation;
      const x = a.person.birth, y = b.person.birth;
      // Known births precede unknown births. Equal partial dates use creation order.
      if (x?.year === undefined || y?.year === undefined) return x?.year !== undefined ? -1 : y?.year !== undefined ? 1 : a.index - b.index;
      return x.year - y.year || (x.month ?? 0) - (y.month ?? 0) || (x.day ?? 0) - (y.day ?? 0) || a.index - b.index;
    });
    group.forEach(({ person }, i) => result.set(person.id, roman(i + 1)));
  }
  return result;
}
