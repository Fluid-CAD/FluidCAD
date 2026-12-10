// flat pattern request validation (create).

import { validatePick, type Pick } from '../picks.ts';

/**
 * The flat pane's "Set": the face picked in the model that lies on the
 * bench, and the flatPattern statement it replaces when the part has one.
 */
export type FlatPatternRequest = {
  face: Pick;
  replace: { line: number; column: number } | null;
};

export function validateFlatPattern(body: any): FlatPatternRequest | { error: string } {
  const face = body?.face?.sub?.type === 'face' ? validatePick(body.face) : null;
  if (!face) {
    return { error: 'face must be the picked face {shapeId, sub: {type: "face", index}} that lies on the bench' };
  }
  const replace = body?.replace;
  if (replace === undefined || replace === null) {
    return { face, replace: null };
  }
  if (!Number.isInteger(replace.line) || replace.line < 1 || (replace.column !== undefined && (!Number.isInteger(replace.column) || replace.column < 0))) {
    return { error: 'replace must be the {line, column} of the flatPattern statement the new one replaces' };
  }
  return { face, replace: { line: replace.line, column: replace.column ?? 0 } };
}
