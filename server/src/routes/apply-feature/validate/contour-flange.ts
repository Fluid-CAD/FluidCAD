// contour flange request validation (create and edit).

import {
  CONTOUR_FLANGE_OPERATION,
  CONTOUR_FLANGE_SIDE,
  FLANGE_CORNER_RELIEF,
  FLANGE_MITER,
  contourFlangeOptionsError,
  sheetMetalRulesFromRequest,
  type ContourFlangeExtent,
  type ContourFlangeOptions,
  type SheetMetalRulesOptions,
} from '../../../apply-feature-edit/index.ts';
import { validateSketchLoc, type SketchLoc } from '../locations.ts';
import type { Pick } from '../picks.ts';
import { isKeepSlot, isSketchProfileFeature } from './common.ts';
import { EDGES_SHAPE, optional, placementOf, validateEdges } from './flange.ts';

/**
 * The contour flange request: its profile sketch, the edges of a wall it
 * runs along — picked in the viewport, none for one that starts a part —
 * and its options. `rules` is the request's `thickness`, sent while the
 * part states no rules (only for one that starts a part): the rules the
 * statement brings with it, stated only where there are none.
 */
export type ContourFlangeRequest = ContourFlangeOptions & {
  profile: SketchLoc;
  edges: Pick[];
  rules?: SheetMetalRulesOptions;
};

/**
 * An edit of a contour flange: every option restated; the profile absent
 * (or `keep`) to keep the statement's own, else another sketch; the edges
 * absent to keep the statement's own argument, else re-picked, the whole
 * argument.
 */
export type ContourFlangeEditRequest = ContourFlangeOptions & {
  profile?: SketchLoc;
  edges?: Pick[];
};

/** The extent as sent; null when the request gives none. One of no known kind is passed on for the options' check to refuse. */
function extentOf(raw: any): ContourFlangeExtent | null {
  switch (raw?.kind) {
    case 'one':
    case 'symmetric':
      return { kind: raw.kind, distance: raw.distance };
    case 'two':
      return { kind: 'two', distance: raw.distance, distance2: raw.distance2 };
    default:
      return raw === undefined || raw === null ? null : raw;
  }
}

/** Validate the option fields both contour flange requests carry; `alongEdges` says which of the two forms the statement is. */
export function validateContourFlangeOptions(body: any, alongEdges: boolean): ContourFlangeOptions | { error: string } {
  const op = CONTOUR_FLANGE_OPERATION.fromRequest(body?.op);
  if ('error' in op) {
    return op;
  }
  const side = CONTOUR_FLANGE_SIDE.fromRequest(body?.side);
  if ('error' in side) {
    return side;
  }
  const miter = FLANGE_MITER.fromRequest(body?.miter);
  if ('error' in miter) {
    return miter;
  }
  const cornerRelief = FLANGE_CORNER_RELIEF.fromRequest(body?.cornerRelief);
  if ('error' in cornerRelief) {
    return cornerRelief;
  }
  const options: ContourFlangeOptions = {
    op: op.value,
    extent: extentOf(body?.extent),
    side: side.value,
    radius: optional(body?.radius),
    kFactor: optional(body?.kFactor),
    placement: placementOf(body?.placement),
    miter: miter.value,
    gap: optional(body?.gap),
    cornerRelief: cornerRelief.value,
  };
  const refusal = contourFlangeOptionsError(options, alongEdges);
  return refusal ? { error: refusal } : options;
}

/** The profile sketch a request names, or the refusal. */
function validateProfile(raw: any): SketchLoc | { error: string } {
  const loc = validateSketchLoc(raw);
  if (!loc || !isSketchProfileFeature(raw?.feature)) {
    return {
      error: raw?.mode === 'face'
        ? 'a contour flange is folded from a sketch, not from a face: profile must be {filePath, line} of the sketch'
        : 'profile must be {filePath, line} of the sketch holding the open profile',
    };
  }
  return loc;
}

export function validateContourFlange(body: any): ContourFlangeRequest | { error: string } {
  const profile = validateProfile(body?.profile);
  if ('error' in profile) {
    return profile;
  }
  const given = body?.edges !== undefined && body?.edges !== null && !(Array.isArray(body.edges) && body.edges.length === 0);
  const edges = given ? validateEdges(body.edges) : [];
  if (!edges) {
    return { error: EDGES_SHAPE };
  }
  const options = validateContourFlangeOptions(body, edges.length > 0);
  if ('error' in options) {
    return options;
  }
  const request: ContourFlangeRequest = { ...options, profile, edges };
  if (body.thickness === undefined || body.thickness === null) {
    return request;
  }
  if (edges.length > 0) {
    return { error: 'along edges the thickness is the part\'s rules\': send no thickness' };
  }
  const rules = sheetMetalRulesFromRequest({ thickness: body.thickness });
  return 'error' in rules ? rules : { ...request, rules };
}

/**
 * An edit's fields: the options as a create sends them, for the form the
 * edit leaves the statement in — along edges where it re-picks some, or
 * keeps them and sends no extent; the profile `keep` or absent to keep the
 * statement's own; the edges absent to keep its own argument. Whether a
 * kept form is the statement's is the transform's to check: it reads the
 * statement.
 */
export function validateContourFlangeEdit(body: any): ContourFlangeEditRequest | { error: string } {
  let edges: Pick[] | undefined;
  if (body?.edges !== undefined && body?.edges !== null) {
    const picked = validateEdges(body.edges);
    if (!picked) {
      return { error: EDGES_SHAPE };
    }
    edges = picked;
  }
  const alongEdges = edges ? edges.length > 0 : body?.extent === undefined || body?.extent === null;
  const options = validateContourFlangeOptions(body, alongEdges);
  if ('error' in options) {
    return options;
  }
  const request: ContourFlangeEditRequest = { ...options, ...(edges ? { edges } : {}) };
  if (isKeepSlot(body?.profile)) {
    return request;
  }
  const profile = validateProfile(body.profile);
  return 'error' in profile ? profile : { ...request, profile };
}
