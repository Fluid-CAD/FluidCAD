// Shapes, measurements, exports and preferences as the server answers them.

import type { LengthUnit } from '../units/units';
import type { ProjectMaterials } from './materials';
import type { PackageTarget } from './packages';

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
