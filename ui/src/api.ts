import type { VariableInfo } from './ui/expression-input';
import type { LengthUnit } from './units/units';
import type { ContactEntity } from '../../lib/assembly-solver/types.js';
import type { FontMeasure, FontMeasureRequest } from '../../lib/io/drawing/imported-text.js';
import type { MeshLookup } from './scene/scene-meshes';
import type { HtmlViewEntry, HtmlViewFileRequest, HtmlViewReport } from './workspace/html-view-workspace';
import type {
  GlobalParamsSnapshot,
  SceneObjectMesh,
  SceneObjectRender,
  SerializedAssemblyConnector,
  SerializedAssemblyInstance,
  SerializedAssemblyMate,
  SourceLocation,
  UIConfigurations,
  Vec3Data,
} from './types';
import { engineImages } from './engine-transport/engine-images';
import { engineFetch } from './engine-transport/engine-transport';

export type { SourceLocation };

/**
 * A dialog numeric slot on the wire: a plain number, or verbatim expression
 * text (`height`, `h * 2`) committed by an expression field. The server
 * renders expressions as-is into the statement.
 */
export type ValueExpr = number | string;

/** A `const <name> = <initializer>` declaration an expression field committed. */
export type NewVariable = { name: string; initializer: string };

export type SourceLocationParam = { filePath?: string; line: number; column: number };

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/**
 * Lengths/areas are in the document's unit (`unit` names it): `areaMm2` is a
 * field NAME kept for compatibility, not a promise of mm².
 */
/**
 * The surface or the curve a picked face or edge belongs to, measured whole.
 * Absent for a solid's faces and edges, and from servers that predate it.
 */
export type OwnerMeasure = { kind: 'surface'; area: number } | { kind: 'curve'; length: number };

export type FaceProperties = {
  surfaceType: 'plane' | 'circle' | 'cylinder' | 'sphere' | 'torus' | 'cone' | 'revolved' | 'extruded' | 'freeform';
  /** True when the kind was recovered from a free-form surface: a flat or round face a loft or an import stores as a B-spline. Absent on servers predating it. */
  recovered?: boolean;
  areaMm2?: number;
  radius?: number;
  majorRadius?: number;
  minorRadius?: number;
  halfAngleDeg?: number;
  owner?: OwnerMeasure;
  /** The document unit the values are in; absent on servers predating units (mm). */
  unit?: LengthUnit;
};

/** Lengths are in the document's unit (`unit` names it). */
export type EdgeProperties = {
  /** `other` is a hyperbola, a parabola or an offset curve. */
  curveType: 'line' | 'circle' | 'arc' | 'ellipse' | 'spline' | 'other';
  /** The edge returns to its start: a full circle, a full ellipse, a closed spline. Absent on servers predating it. */
  closed?: boolean;
  /** The edge lies in one plane. Absent on servers predating it. */
  planar?: boolean;
  length?: number;
  radius?: number;
  majorRadius?: number;
  minorRadius?: number;
  owner?: OwnerMeasure;
  /** The document unit the values are in; absent on servers predating units (mm). */
  unit?: LengthUnit;
};

/**
 * One entry of the merged materials list: the built-ins, the project's
 * `fluidcad.json` map, then the user's global list (Settings → Materials)
 * for the ids the project does not hold yet.
 */
export type Material = {
  /** The id `.material('…')` takes — `fluidcad-…` for a built-in, the map key for a custom entry. */
  id: string;
  name: string;
  density: number;
  /** One of g/cm³, kg/m³, g/mm³, lbs/in³. */
  densityUnit: string;
  /** `global`: not in the project yet — picking it for a part copies it into `fluidcad.json`. */
  source: 'builtin' | 'project' | 'global';
};

/**
 * A part's material as `GET /api/part-properties` reports it: the resolved
 * entry (with `densityGcm3`), or just `{ id }` when the id is not in the
 * merged list (then `PartProperties.warning` says so).
 */
export type PartMaterialSummary = {
  id: string;
  name?: string;
  density?: number;
  densityUnit?: string;
  source?: 'builtin' | 'project';
  densityGcm3?: number;
};

/**
 * The aggregate over a part's final solids. Like {@link ShapeProperties},
 * `volumeMm3` / `surfaceAreaMm2` are field NAMES: the values are in `unit`.
 * `massG` is always grams, present only with a resolvable material.
 */
export type PartProperties = {
  partId: string;
  name: string;
  shapeIds: string[];
  solidCount: number;
  volumeMm3: number;
  surfaceAreaMm2: number;
  centroid: { x: number; y: number; z: number };
  material: PartMaterialSummary | null;
  massG?: number;
  /** `Unknown material: <id>` when the part names an id the list lacks. */
  warning?: string;
  unit?: LengthUnit;
};

/**
 * Values are in the document's unit (`unit` names it): `volumeMm3` /
 * `surfaceAreaMm2` are field NAMES kept for compatibility — an inch document
 * reports in³ / in² under them.
 */
export type ShapeProperties = {
  /** What the shape is; absent on servers that measured solids only. */
  kind?: 'solid' | 'surface' | 'face' | 'curve' | 'vertex';
  /** Solids only: a surface encloses no volume. */
  volumeMm3?: number;
  /** Solids, surfaces and faces. */
  surfaceAreaMm2?: number;
  /** Curves only. */
  length?: number;
  centroid: { x: number; y: number; z: number };
  boundingBox?: { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } };
  /** The document unit the values are in; absent on servers predating units (mm). */
  unit?: LengthUnit;
};

export type ImportResult = {
  success: boolean;
  fileName?: string;
  error?: string;
  /** Solids the import produced (absent from older servers). */
  solidCount?: number;
  /** Solids, surfaces and curves the import produced (absent from older engines). */
  contents?: { solids: number; surfaces: number; curves: number };
  /** Unit names the STEP file declared (absent from older servers). */
  sourceUnits?: { length: string[]; angle: string[] };
};

export type MeasureVec = { x: number; y: number; z: number };

export type MeasureDistanceValue = {
  value: number;
  from: MeasureVec;
  to: MeasureVec;
};

/** A rigid world pose — where an assembly instance sits, in the assembly's unit. */
export type MeasurePose = {
  position: MeasureVec;
  quaternion: { x: number; y: number; z: number; w: number };
};

/** One assembly instance's live world pose, as the whole-assembly export ships it. */
export type ExportInstancePose = { instanceId: string } & MeasurePose;

export type ExportFormat = 'step' | 'stl' | 'dxf' | 'svg';

/**
 * The six views a drawing export (DXF, SVG) can draw, named as the server's
 * standard planes are: `top` is the model seen from +Z, drawn on XY.
 */
export type ExportDrawingView = 'top' | 'bottom' | 'front' | 'back' | 'right' | 'left';

/** The per-format knobs of `POST /api/export` — the same for either selector. */
export type ExportFormatOptions = {
  /** STEP: write face colours (XCAF) or plain geometry. */
  includeColors?: boolean;
  /** STL: meshing preset, `custom` reads the two deflections. */
  resolution?: 'coarse' | 'medium' | 'fine' | 'custom';
  /** STL: write millimetres (slicers assume them) or the document's own unit. */
  scaleTo?: 'mm' | 'document';
  customAngularDeflectionDeg?: number;
  customLinearDeflection?: number;
  /** DXF, SVG: the standard plane the solids are drawn on, by its view name. Required for a drawing, refused for STEP and STL. */
  plane?: ExportDrawingView;
  /** DXF, SVG: draw the edges behind the model too, dashed, on their own layer. */
  hiddenLines?: boolean;
  /** DXF, SVG: draw smooth (tangent) edges, on their own layer. */
  tangentEdges?: boolean;
  /** SVG only: the lines' width in millimetres on paper; the server's default is 0.25. Refused with any other format. */
  strokeWidth?: number;
  /** SVG only: the blank border around the drawing, in millimetres; the server's default is 5. Refused with any other format. */
  margin?: number;
};

/**
 * An exported file with what the server had to say about it — a drawing
 * whose curves had to be approximated says so in `warnings`.
 */
export type ExportResult = { blob: Blob; warnings: string[] };

/** The response header a drawing export's warnings travel in: a URI-encoded JSON array of strings. */
const EXPORT_WARNINGS_HEADER = 'X-FluidCAD-Export-Warnings';

/**
 * What an `EngineClient.exportShapes` answered, as an {@link ExportResult}:
 * a host that answers with the bare file has no warnings.
 */
export function toExportResult(exported: Blob | ExportResult): ExportResult {
  // By shape, not `instanceof`: a host's file may be a Blob of another realm (a worker's, a frame's).
  return 'blob' in exported && Array.isArray(exported.warnings) ? exported : { blob: exported as Blob, warnings: [] };
}

/** The warnings of an export response; none when the header is absent or is not the list it should be. */
export function parseExportWarnings(header: string | null): string[] {
  if (!header) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(decodeURIComponent(header));
    return Array.isArray(parsed) ? parsed.filter((w): w is string => typeof w === 'string' && w.length > 0) : [];
  } catch {
    return [];
  }
}

/** `shapeIds: "all"` — every solid and surface of the scene the export comes from (a configuration's own render when it is not on screen). */
export const EVERY_SOLID = 'all' as const;

/** A shapes export's selector: ids of the scene on screen, or {@link EVERY_SOLID}. */
export type ShapeSelection = string[] | typeof EVERY_SOLID;

/**
 * The body of `POST /api/export`. Exactly one selector: `shapeIds` exports
 * the listed bodies each in its own frame (a part template, a solid or a
 * surface of a part scene), or with {@link EVERY_SOLID} every solid and
 * surface of the scene exported — so a configuration row that adds or drops a body exports its
 * own set, where listed ids it does not build are refused; `assembly`
 * exports every instance of the current assembly where it sits. `poses` must
 * cover every instance — they are this viewer's live world poses, the parts
 * as dragged and driven on screen; a client that omits them gets the engine's
 * own solve of the mates from the statement poses instead.
 */
export type ExportRequestBody = (
  | { format: ExportFormat; shapeIds: ShapeSelection; assembly?: undefined }
  | { format: ExportFormat; assembly: { poses: ExportInstancePose[] }; shapeIds?: undefined }
) & ExportFormatOptions & ExportConfigurationOption;

/**
 * `configuration`: the `configurations()` row to export (`'Default'` for the
 * literals). The row on screen exports the live scene; any other is rendered
 * for the request alone — the session's row and the viewer are untouched —
 * and an assembly from that render sits where the engine solves its mates
 * (the live poses belong to the row on screen). Omitted: the scene on screen.
 */
export type ExportConfigurationOption = { configuration?: string };

export type MeasureEntityRef = {
  shapeId: string;
  kind: 'face' | 'edge';
  index: number;
  /**
   * Assembly context: the owning instance (two instances of one part share
   * a shapeId) and its live world pose in this viewer. The engine measures
   * the entity where that pose puts it; without a pose it places the
   * instance where its own solve of the mates does.
   */
  instanceId?: string;
  pose?: MeasurePose;
};

export type MeasureEntityInfo = {
  ref: MeasureEntityRef;
  geomType: string;
  area?: number;
  length?: number;
  radius?: number;
};

export type MeasurePrimaryKey =
  | 'parallelDist'
  | 'centerDist'
  | 'axisDist'
  | 'minDist'
  | 'angle'
  | 'totalArea'
  | 'totalLength';

/** Every length/area is in the document's unit (`unit` names it); angles in degrees. */
export type MeasureResult = {
  entities: MeasureEntityInfo[];
  /** The document unit the values are in; absent on servers predating units (mm). */
  unit?: LengthUnit;
  primary: MeasurePrimaryKey;
  primaryLabel: string;
  minDist?: MeasureDistanceValue;
  maxDist?: MeasureDistanceValue;
  parallelDist?: MeasureDistanceValue;
  centerDist?: MeasureDistanceValue;
  axisDist?: MeasureDistanceValue;
  angleDeg?: number;
  angleLabel?: string;
  totalArea?: number;
  totalLength?: number;
};

export interface UserPreferences {
  theme: string;
  /** How large the chrome's controls are (Settings → Appearance, `ui/density.ts`). Default 'auto'. */
  uiDensity?: 'auto' | 'compact' | 'comfortable';
  /**
   * Pen mode in the 3D view (`input/input-mode.ts`): 'auto' until the user
   * touches its switch, then what they said. Default 'auto'.
   */
  penMode?: 'auto' | 'on' | 'off';
  showGrid: boolean;
  /** Part-view connector gizmos visible. Default true. */
  showConnectors?: boolean;
  cameraMode: 'perspective' | 'orthographic';
  showBuildTimings: boolean;
  measureLengthUnit?: LengthUnit;
  /** Grid pitch follows zoom. Default true. */
  gridAdaptive?: boolean;
  /** Adaptive grid: minimum minor-cell width in px. Default 20. */
  gridMinCellPx?: number;
  /** Fixed grid: minor pitch per document unit (may be partial on disk). */
  gridFixedSpacing?: Partial<Record<LengthUnit, number>>;
  /** Fixed grid: major line every N minor cells. Default 10. */
  gridMajorEvery?: number;
  /** Tangent (G1) edges drawn dimmed toward the face colour. Default false. */
  dimTangentEdges?: boolean;
  /** Code-editor pane open at startup. Default false. */
  editorOpen?: boolean;
  /** Code-editor pane width, in px. */
  editorWidth?: number;
  /** Code-editor font family; empty or absent means the editor's own default stack. */
  editorFontFamily?: string;
  /** Code-editor font size, px. Default 13. */
  editorFontSize?: number;
  /** Code-editor lines wrap at the pane edge. Default false. */
  editorWordWrap?: boolean;
  /** Sketch snap radius, screen px. Default 15. */
  snapRadiusPx?: number;
  /** Sketch hover/pick radius, screen px. Default 12. */
  pickRadiusPx?: number;
  /** The unit a new project is scaffolded in. Default mm. */
  defaultProjectUnit?: LengthUnit;
  /** Which of a sketch's children the timeline lists. Default 'all'. */
  timelineSketchChildren?: TimelineSketchChildren;
  /** The timeline lists a sketch's constraints. Default true. */
  timelineShowConstraints?: boolean;
  /** The timeline lists a sketch's region declarations. Default false. */
  timelineShowRegions?: boolean;
  /** Most threads the kernel runs a boolean or a mesh on, which is also how many workers it starts with. Default: one per CPU, at most 8. */
  maxWorkers?: number;
  /** The user's own materials (Settings → Materials), in the `fluidcad.json` map shape; a pick copies one into the project. */
  materials?: ProjectMaterials;
  /** Settings → Packages "Library folder": an absolute path, or empty for the default. */
  packageLibraryPath?: string;
  /** Settings → Packages "New packages go to". Default 'library'. */
  packageInstallTarget?: PackageTarget;
  /** The packages whose custom features were pinned to the toolbar whole, by name (before pins were per tool). Default none. */
  toolbarPackages?: string[];
  /** The tools pinned to the toolbar from a dropdown, by pin key. Default none. */
  toolbarTools?: string[];
  /** The tools Quick Find shows before a word is typed, by tool id; null (or absent) means its defaults. */
  quickFindPins?: string[] | null;
  /** The in-app agent panel (Settings → Agent). */
  agent?: AgentPreferences;
}

export interface AgentPreferences {
  /** The agent a new chat starts with; null until the user picks one. `api`: on the provider of `apiModel`. */
  defaultAgent: 'claude' | 'codex' | 'api' | null;
  /** Absolute path to the `claude` binary, overriding detection. */
  claudePath?: string;
  /** Absolute path to the `codex` binary, overriding detection. */
  codexPath?: string;
  /** Claude Code model (alias or full name); absent means Claude Code's own default. */
  claudeModel?: string;
  /** Codex model id; absent means Codex's own default. */
  codexModel?: string;
  /** Before per-agent efforts: one effort for both, read when the agent's own is absent. */
  effort?: 'low' | 'medium' | 'high';
  /** Claude Code's `--effort` (low, medium, high, xhigh, max); absent means its own default. */
  claudeEffort?: string;
  /** Codex's reasoning effort (each model lists its own); absent means the model's default. */
  codexEffort?: string;
  /** The `api` agent's last-used model, with its provider: `<providerId>/<model>`. */
  apiModel?: string;
  /** The `api` agent's effort (each model lists its own); absent means the model's default. */
  apiEffort?: string;
  /** The `api` agent's custom (OpenAI-compatible) servers; the built-in providers are implicit. Keys are never here. */
  providers?: AgentProviderConfig[];
  /** Ask before every edit (default), or apply project edits without asking. */
  permissionMode: 'ask' | 'auto-edits';
  /** The agent installs hub packages without asking ("Always" on an install's card). Absent: it asks. */
  alwaysAllowInstalls?: boolean;
}

/**
 * A provider of the `api` agent as kept in the preferences
 * (docs/agent-chat-plan.md Appendix A.3, §20.2): in practice a custom
 * OpenAI-compatible server such as Ollama or LM Studio. `id` is a slug
 * (`^[a-z0-9][a-z0-9-]{0,31}$`, not a built-in id) and the first part of its
 * models' ids. Its key, if any, is stored apart (`PUT api/agent/providers/:id/key`).
 */
export type AgentProviderConfig = {
  id: string;
  kind: 'anthropic' | 'openai' | 'openrouter' | 'openai-compatible';
  label: string;
  /** Required for `openai-compatible`; http or https. */
  baseURL?: string;
  /** A manual model list, for a server whose models cannot be listed. */
  models?: string[];
  /** What the server is set to, in tokens (local models). */
  contextWindow?: number;
  /** Whether to send images; off by default for `openai-compatible`. */
  images?: boolean;
};

/** Which of a sketch's children the timeline lists: every row, or only the features that open an edit dialog. */
export type TimelineSketchChildren = 'all' | 'editable';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const JSON_HEADERS = { 'Content-Type': 'application/json' };

function postFireAndForget(url: string, body?: unknown): void {
  engineFetch(url, {
    method: 'POST',
    headers: body !== undefined ? JSON_HEADERS : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  }).catch((err) => console.error(`POST ${url} failed:`, err));
}

async function postJson<T>(url: string, body: unknown, signal?: AbortSignal): Promise<T | null> {
  try {
    const res = await engineFetch(url, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify(body),
      signal,
    });
    if (!res.ok) {
      return null;
    }
    return (await res.json()) as T;
  } catch (err: any) {
    if (err?.name !== 'AbortError') {
      console.error(`POST ${url} failed:`, err);
    }
    return null;
  }
}

async function getJson<T>(
  url: string,
  params?: Record<string, string | number>,
  signal?: AbortSignal,
): Promise<T | null> {
  try {
    let fullUrl = url;
    if (params) {
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(params)) {
        qs.set(k, String(v));
      }
      fullUrl += '?' + qs.toString();
    }
    const res = await engineFetch(fullUrl, { signal });
    if (!res.ok) {
      return null;
    }
    return (await res.json()) as T;
  } catch (err: any) {
    if (err?.name !== 'AbortError') {
      console.error(`GET ${url} failed:`, err);
    }
    return null;
  }
}

// ---------------------------------------------------------------------------
// Sketch interaction (fire-and-forget)
// ---------------------------------------------------------------------------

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


// ---------------------------------------------------------------------------
// Text tool (fonts + outline preview)
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// Live dialog geometry ("ghost")
// ---------------------------------------------------------------------------

/**
 * A live geometry request for the open feature dialog. "Ghost" throughout, to
 * keep it apart from the dialogs' statement-text *preview* — this is the
 * translucent body drawn in the viewport, not the source line in the panel.
 *
 * The profile is always an explicit source ref, so one request shape serves
 * the create dialog and the edit dialog alike: the client resolves "keep the
 * current profile" to the statement's own sketch before asking.
 */
export type FeatureGhostRequest =
  | ExtrudeGhostRequest
  | RibGhostRequest
  | TabGhostRequest
  | FlangeGhostRequest
  | ContourFlangeGhostRequest
  | LoftedFlangeGhostRequest
  | HemGhostRequest
  | CutoutGhostRequest
  | UnbendGhostRequest
  | RebendGhostRequest
  | BendGhostRequest
  | JogGhostRequest
  | HoleGhostRequest
  | RevolveGhostRequest
  | SweepGhostRequest
  | LoftGhostRequest
  | FilletGhostRequest
  | ShellGhostRequest
  | HelixGhostRequest
  | IntersectionCurveGhostRequest
  | ProjectedCurveGhostRequest
  | OffsetCurveGhostRequest
  | BridgeGhostRequest
  | CompositeCurveGhostRequest
  | ThickenGhostRequest
  | OffsetSurfaceGhostRequest
  | FillGhostRequest
  | DeleteFaceGhostRequest
  | RepeatGhostRequest
  | CopyGhostRequest
  | MirrorGhostRequest
  | SplitGhostRequest
  | RotateGhostRequest
  | TranslateGhostRequest
  | PlaneGhostRequest
  | OffsetGhostRequest
  | Fillet2DGhostRequest
  | Copy2DGhostRequest
  | Mirror2DGhostRequest
  | CustomGhostRequest;

/** One edge of a sketch, by the source line of the statement that drew it. */
export type RegionEdgeRef = {
  line: number;
  /** 0-based run index when a loop executed the statement more than once. */
  occurrence?: number;
  /** The statement's callee (`line`, `circle`, `rect`, `project`). */
  callee: string;
  /** Sub-edge of a multi-edge statement: a macro slot (`top`) or `e<n>`. */
  edge?: string;
};

/** One half-edge of a region's boundary, by the source line of the statement that drew it. */
export type RegionItemRef = RegionEdgeRef & {
  /** The region lies on the far side of the edge — written `far(entity)`. */
  far: boolean;
};

/**
 * One corner of a region: meeting `n` (from 1) of `a` with `b`, counted
 * along `a` — written `crossing(a, b, n)`. What tells apart regions the
 * same entities bound on the same sides.
 */
export type RegionCrossingRef = { a: RegionEdgeRef; b: RegionEdgeRef; n: number };

/**
 * One region a dialog picked: by the name a `region()` declaration of the
 * sketch already gives it, by its boundary (a clicked region, declared or
 * not), or both — with the corner the server listed for it, when its
 * boundary alone reads like another region's. Apply declares the
 * boundaries that have no declaration yet and writes the names into
 * `.region(…)`.
 */
export type RegionPick = { name?: string; items?: RegionItemRef[]; crossing?: RegionCrossingRef };

export type ExtrudeGhostRequest = {
  feature: 'extrude';
  op: 'add' | 'remove' | 'new';
  /** Extrusion distance; null is a through-all cut (`remove` only). */
  distance: ValueExpr | null;
  distance2: ValueExpr | null;
  symmetric: boolean;
  draft: ValueExpr | null;
  /** `.endOffset()` — pulls each swept end back by this much; null for none. */
  endOffset: ValueExpr | null;
  /** The drill flag, or an expression the preview evaluates to one. */
  drill: boolean | FeatureExprValue;
  thin: [ValueExpr] | [ValueExpr, ValueExpr] | null;
  profile: GhostExtrudeProfileRef;
  /**
   * The dialog's region picks — the regions to build. Absent builds every
   * region; an empty list is the bare `.region()`, which builds nothing. A
   * surface's request leaves the field out: its presence alone, empty or
   * not, reads as `.region()`, which a surface refuses.
   */
  regions?: RegionPick[];
  /**
   * The "Up to face" directions: the extrusion ends on this target and the
   * distance fields are not read. Absent is the distance form.
   */
  toFace?: GhostExtrudeTargetRef;
} & SurfaceRequestFlag;

/**
 * The flag of a request that asks for a surface (`.surface()`): the profile's
 * curves swept without being filled. Absent or false is a solid. A request
 * that sets it carries nothing a surface refuses: the operation is `new`,
 * and it names no thin walls, no scope and no regions.
 *
 * Not to be confused with the `surface` field of a refused preview's
 * *answer*, which marks a reason worth showing and says nothing of surfaces
 * ({@link markedGhostRefusal}).
 */
export type SurfaceRequestFlag = { surface?: boolean };

/**
 * The profile an extrude ghost sweeps: a sketch by its producing statement,
 * or a face picked on a solid by its viewport address on the rendered (edit
 * mode: rolled-back) scene — swept as it stands, so it carries no regions
 * and no thin offsets — or, for a surface, its curves
 * ({@link GhostCurveProfileRef}).
 */
export type GhostExtrudeProfileRef =
  | { kind: 'face'; shapeId: string; index: number }
  | GhostCurveProfileRef;

/**
 * The profile of a surface on the ghost wire: the statement whose curves it
 * sweeps — a sketch, as for a solid, or a curve object — or edges picked on
 * a body, by their viewport addresses on the rendered (edit mode:
 * rolled-back) scene — or several of these read as one profile (`curves`):
 * the statements and the picked edges together.
 */
export type GhostCurveProfileRef =
  | { filePath: string; line: number }
  | { kind: 'edges'; edges: { shapeId: string; index: number }[] }
  | { kind: 'curves'; statements: { filePath: string; line: number }[]; edges: { shapeId: string; index: number }[] };

/**
 * Where an up-to-face extrude ends, as the ghost endpoint resolves it: the
 * `'first-face'` / `'last-face'` literal the statement writes, or a picked
 * face by its viewport address on the rendered (edit mode: rolled-back)
 * scene. A kept target travels only once the sources query has
 * resolved it to such a pick — see `ExtrudeTargetSlot`.
 */
export type GhostExtrudeTargetRef =
  | { kind: ExtrudeFaceTarget }
  | { kind: 'face'; shapeId: string; index: number };

export type RibGhostRequest = {
  feature: 'rib';
  op: 'add' | 'remove' | 'new';
  /** Wall thickness; the sign picks the side of the sketch plane. */
  thickness: ValueExpr;
  parallel: boolean;
  extend: boolean;
  draft: ValueExpr | null;
  /** The producing statement of the spine sketch. */
  spine: { filePath: string; line: number };
  /** The `.scope(…)` solids by producing statement; empty means every solid. */
  scope: { filePath: string; line: number }[];
  /**
   * Edit mode: the edited rib's own call site — the scene already contains
   * that rib, so the kernel unwinds its fusion before conforming the ghost.
   */
  exclude?: { filePath: string; line: number };
};

/**
 * The flat wall a tab would build: the sketch's regions, as thick as the
 * rules of the part the statement lands in. `thickness` stands in for those
 * rules while the part states none (the dialog's own Thickness field, which
 * Apply writes as the `sheetMetal(…)` statement ahead of the tab).
 */
export type TabGhostRequest = {
  feature: 'tab';
  op: 'add' | 'new';
  side: TabSide;
  /** The producing statement of the profile sketch. */
  profile: { filePath: string; line: number };
  /** The region picks, as an extrude's: absent builds every region. */
  regions?: RegionPick[];
  /** The thickness to build with while the part has no rules; absent or null otherwise. */
  thickness?: string | null;
  /** Edit mode: the edited tab's own call site, whose material the scene already holds. */
  exclude?: { filePath: string; line: number };
};

/**
 * The bends and the walls a flange would build along straight edges of a
 * wall, each over the span its width options describe, with their corners
 * as the build makes them (mitred or square, the bends cut back where a
 * corner relief takes them) but no trim of the base and no relief cut from
 * it. Every length, the angle and the K-factor go as the fields hold them —
 * a number or an expression the server resolves where the statement sits.
 * `width`, `offset` (from `offsetFrom`) and `inset` are the width options as
 * the statement writes them, on every edge: all null is the whole edge.
 *
 * The answer's `derived` carries each edge as the flange reads it, all
 * numbers: `edgeCount`, then per edge `i`, in the request's order,
 * `frame<i>.originX/Y/Z` (the edge's start, on the side the flange bends
 * to), `frame<i>.alongX/Y/Z` (unit, start to end), `frame<i>.outwardX/Y/Z`,
 * `frame<i>.upX/Y/Z`, `frame<i>.edgeLength`, `frame<i>.spanStart` and
 * `frame<i>.spanLength`; the first edge's also without the prefix.
 */
export type FlangeGhostRequest = {
  feature: 'flange';
  op: 'add' | 'new';
  /** The picked edges of a wall, or narrow faces of one, by their viewport addresses on the rendered (edit mode: rolled-back) scene: one or more. */
  edges: FlangeEdgeRef[];
  /** The length; null for a flange that ends on `upTo`. */
  length: ValueExpr | null;
  /** The target the wall ends on; null for a flange with a length. */
  upTo: GhostPlaneRef | null;
  angle: ValueExpr;
  flip: boolean;
  position: FlangePosition;
  from: FlangeMeasure;
  /** The statement's own radius and K-factor; null follows the rules. */
  radius: ValueExpr | null;
  kFactor: ValueExpr | null;
  width: ValueExpr | null;
  offset: ValueExpr | null;
  offsetFrom: 'start' | 'end';
  inset: [ValueExpr, ValueExpr] | null;
  /** The statement's own bend relief; null follows the rules. */
  relief: BendRelief | null;
  reliefDepth: ValueExpr | null;
  reliefWidth: ValueExpr | null;
  /** Whether walls meeting at an outside corner are mitred (the default) or end square. */
  miter: boolean;
  /** The statement's own gap between walls that meet at a corner; null follows the rules. */
  gap: ValueExpr | null;
  /** The statement's own corner relief; null follows the rules. */
  cornerRelief: CornerRelief | null;
};

/**
 * The fold and the returning flat a hem would sweep along straight edges
 * of a wall, each over the span its width options describe, with their
 * corners as the build makes them, but no trim of the wall and no relief
 * cut from it. `length` is null for a rolled hem; `gap`, `radius` and
 * `angle` are the statement's own, null for the type's default — the
 * server ignores one the type does not use. The answer's `derived` carries
 * each edge's frame as a flange's does.
 */
export type HemGhostRequest = {
  feature: 'hem';
  /** The picked edges of a wall, or narrow faces of one, by their viewport addresses: one or more. */
  edges: FlangeEdgeRef[];
  length: ValueExpr | null;
  type: HemType;
  gap: ValueExpr | null;
  radius: ValueExpr | null;
  angle: ValueExpr | null;
  flip: boolean;
  position: HemPosition;
  /** The statement's own K-factor; null follows the rules. */
  kFactor: ValueExpr | null;
  width: ValueExpr | null;
  offset: ValueExpr | null;
  offsetFrom: 'start' | 'end';
  inset: [ValueExpr, ValueExpr] | null;
  /** The statement's own bend relief; null follows the rules. */
  relief: BendRelief | null;
  reliefDepth: ValueExpr | null;
  reliefWidth: ValueExpr | null;
  miter: boolean;
};

/** Which footprint a cut-out cuts where its sketch is tilted to the wall, the default first: everything a straight cut would touch, the face nearer the sketch, the one away from it, or half way through. */
export type CutoutExtent = 'union' | 'near' | 'far' | 'middle';

/** Which walls along the projection a cut-out cuts, the default first: all of them, or only the one nearest the sketch. */
export type CutoutThrough = 'all' | 'first';

/**
 * The material a cut-out would remove: the profile projected along its
 * sketch's normal onto the walls it meets and cut through each square to
 * the sheet. The answer's `derived` carries `tilted`: whether the sketch is
 * tilted to a wall the cut goes through, where the dialog shows its Extent.
 */
export type CutoutGhostRequest = {
  feature: 'cutout';
  /** The producing statement of the profile sketch. */
  profile: { filePath: string; line: number };
  extent: CutoutExtent;
  through: CutoutThrough;
  /** The `.scope(…)` solids by producing statement; empty cuts every part it meets. */
  scope: { filePath: string; line: number }[];
  /** Edit mode: the edited cut-out's own call site, whose hole the scene already holds. */
  exclude?: { filePath: string; line: number };
};

/** A picked face of a solid, as the unbend's rows carry it. */
export type FaceRef = { shapeId: string; index: number };

/**
 * The part an unbend would lay flat: the picked bends' — or, with `all`,
 * every bend of the part — laid flat as the build lays them, with the
 * wall of `fixed` kept in place (the part's first wall when null). The
 * answer's `derived` carries `bendCount`, the bends laid flat; a refusal
 * (a face that is no bend's, a fixed face that is no wall's) is the
 * build's.
 */
export type UnbendGhostRequest = {
  feature: 'unbend';
  /** The curved faces of the bends to lay flat; empty with `all`. */
  bends: FaceRef[];
  /** Every bend of the part. */
  all: boolean;
  /** The face of the wall that stays in place; null for the part's first wall. */
  fixed: FaceRef | null;
  /** Edit mode: the edited unbend's own call site, whose part the scene already holds flat. */
  exclude?: { filePath: string; line: number };
};

/** The part a rebend would fold back: the bends `unbend` laid flat, folded back as the build folds them. */
export type RebendGhostRequest = {
  feature: 'rebend';
  /** The unbend it folds back, by call site; null is refused, as the build refuses a rebend with nothing to fold. */
  unbend: { filePath: string; line: number } | null;
  /** Edit mode: the edited rebend's own call site, whose part the scene already holds folded. */
  exclude?: { filePath: string; line: number };
};

/**
 * The walls and bends a contour flange would fold from its open profile:
 * swept along the sketch plane's normal for one that starts a part (by
 * `distance`, with `distance2` against the normal, or split in two with
 * `symmetric`, the sheet to `side` of the profile), or along the picked
 * edges with their corners as the build makes them. `thickness` stands in
 * for the rules while the part states none (only starting a part). The
 * answer's `derived` carries each edge's frame along edges, as a flange's
 * does.
 */
export type ContourFlangeGhostRequest = {
  feature: 'contour-flange';
  op: 'add' | 'new';
  /** The producing statement of the profile sketch. */
  profile: { filePath: string; line: number };
  /** The picked edges of a wall, or narrow faces of one; empty for one that starts a part. */
  edges: FlangeEdgeRef[];
  distance: ValueExpr | null;
  distance2: ValueExpr | null;
  symmetric: boolean;
  side: ContourSide | null;
  /** The statement's own radius of the sharp corners; null follows the rules. */
  radius: ValueExpr | null;
  thickness: string | null;
  width: ValueExpr | null;
  offset: ValueExpr | null;
  offsetFrom: 'start' | 'end';
  inset: [ValueExpr, ValueExpr] | null;
  miter: boolean;
  gap: ValueExpr | null;
  cornerRelief: CornerRelief | null;
};

/**
 * A lofted flange as the build makes it: the transition between two profile
 * sketches, its walls, its bends and its rip. `facets` or `tolerance` say
 * how curved regions are cut (neither: the engine's default tolerance),
 * `thickness` stands in for the rules while the part states none. The
 * answer's `derived` carries `ripX`, `ripY`, `ripZ`, the point of the first
 * profile where the sheet is split — the default place while `rip` is null,
 * none for open profiles — and `warning` when a region asked rolled stays
 * faceted.
 */
export type LoftedFlangeGhostRequest = {
  feature: 'lofted-flange';
  op: 'add' | 'new';
  /** The producing statement of the first profile's sketch. */
  profile: { filePath: string; line: number };
  /** The producing statement of the second profile's sketch. */
  second: { filePath: string; line: number };
  facets: ValueExpr | null;
  tolerance: ValueExpr | null;
  rolled: boolean;
  side: LoftSide | null;
  rip: RipPoint | null;
  thickness: string | null;
};

/**
 * The folds a bend would make along its lines, as the build makes them: the
 * faces it makes or moves (the bends and the sides that moved, in their
 * folded place), as one body; the rest of the part is the scene's. The
 * angle, the radius and the K-factor go as the fields hold them — a number
 * or an expression the server resolves where the statement sits; the angle
 * is 90 where the dialog leaves it blank. Bend takes no operation. An edit
 * sends the edited statement's call site (`exclude`), so the lines and the
 * wall are read as they were just before it: the applied bend took the
 * lines and folded the wall the scene holds.
 *
 * The answer's `derived` carries each line as the build read it, for the
 * arrow on the model that shows the side that stays: `lineCount`, then per
 * line `i` `line<i>.middleX/Y/Z` (the middle of the line carried across the
 * wall), `line<i>.fixedX/Y/Z` (unit, in the wall's plane, square to the
 * line, towards the side that stays), `line<i>.normalX/Y/Z` (out of the face
 * the line is drawn on) and `line<i>.length`; the first line's also without
 * the prefix. A build the engine refuses — a line that does not cross the
 * wall, a strip too near an edge — comes back as a `surface` refusal in its
 * words.
 */
export type BendGhostRequest = {
  feature: 'bend';
  /** The lines row's picks, in pick order: a sketch line by its own statement, a curve whole by its statement, a straight edge by its viewport address. */
  lines: GhostOperandRef[];
  angle: ValueExpr;
  flip: boolean;
  keep: BendKeep;
  align: BendAlign;
  /** The statement's own radius and K-factor; null follows the rules. */
  radius: ValueExpr | null;
  kFactor: ValueExpr | null;
  /** Edit mode: the edited bend's own call site. */
  exclude?: { filePath: string; line: number };
};

/**
 * The step a jog would make along its line, as the build makes it: the
 * faces it makes or moves (the two bends, the middle wall and the far side,
 * in their place), as one body; the rest of the part is the scene's. The
 * offset, the angle, the radius and the K-factor go as the fields hold them
 * — a number or an expression the server resolves where the statement
 * sits; the angle is 90 where the dialog leaves it blank. Jog takes no
 * operation. An edit sends the edited statement's call site (`exclude`), so
 * the line and the wall are read as they were just before it: the applied
 * jog took the line and stepped the wall the scene holds.
 *
 * The answer's `derived` carries the line as the build read it, as a bend's
 * does for one line ({@link BendGhostRequest}): `lineCount` (1), then
 * `middleX/Y/Z`, `fixedX/Y/Z`, `normalX/Y/Z` and `length`, also with the
 * `line0.` prefix; and the layout: `minimum`, the smallest offset of this
 * measure, angle and radius, and `added`, how much longer the flat gets (0
 * while material is preserved). A build the engine refuses — an offset too
 * small for the two bends, a jog that runs off its wall — comes back as a
 * `surface` refusal in the dialog's words.
 */
export type JogGhostRequest = {
  feature: 'jog';
  /** The line row's one pick: a sketch line by its own statement, a curve whole by its statement, a straight edge by its viewport address. */
  line: GhostOperandRef[];
  offset: ValueExpr;
  measure: JogMeasure;
  angle: ValueExpr;
  flip: boolean;
  keep: JogKeep;
  fixedLength: boolean;
  /** The statement's own radius and K-factor; null follows the rules. */
  radius: ValueExpr | null;
  kFactor: ValueExpr | null;
  /** Edit mode: the edited jog's own call site. */
  exclude?: { filePath: string; line: number };
};

export type HoleGhostRequest = {
  feature: 'hole';
  /** One frame per placement: the surface point and the outward normal, world space. */
  frames: { origin: [number, number, number]; normal: [number, number, number] }[];
  diameter: ValueExpr;
  depth: ValueExpr | null;
  tipAngle: ValueExpr | null;
  counterbore: { diameter: ValueExpr; depth: ValueExpr } | null;
  countersink: { diameter: ValueExpr; angle: ValueExpr } | null;
  /** The `.scope(…)` solids by producing statement; empty sizes a through hole to every solid. */
  scope: { filePath: string; line: number }[];
  /** Edit mode: the edited hole's own call site — its cut is unwound before the stock is measured. */
  exclude?: { filePath: string; line: number };
  /**
   * `.fasten(…)`: the tap-drill diameter of the bore drawn into the next solid
   * along each hole's axis, its blind depth (null is through) and tip angle.
   */
  fasten?: { diameter: number; depth: ValueExpr | null; tipAngle: ValueExpr | null } | null;
};

export type RevolveGhostRequest = {
  feature: 'revolve';
  op: 'add' | 'remove' | 'new';
  /** Sweep angle in degrees. */
  angle: ValueExpr;
  /** `.symmetric()` — the sweep splits equally across the sketch plane. */
  symmetric: boolean;
  thin: [ValueExpr] | [ValueExpr, ValueExpr] | null;
  /**
   * The sketch a solid turns by its producing statement — or, for a
   * surface, its curves ({@link GhostCurveProfileRef}).
   */
  profile: GhostCurveProfileRef;
  axis: GhostAxisRef;
  /**
   * The dialog's region picks — the regions to build. Absent builds every
   * region; an empty list is the bare `.region()`, which builds nothing. A
   * surface's request leaves the field out: its presence alone, empty or
   * not, reads as `.region()`, which a surface refuses.
   */
  regions?: RegionPick[];
} & SurfaceRequestFlag;

/**
 * An axis slot on the ghost wire — the apply request's
 * {@link RevolveAxisRef} flattened to what the kernel can resolve without
 * reading code: a world axis, an `axis()` statement's call site, the picked
 * edge's `{shapeId, index}`, or a connector — its `connector()` call site,
 * plus a copy's slot — standing for its Z axis through its origin. The keep
 * chip resolves to one of these before it ships, so "keep" itself never
 * travels.
 */
export type GhostAxisRef =
  | { kind: 'standard'; axis: 'x' | 'y' | 'z' }
  | { kind: 'axis'; filePath: string; line: number }
  | { kind: 'edge'; shapeId: string; index: number }
  | { kind: 'connector'; filePath: string; line: number; slot?: number };

export type SweepGhostRequest = {
  feature: 'sweep';
  op: 'add' | 'remove' | 'new';
  thin: [ValueExpr] | [ValueExpr, ValueExpr] | null;
  /**
   * The sketch a solid sweeps by its producing statement — or, for a
   * surface, its curves ({@link GhostCurveProfileRef}).
   */
  profile: GhostCurveProfileRef;
  path: GhostPathRef;
  /** `.extend('start', …)` lead-in before the path, or null. */
  extendStart?: ValueExpr | null;
  /** `.extend('end', …)` run-out past the path, or null. */
  extendEnd?: ValueExpr | null;
  /**
   * The dialog's region picks — the regions to build. Absent builds every
   * region; an empty list is the bare `.region()`, which builds nothing. A
   * surface's request leaves the field out: its presence alone, empty or
   * not, reads as `.region()`, which a surface refuses.
   */
  regions?: RegionPick[];
} & SurfaceRequestFlag;

/**
 * The sweep dialog's path slot on the ghost wire — the apply request's own
 * path flattened to what the kernel can resolve without reading code: the
 * call site of the wire statement the slot names (a sketch or a helix), or the
 * `{shapeId, index}` of each picked edge. The keep chip resolves to one of the
 * two before it ships, so "keep" itself never travels.
 */
export type GhostPathRef =
  | { kind: 'wire'; filePath: string; line: number }
  | { kind: 'edges'; entities: { shapeId: string; index: number }[] };

/**
 * The loft dialog's chips on the ghost wire. Both lists are already resolved:
 * a kept (verbatim) chip travels as the sketch, the faces or the edges its
 * argument currently names, so "keep" itself never reaches the server — the
 * same create/edit unification the other ghosts use for their single
 * profile. `surface` asks for the surface skinned through the sections'
 * curves (`loft(…).surface()`); `op` is then not read.
 */
export type LoftGhostRequest = {
  feature: 'loft';
  op: 'add' | 'remove' | 'new';
  thin: [ValueExpr] | [ValueExpr, ValueExpr] | null;
  /** The sections to skin through, in chip (argument) order. */
  profiles: GhostSectionRef[];
  /** Side rails, by producing statement — a sketch or a helix. */
  guides: { filePath: string; line: number }[];
  startCondition: LoftConditionRef | null;
  endCondition: LoftConditionRef | null;
  /** World-space points, one per profile in each connection. */
  connections?: [number, number, number][][];
} & SurfaceRequestFlag;

/**
 * One loft section: a statement by call site — a sketch, or for a surface a
 * curve or one entity of a sketch by its own line — faces picked in the
 * viewport, or for a surface edges picked as one profile.
 */
export type GhostSectionRef =
  | { kind: 'sketch'; filePath: string; line: number }
  | { kind: 'faces'; entities: { shapeId: string; index: number }[] }
  | { kind: 'edges'; entities: { shapeId: string; index: number }[] };

/**
 * The fillet/chamfer dialog on the ghost wire. These features modify a solid
 * the scene already holds rather than sweep a profile, so they carry no op and
 * no profile — just the picked edges and the dialog's numbers. What comes back
 * is the surfaces the feature would lay along those edges, each already told
 * apart as material leaving or arriving.
 */
export type FilletGhostRequest = {
  feature: 'fillet' | 'chamfer';
  /** Fillet radius, or the chamfer's first distance. */
  value: ValueExpr;
  /** The chamfer's second value; null is the equal-distance overload. */
  distance2: ValueExpr | null;
  /** The chamfer's second value is an angle in degrees, not a distance. */
  isAngle: boolean;
  /**
   * The picks, each by the solid it was made on and its index there. A face
   * pick travels as a face: the edge features explode faces at build time, so
   * the ghost does too rather than drop the pick.
   */
  edges: { shapeId: string; index: number; kind: 'edge' | 'face' }[];
};

/**
 * The shell dialog on the ghost wire. A shell, like a fillet, reworks a solid
 * the scene already holds, so it carries no op and no profile — the dialog's
 * thickness and join, and the faces to leave open. What comes back is the
 * walls the hollowing would create, each already told apart as material
 * leaving (an inward shell) or arriving (an outward one).
 */
export type ShellGhostRequest = {
  feature: 'shell';
  /** Wall thickness: negative hollows inward, positive builds the wall outside the solid. */
  thickness: ValueExpr;
  /** How the offset walls meet at a corner — the join dropdown's option, or a reference or an expression the preview resolves to one. */
  joinType: ShellJoinType | FeatureRefValue | FeatureExprValue;
  /** The picked faces, each by the solid it was picked on and its index there. */
  faces: { shapeId: string; index: number }[];
};

/**
 * The helix dialog on the ghost wire. A helix is a wire, not a body: it sweeps
 * nothing and modifies nothing, so it carries no op — what comes back is the
 * coil itself, drawn in the blue standalone curves already render in. Every
 * dimension is optional, null meaning the field is empty and the API default
 * (or the source face's own geometry) applies.
 */
export type HelixGhostRequest = {
  feature: 'helix';
  source: GhostHelixSourceRef;
  radius: ValueExpr | null;
  endRadius: ValueExpr | null;
  pitch: ValueExpr | null;
  turns: ValueExpr | null;
  height: ValueExpr | null;
  startOffset: ValueExpr | null;
  endOffset: ValueExpr | null;
};

/**
 * The intersection curve dialog on the ghost wire — `intersect(first,
 * second)` outside a sketch. A curve, like the helix: no op, just the picks
 * of its two rows in pick order. The server refuses a row with no pick.
 */
export type IntersectionCurveGhostRequest = {
  feature: 'intersection-curve';
  first: GhostOperandRef[];
  second: GhostOperandRef[];
};

/** How a projected curve's points travel — `.mode()`: along one direction (the default), or to the closest point of the target. */
export type ProjectionMode = 'direction' | 'normal';

/** Which images a projected curve keeps — `.keep()`: the nearest to each source curve (the default), or all. */
export type ProjectionKeep = 'nearest' | 'all';

/**
 * The projected curve dialog on the ghost wire — `project(source, target)`
 * outside a sketch. A curve: no op; the picks of its curve row (sketches and
 * curves by statement, edges by viewport address) and its surface row
 * (surfaces by statement, faces) in pick order, the mode, the direction —
 * null when left out (the normal of the plane the source lies in), and null
 * with mode `'normal'`, which the engine refuses with a direction ("project:
 * .direction() is for mode 'direction'.", a `surface` refusal) — and what is
 * kept. The server refuses a row with no pick.
 */
export type ProjectedCurveGhostRequest = {
  feature: 'projected-curve';
  source: GhostOperandRef[];
  target: GhostOperandRef[];
  mode: ProjectionMode;
  direction: GhostDirectionRef | null;
  keep: ProjectionKeep;
};

/**
 * The offset curve dialog on the ghost wire — `offset(distance, edges, {
 * on })` outside a sketch. A curve: no op; its distance — a number or an
 * expression the server resolves where the statement sits, its sign the
 * side (positive to the left of the edges) — and the picks of its curve row
 * (sketches and curves by statement, edges by viewport address) and its
 * surface row (surfaces by statement, faces) in pick order. The server
 * refuses a row with no pick ("Invalid offset selections") and a missing
 * distance ("Invalid offset distance"); the engine refuses a zero distance
 * ("offset: the distance is zero.") and a curve it cannot build — edges off
 * the faces, a curve that leaves them, a bend too tight — as a `surface`
 * refusal.
 */
export type OffsetCurveGhostRequest = {
  feature: 'offset-curve';
  distance: ValueExpr;
  edges: GhostOperandRef[];
  on: GhostOperandRef[];
};

/**
 * How a bridge meets one of its ends — `.continuity()`: `'g0'` its position
 * only, `'g1'` its tangent too (the default), `'g2'` its curvature too. An
 * end that offers less (a plain point offers position only) is met at what
 * it offers.
 */
export type BridgeContinuity = 'g0' | 'g1' | 'g2';

/**
 * One end of a bridge on the ghost wire, as the end row holds it:
 *
 * - `edge-end` — the start or the end of an edge of a solid, a surface or a
 *   curve, by its viewport address, `end` in the edge's own sense (by its
 *   curve's parameter, the anchors the hover rail offers);
 * - `curve-end` — where a curve object starts or ends, by its statement;
 * - `vertex` — a picked vertex, read as the point synthesis writes it: a
 *   solid's corner as the end of the edge whose selector names it (so with
 *   that edge's tangent unless its end is met at `'g0'`), a sketch's vertex
 *   as its sketch point (a line's end with the line's tangent).
 *
 * The apply route takes the same values ({@link EndInputRef}), a curve end
 * with its statement's column.
 */
export type GhostEndRef =
  | { kind: 'edge-end'; shapeId: string; index: number; end: 'start' | 'end' }
  | { kind: 'curve-end'; filePath: string; line: number; end: 'start' | 'end' }
  | { kind: 'vertex'; shapeId: string; index: number };

/**
 * The bridge dialog on the ghost wire — `bridge(from, to)`. A curve: no op;
 * its two ends, how it meets each ('g1' when left out), and the magnitude at
 * each — a number or an expression the server resolves where the statement
 * sits, 1 when left out. At an end met at `'g0'` the magnitude is not
 * written and does nothing, so whatever its field holds is not checked and
 * stands as 1 unless it reads as a positive number. The server refuses an
 * end it cannot read ("Invalid bridge ends"), a continuity outside its words
 * ("Invalid bridge continuity") and a magnitude that is no value ("Invalid
 * dimension"); one it cannot evaluate answers `success: false` with "That
 * value is not a number the preview can resolve.". The engine refuses a
 * magnitude not above zero ("bridge: a magnitude must be greater than
 * zero.") and two ends at one point ("bridge: the two ends are at the same
 * point.") as `surface` refusals.
 */
export type BridgeGhostRequest = {
  feature: 'bridge';
  from: GhostEndRef;
  to: GhostEndRef;
  startContinuity: BridgeContinuity;
  endContinuity: BridgeContinuity;
  startMagnitude: ValueExpr;
  endMagnitude: ValueExpr;
};

/**
 * The composite curve dialog on the ghost wire — `curve(...parts)`. A curve:
 * no op; the picks of its one row (sketches and curves by statement, edges
 * by viewport address) in pick order, which is the order the statement
 * writes them in and the curve is walked in — the run starts at the first
 * piece's free end. The answer holds one curve per run: pieces that do not
 * touch are several. The server refuses a row with no pick, or a face in it
 * ("Invalid curve pieces"); the engine refuses pieces that fork ("curve:
 * the pieces branch at (x, y, z); a curve cannot fork.") and a statement
 * that holds no curve ("curve: piece N is a solid; pick the edges to use.")
 * as `surface` refusals.
 */
export type CompositeCurveGhostRequest = {
  feature: 'curve';
  parts: GhostOperandRef[];
};

/**
 * The thicken dialog on the ghost wire — `thicken(thickness, surfaces)`.
 * The surfaces row's picks in pick order (a surface whole by statement, a
 * face of a surface or of a solid by viewport address), the thickness — a
 * number or an expression the server resolves where the statement sits, its
 * sign the side (positive along the faces' normals) — whether it goes half to
 * each side, and the operation: the solid comes back drawn as removed
 * material for `'remove'`, as added material for `'add'` and `'new'`. No
 * scope: the preview draws the thick shape, not the boolean. An edit sends
 * the edited statement's call site (`exclude`), so the surface the applied
 * statement consumed is read as the surface it was.
 *
 * The server refuses a malformed request (400 "Invalid thickness", "Invalid
 * thicken surfaces" — an edge among the picks —, "Invalid op", "Invalid
 * exclude reference"), picks the rendered scene no longer holds (422,
 * unmarked) and a value it cannot evaluate (200, `success: false`); the
 * engine's refusals — a zero thickness, a thickness past the surface's
 * tightest bend, a closed surface, a whole solid, a solid it could not
 * build — come back as `surface` refusals.
 */
export type ThickenGhostRequest = {
  feature: 'thicken';
  op: FeatureOpKind;
  thickness: ValueExpr;
  symmetric: boolean;
  surfaces: GhostOperandRef[];
  exclude?: { filePath: string; line: number };
};

/**
 * The offset surface dialog on the ghost wire — `offset(distance,
 * ...faces)` outside a sketch. A surface: no op; its distance — a number or
 * an expression the server resolves where the statement sits, its sign the
 * side (positive along the faces' normals), zero a copy of the faces — and
 * the faces row's picks in pick order (a surface whole by statement, a face
 * of a surface or of a solid by viewport address). An edit sends the edited
 * statement's call site (`exclude`), so the faces are read as they were just
 * before it.
 *
 * The server refuses a malformed request (400 "Invalid offset distance",
 * "Invalid offset faces" — no pick, or an edge among them —, "Invalid
 * exclude reference"), picks the rendered scene no longer holds (422,
 * unmarked) and a value it cannot evaluate (200, `success: false`); the
 * engine's refusals — a distance past the faces' tightest bend, an offset
 * it could not make — come back as `surface` refusals. A success draws the
 * offset as `surface` bodies.
 */
export type OffsetSurfaceGhostRequest = {
  feature: 'offset-surface';
  distance: ValueExpr;
  faces: GhostOperandRef[];
  exclude?: { filePath: string; line: number };
};

/**
 * The fill dialog on the ghost wire — `fill(...boundary)`. Its operation —
 * joined to the surfaces whose rim it runs along (`'add'`, the default when
 * omitted) or kept a surface of its own (`'new'`, which checks no join);
 * the boundary row's picks in pick order, each one piece of the loop (a
 * sketch, a curve or an edge selection by its statement, an edge by its
 * viewport address); how the fill meets the faces beside it; the faces to
 * be continuous with — none matches the faces along a surface's rim, as the
 * build does — and the guides, curves as the boundary's and vertices. An
 * edit sends the edited statement's call site (`exclude`), so the bodies
 * beside the boundary are read as they were just before it.
 *
 * The server refuses a malformed request (400 "Invalid fill picks" — no
 * boundary, or a pick of a kind its row does not take —, "Invalid fill
 * continuity", "Invalid op", "Invalid exclude reference") and picks the
 * rendered scene no longer holds (422, unmarked); the engine's refusals —
 * an open boundary with its two open ends, several loops, a surface it
 * could not fit — come back as `surface` refusals. A success draws the fill
 * alone as a `surface` body, joined or not, and carries what the build
 * would warn of ({@link fetchFeatureGhostResult}'s `warnings`); a join the
 * build would refuse comes back with it in `approximate`.
 */
export type FillGhostRequest = {
  feature: 'fill';
  op?: FillOpKind;
  boundary: GhostOperandRef[];
  continuity: FillContinuity;
  adjacent: GhostOperandRef[];
  guides: GhostGuideRef[];
  exclude?: { filePath: string; line: number };
};

/** How a fill meets the faces beside its boundary: position (the default), tangent or curvature. */
export type FillContinuity = 'g0' | 'g1' | 'g2';

/**
 * What a fill does beside the surfaces whose rim it runs along: joins them
 * (`'add'`, the default, which writes no chain) — one surface, a solid once
 * that closes them — or keeps a surface of its own (`'new'`, `.new()`). A
 * fill removes nothing.
 */
export type FillOpKind = Extract<FeatureOpKind, 'add' | 'new'>;

/**
 * What happens to the gap a delete face leaves: the faces around it grown
 * until they close it (heal, the default), one new face per opening (cap),
 * or nothing (open). The order of the dialog's tabs.
 */
export type DeleteFaceMode = 'heal' | 'cap' | 'open';

/** The delete face modes, in the order of the dialog's tabs; the first is the default, which the statement leaves out. */
export const DELETE_FACE_MODES: readonly DeleteFaceMode[] = ['heal', 'cap', 'open'];

/**
 * The delete face dialog on the ghost wire — `deleteFace(...faces)`. A
 * modifier: no op; the faces row's picks in pick order (a face of a solid
 * or a surface by its viewport address, a statement naming faces by its
 * call site) and the mode, heal when omitted. An edit sends the edited
 * statement's call site (`exclude`), so the bodies are read as they were
 * just before it.
 *
 * An empty row previews nothing (a success with no bodies). The server
 * refuses a malformed request (400 "Invalid delete face picks" — an edge
 * among them —, "Invalid delete face mode", "Invalid exclude reference")
 * and picks the rendered scene no longer holds (422 "Those picks are not in
 * the rendered scene.", unmarked); a build it cannot make otherwise comes
 * back as a `surface` refusal. A success draws the faces to delete as
 * `remove` bodies, the caps (cap) as `surface` bodies and the rim (open) as
 * `wire` bodies. A build the engine refuses — a heal missing some faces of
 * the feature, an opening no face fits, a band between two rims (cap),
 * every face of a body — is still a success, the faces alone, with the
 * refusal in `approximate` ({@link fetchFeatureGhostResult}).
 */
export type DeleteFaceGhostRequest = {
  feature: 'delete-face';
  faces: GhostOperandRef[];
  mode: DeleteFaceMode;
  exclude?: { filePath: string; line: number };
};

/**
 * One guide of a fill on the ghost wire: a curve as a pick of a curve row is
 * ({@link GhostOperandRef}), or a vertex by its viewport address, read as
 * the point it lies at.
 */
export type GhostGuideRef =
  | GhostOperandRef
  | { kind: 'vertex'; shapeId: string; index: number };

/**
 * A direction slot on the ghost wire, flat like every ref on that wire: the
 * axis forms of {@link GhostAxisRef} — a world axis, an `axis()` statement,
 * a connector, a picked straight edge — plus the plane forms, each standing
 * for its normal: an origin plane, a `plane()` statement, a picked planar
 * face. A kept statement's own direction resolves to one of these before it
 * ships. Mirrors the server's `GhostDirectionRef`.
 */
export type GhostDirectionRef =
  | GhostAxisRef
  | { kind: 'standard-plane'; plane: 'xy' | 'xz' | 'yz' }
  | { kind: 'plane'; filePath: string; line: number }
  | { kind: 'face'; shapeId: string; index: number };

/**
 * One pick of a curve or surface operand row on the ghost wire: a whole
 * object by its statement's call site — a surface for a surface row, a
 * sketch or a curve for a curve row (and, on the intersection's second row,
 * a `plane()`) — or an edge (curve row) or a face (surface row) of a body by
 * its viewport address, or one curve's edges as one pick (curve row,
 * {@link EdgesRef}). A keep chip resolves to one of these client-side.
 */
export type GhostOperandRef =
  | { kind: 'statement'; filePath: string; line: number }
  | { kind: 'edge' | 'face'; shapeId: string; index: number }
  | EdgesRef;

/**
 * The edges of one curve picked as one, in a curve or a guide row: one curve
 * of a curve object that holds several (the two loops of an intersection),
 * every edge of its wire by the wire's shapeId and each edge's index in it.
 * One pick — one element of an ordered row, where each lone edge is an
 * element of its own — written as the one selector that names the curve
 * through its object (`ic.edges(edge().open())`, else `ic.edges(1, 2)`),
 * the object's statement bound when it has no variable. Mirrors the
 * server's `EdgesInput`; the ghost wire takes it too, as those edges.
 */
export type EdgesRef = { kind: 'edges'; shapeId: string; indices: number[] };

/**
 * The helix source slot, flattened to what the kernel can resolve without
 * reading code. The first four are the axis family {@link GhostAxisRef} uses
 * — a picked edge is `axis-edge` because the dialog writes it as
 * `axis(<edge>)`. The last two are the helix's own: the From-face tab's
 * cylindrical/conical face, and a bare edge source, which only an edit dialog
 * over a hand-written `helix(select(edge()))` produces — that coils in the
 * edge's own frame, not around it as an axis. As everywhere else, a keep chip
 * resolves to one of these client-side, so "keep" never travels.
 */
export type GhostHelixSourceRef =
  | { kind: 'standard'; axis: 'x' | 'y' | 'z' }
  | { kind: 'axis'; filePath: string; line: number }
  | { kind: 'connector'; filePath: string; line: number; slot?: number }
  | { kind: 'axis-edge'; shapeId: string; index: number }
  | { kind: 'edge'; shapeId: string; index: number }
  | { kind: 'face'; shapeId: string; index: number };

/**
 * The repeat dialog on the ghost wire, and the one feature whose ghost builds
 * nothing at all: the instances it places are the target features themselves,
 * moved. What comes back is each target's own meshes, stamped at every
 * instance transform — honest about where the pattern lands, approximate about
 * the result, exactly as a pattern preview should be (a repeated cut shows its
 * tool body at each new place, not the material it takes away).
 *
 * As everywhere else on this wire, the slots arrive resolved: targets as call
 * sites, the axes and the mirror plane as the kernel can read them, so "keep
 * the current axis" never travels.
 */
export type RepeatGhostRequest = {
  feature: 'repeat';
  kind: 'linear' | 'circular' | 'mirror' | 'rotate';
  /** The timeline rows being replayed, by call site. */
  targets: { filePath: string; line: number }[];
  /** Linear: one per direction (1–2). Circular and rotate: one. Mirror: none. */
  axes: GhostAxisRef[];
  /** The mirror plane; null for every other kind. */
  plane: GhostPlaneRef | null;
  /** Linear: count and spacing per direction, parallel to {@link axes}. */
  directions: GhostRepeatDirection[];
  /** Linear: center the pattern on the original instead of starting there — the flag, or an expression the preview evaluates to one. */
  centered: boolean | FeatureExprValue;
  /** Circular: instances around the axis, the original included. */
  count: ValueExpr | null;
  /** Circular: the whole sweep to distribute, or the step between neighbours. */
  sweep: { mode: 'angle' | 'offset'; value: ValueExpr } | null;
  /** Rotate: how far the single clone turns, in degrees. */
  angle: ValueExpr | null;
};

/**
 * One linear direction on the ghost wire: how many instances, and how far
 * apart — either directly (`offset`) or as the span they share (`length`), the
 * two forms the dialog's spacing mode writes. Shared with the copy, which
 * states a direction exactly as the repeat does.
 */
export type GhostRepeatDirection = {
  count: ValueExpr;
  offset: ValueExpr | null;
  length: ValueExpr | null;
};

/**
 * The copy dialog on the ghost wire — the repeat's quieter twin. Where a
 * repeat *replays* the features it names, `copy()` clones the bodies its
 * targets already hold and moves them, so what comes back is those bodies
 * stamped at every instance transform: whole, a boss fused into its plate
 * included, because that fused body is exactly what the apply clones.
 *
 * As everywhere else on this wire the slots arrive resolved — targets as call
 * sites, the axes as the kernel can read them — so "keep the current axis"
 * never travels.
 */
export type CopyGhostRequest = {
  feature: 'copy';
  /**
   * `pattern` is "Along a repeat" (`copy(holes, bolt)`): the copies land on
   * the repeat's own instances, read off it by the kernel — the axes,
   * directions, count, sweep and skip stay empty.
   */
  kind: 'linear' | 'circular' | 'pattern';
  /**
   * The statements being copied, by call site: solid-bearing ones, stamped,
   * and `connector()` statements, whose copies come back as
   * {@link GhostFrame}s.
   */
  targets: { filePath: string; line: number }[];
  /** Linear: one per direction (1–2). Circular: one. */
  axes: GhostAxisRef[];
  /** Linear: count and spacing per direction, parallel to {@link axes}. */
  directions: GhostRepeatDirection[];
  /** Linear: center the copies on the original instead of starting there — the flag, or an expression the preview evaluates to one. */
  centered: boolean | FeatureExprValue;
  /** Circular: instances around the axis, the original included. */
  count: ValueExpr | null;
  /** Circular: the whole sweep to divide, or the step between neighbours. */
  sweep: { mode: 'angle' | 'offset'; value: ValueExpr } | null;
  /**
   * Instances the copy leaves out, one index per direction (circular carries
   * a single index each); empty skips none. Plain numbers, never expressions
   * — the dialog's Skip field takes literal positions.
   */
  skip: number[][];
  /** Pattern only: the `repeat()` the copies follow, by call site. */
  pattern?: { filePath: string; line: number };
  /**
   * Edit mode: the edited statement's own call site. The scene holds the
   * applied statement mid-edit; the kernel reads the targets as of just
   * before it, so the ghost never draws the statement's own result.
   */
  exclude?: { filePath: string; line: number };
};

/**
 * The mirror on the ghost wire — the copy's reflected sibling: the target
 * solids' own bodies stamped once, under the one reflection matrix the apply
 * itself will use. The originals are never drawn; they are the geometry
 * already on screen.
 */
export type MirrorGhostRequest = {
  feature: 'mirror';
  /** How the reflected bodies land: fused (the default), cut, or standalone. */
  op: 'add' | 'remove' | 'new';
  /** The solid-bearing statements being mirrored, by call site. */
  targets: { filePath: string; line: number }[];
  /** The plane to mirror across. */
  plane: GhostPlaneRef;
  /**
   * Edit mode: the edited statement's own call site. The scene holds the
   * applied statement mid-edit; the kernel reads the targets as of just
   * before it, so the ghost never draws the statement's own result.
   */
  exclude?: { filePath: string; line: number };
};

/**
 * The split on the ghost wire: the cut the statement would part the bodies
 * along, sized to them — drawn first, with its front (`plane: {normal,
 * center}`), a curve as `kind: 'wire'` — then the pieces: a solid's dropped
 * side in the cut's red (its kept pieces are the geometry already on
 * screen); a surface's kept pieces as `kind: 'surface'`, its dropped ones
 * red (`remove`); a solid's faces divided in place as the cut's edges on
 * them, `kind: 'wire'`. A cut that would divide none of the faces answers
 * the build's warning (`warnings`). What the build refuses is a refusal
 * the dialog says (`surface: true`): a surface or a curve given a solid,
 * a side kept on a solid's faces, and a statement of the other tab's kind
 * (a solid in the Face tab, a surface in the Solid tab).
 */
export type SplitGhostRequest = SplitGhostCut & SplitGhostTargets & {
  feature: 'split';
  /** The pieces the split keeps — a side, or a reference or an expression the preview resolves to one. */
  keep: SplitKeepSide | FeatureRefValue | FeatureExprValue;
  /**
   * Edit mode: the edited statement's own call site. The scene holds the
   * applied statement mid-edit; the kernel reads the targets as of just
   * before it, so the ghost never draws the statement's own result.
   */
  exclude?: { filePath: string; line: number };
};

/**
 * The cut of a split preview, named once: `plane` — the plane to cut along
 * or the sketched edge seeding the cut — or `cut`, the cut row's picks of a
 * surface or a curve (a surface, a curve or a sketch by statement, faces
 * alone or edges alone by viewport address), read as the build reads its
 * cut argument: faces all flat on one plane stand for that plane.
 */
export type SplitGhostCut =
  | { plane: GhostPlaneRef; cut?: undefined }
  | { cut: GhostOperandRef[]; plane?: undefined };

/**
 * A split preview's targets, in the dialog's tab (`mode`): the Solid tab's
 * solid statements by call site — empty for every solid in the scene, the
 * mode left out reading as solid; the Face tab's surface-row picks — a
 * surface or a face selection by statement, faces of solids and surfaces
 * by viewport address — at least one.
 */
export type SplitGhostTargets =
  | { mode?: 'solid'; targets: { filePath: string; line: number }[] }
  | { mode: 'face'; targets: GhostOperandRef[] };

/**
 * The rotate on the ghost wire — the transform sibling of the mirror: the
 * target solids' own bodies stamped once, under the one rotation matrix the
 * apply itself will use. The copy flag never travels — either way the stamp
 * is where the bodies land.
 */
export type RotateGhostRequest = {
  feature: 'rotate';
  /** The solid-bearing statements being rotated, by call site. */
  targets: { filePath: string; line: number }[];
  /** The axis to rotate around. */
  axis: GhostAxisRef;
  /** The rotation angle in degrees. */
  angle: ValueExpr;
  /**
   * Edit mode: the edited statement's own call site. The scene holds the
   * applied statement mid-edit; the kernel reads the targets as of just
   * before it, so the ghost never draws the statement's own result.
   */
  exclude?: { filePath: string; line: number };
};

/**
 * The translate on the ghost wire — the rotate's straight-line sibling: the
 * target solids' own bodies stamped once, under the translation the apply
 * itself will use. A zero translation still stamps them, where they stand, so
 * the dialog can slide them under its gizmo from the first drag. The copy
 * flag never travels — either way the stamp is where the bodies land.
 */
export type TranslateGhostRequest = {
  feature: 'translate';
  /** The solid-bearing statements being moved, by call site. */
  targets: { filePath: string; line: number }[];
  /** The distance along X, Y and Z. */
  translation: Translation;
  /**
   * Edit mode: the edited statement's own call site. The scene holds the
   * applied statement mid-edit; the kernel reads the targets as of just
   * before it, so the ghost never draws the statement's own result.
   */
  exclude?: { filePath: string; line: number };
};

/**
 * The mirror dialog's plane slot on the ghost wire — the plane sibling of
 * {@link GhostAxisRef}, flattened to what the kernel can resolve without
 * reading code: an origin plane, a `plane()` statement's call site, or a
 * picked face's `{shapeId, index}`. The keep chip resolves to one of the three
 * before it ships, so "keep" itself never travels.
 */
export type GhostPlaneRef =
  | { kind: 'standard'; plane: 'xy' | 'xz' | 'yz' }
  | { kind: 'plane'; filePath: string; line: number }
  | { kind: 'face'; shapeId: string; index: number }
  /** A sketched edge by its statement's call site inside its sketch — the split dialog's seed. */
  | { kind: 'sketchEdge'; filePath: string; line: number; column?: number };

/**
 * The plane dialog on the ghost wire, and the second feature (after the helix)
 * that puts no material anywhere: a construction plane adds nothing and removes
 * nothing, so what comes back is the quad `plane()` renders — drawn in the same
 * yellow the settled plane wears, normal arrow and all.
 *
 * The bases arrive resolved and in argument order, one for the offset and edge
 * forms and two for a mid plane; as everywhere else on this wire, a keep chip
 * resolves to its statement or its pick before it ships.
 */
export type PlaneGhostRequest = {
  feature: 'plane';
  type: 'offset' | 'mid' | 'edge';
  bases: GhostPlaneBaseRef[];
  /** Offset along the base normal; null when the field is empty. */
  offset: ValueExpr | null;
  rotateX: ValueExpr | null;
  rotateY: ValueExpr | null;
  rotateZ: ValueExpr | null;
  /** The axes the rotations turn around: the plane's own, or the world's — or a reference or an expression the preview resolves to one. */
  rotationAxes: PlaneRotationAxes | FeatureRefValue | FeatureExprValue;
  /** Edge form: the normalized 0–1 position along the curve. */
  position: ValueExpr | null;
};

/**
 * The axes a plane's rotations turn around: its own X, Y and normal (`local`,
 * the statement's default) or the fixed world X, Y and Z (`world`).
 */
export type PlaneRotationAxes = 'local' | 'world';

/**
 * The plane dialog's base slot on the wire. The first three are the mirror
 * plane's family ({@link GhostPlaneRef}) — an origin plane, a `plane()`
 * statement's call site, a picked face's `{shapeId, index}`. The last two are
 * the edge form's own: a picked edge, and a statement drawing a single curve (a
 * helix, or a sketch holding one curve).
 */
export type GhostPlaneBaseRef =
  | GhostPlaneRef
  | { kind: 'wire'; filePath: string; line: number }
  | { kind: 'edge'; shapeId: string; index: number };

/**
 * The 2D offset dialog on the ghost wire — the first sketch-op ghost, and the
 * third feature (after the helix and the plane) that puts no material
 * anywhere: what an `offset()` adds is curves, so what comes back is the
 * offset wires themselves, drawn in the ghost wire's blue.
 *
 * The targets are the dialog's picked sketch edges, exactly as the apply
 * addresses them (1 shapeId = 1 edge, no sub refs in 2D). An empty list is
 * the `offset(d)` whole-sketch form, which only an edit dialog produces —
 * for a statement that names no targets of its own.
 */
export type OffsetGhostRequest = {
  feature: 'offset';
  /** Signed offset distance — an expression resolves server-side. */
  distance: ValueExpr;
  /** `.close()` — cap an open offset back onto its source with two straight edges. */
  close: boolean;
  /** The picked sketch edges (1 shapeId = 1 edge); empty offsets the whole sketch. */
  entities: SketchApplyEntity[];
};

/**
 * The 2D fillet dialog on the ghost wire — keyed `fillet2d` because plain
 * `fillet` already names the 3D band ghost. What comes back is only the new
 * corner arcs, in the ghost wire's blue: the trimmed survivors lie on the
 * sketch's own lines, so ghosting them would just repaint the profile — the
 * arcs ARE the change. Targets travel as on the apply path (1 shapeId =
 * 1 edge, no sub refs in 2D); an empty list is the `fillet(r)` whole-sketch
 * form, which only an edit dialog produces.
 */
export type Fillet2DGhostRequest = {
  feature: 'fillet2d';
  /** Corner radius — an expression resolves server-side. Positive. */
  radius: ValueExpr;
  /** The picked sketch edges (1 shapeId = 1 edge); empty fillets the whole sketch. */
  entities: SketchApplyEntity[];
};

/**
 * The in-sketch copy dialog on the ghost wire — keyed `copy2d` because plain
 * `copy` already names the 3D body-stamping ghost. Like its 3D twin it builds
 * nothing: the clones a `copy()` places inside a sketch are its targets' own
 * curves, moved, so what comes back is those curves stamped at each instance
 * transform, drawn in the ghost wire's blue. Targets travel as on the apply
 * path (1 shapeId = 1 edge), each pick standing for its whole producing
 * primitive; an empty list is the target-less (whole sketch) statement form,
 * which only an edit dialog produces.
 */
export type Copy2DGhostRequest = {
  feature: 'copy2d';
  kind: 'linear' | 'circular';
  /** The picked sketch edges; empty copies the whole active sketch. */
  entities: SketchApplyEntity[];
  /** Linear: one per direction (1–2). Circular: none — the center serves. */
  axes: GhostSketchAxisRef[];
  /** Linear: count and spacing per direction, parallel to {@link axes}. */
  directions: GhostRepeatDirection[];
  /** Linear: center the copies on the original instead of starting there. */
  centered: boolean;
  /** Circular: the rotation center, in sketch coordinates. */
  center: [ValueExpr, ValueExpr] | null;
  /** Circular: instances around the center, the original included. */
  count: ValueExpr | null;
  /** Circular: the whole sweep to divide, or the step between neighbours. */
  sweep: { mode: 'angle' | 'offset'; value: ValueExpr } | null;
  /**
   * Instances the copy leaves out, one index per direction (circular carries
   * a single index each); empty skips none. Plain numbers, never expressions
   * — the dialog's Skip field takes literal positions.
   */
  skip: number[][];
};

/**
 * The 2D copy dialog's direction slot on the ghost wire: a sketch-plane axis
 * from a click on the sketch's X or Y datum axis (`xAxis()`), or a picked
 * sketch line's shapeId — the pick the apply writes as `axis(<var>)`. A kept
 * statement axis only travels once it reads back as a datum form; a kept
 * `axis(v)` text is unaddressable and draws no ghost.
 */
export type GhostSketchAxisRef =
  | { kind: 'local'; axis: 'x' | 'y' }
  | { kind: 'edge'; shapeId: string };

/**
 * The in-sketch mirror dialog on the ghost wire — keyed `mirror2d` because
 * plain `mirror` already names the 3D body-reflecting ghost. Like the 2D
 * copy it builds nothing: the reflection a `mirror()` places inside a sketch
 * is its targets' own curves through one mirror matrix, so what comes back
 * is those curves stamped once, reflected, in the ghost wire's blue. Targets
 * travel as on the apply path (1 shapeId = 1 edge), each pick standing for
 * its whole producing primitive; an empty list is the target-less (whole
 * sketch) statement form, which only an edit dialog produces. The axis is
 * the copy dialog's direction slot: a sketch-plane datum, or a picked line.
 */
export type Mirror2DGhostRequest = {
  feature: 'mirror2d';
  /** The picked sketch edges; empty mirrors the whole active sketch. */
  entities: SketchApplyEntity[];
  /** The line to reflect across. */
  axis: GhostSketchAxisRef;
};

/**
 * One element of a custom feature's picked value, as the ghost addresses
 * it: a statement by call site, faces or edges picked in the viewport (all
 * of a value's picks one element, as the apply writes them in one
 * selector), or a world axis or an origin plane. A kept chip travels as
 * whichever of these it resolved to.
 */
export type GhostCustomRef =
  | { kind: 'statement'; filePath: string; line: number }
  | { kind: 'entities'; entities: { shapeId: string; index: number; kind: 'edge' | 'face' }[] }
  | { kind: 'standard'; name: 'x' | 'y' | 'z' | 'xy' | 'xz' | 'yz' }
  /** A connector by its statement — a copy by its seed's statement and its slot. */
  | { kind: 'connector'; filePath: string; line: number; slot?: number }
  /** A vertex picked in the viewport: a point value's. */
  | { kind: 'point'; shapeId: string; index: number }
  /** A face or an edge picked in the viewport and the point taken on it: an anchor value's. */
  | { kind: 'anchor'; entity: { shapeId: string; index: number; kind: 'edge' | 'face' }; anchor: ConnectorAnchor }
  /** Edit mode: the edited statement's own element of the value, by position — as its feature built it. */
  | { kind: 'kept'; index: number };

/**
 * A custom feature's ghost: the feature by its catalog id, the values as
 * the form holds them (a value left out takes its default) and one ref per
 * picked element. The engine builds the feature's class from them.
 */
export type CustomGhostRequest = {
  feature: 'custom';
  id: string;
  values: Record<string, ValueExpr | boolean | string | FeatureListValue | FeatureRefValue | FeatureExprValue>;
  refs: Record<string, GhostCustomRef[]>;
  operation: FeatureOpKind | null;
  /** Edit mode: the edited statement's call site — the ghost reads the scene as it stood before it. */
  exclude?: { filePath: string; line: number };
};

/**
 * One ghost body, in the mesh wire format the scene's solids already use.
 * `kind` overrides the overlay's per-dialog color for this body alone: a
 * fillet's picks can take material away at one edge and put it back at the
 * next, so one answer carries both. The swept features leave it unset.
 */
export type GhostSolid = {
  meshes: SceneObjectMesh[];
  /**
   * `wire` draws the meshes as lines: a curve tool's result, or a curve a
   * move or a copy carries along with the bodies. `surface` draws a surface
   * tool's result: a body with no inside, seen from both sides.
   */
  kind?: 'add' | 'remove' | 'wire' | 'surface';
  /** Loft side-edge polylines, packed xyz. */
  matchLines?: number[][];
  /**
   * A construction plane's own frame — its normal, and the point its quad is
   * centered on. Only the plane ghost carries it; the overlay draws the normal
   * arrow from these, exactly as a rendered `plane()` draws its own.
   */
  plane?: { normal: Vec3Data; center: Vec3Data };
};

/**
 * One connector frame a ghost places — a copy of a connector, where the copy
 * would put it — in the four vectors a rendered connector serializes, so the
 * overlay draws it with the connector's own triad.
 */
export type GhostFrame = {
  origin: Vec3Data;
  xDirection: Vec3Data;
  yDirection: Vec3Data;
  normal: Vec3Data;
};

/** Everything one ghost answer draws: bodies, and the connector frames a copy places. */
export type GhostGeometry = {
  solids: GhostSolid[];
  frames: GhostFrame[];
};

/**
 * Where a ghost's dialog values are read. A value names variables the way
 * its statement will: an edited statement at its own call site
 * (`'statement'`), a created one at the end of the callback body it lands in
 * (`'append'`, at the site of that `part()` or `sketch()` call). So `depth`
 * resolves to the `param()` of the part the statement lives in, and a
 * sketch's own `const`s shadow the part's. Null reads the file's top level.
 */
export type GhostValueScope = {
  kind: 'statement' | 'append';
  filePath: string;
  line: number;
  column: number;
};

/**
 * A feature dialog's value scope: the statement it edits, or — creating —
 * the end of the timeline's active part, where the new statement lands. The
 * same part {@link getScopeVariables} lists the value fields' variables
 * from, so every name a field offers resolves in the ghost too. Null with no
 * part active: the statement lands at the file's top level.
 */
export function featureGhostScope(editTarget: FeatureEditTarget | null): GhostValueScope | null {
  if (editTarget) {
    return statementGhostScope(editTarget);
  }
  const part = activePartProvider?.() ?? null;
  return part ? { kind: 'append', filePath: part.filePath, line: part.line, column: part.column } : null;
}

/**
 * A sketch op's value scope: the statement it edits, or — creating — the end
 * of the active sketch's body, where the sketch's own names are visible
 * too. Null with no sketch to append to.
 */
export function sketchGhostScope(
  editTarget: FeatureEditTarget | null,
  sketch: SketchSourceRef | null,
): GhostValueScope | null {
  if (editTarget) {
    return statementGhostScope(editTarget);
  }
  return sketch ? { kind: 'append', filePath: sketch.filePath, line: sketch.line, column: sketch.column } : null;
}

function statementGhostScope(target: FeatureEditTarget): GhostValueScope {
  return { kind: 'statement', filePath: target.filePath, line: target.line, column: target.column };
}

/**
 * The bodies the dialog's current values would produce, meshed server-side.
 * Null whenever there is nothing to draw — an unresolvable expression, an
 * empty profile, a scene that moved on — so callers just clear the overlay.
 * `onNotice` hears the one kind of refusal worth reading out, for a dialog
 * that draws the bodies and says that reason ({@link fetchFeatureGhostResult}
 * answers it beside them). An abort propagates, matching the
 * statement-preview fetch.
 */
export async function fetchFeatureGhost(
  request: FeatureGhostRequest,
  valueScope: GhostValueScope | null,
  signal: AbortSignal,
  onNotice?: (notice: string) => void,
): Promise<GhostSolid[] | null> {
  const result = await fetchFeatureGhostResult(request, valueScope, signal);
  if (result.notice !== null) {
    onNotice?.(result.notice);
  }
  return result.solids;
}

/**
 * The same bodies, plus the one kind of refusal worth reading out loud.
 *
 * Nearly every ghost refusal is ordinary — a scene that moved on, a pick gone
 * stale, an expression the server can't evaluate — and dialogs simply clear
 * on those ({@link fetchFeatureGhost}); saying so per keystroke would be
 * noise. `notice` carries only a refusal the server marked as a **limit the
 * user can act on** (the repeat's cap on how many instances it draws, where a
 * silently blank viewport reads as a bug), and is null for everything else.
 * `paused` is set when the build ran over the live preview's time limit —
 * why, to say so — and the dialog stops asking until the user does.
 */
export async function fetchFeatureGhostResult(
  request: FeatureGhostRequest,
  valueScope: GhostValueScope | null,
  signal: AbortSignal,
): Promise<{
  solids: GhostSolid[] | null;
  frames: GhostFrame[];
  notice: string | null;
  paused?: string;
  /** A custom feature's values its `derive()` fixed from the picks, by name — the dialog locks their rows. Absent when it fixed none. */
  derived?: Record<string, FeatureScalarValue>;
  /** What the build of these values would warn of (a fill that could not reach the continuity asked, a split that divides none of its surfaces), for the dialog to say beside the preview. Absent when there is nothing. */
  warnings?: string[];
  /**
   * The bodies are a stand-in for what the build refuses, in these words (a
   * fill's boundary still open, drawn closed by straight sides): the dialog
   * draws them as feedback, says the refusal beside them, and holds Apply
   * back. Absent for a true preview.
   */
  approximate?: string;
}> {
  const answer = await postFeatureGhost(request, valueScope, signal);
  if ('body' in answer) {
    const body = answer.body;
    const derived = body.derived && typeof body.derived === 'object' && !Array.isArray(body.derived) ? body.derived as Record<string, FeatureScalarValue> : undefined;
    const warnings = Array.isArray(body.warnings) ? (body.warnings as unknown[]).filter((warning): warning is string => typeof warning === 'string') : [];
    return {
      solids: body.solids ?? [], frames: body.frames ?? [], notice: null,
      ...(derived ? { derived } : {}),
      ...(warnings.length > 0 ? { warnings } : {}),
      ...(typeof body.approximate === 'string' ? { approximate: body.approximate } : {}),
    };
  }
  if ('paused' in answer) {
    return { solids: null, frames: [], notice: null, paused: answer.paused };
  }
  return { solids: null, frames: [], notice: answer.notice };
}

/**
 * The translate's bodies, plus the distances they were stamped at as the
 * statement will read them — a name resolved where the statement sits, which
 * the client's own arithmetic can't always do (a configuration's parameter
 * value). The dialog stands its gizmo on these. Null whenever there is
 * nothing to draw, as for {@link fetchFeatureGhost}.
 */
export async function fetchTranslateGhost(
  request: TranslateGhostRequest,
  valueScope: GhostValueScope | null,
  signal: AbortSignal,
): Promise<{ solids: GhostSolid[]; translation: [number, number, number] } | null> {
  const answer = await postFeatureGhost(request, valueScope, signal);
  if (!('body' in answer)) {
    return null;
  }
  const translation: unknown = answer.body.translation;
  if (!Array.isArray(translation) || translation.length !== 3 || !translation.every(Number.isFinite)) {
    return null;
  }
  return { solids: answer.body.solids ?? [], translation: translation as [number, number, number] };
}

/**
 * One round trip to the ghost route: the success body; a `paused` reason
 * when the build ran over the live preview's time limit (a custom
 * feature's) — no geometry, and why, so the dialog pauses its previews; or
 * — for any other refusal — only the notice worth reading out (see
 * {@link fetchFeatureGhostResult}). An abort propagates; any other failure
 * is a silent refusal.
 */
async function postFeatureGhost(
  request: FeatureGhostRequest,
  valueScope: GhostValueScope | null,
  signal: AbortSignal,
): Promise<{ body: any } | { paused: string } | { notice: string | null }> {
  try {
    const res = await engineFetch('api/feature-ghost', {
      method: 'POST',
      headers: JSON_HEADERS,
      signal,
      body: JSON.stringify({ ...request, valueScope }),
    });
    const body = await res.json().catch(() => null);
    if (res.ok && body?.success === true) {
      return { body };
    }
    if (body?.paused === true) {
      return { paused: typeof body.reason === 'string' ? body.reason : 'Building it took longer than a live preview may.' };
    }
    return { notice: markedGhostRefusal(body) };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    return { notice: null };
  }
}

/**
 * The reason of a refused preview when the server marks it as one to show,
 * else null. The mark is the answer's `surface` field: "surface this reason
 * in the dialog". It is an older name than surface bodies and has nothing to
 * do with a request's `surface` flag ({@link SurfaceRequestFlag}): a solid's
 * refusal carries it as well, and this is the one place that reads it.
 */
function markedGhostRefusal(body: any): string | null {
  return body?.surface === true && typeof body?.reason === 'string' ? body.reason : null;
}

/** One region of a profile as the picker draws it: its label, name, boundary, pick state and mesh. */
export type SketchRegionEntry = {
  /** A readable label of the boundary — display only; regions that read the same share it. */
  key: string;
  /** Position in the canonical region list — unique, what the overlay toggles a region by. */
  index: number;
  /** The name of the `region()` declaration of the sketch that resolves to this region, or null. */
  name: string | null;
  /** The boundary a pick writes into a declaration; empty when the region cannot be declared from the dialog. */
  items: RegionItemRef[];
  /** The corner a pick writes beside the boundary, for a region its boundary does not tell from another. */
  crossing?: RegionCrossingRef;
  /** One of the request's picks resolved to this region. */
  selected: boolean;
  meshes: SceneObjectMesh[];
};

/**
 * Every closed region of a profile, meshed server-side, with the dialog's
 * current picks marked — the faces the region picker draws over the sketch.
 * Null whenever there is nothing to draw (a profile no longer in the scene);
 * an abort propagates, matching the ghost fetch.
 */
export async function fetchSketchRegions(
  request: { profile: { filePath: string; line: number }; picks: RegionPick[] },
  signal: AbortSignal,
): Promise<SketchRegionEntry[] | null> {
  try {
    const res = await engineFetch('api/sketch-regions', {
      method: 'POST',
      headers: JSON_HEADERS,
      signal,
      body: JSON.stringify(request),
    });
    const body = await res.json().catch(() => null);
    return res.ok && body?.success === true ? body.regions ?? [] : null;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    return null;
  }
}

/** One primitive of the constrained Offset plan, sketch-local, walked along the chain. */
export type SketchOffsetPlanEdge =
  | { kind: 'line'; source: number; start: [number, number]; end: [number, number]; joinNext: 'corner' | 'tangent' | null }
  | {
    kind: 'arc'; source: number; start: [number, number]; end: [number, number]; center: [number, number];
    radius: number; cw: boolean; joinNext: 'corner' | 'tangent' | null;
  }
  | { kind: 'circle'; source: number; center: [number, number]; radius: number; joinNext: null };

/** One connected chain of the plan — `source` indexes the request's entities. */
export type SketchOffsetPlanChain = {
  closed: boolean;
  edges: SketchOffsetPlanEdge[];
  /** Close-ends caps of an open chain: source end → offset end, offset start → source start. */
  caps?: { start: [number, number]; end: [number, number] }[];
};

export type SketchOffsetPlanResult =
  | { ok: true; chains: SketchOffsetPlanChain[]; solids: GhostSolid[] }
  | { ok: false; reason: string };

/**
 * The constrained Offset dialog's plan: the picked edges offset by OCCT with
 * sharp corners, each result edge as the primitive the tool writes (mapped to
 * the pick it follows), and the wires meshed as the ghost. A refusal carries
 * the reason the dialog shows; a network failure is a refusal too.
 */
export async function fetchSketchOffsetPlan(
  request: { entities: SketchApplyEntity[]; distance: number; close: boolean },
  signal: AbortSignal,
): Promise<SketchOffsetPlanResult> {
  try {
    const res = await engineFetch('api/sketch-offset-plan', {
      method: 'POST',
      headers: JSON_HEADERS,
      signal,
      body: JSON.stringify(request),
    });
    const body = await res.json().catch(() => null);
    if (res.ok && body?.success === true && Array.isArray(body.chains)) {
      return { ok: true, chains: body.chains, solids: body.solids ?? [] };
    }
    return { ok: false, reason: body?.reason ?? `Could not plan the offset (${res.status})` };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    return { ok: false, reason: 'Could not reach the FluidCAD server' };
  }
}

// ---------------------------------------------------------------------------
// Drag / position updates (fire-and-forget)
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// Queries (async with response)
// ---------------------------------------------------------------------------

export async function getPointExpression(
  sourceLine: number,
  pointIndex?: number,
): Promise<{ x: string; y: string } | null> {
  const result = await postJson('api/point-expression', {
    sourceLine,
    pointIndex: pointIndex ?? 0,
  }) as { point: { x: string; y: string } | null };
  return result.point;
}

export async function getDimensionExpression(
  sourceLine: number,
  dimensionOffset?: number,
  dimensionCall?: string | null,
): Promise<{ expression: string | null }> {
  return (await postJson('api/dimension-expression', {
    sourceLine,
    dimensionOffset: dimensionOffset ?? 0,
    dimensionCall: dimensionCall ?? null,
  })) ?? { expression: null };
}

/**
 * Variables in scope at `sketchSourceLine`. A null line is the feature
 * dialogs' create mode: the statement lands in the timeline's active part
 * (attached here from the provider the apply payloads read), so the scope is
 * that part's body — its `param()`s included, never another part's — or the
 * whole file when no part is active. Explicit assembly scope uses the catalog
 * insertion point inside the assembly body, ignoring the active part.
 */
export async function getScopeVariables(
  sketchSourceLine: number | null,
  scope?: 'assembly',
  explicitPart?: SourceLocation | null,
): Promise<VariableInfo[]> {
  // A dialog that lets the user choose the part (the Properties editor's Part
  // dropdown) names it outright; the feature dialogs follow the active part.
  const part = sketchSourceLine === null && scope !== 'assembly'
    ? (explicitPart ?? activePartProvider?.() ?? null)
    : null;
  const data = await postJson<{ variables: VariableInfo[] }>(
    'api/scope-variables',
    scope === 'assembly' ? { sketchSourceLine, assembly: true } : part ? { sketchSourceLine, part } : { sketchSourceLine },
  );
  return data?.variables ?? [];
}

export function getFaceProperties(
  shapeId: string,
  faceIndex: number,
  signal?: AbortSignal,
): Promise<FaceProperties | null> {
  return getJson('api/face-properties', { shapeId, faceIndex }, signal);
}

export function getEdgeProperties(
  shapeId: string,
  edgeIndex: number,
  signal?: AbortSignal,
): Promise<EdgeProperties | null> {
  return getJson('api/edge-properties', { shapeId, edgeIndex }, signal);
}

/** A feature whose buckets hold a picked face or edge: the hole whose wall it is, the extrude whose end face. */
export type ShapeOwner = { id: string; type: string; uniqueType: string; name: string };

/**
 * The features that made a face or an edge of a rendered solid, oldest
 * first — what a feature picker takes a click on geometry as. Null when the
 * server can't say (no scene, an engine that predates the query).
 */
export async function fetchShapeOwners(
  shapeId: string,
  sub: { type: 'face' | 'edge'; index: number },
  signal?: AbortSignal,
): Promise<ShapeOwner[] | null> {
  const body = await getJson<{ owners?: unknown }>('api/shape-owners', { shapeId, kind: sub.type, index: sub.index }, signal);
  return Array.isArray(body?.owners) ? body!.owners as ShapeOwner[] : null;
}

export function getShapeProperties(shapeId: string): Promise<ShapeProperties | null> {
  return getJson('api/shape-properties', { shapeId });
}

/** The aggregate of a part row's final solids — `partId` is the part row's scene id. */
export function getPartProperties(partId: string): Promise<PartProperties | null> {
  return getJson('api/part-properties', { partId });
}

export function measureEntities(
  entities: MeasureEntityRef[],
  signal?: AbortSignal,
): Promise<MeasureResult | null> {
  return postJson('api/measure', { entities }, signal);
}

// ---------------------------------------------------------------------------
// Select → apply feature
// ---------------------------------------------------------------------------

export type ApplyFeatureEntity = {
  shapeId: string;
  sub: { type: 'edge' | 'face' | 'vertex'; index: number };
};

/**
 * A chain a right-click group keeps whole: the right-clicked pick plus the
 * group's members. `kind` says how it is written: `'tangent'` (the default)
 * with `.withTangents()`, `'loop'` (a `loop` group) as a loop.
 */
export type ApplyFeatureChain = {
  seed: ApplyFeatureEntity;
  members: ApplyFeatureEntity[];
  kind?: 'tangent' | 'loop';
};

/**
 * A pick owned by a part other than the one the statement lands in. Apply
 * publishes it from its owner with `expose()` (unless `existing`) and
 * references it as `<owner>.features.<exposeName>`.
 */
export type ForeignPick = ApplyFeatureEntity & {
  partName: string;
  exposeName: string;
  /** True when the owner already exposes the geometry — nothing is written there. */
  existing: boolean;
};

export type ApplyFeatureResponse = {
  success: boolean;
  preview?: string;
  /** The selector argument list alone (preview requests). */
  args?: string;
  /** Verified alternative renderings of the argument list (preview requests). */
  alternatives?: string[];
  reason?: string;
  /**
   * Picks belonging to other parts (a projection's cross-part sources) —
   * on a preview, and on an apply refused for want of `confirmForeign`.
   */
  foreign?: { picks: ForeignPick[] };
};

/** How a shell's inner-wall offset closes corners; 'arc' is the default. */
export type ShellJoinType = 'arc' | 'intersection' | 'tangent';

export type ApplyFeatureOptions = {
  chains?: ApplyFeatureChain[];
  /** User-edited argument list; replaces the synthesized selectors verbatim. */
  selectorOverride?: string;
  /**
   * Pick-less sketch only (empty `entities`): the origin plane the statement
   * targets — `sketch('<plane>', () => {})`.
   */
  plane?: 'xy' | 'xz' | 'yz';
  /**
   * Pick-less sketch only (empty `entities`): an existing `plane(…)` feature
   * the statement targets, by call site — `sketch(<planeVar>, () => {})`.
   * Mutually exclusive with `plane`.
   */
  planeRef?: SketchSourceRef;
  /**
   * Sketch only: rewrite the target argument of the sketch statement at this
   * location instead of appending a new one — the sketch dialog's re-pick
   * ("move the sketch"). The body callback is preserved verbatim.
   */
  retarget?: SketchSourceRef;
  /** Shell only: writes a `.join('<type>')` chain; 'arc' writes none; an expression writes `.join(<expr>)`. */
  joinType?: ShellJoinType | FeatureRefValue | FeatureExprValue;
  /** Chamfer only: second distance (or angle) — `chamfer(d1, d2, …)`. */
  distance2?: ValueExpr | null;
  /** Chamfer only: `distance2` is an angle in degrees — `chamfer(d, a, true, …)`. */
  isAngle?: boolean;
  /** Declarations the dialog's expression fields committed (`myVar = 50`). */
  newVariables?: NewVariable[];
  /** Synthesize only — return the expression preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to synthesize (and, unless `preview` is set, apply) a
 * feature for the picked entities. `value` is the numeric parameter
 * (radius/distance/thickness); pass null for sketch, which has none. Unlike
 * `postJson`, failure bodies are surfaced — a 422 carries the human-readable
 * reason the selection couldn't be expressed as code.
 */
export async function applyFeature(
  feature: 'fillet' | 'chamfer' | 'shell' | 'sketch',
  value: ValueExpr | null,
  entities: ApplyFeatureEntity[],
  options: ApplyFeatureOptions = {},
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature,
    value: value ?? undefined,
    entities,
    chains: options.chains,
    selectorOverride: options.selectorOverride,
    plane: options.plane,
    planeRef: options.planeRef,
    edit: options.retarget,
    joinType: options.joinType,
    distance2: options.distance2,
    isAngle: options.isAngle,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

/**
 * The two sketch-reference statements the projection dialog writes:
 * `project()` flattens its sources along the sketch normal, `intersect()`
 * cuts the sketch plane through them. Same picks, same dialog.
 */
export type ProjectionOp = 'project' | 'intersect';

/**
 * Ask the server to synthesize (and, unless `preview` is set, apply) a
 * `project(<sources>)` — or, under `op: 'intersect'`, an
 * `intersect(<sources>)` — statement inside the body of the sketch at
 * `sketch`. The picks are ordinary 3D edges and faces — the same synthesis
 * the modify tools use — but the emitted call lands in the sketch, not beside
 * the features it names.
 */
export async function applyProject(
  entities: ApplyFeatureEntity[],
  sketch: SketchSourceRef,
  options: {
    /** The statement's callee; defaults to `project`. */
    op?: ProjectionOp;
    chains?: ApplyFeatureChain[];
    /**
     * Previous sketches projected whole (`project(s1)`), by call site —
     * bound like an extrude's profile. Either this or `entities` may be
     * empty, not both.
     */
    sketches?: SketchSourceRef[];
    selectorOverride?: string;
    /**
     * The user confirmed the cross-part sources the preview reported: Apply
     * may write `expose()` into their owners. Without it an apply carrying
     * such sources is refused (its response repeats them under `foreign`).
     */
    confirmForeign?: boolean;
    preview?: boolean;
    signal?: AbortSignal;
  } = {},
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'project',
    entities,
    sketch,
    op: options.op,
    chains: options.chains,
    sketches: options.sketches,
    selectorOverride: options.selectorOverride,
    confirmForeign: options.confirmForeign,
    preview: options.preview,
  }, options.signal);
}

/** A well-known point on the connector's source face/edge (`.center()` etc.). */
export type ConnectorAnchor =
  | { kind: 'center' | 'start' | 'end' }
  | { kind: 'offset'; mode: 'relative' | 'absolute'; value: number };

export type ConnectorRotateAxis = 'x' | 'y' | 'z';

/**
 * The `.rotate(axis, angle)` chain as the dialog writes it: the axis one of
 * the three names or the expression computing it (`flipped ? 'x' : 'y'`), the
 * angle in degrees — a number, or bare expression text like any number row's.
 */
export type ConnectorRotateSpec = { axis: ConnectorRotateAxis | FeatureExprValue; angle: ValueExpr };

/** The `.offset(x, y, z)` chain as the dialog writes it: each component a number or bare expression text. */
export type ConnectorOffsetSpec = [ValueExpr, ValueExpr, ValueExpr];

export type ConnectorApplyOptions = {
  /** Identifier the connector registers under — `/^[A-Za-z_$][A-Za-z0-9_$]*$/`, ≤64 chars. */
  name: string;
  /** Exactly one face or edge — the connector's source geometry. */
  entities: ApplyFeatureEntity[];
  anchor?: ConnectorAnchor;
  /** Degrees around one of the connector's local axes — rendered as `.rotate('<axis>', n)`, an expression bare. */
  rotate?: ConnectorRotateSpec;
  /** Frame-local offset [x, y, z] — rendered as `.offset(...)`, an expression bare. */
  offset?: ConnectorOffsetSpec;
  selectorOverride?: string;
  preview?: boolean;
  signal?: AbortSignal;
};

export async function applyConnector(o: ConnectorApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'connector',
    name: o.name,
    entities: o.entities,
    anchor: o.anchor,
    rotate: o.rotate,
    offset: o.offset,
    selectorOverride: o.selectorOverride,
    preview: o.preview,
  }, o.signal);
}

/**
 * The connector edit payload. `name`, `rotate` and `offset` are always
 * explicit — a cleared field drops that chain rather than keeping the
 * statement's own. The source slot follows the keep-or-re-pick contract:
 * omitting `entities` and `selectorOverride` leaves the statement's own
 * expression byte for byte; re-picking carries the pick and its `anchor`.
 */
export type ConnectorEditOptions = EditSessionFields & {
  name: string;
  rotate: ConnectorRotateSpec | null;
  offset: ConnectorOffsetSpec | null;
  /** Edited source expression; omitted keeps the statement's verbatim. */
  selectorOverride?: string;
  /** Re-picked source — exactly one face or edge; omitted keeps the args. */
  entities?: ApplyFeatureEntity[];
  /** The anchor a re-picked source narrows to (`.center()`, …). */
  anchor?: ConnectorAnchor;
  /** Declarations the angle or offset fields committed (`ang = 45`), written before the statement. */
  newVariables?: NewVariable[];
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the `connector()` statement at `edit` in place. */
export async function applyConnectorEdit(
  edit: FeatureEditTarget,
  options: ConnectorEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'connector',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    name: options.name,
    rotate: options.rotate,
    offset: options.offset,
    selectorOverride: options.selectorOverride,
    entities: options.entities,
    anchor: options.anchor,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

/** One connector frame the hover tool can snap to, with its exact axes. */
export type ConnectorAnchorCandidate = {
  anchor: ConnectorAnchor;
  /** `.center()` etc. — appended to `args` for the full source expression. */
  suffix: string;
  frame: { origin: Vec3Data; xDirection: Vec3Data; yDirection: Vec3Data; normal: Vec3Data };
  /**
   * The point the cursor is measured against to pick this anchor — an arc's
   * center() stands in at the arc's midpoint. Absent from older kernels,
   * which mean the frame origin.
   */
  hoverPoint?: Vec3Data;
  /**
   * A connector of the part that already stands on this anchor — same
   * origin, same axes — by the name source code gives it, and the slot of a
   * copy. A mate that picks the anchor takes it. Absent when none does, and
   * from kernels that predate the question.
   */
  existing?: { name: string; slot?: number };
};

export type ConnectorAnchorsResult =
  | {
    ok: true;
    /** Whether committing the anchor creates a connector in its part (always, for a connector). */
    inPart: boolean;
    /** A connector name unique within the enclosing part (`c1`, `c2`, …); null outside a part. */
    defaultName: string | null;
    /**
     * Synthesized source selector (no anchor suffix), e.g. `e.endFaces(0)`;
     * null on a frames-only answer.
     */
    args: string | null;
    anchors: ConnectorAnchorCandidate[];
  }
  | { ok: false; reason: string | null };

/** What a picked anchor becomes: a connector (inside a part only) or a hole placement (anywhere). */
export type AnchorPurpose = 'connector' | 'hole';

/**
 * The connector anchors a hovered face/edge supports — the suggestion the
 * tool draws before the user clicks. `framesOnly` skips the source
 * expression (`args` comes back null): the anchors answer in milliseconds,
 * where the expression is a selector search over the whole part. Refusals
 * (geometry outside a part() for a connector, an unresolvable pick) come
 * back as `ok: false` with the reason to show.
 */
export async function fetchConnectorAnchors(
  entity: ApplyFeatureEntity,
  signal?: AbortSignal,
  purpose: AnchorPurpose = 'connector',
  framesOnly = false,
  /**
   * The anchors are for a mate side picked on the model: an engine that
   * cannot make a connector from one refuses here, before anything is
   * offered, with the reason to show.
   */
  forMate = false,
): Promise<ConnectorAnchorsResult> {
  const res = await engineFetch('api/selection/connector-anchors', {
    method: 'POST',
    headers: JSON_HEADERS,
    signal,
    body: JSON.stringify({ entity, purpose, ...(framesOnly ? { frames: true } : {}), ...(forMate ? { mate: true } : {}) }),
  });
  const body = await res.json().catch(() => null);
  if (res.ok && body?.success === true) {
    return {
      ok: true, inPart: body.inPart ?? true, defaultName: body.defaultName ?? null,
      args: body.args ?? null, anchors: body.anchors ?? [],
    };
  }
  return { ok: false, reason: body?.reason ?? body?.error ?? null };
}

export type ProjectEditOptions = EditSessionFields & {
  /** Edited source argument list; omitted keeps the statement's verbatim. */
  selectorOverride?: string;
  /**
   * Re-picked 3D sources; omitted (together with `sketches`) keeps the
   * statement's own arguments. A re-sourced edit sends both lists, either
   * of which may be empty.
   */
  entities?: ApplyFeatureEntity[];
  chains?: ApplyFeatureChain[];
  /** Re-picked whole-sketch sources (`project(s1)`), by call site. */
  sketches?: SketchSourceRef[];
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the `project()` / `intersect()` statement at `edit` in place (the callee is kept). */
export async function applyProjectEdit(
  edit: FeatureEditTarget,
  options: ProjectEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'project',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    entities: options.entities,
    chains: options.chains,
    sketches: options.sketches,
    selectorOverride: options.selectorOverride,
    preview: options.preview,
  }, options.signal);
}

/** A sketch-edge pick: 1 shapeId = 1 edge (no sub refs in 2D). */
export type SketchApplyEntity = { shapeId: string };

/** The 2D operations the sketch-branch apply supports. */
export type SketchOpFeature = 'fillet' | 'offset';

/**
 * The offset dialog's toggle: `close` chains `.close()` to cap an open
 * offset onto its source profile.
 */
export type OffsetOptionValues = {
  close: boolean;
};

/**
 * Ask the server to synthesize (and, unless `preview` is set, apply) a 2D
 * operation for the picked sketch edges. The synthesized statement lands
 * inside the sketch body (`fillet(4, r.edge('top'), l)`,
 * `offset(2, r.edge('top'))`); offset carries its own toggles.
 */
export async function applySketchOp(
  feature: SketchOpFeature,
  value: ValueExpr | undefined,
  entities: SketchApplyEntity[],
  options: {
    offset?: OffsetOptionValues;
    selectorOverride?: string;
    newVariables?: NewVariable[];
    preview?: boolean;
    signal?: AbortSignal;
  } = {},
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature,
    value,
    sketchEntities: entities,
    close: options.offset?.close,
    selectorOverride: options.selectorOverride,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

/** One 2D copy direction's axis: a sketch-plane axis datum (xAxis()/yAxis()) or a picked sketch edge. */
export type SketchCopyAxis = { kind: 'local'; axis: 'x' | 'y' } | { kind: 'edge' };

/**
 * The in-sketch copy dialog's option payload: the kind plus its inputs —
 * linear directions (each a sketch-plane axis or an edge pick, with its own
 * count and value, sharing one offset/length spacing mode) or a center
 * point with count and sweep for circular. Target picks travel separately
 * as sketch entities; each edge-kind direction consumes one axis pick, in
 * direction order.
 */
export type SketchCopyOptions = {
  kind: 'linear' | 'circular';
  directions?: { axis: SketchCopyAxis; count: ValueExpr; value: ValueExpr }[];
  spacingMode?: 'offset' | 'length';
  centered?: boolean;
  center?: [ValueExpr, ValueExpr];
  count?: ValueExpr;
  sweep?: { mode: 'angle' | 'offset'; value: ValueExpr };
  skip?: number[][];
};

/**
 * Ask the server to synthesize (and, unless `preview` is set, apply) a 2D
 * copy for the picked sketch geometry: `copy('linear', xAxis(), { count:
 * 3, offset: 20 }, r)` inside the sketch body — targets rendered as bare
 * variables, an edge-picked direction as `axis(<var>)`, a circular kind
 * around its `[x, y]` center.
 */
export async function applySketchCopy(
  entities: SketchApplyEntity[],
  options: SketchCopyOptions & {
    axisEntities?: SketchApplyEntity[];
    newVariables?: NewVariable[];
    preview?: boolean;
    signal?: AbortSignal;
  },
): Promise<ApplyFeatureResponse> {
  const { axisEntities, newVariables, preview, signal, ...copy2d } = options;
  return postApplyFeature({
    feature: 'copy',
    sketchEntities: entities,
    sketchAxisEntities: axisEntities,
    copy2d,
    newVariables,
    preview,
  }, signal);
}

/** One axis slot of an edited 2D copy: keep by position, or re-source. */
export type SketchCopyEditAxis = { kind: 'keep'; sourceIndex: number } | SketchCopyAxis;

export type SketchCopyEditOptions = EditSessionFields & {
  kind: 'linear' | 'circular';
  directions?: { axis: SketchCopyEditAxis; count: ValueExpr; value: ValueExpr }[];
  spacingMode?: 'offset' | 'length';
  centered?: boolean;
  center?: [ValueExpr, ValueExpr];
  count?: ValueExpr;
  sweep?: { mode: 'angle' | 'offset'; value: ValueExpr };
  skip?: number[][];
  /** Re-picked targets replacing the whole list; omitted keeps the statement's. */
  entities?: SketchApplyEntity[];
  /** One pick per edge-kind direction, in direction order. */
  axisEntities?: SketchApplyEntity[];
  newVariables?: NewVariable[];
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the 2D `copy()` statement (inside a sketch body) at `edit` in place. */
export async function applySketchCopyEdit(
  edit: FeatureEditTarget,
  options: SketchCopyEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'copy',
    edit,
    expectedStatement: options.expectedStatement,
    kind: options.kind,
    directions: options.directions?.map(d => ({
      // The picked-edge kind travels as 'sketch-edge' — the 3D copy edit
      // already claims 'edge' for viewport picks with sub refs.
      axis: d.axis.kind === 'edge' ? { kind: 'sketch-edge' } : d.axis,
      count: d.count,
      value: d.value,
    })),
    spacingMode: options.spacingMode,
    centered: options.centered,
    center: options.center,
    count: options.count,
    sweep: options.sweep,
    skip: options.skip,
    sketchTargets: options.entities,
    sketchAxisEntities: options.axisEntities,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

/** The 2D mirror's line: a sketch-plane axis datum (xAxis()/yAxis()) or a picked sketch line. */
export type SketchMirrorAxis = SketchCopyAxis;

/**
 * Ask the server to synthesize (and, unless `preview` is set, apply) a 2D
 * mirror for the picked sketch geometry: `mirror(yAxis(), r, c)` inside the
 * sketch body — targets rendered as bare variables, an edge-picked line as
 * its own bare variable (`mirror(l, r)`), the documented kernel form.
 */
export async function applySketchMirror(
  entities: SketchApplyEntity[],
  options: {
    axis: SketchMirrorAxis;
    /** The single line pick of an edge-kind axis. */
    axisEntities?: SketchApplyEntity[];
    preview?: boolean;
    signal?: AbortSignal;
  },
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'mirror',
    sketchEntities: entities,
    sketchAxisEntities: options.axisEntities,
    mirror2d: { axis: options.axis },
    preview: options.preview,
  }, options.signal);
}

/** The axis slot of an edited 2D mirror: keep the statement's own line, or re-source. */
export type SketchMirrorEditAxis = { kind: 'keep' } | SketchMirrorAxis;

export type SketchMirrorEditOptions = EditSessionFields & {
  axis: SketchMirrorEditAxis;
  /** Re-picked targets replacing the whole list; omitted keeps the statement's. */
  entities?: SketchApplyEntity[];
  /** The single line pick of an edge-kind axis. */
  axisEntities?: SketchApplyEntity[];
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the 2D `mirror()` statement (inside a sketch body) at `edit` in place. */
export async function applySketchMirrorEdit(
  edit: FeatureEditTarget,
  options: SketchMirrorEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'mirror',
    edit,
    expectedStatement: options.expectedStatement,
    // The 2D form's chain-less op; the picked-line kind travels as
    // 'sketch-edge' like the copy edit's, keeping 'edge' for 3D picks.
    op: 'add',
    axis: options.axis.kind === 'edge' ? { kind: 'sketch-edge' } : options.axis,
    sketchTargets: options.entities,
    sketchAxisEntities: options.axisEntities,
    preview: options.preview,
  }, options.signal);
}

export type OffsetEditOptions = OffsetOptionValues & EditSessionFields & {
  value: ValueExpr;
  /** Edited target argument list; omitted keeps the statement's verbatim. */
  selectorOverride?: string;
  /** Re-picked sketch edges; omitted keeps the statement's own targets. */
  entities?: SketchApplyEntity[];
  /** Declarations the dialog's expression field committed (`myVar = 50`). */
  newVariables?: NewVariable[];
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Resolve the offset statement's target arguments onto the active (paused)
 * sketch's edges — the edit dialog seeds them as highlighted picks. A
 * refusal (`ok: false`) means the args use forms the resolver doesn't
 * cover; the dialog then keeps its keep chip unseeded.
 */
export async function fetchSketchFeatureSources(
  edit: FeatureEditTarget,
  expectedStatement?: string,
): Promise<{ ok: true; shapeIds: string[] } | { ok: false; reason: string }> {
  try {
    const res = await engineFetch('api/sketch/feature-sources', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ edit, expectedStatement }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || body?.ok !== true) {
      return { ok: false, reason: body?.error ?? `Request failed (${res.status})` };
    }
    return { ok: true, shapeIds: body.shapeIds ?? [] };
  } catch {
    return { ok: false, reason: 'Could not reach the FluidCAD server' };
  }
}

/** Rewrite the 2D `offset()` statement at `edit` in place. */
export async function applyOffsetEdit(
  edit: FeatureEditTarget,
  options: OffsetEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'offset',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    value: options.value,
    close: options.close,
    selectorOverride: options.selectorOverride,
    sketchEntities: options.entities,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

export type Fillet2DEditOptions = EditSessionFields & {
  value: ValueExpr;
  /** Edited target argument list; omitted keeps the statement's verbatim. */
  selectorOverride?: string;
  /** Re-picked sketch edges; omitted keeps the statement's own targets. */
  entities?: SketchApplyEntity[];
  /** Declarations the dialog's expression field committed (`myVar = 50`). */
  newVariables?: NewVariable[];
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the 2D `fillet()` statement (inside a sketch body) at `edit` in place. */
export async function applyFillet2DEdit(
  edit: FeatureEditTarget,
  options: Fillet2DEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'fillet',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    value: options.value,
    selectorOverride: options.selectorOverride,
    sketchEntities: options.entities,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

/** One target of a solved-sketch constraint statement (P4): a statement
 * addressed by source line (+role), or an implicit sketch datum rendered
 * as its accessor call (origin()/xAxis()/yAxis()). */
export type SketchConstraintTargetParam = {
  line?: number;
  /** Loop-instance targeting: the picked object's 0-based execution index
   * when its statement produced multiple objects. Absent for single-instance
   * statements and datum targets. */
  occurrence?: number;
  role?: 'start' | 'end' | 'center' | 'mid';
  featureType?: 'line' | 'arc' | 'circle' | 'point' | 'project' | 'intersect' | 'copy' | 'mirror'
    | 'ellipse' | 'eArc' | 'text' | 'bezier' | 'spline';
  datum?: 'origin' | 'x-axis' | 'y-axis';
  /**
   * Mirror-image targets: the mirrored statement whose image on the 2D
   * mirror() statement at `line` was picked — a nested line-addressed
   * target with no role (an entity statement, a copy instance, another
   * mirror's instance); the server renders `m.instance(<source>)`. Rides
   * `featureType: 'mirror'`.
   */
  source?: SketchConstraintTargetParam;
  /**
   * Fixed reference targets (P6): the `.ref(i)` edge index of a
   * project()/intersect() statement — null for the terse single-entity form.
   * Presence marks the target as a reference.
   */
  refIndex?: number | null;
  /**
   * Copy-duplicate targets: the `instance()` slot of a 2D copy()
   * statement's duplicate. Rides `featureType: 'copy'` — never combined
   * with `datum` or `refIndex` (v1).
   */
  instanceIndex?: number;
  /**
   * Anchor-point targets (P8): a bezier literal control point's 0-based
   * index — the server renders `bz.point(i)`. Rides `featureType:
   * 'bezier'`; `'ellipse'`/`'text'` targets render `.center()` /
   * `.anchor()` with no index.
   */
  pointIndex?: number;
};

/**
 * Emit a constraint statement into a solved sketch: the server hoists
 * unbound entity statements to `const` bindings and appends the statement at
 * the sketch body's end, one edit, riding the apply-feature-edit round trip.
 */
export async function applySketchConstraint(options: {
  sketchLine: number;
  filePath?: string;
  kind: string;
  targets: SketchConstraintTargetParam[];
  valueExpr?: string;
  axis?: 'x' | 'y';
  /** distance only: far-side circle/arc measurement — renders `.max()`. */
  tangency?: 'max';
  /** Dimensions only: where the value was placed as the dimension was
   * drawn, in the dimension's own frame — renders `.labelAt(u, v)`. */
  label?: [number, number];
  /** Declarations riding the commit (`name = value` typed in the value
   * input): a `param()` initializer lands at the top of the part body. */
  newVariables?: { name: string; initializer: string }[];
}): Promise<{ success: boolean; reason?: string }> {
  try {
    const res = await engineFetch('api/sketch/add-constraint', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify(options),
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
 * Rewrite a distance dimension's tangency condition (the timeline's
 * "Use min/max tangent"): strips any chained `.max()`/`.min()` on the
 * statement and appends `.max()` when the far side is requested.
 */
export async function setDistanceTangency(options: {
  line: number;
  filePath?: string;
  tangency: 'min' | 'max';
}): Promise<{ success: boolean; reason?: string }> {
  try {
    const res = await engineFetch('api/sketch/set-distance-tangency', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify(options),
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
 * Place a dimension's label (dragging it in the sketcher): writes or moves
 * the statement's chained `.labelAt(u, v)`, the position being in the
 * dimension's own frame. A null position strips the chain and hands the
 * label back to the automatic layout. `kind` is the dimension command the
 * UI saw on that line — the server refuses when the source says otherwise.
 */
export async function setDimensionLabel(options: {
  line: number;
  filePath?: string;
  kind?: string;
  position: [number, number] | null;
}): Promise<{ success: boolean; reason?: string }> {
  try {
    const res = await engineFetch('api/sketch/set-dimension-label', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify(options),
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

/** One target of a solved-emission constraint: an existing statement by
 * 1-indexed line, a geometry entry of the same emission by index, or an
 * implicit sketch datum (rendered as origin()/xAxis()/yAxis()). */
export type SolvedEmissionTargetParam = {
  line?: number;
  /** Loop-instance targeting: the referenced object's 0-based execution
   * index when its statement produced multiple objects. */
  occurrence?: number;
  newIndex?: number;
  role?: 'start' | 'end' | 'center' | 'mid';
  featureType?: 'line' | 'arc' | 'circle' | 'point' | 'copy' | 'mirror' | 'ellipse' | 'eArc' | 'text' | 'bezier' | 'spline'
    | 'project' | 'intersect';
  datum?: 'origin' | 'x-axis' | 'y-axis';
  /** Mirror-image targets: the mirrored statement (a nested line-addressed
   * target, no role) whose image on the 2D mirror() statement at `line` is
   * addressed — rides `featureType: 'mirror'`. */
  source?: SolvedEmissionTargetParam;
  /** Fixed reference targets (P6): the `.ref(i)` edge index on the
   * project()/intersect() statement at `line`; null = the terse
   * single-entity form. Rides `featureType: 'project' | 'intersect'`. */
  refIndex?: number | null;
  /** Copy-duplicate targets: the `instance()` slot of a 2D copy()
   * statement's duplicate — rides `featureType: 'copy'`. */
  instanceIndex?: number;
  /** Anchor-point targets (P8): a bezier literal control point's 0-based
   * index — rides `featureType: 'bezier'`; the text anchor carries none
   * (its accessor is fixed). */
  pointIndex?: number;
};

export type SolvedGeometryParam = {
  /** An entity statement — the ellipse included: a solver entity whose
   * `center` role is its one point accessor — or a bezier/spline,
   * addressed only through its literal points (`featureType: 'bezier' |
   * 'spline'` + `pointIndex` on a `newIndex` target). */
  kind: 'line' | 'arc' | 'circle' | 'point' | 'ellipse' | 'eArc' | 'bezier' | 'spline';
  /** Rendered call text without binding or `;` — `line([0, 0], [40, 0])`. */
  text: string;
  guide?: boolean;
};

/**
 * A `text()` statement riding a solved emission — a drawing import's text.
 * The server puts the call together: the string, the path when the text is
 * written along a statement of the same emission, then the options.
 */
export type SolvedTextParam = {
  /** The string, as its literal: `"Plate A"`. */
  string: string;
  /** The options chained after the call: `.font('Arial').size(5).at([10, 20])`. */
  chain: string;
  /** The index in `geometry` of the statement the text follows. */
  path?: number;
  /** Fix the text's anchor where it is written. */
  fix?: boolean;
};

export type SolvedConstraintParam = {
  kind: string;
  targets: SolvedEmissionTargetParam[];
  valueExpr?: string;
  axis?: 'x' | 'y';
};

/**
 * The solved-sketch drawing-tool emission (sketch-rewrite P5): geometry +
 * constraint statements in ONE edit — geometry before the body's first
 * constraint statement, constraints appended at the body end, unbound
 * targets hoisted. Resolves with each geometry statement's final source
 * line so a drawing chain can reference its previous segment.
 */
export async function insertSolvedGeometry(options: {
  sketchLine: number;
  filePath?: string;
  geometry: SolvedGeometryParam[];
  constraints: SolvedConstraintParam[];
  /** Text statements, written after the constraints. */
  texts?: SolvedTextParam[];
  newVariables?: { name: string; initializer: string }[];
  /** Constraint statements to DELETE in the same edit, by 1-indexed line —
   * the constraint bar swaps out a replaced orientation and deletes the
   * coincident(s) behind a vertex pick. */
  removals?: { line: number }[];
  /** The sketch's drifted literals, settled on their solved positions first. */
  settle?: SketchPositionEditParam[];
}): Promise<{
  success: boolean;
  reason?: string;
  geometryLines?: number[];
  names?: (string | null)[];
  /** The sketch statement's post-edit line — added imports shift it, and a
   * chained follow-up emission before the next render must target it. */
  sketchLine?: number;
}> {
  try {
    const res = await engineFetch('api/sketch/insert-solved', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify(options),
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

/** The solved geometry of the entity the Split tool cuts (sketch-local). */
export type SplittableEntityParam =
  | { kind: 'line'; start: [number, number]; end: [number, number] }
  | { kind: 'arc'; start: [number, number]; end: [number, number]; center: [number, number]; cw: boolean }
  | { kind: 'circle'; center: [number, number]; radius: number };

export type SplitSketchEntityResult = {
  success: boolean;
  reason?: string;
  /** The split point on the entity. */
  at?: [number, number];
  /** Constraint statements the split deleted — nothing could carry them. */
  removed?: { line: number; kind: string }[];
  /** The pieces' binding names, first piece first. */
  names?: string[];
  /** The sketch statement's post-edit line (an added import shifts it). */
  sketchLine?: number;
};

/**
 * Sketch Split tool: cut the entity statement at `line` where the click
 * projects onto it. The kernel does the geometry; the route resolves each
 * hint (where a whole-entity constraint touches the entity) to the piece
 * that keeps it, and the statement transform rewrites the source.
 */
export function splitSketchEntity(options: {
  sketchLine: number;
  filePath?: string;
  line: number;
  entity: SplittableEntityParam;
  at: [number, number];
  hints?: { line: number; locus: [number, number] }[];
  /** The sketch's drifted literals, settled on their solved positions first. */
  settle?: SketchPositionEditParam[];
}): Promise<SplitSketchEntityResult> {
  return postSketchCut('api/sketch/split', options);
}

export type TrimSketchEntityResult = {
  success: boolean;
  reason?: string;
  /** Constraint statements the trim deleted — their geometry is gone. */
  removed?: { line: number; kind: string }[];
  /** The surviving pieces' binding names, in travel order. */
  names?: string[];
  /** The entity statement itself was deleted (nothing survived). */
  deleted?: boolean;
  /** The sketch statement's post-edit line (an added import shifts it). */
  sketchLine?: number;
};

/**
 * Sketch Trim tool: cut the entity statement at `line` at `cuts` (the
 * nearest crossings around the click, in travel order — none deletes the
 * whole entity) and delete piece `removed` of the result. The kernel does
 * the geometry; the route resolves each hint to the piece it touches (a
 * constraint on the removed piece goes with it); the statement transform
 * rewrites the source as what survives.
 */
export function trimSketchEntity(options: {
  sketchLine: number;
  filePath?: string;
  line: number;
  entity: SplittableEntityParam;
  cuts: [number, number][];
  /** Per cut, the entity crossing there — the cut end is pinned to it — or null. */
  cutters?: (SolvedEmissionTargetParam | null)[];
  removed: number;
  hints?: { line: number; locus: [number, number] }[];
  /** The sketch's drifted literals, settled on their solved positions first. */
  settle?: SketchPositionEditParam[];
}): Promise<TrimSketchEntityResult> {
  return postSketchCut('api/sketch/trim', options);
}

/** One edge's end at a fillet corner, by the edge statement's line. */
export type SketchFilletEndParam = {
  line: number;
  featureType: 'line' | 'arc';
  /** The end that sits at the corner. */
  role: 'start' | 'end';
};

/** A corner the Fillet tool rounds, planned on the solved sketch. */
export type SketchFilletCornerParam = {
  /** The edge the arc starts on. */
  a: SketchFilletEndParam;
  /** The edge the arc ends on. */
  b: SketchFilletEndParam;
  /** The corner itself — where a virtual sharp keeps whatever pinned it. */
  at: [number, number];
  /** The arc's guess: `start` is the tangent point on `a`, `end` the one on `b`. */
  start: [number, number];
  end: [number, number];
  center: [number, number];
  cw: boolean;
};

export type FilletSketchCornersResult = {
  success: boolean;
  reason?: string;
  /** The fillet arcs' binding names, in corner order. */
  names?: string[];
  /** The virtual sharps' binding names. */
  sharps?: string[];
  /** The sketch statement's post-edit line (an added import shifts it). */
  sketchLine?: number;
};

/**
 * Sketch Fillet tool (constraint-native): round `corners` with arcs of the
 * dimensioned radius. The statement transform moves each edge's corner end
 * to its tangent point, swaps the corner coincident for the arc recipe and
 * keeps every other constraint on the corner through a virtual sharp — the
 * rounded shape keeps its size and place.
 */
export function filletSketchCorners(options: {
  sketchLine: number;
  filePath?: string;
  corners: SketchFilletCornerParam[];
  radiusExpr: string;
  newVariables?: NewVariable[];
  /** The sketch's drifted literals, settled on their solved positions first. */
  settle?: SketchPositionEditParam[];
}): Promise<FilletSketchCornersResult> {
  return postSketchCut('api/sketch/fillet', options);
}

/** A statement the delete took along, by its line in the source BEFORE the edit. */
export type SweptStatementParam = { line: number; kind: string };

export type DeleteSketchEntitiesResult = {
  success: boolean;
  reason?: string;
  /** Constraint statements deleted because they named a deleted entity. */
  removed?: SweptStatementParam[];
  /** Statements deleted because they consumed a deleted entity (a derived op, text on a path). */
  dependents?: SweptStatementParam[];
};

/**
 * Sketcher Delete key: remove the entity statements at `lines` from the
 * sketch in one edit, with the constraints naming them and the statements
 * that consumed them; geometry that borrowed one of their points keeps its
 * place. The statement transform rewrites the source as what survives.
 */
export function deleteSketchEntities(options: {
  sketchLine: number;
  filePath?: string;
  lines: number[];
  /** The sketch's drifted literals, settled on their solved positions first. */
  settle?: SketchPositionEditParam[];
}): Promise<DeleteSketchEntitiesResult> {
  return postSketchCut('api/sketch/delete', options);
}

/** The Split/Trim round trip: the route's body, or a `reason` for a refusal or a failed request. */
async function postSketchCut<Result extends { success: boolean; reason?: string }>(
  path: string,
  options: object,
): Promise<Result> {
  try {
    const res = await engineFetch(path, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify(options),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      return { success: false, reason: body?.reason ?? body?.error ?? `Request failed (${res.status})` } as Result;
    }
    return body ?? ({ success: false, reason: 'Empty server response' } as Result);
  } catch {
    return { success: false, reason: 'Could not reach the FluidCAD server' } as Result;
  }
}

/**
 * The profile an extrude consumes: a sketch addressed by its source
 * location, or a face picked on a solid — synthesized into a face selector
 * server-side and swept as it stands (`extrude(25, e.endFaces())`).
 */
export type ExtrudeProfileRef = ExtrudeSketchProfileRef | { mode: 'face'; entity: ApplyFeatureEntity } | CurvesProfileRef;

/**
 * The profile of a surface given as curves, where it is no one sketch:
 * curve objects and sketches whole, each by its statement, and edges of
 * bodies — the picks of a curve operand row ({@link OperandInputRef}), as
 * many as the row holds — and single entities of a sketch
 * ({@link ProfilePickRef}). The statement takes each whole object as an
 * argument of its own and the edges as the selectors the engine names them
 * by, and the engine reads the curves of them all as one profile. An edit
 * may name, among them, arguments of the statement kept as written. A
 * solid takes none: curves enclose nothing to fill.
 */
export type CurvesProfileRef = { mode: 'curves'; picks: (ProfilePickRef | { kind: 'verbatim'; sourceIndex: number })[] };

/**
 * One pick of a `curves` profile: a curve operand row's pick
 * ({@link OperandInputRef}) — a sketch or a curve whole, an edge of a body
 * — or one entity of a sketch on its own, by its sketch's call site and its
 * own statement's. The server exports the entity through the sketch
 * callback's return value and names it there (`s.geometries.l1`).
 */
export type ProfilePickRef = OperandInputRef;

/** A sketch profile, addressed by its source location. */
export type ExtrudeSketchProfileRef = {
  /** `active` consumes the sketch implicitly; `bound` binds it to a variable. */
  mode: 'active' | 'bound';
  filePath: string;
  line: number;
  column: number;
};

/** The extrude options the dialog edits, shared by create and edit applies. */
export type ExtrudeOptionValues = {
  op: 'add' | 'remove' | 'new';
  /** Extrusion distance; null is a through-all remove. */
  distance: ValueExpr | null;
  /** Second (opposite-direction) distance — `extrude(d1, d2)`; excludes symmetric. */
  distance2: ValueExpr | null;
  /** `.symmetric()` — the distance splits equally across the sketch plane. */
  symmetric: boolean;
  /** `.draft(angle)` taper in degrees, or null for a straight extrude. */
  draft: ValueExpr | null;
  /**
   * `.endOffset(value)` — pulls the swept end back by that much (negative
   * pushes it past), the target face of an up-to-face extrude included. Null
   * writes no chain.
   */
  endOffset: ValueExpr | null;
  /** False writes `.drill(false)` — inner closed regions extrude as solid; an expression writes `.drill(<expr>)`. */
  drill: boolean | FeatureExprValue;
  /** `.thin()` offsets, or null for a plain extrude. */
  thin: [ValueExpr] | [ValueExpr, ValueExpr] | null;
  /** Declarations the dialog's expression fields committed (`myVar = 50`). */
  newVariables?: NewVariable[];
} & SurfaceRequestFlag;

/**
 * The face an up-to-face extrude ends on when it is not a picked one: the
 * nearest or the farthest face the extrusion runs into, written as that
 * literal and resolved by the kernel.
 */
export type ExtrudeFaceTarget = 'first-face' | 'last-face';

export type ExtrudeApplyOptions = ExtrudeOptionValues & {
  profile: ExtrudeProfileRef;
  /** Up-to-face target replacing the distance(s): a picked face, or first/last. */
  toFace?: ApplyFeatureEntity | ExtrudeFaceTarget;
  /** The solid statements the `.scope(…)` chain names; empty writes no chain. */
  scope?: SketchSourceRef[];
  /** The picked profile regions — declared in the sketch and named in `.region(…)`; empty writes no chain. */
  regions?: RegionPick[];
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) an extrude/cut
 * statement consuming a sketch profile or a picked face. Same endpoint and
 * response shape as {@link applyFeature}; the picks involved — a face
 * profile, a picked up-to-face target — are synthesized into face selectors
 * server-side.
 */
export async function applyExtrude(options: ExtrudeApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'extrude',
    op: options.op,
    distance: options.distance,
    distance2: options.distance2,
    symmetric: options.symmetric,
    draft: options.draft,
    endOffset: options.endOffset,
    drill: options.drill,
    thin: options.thin,
    surface: options.surface,
    newVariables: options.newVariables,
    profile: options.profile,
    toFace: options.toFace,
    scope: options.scope,
    regions: options.regions,
    preview: options.preview,
  }, options.signal);
}

/** A sketch input addressed by its rendered source location. */
export type SketchSourceRef = { filePath: string; line: number; column: number };

/** The rib options the dialog edits, shared by create and edit applies. */
export type RibOptionValues = {
  op: 'add' | 'remove' | 'new';
  /** Wall thickness; the sign picks the side of the sketch plane. */
  thickness: ValueExpr;
  /** `.parallel()` — extrude in-plane, perpendicular to the spine. */
  parallel: boolean;
  /** `.extend()` — push the spine endpoints out into the surrounding walls. */
  extend: boolean;
  /** `.draft(angle)` taper in degrees, or null for straight walls. */
  draft: ValueExpr | null;
  /** Declarations the dialog's expression fields committed (`myVar = 50`). */
  newVariables?: NewVariable[];
};

export type RibApplyOptions = RibOptionValues & {
  spine: ExtrudeSketchProfileRef;
  /** The solid statements the rib's `.scope(…)` names; empty writes no chain. */
  scope: SketchSourceRef[];
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a rib statement
 * consuming a sketch spine. Same endpoint and response shape as
 * {@link applyFeature}; no picks are involved — the scope targets are
 * whole-solid statements addressed by call site.
 */
export async function applyRib(options: RibApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'rib',
    op: options.op,
    thickness: options.thickness,
    parallel: options.parallel,
    extend: options.extend,
    draft: options.draft,
    newVariables: options.newVariables,
    spine: options.spine,
    scope: options.scope,
    preview: options.preview,
  }, options.signal);
}

// ---------------------------------------------------------------------------
// Tab (sheet metal)
// ---------------------------------------------------------------------------

/** The side of the sketch plane a tab's thickness goes to: the sketch normal's, the other (`.flip()`), or half each (`.symmetric()`). */
export type TabSide = 'one' | 'flip' | 'symmetric';

/** The tab options the dialog edits, shared by create and edit applies. A tab removes nothing. */
export type TabOptionValues = {
  op: 'add' | 'new';
  side: TabSide;
};

export type TabApplyOptions = TabOptionValues & {
  profile: ExtrudeSketchProfileRef;
  /** The picked profile regions, as an extrude's; empty writes no chain. */
  regions?: RegionPick[];
  /** The solid statements the `.scope(…)` chain names; empty writes no chain. */
  scope?: SketchSourceRef[];
  /**
   * The sheet's thickness, as an expression: sent only when the part the
   * statement lands in states no rules. The server then writes
   * `sheetMetal(<thickness>)` first and the tab after it, in one edit.
   */
  thickness?: string;
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a `tab(…)`
 * statement consuming a sketch profile. Same endpoint and response shape as
 * {@link applyFeature}.
 */
export async function applyTab(options: TabApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'tab',
    op: options.op,
    side: options.side,
    profile: options.profile,
    regions: options.regions,
    scope: options.scope,
    thickness: options.thickness,
    preview: options.preview,
  }, options.signal);
}

// ---------------------------------------------------------------------------
// Contour flange (sheet metal)
// ---------------------------------------------------------------------------

/** Which side of its profile a contour flange's sheet goes to, looking along it from its start. */
export type ContourSide = 'left' | 'right' | 'center';

/** How far a contour flange that starts a part is swept: one distance, two (along the normal, then against it), or one split in two. */
export type ContourFlangeExtent =
  | { kind: 'one'; distance: ValueExpr }
  | { kind: 'two'; distance: ValueExpr; distance2: ValueExpr }
  | { kind: 'symmetric'; distance: ValueExpr };

/**
 * The contour flange options the dialog edits, restated whole by a create
 * and by an edit: starting a part an extent and a side; along edges a
 * placement and the corners' options. A contour flange removes nothing.
 */
export type ContourFlangeOptionValues = {
  op: 'add' | 'new';
  /** Starting a part: how far it is swept; null along edges. */
  extent: ContourFlangeExtent | null;
  /** Starting a part: the side of the profile; `left` (never written) along edges. */
  side: ContourSide;
  /** The radius of the sharp corners' bends, and the K-factor of every bend; null follows the rules. */
  radius: ValueExpr | null;
  kFactor: ValueExpr | null;
  /** Along edges: how much of each edge it takes; `full` starting a part. */
  placement: FlangePlacement;
  miter: boolean;
  gap: ValueExpr | null;
  cornerRelief: CornerRelief | null;
  /** Declarations the dialog's expression fields committed (`d = 120`). */
  newVariables?: NewVariable[];
};

export type ContourFlangeApplyOptions = ContourFlangeOptionValues & {
  /** The profile sketch; it is always bound to a variable. */
  profile: { filePath: string; line: number; column: number };
  /** The picked edges, in the order picked; empty for one that starts a part. */
  edges: FlangeEdgeRef[];
  /**
   * Starting a part that states no rules: the sheet's thickness, as an
   * expression. The server then writes `sheetMetal(<thickness>)` first.
   */
  thickness?: string;
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a contour
 * flange: `contourFlange(s)` or `contourFlange(s, edges)`, then its chains.
 * Same endpoint and response shape as {@link applyFeature}.
 */
export async function applyContourFlange(options: ContourFlangeApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'contour-flange',
    op: options.op,
    profile: options.profile,
    edges: options.edges,
    extent: options.extent,
    side: options.side,
    radius: options.radius,
    kFactor: options.kFactor,
    placement: options.placement,
    miter: options.miter,
    gap: options.gap,
    cornerRelief: options.cornerRelief,
    thickness: options.thickness,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

// ---------------------------------------------------------------------------
// Lofted flange (sheet metal)
// ---------------------------------------------------------------------------

/** Which side of its profiles a lofted flange's thickness goes to. */
export type LoftSide = 'outside' | 'inside' | 'center';

/** A point of the model, as `.rip([x, y, z])` writes it. */
export type RipPoint = [number, number, number];

/**
 * The lofted flange options the dialog edits, restated whole by a create
 * and by an edit. A lofted flange removes nothing.
 */
export type LoftedFlangeOptionValues = {
  op: 'add' | 'new';
  /** The bends per curved region — `.facets(n)`; null takes them from the tolerance. Never beside a tolerance. */
  facets: ValueExpr | null;
  /** How far a facet may stand off its curve — `.tolerance(t)`; null is the engine's default. */
  tolerance: ValueExpr | null;
  /** Curved regions kept smooth where they are a cone or a cylinder — `.rolled()`. */
  rolled: boolean;
  side: LoftSide;
  /** The K-factor of every bend; null follows the rules. */
  kFactor: ValueExpr | null;
  /** Declarations the dialog's expression fields committed (`n = 12`). */
  newVariables?: NewVariable[];
};

export type LoftedFlangeApplyOptions = LoftedFlangeOptionValues & {
  /** The two profile sketches, in the statement's order; each is always bound to a variable. */
  profile: { filePath: string; line: number; column: number };
  second: { filePath: string; line: number; column: number };
  /** Where closed profiles are split — `.rip([x, y, z])`; null is the engine's default place. */
  rip: RipPoint | null;
  /**
   * In a part that states no rules: the sheet's thickness, as an
   * expression. The server then writes `sheetMetal(<thickness>)` first.
   */
  thickness?: string;
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a lofted
 * flange: `loftedFlange(a, b)`, then its chains. Same endpoint and response
 * shape as {@link applyFeature}.
 */
export async function applyLoftedFlange(options: LoftedFlangeApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'lofted-flange',
    op: options.op,
    profile: options.profile,
    second: options.second,
    facets: options.facets,
    tolerance: options.tolerance,
    rolled: options.rolled,
    rip: options.rip,
    side: options.side,
    kFactor: options.kFactor,
    thickness: options.thickness,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

// ---------------------------------------------------------------------------
// Flange (sheet metal)
// ---------------------------------------------------------------------------

/** Where a flange sits relative to the plane of its edge: its outer face in it, its inner face in it, or the bend starting at it. */
export type FlangePosition = 'material-inside' | 'material-outside' | 'bend-outside';

/** What a flange's length is measured from: the outer virtual corner, the inner one, or the end of the bend. */
export type FlangeMeasure = 'outer' | 'inner' | 'bend';

/** An edge a flange grows from, or the narrow face picked for it: one viewport pick. */
export type FlangeEdgeRef = { kind: 'edge' | 'face'; shapeId: string; index: number };

/**
 * How much of its edge a flange takes: all of it, a width centred on it
 * (`.width(w)`), a width at a distance from the edge's start or end
 * (`.width(w).offset(o)` / `.offset(o, "end")`), or what two distances from
 * the ends leave (`.inset(a, b)`).
 */
export type FlangePlacement =
  | { kind: 'full' }
  | { kind: 'centred'; width: ValueExpr }
  | { kind: 'start' | 'end'; width: ValueExpr; offset: ValueExpr }
  | { kind: 'both'; start: ValueExpr; end: ValueExpr };

/** A flange's own bend relief, overriding the rules': its type, and the sizes given — a tear takes none. */
export type FlangeRelief = { type: BendRelief; depth?: ValueExpr | null; width?: ValueExpr | null };

/** The flange options the dialog edits, restated whole by a create and by an edit. A flange removes nothing. */
export type FlangeOptionValues = {
  op: 'add' | 'new';
  /** Null writes no `.angle()`, as a literal 90 does. */
  angle: ValueExpr | null;
  flip: boolean;
  position: FlangePosition;
  /** Never anything but `'outer'` beside an up-to target (refused, 400). */
  from: FlangeMeasure;
  /** This bend's own radius and K-factor; null follows the rules. */
  radius: ValueExpr | null;
  kFactor: ValueExpr | null;
  placement: FlangePlacement;
  /** Null follows the rules. */
  relief: FlangeRelief | null;
  /** Whether walls meeting at an outside corner are mitred; false writes `.miter(false)`. */
  miter: boolean;
  /** The gap between walls that meet at a corner; null follows the rules. */
  gap: ValueExpr | null;
  /** The corner relief; null follows the rules. */
  cornerRelief: CornerRelief | null;
  /** Declarations the dialog's expression fields committed (`w = 50`). */
  newVariables?: NewVariable[];
};

export type FlangeApplyOptions = FlangeOptionValues & {
  /** The picked edges, in the order picked: one or more. */
  edges: FlangeEdgeRef[];
  /** The length; null exactly when `upTo` is given. */
  length: ValueExpr | null;
  /** The target the wall ends on — the mirror's plane shapes; a face is written as its selector, an origin plane as its name. */
  upTo: RepeatPlaneRef | null;
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a flange:
 * `flange(length, edges)`, or `flange(edges).upTo(target)`, then its chains
 * in canonical order, each only when set. The edges are written as
 * accessors of the statements that made them (one, or a list), which gain
 * a `const` when unnamed. Same endpoint and response shape as
 * {@link applyFeature}.
 */
export async function applyFlange(options: FlangeApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'flange',
    op: options.op,
    edges: options.edges,
    length: options.length,
    upTo: options.upTo,
    angle: options.angle,
    flip: options.flip,
    position: options.position,
    from: options.from,
    radius: options.radius,
    kFactor: options.kFactor,
    placement: options.placement,
    relief: options.relief,
    miter: options.miter,
    gap: options.gap,
    cornerRelief: options.cornerRelief,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

// ---------------------------------------------------------------------------
// Hem (sheet metal)
// ---------------------------------------------------------------------------

/** The shape of a hem's fold: flat over the wall, a gap apart, curled with its flat back down, or curled alone. */
export type HemType = 'closed' | 'open' | 'teardrop' | 'rolled';

/** Where a hem sits against the plane of its edge: the fold's outside in it (the part keeps its size), or the fold starting at it. */
export type HemPosition = 'inside' | 'outside';

/** The hem options the dialog edits, restated whole by a create and by an edit. A hem takes no operation. */
export type HemOptionValues = {
  type: HemType;
  /** The distance between the wall and the returning flat; null for the type's default. Never sent for a roll. */
  gap: ValueExpr | null;
  /** A teardrop's or a roll's inside radius; null takes the rules' (a roll needs one). Never sent for a closed or open hem. */
  radius: ValueExpr | null;
  /** How far a roll turns; null writes no `.angle()` (270). Only for a roll. */
  angle: ValueExpr | null;
  flip: boolean;
  position: HemPosition;
  /** This hem's own K-factor; null follows the rules. */
  kFactor: ValueExpr | null;
  placement: FlangePlacement;
  /** Null follows the rules. */
  relief: FlangeRelief | null;
  /** Whether hems meeting at an outside corner are mitred; false writes `.miter(false)`. */
  miter: boolean;
  /** Declarations the dialog's expression fields committed (`w = 50`). */
  newVariables?: NewVariable[];
};

export type HemApplyOptions = HemOptionValues & {
  /** The picked edges, in the order picked: one or more. */
  edges: FlangeEdgeRef[];
  /** The length; null exactly for a roll. */
  length: ValueExpr | null;
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a hem:
 * `hem(length, edges)`, or `hem(edges)` for a roll, then its chains in
 * canonical order, each only when set. The edges are written as a
 * flange's. Same endpoint and response shape as {@link applyFeature}.
 */
export async function applyHem(options: HemApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'hem',
    edges: options.edges,
    length: options.length,
    ...hemOptionFields(options),
    preview: options.preview,
  }, options.signal);
}

/**
 * The cut-out options the dialog edits, shared by create and edit applies:
 * each one of the statement's words, sent only when it is not the default
 * — the server reads one left out as the default, and writes no chain for it.
 */
export type CutoutOptionValues = {
  /** Omitted for 'union'. */
  extent?: CutoutExtent;
  /** Omitted for 'all'. */
  through?: CutoutThrough;
};

export type CutoutApplyOptions = CutoutOptionValues & {
  /** The profile sketch; it is always bound to a variable. */
  profile: SketchSourceRef;
  /** Solid statements the removal is scoped to; empty or omitted cuts every part it meets. */
  scope?: SketchSourceRef[];
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a cut-out:
 * `cutout(s)`, then `.extent(…)` and `.through(…)` when not the default,
 * and `.scope(…)`. Same endpoint and response shape as {@link applyFeature}.
 */
export async function applyCutout(options: CutoutApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'cutout',
    profile: options.profile,
    extent: options.extent,
    through: options.through,
    scope: options.scope,
    preview: options.preview,
  }, options.signal);
}

export type UnbendApplyOptions = {
  /** The curved faces of the bends to lay flat, or `all` for every bend of the part (`unbend()`). */
  bends: FaceRef[] | 'all';
  /** The face of the wall that stays in place (`.fixed(…)`); omitted or null keeps the part's first wall there. */
  fixed?: FaceRef | null;
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) an unbend:
 * `unbend()` for every bend of the part, else `unbend(<bends>)` with the
 * picked faces synthesized into selectors, then `.fixed(<face>)`. Same
 * endpoint and response shape as {@link applyFeature}.
 */
export async function applyUnbend(options: UnbendApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'unbend',
    bends: options.bends,
    fixed: options.fixed ?? null,
    preview: options.preview,
  }, options.signal);
}

export type RebendApplyOptions = {
  /** The unbend statement to fold back; it is always bound to a variable. */
  unbend: SketchSourceRef;
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a rebend:
 * `rebend(ub)`, the unbend bound to its variable. Same endpoint and
 * response shape as {@link applyFeature}.
 */
export async function applyRebend(options: RebendApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'rebend',
    unbend: options.unbend,
    preview: options.preview,
  }, options.signal);
}

/** The option fields a hem create and edit both send. */
function hemOptionFields(options: HemOptionValues) {
  return {
    type: options.type,
    gap: options.gap,
    radius: options.radius,
    angle: options.angle,
    flip: options.flip,
    position: options.position,
    kFactor: options.kFactor,
    placement: options.placement,
    relief: options.relief,
    miter: options.miter,
    newVariables: options.newVariables,
  };
}

// ---------------------------------------------------------------------------
// Bend (sheet metal)
// ---------------------------------------------------------------------------

/** Which side of a bend's line stays where it is: the one with more material, or the other. */
export type BendKeep = 'larger' | 'other';

/** Where a bend sits on its line: centred on it, starting at it (the strip on the side that moves), or ending at it. */
export type BendAlign = 'center' | 'start' | 'end';

/** The sides a bend keeps, the default first. */
export const BEND_KEEPS: readonly BendKeep[] = ['larger', 'other'];

/** The alignments of a bend on its line, the default first. */
export const BEND_ALIGNS: readonly BendAlign[] = ['center', 'start', 'end'];

/** The bend options the dialog edits, restated whole by a create and by an edit: each left at its default writes no chain. */
export type BendOptionValues = {
  /** Null writes no `.angle()`, as a literal 90 does. */
  angle: ValueExpr | null;
  flip: boolean;
  keep: BendKeep;
  align: BendAlign;
  /** This bend's own radius and K-factor; null follows the rules. */
  radius: ValueExpr | null;
  kFactor: ValueExpr | null;
  /** Declarations the dialog's expression fields committed (`a = 45`). */
  newVariables?: NewVariable[];
};

export type BendApplyOptions = BendOptionValues & {
  /**
   * The lines row's picks, in pick order: a line of a sketch on its own (its
   * sketch and its own statement), a curve or a sketch whole by statement, a
   * straight edge by viewport address. At least one.
   */
  lines: OperandInputRef[];
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a bend —
 * `bend(line)`, or `bend([l1, l2])` for several, named `Bend n`, then
 * `.angle()`, `.flip()`, `.keep('other')`, `.align()`, `.radius()` and
 * `.kFactor()`, each only when set. A line of a sketch is exported from its
 * sketch first and written through it (`s.geometries.l1`); edges are written
 * as a selector of the statement that made them. Same endpoint and response
 * shape as {@link applyFeature}; a face among the lines is refused (400).
 */
export async function applyBend(options: BendApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'bend',
    lines: options.lines,
    angle: options.angle,
    flip: options.flip,
    keep: options.keep,
    align: options.align,
    radius: options.radius,
    kFactor: options.kFactor,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

// ---------------------------------------------------------------------------
// Jog (sheet metal)
// ---------------------------------------------------------------------------

/** Which side of a jog's line stays where it is: the one with more material, or the other. */
export type JogKeep = 'larger' | 'other';

/**
 * What a jog's offset is measured between: the two skins that face each
 * other across the step (inside), the skins on the same side of the sheet —
 * how far the sheet moves — (outside), or the two outermost skins (overall).
 */
export type JogMeasure = 'inside' | 'outside' | 'overall';

/** The sides a jog keeps, the default first. */
export const JOG_KEEPS: readonly JogKeep[] = ['larger', 'other'];

/** What a jog's offset may be measured between, the default first. */
export const JOG_MEASURES: readonly JogMeasure[] = ['inside', 'outside', 'overall'];

/** The jog options the dialog edits, restated whole by a create and by an edit: each left at its default writes no chain. */
export type JogOptionValues = {
  /** How far the far side steps — the call's second argument, always written. */
  offset: ValueExpr;
  measure: JogMeasure;
  /** Null writes no `.angle()`, as a literal 90 does. */
  angle: ValueExpr | null;
  flip: boolean;
  keep: JogKeep;
  /** The far side keeps its place and the flat grows (`.fixedLength()`); false preserves material. */
  fixedLength: boolean;
  /** This jog's own radius and K-factor; null follows the rules. */
  radius: ValueExpr | null;
  kFactor: ValueExpr | null;
  /** Declarations the dialog's expression fields committed (`o = 5`). */
  newVariables?: NewVariable[];
};

export type JogApplyOptions = JogOptionValues & {
  /**
   * The line row's one pick: a line of a sketch on its own (its sketch and
   * its own statement), a curve whole by statement, a straight edge by
   * viewport address. Exactly one: the server refuses two (400).
   */
  line: OperandInputRef[];
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a jog —
 * `jog(line, offset)`, named `Jog n`, then `.measure()`, `.angle()`,
 * `.flip()`, `.keep('other')`, `.fixedLength()`, `.radius()` and
 * `.kFactor()`, each only when set. A line of a sketch is exported from its
 * sketch first and written through it (`s.geometries.l1`); an edge is
 * written as a selector of the statement that made it. Same endpoint and
 * response shape as {@link applyFeature}.
 */
export async function applyJog(options: JogApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'jog',
    line: options.line,
    offset: options.offset,
    measure: options.measure,
    angle: options.angle,
    flip: options.flip,
    keep: options.keep,
    fixedLength: options.fixedLength,
    radius: options.radius,
    kFactor: options.kFactor,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

// ---------------------------------------------------------------------------
// Hole
// ---------------------------------------------------------------------------

/** The hole size: a drilled diameter, or a fastener size label ('M6', '1/4', '#10') — a variable's too, written bare. */
export type HoleSizeSpec =
  | { kind: 'diameter'; value: ValueExpr }
  | { kind: 'fastener'; label: string | FeatureRefValue };

/**
 * How a fastener size becomes a diameter: a clearance fit, or the tap drill
 * for a pitch (null = coarse). The fit and the pitch take a variable or an
 * expression in place of the literal; a referenced or computed pitch always
 * writes the argument.
 */
export type HoleFastenerSpec =
  | { type: 'clearance'; fit: 'close' | 'normal' | 'loose' | FeatureRefValue | FeatureExprValue }
  | { type: 'tapped'; pitch: number | FeatureRefValue | FeatureExprValue | null };

/** The entry of the hole; null values read the fastener tables. */
export type HoleStyleSpec =
  | { kind: 'counterbore'; diameter: ValueExpr | null; depth: ValueExpr | null }
  | { kind: 'countersink'; diameter: ValueExpr | null; angle: ValueExpr | null };

/** The hole options the dialog edits, shared by create and edit applies. */
export type HoleOptionValues = {
  size: HoleSizeSpec;
  fastener: HoleFastenerSpec | null;
  style: HoleStyleSpec | null;
  /** Blind depth to the shoulder, or null for through all. */
  depth: ValueExpr | null;
  /** Drill point included angle below the shoulder; null is a flat bottom. */
  tipAngle: ValueExpr | null;
  /** Declarations the dialog's expression fields committed (`myVar = 50`). */
  newVariables?: NewVariable[];
};

/**
 * Where a hole starts: an existing connector statement (plus `slot` for one
 * of its copies, `bolt.instance(2)`), a picked vertex (a sketch point
 * exported from its sketch, or a solid vertex named through an edge
 * endpoint), or a face/edge anchor — a new connector inside a part, the
 * bare anchor expression outside one.
 */
export type HolePlacementRef =
  | ({ kind: 'connector'; slot?: number } & SketchSourceRef)
  | { kind: 'vertex'; entity: ApplyFeatureEntity }
  | { kind: 'anchor'; entity: ApplyFeatureEntity; anchor: ConnectorAnchor; name: string };

/**
 * The `.fasten(…)` chain of a clearance hole: the matching tapped hole cut
 * into the next solid along each hole's axis — its pitch (null is the coarse
 * pitch; a variable's name or an expression writes bare), its blind depth
 * from the face it enters that solid through (null is through all) and the
 * drill point angle below that depth (null is a flat bottom).
 */
export type HoleFastenRef = { pitch: number | FeatureRefValue | FeatureExprValue | null; depth: ValueExpr | null; tipAngle: ValueExpr | null };

export type HoleApplyOptions = HoleOptionValues & {
  placements: HolePlacementRef[];
  /** The solid statements the hole's `.scope(…)` names; empty writes no chain. */
  scope: SketchSourceRef[];
  /** The `.fasten(…)` chain; null writes none. */
  fasten?: HoleFastenRef | null;
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/** Ask the server to write (or, with `preview`, just render) a hole statement. */
export async function applyHole(options: HoleApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'hole',
    size: options.size,
    fastener: options.fastener,
    style: options.style,
    depth: options.depth,
    tipAngle: options.tipAngle,
    newVariables: options.newVariables,
    placements: options.placements,
    scope: options.scope,
    fasten: options.fasten ?? null,
    preview: options.preview,
  }, options.signal);
}

/** An edited placement: a kept argument by position, or a new pick. */
export type HoleEditPlacementRef = { kind: 'verbatim'; sourceIndex: number } | HolePlacementRef;

export type HoleEditOptions = HoleOptionValues & EditSessionFields & {
  /** Full replacement placement list; omitted keeps the statement's own. */
  placements?: HoleEditPlacementRef[];
  /**
   * Full replacement scope list; omitted keeps the statement's own chain,
   * an empty list drops it (back to whole-scene cutting).
   */
  scope?: ScopeTargetRef[];
  /** The `.fasten(…)` chain; omitted keeps the statement's own, null drops it. */
  fasten?: HoleFastenRef | null;
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the hole statement at `edit` in place. */
export async function applyHoleEdit(
  edit: FeatureEditTarget,
  options: HoleEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'hole',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    size: options.size,
    fastener: options.fastener,
    style: options.style,
    depth: options.depth,
    tipAngle: options.tipAngle,
    newVariables: options.newVariables,
    placements: options.placements,
    scope: options.scope,
    fasten: options.fasten,
    preview: options.preview,
  }, options.signal);
}

/** The revolve options the dialog edits, shared by create and edit applies. */
export type RevolveOptionValues = {
  op: 'add' | 'remove' | 'new';
  /** Sweep angle in degrees; 360 (the API default) writes no argument. */
  angle: ValueExpr;
  /** `.symmetric()` — the sweep splits equally across the sketch plane. */
  symmetric: boolean;
  /** `.thin()` offsets, or null for a plain revolve. */
  thin: [ValueExpr] | [ValueExpr, ValueExpr] | null;
  /** Declarations the dialog's expression fields committed (`myVar = 50`). */
  newVariables?: NewVariable[];
} & SurfaceRequestFlag;

/**
 * An axis slot's request field, as every axis dialog sends it (revolve,
 * helix, repeat, rotate, copy): a standard world axis, an existing
 * `axis(…)` statement addressed by its source location, a picked edge —
 * synthesized into `axis(<edge selector>)` server-side — or a connector
 * standing for its Z axis through its origin: its `connector()` statement
 * by call site, plus the pattern slot for one of its copies
 * (`bolt.instance(2)`).
 */
export type RevolveAxisRef =
  | { kind: 'standard'; axis: 'x' | 'y' | 'z' }
  | ({ kind: 'axis' } & SketchSourceRef)
  | { kind: 'edge'; entity: ApplyFeatureEntity }
  | ({ kind: 'connector'; slot?: number } & SketchSourceRef);

/**
 * What a direction slot holds, as an apply request names it — one kind per
 * kind of the server's direction spec: the axis forms of
 * {@link RevolveAxisRef} (a world axis, an `axis()` statement or a connector
 * by call site, a picked straight edge), an origin plane, a `plane()`
 * statement by call site, or a picked planar face. The server writes a
 * picked edge or face as its selector; an axis gives its own direction, a
 * plane its normal.
 */
export type DirectionRef =
  | RevolveAxisRef
  | { kind: 'standard-plane'; plane: 'xy' | 'xz' | 'yz' }
  | ({ kind: 'plane' } & SketchSourceRef)
  | { kind: 'face'; entity: ApplyFeatureEntity };

export type RevolveApplyOptions = RevolveOptionValues & {
  /**
   * The sketch to turn — or, for a surface alone, its curves: one curve
   * object whole or edges of a body, written after the axis and the angle.
   */
  profile: ExtrudeSketchProfileRef | CurvesProfileRef;
  axis: RevolveAxisRef;
  /** The solid statements the `.scope(…)` chain names; empty writes no chain. */
  scope?: SketchSourceRef[];
  /** The picked profile regions — declared in the sketch and named in `.region(…)`; empty writes no chain. */
  regions?: RegionPick[];
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a revolve
 * statement sweeping a sketch profile around an axis. Same endpoint and
 * response shape as {@link applyFeature}.
 */
export async function applyRevolve(options: RevolveApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'revolve',
    op: options.op,
    angle: options.angle,
    symmetric: options.symmetric,
    thin: options.thin,
    surface: options.surface,
    newVariables: options.newVariables,
    profile: options.profile,
    axis: options.axis,
    scope: options.scope,
    regions: options.regions,
    preview: options.preview,
  }, options.signal);
}

/**
 * The helix source: the axis inputs (a standard world axis, an axis
 * statement by call site, a picked edge synthesized into `axis(<edge>)`, or
 * a connector) plus a picked cylindrical/conical face — its selector on its
 * own.
 */
export type HelixSourceRef =
  | RevolveAxisRef
  | { kind: 'face'; entity: ApplyFeatureEntity };

/**
 * The helix geometry options the dialog edits, shared by create and edit
 * applies. Every field is optional — null omits its chained method so the
 * helix() API default applies (in face mode, radius/height default from the
 * face).
 */
export type HelixOptionValues = {
  /** Start radius; null uses the API default (20, or a face's radius). */
  radius: ValueExpr | null;
  /** End radius for a tapered (conical) helix; null keeps it cylindrical. */
  endRadius: ValueExpr | null;
  /** Axial rise per turn; null derives it from height and turns. */
  pitch: ValueExpr | null;
  /** Number of full turns; null uses the API default (1). */
  turns: ValueExpr | null;
  /** Total axial height; null uses pitch × turns, or the face's height. */
  height: ValueExpr | null;
  /** Shift the start along the axis; null is no shift. */
  startOffset: ValueExpr | null;
  /** Shift the end along the axis; null is no shift. */
  endOffset: ValueExpr | null;
  /** Declarations the dialog's expression fields committed (`myVar = 50`). */
  newVariables?: NewVariable[];
};

export type HelixApplyOptions = HelixOptionValues & {
  source: HelixSourceRef;
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a helix statement
 * — a helical wire around an axis or on a cylindrical/conical face. Same
 * endpoint and response shape as {@link applyFeature}.
 */
export async function applyHelix(options: HelixApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'helix',
    source: options.source,
    radius: options.radius,
    endRadius: options.endRadius,
    pitch: options.pitch,
    turns: options.turns,
    height: options.height,
    startOffset: options.startOffset,
    endOffset: options.endOffset,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

/**
 * One pick of a curve or surface operand row as the apply route takes it:
 * the ghost's {@link GhostOperandRef} with a statement's column, so a row
 * sends one list to both; a sketch entity on its own, and one curve's edges
 * as one pick ({@link EdgesRef}).
 */
export type OperandInputRef =
  | { kind: 'statement'; filePath: string; line: number; column: number }
  | { kind: 'edge' | 'face'; shapeId: string; index: number }
  | EdgesRef
  | SketchEntityRef;

/**
 * One entity of a sketch picked on its own in a curve row — a line, an arc,
 * a spline where its sketch was not taken whole: its sketch's call site and
 * its own statement's. The server exports the entity through the sketch
 * callback's return value and names it there (`s.geometries.l1`). On the
 * ghost wire the same pick is a statement ref at the entity's own line.
 */
export type SketchEntityRef = { kind: 'sketch-entity'; sketch: SketchSourceRef; entity: SketchSourceRef };

/**
 * One element of an operand row an edit replaces, in the order the statement
 * is to hold them: a new pick, or one of the statement's own operands kept
 * as written, by its place in the row (the index into the parsed
 * `<row>Texts`). Every row takes it; the dialogs send it for a row whose
 * elements are kept one by one (a composite curve's pieces), and a list of
 * kept elements alone in the statement's order rewrites nothing.
 */
export type OperandEditRef =
  | { kind: 'verbatim'; sourceIndex: number }
  | OperandInputRef;

/**
 * One pick of a guide row as the apply route takes it: a curve as a pick of
 * a curve row is, or a vertex by its viewport address — the ghost's
 * {@link GhostGuideRef} with a statement's column. A vertex is written as
 * the point it names: a solid's corner as the end of the edge that names it
 * (`e.endEdges(0).start()`), a sketch's vertex as its sketch point
 * (`s.geometries.p1`), exported from the sketch first.
 */
export type GuideInputRef =
  | OperandInputRef
  | { kind: 'vertex'; shapeId: string; index: number };

/** One element of a guide row an edit replaces: a new pick, or one of the statement's own guides kept as written, by its place. */
export type GuideEditRef =
  | { kind: 'verbatim'; sourceIndex: number }
  | GuideInputRef;

export type IntersectionCurveApplyOptions = {
  /** The first row's picks, in pick order: surfaces by statement, faces by viewport address. */
  first: OperandInputRef[];
  /** The second row's picks. */
  second: OperandInputRef[];
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) an intersection
 * curve — `intersect(first, second)` outside a sketch. Same endpoint and
 * response shape as {@link applyFeature}.
 */
export async function applyIntersectionCurve(options: IntersectionCurveApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'intersection-curve',
    first: options.first,
    second: options.second,
    preview: options.preview,
  }, options.signal);
}

export type ProjectedCurveApplyOptions = {
  /** The curve row's picks, in pick order: sketches and curves by statement, edges by viewport address. */
  source: OperandInputRef[];
  /** The surface row's picks: surfaces by statement, faces by viewport address. */
  target: OperandInputRef[];
  mode: ProjectionMode;
  /**
   * The direction, or null to leave `.direction()` out (the normal of the
   * plane the source lies in). Must be null with mode `'normal'`: the server
   * refuses the pair in the engine's words.
   */
  direction: DirectionRef | null;
  keep: ProjectionKeep;
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a projected
 * curve — `project(source, target)` outside a sketch, with `.mode('normal')`,
 * `.direction(…)` and `.keep('all')` each written only off its default.
 * Same endpoint and response shape as {@link applyFeature}.
 */
export async function applyProjectedCurve(options: ProjectedCurveApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'projected-curve',
    source: options.source,
    target: options.target,
    mode: options.mode,
    direction: options.direction,
    keep: options.keep,
    preview: options.preview,
  }, options.signal);
}

export type OffsetCurveApplyOptions = {
  /**
   * The distance: a number or an expression, its sign the side (positive to
   * the left of the edges). A literal zero is refused (400) in the engine's
   * words, "offset: the distance is zero.".
   */
  distance: ValueExpr;
  /** The curve row's picks, in pick order: sketches and curves by statement, edges by viewport address. */
  edges: OperandInputRef[];
  /** The surface row's picks — `{ on }`: surfaces by statement, faces by viewport address. */
  on: OperandInputRef[];
  /** Declarations the distance's expression field committed (`myVar = 50`). */
  newVariables?: NewVariable[];
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) an offset curve
 * — `offset(distance, edges, { on: faces })` outside a sketch, each row one
 * pick bare or several as a list. Same endpoint and response shape as
 * {@link applyFeature}.
 */
export async function applyOffsetCurve(options: OffsetCurveApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'offset-curve',
    distance: options.distance,
    edges: options.edges,
    on: options.on,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

/**
 * One end of a bridge as the apply route takes it: the ghost's
 * {@link GhostEndRef} with a curve end's statement column, so an end row
 * sends one value to both. An edge end is written as the edge's selector
 * with `.start()` / `.end()`; a curve end as its variable with `.start()` /
 * `.end()`; a vertex as the point synthesis writes it — a solid's corner
 * `e.sideEdges(…).start()` (send its end's continuity `'g0'` to meet it at
 * its position only), a sketch point `s.geometries.p1`, a sketch line's end
 * `s.geometries.l1.end()` (exported from the sketch by the transform). An
 * edge of a sketch has no selector: send the vertex at its end instead.
 */
export type EndInputRef =
  | { kind: 'edge-end'; shapeId: string; index: number; end: 'start' | 'end' }
  | { kind: 'curve-end'; filePath: string; line: number; column: number; end: 'start' | 'end' }
  | { kind: 'vertex'; shapeId: string; index: number };

export type BridgeApplyOptions = {
  /** Where the bridge starts. */
  from: EndInputRef;
  /** Where it ends. The same pick as `from` is refused (400), "bridge: the two ends are at the same point.". */
  to: EndInputRef;
  /** How it meets its start ('g1' is the default, written as no chain). */
  startContinuity: BridgeContinuity;
  /** How it meets its end. */
  endContinuity: BridgeContinuity;
  /**
   * How far it keeps going straight at its start, against the gap: a number
   * or an expression, not written at 1 (the default). At a start met at
   * `'g0'` it is not written, whatever it holds; elsewhere a literal zero or
   * negative number is refused (400) in the engine's words, "bridge: a
   * magnitude must be greater than zero.".
   */
  startMagnitude: ValueExpr;
  /** The same at its end. */
  endMagnitude: ValueExpr;
  /** Declarations the magnitudes' expression fields committed (`myVar = 50`). */
  newVariables?: NewVariable[];
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a bridge —
 * `bridge(from, to)` then `.continuity(…)` (left out when both ends are
 * `'g1'`, one value when alike, two when they differ),
 * `.startMagnitude(n)` and `.endMagnitude(n)` (each left out at 1 and at an
 * end met at `'g0'`), named `Bridge n`. Same endpoint and response shape as
 * {@link applyFeature}; a picked edge or vertex the synthesis cannot name
 * is refused (422) in its words.
 */
export async function applyBridge(options: BridgeApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'bridge',
    from: options.from,
    to: options.to,
    startContinuity: options.startContinuity,
    endContinuity: options.endContinuity,
    startMagnitude: options.startMagnitude,
    endMagnitude: options.endMagnitude,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

export type CompositeCurveApplyOptions = {
  /**
   * The pieces, in pick order — the order the curve is walked in: sketches
   * and curves by statement, edges by viewport address. Each is written as
   * an argument of its own; the same pick twice is written once, where it
   * is first given.
   */
  parts: OperandInputRef[];
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a composite
 * curve — `curve(<part>, <part>, …)`, named `Composite Curve n`: a sketch or
 * a curve whole by its statement's variable (a statement no variable names
 * gains a `const`), an edge of a body by a selector of its own. Same
 * endpoint and response shape as {@link applyFeature}; no piece or a face
 * among them is refused (400), an edge the synthesis cannot name (422) in
 * its words.
 */
export async function applyCompositeCurve(options: CompositeCurveApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'curve',
    parts: options.parts,
    preview: options.preview,
  }, options.signal);
}

export type ThickenApplyOptions = {
  /** The operation: fused with what it touches, cut out of the model, or kept as a body of its own. */
  op: FeatureOpKind;
  /**
   * The thickness: a number or an expression, its sign the side (positive
   * along the faces' normals). A literal zero is refused (400) in the
   * engine's words, "thicken: the thickness is zero.".
   */
  thickness: ValueExpr;
  /** `.symmetric()`: half the thickness to each side. */
  symmetric: boolean;
  /** The surfaces row's picks, in pick order: surfaces whole by statement, faces of a surface or a solid by viewport address. */
  surfaces: OperandInputRef[];
  /** The `.scope(…)` solids by statement, 0–16 of them, each once; none for `'new'` (refused, 400). */
  scope?: SketchSourceRef[];
  /** Declarations the thickness's expression field committed (`myVar = 50`). */
  newVariables?: NewVariable[];
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a thicken —
 * `thicken(thickness, surfaces)`, one pick bare and several as a list, then
 * `.symmetric()`, `.remove()` / `.new()` and `.scope(…)`, each only when set,
 * named `Thicken n`: a surface whole by its statement's variable (an unnamed
 * one gains a `const`), faces by a selector. Same endpoint and response
 * shape as {@link applyFeature}; a face the synthesis cannot name is refused
 * (422) in its words.
 */
export async function applyThicken(options: ThickenApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'thicken',
    op: options.op,
    thickness: options.thickness,
    symmetric: options.symmetric,
    surfaces: options.surfaces,
    scope: options.scope,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

export type OffsetSurfaceApplyOptions = {
  /**
   * The distance: a number or an expression, its sign the side (positive
   * along the faces' normals); zero copies the faces.
   */
  distance: ValueExpr;
  /** The faces row's picks, in pick order: surfaces whole by statement, faces of a surface or a solid by viewport address. */
  faces: OperandInputRef[];
  /** Declarations the distance's expression field committed (`myVar = 50`). */
  newVariables?: NewVariable[];
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) an offset
 * surface — `offset(distance, ...faces)` outside a sketch, named `Offset
 * Surface n`: each pick an argument of its own, a surface whole by its
 * statement's variable (an unnamed one gains a `const`), the faces picked
 * on one body together by a selector. Same endpoint and response shape as
 * {@link applyFeature}; a face the synthesis cannot name is refused (422)
 * in its words.
 */
export async function applyOffsetSurface(options: OffsetSurfaceApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'offset-surface',
    distance: options.distance,
    faces: options.faces,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

export type DeleteFaceApplyOptions = {
  /** The faces row's picks, in pick order: faces of a solid or a surface by viewport address (a statement naming faces by call site). At least one. */
  faces: OperandInputRef[];
  /** What happens to the gap; heal when omitted, which writes no `.mode()`. */
  mode?: DeleteFaceMode;
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a delete face —
 * `deleteFace(...faces)`, named `Delete Face n`, then `.mode('cap')` or
 * `.mode('open')`, nothing at heal. The faces picked on one body are
 * written together by a selector, each selector an argument of its own.
 * Same endpoint and response shape as {@link applyFeature}; a pick that is
 * not a face is refused (400 for an edge, 422 "deleteFace takes faces —
 * pick faces only" from the synthesis), and a face the synthesis cannot
 * name (422) in its words.
 */
export async function applyDeleteFace(options: DeleteFaceApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'delete-face',
    faces: options.faces,
    mode: options.mode,
    preview: options.preview,
  }, options.signal);
}

export type FillApplyOptions = {
  /** The boundary row's picks: sketches and curves whole by statement, edges of a surface or a solid by viewport address. At least one. */
  boundary: OperandInputRef[];
  /** How the fill meets the faces beside its boundary; position when omitted. */
  continuity?: FillContinuity;
  /** The faces to be continuous with: surfaces and solids whole by statement, faces by viewport address. Not written at position continuity. */
  adjacent?: OperandInputRef[];
  /** The guides, in pick order: sketches and curves whole by statement, edges and vertices by viewport address. */
  guides?: GuideInputRef[];
  /** Joined to the surfaces whose rim it runs along when omitted (`'add'`, no chain); `'new'` writes `.new()`. Anything else is refused (400). */
  op?: FillOpKind;
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a fill —
 * `fill(...boundary)`, named `Fill n`, then `.continuity('g1' | 'g2')`,
 * `.adjacent(...faces)`, `.guides(...guides)` and `.new()`, each only when
 * set, the adjacent faces never at position continuity. A sketch or a
 * curve picked whole is written by its statement's variable (an unnamed one
 * gains a `const`), the edges or the faces picked on one body together by a
 * selector, each guide on its own. Same endpoint and response shape as
 * {@link applyFeature}; a pick the synthesis cannot name is refused (422)
 * in its words.
 */
export async function applyFill(options: FillApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'fill',
    boundary: options.boundary,
    continuity: options.continuity,
    adjacent: options.adjacent,
    guides: options.guides,
    op: options.op,
    preview: options.preview,
  }, options.signal);
}

/** The sweep options the dialog edits, shared by create and edit applies. */
export type SweepOptionValues = {
  op: 'add' | 'remove' | 'new';
  /** `.thin()` offsets, or null for a plain sweep. */
  thin: [ValueExpr] | [ValueExpr, ValueExpr] | null;
  /** `.extend('start', …)` lead-in before the path, or null for none. */
  extendStart: ValueExpr | null;
  /** `.extend('end', …)` run-out past the path, or null for none. */
  extendEnd: ValueExpr | null;
  /** Declarations the dialog's expression fields committed (`myVar = 50`). */
  newVariables?: NewVariable[];
} & SurfaceRequestFlag;

/** A sweep's path as an apply request names it: a wire statement (a sketch, a curve object), or picked edges to synthesize a selector from. */
export type SweepPathRef =
  | ({ kind: 'sketch' } & SketchSourceRef)
  | { kind: 'edges'; entities: ApplyFeatureEntity[]; chains?: ApplyFeatureChain[] };

export type SweepApplyOptions = SweepOptionValues & {
  /**
   * The sketch to sweep — or, for a surface alone, its curves: curve
   * objects, single entities of a sketch or edges of a body, written after
   * the path.
   */
  profile: ExtrudeSketchProfileRef | CurvesProfileRef;
  path: SweepPathRef;
  /** The solid statements the `.scope(…)` chain names; empty writes no chain. */
  scope?: SketchSourceRef[];
  /** The picked profile regions — declared in the sketch and named in `.region(…)`; empty writes no chain. */
  regions?: RegionPick[];
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a sweep statement
 * consuming a sketch profile along a path. Same endpoint and response shape
 * as {@link applyFeature}.
 */
export async function applySweep(options: SweepApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'sweep',
    op: options.op,
    thin: options.thin,
    extendStart: options.extendStart,
    extendEnd: options.extendEnd,
    surface: options.surface,
    newVariables: options.newVariables,
    profile: options.profile,
    path: options.path,
    scope: options.scope,
    regions: options.regions,
    preview: options.preview,
  }, options.signal);
}

/** The wrap options the dialog edits, shared by create and edit applies. */
export type WrapOptionValues = {
  op: 'add' | 'remove' | 'new';
  /** Pad thickness along the surface normal (always positive). */
  thickness: ValueExpr;
  /** Declarations the dialog's expression fields committed (`myVar = 50`). */
  newVariables?: NewVariable[];
};

export type WrapApplyOptions = WrapOptionValues & {
  /** The sketch to wrap — always bound to a variable (wrap takes it explicitly). */
  sketch: SketchSourceRef;
  /** The target face to wrap onto, synthesized into a face selector. */
  face: ApplyFeatureEntity;
  /** The picked profile regions — declared in the sketch and named in `.region(…)`; empty writes no chain. */
  regions?: RegionPick[];
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a wrap statement
 * developing a sketch onto a curved face. Same endpoint and response shape as
 * {@link applyFeature}.
 */
export async function applyWrap(options: WrapApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'wrap',
    op: options.op,
    thickness: options.thickness,
    newVariables: options.newVariables,
    sketch: options.sketch,
    face: options.face,
    regions: options.regions,
    preview: options.preview,
  }, options.signal);
}

/**
 * One ordered loft profile, one argument of the statement: a sketch (for a
 * surface, any statement holding curves: a curve object too), or a face
 * picked in the 3D view — a solid's — or a surface's single entity of a
 * sketch, written through the sketch, or edges of bodies picked as one
 * profile, written as one selector.
 */
export type LoftProfileRef =
  | ({ kind: 'sketch' } & SketchSourceRef)
  | { kind: 'face'; entity: ApplyFeatureEntity }
  | SketchEntityRef
  | { kind: 'edges'; entities: ApplyFeatureEntity[] };

/**
 * A `.startCondition()`/`.endCondition()` takeoff constraint; null = none.
 * The type is one of the kernel's two, or a reference or an expression
 * written bare in its place — one that comes to `'none'` previews as no
 * condition, the way the literal reads in the dialog.
 */
export type LoftConditionRef = { type: 'normal' | 'tangent' | FeatureRefValue | FeatureExprValue; magnitude: ValueExpr };

/** A picked vertex or one point retained from a parsed connection. */
export type LoftConnectionPointRef =
  | { kind: 'vertex'; entity: { shapeId: string; sub: { type: 'vertex'; index: number } } }
  | { kind: 'verbatim'; sourceIndex: number; pointIndex: number };
export type LoftConnectionRef =
  | { kind: 'verbatim'; sourceIndex: number }
  | { kind: 'points'; points: LoftConnectionPointRef[] };

export type LoftApplyOptions = SurfaceRequestFlag & {
  op: 'add' | 'remove' | 'new';
  /** `.thin()` offsets, or null for a plain loft. */
  thin: [ValueExpr] | [ValueExpr, ValueExpr] | null;
  /** Declarations the dialog's expression fields committed (`myVar = 50`). */
  newVariables?: NewVariable[];
  /** Ordered profiles — the loft's argument order. */
  profiles: LoftProfileRef[];
  /** Up to two guide-curve sketches (`.guides(…)`); excludes thin mode. */
  guides: SketchSourceRef[];
  startCondition: LoftConditionRef | null;
  endCondition: LoftConditionRef | null;
  /** The solid statements the `.scope(…)` chain names; empty writes no chain. */
  scope?: SketchSourceRef[];
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
  /** Omitted keeps existing connections on edits; [] removes them. */
  connections?: LoftConnectionRef[];
};

/**
 * Ask the server to write (or, with `preview`, just render) a loft statement
 * over the ordered profiles. Same endpoint and response shape as
 * {@link applyFeature}.
 */
export async function applyLoft(options: LoftApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'loft',
    op: options.op,
    surface: options.surface,
    thin: options.thin,
    newVariables: options.newVariables,
    profiles: options.profiles,
    guides: options.guides,
    connections: options.connections,
    startCondition: options.startCondition,
    endCondition: options.endCondition,
    scope: options.scope,
    preview: options.preview,
  }, options.signal);
}

/**
 * One base of a plane request: a standard origin plane, a face/edge picked in
 * the 3D view, or an existing plane feature addressed by its source location.
 */
export type PlaneBaseRef =
  | { kind: 'standard'; plane: 'xy' | 'xz' | 'yz' }
  | { kind: 'pick'; entity: ApplyFeatureEntity }
  | ({ kind: 'plane' } & SketchSourceRef)
  /**
   * A single-curve sketch or a helix as the edge-plane base — the statement
   * draws one edge, so the plane builds from the source itself.
   */
  | ({ kind: 'wire' } & SketchSourceRef);

export type PlaneApplyOptions = {
  /** `offset`/`edge` take one base; `mid` takes two. */
  type: 'offset' | 'mid' | 'edge';
  /** Normal offset distance; null renders none. Offset type only. */
  offset: ValueExpr | null;
  /** Rotation in degrees around the X/Y/Z axes ({@link axes}); null renders none. */
  rotateX: ValueExpr | null;
  rotateY: ValueExpr | null;
  rotateZ: ValueExpr | null;
  /** The axes the rotations turn around; `local` renders nothing; an expression writes `axes: <expr>`. */
  rotationAxes: PlaneRotationAxes | FeatureRefValue | FeatureExprValue;
  /** Normalized 0–1 position along the edge (edge type only). */
  position: ValueExpr | null;
  bases: PlaneBaseRef[];
  /** Declarations the dialog's expression fields committed (`myVar = 50`). */
  newVariables?: NewVariable[];
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a plane statement
 * over the base(s). Same endpoint and response shape as {@link applyFeature}.
 */
export async function applyPlane(options: PlaneApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'plane',
    type: options.type,
    offset: options.offset,
    rotateX: options.rotateX,
    rotateY: options.rotateY,
    rotateZ: options.rotateZ,
    rotationAxes: options.rotationAxes,
    position: options.position,
    bases: options.bases,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

/**
 * The mirror plane of a repeat request: a standard origin plane, an existing
 * plane feature addressed by its source location, or a picked face —
 * synthesized into `plane(<face selector>)` server-side.
 */
export type RepeatPlaneRef =
  | { kind: 'standard'; plane: 'xy' | 'xz' | 'yz' }
  | ({ kind: 'plane' } & SketchSourceRef)
  | { kind: 'face'; entity: ApplyFeatureEntity };

/** One linear direction: its axis plus that direction's count and value. */
export type RepeatDirectionRef = {
  /** The direction's axis — the revolve axis shapes. */
  axis: RevolveAxisRef;
  /** Instance count along this direction, the original included. */
  count: ValueExpr;
  /** Spacing along this direction, read through the shared `spacingMode`. */
  value: ValueExpr;
};

export type RepeatApplyOptions = {
  kind: 'linear' | 'circular' | 'mirror' | 'rotate';
  /** The feature statements being repeated (timeline picks), in order. */
  targets: SketchSourceRef[];
  /** Linear directions in axis order — each its own axis, count and value. */
  directions?: RepeatDirectionRef[];
  /** Linear spacing semantics shared by every direction. */
  spacingMode?: 'offset' | 'length';
  /** The repeat axis (circular/rotate) — the revolve axis shapes. */
  axis?: RevolveAxisRef;
  /** The mirror plane (mirror only). */
  plane?: RepeatPlaneRef;
  /** Instance count, original included (circular). */
  count?: ValueExpr;
  /** Circular sweep: total `angle` or per-instance `offset`, in degrees. */
  sweep?: { mode: 'angle' | 'offset'; value: ValueExpr };
  /** Linear only: center the pattern on the original instance — the flag, or an expression written bare. */
  centered?: boolean | FeatureExprValue;
  /** Rotate only: rotation angle in degrees. */
  angle?: ValueExpr;
  /** Declarations the dialog's expression fields committed (`myVar = 50`). */
  newVariables?: NewVariable[];
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a repeat
 * statement replaying the target features. Same endpoint and response shape
 * as {@link applyFeature}.
 */
export async function applyRepeat(options: RepeatApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'repeat',
    kind: options.kind,
    targets: options.targets,
    directions: options.directions,
    spacingMode: options.spacingMode,
    axis: options.axis,
    plane: options.plane,
    count: options.count,
    sweep: options.sweep,
    centered: options.centered,
    angle: options.angle,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

/** A copy's axis: the axis shapes every axis slot takes, a connector among them ({@link RevolveAxisRef}). */
export type CopyAxisRef = RevolveAxisRef;

/**
 * A copy target by call site: a solid-bearing statement (the default), or a
 * `connector()` statement the copy copies as frames.
 */
export type CopyTargetRef = SketchSourceRef & { kind?: 'feature' | 'connector' };

/** One linear copy direction: its axis plus that direction's count and value. */
export type CopyDirectionRef = {
  /** The direction's axis — the revolve axis shapes, or a connector. */
  axis: CopyAxisRef;
  /** Instance count along this direction, the original included. */
  count: ValueExpr;
  /** Spacing along this direction, read through the shared `spacingMode`. */
  value: ValueExpr;
};

export type CopyApplyOptions = {
  /** `pattern` follows a repeat — `copy(holes, bolt)`, connectors only. */
  kind: 'linear' | 'circular' | 'pattern';
  /** The statements being copied (whole-solid and connector picks), in order. */
  targets: CopyTargetRef[];
  /** Pattern only: the `repeat()` statement the copies follow, by call site. */
  pattern?: SketchSourceRef;
  /** Linear directions in axis order — each its own axis, count and value. */
  directions?: CopyDirectionRef[];
  /** Linear spacing semantics shared by every direction. */
  spacingMode?: 'offset' | 'length';
  /** The copy axis (circular) — the revolve axis shapes, or a connector. */
  axis?: CopyAxisRef;
  /** Instance count, original included (circular). */
  count?: ValueExpr;
  /** Circular sweep: total `angle` or per-instance `offset`, in degrees. */
  sweep?: { mode: 'angle' | 'offset'; value: ValueExpr };
  /** Linear only: center the copies on the original instance — the flag, or an expression written bare. */
  centered?: boolean | FeatureExprValue;
  /**
   * Instances to leave out, one index per direction (circular carries a
   * single index each). Omitted writes no `skip` option at all.
   */
  skip?: number[][];
  /** Declarations the dialog's expression fields committed (`myVar = 50`). */
  newVariables?: NewVariable[];
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a copy statement
 * cloning the target solids. Same endpoint and response shape as
 * {@link applyFeature}.
 */
export async function applyCopy(options: CopyApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'copy',
    kind: options.kind,
    targets: options.targets,
    pattern: options.pattern,
    directions: options.directions,
    spacingMode: options.spacingMode,
    axis: options.axis,
    count: options.count,
    sweep: options.sweep,
    centered: options.centered,
    skip: options.skip,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

export type MirrorApplyOptions = {
  /** The solid-bearing statements being mirrored (whole-solid picks), in order. */
  targets: SketchSourceRef[];
  /** The mirror plane — the repeat mirror's plane shapes. */
  plane: RepeatPlaneRef;
  /** How the reflected bodies land: fused (the default), cut, or standalone. */
  op: 'add' | 'remove' | 'new';
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a mirror
 * statement reflecting the target solids across a plane. Same endpoint and
 * response shape as {@link applyFeature}.
 */
export async function applyMirror(options: MirrorApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'mirror',
    targets: options.targets,
    plane: options.plane,
    op: options.op,
    preview: options.preview,
  }, options.signal);
}

/**
 * The cut of a split request when it is a plane or a sketched edge: the
 * mirror's plane shapes, or a sketched edge — the edge statement's call
 * site inside its sketch plus the sketch statement's own, so the server can
 * export the edge through the sketch callback's return value
 * (`s.geometries.l`). A line seeds a plane; a curve seeds the sheet it
 * sweeps out of the sketch.
 */
export type SplitPlaneRef =
  | RepeatPlaneRef
  | { kind: 'sketchEdge'; sketch: SketchSourceRef; line: SketchSourceRef };

/**
 * The cut of a split request, named once: `plane` for a plane or a
 * sketched edge ({@link SplitPlaneRef}); `cut` for a surface or a curve —
 * the cut row's picks, the same list the preview takes: one surface, curve
 * or sketch by statement (written as its variable), or faces alone or edges
 * alone of one body by viewport address (written as their one selector).
 * Several objects, faces of two bodies, faces with edges or a sketch entity
 * are refused; faces all flat on one plane build as that plane.
 */
export type SplitCutRef =
  | { plane: SplitPlaneRef; cut?: undefined }
  | { cut: OperandInputRef[]; plane?: undefined };

export type SplitKeepSide = 'both' | 'front' | 'back';

/** What a split does, as its dialog's tab says (the edit sources' `mode`): cut solids, or divide faces. */
export type SplitMode = 'solid' | 'face';

/**
 * A split request's targets, in the dialog's tab (`mode`, solid when left
 * out): the Solid tab's solid statements (whole-body picks) in order,
 * empty for every solid in scope; or the Face tab's surface-row picks —
 * a surface by statement (written as its variable), faces of solids and
 * surfaces by viewport address (synthesized together into the selectors
 * the engine names them by: `b.endFaces()`, `sp.front()`,
 * `select(face()…)`) — at least one. A statement of the other tab's kind
 * is refused (422) before anything is written; so is an edge in the Face
 * tab and a face in the Solid tab (400).
 */
export type SplitApplyTargets =
  | { mode?: 'solid'; targets: SketchSourceRef[] }
  | { mode: 'face'; targets: OperandInputRef[] };

/** What a split's cut was built as (the edit sources' `cutKind`): a plane, a sketched edge's sheet, a surface or a curve. */
export type SplitCutKind = 'plane' | 'sheet' | 'surface' | 'curve';

export type SplitApplyOptions = SplitCutRef & SplitApplyTargets & {
  /**
   * The pieces the split keeps — a side, or an expression the statement
   * writes bare in its place — written `.keep(side)`, nothing for `both`.
   * A kept side on a solid's faces is the build's refusal.
   */
  keep: SplitKeepSide | FeatureRefValue | FeatureExprValue;
  /** The file the statement lands in. */
  filePath: string;
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a split
 * statement — `split(cut, …targets).keep(side)` — cutting the target
 * solids, or dividing the target faces and surfaces, at a plane, a
 * sketched edge's sweep, a surface or a curve. Same endpoint and response
 * shape as {@link applyFeature}; a surface or a curve given a solid target
 * is written, and its build refuses it.
 */
export async function applySplit(options: SplitApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'split',
    mode: options.mode,
    targets: options.targets,
    plane: options.plane,
    cut: options.cut,
    keep: options.keep,
    filePath: options.filePath,
    preview: options.preview,
  }, options.signal);
}

export type RotateApplyOptions = {
  /** The solid-bearing statements being rotated (whole-solid picks), in order. */
  targets: SketchSourceRef[];
  /** The axis to rotate around — the revolve axis shapes. */
  axis: RevolveAxisRef;
  /** The rotation angle in degrees. */
  angle: ValueExpr;
  /** Keep the originals in place — writes the `true` third argument. */
  copy: boolean;
  /** Declarations the dialog's angle field committed (`myVar = 50`). */
  newVariables?: NewVariable[];
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a rotate
 * statement turning the target solids around an axis. Same endpoint and
 * response shape as {@link applyFeature}.
 */
export async function applyRotate(options: RotateApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'rotate',
    targets: options.targets,
    axis: options.axis,
    angle: options.angle,
    copy: options.copy,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

/** The distance along X, Y and Z — `translate()`'s leading arguments. */
export type Translation = [ValueExpr, ValueExpr, ValueExpr];

export type TranslateApplyOptions = {
  /** The solid-bearing statements being moved (whole-solid picks), in order. */
  targets: SketchSourceRef[];
  /** The distance along X, Y and Z. */
  translation: Translation;
  /** Keep the originals in place — writes the `true` after the distances. */
  copy: boolean;
  /** Declarations the dialog's distance fields committed (`gap = 20`). */
  newVariables?: NewVariable[];
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a translate
 * statement moving the target solids along X, Y and Z. Same endpoint and
 * response shape as {@link applyFeature}.
 */
export async function applyTranslate(options: TranslateApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'translate',
    targets: options.targets,
    translation: options.translation,
    copy: options.copy,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

/** The three boolean operations — each its own callee, one shared dialog. */
export type BooleanKind = 'fuse' | 'subtract' | 'common';

export type BooleanApplyOptions = {
  kind: BooleanKind;
  /**
   * The solid-bearing statements being combined (whole-solid picks), in
   * argument order — [base, tool] for subtract, two or more for fuse/common.
   */
  targets: SketchSourceRef[];
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a boolean
 * statement — `fuse(a, b)`, `subtract(base, tool)` or `common(a, b)` —
 * combining the target solids. Same endpoint and response shape as
 * {@link applyFeature}.
 */
export async function applyBoolean(options: BooleanApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'boolean',
    kind: options.kind,
    targets: options.targets,
    preview: options.preview,
  }, options.signal);
}

/**
 * What a colour paints: whole objects — the solid-bearing statements picked
 * in the viewport, by call site (the dialog's Shape tab) — or picked faces
 * synthesized into selectors like a shell's (the Face tab).
 */
export type ColorPaint =
  | { kind: 'solids'; targets: SketchSourceRef[] }
  | {
    kind: 'faces';
    entities: ApplyFeatureEntity[];
    chains?: ApplyFeatureChain[];
    /** User-edited argument list; replaces the synthesized selectors verbatim. */
    selectorOverride?: string;
  };

export type ColorApplyOptions = {
  /** The CSS colour to write — a hex value, a colour name or an `rgb(…)` string — or the expression computing it. */
  value: string | FeatureExprValue;
  paint: ColorPaint;
  /** Render the statement preview (and, for faces, synthesize the selectors) without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a colour
 * statement — `color('#3498db', e)` for whole objects, `color('#3498db',
 * e.endFaces())` for picked faces. Same endpoint and response shape as
 * {@link applyFeature}; a face preview carries the synthesized `args` and
 * their `alternatives` for the expression row.
 */
export async function applyColor(options: ColorApplyOptions): Promise<ApplyFeatureResponse> {
  const paint = options.paint;
  return postApplyFeature({
    feature: 'color',
    value: options.value,
    ...(paint.kind === 'solids'
      ? { targets: paint.targets }
      : { entities: paint.entities, chains: paint.chains, selectorOverride: paint.selectorOverride }),
    preview: options.preview,
  }, options.signal);
}

// ---------------------------------------------------------------------------
// Feature statement editing (timeline double-click → edit dialog)
// ---------------------------------------------------------------------------

/** The statement a double-clicked timeline row edits, by source location. */
export type FeatureEditTarget = SketchSourceRef;

/**
 * The edited statement as a selection boundary: its timeline row plus its
 * call site. Selection queries carrying one resolve against the scene
 * objects strictly before it — the world that statement's arguments see at
 * build time. The server validates the row still holds that call site and
 * refuses stale ones.
 */
export type SelectionBoundaryRef = {
  index: number;
  type: string;
  line: number;
  column: number;
};

/**
 * One source slot of the edited statement, resolved for dialog seeding: a
 * sketch input by call site, a selection input as pick entities on the
 * pre-statement solids, or `opaque` — real but not representable as picks
 * (inline sketches, clones, loop call sites, to-face targets), so the dialog
 * keeps that slot's verbatim text.
 */
export type SourceSlotRef =
  | { kind: 'sketch'; filePath: string; line: number; column: number }
  | { kind: 'entities'; entities: ApplyFeatureEntity[] }
  /** An axis that is a connector, by its site: its `connector()` statement, and a copy's slot. */
  | { kind: 'connector'; filePath: string; line: number; column: number; slot?: number }
  | { kind: 'opaque' };

/**
 * One end of an edited bridge, resolved for dialog seeding: the start or
 * the end of an edge — of a pre-statement solid or surface, or of a curve
 * or a sketch — as a viewport entity with the end in the edge's own sense;
 * where a curve object starts or ends (`c.start()`, `c.end()`), by the
 * curve's call site; or `opaque` — a point (a sketch point, a corner the
 * statement names as an edge's end the scene no longer shows), so the
 * dialog keeps the end's verbatim text (the parsed `fromText` / `toText`).
 */
export type EndSourceSlotRef =
  | { kind: 'edge-end'; entity: ApplyFeatureEntity; end: 'start' | 'end' }
  | { kind: 'curve-end'; filePath: string; line: number; column: number; end: 'start' | 'end' }
  | { kind: 'opaque' };

export type FeatureSourcesResult =
  /** `profiles`: of a surface, every profile the statement gives, in the order written; `profile` is the first. */
  | { ok: true; feature: 'extrude' | 'cut'; profile: SourceSlotRef; profiles?: SourceSlotRef[]; toFace?: SourceSlotRef }
  /**
   * A rib: its spine sketch, plus the solid statements its `.scope(…)` names
   * — empty when the rib fuses with the whole scene.
   */
  | { ok: true; feature: 'rib'; spine: SourceSlotRef; scope: SourceSlotRef[] }
  /** A tab: its profile sketch, plus the solid statements its `.scope(…)` names. */
  | { ok: true; feature: 'tab'; profile: SourceSlotRef; scope: SourceSlotRef[] }
  /**
   * A flange: the edges it grows from — or the narrow faces picked for
   * them —, every edge of its argument, as viewport entities on the
   * pre-statement solid, and the target of its
   * `.upTo(…)` when the scene holds it: a `plane()` by its call site, a face
   * as an entity, else `opaque`.
   */
  | { ok: true; feature: 'flange'; edge: SourceSlotRef; target?: SourceSlotRef }
  /** A contour flange: its profile sketch, and along edges the edges it runs along as viewport entities on the pre-statement solid. */
  | { ok: true; feature: 'contour-flange'; profile: SourceSlotRef; edges?: SourceSlotRef }
  /** A lofted flange: its two profile sketches, in the statement's order. */
  | { ok: true; feature: 'lofted-flange'; profile: SourceSlotRef; second: SourceSlotRef }
  /** A hem: the edges it folds, as a flange's, as viewport entities on the pre-statement solid. */
  | { ok: true; feature: 'hem'; edges: SourceSlotRef }
  /** A cut-out: its profile sketch, and the solid statements its `.scope(…)` names. */
  | { ok: true; feature: 'cutout'; profile: SourceSlotRef; scope: SourceSlotRef[] }
  /**
   * An unbend: the bends it laid flat — one face per bend as viewport
   * entities on the pre-statement solid —, `all` when it wrote none (every
   * bend), and the face its `.fixed(…)` names, or null.
   */
  | { ok: true; feature: 'unbend'; bends: SourceSlotRef; all: boolean; fixed: SourceSlotRef | null }
  /** A rebend: the unbend it folds back, by call site; null when there was none. */
  | { ok: true; feature: 'rebend'; unbend: SourceSlotRef | null }
  /**
   * A bend: one slot per line operand, in argument order — a sketch line by
   * its own statement, a curve by its statement, edges as viewport entities
   * on the pre-statement solid.
   */
  | { ok: true; feature: 'bend'; lines: SourceSlotRef[] }
  /** A jog: its line, one slot in a list as a bend's lines are — a sketch line by its own statement, a curve by its statement, an edge as viewport entities on the pre-statement solid. */
  | { ok: true; feature: 'jog'; line: SourceSlotRef[] }
  /**
   * A hole: its placements in argument order — a connector by its statement,
   * anything else opaque — plus the solid statements its `.scope(…)` names.
   */
  | { ok: true; feature: 'hole'; placements: SourceSlotRef[]; scope: SourceSlotRef[] }
  | { ok: true; feature: 'sweep'; profile: SourceSlotRef; profiles?: SourceSlotRef[]; path: SourceSlotRef }
  | { ok: true; feature: 'wrap'; sketch: SourceSlotRef; face: SourceSlotRef }
  | { ok: true; feature: 'loft'; profiles: SourceSlotRef[]; guides: SourceSlotRef[]; connections: [number, number, number][][] }
  | { ok: true; feature: 'revolve'; profile: SourceSlotRef; profiles?: SourceSlotRef[]; axis: SourceSlotRef }
  | { ok: true; feature: 'helix'; source: SourceSlotRef }
  /**
   * An intersection curve: one slot per operand of each argument, in its
   * order — a face selection as entities on the pre-statement solids and
   * surfaces, a solid, a surface or a `plane()` by its statement's call site.
   */
  | { ok: true; feature: 'intersection-curve'; first: SourceSlotRef[]; second: SourceSlotRef[] }
  /**
   * A projected curve: one slot per operand of each argument, in its order —
   * a sketch or a curve by its statement's call site, an edge selection as
   * entities on the pre-statement solids and surfaces; the target as an
   * intersection curve's row — and the direction `.direction()` holds, null
   * when it is left out: an `axis()` or a `plane()` by call site, a
   * connector, a picked edge or face as entities, and a world axis or origin
   * plane literal `opaque` (read it off the parsed `directionText`).
   */
  | { ok: true; feature: 'projected-curve'; source: SourceSlotRef[]; target: SourceSlotRef[]; direction: SourceSlotRef | null }
  /**
   * An offset curve: one slot per operand of its edges argument and of its
   * `{ on }`, in its order — the edges as a projected curve's source, the
   * faces as its target. The distance is read off the parsed statement.
   */
  | { ok: true; feature: 'offset-curve'; edges: SourceSlotRef[]; on: SourceSlotRef[] }
  /**
   * A bridge: each end ({@link EndSourceSlotRef}). The continuities and the
   * magnitudes are read off the parsed statement.
   */
  | { ok: true; feature: 'bridge'; from: EndSourceSlotRef; to: EndSourceSlotRef }
  /**
   * A composite curve: one slot per piece, in the order written — the order
   * the curve is walked in, and the order of the parsed `partsTexts`. A
   * sketch or a curve by the statement that built it, an edge selection as
   * entities on the pre-statement solids and surfaces.
   */
  | { ok: true; feature: 'curve'; parts: SourceSlotRef[] }
  /**
   * A thicken: one slot per operand of its surfaces argument, in the order
   * written — a surface by the statement that built it, a face selection as
   * entities on the pre-statement solids and surfaces — and one per
   * `.scope(…)` argument. The thickness, the operation and `.symmetric()`
   * are read off the parsed statement.
   */
  | { ok: true; feature: 'thicken'; surfaces: SourceSlotRef[]; scope: SourceSlotRef[] }
  /**
   * An offset surface: one slot per face operand, in the order written — a
   * surface by the statement that built it, a face selection as entities on
   * the pre-statement solids and surfaces — the order of the parsed
   * `facesTexts`. A statement of no faces (the `select(…)` before it) has
   * one slot, the selection, and empty parsed lists. The distance is read
   * off the parsed statement.
   */
  | { ok: true; feature: 'offset-surface'; faces: SourceSlotRef[] }
  /**
   * A fill: one slot per piece of its boundary, per `.adjacent(…)` operand
   * and per `.guides(…)` operand, each in the order written — the order of
   * the parsed `boundaryTexts`, `adjacentTexts` and `guidesTexts`: a sketch,
   * a curve or a surface by the statement that built it, an edge or a face
   * selection as entities on the pre-statement bodies, a guide point
   * `opaque` (kept as written). The continuity is read off the parsed
   * statement.
   */
  | { ok: true; feature: 'fill'; boundary: SourceSlotRef[]; adjacent: SourceSlotRef[]; guides: SourceSlotRef[] }
  /**
   * A delete face: one slot per face operand, in the order written — a face
   * selection as entities on the pre-statement solids and surfaces, a
   * statement by the call that built it — the order of the parsed
   * `facesTexts`. A statement of no faces (the `select(…)` before it) has
   * one slot, the selection, and empty parsed lists: the row shows
   * "Last selection". The mode is read off the parsed statement.
   */
  | { ok: true; feature: 'delete-face'; faces: SourceSlotRef[] }
  | { ok: true; feature: 'shell' | 'fillet' | 'chamfer'; selection: SourceSlotRef }
  /**
   * A colour: the faces it paints, as entities on the pre-statement solids
   * (`opaque` when it paints whole objects or nothing pickable), plus the
   * objects it paints whole, by call site.
   */
  | { ok: true; feature: 'color'; selection: SourceSlotRef; targets: SourceSlotRef[] }
  | {
    ok: true;
    feature: 'projection' | 'intersect';
    selection: SourceSlotRef;
    /**
     * Whole sketch statements the projection references (`project(s1)`), by
     * call site, in argument order; `selection` covers the other sources.
     * Absent on a project kernel predating sketch sources.
     */
    sketches?: SourceSlotRef[];
  }
  /**
   * A repeat: the features it replays, by call site, plus what it replays them
   * along — an axis per linear direction (one for circular and rotate), or the
   * mirror plane. A world-axis or origin-plane literal is `opaque`: it names no
   * statement, and the dialog reads it straight off the argument text.
   */
  | { ok: true; feature: 'repeat'; targets: SourceSlotRef[]; axes: SourceSlotRef[]; plane?: SourceSlotRef }
  /**
   * A copy: the solids it clones, by call site, plus the axis each direction
   * walks (one for circular). A world-axis literal is `opaque` as it is for a
   * repeat, and an implicit copy — one naming no targets at all — reports an
   * empty target list. A copy along a repeat walks no axis: it reports the
   * repeat it follows as its `pattern`.
   */
  | { ok: true; feature: 'copy'; targets: SourceSlotRef[]; axes: SourceSlotRef[]; pattern?: SourceSlotRef }
  /**
   * A standalone mirror: the solids it reflects, by call site, plus the plane
   * it reflects them across. An origin-plane literal is `opaque` as it is for
   * a repeat, and an implicit mirror — one naming no targets at all — reports
   * an empty target list.
   */
  | { ok: true; feature: 'mirror'; targets: SourceSlotRef[]; plane: SourceSlotRef }
  /**
   * A split: what it does (`mode`, the dialog's tab) — `solid`, its targets
   * the solids it cuts by call site (empty for an implicit split of every
   * solid in scope); `face`, its targets the faces it divides as a surface
   * row's picks resolve (a surface by the statement that built it, a face
   * selection as viewport entities on the pre-statement solids and
   * surfaces) — plus the cut, in `plane` whatever it is: a plane the way a
   * mirror's resolves, the sketched edge seeding it by the edge's call
   * site, a surface or a curve by the statement that built it, a face or an
   * edge selection as viewport entities; what the cut was built as
   * (`cutKind`): a `plane` or a sketched edge's `sheet` is the dialog's
   * plane slot, sent back as `plane`; a `surface` or a `curve` its operand
   * picks, sent back as `cut`; and the side kept (`keep`), whichever form
   * wrote it (`.keep()` or the deprecated `{ keep }` object).
   */
  | { ok: true; feature: 'split'; mode: SplitMode; targets: SourceSlotRef[]; plane: SourceSlotRef; cutKind: SplitCutKind; keep: SplitKeepSide }
  /**
   * A standalone rotate: the solids it turns, by call site, plus the axis it
   * turns them around. A world-axis literal is `opaque` as it is for a
   * repeat, and an implicit rotate — one naming no targets at all — reports
   * an empty target list.
   */
  | { ok: true; feature: 'rotate'; targets: SourceSlotRef[]; axis: SourceSlotRef }
  /**
   * A standalone translate: the solids it moves, by call site — its distances
   * are the dialog's own, read off the statement — and an implicit translate,
   * one naming no targets at all, reports an empty target list.
   */
  | { ok: true; feature: 'translate'; targets: SourceSlotRef[] }
  /**
   * A construction plane, by its bases in argument order — one for the offset
   * and edge forms, two for a mid plane. An origin-plane literal is `opaque`:
   * it names no statement and holds no pick, and the dialog reads it straight
   * off the argument text.
   */
  | { ok: true; feature: 'plane'; bases: SourceSlotRef[] }
  /**
   * A custom feature, by its catalog id: each picked value's source, keyed by
   * its name — one slot for a single value, one per element (in order) for a
   * list. Typed-in values and picks the statement leaves out have none.
   */
  | { ok: true; feature: 'custom'; id: string; slots: Record<string, SourceSlotRef | SourceSlotRef[]> }
  | { ok: false; reason: string };

/** Current sources of the statement at `before`, for edit-dialog seeding. */
export async function fetchFeatureSources(before: SelectionBoundaryRef): Promise<FeatureSourcesResult> {
  try {
    const res = await engineFetch('api/feature/sources', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ before }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || body?.ok !== true) {
      return { ok: false, reason: body?.error ?? `Request failed (${res.status})` };
    }
    return body;
  } catch {
    return { ok: false, reason: 'Could not reach the FluidCAD server' };
  }
}

export type FeatureOpKind = 'add' | 'remove' | 'new';

/**
 * One base argument of a parsed plane statement. `kind` is what the base
 * READS AS: 'plane' for a plane-like (an origin-plane literal, a plane
 * variable, a nested `plane(…)`), 'edge' for an edge source (an edge
 * selector or a helix variable), 'face' for anything else — it decides which
 * dialog types can keep the base.
 */
export type ParsedPlaneBase = {
  /** Argument text, verbatim. */
  text: string;
  kind: 'plane' | 'face' | 'edge';
  /** The origin plane when the text is a standard plane literal. */
  standard: 'xy' | 'xz' | 'yz' | null;
  /**
   * Source location of the statement a plain-identifier base references, or
   * null when the expression doesn't resolve to one — seeds the base as its
   * plane/helix row.
   */
  ref: { line: number; column: number } | null;
};

/**
 * A statement's parsed `.scope(…)` chain (mirror of the server's
 * `ParsedScopeChain`), shared by every feature that writes one — rib,
 * extrude, sweep, loft and revolve.
 */
export type ParsedScopeChain = {
  /** `.scope(…)` argument texts, verbatim; empty when the chain is absent. */
  scopeTexts: string[];
  /**
   * Source location of the statement each scope argument references, or
   * null when it names none. Same length as `scopeTexts`; seeds the scope
   * chips as their solid rows.
   */
  scopeRefs: ({ line: number; column: number } | null)[];
};

/**
 * An existing statement's dialog-editable reading (mirror of the server's
 * `ParsedFeatureStatement`). Expressions the dialogs don't edit (profiles,
 * paths, selector args) arrive as verbatim source text.
 */
/** The `.region(…)` chain of a parsed swept statement — the declared region names. */
export type ParsedRegionChain = {
  /** Empty when the chain is absent or bare. */
  regions: string[];
};

export type ParsedFeatureStatement =
  | (ParsedScopeChain & ParsedRegionChain & {
      feature: 'extrude';
      op: FeatureOpKind;
      distance: ValueExpr | null;
      distance2: ValueExpr | null;
      symmetric: boolean;
      draft: ValueExpr | null;
      /** `.endOffset(value)` pull-back, or null when the chain is absent. */
      endOffset: ValueExpr | null;
      /** `.drill(flag)`: the flag, or the expression computing it; true when the chain is absent or bare. */
      drill: boolean | FeatureExprValue;
      thin: [ValueExpr] | [ValueExpr, ValueExpr] | null;
      /**
       * `.surface()`: the statement makes a surface. Present, and true, only
       * on a surface — a solid's reading carries no such field.
       */
      surface?: true;
      /**
       * The profile argument as written — a sketch's or a curve's variable,
       * a selection of faces (a solid) or of edges (a surface) — or null for
       * the last sketch, taken implicitly. Of a surface given several
       * profiles, all of them as the statement writes them.
       */
      profileText: string | null;
      /** Of a surface given several profiles, the arguments one by one, in the order written; absent for one profile or none. */
      profileTexts?: string[];
      /** Up-to-face target argument text, or null for a distance extrude. */
      toFaceText: string | null;
      /**
       * The target's kind — a picked face's selector, or the first/last-face
       * literal; null for a distance extrude.
       */
      toFaceKind: 'selector' | ExtrudeFaceTarget | null;
    })
  | (ParsedScopeChain & {
      feature: 'rib';
      op: FeatureOpKind;
      /** Wall thickness; the sign picks the side of the sketch plane. */
      thickness: ValueExpr;
      parallel: boolean;
      extend: boolean;
      draft: ValueExpr | null;
      /** Trailing spine argument text (`s`), or null for implicit consumption. */
      spineText: string | null;
    })
  | (ParsedScopeChain & {
      feature: 'hole';
      size: HoleSizeSpec;
      fastener: HoleFastenerSpec | null;
      style: HoleStyleSpec | null;
      depth: ValueExpr | null;
      tipAngle: ValueExpr | null;
      /** Placement argument texts, verbatim, in argument order. */
      placementTexts: string[];
      /**
       * The `connector()` statement each placement argument names — plus
       * `slot` for one of its copies (`bolt.instance(2)`) — or null when it
       * is neither a bare connector variable nor a copy read off one. Same
       * length as `placementTexts`.
       */
      placementRefs: ({ line: number; column: number; slot?: number } | null)[];
      /**
       * The `.fasten(…)` chain: the pitch (null is coarse), the blind depth
       * (null is through all) and its tip angle (null is a flat bottom); null
       * without the chain. Absent on older servers.
       */
      fasten?: HoleFastenRef | null;
    })
  | (ParsedScopeChain & ParsedRegionChain & {
      feature: 'sweep';
      op: FeatureOpKind;
      thin: [ValueExpr] | [ValueExpr, ValueExpr] | null;
      /** `.extend('start', …)` lead-in, or null when the chain is absent. */
      extendStart: ValueExpr | null;
      /** `.extend('end', …)` run-out, or null when the chain is absent. */
      extendEnd: ValueExpr | null;
      /**
       * `.surface()`: the statement makes a surface. Present, and true, only
       * on a surface — a solid's reading carries no such field.
       */
      surface?: true;
      pathText: string;
      /**
       * The profile argument as written — a sketch's or a curve's variable,
       * a sketch's entity (`s.geometries.l1`) or a selection of edges (a
       * surface) — or null for the last sketch, taken implicitly. Of a
       * surface given several profiles, all of them as the statement writes
       * them.
       */
      profileText: string | null;
      /** Of a surface given several profiles, the arguments one by one, in the order written; absent for one profile or none. */
      profileTexts?: string[];
    })
  | (ParsedRegionChain & {
      feature: 'wrap';
      op: FeatureOpKind;
      /** Pad thickness along the surface normal (always positive). */
      thickness: ValueExpr;
      /** Sketch argument text, verbatim (`s`). */
      sketchText: string;
      /** Target face argument text, verbatim (`e.sideFaces(0)`). */
      faceText: string;
    })
  | (ParsedScopeChain & ParsedRegionChain & {
      feature: 'revolve';
      op: FeatureOpKind;
      /** Sweep angle in degrees; null = omitted (the 360° API default). */
      angle: ValueExpr | null;
      /** `.symmetric()` chained on the statement. */
      symmetric: boolean;
      thin: [ValueExpr] | [ValueExpr, ValueExpr] | null;
      /**
       * `.surface()`: the statement makes a surface. Present, and true, only
       * on a surface — a solid's reading carries no such field.
       */
      surface?: true;
      /** Axis argument text, verbatim (`'z'`, `a`, `axis(e.edges(3))`). */
      axisText: string;
      /**
       * The profile argument as written — a sketch's or a curve's variable,
       * or a selection of edges (a surface) — or null for the last sketch,
       * taken implicitly. Of a surface given several profiles, all of them
       * as the statement writes them.
       */
      profileText: string | null;
      /** Of a surface given several profiles, the arguments one by one, in the order written; absent for one profile or none. */
      profileTexts?: string[];
    })
  | {
      feature: 'helix';
      /** Source argument text, verbatim (`'z'`, `a`, `axis(e.edges(3))`, `e.sideFaces(0)`). */
      sourceText: string;
      /** The tab the dialog opens on — a face selector reads 'face', all else 'axis'. */
      sourceMode: 'axis' | 'face';
      radius: ValueExpr | null;
      endRadius: ValueExpr | null;
      pitch: ValueExpr | null;
      turns: ValueExpr | null;
      height: ValueExpr | null;
      startOffset: ValueExpr | null;
      endOffset: ValueExpr | null;
    }
  | {
      feature: 'intersection-curve';
      /** The first argument's operands, verbatim: a list's elements, or the bare expression. */
      firstTexts: string[];
      /** The statement each first operand names, by call site, or null (same length). */
      firstRefs: ({ line: number; column: number } | null)[];
      /** The second argument's operands, verbatim. */
      secondTexts: string[];
      /** The statement each second operand names, or null (same length). */
      secondRefs: ({ line: number; column: number } | null)[];
      /** The first argument as written — what a kept row writes back. */
      firstArg: string;
      /** The second argument as written. */
      secondArg: string;
    }
  | {
      feature: 'projected-curve';
      /** The source argument's operands, verbatim: a list's elements, or the bare expression. */
      sourceTexts: string[];
      /** The statement each source operand names, by call site, or null (same length). */
      sourceRefs: ({ line: number; column: number } | null)[];
      /** The target argument's operands, verbatim. */
      targetTexts: string[];
      /** The statement each target operand names, or null (same length). */
      targetRefs: ({ line: number; column: number } | null)[];
      /** The source argument as written — what a kept row writes back. */
      sourceArg: string;
      /** The target argument as written. */
      targetArg: string;
      /** `.mode(…)`: 'direction' when the chain is absent. */
      mode: ProjectionMode;
      /** The `.direction(…)` argument, verbatim, or null when the chain is absent. */
      directionText: string | null;
      /** `.keep(…)`: 'nearest' when the chain is absent. */
      keep: ProjectionKeep;
    }
  | {
      feature: 'offset-curve';
      /** The distance — a number, or the expression computing it; its sign picks the side. */
      distance: ValueExpr;
      /** The distance argument as written. */
      distanceArg: string;
      /** The edges argument's operands, verbatim: a list's elements, or the bare expression. */
      edgesTexts: string[];
      /** The statement each edges operand names, by call site, or null (same length). */
      edgesRefs: ({ line: number; column: number } | null)[];
      /** The `on` option's operands, verbatim; a shorthand `{ on }` reads as its variable. */
      onTexts: string[];
      /** The statement each `on` operand names, or null (same length). */
      onRefs: ({ line: number; column: number } | null)[];
      /** The edges argument as written — what a kept row writes back. */
      edgesArg: string;
      /** The `on` option's value as written (`on` for the shorthand). */
      onArg: string;
    }
  | {
      /** The composite curve, `curve(...parts)`. */
      feature: 'curve';
      /** The pieces, verbatim, one per argument, in the order written: the order the curve is walked in. */
      partsTexts: string[];
      /** The statement each piece names, by call site, or null (same length). */
      partsRefs: ({ line: number; column: number } | null)[];
      /** The argument list as written, from the first piece to the last — what an edit that keeps the pieces writes back. */
      partsArg: string;
    }
  | (ParsedScopeChain & {
      /** The thicken, `thicken(thickness, surfaces)`. */
      feature: 'thicken';
      /** The operation its chains name; an add when neither `.remove()` nor `.new()` (`.add()` reads as it). */
      op: FeatureOpKind;
      /** The thickness — a number, or the expression computing it; its sign picks the side (positive along the faces' normals). */
      thickness: ValueExpr;
      /** The thickness argument as written. */
      thicknessArg: string;
      /** `.symmetric()` chained on the statement: half the thickness to each side. */
      symmetric: boolean;
      /** The surfaces argument's operands, verbatim: a list's elements, or the bare expression. */
      surfacesTexts: string[];
      /** The statement each surfaces operand names, by call site, or null (same length). */
      surfacesRefs: ({ line: number; column: number } | null)[];
      /** The surfaces argument as written — what a kept row writes back. */
      surfacesArg: string;
    })
  | {
      /** The offset surface, `offset(distance, ...faces)` outside a sketch. */
      feature: 'offset-surface';
      /** The distance — a number, or the expression computing it; its sign picks the side (positive along the faces' normals), zero a copy. */
      distance: ValueExpr;
      /** The distance argument as written. */
      distanceArg: string;
      /**
       * The faces, verbatim: each argument after the distance, a list's
       * elements; none for a statement that offsets the `select(…)`
       * written before it.
       */
      facesTexts: string[];
      /** The statement each face operand names, by call site, or null (same length). */
      facesRefs: ({ line: number; column: number } | null)[];
      /** The arguments after the distance as written, empty for none — what a kept row writes back. */
      facesArg: string;
    }
  | {
      /** The delete face, `deleteFace(...faces)`. */
      feature: 'delete-face';
      /** What happens to the gap the faces leave: 'heal' when `.mode()` is absent. */
      mode: DeleteFaceMode;
      /**
       * The faces, verbatim: each argument, a list's elements; none for a
       * statement that deletes the `select(…)` written before it.
       */
      facesTexts: string[];
      /** The statement each face operand names, by call site, or null (same length). */
      facesRefs: ({ line: number; column: number } | null)[];
      /** The arguments as written, empty for none — what a kept row writes back. */
      facesArg: string;
    }
  | {
      /** The fill, `fill(...boundary)`. */
      feature: 'fill';
      /** How the fill meets the faces beside its boundary: 'g0' when `.continuity()` is absent. */
      continuity: FillContinuity;
      /** 'new' when it chains `.new()` (a surface of its own), else 'add' (joined to the surfaces whose rim it runs along). */
      op: FillOpKind;
      /** The boundary's pieces, verbatim: each argument, a list's elements. */
      boundaryTexts: string[];
      /** The statement each boundary piece names, by call site, or null (same length). */
      boundaryRefs: ({ line: number; column: number } | null)[];
      /** The arguments as written, from the first piece to the last — what a kept row writes back. */
      boundaryArg: string;
      /** The `.adjacent(…)` faces, verbatim: each argument, a list's elements; none when the chain is absent. */
      adjacentTexts: string[];
      /** The statement each adjacent operand names, by call site, or null (same length). */
      adjacentRefs: ({ line: number; column: number } | null)[];
      /** The `.adjacent(…)` arguments as written, empty when the chain is absent. */
      adjacentArg: string;
      /** The `.guides(…)` points and curves, verbatim, in the order written; none when the chain is absent. */
      guidesTexts: string[];
      /** The statement each guide names, by call site, or null (same length). */
      guidesRefs: ({ line: number; column: number } | null)[];
      /** The `.guides(…)` arguments as written, empty when the chain is absent. */
      guidesArg: string;
    }
  | ({ feature: 'sheet-metal-rules' } & SheetMetalRulesValues)
  | (ParsedScopeChain & ParsedRegionChain & {
      feature: 'tab';
      op: 'add' | 'new';
      side: TabSide;
      /** The profile argument as written, or null for the last sketch, taken implicitly. */
      profileText: string | null;
      /** The `.rules(…)` argument as written, or null when the tab follows the part's rules. */
      rulesText: string | null;
    })
  | {
      feature: 'flange';
      op: 'add' | 'new';
      /** The edge argument, verbatim: one edge's selector, a selection of several, or a list. */
      edgeText: string;
      /** The length as written; null for a flange that ends on its `.upTo(…)` target. */
      lengthText: string | null;
      /** The `.upTo(…)` argument, verbatim; null for a flange with a length. */
      upToText: string | null;
      /** The `.angle(…)` argument as written; null at the default 90. */
      angleText: string | null;
      flip: boolean;
      position: FlangePosition;
      from: FlangeMeasure;
      radiusText: string | null;
      kFactorText: string | null;
      placement:
        | { kind: 'full' }
        | { kind: 'centred'; widthText: string }
        | { kind: 'start' | 'end'; widthText: string; offsetText: string }
        | { kind: 'both'; startText: string; endText: string };
      /** The statement's own `.relief(…)`: its type and the sizes its object gives; null when it follows the rules. */
      relief: { type: BendRelief; depthText: string | null; widthText: string | null } | null;
      /** False for `.miter(false)`. */
      miter: boolean;
      /** The `.gap(…)` argument as written; null when the flange follows the rules. */
      gapText: string | null;
      /** The `.cornerRelief(…)` type; null when the flange follows the rules. */
      cornerRelief: CornerRelief | null;
      /** The `.rules(…)` argument as written, or null when the flange follows the part's rules. */
      rulesText: string | null;
    }
  | {
      feature: 'contour-flange';
      op: 'add' | 'new';
      /** The profile argument as written. */
      profileText: string;
      /** The edge argument, verbatim; null for one that starts a part. */
      edgeText: string | null;
      /** The distance chains as the one extent they make, each value as written; null along edges. */
      extent:
        | { kind: 'one'; distanceText: string }
        | { kind: 'two'; distanceText: string; distance2Text: string }
        | { kind: 'symmetric'; distanceText: string }
        | null;
      side: ContourSide;
      radiusText: string | null;
      kFactorText: string | null;
      placement:
        | { kind: 'full' }
        | { kind: 'centred'; widthText: string }
        | { kind: 'start' | 'end'; widthText: string; offsetText: string }
        | { kind: 'both'; startText: string; endText: string };
      miter: boolean;
      gapText: string | null;
      cornerRelief: CornerRelief | null;
      rulesText: string | null;
    }
  | {
      /** The lofted flange, `loftedFlange(a, b)`. */
      feature: 'lofted-flange';
      op: 'add' | 'new';
      /** The two profile arguments as written. */
      profileText: string;
      secondText: string;
      /** The arguments of `.facets(…)` and `.tolerance(…)` as written; null when the chain is absent. Never both. */
      facetsText: string | null;
      toleranceText: string | null;
      rolled: boolean;
      /** The argument of `.rip(…)` as written; null when the chain is absent. */
      ripText: string | null;
      /** The rip as the point it names when written as three plain numbers; null otherwise. */
      rip: RipPoint | null;
      side: LoftSide;
      kFactorText: string | null;
      rulesText: string | null;
    }
  | {
      /** The hem, `hem(length, edges)` or `hem(edges)` for a roll. */
      feature: 'hem';
      /** The edge argument, verbatim: one edge's selector, a selection of several, or a list. */
      edgeText: string;
      /** The length as written; null for a roll, which takes none. */
      lengthText: string | null;
      /** 'closed' when `.type()` is absent. */
      type: HemType;
      gapText: string | null;
      radiusText: string | null;
      /** The `.angle(…)` argument as written; null when absent (270). */
      angleText: string | null;
      flip: boolean;
      /** 'inside' when `.position()` is absent. */
      position: HemPosition;
      kFactorText: string | null;
      placement:
        | { kind: 'full' }
        | { kind: 'centred'; widthText: string }
        | { kind: 'start' | 'end'; widthText: string; offsetText: string }
        | { kind: 'both'; startText: string; endText: string };
      /** The statement's own `.relief(…)`; null when it follows the rules. */
      relief: { type: BendRelief; depthText: string | null; widthText: string | null } | null;
      /** False for `.miter(false)`. */
      miter: boolean;
      /** The `.rules(…)` argument as written, or null when the hem follows the part's rules. */
      rulesText: string | null;
    }
  | (ParsedScopeChain & {
      /** The cut-out, `cutout(s)` or `cutout()` for the last sketch. */
      feature: 'cutout';
      /** The profile argument as written, or null for the last sketch, taken implicitly. */
      profileText: string | null;
      /** 'union' when `.extent()` is absent. */
      extent: CutoutExtent;
      /** 'all' when `.through()` is absent. */
      through: CutoutThrough;
    })
  | {
      /** The unbend, `unbend()` or `unbend(<bends>)`. */
      feature: 'unbend';
      /** The bends argument as written, or null for every bend. */
      bendsText: string | null;
      /** The `.fixed(…)` face as written, or null without the chain. */
      fixedText: string | null;
      /** The `.rules(…)` argument as written, or null when the unbend follows the part's rules. */
      rulesText: string | null;
    }
  | {
      /** The rebend, `rebend(ub)` or `rebend()` for the nearest open unbend. */
      feature: 'rebend';
      /** The unbend argument as written, or null. */
      unbendText: string | null;
    }
  | {
      /** The bend, `bend(line)` or `bend([l1, l2])`. */
      feature: 'bend';
      /** The lines, verbatim: the one argument, or a list's elements. */
      linesTexts: string[];
      /** The statement each line operand names, by call site, or null (same length). */
      linesRefs: ({ line: number; column: number } | null)[];
      /** The argument as written — what a kept row writes back. */
      linesArg: string;
      /** The `.angle()` argument as written; null when absent (90). */
      angleText: string | null;
      flip: boolean;
      /** The side that stays: 'larger' when `.keep()` is absent. */
      keep: BendKeep;
      /** Where the bend sits on the line: 'center' when `.align()` is absent. */
      align: BendAlign;
      radiusText: string | null;
      kFactorText: string | null;
      /** The `.rules(…)` argument as written, or null when the bend follows the part's rules. */
      rulesText: string | null;
    }
  | {
      /** The jog, `jog(line, offset)`. */
      feature: 'jog';
      /** The line, verbatim: the first argument, one operand. */
      lineTexts: string[];
      /** The statement the line names, by call site, or null (same length). */
      lineRefs: ({ line: number; column: number } | null)[];
      /** The argument as written — what a kept row writes back. */
      lineArg: string;
      /** The offset — a number, or the expression computing it — and as written. */
      offset: ValueExpr;
      offsetArg: string;
      /** What the offset is measured between: 'inside' when `.measure()` is absent. */
      measure: JogMeasure;
      /** The `.angle()` argument as written; null when absent (90). */
      angleText: string | null;
      flip: boolean;
      /** The side that stays: 'larger' when `.keep()` is absent. */
      keep: JogKeep;
      /** `.fixedLength()`; false preserves material. */
      fixedLength: boolean;
      radiusText: string | null;
      kFactorText: string | null;
      /** The `.rules(…)` argument as written, or null when the jog follows the part's rules. */
      rulesText: string | null;
    }
  | {
      feature: 'bridge';
      /** The from end, verbatim: an edge's or a curve's `.start()` / `.end()`, or a point. */
      fromText: string;
      /** The to end, verbatim. */
      toText: string;
      /** The statement a bare-variable from end names, by call site, or null. */
      fromRef: { line: number; column: number } | null;
      /** The statement a bare-variable to end names, by call site, or null. */
      toRef: { line: number; column: number } | null;
      /** How the bridge meets its start: 'g1' when `.continuity()` is absent; one value there sets both ends. */
      startContinuity: BridgeContinuity;
      /** How the bridge meets its end. */
      endContinuity: BridgeContinuity;
      /** `.startMagnitude(…)` — a number, or the expression computing it; 1 when the chain is absent. */
      startMagnitude: ValueExpr;
      /** `.endMagnitude(…)`; 1 when the chain is absent. */
      endMagnitude: ValueExpr;
      /** The `.startMagnitude(…)` argument as written, or null when absent. */
      startMagnitudeArg: string | null;
      /** The `.endMagnitude(…)` argument as written, or null when absent. */
      endMagnitudeArg: string | null;
    }
  | (ParsedScopeChain & {
      feature: 'loft';
      op: FeatureOpKind;
      /** `.surface()` ends the statement; absent on a solid. */
      surface?: boolean;
      thin: [ValueExpr] | [ValueExpr, ValueExpr] | null;
      profileTexts: string[];
      guideTexts: string[];
      connectionTexts: string[][];
      connectionArgs: string[];
      startCondition: LoftConditionRef | null;
      endCondition: LoftConditionRef | null;
    })
  | {
      feature: 'shell';
      value: ValueExpr;
      argsText: string;
      /** `.join()` type — an option, or the reference or expression computing it; 'arc' (the kernel default) when the chain is absent. */
      joinType: ShellJoinType | FeatureRefValue | FeatureExprValue;
    }
  | { feature: 'fillet'; value: ValueExpr; argsText: string }
  | {
      feature: 'offset';
      /** The offset distance; negative offsets inward. */
      value: ValueExpr;
      /** Target argument list after the value slot, verbatim (`''` when absent). */
      argsText: string;
      /** `.close()` chains the offset back onto its source profile. */
      close: boolean;
    }
  | {
      feature: 'slot';
      /** The end-cap radius. */
      value: ValueExpr;
      /** The `deleteSource` argument (kernel default true) — the source is removed. */
      removeOriginal: boolean;
      /** The source-geometry argument, verbatim (a bound variable). */
      argsText: string;
    }
  | {
      feature: 'project';
      /** Which callee the statement uses — `project()` or `intersect()`. */
      op: ProjectionOp;
      /** The projected source argument list, verbatim (`''` when absent). */
      argsText: string;
    }
  | {
      feature: 'connector';
      /** The identifier the statement registers the connector under. */
      name: string;
      /**
       * The source argument, verbatim — anchor suffix included, since
       * `.center()` is part of the expression the source row shows.
       */
      argsText: string;
      /**
       * `.rotate('<axis>', deg)` — the axis a name, a variable's `{ ref }` or
       * the expression computing it, the angle a number or bare expression
       * text; null when the chain is absent.
       */
      rotate: { axis: ConnectorRotateAxis | FeatureRefValue | FeatureExprValue; angle: ValueExpr } | null;
      /** `.offset(x[, y, z])`, omitted components read as 0, each a number or bare expression text; null when absent. */
      offset: ConnectorOffsetSpec | null;
    }
  | {
      feature: 'chamfer';
      value: ValueExpr;
      argsText: string;
      /** Second distance (or angle) argument; null for the equal-distance form. */
      distance2: ValueExpr | null;
      /** The literal `true` third argument — `distance2` is an angle in degrees. */
      isAngle: boolean;
    }
  | {
      feature: 'sketch';
      /** Plane/face target argument text, verbatim; null for the bare form. */
      targetText: string | null;
      /** The body callback argument text, verbatim — never dialog-edited. */
      bodyText: string;
    }
  | ({
      feature: 'text';
      /** Path argument text, verbatim; null for plain (non-path) text. */
      pathText: string | null;
    } & TextOptionValues)
  | {
      feature: 'repeat';
      kind: 'linear' | 'circular' | 'mirror' | 'rotate';
      /**
       * Axis argument texts, verbatim — one per linear direction, a single
       * entry for circular/rotate, empty for mirror.
       */
      axisTexts: string[];
      /** Mirror plane argument text, verbatim; null for the axis kinds. */
      planeText: string | null;
      /** Linear per-direction count and value, in axis order. */
      directions: { count: ValueExpr; value: ValueExpr }[] | null;
      /** Linear spacing semantics shared by every direction. */
      spacingMode: 'offset' | 'length' | null;
      /** Linear only: the pattern is centered on the original instance — the flag, or the expression computing it. */
      centered: boolean | FeatureExprValue;
      /** Circular instance count, original included. */
      count: ValueExpr | null;
      /** Circular sweep: total `angle` or per-instance `offset`, in degrees. */
      sweep: { mode: 'angle' | 'offset'; value: ValueExpr } | null;
      /** Rotate angle in degrees; null = omitted (the 90° API default). */
      angle: ValueExpr | null;
      /** Trailing target texts, verbatim; empty replays the previous feature. */
      targetTexts: string[];
      /**
       * Per-target source location of the feature statement a plain-identifier
       * target references, or null when the expression doesn't resolve to one.
       * Same length as `targetTexts` — seeds each target as its timeline row.
       */
      targetRefs: ({ line: number; column: number } | null)[];
    }
  | {
      feature: 'copy';
      /** `pattern` is the follow form, `copy(holes, bolt)` — no axis, no options. */
      kind: 'linear' | 'circular' | 'pattern';
      /**
       * Axis argument texts, verbatim — one per linear direction, a single
       * entry for circular, none for the follow form.
       */
      axisTexts: string[];
      /**
       * Per-axis source location of the statement an axis names — a bound
       * `axis()` or `connector()`, plus `slot` for one of a connector's
       * copies — or null for a world axis or another expression. Absent on
       * servers predating it; empty for the 2D center form.
       */
      axisRefs?: ({ line: number; column: number; slot?: number } | null)[];
      /** Linear per-direction count and value, in axis order. */
      directions: { count: ValueExpr; value: ValueExpr }[] | null;
      /** Linear spacing semantics shared by every direction. */
      spacingMode: 'offset' | 'length' | null;
      /** Linear only: the copies are centered on the original instance — the flag, or the expression computing it. */
      centered: boolean | FeatureExprValue;
      /** Circular instance count, original included. */
      count: ValueExpr | null;
      /** Circular sweep: total `angle` or per-instance `offset`, in degrees. */
      sweep: { mode: 'angle' | 'offset'; value: ValueExpr } | null;
      /**
       * The 2D in-sketch circular form's center point, parsed from its
       * `[x, y]` argument; null for every axis form.
       */
      center: [ValueExpr, ValueExpr] | null;
      /**
       * Instances the statement leaves out, one index per direction (a
       * circular copy's entries carry one each); null when it names none.
       */
      skip: number[][] | null;
      /** The follow form's repeat argument, verbatim (`holes`); null otherwise. Absent on older servers. */
      patternText?: string | null;
      /**
       * The statement the follow form's repeat argument names — the bound
       * `repeat()` call's own position, its timeline row's location — or
       * null when it names none.
       */
      patternRef?: { line: number; column: number } | null;
      /** Trailing target texts, verbatim; empty copies every active solid. */
      targetTexts: string[];
      /**
       * Per-target source location of the statement a plain-identifier target
       * references, or null when the expression doesn't resolve to one. Same
       * length as `targetTexts` — seeds each target as its solid option.
       */
      targetRefs: ({ line: number; column: number } | null)[];
    }
  | {
      feature: 'mirror';
      /** The op the statement's chain names — `.remove()`, `.new()`, or add. */
      op: 'add' | 'remove' | 'new';
      /** Mirror plane argument text, verbatim. */
      planeText: string;
      /** Trailing target texts, verbatim; empty mirrors the previous feature. */
      targetTexts: string[];
      /**
       * Per-target source location of the statement a plain-identifier target
       * references, or null when the expression doesn't resolve to one. Same
       * length as `targetTexts` — seeds each target as its solid option.
       */
      targetRefs: ({ line: number; column: number } | null)[];
    }
  | {
      feature: 'split';
      /** The cut argument text — a plane, a seed edge, a surface or a curve — verbatim; what it is, the sources' `cutKind` says. */
      planeText: string;
      /**
       * The pieces the statement keeps — a side, or the reference or
       * expression computing it — from its `.keep()` chain or the
       * deprecated `{ keep }` object (an edit rewrites it as the chain);
       * `both` when it names none.
       */
      keep: SplitKeepSide | FeatureRefValue | FeatureExprValue;
      /** Trailing target texts, verbatim — solids, or faces and surfaces (the sources' `mode` says which); empty splits every solid in scope. */
      targetTexts: string[];
      /**
       * Per-target source location of the statement a plain-identifier target
       * references, or null when the expression doesn't resolve to one. Same
       * length as `targetTexts` — seeds each target as its solid option.
       */
      targetRefs: ({ line: number; column: number } | null)[];
    }
  | {
      feature: 'rotate';
      /** Rotation axis argument text, verbatim. */
      axisText: string;
      /** The rotation angle in degrees. */
      angle: ValueExpr;
      /** The `true` third argument — copy instead of move. */
      copy: boolean;
      /** Trailing target texts, verbatim; empty rotates every active object. */
      targetTexts: string[];
      /**
       * Per-target source location of the statement a plain-identifier target
       * references, or null when the expression doesn't resolve to one. Same
       * length as `targetTexts` — seeds each target as its solid option.
       */
      targetRefs: ({ line: number; column: number } | null)[];
    }
  | {
      feature: 'translate';
      /**
       * The distance along X, Y and Z — every statement form (`translate(x)`,
       * `translate(x, y, z)`, `translate([x, y, z])`) read as three values,
       * the missing ones zero.
       */
      translation: Translation;
      /** The `true` after the distances — copy instead of move. */
      copy: boolean;
      /** Trailing target texts, verbatim; empty moves every active object. */
      targetTexts: string[];
      /**
       * Per-target source location of the statement a plain-identifier target
       * references, or null when the expression doesn't resolve to one. Same
       * length as `targetTexts` — seeds each target as its solid option.
       */
      targetRefs: ({ line: number; column: number } | null)[];
    }
  | {
      feature: 'plane';
      /**
       * The form the dialog opens on: two bases read as a mid plane, a lone
       * edge base carrying a position as the edge form, everything else as
       * an offset plane.
       */
      type: 'offset' | 'mid' | 'edge';
      /** The base arguments, in argument order: one, or two for a mid plane. */
      bases: ParsedPlaneBase[];
      /** Offset along the base normal; null when the statement writes none. */
      offset: ValueExpr | null;
      rotateX: ValueExpr | null;
      rotateY: ValueExpr | null;
      rotateZ: ValueExpr | null;
      /** The axes the rotations turn around — a choice, or the reference or expression computing it; `local` when the statement writes none. */
      rotationAxes: PlaneRotationAxes | FeatureRefValue | FeatureExprValue;
      /** Normalized 0–1 position along the edge; null for the other forms. */
      position: ValueExpr | null;
    }
  | {
      feature: 'color';
      /** The CSS colour the statement writes, as its string literal spells it — or the expression computing it. */
      value: string | FeatureExprValue;
      /** Target argument list after the colour, verbatim (`''` when absent). */
      argsText: string;
      /** Target texts, verbatim, in argument order; empty paints the last selection, or every face in scope. */
      targetTexts: string[];
      /**
       * Per-target source location of the statement a plain-identifier target
       * references, or null when the expression doesn't resolve to one. Same
       * length as `targetTexts` — seeds each target as its solid option.
       */
      targetRefs: ({ line: number; column: number } | null)[];
    }
  | {
      feature: 'boolean';
      /** The statement's own callee — fuse, subtract or common. */
      kind: BooleanKind;
      /**
       * Target texts, verbatim, in argument order; empty operates on every
       * active shape.
       */
      targetTexts: string[];
      /**
       * Per-target source location of the statement a plain-identifier target
       * references, or null when the expression doesn't resolve to one. Same
       * length as `targetTexts` — seeds each target as its solid option.
       */
      targetRefs: ({ line: number; column: number } | null)[];
    }
  | (ParsedScopeChain & {
      /**
       * A custom feature's statement, read back by its call shape. The
       * dialog for it is the one whose catalog id is `id`.
       */
      feature: 'custom';
      id: string;
      /** The callee as written — an import alias included. */
      callee: string;
      /** The typed-in values the statement writes, a select of several's as its list, a choice naming a variable as `{ ref }`, any kind's computed value as `{ expr }`; one it leaves out is absent. */
      values: Record<string, ValueExpr | boolean | string | FeatureListValue | FeatureRefValue | FeatureExprValue>;
      /** The picked values it writes, element by element; one it leaves out is absent. */
      picks: Record<string, ParsedCustomPick[]>;
      operation: FeatureOpKind;
    });

/** One element of a parsed custom feature's picked value. */
export type ParsedCustomPick = {
  /** The element's text, verbatim. */
  text: string;
  /** Character offsets of the text in the file. */
  start: number;
  end: number;
  /**
   * The statement a plain variable names (`s` bound to `sketch(…)`), by call
   * site — a connector copy's seed statement, with the copy's `slot`
   * (`bolt.instance(2)`).
   */
  ref?: { line: number; column: number; slot?: number };
};

export type ParseFeatureResult =
  | { ok: true; parsed: ParsedFeatureStatement; statement: string }
  | { ok: false; reason: string };

/**
 * Read the feature statement at a timeline row's source location into its
 * dialog-editable options. A refusal (`ok: false`) carries the reason the
 * statement can't be edited in a dialog.
 */
export async function parseFeatureAt(target: { filePath: string; line: number }): Promise<ParseFeatureResult> {
  try {
    const res = await engineFetch('api/feature/parse', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ filePath: target.filePath, line: target.line }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || body?.ok !== true) {
      return { ok: false, reason: body?.error ?? `Request failed (${res.status})` };
    }
    return { ok: true, parsed: body.parsed, statement: body.statement };
  } catch {
    return { ok: false, reason: 'Could not reach the FluidCAD server' };
  }
}

/**
 * Session fields every edit apply carries: the statement text captured at
 * dialog-open (the transform refuses when the code drifted under the
 * session) and the boundary re-picked geometry resolves against.
 */
export type EditSessionFields = {
  expectedStatement?: string;
  before?: SelectionBoundaryRef;
};

/**
 * One target of an edited `.scope(…)` chain, in argument order: an untouched
 * target by its position in the statement's own argument list, or a re-picked
 * solid statement by call site. Shared by every dialog that writes the chain
 * (rib, extrude, sweep, loft, revolve).
 */
export type ScopeTargetRef =
  | { kind: 'verbatim'; sourceIndex: number }
  | ({ kind: 'feature' } & SketchSourceRef);

/** An edit's profile re-sourced to a sketch by call site. */
export type BoundSketchProfileRef = { mode: 'bound' } & SketchSourceRef;

/** An edit's profile kept: the statement's own argument, written back as it was. */
export type KeptProfileRef = { mode: 'keep' };

export type ExtrudeEditOptions = ExtrudeOptionValues & EditSessionFields & {
  /**
   * Re-sourced profile — a sketch by call site, a
   * face picked on the pre-statement scene, or a surface's curves (`before`
   * carries the boundary a picked face or edge resolves against); omitted,
   * or `keep`, keeps the statement's own argument as written.
   */
  profile?: BoundSketchProfileRef
    | { mode: 'face'; entity: ApplyFeatureEntity }
    | CurvesProfileRef
    | KeptProfileRef;
  /**
   * Up-to-face target: `keep` re-emits the statement's own target text,
   * `face` re-picks it, `first-face`/`last-face` swap it for that literal.
   * Omitted writes the distance form (dropping any target the statement had).
   */
  toFace?: { kind: 'keep' | ExtrudeFaceTarget } | { kind: 'face'; entity: ApplyFeatureEntity };
  /**
   * Full replacement scope list; omitted keeps the statement's own chain,
   * an empty list drops it (back to whole-scene fusion).
   */
  scope?: ScopeTargetRef[];
  /**
   * Full replacement region pick list; omitted keeps the statement's own
   * chain, an empty list drops it (back to every region). New boundaries
   * are declared in `regionSketch`, the statement's profile sketch.
   */
  regions?: RegionPick[];
  /** The profile sketch the picks belong to — needed when the list changes. */
  regionSketch?: { filePath: string; line: number };
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the extrude/cut statement at `edit` in place. */
export async function applyExtrudeEdit(
  edit: FeatureEditTarget,
  options: ExtrudeEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'extrude',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    op: options.op,
    distance: options.distance,
    distance2: options.distance2,
    symmetric: options.symmetric,
    draft: options.draft,
    endOffset: options.endOffset,
    drill: options.drill,
    thin: options.thin,
    surface: options.surface,
    newVariables: options.newVariables,
    profile: options.profile,
    toFace: options.toFace,
    scope: options.scope,
    regions: options.regions,
    regionSketch: options.regionSketch,
    preview: options.preview,
  }, options.signal);
}

export type RibEditOptions = RibOptionValues & EditSessionFields & {
  /** Re-sourced spine sketch; omitted keeps the statement's own. */
  spine?: { mode: 'bound' } & SketchSourceRef;
  /**
   * Full replacement scope list; omitted keeps the statement's own chain,
   * an empty list drops it (back to whole-scene fusion).
   */
  scope?: ScopeTargetRef[];
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the rib statement at `edit` in place. */
export async function applyRibEdit(
  edit: FeatureEditTarget,
  options: RibEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'rib',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    op: options.op,
    thickness: options.thickness,
    parallel: options.parallel,
    extend: options.extend,
    draft: options.draft,
    newVariables: options.newVariables,
    spine: options.spine,
    scope: options.scope,
    preview: options.preview,
  }, options.signal);
}

export type TabEditOptions = TabOptionValues & EditSessionFields & {
  /** Re-sourced profile sketch; omitted keeps the statement's own. */
  profile?: BoundSketchProfileRef;
  /** Full replacement scope list, as an extrude edit's: an empty list drops the chain. */
  scope?: ScopeTargetRef[];
  /** Full replacement region pick list, as an extrude edit's: an empty list drops the chain. */
  regions?: RegionPick[];
  /** The profile sketch the picks belong to — needed when the list changes. */
  regionSketch?: { filePath: string; line: number };
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the tab statement at `edit` in place. */
export async function applyTabEdit(
  edit: FeatureEditTarget,
  options: TabEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'tab',
    edit,
    expectedStatement: options.expectedStatement,
    op: options.op,
    side: options.side,
    profile: options.profile,
    scope: options.scope,
    regions: options.regions,
    regionSketch: options.regionSketch,
    preview: options.preview,
  }, options.signal);
}

export type FlangeEditOptions = FlangeOptionValues & EditSessionFields & {
  /** The re-picked edges (needs `before`); omitted keeps the statement's own edge argument as written. */
  edges?: FlangeEdgeRef[];
  /** The new length; omitted keeps the statement's own as written, which only a statement that has one can. */
  length?: ValueExpr;
  /** The target: `keep` its text as written, a new one, or null for a flange with a length. */
  upTo: RepeatEditPlaneRef | null;
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the flange statement at `edit` in place; its `.rules(…)` and its trailing `.name(…)` stay as written. */
export async function applyFlangeEdit(
  edit: FeatureEditTarget,
  options: FlangeEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'flange',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    op: options.op,
    edges: options.edges,
    length: options.length,
    upTo: options.upTo,
    angle: options.angle,
    flip: options.flip,
    position: options.position,
    from: options.from,
    radius: options.radius,
    kFactor: options.kFactor,
    placement: options.placement,
    relief: options.relief,
    miter: options.miter,
    gap: options.gap,
    cornerRelief: options.cornerRelief,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

export type LoftedFlangeEditOptions = LoftedFlangeOptionValues & EditSessionFields & {
  /** Another sketch for either profile; omitted keeps the statement's own. */
  profile?: { filePath: string; line: number; column: number };
  second?: { filePath: string; line: number; column: number };
  /** The rip: a picked point, none, or `'keep'` for the statement's own `.rip(…)` as written. */
  rip: RipPoint | null | 'keep';
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the lofted flange statement at `edit` in place; its `.rules(…)` and its trailing `.name(…)` stay as written. */
export async function applyLoftedFlangeEdit(
  edit: FeatureEditTarget,
  options: LoftedFlangeEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'lofted-flange',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    op: options.op,
    profile: options.profile,
    second: options.second,
    facets: options.facets,
    tolerance: options.tolerance,
    rolled: options.rolled,
    rip: options.rip,
    side: options.side,
    kFactor: options.kFactor,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

export type ContourFlangeEditOptions = ContourFlangeOptionValues & EditSessionFields & {
  /** Another profile sketch; omitted keeps the statement's own. */
  profile?: { filePath: string; line: number; column: number };
  /** The re-picked edges (needs `before`); omitted keeps the statement's own edge argument as written. */
  edges?: FlangeEdgeRef[];
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the contour flange statement at `edit` in place; its `.rules(…)` and its trailing `.name(…)` stay as written. */
export async function applyContourFlangeEdit(
  edit: FeatureEditTarget,
  options: ContourFlangeEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'contour-flange',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    op: options.op,
    profile: options.profile,
    edges: options.edges,
    extent: options.extent,
    side: options.side,
    radius: options.radius,
    kFactor: options.kFactor,
    placement: options.placement,
    miter: options.miter,
    gap: options.gap,
    cornerRelief: options.cornerRelief,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

export type HemEditOptions = HemOptionValues & EditSessionFields & {
  /** The re-picked edges (needs `before`); omitted keeps the statement's own edge argument as written. */
  edges?: FlangeEdgeRef[];
  /** The new length; omitted keeps the statement's own as written. Never sent for a roll, which writes none. */
  length?: ValueExpr;
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the hem statement at `edit` in place; its `.rules(…)` and its trailing `.name(…)` stay as written. */
export async function applyHemEdit(
  edit: FeatureEditTarget,
  options: HemEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'hem',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    edges: options.edges,
    length: options.length,
    ...hemOptionFields(options),
    preview: options.preview,
  }, options.signal);
}

export type CutoutEditOptions = CutoutOptionValues & EditSessionFields & {
  /** Another profile sketch; omitted keeps the statement's own. */
  profile?: SketchSourceRef;
  /** The whole new `.scope(…)` list; omitted keeps the statement's own chain, `[]` drops it. */
  scope?: ScopeTargetRef[];
  preview?: boolean;
  signal?: AbortSignal;
};

export type UnbendEditOptions = EditSessionFields & {
  /** Re-picked bend faces, or `all` for `unbend()`; omitted keeps the statement's own argument. */
  bends?: FaceRef[] | 'all';
  /** A re-picked fixed face, or `{kind: 'none'}` to drop `.fixed(…)`; omitted keeps the statement's own. */
  fixed?: FaceRef | { kind: 'none' };
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the unbend statement at `edit` in place; its `.rules(…)` and its trailing `.name(…)` stay as written. */
export async function applyUnbendEdit(
  edit: FeatureEditTarget,
  options: UnbendEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'unbend',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    bends: options.bends,
    fixed: options.fixed,
    preview: options.preview,
  }, options.signal);
}

export type RebendEditOptions = EditSessionFields & {
  /** Another unbend statement; omitted keeps the statement's own. */
  unbend?: SketchSourceRef;
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the rebend statement at `edit` in place; its trailing `.name(…)` stays as written. */
export async function applyRebendEdit(
  edit: FeatureEditTarget,
  options: RebendEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'rebend',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    unbend: options.unbend,
    preview: options.preview,
  }, options.signal);
}

/** Rewrite the cut-out statement at `edit` in place; its trailing `.name(…)` stays as written. */
export async function applyCutoutEdit(
  edit: FeatureEditTarget,
  options: CutoutEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'cutout',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    profile: options.profile,
    extent: options.extent,
    through: options.through,
    scope: options.scope,
    preview: options.preview,
  }, options.signal);
}

export type BendEditOptions = BendOptionValues & EditSessionFields & {
  /**
   * The whole new list of lines: the statement's own kept by their place
   * (`verbatim`) mixed with new picks; omitted keeps the statement's own
   * argument as written. An edge needs `before`.
   */
  lines?: OperandEditRef[];
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the bend statement at `edit` in place: every option restated; its `.rules(…)` and its trailing `.name(…)` stay as written. */
export async function applyBendEdit(
  edit: FeatureEditTarget,
  options: BendEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'bend',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    lines: options.lines,
    angle: options.angle,
    flip: options.flip,
    keep: options.keep,
    align: options.align,
    radius: options.radius,
    kFactor: options.kFactor,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

export type JogEditOptions = JogOptionValues & EditSessionFields & {
  /**
   * The line picked anew, exactly one; omitted keeps the statement's own
   * argument as written. An edge needs `before`.
   */
  line?: OperandEditRef[];
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the jog statement at `edit` in place: the offset and every option restated; its `.rules(…)` and its trailing `.name(…)` stay as written. */
export async function applyJogEdit(
  edit: FeatureEditTarget,
  options: JogEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'jog',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    line: options.line,
    offset: options.offset,
    measure: options.measure,
    angle: options.angle,
    flip: options.flip,
    keep: options.keep,
    fixedLength: options.fixedLength,
    radius: options.radius,
    kFactor: options.kFactor,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

export type SweepEditOptions = SweepOptionValues & EditSessionFields & {
  /**
   * Re-sourced path; omitted keeps the statement's own. The extend amounts
   * are always sent: an edit that leaves them out drops the chains.
   */
  path?: SweepPathRef;
  /**
   * Re-sourced profile — a sketch by call site, or a surface's curves
   * (`before` carries the boundary picked edges resolve against); omitted,
   * or `keep`, keeps the statement's own argument as written.
   */
  profile?: ({ kind: 'sketch' } & SketchSourceRef) | BoundSketchProfileRef | CurvesProfileRef | KeptProfileRef;
  /**
   * Full replacement scope list; omitted keeps the statement's own chain,
   * an empty list drops it (back to whole-scene fusion).
   */
  scope?: ScopeTargetRef[];
  /**
   * Full replacement region pick list; omitted keeps the statement's own
   * chain, an empty list drops it (back to every region). New boundaries
   * are declared in `regionSketch`, the statement's profile sketch.
   */
  regions?: RegionPick[];
  /** The profile sketch the picks belong to — needed when the list changes. */
  regionSketch?: { filePath: string; line: number };
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the sweep statement at `edit` in place. */
export async function applySweepEdit(
  edit: FeatureEditTarget,
  options: SweepEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'sweep',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    op: options.op,
    thin: options.thin,
    extendStart: options.extendStart,
    extendEnd: options.extendEnd,
    surface: options.surface,
    newVariables: options.newVariables,
    path: options.path,
    profile: options.profile,
    scope: options.scope,
    regions: options.regions,
    regionSketch: options.regionSketch,
    preview: options.preview,
  }, options.signal);
}

export type WrapEditOptions = WrapOptionValues & EditSessionFields & {
  /** Re-sourced sketch; omitted keeps the statement's own. */
  sketch?: { kind: 'sketch' } & SketchSourceRef;
  /**
   * Target face: `keep` re-emits the statement's own face text, `face`
   * re-picks it. Omitted also keeps the statement's own.
   */
  face?: { kind: 'keep' } | { kind: 'face'; entity: ApplyFeatureEntity };
  /**
   * Full replacement region pick list; omitted keeps the statement's own
   * chain, an empty list drops it (back to every region). New boundaries
   * are declared in `regionSketch`, the statement's profile sketch.
   */
  regions?: RegionPick[];
  /** The profile sketch the picks belong to — needed when the list changes. */
  regionSketch?: { filePath: string; line: number };
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the wrap statement at `edit` in place. */
export async function applyWrapEdit(
  edit: FeatureEditTarget,
  options: WrapEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'wrap',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    op: options.op,
    thickness: options.thickness,
    newVariables: options.newVariables,
    sketch: options.sketch,
    face: options.face,
    regions: options.regions,
    regionSketch: options.regionSketch,
    preview: options.preview,
  }, options.signal);
}

export type RevolveEditOptions = RevolveOptionValues & EditSessionFields & {
  /**
   * Re-sourced profile — a sketch by call site, or a surface's curves
   * (`before` carries the boundary picked edges resolve against); omitted,
   * or `keep`, keeps the statement's own argument as written.
   */
  profile?: BoundSketchProfileRef | CurvesProfileRef | KeptProfileRef;
  /** Re-sourced axis; omitted keeps the statement's own. */
  axis?: RevolveAxisRef;
  /**
   * Full replacement scope list; omitted keeps the statement's own chain,
   * an empty list drops it (back to whole-scene fusion).
   */
  scope?: ScopeTargetRef[];
  /**
   * Full replacement region pick list; omitted keeps the statement's own
   * chain, an empty list drops it (back to every region). New boundaries
   * are declared in `regionSketch`, the statement's profile sketch.
   */
  regions?: RegionPick[];
  /** The profile sketch the picks belong to — needed when the list changes. */
  regionSketch?: { filePath: string; line: number };
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the revolve statement at `edit` in place. */
export async function applyRevolveEdit(
  edit: FeatureEditTarget,
  options: RevolveEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'revolve',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    op: options.op,
    angle: options.angle,
    symmetric: options.symmetric,
    thin: options.thin,
    surface: options.surface,
    newVariables: options.newVariables,
    profile: options.profile,
    axis: options.axis,
    scope: options.scope,
    regions: options.regions,
    regionSketch: options.regionSketch,
    preview: options.preview,
  }, options.signal);
}

/** The shape of the cut at the end of a bend; `'rectangle'` is what a statement leaves out. */
export type BendRelief = 'rectangle' | 'obround' | 'tear';

/** The shape of the cut where bends meet; `'square'` is what a statement leaves out. */
export type CornerRelief = 'square' | 'round' | 'closed';

/**
 * A part's sheet metal rules as `sheetMetal(thickness)` and its chains
 * state them. A null value is left out of the statement, and the engine's
 * default applies: the radius follows the thickness, the K-factor is 0.45.
 */
export type SheetMetalRulesValues = {
  thickness: ValueExpr;
  radius: ValueExpr | null;
  kFactor: ValueExpr | null;
  relief: BendRelief;
  reliefDepth: ValueExpr | null;
  reliefWidth: ValueExpr | null;
  cornerRelief: CornerRelief;
  gap: ValueExpr | null;
};

export type SheetMetalRulesApplyOptions = SheetMetalRulesValues & {
  /** Declarations the dialog's expression fields committed (`t = 2`). */
  newVariables?: NewVariable[];
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/** The request fields a rules statement is written from, a create's and an edit's alike. */
function sheetMetalRulesFields(options: SheetMetalRulesApplyOptions): Record<string, unknown> {
  return {
    feature: 'sheet-metal-rules',
    thickness: options.thickness,
    radius: options.radius,
    kFactor: options.kFactor,
    relief: options.relief,
    reliefDepth: options.reliefDepth,
    reliefWidth: options.reliefWidth,
    cornerRelief: options.cornerRelief,
    gap: options.gap,
    newVariables: options.newVariables,
    preview: options.preview,
  };
}

/**
 * Ask the server to write (or, with `preview`, just render) a
 * `sheetMetal(…)` statement at the top of the active part. Same endpoint
 * and response shape as {@link applyFeature}.
 */
export async function applySheetMetalRules(options: SheetMetalRulesApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature(sheetMetalRulesFields(options), options.signal);
}

/** Rewrite the rules statement at `edit` in place. */
export async function applySheetMetalRulesEdit(
  edit: FeatureEditTarget,
  options: SheetMetalRulesApplyOptions & EditSessionFields,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    ...sheetMetalRulesFields(options),
    edit,
    expectedStatement: options.expectedStatement,
  }, options.signal);
}

export type HelixEditOptions = HelixOptionValues & EditSessionFields & {
  /** Re-sourced source (axis-family or face); omitted keeps the statement's own. */
  source?: HelixSourceRef;
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the helix statement at `edit` in place. */
export async function applyHelixEdit(
  edit: FeatureEditTarget,
  options: HelixEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'helix',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    source: options.source,
    radius: options.radius,
    endRadius: options.endRadius,
    pitch: options.pitch,
    turns: options.turns,
    height: options.height,
    startOffset: options.startOffset,
    endOffset: options.endOffset,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

export type IntersectionCurveEditOptions = EditSessionFields & {
  /** The first row's new picks; omitted keeps the statement's own argument. A face needs `before`. */
  first?: OperandEditRef[];
  /** The second row's new picks; omitted keeps the statement's own argument. */
  second?: OperandEditRef[];
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the intersection curve statement at `edit` in place. */
export async function applyIntersectionCurveEdit(
  edit: FeatureEditTarget,
  options: IntersectionCurveEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'intersection-curve',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    first: options.first,
    second: options.second,
    preview: options.preview,
  }, options.signal);
}

export type ProjectedCurveEditOptions = EditSessionFields & {
  /** The curve row's new picks; omitted keeps the statement's own argument. An edge needs `before`. */
  source?: OperandEditRef[];
  /** The surface row's new picks; omitted keeps the statement's own argument. A face needs `before`. */
  target?: OperandEditRef[];
  /** The new mode; omitted keeps the statement's. */
  mode?: ProjectionMode;
  /**
   * Omitted (or `{ kind: 'keep' }`) keeps the statement's own `.direction(…)`
   * as written; `{ kind: 'cleared' }` drops it; anything else is the new
   * direction (a picked edge or face needs `before`). With mode `'normal'` a
   * new direction is refused (400) and so is a kept one (422), both in the
   * engine's words: send `cleared` when the statement has one.
   */
  direction?: DirectionRef | { kind: 'keep' } | { kind: 'cleared' };
  /** What is kept; omitted keeps the statement's. */
  keep?: ProjectionKeep;
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the projected curve statement at `edit` in place; its chains are written back in their own order. */
export async function applyProjectedCurveEdit(
  edit: FeatureEditTarget,
  options: ProjectedCurveEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'projected-curve',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    source: options.source,
    target: options.target,
    mode: options.mode,
    direction: options.direction,
    keep: options.keep,
    preview: options.preview,
  }, options.signal);
}

export type OffsetCurveEditOptions = EditSessionFields & {
  /** The new distance; omitted keeps the statement's own as written. A literal zero is refused (400) in the engine's words. */
  distance?: ValueExpr;
  /** The curve row's new picks; omitted keeps the statement's own argument. An edge needs `before`. */
  edges?: OperandEditRef[];
  /** The surface row's new picks; omitted keeps the statement's own `{ on }` value. A face needs `before`. */
  on?: OperandEditRef[];
  /** Declarations the distance's expression field committed (`myVar = 50`). */
  newVariables?: NewVariable[];
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the offset curve statement at `edit` in place; what the edit leaves out stays as written. */
export async function applyOffsetCurveEdit(
  edit: FeatureEditTarget,
  options: OffsetCurveEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'offset-curve',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    distance: options.distance,
    edges: options.edges,
    on: options.on,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

export type BridgeEditOptions = EditSessionFields & {
  /** The new start; omitted keeps the statement's own as written. A picked edge or vertex needs `before`. */
  from?: EndInputRef;
  /** The new end; omitted keeps the statement's own. */
  to?: EndInputRef;
  /** How it meets its start; omitted keeps the statement's own. Setting `'g0'` drops the start's magnitude from the statement. */
  startContinuity?: BridgeContinuity;
  /** How it meets its end; omitted keeps the statement's own. */
  endContinuity?: BridgeContinuity;
  /**
   * The new start magnitude; omitted keeps the statement's own text. Not
   * written at 1, nor at a start met at `'g0'`; a literal zero or negative
   * number at a start that writes one is refused in the engine's words —
   * 400 when the edit sets that end's continuity, else 422 once the
   * statement says it is not `'g0'`.
   */
  startMagnitude?: ValueExpr;
  /** The same at its end. */
  endMagnitude?: ValueExpr;
  /** Declarations the magnitudes' expression fields committed (`myVar = 50`). */
  newVariables?: NewVariable[];
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Rewrite the bridge statement at `edit` in place: the chains rewritten in
 * canonical order with their defaults left out, a kept magnitude with its
 * own text; what the edit leaves out stays as written, a trailing
 * `.name(…)` too.
 */
export async function applyBridgeEdit(
  edit: FeatureEditTarget,
  options: BridgeEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'bridge',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    from: options.from,
    to: options.to,
    startContinuity: options.startContinuity,
    endContinuity: options.endContinuity,
    startMagnitude: options.startMagnitude,
    endMagnitude: options.endMagnitude,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

/**
 * One piece of an edited composite curve, in the order the statement is to
 * hold them: a piece the statement has, by its place among its arguments
 * (the index into the parsed `partsTexts`), kept as written — or a new pick.
 */
export type CompositeCurveEditPartRef = OperandEditRef;

export type CompositeCurveEditOptions = EditSessionFields & {
  /**
   * The whole new list of pieces, in its new order; omitted keeps the
   * statement's own argument list. A kept piece keeps its text, so adding,
   * removing or moving a piece rewrites only the argument list, and a list
   * sent back as the statement has it writes nothing. A piece given twice
   * is written once. An empty list is refused (400); a new edge needs
   * `before`.
   */
  parts?: CompositeCurveEditPartRef[];
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Rewrite the composite curve statement at `edit` in place: only its
 * argument list — the `const` it is bound to and a trailing `.name(…)` stay
 * as written.
 */
export async function applyCompositeCurveEdit(
  edit: FeatureEditTarget,
  options: CompositeCurveEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'curve',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    parts: options.parts,
    preview: options.preview,
  }, options.signal);
}

export type ThickenEditOptions = EditSessionFields & {
  /** The new thickness; omitted keeps the statement's own as written. A literal zero is refused (400) in the engine's words. */
  thickness?: ValueExpr;
  /** The new operation; omitted keeps the statement's own. */
  op?: FeatureOpKind;
  /** `.symmetric()` on or off; omitted keeps the statement's own. Off takes out that chain alone. */
  symmetric?: boolean;
  /**
   * The whole new list of surfaces, in its new order: the statement's own
   * operands kept by their place (`verbatim`) mixed with new picks;
   * omitted keeps the statement's own argument. A face needs `before`.
   */
  surfaces?: OperandEditRef[];
  /**
   * The `.scope(…)` chain's full replacement list: kept targets by their
   * place, re-picked solids by statement; omitted keeps the chain as
   * written, `[]` drops it — what a switch to `'new'` sends, which this
   * route does not check.
   */
  scope?: ScopeTargetRef[];
  /** Declarations the thickness's expression field committed (`myVar = 50`). */
  newVariables?: NewVariable[];
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Rewrite the thicken statement at `edit` in place: its chains in canonical
 * order, each only when set; what the edit leaves out stays as written, a
 * trailing `.name(…)` too.
 */
export async function applyThickenEdit(
  edit: FeatureEditTarget,
  options: ThickenEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'thicken',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    thickness: options.thickness,
    op: options.op,
    symmetric: options.symmetric,
    surfaces: options.surfaces,
    scope: options.scope,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

export type OffsetSurfaceEditOptions = EditSessionFields & {
  /** The new distance; omitted keeps the statement's own as written. Zero is taken: a copy. */
  distance?: ValueExpr;
  /**
   * The whole new list of faces, in its new order: the statement's own
   * operands kept by their place (`verbatim`) mixed with new picks;
   * omitted keeps the statement's own arguments — a statement of none
   * keeps offsetting the selection before it. A face needs `before`.
   */
  faces?: OperandEditRef[];
  /** Declarations the distance's expression field committed (`myVar = 50`). */
  newVariables?: NewVariable[];
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the offset surface statement at `edit` in place; what the edit leaves out stays as written, a trailing `.name(…)` too. */
export async function applyOffsetSurfaceEdit(
  edit: FeatureEditTarget,
  options: OffsetSurfaceEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'offset-surface',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    distance: options.distance,
    faces: options.faces,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

export type DeleteFaceEditOptions = EditSessionFields & {
  /**
   * The whole new list of faces, in its new order: the statement's own
   * operands kept by their place (`verbatim`) mixed with new picks — at
   * least one; omitted keeps the statement's own arguments, as written — a
   * statement of none keeps deleting the selection before it. A face needs
   * `before`.
   */
  faces?: OperandEditRef[];
  /** The new mode; omitted keeps the statement's own. Heal removes `.mode()` from the statement and leaves the faces as written. */
  mode?: DeleteFaceMode;
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the delete face statement at `edit` in place; what the edit leaves out stays as written, a trailing `.name(…)` too. */
export async function applyDeleteFaceEdit(
  edit: FeatureEditTarget,
  options: DeleteFaceEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'delete-face',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    faces: options.faces,
    mode: options.mode,
    preview: options.preview,
  }, options.signal);
}

export type FillEditOptions = EditSessionFields & {
  /**
   * The whole new list of boundary pieces: the statement's own operands kept
   * by their place (`verbatim`) mixed with new picks; omitted keeps the
   * statement's own arguments. An edge needs `before`.
   */
  boundary?: OperandEditRef[];
  /**
   * The new continuity; omitted keeps the statement's own. Position removes
   * `.continuity()` and `.adjacent()` from the statement and leaves
   * `.guides()` as written.
   */
  continuity?: FillContinuity;
  /**
   * The whole new list of adjacent faces, as `boundary`; an empty list
   * removes `.adjacent()`; omitted keeps the statement's own. A face needs
   * `before`. Not written when the edit sets position continuity.
   */
  adjacent?: OperandEditRef[];
  /**
   * The whole new list of guides, in its new order, as `boundary`; an empty
   * list removes `.guides()`; omitted keeps the statement's own. An edge or
   * a vertex needs `before`.
   */
  guides?: GuideEditRef[];
  /** The new operation; omitted keeps the statement's own. `'new'` adds `.new()`, `'add'` takes it out, the rest of the statement as written. */
  op?: FillOpKind;
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the fill statement at `edit` in place; what the edit leaves out stays as written, a trailing `.name(…)` too. */
export async function applyFillEdit(
  edit: FeatureEditTarget,
  options: FillEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'fill',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    boundary: options.boundary,
    continuity: options.continuity,
    adjacent: options.adjacent,
    guides: options.guides,
    op: options.op,
    preview: options.preview,
  }, options.signal);
}

/** One profile of an edited loft, in argument order: one of the statement's kept as written, or a new one. */
export type LoftEditProfileRef = { kind: 'verbatim'; sourceIndex: number } | LoftProfileRef;

/** One guide of an edited loft — like profiles, but never a face. */
export type LoftEditGuideRef =
  | { kind: 'verbatim'; sourceIndex: number }
  | ({ kind: 'sketch' } & SketchSourceRef);

export type LoftEditOptions = EditSessionFields & SurfaceRequestFlag & {
  op: FeatureOpKind;
  thin: [ValueExpr] | [ValueExpr, ValueExpr] | null;
  /** Declarations the dialog's expression fields committed (`myVar = 50`). */
  newVariables?: NewVariable[];
  startCondition: LoftConditionRef | null;
  endCondition: LoftConditionRef | null;
  /** Full replacement profile list; omitted keeps the statement's own. */
  profiles?: LoftEditProfileRef[];
  /** Full replacement guide list; omitted keeps the statement's own. */
  guides?: LoftEditGuideRef[];
  /**
   * Full replacement scope list; omitted keeps the statement's own chain,
   * an empty list drops it (back to whole-scene fusion).
   */
  scope?: ScopeTargetRef[];
  preview?: boolean;
  signal?: AbortSignal;
  /** Omitted keeps existing connections on edits; [] removes them. */
  connections?: LoftConnectionRef[];
};

/** Rewrite the loft statement at `edit` in place. */
export async function applyLoftEdit(
  edit: FeatureEditTarget,
  options: LoftEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'loft',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    op: options.op,
    surface: options.surface,
    thin: options.thin,
    newVariables: options.newVariables,
    startCondition: options.startCondition,
    endCondition: options.endCondition,
    profiles: options.profiles,
    guides: options.guides,
    connections: options.connections,
    scope: options.scope,
    preview: options.preview,
  }, options.signal);
}

/**
 * One axis slot of an edited repeat: keep the statement's own axis text by
 * its position in the parsed `axisTexts`, or re-source it with any
 * create-mode axis shape.
 */
export type RepeatEditAxisRef = { kind: 'keep'; sourceIndex: number } | RevolveAxisRef;

/** The mirror-plane slot of an edited repeat: keep, or re-source. */
export type RepeatEditPlaneRef = { kind: 'keep' } | RepeatPlaneRef;

/**
 * One target of an edited repeat, in argument order: an untouched target by
 * its position in the statement's own argument list, or a re-picked feature
 * statement by call site.
 */
export type RepeatEditTargetRef =
  | { kind: 'verbatim'; sourceIndex: number }
  | ({ kind: 'feature' } & SketchSourceRef);

export type RepeatEditOptions = EditSessionFields & {
  kind: 'linear' | 'circular' | 'mirror' | 'rotate';
  /** Linear directions in axis order — each its own axis, count and value. */
  directions?: { axis: RepeatEditAxisRef; count: ValueExpr; value: ValueExpr }[];
  /** Linear spacing semantics shared by every direction. */
  spacingMode?: 'offset' | 'length';
  /** Linear only: center the pattern on the original instance — the flag, or an expression written bare. */
  centered?: boolean | FeatureExprValue;
  /** The repeat axis (circular/rotate); omitted keeps the statement's own. */
  axis?: RepeatEditAxisRef;
  /** The mirror plane; omitted keeps the statement's own. */
  plane?: RepeatEditPlaneRef;
  /** Instance count, original included (circular). */
  count?: ValueExpr;
  /** Circular sweep: total `angle` or per-instance `offset`, in degrees. */
  sweep?: { mode: 'angle' | 'offset'; value: ValueExpr };
  /** Rotate only: rotation angle in degrees. */
  angle?: ValueExpr;
  /** Declarations the dialog's expression fields committed (`myVar = 50`). */
  newVariables?: NewVariable[];
  /** Full replacement target list; omitted keeps the statement's own. */
  targets?: RepeatEditTargetRef[];
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the repeat statement at `edit` in place. */
export async function applyRepeatEdit(
  edit: FeatureEditTarget,
  options: RepeatEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'repeat',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    kind: options.kind,
    directions: options.directions,
    spacingMode: options.spacingMode,
    centered: options.centered,
    axis: options.axis,
    plane: options.plane,
    count: options.count,
    sweep: options.sweep,
    angle: options.angle,
    newVariables: options.newVariables,
    targets: options.targets,
    preview: options.preview,
  }, options.signal);
}

/**
 * One axis slot of an edited copy: keep the statement's own axis text by its
 * position in the parsed `axisTexts`, or re-source it with any create-mode
 * axis shape.
 */
export type CopyEditAxisRef = { kind: 'keep'; sourceIndex: number } | CopyAxisRef;

/**
 * One target of an edited copy, in argument order: an untouched target by
 * its position in the statement's own argument list, or a re-picked solid
 * statement or connector by call site.
 */
export type CopyEditTargetRef =
  | { kind: 'verbatim'; sourceIndex: number }
  | ({ kind: 'feature' | 'connector' } & SketchSourceRef);

/**
 * The repeat an edited "Along a repeat" copy follows: keep the statement's
 * own, or a re-picked `repeat()` statement by call site.
 */
export type CopyEditPatternRef = { kind: 'keep' } | ({ kind: 'repeat' } & SketchSourceRef);

export type CopyEditOptions = EditSessionFields & {
  /** `pattern` follows a repeat — `copy(holes, bolt)`, connectors only. */
  kind: 'linear' | 'circular' | 'pattern';
  /** Pattern only: the repeat the copies follow; omitted keeps the statement's own. */
  pattern?: CopyEditPatternRef;
  /** Linear directions in axis order — each its own axis, count and value. */
  directions?: { axis: CopyEditAxisRef; count: ValueExpr; value: ValueExpr }[];
  /** Linear spacing semantics shared by every direction. */
  spacingMode?: 'offset' | 'length';
  /** Linear only: center the copies on the original instance — the flag, or an expression written bare. */
  centered?: boolean | FeatureExprValue;
  /** The copy axis (circular); omitted keeps the statement's own. */
  axis?: CopyEditAxisRef;
  /** Instance count, original included (circular). */
  count?: ValueExpr;
  /** Circular sweep: total `angle` or per-instance `offset`, in degrees. */
  sweep?: { mode: 'angle' | 'offset'; value: ValueExpr };
  /**
   * Instances to leave out, one index per direction (circular carries a
   * single index each). Like `centered` the dialog owns the option outright:
   * omitted drops whatever skip list the statement had.
   */
  skip?: number[][];
  /** Declarations the dialog's expression fields committed (`myVar = 50`). */
  newVariables?: NewVariable[];
  /** Full replacement target list; omitted keeps the statement's own. */
  targets?: CopyEditTargetRef[];
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the copy statement at `edit` in place. */
export async function applyCopyEdit(
  edit: FeatureEditTarget,
  options: CopyEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'copy',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    kind: options.kind,
    pattern: options.pattern,
    directions: options.directions,
    spacingMode: options.spacingMode,
    centered: options.centered,
    axis: options.axis,
    count: options.count,
    sweep: options.sweep,
    skip: options.skip,
    newVariables: options.newVariables,
    targets: options.targets,
    preview: options.preview,
  }, options.signal);
}

/**
 * One target of an edited mirror, in argument order: an untouched target by
 * its position in the statement's own argument list, or a re-picked solid
 * statement by call site.
 */
export type MirrorEditTargetRef =
  | { kind: 'verbatim'; sourceIndex: number }
  | ({ kind: 'feature' } & SketchSourceRef);

export type MirrorEditOptions = EditSessionFields & {
  /** The mirror plane; `keep` re-emits the statement's own expression. */
  plane: RepeatEditPlaneRef;
  /** How the reflected bodies land: fused (the default), cut, or standalone. */
  op: 'add' | 'remove' | 'new';
  /** Full replacement target list; omitted keeps the statement's own. */
  targets?: MirrorEditTargetRef[];
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the mirror statement at `edit` in place. */
export async function applyMirrorEdit(
  edit: FeatureEditTarget,
  options: MirrorEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'mirror',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    plane: options.plane,
    op: options.op,
    targets: options.targets,
    preview: options.preview,
  }, options.signal);
}

/**
 * The axis slot of an edited rotate: keep the statement's own axis text
 * (there is exactly one, so no index rides along), or re-source it with any
 * create-mode axis shape.
 */
export type RotateEditAxisRef = { kind: 'keep' } | RevolveAxisRef;

/**
 * One target of an edited rotate, in argument order: an untouched target by
 * its position in the statement's own argument list, or a re-picked solid
 * statement by call site.
 */
export type RotateEditTargetRef =
  | { kind: 'verbatim'; sourceIndex: number }
  | ({ kind: 'feature' } & SketchSourceRef);

/** The plane slot of an edited split: keep the statement's own text, or any create-mode plane or sketched edge. */
export type SplitEditPlaneRef = { kind: 'keep' } | SplitPlaneRef;

/**
 * The cut of an edited split: omitted (or `plane: {kind: 'keep'}`) keeps the
 * statement's own, whatever it is; `plane` re-sources it as a plane or a
 * sketched edge; `cut` re-picks it as a surface or a curve — faces or
 * edges need `before`. Never both.
 */
export type SplitEditCutRef =
  | { plane?: SplitEditPlaneRef; cut?: undefined }
  | { cut: OperandInputRef[]; plane?: undefined };

/** One solid target of an edited split (the Solid tab): one of the statement's own by its place, or a solid statement re-picked. */
export type SplitEditTargetRef =
  | { kind: 'verbatim'; sourceIndex: number }
  | ({ kind: 'feature' } & SketchSourceRef);

/**
 * The full replacement target list of an edited split, read in the
 * dialog's tab (`mode`, solid when left out); omitted keeps the
 * statement's own. The Solid tab's: kept targets and re-picked solid
 * statements, empty making the split implicit. The Face tab's: kept
 * targets and surface-row picks (a surface by statement, faces by viewport
 * address — those need `before`), at least one. A re-picked statement of
 * the other tab's kind is refused (422).
 */
export type SplitEditTargets =
  | { mode?: 'solid'; targets?: SplitEditTargetRef[] }
  | { mode: 'face'; targets?: OperandEditRef[] };

export type SplitEditOptions = EditSessionFields & SplitEditCutRef & SplitEditTargets & {
  /**
   * The pieces the split keeps — a side, or an expression the statement
   * writes bare in its place; omitted keeps the statement's own. Either
   * way the side is written as the `.keep()` chain, a deprecated
   * `{ keep }` object rewritten, nothing for `both`.
   */
  keep?: SplitKeepSide | FeatureRefValue | FeatureExprValue;
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the split statement at `edit` in place; what the edit leaves out stays as written. */
export async function applySplitEdit(
  edit: FeatureEditTarget,
  options: SplitEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'split',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    plane: options.plane,
    cut: options.cut,
    keep: options.keep,
    mode: options.mode,
    targets: options.targets,
    preview: options.preview,
  }, options.signal);
}

export type RotateEditOptions = EditSessionFields & {
  /** The rotation axis; `keep` re-emits the statement's own expression. */
  axis: RotateEditAxisRef;
  /** The rotation angle in degrees. */
  angle: ValueExpr;
  /** Keep the originals in place — writes the `true` third argument. */
  copy: boolean;
  /** Declarations the dialog's angle field committed (`myVar = 50`). */
  newVariables?: NewVariable[];
  /** Full replacement target list; omitted keeps the statement's own. */
  targets?: RotateEditTargetRef[];
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the rotate statement at `edit` in place. */
export async function applyRotateEdit(
  edit: FeatureEditTarget,
  options: RotateEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'rotate',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    axis: options.axis,
    angle: options.angle,
    copy: options.copy,
    newVariables: options.newVariables,
    targets: options.targets,
    preview: options.preview,
  }, options.signal);
}

/**
 * One target of an edited translate, in argument order: an untouched target
 * by its position in the statement's own argument list, or a re-picked solid
 * statement by call site.
 */
export type TranslateEditTargetRef =
  | { kind: 'verbatim'; sourceIndex: number }
  | ({ kind: 'feature' } & SketchSourceRef);

export type TranslateEditOptions = EditSessionFields & {
  /** The distance along X, Y and Z. */
  translation: Translation;
  /** Keep the originals in place — writes the `true` after the distances. */
  copy: boolean;
  /** Declarations the dialog's distance fields committed (`gap = 20`). */
  newVariables?: NewVariable[];
  /** Full replacement target list; omitted keeps the statement's own. */
  targets?: TranslateEditTargetRef[];
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the translate statement at `edit` in place. */
export async function applyTranslateEdit(
  edit: FeatureEditTarget,
  options: TranslateEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'translate',
    edit,
    expectedStatement: options.expectedStatement,
    translation: options.translation,
    copy: options.copy,
    newVariables: options.newVariables,
    targets: options.targets,
    preview: options.preview,
  }, options.signal);
}

/**
 * One target of an edited boolean, in argument order: an untouched target by
 * its position in the statement's own argument list, or a re-picked solid
 * statement by call site.
 */
export type BooleanEditTargetRef =
  | { kind: 'verbatim'; sourceIndex: number }
  | ({ kind: 'feature' } & SketchSourceRef);

export type BooleanEditOptions = EditSessionFields & {
  /** The callee to write — an edit may rewrite a fuse into a subtract. */
  kind: BooleanKind;
  /** Full replacement target list; omitted keeps the statement's own. */
  targets?: BooleanEditTargetRef[];
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the boolean statement at `edit` in place. */
export async function applyBooleanEdit(
  edit: FeatureEditTarget,
  options: BooleanEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'boolean',
    edit,
    expectedStatement: options.expectedStatement,
    kind: options.kind,
    targets: options.targets,
    preview: options.preview,
  }, options.signal);
}

/**
 * One target of an edited colour's Shape tab, in argument order: an
 * untouched target by its position in the statement's own argument list, or
 * a re-picked solid statement by call site.
 */
export type ColorEditTargetRef =
  | { kind: 'verbatim'; sourceIndex: number }
  | ({ kind: 'feature' } & SketchSourceRef);

export type ColorEditOptions = EditSessionFields & {
  /** The CSS colour to write, or the expression computing it; the dialog owns it outright. */
  value: string | FeatureExprValue;
  /**
   * What replaces the statement's arguments, if anything: the Shape tab's
   * full target list (empty makes the paint implicit), or the Face tab's
   * re-picked faces and/or edited expression. Absent keeps the statement's
   * own arguments.
   */
  paint?:
    | { kind: 'solids'; targets: ColorEditTargetRef[] }
    | { kind: 'faces'; entities?: ApplyFeatureEntity[]; chains?: ApplyFeatureChain[]; selectorOverride?: string };
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the colour statement at `edit` in place. */
export async function applyColorEdit(
  edit: FeatureEditTarget,
  options: ColorEditOptions,
): Promise<ApplyFeatureResponse> {
  const paint = options.paint;
  return postApplyFeature({
    feature: 'color',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    value: options.value,
    ...(paint?.kind === 'solids'
      ? { targets: paint.targets }
      : paint?.kind === 'faces'
        ? { entities: paint.entities, chains: paint.chains, selectorOverride: paint.selectorOverride }
        : {}),
    preview: options.preview,
  }, options.signal);
}

/**
 * One base of an edited plane, in argument order: an untouched base by its
 * position in the statement's own argument list, or any re-sourced
 * create-mode base.
 */
export type PlaneEditBaseRef =
  | { kind: 'verbatim'; sourceIndex: number }
  | PlaneBaseRef;

export type PlaneEditOptions = EditSessionFields & {
  /** `offset`/`edge` take one base; `mid` takes two. */
  type: 'offset' | 'mid' | 'edge';
  /** Normal offset distance; null renders none. Offset type only. */
  offset: ValueExpr | null;
  /** Rotation in degrees around the X/Y/Z axes ({@link axes}); null renders none. */
  rotateX: ValueExpr | null;
  rotateY: ValueExpr | null;
  rotateZ: ValueExpr | null;
  /** The axes the rotations turn around; `local` renders nothing; an expression writes `axes: <expr>`. */
  rotationAxes: PlaneRotationAxes | FeatureRefValue | FeatureExprValue;
  /** Normalized 0–1 position along the edge (edge type only). */
  position: ValueExpr | null;
  /** Full replacement base list; omitted keeps the statement's own. */
  bases?: PlaneEditBaseRef[];
  /** Declarations the dialog's expression fields committed (`myVar = 50`). */
  newVariables?: NewVariable[];
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the plane statement at `edit` in place. */
export async function applyPlaneEdit(
  edit: FeatureEditTarget,
  options: PlaneEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'plane',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    type: options.type,
    offset: options.offset,
    rotateX: options.rotateX,
    rotateY: options.rotateY,
    rotateZ: options.rotateZ,
    rotationAxes: options.rotationAxes,
    position: options.position,
    bases: options.bases,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

/**
 * The text edit dialog's path outcome: `none` drops the statement's path
 * argument (back to plain anchored text), `picked` re-sources it from a
 * picked sketch geometry. Keeping the statement's own path is expressed by
 * omitting the field.
 */
export type TextEditPath = { kind: 'none' } | { kind: 'picked'; shapeId: string };

export type TextEditOptions = TextOptionValues & EditSessionFields & {
  /** Path re-target; omitted keeps the statement's own path argument. */
  path?: TextEditPath;
  /** Declarations the number fields committed (`cap = 12`), written before the statement. */
  newVariables?: NewVariable[];
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the text statement at `edit` in place (no boundary). */
export async function applyTextEdit(
  edit: FeatureEditTarget,
  options: TextEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'text',
    edit,
    expectedStatement: options.expectedStatement,
    text: options.text,
    size: options.size,
    font: options.font,
    weight: options.weight,
    italic: options.italic,
    align: options.align,
    lineSpacing: options.lineSpacing,
    letterSpacing: options.letterSpacing,
    offset: options.offset,
    startAt: options.startAt,
    flip: options.flip,
    path: options.path && { kind: options.path.kind },
    sketchEntities: options.path?.kind === 'picked' ? [{ shapeId: options.path.shapeId }] : undefined,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

/**
 * Synthesize (and, unless `preview` is set, insert) a `text("…", path)`
 * statement following the picked sketch geometry: the server binds the
 * picked edge's producing statement to a variable and writes the statement —
 * with the dialog's option chains — into the sketch body.
 */
export async function applyTextToPath(
  shapeId: string,
  options: TextOptionValues & { newVariables?: NewVariable[] },
  extras: { preview?: boolean; signal?: AbortSignal } = {},
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'text',
    sketchEntities: [{ shapeId }],
    text: options.text,
    size: options.size,
    font: options.font,
    weight: options.weight,
    italic: options.italic,
    align: options.align,
    lineSpacing: options.lineSpacing,
    letterSpacing: options.letterSpacing,
    offset: options.offset,
    startAt: options.startAt,
    flip: options.flip,
    newVariables: options.newVariables,
    preview: extras.preview,
  }, extras.signal);
}

export type ValueFeatureEditOptions = EditSessionFields & {
  value: ValueExpr;
  /** Edited selector argument list; omitted keeps the statement's verbatim. */
  selectorOverride?: string;
  /** Shell only: rewrites the `.join('<type>')` chain; 'arc' writes none; an expression writes `.join(<expr>)`. */
  joinType?: ShellJoinType | FeatureRefValue | FeatureExprValue;
  /** Chamfer only: second value slot; null returns to the equal-distance form. */
  distance2?: ValueExpr | null;
  /** Chamfer only: `distance2` is an angle in degrees. */
  isAngle?: boolean;
  /** Declarations the dialog's expression fields committed (`myVar = 50`). */
  newVariables?: NewVariable[];
  /** Re-picked selection; omitted keeps the statement's own args. */
  entities?: ApplyFeatureEntity[];
  chains?: ApplyFeatureChain[];
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the shell/fillet/chamfer statement at `edit` in place. */
export async function applyValueFeatureEdit(
  feature: 'shell' | 'fillet' | 'chamfer',
  edit: FeatureEditTarget,
  options: ValueFeatureEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature,
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    value: options.value,
    selectorOverride: options.selectorOverride,
    joinType: options.joinType,
    distance2: options.distance2,
    isAngle: options.isAngle,
    newVariables: options.newVariables,
    entities: options.entities,
    chains: options.chains,
    preview: options.preview,
  }, options.signal);
}

/**
 * The callees the name lookup finds a statement by — the `/sketch-names`
 * endpoint's vocabulary. `'any'` takes the statement at the line whatever
 * its callee.
 */
const NAME_LOOKUP_CALLEES = ['sketch', 'plane', 'axis', 'helix', 'offset', 'repeat', 'any'] as const;

export type NameLookupCallee = typeof NAME_LOOKUP_CALLEES[number];

/** Whether the name lookup can find a statement of this callee. */
export function isNameLookupCallee(callee: string | undefined): callee is NameLookupCallee {
  return (NAME_LOOKUP_CALLEES as readonly string[]).includes(callee ?? '');
}

/**
 * Variable names of the sketch (or plane) statements at the given source
 * lines (dialog labels). Unbound or unresolvable lines come back null;
 * failures degrade to all-null — the labels are cosmetic.
 */
export async function fetchSketchNames(
  lines: number[],
  callee: NameLookupCallee = 'sketch',
): Promise<(string | null)[]> {
  try {
    const res = await engineFetch('api/sketch-names', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ lines, callee }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || !Array.isArray(body?.names)) {
      return lines.map(() => null);
    }
    return body.names;
  } catch {
    return lines.map(() => null);
  }
}

/**
 * The timeline's active part, attached to every /api/apply-feature payload.
 * The server forwards it into the creates that can be built from sketches,
 * planes and axes alone, and lands those inside the part's callback body
 * whenever no input pins them elsewhere — the pick-less sketch, a standard
 * plane or helix, an extrude of a sketch drawn before the part. Picked
 * geometry and solid targets insert in their own scope regardless, so the
 * extra field is inert there.
 */
let activePartProvider: (() => SourceLocation | null) | null = null;

export function setActivePartProvider(provider: () => SourceLocation | null): void {
  activePartProvider = provider;
}

/** Shared POST for /api/apply-feature: failure bodies surface their reason. */
async function postApplyFeature(
  payload: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<ApplyFeatureResponse> {
  const activePart = payload.activePart === undefined ? activePartProvider?.() ?? null : null;
  const requestBody = activePart ? { ...payload, activePart } : payload;
  try {
    const res = await engineFetch('api/apply-feature', {
      method: 'POST',
      headers: JSON_HEADERS,
      signal,
      body: JSON.stringify(requestBody),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      return { success: false, reason: body?.reason ?? body?.error ?? `Request failed (${res.status})` };
    }
    return body ?? { success: false, reason: 'Empty server response' };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    return { success: false, reason: 'Could not reach the FluidCAD server' };
  }
}

/**
 * `sibling` = the producing feature's other classified buckets ("Select
 * other"); `loop` = a rim loop, a face's loop an edge lies on, or a face's
 * connected faces of its kind — kept as a chain like `tangent`.
 */
export type SelectionGroupKind = 'tangent' | 'classified' | 'same-type' | 'equal' | 'sibling' | 'loop';

/** One right-click multi-select option: what it's called and what it selects. */
export type SelectionGroup = {
  kind: SelectionGroupKind;
  label: string;
  members: ApplyFeatureEntity[];
};

/** Expand a picked edge/face to its tangent chain on the owning solid. */
export async function expandTangents(
  entity: ApplyFeatureEntity,
  before?: SelectionBoundaryRef,
): Promise<{ members: ApplyFeatureEntity[] } | { error: string }> {
  return selectionQuery('api/selection/expand-tangents', entity, before);
}

/** Expand a picked edge/face to its whole classified bucket. */
export async function expandBucket(
  entity: ApplyFeatureEntity,
  before?: SelectionBoundaryRef,
): Promise<{ members: ApplyFeatureEntity[] } | { error: string }> {
  return selectionQuery('api/selection/expand-bucket', entity, before);
}

/**
 * Whether a picked edge is on a surface's open rim, and the rim loop that
 * holds it when it is (seed included); `members` is empty when `rim` is
 * false — a solid's edge, a surface's interior edge, a face.
 */
export async function expandLoop(
  entity: ApplyFeatureEntity,
  before?: SelectionBoundaryRef,
): Promise<{ rim: boolean; members: ApplyFeatureEntity[] } | { error: string }> {
  return selectionQuery('api/selection/expand-loop', entity, before);
}

/** Every multi-select group a pick can expand to (the right-click menu). */
export async function fetchSelectionGroups(
  entity: ApplyFeatureEntity,
  before?: SelectionBoundaryRef,
): Promise<{ groups: SelectionGroup[] } | { error: string }> {
  return selectionQuery('api/selection/groups', entity, before);
}

async function selectionQuery<T>(
  endpoint: string,
  entity: ApplyFeatureEntity,
  before?: SelectionBoundaryRef,
): Promise<T | { error: string }> {
  try {
    const res = await engineFetch(endpoint, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ entity, before }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      return { error: body?.error ?? `Request failed (${res.status})` };
    }
    return (body as T) ?? { error: 'Empty server response' };
  } catch {
    return { error: 'Could not reach the FluidCAD server' };
  }
}

/** UI mirror of the server's PickExplanation — only the fields the UI reads. */
export type ExplainedPick = {
  attributed: boolean;
  error?: string;
  expression?: string;
  /**
   * SceneObjectRender.id of the feature that CREATED the picked sub-entity
   * when no bucket attributes it (fillet/chamfer/draft surfaces, faces those
   * ops reshaped). Unset when `producer` is present.
   */
  creatorId?: string;
  /** SceneObjectRender.id of the statement owning the picked solid. */
  solidOwnerId?: string;
  producer?: {
    featureType: string;
    featureName: string;
    /** SceneObjectRender.id of the feature whose bucket claimed the pick. */
    featureId: string;
  };
};

export function explainSelection(
  entities: ApplyFeatureEntity[],
  signal?: AbortSignal,
  before?: SelectionBoundaryRef,
): Promise<{ picks: ExplainedPick[] } | null> {
  return postJson('api/selection/explain', { entities, before }, signal);
}

export function getMaterials(): Promise<Material[] | null> {
  return getJson('api/materials');
}

// ---------------------------------------------------------------------------
// Timeline actions (fire-and-forget)
// ---------------------------------------------------------------------------

export function recompute(): void {
  postFireAndForget('api/recompute');
}

export function rollback(index: number, scope?: 'part'): void {
  postFireAndForget('api/rollback', scope ? { index, scope } : { index });
}

export function addBreakpoint(sourceLocation: SourceLocationParam): void {
  postFireAndForget('api/add-breakpoint', { sourceLocation });
}

/**
 * What the acknowledged edit-feature pause reports: whether the buffer
 * changed (a stop already sat after the statement otherwise — then no
 * render follows) and the render version current when it was acknowledged
 * (the render the change triggers is a newer one — see `RenderVersions`).
 */
export type PauseAfterResult = { changed: boolean; renderVersion: number };

/**
 * `liftActive`: an open edit dialog holds the build on the active stop and
 * this gesture replaces that dialog — take its stop out in the same edit,
 * so the hand-off is one render. The dialog then closes with `handoff`
 * (see `EditSession.end`) instead of lifting the stop itself.
 */
export type PauseAfterOptions = { liftActive?: boolean };

/**
 * Pause the build after the statement at `sourceLocation`, keeping the
 * document's other stops — the edit-feature gesture's breakpoint, as an
 * acknowledged edit. Null when the edit was refused or no host answered;
 * the caller then proceeds as it did without the ack.
 */
export async function pauseAfterStatement(
  sourceLocation: SourceLocationParam,
  options: PauseAfterOptions = {},
): Promise<PauseAfterResult | null> {
  const answer = await postJson<{ success?: boolean; changed?: boolean; renderVersion?: number }>(
    'api/pause-after', { sourceLocation, ...(options.liftActive ? { liftActive: true } : {}) });
  if (!answer || answer.success !== true) {
    return null;
  }
  return { changed: answer.changed === true, renderVersion: answer.renderVersion ?? 0 };
}

/**
 * Which existing `breakpoint();` statements a timeline breakpoint edit takes
 * out: the one the build is paused on (`active`), or every one (`all`).
 */
export type BreakpointRemoval = 'active' | 'all';

/**
 * Move the document's breakpoint before a statement (`before`), or add none
 * and only remove. One acknowledged source edit. A move takes out every
 * other stop — the history bar holds a single breakpoint; several only come
 * from editing a feature — and `before: null` continues to the end of history.
 */
export function moveTimelineBreakpoint(
  filePath: string,
  before: { line: number; column: number } | null,
  remove: BreakpointRemoval = 'all',
): Promise<SetUnitResult> {
  return postAcked('api/timeline-breakpoint', { filePath, before, remove });
}

/**
 * Continue from the breakpoint the build is paused on: lift that one
 * `breakpoint();` — the one a double-click placed, or the user's own — and
 * no other, so the build runs on to the next stop the file holds, or to
 * its tip. A server that can't do the acknowledged edit (an older one, or
 * no edit dispatcher) falls back to clearing every breakpoint, which is
 * what Continue always used to do.
 */
export function continueBreakpoint(): void {
  void postAcked('api/timeline-breakpoint', { before: null, remove: 'active' }).then((result) => {
    if (!result.success) {
      clearBreakpoints();
    }
  });
}

/**
 * Remove the statement at `sourceLocation`. `row`: the assembly-view row
 * the delete comes from (an instance's, occurrence's, mate's or relation's
 * id) — the server refuses an engine-owned one (G8).
 */
export function removeFeature(sourceLocation: SourceLocationParam, row?: string): void {
  postFireAndForget('api/remove-feature', { sourceLocation, ...(row ? { row } : {}) });
}

export type RemoveFeatureDependent = { name: string; line: number };

export type RemoveFeaturePreview = {
  success: boolean;
  reason?: string;
  /** Statements the removal would also delete, in source order. */
  dependents?: RemoveFeatureDependent[];
  /** Connectors of the removed holes that nothing else reads — they go along, without breaking anything. */
  connectors?: RemoveFeatureDependent[];
};

export type RemoveFeatureResult = { success: boolean; reason?: string };

/**
 * Analyze what removing the feature at `sourceLocation` would take along —
 * every later statement that references it, recursively, and the connectors
 * a removed hole leaves without a reader. Nothing is edited.
 */
export async function previewRemoveFeature(sourceLocation: SourceLocationParam): Promise<RemoveFeaturePreview> {
  try {
    const res = await engineFetch('api/remove-feature', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ sourceLocation, dryRun: true }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || body?.success !== true) {
      return { success: false, reason: body?.reason ?? `HTTP ${res.status}` };
    }
    return {
      success: true,
      dependents: Array.isArray(body.dependents) ? body.dependents : [],
      connectors: Array.isArray(body.connectors) ? body.connectors : [],
    };
  } catch (err: any) {
    return { success: false, reason: err?.message || String(err) };
  }
}

/** Remove the feature at `sourceLocation` together with everything that references it and the connectors it orphans. */
export async function removeFeatureCascade(sourceLocation: SourceLocationParam): Promise<RemoveFeatureResult> {
  try {
    const res = await engineFetch('api/remove-feature', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ sourceLocation, cascade: true }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || body?.success !== true) {
      return { success: false, reason: body?.reason ?? `HTTP ${res.status}` };
    }
    return { success: true };
  } catch (err: any) {
    return { success: false, reason: err?.message || String(err) };
  }
}

/** Set (or, with null/empty, clear) the feature's chained `.name('…')`. */
export function renameFeature(sourceLocation: SourceLocationParam, name: string | null): void {
  postFireAndForget('api/rename-feature', { sourceLocation, name });
}

/**
 * Add (`closed: true`) or remove the `.close()` chain on a sketch statement —
 * the Finish Sketch button and the reopen-for-edit gesture. Acked: the
 * server answers once the editor host has applied the transform, so a
 * caller can place or clear a breakpoint afterwards without the two edits
 * racing on the host's buffer.
 */
export function setSketchClosed(sourceLocation: SourceLocationParam, closed: boolean): Promise<SetUnitResult> {
  return postAcked('api/set-sketch-closed', { sourceLocation, closed });
}

/**
 * The `image()` record the sketch Image tool commits: the path relative to
 * the model file and the options it holds (`width` and/or `height`
 * required; a default-valued `at` / `angle` is left out of the written
 * statement by the server).
 */
export type SketchImageEdit = {
  src: string;
  width?: number;
  height?: number;
  at?: [number, number];
  angle?: number;
  opacity?: number;
};

/**
 * Write a new `image(…)` statement into the body of the sketch at
 * `sketch` — the sketch toolbar's Image tool. Acked like
 * {@link setSketchClosed}: resolves once the host applied the edit, so the
 * tool closes on the re-render that shows the picture from code.
 */
export function addSketchImage(sketch: SourceLocationParam, image: SketchImageEdit): Promise<SetUnitResult> {
  return postAcked('api/sketch-image', { sketch, image });
}

/**
 * Rewrite the `image(…)` statement at `target` — the Image tool re-opened
 * on a picture from its timeline row (the row's own Remove deletes it).
 * Acked like {@link addSketchImage}.
 */
export function setSketchImage(target: SourceLocationParam, image: SketchImageEdit): Promise<SetUnitResult> {
  return postAcked('api/sketch-image', { target, image });
}

/**
 * Set (or, with null, remove) the `.material('id')` chain on the `part(...)`
 * statement at `sourceLocation` — the timeline row menu's Set material….
 * Acked like {@link setSketchClosed}: resolves once the host applied the
 * edit, so the re-render that refreshes the row follows.
 */
export function setPartMaterial(sourceLocation: SourceLocationParam, material: string | null): Promise<SetUnitResult> {
  return postAcked('api/set-part-material', { sourceLocation, material });
}

/**
 * Set (or, with null, remove) the `.appearance('id')` chain on the
 * `part(...)` statement at `sourceLocation` — the timeline row menu's Set
 * appearance…. Acked like {@link setPartMaterial}.
 */
export function setPartAppearance(sourceLocation: SourceLocationParam, appearance: string | null): Promise<SetUnitResult> {
  return postAcked('api/set-part-appearance', { sourceLocation, appearance });
}

/**
 * Rename the `part(...)` statement at `sourceLocation` — the timeline row
 * menu's Rename on a part: the name `part('…', …)` takes, the variable the
 * part is bound to (named after the new name), and every read of it, in the
 * files that import the part too. Acked like {@link setSketchClosed}.
 */
export function renamePart(sourceLocation: SourceLocationParam, name: string): Promise<SetUnitResult> {
  return postAcked('api/rename-part', { sourceLocation, name });
}

export function clearBreakpoints(): void {
  postFireAndForget('api/clear-breakpoints');
}

/**
 * Jump the editor to a source line.
 *
 * `revealEditor: false` marks a passive navigation — a timeline row click or
 * a sketch constraint badge click, which is about the scene, not the code. The in-page editor then moves its
 * caret only when the pane is already visible and stays shut otherwise;
 * hosts whose editor is the whole window jump regardless.
 */
export function gotoSource(
  sourceLocation: SourceLocationParam,
  opts: { revealEditor?: boolean } = {},
): void {
  postFireAndForget('api/code/goto-source', { ...sourceLocation, revealEditor: opts.revealEditor !== false });
}

// ---------------------------------------------------------------------------
// Editor history (acked — the server relays to the attached editor's native
// undo stack and answers with the editor's real outcome)
// ---------------------------------------------------------------------------

export type EditorHistoryResult = { success: boolean; reason?: string };

async function postEditorHistory(action: 'undo' | 'redo', filePath: string): Promise<EditorHistoryResult> {
  try {
    const res = await engineFetch(`api/editor/${action}`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ filePath }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || body?.success !== true) {
      return { success: false, reason: body?.reason ?? `HTTP ${res.status}` };
    }
    return { success: true };
  } catch (err: any) {
    return { success: false, reason: err?.message || String(err) };
  }
}

export function editorUndo(filePath: string): Promise<EditorHistoryResult> {
  return postEditorHistory('undo', filePath);
}

export function editorRedo(filePath: string): Promise<EditorHistoryResult> {
  return postEditorHistory('redo', filePath);
}

// ---------------------------------------------------------------------------
// Document unit (the unit chip's dropup). Neither call touches a number —
// a document's numbers ARE its unit; only the declaration changes.
// ---------------------------------------------------------------------------

export type SetUnitResult = { success: boolean; reason?: string };

async function postAcked(url: string, body: unknown): Promise<SetUnitResult> {
  try {
    const res = await engineFetch(url, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body) });
    const answer = await res.json().catch(() => null);
    if (!res.ok || answer?.success !== true) {
      return { success: false, reason: answer?.reason ?? answer?.error ?? `HTTP ${res.status}` };
    }
    return { success: true };
  } catch (err: any) {
    return { success: false, reason: err?.message || String(err) };
  }
}

/**
 * Make a part file declare `unit('…')`. The server relays to the editor
 * host, which rewrites its live buffer and re-renders — so success here
 * means "dispatched"; the new unit shows up with the next scene-rendered.
 */
export function setDocumentUnit(filePath: string, unit: LengthUnit | null): Promise<SetUnitResult> {
  return postAcked('api/set-unit', { filePath, unit });
}

/** Write the project unit into `fluidcad.json` and recompute the current file. */
export function setProjectUnit(unit: LengthUnit): Promise<SetUnitResult> {
  return postAcked('api/project/unit', { unit });
}

// ---------------------------------------------------------------------------
// Project materials (the Manage materials… dialog): the `materials` map of
// `fluidcad.json`, written whole.
// ---------------------------------------------------------------------------

export type DensityUnit = 'g/cm³' | 'kg/m³' | 'g/mm³' | 'lbs/in³';

export const DENSITY_UNITS: readonly DensityUnit[] = ['g/cm³', 'kg/m³', 'g/mm³', 'lbs/in³'];

/** One custom material — a `fluidcad.json` entry or a Settings → Materials one; `densityUnit` defaults to g/cm³. */
export type ProjectMaterial = {
  name: string;
  density: number;
  densityUnit?: DensityUnit;
};

/** A `materials` map, keyed by the id `part(...).material(id)` refers to. */
export type ProjectMaterials = Record<string, ProjectMaterial>;

// ---------------------------------------------------------------------------
// Timeline move-to-part (acked — a dry-run analyzes dependencies against the
// server's copy and answers the companion set without touching the buffer;
// the real call rides the edit dispatcher round trip with the editor)
// ---------------------------------------------------------------------------

export type MoveToPartResult = {
  success: boolean;
  reason?: string;
  /** Statements the move must also include (the "Also moves: …" confirm). */
  needs?: { name: string; line: number }[];
};

export async function moveToPart(
  filePath: string,
  lines: number[],
  part: { line: number; column: number },
  opts: { dryRun?: boolean } = {},
): Promise<MoveToPartResult> {
  try {
    const res = await engineFetch('api/move-to-part', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ filePath, lines, part, ...(opts.dryRun ? { dryRun: true } : {}) }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || body?.success !== true) {
      return {
        success: false,
        reason: body?.reason ?? `HTTP ${res.status}`,
        ...(Array.isArray(body?.needs) ? { needs: body.needs } : {}),
      };
    }
    return { success: true };
  } catch (err: any) {
    return { success: false, reason: err?.message || String(err) };
  }
}

// ---------------------------------------------------------------------------
// File operations
// ---------------------------------------------------------------------------

export async function importFile(fileName: string, data: string): Promise<ImportResult> {
  // The timeline's active part rides along as it does on an apply: the
  // load() the import writes lands in that part's body.
  const part = activePartProvider?.() ?? null;
  // A failed import carries the engine's message in the error body; only a
  // request that never reached the server is a network error.
  try {
    const res = await engineFetch('api/import-file', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify(part ? { fileName, data, part } : { fileName, data }),
    });
    const body = (await res.json().catch(() => null)) as ImportResult | null;
    if (!res.ok || !body) {
      return { success: false, error: body?.error ?? `Request failed (${res.status})` };
    }
    return body;
  } catch (err: any) {
    return { success: false, error: err?.message || 'Network error' };
  }
}

export async function exportShapes(body: ExportRequestBody): Promise<ExportResult> {
  const res = await engineFetch('api/export', {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.error || 'Export failed');
  }
  return { blob: await res.blob(), warnings: parseExportWarnings(res.headers.get(EXPORT_WARNINGS_HEADER)) };
}

// ---------------------------------------------------------------------------
// Flat pattern (sheet metal step 15)
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// Outputs: the files the engine writes from a rendered scene, such as a sheet
// metal part's flat pattern (docs/workspace-panels-plan.md §2.7)
// ---------------------------------------------------------------------------

/** The kinds of scene an output writes from. */
export type OutputScene = 'part' | 'assembly';

/**
 * A layer table option of an output, as `GET /api/outputs` lists it: the
 * default rows, each with what the table calls its kind of line, and the
 * line types a row can take. A request sets it as changes to the rows by
 * kind (`{ "bend-up": { "color": 5 } }`), which the server lays over the
 * table the project saved, cell by cell.
 */
export type OutputLayerTableOption = {
  type: 'layer-table';
  label: string;
  description?: string;
  rows: { kind: string; name: string; color: number; lineType: string; export: boolean; label: string }[];
  lineTypes: string[];
  /** The formats it applies to, when not all. */
  formats?: string[];
};

/** A typed-in option of an output: a value as a feature declares one, and the formats it applies to when not all. */
export type OutputValueOption = FeatureScalarParam & { formats?: string[] };

export type OutputOption = OutputValueOption | OutputLayerTableOption;

/**
 * An output as `GET /api/outputs` lists it (the engine's `OutputSnapshot`):
 * what the Export dialog offers under each format it writes, with a form of
 * its options. `from` is the provider it writes from, absent for one that
 * writes from its input alone; `input` says it takes the data a workspace
 * hands it; `options` are in the order a dialog lists them.
 */
export type OutputSnapshot = {
  id: string;
  title: string;
  description?: string;
  formats: string[];
  from?: string;
  /** `true` for an output that takes the data a request hands it (`outputs.open { id, input }`). */
  input?: true;
  options: Record<string, OutputOption>;
  scenes: OutputScene[];
  /** The package that registers it (`@acme/nest`); absent for FluidCAD's own. */
  package?: string;
};

/**
 * The body of an output export (`POST /api/export`): which output, the
 * format, its arguments and options by name, which the engine checks, and
 * the data a workspace handed an output that takes input (`input`, plain
 * JSON of at most 1 MiB). An option left out is the output's default; a
 * layer table is sent as changes, laid over the project's saved table.
 */
export type OutputExportRequestBody = {
  output: string;
  format: string;
  args?: Record<string, unknown>;
  options?: Record<string, unknown>;
  input?: unknown;
};

/**
 * What an output export answers: the file and what the server had to say
 * about it, the name the server gave it (null when it sent none), and what
 * the output says about what it wrote (`info`: the part a flat pattern
 * unfolded, `{ part }`).
 */
export type OutputExportResult = ExportResult & { fileName: string | null; info: Record<string, unknown> };

/** The response header an output export's `info` travels in: a URI-encoded JSON object. */
const OUTPUT_INFO_HEADER = 'X-FluidCAD-Output-Info';

/**
 * Every output the engine writes (`GET /api/outputs`), the same whatever the
 * scene. Empty for an engine that predates outputs, whose server still
 * writes the flat pattern; null when the server cannot say (out of reach, or
 * a server without the route).
 */
export async function listOutputs(): Promise<OutputSnapshot[] | null> {
  try {
    const res = await engineFetch('api/outputs');
    if (!res.ok) {
      return null;
    }
    const body = await res.json().catch(() => null);
    return Array.isArray(body?.outputs) ? body.outputs : null;
  } catch {
    return null;
  }
}

/** One file of an output, written from the scene on screen; throws with the server's reason. */
export async function exportOutput(body: OutputExportRequestBody): Promise<OutputExportResult> {
  const res = await engineFetch('api/export', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body) });
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(err?.error || 'Export failed');
  }
  const disposition = res.headers.get('Content-Disposition') ?? '';
  return {
    blob: await res.blob(),
    warnings: parseExportWarnings(res.headers.get(EXPORT_WARNINGS_HEADER)),
    fileName: /filename="([^"]+)"/.exec(disposition)?.[1] ?? null,
    info: parseOutputInfo(res.headers.get(OUTPUT_INFO_HEADER)),
  };
}

/** What an output said about its file; nothing when the header is absent or is not the object it should be. */
export function parseOutputInfo(header: string | null): Record<string, unknown> {
  if (!header) {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(decodeURIComponent(header));
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

/**
 * The Part tool: append an empty `part('Part N', () => {})` statement to the
 * current part file — the server allocates the name past every part already
 * in the file.
 */
export async function createNewPart(): Promise<{ success: boolean; reason?: string }> {
  try {
    const res = await engineFetch('api/part/new', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({}) });
    const parsed = await res.json().catch(() => null);
    if (!res.ok) {
      return { success: false, reason: parsed?.reason ?? parsed?.error ?? `Request failed (${res.status})` };
    }
    return parsed ?? { success: false, reason: 'Empty server response' };
  } catch {
    return { success: false, reason: 'Could not reach the FluidCAD server' };
  }
}

// ---------------------------------------------------------------------------
// Parameter declarations — the panel editing `param()` calls in the source
// ---------------------------------------------------------------------------

/** The control types a parameter's declaration can name. */
export type ParamType = 'number' | 'slider' | 'text' | 'select' | 'checkbox' | 'color';

export type ParamSelectOption = { label: string; value: string | number };

/** One `param()` declaration as the editor dialog wants it written. */
export type ParamSpec = {
  label: string;
  /**
   * The exported identifier, for a declaration in a `*.params.js` file —
   * what the import names and what expressions type. A part or assembly
   * parameter's variable is derived from the label server-side instead.
   */
  name?: string;
  defaultValue: string | number | boolean | (string | number)[];
  type: ParamType;
  description?: string;
  group?: string;
  min?: number;
  max?: number;
  step?: number;
  options?: ParamSelectOption[];
  multi?: boolean;
  multiControlType?: 'select' | 'checkboxes' | 'chips';
};

/** How much of one file reads a declaration: the count and the first few 1-indexed lines. */
export type UsageFileSummary = { filePath: string; count: number; lines: number[] };

/** What deleting a declaration does to the model, by file. */
export type DeletionPlan = {
  /** The source text that stands in for every read, or null when the declaration has no value to inline. */
  value: string | null;
  /** Reads the value replaces. */
  replaced: UsageFileSummary[];
  /** `insert()` overrides that are dropped — the instance falls back to the default. */
  dropped: UsageFileSummary[];
  /** Reads the value cannot replace; the server refuses the delete while any remain. */
  blocked: UsageFileSummary[];
  /**
   * `configurations()` cells that are dropped — one per row that sets the
   * label; the row falls back to the default. Absent on a server predating
   * configurations.
   */
  configurations?: UsageFileSummary[];
};

/**
 * The part of a usage answer parameters and properties share: the value a
 * delete puts in place of the reads, every file that reads the
 * declaration, and the delete's plan. Absent on a server predating it.
 */
export type DeclarationUsageReport = {
  value?: string | null;
  portable?: boolean;
  usages?: UsageFileSummary[];
  deletion?: DeletionPlan;
};

/** What editing or deleting a parameter would do — see `GET /api/params/usage`. */
export type ParamUsage = DeclarationUsageReport & {
  label: string;
  variable: string | null;
  references: number;
  referenceLines: number[];
  editable: boolean;
  reason?: string;
};

export type ParamEditResponse = { success: boolean; reason?: string };

/** Shared POST for the declaration edits: failure bodies surface their reason. */
async function postParamEdit(url: string, body: unknown): Promise<ParamEditResponse> {
  try {
    const res = await engineFetch(url, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body) });
    const parsed = await res.json().catch(() => null);
    if (!res.ok) {
      return { success: false, reason: parsed?.reason ?? parsed?.error ?? `Request failed (${res.status})` };
    }
    return parsed ?? { success: false, reason: 'Empty server response' };
  } catch {
    return { success: false, reason: 'Could not reach the FluidCAD server' };
  }
}

/** A `/api/configurations/*` row edit's answer: the table as the next render will carry it, or the refusal. */
export type ConfigurationEditResult = { success: boolean; reason?: string; configurations?: UIConfigurations };

/**
 * Add a row to the current file's `configurations()` tables (creating a
 * statement in a body that has none) and select it. Without `values` the
 * server writes every parameter whose current value differs from its
 * literal — the active row's cells, plus any session tweaks — each part's
 * into its own table. `values` keys a cell by its parameter's row key
 * (`paramRowKey`: part + label). `part` is the `part()` statement a row
 * with no cell at all goes into — the Part band's part; the file's only body
 * without it.
 */
export function addConfiguration(
  name: string,
  values?: Record<string, CatalogParamValue>,
  part?: SourceLocation | null,
): Promise<ConfigurationEditResult> {
  return postParamEdit('api/configurations/add', {
    name,
    ...(values ? { values } : {}),
    ...(part ? { part } : {}),
  });
}

/**
 * The Parameters panel's committed value, written into the source where the
 * configuration on screen keeps it (`POST /api/params/value`): the active
 * row's cell, or on Default the `param()` literal. `body` names the part
 * (or assembly) that declares `label`; `configuration` is the row the panel
 * shows, which the server refuses to write past when its session moved on.
 * `value: null` clears the row's cell, so the parameter inherits its
 * literal again. Resolves once the edit landed; the re-render follows on
 * the scene stream.
 */
export function writeParamValue(
  label: string,
  value: unknown,
  body?: string,
  configuration?: string,
): Promise<ConfigurationEditResult> {
  return postParamEdit('api/params/value', {
    label,
    value,
    ...(body !== undefined ? { body } : {}),
    ...(configuration !== undefined ? { configuration } : {}),
  });
}

/** Rename a row; the session's active name follows when it was the one renamed. */
export function renameConfiguration(from: string, to: string): Promise<ConfigurationEditResult> {
  return postParamEdit('api/configurations/rename', { from, to });
}

/** Remove a row; when it was the active one, the session goes back to Default. */
export function removeConfiguration(name: string): Promise<ConfigurationEditResult> {
  return postParamEdit('api/configurations/remove', { name });
}

/**
 * One cell of the `configurations()` table as the source writes it:
 * `literal` for a plain value, only `text` for an expression — which the
 * Manage grid shows read-only.
 */
export type ConfigurationSourceCell = { literal?: CatalogParamValue; text: string };

/**
 * One table as the current file's live code writes it (`GET
 * /api/configurations/table`): a part file has one per `part()` body that
 * declares one, an assembly file one in its `assembly()` body.
 */
export type ConfigurationSourceTable = {
  /**
   * The definition name of the body the table sits in — the parameters'
   * `body` — or null when the source names it with no string literal.
   * Absent from a server predating several tables per file.
   */
  body?: string | null;
  /** 1-based line the statement starts on. */
  line: number;
  /** Row name → label → cell, in source order. */
  rows: Record<string, Record<string, ConfigurationSourceCell>>;
};

/**
 * The Manage grid's commit (`POST /api/configurations/table`): `renames`
 * (from → to) and `removed` name rows as the tables have them now; `rows`
 * maps a row name after the renames to its changed cells, keyed by the
 * parameter's row key (`paramRowKey`: part + label) — a value sets the cell
 * in its part's table, null puts it back to the literal. A row a table
 * lacks is added there; a new row with no cell goes into `part` (the Part band's
 * part's `part()` statement), or the file's only body.
 */
export type ConfigurationTableCommit = {
  rows: Record<string, Record<string, CatalogParamValue | CatalogParamExpr | null>>;
  renames?: Record<string, string>;
  removed?: string[];
  part?: SourceLocation;
};

/** The current file's tables as written, one per body that has one; null when the server cannot say. */
export async function getConfigurationTables(): Promise<ConfigurationSourceTable[] | null> {
  const data = await getJson<{ tables?: ConfigurationSourceTable[]; table?: ConfigurationSourceTable | null }>('api/configurations/table');
  if (!data) {
    return null;
  }
  return data.tables ?? (data.table ? [data.table] : []);
}

/** Commit the grid as one rewrite of the file's tables — one edit, one undo step. */
export function commitConfigurationTable(commit: ConfigurationTableCommit): Promise<ConfigurationEditResult> {
  return postParamEdit('api/configurations/table', commit);
}

/**
 * Which declaration an edit means: its label is the key, and the location it
 * was captured at follows so a model spread over several `.fluid.js` files
 * edits the right one (and a label declared twice still resolves).
 */
export type ParamTarget = { label: string; line?: number; filePath?: string };

/**
 * The variable a parameter binds, every file that reads it, and what a
 * delete would do to those reads — what the dialog warns or refuses with
 * before deleting, and how it learns a declaration is one it cannot rewrite.
 */
export function getParamUsage(target: ParamTarget): Promise<ParamUsage | null> {
  const query: Record<string, string | number> = { label: target.label };
  if (target.line != null) {
    query.line = target.line;
  }
  if (target.filePath) {
    query.filePath = target.filePath;
  }
  return getJson('api/params/usage', query);
}

/**
 * Declare a new parameter at the top of `part`'s callback body (the Add
 * dialog's Part choice — the file the part lives in takes the edit). A
 * parameter requires a part target unless assembly scope is requested; then
 * it lands in the current file's single assembly callback body. The variable it binds is derived from the label server-side —
 * only the file knows what names are free, so a clashing one gets a numeric
 * suffix rather than a refusal.
 *
 * `exposeAsProperty` (part scope only) has the same edit also declare a
 * `property()` named after that variable and valued with it, at the end of
 * the part body — one round trip, one render.
 */
export function addParam(
  param: ParamSpec,
  part: SourceLocation | null,
  scope: 'part' | 'assembly' = 'part',
  exposeAsProperty = false,
): Promise<ParamEditResponse> {
  const body = scope === 'assembly' ? { param, assembly: true } : part
    ? { param, part: { filePath: part.filePath, line: part.line, column: part.column } }
    : { param };
  return postParamEdit('api/params/add', exposeAsProperty && scope === 'part' ? { ...body, exposeAsProperty: true } : body);
}

/**
 * Rewrite the declaration `target` names. A new label renames the variable
 * the model reads after it, and follows both through every file that reads
 * them — the `insert()` overrides keyed by the label included.
 */
export function updateParam(target: ParamTarget, param: ParamSpec): Promise<ParamEditResponse> {
  return postParamEdit('api/params/update', { ...target, param });
}

/**
 * Delete a parameter's declaration. Its default value stands in for every
 * read of the variable and its `insert()` overrides are dropped, in every
 * file; the server refuses when the default cannot replace a read.
 */
export function removeParam(target: ParamTarget): Promise<ParamEditResponse> {
  return postParamEdit('api/params/remove', { ...target });
}

// ---------------------------------------------------------------------------
// Project (global) parameters — the exports of `*.params.js` files
// ---------------------------------------------------------------------------

/** Every params file's exports, as the server's catalog reads them. */
export function getGlobalParams(): Promise<GlobalParamsSnapshot | null> {
  return getJson('api/global-params');
}

/**
 * Write a project parameter's value: the declaration's default literal is
 * the value — there is no per-session override for a global, so this is a
 * source edit of the params file that re-renders the current model.
 */
export function setGlobalParam(file: string, label: string, value: unknown): Promise<ParamEditResponse> {
  return postParamEdit('api/global-params/set', { file, label, value });
}

/**
 * Declare a new project parameter at the top level of the params file at
 * `file` (absolute; a project-relative path is resolved server-side). The
 * file is created when it does not exist yet. `param.name` is the exported
 * identifier.
 */
export function addGlobalParam(file: string, param: ParamSpec): Promise<ParamEditResponse> {
  return postParamEdit('api/params/add', { param, file });
}

// ---------------------------------------------------------------------------
// Property declarations — the panel editing `property()` calls in the source
// ---------------------------------------------------------------------------

/** One `property()` declaration as the editor dialog wants it written: the value is source text. */
export type PropertySpec = {
  /** What the panel shows for the row. */
  label: string;
  /** The identifier the code reads the property by — derived from the label. */
  name: string;
  expression: string;
};

/** Which declaration an edit means — the name is the key; the location disambiguates. */
export type PropertyTarget = { name: string; line?: number; filePath?: string };

/** What the dialog seeds from and warns with — see `GET /api/properties/usage`. */
export type PropertyUsage = DeclarationUsageReport & {
  name: string;
  /** The declaration's label; null when the server could not read it. */
  label?: string | null;
  /** The value argument's source text; null when the server could not read it. */
  expression: string | null;
  variable: string | null;
  references: number;
  referenceLines: number[];
  editable: boolean;
  reason?: string;
};

export function getPropertyUsage(target: PropertyTarget): Promise<PropertyUsage | null> {
  const query: Record<string, string | number> = { name: target.name };
  if (target.line != null) {
    query.line = target.line;
  }
  if (target.filePath) {
    query.filePath = target.filePath;
  }
  return getJson('api/properties/usage', query);
}

/** Declare a new property at the end of `part`'s callback body, in the file the part lives in. */
export function addProperty(property: PropertySpec, part: SourceLocation): Promise<ParamEditResponse> {
  return postParamEdit('api/properties/add', {
    property,
    part: { filePath: part.filePath, line: part.line, column: part.column },
  });
}

/**
 * Rewrite the declaration `target` names. A new name is followed through
 * every `.properties.<name>` read of it, in every file, and renames the
 * variable the declaration binds after it.
 */
export function updateProperty(target: PropertyTarget, property: PropertySpec): Promise<ParamEditResponse> {
  return postParamEdit('api/properties/update', { ...target, property });
}

/**
 * Delete a property's declaration. Its value stands in for every read, in
 * every file; the server refuses when the value cannot replace a read.
 */
export function removeProperty(target: PropertyTarget): Promise<ParamEditResponse> {
  return postParamEdit('api/properties/remove', { ...target });
}

// ---------------------------------------------------------------------------
// Part catalog (assembly Insert dialog)
// ---------------------------------------------------------------------------

export type CatalogFileEntry = {
  /** Project-relative path, for display; `@scope/name/<module>` for a package's file. */
  path: string;
  absPath: string;
  /** The installed package the file belongs to; absent for the project's own. */
  package?: PackageRef;
  /**
   * The unit the file's parts are authored in (its `unit()` statement, else
   * the project unit) — read statically; absent on servers predating units.
   */
  unit?: LengthUnit;
};

/** Values a `param()` can resolve to — what the Insert dialog's form posts. */
export type CatalogParamValue = string | number | boolean | (string | number)[];

/**
 * Verbatim source text an Edit-parameters expression field committed
 * (`width - 160`) — rendered as-is into the `insert()` argument. Tagged,
 * because a plain string is always a string VALUE (quoted on write).
 */
export type CatalogParamExpr = { expr: string };

/**
 * One parameter of a scanned definition — `ParamDefinition` minus its
 * sourceLocation. `currentValue` equals the declared default at scan time:
 * the form prefill and the diff baseline.
 */
export type CatalogParamDef = {
  label: string;
  defaultValue: CatalogParamValue;
  currentValue: CatalogParamValue;
  controlType: string;
  description?: string;
  group?: string;
  min?: number;
  max?: number;
  step?: number;
  options?: { label: string; value: string | number }[];
  multi?: boolean;
  multiControlType?: string;
};

export type CatalogPart = {
  exportName: string;
  /** The `part('name', …)` display name — NOT unique across the project. */
  partName: string;
  kind: 'value' | 'factory';
  /** Id of the part's own container within `objects`. */
  rootId: string;
  /** The part's rendered subtree in scene-rendered wire shape (thumbnail input). */
  objects: SceneObjectRender[];
  /** The definition's `param()` interface — absent on servers predating parameters. */
  params?: CatalogParamDef[];
  /** The definition's `configurations()` rows, in table order — empty or absent without a table. */
  configurations?: CatalogConfiguration[];
} & CatalogGeneratedFields;

/**
 * What a generated definition's catalog entry (`definePart`,
 * `defineAssembly`) carries beside the usual fields: it is listed from its
 * schema, never built — its `objects` and `params` are empty, and its tile
 * shows its icon. Absent on every other entry.
 */
export type CatalogGeneratedFields = {
  definitionKind?: 'generated';
  /** The definition's values by id, its dialog, label, icon and description. */
  schema?: GeneratedSchema;
  /** Where each image the schema declares is served, by the module it resolves against. */
  assetUrls?: GeneratedAssetUrls;
};

/**
 * A generated definition's schema (lib `GeneratedSchema`): the interface an
 * insert takes (`params`, by id — the same declarations a custom feature's
 * metadata has), its dialog (`layout`, `width`, `aside`), its toolbar entry
 * (`label`, `icon`, `description`). Image paths resolve against the
 * definition's module (`icon`, and `layout` and `aside` when `assetBase`
 * says `definition` for them) or the class's (option pictures, the values'
 * asides, a borrowed layout or aside).
 */
export type GeneratedSchema = {
  kind: 'part' | 'assembly';
  definitionKind: 'generated';
  /** The definition's id — what `generated.definition` names on its instances and occurrences. */
  id: string;
  label: string;
  description?: string;
  icon?: string;
  params: Record<string, FeatureScalarParam>;
  layout: FeatureLayoutItem[];
  width?: 'wide' | 'wider';
  aside?: FeatureStaticItem[];
  /** The connectors every insert of a generated part carries; empty for an assembly. */
  connectors: string[];
  /** Which module `layout`'s images, and `aside`'s when there is one, resolve against (`aside` absent: the class's). */
  assetBase: { layout: 'definition' | 'class'; aside?: 'definition' | 'class' };
};

/** Each image a generated schema declares, by the module it resolves against: the path as declared → its URL. */
export type GeneratedAssetUrls = Record<'definition' | 'class', Record<string, string>>;

/**
 * One generated definition the project can insert, as the assembly
 * toolbar's Custom dropdown lists it (`GET /api/part-catalog/generated`).
 */
export type GeneratedCatalogEntry = {
  /** The defining module, absolute — what an insert names. */
  file: string;
  /** Project-relative, or `@scope/name/<module>` for a package's file. */
  path: string;
  exportName: string;
  kind: 'part' | 'assembly';
  schema: GeneratedSchema;
  assetUrls: GeneratedAssetUrls;
  unit: LengthUnit;
  /** The installed package it comes from (a library offer pins on Apply); absent for the project's own. */
  package?: PackageRef;
};

/**
 * Every generated definition the project can insert — its own, its pinned
 * packages', the library's offers — read from their schemas, never built.
 * Null when the server can't answer.
 */
export async function getGeneratedCatalog(signal?: AbortSignal): Promise<GeneratedCatalogEntry[] | null> {
  const data = await getJson<{ entries: GeneratedCatalogEntry[] }>('api/part-catalog/generated', undefined, signal);
  if (!data?.entries) {
    return null;
  }
  await engineImages.load('generated', data.entries.flatMap(generatedImageUrls));
  return data.entries;
}

function generatedImageUrls({ assetUrls }: Pick<CatalogGeneratedFields, 'assetUrls'>): string[] {
  return assetUrls ? [...Object.values(assetUrls.definition), ...Object.values(assetUrls.class)] : [];
}

/**
 * A sub-assembly from a `.assembly.js` file: an exported `assembly()`
 * definition (or a factory returning one) — inserted with the same
 * `insert(name)` / `insert(name())` statement shape parts use.
 */
export type CatalogAssembly = {
  exportName: string;
  kind: 'assembly';
  /**
   * Statement shape: 'value' → `insert(name)`, 'factory' → `insert(name())`.
   * Absent on servers predating assembly() definitions (legacy factories) —
   * fall back to 'factory'.
   */
  exportKind?: 'value' | 'factory';
  /** The assembly('name', …) display name, when the export is a definition. */
  assemblyName?: string;
  /** Warm-start poses; the thumbnail runs the mate solver over them. */
  instances: SerializedAssemblyInstance[];
  mates: SerializedAssemblyMate[];
  /** The assembly's own connectors (mate frames) — absent on servers predating them. */
  connectors?: SerializedAssemblyConnector[];
  /** One rendered subtree per distinct referenced part (connectors included). */
  objects: SceneObjectRender[];
  /** The definition's `param()` interface — absent on servers predating parameters. */
  params?: CatalogParamDef[];
  /** The definition's `configurations()` rows, in table order — empty or absent without a table. */
  configurations?: CatalogConfiguration[];
} & CatalogGeneratedFields;

export type CatalogEntryKind = 'value' | 'factory' | 'assembly';

/** One row of a scanned definition's `configurations()` table: the name `insert(def, name)` takes and the cells it sets. */
export type CatalogConfiguration = { name: string; values: Record<string, CatalogParamValue> };

export type CatalogScanResult = {
  file: string;
  /**
   * The unit every part in the file is in, as the engine resolved it —
   * `insert()` scales a part whose unit differs from the assembly's, so the
   * dialog badges such tiles. Absent on servers predating units.
   */
  unit?: LengthUnit;
  parts: CatalogPart[];
  assemblies: CatalogAssembly[];
  /** Exports that didn't evaluate to a part — benign noise included. */
  errors: { exportName: string | null; message: string }[];
};

/** The project's candidate part files (content mentions `part(`). */
export async function getPartCatalogFiles(
  signal?: AbortSignal,
): Promise<CatalogFileEntry[] | null> {
  const data = await getJson<{ files: CatalogFileEntry[] }>('api/part-catalog/files', undefined, signal);
  return data?.files ?? null;
}

/** Evaluate one candidate file server-side and list its exported parts. */
export async function scanPartCatalogFile(
  absPath: string,
  signal?: AbortSignal,
): Promise<CatalogScanResult | null> {
  const result = await postJson<CatalogScanResult>('api/part-catalog/scan', { file: absPath }, signal);
  if (result) {
    await engineImages.load(`generated:${absPath}`, [...result.parts ?? [], ...result.assemblies ?? []].flatMap(generatedImageUrls));
  }
  return result;
}

/** One entry of the Insert dialog's basket. */
export type CatalogInsertRequest = {
  file: string;
  exportName: string;
  kind: CatalogEntryKind;
  /**
   * The values that differ from the chosen row's (the defaults' without one)
   * — rendered as insert()'s override object.
   */
  params?: Record<string, CatalogParamValue | CatalogParamExpr>;
  /** A row of the definition's `configurations()` table — `insert(def, 'Name', …)`; absent for Default. */
  configuration?: string;
  /** Where the instance goes, in the assembly's unit — written as `.translate(x, y, z)`; absent for the origin. */
  position?: [number, number, number];
};

/**
 * Write `const <name> = insert(<export>, {…})` statements (plus imports)
 * into the current assembly file — the whole basket as ONE edit, so N
 * inserts cost one editor round trip and one re-render. Failure bodies
 * surface their reason — a refusal is shown in the dialog, not swallowed.
 */
export async function insertCatalogParts(
  inserts: CatalogInsertRequest[],
  newVariables?: NewVariable[],
): Promise<{ success: boolean; reason?: string }> {
  try {
    const res = await engineFetch('api/part-catalog/insert', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ inserts, newVariables }),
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
 * Rename an inserted instance or occurrence: its `insert()` statement's
 * `.name('…')` chain, the variable the statement binds — named after the
 * new name — and every read of it, in the other files of the project too.
 * `defaultName` is what the row shows without a `.name()`; renaming to it
 * drops the chain.
 */
export async function renameInstance(
  sourceLocation: { filePath: string; line: number },
  name: string,
  defaultName: string,
  /** The assembly-view row the rename comes from (an instance's or occurrence's id): the server refuses an engine-owned one (G8). */
  row?: string,
): Promise<{ success: boolean; reason?: string }> {
  try {
    const res = await engineFetch('api/rename-instance', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ filePath: sourceLocation.filePath, sourceLine: sourceLocation.line, name, defaultName, ...(row ? { row } : {}) }),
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
 * Set (0 < t ≤ 1) or drop (null, or 0) the `.transparent(t)` call of the
 * `insert()` statement at `sourceLocation` — the parts panel's
 * Transparency…. Acked: a refusal (an expression argument, a statement in
 * another file, an out-of-date line) comes back as the reason.
 */
export async function setInstanceTransparency(
  sourceLocation: { filePath: string; line: number },
  transparency: number | null,
  /** The instance's id — see {@link renameInstance}'s `row`. */
  row?: string,
): Promise<{ success: boolean; reason?: string }> {
  return postAcked('api/set-instance-transparency', {
    filePath: sourceLocation.filePath,
    sourceLine: sourceLocation.line,
    transparency,
    ...(row ? { row } : {}),
  });
}

/**
 * Merge changed parameter values into an inserted instance's/occurrence's
 * `insert()` statement (second argument). `set` carries ONLY the labels the
 * user changed — untouched entries (expressions included) survive verbatim.
 * `unset` labels are REMOVED from the argument (reset to the declared
 * default); the whole argument drops when its last entry goes.
 * `configuration` rewrites the statement's row name — `null` (or
 * `'Default'`) removes it; left out, the name stays as written.
 */
export async function updateInsertParams(
  filePath: string,
  sourceLine: number,
  set: Record<string, CatalogParamValue | CatalogParamExpr>,
  unset: string[] = [],
  newVariables?: NewVariable[],
  configuration?: string | null,
  /** The instance's or occurrence's id — see {@link renameInstance}'s `row`. */
  row?: string,
): Promise<{ success: boolean; reason?: string }> {
  try {
    const res = await engineFetch('api/update-insert-params', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({
        filePath, sourceLine, set, unset, newVariables,
        ...(configuration !== undefined ? { configuration } : {}),
        ...(row ? { row } : {}),
      }),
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

// ---------------------------------------------------------------------------
// Assembly previews (generated parts and assemblies, G4)
// ---------------------------------------------------------------------------

/** A value an insert of a generated definition takes, by id: a literal, or source text written as it is. */
export type InsertValue = CatalogParamValue | CatalogParamExpr;

/** The tier a preview's generated parts build at: `'preview'` while a control moves, `'full'` once it settles. */
export type PreviewDetail = 'preview' | 'full';

/**
 * `POST /api/assembly-preview`: render the assembly on screen with a
 * dialog's insert (`create`) or values edit (`edit`) applied in memory —
 * nothing is written. `token` is the dialog's; `values` by id (for an edit,
 * the changed ones), `unset` the ids an edit resets.
 */
export type AssemblyPreviewBody = {
  token: string;
  filePath: string;
  detail: PreviewDetail;
  values: Record<string, InsertValue>;
  newVariables?: NewVariable[];
} & (
  | { mode: 'create'; definition: { file: string; exportName: string } }
  | { mode: 'edit'; line: number; unset?: string[]; row?: string }
);

/** The phases of one preview answer, in ms (a tenth): what S8 measures. */
export type AssemblyPreviewTimings = {
  totalMs: number;
  queueMs?: number;
  editMs?: number;
  waitMs?: number;
  evaluateMs?: number;
  compareMs?: number;
  renderMs?: number;
  collectMs?: number;
  sendMs?: number;
  payloadBytes?: number;
};

/** The generated-part report a preview answers with (lib `GeneratedRenderReport`), as far as the page reads it. */
export type AssemblyPreviewReport = {
  detail?: PreviewDetail;
  hits?: { kept: number; cached: number };
  misses?: number;
  layoutMs?: number;
  buildMs?: number;
};

/**
 * What a preview request answers. `rendered` / `build-error`: its scene went
 * out (`scene-rendered` with `preview: { token }`); `compile-error`: the
 * previewed code doesn't compile and no scene went out; `superseded`: a
 * newer request or render will speak instead (`ended`: the preview is
 * over); `refused`: the writer would refuse the edit (`status`, `reason`,
 * `code`), or the server could not be reached (`status` 0).
 */
export type AssemblyPreviewAnswer =
  | {
    state: 'rendered' | 'build-error';
    token: string;
    version?: number;
    objectErrors?: { name?: string; message: string }[];
    timings?: AssemblyPreviewTimings;
    generated?: AssemblyPreviewReport | null;
  }
  | { state: 'compile-error'; token: string; compileError?: { message?: string }; timings?: AssemblyPreviewTimings }
  | { state: 'superseded'; token: string; reason: 'newer-request' | 'newer-render' | 'ended' }
  | { state: 'refused'; token: string; status: number; reason: string; code?: string };

/** Ask for a preview render; every failure is an answer (`refused`), never a throw — unless `signal` aborts it. */
export async function postAssemblyPreview(body: AssemblyPreviewBody, signal?: AbortSignal): Promise<AssemblyPreviewAnswer> {
  let res: Response;
  try {
    res = await engineFetch('api/assembly-preview', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body), signal });
  } catch (err) {
    if (signal?.aborted) {
      throw err;
    }
    return { state: 'refused', token: body.token, status: 0, reason: 'Could not reach the FluidCAD server' };
  }
  const answer = await res.json().catch(() => null);
  if (res.ok && answer && typeof answer.state === 'string') {
    return answer as AssemblyPreviewAnswer;
  }
  return {
    state: 'refused',
    token: body.token,
    status: res.status,
    reason: answer?.reason ?? answer?.error ?? `Request failed (${res.status})`,
    ...(typeof answer?.code === 'string' ? { code: answer.code } : {}),
  };
}

/**
 * End the preview `token` shows: the file's own code renders again. Answers
 * the server's state (`inactive` when its scene was no longer showing), or
 * null when the server can't be reached.
 */
export async function endAssemblyPreview(token: string): Promise<{ state: string } | null> {
  return postJson<{ state: string }>('api/assembly-preview/end', { token });
}

/** The writer request a preview's Apply posts — the route and body the preview rendered. */
export type PreviewWriterRequest = {
  route: 'part-catalog/insert' | 'update-insert-params';
  body: Record<string, unknown>;
};

/** Post a preview's writer request (its Apply); a refusal carries the server's sentence. */
export async function postPreviewWriter(writer: PreviewWriterRequest): Promise<{ success: boolean; reason?: string }> {
  try {
    const res = await engineFetch(`api/${writer.route}`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(writer.body) });
    const answer = await res.json().catch(() => null);
    if (!res.ok || answer?.success === false) {
      return { success: false, reason: answer?.reason ?? answer?.error ?? `Request failed (${res.status})` };
    }
    return { success: true };
  } catch {
    return { success: false, reason: 'Could not reach the FluidCAD server' };
  }
}

/**
 * The exact source text of an insert()'s non-literal second-argument entries
 * (`{ Length: 'width - 160' }`) — the Edit-parameters dialog's expression
 * seeds. Null when the statement isn't addressable (cross-file target,
 * out-of-sync line, non-literal argument): the dialog falls back to plain
 * resolved values.
 */
export async function getInsertParamExpressions(
  filePath: string,
  sourceLine: number,
): Promise<Record<string, string> | null> {
  const data = await postJson<{ expressions: Record<string, string> | null }>(
    'api/insert-param-expressions',
    { filePath, sourceLine },
  );
  return data?.expressions ?? null;
}

/** The mate types the assembly solver supports (mirrors the kernel's mate()). */
export type AssemblyMateType =
  | 'fastened' | 'revolute' | 'slider' | 'cylindrical' | 'planar' | 'parallel' | 'pin-slot' | 'tangent';

/**
 * One occurrence level of a nested pick's export chain: `keys` when the
 * sub-assembly already exports the next handle (the key path within its
 * return object), `createFrom` when it doesn't — the handle's `insert()`
 * address in its own file, which the server turns into an export edit (and
 * thereby a key) before writing the mate.
 */
export type AssemblyMateViaEntry =
  | { keys: string[] }
  | { createFrom: { filePath: string; insertLine: number } };

/**
 * One side of a mate statement: the anchor whose `insert()` chain starts on
 * `instanceLine` (its serialized sourceLocation — the instance itself, or
 * with `viaParts` the top-level OCCURRENCE the pick lives under) and the
 * part-owned connector's name. A direct side dereferences as
 * `<binding>.connectors.<connectorName>`; a `viaParts` side reaches through
 * `.parts.<keys...>` export chains, one entry per occurrence level.
 */
export type AssemblyMateConnectorRef = {
  instanceLine: number;
  connectorName: string;
  viaParts?: AssemblyMateViaEntry[];
  /**
   * The anchor is a replica: `instanceLine` is its `replicate()` statement's
   * line and the side lives on its row-th (0-based) copy.
   */
  replicaRow?: number;
  /**
   * The side is a copy of the connector, made by the part's `copy()`
   * statement: the server writes `.connectors.<connectorName>.instance(slot)`.
   */
  slot?: number;
};

/**
 * A mate side picked on the model where no connector stands: the face or
 * edge, and the point of it the hover offered. Apply takes the connector
 * that stands there by then, or makes one — in the part's own file, or, for
 * a part the project cannot edit, declared in the assembly file.
 */
export type AssemblyMatePickedRef = {
  instanceLine: number;
  viaParts?: AssemblyMateViaEntry[];
  replicaRow?: number;
  pick: ApplyFeatureEntity;
  anchor: { kind: 'center' | 'start' | 'end' };
};

/** The mate dialog's option state; no-op values are omitted from the chain. */
export type AssemblyMateOptions = {
  flip?: boolean;
  rotate?: number;
  offset?: [number, number, number] | null;
  limits?: [number, number] | null;
  /** Tangent only: false writes `.noPropagate()`; true/absent writes nothing. */
  propagate?: boolean;
};

/**
 * One side of a tangent mate: the instance address plus EITHER the matched
 * exposure's name or the raw pick the server find-or-creates one from at
 * apply time.
 */
export type AssemblyMateGeometryRef = {
  instanceLine: number;
  exposeName?: string;
  pick?: { shapeId: string; sub: { type: 'face' | 'edge'; index: number } };
  /** The instance is a replica — see AssemblyMateConnectorRef.replicaRow. */
  replicaRow?: number;
};

/**
 * One assembly-connector side: the `connector('name', [x, y, z])` statement
 * starting on `connectorLine` — the server dereferences its binding. With
 * `slot`, one of its copies (`bay.instance(2)`): `connectorLine` stays the
 * seed's statement.
 */
export type AssemblyMateFrameRef = {
  connectorLine: number;
  connectorName: string;
  slot?: number;
};

export type AssemblyMatePayload = {
  type: AssemblyMateType;
  connectorA?: AssemblyMateConnectorRef | AssemblyMatePickedRef;
  connectorB?: AssemblyMateConnectorRef | AssemblyMatePickedRef;
  /** Tangent sides (the per-type side-kind rule is validated server-side). */
  geometryA?: AssemblyMateGeometryRef;
  geometryB?: AssemblyMateGeometryRef;
  /** Assembly-connector sides — lower-pair mates only, at most one of the two. */
  frameA?: AssemblyMateFrameRef;
  frameB?: AssemblyMateFrameRef;
  options?: AssemblyMateOptions;
};

/**
 * Mate-dialog commit: append a fresh `mate()` statement (`create`) or
 * re-render an existing one in place from the dialog's full state (`edit`,
 * addressed by the statement's serialized sourceLocation line). Failure
 * bodies surface their reason (preflight refusal, stale line, ack timeout).
 */
export async function applyAssemblyMate(
  filePath: string,
  spec:
    | { create: AssemblyMatePayload }
    | { edit: AssemblyMatePayload & { sourceLine: number } },
): Promise<{ success: boolean; reason?: string }> {
  try {
    const res = await engineFetch('api/assembly-mate', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ filePath, ...spec }),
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

/** The relation types the solver couples (mirrors the kernel's relation()). */
export type AssemblyRelationType = 'gear' | 'rack-and-pinion';

/**
 * One side of a relation statement: the `mate()` statement starting on
 * `mateLine` (its serialized sourceLocation). The server dereferences the
 * statement's `const` binding, hoisting one onto a bare `mate(...)`.
 */
export type AssemblyRelationMateRef = { mateLine: number };

export type AssemblyRelationPayload = {
  type: AssemblyRelationType;
  mateA: AssemblyRelationMateRef;
  mateB: AssemblyRelationMateRef;
  /** Gear: turns of B per turn of A. Rack-and-pinion: B's travel per revolution of A. Positive. */
  ratio: number;
  /** `.reverse()` — false/absent writes nothing. */
  reverse?: boolean;
};

/**
 * Relation-dialog commit: append a fresh `relation()` statement (`create`)
 * or re-render an existing one in place (`edit`, addressed by the
 * statement's serialized sourceLocation line). Failure bodies surface their
 * reason (preflight refusal, stale line, ack timeout).
 */
export async function applyAssemblyRelation(
  filePath: string,
  spec:
    | { create: AssemblyRelationPayload }
    | { edit: AssemblyRelationPayload & { sourceLine: number } },
): Promise<{ success: boolean; reason?: string }> {
  try {
    const res = await engineFetch('api/assembly-relation', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ filePath, ...spec }),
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

/** What one tangent-mate pick resolves to (17-mate-tangent §7.3). */
export type ContactPickResult = {
  /** The picked geometry's enclosing part and its exposure bookkeeping. */
  donor: {
    partName: string;
    filePath: string;
    line: number;
    column: number;
    /** Exposure already serving the picked shape, or null (Apply creates one). */
    matched: string | null;
    existingNames: string[];
  } | null;
  /** Canonical contact classification; null seed = unsupported surface form. */
  seed: ContactEntity | null;
  chain: ContactEntity[];
};

/**
 * Resolve a tangent-mate face/edge pick: donor part + find-or-create
 * exposure data + the contact classification the provisional solve and the
 * in-panel pair validation consume.
 */
export async function classifyContactPick(
  pick: { shapeId: string; sub: { type: 'face' | 'edge'; index: number } },
): Promise<ContactPickResult | { error: string }> {
  try {
    const res = await engineFetch('api/classify-contact', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ pick }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      return { error: body?.reason ?? body?.error ?? `Request failed (${res.status})` };
    }
    return body as ContactPickResult;
  } catch {
    return { error: 'Could not reach the FluidCAD server' };
  }
}

/** A connector statement's dialog-editable properties (the pen-button editor). */
export type ConnectorProperties = {
  name: string;
  rotate: { axis: 'x' | 'y' | 'z'; angle: number } | null;
  offset: [number, number, number] | null;
};

/**
 * Read a connector statement's properties from its part file (the current
 * buffer when open, disk otherwise). Null when the statement can't be read
 * or isn't a dialog-editable connector.
 */
export async function fetchConnectorProperties(
  sourceLocation: { filePath: string; line: number },
): Promise<ConnectorProperties | { error: string }> {
  try {
    const res = await engineFetch('api/part-connector-properties', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ filePath: sourceLocation.filePath, sourceLine: sourceLocation.line }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      return { error: body?.error ?? `Request failed (${res.status})` };
    }
    return body as ConnectorProperties;
  } catch {
    return { error: 'Could not reach the FluidCAD server' };
  }
}

/**
 * Rewrite a connector statement's name and adjustment chain in its part
 * file (a cross-file edit — the editor host's round-trip verifies it).
 */
export async function applyConnectorProperties(
  sourceLocation: { filePath: string; line: number },
  props: ConnectorProperties,
): Promise<{ success: boolean; reason?: string }> {
  try {
    const res = await engineFetch('api/part-connector-props', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({
        filePath: sourceLocation.filePath,
        sourceLine: sourceLocation.line,
        name: props.name,
        rotate: props.rotate,
        offset: props.offset,
      }),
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

/** Per-axis argument source text for one transform call (see applyInstancePose). */
export type InstanceAxisExprs = [string | null, string | null, string | null];

/**
 * Assembly-gizmo pose commit: rewrite the instance's `insert()` chain so its
 * `.translate()`/`.rotate()` calls reproduce the given final world pose.
 * `rotateXYZ` is ZYX Tait-Bryan degrees (chain order x→y→z); `null` commits
 * translation only, leaving existing `.rotate()` calls untouched.
 * `options.translateExprs`/`options.rotateExprs` carry per-axis source text
 * for the written `.translate()` args and `.rotate()` angles — a typed
 * expression on the edited axis, echoed existing text on untouched ones —
 * with `null` axes falling back to the numerics; `options.newVariables`
 * declares the variables an expression commit introduced (`myVar = 120`).
 * Failure bodies surface their reason (preflight refusal, stale line, ack
 * timeout).
 */
export async function applyInstancePose(
  sourceLocation: { filePath: string; line: number },
  position: [number, number, number],
  rotateXYZ: [number, number, number] | null,
  options?: {
    translateExprs?: InstanceAxisExprs;
    rotateExprs?: InstanceAxisExprs;
    newVariables?: NewVariable[];
    /** The instance's id — see {@link renameInstance}'s `row`. */
    row?: string;
  },
): Promise<{ success: boolean; reason?: string }> {
  try {
    const res = await engineFetch('api/instance-pose', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({
        filePath: sourceLocation.filePath,
        sourceLine: sourceLocation.line,
        position,
        rotateXYZ,
        translateExprs: options?.translateExprs ?? null,
        rotateExprs: options?.rotateExprs ?? null,
        newVariables: options?.newVariables ?? null,
        ...(options?.row ? { row: options.row } : {}),
      }),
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

export type InstancePoseExpressions = {
  /** `.translate(x, y, z)` arg texts; null unless exactly one translate-last. */
  translate: { x: string | null; y: string | null; z: string | null } | null;
  /** `.rotate()` angle texts per axis; null unless canonical x→y→z literal
   *  axes. A null axis has no call (identity) or unsafe text. */
  rotate: { x: string | null; y: string | null; z: string | null } | null;
};

/**
 * The exact source text of the instance's `.translate()` arguments and
 * `.rotate()` angles, for the gizmo's absolute-value inputs — each block
 * null when the chain shape doesn't equate its args with the world pose, or
 * entirely null when the insert() lives in another file.
 */
export async function getInstancePoseExpressions(
  sourceLocation: { filePath: string; line: number },
): Promise<InstancePoseExpressions | null> {
  const data = await postJson<{ expressions: InstancePoseExpressions | null }>(
    'api/instance-pose-expressions',
    { filePath: sourceLocation.filePath, sourceLine: sourceLocation.line },
  );
  return data?.expressions ?? null;
}

// ---------------------------------------------------------------------------
// Assembly connectors — `connector('name', [x, y, z])` at assembly level
// ---------------------------------------------------------------------------

/**
 * One `replicate()` target column or row cell: any mate side kind — a part
 * connector (optionally through `.parts` levels / on a replica), an
 * assembly connector, or an exposure addressed by name (no raw picks: the
 * replicate dialog's tangent columns take existing exposures only).
 */
export type AssemblyReplicateSideRef =
  | AssemblyMateConnectorRef
  | AssemblyMateFrameRef
  | (AssemblyMateGeometryRef & { exposeName: string });

/**
 * The replicate dialog's statement: the seed's anchor `insert()` line, the
 * outer mate sides that vary per replica (columns), and one row of
 * replacements per replica (same length as `targets`).
 */
export type AssemblyReplicatePayload = {
  seed: { instanceLine: number };
  targets: AssemblyReplicateSideRef[];
  rows: AssemblyReplicateSideRef[][];
};

/**
 * Replicate-dialog commit: write a fresh `replicate()` statement after the
 * seed's last mate (`create`), re-render one in place (`edit`, addressed by
 * its serialized sourceLocation line), or drop one replica (`removeRow`,
 * 0-based; the last row removes the statement). Failure bodies surface
 * their reason like the mate route.
 */
export async function applyAssemblyReplicate(
  filePath: string,
  spec:
    | { create: AssemblyReplicatePayload }
    | { edit: AssemblyReplicatePayload & { sourceLine: number } }
    | { removeRow: { sourceLine: number; row: number } },
): Promise<{ success: boolean; reason?: string }> {
  try {
    const res = await engineFetch('api/assembly-replicate', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ filePath, ...spec }),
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
 * The assembly-connector dialog's commit: `create` appends a bound
 * `const <name> = connector('<name>', [x, y, z])<rotates>;` statement,
 * `edit` rewrites the one at `sourceLine`. `rotateXYZ` is intrinsic XYZ
 * degrees (chain order x→y→z); `null` commits position only, leaving the
 * statement's rotate chain untouched. `positionExprs`/`rotateExprs` carry
 * per-axis source text (typed expressions, or echoed existing text), null
 * axes falling back to the numerics.
 */
export async function applyAssemblyConnector(
  filePath: string,
  spec: {
    create?: { name: string };
    edit?: { sourceLine: number; name: string };
    position: [number, number, number];
    rotateXYZ: [number, number, number] | null;
    positionExprs?: InstanceAxisExprs | null;
    rotateExprs?: InstanceAxisExprs | null;
    newVariables?: NewVariable[];
  },
): Promise<{ success: boolean; reason?: string }> {
  try {
    const res = await engineFetch('api/assembly-connector', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({
        filePath,
        create: spec.create,
        edit: spec.edit,
        position: spec.position,
        rotateXYZ: spec.rotateXYZ,
        positionExprs: spec.positionExprs ?? null,
        rotateExprs: spec.rotateExprs ?? null,
        newVariables: spec.newVariables ?? null,
      }),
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
 * One axis of an assembly connector copy: a world axis, an assembly
 * connector's Z axis ({@link AssemblyMateFrameRef}, `slot` for one of its
 * copies), or — editing — the statement's own axis kept by position.
 */
export type AssemblyCopyAxisRef =
  | { kind: 'standard'; axis: 'x' | 'y' | 'z' }
  | ({ kind: 'connector' } & AssemblyMateFrameRef)
  | { kind: 'keep'; sourceIndex: number };

/**
 * One target of an assembly connector copy: an assembly connector by its
 * `connector()` statement, or — editing — a statement target kept verbatim.
 */
export type AssemblyCopyTargetRef =
  | { kind: 'connector'; connectorLine: number; connectorName: string }
  | { kind: 'verbatim'; sourceIndex: number };

/** The assembly Copy dialog's statement, in the part copy's option shapes. */
export type AssemblyConnectorCopyPayload = {
  kind: 'linear' | 'circular';
  targets: AssemblyCopyTargetRef[];
  directions?: { axis: AssemblyCopyAxisRef; count: ValueExpr; value: ValueExpr }[];
  spacingMode?: 'offset' | 'length';
  centered?: boolean;
  axis?: AssemblyCopyAxisRef;
  count?: ValueExpr;
  sweep?: { mode: 'angle' | 'offset'; value: ValueExpr };
  skip?: number[][];
};

/**
 * The assembly Copy dialog's commit: `create` appends a `copy()` of the
 * assembly's own connectors, `edit` re-renders the one at `sourceLine`,
 * `remove` deletes it (and every mate or replicate cell on its copies).
 * With `preview`, the server answers the statement it would write without
 * touching the file — the dialog's preview row.
 */
export async function applyAssemblyConnectorCopy(
  filePath: string,
  spec:
    | { create: AssemblyConnectorCopyPayload }
    | { edit: AssemblyConnectorCopyPayload & { sourceLine: number } }
    | { remove: { sourceLine: number } },
  opts: { newVariables?: NewVariable[]; preview?: boolean; signal?: AbortSignal } = {},
): Promise<ApplyFeatureResponse> {
  try {
    const res = await engineFetch('api/assembly-connector-copy', {
      method: 'POST',
      headers: JSON_HEADERS,
      signal: opts.signal,
      body: JSON.stringify({
        filePath,
        ...spec,
        newVariables: opts.newVariables ?? null,
        ...(opts.preview ? { preview: true } : {}),
      }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      return { success: false, reason: body?.reason ?? body?.error ?? `Request failed (${res.status})` };
    }
    return body ?? { success: false, reason: 'Empty server response' };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    return { success: false, reason: 'Could not reach the FluidCAD server' };
  }
}

export type AssemblyConnectorExpressions = {
  /** The point tuple's element texts; null unless a three-element array literal. */
  position: { x: string | null; y: string | null; z: string | null } | null;
  /** `.rotate()` angle texts per axis; null unless the chain is only
   *  literal-axis rotates in x→y→z order. A null axis has no call (identity). */
  rotate: { x: string | null; y: string | null; z: string | null } | null;
};

/** The exact source texts of an assembly connector's tuple and rotate angles, for the dialog's fields. */
export async function getAssemblyConnectorExpressions(
  sourceLocation: { filePath: string; line: number },
): Promise<AssemblyConnectorExpressions | null> {
  const data = await postJson<{ expressions: AssemblyConnectorExpressions | null }>(
    'api/assembly-connector-expressions',
    { filePath: sourceLocation.filePath, sourceLine: sourceLocation.line },
  );
  return data?.expressions ?? null;
}

/** Every connector name the open assembly file declares — for the dialog's default name. */
export async function listAssemblyConnectorNames(filePath: string): Promise<string[]> {
  const data = await postJson<{ names: string[] }>('api/assembly-connector-names', { filePath });
  return data?.names ?? [];
}

// ---------------------------------------------------------------------------
// Preferences
// ---------------------------------------------------------------------------

export async function loadPreferences(): Promise<UserPreferences | null> {
  return getJson('api/preferences');
}

export function savePreference<K extends keyof UserPreferences>(
  key: K,
  value: UserPreferences[K],
): void {
  postFireAndForget('api/preferences', { [key]: value });
}

/**
 * Persist one preference and resolve once the server holds it: true when it
 * took it. For a save whose effect the page reads back at once (the agent
 * paths and API-key choice, which detection reads).
 */
export async function savePreferenceNow<K extends keyof UserPreferences>(
  key: K,
  value: UserPreferences[K],
): Promise<boolean> {
  return (await postJson<UserPreferences>('api/preferences', { [key]: value })) !== null;
}

/** Put every preference back to its default; resolves to the defaults the server now holds. */
export async function resetPreferences(): Promise<UserPreferences | null> {
  return postJson<UserPreferences>('api/preferences/reset', {});
}

// ---------------------------------------------------------------------------
// Section views
// ---------------------------------------------------------------------------

export type SectionApplyOptions = {
  /** The view's name, as the section menu lists it. */
  name: string;
  /** The cut plane — the mirror dialog's plane shapes (standard, plane feature, picked face). */
  plane: RepeatPlaneRef;
  offset: number;
  flip: boolean;
  /** The file the statement lands in (the scene's own file). */
  filePath: string;
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a
 * `section('<name>', <plane>, { offset, flip })` statement. Same endpoint
 * and response shape as {@link applyFeature}.
 */
export async function applySection(options: SectionApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'section',
    name: options.name,
    plane: options.plane,
    offset: options.offset,
    flip: options.flip,
    filePath: options.filePath,
    preview: options.preview,
  }, options.signal);
}

/**
 * The section arrow's commit: rewrite the `offset` and `flip` of the
 * `section()` statement at `sourceLocation` in place. Acked through the
 * edit dispatcher like an instance pose — resolves once the edit landed.
 */
export async function setSectionOptions(
  sourceLocation: { filePath: string; line: number },
  offset: number,
  flip: boolean,
): Promise<{ success: boolean; reason?: string }> {
  try {
    const res = await engineFetch('api/section-options', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ filePath: sourceLocation.filePath, sourceLine: sourceLocation.line, offset, flip }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      return { success: false, reason: body?.reason ?? body?.error ?? `Request failed (${res.status})` };
    }
    return body ?? { success: false, reason: 'Empty server response' };
  } catch (err: any) {
    return { success: false, reason: err?.message ?? String(err) };
  }
}

/** One body of an interference pair, as `/api/interfere` addresses it. */
export type InterferenceBodyRef = {
  shapeId: string;
  sceneObjectId: string;
  sceneObjectName: string;
  part: string | null;
  instanceId?: string;
};

export type InterferencePairData = {
  a: InterferenceBodyRef;
  b: InterferenceBodyRef;
  /** The shared volume in the document unit cubed. */
  volume: number;
  /** The shared volume's meshes in world space, when `includeGeometry` was asked. */
  meshes?: SceneObjectMesh[];
};

export type InterferenceReport = {
  ok: boolean;
  inconclusive?: string;
  bodies: number;
  units: number;
  checked: number;
  rejectedByBounds: number;
  clashes: InterferencePairData[];
  intraPart: InterferencePairData[];
  failed: { a: InterferenceBodyRef; b: InterferenceBodyRef; message: string }[];
  tolerance: number;
  unit: LengthUnit;
};

export type InterferenceRequestBody = {
  instanceIds?: string[];
  shapeIds?: string[];
  tolerance?: number;
  /** Assembly files: the live world poses to use instead of the engine's solved ones. */
  poses?: (MeasurePose & { instanceId: string })[];
  /** Carry each shared volume's meshes on the pair (what the section view paints red). */
  includeGeometry?: boolean;
};

/**
 * `POST /api/interfere` — the shared volume between the scene's bodies (the
 * engine's SceneInterference). A clash is a 200 with `ok: false`; a refusal
 * (no scene, an engine without the checker) is null.
 */
export async function fetchInterference(body: InterferenceRequestBody, signal?: AbortSignal): Promise<InterferenceReport | null> {
  return postJson<InterferenceReport>('api/interfere', body, signal);
}

// ---------------------------------------------------------------------------
// Custom features: the project's `*.feature.js` builders, described by data
// ---------------------------------------------------------------------------

/** A typed-in value a custom feature's `visibleWhen` can compare. */
export type FeatureScalarValue = number | string | boolean;
/** What a select of several (`multiple`) holds: the chosen options' values, in the options' order. */
export type FeatureListValue = (string | number)[];
/**
 * A select's, radio's or select-of-several's value naming a variable in place
 * of an option: an identifier or a dotted member path (`holeSize`,
 * `inst.properties.kind`), written bare into the statement, where the
 * variable's value has to be one of the options when the feature runs.
 */
export type FeatureRefValue = { ref: string };
/**
 * A typed-in value written as a source expression in place of a literal —
 * `left ? 'left' : 'right'` on a select, `count > 4` on a boolean, a
 * template string on a text: the text as the statement has it, which the
 * row shows (with what it resolves to, when the scope says) and writes back
 * as it is. A number row carries its expression as a bare string instead.
 */
export type FeatureExprValue = { expr: string };

/** What a picked face is, as a custom feature's `visibleWhen` tells picks apart (mirror of the engine's `PickedSurface`). */
export type FeaturePickedSurface = 'planar' | 'cylinder' | 'cone' | 'sphere' | 'torus' | 'freeform' | 'other';

/**
 * A condition on a picked value (mirror of the engine's `PickCondition`):
 * every field given holds — `picked`, whether it holds anything; `count`, it
 * holds this many picks (or one of these counts); `surface`, it holds picks
 * and each is a face of this surface (or one of these); `not`, the condition
 * given does not hold.
 */
export type FeaturePickCondition = {
  picked?: boolean;
  count?: number | number[];
  surface?: FeaturePickedSurface | FeaturePickedSurface[];
  not?: FeaturePickCondition;
};

/**
 * One case a value's row shows in: every named typed-in value equals the
 * given one, or one of the listed ones, and every named picked value meets
 * its condition.
 */
export type FeatureVisibleCase = Record<string, FeatureScalarValue | FeatureScalarValue[] | FeaturePickCondition>;

/** When a value's row shows: one case, or a list of cases of which any one holds. */
export type FeatureVisibleWhen = FeatureVisibleCase | FeatureVisibleCase[];

/** One case an option is offered in: every named typed-in value equals the given one, or one of the listed ones. */
export type FeatureOptionCase = Record<string, FeatureScalarValue | FeatureScalarValue[]>;

/** When an option is offered: one case, or a list of cases of which any one holds. */
export type FeatureOptionWhen = FeatureOptionCase | FeatureOptionCase[];

/**
 * One conditional default of a typed-in value (mirror of the engine's
 * `ConditionalDefault`): the value it takes while `when` holds. The first
 * entry whose `when` holds wins over the plain `default`.
 */
export type FeatureConditionalDefault = { when: FeatureOptionWhen; value: FeatureScalarValue | FeatureListValue };

/**
 * What a picked value holds, as a `visibleWhen` reads it: each pick's
 * surface — null for a pick that is not a face, or not told apart yet.
 */
export type FeaturePickState = { picks: (FeaturePickedSurface | null)[] };

/** What every value of a custom feature declares (mirror of the engine's snapshot). */
type FeatureParamCommon = {
  /** Always present in a snapshot — filled from the name when the author left it out. */
  label: string;
  description?: string;
  /** A heading the row sits under. */
  group?: string;
  /** The dialog tab the row sits on; rows without one sit above the tabs. */
  tab?: string;
  /** A line of small text under the row's control; `description` stays the tooltip. */
  hint?: string;
  /** What the card beside the dialog shows in place of the feature's aside while this value's row has the focus or the pointer. */
  aside?: FeatureStaticItem[];
  visibleWhen?: FeatureVisibleWhen;
  /** The value may be left out. */
  optional?: boolean;
};

/** One choice of a select or a radio (mirror of the engine's `ChoiceOption`); only `value` reaches the feature. */
export type FeatureChoiceOption = {
  label: string;
  value: string | number;
  /** When the dialog offers the option: typed-in values to match, or a list of such cases, any one matching. Always, without one. */
  when?: FeatureOptionWhen;
  /** A picture of the choice: a file next to the module, served as the icon is. */
  image?: string;
  /** A line under the label. */
  description?: string;
  /** The heading the option is listed under. */
  group?: string;
  /** Further words a search finds the option by. */
  keywords?: string[];
};

/** A value the dialog types in. Lengths are in the document's unit, angles in degrees. */
/** A number's declaration: its range, and how its row looks beside the input. */
export type FeatureNumberSpec = {
  type: 'number' | 'integer' | 'length' | 'angle'; default?: number; min?: number; max?: number; step?: number;
  /** A `slider` (a track from `min` to `max`, its default `min`) or a `stepper` (− / +); left out, the plain input. */
  display?: 'slider' | 'stepper';
  /** A short unit shown at the end of the input. */
  suffix?: string;
};

/** A boolean's declaration: a `checkbox` in place of the toggle. */
export type FeatureBooleanSpec = { type: 'boolean'; default?: boolean; display?: 'checkbox' };

/** A text's declaration: several lines, what the empty input shows, and the limits the whole value keeps to. */
export type FeatureTextSpec = { type: 'text'; default?: string; multiline?: boolean; placeholder?: string; maxLength?: number; pattern?: string };

export type FeatureScalarParam = FeatureParamCommon & {
  /** Defaults that follow other typed-in values: the first whose `when` holds wins over `default`, which applies when none does. */
  defaults?: FeatureConditionalDefault[];
} & (
  | FeatureNumberSpec
  | FeatureBooleanSpec
  | {
    type: 'select'; options: FeatureChoiceOption[];
    /** One option's value; with `multiple`, a list of them — always there, empty when the declaration names none. */
    default?: string | number | FeatureListValue;
    /** Several options may be chosen: the value is a list of theirs. */
    multiple?: boolean;
    /** With `multiple`: the fewest and the most options the list may hold. */
    min?: number;
    max?: number;
    /** A `list` of rows (the default) or a `grid` of images. */
    display?: 'list' | 'grid';
    /** A grid's columns, 2 to 6. */
    columns?: number;
    /** Whether the options can be searched; left out, on above twelve of them. */
    search?: boolean;
  }
  | {
    type: 'radio'; options: FeatureChoiceOption[]; default?: string | number;
    /** Stacked radios (`list`, the default), `inline` on one line, a row of `buttons`, or image `cards`. */
    display?: 'list' | 'inline' | 'buttons' | 'cards';
    /** The cards' columns, 2 to 6. */
    columns?: number;
  }
  | FeatureTextSpec
);

/** The public picker kinds. */
export type FeaturePickerKind =
  | 'sketch' | 'face' | 'edge' | 'axis' | 'plane' | 'solid' | 'feature' | 'connector' | 'point' | 'anchor';

/**
 * A value the dialog picks in the viewport or the timeline; each kind reads
 * its own fields. A list of kinds takes any of them, each click routed to
 * the one kind that takes it (`['connector', 'point', 'anchor']`).
 */
export type FeaturePickerParam = FeatureParamCommon & {
  picker: FeaturePickerKind | FeaturePickerKind[];
  /** The value is a list. */
  multiple?: boolean;
  /** The value is a list of at most this many. */
  max?: number;
  /** The list's order matters, and the dialog lets it be changed. */
  ordered?: boolean;
  /** sketch: left out, the value is the active sketch. */
  implicitDefault?: boolean;
  /** sketch: only sketches that hold geometry. */
  hasGeometry?: boolean;
  /** sketch: helices and other wire sources too. */
  wire?: boolean;
  /** face: only faces of this surface (the engine checks). */
  surface?: 'planar' | 'cylinder' | 'cone' | 'sphere' | 'torus' | 'freeform';
  /** face: only faces of the model's own file. */
  sameFile?: boolean;
  /** edge: only edges of this curve (the engine checks). */
  curve?: 'line' | 'circle' | 'arc' | 'ellipse' | 'spline';
  /** edge: a picked face stands for all of its edges. */
  facesAsEdges?: boolean;
  /** feature: only features of these types or ids. */
  types?: string[];
  /** anchor: the well-known points offered on a face or an edge; all of them when left out. */
  anchors?: ('center' | 'start' | 'end' | 'offset')[];
};

export type FeatureParam = FeatureScalarParam | FeaturePickerParam;

/** A custom feature's metadata, as the engine snapshots it — pure data, no code. */
export type FeatureMetaSnapshot = {
  id: string;
  label: string;
  description?: string;
  /** The icon file, relative to the feature's module, verbatim. */
  icon?: string;
  group: 'create' | 'modify';
  kind: 'tool' | 'modifier';
  /** The operations the feature offers; empty for none. */
  operations: FeatureOpKind[];
  /**
   * What a statement without an operation chain does — Add when offered,
   * else the first operation listed; null without operations. The dialog
   * opens on it.
   */
  defaultOperation: FeatureOpKind | null;
  /** Every value, in declaration order. */
  params: Record<string, FeatureParam>;
  call: unknown;
  /** Whether the dialog draws a preview at all. */
  ghost: boolean;
  /**
   * `'always'`: drawn from the start with no toggle. Left out — the default,
   * and every snapshot an older engine packed — it is behind the Preview
   * toggle.
   */
  ghostMode?: 'toggle' | 'always';
  contexts: string[];
  /**
   * Where every value's row sits in the dialog: the author's tree, or the
   * one derived from the values' `group` and `tab`. Each value exactly once.
   */
  layout: FeatureLayoutItem[];
  /** A wider dialog, when the feature asks for one. */
  width?: 'wide' | 'wider';
  /** What the card beside the dialog shows — notes, images and dividers only. */
  aside?: FeatureStaticItem[];
};

/** A line of small text among the rows. */
export type FeatureLayoutNote = { note: string; tone?: 'info' | 'warning'; visibleWhen?: FeatureVisibleWhen };
/** A picture among the rows: a file relative to the feature's module, `height` in px. */
export type FeatureLayoutImage = { image: string; alt?: string; height?: number; visibleWhen?: FeatureVisibleWhen };
export type FeatureLayoutDivider = { divider: true };
/** An item that holds no value. */
export type FeatureStaticItem = FeatureLayoutNote | FeatureLayoutImage | FeatureLayoutDivider;
/** Two to four typed-in rows, notes or images side by side; `widths` one relative share per cell. */
export type FeatureLayoutRow = {
  row: (string | FeatureLayoutNote | FeatureLayoutImage)[];
  widths?: number[];
  visibleWhen?: FeatureVisibleWhen;
};
/** Items under a heading; `collapsed` starts folded and implies `collapsible`. */
export type FeatureLayoutSection = {
  section: string;
  items: (string | FeatureLayoutRow | FeatureStaticItem)[];
  collapsible?: boolean;
  collapsed?: boolean;
  visibleWhen?: FeatureVisibleWhen;
};
export type FeatureLayoutTab = { label: string; items: (string | FeatureLayoutRow | FeatureLayoutSection | FeatureStaticItem)[] };
/** The one set of tabs, at the top level only. */
export type FeatureLayoutTabs = { tabs: FeatureLayoutTab[] };
/** One item of a dialog's layout; a string is a declared value's name. */
export type FeatureLayoutItem = string | FeatureLayoutRow | FeatureLayoutSection | FeatureLayoutTabs | FeatureStaticItem;

/**
 * One entry of the project's feature catalog. A module that fails to load,
 * a builder whose id another shares, or a module exporting no feature is an
 * entry with an `error` (and, for the first and last, no id or metadata).
 */
export type FeatureCatalogEntry = {
  id: string | null;
  exportName: string | null;
  modulePath: string;
  builtIn: boolean;
  meta: FeatureMetaSnapshot | null;
  error?: string;
  /**
   * The installed package the feature comes from; absent for the
   * project's own and the engine's. `library`: in the user library but
   * not used by this project yet — using it pins it first.
   */
  package?: PackageRef;
};

/**
 * `POST /api/engine/restart` — end this engine so the host that runs it
 * starts a fresh one on the same port (`fluidcad serve` does); the page's
 * socket reconnects to it by itself. `error` says why when this engine
 * can't restart itself.
 */
export async function restartEngine(): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const res = await engineFetch('api/engine/restart', { method: 'POST' });
    if (res.ok) {
      return { ok: true };
    }
    const body = await res.json().catch(() => null) as { error?: string } | null;
    return { ok: false, error: body?.error ?? `The engine answered ${res.status}.` };
  } catch (err: any) {
    return { ok: false, error: err?.message ?? String(err) };
  }
}

/**
 * `GET /api/features/catalog` — the features the project offers. Null
 * while the engine is not up, or when the server can't answer.
 */
export async function getFeatureCatalog(signal?: AbortSignal): Promise<FeatureCatalogEntry[] | null> {
  const data = await getJson<{ features: FeatureCatalogEntry[] }>('api/features/catalog', undefined, signal);
  if (!data?.features) {
    return null;
  }
  await engineImages.load('features', data.features.flatMap(featureImageUrls));
  return data.features;
}

/** Every image a feature of the project declares: its icon, its options', its layout's and its asides'. */
function featureImageUrls({ id, builtIn, meta }: FeatureCatalogEntry): string[] {
  if (id === null || builtIn || !meta) {
    return [];
  }
  const paths = meta.icon ? [meta.icon] : [];
  // Only an option and an image of a layout or an aside have an `image`, wherever they stand.
  JSON.stringify([meta.params, meta.layout, meta.aside], (key, value) => {
    if (key === 'image' && typeof value === 'string') {
      paths.push(value);
    }
    return value;
  });
  return paths.map((path) => featureAssetUrl(id, path));
}

/**
 * Where a feature's icon is served — `path` exactly as its metadata
 * declares it. `revision` busts the browser's copy after the module
 * changed.
 */
export function featureAssetUrl(id: string, path: string, revision = 0): string {
  const qs = new URLSearchParams({ id, path });
  if (revision > 0) {
    qs.set('v', String(revision));
  }
  return `api/features/asset?${qs.toString()}`;
}

/** A button of a package workspace's title bar, as the workspace catalog lists it. */
export type WorkspaceCatalogButton = {
  id: string;
  /** The tooltip. */
  title: string;
  label?: string;
  /** A package path under `ui/` to its picture. */
  icon: string;
  toggle?: boolean;
  /** Off the title bar until the workspace's page shows it (`command.set`), and again with each new page. */
  hidden?: boolean;
  keywords?: string[];
  shortcut?: string;
  /**
   * The button opens the part picker (WP 5.10), asking for this: a press
   * opens it, and the workspace's page is told what the user chose.
   */
  pick?: { kinds?: ('part' | 'assembly')[]; multiple?: boolean; quantities?: boolean; hint?: string };
};

/** Where a catalog entry comes from, and what its package's workspaces may ask of the host. */
export type WorkspaceCatalogSource = {
  /** The installed package it comes from; null for the open project's own, read from its `fluidcad.json`. */
  package: PackageRef | null;
  permissions: string[];
  /** Why the package can't be used here: its workspace is offered refused, saying this. */
  problem?: string;
};

/** A package's workspace, as `GET /api/workspaces/catalog` lists it: its id keyed by the package (`@acme/nest:sheets`). */
export type WorkspaceCatalogEntry = WorkspaceCatalogSource & {
  id: string;
  title: string;
  /** Its page: a package path under `ui/`. */
  entry: string;
  slot: 'split' | 'full';
  /** What a `split` workspace is open for: the model files it was opened beside (`model`, the default) or the project. */
  follows?: 'model' | 'project';
  scenes?: ('part' | 'assembly')[];
  when?: string;
  whenMissing?: string;
  /** A package path under `ui/` to its picture. */
  icon?: string;
  /** A button in the side rail. */
  rail?: boolean;
  split?: { ratio?: number; stackedRatio?: number };
  commands?: WorkspaceCatalogButton[];
};

/** A package's command, as `GET /api/workspaces/catalog` lists it: keyed by the package (`@acme/nest:nest`), and so the workspace its `run` opens. */
export type CommandCatalogEntry = WorkspaceCatalogSource & {
  id: string;
  title: string;
  tip?: string;
  icon?: string;
  keywords?: string[];
  context?: 'part' | 'assembly';
  /** The toolbar group its button sits in. */
  toolbar?: string;
  shortcut?: string;
  run: { workspace: string; args?: unknown } | { output: string; args?: unknown };
};

/**
 * The workspaces and commands the project's packages add to the page, and the
 * workspace API the engine speaks (its `WORKSPACE_API_VERSION`, kept equal to
 * `FRAME_API_VERSION`; absent from an engine older than the number).
 */
export type WorkspaceCatalog = { workspaces: WorkspaceCatalogEntry[]; commands: CommandCatalogEntry[]; api?: number };

/**
 * `GET /api/workspaces/catalog` — the workspaces and commands the project's
 * packages and the project's own declare. Null when the server can't
 * answer.
 */
export async function fetchWorkspaceCatalog(signal?: AbortSignal): Promise<WorkspaceCatalog | null> {
  const data = await getJson<Partial<WorkspaceCatalog>>('api/workspaces/catalog', undefined, signal);
  if (!data || !Array.isArray(data.workspaces) || !Array.isArray(data.commands)) {
    return null;
  }
  await engineImages.load('workspaces', workspaceImageUrls(data.workspaces, data.commands));
  return { workspaces: data.workspaces, commands: data.commands, ...(typeof data.api === 'number' ? { api: data.api } : {}) };
}

/** Every icon the packages' workspaces and commands declare, a workspace's buttons' among them. */
function workspaceImageUrls(workspaces: WorkspaceCatalogEntry[], commands: CommandCatalogEntry[]): string[] {
  const icons = [
    ...workspaces.flatMap((entry) => [entry, ...entry.commands ?? []].map(({ icon }) => ({ entry, icon }))),
    ...commands.map((entry) => ({ entry, icon: entry.icon })),
  ];
  return icons.flatMap(({ entry, icon }) => (icon === undefined ? [] : [workspaceAssetUrl(entry.id, icon, entry.package?.version)]));
}

/**
 * Where a package workspace's page is served (`/api/package-ui/…`, the
 * sandboxed route): an installed package's at its version, the open
 * project's own read from its `ui/` folder. `packagePath` is under `ui/`.
 */
export function packageUiUrl(ref: PackageRef | null, packagePath: string): string {
  const inUi = packagePath.replace(/^ui\//, '').split('/').map(encodeURIComponent).join('/');
  // The name goes in as it is, `@` and all: the page's policy names the same prefix.
  return ref ? `api/package-ui/${ref.name}/${encodeURIComponent(ref.version)}/${inUi}` : `api/package-ui/project/${inUi}`;
}

/**
 * Where an icon of a package's workspace or command is served: `key` the
 * workspace's or the command's keyed id, `packagePath` as its declaration names
 * it. `version` keeps a newer version's picture from being one cached for
 * an older.
 */
export function workspaceAssetUrl(key: string, packagePath: string, version?: string): string {
  const qs = new URLSearchParams({ workspace: key, path: packagePath });
  if (version) {
    qs.set('v', version);
  }
  return `api/workspaces/asset?${qs.toString()}`;
}

/** One thing a custom feature dialog picked for a value. */
export type CustomPickInput =
  /** Faces or edges picked in the viewport — one per value, every picked shape in it. */
  | { kind: 'entities'; entities: ApplyFeatureEntity[] }
  /**
   * A statement picked in the viewport or the timeline: a sketch, an axis or
   * plane statement, a solid, a feature, a connector — `picker` the kind it
   * was picked as when the value takes several, `slot` a connector copy's.
   */
  | ({ kind: 'statement'; picker?: FeaturePickerKind; slot?: number } & SketchSourceRef)
  /** A vertex picked in the viewport: a point value's. */
  | { kind: 'point'; entity: { shapeId: string; sub: { type: 'vertex'; index: number } } }
  /** A face or an edge picked in the viewport and the point taken on it: an anchor value's. */
  | { kind: 'anchor'; entity: ApplyFeatureEntity; anchor: ConnectorAnchor }
  /** A world axis or an origin plane. */
  | { kind: 'standard'; name: 'x' | 'y' | 'z' | 'xy' | 'xz' | 'yz' }
  /** Edit only: one element of the statement's own value, by position. */
  | { kind: 'verbatim'; sourceIndex: number };

/** The request fields a custom feature's create and edit share. */
type CustomFeatureFields = {
  /** The feature's catalog id. */
  id: string;
  /** Typed-in values by name, a select of several's as a list (`[]` writes an empty one), a choice naming a variable as `{ ref }`, any kind's expression as `{ expr }`; `null` drops one (edit). */
  values: Record<string, ValueExpr | boolean | string | FeatureListValue | FeatureRefValue | FeatureExprValue | null>;
  /** Picked values by name, element by element; an empty list drops one (edit). */
  picks: Record<string, CustomPickInput[]>;
  operation?: FeatureOpKind;
  newVariables?: NewVariable[];
  preview?: true;
  signal?: AbortSignal;
};

/** A custom feature create: the `.scope(…)` solids by call site. */
export type CustomFeatureApplyOptions = CustomFeatureFields & { scope?: SketchSourceRef[] };

/**
 * A custom feature edit: a value or pick left out keeps the statement's own
 * text; `scope` is the full replacement list (omitted keeps the chain).
 */
export type CustomFeatureEditOptions = CustomFeatureFields & EditSessionFields & { scope?: ScopeTargetRef[] };

/** Write (or preview) a custom feature's statement. */
export async function applyCustomFeature(options: CustomFeatureApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'custom',
    custom: CustomFeatureRequests.body(options),
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

/** Rewrite (or preview) the custom feature statement at `edit` in place. */
export async function applyCustomFeatureEdit(
  edit: FeatureEditTarget,
  options: CustomFeatureEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'custom',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    custom: CustomFeatureRequests.body(options),
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

/** The `custom` object of an apply request. */
class CustomFeatureRequests {
  static body(options: CustomFeatureFields & { scope?: unknown[] }): Record<string, unknown> {
    return {
      id: options.id,
      values: options.values,
      picks: options.picks,
      ...(options.operation ? { operation: options.operation } : {}),
      ...(options.scope !== undefined ? { scope: options.scope } : {}),
    };
  }
}

// ---------------------------------------------------------------------------
// Packages (Settings → Packages, the consent dialog, the project's Packages)
// ---------------------------------------------------------------------------

/** Where a package installs: the user library, or the open project's `packages/` copy. */
export type PackageTarget = 'library' | 'project';

/** A package a catalog entry or a timeline row comes from. `library`: not used by this project yet. */
export type PackageRef = { name: string; version: string; availability?: 'dependency' | 'library' };

/** One feature of a package, as its manifest snapshots it. */
export type PackageManifestFeature = {
  id: string;
  exportName: string;
  module: string;
  meta: FeatureMetaSnapshot;
};

/** One part or assembly of a package. */
export type PackageManifestPart = {
  exportName: string;
  module: string;
  name: string;
  kind: 'part' | 'assembly';
};

/** What the page reads of a package's `manifest.json`. */
export type PackageManifest = {
  name: string;
  version: string;
  description?: string;
  license?: string;
  author?: string;
  homepage?: string;
  /** The engine it was packed and checked on. */
  engine: string;
  minEngine: string;
  sdkVersion: number;
  features: PackageManifestFeature[];
  parts: PackageManifestPart[];
  /**
   * The workspace API its workspaces were packed against, when it has workspaces; an
   * engine whose own (`FRAME_API_VERSION`) is lower refuses the workspaces and
   * loads the rest.
   */
  workspaceApi?: number;
  /**
   * What its workspaces' pages may ask of the app, by name, as the manifest
   * declares them. Written by the package's author: the page reads only
   * the names it knows (`PackageText.workspaceAccess`).
   */
  permissions?: unknown[];
  /** The workspaces it adds, as the manifest declares them; read leniently, every title set as text (`PackageText.workspacesOf`). */
  workspaces?: unknown[];
  /** The commands it adds, as the manifest declares them. */
  commands?: unknown[];
  /**
   * The providers its `providers/` folder exports, as the manifest lists
   * them: their code runs in FluidCAD whenever a project is open
   * (`PackageText.providerCode`).
   */
  providers?: unknown[];
  /** The outputs its `providers/` folder exports, as the manifest lists them. */
  outputs?: unknown[];
  files: string[];
};

/** Something the consent dialog says before an install. */
export type PackageWarning = { code: 'min-engine' | 'sdk-version' | 'workspace-api' | string; message: string };

/**
 * A package archive the engine checked and extracted, waiting for its
 * install: what the hub download answers (H10's `POST /api/hub/inspect`;
 * packages install only from the hub, HD31), whose `token` the install,
 * discard and icon routes take.
 */
export type PackageInspection = {
  token: string;
  manifest: PackageManifest;
  integrity: string;
  warnings: PackageWarning[];
  bytes: number;
  /** Where the "New packages go to" setting sends it (the project only when one is open). */
  defaultTarget: PackageTarget;
};

/** One installed package directory. */
export type InstalledPackage = {
  target: PackageTarget;
  name: string;
  version: string;
  directory: string;
  manifest: PackageManifest | null;
  problem?: string;
  bytes: number;
};

/** One pin of the project, and where it is installed. */
export type PinnedPackage = {
  name: string;
  version: string;
  integrity: string;
  availability: PackageTarget | 'missing';
  directory: string | null;
};

/** A pinned package's marks from the hub (H12): the package's deprecation. */
export type HubPinMarks = {
  deprecated: string;
};

/** A package the project can't load (`code: 'missing'` for a pin installed nowhere). */
export type PackageProblem = { code: string; name: string; version: string | null; message: string };

/** `GET /api/packages`. */
export type PackagesOverview = {
  library: { path: string | null; source: 'env' | 'preference' | 'default'; packages: InstalledPackage[] };
  project: { path: string; packages: InstalledPackage[] } | null;
  pins: PinnedPackage[] | null;
  pinsProblem?: string;
  /**
   * The package this project is (the `package` block of its
   * `fluidcad.json`): what the top bar's Publish button is about. Null for
   * a plain project and outside a project.
   */
  package: { name: string; version: string } | null;
  /**
   * Why the `package` block couldn't be read. The project still counts as
   * a package (the button is Publish, and the dialog opens on this sentence).
   */
  packageProblem?: string;
  /** Pinned name → the newest version above the pin, from the library or the hub (H10). */
  updates?: Record<string, string>;
  /** Where each of `updates` is: `library` when the library holds it, else `hub`. */
  updatesFrom?: Record<string, 'library' | 'hub'>;
  /** Pinned name → what the hub's owner said about it (H12): the package deprecated. Only pins with something to say. */
  hubMarks?: Record<string, HubPinMarks>;
  problems: PackageProblem[];
  defaultTarget: PackageTarget;
  /** What the folder the library just left still holds. */
  libraryOffer?: { path: string; packages: { name: string; version: string }[] } | null;
};

/**
 * `POST /api/packages/install`: the package installs under its manifest's
 * name. `upgrade` lets a pin of an older version move to this one (the Hub
 * panel's "Upgrade to X", H11 decision 7).
 */
export type PackageInstallRequest = { token: string; target: PackageTarget; replace?: boolean; pin?: boolean; upgrade?: boolean };

/** `POST /api/packages/install`. */
export type PackageInstallOutcome = {
  target: PackageTarget;
  name: string;
  version: string;
  directory: string;
  integrity: string;
  status: 'installed' | 'unchanged' | 'replaced';
  pin: 'pinned' | 'unchanged' | null;
};

/** One package of a library-folder copy. */
export type PackageFolderCopy = { name: string; version: string; status: 'installed' | 'unchanged' | 'refused'; error?: string };

/** A refusal from a package route: its sentence, and the code (`conflict` offers Replace). */
export type PackageRefusal = { ok: false; status: number; error: string; code?: string };

export type PackageResult<T> = ({ ok: true } & T) | PackageRefusal;

/**
 * The package routes, as one object the package UI is handed (tests give
 * it a fake). Every call answers a result rather than throwing: a refusal
 * carries the server's sentence, which the UI shows as it is.
 */
export interface PackagesClient {
  overview(): Promise<PackagesOverview | null>;
  install(request: PackageInstallRequest): Promise<PackageResult<{ outcome: PackageInstallOutcome }>>;
  discard(token: string): Promise<void>;
  copy(name: string, version: string, to: PackageTarget): Promise<PackageResult<{}>>;
  remove(name: string, version: string, target: PackageTarget): Promise<PackageResult<{ strandedPin: PinnedPackage | null }>>;
  /** Takes a package out of the project altogether: its copy and its pin. */
  drop(name: string): Promise<PackageResult<{}>>;
  copyLibraryOffer(): Promise<PackageResult<{ copies: PackageFolderCopy[] }>>;
  dismissLibraryOffer(): Promise<void>;
  /** Save preferences and hear the answer: a refused library folder comes back with its reason. */
  savePreferences(patch: Partial<UserPreferences>): Promise<PackageResult<{ prefs: UserPreferences }>>;
  /** Where an inspected archive's feature icon is served. */
  inspectedIconUrl(token: string, featureId: string): string;
}

/** {@link PackagesClient} over the engine's HTTP routes. */
export class HttpPackagesClient implements PackagesClient {
  async overview(): Promise<PackagesOverview | null> {
    return getJson<PackagesOverview>('api/packages');
  }

  async install(request: PackageInstallRequest): Promise<PackageResult<{ outcome: PackageInstallOutcome }>> {
    const answer = await HttpPackagesClient.sendJson('api/packages/install', 'POST', request);
    return answer.ok === false ? answer : { ok: true, outcome: answer.body as PackageInstallOutcome };
  }

  async discard(token: string): Promise<void> {
    await HttpPackagesClient.sendJson('api/packages/discard', 'POST', { token });
  }

  async copy(name: string, version: string, to: PackageTarget): Promise<PackageResult<{}>> {
    const answer = await HttpPackagesClient.sendJson('api/packages/copy', 'POST', { name, version, to });
    return answer.ok === false ? answer : { ok: true };
  }

  async remove(name: string, version: string, target: PackageTarget): Promise<PackageResult<{ strandedPin: PinnedPackage | null }>> {
    const answer = await HttpPackagesClient.send(`api/packages/${name}/${encodeURIComponent(version)}?target=${target}`, { method: 'DELETE' });
    return answer.ok === false ? answer : { ok: true, strandedPin: (answer.body as { strandedPin?: PinnedPackage | null }).strandedPin ?? null };
  }

  async drop(name: string): Promise<PackageResult<{}>> {
    const answer = await HttpPackagesClient.send(`api/packages/${name}?target=project&unpin=1`, { method: 'DELETE' });
    return answer.ok === false ? answer : { ok: true };
  }

  async copyLibraryOffer(): Promise<PackageResult<{ copies: PackageFolderCopy[] }>> {
    const answer = await HttpPackagesClient.send('api/packages/library-offer', { method: 'POST' });
    return answer.ok === false ? answer : { ok: true, copies: (answer.body as { copies: PackageFolderCopy[] }).copies };
  }

  async dismissLibraryOffer(): Promise<void> {
    await HttpPackagesClient.send('api/packages/library-offer', { method: 'DELETE' });
  }

  async savePreferences(patch: Partial<UserPreferences>): Promise<PackageResult<{ prefs: UserPreferences }>> {
    const answer = await HttpPackagesClient.sendJson('api/preferences', 'POST', patch);
    return answer.ok === false ? answer : { ok: true, prefs: answer.body as UserPreferences };
  }

  inspectedIconUrl(token: string, featureId: string): string {
    return `api/packages/inspected-icon?${new URLSearchParams({ token, id: featureId }).toString()}`;
  }

  private static sendJson(url: string, method: string, body: unknown) {
    return HttpPackagesClient.send(url, { method, headers: JSON_HEADERS, body: JSON.stringify(body) });
  }

  /** One request: the parsed body on success, the server's sentence (or a network one) otherwise. */
  private static async send(url: string, init: RequestInit): Promise<{ ok: true; body: unknown } | PackageRefusal> {
    try {
      const res = await engineFetch(url, init);
      const body = await res.json().catch(() => null) as { error?: string; code?: string } | null;
      if (!res.ok) {
        return { ok: false, status: res.status, error: body?.error ?? `The engine answered ${res.status}.`, ...(body?.code ? { code: body.code } : {}) };
      }
      return { ok: true, body };
    } catch (err: any) {
      return { ok: false, status: 0, error: `The engine didn't answer: ${err?.message ?? String(err)}` };
    }
  }
}

// ---------------------------------------------------------------------------
// The hub, through the engine (H10's bridge; the UI never calls the hub)
// ---------------------------------------------------------------------------

/** What this machine has of a hub package: every installed version (oldest first), the project's pin, and a newer version the hub offers. */
export type HubLocalMarks = { installed: string[]; pinned: string | null; updateAvailable: string | null };

/** `GET /api/hub/status`. */
export type HubStatus = {
  hubUrl: string;
  reachable: boolean;
  /** Who the stored credential is; `handle` null when the hub couldn't say. Null when signed out. */
  signedIn: { handle: string | null } | null;
  /** This engine's FluidCAD version and feature SDK. */
  engine: string;
  sdk: number;
};

export type HubSort = 'relevance' | 'installs' | 'likes' | 'updated' | 'newest';
export type HubOrder = 'asc' | 'desc';
export type HubContents = 'features' | 'parts' | 'assemblies';
export type HubUnits = 'metric' | 'imperial';

/** One package in the search results, as the engine hands it on. */
export type HubSearchRow = {
  fullName: string;
  scope: string;
  name: string;
  version: string;
  description: string | null;
  /** The card image on the engine's proxy path, or null. */
  cardImageUrl: string | null;
  features: { id: string; label: string; iconUrl: string | null }[];
  moreFeatures: number;
  counts: { features: number; parts: number; assemblies: number };
  likes: number;
  installs: number;
  publisher: { handle: string };
  updatedAt: string;
  license: string | null;
  deprecated: string | null;
  minEngine: string;
  /** Absent from a hub older than the H10 follow-up. */
  sdkVersion?: number;
  /** Whether this FluidCAD runs it; null when the search named no engine. */
  compatible: boolean | null;
  local: HubLocalMarks;
};

/** The canonical request a search answer echoes. */
export type HubSearchEcho = {
  q: string;
  words: string[];
  scopes: string[];
  contents: HubContents[];
  keywords: string[];
  units: HubUnits[];
  licenses: string[];
  engine: string | null;
  sdk: number | null;
  compatible: boolean;
  sort: HubSort;
  /** Absent from a hub older than H11. */
  order?: HubOrder;
  page: number;
  limit: number;
};

/** The hub's facets the panel shows (the hub also counts keywords, which the panel doesn't filter by). */
export type HubFacets = {
  contents: { features: number; parts: number; assemblies: number };
  units: { metric: number; imperial: number };
  licenses: { value: string; count: number; label: string }[];
  compatible: { count: number } | null;
};

/** `GET /api/hub/search`. */
export type HubSearchAnswer = {
  request: HubSearchEcho;
  total: number;
  capped: boolean;
  page: number;
  limit: number;
  results: HubSearchRow[];
  facets: HubFacets;
};

/**
 * What the panel asks: the hub's own names; null leaves a value to the hub.
 * No keyword filter: keywords only feed the hub's matching of `q` (the
 * user, 2026-10-12).
 */
export type HubSearchParams = {
  q: string;
  contents: HubContents[];
  units: HubUnits[];
  license: string[];
  sort: HubSort | null;
  order: HubOrder | null;
  page: number;
};

export type HubCatalogFeature = {
  id: string;
  exportName: string;
  label: string;
  description: string | null;
  module: string;
  group: string | null;
  kind: string | null;
  icon: string | null;
  iconUrl: string | null;
  paramCount: number;
};

export type HubCatalogModel = {
  exportName: string;
  name: string;
  module: string;
  folder: 'parts' | 'assemblies';
  kind: 'part' | 'assembly';
  exportKind: 'value' | 'factory';
  paramCount: number;
};

export type HubVersionSummary = {
  version: string;
  status: 'uploading' | 'draft' | 'in_review' | 'rejected' | 'published';
  prerelease: boolean;
  integrity: string | null;
  size: number | null;
  engine: string | null;
  minEngine: string | null;
  sdkVersion: number | null;
  notes: string;
  publishedAt: string | null;
  removed: { at: string; reason: string | null } | null;
  isLatest: boolean;
};

export type HubMedia = { id: string; url: string; caption: string; isCard: boolean; modelModule: string | null; width: number; height: number; position: number };

/** `GET /api/hub/packages/@s/n`: what the panel reads of the hub's detail. */
export type HubPackage = {
  name: string;
  access: 'public' | 'owner' | 'admin';
  publisher: string | null;
  description: string | null;
  keywords: string[];
  homepage: string | null;
  deprecatedMessage: string | null;
  counts: { installs: number; likes: number; comments: number };
  latestVersion: string | null;
  latest: {
    version: string;
    integrity: string;
    size: number;
    unpackedSize: number;
    engine: string;
    minEngine: string;
    sdkVersion: number;
    unit: string;
    notes: string;
    license: string | null;
    publishedAt: string | null;
    features: HubCatalogFeature[];
    models: HubCatalogModel[];
  } | null;
  versions: HubVersionSummary[];
  compatibility: { engine: string | null; sdk: number | null; latestCompatible: boolean; newestCompatible: string | null } | null;
  listing: { license: string | null; homepageUrl: string | null; repositoryUrl: string | null; media: HubMedia[] };
  updatedAt: string;
  local: HubLocalMarks;
};

/** One value of a feature, as its manifest declares it (the parameter table reads it as data). */
export type HubParamSpec = Record<string, unknown> & { label?: string };

/** `GET /api/hub/packages/@s/n/versions/<v>`: one version's manifest, notes and README path. */
export type HubVersion = {
  name: string;
  version: string;
  status: HubVersionSummary['status'];
  access: 'public' | 'owner' | 'admin';
  integrity: string | null;
  engine: string | null;
  minEngine: string | null;
  sdkVersion: number | null;
  unit: string | null;
  size: number | null;
  notes: string;
  publishedAt: string | null;
  isLatest: boolean;
  /** The README on the engine's file proxy, or null. */
  readmeUrl: string | null;
  manifest: {
    features: { id: string; exportName: string; module: string; meta: Record<string, unknown> & { params?: Record<string, HubParamSpec>; label?: string } }[];
    parts: { exportName: string; module: string; name: string; kind: 'part' | 'assembly'; exportKind: 'value' | 'factory'; params: { name: string; label?: string; type?: string; defaultValue?: unknown }[] }[];
  } | null;
  local: HubLocalMarks;
};

/** `POST /api/hub/inspect`: the inspection the install route's token belongs to, with the hub's sentences. */
export type HubInspection = PackageInspection & {
  notes: string[];
  source: { hub: string; status: string; access: 'public' | 'owner' | 'admin' };
};

/** A refusal from the bridge carries its code: `hub-unreachable` is the offline state. */
export type HubResult<T> = PackageResult<T>;

/**
 * `GET`/`POST`/`DELETE api/hub/login` (H11 follow-up 2): one sign-in from
 * the app, run by the engine as `fluidcad login` runs it. `pending` waits
 * for the browser (`authorizeUrl` is the page to open); the others have
 * ended, `error` saying how for all but `signed-in`.
 */
export type HubLoginState = {
  id: string;
  hub: string;
  status: 'pending' | 'signed-in' | 'denied' | 'expired' | 'cancelled' | 'failed';
  authorizeUrl: string | null;
  startedAt: string;
  expiresAt: string;
  handle: string | null;
  code: string | null;
  error: string | null;
};

/**
 * `POST api/hub/logout` (H11 follow-up 3): signing out from the app, run by
 * the engine as `fluidcad logout` runs it. The saved credentials are gone
 * whatever the outcome; `not-revoked` says the hub couldn't revoke the
 * token (`reason`; `unreachable` when it didn't answer rather than
 * refused), and `envToken` that `FLUIDCAD_HUB_TOKEN` still signs requests.
 */
export type HubLogoutResult = {
  hub: string;
  outcome: 'revoked' | 'already-revoked' | 'not-revoked' | 'not-signed-in';
  handle: string | null;
  email: string | null;
  reason: string | null;
  unreachable: boolean;
  envToken: boolean;
};

/**
 * `GET api/hub/packages/@s/n/me` (H13): what only the signed-in account sees
 * about a package: whether it likes it, its lists (each with whether it
 * holds the package) and the package's comments it marked helpful.
 */
export type HubSocialState = {
  package: string;
  liked: boolean;
  lists: { slug: string; title: string; isPublic: boolean; items: number; contains: boolean }[];
  helpful: string[];
};

/** `PUT`/`DELETE api/hub/packages/@s/n/like`: whether the account likes it now, and the package's count after the change. */
export type HubLikeState = { package: string; liked: boolean; likes: number };

/**
 * The bridge's routes as one object the Hub panel is handed (tests give it
 * a fake, `ui/tests/fixtures/fake-hub-client.ts`). Like the packages client,
 * every call answers a result rather than throwing; an aborted search
 * answers a refusal with status 0 and code `aborted`.
 */
export interface HubClient {
  status(): Promise<HubResult<{ status: HubStatus }>>;
  search(params: HubSearchParams, signal?: AbortSignal): Promise<HubResult<{ answer: HubSearchAnswer }>>;
  package(name: string): Promise<HubResult<{ pkg: HubPackage }>>;
  version(name: string, version: string): Promise<HubResult<{ version: HubVersion }>>;
  /** A README (or any text file) through the engine's file proxy. */
  text(url: string): Promise<HubResult<{ text: string }>>;
  inspect(request: { name: string; version: string | null; target: PackageTarget }, signal?: AbortSignal): Promise<HubResult<{ inspection: HubInspection }>>;
  /** Start signing in (or answer the sign-in already waiting); refused with `hub-unreachable` when the hub doesn't answer. */
  login(): Promise<HubResult<{ login: HubLoginState; resumed: boolean }>>;
  /** The sign-in waiting or last ended in the engine; null when there was none. */
  loginState(): Promise<HubResult<{ login: HubLoginState | null }>>;
  /** Stop the waiting sign-in. */
  cancelLogin(): Promise<HubResult<{ login: HubLoginState | null }>>;
  /** Sign this computer out of the hub: the saved token revoked there, then forgotten. */
  logout(): Promise<HubResult<{ logout: HubLogoutResult }>>;
  /**
   * The signed-in account's own state on `name`. It acts as the account:
   * `signed-out` (no sign-in, or one the hub refused), `sign-in-again` (a
   * sign-in older than likes), never an anonymous answer.
   */
  socialState(name: string): Promise<HubResult<{ state: HubSocialState }>>;
  /**
   * Like (`liked`) or stop liking `name`; idempotent. Refused as
   * {@link socialState} is, and with `forbidden`, `not-found`,
   * `rate-limited` or `hub-unreachable`.
   */
  setLiked(name: string, liked: boolean): Promise<HubResult<{ like: HubLikeState }>>;
}

/** {@link HubClient} over the engine's `/api/hub/*` routes. */
/**
 * Per-project UI choices the engine keeps in the project's
 * `.fluidcad/ui-state.json` (H12: `GET`/`PATCH api/project/ui-state`):
 * what a surface remembers for this project across reloads and restarts,
 * in every host (the desktop shell, a browser tab, VS Code's webview and
 * Neovim's page all talk to the same engine). Failures read as nothing
 * remembered and are never thrown: a forgotten choice is a papercut.
 */
export type ProjectUiState = { hubInstallTarget: PackageTarget | null };

export class ProjectUiStateClient {
  async load(): Promise<ProjectUiState | null> {
    try {
      const res = await engineFetch('api/project/ui-state');
      return res.ok ? ((await res.json()) as ProjectUiState) : null;
    } catch {
      return null;
    }
  }

  async save(patch: Partial<ProjectUiState>): Promise<boolean> {
    try {
      const res = await engineFetch('api/project/ui-state', { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify(patch) });
      return res.ok;
    } catch {
      return false;
    }
  }
}

export class HttpHubClient implements HubClient {
  async status(): Promise<HubResult<{ status: HubStatus }>> {
    const answer = await HttpHubClient.send('api/hub/status', {});
    return answer.ok === false ? answer : { ok: true, status: answer.body as HubStatus };
  }

  async search(params: HubSearchParams, signal?: AbortSignal): Promise<HubResult<{ answer: HubSearchAnswer }>> {
    const query = HttpHubClient.searchQuery(params);
    const answer = await HttpHubClient.send(`api/hub/search${query ? `?${query}` : ''}`, { signal });
    return answer.ok === false ? answer : { ok: true, answer: answer.body as HubSearchAnswer };
  }

  async package(name: string): Promise<HubResult<{ pkg: HubPackage }>> {
    const answer = await HttpHubClient.send(`api/hub/packages/${HttpHubClient.namePath(name)}`, {});
    return answer.ok === false ? answer : { ok: true, pkg: answer.body as HubPackage };
  }

  async version(name: string, version: string): Promise<HubResult<{ version: HubVersion }>> {
    const answer = await HttpHubClient.send(`api/hub/packages/${HttpHubClient.namePath(name)}/versions/${encodeURIComponent(version)}`, {});
    return answer.ok === false ? answer : { ok: true, version: answer.body as HubVersion };
  }

  async text(url: string): Promise<HubResult<{ text: string }>> {
    try {
      const res = await engineFetch(url);
      if (!res.ok) {
        const body = await res.json().catch(() => null) as { error?: string; code?: string } | null;
        return { ok: false, status: res.status, error: body?.error ?? `The engine answered ${res.status}.`, ...(body?.code ? { code: body.code } : {}) };
      }
      return { ok: true, text: await res.text() };
    } catch (err: any) {
      return { ok: false, status: 0, error: `The engine didn't answer: ${err?.message ?? String(err)}` };
    }
  }

  async inspect(request: { name: string; version: string | null; target: PackageTarget }, signal?: AbortSignal): Promise<HubResult<{ inspection: HubInspection }>> {
    const answer = await HttpHubClient.send('api/hub/inspect', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(request), signal });
    return answer.ok === false ? answer : { ok: true, inspection: answer.body as HubInspection };
  }

  async login(): Promise<HubResult<{ login: HubLoginState; resumed: boolean }>> {
    const answer = await HttpHubClient.send('api/hub/login', { method: 'POST', headers: JSON_HEADERS, body: '{}' });
    if (answer.ok === false) {
      return answer;
    }
    const body = answer.body as { login: HubLoginState; resumed: boolean };
    return { ok: true, login: body.login, resumed: body.resumed };
  }

  async loginState(): Promise<HubResult<{ login: HubLoginState | null }>> {
    const answer = await HttpHubClient.send('api/hub/login', {});
    return answer.ok === false ? answer : { ok: true, login: (answer.body as { login: HubLoginState | null }).login };
  }

  async cancelLogin(): Promise<HubResult<{ login: HubLoginState | null }>> {
    const answer = await HttpHubClient.send('api/hub/login', { method: 'DELETE' });
    return answer.ok === false ? answer : { ok: true, login: (answer.body as { login: HubLoginState | null }).login };
  }

  async logout(): Promise<HubResult<{ logout: HubLogoutResult }>> {
    const answer = await HttpHubClient.send('api/hub/logout', { method: 'POST', headers: JSON_HEADERS, body: '{}' });
    return answer.ok === false ? answer : { ok: true, logout: (answer.body as { logout: HubLogoutResult }).logout };
  }

  async socialState(name: string): Promise<HubResult<{ state: HubSocialState }>> {
    const answer = await HttpHubClient.send(`api/hub/packages/${HttpHubClient.namePath(name)}/me`, {});
    return answer.ok === false ? answer : { ok: true, state: answer.body as HubSocialState };
  }

  async setLiked(name: string, liked: boolean): Promise<HubResult<{ like: HubLikeState }>> {
    const answer = await HttpHubClient.send(`api/hub/packages/${HttpHubClient.namePath(name)}/like`, { method: liked ? 'PUT' : 'DELETE' });
    return answer.ok === false ? answer : { ok: true, like: answer.body as HubLikeState };
  }

  /** The panel's parameters as the bridge reads them: repeated keys for the lists, defaults left out. */
  static searchQuery(params: HubSearchParams): string {
    const query = new URLSearchParams();
    if (params.q.trim() !== '') {
      query.set('q', params.q.trim());
    }
    for (const key of ['contents', 'units', 'license'] as const) {
      for (const value of params[key]) {
        query.append(key, value);
      }
    }
    if (params.sort) {
      query.set('sort', params.sort);
    }
    if (params.order) {
      query.set('order', params.order);
    }
    if (params.page > 1) {
      query.set('page', String(params.page));
    }
    return query.toString();
  }

  /** `@acme/kit` → `@acme/kit` with each part encoded (the scope keeps its `@`). */
  private static namePath(name: string): string {
    return name.split('/').map((part) => encodeURIComponent(part).replace(/^%40/, '@')).join('/');
  }

  private static async send(url: string, init: RequestInit): Promise<{ ok: true; body: unknown } | PackageRefusal> {
    try {
      const res = await engineFetch(url, init);
      const body = await res.json().catch(() => null) as { error?: string; code?: string } | null;
      if (!res.ok) {
        return { ok: false, status: res.status, error: body?.error ?? `The engine answered ${res.status}.`, ...(body?.code ? { code: body.code } : {}) };
      }
      return { ok: true, body };
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        return { ok: false, status: 0, error: 'Cancelled.', code: 'aborted' };
      }
      return { ok: false, status: 0, error: `The engine didn't answer: ${err?.message ?? String(err)}` };
    }
  }
}

// ---------------------------------------------------------------------------
// Publishing the project's package (ui-packages-plan N3/N4): the Publish
// dialog over the engine's `/api/publish/*` routes, which run `fluidcad
// publish`'s own `HubPublisher` and pack once.
// ---------------------------------------------------------------------------

/** Where a session stands; the first five are running, nothing else may start meanwhile. */
export type HubAppPublishStatus = 'checking' | 'packing' | 'awaiting-confirm' | 'uploading' | 'verifying' | 'done' | 'declined' | 'failed';

export const HUB_APP_PUBLISH_RUNNING: readonly HubAppPublishStatus[] = ['checking', 'packing', 'awaiting-confirm', 'uploading', 'verifying'];

/**
 * Why a session ended `failed` or `declined`, and every publish route's
 * refusal body: the sentence in the dialog's words, and the code it acts
 * on — `signed-out` (Sign in), `version-exists` / `version-not-greater`
 * (bump; `details.highest`), `in-review` / `open-version-exists`
 * (Withdraw; `details.version`, `details.status`), `unsaved-changes`
 * (save first), `not-a-package` / `bad-config` (the block problem),
 * `forbidden`, `email-unverified`, `publishing-closed`, `cli-too-old`,
 * `no-models`, the hub's limits (`archive-too-large`, `notes-too-long`, …),
 * `nothing-open`, `integrity-mismatch`, `hub-unreachable`, `cancelled` and
 * `confirm-timeout` (declined), `publish-running`, `nothing-to-confirm`,
 * `hub-config`.
 */
export type HubAppPublishRefusal = { message: string; code: string; details?: unknown };

/** What the archive holds, as the pack found it. */
export type HubPublishContents = {
  features: { id: string; exportName: string; module: string }[];
  parts: { exportName: string; name: string; module: string; params: number }[];
  assemblies: { exportName: string; name: string; module: string; params: number }[];
  models: number;
  docs: string[];
  /** The workspaces the package declares; what a package with nothing else holds. */
  workspaces?: { id: string; title: string }[];
};

/** A field without a useful description (`FeatureDocs`' gap): the feature itself, one of its values, or a part's or assembly's parameter. */
export type HubPublishDocGap = {
  kind: 'feature' | 'value' | 'param';
  /** The feature's id, or the part's or assembly's export name. */
  owner: string;
  name: string;
  label: string;
  reason: 'missing' | 'repeats-label' | 'too-long';
};

/**
 * Something pack noticed but packed anyway; never a refusal.
 * `undocumented-fields` carries its `fields`; `docs-link` its `target` and `line`.
 */
export type HubPublishWarning = { code: string; file: string; message: string; target?: string; line?: number; fields?: HubPublishDocGap[] };

/** What is, or was, uploaded: what `fluidcad publish` prints before `Upload it?`. */
export type HubPublishSummary = {
  hub: string;
  handle: string;
  name: string;
  version: string;
  /** The archive in bytes. */
  size: number;
  /** Files in the archive, `manifest.json` included. */
  files: number;
  integrity: string;
  contents: HubPublishContents;
  warnings: HubPublishWarning[];
  /** `draft` for a package's first version (finished in the browser), else `in_review`. */
  becomes: 'draft' | 'in_review';
  /** A draft of this version is on the hub: the upload replaces its archive, and the wizard keeps its edits. */
  replacesDraft: boolean;
  notes: string | null;
  dryRun: boolean;
};

/** The hub's answer to an upload. */
export type HubUploadResult = {
  name: string;
  version: string;
  /** `draft`: the package's first version, finished in the wizard; `in_review`: submitted for review. */
  status: 'draft' | 'in_review';
  /** The first-publish wizard, for a `draft`. */
  wizardUrl: string | null;
  /** The owner's status page, for a version `in_review`. */
  reviewUrl: string | null;
  integrity: string;
  size: number;
  unpackedSize: number;
  /** A draft of this version was replaced. */
  replaced: boolean;
  dryRun: boolean;
};

/** `GET api/publish`: one publish, as the page follows it. */
export type HubAppPublishState = {
  id: string;
  /** The hub's origin. */
  hub: string;
  status: HubAppPublishStatus;
  dryRun: boolean;
  notes: string | null;
  startedAt: string;
  /** While `awaiting-confirm`: when it is declined on its own. */
  confirmBy: string | null;
  /** From `awaiting-confirm` on (a dry run: from `uploading` on). */
  summary: HubPublishSummary | null;
  /** While `uploading`: the bytes sent so far. */
  progress: { sent: number; total: number } | null;
  /** `done`: the hub's answer. */
  result: HubUploadResult | null;
  /** `failed`: the refusal; `declined`: why (`cancelled`, `confirm-timeout`). */
  error: HubAppPublishRefusal | null;
};

/** `POST api/publish`'s body. */
export type HubAppPublishRequest = { notes?: string | null; dryRun?: boolean };

/** `GET api/publish/package`: the dialog's header (U7: a broken block is still a package project, with its problem). */
export type HubAppPublishPackage = {
  package: { name: string; version: string } | null;
  problem: string | null;
};

export type HubVersionState = 'uploading' | 'draft' | 'in_review' | 'rejected' | 'published';

/** One version as its owner sees it (the hub's `VersionStatus`): the fields the dialog shows. */
export type HubVersionStatus = {
  name: string;
  version: string;
  status: HubVersionState;
  /** The first-publish wizard, for a `draft`. */
  wizardUrl: string | null;
  /** The owner's status page, for any other state. */
  reviewUrl: string | null;
  /** For a draft: when it may be deleted if nothing changes. */
  draftExpiresAt: string | null;
  submittedAt: string | null;
  publishedAt: string | null;
  reviewedAt: string | null;
  /** Why a reviewer rejected the version. */
  reviewNote: string | null;
  integrity: string | null;
  notes: string;
  size: number | null;
  createdAt: string;
  updatedAt: string;
};

/** The package as its owner sees it (the hub's `PackageDetail`): what `fluidcad publish --status` reads. */
export type HubPackageStatus = {
  name: string;
  /** `active`, or what the hub's admins made it. */
  status: string;
  /** The draft, in-review or uploading version, if any. */
  openVersion: HubVersionStatus | null;
  /** The most recent rejection above the highest published version, with its reason. */
  rejectedVersion: HubVersionStatus | null;
  /** What installs by name get; null until a version is approved. */
  latestVersion: string | null;
  /** The highest published version, removed ones included: an upload must be greater. */
  highestVersion: string | null;
};

/** `GET api/publish/status`: where the package stands on the hub. */
export type HubPublishStatus = {
  name: string;
  /** Null when the hub has no such package for this account (nothing uploaded yet). */
  package: HubPackageStatus | null;
  /** The latest published version, when there is one. */
  latest: HubVersionStatus | null;
};

/** `POST api/publish/version`: what the block's version became. */
export type PackageVersionChange = { name: string; from: string; to: string; configPath: string };

/** A refusal from a publish route: the sentence, the code ({@link HubAppPublishRefusal}) and its details. */
export type PublishRefusal = { ok: false; status: number; error: string; code: string; details?: unknown };

export type PublishResult<T> = ({ ok: true } & T) | PublishRefusal;

/**
 * The publish routes as one object the Publish dialog is handed (tests give
 * it a fake, `ui/tests/fixtures/fake-publish-client.ts`). Every call answers
 * a result rather than throwing; a refusal carries the engine's sentence
 * and code. A preflight refusal is **not** a refusal here: `start` answers
 * `ok` with `publish.status === 'failed'` and the refusal in `publish.error`.
 */
export interface PublishClient {
  /** The project's `package` block, or its problem. */
  packageInfo(): Promise<PublishResult<{ package: HubAppPublishPackage }>>;
  /** Where the package stands on the hub; `signed-out` (401) without credentials. */
  status(): Promise<PublishResult<{ status: HubPublishStatus }>>;
  /** Begin a publish; answers once the preflight is through (`packing`, or `failed`). 409 `publish-running` while one runs. */
  start(request: HubAppPublishRequest): Promise<PublishResult<{ publish: HubAppPublishState }>>;
  /** The session running or last ended; null for none. */
  current(): Promise<PublishResult<{ publish: HubAppPublishState | null }>>;
  /** Upload what an `awaiting-confirm` session packed. */
  confirm(): Promise<PublishResult<{ publish: HubAppPublishState }>>;
  /** Stop a session before anything is sent. */
  cancel(): Promise<PublishResult<{ publish: HubAppPublishState | null }>>;
  /** Withdraw the draft or the version in review. */
  withdraw(): Promise<PublishResult<{ withdrawn: HubVersionStatus }>>;
  /** Bump the block's version: `major`, `minor`, `patch` or a version. */
  bumpVersion(spec: string): Promise<PublishResult<{ change: PackageVersionChange }>>;
}

/** {@link PublishClient} over the engine's `/api/publish/*` routes. */
export class HttpPublishClient implements PublishClient {
  async packageInfo(): Promise<PublishResult<{ package: HubAppPublishPackage }>> {
    const answer = await HttpPublishClient.send('api/publish/package', {});
    return answer.ok === false ? answer : { ok: true, package: answer.body as HubAppPublishPackage };
  }

  async status(): Promise<PublishResult<{ status: HubPublishStatus }>> {
    const answer = await HttpPublishClient.send('api/publish/status', {});
    return answer.ok === false ? answer : { ok: true, status: answer.body as HubPublishStatus };
  }

  async start(request: HubAppPublishRequest): Promise<PublishResult<{ publish: HubAppPublishState }>> {
    const answer = await HttpPublishClient.send('api/publish', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(request) });
    return answer.ok === false ? answer : { ok: true, publish: (answer.body as { publish: HubAppPublishState }).publish };
  }

  async current(): Promise<PublishResult<{ publish: HubAppPublishState | null }>> {
    const answer = await HttpPublishClient.send('api/publish', {});
    return answer.ok === false ? answer : { ok: true, publish: (answer.body as { publish: HubAppPublishState | null }).publish };
  }

  async confirm(): Promise<PublishResult<{ publish: HubAppPublishState }>> {
    const answer = await HttpPublishClient.send('api/publish/confirm', { method: 'POST', headers: JSON_HEADERS, body: '{}' });
    return answer.ok === false ? answer : { ok: true, publish: (answer.body as { publish: HubAppPublishState }).publish };
  }

  async cancel(): Promise<PublishResult<{ publish: HubAppPublishState | null }>> {
    const answer = await HttpPublishClient.send('api/publish', { method: 'DELETE' });
    return answer.ok === false ? answer : { ok: true, publish: (answer.body as { publish: HubAppPublishState | null }).publish };
  }

  async withdraw(): Promise<PublishResult<{ withdrawn: HubVersionStatus }>> {
    const answer = await HttpPublishClient.send('api/publish/withdraw', { method: 'POST', headers: JSON_HEADERS, body: '{}' });
    return answer.ok === false ? answer : { ok: true, withdrawn: (answer.body as { withdrawn: HubVersionStatus }).withdrawn };
  }

  async bumpVersion(spec: string): Promise<PublishResult<{ change: PackageVersionChange }>> {
    const answer = await HttpPublishClient.send('api/publish/version', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ spec }) });
    return answer.ok === false ? answer : { ok: true, change: answer.body as PackageVersionChange };
  }

  /** One request: the parsed body on success, the engine's refusal (sentence, code, details) or a network one otherwise. */
  private static async send(url: string, init: RequestInit): Promise<{ ok: true; body: unknown } | PublishRefusal> {
    try {
      const res = await engineFetch(url, init);
      const body = await res.json().catch(() => null) as { error?: string; code?: string; details?: unknown } | null;
      if (!res.ok) {
        const refusal: PublishRefusal = { ok: false, status: res.status, error: body?.error ?? `The engine answered ${res.status}.`, code: body?.code ?? 'internal' };
        if (body?.details !== undefined) {
          refusal.details = body.details;
        }
        return refusal;
      }
      return { ok: true, body };
    } catch (err: any) {
      return { ok: false, status: 0, error: `The engine didn't answer: ${err?.message ?? String(err)}`, code: 'engine-unreachable' };
    }
  }
}

// ---------------------------------------------------------------------------
// HTML views: the pages agents show in the Page workspace and the pages of
// `.html` files' tabs, which the server holds and serves isolated under
// `/api/html-view/<id>/` (docs/workspace-panels-plan.md, 2.9).
// ---------------------------------------------------------------------------

/** The HTML views the server holds, the newest first (`GET /api/html-view`). Throws when it cannot be read. */
export async function listHtmlViews(): Promise<HtmlViewEntry[]> {
  const res = await engineFetch('api/html-view');
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const body = await res.json();
  return Array.isArray(body) ? body : [];
}

/**
 * Show a project `.html` / `.htm` file as its tab's view (`POST
 * /api/html-view` with its path and `tab`): the page of the file whose tab
 * is active. The server keeps one such view per file, replaced in place,
 * and answers it as it lists it. Throws, with the server's sentence when it
 * gave one, when the file cannot be shown (gone, too large, outside the
 * project).
 */
export async function showHtmlFile(request: HtmlViewFileRequest): Promise<HtmlViewEntry> {
  const res = await engineFetch('api/html-view', {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify(request),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(typeof body?.error === 'string' && body.error !== '' ? body.error : `HTTP ${res.status}`);
  }
  return body;
}

/**
 * What a view's frame said — it loaded, a script error — passed to the
 * server (`POST /api/html-view/:id/report`), which answers an agent's
 * `show_html` with it. A refusal (the view gone) is no error here.
 */
export async function reportHtmlView(id: string, report: HtmlViewReport): Promise<void> {
  await engineFetch(`api/html-view/${encodeURIComponent(id)}/report`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify(report),
  });
}
