import { describe, it, expect } from "vitest";
import { BuildError } from "../../../common/build-error.js";
import { HemSections, type HemSize } from "../../../oc/sheet-metal/hem-section.js";

const size = (over: Partial<HemSize>): HemSize => ({ type: 'closed', length: 8, gap: 0.1, radius: null, angle: 270, ...over });

function refusal(build: () => unknown): string {
  try {
    build();
  } catch (error) {
    expect(error).toBeInstanceOf(BuildError);
    return (error as BuildError).diagnostic;
  }
  throw new Error("expected a refusal");
}

describe("HemSections", () => {
  describe("the teardrop's turn", () => {
    it("matches the turn and flat worked by hand: r 1.5, gap 0.5, t 1, length 8", () => {
      // By hand: the flat's end corner lies X = 8 − 1.5 − 1 = 5.5 behind the bend's
      // start and 0.5 above the wall; from the curl's centre (0, 1.5) that is
      // R = √(5.5² + 1²) = √31.25 = 5.59017. β = atan(1 / 5.5) = 10.3048°,
      // asin(1.5 / 5.59017) = 15.5648°, so α = 25.8697°; the flat is the tangent,
      // √(31.25 − 1.5²) = √29 = 5.38516.
      const { turn, flat } = HemSections.teardrop(1.5, 0.5, 8, 1, 'mm');
      expect(turn).toBeCloseTo(25.8697, 3);
      expect(flat).toBeCloseTo(Math.sqrt(29), 9);
    });

    it("ends its flat on the point the length and gap name, tangent to the curl", () => {
      // The curl's inside face at turn φ is (r·sin φ, r − r·cos φ), heading (cos φ, sin φ):
      // past 180° by α it heads back and down; `flat` along it reaches (r + t − length, gap).
      for (const [radius, gap, length, thickness] of [[1.5, 0.5, 8, 1], [2, 0.1, 8, 2], [3, 5, 20, 1.5], [1, 0.01, 3.2, 1]]) {
        const { turn, flat } = HemSections.teardrop(radius, gap, length, thickness, 'mm');
        const phi = (180 + turn) * Math.PI / 180;
        const x = radius * Math.sin(phi) + flat * Math.cos(phi);
        const z = radius - radius * Math.cos(phi) + flat * Math.sin(phi);
        expect(x).toBeCloseTo(radius + thickness - length, 9);
        expect(z).toBeCloseTo(gap, 9);
        expect(turn).toBeGreaterThan(0);
        expect(turn).toBeLessThan(90);
      }
    });

    it("runs level at a gap of twice the radius and upright at a length of 2r + t: refused there", () => {
      expect(refusal(() => HemSections.teardrop(1.5, 3, 8, 1, 'mm')))
        .toBe("The teardrop does not close with this radius and gap: use a gap under 3 mm.");
      expect(refusal(() => HemSections.teardrop(1.5, 0.5, 4, 1, 'mm')))
        .toBe("The teardrop does not close with this radius and length: use a length over 4 mm.");
      // Just inside both: it closes, nearly level and nearly upright.
      expect(HemSections.teardrop(1.5, 2.99, 8, 1, 'mm').turn).toBeLessThan(1);
      expect(HemSections.teardrop(1.5, 0.5, 4.01, 1, 'mm').turn).toBeGreaterThan(80);
    });
  });

  describe("the section", () => {
    it("closed and open: a 180° bend round half the gap, then the rest of the length", () => {
      expect(HemSections.section(size({ length: 6, gap: 0.1 }), 2, 'mm')).toEqual({
        runs: [{ bend: 180, radius: 0.05 }, { wall: 6 - 2.05 }], radius: 0.05, angle: 180, flat: 6 - 2.05,
      });
      expect(HemSections.section(size({ type: 'open', length: 8, gap: 1 }), 2, 'mm')).toMatchObject({
        runs: [{ bend: 180, radius: 0.5 }, { wall: 5.5 }], flat: 5.5,
      });
    });

    it("teardrop: one bend through 180° + α, then the flat", () => {
      const section = HemSections.section(size({ type: 'teardrop', length: 8, gap: 0.5, radius: 1.5 }), 1, 'mm');
      expect(section.angle).toBeCloseTo(205.8697, 3);
      expect(section.runs).toEqual([{ bend: section.angle, radius: 1.5 }, { wall: section.flat }]);
    });

    it("rolled: one bend through the angle and no flat, short of the wall", () => {
      expect(HemSections.section(size({ type: 'rolled', length: null, radius: 2, angle: 270 }), 2, 'mm')).toEqual({
        runs: [{ bend: 270, radius: 2 }], radius: 2, angle: 270, flat: 0,
      });
      // r = t: the outside, 2t from a centre t above the wall, reaches it at 360° − 60° = 300°.
      expect(HemSections.rollLimit(1, 1)).toBeCloseTo(300, 9);
      expect(HemSections.section(size({ type: 'rolled', length: null, radius: 1, angle: 299 }), 1, 'mm').angle).toBe(299);
      expect(refusal(() => HemSections.section(size({ type: 'rolled', length: null, radius: 1, angle: 300 }), 1, 'mm')))
        .toBe("The roll runs into its wall at 300°: use an angle under 300°.");
      expect(refusal(() => HemSections.section(size({ type: 'rolled', length: null, radius: 1, angle: 180 }), 1, 'mm')))
        .toBe("hem: a roll turns more than 180° and less than 360°; got 180.");
    });

    it("starts the bend one outside radius in for inside, on the edge for outside", () => {
      expect(HemSections.start('inside', 0.05, 2)).toBeCloseTo(-2.05, 12);
      expect(HemSections.start('outside', 0.05, 2)).toBe(0);
    });

    it("refuses in the plan's words", () => {
      expect(refusal(() => HemSections.section(size({ gap: 0 }), 2, 'mm'))).toBe("The gap must be larger than 0.");
      expect(refusal(() => HemSections.section(size({ type: 'rolled', length: null }), 2, 'mm'))).toBe("A rolled hem needs a radius.");
      expect(refusal(() => HemSections.section(size({ type: 'teardrop' }), 2, 'mm'))).toBe("A teardrop hem needs a radius.");
      expect(refusal(() => HemSections.section(size({ length: 2 }), 2, 'mm')))
        .toBe("The hem is shorter than its fold (2.05 mm): use a length over 2.05 mm.");
    });
  });
});
