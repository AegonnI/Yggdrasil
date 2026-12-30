import {livePhoto,inspectMotion,poster} from './motion-media.js';
import {houseCombo} from './house-combo.js';
import { inspectChart, type ChartPoint } from './chart-inspector.js';
import { historyEntries, siblingReview } from './history.js';
import { renderFan } from './fan.js';
import { previewBook } from './book.js';
import type { LifeEvent } from './domain.js';
import { inferDates, withEstimatedDates, type DateEstimates } from './experimental-dates.js';
import { hsl, hexColor, suggestHouseColor } from './house-colors.js';
import type { RecentProject } from './recent-projects.js';
import { renderBirthMap } from './birth-map.js';
import { birthMatches, personFilters } from './person-filters.js';
import { photoMarkers } from './photo-markers.js';
import { GalleryPreviews } from './gallery-previews.js';
import { SmoothZoom } from './smooth-zoom.js';
import { MAX_PORTRAIT_ZOOM, drawPortrait, defaultPortraitFrame, cropRectangle } from './portrait.js';
import { datesReversed, formatDate } from './dates.js';
import { activeCalendar, baseYear, contextEra, dateCalendarValid, datePoints, eraAtYear, eraEnd, localYear, rememberDateEra, validateCalendars, type DateContext } from './calendars.js';
import { markdown } from './markdown.js';
import { PERSON_FIELDS, addDescentLink, reverseDescentLink, lineageAncestors, createPrimaryParent, assignPrimaryParent, setPortrait, setActiveOwner, type BiographyTab, type PortraitFrame, type Media, addPerson, deletePerson, deleteHouse, assignSecondaryParent, possibleSecondaryParents, secondaryParent, children, depthFirst, isBlank, newProject, parent, visiblePeople, type Person, type Place, type Project } from './domain.js';
import { applyLayout, autoLayout, layoutNewPrimaryParent, type LayoutProject } from './layout.js';
import { cardLines, cardStyle, formatEstimatedDate, age, dateInput, displayName, parseDate } from './presentation.js';
import { TreeCanvas } from './canvas.js';
import { installHoliday } from './holiday.js';
import { installUsageStatistics } from './usage-statistics.js';
import { keyIntent, type Intent } from './interaction.js';
import { automaticSuffixes } from './naming.js';
import { applyQuickEntry } from './quick-entry.js';
import { familyCompleteness, parentAgeBins, parentAgeDensity, siblingStatistics, statistics, statisticsSelection, type AgeGroup } from './statistics.js';
import { chronologyDate, eventDensity, eventHistogram, calendarStatistics, type CalendarMode, type CalendarBins } from './calendar-statistics.js';
import { cloneProject, snapshot, type Snapshot } from './snapshot.js';
import type { View, ProjectCalendar, House } from './domain.js';

declare global {
  interface Window { finishUsageStatistics?: () => Promise<void>; desktop: {
    exportBook?(): Promise<boolean>;
    openMapCredits(): Promise<void>;
    openGoogleMaps(query: string): Promise<void>;
    searchPlaces(query: string, near?: Place): Promise<Place[]>;
    recent(): Promise<RecentProject[]>;
    open(path?: string): Promise<{ project: Project; name: string; migrated: boolean } | null>;
    save(snapshot: Snapshot, saveAs: boolean): Promise<{ name: string } | null>;
    dirty(value: boolean): void; onSaveBeforeClose(callback: () => void): void; closeSaved(): void;
    initial(): Promise<{ project: Project; name: string; migrated: boolean; focusPerson?: string } | null>;
    checkpoint(snapshot: Snapshot): Promise<boolean>; clearRecovery(): Promise<void>; onRecoveryError(callback: (text: string) => void): void;
    checkpointView(id: string, view: View): Promise<boolean>;
    recordUsage(batch: import('./usage-data.js').UsageBatch): Promise<boolean>;
    uploadImage?(file: File): Promise<{ id:string; dataUrl:string }>;
    viewChanged?(project: Project): void;
    onRestorePortraits?(restore: (frames: Record<string, { photo: string; frame: PortraitFrame }>) => void): void;
    originalImage?(id: string): string;
    cardImage?(media: Media, frame: PortraitFrame): string | undefined;
    mobileTree?: { enabled(): boolean };
    recentPeopleScope?: string;
  }; }
}
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const input = (id: string) => $<HTMLInputElement>(id);
let project = newProject(), selected: string | undefined, dirty = false, revision = 0, dataRevision = 0, checkpointDataRevision = -1, ioBusy = false;
let estimateCache: { project: Project; revision: number; spread: number; year: number; estimates: DateEstimates } | undefined;
function experimentalDates(): DateEstimates | undefined {
  if (!input('experimental-dates').checked) return;
  const raw = input('estimate-spread').valueAsNumber;
  const spread = Number.isFinite(raw) ? Math.max(1, Math.min(50, Math.round(raw))) : 10;
  const year = new Date().getFullYear();
  if (estimateCache?.project !== project || estimateCache.revision !== revision || estimateCache.spread !== spread || estimateCache.year !== year)
    estimateCache = { project, revision, spread, year, estimates: inferDates(project,spread) };
  return estimateCache.estimates;
}
const usageStatistics = installUsageStatistics(batch => window.desktop.recordUsage(batch));
if (!window.desktop.mobileTree) {
  window.finishUsageStatistics = () => { saveRecentPeople(); return usageStatistics.finish(); };
}
if (window.desktop.mobileTree) $('usage-description').textContent = 'Счётчики действий, FPS и задержки записываются в закрытую папку семейного сервера.';
const recentPeopleLimit = 8;
let recentPeopleKey = '', recentPeopleIds: string[] = [];
let recentPeopleTimer: ReturnType<typeof setTimeout> | undefined;
function saveRecentPeople(): void {
  if (!recentPeopleKey || recentPeopleTimer === undefined) return;
  clearTimeout(recentPeopleTimer);
  recentPeopleTimer = undefined;
  try {
    localStorage.setItem(recentPeopleKey, JSON.stringify({ schemaVersion: 1, ids: recentPeopleIds }));
  } catch { /* The list remains available in this window. */ }
}
function recentPeople(): readonly string[] {
  const key = 'ygg-recent-people-v1:' + JSON.stringify([window.desktop.recentPeopleScope ?? '', project.id]);
  if (key !== recentPeopleKey) {
    saveRecentPeople();
    recentPeopleKey = key;
    recentPeopleIds = [];
    try {
      const state = JSON.parse(localStorage.getItem(key) ?? 'null');
      if (state?.schemaVersion === 1 && Array.isArray(state.ids)) {
        const ids = state.ids.filter((id: unknown): id is string => typeof id === 'string');
        recentPeopleIds = [...new Set<string>(ids)].slice(0, recentPeopleLimit);
      }
    } catch { /* The list remains available in this window. */ }
  }
  return recentPeopleIds;
}
function rememberPerson(id?: string): void {
  if (!id) return;
  const ids = recentPeople();
  if (ids[0] === id) return;
  recentPeopleIds = [id, ...ids.filter(previous => previous !== id)].slice(0, recentPeopleLimit);
  recentPeopleTimer ??= setTimeout(saveRecentPeople, 400);
}
window.addEventListener('pagehide', saveRecentPeople);
window.addEventListener('storage', event => {
  if (event.key === recentPeopleKey && recentPeopleTimer === undefined) recentPeopleKey = '';
});
let quickEditing = false;
const phoneAtStart = !!window.desktop.mobileTree?.enabled();
const viewModeKey = 'ygg-view-mode-v1-' + (phoneAtStart ? 'phone' : 'desktop');
let viewing = phoneAtStart;
try {
  const saved = localStorage.getItem(viewModeKey);
  if (saved !== null) viewing = saved === '1';
} catch { /* Storage is optional. */ }
const bioAction = $('card-biography');
let actionFor: string | undefined;
function updateMode(): void {
  input('view-mode').checked = viewing;
  document.body.classList.toggle('viewing', viewing);
  actionFor = undefined;
  bioAction.hidden = true;
  document.dispatchEvent(new Event('tree-mode'));
}
updateMode();
input('view-mode').onchange = () => {
  if (!commitQuick() || !commitForm()) { input('view-mode').checked = viewing; return; }
  viewing = input('view-mode').checked;
  try { localStorage.setItem(viewModeKey, viewing ? '1' : '0'); } catch { /* Session only. */ }
  updateMode();
  refresh();
  requestAnimationFrame(() => { if (selected) tree.focus(selected); });
};
bioAction.onclick = () => { const p = current(); if (viewing && p && p.id === actionFor) biography(p); };
let pendingDateEra: string | undefined;
type HistoryEntry = { kind: 'project'; value: Project } | { kind: 'view'; value: View }
  | { kind: 'person'; value: Person; index: number; calendar: ProjectCalendar; view?: View };
const undo: HistoryEntry[] = [], redo: HistoryEntry[] = [];
let knownMedia = new Map<string, string>(), checkpointTimer: ReturnType<typeof setTimeout> | undefined;
let checkpointTask: Promise<void> | undefined, checkpointAgain = false;
let suffixRevision = -1, suffixProject: Project | undefined, suffixScope: string | undefined, suffixCache = new Map<string, string>();
function getSuffixes(): Map<string, string> {
  const scope=project.view.settings.suffixScope ?? 'house', relevantRevision=scope==='visible' ? revision : dataRevision;
  if (suffixRevision !== relevantRevision || suffixProject !== project || suffixScope !== scope) {
    suffixCache = automaticSuffixes(project); suffixRevision = relevantRevision; suffixProject = project; suffixScope = scope;
  }
  return suffixCache;
}
async function sendCheckpoint(): Promise<void> {
  if (checkpointTimer) { clearTimeout(checkpointTimer); checkpointTimer = undefined; }
  if (ioBusy) return;
  if (checkpointTask) { checkpointAgain = true; await checkpointTask; return; }
  const value = project, version = dataRevision, full = version !== checkpointDataRevision;
  const images = full ? new Map(value.media.map(m => [m.id, m.dataUrl])) : undefined;
  // Automatic positions can be rebuilt on recovery. Preserve all manual pins.
  const view = value.people.length >= 5000
    ? { ...value.view, nodes: Object.fromEntries(Object.entries(value.view.nodes).filter(([, node]) => node.pinned)) }
    : value.view;
  const sent = full ? window.desktop.checkpoint(snapshot({ ...value, view }, knownMedia)) : window.desktop.checkpointView(value.id, view);
  checkpointTask = sent.then(() => {
    if (project.id === value.id) { checkpointDataRevision = version; if (images) knownMedia = images; }
  }).catch(e => message('Копия восстановления недоступна: ' + (e as Error).message, true));
  await checkpointTask; checkpointTask = undefined;
  if (checkpointAgain) { checkpointAgain = false; await sendCheckpoint(); }
}
function scheduleCheckpoint(): void {
  if (!checkpointTimer) checkpointTimer = setTimeout(() => { void sendCheckpoint(); }, 250);
}
const galleryPreviews = new GalleryPreviews();
const form = $<HTMLFormElement>('person-form'), canvasElement = $<HTMLCanvasElement>('canvas');
function message(text: string, error = false): void { $('message').textContent = text; $('message').classList.toggle('error', error); }
function markDraftDirty(): void {
  revision++;
  if (dirty) return;
  dirty = true; window.desktop.dirty(true); $('save-state').textContent = 'Есть несохранённые изменения';
}
function markDirty(viewOnly = false): void {
  if (viewOnly && window.desktop.viewChanged) { revision++; return; }
  if (!viewOnly) dataRevision++;
  markDraftDirty(); scheduleCheckpoint();
}
function copyView(view: View): View {
  const { nodes, ...rest }=view;
  // Layout replaces position records. Only the map needs copying here.
  return { ...structuredClone(rest), nodes: { ...nodes } };
}
function pushHistory(stack: HistoryEntry[], entry: HistoryEntry): void {
  stack.push(entry);
  if (stack.length>60) stack.shift();
  if (project.people.length>=5000 && entry.kind==='project' && stack.filter(item=>item.kind==='project').length>3) {
    stack.splice(0,stack.findIndex(item=>item.kind==='project')+1);
  }
}
function checkpoint(): void { pushHistory(undo,{kind:'project',value:cloneProject(project)}); redo.length=0; }
function checkpointView(): void { pushHistory(undo,{kind:'view',value:copyView(project.view)}); redo.length=0; }
function personEntry(index: number, view: boolean): HistoryEntry {
  return {kind:'person',value:structuredClone(project.people[index]!),index,calendar:structuredClone(project.calendar),view:view ? copyView(project.view) : undefined};
}
function checkpointPerson(person: Person, view = false): number {
  const index=project.people.indexOf(person);
  pushHistory(undo,personEntry(index,view)); redo.length=0; return index;
}
function change(action: () => void, panel = true): void { checkpoint(); action(); markDirty(); refresh(panel); }
function changeView(action: () => void, panel = false): void {
  if (viewing) { action(); revision++; refresh(panel); return; }
  checkpointView(); action(); markDirty(true); refresh(panel);
}
function changeAppearance(action: () => void, panel = true): void {
  if (viewing || window.desktop.viewChanged) changeView(action,panel); else change(action,panel);
}
function current(): Person | undefined { return project.people.find(p => p.id === selected); }
function dateContext(era: HTMLSelectElement): DateContext {
  return { calendar: project.calendar, inputOrder: project.view.dateInputOrder,
    eraId: era.value === 'base' ? undefined : era.value || undefined, baseScale: era.value === 'base' };
}
function fullDateExample(): string {
  return project.view.dateInputOrder === 'dmy' ? '12-05-1955' : '1955-05-12';
}
function populateEraSelect(select: HTMLSelectElement, date?: Person['birth']): void {
  const calendar = activeCalendar(project.calendar), point = datePoints(date).find(p => p.year !== undefined);
  select.replaceChildren(new Option('Основная шкала', 'base'));
  for (const era of calendar.eras) select.add(new Option(era.name + (era.abbreviation ? ' · ' + era.abbreviation : ''), era.id));
  select.value = point?.year !== undefined ? eraAtYear(calendar, point.year)?.id ?? 'base' : calendar.defaultEraId;
  select.hidden = project.calendar.mode !== 'fantasy';
}
function rememberRenderedDate(field: HTMLInputElement, era: HTMLSelectElement): void {
  field.dataset.renderedValue = field.value; era.dataset.renderedValue = era.value;
}
function configureDateField(field: HTMLInputElement, era: HTMLSelectElement, date?: Person['birth']): void {
  populateEraSelect(era, date); field.value = dateInput(date, dateContext(era)); rememberRenderedDate(field, era);
  field.placeholder = project.view.dateInputOrder === 'dmy' ? 'ДД-ММ-ГГГГ' : 'ГГГГ-ММ-ДД';
  const point = datePoints(date).find(p => p.calendarId), enteredCalendar = project.calendar.calendars.find(c => c.id === point?.calendarId);
  field.title = enteredCalendar ? `При вводе: ${enteredCalendar.name}, ${enteredCalendar.eras.find(e => e.id === point?.eraId)?.name ?? ''}. Год хранится по основной шкале.` : '';
}
function parseDateField(field: HTMLInputElement, era: HTMLSelectElement, original?: Person['birth']): Person['birth'] {
  if (field.value === field.dataset.renderedValue && era.value === era.dataset.renderedValue) return original;
  return parseDate(field.value, dateContext(era));
}
const historicalNames = { gregorian: 'Григорианский', byzantine: 'Византийский', hebrew: 'Еврейский', roman: 'От основания Рима' };
for (const [key, name] of Object.entries(historicalNames)) $<HTMLSelectElement>('quick-calendar').add(new Option(name, key));
$('quick-calendar').onchange = () => {
  const value = $<HTMLSelectElement>('quick-calendar').value as keyof typeof historicalNames;
  if (!commitQuick() || !commitForm()) { refresh(false); return; }
  if (viewing || window.desktop.viewChanged) { project.calendar.historicalDisplay = value; refresh(); }
  else change(() => { project.calendar.historicalDisplay = value; });
};
$('card-shape').onchange = () => {
  const shape = $<HTMLSelectElement>('card-shape').value as Project['view']['cardShape'];
  if (commitQuick() && commitForm()) changeAppearance(() => { project.view.cardShape = shape; });
  else refresh(false);
};
const dateOrder = $<HTMLSelectElement>('date-input-order');
dateOrder.onchange = () => {
  const order = dateOrder.value as View['dateInputOrder'];
  if (commitQuick() && commitForm()) changeView(() => { project.view.dateInputOrder = order; }, true);
  else dateOrder.value = project.view.dateInputOrder ?? 'ymd';
};
let previousHouses: { id: string; name: string }[] | undefined;
let houseById = new Map<string,House>();
function refreshHouseOptions(): void {
  houseById = new Map(project.houses.map(h=>[h.id,h]));
  if (previousHouses && project.houses.length===previousHouses.length &&
    project.houses.every((h,i)=>h.id===previousHouses![i]!.id && h.name===previousHouses![i]!.name)) return;
  previousHouses=project.houses.map(({ id, name })=>({ id, name }));
  const list=document.createDocumentFragment(), filterList=document.createDocumentFragment();
  const collator=new Intl.Collator('ru');
  for (const h of previousHouses) list.append(new Option(h.name,h.id));
  for (const h of [...previousHouses].sort((a,b)=>collator.compare(a.name,b.name))) filterList.append(new Option(h.name,h.id));
  $('house').replaceChildren(new Option('Без дома',''),list);
  $('house-filter').replaceChildren(new Option('Все дома',''),filterList);
}
function refreshSelectionControls(): void {
  document.querySelectorAll<HTMLButtonElement>('[data-selection]').forEach(b => { b.disabled = !selected; });
  const selection = document.getElementById('mobile-selection');
  const person=current();
  if (selection) selection.textContent=person ? displayName(person,project.view.settings,getSuffixes().get(person.id)) : '';
  refreshFilterSelection(!!person);
  const parentButton = $<HTMLButtonElement>('create-primary-parent');
  const hasPrimary = project.relationships.some(r => r.childId === selected && r.role !== 'secondary');
  parentButton.disabled = !selected || hasPrimary;
  parentButton.title = hasPrimary ? 'Основной родитель уже есть. Выберите его (↑), чтобы добавить предка выше.' : 'Создать пустого родителя над выбранным человеком. Дом копируется как редактируемое значение.';
}
const filterButtons = Array.from($('filter').querySelectorAll<HTMLButtonElement>('button[data-filter]'));
const filterTip=document.createElement('span');
filterTip.className='projection-tip';filterTip.hidden=true;filterTip.setAttribute('role','tooltip');
$('filter').after(filterTip);
function applyProjectionOptions() {
  $('filter').classList.toggle('compact',input('compact-filters').checked);
  filterButtons.find(b=>b.dataset.filter==='fan')!.hidden=!input('fan-mode').checked;
  filterTip.hidden=true;
}
for(const id of ['compact-filters','fan-mode']) {
  const field=input(id);
  if(!window.desktop.viewChanged) try {field.checked=localStorage.getItem('ygg-'+id)==='1';} catch {}
  field.addEventListener('change',()=>{
    if(!window.desktop.viewChanged) try {localStorage.setItem('ygg-'+id,field.checked?'1':'0');} catch {}
    applyProjectionOptions();
  });
}
applyProjectionOptions();
for(const control of filterButtons) {
  function hint() {
    if(!input('compact-filters').checked)return;
    filterTip.textContent=control.title;filterTip.hidden=false;
    const rect=control.getBoundingClientRect(), zone=filterTip.parentElement!.getBoundingClientRect();
    filterTip.style.left=Math.max(0,Math.min(zone.width-filterTip.offsetWidth,rect.left-zone.left+rect.width/2-filterTip.offsetWidth/2))+'px';
  }
  control.onfocus=control.onpointerenter=hint;
  control.onblur=control.onpointerleave=control.onpointerdown=()=>{filterTip.hidden=true;};
  control.onkeydown=e=>{
    if(e.ctrlKey||e.metaKey||e.altKey)return;
    e.stopPropagation();
    if(e.key==='Escape'){filterTip.hidden=true;canvasElement.focus();return;}
    if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
    e.preventDefault();
    const available=filterButtons.filter(b=>!b.disabled && !b.hidden);
    const i=available.indexOf(control);
    available[e.key==='Home'?0:e.key==='End'?available.length-1:(i+(e.key==='ArrowRight'?1:-1)+available.length)%available.length]?.focus();
  };
}
function refreshFilterSelection(hasPerson: boolean): void {
  for (const control of filterButtons) {
    const filter = control.dataset.filter;
    control.disabled = !hasPerson && filter !== 'all' && filter !== 'pets';
    if(filter!=='fan') control.setAttribute('aria-pressed', String(project.view.filter === filter));
  }
}
const motionFields = [['tree-animations','animateGrowth'], ['tree-float','animateFloat'], ['tree-attraction','animateAttraction'], ['tree-lightning','animateLightning']] as const;
function refresh(panel = true): void {
  applyFieldVisibility();
  const view = project.view;
  const uiFont = view.uiFont === 'nordic' ? 'pt-serif' : view.uiFont ?? 'pt-serif';
  document.body.dataset.font = uiFont;
  $<HTMLSelectElement>('ui-font').value = uiFont;
  setSwitch('portrait-shape', view.portraitShape ?? 'rounded');
  input('tree-font').checked = view.treeFont ?? true;
  input('selection-sparks').checked = view.selectionSparks ?? true;
  input('jump-relatives').checked = !!view.jumpRelatives;
  $<HTMLSelectElement>('card-shape').value = view.cardShape ?? 'classic';
  dateOrder.value = view.dateInputOrder ?? 'ymd';
  for (const [id, key] of motionFields) input(id).checked = motionSetting(view, key);
  input('age-below-dates').checked = !!view.ageBelowDates;
  $('quick-calendar-label').hidden = project.calendar.mode === 'fantasy';
  $<HTMLSelectElement>('quick-calendar').value = project.calendar.historicalDisplay ?? 'gregorian';
  input('show-pets').checked = view.filter === 'pets' || view.showPets !== false;
  input('show-pets').disabled = view.filter === 'pets';
  document.body.dataset.interface = project.view.interfaceLayout ?? 'vertical';
  setSwitch('interface-layout', view.interfaceLayout ?? 'vertical');
  $('empty').hidden = project.people.length > 0;
  const visible = visiblePeople(project);
  let pets = 0, visiblePets = 0;
  for (const person of project.people) if (person.pet) {
    pets++;
    if (visible.has(person.id)) visiblePets++;
  }
  const compact = window.desktop.mobileTree?.enabled();
  const peopleCount=project.people.length-pets, shownCount=visible.size-visiblePets;
  $('tree-counts').title=compact ? 'На холсте / всего' : 'Всего и на холсте';
  $('count').textContent = compact ? 'Люди '+shownCount+'/'+peopleCount : `${project.people.length-pets} чел. · ${visible.size-visiblePets} на холсте`;
  $('pet-count').textContent = compact ? 'Питомцы '+visiblePets+'/'+pets : `Питомцы: ${pets} · ${visiblePets} на холсте`;
  $('zoom-label').textContent = Math.round(project.view.camera.zoom * 100) + '%';
  refreshHouseOptions(); refreshSelectionControls();
  $<HTMLButtonElement>('undo').disabled = !undo.length; $<HTMLButtonElement>('redo').disabled = !redo.length;
  $<HTMLSelectElement>('layout-mode').value = project.view.layoutMode;
  $('ego-focus').hidden = project.view.layoutMode !== 'ego';
  const ego = project.people.find(x => x.id === project.view.egoId);
  $('layout-hint').textContent = project.view.layoutMode === 'ego' ? 'Ориентир: ' + (ego ? displayName(ego, project.view.settings, getSuffixes().get(ego.id)) || 'карточка без имени' : 'выберите человека') : 'Дети расположены по старшинству слева направо.';
  const filterHouse = $<HTMLSelectElement>('house-filter'); filterHouse.querySelector('option:disabled')?.remove();
  filterHouse.value = project.view.houseId ?? '';
  if (project.view.houseFilter) {
    const summary = new Option(project.view.houseFilter.mode === 'include' ? 'Белый список' : 'Чёрный список');
    summary.disabled = true; filterHouse.add(summary); summary.selected = true;
  }
  for (const key of ['yearsOnly', 'showPatronymic', 'showSuffix', 'showMarriages'] as const) input(key).checked = project.view.settings[key] ?? true;
  input('suffixAfterFamily').checked = !!view.settings.suffixAfterFamily;
  input('show-added').checked = view.settings.showAdded !== false;
  $<HTMLSelectElement>('suffix-scope').value = view.settings.suffixScope ?? 'house';
  $('calendar-summary').textContent = project.calendar.mode === 'fantasy' ? `${activeCalendar(project.calendar).name} · сейчас ${formatDate({ year: project.calendar.currentYear }, true, project.calendar)} · возраст по разности годов` : (historicalNames[project.calendar.historicalDisplay ?? 'gregorian'] + ' · возраст в полных годах');
  if (panel) renderInspector(); renderRelatives(); renderStatistics(); tree.invalidate(); window.desktop.viewChanged?.(project);
}
function renderInspector(): void {
  const p = current(); form.hidden = !p; $('no-selection').hidden = !!p;
  if (!p) return;
  for (const key of ['given', 'family', 'patronymic', 'suffix', 'display']) input(key).value = p.names[key] ?? '';
  for (const key of ['birth', 'death'] as const) configureDateField(input(key), $<HTMLSelectElement>(key + '-era'), p[key]);
  $('date-help').textContent = project.calendar.mode === 'fantasy'
    ? `Пример полной даты: ${fullDateExample()}. Год выбранной эры. Диапазон: 10..15, варианты: 10 | 12. Другую эру можно указать как 5 [2 эра].`
    : `1955 · ${fullDateExample()} · 12.05 (без года) · --05 (месяц) · ---12 (день). ~ приблизительно; 1955..1956 диапазон; 1955 | 1956 варианты.`;
  input('birth').removeAttribute('aria-invalid'); input('death').removeAttribute('aria-invalid');
  $<HTMLSelectElement>('life').value = p.lifeStatus; $<HTMLTextAreaElement>('biography').value = p.biography;
  $<HTMLSelectElement>('sex').value = p.sex;
  $<HTMLSelectElement>('suffix-mode').value = p.suffixMode;
  $('manual-suffix-label').hidden = p.suffixMode !== 'manual';
  $('auto-suffix').textContent = 'Автоматический номер: ' + (getSuffixes().get(p.id) ?? 'нет номера в выбранной группе');
  renderAdditionalNames(p); renderEstimateNote(p);
  renderSpecies(p);
  renderRelativeCard($<HTMLButtonElement>('change-primary'), parent(project,p.id));
  renderRelativeCard($<HTMLButtonElement>('change-secondary'), secondaryParent(project,p.id));
  $<HTMLSelectElement>('house').value = p.houseId ?? '';resetHouse(p.houseId??'');
  $('person-heading').textContent = displayName(p, project.view.settings, getSuffixes().get(p.id)) || 'Сведения о человеке';
}
function taxonomyOptions(selectId: string, entries: readonly {id: string; name: string}[], empty: string, selectedId?: string): void {
  const select = $<HTMLSelectElement>(selectId);
  const options=document.createDocumentFragment();
  for (const entry of [...entries].sort((a,b)=>a.name.localeCompare(b.name,'ru'))) options.append(new Option(entry.name,entry.id));
  select.replaceChildren(new Option(empty,''),options);
  select.value = entries.some(entry => entry.id === selectedId) ? selectedId! : '';
}
function renderSpecies(person: Person): void {
  input('is-pet').checked = !!person.pet;
  taxonomyOptions('person-species',project.species ?? [],'Не указан',person.speciesId);
  taxonomyOptions('person-race',(project.races ?? []).filter(entry=>entry.speciesId===person.speciesId),'Не указана',person.raceId);
  $<HTMLSelectElement>('person-race').disabled = !person.speciesId;
  $('create-race').hidden = !person.speciesId;
  $('race-label').textContent = person.pet ? 'Порода' : 'Раса';
  input('new-race').placeholder = person.pet ? 'Название породы' : 'Название расы';
  $('add-race').textContent = person.pet ? 'Добавить породу' : 'Добавить расу';
  $('pet-owner-fields').hidden = !person.pet;
  const owner = project.people.find(p => p.id === person.pet?.activeOwnerId);
  $('pet-owner-summary').textContent = `${owner ? personLabel(owner) : 'Активный хозяин не назначен'} · Прошлых владельцев: ${person.pet?.previousOwnerIds.length ?? 0}`;
}
function renderEstimateNote(p: Person): void {
  const note = $('person-date-estimate'), guess = experimentalDates()?.get(p.id);
  note.hidden = !guess;
  note.textContent = guess ? [
    guess.birth && 'Рождение '+formatEstimatedDate(guess.birth,project.calendar),
    guess.death && 'Смерть '+formatEstimatedDate(guess.death,project.calendar)
  ].filter(Boolean).join(' · ') : '';
}
function select(id?: string): void {
  if (!commitQuick() || !commitForm()) return;
  actionFor = viewing ? id : undefined;
  if (id !== selected) {
    document.querySelector('.inspector')!.scrollTop = 0;
    selected = id; refreshSelectionControls(); renderInspector(); renderRelatives();
  }
  if (id) tree.focus(id);
  tree.request();
}
let relativeView: { project: Project; revision: number; selected?: string } | undefined;
function renderRelatives(): void {
  const panel = $('relatives-panel'), links = $('relative-links');
  const enabled = !!project.view.jumpRelatives;
  panel.hidden = !enabled;
  if (!enabled) { relativeView = undefined; links.replaceChildren(); return; }
  if (relativeView?.project === project && relativeView.revision === revision && relativeView.selected === selected) return;
  relativeView = { project, revision, selected };
  links.replaceChildren();
  if (!selected) { links.textContent = 'Выберите карточку.'; return; }
  const parents = project.relationships.filter(relationship => relationship.childId === selected)
    .sort((a,b) => Number(a.role === 'secondary') - Number(b.role === 'secondary'))
    .map(relationship => relationship.parentId);
  const groups = [['Родители', parents], ['Дети', children(project, selected)]] as const;
  const byId = new Map(project.people.map(person => [person.id, person]));
  if (!groups.some(([, ids]) => ids.length)) { links.textContent = 'Родители и дети пока не указаны.'; return; }
  for (const [heading, ids] of groups) {
    if (!ids.length) continue;
    const title = document.createElement('h3');
    title.textContent = heading;
    links.append(title);
    for (const id of ids) {
      const person = byId.get(id);
      if (!person) continue;
      const link = button(personLabel(person), () => {
        if (commitQuick() && commitForm()) jumpToPerson(id, false, true);
      });
      link.className = 'relative-jump';
      links.append(houseColor(link, person));
    }
  }
}
const tree = new TreeCanvas(canvasElement, () => project, () => selected, {
  dismiss: () => { actionFor=undefined; }, select,
  holidayHats: () => holiday.hatsEnabled(),
  syncSnow: () => holiday.syncSnow(),
  measureFrames: usageStatistics.enabled, measureFrame: usageStatistics.measureFrame,
  personPicked: rememberPerson,
  canvasAction: usageStatistics.canvasAction, edit: () => { if (!viewing) beginEdit(); },
  touch: window.desktop.mobileTree && { enabled: window.desktop.mobileTree.enabled, open: select },
  anchor: box => {
    if (!viewing || !actionFor || actionFor !== selected || !box) { bioAction.hidden = true; return; }
    const w=canvasElement.clientWidth, h=canvasElement.clientHeight;
    bioAction.hidden = box.x >= w || box.y >= h || box.x+box.width <= 0 || box.y+box.height <= 0;
    if (bioAction.hidden) return;
    const bw=bioAction.offsetWidth, bh=bioAction.offsetHeight;
    const x=Math.min(w-bw-6,Math.max(6,box.x+(box.width-bw)/2));
    const below=box.y+box.height+7;
    const y=below+bh <= h-6 ? below : Math.max(6,box.y-bh-7);
    bioAction.style.transform='translate('+Math.round(x+canvasElement.offsetLeft)+'px,'+Math.round(y+canvasElement.offsetTop)+'px)';
  },
  cameraChanged: () => { $('zoom-label').textContent = Math.round(project.view.camera.zoom * 100) + '%'; window.desktop.viewChanged?.(project); }
}, experimentalDates, getSuffixes, window.desktop.cardImage);
const holiday = installHoliday(() => tree.request(), () => project.view.camera, canvasElement);
function frameLayout(): void {
  const ego = project.view.egoId, visible = visiblePeople(project);
  if (project.view.layoutMode !== 'ego' || project.view.filter !== 'all' || !ego || !visible.has(ego)) { tree.fit(); return; }
  const near = new Set([ego]), kids = new Set<string>();
  for (const r of project.relationships) { if (r.parentId === ego) { near.add(r.childId); kids.add(r.childId); } if (r.childId === ego) near.add(r.parentId); }
  for (const r of project.relationships) if (kids.has(r.childId)) near.add(r.parentId);
  tree.fit(near);
}
let layoutWorker: Worker | undefined, layoutRequest=0;
function changeLayout(edit: (view: View) => void, done: () => void = frameLayout, navigation = false): void {
  layoutWorker?.terminate(); layoutWorker=undefined;
  const ticket=++layoutRequest, source=project, startRevision=revision;
  const view={ ...source.view }; edit(view);
  const apply=(nodes?: View['nodes']) => {
    if (ticket!==layoutRequest || project!==source || ioBusy) return;
    if (revision!==startRevision) { refresh(false); message('Расстановка отменена после изменения дерева.'); return; }
    const update = () => {
      project.view = view;
      if (nodes) applyLayout(view, nodes, true); else autoLayout(project, true);
    };
    if (navigation) { update(); revision++; refresh(false); }
    else changeView(update);
    done();
    tree.replayGrowth();
  };
  if (project.people.length<5000 || visiblePeople({ ...project, view }).size<5000) { apply(); return; }
  message('Перестраиваю дерево…');
  const finish=(nodes?: View['nodes']) => {
    if (ticket!==layoutRequest) return;
    layoutWorker?.terminate(); layoutWorker=undefined;
    if (project===source && revision===startRevision) message('Дерево расставлено.');
    apply(nodes);
  };
  try {
    const worker=layoutWorker=new Worker(new URL('./layout-worker.js',import.meta.url),{type:'module'});
    worker.onmessage=(event: MessageEvent<{ nodes?: View['nodes'] }>)=>finish(event.data.nodes);
    worker.onerror=event=>{event.preventDefault();finish();};
    const {people,relationships,descentLinks,marriages}=source;
    const request: LayoutProject={
      people:people.map(({id,houseId,birth,pet})=>({id,houseId,birth,pet})),
      relationships,descentLinks,marriages,view:{...view,nodes:{}}
    };
    worker.postMessage(request);
  } catch { finish(); }
}
function add(kind: 'root' | 'child' | 'sibling' | 'child-stay'): void {
  if (!commitQuick() || !commitForm()) return;
  const previous = selected;
  const parentId = kind === 'root' ? undefined : kind === 'sibling' ? (selected ? parent(project, selected) : undefined) : selected;
  if (kind !== 'root' && kind !== 'sibling' && !parentId) return;
  change(() => {
    const id = addPerson(project, parentId);
    selected = kind === 'child-stay' || !visiblePeople(project).has(id) ? previous : id;
    autoLayout(project);
  });
  canvasElement.focus(); if (selected) tree.focus(selected);
}
function navigate(intent: Intent): void {
  if (!selected) return;
  let id: string | undefined;
  if (intent === 'parent') id = parent(project, selected);
  if (intent === 'deeper') id = children(project, selected)[0];
  if (intent === 'previous' || intent === 'next') {
    const par = parent(project, selected);
    const incoming = par ? undefined : new Set(project.relationships.map(r=>r.childId));
    const peers = par ? children(project, par) : project.people.filter(p => !incoming!.has(p.id)).map(p => p.id);
    id = peers[peers.indexOf(selected) + (intent === 'previous' ? -1 : 1)];
  }
  if (intent === 'blank') {
    const visible = visiblePeople(project), ordered = depthFirst(project).filter(id => visible.has(id)), start = ordered.indexOf(selected), people = new Map(project.people.map(p => [p.id, p]));
    for (let offset = 1; offset <= ordered.length; offset++) {
      const candidate = ordered[(start + offset) % ordered.length]!;
      if (isBlank(people.get(candidate)!)) { id = candidate; break; }
    }
    if (!id) message('Все карточки уже содержат сведения.');
  }
  if (id) {
    if (!visiblePeople(project).has(id)) return;
    select(id); canvasElement.focus();
  }
}
function history(back: boolean): void {
  const from = back ? undo : redo, to = back ? redo : undo, entry = from.pop(); if (!entry) return;
  if (entry.kind==='view') {
    pushHistory(to,{kind:'view',value:copyView(project.view)}); project.view=entry.value;
  } else if (entry.kind==='person') {
    pushHistory(to,personEntry(entry.index,!!entry.view));
    project.people[entry.index]=entry.value; project.calendar=entry.calendar;
    if (entry.view) project.view=entry.view;
  } else {
    pushHistory(to,{kind:'project',value:cloneProject(project)}); project=entry.value;
  }
  if (!project.people.some(p => p.id === selected)) selected = project.people[0]?.id;
  markDirty(entry.kind==='view'); refresh();
}
function commitForm(): boolean {
  const p = current(); if (viewing || !p) return true;
  let birth, death;
  for (const key of ['birth', 'death']) {
    try { parseDateField(input(key), $<HTMLSelectElement>(key + '-era'), p[key as 'birth' | 'death']); input(key).removeAttribute('aria-invalid'); }
    catch (e) { input(key).setAttribute('aria-invalid', 'true'); message(String((e as Error).message), true); return false; }
  }
  birth = parseDateField(input('birth'), $<HTMLSelectElement>('birth-era'), p.birth); death = parseDateField(input('death'), $<HTMLSelectElement>('death-era'), p.death);
  const updated: Person = { ...p, names: { ...p.names }, lifeStatus: $<HTMLSelectElement>('life').value as Person['lifeStatus'], biography: $<HTMLTextAreaElement>('biography').value,
    sex: $<HTMLSelectElement>('sex').value as Person['sex'], suffixMode: $<HTMLSelectElement>('suffix-mode').value as Person['suffixMode'] };
  for (const key of ['given', 'family', 'patronymic', 'suffix', 'display']) {
    const value = input(key).value; if (value) updated.names[key] = value; else delete updated.names[key];
  }
  const additionalNames = Array.from(document.querySelectorAll<HTMLInputElement>('#additional-names input')).map(x => x.value).filter(x => x.trim());
  if (additionalNames.length || p.additionalNames !== undefined) updated.additionalNames = additionalNames; else delete updated.additionalNames;
  delete updated.names.middle;
  for (const [key, parsed] of [['birth', birth], ['death', death]] as const) {
    if (!parsed) { delete updated[key]; continue; }
    const extras = Object.fromEntries(Object.entries(p[key] ?? {}).filter(([k]) => !['year', 'month', 'day', 'approximate', 'range', 'alternatives', 'calendarId', 'eraId'].includes(k)));
    updated[key] = { ...extras, ...parsed };
  }
  const houseId = $<HTMLSelectElement>('house').value; if (houseId) updated.houseId = houseId; else delete updated.houseId;
  const selectedEra = pendingDateEra; pendingDateEra = undefined;
  const defaultsChanged = project.calendar.mode === 'fantasy' && selectedEra && activeCalendar(project.calendar).defaultEraId !== selectedEra;
  if (JSON.stringify(p) !== JSON.stringify(updated) || defaultsChanged) {
    const reflow=p.houseId!==updated.houseId || JSON.stringify(p.birth)!==JSON.stringify(updated.birth);
    const index=checkpointPerson(p,reflow);
    project.people[index]=updated;
    if (reflow) anchoredLayout();
    for (const key of ['birth', 'death'] as const) if (JSON.stringify(p[key]) !== JSON.stringify(updated[key])) rememberDateEra(project.calendar, updated[key]);
    if (selectedEra && activeCalendar(project.calendar).eras.some(e => e.id === selectedEra)) activeCalendar(project.calendar).defaultEraId = selectedEra;
    markDirty(); refresh(false);
    for (const key of ['birth', 'death']) {
      const era = $<HTMLSelectElement>(key + '-era');
      if (project.calendar.mode === 'fantasy' && !input(key).value) era.value = activeCalendar(project.calendar).defaultEraId;
      rememberRenderedDate(input(key), era);
    }
    renderEstimateNote(updated);
    $('person-heading').textContent = displayName(updated, project.view.settings, getSuffixes().get(updated.id)) || 'Сведения о человеке';
    $('manual-suffix-label').hidden = updated.suffixMode !== 'manual';
    $('auto-suffix').textContent = 'Автоматический номер: ' + (getSuffixes().get(updated.id) ?? 'нет номера в выбранной группе');
    message('Сведения обновлены');
  }
  return true;
}
async function save(saveAs = false, closeAfter = false): Promise<void> {
  if (dialog.open && dialogHasDraft?.()) { message('Сначала примените или отмените изменения в открытом окне.', true); return; }
  if (ioBusy || !commitQuick() || !commitForm()) return; ioBusy = true;
  const savedRevision = revision;
  $('save-state').textContent = 'Сохранение…';
  try {
    if (checkpointTimer) { clearTimeout(checkpointTimer); checkpointTimer = undefined; }
    await checkpointTask;
    const value = project, sentMedia = new Map(value.media.map(image => [image.id,image.dataUrl]));
    const result = await window.desktop.save(snapshot(value, knownMedia), saveAs);
    if (result) {
      if (value.id === project.id) knownMedia = sentMedia;
      $('project-name').textContent = result.name;
      if (revision === savedRevision) {
        checkpointDataRevision=dataRevision;
        dirty = false; window.desktop.dirty(false); await window.desktop.clearRecovery();
        if (revision === savedRevision) $('save-state').textContent = window.desktop.uploadImage ? 'Сохранено в семейном проекте' : 'Все изменения сохранены';
      }
      message('Проект сохранён'); if (closeAfter && !dirty) window.desktop.closeSaved();
    }
  } catch (e) { message((e as Error).message, true); }
  finally { ioBusy = false; if (dirty) scheduleCheckpoint(); if ($('save-state').textContent === 'Сохранение…') $('save-state').textContent = dirty ? 'Есть несохранённые изменения' : 'Все изменения сохранены'; }
}
async function showOpenProjects(): Promise<void> {
  if (ioBusy || !commitQuick() || !commitForm()) return;
  const body = showDialog('Открыть проект'), list = document.createElement('div');
  list.className = 'recent-projects';
  const browse = button('Открыть другой файл…', () => void openProject()); browse.id = 'open-other';
  const status = document.createElement('p'); status.setAttribute('role','status'); status.hidden = true;
  body.append(list, browse, status); browse.focus();
  try {
    const entries = await window.desktop.recent();
    if (!list.isConnected) return;
    if (!entries.length) list.textContent = 'Здесь появятся недавно открытые проекты.';
    for (const entry of entries) {
      const row = button('', () => void openProject(entry.path));
      const name = document.createElement('strong'), path = document.createElement('small');
      name.textContent = entry.name; path.textContent = entry.path; row.title = entry.path;
      row.append(name, path); list.append(row);
    }
  } catch {
    status.textContent = 'Список недавних проектов недоступен.'; status.hidden = false;
  }
}
async function openProject(path?: string): Promise<void> {
  if (ioBusy || !commitQuick() || !commitForm()) return;
  if (dirty && !confirm('Есть несохранённые изменения. Открыть другой проект и отказаться от них?')) return;
  ioBusy = true;
  const loading = $<HTMLDialogElement>('tree-loading');
  loading.oncancel = event => event.preventDefault();
  loading.showModal();
  try {
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    await checkpointTask;
    const result = await window.desktop.open(path); if (!result) return;
    if (checkpointTimer) { clearTimeout(checkpointTimer); checkpointTimer = undefined; }
    closeDialog(); galleryPreviews.clear();
    actionFor=undefined; project = result.project; selected = project.people[0]?.id; undo.length = 0; redo.length = 0;
    knownMedia = new Map(project.media.map(m => [m.id, m.dataUrl]));
    checkpointDataRevision=dataRevision;
    if ([...visiblePeople(project)].some(id => !project.view.nodes[id])) autoLayout(project);
    dirty = result.migrated; revision++; window.desktop.dirty(dirty);
    $('project-name').textContent = result.name; $('save-state').textContent = dirty ? 'Обновлён формат — сохраните проект' : 'Проект открыт';
    message(result.migrated ? 'Старая версия обновлена. Резервная копия исходного файла создана.' : 'Дерево восстановлено');
    refresh(); canvasElement.focus();
  } catch (e) {
    const detail = (e as Error).message;
    const status = $('dialog-body').querySelector<HTMLElement>('[role="status"]');
    if (status) { status.textContent = detail; status.hidden = false; }
    message(detail, true);
  }
  finally { loading.close(); ioBusy = false; if (dirty) scheduleCheckpoint(); }
}
function run(intent: Intent): void {
  if (intent === 'save') { void save(); return; } if (intent === 'open') { void showOpenProjects(); return; }
  if (ioBusy) return;
  if (['root', 'child', 'sibling', 'child-stay'].includes(intent)) add(intent as 'root' | 'child' | 'sibling' | 'child-stay');
  else if (intent === 'edit' && selected) beginEdit();
  else if (intent === 'fit') tree.fit();
  else if (intent === 'undo' || intent === 'redo') history(intent === 'undo');
  else navigate(intent);
}
function beginEdit(): void {
  if (!commitForm() || !current()) return;
  const p = current()!;
  if (!input('quick-mode').checked || !isBlank(p)) {
    const field = Array.from(form.querySelectorAll<HTMLElement>('input,select,textarea')).find(el => !el.closest('.field-hidden') && el.getClientRects().length);
    (field ?? document.querySelector<HTMLButtonElement>('.field-settings'))?.focus(); return;
  }
  quickEditing = true; form.inert = true; $('quick-editor').hidden = false;
  input('quick-name').value = [p.names.given, p.names.family, p.names.patronymic].filter(Boolean).join(' ');
  const quickEra = $<HTMLSelectElement>('quick-era'); populateEraSelect(quickEra); $('quick-era-label').hidden = project.calendar.mode !== 'fantasy';
  input('quick-dates').placeholder = `${fullDateExample()} — 2020`;
  input('quick-dates').value = [dateInput(p.birth, dateContext(quickEra)), dateInput(p.death, dateContext(quickEra))].join(p.death ? ' — ' : '').trim();
  input('quick-name').focus();
}
function commitQuick(): boolean {
  if (!quickEditing || !current()) return true;
  try {
    const quickEra = $<HTMLSelectElement>('quick-era'), chosenEra = project.calendar.mode === 'fantasy' && activeCalendar(project.calendar).eras.some(e => e.id === quickEra.value) ? quickEra.value : undefined;
    const p = current()!, updated = applyQuickEntry(p, input('quick-name').value, input('quick-dates').value, dateContext(quickEra));
    quickEditing = false; form.inert = false; $('quick-editor').hidden = true;
    if (JSON.stringify(p) !== JSON.stringify(updated) || (chosenEra && activeCalendar(project.calendar).defaultEraId !== chosenEra)) {
      const reflow=!!updated.birth;
      const index=checkpointPerson(p,reflow);
      project.people[index]=updated;
      if (reflow) anchoredLayout();
      rememberDateEra(project.calendar, updated.birth); rememberDateEra(project.calendar, updated.death);
      if (chosenEra) activeCalendar(project.calendar).defaultEraId = chosenEra;
      markDirty(); refresh();
    }
    else renderInspector();
    message('Сведения применены. Пол и состояние жизни можно указать справа.');
    return true;
  } catch (e) { message((e as Error).message, true); return false; }
}
function cancelQuick(): void { quickEditing = false; form.inert = false; $('quick-editor').hidden = true; document.querySelector('.inspector')!.scrollTop = 0; canvasElement.focus(); }
function expandChart(title: string, ids: string[]) {
  const body = showDialog(title);
  const slots = ids.map(id => {
    const el = $(id), slot = document.createComment(id); el.before(slot); body.append(el); return { el, slot };
  });
  dialogCleanup = () => { for (const {el,slot} of slots) slot.replaceWith(el); };
}
$('open-pie').onclick = () => expandChart('Доли домов во всём дереве', ['house-shares']);
$('open-histogram').onclick = () => expandChart('Гистограмма возраста, лет', ['stats-histogram']);

function renderHouseShares(): void {
  const root = $('house-shares'), total = project.people.length;
  root.replaceChildren();
  if (!total) { root.textContent = 'В дереве пока нет людей.'; return; }
  const counts = new Map<string, number>();
  for (const p of project.people) counts.set(p.houseId ?? '', (counts.get(p.houseId ?? '') ?? 0) + 1);
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg'); svg.setAttribute('viewBox', '-100 -100 200 200');
  const list = document.createElement('select'); list.setAttribute('aria-label', 'Доля дома среди всех людей');
  const names = document.createElementNS(ns, 'g'); names.classList.add('pie-labels');
  const measure = document.createElement('canvas').getContext('2d')!;
  measure.font = '600 9px "Segoe UI", sans-serif';
  const sectors: SVGElement[] = [], captions: (SVGTextElement | undefined)[] = [];
  const houses = [...project.houses, { id: '', name: 'Без дома', color: '#948e82' }];
  const percent = new Intl.NumberFormat('ru', { style: 'percent', maximumSignificantDigits: 4 });
  houses.sort((a,b) => (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0) || a.name.localeCompare(b.name,'ru'));
  let start = 0;
  const point = (n: number) => {
    const angle = 2 * Math.PI * n / total - Math.PI / 2;
    return [100*Math.cos(angle), 100*Math.sin(angle)].join(' ');
  };
  for (const house of houses) {
    const count = counts.get(house.id);
    if (!count) continue;
    const label = house.name + ' · ' + percent.format(count / total) + ' (' + count + ' из ' + total + ')';
    const sector = document.createElementNS(ns, count === total ? 'circle' : 'path');
    if (count === total) sector.setAttribute('r', '100');
    else sector.setAttribute('d', 'M 0 0 L ' + point(start) + ' A 100 100 0 ' + Number(count > total/2) + ' 1 ' + point(start + count) + ' Z');
    // Leave space around every label, including along the sector's radial borders.
    const sweep = 2 * Math.PI * count / total;
    const middle = 2 * Math.PI * (start + count / 2) / total - Math.PI / 2;
    const dx = Math.cos(middle), dy = Math.sin(middle);
    const halfWidth = measure.measureText(house.name).width / 2 + 3;
    const halfAngle = Math.min(Math.PI / 2, sweep / 2);
    const radii = count === total ? [0] : [59,70,47,34,80,54,64,76,86];
    const rotation=count===total?0:middle+(dx<0?Math.PI:0);
    let caption: SVGTextElement | undefined;
    for (const angle of [rotation,0]) {
      if(caption)break;
      for (const radius of radii) {
        const cx = radius * dx, cy = radius * dy;
      const fits = [-halfWidth, halfWidth].every(x => [-7, 7].every(y => {
        const px=cx+x*Math.cos(angle)-y*Math.sin(angle), py=cy+x*Math.sin(angle)+y*Math.cos(angle);
        return Math.hypot(px, py) <= 96 &&
          (count === total || Math.abs(Math.atan2(dx * py - dy * px, dx * px + dy * py)) < halfAngle);
      }));
      if (!fits) continue;
      caption = document.createElementNS(ns, 'text');
      caption.setAttribute('x', String(cx)); caption.setAttribute('y', String(cy));
      caption.setAttribute('transform','rotate('+(angle*180/Math.PI)+' '+cx+' '+cy+')');
      caption.textContent = house.name; names.append(caption);
      break;
      }
    }
    sectors.push(sector); captions.push(caption);
    start += count;
    sector.setAttribute('fill', house.color);
    const title = document.createElementNS(ns, 'title'); title.textContent = label;
    sector.append(title); svg.append(sector); list.add(new Option(label, house.id));
    const inspect=()=>{list.value=house.id;highlight();};
    sector.addEventListener('pointerenter',inspect);sector.addEventListener('click',inspect);
  }
  function highlight(index = list.selectedIndex) {
    sectors.forEach((sector, i) => {
      sector.classList.toggle('highlight', i === index);
      captions[i]?.classList.toggle('highlight', i === index);
    });
  }
  svg.onpointerleave = () => highlight(-1);
  list.onchange = () => highlight();
  svg.append(names); root.append(svg, list);
}
function statisticsPeople(): Set<string> {
  return statisticsSelection(project,$<HTMLSelectElement>('stats-species').value,$<HTMLSelectElement>('stats-race').value);
}
function renderStatistics(): void {
  if ($('stats-panel').hidden) return;
  const species=$<HTMLSelectElement>('stats-species'), race=$<HTMLSelectElement>('stats-race');
  const races=(project.races ?? []).filter(entry=>!species.value || entry.speciesId===species.value);
  taxonomyOptions('stats-species',project.species ?? [],'Все виды',species.value);
  taxonomyOptions('stats-race',races,'Все расы и породы',race.value);
  const visible=statisticsPeople();
  const s = statistics(project, $<HTMLSelectElement>('stats-age-group').value as AgeGroup, input('stats-estimates').checked, new Date(), experimentalDates(), visible);
  const houseList = project.view.houseFilter;
  const house = houseList ? (houseList.mode === 'include' ? 'Показаны' : 'Скрыты') + ': ' + (houseList.ids.map(id => project.houses.find(h => h.id === id)?.name ?? 'Без дома').join(', ') || 'пустой список') : project.houses.find(h => h.id === project.view.houseId)?.name;
  const filter = filterButtons.find(button=>button.dataset.filter===project.view.filter)?.title ?? '';
  $('stats-scope').textContent = `${filter}${house ? ' · Дом «' + house + '»' : ' · Все дома'} · ${s.total} чел. Масштаб и перемещение по дереву не влияют на выборку.`;
  const values = $('stats-values'); values.replaceChildren();
  for (const [label, value] of [['Среднее, лет', s.mean], ['Медиана, лет', s.median], ['Стандартное отклонение, лет', s.standardDeviation]] as const) {
    const cell = document.createElement('div'); cell.className = 'stat-value'; const strong = document.createElement('strong');
    strong.textContent = value === undefined ? '—' : (s.estimated ? '≈ ' : '') + value.toLocaleString('ru', { maximumFractionDigits: 1 });
    cell.append(strong, label); values.append(cell);
  }
  $('stats-coverage').textContent = `В расчёте ${s.n} из ${s.eligible}; исключено ${s.excluded}. Оценок: ${s.estimated}.${input('experimental-dates').checked ? ' Из них экспериментальных: ' + s.experimental + '.' : ''} Стандартное отклонение — корень из дисперсии (деление на N). Для оценок берётся середина диапазона; знак ≈ не означает точного возраста.`;
  const bars = (id: string, rows: { name: string; count: number; ids?: string[] }[]) => {
    const container = $(id); container.replaceChildren(); const max = Math.max(1, ...rows.map(r => r.count));
    for (const row of rows) {
      const el = document.createElement(row.ids ? 'button' : 'div'); el.className = 'bar-row'; if (row.ids) { el.onclick = () => showPeople(row.name, row.ids!); }
      const label = document.createElement('span'); label.textContent = row.name; label.title = row.name;
      const meter = document.createElement('meter'); meter.min = 0; meter.max = max; meter.value = row.count; meter.setAttribute('aria-label', row.name);
      const count = document.createElement('span'); count.textContent = String(row.count); el.append(label, meter, count); container.append(el);
    }
  };
  bars('stats-histogram', s.ageRows);
  if (!s.ageRows.length) $('stats-histogram').textContent = 'В этой выборке нет рассчитанных возрастов.';
  const groups = [['male','Мужской'],['female','Женский'],['other','Другой'],['unknown','Не указан']] as const;
  const rows = groups.map(([key,name]) => ({key,name,count:s.sexes[key],
    ids:project.people.filter(p=>visible.has(p.id) && p.sex===key).map(p=>p.id)}));
  bars('stats-sex',rows);
  const siblings = siblingStatistics(project, visible);
  bars('stats-siblings', [
    { name:'Оба родителя общие', count:siblings.same },
    { name:'Другой родитель различается', count:siblings.different },
    { name:'Другой родитель не указан у одного или обоих', count:siblings.incomplete },
  ]);
  renderHouseShares();
  $('biography-count').textContent = String(s.biographies.length);
  $('open-biographies').onclick = () => {
    const biographies = document.createElement('div');
    biographies.className = 'issue-buttons'; biographies.id = 'stats-biographies';
    showDialog('Биографии по длине').append(biographies);
    for (const { person, length } of s.biographies) {
      const row = button(personLabel(person) + ' · ' + length.toLocaleString('ru') + ' зн.', () => {
        $('stats-panel').hidden = true;
        select(person.id);
        if (selected === person.id) biography(person);
      });
      biographies.append(houseColor(row, person));
    }
    if (!s.biographies.length) biographies.textContent = 'В этой выборке пока нет биографий.';
  };
  $('open-frequency').onclick = () => {
    const body = showDialog('Частота повторений имён');
    const groups = new Map<number, number>();
    for (const name of s.names) groups.set(name.count, (groups.get(name.count) ?? 0) + 1);
    const table = document.createElement('table'); table.className = 'frequency-table';
    const head = table.createTHead().insertRow();
    for (const title of ['Человек с одним именем', 'Число разных имён']) {
      const th = document.createElement('th'); th.textContent = title; head.append(th);
    }
    const rows = table.createTBody(), max = Math.max(1,...groups.values());
    for (const [count, names] of [...groups].sort(([a],[b]) => a-b)) {
      const row = rows.insertRow(); row.insertCell().textContent = String(count);
      const cell = row.insertCell(), bar = document.createElement('meter');
      bar.min = 0; bar.max = max; bar.value = names;
      cell.append(bar, ' ' + names);
    }
    body.append(groups.size ? table : 'В выборке пока нет имён.');
  };
  bars('stats-generations', s.generations);
  $('generations-note').textContent = 'Без точного года рождения · '+s.missingGeneration+
    (project.calendar.mode==='fantasy' ? '. Годы по основной шкале.' : '');
  $('open-names').onclick=()=>{
    expandChart('Гистограмма имён',['name-columns']);
    const columns=$('name-columns'), search=document.createElement('input');
    search.type='search'; search.placeholder='Найти имя'; search.setAttribute('aria-label',search.placeholder);
    columns.before(search);search.hidden=s.names.length<12;
    const more=button('Показать ещё',()=>draw(false)); columns.after(more);
    let offset=0;
    function draw(reset=true) {
      if(reset){columns.replaceChildren();offset=0;}
      const query=normalizePersonQuery(search.value);
      let shown=0;
      while(offset<s.names.length && shown<300) {
        const row=s.names[offset++]!;
        if(!normalizePersonQuery(row.name).includes(query))continue;
        const column=button('',()=>showPeople(row.name,row.ids));
        const name=document.createElement('span'),count=document.createElement('b'),bar=document.createElement('i');
        name.textContent=row.name;count.textContent=String(row.count);
        bar.style.width=100*row.count/s.names[0]!.count+'%';
        column.append(name,count,bar);columns.append(column);shown++;
      }
      more.hidden=offset===s.names.length;
      if(!columns.childElementCount) columns.textContent=query?'Нет совпадений.':'В этой выборке пока нет имён.';
    }
    search.oninput=()=>draw();draw();
  };
  bars('stats-names', [...s.names, { name: 'Без имени', count: s.unnamed, ids: s.unnamedIds }]);
  renderCalendar();
  renderIssues();
  $('stats-completeness').textContent = `Без имени: ${s.unnamed}. Без даты рождения: ${s.blankDates}. Живут: ${s.life.alive}, умерли: ${s.life.dead}, состояние неизвестно: ${s.life.unknown}.`;
}
for (const id of ['root', 'child', 'undo', 'redo', 'fit'] as Intent[]) $(id).addEventListener('click', () => { if (commitForm()) { run(id === 'child' ? 'child-stay' : id); canvasElement.focus(); } });
$('create-primary-parent').addEventListener('click', () => {
  if (ioBusy || !selected || !commitQuick() || !commitForm()) return;
  if (project.relationships.some(r => r.childId === selected && r.role !== 'secondary')) return;
  const childId = selected;
  change(() => {
    selected = createPrimaryParent(project, childId);
    layoutNewPrimaryParent(project, childId, selected);
    if (!visiblePeople(project).has(selected)) selected = childId;
  });
  canvasElement.focus(); tree.focus(selected!);
  message('Создан основной родитель. Можно добавить ещё одного предка выше или заполнить сведения через F2.');
});
$('first-root').addEventListener('click', () => add('root'));
$('layout-mode').addEventListener('change', () => {
  const mode = $<HTMLSelectElement>('layout-mode').value as Project['view']['layoutMode'];
  if (!commitQuick() || !commitForm()) { $<HTMLSelectElement>('layout-mode').value = project.view.layoutMode; return; }
  changeLayout(view => { view.layoutMode = mode; if (mode === 'ego') view.egoId = selected; });
});
$('ego-focus').addEventListener('click', () => { if (selected && commitQuick() && commitForm()) changeLayout(view => { view.egoId = selected; }); });
$('save').addEventListener('click', () => void save()); $('save-as').addEventListener('click', () => void save(true)); $('open').addEventListener('click', () => void showOpenProjects());
$('zoom-in').addEventListener('click', () => tree.zoom(1.2)); $('zoom-out').addEventListener('click', () => tree.zoom(1 / 1.2));
for (const control of filterButtons) control.onclick = () => {
  if(control.dataset.filter==='fan') {
    if(selected && commitQuick() && commitForm()) openFan(selected);
    return;
  }
  const filter = control.dataset.filter as View['filter'];
  const focusId = filter === 'all' || filter === 'pets' ? undefined : selected;
  if (!commitQuick() || !commitForm()) return;
  if (project.view.filter === filter && project.view.focusId === focusId && !project.view.addedUnderFilter?.length) return;
  changeLayout(view => { delete view.addedUnderFilter; view.filter = filter; view.focusId = focusId; });
};
input('show-pets').onchange = () => {
  if (!commitQuick() || !commitForm()) { input('show-pets').checked=project.view.showPets !== false; return; }
  const show = input('show-pets').checked;
  changeLayout(view => { view.showPets=show; });
};
$('house-filter').addEventListener('change', () => {
  const id = $<HTMLSelectElement>('house-filter').value;
  if (!commitQuick() || !commitForm()) { refresh(false); return; }
  if ($<HTMLSelectElement>('house-filter').selectedOptions[0]?.disabled) return;
  changeLayout(view => { delete view.addedUnderFilter; delete view.houseFilter; if (id) view.houseId = id; else delete view.houseId; });
});
$('house-lists').onclick = () => {
  if (!commitQuick() || !commitForm()) return;
  const body = showDialog('Фильтр домов'), filter = project.view.houseFilter;
  const ids = new Set(filter?.ids ?? (project.view.houseId ? [project.view.houseId] : []));
  let mode = filter?.mode ?? 'include';
  const controls = document.createElement('div'), modes = document.createElement('div'), grid = document.createElement('div');
  controls.className = 'house-controls'; modes.className = 'segmented-switch house-switch'; grid.className = 'house-tiles';
  const search = document.createElement('input'); search.type = 'search'; search.placeholder = 'Найти дом'; search.setAttribute('aria-label', 'Найти дом');
  const paintMode = () => {
    modes.dataset.mode = mode;
    for (const b of Array.from(modes.children) as HTMLElement[]) b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
  };
  for (const [value, name] of [['include','Показывать'], ['exclude','Скрывать']] as const) {
    const b = button(name, () => { mode = value; paintMode(); }); b.dataset.mode = value; modes.append(b);
  }
  modes.setAttribute('role','group'); modes.setAttribute('aria-label','Действие с выбранными домами');
  paintMode(); controls.append(modes, search); body.append(controls, grid);
  const houses = [...project.houses].sort((a,b) => a.name.localeCompare(b.name, 'ru', { numeric:true }));
  for (const h of [...houses, { id:'', name:'Без дома', color:'#a69c89' }]) {
    const tile = button(h.name, () => {
      if (ids.has(h.id)) ids.delete(h.id); else ids.add(h.id);
      tile.setAttribute('aria-pressed', String(ids.has(h.id)));
    });
    tile.className = 'house-tile'; tile.style.setProperty('--house-color', h.color);
    tile.setAttribute('aria-pressed', String(ids.has(h.id))); grid.append(tile);
  }
  const empty = document.createElement('p'); empty.hidden = true; empty.textContent = 'Дома не найдены.'; body.append(empty);
  search.oninput = () => {
    const term = search.value.trim().toLocaleLowerCase('ru');
    for (const tile of Array.from(grid.children) as HTMLElement[]) tile.hidden = !tile.textContent?.toLocaleLowerCase('ru').includes(term);
    empty.hidden = !!grid.querySelector(':not([hidden])');
  };
  search.focus();
  body.append(button('Применить фильтр', () => {
    closeDialog();
    changeLayout(view => { delete view.addedUnderFilter; delete view.houseId; view.houseFilter = { mode, ids: [...ids] }; });
  }));
};
$('tree-search').onclick = () => {
  if (commitQuick() && commitForm()) showPeople('Поиск по дереву');
};
for (const key of ['yearsOnly', 'showPatronymic', 'showSuffix', 'showMarriages'] as const) input(key).addEventListener('change', () => changeAppearance(() => { project.view.settings[key] = input(key).checked; }, false));
$('suffix-scope').onchange = () => changeAppearance(() => { project.view.settings.suffixScope = $<HTMLSelectElement>('suffix-scope').value as 'house' | 'project' | 'visible'; });
$('suffixAfterFamily').onchange = () => changeAppearance(() => { project.view.settings.suffixAfterFamily = input('suffixAfterFamily').checked; });
$('show-added').onchange = () => changeAppearance(() => { project.view.settings.showAdded = input('show-added').checked; autoLayout(project); });
form.addEventListener('submit', e => e.preventDefault());
form.addEventListener('input', e => {
  if (!(e.target as HTMLElement).id.startsWith('house-')) markDraftDirty();
});
form.addEventListener('change', e => { const id = (e.target as HTMLElement).id; if (id === 'birth-era' || id === 'death-era') pendingDateEra = $<HTMLSelectElement>(id).value; if (!id.startsWith('parent-') && !id.startsWith('house-') && !['mother', 'parent-search', 'parent-house', 'parent-sex'].includes(id)) commitForm(); });
const resetHouse=houseCombo(()=>project.houses,id=>{
  const field=$<HTMLSelectElement>('house'),old=field.value;field.value=id;
  if(commitForm())return true;field.value=old;return false;
},()=>{
  const name = input('house-name').value.trim(); if (!name || !selected || !commitForm()) return;
  if (!/^#[0-9a-f]{6}$/i.test(input('house-color').value)) { message('Цвет: # и шесть шестнадцатеричных цифр.', true); return; }
  change(() => { const id = crypto.randomUUID(); project.houses.push({ id, name, color: input('house-color').value }); current()!.houseId = id; anchoredLayout(); }); resetHouse(current()?.houseId??'');
});
$('quick-cancel').addEventListener('click', cancelQuick);
$('quick-apply').addEventListener('click', () => { if (commitQuick()) canvasElement.focus(); });
for (const id of ['quick-name', 'quick-dates']) input(id).addEventListener('input', markDraftDirty);
$('quick-editor').addEventListener('keydown', e => {
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancelQuick(); }
  if (e.key === 'Enter') {
    e.preventDefault(); e.stopPropagation();
    if (e.target === input('quick-name')) input('quick-dates').focus();
    else if (commitQuick()) { if (e.shiftKey) $<HTMLSelectElement>('sex').focus(); else canvasElement.focus(); }
  }
});
$('show-stats').addEventListener('click', () => { if (!commitQuick() || !commitForm()) return; $('stats-panel').hidden = false; renderStatistics(); });
for (const id of ['stats-age-details', 'stats-names-details']) $(id).querySelector('summary')!.addEventListener('keydown', e => e.stopPropagation());
const keyboardHelpButton = $('keyboard-help-button'), keyboardHelp = $('keyboard-help');
let helpHideTimer: ReturnType<typeof setTimeout> | undefined;
function showKeyboardHelp(): void {
  if (helpHideTimer) clearTimeout(helpHideTimer);
  if (!keyboardHelp.matches(':popover-open')) keyboardHelp.showPopover();
  const rect = keyboardHelpButton.getBoundingClientRect(), width = keyboardHelp.offsetWidth, height = keyboardHelp.offsetHeight;
  keyboardHelp.style.left = Math.max(16, Math.min(rect.left, window.innerWidth - width - 16)) + 'px';
  keyboardHelp.style.top = Math.max(16, rect.bottom + height + 12 <= window.innerHeight ? rect.bottom + 8 : rect.top - height - 8) + 'px';
}
function hideKeyboardHelpLater(): void {
  if (helpHideTimer) clearTimeout(helpHideTimer);
  helpHideTimer = setTimeout(() => {
    if (!keyboardHelp.matches(':hover') && !keyboardHelpButton.matches(':hover') && document.activeElement !== keyboardHelpButton) keyboardHelp.hidePopover();
  }, 100);
}
keyboardHelpButton.onpointerenter = keyboardHelpButton.onfocus = keyboardHelpButton.onclick = showKeyboardHelp;
keyboardHelpButton.onpointerleave = keyboardHelpButton.onblur = keyboardHelp.onpointerleave = hideKeyboardHelpLater;
keyboardHelp.onpointerenter = () => { if (helpHideTimer) clearTimeout(helpHideTimer); };
keyboardHelpButton.onkeydown = e => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); keyboardHelp.hidePopover(); } };
window.addEventListener('resize', () => { if (keyboardHelp.matches(':popover-open')) showKeyboardHelp(); });
$('close-stats').addEventListener('click', () => { $('stats-panel').hidden = true; canvasElement.focus(); });
for (const id of ['stats-age-group','stats-estimates','stats-species','stats-race']) $(id).addEventListener('change', renderStatistics);
window.addEventListener('keydown', e => {
  if (document.querySelector('dialog[open]')) { if (!viewing && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); void save(); } return; }
  const editing = ['INPUT', 'TEXTAREA', 'SELECT'].includes((e.target as HTMLElement).tagName);
  if (e.key === 'Escape' && editing) { renderInspector(); canvasElement.focus(); message('Возврат к дереву'); return; }
  const intent = keyIntent(e, editing);
  if (viewing && intent && !['parent','deeper','previous','next','blank','fit','open'].includes(intent)) {
    if (intent === 'save' || intent === 'edit') e.preventDefault();
    return;
  }
  if (intent) { e.preventDefault(); run(intent); }
});
window.desktop.onSaveBeforeClose(() => void save(false, true));
window.desktop.onRecoveryError(text => message(text, true));
window.desktop.onRestorePortraits?.(frames => {
  if (ioBusy || !commitQuick() || !commitForm()) return;
  const matching = project.people.flatMap(({id,portraitId}) => {
    const saved = frames[id];
    return saved && saved.photo === portraitId ? [[id,saved.frame] as const] : [];
  });
  if (!matching.length) return;
  change(() => { project.view.portraits = { ...project.view.portraits,...Object.fromEntries(matching) }; });
  message('Кадрирование восстановлено. Отправьте его на подтверждение.');
});
// Refresh computed ages even if a project stays open overnight.
setInterval(() => { tree.invalidate(); renderStatistics(); }, 60_000);
refresh(); canvasElement.focus();
void window.desktop.initial().then(result => {
  if (!result) return;
  project = result.project;
  const visible = visiblePeople(project);
  selected = result.focusPerson && visible.has(result.focusPerson) ? result.focusPerson : visible.values().next().value;
  knownMedia = new Map(project.media.map(m => [m.id, m.dataUrl]));
  checkpointDataRevision=dataRevision;
  if ([...visible].some(id => !project.view.nodes[id])) autoLayout(project);
  dirty = result.migrated; revision++; window.desktop.dirty(dirty);
  $('project-name').textContent = result.name;
  $('save-state').textContent = dirty ? 'Дерево восстановлено — сохраните проект' : 'Проект открыт';
  message(window.desktop.mobileTree ? '' : 'Дерево восстановлено. Неприменённые черновики и история отмены после сбоя недоступны.');
  refresh();
  if (result.focusPerson && selected) tree.focus(selected, 1);
  canvasElement.focus();
}).catch(e => message((e as Error).message, true));

function anchoredLayout(): void {
  const position = selected ? tree.position(selected) : undefined;
  const before = position && { ...position };
  autoLayout(project);
  const after = selected ? tree.position(selected) : undefined;
  if (before && after) {
    project.view.camera.x += (before.x - after.x) * project.view.camera.zoom;
    project.view.camera.y += (before.y - after.y) * project.view.camera.zoom;
  }
}

input('is-pet').onchange = () => {
  const checked=input('is-pet').checked;
  if (!commitQuick() || !commitForm()) { input('is-pet').checked=!!current()?.pet; return; }
  const person = current();
  if (!person) return;
  if (checked) change(() => { person.pet ??= { previousOwnerIds: [] }; anchoredLayout(); });
  else if ((!person.pet?.activeOwnerId && !person.pet?.previousOwnerIds.length) || confirm('Снять отметку «Питомец» и удалить связи с хозяевами?')) {
    change(() => { delete person.pet; anchoredLayout(); });
  } else renderSpecies(person);
};
for (const [id,key] of [['person-species','speciesId'],['person-race','raceId']] as const) $(id).onchange = () => {
  const value = $<HTMLSelectElement>(id).value;
  if (!commitQuick() || !commitForm()) { const person=current(); if (person) renderSpecies(person); return; }
  const person = current();
  if (!person) return;
  change(() => {
    if (key==='speciesId' && person.speciesId!==value) delete person.raceId;
    if (value) person[key]=value; else delete person[key];
  });
};
for (const key of ['species','race'] as const) {
  const field = input(`new-${key}`);
  const addEntry = () => {
    const name=field.value.trim();
    if (!name || !commitQuick() || !commitForm()) return;
    const person=current();
    if (!person) return;
    const speciesId=person.speciesId;
    if (key==='race' && !speciesId) return;
    change(() => {
      if (key==='species') {
        const entries=project.species ??= [];
        const existing=entries.find(entry=>entry.name.localeCompare(name,'ru',{sensitivity:'accent'})===0);
        const entry=existing ?? {id:crypto.randomUUID(),name};
        if (!existing) entries.push(entry);
        if (person.speciesId!==entry.id) delete person.raceId;
        person.speciesId=entry.id;
      } else if (speciesId) {
        const entries=project.races ??= [];
        const existing=entries.find(entry=>entry.speciesId===speciesId && entry.name.localeCompare(name,'ru',{sensitivity:'accent'})===0);
        const entry=existing ?? {id:crypto.randomUUID(),name,speciesId};
        if (!existing) entries.push(entry);
        person.raceId=entry.id;
      }
      field.value='';
    });
  };
  $(`add-${key}`).onclick=addEntry;
  field.onkeydown=event=>{ if (event.key==='Enter') { event.preventDefault(); event.stopPropagation(); addEntry(); } };
}
$('create-pet').onclick = () => {
  const owner=current();
  if (!owner || !commitQuick() || !commitForm()) return;
  change(() => {
    const id=addPerson(project), pet=project.people.at(-1)!;
    pet.pet={ activeOwnerId:owner.id, previousOwnerIds:[] };
    if (owner.houseId) pet.houseId=owner.houseId;
    project.view.showPets=true;
    anchoredLayout();
    if (visiblePeople(project).has(id)) selected=id;
  });
  tree.focus(selected!);
};
$('edit-pet-owners').onclick = () => {
  if (!commitQuick() || !commitForm()) return;
  const person=current();
  if (!person?.pet) return;
  const body=showDialog('Хозяева питомца');
  const draft=structuredClone(person.pet);
  const active=personPicker('Активный хозяин',draft.activeOwnerId,person.id);
  const former=personPicker('Добавить прошлого владельца','',person.id);
  const history=document.createElement('div'); history.className='issue-buttons';
  const renderHistory = () => {
    history.replaceChildren();
    for (const id of draft.previousOwnerIds) {
      const owner=project.people.find(candidate=>candidate.id===id);
      if (!owner) continue;
      const name=personLabel(owner), remove=button('Убрать',()=>{
        draft.previousOwnerIds=draft.previousOwnerIds.filter(value=>value!==id); renderHistory();
      });
      const row=document.createElement('div'); row.className='owner-history-row';
      row.append(document.createTextNode(name),remove); remove.setAttribute('aria-label','Убрать прошлого владельца: '+name);
      history.append(row);
    }
    if (!history.childElementCount) history.textContent='Прошлые владельцы не указаны.';
  };
  active.select.onchange=()=>{ setActiveOwner(draft,active.select.value || undefined); renderHistory(); };
  const addFormer=button('Добавить в список',()=>{
    const id=former.select.value;
    if (!id || id===draft.activeOwnerId || draft.previousOwnerIds.includes(id)) return;
    draft.previousOwnerIds.push(id); former.select.value=''; renderHistory();
  });
  const title=document.createElement('h3'); title.textContent='Прошлые владельцы';
  body.append(active.root,title,history,former.root,addFormer,button('Сохранить',()=>{
    if (JSON.stringify(person.pet)!==JSON.stringify(draft)) change(()=>{ person.pet=draft; anchoredLayout(); });
    dialog.close();
  }));
  dialogHasDraft=()=>JSON.stringify(person.pet)!==JSON.stringify(draft);
  renderHistory();
};
function personLabel(p: Person, numbered = true, position?: number): string {
  const settings = project.view.settings;
  const name = displayName(p, numbered ? settings : { ...settings, showSuffix: false }, numbered ? getSuffixes().get(p.id) : '')
    || `Карточка ${(position ?? project.people.indexOf(p)) + 1} (без имени)`;
  return [name, formatDate(p.birth, project.view.settings.yearsOnly, project.calendar), houseById.get(p.houseId ?? '')?.name].filter(Boolean).join(' · ');
}
const normalizePersonQuery = (value: string) => value.normalize('NFKC').toLocaleLowerCase('ru').trim().replaceAll('ё', 'е').replace(/\s+/g, ' ');
function matchesPerson(p: Person, query: string): boolean {
  return !query || normalizePersonQuery(personLabel(p, false)).includes(query)
    || normalizePersonQuery(personLabel(p)).includes(query);
}
function houseColor<T extends HTMLElement>(el: T, p: Person): T {
  const color = houseById.get(p.houseId ?? '')?.color;
  if (color) {
    el.style.borderColor = color;
    el.style.backgroundColor = 'color-mix(in srgb, ' + color + ' 32%, #202020)';
    el.style.color = '#fff';
  }
  return el;
}
function iconButton(symbol: string, label: string, action: () => void) {
  const b = button(symbol, action); b.title = label; b.setAttribute('aria-label', label); return b;
}
function renderParentSearch(offset = 0): void {
  const p = current(); if (!p) return;
  const houses = $<HTMLSelectElement>('parent-house');
  if (houses.options.length<2) {
    const options=document.createDocumentFragment(), collator=new Intl.Collator('ru');
    for (const h of [...project.houses].sort((a,b)=>collator.compare(a.name,b.name))) options.append(new Option(h.name,h.id));
    houses.replaceChildren(new Option('Все дома',''),new Option('Без дома',''),options);
  }
  const query = normalizePersonQuery(input('parent-search').value), sex = $<HTMLSelectElement>('parent-sex').value;
  input('parent-from').disabled = input('parent-to').disabled = input('parent-unknown').checked;
  const from=input('parent-from').value ? input('parent-from').valueAsNumber : -Infinity;
  const to=input('parent-to').value ? input('parent-to').valueAsNumber : Infinity;
  const unknown=input('parent-unknown').checked, house=houses.value, anyHouse=houses.selectedIndex===0;
  const candidates=possibleSecondaryParents(project,p.id).filter(x=>(anyHouse || (x.houseId ?? '')===house)
    && birthMatches(x.birth,from,to,unknown) && (!sex || x.sex===sex) && matchesPerson(x,query));
  const batch = document.createDocumentFragment(), page=candidates.slice(offset,offset+300);
  const select = $<HTMLSelectElement>('mother'); select.replaceChildren(new Option('Не назначен', ''));
  const assigned = secondaryParent(project, p.id);
  for (const candidate of page) batch.append(houseColor(new Option(personLabel(candidate),candidate.id),candidate));
  if (assigned && !page.some(x=>x.id===assigned)) {
    const found=project.people.find(x=>x.id===assigned);
    if (found) batch.prepend(houseColor(new Option('Назначен: '+personLabel(found),assigned),found));
  }
  select.append(batch); select.value = assigned ?? '';
  const result=$('parent-results'); result.textContent=`Найдено: ${candidates.length}.`;
  if (offset>0) result.append(button('Предыдущие',()=>renderParentSearch(offset-300)));
  if (offset+300<candidates.length) result.append(button('Следующие',()=>renderParentSearch(offset+300)));
}
function renderAdditionalNames(p: Person): void {
  const container = $('additional-names'); container.replaceChildren();
  for (const value of [...(p.names.middle ? [p.names.middle] : []), ...(p.additionalNames ?? [])]) appendName(value);
}
function appendName(value = ''): void {
  const row = document.createElement('div'); row.className = 'extra-name';
  const field = document.createElement('input'); field.value = value; field.setAttribute('aria-label', 'Дополнительное имя');
  const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = '−'; remove.setAttribute('aria-label', 'Убрать дополнительное имя');
  remove.onclick = () => { row.remove(); commitForm(); }; row.append(field, remove); $('additional-names').append(row); if (!value) field.focus();
}
$('add-name').onclick = () => appendName();
$('ui-font').onchange = () => {
  const font = $<HTMLSelectElement>('ui-font').value as Project['view']['uiFont'];
  changeAppearance(() => { project.view.uiFont = font; });

};
document.fonts.addEventListener('loadingdone', () => tree.request());
function setSwitch(name: string, value: string): void {
  document.querySelector<HTMLInputElement>('input[name="'+name+'"][value="'+value+'"]')!.checked = true;
}
for (const field of Array.from(document.querySelectorAll<HTMLInputElement>('input[name="portrait-shape"]'))) field.onchange = () => {
  if (!commitQuick() || !commitForm()) { setSwitch('portrait-shape',project.view.portraitShape ?? 'rounded'); return; }
  changeAppearance(() => { project.view.portraitShape = field.value as PortraitFrame['shape']; });
};
function refreshExperiment(): void {
  $('estimate-spread-label').hidden = !input('experimental-dates').checked;
  const person = current();
  if (person) {
    renderEstimateNote(person);
    renderRelativeCard($<HTMLButtonElement>('change-primary'),parent(project,person.id));
    renderRelativeCard($<HTMLButtonElement>('change-secondary'),secondaryParent(project,person.id));
  }
  tree.invalidate(); renderStatistics();
}
input('experimental-dates').onchange = refreshExperiment;
input('estimate-spread').onchange = () => {
  const value = input('estimate-spread').valueAsNumber;
  input('estimate-spread').value = String(Number.isFinite(value) ? Math.max(1, Math.min(50, Math.round(value))) : 10);
  refreshExperiment();
};
$('tree-font').onchange = () => changeAppearance(() => { project.view.treeFont = input('tree-font').checked; });
for (const [id, key] of [['selection-sparks','selectionSparks'], ['jump-relatives','jumpRelatives']] as const) {
  input(id).onchange = () => {
    if (!commitQuick() || !commitForm()) { refresh(false); return; }
    changeView(() => { project.view[key] = input(id).checked; });
  };
}
function motionSetting(view: View, key: typeof motionFields[number][1]): boolean {
  return view[key] ?? (key !== 'animateLightning' && !!view.treeAnimations);
}
for (const [id,key] of motionFields) input(id).onchange = () => {
  const enabled=input(id).checked;
  if (commitQuick() && commitForm()) {
    changeView(() => { project.view[key]=enabled; });
    if (key==='animateGrowth' && enabled) tree.replayGrowth();
  } else input(id).checked=motionSetting(project.view,key);
};
input('age-below-dates').onchange = () => changeAppearance(() => { project.view.ageBelowDates=input('age-below-dates').checked; });
for (const field of Array.from(document.querySelectorAll<HTMLInputElement>('input[name="interface-layout"]'))) field.onchange = () => {
  if (!commitQuick() || !commitForm()) { setSwitch('interface-layout',project.view.interfaceLayout ?? 'vertical'); return; }
  changeAppearance(() => { project.view.interfaceLayout = field.value as Project['view']['interfaceLayout']; });
  document.querySelector('.inspector')!.scrollTop = 0;
  requestAnimationFrame(() => { if (selected) tree.focus(selected); });
};
const dialog = $<HTMLDialogElement>('editor-dialog');
let dialogHasDraft: (() => boolean) | undefined;
let viewerBack: (() => void) | undefined;
let dialogCleanup: (() => void) | undefined;
function finishDialogContent(): void { dialog.querySelectorAll('video').forEach(v=>v.pause()); galleryPreviews.pause(); const cleanup = dialogCleanup; dialogCleanup = undefined; cleanup?.(); }
function closeDialog(): void {
  if (dialogCleanup && !commitForm()) return;
  if (dialogHasDraft?.() && !confirm('Закрыть окно без применения изменений?')) return;
  finishDialogContent(); dialog.close(); dialogHasDraft = undefined; canvasElement.focus();
}
function showDialog(title: string): HTMLElement { viewerBack = undefined; finishDialogContent(); dialogHasDraft = undefined; $('dialog-heading').textContent = title; $('dialog-body').replaceChildren(); if (!dialog.open) dialog.showModal(); return $('dialog-body'); }
const dismissDialog = () => (viewerBack ?? closeDialog)();
$('dialog-close').onclick = dismissDialog;
dialog.addEventListener('input', () => { if (dialogHasDraft?.()) markDraftDirty(); });
dialog.addEventListener('change', () => { if (dialogHasDraft?.()) markDraftDirty(); });
dialog.addEventListener('cancel', e => { e.preventDefault(); dismissDialog(); });
function applyFieldVisibility(): void {
  const hidden = new Set(project.view.hiddenFields ?? []);
  form.querySelectorAll<HTMLElement>('[data-person-field]').forEach(el => el.classList.toggle('field-hidden', hidden.has(el.dataset.personField!)));
}
document.querySelectorAll<HTMLButtonElement>('.field-settings').forEach(gear => gear.onclick = e => {
  e.preventDefault(); e.stopPropagation();
  if (!current() || !commitQuick() || !commitForm()) return;
  const body = showDialog('Все параметры · видимость полей'), anchor = document.createComment('person-form');
  form.before(anchor);
  const details = Array.from(form.querySelectorAll('details')).map(el => ({ el, open: el.open }));
  const note = document.createElement('p'); note.textContent = 'Отметьте поля, которые нужны в основной панели. Здесь доступны и скрытые поля. Настройка общая для этого проекта; значения сохраняются при выходе из поля.';
  const visibility = document.createElement('div'); visibility.className = 'field-visibility';
  for (const [key, title] of Object.entries(PERSON_FIELDS)) {
    const label = document.createElement('label'), check = document.createElement('input'); label.className = 'check'; check.type = 'checkbox'; check.checked = !project.view.hiddenFields?.includes(key); check.dataset.fieldVisibility = key;
    check.onchange = () => change(() => { const fields = new Set(project.view.hiddenFields ?? []); if (check.checked) fields.delete(key); else fields.add(key); project.view.hiddenFields = [...fields]; }, false);
    label.append(check, title); visibility.append(label);
  }
  form.classList.add('all-person-fields'); details.forEach(({ el }) => { el.open = true; });
  body.append(note, visibility, form);
  dialogCleanup = () => { anchor.replaceWith(form); form.classList.remove('all-person-fields'); details.forEach(({ el, open }) => { el.open = open; }); applyFieldVisibility(); };
});
function button(text: string, action: () => void): HTMLButtonElement { const b = document.createElement('button'); b.type = 'button'; b.textContent = text; b.onclick = action; return b; }
$('calendar-settings').onclick = () => {
  if (!commitQuick() || !commitForm()) return;
  const body = showDialog('Календари и эры'), draft = structuredClone(project.calendar);
  const original = JSON.stringify(draft), controls = document.createElement('div'), calendars = document.createElement('div');
  controls.className = 'calendar-project-controls'; calendars.id = 'calendars-list';
  const label = (text: string, control: HTMLElement) => { const root = document.createElement('label'); root.textContent = text; root.append(control); return root; };
  const field = (text: string, value: string, update: (value: string) => void, type = 'text') => {
    const input = document.createElement('input'); input.type = type; input.value = value; input.setAttribute('aria-label', text); input.oninput = () => update(input.value); return label(text, input);
  };
  const fantasy = document.createElement('input'); fantasy.type = 'checkbox'; fantasy.id = 'fantasy-enabled'; fantasy.checked = draft.mode === 'fantasy'; fantasy.onchange = () => { draft.mode = fantasy.checked ? 'fantasy' : 'historical'; };
  const modeLabel = label('Режим фэнтези: возраст = год конца − год рождения', fantasy); modeLabel.className = 'check';
  const abbreviations = document.createElement('input'); abbreviations.type = 'checkbox'; abbreviations.id = 'fantasy-show-abbreviations'; abbreviations.checked = draft.showAbbreviations; abbreviations.onchange = () => { draft.showAbbreviations = abbreviations.checked; };
  const abbreviationLabel = label('Показывать сокращения / названия эр', abbreviations); abbreviationLabel.className = 'check';
  const currentYear = field('Текущий год по основной шкале', String(draft.currentYear), value => { draft.currentYear = value.trim() ? Number(value) : NaN; }, 'number'); currentYear.querySelector('input')!.id = 'fantasy-current-year';
  const display = document.createElement('select'); display.id = 'fantasy-active-calendar'; display.onchange = () => { draft.activeCalendarId = display.value; };
  const refreshDisplay = () => { display.replaceChildren(); for (const c of draft.calendars) display.add(new Option(c.name, c.id)); display.value = draft.activeCalendarId; };
  const historical = document.createElement('select');
  for (const [id, name] of Object.entries(historicalNames)) historical.add(new Option(name, id));
  historical.value = draft.historicalDisplay ?? 'gregorian';
  historical.onchange = () => { draft.historicalDisplay = historical.value as keyof typeof historicalNames; };
  const historicalLabel = label('Календарь отображения (ввод по григорианскому)', historical);
  historicalLabel.hidden = fantasy.checked;
  fantasy.addEventListener('change', () => { historicalLabel.hidden = fantasy.checked; });
  controls.append(modeLabel, historicalLabel, currentYear, label('Календарь отображения и ввода', display), abbreviationLabel);
  const explanation = document.createElement('p'); explanation.className = 'calendar-explanation'; explanation.textContent = 'Основная шкала связывает все календари. «Начало» — год основной шкалы, соответствующий году 1 этой эры. Например, начало 1622 даёт 371 год при основном 1992. Конец указывается по основной шкале и может оставаться пустым; следующая эра завершает предыдущую. Переключение календаря и изменение его границ не меняют сохранённые годы людей. В режиме фэнтези карточки показывают годы, возраст живых считается на текущий год проекта; дни и месяцы в данных сохраняются.';
  function renderCalendars(): void {
    refreshDisplay(); calendars.replaceChildren();
    for (const c of draft.calendars) {
      const section = document.createElement('section'); section.className = 'year-calendar'; section.dataset.calendarId = c.id;
      const heading = document.createElement('h3'); heading.textContent = c.id === 'main' ? 'Основной календарь' : 'Дополнительный календарь'; section.append(heading);
      const name = field('Название календаря', c.name, value => { c.name = value; refreshDisplay(); }); name.querySelector('input')!.dataset.calendarField = 'name'; section.append(name);
      const table = document.createElement('div'); table.className = 'calendar-eras';
      for (const [index, era] of c.eras.entries()) {
        const row = document.createElement('div'); row.className = 'calendar-era'; row.dataset.eraId = era.id;
        const eraName = field('Название эры', era.name, value => { era.name = value; }); eraName.querySelector('input')!.dataset.eraField = 'name';
        const abbreviation = field('Сокращение', era.abbreviation, value => { era.abbreviation = value; }); abbreviation.querySelector('input')!.dataset.eraField = 'abbreviation';
        const start = field('Начало по основной шкале', String(era.startYear), value => { era.startYear = value.trim() ? Number(value) : NaN; }, 'number'); start.querySelector('input')!.dataset.eraField = 'start';
        if (c.id === 'main' && index === 0) start.querySelector('input')!.disabled = true;
        const end = field('Конец по основной шкале (необязательно)', era.endYear === undefined ? '' : String(era.endYear), value => { if (value.trim()) era.endYear = Number(value); else delete era.endYear; }, 'number'); end.querySelector('input')!.dataset.eraField = 'end';
        const use = button(c.defaultEraId === era.id ? 'Эра по умолчанию' : 'Использовать по умолчанию', () => { c.defaultEraId = era.id; renderCalendars(); });
        row.append(eraName, abbreviation, start, end, use);
        if (!(c.id === 'main' && index === 0)) row.append(button('Удалить эру', () => { c.eras = c.eras.filter(e => e.id !== era.id); if (c.defaultEraId === era.id) c.defaultEraId = c.eras[0]?.id ?? ''; renderCalendars(); }));
        table.append(row);
      }
      const addEra = button('＋ Эра', () => {
        const previous = c.eras.slice().sort((a, b) => a.startYear - b.startYear).at(-1), startYear = previous ? (previous.endYear ?? Math.max(previous.startYear, draft.currentYear)) + 1 : 1;
        c.eras.push({ id: crypto.randomUUID(), name: `${c.eras.length + 1} эра`, abbreviation: '', startYear }); renderCalendars();
      }); addEra.dataset.calendarAction = 'add-era'; section.append(table, addEra);
      if (c.id !== 'main') section.append(button('Удалить календарь', () => { draft.calendars = draft.calendars.filter(x => x.id !== c.id); if (draft.activeCalendarId === c.id) draft.activeCalendarId = 'main'; renderCalendars(); }));
      calendars.append(section);
    }
  }
  const addCalendar = button('＋ Календарь', () => {
    const id = crypto.randomUUID(), eraId = crypto.randomUUID(); draft.calendars.push({ id, name: 'Новый календарь', defaultEraId: eraId, eras: [{ id: eraId, name: '1 эра', abbreviation: '', startYear: 1 }] }); renderCalendars();
  }); addCalendar.id = 'calendar-add';
  const error = document.createElement('p'); error.className = 'error'; error.setAttribute('role', 'alert');
  const apply = button('Применить календари', () => {
    try {
      validateCalendars(draft);
      const dates = [...project.people.flatMap(p => [p.birth, p.death]), ...project.marriages.flatMap(m => [m.start, m.end]), ...project.people.flatMap(p=>p.events?.map(e=>e.date) ?? []), ...project.media.map(m=>m.archive?.date)].filter(Boolean) as NonNullable<Person['birth']>[];
      if (!dates.every(date => dateCalendarValid(date, draft))) throw new Error('Нельзя удалить календарь или эру, на которые ссылаются даты в проекте. Сначала измените эти даты.');
      change(() => { project.calendar = structuredClone(draft); }); dialogHasDraft = undefined; closeDialog();
      message(draft.mode === 'fantasy' ? 'Режим фэнтези включён. Возраст вычисляется по разности годов.' : 'Календари сохранены. Возраст в обычном режиме учитывает день рождения.');
    } catch (e) { error.textContent = (e as Error).message; }
  }); apply.id = 'calendar-apply'; apply.className = 'primary';
  body.append(controls, explanation, calendars, addCalendar, error, apply); renderCalendars(); dialogHasDraft = () => JSON.stringify(draft) !== original;
};
$('edit-biography').onclick = () => {
  if (commitQuick() && commitForm() && current()) biography(current()!);
};
$('birth-map').onclick = () => { if (commitQuick() && commitForm()) openBirthMap(); };
function openBirthMap(person?: Person, back?: () => void): void {
  const body = showDialog(person ? 'Карта · ' + personLabel(person) : 'Карта людей');
  if (back) body.append(button('← Назад', back));
  dialogCleanup = renderBirthMap(body, project, person, personLabel, (p, mode, point) => change(() => {
    const record = project.people.find(entry => entry.id === p.id);
    if (!record) return;
    if (point) record[mode] = p[mode] = point; else { delete record[mode]; delete p[mode]; }
  }), p => biography(p), (p, query) => matchesPerson(p, normalizePersonQuery(query)), p => rememberPerson(p.id));
}
function biographyTabForm(p: Person, back: () => void, tab?: BiographyTab): void {
  const body = showDialog(tab ? 'Настройки вкладки биографии' : 'Новая вкладка биографии');
  viewerBack = back;
  const form = document.createElement('form'); form.className = 'biography-tab-form';
  const title = document.createElement('input'); title.maxLength=120; title.value=tab?.title ?? '';
  const titleLabel = document.createElement('label'); titleLabel.append('Название вкладки', title);
  const source = document.createElement('input'); source.maxLength=240; source.value=tab?.source ?? '';
  const sourceLabel = document.createElement('label'); sourceLabel.append('Источник', source);
  source.placeholder='Например, архивный документ';
  const author = personPicker('Автор', tab?.authorId);
  const save = document.createElement('button'); save.type='submit'; save.className='primary';
  save.textContent=tab ? 'Сохранить вкладку' : 'Создать вкладку';
  const actions=document.createElement('div'); actions.className='biography-actions';
  actions.append(save,button('Отмена',back));
  if (tab) actions.append(button('Удалить вкладку', () => {
    if (!confirm(`Удалить вкладку «${tab.title}» вместе с её текстом?`)) return;
    change(() => { p.biographyTabs=p.biographyTabs!.filter(entry=>entry.id!==tab.id); });
    biography(p);
  }));
  form.append(titleLabel,sourceLabel,author.root,actions); body.append(form);
  form.onsubmit = event => {
    event.preventDefault();
    const writer=project.people.find(person=>person.id===author.select.value);
    const reference=source.value.trim();
    const name=title.value.trim() || (writer ? personLabel(writer) : reference).slice(0,120).trim();
    if (!name) { title.setCustomValidity('Введите название, выберите автора или укажите источник.'); title.reportValidity(); return; }
    const entry: BiographyTab = tab ?? { id:crypto.randomUUID(),title:name,text:'' };
    change(() => {
      entry.title=name;
      if (reference) entry.source=reference; else delete entry.source;
      if (writer) entry.authorId=writer.id; else delete entry.authorId;
      if (!tab) (p.biographyTabs ??= []).push(entry);
    });
    biography(p,true,entry.id);
  };
  form.addEventListener('input', () => title.setCustomValidity(''));
  form.addEventListener('change', () => title.setCustomValidity(''));
  title.focus();
}
function biography(p: Person, editing = false, tabId?: string, focusTab = false): void {
  rememberPerson(p.id);
  const tabs = p.biographyTabs ?? [];
  const active = tabs.find(tab=>tab.id===tabId);
  const textValue = () => active?.text ?? p.biography;
  const history = () => active ? active.history : p.biographyHistory;
  const updateText = (value: string) => {
    if (active) active.text=value;
    else {
      p.biography=value;
      if (p.id===selected) $<HTMLTextAreaElement>('biography').value=value;
    }
  };
  const guess=experimentalDates()?.get(p.id);
  const birth=guess?.birth?formatEstimatedDate(guess.birth,project.calendar):formatDate(p.birth,!p.death,project.calendar);
  const death=guess?.death?formatEstimatedDate(guess.death,project.calendar):formatDate(p.death,false,project.calendar);
  const years = age(withEstimatedDates(p,guess), new Date(), project.calendar);
  const heading = ['Биография', displayName(p, project.view.settings, getSuffixes().get(p.id)),
    [[birth, death].filter(Boolean).join(' – '), years && '(' + years + ')'].filter(Boolean).join(' ')].filter(Boolean).join(' · ');
  const body = showDialog(heading), back = () => biography(p,false,active?.id);
  const rollback = iconButton('↶', 'Вернуть предыдущую версию биографии', () => {
    const revisions=history(); if (!revisions?.length) return;
    change(() => updateText(revisions.pop()!)); biography(p,editing,active?.id);
  });
  rollback.disabled = !history()?.length;
  if (!viewing) {
    const actions = document.createElement('div'); actions.className='biography-actions';
    actions.append(editing ? button('Готово', back) : iconButton('✎', 'Редактировать биографию', () => biography(p,true,active?.id)),
      iconButton('🗺', 'Места человека на карте', () => openBirthMap(p, back)),rollback);
    if (editing && active) actions.append(button('Настройки вкладки',()=>biographyTabForm(p,()=>biography(p,true,active.id),active)));
    body.append(actions);
  }
  const tabRow=document.createElement('div'); tabRow.className='biography-tab-row';
  const tabList=document.createElement('div'); tabList.className='biography-tabs';
  tabList.setAttribute('role','tablist'); tabList.setAttribute('aria-label','Разделы биографии');
  const panel=document.createElement('div'); panel.id='biography-tab-panel'; panel.setAttribute('role','tabpanel');
  const items = [undefined,...tabs];
  items.forEach((tab,index)=>{
    const control=button(tab?.title ?? 'Основная',()=>biography(p,editing,tab?.id,true));
    const selectedTab=tab===active;
    control.id=`biography-tab-${index}`; control.tabIndex=selectedTab ? 0 : -1;
    control.setAttribute('role','tab'); control.setAttribute('aria-selected',String(selectedTab)); control.setAttribute('aria-controls',panel.id);
    if (selectedTab) panel.setAttribute('aria-labelledby',control.id);
    const author=tab?.authorId ? project.people.find(person=>person.id===tab.authorId) : undefined;
    if (author) {
      const { stroke }=cardStyle(author,project);
      control.style.setProperty('--tab-color',stroke);
      control.title='Автор · '+personLabel(author);
    }
    control.onkeydown=event=>{
      const next = event.key==='ArrowRight' ? (index+1)%items.length : event.key==='ArrowLeft' ? (index+items.length-1)%items.length
        : event.key==='Home' ? 0 : event.key==='End' ? items.length-1 : undefined;
      if (next===undefined) return;
      event.preventDefault(); biography(p,editing,items[next]?.id,true);
    };
    tabList.append(control);
  });
  tabRow.append(tabList);
  if (!viewing) tabRow.append(button('＋ Вкладка',()=>biographyTabForm(p,back)));
  body.append(tabRow,panel);
  if (active?.source) {
    const source=document.createElement('small'); source.className='biography-source';
    source.textContent='Источник · '+active.source; panel.append(source);
  }
  const restoreFocus = () => tabList.querySelector<HTMLButtonElement>('[aria-selected=true]')?.focus();
  if (editing) {
    const text = document.createElement('textarea'); text.id = 'biography-sheet'; text.value = textValue();
    text.setAttribute('aria-label', 'Биография');
    let lastInput = 0;
    const record = () => {
      if (text.value === textValue()) return;
      if (!lastInput || Date.now() - lastInput > 1200) {
        checkpointPerson(p);
        const revisions=active ? (active.history ??= []) : (p.biographyHistory ??= []);
        revisions.push(textValue());
        if (revisions.length > 60) revisions.shift();
      }
      lastInput = Date.now(); updateText(text.value);
      rollback.disabled = false; markDirty();
    };
    text.oninput = record;
    const media = document.createElement('select'); media.setAttribute('aria-label', 'Изображение для биографии');
    for (const m of project.media) media.add(new Option(m.title, m.id));
    panel.append(text);
    if (media.length) panel.append(media, button('Вставить изображение', () => {
      text.setRangeText('![[media:' + media.value + ']]', text.selectionStart, text.selectionEnd, 'end'); lastInput = 0; record(); text.focus();
    }));
    if (focusTab) restoreFocus(); else text.focus(); return;
  }
  const preview = document.createElement('section'); preview.className = 'markdown-preview';
  preview.innerHTML = markdown(textValue());
  if (viewing && !textValue().trim()) preview.textContent = 'Биография пока не заполнена.';
  for (const embed of Array.from(preview.querySelectorAll<HTMLElement>('[data-embed]'))) {
    const ref = embed.dataset.embed!;
    const matches = project.media.filter(m => ref.startsWith('media:') ? m.id === ref.slice(6) : m.title === ref);
    if (matches.length !== 1) { embed.textContent = matches.length ? 'Несколько изображений: ' + ref : 'Изображение не найдено: ' + ref; continue; }
    const sequence = galleryMedia(p.id);
    if (!sequence.includes(matches[0]!)) sequence.unshift(matches[0]!);
    embed.append(imageButton(matches[0]!, back, sequence));
  }
  panel.append(preview);
  if (focusTab) restoreFocus();
  if (active) return;
  for (const [kind, label] of [['portrait', 'Изображения человека'], ['work', 'Работы'], ['document','Документы']] as const) {
    if (viewing && !galleryMedia(p.id,kind).length) continue;
    const heading = document.createElement('h3'), grid = document.createElement('div'); heading.textContent = label;
    body.append(document.createElement('hr'), heading, grid); renderMediaGrid(grid, p.id, kind, back);
  }
}
$('delete-person').onclick = () => {
  if (!commitQuick() || !commitForm() || !current()) return;
  const p = current()!, body = showDialog('Удалить человека?');
  const detail = document.createElement('p'); detail.textContent = `${personLabel(p)}. Будут удалены только эта карточка и её связи. Дети и другие родственники останутся. Действие можно отменить.`;
  body.append(detail, button('Удалить карточку', () => { change(() => { deletePerson(project, p.id); selected = project.people[0]?.id; autoLayout(project); }); closeDialog(); if (selected) tree.focus(selected); }));
};
$('manage-houses').onclick = () => { if (commitQuick() && commitForm()) renderHouseEditor(); };
function renderHouseEditor(): void {
  const body = showDialog('Дома');
  if (!project.houses.length) { body.textContent = 'Дома пока не созданы. Создайте дом в дополнительных сведениях человека.'; return; }
  const search = document.createElement('input'), empty = document.createElement('p');
  search.type='search';search.placeholder='Найти дом';search.setAttribute('aria-label','Поиск домов');
  empty.textContent='Дома не найдены.'; empty.hidden=true;
  const drafts: { id:string; row:HTMLElement; name:HTMLInputElement; color:HTMLInputElement; originalName:string; originalColor:string }[]=[];
  const validColor=(value:string)=>/^#[0-9a-f]{6}$/i.test(value);
  function filter() {
    const query=search.value.trim().toLocaleLowerCase('ru');
    for(const draft of drafts)draft.row.hidden=![draft.name.value,draft.originalName].some(name=>name.toLocaleLowerCase('ru').includes(query));
    empty.hidden=drafts.some(draft=>!draft.row.hidden);
  }
  const plane = document.createElement('div'); plane.className = 'house-plane';
  search.oninput=filter; body.append(plane,search,empty);
  for (const h of [...project.houses].sort((a,b)=>a.name.localeCompare(b.name,'ru'))) {
    const row = document.createElement('div'); row.className = 'house-edit-row';
    const name = document.createElement('input'); name.value = h.name; name.setAttribute('aria-label', 'Название дома');
    const color = document.createElement('input'); color.value = h.color; color.maxLength = 7; color.setAttribute('aria-label', 'Цвет дома HEX');
    const palette=document.createElement('input');palette.type='color';palette.className='house-palette';palette.value=h.color;
    palette.title='Выбрать цвет';palette.setAttribute('aria-label','Палитра дома '+h.name);
    const dot = button('', () => {}); dot.className = 'house-dot'; plane.append(dot);
    const paintDot = () => {
      dot.title = name.value; dot.setAttribute('aria-label', name.value);
      const value = hsl(palette.value);
      dot.style.left = value.hue/3.6 + '%'; dot.style.top = (1-value.light)*100 + '%';
      dot.style.backgroundColor = palette.value;
    };
    paintDot();
    let dragColor: { saturation: number; original: string; moved: boolean } | undefined;
    dot.onpointerdown = event => {
      if (event.button !== 0) return;
      dragColor = { saturation: hsl(palette.value).saturation || .7, original: color.value, moved: false };
      dot.setPointerCapture(event.pointerId); dot.focus();
    };
    dot.onpointermove = event => {
      if (!dragColor || !dot.hasPointerCapture(event.pointerId)) return;
      const rect = plane.getBoundingClientRect();
      const hue = Math.max(0,Math.min(.9999,(event.clientX-rect.left)/rect.width))*360;
      const light = 1-Math.max(.005,Math.min(.995,(event.clientY-rect.top)/rect.height));
      dragColor.moved = true;
      color.value = palette.value = hexColor(hue,dragColor.saturation,light);
      paintDot();
    };
    dot.onpointerup = () => {
      const moved = dragColor?.moved; dragColor = undefined;
      if (!moved) return;
      if (h.color !== palette.value) change(() => { h.color = palette.value; });
      draft.originalColor = h.color;
    };
    dot.onpointercancel = () => {
      if (!dragColor) return;
      color.value = dragColor.original;
      palette.value = validColor(color.value) ? color.value : draft.originalColor;
      dragColor = undefined; paintDot();
    };
    row.addEventListener('focusin', () => plane.append(dot));
    name.oninput=()=>{filter();paintDot();markDraftDirty();};
    color.oninput=()=>{color.setCustomValidity('');if(validColor(color.value))palette.value=color.value;paintDot();markDraftDirty();};
    palette.oninput=()=>{color.value=palette.value;color.setCustomValidity('');paintDot();markDraftDirty();};
    const draft={id:h.id,row,name,color,originalName:h.name,originalColor:h.color}; drafts.push(draft);
    const generate=button('Подобрать цвет',()=>{
      const draftColors=new Map(drafts.filter(item=>validColor(item.color.value)).map(item=>[item.id,item.color.value]));
      color.value=palette.value=suggestHouseColor(project,h.id,color.value,draftColors);
      color.setCustomValidity(''); paintDot(); markDraftDirty();
    });
    row.append(palette, name, color, generate, button('Применить', () => {
      if (!name.value.trim() || !validColor(color.value)) { color.setCustomValidity('Укажите название и цвет в виде #dadada'); color.reportValidity(); return; }
      color.setCustomValidity(''); change(() => { h.name = name.value.trim(); h.color = color.value; });
      name.value=draft.originalName=h.name; draft.originalColor=h.color; palette.setAttribute('aria-label','Палитра дома '+h.name);filter();
    }), button('Удалить', () => {
      if (!confirm(`Удалить дом «${h.name}»? ${project.people.filter(p => p.houseId === h.id).length} человек останутся без дома. Карточки сохранятся.`)) return;
      change(() => { deleteHouse(project, h.id); anchoredLayout(); });
      dot.remove(); row.remove(); drafts.splice(drafts.indexOf(draft),1);filter();
    }));
    body.append(row);
  }
  dialogHasDraft = () => drafts.some(d => d.name.value !== d.originalName || d.color.value !== d.originalColor);
}
// Filter existing rows in place so unsaved relationship edits and photo tags survive.
function filterPersonRows(rows: HTMLElement) {
  const people = new Map(project.people.map(p => [p.id, p]));
  const filters = personFilters(project.houses, project.calendar.mode === 'fantasy', () => apply());
  const empty = document.createElement('small'); empty.textContent = 'Нет совпадений.'; empty.hidden = true;
  const apply = () => {
    const entries = Array.from(rows.children) as HTMLElement[];
    for (const row of entries) {
      const p = people.get(row.dataset.filterPerson ?? '');
      row.hidden = !!p && !filters.matches(p);
    }
    empty.hidden = !entries.length || entries.some(row => !row.hidden);
  };
  return { controls: filters.root, empty, apply };
}
function showPeople(title: string, ids?: string[]): void {
  const body = showDialog(title), search = document.createElement('input'), list = document.createElement('div');
  search.type = 'search'; search.placeholder = 'Найти в результатах'; search.setAttribute('aria-label', 'Поиск карточки');
  const filters = personFilters(project.houses, project.calendar.mode === 'fantasy', () => render());
  // The modal owns a snapshot. Reopening after an edit builds fresh labels.
  const positions = new Map<string, number>();
  if (ids) project.people.forEach((p,i) => positions.set(p.id,i));
  const count = ids?.length ?? project.people.length;
  const terms: string[] = [];
  dialogCleanup = () => { terms.length = 0; positions.clear(); };
  const matches = (person: Person, index: number, query: string) => {
    if (!query) return true;
    if (terms[index] === undefined) {
      const plain = personLabel(person,false,index);
      const suffix = project.view.settings.showSuffix &&
        (person.suffixMode === 'manual' ? person.names.suffix : getSuffixes().get(person.id));
      const numbered = suffix ? personLabel(person,true,index) : plain;
      terms[index] = normalizePersonQuery(plain) +
        (numbered === plain ? '' : '\0' + normalizePersonQuery(numbered));
    }
    return terms[index]!.includes(query);
  };
  let offset=0;
  const more=button('Показать ещё', () => appendPage());
  const appendPage = () => {
    const term=normalizePersonQuery(search.value), batch=document.createDocumentFragment();
    const filtered=filters.active();
    let shown=0;
    while (offset<count && shown<300) {
      const index=ids ? positions.get(ids[offset++]!) : offset++;
      if (index === undefined) continue;
      const p=project.people[index]!;
      if ((filtered && !filters.matches(p)) || !matches(p,index,term)) continue;
      const row=button(personLabel(p,true,index),()=>{ $('stats-panel').hidden=true; jumpToPerson(p.id,true); });
      houseColor(row,p); row.className='person-result'; batch.append(row); shown++;
    }
    list.append(batch); more.hidden=offset>=count;
    if (!list.childElementCount) list.textContent='Карточки не найдены.';
  };
  const render = () => {
    offset=0; list.replaceChildren(); appendPage();
  };
  search.oninput = render; body.append(search, filters.root, list, more); render(); search.focus();
}
function appendPeoplePages<T>(container: HTMLElement, values: T[], idOf: (value: T) => string,
  rowFor: (value: T, person: Person, people: ReadonlyMap<string, Person>) => HTMLElement): void {
  const rows=document.createElement('div'), people=new Map(project.people.map(person=>[person.id,person]));
  let offset=0;
  const filters=personFilters(project.houses,project.calendar.mode==='fantasy',()=>render());
  const more=button('Показать ещё',()=>appendPage());
  const appendPage=()=>{
    const batch=document.createDocumentFragment();
    let shown=0;
    while (offset<values.length && shown<300) {
      const value=values[offset++]!, id=idOf(value), person=people.get(id);
      if (!person || !filters.matches(person)) continue;
      const row=rowFor(value,person,people); row.dataset.filterPerson=id; batch.append(row); shown++;
    }
    rows.append(batch); more.hidden=offset>=values.length;
    if (!rows.childElementCount) rows.textContent='Нет совпадений.';
  };
  const render=()=>{offset=0;rows.replaceChildren();appendPage();};
  container.append(filters.root,rows,more); render();
}
function renderIssues(): void {
  const ids = statisticsPeople(), people = project.people.filter(p => ids.has(p.id));
  const container = $('stats-issues'); container.replaceChildren();
  const review=siblingReview(project,ids);
  const open=button('Братья и сёстры с разными или неуказанными родителями ('+review.people.size+')',()=>reviewSiblings(review));
  open.id='review-siblings'; open.disabled=!review.people.size; container.append(open);
  const { missingParent, missingMarriage } = familyCompleteness(project);
  const groups: [string, (p: Person) => boolean][] = [
    ['Родитель в браке, второй не назначен', p => missingParent.has(p.id)],
    ['Есть общие дети без записи о браке', p => missingMarriage.has(p.id)],
    ['Пол не указан', p => p.sex === 'unknown'], ['Без имени', p => !p.names.given?.trim()],
    ['Нет даты рождения', p => !p.birth], ['Нет года рождения', p => !!p.birth && p.birth.year === undefined && !p.birth.range && !p.birth.alternatives],
    ['Судьба неизвестна', p => p.lifeStatus === 'unknown'], ['Умершие без даты смерти', p => p.lifeStatus === 'dead' && !p.death]
  ];
  for (const [name, predicate] of groups) { const matches = people.filter(predicate).map(p => p.id); container.append(button(`${name}: ${matches.length} →`, () => showPeople(name, matches))); }
}
function renderCalendar(): void {
  const s = calendarStatistics(project, $<HTMLSelectElement>('calendar-mode').value as CalendarMode, $<HTMLSelectElement>('calendar-bins').value as CalendarBins, statisticsPeople());
  const bars = $('calendar-bars'); bars.replaceChildren();
  const max = Math.max(1, ...s.rows.map(r => r.count));
  for (const row of s.rows) {
    const b = button(`${row.name} · ${row.count}`, () => showPeople('Календарь · ' + row.name, row.ids)); b.className = 'calendar-bar';
    const meter = document.createElement('meter'); meter.max = max; meter.value = row.count; b.append(meter); bars.append(b);
  }
  $('calendar-coverage').textContent = `Учтено событий: ${s.included} из ${s.events}; исключено ${s.excluded}. Год не обязателен. Неточные даты, варианты и диапазоны не распределяются по выдуманным дням. В общем режиме у человека может быть два события.`;
}
for (const id of ['calendar-mode', 'calendar-bins']) $(id).onchange = renderCalendar;
$('open-calendar').onclick = () => {
  const body = showDialog('Календарь: день / месяц × год'), mode = document.createElement('select'), chart = document.createElement('div');
  mode.setAttribute('aria-label', 'События на графике'); mode.add(new Option('Рождения', 'birth')); mode.add(new Option('Смерти', 'death')); mode.add(new Option('Общее', 'both')); mode.value = $<HTMLSelectElement>('calendar-mode').value;
  const draw = () => {
    chart.replaceChildren(); const data = calendarStatistics(project, mode.value as CalendarMode, 'date', statisticsPeople());
    const note = document.createElement('p'); note.textContent = `Рождения — жёлтые, смерти — голубые. Полые точки — приблизительные даты или варианты. Нажмите на точку для перехода к карточке. Событий на графике ${data.chartEvents}; исключено ${data.chartExcluded}: нет полного дня, месяца и года либо указан диапазон.`;
    chart.append(note); if (!data.points.length) { chart.append('Нет подходящих дат в отображаемом дереве.'); return; }
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg'); svg.setAttribute('viewBox', '0 0 1000 560'); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', 'Год по вертикали, день и месяц по горизонтали'); svg.classList.add('calendar-chart');
    let min=Infinity, max=-Infinity;
    for (const point of data.points) { min=Math.min(min,point.year); max=Math.max(max,point.year); }
    max=Math.max(min+1,max);
    const day = (month: number, date: number) => (Date.UTC(2000, month - 1, date) - Date.UTC(2000, 0, 1)) / 86400000;
    const x = (month: number, date: number) => 70 + day(month, date) / 366 * 890;
    const y = (year: number) => 480 - (year - min) / (max - min) * 430;
    const text = (value: string, a: number, b: number) => { const t = document.createElementNS(ns, 'text'); t.textContent = value; t.setAttribute('x', String(a)); t.setAttribute('y', String(b)); svg.append(t); };
    const line = (a: number, b: number, c: number, d: number) => { const l = document.createElementNS(ns, 'line'); for (const [k, v] of Object.entries({ x1: a, y1: b, x2: c, y2: d })) l.setAttribute(k, String(v)); svg.append(l); };
    for (let m = 1; m <= 12; m++) { line(x(m, 1), 40, x(m, 1), 480); text('01.' + String(m).padStart(2, '0'), x(m, 1), 510); }
    const ticks = new Set<number>(); for (let i = 0; i <= 5; i++) ticks.add(Math.round(min + (max - min) * i / 5));
    for (const year of ticks) { line(65, y(year), 965, y(year)); text(formatDate({ year }, true, project.calendar), 10, y(year) + 5); }
    text('День / месяц', 440, 550); text('Год', 10, 22);
    const selectedPoint = document.createElement('p'), dots=document.createElementNS(ns,'g');
    const people=new Map(project.people.map(person=>[person.id,person]));
    const chartPoints:ChartPoint[]=[];
    const pageSize=2000, pagination=document.createElement('p');
    const showPage=(offset: number)=>{
      dots.replaceChildren(); selectedPoint.replaceChildren(); chartPoints.length=0; inspector.reset();
      for (const point of data.points.slice(offset,offset+pageSize)) {
        const circle = document.createElementNS(ns, 'circle'); circle.setAttribute('cx', String(x(point.month, point.day))); circle.setAttribute('cy', String(y(point.year))); circle.setAttribute('r', '5');
        const color = point.kind === 'birth' ? '#e0bf58' : '#82c5e8'; circle.setAttribute('fill', point.approximate || point.alternative ? '#1c1c1c' : color); circle.setAttribute('stroke', color); circle.setAttribute('tabindex', '0');
        const person=people.get(point.id)!;
        const title=document.createElementNS(ns,'title'); title.textContent=`${personLabel(person)} · ${point.kind === 'birth' ? 'рождение' : 'смерть'} ${formatDate(point, false, project.calendar)}${point.alternative ? ' (вариант)' : ''}`; circle.append(title);
        const jump=()=>{ $('stats-panel').hidden=true; jumpToPerson(point.id); };
        const inspect=()=>selectedPoint.replaceChildren(title.textContent!,' ',button('К карточке',jump));
        const i=chartPoints.length;
        chartPoints.push({x:x(point.month,point.day),y:y(point.year),color,label:title.textContent,activate:inspect});
        circle.onfocus=()=>inspector.focus(i);circle.onblur=inspector.reset;
        circle.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();e.stopPropagation();inspect();}};
        dots.append(circle);
      }
      pagination.textContent=`Показаны события ${offset+1}–${Math.min(offset+pageSize,data.points.length)} из ${data.points.length}. `;
      if (offset>0) pagination.append(button('Предыдущие',()=>showPage(offset-pageSize)));
      if (offset+pageSize<data.points.length) pagination.append(button('Следующие',()=>showPage(offset+pageSize)));
    };
    svg.append(dots);
    if (data.points.length>pageSize) chart.append(pagination);
    chart.append(svg,selectedPoint);
    const inspector=inspectChart(svg,chartPoints); showPage(0);
  };
  mode.onchange = draw; body.append(mode, chart); draw();
};
function personPicker(label: string, selectedId = '', exclude?: string): { root: HTMLElement; select: HTMLSelectElement } {
  const root = document.createElement('div'); root.className = 'person-picker'; root.textContent = label;
  const search = document.createElement('input'); search.type = 'search'; search.placeholder = 'Поиск по имени, дате, дому';
  const select = document.createElement('select'); select.setAttribute('aria-label', label);
  const filters = personFilters(project.houses, project.calendar.mode === 'fantasy', () => draw());
  const labels=new Map<string,string>();
  const labelFor=(p: Person)=>{
    let value=labels.get(p.id); if (value===undefined) { value=personLabel(p); labels.set(p.id,value); } return value;
  };
  let candidates: Person[]=[], page=0, initial=selectedId;
  const previousPage=button('Предыдущие',()=>{page--;render(select.value);});
  const nextPage=button('Следующие',()=>{page++;render(select.value);});
  const render=(selected: string)=>{
    const batch=document.createDocumentFragment(), start=300*page;
    const entries=candidates.slice(start,start+300);
    for (const p of entries) batch.append(houseColor(new Option(labelFor(p),p.id),p));
    if (selected && selected!==exclude && !entries.some(p=>p.id===selected)) {
      const p=project.people.find(person=>person.id===selected);
      if (p) batch.prepend(houseColor(new Option('Выбран: '+labelFor(p),p.id),p));
    }
    select.replaceChildren(new Option('Не выбран',''),batch); select.value=selected;
    previousPage.hidden=page===0; nextPage.hidden=start+300>=candidates.length;
  };
  const draw=()=>{
    const query=normalizePersonQuery(search.value);
    candidates=project.people.filter(p=>p.id!==exclude && filters.matches(p) && matchesPerson(p,query));
    page=0; render(select.value || initial); initial='';
  };
  select.addEventListener('change', () => rememberPerson(select.value));
  search.oninput=draw; root.append(search,filters.root,select,previousPage,nextPage); draw();
  return { root, select };
}
function renderRelativeCard(card: HTMLButtonElement, id?: string, recent = false): void {
  card.className = 'relative-card'; card.replaceChildren();
  const p = project.people.find(person => person.id === id);
  if (!p) {
    card.classList.add('unassigned'); card.removeAttribute('title');
    card.style.removeProperty('--card-stroke'); card.style.removeProperty('--card-fill'); return;
  }
  const colors = cardStyle(p,project);
  card.style.setProperty('--card-stroke',colors.stroke); card.style.setProperty('--card-fill',colors.fill);
  card.classList.toggle('unknown',colors.dashed);
  const settings = project.view.settings, separate = project.view.cardShape === 'patronymic';
  const patronymic = separate && settings.showPatronymic ? p.names.patronymic : '';
  const [name, dates] = cardLines(p,separate ? { ...settings, showPatronymic: false } : settings,getSuffixes().get(p.id),project.calendar,experimentalDates()?.get(p.id));
  card.title = [name,patronymic,dates].filter(Boolean).join(' ');
  const text = document.createElement('span'), title = document.createElement('span'), middle = document.createElement('small'), details = document.createElement('small');
  title.textContent = name; middle.textContent = patronymic ?? ''; details.textContent = dates; text.append(title,middle,details); card.append(text);
  const media = project.media.find(m => m.id === p.portraitId);
  if (media) {
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 100;
    const image = new Image();
    const frame = {...(project.view.portraits?.[p.id] ?? defaultPortraitFrame()),shape:project.view.portraitShape ?? 'rounded'};
    image.onload = () => drawPortrait(canvas.getContext('2d')!,image,frame,0,0,100);
    const thumbnail = recent ? window.desktop.cardImage?.(media, frame) : undefined;
    if (thumbnail) image.onerror = () => { image.onerror = null; image.src = media.dataUrl; };
    image.src = thumbnail ?? poster(media);
    card.prepend(canvas);
  }
}
$('change-primary').onclick = () => {
  if (!commitQuick() || !commitForm() || !current()) return;
  const p = current()!, assigned = parent(project,p.id);
  const body = showDialog('Основной родитель'), picker = personPicker('Основной родитель', assigned, p.id);
  const note = document.createElement('p'); note.textContent = 'Выбор второго родителя поменяет родителей местами.';
  body.append(note,picker.root,button('Применить родителя', () => {
    const id = picker.select.value || undefined;
    if (id && lineageAncestors(project, id).has(p.id)) { message('Нельзя назначить потомка родителем.', true); return; }
    change(() => { assignPrimaryParent(project, p.id, id); anchoredLayout(); }); dialogHasDraft = undefined; closeDialog();
  }));
  if (!assigned) body.append(button('Создать основного родителя', () => { dialogHasDraft = undefined; closeDialog(); $('create-primary-parent').click(); }));
  dialogHasDraft = () => picker.select.value !== (assigned ?? '');
};
$('change-secondary').onclick = () => {
  if (!commitQuick() || !commitForm() || !current()) return;
  const child = current()!.id, body=showDialog('Второй родитель');
  body.append($<HTMLTemplateElement>('secondary-picker').content.cloneNode(true));
  const assign = (id?: string) => {
    try {
      if (id !== secondaryParent(project, child)) {
        change(() => { assignSecondaryParent(project, child, id); anchoredLayout(); });
      }
      rememberPerson(id);
      closeDialog();
    } catch (e) { message((e as Error).message,true); renderParentSearch(); }
  };
  const lastPicked = recentPeople();
  const candidates = lastPicked.length ? new Map(possibleSecondaryParents(project, child).map(p => [p.id, p])) : undefined;
  const cards = $('parent-recent-cards');
  for (const id of lastPicked) {
    const person = candidates?.get(id);
    if (!person) continue;
    const card = button('', () => assign(id));
    renderRelativeCard(card, id, true);
    card.setAttribute('aria-label', 'Назначить вторым родителем · ' + personLabel(person));
    cards.append(card);
  }
  $('parent-recent-empty').hidden = cards.childElementCount > 0;
  for (const id of ['parent-search', 'parent-house', 'parent-sex', 'parent-from', 'parent-to', 'parent-unknown']) $(id).addEventListener('input', () => renderParentSearch());
  renderParentSearch();
  const mother = $<HTMLSelectElement>('mother');
  mother.onchange = () => assign(mother.value || undefined);
  $<HTMLButtonElement>('new-mother').disabled = !!secondaryParent(project,child);
  $('new-mother').onclick = () => {
    if (secondaryParent(project,child)) return;
    closeDialog();
    change(() => {
      const id=addPerson(project); assignSecondaryParent(project,child,id); selected=visiblePeople(project).has(id) ? id : child;
      autoLayout(project);
    });
    tree.focus(selected!); if (selected !== child) beginEdit();
  };
};
$('edit-marriages').onclick = () => { if (commitQuick() && commitForm() && current()) marriageEditor(current()!.id); };
$('edit-descent').onclick = () => { if (commitQuick() && commitForm() && selected) descentEditor(selected); };
function descentEditor(personId: string): void {
  const body = showDialog('Потомки и предки');
  const note = document.createElement('p'); note.textContent = 'Известно происхождение, но промежуточные поколения не указаны. Эта связь не назначает родителя и не участвует в расчёте поколений, родительского возраста или родословного процента.';
  const direction = document.createElement('select'); direction.id = 'descent-direction'; direction.setAttribute('aria-label', 'Направление связи');
  const selectedLabel = personLabel(project.people.find(x => x.id === personId)!);
  direction.add(new Option(`Добавить потомка для: ${selectedLabel}`, 'descendant')); direction.add(new Option(`Добавить предка для: ${selectedLabel}`, 'ancestor'));
  const picker = personPicker('Другой человек', '', personId), list = document.createElement('div');
  const related = filterPersonRows(list);
  const preview = document.createElement('p'); preview.id = 'descent-preview'; preview.setAttribute('aria-live', 'polite');
  const showDirection = () => {
    const other = project.people.find(x => x.id === picker.select.value);
    if (!other) { preview.textContent = 'Выберите человека — здесь появится порядок предок → потомок сверху вниз.'; return; }
    const otherLabel = personLabel(other);
    preview.textContent = direction.value === 'ancestor' ? `Сверху: ${otherLabel} (предок) → снизу: ${selectedLabel} (потомок)` : `Сверху: ${selectedLabel} (предок) → снизу: ${otherLabel} (потомок)`;
  };
  direction.onchange = showDirection; picker.select.addEventListener('change', showDirection);
  const draw = () => {
    list.replaceChildren();
    for (const r of project.descentLinks.filter(r => r.ancestorId === personId || r.descendantId === personId)) {
      const row = document.createElement('div'); row.className = 'marriage-row';
      const a = project.people.find(x => x.id === r.ancestorId)!, b = project.people.find(x => x.id === r.descendantId)!;
      row.dataset.descentId = r.id; row.dataset.filterPerson = a.id === personId ? b.id : a.id;
      row.append(`Предок сверху: ${personLabel(a)} → потомок: ${personLabel(b)}`, button('Поменять направление', () => {
        try {
          const draft = { ...project, descentLinks: project.descentLinks.map(link => ({ ...link })) };
          reverseDescentLink(draft, r.id);
          change(() => { project.descentLinks = draft.descentLinks; anchoredLayout(); }); draw();
        }
        catch (e) { message((e as Error).message, true); }
      }), button('Удалить связь', () => { change(() => { project.descentLinks = project.descentLinks.filter(x => x.id !== r.id); anchoredLayout(); }); draw(); })); list.append(row);
    }
    related.apply(); if (!list.childNodes.length) list.textContent = 'Таких связей пока нет.';
  };
  body.append(note, related.controls, related.empty, list, direction, picker.root, preview, button('Добавить связь «потомок»', () => {
    if (!picker.select.value) { message('Выберите человека.', true); return; }
    const a = direction.value === 'ancestor' ? picker.select.value : personId, b = direction.value === 'ancestor' ? personId : picker.select.value;
    if (lineageAncestors(project, a).has(b)) { message('Эта связь создаёт цикл родства.', true); return; }
    if (project.descentLinks.some(r => r.ancestorId === a && r.descendantId === b)) { message('Такая связь уже существует.', true); return; }
    change(() => { addDescentLink(project, a, b); anchoredLayout(); }); picker.select.value = ''; draw(); showDirection();
  })); draw(); showDirection();
}
function marriageEditor(personId: string): void {
  const body = showDialog('Браки · ' + personLabel(project.people.find(x => x.id === personId)!));
  const list = document.createElement('div'), spouses = filterPersonRows(list); body.append(spouses.controls, spouses.empty, list);
  const drafts: (() => boolean)[] = [];
  function row(existing?: Project['marriages'][number]): void {
    const box = document.createElement('section'); box.className = 'marriage-row';
    const partner = personPicker('Супруг / супруга', existing?.partnerIds.find(x => x !== personId), personId);
    box.dataset.filterPerson = partner.select.value;
    let createPartner = false;
    const identity = document.createElement('div'), dates = document.createElement('div');
    identity.className='marriage-identity'; dates.className='marriage-dates';
    const card=button('',()=>{ rememberPerson(partner.select.value); partner.root.hidden=!partner.root.hidden; });
    card.setAttribute('aria-label','Выбрать супруга или супругу');
    const create=button('Создать человека для брака',()=>{
      createPartner=!createPartner;
      if(createPartner)partner.select.value='';
      updateCard(); partner.root.hidden=!createPartner;
    });
    const updateCard=()=>{
      renderRelativeCard(card,partner.select.value);
      card.setAttribute('aria-label',createPartner?'Новый человек для брака':'Выбрать супруга или супругу');
      create.textContent=createPartner?'Отменить создание человека':'Создать человека для брака';
    };
    partner.select.addEventListener('change',()=>{createPartner=false;updateCard();});
    partner.root.append(create); partner.root.hidden=!!existing;
    updateCard(); identity.append(card,partner.root);
    const start = document.createElement('input'), end = document.createElement('input'); start.setAttribute('aria-label', 'Начало брака'); end.setAttribute('aria-label', 'Окончание брака');
    const startEra = document.createElement('select'), endEra = document.createElement('select'); startEra.setAttribute('aria-label', 'Эра начала брака'); endEra.setAttribute('aria-label', 'Эра окончания брака');
    configureDateField(start, startEra, existing?.start); configureDateField(end, endEra, existing?.end);
    let lastEra: string | undefined; startEra.onchange = () => { lastEra = startEra.value; }; endEra.onchange = () => { lastEra = endEra.value; };
    const signature = () => JSON.stringify([partner.select.value, createPartner, start.value, end.value, startEra.value, endEra.value]);
    let saved = signature(), removed = false;
    drafts.push(() => !removed && saved !== signature());
    const startLabel=document.createElement('label'), endLabel=document.createElement('label');
    startLabel.append('Начало',start,startEra); endLabel.append('Окончание',end,endEra);
    dates.append(startLabel,endLabel,button('Сохранить брак', () => {
      try {
        if (!partner.select.value && !createPartner) throw new Error('Выберите супруга / супругу.');
        const a = parseDateField(start, startEra, existing?.start), b = parseDateField(end, endEra, existing?.end);
        if (datesReversed(a, b)) throw new Error('Окончание раньше начала брака.');
        change(() => {
          if (createPartner) {
            const id=addPerson(project);
            partner.select.add(new Option(personLabel(project.people.find(person=>person.id===id)!),id));
            partner.select.value=id; createPartner=false;
          }
          const value = { ...existing, id: existing?.id ?? crypto.randomUUID(), partnerIds: [personId, partner.select.value] as [string, string], start: a, end: b };
          if (JSON.stringify(a) !== JSON.stringify(existing?.start)) rememberDateEra(project.calendar, a);
          if (JSON.stringify(b) !== JSON.stringify(existing?.end)) rememberDateEra(project.calendar, b);
          if (lastEra && activeCalendar(project.calendar).eras.some(e => e.id === lastEra)) activeCalendar(project.calendar).defaultEraId = lastEra;
          if (existing) project.marriages[project.marriages.indexOf(existing)] = value; else project.marriages.push(value); existing = value; anchoredLayout(); });
        rememberRenderedDate(start, startEra); rememberRenderedDate(end, endEra); lastEra = undefined;
        updateCard(); partner.root.hidden=true; remove.textContent='Удалить брак';
        box.dataset.filterPerson = partner.select.value; spouses.apply(); saved = signature(); message('Брак сохранён');
      } catch (e) { message((e as Error).message, true); }
    }));
    const remove=button(existing?'Удалить брак':'Убрать строку', () => {
      if (existing) change(() => { project.marriages = project.marriages.filter(x => x.id !== existing!.id); anchoredLayout(); });
      removed=true; box.remove(); spouses.apply();
    });
    dates.append(remove); box.append(identity,dates); list.append(box);
  }
  project.marriages.filter(m => m.partnerIds.includes(personId)).forEach(row);
  body.append(button('Добавить брак', () => row())); dialogHasDraft = () => drafts.some(d => d());
}
async function readImage(file: File): Promise<string> {
  const type = /^image\/[a-z0-9][a-z0-9.+_-]*$/.test(file.type) ? file.type : 'application/octet-stream';
  const data = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(new Error('Не удалось прочитать изображение')); reader.readAsDataURL(file.slice(0, file.size, type)); });
  if(file.type==='video/webm'||/\.webm$/i.test(file.name))return data;
  const image = new Image(); image.src = data;
  try { await image.decode(); } catch { throw new Error('Не удалось открыть изображение. Проверьте, что файл читается.'); }
  return data;
}
function upload(personId?: string, portrait = false, category:Media['kind']='portrait'): void {
  const file = document.createElement('input'); file.type = 'file'; file.accept = portrait?'image/*':'image/*,video/webm,.webm';
  const originalProject = project;
  file.onchange = async () => { if (!file.files?.[0]) return; try {
    const source = file.files[0];
    const motion=await inspectMotion(source);
    if(portrait&&motion?.motion==='webm')throw Error('Видео доступно только в галерее.');

    if (window.desktop.uploadImage) message('Загружаю и проверяю оригинал…');
    const attachment = window.desktop.uploadImage ? await window.desktop.uploadImage(source)
      : { id:crypto.randomUUID(), dataUrl:await readImage(source) };
    if (project !== originalProject || (personId && !project.people.some(p => p.id === personId))) return;
    const media: Media = { ...attachment,...(motion?(window.desktop.uploadImage?{motion:motion.motion}:motion):{}), title: source.name, caption: '', kind: category, personIds: personId ? [personId] : [], authorIds: [] };
    change(() => { project.media.push(media); if (portrait && personId) setPortrait(project, personId, media.id); });
    if (portrait && personId) { message('Основное фото добавлено в карточку и галерею'); portraitEditor(personId, () => gallery(personId)); } else mediaEditor(media.id, personId);
  } catch (e) { message((e as Error).message, true); } }; file.click();
}
$('gallery').onclick = () => { if (commitQuick() && commitForm()) gallery(); };
$('person-gallery').onclick = () => { if (commitQuick() && commitForm()) gallery(selected); };
function gallery(personId?: string, initialKind = ''): void {
  const body = showDialog('Галерея'), bar = document.createElement('div'), grid = document.createElement('div');
  const search = document.createElement('input'), type = document.createElement('select'), results = document.createElement('div');
  const tools = document.createElement('div'), summary = document.createElement('small');
  bar.className = 'gallery-bar'; tools.className = 'gallery-actions'; results.className = 'gallery-matches';
  search.type = 'search'; search.id = 'gallery-query'; search.placeholder = 'Имя, дом, дата или подпись';
  search.setAttribute('aria-label','Поиск в галерее');
  type.setAttribute('aria-label','Тип изображения');
  for (const [label,value] of [['Все изображения',''],['Люди','portrait'],['Работы','work'],['Документы','document']]) type.add(new Option(label,value));
  type.value = initialKind;
  const filters = personFilters(project.houses, project.calendar.mode==='fantasy', () => draw());
  const clear = button('Все люди ×', () => gallery(undefined,type.value));
  const person = project.people.find(p => p.id===personId);
  if (person) {
    clear.textContent = personLabel(person) + '  ×'; clear.title = 'Снять фильтр по человеку'; clear.className='gallery-chip';
    body.append(clear);
  }
  bar.append(search,type);
  if (!viewing) {
    const uploadButton=button('＋ Загрузить', () => upload(personId,false,(type.value || 'portrait') as Media['kind']));
    uploadButton.setAttribute('aria-label','Загрузить изображение'); bar.append(uploadButton);
    if (personId) {
      const portrait=button('Загрузить основное фото',()=>upload(personId,true)); portrait.id='upload-portrait'; tools.append(portrait);
      if (person?.portraitId) {
        const crop=button('Масштаб и кадрирование фото',()=>portraitEditor(personId,()=>gallery(personId))); crop.id='frame-portrait';
        const remove=button('Убрать основное фото',()=>{change(()=>setPortrait(project,personId));gallery(personId);}); remove.id='remove-portrait';
        tools.append(crop,remove);
      }
    }
  }
  summary.setAttribute('role','status');
  body.append(bar);
  if (!personId) body.append(filters.root);
  body.append(results,tools,summary,grid);
  const draw = () => {
    const term = normalizePersonQuery(search.value);
    const withFilters = !personId && filters.active();
    const matches = new Set<string>(), allowed = new Set<string>(), choices: Person[] = [];
    results.replaceChildren();
    if (term || withFilters) {
      for (const p of project.people) {
        if (!filters.matches(p)) continue;
        allowed.add(p.id);
        if (!matchesPerson(p,term)) continue;
        matches.add(p.id);
        if (!personId && term) choices.push(p);
      }
    }
    let shown=0;
    const showMatches=()=>{
      more.remove();
      for (const p of choices.slice(shown,shown+6)) {
        const choice=button(personLabel(p),()=>{ rememberPerson(p.id); gallery(p.id,type.value); });
        choice.title=choice.textContent!; results.append(choice); shown++;
      }
      if (shown<choices.length) {
        more.textContent='Ещё люди · '+(choices.length-shown);
        results.append(more);
      }
    };
    const more=button('',showMatches);
    showMatches();
    const rows = galleryMedia(personId,type.value).filter(m => {
      if (!term && !withFilters) return true;
      const ids=[...m.personIds,...m.authorIds,...Array.from(m.caption.matchAll(/\[[^\]]*\]\(person:([^)]*)\)/g), match=>match[1]!)];
      if (withFilters && !ids.some(id=>allowed.has(id))) return false;
      return ids.some(id=>matches.has(id)) || normalizePersonQuery(m.title+' '+m.caption+' '+formatDate(m.archive?.date,false,project.calendar)).includes(term);
    });
    summary.textContent='Изображений · '+rows.length;
    renderMediaGrid(grid,personId,type.value,()=>gallery(personId,type.value),rows);
    if (!rows.length && (term || withFilters)) grid.textContent='По этому запросу изображений нет.';
  };
  search.oninput=type.onchange=draw;
  draw();
}
function imageButton(m: Media, back: () => void, rows: Media[] = [m], usePreview = false) {
  const open = iconButton('', 'Открыть изображение: ' + m.title, () => {
    const scroll = dialog.scrollTop;
    const heading = $('dialog-heading').textContent!;
    const content = Array.from($('dialog-body').childNodes);
    const restore = () => {
      const body = showDialog(heading);
      body.append(...content); galleryPreviews.resume(body);
      open.focus({ preventScroll: true });
      dialog.scrollTop = scroll;
    };
    mediaViewer(m, restore, false, rows, back);
  });
  const img = document.createElement('img'); img.alt = m.title; img.decoding = 'async';
  if(m.motion)img.src=poster(m);else if (usePreview) galleryPreviews.observe(img,m);
  else { img.loading = 'lazy'; img.src = m.dataUrl; }
  open.className = 'image-button'; open.append(img); return open;
}
function drawMarkers(layer: HTMLElement, markers: Media['markers'], onSelect?: (id: string) => void) {
  return photoMarkers(layer, markers ?? [], id => {
    const person = project.people.find(p => p.id === id)!;
    const suffix = person.suffixMode === 'manual' ? person.names.suffix : getSuffixes().get(id);
    const name = displayName(person, { ...project.view.settings, showPatronymic: false }, suffix);
    return { name, patronymic: person.names.patronymic, ...cardStyle(person, project) };
  }, onSelect);
}
function mediaViewer(m: Media, back: () => void, showMarkers = false, rows: Media[] = [m], rebuild = back) {
  const body = showDialog(m.title), viewport = document.createElement('div'), stage = document.createElement('div');
  if(m.motion){
    viewerBack=back;body.append(button('← Назад',back),livePhoto(m),document.createTextNode(m.caption));
    if(window.desktop.originalImage){const a=document.createElement('a');a.href=window.desktop.originalImage(m.id);a.textContent='Скачать оригинал';body.append(a);}
    if(!viewing)body.append(button('Редактировать',()=>mediaEditor(m.id,undefined,rebuild)));
    return;
  }
  const img = new Image(), pins = document.createElement('div');
  viewport.className = 'image-viewport'; stage.className = 'photo-stage'; pins.className = 'photo-markers'; pins.hidden = !showMarkers || !m.markers?.length;
  let zoom = 1;
  const resize = () => {
    if (img.naturalWidth) stage.style.width = Math.min(viewport.clientWidth, viewport.clientHeight * img.naturalWidth / img.naturalHeight) * zoom + 'px';
  };
  const motion = new SmoothZoom();
  const scale = (factor: number, x = viewport.clientWidth/2, y = viewport.clientHeight/2) => {
    const bounds = stage.getBoundingClientRect(), scroll = viewport.getBoundingClientRect();
    const fx = (scroll.left + x - bounds.left) / (bounds.width || 1), fy = (scroll.top + y - bounds.top) / (bounds.height || 1);
    motion.by(zoom, factor, 1, 12, value => {
      zoom = value; resize(); const next = stage.getBoundingClientRect();
      viewport.scrollLeft += next.left + fx*next.width - scroll.left - x;
      viewport.scrollTop += next.top + fy*next.height - scroll.top - y;
    });
  };
  const labels = button('Метки', () => { pins.hidden = !pins.hidden; labels.setAttribute('aria-pressed', String(!pins.hidden)); });
  labels.setAttribute('aria-pressed', String(!pins.hidden)); labels.disabled = !m.markers?.length;
  viewerBack = back;
  $('dialog-close').focus({ preventScroll: true });
  dialog.scrollTop = 0;
  const index = rows.indexOf(m);
  const move = (offset: number) => mediaViewer(rows[(index + offset + rows.length) % rows.length]!, back, false, rows, rebuild);
  const onArrow = (event: KeyboardEvent) => {
    if (rows.length < 2 || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault(); move(event.key === 'ArrowLeft' ? -1 : 1);
  };
  dialog.addEventListener('keydown', onArrow);
  body.append(button('← Назад', back));
  if (window.desktop.originalImage) {
    const original=document.createElement('a'); original.href=window.desktop.originalImage(m.id);
    original.textContent='Скачать оригинал'; original.className='media-original'; body.append(original);
  }
  if (rows.length > 1) body.append(iconButton('‹', 'Предыдущее фото', () => move(-1)), document.createTextNode((index + 1) + ' / ' + rows.length), iconButton('›', 'Следующее фото', () => move(1)));
  body.append(iconButton('−', 'Уменьшить', () => scale(1 / 1.4)), iconButton('+', 'Увеличить', () => scale(1.4)), labels);
  if (!viewing) body.append(button('Редактировать метки', () => mediaEditor(m.id, undefined, () => mediaViewer(m, rebuild, true, rows, rebuild))));
  if(m.archive?.date) body.append(document.createTextNode(formatDate(m.archive.date,false,project.calendar)));
  if(m.archive?.source) {
    const source=document.createElement('input'); source.readOnly=true; source.value=m.archive.source;
    source.setAttribute('aria-label','Ссылка на источник'); source.onclick=()=>source.select(); body.append(source);
  }
  let fullUrl:string|undefined;
  const controller=new AbortController();
  if(window.desktop.originalImage) {
    const full=button('Показать оригинал',async()=>{
      full.disabled=true;
      try {
        const response=await fetch(window.desktop.originalImage!(m.id),{signal:controller.signal});
        if(!response.ok) throw Error();
        const blob=await response.blob();
        if(controller.signal.aborted) return;
        fullUrl=URL.createObjectURL(blob); img.src=fullUrl; full.hidden=true;
      } catch {
        full.textContent='Повторить загрузку оригинала'; full.disabled=false;
      }
    });
    body.append(full);
  }
  body.append(viewport);
  img.onload = resize; img.alt = m.title; viewport.append(stage); stage.append(img, pins); const clearPins = drawMarkers(pins, m.markers); img.src = m.dataUrl;
  viewport.addEventListener('wheel', e => { e.preventDefault(); const rect = viewport.getBoundingClientRect(); scale(Math.exp(-e.deltaY * (e.deltaMode === 1 ? 16 : 1) * .002), e.clientX-rect.left, e.clientY-rect.top); }, { passive: false });
  const observer = new ResizeObserver(resize); observer.observe(viewport); dialogCleanup = () => { dialog.removeEventListener('keydown', onArrow); controller.abort(); if(fullUrl)URL.revokeObjectURL(fullUrl); observer.disconnect(); motion.cancel(); clearPins(); };
  const caption = document.createElement('div'); caption.className = 'markdown-preview'; caption.innerHTML = markdown(m.caption); body.append(caption);
}
function galleryMedia(personId?: string, kind = '') {
  return project.media.filter(m => (!personId || m.personIds.includes(personId) || m.authorIds.includes(personId) || [...m.caption.matchAll(/\[[^\]]*\]\(person:([^)]*)\)/g)].some(x => x[1] === personId)) && (!kind || m.kind === kind));
}
function renderMediaGrid(container: HTMLElement, personId?: string, kind = '', back: () => void = () => gallery(personId), rows = galleryMedia(personId,kind)): void {
  container.replaceChildren(); container.className = 'media-grid';
  for (const m of rows) {
    const card = document.createElement('article'), footer = document.createElement('div');
    footer.className = 'media-footer';
    const people = document.createElement('div'); people.hidden = true;
    const toggle = iconButton('👤', 'Изображённые люди', () => {
      people.hidden = !people.hidden; people.replaceChildren();
      if (people.hidden) return;
      const rows = document.createElement('div'), filters = filterPersonRows(rows);
      people.append(filters.controls, filters.empty, rows);
      for (const id of m.personIds) {
        const p = project.people.find(p => p.id === id); if (!p) continue;
        const row = houseColor(button(personLabel(p), () => jumpToPerson(id)), p); row.dataset.filterPerson = id; rows.append(row);
      }
      if (!m.personIds.length) people.textContent = 'Никто не отмечен.';
    });
    if (!viewing) footer.append(iconButton('✎', 'Открыть / редактировать', () => mediaEditor(m.id, personId, back)));
    footer.append(toggle);
    card.append(imageButton(m, back, rows, true), footer, people); container.append(card);
  }
  if (!rows.length) container.textContent = 'Изображений пока нет.';
}
function jumpToPerson(id: string, highlight = false, navigation = false): void {
  if (dialogHasDraft?.() && !confirm('Отменить неприменённые изменения?')) return;
  dialogHasDraft = undefined; closeDialog();
  const focus=()=>{
    select(id);
    if (selected === id) rememberPerson(id);
    if (selected === id && window.desktop.mobileTree?.enabled()) tree.focus(id, Math.max(1, project.view.camera.zoom));
    if (highlight) tree.highlightSearch(id);
  };
  if (visiblePeople(project).has(id)) { focus(); return; }
  const houseId=project.people.find(person=>person.id===id)?.houseId;
  changeLayout(view => {
    delete view.addedUnderFilter; delete view.houseFilter; delete view.houseId;
    view.filter='all'; delete view.focusId;
    if (project.people.find(p=>p.id===id)?.pet) view.showPets=true;
    if (project.people.length>=5000) {
      if (houseId) view.houseId=houseId;
      else { view.filter='family'; view.focusId=id; }
    }
  },focus,navigation);
}
$('dialog-body').addEventListener('click', e => { const id = (e.target as HTMLElement).closest<HTMLElement>('[data-person]')?.dataset.person; if (id && project.people.some(p => p.id === id)) jumpToPerson(id); });
function mediaEditor(id: string, personId?: string, back: () => void = () => gallery(personId)): void {
  const m = project.media.find(x => x.id === id); if (!m) return;
  const body = showDialog('Изображение'), img = document.createElement('img'); img.src = poster(m); img.alt = m.title; img.className = 'media-full';
  const title = document.createElement('input'); title.value = m.title; title.setAttribute('aria-label', 'Название изображения');
  const caption = document.createElement('textarea'); caption.value = m.caption; caption.setAttribute('aria-label', 'Подпись изображения'); caption.placeholder = 'Свободный текст. Добавьте ссылки на людей кнопкой ниже.';
  const kind = document.createElement('select'); kind.setAttribute('aria-label', 'Категория'); kind.add(new Option('Изображение человека / семейное фото', 'portrait')); kind.add(new Option('Работа (картина и т. п.)', 'work')); kind.add(new Option('Документ','document')); kind.value = m.kind;
  const when=historyDate(m.archive?.date), source=document.createElement('input');
  source.value=m.archive?.source ?? ''; source.type='url'; source.placeholder='Ссылка на источник'; source.setAttribute('aria-label',source.placeholder);
  const describe=()=>{caption.placeholder=kind.value==='document'?'Описание или расшифровка':'Подпись изображения';};
  kind.onchange=describe; describe();
  const picker = personPicker('Добавить человека'), tags = document.createElement('div');
  let depicted = [...m.personIds], authors = [...m.authorIds];
  let markers = (m.markers ?? []).map(point => ({ ...point }));
  const stage = document.createElement('div'), pins = document.createElement('div'), sidebar = document.createElement('aside'), layout = document.createElement('div');
  layout.className = 'photo-editor-layout'; stage.className = 'photo-stage'; pins.className = 'photo-markers'; stage.append(img, pins);
  const hint = document.createElement('p'); hint.textContent = 'Перетащите имя на фото. Тяните табличку, чтобы сдвинуть подпись. Перетащите кружок, чтобы сдвинуть точку на снимке. Нажмите на метку, чтобы выбрать её для удаления.';
  let clearPins: (() => void) | undefined; dialogCleanup = () => clearPins?.();
  const tagFilter = filterPersonRows(tags);
  let selectedMarker: string | undefined;
  const removeMarker = (personId: string) => {
    markers = markers.filter(point => point.personId !== personId);
    if (selectedMarker === personId) selectedMarker = undefined;
    draw();
  };
  const removeSelected = button('Удалить выбранную метку', () => { if (selectedMarker) removeMarker(selectedMarker); });
  const reassign = button('Привязать выбранную метку к этому человеку', () => {
    const point = markers.find(marker => marker.personId === selectedMarker);
    const target = picker.select.value;
    if (!point || !target || target === point.personId) return;
    if (markers.some(marker => marker.personId === target)) {
      message('У этого человека уже есть метка на снимке.', true);
      return;
    }
    if (!depicted.includes(target)) depicted.push(target);
    point.personId = target;
    selectedMarker = target;
    draw();
  });
  const selectMarker = (id?: string) => {
    selectedMarker = id;
    removeSelected.disabled = !id;
    reassign.disabled = !id || !picker.select.value || id === picker.select.value;
    const person = project.people.find(p => p.id === id);
    removeSelected.textContent = person ? 'Удалить метку · ' + personLabel(person) : 'Удалить выбранную метку';
  };
  picker.select.addEventListener('change', () => selectMarker(selectedMarker));
  sidebar.append(hint, removeSelected, tagFilter.controls, tagFilter.empty, tags); layout.append(sidebar, stage);
  stage.ondragover = e => { if (e.dataTransfer?.types.includes('application/x-ygg-person')) e.preventDefault(); };
  stage.ondrop = e => {
    e.preventDefault(); const personId = e.dataTransfer?.getData('application/x-ygg-person');
    if (!personId || !depicted.includes(personId)) return;
    const rect = img.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width, y = (e.clientY - rect.top) / rect.height;
    if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) return;
    markers = markers.filter(point => point.personId !== personId); markers.push({ personId, x, y }); draw();
  };
  const draw = () => {
    tags.replaceChildren(); clearPins?.(); clearPins = drawMarkers(pins, markers, selectMarker);
    selectMarker(markers.some(point => point.personId === selectedMarker) ? selectedMarker : undefined);
    for (const [ids, label] of [[depicted, 'Изображён'], [authors, 'Автор']] as const) for (const id of ids) {
      const p = project.people.find(p => p.id === id)!, chip = houseColor(document.createElement('div'), p);
      chip.dataset.filterPerson = id; chip.className = 'photo-tag'; chip.textContent = label + ': ' + personLabel(p);
      chip.draggable = label === 'Изображён'; chip.ondragstart = e => e.dataTransfer?.setData('application/x-ygg-person', id);
      if (label === 'Изображён' && markers.some(point => point.personId === id)) chip.append(button('Снять метку', () => removeMarker(id)));
      chip.append(iconButton('×', 'Убрать: ' + personLabel(p), () => {
        if (label === 'Автор') authors = authors.filter(x => x !== id);
        else { depicted = depicted.filter(x => x !== id); markers = markers.filter(point => point.personId !== id); }
        draw();
      })); tags.append(chip);
    }
    tagFilter.apply();
  };
  const original = JSON.stringify([m.title, m.caption, m.kind, m.personIds, m.authorIds, m.markers ?? []]);
  dialogHasDraft = () => when.changed() || source.value!==(m.archive?.source ?? '') || original !== JSON.stringify([title.value, caption.value, kind.value, depicted, authors, markers]);
  const error=document.createElement('p'); error.setAttribute('role','alert');
  const apply = () => {
    let date;
    try { date=when.read(); } catch(e) {error.textContent=(e as Error).message;return false;}
    const url=source.value.trim();
    if(url && (!/^https?:\/\//i.test(url) || !URL.canParse(url))) {error.textContent='Укажите адрес с http:// или https://';return false;}
    for (const match of caption.value.matchAll(/\[[^\]]*\]\(person:([^)]*)\)/g)) if (!project.people.some(p => p.id === match[1])) { message('Ссылка в подписи ведёт к отсутствующему человеку.', true); return false; } change(() => { if(date || url || m.archive) m.archive={date,source:url || undefined}; m.title = title.value; m.caption = caption.value; m.kind = kind.value as Media['kind']; m.personIds = depicted; m.markers = markers; m.authorIds = authors; for (const p of project.people) if (p.portraitId === m.id && (m.kind !== 'portrait' || !depicted.includes(p.id))) setPortrait(project, p.id); }); dialogHasDraft = undefined; return true; };
  if(m.motion)body.append(livePhoto(m));
  body.append(layout, title, kind, when.root, source, caption, error, picker.root, reassign, button('Вставить ссылку в текст', () => { const p = project.people.find(x => x.id === picker.select.value); if (p) { const name = (displayName(p, project.view.settings, getSuffixes().get(p.id)) || 'человек').replace(/[\[\]]/g, ''); caption.setRangeText(`[${name}](person:${p.id})`, caption.selectionStart, caption.selectionEnd, 'end'); caption.focus(); } }), button('Отметить изображённого', () => { if (picker.select.value && !depicted.includes(picker.select.value)) depicted.push(picker.select.value); draw(); }), button('Отметить автора работы', () => { if (picker.select.value && !authors.includes(picker.select.value)) authors.push(picker.select.value); if(kind.value!=='document') kind.value = 'work'; draw(); }),
    button('Сохранить изображение', () => { if (apply()) back(); }),
    button('Основное фото выбранного человека', () => { const who = picker.select.value || personId; if (m.motion==='webm'||!who || kind.value !== 'portrait') { message('Выберите человека и категорию изображения человека.', true); return; } if (!depicted.includes(who)) depicted.push(who); if (!apply()) return; change(() => { setPortrait(project, who, m.id); }); portraitEditor(who); }),
    button('Удалить изображение', () => { if (!confirm('Удалить изображение из галереи и карточек? Можно отменить.')) return; change(() => { project.media = project.media.filter(x => x.id !== id); for (const p of project.people) if (p.portraitId === id) setPortrait(project, p.id); }); dialogHasDraft = undefined; back(); })); draw();
}
$('parent-density').onclick = () => {
  const body = showDialog('Возраст родителя при рождении ребёнка'), data = parentAgeDensity(project, input('stats-estimates').checked, experimentalDates(), statisticsPeople());
  const note=document.createElement('p'), chart=document.createElement('div'), mode=document.createElement('select');
  mode.id='parent-style';mode.setAttribute('aria-label','Вид графика');
  mode.add(new Option('Кривая плотности','density'));mode.add(new Option('Гистограмма','histogram'));
  body.append(mode,note,chart);
  const summary=`Связей в расчёте ${data.samples.length} из ${data.total}, исключено ${data.excluded}, оценок ${data.estimated}.`;
  const years=new Intl.NumberFormat('ru',{style:'unit',unit:'year',unitDisplay:'long',maximumFractionDigits:2});
  if(!data.samples.length) {mode.hidden=true;note.textContent=summary+' Недостаточно дат рождения. Для неполных дат включите оценки.';return;}
  function draw(){
    const histogram=mode.value==='histogram';
    note.textContent=summary+(data.estimated?' Оценки по серединам интервалов.':'')+
      (histogram?' Возраст от нижней границы до верхней, не включая её.':' Гауссова плотность, сглаживание '+years.format(Math.round(data.bandwidth*10)/10)+'.');
    const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');
    svg.classList.add('calendar-chart');svg.id='parent-chart';svg.setAttribute('viewBox','0 0 1000 500');
    svg.setAttribute('aria-label',mode.selectedOptions[0]!.text);chart.replaceChildren(svg);
    const points:ChartPoint[]=[];
    const text=(x:number,y:number,value:string)=>{
      const el=document.createElementNS(ns,'text');el.setAttribute('x',String(x));el.setAttribute('y',String(y));
      el.setAttribute('text-anchor','middle');el.textContent=value;svg.append(el);
    };
    const bins=parentAgeBins(data.samples);
    const maxY=histogram?Math.max(...bins.map(b=>b.count)):Math.max(...data.points.map(p=>p.y));
    const top=histogram && maxY>=5?Math.ceil(maxY/5)*5:maxY;
    const levels=histogram?Math.min(top,5):5;
    for(let i=0;i<=levels;i++){
      const line=document.createElementNS(ns,'line');line.setAttribute('x1','70');line.setAttribute('x2','950');
      line.setAttribute('y1',String(420-i*350/levels));line.setAttribute('y2',String(420-i*350/levels));svg.append(line);
      text(32,425-i*350/levels,histogram?String(top*i/levels):(top*i/levels).toLocaleString('ru',{maximumSignificantDigits:2}));
    }
    if(histogram){
      const step=880/bins.length, stride=Math.max(1,Math.ceil(bins.length/(innerWidth<640?7:15)));
      bins.forEach((bin,i)=>{
        const x=70+i*step, height=350*bin.count/top;
        const bar=document.createElementNS(ns,'rect');
        const w=Math.min(100,step*.86);
        for(const [k,v] of Object.entries({x:x+(step-w)/2,y:420-height,width:w,height}))bar.setAttribute(k,String(v));
        const label=`${bin.from} ≤ возраст < ${bin.until} — ${bin.count}`;
        bar.dataset.count=String(bin.count);bar.setAttribute('fill','#cbae56');bar.setAttribute('aria-label',label);
        svg.append(bar);text(x+step/2,410-height,String(bin.count));
        if(i%stride===0 && (i+stride<=bins.length || i===0))text(x,448,String(bin.from));
        points.push({x:x+step/2,y:420-height,color:'#cbae56',barWidth:w,label});
      });
      text(950,448,String(bins.at(-1)!.until));
    }else{
      const maxX=data.points.at(-1)!.x;
      for(const p of data.points)points.push({x:70+p.x/maxX*880,y:420-p.y/maxY*350,color:'#dfbf59',
        label:years.format(p.x)+' — '+p.y.toLocaleString('ru',{maximumSignificantDigits:4})+' 1/год'});
      const path=document.createElementNS(ns,'path');
      path.setAttribute('d',points.map((p,i)=>(i?'L':'M')+p.x+','+p.y).join(' '));
      path.setAttribute('fill','none');path.setAttribute('stroke','#dfbf59');path.setAttribute('stroke-width','3');svg.append(path);
      for(let i=0;i<=5;i++)text(70+i*176,450,(maxX*i/5).toLocaleString('ru',{maximumFractionDigits:1}));
    }
    text(500,485,'Возраст родителя в годах');
    text(500,32,histogram?'Число связей':'Плотность, 1/год');
    inspectChart(svg,points);
  }
  mode.onchange=draw;draw();
  const links=document.createElement('div');links.className='parent-samples';body.append(links);
  const color=(p:Person)=>houseById.get(p.houseId ?? '')?.color ?? '#888682';
  const personLink=(p:Person)=>{
    const name=displayName(p,project.view.settings,getSuffixes().get(p.id)) || 'Карточка '+(project.people.indexOf(p)+1);
    const el=button(name,()=>{ $('stats-panel').hidden=true; jumpToPerson(p.id,true,true); });
    const dates=document.createElement('small'),guess=experimentalDates()?.get(p.id);
    dates.textContent=[guess?.birth?formatEstimatedDate(guess.birth,project.calendar):formatDate(p.birth,false,project.calendar),
      guess?.death?formatEstimatedDate(guess.death,project.calendar):formatDate(p.death,false,project.calendar)].filter(Boolean).join(' — ');
    el.append(dates);return el;
  };
  appendPeoplePages(links,[...data.samples].sort((a,b)=>a.age-b.age),sample=>sample.parentId,
    (sample,parent,people)=>{
      const child=people.get(sample.childId)!, row=document.createElement('div'),age=document.createElement('strong');
      row.className='age-pair';
      row.style.setProperty('--first',color(parent));row.style.setProperty('--second',color(child));
      age.textContent=(sample.estimated?'≈ ':'')+years.format(sample.age);
      row.append(age,personLink(parent),'→',personLink(child));return row;
    });
};
$('event-density').onclick = () => {
  const body = showDialog('Распределение рождений и смертей'), controls = document.createElement('div'), chart = document.createElement('div'); controls.className = 'density-controls';
  const mode = document.createElement('select'), precision = document.createElement('select'); mode.id = 'density-mode'; precision.id = 'density-precision';
  for (const [value, label] of [['birth', 'Рождения'], ['death', 'Смерти'], ['both', 'Рождения и смерти']]) mode.add(new Option(label, value));
  for (const [value, label] of [['date', 'Полная дата'], ['year', 'Только год']]) precision.add(new Option(label, value));
  const style = document.createElement('select'); style.id='density-style';
  style.add(new Option('Кривая плотности','density')); style.add(new Option('Гистограмма','histogram'));
  mode.value = 'both'; precision.value = project.calendar.mode === 'fantasy' || input('experimental-dates').checked ? 'year' : 'date';
  for (const [title, select] of [['События', mode], ['Точность', precision], ['График',style]] as const) { const label = document.createElement('label'); label.textContent = title; label.append(select); controls.append(label); }
  const draw = () => {
    chart.replaceChildren(); const data = eventDensity(project, mode.value as CalendarMode, precision.value as 'date' | 'year', experimentalDates(), statisticsPeople());
    const note = document.createElement('p'); note.id = 'density-coverage';
    note.textContent = `Только видимые люди. Учтено ${data.samples.length} из ${data.total} событий, исключено ${data.excluded}: без года ${data.exclusions.missingYear}, без полной даты ${data.exclusions.incompleteDate}, неоднозначных / приблизительных ${data.exclusions.uncertain}. ${style.value==='histogram' ? 'Столбцы показывают число событий за период.' : 'Гауссова плотность, сглаживание '+data.bandwidth.toFixed(3)+' года.'} Жёлтая — рождения, голубая — смерти. ${precision.value === 'date' ? 'День и месяц задают положение внутри года.' : 'Учитываются все точные известные годы, в том числе в полных датах.'}${input('experimental-dates').checked && precision.value === 'year' ? ' Экспериментальных: ' + data.samples.filter(sample=>sample.estimated).length + '. Используется середина диапазона.' : ''}`;
    chart.append(note); if (!data.samples.length) { chart.append('Нет подходящих дат для выбранной точности.'); return; }
    if (style.value==='histogram') {
      const bins=eventHistogram(data.samples), max=Math.max(...bins.flatMap(bin=>[bin.birth,bin.death]));
      const plot=document.createElement('div'), detail=document.createElement('output');
      plot.id='event-histogram';
      const year=(year:number)=>formatDate({year},true,project.calendar);
      for (const bin of bins) {
        const period=year(bin.from)+(bin.from===bin.to?'':'–'+year(bin.to));
        const values=([['birth','Рождения'],['death','Смерти']] as const).filter(([kind])=>mode.value==='both'||mode.value===kind);
        const description=period+' · '+values.map(([kind,name])=>name+' '+bin[kind]).join(' · ');
        const column=button('',()=>{ detail.textContent=description; });
        column.onfocus=column.onpointerenter=()=>{ detail.textContent=description; };
        column.title=description; column.setAttribute('aria-label',description);
        const bars=document.createElement('span'); bars.className='event-bars';
        for(const [kind] of values) {
          const bar=document.createElement('i'); bar.className=kind;
          bar.style.height=(bin[kind]/max*100)+'%'; bars.append(bar);
        }
        const label=document.createElement('small'); label.textContent=period;
        const counts=document.createElement('span'); counts.className='event-counts';
        for(const [kind] of values) {
          const value=document.createElement('b'); value.className=kind; value.textContent=String(bin[kind]); counts.append(value);
        }
        column.append(counts,bars,label); plot.append(column);
      }
      detail.textContent=plot.querySelector('button')!.title;
      chart.append(detail,plot);
    } else {
      const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'); svg.classList.add('calendar-chart'); svg.id = 'event-density-chart'; svg.setAttribute('viewBox', '0 0 1000 500'); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', 'Распределение событий по хронологии');
      const maxY = Math.max(...data.series.flatMap(s => s.points.map(p => p.y))), xAt = (x: number) => 85 + (x - data.min) / (data.max - data.min) * 860;
      const seriesColor=(kind:string)=>kind==='birth'?'#dfbf59':'#78b9da';
      for (const series of data.series) {
        const path = document.createElementNS(ns, 'path'); path.setAttribute('d', series.points.map((p, i) => `${i ? 'L' : 'M'}${xAt(p.x)},${420 - p.y / maxY * 350}`).join(' ')); path.setAttribute('fill', 'none'); path.setAttribute('stroke', seriesColor(series.kind)); path.setAttribute('stroke-width', '3'); svg.append(path);
      }
      const step = Math.max(1, Math.ceil((data.max - data.min) / 5)), first = Math.ceil(data.min / step) * step;
      const ticks = precision.value === 'date' ? Array.from({ length: 6 }, (_, i) => data.min + (data.max - data.min) * i / 5)
        : Array.from({ length: Math.floor((data.max - first) / step) + 1 }, (_, i) => first + i * step);
      for (const x of ticks) {
        const label = document.createElementNS(ns, 'text'); label.setAttribute('x', String(xAt(x))); label.setAttribute('y', '450'); label.setAttribute('text-anchor', 'middle');
        label.textContent = formatDate(precision.value === 'date' ? chronologyDate(x) : { year: x }, precision.value === 'year', project.calendar); svg.append(label);
      }
      for (let i = 0; i <= 5; i++) {
        const y = document.createElementNS(ns, 'text'), line = document.createElementNS(ns, 'line');
        line.setAttribute('x1', '85'); line.setAttribute('x2', '945'); line.setAttribute('y1', String(420 - i * 70)); line.setAttribute('y2', String(420 - i * 70)); svg.append(line);
        y.setAttribute('x', '5'); y.setAttribute('y', String(420 - i * 70)); y.textContent = (maxY * i / 5).toPrecision(2); svg.append(y);
      }
      const axis = document.createElementNS(ns, 'text'); axis.setAttribute('x', '300'); axis.setAttribute('y', '485'); axis.textContent = 'Хронология · плотность, 1/год'; svg.append(axis); chart.append(svg);
      inspectChart(svg,data.series.flatMap(series=>series.points.map(p=>({
        x:xAt(p.x),y:420-p.y/maxY*350,color:seriesColor(series.kind),
        label:(series.kind==='birth'?'Рождения':'Смерти')+'  '+(precision.value==='date'?formatDate(chronologyDate(p.x),false,project.calendar):p.x.toLocaleString('ru',{maximumFractionDigits:2}))+' — '+p.y.toLocaleString('ru',{maximumSignificantDigits:4})+' 1/год'
      }))));
    }
    const rows=document.createElement('div'); rows.className='density-samples'; chart.append(rows);
    appendPeoplePages(rows,[...data.samples].sort((a,b)=>a.x-b.x),sample=>sample.id,
      (sample,p)=>button(`${sample.kind === 'birth' ? 'Рождение' : 'Смерть'} · ${sample.estimated ? formatEstimatedDate(sample.estimated,project.calendar) : formatDate(p[sample.kind],precision.value === 'year',project.calendar)} · ${personLabel(p)}`,()=>jumpToPerson(p.id)));
  };
  mode.onchange = precision.onchange = style.onchange = draw; body.append(controls, chart); draw();
};
function portraitEditor(personId: string, back: () => void = closeDialog): void {
  const person = project.people.find(p => p.id === personId), media = project.media.find(m => m.id === person?.portraitId);
  if (!person || !media) return;
  const body = showDialog('Основное фото · рамка и положение'), frame: PortraitFrame = { ...(project.view.portraits?.[personId] ?? defaultPortraitFrame()) };
  const original = JSON.stringify(frame), image = new Image(), preview = document.createElement('canvas');
  preview.id = 'portrait-preview'; preview.width = 560; preview.height = 560; preview.setAttribute('aria-label', 'Предпросмотр кадрирования. Перетащите фото или используйте ползунки.');
  const hint = document.createElement('p'); hint.textContent = 'Перетащите фотографию внутри рамки. Масштаб и ползунки помогут точно расположить лицо. Исходное изображение в галерее сохраняется целиком.';
  const controls = document.createElement('div'); controls.className = 'portrait-controls';
  const sliders = new Map<string, HTMLInputElement>();
  const draw = () => { const ctx = preview.getContext('2d')!; ctx.clearRect(0, 0, preview.width, preview.height); if (image.complete && image.naturalWidth) drawPortrait(ctx, image, { ...frame, shape: project.view.portraitShape ?? 'rounded' }, 0, 0, preview.width); };
  let paintFrame = 0;
  const sync = () => { for (const key of ['zoom', 'x', 'y'] as const) sliders.get(key)!.value = String(frame[key]); };
  const edited = () => {
    if (paintFrame) return;
    paintFrame = requestAnimationFrame(() => { paintFrame=0; if (dialogHasDraft?.()) markDraftDirty(); draw(); });
  };
  for (const [key, label, min, max, step] of [['zoom', 'Масштаб фото', 0.1, MAX_PORTRAIT_ZOOM, 0.01], ['x', 'Положение по горизонтали', 0, 1, 0.001], ['y', 'Положение по вертикали', 0, 1, 0.001]] as const) {
    const wrap = document.createElement('label'), field = document.createElement('input'); wrap.textContent = label; field.type = 'range'; field.id = 'portrait-' + key; field.min = String(min); field.max = String(max); field.step = String(step); field.value = String(frame[key]); field.setAttribute('aria-label', label);
    field.oninput = () => { motion.cancel(); frame[key] = Number(field.value); edited(); }; sliders.set(key, field); wrap.append(field); controls.append(wrap);
  }
  const motion = new SmoothZoom(); dialogCleanup = () => { motion.cancel(); cancelAnimationFrame(paintFrame); };
  preview.addEventListener('wheel', e => {
    e.preventDefault(); motion.by(frame.zoom, Math.exp(-e.deltaY * .002), .1, MAX_PORTRAIT_ZOOM, zoom => { frame.zoom = zoom; sync(); edited(); });
  }, { passive: false });
  let drag: { x: number; y: number; frameX: number; frameY: number } | undefined;
  preview.onpointerdown = e => { if (e.button !== 0 || !image.naturalWidth) return; drag = { x: e.clientX, y: e.clientY, frameX: frame.x, frameY: frame.y }; preview.setPointerCapture(e.pointerId); e.preventDefault(); };
  preview.onpointermove = e => {
    if (!drag) return;
    const rect = preview.getBoundingClientRect(), crop = cropRectangle(image.naturalWidth, image.naturalHeight, frame), clamp = (x: number) => Math.max(0, Math.min(1, x));
    const dx = image.naturalWidth - crop.size, dy = image.naturalHeight - crop.size;
    frame.x = dx ? clamp(drag.frameX - (e.clientX - drag.x) * crop.size / rect.width / dx) : 0.5;
    frame.y = dy ? clamp(drag.frameY - (e.clientY - drag.y) * crop.size / rect.height / dy) : 0.5;
    sync(); edited();
  };
  preview.onpointerup = preview.onpointercancel = preview.onlostpointercapture = () => { drag = undefined; };
  dialogHasDraft = () => JSON.stringify(frame) !== original;
  const status = document.createElement('p'); status.textContent = 'Загрузка фото…'; status.setAttribute('role', 'status');
  const apply = button('Применить кадрирование', () => { change(() => { project.view.portraits ??= {}; project.view.portraits[personId] = { ...frame }; }); dialogHasDraft = undefined; back(); }); apply.disabled = true;
  image.onload = () => { draw(); status.textContent = ''; apply.disabled = false; };
  image.onerror = () => { status.textContent = 'Не удалось открыть изображение. Выберите другое фото.'; };
  body.append(hint, preview, controls, status, button('Сбросить кадрирование', () => { motion.cancel(); Object.assign(frame, defaultPortraitFrame()); sync(); edited(); }), apply);
  image.src = media.dataUrl;
}

function openFan(id:string) {
  const body=showDialog('Веер предков');
  const trigger=filterButtons.find(b=>b.dataset.filter==='fan')!;
  trigger.setAttribute('aria-expanded','true');
  dialogCleanup=()=>trigger.setAttribute('aria-expanded','false');
  renderFan(body,project,id,personLabel,id=>jumpToPerson(id,true,true),openFan);
  body.querySelector('.history-tools')!.append(button('К дереву',closeDialog));
  dialog.scrollTop=0;
}

function reviewSiblings(review:ReturnType<typeof siblingReview>) {
  const body=showDialog('Братья и сёстры'), people=new Map(project.people.map(p=>[p.id,p]));
  const note=document.createElement('p'); note.textContent='Разные родители могут быть указаны верно. Связи остаются без изменений.';
  body.append(note);
  const card=(id:string)=>{
    const p=people.get(id)!;
    return houseColor(button(personLabel(p),()=>{ $('close-stats').click(); jumpToPerson(id,true,true); }),p);
  };
  function* rows() {
    for(const [parent,groups] of review.families) {
      const section=document.createElement('section'); section.className='sibling-group';
      section.append('Общий родитель ',card(parent)); body.append(section);
      for(const [second,children] of groups) {
        const group=document.createElement('div'); group.className='history-tools';
        group.append('Второй родитель ',second?card(second):'не указан');
        section.append(group);
        const cards=document.createElement('div'); cards.className='history-tools'; section.append(cards);
        for(const child of children) {cards.append(card(child));yield;}
      }
    }
  }
  const iterator=rows();
  const more=button('Показать ещё',()=>{
    more.remove();
    for(let i=0;i<60;i++) if(iterator.next().done)return;
    body.append(more);
  });
  more.click();
}

function historyDate(original?:Person['birth']) {
  const root=document.createElement('label'), field=document.createElement('input'), era=document.createElement('select');
  configureDateField(field,era,original);
  field.setAttribute('aria-label','Дата'); era.setAttribute('aria-label','Эра');
  field.placeholder+=' или ~1955';
  root.append('Дата',field,era);
  return {root,changed:()=>field.value!==field.dataset.renderedValue || era.value!==era.dataset.renderedValue,
    read:()=>parseDateField(field,era,original)};
}

function eventEditor(person:Person,back:()=>void,event?:LifeEvent) {
  const body=showDialog(personLabel(person)), title=document.createElement('input'), description=document.createElement('textarea');
  const when=historyDate(event?.date), error=document.createElement('p'); error.setAttribute('role','alert');
  title.placeholder='Событие'; title.setAttribute('aria-label','Событие'); title.value=event?.title ?? '';
  description.placeholder='Описание'; description.setAttribute('aria-label','Описание'); description.value=event?.description ?? '';
  dialogHasDraft=()=>when.changed() || title.value!==(event?.title ?? '') || description.value!==(event?.description ?? '');
  body.append(title,when.root,description,error,button('Сохранить событие',()=>{
    try {
      const date=when.read();
      if(!date || !title.value.trim()) throw Error('Укажите событие и дату.');
      const item={id:event?.id ?? crypto.randomUUID(),date,title:title.value.trim(),description:description.value};
      change(()=>{if(event) Object.assign(event,item); else (person.events ??= []).push(item);});
      back();
    } catch(e) {error.textContent=(e as Error).message;}
  }),button('Отмена',back));
  if(event) body.append(button('Удалить событие',()=>{
    if(confirm('Удалить событие?')) {change(()=>{person.events=person.events!.filter(e=>e.id!==event.id);});back();}
  }));
}

function timeline(id?:string) {
  const body=showDialog('Хронология'), picker=personPicker('Человек',id);
  picker.select.options[0]!.textContent='Всё дерево';
  const person=project.people.find(p=>p.id===id);
  picker.select.onchange=()=>timeline(picker.select.value || undefined);
  const back=()=>timeline(id);
  body.append(picker.root);
  if(!viewing) body.append(button('Добавить событие',()=>{
    if(person) return eventEditor(person,back);
    const choose=personPicker('Участник события',selected);
    const content=showDialog('Новое событие');
    const next=button('Продолжить',()=>{const p=project.people.find(p=>p.id===choose.select.value);if(p)eventEditor(p,back);});
    next.disabled=!choose.select.value; choose.select.onchange=()=>{next.disabled=!choose.select.value;};
    content.append(choose.root,next,button('Назад',back));
  }));
  const entries=historyEntries(project,id?new Set([id]):undefined);
  const list=document.createElement('div'); list.className='history-list'; body.append(list);
  let index=0;
  const more=button('Показать ещё',()=>{
    for(const e of entries.slice(index,index+80)) {
      const row=document.createElement('div');
      const open=button('',()=>{ if(e.media) mediaViewer(e.media,back); else jumpToPerson(e.person!.id,true,true); });
      const time=document.createElement('strong'); time.textContent=formatDate(e.date,false,project.calendar);
      open.append(time,e.title);
      if(!person && e.person) open.append(' — '+personLabel(e.person));
      if(e.event?.description) {const text=document.createElement('small');text.textContent=e.event.description;open.append(text);}
      row.append(open);
      if(e.event && !viewing) row.append(button('Изменить',()=>eventEditor(e.person!,back,e.event)));
      list.append(row);
    }
    index+=80; more.hidden=index>=entries.length;
  });
  body.append(more);more.click();
  if(!entries.length) list.textContent='Пока нет событий с датами.';
}

$('timeline').onclick=()=>{if(commitQuick() && commitForm())timeline();};
$('life-events').onclick=()=>{if(commitQuick() && commitForm())timeline(selected);};
$('book').onclick=()=>{
  if(commitQuick() && commitForm()) previewBook(showDialog('Семейная книга'),project,personPicker('Начать с',selected),
    p=>displayName(p,project.view.settings,getSuffixes().get(p.id)) || personLabel(p),window.desktop.exportBook);
};
