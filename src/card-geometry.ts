import type { Person, Position, Project } from './domain.js';
import { CARD_W, CARD_H } from './layout-packing.js';

export function cardBox(project: Project, person: Person, node: Position) {
  const shape = project.view.cardShape ?? 'classic';
  if (shape === 'classic' || shape === 'patronymic') return {x:node.x,y:node.y,width:CARD_W,height:CARD_H};
  const hasName=Object.values(person.names).some(s=>s.trim()) || !!person.additionalNames?.length;
  const hasDate=!!(person.birth || person.death);
  const width = shape==='soft' ? Math.min(148,Math.max(72,
    (person.names.display || [person.names.given,person.names.family].filter(Boolean).join(' ')).length*7+24,
    hasDate ? 118 : 0, (person.names.patronymic?.length ?? 0)*6+20)) : 138;
  const height = shape==='soft' ? (person.portraitId?57:8)+(hasName?36:8)+(hasDate?20:8)+20 : 148;
  return {x:node.x+(CARD_W-width)/2,y:node.y,width,height};
}

export type CardBox = ReturnType<typeof cardBox>;
export function cardOutline(shape: Project['view']['cardShape'], box:CardBox, hasPortrait:boolean) {
  const {x,y,width:w,height:h}=box, path=new Path2D(), mid=x+w/2;
  if(shape==='leaf') {
    path.moveTo(mid,y);
    path.bezierCurveTo(x+w*.84,y+h*.04,x+w,y+h*.22,x+w,y+h*.5);
    path.bezierCurveTo(x+w,y+h*.83,x+w*.72,y+h*.95,mid,y+h);
    path.bezierCurveTo(x+w*.15,y+h*.94,x,y+h*.77,x,y+h*.5);
    path.bezierCurveTo(x,y+h*.20,x+w*.31,y+h*.16,mid,y);
    path.closePath();
  } else if(shape==='soft') {
    const top = hasPortrait ? Math.min(32,w*.4) : w*.42;
    path.moveTo(mid,y);
    path.bezierCurveTo(mid+top,y,mid+top,y+h*.23,mid+top*.88,y+h*.34);
    path.bezierCurveTo(mid+top*.8,y+h*.43,x+w,y+h*.35,x+w,y+h*.56);
    path.bezierCurveTo(x+w,y+h*.71,x+w*.83,y+h*.69,x+w*.87,y+h*.78);
    path.bezierCurveTo(x+w*.93,y+h*.96,x+w*.75,y+h,mid,y+h);
    path.bezierCurveTo(x+w*.25,y+h,x+w*.07,y+h*.96,x+w*.13,y+h*.78);
    path.bezierCurveTo(x+w*.17,y+h*.69,x,y+h*.71,x,y+h*.56);
    path.bezierCurveTo(x,y+h*.35,mid-top*.8,y+h*.43,mid-top*.88,y+h*.34);
    path.bezierCurveTo(mid-top,y+h*.23,mid-top,y,mid,y);
    path.closePath();
  } else path.roundRect(x,y,w,h,shape==='vertical'?14:6);
  return path;
}
