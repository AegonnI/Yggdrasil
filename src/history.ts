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

interface FanSlot {
  id?:string; level:number; start:number; span:number; weight:number; first?:number;
}

// Longest path through the ancestor DAG, without recursively unfolding shared branches.
export function fanLayout(project: Project, root: string) {
  const parents=parentsOf(project), pending=new Map<string,number>(), reachable=new Set([root]);
  for(const id of reachable) for(const parent of parents.get(id) ?? []) {
    reachable.add(parent);
    pending.set(parent,(pending.get(parent) ?? 0)+1);
  }
  const queue=[root], levels=new Map([[root,0]]), paths=new Map([[root,1]]);
  let maximum=1, occurrences=0;
  for(const id of queue) {
    const level=levels.get(id)!;
    maximum=Math.max(maximum,level);
    occurrences+=paths.get(id)!;
    for(const parent of parents.get(id) ?? []) {
      levels.set(parent,Math.max(level+1,levels.get(parent) ?? 0));
      paths.set(parent,(paths.get(parent) ?? 0)+paths.get(id)!);
      pending.set(parent,pending.get(parent)!-1);
      if(!pending.get(parent)) queue.push(parent);
    }
  }
  // With severe pedigree collapse repeated sectors remain selectable, but their
  // ancestors are expanded once at the deepest occurrence. No generation is lost.
  const share=occurrences>Math.max(4000,4*reachable.size);
  function slots(depth=maximum) {
    const result:FanSlot[]=[{id:root,level:0,start:0,span:1,weight:1}];
    const expanded=new Set<string>();
    for(const slot of result) {
      if(!slot.id || slot.level>=Math.min(depth,maximum))continue;
      if(share && (expanded.has(slot.id) || slot.level!==levels.get(slot.id)))continue;
      expanded.add(slot.id);
      const ids=parents.get(slot.id) ?? [];
      slot.first=result.length;
      for(let i=0;i<2;i++)result.push({id:ids[i],level:slot.level+1,start:0,span:0,weight:1});
    }
    // Allocate angular space by leaves. A single known line no longer halves at every ring.
    for(let i=result.length-1;i>=0;i--) {
      const slot=result[i]!;
      if(slot.first!==undefined)slot.weight=result[slot.first]!.weight+result[slot.first+1]!.weight;
    }
    for(const slot of result) if(slot.first!==undefined) {
      const a=result[slot.first]!,b=result[slot.first+1]!;
      // Keep the two parental halves balanced, then weight by descendants of each sector.
      a.start=slot.start;a.span=slot.level===0?0.5:slot.span*a.weight/slot.weight;
      b.start=a.start+a.span;b.span=slot.span-a.span;
    }
    return result;
  }
  return {maximum,slots};
}

export function fanSlots(project:Project,root:string,depth?:number) {
  return fanLayout(project,root).slots(depth);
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
