const form=document.querySelector('#request'), notice=document.querySelector('#notice'), reset=document.querySelector('#reset');
async function status() {
  const response=await fetch('/api/session');
  if (!response.ok) throw Error('Сервер не отвечает.');
  const {state}=await response.json();
  if (state==='approved') { location.replace('/tree'); return; }
  form.hidden=state==='waiting'; reset.hidden=state==='guest';
  if (state==='waiting') notice.textContent='Заявка отправлена. Открой эту страницу в том же браузере после подтверждения.';
  if (state==='revoked') notice.textContent='Доступ завершён. Можно подать новую заявку.';
}
form.onsubmit=async event=>{
  event.preventDefault(); const submit=form.querySelector('button'); submit.disabled=true;
  try {
    const response=await fetch('/api/request-access',{ method:'POST', headers:{'Content-Type':'application/json'},body:JSON.stringify(Object.fromEntries(new FormData(form))) });
    if (!response.ok) throw Error((await response.json()).error);
    form.reset(); await status();
  } catch(error) { notice.textContent=error.message; }
  finally { submit.disabled=false; }
};
reset.onclick=async()=>{
  await fetch('/api/logout',{method:'POST'}); notice.textContent=''; await status();
};
const refresh=()=>status().catch(error=>{ notice.textContent=error.message; });
void refresh(); setInterval(refresh,6000);
