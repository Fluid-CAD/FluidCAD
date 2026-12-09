// Parsing the flange preview's slots.

import {
  BEND_RELIEF,
  FLANGE_CORNER_RELIEF,
  FLANGE_FROM,
  FLANGE_OFFSET_ENDS,
  FLANGE_POSITION,
} from '../../apply-feature-edit/index.ts';
import type { FlangeGhostRequest } from '../../fluidcad-server/index.ts';
import { parseEntityRefs, parsePlane } from './refs.ts';
import { isValueExpr, isValueExprOrNull, type ValueExpr } from './values.ts';
import type { GhostBody } from './vocabulary.ts';

/** The values of a flange preview that are its own, before they are resolved. */
type FlangeValues = 'length' | 'kFactor' | 'width' | 'reliefDepth' | 'reliefWidth' | 'gap';

/**
 * A flange request's slots: its picks and choices as the kernel takes
 * them, its own values still to resolve. The angle, the radius and the
 * offset are the request's general values, resolved with every tool's.
 */
export type RawFlange = Omit<FlangeGhostRequest, 'feature' | 'op' | 'angle' | 'radius' | 'offset' | 'inset' | FlangeValues>
  & Record<FlangeValues, ValueExpr | null>
  & { inset: [ValueExpr, ValueExpr] | null };

/**
 * The flange dialog's slots: the picked edges of a wall or narrow faces of
 * one, one or more; where the walls end, a length or a target — the
 * mirror's plane slot — and never both; and its options, each choice one of
 * the statement's words, each value a number or an expression, absent where
 * the statement leaves the chain out (`miter` on). The op is the general
 * check's.
 */
export function parseFlange(body: GhostBody): RawFlange | string {
  const edges = parseEntityRefs(body.edges);
  if (!edges || edges.length === 0) {
    return 'Invalid flange edges';
  }
  const values = [body.length, body.kFactor, body.width, body.reliefDepth, body.reliefWidth, body.gap];
  if (!values.every(isValueExprOrNull)) {
    return 'Invalid dimension';
  }
  const given = (value: unknown): ValueExpr | null => (value === undefined || value === null ? null : value as ValueExpr);
  const hasTarget = body.upTo !== undefined && body.upTo !== null;
  const upTo = hasTarget ? parsePlane(body.upTo) : null;
  if (hasTarget && (!upTo || upTo.kind === 'sketchEdge')) {
    return 'Invalid flange target';
  }
  if ((given(body.length) === null) !== hasTarget) {
    return 'A flange ends at a length or on a target';
  }
  const position = body.position ?? FLANGE_POSITION.words[0];
  if (!FLANGE_POSITION.has(position)) {
    return 'Invalid position';
  }
  const from = body.from ?? FLANGE_FROM.words[0];
  if (!FLANGE_FROM.has(from)) {
    return 'Invalid length reference';
  }
  const offsetFrom = body.offsetFrom ?? FLANGE_OFFSET_ENDS[0];
  if (offsetFrom !== 'start' && offsetFrom !== 'end') {
    return 'Invalid offset end';
  }
  const insetGiven = body.inset !== undefined && body.inset !== null;
  if (insetGiven && !(Array.isArray(body.inset) && body.inset.length === 2 && body.inset.every(isValueExpr))) {
    return 'Invalid inset';
  }
  const reliefGiven = body.relief !== undefined && body.relief !== null;
  if (reliefGiven && !BEND_RELIEF.has(body.relief)) {
    return 'Invalid relief';
  }
  if (body.miter !== undefined && body.miter !== null && typeof body.miter !== 'boolean') {
    return 'Invalid miter';
  }
  const cornerRelief = body.cornerRelief ?? null;
  if (!FLANGE_CORNER_RELIEF.has(cornerRelief)) {
    return 'Invalid corner relief';
  }
  return {
    edges,
    upTo,
    length: given(body.length),
    flip: body.flip === true,
    position,
    from,
    kFactor: given(body.kFactor),
    width: given(body.width),
    offsetFrom,
    inset: insetGiven ? body.inset as [ValueExpr, ValueExpr] : null,
    relief: reliefGiven ? body.relief as RawFlange['relief'] : null,
    reliefDepth: given(body.reliefDepth),
    reliefWidth: given(body.reliefWidth),
    miter: body.miter !== false,
    gap: given(body.gap),
    cornerRelief,
  };
}
