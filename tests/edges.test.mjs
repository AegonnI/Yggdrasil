import test from 'node:test';
import assert from 'node:assert/strict';
import { newProject, addPerson, visiblePeople } from '../dist/domain.js';
import { autoLayout, CARD_W, CARD_H } from '../dist/layout.js';
import { edgePaths, distanceToEdge } from '../dist/edges.js';
import { drawEdge } from '../dist/canvas.js';
import { cardMotion, edgeGrowth, flexBetweenCards, growthTimes, transformCardPoint } from '../dist/tree-animation.js';

function drawingContext() {
  const calls = [], gradient = { addColorStop: (...args) => calls.push(['stop', ...args]) };
  const ctx = {
    save: () => calls.push(['save']), restore: () => calls.push(['restore']),
    createLinearGradient: (...args) => { calls.push(['gradient', ...args]); return gradient; },
    setLineDash: value => calls.push(['dash', value]), beginPath: () => {}, moveTo: () => {}, lineTo: () => {},
    stroke: () => calls.push(['stroke', ctx.strokeStyle, ctx.lineCap, ctx.lineWidth])
  };
  return { ctx, calls, gradient };
}

test('marriages use round gradient dots in partner order at every zoom, including when selected', () => {
  const p = newProject(), a = addPerson(p), b = addPerson(p);
  p.marriages.push({ id: 'm', partnerIds: [a, b] }); autoLayout(p);
  const edge = edgePaths(p, visiblePeople(p))[0];
  const { ctx, calls, gradient } = drawingContext();
  drawEdge(ctx, edge, ['#ff0000', '#0000ff'], 0.5, true);
  assert.deepEqual(calls.find(x => x[0] === 'gradient'), ['gradient', ...edge.points[0], ...edge.points.at(-1)]);
  assert.deepEqual(calls.filter(x => x[0] === 'stop'), [['stop', 0, '#ff0000'], ['stop', 1, '#0000ff']]);
  assert.deepEqual(calls.find(x => x[0] === 'dash'), ['dash', [0, 14]]);
  assert.deepEqual(calls.find(x => x[0] === 'stroke'), ['stroke', gradient, 'round', 9]);
  assert.equal(calls.at(-1)[0], 'restore');
});

test('marriage dotted appearance keeps the entire side route selectable and repeated marriages distinct', () => {
  const p = newProject(), a = addPerson(p), b = addPerson(p);
  p.marriages.push({ id: 'm', partnerIds: [a, b] }, { id: 'repeat', partnerIds: [b, a] }); autoLayout(p);
  const [first, second] = edgePaths(p, visiblePeople(p));
  assert.notDeepEqual(first.points, second.points);
  const start = first.points[0]; assert.equal(start[1], p.view.nodes[a].y + CARD_H / 2);
  assert.ok(start[0] === p.view.nodes[a].x || start[0] === p.view.nodes[a].x + CARD_W);
  for (let i = 1; i < first.points.length; i++) {
    const aa = first.points[i - 1], bb = first.points[i];
    assert.equal(distanceToEdge((aa[0] + bb[0]) / 2, (aa[1] + bb[1]) / 2, first), 0);
  }
  assert.equal(edgePaths(p, new Set([a])).length, 0);
});

test('secondary parent dashes and selected parent colors stay distinct from marriage dots', () => {
  const { ctx, calls } = drawingContext();
  drawEdge(ctx, { id: 'r', a: 'a', b: 'b', marriage: false, secondary: true, points: [[0, 0], [10, 10]] }, ['#123456', '#abcdef'], 2, true);
  assert.deepEqual(calls.find(x => x[0] === 'dash'), ['dash', [2, 2]]);
  assert.deepEqual(calls.find(x => x[0] === 'stroke'), ['stroke', '#ffda68', 'butt', 2]);
  assert.ok(!calls.some(x => x[0] === 'gradient'));
});

test('unspecified descent retains a distinct line pattern without drawing a label', () => {
  const { ctx, calls } = drawingContext(); ctx.fillText = () => assert.fail('a removed label was drawn');
  drawEdge(ctx, { id: 'd', a: 'a', b: 'b', marriage: false, secondary: false, descent: true, points: [[0, 0], [10, 10]] }, ['#123456', '#abcdef'], 1);
  assert.deepEqual(calls.find(x => x[0] === 'dash'), ['dash', [10, 4, 2, 4]]);
  assert.ok(calls.some(x => x[0] === 'stroke'));
});

test('parent and descent routes always leave below and enter from above, even for inverted manual positions', () => {
  const p = newProject(), a = addPerson(p), b = addPerson(p);
  const positions = [{ x: 400, y: 500 }, { x: 400, y: 0 }, { x: -400, y: 0 }, { x: 0, y: 0 }, { x: 400, y: 250 }];
  for (const kind of ['primary', 'secondary', 'descent']) for (const position of positions) {
    p.relationships = kind === 'descent' ? [] : [{ id: 'edge', kind: 'parent-child', parentId: a, childId: b, order: 0, ...(kind === 'secondary' ? { role: 'secondary' } : {}) }];
    p.descentLinks = kind === 'descent' ? [{ id: 'edge', ancestorId: a, descendantId: b }] : [];
    p.view.nodes = { [a]: { x: 0, y: 250, pinned: true }, [b]: { ...position, pinned: true } };
    const path = edgePaths(p, visiblePeople(p))[0], points = path.points, parent = p.view.nodes[a], child = p.view.nodes[b];
    assert.deepEqual(points[0], [parent.x + CARD_W / 2, parent.y + CARD_H]);
    assert.deepEqual(points.at(-1), [child.x + CARD_W / 2, child.y]);
    assert.equal(points[1][0], points[0][0]); assert.ok(points[1][1] > points[0][1]);
    assert.equal(points.at(-2)[0], points.at(-1)[0]); assert.ok(points.at(-2)[1] < points.at(-1)[1]);
    for (let i = 1; i < points.length; i++) {
      const [x1, y1] = points[i - 1], [x2, y2] = points[i];
      assert.ok(x1 === x2 || y1 === y2);
      assert.equal(distanceToEdge((x1 + x2) / 2, (y1 + y2) / 2, path), 0);
      for (const card of [parent, child]) {
        const crossesInterior = x1 === x2
          ? x1 > card.x && x1 < card.x + CARD_W && Math.max(y1, y2) > card.y && Math.min(y1, y2) < card.y + CARD_H
          : y1 > card.y && y1 < card.y + CARD_H && Math.max(x1, x2) > card.x && Math.min(x1, x2) < card.x + CARD_W;
        assert.equal(crossesInterior, false, `${kind}: line crosses its endpoint card`);
      }
    }
  }
});

test('animated branches grow in lineage order and moving endpoints retain their card ports', () => {
  const p = newProject(), a = addPerson(p), b = addPerson(p,a), c = addPerson(p,b);
  p.view.nodes = { [a]:{x:0,y:0}, [b]:{x:250,y:166}, [c]:{x:25,y:332} };
  p.view.treeAnimations = true;
  const edges=edgePaths(p,visiblePeople(p)), times=growthTimes([a,b,c],edges), route=edges[0];
  assert.deepEqual([...times.values()],[0,200,400]);
  assert.ok(route.points.some(([x,y],i)=>i>0 && x!==route.points[i-1][0] && y!==route.points[i-1][1]));
  const box={...p.view.nodes[a],width:CARD_W,height:CARD_H}, move=cardMotion(box,0,100,100,{x:230,y:25,strength:1});
  const origin=route.points[0], start=transformCardPoint(origin,box,move), end=route.points.at(-1);
  const restored=transformCardPoint(start,box,move,true);
  assert.ok(Math.hypot(restored[0]-origin[0],restored[1]-origin[1])<1e-9);
  const animated=flexBetweenCards(route,start,end);
  assert.deepEqual(animated.points[0],start); assert.deepEqual(animated.points.at(-1),end);
  assert.equal(edgeGrowth(animated,20,times.get(a),times.get(b),1),undefined);
  const growth=edgeGrowth(animated,140,times.get(a),times.get(b),1);
  assert.notDeepEqual(growth.edge.points.at(-1),end);
  assert.ok(growth.spark.length>2);
  assert.deepEqual(edgeGrowth(animated,500,times.get(a),times.get(b),1).edge.points.at(-1),end);
});
