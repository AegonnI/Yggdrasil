import type { Project, Person, PartialDate } from './domain.js';
import { branch, historyEntries, mediaPeople } from './history.js';
import { formatDate } from './dates.js';
import {livePhoto,poster} from './motion-media.js';
import { markdown } from './markdown.js';

function node<K extends keyof HTMLElementTagNameMap>(tag:K,text='') {
  const item=document.createElement(tag); item.textContent=text; return item;
}

export function previewBook(body:HTMLElement, project:Project, picker:{root:HTMLElement;select:HTMLSelectElement},
  name:(p:Person)=>string, save?:()=>Promise<boolean>) {
  const people=new Map(project.people.map(p=>[p.id,p]));
  const date=(d?:PartialDate)=>formatDate(d,false,project.calendar);
  const scope=node('select'); scope.setAttribute('aria-label','Состав книги');
  scope.add(new Option('Один человек','person'));
  scope.add(new Option('С предками','ancestors'));
  scope.add(new Option('С потомками','descendants'));
  const sections=node('div'), materials=node('details'), options=node('div'), paper=node('article');
  sections.className='history-tools'; paper.className='book-pages';
  materials.append(node('summary','Выбор материалов'),options);
  const omitted=new Set<string>();
  function check(container:HTMLElement,key:string,text:string) {
    const label=node('label'), box=node('input'); box.type='checkbox'; box.checked=!omitted.has(key);
    box.onchange=()=>{ if(box.checked) omitted.delete(key); else omitted.add(key); draw(false); };
    label.className='check'; label.append(box,text); container.append(label);
  }
  for(const [key,text] of Object.entries({family:'Родственники',bio:'Биографии',images:'Фотографии и работы',docs:'Документы',events:'Хронология'}))
    check(sections,key,text);
  const print=node('button',save?'Сохранить PDF':'Печать или PDF'), status=node('span');
  print.className='primary'; status.setAttribute('role','status');
  const style=node('select');style.setAttribute('aria-label','Оформление книги');
  style.add(new Option('Классическая книга','classic'));style.add(new Option('Газетная вырезка','news'));
  style.onchange=()=>{paper.classList.toggle('newspaper',style.value==='news');draw(false);};
  body.append(picker.root,scope,style,sections,materials,print,status,paper);
  const relatives=new Map<string,string[]>();
  function link(id:string,relation:string,other:string) {
    const rows=relatives.get(id) ?? [];
    rows.push(relation+' — '+name(people.get(other)!)); relatives.set(id,rows);
  }
  for(const r of project.relationships) {
    link(r.childId,'Родитель',r.parentId); link(r.parentId,'Ребёнок',r.childId);
  }
  for(const {partnerIds:[a,b]} of project.marriages) {link(a,'Брак',b);link(b,'Брак',a);}
  const prose=(text:string)=>{
    const block=node('div'); block.innerHTML=markdown(text);
    for(const button of Array.from(block.querySelectorAll('button'))) button.replaceWith(button.textContent ?? '');
    return block;
  };
  function draw(reset=true) {
    paper.replaceChildren(); status.textContent='';
    if(reset) options.replaceChildren();
    const root=people.get(picker.select.value);
    print.disabled=!root; materials.hidden=!root;
    if(!root) return;
    const ids=branch(project,root.id,scope.value);
    const cover=node('section'); cover.className='book-cover';
    if(style.value==='news')cover.append(node('strong','Вестник рода'));
    cover.append(node('h1',project.title),node('p',name(root)));
    const toc=node('ol'); paper.append(cover,node('h2','Оглавление'),toc);
    function chapter(title:string) {
      const section=node('section'); toc.append(node('li',title));
      section.append(node('h2',title)); paper.append(section); return section;
    }
    function include(key:string,label:string) {
      if(reset) check(options,key,label);
      return !omitted.has(key);
    }
    for(const id of ids) {
      const p=people.get(id)!, section=chapter(name(p));
      if(p.birth) section.append(node('p','Рождение — '+date(p.birth)));
      if(p.death) section.append(node('p','Смерть — '+date(p.death)));
      if(!omitted.has('family')) for(const line of relatives.get(id) ?? []) section.append(node('p',line));
      for(const tab of [{id:null,title:'Биография',text:p.biography,source:'',authorId:''},...p.biographyTabs ?? []]) {
        if(!tab.text || !include(JSON.stringify([id,tab.id]),name(p)+' — '+tab.title) || omitted.has('bio')) continue;
        section.append(node('h3',tab.title));
        if(tab.authorId) section.append(node('p',name(people.get(tab.authorId)!)));
        if(tab.source) section.append(node('p',tab.source));
        section.append(prose(tab.text));
      }
    }
    const allowed=new Set<string>();
    for(const docs of [false,true]) {
      let section:HTMLElement|undefined;
      for(const m of project.media) {
        if((m.kind==='document')!==docs || !mediaPeople(m).some(id=>ids.has(id))) continue;
        const title=m.title || (docs?'Документ':'Изображение');
        if(!include('media:'+m.id,title) || omitted.has(docs?'docs':'images')) continue;
        allowed.add(m.id);
        section ??=chapter(docs?'Документы':'Фотографии и работы');
        const image=node('img'); image.loading='lazy'; image.alt=title; image.src=poster(m);
        const figure=node('figure'); figure.append(m.motion?livePhoto(m):image,node('figcaption',[title,date(m.archive?.date)].filter(Boolean).join(' — ')));
        section.append(figure,prose(m.caption));
        if(m.archive?.source) section.append(node('p',m.archive.source));
      }
    }
    let timeline:HTMLElement|undefined;
    for(const e of historyEntries(project,ids)) {
      if(e.media && !allowed.has(e.media.id)) continue;
      const title=[date(e.date),e.title,e.person && name(e.person)].filter(Boolean).join(' — ');
      if(e.event && !include(JSON.stringify(['event',e.person!.id,e.event.id]),title)) continue;
      if(omitted.has('events')) continue;
      timeline ??=chapter('Хронология');
      timeline.append(node('p',title));
      if(e.event?.description) timeline.append(node('p',e.event.description));
    }
    materials.hidden=!options.childElementCount;
  }
  scope.onchange=picker.select.onchange=()=>draw(); draw();
  print.onclick=async()=>{
    print.disabled=true; status.textContent='Подготовка страниц…';
    const copy=paper.cloneNode(true) as HTMLElement; copy.id='print-book';
    copy.querySelectorAll('.live-photo').forEach((frame,i)=>{
      const img=frame.querySelector('img')!;
      img.hidden=false;img.src=paper.querySelectorAll<HTMLImageElement>('.live-photo img')[i]!.dataset.poster!;
      frame.replaceWith(img);
    });
    document.body.append(copy);
    try {
      await Promise.all(Array.from(copy.querySelectorAll('img'),img=>{img.loading='eager';return img.decode();}));
      await document.fonts.ready;
      if(save) status.textContent=await save()?'PDF сохранён':'';
      else {window.print();status.textContent='';}
    } catch { status.textContent='Не удалось создать PDF. Проверьте изображения и выберите новое имя файла.'; }
    finally { copy.remove();print.disabled=!picker.select.value; }
  };
}
