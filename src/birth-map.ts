import type { Person, Place, Project } from './domain.js';
import { cardStyle } from './presentation.js';
import { PortraitCache } from './portrait-cache.js';

type Point = Place;
type Mode = 'birthplace' | 'residence';

import { cities } from './map-places.js';

const clamp = (n: number, min: number, max: number) => Math.min(max,Math.max(min,n));
function projectPoint({longitude,latitude}: Point) {
  const phi = clamp(latitude,-85.05112878,85.05112878)*Math.PI/180;
  return {x:(longitude+180)/360,y:(1-Math.asinh(Math.tan(phi))/Math.PI)/2};
}
function geographic(x: number,y: number): Point {
  return {longitude:clamp(x,0,1)*360-180,latitude:Math.atan(Math.sinh(Math.PI*(1-2*clamp(y,0,1))))*180/Math.PI};
}
interface ScreenPin { person:Person; x:number; y:number }
function clusterPins(points: ScreenPin[]) {
  const parent = points.map((_,i) => i), cells = new Map<string,number[]>();
  function root(i:number) { while (i !== parent[i]) { parent[i] = parent[parent[i]!]!; i=parent[i]!; } return i; }
  points.forEach((p,i) => {
    const cx=Math.floor(p.x/34), cy=Math.floor(p.y/34);
    for(let x=cx-1;x<=cx+1;x++) for(let y=cy-1;y<=cy+1;y++) {
      for(const j of cells.get(x+','+y) ?? []) {
        const other=points[j]!;
        if (Math.hypot(p.x-other.x,p.y-other.y)<34) parent[root(j)] = root(i);
      }
    }
    const key=cx+','+cy, cell=cells.get(key) ?? []; cell.push(i); cells.set(key,cell);
  });
  const groups = new Map<number,ScreenPin[]>();
  points.forEach((p,i) => { const key=root(i), group=groups.get(key) ?? []; group.push(p); groups.set(key,group); });
  return groups.values();
}
const regions = new Intl.DisplayNames('ru',{type:'region'});
const places = cities.map(([name,region,latitude,longitude]) => ({
  name, country:regions.of(region) ?? region, latitude, longitude, ...projectPoint({latitude,longitude})
}));
const countries = new Map(places.map(p => [p.country,p]));
// Position labels for large countries inland.
for (const [region,latitude,longitude] of [['RU',62,92],['US',39,-99],['CA',60,-100],['BR',-10,-53],['CN',35,103],['AU',-24,134],['IN',23,80]] as const) {
  const country=regions.of(region)!, p=countries.get(country);
  if (p) countries.set(country,{...p,latitude,longitude,...projectPoint({latitude,longitude})});
}
export function renderBirthMap(body: HTMLElement, project: Project, person: Person | undefined,
  label: (p: Person) => string, save: (p: Person, mode: Mode, point?: Point) => void, openBio: (p: Person) => void,
  matchesPerson: (p: Person, query: string) => boolean, pickPerson: (p: Person) => void = () => {}): () => void {
  const toolbar=document.createElement('div'), viewport=document.createElement('div'), surface=document.createElement('canvas');
  const results=document.createElement('div'), info=document.createElement('p'), tiles=document.createElement('div'), pins=document.createElement('div');
  toolbar.className='map-toolbar'; results.className='map-results'; viewport.className='atlas';
  surface.className='atlas-surface'; pins.className='atlas-pins'; tiles.className='atlas-tiles';
  const button=(title:string, action:()=>void) => {
    const b=document.createElement('button'); b.type='button'; b.textContent=title; b.onclick=action; return b;
  };
  const search=document.createElement('input'); search.type='search'; search.placeholder=person?'Страна, город, адрес или роддом':'Место, координаты или человек';
  search.setAttribute('aria-label',search.placeholder); search.maxLength=240;
  search.placeholder='Адрес или 56.838207, 60.600789';
  const online=document.createElement('input'); online.type='checkbox'; online.checked=true;
  const layer=document.createElement('label'); layer.className='check'; layer.append(online,' Подробная карта · интернет');
  const modes=document.createElement('div'); modes.className='map-modes';
  const birth=button('Где родился',()=>switchMode('birthplace')), residence=button('Где сейчас',()=>switchMode('residence'));
  modes.append(birth,residence);
  const filters=document.createElement('div'); filters.className='map-life-filters';
  function lifeFilter(title: string) {
    const label=document.createElement('label'), field=document.createElement('input');
    label.className='check'; field.type='checkbox'; field.checked=true; field.onchange=updatePins;
    label.append(field,title); filters.append(label); return field;
  }
  const alive=lifeFilter('Живые'), dead=lifeFilter('Умершие'), unknown=lifeFilter('Статус неизвестен');
  const credit=document.createElement('small'); credit.className='atlas-credit';
  const attribution=button('© OpenStreetMap contributors',()=>void window.desktop.openMapCredits()); attribution.className='atlas-copyright';
  const offlineCredit=document.createElement('span'); offlineCredit.textContent='Natural Earth · IANA';
  credit.append(attribution,offlineCredit);
  const status=document.createElement('output');
  const mapImage=new Image(); let pending=0, closed=false, tileError=false;
  const tileCache=new Map<string,HTMLImageElement>(), pinCache=new Map<string,HTMLButtonElement>();
  const media=new Map(project.media.map(m=>[m.id,m]));
  let found: {name:string; point:Point} | undefined;
  let mode: Mode='birthplace';
  let focus=person, z=person?.birthplace ? 7 : 1.8;
  let center=projectPoint(person?.birthplace ?? {longitude:10,latitude:25});
  const cameraKey='ygg-map-v1:'+project.id+':'+(person?.id ?? 'overview');
  let expanded = '';
  const clusters = new Map<string,HTMLButtonElement>();
  function restoreCamera() {
    try {
      const raw=localStorage.getItem(cameraKey); if(!raw)return;
      const value=JSON.parse(raw);
      if(value.schemaVersion===1 && [value.x,value.y].every(v=>Number.isFinite(v)&&v>=0&&v<=1) && Number.isFinite(value.z)&&value.z>=0&&value.z<=19) {
        online.checked=value.online!==false;
        switchMode(value.mode==='residence'?'residence':'birthplace');
        locate(value.x,value.y,value.z);
      }
    } catch { /* The default camera works without local storage. */ }
  }
  const rememberCamera=()=>{try { localStorage.setItem(cameraKey,JSON.stringify({schemaVersion:1,...center,z,mode,online:online.checked})); } catch {} };
  const portraits=new PortraitCache(request);
  const coordinate=(p:Person) => p[mode];
  const visible=(p:Person) => mode==='birthplace' || (p.lifeStatus==='dead'?dead.checked:p.lifeStatus==='alive'?alive.checked:unknown.checked);
  const zoomFor=(p:Point) => p.precision==='country'?4:p.precision==='city'?11:p.precision==='address'?17:12;
  function switchMode(selected:Mode) {
    expanded=''; mode=selected; birth.setAttribute('aria-pressed',String(mode==='birthplace')); residence.setAttribute('aria-pressed',String(mode==='residence'));
    filters.hidden=mode==='birthplace'||!!person; search.value=''; drawResults(); focus=person;
    const place=person && coordinate(person);
    if(place){const pos=projectPoint(place);locate(pos.x,pos.y,zoomFor(place));}
    else if(person)locate(.53,.43,1.8);
    updatePins();
  }
  const size=()=>256*2**z;
  function request() {
    if (!closed && !pending) pending=requestAnimationFrame(()=>{pending=0; draw();});
  }
  function collapseGroup() { if (expanded) { expanded=''; describe(); } }
  function locate(x:number,y:number,level:number) { collapseGroup(); center={x,y}; z=clamp(level,0,online.checked?19:11); request(); }
  function magnify(step:number,x=viewport.clientWidth/2,y=viewport.clientHeight/2) {
    collapseGroup(); const before=size(); z=clamp(z+step,0,online.checked?19:11);
    center.x+=(x-viewport.clientWidth/2)*(1/before-1/size());
    center.y+=(y-viewport.clientHeight/2)*(1/before-1/size()); request();
  }
  function draw() {
    const w=viewport.clientWidth,h=viewport.clientHeight,scale=size(),dpr=devicePixelRatio;
    if (!w || !h) return;
    const bound=(n:number,extent:number) => extent>=scale ? .5 : clamp(n,extent/(2*scale),1-extent/(2*scale));
    center={x:bound(center.x,w),y:bound(center.y,h)};
    const left=w/2-center.x*scale, top=h/2-center.y*scale;
    if(surface.width!==Math.round(w*dpr)||surface.height!==Math.round(h*dpr)) {surface.width=Math.round(w*dpr);surface.height=Math.round(h*dpr);}
    const ctx=surface.getContext('2d')!; ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
    if(mapImage.naturalWidth) ctx.drawImage(mapImage,left,top,scale,scale);
    const used=new Set<string>();
    if (online.checked) {
      const level=Math.floor(z), n=2**level, side=scale/n;
      for(let x=Math.max(0,Math.floor(-left/side)); x<Math.min(n,Math.ceil((w-left)/side)); x++)
        for(let y=Math.max(0,Math.floor(-top/side)); y<Math.min(n,Math.ceil((h-top)/side)); y++) {
          const key=level+'/'+x+'/'+y; used.add(key);
          let tile=tileCache.get(key);
          if (!tile) {
            tile=new Image(); tile.alt='';tile.draggable=false;
            tile.referrerPolicy='strict-origin-when-cross-origin';
            tile.onerror=()=>{tile!.hidden=true;tileError=true;request();};
            tile.src='https://tile.openstreetmap.org/'+key+'.png';
            tiles.append(tile);tileCache.set(key,tile);
          }
          tile.style.left=(left+x*side)+'px';tile.style.top=(top+y*side)+'px';
          tile.style.width=tile.style.height=(side+.5)+'px';
        }
    }
    for(const [key,tile] of tileCache) if(!used.has(key)){tile.remove();tileCache.delete(key);}
    const occupied:{x:number;y:number;width:number}[]=[];
    const paintLabel=(name:string,x:number,y:number,city:boolean) => {
      x=left+x*scale; y=top+y*scale;
      ctx.font=city?'12px "Segoe UI"':'600 13px "Segoe UI"';
      const width=ctx.measureText(name).width+8;
      if(x+width<0 || x>w || y<0 || y>h || occupied.some(r=>Math.abs(r.y-y)<17 && x<r.x+r.width && r.x<x+width)) return;
      occupied.push({x,y,width});ctx.lineJoin='round';ctx.lineWidth=3;ctx.strokeStyle='#263e39';
      if(city){ctx.fillStyle='#ffe2a5';ctx.fillRect(x-3,y-2,3,3);}
      ctx.strokeText(name,x+2,y);ctx.fillStyle=city?'#fff5df':'#f6ead1';ctx.fillText(name,x+2,y);
    };
    if((!online.checked||tileError)&&z<6) for(const [name,p] of countries) paintLabel(name,p.x,p.y,false);
    if((!online.checked||tileError)&&z>=3) for(const p of places) paintLabel(p.name,p.x,p.y,true);
    if(found) {
      const position=projectPoint(found.point);
      target.style.left=(left+position.x*scale)+'px'; target.style.top=(top+position.y*scale)+'px';
    }
    const points:ScreenPin[]=[];
    portraits.beginFrame();
    for(const p of project.people) {
      const pin=pinCache.get(p.id), place=coordinate(p);
      if(!place || !pin) continue;
      const pos=projectPoint(place), x=left+pos.x*scale, y=top+pos.y*scale;
      if(!expanded) pin.classList.remove('spread');
      pin.hidden=x < -32 || x > w+32 || y < -32 || y > h+32;
      if(pin.hidden) continue;
      points.push({person:p,x,y});
      pin.style.left=x+'px';pin.style.top=y+'px';
      pin.classList.toggle('active',p===focus);
      const photo=p.portraitId && media.get(p.portraitId), thumb=pin.querySelector('canvas');
      if(photo && thumb && !thumb.dataset.ready) {
        const image=portraits.get(photo,project.view.portraits?.[p.id]);
        if(image) {
          thumb.getContext('2d')?.drawImage(image,0,0,64,64); thumb.dataset.ready='true';
        }
      }
    }
    const usedClusters=new Set<string>();
    for(const members of clusterPins(points)) {
      if(members.length<2) continue;
      const key=JSON.stringify(members.map(m=>m.person.id)); usedClusters.add(key);
      const cx=members.reduce((sum,m)=>sum+m.x,0)/members.length, cy=members.reduce((sum,m)=>sum+m.y,0)/members.length;
      let group=clusters.get(key);
      if(!group) {
        group=button('',()=>{
          expanded=expanded===key?'':key;
          if(expanded) {
            const list=document.createElement('select'); list.setAttribute('aria-label','Люди в группе');
            list.add(new Option('Выберите человека',''));
            for(const {person:member} of members) list.add(new Option(label(member),member.id));
            list.onchange=()=>{focus=members.find(m=>m.person.id===list.value)?.person;if(focus)pickPerson(focus);describe();request();};
            info.replaceChildren(list);
          } else describe();
          request();
        });
        group.className='map-pin map-cluster';
        const mosaic=document.createElement('canvas'); mosaic.width=mosaic.height=96;
        group.append(mosaic); pins.append(group); clusters.set(key,group);
        group.title=members.map(m=>label(m.person)).join('\n');
        group.setAttribute('aria-label','Группа, человек: '+members.length);
      }
      group.ondblclick=()=>{const pt=pointAt(cx,cy),pos=projectPoint(pt);locate(pos.x,pos.y,z+2);};
      group.style.left=cx+'px';group.style.top=cy+'px';group.setAttribute('aria-expanded',String(expanded===key));
      const context=group.querySelector('canvas')!.getContext('2d')!;
      const step=2*Math.PI/members.length;
      members.forEach(({person:p},i)=>{
        const pin=pinCache.get(p.id)!;
        const angle=i*step-Math.PI/2;
        context.save(); context.beginPath();context.moveTo(48,48);context.arc(48,48,48,angle,angle+step);context.closePath();context.clip();
        context.fillStyle=pin.style.borderColor;context.fillRect(0,0,96,96);
        const thumb=pin.querySelector('canvas');
        if(thumb?.dataset.ready){
          context.beginPath();context.arc(48,48,38,0,Math.PI*2);context.clip();
          const mid=angle+step/2;
          context.drawImage(thumb,16+18*Math.cos(mid),16+18*Math.sin(mid),64,64);
        }
        context.restore();
        pin.hidden=expanded!==key;
        if(!pin.hidden) {
          const ring=Math.floor((Math.sqrt(1+i/1.5)-1)/2)+1;
          const first=6*(ring-1)*ring, count=Math.min(members.length-first,12*ring);
          const theta=2*Math.PI*(i-first)/count-Math.PI/2;
          const radius=Math.max(39*ring, count*38/(2*Math.PI));
          const dx=Math.cos(theta)*radius, dy=Math.sin(theta)*radius;
          pin.style.left=(cx+dx)+'px'; pin.style.top=(cy+dy)+'px';
          if (!pin.classList.contains('spread')) {
            pin.animate([{transform:'translate('+(-dx-17)+'px,'+(-dy-17)+'px) scale(.6)'},{transform:'translate(-50%,-50%)'}],
              {duration:150,easing:'ease-out'});
          }
        }
        pin.classList.toggle('spread',!pin.hidden);
      });
    }
    for(const [key,group] of clusters) if(!usedClusters.has(key)){group.remove();clusters.delete(key);}
    if(expanded && !usedClusters.has(expanded)) collapseGroup();
    portraits.endFrame();
    attribution.hidden=!online.checked; offlineCredit.hidden=online.checked;
    const failed = [...tileCache.values()].filter(tile=>tile.hidden).length;
    status.textContent=failed?'Часть тайлов недоступна. Под ними показана автономная карта.':'';
  }
  function describe() {
    if(!focus){info.textContent='Меток на карте · '+pinCache.size;return;}
    const pt=coordinate(focus);
    info.replaceChildren(label(focus)+' · '+(pt?(pt.label || pt.latitude.toFixed(5)+'°, '+pt.longitude.toFixed(5)+'°'):'Место не указано'));
    if(!person)info.append(button('Биография',()=>openBio(focus!)));
  }
  function updatePins() {
    pins.replaceChildren();pinCache.clear();clusters.clear();expanded='';
    for(const p of project.people) {
      if(!coordinate(p)||!visible(p))continue;
      const pin=button('',()=>{focus=p;pickPerson(p);describe();request();});pin.className='map-pin';pin.classList.toggle('deceased',mode==='residence'&&p.lifeStatus==='dead');
      pin.classList.toggle('editable',p===person);
      pin.ondblclick=()=>{const pos=projectPoint(coordinate(p)!);locate(pos.x,pos.y,z+2);};
      const name=label(p);pin.title=name;pin.setAttribute('aria-label',name);
      const style=cardStyle(p,project);pin.style.borderColor=style.stroke;pin.style.backgroundColor=style.fill;

      const photo=p.portraitId && media.get(p.portraitId);
      if(photo){
        const thumb=document.createElement('canvas');thumb.width=thumb.height=64;pin.append(thumb);
      }else pin.textContent=p.names.given?.slice(0,1)||'•';
      pins.append(pin);pinCache.set(p.id,pin);
    }
    if(focus && focus!==person && !pinCache.has(focus.id))focus=person;
    remove.disabled=!person || !coordinate(person); describe();request();
  }
  const target=document.createElement('div');target.className='atlas-target';target.hidden=true;
  const usePlace=button('Поставить метку в найденном месте',()=>{
    if(person && found){focus=person;save(person,mode,found.point);target.hidden=true;usePlace.hidden=true;updatePins();}
  });
  usePlace.hidden=true;
  let searchRevision=0;
  const normalize=(text:string)=>text.normalize('NFKC').trim().toLocaleLowerCase('ru').replaceAll('ё','е');
  const searchStatus=document.createElement('small'); searchStatus.setAttribute('role','status');
  searchStatus.id='map-search-status';
  search.setAttribute('aria-describedby',searchStatus.id);
  const coordinateHint='Вставьте широту и долготу из Google Maps и нажмите Enter.';
  const find=button('Найти место',()=>void drawResults(true));
  const google=button('Открыть в Google Maps',()=>{
    const point=found?.point ?? (!search.value.trim() && focus ? coordinate(focus) : undefined);
    const position=point ?? geographic(center.x,center.y);
    const query=(point ? '' : search.value.trim()) || position.latitude.toFixed(6)+','+position.longitude.toFixed(6);
    void window.desktop.openGoogleMaps(query).catch(()=>{ searchStatus.textContent='Не удалось открыть Google Maps.'; });
  });
  let pendingQuery: string | undefined;
  async function drawResults(remote=false) {
    const query=search.value.trim(), q=normalize(query);
    if(remote && pendingQuery === q) return;
    const requestId=++searchRevision;
    pendingQuery=undefined;
    found=undefined;target.hidden=true;usePlace.hidden=true;results.replaceChildren();
    searchStatus.textContent=q?'':coordinateHint;
    find.textContent='Найти место';
    if(!q)return;
    function showPlace(place:Point, zoom=zoomFor(place)) {
      const name=place.label ?? query;
      ++searchRevision; pendingQuery=undefined;
      found={name,point:place}; target.textContent=name;target.hidden=false;usePlace.hidden=!person;
      const pos=projectPoint(place); locate(pos.x,pos.y,zoom);
      results.replaceChildren();searchStatus.textContent='';search.value=name;
    }
    function go(place:Point) {
      results.append(button(place.label ?? query,()=>showPlace(place)));
    }
    const coord=q.replaceAll('−','-').match(/^([+-]?\d+(?:[.,]\d+)?)\s*[,; ]\s*([+-]?\d+(?:[.,]\d+)?)$/);
    if(coord) {
      const lat=Number(coord[1]!.replace(',','.')), lon=Number(coord[2]!.replace(',','.'));
      find.textContent='Перейти к точке';
      if(Math.abs(lat)>90 || Math.abs(lon)>180) {
        searchStatus.textContent='Широта должна быть от −90 до 90, долгота — от −180 до 180.';
      } else if(remote) {
        showPlace({label:query,latitude:lat,longitude:lon,precision:'point'},Math.max(z,16));
        searchStatus.textContent=person?'Точка найдена. Нажмите «Поставить метку в найденном месте», чтобы сохранить её.':'Точка найдена по координатам.';
      } else {
        searchStatus.textContent='Нажмите Enter, чтобы перейти к координатам.';
      }
      return;
    }
    const score=(name:string, country='')=>{
      const n=normalize(name);
      if(n===q)return 0;
      if(n.startsWith(q))return 1;
      if(n.includes(q))return 2;
      return country && q.split(/[\s,]+/).every(word=>normalize(name+' '+country).includes(word)) ? 3 : Infinity;
    };
    const localPlaces=[
      ...Array.from(countries,([name,p])=>({point:{latitude:p.latitude,longitude:p.longitude,label:name,precision:'country' as const},rank:score(name)})),
      ...places.map(p=>({point:{latitude:p.latitude,longitude:p.longitude,label:p.name+' · '+p.country,precision:'city' as const},rank:score(p.name,p.country)}))
    ].filter(p=>Number.isFinite(p.rank)).sort((a,b)=>a.rank-b.rank).slice(0,10);
    const matchingPins=project.people.filter(p=>pinCache.has(p.id) &&
      (matchesPerson(p, q) || normalize(coordinate(p)?.label ?? '').includes(q)));
    for(const p of matchingPins.slice(0,12)) {
      results.append(button(label(p),()=>{
        ++searchRevision; pendingQuery=undefined; focus=p; pickPerson(p); describe();
        const place=coordinate(p)!; const pos=projectPoint(place); locate(pos.x,pos.y,zoomFor(place));
        results.replaceChildren(); searchStatus.textContent='';
      }));
    }
    const renderLocal=()=>localPlaces.forEach(({point})=>go(point));
    if(!remote || q.length<2) {
      renderLocal();
      if(q.length>=2)searchStatus.textContent='Enter или «Найти место» ищет адреса и места в OpenStreetMap.';
      return;
    }
    const localStart=results.childElementCount;
    renderLocal();
    searchStatus.textContent='Ищем места в OpenStreetMap…';
    pendingQuery=q;
    try {
      const matches=await window.desktop.searchPlaces(query,z>=7 ? geographic(center.x,center.y) : undefined);
      if(closed||requestId!==searchRevision)return;
      pendingQuery=undefined;
      if(matches.length) {
        while(results.childElementCount>localStart)results.lastElementChild!.remove();
        matches.forEach(go);
      }
      searchStatus.textContent=matches.length ? 'Результаты OpenStreetMap' :
        'Онлайн-совпадений нет. Уточните город и адрес или откройте поиск в Google Maps.';
    } catch {
      if(closed||requestId!==searchRevision)return;
      pendingQuery=undefined;
      searchStatus.textContent='Онлайн-поиск недоступен. Можно открыть Google Maps или ввести координаты.';
    }
  }
  const remove=button('Убрать метку',()=>{if(person){focus=person;save(person,mode);updatePins();}});
  const local=(e:MouseEvent)=>{const r=viewport.getBoundingClientRect();return {x:e.clientX-r.left,y:e.clientY-r.top};};
  const pointAt=(x:number,y:number)=>geographic(center.x+(x-viewport.clientWidth/2)/size(),center.y+(y-viewport.clientHeight/2)/size());
  let drag:{id:number;x:number;y:number;cx:number;cy:number;pin:boolean;moved:boolean}|undefined;
  viewport.onpointerdown=e=>{
    if(e.button!==0 || !e.isPrimary)return;
    const pin=(e.target as Element).closest('.map-pin');
    if(pin && !pin.classList.contains('editable'))return;
    const p=local(e);drag={id:e.pointerId,...p,cx:center.x,cy:center.y,pin:!!pin,moved:false};
    (pin ?? viewport).setPointerCapture(e.pointerId);
  };
  viewport.onpointermove=e=>{
    if(!drag||drag.id!==e.pointerId)return;
    const p=local(e),dx=p.x-drag.x,dy=p.y-drag.y;
    if(Math.hypot(dx,dy)>3)drag.moved=true;
    if(!drag.moved)return;
    if(drag.pin && person){const pin=pinCache.get(person.id)!;pin.style.left=p.x+'px';pin.style.top=p.y+'px';}
    else {collapseGroup();center={x:drag.cx-dx/size(),y:drag.cy-dy/size()};request();}
  };
  viewport.onpointerup=e=>{
    if(!drag || drag.id!==e.pointerId)return;
    const place=person && (drag.pin ? drag.moved : !drag.moved);drag=undefined;
    if(place && person){const p=local(e);focus=person;save(person,mode,{...pointAt(p.x,p.y),precision:'point'});updatePins();}
  };
  viewport.onpointercancel=()=>{drag=undefined;request();};
  viewport.addEventListener('wheel',e=>{e.preventDefault();const p=local(e);magnify(-e.deltaY*(e.deltaMode===1?.06:.004),p.x,p.y);},{passive:false});
  online.onchange=()=>{tileError=false;if(!online.checked)z=Math.min(11,z);request();};search.oninput=()=>void drawResults();
  search.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();void drawResults(true);}};
  toolbar.append(search,find,google,button('−',()=>magnify(-1)),button('+',()=>magnify(1)),layer);if(person)toolbar.append(remove,usePlace);
  const hint=document.createElement('small');hint.textContent=person?'Щелчок по свободному месту ставит метку. Метку с золотым контуром можно перетащить.':'Колесо меняет масштаб, перетаскивание перемещает карту.';
  viewport.append(surface,tiles,target,pins,credit);body.append(modes,filters,toolbar,searchStatus,results,viewport,hint,status,info);
  mapImage.onload=request;mapImage.src='world-map.svg';const observer=new ResizeObserver(request);observer.observe(viewport);
  switchMode('birthplace'); restoreCamera();
  window.addEventListener('pagehide',rememberCamera);
  return ()=>{rememberCamera();window.removeEventListener('pagehide',rememberCamera);closed=true;cancelAnimationFrame(pending);observer.disconnect();portraits.clear();};
}

