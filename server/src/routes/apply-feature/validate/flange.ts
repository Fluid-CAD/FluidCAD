// flange request validation (create and edit).

import {
  FLANGE_FROM,
  FLANGE_OPERATION,
  FLANGE_POSITION,
  FLIP,
  flangeExtentError,
  flangeOptionsError,
  type FlangeOptions,
  type FlangePlacement,
  type FlangeRelief,
  type ValueExpr,
} from '../../../apply-feature-edit/index.ts';
import { validateSketchLoc } from '../locations.ts';
import { validatePick, type Pick } from '../picks.ts';
import { validateHelixOption } from './helix.ts';
import type { RepeatPlaneInput } from './repeat.ts';

/**
 * The flange request: the one edge of a wall it grows from — or a narrow
 * face of one — picked in the viewport, where its wall ends — at a length,
 * or on a target, the mirror's plane shapes — and its options.
 */
export type FlangeRequest = FlangeOptions & {
  edge: Pick;
  length: ValueExpr | null;
  upTo: RepeatPlaneInput | null;
};

/**
 * An edit of a flange: every option restated; the edge absent to keep the
 * statement's own argument, else re-picked; the target kept as written,
 * re-sourced, or null for a wall with a length — the request's, else the
 * one the statement has.
 */
export type FlangeEditRequest = FlangeOptions & {
  edge?: Pick;
  length: ValueExpr | null;
  upTo: { kind: 'keep' } | RepeatPlaneInput | null;
};

/** The refusal of an edge that is no one pick. */
const EDGE_SHAPE = 'edge must be {kind: "edge"|"face", shapeId, index}: one edge of a wall, or a narrow face of one';

/** A field a request leaves out reads as null: the option is left to its default. */
const optional = (value: unknown): ValueExpr | null => (value === undefined || value === null ? null : value as ValueExpr);

/** The picked edge — or face — as the synthesis takes a pick; null for any other shape. */
function validateEdge(raw: any): Pick | null {
  return raw?.kind === 'edge' || raw?.kind === 'face'
    ? validatePick({ shapeId: raw.shapeId, sub: { type: raw.kind, index: raw.index } })
    : null;
}

/** The target a wall ends on: an origin plane, a plane statement by call site, or a picked face. */
function validateTarget(raw: any): RepeatPlaneInput | { error: string } {
  if (raw?.kind === 'standard') {
    return raw.plane === 'xy' || raw.plane === 'xz' || raw.plane === 'yz'
      ? { kind: 'standard', plane: raw.plane }
      : { error: 'a standard flange target must be "xy", "xz" or "yz"' };
  }
  if (raw?.kind === 'plane') {
    const loc = validateSketchLoc(raw);
    return loc ? { kind: 'plane', loc } : { error: 'a plane input must carry the plane {filePath, line}' };
  }
  if (raw?.kind === 'face') {
    const pick = validatePick(raw.entity);
    return pick && pick.sub.type === 'face'
      ? { kind: 'face', pick }
      : { error: 'a picked flange target must carry a {shapeId, sub:{type:"face", index}} pick' };
  }
  return { error: 'upTo must be null or {kind: "standard"|"plane"|"face", …}' };
}

/**
 * The placement as sent, with the fields of its kind alone; a request that
 * leaves it out takes the whole edge. One of no known kind is passed on for
 * the options' check to refuse.
 */
function placementOf(raw: any): FlangePlacement {
  switch (raw?.kind) {
    case 'centred':
      return { kind: raw.kind, width: raw.width };
    case 'start':
    case 'end':
      return { kind: raw.kind, width: raw.width, offset: raw.offset };
    case 'both':
      return { kind: raw.kind, start: raw.start, end: raw.end };
    default:
      return raw === undefined || raw === null || raw.kind === 'full' ? { kind: 'full' } : raw;
  }
}

/** The relief as sent, each size it leaves out null; null when the rules' relief stands. */
function reliefOf(raw: any): FlangeRelief | null {
  if (raw === undefined || raw === null || typeof raw !== 'object') {
    return raw ?? null;
  }
  return { type: raw.type, depth: optional(raw.depth), width: optional(raw.width) };
}

/** Validate the option fields both flange requests carry. */
export function validateFlangeOptions(body: any): FlangeOptions | { error: string } {
  const op = FLANGE_OPERATION.fromRequest(body?.op);
  if ('error' in op) {
    return op;
  }
  const flip = FLIP.fromRequest(body?.flip);
  if ('error' in flip) {
    return flip;
  }
  const position = FLANGE_POSITION.fromRequest(body?.position);
  if ('error' in position) {
    return position;
  }
  const from = FLANGE_FROM.fromRequest(body?.from);
  if ('error' in from) {
    return from;
  }
  const options: FlangeOptions = {
    op: op.value,
    angle: optional(body?.angle),
    flip: flip.value,
    position: position.value,
    from: from.value,
    radius: optional(body?.radius),
    kFactor: optional(body?.kFactor),
    placement: placementOf(body?.placement),
    relief: reliefOf(body?.relief),
  };
  const refusal = flangeOptionsError(options);
  return refusal ? { error: refusal } : options;
}

/** The length a request gives, null when it gives none; a literal at or below zero is refused. */
function validateLength(body: any): { value: ValueExpr | null } | { error: string } {
  return validateHelixOption(body?.length, 'length', { positive: true });
}

export function validateFlange(body: any): FlangeRequest | { error: string } {
  const edge = validateEdge(body?.edge);
  if (!edge) {
    return { error: EDGE_SHAPE };
  }
  const options = validateFlangeOptions(body);
  if ('error' in options) {
    return options;
  }
  const length = validateLength(body);
  if ('error' in length) {
    return length;
  }
  const hasTarget = body?.upTo !== undefined && body?.upTo !== null;
  const extent = flangeExtentError(length.value !== null, hasTarget, options.from);
  if (extent) {
    return { error: extent };
  }
  const request: FlangeRequest = { ...options, edge, length: length.value, upTo: null };
  if (!hasTarget) {
    return request;
  }
  const upTo = validateTarget(body.upTo);
  return 'error' in upTo ? upTo : { ...request, upTo };
}

/**
 * An edit's fields: the options as a create sends them; the edge absent to
 * keep the statement's own; `upTo` `{kind: "keep"}` to keep the statement's
 * target, a target to re-source it, null for a wall with a length; the
 * length absent to keep the statement's own — which the transform checks
 * the statement has.
 */
export function validateFlangeEdit(body: any): FlangeEditRequest | { error: string } {
  const options = validateFlangeOptions(body);
  if ('error' in options) {
    return options;
  }
  const request: FlangeEditRequest = { ...options, length: null, upTo: null };
  if (body?.edge !== undefined && body?.edge !== null) {
    const edge = validateEdge(body.edge);
    if (!edge) {
      return { error: EDGE_SHAPE };
    }
    request.edge = edge;
  }
  const length = validateLength(body);
  if ('error' in length) {
    return length;
  }
  request.length = length.value;
  if (body?.upTo === undefined || body?.upTo === null) {
    return request;
  }
  // Beside a target a length is refused; without one the statement's own may be kept.
  const extent = flangeExtentError(length.value !== null, true, options.from);
  if (extent) {
    return { error: extent };
  }
  const upTo = body.upTo?.kind === 'keep' ? { kind: 'keep' as const } : validateTarget(body.upTo);
  if ('error' in upTo) {
    return upTo;
  }
  return { ...request, upTo };
}
