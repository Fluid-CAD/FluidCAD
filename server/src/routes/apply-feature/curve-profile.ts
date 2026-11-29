// A profile given as curves: the request's picks, and the arguments they come to.

import { COMPOSITE_CURVE_FEATURE, type OperandEditPick, type OperandPick } from '../../apply-feature-edit/index.ts';
import { OperandInputs, type OperandEditInput, type OperandInput } from './operand-inputs.ts';
import type { Pick } from './picks.ts';
import type { makeSelectorSynthesizer } from './synthesis.ts';

/** The producer list an arm builds and the merge that folds a statement into it once (see `makeProducerMerger`). */
type ProducerMerger = Parameters<typeof OperandInputs.resolve>[2];

/**
 * The profile of a surface when it is no one sketch: curves picked whole —
 * a sketch among them — and edges of bodies, as many as the dialog's row
 * holds: what a profile feature in surface mode sweeps without filling
 * (extrude, and revolve, sweep and loft as each gains it). On the wire it
 * is the picks of a curve operand's row, read and resolved by the layer
 * every tool that takes curves shares (`OperandInputs`); in the statement
 * each whole curve is an argument of its own and the edges are the
 * selectors the engine writes them as, after the feature's own arguments.
 * The engine reads the curves of them all as one profile.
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

  /**
   * Reads `raw` as the profile's picks: a non-empty list, each a sketch or
   * a curve whole by its statement's call site, or an edge of a body by its
   * viewport address. The refusal names {@link FIELD}.
   */
  static validate(raw: unknown): OperandInput[] | { error: string } {
    return OperandInputs.validate(raw, 'curve', CurveProfile.FIELD);
  }

  /**
   * {@link validate} for an edit, whose list also names the arguments of
   * the statement it keeps as written (`{kind: "verbatim", sourceIndex}`),
   * each in the place it is to stand.
   */
  static validateEdit(raw: unknown): OperandEditInput[] | { error: string } {
    return OperandInputs.validateEdit(raw, 'curve', CurveProfile.FIELD);
  }

  /**
   * The picks the profile is written from, in pick order: each whole curve
   * bound as a producer of `merger`, the selector parts `synthesize` makes
   * of the edges together standing where the first edge was picked, and an
   * argument an edit keeps left as it is. Null once the request is
   * refused by `synthesize`, which answers its own refusals.
   */
  static resolve(
    inputs: OperandEditInput[],
    merger: ProducerMerger,
    synthesize: (edges: Pick[]) => Promise<number[] | null> | number[] | null,
  ): Promise<OperandEditPick[] | null> {
    return OperandInputs.resolveElements(inputs, 'curve', merger, synthesize);
  }

  /**
   * A create arm's profile picks resolved ({@link resolve}): the edges
   * synthesized together by the arm's `synthesis`, which they must share a
   * file with ({@link CROSS_FILE}). Null once the request is refused.
   */
  static async resolveCreated(
    inputs: OperandInput[],
    merger: ProducerMerger,
    synthesis: ReturnType<typeof makeSelectorSynthesizer>,
  ): Promise<OperandPick[] | null> {
    // No kept argument goes in, so none comes out.
    return await CurveProfile.resolve(
      inputs,
      merger,
      async edges => (await synthesis.synthesize(edges, CurveProfile.SYNTHESIS, { crossFile: CurveProfile.CROSS_FILE }))?.parts ?? null,
    ) as OperandPick[] | null;
  }
}
