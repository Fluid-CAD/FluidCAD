import { describe, expect, it, vi } from 'vitest';
import { SectionLines } from '../../lib/drafting/section-line';
import type { DrawingRow, Sheet } from '../src/interactive/sheet-view/drawing-payload';
import { AnnotationRows } from '../src/interactive/sheet-view/annotation-rows';
import { DrawingRail } from '../src/interactive/sheet-view/drawing-rail';
import { AuxiliaryTool, BreakTool, CropTool, DetailTool, SectionDrag, SectionTool, ToolPoints, type ToolSheet, type ToolView } from '../src/interactive/sheet-view/section-drag';
import { ViewMapping } from '../../lib/drafting/view-mapping';
import { SheetPage } from '../src/interactive/sheet-view/sheet-page';
import { SheetPicking, type SheetHit } from '../src/interactive/sheet-view/sheet-picking';
import { SheetSections, type SheetSectionsDeps } from '../src/interactive/sheet-view/sheet-sections';
import { ViewDrag, ViewGhost } from '../src/interactive/sheet-view/view-drag';
import { ViewPropertiesPanel } from '../src/interactive/sheet-view/view-properties-panel';

// Section and detail views on the page, with no DOM: the rules of a cutting
// line, how the two kinds of view are listed and dragged, what a drag of a
// line or a circle writes, the two tools click by click, and what the panel
// shows of each kind. Paper millimetres, Y up; the block of the drawing
// fixtures, 100 × 30 seen from the front at (170, 210).

type Properties = NonNullable<DrawingRow['properties']>;
type Section = NonNullable<DrawingRow['section']>;
type Detail = NonNullable<DrawingRow['detail']>;

const OWN: Properties['own'] = { at: false, scale: false, hiddenLines: false, tangentEdges: false, centerlines: false, rotate: false, configuration: false, aligned: false };
const properties = (set: Partial<Properties> = {}): Properties => ({
  model: 'Block', orientation: 'front', side: null, parent: null, aligned: false, at: [170, 210], scale: [1, 1],
  hiddenLines: true, tangentEdges: 'solid', centerlines: true, rotate: 0, configuration: 'Default', configurations: ['Default'], own: OWN, ...set,
});
const base = (id: string, kind: DrawingRow['kind'], line: number): Pick<DrawingRow, 'id' | 'kind' | 'name' | 'parentId' | 'sheet' | 'status' | 'warnings' | 'sourceLocation'> => ({
  id, kind, name: id, parentId: 's', sheet: 0, status: 'ok', warnings: [], sourceLocation: { filePath: '/ws/block.drawing.js', line, column: 3 },
});

/** A section through one point, upright, seen from the right: on a first angle sheet it sits to the left of its parent. */
const section = (set: Partial<Section> = {}): Section => ({
  parent: 'front', label: 'A', ownLabel: false, flip: false, direction: 'vertical',
  through: [{ kind: 'reference', reference: "feature('Bore').internalFaces()" }],
  line: { model: [[20, -8], [20, 38]], paper: [[190, 202], [190, 248]] },
  sight: [-1, 0], hatch: { angle: 45, spacing: 3 }, ownHatch: false, ...set,
});
const detail = (set: Partial<Detail> = {}): Detail => ({
  parent: 'a', label: 'B', ownLabel: false, center: { kind: 'point', at: [0, 8] }, radius: 12,
  circle: { model: { center: [0, 8], radius: 12 }, paper: { center: [120, 218], radius: 12 }, boundary: { center: [330, 150], radius: 24 } }, ...set,
});

const front = (): DrawingRow => ({ ...base('front', 'view', 10), properties: properties({ own: { ...OWN, at: true } }) } as DrawingRow);
const sectionRow = (set: Partial<Section> = {}, props: Partial<Properties> = {}): DrawingRow => ({
  ...base('a', 'section-view', 13), properties: properties({ parent: 'front', aligned: true, at: [120, 210], hiddenLines: false, ...props }), section: section(set),
} as DrawingRow);
const detailRow = (set: Partial<Detail> = {}, props: Partial<Properties> = {}): DrawingRow => ({
  ...base('b', 'detail-view', 17), properties: properties({ parent: 'a', at: [330, 134], scale: [2, 1], own: { ...OWN, at: true }, ...props }), detail: detail(set),
} as DrawingRow);

describe('SectionLines: the rules of a cutting line', () => {
  it('a line through one point is seen from the right when upright and from above when level; two points are seen from their left', () => {
    expect(SectionLines.sight([{ x: 20, y: 0 }], null, false)).toEqual({ x: -1, y: 0 });
    expect(SectionLines.sight([{ x: 20, y: 0 }], 'vertical', false)).toEqual({ x: -1, y: 0 });
    expect(SectionLines.sight([{ x: 20, y: 0 }], 'horizontal', false)).toEqual({ x: 0, y: -1 });
    expect(SectionLines.sight([{ x: 20, y: 0 }], 'horizontal', true)).toEqual({ x: 0, y: 1 });
    // From left to right: seen looking up the paper.
    expect(SectionLines.sight([{ x: -40, y: 10 }, { x: 40, y: 10 }], null, false)).toEqual({ x: 0, y: 1 });
    expect(SectionLines.sight([{ x: 0, y: 0 }, { x: 30, y: 40 }], null, true)).toEqual({ x: 0.8, y: -0.6 });
    // A line with a jog is seen as the line from its first point to its last is.
    expect(SectionLines.sight([{ x: 0, y: 0 }, { x: 0, y: 5 }, { x: 4, y: 5 }, { x: 4, y: 10 }, { x: 0, y: 10 }], null, false)).toEqual({ x: -1, y: 0 });
    expect(SectionLines.sight([{ x: 1, y: 1 }, { x: 1, y: 1 }], null, false)).toBeNull();
    expect(SectionLines.sight([], 'vertical', false)).toBeNull();
  });

  it('the section sits where its arrows point on a first angle sheet, behind them on a third angle one — and is flipped to sit where the pointer is', () => {
    expect(SectionLines.towards({ x: -1, y: 0 }, 'first')).toEqual({ x: -1, y: 0 });
    expect(SectionLines.towards({ x: -1, y: 0 }, 'third')).toEqual({ x: 1, y: 0 });
    const through = [{ x: 190, y: 225 }];
    expect(SectionLines.flipToward(through, 'vertical', 'first', { x: 100, y: 200 })).toBe(false);
    expect(SectionLines.flipToward(through, 'vertical', 'first', { x: 300, y: 200 })).toBe(true);
    expect(SectionLines.flipToward(through, 'vertical', 'third', { x: 100, y: 200 })).toBe(true);
    expect(SectionLines.flipToward(through, 'horizontal', 'first', { x: 190, y: 100 })).toBe(false);
    expect(SectionLines.flipToward(through, 'horizontal', 'first', { x: 190, y: 280 })).toBe(true);
  });

  it('a place is brought onto the line of sight through the parent', () => {
    expect(SectionLines.aligned([100, 190], [170, 210], { x: -1, y: 0 })).toEqual([100, 210]);
    expect(SectionLines.aligned([100, 190], [170, 210], { x: 0, y: 1 })).toEqual([170, 190]);
    const [x, y] = SectionLines.aligned([150, 250], [170, 210], { x: -0.6, y: 0.8 });
    expect(x).toBeCloseTo(143.6, 9);
    expect(y).toBeCloseTo(245.2, 9);
  });

  it('a second point within a few degrees of level or upright is brought square', () => {
    expect(SectionLines.squared({ x: 0, y: 0 }, { x: 40, y: 2 })).toEqual({ x: 40, y: 0 });
    expect(SectionLines.squared({ x: 0, y: 0 }, { x: -40, y: -2 })).toEqual({ x: -40, y: 0 });
    expect(SectionLines.squared({ x: 0, y: 0 }, { x: 1, y: 30 })).toEqual({ x: 0, y: 30 });
    expect(SectionLines.squared({ x: 0, y: 0 }, { x: 20, y: 20 })).toEqual({ x: 20, y: 20 });
    expect(SectionLines.squared({ x: 0, y: 0 }, { x: 40, y: 2 }, 1)).toEqual({ x: 40, y: 2 });
  });

  it('a reference stands for one point of what it names', () => {
    expect(SectionLines.pointOf({ kind: 'point', at: { x: 3, y: 4 } })).toEqual({ x: 3, y: 4 });
    expect(SectionLines.pointOf({ kind: 'line', a: { x: 0, y: 0 }, b: { x: 10, y: 4 } })).toEqual({ x: 5, y: 2 });
    expect(SectionLines.pointOf({ kind: 'circle', center: { x: 20, y: 0 }, radius: 6 })).toEqual({ x: 20, y: 0 });
    expect(SectionLines.pointOf({ kind: 'silhouettes', lines: [[{ x: 14, y: 8 }, { x: 14, y: 30 }], [{ x: 26, y: 8 }, { x: 26, y: 30 }]], diameter: 12 })).toEqual({ x: 20, y: 19 });
  });

  it('the frame of a section is the parent\'s folded about the line: an upright cut of the front view seen from the right is the right view', () => {
    const frontFrame = ViewGhost.namedFrame('front')!;
    expect(SectionLines.frame(frontFrame, { x: -1, y: 0 })).toEqual(ViewGhost.namedFrame('right'));
    // Level, seen from above: the model's depth runs up the paper.
    expect(SectionLines.frame(frontFrame, { x: 0, y: -1 })).toEqual({ x: [1, 0, 0], y: [0, 1, 0], normal: [0, 0, 1] });
  });

  it('hands out the next letter no view has, without I, O and Q', () => {
    expect(SectionLines.nextLetter([])).toBe('A');
    expect(SectionLines.nextLetter(['A', 'B', 'F'])).toBe('C');
    expect(SectionLines.nextLetter(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'])).toBe('J');
    expect(SectionLines.nextLetter('ABCDEFGHJKLMNPRSTUVWXYZ'.split(''))).toBe('AA');
  });
});

describe('the rows: sections and details are views', () => {
  it('a section and a detail are views, not annotations; so is a row of an unknown kind that states a view\'s properties', () => {
    for (const row of [sectionRow(), detailRow()]) {
      expect(AnnotationRows.isView(row)).toBe(true);
      expect(AnnotationRows.is(row)).toBe(false);
    }
    expect(AnnotationRows.isView({ kind: 'section-view' })).toBe(true);
    const future = { ...base('x', 'auxiliary-view' as DrawingRow['kind'], 20), properties: properties({ parent: 'front' }) } as DrawingRow;
    expect(AnnotationRows.isView(future)).toBe(true);
    expect(AnnotationRows.is(future)).toBe(false);
    // A kind that states none is an annotation, as before.
    expect(AnnotationRows.is({ kind: 'weld-symbol' as DrawingRow['kind'] })).toBe(true);
    expect(AnnotationRows.isView({ kind: 'sheet' })).toBe(false);
  });

  it('names the view each is made of', () => {
    expect(AnnotationRows.parentOf(sectionRow())).toBe('front');
    expect(AnnotationRows.parentOf(detailRow())).toBe('a');
    expect(AnnotationRows.parentOf(front())).toBeNull();
  });

  it('the rail lists them among a render\'s rows, by their type when no drawing came', () => {
    const result = ['part', 'sheet', 'view', 'section-view', 'dimension', 'detail-view', 'extrude'].map((type, index) => ({ id: `r${index}`, type, name: type, parentId: null }));
    expect(DrawingRail.rowsOf(result as never, null).map(row => row.type)).toEqual(['sheet', 'view', 'section-view', 'dimension', 'detail-view']);
  });
});

describe('ViewDrag: a section and a detail dragged', () => {
  it('a lined up section slides along its line of sight, whichever way that runs; freed, anywhere', () => {
    const upright = sectionRow();
    expect(ViewDrag.directionOf(upright)).toEqual({ x: -1, y: 0 });
    expect(ViewDrag.axisOf(upright)).toBe('x');
    expect(ViewDrag.constrain(upright, { dx: 7, dy: -3 })).toEqual({ dx: 7, dy: 0 });
    const level = sectionRow({ sight: [0, -1], direction: 'horizontal' });
    expect(ViewDrag.axisOf(level)).toBe('y');
    const leaning = sectionRow({ sight: [-0.6, 0.8], direction: null });
    expect(ViewDrag.axisOf(leaning)).toBeNull();
    const held = ViewDrag.constrain(leaning, { dx: -10, dy: 0 });
    expect(held.dx).toBeCloseTo(-3.6, 9);
    expect(held.dy).toBeCloseTo(4.8, 9);
    const freed = sectionRow({}, { aligned: false });
    expect(ViewDrag.directionOf(freed)).toBeNull();
    expect(ViewDrag.constrain(freed, { dx: 7, dy: -3 })).toEqual({ dx: 7, dy: -3 });
    // A section that did not build says no direction: it is not held to a line it does not have.
    expect(ViewDrag.directionOf(sectionRow({ sight: null, line: null }))).toBeNull();
    expect(ViewDrag.directionOf(detailRow())).toBeNull();
  });

  it('along a leaning line the drop lands a whole millimetre along it', () => {
    const at = ViewDrag.snapAlong({ x: 140, y: 250 }, { dx: -3.6 * 1.3, dy: 4.8 * 1.3 }, { x: -0.6, y: 0.8 }, true);
    // 7.8 mm along: 8.
    expect(at.x).toBeCloseTo(140 - 0.6 * 8, 9);
    expect(at.y).toBeCloseTo(250 + 0.8 * 8, 9);
    expect(ViewDrag.snapAlong({ x: 140, y: 250 }, { dx: -6, dy: 8 }, { x: -0.6, y: 0.8 }, false)).toEqual({ x: 134, y: 258 });
  });

  it('a parent dragged takes its sections and its unplaced details along; a placed section follows across its line only, a placed detail stays', () => {
    const rows = [front(), sectionRow(), detailRow({ parent: 'a' }, { parent: 'a', own: OWN })];
    const moves = ViewDrag.deltas(rows, 'front', { dx: 5, dy: 9 });
    expect([...moves.keys()]).toEqual(['front', 'a', 'b']);
    expect(moves.get('b')).toEqual({ dx: 5, dy: 9 });
    const placed = [front(), sectionRow({}, { own: { ...OWN, at: true } }), detailRow()];
    const follows = ViewDrag.deltas(placed, 'front', { dx: 5, dy: 9 });
    // The section keeps its place along its line of sight (level), and goes up with its parent.
    expect(follows.get('a')).toEqual({ dx: 0, dy: 9 });
    expect(follows.has('b')).toBe(false);
    // The section dragged: its own detail, never placed, goes with it.
    expect([...ViewDrag.deltas(rows, 'a', { dx: -4, dy: 3 }).entries()]).toEqual([['a', { dx: -4, dy: 0 }], ['b', { dx: -4, dy: 0 }]]);
  });
});

/** The front view of the block, a top view under it, as the sheet has them. */
function sheetViews(): Sheet['views'] {
  const frame = (name: string) => ({ origin: [0, 0, 0], ...ViewGhost.namedFrame(name)! });
  const line = (ax: number, ay: number, bx: number, by: number, layer: string, sources: unknown[]) => ({ layer, curve: { kind: 'line', a: { x: ax, y: ay }, b: { x: bx, y: by } }, sources });
  const face = (index: number) => ({ body: 0, sub: { type: 'face', index } });
  const edge = (index: number) => ({ body: 0, sub: { type: 'edge', index } });
  return [
    {
      id: 'front', view: frame('front'), at: { x: 170, y: 210 }, scale: { paper: 1, model: 1 },
      drawing: {
        unit: 'mm', bounds: { min: { x: 0, y: 0 }, max: { x: 100, y: 30 } },
        entities: [
          line(0, 0, 100, 0, 'sharp', [edge(3), face(4)]),
          // The bore seen from the side: the two lines of its outline, behind the model.
          line(14, 8, 14, 30, 'hidden-outline', [face(13)]),
          line(26, 8, 26, 30, 'hidden-outline', [face(13)]),
          // The counterbore's floor: an edge, which has no axis.
          line(9, 8, 31, 8, 'hidden-sharp', [edge(33), edge(34)]),
          // An outline with no partner beside it.
          line(90, 0, 90, 12, 'outline', [face(2)]),
        ],
      },
    },
    {
      id: 'top', view: { origin: [0, 0, 0], ...ViewGhost.projectedFrame(ViewGhost.namedFrame('front')!, 'below', 'first') }, at: { x: 170, y: 110 }, scale: { paper: 1, model: 1 },
      drawing: { unit: 'mm', bounds: { min: { x: 0, y: -30 }, max: { x: 100, y: 30 } }, entities: [{ layer: 'sharp', curve: { kind: 'circle', center: { x: 20, y: 0 }, radius: 6 }, sources: [edge(40)] }] },
    },
  ] as unknown as Sheet['views'];
}

const hitOf = (view: number, entity: number, snap?: SheetHit['snap']): SheetHit => {
  const found = sheetViews()[view];
  const drawn = found.drawing.entities[entity];
  return { viewId: found.id, view, entity, layer: drawn.layer, sources: drawn.sources!, curve: drawn.curve, ...(snap ? { snap } : {}) };
};

describe('SheetPicking: a cylinder pointed at by its outline', () => {
  it('stands for the middle of its axis; an edge and an outline alone stand for nothing', () => {
    const [view] = sheetViews();
    expect(SheetPicking.axisPoint(view, 1)).toEqual({ x: 20, y: 19 });
    expect(SheetPicking.axisPoint(view, 2)).toEqual({ x: 20, y: 19 });
    expect(SheetPicking.axisPoint(view, 0)).toBeNull();
    expect(SheetPicking.axisPoint(view, 3)).toBeNull();
    expect(SheetPicking.axisPoint(view, 4)).toBeNull();
    expect(SheetPicking.axisPoint(view, 99)).toBeNull();
  });
});

describe('ViewGhost: the box of a section to be', () => {
  it('is as long as the parent along the cutting line, as deep as the other views show the model, lined up with the parent and clear of it', () => {
    const [frontView, topView] = sheetViews();
    const sight = { x: -1, y: 0 };
    const ghost = ViewGhost.section(frontView, [topView], SectionLines.frame(frontView.view, sight), SectionLines.towards(sight, 'first'), { x: 90.3, y: 180 })!;
    // The model is 60 deep (the top view shows it): the box is 60 wide, 30 tall, level with the parent.
    expect(ghost.exact).toBe(true);
    expect(ghost.box.max.x - ghost.box.min.x).toBeCloseTo(60, 9);
    expect([ghost.box.min.y, ghost.box.max.y]).toEqual([210, 240]);
    // Its origin on the line through the parent's, a whole millimetre along it.
    expect(ghost.at).toEqual({ x: 90, y: 210 });
    // With the pointer over the parent it stays clear of it by the gap.
    const near = ViewGhost.section(frontView, [topView], SectionLines.frame(frontView.view, sight), SectionLines.towards(sight, 'first'), { x: 200, y: 215 })!;
    expect(near.box.max.x).toBeLessThanOrEqual(168);
    // No view tells the depth: a likely box, said so.
    expect(ViewGhost.section(frontView, [], SectionLines.frame(frontView.view, sight), { x: -1, y: 0 }, { x: 90, y: 180 })!.exact).toBe(false);
  });
});

function toolSheet(projection: 'first' | 'third' = 'first'): ToolSheet {
  const views = sheetViews();
  const toolView = (id: string): ToolView | null => {
    const view = views.find(candidate => candidate.id === id);
    const box = view ? ViewGhost.boxOf(view) : null;
    return view && box ? { id, at: { ...view.at }, factor: 1, box, frame: view.view, scale: [1, 1], extents: view.drawing.bounds! } : null;
  };
  return {
    projection,
    viewAt: cursor => views.find((view) => {
      const box = ViewGhost.boxOf(view)!;
      return cursor.x >= box.min.x - 3 && cursor.x <= box.max.x + 3 && cursor.y >= box.min.y - 3 && cursor.y <= box.max.y + 3;
    })?.id ?? null,
    toolView,
    axisOf: hit => SheetPicking.axisPoint(views.find(view => view.id === hit.viewId)!, hit.entity),
    sectionGhost: (parentId, sight, towards, cursor) => {
      const parent = views.find(view => view.id === parentId)!;
      return ViewGhost.section(parent, views.filter(view => view.id !== parentId), SectionLines.frame(parent.view, sight), towards, cursor);
    },
  };
}

describe('ToolPoints: what a click on a view is', () => {
  const view = toolSheet().toolView('front')!;

  it('a point of a curve and a circle are picks, with the numbers to fall back on', () => {
    const snapped = ToolPoints.of(view, hitOf(0, 3, { kind: 'center', point: [20, 8], at: { x: 190, y: 218 } }), { x: 191, y: 219 }, true);
    expect(snapped).toMatchObject({ snapped: true, model: { x: 20, y: 8 }, paper: { x: 190, y: 218 }, given: { pick: { entity: 3, snap: 'center', point: [20, 8] }, at: [20, 8] } });
    const top = toolSheet().toolView('top')!;
    const round = ToolPoints.of(top, hitOf(1, 0), { x: 196, y: 110 }, true);
    expect(round).toMatchObject({ snapped: true, model: { x: 20, y: 0 }, paper: { x: 190, y: 110 }, given: { pick: { entity: 0 }, at: [20, 0] } });
    expect((round.given as { pick: { snap?: string } }).pick.snap).toBeUndefined();
  });

  it('a cylinder\'s outline is a pick of the cylinder, at the middle of its axis', () => {
    const hit = hitOf(0, 1);
    expect(ToolPoints.of(view, hit, { x: 184, y: 222 }, true, toolSheet().axisOf(hit))).toMatchObject({ snapped: true, model: { x: 20, y: 19 }, paper: { x: 190, y: 229 } });
  });

  it('anywhere else is where the pointer is: two numbers, on a whole millimetre of the paper unless the snap is off', () => {
    expect(ToolPoints.of(view, null, { x: 230.4, y: 215.7 }, true)).toEqual({ model: { x: 60, y: 6 }, paper: { x: 230, y: 216 }, given: [60, 6], snapped: false });
    expect(ToolPoints.of(view, null, { x: 230.4, y: 215.7 }, false).given).toEqual([60.4, 5.7]);
    // A line pointed at along its length is no point of the model; a curve of another view is not this view's.
    expect(ToolPoints.of(view, hitOf(0, 0), { x: 230.4, y: 210.2 }, true).snapped).toBe(false);
    expect(ToolPoints.of(view, hitOf(1, 0), { x: 230.4, y: 215.7 }, true).snapped).toBe(false);
  });
});

describe('SectionTool: click by click', () => {
  it('one click on a view and one beside it: a line through the point, upright, seen from where the section is put', () => {
    const tool = new SectionTool(toolSheet());
    expect(tool.step).toBe('first');
    expect(tool.hint()).toContain('Section view: click where the cut goes through a view');
    // Over the bare paper nothing is taken.
    expect(tool.click({ x: 20, y: 20 }, null, true)).toBeNull();
    expect(tool.step).toBe('first');
    // Over a view, before the click: the line the click would make.
    expect(tool.preview({ x: 230, y: 216 }, null, true)).toEqual([{ kind: 'line', a: [230, 202], b: [230, 248] }]);
    expect(tool.click({ x: 230, y: 216 }, null, true)).toBeNull();
    expect(tool.step).toBe('line');
    expect(tool.parentId).toBe('front');
    expect(tool.hint()).toContain('Click beside the view to place the section');
    // Left of the parent on a first angle sheet: seen from the right, which is the statement's own way.
    const made = tool.click({ x: 90, y: 200 }, null, true)!;
    expect(made).toEqual({ parentId: 'front', through: [[60, 6]], direction: 'vertical', flip: false, at: [90, 210] });
    // Right of it: flipped.
    expect(tool.click({ x: 330, y: 200 }, null, true)).toMatchObject({ flip: true, at: [330, 210] });
  });

  it('Tab turns the line level: the section goes above or below', () => {
    const tool = new SectionTool(toolSheet());
    tool.toggleDirection();
    expect(tool.lineDirection).toBe('horizontal');
    expect(tool.hint()).toContain('Tab: upright cut');
    tool.click({ x: 230, y: 216 }, null, true);
    const shapes = tool.preview({ x: 200, y: 150 }, null, true);
    // The line across the view through the point, two arrows, and the four sides of the section's box.
    expect(shapes[0]).toEqual({ kind: 'line', a: [278, 216], b: [162, 216] });
    expect(shapes.filter(shape => shape.kind === 'fill')).toHaveLength(2);
    expect(shapes).toHaveLength(1 + 4 + 4);
    expect(tool.click({ x: 200, y: 150 }, null, true)).toMatchObject({ direction: 'horizontal', flip: false, at: [170, 150] });
    expect(tool.click({ x: 200, y: 280 }, null, true)).toMatchObject({ direction: 'horizontal', flip: true });
  });

  it('on a third angle sheet the section beside the same side is seen the other way', () => {
    const tool = new SectionTool(toolSheet('third'));
    tool.click({ x: 230, y: 216 }, null, true);
    expect(tool.click({ x: 90, y: 200 }, null, true)).toMatchObject({ flip: true });
  });

  it('a second click in the view makes the line between the two, squared, and no direction is sent', () => {
    const tool = new SectionTool(toolSheet());
    tool.click({ x: 180, y: 214 }, null, true);
    // While the pointer is in the view: the line to it, level within a few degrees.
    expect(tool.preview({ x: 260, y: 216 }, null, true)).toEqual([{ kind: 'line', a: [180, 214], b: [260, 214] }]);
    expect(tool.click({ x: 260, y: 216 }, null, true)).toBeNull();
    expect(tool.step).toBe('place');
    expect(tool.points.map(point => point.given)).toEqual([[10, 4], [90, 4]]);
    const made = tool.click({ x: 200, y: 280 }, null, true)!;
    // From left to right the line is seen looking up: the section above it is not flipped.
    expect(made).toMatchObject({ parentId: 'front', through: [[10, 4], [90, 4]], flip: false });
    expect(made.direction).toBeUndefined();
    expect(tool.click({ x: 200, y: 150 }, null, true)).toMatchObject({ flip: true });
  });

  it('a snapped point is sent as a pick, and the same point twice is no second point', () => {
    const tool = new SectionTool(toolSheet());
    const bore = hitOf(0, 1);
    tool.click({ x: 184, y: 222 }, bore, true);
    expect(tool.points[0]).toMatchObject({ snapped: true, model: { x: 20, y: 19 } });
    tool.click({ x: 184, y: 224 }, bore, true);
    expect(tool.step).toBe('line');
    expect(tool.click({ x: 90, y: 200 }, null, true)).toMatchObject({ through: [{ pick: { entity: 1 }, at: [20, 19] }], direction: 'vertical' });
  });

  it('Escape steps back a click at a time, then puts the tool down; a render starts it over', () => {
    const tool = new SectionTool(toolSheet());
    tool.click({ x: 180, y: 214 }, null, true);
    tool.click({ x: 260, y: 214 }, null, true);
    expect(tool.back()).toBe(true);
    expect(tool.step).toBe('line');
    expect(tool.back()).toBe(true);
    expect(tool.step).toBe('first');
    expect(tool.back()).toBe(false);
    tool.click({ x: 180, y: 214 }, null, true);
    tool.restart();
    expect(tool.step).toBe('first');
    expect(tool.points).toEqual([]);
  });
});

describe('DetailTool: click by click', () => {
  it('a centre, a size, a place', () => {
    const tool = new DetailTool(toolSheet());
    expect(tool.hint()).toContain('drag from the centre of the detail out to its size on a view, or click the two');
    expect(tool.click({ x: 20, y: 20 }, null, true)).toBeNull();
    expect(tool.step).toBe('center');
    const floor = hitOf(0, 3, { kind: 'center', point: [20, 8], at: { x: 190, y: 218 } });
    expect(tool.click({ x: 190.4, y: 218.2 }, floor, true)).toBeNull();
    expect(tool.step).toBe('radius');
    // The circle grows with the pointer, whole millimetres.
    expect(tool.preview({ x: 201.7, y: 218 }, true)[0]).toEqual({ kind: 'arc', arc: { center: [190, 218], radius: 12, a0: 0, sweep: 2 * Math.PI } });
    // A click without a move is no circle.
    expect(tool.click({ x: 190.2, y: 218 }, null, true)).toBeNull();
    expect(tool.step).toBe('radius');
    expect(tool.click({ x: 201.7, y: 218 }, null, true)).toBeNull();
    expect(tool.step).toBe('place');
    // The detail's own circle under the pointer, twice the parent's.
    expect(tool.preview({ x: 330.2, y: 150.4 }, true)).toEqual([
      { kind: 'arc', arc: { center: [190, 218], radius: 12, a0: 0, sweep: 2 * Math.PI } },
      { kind: 'arc', arc: { center: [330, 150], radius: 24, a0: 0, sweep: 2 * Math.PI } },
    ]);
    expect(tool.click({ x: 330.2, y: 150.4 }, null, true)).toEqual({
      parentId: 'front', center: { pick: { sources: floor.sources, entity: 3, snap: 'center', point: [20, 8] }, at: [20, 8] }, radius: 12, at: [330, 150],
    });
    expect(tool.back()).toBe(true);
    expect(tool.step).toBe('radius');
    expect(tool.back()).toBe(true);
    expect(tool.back()).toBe(false);
  });
});

describe('SectionDrag: a cutting line dragged on its parent', () => {
  it('a line through one point slides across itself only; a reference becomes numbers at the middle of the line', () => {
    const drag = SectionDrag.moveLine(section(), { dx: 10, dy: 7 }, 1)!;
    expect(drag.through).toEqual([[30, 15]]);
    expect(drag.paper).toEqual([{ x: 200, y: 202 }, { x: 200, y: 248 }]);
    // A point given as numbers keeps the place along the line the statement gave it.
    const literal = section({ through: [{ kind: 'point', at: [20, 0] }] });
    expect(SectionDrag.moveLine(literal, { dx: -4, dy: 30 }, 1)!.through).toEqual([[16, 0]]);
    // At 1:2 a millimetre of paper is two of the model.
    expect(SectionDrag.moveLine(literal, { dx: 5, dy: 0 }, 0.5)!.through).toEqual([[30, 0]]);
    const level = section({ direction: 'horizontal', sight: [0, -1], through: [{ kind: 'point', at: [0, 6] }], line: { model: [[-8, 6], [108, 6]], paper: [[162, 216], [278, 216]] } });
    expect(SectionDrag.moveLine(level, { dx: 40, dy: -3 }, 1)!.through).toEqual([[0, 3]]);
  });

  it('a line given by its ends moves whole, every point as numbers; one end moves alone, the others left as written', () => {
    const two = section({
      direction: null, sight: [0, 1],
      through: [{ kind: 'reference', reference: "feature('Bore').internalFaces()" }, { kind: 'point', at: [60, 6] }],
      line: { model: [[20, 6], [60, 6]], paper: [[190, 216], [230, 216]] },
    });
    expect(SectionDrag.hasEnds(two)).toBe(true);
    expect(SectionDrag.hasEnds(section())).toBe(false);
    expect(SectionDrag.moveLine(two, { dx: 3, dy: -2 }, 1)).toEqual({ through: [[23, 4], [63, 4]], paper: [{ x: 193, y: 214 }, { x: 233, y: 214 }] });
    // The free end taken nearly level with the anchored one: squared to it.
    expect(SectionDrag.moveEnd(two, 1, { x: 250, y: 217 }, { x: 170, y: 210 }, 1, true)).toEqual({ through: [null, [80, 6]], paper: [{ x: 190, y: 216 }, { x: 250, y: 216 }] });
    expect(SectionDrag.moveEnd(two, 1, { x: 250, y: 217 }, { x: 170, y: 210 }, 1, false)!.through).toEqual([null, [80, 7]]);
    // The anchored end dragged: numbers from now on.
    expect(SectionDrag.moveEnd(two, 0, { x: 180, y: 240 }, { x: 170, y: 210 }, 1, true)!.through).toEqual([[10, 30], null]);
    expect(SectionDrag.moveEnd(section(), 0, { x: 180, y: 240 }, { x: 170, y: 210 }, 1, true)).toBeNull();
  });

  it('a line of a shape it does not know, and one that did not build, are not dragged', () => {
    // An offset cut to come: more points drawn than the statement gives.
    const jogged = section({ through: [{ kind: 'point', at: [0, 0] }, { kind: 'point', at: [9, 9] }], line: { model: [[0, 0], [0, 5], [9, 5], [9, 9]], paper: [[170, 210], [170, 215], [179, 215], [179, 219]] } });
    expect(SectionDrag.movable(jogged)).toBe(false);
    expect(SectionDrag.moveLine(jogged, { dx: 1, dy: 1 }, 1)).toBeNull();
    expect(SectionDrag.moveLine(section({ line: null, sight: null }), { dx: 1, dy: 1 }, 1)).toBeNull();
    // One whose every drawn point is one the statement gives moves whole, however many.
    const three = section({
      through: [{ kind: 'point', at: [0, 0] }, { kind: 'point', at: [0, 5] }, { kind: 'point', at: [9, 5] }],
      line: { model: [[0, 0], [0, 5], [9, 5]], paper: [[170, 210], [170, 215], [179, 215]] },
    });
    expect(SectionDrag.moveLine(three, { dx: 1, dy: 0 }, 1)!.through).toEqual([[1, 0], [1, 5], [10, 5]]);
    expect(SectionDrag.lineShapes(SectionDrag.moveLine(three, { dx: 1, dy: 0 }, 1)!.paper)).toHaveLength(2);
  });
});

describe('SectionDrag: a detail\'s circle dragged on its parent', () => {
  it('its centre moves with the pointer and is written as numbers; its rim sets the radius', () => {
    expect(SectionDrag.moveCircle(detail(), { dx: 6, dy: -4 }, 1)).toEqual({ center: [6, 4], paper: { center: { x: 126, y: 214 }, radius: 12 } });
    expect(SectionDrag.moveCircle(detail(), { dx: 6, dy: -4 }, 2)!.center).toEqual([3, 6]);
    expect(SectionDrag.resizeCircle(detail(), { x: 120, y: 234.3 }, 1, true)).toEqual({ radius: 16, paper: { center: { x: 120, y: 218 }, radius: 16 } });
    expect(SectionDrag.resizeCircle(detail(), { x: 120, y: 234.3 }, 2, false)!.radius).toBeCloseTo(8.15, 9);
    // Never smaller than a circle can be.
    expect(SectionDrag.resizeCircle(detail(), { x: 120, y: 218 }, 1, true)!.radius).toBe(1);
    expect(SectionDrag.moveCircle(detail({ circle: null }), { dx: 1, dy: 1 }, 1)).toBeNull();
  });
});

describe('SheetPage: what a cutting line and a circle are taken by', () => {
  it('a line through one point is taken whole, with one mark that says whether it is anchored; a circle by its centre and its rim', () => {
    const handles = SheetPage.handlesOf([front(), sectionRow(), detailRow(), { ...sectionRow(), id: 'other', sheet: 1 } as DrawingRow], 0);
    expect(handles).toEqual([
      { kind: 'cut', id: 'a', owner: 'front', points: [[190, 202], [190, 248]], ends: false, anchored: [true] },
      { kind: 'circle', id: 'b', owner: 'a', center: [120, 218], radius: 12, anchored: false },
    ]);
    const markup = SheetPage.handles(handles, 297);
    expect(markup).toContain('<polyline class="sheet-cut-hit" data-region="cut-line" points="190,95 190,49" data-id="a" data-owner="front"');
    expect(markup).toContain('<circle class="sheet-handle" data-region="cut-line" data-handle="middle" data-anchored="" cx="190" cy="72"');
    expect(markup).toContain('<circle class="sheet-circle-hit" data-region="detail-circle" cx="120" cy="79" r="12" data-id="b" data-owner="a"');
    expect(markup).toContain('data-region="detail-circle" data-handle="center" cx="120" cy="79"');
    expect(markup).toContain('data-region="detail-radius" data-handle="radius" cx="128.485" cy="87.485"');
    expect(markup.match(/data-anchored/g)).toHaveLength(1);
  });

  it('a line given by its ends has a mark on each, and a view that did not build has none', () => {
    const two = sectionRow({
      direction: null,
      through: [{ kind: 'reference', reference: 'edges()' }, { kind: 'point', at: [60, 6] }],
      line: { model: [[20, 6], [60, 6]], paper: [[190, 216], [230, 216]] },
    });
    const markup = SheetPage.handles(SheetPage.handlesOf([two], 0), 297);
    expect(markup).toContain('data-region="cut-end:0" data-handle="end" data-anchored="" cx="190" cy="81"');
    expect(markup).toContain('data-region="cut-end:1" data-handle="end" cx="230" cy="81"');
    expect(SheetPage.handlesOf([sectionRow({ line: null }), detailRow({ circle: null })], 0)).toEqual([]);
    // On the page: over the annotations, in a group of their own.
    const content = SheetPage.content({ name: 'S', size: { width: 420, height: 297 }, views: [] } as unknown as Sheet, { svg: '<svg></svg>' }, [], [], SheetPage.handlesOf([two], 0));
    expect(content.markup.indexOf('data-ref="sheet-handles"')).toBeGreaterThan(content.markup.indexOf('data-ref="sheet-annotations"'));
    expect(content.markup).toContain('sheet-cut-hit');
  });
});

describe('ViewPropertiesPanel: which fields a view has', () => {
  const shown = (row: DrawingRow) => {
    const { title, icon, through, ...fields } = ViewPropertiesPanel.fieldsOf(row);
    return { title, icon, through: through?.text ?? null, fields: Object.entries(fields).filter(([, on]) => on).map(([name]) => name).sort() };
  };

  it('a view() and a projected view, as before', () => {
    expect(shown(front())).toEqual({ title: 'View', icon: 'view', through: null, fields: ['orientation', 'rotate'] });
    const configured = { ...front(), properties: properties({ configurations: ['Default', 'Long'] }) } as DrawingRow;
    expect(shown(configured).fields).toEqual(['configuration', 'orientation', 'rotate']);
    const projected = { ...base('top', 'projected-view', 11), properties: properties({ parent: 'front', side: 'below', aligned: true }) } as DrawingRow;
    expect(shown(projected)).toEqual({ title: 'Projected view', icon: 'projected-view', through: null, fields: ['aligned', 'side'] });
  });

  it('a section: its letter, its line, a direction while the line goes through one point, a flip, a hatch and an alignment', () => {
    expect(shown(sectionRow())).toEqual({
      title: 'Section view', icon: 'section-view', through: 'Bore (follows the model)', fields: ['aligned', 'direction', 'flip', 'hatch', 'kinds', 'label'],
    });
    const two = sectionRow({ direction: null, through: [{ kind: 'point', at: [-40, 10] }, { kind: 'point', at: [40, 10.25] }] });
    expect(shown(two)).toMatchObject({ through: '-40, 10 → 40, 10.3', fields: ['aligned', 'flip', 'hatch', 'kinds', 'label', 'points'] });
    expect(ViewPropertiesPanel.fieldsOf(sectionRow()).through!.hint).toContain('follows it when the part changes');
    expect(ViewPropertiesPanel.fieldsOf(two).through!.hint).toContain('Placed by hand');
  });

  it('a detail: its letter and its circle; nothing of a section\'s or of a view()\'s', () => {
    expect(shown(detailRow())).toEqual({ title: 'Detail view', icon: 'detail-view', through: '0, 8', fields: ['label', 'radius'] });
    expect(shown(detailRow({ center: { kind: 'reference', reference: "edges(edge().circle())" } })).through).toBe('edges(edge().circle()) (follows the model)');
  });

  it('a view of a kind it does not know has what every view has', () => {
    const future = { ...base('x', 'broken-out-view' as DrawingRow['kind'], 20), properties: properties({ parent: 'front' }) } as DrawingRow;
    expect(shown(future)).toEqual({ title: 'View', icon: 'view', through: null, fields: [] });
  });

  it('a change of the hatch writes the whole pattern, and nothing for what is no pattern or no change', () => {
    const hatch = { angle: 45, spacing: 3 };
    expect(ViewPropertiesPanel.hatchChange(hatch, '30', '3')).toEqual({ hatch: { angle: 30, spacing: 3 } });
    expect(ViewPropertiesPanel.hatchChange(hatch, '45', '1.5')).toEqual({ hatch: { angle: 45, spacing: 1.5 } });
    expect(ViewPropertiesPanel.hatchChange(hatch, '45', '3')).toBeNull();
    expect(ViewPropertiesPanel.hatchChange(hatch, '45', '0')).toBeNull();
    expect(ViewPropertiesPanel.hatchChange(hatch, '', '3')).toBeNull();
    expect(ViewPropertiesPanel.hatchChange(hatch, 'steep', '3')).toBeNull();
    expect(ViewPropertiesPanel.hatchChange(null, '45', '3')).toEqual({ hatch });
  });

  it('says how each kind has a value it does not set', () => {
    expect(ViewPropertiesPanel.inheritance(sectionRow(), 'hiddenLines', 'Front')).toMatchObject({ mark: 'off for a section', back: 'Default' });
    expect(ViewPropertiesPanel.inheritance(sectionRow(), 'scale', 'Front')).toMatchObject({ mark: 'from Front', back: 'Use parent\'s' });
    expect(ViewPropertiesPanel.inheritance(detailRow(), 'scale', 'Section view 1')).toMatchObject({ mark: 'twice Section view 1' });
    expect(ViewPropertiesPanel.inheritance(detailRow(), 'hiddenLines', 'Section view 1')).toMatchObject({ mark: 'from Section view 1' });
  });
});

describe('SheetSections: the tools and the drops, between the pane and the server', () => {
  function mount(answer: Record<string, unknown> = { success: true, line: 14 }) {
    const rows = [front(), sectionRow(), detailRow()];
    const sheet = toolSheet();
    const pane = {
      ...sheet,
      armPick: vi.fn(), setPickHint: vi.fn(), setPreview: vi.fn(), setPicked: vi.fn(), disarm: vi.fn(), focus: vi.fn(), resetPreview: vi.fn(),
    };
    const api = {
      insertDrawingSectionView: vi.fn(async () => answer),
      insertDrawingDetailView: vi.fn(async () => answer),
      insertDrawingAuxiliaryView: vi.fn(async () => answer),
      setDrawingViewProperties: vi.fn(async () => answer),
    };
    const drawing = {
      active: true, renders: 3, sheetRow: { ...base('s', 'sheet', 9) } as DrawingRow,
      row: (id: string) => rows.find(row => row.id === id) ?? null,
      keepSelection: vi.fn(),
    };
    const deps = { api, drawing, pane: () => pane, toast: vi.fn(), setToolPressed: vi.fn(), hidePanels: vi.fn(), showPanels: vi.fn() };
    return { sections: new SheetSections(deps as unknown as SheetSectionsDeps), pane, api, drawing, deps };
  }

  it('the section tool: armed with its hint, two clicks are one request, and the new view is the picked row', async () => {
    const { sections, pane, api, drawing, deps } = mount();
    sections.toggle('section-view');
    expect(sections.armed).toBe('section-view');
    expect(pane.armPick).toHaveBeenCalledWith({ hint: expect.stringContaining('Section view: click where the cut goes'), snaps: true });
    expect(deps.setToolPressed).toHaveBeenLastCalledWith('section-view', true);
    expect(deps.hidePanels).toHaveBeenCalledTimes(1);
    await sections.pickClick(null, { x: 230, y: 216 }, { snap: true });
    expect(api.insertDrawingSectionView).not.toHaveBeenCalled();
    expect(pane.setPickHint).toHaveBeenLastCalledWith(expect.stringContaining('Click beside the view'));
    // The ghost follows the pointer: the line, two arrows, a box, and a ring on the point taken.
    sections.pickMove(null, { x: 90, y: 200 }, { snap: true });
    expect(pane.setPreview.mock.lastCall![0]).toHaveLength(1 + 4 + 4 + 1);
    await sections.pickClick(null, { x: 90, y: 200 }, { snap: true });
    expect(api.insertDrawingSectionView).toHaveBeenCalledWith({ parent: { filePath: '/ws/block.drawing.js', line: 10 }, through: [[60, 6]], direction: 'vertical', at: [90, 210] });
    expect(drawing.keepSelection).toHaveBeenCalledWith(14, 3);
    // One view a tool: it is put down.
    expect(sections.armed).toBeNull();
    expect(pane.disarm).toHaveBeenCalled();
    expect(deps.setToolPressed).toHaveBeenLastCalledWith('section-view', false);
    expect(deps.showPanels).toHaveBeenCalledTimes(1);
  });

  it('Tab turns the cut, Escape steps back and then puts the tool down; its button again puts it down', async () => {
    const { sections, pane } = mount();
    sections.toggle('section-view');
    sections.next();
    expect(pane.setPickHint).toHaveBeenLastCalledWith(expect.stringContaining('Tab: upright cut'));
    await sections.pickClick(null, { x: 230, y: 216 }, { snap: true });
    sections.escape();
    expect(sections.armed).toBe('section-view');
    expect(pane.setPickHint).toHaveBeenLastCalledWith(expect.stringContaining('Section view: click where'));
    sections.escape();
    expect(sections.armed).toBeNull();
    sections.toggle('detail-view');
    sections.toggle('detail-view');
    expect(sections.armed).toBeNull();
  });

  it('the detail tool: three clicks are one request; a refusal is told and the tool stays', async () => {
    const { sections, api, deps } = mount({ success: false, reason: 'the circle holds nothing of the parent view' });
    sections.toggle('detail-view');
    await sections.pickClick(null, { x: 190, y: 218 }, { snap: true });
    await sections.pickClick(null, { x: 202, y: 218 }, { snap: true });
    await sections.pickClick(null, { x: 330, y: 150 }, { snap: true });
    expect(api.insertDrawingDetailView).toHaveBeenCalledWith({ parent: { filePath: '/ws/block.drawing.js', line: 10 }, center: [20, 8], radius: 12, at: [330, 150] });
    expect(deps.toast).toHaveBeenCalledWith('Can\'t add the detail: the circle holds nothing of the parent view');
    expect(sections.armed).toBe('detail-view');
  });

  it('a render starts an armed tool over; a drawing that left the screen puts it down', async () => {
    const { sections, drawing } = mount();
    sections.toggle('section-view');
    await sections.pickClick(null, { x: 230, y: 216 }, { snap: true });
    drawing.renders = 4;
    sections.changed();
    // The first click again: nothing is placed by it.
    await sections.pickClick(null, { x: 90, y: 200 }, { snap: true });
    expect(sections.armed).toBe('section-view');
    drawing.active = false;
    sections.changed();
    expect(sections.armed).toBeNull();
  });

  it('a dropped cutting line and a dropped circle are each one edit of the view\'s statement', async () => {
    const { sections, api, drawing } = mount();
    await sections.moveCut('a', [[30, 15]]);
    expect(api.setDrawingViewProperties).toHaveBeenLastCalledWith({ filePath: '/ws/block.drawing.js', line: 13 }, { through: [[30, 15]] });
    expect(drawing.keepSelection).toHaveBeenLastCalledWith(14, 3);
    await sections.moveCircle('b', { radius: 16 });
    expect(api.setDrawingViewProperties).toHaveBeenLastCalledWith({ filePath: '/ws/block.drawing.js', line: 17 }, { radius: 16 });
    await sections.moveCircle('b', { center: [6, 4] });
    expect(api.setDrawingViewProperties).toHaveBeenLastCalledWith({ filePath: '/ws/block.drawing.js', line: 17 }, { center: [6, 4] });
  });

  it('a refused drop is put back and told; what the edit did beside is told too', async () => {
    const refused = mount({ success: false, reason: 'the code changed' });
    await refused.sections.moveCut('a', [[30, 15]]);
    expect(refused.pane.resetPreview).toHaveBeenCalled();
    expect(refused.deps.toast).toHaveBeenCalledWith('Can\'t move the cutting line: the code changed');
    await refused.sections.moveCut('gone', [[30, 15]]);
    expect(refused.api.setDrawingViewProperties).toHaveBeenCalledTimes(1);

    const told = mount({ success: true, line: 14, named: [{ filePath: '/ws/block.part.js', line: 4, name: 'Cut 2' }], literal: [{ index: 0, reason: 'No reference names what was picked.' }] });
    told.sections.toggle('section-view');
    await told.sections.pickClick(null, { x: 230, y: 216 }, { snap: true });
    await told.sections.pickClick(null, { x: 90, y: 200 }, { snap: true });
    expect(told.deps.toast.mock.lastCall![0]).toContain('Named the feature “Cut 2”');
    expect(told.deps.toast.mock.lastCall![0]).toContain('written as numbers and will not follow the model');
  });
});

// --- the other kinds: offset, half and unfolded sections, auxiliary views, crops, breaks, rectangular details ---

describe('SectionLines: a stepped line, and the side an auxiliary view is seen from', () => {
  it('passes through each point and steps halfway between one and the next, upright or level', () => {
    // Level: the line runs from right to left, so the points come out in that order.
    expect(SectionLines.stepped([{ x: 20, y: 0 }, { x: 80, y: 18 }], 'horizontal', { low: -108, high: 8 }))
      .toEqual([{ x: 108, y: 18 }, { x: 50, y: 18 }, { x: 50, y: 0 }, { x: -8, y: 0 }]);
    // Upright, three points, the last two in line: one step.
    expect(SectionLines.stepped([{ x: 0, y: 0 }, { x: 10, y: 20 }, { x: 10, y: 50 }], 'vertical'))
      .toEqual([{ x: 0, y: 0 }, { x: 0, y: 10 }, { x: 10, y: 10 }, { x: 10, y: 50 }]);
    // Without a reach the line ends on its first and last points; one point is a point.
    expect(SectionLines.stepped([{ x: 5, y: 5 }], null)).toEqual([{ x: 5, y: 5 }, { x: 5, y: 5 }]);
  });

  it('is none for points that do not follow one another the way the line runs', () => {
    expect(SectionLines.stepped([{ x: 20, y: 0 }, { x: 20, y: 18 }], 'horizontal')).toBeNull();
    expect(SectionLines.stepped([{ x: 0, y: 0 }, { x: 10, y: 20 }, { x: 20, y: 5 }], 'vertical')).toBeNull();
    expect(SectionLines.stepped([], 'vertical')).toBeNull();
  });

  it('an auxiliary view looks back at the middle of its parent from beyond the edge', () => {
    // The block's ramp, from (58, 12) up to (40, 30); the middle of the front view is at (50, 15).
    const sight = SectionLines.outside({ x: 58, y: 12 }, { x: 40, y: 30 }, { x: 50, y: 15 })!;
    expect(sight.x).toBeCloseTo(-Math.SQRT1_2, 12);
    expect(sight.y).toBeCloseTo(-Math.SQRT1_2, 12);
    // The same edge named the other way round is seen the same way; with no middle told, from the left of the line.
    expect(SectionLines.outside({ x: 40, y: 30 }, { x: 58, y: 12 }, { x: 50, y: 15 })!.x).toBeCloseTo(-Math.SQRT1_2, 12);
    expect(SectionLines.outside({ x: 0, y: 0 }, { x: 10, y: 0 }, null)).toEqual({ x: 0, y: 1 });
    expect(SectionLines.outside({ x: 1, y: 1 }, { x: 1, y: 1 }, null)).toBeNull();
  });
});

describe('SectionTool: more points', () => {
  it('a third click in the view makes an offset section, stepped through the three and sent so', () => {
    const tool = new SectionTool(toolSheet());
    tool.click({ x: 180, y: 214 }, null, true);
    tool.click({ x: 220, y: 230 }, null, true);
    expect(tool.stepped).toBe(false);
    tool.click({ x: 260, y: 220 }, null, true);
    expect(tool.stepped).toBe(true);
    expect(tool.step).toBe('place');
    // The points follow one another across the sheet, not up it: the line runs level by itself.
    expect(tool.lineDirection).toBe('horizontal');
    expect(tool.hint()).toContain('Offset section, stepped across the sheet');
    // Drawn as the engine will cut it: two steps, four corners and the two ends past the view.
    const shapes = tool.preview({ x: 200, y: 280 }, null, true);
    expect(shapes.filter(shape => shape.kind === 'line')).toHaveLength(5 + 2 + 4);
    const made = tool.click({ x: 200, y: 280 }, null, true)!;
    expect(made).toMatchObject({ parentId: 'front', through: [[10, 4], [50, 20], [90, 10]], direction: 'horizontal', stepped: true });
    // Level: seen from above, looking down; placed above on a first angle sheet it is flipped.
    expect(made.flip).toBe(true);
    expect(tool.click({ x: 200, y: 150 }, null, true)).toMatchObject({ flip: false });
  });

  it('Tab takes two points round: the line between them, stepped upright, stepped level', () => {
    const tool = new SectionTool(toolSheet());
    tool.click({ x: 180, y: 214 }, null, true);
    tool.click({ x: 220, y: 230 }, null, true);
    expect(tool.hint()).toContain('Section along the line');
    tool.toggleDirection();
    expect([tool.stepped, tool.lineDirection]).toEqual([true, 'vertical']);
    tool.toggleDirection();
    expect([tool.stepped, tool.lineDirection]).toEqual([true, 'horizontal']);
    expect(tool.click({ x: 200, y: 280 }, null, true)).toMatchObject({ through: [[10, 4], [50, 20]], direction: 'horizontal', stepped: true });
    tool.toggleDirection();
    expect(tool.stepped).toBe(false);
    const line = tool.click({ x: 200, y: 280 }, null, true)!;
    expect(line.stepped).toBeUndefined();
    expect(line.direction).toBeUndefined();
  });

  it('Backspace takes the last point off, down to none; Escape does the same and then puts the tool down', () => {
    const tool = new SectionTool(toolSheet());
    expect(tool.removeLast()).toBe(false);
    tool.click({ x: 180, y: 214 }, null, true);
    tool.click({ x: 220, y: 230 }, null, true);
    tool.click({ x: 260, y: 220 }, null, true);
    expect(tool.removeLast()).toBe(true);
    expect(tool.points).toHaveLength(2);
    expect(tool.stepped).toBe(false);
    expect(tool.removeLast()).toBe(true);
    expect(tool.step).toBe('line');
    expect(tool.back()).toBe(true);
    expect(tool.step).toBe('first');
    expect(tool.back()).toBe(false);
  });
});

describe('AuxiliaryTool: an edge, then a side', () => {
  /** The front view with the block's ramp in it, as a line of an edge. */
  const withRamp = (): ToolSheet => {
    const sheet = toolSheet();
    return sheet;
  };
  const ramp: SheetHit = { viewId: 'front', view: 0, entity: 7, layer: 'sharp', sources: [{ body: 0, sub: { type: 'edge', index: 2 } }], curve: { kind: 'line', a: { x: 40, y: 30 }, b: { x: 58, y: 12 } } };

  it('takes a straight line only, whole; then places the view on the side the pointer is on', () => {
    const tool = new AuxiliaryTool(withRamp());
    expect(tool.snaps).toBe(false);
    expect(tool.click({ x: 190, y: 210 }, hitOf(1, 0))).toBeNull();
    expect(tool.step).toBe('edge');
    tool.click({ x: 219, y: 231 }, { ...ramp, snap: { kind: 'center', point: [49, 21], at: { x: 219, y: 231 } } });
    expect(tool.step).toBe('place');
    expect(tool.picked).toMatchObject({ entity: 7 });
    expect(tool.picked!.snap).toBeUndefined();
    // Down and to the left: where a view seen from outside the part sits on a first angle sheet — not flipped.
    const made = tool.click({ x: 120, y: 160 }, null)!;
    expect(made).toMatchObject({ parentId: 'front', flip: false, edge: [{ pick: { entity: 7, sources: ramp.sources } }] });
    expect((made.edge[0] as { pick: { snap?: string } }).pick.snap).toBeUndefined();
    // Lined up square to the ramp: the origin on the 45° line through the parent's.
    expect(made.at[0] - 170).toBeCloseTo(made.at[1] - 210, 0);
    // The other side is the view flipped.
    expect(tool.click({ x: 260, y: 280 }, null)).toMatchObject({ flip: true });
    expect(tool.preview({ x: 120, y: 160 }).length).toBeGreaterThan(4);
    expect(tool.back()).toBe(true);
    expect(tool.back()).toBe(false);
  });

  it('on a third angle sheet the sides change places', () => {
    const tool = new AuxiliaryTool(toolSheet('third'));
    tool.click({ x: 219, y: 231 }, ramp);
    expect(tool.click({ x: 120, y: 160 }, null)).toMatchObject({ flip: true });
  });
});

describe('DetailTool: a rectangle', () => {
  it('Tab makes it a rectangle: two corners, then its place', () => {
    const tool = new DetailTool(toolSheet());
    tool.toggleShape();
    expect(tool.shape).toBe('rectangle');
    expect(tool.hint()).toContain('drag across the detail on a view, or click two opposite corners');
    tool.click({ x: 204, y: 218 }, null, true);
    // Two corners in one line span nothing.
    expect(tool.click({ x: 204, y: 240 }, null, true)).toBeNull();
    expect(tool.step).toBe('radius');
    expect(tool.preview({ x: 234, y: 244 }, true)).toHaveLength(4);
    tool.click({ x: 234, y: 244 }, null, true);
    expect(tool.step).toBe('place');
    // The shape is settled once drawn.
    tool.toggleShape();
    expect(tool.shape).toBe('rectangle');
    expect(tool.preview({ x: 330, y: 130 }, true)).toHaveLength(8);
    expect(tool.click({ x: 330.2, y: 130.4 }, null, true)).toEqual({ parentId: 'front', rectangle: [[34, 8], [64, 34]], at: [330, 130] });
  });
});

describe('CropTool and BreakTool: drawn on the view itself', () => {
  const view = (): ToolView => toolSheet().toolView('front')!;

  it('a crop is two corners, or a centre and a point of the rim', () => {
    const tool = new CropTool(view());
    expect(tool.hint()).toContain('Crop: drag across what the view keeps, or click two opposite corners');
    expect(tool.click({ x: 158.2, y: 202.1 }, true)).toBeNull();
    expect(tool.preview({ x: 236, y: 244 }, true)).toHaveLength(4);
    expect(tool.click({ x: 236, y: 244 }, true)).toEqual({ viewId: 'front', crop: { from: [-12, -8], to: [66, 34] } });
    const round = new CropTool(view());
    round.toggleShape();
    expect(round.shape).toBe('circle');
    round.click({ x: 190, y: 210 }, true);
    expect(round.preview({ x: 190, y: 234 }, true)).toEqual([{ kind: 'arc', arc: { center: [190, 210], radius: 24, a0: 0, sweep: 2 * Math.PI } }]);
    expect(round.click({ x: 190, y: 234 }, true)).toEqual({ viewId: 'front', crop: { center: [20, 0], radius: 24 } });
    // A shape of no size is none.
    const none = new CropTool(view());
    none.click({ x: 190, y: 210 }, true);
    expect(none.click({ x: 190, y: 240 }, true)).toBeNull();
    expect(none.back()).toBe(true);
    expect(none.back()).toBe(false);
  });

  it('a break is the two ends of a strip, across the sheet or up it, read through the breaks the view has', () => {
    const tool = new BreakTool(view());
    expect(tool.click({ x: 230, y: 215 }, true)).toBeNull();
    expect(tool.preview({ x: 200, y: 220 }, true)).toHaveLength(2);
    expect(tool.click({ x: 200, y: 220 }, true)).toEqual({ viewId: 'front', break: { from: 30, to: 60, direction: 'horizontal' } });
    const up = new BreakTool(view());
    up.toggleDirection();
    up.click({ x: 200, y: 215 }, true);
    expect(up.click({ x: 200, y: 230 }, true)).toEqual({ viewId: 'front', break: { from: 5, to: 20, direction: 'vertical' } });
    // A view broken from 30 to 70 already, its gap 6: past it the paper is 34 nearer than the drawing.
    const broken = new BreakTool({ ...view(), breaks: [{ axis: 'x', from: 30, to: 70, gap: 6 }] });
    broken.click({ x: 170 + 80 - 34, y: 215 }, true);
    expect(broken.click({ x: 170 + 95 - 34, y: 215 }, true)).toEqual({ viewId: 'front', break: { from: 80, to: 95, direction: 'horizontal' } });
  });
});

describe('SectionDrag: the points of a stepped, a half and an unfolded line', () => {
  const parent = { at: { x: 170, y: 210 }, factor: 1 };
  /** An offset section stepped level through (20, 0) — a reference — and (80, 18), as the engine tells it. */
  const stepped = () => section({
    kind: 'offset', stepped: true, direction: 'horizontal', half: null, named: null,
    through: [{ kind: 'reference', reference: "feature('Bore').internalFaces()" }, { kind: 'point', at: [80, 18] }],
    line: { model: [[108, 18], [-8, 0]], paper: [[278, 228], [162, 210]] },
    path: { model: [[108, 18], [50, 18], [50, 0], [-8, 0]], paper: [[278, 228], [220, 228], [220, 210], [162, 210]] },
    points: { model: [[20, 0], [80, 18]], paper: [[190, 210], [250, 228]] },
    sight: [0, -1],
  } as Partial<Section>);

  it('each point of the statement is taken by itself, wherever the drawn line has its corners', () => {
    expect(SectionDrag.hasEnds(stepped())).toBe(true);
    expect(SectionDrag.movable(stepped())).toBe(true);
    const moved = SectionDrag.moveEnd(stepped(), 1, { x: 260, y: 234 }, parent.at, 1, true)!;
    expect(moved.through).toEqual([null, [90, 24]]);
    // Redrawn by the shared rule, between the ends the line has now: the step moves to halfway.
    expect(moved.paper).toEqual([{ x: 278, y: 234 }, { x: 225, y: 234 }, { x: 225, y: 210 }, { x: 162, y: 210 }]);
    // Dragged to where the points no longer follow one another: shown point to point, and still sent — the server says why it is no line.
    const crossed = SectionDrag.moveEnd(stepped(), 1, { x: 190, y: 234 }, parent.at, 1, true)!;
    expect(crossed.through).toEqual([null, [20, 24]]);
    expect(crossed.paper).toEqual([{ x: 190, y: 210 }, { x: 190, y: 234 }]);
  });

  it('the whole line moves with all its points, each written as numbers', () => {
    const moved = SectionDrag.moveLine(stepped(), { dx: 4, dy: -2 }, 1)!;
    expect(moved.through).toEqual([[24, -2], [84, 16]]);
    expect(moved.paper[0]).toEqual({ x: 282, y: 226 });
    expect(moved.paper).toHaveLength(4);
  });

  it('the mark between two points drawn out is one more point, at its place among them', () => {
    const added = SectionDrag.addPoint(stepped(), 1, { x: 220, y: 240 }, parent)!;
    expect(added).toMatchObject({ index: 1, point: [50, 30] });
    // Three points stepped through: two steps.
    expect(added.paper).toHaveLength(6);
    expect(SectionDrag.addPoint(stepped(), 0, { x: 220, y: 240 }, parent)).toBeNull();
    expect(SectionDrag.addPoint(section(), 1, { x: 220, y: 240 }, parent)).toBeNull();
  });

  it('a half section is taken by the two points its statement gives, and drawn from their middle', () => {
    const half = section({
      kind: 'half', half: 'end', stepped: false, named: null, direction: null,
      through: [{ kind: 'point', at: [0, 10] }, { kind: 'point', at: [100, 10] }],
      line: { model: [[50, 10], [100, 10]], paper: [[220, 220], [270, 220]] },
      path: { model: [[50, 10], [100, 10]], paper: [[220, 220], [270, 220]] },
      points: { model: [[0, 10], [100, 10]], paper: [[170, 220], [270, 220]] },
    } as Partial<Section>);
    expect(SectionDrag.hasEnds(half)).toBe(true);
    const moved = SectionDrag.moveEnd(half, 0, { x: 190, y: 221 }, parent.at, 1, true)!;
    // Squared to its neighbour, as the end of a line between two points is.
    expect(moved.through).toEqual([[20, 10], null]);
    expect(moved.paper).toEqual([{ x: 230, y: 220 }, { x: 270, y: 220 }]);
  });

  it('a section cut where the part\'s section() is has no point to take and is not dragged', () => {
    const named = section({ named: 'Middle', through: [], points: null, path: { model: [[0, -58], [0, 58]], paper: [[170, 152], [170, 268]] }, line: { model: [[0, -58], [0, 58]], paper: [[170, 152], [170, 268]] } } as Partial<Section>);
    expect(SectionDrag.movable(named)).toBe(false);
    expect(SectionDrag.hasEnds(named)).toBe(false);
    expect(SectionDrag.moveLine(named, { dx: 5, dy: 0 }, 1)).toBeNull();
  });

  it('on a broken parent a point dropped past the break is read through it', () => {
    const breaks = [{ axis: 'x' as const, from: 30, to: 70, gap: 6 }];
    const line = section({
      direction: null, kind: 'full', stepped: false, half: null, named: null,
      through: [{ kind: 'point', at: [10, 5] }, { kind: 'point', at: [90, 5] }],
      line: { model: [[10, 5], [90, 5]], paper: [[180, 215], [226, 215]] },
      points: { model: [[10, 5], [90, 5]], paper: [[180, 215], [226, 215]] },
    } as Partial<Section>);
    const moved = SectionDrag.moveEnd(line, 1, { x: 231, y: 215 }, parent.at, 1, false, breaks)!;
    expect(moved.through).toEqual([null, [95, 5]]);
    expect(SectionDrag.moveLine(line, { dx: 0, dy: 3 }, { ...parent, breaks })!.through).toEqual([[10, 8], [90, 8]]);
  });
});

describe('SectionDrag: a rectangle, a crop and a break line dragged', () => {
  const parent = { at: { x: 170, y: 210 }, factor: 1 };
  const square = () => detail({
    center: null, radius: null, circle: null, shape: 'rectangle',
    corners: [{ kind: 'point', at: [34, 8] }, { kind: 'point', at: [64, 34] }],
    rectangle: { model: { from: [34, 8], to: [64, 34] }, paper: { from: [204, 218], to: [234, 244] }, boundary: { from: [300, 104], to: [360, 156] } },
  } as Partial<Detail>);

  it('a detail\'s rectangle moves whole, or by one corner with the opposite one held', () => {
    expect(SectionDrag.moveRectangle(square(), null, { dx: 5, dy: -3 }, parent)).toEqual({
      corners: [[39, 5], [69, 31]], paper: { min: { x: 209, y: 215 }, max: { x: 239, y: 241 } },
    });
    // Corner 2 is the upper right; corner 3 the upper left: its x is the box's left, its y the top.
    expect(SectionDrag.moveRectangle(square(), 2, { x: 240, y: 248 }, parent)!.corners).toEqual([[34, 8], [70, 38]]);
    expect(SectionDrag.moveRectangle(square(), 3, { x: 200, y: 250 }, parent)!.corners).toEqual([[30, 8], [64, 40]]);
    // Dragged through the opposite corner the box turns over; onto it there is none.
    expect(SectionDrag.moveRectangle(square(), 2, { x: 194, y: 210 }, parent)!.corners).toEqual([[24, 0], [34, 8]]);
    expect(SectionDrag.moveRectangle(square(), 2, { x: 204, y: 230 }, parent)).toBeNull();
    expect(SectionDrag.moveRectangle(detail(), null, { dx: 1, dy: 1 }, parent)).toBeNull();
  });

  it('a crop moves, a rectangle\'s corner and a circle\'s rim resize it', () => {
    const box = { kind: 'rectangle', from: [-12, -8], to: [66, 34], boundary: false, paper: { from: [158, 202], to: [236, 244] } } as NonNullable<DrawingRow['crop']>;
    expect(SectionDrag.moveCrop(box, 'move', { dx: 2, dy: 2 }, parent)!.crop).toEqual({ from: [-10, -6], to: [68, 36] });
    expect(SectionDrag.moveCrop(box, 2, { x: 230, y: 240 }, parent)!.crop).toEqual({ from: [-12, -8], to: [60, 30] });
    expect(SectionDrag.moveCrop(box, 'radius', { x: 230, y: 240 }, parent)).toBeNull();
    const round = { kind: 'circle', center: [20, 0], radius: 24, boundary: true, paper: { center: [190, 210], radius: 24 } } as NonNullable<DrawingRow['crop']>;
    expect(SectionDrag.moveCrop(round, 'move', { dx: -5, dy: 1 }, parent)).toEqual({ crop: { center: [15, 1], radius: 24 }, paper: { center: { x: 185, y: 211 }, radius: 24 } });
    expect(SectionDrag.moveCrop(round, 'radius', { x: 190, y: 240.4 }, parent, true)!.crop).toEqual({ center: [20, 0], radius: 30 });
    // At a scale of 1:2 the radius written is the model's.
    expect(SectionDrag.moveCrop({ ...round, paper: { center: [190, 210], radius: 12 } }, 'radius', { x: 190, y: 230 }, { ...parent, factor: 0.5 })!.crop).toEqual({ center: [20, 0], radius: 40 });
    expect(SectionDrag.moveCrop({ ...round, paper: null }, 'move', { dx: 1, dy: 1 }, parent)).toBeNull();
  });

  it('a break line moves the end of the strip it stands at, and never past the other', () => {
    const gone = { direction: 'horizontal', from: 60, to: 240, gap: 6, ownGap: false, paper: { from: 110, to: 116 } } as NonNullable<DrawingRow['breaks']>[number];
    expect(SectionDrag.moveBreak(gone, 0, 'to', 126, 1)).toEqual({ index: 0, to: 250, paper: 126 });
    expect(SectionDrag.moveBreak(gone, 0, 'from', 100, 1)).toEqual({ index: 0, from: 50, paper: 100 });
    expect(SectionDrag.moveBreak(gone, 0, 'from', 300, 1)).toBeNull();
    expect(SectionDrag.moveBreak(gone, 1, 'to', 121, 0.5)).toEqual({ index: 1, to: 250, paper: 121 });
  });
});

describe('SheetPage: the handles of the other kinds', () => {
  const shown = { size: { width: 420, height: 297 }, views: sheetViews() } as unknown as Sheet;

  it('a stepped line is taken by its statement\'s points, with a mark between each two to draw one more out of', () => {
    const row = sectionRow({
      kind: 'offset', stepped: true, direction: 'horizontal', named: null,
      through: [{ kind: 'reference', reference: "feature('Bore').internalFaces()" }, { kind: 'point', at: [80, 18] }],
      line: { model: [[108, 18], [-8, 0]], paper: [[278, 228], [162, 210]] },
      path: { model: [[108, 18], [50, 18], [50, 0], [-8, 0]], paper: [[278, 228], [220, 228], [220, 210], [162, 210]] },
      points: { model: [[20, 0], [80, 18]], paper: [[190, 210], [250, 228]] },
    } as Partial<Section>);
    const [handle] = SheetPage.handlesOf([row], 0, shown);
    expect(handle).toMatchObject({ kind: 'cut', ends: true, anchored: [true, false], marks: [[190, 210], [250, 228]] });
    expect((handle as { points: unknown[] }).points).toHaveLength(4);
    const markup = SheetPage.handles([handle], 297);
    expect(markup).toContain('points="278,69 220,69 220,87 162,87"');
    expect(markup).toContain('data-region="cut-end:0" data-handle="end" data-anchored="" cx="190" cy="87"');
    expect(markup).toContain('data-region="cut-end:1" data-handle="end" cx="250" cy="69"');
    expect(markup).toContain('data-region="cut-add:1" data-handle="add" cx="220" cy="78"');
    // One cut where the part's section() is: picked by its line, with nothing to drag.
    const named = SheetPage.handlesOf([sectionRow({ named: 'Middle', through: [], points: null } as Partial<Section>)], 0, shown);
    expect(named[0]).toMatchObject({ kind: 'cut', fixed: true });
    expect(SheetPage.handles(named, 297)).not.toContain('sheet-handle');
  });

  it('a detail\'s rectangle, a crop, a break and a fold edge each have theirs', () => {
    const rows = [
      { ...detailRow({ center: null, radius: null, circle: null, shape: 'rectangle', corners: [{ kind: 'point', at: [34, 8] }, { kind: 'point', at: [64, 34] }], rectangle: { model: { from: [34, 8], to: [64, 34] }, paper: { from: [204, 218], to: [234, 244] }, boundary: { from: [300, 104], to: [360, 156] } } } as Partial<Detail>) },
      { ...front(), crop: { kind: 'circle', center: [20, 0], radius: 24, boundary: false, paper: { center: [190, 210], radius: 24 } }, breaks: [{ direction: 'horizontal', from: 30, to: 70, gap: 6, ownGap: false, paper: { from: 200, to: 206 } }] },
      { ...base('aux', 'auxiliary-view', 20), properties: properties({ parent: 'front', aligned: true }), auxiliary: { parent: 'front', edge: [{ kind: 'reference', reference: 'x' }], flip: false, line: { model: [[58, 12], [40, 30]], paper: [[228, 222], [210, 240]] }, sight: [-0.7, -0.7] } },
    ] as unknown as DrawingRow[];
    const handles = SheetPage.handlesOf(rows, 0, shown);
    expect(handles.map(handle => `${handle.kind}:${handle.id}>${handle.owner}`)).toEqual(['rectangle:b>a', 'crop:front>front', 'break:front>front', 'fold:aux>front']);
    const markup = SheetPage.handles(handles, 297);
    expect(markup).toContain('class="sheet-circle-hit" data-region="detail-rect" x="204" y="53" width="30" height="26"');
    for (const corner of [0, 1, 2, 3]) {
      expect(markup).toContain(`data-region="detail-corner:${corner}"`);
    }
    expect(markup).toContain('class="sheet-crop-hit" data-region="crop-move" cx="190" cy="87" r="24"');
    expect(markup).toContain('data-region="crop-radius" data-handle="radius"');
    // The break's two lines run across the view's frame; the view's box is 100 × 30 at (170, 210), but for the 34 mm the break closed up.
    expect(markup).toContain('class="sheet-break-hit" data-region="break:0:from" data-axis="x" x1="200" y1="90" x2="200" y2="54"');
    expect(markup).toContain('data-region="break:0:to" data-handle="break-x" cx="206" cy="72"');
    expect(markup).toContain('class="sheet-fold-edge" points="228,75 210,57" data-id="aux" data-owner="front"');
  });
});

describe('a broken view on the page: picking, snapping and its frame go by the engine\'s rule', () => {
  /** The front view broken from 30 to 70 with a gap of 6: what lay past the strip is drawn 34 mm nearer. */
  const broken = (): Sheet => {
    const [view, top] = sheetViews();
    const line = (ax: number, ay: number, bx: number, by: number, index: number) => ({ layer: 'sharp', curve: { kind: 'line', a: { x: ax, y: ay }, b: { x: bx, y: by } }, sources: [{ body: 0, sub: { type: 'edge', index } }] });
    const drawing = { unit: 'mm', bounds: { min: { x: 0, y: 0 }, max: { x: 100, y: 30 } }, entities: [line(0, 0, 30, 0, 3), line(70, 0, 100, 0, 3), line(100, 0, 100, 30, 5), line(20, 0, 20, 30, 6)] };
    return { size: { width: 420, height: 297 }, views: [{ ...view, drawing, breaks: [{ axis: 'x', from: 30, to: 70, gap: 6 }] }, top] } as unknown as Sheet;
  };

  it('the frame is the broken view\'s: shorter by what the break closed up', () => {
    const [box] = SheetPage.views(broken());
    expect(box).toEqual({ id: 'front', x: 167, y: 297 - 240 - 3, width: 66 + 6, height: 36 });
    expect(ViewGhost.boxOf(broken().views[0])).toEqual({ min: { x: 170, y: 210 }, max: { x: 236, y: 240 } });
  });

  it('a curve past the break is under the pointer where it is drawn, and its points snap there', () => {
    const sheet = broken();
    // The right end of the part, at x = 100 of the model: drawn at 170 + 66.
    const hit = SheetPicking.hit(sheet, { x: 236.5, y: 225 }, 2)!;
    expect(hit).toMatchObject({ viewId: 'front', entity: 2 });
    expect(SheetPicking.hit(sheet, { x: 270, y: 225 }, 2)).toBeNull();
    const snapped = SheetPicking.hit(sheet, { x: 236.4, y: 239.6 }, 2, { snaps: true })!;
    expect(snapped.snap).toMatchObject({ kind: 'end', point: [100, 30], at: { x: 236, y: 240 } });
    // Before the break nothing moved; the two stretches of the base line are no one line across the gap.
    expect(SheetPicking.hit(sheet, { x: 190, y: 220 }, 2)).toMatchObject({ entity: 3 });
    expect(SheetPicking.snapsOf(sheet.views[0], 1).map(snap => snap.at.x)).toEqual([206, 236, 221]);
    expect(SheetPicking.snapsOf(sheet.views[0], 0).map(snap => snap.at.x)).toEqual([170, 200, 185]);
    // There and back is the shared rule's.
    const placement = SheetPicking.placementOf(sheet.views[0]);
    expect(placement).toEqual({ at: { x: 170, y: 210 }, factor: 1, breaks: [{ axis: 'x', from: 30, to: 70, gap: 6 }] });
    expect(SheetPicking.toView(sheet.views[0], { x: 236, y: 240 })).toEqual(ViewMapping.toDrawing(placement, { x: 236, y: 240 }));
    expect(SheetPicking.toPaper(sheet.views[0], { x: 100, y: 30 })).toEqual({ x: 236, y: 240 });
  });

  it('a point taken by a tool on it is written in the model\'s own coordinates', () => {
    const view: ToolView = { ...toolSheet().toolView('front')!, breaks: [{ axis: 'x', from: 30, to: 70, gap: 6 }] };
    expect(ToolPoints.of(view, null, { x: 231, y: 215 }, true)).toMatchObject({ model: { x: 95, y: 5 }, paper: { x: 231, y: 215 }, given: [95, 5] });
  });
});

describe('ViewPropertiesPanel: the fields of the other kinds', () => {
  const kinds = (row: DrawingRow) => ViewPropertiesPanel.fieldsOf(row).kinds?.map(kind => kind.value) ?? null;
  const points = (count: number) => Array.from({ length: count }, (_, index) => ({ kind: 'point' as const, at: [index * 10, index] as [number, number] }));

  it('a section is offered the kinds its points allow, and always the one it is', () => {
    expect(kinds(sectionRow({ kind: 'full' } as Partial<Section>))).toEqual(['full', 'half']);
    expect(kinds(sectionRow({ kind: 'full', through: points(2), direction: null } as Partial<Section>))).toEqual(['full', 'half', 'offset']);
    expect(kinds(sectionRow({ kind: 'offset', stepped: true, through: points(3) } as Partial<Section>))).toEqual(['offset', 'unfolded']);
    expect(kinds(sectionRow({ kind: 'unfolded', through: points(3), direction: null } as Partial<Section>))).toEqual(['offset', 'unfolded']);
    // A stepped line keeps its direction field; a half section says which half.
    expect(ViewPropertiesPanel.fieldsOf(sectionRow({ kind: 'offset', stepped: true, through: points(3) } as Partial<Section>))).toMatchObject({ direction: true, points: true, half: false });
    expect(ViewPropertiesPanel.fieldsOf(sectionRow({ kind: 'half', half: 'end' } as Partial<Section>))).toMatchObject({ half: true, points: false });
  });

  it('the part\'s sections square to the parent are offered; one cut along one has no line, kind or direction of its own', () => {
    expect(ViewPropertiesPanel.fieldsOf(sectionRow({ sections: ['Middle'] } as Partial<Section>)).named).toEqual(['Middle']);
    expect(ViewPropertiesPanel.fieldsOf(sectionRow()).named).toBeNull();
    const named = ViewPropertiesPanel.fieldsOf(sectionRow({ named: 'Middle', sections: ['Middle'], through: [], direction: null, kind: 'full' } as Partial<Section>));
    expect(named).toMatchObject({ named: ['Middle'], kinds: null, direction: false, points: false, flip: true, hatch: true });
    expect(named.through).toMatchObject({ title: 'Cuts along', text: "the part's section Middle" });
  });

  it('an auxiliary view has its edge, a flip and an alignment; a rectangular detail its corners and no radius', () => {
    const aux = { ...base('aux', 'auxiliary-view', 20), view: 2, properties: properties({ parent: 'front', aligned: true }), auxiliary: { parent: 'front', edge: [{ kind: 'reference', reference: "feature('Body').sideFaces(3)" }], flip: true, line: null, sight: null } } as unknown as DrawingRow;
    expect(ViewPropertiesPanel.fieldsOf(aux)).toMatchObject({
      title: 'Auxiliary view', icon: 'auxiliary-view', flip: true, aligned: true, side: false, orientation: false, label: false, hatch: false, trim: true,
      through: { title: 'Folded about', text: 'Body (follows the model)' },
    });
    const square = detailRow({ center: null, radius: null, circle: null, shape: 'rectangle', corners: [{ kind: 'point', at: [34, 8] }, { kind: 'point', at: [64, 34] }] } as Partial<Detail>);
    expect(ViewPropertiesPanel.fieldsOf(square)).toMatchObject({ radius: false, through: { title: 'Corners', text: '34, 8 → 64, 34' } });
    // A view that did not build is not cropped or broken from here.
    expect(ViewPropertiesPanel.fieldsOf({ ...aux, status: 'error' } as DrawingRow).trim).toBe(false);
  });
});

describe('SheetSections: the other tools and drops', () => {
  function mount(answer: Record<string, unknown> = { success: true, line: 14 }) {
    const rows = [{ ...front(), view: 0 } as DrawingRow, sectionRow(), detailRow()];
    const pane = {
      ...toolSheet(),
      armPick: vi.fn(), setPickHint: vi.fn(), setPreview: vi.fn(), setPicked: vi.fn(), disarm: vi.fn(), focus: vi.fn(), resetPreview: vi.fn(),
    };
    const api = {
      insertDrawingSectionView: vi.fn(async () => answer),
      insertDrawingDetailView: vi.fn(async () => answer),
      insertDrawingAuxiliaryView: vi.fn(async () => answer),
      setDrawingViewProperties: vi.fn(async () => answer),
    };
    const drawing = {
      active: true, renders: 3, sheetRow: { ...base('s', 'sheet', 9) } as DrawingRow,
      row: (id: string) => rows.find(row => row.id === id) ?? null,
      keepSelection: vi.fn(),
    };
    const deps = {
      api, drawing, pane: () => pane, toast: vi.fn(), setToolPressed: vi.fn(), hidePanels: vi.fn(), showPanels: vi.fn(),
      rowAtLine: (line: number) => rows.find(row => row.sourceLocation?.line === line) ?? null,
    };
    return { sections: new SheetSections(deps as unknown as SheetSectionsDeps), pane, api, drawing, deps };
  }
  const FRONT = { filePath: '/ws/block.drawing.js', line: 10 };

  it('three clicks and a place are one request for a stepped section; Backspace takes a point back', async () => {
    const { sections, api, pane } = mount();
    sections.toggle('section-view');
    await sections.pickClick(null, { x: 180, y: 214 }, { snap: true });
    await sections.pickClick(null, { x: 220, y: 230 }, { snap: true });
    await sections.pickClick(null, { x: 250, y: 225 }, { snap: true });
    sections.backspace();
    expect(pane.setPickHint).toHaveBeenLastCalledWith(expect.stringContaining('Section along the line'));
    await sections.pickClick(null, { x: 260, y: 220 }, { snap: true });
    await sections.pickClick(null, { x: 200, y: 150 }, { snap: true });
    expect(api.insertDrawingSectionView).toHaveBeenCalledTimes(1);
    expect(api.insertDrawingSectionView).toHaveBeenCalledWith({ parent: FRONT, through: [[10, 4], [50, 20], [90, 10]], direction: 'horizontal', stepped: true, at: expect.any(Array) });
    expect(sections.armed).toBeNull();
  });

  it('the auxiliary tool picks an edge without its points, keeps it lit, and sends the pick', async () => {
    const { sections, api, pane, deps } = mount();
    const ramp: SheetHit = { viewId: 'front', view: 0, entity: 7, layer: 'sharp', sources: [{ body: 0, sub: { type: 'edge', index: 2 } }], curve: { kind: 'line', a: { x: 40, y: 30 }, b: { x: 58, y: 12 } } };
    sections.toggle('auxiliary-view');
    expect(pane.armPick).toHaveBeenCalledWith({ hint: expect.stringContaining('Auxiliary view: click a straight edge'), snaps: false });
    expect(deps.setToolPressed).toHaveBeenLastCalledWith('auxiliary-view', true);
    await sections.pickClick(ramp, { x: 219, y: 231 }, { snap: true });
    expect(pane.setPicked).toHaveBeenLastCalledWith([expect.objectContaining({ entity: 7 })]);
    await sections.pickClick(null, { x: 120, y: 160 }, { snap: true });
    expect(api.insertDrawingAuxiliaryView).toHaveBeenCalledWith({ parent: FRONT, edge: [{ pick: { entity: 7, sources: ramp.sources } }], at: expect.any(Array) });
    expect(deps.setToolPressed).toHaveBeenLastCalledWith('auxiliary-view', false);
  });

  it('the detail tool with Tab sends a rectangle', async () => {
    const { sections, api } = mount();
    sections.toggle('detail-view');
    sections.next();
    await sections.pickClick(null, { x: 204, y: 218 }, { snap: true });
    await sections.pickClick(null, { x: 234, y: 244 }, { snap: true });
    await sections.pickClick(null, { x: 330, y: 130 }, { snap: true });
    expect(api.insertDrawingDetailView).toHaveBeenCalledWith({ parent: FRONT, rectangle: [[34, 8], [64, 34]], at: [330, 130] });
  });

  it('Crop and Break of a view arm a tool on it — no button is pressed — and each is one change of its properties', async () => {
    const { sections, api, pane, deps } = mount();
    sections.startTrim('crop', 'front');
    expect(sections.armed).toBe('crop');
    expect(pane.armPick).toHaveBeenCalledWith({ hint: expect.stringContaining('Crop: drag across what the view keeps, or click two opposite corners'), snaps: false });
    expect(deps.setToolPressed).not.toHaveBeenCalled();
    sections.next();
    expect(pane.setPickHint).toHaveBeenLastCalledWith(expect.stringContaining('drag from the centre of what the view keeps out to its rim'));
    await sections.pickClick(null, { x: 190, y: 210 }, { snap: true });
    await sections.pickClick(null, { x: 190, y: 234 }, { snap: true });
    expect(api.setDrawingViewProperties).toHaveBeenLastCalledWith(FRONT, { crop: { center: [20, 0], radius: 24 } });
    expect(sections.armed).toBeNull();
    sections.startTrim('break', 'front');
    await sections.pickClick(null, { x: 200, y: 215 }, { snap: true });
    // A render meanwhile: the tool is on the view's new row, and starts over.
    (deps.drawing as { renders: number }).renders = 4;
    sections.changed();
    expect(sections.armed).toBe('break');
    await sections.pickClick(null, { x: 200, y: 215 }, { snap: true });
    await sections.pickClick(null, { x: 230, y: 215 }, { snap: true });
    expect(api.setDrawingViewProperties).toHaveBeenLastCalledWith(FRONT, { addBreak: { from: 30, to: 60, direction: 'horizontal' } });
    // Asked for again on the same view while armed: put down.
    sections.startTrim('break', 'front');
    sections.startTrim('break', 'front');
    expect(sections.armed).toBeNull();
    // A view that draws nothing on this sheet has nothing to cut down.
    sections.startTrim('crop', 'a');
    expect(deps.toast).toHaveBeenLastCalledWith(expect.stringContaining('draws nothing to crop'));
  });

  it('a crop dragged is the crop two clicks give: the press is the first, the release the second', async () => {
    const clicked = mount();
    clicked.sections.startTrim('crop', 'front');
    await clicked.sections.pickClick(null, { x: 158.2, y: 202.1 }, { snap: true });
    await clicked.sections.pickClick(null, { x: 236, y: 244 }, { snap: true });
    const { sections, api, pane } = mount();
    sections.startTrim('crop', 'front');
    expect(sections.pickDragStart(null, { x: 158.2, y: 202.1 }, { snap: true })).toBe(true);
    expect(pane.setPickHint).toHaveBeenLastCalledWith(expect.stringContaining('Let go at the opposite corner, or click it'));
    // The rectangle follows the pointer while the press is down.
    sections.pickMove(null, { x: 200, y: 230 }, { snap: true });
    expect(pane.setPreview.mock.lastCall![0]).toHaveLength(4);
    expect(api.setDrawingViewProperties).not.toHaveBeenCalled();
    await sections.pickClick(null, { x: 236, y: 244 }, { snap: true });
    expect(api.setDrawingViewProperties).toHaveBeenCalledTimes(1);
    expect(api.setDrawingViewProperties).toHaveBeenCalledWith(FRONT, { crop: { from: [-12, -8], to: [66, 34] } });
    expect(api.setDrawingViewProperties.mock.calls).toEqual(clicked.api.setDrawingViewProperties.mock.calls);
    expect(sections.armed).toBeNull();

    // A circle: the press is its centre, the release a point of its rim.
    const round = mount();
    round.sections.startTrim('crop', 'front');
    round.sections.next();
    expect(round.sections.pickDragStart(null, { x: 190, y: 210 }, { snap: true })).toBe(true);
    round.sections.pickMove(null, { x: 190, y: 222 }, { snap: true });
    expect(round.pane.setPreview.mock.lastCall![0]).toHaveLength(1);
    await round.sections.pickClick(null, { x: 190, y: 234 }, { snap: true });
    expect(round.api.setDrawingViewProperties).toHaveBeenCalledWith(FRONT, { crop: { center: [20, 0], radius: 24 } });
  });

  it('a break dragged is the strip from the press to the release', async () => {
    const { sections, api } = mount();
    sections.startTrim('break', 'front');
    expect(sections.pickDragStart(null, { x: 230, y: 215 }, { snap: true })).toBe(true);
    await sections.pickClick(null, { x: 200, y: 222 }, { snap: true });
    expect(api.setDrawingViewProperties).toHaveBeenCalledTimes(1);
    expect(api.setDrawingViewProperties).toHaveBeenCalledWith(FRONT, { addBreak: { from: 30, to: 60, direction: 'horizontal' } });
    expect(sections.armed).toBeNull();
  });

  it('a detail\'s circle or rectangle is dragged, and where the detail goes is still a click of its own', async () => {
    const { sections, api, pane } = mount();
    sections.toggle('detail-view');
    // A press beside every view names no view to take a detail of: it pans.
    expect(sections.pickDragStart(null, { x: 20, y: 20 }, { snap: true })).toBe(false);
    expect(sections.pickDragStart(null, { x: 190, y: 218 }, { snap: true })).toBe(true);
    await sections.pickClick(null, { x: 190, y: 230 }, { snap: true });
    expect(api.insertDrawingDetailView).not.toHaveBeenCalled();
    expect(sections.armed).toBe('detail-view');
    expect(pane.setPickHint).toHaveBeenLastCalledWith(expect.stringContaining('Click where the detail goes on the sheet'));
    // The boundary is drawn: a press dragged now draws nothing, and pans.
    expect(sections.pickDragStart(null, { x: 300, y: 130 }, { snap: true })).toBe(false);
    await sections.pickClick(null, { x: 330, y: 130 }, { snap: true });
    expect(api.insertDrawingDetailView).toHaveBeenCalledWith({ parent: FRONT, center: [20, 8], radius: 12, at: [330, 130] });

    const square = mount();
    square.sections.toggle('detail-view');
    square.sections.next();
    expect(square.sections.pickDragStart(null, { x: 204, y: 218 }, { snap: true })).toBe(true);
    await square.sections.pickClick(null, { x: 234, y: 244 }, { snap: true });
    await square.sections.pickClick(null, { x: 330, y: 130 }, { snap: true });
    expect(square.api.insertDrawingDetailView).toHaveBeenCalledWith({ parent: FRONT, rectangle: [[34, 8], [64, 34]], at: [330, 130] });
  });

  it('a drag called off takes its press back and leaves the tool armed; a shape begun with a click is not dragged', async () => {
    const { sections, api, pane } = mount();
    sections.startTrim('crop', 'front');
    expect(sections.pickDragStart(null, { x: 158, y: 202 }, { snap: true })).toBe(true);
    sections.pickMove(null, { x: 200, y: 230 }, { snap: true });
    sections.pickDragCancel();
    expect(sections.armed).toBe('crop');
    expect(pane.setPickHint).toHaveBeenLastCalledWith(expect.stringContaining('Crop: drag across what the view keeps'));
    expect(pane.setPreview).toHaveBeenLastCalledWith([]);
    // Called off once: a second word of it takes nothing more back.
    await sections.pickClick(null, { x: 158, y: 202 }, { snap: true });
    sections.pickDragCancel();
    expect(pane.setPickHint).toHaveBeenLastCalledWith(expect.stringContaining('Let go at the opposite corner, or click it'));
    // The first corner was clicked: a press dragged now pans, and the next click is the second corner.
    expect(sections.pickDragStart(null, { x: 170, y: 210 }, { snap: true })).toBe(false);
    await sections.pickClick(null, { x: 236, y: 244 }, { snap: true });
    expect(api.setDrawingViewProperties).toHaveBeenCalledTimes(1);
    expect(api.setDrawingViewProperties).toHaveBeenCalledWith(FRONT, { crop: { from: [-12, -8], to: [66, 34] } });
  });

  it('a drag too short to be a shape leaves its press as the first click; the section and auxiliary tools take no drag', async () => {
    const { sections, api } = mount();
    sections.startTrim('crop', 'front');
    expect(sections.pickDragStart(null, { x: 158, y: 202 }, { snap: true })).toBe(true);
    await sections.pickClick(null, { x: 158, y: 202 }, { snap: true });
    expect(api.setDrawingViewProperties).not.toHaveBeenCalled();
    expect(sections.armed).toBe('crop');
    await sections.pickClick(null, { x: 236, y: 244 }, { snap: true });
    expect(api.setDrawingViewProperties).toHaveBeenCalledWith(FRONT, { crop: { from: [-12, -8], to: [66, 34] } });

    const others = mount();
    expect(others.sections.pickDragStart(null, { x: 190, y: 218 }, { snap: true })).toBe(false);
    others.sections.toggle('section-view');
    expect(others.sections.pickDragStart(null, { x: 190, y: 218 }, { snap: true })).toBe(false);
    others.sections.toggle('auxiliary-view');
    expect(others.sections.pickDragStart(null, { x: 190, y: 218 }, { snap: true })).toBe(false);
  });

  it('the drops of the other handles are one change each', async () => {
    const { sections, api } = mount();
    await sections.moveRectangle('b', [[34, 8], null]);
    expect(api.setDrawingViewProperties).toHaveBeenLastCalledWith({ filePath: '/ws/block.drawing.js', line: 17 }, { rectangle: [[34, 8], null] });
    await sections.moveCrop('front', { from: [0, 0], to: [10, 10] });
    expect(api.setDrawingViewProperties).toHaveBeenLastCalledWith(FRONT, { crop: { from: [0, 0], to: [10, 10] } });
    await sections.moveBreak('front', { index: 0, to: 250 });
    expect(api.setDrawingViewProperties).toHaveBeenLastCalledWith(FRONT, { setBreak: { index: 0, to: 250 } });
    await sections.addCutPoint('a', 1, [50, 30]);
    expect(api.setDrawingViewProperties).toHaveBeenLastCalledWith({ filePath: '/ws/block.drawing.js', line: 13 }, { addThrough: { index: 1, point: [50, 30] } });
  });
});

