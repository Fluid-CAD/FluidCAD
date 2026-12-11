// hem request validation (create and edit).

import {
  FLANGE_MITER,
  FLIP,
  HEM_POSITION,
  HEM_TYPE,
  hemLengthError,
  hemOptionsError,
  type HemOptions,
  type ValueExpr,
} from '../../../apply-feature-edit/index.ts';
import type { Pick } from '../picks.ts';
import { validateHelixOption } from './helix.ts';
import { EDGES_SHAPE, optional, placementOf, reliefOf, validateEdges } from './flange.ts';

/**
 * The hem request: the edges of a wall it folds back — or narrow faces of
 * one — picked in the viewport, one or more, its length — none for a
 * roll — and its options.
 */
export type HemRequest = HemOptions & {
  edges: Pick[];
  length: ValueExpr | null;
};

/**
 * An edit of a hem: every option restated; the edges absent to keep the
 * statement's own argument, else re-picked, the whole argument; the length
 * absent to keep the statement's own — which the transform checks the
 * statement has — and none for a roll.
 */
export type HemEditRequest = HemOptions & {
  edges?: Pick[];
  length: ValueExpr | null;
};

/** The refusal of an operation: a hem joins the part its edges are on, and a request names `add` or nothing. */
const OP_REFUSAL = 'op must be "add" or left out: a hem joins the part its edges are on';

/** Validate the option fields both hem requests carry: each word absent reads as its default. */
export function validateHemOptions(body: any): HemOptions | { error: string } {
  if (body?.op !== undefined && body?.op !== null && body?.op !== 'add') {
    return { error: OP_REFUSAL };
  }
  const type = HEM_TYPE.fromRequest(body?.type);
  if ('error' in type) {
    return type;
  }
  const flip = FLIP.fromRequest(body?.flip);
  if ('error' in flip) {
    return flip;
  }
  const position = HEM_POSITION.fromRequest(body?.position);
  if ('error' in position) {
    return position;
  }
  const miter = FLANGE_MITER.fromRequest(body?.miter);
  if ('error' in miter) {
    return miter;
  }
  const options: HemOptions = {
    type: type.value,
    gap: optional(body?.gap),
    radius: optional(body?.radius),
    angle: optional(body?.angle),
    flip: flip.value,
    position: position.value,
    kFactor: optional(body?.kFactor),
    placement: placementOf(body?.placement),
    relief: reliefOf(body?.relief),
    miter: miter.value,
  };
  const refusal = hemOptionsError(options);
  return refusal ? { error: refusal } : options;
}

/**
 * The length a request gives, null when it gives none: a roll's is refused
 * before its value is read, any other a literal at or below zero.
 */
function validateLength(body: any, type: HemOptions['type']): { value: ValueExpr | null } | { error: string } {
  const given = body?.length !== undefined && body?.length !== null;
  if (type === 'rolled' && given) {
    return { error: hemLengthError(type, true)! };
  }
  return validateHelixOption(body?.length, 'length', { positive: true });
}

export function validateHem(body: any): HemRequest | { error: string } {
  const edges = validateEdges(body?.edges);
  if (!edges) {
    return { error: EDGES_SHAPE };
  }
  const options = validateHemOptions(body);
  if ('error' in options) {
    return options;
  }
  const length = validateLength(body, options.type);
  if ('error' in length) {
    return length;
  }
  const missing = hemLengthError(options.type, length.value !== null);
  return missing ? { error: missing } : { ...options, edges, length: length.value };
}

/**
 * An edit's fields: the options as a create sends them; the edges absent
 * to keep the statement's own argument; the length absent to keep the
 * statement's own, refused beside a roll.
 */
export function validateHemEdit(body: any): HemEditRequest | { error: string } {
  const options = validateHemOptions(body);
  if ('error' in options) {
    return options;
  }
  const request: HemEditRequest = { ...options, length: null };
  if (body?.edges !== undefined && body?.edges !== null) {
    const edges = validateEdges(body.edges);
    if (!edges) {
      return { error: EDGES_SHAPE };
    }
    request.edges = edges;
  }
  const length = validateLength(body, options.type);
  if ('error' in length) {
    return length;
  }
  return { ...request, length: length.value };
}
