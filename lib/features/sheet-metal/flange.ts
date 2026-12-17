import { BuildError } from "../../common/build-error.js";
import type { Edge } from "../../common/edge.js";
import type { Face } from "../../common/face.js";
import { BuildSceneObjectContext, SceneObject } from "../../common/scene-object.js";
import type { Shape } from "../../common/shape.js";
import type { ShapeHistory } from "../../common/shape-history-tracker.js";
import type { Solid } from "../../common/solid.js";
import type { Vertex } from "../../common/vertex.js";
import type { TopoDS_Shape } from "ocjs-fluidcad";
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
import { BooleanOps } from "../../oc/boolean-ops.js";
import { EdgeSpan, EdgeWallOps, type EdgePlacement, type TrimmedEdgeWall } from "../../oc/sheet-metal/edge-wall-ops.js";
import { ReliefOps, type BendReliefShape } from "../../oc/sheet-metal/relief-ops.js";
import { mmTol, mmTol3 } from "../../units/tolerance.js";
import { ClassifiedBucketRemapper, ClassifiedBuckets, type FusedEdgeBuckets } from "../classified-buckets.js";
import type { ClassifiedFaces } from "../extrude-base.js";
import { PlaneObjectBase } from "../plane-renderable-base.js";
import { EdgeSheet } from "./edge-sheet.js";
import { FlangeCorners, FlangeCuts, type FlangeEdgeRead, type FlangePlan } from "./flange-corners.js";
import {
  FlangeGeometry, type FlangeLayout, type FlangeMeasure, type FlangeOptions, type FlangePosition,
} from "./flange-geometry.js";
import type { RulesLookup } from "./rules-lookup.js";
import { SheetMetalRules, type CornerReliefType, type ReliefSize, type ResolvedRules } from "./rules.js";
import { SheetMetalFeature } from "./sheet-metal-feature.js";
import { SheetModel } from "./sheet-model.js";
import type { SheetRecord } from "./sheet-record.js";

/**
 * The edges a flange grows from: read from the sheet model of the part
 * they are on, or — for a copy a repeat made — the plan its original worked
 * out, moved with the copy.
 */
export type ResolvedEdges =
  | { owner: HeldSolid; model: SheetModel; reads: FlangeEdgeRead[] }
  | { owner: HeldSolid; copied: FlangePlan };

/**
 * How a tool that grows sheet from edges — a flange, a contour flange — is
 * named in the refusals the edge reading and the wall placement share.
 */
export type EdgeToolNames = {
  /** The statement's callee: `flange`. */
  callee: string;
  /** The tool as a sentence names it: `flange`. */
  noun: string;
  /** A statement that passes edges, for the hint of a statement that passes something else. */
  example: string;
  /** The hint for a curved edge. */
  curvedHint: string;
  /** The hint for walls that run into the part. */
  collisionHint: string;
  /** The position that leaves the wall untouched, as a hint names it; `position bend-outside` when not given. */
  outside?: string;
  /** How the hint for a corner relief too large for its wall says to close the corner; `.cornerRelief("closed")` when not given. */
  closedCorner?: string;
};

/**
 * A tool that grows sheet from edges, as the shared edge reading sees it:
 * the statement, its edge operands, whether it folds to the other side, and
 * the state key its plan is kept under for its copies.
 */
export type EdgeTool = { feature: SceneObject; edges: readonly SceneObject[]; flip: boolean; planKey: string; names: EdgeToolNames };

/**
 * `flange(length, edges)`: a wall along each of one or more straight edges
 * of a wall of a sheet metal part, joined to it by a bend. The wall they
 * grow from is trimmed back so each bend fits where the flange's position
 * puts it; a flange narrower than its edge gets a relief cut at each end of
 * its bend that stops inside the wall; where two walls meet at a corner
 * they are mitred or end square, and where two bends meet — two of this
 * flange's, or one of an earlier flange's — a corner relief is cut
 * ({@link FlangeCorners}).
 *
 * What each edge belongs to is read from the part's sheet model — the wall
 * its tool recorded — and the thickness is the rules'. The flange records
 * its own bends and walls from the sections it sweeps.
 */
export class Flange extends SheetMetalFeature implements IFlange {
  /** The statement's callee, which every refusal leads with. */
  static readonly TOOL = 'flange';

  /** How the flange is named in the refusals it shares with the contour flange. */
  static readonly NAMES: EdgeToolNames = {
    callee: 'flange',
    noun: 'flange',
    example: 'flange(40, base.endEdges(0)) or flange(40, [e1, e2])',
    curvedHint: 'For a curved edge use a contour or lofted flange.',
    collisionHint: 'Change the angle, flip it, or shorten it.',
  };

  /** State key of the plan the flange worked out from its edges: what a copy rebuilds from. */
  private static readonly PLAN_KEY = 'flange-plan';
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
  private _miter = true;
  private _gap?: number;
  private _cornerRelief?: CornerReliefType;

  /** The solid the flange joins, as its trim left it: what its fuse runs against. */
  private stock: HeldSolid[] = [];

  constructor(lookup: RulesLookup, private readonly _length: number | null, private readonly _edges: SceneObject[]) {
    super(lookup);
  }

  protected callee(): string {
    return Flange.TOOL;
  }

  /** The statement's edge operands, in the order written: each may stand for one edge or several. */
  get edgeOperands(): readonly SceneObject[] {
    return this._edges;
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

  miter(on = true): this {
    this._miter = on;
    return this;
  }

  gap(gap: number): this {
    this._gap = gap;
    return this;
  }

  cornerRelief(type: CornerReliefType): this {
    this._cornerRelief = type;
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
    if (this._cornerRelief !== undefined) {
      oneOf(this._cornerRelief, SheetMetalRules.CORNER_RELIEFS, 'corner relief', '.cornerRelief');
    }
    if (typeof this._miter !== 'boolean') {
      throw new BuildError(`flange: .miter() takes true or false; got ${String(this._miter)}.`, "Write .miter(false) for square ends.");
    }
    if (this._gap !== undefined && !(typeof this._gap === 'number' && this._gap > 0)) {
      throw new BuildError(`flange: the gap must be greater than 0; got ${this._gap}.`, "Give the gap between the walls at a corner, e.g. `.gap(0.5)`.");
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
      gap: this._gap,
    });
  }

  build(context: BuildSceneObjectContext): void {
    const p = context.getProfiler();
    const rules = this.resolvedRules();
    const unit = this.getAuthoredUnit();
    const resolved = p.record('Read the walls at the edges', () => Flange.readEdgesFor(this.edgeTool(), rules, context));
    const plan = p.record('Lay the flange out', () => 'copied' in resolved ? resolved.copied : this.planFor(resolved, rules, unit));
    this.setState(Flange.PLAN_KEY, plan);
    this.setWarnings('copied' in resolved ? [] : plan.warnings);
    if (!('copied' in resolved)) {
      plan.layouts.forEach((layout, at) => Flange.requireRoom(resolved.reads[at].found.wallFace, layout, unit));
    }

    const thickness = rules.thickness;
    let walls: TrimmedEdgeWall[] = [];
    try {
      const placed = Flange.placeWalls(this, plan, resolved.owner, thickness, context, Flange.NAMES);
      walls = placed.walls;
      this.stock = placed.stock;

      const kFactor = this._kFactor ?? rules.kFactor;
      const record: SheetRecord = { walls: [], bends: [], rim: [] };
      const classified: ClassifiedFaces = { startFaces: [], endFaces: [], sideFaces: [], internalFaces: [], capFaces: [] };
      walls.forEach((built, at) => {
        // The bend folds towards up: its upper face, and the wall's, are on the side the flange folds to.
        EdgeSheet.recordRuns(built.runs, plan.layouts[at].site.side, 'upper', kFactor, record, classified);
        const rim = [built.farEnd, ...built.rim];
        record.rim.push(...rim);
        classified.sideFaces.push(...rim);
      });
      this.setState(Flange.TIP_KEY, walls.map(built => built.farEnd));
      const joins = walls.flatMap(built => built.nearEnd);
      this.recordAndFuse(walls.map(built => built.solid), classified, record, rules, context);
      // The faces the sections started on are where they joined the wall: no bucket names them.
      joins.forEach(face => face.dispose());
      walls = [];
    } finally {
      this.stock = [];
      // A flange refused before it reached the model leaves nothing behind.
      for (const built of walls) {
        Flange.disposeWall(built);
      }
    }
  }

  /** The flange as the shared edge reading sees it. */
  private edgeTool(): EdgeTool {
    return { feature: this, edges: this._edges, flip: this._flip, planKey: Flange.PLAN_KEY, names: Flange.NAMES };
  }

  /**
   * The walls of `plan` swept and cut by their corners, and the part they
   * join — `owner` — trimmed for them (each edge's trim, its bend reliefs,
   * the corners' reliefs) with `feature`'s history: what a tool that grows
   * sheet from edges places before it records. Refuses walls that run into
   * the part or into each other. The walls are the caller's.
   */
  static placeWalls(
    feature: SceneObject,
    plan: FlangePlan,
    owner: HeldSolid,
    thickness: number,
    context: BuildSceneObjectContext,
    names: EdgeToolNames,
  ): { stock: HeldSolid[]; walls: TrimmedEdgeWall[] } {
    const p = context.getProfiler();
    let tools: Solid[] = [];
    let walls: TrimmedEdgeWall[] = [];
    try {
      tools = p.record('Cut the corners', () => Flange.stockCutters(plan, thickness));
      walls = p.record('Sweep the sections', () => Flange.buildWalls(plan, thickness));
      let stock: HeldSolid[] = [owner];
      if (tools.length > 0) {
        const cut = p.record('Trim the wall', () =>
          cutWithSceneObjects([owner], tools, null, 0, feature, { recordHistoryFor: feature }));
        // The trim's own buckets are a cut's; the tool names its faces itself.
        feature.setState('section-edges', []);
        stock = cut.cleanedShapes.filter(shape => shape.isSolid()).map(solid => ({ holder: feature, solid }));
        if (stock.length === 0) {
          throw Flange.tooNarrow(names);
        }
      }
      Flange.refuseOverlaps(walls.map(wall => wall.solid), stock.map(held => held.solid.getShape()), names);
      const placed = { stock, walls };
      walls = [];
      return placed;
    } finally {
      for (const tool of tools) tool.dispose();
      walls.forEach(Flange.disposeWall);
    }
  }

  /**
   * The walls of `plan` as {@link placeWalls} would place them, for a
   * preview: swept and cut by their corners, then tested against `owner`
   * trimmed as the build trims it (each edge's trim, its bend reliefs, the
   * corners' reliefs — without history) and against each other, so a
   * preview refuses in the build's words what Apply would fail on. The
   * walls are the caller's.
   */
  static previewWalls(plan: FlangePlan, owner: Solid, thickness: number, names: EdgeToolNames): TrimmedEdgeWall[] {
    let walls = Flange.buildWalls(plan, thickness);
    const tools = Flange.stockCutters(plan, thickness);
    let cut: ReturnType<typeof BooleanOps.cutWithHistory> | null = null;
    try {
      let stock: TopoDS_Shape[] = [owner.getShape()];
      if (tools.length > 0) {
        cut = BooleanOps.cutWithHistory([owner.getShape()], tools.map(tool => tool.getShape()));
        if (cut.empty) {
          throw Flange.tooNarrow(names);
        }
        stock = [cut.result];
      }
      Flange.refuseOverlaps(walls.map(wall => wall.solid), stock, names);
      const previewed = walls;
      walls = [];
      return previewed;
    } finally {
      if (cut) {
        cut.result.delete();
        cut.dispose();
      }
      for (const tool of tools) tool.dispose();
      walls.forEach(Flange.disposeWall);
    }
  }

  /**
   * The walls of `plan`, each swept along its edge and cut by its corners —
   * mitred, its bend cut back where a corner relief takes it — every face
   * named by the section edge that swept it. Shared with the preview.
   */
  static buildWalls(plan: FlangePlan, thickness: number): TrimmedEdgeWall[] {
    const walls: TrimmedEdgeWall[] = [];
    try {
      plan.layouts.forEach((layout, at) => {
        const built = EdgeWallOps.build(layout.spec);
        if (plan.wallCuts[at].length === 0) {
          walls.push({ solid: built.solid, runs: built.runs, nearEnd: [built.nearEnd], farEnd: built.farEnd, rim: [...built.sides] });
          return;
        }
        let cutters: Solid[] = [];
        try {
          cutters = FlangeCuts.solids(plan.wallCuts[at], thickness, Flange.cutSize(plan));
        } catch (error) {
          for (const face of [built.nearEnd, built.farEnd, ...built.sides, ...built.runs.flatMap(run => [run.upper, run.lower])]) face.dispose();
          built.solid.dispose();
          throw error;
        }
        try {
          walls.push(EdgeWallOps.trimmed(built, cutters));
        } finally {
          cutters.forEach(cutter => cutter.dispose());
        }
      });
      return walls;
    } catch (error) {
      walls.forEach(Flange.disposeWall);
      throw error;
    }
  }

  /** Frees a wall built by {@link buildWalls}. */
  static disposeWall(built: TrimmedEdgeWall): void {
    for (const shape of [built.solid, built.farEnd, ...built.nearEnd, ...built.rim, ...built.runs.flatMap(run => [run.upper, run.lower])]) {
      shape.dispose();
    }
  }

  /** The cutters of the part the walls join: each edge's trim and bend reliefs, and the corners' reliefs. */
  static stockCutters(plan: FlangePlan, thickness: number): Solid[] {
    const tools: Solid[] = [];
    try {
      for (const layout of plan.layouts) {
        const trim = EdgeWallOps.trimTool(layout.site.frame, thickness, layout.bendLine, layout.range);
        if (trim) {
          tools.push(trim);
        }
        for (const relief of layout.reliefs) {
          tools.push(ReliefOps.bendRelief(relief.site, relief.type, relief.size, thickness));
        }
      }
      tools.push(...FlangeCuts.solids(plan.stockCuts, thickness, Flange.cutSize(plan)));
      return tools;
    } catch (error) {
      for (const tool of tools) tool.dispose();
      throw error;
    }
  }

  /** How big a block a mitre trim is: more than any wall of the plan reaches. */
  private static cutSize(plan: FlangePlan): number {
    return 4 * Math.max(...plan.layouts.map(layout =>
      layout.site.frame.length + Math.abs(layout.spec.range.start) + layout.spec.range.length + layout.wallLength
      + Math.abs(layout.bendLine) + layout.spec.thickness * 4
      + layout.spec.runs.reduce((sum, run) => sum + ('radius' in run ? run.radius : 0), 0)));
  }

  /** The flange joins the part its edges are on and nothing else. */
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

  /** The flange's plan over the edges it read: each laid out on its own, then their corners. */
  private planFor(resolved: Extract<ResolvedEdges, { reads: FlangeEdgeRead[] }>, rules: ResolvedRules, unit: string): FlangePlan {
    const options = this.statedOptions(rules);
    const layouts = resolved.reads.map(read =>
      FlangeGeometry.layout(read.site, rules.thickness, options, unit, bendEnd => this.reachTo(bendEnd)));
    return FlangeCorners.plan(resolved.model, resolved.reads, layouts, {
      ...options,
      miter: this._miter,
      cornerRelief: this._cornerRelief ?? rules.cornerRelief,
    }, unit);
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
   * The edges the statement names, the solid they are on and that solid's
   * walls there, each edge once, in the order written. A copy made by a
   * repeat takes its original's plan, moved as the copy is: the original
   * may since have cut its own edges into pieces, and what is left of them
   * only says which solid the copy joins.
   */
  static readEdgesFor(tool: EdgeTool, rules: ResolvedRules, context: BuildSceneObjectContext): ResolvedEdges {
    const { feature, names } = tool;
    const sceneObjects = context.getSceneObjects();
    const unit = feature.getAuthoredUnit();
    const picked = tool.edges.flatMap(edge => edge.getShapes());
    const bodies = heldBodiesOf(sceneObjects);
    const holding = (shape: Shape) => bodies.find(({ body }) => body.getSubShapes(shape.isFace() ? 'face' : 'edge')
      .some(own => own.isSame(shape)));

    const original = feature.getCloneSource();
    const builtBy = original?.getState(tool.planKey) as FlangePlan | undefined;
    if (original) {
      const held = picked.map(holding).find(found => found !== undefined);
      const transform = context.getTransform();
      if (!builtBy || !transform || !held || !held.body.isSolid()) {
        throw new BuildError(
          `${names.callee}: the edge of this copy is no longer in the part.`,
          `A ${names.noun} over its whole edge takes the edge away; repeat it together with the wall it is on.`,
        );
      }
      const owner = { holder: held.holder, solid: held.body };
      Flange.requireModel(owner.solid as Solid, rules, sceneObjects, unit);
      return { owner, copied: FlangeCuts.moved(builtBy, transform) };
    }

    if (picked.length === 0) {
      throw new BuildError(`${names.callee}: the edge is no longer in the part.`, `Pick the edge again: a feature before the ${names.noun} changed it.`);
    }
    if (!picked.every(shape => shape.isEdge() || shape.isFace())) {
      throw new BuildError(
        `${names.callee}() takes edges.`,
        `Pass straight edges of a wall, e.g. ${names.example}.`,
      );
    }
    const held = picked.map(holding);
    const first = held[0];
    if (held.some(found => !found || !found.body.isSolid())) {
      throw new BuildError(
        "This edge is not an edge of a sheet metal part.",
        "Pick an edge on the outline of a wall built with tab() or flange().",
      );
    }
    if (held.some(found => found!.body !== first!.body)) {
      throw new BuildError(
        `All edges of one ${names.noun} must be on the same part.`,
        `Give the edges of each part a ${names.noun} statement of their own.`,
      );
    }
    const solid = first!.body as Solid;
    const model = Flange.requireModel(solid, rules, sceneObjects, unit);
    const reads: FlangeEdgeRead[] = [];
    for (const shape of picked) {
      const edge = shape.isFace() ? Flange.edgeOfRim(model, shape as Face) : shape as Edge;
      const own = solid.getEdges().find(candidate => candidate.isSame(edge)) ?? edge;
      if (reads.some(read => read.edge.isSame(own))) {
        continue;
      }
      if (!EdgeQuery.isLineEdge(own)) {
        throw new BuildError(`A ${names.noun} needs a straight edge.`, names.curvedHint);
      }
      const found = SheetModel.wallAtEdge(model, own);
      if (SheetModel.isFailure(found)) {
        throw new BuildError("This edge is not on the outline of a flat wall.", [found.message, found.hint].filter(Boolean).join(' '));
      }
      const site = FlangeGeometry.siteAt(found, own, rules.thickness, tool.flip);
      reads.push({ edge: own, found, site });
    }
    return { owner: { holder: first!.holder, solid }, model, reads };
  }

  /** The sheet model of `solid`, which must be a sheet metal part built by these rules' thickness. */
  static requireModel(solid: Solid, rules: ResolvedRules, sceneObjects: SceneObject[], unit: string): SheetModel {
    const model = SheetModel.of(solid, sceneObjects);
    if (SheetModel.isFailure(model)) {
      throw new BuildError(model.message, model.hint);
    }
    if (model.thickness !== rules.thickness) {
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

  static tooNarrow(names: EdgeToolNames = Flange.NAMES): BuildError {
    return new BuildError("The wall is too narrow for this bend.", `Use ${names.outside ?? 'position bend-outside'} or a smaller radius.`);
  }

  /** Refuses a flange whose trim and reliefs would reach the far side of the wall they are cut from. */
  static requireRoom(wallFace: Face, layout: FlangeLayout, unit: string, names: EdgeToolNames = Flange.NAMES): void {
    const { frame } = layout.site;
    const depth = Math.max(0, ...wallFace.getEdges().flatMap(edge => [edge.getFirstPoint(), edge.getLastPoint()])
      .map(point => -frame.origin.vectorTo(point).dot(frame.outward)));
    const trim = -layout.bendLine + Math.max(0, ...layout.reliefs.map(relief => ReliefOps.reach(relief.type, relief.size)));
    if (trim >= depth - mmTol(1e-6)) {
      throw Flange.tooNarrow(names);
    }
    const corner = layout.cornerReach ?? 0;
    if (corner >= depth - mmTol(1e-6)) {
      const show = (value: number) => `${EdgeSpan.rounded(value)} ${unit}`;
      throw new BuildError(
        `The corner relief reaches ${show(corner)} into the wall from its edge; the wall is ${show(depth)} deep there.`,
        `Use ${names.closedCorner ?? '.cornerRelief("closed")'}, or a smaller bend radius.`,
      );
    }
  }

  /**
   * Refuses walls that run into the part once it is trimmed for them
   * (`stock`) or into each other: the one test the build ({@link placeWalls})
   * and the previews ({@link previewWalls}) share.
   */
  private static refuseOverlaps(walls: Solid[], stock: TopoDS_Shape[], names: EdgeToolNames): void {
    Flange.refuseCollision(walls, stock, names);
    Flange.refuseCrossing(walls, names);
  }

  /** Refuses a flange that shares volume with the part it joins: it may only touch it where its bends start. */
  private static refuseCollision(walls: Solid[], stock: TopoDS_Shape[], names: EdgeToolNames): void {
    for (const wall of walls) {
      for (const solid of stock) {
        let shared: number;
        try {
          shared = ShapeInterference.commonVolume(wall.getShape(), solid);
        } catch {
          continue;
        }
        if (shared > mmTol3(1e-6)) {
          throw new BuildError(`The ${names.noun} runs into the part.`, names.collisionHint);
        }
      }
    }
  }

  /** Refuses walls of one statement that share volume with each other. */
  private static refuseCrossing(walls: Solid[], names: EdgeToolNames): void {
    const bounds = walls.map(wall => ShapeInterference.bounds(wall.getShape()));
    for (let i = 0; i < walls.length; i++) {
      for (let j = i + 1; j < walls.length; j++) {
        if (!ShapeInterference.boundsOverlap(bounds[i], bounds[j], 0)) {
          continue;
        }
        let shared: number;
        try {
          shared = ShapeInterference.commonVolume(walls[i].getShape(), walls[j].getShape());
        } catch {
          continue;
        }
        if (shared > mmTol3(1e-6)) {
          throw new BuildError(
            `The walls of this ${names.noun} run into each other.`,
            `Change the angle or the position, or give the edges a ${names.noun} statement each.`,
          );
        }
      }
    }
  }

  /** The plan the flange worked out when it last built; undefined for one that has not built. */
  builtPlan(): FlangePlan | undefined {
    return this.getState(Flange.PLAN_KEY);
  }

  override getDependencies(): SceneObject[] {
    return [...new Set([...super.getDependencies(), ...this._edges, ...(this._target ? [this._target] : [])])];
  }

  override createCopy(remap: Map<SceneObject, SceneObject>): SceneObject {
    const copy = new Flange(this.remappedLookup(remap), this._length, this._edges.map(edge => remap.get(edge) ?? edge)).syncWith(this);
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
    copy._miter = this._miter;
    copy._gap = this._gap;
    copy._cornerRelief = this._cornerRelief;
    return copy;
  }

  override compareTo(other: Flange): boolean {
    return other instanceof Flange
      && super.compareTo(other)
      && this._edges.length === other._edges.length
      && this._edges.every((edge, at) => edge.compareTo(other._edges[at]))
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
      && JSON.stringify(this._reliefSize) === JSON.stringify(other._reliefSize)
      && this._miter === other._miter
      && this._gap === other._gap
      && this._cornerRelief === other._cornerRelief;
  }

  override getType(): string {
    return 'flange';
  }

  serialize() {
    const built = this.builtPlan()?.layouts[0];
    return {
      edges: this._edges.map(edge => edge.serialize()),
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
      miter: this._miter ? undefined : false,
      gap: this._gap,
      cornerRelief: this._cornerRelief,
      edgeLength: built ? EdgeSpan.rounded(built.site.frame.length) : undefined,
      operationMode: this._operationMode !== 'add' ? this._operationMode : undefined,
      ...this.serializeRules(),
    };
  }
}
