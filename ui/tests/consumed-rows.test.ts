// The rows a consumer hid (a sketch, plane or axis a feature used) can be
// drawn again: the timeline eye and the dialogs' reveal both go through the
// same "showable" rule and the same shown form of the row.
import { describe, it, expect } from 'vitest';
import { carryShownKeys, followStatement, isHideableRow, isShowableConsumedRow, rowWithHiddenShapes, sourceLocKey, withHiddenShapes } from '../src/helpers/scene-utils';
import type { SceneObjectRender } from '../src/types';

const loc = (line: number) => ({ filePath: '/ws/model.fluid.js', line, column: 1 });
const part = (shapeId: string) => ({ shapeId, shapeType: 'edge', isMetaShape: false, isGuide: false, meshes: [{}] } as any);

function row(id: string, type: string, over: Partial<SceneObjectRender> = {}): SceneObjectRender {
  return {
    id, name: type, parentId: null, isContainer: false, type, uniqueType: type,
    object: {}, sceneShapes: [], ownShapes: [], visible: true, sourceLocation: loc(1), ...over,
  } as SceneObjectRender;
}

describe('isShowableConsumedRow', () => {
  it('accepts a plane, axis or sketch a feature used', () => {
    expect(isShowableConsumedRow(row('p', 'plane', { visible: false, consumedBy: 's' }))).toBe(true);
    expect(isShowableConsumedRow(row('a', 'axis', { visible: false, consumedBy: 'r' }))).toBe(true);
    expect(isShowableConsumedRow(row('s', 'sketch', { visible: false, consumedBy: 'e', isContainer: true }))).toBe(true);
  });

  it('rejects a row still drawn, an internal object and a row without a source', () => {
    expect(isShowableConsumedRow(row('p', 'plane'))).toBe(false);
    expect(isShowableConsumedRow(row('p', 'plane', { visible: false, consumedBy: 's', internal: true }))).toBe(false);
    expect(isShowableConsumedRow(row('p', 'plane', { visible: false, consumedBy: 's', sourceLocation: undefined }))).toBe(false);
  });
});

describe('isHideableRow', () => {
  it('accepts a plane, axis or sketch that still draws', () => {
    expect(isHideableRow(row('p', 'plane'))).toBe(true);
    expect(isHideableRow(row('a', 'axis'))).toBe(true);
    expect(isHideableRow(row('s', 'sketch', { isContainer: true }))).toBe(true);
  });

  it('rejects a used row, another kind of row, an internal object and a row without a source', () => {
    expect(isHideableRow(row('p', 'plane', { visible: false, consumedBy: 's' }))).toBe(false);
    expect(isHideableRow(row('e', 'extrude'))).toBe(false);
    expect(isHideableRow(row('p', 'plane', { internal: true }))).toBe(false);
    expect(isHideableRow(row('p', 'plane', { sourceLocation: undefined }))).toBe(false);
  });

  it('never overlaps the showable rows: each row has one eye', () => {
    const rows = [row('p', 'plane'), row('p', 'plane', { visible: false, consumedBy: 's' })];
    expect(rows.map(r => isHideableRow(r) && isShowableConsumedRow(r))).toEqual([false, false]);
  });
});

describe('rowWithHiddenShapes', () => {
  it('draws the hidden quad of a used plane and reads visible', () => {
    const plane = row('p', 'plane', { visible: false, consumedBy: 's', hiddenShapes: [part('p-q')] });
    const shown = rowWithHiddenShapes(plane);
    expect(shown.visible).toBe(true);
    expect(shown.sceneShapes.map(s => s.shapeId)).toEqual(['p-q']);
    // The scene row itself is untouched.
    expect(plane.sceneShapes).toEqual([]);
  });

  it('returns the same row when nothing is hidden and it already draws', () => {
    const plane = row('p', 'plane', { sceneShapes: [part('p-q')] });
    expect(rowWithHiddenShapes(plane)).toBe(plane);
  });
});

describe('withHiddenShapes', () => {
  it('shows a sketch through its entity rows and leaves the other rows alone', () => {
    const sketch = row('s', 'sketch', { isContainer: true, visible: false, consumedBy: 'e' });
    const entity = row('c', 'circle', { parentId: 's', visible: false, hiddenShapes: [part('c-w')] });
    const other = row('e', 'extrude', { sceneShapes: [part('e-s')] });
    const shown = withHiddenShapes(sketch, [sketch, entity, other]);
    expect(shown[0].visible).toBe(true);
    expect(shown[1].sceneShapes.map(s => s.shapeId)).toEqual(['c-w']);
    expect(shown[2]).toBe(other);
  });
});

describe('carryShownKeys', () => {
  const at = (line: number, column: number) => ({ filePath: '/ws/model.fluid.js', line, column });
  const sketchAt = (id: string, line: number, column: number) =>
    row(id, 'sketch', { isContainer: true, visible: false, consumedBy: 'e', sourceLocation: at(line, column) });

  it('keeps the eye on a sketch an apply bound to a variable on its line', () => {
    // `sketch(…)` → `const s = sketch(…)`: same line, new column. The sketch's
    // own plane shares its call site and stays out of it.
    const prev = [row('p', 'plane', { internal: true, sourceLocation: at(23, 1) }), sketchAt('s', 23, 1)];
    const next = [row('p2', 'plane', { internal: true, sourceLocation: at(23, 11) }), sketchAt('s2', 23, 11)];
    expect([...carryShownKeys(new Set([sourceLocKey(at(23, 1))]), prev, next)]).toEqual([sourceLocKey(at(23, 11))]);
  });

  it('leaves a key alone when its row did not move or cannot be found', () => {
    const scene = [sketchAt('s', 23, 1)];
    const keys = new Set([sourceLocKey(at(23, 1)), '/ws/other.fluid.js:4:1']);
    expect(carryShownKeys(keys, scene, [sketchAt('s2', 23, 1)])).toEqual(keys);
    // A sketch on another line is not this row.
    const gone = new Set([sourceLocKey(at(23, 1))]);
    expect(carryShownKeys(gone, scene, [sketchAt('s2', 30, 11)])).toEqual(gone);
  });
});

describe('followStatement', () => {
  const FILE = '/ws/tray.fluid.js';
  const at = (line: number, column = 1) => ({ filePath: FILE, line, column });
  const stmt = (type: string, line: number, extra: Partial<SceneObjectRender> = {}) =>
    row(`${type}-${line}`, type, { sourceLocation: at(line), ...extra });
  /** A tab on line 5 and flanges on the lines given, each with its length as its value. */
  const file = (flanges: [line: number, length: number, name?: string][]) => [
    stmt('sketch', 4),
    stmt('tab', 5),
    ...flanges.map(([line, length, name]) => stmt('flange', line, { object: { length }, ...(name ? { name, hasCustomName: true } : {}) })),
  ];

  it('stays on a statement whose values changed, and moves with it when lines are added or removed above', () => {
    const prev = file([[6, 20], [7, 30]]);
    expect(followStatement(at(7), prev, file([[6, 20], [7, 35]]))).toEqual(at(7));
    expect(followStatement(at(7), prev, file([[8, 20], [9, 30]]))).toEqual(at(9));
    // A statement of another type written above it.
    expect(followStatement(at(7), prev, [stmt('sketch', 4), stmt('tab', 5), stmt('hem', 6), stmt('flange', 7, { object: { length: 20 } }), stmt('flange', 8, { object: { length: 30 } })]))
      .toEqual(at(8));
    // Along its own line, as an apply binds it to a variable.
    expect(followStatement(at(7), prev, [...file([[6, 20]]), stmt('flange', 7, { object: { length: 30 }, sourceLocation: at(7, 11) })])).toEqual(at(7, 11));
  });

  it('tells a statement from its neighbours of the same type when one is added or removed: by its name, else by its values', () => {
    const named = file([[6, 20, 'Flange 1'], [7, 20, 'Flange 2']]);
    // A flange written above both; the first one deleted.
    expect(followStatement(at(7), named, file([[6, 20, 'Flange 3'], [7, 20, 'Flange 1'], [8, 20, 'Flange 2']]))).toEqual(at(8));
    expect(followStatement(at(7), named, file([[6, 20, 'Flange 2']]))).toEqual(at(6));
    expect(followStatement(at(6), named, file([[6, 20, 'Flange 2']]))).toBeNull();
    // Unnamed, told by what they are given.
    const plain = file([[6, 20], [7, 30], [8, 40]]);
    expect(followStatement(at(7), plain, file([[6, 20], [7, 40]]))).toBeNull();
    expect(followStatement(at(8), plain, file([[6, 20], [7, 40]]))).toEqual(at(7));
    expect(followStatement(at(7), plain, file([[6, 25], [7, 20], [8, 30], [9, 40]]))).toEqual(at(8));
  });

  it('is null for a statement that is gone, one of another file, and a place where no statement was', () => {
    const prev = file([[6, 20]]);
    expect(followStatement(at(6), prev, file([]))).toBeNull();
    expect(followStatement(at(6), prev, [])).toBeNull();
    expect(followStatement(at(9), prev, prev)).toBeNull();
    expect(followStatement({ ...at(6), filePath: '/ws/other.fluid.js' }, prev, prev)).toBeNull();
    // Never the nearest row of another type on its old line.
    expect(followStatement(at(6), prev, [stmt('sketch', 4), stmt('tab', 5), stmt('hem', 6)])).toBeNull();
  });

  it('follows the feature, not the selection it lists at its own place', () => {
    // flange(20, base.endEdges(0)) renders a `select` row and the flange, both at the flange's place.
    const picked = (line: number, length: number) => [
      stmt('select', line, { id: `select-${line}`, object: {} }),
      stmt('flange', line, { object: { length } }),
    ];
    const prev = [stmt('tab', 5), ...picked(6, 20), ...picked(7, 30)];
    // A flange of 40 written above both: told by their values, which the selections do not have.
    const next = [stmt('tab', 5), ...picked(6, 40), ...picked(7, 20), ...picked(8, 30)];
    expect(followStatement(at(6), prev, next)).toEqual(at(7));
    expect(followStatement(at(7), prev, next)).toEqual(at(8));
    // The first one deleted.
    expect(followStatement(at(6), prev, [stmt('tab', 5), ...picked(6, 30)])).toBeNull();
    expect(followStatement(at(7), prev, [stmt('tab', 5), ...picked(6, 30)])).toEqual(at(6));
    // An object that only serves another's build is no statement either.
    const served = [stmt('plane', 4, { internal: true }), stmt('sketch', 4)];
    expect(followStatement(at(4), served, [stmt('plane', 5, { internal: true }), stmt('sketch', 5)])).toEqual(at(5));
  });

  it('tells two flanges apart though a new neighbour changed what the build derived for both', () => {
    // As the engine lists them: the edge of a flange is shorter once a flange beside it mitres it.
    const flanged = (line: number, length: number, edgeLength: number) =>
      stmt('flange', line, { object: { edges: [{}], length, edgeLength, thickness: 2, rules: { thickness: 2 } } });
    const prev = [stmt('tab', 5), flanged(6, 20, 60), flanged(7, 30, 60)];
    const next = [stmt('tab', 5), flanged(6, 15, 100), flanged(7, 20, 56), flanged(8, 30, 56)];
    expect(followStatement(at(6), prev, next)).toEqual(at(7));
    expect(followStatement(at(7), prev, next)).toEqual(at(8));
    // And back: the new one removed again.
    expect(followStatement(at(8), next, prev)).toEqual(at(7));
    expect(followStatement(at(6), next, prev)).toBeNull();
  });

  it('tells two statements alike in every value apart by what stands between them', () => {
    const flanged = (line: number) => stmt('flange', line, { object: { length: 20 } });
    const prev = [stmt('tab', 5), flanged(6), stmt('sketch', 7), flanged(8)];
    // The first flange deleted: the second is the one after the sketch.
    const next = [stmt('tab', 5), stmt('sketch', 6), flanged(7)];
    expect(followStatement(at(8), prev, next)).toEqual(at(7));
    expect(followStatement(at(6), prev, next)).toBeNull();
    // The second deleted: the first is the one before it.
    expect(followStatement(at(6), prev, [stmt('tab', 5), flanged(6), stmt('sketch', 7)])).toEqual(at(6));
    expect(followStatement(at(8), prev, [stmt('tab', 5), flanged(6), stmt('sketch', 7)])).toBeNull();
  });

  it('leaves out what is drawn inside a sketch: a line added to one does not move the statements', () => {
    const sketched = (line: number, lines: number) => [
      stmt('sketch', line, { id: 'sk' }),
      ...Array.from({ length: lines }, (_, i) => stmt('line', line + 1 + i, { parentId: 'sk' })),
    ];
    const prev = [...sketched(4, 2), stmt('tab', 8), stmt('flange', 9)];
    const next = [...sketched(4, 3), stmt('tab', 9), stmt('flange', 10)];
    expect(followStatement(at(9), prev, next)).toEqual(at(10));
    expect(followStatement(at(5), prev, next)).toBeNull();
  });

  it('reads a repeat as one statement: its copies share its call site', () => {
    const copies = (line: number) => [stmt('repeat-linear', line), row('c1', 'flange', { sourceLocation: at(line), parentId: 'r' }), row('c2', 'flange', { sourceLocation: at(line), parentId: 'r' })];
    const prev = [stmt('tab', 5), stmt('flange', 6), ...copies(7)];
    const next = [stmt('tab', 5), stmt('sketch', 6), stmt('flange', 7), ...copies(8)];
    expect(followStatement(at(7), prev, next)).toEqual(at(8));
  });
});
