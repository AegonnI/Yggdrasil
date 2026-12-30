// Year is always on the project's base chronology. The optional references record
// the calendar/era chosen at entry; changing the displayed calendar never rewrites it.
export interface DatePoint { year?: number; month?: number; day?: number; approximate?: boolean; calendarId?: string; eraId?: string }
export interface PartialDate extends DatePoint { range?: [DatePoint, DatePoint]; alternatives?: DatePoint[] }
export interface CalendarEra { id: string; name: string; abbreviation: string; startYear: number; endYear?: number }
export interface YearCalendar { id: string; name: string; eras: CalendarEra[]; defaultEraId: string }
export interface ProjectCalendar {
  historicalDisplay?: 'gregorian' | 'byzantine' | 'hebrew' | 'roman';
  mode: 'historical' | 'fantasy'; currentYear: number; activeCalendarId: string; showAbbreviations: boolean; calendars: YearCalendar[];
}
export function defaultCalendar(): ProjectCalendar {
  return { mode: 'historical', currentYear: new Date().getFullYear(), activeCalendarId: 'main', showAbbreviations: true,
    calendars: [{ id: 'main', name: 'Основной календарь', defaultEraId: 'era-1', eras: [{ id: 'era-1', name: '1 эра', abbreviation: '', startYear: 1 }] }] };
}
export interface Place { latitude: number; longitude: number; label?: string; precision?: 'country' | 'city' | 'address' | 'point' }
export interface Species { id: string; name: string }
export interface Race { id: string; name: string; speciesId: string }
export interface Pet { activeOwnerId?: string; previousOwnerIds: string[] }
export interface BiographyTab { id: string; title: string; text: string; authorId?: string; source?: string; history?: string[] }
export interface Person {
  id: string; names: Record<string, string>; additionalNames?: string[]; lifeStatus: 'alive' | 'dead' | 'unknown';
  sex: 'male' | 'female' | 'other' | 'unknown'; suffixMode: 'auto' | 'manual';
  birth?: PartialDate; death?: PartialDate; biography: string; biographyHistory?: string[]; biographyTabs?: BiographyTab[]; events?: LifeEvent[];
  birthplace?: Place; residence?: Place; houseId?: string; portraitId?: string;
  speciesId?: string; raceId?: string; pet?: Pet;
}
export interface Relationship { id: string; kind: 'parent-child'; parentId: string; childId: string; order: number; role?: 'secondary' }
/** Known descent with an unspecified number of intervening generations. */
export interface DescentLink { id: string; ancestorId: string; descendantId: string }
export const PERSON_FIELDS = {
  given: 'Имя', family: 'Фамилия', sex: 'Пол', life: 'Состояние жизни', birth: 'Рождение', death: 'Смерть',
  patronymic: 'Отчество', additionalNames: 'Дополнительные имена', suffix: 'Номер имени', display: 'Отображаемое имя',
  house: 'Дом / семья', primary: 'Основной родитель', marriages: 'Браки и даты', secondary: 'Второй родитель', descent: 'Потомки и предки',
  media: 'Фотографии и работы', biography: 'Биография'
} as const;
export interface Marriage { id: string; partnerIds: [string, string]; start?: PartialDate; end?: PartialDate }
export interface PhotoMarker { personId: string; x: number; y: number; labelX?: number; labelY?: number }
export interface LifeEvent { id: string; title: string; date: PartialDate; description?: string }
export interface Media { motion?: "gif"|"webm"; poster?:string; archive?: { date?: PartialDate; source?: string }; id: string; dataUrl: string; title: string; caption: string; personIds: string[]; markers?: PhotoMarker[]; kind: 'portrait' | 'work' | 'document'; authorIds: string[] }
export interface House { id: string; name: string; color: string }
export interface Position { x: number; y: number; pinned: boolean }
export interface Settings { suffixScope?: 'house' | 'project' | 'visible'; suffixAfterFamily?: boolean; showAdded?: boolean; yearsOnly: boolean; showPatronymic: boolean; showAge: boolean; showSuffix: boolean; showMarriages?: boolean; experimentalDesign?: boolean }
export interface PortraitFrame { shape: 'circle' | 'rounded'; x: number; y: number; zoom: number }
export interface View {
  uiFont?: 'standard' | 'bold' | 'pt-serif' | 'nordic';
  cardShape?: 'classic' | 'patronymic' | 'vertical' | 'soft' | 'leaf';
  dateInputOrder?: 'ymd' | 'dmy';
  treeAnimations?: boolean;
  animateGrowth?: boolean;
  animateFloat?: boolean;
  animateAttraction?: boolean;
  animateLightning?: boolean;
  ageBelowDates?: boolean;
  showPets?: boolean;
  lockCards?: boolean;
  treeFont?: boolean;
  houseSelection?: boolean; // Retained for projects saved in 0.9.5.
  selectionSparks?: boolean;
  jumpRelatives?: boolean;
  floatingTree?: boolean;
  portraitShape?: PortraitFrame['shape'];
  addedUnderFilter?: string[];
  hiddenFields?: string[];
  portraits?: Record<string, PortraitFrame>;
  nodes: Record<string, Position>; camera: { x: number; y: number; zoom: number };
  settings: Settings; filter: 'all' | 'ancestors' | 'descendants' | 'family' | 'blood' | 'pets'; focusId?: string; houseId?: string; houseFilter?: { mode: 'include' | 'exclude'; ids: string[] };
  interfaceLayout?: 'vertical' | 'horizontal'; layoutMode: 'basic' | 'ego'; egoId?: string; childOrder: Record<string, string[]>;
}
export interface Project {
  format: 'yggdrasil'; schemaVersion: 7; id: string; title: string; calendar: ProjectCalendar;
  descentLinks: DescentLink[];
  species?: Species[]; races?: Race[];
  media: Media[]; marriages: Marriage[]; people: Person[]; relationships: Relationship[]; houses: House[]; view: View;
}
export function defaultView(): View {
  return { cardShape:'patronymic', ageBelowDates:true, jumpRelatives:true, uiFont: 'pt-serif', treeFont: true, nodes: {}, camera: { x: 80, y: 120, zoom: 1 }, settings: {
    yearsOnly: false, showPatronymic: true, showAge: true, showSuffix: true, showMarriages: true }, filter: 'all', layoutMode: 'basic', childOrder: {} };
}
export function newProject(): Project {
  return { format: 'yggdrasil', schemaVersion: 7, id: crypto.randomUUID(), title: 'Моё семейное дерево', calendar: defaultCalendar(), descentLinks: [],
    media: [], marriages: [], people: [], relationships: [], houses: [], view: defaultView() };
}
export function children(p: Project, id: string): string[] {
  const relationships=p.relationships.filter(r=>r.parentId===id);
  if (!relationships.length) return [];
  const ids=new Set(relationships.map(r=>r.childId));
  return orderedChildMap({people:p.people.filter(person=>ids.has(person.id)),relationships,view:p.view}).get(id) ?? [];
}
export type GraphPerson = Pick<Person, 'id' | 'houseId' | 'birth' | 'pet'>;
export type ProjectGraph = Pick<Project, 'relationships' | 'descentLinks' | 'view'> & { people: GraphPerson[] };
export function orderedChildMap(p: Pick<ProjectGraph, 'people' | 'relationships' | 'view'>): Map<string, string[]> {
  const people = new Map(p.people.map(x => [x.id, x]));
  const groups = new Map<string, Relationship[]>(), result = new Map<string, string[]>();
  for (const r of p.relationships) { const group = groups.get(r.parentId) ?? []; group.push(r); groups.set(r.parentId, group); }
  for (const [id, group] of groups) {
    const manual = new Map((p.view.childOrder[id] ?? []).map((id, i) => [id, i]));
    result.set(id, group.sort((a, b) => {
    if (manual.has(a.childId) || manual.has(b.childId)) return (manual.get(a.childId) ?? Infinity) - (manual.get(b.childId) ?? Infinity);
    return compareBirth(people.get(a.childId)!, people.get(b.childId)!) || a.order - b.order;
    }).map(r => r.childId));
  }
  return result;
}
export function compareBirth(a: Pick<Person,'birth'>, b: Pick<Person,'birth'>): number {
  const x = a.birth, y = b.birth;
  if (x?.year === undefined || y?.year === undefined) return x?.year !== undefined ? -1 : y?.year !== undefined ? 1 : 0;
  return x.year - y.year || (x.month ?? 0) - (y.month ?? 0) || (x.day ?? 0) - (y.day ?? 0);
}
export function parent(p: Project, id: string): string | undefined {
  return (p.relationships.find(r => r.childId === id && r.role !== 'secondary') ?? p.relationships.find(r => r.childId === id))?.parentId;
}
export function addPerson(p: Project, parentId?: string): string {
  const creatingParent = parentId ? p.people.find(x => x.id === parentId) : undefined;
  if (parentId && !creatingParent) throw new Error('Родитель не найден');
  const id = crypto.randomUUID();
  const person: Person = { id, names: {}, biography: '', lifeStatus: 'unknown', sex: 'unknown', suffixMode: 'auto' };
  if (creatingParent?.houseId) person.houseId = creatingParent.houseId;
  if (creatingParent?.pet) copyPetDefaults(person, creatingParent);
  p.people.push(person);
  if (p.view.filter !== 'all' || p.view.houseId || p.view.houseFilter) (p.view.addedUnderFilter ??= []).push(id);
  if (parentId) {
    const orders = p.relationships.filter(r => r.parentId === parentId).map(r => r.order);
    p.relationships.push({ id: crypto.randomUUID(), kind: 'parent-child', parentId, childId: id,
      order: orders.length ? Math.max(...orders) + 1 : 0 });
  }
  return id;
}
/** Extend an existing root upward without replacing known parentage. */
export function createPrimaryParent(p: Project, childId: string): string {
  const child = p.people.find(person => person.id === childId);
  if (!child) throw new Error('Человек не найден');
  if (p.relationships.some(r => r.childId === childId && r.role !== 'secondary')) {
    throw new Error('Основной родитель уже назначен. Выберите его, чтобы добавить предка выше.');
  }
  const id = addPerson(p);
  const person = p.people[p.people.length - 1]!;
  if (child.houseId) person.houseId = child.houseId;
  if (child.pet) copyPetDefaults(person, child);
  assignPrimaryParent(p, childId, id);
  return id;
}
function copyPetDefaults(person: Person, relative: Person): void {
  person.pet = { previousOwnerIds: [] };
  if (relative.speciesId) person.speciesId = relative.speciesId;
}
export function setActiveOwner(pet: Pet, ownerId?: string): void {
  if (ownerId === pet.activeOwnerId) return;
  pet.previousOwnerIds = pet.previousOwnerIds.filter(id => id !== ownerId);
  if (pet.activeOwnerId) pet.previousOwnerIds.push(pet.activeOwnerId);
  if (ownerId) pet.activeOwnerId = ownerId;
  else delete pet.activeOwnerId;
}
export function isBlank(p: Person): boolean {
  return !Object.values(p.names).some(s => s.trim()) && !p.additionalNames?.some(s => s.trim()) && !p.birth && !p.death && !p.biography.trim() && !p.events?.length && !p.biographyTabs?.length && p.lifeStatus === 'unknown' && p.sex === 'unknown';
}
export function depthFirst(p: Project): string[] {
  const incoming = new Set(p.relationships.map(r => r.childId));
  const adjacency = orderedChildMap(p);
  const stack = p.people.filter(x => !incoming.has(x.id)).map(x => x.id).reverse();
  const seen = new Set<string>(), result: string[] = [];
  while (stack.length) {
    const id = stack.pop()!; if (seen.has(id)) continue;
    seen.add(id); result.push(id); stack.push(...(adjacency.get(id) ?? []).slice().reverse());
  }
  return result;
}
function projection(p: ProjectGraph): Set<string> {
  if (p.view.filter === 'pets') {
    const result = new Set<string>();
    for (const person of p.people) if (person.pet) {
      result.add(person.id);
      if (person.pet.activeOwnerId) result.add(person.pet.activeOwnerId);
      for (const id of person.pet.previousOwnerIds) result.add(id);
    }
    return result;
  }
  if (p.view.filter === 'all' || !p.view.focusId) return new Set(p.people.map(x => x.id));
  const result = new Set([p.view.focusId]), queue = [p.view.focusId];
  if (p.view.filter === 'blood') {
    const descendants = new Set(ancestorDistances(p, p.view.focusId).keys()), pending = [...descendants], adjacency = orderedChildMap(p);
    for (let i = 0; i < pending.length; i++) for (const id of adjacency.get(pending[i]!) ?? []) if (!descendants.has(id)) { descendants.add(id); pending.push(id); }
    return descendants;
  }
  if (p.view.filter === 'family') {
    const parentsOf = (ids: Set<string>) => new Set(p.relationships.filter(r => ids.has(r.childId)).map(r => r.parentId));
    const childrenOf = (ids: Set<string>) => new Set(p.relationships.filter(r => ids.has(r.parentId)).map(r => r.childId));
    const parents = parentsOf(result), grandparents = parentsOf(parents), aunts = childrenOf(grandparents);
    for (const group of [parents, grandparents, aunts, childrenOf(parents), childrenOf(aunts), childrenOf(result), childrenOf(childrenOf(result))]) for (const id of group) result.add(id);
    return result;
  }
  const neighbors = new Map<string, string[]>();
  const backwards = p.view.filter === 'ancestors';
  const index = (parent: string, child: string) => {
    const from = backwards ? child : parent, to = backwards ? parent : child;
    const next = neighbors.get(from);
    if (next) next.push(to); else neighbors.set(from, [to]);
  };
  for (const r of p.relationships) index(r.parentId, r.childId);
  for (const r of p.descentLinks) index(r.ancestorId, r.descendantId);
  for (let i = 0; i < queue.length; i++) for (const next of neighbors.get(queue[i]!) ?? []) {
    if (!result.has(next)) { result.add(next); queue.push(next); }
  }
  return result;
}
export function visiblePeople(p: ProjectGraph): Set<string> {
  if (p.view.houseId && !p.view.houseFilter && (p.view.filter==='all' || (p.view.filter !== 'pets' && !p.view.focusId)) && p.view.showPets !== false) {
    const ids = new Set<string>();
    for (const person of p.people) if (person.houseId===p.view.houseId) ids.add(person.id);
    if (p.view.settings.showAdded !== false) for (const id of p.view.addedUnderFilter ?? []) ids.add(id);
    return ids;
  }
  const ids = projection(p);
  const filter = p.view.houseFilter;
  if (filter) {
    const houses = new Set(filter.ids);
    for (const person of p.people) if (houses.has(person.houseId ?? '') !== (filter.mode === 'include')) ids.delete(person.id);
  } else if (p.view.houseId) {
    for (const person of p.people) if (person.houseId !== p.view.houseId) ids.delete(person.id);
  }
  if (p.view.filter !== 'pets' && p.view.settings.showAdded !== false) for (const id of p.view.addedUnderFilter ?? []) ids.add(id);
  if (p.view.filter !== 'pets' && p.view.showPets === false) for (const person of p.people) if (person.pet) ids.delete(person.id);
  return ids;
}
export function lineageEdges(p: Project): { parentId: string; childId: string }[] {
  return [...p.relationships, ...p.descentLinks.map(r => ({ parentId: r.ancestorId, childId: r.descendantId }))];
}
export function lineageAncestors(p: Project, id: string): Set<string> {
  const parents = new Map<string, string[]>(), result = new Set([id]), queue = [id];
  for (const r of lineageEdges(p)) { const list = parents.get(r.childId) ?? []; list.push(r.parentId); parents.set(r.childId, list); }
  for (let i = 0; i < queue.length; i++) for (const next of parents.get(queue[i]!) ?? []) if (!result.has(next)) { result.add(next); queue.push(next); }
  return result;
}
export function addDescentLink(p: Project, ancestorId: string, descendantId: string): string {
  if (!p.people.some(x => x.id === ancestorId) || !p.people.some(x => x.id === descendantId)) throw new Error('Человек не найден.');
  if (lineageAncestors(p, ancestorId).has(descendantId)) throw new Error('Эта связь создаёт цикл родства.');
  if (p.descentLinks.some(r => r.ancestorId === ancestorId && r.descendantId === descendantId)) throw new Error('Такая связь уже существует.');
  const id = crypto.randomUUID(); p.descentLinks.push({ id, ancestorId, descendantId }); return id;
}
/** Reverse a mistaken direction atomically, preserving its stable ID. */
export function reverseDescentLink(p: Project, id: string): void {
  const link = p.descentLinks.find(r => r.id === id);
  if (!link) throw new Error('Связь не найдена.');
  const rest = p.descentLinks.filter(r => r !== link);
  if (lineageAncestors({ ...p, descentLinks: rest }, link.descendantId).has(link.ancestorId)) throw new Error('Эта связь создаёт цикл родства.');
  if (rest.some(r => r.ancestorId === link.descendantId && r.descendantId === link.ancestorId)) throw new Error('Такая связь уже существует.');
  [link.ancestorId, link.descendantId] = [link.descendantId, link.ancestorId];
}
export function secondaryParent(p: Project, childId: string): string | undefined {
  return p.relationships.find(r => r.childId === childId && r.role === 'secondary')?.parentId;
}
export function canAssignSecondaryParent(p: Project, childId: string, secondaryId: string): boolean {
  if (childId === secondaryId || !p.people.some(x => x.id === childId) || !p.people.some(x => x.id === secondaryId)) return false;
  return possibleSecondaryParents(p, childId).some(x => x.id === secondaryId);
}
export function possibleSecondaryParents(p: Project, childId: string): Person[] {
  const adjacency = new Map<string, string[]>();
  for (const r of lineageEdges(p)) { const ids = adjacency.get(r.parentId) ?? []; ids.push(r.childId); adjacency.set(r.parentId, ids); }
  const seen = new Set([childId]), queue = [childId];
  for (let i = 0; i < queue.length; i++) for (const id of adjacency.get(queue[i]!) ?? []) if (!seen.has(id)) { seen.add(id); queue.push(id); }
  const primary = p.relationships.find(r => r.childId === childId && r.role !== 'secondary')?.parentId;
  return p.people.filter(x => !seen.has(x.id) && x.id !== primary);
}
export function assignSecondaryParent(p: Project, childId: string, secondaryId?: string): void {
  if (secondaryId && !canAssignSecondaryParent(p, childId, secondaryId)) throw new Error('Эта связь создаёт цикл родства. Выберите другого человека.');
  const old = p.relationships.find(r => r.childId === childId && r.role === 'secondary');
  if (old?.parentId === secondaryId) return;
  if (old) {
    p.relationships = p.relationships.filter(r => r !== old);
    if (p.view.childOrder[old.parentId]) p.view.childOrder[old.parentId] = p.view.childOrder[old.parentId]!.filter(id => id !== childId);
  }
  if (!secondaryId) return;
  const existing = p.relationships.find(r => r.childId === childId && r.parentId === secondaryId);
  if (existing) { existing.role = 'secondary'; return; }
  const orders = p.relationships.filter(r => r.parentId === secondaryId).map(r => r.order);
  p.relationships.push({ id: crypto.randomUUID(), kind: 'parent-child', parentId: secondaryId, childId,
    order: orders.length ? Math.max(...orders) + 1 : 0, role: 'secondary' });
}

export function deletePerson(p: Project, id: string): void {
  p.people = p.people.filter(x => x.id !== id);
  for (const person of p.people) for (const tab of person.biographyTabs ?? []) {
    if (tab.authorId === id) delete tab.authorId;
  }
  for (const person of p.people) if (person.pet) {
    if (person.pet.activeOwnerId === id) delete person.pet.activeOwnerId;
    person.pet.previousOwnerIds = person.pet.previousOwnerIds.filter(ownerId => ownerId !== id);
  }
  p.relationships = p.relationships.filter(r => r.parentId !== id && r.childId !== id);
  p.descentLinks = p.descentLinks.filter(r => r.ancestorId !== id && r.descendantId !== id);
  p.marriages = p.marriages.filter(m => !m.partnerIds.includes(id));
  for (const m of p.media) { if (m.markers) m.markers = m.markers.filter(marker => marker.personId !== id); m.personIds = m.personIds.filter(x => x !== id); m.authorIds = m.authorIds.filter(x => x !== id); m.caption = m.caption.replace(/\[([^\]]*)\]\(person:([^)]*)\)/g, (all, label, target) => target === id ? label : all); }
  if (p.view.portraits) delete p.view.portraits[id];
  if (p.view.addedUnderFilter) p.view.addedUnderFilter = p.view.addedUnderFilter.filter(x => x !== id);
  delete p.view.nodes[id]; delete p.view.childOrder[id];
  for (const key of Object.keys(p.view.childOrder)) p.view.childOrder[key] = p.view.childOrder[key]!.filter(x => x !== id);
  if (p.view.focusId === id) { delete p.view.focusId; if (p.view.filter !== 'pets') p.view.filter = 'all'; }
  if (p.view.egoId === id) delete p.view.egoId;
}
export function deleteHouse(p: Project, id: string): void {
  p.houses = p.houses.filter(h => h.id !== id);
  for (const person of p.people) if (person.houseId === id) delete person.houseId;
  if (p.view.houseFilter) p.view.houseFilter.ids = p.view.houseFilter.ids.filter(h => h !== id);
  if (p.view.houseId === id) delete p.view.houseId;
}

export function ancestorDistances(p: Pick<Project, 'relationships'>, id: string): Map<string, number> {
  const result = new Map([[id, 0]]), queue = [id], parents = new Map<string, string[]>();
  for (const r of p.relationships) { const a = parents.get(r.childId) ?? []; a.push(r.parentId); parents.set(r.childId, a); }
  for (let i = 0; i < queue.length; i++) for (const next of parents.get(queue[i]!) ?? []) if (!result.has(next)) { result.set(next, result.get(queue[i]!)! + 1); queue.push(next); }
  return result;
}
/** Directional share of a person's known parentage belonging to the focus ancestry. Not DNA. */
export function bloodScores(p: Project, focus: string): Map<string, number> {
  const ancestors = ancestorDistances(p, focus), values = new Map<string, number>();
  const parents = new Map<string, string[]>(), kids = new Map<string, string[]>(), degree = new Map(p.people.map(x => [x.id, 0]));
  for (const r of p.relationships) {
    const a = parents.get(r.childId) ?? []; a.push(r.parentId); parents.set(r.childId, a);
    const b = kids.get(r.parentId) ?? []; b.push(r.childId); kids.set(r.parentId, b);
    degree.set(r.childId, degree.get(r.childId)! + 1);
  }
  const queue = p.people.filter(x => !degree.get(x.id)).map(x => x.id);
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i]!, source = parents.get(id) ?? [];
    values.set(id, ancestors.has(id) ? 100 : source.reduce((sum, x) => sum + (values.get(x) ?? 0), 0) / Math.max(2, source.length));
    for (const child of kids.get(id) ?? []) { degree.set(child, degree.get(child)! - 1); if (!degree.get(child)) queue.push(child); }
  }
  return values;
}
export function bloodScore(p: Project, focus: string, id: string): number { return bloodScores(p, focus).get(id) ?? 0; }
export function setPortrait(p: Project, personId: string, mediaId?: string): void {
  const person = p.people.find(x => x.id === personId); if (!person) throw new Error('Человек не найден');
  if (mediaId && !p.media.some(m => m.id === mediaId && m.kind === 'portrait' && m.personIds.includes(personId))) throw new Error('Фото не привязано к человеку');
  if (person.portraitId === mediaId) return;
  if (mediaId) person.portraitId = mediaId; else delete person.portraitId;
  if (p.view.portraits) delete p.view.portraits[personId];
}
export function assignPrimaryParent(p: Project, childId: string, parentId?: string): void {
  if (!p.people.some(x => x.id === childId)) throw new Error('Человек не найден');
  if (parentId && (!p.people.some(x => x.id === parentId) || lineageAncestors(p, parentId).has(childId))) throw new Error('Эта связь создаёт цикл родства.');
  const old = p.relationships.find(r => r.childId === childId && r.role !== 'secondary');
  if (old?.parentId === parentId) return;
  const second = p.relationships.find(r => r.childId === childId && r.parentId === parentId);
  if (second && second.role !== 'secondary') { p.relationships = [second, ...p.relationships.filter(r => r !== second)]; return; }
  if (second) { delete second.role; if (old) old.role = 'secondary'; return; }
  if (old) { p.relationships = p.relationships.filter(r => r !== old); if (p.view.childOrder[old.parentId]) p.view.childOrder[old.parentId] = p.view.childOrder[old.parentId]!.filter(x => x !== childId); }
  if (parentId) p.relationships.push({ id: crypto.randomUUID(), kind: 'parent-child', parentId, childId, order: Math.max(-1, ...p.relationships.filter(r => r.parentId === parentId).map(r => r.order)) + 1 });
}
