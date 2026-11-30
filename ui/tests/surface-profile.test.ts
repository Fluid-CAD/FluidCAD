// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SelectionGroup, SourceSlotRef } from '../src/api';
import { EditSession } from '../src/interactive/edit-session';
import { collectExtrudeProfiles, collectWireSources } from '../src/interactive/create-feature/sketch-profiles';
import { SketchSlotControl } from '../src/interactive/create-feature/sketch-slot';
import {
  AXIS_CROSSING_HINT, CURVE_PROFILE_KEPT, FACE_PROFILE_KEPT, NO_FACE_HINT, NO_FACE_SKETCH_HINT, OPEN_CUT_HINT,
  OPEN_PROFILE_HINT, SHARP_CORNER_HINT, SURFACE_PROFILE_EMPTY, SurfaceProfilePicker,
} from '../src/interactive/create-feature/surface-profile-picker';
import {
  PICK_SKETCH_EDGES, PICK_SKETCH_EDGES_DONE, SURFACE_PROFILE_PROMPT, SurfaceProfileSlot,
} from '../src/interactive/create-feature/surface-profile-slot';
import type { SceneObjectRender } from '../src/types';
import type { SelectedEntity, Viewer } from '../src/viewer';
import { BOX_EDGES, HELIX, SQUARE_LOOP } from './fixtures/edge-lines';
import { FakeSelectionServer } from './fixtures/fake-selection-server';

// The profile of a surface, as the profile dialogs share it. A solid fills
// what its profile encloses, so its dialog picks a sketch; a surface sweeps
// the profile's curves, so its slot is a curve row that takes a sketch or a
// curve object whole or edges of a body, alone or several together — one
// argument of the statement each, their curves read as one profile.
// The two slots stand in one place and one shows, by the result kind; the
// sketch on show goes from one to the other, and what only one kind takes
// stays parked in its own. The picker is the service half: the gestures in,
// and the slot as the create, edit and preview requests name it, with
// nothing a surface refuses beside it.

let server: FakeSelectionServer;

beforeEach(() => {
  server = new FakeSelectionServer().install();
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

const FILE = '/ws/vase.part.js';
const at = (line: number, column = 0) => ({ filePath: FILE, line, column });
const MESH = [{ vertices: [0, 0, 0, 1, 0, 0], normals: [], indices: [0, 1] }];
/** An edge of a body by its viewport address; its `sub` is the edge variant itself, so it passes where a click's sub-shape is asked for. */
const edge = (index: number, shapeId = 'box-solid') => ({ shapeId, sub: { type: 'edge' as const, index } });
/** What the slot answers while it holds several profiles: whole objects and edges, in pick order. */
const several = (...picks: (SceneObjectRender | SelectedEntity)[]) => ({
  kind: 'several',
  picks: picks.map(pick => 'sub' in pick ? { kind: 'entity', entity: pick } : { kind: 'object', row: pick }),
  objects: picks.filter(pick => !('sub' in pick)),
  entities: picks.filter(pick => 'sub' in pick),
});

/**
 * A sketch with a drawn tail, a box, a bridge (a curve of its own) and a
 * second sketch, the last statement of the file — or, with `empty`, that
 * sketch with nothing drawn in it yet.
 */
function scene(empty = false): SceneObjectRender[] {
  return [
    { id: 'sk', type: 'sketch', name: 'Sketch 1', isContainer: true, ownShapes: [], sceneShapes: [], sourceLocation: at(2) },
    {
      id: 'tail', type: 'line', parentId: 'sk', ownShapes: [], sourceLocation: at(3),
      sceneShapes: [{ shapeId: 'tail-wire', shapeType: 'edge', meshes: MESH }],
    },
    {
      id: 'box', type: 'extrude', name: 'Extrude 1', ownShapes: [], sourceLocation: at(5),
      sceneShapes: [{ shapeId: 'box-solid', shapeType: 'solid', meshes: MESH }],
    },
    {
      id: 'br', type: 'bridge', name: 'Bridge 1', ownShapes: [], sourceLocation: at(7, 11),
      sceneShapes: [{ shapeId: 'br-wire', shapeType: 'wire', meshes: MESH }],
    },
    { id: 'sk2', type: 'sketch', name: 'Sketch 2', isContainer: true, ownShapes: [], sceneShapes: [], sourceLocation: at(9, 4) },
    ...(empty ? [] : [{
      id: 'arc', type: 'arc', parentId: 'sk2', ownShapes: [], sourceLocation: at(10),
      sceneShapes: [{ shapeId: 'arc-wire', shapeType: 'edge', meshes: MESH }],
    }]),
  ] as unknown as SceneObjectRender[];
}
const rowOf = (id: string, objects = scene()) => objects.find(o => o.id === id)!;

/** A dialog's two profile slots over `objects`, the sketch slot on its default sketch, with the picker beside them. */
function rig(objects: SceneObjectRender[] = scene()) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const sketchHost = container.appendChild(document.createElement('div'));
  const surfaceHost = container.appendChild(document.createElement('div'));
  const sketches = new SketchSlotControl(sketchHost, { regions: true, faces: true });
  const slot = new SurfaceProfileSlot(surfaceHost, sketches);
  const options = collectExtrudeProfiles(objects);
  sketches.reset(options);
  slot.reset('solid');
  slot.setScene(objects, { dropEntities: true });

  const heard = { changes: 0, refusals: [] as string[], previews: [] as SelectedEntity[][], hovers: 0 };
  let live = true;
  const session = new EditSession();
  const picker = new SurfaceProfilePicker(container, { clearHover: () => { heard.hovers++; } } as unknown as Viewer, slot, {
    tool: 'extrude',
    isLive: () => live,
    boundary: () => session.boundary ?? undefined,
    onChange: () => { heard.changes++; },
    onRefusal: (message) => { heard.refusals.push(message); },
    onPreview: (members) => { heard.previews.push(members); },
  });
  const chips = () => [...surfaceHost.querySelectorAll<HTMLElement>('span.truncate[title]')].map(el => el.textContent);
  const shown = () => ({ sketch: !sketchHost.classList.contains('hidden'), surface: !surfaceHost.classList.contains('hidden') });
  const removeChip = (index: number) =>
    surfaceHost.querySelectorAll<HTMLButtonElement>('button[title="Remove this selection"]')[index].click();
  /** The link under the profile row that switches a click between a whole sketch and one of its edges. */
  const edgesLink = () => surfaceHost.querySelector<HTMLButtonElement>('[data-role="sketch-edges-link"]')!;
  const edgesRowShown = () => !surfaceHost.querySelector('[data-role="sketch-edges-row"]')!.classList.contains('hidden');
  const menuItems = () => [...container.querySelectorAll<HTMLButtonElement>('#fluidcad-extrude-profile-menu button')];
  return {
    container, sketchHost, surfaceHost, sketches, slot, picker, options, heard, session, chips, shown, removeChip, menuItems,
    edgesLink, edgesRowShown,
    setLive: (value: boolean) => { live = value; },
  };
}

/** Let the menu's group request and its render settle. */
const settle = () => new Promise<void>(resolve => setTimeout(resolve, 0));

describe('SurfaceProfileSlot — which slot shows', () => {
  it('shows the sketch slot for a solid and its own for a surface', () => {
    const r = rig();
    expect(r.shown()).toEqual({ sketch: true, surface: false });
    r.slot.showKind('surface');
    expect(r.shown()).toEqual({ sketch: false, surface: true });
    expect(r.surfaceHost.textContent).toContain('Profile');
    expect(r.surfaceHost.textContent).toContain(SURFACE_PROFILE_PROMPT);
    r.slot.showKind('solid');
    expect(r.shown()).toEqual({ sketch: true, surface: false });
  });

  it('opens a create dialog on the kind it is reset to, holding nothing', () => {
    const r = rig();
    r.slot.reset('surface');
    expect(r.shown()).toEqual({ sketch: false, surface: true });
    expect(r.slot.held()).toEqual({ kind: 'empty' });
    expect(r.chips()).toEqual([]);
  });
});

describe('SurfaceProfileSlot — the selection made before the tool was opened', () => {
  const face = (index: number) => ({ shapeId: 'box-solid', sub: { type: 'face' as const, index } });
  const vertex = { shapeId: 'box-solid', sub: { type: 'vertex' as const, index: 0 } };

  it('opens on Surface with a curve selected by any of its edges, whole', () => {
    const r = rig();
    expect(r.slot.open([edge(0, 'br-wire'), edge(1, 'br-wire')]).kind).toBe('surface');
    expect(r.shown()).toEqual({ sketch: false, surface: true });
    expect(r.slot.held()).toEqual({ kind: 'object', row: rowOf('br') });
    expect(r.chips()).toEqual(['Bridge 1']);
  });

  it('opens on Surface with edges of a body as themselves, each once', () => {
    const r = rig();
    expect(r.slot.open([edge(4), edge(6), edge(4)]).kind).toBe('surface');
    expect(r.slot.held()).toEqual({ kind: 'edges', entities: [edge(4), edge(6)] });
    expect(r.chips()).toEqual(['Picked edge', 'Picked edge']);
    // One edge alone is a profile too — unless the dialog may mean it for a slot of its own.
    expect(r.slot.open([edge(4)]).kind).toBe('surface');
    expect(r.slot.held()).toEqual({ kind: 'edges', entities: [edge(4)] });
    expect(r.slot.open([edge(4)], { loneEdge: false }).kind).toBe('solid');
    expect(r.slot.held()).toEqual({ kind: 'empty' });
    expect(r.slot.open([edge(4), edge(6)], { loneEdge: false }).kind).toBe('surface');
    expect(r.slot.open([edge(0, 'br-wire')], { loneEdge: false }).kind).toBe('surface');
  });

  it('opens on Surface over several profiles selected together: a curve beside edges, two curves', () => {
    const r = rig();
    expect(r.slot.open([edge(0, 'br-wire'), edge(4)]).kind).toBe('surface');
    expect(r.slot.held()).toEqual(several(rowOf('br'), edge(4)));
    expect(r.slot.open([edge(4), edge(0, 'br-wire'), edge(5)], { loneEdge: false }).kind).toBe('surface');
    expect(r.slot.held()).toEqual(several(edge(4), rowOf('br'), edge(5)));
  });

  it('opens on Solid holding nothing for no selection, a sketch, or anything that is no profile of curves', () => {
    const r = rig();
    for (const selection of [
      [],
      // A sketch's wire: the sketch is the sketch slot's.
      [edge(0, 'tail-wire')],
      [face(2)],
      [vertex],
      [edge(0, 'br-wire'), face(2)],
      [edge(4), vertex],
    ]) {
      r.slot.open([edge(4)]);
      expect(r.slot.open(selection).kind, JSON.stringify(selection)).toBe('solid');
      expect(r.shown()).toEqual({ sketch: true, surface: false });
      expect(r.slot.held()).toEqual({ kind: 'empty' });
    }
  });

  describe('sorted by whether it is open, for a dialog with a path slot', () => {
    /** A box drawn with its edges, a closed curve (a square) and a helix. */
    const drawn = () => [
      ...scene().filter(row => row.id !== 'box'),
      { id: 'box', type: 'extrude', ownShapes: [], sourceLocation: at(5), sceneShapes: [{ shapeId: 'box-solid', shapeType: 'solid', meshes: [...MESH, ...BOX_EDGES] }] },
      { id: 'ring', type: 'curve', name: 'Ring 1', ownShapes: [], sourceLocation: at(11), sceneShapes: [{ shapeId: 'ring-wire', shapeType: 'wire', meshes: SQUARE_LOOP }] },
      { id: 'coil', type: 'helix', name: 'Helix 1', ownShapes: [], sourceLocation: at(12), sceneShapes: [{ shapeId: 'coil-edge', shapeType: 'edge', meshes: [HELIX] }] },
    ] as unknown as SceneObjectRender[];
    const ring = edge(0, 'ring-wire');
    const coil = edge(0, 'coil-edge');
    const loop = [edge(0), edge(1), edge(2), edge(3)];
    const open = (selection: SelectedEntity[], r = rig(drawn())) => r.slot.open(selection, { leaveOpenChain: true });

    it('takes what closes and leaves the one open chain: a closed curve beside a helix, the helix left', () => {
      const r = rig(drawn());
      expect(open([ring, coil], r)).toEqual({ kind: 'surface', left: [coil] });
      expect(r.slot.held()).toMatchObject({ kind: 'object', row: { id: 'ring' } });
      expect(open([...loop, edge(8)], r)).toEqual({ kind: 'surface', left: [] });
      expect(r.slot.held()).toEqual({ kind: 'edges', entities: [...loop, edge(8)] });
    });

    it('leaves an open chain alone, holding nothing: a helix, a lone edge, edges in one open run', () => {
      const r = rig(drawn());
      for (const selection of [[coil], [edge(4)], [edge(0), edge(1)]]) {
        expect(open(selection, r), JSON.stringify(selection)).toEqual({ kind: 'solid', left: selection });
        expect(r.slot.held()).toEqual({ kind: 'empty' });
      }
    });

    it('takes nothing over two open chains, a fork, or what neither slot takes', () => {
      const r = rig(drawn());
      for (const selection of [[coil, edge(4)], [edge(4), edge(6)], [edge(0), edge(1), edge(5)], [coil, face(2)], [ring, vertex]]) {
        expect(open(selection, r), JSON.stringify(selection)).toEqual({ kind: 'solid', left: [] });
        expect(r.slot.held()).toEqual({ kind: 'empty' });
      }
    });

    it('takes nothing when the scene draws no line to tell by', () => {
      expect(open([edge(4)], rig())).toEqual({ kind: 'solid', left: [] });
    });
  });
});

describe('SurfaceProfileSlot — what a click takes', () => {
  it('takes a sketch by its wire and a curve object by its edge whole, one beside the other', () => {
    const r = rig();
    r.slot.reset('surface');
    expect(r.slot.takeClick('tail-wire', { type: 'sketch', index: 0 })).toBe('taken');
    expect(r.slot.held()).toEqual({ kind: 'object', row: rowOf('sk') });

    // A curve picked whole joins the sketch: each is an argument of its own.
    expect(r.slot.takeClick('br-wire', edge(0, 'br-wire').sub)).toBe('taken');
    expect(r.slot.held()).toEqual(several(rowOf('sk'), rowOf('br')));
    expect(r.chips()).toHaveLength(2);
    expect(r.chips()[1]).toBe('Bridge 1');

    // Picked again, it goes, and the sketch stays.
    r.slot.takeClick('br-wire', edge(0, 'br-wire').sub);
    expect(r.slot.held()).toEqual({ kind: 'object', row: rowOf('sk') });
    r.slot.takeClick('tail-wire', { type: 'sketch', index: 0 });
    expect(r.slot.held()).toEqual({ kind: 'empty' });
  });

  it('joins a pick to the sketch that came over from Solid, which its chip takes back off', () => {
    const r = rig();
    r.slot.showKind('surface');
    expect(r.chips()).toEqual(['Last Sketch']);
    r.slot.takeClick('br-wire', edge(0, 'br-wire').sub);
    expect(r.slot.held()).toEqual(several(rowOf('sk2'), rowOf('br')));
    expect(r.chips()).toEqual(['Last Sketch', 'Bridge 1']);
    r.removeChip(0);
    expect(r.slot.held()).toEqual({ kind: 'object', row: rowOf('br') });
  });

  it('takes edges of a body as themselves, joining each other and the whole objects held', () => {
    const r = rig();
    r.slot.reset('surface');
    r.slot.takeClick('box-solid', edge(4).sub);
    expect(r.slot.held()).toEqual({ kind: 'edges', entities: [edge(4)] });
    r.slot.takeClick('box-solid', edge(5).sub);
    expect(r.slot.held()).toEqual({ kind: 'edges', entities: [edge(4), edge(5)] });
    expect(r.chips()).toEqual(['Picked edge', 'Picked edge']);

    // A whole object joins the edges, and a group of edges joins them all.
    r.slot.takeClick('br-wire', edge(0, 'br-wire').sub);
    expect(r.slot.held()).toEqual(several(edge(4), edge(5), rowOf('br')));
    expect(r.slot.takeMembers([edge(1), edge(5), edge(2)])).toBe('taken');
    expect(r.slot.held()).toEqual(several(edge(4), edge(5), rowOf('br'), edge(1), edge(2)));
    expect(r.chips()).toEqual(['Picked edge', 'Picked edge', 'Bridge 1', 'Picked edge', 'Picked edge']);
  });

  it('takes no face, and a timeline row only of a sketch or a curve', () => {
    const r = rig();
    r.slot.reset('surface');
    expect(r.slot.takeClick('box-solid', { type: 'face', index: 2 })).toBe('ignored');
    expect(r.slot.takeRow(rowOf('box'))).toBe('ignored');
    expect(r.slot.takeRow(rowOf('br'))).toBe('taken');
    expect(r.slot.held()).toEqual({ kind: 'object', row: rowOf('br') });
    // A sketch's entity row is its sketch.
    expect(r.slot.takeRow(rowOf('tail'))).toBe('taken');
    expect(r.slot.held()).toEqual(several(rowOf('br'), rowOf('sk')));
  });

  it('drops picked edges with the render that re-minted them, and re-finds the whole objects', () => {
    const r = rig();
    r.slot.reset('surface');
    r.slot.takeClick('box-solid', edge(4).sub);
    expect(r.slot.setScene(scene(), { dropEntities: true })).toBe(true);
    expect(r.slot.held()).toEqual({ kind: 'empty' });

    r.slot.takeRow(rowOf('br'));
    const next = scene();
    expect(r.slot.setScene(next, { dropEntities: true })).toBe(false);
    expect(r.slot.held()).toEqual({ kind: 'object', row: rowOf('br', next) });

    // Among several, the edges go and the objects stay.
    r.slot.takeRow(rowOf('tail', next));
    r.slot.takeClick('box-solid', edge(4).sub);
    const last = scene();
    expect(r.slot.setScene(last, { dropEntities: true })).toBe(true);
    expect(r.slot.held()).toEqual(several(rowOf('br', last), rowOf('sk', last)));
  });

  it('lights what it holds only while it shows', () => {
    const r = rig();
    r.slot.reset('surface');
    r.slot.takeClick('box-solid', edge(4).sub);
    expect(r.slot.highlight()).toEqual({ entities: [edge(4)], wireIds: [], shapeIds: [] });
    r.slot.takeRow(rowOf('br'));
    expect(r.slot.highlight()).toEqual({ entities: [edge(4)], wireIds: ['br-wire'], shapeIds: [] });
    r.slot.showKind('solid');
    expect(r.slot.highlight()).toEqual({ entities: [], wireIds: [], shapeIds: [] });
  });
});

describe('SurfaceProfileSlot — single edges of a sketch', () => {
  /** One entity of a sketch as the slot answers it: its row, and the sketch it is drawn in. */
  const entity = (id: string, sketch: string, objects = scene()) => ({ kind: 'object', row: rowOf(id, objects), sketch: rowOf(sketch, objects) });

  it('offers the link while the scene has a sketch with something drawn, and takes a whole sketch until it is clicked', () => {
    const r = rig();
    r.slot.reset('surface');
    expect(r.edgesRowShown()).toBe(true);
    expect(r.edgesLink().textContent).toBe(PICK_SKETCH_EDGES);
    expect(r.slot.edgePicking).toBe(false);
    r.slot.takeClick('tail-wire', { type: 'sketch', index: 0 });
    expect(r.slot.held()).toEqual({ kind: 'object', row: rowOf('sk') });

    // No sketch, no edges to pick: a scene of a solid and a curve alone.
    const bare = rig(scene().filter(row => row.type === 'extrude' || row.type === 'bridge'));
    bare.slot.reset('surface');
    expect(bare.edgesRowShown()).toBe(false);
  });

  it('takes the edge clicked, by its wire or its timeline row, while the link is on, and arms the slot', () => {
    const r = rig();
    let armed = 0;
    r.slot.onArm = () => { armed++; };
    r.slot.reset('surface');
    r.edgesLink().click();
    expect(r.slot.edgePicking).toBe(true);
    expect(armed).toBe(1);
    expect(r.edgesLink().textContent).toBe(PICK_SKETCH_EDGES_DONE);

    expect(r.slot.takeClick('tail-wire', { type: 'sketch', index: 0 })).toBe('taken');
    expect(r.slot.held()).toEqual(entity('tail', 'sk'));
    expect(r.chips()).toEqual(['Line · Sketch']);
    expect(r.slot.highlight()).toEqual({ entities: [], wireIds: ['tail-wire'], shapeIds: [] });

    expect(r.slot.takeRow(rowOf('arc'))).toBe('taken');
    expect(r.slot.held()).toEqual({
      kind: 'several', picks: [entity('tail', 'sk'), entity('arc', 'sk2')], objects: [rowOf('tail'), rowOf('arc')], entities: [],
    });
    // Clicked again, an edge goes.
    r.slot.takeClick('tail-wire', { type: 'sketch', index: 0 });
    expect(r.slot.held()).toEqual(entity('arc', 'sk2'));

    // Done: a click is the whole sketch again.
    r.edgesLink().click();
    expect(r.slot.edgePicking).toBe(false);
    r.slot.takeClick('tail-wire', { type: 'sketch', index: 0 });
    expect(r.slot.held()).toEqual({
      kind: 'several', picks: [entity('arc', 'sk2'), { kind: 'object', row: rowOf('sk') }], objects: [rowOf('arc'), rowOf('sk')], entities: [],
    });
  });

  it('narrows a sketch held whole to the edge picked of it, and widens the edges back to the sketch picked whole', () => {
    const r = rig();
    r.slot.showKind('surface');
    expect(r.slot.held()).toEqual({ kind: 'object', row: rowOf('sk2') });
    r.slot.takeRow(rowOf('br'));
    r.slot.setEdgePicking(true);
    r.slot.takeClick('arc-wire', { type: 'sketch', index: 0 });
    // The edge takes its sketch's place; the curve beside it stays.
    expect(r.slot.held()).toEqual({
      kind: 'several', picks: [{ kind: 'object', row: rowOf('br') }, entity('arc', 'sk2')], objects: [rowOf('br'), rowOf('arc')], entities: [],
    });

    r.slot.setEdgePicking(false);
    r.slot.takeClick('arc-wire', { type: 'sketch', index: 0 });
    expect(r.slot.held()).toEqual({
      kind: 'several', picks: [{ kind: 'object', row: rowOf('br') }, { kind: 'object', row: rowOf('sk2') }],
      objects: [rowOf('br'), rowOf('sk2')], entities: [],
    });
  });

  it('still takes a curve whole and an edge of a body as itself while edges of a sketch are picked', () => {
    const r = rig();
    r.slot.reset('surface');
    r.slot.setEdgePicking(true);
    r.slot.takeClick('br-wire', edge(0, 'br-wire').sub);
    r.slot.takeClick('box-solid', edge(4).sub);
    expect(r.slot.held()).toEqual(several(rowOf('br'), edge(4)));
  });

  it('re-finds a picked edge after a render, and ends edge picking with a reset, an edit and Solid', () => {
    const r = rig();
    r.slot.reset('surface');
    r.slot.setEdgePicking(true);
    r.slot.takeClick('tail-wire', { type: 'sketch', index: 0 });
    const next = scene();
    expect(r.slot.setScene(next, { dropEntities: true })).toBe(false);
    expect(r.slot.held()).toEqual(entity('tail', 'sk', next));
    expect(r.slot.edgePicking).toBe(true);

    r.slot.showKind('solid');
    expect(r.slot.edgePicking).toBe(false);
    // The sketch the edge is drawn in is the solid's sketch.
    expect(r.sketches.selectedOption()).toMatchObject({ line: 2 });
    r.slot.showKind('surface');
    expect(r.slot.held()).toEqual(entity('tail', 'sk', next));

    r.slot.setEdgePicking(true);
    r.slot.reset('surface');
    expect(r.slot.edgePicking).toBe(false);
    r.slot.setEdgePicking(true);
    r.slot.seedKeep('s', 'surface');
    expect(r.slot.edgePicking).toBe(false);
  });

  it('opens an edit on the edges its statement names: a pick adds to them, a click on one takes it off', () => {
    const r = rig();
    r.slot.seedKeep(['s.geometries.l1', 'br'], 'surface');
    r.slot.setKeepSources([{ kind: 'sketch', ...at(3) }, { kind: 'sketch', ...at(7, 11) }]);
    expect(r.chips()).toEqual(['Current: s.geometries.l1', 'Current: br']);
    expect(r.slot.highlight().wireIds).toEqual(['tail-wire', 'br-wire']);

    r.slot.setEdgePicking(true);
    r.slot.takeClick('arc-wire', { type: 'sketch', index: 0 });
    expect(r.slot.held()).toEqual({
      kind: 'several', picks: [entity('tail', 'sk'), { kind: 'object', row: rowOf('br') }, entity('arc', 'sk2')],
      objects: [rowOf('tail'), rowOf('br'), rowOf('arc')], entities: [],
    });
    r.slot.takeClick('tail-wire', { type: 'sketch', index: 0 });
    expect(r.chips()).toEqual(['Bridge 1', 'Arc · Last Sketch']);
  });
});

describe('SurfaceProfileSlot — switching kinds', () => {
  it('carries the sketch on show into Surface', () => {
    const r = rig();
    expect(r.sketches.selectedOption()).toMatchObject({ kind: 'active', line: 9 });
    r.slot.showKind('surface');
    expect(r.slot.held()).toEqual({ kind: 'object', row: rowOf('sk2') });
    expect(r.chips()).toEqual(['Last Sketch']);
  });

  it('carries a sketch picked under Surface back into Solid: the first of several the slot holds', () => {
    const r = rig();
    r.slot.showKind('surface');
    r.removeChip(0);
    r.slot.takeRow(rowOf('br'));
    r.slot.takeClick('tail-wire', { type: 'sketch', index: 0 });
    r.slot.showKind('solid');
    expect(r.sketches.selectedOption()).toMatchObject({ kind: 'other', line: 2 });
    // Surface still holds what it held: several profiles are a surface's alone.
    r.slot.showKind('surface');
    expect(r.slot.held()).toEqual(several(rowOf('br'), rowOf('sk')));
    r.slot.reset('surface');
    r.slot.takeClick('tail-wire', { type: 'sketch', index: 0 });
    r.slot.showKind('solid');
    // And the solid's next choice comes back with it.
    r.sketches.selectByLocation(FILE, 9);
    r.slot.showKind('surface');
    expect(r.slot.held()).toEqual({ kind: 'object', row: rowOf('sk2') });
  });

  it('parks a curve or edges under Surface: Solid keeps its sketch, and they are there on the way back', () => {
    const r = rig();
    r.slot.reset('surface');
    r.slot.takeRow(rowOf('br'));
    r.slot.showKind('solid');
    // A curve is no profile of a solid: the sketch slot shows the sketch it had.
    expect(r.sketches.selectedOption()).toMatchObject({ kind: 'active', line: 9 });
    r.slot.showKind('surface');
    expect(r.slot.held()).toEqual({ kind: 'object', row: rowOf('br') });

    r.slot.takeClick('box-solid', edge(4).sub);
    r.slot.showKind('solid');
    expect(r.sketches.selectedOption()).toMatchObject({ line: 9 });
    r.slot.showKind('surface');
    expect(r.slot.held()).toEqual(several(rowOf('br'), edge(4)));
  });

  it('parks a face under Solid: Surface gets no profile from it, and a sketch picked there does not displace it', () => {
    const r = rig();
    r.sketches.selectFace('Picked face');
    r.slot.showKind('surface');
    expect(r.slot.held()).toEqual({ kind: 'empty' });
    r.slot.takeClick('tail-wire', { type: 'sketch', index: 0 });
    r.slot.showKind('solid');
    expect(r.sketches.profileSelection()).toEqual({ kind: 'face', label: 'Picked face' });
  });

  it('carries a sketch with nothing drawn yet, as the solid slot shows it', () => {
    const r = rig(scene(true));
    r.slot.showKind('surface');
    expect(r.slot.held()).toEqual({ kind: 'object', row: rowOf('sk2', scene(true)) });
  });
});

describe('SurfaceProfileSlot — an edit', () => {
  const EDGES: SourceSlotRef = { kind: 'entities', entities: [edge(1), edge(2)] };

  it('opens on the statement\'s own argument, kept as written until a pick joins what it resolved to', () => {
    const r = rig();
    r.sketches.seedKeep('br');
    r.slot.seedKeep('br', 'surface');
    expect(r.shown()).toEqual({ sketch: false, surface: true });
    expect(r.chips()).toEqual(['Current: br']);
    expect(r.slot.held()).toEqual({ kind: 'keep', source: null });

    const source: SourceSlotRef = { kind: 'sketch', ...at(7, 11) };
    r.slot.setKeepSource(source);
    expect(r.slot.held()).toEqual({ kind: 'keep', source });
    // The kept chip lights what the engine resolved the argument to.
    expect(r.slot.highlight().wireIds).toEqual(['br-wire']);

    // A pick adds to what the statement has, once that is known.
    r.slot.takeClick('tail-wire', { type: 'sketch', index: 0 });
    expect(r.slot.held()).toEqual(several(rowOf('br'), rowOf('sk')));
    // Every chip removed, the slot stays empty: what was cleared is not filled in again.
    r.removeChip(1);
    r.removeChip(0);
    expect(r.slot.held()).toEqual({ kind: 'empty' });
    expect(r.chips()).toEqual([]);
  });

  it('opens on a chip per argument of a statement with several, and answers what each resolved to', () => {
    const r = rig();
    r.slot.seedKeep(['s', 'br', 'e.endEdges()'], 'surface');
    expect(r.chips()).toEqual(['Current: s', 'Current: br', 'Current: e.endEdges()']);
    expect(r.slot.held()).toEqual({ kind: 'keep', source: null });
    expect(r.slot.keptSources()).toEqual([]);

    const sources: SourceSlotRef[] = [{ kind: 'sketch', ...at(2) }, { kind: 'sketch', ...at(7, 11) }, EDGES];
    r.slot.setKeepSources(sources);
    expect(r.slot.held()).toEqual({ kind: 'keep', source: null });
    expect(r.slot.keptSources()).toEqual(sources);
    expect(r.slot.highlight()).toMatchObject({ entities: [edge(1), edge(2)], wireIds: expect.arrayContaining(['tail-wire', 'br-wire']) });

    // The first pick starts from them all: a click on one of them takes it off.
    r.slot.takeClick('br-wire', edge(0, 'br-wire').sub);
    expect(r.slot.held()).toEqual(several(rowOf('sk'), edge(1), edge(2)));
  });

  it('names an argument written nowhere as the last sketch', () => {
    const r = rig();
    r.slot.seedKeep(null, 'surface');
    expect(r.chips()).toEqual(['Current: the last sketch']);
  });

  it('starts from the edges a kept selection resolved to: a click on one takes it off', () => {
    const r = rig();
    r.slot.seedKeep('box.endEdges()', 'surface');
    r.slot.setKeepSource(EDGES);
    expect(r.slot.highlight().entities).toEqual([edge(1), edge(2)]);
    r.slot.takeClick('box-solid', edge(1).sub);
    expect(r.slot.held()).toEqual({ kind: 'edges', entities: [edge(2)] });
  });

  it('opens a solid\'s edit on the sketch slot, and keeps both slots\' own argument across the kinds', () => {
    const r = rig();
    r.sketches.seedKeep('s');
    r.slot.seedKeep('s', 'solid');
    expect(r.shown()).toEqual({ sketch: true, surface: false });
    r.slot.showKind('surface');
    expect(r.slot.held()).toEqual({ kind: 'keep', source: null });
    r.slot.showKind('solid');
    expect(r.sketches.profileSelection()).toEqual({ kind: 'keep' });
  });
});

describe('SurfaceProfilePicker — gestures', () => {
  it('lands a click as a change, and says nothing of a face', () => {
    const r = rig();
    r.slot.reset('surface');
    r.picker.handleClick('box-solid', edge(4).sub);
    expect(r.heard.changes).toBe(1);
    r.picker.handleClick('box-solid', { type: 'face', index: 0 });
    r.picker.handleClick(null, null);
    expect(r.heard).toMatchObject({ changes: 1, refusals: [] });
    expect(r.slot.held()).toEqual({ kind: 'edges', entities: [edge(4)] });
  });

  it('takes a sketch by its wire, and a sketch with nothing drawn as a refusal', () => {
    const r = rig(scene(true));
    r.slot.reset('surface');
    r.picker.handleSketchPick('tail-wire');
    expect(r.slot.held()).toEqual({ kind: 'object', row: rowOf('sk', scene(true)) });
    expect(r.picker.handleTimelinePick(rowOf('sk2', scene(true)))).toBe(true);
    expect(r.heard.refusals).toEqual(['Nothing is drawn in "Last Sketch" yet.']);
  });

  it('takes a sketch\'s or a curve\'s timeline row, and leaves any other row to the timeline', () => {
    const r = rig();
    r.slot.showKind('surface');
    expect(r.picker.handleTimelinePick(rowOf('br'))).toBe(true);
    expect(r.heard.changes).toBe(1);
    expect(r.picker.handleTimelinePick(rowOf('box'))).toBe(false);
    expect(r.heard).toMatchObject({ changes: 1, refusals: [] });
  });

  it('grows the edges by a double-clicked rim\'s loop, and drops an answer that lands after the slot lost the viewport', async () => {
    server.loop = () => ({ rim: true, members: [edge(4), edge(5), edge(6), edge(7)] });
    const r = rig();
    r.slot.reset('surface');
    await r.picker.handleDoubleClick('box-solid', edge(4).sub);
    expect(r.slot.held()).toEqual({ kind: 'edges', entities: [edge(4), edge(5), edge(6), edge(7)] });
    expect(r.heard.changes).toBe(1);

    // A curve object is whole already.
    await r.picker.handleDoubleClick('br-wire', edge(0, 'br-wire').sub);
    expect(r.heard.changes).toBe(1);

    r.setLive(false);
    server.bucket = () => ({ error: 'this pick has no classified bucket to expand to' });
    server.loop = () => ({ rim: false, members: [] });
    await r.picker.handleDoubleClick('box-solid', edge(9).sub);
    expect(r.heard.refusals).toEqual([]);
  });

  it('offers the right-click groups of an edge of a body, each landing as plain edges', async () => {
    server.groups = [{ kind: 'tangent', label: 'Tangent Chain', members: [edge(4), edge(5), edge(6)] }] as SelectionGroup[];
    const r = rig();
    r.slot.reset('surface');
    r.picker.handleContextMenu('box-solid', edge(4).sub, 10, 10);
    await settle();
    expect(r.heard.hovers).toBe(1);
    expect(r.menuItems().map(item => item.textContent)).toEqual(['Tangent Chain (3)']);
    r.menuItems()[0].click();
    expect(r.slot.held()).toEqual({ kind: 'edges', entities: [edge(4), edge(5), edge(6)] });
    expect(r.heard.changes).toBe(1);

    // No menu for a face, nor for an edge of a curve object, which is whole already.
    r.picker.handleContextMenu('box-solid', { type: 'face', index: 0 }, 10, 10);
    r.picker.handleContextMenu('br-wire', edge(0, 'br-wire').sub, 10, 10);
    await settle();
    expect(r.heard.hovers).toBe(1);
  });
});

describe('SurfaceProfilePicker — the requests', () => {
  /** A dialog's values as its panel reads them under Surface. */
  const VALUES = { op: 'new' as const, distance: 20, thin: null, surface: true as const };

  it('blocks a create while the slot holds nothing', () => {
    const r = rig();
    r.slot.reset('surface');
    expect(r.picker.createRequest(VALUES, r.options)).toEqual({ error: SURFACE_PROFILE_EMPTY });
    expect(r.picker.ghostProfile(r.options)).toBeNull();
  });

  it('sends the active sketch as a solid\'s is sent, implicitly, and any other sketch bound', () => {
    const r = rig();
    r.slot.showKind('surface');
    expect(r.picker.createRequest(VALUES, r.options)).toEqual({
      ...VALUES, profile: { mode: 'active', feature: undefined, ...at(9, 4) },
    });
    expect(r.picker.ghostProfile(r.options)).toEqual({ filePath: FILE, line: 9 });

    r.removeChip(0);
    r.picker.handleSketchPick('tail-wire');
    expect(r.picker.createRequest(VALUES, r.options)).toEqual({
      ...VALUES, profile: { mode: 'bound', feature: undefined, ...at(2) },
    });
  });

  it('sends several profiles as curve picks in pick order, and to the preview as one profile', () => {
    const r = rig();
    r.slot.showKind('surface');
    r.picker.handleClick('br-wire', edge(0, 'br-wire').sub);
    r.picker.handleClick('box-solid', edge(4).sub);
    r.picker.handleSketchPick('tail-wire');
    expect(r.picker.sketchOption(r.options)).toBeNull();
    expect(r.picker.createRequest(VALUES, r.options)).toEqual({
      ...VALUES,
      profile: {
        mode: 'curves',
        picks: [
          { kind: 'statement', ...at(9, 4) }, { kind: 'statement', ...at(7, 11) },
          { kind: 'edge', shapeId: 'box-solid', index: 4 }, { kind: 'statement', ...at(2) },
        ],
      },
    });
    expect(r.picker.ghostProfile(r.options)).toEqual({
      kind: 'curves',
      statements: [{ filePath: FILE, line: 9 }, { filePath: FILE, line: 7 }, { filePath: FILE, line: 2 }],
      edges: [{ shapeId: 'box-solid', index: 4 }],
    });
  });

  it('sends a curve object as one curve pick, by its statement', () => {
    const r = rig();
    r.slot.reset('surface');
    r.picker.handleClick('br-wire', edge(0, 'br-wire').sub);
    expect(r.picker.sketchOption(r.options)).toBeNull();
    expect(r.picker.createRequest(VALUES, r.options)).toEqual({
      ...VALUES, profile: { mode: 'curves', picks: [{ kind: 'statement', ...at(7, 11) }] },
    });
    expect(r.picker.ghostProfile(r.options)).toEqual({ filePath: FILE, line: 7 });
  });

  it('sends edges of a body as curve picks, and to the preview by their addresses', () => {
    const r = rig();
    r.slot.reset('surface');
    r.picker.handleClick('box-solid', edge(4).sub);
    r.picker.handleClick('box-solid', edge(6).sub);
    expect(r.picker.createRequest(VALUES, r.options)).toEqual({
      ...VALUES,
      profile: { mode: 'curves', picks: [{ kind: 'edge', shapeId: 'box-solid', index: 4 }, { kind: 'edge', shapeId: 'box-solid', index: 6 }] },
    });
    expect(r.picker.ghostProfile(r.options)).toEqual({
      kind: 'edges', edges: [{ shapeId: 'box-solid', index: 4 }, { shapeId: 'box-solid', index: 6 }],
    });
  });

  it('sends an edge of a sketch by its sketch and its own statement, beside a curve, and to the preview by its line', () => {
    const r = rig();
    r.slot.reset('surface');
    r.slot.setEdgePicking(true);
    r.picker.handleSketchPick('tail-wire');
    const tail = { kind: 'sketch-entity', sketch: at(2), entity: at(3) };
    expect(r.picker.sketchOption(r.options)).toBeNull();
    expect(r.picker.createRequest(VALUES, r.options)).toEqual({ ...VALUES, profile: { mode: 'curves', picks: [tail] } });
    expect(r.picker.ghostProfile(r.options)).toEqual({ filePath: FILE, line: 3 });

    expect(r.picker.handleTimelinePick(rowOf('br'))).toBe(true);
    expect(r.picker.handleTimelinePick(rowOf('arc'))).toBe(true);
    expect(r.picker.createRequest(VALUES, r.options)).toEqual({
      ...VALUES,
      profile: {
        mode: 'curves',
        picks: [tail, { kind: 'statement', ...at(7, 11) }, { kind: 'sketch-entity', sketch: at(9, 4), entity: at(10) }],
      },
    });
    expect(r.picker.ghostProfile(r.options)).toEqual({
      kind: 'curves',
      statements: [{ filePath: FILE, line: 3 }, { filePath: FILE, line: 7 }, { filePath: FILE, line: 10 }],
      edges: [],
    });
  });

  it('adds the profile and nothing else: no scope, no regions, no target face', () => {
    const r = rig();
    r.slot.showKind('surface');
    const request = r.picker.createRequest(VALUES, r.options);
    expect(Object.keys(request).sort()).toEqual([...Object.keys(VALUES), 'profile'].sort());
  });

  it('draws no preview of a sketch with nothing in it, and names that sketch for Apply to refuse', () => {
    const objects = scene(true);
    const r = rig(objects);
    r.slot.showKind('surface');
    expect(r.picker.sketchOption(r.options)).toMatchObject({ kind: 'active', hasGeometry: false });
    expect(r.picker.ghostProfile(r.options)).toBeNull();
  });

  describe('of an edit', () => {
    const TARGET = at(12, 13);
    const INFO = { target: TARGET, index: 7, type: 'extrude', expectedStatement: 'extrude(20, br).surface()' };
    const BOUNDARY = { index: 7, type: 'extrude', line: 12, column: 13 };

    function editing(text: string | null = 'br') {
      const r = rig();
      r.session.begin(INFO);
      r.slot.seedKeep(text, 'surface');
      return r;
    }

    it('keeps the statement\'s own argument, by name, with the statement it expects', () => {
      const r = editing();
      expect(r.picker.editRequest(VALUES, r.session)).toEqual({
        ...VALUES, expectedStatement: INFO.expectedStatement, before: undefined, profile: { mode: 'keep' },
      });
      r.session.end('cancel');
    });

    it('re-sources it to a sketch by call site, and to a curve as a curve pick', () => {
      const r = editing();
      r.picker.handleSketchPick('tail-wire');
      expect(r.picker.editRequest(VALUES, r.session)).toMatchObject({
        before: undefined, profile: { mode: 'bound', ...at(2) },
      });
      r.slot.seedKeep('s', 'surface');
      r.picker.handleClick('br-wire', edge(0, 'br-wire').sub);
      expect(r.picker.editRequest(VALUES, r.session)).toMatchObject({
        before: undefined, profile: { mode: 'curves', picks: [{ kind: 'statement', ...at(7, 11) }] },
      });
      r.session.end('cancel');
    });

    it('adds a pick to what the statement has once the engine resolved it, edges written against the scene before', () => {
      const r = editing();
      r.slot.setKeepSource({ kind: 'sketch', ...at(7, 11) });
      r.picker.handleSketchPick('tail-wire');
      expect(r.picker.editRequest(VALUES, r.session)).toMatchObject({
        before: undefined, profile: { mode: 'curves', picks: [{ kind: 'statement', ...at(7, 11) }, { kind: 'statement', ...at(2) }] },
      });
      r.picker.handleClick('box-solid', edge(3).sub);
      expect(r.picker.editRequest(VALUES, r.session)).toMatchObject({
        before: BOUNDARY,
        profile: {
          mode: 'curves',
          picks: [{ kind: 'statement', ...at(7, 11) }, { kind: 'statement', ...at(2) }, { kind: 'edge', shapeId: 'box-solid', index: 3 }],
        },
      });
      r.session.end('cancel');
    });

    it('takes one argument of a statement with several off by its chip: the others are written back as they are', () => {
      const r = rig();
      r.session.begin(INFO);
      r.slot.seedKeep(['s.geometries.l1', 'br', 'weird(expr)'], 'surface');
      r.slot.setKeepSources([{ kind: 'sketch', ...at(3) }, { kind: 'sketch', ...at(7, 11) }, { kind: 'opaque' }]);
      r.removeChip(1);
      expect(r.chips()).toEqual(['s.geometries.l1', 'weird(expr)']);
      expect(r.picker.editRequest(VALUES, r.session)).toMatchObject({
        before: undefined,
        profile: { mode: 'curves', picks: [{ kind: 'verbatim', sourceIndex: 0 }, { kind: 'verbatim', sourceIndex: 2 }] },
      });
      // One the engine could not place has no preview.
      expect(r.picker.ghostProfile(r.options)).toBeNull();
      r.removeChip(1);
      expect(r.picker.ghostProfile(r.options)).toEqual({ kind: 'curves', statements: [{ filePath: FILE, line: 3 }], edges: [] });

      // A pick joins what is left; the last one taken off, the statement's own are back.
      r.picker.handleClick('box-solid', edge(4).sub);
      expect(r.picker.editRequest(VALUES, r.session)).toMatchObject({
        before: BOUNDARY,
        profile: { mode: 'curves', picks: [{ kind: 'verbatim', sourceIndex: 0 }, { kind: 'edge', shapeId: 'box-solid', index: 4 }] },
      });
      // Cleared, the row stays empty and Apply asks for a profile.
      r.removeChip(1);
      r.removeChip(0);
      expect(r.chips()).toEqual([]);
      expect(r.picker.editRequest(VALUES, r.session)).toEqual({ error: SURFACE_PROFILE_EMPTY });
      r.session.end('cancel');
    });

    it('takes the one argument of a statement off by its chip, and leaves the row empty', () => {
      const r = editing();
      r.removeChip(0);
      expect(r.chips()).toEqual([]);
      expect(r.slot.held()).toEqual({ kind: 'empty' });
      expect(r.picker.editRequest(VALUES, r.session)).toEqual({ error: SURFACE_PROFILE_EMPTY });
      r.session.end('cancel');
    });

    it('previews the kept arguments of a statement with several as one profile, and nothing while one is unresolved', () => {
      const r = rig();
      r.session.begin(INFO);
      r.slot.seedKeep(['s', 'br', 'e.endEdges()'], 'surface');
      expect(r.picker.ghostProfile(r.options)).toBeNull();
      r.slot.setKeepSources([{ kind: 'sketch', ...at(2) }, { kind: 'sketch', ...at(7, 11) }, { kind: 'entities', entities: [edge(1)] }]);
      expect(r.picker.ghostProfile(r.options)).toEqual({
        kind: 'curves',
        statements: [{ filePath: FILE, line: 2 }, { filePath: FILE, line: 7 }],
        edges: [{ shapeId: 'box-solid', index: 1 }],
      });
      expect(r.picker.editRequest(VALUES, r.session)).toMatchObject({ profile: { mode: 'keep' } });
      r.slot.setKeepSources([{ kind: 'sketch', ...at(2) }, { kind: 'opaque' }]);
      expect(r.picker.ghostProfile(r.options)).toBeNull();
      r.session.end('cancel');
    });

    it('writes picked edges against the scene before the statement', () => {
      const r = editing();
      r.picker.handleClick('box-solid', edge(3).sub);
      expect(r.picker.editRequest(VALUES, r.session)).toEqual({
        ...VALUES,
        expectedStatement: INFO.expectedStatement,
        before: BOUNDARY,
        profile: { mode: 'curves', picks: [{ kind: 'edge', shapeId: 'box-solid', index: 3 }] },
      });
      r.session.end('cancel');
    });

    it('previews a kept argument as what the engine resolved it to, and nothing until it has', () => {
      const r = editing();
      expect(r.picker.ghostProfile(r.options)).toBeNull();
      r.slot.setKeepSource({ kind: 'sketch', ...at(7, 11) });
      expect(r.picker.ghostProfile(r.options)).toEqual({ filePath: FILE, line: 7 });
      r.slot.setKeepSource({ kind: 'entities', entities: [edge(1), edge(2)] });
      expect(r.picker.ghostProfile(r.options)).toEqual({
        kind: 'edges', edges: [{ shapeId: 'box-solid', index: 1 }, { shapeId: 'box-solid', index: 2 }],
      });
      // Faces are no profile of a surface, and an expression has no address.
      r.slot.setKeepSource({ kind: 'entities', entities: [{ shapeId: 'box-solid', sub: { type: 'face', index: 0 } }] });
      expect(r.picker.ghostProfile(r.options)).toBeNull();
      r.slot.setKeepSource({ kind: 'opaque' });
      expect(r.picker.ghostProfile(r.options)).toBeNull();
      r.session.end('cancel');
    });
  });
});

describe('SurfaceProfilePicker — what a kept profile is, and what each kind says of it', () => {
  const face = { shapeId: 'box-solid', sub: { type: 'face' as const, index: 0 } };

  it('reads a statement the dialog offers as a sketch, a curve object as curves, a selection by what it selects', () => {
    const objects = scene();
    const sketches = collectExtrudeProfiles(objects);
    const kind = (source: SourceSlotRef | null) => SurfaceProfilePicker.keptKind(source, sketches, objects);
    expect(kind({ kind: 'sketch', ...at(2) })).toBe('sketch');
    expect(kind({ kind: 'sketch', ...at(7, 11) })).toBe('curves');
    expect(kind({ kind: 'entities', entities: [face] })).toBe('face');
    expect(kind({ kind: 'entities', entities: [edge(1), edge(2)] })).toBe('curves');
    // Not known: no answer yet, an expression, a statement the scene does not hold, a mixed or an empty selection.
    expect(kind(null)).toBeNull();
    expect(kind({ kind: 'opaque' })).toBeNull();
    expect(kind({ kind: 'sketch', ...at(40) })).toBeNull();
    expect(kind({ kind: 'entities', entities: [face, edge(1)] })).toBeNull();
    expect(kind({ kind: 'entities', entities: [] })).toBeNull();
  });

  it('reads a curve among the options of a dialog that offers wire sources (a sweep) as curves, not as a sketch', () => {
    const objects = scene();
    const sources = collectWireSources(objects);
    expect(sources.some(option => option.feature === 'curve' && option.line === 7)).toBe(true);
    expect(SurfaceProfilePicker.keptKind({ kind: 'sketch', ...at(7, 11) }, sources, objects)).toBe('curves');
    expect(SurfaceProfilePicker.keptKind({ kind: 'sketch', ...at(2) }, sources, objects)).toBe('sketch');
  });

  it('refuses a surface from a kept face and a solid from kept curves, and leaves the rest to the engine', () => {
    expect(SurfaceProfilePicker.keptRefusal(true, 'face')).toBe(FACE_PROFILE_KEPT);
    expect(SurfaceProfilePicker.keptRefusal(false, 'curves')).toBe(CURVE_PROFILE_KEPT);
    for (const surface of [true, false]) {
      expect(SurfaceProfilePicker.keptRefusal(surface, 'sketch')).toBeNull();
      expect(SurfaceProfilePicker.keptRefusal(surface, null)).toBeNull();
    }
    expect(SurfaceProfilePicker.keptRefusal(true, 'curves')).toBeNull();
    expect(SurfaceProfilePicker.keptRefusal(false, 'face')).toBeNull();
  });

  it('adds the Surface tab to the refusal of a solid from an open profile, whatever the feature, and none to a cut', () => {
    const open = (name: string) => `${name}: the profile is open, so it encloses nothing to fill.`;
    for (const name of ['extrude', 'revolve', 'sweep', 'loft']) {
      expect(SurfaceProfilePicker.explain(open(name))).toBe(`${open(name)} ${OPEN_PROFILE_HINT}`);
    }
    expect(OPEN_PROFILE_HINT).toContain('Surface');
    const cut = 'cut: the profile is open, so it encloses nothing to cut with.';
    expect(SurfaceProfilePicker.explain(cut)).toBe(`${cut} ${OPEN_CUT_HINT}`);
    expect(OPEN_CUT_HINT).not.toContain('Surface');

    const noFace = 'extrude: the source has no face to extrude.';
    expect(SurfaceProfilePicker.explain(noFace)).toBe(`${noFace} ${NO_FACE_HINT}`);
    const cutNoFace = 'cut: the source has no face to cut with.';
    expect(SurfaceProfilePicker.explain(cutNoFace)).toBe(cutNoFace);
  });

  it('reads any other reason as it came', () => {
    for (const reason of [
      'extrude: .thin() does not apply to a surface.',
      'extrude: the profile does not lie in a plane, so it has no extrude direction.',
      'Only a planar face can be extruded.',
    ]) {
      expect(SurfaceProfilePicker.explain(reason)).toBe(reason);
    }
  });
});

// What revolve and sweep share with extrude beside the above: a click the
// slot does not hold the viewport for is routed on, a pick of the dialog's
// own beside the profile resolves against the boundary too, the highlight
// with a hovered group, what a change of kind ends, the first scene of an
// edit, and the hints each feature's refusals get.
describe('SurfaceProfilePicker — what every profile dialog shares', () => {
  const VALUES = { op: 'new' as const, angle: 180, thin: null, surface: true as const };

  it('takes a click, a double-click and a right-click only while the slot holds the viewport, and says so of a click', async () => {
    server.loop = () => ({ rim: true, members: [edge(4), edge(5)] });
    server.groups = [{ kind: 'tangent', label: 'Tangent Chain', members: [edge(4), edge(5)] }] as SelectionGroup[];
    const r = rig();
    r.slot.reset('surface');
    r.setLive(false);
    expect(r.picker.handleClick('box-solid', edge(4).sub)).toBe(false);
    await r.picker.handleDoubleClick('box-solid', edge(4).sub);
    r.picker.handleContextMenu('box-solid', edge(4).sub, 10, 10);
    await settle();
    expect(r.slot.held()).toEqual({ kind: 'empty' });
    expect(server.count('api/selection/expand-loop')).toBe(0);
    expect(server.count('api/selection/groups')).toBe(0);

    r.setLive(true);
    expect(r.picker.handleClick('box-solid', edge(4).sub)).toBe(true);
    // An empty-space click is the slot's too: nothing lands, and nothing is routed on.
    expect(r.picker.handleClick(null, null)).toBe(true);
    expect(r.slot.held()).toEqual({ kind: 'edges', entities: [edge(4)] });
  });

  it('writes an edit against the boundary when a pick of the dialog\'s own rides beside a kept profile', () => {
    const r = rig();
    r.session.begin({ target: at(12, 13), index: 7, type: 'revolve', expectedStatement: "revolve('z', 180, br).surface()" });
    r.slot.seedKeep('br', 'surface');
    const axis = { kind: 'edge' as const, entity: edge(2) };
    expect(r.picker.editRequest({ ...VALUES, axis }, r.session, { picksBeside: true })).toEqual({
      ...VALUES, axis, expectedStatement: "revolve('z', 180, br).surface()",
      before: { index: 7, type: 'revolve', line: 12, column: 13 }, profile: { mode: 'keep' },
    });
    expect(r.picker.editRequest({ ...VALUES, axis: undefined }, r.session)).toMatchObject({ before: undefined });
    r.session.end('cancel');
  });

  it('lights what the slot holds with the edges a hovered group would add, and nothing while the sketch slot shows', () => {
    const r = rig();
    r.slot.reset('surface');
    r.picker.handleClick('box-solid', edge(4).sub);
    expect(r.picker.highlight([edge(4), edge(5)])).toEqual({ entities: [edge(4), edge(5)], wireIds: [] });
    r.slot.showKind('solid');
    expect(r.picker.highlight([edge(5)])).toEqual({ entities: [edge(5)], wireIds: [] });
  });

  it('ends region picking when Surface takes over, and the right-click menu when Solid does', async () => {
    server.groups = [{ kind: 'tangent', label: 'Tangent Chain', members: [edge(4), edge(5)] }] as SelectionGroup[];
    const r = rig();
    r.slot.showKind('surface');
    let stops = 0;
    const regions = { stop: () => { stops++; } };
    r.picker.handleContextMenu('box-solid', edge(4).sub, 10, 10);
    await settle();
    expect(r.menuItems()).toHaveLength(1);
    r.picker.syncKind(true, regions);
    expect(stops).toBe(1);
    expect(r.menuItems()).toHaveLength(1);
    r.picker.syncKind(false, regions);
    expect(stops).toBe(1);
    expect(r.container.querySelector<HTMLElement>('#fluidcad-extrude-profile-menu')?.classList.contains('hidden') ?? true).toBe(true);
  });

  it('drops edges picked before an edit\'s first scene, which were picked on another, and keeps them on the next', () => {
    const r = rig();
    r.slot.seedKeep('br', 'surface');
    r.picker.handleClick('box-solid', edge(4).sub);
    expect(r.slot.setScene(scene(), { dropEntities: false })).toBe(true);
    expect(r.slot.held()).toEqual({ kind: 'keep', source: null });
    r.picker.handleClick('box-solid', edge(4).sub);
    expect(r.slot.setScene(scene(), { dropEntities: false })).toBe(false);
    expect(r.slot.held()).toEqual({ kind: 'edges', entities: [edge(4)] });
  });

  it('offers a revolve\'s solid of curves a closed sketch, not a face, and gives a crossing profile the engine\'s hint', () => {
    const noFace = 'revolve: the source has no face to revolve.';
    expect(SurfaceProfilePicker.explain(noFace)).toBe(`${noFace} ${NO_FACE_SKETCH_HINT}`);
    expect(NO_FACE_SKETCH_HINT).not.toMatch(/\bface\b/);
    expect(SurfaceProfilePicker.explain('extrude: the source has no face to extrude.')).toContain(NO_FACE_HINT);
    const crossing = 'revolve: the profile crosses the axis.';
    expect(SurfaceProfilePicker.explain(crossing)).toBe(`${crossing} ${AXIS_CROSSING_HINT}`);
    const onAxis = 'revolve: the profile lies on the axis, so turning it makes nothing.';
    expect(SurfaceProfilePicker.explain(onAxis)).toBe(onAxis);
  });

  it('offers a sweep\'s solid of curves a closed sketch, and gives a surface along a path with a sharp corner the engine\'s hint', () => {
    const noFace = 'sweep: the source has no face to sweep.';
    expect(SurfaceProfilePicker.explain(noFace)).toBe(`${noFace} ${NO_FACE_SKETCH_HINT}`);
    const corner = 'sweep: a surface cannot be swept around a sharp corner yet.';
    expect(SurfaceProfilePicker.explain(corner)).toBe(`${corner} ${SHARP_CORNER_HINT}`);
    const fork = 'sweep path branches at (-40, 0, 30); a curve cannot fork.';
    expect(SurfaceProfilePicker.explain(fork)).toBe(fork);
  });

  it('names the statements it holds, a sketch of an edge picked on its own among them, for another slot of the dialog to stay off', () => {
    const r = rig();
    r.slot.showKind('surface');
    r.picker.handleTimelinePick(rowOf('sk2'));
    r.picker.handleClick('br-wire', edge(0, 'br-wire').sub);
    r.picker.handleClick('box-solid', edge(4).sub);
    expect(r.slot.statements()).toEqual([at(7, 11)]);
    r.slot.setEdgePicking(true);
    r.picker.handleSketchPick('tail-wire');
    expect(r.slot.statements()).toEqual([at(7, 11), at(2)]);
  });
});
