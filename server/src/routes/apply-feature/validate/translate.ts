// translate request validation (create and edit).

import {
  validTranslation,
  type FeatureStatementEditTarget,
  type TranslationSpec,
} from '../../../apply-feature-edit/index.ts';
import type { SketchLoc } from '../locations.ts';
import { FeatureTargets } from './feature-targets.ts';
import type { StatementEditRequest } from './statement-edit.ts';

type TranslateRequest = {
  /** The feature statements being moved, in argument order. */
  targets: SketchLoc[];
  /** The distance along X, Y and Z. */
  translation: TranslationSpec;
  /** Keep the originals in place — the `true` after the distances. */
  copy: boolean;
};

export const MAX_TRANSLATE_TARGETS = 16;

const TRANSLATION_ERROR = 'translation must be [x, y, z] distances that are not all zero';

/**
 * The translate request's shape: one or more target feature statements
 * addressed by their source locations, the distances along X, Y and Z, and
 * the copy flag. The rotate's transform sibling with distances where the
 * axis and angle were — nothing to pick but the solids.
 */
export function validateTranslate(body: any): TranslateRequest | { error: string } {
  const { targets, translation, copy } = body ?? {};
  const targetLocs = FeatureTargets.validate(targets, { max: MAX_TRANSLATE_TARGETS, action: 'to translate', feature: 'translate' });
  if ('error' in targetLocs) {
    return targetLocs;
  }
  if (!validTranslation(translation)) {
    return { error: TRANSLATION_ERROR };
  }
  if (copy !== undefined && typeof copy !== 'boolean') {
    return { error: 'copy must be a boolean' };
  }
  return { targets: targetLocs, translation, copy: copy === true };
}

/**
 * The translate edit request's shape: the distances and copy flag (the dialog
 * owns both outright) and the optional target list mixing `verbatim` keeps
 * with re-picked features; an absent list keeps every statement target.
 */
export function validateTranslateEdit(
  body: any,
  base: StatementEditRequest,
  edit: FeatureStatementEditTarget,
): StatementEditRequest | { error: string } {
  const { translation, copy } = body ?? {};
  if (!validTranslation(translation)) {
    return { error: TRANSLATION_ERROR };
  }
  if (copy !== undefined && typeof copy !== 'boolean') {
    return { error: 'copy must be a boolean' };
  }
  const result: StatementEditRequest = base;
  // The resolution pass fills the targets from the request field below once
  // producers exist.
  edit.translate = { translation, copy: copy === true };

  if (body?.targets !== undefined && body?.targets !== null) {
    const targets = FeatureTargets.validateEdit(body.targets, { max: MAX_TRANSLATE_TARGETS });
    if ('error' in targets) {
      return targets;
    }
    result.translateTargets = targets;
  }
  return result;
}
