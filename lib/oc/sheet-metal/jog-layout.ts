import { BendMath } from "./bend-math.js";
import { mmTol } from "../../units/tolerance.js";

/**
 * What a jog's offset is measured between, seen across the step: the two
 * skins that face each other (the fixed wall's skin on the side the step
 * rises to and the far wall's skin looking back at it), the two skins on
 * the same side of the sheet (how far the sheet itself moves), or the two
 * outermost skins.
 */
export type JogMeasure = 'inside' | 'outside' | 'overall';

/** The numbers a jog is laid out from: the statement's offset, how it is measured, and the bends' numbers. */
export type JogInput = {
  offset: number;
  measure: JogMeasure;
  /** Both bends turn by it, in degrees: more than 0, at most 90. */
  angle: number;
  /** The inside radius of both bends. */
  radius: number;
  thickness: number;
  kFactor: number;
};

/**
 * A jog laid out in the flat, along the wall square to its line, measured
 * from the line towards the side that moves: the first bend's strip
 * centred on the line (the bend's default alignment), the middle wall, the
 * second bend's strip, then the far wall. Lengths are in the input's unit.
 */
export type JogLayout = {
  /** Each bend's flat width: its allowance. */
  allowance: number;
  /** How far the far wall moves square to the sheet: every skin of it, the same. */
  rise: number;
  /** The middle wall's length, flat and folded alike. */
  middle: number;
  /** The smallest offset this measure, radius and angle take: the two bends with no middle wall between them. */
  minimum: number;
  /** Where each bend's strip lies in the flat, from the line towards the side that moves. */
  strips: [[number, number], [number, number]];
  /** From the first bend's start to the second bend's end, flat: two allowances and the middle wall. */
  developed: number;
  /** The same stretch seen square to the walls once folded. */
  projected: number;
  /**
   * How much longer the flat must be for the far wall to keep its place
   * seen square to the walls: `developed − projected`. Negative where the
   * bends' outside reaches further than their neutral layer (shallow
   * jogs with a K-factor under 0.5): the flat is shorter then.
   */
  added: number;
};

/**
 * The arithmetic of a jog: two bends of the same radius and angle, turning
 * opposite ways, with a middle wall between them, so the far wall ends up
 * parallel to the fixed one and shifted square to it by the offset.
 *
 * Seen across the step, the sheet's skins on one side move by the same
 * `rise`: each bend lifts its own skin by its radius × (1 − cos θ) — the
 * first bend's inside skin by r, the second's outside by r + t, and the
 * other skin the other way round — and the middle wall by its length ×
 * sin θ. So `rise = (2r + t)(1 − cos θ) + m·sin θ`, the same for both
 * skins. The offset is that rise less a thickness measured between the
 * facing skins (`inside`), the rise itself (`outside`), or the rise plus a
 * thickness between the outermost ones (`overall`).
 *
 * In the flat each bend is its allowance wide (`BendMath.allowance`), the
 * middle wall its length; folded, the stretch reaches `(2r + t)·sin θ +
 * m·cos θ` along the wall. Nothing here reads the kernel.
 */
export class JogLayouts {
  static readonly MEASURES: readonly JogMeasure[] = ['inside', 'outside', 'overall'];

  /**
   * The shortest middle wall a jog builds with, 1 µm in the active unit:
   * below it the two bends would share their cut.
   */
  static middleMin(): number {
    return mmTol(1e-3);
  }

  /** The layout of `input`, or the refusal's minimum when the offset is too small for the two bends. */
  static of(input: JogInput): JogLayout | { tooSmall: number } {
    const { offset, measure, angle, radius, thickness, kFactor } = input;
    const theta = angle * Math.PI / 180;
    const sin = Math.sin(theta);
    const cos = Math.cos(theta);
    const lift = (2 * radius + thickness) * (1 - cos);
    const minimum = JogLayouts.minimum(measure, angle, radius, thickness);
    const rise = offset + JogLayouts.skinsBetween(measure) * thickness;
    const middle = (rise - lift) / sin;
    if (!(middle >= JogLayouts.middleMin())) {
      return { tooSmall: minimum };
    }
    const allowance = BendMath.allowance(angle, radius, kFactor, thickness);
    const first: [number, number] = [-allowance / 2, allowance / 2];
    const second: [number, number] = [first[1] + middle, first[1] + middle + allowance];
    const developed = 2 * allowance + middle;
    const projected = (2 * radius + thickness) * sin + middle * cos;
    return {
      allowance,
      rise,
      middle,
      minimum,
      strips: [first, second],
      developed,
      projected,
      added: developed - projected,
    };
  }

  /**
   * The smallest offset of `measure` two bends of this radius and angle
   * leave room for: the rise of the two bends alone, measured as the
   * statement measures. Never below 0.
   */
  static minimum(measure: JogMeasure, angle: number, radius: number, thickness: number): number {
    const lift = (2 * radius + thickness) * (1 - Math.cos(angle * Math.PI / 180));
    return Math.max(0, lift - JogLayouts.skinsBetween(measure) * thickness);
  }

  /** The thicknesses between the rise and the offset: the offset is the rise less one (inside), the rise (outside), the rise plus one (overall). */
  private static skinsBetween(measure: JogMeasure): number {
    return measure === 'inside' ? 1 : measure === 'overall' ? -1 : 0;
  }
}
