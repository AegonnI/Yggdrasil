import test from 'node:test';
import assert from 'node:assert/strict';
import { TreeCanvas } from '../dist/canvas.js';
import { SpatialIndex } from '../dist/spatial-index.js';

test('overview caches world paths but never reuses a stale selection, layout or viewport', t => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis,'Path2D');
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis,'Path2D',descriptor);
    else delete globalThis.Path2D;
  });
  globalThis.Path2D = class {
    points = [];
    moveTo(x,y) { this.points.push(['M',x,y]); }
    lineTo(x,y) { this.points.push(['L',x,y]); }
  };
  const entry = (id,x,marriage=false) => ({
    left:x, right:x+50, top:10, bottom:40, order:x,
    edge:{id,marriage,points:[[x,10],[x,40],[x+50,40]]}
  });
  const entries = [entry('parent',5),entry('spouses',20,true),entry('far',3000)];
  const geometry = () => ({
    byEdge:new Map(entries.map(e=>[e.edge.id,e])),
    cards:new SpatialIndex([]),edgeIndex:new SpatialIndex(entries)
  });
  const tree = Object.create(TreeCanvas.prototype);
  const g = geometry();
  const view = (left,zoom=.1,scene=g) => tree.overviewItems({left,right:left+500,top:0,bottom:400},scene,zoom);
  assert.deepEqual(view(0).edges,[]);
  const initial=g.overview;
  assert.deepEqual(initial.lineage.points,[['M',5,10],['L',5,40],['L',55,40]]);
  assert.equal(initial.marriages.points.length,3);
  view(50,.15);
  assert.equal(g.overview,initial);
  tree.selectedEdge='parent';
  assert.deepEqual(view(0).edges,[entries[0]]);
  assert.equal(g.overview.lineage.points.length,0);
  assert.deepEqual(view(2900).edges,[]);
  assert.equal(g.overview.left,2900);
  assert.deepEqual(g.overview.lineage.points[0],['M',3000,10]);
  tree.selectedEdge=undefined;
  view(0);
  assert.deepEqual(g.overview.lineage.points,initial.lineage.points);
  const other=geometry();
  view(0,.1,other);
  assert.notEqual(other.overview,g.overview);
});
