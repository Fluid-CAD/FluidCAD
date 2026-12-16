// lofted flange request validation (create and edit).

import {
  LOFTED_FLANGE_OPERATION,
  LOFTED_FLANGE_ROLLED,
  LOFTED_FLANGE_SIDE,
  SAME_PROFILE,
  loftedFlangeOptionsError,
  sheetMetalRulesFromRequest,
  type LoftedFlangeEdit,
  type LoftedFlangeOptions,
  type SheetMetalRulesOptions,
} from '../../../apply-feature-edit/index.ts';
import { normalizePath } from '../../../normalize-path.ts';
import { validateSketchLoc, type SketchLoc } from '../locations.ts';
import { isKeepSlot, isSketchProfileFeature } from './common.ts';
import { optional } from './flange.ts';

/**
 * The lofted flange request: its two profile sketches, in the order the
 * statement names them, and its options. `rules` is the request's
 * `thickness`, sent while the part states no rules: the rules the
 * statement brings with it, stated only where there are none.
 */
export type LoftedFlangeRequest = LoftedFlangeOptions & {
  profile: SketchLoc;
  second: SketchLoc;
  rules?: SheetMetalRulesOptions;
};

/**
 * An edit of a lofted flange: every option restated, the rip `'keep'` to
 * leave the statement's own as written; each profile absent (or `keep`) to
 * keep the statement's own, else another sketch.
 */
export type LoftedFlangeEditRequest = Omit<LoftedFlangeEdit, 'profile' | 'second'> & {
  profile?: SketchLoc;
  second?: SketchLoc;
};

/** Validate the option fields both lofted flange requests carry; only an edit may keep the statement's rip. */
function validateOptions(body: any, edit: boolean): Omit<LoftedFlangeEdit, 'profile' | 'second'> | { error: string } {
  const op = LOFTED_FLANGE_OPERATION.fromRequest(body?.op);
  if ('error' in op) {
    return op;
  }
  const side = LOFTED_FLANGE_SIDE.fromRequest(body?.side);
  if ('error' in side) {
    return side;
  }
  const rolled = LOFTED_FLANGE_ROLLED.fromRequest(body?.rolled);
  if ('error' in rolled) {
    return rolled;
  }
  const options = {
    op: op.value,
    facets: optional(body?.facets),
    tolerance: optional(body?.tolerance),
    rolled: rolled.value,
    rip: body?.rip === undefined ? null : body.rip,
    side: side.value,
    kFactor: optional(body?.kFactor),
  };
  if (options.rip === 'keep' && !edit) {
    return { error: 'rip must be [x, y, z], a point of the first profile, or null' };
  }
  const refusal = loftedFlangeOptionsError(options);
  return refusal ? { error: refusal } : options;
}

/** The profile sketch a request names under `field`, or the refusal. */
function validateProfile(raw: any, field: 'profile' | 'second'): SketchLoc | { error: string } {
  const loc = validateSketchLoc(raw);
  if (!loc || !isSketchProfileFeature(raw?.feature)) {
    return {
      error: raw?.mode === 'face'
        ? `a lofted flange joins two sketches, not faces: ${field} must be {filePath, line} of a sketch`
        : `${field} must be {filePath, line} of the sketch holding ${field === 'profile' ? 'the first' : 'the second'} profile`,
    };
  }
  return loc;
}

/** Whether two sketch locations name one statement. */
function sameSketch(a: SketchLoc, b: SketchLoc): boolean {
  return a.line === b.line && normalizePath(a.filePath) === normalizePath(b.filePath);
}

export function validateLoftedFlange(body: any): LoftedFlangeRequest | { error: string } {
  const profile = validateProfile(body?.profile, 'profile');
  if ('error' in profile) {
    return profile;
  }
  const second = validateProfile(body?.second, 'second');
  if ('error' in second) {
    return second;
  }
  if (sameSketch(profile, second)) {
    return { error: SAME_PROFILE };
  }
  const options = validateOptions(body, false);
  if ('error' in options) {
    return options;
  }
  const request: LoftedFlangeRequest = { ...options as LoftedFlangeOptions, profile, second };
  if (body.thickness === undefined || body.thickness === null) {
    return request;
  }
  const rules = sheetMetalRulesFromRequest({ thickness: body.thickness });
  return 'error' in rules ? rules : { ...request, rules };
}

/**
 * An edit's fields: the options as a create sends them, the rip `'keep'`
 * for the statement's own; each profile `keep` or absent to keep the
 * statement's own. Whether a re-sourced profile is the other one's sketch
 * is the transform's to check where one is kept: it reads the statement.
 */
export function validateLoftedFlangeEdit(body: any): LoftedFlangeEditRequest | { error: string } {
  const options = validateOptions(body, true);
  if ('error' in options) {
    return options;
  }
  const request: LoftedFlangeEditRequest = { ...options };
  for (const field of ['profile', 'second'] as const) {
    if (!isKeepSlot(body?.[field])) {
      const loc = validateProfile(body[field], field);
      if ('error' in loc) {
        return loc;
      }
      request[field] = loc;
    }
  }
  if (request.profile && request.second && sameSketch(request.profile, request.second)) {
    return { error: SAME_PROFILE };
  }
  return request;
}
