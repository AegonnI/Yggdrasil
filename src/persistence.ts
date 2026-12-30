import { MAX_PORTRAIT_ZOOM } from './portrait.js';
import { defaultView, defaultCalendar, PERSON_FIELDS, type Project } from './domain.js';
import { validateCalendars, dateCalendarValid } from './calendars.js';
import { validDate, datesReversed } from './dates.js';
import { autoLayout } from './layout.js';

function requireValue(value: unknown, message: string): asserts value {
  if (!value) throw new Error(`Некорректный проект: ${message}`);
}
function object(x: unknown): x is Record<string, any> { return !!x && typeof x === 'object' && !Array.isArray(x); }
function identifier(x: unknown): x is string {
  return typeof x === 'string' && x.length > 0 && x.length <= 200 && !['__proto__', 'constructor', 'prototype'].includes(x);
}
export function validate(data: unknown, knownMedia?: ReadonlyMap<string, string>): asserts data is Project {
  requireValue(object(data), 'ожидался объект');
  requireValue(data.format === 'yggdrasil' && data.schemaVersion === 7, 'неподдерживаемый формат');
  validateCalendars(data.calendar);
  requireValue(identifier(data.id) && typeof data.title === 'string', 'идентификатор или название');
  requireValue(Array.isArray(data.people) && Array.isArray(data.relationships) && Array.isArray(data.houses), 'списки данных');
  const people = new Set<string>(), houses = new Set<string>(), links = new Set<string>(), pairs = new Set<string>();
  for (const h of data.houses) {
    requireValue(object(h) && identifier(h.id) && !houses.has(h.id) && typeof h.name === 'string' && /^#[\da-f]{6}$/i.test(h.color), 'дом');
    houses.add(h.id);
  }
  const species = new Set<string>(), races = new Map<string, string>();
  requireValue(data.species === undefined || Array.isArray(data.species), 'список видов');
  requireValue(data.races === undefined || Array.isArray(data.races), 'список рас');
  for (const entry of data.species ?? []) {
    requireValue(object(entry) && identifier(entry.id) && !species.has(entry.id) && typeof entry.name === 'string' && entry.name.trim() && entry.name.length <= 100, 'вид');
    species.add(entry.id);
  }
  for (const entry of data.races ?? []) {
    requireValue(object(entry) && identifier(entry.id) && !races.has(entry.id) && species.has(entry.speciesId) && typeof entry.name === 'string' && entry.name.trim() && entry.name.length <= 100, 'раса или порода');
    races.set(entry.id, entry.speciesId);
  }
  for (const p of data.people) {
    requireValue(object(p) && identifier(p.id) && !people.has(p.id), 'повторяющийся или неверный человек');
    people.add(p.id);
    requireValue(object(p.names) && Object.values(p.names).every(x => typeof x === 'string'), 'имя');
    requireValue(['alive', 'dead', 'unknown'].includes(p.lifeStatus) && typeof p.biography === 'string', 'сведения о человеке');
    requireValue(['male', 'female', 'other', 'unknown'].includes(p.sex) && ['auto', 'manual'].includes(p.suffixMode), 'пол или режим номера');
    for (const point of [p.birthplace, p.residence]) if (point !== undefined) {
      requireValue(object(point) && Number.isFinite(point.latitude) && Math.abs(point.latitude) <= 90
        && Number.isFinite(point.longitude) && Math.abs(point.longitude) <= 180
        && (point.label === undefined || typeof point.label === 'string')
        && (point.precision === undefined || ['country', 'city', 'address', 'point'].includes(point.precision)), 'место на карте');
    }
    if (p.events !== undefined) {
      requireValue(Array.isArray(p.events), 'события');
      const ids = new Set<string>();
      for (const e of p.events) {
        requireValue(object(e) && identifier(e.id) && !ids.has(e.id) && typeof e.title === 'string' && e.title.trim()
          && (e.description === undefined || typeof e.description === 'string')
          && validDate(e.date) && dateCalendarValid(e.date, data.calendar), 'событие');
        ids.add(e.id);
      }
    }
    requireValue(p.biographyHistory === undefined || (Array.isArray(p.biographyHistory) && p.biographyHistory.every((v: unknown) => typeof v === 'string')), 'история биографии');
    requireValue(p.additionalNames === undefined || (Array.isArray(p.additionalNames) && p.additionalNames.every((x: unknown) => typeof x === 'string')), 'дополнительные имена');
    requireValue(p.houseId === undefined || houses.has(p.houseId), 'дом не существует');
    requireValue(p.speciesId === undefined || species.has(p.speciesId), 'вид карточки');
    requireValue(p.raceId === undefined || (p.speciesId !== undefined && races.get(p.raceId) === p.speciesId), 'раса или порода карточки');
    for (const d of [p.birth, p.death]) requireValue(d === undefined || (object(d) && validDate(d as any) && dateCalendarValid(d as any, data.calendar)), 'дата или ссылка на эру');
  }
  for (const p of data.people) if (p.pet !== undefined) {
    const pet = p.pet, validOwner = (id: unknown) => typeof id === 'string' && id !== p.id && people.has(id);
    requireValue(object(pet) && (pet.activeOwnerId === undefined || validOwner(pet.activeOwnerId)) && Array.isArray(pet.previousOwnerIds)
      && new Set(pet.previousOwnerIds).size === pet.previousOwnerIds.length
      && pet.previousOwnerIds.every(id => validOwner(id) && id !== pet.activeOwnerId), 'хозяева питомца');
  }
  for (const p of data.people) if (p.biographyTabs !== undefined) {
    requireValue(Array.isArray(p.biographyTabs), 'вкладки биографии');
    const tabs = new Set<string>();
    for (const tab of p.biographyTabs) {
      requireValue(object(tab) && identifier(tab.id) && !tabs.has(tab.id) && typeof tab.title === 'string'
        && !!tab.title.trim() && tab.title.length <= 120 && typeof tab.text === 'string'
        && (tab.source === undefined || (typeof tab.source === 'string' && tab.source.length <= 240))
        && (tab.authorId === undefined || people.has(tab.authorId))
        && (tab.history === undefined || (Array.isArray(tab.history) && tab.history.every((item: unknown) => typeof item === 'string'))), 'вкладка биографии');
      tabs.add(tab.id);
    }
  }
  requireValue(Array.isArray(data.media) && Array.isArray(data.marriages), 'галерея или браки');
  const mediaIds = new Set<string>();
  for (const m of data.media) {
    requireValue(object(m) && identifier(m.id) && !mediaIds.has(m.id), 'изображение'); mediaIds.add(m.id);
    requireValue(typeof m.title === 'string' && typeof m.caption === 'string' && ['portrait', 'work', 'document'].includes(m.kind), 'описание изображения');
    if (m.archive !== undefined) {
      requireValue(object(m.archive), 'архив');
      const { date, source } = m.archive;
      requireValue(date === undefined || (validDate(date) && dateCalendarValid(date, data.calendar)), 'дата изображения');
      requireValue(source === undefined || (typeof source === 'string' && /^https?:\/\//i.test(source) && URL.canParse(source)), 'ссылка на источник');
    }
    if(m.motion!==undefined){
      requireValue(['gif','webm'].includes(m.motion) && typeof m.dataUrl==='string' && m.dataUrl.length<=27962100,'движущееся фото');
      if(!m.dataUrl.startsWith('/api/'))requireValue(typeof m.poster==='string' && /^data:image\/jpeg;base64,[a-zA-Z0-9+/]+=*$/.test(m.poster) && m.poster.length<2000000,'первый кадр');
    }
    requireValue(typeof m.dataUrl === 'string' && (knownMedia?.get(m.id) === m.dataUrl || /^data:(?:image\/[a-z0-9][a-z0-9.+_-]*|application\/octet-stream);base64,[A-Za-z0-9+/]+={0,2}(?![\s\S])/.test(m.dataUrl)), 'данные изображения');
    for (const ids of [m.personIds, m.authorIds]) requireValue(Array.isArray(ids) && new Set(ids).size === ids.length && ids.every(id => people.has(id)), 'люди на изображении');
    if (m.markers !== undefined) {
      requireValue(Array.isArray(m.markers), 'метки изображения');
      const marked = new Set<string>();
      for (const point of m.markers) {
        requireValue(object(point) && m.personIds.includes(point.personId) && !marked.has(point.personId)
          && [point.x, point.y].every(n => Number.isFinite(n) && n >= 0 && n <= 1), 'положение метки');
        requireValue((point.labelX === undefined && point.labelY === undefined)
          || [point.labelX, point.labelY].every(n => Number.isFinite(n) && n >= 0 && n <= 1), 'положение подписи');
        marked.add(point.personId);
      }
    }
    for (const match of m.caption.matchAll(/\[[^\]]*\]\(person:([^)]*)\)/g)) requireValue(people.has(match[1]!), 'ссылка на человека в подписи');
  }
  for (const p of data.people) requireValue(p.portraitId === undefined || data.media.some((m: any) => m.id === p.portraitId && m.kind === 'portrait' && m.personIds.includes(p.id)), 'основное фото');
  const marriageIds = new Set<string>();
  for (const m of data.marriages) {
    requireValue(object(m) && identifier(m.id) && !marriageIds.has(m.id), 'брак'); marriageIds.add(m.id);
    requireValue(Array.isArray(m.partnerIds) && m.partnerIds.length === 2 && m.partnerIds[0] !== m.partnerIds[1] && m.partnerIds.every(id => people.has(id)), 'участники брака');
    for (const d of [m.start, m.end]) requireValue(d === undefined || (object(d) && validDate(d as any) && dateCalendarValid(d as any, data.calendar)), 'дата брака или ссылка на эру');
    requireValue(!datesReversed(m.start, m.end), 'окончание брака раньше начала');
  }
  const adjacency = new Map<string, string[]>(), degrees = new Map([...people].map(id => [id, 0]));
  const mothers = new Set<string>();
  for (const r of data.relationships) {
    requireValue(object(r) && identifier(r.id) && !links.has(r.id) && r.kind === 'parent-child', 'связь'); links.add(r.id);
    requireValue(people.has(r.parentId) && people.has(r.childId) && r.parentId !== r.childId, 'родитель или ребёнок');
    requireValue(Number.isSafeInteger(r.order) && r.order >= 0, 'порядок детей');
    requireValue(r.role === undefined || r.role === 'secondary', 'роль родителя');
    if (r.role === 'secondary') { requireValue(!mothers.has(r.childId), 'уже назначен второй родитель'); mothers.add(r.childId); }
    const pair = JSON.stringify([r.parentId, r.childId]); requireValue(!pairs.has(pair), 'дублирующаяся связь'); pairs.add(pair);
    const kids = adjacency.get(r.parentId) ?? []; kids.push(r.childId); adjacency.set(r.parentId, kids);
    degrees.set(r.childId, degrees.get(r.childId)! + 1);
  }
  requireValue(Array.isArray(data.descentLinks), 'список связей потомков');
  const descentPairs = new Set<string>();
  for (const r of data.descentLinks) {
    requireValue(object(r) && identifier(r.id) && !links.has(r.id), 'связь потомка'); links.add(r.id);
    requireValue(people.has(r.ancestorId) && people.has(r.descendantId) && r.ancestorId !== r.descendantId, 'предок или потомок');
    const pair = JSON.stringify([r.ancestorId, r.descendantId]); requireValue(!descentPairs.has(pair), 'дублирующаяся связь потомка'); descentPairs.add(pair);
    const kids = adjacency.get(r.ancestorId) ?? []; kids.push(r.descendantId); adjacency.set(r.ancestorId, kids);
    degrees.set(r.descendantId, degrees.get(r.descendantId)! + 1);
  }
  const queue = [...people].filter(id => !degrees.get(id));
  for (let i = 0; i < queue.length; i++) for (const id of adjacency.get(queue[i]!) ?? []) {
    degrees.set(id, degrees.get(id)! - 1); if (!degrees.get(id)) queue.push(id);
  }
  requireValue(queue.length === people.size, 'цикл в родственных связях');
  validateProjectView(data as unknown as Project, people, houses, pairs);
}
/** Checks an incoming view against an already validated project graph. */
export function validateProjectView(data: Project, people = new Set(data.people.map(p=>p.id)),
  houses = new Set(data.houses.map(h=>h.id)), pairs?: Set<string>): void {
  const v = data.view;
  requireValue(object(v) && object(v.nodes) && object(v.camera) && object(v.settings), 'представление');
  for (const [id, pos] of Object.entries(v.nodes)) {
    requireValue(people.has(id) && object(pos) && Number.isFinite(pos.x) && Number.isFinite(pos.y) && typeof pos.pinned === 'boolean', 'позиция карточки');
  }
  if (v.portraits !== undefined) {
    requireValue(object(v.portraits), 'кадрирование портретов');
    for (const [id, frame] of Object.entries(v.portraits)) {
      requireValue(people.has(id) && data.people.some((p: any) => p.id === id && p.portraitId), 'человек без основного фото');
      requireValue(object(frame) && ['circle', 'rounded'].includes(frame.shape), 'форма портрета');
      requireValue(Number.isFinite(frame.x) && frame.x >= 0 && frame.x <= 1 && Number.isFinite(frame.y) && frame.y >= 0 && frame.y <= 1 && Number.isFinite(frame.zoom) && frame.zoom >= 0.1 && frame.zoom <= MAX_PORTRAIT_ZOOM, 'границы кадрирования');
    }
  }
  requireValue(Number.isFinite(v.camera.x) && Number.isFinite(v.camera.y) && Number.isFinite(v.camera.zoom) && v.camera.zoom >= 0.1 && v.camera.zoom <= 3, 'камера');
  for (const key of ['yearsOnly', 'showPatronymic', 'showAge', 'showSuffix'] as const) requireValue(typeof v.settings[key] === 'boolean', 'настройки карточки');
  requireValue(v.settings.experimentalDesign === undefined || typeof v.settings.experimentalDesign === 'boolean', 'экспериментальный дизайн');
  requireValue(v.settings.showMarriages === undefined || typeof v.settings.showMarriages === 'boolean', 'видимость брачных связей');
  requireValue(['all', 'ancestors', 'descendants', 'family', 'blood', 'pets'].includes(v.filter) && (v.focusId === undefined || people.has(v.focusId)), 'фильтр');
  requireValue(v.settings.suffixScope === undefined || ['house', 'project', 'visible'].includes(v.settings.suffixScope), 'режим нумерации');
  for (const key of ['showAdded', 'suffixAfterFamily'] as const) requireValue(v.settings[key] === undefined || typeof v.settings[key] === 'boolean', 'настройки вида');
  requireValue(v.addedUnderFilter === undefined || (Array.isArray(v.addedUnderFilter) && v.addedUnderFilter.every((id: string) => people.has(id))), 'добавленные при фильтрации');
  if (v.houseFilter !== undefined) requireValue(object(v.houseFilter) && ['include', 'exclude'].includes(v.houseFilter.mode)
    && Array.isArray(v.houseFilter.ids) && v.houseFilter.ids.every((id: string) => id === '' || houses.has(id)), 'список домов');
  requireValue(v.houseId === undefined || houses.has(v.houseId), 'фильтр дома');
  requireValue(['basic', 'ego'].includes(v.layoutMode) && (v.egoId === undefined || people.has(v.egoId)), 'режим раскладки');
  requireValue(v.cardShape === undefined || ['classic','patronymic','vertical','soft','leaf'].includes(v.cardShape), 'форма карточки');
  requireValue(v.dateInputOrder === undefined || ['ymd','dmy'].includes(v.dateInputOrder), 'порядок ввода даты');
  requireValue(v.uiFont === undefined || ['standard','bold','nordic','pt-serif'].includes(v.uiFont), 'шрифт интерфейса');
  requireValue(v.portraitShape === undefined || ['rounded','circle'].includes(v.portraitShape), 'форма аватарок');
  for (const key of ['floatingTree', 'treeAnimations', 'animateGrowth', 'animateFloat', 'animateAttraction', 'animateLightning', 'ageBelowDates', 'showPets', 'treeFont', 'houseSelection', 'selectionSparks', 'jumpRelatives', 'lockCards'] as const) requireValue(v[key] === undefined || typeof v[key] === 'boolean', 'настройки дерева');
  requireValue(v.interfaceLayout === undefined || ['vertical', 'horizontal'].includes(v.interfaceLayout), 'расположение интерфейса');
  requireValue(v.hiddenFields === undefined || (Array.isArray(v.hiddenFields) && new Set(v.hiddenFields).size === v.hiddenFields.length && v.hiddenFields.every((key: unknown) => typeof key === 'string' && Object.hasOwn(PERSON_FIELDS, key))), 'видимость полей');
  requireValue(object(v.childOrder), 'ручной порядок детей');
  for (const [id, order] of Object.entries(v.childOrder)) {
    pairs ??= new Set(data.relationships.map(r=>JSON.stringify([r.parentId,r.childId])));
    requireValue(people.has(id) && Array.isArray(order) && new Set(order).size === order.length && order.every(child => people.has(child) && pairs!.has(JSON.stringify([id, child]))), 'ручной порядок содержит чужую или повторную карточку');
  }
}
export function decode(text: string): { project: Project; migrated: boolean } {
  let data: any;
  try { data = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { throw new Error('Не удалось прочитать JSON проекта. Исходный файл не изменён.'); }
  requireValue(object(data) && data.format === 'yggdrasil' && Number.isInteger(data.schemaVersion), 'формат или версия');
  if (data.schemaVersion > 7) throw new Error('Проект создан более новой версией приложения. Обновите Иггдрасиль.');
  const migrated = data.schemaVersion < 7, needsLayout = data.schemaVersion < 5;
  // v0 is the documented legacy fixture. Every future step must be explicit.
  if (data.schemaVersion === 0) data = { ...data, schemaVersion: 1, view: defaultView() };
  if (data.schemaVersion === 1 && Array.isArray(data.people)) data = { ...data, schemaVersion: 2,
    people: data.people.map((p: any) => ({ ...p, sex: 'unknown', suffixMode: p?.names?.suffix ? 'manual' : 'auto' })) };
  if (data.schemaVersion === 2 && object(data.view)) data = { ...data, schemaVersion: 3, view: { ...data.view, layoutMode: 'basic', childOrder: {} } };
  if (data.schemaVersion === 3 && Array.isArray(data.relationships)) data = { ...data, schemaVersion: 4, relationships: data.relationships.map((r: any) => r.role === 'mother' ? { ...r, role: 'secondary' } : r) };
  if (data.schemaVersion === 4) data = { ...data, schemaVersion: 5, media: [], marriages: [] };
  if (data.schemaVersion === 5) data = { ...data, schemaVersion: 6, calendar: defaultCalendar() };
  if (data.schemaVersion === 6) data = { ...data, schemaVersion: 7, descentLinks: [] };
  validate(data);
  if (needsLayout) autoLayout(data);
  return { project: data, migrated };
}
export function encode(p: Project, knownMedia?: ReadonlyMap<string,string>): string { validate(p, knownMedia); return JSON.stringify(p, null, 2) + '\n'; }
