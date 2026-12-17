const $=id=>document.getElementById(id);
let credential=sessionStorage.getItem('ygg-admin-session');
function acceptAdminLink() {
  const fragment=location.hash.slice(1);
  if (!fragment) return false;
  credential=fragment;
  sessionStorage.setItem('ygg-admin-session',credential);
  history.replaceState(null,'','/');
  return true;
}
acceptAdminLink();
const statusText={ stopped:'Остановлен',starting:'Запускается',running:'Работает',stopping:'Останавливается' };
const sessionText={ waiting:'Ожидает подтверждения',approved:'Доступ открыт',revoked:'Доступ закрыт' };
const proposalText={ pending:'На рассмотрении',accepted:'Принято',rejected:'Отклонено',withdrawn:'Отозвано автором' };
const date=value=>new Date(value).toLocaleString('ru');
const el=(tag,text)=>{ const item=document.createElement(tag); if (text!==undefined) item.textContent=text; return item; };
const button=(text,action)=>{ const item=el('button',text); item.type='button'; item.onclick=()=>void report(action); return item; };
const info=text=>$('notice').textContent=text;
async function api(path,payload) {
  const headers={ Authorization:`Bearer ${credential}` };
  const request=payload===undefined ? {headers} : { method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(payload) };
  const response=await fetch('/api/'+path,request);
  const result=await response.json();
  if (response.status===401 && headers.Authorization===`Bearer ${credential}`) $('status').textContent='Требуется вход';
  if (!response.ok) throw Error(result.error);
  return result;
}
async function report(action) { try { await action(); } catch(error) { info(error.message); } }
async function status() {
  const state=await api('status');
  $('status').textContent=`${statusText[state.phase]} · порт ${state.port}${state.pid ? ` · PID ${state.pid}` : ''} · ${state.revision ? `ревизия ${state.revision}` : 'Дерево ещё не опубликовано'}`
    + (state.lastExit!==null && state.lastExit!==0 ? ` · код завершения ${state.lastExit}` : '');
  $('start').disabled=state.phase!=='stopped'||state.importing;
  $('stop').disabled=!['running','starting'].includes(state.phase);
  $('rotate').disabled=state.phase!=='stopped'||state.importing;
  $('import').querySelector('button').disabled=state.phase!=='stopped'||state.importing;
}
async function sessions() {
  const {people,sessions}=await api('sessions'), list=$('sessions');
  list.replaceChildren();
  if (!sessions.length) list.append(el('p','Заявок пока нет.'));
  for (const session of sessions) {
    const item=el('article'), heading=el('strong',session.memberName || session.name);
    item.append(heading, el('p',`${sessionText[session.status] ?? session.status} · заявка ${date(session.created)} · активность ${date(session.seen)}`),el('small',session.agent));
    const actions=el('div'); actions.className='actions';
    if (session.status==='waiting' && session.expires>Date.now()) {
      const field=el('input'), choices=el('select'), label=el('label','Карточка человека в дереве');
      field.placeholder='Найти по имени'; field.value=session.name;
      const update=()=>{
        const words=field.value.toLowerCase().trim().split(/\s+/);
        const matches=people.filter(p=>words.every(word=>p.name.toLowerCase().includes(word))).slice(0,50);
        choices.replaceChildren(new Option('Выбрать карточку',''),...matches.map(p=>new Option(p.name,p.id)));
        if (matches.length===1) choices.value=matches[0].id;
      };
      field.oninput=update; update(); label.append(field,choices); actions.append(label,button('Подтвердить',async()=>{
        if (!choices.value) throw Error('Выбери карточку родственника.');
        await api('approve-session',{id:session.id,person:choices.value}); await sessionsRefresh(); info('Доступ подтверждён.');
      }));
    }
    if (session.status==='waiting'||session.status==='approved') actions.append(button(session.status==='waiting'?'Отклонить':'Завершить сессию',async()=>{
      await api('revoke-session',{id:session.id}); await sessionsRefresh();
    }));
    item.append(actions); list.append(item);
  }
}
const sessionsRefresh=()=>sessions();
async function proposals() {
  const rows=await api('proposals'), list=$('proposals'); list.replaceChildren();
  if (!rows.length) list.append(el('p','Предложений пока нет.'));
  for (const row of rows) {
    const item=el('article'); item.append(el('strong',row.name),el('p',`${proposalText[row.status] ?? row.status} · ${date(row.updated)}`));
    if (row.status==='pending') item.append(button('Посмотреть правки',()=>review(row.id)));
    list.append(item);
  }
}
async function review(id) {
  const proposal=await api('proposal?id='+encodeURIComponent(id)), pane=$('review');
  pane.hidden=false; pane.replaceChildren(el('h3','Изменения'),button('Закрыть',()=>{ pane.hidden=true; }));
  const value=data=>data===undefined ? '—' : typeof data==='string' ? data : JSON.stringify(data,null,2);
  for (const change of proposal.changes) {
    const card=el('article'); card.append(el('strong',change.path));
    if (change.conflict) card.append(el('p','Конфликт с опубликованной версией.'));
    const pair=el('div'); pair.className='comparison';
    for (const [label,data] of [['Было',change.before],['Предложено',change.after]]) {
      const side=el('section'); side.append(el('b',label),el('pre',value(data))); pair.append(side);
    }
    card.append(pair); pane.append(card);
    const photo=/^\/api\/media\/([a-f\d-]{36})\/preview$/.exec(change.after?.dataUrl ?? '');
    if (photo) fetch('/api/photo-preview?id='+photo[1],{ headers:{ Authorization:`Bearer ${credential}` } }).then(async response=>{
      if (!response.ok || !card.isConnected) return;
      const link=URL.createObjectURL(await response.blob()), img=el('img');
      img.alt='Превью загруженного фото'; img.className='review-photo'; img.src=link;
      img.onload=img.onerror=()=>URL.revokeObjectURL(link); card.append(img);
    }).catch(()=>{});
  }
  if (proposal.status==='pending') for (const accept of [true,false]) pane.append(button(accept?'Принять все правки':'Отклонить предложение',async()=>{
    await api('decide',{ id,version:proposal.version,accept }); pane.hidden=true; await proposals(); await status();
  }));
}
async function log() { const {log}=await api('log'); $('log').textContent=log; return log; }
$('start').onclick=()=>void report(async()=>{ await api('start',{}); await status(); });
$('stop').onclick=()=>void report(async()=>{ await api('stop',{}); await status(); });
$('rotate').onclick=()=>void report(async()=>{
  if (!confirm('Заменить общий код? Ожидающие заявки будут закрыты.')) return;
  await api('rotate-code',{}); info('Новый код записан в .env рядом с админкой.'); await sessionsRefresh();
});
$('import').onsubmit=event=>{
  event.preventDefault();
  if (!confirm('Опубликовать этот файл как общую версию дерева?')) return;
  const input=event.currentTarget; input.querySelector('button').disabled=true;
  info('Импортирую дерево и готовлю превью…');
  void report(async()=>{
    const result=await api('import',{path:new FormData(input).get('path').trim()});
    info(`Опубликована ревизия ${result.revision}. Карточек: ${result.people}.`); await sessionsRefresh(); await proposals();
  }).finally(()=>void report(status));
};
$('refresh-sessions').onclick=()=>void report(sessionsRefresh);
$('refresh-proposals').onclick=()=>void report(proposals);
$('refresh-log').onclick=()=>void report(log);
$('download-log').onclick=()=>void report(async()=>{
  const url=URL.createObjectURL(new Blob([await log()],{type:'text/plain;charset=utf-8'}));
  const a=el('a'); a.href=url; a.download='yggdrasil-server.log'; a.click(); setTimeout(()=>URL.revokeObjectURL(url),5000);
});
async function refresh() {
  await status();
  info('');
  await Promise.all([sessionsRefresh(),proposals(),log()]);
}
window.addEventListener('hashchange',()=>{
  if (acceptAdminLink()) void report(refresh);
});
void report(refresh);
setInterval(()=>void report(status),2200);
