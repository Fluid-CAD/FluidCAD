import { afterEach, describe, expect, it } from "vitest";
import { setupOC } from "../setup.js";
import { DeleteFaceOps, type DeleteFaceMode, type DeleteFaceResult } from "../../oc/delete-face-ops.js";
import { BooleanOps } from "../../oc/boolean-ops.js";
import { ColorTransfer } from "../../oc/color-transfer.js";
import { ShapeOps } from "../../oc/shape-ops.js";
import { ShapeProps } from "../../oc/props.js";
import { SheetOps } from "../../oc/sheet-ops.js";
import { SurfaceClassifier } from "../../oc/surface-classifier.js";
import { WireOps } from "../../oc/wire-ops.js";
import { getOC } from "../../oc/init.js";
import { requireValidSheet } from "../../oc/sheet-validation.js";
import { BuildError } from "../../common/build-error.js";
import type { BodyShape } from "../../common/body-shape.js";
import type { Face } from "../../common/face.js";
import { ShapeFactory } from "../../common/shape-factory.js";
import { ShapeHistoryTracker } from "../../common/shape-history-tracker.js";
import type { Shape } from "../../common/shape.js";
import type { Sheet } from "../../common/sheet.js";
import { expectSoundSolid } from "../helpers/sound-solids.js";

const owned: { dispose(): void }[] = [];
function keep<T extends { dispose(): void }>(item: T): T {
  owned.push(item);
  return item;
}
afterEach(() => {
  for (const item of owned.reverse()) item.dispose();
  owned.length = 0;
});

const round = (value: number) => +value.toFixed(4) + 0;
const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
const kind = (face: Face) => SurfaceClassifier.classify(face).kind;
const volumeOf = (shape: Shape) => round(ShapeProps.getProperties(shape.getShape()).volumeMm3);
const areaOf = (shape: Shape) => round(ShapeProps.surfaceArea(shape.getShape()));
const facesOf = (shape: Shape) => (shape as BodyShape).getFaces();

/** The box between the corners `min` and `max`. */
function box(min: number[], max: number[]): BodyShape {
  const oc = getOC();
  const [p, q] = [min, max].map(([x, y, z]) => new oc.gp_Pnt(x, y, z));
  const maker = new oc.BRepPrimAPI_MakeBox(p, q);
  try {
    return keep(ShapeFactory.adopt(maker.Shape()) as BodyShape);
  } finally {
    maker.delete();
    p.delete();
    q.delete();
  }
}

/** The cylinder of `radius` standing `height` on (x, y, z), along +Z. */
function cylinder([x, y, z]: number[], radius: number, height: number): BodyShape {
  const oc = getOC();
  const at = new oc.gp_Pnt(x, y, z);
  const up = new oc.gp_Dir(0, 0, 1);
  const axes = new oc.gp_Ax2(at, up);
  const maker = new oc.BRepPrimAPI_MakeCylinder(axes, radius, height);
  try {
    return keep(ShapeFactory.adopt(maker.Shape()) as BodyShape);
  } finally {
    maker.delete();
    axes.delete();
    up.delete();
    at.delete();
  }
}

/** The sphere of `radius` about (x, y, z). */
function sphere([x, y, z]: number[], radius: number): BodyShape {
  const oc = getOC();
  const at = new oc.gp_Pnt(x, y, z);
  const maker = new oc.BRepPrimAPI_MakeSphere(at, radius);
  try {
    return keep(ShapeFactory.adopt(maker.Shape()) as BodyShape);
  } finally {
    maker.delete();
    at.delete();
  }
}

const cut = (stock: Shape, tool: Shape) => keep(BooleanOps.cutShapes(stock, tool)) as BodyShape;
function fuse(a: Shape, b: Shape): BodyShape {
  const fused = BooleanOps.fuse([a, b]);
  return keep(fused.result[0]) as BodyShape;
}

/** `body` with the edges whose midpoints `at` accepts rounded to `radius`. */
function filleted(body: BodyShape, at: (mid: { x: number; y: number; z: number }) => boolean, radius: number): BodyShape {
  const oc = getOC();
  const maker = new oc.BRepFilletAPI_MakeFillet(body.getShape(), oc.ChFi3d_FilletShape.ChFi3d_Rational);
  const progress = new oc.Message_ProgressRange();
  try {
    for (const edge of body.getEdges()) {
      const b = ShapeOps.getBoundingBox(edge);
      if (at({ x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2, z: (b.minZ + b.maxZ) / 2 })) {
        const raw = oc.TopoDS.Edge(edge.getShape());
        maker.Add(radius, raw);
        raw.delete();
      }
    }
    maker.Build(progress);
    return keep(ShapeFactory.adopt(maker.Shape()) as BodyShape);
  } finally {
    progress.delete();
    maker.delete();
  }
}

/** Deletes the faces of `body` that `pick` accepts, as `mode` says; every shape the result holds is kept for disposal. */
function deleteFaces(body: BodyShape, mode: DeleteFaceMode, pick: (face: Face) => boolean): DeleteFaceResult {
  const faces = facesOf(body).filter(pick);
  const source = ColorTransfer.plain(body);
  const result = mode === 'heal' ? DeleteFaceOps.heal(source, faces)
    : mode === 'cap' ? DeleteFaceOps.cap(source, faces)
      : DeleteFaceOps.open(source, faces);
  result.bodies.forEach(keep);
  ShapeHistoryTracker.shapesOf(result.history).forEach(keep);
  return result;
}

function refusalOf(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    return error instanceof BuildError ? error.message : `not a BuildError: ${error}`;
  }
  return "no refusal";
}

const HEAL_HINT = "Select the whole feature (all the faces of the fillet, hole or boss), or use .mode('cap') or .mode('open').";
const healRefusal = (count: string) =>
  `deleteFace: the neighbouring faces cannot be extended to close the gap (${count}).\nHint: ${HEAL_HINT}`;

/** A 20 × 10 × 10 box, x 0…20, y 0…10, z 0…10. */
const block = () => box([0, 0, 0], [20, 10, 10]);
/** The block with its top back edge (y = 10, z = 10) rounded to 2. */
const roundedBlock = () => filleted(block(), mid => near(mid.y, 10) && near(mid.z, 10), 2);
/** A 40 × 40 × 5 plate centred on the origin, z 0…5. */
const plate = () => box([-20, -20, 0], [20, 20, 5]);
/** The plate with a hole of radius 5 through it at the origin. */
const drilled = () => cut(plate(), cylinder([0, 0, -1], 5, 7));
const top = (z: number) => (face: Face) => near(face.center().z, z);

describe("DeleteFaceOps", () => {
  setupOC();

  describe("heal", () => {
    it("takes a fillet face away and heals a box again: 6 faces, the volume without the fillet", () => {
      const body = roundedBlock();
      expect([facesOf(body).length, volumeOf(body)]).toEqual([7, 1982.8319]);

      const { bodies, capFaces, rimEdges } = deleteFaces(body, 'heal', face => kind(face) === 'cylinder');

      expect(bodies).toHaveLength(1);
      expectSoundSolid(bodies[0], 2000, 6);
      expect(facesOf(bodies[0])).toHaveLength(6);
      expect([capFaces, rimEdges]).toEqual([[], []]);
    });

    it("heals a through hole's wall: the plate without the hole", () => {
      const body = drilled();
      expect([facesOf(body).length, volumeOf(body)]).toEqual([7, 7607.3009]);

      const [healed] = deleteFaces(body, 'heal', face => kind(face) === 'cylinder').bodies;

      expectSoundSolid(healed, 8000, 6);
      expect(facesOf(healed)).toHaveLength(6);
    });

    it("heals a boss, its side and its top: the plain plate", () => {
      const body = fuse(plate(), cylinder([0, 0, 5], 5, 5));
      expect([facesOf(body).length, volumeOf(body)]).toEqual([8, 8392.6991]);

      const [healed] = deleteFaces(body, 'heal', face => kind(face) === 'cylinder' || top(10)(face)).bodies;

      expectSoundSolid(healed, 8000, 6);
      expect(facesOf(healed)).toHaveLength(6);
    });

    it("heals a blind pocket, its walls and its floor: the plain block", () => {
      const body = cut(box([0, 0, 0], [30, 30, 20]), box([10, 10, 15], [20, 20, 21]));
      const inPocket = (face: Face) => {
        const at = face.center();
        return at.x >= 10 - 1e-6 && at.x <= 20 + 1e-6 && at.y >= 10 - 1e-6 && at.y <= 20 + 1e-6 && at.z >= 15 - 1e-6 && at.z < 20 - 1e-6;
      };
      expect([facesOf(body).length, facesOf(body).filter(inPocket).length, volumeOf(body)]).toEqual([11, 5, 17500]);

      const [healed] = deleteFaces(body, 'heal', inPocket).bodies;

      expectSoundSolid(healed, 18000, 6);
      expect(facesOf(healed)).toHaveLength(6);
    });

    it("refuses one side of a box: the faces around it run parallel and never meet", () => {
      expect(refusalOf(() => deleteFaces(block(), 'heal', face => near(face.center().x, 20))))
        .toBe(healRefusal("the selected face, around (20, 5, 5), could not be removed"));
    });

    it("refuses half the faces of a boss, counting the faces not removed", () => {
      const body = fuse(plate(), box([-5, -5, 5], [5, 5, 10]));
      const half = (face: Face) => {
        const at = face.center();
        return near(at.z, 10) || (at.z > 5 && (near(at.x, 5) || near(at.y, 5)));
      };

      expect(refusalOf(() => deleteFaces(body, 'heal', half)))
        .toBe(healRefusal("none of the 3 selected faces could be removed"));
    });

    it("refuses a selection the kernel heals in part, never handing back the part: the hole heals, the boss's side alone does not", () => {
      const body = fuse(drilled(), cylinder([12, 12, 5], 3, 5));
      const picked = (face: Face) => kind(face) === 'cylinder' && (near(face.center().x, 0) || near(face.center().x, 12));
      expect(facesOf(body).filter(picked)).toHaveLength(2);

      expect(refusalOf(() => deleteFaces(body, 'heal', picked)))
        .toBe(healRefusal("1 of the 2 selected faces could not be removed: around (12, 12, 7.5)"));
    });

    it("refuses a surface: healing needs a solid", () => {
      const [shell] = deleteFaces(block(), 'open', top(10)).bodies;

      expect(refusalOf(() => deleteFaces(shell, 'heal', top(0))))
        .toBe("deleteFace: healing needs a solid.\nHint: Use .mode('open') to remove faces from a surface.");
    });
  });

  describe("open", () => {
    it("opens the top of a box: one surface of the other 5 faces, its 4-edge rim reported", () => {
      const body = block();
      const { bodies, rimEdges, capFaces } = deleteFaces(body, 'open', top(10));

      expect(bodies).toHaveLength(1);
      const [shell] = bodies as Sheet[];
      expect(shell.isSheet()).toBe(true);
      expect(requireValidSheet(shell.getShape(), "open", 1).sheets).toBe(1);
      expect([facesOf(shell).length, areaOf(shell)]).toEqual([5, 800]);
      expect(rimEdges).toHaveLength(4);
      expect(rimEdges.every(edge => near(ShapeOps.getBoundingBox(edge).minZ, 10))).toBe(true);
      // The rim is the surface's own: its edges are among the surface's boundary.
      expect(rimEdges.every(edge => shell.getBoundaryEdges().includes(edge))).toBe(true);
      expect(capFaces).toEqual([]);
    });

    it("opens two opposite faces of a box: one surface, a tube, with two rims", () => {
      const { bodies, rimEdges } = deleteFaces(block(), 'open', face => top(10)(face) || top(0)(face));

      expect(bodies).toHaveLength(1);
      expect([facesOf(bodies[0]).length, areaOf(bodies[0])]).toEqual([4, 600]);
      expect(rimEdges).toHaveLength(8);
      expect(WireOps.groupConnectedEdges(rimEdges)).toHaveLength(2);
    });

    it("opens the middle face of a strip of three: two surfaces", () => {
      const b = block();
      const [strip] = SheetOps.fromFaces(facesOf(b).filter(face => {
        const at = face.center();
        return near(at.y, 0) || near(at.x, 20) || near(at.y, 10);
      })).map(keep);
      expect(facesOf(strip)).toHaveLength(3);

      const { bodies, rimEdges } = deleteFaces(strip, 'open', face => near(face.center().x, 20));

      expect(bodies.map(sheet => [sheet.isSheet(), facesOf(sheet).length, areaOf(sheet)])).toEqual([[true, 1, 200], [true, 1, 200]]);
      expect(rimEdges).toHaveLength(2);
    });
  });

  describe("cap", () => {
    it("caps the top of a box with a flat face: a box again, the volume unchanged", () => {
      const { bodies, capFaces, rimEdges } = deleteFaces(block(), 'cap', top(10));

      expect(bodies).toHaveLength(1);
      expectSoundSolid(bodies[0], 2000, 6);
      expect(facesOf(bodies[0])).toHaveLength(6);
      expect(capFaces).toHaveLength(1);
      expect(facesOf(bodies[0])).toContain(capFaces[0]);
      expect([kind(capFaces[0]), round(capFaces[0].center().z)]).toEqual(["plane", 10]);
      expect(rimEdges).toEqual([]);
    });

    it("caps a fillet face through its rim — the fillet's two lines and its arcs in the end faces: one face fitted, a sound solid", () => {
      const body = roundedBlock();
      const { bodies, capFaces } = deleteFaces(body, 'cap', face => kind(face) === 'cylinder');

      // The rim is not flat (its end arcs lie in the end faces), so the cap
      // is a surface fitted to it, bulging close to where the fillet was:
      // between the chamfer's 1960 and the box's 2000.
      expectSoundSolid(bodies[0], 1983.0144, 3);
      expect(facesOf(bodies[0])).toHaveLength(7);
      expect(capFaces.map(kind)).toEqual(["freeform"]);
    });

    it("caps a domed top with a flat rim: a flat-topped solid", () => {
      const body = fuse(cylinder([0, 0, 0], 10, 10), sphere([0, 0, 10], 10));
      expect(facesOf(body).map(kind).sort()).toEqual(["cylinder", "plane", "sphere"]);

      const { bodies, capFaces } = deleteFaces(body, 'cap', face => kind(face) === 'sphere');

      expectSoundSolid(bodies[0], Math.PI * 100 * 10, 6);
      expect(facesOf(bodies[0]).map(kind).sort()).toEqual(["cylinder", "plane", "plane"]);
      expect([kind(capFaces[0]), round(capFaces[0].center().z)]).toEqual(["plane", 10]);
    });

    it("caps a through hole's wall with one face in each of its two openings: a solid plate", () => {
      const { bodies, capFaces } = deleteFaces(drilled(), 'cap', face => kind(face) === 'cylinder');

      expectSoundSolid(bodies[0], 8000, 6);
      // The caps stay faces of their own, inside the plate's top and bottom.
      expect(facesOf(bodies[0])).toHaveLength(8);
      expect(capFaces.map(face => [kind(face), round(face.center().z)]).sort()).toEqual([["plane", 0], ["plane", 5]]);
    });

    it("refuses a round fillet's band, which leaves two rims no one face closes; heal takes it away", () => {
      const body = filleted(cylinder([0, 0, 0], 20, 30), mid => near(mid.z, 30), 5);
      const band = (face: Face) => !['plane', 'cylinder'].includes(kind(face));
      expect(facesOf(body).filter(band)).toHaveLength(1);

      expect(refusalOf(() => deleteFaces(body, 'cap', band))).toBe(
        "deleteFace: the caps do not close the solid again.\nHint: Each rim the faces leave is closed on its own, and a band of faces "
        + "between two rims (a round fillet) leaves no rim one face closes. Use .mode('heal'), or .mode('open') and close the gap with fill() or loft().",
      );
      const [healed] = deleteFaces(body, 'heal', band).bodies;
      expectSoundSolid(healed, Math.PI * 400 * 30, 6);
      expect(facesOf(healed)).toHaveLength(3);
    });

    it("caps a face of a surface: the face replaced, still a surface", () => {
      const [shell] = deleteFaces(block(), 'open', top(10)).bodies;

      const { bodies, capFaces } = deleteFaces(shell, 'cap', top(0));

      expect(bodies).toHaveLength(1);
      expect(bodies[0].isSheet()).toBe(true);
      expect(requireValidSheet(bodies[0].getShape(), "cap", 1).sheets).toBe(1);
      expect([facesOf(bodies[0]).length, areaOf(bodies[0])]).toEqual([5, 800]);
      expect(capFaces.map(kind)).toEqual(["plane"]);
    });

    it("refuses faces of a surface that reach its edge: the gap has no closed rim to cap", () => {
      const [shell] = deleteFaces(block(), 'open', top(10)).bodies;

      expect(refusalOf(() => deleteFaces(shell, 'cap', face => near(face.center().x, 20)))).toBe(
        "deleteFace: the faces reach the edge of the surface, so the gap they leave has no closed rim to cap.\n"
        + "Hint: Use .mode('open') to take them away, or select faces with surface all round them.",
      );
    });
  });

  describe("history", () => {
    it("open: a face that stays is the same face in the result, with no record; the deleted face is removed", () => {
      const body = block();
      const bottom = facesOf(body).find(top(0))!;
      const { bodies, history } = deleteFaces(body, 'open', top(10));

      expect(facesOf(bodies[0]).some(face => face.getShape().IsSame(bottom.getShape()))).toBe(true);
      expect([history.modifiedFaces, history.generatedFaces, history.addedFaces]).toEqual([[], [], []]);
      expect(history.removedFaces.map(face => round(face.center().z))).toEqual([10]);
      // Every edge of the top bounds a side too: the rim, kept.
      expect(history.removedEdges).toEqual([]);
    });

    it("heal: a face grown to close the gap is reported modified, onto the healed solid's face", () => {
      const body = roundedBlock();
      const { bodies, history } = deleteFaces(body, 'heal', face => kind(face) === 'cylinder');

      const grown = history.modifiedFaces.find(record => near(record.sources[0].center().z, 10));
      expect(grown).toBeDefined();
      expect(grown!.results).toHaveLength(1);
      expect([areaOf(grown!.sources[0]), areaOf(grown!.results[0])]).toEqual([160, 200]);
      expect(facesOf(bodies[0]).some(face => face.getShape().IsSame(grown!.results[0].getShape()))).toBe(true);
      expect(history.removedFaces.map(kind)).toEqual(["cylinder"]);
    });

    it("cap: the cap is the one face added; a face re-sewn round it is reported modified", () => {
      const { history, capFaces } = deleteFaces(block(), 'cap', top(10));

      expect(history.addedFaces).toHaveLength(1);
      expect(history.addedFaces[0].getShape().IsSame(capFaces[0].getShape())).toBe(true);
      expect(history.modifiedFaces).toHaveLength(4);
      expect(history.removedFaces.map(face => round(face.center().z))).toEqual([10]);
    });
  });
});
