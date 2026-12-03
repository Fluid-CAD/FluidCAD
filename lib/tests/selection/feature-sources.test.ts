import { describe, it, expect } from "vitest";
import { setupOC, render } from "../setup.js";
import sketch from "../../core/sketch.js";
import plane from "../../core/plane.js";
import extrude from "../../core/extrude.js";
import cut from "../../core/cut.js";
import shell from "../../core/shell.js";
import fillet from "../../core/fillet.js";
import sweep from "../../core/sweep.js";
import loft from "../../core/loft.js";
import revolve from "../../core/revolve.js";
import axis from "../../core/axis.js";
import helix from "../../core/helix.js";
import chamfer from "../../core/chamfer.js";
import repeat from "../../core/repeat.js";
import copy from "../../core/copy.js";
import rotate from "../../core/rotate.js";
import translate from "../../core/translate.js";
import rib from "../../core/rib.js";
import hole from "../../core/hole.js";
import part from "../../core/part.js";
import connector from "../../core/connector.js";
import select from "../../core/select.js";
import fill from "../../core/fill.js";
import curve from "../../core/curve.js";
import { edge, face } from "../../filters/index.js";
import { circle, offset, project, intersect, line } from "../../core/2d/index.js";
import { Extrude } from "../../features/extrude.js";
import { Scene } from "../../rendering/scene.js";
import { Shape } from "../../common/shape.js";
import { resolveFeatureSources } from "../../selection/feature-sources.js";
import type { SelectionBoundary } from "../../selection/types.js";
import { allEdgeRefs, edgeRefsWhere, faceRefsWhere, setLocation } from "./pick-helpers.js";
import { horizontal, vertical } from "../../core/constraints/index.js";
import { testRect } from "../helpers/profiles.js";
import { useLoadedBodies, loadShapes } from "../helpers/loaded-bodies.js";
import { chord } from "../helpers/result-fixtures.js";
import { TestSheets } from "../helpers/sheets.js";
import { EdgeOps } from "../../oc/edge-ops.js";
import { Point } from "../../math/point.js";
import type { SceneObject } from "../../common/scene-object.js";

/** The solid added by the scene's only object of `type`. */
function solidOf(scene: Scene, type: string): Shape {
  const objects = scene.getAllSceneObjects().filter(o => o.getType() === type);
  expect(objects).toHaveLength(1);
  const solids = objects[0].getAddedShapes().filter(s => s.getType() === "solid");
  expect(solids.length).toBeGreaterThan(0);
  return solids[0];
}

/** Boundary addressing the scene's only object of `type` (its set line). */
function boundaryFor(scene: Scene, type: string, line: number): SelectionBoundary {
  const index = scene.getAllSceneObjects().findIndex(o => o.getType() === type);
  expect(index).toBeGreaterThanOrEqual(0);
  return { index, type, line, column: 0 };
}

/**
 * Boundary addressing the plane statement at `line`. Planes need their own
 * lookup: every `sketch('xy', …)` puts an unlocated plane object in the scene
 * too, and all three plane forms report the same type, so the line is what
 * tells the statement apart.
 */
function planeBoundary(scene: Scene, line: number): SelectionBoundary {
  const index = scene.getAllSceneObjects()
    .findIndex(o => o.getType() === "plane" && o.getSourceLocation()?.line === line);
  expect(index).toBeGreaterThanOrEqual(0);
  return { index, type: "plane", line, column: 0 };
}

/**
 * Two cylinders crossing (lines 1 to 9) and their intersection (line 10):
 * one object holding two curves, "Curve 1" a closed loop and "Curve 2"
 * open, ending on the bottom of the upright cylinder.
 */
function crossingCylinders() {
  const s = sketch("xy", () => {
    circle([80.95, -132.53], 65.57);
  });
  setLocation(s, 1);
  const upright = extrude(150, s) as Extrude;
  setLocation(upright, 4);
  const p = plane("yz", { offset: 10, rotateX: 45 });
  setLocation(p as never, 5);
  const s2 = sketch(p, () => {
    circle([-132.55, 100.25], 53.89);
  });
  setLocation(s2, 6);
  const tilted = (extrude(150, s2) as Extrude).symmetric().new();
  setLocation(tilted, 9);
  const ic = intersect(upright.sideFaces(), tilted.sideFaces());
  setLocation(ic, 10);
  return { upright, ic };
}

describe("feature sources (edit-dialog seeding)", () => {
  setupOC();
  useLoadedBodies();

  it('returns built loft connection points in world coordinates', () => {
    const a = sketch(plane('yz', { offset: 10 }), () => { testRect(20, 20); });
    const b = sketch(plane('yz', { offset: 50 }), () => { testRect(20, 20); });
    setLocation(a, 1);
    setLocation(b, 7);
    const l = loft(a, b).connect([10, 0, 0], [50, 0, 0]).connect([10, 20, 0], [50, 20, 0]);
    setLocation(l, 13);
    const scene = render();
    const result = resolveFeatureSources(scene, boundaryFor(scene, 'loft', 13));
    expect(result).toMatchObject({ ok: true, feature: 'loft', connections: [
      [[10, 0, 0], [50, 0, 0]], [[10, 20, 0], [50, 20, 0]],
    ] });
  });

  it("resolves shell faces onto the pre-shell solid", () => {
    sketch("xy", () => {
        testRect(100, 100);
      });
    const e = extrude(50) as Extrude;
    setLocation(e, 4);
    const sh = shell(-2, e.endFaces());
    setLocation(sh, 6);

    const scene = render();
    const box = solidOf(scene, "extrude");
    const result = resolveFeatureSources(scene, boundaryFor(scene, "shell", 6));

    expect(result.ok).toBe(true);
    if (result.ok && result.feature === "shell") {
      const topFace = faceRefsWhere(box, m => Math.abs(m.z - 50) < 1e-6);
      expect(result.selection).toEqual({ kind: "entities", entities: topFace });
    }
  });

  it("resolves an offset surface's faces onto the pre-offset solid", () => {
    sketch("xy", () => {
        testRect(100, 100);
      });
    const e = extrude(50) as Extrude;
    setLocation(e, 4);
    const off = offset(-5, e.endFaces());
    setLocation(off as any, 6);

    const scene = render();
    const box = solidOf(scene, "extrude");
    const result = resolveFeatureSources(scene, boundaryFor(scene, "offset-surface", 6));

    expect(result.ok).toBe(true);
    expect(result.ok && result.feature).toBe("offset-surface");
    if (result.ok && result.feature === "offset-surface") {
      const topFace = faceRefsWhere(box, m => Math.abs(m.z - 50) < 1e-6);
      expect(result.faces).toEqual([{ kind: "entities", entities: topFace }]);
    }
  });

  it("keeps fillet face inputs as faces (no pre-explosion)", () => {
    sketch("xy", () => {
        testRect(80, 60);
      });
    const e = extrude(30) as Extrude;
    setLocation(e, 4);
    const f = fillet(3, e.endFaces());
    setLocation(f, 6);

    const scene = render();
    const box = solidOf(scene, "extrude");
    const result = resolveFeatureSources(scene, boundaryFor(scene, "fillet", 6));

    expect(result.ok).toBe(true);
    if (result.ok && result.feature === "fillet") {
      expect(result.selection.kind).toBe("entities");
      if (result.selection.kind === "entities") {
        expect(result.selection.entities).toHaveLength(1);
        expect(result.selection.entities[0].sub.type).toBe("face");
        expect(result.selection.entities[0].shapeId).toBe(box.id);
      }
    }
  });

  it("resolves an extrude profile to its sketch call site, implicit included", () => {
    const s = sketch("xy", () => {
        testRect(40, 40);
      });
    setLocation(s, 2);
    const e = extrude(25);
    setLocation(e, 4);

    const scene = render();
    const result = resolveFeatureSources(scene, boundaryFor(scene, "extrude", 4));

    expect(result.ok).toBe(true);
    if (result.ok && result.feature === "extrude") {
      expect(result.profile).toEqual({ kind: "sketch", filePath: "/ws/model.fluid.js", line: 2, column: 0 });
    }
  });

  it("resolves a to-face cut's profile, with an opaque target for a face literal", () => {
    sketch("xy", () => {
        testRect(100, 100);
      });
    const e = extrude(50) as Extrude;
    setLocation(e, 4);
    const s2 = sketch(e.endFaces(), () => {
        circle([50, 50], 40);
      });
    setLocation(s2, 6);
    const c = cut("first-face");
    setLocation(c, 9);

    const scene = render();
    const result = resolveFeatureSources(scene, boundaryFor(scene, "cut", 9));

    expect(result.ok).toBe(true);
    if (result.ok && result.feature === "cut") {
      expect(result.profile).toEqual({ kind: "sketch", filePath: "/ws/model.fluid.js", line: 6, column: 0 });
      // 'first-face' resolves at build time — there is no picked face to seed.
      expect(result.toFace).toEqual({ kind: "opaque" });
    }
  });

  it("resolves a to-face extrude's picked target as entities", () => {
    sketch("xy", () => {
        testRect(100, 50, { at: [200, 0] });
      });
    const e = extrude(50) as Extrude;
    setLocation(e, 4);
    const s2 = sketch("xy", () => {
        circle([0, 0], 30);
      });
    setLocation(s2, 6);
    const t = extrude(e.endFaces(), s2);
    setLocation(t, 9);

    const scene = render();
    const objects = scene.getAllSceneObjects();
    // Both extrudes share the type 'extrude' — address the statements by line.
    const box = objects.find(o => o.getSourceLocation()?.line === 4)!
      .getAddedShapes().filter(s => s.getType() === "solid")[0];
    const index = objects.findIndex(o => o.getSourceLocation()?.line === 9);
    expect(index).toBeGreaterThanOrEqual(0);
    const result = resolveFeatureSources(scene, { index, type: "extrude", line: 9, column: 0 });

    expect(result.ok).toBe(true);
    if (result.ok && result.feature === "extrude") {
      expect(result.profile).toEqual({ kind: "sketch", filePath: "/ws/model.fluid.js", line: 6, column: 0 });
      const topFace = faceRefsWhere(box, m => Math.abs(m.z - 50) < 1e-6);
      expect(result.toFace).toEqual({ kind: "entities", entities: topFace });
    }
  });

  it("resolves a rib's spine sketch and scope statements by call site", () => {
    sketch("top", () => {
        testRect(100, 50, { at: [-50, -25] });
      });
    const box = extrude(30);
    const sh = shell(-4, box.endFaces());
    setLocation(sh, 4);
    const sp = sketch("front", () => {
        const sg1 = line([-20, 15], [20, 15]);
        horizontal(sg1);
      });
    setLocation(sp, 6);
    const r = rib(5, sp).extend().scope(sh);
    setLocation(r, 9);

    const scene = render();
    const result = resolveFeatureSources(scene, boundaryFor(scene, "rib", 9));

    expect(result.ok).toBe(true);
    if (result.ok && result.feature === "rib") {
      expect(result.spine).toEqual({ kind: "sketch", filePath: "/ws/model.fluid.js", line: 6, column: 0 });
      expect(result.scope).toEqual([{ kind: "sketch", filePath: "/ws/model.fluid.js", line: 4, column: 0 }]);
    }
  });

  it("resolves a hole's connector placements and scope by call site, other placements opaque", () => {
    const made = {} as { hole: unknown };
    part("plate", () => {
      sketch("xy", () => {
        testRect(60, 40, { at: [-30, -20] });
      });
      const plate = extrude(10);
      setLocation(plate as never, 3);
      const top = connector("top", select(face().planar().onPlane("xy", 10)));
      setLocation(top as never, 4);
      const s = sketch(plate.endFaces(), () => ({ c: circle([15, 5], 3) }));
      setLocation(s as never, 5);
      made.hole = hole(4, top as never, (s.geometries.c as any).center(), plate.endFaces().center()).scope(plate);
      setLocation(made.hole as never, 9);
    });

    const scene = render();
    const result = resolveFeatureSources(scene, boundaryFor(scene, "hole", 9));
    expect(result).toMatchObject({
      ok: true,
      feature: "hole",
      placements: [
        { kind: "sketch", filePath: "/ws/model.fluid.js", line: 4, column: 0 },
        { kind: "opaque" },
        { kind: "opaque" },
      ],
      scope: [{ kind: "sketch", filePath: "/ws/model.fluid.js", line: 3, column: 0 }],
    });
  });

  it("reports an empty scope for a whole-scene rib", () => {
    sketch("top", () => {
        testRect(100, 50, { at: [-50, -25] });
      });
    const box = extrude(30);
    shell(-4, box.endFaces());
    const sp = sketch("front", () => {
        const sg2 = line([-20, 15], [20, 15]);
        horizontal(sg2);
      });
    setLocation(sp, 6);
    const r = rib(5);
    setLocation(r, 9);

    const scene = render();
    const result = resolveFeatureSources(scene, boundaryFor(scene, "rib", 9));

    expect(result.ok).toBe(true);
    if (result.ok && result.feature === "rib") {
      expect(result.spine).toEqual({ kind: "sketch", filePath: "/ws/model.fluid.js", line: 6, column: 0 });
      expect(result.scope).toEqual([]);
    }
  });

  it("resolves loft profiles in order: picked face entities and sketch refs", () => {
    sketch("xy", () => {
        testRect(60, 40);
      });
    const e = extrude(20) as Extrude;
    setLocation(e, 4);
    const s2 = sketch(plane("xy", { offset: 50 }), () => {
      testRect(30, 20);
    });
    setLocation(s2, 6);
    const l = loft(e.endFaces(), s2);
    setLocation(l, 9);

    const scene = render();
    const box = solidOf(scene, "extrude");
    const result = resolveFeatureSources(scene, boundaryFor(scene, "loft", 9));

    expect(result.ok).toBe(true);
    if (result.ok && result.feature === "loft") {
      const topFace = faceRefsWhere(box, m => Math.abs(m.z - 20) < 1e-6);
      expect(result.profiles).toEqual([
        { kind: "entities", entities: topFace },
        { kind: "sketch", filePath: "/ws/model.fluid.js", line: 6, column: 0 },
      ]);
      expect(result.guides).toEqual([]);
    }
  });

  it("resolves loft guides and marks same-line (inline) sketches opaque", () => {
    const s1 = sketch("xy", () => {
        circle([0, 0], 80);
      });
    setLocation(s1, 2);
    const s2 = sketch(plane("xy", { offset: 60 }), () => {
      circle([0, 0], 80);
    });
    setLocation(s2, 5);
    const guide = sketch("xz", () => {
        const sg3 = line([40, 0], [40, 60]);
        vertical(sg3);
      });
    // Same line as the loft — reads as an inline argument, not a statement.
    setLocation(guide, 9);
    const l = loft(s1, s2).guides(guide);
    setLocation(l, 9);

    const scene = render();
    const result = resolveFeatureSources(scene, boundaryFor(scene, "loft", 9));

    expect(result.ok).toBe(true);
    if (result.ok && result.feature === "loft") {
      expect(result.profiles).toEqual([
        { kind: "sketch", filePath: "/ws/model.fluid.js", line: 2, column: 0 },
        { kind: "sketch", filePath: "/ws/model.fluid.js", line: 5, column: 0 },
      ]);
      expect(result.guides).toEqual([{ kind: "opaque" }]);
    }
  });

  it("marks a shared-call-site sketch profile opaque", () => {
    const s1 = sketch("xy", () => {
        circle([0, 0], 40);
      });
    setLocation(s1, 3);
    const s2 = sketch(plane("xy", { offset: 30 }), () => {
      circle([0, 0], 40);
    });
    // Same call site as s1 — a loop body; binding one variable would lie.
    setLocation(s2, 3);
    const l = loft(s1, s2);
    setLocation(l, 6);

    const scene = render();
    const result = resolveFeatureSources(scene, boundaryFor(scene, "loft", 6));

    expect(result.ok).toBe(true);
    if (result.ok && result.feature === "loft") {
      expect(result.profiles).toEqual([{ kind: "opaque" }, { kind: "opaque" }]);
    }
  });

  it("resolves a picked-edge sweep path onto the pre-sweep solid", () => {
    sketch("xy", () => {
        testRect(20, 20);
      });
    const e = extrude(40) as Extrude;
    setLocation(e, 4);
    const s = sketch("xy", () => {
        circle([0, 0], 6);
      });
    setLocation(s, 6);
    const sw = sweep(e.sideEdges(0), s).new();
    setLocation(sw, 8);

    const scene = render();
    const box = solidOf(scene, "extrude");
    const result = resolveFeatureSources(scene, boundaryFor(scene, "sweep", 8));

    expect(result.ok).toBe(true);
    if (result.ok && result.feature === "sweep") {
      expect(result.profile).toEqual({ kind: "sketch", filePath: "/ws/model.fluid.js", line: 6, column: 0 });
      expect(result.path.kind).toBe("entities");
      if (result.path.kind === "entities") {
        expect(result.path.entities).toHaveLength(1);
        expect(result.path.entities[0].shapeId).toBe(box.id);
        expect(result.path.entities[0].sub.type).toBe("edge");
        const verticalEdges = edgeRefsWhere(box, m => Math.abs(m.z - 20) < 1e-6);
        expect(verticalEdges.map(r => r.sub.index)).toContain(result.path.entities[0].sub.index);
      }
    }
  });

  it("resolves an intersection's sources onto the pre-statement solid", () => {
    sketch("xy", () => {
        testRect(100, 50);
      });
    const e = extrude(30) as Extrude;
    setLocation(e, 4);
    sketch("xz", () => {
      testRect(20, 10);
      const i = intersect(e.sideFaces());
      setLocation(i as any, 8);
    });

    const scene = render();
    const box = solidOf(scene, "extrude");
    const result = resolveFeatureSources(scene, boundaryFor(scene, "intersect", 8));

    expect(result.ok).toBe(true);
    if (result.ok && result.feature === "intersect") {
      expect(result.selection.kind).toBe("entities");
      if (result.selection.kind === "entities") {
        // A side face's edges straddle both end planes, so it is every face
        // that is not an end face (whose edges all sit on one end plane).
        const endIndices = faceRefsWhere(box, m => Math.abs(m.z) < 1e-6 || Math.abs(m.z - 30) < 1e-6)
          .map(r => r.sub.index);
        const sideFaces = faceRefsWhere(box, () => true).filter(r => !endIndices.includes(r.sub.index));
        expect(result.selection.entities.length).toBeGreaterThan(0);
        for (const ref of result.selection.entities) {
          expect(ref.shapeId).toBe(box.id);
          expect(ref.sub.type).toBe("face");
          expect(sideFaces.map(r => r.sub.index)).toContain(ref.sub.index);
        }
      }
    }
  });

  it("resolves a projection's sketch sources by call site next to its entity picks", () => {
    const s1 = sketch("xy", () => {
        testRect(100, 50);
      });
    setLocation(s1, 3);
    const e = extrude(30) as Extrude;
    setLocation(e, 4);
    sketch("xz", () => {
      const p = project(s1, e.endFaces());
      setLocation(p as any, 8);
    });

    const scene = render();
    const box = solidOf(scene, "extrude");
    const result = resolveFeatureSources(scene, boundaryFor(scene, "projection", 8));

    expect(result.ok).toBe(true);
    if (result.ok && result.feature === "projection") {
      expect(result.sketches).toEqual([{ kind: "sketch", filePath: "/ws/model.fluid.js", line: 3, column: 0 }]);
      expect(result.selection.kind).toBe("entities");
      if (result.selection.kind === "entities") {
        expect(result.selection.entities.length).toBeGreaterThan(0);
        expect(result.selection.entities.every(ref => ref.shapeId === box.id)).toBe(true);
      }
    }
  });

  it("resolves a sketch-only projection with an empty entity selection", () => {
    const s1 = sketch("xy", () => {
        testRect(100, 50);
      });
    setLocation(s1, 3);
    sketch("xz", () => {
      const p = project(s1);
      setLocation(p as any, 8);
    });

    const scene = render();
    const result = resolveFeatureSources(scene, boundaryFor(scene, "projection", 8));

    expect(result.ok).toBe(true);
    if (result.ok && result.feature === "projection") {
      expect(result.sketches).toEqual([{ kind: "sketch", filePath: "/ws/model.fluid.js", line: 3, column: 0 }]);
      expect(result.selection).toEqual({ kind: "entities", entities: [] });
    }
  });

  it("resolves a projection's sources onto the pre-statement solid", () => {
    sketch("xy", () => {
        testRect(100, 50);
      });
    const e = extrude(30) as Extrude;
    setLocation(e, 4);
    sketch("xz", () => {
      testRect(20, 10);
      const p = project(e.endFaces());
      setLocation(p as any, 8);
    });

    const scene = render();
    const box = solidOf(scene, "extrude");
    const result = resolveFeatureSources(scene, boundaryFor(scene, "projection", 8));

    expect(result.ok).toBe(true);
    if (result.ok && result.feature === "projection") {
      expect(result.selection.kind).toBe("entities");
      if (result.selection.kind === "entities") {
        const endFaces = faceRefsWhere(box, m => Math.abs(m.z) < 1e-6 || Math.abs(m.z - 30) < 1e-6);
        expect(result.selection.entities.length).toBeGreaterThan(0);
        for (const ref of result.selection.entities) {
          expect(ref.shapeId).toBe(box.id);
          expect(ref.sub.type).toBe("face");
          expect(endFaces.map(r => r.sub.index)).toContain(ref.sub.index);
        }
      }
    }
  });

  it("resolves a helix sweep path and a helix loft guide to their call sites", () => {
    const spring = helix("z").radius(30).pitch(10).turns(3);
    setLocation(spring, 2);
    const s = sketch("xy", () => {
        circle([0, 0], 2);
      });
    setLocation(s, 4);
    const sw = sweep(spring, s).new();
    setLocation(sw, 7);

    const scene = render();
    const result = resolveFeatureSources(scene, boundaryFor(scene, "sweep", 7));

    expect(result.ok).toBe(true);
    if (result.ok && result.feature === "sweep") {
      expect(result.profile).toEqual({ kind: "sketch", filePath: "/ws/model.fluid.js", line: 4, column: 0 });
      expect(result.path).toEqual({ kind: "sketch", filePath: "/ws/model.fluid.js", line: 2, column: 0 });
    }
  });

  it("resolves a loaded curve swept as a path to its call site, in the slot shape of a helix", () => {
    const spine = loadShapes([EdgeOps.makeLineEdge(new Point(0, 0, 0), new Point(0, 0, 30))]);
    setLocation(spine, 2);
    const s = sketch("xy", () => {
        circle([0, 0], 2);
      });
    setLocation(s, 4);
    const sw = sweep(spine, s).new();
    setLocation(sw, 7);

    const scene = render();
    expect((sw as unknown as SceneObject).getError()).toBeNull();
    const result = resolveFeatureSources(scene, boundaryFor(scene, "sweep", 7));

    expect(result.ok).toBe(true);
    if (result.ok && result.feature === "sweep") {
      expect(result.profile).toEqual({ kind: "sketch", filePath: "/ws/model.fluid.js", line: 4, column: 0 });
      expect(result.path).toEqual({ kind: "sketch", filePath: "/ws/model.fluid.js", line: 2, column: 0 });
    }
  });

  it("resolves a curve tool's result to its call site as a sweep path, a loft guide and an edge plane's base", () => {
    const spine = chord([0, 0, 0], [0, 0, 30]);
    setLocation(spine, 2);
    const s = sketch("xy", () => {
        circle([0, 0], 2);
      });
    setLocation(s, 4);
    const sw = sweep(spine, s).new();
    setLocation(sw, 7);

    const rail = chord([10, 0, 0], [10, 0, 40]);
    setLocation(rail, 9);
    const a = sketch(plane("xy"), () => { testRect(20, 20); });
    const b = sketch(plane("xy", { offset: 40 }), () => { testRect(20, 20); });
    setLocation(a, 11);
    setLocation(b, 13);
    const l = loft(a, b).guides(rail).new();
    setLocation(l, 15);

    const base = chord([50, 0, 0], [50, 0, 30]);
    setLocation(base, 17);
    const p = plane(base, 0.5);
    setLocation(p, 19);

    const scene = render();
    const swept = resolveFeatureSources(scene, boundaryFor(scene, "sweep", 7));
    expect(swept).toMatchObject({
      ok: true, feature: "sweep",
      path: { kind: "sketch", filePath: "/ws/model.fluid.js", line: 2, column: 0 },
    });
    const lofted = resolveFeatureSources(scene, boundaryFor(scene, "loft", 15));
    expect(lofted).toMatchObject({
      ok: true, feature: "loft",
      guides: [{ kind: "sketch", filePath: "/ws/model.fluid.js", line: 9, column: 0 }],
    });
    const stood = resolveFeatureSources(scene, planeBoundary(scene, 19));
    expect(stood).toMatchObject({
      ok: true, feature: "plane",
      bases: [{ kind: "sketch", filePath: "/ws/model.fluid.js", line: 17, column: 0 }],
    });
  });

  it("resolves a helix an earlier sweep hid to its call site when a later sweep runs along it again", () => {
    const spring = helix("z").radius(30).pitch(10).turns(3);
    setLocation(spring, 2);
    const s1 = sketch("xz", () => {
        circle([30, 0], 2);
      });
    setLocation(s1, 4);
    const first = sweep(spring, s1).new();
    setLocation(first, 7);
    const s2 = sketch("xz", () => {
        circle([30, 0], 4);
      });
    setLocation(s2, 9);
    const second = sweep(spring, s2).new();
    setLocation(second, 12);

    const scene = render();
    expect((second as unknown as SceneObject).getError()).toBeNull();
    const index = scene.getAllSceneObjects().indexOf(second as unknown as SceneObject);
    const result = resolveFeatureSources(scene, { index, type: "sweep", line: 12, column: 0 });

    expect(result).toMatchObject({
      ok: true, feature: "sweep",
      path: { kind: "sketch", filePath: "/ws/model.fluid.js", line: 2, column: 0 },
    });
  });

  it("keeps a selection of a curve's edges as entities: it names the curve, it is not one", () => {
    sketch("xy", () => { testRect(20, 20); });
    const box = extrude(10).new() as unknown as Extrude;
    const s = sketch("xy", () => {
        circle([0, 0], 2);
      });
    setLocation(s, 4);
    const sw = sweep(box.sideEdges(0), s).new();
    setLocation(sw, 7);

    const scene = render();
    const result = resolveFeatureSources(scene, boundaryFor(scene, "sweep", 7));

    expect(result.ok).toBe(true);
    if (result.ok && result.feature === "sweep") {
      expect(result.path.kind).not.toBe("sketch");
    }
  });

  it("resolves a revolve's profile and axis-statement call sites", () => {
    const s = sketch("xz", () => {
        circle([80, 0], 20);
      });
    setLocation(s, 2);
    // Offset along x keeps the axis inside the xz sketch plane.
    const a = axis("z", { offsetX: -10 });
    setLocation(a, 5);
    const r = revolve(a);
    setLocation(r, 7);

    const scene = render();
    const result = resolveFeatureSources(scene, boundaryFor(scene, "revolve", 7));

    expect(result.ok).toBe(true);
    if (result.ok && result.feature === "revolve") {
      expect(result.profile).toEqual({ kind: "sketch", filePath: "/ws/model.fluid.js", line: 2, column: 0 });
      expect(result.axis).toEqual({ kind: "sketch", filePath: "/ws/model.fluid.js", line: 5, column: 0 });
    }
  });

  it("marks an inline revolve axis opaque", () => {
    const s = sketch("xz", () => {
        circle([80, 0], 20);
      });
    setLocation(s, 2);
    // revolve('z'): the AxisObject is created inside the revolve call, so it
    // captures the revolve's own line — no standalone statement to re-target.
    const r = revolve("z", 180);
    setLocation(r, 5);
    const scene = render();
    for (const obj of scene.getAllSceneObjects()) {
      if (obj.getType() === "axis") {
        setLocation(obj, 5);
      }
    }

    const result = resolveFeatureSources(scene, boundaryFor(scene, "revolve", 5));

    expect(result.ok).toBe(true);
    if (result.ok && result.feature === "revolve") {
      expect(result.profile).toEqual({ kind: "sketch", filePath: "/ws/model.fluid.js", line: 2, column: 0 });
      expect(result.axis).toEqual({ kind: "opaque" });
    }
  });

  /**
   * A repeat that names no targets replays whatever came before it, so its
   * edit dialog has no argument text to seed the Features slot with — the
   * feature it consumes has to come from here, or the slot opens empty over a
   * statement that plainly repeats something.
   */
  it("resolves an implicit repeat's target by call site", () => {
    sketch("xy", () => {
        testRect(40, 40);
      });
    const e = extrude(10) as Extrude;
    setLocation(e, 4);
    const r = repeat("linear", "x", { count: 3, offset: 60 });
    setLocation(r as never, 6);

    const scene = render();
    const result = resolveFeatureSources(scene, boundaryFor(scene, "repeat-linear", 6));

    expect(result.ok).toBe(true);
    if (result.ok && result.feature === "repeat") {
      expect(result.targets).toEqual([
        { kind: "sketch", filePath: "/ws/model.fluid.js", line: 4, column: 0 },
      ]);
      // A world-axis literal builds no statement to point at.
      expect(result.axes).toEqual([{ kind: "opaque" }]);
    }
  });

  it("resolves a repeat's axis statement and its named targets", () => {
    const a = axis("y");
    setLocation(a as never, 2);
    sketch("xy", () => {
        testRect(40, 40);
      });
    const e = extrude(10) as Extrude;
    setLocation(e, 5);
    const f = chamfer(2, (e as never as { endEdges: () => unknown }).endEdges() as never);
    setLocation(f as never, 7);
    const r = repeat("circular", a as never, { count: 4, angle: 360 }, f as never);
    setLocation(r as never, 9);

    const scene = render();
    const result = resolveFeatureSources(scene, boundaryFor(scene, "repeat-circular", 9));

    expect(result.ok).toBe(true);
    if (result.ok && result.feature === "repeat") {
      expect(result.targets).toEqual([
        { kind: "sketch", filePath: "/ws/model.fluid.js", line: 7, column: 0 },
      ]);
      expect(result.axes).toEqual([
        { kind: "sketch", filePath: "/ws/model.fluid.js", line: 2, column: 0 },
      ]);
    }
  });

  /**
   * The copy's keep chips, which only its ghost reads: the apply rewrites a
   * kept axis verbatim by position, so this is what tells the preview WHICH
   * axis that text names.
   */
  it("resolves a copy's axis statement and its named targets", () => {
    const a = axis("y");
    setLocation(a as never, 2);
    sketch("xy", () => {
        testRect(40, 40);
      });
    const e = extrude(10) as Extrude;
    setLocation(e, 5);
    const c = copy("circular", a as never, { count: 4, angle: 360 }, e as never);
    setLocation(c as never, 7);

    const scene = render();
    const result = resolveFeatureSources(scene, boundaryFor(scene, "copy-circular", 7));

    expect(result.ok).toBe(true);
    if (result.ok && result.feature === "copy") {
      expect(result.targets).toEqual([
        { kind: "sketch", filePath: "/ws/model.fluid.js", line: 5, column: 0 },
      ]);
      expect(result.axes).toEqual([
        { kind: "sketch", filePath: "/ws/model.fluid.js", line: 2, column: 0 },
      ]);
    }
  });

  /**
   * A connector copy's keep chips: the connector target resolves to its
   * `connector()` statement and a connector axis to the connector's site,
   * so the edit ghost can place the frames and turn them; a copy standing
   * in as the axis (`bolt.instance(1)`) is its seed's site and its slot.
   */
  it("resolves a copy's connector target to its statement and its connector axis to the connector's site", () => {
    const made = {} as { statement: unknown; around: unknown };
    part("flange", () => {
      sketch("xy", () => {
        testRect(100, 100, { at: [-50, -50] });
      });
      extrude(10);
      const bolt = connector("bolt", select(face().planar().onPlane("xy", 10))).offset(30, 0, 0);
      setLocation(bolt as never, 4);
      const pivot = connector("pivot", select(face().planar().onPlane("xy", 10))).offset(-20, 0, 0);
      setLocation(pivot as never, 5);
      made.statement = copy("circular", pivot as never, { count: 4, angle: 360 }, bolt as never);
      setLocation(made.statement as never, 6);
      made.around = copy("circular", bolt.instance(1) as never, { count: 2, angle: 360 }, pivot as never);
      setLocation(made.around as never, 7);
    });

    const scene = render();
    const at = (line: number): SelectionBoundary => {
      const index = scene.getAllSceneObjects().findIndex(o => o.getType() === "copy-circular"
        && o.getSourceLocation()?.line === line);
      expect(index).toBeGreaterThanOrEqual(0);
      return { index, type: "copy-circular", line, column: 0 };
    };

    const result = resolveFeatureSources(scene, at(6));
    expect(result).toMatchObject({
      ok: true,
      feature: "copy",
      targets: [{ kind: "sketch", filePath: "/ws/model.fluid.js", line: 4, column: 0 }],
      axes: [{ kind: "connector", filePath: "/ws/model.fluid.js", line: 5, column: 0 }],
    });
    expect(resolveFeatureSources(scene, at(7))).toMatchObject({
      ok: true,
      feature: "copy",
      targets: [{ kind: "sketch", filePath: "/ws/model.fluid.js", line: 5, column: 0 }],
      axes: [{ kind: "connector", filePath: "/ws/model.fluid.js", line: 4, column: 0, slot: 1 }],
    });
  });

  /**
   * A copy that follows a repeat walks no axis: its keep chips are the
   * connectors it copies and the repeat it follows, each by its statement —
   * what the edit ghost reads the repeat's slots off.
   */
  it("resolves a follow copy's repeat and connector targets to their statements", () => {
    part("flange", () => {
      sketch("xy", () => {
        testRect(200, 200, { at: [-100, -100] });
      });
      const e = extrude(10);
      sketch(e.endFaces(), () => {
        circle([40, 0], 20);
      });
      const hole = cut();
      const holes = repeat("circular", "z", { count: 6, angle: 360 }, hole as never);
      setLocation(holes as never, 6);
      const bolt = connector("bolt", hole.startEdges());
      setLocation(bolt as never, 7);
      const statement = copy(holes as never, bolt as never);
      setLocation(statement as never, 8);
    });

    const scene = render();
    const result = resolveFeatureSources(scene, boundaryFor(scene, "copy-pattern", 8));
    expect(result).toEqual({
      ok: true,
      feature: "copy",
      targets: [{ kind: "sketch", filePath: "/ws/model.fluid.js", line: 7, column: 0 }],
      axes: [],
      pattern: { kind: "sketch", filePath: "/ws/model.fluid.js", line: 6, column: 0 },
    });
  });

  /**
   * An implicit copy names no targets at all — it clones every active solid —
   * and reports the empty list that says so. Its world-axis literals build no
   * statement to point at, one per direction.
   */
  it("resolves an implicit two-direction copy's axes, targets and all", () => {
    sketch("xy", () => {
        testRect(40, 40);
      });
    const e = extrude(10) as Extrude;
    setLocation(e, 4);
    const c = copy("linear", ["x", "y"] as never, { count: [2, 2], offset: [60, 60] });
    setLocation(c as never, 6);

    const scene = render();
    const result = resolveFeatureSources(scene, boundaryFor(scene, "copy-linear", 6));

    expect(result.ok).toBe(true);
    if (result.ok && result.feature === "copy") {
      expect(result.targets).toEqual([]);
      expect(result.axes).toEqual([{ kind: "opaque" }, { kind: "opaque" }]);
    }
  });

  /** A mirror written from the dialog's face mode resolves to that face. */
  it("resolves a mirror plane picked as a face", () => {
    sketch("xy", () => {
        testRect(40, 40);
      });
    const e = extrude(10) as Extrude;
    setLocation(e, 4);
    const r = repeat("mirror", e.endFaces() as never);
    setLocation(r as never, 6);

    const scene = render();
    // The mirror cloned the extrude, so the scene holds two of them; the
    // pre-statement solid the picks resolve against is the original's.
    const original = scene.getAllSceneObjects()
      .find(o => o.getType() === "extrude" && !o.getCloneSource())!;
    const box = original.getAddedShapes().filter(s => s.getType() === "solid")[0];
    const result = resolveFeatureSources(scene, boundaryFor(scene, "mirror", 6));

    expect(result.ok).toBe(true);
    if (result.ok && result.feature === "repeat") {
      expect(result.plane).toEqual({
        kind: "entities",
        entities: faceRefsWhere(box, m => Math.abs(m.z - 10) < 1e-6),
      });
    }
  });

  it("resolves a rotate's targets and axis statement by call site", () => {
    const a = axis("z");
    setLocation(a as never, 2);
    sketch("xy", () => {
        testRect(40, 40);
      });
    const e = extrude(10);
    setLocation(e, 4);
    const r = rotate(a as never, 45, e as never);
    setLocation(r as never, 6);

    const scene = render();
    const result = resolveFeatureSources(scene, boundaryFor(scene, "rotate", 6));

    expect(result.ok).toBe(true);
    if (result.ok && result.feature === "rotate") {
      expect(result.targets).toEqual([
        { kind: "sketch", filePath: "/ws/model.fluid.js", line: 4, column: 0 },
      ]);
      expect(result.axis).toEqual(
        { kind: "sketch", filePath: "/ws/model.fluid.js", line: 2, column: 0 },
      );
    }
  });

  it("resolves a translate's targets by call site", () => {
    sketch("xy", () => {
        testRect(40, 40);
      });
    const e = extrude(10);
    setLocation(e, 4);
    const t = translate(0, 0, 25, e as never);
    setLocation(t as never, 6);

    const scene = render();
    const result = resolveFeatureSources(scene, boundaryFor(scene, "translate", 6));

    expect(result).toEqual({
      ok: true,
      feature: "translate",
      targets: [{ kind: "sketch", filePath: "/ws/model.fluid.js", line: 4, column: 0 }],
    });
  });

  it("reports an implicit translate as an empty target list", () => {
    sketch("xy", () => {
        testRect(40, 40);
      });
    const e = extrude(10);
    setLocation(e, 4);
    const t = translate(15);
    setLocation(t as never, 6);

    const scene = render();
    const result = resolveFeatureSources(scene, boundaryFor(scene, "translate", 6));

    expect(result).toEqual({ ok: true, feature: "translate", targets: [] });
  });

  it("marks a rotate's inline world-axis literal opaque", () => {
    sketch("xy", () => {
        testRect(40, 40);
      });
    const e = extrude(10);
    setLocation(e, 4);
    const r = rotate("z", 45, e as never);
    setLocation(r as never, 6);

    const scene = render();
    const result = resolveFeatureSources(scene, boundaryFor(scene, "rotate", 6));

    expect(result.ok).toBe(true);
    if (result.ok && result.feature === "rotate") {
      expect(result.axis).toEqual({ kind: "opaque" });
    }
  });

  /**
   * The bare `axis(<edge>)` the dialogs write for a picked edge lands inline,
   * on the statement's own line: no statement to re-target, but an edge on the
   * pre-statement solid — what the edit ghost draws the kept axis with. One
   * carrying its own offset names a different line and stays opaque.
   */
  it("resolves a copy's inline axis(<edge>) to its edge, keeping an offset one opaque", () => {
    sketch("xy", () => {
        testRect(40, 40);
      });
    const e = extrude(10) as Extrude;
    setLocation(e, 4);
    const bare = copy("linear", axis(e.sideEdges(0)) as never, { count: 3, offset: 50 }, e as never);
    setLocation(bare as never, 6);
    const moved = copy("linear", axis(e.sideEdges(0), { offsetX: 5 }) as never, { count: 2, offset: 50 }, e as never);
    setLocation(moved as never, 8);

    const scene = render();
    // Each inline axis captures its copy's own line.
    const axes = scene.getAllSceneObjects().filter(o => o.getType() === "axis");
    expect(axes).toHaveLength(2);
    setLocation(axes[0], 6);
    setLocation(axes[1], 8);
    const box = solidOf(scene, "extrude");
    const at = (line: number): SelectionBoundary => {
      const index = scene.getAllSceneObjects().findIndex(o => o.getType() === "copy-linear"
        && o.getSourceLocation()?.line === line);
      expect(index).toBeGreaterThanOrEqual(0);
      return { index, type: "copy-linear", line, column: 0 };
    };

    const result = resolveFeatureSources(scene, at(6));
    expect(result.ok).toBe(true);
    if (result.ok && result.feature === "copy") {
      // One of the box's four vertical side edges, on the box itself.
      const sideEdges = edgeRefsWhere(box, m => Math.abs(m.z - 5) < 1e-6);
      expect(sideEdges).toHaveLength(4);
      expect(result.axes).toHaveLength(1);
      const slot = result.axes[0];
      expect(slot.kind).toBe("entities");
      if (slot.kind === "entities") {
        expect(slot.entities).toHaveLength(1);
        expect(sideEdges).toContainEqual(slot.entities[0]);
      }
    }
    expect(resolveFeatureSources(scene, at(8))).toMatchObject({
      ok: true,
      feature: "copy",
      axes: [{ kind: "opaque" }],
    });
  });

  it("resolves a rotate's inline axis(<edge>) to its edge", () => {
    sketch("xy", () => {
        testRect(40, 40);
      });
    const e = extrude(10) as Extrude;
    setLocation(e, 4);
    const r = rotate(axis(e.sideEdges(0)) as never, 45, e as never);
    setLocation(r as never, 6);

    const scene = render();
    for (const obj of scene.getAllSceneObjects()) {
      if (obj.getType() === "axis") {
        setLocation(obj, 6);
      }
    }
    const box = solidOf(scene, "extrude");
    const result = resolveFeatureSources(scene, boundaryFor(scene, "rotate", 6));

    expect(result.ok).toBe(true);
    if (result.ok && result.feature === "rotate") {
      expect(result.axis.kind).toBe("entities");
      if (result.axis.kind === "entities") {
        expect(result.axis.entities).toHaveLength(1);
        expect(edgeRefsWhere(box, m => Math.abs(m.z - 5) < 1e-6)).toContainEqual(result.axis.entities[0]);
      }
    }
  });

  it("resolves a plane's picked-face base onto the pre-plane solid", () => {
    sketch("xy", () => {
        testRect(40, 40);
      });
    const e = extrude(10) as Extrude;
    setLocation(e, 4);
    const p = plane(e.endFaces() as never, 8);
    setLocation(p as never, 6);

    const scene = render();
    const box = solidOf(scene, "extrude");
    const result = resolveFeatureSources(scene, planeBoundary(scene, 6));

    expect(result.ok).toBe(true);
    if (result.ok && result.feature === "plane") {
      expect(result.bases).toEqual([{
        kind: "entities",
        entities: faceRefsWhere(box, m => Math.abs(m.z - 10) < 1e-6),
      }]);
    }
  });

  it("resolves a mid plane's two bases in argument order", () => {
    const first = plane("xy", 10);
    setLocation(first as never, 2);
    const second = plane("xy", 40);
    setLocation(second as never, 3);
    const mid = plane(first as never, second as never);
    setLocation(mid as never, 4);

    const scene = render();
    const result = resolveFeatureSources(scene, planeBoundary(scene, 4));

    expect(result.ok).toBe(true);
    if (result.ok && result.feature === "plane") {
      expect(result.bases).toEqual([
        { kind: "sketch", filePath: "/ws/model.fluid.js", line: 2, column: 0 },
        { kind: "sketch", filePath: "/ws/model.fluid.js", line: 3, column: 0 },
      ]);
    }
  });

  it("marks an origin-plane literal's base opaque", () => {
    const p = plane("xz", 12);
    setLocation(p as never, 3);

    const scene = render();
    const result = resolveFeatureSources(scene, planeBoundary(scene, 3));

    expect(result.ok).toBe(true);
    if (result.ok && result.feature === "plane") {
      expect(result.bases).toEqual([{ kind: "opaque" }]);
    }
  });

  it("resolves an intersection curve's two sides: a face selection as entities, a surface and a plane by statement", () => {
    sketch("xy", () => {
        testRect(40, 40);
      });
    const e = extrude(25) as Extrude;
    setLocation(e, 4);
    const sheet = loadShapes([TestSheets.plate(10, 10)]);
    setLocation(sheet, 5);
    const p = plane("xy", 10);
    setLocation(p as never, 6);
    const ic = intersect([e.endFaces(), sheet as never], p);
    setLocation(ic, 8);

    const scene = render();
    const box = solidOf(scene, "extrude");
    const result = resolveFeatureSources(scene, boundaryFor(scene, "intersection-curve", 8));

    expect(result.ok).toBe(true);
    if (result.ok && result.feature === "intersection-curve") {
      expect(result.first).toEqual([
        { kind: "entities", entities: faceRefsWhere(box, m => Math.abs(m.z - 25) < 1e-6) },
        { kind: "sketch", filePath: "/ws/model.fluid.js", line: 5, column: 0 },
      ]);
      expect(result.second).toEqual([{ kind: "sketch", filePath: "/ws/model.fluid.js", line: 6, column: 0 }]);
    }
  });

  it("resolves a face selection on a surface, in an intersection curve, onto the surface", () => {
    sketch(plane("xy", -10), () => {
        testRect(40, 40);
      });
    const e = extrude(25) as Extrude;
    setLocation(e, 4);
    const sheet = loadShapes([TestSheets.plate(60, 60)]);
    setLocation(sheet, 5);
    const floor = select(face().ofSurface());
    setLocation(floor, 6);
    const ic = intersect(e.sideFaces(), floor);
    setLocation(ic, 8);

    const scene = render();
    expect((ic as unknown as SceneObject).getError()).toBeNull();
    const surface = (sheet as unknown as SceneObject).getShapes()[0];
    const result = resolveFeatureSources(scene, boundaryFor(scene, "intersection-curve", 8));

    expect(result.ok).toBe(true);
    if (result.ok && result.feature === "intersection-curve") {
      expect(result.second).toEqual([
        { kind: "entities", entities: [{ shapeId: surface.id, sub: { type: "face", index: 0 } }] },
      ]);
    }
  });

  it("resolves a fill boundary on one curve of a curve object to that curve's edges, on its own wire", () => {
    const { ic } = crossingCylinders();
    const fl = fill(ic.edges(edge().closed()));
    setLocation(fl, 12);

    const scene = render();
    expect((fl as unknown as SceneObject).getError()).toBeNull();
    const [loop, open] = (ic as unknown as SceneObject).getShapes();
    expect(allEdgeRefs(loop)).toHaveLength(1);
    expect(allEdgeRefs(open)).toHaveLength(2);
    const result = resolveFeatureSources(scene, boundaryFor(scene, "fill", 12));

    expect(result.ok && result.feature).toBe("fill");
    if (result.ok && result.feature === "fill") {
      expect(result.boundary).toEqual([{ kind: "entities", entities: allEdgeRefs(loop) }]);
    }
  });

  it("resolves each part of a composite on one curve of a curve object to that curve's edges", () => {
    const { ic } = crossingCylinders();
    const c = curve(ic.edges(edge().open()), ic.edges(edge().closed()));
    setLocation(c, 12);

    const scene = render();
    const [loop, open] = (ic as unknown as SceneObject).getShapes();
    const result = resolveFeatureSources(scene, boundaryFor(scene, "curve", 12));

    expect(result.ok && result.feature).toBe("curve");
    if (result.ok && result.feature === "curve") {
      // The open curve's edges come in the order its selection took them, not the wire's.
      expect(result.parts).toEqual([
        { kind: "entities", entities: expect.arrayContaining(allEdgeRefs(open)) },
        { kind: "entities", entities: allEdgeRefs(loop) },
      ]);
      expect(result.parts[0]).toMatchObject({ entities: { length: 2 } });
    }
  });

  it("still resolves a curve operand on a solid's or a surface's edges onto that body", () => {
    const { upright } = crossingCylinders();
    const sheet = loadShapes([TestSheets.plate(10, 10)]);
    setLocation(sheet, 11);
    const c = curve(select(edge().onPlane("xy", 150)), select(edge().ofSurface()));
    setLocation(c, 13);

    const scene = render();
    const solid = (upright as unknown as SceneObject).getShapes()[0];
    const surface = (sheet as unknown as SceneObject).getShapes()[0];
    const result = resolveFeatureSources(scene, boundaryFor(scene, "curve", 13));

    expect(result.ok && result.feature).toBe("curve");
    if (result.ok && result.feature === "curve") {
      expect(result.parts).toEqual([
        { kind: "entities", entities: edgeRefsWhere(solid, m => Math.abs(m.z - 150) < 1e-6) },
        { kind: "entities", entities: allEdgeRefs(surface) },
      ]);
    }
  });

  it("resolves a projected curve's source, target and direction: statements by call site, a face selection as entities", () => {
    sketch("xy", () => {
        testRect(40, 40);
      });
    const e = extrude(25) as Extrude;
    setLocation(e, 4);
    const sheet = loadShapes([TestSheets.plate(10, 10)]);
    setLocation(sheet, 5);
    const sk = sketch(plane("xy", 50), () => {
      line([5, 5], [35, 5]);
    });
    setLocation(sk, 6);
    const a = axis("z");
    setLocation(a, 7);
    const pc = project(sk, [e.endFaces(), sheet as never]).direction(a);
    setLocation(pc, 9);

    const scene = render();
    expect((pc as unknown as SceneObject).getError()).toBeNull();
    const box = solidOf(scene, "extrude");
    const result = resolveFeatureSources(scene, boundaryFor(scene, "projected-curve", 9));

    expect(result.ok).toBe(true);
    if (result.ok && result.feature === "projected-curve") {
      expect(result.source).toEqual([{ kind: "sketch", filePath: "/ws/model.fluid.js", line: 6, column: 0 }]);
      expect(result.target).toEqual([
        { kind: "entities", entities: faceRefsWhere(box, m => Math.abs(m.z - 25) < 1e-6) },
        { kind: "sketch", filePath: "/ws/model.fluid.js", line: 5, column: 0 },
      ]);
      expect(result.direction).toEqual({ kind: "sketch", filePath: "/ws/model.fluid.js", line: 7, column: 0 });
    }
  });

  it("resolves a projected curve's edge selection as entities, a world axis direction as opaque, and no direction as null", () => {
    sketch("xy", () => {
        testRect(40, 40);
      });
    const e = extrude(25) as Extrude;
    setLocation(e, 4);
    const sheet = loadShapes([TestSheets.plate(60, 60)]);
    setLocation(sheet, 5);
    const rim = select(edge().onPlane("xy", 25).nearest("y"));
    setLocation(rim, 6);
    const along = project(rim, sheet as never).direction("z");
    setLocation(along, 8);

    const scene = render();
    expect((along as unknown as SceneObject).getError()).toBeNull();
    const box = solidOf(scene, "extrude");
    const result = resolveFeatureSources(scene, boundaryFor(scene, "projected-curve", 8));

    expect(result.ok).toBe(true);
    if (result.ok && result.feature === "projected-curve") {
      expect(result.source).toEqual([
        { kind: "entities", entities: edgeRefsWhere(box, m => Math.abs(m.z - 25) < 1e-6 && Math.abs(m.y) < 1e-6) },
      ]);
      expect(result.target).toEqual([{ kind: "sketch", filePath: "/ws/model.fluid.js", line: 5, column: 0 }]);
      expect(result.direction).toEqual({ kind: "opaque" });
    }
  });

  it("resolves a projected curve with no direction to a null direction slot", () => {
    sketch("xy", () => {
        testRect(40, 40);
      });
    const e = extrude(25) as Extrude;
    setLocation(e, 4);
    const sk = sketch(plane("xy", 50), () => {
      line([5, 5], [35, 5]);
    });
    setLocation(sk, 5);
    const pc = project(sk, e);
    setLocation(pc, 7);

    const scene = render();
    const result = resolveFeatureSources(scene, boundaryFor(scene, "projected-curve", 7));

    expect(result).toMatchObject({
      ok: true,
      feature: "projected-curve",
      source: [{ kind: "sketch", line: 5 }],
      target: [{ kind: "sketch", line: 4 }],
      direction: null,
    });
  });

  it("refuses a stale boundary", () => {
    sketch("xy", () => {
        testRect(40, 40);
      });
    const e = extrude(25);
    setLocation(e, 4);

    const scene = render();
    const boundary = boundaryFor(scene, "extrude", 4);
    const result = resolveFeatureSources(scene, { ...boundary, line: 7 });
    expect(result.ok).toBe(false);
  });
});
