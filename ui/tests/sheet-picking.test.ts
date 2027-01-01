import { describe, expect, it } from 'vitest';
import type { Sheet } from '../src/interactive/sheet-view/drawing-payload';
import { SheetPicking } from '../src/interactive/sheet-view/sheet-picking';

// What of a sheet is under the cursor, below the view: worked out from the
// display list. A view at (100, 100) drawn 1:2 of a millimetre model: a
// point p of it is on the paper at (100, 100) + p / 2.

type Entity = Sheet['views'][number]['drawing']['entities'][number];
const edge = (index: number) => ({ body: 0, sub: { type: 'edge' as const, index } });
const face = (index: number) => ({ body: 0, sub: { type: 'face' as const, index } });
const line = (ax: number, ay: number, bx: number, by: number, sources: Entity['sources'], layer = 'sharp'): Entity =>
  ({ layer, curve: { kind: 'line', a: { x: ax, y: ay }, b: { x: bx, y: by } }, ...(sources ? { sources } : {}) });

function sheet(entities: Entity[], id = 'front'): Sheet {
  return {
    size: { width: 420, height: 297 },
    views: [{
      id, view: { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 0, 1], normal: [0, -1, 0] },
      drawing: { unit: 'mm', entities, bounds: { min: { x: 0, y: 0 }, max: { x: 100, y: 40 } }, warnings: [] },
      at: { x: 100, y: 100 }, scale: { paper: 1, model: 2 },
    }],
  } as unknown as Sheet;
}

const BLOCK: Entity[] = [
  line(0, 0, 100, 0, [edge(3), face(4)]),
  line(0, 0, 0, 40, [edge(5)]),
  { layer: 'sharp', curve: { kind: 'circle', center: { x: 60, y: 20 }, radius: 8 }, sources: [edge(9)] },
  { layer: 'sharp', curve: { kind: 'arc', center: { x: 90, y: 30 }, radius: 10, start: 0, end: Math.PI / 2 }, sources: [edge(11)] },
  line(20, 0, 20, 40, undefined, 'construction'),
  line(40, 0, 40, 16, [face(7)], 'hidden-outline'),
];
/** A point of the view on the paper. */
const paper = (x: number, y: number) => ({ x: 100 + x / 2, y: 100 + y / 2 });

describe('SheetPicking', () => {
  it('maps the paper to a view and back by its place and its scale', () => {
    const view = sheet(BLOCK).views[0];
    expect(SheetPicking.factor(view)).toBe(0.5);
    expect(SheetPicking.toView(view, { x: 130, y: 110 })).toEqual({ x: 60, y: 20 });
    expect(SheetPicking.toPaper(view, { x: 60, y: 20 })).toEqual({ x: 130, y: 110 });
  });

  it('hits the curve nearest the cursor, with the view, its place and its sources', () => {
    const hit = SheetPicking.hit(sheet(BLOCK), { ...paper(30, 0), y: 100.4 }, 1);
    expect(hit).toMatchObject({ viewId: 'front', view: 0, entity: 0, layer: 'sharp', sources: [edge(3), face(4)] });
    expect(hit!.snap).toBeUndefined();
  });

  it('hits nothing farther than the tolerance, nor a curve that draws nothing of the model', () => {
    expect(SheetPicking.hit(sheet(BLOCK), { ...paper(30, 0), y: 102 }, 1)).toBeNull();
    // The construction line at x = 20 has no sources.
    expect(SheetPicking.hit(sheet(BLOCK), paper(20, 20), 0.5)).toBeNull();
  });

  it('measures to a circle by its rim and to an arc by what is drawn of it', () => {
    expect(SheetPicking.hit(sheet(BLOCK), paper(68, 20), 0.5)?.entity).toBe(2);
    expect(SheetPicking.hit(sheet(BLOCK), paper(60, 20), 0.5)).toBeNull();
    // On the arc's quarter, and on the rest of its circle.
    expect(SheetPicking.hit(sheet(BLOCK), paper(90 + 10 * Math.SQRT1_2, 30 + 10 * Math.SQRT1_2), 0.5)?.entity).toBe(3);
    expect(SheetPicking.hit(sheet(BLOCK), paper(90 - 10 * Math.SQRT1_2, 30 - 10 * Math.SQRT1_2), 0.5)).toBeNull();
    expect(SheetPicking.distance(BLOCK[3].curve, { x: 90, y: 20 })).toBeCloseTo(Math.hypot(10, 10), 9);
  });

  it('takes what the viewer sees before what is behind the model, where the two lie as near', () => {
    const entities = [line(0, 0, 50, 0, [face(1)], 'hidden-outline'), line(0, 0, 50, 0, [edge(2)], 'sharp')];
    expect(SheetPicking.hit(sheet(entities), paper(25, 0), 1)?.entity).toBe(1);
  });

  it('snaps to the ends and the middle of the line pointed at, and to no other line\'s end', () => {
    const at = (x: number, y: number) => SheetPicking.hit(sheet(BLOCK), paper(x, y), 1, { snaps: true });
    expect(at(99.5, 0)?.snap).toMatchObject({ kind: 'end', point: [100, 0], at: { x: 150, y: 100 } });
    expect(at(50.5, 0)?.snap).toMatchObject({ kind: 'center', point: [50, 0] });
    expect(at(30, 0)?.snap).toBeUndefined();
    // The hidden line at x = 40 ends on the long one: a click on the long one beside it is of the long one.
    expect(at(41, 0)).toMatchObject({ entity: 0 });
    expect(at(41, 0)?.snap).toBeUndefined();
  });

  it('snaps to the corner where a visible edge stops at the one pointed at, which is no end of that one', () => {
    // A T: an upright edge from (40, 0) up to the long one's level.
    const tee = [line(0, 20, 100, 20, [edge(1)]), line(40, 0, 40, 20, [edge(2)]), line(70, 0, 70, 20, [face(3)], 'hidden-outline')];
    const at = (x: number, y: number) => SheetPicking.hit(sheet(tee), paper(x, y), 1, { snaps: true });
    expect(at(40.5, 20)).toMatchObject({ entity: 1, snap: { kind: 'end', point: [40, 20] } });
    // Where a line behind the model stops under it, the click is of the edge.
    expect(at(70.5, 20)).toMatchObject({ entity: 0 });
    expect(at(70.5, 20)?.snap).toBeUndefined();
    // Pointed at itself, the hidden line has its ends.
    expect(at(70, 1)).toMatchObject({ entity: 2, snap: { kind: 'start', point: [70, 0] } });
  });

  it('snaps to the centre of the circle last pointed at once the pointer has left its rim', () => {
    const rim = SheetPicking.hit(sheet(BLOCK), paper(68, 20), 0.5, { snaps: true })!;
    expect(rim.snap).toBeUndefined();
    expect(SheetPicking.hit(sheet(BLOCK), paper(60.4, 20), 0.5, { snaps: true })).toBeNull();
    const centre = SheetPicking.hit(sheet(BLOCK), paper(60.4, 20), 0.5, { snaps: true, last: rim });
    expect(centre).toMatchObject({ entity: 2, snap: { kind: 'center', point: [60, 20] } });
    // Another render's hit names no curve of this sheet.
    expect(SheetPicking.hit(sheet(BLOCK, 'other'), paper(60.4, 20), 0.5, { snaps: true, last: rim })).toBeNull();
  });

  it('has a nearer reach for a point than for its curve when told one', () => {
    const near = (snapTolerance: number) => SheetPicking.hit(sheet(BLOCK), paper(98.4, 0), 1, { snaps: true, snapTolerance })?.snap;
    expect(near(1)).toMatchObject({ kind: 'end' });
    expect(near(0.5)).toBeUndefined();
  });

  it('takes a line drawn in pieces whole: the ends and the middle are the edge\'s, not a piece\'s', () => {
    // One edge, drawn in three pieces where hidden lines cross it; the middle one draws a rim too.
    const pieces = [line(0, 0, 9, 0, [face(12)]), line(9, 0, 31, 0, [face(12), edge(33)]), line(31, 0, 100, 0, [face(12)]), line(100, 0, 100, 12, [edge(14)])];
    const view = sheet(pieces).views[0];
    expect(SheetPicking.wholeLine(view, 1)).toEqual({ a: { x: 0, y: 0 }, b: { x: 100, y: 0 } });
    expect(SheetPicking.snapsOf(view, 1).map(snap => snap.point)).toEqual([[0, 0], [100, 0], [50, 0]]);
    // A line that shares nothing with it, or lies on another line, is none of it.
    expect(SheetPicking.wholeLine(view, 3)).toEqual({ a: { x: 100, y: 0 }, b: { x: 100, y: 12 } });
    expect(SheetPicking.wholeLine(view, 9)).toBeNull();
  });

  it('writes a hit as the pick the server reads', () => {
    const hit = SheetPicking.hit(sheet(BLOCK), paper(99.5, 0), 1, { snaps: true })!;
    expect(SheetPicking.pickOf(hit)).toEqual({ sources: [edge(3), face(4)], entity: 0, snap: 'end', point: [100, 0] });
    const whole = SheetPicking.hit(sheet(BLOCK), paper(30, 0), 1)!;
    expect(SheetPicking.pickOf(whole)).toEqual({ sources: [edge(3), face(4)], entity: 0 });
    expect(SheetPicking.same(hit, whole)).toBe(false);
    expect(SheetPicking.same(whole, { ...whole })).toBe(true);
    expect(SheetPicking.same(null, null)).toBe(true);
  });
});
