import type { LengthUnit } from './project-config.ts';
import type { ObjectBuildWarning, SentDrawing } from './fluidcad-server/render-types.ts';
import type { TimelineEntry } from '../../lib/dist/common/timeline.js';
import type { GlobalParamsSnapshot } from './global-params/types.ts';

export type { GlobalParam, GlobalParamsFile, GlobalParamsSnapshot } from './global-params/types.ts';

// ---------------------------------------------------------------------------
// IPC: Extension → Server messages
// ---------------------------------------------------------------------------

export type ProcessFileMessage = {
  type: 'process-file';
  filePath: string;
};

export type LiveUpdateMessage = {
  type: 'live-update';
  fileName: string;
  code: string;
  /**
   * Fold the file in as a dependency of the current model instead of
   * switching the viewport to it — what the CLI watcher sends for a
   * `*.params.js` change (`docs/global-parameters-plan.md` §2.9), and an
   * editor host for a cross-file edit. A params file is never rendered as
   * the scene whatever the flag says.
   */
  keepCurrent?: boolean;
};

export type RollbackMessage = {
  type: 'rollback';
  fileName: string;
  index: number;
};

/**
 * Import a STEP file into the project's `imports/`. An editor host of 0.1.0
 * or earlier names the project `workspacePath`, which the server still reads.
 */
export type ImportFileMessage = {
  type: 'import-file';
  fileName: string;
  data: string; // base64
} & ({ projectPath: string } | { /** @deprecated The name of `projectPath` through 0.1.0. */ workspacePath: string });

/** The project an `import-file` message names, under either name. */
export function importFileProject(msg: ImportFileMessage): string {
  return 'projectPath' in msg ? msg.projectPath : msg.workspacePath;
}

export type HighlightShapeMessage = {
  type: 'highlight-shape';
  shapeId: string;
};

export type ClearHighlightMessage = {
  type: 'clear-highlight';
};

export type ShowShapePropertiesMessage = {
  type: 'show-shape-properties';
  shapeId: string;
};

/** A live instance pose from the editor's viewer — world frame, assembly unit. */
export type ExportInstancePose = {
  instanceId: string;
  position: { x: number; y: number; z: number };
  quaternion: { x: number; y: number; z: number; w: number };
};

/**
 * Where an assembly export's instance poses came from: `live` — the poses
 * the request handed in (a viewer's, after drags and mate drives); `solved`
 * — the engine's own mate solve from the statement poses; `statement` — the
 * `insert()` chains alone, on an engine that predates that solve or when it
 * could not run.
 */
export type ExportPosesSource = 'live' | 'solved' | 'statement';

export type ExportSceneMessage = {
  type: 'export-scene';
  /** Solids to export — or omit it and pass `assembly` for the whole assembly. */
  shapeIds?: string[];
  /**
   * Export the whole assembly. `poses` are optional live placements (one per
   * instance); without them every instance goes where the engine's own mate
   * solve puts it.
   */
  assembly?: { poses?: ExportInstancePose[] };
  options: {
    /** `dxf` and `svg` draw the solids' — or the whole assembly's — view on `plane` instead of writing them. */
    format: 'step' | 'stl' | 'dxf' | 'svg';
    includeColors?: boolean;
    resolution?: string;
    customLinearDeflection?: number;
    customAngularDeflectionDeg?: number;
    /** STL only: scale the mesh into mm (default) or keep document units. */
    scaleTo?: 'mm' | 'document';
    /** DXF, SVG: the standard plane the view is drawn on (`top`, `front`, `xy`, `-xz` …). Required for them. */
    plane?: string;
    /** DXF, SVG: draw the edges behind the model too, on their own dashed layer. */
    hiddenLines?: boolean;
    /** DXF, SVG: draw smooth (tangent) edges, on their own layer. */
    tangentEdges?: boolean;
    /** SVG only: the page — visible stroke width and margin, in millimetres on paper (0.25 and 5 by default). */
    svg?: { strokeWidth?: number; margin?: number };
  };
};

/**
 * Sent by the editor extension whenever its dirty-buffer set changes. Paths
 * are absolute and normalized to the same scheme the server uses elsewhere.
 * Replaces the cached set on the server — not incremental.
 */
export type EditorDirtyStateMessage = {
  type: 'editor-dirty-state';
  dirtyFiles: string[];
};

/**
 * The editor host announcing itself and its editing capabilities, sent once
 * on startup. A server that never receives one is running without an editor
 * (standalone `fluidcad serve`, hub), and the UI hides the controls that
 * need one.
 */
export type EditorHelloMessage = {
  type: 'editor-hello';
  /** `monaco` arrives over the UI WebSocket rather than IPC — same message. */
  editor: string;
  capabilities: { undoRedo: boolean };
};

/**
 * Settles a server-dispatched editor action (undo/redo) with its outcome.
 * Unlike `apply-feature-edit` there is no transform round-trip to carry the
 * ack, so it rides the IPC channel directly.
 */
export type EditAckMessage = {
  type: 'edit-ack';
  editId: string;
  error?: string;
};


export type ExtensionMessage =
  | ProcessFileMessage
  | LiveUpdateMessage
  | RollbackMessage
  | ImportFileMessage
  | HighlightShapeMessage
  | ClearHighlightMessage
  | ShowShapePropertiesMessage
  | ExportSceneMessage
  | EditorDirtyStateMessage
  | EditorHelloMessage
  | EditAckMessage;

// ---------------------------------------------------------------------------
// IPC: Server → Extension messages
// ---------------------------------------------------------------------------

export type ReadyMessage = {
  type: 'ready';
  port: number;
  url: string;
};

export type InitCompleteMessage = {
  type: 'init-complete';
  success: boolean;
  error?: string;
};

export type CompileError = {
  message: string;
  filePath?: string;
  sourceLocation?: { filePath: string; line: number; column: number };
  /**
   * The package imports the failed render refused (not pinned, not
   * installed, changed, too new for this engine), one per package — what a
   * missing package's Install action needs. Absent when none was refused.
   */
  packageProblems?: PackageProblem[];
};

/**
 * A package a project can't load, as a structured project problem:
 * `code` is the resolver's (`missing` for a pin installed in neither the
 * project copy nor the library), `version` the pinned version when there
 * is one, and `message` the sentence the render reports.
 */
export type PackageProblem = {
  code: string;
  name: string;
  version: string | null;
  message: string;
};

/**
 * Stamped on every record a `replicate()` statement produced: `of` is the
 * seed record's id (same kind as the tagged record), `statement` the
 * replicate record's id, `row` the 0-based row that produced it.
 */
export type ReplicaTag = { of: string; statement: string; row: number };

export type SerializedAssemblyInstance = {
  instanceId: string;
  partId: string;
  partName: string;
  position: { x: number; y: number; z: number };
  quaternion: { x: number; y: number; z: number; w: number };
  grounded: boolean;
  name: string;
  sourceLocation?: { filePath: string; line: number; column: number };
  /** Present on a replica produced by a `replicate()` statement. */
  replica?: ReplicaTag;
};

export type SerializedAssemblyMate = {
  mateId: string;
  type: 'fastened' | 'revolute' | 'slider' | 'cylindrical' | 'planar' | 'parallel' | 'pin-slot' | 'tangent';
  /** Connector sides — every mate type except tangent. */
  connectorA?: { instanceId: string; connectorId: string };
  connectorB?: { instanceId: string; connectorId: string };
  /** Geometry sides — tangent mates only (exposure resolved per instance). */
  geometryA?: { instanceId: string; exposeName: string };
  geometryB?: { instanceId: string; exposeName: string };
  /** Assembly-connector sides — lower-pair mates only, at most one. */
  frameA?: { connectorId: string };
  frameB?: { connectorId: string };
  status: 'satisfied' | 'redundant' | 'inconsistent';
  options?: { rotate?: number; flip?: boolean; offset?: [number, number, number]; limits?: [number, number]; propagate?: boolean };
  sourceLocation?: { filePath: string; line: number; column: number };
  /** Present on a replicated mate produced by a `replicate()` statement. */
  replica?: ReplicaTag;
};

/** One mate side as a `replicate()` statement references it. */
export type SerializedReplicateSide =
  | { kind: 'connector'; instanceId: string; connectorId: string }
  | { kind: 'frame'; connectorId: string }
  | { kind: 'geometry'; instanceId: string; exposeName: string };

/**
 * One `replicate(seed, targets, rows)` statement: the seed record, the
 * outer mate sides that vary per replica (columns), one replacement row per
 * replica, and the record each row produced.
 */
export type SerializedAssemblyReplicate = {
  replicateId: string;
  owner: string;
  seed: { instanceId?: string; occurrenceId?: string };
  targets: SerializedReplicateSide[];
  rows: SerializedReplicateSide[][];
  produced: { instanceId?: string; occurrenceId?: string }[];
  sourceLocation?: { filePath: string; line: number; column: number };
};

/**
 * One `connector('name', [x, y, z])` declared at assembly level, with its
 * built frame — or a copy a top-level `copy()` made of one: its seed's name,
 * its copy statement's location, and `copy`.
 */
export type SerializedAssemblyConnector = {
  connectorId: string;
  name: string;
  owner: string;
  origin: { x: number; y: number; z: number };
  xDirection: { x: number; y: number; z: number };
  yDirection: { x: number; y: number; z: number };
  normal: { x: number; y: number; z: number };
  sourceLocation?: { filePath: string; line: number; column: number };
  /** Present on a copy (`bay.instance(2)`): its pattern slot and its seed's id. Absent on older engines. */
  copy?: { slot: number; seedId: string };
};

/**
 * One `relation()` statement: a gear or rack-and-pinion coupling between the
 * free motions of two mates, by their ids. Absent on engines predating it.
 */
export type SerializedAssemblyRelation = {
  relationId: string;
  name?: string;
  owner: string;
  type: 'gear' | 'rack-and-pinion';
  mateA: string;
  mateB: string;
  ratio: number;
  reverse: boolean;
  sourceLocation?: { filePath: string; line: number; column: number };
};

export type SerializedAssembly = {
  instances: SerializedAssemblyInstance[];
  mates: SerializedAssemblyMate[];
  /** Absent on engines predating assembly connectors. */
  connectors?: SerializedAssemblyConnector[];
  /** Absent on engines predating `replicate()`. */
  replicates?: SerializedAssemblyReplicate[];
  /** Absent on engines predating `relation()`. */
  relations?: SerializedAssemblyRelation[];
};

/**
 * What a render of a `*.drawing.js` file made, sent with its rows
 * (`scene-rendered.drawing`, `sceneKind: 'drawing'`) — the engine's
 * `DrawingRender`, as plain data:
 *
 * - `name`: the drawing's name (`drawing('Bracket', …)`), null when the file ran none.
 * - `drawing.sheets`: the display list. One `Sheet` per `sheet()`: `name`,
 *   `size` (paper millimetres), `views` (`SheetView`: `id`, the view's
 *   frame, its curves in view coordinates as a `Drawing2D` whose entities
 *   name the model edges and faces they came from, `at`, `scale`,
 *   `tangentEdges`; a section view's `Drawing2D` also has `regions`, its
 *   cut faces as loops of curves; a broken view has `breaks`, the strips
 *   its drawing leaves out — each `axis`, `from`, `to` in the view's own
 *   coordinates and `gap` in paper millimetres — and its points are on the
 *   paper where `Sheets.toPaper` puts them, no longer `at + factor · p`),
 *   and the sheet's own `style` and
 *   `entities` (border,
 *   title block, text; each dimension's lines, arcs, arrowheads and value
 *   on the layer `dimensions`, centerlines and center marks on
 *   `centerlines`, notes and their leaders on `notes`, each with its row's
 *   id as `source` — a view's own centerlines with the view's; a section
 *   view's hatch on `hatch` as entities of kind `hatch` (`outer`, `holes`,
 *   `pattern` with `angle` and `spacing`, `origin`, and `clip` for a
 *   detail's, a cropped view's and a broken view's: a circle
 *   `{ center, radius }`, a rectangle `{ min, max }`, or a list of them),
 *   and on `section-lines` its cutting line, arrows, letters and
 *   label and a detail's boundaries, letter and label, with the view's id;
 *   on `break-lines` a broken view's break lines and a cropped view's
 *   boundary).
 *   The engine's `SvgWriter.writeSheet` writes one.
 * - `rows`: each sheet's row, then its views' and dimensions', in the
 *   order written (`DrawingRow`). `id` is the row's id in `result` and, for
 *   a view, its `SheetView.id`; `kind` is `sheet`, `view`, `projected-view`,
 *   `section-view`, `detail-view`, `auxiliary-view`,
 *   `dimension`, `centerline`, `center-mark` or `note`; `parentId` the
 *   sheet's row for a view or an annotation;
 *   `sheet` the index into
 *   `drawing.sheets`; `view` the index into that sheet's `views` (null for
 *   a view that did not build, which is on no sheet); `status` with
 *   `message` when it is `error`; `warnings`; `sourceLocation` (the file,
 *   1-based line and column); `projected` (false: the view cache answered);
 *   a sheet's `info` (format, size, orientation, standard, projection); a
 *   view's `properties`, built or not: what its statement says and what it
 *   has in the end (`model`, `orientation`, `side`, `parent` — the row id
 *   of the view it is projected from —, `aligned`, `at`, `scale`,
 *   `hiddenLines`, `tangentEdges`, `rotate`, `configuration`, the part's
 *   `configurations`), and `own`, which of them the statement sets itself
 *   (false: the default, or what a projected view has from its parent).
 *   The drawing edits (`POST /api/drawing/…`) read them.
 *   A section view's row has `section` beside them: `parent`, `label` and
 *   `ownLabel`, `flip`, `direction` (`vertical`, `horizontal` or null),
 *   `through` (the statement's points, each `{ kind: 'point', at }` or
 *   `{ kind: 'reference', reference }`), `line` (the cutting line as drawn:
 *   `model` points in the parent's plane and `paper` points, null when it
 *   did not build), `sight` (the unit direction it is seen in), `hatch`
 *   (`angle`, `spacing`, or null) and `ownHatch`; `kind` (`full`,
 *   `offset`, `half` or `unfolded`), `stepped` (its points are places the
 *   cut passes through), `half` (`end`, `start` or null), `named` (the
 *   part's `section()` it cuts at, or null) and `path` (every point of the
 *   line as drawn, corners included, `model` and `paper`; `line` holds its
 *   two ends). A detail view's row has
 *   `detail`: `parent`, `label`, `ownLabel`, `center` (a point or a
 *   reference), `radius`, and `circle` (`model`, `paper` — on the parent —
 *   and `boundary` — round the detail —, each a `center` and a `radius`);
 *   `shape` (`circle` or `rectangle`), and for a rectangle `corners` (two
 *   points or references) and `rectangle` (`model`, `paper`, `boundary`,
 *   each a `from` and a `to`) with `center`, `radius` and `circle` null.
 *   An auxiliary view's row has `auxiliary`: `parent`, `edge` (one
 *   reference or two points), `flip`, `line` (the edge, `model` and
 *   `paper`) and `sight`. Any view's row has `crop` when it is cropped
 *   (`kind` `circle` with `center`, `radius`, or `rectangle` with `from`,
 *   `to`; `boundary`; `paper`) and `breaks` when it is broken (each
 *   `direction`, `from`, `to`, `gap`, `ownGap`, and `paper`: where its two
 *   break lines are along that direction).
 *   A dimension's row has `dimension` instead: its `kind` (`linear`,
 *   `diameter`, `radius`, `angle`), the row id of the `view` it measures,
 *   its `orientation` (null for a radius, an angle and a diameter on its
 *   circle), `labelAt` (`[u, v]` in the dimension's frame, paper
 *   millimetres) and the `frame` that is read in (span, radial or angular,
 *   as `lib/drafting/dimension-label.ts` has them), its `value` — a length
 *   in the model's unit (`modelUnit`) or an angle in degrees — the `text`
 *   the sheet states, its `precision`, `prefix` and `suffix`, `supplement`
 *   (an angle measures the sector beside the one that holds both its
 *   lines), `own` (what
 *   its statement sets itself) and `dangling` — its references name
 *   nothing to measure any more, with `status: 'error'` and the reason in
 *   `message`. A `centerline` or `center-mark` row has `centerline`
 *   (`view`, `dangling`); a `note` row has `note` (`view`, `text`, `at`,
 *   `leader`, `own`, `dangling`). A dangling row that built earlier in the
 *   session has `ghost`: the sheet entities it last drew, moved along with
 *   its view, which are on no sheet.
 * - `dangling`: how many annotations are dangling.
 * - `cache`: how many views this render projected, and how many the view
 *   cache answered.
 * - `warnings`: notices about the whole drawing (the font its text is set
 *   in is not on this machine).
 * - `pages`: each sheet written as the SVG page an export of it with no
 *   option writes (`{ svg }`, text as outlines), in the sheets' order, or
 *   why it could not be written (`{ error }`): what the sheet pane draws,
 *   so the screen is the export. Absent from an engine that writes none.
 *
 * `result` of the same message lists the parts the views draw first (their
 * templates, as an assembly's), then the sheet and view rows; a sheet row
 * is the container of its views (`parentId`).
 */
export type SerializedDrawing = SentDrawing;

export type SceneRenderedMessage = {
  breakpointHit?: boolean;
  breakpointStop?: number;
  /** See `SceneRenderedData.breakpointAt` / `breakpoints`. */
  breakpointAt?: { line: number; column: number };
  breakpoints?: { line: number; column: number }[];
  timeline?: TimelineEntry[];
  type: 'scene-rendered';
  absPath: string;
  sceneKind: 'part' | 'assembly' | 'drawing';
  /**
   * The unit every length in `result` is in: the file's own `unit()`, else
   * the project unit, else mm. Error replays carry the last known unit.
   */
  unit: LengthUnit;
  /** The unit the file declares with `unit()`, or null when it follows the project unit. */
  declaredUnit: LengthUnit | null;
  /** The project unit (`fluidcad.json`, else mm) — what an undeclared file follows. */
  projectUnit: LengthUnit;
  result: any[];
  rollbackStop: number;
  /** Part-scoped stop — a rollback, or a pause inside a part: only this part is truncated at rollbackStop. */
  rollbackScopePartId?: string;
  compileError?: CompileError;
  assembly?: SerializedAssembly;
  /** A drawing file's sheets and rows; absent for a part or an assembly. */
  drawing?: SerializedDrawing;
};

export type ErrorMessage = {
  type: 'error';
  message: string;
};

export type ImportCompleteMessage = {
  type: 'import-complete';
  success: boolean;
  /** Solids the import produced (absent from older servers). */
  solidCount?: number;
  /** Solids, surfaces and curves the import produced (absent from older engines). */
  contents?: { solids: number; surfaces: number; curves: number };
  /** Unit names the source file declared (absent from older servers). */
  sourceUnits?: { length: string[]; angle: string[] };
};

export type InsertPointMessage = {
  type: 'insert-point';
  point: [number, number];
  sourceLocation: { line: number; column: number };
};

export type RemovePointMessage = {
  type: 'remove-point';
  point: [number, number];
  sourceLocation: { line: number; column: number };
};

export type ExportCompleteMessage = {
  type: 'export-complete';
  success: boolean;
  data?: string;
  fileName?: string;
  error?: string;
  /** Assembly exports: where the instance poses written came from. */
  posesSource?: ExportPosesSource;
  /** What the user should be told about the file — a drawing whose curves had to be approximated. */
  warnings?: string[];
};

export type AddBreakpointMessage = {
  type: 'add-breakpoint';
  filePath: string;
  line: number;
};

export type RemoveFeatureMessage = {
  type: 'remove-feature';
  filePath: string;
  line: number;
};

export type ClearBreakpointsMessage = {
  type: 'clear-breakpoints';
};

/**
 * Make a part file declare `unit('<unit>')` — the host round-trips its live
 * buffer through `/api/code/set-unit`. `unit: null` removes the declaration
 * so the file follows the project unit again. Never sent for an assembly
 * file: those are measured in the project unit, which the server writes
 * itself.
 */
export type SetUnitMessage = {
  type: 'set-unit';
  filePath: string;
  unit: string | null;
};

export type GotoSourceMessage = {
  type: 'goto-source';
  filePath: string;
  line: number;
  column: number;
  /**
   * False for a passive navigation (a timeline row click): move the caret,
   * but never pop a hidden editor open. Hosts where the editor *is* the
   * window have nothing to reveal and ignore it; only the in-page host,
   * whose editor is a pane beside the scene, honors it.
   * Omitted means the caller is an explicit "show me the code".
   */
  revealEditor?: boolean;
};

export type UpdateInsertChainMessage = {
  type: 'update-insert-chain';
  sourceLocation: { filePath: string; line: number };
  edit: {
    ground?: boolean;
    name?: string | null;
    defaultName?: string;
    at?: [number, number, number] | null;
  };
};

export type InsertGeometryMessage = {
  type: 'insert-geometry';
  statement: string;
  sketchSourceLocation: { line: number; column: number };
  newVariable?:
    | { name: string; initializer: string }
    | { name: string; initializer: string }[]
    | null;
};

/**
 * Solved-sketch batch position write-back (sketch-rewrite P4): splice every
 * drifted literal of a drag across multiple statements in one buffer edit
 * (one undo step). The host round-trips through /code/update-sketch-positions
 * and answers with an `edit-ack` carrying the transform's error, if any.
 */
export type UpdateSketchPositionsMessage = {
  type: 'update-sketch-positions';
  /** Correlates the host's edit-ack with the waiting HTTP request. */
  editId?: string;
  filePath?: string;
  edits: {
    sourceLine: number;
    points?: {
      pointIndex: number;
      position: [number, number];
      /** Statement-time literal value — drift guard. */
      expected?: [number, number];
    }[];
    /** Scalar dimension of the base call (circle diameter). */
    scalar?: { value: number; expected?: number };
    /** An ellipse's semi-radii: its 2nd / 3rd arguments. An elliptical
     * arc's: the two scalars after its three points. */
    radii?: { rx?: { value: number; expected?: number }; ry?: { value: number; expected?: number } };
    /** An ellipse's or an elliptical arc's rotation (degrees): its
     * trailing argument, rewritten when present, appended when absent. */
    rotation?: { value: number; expected?: number };
  }[];
};

export type UpdateDimensionMessage = {
  type: 'update-dimension';
  newValue: number;
  sourceLocation: { line: number; column: number };
};

export type UpdateDimensionExpressionMessage = {
  type: 'update-dimension-expression';
  expression: string;
  sourceLocation: { line: number; column: number };
  /** Non-array args from the END of the call (0 = the last scalar). */
  dimensionOffset?: number;
  /** Callee owning the scalar (`ellipse`, `distance`); null takes the first
   * call in the chain with a matching argument. */
  dimensionCall?: string | null;
};

/**
 * Ask the editor host to step its native undo history for `filePath`. Every
 * UI-driven source edit is applied as one editor edit, so one step reverts
 * one operation. The host answers with an `edit-ack` carrying `editId`.
 */
export type UndoMessage = {
  type: 'undo';
  filePath: string;
  editId: string;
};

/** Redo counterpart of {@link UndoMessage}. */
export type RedoMessage = {
  type: 'redo';
  filePath: string;
  editId: string;
};

/**
 * Ask the editor host to open an `http(s)` page in the user's browser (the
 * Hub panel's "Open on the hub" and part Previews, from a page framed in an
 * editor that can't open one itself). Not an edit: nothing is acked.
 */
export type OpenExternalMessage = {
  type: 'open-external';
  url: string;
};

export type ServerToExtensionMessage =
  | ReadyMessage
  | InitCompleteMessage
  | SceneRenderedMessage
  | ErrorMessage
  | ImportCompleteMessage
  | InsertPointMessage
  | RemovePointMessage
  | AddBreakpointMessage
  | RemoveFeatureMessage
  | ClearBreakpointsMessage
  | SetUnitMessage
  | GotoSourceMessage
  | UpdateInsertChainMessage
  | ExportCompleteMessage
  | InsertGeometryMessage
  | UpdateSketchPositionsMessage
  | UpdateDimensionMessage
  | UpdateDimensionExpressionMessage
  | UndoMessage
  | RedoMessage
  | OpenExternalMessage;

// ---------------------------------------------------------------------------
// WebSocket: Server → UI messages
// ---------------------------------------------------------------------------

export type UIParamDefinition = {
  label: string;
  /**
   * Where the declaration lives: a `part()` body, an assembly body, or a
   * `*.params.js` file. The `scene-rendered` payload never carries a
   * `'global'` — those reach the UI through the `global-params` message —
   * so the panel's rows are `'part'` and `'assembly'` only.
   */
  kind: 'part' | 'assembly' | 'global';
  defaultValue: string | number | boolean | (string | number)[];
  currentValue: string | number | boolean | (string | number)[];
  controlType: 'auto' | 'text' | 'number' | 'slider' | 'select' | 'checkbox' | 'color';
  description?: string;
  group?: string;
  min?: number;
  max?: number;
  step?: number;
  options?: { label: string; value: string | number }[];
  multi?: boolean;
  multiControlType?: 'select' | 'checkboxes' | 'chips';
  /** The `param()` call site, when the render captured it. */
  sourceLocation?: { filePath: string; line: number; column: number };
  /** The `part()` statement declaring it — `kind: 'part'` only. */
  part?: { filePath: string; line: number; column: number };
  /**
   * The name of the `part()` / `assembly()` body that declared it — with the
   * label, the parameter's key (`ParamKey`): two parts of one file may both
   * declare `Width`, and each is its own row. Part names are unique within a
   * file. Absent for a project parameter.
   */
  body?: string;
  /**
   * The active configuration row's cell for this label — present only while
   * a row is active and names the label. The value a session override sits
   * on; the panel draws such a row's label bold.
   */
  configuredValue?: string | number | boolean | (string | number)[];
};

/**
 * The `configurations()` table of the rendered file and which row shows
 * (`docs/assembly-configurations-plan.md` §3.3): `Default` is the literals
 * and never among `names`; `modified` says session tweaks sit on top of the
 * row; `notice` explains a fallback to Default.
 */
export type UIConfigurations = {
  active: string;
  names: string[];
  rows: Record<string, Record<string, string | number | boolean | (string | number)[]>>;
  /**
   * The rows per table, each under the body (definition name) that declares
   * it — `rows` is their merge. A part file with several `part()` bodies has
   * one table per body; the Manage grid reads each part's cells here.
   */
  tables?: {
    body: string;
    names: string[];
    rows: Record<string, Record<string, string | number | boolean | (string | number)[]>>;
  }[];
  modified: boolean;
  notice?: string;
};

/**
 * One `property()` of the rendered part file, as the parameters panel lists
 * it: the value the render computed and the part that declared it (the
 * panel's Part dropdown filters on it).
 */
export type UIPropertyDefinition = {
  /** What the panel shows for the row. */
  label: string;
  name: string;
  value: string | number | boolean | (string | number)[];
  sourceLocation?: { filePath: string; line: number; column: number };
  part: { filePath: string; line: number; column: number };
};

export type UISceneRenderedMessage = {
  timeline?: TimelineEntry[];
  type: 'scene-rendered';
  /**
   * Stamped by the server core on every scene it sends (renders and the
   * scene closing alike). A page that announced `sceneAcks` answers each
   * with `scene-applied` once that scene is on screen.
   */
  sceneVersion?: number;
  /**
   * The rows. Every shape with meshes names its payload — `meshes`,
   * `vertices`, `faceVertices` — by `meshKey` (lib `MeshKeys`: the same key
   * is always the same payload). To a page that announced a mesh cache
   * (`ui-hello.meshCache`), a shape whose payload that page was sent
   * recently — or earlier in the same message — comes as `meshRef: <key>`
   * without those three fields and without `meshKey`; every other field is
   * there as always. Every other receiver gets whole shapes.
   */
  result: any[];
  absPath: string;
  sceneKind: 'part' | 'assembly' | 'drawing';
  /** See `SceneRenderedMessage.unit`. */
  unit: LengthUnit;
  /** See `SceneRenderedMessage.declaredUnit`. */
  declaredUnit: LengthUnit | null;
  /** See `SceneRenderedMessage.projectUnit`. */
  projectUnit: LengthUnit;
  rollbackStop?: number;
  /** Part-scoped stop — a rollback, or a pause inside a part: only this part is truncated at rollbackStop. */
  rollbackScopePartId?: string;
  breakpointHit?: boolean;
  breakpointStop?: number;
  breakpointAt?: { line: number; column: number };
  breakpoints?: { line: number; column: number }[];
  compileError?: CompileError;
  assembly?: SerializedAssembly;
  /**
   * A drawing file's sheets and rows ({@link SerializedDrawing}): with
   * every render of one, its rollbacks, and a compile error's replay of the
   * last good render. Absent for a part or an assembly.
   */
  drawing?: SerializedDrawing;
  /**
   * The names of the scene's facts that hold: `sheetMetal` (a sheet metal
   * part to unfold), `mates` (an assembly with a mate), `sectionView` (a
   * saved section view), and each engine provider's whose fact holds, by
   * its id. The page's workspaces wait on them (`WorkspaceSpec.when`): the flat
   * pattern pane on `sheetMetal`. A compile error's replay carries the
   * last good scene's; a scene with nothing in it carries none. Absent from
   * an engine that predates facts: then no workspace is held back by one.
   */
  facts?: string[];
  params?: UIParamDefinition[];
  /** Part scenes only: the file's `property()` declarations. */
  properties?: UIPropertyDefinition[];
  /** The file's configurations and the active one; absent on error replays. */
  configurations?: UIConfigurations;
  /**
   * Non-fatal notices per row — `Unknown material: <id>` on a part row
   * whose material is in neither the built-in nor the project table. Same
   * `index` numbering as `result`; absent on error replays.
   */
  objectWarnings?: ObjectBuildWarning[];
  /**
   * Frame the whole model once this scene is on screen. Set on renders an
   * agent asked for through the MCP write tools (`POST /api/render` with
   * `fitView`): the person watching the modeling sees each edit land in
   * frame. Never set on the page's own live-updates — the camera stays
   * where the user put it while they type.
   */
  fitView?: boolean;
  /**
   * The scene is an assembly preview's (G4, `POST /api/assembly-preview`):
   * the file's code with a dialog's edit applied in memory, never written —
   * shown as the model, in its own appearance, while the dialog is open.
   * Its rows' source lines are the previewed code's, not the editor's, and
   * the message carries no `params`/`properties`/`configurations` (the
   * panels keep the editor code's). Absent on every scene of the file's own
   * code. A scene without it, or with another token, ends the preview
   * showing ({@link UIAssemblyPreviewEndedMessage}).
   */
  preview?: { token: string };
};

/**
 * An assembly preview stopped showing (G4). Sent before the scene that
 * replaces it, when there is one. `reason`:
 * - `end` — `POST /api/assembly-preview/end` (the dialog's Cancel): the
 *   file's own code renders next;
 * - `superseded` — a preview with another token took over;
 * - `replaced` — a render that isn't a preview replaced its scene (a save,
 *   an editor change, the dialog's Apply, a compile error, a parameter or
 *   configuration change); the token may ask again and show again;
 * - `closed` — the file was closed.
 * After `end` and `superseded` the token is done: its late requests are
 * answered `superseded`.
 */
export type UIAssemblyPreviewEndedMessage = {
  type: 'assembly-preview-ended';
  token: string;
  reason: 'end' | 'superseded' | 'replaced' | 'closed';
};

export type UIHighlightShapeMessage = {
  type: 'highlight-shape';
  shapeId: string;
};

export type UIClearHighlightMessage = {
  type: 'clear-highlight';
};

export type UIShowShapePropertiesMessage = {
  type: 'show-shape-properties';
  shapeId: string;
};

export type UIInitCompleteMessage = {
  type: 'init-complete';
  success: boolean;
  error?: string;
};

/** The engine is still loading: how much of the kernel has been downloaded, where it has to be. */
export type UIInitProgressMessage = {
  type: 'init-progress';
  percent: number;
};

export type UIProcessingFileMessage = {
  type: 'processing-file';
};

/**
 * The scene's file was closed and nothing replaced it: the page shows an
 * empty scene, and a page connecting later is not replayed the old one.
 */
export type UISceneClosedMessage = {
  type: 'scene-closed';
  /** See `UISceneRenderedMessage.sceneVersion`. */
  sceneVersion?: number;
};

export type NamedView =
  | 'front'
  | 'back'
  | 'left'
  | 'right'
  | 'top'
  | 'bottom'
  | 'iso-ftr'
  | 'iso-fbr'
  | 'iso-ftl'
  | 'iso-fbl'
  | 'iso-btr'
  | 'iso-bbr'
  | 'iso-btl'
  | 'iso-bbl';

export type ScreenshotView =
  | { kind: 'current' }
  | { kind: 'named'; name: NamedView }
  | { kind: 'orbit-from-current'; azimuthDeg: number; elevationDeg: number }
  /** Looks at the capture's `section` from the removed half: tilted off the cut normal, or square-on with `straight`. */
  | { kind: 'section'; straight?: boolean }
  | { kind: 'look-from'; eye: [number, number, number]; target?: [number, number, number] };

/**
 * A face or edge a capture draws highlighted, addressed the way `measure`
 * addresses entities. The server resolves filter expressions to these before
 * the request reaches the page.
 */
export type ScreenshotHighlightRef = {
  shapeId: string;
  kind: 'face' | 'edge';
  index: number;
  instanceId?: string;
  /** A CSS hex colour to draw this entity in, in place of the theme's highlight colour. */
  color?: string;
};

/** A labelled point-to-point line in document units, painted over the capture. */
export type ScreenshotAnnotation = {
  from: [number, number, number];
  to: [number, number, number];
  label?: string;
};

/**
 * A capture's framing target that is a set of shapes (or assembly instances)
 * rather than the highlight: the page frames them as it draws them, instance
 * poses included, from the capture's view direction. Framing only: nothing is
 * hidden or ghosted. `margin` is the frame's size as a multiple of what the
 * shapes cover on screen on the tighter axis (1 = flush with the frame edge;
 * the page defaults to 1.2).
 */
export type ScreenshotShapeFit = {
  shapes: string[];
  margin?: number;
};


/** The world datum planes a section can be taken on. */
export type SectionPlaneName = 'xy' | 'yz' | 'xz';

/**
 * A section (cut-away) view, document units. Mirrored from
 * ui/src/scene/section-spec.ts, which owns the math: the normal points at
 * the half that is removed, `offset` moves the plane along the normal,
 * `flip` keeps the other half. Validated by `SectionRequests`.
 */
export type SectionSpec = {
  plane: SectionPlaneName | { origin: [number, number, number]; normal: [number, number, number] };
  offset?: number;
  flip?: boolean;
};

export type UITakeScreenshotMessage = {
  type: 'take-screenshot';
  requestId: string;
  options: {
    width?: number;
    height?: number;
    showGrid?: boolean;
    showAxes?: boolean;
    transparent?: boolean;
    autoCrop?: boolean;
    fitToModel?: boolean;
    margin?: number;
    view?: ScreenshotView;
    multi?: boolean;
    /** Solids alone — no sketches, construction geometry or overlays, no sketch-mode ghost tint. */
    solidsOnly?: boolean;
    /** Sketch dimensional-constraint annotations (distance/angle/radius/diameter); default on. */
    showDimensions?: boolean;
    /** Sketch positional-constraint badges and coincidence dots; default on. */
    showPositional?: boolean;
    /** Include construction-plane quads in the fitted / auto-cropped bounds; default off. */
    framePlanes?: boolean;
    /** Device-pixel ratio of the export (default 1): overlays are sized for a
     * `width / pixelRatio` CSS-pixel canvas, so a 2× export shown at half
     * size carries on-screen-sized annotations. */
    pixelRatio?: number;
    /** Faces/edges drawn highlighted through occluders (translucent fill, thick edge line). */
    highlight?: ScreenshotHighlightRef[];
    /** Shape or instance ids left out of the render. Exclusive with `focus`. */
    hide?: string[];
    /** Shape or instance ids kept as they are while everything else is ghosted in place. */
    focus?: string[];
    /** Labelled lines painted in screen space over the capture. */
    annotations?: ScreenshotAnnotation[];
    /** Frame the highlighted entities, or the given shapes/instances, instead of the model. */
    fitTo?: 'highlight' | ScreenshotShapeFit;
    /** `multi` captures: the cells' views (2-6), two per row, each labelled. */
    views?: ScreenshotView[];
    /** Cut the model away on one side of a plane, cut faces capped; every cell of a `multi` capture. */
    section?: SectionSpec;
  };
};

/**
 * Lifecycle ping for a render pass. Emitted at the start of every render and
 * again on completion (state: 'end') or compile failure (state: 'error').
 * Intermediate renders are cancelled at the server boundary, so only the
 * latest `version` ever emits an `end`/`error`. Used by MCP coordination tools
 * to wait deterministically instead of sleeping.
 */
export type UIRenderVersionMessage = {
  type: 'render-version';
  version: number;
  state: 'start' | 'end' | 'error';
  absPath?: string;
};

/**
 * Which editing affordances the attached editor host offers. Broadcast when
 * the host announces itself (`editor-hello`) and replayed to late-joining
 * clients. Never sent on a server without an editor host, so the UI's
 * default is "no editor yet": it greys the dependent controls on a page that
 * is about to host one, and hides them on any other.
 */
export type UIEditorCapabilitiesMessage = {
  type: 'editor-capabilities';
  undoRedo: boolean;
};


/**
 * A project file changed on disk. The in-page editor reloads the file's
 * model when it has no unsaved changes, and flags a conflict when it does —
 * without this, an agent writing through MCP or a `git checkout` would be
 * silently overwritten by the next save.
 *
 * Emitted for every change the watcher sees, the page's own writes through
 * `/api/files/write` included: the editor drops one no newer than what it
 * last wrote (`mtimeMs`), and a page showing the file as an HTML view (an
 * `.html` tab, a file an agent showed) loads it again.
 */
export type UIFileEventMessage = {
  type: 'file-added' | 'file-changed' | 'file-removed';
  /** Project-relative, forward slashes. */
  path: string;
  absPath: string;
  kind: 'model' | 'source' | 'other';
  /** Absent for `file-removed`. */
  mtimeMs?: number;
};


/**
 * An HTML view was shown, or replaced in place under its id
 * (`POST /api/html-view`, plan 2.9). The page lists an agent's view in its
 * Page workspace and, with `reveal`, opens the workspace on it — without taking the
 * keyboard. A replaced view a workspace shows loads again. A file tab's view
 * (`tab`) is that tab's page alone. The document itself is at
 * `/api/html-view/<id>/`, served isolated; nothing of it travels here.
 * UI-only — no editor host receives it.
 */
export type UIHtmlViewMessage = {
  type: 'html-view';
  id: string;
  title: string;
  reveal: boolean;
  /** Counts the shows of this id; the page's reports name it. */
  version: number;
  /** `file`: a project file, whose `file-changed` reloads it. */
  source: 'inline' | 'file';
  /** A file view's file: project-relative, and absolute. */
  path?: string;
  absPath?: string;
  updatedAt: number;
  /** Shown for a page's `.html` file tab, not by an agent: no Page workspace lists it. */
  tab?: true;
};

/**
 * An HTML view is gone (`DELETE /api/html-view/:id`, or the oldest let go to
 * make room): the Page workspace drops it, and shows another or closes when it
 * was the one on screen; a file tab whose view it was asks for its file
 * again. UI-only.
 */
export type UIHtmlViewClosedMessage = {
  type: 'html-view-closed';
  id: string;
};


/**
 * Files of a package's own folder changed on disk (`PackageData`,
 * `PackageDataWatcher`): `<project>/data/@scope/name/` (`project`) or
 * `~/.fluidcad/data/@scope/name/` (`user`), for each package whose
 * workspaces may read them. Every change is told, a write through
 * `/api/package-data/write` included, gathered over a short burst into one
 * message per package and scope; the page tells the package's open
 * workspaces and drops the echo of their own writes. A change of the project
 * folder is also a project file's: it still comes as `file-added`,
 * `file-changed` or `file-removed` with its project path. UI-only — no
 * editor host receives it.
 */
export type UIPackageDataChangedMessage = {
  type: 'package-data-changed';
  /** The package whose folder it is, `@acme/nest`. */
  package: string;
  /** Which of its two folders. */
  scope: 'project' | 'user';
  /** The files that were added, changed or removed, from the package's folder, forward slashes, sorted. */
  paths: string[];
};


/**
 * The project's custom features may have changed: a `*.feature.js` module,
 * or a file one imports, was added, edited or removed on disk. The page
 * refetches `/api/features/catalog`. UI-only — no editor host receives it.
 */
export type UIFeaturesChangedMessage = {
  type: 'features-changed';
  /** The file whose change was seen. */
  absPath: string;
};


/**
 * The engine can no longer be trusted: the OpenCascade kernel trapped (a
 * wasm `RuntimeError`), so its memory may be corrupt — most likely a custom
 * feature's raw OpenCascade code freed or reached memory the engine still
 * needed. Sent once the first trap happens, again as more follow, and to
 * every page that connects for the rest of the engine's life: only a fresh
 * engine is sound. The page shows a banner offering the restart. UI-only —
 * no editor host receives it.
 */
export type UIEngineSuspectMessage = {
  type: 'engine-suspect';
  /** What happened, as the banner says it. */
  message: string;
  /** The type of the statement whose build (or preview) trapped (`twist`, or `@acme/kit:twist` for an installed package's); null when it was no statement's. */
  featureType: string | null;
  /** That statement's name (`Twist`); null when it was no statement's. */
  featureName: string | null;
  /** That feature reaches raw OpenCascade (`fluidcad/sdk/occt`): the likeliest cause. */
  usesOcct: boolean;
  /** Traps since the engine started. */
  traps: number;
  /**
   * How this page can restart the engine: `engine` — `POST
   * /api/engine/restart`, and the host starts a fresh one on the same port;
   * null — the engine can't restart itself, and `hint` says how to. (The
   * desktop shell restarts its engine itself, whatever this says.)
   */
  restart: 'engine' | null;
  hint: string | null;
};


/**
 * An edit for the in-page editor host to apply — the WebSocket carriage of a
 * message an IPC host would receive on `process.send`. Wrapped rather than
 * sent bare so the host contract's 24 message types can grow without ever
 * colliding with a viewport message.
 */
export type UIHostMessage = {
  type: 'host-message';
  /** Verbatim `ServerToExtensionMessage` (plus `undo`/`redo`/`apply-feature-edit`). */
  message: { type: string; [key: string]: unknown };
};


/**
 * The engine has the place of one the user stopped, and renders nothing until
 * the model is edited or the user asks (`web/worker/render-hold.ts`; only an
 * engine in a worker of the page is ever stopped). What is on screen stays:
 * no scene comes with it. `absPath` is the model it would render, for the
 * editor to have a file to edit; null in a project without one.
 */
export type UIRenderHeldMessage = { type: 'render-held'; absPath: string | null };

/**
 * The global-parameters catalog, pushed whenever it changes — a `*.params.js`
 * file edited (in the page or outside it), created, removed, or a value set
 * through `POST /api/global-params/set`. Carries the same
 * {@link GlobalParamsSnapshot} `GET /api/global-params` answers, so a page
 * can treat both the same way.
 */
export type UIGlobalParamsMessage = { type: 'global-params' } & GlobalParamsSnapshot;

export type ServerToUIMessage =
  | UIGlobalParamsMessage
  | UIInitCompleteMessage
  | UIInitProgressMessage
  | UIProcessingFileMessage
  | UISceneClosedMessage
  | UISceneRenderedMessage
  | UIHighlightShapeMessage
  | UIClearHighlightMessage
  | UIShowShapePropertiesMessage
  | UITakeScreenshotMessage
  | UIRenderVersionMessage
  | UIEditorCapabilitiesMessage
  | UIFileEventMessage
  | UIPackageDataChangedMessage
  | UIHtmlViewMessage
  | UIHtmlViewClosedMessage
  | UIFeaturesChangedMessage
  | UIEngineSuspectMessage
  | UIRenderHeldMessage
  | UIHostMessage
  | UIAssemblyPreviewEndedMessage;

// ---------------------------------------------------------------------------
// WebSocket: UI → Server messages
// ---------------------------------------------------------------------------

export type CameraStateMessage = {
  type: 'camera-state';
  position: [number, number, number];
  target: [number, number, number];
  up: [number, number, number];
  projection: 'orthographic' | 'perspective';
};

/**
 * Sent once by a page when its socket opens: what this UI bundle can do.
 * `sceneAcks` promises a `scene-applied` for every scene it is sent, which
 * is what lets the server tell "rendered" from "on screen".
 */
export type UIHelloMessage = {
  type: 'ui-hello';
  sceneAcks: boolean;
  /**
   * The page keeps the mesh payloads it is sent, by `meshKey`, at least the
   * most recently used `capacity` numbers' worth of them (`SceneMeshes.
   * weightOf`) and every one on screen, and resolves a shape's `meshRef`
   * from them — asking `POST /api/meshes` for one it lacks — before it
   * draws a scene (S6b). A host that serves that route (`meshRefs`) then
   * sends it, in place of a payload it sent this connection recently, the
   * shape's `meshRef` (see {@link UISceneRenderedMessage.result}). Absent:
   * whole scenes, as before.
   */
  meshCache?: { capacity: number };
};

/**
 * The page has applied the scene stamped `sceneVersion` and drawn a frame of
 * it. Anything that depends on pixels (a screenshot) waits for this rather
 * than for the render alone.
 */
export type UISceneAppliedMessage = {
  type: 'scene-applied';
  version: number;
};

export type ScreenshotResultMessage = {
  type: 'screenshot-result';
  requestId: string;
  success: boolean;
  data?: string;
  error?: string;
};

/**
 * Hub-mode param mutations. Session identity rides on the WebSocket
 * connection itself — the server tracks `ws → sessionId` and dispatches
 * to the matching `FluidCadServer` state. The desktop server ignores
 * these (it uses the equivalent HTTP routes).
 */
export type UISetParamMessage = {
  type: 'set-param';
  label: string;
  /**
   * The part (or assembly) whose `label` it is — the definition's `body`.
   * Optional for a label only one part declares; a label two parts declare
   * is refused without it.
   */
  body?: string;
  value: string | number | boolean | (string | number)[];
};

export type UIResetParamsMessage = {
  type: 'reset-params';
};

/**
 * Hub-mode mirror of `POST /api/configurations/select`: show the named
 * configuration row (`'Default'` for the literals), dropping the session's
 * overrides, then re-render. Handled like {@link UISetParamMessage}.
 */
export type UISelectConfigurationMessage = {
  type: 'select-configuration';
  name: string;
};

/**
 * Hub-mode mirrors of the row edits (`POST /api/configurations/add|save|
 * rename|remove`): the same bodies, type-level only — a hub session has no
 * editor host to rewrite the table through, so the desktop routes stay the
 * one implementation.
 */
export type UIAddConfigurationMessage = {
  type: 'add-configuration';
  name: string;
  values?: Record<string, unknown>;
};

export type UISaveConfigurationMessage = {
  type: 'save-configuration';
  values?: Record<string, unknown>;
};

export type UIRenameConfigurationMessage = {
  type: 'rename-configuration';
  from: string;
  to: string;
};

export type UIRemoveConfigurationMessage = {
  type: 'remove-configuration';
  name: string;
};

export type UIRecomputeMessage = {
  type: 'recompute';
};

/**
 * The in-page editor host announcing itself. Identical in meaning to the IPC
 * {@link EditorHelloMessage}; it just arrives on the socket the page already
 * has. The most recent one wins — one page hosts at a time.
 */
export type UIEditorHelloMessage = {
  type: 'editor-hello';
  editor: 'monaco';
  capabilities: { undoRedo: boolean };
};

/** WebSocket carriage of {@link EditorDirtyStateMessage}, for the in-page host. */
export type UIEditorDirtyStateMessage = {
  type: 'editor-dirty-state';
  dirtyFiles: string[];
};

/**
 * WebSocket carriage of {@link EditAckMessage}. The in-page host settles
 * `apply-feature-edit` through `POST /api/code/apply-feature` like every other
 * host, but `undo`/`redo` have no such round-trip, so they ack here (or through
 * the equivalent `POST /api/editor/ack`).
 */
export type UIEditAckMessage = {
  type: 'edit-ack';
  editId: string;
  error?: string;
};

export type UIToServerMessage =
  | CameraStateMessage
  | UIHelloMessage
  | UISceneAppliedMessage
  | ScreenshotResultMessage
  | UISetParamMessage
  | UIResetParamsMessage
  | UISelectConfigurationMessage
  | UIAddConfigurationMessage
  | UISaveConfigurationMessage
  | UIRenameConfigurationMessage
  | UIRemoveConfigurationMessage
  | UIRecomputeMessage
  | UIEditorHelloMessage
  | UIEditorDirtyStateMessage
  | UIEditAckMessage;
