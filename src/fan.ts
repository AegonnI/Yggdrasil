import type { Project, Person } from './domain.js';
import { fanLayout } from './history.js';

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
    const next=Math.max(.6,Math.min(Math.max(14,layout.maximum*3),scale*factor));
    x=px+(x-px)*next/scale; y=py+(y-py)*next/scale; scale=next; transform();
  }
  action('−',()=>zoom(.75)); action('+',()=>zoom(1.33));
  action('Вписать',()=>{x=y=0;scale=1;transform();});
  const layout=fanLayout(project,root);
  const depth=document.createElement('input'), field=document.createElement('label');
  depth.type='number';depth.min='1';depth.max=depth.value=String(layout.maximum);
  depth.setAttribute('aria-label','Поколения предков');
  field.className='fan-depth';field.append('Поколения',depth,'из '+layout.maximum);
  tools.append(field);
  action('Все поколения',()=>{depth.value=depth.max;draw();});
  const recenter=action('В центр',()=>center(selected));
  action('К карточке',()=>jump(selected));
  body.append(tools,title,canvas);
  const pick=(id:string)=>{
    selected=id; title.textContent=label(people.get(id)!); recenter.disabled=id===root;
    layer.querySelectorAll('g').forEach(el=>el.classList.toggle('picked',el.dataset.id===id));
  };
  function draw() {
    layer.replaceChildren();
    const count=Math.max(1,Math.min(layout.maximum,Math.floor(depth.valueAsNumber || layout.maximum)));
    depth.value=String(count);
    const slots=layout.slots(count);

    for (const {id,level,start,span} of slots) {
      const person=id?people.get(id):undefined, name=person?label(person):'Неизвестно';
      const size=2*Math.PI*span, a=-Math.PI+start*2*Math.PI, b=a+size, mid=(a+b)/2;
      const r=80+(level-1)*132, R=r+132;
      const pt=(d:number,t:number)=>[d*Math.cos(t),d*Math.sin(t)].join(' ');
      const group=svg('g');
      const path=level?svg('path',{d:`M${pt(r,a)} L${pt(R,a)} A${R} ${R} 0 0 1 ${pt(R,b)} L${pt(r,b)} A${r} ${r} 0 0 0 ${pt(r,a)} Z`}):svg('circle',{r:80});
      path.setAttribute('fill',person?colors.get(person.houseId ?? '') ?? '#89744e':'#414143');
      const hint=svg('title'); hint.textContent=name;
      const text=svg('text',{'text-anchor':'middle','dominant-baseline':'central',transform:level?
        `translate(${pt(r+66,mid)}) rotate(${level===1?0:mid*180/Math.PI+(Math.cos(mid)<0?180:0)})`:''});
      const short=name.split(' · ')[0]!;
      const sizeLimit=level===1?16:10;
      const lines=short.split(' ');
      const parts=short.length>sizeLimit && lines.length>1?[lines[0]!,lines.slice(1).join(' ')]:[short];
      const fontSize=level===1?26:level===0?23:level>=6?16:20;
      text.setAttribute('font-size',String(fontSize));
      parts.forEach((value,i)=>{
        const span=svg('tspan',{x:0,y:(i-(parts.length-1)/2)*fontSize*1.1});
        span.textContent=value.length>sizeLimit?value.slice(0,sizeLimit-1)+'…':value;
        text.append(span);
      });
      group.dataset.level=String(level);
      group.append(hint,path);
      if(!level || r*size>fontSize*1.2*parts.length) group.append(text);
      if (person) {
        group.dataset.id=person.id; group.setAttribute('tabindex','0'); group.setAttribute('role','button'); group.setAttribute('aria-label',name);
        group.onclick=()=>{if (!dragged) pick(person.id);};
        group.ondblclick=()=>jump(person.id);
        group.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();pick(person.id);}};
      }
      layer.append(group);
    }
    pick(root); x=y=0; scale=1; transform();
    const bounds=layer.getBBox();
    canvas.setAttribute('viewBox',[bounds.x-10,bounds.y-10,bounds.width+20,bounds.height+20].join(' '));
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
  depth.onchange=draw; depth.onkeydown=e=>{if(e.key==='Enter')depth.blur();}; draw();
}
