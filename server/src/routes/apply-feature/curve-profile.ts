// A profile given as curves: the request's picks, and the one argument they come to.

import type { Response } from 'express';
import { COMPOSITE_CURVE_FEATURE, type OperandPick } from '../../apply-feature-edit/index.ts';
import { OperandInputs, type OperandInput } from './operand-inputs.ts';
import type { Pick } from './picks.ts';
import type { makeSelectorSynthesizer } from './synthesis.ts';

/** The producer list an arm builds and the merge that folds a statement into it once (see `makeProducerMerger`). */
type ProducerMerger = Parameters<typeof OperandInputs.resolve>[2];

/**
 * The profile of a surface when it is no sketch: one curve picked whole, or
 * edges of a body — what a profile feature in surface mode sweeps without
 * filling (extrude, and revolve, sweep and loft as each gains it). On the
 * wire it is the picks of a curve operand's row, read and resolved by the
 * layer every tool that takes curves shares (`OperandInputs`); in the
 * statement it is ONE argument, so the picks must come to one expression: a
 * curve's variable, or the one selector the engine writes the edges as.
 */
export class CurveProfile {
  /**
   * The synthesis kind the picked edges are written by: the engine's kind
   * for a curve operand's edges — edges of a solid or a surface, the picks
   * of one call merged into as few selectors as name them.
   */
  static readonly SYNTHESIS = COMPOSITE_CURVE_FEATURE;

  /** The field the picks travel in — `profile: {mode: "curves", picks}` — as a refusal names it. */
  static readonly FIELD = 'profile.picks';

  /** The refusal of picked edges whose statements live in another file than the rest of the feature's inputs. */
  static readonly CROSS_FILE = 'the profile picks come from different files';

  /** The refusal of picks that are not one argument: two curves, a curve and edges, or edges no one selector names. */
  static readonly SEVERAL = 'the profile must be one curve or one selection of edges — join several with a composite curve first';

  /**
   * Reads `raw` as the profile's picks: a non-empty list, each a sketch or
   * a curve whole by its statement's call site, or an edge of a body by its
   * viewport address. The refusal names {@link FIELD}.
   */
  static validate(raw: unknown): OperandInput[] | { error: string } {
    return OperandInputs.validate(raw, 'curve', CurveProfile.FIELD);
  }

  /**
   * The one pick the profile is written from: a whole curve bound as a
   * producer of `merger`, or the selector part `synthesize` makes of the
   * edges together. Null once the request is refused — by `synthesize`,
   * which answers its own refusals, or through `refuse` when the picks come
   * to more than one argument.
   */
  static async resolve(
    inputs: OperandInput[],
    merger: ProducerMerger,
    synthesize: (edges: Pick[]) => Promise<number[] | null> | number[] | null,
    refuse: (reason: string) => void,
  ): Promise<OperandPick | null> {
    const picks = await OperandInputs.resolve(inputs, 'curve', merger, synthesize);
    if (!picks) {
      return null;
    }
    if (picks.length !== 1) {
      refuse(CurveProfile.SEVERAL);
      return null;
    }
    return picks[0];
  }

  /**
   * A create arm's profile picks resolved ({@link resolve}): the edges
   * synthesized together by the arm's `synthesis`, which they must share a
   * file with ({@link CROSS_FILE}), and picks that come to more than one
   * argument refused on `res`. Null once the request is refused.
   */
  static resolveCreated(
    inputs: OperandInput[],
    merger: ProducerMerger,
    synthesis: ReturnType<typeof makeSelectorSynthesizer>,
    res: Response,
  ): Promise<OperandPick | null> {
    return CurveProfile.resolve(
      inputs,
      merger,
      async edges => (await synthesis.synthesize(edges, CurveProfile.SYNTHESIS, { crossFile: CurveProfile.CROSS_FILE }))?.parts ?? null,
      reason => {
        res.status(422).json({ success: false, reason });
      },
    );
  }
}
