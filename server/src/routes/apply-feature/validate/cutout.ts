// cut-out request validation (create and edit).

import { CUTOUT_EXTENT, CUTOUT_THROUGH, type CutoutOptions } from '../../../apply-feature-edit/index.ts';
import { validateScopeLocs, validateSketchLoc, type SketchLoc } from '../locations.ts';
import { isKeepSlot, isSketchProfileFeature } from './common.ts';

/**
 * The cut-out request: its profile sketch, the solids its removal is
 * scoped to — none cuts every sheet metal part the profile meets — and its
 * options, each absent for the default.
 */
export type CutoutRequest = CutoutOptions & {
  profile: SketchLoc;
  /** Solid statements the removal is scoped to; empty writes no `.scope(…)`. */
  scope: SketchLoc[];
};

/**
 * An edit of a cut-out: every option restated; the profile absent (or
 * `keep`) to keep the statement's own, else another sketch. The scope
 * rides the edit request's shared `scope` field.
 */
export type CutoutEditRequest = CutoutOptions & {
  profile?: SketchLoc;
};

/** Validate the option fields both cut-out requests carry: absent reads as the default. */
export function validateCutoutOptions(body: any): CutoutOptions | { error: string } {
  const extent = CUTOUT_EXTENT.fromRequest(body?.extent);
  if ('error' in extent) {
    return extent;
  }
  const through = CUTOUT_THROUGH.fromRequest(body?.through);
  if ('error' in through) {
    return through;
  }
  return { extent: extent.value, through: through.value };
}

/** The profile sketch a request names, or the refusal. */
function validateProfile(raw: any): SketchLoc | { error: string } {
  const loc = validateSketchLoc(raw);
  if (!loc || !isSketchProfileFeature(raw?.feature)) {
    return {
      error: raw?.mode === 'face'
        ? 'a cut-out is cut from a sketch, not from a face: profile must be {filePath, line} of the sketch — draw the sketch on the face instead'
        : 'profile must be {filePath, line} of the sketch holding the closed profile',
    };
  }
  return loc;
}

export function validateCutout(body: any): CutoutRequest | { error: string } {
  const profile = validateProfile(body?.profile);
  if ('error' in profile) {
    return profile;
  }
  const options = validateCutoutOptions(body);
  if ('error' in options) {
    return options;
  }
  const scope = validateScopeLocs(body);
  if ('error' in scope) {
    return scope;
  }
  return { ...options, profile, scope: scope.scope };
}

/** An edit's fields: the options as a create sends them; the profile `keep` or absent to keep the statement's own. */
export function validateCutoutEdit(body: any): CutoutEditRequest | { error: string } {
  const options = validateCutoutOptions(body);
  if ('error' in options) {
    return options;
  }
  if (isKeepSlot(body?.profile)) {
    return options;
  }
  const profile = validateProfile(body.profile);
  return 'error' in profile ? profile : { ...options, profile };
}
