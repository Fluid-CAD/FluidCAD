// Parsing the unbend and rebend previews' slots.

import type { RebendGhostRequest, UnbendGhostRequest } from '../../fluidcad-server/index.ts';
import { MAX_UNBEND_BENDS } from '../apply-feature/validate/unbend.ts';
import type { GhostBody } from './vocabulary.ts';

/** An unbend request's slots, all but the edit's `exclude`, which every excluding feature's preview reads alike. */
export type RawUnbend = Omit<UnbendGhostRequest, 'feature' | 'exclude'>;

/** A rebend request's slots, all but the edit's `exclude`. */
export type RawRebend = Omit<RebendGhostRequest, 'feature' | 'exclude'>;

/** A picked face as the kernel takes it — `{shapeId, index}` — or null for anything else. */
function faceRef(raw: unknown): { shapeId: string; index: number } | null {
  const ref = raw as { shapeId?: unknown; index?: unknown } | null;
  return typeof ref?.shapeId === 'string' && ref.shapeId.length > 0 && Number.isSafeInteger(ref.index) && (ref.index as number) >= 0
    ? { shapeId: ref.shapeId, index: ref.index as number }
    : null;
}

/**
 * The unbend dialog's slots: the picked faces of its bends — none with
 * `all`, every bend of the part — and the face kept in place, null for the
 * part's first wall. An unbend has no operation: `op` is absent.
 */
export function parseUnbend(body: GhostBody): RawUnbend | string {
  if (body.op !== undefined && body.op !== null) {
    return 'Invalid op';
  }
  if (body.all !== undefined && body.all !== null && typeof body.all !== 'boolean') {
    return 'Invalid all';
  }
  const all = body.all === true;
  const raw = body.bends ?? [];
  if (!Array.isArray(raw) || raw.length > MAX_UNBEND_BENDS) {
    return 'Invalid unbend bends';
  }
  const bends = raw.map(faceRef);
  if (!bends.every((ref): ref is { shapeId: string; index: number } => ref !== null) || (!all && bends.length === 0)) {
    return 'Invalid unbend bends';
  }
  const fixed = body.fixed === undefined || body.fixed === null ? null : faceRef(body.fixed);
  if (body.fixed !== undefined && body.fixed !== null && fixed === null) {
    return 'Invalid fixed face';
  }
  return { bends: all ? [] : bends, all, fixed };
}

/** The rebend dialog's slot: the unbend it folds back, by call site. A rebend has no operation. */
export function parseRebend(body: GhostBody): RawRebend | string {
  if (body.op !== undefined && body.op !== null) {
    return 'Invalid op';
  }
  const unbend = body.unbend as { filePath?: unknown; line?: unknown } | null | undefined;
  if (unbend === undefined || unbend === null) {
    return { unbend: null };
  }
  if (typeof unbend.filePath !== 'string' || typeof unbend.line !== 'number') {
    return 'Invalid unbend reference';
  }
  return { unbend: { filePath: unbend.filePath, line: unbend.line } };
}
