// Drag / position updates (fire-and-forget).

import { engineFetch } from '../engine-transport/engine-transport';
import type { SourceLocationParam } from './wire';
import { JSON_HEADERS, postFireAndForget } from './internal/http';

/** One statement's worth of a solved-sketch drag write-back (P4). */
export type SketchPositionEditParam = {
  sourceLine: number;
  points?: {
    pointIndex: number;
    position: [number, number];
    /** Statement-time literal value from the payload — drift guard. */
    expected?: [number, number];
  }[];
  /** Scalar dimension of the base call (circle diameter). */
  scalar?: { value: number; expected?: number };
  /** An ellipse's solved semi-radii: its 2nd / 3rd arguments (`expected`
   * guards each). */
  radii?: { rx?: { value: number; expected?: number }; ry?: { value: number; expected?: number } };
  /** An ellipse's solved rotation (degrees): its trailing 4th argument,
   * rewritten when present (`expected` guards it) and appended when the
   * statement carries only the three. */
  rotation?: { value: number; expected?: number };
};

/**
 * Batch write-back of a solved-sketch drag: every drifted literal across
 * multiple statements in one buffer edit (one undo step). Unlike the legacy
 * fire-and-forget position calls this answers with the edit's true outcome —
 * a refusal means the source did NOT change and the caller must reset its
 * preview to the payload state.
 */
export async function updateSketchPositions(
  edits: SketchPositionEditParam[],
  filePath?: string,
): Promise<{ success: boolean; reason?: string }> {
  try {
    const res = await engineFetch('api/update-sketch-positions', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ edits, filePath }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      return { success: false, reason: body?.reason ?? body?.error ?? `Request failed (${res.status})` };
    }
    return body ?? { success: false, reason: 'Empty server response' };
  } catch {
    return { success: false, reason: 'Could not reach the FluidCAD server' };
  }
}

/**
 * Rewrite one scalar of the statement at `sourceLocation`: the
 * `dimensionOffset`-th non-array argument from the END of the call
 * `dimensionCall` names (a constraint's value, an ellipse's radius). The
 * callee filter is what the read (`getDimensionExpression`) applies, so a
 * chained statement rewrites the argument the user saw, never the outer
 * call's.
 */
export function updateDimensionExpression(
  expression: string,
  sourceLocation: SourceLocationParam,
  sketchSourceLine: number | null,
  newVariable?: { name: string; initializer: string } | null,
  dimensionOffset?: number,
  dimensionCall?: string | null,
): void {
  postFireAndForget('api/update-dimension-expression', {
    expression,
    sourceLocation,
    sketchSourceLine,
    newVariable: newVariable ?? null,
    dimensionOffset: dimensionOffset ?? 0,
    dimensionCall: dimensionCall ?? null,
  });
}
