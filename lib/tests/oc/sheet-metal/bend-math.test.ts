import { describe, it, expect } from "vitest";
import { BendMath } from "../../../oc/sheet-metal/bend-math.js";

describe("BendMath", () => {
  // A 90° bend of 2 mm sheet round an inside radius of 2, K-factor 0.45.
  const bend = [90, 2, 0.45, 2] as const;

  it("gives the arc of the neutral layer as the allowance", () => {
    expect(BendMath.allowance(...bend)).toBeCloseTo((Math.PI / 2) * 2.9, 12);
    expect(BendMath.allowance(...bend)).toBeCloseTo(4.555, 3);
  });

  it("gives the outside setback: (radius + thickness) × tan(angle / 2)", () => {
    expect(BendMath.setback(90, 2, 2)).toBeCloseTo(4, 12);
    expect(BendMath.setback(60, 1, 2)).toBeCloseTo(3 * Math.tan(Math.PI / 6), 12);
  });

  it("gives twice the setback less the allowance as the deduction", () => {
    expect(BendMath.deduction(...bend)).toBeCloseTo(3.445, 3);
    expect(BendMath.deduction(...bend)).toBeCloseTo(8 - (Math.PI / 2) * 2.9, 12);
  });

  it("gives the flat length of two legs measured to the outside corner", () => {
    // 30 and 20 to the outside corner: flats of 26 and 16 plus the allowance.
    expect(BendMath.flatLength(30, 20, ...bend)).toBeCloseTo(26 + 16 + (Math.PI / 2) * 2.9, 12);
  });

  it("follows the K-factor from the inside face to the outside face", () => {
    expect(BendMath.allowance(90, 2, 0, 2)).toBeCloseTo((Math.PI / 2) * 2, 12);
    expect(BendMath.allowance(90, 2, 1, 2)).toBeCloseTo((Math.PI / 2) * 4, 12);
  });

  it("has no length for a flat bend and a full arc for a fold back", () => {
    expect(BendMath.allowance(0, 2, 0.45, 2)).toBe(0);
    expect(BendMath.setback(0, 2, 2)).toBe(0);
    expect(BendMath.allowance(180, 2, 0.45, 2)).toBeCloseTo(Math.PI * 2.9, 12);
  });

  it("refuses a setback at 180°, where the walls never meet", () => {
    expect(() => BendMath.setback(180, 2, 2)).toThrow(/under 180°/);
    expect(() => BendMath.deduction(180, 2, 0.45, 2)).toThrow(/under 180°/);
  });

  it("refuses values no bend has", () => {
    expect(() => BendMath.allowance(-1, 2, 0.45, 2)).toThrow(/angle/);
    expect(() => BendMath.allowance(90, -1, 0.45, 2)).toThrow(/radius/);
    expect(() => BendMath.allowance(90, 2, 0.45, 0)).toThrow(/thickness/);
    expect(() => BendMath.allowance(Number.NaN, 2, 0.45, 2)).toThrow(/angle/);
  });
});
