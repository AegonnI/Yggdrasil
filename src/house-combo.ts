import type {House} from './domain.js';
export function houseCombo(houses:()=>House[],choose:(id:string)=>boolean,create:()=>void){
 const field=document.querySelector<HTMLInputElement>('#house-name')!, root=document.getElementById('house-combo')!;
 const editor=root.querySelector<HTMLElement>('.house-create')!,list=document.getElementById('house-options')!;
 const color=document.querySelector<HTMLInputElement>('#house-color')!,palette=document.querySelector<HTMLInputElement>('#house-palette')!;
 let index=-1,value='';
 const key=(s:string)=>s.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
 function reset(id=value){
   value=id;const h=houses().find(x=>x.id===id);
   field.value=h?.name??'';field.style.borderLeftColor=h?.color??'';
   index=-1;list.hidden=editor.hidden=true;field.setAttribute('aria-expanded','false');field.removeAttribute('aria-activedescendant');
 }
 function select(id:string){if(choose(id))reset(id);else reset();}
 function show(all=false){
   const q=all?'':key(field.value);index=-1;list.replaceChildren();field.removeAttribute('aria-activedescendant');
   editor.hidden=!q||houses().some(h=>key(h.name)===q);
   for(const h of [{id:'',name:'Без дома',color:'#999'},...houses()].filter(h=>key(h.name).includes(q)).slice(0,100)){
     const row=document.createElement('button');row.type='button';row.role='option';row.textContent=h.name;
     row.id='home-option-'+list.childElementCount;row.style.borderLeft='6px solid '+h.color;
     row.onclick=()=>select(h.id);list.append(row);
   }
   list.hidden=!list.childElementCount;field.setAttribute('aria-expanded',String(!list.hidden));
 }
 field.oninput=()=>show();field.onfocus=()=>field.select();
 document.getElementById('house-toggle')!.onclick=()=>{field.focus();if(list.hidden)show(true);else reset();};
 palette.oninput=()=>color.value=palette.value;
 color.oninput=()=>{if(/^#[a-f\d]{6}$/i.test(color.value))palette.value=color.value;};
 document.getElementById('add-house')!.onclick=()=>{if(!editor.hidden)create();};
 root.addEventListener('keydown',e=>{
   if(e.key==='Escape'){e.preventDefault();e.stopPropagation();reset();return;}
   if(e.target!==field&&e.target!==color)return;
   if(e.key==='Enter'){
     e.preventDefault();e.stopPropagation();
     const found=houses().find(h=>key(h.name)===key(field.value));
     if(index>=0)(list.children[index] as HTMLButtonElement)?.click();
     else if(found)select(found.id);else if(!editor.hidden)create();
   }else if(e.key==='ArrowDown'||e.key==='ArrowUp'){
     e.preventDefault();e.stopPropagation();if(list.hidden)show(true);
     const n=list.childElementCount;index=(index+(e.key==='ArrowDown'?1:-1)+n)%n;
     Array.from(list.children).forEach((el,i)=>el.setAttribute('aria-selected',String(index===i)));
     const row=list.children[index]!;field.setAttribute('aria-activedescendant',row.id);row.scrollIntoView({block:'nearest'});
   }
 });
 root.addEventListener('focusout',()=>setTimeout(()=>{if(!root.contains(document.activeElement))reset();},0));
 return reset;
}
