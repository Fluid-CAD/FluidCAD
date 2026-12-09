// A flange's picks — its edge and a target face: how each is synthesized and what its refusals say, for the create and the edit alike.

import type { ApplyFeatureEditSpec } from '../../apply-feature-edit/index.ts';
import type { SketchLoc } from './locations.ts';
import type { SynthesisKind } from './synthesis.ts';

/** The refusals of a flange's picks: more than one selector (a target), another file than the statement's, another file than the edited statement's. */
export const FLANGE_PICKS = {
  edges: {
    crossFile: 'the flange edges and their target come from different files',
    repicked: 'the re-picked edges live in a different file than the edited statement',
  },
  target: {
    multi: 'the flange target must be a single face selection',
    crossFile: 'the flange target and the edges come from different files',
    repicked: 'a re-picked target lives in a different file than the edited statement',
  },
} as const;

/** How a flange's picks become its statement's arguments. */
export class FlangePicks {
  /**
   * The synthesis kind of the edges: picked together, so a whole outline
   * (a double-click's bucket) is named by its accessor, each edge else by
   * its index in the accessor of the statement that made it.
   */
  static readonly EDGES = 'flange' satisfies SynthesisKind;

  /**
   * The synthesis kind of a target face: one face named on its own, as a
   * plane's base is.
   */
  static readonly TARGET = 'plane' satisfies SynthesisKind;

  /** A target plane statement as a producer, bound to its variable. */
  static planeProducer(
    loc: SketchLoc,
    merge: (producer: ApplyFeatureEditSpec['producers'][number]) => number,
  ): number {
    return merge({ line: loc.line, column: loc.column, featureType: 'plane', nameHint: 'p', bind: true });
  }
}
