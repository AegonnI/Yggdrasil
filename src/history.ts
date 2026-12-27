import type { Project, PartialDate, Media, Person, LifeEvent } from './domain.js';

export function parentsOf(project: Project) {
  const index = new Map<string,string[]>();
  for (const link of project.relationships) {
    const ids = index.get(link.childId) ?? [];
    if (link.role === 'secondary') ids.push(link.parentId);
    else ids.unshift(link.parentId);
    index.set(link.childId,ids);
  }
  return index;
}

// One group per common parent, one row per child even for very large families.
export function siblingReview(project: Project, visible: Set<string>) {
  const families = new Map<string,Map<string | undefined,string[]>>();
  for (const [child,parents] of parentsOf(project)) {
    if (!visible.has(child)) continue;
    for (const parent of parents) {
      const groups = families.get(parent) ?? new Map<string | undefined,string[]>();
      const second = parents.find(id=>id!==parent);
      const group = groups.get(second) ?? [];
      group.push(child);
      groups.set(second,group);
      families.set(parent,groups);
    }
  }
  const people = new Set<string>();
  for (const [id,groups] of families) {
    if (groups.size < 2 && (groups.get(undefined)?.length ?? 0)<2) families.delete(id);
    else for (const children of groups.values()) for (const child of children) people.add(child);
  }
  return { families, people };
}

export function fanSlots(project: Project, root: string, depth=5) {
  const parents=parentsOf(project);
  const slots: {id?:string; level:number; position:number}[]=[{id:root,level:0,position:0}];
  for (const slot of slots) {
    if (!slot.id || slot.level>=Math.min(7,depth)) continue;
    const ids=parents.get(slot.id) ?? [];
    for (let i=0;i<2;i++) slots.push({id:ids[i],level:slot.level+1,position:slot.position*2+i});
  }
  return slots;
}

export function branch(project: Project, root: string, mode: string) {
  const links=new Map<string,string[]>();
  for (const {parentId,childId} of project.relationships) {
    const from=mode==='ancestors'?childId:parentId;
    const ids=links.get(from) ?? [];
    ids.push(mode==='ancestors'?parentId:childId);
    links.set(from,ids);
  }
  const ids=new Set([root]);
  if (mode!=='person') for (const id of ids) for (const next of links.get(id) ?? []) ids.add(next);
  return ids;
}

export function mediaPeople(m: Media) {
  return [...new Set([...m.personIds,...m.authorIds,...Array.from(m.caption.matchAll(/\[[^\]]*\]\(person:([^)]*)\)/g),x=>x[1]!)])];
}

export interface Entry { date:PartialDate; title:string; person?:Person; media?:Media; event?:LifeEvent }
function order(d:PartialDate) {
  const p=d.range?.[0] ?? d.alternatives?.[0] ?? d;
  return [p.year ?? Infinity,p.month ?? 0,p.day ?? 0] as const;
}
export function historyEntries(project: Project, ids?:Set<string>) {
  const entries:Entry[]=[];
  for (const person of project.people) {
    if (ids && !ids.has(person.id)) continue;
    if (person.birth) entries.push({date:person.birth,title:'Рождение',person});
    if (person.death) entries.push({date:person.death,title:'Смерть',person});
    for (const event of person.events ?? []) entries.push({date:event.date,title:event.title,person,event});
  }
  for (const media of project.media) if (media.archive?.date && (!ids || mediaPeople(media).some(id=>ids.has(id)))) {
    entries.push({date:media.archive.date,title:media.title || (media.kind==='document'?'Документ':'Изображение'),media});
  }
  return entries.sort((a,b)=>{
    const x=order(a.date), y=order(b.date);
    return x[0]-y[0] || x[1]-y[1] || x[2]-y[2];
  });
}
