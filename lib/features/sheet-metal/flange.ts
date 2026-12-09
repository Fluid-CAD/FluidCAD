import { BuildError } from "../../common/build-error.js";
import type { Edge } from "../../common/edge.js";
import type { Face } from "../../common/face.js";
import { BuildSceneObjectContext, SceneObject } from "../../common/scene-object.js";
import type { Shape } from "../../common/shape.js";
import type { ShapeHistory } from "../../common/shape-history-tracker.js";
import type { Solid } from "../../common/solid.js";
import type { Vertex } from "../../common/vertex.js";
import type { IFlange } from "../../core/interfaces.js";
import { heldBodiesOf, type HeldSolid } from "../../helpers/live-solids.js";
import { cutWithSceneObjects } from "../../helpers/scene-helpers.js";
import { isPlaneLike, type Plane, type PlaneLike } from "../../math/plane.js";
import { normalizePlane } from "../../helpers/normalize.js";
import type { Point } from "../../math/point.js";
import type { Vector3d } from "../../math/vector3d.js";
import { EdgeQuery } from "../../oc/edge-query.js";
import { FaceOps } from "../../oc/face-ops.js";
import { ShapeInterference } from "../../oc/shape-interference.js";
import { EdgeSpan, EdgeWallOps, type BuiltEdgeWall, type EdgePlacement, type EdgeRange } from "../../oc/sheet-metal/edge-wall-ops.js";
import { ReliefOps, type BendReliefShape } from "../../oc/sheet-metal/relief-ops.js";
import { mmTol, mmTol3 } from "../../units/tolerance.js";
import { ClassifiedBucketRemapper, ClassifiedBuckets, type FusedEdgeBuckets } from "../classified-buckets.js";
import type { ClassifiedFaces } from "../extrude-base.js";
import { PlaneObjectBase } from "../plane-renderable-base.js";
import {
  FlangeGeometry, type FlangeLayout, type FlangeMeasure, type FlangeOptions, type FlangePosition, type FlangeSite,
} from "./flange-geometry.js";
import type { RulesLookup } from "./rules-lookup.js";
import { SheetMetalRules, type ReliefSize, type ResolvedRules } from "./rules.js";
import { SheetMetalFeature } from "./sheet-metal-feature.js";
import { SheetModel } from "./sheet-model.js";
import type { SheetRecord } from "./sheet-record.js";

/** What a flange found at its edge when it built, for the copies a repeat makes of it. */
type BuiltSite = { site: FlangeSite; range: EdgeRange; wallLength: number };

/** The edge a flange grows from, read from the model of the part it is on. */
type ResolvedEdge = { owner: HeldSolid; site: FlangeSite; range?: EdgeRange; wallLength?: number; wallFace?: Face };

/**
 * `flange(length, edge)`: a wall along a straight edge of a wall of a sheet
 * metal part, joined to it by a bend. The wall it grows from is trimmed
 * back so the bend fits where the flange's position puts it, and a flange
 * narrower than its edge gets a relief cut at each end of its bend that
 * stops inside the wall.
 *
 * What the edge belongs to is read from the part's sheet model — the wall
 * its tool recorded — and the thickness is the rules'. The flange records
 * its own bend and wall from the section it sweeps.
 */
export class Flange extends SheetMetalFeature implements IFlange {
  /** The statement's callee, which every refusal leads with. */
  static readonly TOOL = 'flange';

  /** State key of what the flange found at its edge. */
  private static readonly SITE_KEY = 'flange-site';
  /** State key of the face at the far end of the new wall, whose edges the next flange or a hem takes. */
  private static readonly TIP_KEY = 'flange-tip-faces';

  private _angle = 90;
  private _flip = false;
  private _position: FlangePosition = 'material-inside';
  private _measure: FlangeMeasure = 'outer';
  private _target: SceneObject | null = null;
  /** A target given as a plane's name or value rather than as an object of the scene. */
  private _targetPlane: PlaneLike | null = null;
  private _radius?: number;
  private _kFactor?: number;
  private _width?: number;
  private _offset?: number;
  private _offsetFrom?: 'start' | 'end';
  private _inset?: [number, number];
  private _relief?: BendReliefShape;
  private _reliefSize?: ReliefSize;

  /** The solid the flange joins, as its trim left it: what its fuse runs against. */
  private stock: HeldSolid[] = [];

  constructor(lookup: RulesLookup, private readonly _length: number | null, private readonly _edge: SceneObject) {
    super(lookup);
  }

  protected callee(): string {
    return Flange.TOOL;
  }

  get edge(): SceneObject {
    return this._edge;
  }

  /** The object of the scene the wall ends on; null for a flange with a length, or one that ends on a plane given by name. */
  get target(): SceneObject | null {
    return this._target;
  }

  angle(degrees: number): this {
    this._angle = degrees;
    return this;
  }

  flip(): this {
    this._flip = true;
    return this;
  }

  position(position: FlangePosition): this {
    this._position = position;
    return this;
  }

  from(reference: FlangeMeasure): this {
    this._measure = reference;
    return this;
  }

  upTo(target: SceneObject | PlaneLike): this {
    if (target instanceof SceneObject) {
      this._target = target;
      this._targetPlane = null;
    } else if (isPlaneLike(target)) {
      this._targetPlane = target;
      this._target = null;
    } else {
      throw new Error("flange().upTo() takes a face, a plane or a vertex, e.g. .upTo(plane(\"xy\", 30)).");
    }
    return this;
  }

  private hasTarget(): boolean {
    return this._target !== null || this._targetPlane !== null;
  }

  radius(radius: number): this {
    this._radius = radius;
    return this;
  }

  kFactor(kFactor: number): this {
    this._kFactor = kFactor;
    return this;
  }

  width(width: number): this {
    this._width = width;
    return this;
  }

  offset(offset: number, from: 'start' | 'end' = 'start'): this {
    this._offset = offset;
    this._offsetFrom = from;
    return this;
  }

  inset(fromStart: number, fromEnd: number): this {
    this._inset = [fromStart, fromEnd];
    return this;
  }

  relief(type: BendReliefShape, size?: ReliefSize): this {
    this._relief = type;
    this._reliefSize = size;
    return this;
  }

  override validate(): void {
    super.validate();
    const oneOf = <T extends string>(value: T, allowed: readonly T[], what: string, call: string) => {
      if (!allowed.includes(value)) {
        throw new BuildError(
          `flange: "${value}" is not a ${what}.`,
          `Use one of ${allowed.map(name => `"${name}"`).join(', ')}: ${call}("${allowed[0]}").`,
        );
      }
    };
    oneOf(this._position, FlangeGeometry.POSITIONS, 'position', '.position');
    oneOf(this._measure, FlangeGeometry.MEASURES, 'reference to measure the length from', '.from');
    if (this._relief !== undefined) {
      oneOf(this._relief, SheetMetalRules.BEND_RELIEFS, 'bend relief', '.relief');
    }
    if (this._offsetFrom !== undefined) {
      oneOf(this._offsetFrom, ['start', 'end'] as const, 'end of the edge', '.offset(10, ');
    }
    if (this._length === null && !this.hasTarget()) {
      throw new BuildError("flange() needs a length.", "Give one, e.g. flange(40, edge), or end the wall on a target with .upTo(…).");
    }
    if (this._length !== null && this.hasTarget()) {
      throw new BuildError(
        "flange: a length and .upTo() are given together.",
        "Leave the length out to end the wall on the target: flange(edge).upTo(…).",
      );
    }
    if (this._measure !== 'outer' && this.hasTarget()) {
      throw new BuildError("flange: .from() has no effect with .upTo().", "Take .from() out: the wall ends on the target.");
    }
    if (this._inset && (this._width !== undefined || this._offset !== undefined)) {
      throw new BuildError(
        "flange: .inset() is given together with .width() or .offset().",
        "Keep one: .inset(a, b) leaves a distance at each end of the edge, .width(w).offset(o) places a given width.",
      );
    }
    if (this._offset !== undefined && this._width === undefined) {
      throw new BuildError("flange: .offset() needs a width.", "Add .width(w), or leave a distance at each end with .inset(a, b).");
    }
    if (this.scopeObjects().length > 0) {
      throw new BuildError("flange: .scope() does not apply.", "Take it out: a flange joins the part its edge is on.");
    }
  }

  private placement(): EdgePlacement {
    return { width: this._width, offset: this._offset, from: this._offsetFrom, inset: this._inset };
  }

  private statedOptions(rules: ResolvedRules): FlangeOptions {
    return FlangeGeometry.options(rules, {
      length: this._length,
      angle: this._angle,
      position: this._position,
      measure: this._measure,
      radius: this._radius,
      kFactor: this._kFactor,
      placement: this.placement(),
      relief: this._relief,
      reliefSize: this._reliefSize,
    });
  }

  build(context: BuildSceneObjectContext): void {
    const p = context.getProfiler();
    const rules = this.resolvedRules();
    const unit = this.getAuthoredUnit();
    const resolved = p.record('Read the wall at the edge', () => this.resolveEdge(rules, context));
    const layout = p.record('Lay the flange out', () => this.layOut(resolved, rules, unit));
    this.setState(Flange.SITE_KEY, { site: layout.site, range: layout.range, wallLength: layout.wallLength } satisfies BuiltSite);
    if (resolved.wallFace) {
      Flange.requireRoom(resolved.wallFace, layout);
    }

    const tools = Flange.cutters(layout, rules.thickness);
    let built: BuiltEdgeWall | null = null;
    try {
      built = p.record('Sweep the section', () => EdgeWallOps.build(layout.spec));
      this.stock = [resolved.owner];
      if (tools.length > 0) {
        const cut = p.record('Trim the wall', () =>
          cutWithSceneObjects([resolved.owner], tools, null, 0, this, { recordHistoryFor: this }));
        // The trim's own buckets are a cut's; the flange names its faces below.
        this.setState('section-edges', []);
        this.stock = cut.cleanedShapes.filter(shape => shape.isSolid()).map(solid => ({ holder: this as SceneObject, solid }));
        if (this.stock.length === 0) {
          throw Flange.tooNarrow();
        }
      }
      Flange.refuseCollision(built.solid, this.stock);

      const [bend, wall] = built.runs;
      const inside = layout.site.side;
      const onSide = (upper: Face, lower: Face) => inside === 'a' ? { a: upper, b: lower } : { a: lower, b: upper };
      const rim = [built.farEnd, ...built.sides];
      const record: SheetRecord = {
        walls: [onSide(wall.upper, wall.lower)],
        bends: [{
          ...onSide(bend.upper, bend.lower),
          radius: (bend.run as { radius: number }).radius,
          angle: this._angle,
          kFactor: this._kFactor ?? rules.kFactor,
          insideOn: inside,
        }],
        rim,
      };
      this.setState(Flange.TIP_KEY, [built.farEnd]);
      const classified: ClassifiedFaces = {
        startFaces: [wall.upper],
        endFaces: [wall.lower],
        sideFaces: rim,
        internalFaces: [],
        capFaces: [],
      };
      this.recordAndFuse([built.solid], classified, record, rules, context);
      // The face the section started on is where it joined the wall: no bucket names it.
      built.nearEnd.dispose();
      built = null;
    } finally {
      for (const tool of tools) tool.dispose();
      this.stock = [];
      // A flange refused before it reached the model leaves nothing behind.
      if (built) {
        for (const shape of [built.solid, built.nearEnd, built.farEnd, ...built.sides, ...built.runs.flatMap(run => [run.upper, run.lower])]) {
          shape.dispose();
        }
      }
    }
  }

  /** The flange joins the part its edge is on and nothing else. */
  override resolveFusionStock(sceneObjects: SceneObject[]): HeldSolid[] {
    return this.getFusionScope() === 'none' ? [] : this.stock;
  }

  /** The tip follows the fuse with the record, then names the end edges. */
  protected override remapClassifiedBuckets(history: ShapeHistory, finalShapes: Shape[]): void {
    const remapper = new ClassifiedBucketRemapper(history, finalShapes);
    try {
      this.setState(Flange.TIP_KEY, remapper.followFaces((this.getState(Flange.TIP_KEY) as Face[] | undefined) ?? []));
    } finally {
      remapper.dispose();
    }
    super.remapClassifiedBuckets(history, finalShapes);
    this.nameEndEdges();
  }

  protected override classifyExtrudeEdges(remapped?: FusedEdgeBuckets): void {
    super.classifyExtrudeEdges(remapped);
    this.nameEndEdges();
  }

  /**
   * A flange's end edges are the two long edges of its far end — where the
   * next flange or a hem goes — the one on the face it folded towards
   * first. Its start edges are the rest of that face's outline.
   */
  private nameEndEdges(): void {
    const tips = (this.getState(Flange.TIP_KEY) as Face[] | undefined) ?? [];
    const tipEdges = ClassifiedBuckets.edgesOfFaces(tips);
    const bordering = (key: string): Edge[] => {
      const faces = (this.getState(key) as Face[] | undefined) ?? [];
      const edges = ClassifiedBuckets.edgesOfFaces(faces);
      return tipEdges.filter(tip => edges.some(edge => edge.isSame(tip)));
    };
    const ends = [...bordering('start-faces'), ...bordering('end-faces')];
    const starts = ((this.getState('start-edges') as Edge[] | undefined) ?? [])
      .filter(edge => !ends.some(end => end.isSame(edge)));
    const sides = ((this.getState('side-edges') as Edge[] | undefined) ?? [])
      .filter(edge => !ends.some(end => end.isSame(edge)));
    this.setState('end-edges', ends);
    this.setState('start-edges', starts);
    this.setState('side-edges', sides);
  }

  private layOut(resolved: ResolvedEdge, rules: ResolvedRules, unit: string): FlangeLayout {
    const options = this.statedOptions(rules);
    if (resolved.range && resolved.wallLength !== undefined) {
      // A copy sweeps the section its original worked out.
      return FlangeGeometry.layout(
        resolved.site, rules.thickness, { ...options, length: resolved.wallLength, measure: 'bend' }, unit, undefined, resolved.range);
    }
    return FlangeGeometry.layout(resolved.site, rules.thickness, options, unit, bendEnd => this.reachTo(bendEnd));
  }

  /** How far past `bendEnd` the wall runs to end on the target. */
  private reachTo(bendEnd: { point: Point; heading: Vector3d }): number {
    if (this._targetPlane !== null) {
      return FlangeGeometry.reachToPlane(bendEnd, normalizePlane(this._targetPlane));
    }
    const target = this._target!;
    const refuse = () => new BuildError(
      "flange: .upTo() takes a flat face, a plane or a vertex.",
      "Pass one, e.g. .upTo(plane(\"xy\", 30)) or .upTo(box.endFaces()).",
    );
    if (target instanceof PlaneObjectBase) {
      return FlangeGeometry.reachToPlane(bendEnd, target.getPlane());
    }
    const shapes = target.getShapes();
    if (shapes.length !== 1) {
      throw refuse();
    }
    const [shape] = shapes;
    if (shape.isVertex()) {
      return bendEnd.point.vectorTo((shape as Vertex).toPoint()).dot(bendEnd.heading);
    }
    const plane: Plane | null = shape.isFace() ? FaceOps.tryGetPlane(shape as Face) : null;
    if (!plane) {
      throw refuse();
    }
    return FlangeGeometry.reachToPlane(bendEnd, plane);
  }

  /**
   * The edge the statement names, the solid it is on and that solid's wall
   * there. A copy made by a repeat takes its original's edge, moved as the
   * copy is: the original's flange may since have cut its own edge into
   * pieces, and what is left of it only says which solid the copy joins.
   */
  private resolveEdge(rules: ResolvedRules, context: BuildSceneObjectContext): ResolvedEdge {
    const sceneObjects = context.getSceneObjects();
    const picked = this._edge.getShapes();
    const bodies = heldBodiesOf(sceneObjects);
    const holding = (shape: Shape) => bodies.find(({ body }) => body.getSubShapes(shape.isFace() ? 'face' : 'edge')
      .some(own => own.isSame(shape)));

    const original = this.getCloneSource();
    const builtBy = original?.getState(Flange.SITE_KEY) as BuiltSite | undefined;
    if (original) {
      const held = picked.map(holding).find(found => found !== undefined);
      const transform = context.getTransform();
      if (!builtBy || !transform || !held || !held.body.isSolid()) {
        throw new BuildError(
          "flange: the edge of this copy is no longer in the part.",
          "A flange over its whole edge takes the edge away; repeat it together with the wall it is on.",
        );
      }
      const owner = { holder: held.holder, solid: held.body };
      this.requireModel(owner.solid as Solid, rules, sceneObjects);
      const moved = FlangeGeometry.moved(builtBy.site, builtBy.range, transform);
      return { owner, site: moved.site, range: moved.range, wallLength: builtBy.wallLength };
    }

    if (picked.length !== 1 || !(picked[0].isEdge() || picked[0].isFace())) {
      throw new BuildError(
        picked.length === 0 ? "flange: the edge is no longer in the part." : "flange() takes one edge.",
        picked.length === 0
          ? "Pick the edge again: a feature before the flange changed it."
          : "Pass one straight edge of a wall, e.g. flange(40, base.endEdges(0)); several edges at once are not supported yet.",
      );
    }
    const held = holding(picked[0]);
    if (!held || !held.body.isSolid()) {
      throw new BuildError(
        "This edge is not an edge of a sheet metal part.",
        "Pick an edge on the outline of a wall built with tab() or flange().",
      );
    }
    const solid = held.body as Solid;
    const model = this.requireModel(solid, rules, sceneObjects);
    const edge = picked[0].isFace() ? Flange.edgeOfRim(model, picked[0] as Face) : picked[0] as Edge;
    const own = solid.getEdges().find(candidate => candidate.isSame(edge)) ?? edge;
    if (!EdgeQuery.isLineEdge(own)) {
      throw new BuildError("A flange needs a straight edge.", "For a curved edge use a contour or lofted flange.");
    }
    const found = SheetModel.wallAtEdge(model, own);
    if (SheetModel.isFailure(found)) {
      throw new BuildError("This edge is not on the outline of a flat wall.", [found.message, found.hint].filter(Boolean).join(' '));
    }
    return {
      owner: { holder: held.holder, solid },
      site: FlangeGeometry.siteAt(found, own, rules.thickness, this._flip),
      wallFace: found.wallFace,
    };
  }

  /** The sheet model of `solid`, which must be a sheet metal part built by these rules' thickness. */
  private requireModel(solid: Solid, rules: ResolvedRules, sceneObjects: SceneObject[]): SheetModel {
    const model = SheetModel.of(solid, sceneObjects);
    if (SheetModel.isFailure(model)) {
      throw new BuildError(model.message, model.hint);
    }
    if (model.thickness !== rules.thickness) {
      const unit = this.getAuthoredUnit();
      throw new BuildError(
        `This wall was built ${model.thickness} ${unit} thick; these rules say ${rules.thickness} ${unit}.`,
        "Pass the wall's rules with .rules().",
      );
    }
    return model;
  }

  /**
   * The edge a picked narrow face stands for: the one it shares with the
   * wall's face on side A, so the flange folds towards that side.
   */
  static edgeOfRim(model: SheetModel, face: Face): Edge {
    const own = model.solid.getFace(face.getShape());
    const edges = (own?.getEdges() ?? []).filter(edge => {
      const found = SheetModel.wallAtEdge(model, edge);
      return !SheetModel.isFailure(found) && found.side === 'a' && EdgeQuery.isLineEdge(edge);
    });
    if (edges.length !== 1) {
      throw new BuildError(
        edges.length === 0
          ? "This face is not on the outline of a flat wall."
          : "This face runs along more than one wall.",
        "Pick the edge of the wall the flange grows from.",
      );
    }
    return edges[0];
  }

  /** The trim of the wall and the reliefs of the bend's ends, as the cutters of one cut. */
  private static cutters(layout: FlangeLayout, thickness: number): Solid[] {
    const tools: Solid[] = [];
    try {
      const trim = EdgeWallOps.trimTool(layout.site.frame, thickness, layout.bendLine, layout.range);
      if (trim) {
        tools.push(trim);
      }
      for (const relief of layout.reliefs) {
        tools.push(ReliefOps.bendRelief(relief.site, relief.type, relief.size, thickness));
      }
      return tools;
    } catch (error) {
      for (const tool of tools) tool.dispose();
      throw error;
    }
  }

  private static tooNarrow(): BuildError {
    return new BuildError("The wall is too narrow for this bend.", "Use position bend-outside or a smaller radius.");
  }

  /** Refuses a flange whose trim and reliefs would reach the far side of the wall they are cut from. */
  private static requireRoom(wallFace: Face, layout: FlangeLayout): void {
    const { frame } = layout.site;
    const depth = Math.max(0, ...wallFace.getEdges().flatMap(edge => [edge.getFirstPoint(), edge.getLastPoint()])
      .map(point => -frame.origin.vectorTo(point).dot(frame.outward)));
    if (FlangeGeometry.cutDepth(layout) >= depth - mmTol(1e-6)) {
      throw Flange.tooNarrow();
    }
  }

  /** Refuses a flange that shares volume with the part it joins: it may only touch it where its bend starts. */
  private static refuseCollision(flange: Solid, stock: HeldSolid[]): void {
    for (const { solid } of stock) {
      let shared: number;
      try {
        shared = ShapeInterference.commonVolume(flange.getShape(), solid.getShape());
      } catch {
        continue;
      }
      if (shared > mmTol3(1e-6)) {
        throw new BuildError("The flange runs into the part.", "Change the angle, flip it, or shorten it.");
      }
    }
  }

  /** What the flange found at its edge when it last built; undefined for one that has not built. */
  builtSite(): BuiltSite | undefined {
    return this.getState(Flange.SITE_KEY);
  }

  override getDependencies(): SceneObject[] {
    return [...new Set([...super.getDependencies(), this._edge, ...(this._target ? [this._target] : [])])];
  }

  override createCopy(remap: Map<SceneObject, SceneObject>): SceneObject {
    const copy = new Flange(this.remappedLookup(remap), this._length, remap.get(this._edge) ?? this._edge).syncWith(this);
    copy._angle = this._angle;
    copy._flip = this._flip;
    copy._position = this._position;
    copy._measure = this._measure;
    copy._target = this._target ? remap.get(this._target) ?? this._target : null;
    copy._targetPlane = this._targetPlane;
    copy._radius = this._radius;
    copy._kFactor = this._kFactor;
    copy._width = this._width;
    copy._offset = this._offset;
    copy._offsetFrom = this._offsetFrom;
    copy._inset = this._inset ? [...this._inset] : undefined;
    copy._relief = this._relief;
    copy._reliefSize = this._reliefSize ? { ...this._reliefSize } : undefined;
    return copy;
  }

  override compareTo(other: Flange): boolean {
    return other instanceof Flange
      && super.compareTo(other)
      && this._edge.compareTo(other._edge)
      && this._length === other._length
      && this._angle === other._angle
      && this._flip === other._flip
      && this._position === other._position
      && this._measure === other._measure
      && (this._target === null) === (other._target === null)
      && (this._target === null || this._target.compareTo(other._target!))
      && JSON.stringify(this._targetPlane) === JSON.stringify(other._targetPlane)
      && this._radius === other._radius
      && this._kFactor === other._kFactor
      && this._width === other._width
      && this._offset === other._offset
      && this._offsetFrom === other._offsetFrom
      && JSON.stringify(this._inset) === JSON.stringify(other._inset)
      && this._relief === other._relief
      && JSON.stringify(this._reliefSize) === JSON.stringify(other._reliefSize);
  }

  override getType(): string {
    return 'flange';
  }

  serialize() {
    const built = this.builtSite();
    return {
      edge: this._edge.serialize(),
      length: this._length ?? undefined,
      upTo: this._target ? this._target.serialize() : this._targetPlane ?? undefined,
      angle: this._angle !== 90 ? this._angle : undefined,
      flip: this._flip || undefined,
      position: this._position !== 'material-inside' ? this._position : undefined,
      from: this._measure !== 'outer' ? this._measure : undefined,
      radius: this._radius,
      kFactor: this._kFactor,
      width: this._width,
      offset: this._offset,
      offsetFrom: this._offsetFrom === 'end' ? 'end' : undefined,
      inset: this._inset,
      relief: this._relief,
      reliefSize: this._reliefSize,
      edgeLength: built ? EdgeSpan.rounded(built.site.frame.length) : undefined,
      operationMode: this._operationMode !== 'add' ? this._operationMode : undefined,
      ...this.serializeRules(),
    };
  }
}
