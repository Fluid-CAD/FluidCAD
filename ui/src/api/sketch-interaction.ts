// Sketch interaction (fire-and-forget).

import type { SourceLocationParam } from './wire';
import { postFireAndForget } from './internal/http';

export function insertPoint(point: [number, number], sourceLocation: SourceLocationParam): void {
  postFireAndForget('api/insert-point', { point, sourceLocation });
}

/** Append `.guide()` to the statement at `sourceLocation` (Guide toggle). */
export function addGuide(sourceLocation: SourceLocationParam): void {
  postFireAndForget('api/add-guide', { sourceLocation });
}

/** Strip the `.guide()` from the statement at `sourceLocation` (Guide toggle). */
export function removeGuide(sourceLocation: SourceLocationParam): void {
  postFireAndForget('api/remove-guide', { sourceLocation });
}

export function insertGeometry(
  statement: string,
  sketchSourceLocation: SourceLocationParam,
  newVariable?:
    | { name: string; initializer: string }
    | { name: string; initializer: string }[]
    | null,
): void {
  // A single declaration travels as a plain object, matching the original
  // wire shape; arrays are reserved for multi-variable commits.
  const normalized = Array.isArray(newVariable)
    ? (newVariable.length === 0 ? null : newVariable.length === 1 ? newVariable[0] : newVariable)
    : newVariable ?? null;
  postFireAndForget('api/insert-geometry', {
    statement,
    sketchSourceLocation,
    newVariable: normalized,
  });
}
