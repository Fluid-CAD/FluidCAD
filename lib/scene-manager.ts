import { Scene, type SceneOptions } from "./rendering/scene.js";
import { AssemblyScene, SerializedAssemblyConnector, SerializedInstance, SerializedMate, SerializedOccurrence, SerializedRelation, SerializedReplicate } from "./rendering/assembly-scene.js";
import { SceneRenderer } from "./rendering/render.js";
import { SceneCompare, type SceneCompareOptions } from "./rendering/scene-compare.js";
import { AssemblyCompare } from "./rendering/assembly-compare.js";
import { DrawingScene, type DrawingRender } from "./rendering/drawing-scene.js";
import { DrawingCompare } from "./rendering/drawing-compare.js";
import { DrawingPicks, type DrawingPicksRequest, type DrawingPicksResult } from "./features/drawing/drawing-picks.js";
import { ViewCache, type ViewCacheStats } from "./features/drawing/view-cache.js";
import { DxfWriter, SvgWriter, type SheetWriteOptions } from "./io/drawing/index.js";
import { resolveMaterial } from "./common/materials.js";
import type { AssemblySolution } from "./rendering/assembly-solution.js";
import { SceneDisposal } from "./rendering/scene-disposal.js";
import { GeneratedTemplateCache, type GeneratedCacheStats } from "./rendering/generated-template-cache.js";
import { GeneratedBuildReports, type GeneratedBuildReport } from "./rendering/generated-build-report.js";
import { GeneratedCode } from "./sdk/generated-code.js";
import { RenderChangeTracker } from "./rendering/render-changes.js";
import { buildFeatureGhost } from "./rendering/feature-ghost.js";
import type { FeatureGhostRequest, FeatureGhostResult } from "./rendering/feature-ghost.js";
import { buildSketchRegions } from "./rendering/sketch-regions.js";
import type { SketchRegionsRequest, SketchRegionsResult } from "./rendering/sketch-regions.js";
import { planSketchOffset } from "./rendering/offset-plan.js";
import type { SketchOffsetPlanRequest, SketchOffsetPlanResult } from "./rendering/offset-plan.js";
import { buildTextPathPreview } from "./rendering/text-path-preview.js";
import type { TextPathPreviewRequest } from "./rendering/text-path-preview.js";
import { MESH_PRESETS, DEFAULT_MESH_QUALITY } from "./oc/mesh.js";
import type { MeshQuality } from "./oc/mesh.js";
import type { FluidCADOptions } from "./index.js";
import { createUnitRegistry, getUnitRegistry } from "./units/registry.js";
import { MM_PER_UNIT } from "./units/units.js";
import { Shape } from "./common/shape.js";
import type { LengthUnit } from "./units/units.js";
import { createProjectUnitLookup, resolveProjectUnit } from "./project-unit.js";
import { FileImport, type ImportContents } from "./io/file-import.js";
import { BuildError } from "./common/build-error.js";
import { FileExport } from "./io/file-export.js";
import type { ExportOptions, ExportResult, FlatExportOptions } from "./io/file-export.js";
import type { FlatFaceRequest } from "./features/sheet-metal/flat-face-request.js";
import type { FlatPatternsOptions } from "./features/sheet-metal/flat-pattern-service.js";
import type { FlatPatternView } from "./features/sheet-metal/flat-pattern-view.js";
// Loading it registers the `flat-patterns` provider, so it is there before any query.
import { flatPatternsProvider, FlatPatternsQuery } from "./features/sheet-metal/flat-patterns-provider.js";
// Loading it registers the `flat-pattern` output, which writes from that provider.
import { flatPatternOutput } from "./features/sheet-metal/flat-pattern-output.js";
// Loading it registers the `flat-manifest` output, the JSON list beside the flat pattern files.
import "./features/sheet-metal/flat-manifest-output.js";
import { Providers, type ProviderQueryOptions } from "./sdk/provider-registry.js";
import { ProviderMaterialTables, type ProviderMaterials } from "./sdk/provider-materials.js";
import { SceneFacts } from "./rendering/scene-facts.js";
import { Outputs, type OutputRequest } from "./sdk/output-registry.js";
import { OutputRefusal, UnknownOutputError, type OutputFile, type OutputSnapshot } from "./sdk/output.js";
import { collectAssemblyExportTree, exportAssemblyTree } from "./io/assembly-export/index.js";
import type { AssemblyExportOptions, AssemblyExportPose, AssemblyExportPosesSource } from "./io/assembly-export/index.js";
import type { StepFileUnits } from "./oc/step-units.js";

/** What an import produced, for the "N solids, file unit INCH" report. */
/** What an assembly export produced, or why it was refused (`'reason' in outcome`). */
export type AssemblyExportOutcome =
  | { ok: true; data: string | Uint8Array; fileName: string; posesSource: AssemblyExportPosesSource; warnings?: string[] }
  | { ok: false; reason: string };

/**
 * What a render did with generated parts (see GeneratedBuildReport) and
 * what the template cache holds after it.
 */
export type GeneratedRenderReport = GeneratedBuildReport & { cache: GeneratedCacheStats };

export type ImportReport = {
  solidCount: number;
  /** What the import cached: solids, surfaces and curves. */
  contents: ImportContents;
  /** The unit the cached geometry is in (always mm). */
  unit: LengthUnit;
  /** The unit names the source file declared. */
  sourceUnits: StepFileUnits;
};
import { Solid } from "./common/solid.js";
import { ShapeProps, type OwnerMeasure } from "./oc/props.js";
import type { ShapeProperties } from "./oc/props.js";
import { FaceProps } from "./oc/face-props.js";
import type { FaceProperties } from "./oc/face-props.js";
import { EdgeProps } from "./oc/edge-props.js";
import type { EdgeEndpoints, EdgeProperties } from "./oc/edge-props.js";
import { ShapeMeasure } from "./oc/shape-measure.js";
import { operandKindOf } from "./common/operand-check.js";
import { Explorer } from "./oc/explorer.js";
import { OccHitTest } from "./oc/hit-test.js";
import type { HitTestResult } from "./oc/hit-test.js";
import { MeasureOps } from "./oc/measure/measure-ops.js";
import { getOC } from "./oc/init.js";
import { Convert } from "./oc/convert.js";
import type { MeasureInput } from "./oc/measure/measure-ops.js";
import type { MeasureEntityRef, MeasurePose, MeasureResult } from "./oc/measure/measure-types.js";
import { explainSelection, synthesizeApplyFeature } from "./selection/explain.js";
import { FeatureSlotSynthesizer } from "./selection/feature-slots.js";
import type { FeatureSlotRequest, FeatureSlotSynthesis } from "./selection/feature-slots.js";
import {
  AnchorPurpose, ConnectorAnchorFrames, ConnectorAnchorSuggestions, suggestConnectorAnchors, suggestConnectorFrames,
} from "./selection/connector-anchors.js";
import {
  PartSite, PickExposureResolution, resolvePickExposure, resolveStatementPart, StatementLoc,
} from "./selection/expose-lookup.js";
import { resolvePartDependency } from "./selection/part-dependencies.js";
import { Producers, type StatementProduct } from "./selection/producers.js";
import { ContactPickResolution, resolveContactPick } from "./selection/contact-pick.js";
import { ImplicitMateConnector, MatePickResolution, implicitMateConnectors, resolveMatePick } from "./selection/mate-pick.js";
import { synthesizeSketchApplyFeature, resolveSketchStatementTargets, SketchTargetDescriptor } from "./selection/sketch-apply.js";
import type { SketchApplyFeatureKind, SketchPickRef, SketchSynthesizeOptions } from "./selection/sketch-apply.js";
import { expandBucket, expandLoop, expandTangentChain, ExpandBucketResult, ExpandLoopResult, ExpandTangentsResult } from "./selection/expand.js";
import { listSelectionGroups, SelectionGroupsResult } from "./selection/selection-groups.js";
import { resolveFeatureSources, FeatureSourcesResult } from "./selection/feature-sources.js";
import { resolveScopedScene } from "./selection/types.js";
import { SelectionResolver } from "./selection/resolve-selection.js";
import type { ResolveSelectionRequest, ResolveSelectionResult } from "./selection/resolve-selection.js";
import { SceneValidator } from "./validation/scene-validator.js";
import type { ValidateSceneRequest, SceneValidationOutcome } from "./validation/scene-validator.js";
import { SceneInterference } from "./validation/scene-interference.js";
import type { InterferenceMesher, InterferenceRequest, SceneInterferenceOutcome } from "./validation/scene-interference.js";
import { RenderedSolidPool } from "./validation/rendered-pool.js";
import { SceneBounds } from "./validation/scene-bounds.js";
import type { WorldBounds } from "./oc/shape-interference.js";
import { MeshBuilder } from "./rendering/mesh-builder.js";
import { ColoredBodies, type ColoredBody } from "./common/colored-body.js";
import type { BodyShape } from "./common/body-shape.js";
import type { SceneObjectMesh } from "./rendering/scene.js";
import type {
  ApplyFeatureKind, ApplyFeatureSynthesis, ExplainResult, PickChain, PickRef,
  SelectionBoundary, SelectionScene, SynthesizeOptions,
} from "./selection/types.js";
import { info } from "./common/log.js";

type BoundaryFailure = { ok: false; reason: string };

class SceneManager {
  currentScene: Scene = new Scene();
  currentFile: string = '';
  renderer: SceneRenderer;
  /**
   * The unit files without unit() run in (init options → fluidcad.json →
   * mm). Mutable: a host that re-reads fluidcad.json per render re-seeds it
   * here; the next startScene() picks it up.
   */
  projectUnit: LengthUnit;
  /**
   * The files' unit() declarations a host read before running them (a
   * package manifest's `fileUnits`), by file as setCurrentFile() names it;
   * empty unless a host sets it. Each render's unit registry gets it — see
   * UnitRegistryOptions.knownFileUnits.
   */
  knownFileUnits: ReadonlyMap<string, LengthUnit> = new Map();
  /**
   * Project files the current render read that no module import shows — a
   * load()'s imported asset. A host that re-serves a finished render checks
   * these along with the module graph before trusting it.
   */
  renderInputs = new Set<string>();
  /** @internal Listeners from onSceneStarted; public only because the class type is exported anonymously. */
  sceneStartedListeners = new Set<(scene: Scene) => void>();
  /** @internal The materials table providers read ({@link setProviderMaterials}), empty until a host tells one; public only because the class type is exported anonymously. */
  providerMaterials: ProviderMaterials = ProviderMaterialTables.EMPTY;

  constructor(public rootPath: string, public readonly meshQuality: MeshQuality, projectUnit: LengthUnit) {
    this.renderer = new SceneRenderer(meshQuality);
    this.projectUnit = projectUnit;
  }

  setCurrentFile(filePath: string) {
    this.currentFile = filePath;
    // Hosts call startScene() before setCurrentFile(): re-point the registry.
    getUnitRegistry().rootFile = filePath;
  }

  /** A fresh unit registry per render — every scene start, so per-test starts reset it too. */
  startUnitRegistry(): void {
    createUnitRegistry({
      projectUnit: this.projectUnit,
      rootFile: this.currentFile,
      projectUnitForFile: createProjectUnitLookup(this.rootPath),
      knownFileUnits: this.knownFileUnits,
    });
  }

  /** Note a file the render being evaluated depends on (absolute path). */
  recordRenderInput(filePath: string): void {
    this.renderInputs.add(filePath);
  }

  /** The files recorded since the current scene started. */
  getRenderInputs(): string[] {
    return [...this.renderInputs];
  }

  /**
   * Start the next render's scene. `options.detail` is the tier its
   * generated parts are built at — `'preview'` while the user is still
   * changing a value, `'full'` (the default) otherwise (see RenderDetail).
   */
  startScene(options: SceneOptions = {}) {
    this.startUnitRegistry();
    this.renderInputs = new Set();
    this.currentScene = new Scene(options);
    info("Starting new scene");
    this.notifySceneStarted(this.currentScene);
    return this.currentScene;
  }

  /** Start the next render's assembly scene; `options` as {@link startScene}'s. */
  startAssemblyScene(options: SceneOptions = {}): AssemblyScene {
    this.startUnitRegistry();
    this.renderInputs = new Set();
    const scene = new AssemblyScene(options);
    this.currentScene = scene;
    info("Starting new assembly scene");
    this.notifySceneStarted(scene);
    return scene;
  }

  /**
   * Start the next render's drawing scene — a `*.drawing.js` entry;
   * `options` as {@link startScene}'s.
   */
  startDrawingScene(options: SceneOptions = {}): DrawingScene {
    this.startUnitRegistry();
    this.renderInputs = new Set();
    const scene = new DrawingScene(options);
    this.currentScene = scene;
    info("Starting new drawing scene");
    this.notifySceneStarted(scene);
    return scene;
  }

  /**
   * Hear every scene startScene()/startAssemblyScene() creates. Starting a
   * scene replaces the current one without disposing it — a host's compare
   * frees what a replaced scene held ({@link compare}), and a scene dropped
   * without one goes through {@link disposeScene} — so whoever else starts
   * scenes (the test suite, per test) tracks them here to release them.
   * Returns the unsubscribe.
   */
  onSceneStarted(listener: (scene: Scene) => void): () => void {
    this.sceneStartedListeners.add(listener);
    return () => { this.sceneStartedListeners.delete(listener); };
  }

  /** @internal */
  notifySceneStarted(scene: Scene): void {
    for (const listener of this.sceneStartedListeners) {
      listener(scene);
    }
  }

  renderScene(scene: Scene) {
    return this.renderer.render(scene);
  }

  /**
   * Where an assembly's mates put its parts, with each joint's outcome —
   * see {@link AssemblySolution}. Null for a part scene.
   */
  getAssemblySolution(scene: Scene): AssemblySolution | null {
    return scene instanceof AssemblyScene ? scene.getSolution() : null;
  }

  getAssemblyData(scene: Scene): {
    instances: SerializedInstance[];
    mates: SerializedMate[];
    occurrences: SerializedOccurrence[];
    connectors: SerializedAssemblyConnector[];
    replicates: SerializedReplicate[];
    relations: SerializedRelation[];
  } | null {
    if (!(scene instanceof AssemblyScene)) {
      return null;
    }
    return {
      instances: scene.getSerializedInstances(),
      mates: scene.getSerializedMates(),
      occurrences: scene.getSerializedOccurrences(),
      connectors: scene.getSerializedAssemblyConnectors(),
      replicates: scene.getSerializedReplicates(),
      relations: scene.getSerializedRelations(),
    };
  }

  /**
   * What a rendered drawing scene made: its sheets as a display list
   * (`SheetDrawing`, which `SvgWriter.writeSheet` writes; each sheet with
   * its border and title block), and the rows —
   * sheets and views — with each one's status and its place on the sheets
   * (see {@link DrawingRender}). Null for a part or an assembly scene. Read
   * after {@link renderScene}.
   */
  getDrawingData(scene: Scene): DrawingRender | null {
    if (!(scene instanceof DrawingScene)) {
      return null;
    }
    // A title block states a material by its name and a mass by its
    // density: the table the host told (`setProviderMaterials`), else the
    // built-in list.
    return scene.getDrawing({
      material: id => (Object.hasOwn(this.providerMaterials, id) ? this.providerMaterials[id] : undefined) ?? resolveMaterial(id),
    });
  }

  /**
   * Picks in a view of a rendered drawing scene as the references an
   * annotation is written with, and the dimension they make — see
   * {@link DrawingPicks}. Only reads: nothing of the part is selected.
   */
  resolveDrawingPicks(scene: Scene, request: DrawingPicksRequest): DrawingPicksResult {
    if (!(scene instanceof DrawingScene)) {
      return { ok: false, reason: 'The scene is no drawing: a pick is resolved in a view of a *.drawing.js file.' };
    }
    return DrawingPicks.resolve(scene, request);
  }

  /**
   * One sheet of a rendered drawing scene as a file's text: an SVG page
   * (`SvgWriter.writeSheet`), or with `format: 'dxf'` a DXF
   * (`DxfWriter.writeSheet`). `sheet` is its place in
   * `getDrawingData(scene).drawing.sheets`. Null for a part or an assembly
   * scene, and for a sheet the drawing does not have. Written by the engine
   * that rendered the scene, whose fonts measured the sheet's text.
   */
  writeDrawingSheet(scene: Scene, sheet: number, options: SheetWriteOptions = {}): string | null {
    const page = this.getDrawingData(scene)?.drawing.sheets[sheet];
    if (!page) {
      return null;
    }
    if (options.format === 'dxf') {
      const { format: _format, ...dxf } = options;
      return DxfWriter.writeSheet(page, dxf);
    }
    const { format: _format, ...svg } = options;
    return SvgWriter.writeSheet(page, svg);
  }

  /**
   * What the view cache did since the engine started (or since
   * {@link clearDrawingViews}) and what it holds: the projected views of
   * drawings, kept across renders (`ViewCache`).
   */
  getDrawingViewStats(): ViewCacheStats {
    return ViewCache.shared.getStats();
  }

  /** Let go of every projected view the view cache holds — a recompute from scratch. */
  clearDrawingViews(): void {
    ViewCache.shared.clear();
  }

  /**
   * Re-emit the scene rolled back to `rollbackIndex` (view-only — nothing
   * rebuilds). The index counts timeline rows, the order a render lists
   * (Scene.getTimelineObjects). With `partScoped`, the rollback isolates the
   * target object's enclosing part: everything outside that part stays fully
   * rendered and only the part's own features after the index are hidden.
   * Falls back to the classic global prefix when the index lands outside any
   * part.
   *
   * Returns the stop hosts should echo as `rollbackStop` — the raw index
   * for global rollbacks (preserving the historical echo, which may exceed
   * the last index), the clamped target index for scoped ones — plus the
   * scoped part's id. The stop stays on the clicked row even when the scope
   * hides nothing (the part's last feature): the current marker belongs on
   * that row, and whether the view is actually truncated is derivable from
   * stop + part id (see the UI's isRollbackViewTruncated).
   */
  rollbackScene(
    scene: Scene,
    rollbackIndex: number,
    opts?: { partScoped?: boolean },
  ): { stop: number; scopePartId: string | null } {
    const rows = scene.getTimelineObjects();
    const lastIndex = rows.length - 1;
    const clamped = Math.min(rollbackIndex, lastIndex);
    const target = clamped >= 0 ? rows[clamped] : undefined;
    const part = opts?.partScoped && target ? scene.findEnclosingPart(target) : null;
    if (!part) {
      this.renderer.renderRollback(scene, clamped);
      return { stop: rollbackIndex, scopePartId: null };
    }

    // Membership scope, not an index range: "the rest of the scene" is
    // selected by findEnclosingPart, never by position relative to the
    // clicked part.
    const scope = new Set(
      rows.filter((obj, i) => i <= clamped || scene.findEnclosingPart(obj) !== part),
    );
    this.renderer.renderRollback(scene, clamped, scope);
    return { stop: clamped, scopePartId: part.id };
  }

  /**
   * The stop a fresh render reports as `rollbackStop`, and the part it is
   * scoped to: the last row, or the paused row of a part a breakpoint()
   * stopped (Scene.renderStop). Hosts echo both exactly as a rollback's, so a
   * pause inside a part marks its row while the rest of the file stays live.
   */
  renderStop(scene: Scene): { stop: number; scopePartId: string | null } {
    const { stop, part } = scene.renderStop();
    return { stop, scopePartId: part?.id ?? null };
  }

  /**
   * Carry `previous`'s builds over to `current` where they still hold, and
   * free the rest: every object of `previous` that `current` doesn't take
   * over is destroyed and every shape only `previous` reached is released —
   * a part scene's (SceneCompare), an assembly scene's (AssemblyCompare,
   * which hands its unpaired generated templates to the template cache
   * instead) and a drawing scene's (DrawingCompare, which pairs the parts
   * its views draw as an assembly's). Two scenes of different kinds share
   * nothing: the previous one is freed whole. A host drops `previous` once
   * this returns, and never compares it again.
   *
   * `changes` asks the compare to record what it replaces, for a change
   * summary after the render (see RenderChangeTracker). Only a render the
   * MCP flagged passes one; without it the compare is exactly the host's.
   * `options.rebuild` names the feature types whose code changed since
   * `previous` was built (a saved feature module): their statements rebuild
   * though their values match (see SceneCompareOptions).
   */
  compare(previous: Scene, current: Scene, changes?: RenderChangeTracker, options?: SceneCompareOptions) {
    if (previous instanceof AssemblyScene && current instanceof AssemblyScene) {
      return AssemblyCompare.compare(previous, current, changes, options);
    }
    if (previous instanceof DrawingScene && current instanceof DrawingScene) {
      return DrawingCompare.compare(previous, current, changes, options);
    }
    if (previous instanceof DrawingScene || current instanceof DrawingScene) {
      // A drawing's rows after its templates are not a part file's
      // statements: a prefix match between the two kinds means nothing.
      if (previous !== current) {
        changes?.captureBefore(previous, new Map());
        SceneDisposal.disposeScene(previous);
      }
      return current;
    }
    return SceneCompare.compare(previous, current, changes, options);
  }

  /**
   * A tracker for one render's change summary. Hand it to `compare` (or
   * `captureBefore` a scene about to be dropped without a compare), then
   * `summarize` the rendered scene. `limit` caps each list of the summary.
   */
  trackRenderChanges(limit?: number): RenderChangeTracker {
    return new RenderChangeTracker(limit);
  }

  /**
   * Free a scene that is being dropped without a compare against a
   * successor (forced full rebuild, session teardown).
   */
  disposeScene(scene: Scene) {
    SceneDisposal.disposeScene(scene);
  }

  /**
   * Free several scenes dropped together in one pass: a compare moves state
   * maps between scenes by reference, so two of them may share one raw
   * kernel handle, which must be deleted once.
   */
  disposeScenes(scenes: Scene[]) {
    SceneDisposal.disposeScenes(scenes);
  }

  /**
   * What `scene`'s render did with generated parts — each layout it ran
   * with its time, each part template and each generated part's variant it
   * holds with where its shapes came from (`built`, `kept` from the previous
   * render, `cached` from the template cache) and its build time — and what
   * the template cache holds now. Always on, kept beside the scene; nothing
   * is logged.
   */
  getGeneratedReport(scene: Scene): GeneratedRenderReport {
    return { ...GeneratedBuildReports.of(scene), cache: GeneratedTemplateCache.shared.getStats() };
  }

  /**
   * Project modules changed on disk — `files`: a saved file and every
   * project module that imports it, directly or through another. Every
   * generated definition one of them defines — a generated assembly
   * (`defineAssembly`'s module) or a generated part (`definePart`'s module,
   * or its feature class's) — takes a new code version, so nothing built
   * with its old code is served again, and the template cache drops what it
   * holds of it. Answers those definitions' ids — what a host notes for the
   * sessions that render them (a generated part's id is its feature's, which
   * the compare's `rebuild` reads too).
   */
  noteCodeChanged(files: Iterable<string>): string[] {
    const ids = GeneratedCode.modulesChanged(files);
    GeneratedTemplateCache.shared.dropDefinitions(ids);
    return ids;
  }

  /**
   * Dispose every generated part the template cache holds — a recompute
   * from scratch, a model unloaded. Parts a scene holds stay its own.
   */
  clearGeneratedTemplates(): void {
    GeneratedTemplateCache.shared.clear();
  }

  importFile(projectPath: string, fileName: string, data: Uint8Array): ImportReport {
    const { contents, unit, sourceUnits } = FileImport.importFile(projectPath, fileName, data);
    return { solidCount: contents.solids, contents, unit, sourceUnits };
  }

  getShapeProperties(scene: Scene, shapeId: string): ShapeProperties | null {
    for (const obj of scene.getAllSceneObjects()) {
      for (const shape of obj.getAddedShapes()) {
        if (shape.id === shapeId) {
          return ShapeProps.measure(shape);
        }
      }
    }
    return null;
  }

  /**
   * One face's properties, and — when the face is part of a surface rather
   * than a solid — that surface measured whole (`owner`).
   */
  getFaceProperties(scene: Scene, shapeId: string, faceIndex: number): (FaceProperties & { owner?: OwnerMeasure }) | null {
    for (const obj of scene.getAllSceneObjects()) {
      for (const shape of obj.getAddedShapes()) {
        if (shape.id === shapeId) {
          // The sub-shape wrappers only serve this read: all of them go with it.
          const faces = Explorer.findFacesWrapped(shape);
          try {
            if (faceIndex < 0 || faceIndex >= faces.length) {
              return null;
            }
            const owner = ShapeProps.ownerMeasure(shape);
            return { ...FaceProps.of(faces[faceIndex]), ...(owner ? { owner } : {}) };
          } finally {
            for (const face of faces) face.dispose();
          }
        }
      }
    }
    return null;
  }

  /**
   * The features whose buckets hold a face or an edge of a rendered solid —
   * the hole whose wall or rim it is, the extrude whose end face — in scene
   * order, oldest first: what a dialog's feature picker takes a click on
   * geometry as. Empty when no feature names it (a face a later feature
   * remade) or the shape is not in the scene.
   */
  getShapeOwners(scene: Scene, shapeId: string, sub: { type: 'face' | 'edge'; index: number }): ShapeOwner[] {
    const shape = findShapeById(scene, shapeId);
    if (!shape) {
      return [];
    }
    const subs = sub.type === 'face' ? Explorer.findFacesWrapped(shape) : Explorer.findEdgesWrapped(shape);
    try {
      const picked = subs[sub.index];
      if (!picked) {
        return [];
      }
      const owners: ShapeOwner[] = [];
      for (const obj of scene.getAllSceneObjects()) {
        if (obj.isInternal()) {
          continue;
        }
        const holds = obj.bucketDefs(sub.type).some(def => {
          const members = obj.getState(def.key);
          return Array.isArray(members) && members.some(member => member instanceof Shape && member.getShape().IsSame(picked.getShape()));
        });
        if (holds) {
          owners.push({ id: obj.id, type: obj.getType(), uniqueType: obj.getUniqueType(), name: obj.getName() });
        }
      }
      return owners;
    } finally {
      for (const entry of subs) entry.dispose();
    }
  }

  /**
   * One edge's properties and endpoints, and — when the edge is part of a
   * surface or a curve rather than a solid — that whole measured (`owner`).
   */
  getEdgeProperties(scene: Scene, shapeId: string, edgeIndex: number): (EdgeProperties & EdgeEndpoints & { owner?: OwnerMeasure }) | null {
    for (const obj of scene.getAllSceneObjects()) {
      for (const shape of obj.getAddedShapes()) {
        if (shape.id === shapeId) {
          const edges = Explorer.findEdgesWrapped(shape);
          try {
            if (edgeIndex < 0 || edgeIndex >= edges.length) {
              return null;
            }
            const edge = edges[edgeIndex];
            const owner = ShapeProps.ownerMeasure(shape);
            return { ...EdgeProps.of(edge), ...EdgeProps.endpoints(edge.getShape()), ...(owner ? { owner } : {}) };
          } finally {
            for (const edge of edges) edge.dispose();
          }
        }
      }
    }
    return null;
  }

  measure(scene: Scene, refs: MeasureEntityRef[]): MeasureResult | null {
    const inputs: MeasureInput[] = [];
    const owners: Shape[] = [];
    const disposers: (() => void)[] = [];
    // Where the mates put each instance — read once, and only when an
    // entity names an instance without bringing a pose of its own.
    let placedPoses: Map<string, MeasurePose> | null = null;
    try {
      for (const ref of refs) {
        const shape = findShapeById(scene, ref.shapeId);
        if (!shape) {
          return null;
        }
        // Every sub-shape wrapper only serves to find the picked one; all of
        // them go once the measure has run (the picked one's handle lives
        // until then, as does the moved copy taken from it below).
        const subShapes = ref.kind === 'face' ? Explorer.findFacesWrapped(shape) : Explorer.findEdgesWrapped(shape);
        disposers.push(() => {
          for (const sub of subShapes) sub.dispose();
        });
        if (ref.index < 0 || ref.index >= subShapes.length) {
          return null;
        }
        let subShape = subShapes[ref.index].getShape();
        // Assembly entities are measured where their instance sits. Part
        // shapes live once per template in the part's own frame, so the
        // sub-shape is moved (location only — no geometry copy; every
        // downstream kernel call reads through TopLoc_Location) by the
        // instance pose: the caller's live pose, else where the mates put
        // the instance (AssemblyScene.getSolution).
        if (ref.instanceId !== undefined) {
          if (!ref.pose && scene instanceof AssemblyScene) {
            placedPoses ??= scene.getPlacedPoses();
          }
          const pose = ref.pose ?? placedPoses?.get(ref.instanceId);
          if (!pose) {
            return null;
          }
          const [trsf, disposeTrsf] = Convert.toGpTrsfPose(pose.position, pose.quaternion);
          const location = new (getOC().TopLoc_Location)(trsf);
          const moved = subShape.Moved(location, false);
          subShape = moved;
          disposers.push(() => {
            moved.delete();
            location.delete();
            disposeTrsf();
          });
        }
        inputs.push({ ref, shape: subShape });
        owners.push(shape);
      }
      if (inputs.length === 0) {
        return null;
      }
      // Measure runs outside any build scope: sample at the scene's own density.
      const result = MeasureOps.measure(inputs, { quality: this.meshQuality, unit: scene.unit });
      result.entities.forEach((entity, i) => {
        const bodyKind = operandKindOf(owners[i]);
        if (bodyKind) {
          entity.bodyKind = bodyKind;
        }
      });
      return result;
    } finally {
      for (const dispose of disposers) {
        dispose();
      }
    }
  }

  /**
   * Evaluate a filter expression (or explicit picks) against the scene with
   * the candidate set a `select()` statement sees at the given scope and
   * statement boundary — see SelectionResolver. With synthesis options the
   * result also carries the selector the language would write for the
   * matches (SelectionSynthesizer).
   */
  resolveSelection(scene: Scene, request: ResolveSelectionRequest, synthesis?: SynthesizeOptions): ResolveSelectionResult {
    return SelectionResolver.resolve(scene, request, synthesis);
  }

  /**
   * Kernel soundness of the shapes the scene renders (topology, shell
   * closure, per-solid volume sign) — see SceneValidator. A successful
   * render says nothing about closure or orientation; this does.
   */
  validate(scene: Scene, request: ValidateSceneRequest = {}): SceneValidationOutcome {
    return SceneValidator.validate(scene, request);
  }

  /**
   * The overall exact bounds of the solids the scene renders, in its unit —
   * an assembly's with every instance where its mates put it; null when it
   * renders no solid. See SceneBounds.
   */
  getRenderedBounds(scene: Scene): WorldBounds | null {
    return SceneBounds.of(scene);
  }

  /**
   * Do any two bodies of the scene share volume — see SceneInterference.
   * Bodies of different parts (assembly: instances) that overlap are
   * clashes; overlaps inside one part are reported and never fail; fewer
   * than two parts is inconclusive, not a pass.
   */
  interfere(scene: Scene, request: InterferenceRequest = {}): SceneInterferenceOutcome {
    return SceneInterference.check(scene, request, request.includeGeometry ? this.interferenceMesher(scene) : undefined);
  }

  /**
   * Instance id → the ids of the rendered solids each assembly instance
   * shows — the same pool `validate` and `interfere` address it by (see
   * RenderedSolidPool.solidIdsByInstance). Null for a part scene.
   */
  getInstanceShapeIds(scene: Scene): Map<string, string[]> | null {
    return RenderedSolidPool.solidIdsByInstance(scene);
  }

  /**
   * Meshes a shared volume at the scene's density, every solid of the
   * boolean's result (two bodies may meet in more than one place) as the
   * scene renders its own solids — faces and edges, world space.
   */
  interferenceMesher(scene: Scene): InterferenceMesher {
    const builder = new MeshBuilder(this.meshQuality);
    return (shape) => {
      const meshes: SceneObjectMesh[] = [];
      for (const raw of Explorer.findShapes(shape, Explorer.getOcShapeType('solid'))) {
        const solid = Solid.fromTopoDSSolid(Explorer.toSolid(raw));
        meshes.push(...(builder.build(solid, scene.unit) ?? []));
      }
      return meshes;
    };
  }

  exportShapes(scene: Scene, shapeIds: string[], options: ExportOptions): ExportResult {
    // Each body leaves with the colours its holder resolves for it (the
    // final state, scope-less). Curves are construction geometry and are
    // never exported.
    const bodies: ColoredBody<BodyShape>[] = [];
    for (const obj of scene.getAllSceneObjects()) {
      for (const shape of obj.getAddedShapes()) {
        if (shapeIds.includes(shape.id) && shape.isBody()) {
          bodies.push(ColoredBodies.fromHolder(obj, shape as BodyShape));
        }
      }
    }

    if (bodies.length === 0) {
      throw new BuildError('Nothing to export: no solid or surface matches.', 'Pick a solid or a surface to export.');
    }

    // The shapes' numbers are in the scene's unit unless the caller asserts otherwise.
    return FileExport.exportShapes(bodies, { ...options, unit: options.unit ?? scene.unit });
  }

  /**
   * The flat pattern of every sheet metal part of the scene, as the flat
   * pane draws it and the bend table lists it (`FlatPatternViews`). Parts
   * that are not sheet metal are left out; one that cannot be unfolded
   * carries its error and the faces to show. `fixed` puts a face on the
   * bench for the parts it names (`FlatPatterns.of`); a picked face the
   * scene cannot find throws a `FlatFaceRequestError`. `options.slabs`
   * lists the plain slabs too — flat plates of one thickness that no sheet
   * metal tool built — and every other solid with why it is no slab.
   *
   * It is the `flat-patterns` provider's answer (`query`), so it is kept
   * per scene and faces, and every surface that asks gets the same one
   * (the same value: do not change it).
   */
  flatPatterns(scene: Scene, fixed: readonly FlatFaceRequest[] = [], options: FlatPatternsOptions = {}): FlatPatternView[] {
    try {
      return this.query<FlatPatternView[]>(scene, flatPatternsProvider.id, { fixed, ...(options.slabs === true ? { slabs: true } : {}) });
    } catch (error) {
      // The provider answers a face the scene cannot find as arguments it cannot use; here it is the request's error, as it always was.
      throw FlatPatternsQuery.requestErrorOf(error) ?? error;
    }
  }

  /**
   * What provider `id` answers about `scene`, in the scene's unit, for
   * `args` as a query sent them (parsed JSON; left out for none). The
   * answer is kept until the scene is disposed, so asking again is cheap
   * (`Providers.query`). The provider's `context.model` reads part files
   * from the project's root ({@link rootPath}). Throws an
   * `UnknownProviderError` for an id no provider has and a
   * `ProviderArgsError` for arguments it refuses; a host tells them apart
   * by `name`.
   */
  query<T = unknown>(scene: Scene, id: string, args?: unknown): T {
    return Providers.query(scene, scene.unit, id, args, this.providerOptions()) as T;
  }

  /**
   * The materials table providers read from now on (`context.materials`):
   * the merged list `GET /api/materials` answers, `{ id, name, density,
   * densityUnit, source }` each (`ProviderMaterialTables.of`). The host
   * tells it before it asks the providers, since a material may have been
   * edited since: an answer is kept per table, so a changed table asks
   * again and the same one does not. Until told, the table is empty.
   */
  setProviderMaterials(materials: readonly unknown[]): void {
    this.providerMaterials = ProviderMaterialTables.of(materials);
  }

  /** @internal What every query of this manager is asked with: the project's root, and the materials table told. */
  providerOptions(): ProviderQueryOptions {
    return { root: this.rootPath || null, materials: this.providerMaterials };
  }

  /**
   * The names of the facts that hold of `scene` (`SceneFacts.of`):
   * `sheetMetal`, `mates`, `sectionView`, then each provider's whose fact
   * holds, by its id. Cheap, read off what the render built: hosts send
   * them with every render, and the page's workspaces wait on them
   * (`WorkspaceSpec.when`).
   */
  facts(scene: Scene): string[] {
    return SceneFacts.of(scene, { root: this.rootPath || null });
  }

  /** The ids a query may name, sorted. */
  providers(): string[] {
    return Providers.list().map(provider => provider.id);
  }

  /**
   * The package each package's provider belongs to, by its key
   * (`@acme/nest:sheets` → `@acme/nest`): what `GET /api/query` says beside
   * the ids, so a caller can tell where a provider comes from. FluidCAD's
   * own are not listed.
   */
  providerPackages(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const provider of Providers.list()) {
      if (provider.packageName !== null) {
        out[provider.id] = provider.packageName;
      }
    }
    return out;
  }

  /** Every output a run may name, as plain data, by id: what `GET /api/outputs` lists. */
  outputs(): OutputSnapshot[] {
    return Outputs.list();
  }

  /**
   * Output `id` written from `scene` (`Outputs.run`): the request's format,
   * arguments, options and input (parsed JSON), its files named after
   * `request.baseName`, their numbers in `request.unit` or else the
   * scene's. A request the output refuses comes back as why: a 400 for one
   * that does not read (an output nobody registered, with the `outputs`
   * there are in `details`; a format it does not write; an input it does
   * not take; arguments or options it cannot use), a 422 for one the scene
   * cannot satisfy (a part that cannot be unfolded). `details` holds what
   * goes back beside the message, such as the `parts` there are.
   */
  runOutput(scene: Scene, id: string, request: OutputRunRequest): OutputRunOutcome {
    try {
      const { unit, ...run } = request;
      return { ok: true, ...Outputs.run(scene, unit ?? scene.unit, id, run, this.providerOptions()) };
    } catch (error) {
      if (error instanceof UnknownOutputError) {
        return { ok: false, status: 400, reason: error.message, details: { outputs: error.known } };
      }
      if (error instanceof OutputRefusal) {
        return { ok: false, status: error.status, reason: error.message, ...(Object.keys(error.details).length > 0 ? { details: error.details } : {}) };
      }
      throw error;
    }
  }

  /**
   * One sheet metal part's flat pattern as a DXF or SVG: the `flat-pattern`
   * output's run (`runOutput`), in the shape this method has always
   * answered. Named `<baseName>-flat.<format>`, or
   * `<baseName>-<part>-flat.<format>` when the scene has several, with a
   * number after the part where two would be named alike. A part
   * that cannot be unfolded is refused with the engine's reason.
   */
  exportFlatPattern(scene: Scene, request: FlatPatternExportRequest): FlatPatternExportOutcome {
    const page = request.format === 'svg' ? request.svg ?? {} : {};
    const outcome = this.runOutput(scene, flatPatternOutput.id, {
      format: request.format,
      baseName: request.baseName,
      ...(request.unit !== undefined ? { unit: request.unit } : {}),
      args: {
        ...(request.part !== undefined ? { part: request.part } : {}),
        ...(request.fixed !== undefined ? { fixed: request.fixed } : {}),
        ...(request.slabs === true ? { slabs: true } : {}),
      },
      options: { ...(request.layers !== undefined ? { layers: request.layers } : {}), ...page },
    });
    if (outcome.ok === false) {
      const parts = outcome.details?.parts;
      return {
        ok: false,
        status: outcome.status,
        reason: outcome.reason,
        ...(Array.isArray(parts) ? { parts: parts as string[] } : {}),
      };
    }
    const [file] = outcome.files;
    return {
      ok: true,
      part: String(outcome.info.part),
      data: file.data,
      fileName: file.fileName,
      ...(outcome.warnings.length > 0 ? { warnings: outcome.warnings } : {}),
    };
  }

  /**
   * Export the whole assembly — every instance where it sits. `livePoses`
   * are a viewer's placements (a part dragged along a free joint, a mate
   * the Animate bar drove — motion only that viewer holds); without them
   * the instances go where the mates put them (AssemblyScene.getSolution),
   * and `posesSource` says which happened. A part scene is refused: it has
   * no instances to place.
   */
  exportAssembly(
    scene: Scene,
    options: AssemblyExportOptions & { name: string; livePoses?: AssemblyExportPose[] },
  ): AssemblyExportOutcome {
    if (!(scene instanceof AssemblyScene)) {
      return { ok: false, reason: 'Exporting an assembly targets an assembly — open a *.assembly.js file first.' };
    }
    const collected = collectAssemblyExportTree(scene, { name: options.name, livePoses: options.livePoses });
    if ('reason' in collected) {
      return { ok: false, reason: collected.reason };
    }
    const { data, fileName, warnings } = exportAssemblyTree(collected.tree, options);
    return { ok: true, data, fileName, posesSource: collected.tree.posesSource, ...(warnings ? { warnings } : {}) };
  }

  explainSelection(scene: Scene, refs: PickRef[], before?: SelectionBoundary): ExplainResult | BoundaryFailure {
    return withBoundary(scene, before, scoped => explainSelection(scoped, refs));
  }

  synthesizeApplyFeature(
    scene: Scene,
    refs: PickRef[],
    feature: ApplyFeatureKind,
    value?: number | string,
    chains: PickChain[] = [],
    options: SynthesizeOptions = {},
    before?: SelectionBoundary,
  ): ApplyFeatureSynthesis {
    return withBoundary(
      scene, before, scoped => synthesizeApplyFeature(scoped, refs, feature, value, chains, options),
    );
  }

  /**
   * The selectors a custom feature's picked values write, each slot checked
   * against its picker (see FeatureSlotSynthesizer). An edit's picks
   * resolve against the world before the edited statement.
   */
  synthesizeFeatureSlots(
    scene: Scene,
    request: FeatureSlotRequest,
    options: SynthesizeOptions = {},
    before?: SelectionBoundary,
  ): FeatureSlotSynthesis | BoundaryFailure {
    return withBoundary(scene, before, scoped => FeatureSlotSynthesizer.synthesize(scoped, request, options));
  }

  /**
   * Hover-time connector anchors for a picked face/edge: frames, default name
   * and the target file, without selector synthesis.
   */
  suggestConnectorFrames(
    scene: Scene,
    ref: PickRef,
    purpose: AnchorPurpose = 'connector',
  ): ConnectorAnchorFrames {
    return suggestConnectorFrames(scene, ref, purpose);
  }

  /** Connector anchor suggestions plus the synthesized source expression for a picked face/edge. */
  suggestConnectorAnchors(
    scene: Scene,
    ref: PickRef,
    options: SynthesizeOptions = {},
    purpose: AnchorPurpose = 'connector',
  ): ConnectorAnchorSuggestions {
    return suggestConnectorAnchors(scene, ref, options, purpose);
  }

  /**
   * Consumer-side pick resolution: the picked geometry's enclosing part and
   * that part's matching exposure. Cross-part references are authoring-frame
   * (parts designed in place), so assembly scenes refuse with a pointed
   * message instead of inventing pose-aware in-context semantics — EXCEPT
   * for mate picks (`context: 'mate'`): a tangent mate names geometry, not
   * coordinates, so the pose-dependence rationale doesn't apply and the
   * lookup runs over the assembly's part templates.
   */
  resolvePickExposure(
    scene: Scene,
    ref: PickRef,
    options: { context?: 'sketch' | 'mate' } = {},
  ): PickExposureResolution {
    if (scene instanceof AssemblyScene && options.context !== 'mate') {
      return {
        ok: false,
        reason: "cross-part geometry references are authored in the part file — open the part's own file to reference another part's geometry",
      };
    }
    return resolvePickExposure(scene, ref);
  }

  /**
   * The consumer side of a cross-part reference: the part whose body holds
   * the statement at `loc` (the sketch a projection lands in). Assembly
   * scenes have no authoring-frame consumer, so they resolve to null and
   * the caller keeps the ordinary same-part flow.
   */
  resolveStatementPart(scene: Scene, loc: StatementLoc): PartSite | null {
    if (scene instanceof AssemblyScene) {
      return null;
    }
    return resolveStatementPart(scene, loc);
  }

  /**
   * What the statement at `loc` left in the scene: a curve of its own, a
   * surface (see {@link Producers}). The code-writing layer asks before it
   * binds a statement to a variable as a wire or a surface input, so no list
   * of callees decides it. Null when the scene built nothing there; an
   * assembly scene holds instances, not statements, and answers null too.
   */
  resolveStatementProduct(scene: Scene, loc: StatementLoc): StatementProduct | null {
    if (scene instanceof AssemblyScene) {
      return null;
    }
    return Producers.ofStatement(scene, loc);
  }

  /**
   * Whether the part at `from` builds from the part at `to`, as the chain
   * of part names between them (`from` first) — null when it does not. The
   * consumer-side guard of a cross-part pick: a donor that already builds
   * from the consumer must not be read by it, or the two would depend on
   * each other and the next build would refuse the loop. Assembly scenes
   * have no authoring-frame consumer, so they resolve to null.
   */
  resolvePartDependency(scene: Scene, from: StatementLoc, to: StatementLoc): string[] | null {
    if (scene instanceof AssemblyScene) {
      return null;
    }
    return resolvePartDependency(scene, from, to);
  }

  /**
   * Tangent-mate pick resolution: the exposure find-or-create data plus the
   * picked face/edge's canonical contact classification (seed + G1 chain +
   * bounds). Allowed over assembly scenes — a tangent pick names geometry,
   * not authoring-frame coordinates.
   */
  resolveContactPick(scene: Scene, ref: PickRef): ContactPickResolution {
    return resolveContactPick(scene, ref);
  }

  /**
   * The part a mate dialog's face/edge pick belongs to, and whether a
   * `connector()` statement can be written into it — a part of the project
   * takes one in its own body, a package's or a generated part takes one the
   * assembly declares (`connector(definition, 'name', …)`). An engine that
   * answers this also knows `.implicit()` and that declared form.
   */
  resolveMatePick(scene: Scene, ref: PickRef): MatePickResolution {
    return resolveMatePick(scene, ref);
  }

  /**
   * The connectors a mate dialog made that the scene's mates read, where
   * their statements stand. Empty for a scene that is not an assembly.
   */
  implicitMateConnectors(scene: Scene): ImplicitMateConnector[] {
    return scene instanceof AssemblyScene ? implicitMateConnectors(scene) : [];
  }

  /** 2D branch: synthesize a sketch-body statement for picked sketch edges. */
  synthesizeSketchApplyFeature(
    scene: Scene,
    refs: SketchPickRef[],
    feature: SketchApplyFeatureKind,
    value?: number | string,
    options: SketchSynthesizeOptions = {},
  ): ApplyFeatureSynthesis {
    return synthesizeSketchApplyFeature(scene, refs, feature, value, options);
  }

  /** Glyph outlines laid along a picked path geometry — the text dialogs' preview. */
  buildTextPathPreview(
    scene: Scene,
    request: TextPathPreviewRequest,
  ): { polylines: number[][] } | { reason: string } {
    return buildTextPathPreview(scene, request);
  }

  expandTangentChain(scene: Scene, ref: PickRef, before?: SelectionBoundary): ExpandTangentsResult {
    return withBoundary(scene, before, scoped => expandTangentChain(scoped, ref));
  }

  expandBucket(scene: Scene, ref: PickRef, before?: SelectionBoundary): ExpandBucketResult {
    return withBoundary(scene, before, scoped => expandBucket(scoped, ref));
  }

  /** Whether a picked edge is on a surface's open rim, and the rim loop when it is — the double-click on an edge. */
  expandLoop(scene: Scene, ref: PickRef, before?: SelectionBoundary): ExpandLoopResult {
    return withBoundary(scene, before, scoped => expandLoop(scoped, ref));
  }

  listSelectionGroups(scene: Scene, ref: PickRef, before?: SelectionBoundary): SelectionGroupsResult {
    return withBoundary(scene, before, scoped => listSelectionGroups(scoped, ref));
  }

  resolveFeatureSources(scene: Scene, boundary: SelectionBoundary): FeatureSourcesResult {
    return resolveFeatureSources(scene, boundary);
  }

  /**
   * Mesh the geometry an open feature dialog would produce ("ghost"). Reads
   * the scene, writes nothing to it: the shapes are built from the named
   * profile alone and freed before returning.
   */
  buildFeatureGhost(scene: Scene, request: FeatureGhostRequest): FeatureGhostResult {
    return buildFeatureGhost(scene, request, this.meshQuality);
  }

  /**
   * The region picker's faces: every closed region of a profile, keyed and
   * meshed, with the dialog's current picks marked. Read-only over the scene
   * like the feature ghost; nothing is registered or cached.
   */
  buildSketchRegions(scene: Scene, request: SketchRegionsRequest): SketchRegionsResult {
    return buildSketchRegions(scene, request, this.meshQuality);
  }

  /**
   * The sketcher's constrained Offset plan: the picked edges offset by OCCT
   * (Intersection join), each result edge described as the primitive the
   * tool writes and mapped to its source, plus the meshed wires for the
   * dialog's ghost. Read-only over the scene like the feature ghost.
   */
  planSketchOffset(scene: Scene, request: SketchOffsetPlanRequest): SketchOffsetPlanResult {
    return planSketchOffset(scene, request, this.meshQuality);
  }

  /** Resolve a 2D statement's target arguments onto the active sketch's edges. */
  resolveSketchStatementTargets(
    scene: Scene,
    descriptors: SketchTargetDescriptor[],
  ): { ok: true; shapeIds: string[] } | { ok: false; reason: string } {
    return resolveSketchStatementTargets(scene, descriptors);
  }

  hitTest(
    scene: Scene,
    shapeId: string,
    rayOrigin: [number, number, number],
    rayDir: [number, number, number],
    edgeThreshold: number,
  ): HitTestResult {
    for (const obj of scene.getAllSceneObjects()) {
      for (const shape of obj.getAddedShapes()) {
        if (shape.id === shapeId) {
          const hit = OccHitTest.hitTest(shape.getShape(), rayOrigin, rayDir, edgeThreshold);
          const bodyKind = operandKindOf(shape);
          return hit && bodyKind ? { ...hit, bodyKind } : hit;
        }
      }
    }
    return null;
  }

  /**
   * The natural size of each listed shape the scene holds: the area of a
   * solid, a surface or a face, the length of a curve. A cheap fixed-order
   * integration, enough to tell shapes apart in a list; the exact values a
   * user reads come from {@link getShapeProperties}. Ids the scene does not
   * hold are left out.
   */
  getShapeSizes(scene: Scene, shapeIds: readonly string[]): Record<string, { area?: number; length?: number }> {
    const wanted = new Set(shapeIds);
    const sizes: Record<string, { area?: number; length?: number }> = {};
    for (const obj of scene.getAllSceneObjects()) {
      for (const shape of obj.getAddedShapes()) {
        if (!wanted.has(shape.id) || sizes[shape.id]) {
          continue;
        }
        if (shape.isBody() || shape.isFace()) {
          sizes[shape.id] = { area: ShapeMeasure.size(shape) };
        } else if (shape.isEdge() || shape.isWire()) {
          sizes[shape.id] = { length: ShapeMeasure.size(shape) };
        }
      }
    }
    return sizes;
  }
}

/**
 * Run a selection query against the scene, truncated to the boundary when one
 * is given (edit-mode source re-picking). A boundary that no longer matches
 * the scene refuses — never a silent fall back to the full scene, which would
 * verify selectors against a world the edited statement can't see.
 */
function withBoundary<T>(
  scene: Scene,
  before: SelectionBoundary | undefined,
  run: (scene: SelectionScene) => T,
): T | BoundaryFailure {
  if (!before) {
    return run(scene);
  }
  const scoped = resolveScopedScene(scene, before);
  if (scoped.ok === false) {
    return scoped;
  }
  return run(scoped.scene);
}

/**
 * One flat pattern export: which sheet metal part (`part`: the folded
 * solid's id, or its part's name; may be left out when the scene has one),
 * the face of it that lies on the bench (`fixed`: picked on the folded
 * part, or named as a flat pattern answered it; left out, the first wall's
 * default), whether a plain slab — a flat plate no sheet metal tool built —
 * counts as one (`slabs`), and `baseName`, what the file is named after
 * (the model's file name).
 */
export type FlatPatternExportRequest = FlatExportOptions & { part?: string; fixed?: FlatFaceRequest; slabs?: boolean; baseName: string };

/** A flat pattern export written, or refused with why (a 400 for a request the scene cannot answer, a 422 for a part that cannot be unfolded). */
export type FlatPatternExportOutcome =
  | (ExportResult & { ok: true; part: string })
  | { ok: false; status: 400 | 422; reason: string; parts?: string[] };

/**
 * One run of an output (`SceneManager.runOutput`): the format to write,
 * the arguments and options as the request sent them (parsed JSON), the
 * data it hands an output that takes input (`input`), the name the files
 * are named after (the model's file name), and the unit their numbers are
 * in (the scene's when left out).
 */
export type OutputRunRequest = OutputRequest & { unit?: LengthUnit };

/**
 * An output written — its files, what to tell the user about them, and the
 * facts that go back beside them (`info`: the part a flat pattern unfolded)
 * — or refused with why: a 400 for a request that does not read, a 422 for
 * one the scene cannot satisfy, with `details` to send beside the message.
 */
export type OutputRunOutcome =
  | { ok: true; files: OutputFile[]; warnings: string[]; info: Record<string, unknown> }
  | { ok: false; status: 400 | 422; reason: string; details?: Record<string, unknown> };

/** A feature that holds a face or an edge in one of its buckets (see SceneManager.getShapeOwners). */
export type ShapeOwner = { id: string; type: string; uniqueType: string; name: string };

function findShapeById(scene: Scene, shapeId: string) {
  for (const obj of scene.getAllSceneObjects()) {
    for (const shape of obj.getAddedShapes()) {
      if (shape.id === shapeId) {
        return shape;
      }
    }
  }
  return null;
}

let currentManager: SceneManager | null = null;

/**
 * `init({ mesh })` → quality. `quality` picks a preset; an explicit
 * `lineDeflection` (in document units — the project unit at init) or
 * `angularDeflection` pins that value and marks the result `custom`. A pinned
 * linear deflection is stored in mm with floor = ceiling so it resolves to
 * the same physical density in every document.
 */
export function resolveMeshQuality(options: FluidCADOptions | undefined, projectUnit: LengthUnit): MeshQuality {
  const mesh = options?.mesh;
  const base = mesh?.quality ? MESH_PRESETS[mesh.quality] : DEFAULT_MESH_QUALITY;
  if (!base) {
    throw new Error(`init(): unknown mesh quality '${String(mesh?.quality)}'. Use one of: draft, standard, fine.`);
  }
  if (mesh?.lineDeflection === undefined && mesh?.angularDeflection === undefined) {
    return base;
  }
  const quality: MeshQuality = { ...base, preset: 'custom' };
  if (mesh.lineDeflection !== undefined) {
    const linDeflMm = mesh.lineDeflection * MM_PER_UNIT[projectUnit];
    quality.relative = 0;
    quality.minMm = linDeflMm;
    quality.maxMm = linDeflMm;
  }
  if (mesh.angularDeflection !== undefined) {
    quality.angularRad = mesh.angularDeflection;
  }
  return quality;
}

export function createManager(rootPath: string, options?: FluidCADOptions) {
  info(`Creating SceneManager with root path: ${rootPath}`);
  const projectUnit = resolveProjectUnit(rootPath, options);
  currentManager = new SceneManager(rootPath, resolveMeshQuality(options, projectUnit), projectUnit);
  return currentManager;
}

export function getCurrentScene() {
  return currentManager?.currentScene;
}

export function getCurrentFile(): string {
  return currentManager?.currentFile || '';
}

export function setCurrentFile(filePath: string) {
  if (currentManager) {
    currentManager.setCurrentFile(filePath);
  }
}

export function getSceneManager() {
  return currentManager;
}
