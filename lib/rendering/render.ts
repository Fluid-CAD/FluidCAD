import { RenderedShape, Scene, SceneObjectMesh, SceneObjectRender } from "./scene.js";
import { MeshBuilder } from "./mesh-builder.js";
import { SceneObject, type BuildSceneObjectContext } from "../common/scene-object.js";
import { callSiteKey } from "../common/call-site.js";
import { BodyLineage } from "./lineage.js";
import { DefaultNames } from "./default-names.js";
import { Shape } from "../common/shape.js";
import { PlaneObjectBase } from "../features/plane-renderable-base.js";
import { AxisObjectBase } from "../features/axis-renderable-base.js";
import { Sketch } from "../features/2d/sketch.js";
import { GeometrySceneObject } from "../features/2d/geometry.js";
import { Exposed } from "../features/exposed.js";
import { SelectSceneObject } from "../features/select.js";
import { Part } from "../features/part.js";
import { scaleForeignPart } from "../features/part-scale.js";
import { GeneratedTemplateCache } from "./generated-template-cache.js";
import { GeneratedBuildReports } from "./generated-build-report.js";
import { MeshPieces, type ShapeMeshPieces } from "./mesh-pieces.js";
import { MeshKeys } from "./mesh-keys.js";
import { attachSketchSnapVertices } from "./sketch-snap.js";
import { attachConnectorHosts } from "./connector-host.js";
import { ShapeOps } from "../oc/shape-ops.js";
import { Mesh, bboxDiagonal, bucketDiagonal, meshSizeBucket, resolveMeshConfig } from "../oc/mesh.js";
import type { MeshQuality, MeshSettings } from "../oc/mesh.js";
import { Profiler } from "../common/profiler.js";
import { describeError } from "../common/describe-error.js";
import { BuildScope } from "../common/build-scope.js";
import { KernelTraps } from "../oc/kernel-traps.js";
import { BuildError } from "../common/build-error.js";
import { withUnit } from "../units/registry.js";
import type { LengthUnit } from "../units/units.js";
import { debug } from "../common/log.js";
import { topologyFaceVertices, topologyVertices } from "../selection/vertex-pick.js";
import type { Solid } from "../common/solid.js";
import { SheetMetalRules } from "../features/sheet-metal/rules.js";
import { SheetModel } from "../features/sheet-metal/sheet-model.js";

type RenderEmit = {
  sceneShapes: RenderedShape[];
  /** Shapes a display-only consumer hid in this world — see `SceneObjectRender.hiddenShapes`. */

  hiddenShapes?: RenderedShape[];
  visible: boolean;
  hasError: boolean;
  errorMessage?: string;
  buildDurationMs?: number;
  profiler?: Profiler;
  scope?: Set<SceneObject>;
};

/** One object's drawn shapes for the payload, plus the hidden ones it would draw when shown again. */
type PreparedShapes = {
  renderedSceneShapes: RenderedShape[];
  hiddenShapes?: RenderedShape[];
  ownShapeCount: number;
  prepError?: string;
};

// 0-based execution index per object for call sites that ran more than once
// in this render (a user loop/helper). Objects from single-execution call
// sites are absent — their payload sourceLocation stays untouched. Derived
// from scene order alone; nothing is stamped back onto the objects.
function computeCallSiteOccurrences(sceneObjects: SceneObject[]): Map<SceneObject, number> {
  const counts = new Map<string, number>();
  for (const obj of sceneObjects) {
    const key = callSiteKey(obj);
    if (key) {
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }

  const seen = new Map<string, number>();
  const occurrences = new Map<SceneObject, number>();
  for (const obj of sceneObjects) {
    const key = callSiteKey(obj);
    if (!key) {
      continue;
    }
    const index = seen.get(key) ?? 0;
    seen.set(key, index + 1);
    if ((counts.get(key) ?? 0) > 1) {
      occurrences.set(obj, index);
    }
  }
  return occurrences;
}

/**
 * The parts in this render whose definition unit differs from the unit they
 * are consumed in, keyed by the scene index of their LAST member — where the
 * renderer rescales them. Members are found by enclosing part, not by
 * position.
 */
function collectForeignParts(
  scene: Scene,
  sceneObjects: SceneObject[],
): Map<number, { part: Part; members: SceneObject[] }[]> {
  const lastIndex = new Map<Part, number>();
  const members = new Map<Part, SceneObject[]>();
  for (let i = 0; i < sceneObjects.length; i++) {
    const part = scene.findEnclosingPart(sceneObjects[i]);
    if (!part || !part.isForeignUnit()) {
      continue;
    }
    lastIndex.set(part, i);
    let list = members.get(part);
    if (!list) {
      list = [];
      members.set(part, list);
    }
    list.push(sceneObjects[i]);
  }

  const byIndex = new Map<number, { part: Part; members: SceneObject[] }[]>();
  for (const [part, index] of lastIndex) {
    let due = byIndex.get(index);
    if (!due) {
      due = [];
      byIndex.set(index, due);
    }
    due.push({ part, members: members.get(part)! });
  }
  return byIndex;
}

export class SceneRenderer {
  private readonly meshQuality: MeshQuality;
  private readonly meshBuilder: MeshBuilder;
  /** Recomputed at the top of every render pass — see computeCallSiteOccurrences. */
  private occurrenceIndexes: Map<SceneObject, number> = new Map();
  /** One walk per render pass, once every object has built — see BodyLineage. */
  private lineageKeys: Map<Shape, string> = new Map();
  /** The scene being rendered when it states sheet metal rules, else null: see `sheetMetalOf`. */
  private sheetScene: Scene | null = null;
  /** The `<DisplayType> <n>` label of every unnamed row, one pass per render — see DefaultNames. */
  private defaultLabels: Map<SceneObject, string> = new Map();

  constructor(settings: MeshSettings) {
    this.meshBuilder = new MeshBuilder(settings);
    this.meshQuality = this.meshBuilder.quality;
  }

  render(scene: Scene): Scene {
    scene.renderStarting();
    const sceneObjects = scene.getAllSceneObjects();
    console.log("============ Rendering ==============", sceneObjects.length);
    this.occurrenceIndexes = computeCallSiteOccurrences(sceneObjects);

    // Generated parts (generator templates, generated parts' variants) the
    // compare did not carry over but the template cache holds built take
    // their build from it — marked cached, so the loop below skips them.
    // Here and not when the module declared them: a scene dropped before it
    // renders must not have taken anything.
    GeneratedTemplateCache.shared.takeInto(scene);

    const skippedContainers = new Set<SceneObject>();
    // Members of a part a part rule refused (PartRules) after its body had
    // already run — read while the module was still evaluating. They never
    // build and show nothing; the part's own row carries the refusal.
    const withheld = new Set<SceneObject>();
    const buildDurations = new Map<SceneObject, number>();
    const profilers = new Map<SceneObject, Profiler>();
    const foreignParts = collectForeignParts(scene, sceneObjects);

    for (let i = 0; i < sceneObjects.length; i++) {
      const object = sceneObjects[i];
      // Skip descendants of cloned sketches — their edges are already
      // computed by the parent sketch's clone-mode build.
      const parent = object.getParent();
      if (parent && (withheld.has(parent) || (parent instanceof Part && parent.getRefusal() !== null))) {
        withheld.add(object);
      } else if (parent && skippedContainers.has(parent)) {
        skippedContainers.add(object);
      } else {
        debug("Rendering object:", object.getUniqueType());

        if (!scene.isCached(object)) {
          const result = this.buildObject(object, scene);
          buildDurations.set(object, result.totalMs);
          profilers.set(object, result.profiler);
          GeneratedBuildReports.recordMemberBuild(object, result.totalMs);
        }

        // After building, mark cloned sketches so their children are skipped —
        // the sketch's build() already populated them with transformed shapes.
        if (object instanceof Sketch && object.getCloneSource()) {
          skippedContainers.add(object);
        }
      }

      // A foreign-unit part is rescaled the moment its last member has
      // built: its members had to build in the definition unit, and the
      // first consumer outside the part (which comes later in scene order)
      // must read it in the scene's. Cached members already carry scaled
      // state from the previous render (the compares keep such parts
      // atomic, so it is all or nothing).
      const due = foreignParts.get(i);
      if (due) {
        for (const { part, members } of due) {
          if (part.getRefusal() !== null) {
            continue;
          }
          const built = members.filter(m => !scene.isCached(m));
          if (built.length > 0) {
            scaleForeignPart(part, built, scene);
          }
        }
      }
    }

    // One member list per part, shared by every object of that part — asking
    // the scene per object is a list copy per object.
    const cleanScopes = new Map<Part | null, SceneObject[]>();
    for (const object of sceneObjects) {
      if (skippedContainers.has(object) || withheld.has(object)) {
        continue;
      }
      const part = scene.findEnclosingPart(object);
      let scope = cleanScopes.get(part);
      if (!scope) {
        scope = scene.getPartScopedAllObjects(object);
        cleanScopes.set(part, scope);
      }
      object.clean(scope);
    }

    this.batchTriangulate(sceneObjects, new Set([...skippedContainers, ...withheld]));

    // The render scope: every object in the scene. Passing it makes the
    // shape collection honor render-only (soft) removals — an exposure's
    // published selection stays out of the picture — while feature reads,
    // which call getShapes() scope-less, keep seeing those shapes.
    const renderScope = new Set<SceneObject>(sceneObjects);
    this.lineageKeys = BodyLineage.keysFor(scene.getTimelineObjects(), this.occurrenceIndexes, renderScope);
    this.readSheetMetalIn(scene);
    this.defaultLabels = DefaultNames.labelsFor(scene.getTimelineObjects());

    const prepared = new Map<SceneObject, PreparedShapes>();
    for (const object of sceneObjects) {
      if (withheld.has(object)) {
        continue;
      }
      const profiler = profilers.get(object);
      const start = performance.now();
      prepared.set(object, this.prepareRenderedShapes(object, profiler, renderScope));
      const meshMs = performance.now() - start;
      const existing = buildDurations.get(object);
      if (existing !== undefined) {
        buildDurations.set(object, existing + meshMs);
      }
    }

    this.aggregateContainerDurations(sceneObjects, scene, buildDurations);

    // Built in build order, listed in timeline order — the rows hosts show
    // and count rollbacks in (Scene.getTimelineObjects).
    for (const object of scene.getTimelineObjects()) {
      this.emitRenderObject(
        object,
        scene,
        prepared.get(object) ?? { renderedSceneShapes: [], ownShapeCount: 0 },
        buildDurations.get(object),
        profilers.get(object),
        renderScope,
      );
    }

    attachSketchSnapVertices(scene);
    attachConnectorHosts(scene, renderScope);

    return scene;
  }

  /**
   * Re-emit the scene restricted to `scope` — the view-only rollback pass
   * (nothing rebuilds; consumed shapes whose consumer is out of scope
   * reappear via the membership rule in getOwnShapes). Without an explicit
   * scope the classic prefix `[0..rollbackIndex]` of the timeline rows is
   * used; callers that want a non-prefix view (part-scoped rollback) pass
   * their own set.
   */
  renderRollback(scene: Scene, rollbackIndex: number, scope?: Set<SceneObject>): Scene {
    console.log("============ Rollback Rendering ==============", rollbackIndex);

    this.occurrenceIndexes = computeCallSiteOccurrences(scene.getAllSceneObjects());
    const rows = scene.getTimelineObjects();
    if (!scope) {
      scope = new Set<SceneObject>(rows.slice(0, rollbackIndex + 1));
    }
    this.lineageKeys = BodyLineage.keysFor(rows, this.occurrenceIndexes, scope);
    this.readSheetMetalIn(scene);
    this.defaultLabels = DefaultNames.labelsFor(rows);

    scene.clearRenderedObjects();

    for (const obj of rows) {
      if (!scope.has(obj) || obj.isLazy()) {
        this.emitRendered(obj, scene, {
          sceneShapes: [],
          visible: false,
          hasError: false,
          scope,
        });
        continue;
      }

      const sceneShapes = obj.getOwnShapes({ excludeMeta: false, excludeGuide: false }, scope);
      const renderedSceneShapes = sceneShapes.map(s => this.toRenderedShape(s, obj, scope));
      const hiddenShapes = this.hiddenShapes(obj, sceneShapes)
        .map(s => this.toRenderedShape(s, obj, scope));

      // A rollback re-emits already-built objects rather than rebuilding them,
      // but an object that failed to build still carries its error — dropping
      // it here would report a clean scene for a broken feature that happens
      // to sit inside the rollback scope.
      const errorMessage = obj.getError();
      this.emitRendered(obj, scene, {
        sceneShapes: renderedSceneShapes,
        hiddenShapes: hiddenShapes.length > 0 ? hiddenShapes : undefined,
        visible: this.computeVisibility(obj, scene, sceneShapes.length, scope),
        hasError: !!errorMessage,
        errorMessage: errorMessage || undefined,
        scope,
      });
    }

    attachConnectorHosts(scene, scope);

    const result = scene.getRenderedObjects();
    console.table(result);

    return scene;
  }

  // Mesh every shape that still needs triangulation in one
  // BRepMesh_IncrementalMesh call per size bucket. OC's parallel mode then
  // balances faces across all shapes of a bucket at once instead of running
  // per-shape sequentially. The triangulation lives on each TFace, so the
  // per-shape extraction in prepareRenderedShapes finds it cached and
  // short-circuits its own ensureTriangulated call — which asks for the same
  // bucket-resolved deflection (resolveRenderMeshConfig), so the cache check
  // agrees.
  //
  // Buckets are keyed on the owning object's unit as well as its size: until
  // Phase 5 scales foreign parts, objects in one scene may run in different
  // units, and a deflection is only meaningful in the unit it was resolved in.
  private batchTriangulate(
    sceneObjects: SceneObject[],
    skippedContainers: Set<SceneObject>,
  ): void {
    const buckets = new Map<string, { unit: LengthUnit; bucket: number; targets: Set<Shape> }>();
    let total = 0;

    for (const object of sceneObjects) {
      if (skippedContainers.has(object) || object.isLazy()) {
        continue;
      }
      const unit = object.getUnit();
      const shapes = object.getOwnShapes({ excludeMeta: false, excludeGuide: false });
      for (const shape of shapes) {
        if (shape.getMeshPieces()) {
          continue;
        }
        const source = shape.getMeshSource();
        const target = source ? source.shape : shape;
        if (target.getMeshPieces()) {
          continue;
        }
        const bucket = meshSizeBucket(bboxDiagonal(target.getShape()));
        const key = `${unit}:${bucket}`;
        let entry = buckets.get(key);
        if (!entry) {
          entry = { unit, bucket, targets: new Set<Shape>() };
          buckets.set(key, entry);
        }
        if (!entry.targets.has(target)) {
          entry.targets.add(target);
          total++;
        }
      }
    }

    if (total <= 1) {
      return;
    }

    const t0 = performance.now();
    for (const { unit, bucket, targets } of buckets.values()) {
      const compound = ShapeOps.makeCompoundRaw([...targets].map(s => s.getShape()));
      try {
        Mesh.ensureTriangulated(compound, resolveMeshConfig(bucketDiagonal(bucket), this.meshQuality, unit));
      } finally {
        compound.delete();
      }
    }
    console.log(`Batched mesh: ${total} shapes in ${buckets.size} bucket(s) in ${(performance.now() - t0).toFixed(1)}ms`);
  }

  private prepareRenderedShapes(
    obj: SceneObject,
    profiler: Profiler | undefined,
    renderScope: Set<SceneObject>,
  ): PreparedShapes {
    const renderedSceneShapes: RenderedShape[] = [];
    if (obj.isLazy()) {
      return { renderedSceneShapes, ownShapeCount: 0 };
    }
    try {
      const sceneShapes = obj.getOwnShapes({ excludeMeta: false, excludeGuide: false }, renderScope);
      if (sceneShapes.length) {
        debug(` - Scene shapes: ${sceneShapes.length}`);
        for (const shape of sceneShapes) {
          renderedSceneShapes.push(this.toRenderedShape(shape, obj, renderScope, profiler));
        }
      }
      const hidden = this.hiddenShapes(obj, sceneShapes);
      const hiddenShapes = hidden.length > 0
        ? hidden.map(shape => this.toRenderedShape(shape, obj, renderScope, profiler))
        : undefined;
      return { renderedSceneShapes, hiddenShapes, ownShapeCount: sceneShapes.length };
    } catch (error) {
      const message = describeError(error);
      console.error(`Error rendering object ${obj.getUniqueType()}:`, message);
      return { renderedSceneShapes, ownShapeCount: renderedSceneShapes.length, prepError: message };
    }
  }

  private emitRenderObject(
    obj: SceneObject,
    scene: Scene,
    prepared: PreparedShapes,
    buildDurationMs: number | undefined,
    profiler: Profiler | undefined,
    renderScope: Set<SceneObject>,
  ): void {
    if (prepared.prepError) {
      this.emitRendered(obj, scene, {
        sceneShapes: prepared.renderedSceneShapes,
        visible: false,
        hasError: true,
        errorMessage: prepared.prepError,
        buildDurationMs,
        profiler,
      });
      return;
    }

    const errorMessage = obj.getError();
    this.emitRendered(obj, scene, {
      sceneShapes: prepared.renderedSceneShapes,
      hiddenShapes: prepared.hiddenShapes,
      // The same scope the shapes were collected through: a container whose
      // children were soft-consumed (a sketch after its extrude) rendered
      // nothing, and its row must say so.
      visible: this.computeVisibility(obj, scene, prepared.ownShapeCount, renderScope),
      hasError: !!errorMessage,
      errorMessage: errorMessage || undefined,
      buildDurationMs,
      profiler,
    });
  }

  private buildObject(object: SceneObject, scene: Scene): { totalMs: number; profiler: Profiler } {
    object.clearError();
    const start = performance.now();
    const profiler = new Profiler();

    try {
      // Ahead of validate(): an unresolved late selection would otherwise
      // surface as its symptom ("guide 1 (select) has no shapes").
      this.assertSelectionsPrecede(object, scene);
      // A statement its builder refused never builds — the refusal is its
      // build error (SceneObject.refuse).
      const refusal = object.getRefusal();
      if (refusal) {
        throw new BuildError(refusal);
      }
      object.validate();
      // A deferred build runs outside its statement's call stack: re-enter
      // the unit the statement was authored in (a foreign part's features).
      const context: BuildSceneObjectContext = {
        getSceneObjects: () => scene.getPartScopedObjectsUpTo(object),
        getActiveSceneObjects: () => scene.getPartScopedActiveObjectsUpTo(object),
        getSceneObjectsFromTo: (from: SceneObject, to: SceneObject) => scene.getSceneObjectsFromTo(from, to),
        getTransform: () => object.getTransform(),
        getLastObject: () => {
          const objects = scene.getSceneObjectsUpTo(object);
          for (let i = objects.length - 1; i >= 0; i--) {
            const obj = objects[i];
            if (!(obj instanceof PlaneObjectBase) && !(obj instanceof AxisObjectBase)) {
              return obj;
            }
          }
          return null;
        },
        getProfiler: () => profiler,
      };
      withUnit(object.getUnit(), () => BuildScope.run(object, context, () => object.build(context)));

      const appliedTransform = object.getAppliedTransform();
      if (appliedTransform && !object.isContainer()) {
        const shapes = object.getAddedShapes();
        for (let i = 0; i < shapes.length; i++) {
          shapes[i] = ShapeOps.transform(shapes[i], appliedTransform);
        }
      }
    } catch (error) {
      if (KernelTraps.isTrap(error)) {
        // The wasm module trapped mid-operation: the row fails, the rest of
        // the model still builds, and the host hears the heap may be corrupt.
        const name = object.hasCustomName() ? object.getName() : object.getDisplayType();
        KernelTraps.record(error, { type: object.getType(), name, during: 'build' });
        console.error(`The OpenCascade kernel trapped building ${object.getUniqueType()}:`, error);
        object.setError(KernelTraps.buildMessage(name, error), { kernelTrap: true });
      } else {
        const message = describeError(error);
        console.error(`Error building object ${object.getUniqueType()}:`, message);
        object.setError(message);
      }
    }

    const totalMs = performance.now() - start;
    return { totalMs, profiler };
  }

  /**
   * A `select()` registers in the scene where its call runs, and the scene
   * builds in that order. One written inside a chained call —
   * `loft(a, b).connect(select(…).end(), …)` — runs after `loft(…)`, so the
   * feature would build against a selection that has not resolved yet.
   * Reported as the misordering it is rather than as whatever the feature
   * trips over reading the empty selection. References reached through
   * objects outside the scene (lazy accessors, anchored vertices) count.
   */
  private assertSelectionsPrecede(object: SceneObject, scene: Scene): void {
    const position = scene.indexOf(object);
    if (position < 0 || object.isContainer()) {
      return;
    }
    const seen = new Set<SceneObject>();
    const pending = [...object.getDependencies()];
    while (pending.length > 0) {
      const dependency = pending.pop()!;
      if (seen.has(dependency)) {
        continue;
      }
      seen.add(dependency);
      const index = scene.indexOf(dependency);
      if (index < 0) {
        pending.push(...dependency.getDependencies());
        continue;
      }
      if (index > position && dependency instanceof SelectSceneObject) {
        throw new Error(
          `${object.getType()}() uses a select() that runs after it — a selection written inside a chained call `
          + `(.connect(select(…)), .guides(select(…))) is created after the feature. Declare it before the statement: const sel = select(…);`,
        );
      }
    }
  }

  /**
   * The wire meshes of `shape` for this pass: its cached pieces (built once
   * per wrapper, scope-free) grouped by the colours `holder` resolves for it
   * under `scope` — the records whose painter the pass shows. The same
   * wrapper thus draws unpainted in a rollback before its paint and in the
   * earlier colour between two paints, with no re-meshing. Answers the
   * pieces and the colour each face resolved to as well: what the shape's
   * mesh key names (`MeshKeys`).
   */
  private getOrBuildMeshes(
    shape: Shape,
    holder: SceneObject,
    scope: Set<SceneObject> | undefined,
    profiler?: Profiler,
  ): { meshes: SceneObjectMesh[]; pieces: ShapeMeshPieces; faceColors: (string | undefined)[] | null } | null {
    const pieces = this.getOrBuildPieces(shape, holder, profiler);
    if (!pieces) {
      return null;
    }
    if (pieces.faces.length === 0) {
      return { pieces, ...MeshPieces.groupResolved(pieces) };
    }
    const colors = holder.getFaceColors(shape, scope);
    try {
      return { pieces, ...MeshPieces.groupResolved(pieces, colors, shape) };
    } finally {
      colors.delete();
    }
  }

  // Meshing runs outside the object's build scope, so the owning object
  // travels explicitly: the deflection is resolved in its unit.
  private getOrBuildPieces(shape: Shape, holder: SceneObject, profiler?: Profiler): ShapeMeshPieces | null {
    const existing = shape.getMeshPieces();
    if (existing) {
      return existing;
    }

    const unit = holder.getUnit();
    profiler?.start("Triangulation");
    try {
      let pieces: ShapeMeshPieces | null;
      const meshSource = shape.getMeshSource();
      if (meshSource) {
        // The source is another object's solid (a moved body's original, a
        // copy's seed): its geometry is meshed once and moved — its colours
        // are no concern here, a copy's come from the copy's own holder.
        let sourcePieces = meshSource.shape.getMeshPieces();
        if (!sourcePieces) {
          sourcePieces = this.meshBuilder.buildPieces(meshSource.shape, unit);
          meshSource.shape.setMeshPieces(sourcePieces);
        }
        pieces = sourcePieces ? MeshPieces.transform(sourcePieces, meshSource.matrix) : this.meshBuilder.buildPieces(shape, unit);
      } else {
        pieces = this.meshBuilder.buildPieces(shape, unit);
      }

      shape.setMeshPieces(pieces);
      return pieces;
    } finally {
      profiler?.end("Triangulation");
    }
  }

  private toRenderedShape(
    shape: Shape,
    holder: SceneObject,
    scope: Set<SceneObject> | undefined,
    profiler?: Profiler,
  ): RenderedShape {
    // Meta shapes carry no topology vertices — except a lone vertex (a
    // circle's centre mark, a point entity's guide), which IS its position:
    // the vertex pick channel offers it as a sketch point.
    const vertices = shape.isMetaShape() && shape.getType() !== 'vertex' ? undefined : topologyVertices(shape);
    const faceVertices = shape.isMetaShape() || shape.isEdge() || shape.isWire() ? undefined : topologyFaceVertices(shape);
    const grouped = this.getOrBuildMeshes(shape, holder, scope, profiler);
    return {
      shapeId: shape.id,
      lineageKey: shape.isBody() && !shape.isMetaShape() && !shape.isGuideShape()
        ? this.lineageKeys.get(shape)
        : undefined,
      meshKey: grouped
        ? MeshKeys.of(grouped.pieces, { vertices, faceVertices, faceColors: grouped.faceColors })
        : undefined,
      vertices,
      faceVertices,
      // A shape the mesher could not mesh sends null meshes, as it always has.
      meshes: grouped ? grouped.meshes : null,
      shapeType: shape.getType(),
      isMetaShape: shape.isMetaShape() || undefined,
      isGuide: shape.isGuideShape() || undefined,
      metaType: shape.metaType || undefined,
      metaData: shape.metaData || undefined,
      role: shape.role,
      roleIndex: shape.roleIndex,
      provenance: shape.provenance,
      sheetMetal: this.sheetMetalOf(shape),
    };
  }

  /**
   * The sheet metal line of a solid: its thickness and how many walls and
   * bends it has, as the sheet model reads them. Undefined for a solid that
   * is no sheet metal part, and in a scene that states no rules at all.
   */
  private sheetMetalOf(shape: Shape): RenderedShape['sheetMetal'] {
    if (!this.sheetScene || !shape.isSolid() || shape.isMetaShape() || shape.isGuideShape()) {
      return undefined;
    }
    const model = SheetModel.of(shape as Solid, this.sheetScene);
    return SheetModel.isFailure(model)
      ? undefined
      : { thickness: model.thickness, walls: model.walls.length, bends: model.bends.length };
  }

  /** Keep `scene` as the one sheet models are read in, when any of its statements is a `sheetMetal()`. */
  private readSheetMetalIn(scene: Scene): void {
    this.sheetScene = scene.getAllSceneObjects().some(object => object instanceof SheetMetalRules) ? scene : null;
  }

  private computeVisibility(
    obj: SceneObject,
    scene: Scene,
    ownShapeCount: number,
    scope?: Set<SceneObject>,
  ): boolean {
    if (obj.isAlwaysVisible()) {
      return true;
    }
    if (obj.isContainer()) {
      // Guides count: they alone keep a sketch on screen (a layout of hole
      // centres), and a consumer hides them with the rest of the sketch.
      return scene.getChildren(obj).some(child => (!scope || scope.has(child))
        && child.getOwnShapes({ excludeMeta: true, excludeGuide: false }, scope).length > 0);
    }
    return ownShapeCount > 0;
  }

  private aggregateContainerDurations(
    sceneObjects: SceneObject[],
    scene: Scene,
    durations: Map<SceneObject, number>,
  ): void {
    for (let i = sceneObjects.length - 1; i >= 0; i--) {
      const object = sceneObjects[i];
      if (!object.isContainer()) {
        continue;
      }
      const own = durations.get(object);
      if (own === undefined) {
        continue;
      }
      let total = own;
      for (const child of scene.getChildren(object)) {
        const childDuration = durations.get(child);
        if (childDuration !== undefined) {
          total += childDuration;
        }
      }
      durations.set(object, total);
    }
  }

  /**
   * The shapes a display-only consumer hid in this world: what the scope-less
   * read (hard removals only) still serves beyond the scoped one the render
   * drew. Only the objects consumed for display carry these — a plane, an
   * axis, a sketch's entities (the sketch's removal lands on them) — since the
   * payload exists for the viewer to draw a consumed datum again on request;
   * an exposure's hidden selection already rides `referencedShapes`.
   */
  private hiddenShapes(obj: SceneObject, drawn: Shape[]): Shape[] {
    if (!SceneRenderer.drawsForDisplayConsumer(obj)) {
      return [];
    }
    const shown = new Set(drawn);
    return obj.getOwnShapes({ excludeMeta: false, excludeGuide: false }).filter(s => !shown.has(s));
  }

  /** Whether `obj` draws the shapes of an object consumed for display only: itself, or its sketch. */
  private static drawsForDisplayConsumer(obj: SceneObject): boolean {
    if (obj.consumedForDisplayOnly()) {
      return !obj.isContainer();
    }
    return obj instanceof GeometrySceneObject && obj.getParent() instanceof Sketch;
  }

  /**
   * The feature that hid an object consumed for display only in this world:
   * the remover of the first display-only removal the scope holds — on the
   * object itself (a plane, an axis) or on any of its children (a sketch).
   * Undefined for an object that still renders, or that a hard removal took.
   */
  private displayConsumer(obj: SceneObject, opts: RenderEmit): string | undefined {
    if (!obj.consumedForDisplayOnly() || opts.visible) {
      return undefined;
    }
    const owners = obj.isContainer() ? obj.getChildren() : [obj];
    for (const owner of owners) {
      for (const record of owner.getRemovedShapes()) {
        if (record.soft && (!opts.scope || opts.scope.has(record.removedBy))) {
          return record.removedBy.id;
        }
      }
    }
    return undefined;
  }


  /**
   * An exposure's published shapes (its source selection, hidden from the
   * display by the expose itself) — read scope-less, the way every consumer
   * of the exposure reads them. Only for rows the render actually reached:
   * a rolled-back or errored exposure has nothing to show.
   */
  private referencedShapes(obj: SceneObject, opts: RenderEmit): RenderedShape[] | undefined {
    if (!(obj instanceof Exposed) || opts.hasError || (opts.scope && !opts.scope.has(obj))) {
      return undefined;
    }
    try {
      return obj.source.getShapes().map(s => this.toRenderedShape(s, obj.source, opts.scope));
    } catch {
      return undefined;
    }
  }

  private emitRendered(obj: SceneObject, scene: Scene, opts: RenderEmit): void {
    const categories = opts.profiler?.getCategories();
    const profileCategories = categories && categories.length > 0 ? categories : undefined;

    const displayName = DefaultNames.labelFor(obj, this.defaultLabels);

    // Serialization can dereference state that a failed build never produced —
    // e.g. a sketch whose plane could not be built reads plane.localToWorld.
    // Contain that to this object (mark it errored) instead of letting one bad
    // object abort the whole scene render.
    let serialized: any;
    let hasError = opts.hasError;
    let errorMessage = opts.errorMessage;
    try {
      serialized = obj.serialize(opts.scope);
    } catch (error) {
      const message = describeError(error);
      obj.setError(message);
      hasError = true;
      errorMessage = errorMessage || message;
      serialized = {};
    }

    // The object's notices ride its row as `object.warnings`: the one place
    // a render's warnings are collected from, whatever kind of object.
    const warnings = obj.getWarnings();
    if (warnings.length > 0) {
      serialized = { ...serialized, warnings: [...warnings] };
    }

    // A copy, never a mutation of the stamped location — occurrence is a
    // render-derived index, not part of the object's identity.
    const location = obj.getSourceLocation();
    const occurrence = this.occurrenceIndexes.get(obj);
    const sourceLocation = location && occurrence !== undefined
      ? { ...location, occurrence }
      : location || undefined;

    const rendered: SceneObjectRender = {
      id: obj.id,
      name: displayName,
      hasCustomName: obj.hasCustomName() || undefined,
      parentId: obj.parentId,
      object: serialized,
      sceneShapes: opts.sceneShapes,
      referencedShapes: this.referencedShapes(obj, opts),
      hiddenShapes: opts.hiddenShapes,
      consumedBy: this.displayConsumer(obj, opts),
      type: obj.getType(),
      uniqueType: obj.getUniqueType(),
      interactivity: obj instanceof GeometrySceneObject && obj.getParent() instanceof Sketch
        ? obj.getSketchInteractivity()
        : undefined,
      unit: obj.getUnit(),
      fromCache: scene.isCached(obj),
      visible: opts.visible,
      closed: obj instanceof Sketch && obj.isClosed() ? true : undefined,
      internal: obj.isInternal() || undefined,
      isContainer: obj.isContainer(),
      hideChildren: obj.hidesChildren() || undefined,
      hasError,
      errorMessage,
      kernelTrap: hasError && obj.isKernelTrap() ? true : undefined,
      sourceLocation,
      buildDurationMs: opts.buildDurationMs,
      profileCategories,
    };

    scene.addRenderedObject(obj, rendered);
  }
}
