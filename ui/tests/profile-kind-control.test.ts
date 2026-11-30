// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { OpTabs, ThinControl } from '../src/interactive/create-feature/panel-controls';
import { ProfileKindControl, profileToolOffered } from '../src/interactive/create-feature/profile-kind';
import { collectSketchProfiles } from '../src/interactive/create-feature/sketch-profiles';
import { SketchSlotControl } from '../src/interactive/create-feature/sketch-slot';
import { CURVE_PROFILE_KEPT, FACE_PROFILE_KEPT } from '../src/interactive/create-feature/surface-profile-picker';
import type { SceneObjectRender } from '../src/types';
import { HELIX, SQUARE_LOOP } from './fixtures/edge-lines';

// The result kind of a dialog that sweeps one profile — extrude, revolve,
// sweep — whole: the Solid / Surface row with what each kind shows, the
// surface's own profile slot beside the sketch slot, the operation row an
// edit opens on, what the statement's own profile is and which kind it
// refuses, and the kind a create opens on: Surface over a curve or edges
// selected before the tool was opened, Solid otherwise. And the one rule by
// which such a tool is offered on a scene.

afterEach(() => {
  document.body.innerHTML = '';
});

const FILE = '/ws/vase.part.js';
const at = (line: number, column = 0) => ({ filePath: FILE, line, column });
const MESH = [{ vertices: [0, 0, 0, 1, 0, 0], normals: [], indices: [0, 1] }];

type Row = Record<string, unknown>;
const SKETCH: Row[] = [
  { id: 'sk', type: 'sketch', name: 'Sketch 1', isContainer: true, ownShapes: [], sceneShapes: [], sourceLocation: at(2) },
  {
    id: 'tail', type: 'line', parentId: 'sk', ownShapes: [], sourceLocation: at(3),
    sceneShapes: [{ shapeId: 'tail-wire', shapeType: 'edge', meshes: MESH }],
  },
];
const BOX: Row = {
  id: 'box', type: 'extrude', name: 'Extrude 1', ownShapes: [], sourceLocation: at(5),
  sceneShapes: [{ shapeId: 'box-solid', shapeType: 'solid', meshes: MESH }],
};
const BRIDGE: Row = {
  id: 'br', type: 'bridge', name: 'Bridge 1', ownShapes: [], sourceLocation: at(7, 11),
  sceneShapes: [{ shapeId: 'br-wire', shapeType: 'wire', meshes: MESH }],
};
const SHEET: Row = {
  id: 'wing', type: 'load', name: 'Load 1', ownShapes: [], sourceLocation: at(8),
  sceneShapes: [{ shapeId: 'wing-surface', shapeType: 'surface', meshes: MESH }],
};
const rows = (...list: Row[]) => list as unknown as SceneObjectRender[];
/** An edge of the bridge, as the viewer's selection holds it. */
const BRIDGE_EDGE = { shapeId: 'br-wire', sub: { type: 'edge' as const, index: 0 } };

function host(): HTMLDivElement {
  const el = document.createElement('div');
  document.body.appendChild(el);
  return el;
}

/**
 * A dialog's profile rows, operation row, thin walls and scope around the
 * kind, in the order the panels build them, over a sketch — and, `curve`, a
 * bridge (a curve of its own) — with `loneEdgeIsProfile` and
 * `openSelectionIsPath` as the dialog sets them.
 */
function dialog(opts: { loneEdgeIsProfile?: boolean; openSelectionIsPath?: boolean; curve?: boolean } = {}) {
  const tabsHost = host();
  const opTabsHost = host();
  const sketchHost = host();
  const slotHost = host();
  const thin = new ThinControl(host());
  const scope = { visible: true, setVisible(visible: boolean) { this.visible = visible; } };
  const opTabs = new OpTabs(opTabsHost, [
    { op: 'add', label: 'Add', title: '' },
    { op: 'remove', label: 'Remove', title: '' },
    { op: 'new', label: 'New', title: '' },
  ]);
  const sketches = new SketchSlotControl(sketchHost, { regions: true });
  sketches.reset(collectSketchProfiles(rows(...SKETCH)));
  const kind = new ProfileKindControl({
    tabsHost, slotHost, sketches, opTabs, opTabsHost, thin, scope,
    loneEdgeIsProfile: opts.loneEdgeIsProfile, openSelectionIsPath: opts.openSelectionIsPath,
  });
  // The service hands the slot the scene, whose sketch and curve rows it holds whole.
  kind.slot.setScene(opts.curve ? rows(...SKETCH, BRIDGE) : rows(...SKETCH), { dropEntities: true });
  const changes: number[] = [];
  kind.onChange = () => {
    changes.push(1);
    kind.apply();
  };
  const tab = (label: string) => [...tabsHost.querySelectorAll('button')].find(b => b.textContent === label)!;
  const shown = () => ({ sketch: !sketchHost.classList.contains('hidden'), surface: !slotHost.classList.contains('hidden') });
  const chips = () => [...slotHost.querySelectorAll<HTMLElement>('span.truncate[title]')].map(el => el.textContent);
  return { kind, opTabs, opTabsHost, sketches, thin, scope, changes, tab, shown, chips };
}

describe('ProfileKindControl — the kinds', () => {
  it('opens on Solid with the sketch slot, the operation row\'s operation and no flag', () => {
    const d = dialog();
    d.kind.open();
    d.kind.apply();
    expect(d.kind.surface).toBe(false);
    expect(d.shown()).toEqual({ sketch: true, surface: false });
    d.opTabs.setOp('remove');
    expect(d.kind.op()).toBe('remove');
    expect(d.kind.flag()).toEqual({});
    expect(d.kind.slot.held()).toEqual({ kind: 'empty' });
  });

  it('shows the surface\'s own slot on Surface, the sketch carried into it, and writes the statement new with the flag', () => {
    const d = dialog();
    d.kind.open();
    d.kind.apply();
    d.opTabs.setOp('remove');
    d.tab('Surface').click();
    expect(d.changes).toHaveLength(1);
    expect(d.shown()).toEqual({ sketch: false, surface: true });
    expect(d.opTabsHost.style.display).toBe('none');
    expect(d.scope.visible).toBe(false);
    expect(d.chips()).toEqual(['Last Sketch']);
    expect(d.kind.op()).toBe('new');
    expect(d.kind.flag()).toEqual({ surface: true });
    // The operation row was parked, not changed: Solid shows it again.
    d.tab('Solid').click();
    expect(d.kind.op()).toBe('remove');
  });

  it('opens a create on Surface over a curve selected before the tool was opened, holding it, and on Solid over nothing', () => {
    const d = dialog({ curve: true });
    d.kind.open([BRIDGE_EDGE]);
    d.kind.apply();
    expect(d.kind.surface).toBe(true);
    expect(d.shown()).toEqual({ sketch: false, surface: true });
    expect(d.kind.slot.held()).toMatchObject({ kind: 'object', row: { id: 'br' } });
    expect(d.chips()).toEqual(['Bridge 1']);
    expect(d.kind.flag()).toEqual({ surface: true });
    expect(d.changes).toEqual([]);

    d.kind.open();
    d.kind.apply();
    expect(d.kind.surface).toBe(false);
    expect(d.shown()).toEqual({ sketch: true, surface: false });
    expect(d.kind.slot.held()).toEqual({ kind: 'empty' });
  });

  it('opens on Solid over one edge of a body alone where the dialog may mean it for a slot of its own, and on Surface over two', () => {
    const lone = [{ shapeId: 'box-solid', sub: { type: 'edge' as const, index: 4 } }];
    const two = [...lone, { shapeId: 'box-solid', sub: { type: 'edge' as const, index: 5 } }];
    const extrude = dialog();
    extrude.kind.open(lone);
    expect(extrude.kind.surface).toBe(true);
    const revolve = dialog({ loneEdgeIsProfile: false, curve: true });
    revolve.kind.open(lone);
    expect(revolve.kind.surface).toBe(false);
    expect(revolve.kind.slot.held()).toEqual({ kind: 'empty' });
    revolve.kind.open(two);
    expect(revolve.kind.surface).toBe(true);
    revolve.kind.open([BRIDGE_EDGE]);
    expect(revolve.kind.surface).toBe(true);
  });

  it('sorts the selection by whether it is open where the dialog has a path slot: what closes is the profile, the open chain is answered', () => {
    const RING: Row = {
      id: 'ring', type: 'curve', name: 'Ring 1', ownShapes: [], sourceLocation: at(9),
      sceneShapes: [{ shapeId: 'ring-wire', shapeType: 'wire', meshes: SQUARE_LOOP }],
    };
    const COIL: Row = {
      id: 'coil', type: 'helix', name: 'Helix 1', ownShapes: [], sourceLocation: at(10),
      sceneShapes: [{ shapeId: 'coil-edge', shapeType: 'edge', meshes: [HELIX] }],
    };
    const ring = { shapeId: 'ring-wire', sub: { type: 'edge' as const, index: 2 } };
    const coil = { shapeId: 'coil-edge', sub: { type: 'edge' as const, index: 0 } };
    const sweep = dialog({ openSelectionIsPath: true });
    sweep.kind.slot.setScene(rows(...SKETCH, RING, COIL), { dropEntities: true });

    expect(sweep.kind.open([ring, coil])).toEqual([coil]);
    expect(sweep.kind.surface).toBe(true);
    expect(sweep.kind.slot.held()).toMatchObject({ kind: 'object', row: { id: 'ring' } });
    // The path alone leaves the kind as a new dialog has it.
    expect(sweep.kind.open([coil])).toEqual([coil]);
    expect(sweep.kind.surface).toBe(false);
    expect(sweep.kind.slot.held()).toEqual({ kind: 'empty' });
    // Without the option the whole selection is the profile, and nothing is answered.
    const extrude = dialog();
    extrude.kind.slot.setScene(rows(...SKETCH, RING, COIL), { dropEntities: true });
    expect(extrude.kind.open([ring, coil])).toEqual([]);
    expect(extrude.kind.surface).toBe(true);
    expect(extrude.chips()).toEqual(['Ring 1', 'Helix 1']);
  });
});

describe('ProfileKindControl — an edit', () => {
  it('opens a surface on Surface with its profile kept, and its parked operation row on the default', () => {
    const d = dialog();
    d.sketches.seedKeep('br');
    d.kind.openEdit({ surface: true, op: 'new', profileText: 'br' });
    d.kind.apply();
    expect(d.kind.surface).toBe(true);
    expect(d.chips()).toEqual(['Current: br']);
    expect(d.kind.slot.held()).toEqual({ kind: 'keep', source: null });
    d.tab('Solid').click();
    expect(d.kind.op()).toBe('add');
    expect(d.changes).toHaveLength(1);
  });

  it('opens a solid on Solid with its own operation', () => {
    const d = dialog();
    d.sketches.seedKeep('s');
    d.kind.openEdit({ op: 'remove', profileText: 's' });
    d.kind.apply();
    expect(d.kind.surface).toBe(false);
    expect(d.kind.op()).toBe('remove');
    expect(d.kind.flag()).toEqual({});
  });

  it('says what the statement\'s own profile is while the slot on show keeps it, and which kind refuses it', () => {
    const d = dialog();
    d.sketches.seedKeep('br');
    d.kind.openEdit({ surface: true, op: 'new', profileText: 'br' });
    d.kind.apply();
    expect(d.kind.keptOnShow()).toBeNull();
    expect(d.kind.setKept('curves')).toBe(true);
    expect(d.kind.setKept('curves')).toBe(false);
    expect(d.kind.keptKind).toBe('curves');
    expect(d.kind.keptOnShow()).toBe('curves');
    expect(d.kind.keptRefusal()).toBeNull();
    d.tab('Solid').click();
    expect(d.kind.keptRefusal()).toBe(CURVE_PROFILE_KEPT);
    // A sketch picked in its place keeps nothing: the solid can be made.
    d.sketches.selectByLocation(FILE, 2);
    d.sketches.setOptions(collectSketchProfiles(rows(...SKETCH)));
    d.sketches.selectByLocation(FILE, 2);
    expect(d.kind.keptOnShow()).toBeNull();
    expect(d.kind.keptRefusal()).toBeNull();

    d.kind.setKept('face');
    d.sketches.seedKeep('e.endFaces()');
    d.tab('Surface').click();
    expect(d.kind.keptRefusal()).toBe(FACE_PROFILE_KEPT);
  });

  it('forgets the kept profile with the next create or edit', () => {
    const d = dialog();
    d.kind.openEdit({ surface: true, op: 'new', profileText: 'br' });
    d.kind.setKept('curves');
    d.kind.open();
    expect(d.kind.keptKind).toBeNull();
    d.kind.setKept('face');
    d.kind.openEdit({ op: 'add', profileText: 's' });
    expect(d.kind.keptKind).toBeNull();
  });
});

describe('profileToolOffered — where a profile tool is offered', () => {
  it('offers the tool over a sketch, a solid, a curve, a surface and a blank document, and nothing else', () => {
    expect(profileToolOffered(rows(...SKETCH), 1, false)).toBe(true);
    expect(profileToolOffered(rows(BOX), 0, false)).toBe(true);
    expect(profileToolOffered(rows(SHEET), 0, false)).toBe(true);
    expect(profileToolOffered(rows(BRIDGE), 0, false)).toBe(true);
    expect(profileToolOffered([], 0, true)).toBe(true);
    expect(profileToolOffered([], 0, false)).toBe(false);
  });
});
