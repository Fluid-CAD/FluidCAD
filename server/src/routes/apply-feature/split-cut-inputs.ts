// A split's surface or curve cut on the wire: read off a request, typed by what it picks, and come to the one pick the statement writes.

import type { CurvePick, FeatureCallees, OperandPick } from '../../apply-feature-edit/index.ts';
import { OperandInputs, type OperandInput } from './operand-inputs.ts';

/** The request field the cut row rides in, as its refusals name it. */
const SLOT = 'cut';

/** The picks that make the cut a curve's: a lone edge, or the edges of one curve. */
const EDGE_PICKS: readonly unknown[] = ['edge', 'edges'];

/**
 * A split's cut when it is a surface or a curve — the `cut` field beside
 * the `plane` field a plane or a sketched edge rides in — as the dialog's
 * cut row holds it and the preview takes it (`GhostOperandRef`, the column
 * aside): one whole object by its statement's call site (a surface, a
 * curve, a sketch), or faces or edges of one body by their viewport
 * addresses — one curve of a curve object as its edges (`EdgesInput`). A
 * split names one object as its cut, so the row comes to one
 * pick: the object's variable, or the one selector its faces or edges
 * synthesize into — a root argument of the split, so a `select(…)` runs
 * ahead of it where it is written.
 */
export class SplitCutInputs {
  /** The refusal of picks that do not come to one object: faces of two bodies, edges of a solid and a surface. */
  static readonly NOT_ONE = 'split: the cut is one surface or one curve — pick it whole, or faces or edges of one body';

  /**
   * Reads `raw` as the cut row: a non-empty list of picks — one statement on
   * its own, or faces alone, or edges alone. A sketched edge is no pick of
   * this row: written as the cut it sweeps a sheet, the `plane` field's
   * seed (`{kind: "sketchEdge"}`).
   */
  static validate(raw: unknown): OperandInput[] | { error: string } {
    const kinds = Array.isArray(raw) ? raw.map(pick => (pick as { kind?: unknown } | null)?.kind) : [];
    if (kinds.includes('sketch-entity')) {
      return { error: `${SLOT} takes a surface or a curve, or faces or edges — a sketched edge is the plane {kind: "sketchEdge"}` };
    }
    const inputs = OperandInputs.validate(raw, kinds.some(kind => EDGE_PICKS.includes(kind)) ? 'curve' : 'surface', SLOT);
    if ('error' in inputs) {
      return inputs;
    }
    if (inputs.length > 1 && inputs.some(input => input.kind === 'statement')) {
      return { error: `${SLOT} holds one surface or curve whole, or faces or edges of one body — not several objects` };
    }
    return inputs;
  }

  /**
   * What the cut's picks are as an operand row: edges a curve, faces a
   * surface, a statement what the rendered scene says it left (`callees`
   * read over it) — a curve alone a curve, anything else a surface, which
   * binds any feature statement where the scene has no answer.
   */
  static kindOf(inputs: readonly OperandInput[], callees: FeatureCallees): 'curve' | 'surface' {
    const [first] = inputs;
    if (first?.kind === 'statement') {
      const product = callees.product(first);
      return product?.curve && !product.surface ? 'curve' : 'surface';
    }
    return EDGE_PICKS.includes(first?.kind) ? 'curve' : 'surface';
  }

  /** The one pick the cut row resolved to, or the refusal of picks that came to several. */
  static one(picks: readonly CurvePick[]): OperandPick | { error: string } {
    const [pick] = picks;
    return picks.length === 1 && (pick.kind === 'producer' || pick.kind === 'selector')
      ? pick
      : { error: SplitCutInputs.NOT_ONE };
  }
}
