import { Sketch } from "../features/2d/sketch.js";
import { SelectSceneObject } from "../features/select.js";
import { SceneObject } from "../common/scene-object.js";
import type { SourceLocation } from "../common/scene-object.js";
import { Extrudable } from "../helpers/types.js";
import { Part } from "../features/part.js";
import { getUnitRegistry } from "../units/registry.js";
import { EntryFile } from "./entry-file.js";
import type { LengthUnit } from "../units/units.js";

export type SceneObjectMesh = {
  /**
   * `solid-faces` and `solid-edges` mark the faces and edges of any body, a
   * surface's as well as a solid's. The names are the wire format the UI
   * splits a body on and mesh keys digest, so they stay as they are.
   */
  label?: string;
  vertices: number[];
  normals: number[];
  indices: number[];
  color?: string;
  faceMapping?: number[];  // faceMapping[triangleIdx] = OCC face index (solid-faces meshes only)
  edgeIndex?: number;      // solid-edges meshes and a wire's edge meshes — the edge's explorer index in its shape
  smooth?: boolean;        // solid-edges meshes only — a tangent (G1) junction between two faces (dimmed when dimTangentEdges is on)
  boundary?: boolean;      // solid-edges meshes only — the edge bounds one face: the open rim of a surface
  faceSides?: number[];    // solid-edges meshes only — per segment, the vectors into the face triangles either side (see oc/edge-face-sides.ts)
}

export type RenderedShape = {
  shapeId: string;
  /**
   * A body's identity across renders, a solid's or a surface's — the
   * feature that created it, its ordinal there and the branches since (see
   * BodyLineage) — where `shapeId` is minted afresh whenever the holder
   * rebuilds. Bodies only.
   */
  lineageKey?: string;
  /**
   * Names this shape's mesh payload — `meshes`, `vertices`, `faceVertices`
   * — by content: the same key is always the same payload, and a change to
   * any of it (geometry, triangulation, face colours, which topology arrays
   * ride along) is another key. Stable across renders while the payload is
   * (a compare's cached object, a generated template taken from the cache,
   * a shape rebuilt into the same mesh), and shared by shapes with equal
   * payloads. A host that already holds a key's payload need not be sent it
   * again (see `MeshKeys`). Absent when the shape has no meshes.
   */
  meshKey?: string;
  /** Packed world xyz per topological vertex, in Explorer order. */
  vertices?: number[];
  /** Vertex indices belonging to each face, in the viewport's topology order. */
  faceVertices?: number[][];
  meshes: SceneObjectMesh[];
  shapeType: string;
  isMetaShape?: boolean;
  isGuide?: boolean;
  metaType?: string;
  metaData?: Record<string, any>;
  role?: string;
  roleIndex?: number;
  provenance?: string;
  /**
   * On a solid the sheet metal tools built, in a part that states rules: the
   * sheet thickness (the rules') and how many walls and bends the tools
   * recorded on it. Absent on every other shape.
   */
  sheetMetal?: { thickness: number; walls: number; bends: number };
}

export type SketchInteractivity = 'draggable' | 'selectable' | 'construction';

export type SceneObjectRender = {
  id: string;
  name: string;
  /** True when `name` comes from a user's `.name('…')` chain, not the type. */
  hasCustomName?: boolean;
  parentId: string | null;
  isContainer: boolean;
  hideChildren?: boolean;
  object: any;
  sceneShapes: RenderedShape[];
  /**
   * Shapes the object publishes but never puts on screen — an `expose(…)`
   * row's source selection, which the exposure hides from the rendered scene.
   * The UI shows them on demand (a timeline-row click) as a highlight.
   */
  referencedShapes?: RenderedShape[];
  /**
   * The shapes a consumer hid (display-only consumption) — a plane's quad, an
   * axis's line, a sketch entity's wires, a curve's edges: off the screen in
   * this world, still readable by later features. The viewer draws them when the object is
   * shown again (the timeline eye, a dialog revealing its pick). Absent when
   * nothing is hidden.
   */
  hiddenShapes?: RenderedShape[];
  /**
   * On the row of a sketch, curve, plane or axis its consumer hid: the id of
   * the feature that took it first in this world. Absent while it still renders.
   */
  consumedBy?: string;

  visible: boolean;
  /**
   * A sketch carrying a `.close()` chain: finished, so a scope ending in it
   * does not enter sketch mode. Only ever set on sketch rows.
   */
  closed?: boolean;
  /**
   * The object serves another statement's build (a sketch's own plane) rather
   * than being a feature the code wrote — the timeline leaves it out.
   */
  internal?: boolean;
  type: string;
  uniqueType: string;
  /** Viewport classification for sketch geometry children (server-driven). */
  interactivity?: SketchInteractivity;
  /** The unit the object's numbers are in (its creating statement's file). */
  unit?: LengthUnit;
  fromCache: boolean;
  hasError: boolean;
  errorMessage?: string;
  /**
   * The build error is a trap of the OpenCascade kernel (a wasm
   * `RuntimeError`), not an error the feature raised: the engine's memory
   * may be damaged from here on (see `KernelTraps`).
   */
  kernelTrap?: boolean;
  /**
   * `occurrence` is render-derived, never stamped: the 0-based execution
   * index of this object's call site, present only when a loop/helper ran
   * the statement more than once in this render.
   */
  sourceLocation?: { filePath: string; line: number; column: number; occurrence?: number };
  /**
   * The installed package whose file made the object, stamped by the
   * engine server (never by the kernel): installed packages are read-only,
   * so the timeline offers no edit on such a row.
   */
  package?: { name: string; version: string };
  buildDurationMs?: number;
  profileCategories?: { category: string; durationMs: number }[];
  /**
   * Sketches only, tip sketch only: invisible plane-local 2D snap targets
   * for the interactive sketcher — where the sketch plane slices the scene's
   * bodies (the vertices an intersect() would produce) plus every prior
   * shape's topological vertices projected onto the plane.
   */
  snapVertices?: [number, number][];
}

/**
 * Structural view of a `PartDefinition` — kept structural so scene.ts never
 * imports the definition class (which imports scene-manager, which imports
 * this file).
 */
export type TrackedPartDefinition = {
  hasVariantIn(scene: Scene): boolean;
  materializeInto(scene: Scene): unknown;
  /** The variants built into `scene`, in build order. */
  builtVariantsIn(scene: Scene): readonly SceneObject[];
  /** Where the `part()` call ran, when a script frame named it. */
  getSourceLocation(): SourceLocation | null;
  /** Refuse the definition under the export rule (`PartRules`), its variants in `scene` included. */
  refuseUnexported(scene: Scene): void;
};

/**
 * A tracked definition and where its `part()` call ran: the number of objects
 * the scene held at the call, or null for a definition created inside another
 * container, which has no place of its own in the file's statement sequence.
 */
type TrackedPartCall = { definition: TrackedPartDefinition; callSite: number | null };

/**
 * Parent / part lookups over the flat object list, derived in one pass. Valid
 * for one (list version, structure epoch) pair — see Scene.structure.
 */
type SceneStructure = {
  version: number;
  epoch: number;
  enclosingPart: Map<SceneObject, Part | null>;
  /** Each part's members — itself and everything nested in it — in scene order. */
  partMembers: Map<Part, SceneObject[]>;
  /** Objects by their parent's id, in scene order. */
  children: Map<string, SceneObject[]>;
};

const NO_OBJECTS: SceneObject[] = [];

/**
 * How much a render asks generators to make: `'full'`, every detail, or
 * `'preview'`, what is quick to make while the user is still changing a
 * value (no drilling, no small hardware). A generator reads it as
 * `ctx.detail`; each tier builds and caches its parts apart.
 */
export type RenderDetail = 'preview' | 'full';

/** What a scene is started with (`SceneManager.startScene` / `startAssemblyScene`). */
export type SceneOptions = {
  /** The detail its generated parts are built at (see {@link RenderDetail}); `'full'` when left out. */
  detail?: RenderDetail;
};

export class Scene {

  /** The tiers {@link RenderDetail} names. */
  static readonly DETAILS: readonly RenderDetail[] = ['preview', 'full'];

  /** The detail this scene's generated parts are built at — fixed when it starts. */
  readonly detail: RenderDetail;

  private sceneObjects: SceneObject[] = [];
  /** Each object's position in `sceneObjects` — kept in step with every add and replace. */
  private order: Map<SceneObject, number> = new Map();
  /** Bumped by every change to `sceneObjects`. */
  private version = 0;
  private structureIndex: SceneStructure | null = null;
  private renderedObjects: Map<SceneObject, SceneObjectRender> = new Map();
  private cached: Set<SceneObject> = new Set();

  private progressiveContainers: SceneObject[] = [];

  private idMap: Map<string, SceneObject> = new Map();

  /** Every part definition created while this scene was current — see materializeLeftoverDefinitions. */
  private partDefinitions: TrackedPartCall[] = [];
  /** The `part()` call that first took each (file, name) while this scene was current — see claimPartName. */
  private partNames: Map<string, SourceLocation> = new Map();
  /** The timeline order, for one (list version, structure epoch) pair — see getTimelineObjects. */
  private timelineIndex: { version: number; epoch: number; objects: SceneObject[] } | null = null;
  /** Where a breakpoint() stopped this build — see markBreakpoint. */
  private breakpointStop: { part: Part | null; last: SceneObject | null } | null = null;

  /**
   * `options.detail` is the tier the scene's generated parts are built at
   * (see {@link RenderDetail}); anything but `'preview'` or `'full'` is
   * refused.
   */
  constructor(options: SceneOptions = {}) {
    const detail = options.detail ?? 'full';
    if (!Scene.DETAILS.includes(detail)) {
      throw new Error(`a scene's detail is ${Scene.DETAILS.map(d => `'${d}'`).join(' or ')}, got ${JSON.stringify(detail)}`);
    }
    this.detail = detail;
  }

  private _units: { unit: LengthUnit; declaredUnit: LengthUnit | null } | null = null;

  /**
   * The root document's unit and whether the document declared it itself,
   * frozen together on first read. Resolved by file, lazily: the root's
   * unit() runs during module evaluation, after startScene(), so nothing
   * reads this before the document has been evaluated. The first read
   * freezes it: a rolled-back previous scene is re-emitted after later
   * renders (possibly of another file) have replaced the registry, and it
   * must keep reporting its own unit.
   */
  private resolveUnits(): { unit: LengthUnit; declaredUnit: LengthUnit | null } {
    if (this._units === null) {
      const registry = getUnitRegistry();
      this._units = { unit: registry.rootUnit, declaredUnit: registry.declared(registry.rootFile) };
    }
    return this._units;
  }

  /**
   * The unit of this scene's root document: its own unit(), else the project
   * unit. An assembly scene always lands on the project unit — assembly
   * files can never declare one.
   */
  get unit(): LengthUnit {
    return this.resolveUnits().unit;
  }

  /**
   * The unit the root document declares with unit(), or null when it has no
   * statement and follows the project unit — the distinction the unit
   * chip's "Same as project" option is built on (`unit` alone can't tell an
   * explicit unit('mm') from an undeclared mm file).
   */
  get declaredUnit(): LengthUnit | null {
    return this.resolveUnits().declaredUnit;
  }

  /**
   * The name rule (`PartRules`): a part's name is unique within its file.
   * The first `part()` call of a (file, name) takes the name; the same call
   * site running again (a factory called twice) keeps it; another call site
   * of that file asking for it is refused — false. Each render evaluates
   * into a fresh scene, so the claims restart with it.
   */
  claimPartName(name: string, location: SourceLocation): boolean {
    const key = `${Scene.normalizeFile(location.filePath)}\u0000${name}`;
    const first = this.partNames.get(key);
    if (!first) {
      this.partNames.set(key, location);
      return true;
    }
    return first.line === location.line && first.column === location.column;
  }

  /**
   * The export rule (`PartRules`), once the entry module evaluated and its
   * exports resolved (factories called), before any export builds: every
   * tracked definition declared in `file` that `exports` does not hold is
   * refused. `exports` is the module's export names with their resolved
   * values — a part exported only as `default` is not exported, since no
   * assembly can import it by name. Definitions of other files (imported
   * modules) are left alone: whatever reaches them came through an import.
   */
  refuseUnexportedParts(exports: Iterable<readonly [string, unknown]>, file: string): void {
    const exported = new Set<unknown>();
    for (const [name, value] of exports) {
      if (name !== 'default') {
        exported.add(value);
      }
    }
    const entry = Scene.normalizeFile(file);
    for (const { definition } of this.partDefinitions) {
      const location = definition.getSourceLocation();
      if (!location || exported.has(definition) || Scene.normalizeFile(location.filePath) !== entry) {
        continue;
      }
      definition.refuseUnexported(this);
    }
  }

  /** A file path as source locations and hosts may spell it, compared: forward slashes, no live-buffer prefix, upper-case drive. */
  private static normalizeFile(file: string): string {
    const slashed = file.replace('virtual:live-render:', '').replace(/\\/g, '/');
    return /^[a-z]:/.test(slashed) ? slashed.charAt(0).toUpperCase() + slashed.slice(1) : slashed;
  }

  trackPartDefinition(definition: TrackedPartDefinition): void {
    const callSite = this.getActiveContainer() ? null : this.sceneObjects.length;
    this.partDefinitions.push({ definition, callSite });
  }

  /**
   * Build every tracked definition the entry file declares that has no
   * variant in this scene yet — the pass that keeps an open part file
   * WYSIWYG: `part()` is lazy, so a definition nothing built would
   * otherwise silently vanish from its own render. One a part rule refused
   * (an unexported part, a second name) builds as its empty error row.
   * A definition another file declares — an imported `.part.js`, every part
   * a package's index re-exports next to the feature the file imported — is
   * left unbuilt: a part file shows the parts it declares, and other files'
   * parts reach a scene through insert() in an assembly. Called after module
   * evaluation for part-kind entry scenes only; assembly scenes build
   * strictly via insert().
   */
  materializeLeftoverDefinitions(): void {
    // The entry document of this render: what the host passed to
    // setCurrentFile(), mirrored on the unit registry (scene.ts never
    // imports the scene manager).
    const rootFile = getUnitRegistry().rootFile;
    const entry = rootFile ? new EntryFile(rootFile) : null;
    for (const { definition } of this.partDefinitions) {
      if (!definition.hasVariantIn(this) && Scene.isDeclaredIn(definition, entry)) {
        definition.materializeInto(this);
      }
    }
  }

  /**
   * Whether `definition`'s `part()` call is written in the entry file. The
   * call site is the first script frame of the capture, so a `part()`
   * reached through a plain-module helper the entry file calls counts as
   * the entry's. A definition with no location (the capture found no script
   * frame — a bundled browser model, a test) and a scene with no entry file
   * (a bare scene nothing rendered from a file) keep the behaviour from
   * before the rule: the definition builds.
   */
  private static isDeclaredIn(definition: TrackedPartDefinition, entry: EntryFile | null): boolean {
    const location = definition.getSourceLocation();
    if (!location || !entry) {
      return true;
    }
    return entry.matches(location.filePath);
  }

  /**
   * The scene's objects in timeline order: the order the file's statements
   * ran. That is the build order except for parts — `part()` is lazy, so a
   * definition builds after the module ran (or when something first reads
   * it), while the timeline lists each definition's variants, members kept
   * together, where its `part()` call ran. A statement written after a part
   * lists after it even though it built first.
   *
   * The timeline is the view: what a render lists, and what a rollback, a
   * breakpoint's stop and a statement boundary count rows in. Building, the
   * compare's cached prefix and every "objects before this one" query keep
   * the build order of getAllSceneObjects() — a part body may read a
   * top-level sketch declared below it, which must build first.
   */
  getTimelineObjects(): SceneObject[] {
    const current = this.timelineIndex;
    if (current && current.version === this.version && current.epoch === SceneObject.structureEpoch) {
      return current.objects;
    }
    const objects = this.orderPartsAtCallSites();
    this.timelineIndex = { version: this.version, epoch: SceneObject.structureEpoch, objects };
    return objects;
  }

  /** The build order with each tracked definition's variants moved to its `part()` call. */
  private orderPartsAtCallSites(): SceneObject[] {
    const groups = new Map<number, SceneObject[]>();
    const moved = new Set<SceneObject>();
    for (const { definition, callSite } of this.partDefinitions) {
      if (callSite === null) {
        continue;
      }
      for (const variant of definition.builtVariantsIn(this)) {
        if (!(variant instanceof Part) || !this.order.has(variant) || moved.has(variant)) {
          continue;
        }
        const members = this.membersOf(variant);
        const group = groups.get(callSite);
        if (group) {
          group.push(...members);
        } else {
          groups.set(callSite, [...members]);
        }
        for (const member of members) {
          moved.add(member);
        }
      }
    }
    if (moved.size === 0) {
      return this.sceneObjects;
    }
    const timeline: SceneObject[] = [];
    for (let i = 0; i <= this.sceneObjects.length; i++) {
      const group = groups.get(i);
      if (group) {
        timeline.push(...group);
      }
      if (i < this.sceneObjects.length && !moved.has(this.sceneObjects[i])) {
        timeline.push(this.sceneObjects[i]);
      }
    }
    return timeline;
  }

  /**
   * The renderer is about to build this scene: its script has run, and from
   * here on its objects and records are what they will stay. A scene that
   * keeps something derived from them drops it here.
   */
  renderStarting(): void {}

  /**
   * A breakpoint() is about to stop this build: note the part it fires in
   * (null at the file's top level) and the last object built before it.
   */
  markBreakpoint(): void {
    this.breakpointStop = {
      part: this.getActivePart(),
      last: this.sceneObjects[this.sceneObjects.length - 1] ?? null,
    };
  }

  /**
   * The timeline row a render of this scene stops at, and the part that stop
   * is scoped to: the last row — or, when a breakpoint() stopped a part's
   * body, the last row that part built, scoped to it. The pause cut only that
   * body short; statements the file ran outside it stay built, and the
   * timeline lists the ones written after the part below the paused row.
   */
  renderStop(): { stop: number; part: Part | null } {
    const timeline = this.getTimelineObjects();
    const paused = this.breakpointStop;
    if (paused?.part && paused.last) {
      const stop = timeline.indexOf(paused.last);
      if (stop !== -1) {
        return { stop, part: paused.part };
      }
    }
    return { stop: timeline.length - 1, part: null };
  }

  /**
   * Run `fn` with the progressive-container stack suspended — part
   * definition variants always materialize as top-level templates, even
   * when their build is triggered mid-build of another container. Such a
   * template lands before the outermost container that triggered it (a
   * top-level sketch whose body projects `def.features.face`, a part body
   * reading another part): the container reads the template, so the
   * template must build first — a solved sketch registers its projections
   * before its solve, at its own build slot — and the container's run of
   * objects stays contiguous, which the compare's all-or-nothing sketch
   * cache relies on.
   */
  runTopLevel<T>(fn: () => T): T {
    const saved = this.progressiveContainers;
    const firstAdded = this.sceneObjects.length;
    this.progressiveContainers = [];
    try {
      return fn();
    } finally {
      this.progressiveContainers = saved;
      const anchor = this.topLevelAnchor(saved[0] ?? null);
      if (anchor) {
        this.moveAddedBefore(anchor, firstAdded);
      }
    }
  }

  /**
   * The object a template built by {@link runTopLevel} lands before:
   * `container`, the outermost container that was open when it was asked
   * for, or null when none was — the template then stays where it was added,
   * at the end. A scene whose own rows must all come after its templates
   * (a drawing's sheets and views) names another.
   */
  protected topLevelAnchor(container: SceneObject | null): SceneObject | null {
    return container;
  }

  /** Move the objects added from list index `from` on to just before `anchor`, in order. */
  private moveAddedBefore(anchor: SceneObject, from: number): void {
    const at = this.order.get(anchor);
    if (at === undefined || at >= from || from >= this.sceneObjects.length) {
      return;
    }
    const added = this.sceneObjects.splice(from);
    this.sceneObjects.splice(at, 0, ...added);
    for (let i = at; i < this.sceneObjects.length; i++) {
      this.order.set(this.sceneObjects[i], i);
    }
    this.version++;
  }

  addSceneObject(obj: SceneObject): void {
    if (this.order.has(obj)) {
      return;
    }

    obj.setOrder(this.sceneObjects.length);

    const activeObj = this.getActiveContainer();
    if (activeObj && !obj.getParent()) {
      activeObj.addChildObject(obj);
    }

    this.order.set(obj, this.sceneObjects.length);
    this.sceneObjects.push(obj);
    this.version++;
    this.idMap.set(obj.id, obj);
  }

  /**
   * The derived lookups, rebuilt in one pass when the list or any object's
   * parent / id changed since they were built. A render mutates neither, so
   * its per-object queries share one index instead of each filtering the
   * whole list — that filter, once per object, was quadratic in scene size.
   * Part membership is the parent chain, never an index range.
   */
  private structure(): SceneStructure {
    const current = this.structureIndex;
    if (current && current.version === this.version && current.epoch === SceneObject.structureEpoch) {
      return current;
    }
    const enclosingPart = new Map<SceneObject, Part | null>();
    const partMembers = new Map<Part, SceneObject[]>();
    const children = new Map<string, SceneObject[]>();
    for (const obj of this.sceneObjects) {
      const part = this.walkToEnclosingPart(obj);
      enclosingPart.set(obj, part);
      if (part) {
        const members = partMembers.get(part);
        if (members) {
          members.push(obj);
        } else {
          partMembers.set(part, [obj]);
        }
      }
      const parentId = obj.parentId;
      if (parentId) {
        const siblings = children.get(parentId);
        if (siblings) {
          siblings.push(obj);
        } else {
          children.set(parentId, [obj]);
        }
      }
    }
    this.structureIndex = { version: this.version, epoch: SceneObject.structureEpoch, enclosingPart, partMembers, children };
    return this.structureIndex;
  }

  /**
   * How many leading entries of `objects` (in scene order) sit before `obj`.
   * An object that is not in the scene sits at the last position — what
   * `slice(0, indexOf(obj))` answers for it.
   */
  private countBefore(objects: SceneObject[], obj: SceneObject): number {
    const limit = this.order.get(obj) ?? this.sceneObjects.length - 1;
    let low = 0;
    let high = objects.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (this.order.get(objects[mid])! < limit) {
        low = mid + 1;
      } else {
        high = mid;
      }
    }
    return low;
  }

  startProgressiveContainer(obj: SceneObject): void {
    this.addSceneObject(obj);
    this.progressiveContainers.push(obj);
  }

  getActiveContainer(): SceneObject | null {
    if (this.progressiveContainers.length > 0) {
      return this.progressiveContainers[this.progressiveContainers.length - 1];
    }
    return null;
  }

  endProgressiveContainer() {
    const obj = this.progressiveContainers.pop();
    if (!obj) {
      throw new Error('No progressive container to end.');
    }
    return obj;
  }

  getActiveSketch(): Sketch | null {
    const activeObject = this.getActiveContainer();
    if (activeObject && activeObject instanceof Sketch) {
      return activeObject;
    }
    return null;
  }

  getActivePart(): Part | null {
    for (let i = this.progressiveContainers.length - 1; i >= 0; i--) {
      if (this.progressiveContainers[i] instanceof Part) {
        return this.progressiveContainers[i] as Part;
      }
    }
    return null;
  }

  findEnclosingPart(obj: SceneObject): Part | null {
    // Answered from the index only while it is current: module evaluation
    // asks this between adds, and rebuilding the index per question there
    // would cost far more than the walk.
    const index = this.structureIndex;
    if (index && index.version === this.version && index.epoch === SceneObject.structureEpoch) {
      const known = index.enclosingPart.get(obj);
      if (known !== undefined) {
        return known;
      }
    }
    return this.walkToEnclosingPart(obj);
  }

  private walkToEnclosingPart(obj: SceneObject): Part | null {
    let current = obj.getParent();
    while (current) {
      if (current instanceof Part) {
        return current;
      }
      current = current.getParent();
    }
    // The object itself might be a Part
    if (obj instanceof Part) {
      return obj;
    }
    return null;
  }

  getPartScopedObjectsUpTo(obj: SceneObject): SceneObject[] {
    const part = this.findEnclosingPart(obj);
    if (!part) {
      return this.getSceneObjectsUpTo(obj);
    }
    const members = this.membersOf(part);
    return members.slice(0, this.countBefore(members, obj));
  }

  getPartScopedActiveObjectsUpTo(obj: SceneObject): SceneObject[] {
    const part = this.findEnclosingPart(obj);
    if (!part) {
      return this.getActiveSceneObjectsUpTo(obj);
    }
    return Scene.activeAmong(this.getPartScopedObjectsUpTo(obj));
  }

  /**
   * The objects of `prefix` still contributing shapes at its end: the prefix
   * itself is the removal scope, so a source consumed (hard or display-only)
   * by a statement inside it is inactive, and one consumed only by a later
   * statement is still active there.
   */
  private static activeAmong(prefix: SceneObject[]): SceneObject[] {
    const scope = new Set(prefix);
    return prefix.filter(f => f.hasShapes(scope));
  }

  /** The part and everything nested in it, in scene order. Callers get a copy. */
  private membersOf(part: Part): SceneObject[] {
    return this.structure().partMembers.get(part) ?? NO_OBJECTS;
  }

  getSceneObjects(): SceneObject[] {
    const object = this.sceneObjects
    return object;
  }

  getPartScopedSceneObjects(): SceneObject[] {
    const activePart = this.getActivePart();
    if (!activePart) {
      return this.sceneObjects;
    }
    return [...this.membersOf(activePart)];
  }

  getPartScopedAllObjects(obj: SceneObject): SceneObject[] {
    const part = this.findEnclosingPart(obj);
    if (!part) {
      return this.sceneObjects;
    }
    return [...this.membersOf(part)];
  }

  getActiveSceneObjectsUpTo(obj: SceneObject): SceneObject[] {
    return Scene.activeAmong(this.sceneObjects.slice(0, this.indexOf(obj)));
  }

  getSceneObjectsUpTo(obj: SceneObject): SceneObject[] {
    return this.sceneObjects.slice(0, this.indexOf(obj));
  }

  getSceneObjectsFromTo(obj: SceneObject, to:SceneObject): SceneObject[] {
    const fromIndex = this.indexOf(obj);
    const toIndex = this.indexOf(to);
    const objects = this.sceneObjects
      .slice(fromIndex, toIndex)

    return objects;
  }

  getAllSceneObjects(): SceneObject[] {
    return this.sceneObjects;
  }

  getLastExtrudable(): Extrudable | null {
    return this.getLastStatement(object => object.isExtrudable()) as Extrudable | null;
  }

  /**
   * The last statement of the scope being written that `test` accepts:
   * inside a part, among the part's direct children; outside every part,
   * among the top-level objects. Null when none does.
   */
  getLastStatement(test: (object: SceneObject) => boolean): SceneObject | null {
    const activePart = this.getActivePart();
    for (let i = this.sceneObjects.length - 1; i >= 0; i--) {
      const object = this.sceneObjects[i];
      const inScope = activePart ? object.getParent() === activePart : !object.parentId;
      if (inScope && test(object)) {
        return object;
      }
    }
    return null;
  }

  getLastSelections(): SelectSceneObject[] {
    let count = this.sceneObjects.length;
    const selections = [];

    while (count--) {
      const obj = this.sceneObjects[count];
      if (obj instanceof SelectSceneObject) {
        selections.push(obj);
      }
    }

    return selections;
  }

  /**
   * The implicit selection a bare `color()` / `fillet(2)` / `shell()` falls
   * back to: the most recent `select(...)` statement no other feature call has
   * already taken as an operand.
   */
  getLastSelection(): SelectSceneObject | null {
    let count = this.sceneObjects.length;

    while (count--) {
      const obj = this.sceneObjects[count];
      if (obj instanceof SelectSceneObject && !obj.isClaimed()) {
        return obj;
      }
    }

    return null;
  }

  replaceSceneObject(currentSceneObject: SceneObject, newSceneObject: SceneObject): void {
    const index = this.indexOf(currentSceneObject);
    if (index !== -1) {
      this.sceneObjects[index] = newSceneObject;
      this.order.delete(currentSceneObject);
      this.order.set(newSceneObject, index);
      this.version++;
    }
  }

  addRenderedObject(object: SceneObject, rendered: SceneObjectRender) {
    this.renderedObjects.set(object, rendered);
  }

  getRenderedObject(obj: SceneObject): SceneObjectRender | null {
    return this.renderedObjects.get(obj) || null;
  }

  getRenderedObjects() {
    return Array.from(this.renderedObjects.values());
  }

  clearRenderedObjects() {
    this.renderedObjects.clear();
  }

  removeRenderedObject(obj: SceneObject) {
    this.renderedObjects.delete(obj);
  }

  markCached(obj: SceneObject) {
    this.cached.add(obj);
  }

  /** Undo markCached — the compare decided the object must rebuild after all. */
  unmarkCached(obj: SceneObject) {
    this.cached.delete(obj);
  }

  isCached(obj: SceneObject) {
    return this.cached.has(obj);
  }

  indexOf(obj: SceneObject): number {
    return this.order.get(obj) ?? -1;
  }

  getSceneObjectAt(index: number): SceneObject {
    return this.sceneObjects[index];
  }

  getSceneObjectById(id: string): SceneObject | null {
    return this.idMap.get(id) || null;
  }

  reindexObject(obj: SceneObject, oldId: string): void {
    this.version++;
    this.idMap.delete(oldId);
    this.idMap.set(obj.id, obj);
  }

  getChildren(parent: SceneObject): SceneObject[] {
    return [...(this.structure().children.get(parent.id) ?? NO_OBJECTS)];
  }

}
