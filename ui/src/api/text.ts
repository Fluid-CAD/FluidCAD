// Text tool (fonts + outline preview).

import type { FontMeasure, FontMeasureRequest } from '../../../lib/io/drawing/imported-text.js';
import type { MeshLookup } from '../scene/scene-meshes';
import { engineFetch } from '../engine-transport/engine-transport';
import type { ValueExpr } from './wire';
import { getJson, postJson } from './internal/http';
import type { FeatureExprValue, FeatureRefValue } from './custom-features';

export type TextAlignOption = 'left' | 'center' | 'right';

/** With a path, the two distributed alignments join the align values. */
export type TextAlignValue = TextAlignOption | 'space-between' | 'space-around';

/**
 * The `text()` chain options the Text tool's dialog edits, each a literal or
 * the expression the statement computes it with: the numbers as bare
 * expression text (a number row's form), the string, the font, the flags and
 * the choices as `{ expr }` (a choice may also be a variable's `{ ref }`, as
 * a statement names one). The distributed alignments and the trailing three
 * options only apply with a path — the dialog sends defaults for them in
 * anchored mode.
 */
export type TextOptionValues = {
  /** The string, or the expression computing it (`` `rib-${n}` ``, `label`). */
  text: string | FeatureExprValue;
  /** `.size()` — the cap height; 10 renders no chain. */
  size: ValueExpr;
  /** Font family display name, or the expression naming it; null renders no `.font()` (registry default). */
  font: string | FeatureExprValue | null;
  /** `.weight()` in hundreds (700 renders `.bold()`), or the expression computing it; 400 renders no chain. */
  weight: number | FeatureRefValue | FeatureExprValue;
  /** `.italic()` — the flag, or the expression computing it; false renders no chain. */
  italic: boolean | FeatureExprValue;
  /** `.align()` — the alignment, or the expression computing it; `left` renders no chain. */
  align: TextAlignValue | FeatureRefValue | FeatureExprValue;
  /** `.lineSpacing()` — a multiplier on the font's line height; 1 renders no chain. */
  lineSpacing: ValueExpr;
  /** `.letterSpacing()` — extra advance between glyphs in mm; 0 renders no chain. */
  letterSpacing: ValueExpr;
  /** `.offset()` — normal shift off the path in mm; 0 renders no chain. */
  offset: ValueExpr;
  /** `.startAt()` — arc-length start shift in mm; 0 renders no chain. */
  startAt: ValueExpr;
  /** `.flip()` — inside/mirrored placement; false renders no chain, an expression renders `.flip(<expr>)`. */
  flip: boolean | FeatureExprValue;
};

/**
 * The text options as the layout preview takes them: every value a literal —
 * what the dialog's rows hold, or what their expressions come to. A row whose
 * expression the dialog cannot resolve leaves no outline to draw.
 */
export type TextPreviewOptions = {
  size: number;
  font: string | null;
  weight: number;
  italic: boolean;
  align: TextAlignValue;
  lineSpacing: number;
  letterSpacing: number;
  offset: number;
  startAt: number;
  flip: boolean;
};

export type TextPreviewRequest = {
  text: string;
  /** Baseline start in sketch-plane 2D coordinates (anchored form). */
  position?: [number, number];
  plane?: {
    origin: { x: number; y: number; z: number };
    normal: { x: number; y: number; z: number };
    xDirection: { x: number; y: number; z: number };
  };
  /** Lay the glyphs along this picked sketch geometry instead of a straight
   * baseline; the server resolves it against the rendered scene. */
  path?: { shapeId: string };
  options: TextPreviewOptions;
};

/**
 * One file of a share tree: its text, or a binary file (a project font) as
 * `{ b64: <standard base64> }` — the form the viewer link's `#files=` map
 * carries it in.
 */
export type ShareFileContent = string | { b64: string };

/** The rendered model's source tree for a viewer link — see the server's share route. */
export interface ShareFiles {
  fluidcadVersion: string;
  entry: string;
  files: Record<string, ShareFileContent>;
}

/**
 * The currently rendered model as a viewer link carries it. Throws with the
 * server's reason when the model cannot travel by link (no scene, an npm
 * import, a file outside the project) — the share dialog shows it.
 */
export async function getShareFiles(): Promise<ShareFiles> {
  const res = await engineFetch('api/share-files');
  const body = (await res.json().catch(() => null)) as (ShareFiles & { error?: string }) | null;
  if (!res.ok || !body) {
    throw new Error(body?.error ?? `Share failed (${res.status})`);
  }
  return body;
}

/**
 * The mesh payloads of `keys` the server still keeps (`POST /api/meshes`,
 * generators S6b) — what a scene's `meshRef`s need when the page's mesh
 * cache lacks them — and the keys it does not. Null when it does not answer.
 */
export function fetchMeshes(keys: string[]): Promise<MeshLookup | null> {
  return postJson<MeshLookup>('api/meshes', { keys });
}

/** The version of the engine serving this page and what it has (`EngineFacilities.update`), or null when the server doesn't answer. */
export async function getEngineInfo(): Promise<{ version: string | null; has?: unknown } | null> {
  const data = await getJson<{ version?: string; has?: unknown }>('api/health');
  return data && { version: typeof data.version === 'string' ? data.version : null, has: data.has };
}

/** The version of the engine serving this page, or null when the server doesn't answer. */
export async function getEngineVersion(): Promise<string | null> {
  return (await getEngineInfo())?.version ?? null;
}

/** A font family a text can be set in, and where its letters come from: a file of the project, FluidCAD's own, or the machine. */
export type FontChoice = {
  family: string;
  source: 'project' | 'bundled' | 'system';
  /** The files of a `project` family, project-relative. */
  files?: string[];
};

/** Every font family there is, the project's first, or null when the lookup fails. */
export async function getFonts(): Promise<FontChoice[] | null> {
  return (await getJson<{ fonts: FontChoice[] }>('api/fonts'))?.fonts ?? null;
}

/**
 * How the fonts installed where the sketch is built measure, for the texts
 * of a drawing being imported: one answer per request, in order. Null when
 * the server does not answer.
 */
export async function measureFonts(texts: FontMeasureRequest[], signal?: AbortSignal): Promise<FontMeasure[] | null> {
  const data = await postJson<{ measures: FontMeasure[] }>('api/font-measure', { texts }, signal);
  return data?.measures ?? null;
}

/**
 * World-space outline polylines (flat xyz runs) of the text laid out with
 * the given options — the Text tool's viewport preview. Null on failure.
 */
export async function getTextPreview(
  request: TextPreviewRequest,
  signal?: AbortSignal,
): Promise<{ polylines: number[][] } | null> {
  return postJson('api/text-preview', request, signal);
}
