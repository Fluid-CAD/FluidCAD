import type { SourceLocation } from "../../common/scene-object.js";
import type { SheetSide } from "./sheet-record.js";

/**
 * A face of the folded part picked to lie on the bench: `face` is its
 * index among the solid's faces (the viewer's order — a flat pattern's
 * `walls[].faces` lists each wall's), `part` the solid's id or the part's
 * name, which may be left out when the scene has one sheet metal part.
 */
export type FlatFacePick = { part?: string; face: number };

/**
 * A face on the bench named so that it is found again after a rebuild:
 * the statement that built its wall, which of the walls that statement
 * built (in the order its tools recorded them), and the side. Never
 * geometry — a scene id is new every render and a face index moves when
 * the model changes — so the same file gives the same wall.
 */
export type FlatFaceRef = { statement: SourceLocation; wall: number; side: SheetSide };

/** The face a request puts on the bench for one part: picked on the folded part, or named as an answer named it. */
export type FlatFaceRequest = FlatFacePick | FlatFaceRef;

/** A request for a face on the bench the scene cannot answer: a part it does not hold, a face past the part's faces. */
export class FlatFaceRequestError extends Error {
  constructor(message: string, readonly parts?: string[]) {
    super(message);
    this.name = 'FlatFaceRequestError';
  }
}

/**
 * A request's faces for the bench, read and checked before the engine is
 * asked: what a route does with the `fixed` it was sent. No kernel here.
 */
export class FlatFaceRequests {
  /** Whether a request names its face by statement, wall and side. */
  static isRef(request: FlatFaceRequest): request is FlatFaceRef {
    return (request as FlatFaceRef).statement !== undefined;
  }

  /**
   * What is wrong with a request's `fixed` as it arrived (parsed JSON), in
   * words for whoever sent it; null when it reads as a list of faces.
   */
  static check(value: unknown): string | null {
    if (!Array.isArray(value)) {
      return 'it must be a list of faces: { part, face } for a face picked on the folded part, or { statement, wall, side } as a flat pattern answered it in fixed.face.';
    }
    for (const entry of value) {
      const problem = FlatFaceRequests.checkOne(entry);
      if (problem) {
        return problem;
      }
    }
    return null;
  }

  /** As {@link check}, for one face. */
  static checkOne(value: unknown): string | null {
    const isCount = (n: unknown) => typeof n === 'number' && Number.isInteger(n) && n >= 0;
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return 'a face is { part, face } or { statement, wall, side }.';
    }
    const entry = value as Record<string, unknown>;
    if (entry.statement !== undefined) {
      const at = entry.statement as Record<string, unknown> | null;
      if (typeof at !== 'object' || at === null || typeof at.filePath !== 'string' || !isCount(at.line) || !isCount(at.column)) {
        return 'statement must be { filePath, line, column }: where the statement that built the wall is.';
      }
      if (!isCount(entry.wall)) {
        return 'wall must be a whole number, 0 or more: which of the statement\'s walls.';
      }
      if (entry.side !== 'a' && entry.side !== 'b') {
        return 'side must be "a" or "b".';
      }
      return null;
    }
    if (!isCount(entry.face)) {
      return 'face must be a whole number, 0 or more: the index of a face of the folded part.';
    }
    if (entry.part !== undefined && (typeof entry.part !== 'string' || entry.part.trim() === '')) {
      return 'part must be a sheet metal part\'s shape id or name.';
    }
    return null;
  }
}
