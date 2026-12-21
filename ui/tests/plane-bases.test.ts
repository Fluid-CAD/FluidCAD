// The rule that separates a real `plane()` statement's row from the implicit
// plane a `sketch('xy', …)` registers: the sketch's plane object is stamped
// with the SKETCH call's own source location, so its line holds no plane()
// call to reference as a base or open an edit dialog on.
import { describe, it, expect } from 'vitest';
import { collectPlaneOptions, isPlaneStatementRow, planeQuadShapeIds } from '../src/interactive/create-feature/plane-bases';
import type { SceneObjectRender } from '../src/types';

const FILE = '/ws/model.fluid.js';

function row(type: string, line: number | null, over: Partial<SceneObjectRender> = {}): SceneObjectRender {
  return {
    id: `${type}-${line}`,
    name: type,
    type,
    sourceLocation: line === null ? undefined : { filePath: FILE, line, column: 0 },
    ...over,
  } as SceneObjectRender;
}

describe('isPlaneStatementRow', () => {
  it('accepts a plane() statement row', () => {
    const planeRow = row('plane', 3);
    expect(isPlaneStatementRow(planeRow, [planeRow, row('plane', 4), row('sketch', 4)])).toBe(true);
  });

  it('rejects the plane a sketch builds for itself', () => {
    // `sketch('xy', …)` at line 4 registers its plane at that same call site.
    const planeRow = row('plane', 4);
    expect(isPlaneStatementRow(planeRow, [planeRow, row('sketch', 4)])).toBe(false);
  });

  it('rejects a plane written inline in another call, flagged internal', () => {
    // `repeat('mirror', 'yz', …)` at line 7 synthesizes its plane there.
    const planeRow = row('plane', 7, { internal: true });
    expect(isPlaneStatementRow(planeRow, [planeRow, row('mirror', 7)])).toBe(false);
  });

  it('rejects rows that are not planes, or carry no location', () => {
    const scene = [row('plane', 4), row('sketch', 4)];
    expect(isPlaneStatementRow(row('sketch', 4), scene)).toBe(false);
    expect(isPlaneStatementRow(row('plane', null), scene)).toBe(false);
  });
});

describe('collectPlaneOptions', () => {
  it('offers plane() statements and excludes a sketch implicit plane', () => {
    const options = collectPlaneOptions([
      row('plane', 3, { name: 'Datum' }),
      row('plane', 4),
      row('sketch', 4),
      row('extrude', 5),
    ]);
    // Named after its feature: what `.name('Datum')` gave it.
    expect(options).toEqual([{ label: 'Datum', filePath: FILE, line: 3, column: 0 }]);
  });

  it('excludes an internal plane a repeat spelled inline', () => {
    const options = collectPlaneOptions([
      row('plane', 3, { name: 'Plane 1' }),
      row('plane', 7, { internal: true }),
      row('mirror', 7),
    ]);
    expect(options).toEqual([{ label: 'Plane 1', filePath: FILE, line: 3, column: 0 }]);
  });

  it('keeps the last plane object at a statement line — the statement result', () => {
    // A mid plane registers its two inputs before its own result, all at the
    // same call site.
    const options = collectPlaneOptions([
      row('plane', 6, { id: 'input-1' }),
      row('plane', 6, { id: 'input-2' }),
      row('plane', 6, { id: 'result' }),
    ]);
    expect(options).toHaveLength(1);
    expect(options[0].line).toBe(6);
  });
});

describe('planeQuadShapeIds', () => {
  const shapes = (...ids: string[]) =>
    ({ sceneShapes: ids.map(shapeId => ({ shapeId })) }) as Partial<SceneObjectRender>;

  it('returns the statement result quad — the last plane row at the line', () => {
    // A mid plane's two inputs share the call site; only the result's quad
    // should highlight.
    const ids = planeQuadShapeIds({ filePath: FILE, line: 6 }, [
      row('plane', 6, { id: 'input-1', ...shapes('quad-1') }),
      row('plane', 6, { id: 'input-2', ...shapes('quad-2') }),
      row('plane', 6, { id: 'result', ...shapes('quad-3') }),
    ]);
    expect(ids).toEqual(['quad-3']);
  });

  it('skips internal planes and other lines, and tolerates missing shapes', () => {
    expect(planeQuadShapeIds({ filePath: FILE, line: 7 }, [
      row('plane', 7, { internal: true, ...shapes('quad-1') }),
      row('plane', 3, shapes('quad-2')),
    ])).toEqual([]);
    expect(planeQuadShapeIds({ filePath: FILE, line: 3 }, [row('plane', 3)])).toEqual([]);
  });
});

// A plane a feature used is consumed for display only: its row carries the
// consumer and the hidden quad, and the plane picker offers it again, named
// after that consumer, with the hidden quad as its highlight target.
describe('a used plane', () => {
  const quad = { shapeId: 'p3-q', shapeType: 'face', isMetaShape: true, isGuide: false, meshes: [{}] } as any;
  const used = row('plane', 3, { name: 'Plane 1', visible: false, sceneShapes: [], hiddenShapes: [quad], consumedBy: 'sketch-5' });
  const consumer = row('sketch', 5, { name: 'Sketch' });
  const scene = [used, consumer];

  it('is offered named after its consumer', () => {
    const options = collectPlaneOptions(scene);
    expect(options).toHaveLength(1);
    expect(options[0].label).toBe('Plane 1 · used by Sketch');
    expect(options[0].consumer).toBe('Sketch');
  });

  it('highlights its hidden quad', () => {
    expect(planeQuadShapeIds({ filePath: FILE, line: 3 }, scene)).toEqual(['p3-q']);
  });
});

