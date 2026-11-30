import type { TopoDS_Face } from "ocjs-fluidcad";
import { afterEach, describe, expect, it } from "vitest";
import { ThickenOps, type ThickenResult } from "../../oc/thicken-ops.js";
import { BooleanOps } from "../../oc/boolean-ops.js";
import { FaceOps } from "../../oc/face-ops.js";
import { ShapeOps } from "../../oc/shape-ops.js";
import { SheetOps } from "../../oc/sheet-ops.js";
import { ShapeProps } from "../../oc/props.js";
import { getOC } from "../../oc/init.js";
import { requireValidSolid } from "../../oc/solid-validation.js";
import { BuildError } from "../../common/build-error.js";
import { ShapeFactory } from "../../common/shape-factory.js";
import type { Face } from "../../common/face.js";
import type { Shape } from "../../common/shape.js";
import { Sheet } from "../../common/sheet.js";
import { TestSheets } from "../helpers/sheets.js";
import { expectSoundSolid } from "../helpers/sound-solids.js";
import { THICKEN_SIDES } from "../helpers/thicken-sides.js";

const owned: { dispose(): void }[] = [];
function keep<T extends { dispose(): void }>(item: T): T {
  owned.push(item);
  return item;
}
afterEach(() => {
  for (const item of owned.reverse()) item.dispose();
  owned.length = 0;
});

function thicken(sheet: Sheet, thickness: number, symmetric = false): ThickenResult {
  const result = ThickenOps.thicken(sheet, thickness, symmetric);
  keep(result.solid);
  return result;
}

const round = (value: number) => +value.toFixed(6) + 0;
const volumeOf = (result: ThickenResult) => ShapeProps.getProperties(result.solid.getShape()).volumeMm3;
const extent = (shape: Parameters<typeof ShapeOps.getBoundingBox>[0]) => {
  const box = ShapeOps.getBoundingBox(shape);
  return [box.minX, box.minY, box.minZ, box.maxX, box.maxY, box.maxZ].map(round);
};
const heights = (faces: Face[]) => [...new Set(faces.map(face => round(face.center().z)))].sort((a, b) => a - b);
const refusalOf = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return error instanceof BuildError ? error.diagnostic : `not a BuildError: ${error}`;
  }
  return "no refusal";
};

/** A half cylinder wall of radius r, `length` tall, thickened by t, has this volume. */
const halfTube = (r: number, t: number, length: number) => Math.PI / 2 * length * Math.abs((r + t) ** 2 - r ** 2);

/** `solid` with the box between the corners `min` and `max` cut out of it. */
function cutBox(solid: Shape, min: number[], max: number[]): Shape {
  const oc = getOC();
  const [p, q] = [min, max].map(([x, y, z]) => new oc.gp_Pnt(x, y, z));
  const maker = new oc.BRepPrimAPI_MakeBox(p, q);
  const box = keep(ShapeFactory.adopt(maker.Shape()));
  maker.delete();
  p.delete();
  q.delete();
  return keep(BooleanOps.cutShapes(solid, box));
}

describe("ThickenOps.thicken", () => {
  describe("a plate", () => {
    it("+2 makes a box 2 along its normal: the start faces on the plate, the end faces 2 above", () => {
      const result = thicken(keep(TestSheets.plate(10, 5)), 2);
      expect(requireValidSolid(result.solid.getShape(), "plate", 1).solids).toBe(1);
      expect(extent(result.solid)).toEqual([0, 0, 0, 10, 5, 2]);
      expect(volumeOf(result)).toBeCloseTo(100, 6);
      expect(heights(result.startFaces)).toEqual([0]);
      expect(heights(result.endFaces)).toEqual([2]);
      expect(result.sideFaces).toHaveLength(4);
      expect(heights(result.sideFaces)).toEqual([1]);
    });

    it("−2 makes the same box on the other side", () => {
      const result = thicken(keep(TestSheets.plate(10, 5)), -2);
      expect(extent(result.solid)).toEqual([0, 0, -2, 10, 5, 0]);
      expect(volumeOf(result)).toBeCloseTo(100, 6);
      expect(heights(result.startFaces)).toEqual([0]);
      expect(heights(result.endFaces)).toEqual([-2]);
    });

    it("answers the solid's own faces, the plate's face among them", () => {
      const plate = keep(TestSheets.plate(10, 5));
      const result = thicken(plate, 2);
      const faces = result.solid.getFaces();
      expect(faces).toHaveLength(6);
      for (const face of [...result.startFaces, ...result.endFaces, ...result.sideFaces]) {
        expect(faces).toContain(face);
      }
      expect(result.startFaces[0].getShape().IsSame(plate.getFaces()[0].getShape())).toBe(true);
    });

    it("symmetric 3 spans −1.5 … +1.5, the start faces at −1.5", () => {
      const result = thicken(keep(TestSheets.plate(10, 5)), 3, true);
      expect(extent(result.solid)).toEqual([0, 0, -1.5, 10, 5, 1.5]);
      expect(volumeOf(result)).toBeCloseTo(150, 6);
      expect(heights(result.startFaces)).toEqual([-1.5]);
      expect(heights(result.endFaces)).toEqual([1.5]);
    });
  });

  describe("half a cylinder wall", () => {
    it("+t grows the outer radius by t", () => {
      const result = thicken(keep(TestSheets.halfPipe(10, 20)), 3);
      expect(volumeOf(result)).toBeCloseTo(halfTube(10, 3, 20), 3);
      expect(extent(result.solid).slice(0, 2)).toEqual([-13, 0]);
    });

    it("−t takes the inner radius in by t", () => {
      const result = thicken(keep(TestSheets.halfPipe(10, 20)), -3);
      expect(volumeOf(result)).toBeCloseTo(halfTube(10, -3, 20), 3);
      expect(extent(result.solid).slice(0, 2)).toEqual([-10, 0]);
    });

    it("refuses a thickness past the radius on the inside, and builds it outside", () => {
      const pipe = keep(TestSheets.halfPipe(10, 20));
      expect(refusalOf(() => thicken(pipe, -12)))
        .toBe("thicken: the thickness is larger than the surface's tightest bend allows on this side.");
      expect(refusalOf(() => thicken(pipe, -10)))
        .toBe("thicken: the thickness is larger than the surface's tightest bend allows on this side.");
      expect(refusalOf(() => thicken(pipe, 24, true)))
        .toBe("thicken: the thickness is larger than the surface's tightest bend allows on this side.");
      expect(volumeOf(thicken(pipe, 12))).toBeCloseTo(halfTube(10, 12, 20), 3);
    });

    it("thickens past twice its radius outward", () => {
      expect(volumeOf(thicken(keep(TestSheets.halfPipe(10, 20)), 30))).toBeCloseTo(halfTube(10, 30, 20), 2);
    });
  });

  describe("a smooth two-face sheet", () => {
    it("makes one solid, the shared edge's images on both sides", () => {
      const strip = keep(TestSheets.tangentStrip(10));
      expect(SheetOps.isSmooth(strip)).toBe(true);
      const result = thicken(strip, -2);
      expect(requireValidSolid(result.solid.getShape(), "strip", 1).solids).toBe(1);
      expect(result.startFaces).toHaveLength(2);
      expect(result.endFaces).toHaveLength(2);
      expect(result.sideFaces).toHaveLength(6);
      const shared = (faces: Face[]) => faces[0].getEdges().filter(edge =>
        faces[1].getEdges().some(other => other.getShape().IsSame(edge.getShape())));
      expect(shared(result.startFaces)).toHaveLength(1);
      expect(shared(result.endFaces)).toHaveLength(1);
      // A straight run of 10 and a quarter arc of radius 10, thickened 2 toward the arc's outside.
      expect(volumeOf(result)).toBeCloseTo((10 * 2 + Math.PI / 4 * (12 ** 2 - 10 ** 2)) * 10, 3);
    });
  });

  describe("a sheet with sharp edges (the joined route)", () => {
    /** Two faces 10 × 5 meeting at a right angle along the z axis through (10, 0): their normals point into the L. */
    const ell = () => keep(TestSheets.strip([[0, 0], [10, 0], [10, 10]], 5));

    it("thickens an L outside its corner with a mitred corner", () => {
      const strip = ell();
      expect(SheetOps.isSmooth(strip)).toBe(false);
      const result = thicken(strip, -2);
      expect(requireValidSolid(result.solid.getShape(), "L outside", 1).solids).toBe(1);
      expect(extent(result.solid)).toEqual([0, -2, 0, 12, 10, 5]);
      // The legs and the 2 × 2 corner square they meet in.
      expect(volumeOf(result)).toBeCloseTo((12 * 2 + 10 * 2) * 5, 6);
      expect(result.startFaces).toHaveLength(2);
      expect(result.endFaces).toHaveLength(2);
      expect(result.sideFaces).toHaveLength(6);
    });

    it("thickens an L inside its corner, the offset faces trimmed where they meet", () => {
      const result = thicken(ell(), 2);
      expect(extent(result.solid)).toEqual([0, 0, 0, 10, 10, 5]);
      expect(volumeOf(result)).toBeCloseTo((10 * 2 + 8 * 2) * 5, 6);
      const [first, second] = result.endFaces;
      const corner = first.getEdges().filter(edge => second.getEdges().some(other => other.getShape().IsSame(edge.getShape())));
      expect(corner).toHaveLength(1);
    });

    it("keeps the sheet's own faces as the start and its rim as the wall's edges", () => {
      const strip = ell();
      const result = thicken(strip, 2);
      for (const face of strip.getFaces()) {
        expect(result.startFaces.some(start => start.getShape().IsSame(face.getShape()))).toBe(true);
      }
      const wallEdges = result.sideFaces.flatMap(face => face.getEdges());
      for (const edge of strip.getBoundaryEdges()) {
        expect(wallEdges.some(other => other.getShape().IsSame(edge.getShape()))).toBe(true);
      }
    });

    it("thickens an open box inward into a tray as thick everywhere", () => {
      const result = thicken(keep(TestSheets.openBox(10, 10, 10)), -1);
      expect(requireValidSolid(result.solid.getShape(), "tray", 1).solids).toBe(1);
      expect(extent(result.solid)).toEqual([0, 0, 0, 10, 10, 10]);
      expect(volumeOf(result)).toBeCloseTo(10 * 10 * 10 - 8 * 8 * 9, 6);
      expect(result.startFaces).toHaveLength(5);
      expect(result.endFaces).toHaveLength(5);
      expect(result.sideFaces).toHaveLength(4);
    });

    it("thickens an open box outward round its corners", () => {
      const result = thicken(keep(TestSheets.openBox(10, 10, 10)), 1);
      expect(extent(result.solid)).toEqual([-1, -1, -1, 11, 11, 10]);
      expect(volumeOf(result)).toBeCloseTo(12 * 12 * 11 - 10 * 10 * 10, 6);
    });

    it("thickens an L to both sides", () => {
      const result = thicken(ell(), 2, true);
      expect(extent(result.solid)).toEqual([0, -1, 0, 11, 10, 5]);
      expect(volumeOf(result)).toBeCloseTo((11 * 2 + 9 * 2) * 5, 6);
    });
  });

  describe("a solid later features build on", () => {
    /** Each route's sheet, its solid's volume by side, and the corners of a box notched into every side's solid, with what it takes out. */
    const ROUTES = [
      {
        route: "a plate (the simple route)",
        sheet: () => TestSheets.plate(10, 5),
        volume: [100, 100, 100],
        notch: [[2, -1, -5], [4, 2, 5]],
        removed: 8,
      },
      {
        route: "an L (the joined route)",
        sheet: () => TestSheets.strip([[0, 0], [10, 0], [10, 10]], 5),
        volume: [180, 220, 200],
        notch: [[2, -5, 3], [4, 5, 10]],
        removed: 8,
      },
    ];

    describe.each(ROUTES)("$route", ({ sheet, volume, notch: [min, max], removed }) => {
      it.each(THICKEN_SIDES)("$side: is a sound solid, and stays one with a notch cut into it", ({ thickness, symmetric, index }) => {
        const result = thicken(keep(sheet()), thickness, symmetric);
        expectSoundSolid(result.solid, volume[index], 6);
        expectSoundSolid(cutBox(result.solid, min, max), volume[index] - removed, 6);
      });
    });

    it.each(THICKEN_SIDES)("$side: turns the start and end faces out of the material", ({ thickness, symmetric }) => {
      const result = thicken(keep(TestSheets.plate(10, 5)), thickness, symmetric);
      const outward = (faces: Face[]) => faces.map(face => round(FaceOps.meanOutwardNormalRaw(face.getShape() as TopoDS_Face)!.z));
      expect(outward(result.startFaces)).toEqual([-Math.sign(thickness)]);
      expect(outward(result.endFaces)).toEqual([Math.sign(thickness)]);
    });
  });

  describe("refusals", () => {
    it("refuses a zero thickness", () => {
      expect(refusalOf(() => thicken(keep(TestSheets.plate(10, 5)), 0))).toBe("thicken: the thickness is zero.");
    });

    it("refuses a closed sheet", () => {
      expect(refusalOf(() => thicken(keep(TestSheets.closedBox(10, 10, 10)), 1)))
        .toBe("thicken: the surface is closed, so thickening it would enclose a void.");
    });

    it("leaves the sheet as it was", () => {
      const plate = keep(TestSheets.plate(10, 5));
      const before = plate.getFaces()[0].getShape();
      thicken(plate, 2);
      expect(plate.getFaces()).toHaveLength(1);
      expect(plate.getFaces()[0].getShape().IsSame(before)).toBe(true);
      expect(extent(plate)).toEqual([0, 0, 0, 10, 5, 0]);
    });

    it("thickens a sheet whose faces are turned over to the other side", () => {
      const plate = keep(TestSheets.plate(10, 5));
      const turned = plate.getShape().Reversed();
      const under = keep(Sheet.fromTopoDSShell(getOC().TopoDS.Shell(turned)));
      turned.delete();
      expect(extent(thicken(under, 2).solid)).toEqual([0, 0, -2, 10, 5, 0]);
    });
  });
});
