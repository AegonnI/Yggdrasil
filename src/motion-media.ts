import type {Media} from './domain.js';

export function poster(m:Media){return m.poster??m.dataUrl;}
function original(m:Media){
  return m.dataUrl.startsWith('data:')?m.dataUrl.replace('application/octet-stream','video/webm'):'/api/media/'+encodeURIComponent(m.id)+'/motion';
}
export async function inspectMotion(file:File){
  const motion=/\.webm$/i.test(file.name)||file.type==='video/webm'?'webm' as const:
    /\.gif$/i.test(file.name)||file.type==='image/gif'?'gif' as const:undefined;
  if(!motion)return;
  if(file.size>20*1024**2)throw Error('Максимальный размер — 20 МиБ.');
  const url=URL.createObjectURL(file),canvas=document.createElement('canvas');
  try{
    const img=motion==='gif'?new Image():document.createElement('video');
    let w,h;
    if(img instanceof HTMLVideoElement){
      img.muted=true;
      await new Promise<void>((ok,fail)=>{
        const timeout=setTimeout(()=>fail(Error('Не удалось прочитать видео.')),12000);
        img.onloadeddata=()=>{clearTimeout(timeout);ok();};
        img.onerror=()=>{clearTimeout(timeout);fail(Error('Используйте WebM с VP8 или VP9.'));};
        img.src=url;
      });
      if(!Number.isFinite(img.duration)||img.duration>30)throw Error('Видео должно длиться не более 30 секунд.');
      w=img.videoWidth;h=img.videoHeight;
    }else{img.src=url;await img.decode();w=img.naturalWidth;h=img.naturalHeight;}
    if(w*h>2073600||Math.max(w,h)>1920)throw Error('Уменьшите разрешение до Full HD.');
    const ratio=Math.min(1,800/w,800/h);canvas.width=w*ratio;canvas.height=h*ratio;
    canvas.getContext('2d')!.drawImage(img,0,0,canvas.width,canvas.height);
    return {motion,poster:canvas.toDataURL('image/jpeg',.84)};
  }finally{URL.revokeObjectURL(url);}
}

export function livePhoto(m:Media){
  const frame=document.createElement('div'),image=new Image(),control=document.createElement('button');
  frame.className='live-photo';image.alt=m.title;image.src=poster(m);image.dataset.poster=image.src;control.type='button';
  frame.append(image,control);
  const video=m.motion==='webm'?document.createElement('video'):undefined;
  if(video){
    video.muted=true;video.playsInline=true;video.controls=true;video.hidden=true;
    video.onended=()=>stop();video.onerror=()=>stop();frame.append(video);
  }
  let playing=false;
  function stop(){
    playing=false;control.textContent='Воспроизвести';
    if(video){video.pause();video.hidden=true;}
    image.hidden=false;image.src=poster(m);
  }
  control.onclick=()=>{
    if(playing){stop();return;}
    playing=true;control.textContent='Остановить';
    if(video){video.muted=true;video.hidden=false;image.hidden=true;video.src=original(m);void video.play().catch(stop);}
    else image.src=original(m);
  };
  stop();return frame;
}
