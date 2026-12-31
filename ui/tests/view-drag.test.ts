import { describe, expect, it } from 'vitest';
import { Sheets } from '../../lib/io/drawing/sheet';
import type { DrawingRow, Sheet } from '../src/interactive/sheet-view/drawing-payload';
import { ViewDrag, ViewGhost } from '../src/interactive/sheet-view/view-drag';

// The arithmetic of moving and placing views on a sheet: paper millimetres, Y up.

type Properties = NonNullable<DrawingRow['properties']>;
const own = (set: Partial<Properties['own']> = {}): Properties['own'] =>
  ({ at: false, scale: false, hiddenLines: false, tangentEdges: false, rotate: false, configuration: false, aligned: false, ...set });
const row = (id: string, properties: Partial<Properties> = {}): DrawingRow => ({
  id, kind: properties.parent ? 'projected-view' : 'view', name: id, parentId: 's', sheet: 0, status: 'ok', warnings: [],
  properties: {
    model: 'Bracket', orientation: 'front', side: null, parent: null, aligned: false, at: [100, 100], scale: [1, 1],
    hiddenLines: true, tangentEdges: 'solid', rotate: 0, configuration: 'Default', configurations: ['Default'], own: own(), ...properties,
  },
} as DrawingRow);

/** A front view with a top view under it and a side view beside it, both lined up, and an isometric view of its own. */
const rows = (): DrawingRow[] => [
  row('front', { own: own({ at: true }) }),
  row('top', { parent: 'front', side: 'below', aligned: true }),
  row('side', { parent: 'front', side: 'right', aligned: true }),
  row('iso', { orientation: 'iso', own: own({ at: true }) }),
];

describe('ViewDrag: which way a view goes', () => {
  it('a view() goes anywhere, a lined up projected view along the line to its parent only', () => {
    const [front, top, side] = rows();
    expect(ViewDrag.axisOf(front)).toBeNull();
    expect(ViewDrag.axisOf(top)).toBe('y');
    expect(ViewDrag.axisOf(side)).toBe('x');
    expect(ViewDrag.constrain(front, { dx: 7, dy: -3 })).toEqual({ dx: 7, dy: -3 });
    expect(ViewDrag.constrain(top, { dx: 7, dy: -3 })).toEqual({ dx: 0, dy: -3 });
    expect(ViewDrag.constrain(side, { dx: 7, dy: -3 })).toEqual({ dx: 7, dy: 0 });
  });

  it('a projected view freed by .aligned(false) goes anywhere', () => {
    const freed = row('side', { parent: 'front', side: 'right', aligned: false, own: own({ at: true, aligned: true }) });
    expect(ViewDrag.axisOf(freed)).toBeNull();
    expect(ViewDrag.constrain(freed, { dx: 7, dy: -3 })).toEqual({ dx: 7, dy: -3 });
  });
});

describe('ViewDrag: which views go along', () => {
  it('a parent takes its lined up children with it, and no other view', () => {
    const moves = ViewDrag.deltas(rows(), 'front', { dx: 12, dy: -6 });
    expect(Object.fromEntries(moves)).toEqual({
      front: { dx: 12, dy: -6 },
      top: { dx: 12, dy: -6 },
      side: { dx: 12, dy: -6 },
    });
  });

  it('a child placed along the line keeps that coordinate and follows across the line only', () => {
    const all = rows();
    all[1] = row('top', { parent: 'front', side: 'below', aligned: true, own: own({ at: true }) });
    all[2] = row('side', { parent: 'front', side: 'right', aligned: true, own: own({ at: true }) });
    const moves = ViewDrag.deltas(all, 'front', { dx: 12, dy: -6 });
    // The top view keeps its Y and follows in X; the side view keeps its X and follows in Y.
    expect(moves.get('top')).toEqual({ dx: 12, dy: 0 });
    expect(moves.get('side')).toEqual({ dx: 0, dy: -6 });
  });

  it('a freed child stays, and a child of a child follows its own parent', () => {
    const all = [
      row('front'),
      row('side', { parent: 'front', side: 'right', aligned: false, own: own({ at: true, aligned: true }) }),
      row('top', { parent: 'front', side: 'below', aligned: true }),
      row('under', { parent: 'top', side: 'below', aligned: true }),
    ];
    const moves = ViewDrag.deltas(all, 'front', { dx: 5, dy: 5 });
    expect([...moves.keys()].sort()).toEqual(['front', 'top', 'under']);
    expect(moves.get('under')).toEqual({ dx: 5, dy: 5 });
  });

  it('a lined up child dragged moves along its axis alone, its own children with it', () => {
    const all = [...rows(), row('under', { parent: 'top', side: 'below', aligned: true })];
    const moves = ViewDrag.deltas(all, 'top', { dx: 30, dy: -8 });
    expect(Object.fromEntries(moves)).toEqual({ top: { dx: 0, dy: -8 }, under: { dx: 0, dy: -8 } });
  });

  it('a view that cannot move moves nothing, and an unknown view is no drag', () => {
    expect(ViewDrag.deltas(rows(), 'top', { dx: 30, dy: 0 }).get('top')).toEqual({ dx: 0, dy: 0 });
    expect(ViewDrag.deltas(rows(), 'gone', { dx: 1, dy: 1 }).size).toBe(0);
  });
});

describe('ViewDrag: where a drop snaps', () => {
  const others = [{ x: 242, y: 123 }, { x: 60, y: 40 }];

  it('goes to a whole millimetre', () => {
    expect(ViewDrag.snap({ x: 86.4, y: 201.6 }, [], { axis: null, tolerance: 2, enabled: true })).toEqual({ at: { x: 86, y: 202 }, guides: [] });
  });

  it('a free view is brought level with another view\'s origin, which wins over the millimetre and is told as a guide', () => {
    const snapped = ViewDrag.snap({ x: 90.4, y: 124.4 }, others, { axis: null, tolerance: 2.5, enabled: true });
    expect(snapped.at).toEqual({ x: 90, y: 123 });
    expect(snapped.guides).toEqual([{ axis: 'y', at: 123 }]);
    const both = ViewDrag.snap({ x: 61.2, y: 121.9 }, others, { axis: null, tolerance: 2.5, enabled: true });
    expect(both.at).toEqual({ x: 60, y: 123 });
    expect(both.guides).toEqual([{ axis: 'x', at: 60 }, { axis: 'y', at: 123 }]);
  });

  it('takes the nearest origin within the tolerance, and none beyond it', () => {
    const near = ViewDrag.snap({ x: 0, y: 41.5 }, [{ x: 0.2, y: 43 }, { x: 500, y: 40.5 }], { axis: null, tolerance: 2, enabled: true });
    expect(near.at.y).toBe(40.5);
    expect(ViewDrag.snap({ x: 0, y: 46 }, others, { axis: null, tolerance: 2, enabled: true }).guides).toEqual([]);
  });

  it('a lined up view rounds along its axis only and is brought level with nothing', () => {
    // Across its axis the coordinate is its parent's, a fraction or not.
    expect(ViewDrag.snap({ x: 86.25, y: 123.4 }, others, { axis: 'y', tolerance: 5, enabled: true })).toEqual({ at: { x: 86.25, y: 123 }, guides: [] });
    expect(ViewDrag.snap({ x: 241.6, y: 77.7 }, others, { axis: 'x', tolerance: 5, enabled: true })).toEqual({ at: { x: 242, y: 77.7 }, guides: [] });
  });

  it('snaps to nothing while the modifier is held', () => {
    expect(ViewDrag.snap({ x: 90.4, y: 123.4 }, others, { axis: null, tolerance: 5, enabled: false })).toEqual({ at: { x: 90.4, y: 123.4 }, guides: [] });
  });
});

describe('ViewDrag: the page and the paper', () => {
  it('turns Y over: the page runs down from its top edge, the paper up from its bottom', () => {
    expect(ViewDrag.toPaper({ x: 30, y: 50 }, 297)).toEqual({ x: 30, y: 247 });
    expect(ViewDrag.paperDelta({ x: 10, y: 10 }, { x: 22, y: 16 })).toEqual({ dx: 12, dy: -6 });
  });

  it('writes a place to the tenth of a millimetre', () => {
    expect(ViewDrag.written({ x: 86.04, y: 201.96 })).toEqual([86, 202]);
    expect(ViewDrag.written({ x: 93.26, y: -0.04 })).toEqual([93.3, 0]);
    expect(Object.is(ViewDrag.written({ x: 0, y: -0.04 })[1], -0)).toBe(false);
  });
});

describe('ViewDrag: the side of a view the pointer is on', () => {
  const box = { min: { x: 100, y: 100 }, max: { x: 220, y: 130 } };

  it('is the direction the pointer is furthest in beyond the view\'s box', () => {
    expect(ViewDrag.sideOf(box, { x: 300, y: 120 })).toBe('right');
    expect(ViewDrag.sideOf(box, { x: 20, y: 110 })).toBe('left');
    expect(ViewDrag.sideOf(box, { x: 160, y: 200 })).toBe('above');
    expect(ViewDrag.sideOf(box, { x: 160, y: 20 })).toBe('below');
  });

  it('is measured from the box\'s edges, so a wide view has an above and a below over its whole width', () => {
    // 50 right of the centre but inside the box's width, 40 above its top edge.
    expect(ViewDrag.sideOf(box, { x: 210, y: 170 })).toBe('above');
    // Past both edges: the further one decides.
    expect(ViewDrag.sideOf(box, { x: 260, y: 150 })).toBe('right');
    expect(ViewDrag.sideOf(box, { x: 230, y: 180 })).toBe('above');
  });
});

// --- ghosts ---------------------------------------------------------------

type SheetView = Sheet['views'][number];
/** A view of a box-shaped model reaching [0, 60] × [-20, 20] × [0, 30] (the bracket), in a named frame. */
const BRACKET: [number, number][] = [[0, 60], [-20, 20], [0, 30]];
function viewOf(name: string, at: { x: number; y: number }, scale = { paper: 1, model: 1 }): SheetView {
  const frame = ViewGhost.namedFrame(name)!;
  const reach = (direction: number[]) => ViewGhost.reach(BRACKET, direction as [number, number, number])!;
  const [x, y] = [reach(frame.x), reach(frame.y)];
  return {
    id: name,
    view: { name, origin: [0, 0, 0], ...frame },
    drawing: { unit: 'mm', entities: [], bounds: { min: { x: x[0], y: y[0] }, max: { x: x[1], y: y[1] } } },
    at, scale,
  } as unknown as SheetView;
}

describe('ViewGhost: the frames it knows', () => {
  it('are the engine\'s frames of the named views', () => {
    for (const name of ViewGhost.ORIENTATIONS) {
      const engine = Sheets.frame(name as Parameters<typeof Sheets.frame>[0]);
      const frame = ViewGhost.namedFrame(name)!;
      for (const axis of ['x', 'y', 'normal'] as const) {
        frame[axis].forEach((component, index) => expect(component).toBeCloseTo(engine[axis][index], 12));
      }
    }
    expect(ViewGhost.ORIENTATIONS).toEqual(['front', 'back', 'top', 'bottom', 'left', 'right', 'iso']);
    expect(ViewGhost.namedFrame('sideways')).toBeUndefined();
  });

  it('folds a parent\'s frame to the side shown: first angle shows the far side, third the near one', () => {
    const front = ViewGhost.namedFrame('front')!;
    // Third angle: the view on the right shows the model from its right, the one above from above.
    expect(ViewGhost.projectedFrame(front, 'right', 'third')).toEqual(ViewGhost.namedFrame('right'));
    expect(ViewGhost.projectedFrame(front, 'above', 'third')).toEqual(ViewGhost.namedFrame('top'));
    // First angle: the view on the right is the one from the left, the view below the one from above.
    expect(ViewGhost.projectedFrame(front, 'right', 'first')).toEqual(ViewGhost.namedFrame('left'));
    expect(ViewGhost.projectedFrame(front, 'below', 'first')).toEqual(ViewGhost.namedFrame('top'));
  });
});

describe('ViewGhost: what the sheet\'s views tell of the model', () => {
  it('reads the model\'s reach along the axes its views draw', () => {
    expect(ViewGhost.modelBox([viewOf('front', { x: 0, y: 0 })])).toEqual([[0, 60], null, [0, 30]]);
    expect(ViewGhost.modelBox([viewOf('front', { x: 0, y: 0 }), viewOf('left', { x: 0, y: 0 })])).toEqual(BRACKET);
    // A turned view (the isometric one) draws no axis straight.
    expect(ViewGhost.modelBox([viewOf('iso', { x: 0, y: 0 })])).toEqual([null, null, null]);
  });

  it('a view\'s box on the paper is its curves about its origin, at its scale', () => {
    expect(ViewGhost.boxOf(viewOf('front', { x: 100, y: 50 }, { paper: 2, model: 1 }))).toEqual({ min: { x: 100, y: 50 }, max: { x: 220, y: 110 } });
  });
});

describe('ViewGhost: a view to insert', () => {
  it('is the view\'s own box about the pointer when the model is known along both of its directions', () => {
    const ghost = ViewGhost.placedBox(BRACKET, ViewGhost.namedFrame('top'), 2, { x: 200, y: 100 });
    expect(ghost.exact).toBe(true);
    // 60 × 40 at 2:1, the middle of the box under the pointer.
    expect(ghost.box).toEqual({ min: { x: 140, y: 60 }, max: { x: 260, y: 140 } });
    // The model's origin is at X 0, Y 0: the left edge, the middle of the height.
    expect(ghost.at).toEqual({ x: 140, y: 100 });
  });

  it('is a likely box about the pointer, the origin at its middle, when nothing tells its size', () => {
    const ghost = ViewGhost.placed([], ViewGhost.namedFrame('front'), 1, { x: 200, y: 100 });
    expect(ghost.exact).toBe(false);
    expect(ghost.at).toEqual({ x: 200, y: 100 });
    expect(ghost.box).toEqual({ min: { x: 170, y: 80 }, max: { x: 230, y: 120 } });
  });

  it('bounds an isometric view by the model\'s box', () => {
    const ghost = ViewGhost.placedBox(BRACKET, ViewGhost.namedFrame('iso'), 1, { x: 0, y: 0 });
    expect(ghost.exact).toBe(true);
    // Across: (60 + 40) / √2; up: (60 + 40) / √6 + 30 · √(2/3).
    expect(ghost.box.max.x - ghost.box.min.x).toBeCloseTo(100 / Math.SQRT2, 9);
    expect(ghost.box.max.y - ghost.box.min.y).toBeCloseTo(100 / Math.sqrt(6) + 30 * Math.sqrt(2 / 3), 9);
  });
});

describe('ViewGhost: a view to project', () => {
  const front = viewOf('front', { x: 100, y: 150 });

  it('sits on the side the pointer is on, lined up with its parent and as far as the pointer is', () => {
    const below = ViewGhost.projected(front, [], 'first', { x: 135, y: 70 }, BRACKET)!;
    expect(below.side).toBe('below');
    expect(below.exact).toBe(true);
    // The top view at first angle: 60 wide, 40 high, its origin on the parent's X and in the middle of its height.
    expect(below.at).toEqual({ x: 100, y: 70 });
    expect(below.box).toEqual({ min: { x: 100, y: 50 }, max: { x: 160, y: 90 } });

    const right = ViewGhost.projected(front, [], 'first', { x: 260, y: 160 }, BRACKET)!;
    expect(right.side).toBe('right');
    // The view from the left: the model's Y reversed across, its origin level with the parent's.
    expect(right.at).toEqual({ x: 260, y: 150 });
    expect(right.box).toEqual({ min: { x: 240, y: 150 }, max: { x: 280, y: 180 } });
  });

  it('never lies on its parent: a pointer too near leaves a small gap', () => {
    const right = ViewGhost.projected(front, [], 'first', { x: 165, y: 160 }, BRACKET)!;
    expect(right.side).toBe('right');
    expect(right.box.min.x).toBe(162);
    const left = ViewGhost.projected(front, [], 'first', { x: 95, y: 160 }, BRACKET)!;
    expect(left.side).toBe('left');
    expect(left.box.max.x).toBe(98);
  });

  it('reads the model\'s depth off another view of it on the sheet', () => {
    const top = ViewGhost.projected(front, [], 'first', { x: 135, y: 70 })!;
    expect(top.exact).toBe(false);
    const withSide = ViewGhost.projected(front, [viewOf('left', { x: 260, y: 150 })], 'first', { x: 135, y: 70 })!;
    expect(withSide.exact).toBe(true);
    expect(withSide.box).toEqual({ min: { x: 100, y: 50 }, max: { x: 160, y: 90 } });
  });

  it('a view that draws nothing projects nothing', () => {
    const empty = { ...front, drawing: { unit: 'mm', entities: [] } } as unknown as SheetView;
    expect(ViewGhost.projected(empty, [], 'first', { x: 0, y: 0 })).toBeNull();
  });
});
