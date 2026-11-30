import { afterEach, describe, expect, it } from "vitest";
import { OffsetOps, type OffsetSheetResult } from "../../oc/offset-ops.js";
import { ShapeOps } from "../../oc/shape-ops.js";
import { ShapeProps } from "../../oc/props.js";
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

describe("OffsetOps.offsetSheet", () => {
  it("moves a plate along its normal, and against it for a negative distance", () => {
    const plate = keep(TestSheets.plate(10, 5));
    const up = offset(plate, 2);
    expect(up.sheets).toHaveLength(1);
    expect(extent(up.sheets[0])).toEqual([0, 0, 2, 10, 5, 2]);
    expect(area(up.sheets[0])).toBeCloseTo(50, 6);
    expect(extent(offset(plate, -2).sheets[0])).toEqual([0, 0, -2, 10, 5, -2]);
  });

  it("changes a cylinder wall's radius by the distance", () => {
    const pipe = keep(TestSheets.halfPipe(10, 20));
    expect(area(offset(pipe, 3).sheets[0])).toBeCloseTo(Math.PI * 13 * 20, 3);
    expect(area(offset(pipe, -3).sheets[0])).toBeCloseTo(Math.PI * 7 * 20, 3);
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

  it("answers the image of every face and rim edge of the source among the offset's own", () => {
    for (const sheet of [keep(TestSheets.tangentStrip(10)), keep(TestSheets.openBox(10, 10, 10))]) {
      const result = offset(sheet, -1);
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
