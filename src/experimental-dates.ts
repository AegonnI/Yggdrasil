import type { DatePoint, PartialDate, Person, Project } from './domain.js';
import { dateBounds, pointValid } from './dates.js';
import { YEAR_LIMIT } from './calendars.js';

interface Years { low: number; high: number; center: number }
interface Evidence { year: number; weight: number }
export interface DateEstimate { birth?: PartialDate; death?: PartialDate }
export type DateEstimates = ReadonlyMap<string,DateEstimate>;

function years(date?:PartialDate): Years | undefined {
  let bounds=dateBounds(date);
  if (!bounds && date?.alternatives) {
    const dated=date.alternatives.filter(point=>point.year!==undefined);
    if (dated.length) bounds=dateBounds({ alternatives:dated });
  }
  if(!bounds)return;
  const low=bounds[0][0]!, high=bounds[1][0]!;
  return {low,high,center:(low+high)/2};
}
function quantile(values: Evidence[], fraction:number): number {
  const target=values.reduce((sum,value)=>sum+value.weight,0)*fraction;
  let cumulative=0;
  for(const value of values){cumulative+=value.weight;if(cumulative>=target)return value.year;}
  return values.at(-1)!.year;
}
function typical(values:number[], fallback:number): number {
  values.sort((a,b)=>a-b);
  return values.length ? (values[Math.floor((values.length-1)/2)]!+values[Math.floor(values.length/2)]!)/2:fallback;
}
function estimate(values:Evidence[],spread:number,min:number,max:number): PartialDate | undefined {
  if(!values.length||min>max)return;
  values.sort((a,b)=>a.year-b.year);
  const center=Math.max(min,Math.min(max,quantile(values,.5)));
  const low=Math.max(-YEAR_LIMIT,min,Math.floor(Math.min(center-spread,quantile(values,.25))));
  const high=Math.min(YEAR_LIMIT,max,Math.ceil(Math.max(center+spread,quantile(values,.75))));
  if(low>high)return;
  return low===high?{year:low,approximate:true}:{range:[{year:low},{year:high}]};
}
function includeRecordedMonth(guess?: PartialDate, recorded?: PartialDate): PartialDate | undefined {
  if (!guess || recorded?.month===undefined) return guess;
  const components = { month:recorded.month, day:recorded.day };
  const fill = (point: DatePoint) => ({ ...point, ...components });
  if (guess.range) {
    const range = guess.range.map(fill) as [DatePoint,DatePoint];
    return range.every(pointValid) ? { range } : guess;
  }
  const point = fill(guess);
  return pointValid(point) ? point : guess;
}

function birthProjections(project: Project, anchors: ReadonlyMap<string, number>, parentAge: number, current: number, lifespan: number) {
  const links = new Map<string, { id: string; offset: number }[]>();
  function link(from: string, to: string, offset: number) {
    const neighbors = links.get(from) ?? [];
    neighbors.push({ id: to, offset }); links.set(from, neighbors);
  }
  for (const { parentId, childId } of project.relationships) {
    link(parentId,childId,parentAge); link(childId,parentId,-parentAge);
  }
  for (const { partnerIds: [a,b] } of project.marriages) { link(a,b,0); link(b,a,0); }
  const projected = new Map(anchors);
  function spread(queue: string[]) {
    for (let i = 0; i < queue.length; i++) {
      const id = queue[i]!, year = projected.get(id)!;
      for (const neighbor of links.get(id) ?? []) {
        if (projected.has(neighbor.id)) continue;
        projected.set(neighbor.id,year + neighbor.offset); queue.push(neighbor.id);
      }
    }
  }
  spread([...anchors.keys()]);
  const byId = new Map(project.people.map(p => [p.id,p]));
  for (const person of project.people) {
    if (projected.has(person.id)) continue;
    const component = [person.id]; projected.set(person.id,0); spread(component);
    const latest = component.reduce((year,id) => Math.max(year,projected.get(id)!),-Infinity);
    const hasLiving = component.some(id => byId.get(id)?.lifeStatus !== 'dead');
    const reference = current - (hasLiving ? 40 : lifespan);
    for (const id of component) projected.set(id,projected.get(id)! + reference - latest);
  }
  return projected;
}

/** Keep local recorded evidence strongest, with a projection for otherwise undated branches. */
export function inferDates(project:Project, spread:number, now=new Date()): Map<string,DateEstimate> {
  const current=project.calendar.mode==='fantasy'?project.calendar.currentYear:now.getFullYear();
  const firstYear=project.calendar.mode==='fantasy' ? -YEAR_LIMIT : 1;
  const recorded=new Map(project.people.map(p=>[p.id,{birth:years(p.birth),death:years(p.death)}]));
  const parents=new Map<string,Set<string>>(), children=new Map<string,Set<string>>();
  const partners=new Map<string,Set<string>>(), weddings=new Map<string,Years[]>();
  const parentalAges:number[]=[], weddingAges:number[]=[], lifespans:number[]=[];
  function add(index:Map<string,Set<string>>,id:string,value:string) {
    const group=index.get(id)??new Set<string>();group.add(value);index.set(id,group);
  }
  for(const r of project.relationships) {
    add(parents,r.childId,r.parentId); add(children,r.parentId,r.childId);
    const parent=recorded.get(r.parentId)?.birth, child=recorded.get(r.childId)?.birth;
    if(parent&&child&&child.center-parent.center>=12&&child.center-parent.center<=65)parentalAges.push(child.center-parent.center);
  }
  for(const m of project.marriages) {
    const [a,b]=m.partnerIds;add(partners,a,b);add(partners,b,a);
    const date=years(m.start);if(!date)continue;
    for(const id of m.partnerIds) {
      const group=weddings.get(id)??[];group.push(date);weddings.set(id,group);
      const birth=recorded.get(id)?.birth, age=birth?date.center-birth.center:0;
      if(age>=12&&age<=100)weddingAges.push(age);
    }
  }
  for(const {birth,death} of recorded.values()) if(birth&&death&&death.center-birth.center>=15&&death.center-birth.center<=115)
    lifespans.push(death.center-birth.center);
  const parentAge=typical(parentalAges,28), weddingAge=typical(weddingAges,26), lifespan=typical(lifespans,75);
  const anchors = new Map<string,number>();
  for (const [id,{birth,death}] of recorded) {
    const wedding = weddings.get(id)?.[0];
    if (birth) anchors.set(id,birth.center);
    else if (death) anchors.set(id,death.center-lifespan);
    else if (wedding) anchors.set(id,wedding.center-weddingAge);
  }
  const projected = birthProjections(project,anchors,parentAge,current,lifespan);
  const result=new Map<string,DateEstimate>();
  for(const person of project.people) {
    const id=person.id, known=recorded.get(id)!, p=parents.get(id)??[], c=children.get(id)??[];
    const evidence:Evidence[]=[];
    let birthMin=firstYear, birthMax=Math.min(current,known.death?.high??current), livedUntil=firstYear;
    for(const child of c) {
      const birth=recorded.get(child)?.birth;if(!birth)continue;
      evidence.push({year:birth.center-parentAge,weight:3});birthMax=Math.min(birthMax,birth.high-12);
      livedUntil=Math.max(livedUntil,birth.low-1);
    }
    const siblings=new Set<string>();
    for(const parent of p) {
      const birth=recorded.get(parent)?.birth;
      if(birth){evidence.push({year:birth.center+parentAge,weight:3});birthMin=Math.max(birthMin,birth.low+12);}
      for(const sibling of children.get(parent)??[]) if(sibling!==id)siblings.add(sibling);
    }
    for(const spouse of partners.get(id)??[]) {
      const birth=recorded.get(spouse)?.birth;if(birth)evidence.push({year:birth.center,weight:1});
    }
    for(const sibling of siblings) {
      const birth=recorded.get(sibling)?.birth;if(birth)evidence.push({year:birth.center,weight:1});
    }
    for(const date of weddings.get(id)??[]) {
      evidence.push({year:date.center-weddingAge,weight:3});birthMax=Math.min(birthMax,date.high-12);
      livedUntil=Math.max(livedUntil,date.low);
    }
    if(known.death)evidence.push({year:known.death.center-lifespan,weight:2});
    const projectedYear = projected.get(id)!;
    const plausibleYear = person.lifeStatus === 'alive' ? Math.max(current-110,projectedYear)
      : person.lifeStatus === 'dead' ? Math.min(current-lifespan,projectedYear) : projectedYear;
    const fallback = [{year:plausibleYear,weight:1}];
    const birth=known.birth ? undefined : includeRecordedMonth(
      estimate(evidence.length ? evidence : fallback,spread,birthMin,birthMax)
      ?? estimate(fallback,spread,firstYear,Math.min(current,known.death?.high??current)),person.birth);
    const base=known.birth??years(birth), deathMin=Math.max(livedUntil,base?.low??firstYear);
    let death:PartialDate|undefined;
    if(!known.death&&person.lifeStatus!=='alive'&&base) {
      const expected=Math.max(deathMin,base.center+lifespan);
      const uncertainty=spread+(base.high-base.low)/2;
      if(person.lifeStatus==='dead'||expected+uncertainty<current)
        death=includeRecordedMonth(estimate([{year:expected,weight:1}],uncertainty,deathMin,current),person.death);
    }
    if(birth||death)result.set(id,{birth,death});
  }
  return result;
}
export function withEstimatedDates(person:Person, estimated?:DateEstimate): Person {
  return estimated?{...person,birth:estimated.birth??person.birth,death:estimated.death??person.death}:person;
}
