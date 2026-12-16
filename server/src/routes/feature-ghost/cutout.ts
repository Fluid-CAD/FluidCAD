// Parsing the cut-out preview's slots.

import { CUTOUT_EXTENT, CUTOUT_THROUGH } from '../../apply-feature-edit/index.ts';
import type { CutoutGhostRequest } from '../../fluidcad-server/index.ts';
import { MAX_COPY_TARGETS } from '../apply-feature/index.ts';
import { parseSourceRefs } from './refs.ts';
import type { GhostBody } from './vocabulary.ts';

/** A cut-out request's slots, all but the edit's `exclude`, which every excluding feature's preview reads alike. */
export type RawCutout = Omit<CutoutGhostRequest, 'feature' | 'exclude'>;

/**
 * The cut-out dialog's slots: its profile sketch by call site; its extent
 * and its walls, each one of the statement's words, its default when
 * absent; and the solids it is scoped to, none for every part. A cut-out
 * only removes: `op` is absent or `remove`. It takes every region of its
 * profile.
 */
export function parseCutout(body: GhostBody): RawCutout | string {
  if (body.op !== undefined && body.op !== null && body.op !== 'remove') {
    return 'Invalid op';
  }
  const profile = body.profile;
  if (typeof profile?.filePath !== 'string' || typeof profile?.line !== 'number') {
    return 'Invalid profile reference';
  }
  const extent = body.extent ?? CUTOUT_EXTENT.words[0];
  if (!CUTOUT_EXTENT.has(extent)) {
    return 'Invalid extent';
  }
  const through = body.through ?? CUTOUT_THROUGH.words[0];
  if (!CUTOUT_THROUGH.has(through)) {
    return 'Invalid through';
  }
  const scope = parseSourceRefs(body.scope ?? []);
  if (!scope || scope.length > MAX_COPY_TARGETS) {
    return 'Invalid scope references';
  }
  return { profile: { filePath: profile.filePath, line: profile.line }, extent, through, scope };
}
