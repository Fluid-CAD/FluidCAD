// Flat pattern (sheet metal step 15).

import { engineFetch } from '../engine-transport/engine-transport';
import { JSON_HEADERS } from './internal/http';

/** A point of a flat, in the document's unit: x to the right, y up, the flat's lower-left corner at the origin. */
export type FlatPoint = [number, number];

/** A wall of a flat: where it lies, and its faces in the folded part (the viewer's face indices of the part's solid). */
export type FlatWallView = { id: number; label: string; loops: FlatPoint[][]; faces: number[] };

/** A bend of a flat: one row of the bend table. Up when the flange rises toward the viewer, the fixed face on the bench. */
export type FlatBendView = {
  id: number;
  number: number;
  angle: number;
  direction: 'up' | 'down';
  radius: number;
  kFactor: number;
  allowance: number;
  /** Set for a bend rolled on a cone: angle about the cone's axis, radius and allowance where it is widest. */
  conical?: true;
  length: number;
  lines: FlatPoint[][];
  extents: FlatPoint[][];
  loops: FlatPoint[][];
  faces: number[];
};

/**
 * A face of a sheet metal part that lies on the bench, named so that it is
 * found again after a rebuild: the statement that built its wall, which of
 * that statement's walls, and the side. What an answer's `fixed.face`
 * carries and the next request sends back. Never a scene id or a face
 * index: those are new with every render.
 */
export type FlatFaceRef = { statement: { filePath: string; line: number; column: number }; wall: number; side: 'a' | 'b' };

/** A face picked on the folded part, by its index among the faces of the part's solid (`part`: the solid's id). */
export type FlatFacePick = { part?: string; face: number };

/** The face a request puts on the bench for one part: just picked, or as an answer named it. */
export type FlatFaceRequest = FlatFacePick | FlatFaceRef;

/** One sheet metal part's flat pattern, seen from above with the fixed face on the bench — `GET /api/flat-pattern`. */
export type FlatPatternView = {
  shapeId: string;
  partName: string | null;
  label: string;
  /** On an assembly: how many of the part it holds (its instances, nested ones and replicas counted). Absent on a part. */
  quantity?: number;
  /** On an assembly: the configuration the part was inserted with; absent for the literals. */
  configuration?: string;
  /** On an assembly: the part's instances, in insert order. */
  instances?: { id: string; name: string }[];
  unit: string;
  thickness: number;
  /**
   * The wall that stays fixed: `explicit` when the request chose it (false
   * for the default, the part's first wall), and then `face`, how the next
   * request names that face.
   */
  fixed: { wall: number | null; label: string | null; explicit: boolean; face: FlatFaceRef | null };
  error: { reason: string; message: string; hint: string | null; faces: number[] } | null;
  size: { width: number; height: number } | null;
  area: number | null;
  loops: FlatPoint[][];
  cuts: FlatPoint[][];
  walls: FlatWallView[];
  bends: FlatBendView[];
};

/** The kinds of line a flat pattern export writes, each on its own layer. */
export type FlatLineKind = 'outer' | 'inner' | 'bend-up' | 'bend-down' | 'bend-extent';

export type FlatLineType = 'continuous' | 'dashed' | 'chain';

/** One row of the layer table. `color` is an AutoCAD colour index, 1–255. */
export type FlatLayerRow = { kind: FlatLineKind; name: string; color: number; lineType: FlatLineType; export: boolean };

/** Changes to the default table, by kind and cell. */
export type FlatLayerOverrides = Partial<Record<FlatLineKind, Partial<Omit<FlatLayerRow, 'kind'>>>>;

/** `GET /api/project/flat-export`: the table the export uses, the project's saved changes and the defaults. */
export type FlatExportTable = {
  layers: FlatLayerRow[];
  overrides: FlatLayerOverrides;
  defaults?: FlatLayerRow[];
  labels?: Record<FlatLineKind, string>;
  /** Why the project's saved table could not be used (the defaults then are). */
  problem?: string;
};

/**
 * Every sheet metal part's flat pattern of the scene on screen; null when
 * there is none to ask (no scene, an older engine). `fixed` puts a face on
 * the bench for the parts it names, at most one a part; the server keeps
 * none of it, so every request says it again. Throws with the server's
 * reason when a picked face is not in the scene (a 400).
 */
export async function getFlatPatterns(signal?: AbortSignal, fixed: readonly FlatFaceRequest[] = []): Promise<FlatPatternView[] | null> {
  const query = fixed.length > 0 ? `?fixed=${encodeURIComponent(JSON.stringify(fixed))}` : '';
  let res: Response;
  try {
    res = await engineFetch(`api/flat-pattern${query}`, { signal });
  } catch {
    return null;
  }
  const body = await res.json().catch(() => null);
  if (res.status === 400) {
    // A face the scene cannot find: the reason is for whoever picked it.
    throw new Error(body?.error || 'The face could not be found in the model.');
  }
  return res.ok && Array.isArray(body?.parts) ? body.parts : null;
}

/**
 * What provider `id` answers about the scene on screen for `args`
 * (`GET /api/query/:id`), plain JSON. The engine keeps each answer per
 * render and arguments, so asking again before the next render costs
 * nothing. Null when there is none to ask (nothing rendered, an engine that
 * predates providers, the server out of reach or the request aborted), and
 * when the provider answers null. Throws with the server's reason for
 * arguments the provider refuses (a 400) and for a provider nobody
 * registered (a 404 that lists the ids there are).
 */
export async function queryProvider<T = unknown>(id: string, args?: unknown, signal?: AbortSignal): Promise<T | null> {
  const query = args === undefined ? '' : `?args=${encodeURIComponent(JSON.stringify(args))}`;
  let res: Response;
  try {
    res = await engineFetch(`api/query/${encodeURIComponent(id)}${query}`, { signal });
  } catch {
    return null;
  }
  const body = await res.json().catch(() => null);
  if (res.status === 400 || (res.status === 404 && Array.isArray(body?.providers))) {
    throw new Error(body?.error || `The engine could not answer "${id}".`);
  }
  return res.ok && body !== null && typeof body === 'object' && 'value' in body ? (body.value ?? null) as T | null : null;
}

/** The layer table the flat pattern export uses; null when the server cannot say. */
export async function getFlatExportLayers(): Promise<FlatExportTable | null> {
  try {
    const res = await engineFetch('api/project/flat-export');
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

/** Save the layer table's changes in the project (null: back to the defaults). Throws with the server's reason. */
export async function saveFlatExportLayers(layers: FlatLayerOverrides | null): Promise<FlatExportTable> {
  const res = await engineFetch('api/project/flat-export', { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify({ layers }) });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(body?.error || 'The layer table could not be saved');
  }
  return body;
}
