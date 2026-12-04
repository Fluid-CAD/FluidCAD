import { describe, it, expect, vi } from "vitest";
import { setupOC, render } from "./setup.js";
import sketch from "../core/sketch.js";
import extrude from "../core/extrude.js";
import axis from "../core/axis.js";
import loft from "../core/loft.js";
import plane from "../core/plane.js";
import revolve from "../core/revolve.js";
import sweep from "../core/sweep.js";
import helix from "../core/helix.js";
import chamfer from "../core/chamfer.js";
import fillet from "../core/fillet.js";
import rib from "../core/rib.js";
import repeat from "../core/repeat.js";
import hole from "../core/hole.js";
import color from "../core/color.js";
import copy from "../core/copy.js";
import translate from "../core/translate.js";
import rotate from "../core/rotate.js";
import shell from "../core/shell.js";
import part from "../core/part.js";
import connector from "../core/connector.js";
import select from "../core/select.js";
import { face } from "../filters/index.js";
import { Connector } from "../features/connector.js";
import { arc, bezier, circle, line } from "../core/2d/index.js";
import { Sketch } from "../features/2d/sketch.js";
import { SceneObject } from "../common/scene-object.js";
import { BooleanOps } from "../oc/boolean-ops.js";
import { EdgeOps } from "../oc/edge-ops.js";
import { Explorer } from "../oc/explorer.js";
import { FaceQuery } from "../oc/face-query.js";
import { ShapeOps } from "../oc/shape-ops.js";
import {
  buildFeatureGhost, Copy2DGhostRequest, CopyGhostRequest, ExtrudeGhostRequest, FeatureGhostResult,
  Mirror2DGhostRequest,
  Fillet2DGhostRequest, GhostPathRef, GhostSectionRef, LoftGhostRequest, MirrorGhostRequest,
  OffsetGhostRequest, RepeatGhostRequest, RevolveGhostRequest, RibGhostRequest, HoleGhostRequest, RotateGhostRequest,
  GhostPlaneRef, SplitGhostRequest, SweepGhostRequest, TranslateGhostRequest,
} from "../rendering/feature-ghost.js";
import { DEFAULT_MESH_CONFIG } from "../oc/mesh.js";
import { getSceneManager } from "../scene-manager.js";
import { Scene, SceneObjectMesh } from "../rendering/scene.js";
import { coincident, horizontal, vertical, fix, distance } from "../core/constraints/index.js";
import { Extrude } from "../features/extrude.js";
import { ExtrudeToFace } from "../features/extrude-to-face.js";
import { Face } from "../common/face.js";
import { Shape } from "../common/shape.js";
import { MeshBuilder } from "../rendering/mesh-builder.js";
import { testRect } from "./helpers/profiles.js";
import { runFluid, FLUID_FILE } from "./helpers/run-fluid.js";
import { buildSketchRegions } from "../rendering/sketch-regions.js";
import type { RegionPick } from "../features/2d/regions/region-wire.js";

const FILE = '/tmp/ghost-test.fluid.js';

const BASE: Omit<ExtrudeGhostRequest, 'profile'> = {
  feature: 'extrude',
  op: 'add',
  distance: 10,
  distance2: null,
  symmetric: false,
  draft: null,
  endOffset: null,
  drill: true,
  thin: null,
};

function ghost(scene: Scene, line: number, overrides: Partial<ExtrudeGhostRequest> = {}) {
  return buildFeatureGhost(
    scene,
    { ...BASE, ...overrides, profile: { filePath: FILE, line } },
    DEFAULT_MESH_CONFIG,
  );
}

const REVOLVE_BASE: Omit<RevolveGhostRequest, 'profile'> = {
  feature: 'revolve',
  op: 'add',
  angle: 360,
  symmetric: false,
  thin: null,
  axis: { kind: 'standard', axis: 'y' },
};

function revolveGhost(scene: Scene, line: number, overrides: Partial<RevolveGhostRequest> = {}) {
  return buildFeatureGhost(
    scene,
    { ...REVOLVE_BASE, ...overrides, profile: { filePath: FILE, line } },
    DEFAULT_MESH_CONFIG,
  );
}

/** A sketch addressable by source location, the way the parser records one. */
function locatedSketch(line: number, draw: () => void, on: 'xy' | 'xz' | 'yz' = 'xy'): Sketch {
  const s = sketch(on, draw) as Sketch;
  s.setSourceLocation({ filePath: FILE, line, column: 0 });
  return s;
}

/** The same, on an offset parallel plane — the second section of a loft. */
function locatedSketchAt(line: number, offset: number, draw: () => void): Sketch {
  const s = sketch(plane("xy", { offset }), draw) as Sketch;
  s.setSourceLocation({ filePath: FILE, line, column: 0 });
  return s;
}

/** The extent of a ghost body's face mesh, straight off the returned vertices. */
function bounds(result: FeatureGhostResult, solid = 0) {
  if (!result.ok) {
    throw new Error(`ghost refused: ${'reason' in result ? result.reason : ''}`);
  }
  const faces = result.solids[solid].meshes.find(m => m.label === 'solid-faces')!;
  const along = (offset: number) => faces.vertices.filter((_, i) => i % 3 === offset);
  const [xs, ys, zs] = [along(0), along(1), along(2)];
  return {
    minX: Math.min(...xs), maxX: Math.max(...xs),
    minY: Math.min(...ys), maxY: Math.max(...ys),
    minZ: Math.min(...zs), maxZ: Math.max(...zs),
  };
}

/** Why a ghost refused, or '' when it didn't. */
function refusal(result: FeatureGhostResult): string {
  return 'reason' in result ? result.reason : '';
}

/** The scene box's top face, as a viewport pick names it. */
function topFace(scene: Scene): { shapeId: string; index: number } {
  for (const obj of scene.getAllSceneObjects()) {
    for (const shape of obj.getAddedShapes()) {
      if (!shape.isSolid()) {
        continue;
      }
      const top = ShapeOps.getBoundingBox(shape).maxZ;
      const faces = Explorer.findFacesWrapped(shape);
      try {
        for (let index = 0; index < faces.length; index++) {
          const box = ShapeOps.getBoundingBox(faces[index]);
          if (Math.abs(box.minZ - top) < 1e-6 && Math.abs(box.maxZ - top) < 1e-6) {
            return { shapeId: shape.id, index };
          }
        }
      } finally {
        for (const face of faces) {
          face.dispose();
        }
      }
    }
  }
  throw new Error('no top face in the scene');
}

describe("feature ghost", () => {
  setupOC();

  it("meshes the body the dialog's values would build", () => {
    locatedSketch(5, () => { testRect(100, 50); });
    const scene = render();

    const result = ghost(scene, 5);

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.solids).toHaveLength(1);
    const labels = result.solids[0].meshes.map(m => m.label);
    expect(labels).toContain('solid-faces');
    expect(labels).toContain('solid-edges');
  });

  it("finds the profile through the live-render buffer's path prefix", () => {
    const s = locatedSketch(5, () => { testRect(100, 50); });
    s.setSourceLocation({ filePath: `virtual:live-render:${FILE}`, line: 5, column: 0 });
    const scene = render();

    expect(ghost(scene, 5).ok).toBe(true);
  });

  it("refuses a profile the scene doesn't hold", () => {
    locatedSketch(5, () => { testRect(100, 50); });
    const scene = render();

    const result = ghost(scene, 99);

    expect(result.ok).toBe(false);
  });

  /**
   * The edit dialog's keep-profile path: the statement being edited has
   * already consumed its own sketch, whose shapes are recorded as removed.
   * Reading them back is what makes an edit-mode ghost possible at all.
   */
  it("still sweeps a profile the edited statement already consumed", () => {
    locatedSketch(5, () => { testRect(100, 50); });
    extrude(20);
    const scene = render();

    const result = ghost(scene, 5, { distance: 30 });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.solids).toHaveLength(1);
    const faces = result.solids[0].meshes.find(m => m.label === 'solid-faces');
    const zs = faces!.vertices.filter((_, i) => i % 3 === 2);
    expect(Math.min(...zs)).toBeCloseTo(0, 3);
    expect(Math.max(...zs)).toBeCloseTo(30, 3);
  });

  it("sizes a through-all cut to the model, not the kernel's 100 m stand-in", () => {
    locatedSketch(5, () => { testRect(100, 50); });
    extrude(20);
    const scene = render();

    const result = ghost(scene, 5, { op: 'remove', distance: null });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    const faces = result.solids[0].meshes.find(m => m.label === 'solid-faces');
    const zs = faces!.vertices.filter((_, i) => i % 3 === 2);
    // The solid reaches z = 20; the ghost clears it with a margin and stops.
    expect(Math.min(...zs)).toBeLessThan(-20);
    expect(Math.min(...zs)).toBeGreaterThan(-100);
    expect(Math.max(...zs)).toBeCloseTo(0, 3);
  });
});

/**
 * The "Up to face" directions. The target is resolved against the rendered
 * scene — a picked face by its viewport address, a first/last-face literal
 * by the kernel's own reach test over every scene face — and the sweep is
 * the applied feature's (FaceBoundedSweep), so the ghost ends exactly where
 * the apply will.
 */
describe("feature ghost — up to face", () => {
  setupOC();

  /** A slab across the extrusion path: `thickness` tall, standing at `z`. */
  function slabAcrossPath(z: number, thickness: number): void {
    sketch(plane("xy", { offset: z }), () => { testRect(80, 80, { at: [-25, -25] }); });
    extrude(thickness).new();
  }

  /** A wall beside the path — tall, near, and never in the way. */
  function wallBesidePath(): void {
    sketch("xy", () => { testRect(10, 50, { at: [40, -25] }); });
    extrude(200).new();
  }

  /** The first scene face the predicate accepts, as a viewport pick names it. */
  function pickFace(scene: Scene, accept: (face: Face) => boolean): { shapeId: string; index: number } {
    for (const obj of scene.getAllSceneObjects()) {
      for (const shape of obj.getAddedShapes()) {
        if (!shape.isSolid()) {
          continue;
        }
        const faces = Explorer.findFacesWrapped(shape);
        try {
          const index = faces.findIndex(accept);
          if (index >= 0) {
            return { shapeId: shape.id, index };
          }
        } finally {
          for (const face of faces) {
            face.dispose();
          }
        }
      }
    }
    throw new Error('no such face in the scene');
  }

  /** A shape's extent off its own mesh — like-for-like with {@link bounds}. */
  function meshBounds(shape: Shape) {
    const meshes = new MeshBuilder(DEFAULT_MESH_CONFIG).build(shape)!;
    const faces = meshes.find(m => m.label === 'solid-faces')!;
    const along = (offset: number) => faces.vertices.filter((_, i) => i % 3 === offset);
    const [xs, ys, zs] = [along(0), along(1), along(2)];
    return {
      minX: Math.min(...xs), maxX: Math.max(...xs),
      minY: Math.min(...ys), maxY: Math.max(...ys),
      minZ: Math.min(...zs), maxZ: Math.max(...zs),
    };
  }

  it("ends on a picked parallel face exactly where the apply does", () => {
    sketch("xy", () => { testRect(100, 50); });
    extrude(50);
    locatedSketch(7, () => { testRect(30, 30, { at: [200, 0] }); });
    const scene = render();

    const result = ghost(scene, 7, { distance: null, toFace: { kind: 'face', ...topFace(scene) } });

    expect(refusal(result)).toBe('');
    const box = bounds(result);
    expect(box.minZ).toBeCloseTo(0, 3);
    expect(box.maxZ).toBeCloseTo(50, 3);
    expect(box.minX).toBeCloseTo(200, 3);
    expect(box.maxX).toBeCloseTo(230, 3);
  });

  it("sweeps a cut's tool to the face the same way", () => {
    sketch("xy", () => { testRect(100, 50); });
    extrude(50);
    locatedSketch(7, () => { testRect(30, 30, { at: [200, 0] }); });
    const scene = render();

    const result = ghost(scene, 7, { op: 'remove', distance: null, toFace: { kind: 'face', ...topFace(scene) } });

    const box = bounds(result);
    expect(box.minZ).toBeCloseTo(0, 3);
    expect(box.maxZ).toBeCloseTo(50, 3);
  });

  it("stops at the first face the sweep runs into, and runs on to the last", () => {
    slabAcrossPath(30, 10);
    slabAcrossPath(60, 10);
    wallBesidePath();
    locatedSketch(9, () => { testRect(30, 30); });
    const scene = render();

    const first = ghost(scene, 9, { distance: null, toFace: { kind: 'first-face' } });
    const last = ghost(scene, 9, { distance: null, toFace: { kind: 'last-face' } });

    expect(bounds(first).maxZ).toBeCloseTo(30, 3);
    expect(bounds(last).maxZ).toBeCloseTo(70, 3);
    expect(bounds(first).minZ).toBeCloseTo(0, 3);
  });

  it("tells the dialog when nothing lies ahead of a first-face sweep", () => {
    wallBesidePath();
    locatedSketch(9, () => { testRect(30, 30); });
    const scene = render();

    const result = ghost(scene, 9, { distance: null, toFace: { kind: 'first-face' } });

    expect(result.ok).toBe(false);
    expect(refusal(result)).toMatch(/No face lies ahead/);
    expect('surface' in result && result.surface).toBe(true);
  });

  it("refuses a picked face the scene no longer holds, quietly", () => {
    locatedSketch(7, () => { testRect(30, 30); });
    const scene = render();

    const result = ghost(scene, 7, { distance: null, toFace: { kind: 'face', shapeId: 'gone', index: 0 } });

    expect(result.ok).toBe(false);
    expect(refusal(result)).toBe('That face is not in the rendered scene.');
    expect('surface' in result && result.surface).toBeFalsy();
  });

  /** The edit dialog: the statement's own profile reads back though it is consumed. */
  it("still sweeps a profile the edited up-to-face statement already consumed", () => {
    sketch("xy", () => { testRect(100, 50); });
    const base = extrude(50) as Extrude;
    locatedSketch(7, () => { testRect(30, 30, { at: [200, 0] }); });
    extrude(base.endFaces());
    const scene = render();

    const result = ghost(scene, 7, { distance: null, toFace: { kind: 'face', ...topFace(scene) } });

    expect(refusal(result)).toBe('');
    expect(bounds(result).maxZ).toBeCloseTo(50, 3);
  });

  it("matches the applied feature against a conical target", () => {
    sketch("top", () => { circle([0, 0], 50); });
    const base = extrude(50).draft(-8) as Extrude;
    const slot = sketch(plane("front", 50), () => {
      const side1 = line([-5, 10], [-5, 30]);
      const capTop = arc([-5, 30], [5, 30], [0, 30]).cw();
      const side2 = line([5, 30], [5, 10]);
      const capBottom = arc([5, 10], [-5, 10], [0, 10]).cw();
      coincident(side1.end(), capTop.start());
      coincident(capTop.end(), side2.start());
      coincident(side2.end(), capBottom.start());
      coincident(capBottom.end(), side1.start());
    }) as Sketch;
    slot.setSourceLocation({ filePath: FILE, line: 9, column: 0 });
    let scene = render();
    const cone = pickFace(scene, face => FaceQuery.getSurfaceType(face) === 'cone');

    const previewed = bounds(ghost(scene, 9, { distance: null, toFace: { kind: 'face', ...cone } }));

    const applied = extrude(base.sideFaces()).new() as ExtrudeToFace;
    scene = render();
    expect(applied.getShapes()).toHaveLength(1);
    const built = meshBounds(applied.getShapes()[0]);
    for (const side of ['minX', 'maxX', 'minY', 'maxY', 'minZ', 'maxZ'] as const) {
      expect(previewed[side]).toBeCloseTo(built[side], 3);
    }
  });
});

/**
 * The revolve branch. A profile straddling the axis can't be swept at all, so
 * these sit off to the side, where the ring they produce reads straight off
 * the mesh: a 20×10 section from x = 60 to 80 in the xy plane sweeps an
 * annulus 60…80 out from the y axis, 10 tall.
 */
describe("feature ghost — regions", () => {
  setupOC();

  /**
   * Two concentric circles drawn from `.fluid.js` source so the statements
   * carry source lines: the ring (declared `outer`) and the disc inside it
   * (undeclared — a pick of it travels by its boundary).
   */
  function concentric(): { line: number; scene: Scene } {
    const { s } = runFluid(`
      const s = sketch("xy", () => {
        const outer = circle([0, 0], 40);
        const inner = circle([0, 0], 20);
        region('outer', outer);
      });
      return { s };
    `) as { s: Sketch };
    return { line: s.getSourceLocation()!.line, scene: render() };
  }

  /** The disc by its boundary: the inner circle's statement, two lines below the sketch call. */
  const discPick = (line: number) => ({ items: [{ line: line + 2, callee: 'circle', far: false }] });

  const ghostWithRegions = (scene: Scene, line: number, regions: RegionPick[] | undefined) =>
    buildFeatureGhost(
      scene,
      { ...BASE, regions, profile: { filePath: FLUID_FILE, line } },
      DEFAULT_MESH_CONFIG,
    );

  it("lists every region of the profile with its name, its writable boundary and the picks marked", () => {
    const { line, scene } = concentric();

    const result = buildSketchRegions(scene, { profile: { filePath: FLUID_FILE, line }, picks: [discPick(line)] }, DEFAULT_MESH_CONFIG);

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.regions.map(r => r.key).sort()).toEqual(['circle#1', 'circle#2']);
    const ring = result.regions.find(r => r.key === 'circle#1')!;
    const disc = result.regions.find(r => r.key === 'circle#2')!;
    expect(ring.name).toBe('outer');
    expect(ring.items).toEqual([{ line: line + 1, callee: 'circle', far: false }]);
    expect(ring.selected).toBe(false);
    expect(disc.name).toBeNull();
    expect(disc.items).toEqual([{ line: line + 2, callee: 'circle', far: false }]);
    expect(disc.selected).toBe(true);
    for (const region of result.regions) {
      expect(region.meshes.length).toBeGreaterThan(0);
      expect(region.meshes[0].indices.length).toBeGreaterThan(0);
    }
  });

  it("still lists the regions of a profile the edited statement already consumed", () => {
    const { s } = runFluid(`
      const s = sketch("xy", () => {
        const outer = circle([0, 0], 40);
        const inner = circle([0, 0], 20);
        region('outer', outer);
      });
      extrude(10, s).region('outer');
      return { s };
    `) as { s: Sketch };
    const line = s.getSourceLocation()!.line;
    const scene = render();

    const result = buildSketchRegions(scene, { profile: { filePath: FLUID_FILE, line }, picks: [{ name: 'outer' }] }, DEFAULT_MESH_CONFIG);

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.regions.map(r => [r.key, r.selected]).sort()).toEqual([['circle#1', true], ['circle#2', false]]);
  });

  it("refuses a profile the scene doesn't hold", () => {
    const { scene } = concentric();
    const result = buildSketchRegions(scene, { profile: { filePath: FLUID_FILE, line: 99 }, picks: [] }, DEFAULT_MESH_CONFIG);
    expect(result.ok).toBe(false);
  });

  it("builds only the picked regions, and nothing for the bare .region()", () => {
    const { line, scene } = concentric();

    const disc = ghostWithRegions(scene, line, [discPick(line)]);
    expect(disc.ok).toBe(true);
    if (!disc.ok) {
      return;
    }
    expect(disc.solids).toHaveLength(1);
    // Mesh vertices sit on the circle's discretization, so the extent lands
    // within a facet of the radius rather than on it.
    const box = bounds(disc);
    expect(box.maxX).toBeCloseTo(10, 0);
    expect(box.minX).toBeCloseTo(-10, 0);

    const ring = ghostWithRegions(scene, line, [{ name: 'outer' }]);
    expect(ring.ok).toBe(true);
    if (!ring.ok) {
      return;
    }
    expect(bounds(ring).maxX).toBeCloseTo(20, 0);

    const nothing = ghostWithRegions(scene, line, []);
    expect(nothing.ok).toBe(true);
    if (!nothing.ok) {
      return;
    }
    expect(nothing.solids).toHaveLength(0);
  });

  it("shows what resolved when a pick names no region", () => {
    const { line, scene } = concentric();
    const result = ghostWithRegions(scene, line, [discPick(line), { name: 'gone' }]);
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.solids).toHaveLength(1);
    expect(bounds(result).maxX).toBeCloseTo(10, 0);
  });

  /**
   * A spline weaving across a line: three bumps over it that all read
   * `line#1 far(spline#1)`. Their boundaries are the same; each travels
   * with the corner that tells it apart.
   */
  function wavy(declarations = ''): { line: number; scene: Scene } {
    const { s } = runFluid(`
      const s = sketch("xy", () => {
        const l1 = line([-100, 0], [100, 0]);
        const sp1 = spline([-90, -20], [-60, 20], [-30, -20], [0, 20], [30, -20], [60, 20], [90, -20]);
        ${declarations}
      });
      return { s };
    `) as { s: Sketch };
    return { line: s.getSourceLocation()!.line, scene: render() };
  }

  it("lists look-alike regions under one key, each with its own index, corner and name", () => {
    const { line, scene } = wavy(`region('last', l1, far(sp1), crossing(l1, sp1, 5));`);

    const result = buildSketchRegions(scene, { profile: { filePath: FLUID_FILE, line }, picks: [] }, DEFAULT_MESH_CONFIG);

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    const l1 = { line: line + 1, callee: 'line' };
    const sp1 = { line: line + 2, callee: 'spline' };
    const bumps = result.regions.filter(r => r.key === 'line#1 far(spline#1)');
    expect(bumps).toHaveLength(3);
    expect(new Set(result.regions.map(r => r.index)).size).toBe(result.regions.length);
    for (const bump of bumps) {
      expect(bump.items).toEqual([{ ...l1, far: false }, { ...sp1, far: true }]);
    }
    expect(bumps.map(r => [r.crossing, r.name])).toEqual([
      [{ a: l1, b: sp1, n: 1 }, null],
      [{ a: l1, b: sp1, n: 5 }, 'last'],
      [{ a: l1, b: sp1, n: 3 }, null],
    ]);
  });

  it("marks and builds the one look-alike a pick's corner names", () => {
    const { line, scene } = wavy();
    const l1 = { line: line + 1, callee: 'line' };
    const sp1 = { line: line + 2, callee: 'spline' };
    const items = [{ ...l1, far: false }, { ...sp1, far: true }];
    const pick = { items, crossing: { a: l1, b: sp1, n: 5 } };

    const listed = buildSketchRegions(scene, { profile: { filePath: FLUID_FILE, line }, picks: [pick] }, DEFAULT_MESH_CONFIG);
    expect(listed.ok).toBe(true);
    if (!listed.ok) {
      return;
    }
    const selected = listed.regions.filter(r => r.selected);
    expect(selected).toHaveLength(1);
    expect(selected[0].crossing).toEqual(pick.crossing);

    const ghost = ghostWithRegions(scene, line, [pick]);
    expect(ghost.ok).toBe(true);
    if (!ghost.ok) {
      return;
    }
    expect(ghost.solids).toHaveLength(1);
    expect(bounds(ghost).minX).toBeCloseTo(48.9, 0);
    expect(bounds(ghost).maxX).toBeCloseTo(86.0, 0);

    // The same boundary without its corner names three regions, so none.
    const bare = buildSketchRegions(scene, { profile: { filePath: FLUID_FILE, line }, picks: [{ items }] }, DEFAULT_MESH_CONFIG);
    expect(bare.ok && bare.regions.filter(r => r.selected)).toEqual([]);
  });
});

describe("feature ghost — revolve", () => {
  setupOC();

  /** The 20×10 section spanning x 60…80, y ±5 — the ring's cross-section. */
  function ringSection(line = 5): Sketch {
    return locatedSketch(line, () => { testRect(20, 10, { at: [60, -5] }); });
  }

  /** A world-axis `axis()` statement the way the parser records one. */
  function locatedAxis(line: number, standard: 'x' | 'y' | 'z'): SceneObject {
    const a = axis(standard) as unknown as SceneObject;
    a.setSourceLocation({ filePath: FILE, line, column: 0 });
    return a;
  }

  it("sweeps the profile all the way around a world axis", () => {
    ringSection();
    const scene = render();

    const result = revolveGhost(scene, 5);

    expect(result.ok).toBe(true);
    const box = bounds(result);
    expect(box.maxX).toBeCloseTo(80, 0);
    expect(box.minX).toBeCloseTo(-80, 0);
    expect(box.maxZ).toBeCloseTo(80, 0);
    expect(box.minZ).toBeCloseTo(-80, 0);
    expect(box.maxY).toBeCloseTo(5, 3);
    expect(box.minY).toBeCloseTo(-5, 3);
  });

  it("stops at the dialog's angle", () => {
    ringSection();
    const scene = render();

    const box = bounds(revolveGhost(scene, 5, { angle: 90 }));

    // A quarter turn about +y carries +x round to -z and no further.
    expect(box.maxX).toBeCloseTo(80, 0);
    expect(box.minX).toBeCloseTo(0, 0);
    expect(box.maxZ).toBeCloseTo(0, 0);
    expect(box.minZ).toBeCloseTo(-80, 0);
  });

  it("splits a symmetric sweep across the sketch plane", () => {
    ringSection();
    const scene = render();

    const box = bounds(revolveGhost(scene, 5, { angle: 90, symmetric: true }));

    // The same quarter turn, rotated back 45° — ±80·sin45° either side of +x.
    expect(box.maxZ).toBeCloseTo(80 * Math.SQRT1_2, 0);
    expect(box.minZ).toBeCloseTo(-80 * Math.SQRT1_2, 0);
    // The body straddles the sketch plane instead of merely ending at it.
    expect(box.maxX).toBeGreaterThan(70);
  });

  it("sweeps around an axis() statement named by call site", () => {
    locatedAxis(3, 'y');
    ringSection();
    const scene = render();

    const box = bounds(revolveGhost(scene, 5, {
      axis: { kind: 'axis', filePath: FILE, line: 3 },
    }));

    expect(box.maxX).toBeCloseTo(80, 0);
    expect(box.minX).toBeCloseTo(-80, 0);
  });

  /**
   * The edit dialog's keep-axis path: the revolve being edited has already
   * consumed its own axis statement, which drops that axis's guide line from
   * the scene. The axis it stored survives that, and the ghost reads it.
   */
  it("still sweeps around an axis the edited statement already consumed", () => {
    const a = locatedAxis(3, 'y');
    const profile = ringSection();
    revolve(a as never, 90, profile as never);
    const scene = render();

    const box = bounds(revolveGhost(scene, 5, {
      axis: { kind: 'axis', filePath: FILE, line: 3 },
      angle: 180,
    }));

    expect(box.maxX).toBeCloseTo(80, 0);
    expect(box.minX).toBeCloseTo(-80, 0);
  });

  /**
   * The axis-slot's edge mode, which the apply writes as `axis(<selector>)`:
   * the ghost has to turn a `{shapeId, index}` viewport pick into the same
   * line the build would. A vertical edge of the box below runs along z at
   * (x, y) = (10, 10), so the swept ring centers there — not on the origin,
   * which is what a fallback to a world axis would give.
   */
  it("turns a picked edge into the axis", () => {
    locatedSketch(2, () => { testRect(20, 20, { at: [-10, -10] }); });
    extrude(40);
    locatedSketch(5, () => { testRect(20, 10, { at: [60, 0] }); }, 'xz');
    const scene = render();
    const picked = verticalEdge(scene);

    const box = bounds(revolveGhost(scene, 5, {
      axis: { kind: 'edge', shapeId: picked.shapeId, index: picked.index },
    }));

    expect((box.minX + box.maxX) / 2).toBeCloseTo(picked.x, 1);
    expect((box.minY + box.maxY) / 2).toBeCloseTo(picked.y, 1);
  });

  it("refuses an axis the scene doesn't hold", () => {
    ringSection();
    const scene = render();

    const result = revolveGhost(scene, 5, {
      axis: { kind: 'axis', filePath: FILE, line: 99 },
    });

    expect(result.ok).toBe(false);
  });

  it("sweeps a thin profile as its offset shell", () => {
    ringSection();
    const scene = render();

    const solid = bounds(revolveGhost(scene, 5));
    const result = revolveGhost(scene, 5, { thin: [2] });

    expect(result.ok).toBe(true);
    // The thin wall grows outward off the profile — a different body, swept
    // around the same axis to the same height.
    const thin = bounds(result);
    expect(thin.maxX).toBeCloseTo(solid.maxX + 2, 0);
    expect(thin.maxY).toBeCloseTo(solid.maxY + 2, 0);
  });

  /** A vertical (z-running) edge of the scene's box, as a viewport pick names it. */
  function verticalEdge(scene: Scene): { shapeId: string; index: number; x: number; y: number } {
    for (const obj of scene.getAllSceneObjects()) {
      for (const shape of obj.getAddedShapes()) {
        if (!shape.isSolid()) {
          continue;
        }
        const edges = Explorer.findEdgesWrapped(shape);
        for (let index = 0; index < edges.length; index++) {
          try {
            const line = EdgeOps.edgeToAxis(edges[index]);
            if (Math.abs(line.direction.z) > 0.99) {
              return { shapeId: shape.id, index, x: line.origin.x, y: line.origin.y };
            }
          } catch {
            // Not a straight edge — keep looking.
          }
        }
      }
    }
    throw new Error('no vertical edge in the scene');
  }
});

/**
 * The loft branch, where the chips are a list: sections resolve from sketch
 * call sites and from viewport face picks, rails from their own statements,
 * and each of them has an edit-mode twin the loft being edited has already
 * consumed.
 */
describe("feature ghost — loft", () => {
  setupOC();

  const LOFT_BASE: Omit<LoftGhostRequest, 'profiles'> = {
    feature: 'loft',
    op: 'add',
    thin: null,
    guides: [],
    startCondition: null,
    endCondition: null,
  };

  function loftGhost(
    scene: Scene,
    profiles: GhostSectionRef[],
    overrides: Partial<LoftGhostRequest> = {},
  ): FeatureGhostResult {
    return buildFeatureGhost(
      scene,
      { ...LOFT_BASE, ...overrides, profiles },
      DEFAULT_MESH_CONFIG,
    );
  }

  function sketchRef(line: number): GhostSectionRef {
    return { kind: 'sketch', filePath: FILE, line };
  }

  /** Two identical 100 × 50 rects, at z = 0 (line 5) and z = 40 (line 9). */
  function rectStack(): [Sketch, Sketch] {
    return [
      locatedSketch(5, () => { testRect(100, 50); }),
      locatedSketchAt(9, 40, () => { testRect(100, 50); }),
    ];
  }

  /** Two circles (diameter 80), at z = 0 (line 5) and z = 60 (line 9). */
  function circleStack(): [Sketch, Sketch] {
    return [
      locatedSketch(5, () => { circle([0, 0], 80); }),
      locatedSketchAt(9, 60, () => { circle([0, 0], 80); }),
    ];
  }

  it('transports actual matching lines for plain and connected lofts', () => {
    rectStack();
    const scene = render();
    const variants: LoftGhostRequest['connections'][] = [undefined, [[[0, 0, 0], [0, 0, 40]]]];
    for (const connections of variants) {
      const result = loftGhost(scene, [sketchRef(5), sketchRef(9)], { connections });
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.solids).toHaveLength(1);
        const lines = result.solids[0].matchLines!;
        expect(lines.length).toBeGreaterThanOrEqual(4);
        expect(lines.every(line => line.length >= 6 && line.length % 3 === 0 && line.every(Number.isFinite))).toBe(true);
        expect(lines.some(line => Math.hypot(...line.slice(0, 3)) < 1e-5
          && Math.hypot(line.at(-3)!, line.at(-2)!, line.at(-1)! - 40) < 1e-5)).toBe(true);
      }
    }
  });

  it('surfaces invalid connection points and crossing order instead of a stale ghost', () => {
    rectStack();
    const scene = render();
    const offProfile = loftGhost(scene, [sketchRef(5), sketchRef(9)], { connections: [[[500, 0, 0], [0, 0, 40]]] });
    expect(offProfile).toMatchObject({ ok: false, surface: true, reason: expect.stringMatching(/profile|vertex/) });
    const crossing = loftGhost(scene, [sketchRef(5), sketchRef(9)], { connections: [
      [[0, 0, 0], [0, 0, 40]], [[100, 0, 0], [100, 50, 40]], [[100, 50, 0], [100, 0, 40]],
    ] });
    expect(crossing).toMatchObject({ ok: false, surface: true, reason: expect.stringContaining('cross') });
  });

  it("skins between the sections its chips name", () => {
    rectStack();
    const scene = render();

    const result = loftGhost(scene, [sketchRef(5), sketchRef(9)]);

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.solids).toHaveLength(1);
    const labels = result.solids[0].meshes.map(m => m.label);
    expect(labels).toContain('solid-faces');
    expect(labels).toContain('solid-edges');
    const box = bounds(result);
    expect(box.minZ).toBeCloseTo(0, 3);
    expect(box.maxZ).toBeCloseTo(40, 3);
  });

  /**
   * The edit dialog's kept-chip path: the loft being edited has already
   * consumed both of its sections, whose shapes are recorded as removed.
   * Reading them back is what makes an edit-mode ghost possible at all.
   */
  it("still skins sections the edited statement already consumed", () => {
    const [bottom, top] = rectStack();
    loft(bottom as never, top as never);
    const scene = render();

    const box = bounds(loftGhost(scene, [sketchRef(5), sketchRef(9)]));

    expect(box.minZ).toBeCloseTo(0, 3);
    expect(box.maxZ).toBeCloseTo(40, 3);
  });

  /**
   * The profile slot's face mode, which the apply writes as `select(face(…))`:
   * the ghost has to turn a `{shapeId, index}` viewport pick into the same
   * section the build would. The box below tops out at z = 20, so a loft from
   * its top face to the sketch at z = 40 spans exactly the gap between them.
   */
  it("turns a picked face into a section", () => {
    locatedSketch(2, () => { testRect(100, 50); });
    extrude(20);
    locatedSketchAt(9, 40, () => { testRect(100, 50); });
    const scene = render();
    const picked = topFace(scene);

    const box = bounds(loftGhost(scene, [
      { kind: 'faces', entities: [picked] },
      sketchRef(9),
    ]));

    expect(box.minZ).toBeCloseTo(20, 3);
    expect(box.maxZ).toBeCloseTo(40, 3);
  });

  it("follows a rail named by call site", () => {
    circleStack();
    locatedSketch(7, () => { bezier([40, 0], [65, 30], [40, 60]); }, 'xz');
    const scene = render();

    const plain = bounds(loftGhost(scene, [sketchRef(5), sketchRef(9)]));
    const railed = bounds(loftGhost(scene, [sketchRef(5), sketchRef(9)], {
      guides: [{ filePath: FILE, line: 7 }],
    }));

    expect(plain.maxX).toBeCloseTo(40, 0);
    // The sections ride out to the rail's bulge, past the straight side.
    expect(railed.maxX).toBeGreaterThan(46);
  });

  /** The rails are consumed by the edited loft too — same read-back. */
  it("still follows a rail the edited statement already consumed", () => {
    const [bottom, top] = circleStack();
    const bowed = locatedSketch(7, () => { bezier([40, 0], [65, 30], [40, 60]); }, 'xz');
    loft(bottom as never, top as never).guides(bowed as never);
    const scene = render();

    const railed = bounds(loftGhost(scene, [sketchRef(5), sketchRef(9)], {
      guides: [{ filePath: FILE, line: 7 }],
    }));

    expect(railed.maxX).toBeGreaterThan(46);
  });

  it("refuses a section the scene doesn't hold", () => {
    rectStack();
    const scene = render();

    expect(loftGhost(scene, [sketchRef(5), sketchRef(99)]).ok).toBe(false);
  });

  it("refuses a rail the scene doesn't hold", () => {
    rectStack();
    const scene = render();

    const result = loftGhost(scene, [sketchRef(5), sketchRef(9)], {
      guides: [{ filePath: FILE, line: 99 }],
    });

    expect(result.ok).toBe(false);
  });

  /** The loft refuses a rail that forks, so the dialog says it instead of riding part of the rail. */
  it("says a rail that forks is refused, naming the rail and the point", () => {
    circleStack();
    locatedSketch(6, () => { line([-40, 0], [-40, 60]); }, 'xz');
    locatedSketch(7, () => {
      line([40, 0], [40, 30]);
      line([40, 30], [40, 60]);
      line([40, 30], [55, 30]);
    }, 'xz');
    const scene = render();

    const result = loftGhost(scene, [sketchRef(5), sketchRef(9)], {
      guides: [{ filePath: FILE, line: 6 }, { filePath: FILE, line: 7 }],
    });

    expect(result).toEqual({ ok: false, surface: true, reason: 'loft guide 2 branches at (40, 0, 30); a curve cannot fork.' });
  });
});

/**
 * The sweep branch: one profile, plus a spine the path slot names — a wire
 * statement by call site, or edges picked in the viewport. The fixtures keep
 * the profile a circle of diameter 10 (`circle()` takes a diameter) at the
 * origin on xy, so a tube swept up the z axis reads straight off the mesh:
 * ±5 across, as long as the spine.
 */
describe("feature ghost — sweep", () => {
  setupOC();

  const SWEEP_BASE: Omit<SweepGhostRequest, 'profile' | 'path'> = {
    feature: 'sweep',
    op: 'add',
    thin: null,
  };

  function sweepGhost(
    scene: Scene,
    line: number,
    path: GhostPathRef,
    overrides: Partial<SweepGhostRequest> = {},
  ): FeatureGhostResult {
    return buildFeatureGhost(
      scene,
      { ...SWEEP_BASE, ...overrides, profile: { filePath: FILE, line }, path },
      DEFAULT_MESH_CONFIG,
    );
  }

  function wireRef(line: number): GhostPathRef {
    return { kind: 'wire', filePath: FILE, line };
  }

  /** The profile at line 5, and a 50 mm spine straight up z at line 3. */
  function tube(): [Sketch, Sketch] {
    return [
      locatedSketch(5, () => { circle([0, 0], 10); }),
      locatedSketch(3, () => { line([0, 0], [0, 50]); }, 'xz'),
    ];
  }

  it("sweeps the profile along a path named by call site", () => {
    tube();
    const scene = render();

    const result = sweepGhost(scene, 5, wireRef(3));

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.solids).toHaveLength(1);
    const labels = result.solids[0].meshes.map(m => m.label);
    expect(labels).toContain('solid-faces');
    expect(labels).toContain('solid-edges');
    const box = bounds(result);
    expect(box.minZ).toBeCloseTo(0, 1);
    expect(box.maxZ).toBeCloseTo(50, 1);
    expect(box.maxX).toBeCloseTo(5, 0);
    expect(box.minX).toBeCloseTo(-5, 0);
  });

  /**
   * The dialog's Extend toggle: the ghost runs past the spine's ends by the
   * same amounts `.extend()` writes, so the preview matches the apply. A
   * lead-in grows the tube below z = 0, a run-out above z = 50.
   */
  it("runs the ghost past the path ends by the extend amounts", () => {
    tube();
    const scene = render();

    const both = bounds(sweepGhost(scene, 5, wireRef(3), { extendStart: 20, extendEnd: 30 }));
    expect(both.minZ).toBeCloseTo(-20, 1);
    expect(both.maxZ).toBeCloseTo(80, 1);

    const endOnly = bounds(sweepGhost(scene, 5, wireRef(3), { extendStart: null, extendEnd: 30 }));
    expect(endOnly.minZ).toBeCloseTo(0, 1);
    expect(endOnly.maxZ).toBeCloseTo(80, 1);
  });

  /**
   * The edit dialog's keep-path chip: the sweep being edited has consumed both
   * its profile and its spine, whose shapes are recorded as removed. Reading
   * them back is what makes an edit-mode ghost possible at all — and since the
   * ghost reaches the spine its own way (through the scene object's edges,
   * not `Sweep.getSpineWire`'s reader), the body it stands in for is only
   * worth drawing if it matches the one the statement actually built.
   */
  it("still runs along a path the edited statement already consumed", () => {
    const [profile, path] = tube();
    const applied = sweep(path as never, profile as never) as unknown as SceneObject;
    const scene = render();

    const box = bounds(sweepGhost(scene, 5, wireRef(3)));

    const real = ShapeOps.getBoundingBox(applied.getShapes()[0]);
    expect(box.minZ).toBeCloseTo(real.minZ, 0);
    expect(box.maxZ).toBeCloseTo(real.maxZ, 0);
    expect(box.minX).toBeCloseTo(real.minX, 0);
    expect(box.maxX).toBeCloseTo(real.maxX, 0);
  });

  /**
   * The path slot's other named source, and the sweep's own reason for
   * existing: a helix. Two turns of a radius-20 coil at 10 mm pitch carry the
   * profile twice round the z axis and 20 mm up it.
   */
  it("runs along a helix named by call site", () => {
    const coil = helix('z').radius(20).pitch(10).turns(2) as unknown as SceneObject;
    coil.setSourceLocation({ filePath: FILE, line: 3, column: 0 });
    locatedSketch(5, () => { circle([20, 0], 6); }, 'xz');
    const scene = render();

    const box = bounds(sweepGhost(scene, 5, wireRef(3)));

    // The coil's own 20 mm rise, plus the tube's 3 mm half-width at each end.
    expect(box.maxZ - box.minZ).toBeGreaterThan(20);
    expect(box.maxZ - box.minZ).toBeLessThan(27);
    expect(box.maxX).toBeCloseTo(23, 0);
    expect(box.minX).toBeCloseTo(-23, 0);
  });

  /**
   * The path slot's edge mode, which the apply writes as `select(edge(…))`:
   * the ghost has to turn `{shapeId, index}` viewport picks into the same
   * spine the build would. The box below stands z 0…20, so its vertical edges
   * carry the profile a fifth of the way the line-3 sketch would.
   */
  it("runs along the edges picked in the viewport", () => {
    locatedSketch(2, () => { testRect(20, 20, { at: [-30, -30] }); });
    extrude(20);
    tube();
    const scene = render();
    const picked = verticalEdge(scene);

    const box = bounds(sweepGhost(scene, 5, { kind: 'edges', entities: [picked] }));

    expect(box.maxZ - box.minZ).toBeCloseTo(20, 1);
  });

  it("refuses a picked edge the scene doesn't hold", () => {
    tube();
    const scene = render();

    const result = sweepGhost(scene, 5, {
      kind: 'edges',
      entities: [{ shapeId: 'gone', index: 0 }],
    });

    expect(result.ok).toBe(false);
  });

  it("refuses a path the scene doesn't hold", () => {
    tube();
    const scene = render();

    expect(sweepGhost(scene, 5, wireRef(99)).ok).toBe(false);
  });

  /** The sweep refuses a path that forks, so the dialog says it instead of sweeping along part of the path. */
  it("says a path that forks is refused, naming the point, drawn or picked", () => {
    locatedSketch(2, () => { testRect(20, 20, { at: [-30, -30] }); });
    extrude(20);
    locatedSketch(5, () => { circle([0, 0], 10); });
    locatedSketch(3, () => {
      line([0, 0], [0, 25]);
      line([0, 25], [0, 50]);
      line([0, 25], [20, 25]);
    }, 'xz');
    const scene = render();

    expect(sweepGhost(scene, 5, wireRef(3))).toEqual({
      ok: false, surface: true, reason: 'sweep path branches at (0, 0, 25); a curve cannot fork.',
    });

    // The three edges of the box that meet at its corner (-30, -30, 20), and one that reaches none of them.
    const solid = scene.getAllSceneObjects().flatMap(obj => obj.getAddedShapes()).find(shape => shape.isSolid())!;
    const edges = Explorer.findEdgesWrapped(solid);
    const reach = edges.map(e => [e.getFirstPoint(), e.getLastPoint()].map(end => Math.hypot(end.x + 30, end.y + 30, end.z - 20)));
    edges.forEach(e => e.dispose());
    const pick = (index: number) => ({ shapeId: solid.id, index });
    const meeting = reach.flatMap((ends, index) => (Math.min(...ends) < 1e-6 ? [pick(index)] : []));
    const apart = pick(reach.findIndex(ends => Math.min(...ends) > 25));
    expect(meeting).toHaveLength(3);

    expect(sweepGhost(scene, 5, { kind: 'edges', entities: meeting })).toEqual({
      ok: false, surface: true, reason: 'sweep path branches at (-30, -30, 20); a curve cannot fork.',
    });
    // Two chains stay the quiet refusal they were: the picks are not a path yet.
    expect(sweepGhost(scene, 5, { kind: 'edges', entities: [meeting[0], apart] })).toEqual({
      ok: false, reason: 'That path is not in the rendered scene.',
    });
  });

  it("sweeps a thin profile as its offset shell", () => {
    tube();
    const scene = render();

    const solid = bounds(sweepGhost(scene, 5, wireRef(3)));
    const result = sweepGhost(scene, 5, wireRef(3), { thin: [2] });

    expect(result.ok).toBe(true);
    // The thin wall grows outward off the profile — a hollow tube, run along
    // the same spine to the same height.
    const thin = bounds(result);
    expect(thin.maxX).toBeCloseTo(solid.maxX + 2, 0);
    expect(thin.maxZ).toBeCloseTo(solid.maxZ, 1);
  });

  /** A vertical (z-running) edge of the scene's box, as a viewport pick names it. */
  function verticalEdge(scene: Scene): { shapeId: string; index: number } {
    for (const obj of scene.getAllSceneObjects()) {
      for (const shape of obj.getAddedShapes()) {
        if (!shape.isSolid()) {
          continue;
        }
        const edges = Explorer.findEdgesWrapped(shape);
        for (let index = 0; index < edges.length; index++) {
          try {
            if (Math.abs(EdgeOps.edgeToAxis(edges[index]).direction.z) > 0.99) {
              return { shapeId: shape.id, index };
            }
          } catch {
            // Not a straight edge — keep looking.
          }
        }
      }
    }
    throw new Error('no vertical edge in the scene');
  }
});

/**
 * The repeat branch, the odd one out: it builds no geometry at all. What it
 * draws is the target features themselves, stamped at each instance transform
 * — so the fixtures keep a 20 × 20 × 10 box at the origin (x and y from -10 to
 * 10) and every assertion reads that box back somewhere else.
 */
describe("feature ghost — repeat", () => {
  setupOC();

  const REPEAT_BASE: Omit<RepeatGhostRequest, 'targets'> = {
    feature: 'repeat',
    kind: 'linear',
    axes: [{ kind: 'standard', axis: 'x' }],
    plane: null,
    directions: [{ count: 3, offset: 40, length: null }],
    centered: false,
    count: null,
    sweep: null,
    angle: null,
  };

  function repeatGhost(
    scene: Scene,
    lines: number[],
    overrides: Partial<RepeatGhostRequest> = {},
  ): FeatureGhostResult {
    return buildFeatureGhost(
      scene,
      {
        ...REPEAT_BASE,
        ...overrides,
        targets: lines.map(line => ({ filePath: FILE, line })),
      },
      DEFAULT_MESH_CONFIG,
    );
  }

  /** A box built by an `extrude()` addressable at `line`, like the parser's. */
  function locatedBox(line: number, draw = () => { testRect(20, 20); }, height = 10): SceneObject {
    sketch("xy", draw);
    const solid = extrude(height).new() as unknown as SceneObject;
    solid.setSourceLocation({ filePath: FILE, line, column: 0 });
    return solid;
  }

  /**
   * Put every clone of `source` on `line`. The parser stamps a repeat's clones
   * with the statement that made them (index.ts:78) — this is how a test says
   * "an earlier repeat already replayed this line".
   */
  function stampClones(scene: Scene, source: SceneObject, line: number): void {
    for (const obj of scene.getAllSceneObjects()) {
      if (obj.getCloneSource() === source) {
        obj.setSourceLocation({ filePath: FILE, line, column: 0 });
      }
    }
  }

  function solidsOf(result: FeatureGhostResult) {
    if (!result.ok) {
      throw new Error(`ghost refused: ${'reason' in result ? result.reason : ''}`);
    }
    return result.solids;
  }

  /** The extent of one ghost body across every mesh it carries. */
  function extent(solid: { meshes: SceneObjectMesh[] }) {
    const along = (offset: number) => solid.meshes.flatMap(m => [...m.vertices].filter((_, i) => i % 3 === offset));
    const [xs, ys, zs] = [along(0), along(1), along(2)];
    return {
      minX: Math.min(...xs), maxX: Math.max(...xs),
      minY: Math.min(...ys), maxY: Math.max(...ys),
      minZ: Math.min(...zs), maxZ: Math.max(...zs),
    };
  }

  /**
   * A part of two bodies resting on one another: a 200 × 100 × 20 plate, and a
   * 40 × 40 post standing 50 tall in the middle of its top face.
   */
  function plateAndPost() {
    sketch("xy", () => {
        testRect(200, 100, { at: [-100, -50] });
      });
    const plate = extrude(20) as unknown as { endFaces: () => unknown };
    sketch(plate.endFaces() as never, () => { testRect(40, 40, { at: [-20, -20] }); });
    const post = extrude(50).new() as unknown as { endFaces: () => { center: () => never } };
    return { plate, post };
  }

  it("stamps a body at every instance but the original", () => {
    locatedBox(5);
    const scene = render();

    const result = repeatGhost(scene, [5]);

    expect(solidsOf(result)).toHaveLength(2);
    expect(bounds(result, 0).minX).toBeCloseTo(40, 3);
    expect(bounds(result, 0).maxX).toBeCloseTo(60, 3);
    expect(bounds(result, 1).minX).toBeCloseTo(80, 3);
    expect(bounds(result, 1).maxX).toBeCloseTo(100, 3);
  });

  it("lays out the grid two directions describe", () => {
    locatedBox(5);
    const scene = render();

    const result = repeatGhost(scene, [5], {
      axes: [{ kind: 'standard', axis: 'x' }, { kind: 'standard', axis: 'y' }],
      directions: [
        { count: 2, offset: 40, length: null },
        { count: 2, offset: 30, length: null },
      ],
    });

    // 2 × 2 cells, the origin corner left to the box already on screen.
    expect(solidsOf(result)).toHaveLength(3);
  });

  it("centers the pattern on the original", () => {
    locatedBox(5);
    const scene = render();

    const result = repeatGhost(scene, [5], { centered: true });

    expect(solidsOf(result)).toHaveLength(2);
    expect(bounds(result, 0).minX).toBeCloseTo(-40, 3);
    expect(bounds(result, 1).minX).toBeCloseTo(40, 3);
  });

  it("spreads a total span across the gaps", () => {
    locatedBox(5);
    const scene = render();

    // 3 instances over 80 mm = the same 40 mm step the offset form states.
    const result = repeatGhost(scene, [5], {
      directions: [{ count: 3, offset: null, length: 80 }],
    });

    expect(bounds(result, 0).minX).toBeCloseTo(40, 3);
    expect(bounds(result, 1).minX).toBeCloseTo(80, 3);
  });

  it("spins the instances around a circular axis", () => {
    // Off the axis, so the rotation is visible in the bounds at all.
    locatedBox(5, () => { testRect(20, 20, { at: [40, -10] }); });
    const scene = render();

    const result = repeatGhost(scene, [5], {
      kind: 'circular',
      axes: [{ kind: 'standard', axis: 'z' }],
      directions: [],
      count: 4,
      sweep: { mode: 'angle', value: 360 },
    });

    expect(solidsOf(result)).toHaveLength(3);
    // A quarter turn carries the box from +x round to +y.
    const first = bounds(result, 0);
    expect(first.minY).toBeCloseTo(40, 3);
    expect(first.maxY).toBeCloseTo(60, 3);
    expect(first.minX).toBeCloseTo(-10, 3);
  });

  it("turns a single rotate clone around the axis", () => {
    locatedBox(5, () => { testRect(20, 20, { at: [40, -10] }); });
    const scene = render();

    const result = repeatGhost(scene, [5], {
      kind: 'rotate',
      axes: [{ kind: 'standard', axis: 'z' }],
      directions: [],
      angle: 90,
    });

    expect(solidsOf(result)).toHaveLength(1);
    expect(bounds(result, 0).minY).toBeCloseTo(40, 3);
  });

  it("mirrors across an origin plane", () => {
    locatedBox(5, () => { testRect(20, 20, { at: [-10, 20] }); });
    const scene = render();

    const result = repeatGhost(scene, [5], {
      kind: 'mirror',
      axes: [],
      directions: [],
      plane: { kind: 'standard', plane: 'xz' },
    });

    expect(solidsOf(result)).toHaveLength(1);
    const box = bounds(result, 0);
    expect(box.minY).toBeCloseTo(-40, 3);
    expect(box.maxY).toBeCloseTo(-20, 3);
  });

  /** Mirror takes the difference too: a fused boss reflects alone. */
  it("mirrors only the material a fused instance adds", () => {
    sketch("xy", () => {
        testRect(200, 100, { at: [-100, -50] });
      });
    const plate = extrude(20) as unknown as { endFaces: () => unknown };
    sketch(plate.endFaces() as never, () => { circle([-80, 30], 30); });
    const boss = extrude(10) as unknown as SceneObject;
    boss.setSourceLocation({ filePath: FILE, line: 9, column: 0 });
    const scene = render();

    const result = repeatGhost(scene, [9], {
      kind: 'mirror',
      axes: [],
      directions: [],
      plane: { kind: 'standard', plane: 'yz' },
    });

    expect(solidsOf(result)).toHaveLength(1);
    const box = bounds(result, 0);
    // The boss alone, reflected in x — still standing on the plate's face.
    expect(box.minX).toBeCloseTo(65, 1);
    expect(box.maxX).toBeCloseTo(95, 1);
    expect(box.minZ).toBeCloseTo(20, 3);
    expect(box.maxZ).toBeCloseTo(30, 3);
  });

  it("mirrors across a plane() statement named by call site", () => {
    const p = plane("xy", { offset: 20 }) as unknown as SceneObject;
    p.setSourceLocation({ filePath: FILE, line: 3, column: 0 });
    locatedBox(5);
    const scene = render();

    const result = repeatGhost(scene, [5], {
      kind: 'mirror',
      axes: [],
      directions: [],
      plane: { kind: 'plane', filePath: FILE, line: 3 },
    });

    // The box stands z 0…10; reflected in z = 20 it hangs from 40 down to 30.
    const box = bounds(result, 0);
    expect(box.minZ).toBeCloseTo(30, 3);
    expect(box.maxZ).toBeCloseTo(40, 3);
  });

  it("mirrors across a face picked in the viewport", () => {
    locatedBox(5);
    const scene = render();

    const result = repeatGhost(scene, [5], {
      kind: 'mirror',
      axes: [],
      directions: [],
      plane: { kind: 'face', ...topFace(scene) },
    });

    // Reflected in its own top face, the box sits on top of itself.
    const box = bounds(result, 0);
    expect(box.minZ).toBeCloseTo(10, 3);
    expect(box.maxZ).toBeCloseTo(20, 3);
  });

  /**
   * A mirror flips triangle winding, and a body whose winding no longer agrees
   * with its normals renders inside-out. `transformMeshes` swaps the indices
   * back; this is the guard that the ghost actually goes through it.
   */
  it("keeps a mirrored body's winding facing outward", () => {
    locatedBox(5, () => { testRect(20, 20, { at: [-10, 20] }); });
    const scene = render();

    const result = repeatGhost(scene, [5], {
      kind: 'mirror',
      axes: [],
      directions: [],
      plane: { kind: 'standard', plane: 'xz' },
    });

    const faces = solidsOf(result)[0].meshes.find(m => m.label === 'solid-faces')!;
    expect(windingFollowsNormals(faces)).toBe(true);
  });

  it("refuses a curved face as a mirror plane", () => {
    sketch("xy", () => {
        circle([0, 0], 40);
      });
    const round = extrude(10).new() as unknown as SceneObject;
    round.setSourceLocation({ filePath: FILE, line: 5, column: 0 });
    const scene = render();

    const result = repeatGhost(scene, [5], {
      kind: 'mirror',
      axes: [],
      directions: [],
      plane: { kind: 'face', ...curvedFace(scene) },
    });

    expect(result.ok).toBe(false);
  });

  /**
   * The edit dialog's own blind spot, and a plain fuse's: a target whose solid
   * a later statement consumed reads back empty, so it is re-read as if no
   * removal applied. Without that, repeating anything already fused into the
   * model would silently draw nothing.
   */
  it("stamps a target a later statement already consumed", () => {
    locatedBox(5);
    sketch("xy", () => {
        testRect(20, 20);
      });
    extrude(10);
    const scene = render();

    const result = repeatGhost(scene, [5], {
      directions: [{ count: 2, offset: 100, length: null }],
    });

    // The pre-fuse box, not the fused body it disappeared into.
    const box = bounds(result, 0);
    expect(box.minX).toBeCloseTo(100, 3);
    expect(box.maxX).toBeCloseTo(120, 3);
  });

  /**
   * The case a plain body stamp gets wrong. A boss sketched on a plate's face
   * fuses into the plate, so the target's solid is plate-plus-boss — but the
   * repeat clones only the boss's own chain, and each instance's fuse merges
   * into the plate already there. What lands per instance is the boss alone.
   */
  it("stamps only the material a fused instance adds", () => {
    sketch("xy", () => {
        testRect(200, 100, { at: [-100, -50] });
      });
    const plate = extrude(20) as unknown as { endFaces: () => unknown };
    sketch(plate.endFaces() as never, () => { circle([-80, 30], 30); });
    const boss = extrude(10) as unknown as SceneObject;
    boss.setSourceLocation({ filePath: FILE, line: 9, column: 0 });
    const scene = render();

    const result = repeatGhost(scene, [9], {
      directions: [{ count: 2, offset: 50, length: null }],
    });

    expect(solidsOf(result)).toHaveLength(1);
    const box = bounds(result, 0);
    // The boss (Ø30 at x -80, standing on the plate's top face), moved 50
    // along x — not the 200 × 100 plate it was fused into.
    expect(box.minZ).toBeCloseTo(20, 3);
    expect(box.maxZ).toBeCloseTo(30, 3);
    expect(box.maxX - box.minX).toBeCloseTo(30, 1);
    expect(box.minX).toBeCloseTo(-45, 1);
  });

  /**
   * The whole chain, as a model is actually written: a plate, a boss fused
   * onto its face, a chamfer on the boss, and a repeat of that chamfer. The
   * chamfer consumed the boss's own solid — a removal INSIDE the cloned chain,
   * which must not be mistaken for a body carried in from outside — so each
   * instance is still the chamfered boss alone, not a plate.
   */
  it("follows a chain past a feature that consumed its own input", () => {
    sketch("xy", () => {
        testRect(200, 100, { at: [-100, -50] });
      });
    const plate = extrude(20) as unknown as { endFaces: () => unknown };
    sketch(plate.endFaces() as never, () => { circle([-80, 30], 30); });
    const boss = extrude(10) as unknown as { endEdges: () => unknown };
    const rounded = chamfer(2, boss.endEdges() as never) as unknown as SceneObject;
    rounded.setSourceLocation({ filePath: FILE, line: 13, column: 0 });
    const scene = render();

    const result = repeatGhost(scene, [13], {
      axes: [{ kind: 'standard', axis: 'x' }, { kind: 'standard', axis: 'y' }],
      directions: [
        { count: 4, offset: null, length: 160 },
        { count: 2, offset: null, length: -60 },
      ],
    });

    // 4 × 2 instances, the original excluded.
    expect(solidsOf(result)).toHaveLength(7);
    const box = bounds(result, 0);
    expect(box.minZ).toBeCloseTo(20, 3);
    expect(box.maxZ).toBeCloseTo(30, 3);
    // The Ø30 boss, not the 200 × 100 plate it stands on.
    expect(box.maxX - box.minX).toBeLessThan(31);
    expect(box.maxY - box.minY).toBeLessThan(31);
  });

  /**
   * Several targets at once, with a feature the repeat does NOT replay built
   * in between them — `repeat('mirror', 'front', e, c1, f)` over a model that
   * also cut something else along the way. The chain reaches the scene as two
   * separate stretches, and each one's difference has to be taken against its
   * OWN input: pairing the later stretch's output with the earlier stretch's
   * input would blame the pattern for the feature in between.
   */
  it("takes each stretch of a multi-target chain against its own input", () => {
    sketch("xy", () => {
        testRect(200, 100, { at: [-100, -50] });
      });
    const plate = extrude(20) as unknown as { endFaces: () => unknown };
    // Run one: a boss fused onto the plate.
    sketch(plate.endFaces() as never, () => { circle([-80, 30], 30); });
    const boss = extrude(10) as unknown as SceneObject;
    boss.setSourceLocation({ filePath: FILE, line: 9, column: 0 });
    // Not repeated: a pocket sunk into the plate between the two stretches.
    sketch(plate.endFaces() as never, () => { circle([80, -30], 30); });
    extrude(10).remove();
    // Run two: a chamfer on the boss's top edges.
    const rounded = chamfer(2, (boss as never as { endEdges: () => unknown }).endEdges() as never) as unknown as SceneObject;
    rounded.setSourceLocation({ filePath: FILE, line: 17, column: 0 });
    const scene = render();

    const result = repeatGhost(scene, [9, 17], {
      kind: 'mirror',
      axes: [],
      directions: [],
      plane: { kind: 'standard', plane: 'yz' },
    });

    const solids = solidsOf(result);
    // The boss (added) and the chamfer's own sliver (removed) — never the
    // unrelated pocket, which this repeat does not replay.
    expect(solids.map(s => s.kind).sort()).toEqual(['add', 'remove']);
    const added = solids.find(s => s.kind === 'add')!;
    const addedXs = added.meshes.flatMap(m => m.vertices.filter((_, i) => i % 3 === 0));
    // Mirrored in x: the boss alone, nowhere near the pocket at x 65…95.
    expect(Math.min(...addedXs)).toBeCloseTo(65, 0);
    expect(Math.max(...addedXs)).toBeCloseTo(95, 0);
    const addedZs = added.meshes.flatMap(m => m.vertices.filter((_, i) => i % 3 === 2));
    expect(Math.min(...addedZs)).toBeCloseTo(20, 1);
    expect(Math.max(...addedZs)).toBeCloseTo(30, 1);
  });

  /** The same rule the other way round: a repeated cut previews its pockets. */
  it("stamps the material a repeated cut takes away", () => {
    sketch("xy", () => {
        testRect(200, 100, { at: [-100, -50] });
      });
    const plate = extrude(20) as unknown as { endFaces: () => unknown };
    sketch(plate.endFaces() as never, () => { circle([-80, 30], 30); });
    const pocket = extrude(10).remove() as unknown as SceneObject;
    pocket.setSourceLocation({ filePath: FILE, line: 9, column: 0 });
    const scene = render();

    const result = repeatGhost(scene, [9], {
      directions: [{ count: 2, offset: 50, length: null }],
    });

    const solids = solidsOf(result);
    expect(solids).toHaveLength(1);
    // Material leaving, not arriving — the overlay paints this one red.
    expect(solids[0].kind).toBe('remove');
    const box = bounds(result, 0);
    // The pocket the cut opens (Ø30, 10 deep in the plate's top), moved 50.
    expect(box.maxX - box.minX).toBeCloseTo(30, 1);
    expect(box.minX).toBeCloseTo(-45, 1);
    expect(box.minZ).toBeCloseTo(10, 3);
    expect(box.maxZ).toBeCloseTo(20, 3);
  });

  /**
   * A part of several bodies, the hole drilled into the post alone. Each
   * instance is the hole: not the plate the post stands on, nor the rest of
   * the post around it.
   */
  it("stamps a hole's pocket alone in a part of several bodies", () => {
    const { post } = plateAndPost();
    const drilled = hole(6, post.endFaces().center()).depth(10) as unknown as SceneObject;
    drilled.setSourceLocation({ filePath: FILE, line: 13, column: 0 });
    const scene = render();

    const cuts = vi.spyOn(BooleanOps, 'cutShapesRaw');
    let result: FeatureGhostResult;
    try {
      result = repeatGhost(scene, [13], {
        directions: [{ count: 2, offset: 60, length: null }],
      });
      // The post against its drilled self, each way round — nothing is cut
      // against the plate, which the hole never changed.
      expect(cuts).toHaveBeenCalledTimes(2);
    } finally {
      cuts.mockRestore();
    }

    const solids = solidsOf(result);
    expect(solids).toHaveLength(1);
    expect(solids[0].kind).toBe('remove');
    // Ø6, 10 deep from the post's top at z 70, moved 60 — not the 40 × 40 post
    // around it, and not the 200 × 100 plate underneath.
    const box = extent(solids[0]);
    expect(box.minX).toBeCloseTo(57, 1);
    expect(box.maxX).toBeCloseTo(63, 1);
    expect(box.minY).toBeCloseTo(-3, 1);
    expect(box.maxY).toBeCloseTo(3, 1);
    expect(box.minZ).toBeCloseTo(60, 3);
    expect(box.maxZ).toBeCloseTo(70, 3);
  });

  /**
   * The same hole drilled on through the post and into the plate: two bodies
   * taken in, two handed on, both changed. Each is set against its own
   * outcome — the pocket it lost — and never against the other's, which would
   * read as the whole body gone.
   */
  it("stamps the pockets of a hole that runs through two bodies", () => {
    const { post } = plateAndPost();
    const drilled = hole(6, post.endFaces().center()).depth(60) as unknown as SceneObject;
    drilled.setSourceLocation({ filePath: FILE, line: 13, column: 0 });
    const scene = render();

    const result = repeatGhost(scene, [13], {
      directions: [{ count: 2, offset: 60, length: null }],
    });

    const solids = solidsOf(result);
    expect(solids).toHaveLength(1);
    expect(solids[0].kind).toBe('remove');
    // One pocket per body: the post's full 50, and 10 into the plate below.
    expect(solids[0].meshes.filter(m => m.label === 'solid-faces')).toHaveLength(2);
    const box = extent(solids[0]);
    expect(box.minX).toBeCloseTo(57, 1);
    expect(box.maxX).toBeCloseTo(63, 1);
    expect(box.minZ).toBeCloseTo(10, 3);
    expect(box.maxZ).toBeCloseTo(70, 3);
  });

  /**
   * Two targets on two bodies: a boss fused onto the plate, and a hole drilled
   * into the post. Each reads against its own body — the boss against the
   * plate it was fused onto, the hole against the post — and neither against
   * the other's.
   */
  it("keeps each target on its own body", () => {
    const { plate, post } = plateAndPost();
    sketch(plate.endFaces() as never, () => { circle([-80, 30], 30); });
    const boss = extrude(10) as unknown as SceneObject;
    boss.setSourceLocation({ filePath: FILE, line: 9, column: 0 });
    const drilled = hole(6, post.endFaces().center()).depth(10) as unknown as SceneObject;
    drilled.setSourceLocation({ filePath: FILE, line: 13, column: 0 });
    const scene = render();

    const result = repeatGhost(scene, [9, 13], {
      directions: [{ count: 2, offset: 60, length: null }],
    });

    const solids = solidsOf(result);
    expect(solids.map(s => s.kind).sort()).toEqual(['add', 'remove']);
    // The boss alone (Ø30 at x -80, standing on the plate), moved 60.
    const added = extent(solids.find(s => s.kind === 'add')!);
    expect(added.minX).toBeCloseTo(-35, 1);
    expect(added.maxX).toBeCloseTo(-5, 1);
    expect(added.minZ).toBeCloseTo(20, 3);
    expect(added.maxZ).toBeCloseTo(30, 3);
    // The hole alone, in the post's top.
    const removed = extent(solids.find(s => s.kind === 'remove')!);
    expect(removed.minX).toBeCloseTo(57, 1);
    expect(removed.maxX).toBeCloseTo(63, 1);
    expect(removed.minZ).toBeCloseTo(60, 3);
    expect(removed.maxZ).toBeCloseTo(70, 3);
  });

  /**
   * A colour holds nothing and takes nothing: `color("red", plate)` is a
   * reference to the plate's extrude, so repeating the colour row clones that
   * extrude with it (its dependency closure, exactly as a translate's would)
   * and the instance stamps the plate as material it adds — built from
   * nothing inside the chain, so no boolean is spent on it — next to the
   * hole's removal.
   */
  it("stamps the body a colour names as added, with no boolean spent on it", () => {
    const { plate, post } = plateAndPost();
    const drilled = hole(6, post.endFaces().center()).depth(10) as unknown as SceneObject;
    drilled.setSourceLocation({ filePath: FILE, line: 13, column: 0 });
    const painted = color("red", plate as never) as unknown as SceneObject;
    painted.setSourceLocation({ filePath: FILE, line: 17, column: 0 });
    const scene = render();

    const cuts = vi.spyOn(BooleanOps, 'cutShapesRaw');
    let result: FeatureGhostResult;
    try {
      result = repeatGhost(scene, [13, 17], {
        directions: [{ count: 2, offset: 60, length: null }],
      });
      // The hole's two, and none for the plate.
      expect(cuts).toHaveBeenCalledTimes(2);
    } finally {
      cuts.mockRestore();
    }

    const solids = solidsOf(result);
    expect(solids.map(s => s.kind).sort()).toEqual(['add', 'remove']);
    // The plate, moved 60.
    const added = extent(solids.find(s => s.kind === 'add')!);
    expect(added.minX).toBeCloseTo(-40, 1);
    expect(added.maxX).toBeCloseTo(160, 1);
    expect(added.minZ).toBeCloseTo(0, 3);
    expect(added.maxZ).toBeCloseTo(20, 3);
    // The hole alone, in the post's top.
    const box = extent(solids.find(s => s.kind === 'remove')!);
    expect(box.minX).toBeCloseTo(57, 1);
    expect(box.maxX).toBeCloseTo(63, 1);
    expect(box.minZ).toBeCloseTo(60, 3);
    expect(box.maxZ).toBeCloseTo(70, 3);
  });

  it("stamps every target the request names", () => {
    locatedBox(5);
    locatedBox(9, () => { testRect(20, 20, { at: [100, -10] }); });
    const scene = render();

    const result = repeatGhost(scene, [5, 9], {
      directions: [{ count: 2, offset: 40, length: null }],
    });

    const solids = solidsOf(result);
    expect(solids).toHaveLength(1);
    // One body per instance, carrying both targets' meshes.
    expect(solids[0].meshes.filter(m => m.label === 'solid-faces')).toHaveLength(2);
    const xs = solids[0].meshes.flatMap(m => m.vertices.filter((_, i) => i % 3 === 0));
    expect(Math.min(...xs)).toBeCloseTo(40, 3);
    expect(Math.max(...xs)).toBeCloseTo(160, 3);
  });

  /**
   * A repeat's clones are stamped with the statement that made them, so a line
   * an earlier repeat replayed holds the original AND every clone of it. The
   * new repeat replays the statement, not the pattern that came out of it.
   */
  it("takes the original alone on a line an earlier repeat already replayed", () => {
    const box = locatedBox(5);
    repeat("linear", "x", { count: 2, offset: 200 }, box as never);
    const scene = render();
    stampClones(scene, box, 5);

    const result = repeatGhost(scene, [5], {
      directions: [{ count: 2, offset: 40, length: null }],
    });

    const solids = solidsOf(result);
    expect(solids[0].meshes.filter(m => m.label === 'solid-faces')).toHaveLength(1);
    expect(bounds(result, 0).minX).toBeCloseTo(40, 3);
    expect(bounds(result, 0).maxX).toBeCloseTo(60, 3);
  });

  /** Repeating a repeat is legal — it stands for its whole pattern. */
  it("stamps a repeat target's whole pattern, the original included", () => {
    const box = locatedBox(5);
    const pattern = repeat("linear", "x", { count: 2, offset: 200 }, box as never) as unknown as SceneObject;
    pattern.setSourceLocation({ filePath: FILE, line: 9, column: 0 });
    const scene = render();
    stampClones(scene, box, 9);

    const result = repeatGhost(scene, [9], {
      directions: [{ count: 2, offset: 500, length: null }],
    });

    // The original (x 0…20) and the pattern's one clone (x 200…220), both
    // moved 500 — the statement repeats the pattern, not its clones alone.
    const solids = solidsOf(result);
    expect(solids).toHaveLength(1);
    expect(solids[0].meshes.filter(m => m.label === 'solid-faces')).toHaveLength(2);
    expect(extent(solids[0]).minX).toBeCloseTo(500, 3);
    expect(extent(solids[0]).maxX).toBeCloseTo(720, 3);
  });

  /**
   * The pattern answers for what its features did. The original and its one
   * clone each drilled the plate, so repeating the pattern previews both
   * holes — read through the container instead, the clone's plate would have
   * no input to be set against and every instance would draw a whole plate.
   */
  it("stamps what a repeat target's features did, not the bodies they hand on", () => {
    sketch("xy", () => {
        testRect(200, 100, { at: [-100, -50] });
      });
    const plate = extrude(20) as unknown as { endFaces: () => unknown };
    const seat = sketch(plate.endFaces() as never, () => ({ c: circle([0, 0], 3) }));
    const drilled = hole(6, (seat.geometries.c as unknown as { center: () => never }).center())
      .depth(5) as unknown as SceneObject;
    drilled.setSourceLocation({ filePath: FILE, line: 5, column: 0 });
    const pattern = repeat("linear", "x", { count: 2, offset: 30 }, drilled as never) as unknown as SceneObject;
    pattern.setSourceLocation({ filePath: FILE, line: 9, column: 0 });
    const scene = render();
    stampClones(scene, drilled, 9);

    const result = repeatGhost(scene, [9], {
      axes: [{ kind: 'standard', axis: 'y' }],
      directions: [{ count: 2, offset: 20, length: null }],
    });

    const solids = solidsOf(result);
    expect(solids.every(solid => solid.kind === 'remove')).toBe(true);
    // Both holes (Ø6 at x 0 and x 30, 5 deep in the plate's top), moved 20 in y.
    const box = {
      minX: Math.min(...solids.map(solid => extent(solid).minX)),
      maxX: Math.max(...solids.map(solid => extent(solid).maxX)),
      minY: Math.min(...solids.map(solid => extent(solid).minY)),
      maxY: Math.max(...solids.map(solid => extent(solid).maxY)),
      minZ: Math.min(...solids.map(solid => extent(solid).minZ)),
      maxZ: Math.max(...solids.map(solid => extent(solid).maxZ)),
    };
    expect(box.minX).toBeCloseTo(-3, 1);
    expect(box.maxX).toBeCloseTo(33, 1);
    expect(box.minY).toBeCloseTo(17, 1);
    expect(box.maxY).toBeCloseTo(23, 1);
    expect(box.minZ).toBeCloseTo(15, 3);
    expect(box.maxZ).toBeCloseTo(20, 3);
  });

  it("mirrors a repeat target's whole pattern", () => {
    const box = locatedBox(5, () => { testRect(20, 20, { at: [0, 30] }); });
    const pattern = repeat("linear", "x", { count: 3, offset: 40 }, box as never) as unknown as SceneObject;
    pattern.setSourceLocation({ filePath: FILE, line: 9, column: 0 });
    const scene = render();
    stampClones(scene, box, 9);

    const result = repeatGhost(scene, [9], {
      kind: 'mirror',
      axes: [],
      plane: { kind: 'standard', plane: 'xz' },
      directions: [],
    });

    // Three boxes at x 0, 40 and 80, y 30…50, reflected to y -50…-30.
    const solids = solidsOf(result);
    expect(solids).toHaveLength(1);
    expect(solids[0].meshes.filter(m => m.label === 'solid-faces')).toHaveLength(3);
    const span = extent(solids[0]);
    expect(span.minX).toBeCloseTo(0, 3);
    expect(span.maxX).toBeCloseTo(100, 3);
    expect(span.minY).toBeCloseTo(-50, 3);
    expect(span.maxY).toBeCloseTo(-30, 3);
  });

  it("resolves a repeat's own line to its whole pattern in a script", () => {
    // The production stamping: every clone carries the repeat statement's
    // line, and that line names the repeat — the pattern, original included.
    const { row } = runFluid(`
      sketch("xy", () => { testRect(20, 20, { at: [0, 30] }); });
      const box = extrude(10).new();
      const row = repeat("linear", "x", { count: 3, offset: 40 }, box);
      return { row };
    `, { testRect });
    const scene = render();
    const line = row.getSourceLocation()!.line;
    expect(row.getChildren().every(clone => clone.getSourceLocation()!.line === line)).toBe(true);

    const result = buildFeatureGhost(
      scene,
      {
        ...REPEAT_BASE,
        kind: 'mirror',
        axes: [],
        plane: { kind: 'standard', plane: 'xz' },
        directions: [],
        targets: [{ filePath: FLUID_FILE, line }],
      },
      DEFAULT_MESH_CONFIG,
    );

    const solids = solidsOf(result);
    expect(solids).toHaveLength(1);
    expect(solids[0].meshes.filter(m => m.label === 'solid-faces')).toHaveLength(3);
    expect(extent(solids[0]).minY).toBeCloseTo(-50, 3);
    expect(extent(solids[0]).maxX).toBeCloseTo(100, 3);
  });

  it("counts a repeat target's instances against the cap", () => {
    const box = locatedBox(5);
    const pattern = repeat("linear", "x", { count: 3, offset: 40 }, box as never) as unknown as SceneObject;
    pattern.setSourceLocation({ filePath: FILE, line: 9, column: 0 });
    const scene = render();
    stampClones(scene, box, 9);

    // 99 new instances of a three-instance pattern: 297 bodies.
    const result = repeatGhost(scene, [9], {
      axes: [{ kind: 'standard', axis: 'y' }],
      directions: [{ count: 100, offset: 40, length: null }],
    });

    expect(result.ok).toBe(false);
    expect(refusal(result)).toBe('297 instances is more than the preview draws.');
  });

  it("refuses more instances than it draws", () => {
    locatedBox(5);
    const scene = render();

    const result = repeatGhost(scene, [5], {
      directions: [{ count: 300, offset: 5, length: null }],
    });

    expect(result.ok).toBe(false);
    expect(refusal(result)).toContain('299');
    // A limit the user can act on — the dialog says this one out loud.
    expect('surface' in result && result.surface).toBe(true);
  });

  it("draws nothing while the numbers are still being typed", () => {
    locatedBox(5);
    const scene = render();

    for (const directions of [
      [{ count: 1, offset: 40, length: null }],
      [{ count: 3, offset: 0, length: null }],
    ]) {
      const result = repeatGhost(scene, [5], { directions });
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.solids).toHaveLength(0);
      }
    }
  });

  it("refuses a target the scene doesn't hold", () => {
    locatedBox(5);
    const scene = render();

    expect(repeatGhost(scene, [99]).ok).toBe(false);
  });

  it("refuses a target with nothing solid to stamp", () => {
    locatedSketch(7, () => { testRect(20, 20); });
    const scene = render();

    const result = repeatGhost(scene, [7]);

    expect(result.ok).toBe(false);
    expect(refusal(result)).toContain('no solid');
    // Ordinary refusals stay silent — the dialog clears and says nothing.
    expect('surface' in result && result.surface).toBeFalsy();
  });

  it("refuses an axis the scene doesn't hold", () => {
    locatedBox(5);
    const scene = render();

    const result = repeatGhost(scene, [5], {
      axes: [{ kind: 'axis', filePath: FILE, line: 99 }],
    });

    expect(result.ok).toBe(false);
  });

  /** A round face of the scene's cylinder, as a viewport pick names it. */
  function curvedFace(scene: Scene): { shapeId: string; index: number } {
    for (const obj of scene.getAllSceneObjects()) {
      for (const shape of obj.getAddedShapes()) {
        if (!shape.isSolid()) {
          continue;
        }
        const faces = Explorer.findFacesWrapped(shape);
        try {
          for (let index = 0; index < faces.length; index++) {
            if (!FaceQuery.isPlanarFace(faces[index])) {
              return { shapeId: shape.id, index };
            }
          }
        } finally {
          for (const face of faces) {
            face.dispose();
          }
        }
      }
    }
    throw new Error('no curved face in the scene');
  }
});

describe("feature ghost — copy", () => {
  setupOC();

  const COPY_BASE: Omit<CopyGhostRequest, 'targets'> = {
    feature: 'copy',
    kind: 'linear',
    axes: [{ kind: 'standard', axis: 'x' }],
    directions: [{ count: 3, offset: 40, length: null }],
    centered: false,
    count: null,
    sweep: null,
  };

  function copyGhost(
    scene: Scene,
    lines: number[],
    overrides: Partial<CopyGhostRequest> = {},
  ): FeatureGhostResult {
    return buildFeatureGhost(
      scene,
      {
        ...COPY_BASE,
        ...overrides,
        targets: lines.map(line => ({ filePath: FILE, line })),
      },
      DEFAULT_MESH_CONFIG,
    );
  }

  /** A box built by an `extrude()` addressable at `line`, like the parser's. */
  function locatedBox(line: number, draw = () => { testRect(20, 20); }, height = 10): SceneObject {
    sketch("xy", draw);
    const solid = extrude(height).new() as unknown as SceneObject;
    solid.setSourceLocation({ filePath: FILE, line, column: 0 });
    return solid;
  }

  function solidsOf(result: FeatureGhostResult) {
    if (!result.ok) {
      throw new Error(`ghost refused: ${'reason' in result ? result.reason : ''}`);
    }
    return result.solids;
  }

  it("clones a body at every instance but the original", () => {
    locatedBox(5);
    const scene = render();

    const result = copyGhost(scene, [5]);

    expect(solidsOf(result)).toHaveLength(2);
    expect(bounds(result, 0).minX).toBeCloseTo(40, 3);
    expect(bounds(result, 0).maxX).toBeCloseTo(60, 3);
    expect(bounds(result, 1).minX).toBeCloseTo(80, 3);
    expect(bounds(result, 1).maxX).toBeCloseTo(100, 3);
  });

  it("lays out the grid two directions describe", () => {
    locatedBox(5);
    const scene = render();

    const result = copyGhost(scene, [5], {
      axes: [{ kind: 'standard', axis: 'x' }, { kind: 'standard', axis: 'y' }],
      directions: [
        { count: 2, offset: 40, length: null },
        { count: 2, offset: 30, length: null },
      ],
    });

    // 2 × 2 cells, the origin corner left to the box already on screen.
    expect(solidsOf(result)).toHaveLength(3);
  });

  it("centers the clones on the original", () => {
    locatedBox(5);
    const scene = render();

    const result = copyGhost(scene, [5], { centered: true });

    expect(solidsOf(result)).toHaveLength(2);
    expect(bounds(result, 0).minX).toBeCloseTo(-40, 3);
    expect(bounds(result, 1).minX).toBeCloseTo(40, 3);
  });

  /**
   * The dialog's Skip field, drawn: the instances it names are the ones the
   * apply won't place, so the ghost leaves exactly those holes
   * (`CopyLayout.linear`).
   */
  it("leaves out the instances the skip list names", () => {
    locatedBox(5);
    const scene = render();

    const result = copyGhost(scene, [5], {
      directions: [{ count: 4, offset: 40, length: null }],
      skip: [[2]],
    });

    // Instances 1, 2 and 3, less the skipped 2 — the original was never drawn.
    expect(solidsOf(result)).toHaveLength(2);
    expect(bounds(result, 0).minX).toBeCloseTo(40, 3);
    expect(bounds(result, 1).minX).toBeCloseTo(120, 3);
  });

  /**
   * A grid cell is named by its whole tuple; a shorter entry names every cell
   * whose leading indices agree, which is how a statement leaves out a whole
   * row (the kernel compares a coordinate only as far as it is stated).
   */
  it("leaves out a grid cell, and a bare index leaves out its row", () => {
    locatedBox(5);
    const scene = render();

    const grid: Partial<CopyGhostRequest> = {
      axes: [{ kind: 'standard', axis: 'x' }, { kind: 'standard', axis: 'y' }],
      directions: [
        { count: 2, offset: 40, length: null },
        { count: 2, offset: 30, length: null },
      ],
    };
    // 2 × 2 less the original: cells (0,1), (1,0), (1,1).
    expect(solidsOf(copyGhost(scene, [5], grid))).toHaveLength(3);
    expect(solidsOf(copyGhost(scene, [5], { ...grid, skip: [[1, 0]] }))).toHaveLength(2);
    // The whole row at index 1 along direction 1 — cells (1,0) and (1,1).
    expect(solidsOf(copyGhost(scene, [5], { ...grid, skip: [[1]] }))).toHaveLength(1);
  });

  it("leaves out circular instances by index", () => {
    locatedBox(5, () => { testRect(20, 20, { at: [40, -10] }); });
    const scene = render();

    const result = copyGhost(scene, [5], {
      kind: 'circular',
      axes: [{ kind: 'standard', axis: 'z' }],
      directions: [],
      count: 4,
      sweep: { mode: 'angle', value: 360 },
      skip: [[1], [3]],
    });

    // Of the three clones at 90/180/270°, only the half turn survives.
    expect(solidsOf(result)).toHaveLength(1);
    expect(bounds(result, 0).minX).toBeCloseTo(-60, 3);
  });

  it("spreads a total span across the gaps", () => {
    locatedBox(5);
    const scene = render();

    // 3 instances over 80 mm = the same 40 mm step the offset form states.
    const result = copyGhost(scene, [5], {
      directions: [{ count: 3, offset: null, length: 80 }],
    });

    expect(bounds(result, 0).minX).toBeCloseTo(40, 3);
    expect(bounds(result, 1).minX).toBeCloseTo(80, 3);
  });

  it("spins the clones around a circular axis", () => {
    // Off the axis, so the rotation is visible in the bounds at all.
    locatedBox(5, () => { testRect(20, 20, { at: [40, -10] }); });
    const scene = render();

    const result = copyGhost(scene, [5], {
      kind: 'circular',
      axes: [{ kind: 'standard', axis: 'z' }],
      directions: [],
      count: 4,
      sweep: { mode: 'angle', value: 360 },
    });

    expect(solidsOf(result)).toHaveLength(3);
    // A quarter turn carries the box from +x round to +y.
    const first = bounds(result, 0);
    expect(first.minY).toBeCloseTo(40, 3);
    expect(first.maxY).toBeCloseTo(60, 3);
    expect(first.minX).toBeCloseTo(-10, 3);
  });

  /**
   * The one placement rule a copy does not share with a repeat: a partial
   * sweep is divided by the instance count (`CopyLayout.circularStep`), not by the
   * gaps between them, so the last clone stops short of the stated angle.
   */
  it("divides a partial sweep by the count, not the gaps", () => {
    locatedBox(5, () => { testRect(20, 20, { at: [40, -10] }); });
    const scene = render();

    const result = copyGhost(scene, [5], {
      kind: 'circular',
      axes: [{ kind: 'standard', axis: 'z' }],
      directions: [],
      count: 2,
      sweep: { mode: 'angle', value: 180 },
    });

    // 180 / 2 = a single clone at 90°, where a repeat would put it at 180°.
    expect(solidsOf(result)).toHaveLength(1);
    const box = bounds(result, 0);
    expect(box.minY).toBeCloseTo(40, 3);
    expect(box.maxY).toBeCloseTo(60, 3);
  });

  /**
   * Where the repeat and the copy part company. A boss sketched on a plate's
   * face fuses into the plate, so the statement's body is plate-plus-boss —
   * and `copy()` clones the body its target holds, so that whole fused body is
   * what lands per instance (the repeat replays the boss's chain instead, and
   * stamps the boss alone).
   */
  it("clones the whole body its target holds, fused plate and all", () => {
    sketch("xy", () => {
        testRect(200, 100, { at: [-100, -50] });
      });
    const plate = extrude(20) as unknown as { endFaces: () => unknown };
    sketch(plate.endFaces() as never, () => { circle([-80, 30], 30); });
    const boss = extrude(10) as unknown as SceneObject;
    boss.setSourceLocation({ filePath: FILE, line: 9, column: 0 });
    const scene = render();

    const result = copyGhost(scene, [9], {
      directions: [{ count: 2, offset: 300, length: null }],
    });

    expect(solidsOf(result)).toHaveLength(1);
    const box = bounds(result, 0);
    // The plate spans x -100…100 and stands z 0…20, the boss on top of it —
    // all of it moved 300 mm along x.
    expect(box.minX).toBeCloseTo(200, 1);
    expect(box.maxX).toBeCloseTo(400, 1);
    expect(box.minZ).toBeCloseTo(0, 3);
    expect(box.maxZ).toBeCloseTo(30, 3);
  });

  it("clones every target the request names", () => {
    locatedBox(5);
    locatedBox(9, () => { testRect(20, 20, { at: [100, -10] }); });
    const scene = render();

    const result = copyGhost(scene, [5, 9], {
      directions: [{ count: 2, offset: 40, length: null }],
    });

    const solids = solidsOf(result);
    expect(solids).toHaveLength(1);
    // One body per instance, carrying both targets' meshes.
    expect(solids[0].meshes.filter(m => m.label === 'solid-faces')).toHaveLength(2);
    const xs = solids[0].meshes.flatMap(m => m.vertices.filter((_, i) => i % 3 === 0));
    expect(Math.min(...xs)).toBeCloseTo(40, 3);
    expect(Math.max(...xs)).toBeCloseTo(160, 3);
  });

  /**
   * The edit dialog: a copy takes its targets' shapes over (`CopyBase.build`),
   * so re-previewing the statement being edited finds them held by the copy
   * itself — followed there, the ghost would stamp every clone. `exclude`
   * names the statement, and the target reads as of just before it.
   */
  it("clones a target the copy being edited already took over", () => {
    const box = locatedBox(5);
    const edited = copy("linear", "x", { count: 2, offset: 200 }, box as never) as unknown as SceneObject;
    edited.setSourceLocation({ filePath: FILE, line: 7, column: 0 });
    const scene = render();

    const result = copyGhost(scene, [5], {
      directions: [{ count: 2, offset: 40, length: null }],
      exclude: { filePath: FILE, line: 7 },
    });

    // The target's own body at its own place, not the copy's clone at x 200.
    const stamped = bounds(result, 0);
    expect(stamped.minX).toBeCloseTo(40, 3);
    expect(stamped.maxX).toBeCloseTo(60, 3);
  });

  it("clones along an axis() statement named by call site", () => {
    const a = axis("y") as unknown as SceneObject;
    a.setSourceLocation({ filePath: FILE, line: 3, column: 0 });
    locatedBox(5);
    const scene = render();

    const result = copyGhost(scene, [5], {
      axes: [{ kind: 'axis', filePath: FILE, line: 3 }],
      directions: [{ count: 2, offset: 40, length: null }],
    });

    const box = bounds(result, 0);
    expect(box.minY).toBeCloseTo(40, 3);
    expect(box.maxY).toBeCloseTo(60, 3);
  });

  it("refuses more instances than it draws", () => {
    locatedBox(5);
    const scene = render();

    const result = copyGhost(scene, [5], {
      directions: [{ count: 300, offset: 5, length: null }],
    });

    expect(result.ok).toBe(false);
    expect(refusal(result)).toContain('299');
    // A limit the user can act on — the dialog says this one out loud.
    expect('surface' in result && result.surface).toBe(true);
  });

  it("draws nothing while the numbers are still being typed", () => {
    locatedBox(5);
    const scene = render();

    for (const directions of [
      [{ count: 1, offset: 40, length: null }],
      [{ count: 3, offset: 0, length: null }],
    ]) {
      const result = copyGhost(scene, [5], { directions });
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.solids).toHaveLength(0);
      }
    }
  });

  it("refuses a target the scene doesn't hold", () => {
    locatedBox(5);
    const scene = render();

    expect(copyGhost(scene, [99]).ok).toBe(false);
  });

  it("refuses a target with nothing to clone", () => {
    // A construction plane holds no solid, surface or curve: nothing to copy.
    const datum = plane("xy", { offset: 5 }) as unknown as SceneObject;
    datum.setSourceLocation({ filePath: FILE, line: 7, column: 0 });
    const scene = render();

    const result = copyGhost(scene, [7]);

    expect(result.ok).toBe(false);
    expect(refusal(result)).toContain('nothing to copy');
    // Ordinary refusals stay silent — the dialog clears and says nothing.
    expect('surface' in result && result.surface).toBeFalsy();
  });

  it("refuses an axis the scene doesn't hold", () => {
    locatedBox(5);
    const scene = render();

    const result = copyGhost(scene, [5], {
      axes: [{ kind: 'axis', filePath: FILE, line: 99 }],
    });

    expect(result.ok).toBe(false);
  });

  /**
   * Connector copies: a connector target comes back as frames — its built
   * frame moved by each slot's matrix, `ConnectorCopy.build`'s own rule — and
   * a connector in the axis slot stands for its Z axis through its origin.
   */
  describe("connectors", () => {
    type Frame = { origin: Vec; xDirection: Vec; yDirection: Vec; normal: Vec };
    type Vec = { x: number; y: number; z: number };

    const BOLT_LINE = 7;
    const PIVOT_LINE = 8;

    function near(v: Vec, x: number, y: number, z: number): void {
      expect(v.x).toBeCloseTo(x, 6);
      expect(v.y).toBeCloseTo(y, 6);
      expect(v.z).toBeCloseTo(z, 6);
    }

    function framesOf(result: FeatureGhostResult): Frame[] {
      if (!result.ok) {
        throw new Error(`ghost refused: ${'reason' in result ? result.reason : ''}`);
      }
      return result.frames ?? [];
    }

    /**
     * A 100 × 100 × 10 plate with `bolt` on its top face at (30, 0, 10) and
     * `pivot` at (-20, 0, 10), both Z up, each addressable at its line like
     * the parser's; `more` writes the rest of the part body.
     */
    function flange(more: (bolt: Connector) => void = () => {}): { bolt: Connector } {
      const out = {} as { bolt: Connector };
      part("flange", () => {
        sketch("xy", () => {
          testRect(100, 100, { at: [-50, -50] });
        });
        extrude(10).new();
        out.bolt = (connector("bolt", select(face().planar().onPlane("xy", 10))) as unknown as Connector)
          .offset(30, 0, 0);
        out.bolt.setSourceLocation({ filePath: FILE, line: BOLT_LINE, column: 0 });
        const pivot = (connector("pivot", select(face().planar().onPlane("xy", 10))) as unknown as Connector)
          .offset(-20, 0, 0);
        pivot.setSourceLocation({ filePath: FILE, line: PIVOT_LINE, column: 0 });
        more(out.bolt);
      });
      return out;
    }

    const CIRCULAR: Partial<CopyGhostRequest> = {
      kind: 'circular',
      axes: [{ kind: 'standard', axis: 'z' }],
      directions: [],
      count: 4,
      sweep: { mode: 'angle', value: 360 },
    };

    it("places a connector target's copies as frames, the seed left alone", () => {
      flange();
      const scene = render();

      const result = copyGhost(scene, [BOLT_LINE], CIRCULAR);

      expect(result.ok && result.solids).toEqual([]);
      const frames = framesOf(result);
      expect(frames).toHaveLength(3);
      near(frames[0].origin, 0, 30, 10);
      near(frames[0].xDirection, 0, 1, 0);
      near(frames[0].normal, 0, 0, 1);
      near(frames[1].origin, -30, 0, 10);
      near(frames[2].origin, 0, -30, 10);
    });

    it("places the frames the statement builds — editing a copy that already made them", () => {
      const made = flange(bolt => {
        copy("circular", "z", { count: 5, angle: 360 }, bolt);
      });
      const scene = render();

      const frames = framesOf(copyGhost(scene, [BOLT_LINE], { ...CIRCULAR, count: 5 }));

      expect(frames).toHaveLength(4);
      frames.forEach((frame, i) => {
        const built = made.bolt.instance(i + 1).getFrame();
        near(frame.origin, built.origin.x, built.origin.y, built.origin.z);
        near(frame.xDirection, built.xDirection.x, built.xDirection.y, built.xDirection.z);
        near(frame.normal, built.normal.x, built.normal.y, built.normal.z);
      });
    });

    it("stamps solids and places frames for mixed targets", () => {
      flange(() => {
        locatedBox(5);
      });
      const scene = render();

      const result = copyGhost(scene, [5, BOLT_LINE], {
        directions: [{ count: 2, offset: 40, length: null }],
      });

      expect(solidsOf(result)).toHaveLength(1);
      expect(bounds(result, 0).minX).toBeCloseTo(40, 3);
      const frames = framesOf(result);
      expect(frames).toHaveLength(1);
      near(frames[0].origin, 70, 0, 10);
    });

    it("turns the copies around a connector's Z axis", () => {
      flange();
      const scene = render();

      const frames = framesOf(copyGhost(scene, [BOLT_LINE], {
        ...CIRCULAR,
        axes: [{ kind: 'connector', filePath: FILE, line: PIVOT_LINE }],
      }));

      // The bolt sits 50 out from the pivot's axis at (-20, 0).
      expect(frames).toHaveLength(3);
      near(frames[0].origin, -20, 50, 10);
      near(frames[1].origin, -70, 0, 10);
      near(frames[2].origin, -20, -50, 10);
    });

    it("takes a connector copy as the axis by its slot", () => {
      flange(bolt => {
        copy("linear", "x", { count: 2, offset: 40 }, bolt);
      });
      const scene = render();

      const frames = framesOf(copyGhost(scene, [PIVOT_LINE], {
        ...CIRCULAR,
        count: 2,
        axes: [{ kind: 'connector', filePath: FILE, line: BOLT_LINE, slot: 1 }],
      }));

      // Half a turn around bolt.instance(1) at (70, 0): the pivot at (-20, 0) lands on (160, 0).
      expect(frames).toHaveLength(1);
      near(frames[0].origin, 160, 0, 10);
    });

    it("refuses a connector axis the scene doesn't hold, or a slot the copy never made", () => {
      flange(bolt => {
        copy("linear", "x", { count: 2, offset: 40 }, bolt);
      });
      const scene = render();

      for (const axis of [
        { kind: 'connector' as const, filePath: FILE, line: 99 },
        { kind: 'connector' as const, filePath: FILE, line: BOLT_LINE, slot: 5 },
      ]) {
        const result = copyGhost(scene, [PIVOT_LINE], { ...CIRCULAR, axes: [axis] });
        expect(result.ok).toBe(false);
        expect(refusal(result)).toBe('That axis is not in the rendered scene.');
      }
    });

    describe("following a repeat", () => {
      const REPEAT_LINE = 9;

      const FOLLOW: Partial<CopyGhostRequest> = {
        kind: 'pattern',
        axes: [],
        directions: [],
        pattern: { filePath: FILE, line: REPEAT_LINE },
      };

      /** A boss beside the bolt, repeated by `repeatIt` — the repeat addressable at its line. */
      function repeatedBoss(repeatIt: (boss: SceneObject) => SceneObject): (bolt: Connector) => void {
        return () => {
          sketch("xy", () => {
            testRect(10, 10, { at: [25, -5] });
          });
          const boss = extrude(20).new() as unknown as SceneObject;
          repeatIt(boss).setSourceLocation({ filePath: FILE, line: REPEAT_LINE, column: 0 });
        };
      }

      it("places the copies on the repeat's own slots — a partial arc spaced its way", () => {
        flange(repeatedBoss(boss => repeat("circular", "z", { count: 4, angle: 90 }, boss as never) as unknown as SceneObject));
        const scene = render();

        const result = copyGhost(scene, [BOLT_LINE], FOLLOW);

        expect(result.ok && result.solids).toEqual([]);
        const frames = framesOf(result);
        expect(frames).toHaveLength(3);
        [30, 60, 90].forEach((degrees, i) => {
          const a = (degrees * Math.PI) / 180;
          near(frames[i].origin, 30 * Math.cos(a), 30 * Math.sin(a), 10);
          near(frames[i].xDirection, Math.cos(a), Math.sin(a), 0);
        });
      });

      it("places the frames the statement builds — editing a copy that already follows", () => {
        const made = flange(bolt => {
          sketch("xy", () => {
            testRect(10, 10, { at: [25, -5] });
          });
          const boss = extrude(20).new();
          const r = repeat("linear", ["x", "y"], { count: [2, 2], offset: [15, 25], skip: [[1, 1]] }, boss as never);
          (r as unknown as SceneObject).setSourceLocation({ filePath: FILE, line: REPEAT_LINE, column: 0 });
          copy(r, bolt);
        });
        const scene = render();

        const frames = framesOf(copyGhost(scene, [BOLT_LINE], FOLLOW));

        // Cells (0, 1) and (1, 0); (1, 1) is skipped.
        expect(frames).toHaveLength(2);
        frames.forEach((frame, i) => {
          const built = made.bolt.instance(i + 1).getFrame();
          near(frame.origin, built.origin.x, built.origin.y, built.origin.z);
          near(frame.normal, built.normal.x, built.normal.y, built.normal.z);
        });
        near(frames[0].origin, 30, 25, 10);
        near(frames[1].origin, 45, 0, 10);
      });

      it("refuses, surfaced, a repeat the statement would refuse; quietly, one the scene doesn't hold", () => {
        flange(repeatedBoss(boss => repeat("mirror", "yz", boss as never) as unknown as SceneObject));
        const scene = render();

        const mirrored = copyGhost(scene, [BOLT_LINE], FOLLOW);
        expect(mirrored).toEqual({
          ok: false,
          reason: "copy(): copy(pattern, …) follows a linear or circular repeat() — a mirror repeat reflects its "
            + "instance, and a copied connector is never reflected",
          surface: true,
        });

        const gone = copyGhost(scene, [BOLT_LINE], { ...FOLLOW, pattern: { filePath: FILE, line: 99 } });
        expect(gone).toEqual({ ok: false, reason: 'That repeat is not in the rendered scene.', surface: undefined });
      });
    });

    describe("in an assembly", () => {
      const BAY_LINE = 3;
      const HUB_LINE = 4;

      /**
       * An assembly scene with `bay` at (0, 0, 20) and `hub` at (100, 0, 0),
       * both on world axes, each addressable at its line like the parser's;
       * `more` writes the rest of the file's top level.
       */
      function assemblyScene(more: (bay: Connector) => void = () => {}): Scene {
        const scene = getSceneManager().startAssemblyScene();
        const bay = connector("bay", [0, 0, 20]) as unknown as Connector;
        bay.setSourceLocation({ filePath: FILE, line: BAY_LINE, column: 0 });
        const hub = connector("hub", [100, 0, 0]) as unknown as Connector;
        hub.setSourceLocation({ filePath: FILE, line: HUB_LINE, column: 0 });
        more(bay);
        getSceneManager().renderScene(scene);
        return scene;
      }

      it("places an assembly connector's copies along a world axis", () => {
        const scene = assemblyScene();

        const frames = framesOf(copyGhost(scene, [BAY_LINE], {
          directions: [{ count: 4, offset: 50, length: null }],
        }));

        expect(frames).toHaveLength(3);
        near(frames[0].origin, 50, 0, 20);
        near(frames[1].origin, 100, 0, 20);
        near(frames[2].origin, 150, 0, 20);
        near(frames[2].normal, 0, 0, 1);
      });

      it("turns them around another assembly connector's Z axis, or a copy's", () => {
        const scene = assemblyScene(bay => {
          copy("linear", "x", { count: 2, offset: 40 }, bay);
        });

        const aroundHub = framesOf(copyGhost(scene, [BAY_LINE], {
          ...CIRCULAR,
          count: 2,
          axes: [{ kind: 'connector', filePath: FILE, line: HUB_LINE }],
        }));
        // Half a turn about the vertical through the hub at (100, 0).
        expect(aroundHub).toHaveLength(1);
        near(aroundHub[0].origin, 200, 0, 20);

        const aroundCopy = framesOf(copyGhost(scene, [HUB_LINE], {
          ...CIRCULAR,
          count: 2,
          axes: [{ kind: 'connector', filePath: FILE, line: BAY_LINE, slot: 1 }],
        }));
        // Half a turn about bay.instance(1) at (40, 0): the hub at (100, 0) lands on (-20, 0).
        expect(aroundCopy).toHaveLength(1);
        near(aroundCopy[0].origin, -20, 0, 0);
      });
    });
  });
});

/**
 * Whether every triangle still winds the way its stored normals say it should
 * — what a mirror breaks unless the indices are swapped with the vertices.
 */
function windingFollowsNormals(mesh: SceneObjectMesh): boolean {
  const at = (values: number[], index: number) =>
    [values[index * 3], values[index * 3 + 1], values[index * 3 + 2]];
  for (let i = 0; i + 2 < mesh.indices.length; i += 3) {
    const [a, b, c] = [mesh.indices[i], mesh.indices[i + 1], mesh.indices[i + 2]];
    const [ax, ay, az] = at(mesh.vertices, a);
    const [bx, by, bz] = at(mesh.vertices, b);
    const [cx, cy, cz] = at(mesh.vertices, c);
    const [ux, uy, uz] = [bx - ax, by - ay, bz - az];
    const [vx, vy, vz] = [cx - ax, cy - ay, cz - az];
    const cross = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const length = Math.hypot(cross[0], cross[1], cross[2]);
    if (length < 1e-9) {
      // A degenerate triangle winds neither way.
      continue;
    }
    const normal = at(mesh.normals, a);
    const dot = (cross[0] * normal[0] + cross[1] * normal[1] + cross[2] * normal[2]) / length;
    if (dot < 0.5) {
      return false;
    }
  }
  return true;
}

describe("feature ghost — hole", () => {
  setupOC();

  const HOLE_BASE: Omit<HoleGhostRequest, 'frames' | 'scope'> = {
    feature: 'hole',
    diameter: 6,
    depth: null,
    tipAngle: null,
    counterbore: null,
    countersink: null,
  };

  function holeGhost(scene: Scene, overrides: Partial<HoleGhostRequest> = {}) {
    return buildFeatureGhost(scene, {
      ...HOLE_BASE,
      frames: [{ origin: [0, 0, 10], normal: [0, 0, 1] }],
      scope: [],
      ...overrides,
    }, DEFAULT_MESH_CONFIG);
  }

  /** A 60 × 40 × 10 plate at line 4. */
  function plate(): void {
    locatedSketch(3, () => { testRect(60, 40, { at: [-30, -20] }); }, 'xy');
    const box = extrude(10) as unknown as SceneObject;
    box.setSourceLocation({ filePath: FILE, line: 4, column: 0 });
  }

  it("sizes a through hole tool to the stock, below the placement", () => {
    plate();
    const result = holeGhost(render());
    expect(refusal(result)).toBe('');
    if (result.ok) {
      expect(result.solids).toHaveLength(1);
      const box = bounds(result);
      expect(box.maxZ).toBeCloseTo(10, 3);
      expect(box.minZ).toBeCloseTo(-1, 3);
      expect(box.maxX).toBeCloseTo(3, 3);
    }
  });

  it("draws a blind counterbored hole per placement", () => {
    plate();
    const scene = render();
    const two = holeGhost(scene, {
      frames: [{ origin: [-15, 0, 10], normal: [0, 0, 1] }, { origin: [15, 0, 10], normal: [0, 0, 1] }],
      depth: 5, tipAngle: 118, counterbore: { diameter: 11, depth: 2 },
    });
    expect(refusal(two)).toBe('');
    if (two.ok) {
      expect(two.solids).toHaveLength(2);
      const box = bounds(two, 0);
      expect(box.maxX).toBeCloseTo(-15 + 5.5, 3);
      expect(box.maxZ).toBeCloseTo(10, 3);
      expect(box.minZ).toBeLessThan(5);
    }
  });

  /** A 5 thick cover on the plate, at line 6. */
  function coverOnPlate(): void {
    plate();
    locatedSketchAt(5, 10, () => { testRect(20, 20, { at: [-10, -10] }); });
    const cover = extrude(5).new() as unknown as SceneObject;
    cover.setSourceLocation({ filePath: FILE, line: 6, column: 0 });
  }

  it("taps the next solid along the axis, the clearance tool ending on its face", () => {
    coverOnPlate();
    const scene = render();
    const frames = [{ origin: [0, 0, 15] as [number, number, number], normal: [0, 0, 1] as [number, number, number] }];
    const result = holeGhost(scene, { frames, fasten: { diameter: 5 } });
    expect(refusal(result)).toBe('');
    if (result.ok) {
      expect(result.solids).toHaveLength(2);
      // The clearance tool clears the cover the hole sits on and stops where the plate begins.
      const clearance = bounds(result, 0);
      expect(clearance.maxX).toBeCloseTo(3, 3);
      expect(clearance.maxZ).toBeCloseTo(15, 3);
      expect(clearance.minZ).toBeCloseTo(10, 3);
      // The tap-drill bore takes over there, through the plate's whole reach.
      const tapped = bounds(result, 1);
      expect(tapped.maxX).toBeCloseTo(2.5, 3);
      expect(tapped.maxZ).toBeCloseTo(10, 3);
      expect(tapped.minZ).toBeCloseTo(15 - 15 * 1.1, 3);
    }
    // A blind bore stops at its depth below where the axis enters the plate.
    const blind = holeGhost(scene, { frames, fasten: { diameter: 5, depth: 4 } });
    expect(refusal(blind)).toBe('');
    if (blind.ok) {
      expect(blind.solids).toHaveLength(2);
      expect(bounds(blind, 1).maxZ).toBeCloseTo(10, 3);
      expect(bounds(blind, 1).minZ).toBeCloseTo(6, 3);
    }
    // The drill point reaches below the blind depth.
    const pointed = holeGhost(scene, { frames, fasten: { diameter: 5, depth: 4, tipAngle: 118 } });
    if (pointed.ok) {
      expect(bounds(pointed, 1).minZ).toBeCloseTo(6 - 2.5 / Math.tan(59 * Math.PI / 180), 3);
    }
    // A scope naming the cover reads the same: the plate is the first solid past it.
    const scoped = holeGhost(scene, { frames, scope: [{ filePath: FILE, line: 6 }], fasten: { diameter: 5, depth: 4 } });
    expect(refusal(scoped)).toBe('');
    if (scoped.ok) {
      expect(bounds(scoped, 0).minZ).toBeCloseTo(10, 3);
      expect(bounds(scoped, 1).minZ).toBeCloseTo(6, 3);
    }
  });

  it("draws the clearance alone where nothing lies past it to tap", () => {
    plate();
    const result = holeGhost(render(), { fasten: { diameter: 5 } });
    expect(refusal(result)).toBe('');
    if (result.ok) {
      expect(result.solids).toHaveLength(1);
      expect(bounds(result, 0).minZ).toBeCloseTo(-1, 3);
    }
  });

  it("refuses an empty placement list and surfaces a bad counterbore", () => {
    plate();
    const scene = render();
    expect(refusal(holeGhost(scene, { frames: [] }))).toMatch(/Pick where/);
    const bad = holeGhost(scene, { counterbore: { diameter: 5, depth: 2 } });
    expect(bad.ok).toBe(false);
    if (bad.ok === false) {
      expect(bad.surface).toBe(true);
      expect(bad.reason).toMatch(/counterbore diameter/);
    }
  });
});

describe("feature ghost — rib", () => {
  setupOC();

  const RIB_BASE: Omit<RibGhostRequest, 'spine' | 'scope'> = {
    feature: 'rib',
    op: 'add',
    thickness: 5,
    parallel: false,
    extend: false,
    draft: null,
  };

  function ribGhost(
    scene: Scene,
    spineLine: number,
    overrides: Partial<RibGhostRequest> = {},
  ) {
    return buildFeatureGhost(
      scene,
      {
        ...RIB_BASE,
        scope: [],
        ...overrides,
        spine: { filePath: FILE, line: spineLine },
      },
      DEFAULT_MESH_CONFIG,
    );
  }

  /** The shelled box every rib test walls up, plus its front spine sketch. */
  function shelledBoxWithSpine(): { box: SceneObject } {
    locatedSketch(3, () => { testRect(100, 50, { at: [-50, -25] }); }, 'xy');
    const box = extrude(30) as unknown as SceneObject;
    box.setSourceLocation({ filePath: FILE, line: 4, column: 0 });
    const sh = shell(-4, (box as any).endFaces()) as unknown as SceneObject;
    sh.setSourceLocation({ filePath: FILE, line: 5, column: 0 });
    const spine = sketch("front", () => {
        const sg1 = line([-20, 15], [20, 15]);
        horizontal(sg1);
      }) as Sketch;
    spine.setSourceLocation({ filePath: FILE, line: 7, column: 0 });
    return { box: sh };
  }

  /** The rib refuses a spine that forks, so the dialog says it instead of walling part of the spine. */
  it("says a spine that forks is refused, naming the point", () => {
    locatedSketch(3, () => { testRect(100, 50, { at: [-50, -25] }); }, 'xy');
    const box = extrude(30);
    shell(-4, (box as any).endFaces());
    locatedSketch(7, () => {
      line([-20, 15], [0, 15]);
      line([0, 15], [20, 15]);
      line([0, 15], [0, 25]);
    }, 'xz');
    const scene = render();

    expect(ribGhost(scene, 7)).toEqual({
      ok: false, surface: true, reason: 'rib spine branches at (0, 0, 15); a curve cannot fork.',
    });
    expect(ribGhost(scene, 7, { extend: true, parallel: true })).toEqual({
      ok: false, surface: true, reason: 'rib spine branches at (0, 0, 15); a curve cannot fork.',
    });
  });

  it("meshes the conformed wall inside the cavity", () => {
    shelledBoxWithSpine();
    const scene = render();

    const result = ribGhost(scene, 7);
    expect(refusal(result)).toBe('');
    if (result.ok) {
      expect(result.solids.length).toBeGreaterThan(0);
      const box = bounds(result);
      // Conformance keeps the wall inside the shelled box.
      expect(box.minX).toBeGreaterThanOrEqual(-50 - 0.1);
      expect(box.maxX).toBeLessThanOrEqual(50 + 0.1);
      expect(box.minY).toBeGreaterThanOrEqual(-25 - 0.1);
      expect(box.maxY).toBeLessThanOrEqual(25 + 0.1);
      expect(box.minZ).toBeGreaterThanOrEqual(-0.1);
      expect(box.maxZ).toBeLessThanOrEqual(30 + 0.1);
    }
  });

  it("resolves an explicit scope statement, parallel and extended", () => {
    shelledBoxWithSpine();
    const scene = render();

    const result = ribGhost(scene, 7, {
      parallel: true,
      extend: true,
      scope: [{ filePath: FILE, line: 5 }],
    });
    expect(refusal(result)).toBe('');
    if (result.ok) {
      expect(result.solids.length).toBeGreaterThan(0);
    }
  });

  it("builds the exact tapered prism for a parallel draft", () => {
    shelledBoxWithSpine();
    const scene = render();

    const result = ribGhost(scene, 7, { parallel: true, draft: 3 });
    expect(refusal(result)).toBe('');
  });

  it("refuses a spine the scene does not hold", () => {
    shelledBoxWithSpine();
    const scene = render();

    expect(refusal(ribGhost(scene, 99))).toContain('not in the rendered scene');
  });

  it("refuses a scope statement the scene does not hold", () => {
    shelledBoxWithSpine();
    const scene = render();

    const result = ribGhost(scene, 7, { scope: [{ filePath: FILE, line: 99 }] });
    expect(refusal(result)).toContain('scope solid is not in the rendered scene');
  });

  it("refuses when the scene has no solids to conform to", () => {
    locatedSketch(7, () => {
      line([-20, 15], [20, 15]);
    }, 'xz');
    const scene = render();

    expect(refusal(ribGhost(scene, 7))).toContain('no solids to conform to');
  });

  it("edit mode: conforms against the pre-statement bodies via `exclude`", () => {
    // The rib3 repro: the statement being edited is APPLIED — built and fused
    // into the model. Without `exclude` the ghost prism is cut against a body
    // that already contains the rib, leaving only boundary slivers (the
    // flat-sheet bug); with it, the scope reads as of just before the rib.
    sketch("top", () => {
        testRect(100, 50, { at: [-50, -25] });
      });
    const box = extrude(30);
    const sh = shell(-4, (box as any).endFaces());
    fillet(2, (sh as any).internalEdges());
    const spine = locatedSketch(15, () => {
      // legacy: move([-46, 20]); aLine(-45, 20) — absolute -45° from +X
      line([-46, 20], [-46 + 20 * Math.cos(Math.PI / 4), 20 - 20 * Math.sin(Math.PI / 4)]);
    }, 'xz');
    void spine;
    const r = rib(5).parallel() as unknown as SceneObject;
    r.setSourceLocation({ filePath: FILE, line: 20, column: 0 });
    const scene = render();

    // Sketch line 15 sits on the 'front' plane in the repro; locatedSketch
    // draws on xz which shares the geometry for this purpose.
    const result = ribGhost(scene, 15, {
      parallel: true,
      exclude: { filePath: FILE, line: 20 },
    });
    expect(refusal(result)).toBe('');
    if (result.ok) {
      expect(result.solids).toHaveLength(1);
      const wall = bounds(result);
      // The proper gusset: full 5-thickness slab under the spine, inside the
      // cavity — never buried in the wall (x < -46) or under the floor (z < 4).
      expect(wall.maxY - wall.minY).toBeGreaterThan(4.9);
      expect(wall.minX).toBeGreaterThanOrEqual(-46 - 0.1);
      expect(wall.minZ).toBeGreaterThanOrEqual(4 - 0.1);
    }
  });

  /**
   * The same edit, with the rib scoped to the box: the box's body was taken
   * by the shell and the fillet before the rib, so the scope follows it there
   * (as the build's `resolveFusionStock` does) and stops before the edited
   * rib — the cavity body, not the box's long-gone original and not nothing.
   */
  it("edit mode: a scoped body is followed to where the features before the statement left it", () => {
    sketch("top", () => {
        testRect(100, 50, { at: [-50, -25] });
      });
    const box = extrude(30) as unknown as SceneObject;
    box.setSourceLocation({ filePath: FILE, line: 5, column: 0 });
    const sh = shell(-4, (box as any).endFaces());
    fillet(2, (sh as any).internalEdges());
    locatedSketch(15, () => {
      line([-46, 20], [-46 + 20 * Math.cos(Math.PI / 4), 20 - 20 * Math.sin(Math.PI / 4)]);
    }, 'xz');
    const r = rib(5).parallel() as unknown as SceneObject;
    r.setSourceLocation({ filePath: FILE, line: 20, column: 0 });
    const scene = render();

    const result = ribGhost(scene, 15, {
      parallel: true,
      scope: [{ filePath: FILE, line: 5 }],
      exclude: { filePath: FILE, line: 20 },
    });
    expect(refusal(result)).toBe('');
    if (result.ok) {
      expect(result.solids).toHaveLength(1);
      const wall = bounds(result);
      expect(wall.maxY - wall.minY).toBeGreaterThan(4.9);
      expect(wall.minX).toBeGreaterThanOrEqual(-46 - 0.1);
      expect(wall.minZ).toBeGreaterThanOrEqual(4 - 0.1);
    }
  });
});

const OFFSET_BASE: Omit<OffsetGhostRequest, 'entities'> = {
  feature: 'offset',
  distance: 5,
  close: false,
};

function offsetGhost(
  scene: Scene,
  entities: { shapeId: string }[],
  overrides: Partial<OffsetGhostRequest> = {},
) {
  return buildFeatureGhost(scene, { ...OFFSET_BASE, ...overrides, entities }, DEFAULT_MESH_CONFIG);
}

/** Every vertex across a ghost body's meshes, as [x, y, z] triples. */
function wireVertices(result: FeatureGhostResult, solid = 0): [number, number, number][] {
  if (!result.ok) {
    throw new Error(`ghost refused: ${refusal(result)}`);
  }
  const points: [number, number, number][] = [];
  for (const mesh of result.solids[solid].meshes) {
    for (let i = 0; i < mesh.vertices.length; i += 3) {
      points.push([mesh.vertices[i], mesh.vertices[i + 1], mesh.vertices[i + 2]]);
    }
  }
  return points;
}

describe("offset ghost", () => {
  setupOC();

  it("offsets a picked straight edge parallel to itself, on the sketch plane", () => {
    const s = locatedSketch(5, () => { testRect(100, 50); });
    const scene = render();
    // OCC boxes carry a ±0.1 gap, so "flat" means thinner than that padding
    // and the midline is the exact coordinate.
    const horizontal = [...s.getEdgesWithOwner().keys()].find(e => {
      const box = ShapeOps.getBoundingBox(e);
      return box.maxY - box.minY < 0.3 && box.maxX - box.minX > 1;
    })!;
    const edgeBox = ShapeOps.getBoundingBox(horizontal);
    const edgeY = (edgeBox.minY + edgeBox.maxY) / 2;

    const result = offsetGhost(scene, [{ shapeId: horizontal.id }]);

    expect(refusal(result)).toBe('');
    if (!result.ok) {
      return;
    }
    expect(result.solids).toHaveLength(1);
    for (const [, y, z] of wireVertices(result)) {
      expect(Math.abs(y - edgeY)).toBeCloseTo(5, 3);
      expect(z).toBeCloseTo(0, 3);
    }
  });

  it("close caps the open offset back onto its source", () => {
    const s = locatedSketch(5, () => { line([0, 0], [40, 0]); });
    const scene = render();
    const edge = [...s.getEdgesWithOwner().keys()][0];

    const result = offsetGhost(scene, [{ shapeId: edge.id }], { close: true });

    expect(refusal(result)).toBe('');
    if (!result.ok) {
      return;
    }
    // The offset wire plus the two straight caps back onto the original.
    expect(result.solids).toHaveLength(3);
  });

  it("an empty pick list offsets the whole active (last) sketch", () => {
    locatedSketch(5, () => { testRect(100, 50); });
    const active = locatedSketch(8, () => { circle([0, 0], 10); });
    const scene = render();
    const circleEdge = [...active.getEdgesWithOwner().keys()][0];
    const circleBox = ShapeOps.getBoundingBox(circleEdge);
    // Strip the box's ±0.1 gap to get the circle's true width.
    const circleWidth = circleBox.maxX - circleBox.minX - 0.2;

    const result = offsetGhost(scene, []);

    expect(refusal(result)).toBe('');
    if (!result.ok) {
      return;
    }
    expect(result.solids).toHaveLength(1);
    const xs = wireVertices(result).map(([x]) => x);
    const width = Math.max(...xs) - Math.min(...xs);
    // The circle's outline ±5 whichever side the sign lands on — never the
    // first sketch's 100-wide rect.
    expect(Math.abs(Math.abs(width - circleWidth) - 10)).toBeLessThan(0.5);
  });

  it("refuses picks that live in different sketches", () => {
    const a = locatedSketch(5, () => { testRect(100, 50); });
    const b = locatedSketch(8, () => { circle([0, 0], 10); });
    const scene = render();
    const edgeA = [...a.getEdgesWithOwner().keys()][0];
    const edgeB = [...b.getEdgesWithOwner().keys()][0];

    const result = offsetGhost(scene, [{ shapeId: edgeA.id }, { shapeId: edgeB.id }]);

    expect(result.ok).toBe(false);
  });

  it("refuses a pick the scene doesn't hold", () => {
    locatedSketch(5, () => { testRect(100, 50); });
    const scene = render();

    expect(offsetGhost(scene, [{ shapeId: 'not-a-shape' }]).ok).toBe(false);
  });

  it("draws nothing at a zero distance", () => {
    const s = locatedSketch(5, () => { testRect(100, 50); });
    const scene = render();
    const edge = [...s.getEdgesWithOwner().keys()][0];

    const result = offsetGhost(scene, [{ shapeId: edge.id }], { distance: 0 });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.solids).toHaveLength(0);
    }
  });
});

const FILLET2D_BASE: Omit<Fillet2DGhostRequest, 'entities'> = {
  feature: 'fillet2d',
  radius: 5,
};

function fillet2dGhost(
  scene: Scene,
  entities: { shapeId: string }[],
  overrides: Partial<Fillet2DGhostRequest> = {},
) {
  return buildFeatureGhost(scene, { ...FILLET2D_BASE, ...overrides, entities }, DEFAULT_MESH_CONFIG);
}

describe("fillet2d ghost", () => {
  setupOC();

  it("draws one arc at the corner two picked edges share, on the sketch plane", () => {
    const s = locatedSketch(5, () => { testRect(100, 50); });
    const scene = render();
    // Any horizontal and any vertical edge of a rect share exactly one
    // corner: where the vertical's x meets the horizontal's y. OCC boxes
    // carry a ±0.1 gap, so "flat" means thinner than that padding and the
    // midline is the exact coordinate.
    const edges = [...s.getEdgesWithOwner().keys()];
    const horizontal = edges.find(e => {
      const box = ShapeOps.getBoundingBox(e);
      return box.maxY - box.minY < 0.3 && box.maxX - box.minX > 1;
    })!;
    const vertical = edges.find(e => {
      const box = ShapeOps.getBoundingBox(e);
      return box.maxX - box.minX < 0.3 && box.maxY - box.minY > 1;
    })!;
    const hBox = ShapeOps.getBoundingBox(horizontal);
    const vBox = ShapeOps.getBoundingBox(vertical);
    const corner = { x: (vBox.minX + vBox.maxX) / 2, y: (hBox.minY + hBox.maxY) / 2 };

    const result = fillet2dGhost(scene, [{ shapeId: horizontal.id }, { shapeId: vertical.id }]);

    expect(refusal(result)).toBe('');
    if (!result.ok) {
      return;
    }
    // Only the new arc — the trimmed survivors stay off the ghost.
    expect(result.solids).toHaveLength(1);
    for (const [x, y, z] of wireVertices(result)) {
      // A radius-5 arc hugs its corner: every point sits between the arc's
      // sagitta (~0.41·r) and the tangent points (r away).
      const distance = Math.hypot(x - corner.x, y - corner.y);
      expect(distance).toBeLessThanOrEqual(5.01);
      expect(distance).toBeGreaterThan(1.5);
      expect(z).toBeCloseTo(0, 3);
    }
  });

  it("an empty pick list fillets the whole active (last) sketch", () => {
    locatedSketch(5, () => { testRect(100, 50); });
    const active = locatedSketch(8, () => { testRect(20, 10); });
    const scene = render();
    // The active rect's own bounds — the arcs must land inside it, never on
    // the first sketch's 100-wide rect.
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const edge of active.getEdgesWithOwner().keys()) {
      const box = ShapeOps.getBoundingBox(edge);
      minX = Math.min(minX, box.minX); maxX = Math.max(maxX, box.maxX);
      minY = Math.min(minY, box.minY); maxY = Math.max(maxY, box.maxY);
    }

    const result = fillet2dGhost(scene, [], { radius: 2 });

    expect(refusal(result)).toBe('');
    if (!result.ok) {
      return;
    }
    expect(result.solids).toHaveLength(4);
    for (let solid = 0; solid < result.solids.length; solid++) {
      for (const [x, y] of wireVertices(result, solid)) {
        expect(x).toBeGreaterThan(minX - 0.5);
        expect(x).toBeLessThan(maxX + 0.5);
        expect(y).toBeGreaterThan(minY - 0.5);
        expect(y).toBeLessThan(maxY + 0.5);
      }
    }
  });

  it("a single picked edge has no corner to round", () => {
    const s = locatedSketch(5, () => { line([0, 0], [40, 0]); });
    const scene = render();
    const edge = [...s.getEdgesWithOwner().keys()][0];

    const result = fillet2dGhost(scene, [{ shapeId: edge.id }]);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.solids).toHaveLength(0);
    }
  });

  it("a corner the radius can't take contributes no arc", () => {
    // Two collinear segments meet at 180° — no circle is tangent to both,
    // the maker skips the corner, and the ghost mirrors the apply: nothing.
    const s = locatedSketch(5, () => { line([0, 0], [20, 0]); line([20, 0], [40, 0]); });
    const scene = render();
    const edges = [...s.getEdgesWithOwner().keys()];

    const result = fillet2dGhost(scene, edges.map(e => ({ shapeId: e.id })));

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.solids).toHaveLength(0);
    }
  });

  it("refuses a pick the scene doesn't hold", () => {
    locatedSketch(5, () => { testRect(100, 50); });
    const scene = render();

    expect(fillet2dGhost(scene, [{ shapeId: 'not-a-shape' }]).ok).toBe(false);
  });

  it("draws nothing at a radius still being typed", () => {
    const s = locatedSketch(5, () => { testRect(100, 50); });
    const scene = render();
    const edge = [...s.getEdgesWithOwner().keys()][0];

    const result = fillet2dGhost(scene, [{ shapeId: edge.id }], { radius: 0 });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.solids).toHaveLength(0);
    }
  });
});

const COPY2D_BASE: Omit<Copy2DGhostRequest, 'entities'> = {
  feature: 'copy2d',
  kind: 'linear',
  axes: [{ kind: 'local', axis: 'x' }],
  directions: [{ count: 3, offset: 40, length: null }],
  centered: false,
  center: null,
  count: null,
  sweep: null,
};

function copy2dGhost(
  scene: Scene,
  entities: { shapeId: string }[],
  overrides: Partial<Copy2DGhostRequest> = {},
) {
  return buildFeatureGhost(scene, { ...COPY2D_BASE, ...overrides, entities }, DEFAULT_MESH_CONFIG);
}

/** One ghost instance's extent, straight off its wire vertices (no box gap). */
function instanceBounds(result: FeatureGhostResult, solid = 0) {
  const points = wireVertices(result, solid);
  const along = (i: number) => points.map(p => p[i]);
  const [xs, ys] = [along(0), along(1)];
  return {
    minX: Math.min(...xs), maxX: Math.max(...xs),
    minY: Math.min(...ys), maxY: Math.max(...ys),
  };
}

describe("copy2d ghost", () => {
  setupOC();

  it("an empty pick list copies the whole active (last) sketch", () => {
    locatedSketch(5, () => { testRect(10, 10); });
    const active = locatedSketch(8, () => { testRect(100, 50); line([250, 50], [250, 80]); });
    const scene = render();
    // The active sketch's own extent, with the OCC boxes' ±0.1 gap stripped.
    const boxes = [...active.getEdgesWithOwner().keys()].map(e => ShapeOps.getBoundingBox(e));
    const width = Math.max(...boxes.map(b => b.maxX)) - Math.min(...boxes.map(b => b.minX)) - 0.2;

    const result = copy2dGhost(scene, [], {
      directions: [{ count: 2, offset: 500, length: null }],
    });

    expect(refusal(result)).toBe('');
    if (!result.ok) {
      return;
    }
    expect(result.solids).toHaveLength(1);
    // The instance spans the whole active sketch — rect and standalone line
    // both, wider than the rect alone — and never the first sketch's 10-wide
    // rect.
    const box = instanceBounds(result, 0);
    expect(box.maxX - box.minX).toBeGreaterThan(100.5);
    expect(box.maxX - box.minX).toBeCloseTo(width, 0);
  });

  it("centers the copies on the original", () => {
    const s = locatedSketch(5, () => { testRect(100, 50); });
    const scene = render();
    const edge = [...s.getEdgesWithOwner().keys()][0];

    const result = copy2dGhost(scene, [{ shapeId: edge.id }], { centered: true });

    expect(refusal(result)).toBe('');
    if (!result.ok) {
      return;
    }
    // The original holds the middle cell, so the two clones sit a step to
    // either side of it — two steps apart, not one.
    expect(result.solids).toHaveLength(2);
    expect(instanceBounds(result, 1).minX - instanceBounds(result, 0).minX).toBeCloseTo(80, 3);
  });

  it("copies a picked .guide() primitive, and leaves guides out of the whole-sketch form", () => {
    const s = locatedSketch(5, () => { testRect(100, 50); line([250, 0], [250, 80]).guide(); });
    const scene = render();
    const guide = [...s.getEdgesWithOwner({ excludeGuide: false }).keys()].find(e => e.isGuideShape())!;

    const picked = copy2dGhost(scene, [{ shapeId: guide.id }]);

    expect(refusal(picked)).toBe('');
    if (!picked.ok) {
      return;
    }
    // Two clones of the guide line alone, a step apart along x.
    expect(picked.solids).toHaveLength(2);
    expect(instanceBounds(picked, 0).minX).toBeCloseTo(290, 3);
    expect(instanceBounds(picked, 0).maxX).toBeCloseTo(290, 3);
    expect(instanceBounds(picked, 0).maxY).toBeCloseTo(80, 3);

    // The target-less statement copies real geometry only — the rect.
    const whole = copy2dGhost(scene, []);
    expect(refusal(whole)).toBe('');
    if (!whole.ok) {
      return;
    }
    const box = instanceBounds(whole, 0);
    expect(box.maxX - box.minX).toBeCloseTo(100, 3);
  });

  it("leaves out the instances the skip list names", () => {
    const s = locatedSketch(5, () => { testRect(100, 50); });
    const scene = render();
    const picks = [{ shapeId: [...s.getEdgesWithOwner().keys()][0].id }];

    const plain = copy2dGhost(scene, picks);
    const skipped = copy2dGhost(scene, picks, { skip: [[1]] });

    expect(refusal(plain)).toBe('');
    expect(refusal(skipped)).toBe('');
    if (!plain.ok || !skipped.ok) {
      return;
    }
    // Index 1 gone, index 2 still standing where the unskipped run put it.
    expect(skipped.solids).toHaveLength(1);
    expect(instanceBounds(skipped, 0).minX).toBeCloseTo(instanceBounds(plain, 1).minX, 3);
  });

  it("walks a picked sketch line as the direction", () => {
    const s = locatedSketch(5, () => { testRect(100, 50); line([250, 50], [250, 80]); });
    const scene = render();
    const edges = [...s.getEdgesWithOwner().keys()];
    // The standalone vertical line: flat in x and shorter than the rect's
    // 50-tall sides (OCC boxes carry a ±0.1 gap, so "flat" means < 0.3).
    const vline = edges.find(e => {
      const box = ShapeOps.getBoundingBox(e);
      return box.maxX - box.minX < 0.3 && box.maxY - box.minY < 40;
    })!;
    const rectEdge = edges.find(e => ShapeOps.getBoundingBox(e).maxX - ShapeOps.getBoundingBox(e).minX > 1)!;

    const result = copy2dGhost(scene, [{ shapeId: rectEdge.id }], {
      axes: [{ kind: 'edge', shapeId: vline.id }],
      directions: [{ count: 3, offset: 20, length: null }],
    });

    expect(refusal(result)).toBe('');
    if (!result.ok) {
      return;
    }
    expect(result.solids).toHaveLength(2);
    // The step runs along the picked line — pure y, whichever way it points.
    const [a, b] = [instanceBounds(result, 0), instanceBounds(result, 1)];
    expect(Math.abs(b.minY - a.minY)).toBeCloseTo(20, 3);
    expect(b.minX).toBeCloseTo(a.minX, 3);
  });

  it("divides a circular total sweep by the count, not the gaps", () => {
    const s = locatedSketch(5, () => { line([0, 0], [10, 0]); });
    const scene = render();
    const edge = [...s.getEdgesWithOwner().keys()][0];

    const result = copy2dGhost(scene, [{ shapeId: edge.id }], {
      kind: 'circular', axes: [], directions: [],
      center: [0, 0], count: 4, sweep: { mode: 'angle', value: 90 },
    });

    expect(refusal(result)).toBe('');
    if (!result.ok) {
      return;
    }
    expect(result.solids).toHaveLength(3);
    // 90° across four instances = 22.5° steps (copy-circular2d.ts:49), not
    // the repeat's 30° gaps: the first clone's far end lands at 22.5°.
    const first = instanceBounds(result, 0);
    expect(first.maxX).toBeCloseTo(10 * Math.cos(Math.PI / 8), 3);
    expect(Math.max(Math.abs(first.minY), Math.abs(first.maxY)))
      .toBeCloseTo(10 * Math.sin(Math.PI / 8), 3);
  });

  it("spins about the stated center on the sketch plane", () => {
    const s = locatedSketch(5, () => { line([0, 0], [10, 0]); });
    const scene = render();
    const edge = [...s.getEdgesWithOwner().keys()][0];

    const result = copy2dGhost(scene, [{ shapeId: edge.id }], {
      kind: 'circular', axes: [], directions: [],
      center: [10, 0], count: 2, sweep: { mode: 'angle', value: 360 },
    });

    expect(refusal(result)).toBe('');
    if (!result.ok) {
      return;
    }
    // A half turn about (10, 0) carries the 0–10 line to 10–20 — about the
    // origin it would land at -10–0 instead.
    expect(result.solids).toHaveLength(1);
    const box = instanceBounds(result, 0);
    expect(box.minX).toBeCloseTo(10, 3);
    expect(box.maxX).toBeCloseTo(20, 3);
  });

  it("refuses a direction pick that is not a straight line", () => {
    const s = locatedSketch(5, () => { testRect(100, 50); circle([250, 50], 10); });
    const scene = render();
    const edges = [...s.getEdgesWithOwner().keys()];
    const arc = edges.find(e => {
      const box = ShapeOps.getBoundingBox(e);
      return box.maxX - box.minX > 1 && box.maxX - box.minX < 20;
    })!;
    const rectEdge = edges.find(e => ShapeOps.getBoundingBox(e).maxX - ShapeOps.getBoundingBox(e).minX > 50)!;

    const result = copy2dGhost(scene, [{ shapeId: rectEdge.id }], {
      axes: [{ kind: 'edge', shapeId: arc.id }],
    });

    expect(result.ok).toBe(false);
  });

  it("refuses more instances than it draws", () => {
    const s = locatedSketch(5, () => { testRect(100, 50); });
    const scene = render();
    const edge = [...s.getEdgesWithOwner().keys()][0];

    const result = copy2dGhost(scene, [{ shapeId: edge.id }], {
      directions: [{ count: 300, offset: 5, length: null }],
    });

    expect(result.ok).toBe(false);
    expect(refusal(result)).toContain('299');
    // A limit the user can act on — the dialog says this one out loud.
    expect('surface' in result && result.surface).toBe(true);
  });

  it("draws nothing while the numbers are still being typed", () => {
    const s = locatedSketch(5, () => { testRect(100, 50); });
    const scene = render();
    const picks = [{ shapeId: [...s.getEdgesWithOwner().keys()][0].id }];

    const typing: Partial<Copy2DGhostRequest>[] = [
      { directions: [{ count: 1, offset: 40, length: null }] },
      { directions: [{ count: 3, offset: 0, length: null }] },
      { kind: 'circular', axes: [], directions: [], center: null, count: 4, sweep: { mode: 'angle', value: 360 } },
    ];
    for (const overrides of typing) {
      const result = copy2dGhost(scene, picks, overrides);
      expect(result.ok, JSON.stringify(overrides)).toBe(true);
      if (result.ok) {
        expect(result.solids).toHaveLength(0);
      }
    }
  });

  it("refuses a pick or a direction line the scene doesn't hold", () => {
    const s = locatedSketch(5, () => { testRect(100, 50); });
    const scene = render();
    const edge = [...s.getEdgesWithOwner().keys()][0];

    expect(copy2dGhost(scene, [{ shapeId: 'not-a-shape' }]).ok).toBe(false);
    expect(copy2dGhost(scene, [{ shapeId: edge.id }], {
      axes: [{ kind: 'edge', shapeId: 'not-a-shape' }],
    }).ok).toBe(false);
  });
});

function mirror2dGhost(
  scene: Scene,
  entities: { shapeId: string }[],
  axis: Mirror2DGhostRequest['axis'] = { kind: 'local', axis: 'y' },
) {
  return buildFeatureGhost(scene, { feature: 'mirror2d', entities, axis }, DEFAULT_MESH_CONFIG);
}

describe("mirror2d ghost", () => {
  setupOC();

  /** Every edge of the sketch as picks — testRect is four line statements. */
  const allPicks = (s: Sketch) => [...s.getEdgesWithOwner().keys()].map(e => ({ shapeId: e.id }));

  it("reflects the picked geometry across the sketch's Y axis", () => {
    // A rect standing entirely in +x: its reflection lands entirely in -x.
    const s = locatedSketch(5, () => { testRect(100, 50, { at: [20, 0] }); });
    const scene = render();

    const result = mirror2dGhost(scene, allPicks(s));

    expect(refusal(result)).toBe('');
    if (!result.ok) {
      return;
    }
    expect(result.solids).toHaveLength(1);
    const box = instanceBounds(result, 0);
    expect(box.maxX).toBeCloseTo(-20, 3);
    expect(box.minX).toBeCloseTo(-120, 3);
    // Y is untouched by a reflection across Y.
    expect(box.minY).toBeCloseTo(0, 3);
    expect(box.maxY).toBeCloseTo(50, 3);
  });

  it("reflects across the sketch's X axis", () => {
    const s = locatedSketch(5, () => { testRect(100, 50, { at: [0, 10] }); });
    const scene = render();

    const result = mirror2dGhost(scene, allPicks(s), { kind: 'local', axis: 'x' });

    expect(refusal(result)).toBe('');
    if (!result.ok) {
      return;
    }
    const box = instanceBounds(result, 0);
    expect(box.maxY).toBeCloseTo(-10, 3);
    expect(box.minY).toBeCloseTo(-60, 3);
    expect(box.minX).toBeCloseTo(0, 3);
  });

  it("a pick stands for its whole producing primitive", () => {
    // A rect line and a circle: picking the circle's edge alone reflects
    // the circle (its owner), never the rect's lines.
    const s = locatedSketch(5, () => { testRect(100, 50, { at: [20, 0] }); circle([200, 25], 10); });
    const scene = render();
    const arc = [...s.getEdgesWithOwner().keys()].find(e => ShapeOps.getBoundingBox(e).minX > 150)!;

    const result = mirror2dGhost(scene, [{ shapeId: arc.id }]);

    expect(refusal(result)).toBe('');
    if (!result.ok) {
      return;
    }
    // The reflected circle is centered on (-200, 25) — the wire's coarse
    // tessellation need not touch the exact extremes, so the box's center
    // and its side of the axis are what to read. Nothing of the rect rides
    // along.
    const box = instanceBounds(result, 0);
    expect((box.minX + box.maxX) / 2).toBeCloseTo(-200, 1);
    expect((box.minY + box.maxY) / 2).toBeCloseTo(25, 1);
    expect(box.maxX).toBeLessThan(-185);
    expect(box.maxX - box.minX).toBeLessThan(21);
  });

  it("reflects across a picked sketch line", () => {
    // A vertical line at x = 150 as the mirror: the rect at [20, 120] lands
    // at [180, 280].
    const s = locatedSketch(5, () => { testRect(100, 50, { at: [20, 0] }); line([150, -20], [150, 80]); });
    const scene = render();
    const edges = [...s.getEdgesWithOwner().keys()];
    const vline = edges.find(e => {
      const box = ShapeOps.getBoundingBox(e);
      return box.maxX - box.minX < 0.3 && box.maxY - box.minY > 60;
    })!;
    const rectEdges = edges.filter(e => e !== vline).map(e => ({ shapeId: e.id }));

    const result = mirror2dGhost(scene, rectEdges, { kind: 'edge', shapeId: vline.id });

    expect(refusal(result)).toBe('');
    if (!result.ok) {
      return;
    }
    const box = instanceBounds(result, 0);
    expect(box.minX).toBeCloseTo(180, 3);
    expect(box.maxX).toBeCloseTo(280, 3);
    expect(box.minY).toBeCloseTo(0, 3);
  });

  it("reflects across a picked .guide() line", () => {
    const s = locatedSketch(5, () => { testRect(100, 50, { at: [20, 0] }); line([150, -20], [150, 80]).guide(); });
    const scene = render();
    const guide = [...s.getEdgesWithOwner({ excludeGuide: false }).keys()].find(e => {
      const box = ShapeOps.getBoundingBox(e);
      return box.maxX - box.minX < 0.3 && box.maxY - box.minY > 60;
    })!;
    // The profile index never holds the guide — the targets are the rect alone.
    expect([...s.getEdgesWithOwner().keys()]).not.toContain(guide);

    const result = mirror2dGhost(scene, allPicks(s), { kind: 'edge', shapeId: guide.id });

    expect(refusal(result)).toBe('');
    if (!result.ok) {
      return;
    }
    const box = instanceBounds(result, 0);
    expect(box.minX).toBeCloseTo(180, 3);
    expect(box.maxX).toBeCloseTo(280, 3);
  });

  it("reflects a picked .guide() primitive", () => {
    const s = locatedSketch(5, () => { testRect(100, 50, { at: [20, 0] }); line([150, -20], [150, 80]).guide(); });
    const scene = render();
    const guide = [...s.getEdgesWithOwner({ excludeGuide: false }).keys()].find(e => e.isGuideShape())!;

    // Across the sketch's Y axis: the guide line at x = 150 lands at x = -150.
    const result = mirror2dGhost(scene, [{ shapeId: guide.id }]);

    expect(refusal(result)).toBe('');
    if (!result.ok) {
      return;
    }
    expect(result.solids).toHaveLength(1);
    const box = instanceBounds(result, 0);
    expect(box.minX).toBeCloseTo(-150, 3);
    expect(box.maxX).toBeCloseTo(-150, 3);
    expect(box.maxY).toBeCloseTo(80, 3);
  });

  it("an empty pick list mirrors the whole active (last) sketch", () => {
    locatedSketch(5, () => { testRect(10, 10); });
    const active = locatedSketch(8, () => { testRect(100, 50, { at: [20, 0] }); line([250, 50], [250, 80]); });
    const scene = render();
    const boxes = [...active.getEdgesWithOwner().keys()].map(e => ShapeOps.getBoundingBox(e));
    const width = Math.max(...boxes.map(b => b.maxX)) - Math.min(...boxes.map(b => b.minX)) - 0.2;

    const result = mirror2dGhost(scene, []);

    expect(refusal(result)).toBe('');
    if (!result.ok) {
      return;
    }
    const box = instanceBounds(result, 0);
    // The whole active sketch, reflected into -x.
    expect(box.maxX - box.minX).toBeCloseTo(width, 0);
    expect(box.maxX).toBeLessThan(0);
  });

  it("refuses a curved mirror line and picks the scene doesn't hold", () => {
    const s = locatedSketch(5, () => { testRect(100, 50); circle([200, 0], 10); });
    const scene = render();
    const edges = [...s.getEdgesWithOwner().keys()];
    const arc = edges.find(e => ShapeOps.getBoundingBox(e).minX > 150)!;
    const rectEdge = edges.find(e => ShapeOps.getBoundingBox(e).maxX < 150)!;

    expect(refusal(mirror2dGhost(scene, [{ shapeId: rectEdge.id }], { kind: 'edge', shapeId: arc.id })))
      .toMatch(/not a straight line/);
    expect(mirror2dGhost(scene, [{ shapeId: 'not-a-shape' }]).ok).toBe(false);
    expect(mirror2dGhost(scene, [{ shapeId: rectEdge.id }], { kind: 'edge', shapeId: 'not-a-shape' }).ok).toBe(false);
  });
});

describe("feature ghost — mirror", () => {
  setupOC();

  const MIRROR_BASE: Omit<MirrorGhostRequest, 'targets'> = {
    feature: 'mirror',
    op: 'add',
    plane: { kind: 'standard', plane: 'xy' },
  };

  function mirrorGhost(
    scene: Scene,
    lines: number[],
    overrides: Partial<MirrorGhostRequest> = {},
  ): FeatureGhostResult {
    return buildFeatureGhost(
      scene,
      {
        ...MIRROR_BASE,
        ...overrides,
        targets: lines.map(line => ({ filePath: FILE, line })),
      },
      DEFAULT_MESH_CONFIG,
    );
  }

  /** A box built by an `extrude()` addressable at `line`, like the parser's. */
  function locatedBox(line: number, draw = () => { testRect(20, 20); }, height = 10): SceneObject {
    sketch("xy", draw);
    const solid = extrude(height).new() as unknown as SceneObject;
    solid.setSourceLocation({ filePath: FILE, line, column: 0 });
    return solid;
  }

  function solidsOf(result: FeatureGhostResult) {
    if (!result.ok) {
      throw new Error(`ghost refused: ${'reason' in result ? result.reason : ''}`);
    }
    return result.solids;
  }

  it("reflects the target across an origin plane, never drawing the original", () => {
    locatedBox(5);
    const scene = render();

    const result = mirrorGhost(scene, [5]);

    // One reflected body: the box stands z 0…10, its mirror hangs 0…−10.
    expect(solidsOf(result)).toHaveLength(1);
    expect(solidsOf(result)[0].kind).toBe('add');
    const box = bounds(result, 0);
    expect(box.minZ).toBeCloseTo(-10, 3);
    expect(box.maxZ).toBeCloseTo(0, 3);
  });

  /**
   * A named target stands for the body it built wherever later features
   * left it (the build's `liveOperandShapes`), and creating lands the
   * statement after everything — so a target a later move took is read
   * where the move put it.
   */
  it("reflects a target as a later move left it", () => {
    const box = locatedBox(5);
    translate([0, 0, 100], box as never);
    const scene = render();

    const result = mirrorGhost(scene, [5]);

    // The moved box stands z 100…110; its mirror across xy hangs −110…−100.
    expect(solidsOf(result)).toHaveLength(1);
    const b = bounds(result, 0);
    expect(b.minZ).toBeCloseTo(-110, 3);
    expect(b.maxZ).toBeCloseTo(-100, 3);
  });

  /**
   * The edit dialog: the statement being re-authored sits in the scene with
   * everything after it. `exclude` names it, and the targets read as of just
   * before it — a later move never reaches the preview.
   */
  it("edit mode: reads a target as of before the edited statement via `exclude`", () => {
    const box = locatedBox(5);
    const moved = translate([0, 0, 100], box as never) as unknown as SceneObject;
    moved.setSourceLocation({ filePath: FILE, line: 9, column: 0 });
    const scene = render();

    const result = mirrorGhost(scene, [5], { exclude: { filePath: FILE, line: 9 } });

    // The box as it stood before line 9: z 0…10, mirrored to −10…0.
    expect(solidsOf(result)).toHaveLength(1);
    const b = bounds(result, 0);
    expect(b.minZ).toBeCloseTo(-10, 3);
    expect(b.maxZ).toBeCloseTo(0, 3);
  });

  it("stamps every target into the one reflected instance", () => {
    locatedBox(5);
    locatedBox(7, () => { testRect(20, 20, { at: [40, 0] }); });
    const scene = render();

    const result = mirrorGhost(scene, [5, 7], {
      plane: { kind: 'standard', plane: 'yz' },
    });

    // Both bodies ride the single instance — they reflect together, one face
    // mesh each, and every reflected vertex lands at or left of the plane.
    expect(solidsOf(result)).toHaveLength(1);
    const faceMeshes = solidsOf(result)[0].meshes.filter(m => m.label === 'solid-faces');
    expect(faceMeshes).toHaveLength(2);
    const xs = faceMeshes.flatMap(m => m.vertices.filter((_, i) => i % 3 === 0));
    expect(Math.max(...xs)).toBeLessThanOrEqual(1e-6);
    expect(Math.min(...xs)).toBeLessThan(-20 + 1e-3);
  });

  it("mirrors across a plane() statement named by call site", () => {
    const p = plane("xy", { offset: 20 }) as unknown as SceneObject;
    p.setSourceLocation({ filePath: FILE, line: 3, column: 0 });
    locatedBox(5);
    const scene = render();

    const result = mirrorGhost(scene, [5], {
      plane: { kind: 'plane', filePath: FILE, line: 3 },
    });

    // The box stands z 0…10; reflected in z = 20 it hangs from 40 down to 30.
    const box = bounds(result, 0);
    expect(box.minZ).toBeCloseTo(30, 3);
    expect(box.maxZ).toBeCloseTo(40, 3);
  });

  it("mirrors across a face picked in the viewport", () => {
    locatedBox(5);
    const scene = render();

    const result = mirrorGhost(scene, [5], {
      plane: { kind: 'face', ...topFace(scene) },
    });

    // Reflected in its own top face, the box sits on top of itself.
    const box = bounds(result, 0);
    expect(box.minZ).toBeCloseTo(10, 3);
    expect(box.maxZ).toBeCloseTo(20, 3);
  });

  it("wears the cut's red for a removing mirror", () => {
    locatedBox(5);
    const scene = render();

    const result = mirrorGhost(scene, [5], { op: 'remove' });

    expect(solidsOf(result)[0].kind).toBe('remove');
  });

  /**
   * A mirror flips triangle winding, and a body whose winding no longer agrees
   * with its normals renders inside-out. `transformMeshes` swaps the indices
   * back; this is the guard that the ghost actually goes through it.
   */
  it("keeps the reflected body's winding facing outward", () => {
    locatedBox(5, () => { testRect(20, 20, { at: [-10, 20] }); });
    const scene = render();

    const result = mirrorGhost(scene, [5], {
      plane: { kind: 'standard', plane: 'xz' },
    });

    const faces = solidsOf(result)[0].meshes.find(m => m.label === 'solid-faces')!;
    expect(windingFollowsNormals(faces)).toBe(true);
  });

  it("refuses a curved face as a mirror plane", () => {
    sketch("xy", () => {
        circle([0, 0], 40);
      });
    const round = extrude(10).new() as unknown as SceneObject;
    round.setSourceLocation({ filePath: FILE, line: 5, column: 0 });
    const scene = render();

    const curved = (() => {
      for (const obj of scene.getAllSceneObjects()) {
        for (const shape of obj.getAddedShapes()) {
          if (!shape.isSolid()) {
            continue;
          }
          const faces = Explorer.findFacesWrapped(shape);
          try {
            for (let index = 0; index < faces.length; index++) {
              if (!FaceQuery.isPlanarFace(faces[index])) {
                return { shapeId: shape.id, index };
              }
            }
          } finally {
            for (const face of faces) {
              face.dispose();
            }
          }
        }
      }
      throw new Error('no curved face in the scene');
    })();
    const result = mirrorGhost(scene, [5], { plane: { kind: 'face', ...curved } });

    expect(result.ok).toBe(false);
  });

  /**
   * The edit dialog's own blind spot: the default op FUSES, so the statement
   * being edited has already consumed the very body its ghost wants to draw.
   * The target is re-read as if no removal applied.
   */
  it("stamps a target a later statement already consumed", () => {
    const solid = locatedBox(5);
    const scene = render();
    // Simulate the fuse's consumption: the shapes leave the target's live
    // read but stay reachable under an empty removal scope.
    const consumer = locatedBox(7, () => { testRect(5, 5, { at: [100, 100] }); });
    for (const shape of solid.getShapes(undefined, 'solid')) {
      solid.removeShape(shape, consumer as any);
    }

    const result = mirrorGhost(scene, [5]);

    expect(solidsOf(result)).toHaveLength(1);
    const box = bounds(result, 0);
    expect(box.minZ).toBeCloseTo(-10, 3);
  });

  it("refuses a target line the scene does not hold", () => {
    locatedBox(5);
    const scene = render();

    const result = mirrorGhost(scene, [99]);

    expect(result.ok).toBe(false);
  });
});

describe("feature ghost — rotate", () => {
  setupOC();

  const ROTATE_BASE: Omit<RotateGhostRequest, 'targets'> = {
    feature: 'rotate',
    axis: { kind: 'standard', axis: 'z' },
    angle: 90,
  };

  function rotateGhost(
    scene: Scene,
    lines: number[],
    overrides: Partial<RotateGhostRequest> = {},
  ): FeatureGhostResult {
    return buildFeatureGhost(
      scene,
      {
        ...ROTATE_BASE,
        ...overrides,
        targets: lines.map(line => ({ filePath: FILE, line })),
      },
      DEFAULT_MESH_CONFIG,
    );
  }

  /** A box built by an `extrude()` addressable at `line`, like the parser's. */
  function locatedBox(line: number, draw = () => { testRect(20, 20); }, height = 10): SceneObject {
    sketch("xy", draw);
    const solid = extrude(height).new() as unknown as SceneObject;
    solid.setSourceLocation({ filePath: FILE, line, column: 0 });
    return solid;
  }

  function solidsOf(result: FeatureGhostResult) {
    if (!result.ok) {
      throw new Error(`ghost refused: ${'reason' in result ? result.reason : ''}`);
    }
    return result.solids;
  }

  it("turns the target around a world axis, never drawing the original", () => {
    locatedBox(5);
    const scene = render();

    const result = rotateGhost(scene, [5]);

    // One turned body: the box spans x 0…20, y 0…20; a quarter turn around z
    // carries it to x −20…0, y 0…20 — the z span rides unchanged.
    expect(solidsOf(result)).toHaveLength(1);
    expect(solidsOf(result)[0].kind).toBe('add');
    const box = bounds(result, 0);
    expect(box.minX).toBeCloseTo(-20, 3);
    expect(box.maxX).toBeCloseTo(0, 3);
    expect(box.minY).toBeCloseTo(0, 3);
    expect(box.maxY).toBeCloseTo(20, 3);
    expect(box.minZ).toBeCloseTo(0, 3);
    expect(box.maxZ).toBeCloseTo(10, 3);
  });

  /**
   * The edit dialog: the applied rotate has already turned its target's body,
   * and following the body there would turn it a second time. `exclude`
   * names the statement, so the target reads as it stood before it.
   */
  it("edit mode: reads a target as of before the edited rotate via `exclude`", () => {
    const box = locatedBox(5);
    const turned = rotate("z", 90, box as never) as unknown as SceneObject;
    turned.setSourceLocation({ filePath: FILE, line: 9, column: 0 });
    const scene = render();

    const result = rotateGhost(scene, [5], { exclude: { filePath: FILE, line: 9 } });

    // The box as it stood before line 9 (x 0…20, y 0…20), turned once by the
    // ghost's own quarter turn: x −20…0, y 0…20 — not turned twice.
    expect(solidsOf(result)).toHaveLength(1);
    const b = bounds(result, 0);
    expect(b.minX).toBeCloseTo(-20, 3);
    expect(b.maxX).toBeCloseTo(0, 3);
    expect(b.minY).toBeCloseTo(0, 3);
    expect(b.maxY).toBeCloseTo(20, 3);
  });

  it("turns a target as a later move left it", () => {
    const box = locatedBox(5);
    translate([100, 0, 0], box as never);
    const scene = render();

    const result = rotateGhost(scene, [5]);

    // The moved box spans x 100…120, y 0…20; a quarter turn around z carries
    // it to x −20…0, y 100…120.
    const b = bounds(result, 0);
    expect(b.minY).toBeCloseTo(100, 3);
    expect(b.maxY).toBeCloseTo(120, 3);
  });

  it("stamps every target into the one turned instance", () => {
    locatedBox(5);
    locatedBox(7, () => { testRect(20, 20, { at: [40, 0] }); });
    const scene = render();

    const result = rotateGhost(scene, [5, 7], { angle: 180 });

    // Both bodies ride the single instance — they turn together, one face
    // mesh each, and every half-turned vertex lands at or left of the axis.
    expect(solidsOf(result)).toHaveLength(1);
    const faceMeshes = solidsOf(result)[0].meshes.filter(m => m.label === 'solid-faces');
    expect(faceMeshes).toHaveLength(2);
    const xs = faceMeshes.flatMap(m => m.vertices.filter((_, i) => i % 3 === 0));
    expect(Math.max(...xs)).toBeLessThanOrEqual(1e-6);
    expect(Math.min(...xs)).toBeLessThan(-40 + 1e-3);
  });

  it("rotates around an axis() statement named by call site", () => {
    const a = axis('z', { offsetX: 40 }) as unknown as SceneObject;
    a.setSourceLocation({ filePath: FILE, line: 3, column: 0 });
    locatedBox(5);
    const scene = render();

    const result = rotateGhost(scene, [5], {
      axis: { kind: 'axis', filePath: FILE, line: 3 },
      angle: 180,
    });

    // Half a turn around the z line at x = 40: (x, y) → (80 − x, −y).
    const box = bounds(result, 0);
    expect(box.minX).toBeCloseTo(60, 3);
    expect(box.maxX).toBeCloseTo(80, 3);
    expect(box.minY).toBeCloseTo(-20, 3);
    expect(box.maxY).toBeCloseTo(0, 3);
  });

  it("turns a picked edge into the axis", () => {
    locatedBox(5);
    const scene = render();
    const picked = verticalEdge(scene);

    const result = rotateGhost(scene, [5], {
      axis: { kind: 'edge', shapeId: picked.shapeId, index: picked.index },
      angle: 180,
    });

    // Half a turn around one of the box's own vertical edges keeps the body
    // touching that edge line — the turned bounds mirror through (x, y).
    const box = bounds(result, 0);
    expect(box.minX).toBeCloseTo(2 * picked.x - 20, 3);
    expect(box.maxX).toBeCloseTo(2 * picked.x, 3);
    expect(box.minY).toBeCloseTo(2 * picked.y - 20, 3);
    expect(box.maxY).toBeCloseTo(2 * picked.y, 3);
  });

  it("draws nothing while the angle sits at zero or a full turn", () => {
    locatedBox(5);
    const scene = render();

    for (const angle of [0, 360]) {
      const result = rotateGhost(scene, [5], { angle });
      expect(result.ok).toBe(true);
      expect(solidsOf(result)).toHaveLength(0);
    }
  });

  /**
   * The edit dialog's own blind spot: a MOVE consumes its targets' bodies, so
   * the statement being edited has already taken the very body its ghost
   * wants to draw. The target is re-read as if no removal applied.
   */
  it("stamps a target a later statement already consumed", () => {
    const solid = locatedBox(5);
    const scene = render();
    // Simulate the move's consumption: the shapes leave the target's live
    // read but stay reachable under an empty removal scope.
    const consumer = locatedBox(7, () => { testRect(5, 5, { at: [100, 100] }); });
    for (const shape of solid.getShapes(undefined, 'solid')) {
      solid.removeShape(shape, consumer as any);
    }

    const result = rotateGhost(scene, [5]);

    expect(solidsOf(result)).toHaveLength(1);
    const box = bounds(result, 0);
    expect(box.minX).toBeCloseTo(-20, 3);
  });

  it("refuses a target line the scene does not hold", () => {
    locatedBox(5);
    const scene = render();

    const result = rotateGhost(scene, [99]);

    expect(result.ok).toBe(false);
  });

  it("refuses an axis the scene does not hold", () => {
    locatedBox(5);
    const scene = render();

    const result = rotateGhost(scene, [5], {
      axis: { kind: 'axis', filePath: FILE, line: 99 },
    });

    expect(result.ok).toBe(false);
  });

  /** A vertical (z-running) edge of the scene's box, as a viewport pick names it. */
  function verticalEdge(scene: Scene): { shapeId: string; index: number; x: number; y: number } {
    for (const obj of scene.getAllSceneObjects()) {
      for (const shape of obj.getAddedShapes()) {
        if (!shape.isSolid()) {
          continue;
        }
        const edges = Explorer.findEdgesWrapped(shape);
        for (let index = 0; index < edges.length; index++) {
          try {
            const line = EdgeOps.edgeToAxis(edges[index]);
            if (Math.abs(line.direction.z) > 0.99) {
              return { shapeId: shape.id, index, x: line.origin.x, y: line.origin.y };
            }
          } catch {
            // Not a straight edge — keep looking.
          }
        }
      }
    }
    throw new Error('no vertical edge in the scene');
  }
});

describe("feature ghost — translate", () => {
  setupOC();

  function translateGhost(
    scene: Scene,
    lines: number[],
    overrides: Partial<TranslateGhostRequest> = {},
  ): FeatureGhostResult {
    return buildFeatureGhost(
      scene,
      {
        feature: 'translate',
        translation: [30, 0, 5],
        ...overrides,
        targets: lines.map(line => ({ filePath: FILE, line })),
      },
      DEFAULT_MESH_CONFIG,
    );
  }

  /** A box built by an `extrude()` addressable at `line`, like the parser's. */
  function locatedBox(line: number, draw = () => { testRect(20, 20); }, height = 10): SceneObject {
    sketch("xy", draw);
    const solid = extrude(height).new() as unknown as SceneObject;
    solid.setSourceLocation({ filePath: FILE, line, column: 0 });
    return solid;
  }

  function solidsOf(result: FeatureGhostResult) {
    if (!result.ok) {
      throw new Error(`ghost refused: ${'reason' in result ? result.reason : ''}`);
    }
    return result.solids;
  }

  it("moves the target by the translation, never drawing the original", () => {
    locatedBox(5);
    const scene = render();

    const result = translateGhost(scene, [5]);

    // The box spans x 0…20, y 0…20, z 0…10; the ghost is it carried 30 along
    // x and 5 along z.
    expect(solidsOf(result)).toHaveLength(1);
    expect(solidsOf(result)[0].kind).toBe('add');
    const box = bounds(result, 0);
    expect(box.minX).toBeCloseTo(30, 3);
    expect(box.maxX).toBeCloseTo(50, 3);
    expect(box.minY).toBeCloseTo(0, 3);
    expect(box.maxY).toBeCloseTo(20, 3);
    expect(box.minZ).toBeCloseTo(5, 3);
    expect(box.maxZ).toBeCloseTo(15, 3);
  });

  /**
   * The dialog slides the ghost rigidly under its gizmo, so the bodies have
   * to be there from the first drag on — a zero translation stamps them
   * where they stand instead of drawing nothing.
   */
  it("stamps the bodies where they stand at a zero translation", () => {
    locatedBox(5);
    const scene = render();

    const result = translateGhost(scene, [5], { translation: [0, 0, 0] });

    expect(solidsOf(result)).toHaveLength(1);
    const box = bounds(result, 0);
    expect(box.minX).toBeCloseTo(0, 3);
    expect(box.maxX).toBeCloseTo(20, 3);
    expect(box.minZ).toBeCloseTo(0, 3);
    expect(box.maxZ).toBeCloseTo(10, 3);
  });

  /**
   * The edit dialog: the applied translate has already moved its target's
   * body, and following the body there would move it a second time.
   * `exclude` names the statement, so the target reads as it stood before it.
   */
  it("edit mode: reads a target as of before the edited translate via `exclude`", () => {
    const box = locatedBox(5);
    const moved = translate(30, 0, 5, box as never) as unknown as SceneObject;
    moved.setSourceLocation({ filePath: FILE, line: 9, column: 0 });
    const scene = render();

    const result = translateGhost(scene, [5], { exclude: { filePath: FILE, line: 9 } });

    // The box as it stood before line 9 (x 0…20), moved once by the ghost's
    // own translation: x 30…50 — not 60…80.
    expect(solidsOf(result)).toHaveLength(1);
    const b = bounds(result, 0);
    expect(b.minX).toBeCloseTo(30, 3);
    expect(b.maxX).toBeCloseTo(50, 3);
  });

  it("stamps every target into the one moved instance", () => {
    locatedBox(5);
    locatedBox(7, () => { testRect(20, 20, { at: [40, 0] }); });
    const scene = render();

    const result = translateGhost(scene, [5, 7], { translation: [0, 100, 0] });

    expect(solidsOf(result)).toHaveLength(1);
    const faceMeshes = solidsOf(result)[0].meshes.filter(m => m.label === 'solid-faces');
    expect(faceMeshes).toHaveLength(2);
    const ys = faceMeshes.flatMap(m => m.vertices.filter((_, i) => i % 3 === 1));
    expect(Math.min(...ys)).toBeCloseTo(100, 3);
    expect(Math.max(...ys)).toBeCloseTo(120, 3);
  });

  it("refuses a target line the scene does not hold", () => {
    locatedBox(5);
    const scene = render();

    expect(translateGhost(scene, [99]).ok).toBe(false);
  });

  it("refuses a translation that is not a finite distance", () => {
    locatedBox(5);
    const scene = render();

    const result = translateGhost(scene, [5], { translation: [Infinity, 0, 0] });

    expect(result.ok).toBe(false);
    expect(refusal(result)).toMatch(/finite/);
  });
});

describe("feature ghost — split", () => {
  setupOC();

  const SPLIT_BASE: Omit<SplitGhostRequest, 'targets'> = {
    feature: 'split',
    keep: 'both',
    plane: { kind: 'standard', plane: 'yz' },
  };

  function splitGhost(
    scene: Scene,
    lines: number[],
    overrides: Partial<SplitGhostRequest> = {},
  ): FeatureGhostResult {
    return buildFeatureGhost(
      scene,
      {
        ...SPLIT_BASE,
        ...overrides,
        targets: lines.map(line => ({ filePath: FILE, line })),
      },
      DEFAULT_MESH_CONFIG,
    );
  }

  /** A 20 × 20 × 10 box at x 0…20, built by an `extrude()` addressable at `line`. */
  function locatedBox(line: number): SceneObject {
    sketch("xy", () => { testRect(20, 20); });
    const solid = extrude(10).new() as unknown as SceneObject;
    solid.setSourceLocation({ filePath: FILE, line, column: 0 });
    return solid;
  }

  /** A `plane('yz', x)` statement addressable at `line` — the cut moved to x. */
  function locatedCut(line: number, x: number): GhostPlaneRef {
    const datum = plane("yz", x) as unknown as SceneObject;
    datum.setSourceLocation({ filePath: FILE, line, column: 0 });
    return { kind: 'plane', filePath: FILE, line };
  }

  function solidsOf(result: FeatureGhostResult) {
    if (!result.ok) {
      throw new Error(`ghost refused: ${'reason' in result ? result.reason : ''}`);
    }
    return result.solids;
  }

  it("draws the cut plane through the target and nothing else when both sides stay", () => {
    locatedBox(5);
    const cut = locatedCut(7, 5);
    const scene = render();

    const result = splitGhost(scene, [5], { plane: cut });

    const solids = solidsOf(result);
    expect(solids).toHaveLength(1);
    expect(solids[0].kind).toBeUndefined();
    expect(solids[0].plane).toBeDefined();
    expect(solids[0].plane!.normal.x).toBeCloseTo(1, 6);
    expect(solids[0].plane!.center.x).toBeCloseTo(5, 6);
    // The quad — an unlabeled face triangulation, as the plane ghost's — reaches past the box on every side.
    const vertices = solids[0].meshes[0].vertices;
    const xs = vertices.filter((_, i) => i % 3 === 0);
    const ys = vertices.filter((_, i) => i % 3 === 1);
    expect(Math.min(...xs)).toBeCloseTo(5, 3);
    expect(Math.max(...xs)).toBeCloseTo(5, 3);
    expect(Math.min(...ys)).toBeLessThan(0);
    expect(Math.max(...ys)).toBeGreaterThan(20);
  });

  it("paints the dropped side red when one side is kept", () => {
    locatedBox(5);
    const cut = locatedCut(7, 5);
    const scene = render();

    const result = splitGhost(scene, [5], { plane: cut, keep: 'front' });

    const solids = solidsOf(result);
    expect(solids).toHaveLength(2);
    expect(solids[1].kind).toBe('remove');
    // The back piece — x 0…5 — is what goes.
    const dropped = bounds(result, 1);
    expect(dropped.minX).toBeCloseTo(0, 3);
    expect(dropped.maxX).toBeCloseTo(5, 3);
  });

  it("reads every solid of the scene when the statement names none", () => {
    locatedBox(5);
    sketch("xy", () => { testRect(20, 20, { at: [0, 40] }); });
    extrude(10).new();
    const cut = locatedCut(9, 10);
    const scene = render();

    const result = splitGhost(scene, [], { plane: cut, keep: 'back' });

    // Both boxes straddle x = 10: one dropped piece each.
    const solids = solidsOf(result);
    expect(solids).toHaveLength(3);
    expect(solids.filter(solid => solid.kind === 'remove')).toHaveLength(2);
  });

  it("seeds the plane from a sketched line", () => {
    locatedBox(5);
    let seed: SceneObject | undefined;
    const s = locatedSketch(9, () => {
      const l = line([6, -40], [6, 40]).guide();
      vertical(l);
      fix(l.start(), [6, -40]);
      distance(l.start(), l.end(), 80);
      seed = l as unknown as SceneObject;
    });
    void s;
    seed!.setSourceLocation({ filePath: FILE, line: 10, column: 12 });
    const scene = render();

    const result = splitGhost(scene, [5], { plane: { kind: 'sketchEdge', filePath: FILE, line: 10 }, keep: 'back' });

    const solids = solidsOf(result);
    expect(solids).toHaveLength(2);
    expect(solids[0].plane!.normal.x).toBeCloseTo(1, 6);
    expect(solids[0].plane!.center.x).toBeCloseTo(6, 6);
    // Front (+x) is dropped: the red piece spans x 6…20.
    const dropped = bounds(result, 1);
    expect(dropped.minX).toBeCloseTo(6, 3);
    expect(dropped.maxX).toBeCloseTo(20, 3);
  });

  it("draws a curved seed's sheet and the piece it drops", () => {
    locatedBox(5);
    let seed: SceneObject | undefined;
    // An arc through the box bulging from the left: it reaches x = 16.6 at
    // y = 10 (the box's middle) and crosses the box's long faces at 15.7.
    locatedSketch(9, () => {
      const a = arc([0, -30], [0, 50], [-40, 10]).guide();
      fix(a.start(), [0, -30]);
      fix(a.end(), [0, 50]);
      fix(a.center(), [-40, 10]);
      seed = a as unknown as SceneObject;
    });
    seed!.setSourceLocation({ filePath: FILE, line: 10, column: 12 });
    const scene = render();

    const result = splitGhost(scene, [5], { plane: { kind: 'sketchEdge', filePath: FILE, line: 10 }, keep: 'back' });

    const solids = solidsOf(result);
    expect(solids).toHaveLength(2);
    // The tool is the sheet itself — curved, so its vertices spread in x —
    // with its arrow on the arc nearest the box's centre, pointing right.
    const xs = solids[0].meshes[0].vertices.filter((_, i) => i % 3 === 0);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(1);
    expect(solids[0].plane!.normal.x).toBeCloseTo(1, 2);
    expect(solids[0].plane!.center.x).toBeCloseTo(16.6, 0);
    // Front (+x, to the arc's right) is dropped: the red piece is the sliver past the arc.
    expect(solids[1].kind).toBe('remove');
    const dropped = bounds(result, 1);
    expect(dropped.minX).toBeCloseTo(15.7, 0);
    expect(dropped.maxX).toBeCloseTo(20, 1);
  });

  it("refuses targets and planes the scene does not hold", () => {
    locatedBox(5);
    const scene = render();

    expect(splitGhost(scene, [99]).ok).toBe(false);
    expect(splitGhost(scene, [5], { plane: { kind: 'plane', filePath: FILE, line: 99 } }).ok).toBe(false);
    expect(splitGhost(scene, [5], { plane: { kind: 'sketchEdge', filePath: FILE, line: 99 } }).ok).toBe(false);
  });
});

/**
 * The face-sourced extrude — `extrude(d, <face>)`: the profile is a face
 * picked on a solid, swept as it stands off its own plane. A 100×50×20 plate
 * carries a 40×20×10 boss, whose top face (z = 30) is the pick.
 */
describe("feature ghost — a face as the profile", () => {
  setupOC();

  function plateWithBoss(): Extrude {
    sketch("xy", () => { testRect(100, 50); });
    extrude(20);
    sketch(plane("xy", { offset: 20 }), () => { testRect(40, 20, { at: [10, 10] }); });
    return extrude(10) as Extrude;
  }

  /** The live solid's face the predicate accepts, as a viewport pick names it. */
  function liveFace(scene: Scene, accept: (face: Face) => boolean): { shapeId: string; index: number } {
    for (const obj of scene.getAllSceneObjects()) {
      for (const shape of obj.getShapes()) {
        if (!shape.isSolid()) {
          continue;
        }
        const faces = Explorer.findFacesWrapped(shape);
        try {
          const index = faces.findIndex(accept);
          if (index >= 0) {
            return { shapeId: shape.id, index };
          }
        } finally {
          for (const f of faces) {
            f.dispose();
          }
        }
      }
    }
    throw new Error('no such face in the scene');
  }

  /** The boss's top face: the flat one at z = 30. */
  function bossTop(scene: Scene): { shapeId: string; index: number } {
    return liveFace(scene, f => {
      const box = ShapeOps.getBoundingBox(f);
      return Math.abs(box.minZ - 30) < 1e-6 && Math.abs(box.maxZ - 30) < 1e-6;
    });
  }

  function faceGhost(scene: Scene, overrides: Partial<ExtrudeGhostRequest> = {}) {
    return buildFeatureGhost(
      scene,
      { ...BASE, ...overrides, profile: { kind: 'face', ...bossTop(scene) } },
      DEFAULT_MESH_CONFIG,
    );
  }

  it("sweeps the picked face off its own plane, exactly where the apply builds it", () => {
    const boss = plateWithBoss();
    const scene = render();

    const result = faceGhost(scene, { distance: 15 });

    expect(refusal(result)).toBe('');
    const box = bounds(result);
    expect(box.minX).toBeCloseTo(10, 3);
    expect(box.maxX).toBeCloseTo(50, 3);
    expect(box.minY).toBeCloseTo(10, 3);
    expect(box.maxY).toBeCloseTo(30, 3);
    expect(box.minZ).toBeCloseTo(30, 3);
    expect(box.maxZ).toBeCloseTo(45, 3);

    // The statement the dialog writes for the same pick lands on the same span.
    const applied = extrude(15, boss.endFaces()).new() as Extrude;
    render();
    expect(applied.getError()).toBeNull();
    const built = ShapeOps.getBoundingBox(applied.getShapes()[0]);
    expect(built.minZ).toBeCloseTo(30, 3);
    expect(built.maxZ).toBeCloseTo(45, 3);
  });

  it("shows a cut's tool sinking into the solid the face lies on", () => {
    plateWithBoss();
    const scene = render();

    const result = faceGhost(scene, { op: 'remove', distance: 4 });

    expect(refusal(result)).toBe('');
    const box = bounds(result);
    expect(box.minZ).toBeCloseTo(26, 3);
    expect(box.maxZ).toBeCloseTo(30, 3);
  });

  it("spans both sides for the symmetric and two-distance forms", () => {
    plateWithBoss();
    const scene = render();

    const symmetric = bounds(faceGhost(scene, { distance: 8, symmetric: true }));
    expect(symmetric.minZ).toBeCloseTo(26, 3);
    expect(symmetric.maxZ).toBeCloseTo(34, 3);
    const two = bounds(faceGhost(scene, { distance: 6, distance2: 2 }));
    expect(two.minZ).toBeCloseTo(28, 3);
    expect(two.maxZ).toBeCloseTo(36, 3);
  });

  it("ends on a first-face target ahead of the face", () => {
    plateWithBoss();
    sketch(plane("xy", { offset: 50 }), () => { testRect(100, 50); });
    extrude(5).new();
    const scene = render();
    const result = buildFeatureGhost(
      scene,
      { ...BASE, distance: null, toFace: { kind: 'first-face' }, profile: { kind: 'face', ...bossTop(scene) } },
      DEFAULT_MESH_CONFIG,
    );

    expect(refusal(result)).toBe('');
    const box = bounds(result);
    expect(box.minZ).toBeCloseTo(30, 3);
    expect(box.maxZ).toBeCloseTo(50, 3);
  });

  it("draws nothing for a through-all cut — a face has no such form", () => {
    plateWithBoss();
    const scene = render();

    const result = faceGhost(scene, { op: 'remove', distance: null });

    expect(result.ok && result.solids).toEqual([]);
  });

  it("tells the dialog a curved face cannot be extruded", () => {
    sketch("xy", () => { circle([0, 0], 20); });
    extrude(30);
    const scene = render();
    const curved = liveFace(scene, f => {
      const box = ShapeOps.getBoundingBox(f);
      return box.maxZ - box.minZ > 1;
    });

    const result = buildFeatureGhost(
      scene, { ...BASE, profile: { kind: 'face', ...curved } }, DEFAULT_MESH_CONFIG,
    );

    expect(result.ok).toBe(false);
    expect(refusal(result)).toBe('Only a planar face can be extruded.');
    expect('surface' in result && result.surface).toBe(true);
  });

  it("refuses a face the scene no longer holds, quietly", () => {
    plateWithBoss();
    const scene = render();

    const result = buildFeatureGhost(
      scene, { ...BASE, profile: { kind: 'face', shapeId: 'gone', index: 0 } }, DEFAULT_MESH_CONFIG,
    );

    expect(result.ok).toBe(false);
    expect(refusal(result)).toBe('That face is not in the rendered scene.');
    expect('surface' in result && result.surface).toBeFalsy();
  });
});
