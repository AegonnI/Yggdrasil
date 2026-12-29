import type {Project,Person,PartialDate} from '../domain.js';
import {historyEntries,mediaPeople,parentsOf,siblingReview} from '../history.js';
import {datesReversed} from '../dates.js';
import {automaticSuffixes} from '../naming.js';
import type {Args} from './tools.js';

const short=(s?:string,n=150)=>s && s.length>n?s.slice(0,n)+'…':s;
const norm=(s:string)=>s.normalize('NFKC').toLowerCase().replaceAll('ё','е');
const point=({year,month,day,approximate,calendarId,eraId}:PartialDate)=>({year,month,day,approximate,calendarId,eraId});
export const dateOf=(d?:PartialDate)=>d && ({...point(d),range:d.range?.map(point),alternatives:d.alternatives?.map(point)});
export function label(p:Person) {
  const n=p.names;
  return short(n.display||[n.family,n.given,n.patronymic,n.middle].filter(Boolean).join(' '));
}
export function reader(p:Project) {
  const byId=new Map(p.people.map(x=>[x.id,x])), houses=new Map(p.houses.map(h=>[h.id,h.name]));
  const parents=parentsOf(p), children=new Map<string,string[]>(), keys=new Map<string,string>();
  for(const r of p.relationships){
    const ids=children.get(r.parentId)??[]; ids.push(r.childId);children.set(r.parentId,ids);
  }
  let suffixes:Map<string,string>|undefined;
  const person=(id:string)=>{const x=byId.get(id);if(!x)throw Error('PERSON_NOT_FOUND');return x;};
  const summary=(x:Person)=>({id:x.id,name:label(x),house:short(houses.get(x.houseId??'')),birth:dateOf(x.birth),death:dateOf(x.death)});
  return (name:string,a:Args)=>{
    const start=Number(a.offset??0),limit=Number(a.limit??10);
    function page<T>(items:Iterable<T>){
      const rows:T[]=[];let i=0;
      for(const row of items){
        if(i++<start)continue;
        if(rows.length===limit)return {rows,next:start+limit};
        rows.push(row);
      }
      return {rows,next:null};
    }
    function text(value?:string){
      if(value===undefined)throw Error('NOT_FOUND');
      const end=start+Number(a.limit??1500);
      return {text:value.slice(start,end),next:end<value.length?end:null};
    }
    const id=String(a.id??'');
    if(id)person(id);
    switch(name){
      case 'houses':return page(p.houses.map(h=>({id:h.id,name:short(h.name)})));
      case 'search_people':{
        const tokens=norm(String(a.query)).trim().split(/\s+/);
        suffixes??=automaticSuffixes(p);
        return page((function*(){
          for(const x of p.people){
            let key=keys.get(x.id);
            if(key===undefined){
              key=norm([...Object.values(x.names),...x.additionalNames??[],houses.get(x.houseId??''),suffixes?.get(x.id)].join(' '));
              keys.set(x.id,key);
            }
            if(tokens.every(t=>key!.includes(t)))yield summary(x);
          }
        })());
      }
      case 'person':{
        const x=person(id),{given,family,patronymic,middle,display,suffix}=x.names;
        return {...summary(x),given:short(given),family:short(family),patronymic:short(patronymic),middle:short(middle),
          display:short(display),suffix:x.suffixMode==='manual'?short(suffix):(suffixes??=automaticSuffixes(p)).get(id),
          additionalNames:x.additionalNames?.slice(0,20).map(v=>short(v)),houseId:x.houseId,sex:x.sex,lifeStatus:x.lifeStatus,
          biographyLength:x.biography.length,tabs:x.biographyTabs?.length??0,events:x.events?.length??0};
      }
      case 'relatives':return page((function*(){
        for(const r of p.relationships){
          if(r.childId===id||r.parentId===id)yield {linkId:r.id,relation:r.childId===id?'parent':'child',role:r.role??'primary',
            ...summary(person(r.childId===id?r.parentId:r.childId))};
        }
        const siblings=new Set((parents.get(id)??[]).flatMap(k=>children.get(k)??[]));
        for(const k of siblings)if(k!==id)yield {relation:'sibling',...summary(person(k))};
        for(const m of p.marriages)if(m.partnerIds.includes(id))yield {relation:'spouse',marriageId:m.id,...summary(person(m.partnerIds.find(k=>k!==id)!)),start:dateOf(m.start),end:dateOf(m.end)};
        for(const r of p.descentLinks)if(r.ancestorId===id||r.descendantId===id)
          yield {relation:r.ancestorId===id?'unspecified_descendant':'unspecified_ancestor',...summary(person(r.ancestorId===id?r.descendantId:r.ancestorId))};
      })());
      case 'ancestors':case 'descendants':return page((function*(){
        const links=name==='ancestors'?parents:children, seen=new Set([id]),queue=[{key:id,depth:0}];
        for(const {key,depth} of queue){
          if(depth>=Number(a.depth??2))continue;
          for(const k of links.get(key)??[])if(!seen.has(k)){
            seen.add(k);yield {...summary(person(k)),depth:depth+1,via:key};
            queue.push({key:k,depth:depth+1});
          }
        }
      })());
      case 'biographies':{
        const x=person(id);
        return page([{title:'Основная',length:x.biography.length},...(x.biographyTabs??[]).map(t=>({title:t.title,tabId:t.id,authorId:t.authorId,source:t.source,length:t.text.length}))]);
      }
      case 'read_biography':return text(a.tabId?person(id).biographyTabs?.find(t=>t.id===a.tabId)?.text:person(id).biography);
      case 'events':return page((function*(){
        for(const e of historyEntries(p,id?new Set([id]):undefined))yield {id:e.person?.id,eventId:e.event?.id,mediaId:e.media?.id,
          date:dateOf(e.date),title:short(e.title),description:short(e.event?.description,400)};
      })());
      case 'documents':return page((function*(){
        for(const m of p.media)if(m.kind==='document'&&(!id||mediaPeople(m).includes(id)))yield {
          documentId:m.id,title:short(m.title),source:short(m.archive?.source,240),date:dateOf(m.archive?.date),
          people:mediaPeople(m).slice(0,10),captionLength:m.caption.length};
      })());
      case 'document_text':return text(p.media.find(m=>m.id===a.documentId&&m.kind==='document')?.caption);
      case 'review':return page((function*(){
        const siblings=siblingReview(p,new Set(byId.keys())).people;
        const primary=new Set<string>(),multiple=new Set<string>();
        for(const r of p.relationships)if(r.role!=='secondary'){
          if(primary.has(r.childId))multiple.add(r.childId);
          primary.add(r.childId);
        }
        for(const x of id?[person(id)]:p.people){
          const flags:string[]=[],ids=parents.get(x.id)??[];
          if(!ids.length)flags.push('no_parents');
          if(ids.length===1)flags.push('one_parent');
          if(multiple.has(x.id))flags.push('multiple_primary');
          if(ids.length&&!primary.has(x.id))flags.push('secondary_only');
          if(siblings.has(x.id))flags.push('check_other_parent');
          if(datesReversed(x.birth,x.death))flags.push('death_before_birth');
          if(x.death&&x.lifeStatus==='alive')flags.push('alive_with_death');
          for(const k of ids)if(datesReversed(person(k).birth,x.birth))flags.push('parent_born_later:'+k);
          if(flags.length)yield {...summary(x),flags};
        }
      })());
      default:throw Error('UNKNOWN_TOOL');
    }
  };
}
