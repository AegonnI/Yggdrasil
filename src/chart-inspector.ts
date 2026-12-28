export interface ChartPoint { x:number; y:number; label:string; color:string; barWidth?:number; activate?:()=>void }

export function nearestPoint(points:ChartPoint[],x:number,y:number,radius:number) {
  let index=-1, best=radius*radius;
  for(let i=0;i<points.length;i++) {
    const point=points[i]!;
    if(point.barWidth && Math.abs(x-point.x)<=point.barWidth/2 && y>=point.y && y<=420)return i;
    const d=(x-point.x)**2+(y-point.y)**2;
    if(d<=best) {best=d;index=i;}
  }
  return index;
}

// The marker stays in SVG coordinates, the text stays legible at phone scale.
export function inspectChart(svg:SVGSVGElement,points:ChartPoint[]) {
  const box=document.createElement('div'), label=document.createElement('output');
  box.className='chart-frame'; label.className='point-value'; label.hidden=true;
  const marker=document.createElementNS('http://www.w3.org/2000/svg','rect');
  marker.setAttribute('class','point-marker'); marker.style.display='none';
  svg.before(box); box.append(svg,label); svg.append(marker); svg.tabIndex=0;
  let index=-1;
  function show(i:number) {
    const p=points[i], matrix=svg.getScreenCTM();
    index=i;
    if(!p || !matrix) {label.hidden=true;marker.style.display='none';return;}
    const size=9/matrix.a;
    marker.style.display='';
    marker.style.fill=label.style.color=label.style.borderColor=p.color;
    for(const [key,value] of Object.entries({x:p.x-size/2,y:p.y-size/2,width:size,height:size})) marker.setAttribute(key,String(value));
    label.textContent=p.label;label.hidden=false;
    const rect=box.getBoundingClientRect(), pos=new DOMPoint(p.x,p.y).matrixTransform(matrix);
    const x=pos.x-rect.left, y=pos.y-rect.top;
    label.style.left=Math.max(0,Math.min(x-label.offsetWidth/2,rect.width-label.offsetWidth))+'px';
    label.style.top=(y>label.offsetHeight+12?y-label.offsetHeight-11:y+11)+'px';
  }
  function hit(event:MouseEvent) {
    const matrix=svg.getScreenCTM(); if(!matrix)return -1;
    const p=new DOMPoint(event.clientX,event.clientY).matrixTransform(matrix.inverse());
    return nearestPoint(points,p.x,p.y,28/matrix.a);
  }
  svg.onpointermove=e=>{if(e.pointerType!=='touch'){const i=hit(e);if(i!==index)show(i);}};
  svg.onpointerleave=e=>{if(e.pointerType!=='touch')show(-1);};
  svg.onclick=e=>{const i=hit(e);show(i);points[i]?.activate?.();};
  svg.onblur=()=>show(-1);
  svg.onkeydown=e=>{
    if(e.key==='Escape' && index>=0){e.preventDefault();show(-1);return;}
    if(e.key==='Enter'){points[index]?.activate?.();return;}
    if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
    e.preventDefault();
    show(e.key==='Home'?0:e.key==='End'?points.length-1:Math.max(0,Math.min(points.length-1,index+(e.key==='ArrowLeft'?-1:1))));
  };
  return {reset:()=>show(-1),focus:show};
}
