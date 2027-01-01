// The engine-facing scene manager contract the server drives.

import type {
  AssemblyExportOutcome,
  AssemblyExportPose,
  AssemblySolution,
  DrawingPicksRequest,
  DrawingPicksResult,
  DrawingRender,
  ExportOptions,
  ExportResult,
  FlatFaceRequest,
  FlatPatternExportOutcome,
  FlatPatternExportRequest,
  FlatPatternView,
  OutputRunOutcome,
  OutputRunRequest,
  OutputSnapshot,
  FeatureSlotRequest,
  FeatureSlotSynthesis,
  GeneratedRenderReport,
  InterferenceRequest,
  RenderChangeTracker,
  ResolveSelectionRequest,
  ResolveSelectionResult,
  SceneCompareOptions,
  SceneInterferenceOutcome,
  SceneOptions,
  SceneValidationOutcome,
  SolidExportOptions,
  SheetWriteOptions,
  ValidateSceneRequest,
  ViewCacheStats,
} from '../../../lib/dist/index.js';
import type { SerializedAssembly } from './assembly-types.ts';
import type { KernelGhostRequest, SketchOffsetPlanRequest, SketchRegionsRequest } from './ghost-requests.ts';
import type { MeasureRef, SelectionBoundary, SelectionSynthesisOptions } from './query-types.ts';

export type SceneManager = {
  // The project a `load()`'s `imports/` and a `text()`'s font file are
  // read under. Every engine has it; optional so the structural type never
  // refuses a manager — see `FluidCadServer.rootEngine`.
  rootPath?: string;
  // `options.detail`: the tier the scene's generated parts are built at
  // (`'preview' | 'full'`, default `'full'`). An engine that predates it
  // ignores the argument.
  startScene(options?: SceneOptions): any;
  startAssemblyScene(options?: SceneOptions): any;
  // Optional: may predate drawings. The scene of a `*.drawing.js` file.
  startDrawingScene?(options?: SceneOptions): any;
  renderScene(scene: any): any;
  // Optional: may predate generated parts. What a render did with them
  // (layouts, templates built / kept / cached, times) and the template
  // cache's state.
  getGeneratedReport?(scene: any): GeneratedRenderReport;
  // Optional: may predate generated parts. Project modules changed (a
  // saved file and its importers): the generated definitions they define
  // take a new code version; answers their ids.
  noteCodeChanged?(files: Iterable<string>): string[];
  // Optional: may predate generated parts. Dispose what the generated-part
  // cache holds — a recompute from scratch.
  clearGeneratedTemplates?(): void;
  getAssemblyData(scene: any): SerializedAssembly | null;
  // Optional: may predate drawings. What a rendered drawing scene made:
  // its sheets as a display list and the rows that made them; null for a
  // part or an assembly scene. A title block's material name and mass
  // come from the materials table told (`setProviderMaterials`).
  getDrawingData?(scene: any): DrawingRender | null;
  // Optional: may predate drawings. One sheet of a rendered drawing scene
  // as an SVG page, by its place among the drawing's sheets; null for a
  // scene that is no drawing's, and a sheet it does not have.
  writeDrawingSheet?(scene: any, sheet: number, options?: SheetWriteOptions): string | null;
  // Optional: may predate annotations. Picks in a view as the references an
  // annotation is written with, and the dimension they make.
  resolveDrawingPicks?(scene: any, request: DrawingPicksRequest): DrawingPicksResult;
  // Optional: may predate drawings. Let go of the projected views kept
  // across renders — a recompute from scratch.
  clearDrawingViews?(): void;
  // Optional: may predate drawings. What the view cache did and holds.
  getDrawingViewStats?(): ViewCacheStats;
  // Optional: may predate the engine-side mate solve. Where an assembly's
  // mates put its instances, with each joint's outcome; null for a part
  // scene. An engine without it places instances at their statement poses
  // wherever a pose is not handed in (measure, interfere, export).
  getAssemblySolution?(scene: any): AssemblySolution | null;
  rollbackScene(scene: any, rollbackIndex: number, opts?: { partScoped?: boolean }): any;
  // Optional: may predate timeline-ordered renders — the stop is then the
  // last row, unscoped.
  renderStop?(scene: any): { stop: number; scopePartId: string | null };
  // `options.rebuild`: feature ids whose code changed since `previousScene`
  // was built — their statements rebuild though their values match. An
  // engine that predates it ignores the argument.
  compare(previousScene: any, currentScene: any, changes?: RenderChangeTracker, options?: SceneCompareOptions): any;
  // Optional: the manager comes from the project's fluidcad install, which
  // may predate scene disposal.
  disposeScene?(scene: any): void;
  // Optional: may predate render change summaries. Only a render flagged
  // `changes` (the MCP's writes) asks for one — see `RenderOptions`.
  trackRenderChanges?(): RenderChangeTracker;
  setCurrentFile(filePath: string): void;
  importFile(projectPath: string, fileName: string, data: Uint8Array): any;
  getShapeProperties(scene: any, shapeId: string): any;
  getFaceProperties(scene: any, shapeId: string, faceIndex: number): any;
  getEdgeProperties(scene: any, shapeId: string, edgeIndex: number): any;
  // Optional: may predate shape sizes in the shape list (area of a body, length of a curve).
  getShapeSizes?(scene: any, shapeIds: readonly string[]): Record<string, { area?: number; length?: number }>;
  // Optional: may predate feature picks on geometry (the features whose buckets hold a face or an edge).
  getShapeOwners?(scene: any, shapeId: string, sub: { type: 'face' | 'edge'; index: number }): { id: string; type: string; uniqueType: string; name: string }[];
  measure(scene: any, refs: MeasureRef[]): any;
  // Optional: the manager comes from the project's fluidcad install, which
  // may predate filter-expression resolution.
  resolveSelection?(scene: any, request: ResolveSelectionRequest, synthesis?: SelectionSynthesisOptions): ResolveSelectionResult;
  // Optional: may predate geometry validation.
  validate?(scene: any, request: ValidateSceneRequest): SceneValidationOutcome;
  // Optional: may predate interference checking.
  interfere?(scene: any, request: InterferenceRequest): SceneInterferenceOutcome;
  // Optional: may predate scratch builds. The overall exact bounds of the
  // solids the scene renders, in its unit — an assembly's with every
  // instance where its mates put it; null when it renders no solid.
  getRenderedBounds?(scene: any): { min: [number, number, number]; max: [number, number, number] } | null;
  // Optional: may predate the per-instance solid lookup. Instance id → the
  // rendered solids it shows (the pool validate / interfere address); null
  // for a part scene.
  getInstanceShapeIds?(scene: any): Map<string, string[]> | null;
  explainSelection(
    scene: any,
    refs: { shapeId: string; sub: { type: 'edge' | 'face'; index: number } }[],
    before?: SelectionBoundary,
  ): any;
  synthesizeApplyFeature(
    scene: any,
    refs: { shapeId: string; sub: { type: 'edge' | 'face'; index: number } }[],
    feature: 'fillet' | 'chamfer' | 'shell' | 'sketch' | 'extrude' | 'sweep' | 'loft' | 'plane' | 'revolve' | 'wrap' | 'helix' | 'project' | 'connector' | 'expose' | 'hole' | 'color' | 'intersection-curve' | 'projected-curve' | 'offset-curve' | 'bridge' | 'curve' | 'thicken' | 'offset-surface' | 'fill' | 'split' | 'delete-face' | 'flange',
    value: number | string | undefined,
    chains?: {
      seed: { shapeId: string; sub: { type: 'edge' | 'face'; index: number } };
      members: { shapeId: string; sub: { type: 'edge' | 'face'; index: number } }[];
    }[],
    options?: {
      namer?: (producers: { line: number; nameHint: string }[]) => (string | null)[];
      bindable?: (producer: { line: number; featureType?: string }) => boolean;
      params?: { name: string; value: number }[];
    },
    before?: SelectionBoundary,
  ): any;
  // Optional: may predate custom feature pickers.
  synthesizeFeatureSlots?(
    scene: any,
    request: FeatureSlotRequest,
    options?: SelectionSynthesisOptions,
    before?: SelectionBoundary,
  ): FeatureSlotSynthesis | { ok: false; reason: string };
  // Optional: the manager comes from the project's fluidcad install, which
  // may predate consumer-side exposure resolution.
  resolvePickExposure?(
    scene: any,
    ref: { shapeId: string; sub: { type: 'edge' | 'face'; index: number } },
  ): any;
  // Optional: may predate the projection tool's cross-part references.
  resolveStatementPart?(
    scene: any,
    loc: { filePath: string; line: number; column?: number },
  ): any;
  // Optional: may predate the curve and surface questions. What the
  // statement at a call site left: a curve of its own, a surface.
  resolveStatementProduct?(
    scene: any,
    loc: { filePath: string; line: number; column?: number },
  ): { curve: boolean; surface: boolean } | null;
  // Optional: may predate the cross-part dependency-loop guard.
  resolvePartDependency?(
    scene: any,
    from: { filePath: string; line: number; column?: number },
    to: { filePath: string; line: number; column?: number },
  ): any;
  // Optional: may predate the tangent mate's contact classification.
  resolveContactPick?(
    scene: any,
    ref: { shapeId: string; sub: { type: 'edge' | 'face'; index: number } },
  ): any;
  // Optional: may predate mate connectors made from a picked face or edge
  // (`.implicit()`, `connector(definition, …)`): the part a pick belongs to.
  resolveMatePick?(
    scene: any,
    ref: { shapeId: string; sub: { type: 'edge' | 'face'; index: number } },
  ): any;
  // Optional: may predate mate connectors made from a pick. The implicit
  // connectors the scene's mates read, where their statements stand.
  implicitMateConnectors?(scene: any): { name: string; filePath: string; line: number; column: number }[];
  // Optional: may predate the synthesis-free hover anchors (older kernels
  // only answer through suggestConnectorAnchors).
  suggestConnectorFrames?(
    scene: any,
    ref: { shapeId: string; sub: { type: 'edge' | 'face'; index: number } },
    purpose?: 'connector' | 'hole',
  ): any;
  // Optional: the manager comes from the project's fluidcad install, which
  // may predate connector anchor suggestions.
  suggestConnectorAnchors?(
    scene: any,
    ref: { shapeId: string; sub: { type: 'edge' | 'face'; index: number } },
    options?: {
      namer?: (producers: { line: number; nameHint: string }[]) => (string | null)[];
      bindable?: (producer: { line: number; featureType?: string }) => boolean;
      params?: { name: string; value: number }[];
    },
    purpose?: 'connector' | 'hole',
  ): any;
  // Optional: the manager comes from the project's fluidcad install, which
  // may predate the 2D target resolver (offset edit seeding). The options
  // arg (text-path seeding needs guides) is ignored by kernels predating it.
  resolveSketchStatementTargets?(scene: any, descriptors: unknown[]): any;
  // Optional: predates the text dialogs' path-layout glyph preview. The
  // path-only options (offset/startAt/flip) are ignored by kernels
  // predating them.
  buildTextPathPreview?(scene: any, request: {
    shapeId: string;
    text: string;
    font?: string;
    weight: number;
    italic: boolean;
    size: number;
    align: string;
    lineSpacing: number;
    letterSpacing: number;
    offset?: number;
    startAt?: number;
    flip?: boolean;
  }): { polylines: number[][] } | { reason: string };
  // Optional: the manager comes from the project's fluidcad install, which
  // may predate sketch-scoped selection synthesis.
  synthesizeSketchApplyFeature?(
    scene: any,
    refs: { shapeId: string }[],
    feature: 'fillet' | 'offset' | 'text' | 'copy' | 'mirror',
    value: number | string | undefined,
    options?: {
      namer?: (producers: { line: number; nameHint: string }[]) => (string | null)[];
      bindable?: (producer: { line: number; featureType?: string }) => boolean;
      params?: { name: string; value: number }[];
      /** Copy: one pick per edge-picked direction, in direction order. Mirror: the single line pick. */
      axisRefs?: { shapeId: string }[];
      /**
       * Offset only: the dialog's `.close()` chain. A project kernel
       * predating it ignores the field — the route re-attaches the payload
       * to the returned spec, so the statement the transform writes carries
       * the toggle either way.
       */
      offset?: { close: boolean };
      /** Slot only: the dialog's Remove-original toggle (`deleteSource`). */
      slot?: { removeOriginal: boolean };
    },
  ): any;
  expandTangentChain(
    scene: any,
    ref: { shapeId: string; sub: { type: 'edge' | 'face'; index: number } },
    before?: SelectionBoundary,
  ): any;
  expandBucket(
    scene: any,
    ref: { shapeId: string; sub: { type: 'edge' | 'face'; index: number } },
    before?: SelectionBoundary,
  ): any;
  listSelectionGroups(
    scene: any,
    ref: { shapeId: string; sub: { type: 'edge' | 'face'; index: number } },
    before?: SelectionBoundary,
  ): any;
  // Optional: predates the loop selection (double-click on a surface's rim).
  expandLoop?(
    scene: any,
    ref: { shapeId: string; sub: { type: 'edge' | 'face'; index: number } },
    before?: SelectionBoundary,
  ): any;
  resolveFeatureSources(scene: any, boundary: SelectionBoundary): any;
  // Optional: predates the live dialog geometry preview ("ghost").
  buildFeatureGhost?(scene: any, request: KernelGhostRequest): any;
  // Optional: predates the dialog region picker.
  buildSketchRegions?(scene: any, request: SketchRegionsRequest): any;
  // Optional: predates the sketcher's constrained Offset tool.
  planSketchOffset?(scene: any, request: SketchOffsetPlanRequest): any;
  hitTest(
    scene: any,
    shapeId: string,
    rayOrigin: [number, number, number],
    rayDir: [number, number, number],
    edgeThreshold: number,
  ): any;
  // `options.format` picks the writer: the solids themselves (`step`, `stl`)
  // or a drawing of their view on a plane (`dxf`, `svg`). An engine that predates
  // the drawing formats writes an STL for them — see
  // `FluidCadServer.exportShapes`, which refuses that answer.
  exportShapes(scene: any, shapeIds: string[], options: ExportOptions): ExportResult;
  exportAssembly(
    scene: any,
    options: ExportOptions & { name: string; livePoses?: AssemblyExportPose[] },
  ): AssemblyExportOutcome;
  // Optional: may predate flat patterns. Every sheet metal part's flat
  // pattern, as the flat pane draws it and the bend table lists it, with
  // the faces the request puts on the bench (`fixed`, at most one a part).
  // `options.slabs` lists the plain slabs too (flat plates no sheet metal
  // tool built); an engine that predates them does not read it.
  flatPatterns?(scene: any, fixed?: readonly FlatFaceRequest[], options?: { slabs?: boolean }): FlatPatternView[];
  // Optional: may predate flat patterns. One part's flat pattern as a DXF
  // or SVG, or why it cannot be written.
  exportFlatPattern?(scene: any, request: FlatPatternExportRequest): FlatPatternExportOutcome;
  // Optional: may predate providers. What provider `id` answers about the
  // scene for the arguments a query sent (parsed JSON; undefined for none),
  // kept per scene and arguments until the scene is disposed. Throws an
  // error named `UnknownProviderError` (with `known`, the ids there are) or
  // `ProviderArgsError` for a request it cannot answer.
  query?(scene: any, id: string, args?: unknown): unknown;
  // Optional: may predate the providers' materials. The materials table its
  // providers read from now on (`context.materials`): the merged list
  // `GET /api/materials` answers. An answer is kept per table.
  setProviderMaterials?(materials: readonly unknown[]): void;
  // Optional: may predate providers. The ids a query may name, sorted.
  providers?(): string[];
  // Optional: may predate package providers. The package each package's
  // provider belongs to, by its key (`@acme/nest:sheets` → `@acme/nest`).
  providerPackages?(): Record<string, string>;
  // Optional: may predate scene facts. The names of the facts that hold of
  // the scene (`sheetMetal`, `mates`, `sectionView`, then each provider's
  // whose fact holds, by its id), read off what the render built: sent with
  // every `scene-rendered`, for the page's workspaces to wait on.
  facts?(scene: any): string[];
  // Optional: may predate outputs. Every output a run may name, as plain
  // data (`GET /api/outputs`), by id.
  outputs?(): OutputSnapshot[];
  // Optional: may predate outputs. Output `id` written from the scene, or
  // why not (400 for a request that does not read, 422 for one the scene
  // cannot satisfy). An engine without it still writes the flat pattern
  // through `exportFlatPattern`.
  runOutput?(scene: any, id: string, request: OutputRunRequest): OutputRunOutcome;
};
