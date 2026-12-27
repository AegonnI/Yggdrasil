import type { Project, Person } from './domain.js';
import { fanSlots } from './history.js';

export function renderFan(body:HTMLElement, project:Project, root:string, label:(p:Person)=>string,
  jump:(id:string)=>void, center:(id:string)=>void) {
  const people=new Map(project.people.map(p=>[p.id,p]));
  const colors=new Map(project.houses.map(h=>[h.id,h.color]));
  const svg=<K extends keyof SVGElementTagNameMap>(tag:K,attrs:Record<string,string|number>={})=>{
    const el=document.createElementNS('http://www.w3.org/2000/svg',tag);
    for (const [k,v] of Object.entries(attrs)) el.setAttribute(k,String(v));
    return el;
  };
  const canvas=svg('svg',{'class':'ancestor-fan','aria-label':'Веер предков'});
  const layer=svg('g'); canvas.append(layer);
  const title=document.createElement('strong'), tools=document.createElement('div');
  tools.className='history-tools';
  function action(name:string,fn:()=>void) {
    const b=document.createElement('button'); b.textContent=name; b.onclick=fn; tools.append(b); return b;
  }
  let selected=root, scale=1, x=0, y=0;
  const transform=()=>layer.setAttribute('transform',`translate(${x} ${y}) scale(${scale})`);
  function zoom(factor:number, px=0, py=0) {
    const next=Math.max(.6,Math.min(14,scale*factor));
    x=px+(x-px)*next/scale; y=py+(y-py)*next/scale; scale=next; transform();
  }
  action('−',()=>zoom(.75)); action('+',()=>zoom(1.33));
  action('Вписать',()=>{x=y=0;scale=1;transform();});
  const depth=document.createElement('select'); depth.setAttribute('aria-label','Поколения предков');
  for (let i=2;i<=7;i++) depth.add(new Option(i+(i<5?' поколения':' поколений'),String(i)));
  depth.value='5'; tools.append(depth);
  const recenter=action('В центр',()=>center(selected));
  action('К карточке',()=>jump(selected));
  body.append(tools,title,canvas);
  const pick=(id:string)=>{
    selected=id; title.textContent=label(people.get(id)!); recenter.disabled=id===root;
    layer.querySelectorAll('g').forEach(el=>el.classList.toggle('picked',el.dataset.id===id));
  };
  function draw() {
    layer.replaceChildren();
    const slots=fanSlots(project,root,Number(depth.value));
    const radius=90+132*Math.max(...slots.map(s=>s.level));
    canvas.setAttribute('viewBox',[-radius,-radius,2*radius,2*radius].join(' '));
    for (const {id,level,position} of slots) {
      const person=id?people.get(id):undefined, name=person?label(person):'Неизвестно';
      const size=2*Math.PI/2**level, a=-Math.PI+position*size, b=a+size, mid=(a+b)/2;
      const r=80+(level-1)*132, R=r+132;
      const pt=(d:number,t:number)=>[d*Math.cos(t),d*Math.sin(t)].join(' ');
      const group=svg('g');
      const path=level?svg('path',{d:`M${pt(r,a)} L${pt(R,a)} A${R} ${R} 0 0 1 ${pt(R,b)} L${pt(r,b)} A${r} ${r} 0 0 0 ${pt(r,a)} Z`}):svg('circle',{r:80});
      path.setAttribute('fill',person?colors.get(person.houseId ?? '') ?? '#89744e':'#414143');
      const hint=svg('title'); hint.textContent=name;
      const text=svg('text',{'text-anchor':'middle','dominant-baseline':'central',transform:level?
        `translate(${pt(r+66,mid)}) rotate(${level===1?0:mid*180/Math.PI+(Math.cos(mid)<0?180:0)})`:'','font-size':level===1?22:level?16:20});
      const short=name.split(' · ')[0]!;
      text.textContent=short.length>(level===1?18:11)?short.slice(0,level===1?17:10)+'…':short;
      group.append(hint,path,text);
      if (person) {
        group.dataset.id=person.id; group.setAttribute('tabindex','0'); group.setAttribute('role','button'); group.setAttribute('aria-label',name);
        group.onclick=()=>{if (!dragged) pick(person.id);};
        group.ondblclick=()=>jump(person.id);
        group.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();pick(person.id);}};
      }
      layer.append(group);
    }
    pick(root); x=y=0; scale=1; transform();
  }
  let dragged=false;
  const points=new Map<number,DOMPoint>();
  const point=(e:MouseEvent)=>new DOMPoint(e.clientX,e.clientY).matrixTransform(canvas.getScreenCTM()!.inverse());
  canvas.onwheel=e=>{e.preventDefault();const p=point(e);zoom(Math.exp(-e.deltaY*.002),p.x,p.y);};
  canvas.onpointerdown=e=>{
    if(!points.size) dragged=false;
    points.set(e.pointerId,point(e)); (e.target as Element).setPointerCapture(e.pointerId);
  };
  canvas.onpointermove=e=>{
    const prev=points.get(e.pointerId); if(!prev)return;
    const p=point(e), other=[...points].find(([id])=>id!==e.pointerId)?.[1];
    if(!dragged&&!other&&Math.hypot(p.x-prev.x,p.y-prev.y)<5)return;
    dragged=true;
    if(other) zoom(Math.hypot(p.x-other.x,p.y-other.y)/Math.max(1,Math.hypot(prev.x-other.x,prev.y-other.y)),other.x,other.y);
    else { x+=p.x-prev.x;y+=p.y-prev.y;transform(); }
    points.set(e.pointerId,p);
  };
  canvas.onpointerup=canvas.onpointercancel=e=>{points.delete(e.pointerId);};
  depth.onchange=draw; draw();
}
