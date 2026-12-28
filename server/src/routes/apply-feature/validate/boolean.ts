// boolean request validation (create and edit).

import type { BooleanKind, FeatureStatementEditTarget } from '../../../apply-feature-edit/index.ts';
import type { SketchLoc } from '../locations.ts';
import { FeatureTargets } from './feature-targets.ts';
import type { StatementEditRequest } from './statement-edit.ts';

type BooleanRequest = {
  kind: BooleanKind;
  /** The feature statements being combined, in argument order. */
  targets: SketchLoc[];
};

const MAX_BOOLEAN_TARGETS = 16;

/**
 * The boolean request's shape: the kind (fuse/subtract/common) plus the
 * target feature statements addressed by their source locations — a base
 * and a tool for subtract (exactly two, in that order), two or more for
 * fuse and common. No axes, values or picks — the whole statement is its
 * targets.
 */
export function validateBoolean(body: any): BooleanRequest | { error: string } {
  const { kind, targets } = body ?? {};
  if (kind !== 'fuse' && kind !== 'subtract' && kind !== 'common') {
    return { error: 'kind must be "fuse", "subtract" or "common"' };
  }
  // A list of the wrong size is refused for its size before a subtract counts its two.
  const sized = Array.isArray(targets) && targets.length >= 2 && targets.length <= MAX_BOOLEAN_TARGETS;
  if (sized && kind === 'subtract' && targets.length !== 2) {
    return { error: 'a subtract takes exactly a base and a tool solid' };
  }
  const targetLocs = FeatureTargets.validate(targets, { min: 2, max: MAX_BOOLEAN_TARGETS, action: 'to combine', feature: 'boolean' });
  if ('error' in targetLocs) {
    return targetLocs;
  }
  return { kind, targets: targetLocs };
}

export function validateBooleanEdit(
  body: any,
  base: StatementEditRequest,
  edit: FeatureStatementEditTarget,
): StatementEditRequest | { error: string } {
  const { kind } = body ?? {};
  if (kind !== 'fuse' && kind !== 'subtract' && kind !== 'common') {
    return { error: 'kind must be "fuse", "subtract" or "common"' };
  }
  const result: StatementEditRequest = base;
  edit.boolean = { kind };

  if (body?.targets !== undefined && body?.targets !== null) {
    const targets = FeatureTargets.validateEdit(body.targets, { max: MAX_BOOLEAN_TARGETS });
    if ('error' in targets) {
      return targets;
    }
    if (kind === 'subtract' && targets.length !== 2) {
      return { error: 'a subtract takes exactly a base and a tool solid' };
    }
    result.booleanTargets = targets;
  }
  return result;
}
