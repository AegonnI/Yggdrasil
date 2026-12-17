import type { House, PartialDate, Person } from './domain.js';

export function birthMatches(birth: PartialDate | undefined, from: number, to: number, unknown: boolean): boolean {
  const points = birth?.alternatives ?? birth?.range ?? (birth ? [birth] : []);
  if (unknown) return !points.some(p => p.year !== undefined);
  if (!Number.isFinite(from) && !Number.isFinite(to)) return true;
  if (from > to) return false;
  if (birth?.range) {
    const [a,b] = birth.range;
    if (a.year !== undefined && b.year !== undefined) return a.year <= to && b.year >= from;
  }
  return points.some(p => p.year !== undefined && from <= p.year && p.year <= to);
}

export function yearField(title: string) {
  const field = document.createElement('input'); field.type = 'number';
  field.placeholder = title; field.setAttribute('aria-label',title); return field;
}

export function personFilters(houses: House[], fantasy: boolean, update: () => void) {
  const root = document.createElement('details'), summary = document.createElement('summary');
  root.className = 'people-filters'; summary.textContent = 'Фильтры списка';
  const controls = document.createElement('div'), house = document.createElement('select');
  house.setAttribute('aria-label','Фильтр по дому'); house.add(new Option('Все дома',''));
  house.add(new Option('Без дома',''));
  for (const h of [...houses].sort((a,b) => a.name.localeCompare(b.name,'ru'))) house.add(new Option(h.name,h.id));
  const from = yearField('Год рождения от'), to = yearField('Год рождения до');
  const unknown = document.createElement('input'), label = document.createElement('label');
  unknown.type = 'checkbox'; label.className = 'check'; label.append(unknown,'Год неизвестен');
  controls.append(house,from,to,label);
  if (fantasy) { const note = document.createElement('small'); note.textContent = 'Годы по основной шкале'; controls.append(note); }
  root.append(summary,controls);
  root.oninput = () => {
    from.disabled = to.disabled = unknown.checked;
    summary.textContent = 'Фильтры списка' + (unknown.checked || from.value || to.value || house.selectedIndex > 0 ? ' · активны' : '');
    update();
  };
  return {root, active: () => !!(unknown.checked || from.value || to.value || house.selectedIndex > 0), matches: (p: Person) => (house.selectedIndex === 0 || (p.houseId ?? '') === house.value)
    && birthMatches(p.birth, from.value ? from.valueAsNumber : -Infinity, to.value ? to.valueAsNumber : Infinity, unknown.checked)};
}
