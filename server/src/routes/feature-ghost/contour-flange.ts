// Parsing the contour flange preview's slots.

import { CONTOUR_FLANGE_SIDE, FLANGE_CORNER_RELIEF, FLANGE_OFFSET_ENDS } from '../../apply-feature-edit/index.ts';
import type { ContourFlangeGhostRequest } from '../../fluidcad-server/index.ts';
import { parseEntityRefs } from './refs.ts';
import { isValueExpr, isValueExprOrNull, type ValueExpr } from './values.ts';
import type { GhostBody } from './vocabulary.ts';

/** The values of a contour flange preview that are its own, before they are resolved. */
type ContourFlangeValues = 'width' | 'gap';

/**
 * A contour flange request's slots: its picks and choices as the kernel
 * takes them, its own values still to resolve. The distances, the radius,
 * the offset and the thickness are the request's general values, resolved
 * with every tool's; the profile is the profile features' reference.
 */
export type RawContourFlange = Omit<ContourFlangeGhostRequest,
  'feature' | 'op' | 'profile' | 'distance' | 'distance2' | 'radius' | 'thickness' | 'offset' | 'inset' | ContourFlangeValues>
  & Record<ContourFlangeValues, ValueExpr | null>
  & { inset: [ValueExpr, ValueExpr] | null };

/**
 * The contour flange dialog's slots: the picked edges of a wall or narrow
 * faces of one, none for one that starts a part; the side of the profile,
 * one of the statement's words; whether the distance is split in two; and
 * along edges the width, the insets, the mitre, the gap and the corner
 * relief, each value a number or an expression, absent where the statement
 * leaves the chain out. The op is the general check's.
 */
export function parseContourFlange(body: GhostBody): RawContourFlange | string {
  const given = body.edges !== undefined && body.edges !== null;
  const edges = given ? parseEntityRefs(body.edges) : [];
  if (!edges) {
    return 'Invalid contour flange edges';
  }
  if (![body.width, body.gap].every(isValueExprOrNull)) {
    return 'Invalid dimension';
  }
  const side = body.side ?? null;
  if (side !== null && !CONTOUR_FLANGE_SIDE.has(side)) {
    return 'Invalid side';
  }
  if (body.symmetric !== undefined && body.symmetric !== null && typeof body.symmetric !== 'boolean') {
    return 'Invalid symmetric flag';
  }
  const offsetFrom = body.offsetFrom ?? FLANGE_OFFSET_ENDS[0];
  if (offsetFrom !== 'start' && offsetFrom !== 'end') {
    return 'Invalid offset end';
  }
  const insetGiven = body.inset !== undefined && body.inset !== null;
  if (insetGiven && !(Array.isArray(body.inset) && body.inset.length === 2 && body.inset.every(isValueExpr))) {
    return 'Invalid inset';
  }
  if (body.miter !== undefined && body.miter !== null && typeof body.miter !== 'boolean') {
    return 'Invalid miter';
  }
  const cornerRelief = body.cornerRelief ?? null;
  if (!FLANGE_CORNER_RELIEF.has(cornerRelief)) {
    return 'Invalid corner relief';
  }
  const value = (raw: unknown): ValueExpr | null => (raw === undefined || raw === null ? null : raw as ValueExpr);
  return {
    edges,
    symmetric: body.symmetric === true,
    side: side as RawContourFlange['side'],
    width: value(body.width),
    offsetFrom,
    inset: insetGiven ? body.inset as [ValueExpr, ValueExpr] : null,
    miter: body.miter !== false,
    gap: value(body.gap),
    cornerRelief,
  };
}
