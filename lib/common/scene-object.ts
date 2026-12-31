import { Shape, ShapeFilter } from "./shape.js";
import { Face } from "./face.js";
import { Edge } from "./edge.js";
import { Matrix4 } from "../math/matrix4.js";
import type { Plane } from "../math/plane.js";
import { LazyMatrix } from "../math/lazy-matrix.js";
import { ISceneObject } from "../core/interfaces.js";
import { FusionScope, OperationMode } from "../features/extrude-options.js";
import { ShapeType } from "./shape-type.js";
import { Profiler } from "./profiler.js";
import { DEFAULT_LENGTH_UNIT } from "../units/units.js";
import type { LengthUnit } from "../units/units.js";
import { heldSolidsOf, liveSolidsIn, type HeldSolid } from "../helpers/live-solids.js";
import { BucketDefs, type BucketDef, type SubShapeKind } from "./bucket-defs.js";
import { FaceColorView } from "./face-color-view.js";
import type { CarriedColor } from "../oc/color-transfer.js";
import { CssColor } from "./css-color.js";
import { sameObjects } from "../helpers/same-list.js";

export type SourceLocation = {
  filePath: string;
  line: number;
  column: number;
};

export type AdditionRecord<T> = {
  shape: T;
  addedBy: SceneObject;
};

export type RemovalRecord<T> = {
  shape: T;
  removedBy: SceneObject;
};

/**
 * A shape taken off the object holding it. A soft removal only hides it from
 * the display. `successors`, when the remover knows them, are the shapes it
 * made of this one — the drilled solid a cut keeps, none for a solid cut
 * away entirely — so a reference to a solid can follow it through the
 * features after (see `liveSolidsOf`).
 */
export type ShapeRemovalRecord = {
  shape: Shape;
  removedBy: SceneObject;
  soft?: boolean;
  successors?: Shape[];
};

export type ModificationRecord<T> = {
  sources: T[];
  results: T[];
  modifiedBy: SceneObject;
};

/**
 * A colour painted on one face of a solid, kept by the object HOLDING the
 * solid and stamped with the statement that painted it — the same shape as
 * `{ shape, removedBy }`. A colour changes no geometry, so painting changes
 * nothing about what any object holds: whether the colour shows is decided
 * like whether a shape shows, by whether its author is in scope.
 */
export type FaceColorRecord = {
  /** The wrapper the holder holds — matched by identity, like `removedShapes`. */
  solid: Shape;
  /** The painted face — matched with `IsSame`, so any orientation of it resolves. */
  face: Face;
  /** Normalised lowercase `#rrggbb`. */
  color: string;
  setBy: SceneObject;
};

export interface Comparable<T> {
  compareTo(other: T): boolean;
}

export interface Serializable {
  serialize(scope?: Set<SceneObject>): any;
}

export type BuildSceneObjectContext = {
  getSceneObjects(): SceneObject[];
  getActiveSceneObjects(): SceneObject[];
  getSceneObjectsFromTo(obj: SceneObject, to: SceneObject, type?: string): SceneObject[];
  getTransform(): Matrix4 | null;
  getLastObject(): SceneObject | null;
  getProfiler(): Profiler;
}

/** State-map key of the post-rescale geometry unit — see SceneObject.getUnit(). */
const GEOMETRY_UNIT_KEY = 'geometry-unit';

export abstract class SceneObject implements Comparable<SceneObject>, Serializable, ISceneObject {

  private state: Map<string, any>;
  private children: SceneObject[] = [];

  private _id: string;
  private _order: number = 0;
  private _transform: LazyMatrix | null = null;
  private _appliedTransform: Matrix4 | null = null;
  private _cloneSource: SceneObject | null = null;
  private _parent: SceneObject | null = null;
  private _alwaysVisible: boolean = false;
  private _name: string | null = null;
  private _guide: boolean = false;
  private _internal: boolean = false;
  private _sourceLocation: SourceLocation | null = null;
  /** Null until registerBuilder stamps the creating statement's unit — like `_sourceLocation`. */
  private _unit: LengthUnit | null = null;
  private _error: string | null = null;
  private _kernelTrap = false;
  /** Why the statement refused its operands at parse time — see refuse(). */
  private _refusal: string | null = null;
  private _destroyed: boolean = false;
  protected _fusionScope?: FusionScope = 'all';
  protected _operationMode: OperationMode = 'add';
  protected _symmetric: boolean = false;

  constructor() {
    this.state = SceneObject.emptyState();
    this._id = globalThis.crypto.randomUUID().toString();
  }

  /** State key of {@link getWarnings}. */
  private static readonly WARNINGS_KEY = 'build-warnings';
  private static readonly NO_WARNINGS: readonly string[] = Object.freeze([]);

  /** The state an object starts with: every shape and record list, empty. */
  private static emptyState(): Map<string, any> {
    const state = new Map<string, any>();
    state.set('addedShapes', []);
    state.set('removedShapes', []);

    state.set('addedFaces', []);
    state.set('modifiedFaces', []);
    state.set('removedFaces', []);
    state.set('addedEdges', []);
    state.set('modifiedEdges', []);
    state.set('removedEdges', []);
    state.set('faceColors', []);
    state.set('finalShapes', []);
    return state;
  }

  get id(): string {
    return this._id;
  }

  get parentId(): string | null {
    return this._parent?.id || null;
  }

  /**
   * Bumped whenever any object's place in a scene's structure changes — its
   * parent or its id. A scene's structural index is valid for one epoch, so
   * nothing has to tell the scene about a change it could not see.
   */
  private static _structureEpoch = 0;

  static get structureEpoch(): number {
    return SceneObject._structureEpoch;
  }

  inheritIdentityFrom(other: SceneObject): void {
    this._id = other._id;
    SceneObject._structureEpoch++;
  }

  private setParent(parent: SceneObject) {
    this._parent = parent;
    SceneObject._structureEpoch++;
  }

  protected setAlwaysVisible() {
    this._alwaysVisible = true;
  }

  isAlwaysVisible(): boolean {
    return this._alwaysVisible;
  }

  /**
   * Mark an object a builder creates to serve ANOTHER statement's build —
   * `sketch('xy', …)` makes itself a plane, a mid plane makes its inline
   * inputs. It is stamped with the consuming call's source location, so it
   * has no statement of its own to name, edit or reference; the timeline
   * leaves such rows out rather than showing a feature the code never wrote.
   */
  markInternal(): void {
    this._internal = true;
  }

  isInternal(): boolean {
    return this._internal;
  }

  /**
   * Whether this object's call was written inline in the call stamped at
   * `consumer` — `hole(7, select(…).center())`, `fillet(2, select(…))` —
   * rather than as a statement of its own. JavaScript evaluates a call's
   * arguments before the call itself: a nested call runs during the
   * consuming statement and is stamped at or after its position, while a
   * statement of its own ran, and was stamped, before it.
   */
  isWrittenInline(consumer: SourceLocation): boolean {
    const own = this._sourceLocation;
    if (!own || own.filePath !== consumer.filePath) {
      return false;
    }
    return own.line > consumer.line || (own.line === consumer.line && own.column > consumer.column);
  }

  /**
   * Whether this object (or, for a container, any child) still owns shapes.
   * With a `scope`, removals by any remover in it count — soft ones too —
   * so a sketch consumed for display reads as shape-less from its consumer
   * on, exactly as the render sees it (see `getOwnShapes`).
   */
  hasShapes(scope?: Set<SceneObject>): boolean {
    if (this.isContainer()) {
      for (const child of this.children) {
        const ownShapes = child.getOwnShapes(undefined, scope);
        if (ownShapes.length > 0) {
          return true;
        }
      }
    }

    return this.getOwnShapes(undefined, scope).length > 0;
  }

  addChildObject(child: SceneObject) {
    this.children.push(child);
    child.setParent(this);
  }

  getChildren(): SceneObject[] {
    return this.children;
  }

  getParent(): SceneObject | null {
    return this._parent;
  }

  getPreviousSibling(obj: SceneObject): SceneObject | null {
    const children = this.getChildren() as SceneObject[];
    const index = children.indexOf(obj);
    if (index > 0) {
      return children[index - 1] as SceneObject;
    }
    return null;
  }

  getPreviousSiblings(obj: SceneObject): SceneObject[] {
    const children = this.getChildren() as SceneObject[];
    const index = children.indexOf(obj);
    if (index > 0) {
      return children.slice(0, index) as SceneObject[];
    }
    return [];
  }

  isContainer(): boolean {
    return false;
  }

  /**
   * Containers whose children are an implementation detail (e.g. the cloned
   * instances under a repeat) report true so the timeline shows them as a
   * single row instead of listing every generated child.
   */
  hidesChildren(): boolean {
    return false;
  }

  isLazy(): boolean {
    return false;
  }

  /**
   * Selection objects (select statements) hold references to other features'
   * shapes rather than owning geometry — enumeration sites skip them the same
   * way they skip lazy accessor objects.
   */
  isSelection(): boolean {
    return false;
  }

  // called by containers to save the shapes state up to this object
  saveShapesSnapshot(context: BuildSceneObjectContext) {
    const upToHere = context.getSceneObjects()

    const map: Map<SceneObject, Shape[]> = new Map();

    for (const obj of upToHere) {
      map.set(obj, obj.getShapes());
    }

    this.setState('snapshot', map)
  }

  getSnapshot(): Map<SceneObject, Shape[]> {
    return this.getState('snapshot') || [];
  }

  abstract serialize(scope?: Set<SceneObject>): any;
  abstract getType(): string;
  abstract build(context?: BuildSceneObjectContext): void;

  /**
   * What the object is, as plain data: its `type`, its `unit` (the one its
   * lengths are in), and the numbers, words
   * and flags its statement set and its build resolved — what its timeline
   * row carries (see {@link serialize}): a hole's size, fit, style, depth
   * and the dimensions it cut; a connector's name and frame; a custom
   * feature's typed-in values. A custom feature reads a reference's through
   * `propertiesOf()`, so one feature can follow another — a screw sized by
   * the hole it is picked at. Lengths are in the object's own unit
   * ({@link getUnit}). Only plain data survives: a shape, a function or any
   * other object is left out; a point or a vector becomes its array.
   * Override to publish a documented set in place of the row's.
   */
  describe(): Readonly<Record<string, unknown>> {
    return Object.freeze({ type: this.getType(), unit: this.getUnit(), ...SceneObject.plainData(this.serialize()) as Record<string, unknown> });
  }

  /**
   * Where the object stands, for a feature placed at it — one frame per
   * placement, origin on the surface, Z out of the material, where it
   * stands now (a repeat's copy moved): a hole's placements, a connector's
   * frame. Empty for an object nothing stands at. A custom feature reads
   * them through `framesOf()`, which also reads the single locations
   * (`frameOf()`).
   */
  locationFrames(): Plane[] {
    return [];
  }

  /** `value` reduced to plain data: scalars, null, arrays and plain objects of them; a point or vector as its array; anything else dropped. */
  private static plainData(value: unknown): unknown {
    if (value === null || typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean') {
      return value;
    }
    if (Array.isArray(value)) {
      return value.map(entry => SceneObject.plainData(entry)).filter(entry => entry !== undefined);
    }
    if (typeof value !== 'object' || value === undefined) {
      return undefined;
    }
    if (typeof (value as { toArray?: unknown }).toArray === 'function') {
      return SceneObject.plainData((value as { toArray(): unknown }).toArray());
    }
    if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) {
      return undefined;
    }
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      const plain = SceneObject.plainData(entry);
      if (plain !== undefined) {
        out[key] = plain;
      }
    }
    return out;
  }

  /**
   * Pre-build validation hook. The renderer calls this before `build()` so
   * features can fail fast with a clear diagnostic (typically a `BuildError`)
   * before any OC work runs. Default is a no-op; overrides should not mutate
   * state. Existing per-feature checks inside `build()` are intentionally not
   * removed — this hook is additive.
   */
  validate(): void {
    // Override in subclasses to add operand checks via `requireShapes` etc.
  }

  getAppliedTransform(): Matrix4 | null {
    return this._appliedTransform;
  }

  protected composeAppliedTransform(matrix: Matrix4): void {
    this._appliedTransform = this._appliedTransform
      ? matrix.multiply(this._appliedTransform)
      : matrix;
  }

  compareTo(other: SceneObject): boolean {
    const match = this._guide === other._guide;

    if (!match) {
      return false;
    }

    // A refused statement never stands in for one that builds, or the
    // reverse: most features compare only their own operands, and a cached
    // match would carry the refusal's error onto a statement that now builds.
    if (this._refusal !== other._refusal) {
      return false;
    }

    if (this._operationMode !== other._operationMode) {
      return false;
    }

    if (this._symmetric !== other._symmetric) {
      return false;
    }

    if (!this._appliedTransform !== !other._appliedTransform) {
      return false;
    }
    if (this._appliedTransform && other._appliedTransform
        && !this._appliedTransform.equals(other._appliedTransform)) {
      return false;
    }

    if (typeof(this._fusionScope) !== typeof(other._fusionScope)) {
      return false;
    }

    if (typeof (this._fusionScope) === 'string' && typeof (other._fusionScope) === 'string') {
      return this._fusionScope === other._fusionScope;
    }

    if (this._fusionScope instanceof SceneObject && other._fusionScope instanceof SceneObject) {
      return this._fusionScope.compareTo(other._fusionScope);
    }

    return sameObjects(this._fusionScope as SceneObject[], other._fusionScope as SceneObject[]);
  }

  getDependencies(): SceneObject[] {
    return [];
  }

  /**
   * Dependencies that are boundary references: selections the feature resolves
   * *against* (a cut's up-to-face target), as opposed to geometry it is built
   * *from*. Cloning copies these so consumed selection shapes re-resolve per
   * instance, but never walks their own dependencies — following them would
   * pull the referenced body's producer chain into the clone set and rebuild
   * the shared base once per instance.
   */
  getBoundaryDependencies(): SceneObject[] {
    return [];
  }

  /**
   * The dependencies a repeat copies along with this object, to rebuild them
   * moved per instance. A feature built FROM its inputs copies them all (the
   * default). One that reads its inputs where they stand and moves its own
   * result by the clone transform instead copies none of them — copying a
   * face it stands on would drag the body that face belongs to into every
   * instance.
   */
  getCloneDependencies(): SceneObject[] {
    return this.getDependencies();
  }

  createCopy(remap: Map<SceneObject, SceneObject>): SceneObject {
    throw new Error("createCopy() not implemented for " + this.getType());
  }

  clone(): SceneObject[] {
    const visited = new Set<SceneObject>();
    const ordered: SceneObject[] = [];

    const collect = (obj: SceneObject) => {
      if (visited.has(obj)) {
        return;
      }
      visited.add(obj);

      for (const dep of obj.getCloneDependencies()) {
        collect(dep);
      }

      ordered.push(obj);

      for (const child of obj.getChildren()) {
        collect(child);
      }
    };

    collect(this);

    const remap = new Map<SceneObject, SceneObject>();
    const result: SceneObject[] = [];

    for (const obj of ordered) {
      const copy = obj.createCopy(remap);
      if (obj._appliedTransform) {
        copy._appliedTransform = obj._appliedTransform;
      }
      copy._unit = obj._unit;
      remap.set(obj, copy);
      result.push(copy);

      const parent = obj.getParent();
      if (parent && remap.has(parent)) {
        remap.get(parent)!.addChildObject(copy);
      }
    }

    return result;
  }

  setTransform(matrix: Matrix4 | LazyMatrix): void {
    this._transform = matrix instanceof LazyMatrix ? matrix : LazyMatrix.of(matrix);
  }

  getTransform(): Matrix4 | null {
    return this._transform ? this._transform.resolve() : null;
  }

  /**
   * The raw clone-transform reference set by cloneWithTransform. All clones
   * belonging to one repeat/mirror instance share the same LazyMatrix, so
   * reference identity distinguishes instances of the same container.
   */
  getTransformRef(): LazyMatrix | null {
    return this._transform;
  }

  setCloneSource(source: SceneObject): void {
    this._cloneSource = source;
  }

  getCloneSource(): SceneObject | null {
    return this._cloneSource;
  }

  /**
   * The object whose buckets an accessor's index arguments count over when
   * its selection resolves on a moved copy: the copy's root original — the
   * feature a repeat or a mirror copied, which every copy rebuilds from,
   * moved once by its transform (see cloneWithTransform) — else this
   * object. An index names the root's member carried by the move; on a
   * mirrored copy, the member nearest the root member's mirror image
   * (`MirrorIndex`). So `e.sideFaces(2)` carried onto a copy and the copy's
   * own `sideFaces(2)` — what `r.instance(1).sideFaces(2)` forwards to —
   * name the same face.
   */
  bucketOrigin(): SceneObject {
    return this._cloneSource ?? this;
  }

  getTransformMatrix(): Matrix4 | null {
    return null;
  }

  isExtrudable(): boolean {
    return false;
  }

  init() {
  }

  private get addedShapes() {
    return this.state.get('addedShapes') as Shape[];
  }

  private set addedShapes(shapes: Shape[]) {
    this.state.set('addedShapes', shapes);
  }

  private get removedShapes() {
    return this.state.get('removedShapes') as ShapeRemovalRecord[];
  }

  private set removedShapes(shapes: ShapeRemovalRecord[]) {
    this.state.set('removedShapes', shapes);
  }

  private get addedFaces() {
    return this.state.get('addedFaces') as AdditionRecord<Face>[];
  }

  private set addedFaces(records: AdditionRecord<Face>[]) {
    this.state.set('addedFaces', records);
  }

  private get modifiedFaces() {
    return this.state.get('modifiedFaces') as ModificationRecord<Face>[];
  }

  private set modifiedFaces(records: ModificationRecord<Face>[]) {
    this.state.set('modifiedFaces', records);
  }

  private get removedFaces() {
    return this.state.get('removedFaces') as RemovalRecord<Face>[];
  }

  private set removedFaces(records: RemovalRecord<Face>[]) {
    this.state.set('removedFaces', records);
  }

  private get addedEdges() {
    return this.state.get('addedEdges') as AdditionRecord<Edge>[];
  }

  private set addedEdges(records: AdditionRecord<Edge>[]) {
    this.state.set('addedEdges', records);
  }

  private get modifiedEdges() {
    return this.state.get('modifiedEdges') as ModificationRecord<Edge>[];
  }

  private set modifiedEdges(records: ModificationRecord<Edge>[]) {
    this.state.set('modifiedEdges', records);
  }

  private get removedEdges() {
    return this.state.get('removedEdges') as RemovalRecord<Edge>[];
  }

  private set removedEdges(records: RemovalRecord<Edge>[]) {
    this.state.set('removedEdges', records);
  }

  private get faceColors() {
    return this.state.get('faceColors') as FaceColorRecord[];
  }

  private get finalShapes() {
    return this.state.get('finalShapes') as Shape[];
  }

  private set finalShapes(shapes: Shape[]) {
    this.state.set('finalShapes', shapes);
  }

  getUniqueType() {
    return this.getType() as string;
  }

  addShape(shape: Shape) {
    if (this._guide) {
      shape.markAsGuide();
    }

    this.addedShapes.push(shape);
  }

  addShapes(shapes: Shape[]) {
    for (const shape of shapes) {
      this.addShape(shape);
    }
  }

  /** `successors`: what `removedBy` made of the shape, when it knows — see ShapeRemovalRecord. */
  removeShape(shape: Shape, removedBy: SceneObject, successors?: Shape[]) {
    if (this.isContainer()) {
      for (const child of this.children) {
        // Meta/guide shapes must be findable too — the default getShapes()
        // filter hides them, which would make their removal a silent no-op.
        const childShapes = child.getShapes({ excludeMeta: false, excludeGuide: false });
        if (childShapes.some(s => s === shape)) {
          child.removeShape(shape, removedBy, successors);
        }
      }
      return;
    }

    this.removedShapes.push(successors ? { shape, removedBy, successors } : { shape, removedBy });
  }

  /**
   * Whether a feature's use of this object hides it from the display instead
   * of consuming it. Sketches, curves, planes and axes are construction
   * geometry other features are built against: `removeShapes` takes them
   * off the screen from the consumer on, but any later feature may take
   * them again (see `removeShapesFromDisplay`). A selection or a sketch
   * geometry a feature uses is consumed for good. `remove(obj)` forces the hard removal on
   * every object.
   */
  consumedForDisplayOnly(): boolean {
    return false;
  }

  /** `successors`: what `removedBy` made of each shape, when it knows — see ShapeRemovalRecord. */
  removeShapes(removedBy: SceneObject, force?: boolean, successors?: (shape: Shape) => Shape[] | undefined) {
    if (this.consumedForDisplayOnly() && !force) {
      this.removeShapesFromDisplay(removedBy);
      return;
    }

    if (this.isContainer()) {

      for (const child of this.children) {
        child.removeShapes(removedBy, force, successors);
      }
      return;
    }

    for (const shape of this.addedShapes) {
      this.removeShape(shape, removedBy, successors?.(shape));
    }
  }

  /**
   * Render-only consumption: hide this object's shapes from the rendered
   * scene from `removedBy`'s timeline position on, WITHOUT consuming them
   * for feature reads — scope-less `getShapes()` keeps serving them.
   *
   * For references that PUBLISH geometry rather than transform it
   * (`expose('name', select(...))`): the selection highlight disappears
   * from the final scene exactly like a consumed selection (and reappears
   * when the timeline is scrubbed before the publication), while contact
   * classification, pick matching (`sourceServes`) and cross-part
   * consumers — which all read the source without a scope — keep working.
   *
   * Construction geometry (sketches, curves, planes, axes — see
   * `consumedForDisplayOnly`) routes every plain `removeShapes` here, so a
   * feature's use of one never takes it away from later features.
   */
  removeShapesFromDisplay(removedBy: SceneObject) {
    if (this.isContainer()) {
      for (const child of this.children) {
        child.removeShapesFromDisplay(removedBy);
      }
      return;
    }

    for (const shape of this.addedShapes) {
      this.removedShapes.push({ shape, removedBy, soft: true });
    }
  }

  recordAddedFace(face: Face, addedBy: SceneObject) {
    this.addedFaces.push({ shape: face, addedBy });
  }

  recordAddedEdge(edge: Edge, addedBy: SceneObject) {
    this.addedEdges.push({ shape: edge, addedBy });
  }

  recordModifiedFaces(sources: Face[], results: Face[], modifiedBy: SceneObject) {
    this.modifiedFaces.push({ sources, results, modifiedBy });
  }

  recordModifiedEdges(sources: Edge[], results: Edge[], modifiedBy: SceneObject) {
    this.modifiedEdges.push({ sources, results, modifiedBy });
  }

  recordRemovedFace(face: Face, removedBy: SceneObject) {
    if (this.isContainer()) {
      for (const child of this.children) {
        if (child.ownsFace(face)) {
          child.recordRemovedFace(face, removedBy);
        }
      }
      return;
    }

    this.removedFaces.push({ shape: face, removedBy });
  }

  recordRemovedEdge(edge: Edge, removedBy: SceneObject) {
    if (this.isContainer()) {
      for (const child of this.children) {
        if (child.ownsEdge(edge)) {
          child.recordRemovedEdge(edge, removedBy);
        }
      }
      return;
    }

    this.removedEdges.push({ shape: edge, removedBy });
  }

  private ownsFace(face: Face): boolean {
    return this.addedFaces.some(r => r.shape === face);
  }

  private ownsEdge(edge: Edge): boolean {
    return this.addedEdges.some(r => r.shape === edge);
  }

  getAddedFaces(scope?: Set<SceneObject>): Face[] {
    return this.addedFaces
      .filter(r => !scope || scope.has(r.addedBy))
      .map(r => r.shape);
  }

  getModifiedFaces(scope?: Set<SceneObject>): ModificationRecord<Face>[] {
    return this.modifiedFaces.filter(r => !scope || scope.has(r.modifiedBy));
  }

  getRemovedFaces(scope?: Set<SceneObject>): Face[] {
    return this.removedFaces
      .filter(r => !scope || scope.has(r.removedBy))
      .map(r => r.shape);
  }

  getAddedEdges(scope?: Set<SceneObject>): Edge[] {
    return this.addedEdges
      .filter(r => !scope || scope.has(r.addedBy))
      .map(r => r.shape);
  }

  getModifiedEdges(scope?: Set<SceneObject>): ModificationRecord<Edge>[] {
    return this.modifiedEdges.filter(r => !scope || scope.has(r.modifiedBy));
  }

  getRemovedEdges(scope?: Set<SceneObject>): Edge[] {
    return this.removedEdges
      .filter(r => !scope || scope.has(r.removedBy))
      .map(r => r.shape);
  }

  /**
   * Paint `face` of `solid` — a solid this object holds — on behalf of
   * `setBy`. Containers route to the child holding the solid, like
   * `removeShape`; a leaf appends. Nothing is replaced at write time: which
   * record shows is resolved at read time (`getFaceColors`), so rolling the
   * scene back between two paints shows the earlier one.
   */
  recordFaceColor(solid: Shape, face: Face, color: string, setBy: SceneObject): void {
    if (this.isContainer()) {
      for (const child of this.children) {
        if (child.holdsSolid(solid)) {
          child.recordFaceColor(solid, face, color, setBy);
        }
      }
      return;
    }

    this.faceColors.push({ solid, face, color: CssColor.toHex(color), setBy });
  }

  /**
   * The resolved colour per face of `solid` under `scope` — the records
   * whose author is in scope (all of them scope-less), latest author
   * winning per face. The view owns native memory: `delete()` it when done.
   */
  getFaceColors(solid: Shape, scope?: Set<SceneObject>): FaceColorView {
    if (this.isContainer()) {
      for (const child of this.children) {
        if (child.holdsSolid(solid)) {
          return child.getFaceColors(solid, scope);
        }
      }
    }

    return new FaceColorView(this.faceColors.filter(r =>
      r.solid === solid && (!scope || scope.has(r.setBy))
    ));
  }

  /**
   * Record the colours an operation carried onto results this object holds
   * (`ColorTransfer`'s output): each keeps the statement that painted the
   * source face as its author, so the colour follows that statement's
   * scope, edits and removal on every downstream body.
   */
  recordCarriedColors(colors: ReadonlyArray<CarriedColor>): void {
    for (const carried of colors) {
      this.recordFaceColor(carried.shape, carried.face, carried.color, carried.setBy);
    }
  }

  /**
   * Carry the colours `from` resolves for `solid` onto this object's records
   * for `onto` — the same wrapper when this object takes the solid over as it
   * is, or a `Solid.copy()` of it, whose faces are the same handles. Authors
   * are kept.
   */
  carryFaceColors(from: SceneObject, solid: Shape, onto: Shape = solid): void {
    const view = from.getFaceColors(solid);
    try {
      for (const entry of view.entries()) {
        this.recordFaceColor(onto, entry.face, entry.color, entry.setBy);
      }
    } finally {
      view.delete();
    }
  }

  /** The colour `getFaceColors(solid, scope)` resolves for one face, or undefined. */
  faceColorOf(solid: Shape, face: Face, scope?: Set<SceneObject>): string | undefined {
    const view = this.getFaceColors(solid, scope);
    try {
      return view.get(face.getShape());
    } finally {
      view.delete();
    }
  }

  /**
   * Whether this object (through its children, for a container) was given
   * `solid` — ever, not only while it still shows: a holder keeps answering
   * for a solid a later feature consumed, since a scoped read before that
   * feature sees the solid again.
   */
  private holdsSolid(solid: Shape): boolean {
    if (this.isContainer()) {
      return this.children.some(child => child.holdsSolid(solid));
    }
    return this.addedShapes.includes(solid);
  }

  setFinalShapes(shapes: Shape[]) {
    this.finalShapes = shapes;
  }

  getFinalShapes(): Shape[] {
    return this.finalShapes;
  }

  getOwnShapes(filter?: ShapeFilter, scope?: Set<SceneObject>): Shape[] {
    filter = {
      ...filter,
      excludeMeta: filter?.excludeMeta ?? true,
      excludeGuide: filter?.excludeGuide ?? true,
    }

    // Removal semantics by read kind: scoped reads (the render passes —
    // full render and rollback both pass their scope) honor every removal
    // whose remover is in scope — hard and soft alike. Scope-less reads
    // (feature builds, pick matching, exposure classification) honor only
    // HARD removals: a soft (render-only) removal hides the shape from the
    // screen, never from readers. `includeDisplayHidden` reads a scope the
    // same way: its hard removals only.
    const keepSoft = filter.includeDisplayHidden === true;
    const shapes = this.addedShapes.filter(s =>
      !this.removedShapes.find(r =>
        r.shape === s && (scope ? scope.has(r.removedBy) && !(keepSoft && r.soft) : !r.soft)
      )
    );

    let filteredShapes = shapes;

    if (filter?.excludeMeta) {
      filteredShapes = filteredShapes.filter(s => !s.isMetaShape());
    }

    if (filter?.excludeGuide) {
      filteredShapes = filteredShapes.filter(s => !s.isGuideShape());
    }

    return filteredShapes;
  }

  getChildShapes(filter?: ShapeFilter, type?: ShapeType, scope?: Set<SceneObject>): Shape[] {
    let shapes: Shape[] = [];

    filter = {
      ...filter,
      excludeMeta: filter?.excludeMeta ?? true,
      excludeGuide: filter?.excludeGuide ?? true,
    }

    for (const child of this.children) {
      shapes = shapes.concat(child.getShapes(filter, type, scope));
    }

    return shapes;
  }

  getShapes(filter?: ShapeFilter, type?: ShapeType, scope?: Set<SceneObject>): Shape[] {
    filter = {
      ...filter,
      excludeMeta: filter?.excludeMeta ?? true,
      excludeGuide: filter?.excludeGuide ?? true,
    }

    if (this.isContainer()) {
      return this.getChildShapes(filter, type, scope);
    }

    const ownShapes = this.getOwnShapes(filter, scope);

    if (type) {
      return ownShapes.filter(s => s.getType() === type);
    }

    return ownShapes;
  }

  getAddedShapes(): Shape[] {
    return this.addedShapes;
  }

  getRemovedShapes() {
    return this.removedShapes;
  }

  getFullState() {
    return this.state;
  }

  restoreState(state: Map<string, any>) {
    this.state = state;
  }

  /**
   * Hand this object's built state — its shapes and records — to a new
   * owner and keep none of it: the object is left as it was before it
   * built. For an object that left its scene whose build lives on
   * elsewhere (a generated part's template going to the template cache):
   * once detached, nothing that walks this object — a disposal pass over
   * its old scene, a read — reaches the shapes it handed over.
   */
  detachState(): Map<string, any> {
    const state = this.state;
    this.state = SceneObject.emptyState();
    return state;
  }

  setState(key: string, value: any) {
    this.state.set(key, value);
  }

  getState(key: string): any {
    return this.state.get(key);
  }

  /**
   * The object's non-fatal notices from its last build: it built, and
   * something about the result is worth telling — a fit that is poor, an
   * option that had no effect, a value that was overridden. The render
   * carries them on the object's row as `object.warnings`, where the
   * timeline marks the row; a preview answers its own beside the ghost.
   * They are kept with the build's state, so a row served from the build
   * cache still carries them.
   */
  getWarnings(): readonly string[] {
    return this.getState(SceneObject.WARNINGS_KEY) ?? SceneObject.NO_WARNINGS;
  }

  /** Sets what {@link getWarnings} answers; a build that has none sets none. */
  protected setWarnings(warnings: readonly string[]): void {
    this.setState(SceneObject.WARNINGS_KEY, Object.freeze([...warnings]));
  }

  setOrder(order: number) {
    this._order = order;
  }

  getOrder(): number {
    return this._order;
  }

  getName(): string {
    return this._name ?? this.getType();
  }

  /**
   * Human-facing label used when the object has no custom name. Defaults to
   * the capitalized type; features whose type encodes a variant (e.g.
   * "repeat-linear") override this to show the plain feature name.
   */
  getDisplayType(): string {
    const type = this.getType();
    return type.charAt(0).toUpperCase() + type.slice(1);
  }

  /**
   * Whether the number in the object's default label is its place among
   * every row of its display type, the named ones counted too: the second
   * sheet of a drawing is "Sheet 2" whatever the first is called. False by
   * default: a row is numbered among the unnamed rows of its type
   * (`DefaultNames`).
   */
  numbersByPosition(): boolean {
    return false;
  }

  /**
   * The buckets of `kind` the object can be addressed through, in the
   * editor's preference order — the one question the selection index asks
   * of a feature. By default, the standard buckets whose accessor the
   * object has: one that records a cut's buckets with no accessor for them
   * (a removing mirror) must not have its picks written as calls it cannot
   * answer. A hole answers its `faces()`, a custom feature its declared
   * buckets first.
   */
  bucketDefs(kind: SubShapeKind): BucketDef[] {
    return BucketDefs.standardFor(this, kind);
  }

  hasCustomName(): boolean {
    return this._name !== null;
  }

  name(): string;
  name(value: string): this;
  name(value?: string): string | this {
    if (value === undefined) {
      return this._name ?? this.getType();
    }
    this._name = value;
    return this;
  }

  guide() {
    this._guide = true;
    return this;
  }

  isGuide(): boolean {
    return this._guide;
  }

  setSourceLocation(loc: SourceLocation) {
    this._sourceLocation = loc;
  }

  getSourceLocation(): SourceLocation | null {
    return this._sourceLocation;
  }

  /** The unit the creating statement's numbers are in — stamped once, at statement time. */
  setUnit(unit: LengthUnit) {
    this._unit = unit;
  }

  hasUnit(): boolean {
    return this._unit !== null;
  }

  /**
   * The unit this object's GEOMETRY is in right now. Equal to the authored
   * unit until a foreign-part pass rescales the built state into the
   * consuming scene's unit (part-scale.ts) — from then on the marker in the
   * state map wins, and it travels with the state through the compare
   * caches, so a cached object keeps meshing and tolerancing in the unit
   * its shapes are actually in. A rebuilt object starts from fresh state
   * and so builds in its authored unit again.
   */
  getUnit(): LengthUnit {
    const scaled = this.state.get(GEOMETRY_UNIT_KEY) as LengthUnit | undefined;
    return scaled ?? this.getAuthoredUnit();
  }

  /** The unit the creating statement's numbers are in, ignoring any rescale. */
  getAuthoredUnit(): LengthUnit {
    return this._unit ?? DEFAULT_LENGTH_UNIT;
  }

  /** Record that the built state now holds geometry in `unit` — see getUnit(). */
  setGeometryUnit(unit: LengthUnit) {
    this.state.set(GEOMETRY_UNIT_KEY, unit);
  }

  /**
   * The statement's build error. `kernelTrap`: the OpenCascade kernel itself
   * trapped (a wasm `RuntimeError`) — not an error the feature raised — so
   * the engine's memory may be damaged (see `KernelTraps`).
   */
  setError(message: string, opts: { kernelTrap?: boolean } = {}) {
    this._error = message;
    this._kernelTrap = opts.kernelTrap === true;
  }

  clearError() {
    this._error = null;
    this._kernelTrap = false;
  }

  getError(): string | null {
    return this._error;
  }

  /** Whether the build error is a trap of the OpenCascade kernel (see setError). */
  isKernelTrap(): boolean {
    return this._error !== null && this._kernelTrap;
  }

  /**
   * Refuse this statement at parse time: its builder was handed operands it
   * cannot take (a repeat of a connector, a second copy of one). The object
   * stays in the scene with whatever it already set up, but it never builds —
   * the renderer reports `message` as its build error instead, so the reason
   * shows on the statement's own row and the rest of the file still renders.
   */
  refuse(message: string): void {
    this._refusal = message;
  }

  /** Why the statement was refused at parse time, or null — see refuse(). */
  getRefusal(): string | null {
    return this._refusal;
  }

  getFusionScope(): FusionScope | undefined {
    return this._fusionScope || 'all';
  }

  /** The objects `.scope(…)` names, in the order written: none for the default scope or a `.new()`. */
  scopeObjects(): SceneObject[] {
    const scope = this.getFusionScope();
    if (scope instanceof SceneObject) {
      return [scope];
    }
    return Array.isArray(scope) ? scope : [];
  }

  getOperationMode(): OperationMode {
    return this._operationMode;
  }

  isSymmetric(): boolean {
    return this._symmetric;
  }

  resolveFusionScope(sceneObjects: SceneObject[]): SceneObject[] {
    return this.getFusionScope() === 'all' ? sceneObjects : this.scopeObjects();
  }

  /**
   * The solids this feature's boolean runs against, each with the object
   * holding it now. An explicit `.scope()` names the features that built
   * them, and a solid moves on to whichever feature changes it next — a cut
   * keeps the solid it cut — so the scope follows its solids there (see
   * `liveSolidsOf`): a repeat's copies, and any later statement naming the
   * same solid, find it where the features before them left it. The default
   * scope takes every solid the scene's objects hold.
   */
  resolveFusionStock(sceneObjects: SceneObject[]): HeldSolid[] {
    const scope = this.getFusionScope();
    if (scope === 'none') {
      return [];
    } else if (scope instanceof SceneObject) {
      return liveSolidsIn([scope]);
    } else if (Array.isArray(scope)) {
      return liveSolidsIn(scope);
    }
    return heldSolidsOf(sceneObjects);
  }

  add(): this {
    this._operationMode = 'add';
    this._fusionScope = 'all';
    return this;
  }

  new(): this {
    this._operationMode = 'new';
    this._fusionScope = 'none';
    return this;
  }

  remove(): this {
    this._operationMode = 'remove';
    this._fusionScope = 'all';
    return this;
  }

  scope(...objects: ISceneObject[]): this {
    if (objects.length === 1) {
      this._fusionScope = objects[0] as SceneObject;
    } else if (objects.length > 1) {
      this._fusionScope = objects as SceneObject[];
    }
    return this;
  }

  symmetric(): this {
    this._symmetric = true;
    return this;
  }
  /**
   * Called after all objects have been built. Override to perform
   * cleanup that depends on knowing the final scene state.
   */
  clean(allObjects: SceneObject[]): void {}

  /**
   * Called by the rendering pipeline when this object is discarded — its
   * cache entry was invalidated and a rebuilt instance replaced it, or the
   * whole scene was torn down. Fires once. Shape memory is reclaimed by the
   * scene-disposal pass; override `onDestroy` for feature-specific cleanup
   * (native resources held outside Shape wrappers, watchers, caches).
   */
  destroy(): void {
    if (this._destroyed) {
      return;
    }
    this._destroyed = true;
    try {
      this.onDestroy();
    } catch (error) {
      console.error(`onDestroy failed for ${this.getUniqueType()}:`, error);
    }
  }

  isDestroyed(): boolean {
    return this._destroyed;
  }

  /** Feature-specific cleanup hook; the base implementation is a no-op. */
  protected onDestroy(): void {}

  protected generateUniqueName(suffix: string) {
    return `${this.getOrder()}-${this.getUniqueType()}-${suffix}`;
  }
}
