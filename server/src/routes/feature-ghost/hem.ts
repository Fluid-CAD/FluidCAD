// Parsing the hem preview's slots.

import { BEND_RELIEF, FLANGE_OFFSET_ENDS, HEM_POSITION, HEM_TYPE } from '../../apply-feature-edit/index.ts';
import type { HemGhostRequest } from '../../fluidcad-server/index.ts';
import { parseEntityRefs } from './refs.ts';
import { isValueExpr, isValueExprOrNull, type ValueExpr } from './values.ts';
import type { GhostBody } from './vocabulary.ts';

/** The values of a hem preview that are its own, before they are resolved. */
type HemValues = 'length' | 'gap' | 'kFactor' | 'width' | 'reliefDepth' | 'reliefWidth';

/**
 * A hem request's slots: its picks and choices as the kernel takes them,
 * its own values still to resolve. The angle, the radius and the offset are
 * the request's general values, resolved with every tool's.
 */
export type RawHem = Omit<HemGhostRequest, 'feature' | 'angle' | 'radius' | 'offset' | 'inset' | HemValues>
  & Record<HemValues, ValueExpr | null>
  & { inset: [ValueExpr, ValueExpr] | null };

/**
 * The hem dialog's slots: the picked edges of a wall or narrow faces of
 * one, one or more; its type and position, each one of the statement's
 * words, its default when absent; and its values, each a number or an
 * expression, absent where the statement leaves the chain out (`miter`
 * on). A value its type does not take is passed on: the kernel ignores it,
 * as it reads only what the type uses. A hem has no operation: `op` is
 * absent or `add`.
 */
export function parseHem(body: GhostBody): RawHem | string {
  if (body.op !== undefined && body.op !== null && body.op !== 'add') {
    return 'Invalid op';
  }
  const edges = parseEntityRefs(body.edges);
  if (!edges || edges.length === 0) {
    return 'Invalid hem edges';
  }
  const values = [body.length, body.gap, body.kFactor, body.width, body.reliefDepth, body.reliefWidth];
  if (!values.every(isValueExprOrNull)) {
    return 'Invalid dimension';
  }
  const given = (value: unknown): ValueExpr | null => (value === undefined || value === null ? null : value as ValueExpr);
  const type = body.type ?? HEM_TYPE.words[0];
  if (!HEM_TYPE.has(type)) {
    return 'Invalid hem type';
  }
  const position = body.position ?? HEM_POSITION.words[0];
  if (!HEM_POSITION.has(position)) {
    return 'Invalid position';
  }
  if (body.flip !== undefined && body.flip !== null && typeof body.flip !== 'boolean') {
    return 'Invalid flip';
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
  return {
    edges,
    length: given(body.length),
    type,
    gap: given(body.gap),
    flip: body.flip === true,
    position,
    kFactor: given(body.kFactor),
    width: given(body.width),
    offsetFrom,
    inset: insetGiven ? body.inset as [ValueExpr, ValueExpr] : null,
    relief: reliefGiven ? body.relief as RawHem['relief'] : null,
    reliefDepth: given(body.reliefDepth),
    reliefWidth: given(body.reliefWidth),
    miter: body.miter !== false,
  };
}
