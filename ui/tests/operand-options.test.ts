// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  OperandOptions, curveEdgesRef, curveEntities, pickSource, type CurvePick, type OperandHighlight, type ScenePick,
} from '../src/interactive/create-feature/operand-options';
import type { SceneObjectMesh, SceneObjectPart, SceneObjectRender, ShapeType, SubSelection } from '../src/types';

// What a click in a curve row stands for, decided once for every dialog: an
// edge of a curve object that holds one curve (a helix) is the whole object;
// on an object that holds several (an intersection's two loops) it is the
// curve the edge lies on, every edge of it — one pick, named after the
// curve's scene label and the object's (`Curve 2 · ic`). A double-click and
// the object's timeline row take the whole object; whole and part take each
// other's place; a render re-finds a curve by the object's call site and the
// curve's place among its curves.

afterEach(() => {
  vi.unstubAllGlobals();
});

const FILE = '/ws/m.fluid.js';
/** One drawn line, standing for edge `edgeIndex` of its shape. */
const line = (edgeIndex: number, from: number[], to: number[]): SceneObjectMesh =>
  ({ vertices: [...from, ...to], normals: [], indices: [0, 1], edgeIndex });

function shape(shapeId: string, shapeType: ShapeType, meshes: SceneObjectMesh[]): SceneObjectPart {
  return { shapeId, shapeType, meshes };
}

function row(r: Partial<SceneObjectRender> & { id: string }, at: number): SceneObjectRender {
  return { sourceLocation: { filePath: FILE, line: at, column: 0 }, sceneShapes: [], ownShapes: [], ...r };
}

/**
 * A block, a helix, and an intersection `ic` of two curves: "Curve 1", a
 * closed loop of one edge, and "Curve 2", an open run of two. `mint`
 * re-mints the shape ids, as a render does; `curves` keeps that many of
 * the intersection's curves.
 */
function scene(mint = '', curves = 2): SceneObjectRender[] {
  const id = (name: string) => `${name}${mint}`;
  const loop = shape(id('ic-loop'), 'wire', [line(0, [0, 0, 0], [0, 0, 0])]);
  const run = shape(id('ic-run'), 'wire', [line(0, [5, 0, 0], [6, 0, 1]), line(1, [6, 0, 1], [7, 0, 0])]);
  return [
    row({ id: 'block', type: 'extrude', name: 'Extrude 1', sceneShapes: [shape(id('block-solid'), 'solid', [])] }, 2),
    row({ id: 'coil', type: 'helix', name: 'Helix 1', sceneShapes: [shape(id('coil-edge'), 'edge', [line(0, [0, 0, 0], [1, 0, 0])])] }, 4),
    row({ id: 'ic', type: 'intersect', name: 'Intersection Curve 1', sceneShapes: [loop, run].slice(0, curves) }, 6),
  ];
}

const rowOf = (id: string, objects = scene()) => objects.find(o => o.id === id)!;
const edge = (index = 0): SubSelection => ({ type: 'edge', index });

function catalogue(objects = scene()): OperandOptions {
  const options = new OperandOptions('curve', { label: 'Curves' });
  options.setScene(objects);
  return options;
}

/** A click that took a pick, the pick. */
function picked(result: ScenePick | { message: string } | null): ScenePick {
  if (!result || 'message' in result) {
    throw new Error(`no pick: ${JSON.stringify(result)}`);
  }
  return result;
}

function curveOf(result: ScenePick | { message: string } | null): CurvePick {
  const pick = picked(result);
  if (pick.kind !== 'curve') {
    throw new Error(`not a curve: ${pick.kind}`);
  }
  return pick;
}

describe('OperandOptions — one curve of a curve object', () => {
  it('takes the curve the clicked edge lies on, either curve of a two-curve object, every edge of it', () => {
    const options = catalogue();
    const second = curveOf(options.pickOfClick('ic-run', edge(1), false));
    expect(second.curve).toEqual({ shapeId: 'ic-run', index: 1, edges: [0, 1] });
    expect(second.label).toBe('Curve 2 · Intersection Curve 1');
    expect(second.option.row.id).toBe('ic');
    expect(curveEdgesRef(second)).toEqual({ kind: 'edges', shapeId: 'ic-run', indices: [0, 1] });
    expect(curveEntities(second)).toEqual([
      { shapeId: 'ic-run', sub: { type: 'edge', index: 0 } },
      { shapeId: 'ic-run', sub: { type: 'edge', index: 1 } },
    ]);
    // Its chip names the statement under the curve's own label.
    expect(pickSource(second)).toMatchObject({ label: 'Curve 2 · Intersection Curve 1', line: 6 });

    const first = curveOf(options.pickOfClick('ic-loop', edge(0), false));
    expect(first.curve).toEqual({ shapeId: 'ic-loop', index: 0, edges: [0] });
    expect(first.label).toBe('Curve 1 · Intersection Curve 1');

    // Either edge of a curve is the same pick; the other curve is not.
    expect(OperandOptions.same(second, curveOf(options.pickOfClick('ic-run', edge(0), false)))).toBe(true);
    expect(OperandOptions.same(second, first)).toBe(false);
  });

  it('takes a curve object of one curve whole, and an edge of a body as that edge', () => {
    const options = catalogue();
    expect(picked(options.pickOfClick('coil-edge', edge(), false))).toMatchObject({ kind: 'object', option: { label: 'Helix 1' } });
    expect(picked(options.pickOfClick('block-solid', edge(4), false))).toEqual({ kind: 'entity', entity: { shapeId: 'block-solid', sub: edge(4) } });
    // An intersection left with one curve is taken whole too.
    const single = catalogue(scene('', 1));
    expect(picked(single.pickOfClick('ic-loop', edge(), false))).toMatchObject({ kind: 'object', option: { line: 6 } });
  });

  it('grows a curve to the whole object on a double-click, and grows nothing else', () => {
    const options = catalogue();
    expect(options.wholeOfDoubleClick('ic-run', edge(0))).toMatchObject({ kind: 'object', option: { line: 6, label: 'Intersection Curve 1' } });
    expect(options.wholeOfDoubleClick('coil-edge', edge())).toBeNull();
    expect(options.wholeOfDoubleClick('block-solid', edge(4))).toBeNull();
  });

  it('takes the object\'s timeline row whole', () => {
    expect(picked(catalogue().pickOfRow(rowOf('ic'), false))).toMatchObject({ kind: 'object', option: { line: 6 } });
  });

  it('has a curve and its whole object take each other\'s place, and two curves of it stand side by side', () => {
    const options = catalogue();
    const whole = picked(options.pickOfRow(rowOf('ic'), false));
    const first = curveOf(options.pickOfClick('ic-loop', edge(), false));
    const second = curveOf(options.pickOfClick('ic-run', edge(), false));
    expect(OperandOptions.supersedes(first, whole)).toBe(true);
    expect(OperandOptions.supersedes(whole, second)).toBe(true);
    expect(OperandOptions.supersedes(first, second)).toBe(false);
    expect(OperandOptions.same(whole, first)).toBe(false);
  });

  it('lights the one curve\'s wire, where the whole object lights both', () => {
    const options = catalogue();
    const lit = (pick: ScenePick): OperandHighlight => {
      const highlight: OperandHighlight = { entities: [], wireIds: [], shapeIds: [] };
      options.light(pick, highlight);
      return highlight;
    };
    expect(lit(curveOf(options.pickOfClick('ic-run', edge(1), false)))).toEqual({ entities: [], wireIds: ['ic-run'], shapeIds: [] });
    expect(lit(picked(options.pickOfRow(rowOf('ic'), false)))).toEqual({ entities: [], wireIds: ['ic-loop', 'ic-run'], shapeIds: [] });
    // The lines it runs along tell it open: two edges end to end.
    expect(options.linesOf(curveOf(options.pickOfClick('ic-run', edge(1), false)))).toHaveLength(2);
  });

  it('re-finds a curve after a render by the object\'s call site and the curve\'s place, and drops it when the object holds one curve no more', () => {
    const options = catalogue();
    const second = curveOf(options.pickOfClick('ic-run', edge(1), false));
    options.setScene(scene('-2'));
    expect(options.pickLike(second)).toMatchObject({ kind: 'curve', curve: { shapeId: 'ic-run-2', index: 1, edges: [0, 1] } });
    options.setScene(scene('-3', 1));
    expect(options.pickLike(second)).toBeUndefined();
  });

  it('reads the edges that make one curve whole, as a selection or a statement resolved them, as that curve', () => {
    const options = catalogue();
    const run = (index: number) => ({ shapeId: 'ic-run', sub: { type: 'edge' as const, index } });
    const resolved = options.resolve({ kind: 'entities', entities: [run(0), run(1)] });
    expect(resolved).toHaveLength(1);
    expect(resolved![0]).toMatchObject({ kind: 'curve', curve: { shapeId: 'ic-run', index: 1 }, label: 'Curve 2 · Intersection Curve 1' });
    // One edge of a curve of two is that edge.
    expect(options.resolve({ kind: 'entities', entities: [run(0)] })).toEqual([{ kind: 'entity', entity: run(0) }]);
  });

  it('names the curve after the variable the object is bound to', async () => {
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(init.body as string);
      return { ok: true, json: async () => ({ names: body.lines.map((at: number) => at === 6 ? 'ic' : null) }) };
    }));
    const options = catalogue();
    expect(await options.relabel()).toBe(true);
    expect(curveOf(options.pickOfClick('ic-run', edge(0), false)).label).toBe('Curve 2 · ic');
  });
});
