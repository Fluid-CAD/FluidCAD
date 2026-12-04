import { afterEach, describe, expect, it } from "vitest";
import type { Geom_Surface } from "ocjs-fluidcad";
import { getOC } from "../../oc/init.js";
import { OffsetOps, type OffsetSheetResult } from "../../oc/offset-ops.js";
import { SheetOps } from "../../oc/sheet-ops.js";
import { ShapeOps } from "../../oc/shape-ops.js";
import { ShapeProps } from "../../oc/props.js";
import { SurfaceClassifier } from "../../oc/surface-classifier.js";
import type { Sheet } from "../../common/sheet.js";
import { TestSheets } from "../helpers/sheets.js";

const owned: { dispose(): void }[] = [];
function keep<T extends { dispose(): void }>(item: T): T {
  owned.push(item);
  return item;
}
afterEach(() => {
  for (const item of owned.reverse()) item.dispose();
  owned.length = 0;
});

function offset(sheet: Sheet, distance: number): OffsetSheetResult {
  const result = OffsetOps.offsetSheet(sheet, distance);
  result.sheets.forEach(keep);
  return result;
}

const area = (sheet: Sheet) => ShapeProps.measure(sheet).surfaceAreaMm2;
const round = (value: number) => +value.toFixed(6) + 0;
const extent = (sheet: Sheet) => {
  const box = ShapeOps.getBoundingBox(sheet);
  return [box.minX, box.minY, box.minZ, box.maxX, box.maxY, box.maxZ].map(round);
};
/** The radii of the sheet's cylinder faces, in face order. */
const radii = (sheet: Sheet) => sheet.getFaces()
  .map(face => SurfaceClassifier.classify(face))
  .filter(surface => surface.kind === "cylinder")
  .map(surface => round(surface.radius!));
/** The sheet's edges that two of its faces share. */
const sharedEdges = (sheet: Sheet) => sheet.getEdges().filter(edge => sheet.getFacesOfEdge(edge).length === 2);
/** Where the surface under the sheet's first face passes at its parameters (0, 0). */
function originOf(surface: Geom_Surface): number[] {
  const point = surface.Value(0, 0);
  try {
    return [point.X(), point.Y(), point.Z()].map(round);
  } finally {
    point.delete();
  }
}
/** The surface under the sheet's first face, as the face holds it. */
function surfaceOf(sheet: Sheet): Geom_Surface {
  const oc = getOC();
  const face = oc.TopoDS.Face(sheet.getFaces()[0].getShape());
  try {
    return oc.BRep_Tool.Surface(face);
  } finally {
    face.delete();
  }
}

describe("OffsetOps.offsetSheet", () => {
  it("moves a plate along its normal, and against it for a negative distance", () => {
    const plate = keep(TestSheets.plate(10, 5));
    const up = offset(plate, 2);
    expect(up.sheets).toHaveLength(1);
    expect(extent(up.sheets[0])).toEqual([0, 0, 2, 10, 5, 2]);
    expect(area(up.sheets[0])).toBeCloseTo(50, 6);
    expect(extent(offset(plate, -2).sheets[0])).toEqual([0, 0, -2, 10, 5, -2]);
  });

  it("changes a cylinder wall's radius by the distance, and its area with it", () => {
    const pipe = keep(TestSheets.halfPipe(10, 20));
    const outward = offset(pipe, 3).sheets[0];
    const inward = offset(pipe, -3).sheets[0];
    expect(radii(outward)).toEqual([13]);
    expect(radii(inward)).toEqual([7]);
    expect(area(outward)).toBeCloseTo(Math.PI * 13 * 20, 3);
    expect(area(inward)).toBeCloseTo(Math.PI * 7 * 20, 3);
  });

  it("offsets three faces that meet smoothly face by face, into one surface of three faces", () => {
    const channel = keep(TestSheets.tangentChannel(10));
    // Smooth throughout: the simple route.
    expect(SheetOps.isSmooth(channel)).toBe(true);
    for (const [distance, radius, box] of [
      [2, 8, [0, 2, 0, 18, 20, 10]],
      [-2, 12, [0, -2, 0, 22, 20, 10]],
    ] as const) {
      const { sheets } = offset(channel, distance);
      expect(sheets).toHaveLength(1);
      const [made] = sheets;
      expect(made.getFaces()).toHaveLength(3);
      expect(sharedEdges(made)).toHaveLength(2);
      expect(radii(made)).toEqual([radius]);
      expect(area(made)).toBeCloseTo((10 + Math.PI * radius / 2 + 10) * 10, 6);
      expect(extent(made)).toEqual(box);
    }
  });

  it("joins three faces of a box around a corner again at its edges, outward and inward", () => {
    const corner = keep(TestSheets.boxCorner(10, 10, 10));
    // Sharp along its three inner edges: the joined route.
    expect(SheetOps.isSmooth(corner)).toBe(false);
    for (const [distance, side] of [[2, 12], [-2, 8]]) {
      const { sheets } = offset(corner, distance);
      expect(sheets).toHaveLength(1);
      const [made] = sheets;
      expect(made.getFaces()).toHaveLength(3);
      // Each face grown or cut back to the planes of the other two: a square of the new side.
      expect(made.getFaces().map(face => round(ShapeProps.measure(face).surfaceAreaMm2))).toEqual([side * side, side * side, side * side]);
      expect(extent(made)).toEqual([0, 0, 0, side, side, side]);
      // The three inner edges meet again, at the offset corner.
      const inner = sharedEdges(made);
      expect(inner).toHaveLength(3);
      for (const edge of inner) {
        const ends = [edge.getFirstPoint(), edge.getLastPoint()].map(p => [p.x, p.y, p.z].map(round));
        expect(ends).toContainEqual([side, side, side]);
      }
      expect(made.getBoundaryEdges()).toHaveLength(6);
    }
  });

  it("throws where the kernel hands back a corner collapsed to nothing as unbounded planes, or cannot offset it", () => {
    const corner = keep(TestSheets.boxCorner(10, 10, 10));
    // Just short of the collapse, the corner is a tiny one; at it, the
    // kernel answers three planes that reach out of sight; past it, nothing sound.
    expect(extent(offset(corner, -9.99).sheets[0])).toEqual([0, 0, 0, 0.01, 0.01, 0.01]);
    expect(() => OffsetOps.offsetSheet(corner, -10)).toThrow("the joined offset reaches far beyond the faces");
    expect(() => OffsetOps.offsetSheet(corner, -11)).toThrow(/^joined offset validation failed: invalidTopology/);
  });

  it("copies the sheet where it is at distance zero, onto geometry of its own", () => {
    for (const sheet of [keep(TestSheets.plate(10, 5)), keep(TestSheets.boxCorner(10, 10, 10))]) {
      const { sheets } = offset(sheet, 0);
      expect(sheets).toHaveLength(1);
      const [copy] = sheets;
      expect(copy.getFaces()).toHaveLength(sheet.getFaces().length);
      expect(extent(copy)).toEqual(extent(sheet));
      expect(area(copy)).toBeCloseTo(area(sheet), 9);
      const theirs = [...sheet.getFaces(), ...sheet.getEdges()].map(shape => shape.getShape());
      expect([...copy.getFaces(), ...copy.getEdges()].some(shape => theirs.some(raw => raw.IsSame(shape.getShape())))).toBe(false);
    }
  });

  it("leaves the source where it was when the copy's geometry is moved", () => {
    const oc = getOC();
    const plate = keep(TestSheets.plate(10, 5));
    const [copy] = offset(plate, 0).sheets;
    const moved = surfaceOf(copy);
    const source = surfaceOf(plate);
    const up = new oc.gp_Vec(0, 0, 7);
    try {
      moved.Translate(up);
      expect(originOf(moved)).toEqual([0, 0, 7]);
      expect(originOf(source)).toEqual([0, 0, 0]);
    } finally {
      up.delete();
      source.delete();
      moved.delete();
    }
  });

  it("joins the offset faces again where the sheet has a sharp edge", () => {
    const strip = keep(TestSheets.strip([[0, 0], [10, 0], [10, 10]], 5));
    const inside = offset(strip, 2);
    expect(inside.sheets).toHaveLength(1);
    expect(inside.sheets[0].getFaces()).toHaveLength(2);
    expect(inside.sheets[0].isClosed()).toBe(false);
    expect(extent(inside.sheets[0])).toEqual([0, 2, 0, 8, 10, 5]);
    expect(extent(offset(strip, -2).sheets[0])).toEqual([0, -2, 0, 12, 10, 5]);
  });

  it.each([-1, 0])("answers the image of every face and rim edge of the source among the offset's own, at %d", distance => {
    for (const sheet of [keep(TestSheets.tangentStrip(10)), keep(TestSheets.openBox(10, 10, 10))]) {
      const result = offset(sheet, distance);
      const [made] = result.sheets;
      for (const face of sheet.getFaces()) {
        const images = result.imageOf(face);
        expect(images).toHaveLength(1);
        expect(made.getFaces()).toContain(images[0]);
      }
      for (const edge of sheet.getBoundaryEdges()) {
        const images = result.imageOf(edge);
        expect(images).toHaveLength(1);
        expect(made.getEdges()).toContain(images[0]);
      }
    }
  });
});
