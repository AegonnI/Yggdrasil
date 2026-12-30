import { defaultView } from '/dist/domain.js';
import { validateProjectView } from '/dist/persistence.js';
import { MAX_PORTRAIT_ZOOM } from '/dist/portrait.js';
import { installMobileTree, mobileViewport } from './mobile.js';

async function request(path,options) {
  const response=await fetch(path,options);
  if (response.status===401) location.replace('/');
  if (!response.ok) throw Error((await response.json().catch(()=>({}))).error ?? 'Сервер не отвечает.');
  return response.json();
}
let user,workspace,dirty=false,viewTimer,unsavedView,uploading=false,saving=false;
let legacyPortraits={};
const element=id=>document.getElementById(id);
const displayTitle=title=>/^мо[её] семейное дерево$/iu.test(title.trim()) ? 'Family' : title;
const soft=(callback)=>{ try { return callback(); } catch { return undefined; } };
const prefIds=['compact-filters','fan-mode','experimental-dates','estimate-spread','quick-mode'];
const readPref=id=>element(id).type==='checkbox' ? element(id).checked : element(id).value;
const compactOnLoad = mobileViewport.matches;
function preferencesKey(id) { return `ygg-web-v1:${user?.profile}:${id}${compactOnLoad ? ':phone' : ''}`; }
const restorePortraitButton=document.createElement('button');
restorePortraitButton.type='button';
restorePortraitButton.id='restore-local-portraits';
restorePortraitButton.textContent='Восстановить местное кадрирование';
restorePortraitButton.hidden=true;
function keepLegacyPortraits(project,source,published) {
  let available=false;
  legacyPortraits=Object.fromEntries(project.people.flatMap(({id,portraitId})=>{
    const entry=source[id], frame=entry?.frame;
    if (!portraitId || entry?.photo!==portraitId || !frame || !['circle','rounded'].includes(frame.shape)
      || !(Number.isFinite(frame.x) && frame.x>=0 && frame.x<=1 && Number.isFinite(frame.y) && frame.y>=0 && frame.y<=1
        && Number.isFinite(frame.zoom) && frame.zoom>=.1 && frame.zoom<=MAX_PORTRAIT_ZOOM)) return [];
    const shared=project.view.portraits?.[id];
    const alreadyShown=shared && shared.x===frame.x && shared.y===frame.y && shared.zoom===frame.zoom;
    if (published && alreadyShown) return [];
    if (!alreadyShown) available=true;
    return [[id,entry]];
  }));
  restorePortraitButton.hidden=!available;
}
function remember(project) {
  if (!workspace?.project || project.id!==workspace.project.id) return;
  unsavedView=project;
  clearTimeout(viewTimer); viewTimer=setTimeout(flush,180);
}
function flush() {
  if (!unsavedView || !workspace?.project || unsavedView.id!==workspace.project.id) return;
  const { view,calendar,id }=unsavedView;
  const preferences={ schemaVersion:1,view:{ ...view,portraits:undefined },legacyPortraits,calendar:{ activeCalendarId:calendar.activeCalendarId,
    historicalDisplay:calendar.historicalDisplay,showAbbreviations:calendar.showAbbreviations },options:Object.fromEntries(prefIds.map(key=>[key,readPref(key)])) };
  soft(()=>localStorage.setItem(preferencesKey(id),JSON.stringify(preferences)));
}
function restore(project) {
  const prefs=soft(()=>JSON.parse(localStorage.getItem(preferencesKey(project.id))));
  if (prefs?.schemaVersion!==1) { project.view={...defaultView(),...project.view}; return project; }
  const original=project.view, saved=prefs.view;
  const stored=prefs.legacyPortraits ?? Object.fromEntries(project.people.flatMap(({id,portraitId})=>
    saved?.portraits?.[id] && portraitId ? [[id,{ photo:portraitId,frame:saved.portraits[id] }]] : []));
  keepLegacyPortraits(project,stored,workspace.status!=='pending');
  if(!saved)project.view={...defaultView(),...project.view};
  if (saved) {
    const ids=new Set(project.people.map(p=>p.id)), houses=new Set(project.houses.map(h=>h.id));
    const trim=map=>Object.fromEntries(Object.entries(map ?? {}).filter(([id])=>ids.has(id)));
    const children=new Set(project.relationships.map(r=>JSON.stringify([r.parentId,r.childId])));
    const view={ ...defaultView(), ...saved,nodes:trim(saved.nodes),portraits:original.portraits,
      childOrder:Object.fromEntries(Object.entries(trim(saved.childOrder)).map(([id,order])=>[id,order.filter(child=>children.has(JSON.stringify([id,child])))])) };
    if (!ids.has(view.focusId)) { delete view.focusId; if (view.filter!=='pets') view.filter='all'; }
    if (!ids.has(view.egoId)) { delete view.egoId; view.layoutMode='basic'; }
    if (!houses.has(view.houseId)) delete view.houseId;
    if (view.houseFilter) view.houseFilter.ids=view.houseFilter.ids.filter(id=>houses.has(id));
    if (view.addedUnderFilter) view.addedUnderFilter=view.addedUnderFilter.filter(id=>ids.has(id));
    project.view=view;
    try { validateProjectView(project); } catch { project.view=original; }
  }
  if (project.calendar.calendars.some(c=>c.id===prefs.calendar?.activeCalendarId)) project.calendar.activeCalendarId=prefs.calendar.activeCalendarId;
  if (['gregorian','byzantine','hebrew','roman'].includes(prefs.calendar?.historicalDisplay)) project.calendar.historicalDisplay=prefs.calendar.historicalDisplay;
  if (typeof prefs.calendar?.showAbbreviations==='boolean') project.calendar.showAbbreviations=prefs.calendar.showAbbreviations;
  for (const id of prefIds) if (prefs.options?.[id]!==undefined) {
    if (element(id).type==='checkbox') element(id).checked=!!prefs.options[id]; else element(id).value=prefs.options[id];
    element(id).dispatchEvent(new Event('change'));
  }
  return project;
}
function treeResult() {
  if (!workspace.project) return null;
  const publishedView=workspace.project.view;
  const project=restore(workspace.project);
  const focusPerson=compactOnLoad && project.view===publishedView ? workspace.person ?? project.people[0]?.id : undefined;
  return { project,name:displayTitle(project.title),migrated:false,focusPerson };
}
const proposalBadge=document.createElement('small');
proposalBadge.id='family-proposal-status';
proposalBadge.setAttribute('role','status');
function showProposalStatus(text) {
  proposalBadge.textContent=text;
  proposalBadge.hidden=!text;
}
function badge(proposal) {
  showProposalStatus({ pending:'Правки ждут подтверждения',accepted:'Правки приняты',rejected:'Правки отклонены' }[proposal] ?? '');
}

try {
  user=await request('/api/session');
  if (user.state!=='approved') location.replace('/');
  workspace=await request('/api/workspace');
  if (!workspace.project) {
    document.querySelector('main').replaceChildren('Администратор ещё не опубликовал дерево.');
    setInterval(async()=>{ const state=await request('/api/session').catch(()=>null); if (state?.publication) location.reload(); },5000);
  } else {
    const save=element('save'); save.textContent='Предложить изменения';
    save.classList.add('proposal-idle');
    element('save-as').hidden=true; element('open').hidden=true;
    element('save-state').after(proposalBadge); badge(workspace.status);
    save.after(restorePortraitButton);
    const exit=document.createElement('button'); exit.textContent='Выйти';
    exit.onclick=async()=>{ if (dirty && !confirm('Выйти без отправки правок?')) return; await request('/api/logout',{method:'POST'}); location.replace('/'); };
    restorePortraitButton.after(exit);
    const none=()=>{};
    window.desktop={
      recentPeopleScope:user.profile,
      mobileTree:installMobileTree(),
      initial:async()=>treeResult(), recent:async()=>[], open:async()=>null,
      dirty(value) { dirty=value; save.classList.toggle('proposal-idle', !dirty); }, onSaveBeforeClose:none, closeSaved:none,
      onRecoveryError:none, clearRecovery:async()=>{},
      checkpoint:async snapshot=>{ remember(snapshot.project); return true; }, checkpointView:async()=>true,
      viewChanged:remember, searchPlaces:async()=>[],
      async recordUsage(batch) {
        const response = await fetch('/api/diagnostics', { method:'POST', keepalive:true,
          headers:{ 'Content-Type':'application/json' }, body:JSON.stringify(batch) });
        return response.ok;
      },
      onRestorePortraits:restore=>{ restorePortraitButton.onclick=()=>restore(legacyPortraits); },
      openMapCredits:async()=>window.open('https://www.openstreetmap.org/copyright','_blank','noopener,noreferrer'),
      openGoogleMaps:async query=>window.open(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`,'_blank','noopener,noreferrer'),
      originalImage:id=>`/api/media/${encodeURIComponent(id)}/original`,
      cardImage:(media,frame)=>frame.zoom<=2 ? `/api/media/${encodeURIComponent(media.id)}/thumbnail` : undefined,
      async uploadImage(file) {
        if (file.size>500*1024**2) throw Error('Размер фото превышает 500 МиБ.');
        uploading=true;
        try { return await request('/api/photos',{ method:'POST', headers:{'Content-Type':'application/octet-stream'}, body:file }); }
        finally { uploading=false; }
      },
      async save({project}) {
        if (workspace.refreshRequired) throw Error('Предыдущие правки сохранены. Вкладке нужна актуальная версия дерева для следующей отправки.');
        remember(project); flush();
        const media=project.media.map(({ dataUrl,...meta })=>meta);
        saving=true;
        try {
          const proposal=await request('/api/proposals',{ method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
            revision:workspace.revision,pendingVersion:workspace.pendingVersion,
            project:{ ...project,species:project.species ?? [],races:project.races ?? [],view:{ portraits:project.view.portraits ?? {} },media }
          }) });
          workspace=proposal; badge(proposal.status);
          keepLegacyPortraits(proposal.project,legacyPortraits,proposal.status!=='pending'); flush();
          return { name:displayTitle(project.title) };
        } finally { saving=false; }
      }
    };
    window.addEventListener('beforeunload',event=>{ if (dirty || uploading) { event.preventDefault(); event.returnValue=''; } });
    window.addEventListener('pagehide',flush);
    for (const id of prefIds) element(id).addEventListener('change',flush);
    await import('/dist/renderer.js');
    setInterval(async()=>{
      if (saving) return;
      const checkedWorkspace=workspace;
      const current=await request('/api/session').catch(()=>null);
      if (!current || saving || checkedWorkspace!==workspace) return;
      if (current.state!=='approved') { location.replace('/'); return; }
      if (current.publication!==workspace.publication || current.pendingVersion!==workspace.pendingVersion) {
        if (!dirty && !uploading && !document.querySelector('#editor-dialog').open) { flush(); location.reload(); }
        else if (workspace.pendingVersion && !current.pendingVersion) {
          if (current.proposal==='accepted' && dirty) showProposalStatus('Предыдущие правки приняты');
          else badge(current.proposal);
        }
        else showProposalStatus('Дерево обновилось на сервере');
      }
    },5000);
  }
} catch (error) { document.querySelector('main').replaceChildren(error.message); }
