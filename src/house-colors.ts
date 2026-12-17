import type { Project } from './domain.js';

const neutral = new Set(['#dfbf59', '#000000']);
type Lab = [number, number, number];
function lab(hex: string): Lab {
  const linear = (offset: number) => {
    const v = parseInt(hex.slice(offset,offset+2),16)/255;
    return v <= .04045 ? v/12.92 : ((v+.055)/1.055)**2.4;
  };
  const r=linear(1), g=linear(3), b=linear(5);
  const l=Math.cbrt(.41222147*r+.53633254*g+.05144599*b);
  const m=Math.cbrt(.21190350*r+.68069955*g+.10739696*b);
  const s=Math.cbrt(.08830246*r+.28171884*g+.62997870*b);
  return [.21045426*l+.79361779*m-.00407205*s,1.97799850*l-2.42859221*m+.45059371*s,.02590404*l+.78277177*m-.80867577*s];
}
const distance = (a: Lab,b: Lab) => Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
export function hexColor(hue: number, saturation: number, light: number): string {
  const chroma=saturation*Math.min(light,1-light);
  const component=(offset:number) => {
    const k=(offset+hue/30)%12;
    return Math.round(255*(light-chroma*Math.max(-1,Math.min(k-3,9-k,1)))).toString(16).padStart(2,'0');
  };
  return '#'+[0,8,4].map(component).join('');
}
export function hsl(hex: string) {
  const [r,g,b] = [1,3,5].map(i => parseInt(hex.slice(i,i+2),16)/255) as [number,number,number];
  const max = Math.max(r,g,b), min = Math.min(r,g,b), delta = max-min, light = (max+min)/2;
  const sector = max === r ? (g-b) : max === g ? b-r+2*delta : r-g+4*delta;
  return { hue: delta ? (360+60*sector/delta)%360 : 0, light, saturation: delta ? delta/(1-Math.abs(2*light-1)) : 0 };
}
const palette = Array.from({length:36},(_,i)=>[.56,.67,.77].map(light=>hexColor(i*10,.68,light))).flat()
  .map(hex=>({hex,lab:lab(hex)}));

/** Maximize the minimum perceptual distance from the closest houses. */
export function suggestHouseColor(p: Project, id: string, current: string, draftColors?: ReadonlyMap<string,string>): string {
  const graph=new Map<string,Set<string>>();
  function link(a:string,b:string) {
    for(const [from,to] of [[a,b],[b,a]] as const) {
      const group=graph.get(from)??new Set<string>(); group.add(to); graph.set(from,group);
    }
  }
  for(const r of p.relationships)link(r.parentId,r.childId);
  for(const m of p.marriages)link(...m.partnerIds);
  const colors=new Map<string,string>();
  for(const house of p.houses) {
    const color=(draftColors?.get(house.id)??house.color).toLowerCase();
    if(house.id!==id&&!neutral.has(color))colors.set(house.id,color);
  }
  const houses=new Map(p.people.map(person=>[person.id,person.houseId]));
  let frontier=p.people.filter(person=>person.houseId===id).map(person=>person.id);
  const seen=new Set(frontier), related=new Map<string,number>();
  for(const weight of [1,.65]) {
    const next:string[]=[];
    for(const person of frontier) for(const neighbor of graph.get(person)??[]) {
      if(seen.has(neighbor))continue;
      seen.add(neighbor); next.push(neighbor);
      const house=houses.get(neighbor);
      if(house&&colors.has(house)&&!related.has(house))related.set(house,weight);
    }
    frontier=next;
  }
  const references=[...colors].filter(([house])=>!related.size||related.has(house))
    .map(([house,color])=>({lab:lab(color),weight:related.get(house)??1}));
  const avoid=current.toLowerCase(), previous=/^#[a-f0-9]{6}$/.test(avoid)&&!neutral.has(avoid)?lab(avoid):undefined;
  let best=palette[0]!, score=-Infinity;
  for(const candidate of palette) {
    if(candidate.hex===avoid || candidate.lab[0]<.60 || neutral.has(candidate.hex))continue;
    const contrast=references.length?Math.min(...references.map(ref=>distance(candidate.lab,ref.lab)/ref.weight)):.25;
    const value=contrast+Math.min(.13,previous?distance(candidate.lab,previous):.13)*.65;
    if(value>score){score=value;best=candidate;}
  }
  return best.hex;
}
