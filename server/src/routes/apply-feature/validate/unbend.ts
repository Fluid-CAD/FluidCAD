// unbend and rebend request validation (create and edit).

import { validateSketchLoc, type SketchLoc } from '../locations.ts';
import { validatePick, type Pick } from '../picks.ts';
import { isKeepSlot } from './common.ts';

/** How many bend faces an unbend request may name. */
export const MAX_UNBEND_BENDS = 256;

/** The refusal of a malformed Bends row. */
const BENDS_SHAPE = 'bends must be "all" for every bend of the part, or a list of one or more picked faces {shapeId, index}: the curved faces of the bends';

/** The refusal of a malformed Fixed row. */
const FIXED_SHAPE = 'fixed must be the picked face {shapeId, index} of the wall that stays in place, or {kind: "none"} (null on a create) for the part\'s first wall';

/** Whether a validation answered its refusal. */
const refused = (value: unknown): value is { error: string } =>
  typeof value === 'object' && value !== null && typeof (value as { error?: unknown }).error === 'string';

/**
 * The unbend request: the bends to lay flat — every bend of the part, or
 * their curved faces picked in the viewport — and the face of the wall that
 * stays in place, or none for the part's first wall.
 */
export type UnbendRequest = {
  bends: 'all' | Pick[];
  fixed: Pick | null;
};

/**
 * An edit of an unbend: the bends absent (or `keep`) to keep the
 * statement's own argument, `all` for `unbend()`, else re-picked; the fixed
 * face absent (or `keep`) to keep the statement's own `.fixed(…)`,
 * `{kind: "none"}` (read as null) to drop it, else re-picked.
 */
export type UnbendEditRequest = {
  bends?: 'all' | Pick[];
  fixed?: Pick | null;
};

/** A picked face as the synthesis takes it; null for any other shape. */
function validateFace(raw: any): Pick | null {
  return validatePick({ shapeId: raw?.shapeId, sub: { type: 'face', index: raw?.index } });
}

/** The Bends row: `all`, or one or more picked faces. */
function validateBends(raw: unknown): 'all' | Pick[] | { error: string } {
  if (raw === 'all') {
    return 'all';
  }
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_UNBEND_BENDS) {
    return { error: BENDS_SHAPE };
  }
  const faces = raw.map(validateFace);
  return faces.every((face): face is Pick => face !== null) ? faces : { error: BENDS_SHAPE };
}

/** The Fixed row: a picked face, or null — absent, or `{kind: "none"}` — for none. */
function validateFixed(raw: unknown): Pick | null | { error: string } {
  if (raw === undefined || raw === null || (raw as { kind?: unknown }).kind === 'none') {
    return null;
  }
  return validateFace(raw) ?? { error: FIXED_SHAPE };
}

export function validateUnbend(body: any): UnbendRequest | { error: string } {
  const bends = validateBends(body?.bends);
  if (refused(bends)) {
    return bends;
  }
  const fixed = validateFixed(body?.fixed);
  if (refused(fixed)) {
    return fixed;
  }
  return { bends, fixed };
}

/** An edit's rows: each absent or `keep` to keep the statement's own, else as a create sends it — the fixed face `{kind: "none"}` to drop it. */
export function validateUnbendEdit(body: any): UnbendEditRequest | { error: string } {
  const request: UnbendEditRequest = {};
  if (body?.bends !== undefined && !isKeepSlot(body.bends)) {
    const bends = validateBends(body.bends);
    if (refused(bends)) {
      return bends;
    }
    request.bends = bends;
  }
  if (body?.fixed !== undefined && !isKeepSlot(body.fixed)) {
    const fixed = validateFixed(body.fixed);
    if (refused(fixed)) {
      return fixed;
    }
    request.fixed = fixed;
  }
  return request;
}

/** The refusal of a malformed Unbend row. */
const UNBEND_SHAPE = 'unbend must be the {filePath, line, column} of the unbend() statement to fold back';

/** The rebend request: the unbend it folds back, by call site. */
export type RebendRequest = { unbend: SketchLoc };

/** An edit of a rebend: the unbend absent (or `keep`) to keep the statement's own, else another by call site. */
export type RebendEditRequest = { unbend?: SketchLoc };

export function validateRebend(body: any): RebendRequest | { error: string } {
  const unbend = validateSketchLoc(body?.unbend);
  return unbend ? { unbend } : { error: UNBEND_SHAPE };
}

export function validateRebendEdit(body: any): RebendEditRequest | { error: string } {
  if (body?.unbend === undefined || isKeepSlot(body.unbend)) {
    return {};
  }
  const unbend = validateSketchLoc(body.unbend);
  return unbend ? { unbend } : { error: UNBEND_SHAPE };
}
