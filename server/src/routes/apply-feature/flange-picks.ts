// A flange's picks — its edge and a target face: how each is synthesized and what its refusals say, for the create and the edit alike.

import type { ApplyFeatureEditSpec } from '../../apply-feature-edit/index.ts';
import type { SketchLoc } from './locations.ts';
import type { SynthesisKind } from './synthesis.ts';

/** The refusals of each of a flange's picks: more than one selector, another file than the statement's, another file than the edited statement's. */
export const FLANGE_PICKS = {
  edge: {
    multi: 'the flange edge must be a single edge or face selection',
    crossFile: 'the flange edge and its target come from different files',
    repicked: 'a re-picked edge lives in a different file than the edited statement',
  },
  target: {
    multi: 'the flange target must be a single face selection',
    crossFile: 'the flange target and the edge come from different files',
    repicked: 'a re-picked target lives in a different file than the edited statement',
  },
} as const;

/** How a flange's picks become its statement's arguments. */
export class FlangePicks {
  /**
   * The synthesis kind of both picks: each is one edge or one face named
   * on its own, as a plane's base is, by the accessor of the statement
   * that made it.
   */
  static readonly SYNTHESIS: SynthesisKind = 'plane';

  /** A target plane statement as a producer, bound to its variable. */
  static planeProducer(
    loc: SketchLoc,
    merge: (producer: ApplyFeatureEditSpec['producers'][number]) => number,
  ): number {
    return merge({ line: loc.line, column: loc.column, featureType: 'plane', nameHint: 'p', bind: true });
  }
}
