// flange request validation (create and edit).

import {
  FLANGE_CORNER_RELIEF,
  FLANGE_FROM,
  FLANGE_MITER,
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
 * The flange request: the edges of a wall it grows from — or narrow faces
 * of one — picked in the viewport, one or more, where its walls end — at a
 * length, or on a target, the mirror's plane shapes — and its options.
 */
export type FlangeRequest = FlangeOptions & {
  edges: Pick[];
  length: ValueExpr | null;
  upTo: RepeatPlaneInput | null;
};

/**
 * An edit of a flange: every option restated; the edges absent to keep the
 * statement's own argument, else re-picked, the whole argument; the target
 * kept as written, re-sourced, or null for a wall with a length — the
 * request's, else the one the statement has.
 */
export type FlangeEditRequest = FlangeOptions & {
  edges?: Pick[];
  length: ValueExpr | null;
  upTo: { kind: 'keep' } | RepeatPlaneInput | null;
};

/** The refusal of edges that are no list of picks. */
export const EDGES_SHAPE = 'edges must be a list of one or more {kind: "edge"|"face", shapeId, index}: edges of a wall, or narrow faces of one';

/** A field a request leaves out reads as null: the option is left to its default. */
export const optional = (value: unknown): ValueExpr | null => (value === undefined || value === null ? null : value as ValueExpr);

/** The picked edge — or face — as the synthesis takes a pick; null for any other shape. */
function validateEdge(raw: any): Pick | null {
  return raw?.kind === 'edge' || raw?.kind === 'face'
    ? validatePick({ shapeId: raw.shapeId, sub: { type: raw.kind, index: raw.index } })
    : null;
}

/** The picked edges, each as {@link validateEdge} reads it; null unless a non-empty list of them. */
export function validateEdges(raw: unknown): Pick[] | null {
  if (!Array.isArray(raw) || raw.length === 0) {
    return null;
  }
  const picks = raw.map(validateEdge);
  return picks.every((pick): pick is Pick => pick !== null) ? picks : null;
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
export function placementOf(raw: any): FlangePlacement {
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
export function reliefOf(raw: any): FlangeRelief | null {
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
  const miter = FLANGE_MITER.fromRequest(body?.miter);
  if ('error' in miter) {
    return miter;
  }
  const cornerRelief = FLANGE_CORNER_RELIEF.fromRequest(body?.cornerRelief);
  if ('error' in cornerRelief) {
    return cornerRelief;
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
    miter: miter.value,
    gap: optional(body?.gap),
    cornerRelief: cornerRelief.value,
  };
  const refusal = flangeOptionsError(options);
  return refusal ? { error: refusal } : options;
}

/** The length a request gives, null when it gives none; a literal at or below zero is refused. */
function validateLength(body: any): { value: ValueExpr | null } | { error: string } {
  return validateHelixOption(body?.length, 'length', { positive: true });
}

export function validateFlange(body: any): FlangeRequest | { error: string } {
  const edges = validateEdges(body?.edges);
  if (!edges) {
    return { error: EDGES_SHAPE };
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
  const request: FlangeRequest = { ...options, edges, length: length.value, upTo: null };
  if (!hasTarget) {
    return request;
  }
  const upTo = validateTarget(body.upTo);
  return 'error' in upTo ? upTo : { ...request, upTo };
}

/**
 * An edit's fields: the options as a create sends them; the edges absent to
 * keep the statement's own argument; `upTo` `{kind: "keep"}` to keep the statement's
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
  if (body?.edges !== undefined && body?.edges !== null) {
    const edges = validateEdges(body.edges);
    if (!edges) {
      return { error: EDGES_SHAPE };
    }
    request.edges = edges;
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
