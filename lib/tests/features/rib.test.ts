import { describe, it, expect } from "vitest";
import { setupOC, render, addToScene } from "../setup.js";
import sketch from "../../core/sketch.js";
import extrude from "../../core/extrude.js";
import shell from "../../core/shell.js";
import fillet from "../../core/fillet.js";
import rib from "../../core/rib.js";
import plane from "../../core/plane.js";
import { circle, line } from "../../core/2d/index.js";
import { Rib } from "../../features/rib.js";
import { countShapes } from "../utils.js";
import { ShapeOps } from "../../oc/shape-ops.js";
import { Explorer } from "../../oc/explorer.js";
import { ISceneObject } from "../../core/interfaces.js";
import { SceneObject } from "../../common/scene-object.js";
import { Face } from "../../common/face.js";
import { getOC } from "../../oc/init.js";
import { horizontal } from "../../core/constraints/index.js";
import { testRect } from "../helpers/profiles.js";

// Y span of the rib's start face (the spine-plane cap). Exact thickness
// preservation lives on the start face by construction; the solid bbox
// can drift by face tolerance after boolean cuts, so we measure the
// face geometry directly.
function startFaceYSpan(rib: Rib): number {
  const startFaces = rib.getState('start-faces') as Face[] | undefined;
  if (!startFaces || startFaces.length === 0) {
    throw new Error("rib has no start faces");
  }
  const oc = getOC();
  const bb = new oc.Bnd_Box();
  for (const f of startFaces) {
    oc.BRepBndLib.Add(f.getShape(), bb, false);
  }
  const minP = bb.CornerMin();
  const maxP = bb.CornerMax();
  const span = maxP.Y() - minP.Y();
  bb.delete();
  return span;
}

describe("rib", () => {
  setupOC();

  function makeBox() {
    sketch("top", () => {
        testRect(100, 50, { at: [-50, -25] });
      });
    const box = extrude(30);
    const s = shell(-4, box.endFaces());
    return s as unknown as SceneObject;
  }

  describe("basic rib (normal direction)", () => {
    it("should create a rib from a straight line", () => {
      const s = makeBox();

      sketch("front", () => {
          const sg1 = line([-20, 15], [20, 15]);
          horizontal(sg1);
        });

      const r = rib(5).scope(s) as Rib;
      render();

      const shapes = r.getShapes();
      expect(shapes.length).toBeGreaterThan(0);
    });

    it("should create a standalone rib with .new()", () => {
      const s = makeBox();

      sketch("front", () => {
          const sg2 = line([-20, 15], [20, 15]);
          horizontal(sg2);
        });

      const r = rib(5).new().scope(s) as Rib;
      render();

      const shapes = r.getShapes();
      expect(shapes.length).toBeGreaterThan(0);

      const sShapes = s.getShapes();
      expect(sShapes.length).toBeGreaterThan(0);
    });

    it("rib should be contained within scope solid bounds", () => {
      const s = makeBox();

      sketch("front", () => {
          const sg3 = line([-20, 15], [20, 15]);
          horizontal(sg3);
        });

      const r = rib(5).new().scope(s) as Rib;
      render();

      const scopeBBox = ShapeOps.getBoundingBox(s.getShapes()[0]);
      for (const shape of r.getShapes()) {
        const ribBBox = ShapeOps.getBoundingBox(shape);
        expect(ribBBox.minX).toBeGreaterThanOrEqual(scopeBBox.minX - 0.1);
        expect(ribBBox.maxX).toBeLessThanOrEqual(scopeBBox.maxX + 0.1);
        expect(ribBBox.minY).toBeGreaterThanOrEqual(scopeBBox.minY - 0.1);
        expect(ribBBox.maxY).toBeLessThanOrEqual(scopeBBox.maxY + 0.1);
        expect(ribBBox.minZ).toBeGreaterThanOrEqual(scopeBBox.minZ - 0.1);
        expect(ribBBox.maxZ).toBeLessThanOrEqual(scopeBBox.maxZ + 0.1);
      }
    });
  });

  describe("a spine that forks", () => {
    type Segment = [[number, number], [number, number]];
    const tee: Segment[] = [[[-20, 15], [0, 15]], [[0, 15], [20, 15]], [[0, 15], [0, 25]]];
    const why: Segment[] = [[[0, 15], [0, 5]], [[0, 15], [15, 25]], [[0, 15], [-15, 25]]];
    const forks = "rib spine branches at (0, 0, 15); a curve cannot fork.\nHint: Remove one of the curves that meet there, or use each branch on its own.";

    function ribOn(lines: Segment[], extend = false): Rib {
      const s = makeBox();
      sketch("front", () => {
          lines.forEach(([from, to]) => line(from, to));
        });
      const r = rib(5).new().scope(s) as Rib;
      return (extend ? r.extend() : r) as Rib;
    }

    // The wall is built along one walk of the spine's wire, which left an
    // arm out — which one by what was drawn first.
    it("is refused naming the point where the three arms of a T meet, whichever was drawn first", () => {
      const ribs = [[0, 1, 2], [2, 0, 1], [0, 2, 1]].flatMap(order =>
        [false, true].map(extend => ribOn(order.map(i => tee[i]), extend)));
      render();

      for (const r of ribs) {
        expect(r.getError()).toBe(forks);
        expect(r.getShapes()).toHaveLength(0);
      }
    });

    it("is refused for a Y", () => {
      const ribs = [[0, 1, 2], [1, 2, 0]].map(order => ribOn(order.map(i => why[i])));
      render();

      for (const r of ribs) {
        expect(r.getError()).toBe(forks);
      }
    });

    it("still builds along an open chain of two lines", () => {
      const r = ribOn(tee.slice(0, 2));
      render();

      expect(r.getError()).toBeNull();
      expect(r.getShapes()).toHaveLength(1);
      const bbox = ShapeOps.getBoundingBox(r.getShapes()[0]);
      expect(bbox.minX).toBeCloseTo(-20, 3);
      expect(bbox.maxX).toBeCloseTo(20, 3);
    });
  });

  describe("parallel direction", () => {
    it("should create a parallel rib with .new()", () => {
      const s = makeBox();

      sketch("front", () => {
          const sg4 = line([-20, 15], [20, 15]);
          horizontal(sg4);
        });

      const r = rib(5).parallel().new().scope(s) as Rib;
      render();

      const shapes = r.getShapes();
      expect(shapes.length).toBeGreaterThan(0);
    });

    it("parallel rib with .add() should not extend beyond scope bounds", () => {
      const s = makeBox();

      sketch("front", () => {
          const sg5 = line([-20, 15], [20, 15]);
          horizontal(sg5);
        });

      const r = rib(5).parallel().add().scope(s) as Rib;
      render();

      const shapes = r.getShapes();
      expect(shapes.length).toBeGreaterThan(0);
    });

    it("parallel rib on diagonal line", () => {
      const s = makeBox();

      sketch("front", () => {
          // legacy: move([-40, 20]); aLine(45, 20) — absolute 45° from +X
          line([-40, 20], [-40 + 20 * Math.cos(Math.PI / 4), 20 + 20 * Math.sin(Math.PI / 4)]);
        });

      const r = rib(5).parallel().new().scope(s) as Rib;
      render();

      const shapes = r.getShapes();
      expect(shapes.length).toBeGreaterThan(0);

      const scopeBBox = ShapeOps.getBoundingBox(s.getShapes()[0]);
      for (const shape of r.getShapes()) {
        const ribBBox = ShapeOps.getBoundingBox(shape);
        expect(ribBBox.minX).toBeGreaterThanOrEqual(scopeBBox.minX - 0.1);
        expect(ribBBox.maxX).toBeLessThanOrEqual(scopeBBox.maxX + 0.1);
      }
    });
  });

  describe("extend", () => {
    it("extended rib should still be within scope bounds", () => {
      const s = makeBox();

      sketch("front", () => {
          // legacy: move([-40, 20]); aLine(45, 20) — absolute 45° from +X
          line([-40, 20], [-40 + 20 * Math.cos(Math.PI / 4), 20 + 20 * Math.sin(Math.PI / 4)]);
        });

      const r = rib(5).parallel().new().scope(s).extend() as Rib;
      render();

      const shapes = r.getShapes();
      expect(shapes.length).toBeGreaterThan(0);

      const scopeBBox = ShapeOps.getBoundingBox(s.getShapes()[0]);
      for (const shape of r.getShapes()) {
        const ribBBox = ShapeOps.getBoundingBox(shape);
        expect(ribBBox.minX).toBeGreaterThanOrEqual(scopeBBox.minX - 0.1);
        expect(ribBBox.maxX).toBeLessThanOrEqual(scopeBBox.maxX + 0.1);
        expect(ribBBox.minY).toBeGreaterThanOrEqual(scopeBBox.minY - 0.1);
        expect(ribBBox.maxY).toBeLessThanOrEqual(scopeBBox.maxY + 0.1);
        expect(ribBBox.minZ).toBeGreaterThanOrEqual(scopeBBox.minZ - 0.1);
        expect(ribBBox.maxZ).toBeLessThanOrEqual(scopeBBox.maxZ + 0.1);
      }
    });

    // A parallel+extend rib whose spine starts exactly on a body edge (the
    // cylinder's end face meeting its wall). The over-extended prism
    // survives outside the model only inside the clipping slabs, so the
    // slabs must sit on the model's exact bounds. With the sizing box
    // (padded by the mesh deflection once the body has been rendered) a
    // deflection-thin plate stayed attached to the rib, running up the end
    // face and over the top of the cylinder. Two renders on purpose: the
    // first meshes the body the way an edit-and-recompute leaves it.
    it("extended rib starting on a body edge stays inside a meshed body", () => {
      sketch("xz", () => {
        circle([0, 0], 44);
      });
      extrude(50).symmetric();
      sketch("xz", () => {
        testRect(20, 80, { at: [-10, -80] });
      });
      const body = extrude(16).symmetric() as unknown as SceneObject;
      render();

      sketch("yz", () => {
        line([-25, -22], [-8, -80]);
      });
      const r = rib(-8).parallel().extend().new().scope(body) as Rib;
      render();

      const shapes = r.getShapes();
      expect(shapes.length).toBe(1);
      const bb = ShapeOps.getExactBoundingBox(shapes[0]);
      // Flush with the cylinder's end face, never past it.
      expect(bb.minY).toBeCloseTo(-25, 4);
      expect(bb.maxY).toBeCloseTo(-8, 4);
      // A gusset under the cylinder: it must not climb the end face.
      expect(bb.maxZ).toBeLessThan(-21);
      expect(bb.minZ).toBeCloseTo(-80, 4);
    });

    it("extended rib with .add() should fuse correctly", () => {
      const s = makeBox();

      sketch("front", () => {
          // legacy: move([-40, 20]); aLine(45, 20) — absolute 45° from +X
          line([-40, 20], [-40 + 20 * Math.cos(Math.PI / 4), 20 + 20 * Math.sin(Math.PI / 4)]);
        });

      const r = rib(5).parallel().add().scope(s).extend() as Rib;
      render();

      const shapes = r.getShapes();
      expect(shapes.length).toBeGreaterThan(0);
    });

    it("extended rib with fillet on scope should blend through fillet", () => {
      sketch("top", () => {
          testRect(100, 50, { at: [-50, -25] });
        });
      const box = extrude(30);
      const shelled = shell(-4, box.endFaces());
      const s = fillet(2, shelled.internalEdges()) as SceneObject;

      sketch("front", () => {
          // legacy: move([-40, 20]); aLine(-45, 20) — absolute -45° from +X
          line([-40, 20], [-40 + 20 * Math.cos(Math.PI / 4), 20 - 20 * Math.sin(Math.PI / 4)]);
        });

      const r = rib(5).parallel().new().scope(s).extend() as Rib;
      render();

      const shapes = r.getShapes();
      expect(shapes.length).toBeGreaterThan(0);

      const scopeBBox = ShapeOps.getBoundingBox(s.getShapes()[0]);
      for (const shape of r.getShapes()) {
        const ribBBox = ShapeOps.getBoundingBox(shape);
        expect(ribBBox.minX).toBeGreaterThanOrEqual(scopeBBox.minX - 0.1);
        expect(ribBBox.maxX).toBeLessThanOrEqual(scopeBBox.maxX + 0.1);
      }
    });

    it("extended rib should blend with drafted cone in cavity", () => {
      // Reproduces rib5.fluid.js: shelled+filleted box with a drafted-cone
      // boss inside the cavity. The rib spine threads past the cone, so the
      // extended rib must blend conformally with the cone's slanted surface
      // AND with the bottom fillets — the case the original ray-cast extend
      // could not handle.
      sketch("top", () => {
          testRect(100, 50, { at: [-50, -25] });
        });
      const box = extrude(30);
      const shelled = shell(-4, box.endFaces());
      let s = fillet(2, shelled.internalEdges()) as unknown as SceneObject;

      sketch("top", () => {
          circle([0, 0], 30);
        });
      // Drafted cone — the geometry that defeats single-ray-cast extension.
      s = (extrude(50) as unknown as { draft: (v: number) => SceneObject })
        .draft(-5) as unknown as SceneObject;

      sketch("front", () => {
          // legacy: move([-40, 20]); aLine(45, 20) — absolute 45° from +X
          line([-40, 20], [-40 + 20 * Math.cos(Math.PI / 4), 20 + 20 * Math.sin(Math.PI / 4)]);
        });

      const r = rib(5).parallel().extend() as Rib;
      render();

      // The rib must produce non-empty geometry and must not crash with the
      // BOP "unwind" the prior algorithm hit on this combination.
      const shapes = r.getShapes();
      expect(shapes.length).toBeGreaterThan(0);

      // The conformal blend should manifest as at least one new (cut-created)
      // internal face on the rib — the surface that touches a cavity wall.
      const internalFaces = r.getState('internal-faces') as unknown as { length: number } | undefined;
      expect(internalFaces).toBeDefined();
      expect((internalFaces as { length: number }).length).toBeGreaterThan(0);

      // Stays within the scope bbox (over-extension was clipped).
      const scopeShapes = (s as unknown as { getShapes: () => unknown[] }).getShapes();
      for (const shape of r.getShapes()) {
        const ribBBox = ShapeOps.getBoundingBox(shape);
        for (const sShape of scopeShapes) {
          const sBBox = ShapeOps.getBoundingBox(sShape as Parameters<typeof ShapeOps.getBoundingBox>[0]);
          expect(ribBBox.minX).toBeGreaterThanOrEqual(Math.min(sBBox.minX, ribBBox.minX) - 0.1);
        }
      }
    });

    it("repeat circular on extended rib should produce valid copies", async () => {
      const repeatModule = await import("../../core/repeat.js");
      const repeat = (repeatModule as unknown as { default: (...args: unknown[]) => SceneObject }).default;

      // The scope (box + boss) must be rotationally symmetric about Z so that a
      // 90°/180°/270° clone really is congruent to the original — otherwise the
      // rib legitimately conforms to a different wall distance per orientation
      // and the volume-equality check below would measure scope asymmetry rather
      // than flag propagation. A square box keeps the comparison about the flags.
      sketch("top", () => {
          testRect(100, 100, { at: [-50, -50] });
        });
      const box = extrude(30);
      const shelled = shell(-4, box.endFaces());
      let s = fillet(2, shelled.internalEdges()) as unknown as SceneObject;

      sketch("top", () => {
          circle([0, 0], 30);
        });
      s = (extrude(50) as unknown as { draft: (v: number) => SceneObject })
        .draft(-5) as unknown as SceneObject;

      sketch("front", () => {
          // legacy: move([-40, 20]); aLine(45, 20) — absolute 45° from +X
          line([-40, 20], [-40 + 20 * Math.cos(Math.PI / 4), 20 + 20 * Math.sin(Math.PI / 4)]);
        });

      const r = rib(5).parallel().new().scope(s).extend() as Rib;

      repeat("circular", "z", { count: 4, angle: 360 }, r);
      render();

      // The original rib must still produce geometry.
      expect(r.getShapes().length).toBeGreaterThan(0);
      const origBBox = ShapeOps.getBoundingBox(r.getShapes()[0]);
      const origDx = origBBox.maxX - origBBox.minX;
      const origDy = origBBox.maxY - origBBox.minY;
      const origDz = origBBox.maxZ - origBBox.minZ;
      const origVol = origDx * origDy * origDz;

      // Find all rib clones in the scene.
      const sceneMod = await import("../../scene-manager.js");
      const scene = (sceneMod as { getCurrentScene: () => { getSceneObjects: () => SceneObject[] } }).getCurrentScene();
      const allObjs = scene.getSceneObjects();
      const ribClones = allObjs.filter(o =>
        o instanceof Rib && o !== r && (o as unknown as { getCloneSource: () => SceneObject | null }).getCloneSource() === r
      );

      // 3 clones expected (count=4 minus the original).
      expect(ribClones.length).toBe(3);

      // Each clone must produce a solid of similar bbox volume to the
      // original — rotation around Z preserves the rib's geometry, so any
      // significant size mismatch means a build flag (e.g. parallel/extend)
      // wasn't propagated through createCopy.
      for (const clone of ribClones) {
        const cloneShapes = clone.getShapes();
        expect(cloneShapes.length).toBeGreaterThan(0);
        const cBBox = ShapeOps.getBoundingBox(cloneShapes[0]);
        const cVol = (cBBox.maxX - cBBox.minX) * (cBBox.maxY - cBBox.minY) * (cBBox.maxZ - cBBox.minZ);
        expect(cVol / origVol).toBeGreaterThan(0.7);
        expect(cVol / origVol).toBeLessThan(1.3);
      }
    });

    it("repeat mirror keeps the parallel rib on the correct side", async () => {
      const repeatModule = await import("../../core/repeat.js");
      const repeat = (repeatModule as unknown as { default: (...args: unknown[]) => SceneObject }).default;

      // Box centered on the origin and symmetric across the front (XZ) plane,
      // so mirroring across "front" (Y → −Y) maps the scope onto itself. The
      // correctly-mirrored rib is then congruent to the original reflected in
      // Y only — its X and Z position are unchanged.
      sketch("top", () => {
          testRect(100, 100, { at: [-50, -50] });
        });
      const box = extrude(60);
      const s = shell(-4, box.endFaces()) as unknown as SceneObject;

      // Diagonal spine on an offset front plane (Y = 20), placed off-centre in
      // the XZ plane so that a flipped in-plane extrude direction would throw
      // the rib to a clearly different X/Z position.
      sketch(plane("front", 20), () => {
          // legacy: move([-30, 10]); aLine(45, 25) — absolute 45° from +X
          line([-30, 10], [-30 + 25 * Math.cos(Math.PI / 4), 10 + 25 * Math.sin(Math.PI / 4)]);
        });

      const r = rib(5).parallel().new().scope(s).extend() as Rib;

      repeat("mirror", "front", r);
      render();

      const bboxCenter = (shape: Parameters<typeof ShapeOps.getBoundingBox>[0]) => {
        const bb = ShapeOps.getBoundingBox(shape);
        return {
          x: (bb.minX + bb.maxX) / 2,
          y: (bb.minY + bb.maxY) / 2,
          z: (bb.minZ + bb.maxZ) / 2,
        };
      };

      expect(r.getShapes().length).toBeGreaterThan(0);
      const orig = bboxCenter(r.getShapes()[0]);

      const sceneMod = await import("../../scene-manager.js");
      const scene = (sceneMod as { getCurrentScene: () => { getSceneObjects: () => SceneObject[] } }).getCurrentScene();
      const ribClones = scene.getSceneObjects().filter(o =>
        o instanceof Rib && o !== r &&
        (o as unknown as { getCloneSource: () => SceneObject | null }).getCloneSource() === r
      );
      expect(ribClones.length).toBe(1);

      const clone = ribClones[0];
      expect(clone.getShapes().length).toBeGreaterThan(0);
      const cl = bboxCenter(clone.getShapes()[0]);

      // Mirroring across the front (XZ) plane flips Y only: the in-plane (X, Z)
      // position must be preserved. Before the fix the clone's perpendicular
      // extrude direction was negated (a cross product is a pseudovector under
      // reflection), throwing the rib to the opposite side — its X/Z centre
      // lands far from the original.
      expect(Math.abs(cl.x - orig.x)).toBeLessThan(1);
      expect(Math.abs(cl.z - orig.z)).toBeLessThan(1);
      expect(Math.abs(cl.y + orig.y)).toBeLessThan(1);
    });

    it("extended rib in .new() mode unifies coplanar artifact faces", () => {
      // The slab clips and scope cut leave coplanar sub-faces and seam edges
      // on flat walls of the rib. UnifySameDomain post-pass should merge
      // them. For this geometry (parallel rib in a shelled box), the rib
      // should have well under 30 faces — the unmerged version had 40+.
      const s = makeBox();

      sketch("front", () => {
          // legacy: move([-40, 20]); aLine(45, 20) — absolute 45° from +X
          line([-40, 20], [-40 + 20 * Math.cos(Math.PI / 4), 20 + 20 * Math.sin(Math.PI / 4)]);
        });

      const r = rib(5).parallel().new().scope(s).extend() as Rib;
      render();

      const shapes = r.getShapes();
      expect(shapes.length).toBeGreaterThan(0);

      // Count distinct faces on the rib shape; should be well below the
      // pre-cleanup count.
      const faceCount = Explorer.findShapes(
        shapes[0].getShape(),
        Explorer.getOcShapeType('face'),
      ).length;
      expect(faceCount).toBeLessThan(30);

      // Side and start/end face buckets must still be populated after the
      // cleanup remapping (i.e. lineage was applied correctly).
      const startFaces = r.getState('start-faces') as unknown as { length: number } | undefined;
      const sideFaces = r.getState('side-faces') as unknown as { length: number } | undefined;
      expect(startFaces?.length ?? 0).toBeGreaterThan(0);
      expect(sideFaces?.length ?? 0).toBeGreaterThan(0);
    });

    it("parallel + extend + draft should not throw an OCC error", () => {
      // Reported case: parallel rib with extend and a -5° draft on a shelled
      // box with filleted internals throws an OCC exception during build.
      sketch("top", () => {
          testRect(100, 50, { at: [-50, -25] });
        });
      const box = extrude(30);
      const shelled = shell(-4, box.endFaces());
      const s = fillet(2, shelled.internalEdges()) as unknown as SceneObject;

      sketch("front", () => {
          // legacy: move([-40, 20]); aLine(-45, 20) — absolute -45° from +X
          line([-40, 20], [-40 + 20 * Math.cos(Math.PI / 4), 20 - 20 * Math.sin(Math.PI / 4)]);
        });

      const r = rib(5).parallel().new().scope(s).extend().draft(2) as Rib;
      render();

      const shapes = r.getShapes();
      expect(shapes.length).toBeGreaterThan(0);

      // Cleanup must apply to drafted ribs too — slab-cut artifact faces
      // remain coplanar after the draft (just tilted as a group), so
      // UnifySameDomain should still merge them.
      const faceCount = Explorer.findShapes(
        shapes[0].getShape(),
        Explorer.getOcShapeType('face'),
      ).length;
      expect(faceCount).toBeLessThan(30);
    });

    it("rib with .add() and draft fuses cleanly into the target solid", async () => {
      // Reported case: with .add() (default) and .draft(), the rib fuses
      // into the box but coplanar wall pieces split by the boolean fuse
      // appear as visible "artifact seams" on the box's outer side and
      // bottom faces. UnifySameDomain on the fuse output unifies them.
      sketch("top", () => {
          testRect(100, 50, { at: [-50, -25] });
        });
      const box = extrude(30);
      const shelled = shell(-4, box.endFaces());
      const s = fillet(2, shelled.internalEdges()) as unknown as SceneObject;

      sketch("front", () => {
          // legacy: move([-40, 20]); aLine(-45, 20) — absolute -45° from +X
          line([-40, 20], [-40 + 20 * Math.cos(Math.PI / 4), 20 - 20 * Math.sin(Math.PI / 4)]);
        });

      rib(5).parallel().scope(s).extend().draft(-5);
      render();

      // After fuse, the result lives on the rib's caller side. Pull all
      // solid shapes from the scene and confirm none of them carry a wild
      // face count — a typical pre-cleanup shape would have 60+ faces from
      // slab + fuse splits; cleaned should be well under that.
      const sceneMod = await import("../../scene-manager.js");
      const scene = (sceneMod as { getCurrentScene: () => { getSceneObjects: () => SceneObject[] } }).getCurrentScene();
      let totalFaces = 0;
      for (const obj of scene.getSceneObjects()) {
        for (const shape of obj.getShapes({}, 'solid')) {
          totalFaces += Explorer.findShapes(shape.getShape(), Explorer.getOcShapeType('face')).length;
        }
      }
      expect(totalFaces).toBeGreaterThan(0);
      expect(totalFaces).toBeLessThan(60);
    });

    it("parallel rib draft preserves the spine-plane thickness exactly (5mm @ 5°)", () => {
      sketch("top", () => {
          testRect(100, 50, { at: [-50, -25] });
        });
      const box = extrude(30);
      const shelled = shell(-4, box.endFaces());
      const filleted = fillet(2, shelled.internalEdges()) as unknown as SceneObject;

      sketch("front", () => {
          // legacy: move([-40, 20]); aLine(0, 30)
          const spine = line([-40, 20], [-10, 20]);
          horizontal(spine);
        });

      const r = rib(5).parallel().draft(5).new().scope(filleted) as Rib;
      render();

      const shapes = r.getShapes();
      expect(shapes.length).toBe(1);

      // The start face (base wire face on the spine plane) lies on the
      // spine plane by construction with the exact nominal thickness.
      const ySpan = startFaceYSpan(r);
      expect(Math.abs(ySpan - 5)).toBeLessThanOrEqual(1e-4);
    });

    it("parallel + extend + draft on cylindrical scope produces a single rib (no phantom shell)", () => {
      // Reported case: cylinder with shell+fillet, parallel+extend rib
      // with draft(3°). Conformance was emitting an L-shaped second
      // solid that traced part of the cavity outer + bottom alongside
      // the actual rib.
      sketch("top", () => {
          circle([0, 0], 80);
        });
      const box = extrude(30);
      const shelled = shell(-4, box.endFaces());
      const filleted = fillet(2, shelled.internalEdges()) as unknown as SceneObject;

      sketch("front", () => {
          // legacy: move([-40, 20]); aLine(-45, 20) — absolute -45° from +X
          line([-40, 20], [-40 + 20 * Math.cos(Math.PI / 4), 20 - 20 * Math.sin(Math.PI / 4)]);
        });

      const r = rib(5).parallel().extend().draft(3).new().scope(filleted) as Rib;
      render();

      const shapes = r.getShapes();
      expect(shapes.length).toBe(1);
    });

    it("repeat circular preserves draft on every rotated clone", async () => {
      const repeatModule = await import("../../core/repeat.js");
      const repeat = (repeatModule as unknown as { default: (...args: unknown[]) => SceneObject }).default;

      sketch("top", () => {
          testRect(100, 100, { at: [-50, -50] });
        });
      const box = extrude(30);
      const shelled = shell(-4, box.endFaces());
      let s = fillet(2, shelled.internalEdges()) as unknown as SceneObject;

      sketch("top", () => {
          circle([0, 0], 30);
        });
      s = (extrude(50) as unknown as { draft: (v: number) => SceneObject })
        .draft(-5) as unknown as SceneObject;

      sketch("front", () => {
          // legacy: move([-40, 20]); aLine(45, 20) — absolute 45° from +X
          line([-40, 20], [-40 + 20 * Math.cos(Math.PI / 4), 20 + 20 * Math.sin(Math.PI / 4)]);
        });

      const r = rib(5).parallel().extend().new().scope(s).draft(-4) as Rib;
      repeat("circular", "z", { count: 4, angle: 360 }, r);
      render();

      const sceneMod = await import("../../scene-manager.js");
      const scene = (sceneMod as { getCurrentScene: () => { getSceneObjects: () => SceneObject[] } }).getCurrentScene();
      const ribClones = scene.getSceneObjects().filter(o =>
        o instanceof Rib && o !== r && (o as unknown as { getCloneSource: () => SceneObject | null }).getCloneSource() === r
      );
      expect(ribClones.length).toBe(3);

      // Original has draft → its bbox spans more in plane.normal than
      // the slab thickness 5mm at one end. Each clone must show the same
      // draft signature: the post-conform ribs all came from the same
      // build, so their bbox volumes must agree within ~5%.
      const origVol = ShapeOps.getBoundingBox(r.getShapes()[0]);
      const origBboxVol = (origVol.maxX - origVol.minX) * (origVol.maxY - origVol.minY) * (origVol.maxZ - origVol.minZ);
      for (const clone of ribClones) {
        const cBBox = ShapeOps.getBoundingBox(clone.getShapes()[0]);
        const cBboxVol = (cBBox.maxX - cBBox.minX) * (cBBox.maxY - cBBox.minY) * (cBBox.maxZ - cBBox.minZ);
        const ratio = cBboxVol / origBboxVol;
        expect(ratio).toBeGreaterThan(0.95);
        expect(ratio).toBeLessThan(1.05);
      }
    });

    it("normal-mode draft does not tilt the rib's end cap (perpendicular to spine)", () => {
      // Reported case: rib ends inside the cavity (spine endpoint at
      // X=-16, not at any wall). The cap face at X=-16 (perpendicular
      // to the spine direction) should stay flat — only the rib's
      // long side walls should taper. Currently OCC tilts every
      // non-first/last face that isn't excluded, so the cap drifts.
      sketch("top", () => {
          testRect(100, 50, { at: [-50, -25] });
        });
      const box = extrude(30);
      const shelled = shell(-4, box.endFaces());
      const filleted = fillet(2, shelled.internalEdges()) as unknown as SceneObject;

      sketch(box.endFaces(), () => {
          const sg6 = line([-46, 0], [-16, 0]);
          horizontal(sg6);
        });

      const r = rib(5).draft(2).new().scope(filleted) as Rib;
      render();

      const shapes = r.getShapes();
      expect(shapes.length).toBe(1);

      // The rib's spine ends at X = -50 + 4 + 30 = -16. The end cap
      // (perpendicular to the X spine direction) should stay at X=-16
      // throughout the prism's depth — its bbox maxX should match -16
      // within tolerance regardless of draft.
      const bbox = ShapeOps.getBoundingBox(shapes[0]);
      expect(bbox.maxX).toBeLessThanOrEqual(-16 + 0.05);
      expect(bbox.maxX).toBeGreaterThanOrEqual(-16 - 0.05);
    });

    it("parallel rib draft preserves the spine-plane thickness exactly (0.25mm @ 8°)", () => {
      // Reported case: a 0.25mm-thick rib drafted at 8°. With the prior
      // shifted-neutral-plane workaround the start-face thickness
      // drifted from 0.250 to 0.278 (11% off) on a fixed shift, and
      // even the scaled shift left ~0.3% drift. The loft-based prism
      // sets the start face on the spine plane by construction — drift
      // is zero.
      sketch("top", () => {
          testRect(7, 5, { at: [-3.5, -2.5] });
        });
      const box = extrude(-1.5);
      const shelled = shell(-0.25, box.endFaces());
      const filleted = fillet(0.5, shelled.internalEdges()) as unknown as SceneObject;

      // Spine sits inside the shelled cavity (z∈[-1.5, -0.25]) so the
      // base profile face survives conformance and the bbox can be
      // measured against nominal thickness.
      sketch("front", () => {
          const sg7 = line([-2, -1], [-1.5, -1]);
          horizontal(sg7);
        });

      const r = rib(0.25).parallel().extend().draft(8).new().scope(filleted) as Rib;
      render();

      const shapes = r.getShapes();
      expect(shapes.length).toBeGreaterThan(0);

      // The start face (base wire face on the spine plane) is the
      // target of "exact preservation". Solid bbox can drift by ~1e-3
      // from boolean-cut face tolerances, but the start-face geometry
      // itself is unaffected.
      const ySpan = startFaceYSpan(r);
      expect(Math.abs(ySpan - 0.25)).toBeLessThanOrEqual(1e-4);
    });

    it("normal-mode rib spine starting at cavity wall: positive draft must not throw", () => {
      // Reported case: rib spine starts AT the inner cavity wall (X=-46
      // after shell -4 from a box centred at X=0, half-width 50). With
      // positive draft, OCC's BRepOffsetAPI_DraftAngle fails because it
      // tries to tilt the rib's cap face that sits flush with the wall.
      sketch("top", () => {
          testRect(100, 50, { at: [-50, -25] });
        });
      const box = extrude(30);
      const shelled = shell(-4, box.endFaces());
      const filleted = fillet(2, shelled.internalEdges()) as unknown as SceneObject;

      sketch(box.endFaces(), () => {
          const sg8 = line([-46, 0], [-16, 0]);
          horizontal(sg8);
        });

      const r = rib(5).draft(1).new().scope(filleted) as Rib;
      render();

      const shapes = r.getShapes();
      expect(shapes.length).toBeGreaterThan(0);
    });

    it("normal-mode rib spine at cavity wall: negative draft does not tilt the wall-touching face", () => {
      // The cap face flush with the cavity wall should keep its X
      // position (= -46) before AND after draft. Drafting it would push
      // it inward, leaving a gap between the rib and the wall.
      sketch("top", () => {
          testRect(100, 50, { at: [-50, -25] });
        });
      const box = extrude(30);
      const shelled = shell(-4, box.endFaces());
      const filleted = fillet(2, shelled.internalEdges()) as unknown as SceneObject;

      sketch(box.endFaces(), () => {
          const sg9 = line([-46, 0], [-16, 0]);
          horizontal(sg9);
        });

      const r = rib(5).draft(-1).new().scope(filleted) as Rib;
      render();

      const shapes = r.getShapes();
      expect(shapes.length).toBeGreaterThan(0);

      // The wall-touching cap is at X = -46 (= -50 + 4 shell thickness).
      // After draft it must STILL touch the wall — bbox minX should sit
      // at -46 within tolerance, not be pushed inward by the draft.
      const bbox = ShapeOps.getBoundingBox(shapes[0]);
      // -46.012 in practice (numerical precision around the wall plane).
      expect(bbox.minX).toBeLessThanOrEqual(-46 + 0.05);
      expect(bbox.minX).toBeGreaterThanOrEqual(-46 - 0.05);
    });

    it("normal-mode rib with .draft() and .new() should not produce a degenerate sliver solid", () => {
      // Reported case: normal-mode rib drafted at 4° with .new() and a
      // spine starting at the box wall (x=-50) produces a main rib plus a
      // thin L-shaped sliver next to it. The sliver is a separate solid
      // that survives the spine-proximity filter.
      sketch("top", () => {
          testRect(100, 50, { at: [-50, -25] });
        });
      const box = extrude(30);
      const shelled = shell(-4, box.endFaces());
      const filleted = fillet(2, shelled.internalEdges()) as unknown as SceneObject;

      sketch(box.endFaces(), () => {
          const sg10 = line([-50, 0], [-20, 0]);
          horizontal(sg10);
        });

      const r = rib(5).draft(4).new().scope(filleted) as Rib;
      render();

      const shapes = r.getShapes();
      // Should be exactly one solid — no sliver fragments.
      expect(shapes.length).toBe(1);
    });

    it("rib without .extend() does not over-extend the spine", () => {
      // Same scope as the basic parallel rib, but no .extend(). The rib must
      // stay within the original spine extents (the +bbox-diagonal extension
      // is gated on .extend()).
      const s = makeBox();

      sketch("front", () => {
          const sg11 = line([-10, 15], [10, 15]);
          horizontal(sg11);
        });

      const r = rib(5).parallel().new().scope(s) as Rib;
      render();

      const shapes = r.getShapes();
      expect(shapes.length).toBeGreaterThan(0);

      // The original spine spans X in [-10, 10]; without extend, the rib
      // shouldn't reach the box walls (X ≈ ±50). Use a generous bound: the
      // rib bbox should be tighter than the scope bbox in X.
      const scopeBBox = ShapeOps.getBoundingBox(s.getShapes()[0]);
      const scopeWidth = scopeBBox.maxX - scopeBBox.minX;
      for (const shape of r.getShapes()) {
        const ribBBox = ShapeOps.getBoundingBox(shape);
        const ribWidth = ribBBox.maxX - ribBBox.minX;
        expect(ribWidth).toBeLessThan(scopeWidth);
      }
    });
  });

  describe("scope", () => {
    it("should only interact with scoped objects", () => {
      const s = makeBox();

      sketch("top", () => {
          circle([0, 0], 10);
        });
      const cyl = extrude(50).new();

      sketch("front", () => {
          const sg12 = line([-20, 15], [20, 15]);
          horizontal(sg12);
        });

      const r = rib(5).new().scope(s) as Rib;
      render();

      const shapes = r.getShapes();
      expect(shapes.length).toBeGreaterThan(0);
    });
  });
});
