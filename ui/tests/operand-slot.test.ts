// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OperandSlotControl, type OperandKind } from '../src/interactive/create-feature/operand-slot';
import type { SceneObjectPart, SceneObjectRender, ShapeType, SubSelection } from '../src/types';

// A dialog row that collects curves or surfaces. What a click means is the
// same in every tool: standalone construction geometry — a curve object, a
// sketch, a surface — is taken whole and written as its variable; geometry
// on a solid is taken piece by piece and written as a selector. Which rows
// are curve objects and which hold a surface is read off what they hold.

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

const FILE = '/ws/m.fluid.js';
const MESH = [{ vertices: [0, 0, 0, 1, 0, 0], normals: [], indices: [0, 1] }];

function shape(shapeId: string, shapeType: ShapeType, extra: Partial<SceneObjectPart> = {}): SceneObjectPart {
  return { shapeId, shapeType, meshes: MESH, ...extra };
}

function row(r: Partial<SceneObjectRender> & { id: string }, line: number): SceneObjectRender {
  return { sourceLocation: { filePath: FILE, line, column: 0 }, sceneShapes: [], ownShapes: [], ...r };
}

/**
 * A sketch with one drawn curve, a block, a helix, a copied rail (a curve
 * that is no helix), a lofted surface, and a mirror holding a surface beside
 * a solid and a curve. `mint` re-mints the shape ids, as a render does.
 */
function scene(mint = ''): SceneObjectRender[] {
  const id = (name: string) => `${name}${mint}`;
  return [
    row({ id: 'sk', type: 'sketch', name: 'Sketch 1', isContainer: true }, 2),
    row({ id: 'ring', type: 'offset', parentId: 'sk', sceneShapes: [shape(id('ring-wire'), 'edge')] }, 3),
    row({ id: 'block', type: 'extrude', name: 'Extrude 1', sceneShapes: [shape(id('block-solid'), 'solid')] }, 5),
    row({ id: 'coil', type: 'helix', name: 'Helix 1', sceneShapes: [shape(id('coil-edge'), 'edge')] }, 6),
    row({ id: 'rail', type: 'copy-linear', name: 'Copy 1', sceneShapes: [shape(id('rail-wire'), 'wire')] }, 7),
    row({ id: 'skin', type: 'loft', name: 'Loft 1', sceneShapes: [shape(id('skin-surface'), 'surface', { faceVertices: [[0]] })] }, 8),
    row({
      id: 'twin', type: 'mirror', name: 'Mirror 1',
      sceneShapes: [shape(id('twin-surface'), 'surface'), shape(id('twin-solid'), 'solid'), shape(id('twin-trace'), 'wire')],
    }, 9),
    row({ id: 'datum', type: 'plane', name: 'Plane 1', sceneShapes: [shape(id('datum-quad'), 'face', { isMetaShape: true })] }, 10),
  ];
}

const rowOf = (id: string, objects = scene()) => objects.find(o => o.id === id)!;
const edge = (index = 0): SubSelection => ({ type: 'edge', index });
const face = (index = 0): SubSelection => ({ type: 'face', index });

function mount(kind: OperandKind, multiple = true, ordered = false, lastSelection = false) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const control = new OperandSlotControl(host, {
    kind,
    label: kind === 'curve' ? 'Curves' : 'Surfaces',
    prompt: kind === 'curve' ? 'Pick curves or edges' : 'Pick surfaces or faces',
    multiple,
    ordered,
    lastSelection,
  });
  control.setScene(scene());
  const chips = () => [...host.querySelectorAll<HTMLElement>('span.truncate[title]')].map(el => el.textContent);
  const text = () => host.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  const remove = (index: number) =>
    host.querySelectorAll<HTMLButtonElement>('button[title="Remove this selection"]')[index].click();
  /** The picks as Apply reads them: an object by its row id, an entity and one curve's edges as they are, an ordered list's kept element by its place. */
  const sent = () => {
    const picks = control.picks();
    return 'keep' in picks ? 'keep' : picks.picks.map((pick) => {
      if (pick.kind === 'kept') {
        return `kept:${pick.sourceIndex}`;
      }
      if (pick.kind === 'edges') {
        return pick;
      }
      return pick.kind === 'object' ? pick.row.id : pick.entity;
    });
  };
  return { host, control, chips, text, remove, sent };
}

describe('OperandSlotControl — a curve row', () => {
  it('arms edges and sketch wires', () => {
    const { control, text } = mount('curve');
    expect(control.channels()).toMatchObject({ pickFilter: 'edge', sketchWires: true, axes: false, planes: false, connectors: false });
    expect(text()).toContain('Pick curves or edges');
  });

  it('takes the whole helix for a click on its edge, and the edge for a click on a solid\'s', () => {
    const { control, chips, sent } = mount('curve');
    expect(control.takeClick('coil-edge', edge())).toBe('taken');
    expect(control.takeClick('block-solid', edge(4))).toBe('taken');

    expect(chips()).toEqual(['Helix 1', 'Edge · Extrude 1']);
    expect(sent()).toEqual(['coil', { shapeId: 'block-solid', sub: { type: 'edge', index: 4 } }]);
    const picks = control.picks();
    expect('keep' in picks).toBe(false);
    if (!('keep' in picks)) {
      expect(picks.objects.map(o => o.id)).toEqual(['coil']);
      expect(picks.entities).toEqual([{ shapeId: 'block-solid', sub: { type: 'edge', index: 4 } }]);
    }
  });

  it('takes any curve object whole, whatever made it, from whichever of its edges', () => {
    const { control, sent } = mount('curve');
    expect(control.takeClick('rail-wire', edge(3))).toBe('taken');
    expect(sent()).toEqual(['rail']);
    // Another edge of the same object is the same pick: it comes back off.
    expect(control.takeClick('rail-wire', edge(1))).toBe('taken');
    expect(sent()).toEqual([]);
  });

  it('takes an edge of a surface as that edge', () => {
    const { control, sent } = mount('curve');
    expect(control.takeClick('skin-surface', edge(2))).toBe('taken');
    expect(sent()).toEqual([{ shapeId: 'skin-surface', sub: { type: 'edge', index: 2 } }]);
  });

  it('takes a sketch whole from its wire', () => {
    const { control, chips, sent } = mount('curve');
    expect(control.takeClick('ring-wire', { type: 'sketch', index: 0 })).toBe('taken');
    expect(chips()).toEqual(['Sketch 1']);
    expect(sent()).toEqual(['sk']);
  });

  it('takes the timeline row of a sketch or a curve object, and no other', () => {
    const { control, sent } = mount('curve');
    expect(control.takeRow(rowOf('coil'))).toBe('taken');
    expect(control.takeRow(rowOf('sk'))).toBe('taken');
    // A sketch's entity row stands for its sketch: the same pick, taken back off.
    expect(control.takeRow(rowOf('ring'))).toBe('taken');
    expect(sent()).toEqual(['coil']);

    expect(control.takeRow(rowOf('block'))).toBe('ignored');
    expect(control.takeRow(rowOf('skin'))).toBe('ignored');
    expect(control.takeRow(rowOf('datum'))).toBe('ignored');
    expect(sent()).toEqual(['coil']);
  });

  it('ignores a face', () => {
    const { control, sent } = mount('curve');
    expect(control.takeClick('block-solid', face(1))).toBe('ignored');
    expect(sent()).toEqual([]);
  });

  it('lights a curve object\'s wires and a picked edge', () => {
    const { control } = mount('curve');
    control.takeClick('rail-wire', edge());
    control.takeClick('ring-wire', { type: 'sketch', index: 0 });
    control.takeClick('block-solid', edge(4));
    expect(control.highlight()).toEqual({
      entities: [{ shapeId: 'block-solid', sub: { type: 'edge', index: 4 } }],
      wireIds: ['rail-wire', 'ring-wire'],
      shapeIds: [],
    });
  });
});

describe('OperandSlotControl — one curve of a curve object', () => {
  /** An intersection `ic` of two curves: a closed loop of one edge and an open run of two. */
  const ic = (mint = '') => row({
    id: 'ic', type: 'intersect', name: 'Intersection Curve 1',
    sceneShapes: [
      shape(`ic-loop${mint}`, 'wire', { meshes: [{ ...MESH[0], edgeIndex: 0 }] }),
      shape(`ic-run${mint}`, 'wire', { meshes: [{ ...MESH[0], edgeIndex: 0 }, { ...MESH[0], edgeIndex: 1 }] }),
    ],
  }, 12);
  const RUN = { kind: 'edges', shapeId: 'ic-run', indices: [0, 1] };
  const LOOP = { kind: 'edges', shapeId: 'ic-loop', indices: [0] };
  /** The scene with `ic`'s two curves the only ones labelled "Curve": the rail and the mirror's trace left out. */
  const curves = (mint = '') => [...scene(mint).filter(o => o.id !== 'rail' && o.id !== 'twin'), ic(mint)];

  function withCurves(multiple = true) {
    const rig = mount('curve', multiple);
    rig.control.setScene(curves());
    return rig;
  }

  it('takes the curve the edge lies on as one pick, its chip named after the curve and the object, sent as that curve\'s edges', () => {
    const { control, chips, sent } = withCurves();
    expect(control.takeClick('ic-run', edge(1))).toBe('taken');
    expect(chips()).toEqual(['Curve 2 · Intersection Curve 1']);
    expect(sent()).toEqual([RUN]);
    // Only that curve lights.
    expect(control.highlight()).toEqual({ entities: [], wireIds: ['ic-run'], shapeIds: [] });

    // The other curve is a pick of its own; the same curve again comes back off.
    expect(control.takeClick('ic-loop', edge(0))).toBe('taken');
    expect(sent()).toEqual([RUN, LOOP]);
    expect(control.takeClick('ic-run', edge(0))).toBe('taken');
    expect(sent()).toEqual([LOOP]);
  });

  it('names the curve after the object\'s variable', async () => {
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(init.body as string);
      return { ok: true, json: async () => ({ names: body.lines.map((line: number) => line === 12 ? 'ic' : null) }) };
    }));
    const { control, chips } = withCurves();
    await new Promise(resolve => setTimeout(resolve, 0));
    control.takeClick('ic-run', edge(0));
    expect(chips()).toEqual(['Curve 2 · Intersection Curve 1']);
  });

  it('grows a curve to the whole object on a double-click, in the place of its curves, and a curve takes the whole object\'s place', async () => {
    const { control, chips, sent } = withCurves();
    control.takeClick('ic-loop', edge(0));
    control.takeClick('ic-run', edge(0));
    expect(await control.takeDoubleClick('ic-run', edge(0))).toBe('taken');
    expect(chips()).toEqual(['Intersection Curve 1']);
    expect(sent()).toEqual(['ic']);
    expect(control.highlight().wireIds).toEqual(['ic-loop', 'ic-run']);

    control.takeClick('ic-loop', edge(0));
    expect(sent()).toEqual([LOOP]);
  });

  it('takes the object\'s timeline row whole', () => {
    const { control, sent } = withCurves();
    control.takeClick('ic-run', edge(1));
    expect(control.takeRow(ic())).toBe('taken');
    expect(sent()).toEqual(['ic']);
  });

  it('takes an edge of the selection made before the dialog as the curve it lies on', () => {
    const { control, sent } = withCurves();
    expect(control.takeSelection([{ shapeId: 'ic-run', sub: edge(1) }])).toEqual({ held: true, left: [] });
    expect(sent()).toEqual([RUN]);
  });

  it('re-finds the curve after a render by its place among the object\'s curves', () => {
    const { control, sent } = withCurves();
    control.takeClick('ic-run', edge(1));
    expect(control.setScene(curves('-2'))).toBe(false);
    expect(sent()).toEqual([{ ...RUN, shapeId: 'ic-run-2' }]);
  });
});

describe('OperandSlotControl — a surface row', () => {
  it('arms faces only', () => {
    const { control } = mount('surface');
    expect(control.channels()).toMatchObject({ pickFilter: 'face', sketchWires: false });
  });

  it('takes a surface whose one face is the whole of its statement as the statement, and a face of a solid as that face', () => {
    const { control, chips, sent } = mount('surface');
    expect(control.takeClick('skin-surface', face(2))).toBe('taken');
    expect(control.takeClick('block-solid', face(5))).toBe('taken');

    expect(chips()).toEqual(['Loft 1', 'Face · Extrude 1']);
    expect(sent()).toEqual(['skin', { shapeId: 'block-solid', sub: { type: 'face', index: 5 } }]);
  });

  it('takes a face of an object holding more than that surface as the face, of its surface or of its solid', () => {
    const { control, sent } = mount('surface');
    expect(control.takeClick('twin-surface', face(0))).toBe('taken');
    expect(control.takeClick('twin-solid', face(1))).toBe('taken');
    expect(sent()).toEqual([{ shapeId: 'twin-surface', sub: { type: 'face', index: 0 } }, { shapeId: 'twin-solid', sub: { type: 'face', index: 1 } }]);
  });

  it('takes a face of a surface of several faces as that face, which a double-click or a group grows', () => {
    const { control, chips, sent } = mount('surface');
    const tube = row({ id: 'tube', type: 'revolve', name: 'Revolve 1', sceneShapes: [shape('tube-surface', 'surface', { faceVertices: [[0], [1], [2]] })] }, 11);
    control.setScene([...scene(), tube]);
    expect(control.takeClick('tube-surface', face(1))).toBe('taken');
    expect(chips()).toEqual(['Face · Revolve 1']);
    expect(sent()).toEqual([{ shapeId: 'tube-surface', sub: { type: 'face', index: 1 } }]);
    expect(control.highlight()).toEqual({ entities: [{ shapeId: 'tube-surface', sub: { type: 'face', index: 1 } }], wireIds: [], shapeIds: [] });
    expect(control.expands('tube-surface', face(1))).toBe(true);
    // The surface whose face is all of it is whole already.
    expect(control.expands('skin-surface', face(0))).toBe(false);
    // Its timeline row is the whole surface.
    expect(control.takeRow(tube)).toBe('taken');
    expect(sent()).toEqual([{ shapeId: 'tube-surface', sub: { type: 'face', index: 1 } }, 'tube']);
  });

  it('takes the timeline row of an object holding a surface, and no other', () => {
    const { control, sent } = mount('surface');
    expect(control.takeRow(rowOf('skin'))).toBe('taken');
    expect(control.takeRow(rowOf('twin'))).toBe('taken');
    expect(control.takeRow(rowOf('block'))).toBe('ignored');
    expect(control.takeRow(rowOf('coil'))).toBe('ignored');
    expect(control.takeRow(rowOf('sk'))).toBe('ignored');
    expect(sent()).toEqual(['skin', 'twin']);
  });

  it('ignores an edge', () => {
    const { control, sent } = mount('surface');
    expect(control.takeClick('skin-surface', edge(0))).toBe('ignored');
    expect(sent()).toEqual([]);
  });

  it('names a surface after its feature, with no lookup of the variable it is bound to', async () => {
    const asked: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      asked.push(String(url));
      return { ok: true, json: async () => ({}) };
    }));
    const { control, chips } = mount('surface');
    await new Promise(resolve => setTimeout(resolve, 0));

    control.takeClick('skin-surface', face(0));
    control.takeRow(rowOf('twin'));
    expect(chips()).toEqual(['Loft 1', 'Mirror 1']);
    expect(asked).toEqual([]);
  });

  it('lights every body and curve a whole object holds', () => {
    const { control } = mount('surface');
    control.takeRow(rowOf('twin'));
    control.takeClick('block-solid', face(5));
    expect(control.highlight()).toEqual({
      entities: [{ shapeId: 'block-solid', sub: { type: 'face', index: 5 } }],
      wireIds: [],
      shapeIds: ['twin-surface', 'twin-solid', 'twin-trace'],
    });
  });
});

describe('OperandSlotControl — the slot', () => {
  it('a single slot swaps a new pick in, and the chip\'s ✕ empties it', () => {
    const { control, chips, text, remove, sent } = mount('curve', false);
    const changes: number[] = [];
    control.onChange = () => changes.push(1);

    control.takeClick('coil-edge', edge());
    control.takeClick('rail-wire', edge());
    expect(chips()).toEqual(['Copy 1']);
    expect(sent()).toEqual(['rail']);
    // Picks routed in fire nothing: the service that routed them repaints.
    expect(changes).toEqual([]);

    remove(0);
    expect(sent()).toEqual([]);
    expect(changes).toEqual([1]);
    expect(text()).toContain('Pick curves or edges');
  });

  it('a click on the slot arms it', () => {
    const { host, control } = mount('curve');
    let armed = 0;
    control.onArm = () => { armed++; };
    host.click();
    expect(armed).toBe(1);
  });

  it('re-finds whole objects after a render and drops the entities it minted', () => {
    const { control, sent } = mount('curve');
    control.takeClick('coil-edge', edge());
    control.takeClick('block-solid', edge(4));

    expect(control.setScene(scene('-2'))).toBe(true);
    expect(sent()).toEqual(['coil']);
    expect(control.highlight().wireIds).toEqual(['coil-edge-2']);

    // A statement the scene no longer holds drops with it.
    expect(control.setScene(scene('-3').filter(o => o.id !== 'coil'))).toBe(true);
    expect(sent()).toEqual([]);
    expect(control.setScene(scene('-4'))).toBe(false);
  });

  it('refuses a sketch with nothing drawn in it', () => {
    const { control, sent } = mount('curve');
    const empty = row({ id: 'blank', type: 'sketch', name: 'Sketch 2', isContainer: true }, 20);
    control.setScene([...scene(), empty]);
    expect(control.takeRow(empty)).toEqual({ message: 'Nothing is drawn in "Sketch 2" yet.' });
    expect(sent()).toEqual([]);
  });
});

describe('OperandSlotControl — an edit', () => {
  const statement = (line: number) => ({ kind: 'sketch' as const, filePath: FILE, line, column: 0 });

  it('opens on the statement\'s own argument, kept as written', () => {
    const { control, chips, sent } = mount('curve');
    control.seedKeep(['spring', 'rail'], [statement(6), statement(7)]);
    expect(chips()).toEqual(['Helix 1', 'Copy 1']);
    expect(sent()).toBe('keep');
    // The kept chips light what they resolved to.
    expect(control.highlight().wireIds).toEqual(['coil-edge', 'rail-wire']);
  });

  it('a pick replaces a kept argument it cannot start from', () => {
    const { control, chips, remove, sent } = mount('curve');
    control.seedKeep(['pickPath(a, b)'], [{ kind: 'opaque' }]);
    expect(chips()).toEqual(['pickPath(a, b)']);

    control.takeClick('coil-edge', edge());
    expect(chips()).toEqual(['Helix 1']);
    expect(sent()).toEqual(['coil']);

    // Removing the pick leaves the list empty: what was cleared is not filled in again.
    remove(0);
    expect(chips()).toEqual([]);
    expect(sent()).toEqual([]);
  });

  it('a single slot\'s pick replaces its kept chip', () => {
    const { control, chips, sent } = mount('surface', false);
    control.seedKeep(['skin'], [statement(8)]);
    expect(chips()).toEqual(['Loft 1']);

    control.takeRow(rowOf('twin'));
    expect(chips()).toEqual(['Mirror 1']);
    expect(sent()).toEqual(['twin']);
    // Picking it again undoes the pick.
    control.takeRow(rowOf('twin'));
    expect(sent()).toBe('keep');
  });

  it('a list whose kept elements all resolved starts its picks from them', () => {
    const { control, chips, sent } = mount('curve');
    control.seedKeep(
      ['spring', 'select(edge().onPlane("xy"))'],
      [statement(6), { kind: 'entities', entities: [{ shapeId: 'block-solid', sub: { type: 'edge', index: 4 } }] }],
    );

    // One more: the statement's own stay, as picks.
    control.takeClick('rail-wire', edge());
    expect(chips()).toEqual(['Helix 1', 'Edge · Extrude 1', 'Copy 1']);
    expect(sent()).toEqual(['coil', { shapeId: 'block-solid', sub: { type: 'edge', index: 4 } }, 'rail']);

    // A click on one the statement has takes it off.
    control.takeClick('coil-edge', edge());
    expect(sent()).toEqual([{ shapeId: 'block-solid', sub: { type: 'edge', index: 4 } }, 'rail']);
  });

  it('takes what the engine resolved the kept argument to, once it answers, without dropping the row\'s picks', () => {
    const { control, sent } = mount('surface');
    const blockFace = { shapeId: 'block-solid', sub: { type: 'face' as const, index: 5 } };
    control.seedKeep(['skin', 'e.sideFaces()']);
    expect(control.highlight()).toEqual({ entities: [], wireIds: [], shapeIds: [] });

    control.setKeepRefs([statement(8), { kind: 'entities', entities: [blockFace] }]);
    expect(sent()).toBe('keep');
    expect(control.highlight()).toEqual({ entities: [blockFace], wireIds: [], shapeIds: ['skin-surface'] });

    // Every element resolved now: a pick adds to them.
    control.takeRow(rowOf('twin'));
    expect(sent()).toEqual(['skin', blockFace, 'twin']);

    // A later answer leaves what the row holds alone.
    control.setKeepRefs([{ kind: 'opaque' }, { kind: 'opaque' }]);
    expect(sent()).toEqual(['skin', blockFace, 'twin']);
  });

  it('a fresh create forgets the kept argument', () => {
    const { control, chips, sent } = mount('curve');
    control.seedKeep(['spring'], [statement(6)]);
    control.reset();
    expect(chips()).toEqual([]);
    expect(sent()).toEqual([]);
  });
});

describe('OperandSlotControl — an ordered list', () => {
  const statement = (line: number) => ({ kind: 'sketch' as const, filePath: FILE, line, column: 0 });
  const blockEdge = (index: number) => ({ shapeId: 'block-solid', sub: { type: 'edge' as const, index } });
  const TEXTS = ['block.endEdges()', 'spring', 'tail'];
  /** The statement's pieces as the engine resolved them: two edges of the block, the helix, the sketch. */
  const REFS = [{ kind: 'entities' as const, entities: [blockEdge(4), blockEdge(5)] }, statement(6), statement(2)];
  const ordered = () => mount('curve', true, true);

  it('collects picks in pick order in create mode, as any list does', () => {
    const { control, chips, sent } = ordered();
    control.takeClick('block-solid', edge(4));
    control.takeClick('coil-edge', edge());
    control.takeClick('ring-wire', { type: 'sketch', index: 0 });
    expect(chips()).toEqual(['Edge · Extrude 1', 'Helix 1', 'Sketch 1']);
    expect(sent()).toEqual([blockEdge(4), 'coil', 'sk']);
  });

  it('opens an edit on one chip per element, read and lit as the engine resolved it, kept by its place', () => {
    const { control, chips, sent, host } = ordered();
    control.seedKeep(TEXTS, REFS);
    // Each reads as a pick of the same thing would, the element as written its tooltip.
    expect(chips()).toEqual(['2 edges · Extrude 1', 'Helix 1', 'Sketch 1']);
    expect(Array.from(host.querySelectorAll<HTMLElement>('.truncate'), label => label.title)).toEqual(TEXTS);
    // Every element is there, kept, in the statement's order: nothing to rewrite.
    expect(sent()).toBe('keep');
    // Each chip can be taken out on its own.
    expect(host.querySelectorAll('button[title="Remove this selection"]')).toHaveLength(3);
    expect(control.highlight()).toEqual({
      entities: [blockEdge(4), blockEdge(5)], wireIds: ['coil-edge', 'ring-wire'], shapeIds: [],
    });
  });

  it('keeps the chips left alone by their place when one is taken out, and adds a new pick after them', () => {
    const { control, chips, remove, sent } = ordered();
    control.seedKeep(TEXTS, REFS);
    remove(0);
    expect(chips()).toEqual(['Helix 1', 'Sketch 1']);
    expect(sent()).toEqual(['kept:1', 'kept:2']);

    control.takeClick('rail-wire', edge());
    control.takeClick('block-solid', edge(7));
    expect(chips()).toEqual(['Helix 1', 'Sketch 1', 'Copy 1', 'Edge · Extrude 1']);
    // The kept ones are never turned into picks: they go back as written.
    expect(sent()).toEqual(['kept:1', 'kept:2', 'rail', blockEdge(7)]);
    const picks = control.picks();
    if (!('keep' in picks)) {
      expect(picks.picks[0]).toEqual({ kind: 'kept', sourceIndex: 1, ref: statement(6) });
      expect(picks.objects.map(o => o.id)).toEqual(['rail']);
      expect(picks.entities).toEqual([blockEdge(7)]);
    }
  });

  it('keeps an element that resolved to several edges one chip, and takes it off whole by a click on one of them', () => {
    const { control, chips, sent } = ordered();
    control.seedKeep(TEXTS, REFS);
    control.takeClick('block-solid', edge(5));
    expect(chips()).toEqual(['Helix 1', 'Sketch 1']);
    expect(sent()).toEqual(['kept:1', 'kept:2']);
    // The same click again is a new pick of that one edge, after the others.
    control.takeClick('block-solid', edge(5));
    expect(chips()).toEqual(['Helix 1', 'Sketch 1', 'Edge · Extrude 1']);
    expect(sent()).toEqual(['kept:1', 'kept:2', blockEdge(5)]);
  });

  it('takes a kept element off by a click on the object it names, and puts it back as written, at the end, by the next', () => {
    const { control, chips, sent } = ordered();
    control.seedKeep(TEXTS, REFS);
    control.takeClick('coil-edge', edge());
    expect(chips()).toEqual(['2 edges · Extrude 1', 'Sketch 1']);
    control.takeClick('coil-edge', edge());
    // Still the statement's own element, not a pick of the helix: it is written back as it was.
    expect(chips()).toEqual(['2 edges · Extrude 1', 'Sketch 1', 'Helix 1']);
    // The same pieces in another order are not the statement's own list.
    expect(sent()).toEqual(['kept:0', 'kept:2', 'kept:1']);
  });

  it('puts a new pick between two kept elements: the later one out, the new one in, the later one back', () => {
    const { control, chips, remove, sent } = ordered();
    control.seedKeep(TEXTS, REFS);
    remove(2);
    control.takeClick('rail-wire', edge());
    control.takeRow(rowOf('sk'));
    expect(chips()).toEqual(['2 edges · Extrude 1', 'Helix 1', 'Copy 1', 'Sketch 1']);
    expect(sent()).toEqual(['kept:0', 'kept:1', 'rail', 'kept:2']);

    // Back in the statement's order with nothing else, it is the statement's own list again.
    remove(2);
    remove(2);
    control.takeClick('ring-wire', { type: 'sketch', index: 0 });
    expect(sent()).toBe('keep');
  });

  it('leaves a group\'s members a kept element already holds where they are', () => {
    const { control, sent } = ordered();
    control.seedKeep(TEXTS, REFS);
    expect(control.takeMembers([blockEdge(4), blockEdge(5)])).toBe('ignored');
    expect(sent()).toBe('keep');
    expect(control.takeMembers([blockEdge(5), blockEdge(6)])).toBe('taken');
    expect(sent()).toEqual(['kept:0', 'kept:1', 'kept:2', blockEdge(6)]);
  });

  it('stays empty once every chip is out', () => {
    const { control, chips, remove, sent } = ordered();
    control.seedKeep(TEXTS, REFS);
    remove(2);
    remove(1);
    remove(0);
    expect(chips()).toEqual([]);
    expect(sent()).toEqual([]);
  });

  it('holds its kept chips through a render that drops the new edges, and through the engine\'s late answer', () => {
    const { control, chips, sent } = ordered();
    // The engine has not answered yet: the chips read as written and light nothing.
    control.seedKeep(TEXTS);
    expect(chips()).toEqual(TEXTS);
    expect(control.highlight()).toEqual({ entities: [], wireIds: [], shapeIds: [] });
    control.takeClick('block-solid', edge(7));
    expect(sent()).toEqual(['kept:0', 'kept:1', 'kept:2', blockEdge(7)]);

    control.setKeepRefs(REFS);
    expect(sent()).toEqual(['kept:0', 'kept:1', 'kept:2', blockEdge(7)]);
    expect(control.highlight().wireIds).toEqual(['coil-edge', 'ring-wire']);

    // A render re-mints the ids: the picked edge drops, the statement's own
    // stay — the statements re-found, the edges as written until the engine
    // answers for this scene.
    expect(control.setScene(scene('-2'))).toBe(true);
    expect(chips()).toEqual(['block.endEdges()', 'Helix 1', 'Sketch 1']);
    expect(sent()).toBe('keep');
  });
});

describe('OperandSlotControl — a statement that names none of the row\'s operands', () => {
  const blockFace = (index: number) => ({ shapeId: 'block-solid', sub: { type: 'face' as const, index } });
  /** The selection the statement takes, as the engine resolved it: two faces of the block. */
  const SELECTION = { kind: 'entities' as const, entities: [blockFace(1), blockFace(2)] };
  const offsetFaces = () => mount('surface', true, true, true);

  it('opens on "Last selection", kept, lit as the selection once the engine answers', () => {
    const { control, chips, sent, host } = offsetFaces();
    control.seedKeep([]);
    expect(chips()).toEqual(['Last selection']);
    expect(host.querySelector('span.truncate[title]')!.getAttribute('title')).toContain('Not written in the statement');
    expect(sent()).toBe('keep');
    expect(control.highlight()).toEqual({ entities: [], wireIds: [], shapeIds: [] });
    control.setKeepRefs([SELECTION]);
    expect(control.highlight().entities).toEqual([blockFace(1), blockFace(2)]);
    expect(sent()).toBe('keep');
  });

  it('starts a pick from the selection, adding to it or taking a face of it off, each a face of its own', () => {
    const { control, chips, sent } = offsetFaces();
    control.seedKeep([], [SELECTION]);
    control.takeClick('block-solid', face(3));
    expect(chips()).toEqual(['Face · Extrude 1', 'Face · Extrude 1', 'Face · Extrude 1']);
    expect(sent()).toEqual([blockFace(1), blockFace(2), blockFace(3)]);

    control.seedKeep([], [SELECTION]);
    control.takeClick('block-solid', face(1));
    expect(sent()).toEqual([blockFace(2)]);
    // Picked again, the face is a pick, not an element of the statement put back.
    control.takeClick('block-solid', face(1));
    expect(sent()).toEqual([blockFace(2), blockFace(1)]);
  });

  it('empties on its ✕, and goes back to the selection when a render drops the picks', () => {
    const { control, chips, remove, sent } = offsetFaces();
    control.seedKeep([], [SELECTION]);
    remove(0);
    expect(chips()).toEqual([]);
    expect(sent()).toEqual([]);

    control.seedKeep([], [SELECTION]);
    control.takeClick('block-solid', face(3));
    expect(control.setScene(scene('-2'))).toBe(true);
    expect(chips()).toEqual(['Last selection']);
    expect(sent()).toBe('keep');
  });

  it('keeps the elements of a statement that names them by their place, and a row without it shows nothing for none', () => {
    const named = offsetFaces();
    named.control.seedKeep(['block.sideFaces()'], [SELECTION]);
    expect(named.chips()).toEqual(['2 faces · Extrude 1']);
    named.control.takeClick('block-solid', face(3));
    expect(named.sent()).toEqual(['kept:0', blockFace(3)]);

    const plain = mount('surface', true, true);
    plain.control.seedKeep([]);
    expect(plain.chips()).toEqual([]);
    expect(plain.sent()).toBe('keep');
  });
});

describe('OperandSlotControl — a row of guides and a row of faces only', () => {
  /** A row with the options a fill's Guides (`vertices`) or Adjacent faces (`facesOnly`) declares. */
  function row(kind: OperandKind, opts: { vertices?: boolean; facesOnly?: boolean }) {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const control = new OperandSlotControl(host, { kind, label: 'Row', prompt: 'Pick', multiple: true, ...opts });
    control.setScene(scene());
    const chips = () => [...host.querySelectorAll<HTMLElement>('span.truncate[title]')].map(el => el.textContent);
    const held = () => {
      const picks = control.picks();
      return 'keep' in picks ? 'keep' : picks.picks.map(pick => pick.kind === 'object' ? pick.row.id : pick.kind);
    };
    return { control, chips, held };
  }
  const vertex = (index = 0): SubSelection => ({ type: 'vertex', index, position: { x: 0, y: 0, z: 0 } });

  it('takes a vertex as itself beside the curves, with the vertex dots on, where a plain curve row takes none', () => {
    const guides = row('curve', { vertices: true });
    expect(guides.control.channels()).toMatchObject({ pickFilter: 'edge', sketchWires: true, vertices: true });
    expect(guides.control.takes('vertex')).toBe(true);
    expect(guides.control.takeClick('block-solid', vertex(3))).toBe('taken');
    expect(guides.control.takeClick('coil-edge', edge())).toBe('taken');
    expect(guides.chips()).toEqual(['Vertex · Extrude 1', 'Helix 1']);
    expect(guides.control.highlight().entities).toEqual([{ shapeId: 'block-solid', sub: vertex(3) }]);
    // A vertex grows nothing, and the same vertex again comes back off.
    expect(guides.control.expands('block-solid', vertex(3))).toBe(false);
    expect(guides.control.takeClick('block-solid', vertex(3))).toBe('taken');
    expect(guides.chips()).toEqual(['Helix 1']);
    // A kept guide the engine resolved to a vertex stands as that vertex.
    guides.control.seedKeep(['corner'], [{ kind: 'entities', entities: [{ shapeId: 'block-solid', sub: { type: 'vertex', index: 2 } }] }]);
    expect(guides.control.highlight().entities).toEqual([{ shapeId: 'block-solid', sub: { type: 'vertex', index: 2 } }]);

    const plain = mount('curve');
    expect(plain.control.channels().vertices).toBe(false);
    expect(plain.control.takes('vertex')).toBe(false);
    expect(plain.control.takeClick('block-solid', vertex(3))).toBe('ignored');
  });

  it('takes every face as that face, a surface\'s too, and no timeline row, in a row of faces only', () => {
    const faces = row('surface', { facesOnly: true });
    expect(faces.control.channels()).toMatchObject({ pickFilter: 'face', sketchWires: false });
    expect(faces.control.takeClick('skin-surface', face(0))).toBe('taken');
    expect(faces.control.takeClick('block-solid', face(2))).toBe('taken');
    expect(faces.chips()).toEqual(['Face · Loft 1', 'Face · Extrude 1']);
    expect(faces.held()).toEqual(['entity', 'entity']);
    // A surface's face grows by a double-click or a group, as a solid's does.
    expect(faces.control.expands('skin-surface', face(0))).toBe(true);
    expect(faces.control.takeRow(rowOf('skin'))).toBe('ignored');
    expect(faces.control.rowRefusal).toBe('is not a face — pick faces in the viewport.');
    // A surface the statement names whole is still what its kept chip stands for.
    faces.control.seedKeep(['skin'], [{ kind: 'sketch', filePath: FILE, line: 8, column: 0 }]);
    expect(faces.control.highlight().shapeIds).toEqual(['skin-surface']);

    const plain = mount('surface');
    expect(plain.control.takeClick('skin-surface', face(0))).toBe('taken');
    expect(plain.chips()).toEqual(['Loft 1']);
    expect(plain.control.rowRefusal).toContain('holds no surface');
    expect(mount('curve').control.rowRefusal).toContain('holds no curve');
  });
});

describe('OperandSlotControl — a row of sketch edges', () => {
  /** A line of a sketch as the scene draws it, from `a` to `b`. */
  const drawn = (id: string, line: number, a: [number, number], b: [number, number], name = 'Line'): SceneObjectRender => row({
    id, type: 'line', name, parentId: 'outline',
    sceneShapes: [{ shapeId: `${id}-wire`, shapeType: 'edge', meshes: [{ vertices: [a[0], a[1], 0, b[0], b[1], 0], normals: [], indices: [0, 1] }] }],
  }, line);

  /** A sketch of three lines end to end, a fourth apart from them, and a block. */
  const sketched = (): SceneObjectRender[] => [
    row({ id: 'outline', type: 'sketch', name: 'Sketch 1', isContainer: true }, 2),
    drawn('a', 3, [0, 0], [20, 0]),
    drawn('b', 4, [20, 0], [20, 10]),
    drawn('c', 5, [20, 10], [0, 10]),
    drawn('apart', 6, [40, 0], [50, 0]),
    // A rectangle: one statement of four edges, none of which the sketch can name on its own.
    row({ id: 'frame', type: 'rect', name: 'Rect', parentId: 'outline', sceneShapes: [shape('frame-wire', 'wire')] }, 7),
    row({ id: 'block', type: 'extrude', name: 'Extrude 1', sceneShapes: [shape('block-solid', 'solid')] }, 8),
  ];

  function edges() {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const control = new OperandSlotControl(host, { kind: 'curve', label: 'Boundary', prompt: 'Pick', multiple: true, sketchEdges: true });
    const objects = sketched();
    control.setScene(objects);
    const held = () => {
      const picks = control.picks();
      return 'keep' in picks ? 'keep' : picks.picks.map(pick => pick.kind === 'object' ? `${pick.row.id}${pick.sketch ? ` of ${pick.sketch.id}` : ''}` : pick.kind);
    };
    return { control, objects, held };
  }
  const wire: SubSelection = { type: 'sketch', index: 0 };

  it('takes a click on a sketch\'s wire as the one line drawn there, always, and the sketch whole only by its row', () => {
    const { control, objects, held } = edges();
    expect(control.picksEntities).toBe(true);
    expect(control.takeClick('a-wire', wire)).toBe('taken');
    expect(control.takeClick('c-wire', wire)).toBe('taken');
    expect(control.takeClick('block-solid', edge(2))).toBe('taken');
    expect(held()).toEqual(['a of outline', 'c of outline', 'entity']);
    // It stays so across a reset and an edit's seed, which a row that only can pick them does not.
    control.reset();
    expect(control.picksEntities).toBe(true);
    control.takeClick('b-wire', wire);
    expect(held()).toEqual(['b of outline']);
    // The sketch's row is the whole sketch, which takes its line's place; a line's row is that line.
    expect(control.takeRow(objects[0])).toBe('taken');
    expect(held()).toEqual(['outline']);
    expect(control.takeRow(objects[4])).toBe('taken');
    expect(held()).toEqual(['apart of outline']);
  });

  it('takes the sketch whole for a click on a shape no single statement of a curve draws: a side of a rectangle', () => {
    const { control, held } = edges();
    control.takeClick('a-wire', wire);
    expect(control.takeClick('frame-wire', wire)).toBe('taken');
    // The whole sketch takes the place of its line held on its own.
    expect(held()).toEqual(['outline']);
  });

  it('takes the chain a line is drawn in on a double-click, the lines it holds staying where they are', async () => {
    const { control, held } = edges();
    control.takeClick('c-wire', wire);
    // The double-click's two clicks on `a` toggle it; the chain joins either way.
    control.takeClick('a-wire', wire);
    control.takeClick('a-wire', wire);
    expect(await control.takeDoubleClick('a-wire', wire)).toBe('taken');
    expect(held()).toEqual(['c of outline', 'a of outline', 'b of outline']);
    // Nothing left to add: the gesture is no change.
    expect(await control.takeDoubleClick('b-wire', wire)).toBe('ignored');
    // A line with nothing at its ends is its own chain.
    expect(await control.takeDoubleClick('apart-wire', wire)).toBe('taken');
    expect(held()).toEqual(['c of outline', 'a of outline', 'b of outline', 'apart of outline']);
  });
});
