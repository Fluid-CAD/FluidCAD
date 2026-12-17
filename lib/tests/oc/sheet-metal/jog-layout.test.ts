import { describe, it, expect } from "vitest";
import { JogLayouts, type JogInput, type JogLayout } from "../../../oc/sheet-metal/jog-layout.js";
import { BendMath } from "../../../oc/sheet-metal/bend-math.js";

describe("JogLayouts", () => {
  // Two bends of 2 mm sheet round an inside radius of 2, K-factor 0.45.
  const base: Omit<JogInput, 'offset' | 'measure' | 'angle'> = { radius: 2, thickness: 2, kFactor: 0.45 };
  const layoutOf = (input: Pick<JogInput, 'offset' | 'measure' | 'angle'>): JogLayout => {
    const layout = JogLayouts.of({ ...base, ...input });
    if ('tooSmall' in layout) {
      throw new Error(`too small: ${layout.tooSmall}`);
    }
    return layout;
  };

  it("at 90° the bends alone rise 2r + t: the smallest offset is that, less a thickness inside, plus one overall", () => {
    expect(JogLayouts.minimum('inside', 90, 2, 2)).toBeCloseTo(4, 12);
    expect(JogLayouts.minimum('outside', 90, 2, 2)).toBeCloseTo(6, 12);
    expect(JogLayouts.minimum('overall', 90, 2, 2)).toBeCloseTo(8, 12);
  });

  it("a 90° jog of 10 inside: the sheet rises 12, the middle wall is 12 − 6 long and stands square, nothing reaches along", () => {
    const layout = layoutOf({ offset: 10, measure: 'inside', angle: 90 });
    const ba = BendMath.allowance(90, 2, 0.45, 2);
    expect(layout.allowance).toBeCloseTo(ba, 12);
    expect(layout.rise).toBeCloseTo(12, 12);
    expect(layout.middle).toBeCloseTo(6, 12);
    expect(layout.strips[0][0]).toBeCloseTo(-ba / 2, 12);
    expect(layout.strips[0][1]).toBeCloseTo(ba / 2, 12);
    expect(layout.strips[1][0]).toBeCloseTo(ba / 2 + 6, 12);
    expect(layout.strips[1][1]).toBeCloseTo(3 * ba / 2 + 6, 12);
    expect(layout.developed).toBeCloseTo(2 * ba + 6, 12);
    // Folded square, the two bends reach 2r + t along the wall and the middle wall nothing.
    expect(layout.projected).toBeCloseTo(6, 12);
    expect(layout.added).toBeCloseTo(2 * ba + 6 - 6, 12);
  });

  it("the three measures of one jog differ by a thickness each", () => {
    const inside = layoutOf({ offset: 10, measure: 'inside', angle: 90 });
    const outside = layoutOf({ offset: 12, measure: 'outside', angle: 90 });
    const overall = layoutOf({ offset: 14, measure: 'overall', angle: 90 });
    for (const layout of [outside, overall]) {
      expect(layout.rise).toBeCloseTo(inside.rise, 12);
      expect(layout.middle).toBeCloseTo(inside.middle, 12);
      expect(layout.added).toBeCloseTo(inside.added, 12);
    }
  });

  it("a 45° jog: the bends rise (2r + t)(1 − cos 45°), the middle wall the rest over sin 45°", () => {
    const layout = layoutOf({ offset: 5, measure: 'outside', angle: 45 });
    const s = Math.SQRT1_2;
    const lift = 6 * (1 - s);
    expect(layout.minimum).toBeCloseTo(lift, 12);
    expect(layout.middle).toBeCloseTo((5 - lift) / s, 12);
    expect(layout.projected).toBeCloseTo(6 * s + layout.middle * s, 12);
    const ba = BendMath.allowance(45, 2, 0.45, 2);
    expect(layout.developed).toBeCloseTo(2 * ba + layout.middle, 12);
    expect(layout.added).toBeCloseTo(layout.developed - layout.projected, 12);
    expect(layout.added).toBeGreaterThan(0);
  });

  it("refuses an offset the two bends leave no middle wall for, naming the smallest", () => {
    for (const offset of [4, 3.9]) {
      const refused = JogLayouts.of({ ...base, offset, measure: 'inside', angle: 90 });
      expect('tooSmall' in refused && refused.tooSmall).toBeCloseTo(4, 12);
    }
    const above = JogLayouts.of({ ...base, offset: 4.01, measure: 'inside', angle: 90 });
    expect('tooSmall' in above).toBe(false);
    if (!('tooSmall' in above)) {
      expect(above.middle).toBeCloseTo(0.01, 12);
    }
  });

  it("a shallow jog measured inside has no smallest offset above 0: the bends alone rise less than a thickness", () => {
    // 20°: the two bends lift (2r + t)(1 − cos 20°) ≈ 0.36, under the 2 of the thickness.
    expect(JogLayouts.minimum('inside', 20, 2, 2)).toBe(0);
    const layout = layoutOf({ offset: 0.1, measure: 'inside', angle: 20 });
    expect(layout.rise).toBeCloseTo(2.1, 12);
  });

  it("a shallow jog with a K-factor under 0.5 reaches further along folded than flat: the flat would be shorter", () => {
    const layout = JogLayouts.of({ offset: 0.5, measure: 'outside', angle: 20, radius: 2, thickness: 2, kFactor: 0.3 });
    if ('tooSmall' in layout) {
      throw new Error("too small");
    }
    expect(layout.added).toBeLessThan(0);
  });
});
