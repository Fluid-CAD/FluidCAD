// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

// Region picking needs no mode. For as long as a swept-feature dialog holds
// a sketch profile, the sketch's regions lie over it as the viewer's pick
// overlay: nothing is drawn and the whole sketch builds until the pointer
// finds a region — it lights up — and a click picks it. The dialog takes
// the layer off while a slot that picks faces holds the viewport.

vi.mock('../src/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api')>()),
  fetchSketchRegions: vi.fn(),
}));

import { Mesh, OrthographicCamera, Raycaster, Scene, Vector2 } from 'three';
import * as api from '../src/api';
import type { SketchRegionEntry } from '../src/api';
import type { PickOverlay } from '../src/interactive/pick-overlay';
import { RegionPickControl } from '../src/interactive/create-feature/region-pick-control';
import { RegionPicker, RegionProfileRef } from '../src/interactive/create-feature/region-picker';
import type { Viewer } from '../src/viewer';
import './dom-reset';

afterEach(() => {
  vi.clearAllMocks();
});

const SKETCH: RegionProfileRef = { filePath: '/ws/plate.fluid.js', line: 3 };
const OTHER: RegionProfileRef = { filePath: '/ws/plate.fluid.js', line: 9 };

/** A unit square in the XY plane with its lower-left corner at (x, 0). */
function square(key: string, x: number, extra: Partial<SketchRegionEntry> = {}): SketchRegionEntry {
  return {
    key,
    index: 0,
    name: null,
    items: [{ line: 4, callee: 'rect', far: false }],
    selected: false,
    meshes: [{
      vertices: [x, 0, 0, x + 1, 0, 0, x + 1, 1, 0, x, 1, 0],
      normals: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1],
      indices: [0, 1, 2, 0, 2, 3],
    }] as SketchRegionEntry['meshes'],
    ...extra,
  };
}

/**
 * A viewer looking straight down on a 4×4 window centred on the origin,
 * drawn on a 400×400 canvas: client (x, y) maps to world (x/100 − 2, 2 − y/100).
 */
function stubViewer() {
  const scene = new Scene();
  const camera = new OrthographicCamera(-2, 2, 2, -2, 0.1, 100);
  camera.position.set(0, 0, 10);
  const canvas = document.createElement('canvas');
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 400 }) as DOMRect;
  const state = { overlay: null as PickOverlay | null };
  const viewer = {
    sceneContext: {
      scene,
      renderer: { domElement: canvas },
      requestRender: () => {},
      createPickingRaycaster: (x: number, y: number) => {
        camera.updateMatrixWorld();
        const raycaster = new Raycaster();
        raycaster.setFromCamera(new Vector2(x, y), camera);
        return raycaster;
      },
    },
    setPickOverlay: (overlay: PickOverlay | null) => {
      state.overlay = overlay;
    },
  };
  return { viewer: viewer as unknown as Viewer, scene, state };
}

/** Client coordinates of a world point in the stub viewer's window. */
const at = (x: number, y: number): [number, number] => [(x + 2) * 100, (2 - y) * 100];

function mount(listed: SketchRegionEntry[]) {
  // The server numbers the regions: a position in its list is what tells
  // one from another, where two can share a key.
  const regions = listed.map((region, index) => ({ ...region, index }));
  vi.mocked(api.fetchSketchRegions).mockImplementation(async () => regions.map(region => ({ ...region })));
  const { viewer, scene, state } = stubViewer();
  const host = document.createElement('div');
  document.body.appendChild(host);
  const dialog = { profile: SKETCH as RegionProfileRef | null, pickable: true, changes: 0 };
  const picker = new RegionPicker(viewer, new RegionPickControl(host), {
    profile: () => dialog.profile,
    onChange: () => dialog.changes++,
    pickable: () => dialog.pickable,
  });
  /** The opacity each drawn region wears, by key; absent while it is not drawn. */
  const drawn = () => {
    const tints: Record<string, number> = {};
    scene.traverse(node => {
      const mesh = node as Mesh;
      if (mesh.isMesh && mesh.visible) {
        tints[(mesh.parent as unknown as { key: string }).key] = (mesh.material as { opacity: number }).opacity;
      }
    });
    return tints;
  };
  /** The positions of the drawn regions in the region list. */
  const lit = () => {
    const indexes = new Set<number>();
    scene.traverse(node => {
      const mesh = node as Mesh;
      if (mesh.isMesh && mesh.visible) {
        indexes.add((mesh.parent as unknown as { index: number }).index);
      }
    });
    return [...indexes].sort();
  };
  const settle = () => new Promise(resolve => setTimeout(resolve));
  return { picker, dialog, state, host, drawn, lit, settle };
}

describe('RegionPicker', () => {
  it('builds the whole sketch and draws nothing until a region is picked', async () => {
    const { picker, state, host, drawn, settle } = mount([square('a', -1.5), square('b', 0.5)]);
    picker.sync();
    await settle();
    expect(state.overlay).not.toBeNull();
    expect(picker.picks).toEqual([]);
    expect(picker.ghostPicks()).toBeUndefined();
    expect(drawn()).toEqual({});
    expect(host.textContent).toContain('Click a region to build only it');
  });

  it('lights the region under the pointer and lets go of it when the pointer leaves', async () => {
    const { picker, state, drawn, settle } = mount([square('a', -1.5), square('b', 0.5)]);
    picker.sync();
    await settle();
    const overlay = state.overlay!;
    expect(overlay.contains(...at(-1, 0.5))).toBe(true);
    expect(overlay.contains(...at(0, 0.5))).toBe(false);
    overlay.hoverAt(...at(-1, 0.5));
    expect(Object.keys(drawn())).toEqual(['a']);
    overlay.hoverAt(...at(1, 0.5));
    expect(Object.keys(drawn())).toEqual(['b']);
    overlay.clearHover();
    expect(drawn()).toEqual({});
  });

  it('picks a clicked region by its boundary, and drops it on a second click', async () => {
    const { picker, dialog, state, host, drawn, settle } = mount([square('a', -1.5), square('b', 0.5)]);
    picker.sync();
    await settle();
    state.overlay!.clickAt(...at(1, 0.5));
    expect(picker.picks).toEqual([{ items: [{ line: 4, callee: 'rect', far: false }] }]);
    expect(picker.ghostPicks()).toEqual(picker.picks);
    expect(dialog.changes).toBe(1);
    expect(Object.keys(drawn())).toEqual(['b']);
    expect(host.textContent).toContain('1 region');

    state.overlay!.clickAt(...at(1, 0.5));
    expect(picker.picks).toEqual([]);
    expect(picker.ghostPicks()).toBeUndefined();
    expect(drawn()).toEqual({});
  });

  it('keeps the clicked region lit under the pointer, a shade stronger than a picked one', async () => {
    const { picker, state, drawn, settle } = mount([square('a', -1.5), square('b', 0.5)]);
    picker.sync();
    await settle();
    const overlay = state.overlay!;
    overlay.clickAt(...at(-1, 0.5));
    const picked = drawn().a;
    overlay.hoverAt(...at(-1, 0.5));
    overlay.clickAt(...at(1, 0.5));
    overlay.hoverAt(...at(1, 0.5));
    expect(drawn().a).toBe(picked);
    expect(drawn().b).toBeGreaterThan(picked);
  });

  it('writes no regions once every region is picked — that is the whole sketch', async () => {
    const { picker, state, drawn, settle } = mount([square('a', -1.5), square('b', 0.5)]);
    picker.sync();
    await settle();
    state.overlay!.clickAt(...at(-1, 0.5));
    state.overlay!.clickAt(...at(1, 0.5));
    expect(picker.picks).toEqual([]);
    expect(picker.ghostPicks()).toBeUndefined();
    // Both stay lit, and a refetch still marks them.
    expect(Object.keys(drawn())).toEqual(['a', 'b']);
    picker.refresh();
    expect(vi.mocked(api.fetchSketchRegions).mock.calls.at(-1)![0].picks).toHaveLength(2);

    // Dropping one leaves the other as the only region built.
    state.overlay!.clickAt(...at(-1, 0.5));
    expect(picker.picks).toHaveLength(1);
  });

  it('goes back to the whole sketch from the row\'s ✕', async () => {
    const { picker, state, host, drawn, settle } = mount([square('a', -1.5), square('b', 0.5)]);
    picker.sync();
    await settle();
    state.overlay!.clickAt(...at(-1, 0.5));
    host.querySelector('button')!.click();
    expect(picker.picks).toEqual([]);
    expect(drawn()).toEqual({});
  });

  it('names a region the sketch already declares, and leaves one it cannot write unpicked', async () => {
    const { picker, state, drawn, settle } = mount([
      square('a', -1.5, { name: 'pocket' }),
      square('b', 0.5, { items: [] }),
    ]);
    picker.sync();
    await settle();
    state.overlay!.clickAt(...at(-1, 0.5));
    state.overlay!.clickAt(...at(1, 0.5));
    expect(picker.picks).toEqual([{ name: 'pocket', items: [{ line: 4, callee: 'rect', far: false }] }]);
    expect(Object.keys(drawn())).toEqual(['a']);
  });

  it('picks one of two regions that read the same, by its place in the list and with its own corner', async () => {
    // Two bumps a wavy spline cuts off a line: one key, one boundary, and a
    // corner each that tells them apart.
    const l1 = { line: 4, callee: 'line' };
    const sp1 = { line: 5, callee: 'spline' };
    const items = [{ ...l1, far: false }, { ...sp1, far: true }];
    const bump = (x: number, n: number) => square('line#1 far(spline#1)', x, { items, crossing: { a: l1, b: sp1, n } });
    const { picker, state, lit, settle } = mount([bump(-1.5, 1), bump(0.5, 5)]);
    picker.sync();
    await settle();
    const overlay = state.overlay!;

    overlay.hoverAt(...at(1, 0.5));
    expect(lit()).toEqual([1]);
    overlay.clearHover();
    expect(lit()).toEqual([]);
    overlay.clickAt(...at(1, 0.5));
    expect(lit()).toEqual([1]);
    expect(picker.picks).toEqual([{ items, crossing: { a: l1, b: sp1, n: 5 } }]);
    expect(picker.ghostPicks()).toEqual(picker.picks);
    // The refetch sends the corner, so the server marks that bump alone.
    picker.refresh();
    expect(vi.mocked(api.fetchSketchRegions).mock.calls.at(-1)![0].picks).toEqual(picker.picks);

    // Its twin is picked beside it — every region, so the whole sketch — and dropped alone.
    overlay.clickAt(...at(-1, 0.5));
    expect(lit()).toEqual([0, 1]);
    expect(picker.picks).toEqual([]);
    overlay.clickAt(...at(1, 0.5));
    expect(lit()).toEqual([0]);
    expect(picker.picks).toEqual([{ items, crossing: { a: l1, b: sp1, n: 1 } }]);
  });

  it('hands the picks out as copies, corner included', async () => {
    const l1 = { line: 4, callee: 'line' };
    const sp1 = { line: 5, callee: 'spline' };
    const { picker, state, settle } = mount([
      square('a', -1.5, { items: [{ ...l1, far: false }], crossing: { a: l1, b: sp1, n: 2 } }),
      square('b', 0.5),
    ]);
    picker.sync();
    await settle();
    state.overlay!.clickAt(...at(-1, 0.5));
    const first = picker.picks;
    first[0].crossing!.a.line = 99;
    first[0].crossing!.n = 7;
    expect(picker.picks).toEqual([{ items: [{ ...l1, far: false }], crossing: { a: l1, b: sp1, n: 2 } }]);
  });

  it('takes the layer off while the dialog picks faces, keeping the picks', async () => {
    const { picker, dialog, state, host, settle } = mount([square('a', -1.5), square('b', 0.5)]);
    picker.sync();
    await settle();
    state.overlay!.clickAt(...at(-1, 0.5));
    dialog.pickable = false;
    picker.sync();
    expect(state.overlay).toBeNull();
    expect(picker.picks).toHaveLength(1);
    expect(host.textContent).toContain('1 region');

    dialog.pickable = true;
    picker.sync();
    await settle();
    expect(state.overlay).not.toBeNull();
    // The refetch carries the picks, so the server marks them on the way back.
    expect(vi.mocked(api.fetchSketchRegions).mock.calls.at(-1)![0].picks).toHaveLength(1);
  });

  it('drops the picks with the sketch they belong to, and the layer with the profile', async () => {
    const { picker, dialog, state, settle } = mount([square('a', -1.5), square('b', 0.5)]);
    picker.sync();
    await settle();
    state.overlay!.clickAt(...at(-1, 0.5));
    dialog.profile = OTHER;
    picker.sync();
    expect(picker.picks).toEqual([]);
    expect(vi.mocked(api.fetchSketchRegions).mock.calls.at(-1)![0].profile).toEqual(OTHER);

    dialog.profile = null;
    picker.sync();
    expect(state.overlay).toBeNull();
  });

  it('starts an edit from the statement\'s own region names', async () => {
    const { picker, drawn, settle } = mount([square('a', -1.5, { name: 'pocket', selected: true }), square('b', 0.5)]);
    picker.seed(['pocket']);
    picker.sync();
    await settle();
    expect(vi.mocked(api.fetchSketchRegions).mock.calls.at(-1)![0].picks).toEqual([{ name: 'pocket' }]);
    expect(picker.ghostPicks()).toEqual([{ name: 'pocket' }]);
    expect(Object.keys(drawn())).toEqual(['a']);
  });
});
