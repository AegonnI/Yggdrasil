import {randomUUID} from 'node:crypto';
import {addPerson,addDescentLink,assignPrimaryParent,assignSecondaryParent,type Project} from '../domain.js';
import {parseDate,datesReversed} from '../dates.js';
import {validate} from '../persistence.js';
import {label, dateOf} from './read.js';
import type {Args} from './tools.js';

export function change(p:Project,name:string,a:Args,knownMedia?:ReadonlyMap<string,string>){
  const find=(id:unknown)=>{
    const x=p.people.find(person=>person.id===id);
    if(!x)throw Error('PERSON_NOT_FOUND');
    return x;
  };
  const date=(v:unknown)=>{
    const d=parseDate(String(v));
    if(!d)throw Error('BAD_DATE');
    return d;
  };
  const diff:{field:string;before:unknown;after:unknown}[]=[];
  const log=(field:string,before:unknown,after:unknown)=>{
    if(JSON.stringify(before)!==JSON.stringify(after))diff.push({field,before:before??null,after:after??null});
  };
  let target:unknown;
  if(name==='plan_document'){
    const m=p.media.find(m=>m.id===a.documentId&&m.kind==='document');
    if(!m)throw Error('DOCUMENT_NOT_FOUND');
    target={documentId:m.id,title:m.title};
    for(const k of ['title','caption'] as const)if(a[k]){log(k,m[k],a[k]);m[k]=String(a[k]);}
    if(a.source){log('source',m.archive?.source,a.source);(m.archive??={}).source=String(a.source);}
    if(a.date){const d=date(a.date);log('date',dateOf(m.archive?.date),d);(m.archive??={}).date=d;}
  }else if(name==='plan_primary_parent'){
    const from=find(a.parentId),to=find(a.childId);
    const links=p.relationships.filter(r=>r.childId===to.id);
    if(!links.some(r=>r.parentId===from.id&&r.role==='secondary'))throw Error('SECONDARY_REQUIRED');
    if(links.filter(r=>r.role!=='secondary').length>1)throw Error('AMBIGUOUS_PRIMARY');
    const roles=()=>links.map(r=>({parentId:r.parentId,role:r.role??'primary'}));
    const before=roles();
    assignPrimaryParent(p,to.id,from.id);
    target={childId:to.id,child:label(to),primary:label(from)};
    log('parents',before,roles());
  }else if(name==='plan_marriage'){
    const first=find(a.firstId),second=find(a.secondId);
    const previous=p.marriages.find(m=>m.id===a.marriageId);
    if(first===second || (a.marriageId&&(!previous||!previous.partnerIds.includes(first.id)||!previous.partnerIds.includes(second.id))))
      throw Error('INVALID_PARTNERS');
    target={first:label(first),second:label(second)};
    const next={...previous,id:previous?.id??randomUUID(),partnerIds:previous?.partnerIds??[first.id,second.id] as [string,string],
      ...a.start?{start:date(a.start)}:{},...a.end?{end:date(a.end)}:{}};
    if(!previous&&p.marriages.some(m=>m.partnerIds.includes(first.id)&&m.partnerIds.includes(second.id)&&
       JSON.stringify([m.start,m.end])===JSON.stringify([next.start,next.end])))throw Error('DUPLICATE_MARRIAGE');
    log('marriage',previous,next);
    if(previous)Object.assign(previous,next);else p.marriages.push(next);
  }else if(name==='plan_link'){
    const from=find(a.parentId),to=find(a.childId);
    if(from===to||p.relationships.some(r=>r.childId===to.id&&(r.parentId===from.id||(r.role??'primary')===a.role))
      ||p.descentLinks.some(r=>r.ancestorId===from.id&&r.descendantId===to.id))throw Error('DUPLICATE_OR_OCCUPIED');
    if(a.role==='descent')addDescentLink(p,from.id,to.id);
    else {
      if(datesReversed(from.birth,to.birth))throw Error('PARENT_BORN_LATER');
      if(a.role==='primary')assignPrimaryParent(p,to.id,from.id);
      else assignSecondaryParent(p,to.id,from.id);
    }
    target={parent:label(from),child:label(to)};
    log('link',null,{parentId:from.id,childId:to.id,role:a.role});
  }else{
    const create=name==='plan_create_person';
    const x=find(create?addPerson(p):a.id);
    target={id:x.id,name:label(x)};
    if(name==='plan_biography'){
      if(a.title){
        if(a.tabId)throw Error('AMBIGUOUS_TAB');
        const tab={id:randomUUID(),title:String(a.title),text:String(a.text),
          ...a.authorId?{authorId:find(a.authorId).id}:{},...a.source?{source:String(a.source)}:{}};
        (x.biographyTabs??=[]).push(tab);log('tab',null,tab);
      }else{
        if(a.authorId||a.source)throw Error('TITLE_REQUIRED');
        const tab=x.biographyTabs?.find(t=>t.id===a.tabId);
        if(a.tabId&&!tab)throw Error('TAB_NOT_FOUND');
        const old=tab?tab.text:x.biography;
        log(tab?'tab '+tab.id+' '+tab.title:'biography',old,a.text);
        if(tab){(tab.history??=[]).push(old);tab.text=String(a.text);}
        else {(x.biographyHistory??=[]).push(old);x.biography=String(a.text);}
      }
    }else if(name==='plan_event'){
      const previous=x.events?.find(e=>e.id===a.eventId);
      if(a.eventId&&!previous)throw Error('EVENT_NOT_FOUND');
      const next={...previous,id:previous?.id??randomUUID(),title:String(a.title),date:date(a.date),
        ...a.description?{description:String(a.description)}:{}};
      log('event',previous,next);
      if(previous)Object.assign(previous,next);else (x.events??=[]).push(next);
    }else if(create||name==='plan_update_person'){
      if(create)log('newPerson',null,x.id);
      for(const key of ['given','family','patronymic','display','middle'])if(a[key]){
        log(key,x.names[key],a[key]);x.names[key]=String(a[key]);
      }
      for(const key of ['birth','death'] as const)if(a[key]){
        const d=date(a[key]);log(key,dateOf(x[key]),d);x[key]=d;
      }
      for(const key of ['sex','lifeStatus','houseId'] as const)if(a[key]){
        log(key,x[key],a[key]);Object.assign(x,{[key]:a[key]});
      }
      if((a.birth||a.death||a.lifeStatus)&&(datesReversed(x.birth,x.death)||(x.death&&x.lifeStatus==='alive')))throw Error('CONFLICTING_DATES');
      if(a.birth)for(const r of p.relationships){
        if((r.parentId===x.id&&datesReversed(x.birth,find(r.childId).birth))||
          (r.childId===x.id&&datesReversed(find(r.parentId).birth,x.birth)))throw Error('PARENT_BORN_LATER');
      }
    }else throw Error('UNKNOWN_TOOL');
  }
  if(!diff.length)throw Error('NO_CHANGE');
  validate(p,knownMedia);
  return {operation:name,target,diff};
}
