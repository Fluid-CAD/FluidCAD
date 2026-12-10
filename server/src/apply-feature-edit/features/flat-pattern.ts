// flatPattern(): the statement that says which wall of a sheet metal part
// stays fixed in its flat pattern, and which of its faces lies on the bench.

import { renderSelectorPartExpr } from '../render/selectors.ts';
import type { ApplyFeatureEditSpec } from '../spec.ts';

/** The callee the flat pattern statement calls. */
export const FLAT_PATTERN_CALLEE = 'flatPattern';

/**
 * A `flatPattern(<face>)` statement's create payload. The face is the one
 * selector part of the spec; `replace` names the flatPattern statement the
 * new one takes the place of (the flat pane's "Set" on a part that has one
 * already), removed in the same edit.
 */
export type FlatPatternEditOptions = {
  replace: { line: number; column: number } | null;
};

/** `flatPattern(base.endFaces())`: the picked face's selector as its one argument. */
export function renderFlatPatternStatement(
  parts: ApplyFeatureEditSpec['parts'],
  varFor: (producer: number) => string | null,
): string {
  const part = parts[0];
  return `${FLAT_PATTERN_CALLEE}(${renderSelectorPartExpr(part, part.producer === null ? null : varFor(part.producer), varFor)})`;
}

export function validFlatPatternOptions(options: unknown): options is FlatPatternEditOptions {
  const o = options as FlatPatternEditOptions | undefined;
  if (o === undefined || o === null || typeof o !== 'object') {
    return false;
  }
  return o.replace === null
    || (o.replace !== undefined && Number.isInteger(o.replace.line) && o.replace.line >= 1
      && Number.isInteger(o.replace.column) && o.replace.column >= 0);
}

/** Why a flat pattern create spec cannot be written, or null: one face, its options well formed. */
export function flatPatternCreateError(spec: ApplyFeatureEditSpec): string | null {
  if (!validFlatPatternOptions(spec.flatPattern)) {
    return 'malformed flat pattern edit spec';
  }
  if (spec.parts.length !== 1 || spec.producers.length === 0) {
    return 'malformed flat pattern edit spec: it takes one face';
  }
  return null;
}
