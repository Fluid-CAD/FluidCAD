// Parsing the lofted flange preview's slots.

import { LOFTED_FLANGE_SIDE, validRipPoint } from '../../apply-feature-edit/index.ts';
import type { LoftedFlangeGhostRequest } from '../../fluidcad-server/index.ts';
import { isValueExprOrNull, type ValueExpr } from './values.ts';
import type { GhostBody } from './vocabulary.ts';

/** The values of a lofted flange preview that are its own, before they are resolved. */
type LoftedFlangeValues = 'facets' | 'tolerance';

/**
 * A lofted flange request's slots: its two sketches and its choices as the
 * kernel takes them, its own values still to resolve. The thickness is the
 * request's general value, resolved with every tool's; the op is the
 * general check's.
 */
export type RawLoftedFlange = Omit<LoftedFlangeGhostRequest, 'feature' | 'op' | 'thickness' | LoftedFlangeValues>
  & Record<LoftedFlangeValues, ValueExpr | null>;

/** A sketch by call site, as the request names it; null for any other shape. */
function sketchRef(raw: any): { filePath: string; line: number } | null {
  return typeof raw?.filePath === 'string' && typeof raw?.line === 'number'
    ? { filePath: raw.filePath, line: raw.line }
    : null;
}

/**
 * The lofted flange dialog's slots: its two profile sketches by call site,
 * in the statement's order; the number of facets or the tolerance, each a
 * number or an expression, absent where the statement leaves the chain
 * out, never both; whether curved regions are rolled; the side of the
 * profiles, one of the statement's words; and the rip, a point or none.
 */
export function parseLoftedFlange(body: GhostBody): RawLoftedFlange | string {
  const profile = sketchRef(body.profile);
  const second = sketchRef(body.second);
  if (!profile || !second) {
    return 'Invalid profile reference';
  }
  if (!isValueExprOrNull(body.facets) || !isValueExprOrNull(body.tolerance)) {
    return 'Invalid dimension';
  }
  const value = (raw: unknown): ValueExpr | null => (raw === undefined || raw === null ? null : raw as ValueExpr);
  const facets = value(body.facets);
  const tolerance = value(body.tolerance);
  if (facets !== null && tolerance !== null) {
    return 'Give the number of facets or the tolerance, not both';
  }
  if (body.rolled !== undefined && body.rolled !== null && typeof body.rolled !== 'boolean') {
    return 'Invalid rolled flag';
  }
  const side = body.side ?? null;
  if (side !== null && !LOFTED_FLANGE_SIDE.has(side)) {
    return 'Invalid side';
  }
  const given = body.rip ?? null;
  if (given !== null && !validRipPoint(given)) {
    return 'Invalid rip point';
  }
  return { profile, second, facets, tolerance, rolled: body.rolled === true, side: side as RawLoftedFlange['side'], rip: given as RawLoftedFlange['rip'] };
}
