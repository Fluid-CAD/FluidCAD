// ---------------------------------------------------------------------------
// Common types
// ---------------------------------------------------------------------------

import type { ContactEntity } from '../../../lib/assembly-solver/types.js';
import type { Appearance } from '../../../lib/common/appearances';

export type SourceLocation = {
  filePath: string;
  line: number;
  column: number;
  /** 0-based execution index of this object among all objects produced by
   * the same call site — present only when a looped statement produced more
   * than one, so instances can be told apart despite sharing a line. */
  occurrence?: number;
};

// ---------------------------------------------------------------------------
// Vector / Plane data coming from the FluidCAD backend
// ---------------------------------------------------------------------------

export type Vec3Data = { x: number; y: number; z: number };

export type PlaneData = {
  origin: Vec3Data;
  center: Vec3Data;
  normal: Vec3Data;
  xDirection: Vec3Data;
  yDirection: Vec3Data;
};

/**
 * A reference picture as an `image(src, options)` statement in a sketch
 * body wrote it, resolved by the lib: `src` is relative to the model file;
 * sizes and the centre are document units on the sketch plane; whichever
 * of `width` / `height` is absent follows the picture's pixel aspect ratio.
 * Carried on the image row's `object.image`, beside the sketch's frame in
 * `object.plane`.
 */
export type SketchImageData = {
  src: string;
  width?: number;
  height?: number;
  at: [number, number];
  /** Degrees, counter-clockwise about the plane normal. */
  angle: number;
  /** 0 = invisible … 1 = solid. */
  opacity: number;
};

/**
 * Where a connector copy sits: the pattern slot the `copy()` statement put it
 * at, and the scene id of the connector it copies (its seed). Code names the
 * copy `<seed name>.instance(<slot>)`.
 */
export type ConnectorCopyRef = { slot: number; seedId: string };

export type ConnectorData = {
  /** The identifier registered by `connector('name', …)` — absent only on
   *  a connector whose build failed before its frame was derived. A copy
   *  carries its seed's name (and `copy`). */
  name?: string;
  origin: Vec3Data;
  xDirection: Vec3Data;
  yDirection: Vec3Data;
  normal: Vec3Data;
  /**
   * A mate dialog made the connector for a mate (`.implicit()`): it goes
   * with the last mate that reads it. Absent on a connector the part
   * declares.
   */
  implicit?: boolean;
  /**
   * Ids of the rendered body the connector sits on (several after a split),
   * resolved lib-side through the shape-replacement lineage. Absent for a
   * connector on a plane or a bare point, or when the host left the scene.
   * The viewer hides the connector with its host (shapes panel eye toggle).
   */
  hostShapeIds?: string[];
  /**
   * Present on a copy made by a `copy()` statement listing the connector:
   * its row sits under that statement's row, not under the part, and it has
   * no statement of its own — edits go to the seed.
   */
  copy?: ConnectorCopyRef;
};

/**
 * A `copy()` statement row that copies connectors (`object.connectorCopies`):
 * the connectors it copies, the pattern's numbering — the slot the originals
 * hold and how many slots it numbers — the slots its copies sit at, and
 * whether connectors are all it copies (absent on older engines).
 */
export type ConnectorCopiesData = {
  seeds: { id: string; name: string }[];
  originalSlot: number;
  slotCount: number;
  slots: number[];
  connectorsOnly?: boolean;
};

/**
 * How code addresses a part connector on its instance: the registered name,
 * plus the pattern slot for a copy (`instance.connectors.name.instance(slot)`).
 * Stable across renders, unlike scene ids — picks re-find themselves by it.
 */
export type ConnectorAddress = { name: string; slot?: number };

/**
 * How code names a connector: `bolt`, or a copy of it `bolt.instance(3)` —
 * the one spelling chips, previews and rails show.
 */
export function connectorLabel(name: string, slot?: number): string {
  return slot === undefined ? name : `${name}.instance(${slot})`;
}

/**
 * Serialized `expose('name', …)` payload: the exposure name plus the
 * canonical contact geometry a tangent mate solves against (part-local
 * frame, classified lib-side). `seed`/`chain` are absent on engines
 * predating the tangent mate.
 */
export type ExposedData = {
  name: string;
  seed?: ContactEntity | null;
  chain?: ContactEntity[];
};

// ---------------------------------------------------------------------------
// Object types — every FluidCAD feature / construction element the backend emits
// ---------------------------------------------------------------------------

export type ObjectType =
  // Construction geometry
  | 'sketch'
  | 'plane'
  | 'axis'
  /** A reference picture inside a sketch body — `image(src, options)`. */
  | 'image'
  /** A saved section view — never a timeline row. */
  | 'section'
  /** A part's sheet metal rules — `sheetMetal(thickness)`; it builds nothing. */
  | 'sheet-metal-rules'
  /** A sheet metal flat wall filled from a sketch profile — `tab(profile)`. */
  | 'tab'
  /** A sheet metal wall along an edge of a wall, joined to it by a bend — `flange(length, edge)`. */
  | 'flange'
  /** Walls and bends folded from an open sketch profile — `contourFlange(profile[, edges])`. */
  | 'contour-flange'
  /** A sheet metal transition between two sketch profiles on parallel planes, made of flat walls and bends — `loftedFlange(a, b)`. */
  | 'lofted-flange'
  /** A flat wall of a sheet metal part folded along lines drawn on it — `bend(lines)`. */
  | 'bend'
  /** A step in a flat wall of a sheet metal part along a line drawn on it, two opposite bends — `jog(line, offset)`. */
  | 'jog'
  /** The border of a wall folded back on itself along straight edges — `hem(length, edges)`. */
  | 'hem'
  /** A hole cut through the walls of a sheet metal part, square to the sheet, along a sketch profile's projection — `cutout(profile)`. */
  | 'cutout'
  /** The bends of a sheet metal part laid flat, as in its flat pattern — `unbend()` / `unbend(bends)`. */
  | 'unbend'
  /** The bends an unbend laid flat folded back — `rebend(unbend)`. */
  | 'rebend'
  // Selection overlay
  | 'select'
  // Primitives
  | 'box'
  | 'cylinder'
  | 'sphere'
  | 'cone'
  | 'torus'
  | 'wedge'
  // Feature operations
  | 'extrude'
  | 'revolve'
  | 'loft'
  | 'pipe'
  | 'helix'
  // Modification operations
  | 'fillet'
  | 'fillet2d'
  | 'offset'
  | 'chamfer'
  | 'draft'
  | 'thickness'
  | 'mirror'
  /** A 3D `split(plane | line, …)` — parts solids at a plane. */
  | 'split'
  /** A `color(value, …)` — paints faces or whole solids; a reference row that holds no body. */
  | 'color'
  | 'linear-pattern'
  // 3D copies — `copy('linear' | 'circular', …)`, and `copy(pattern, …)`
  // following a repeat
  | 'copy-linear'
  | 'copy-circular'
  | 'copy-pattern'
  // 3D repeats — `repeat('linear' | 'circular', …)`, and the rotate/matrix
  // forms (`repeat('mirror', …)` rows carry the mirror type)
  | 'repeat-linear'
  | 'repeat-circular'
  | 'repeat-matrix'
  | 'boolean'
  // Direct solid reference
  | 'solid'
  // Part containers
  | 'part'
  // Assembly mate connectors
  | 'connector'
  // Named geometry publications (`expose('name', …)`) — shapeless pass-throughs
  | 'exposed'
  // A sketch's region declarations (`region('name', …)`) — shapeless names for region picks
  | 'region';

// ---------------------------------------------------------------------------
// Shape types — the geometric representation of a scene object
// ---------------------------------------------------------------------------

/** `surface` is a surface body: faces and edges like a solid's, with an open rim and no inside. */
export type ShapeType = 'solid' | 'surface' | 'face' | 'wire' | 'edge' | 'vertex';

// ---------------------------------------------------------------------------
// Mesh render options
// ---------------------------------------------------------------------------

export type FaceMeshOptions = {
  color?: string;
  opacity?: number;
  /**
   * False draws the faces through whatever is in front of them — for the
   * translucent overlays that have to stay visible inside solid material
   * (a cut tool's ghost, an extrusion sweeping back into the model).
   */
  depthTest?: boolean;
  /**
   * Push the faces back by their depth slope as well as a constant — for a
   * solid whose edge lines carry no face sides (an older engine's scene),
   * which draw at their centerline depth. See face-depth-offset.ts.
   */
  slopeOffset?: boolean;
  /**
   * The colour an unpainted face rests in, in place of the theme's solid
   * face colour — a surface's faces. Unlike `color` it is no overlay: the
   * faces stay opaque and write depth.
   */
  restColor?: string;
  /**
   * Draw a mesh the page's mesh cache holds with the geometry the cache
   * shares (S6b, P6: every instance of a template, every render keeping the
   * shape) — only for meshes nothing rewrites in place: a solid's faces.
   * Off, the mesh gets geometry of its own.
   */
  sharedGeometry?: boolean;
};

export type EdgeMeshOptions = {
  color?: string;
  lineWidth?: number;
  opacity?: number;
  depthWrite?: boolean;
  transparent?: boolean;
  /**
   * {@link FaceMeshOptions.sharedGeometry} for the line of a body's edges
   * (body-edges.ts). A line that is one edge always has geometry of its
   * own: a sketch's lines are rewritten in place while they are dragged.
   */
  sharedGeometry?: boolean;
  /**
   * The line is a curve's (a scene object of only wires or edges): when
   * depth-tested it is visible where its centerline is, against the faces'
   * depth (see meshes/shape-meshes/curve-line.ts), so the faces it lies on
   * do not swallow its band.
   */
  curve?: boolean;
};

export type MeshRenderOptions = {
  face?: FaceMeshOptions;
  edge?: EdgeMeshOptions;
  /**
   * The enclosing part's `.appearance(id)`, resolved: its unpainted solid
   * faces take the preset's PBR material instead of the Phong default. A
   * `color()`-painted face group keeps its flat colour.
   */
  appearance?: Appearance;
};

// ---------------------------------------------------------------------------
// Scene object data transferred from the backend
// ---------------------------------------------------------------------------

export type SceneObjectMesh = {
  label?: string;
  vertices: number[];
  normals: number[];
  indices: number[];
  color?: string;
  faceMapping?: number[];
  edgeIndex?: number;
  /** solid-edges only — a tangent (G1) junction between two faces (dimmed when dimTangentEdges is on). */
  smooth?: boolean;
  /** solid-edges only — the edge bounds one face: the open rim of a surface, drawn in the rim style. */
  boundary?: boolean;
  /**
   * solid-edges only — per segment (`indices` pair), the vectors into the
   * faces either side of it, as long as each face runs flat, six numbers,
   * zeros where a side has no face; their order gives the edge's convexity.
   * The line is drawn on its faces (see face-edge-line.ts). Absent from an
   * older engine's scenes.
   */
  faceSides?: number[];
};

export type SubSelection =
  | { type: 'face'; index: number }
  | { type: 'edge'; index: number }
  | {
    type: 'vertex'; index: number;
    position: { x: number; y: number; z: number };
    /** Other topological vertices at this same world position. */
    alternates?: { shapeId: string; index: number; instanceId?: string | null }[];
  }
  /**
   * A sketch wire hit — only produced while a create dialog has enabled
   * `viewer.pickSketchWires`; the pick identifies the owning sketch, so the
   * index carries no meaning (always 0).
   */
  | { type: 'sketch'; index: number }
  /**
   * An axis line hit — only produced while a dialog has enabled
   * `viewer.pickAxes`; the pick identifies the owning axis object, so the
   * index carries no meaning (always 0).
   */
  | { type: 'axis'; index: number }
  /**
   * A construction-plane quad hit — only produced while a dialog has enabled
   * `viewer.pickPlanes`; the pick identifies the owning plane object, so the
   * index carries no meaning (always 0).
   */
  | { type: 'plane'; index: number }
  /**
   * A mate-connector gizmo hit — only produced while a mate dialog has
   * enabled `viewer.pickConnectors`; the shapeId is the connector scene
   * object's id and the pick carries the owning assembly instance, so the
   * index carries no meaning (always 0).
   */
  | { type: 'connector'; index: number }
  | null;

export type SceneObjectPart = {
  shapeId?: string;
  /** A solid's identity across renders (lib BodyLineage); absent on everything but solids. */
  lineageKey?: string;
  /** Packed xyz per topological vertex, before any assembly instance pose. */
  vertices?: number[];
  /** Vertex indices belonging to each face, in the viewport's topology order. */
  faceVertices?: number[][];
  meshes: SceneObjectMesh[];
  shapeType?: ShapeType;
  isMetaShape?: boolean;
  isGuide?: boolean;
  metaType?: string;
  metaData?: Record<string, any>;
  role?: string;
  roleIndex?: number;
  provenance?: string;
};

export type SketchInteractivity = 'draggable' | 'selectable' | 'construction';

export type CompileError = {
  message: string;
  filePath?: string;
  sourceLocation?: SourceLocation;
  /**
   * The packages the project can't load, structured for an Install action:
   * `code: 'missing'` for a pin installed in neither the project copy nor
   * the library.
   */
  packageProblems?: { code: string; name: string; version: string | null; message: string }[];
};

/**
 * A non-fatal per-object notice on the `scene-rendered` message
 * (`objectWarnings`, the same shape as `objectErrors`): the row built, but
 * something about it is off — a part naming a material id the merged list
 * lacks (`Unknown material: <id>`). `index` numbers the `result` array.
 */
export type ObjectBuildWarning = {
  index: number;
  id?: string;
  name?: string;
  uniqueKind?: string;
  message: string;
  sourceLocation?: SourceLocation;
};

export type SceneObjectRender = {
  id?: string;
  name?: string;
  /** True when `name` comes from a user's `.name('…')` chain, not the type. */
  hasCustomName?: boolean;
  /**
   * The installed package whose file made the row (the engine server stamps
   * it): installed packages are read-only, so the row offers no edit,
   * rename or removal.
   */
  package?: { name: string; version: string };
  parentId?: string | null;
  isContainer?: boolean;
  hideChildren?: boolean;
  object?: any;
  sceneShapes: SceneObjectPart[];
  /**
   * Shapes the object publishes but never puts on screen (an `expose(…)`
   * row's source selection) — shown on demand as a highlight.
   */
  referencedShapes?: SceneObjectPart[];
  /**
   * The shapes a consumer hid (display-only consumption) — a plane's quad, an
   * axis's line, a sketch entity's wires: off the screen in this world, still
   * readable by later features. Drawn when the object is shown again (the
   * timeline eye, a dialog revealing its pick). Absent when nothing is hidden.
   */
  hiddenShapes?: SceneObjectPart[];
  /**
   * On the row of a sketch, plane or axis its consumer hid: the id of the
   * feature that took it first in this world. Absent while it still renders.
   */
  consumedBy?: string;

  ownShapes: SceneObjectPart[];
  visible?: boolean;
  /**
   * A sketch carrying a `.close()` chain: finished, so a scope ending in it
   * does not enter sketch mode. Only ever set on sketch rows.
   */
  closed?: boolean;
  /**
   * The object serves another statement's build (a sketch's own plane) rather
   * than being a feature the code wrote — the timeline leaves it out. Absent
   * on renders from a project kernel that predates the flag.
   */
  internal?: boolean;
  type?: ObjectType;
  uniqueType?: string;
  /** Server-driven viewport classification for sketch geometry children. */
  interactivity?: SketchInteractivity;
  fromCache?: boolean;
  hasError?: boolean;
  errorMessage?: string;
  sourceLocation?: SourceLocation;
  buildDurationMs?: number;
  profileCategories?: { category: string; durationMs: number }[];
  /**
   * Sketches only, tip sketch only: invisible plane-local 2D snap targets
   * for the interactive sketcher — where the sketch plane slices the scene's
   * bodies (the vertices an intersect() would produce) plus every prior
   * shape's topological vertices projected onto the plane.
   */
  snapVertices?: [number, number][];
};

// ---------------------------------------------------------------------------
// Parameter definitions for the Parameters panel
// ---------------------------------------------------------------------------

export type UIParamDefinition = {
  label: string;
  /**
   * Where the declaration lives: a `part()` body, an `assembly()` body, or
   * — a project parameter — the top level of a `*.params.js` file. The
   * model's Parameters section lists the first two; globals have their own
   * column.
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
  /**
   * Where the `param()` call was authored. The panel's editor addresses a
   * declaration by label and only needs this to disambiguate a label declared
   * twice; absent for a param whose call the engine could not attribute.
   */
  sourceLocation?: SourceLocation;
  /**
   * The `part()` statement whose body declared it — what the panel's Part
   * dropdown filters on. Absent for a top-level declaration.
   */
  part?: SourceLocation;
  /**
   * The name of the `part()` / `assembly()` body that declared it — with the
   * label, the parameter's identity: two parts may both declare `Width`, and
   * a value set on one row goes to that part's only (`setParam`'s `body`).
   * Absent for a project parameter, and on renders from an engine that
   * predates it (the label alone then names the row).
   */
  body?: string;
  /**
   * The active configuration row's cell for this label — present only while
   * a row is active and names the label. A session override sits on it; the
   * panel draws such a row's label bold.
   */
  configuredValue?: string | number | boolean | (string | number)[];
};

/**
 * The rendered file's `configurations()` table and which row is showing
 * (`scene-rendered.configurations`): `Default` is the literals and never
 * among `names`; `notice` explains a fallback to Default. (The server's
 * summary also says whether session overrides sit on top of the row —
 * `modified`, which the MCP reports; the panel draws nothing from it.)
 */
export type UIConfigurations = {
  active: string;
  names: string[];
  rows: Record<string, Record<string, string | number | boolean | (string | number)[]>>;
  /**
   * The same rows per table, each under the body (definition name) that
   * declares it — `rows` is their merge, the last table winning a name two
   * share. A part file with several `part()` bodies keeps each part's cells
   * in its own table; the Manage grid reads them from here. Absent from a
   * server or host that predates it.
   */
  tables?: UIConfigurationTable[];
  notice?: string;
};

/** One body's `configurations()` table as the render recorded it. */
export type UIConfigurationTable = {
  body: string;
  names: string[];
  rows: Record<string, Record<string, string | number | boolean | (string | number)[]>>;
};

// ---------------------------------------------------------------------------
// Project (global) parameters — `export const x = param(...)` in `*.params.js`
// ---------------------------------------------------------------------------

/** The unit a params file's numbers are in: the project unit (`fluidcad.json`). */
export type ProjectUnit = 'mm' | 'cm' | 'm' | 'in' | 'ft';

/**
 * One export of a `*.params.js` file as the server's catalog lists it
 * (`GET api/global-params`). A `param()` export is a control; a plain
 * `export const` (`derived`) is read-only — its value is the evaluated
 * expression, or null when the server could not evaluate it statically.
 */
export type GlobalParam = {
  /** Absolute, normalized. */
  file: string;
  /** Project-relative — what the import names. */
  relPath: string;
  /** The exported identifier — the token to type in an expression. */
  name: string;
  label: string;
  controlType: 'number' | 'slider' | 'text' | 'select' | 'checkbox' | 'color';
  defaultValue: string | number | boolean | (string | number)[];
  /** The literal for a `param()`; the evaluated expression for a derived export; null when unknown. */
  value: string | number | boolean | (string | number)[] | null;
  derived: boolean;
  /** A derived export's source expression. */
  expression?: string;
  numeric: boolean;
  options?: { label: string; value: string | number }[];
  multi?: boolean;
  multiControlType?: 'select' | 'checkboxes' | 'chips';
  min?: number;
  max?: number;
  step?: number;
  group?: string;
  description?: string;
  line: number;
  column: number;
  /** Lint findings for the row — shown as a warning on it. */
  problems?: string[];
};

export type GlobalParamsFile = {
  file: string;
  relPath: string;
  params: GlobalParam[];
  /** File-level findings (a parse error, an export the catalog could not read). */
  problems: string[];
};

/** What the Parameters column shows: every params file, and the unit their numbers are in. */
export type GlobalParamsSnapshot = {
  files: GlobalParamsFile[];
  projectUnit: ProjectUnit;
};

/**
 * One `property()` of the rendered part file, as the Parameters panel lists
 * it: the value the last render computed, where the call was authored
 * (what the editor addresses, beside the name) and the `part()`
 * statement whose body declared it (what the Part dropdown filters on).
 */
export type UIPropertyDefinition = {
  /** What the panel shows for the row. */
  label: string;
  /** The identifier the code reads the property by. */
  name: string;
  value: string | number | boolean | (string | number)[];
  sourceLocation?: SourceLocation;
  part: SourceLocation;
};

// ---------------------------------------------------------------------------
// Application state types (unrelated to 3D rendering)
// ---------------------------------------------------------------------------

export interface Viewer3dState {
  content: string;
  loading: boolean;
  error: string | null;
}

export interface CodeEditorState {
  currentFile: string | null;
  content: string;
  loading: boolean;
  error: string | null;
  isDirty: boolean;
}

// ---------------------------------------------------------------------------
// Assembly payload (from server when sceneKind === 'assembly')
// ---------------------------------------------------------------------------

/** A parameter's resolved value — what `param()` returns. */
export type InstanceParamValue = string | number | boolean | (string | number)[];

/**
 * Control metadata of one definition parameter, as serialized on part
 * templates (`object.params`) and occurrences — everything the edit form
 * needs (the declaring file's sourceLocation is deliberately absent).
 */
export type InstanceParamDef = {
  label: string;
  defaultValue: InstanceParamValue;
  currentValue: InstanceParamValue;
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

/**
 * What a record made from a generated definition carries (`definePart`,
 * `defineAssembly`): the definition's id and the values it was built with,
 * by id — defaults included, as the engine completed them. The Edit
 * parameters dialog opens the definition's schema dialog on it.
 */
export type GeneratedValues = { definition: string; values: Record<string, InstanceParamValue> };

export type SerializedAssemblyInstance = {
  instanceId: string;
  partId: string;
  partName: string;
  position: { x: number; y: number; z: number };
  quaternion: { x: number; y: number; z: number; w: number };
  /** EFFECTIVE grounding — the engine already applied the scoped-grounding rule. */
  grounded: boolean;
  /**
   * Owning scope: "" (or absent, on older engines) for instances inserted by
   * the open file itself; an occurrence path ("asm-0", "asm-0/asm-1") for
   * instances a sub-assembly body inserted. Occurrence-owned instances'
   * sourceLocations point into the SUB-ASSEMBLY's file, so statement edits
   * (translate/ground/rename/delete) must not target them from this view.
   */
  owner?: string;
  name: string;
  /**
   * EFFECTIVE `.transparent()` in (0, 1] — the instance's own value combined
   * with every enclosing occurrence's. Absent when the instance renders
   * opaque (and on engines predating it).
   */
  transparency?: number;
  /** Resolved parameter values of the instance's template variant. */
  paramValues?: Record<string, InstanceParamValue>;
  /** The `configurations()` row `insert(def, 'Name')` named; absent for the literals (Default). */
  configuration?: string;
  /** The variant's `property()` values as the assembly reads them; absent when the part declares none. */
  properties?: Record<string, InstanceParamValue>;
  sourceLocation?: { filePath: string; line: number; column: number };
  /**
   * Present on a replica produced by a `replicate()` statement. Its
   * statement is that `replicate()` call (sourceLocation points there), so
   * per-record writebacks (translate/ground/rename/delete) must not target
   * it — edit the replicate statement's row instead.
   */
  replica?: ReplicaTag;
  /** An insert of a generated part (`definePart`): its definition and values. */
  generated?: GeneratedValues;
  /**
   * An engine-owned part a generator made (`defineAssembly`): its definition
   * and template type. Read-only (G8): its statement is the generator's, and
   * its values are the insert's that made it.
   */
  generatedBy?: { definition: string; type: string };
};

/**
 * Stamped on every record a `replicate()` statement produced: `of` is the
 * seed record's id (same kind as the tagged record), `statement` the
 * replicate record's id, `row` the 0-based row that produced it.
 */
export type ReplicaTag = { of: string; statement: string; row: number };

/** One mate side as a `replicate()` statement references it. */
export type SerializedReplicateSide =
  | { kind: 'connector'; instanceId: string; connectorId: string }
  | { kind: 'frame'; connectorId: string }
  | { kind: 'geometry'; instanceId: string; exposeName: string };

/**
 * One `replicate(seed, targets, rows)` statement: the seed record, the
 * outer mate sides that vary per replica (columns), one replacement row per
 * replica, and the record each row produced. Ids are the render's scene
 * ids (connector ids re-mint per render, like mate sides).
 */
export type SerializedAssemblyReplicate = {
  replicateId: string;
  /** Scope the statement ran in: "" for the open file. */
  owner: string;
  seed: { instanceId?: string; occurrenceId?: string };
  targets: SerializedReplicateSide[];
  rows: SerializedReplicateSide[][];
  produced: { instanceId?: string; occurrenceId?: string }[];
  sourceLocation?: { filePath: string; line: number; column: number };
};

/** One inserted sub-assembly: `insert(assembly('name', cb))` in the open file or nested. */
export type SerializedAssemblyOccurrence = {
  occurrenceId: string;
  assemblyName: string;
  name: string;
  parentPath: string;
  /** Local to the parent scope's frame (== world for root-scope occurrences). */
  position: { x: number; y: number; z: number };
  quaternion: { x: number; y: number; z: number; w: number };
  /** Declared `.grounded()` on the occurrence handle. */
  grounded: boolean;
  /** Whether the grounded-frame chain reaches the root from here. */
  groundConnected: boolean;
  /** The definition's `param()` interface — the occurrence edit form's rows. */
  params?: InstanceParamDef[];
  /** Resolved parameter values of this occurrence's run. */
  paramValues?: Record<string, InstanceParamValue>;
  /** The `configurations()` row `insert(def, 'Name')` named; absent for the literals (Default). */
  configuration?: string;
  /** The row names the definition's `configurations()` declares, in table order; absent without a table. */
  configurations?: string[];
  /**
   * Handles the assembly() callback RETURNED, keyed by return-object path
   * (plain-object nesting flattened: `{ left: { p1 } }` → `["left","p1"]`).
   * How a mate in the inserting file spells a reference into this occurrence:
   * `<binding>.parts.<path...>`. Always an array (possibly empty) on current
   * engines; absent only on engines predating occurrence exports.
   */
  exports?: { path: string[]; instanceId?: string; occurrenceId?: string }[];
  sourceLocation?: { filePath: string; line: number; column: number };
  /** Present on a replica produced by a `replicate()` statement — see SerializedAssemblyInstance.replica. */
  replica?: ReplicaTag;
  /**
   * An occurrence of a generated assembly (`defineAssembly`): its definition
   * and values. Everything under it is engine-owned (read-only); its own
   * header keeps its actions.
   */
  generated?: GeneratedValues;
};

export type SerializedAssemblyMate = {
  mateId: string;
  /** The authored `.name('…')`, when the statement has one. */
  name?: string;
  /** Scope the mate() statement ran in: "" (or absent) for the open file. */
  owner?: string;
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
  /** Present on a replicated mate: its statement is the `replicate()` call; edit the seed mate instead. */
  replica?: ReplicaTag;
};

/**
 * One `relation()` statement: a gear or rack-and-pinion coupling between
 * the free motions of two mates, by their ids. `ratio` is positive — gear:
 * turns of B per turn of A; rack-and-pinion: B's travel per revolution of
 * A — and `reverse` carries the sense.
 */
export type SerializedAssemblyRelation = {
  relationId: string;
  name?: string;
  /** Scope the relation() statement ran in: "" for the open file. */
  owner: string;
  type: 'gear' | 'rack-and-pinion';
  mateA: string;
  mateB: string;
  ratio: number;
  reverse: boolean;
  sourceLocation?: { filePath: string; line: number; column: number };
};

/**
 * One `connector('name', [x, y, z])` declared at assembly level: a mate
 * frame attached to no geometry, in assembly coordinates (root scope only,
 * so local equals world). `connectorId` is the render's scene id — re-minted
 * per render, so long-lived references re-find by `name`.
 */
export type SerializedAssemblyConnector = {
  connectorId: string;
  name: string;
  owner: string;
  origin: Vec3Data;
  xDirection: Vec3Data;
  yDirection: Vec3Data;
  normal: Vec3Data;
  sourceLocation?: { filePath: string; line: number; column: number };
  /** Present on a copy of an assembly connector — see ConnectorData.copy. */
  copy?: ConnectorCopyRef;
};

export type SerializedAssembly = {
  instances: SerializedAssemblyInstance[];
  mates: SerializedAssemblyMate[];
  /** Absent on engines predating assembly() definitions. */
  occurrences?: SerializedAssemblyOccurrence[];
  /** Absent on engines predating assembly connectors. */
  connectors?: SerializedAssemblyConnector[];
  /** Absent on engines predating `replicate()`. */
  replicates?: SerializedAssemblyReplicate[];
  /** Absent on engines predating `relation()`. */
  relations?: SerializedAssemblyRelation[];
};

/**
 * Per-row state used by the parts panel. Augments the server payload with
 * UI-only fields like in-memory visibility.
 */
export type RenderedInstance = SerializedAssemblyInstance & {
  visible: boolean;
};

export interface FileItem {
  name: string;
  isDirectory: boolean;
  path: string;
  children?: FileItem[];
  expanded?: boolean;
}
