import { isDeepStrictEqual } from 'node:util';
import { defaultView } from '../dist/domain.js';
import { validate } from '../dist/persistence.js';

export const previewUrl = id => `/api/media/${encodeURIComponent(id)}/preview`;
const collections = ['people', 'houses', 'relationships', 'descentLinks', 'marriages', 'media', 'species', 'races'];
const classificationFields = ['speciesId','raceId','pet'];
const mutableFields = {
  people: ['names','additionalNames','lifeStatus','sex','suffixMode','birth','death','biography','biographyHistory','biographyTabs','events','birthplace','residence','houseId','portraitId',...classificationFields],
  houses: ['name','color'], relationships: ['kind','parentId','childId','order','role'],
  descentLinks: ['ancestorId','descendantId'], marriages: ['partnerIds','start','end'],
  media: ['motion','title','caption','kind','personIds','authorIds','markers','archive'],
  species: ['name'], races: ['name','speciesId'],
};
const names = { people:'Люди', houses:'Дома', relationships:'Родители', descentLinks:'Потомки', marriages:'Браки', media:'Фото', species:'Виды', races:'Расы и породы', calendar:'Календарь', title:'Название' };

export class ConflictError extends Error {}

function inheritPortraits(base, people) {
  if (!base.view.portraits) return {};
  const previous = new Map(base.people.map(person => [person.id, person.portraitId]));
  return Object.fromEntries(people.flatMap(({id,portraitId}) => {
    const frame = base.view.portraits?.[id];
    return portraitId && previous.get(id) === portraitId && frame ? [[id,frame]] : [];
  }));
}

export function proposalPortraits(draft, base) {
  return draft.view.portraits ?? inheritPortraits(base,draft.people);
}

export function browserDraft(input, base) {
  if (!input || input.format !== 'yggdrasil' || input.schemaVersion !== 7 || input.id !== base.id) throw new ConflictError('Открыто другое дерево. Обновите страницу.');
  const result = { ...base, title:input.title, view:defaultView() };
  const olderBrowser = input.species===undefined && input.races===undefined;
  if (!input.calendar || !Array.isArray(input.calendar.calendars)) throw new Error('Неверный календарь.');
  result.calendar = { ...base.calendar, mode:input.calendar.mode, currentYear:input.calendar.currentYear,
    calendars:input.calendar.calendars, activeCalendarId:input.calendar.calendars.some(c=>c?.id===base.calendar.activeCalendarId)
      ? base.calendar.activeCalendarId : input.calendar.calendars[0]?.id };
  for (const key of collections) {
    if (olderBrowser && (key==='species' || key==='races')) continue;
    if (!Array.isArray(input[key]) || input[key].length > 250_000) throw new Error('Неверный список записей.');
    const originals = new Map((base[key] ?? []).map(item=>[item.id,item]));
    result[key] = input[key].map(item => {
      if (!item || typeof item.id !== 'string') throw new Error('Неверная запись.');
      const record = { ...originals.get(item.id), id:item.id };
      for (const field of mutableFields[key]) {
        if (olderBrowser && key==='people' && classificationFields.includes(field)) continue;
        if (['biographyTabs','events','archive','motion'].includes(field) && !Object.hasOwn(item,field)) continue;
        delete record[field];
        if (Object.hasOwn(item,field)) record[field]=item[field];
      }
      if (key==='media') record.dataUrl=previewUrl(item.id);
      return record;
    });
  }
  const people = new Set(result.people.map(person=>person.id));
  const removed = new Set(base.people.filter(person=>!people.has(person.id)).map(person=>person.id));
  removeMissingAuthors(result, id=>removed.has(id));
  result.view.portraits = input.view?.portraits === undefined ? inheritPortraits(base,result.people) : input.view.portraits;
  return result;
}

export function validateShared(project) {
  validate(project, new Map(project.media.map(m=>[m.id,previewUrl(m.id)])));
}

// Merge each changed field with the latest published value. All operations are committed together.
export function mergeProject(base, draft, current, changes) {
  if (base.id!==current.id) throw new ConflictError('После отправки был опубликован другой проект.');
  const merged={ ...current };
  const choose = (before, after, live, path) => {
    if (isDeepStrictEqual(before,after)) return live;
    changes?.push({ path,before,after });
    if (isDeepStrictEqual(live,before) || isDeepStrictEqual(live,after)) return after;
    if (changes) { changes.at(-1).conflict=true; return live; }
    throw new ConflictError(`Изменилось после отправки: ${path}.`);
  };
  for (const key of ['title','calendar']) merged[key]=choose(base[key],draft[key],current[key],names[key]);
  for (const key of collections) {
    if (base[key]===undefined && draft[key]===undefined && current[key]===undefined) continue;
    const before=new Map((base[key] ?? []).map(item=>[item.id,item])), after=new Map((draft[key] ?? base[key] ?? []).map(item=>[item.id,item]));
    const live=new Map((current[key] ?? []).map(item=>[item.id,item]));
    for (const id of new Set([...before.keys(),...after.keys()])) {
      const a=before.get(id), b=after.get(id), c=live.get(id);
      if (isDeepStrictEqual(a,b)) continue;
      const label = [names[key], b?.names?.display ?? [b?.names?.family,b?.names?.given].filter(Boolean).join(' '), id].filter(Boolean).join(' / ');
      let item;
      if (!a || !b || !c) item=choose(a,b,c,label);
      else {
        item={ ...c };
        for (const field of mutableFields[key]) {
          if (field==='names') {
            item.names={ ...c.names };
            for (const name of new Set([...Object.keys(a.names),...Object.keys(b.names)])) {
              const value=choose(a.names[name],b.names[name],Object.hasOwn(c.names,name)?c.names[name]:undefined,`${label} / ${name}`);
              if (value===undefined) delete item.names[name];
              else Object.defineProperty(item.names,name,{ value, enumerable:true, configurable:true, writable:true });
            }
          } else {
            const value=choose(a[field],b[field],c[field],`${label} / ${field}`);
            if (value===undefined) delete item[field]; else item[field]=value;
          }
        }
      }
      if (item===undefined) live.delete(id); else live.set(id,item);
    }
    merged[key]=[...live.values()];
  }
  pruneView(merged);
  const remaining = new Set(merged.people.map(person=>person.id));
  removeMissingAuthors(merged, id=>!remaining.has(id));
  const before = base.view.portraits ?? {}, after = proposalPortraits(draft,base), live = current.view.portraits ?? {};
  const ids = new Set([...Object.keys(before),...Object.keys(after),...Object.keys(live)]);
  if (!ids.size) return merged;
  const pictures = project => new Map(project.people.map(({id,portraitId}) => [id,portraitId]));
  const basePictures=pictures(base), draftPictures=pictures(draft), livePictures=pictures(current);
  const mergedPeople=new Map(merged.people.map(person=>[person.id,person]));
  const portrait = (pictureMap, frames, id) => pictureMap.get(id) ? { photo:pictureMap.get(id), frame:frames[id] } : undefined;
  merged.view.portraits = Object.fromEntries([...ids].flatMap(id => {
    const person=mergedPeople.get(id), label=person?.names.display || [person?.names.family,person?.names.given].filter(Boolean).join(' ') || id;
    const selection = choose(portrait(basePictures,before,id),portrait(draftPictures,after,id),portrait(livePictures,live,id),`Кадрирование аватарки / ${label}`);
    return selection?.frame && selection.photo === person?.portraitId ? [[id,selection.frame]] : [];
  }));
  return merged;
}

function removeMissingAuthors(project, missing) {
  project.people = project.people.map(person => {
    const tabs = person.biographyTabs;
    if (!Array.isArray(tabs) || !tabs.some(tab=>tab?.authorId && missing(tab.authorId))) return person;
    return { ...person, biographyTabs:tabs.map(tab => {
      if (!tab?.authorId || !missing(tab.authorId)) return tab;
      const { authorId, ...entry } = tab;
      return entry;
    }) };
  });
}

export function pruneView(project) {
  const ids=new Set(project.people.map(p=>p.id)), houses=new Set(project.houses.map(h=>h.id));
  const view={ ...project.view };
  for (const key of ['nodes','portraits']) if (view[key]) view[key]=Object.fromEntries(Object.entries(view[key]).filter(([id])=>ids.has(id)));
  const children=new Map();
  for (const { parentId, childId } of project.relationships) {
    const ids=children.get(parentId) ?? new Set(); ids.add(childId); children.set(parentId,ids);
  }
  view.childOrder=Object.fromEntries(Object.entries(view.childOrder).filter(([id])=>ids.has(id))
    .map(([id,order])=>[id,order.filter(child=>children.get(id)?.has(child))]));
  if (view.addedUnderFilter) view.addedUnderFilter=view.addedUnderFilter.filter(id=>ids.has(id));
  if (!ids.has(view.focusId)) { delete view.focusId; if (view.filter!=='pets') view.filter='all'; }
  if (!ids.has(view.egoId)) { delete view.egoId; view.layoutMode='basic'; }
  if (!houses.has(view.houseId)) delete view.houseId;
  if (view.houseFilter) view.houseFilter={ ...view.houseFilter, ids:view.houseFilter.ids.filter(id=>houses.has(id)) };
  project.view=view;
}
