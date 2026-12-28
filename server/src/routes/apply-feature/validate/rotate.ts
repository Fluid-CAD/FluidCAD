// rotate request validation (create and edit).

import {
  validValueExpr,
  type FeatureStatementEditTarget,
  type ValueExpr,
} from '../../../apply-feature-edit/index.ts';
import type { SketchLoc } from '../locations.ts';
import { validateRevolveAxis, type RevolveAxisInput } from './revolve.ts';
import { AxisInputs } from '../axis-inputs.ts';
import { FeatureTargets } from './feature-targets.ts';
import type { StatementEditRequest } from './statement-edit.ts';

type RotateRequest = {
  /** The feature statements being turned, in argument order. */
  targets: SketchLoc[];
  /** The axis to rotate around — the revolve axis shapes. */
  axis: RevolveAxisInput;
  /** The rotation angle in degrees. */
  angle: ValueExpr;
  /** Keep the originals in place — the `true` third argument. */
  copy: boolean;
};

export const MAX_ROTATE_TARGETS = 16;

/**
 * The rotate request's shape: one or more target feature statements
 * addressed by their source locations, the rotation axis (a standard world
 * axis, an existing axis statement, or a picked edge — the revolve axis's
 * exact input), the angle in degrees, and the copy flag. The transform
 * sibling of {@link validateMirror} with an axis where the plane was.
 */
export function validateRotate(body: any): RotateRequest | { error: string } {
  const { targets, angle, copy } = body ?? {};
  const targetLocs = FeatureTargets.validate(targets, { max: MAX_ROTATE_TARGETS, action: 'to rotate', feature: 'rotate' });
  if ('error' in targetLocs) {
    return targetLocs;
  }
  const filePath = targetLocs[0].filePath;

  const axis = validateRevolveAxis(body?.axis);
  if ('error' in axis) {
    return axis;
  }
  if (AxisInputs.fileOf(axis) !== null && AxisInputs.fileOf(axis) !== filePath) {
    return { error: 'the axis and the targets live in different files' };
  }
  if (!validValueExpr(angle, { nonzero: true })) {
    return { error: 'angle must be a nonzero rotation angle in degrees' };
  }
  if (copy !== undefined && typeof copy !== 'boolean') {
    return { error: 'copy must be a boolean' };
  }
  return { targets: targetLocs, axis, angle, copy: copy === true };
}

/**
 * The rotate edit request's shape: the angle and copy flag (the dialog owns
 * both outright), the axis — keep, or any create-mode axis input, a picked
 * edge flipping `needsPicks` — and the optional target list mixing `verbatim`
 * keeps with re-picked features; an absent list keeps every statement target.
 */
export function validateRotateEdit(
  body: any,
  base: StatementEditRequest,
  edit: FeatureStatementEditTarget,
): StatementEditRequest | { error: string } {
  const { angle, copy } = body ?? {};
  if (!validValueExpr(angle, { nonzero: true })) {
    return { error: 'angle must be a nonzero rotation angle in degrees' };
  }
  if (copy !== undefined && typeof copy !== 'boolean') {
    return { error: 'copy must be a boolean' };
  }
  const result: StatementEditRequest = base;
  // The axis defaults to keep; the resolution pass rewrites it (and fills
  // the targets) from the request fields below once producers exist.
  edit.rotate = { axis: { kind: 'keep' }, angle, copy: copy === true };

  const raw = body?.axis;
  if (raw === undefined || raw === null || raw?.kind === 'keep') {
    result.rotateAxis = { kind: 'keep' };
  } else {
    const axis = validateRevolveAxis(raw);
    if ('error' in axis) {
      return axis;
    }
    if (axis.kind === 'edge') {
      result.needsPicks = true;
    }
    result.rotateAxis = axis;
  }

  if (body?.targets !== undefined && body?.targets !== null) {
    const targets = FeatureTargets.validateEdit(body.targets, { max: MAX_ROTATE_TARGETS });
    if ('error' in targets) {
      return targets;
    }
    result.rotateTargets = targets;
  }
  return result;
}
