// The feature-statement target lists of the transform dialogs (mirror, rotate, translate, repeat, copy, boolean, colour).

import { validateSketchLoc, type SketchLoc } from '../locations.ts';

/** The statement's own target at `sourceIndex`, kept as written. */
export type KeptTarget = { kind: 'verbatim'; sourceIndex: number };

/** A statement picked anew as a target; `K` says what the dialog lets it be. */
export type PickedTarget<K extends string = 'feature'> = { kind: K; loc: SketchLoc };

/** One element of an edit's replacement target list. */
export type EditTarget<K extends string = 'feature'> = KeptTarget | PickedTarget<K>;

/**
 * The rule every dialog's target list follows: a bounded number of feature
 * statements addressed by source location, each named once.
 */
export class FeatureTargets {

  /**
   * A create request's targets: `min` (1 unless given) to `max` feature
   * statements, each once, all in one file. `action` words the size refusal
   * ("to mirror") and `feature` the one for targets of different files
   * ("the mirror targets live in different files").
   */
  static validate(
    raw: unknown,
    { min = 1, max, action, feature }: { min?: number; max: number; action: string; feature: string },
  ): SketchLoc[] | { error: string } {
    if (!Array.isArray(raw) || raw.length < min || raw.length > max) {
      return { error: `targets must be ${min}-${max} feature statements ${action}` };
    }
    const targets: SketchLoc[] = [];
    const seen = new Set<string>();
    for (const item of raw) {
      const loc = validateSketchLoc(item);
      if (!loc) {
        return { error: 'each target must be the {filePath, line} of a feature statement' };
      }
      if (targets.length > 0 && loc.filePath !== targets[0].filePath) {
        return { error: `the ${feature} targets live in different files` };
      }
      if (FeatureTargets.seenBefore(seen, loc)) {
        return { error: FeatureTargets.PICKED_TWICE };
      }
      targets.push(loc);
    }
    return targets;
  }

  /**
   * An edit request's replacement target list: the statement's own targets
   * kept by their place (`{kind: "verbatim", sourceIndex}`) and statements
   * picked anew (`{kind: "feature", filePath, line, column}`), `min` (1
   * unless given) to `max` of them, each once. `picked` lists the kinds a
   * new pick may have — a copy also takes `"connector"`.
   */
  static validateEdit<K extends string = 'feature'>(
    raw: unknown,
    { min = 1, max, picked = ['feature'] as unknown as readonly K[] }: { min?: number; max: number; picked?: readonly K[] },
  ): EditTarget<K>[] | { error: string } {
    if (!Array.isArray(raw) || raw.length < min || raw.length > max) {
      return { error: `targets must be ${min}-${max} kept or re-picked features` };
    }
    const targets: EditTarget<K>[] = [];
    const seenIndices = new Set<number>();
    const seenLocs = new Set<string>();
    for (const item of raw) {
      if (item?.kind === 'verbatim') {
        if (!Number.isInteger(item.sourceIndex) || item.sourceIndex < 0 || seenIndices.has(item.sourceIndex)) {
          return { error: 'each kept target must carry a distinct {sourceIndex} into the statement' };
        }
        seenIndices.add(item.sourceIndex);
        targets.push({ kind: 'verbatim', sourceIndex: item.sourceIndex });
      } else if (picked.includes(item?.kind)) {
        const loc = validateSketchLoc(item);
        if (!loc) {
          return { error: 'each re-picked target must be the {filePath, line} of a feature statement' };
        }
        if (FeatureTargets.seenBefore(seenLocs, loc)) {
          return { error: FeatureTargets.PICKED_TWICE };
        }
        targets.push({ kind: item.kind, loc });
      } else {
        const kinds = ['verbatim', ...picked].map(kind => `"${kind}"`).join('|');
        return { error: `each target must be {kind: ${kinds}, …}` };
      }
    }
    return targets;
  }

  private static readonly PICKED_TWICE = 'the same feature was picked twice — each target must be different';

  /** Whether `loc`'s statement is already in `seen`; it is from now on. */
  private static seenBefore(seen: Set<string>, loc: SketchLoc): boolean {
    const key = `${loc.filePath}:${loc.line}`;
    if (seen.has(key)) {
      return true;
    }
    seen.add(key);
    return false;
  }
}
