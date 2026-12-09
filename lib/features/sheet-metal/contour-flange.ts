import { BuildError } from "../../common/build-error.js";
import type { Edge } from "../../common/edge.js";
import type { Face } from "../../common/face.js";
import { BuildSceneObjectContext, SceneObject } from "../../common/scene-object.js";
import type { Shape } from "../../common/shape.js";
import type { ShapeHistory } from "../../common/shape-history-tracker.js";
import type { IContourFlange } from "../../core/interfaces.js";
import type { HeldSolid } from "../../helpers/live-solids.js";
import type { Plane } from "../../math/plane.js";
import type { Point } from "../../math/point.js";
import { EdgeOps } from "../../oc/edge-ops.js";
import {
  ContourProfile, ContourSection, type ContourPiece, type ContourSide,
} from "../../oc/sheet-metal/contour-section.js";
import {
  EdgeSpan, EdgeWallOps, type BuiltRun, type EdgeFrame, type EdgePlacement, type SectionRun,
} from "../../oc/sheet-metal/edge-wall-ops.js";
import { mmTol } from "../../units/tolerance.js";
import { ClassifiedBucketRemapper, ClassifiedBuckets, type FusedEdgeBuckets } from "../classified-buckets.js";
import type { ClassifiedFaces } from "../extrude-base.js";
import { FlangeCorners, type FlangeEdgeRead, type FlangePlan } from "./flange-corners.js";
import { FlangeGeometry, type FlangeLayout, type FlangeSite } from "./flange-geometry.js";
import { Flange, type EdgeToolNames } from "./flange.js";
import type { RulesLookup } from "./rules-lookup.js";
import { SheetMetalRules, type CornerReliefType, type ResolvedRules } from "./rules.js";
import { SheetMetalFeature } from "./sheet-metal-feature.js";
import type { SheetModel } from "./sheet-model.js";
import type { SheetRecord, SheetSide } from "./sheet-record.js";
import { Tab } from "./tab.js";

/** The section of a contour flange that starts a part, and where it is swept. */
export type ContourBase = {
  frame: EdgeFrame;
  runs: SectionRun[];
  /** Along the sketch plane's normal from the profile: from `-distance2` to `distance1`. */
  range: { start: number; length: number };
  /** Whether side A is the section's upper face (the profile's, for the left side and the middle) or its lower one. */
  aIsUpper: boolean;
};

/** The options of a contour flange along edges, every one resolved to a value. */
export type ContourEdgeOptions = {
  radius: number;
  placement: EdgePlacement;
  gap: number;
  miter: boolean;
  cornerRelief: CornerReliefType;
};

/**
 * `contourFlange(profile)` / `contourFlange(profile, edges)`: walls and
 * bends folded from an open sketch profile — every straight segment a
 * wall, every sharp corner a bend of the rules' radius, every arc a bend of
 * its own radius. Alone it starts a part: the section is swept along the
 * sketch plane's normal, with the sheet to the side of the profile
 * `.side()` names. Given edges of a wall, the profile — drawn on a plane
 * square to one of the edges, starting on it — is swept along each edge,
 * joined to the wall by a bend that starts on the edge (none where the
 * profile leaves the edge in the wall's plane); widths, mitres and corner
 * reliefs are the flange's ({@link FlangeCorners}).
 *
 * The sheet is the rules' thickness, and each face the sweep makes is
 * named by the piece of the section that swept it: the record is written
 * from that, never read back from the solid.
 */
export class ContourFlange extends SheetMetalFeature implements IContourFlange {
  /** The statement's callee, which every refusal leads with. */
  static readonly TOOL = 'contourFlange';

  static readonly SIDES: readonly ContourSide[] = ['left', 'right', 'center'];

  /** How the contour flange is named in the refusals it shares with the flange. */
  static readonly NAMES: EdgeToolNames = {
    callee: 'contourFlange',
    noun: 'contour flange',
    example: 'contourFlange(s, base.endEdges(0)) or contourFlange(s, [e1, e2])',
    curvedHint: 'Pick a straight edge of the wall.',
    collisionHint: 'Change the profile, or pick edges it does not fold back over.',
  };

  /** State key of the plan worked out along edges: what a copy rebuilds from. */
  private static readonly PLAN_KEY = 'contour-flange-plan';
  /** State key of the faces at the far end of the profile, whose edges the next flange or a hem takes. */
  private static readonly TIP_KEY = 'contour-flange-tip-faces';
  /** State key of the sheet's faces next to the far end on the profile's side, and on the other side. */
  private static readonly TIP_START_KEY = 'contour-flange-tip-start';
  private static readonly TIP_END_KEY = 'contour-flange-tip-end';

  private _distance: number | null = null;
  private _distance2: number | null = null;
  private _side?: ContourSide;
  private _radius?: number;
  private _kFactor?: number;
  private _width?: number;
  private _offset?: number;
  private _offsetFrom?: 'start' | 'end';
  private _inset?: [number, number];
  private _miter = true;
  private _gap?: number;
  private _cornerRelief?: CornerReliefType;

  /** Along edges: the solid the walls join, as its trim left it — what the fuse runs against. */
  private stock: HeldSolid[] = [];

  constructor(lookup: RulesLookup, profile: SceneObject, private readonly _edges: SceneObject[]) {
    super(lookup, profile);
  }

  protected callee(): string {
    return ContourFlange.TOOL;
  }

  /** The statement's edge operands, in the order written; none for a contour flange that starts a part. */
  get edgeOperands(): readonly SceneObject[] {
    return this._edges;
  }

  distance(distance: number, distance2?: number): this {
    this._distance = distance;
    this._distance2 = distance2 ?? null;
    return this;
  }

  side(side: ContourSide): this {
    this._side = side;
    return this;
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
    const tool = ContourFlange.TOOL;
    const oneOf = <T extends string>(value: T, allowed: readonly T[], what: string, call: string) => {
      if (!allowed.includes(value)) {
        throw new BuildError(
          `${tool}: "${value}" is not a ${what}.`,
          `Use one of ${allowed.map(name => `"${name}"`).join(', ')}: ${call}("${allowed[0]}").`,
        );
      }
    };
    if (this._side !== undefined) {
      oneOf(this._side, ContourFlange.SIDES, 'side of the profile', '.side');
    }
    if (this._cornerRelief !== undefined) {
      oneOf(this._cornerRelief, SheetMetalRules.CORNER_RELIEFS, 'corner relief', '.cornerRelief');
    }
    if (this._offsetFrom !== undefined) {
      oneOf(this._offsetFrom, ['start', 'end'] as const, 'end of the edge', '.offset(10, ');
    }
    if (typeof this._miter !== 'boolean') {
      throw new BuildError(`${tool}: .miter() takes true or false; got ${String(this._miter)}.`, "Write .miter(false) for square ends.");
    }
    if (this._gap !== undefined && !(typeof this._gap === 'number' && this._gap > 0)) {
      throw new BuildError(`${tool}: the gap must be greater than 0; got ${this._gap}.`, "Give the gap between the walls at a corner, e.g. `.gap(0.5)`.");
    }
    if (this._radius !== undefined && !(this._radius > 0)) {
      throw new BuildError(`${tool}: the bend radius must be greater than 0; got ${this._radius}.`, "Give the inside radius, e.g. `.radius(1)`.");
    }
    if (this._kFactor !== undefined && !(this._kFactor >= 0 && this._kFactor <= 1)) {
      throw new BuildError(
        `${tool}: the K-factor must be between 0 and 1; got ${this._kFactor}.`,
        "0 puts the layer that keeps its length on the inside face of the bend, 1 on the outside face.",
      );
    }
    if (this.isRegionPicking()) {
      throw new BuildError(`${tool}: .region() does not apply.`, "Take it out: an open profile has no regions.");
    }
    if (this.scopeObjects().length > 0) {
      throw new BuildError(`${tool}: .scope() does not apply.`, "Take it out: a contour flange joins the bodies it touches, or the part its edges are on.");
    }
    if (this._edges.length > 0) {
      this.validateAlongEdges();
    } else {
      this.validateBase();
    }
  }

  /** The options of a contour flange that starts a part. */
  private validateBase(): void {
    const tool = ContourFlange.TOOL;
    const alongOnly = [
      ['width', this._width !== undefined], ['offset', this._offset !== undefined], ['inset', this._inset !== undefined],
      ['miter', !this._miter], ['gap', this._gap !== undefined], ['cornerRelief', this._cornerRelief !== undefined],
    ] as const;
    const stray = alongOnly.find(([, given]) => given);
    if (stray) {
      throw new BuildError(
        `${tool}: .${stray[0]}() applies along edges.`,
        `Take it out, or pass the edges the profile runs along: ${tool}(s, edges).`,
      );
    }
    if (this._distance === null) {
      throw new BuildError(`${tool}() needs a distance.`, `Give how far the profile is swept, e.g. ${tool}(s).distance(120).`);
    }
    if (this._distance2 === null) {
      if (!(this._distance > 0)) {
        throw new BuildError(`${tool}: the distance must be greater than 0; got ${this._distance}.`, "Give how far the profile is swept, e.g. .distance(120).");
      }
      return;
    }
    if (this._symmetric) {
      throw new BuildError(`${tool}: .symmetric() takes one distance.`, "Give one distance to split in two, or two distances without .symmetric().");
    }
    if (!(this._distance >= 0) || !(this._distance2 >= 0) || !(this._distance + this._distance2 > 0)) {
      throw new BuildError(
        `${tool}: the two distances must be 0 or more and not both 0; got ${this._distance} and ${this._distance2}.`,
        "Give how far the profile is swept along the sketch's normal, then against it, e.g. .distance(80, 40).",
      );
    }
  }

  /** The options of a contour flange along edges. */
  private validateAlongEdges(): void {
    const tool = ContourFlange.TOOL;
    if (this._distance !== null || this._symmetric) {
      throw new BuildError(
        `${tool}: .${this._distance !== null ? 'distance' : 'symmetric'}() applies to a contour flange that starts a part.`,
        "Take it out: along edges the profile runs the length of each edge, or of its .width().",
      );
    }
    if (this._side !== undefined) {
      throw new BuildError(
        `${tool}: .side() applies to a contour flange that starts a part.`,
        "Take it out: along edges the profile is the face the edge is on, and the sheet continues the wall's thickness.",
      );
    }
    if (this._inset && (this._width !== undefined || this._offset !== undefined)) {
      throw new BuildError(
        `${tool}: .inset() is given together with .width() or .offset().`,
        "Keep one: .inset(a, b) leaves a distance at each end of the edge, .width(w).offset(o) places a given width.",
      );
    }
    if (this._offset !== undefined && this._width === undefined) {
      throw new BuildError(`${tool}: .offset() needs a width.`, "Add .width(w), or leave a distance at each end with .inset(a, b).");
    }
  }

  /** The two distances the profile is swept, along the sketch plane's normal and against it. */
  private extent(): [number, number] {
    const distance = this._distance ?? 0;
    if (this._distance2 !== null) {
      return [distance, this._distance2];
    }
    return this._symmetric ? [distance / 2, distance / 2] : [distance, 0];
  }

  private placement(): EdgePlacement {
    return { width: this._width, offset: this._offset, from: this._offsetFrom, inset: this._inset };
  }

  /** The options along edges, with the rules' values where the statement gives none. */
  edgeOptions(rules: ResolvedRules): ContourEdgeOptions {
    return {
      radius: this._radius ?? rules.radius,
      placement: this.placement(),
      gap: this._gap ?? rules.gap,
      miter: this._miter,
      cornerRelief: this._cornerRelief ?? rules.cornerRelief,
    };
  }

  build(context: BuildSceneObjectContext): void {
    const rules = this.resolvedRules();
    const sketch = Tab.sketchOf(this._extrudable as SceneObject | null);
    if (!sketch) {
      throw new BuildError(
        "contourFlange() takes a sketch.",
        "Draw the profile as an open chain of lines and arcs in a sketch and pass it: contourFlange(s).",
      );
    }
    if (this._edges.length > 0) {
      this.buildAlongEdges(rules, context);
    } else {
      this.buildBase(rules, context);
    }
  }

  /** The side a contour flange that starts a part puts its sheet on: as written, or the left; a mirrored copy takes the other. */
  private sideOfSheet(context: BuildSceneObjectContext): ContourSide {
    const side = this._side ?? 'left';
    const mirrored = this.getCloneSource() !== null && context.getTransform()?.isMirroring() === true;
    if (!mirrored || side === 'center') {
      return side;
    }
    return side === 'left' ? 'right' : 'left';
  }

  /**
   * The section of a contour flange that starts a part: the profile's
   * pieces read on `plane`, with the sheet to `side` of them, swept over
   * `distances` — along the plane's normal, then against it.
   */
  static baseSection(
    pieces: ContourPiece[],
    plane: Plane,
    side: ContourSide,
    distances: [number, number],
    options: { thickness: number; radius: number; unit: string },
  ): ContourBase {
    const [along, against] = distances;
    const { frame, face } = ContourSection.baseFrame(pieces, plane, side, options.thickness, along + against);
    const { runs } = ContourSection.runs(pieces, frame, { ...options, face, attach: false });
    return { frame, runs, range: { start: -against, length: along + against }, aIsUpper: face !== 'lower' };
  }

  private buildBase(rules: ResolvedRules, context: BuildSceneObjectContext): void {
    const p = context.getProfiler();
    const plane = this.getSourcePlane();
    if (!plane) {
      throw new BuildError("contourFlange(): the profile has no plane.", "Draw the profile in a sketch.");
    }
    const thickness = rules.thickness;
    const kFactor = this._kFactor ?? rules.kFactor;
    const pieces = p.record('Read the profile', () => ContourProfile.read(this.extrudable.getGeometries()));
    const section = ContourFlange.baseSection(pieces, plane, this.sideOfSheet(context), this.extent(), {
      thickness,
      radius: this._radius ?? rules.radius,
      unit: this.getAuthoredUnit(),
    });
    this.setWarnings([]);
    const built = p.record('Sweep the section', () => EdgeWallOps.build({
      frame: section.frame,
      thickness,
      start: 0,
      runs: section.runs,
      range: section.range,
    }));
    const record: SheetRecord = { walls: [], bends: [], rim: [] };
    const classified: ClassifiedFaces = { startFaces: [], endFaces: [], sideFaces: [], internalFaces: [], capFaces: [] };
    // Side A is the profile's face: the upper one, but for a sheet on the profile's right.
    const profileFace = section.aIsUpper ? 'upper' : 'lower';
    ContourFlange.recordRuns(built.runs, section.aIsUpper ? 'a' : 'b', profileFace, kFactor, record, classified);
    const rim = [built.nearEnd, built.farEnd, ...built.sides];
    record.rim.push(...rim);
    classified.sideFaces.push(...rim);
    this.keepTips([built.farEnd], [built.runs[built.runs.length - 1]], profileFace);
    this.getSource()?.removeShapes(this);
    this.recordAndFuse([built.solid], classified, record, rules, context);
  }

  /**
   * The layout of a contour flange's section along one edge: swept over
   * the part of the edge `placement` leaves, starting on the edge — the
   * wall is never trimmed, so no bend relief is cut.
   */
  static layoutOn(site: FlangeSite, runs: SectionRun[], thickness: number, placement: EdgePlacement, unit: string): FlangeLayout {
    const range = EdgeSpan.resolve(site.frame.length, placement, { noun: 'contour flange', unit });
    return {
      site,
      range,
      bendLine: 0,
      wallLength: runs.reduce((sum, run) => sum + ('wall' in run ? run.wall : 0), 0),
      spec: { frame: site.frame, thickness, start: 0, runs, range },
      reliefs: [],
    };
  }

  /**
   * The plan of a contour flange along `reads`: the profile turned into a
   * section in the frame of the edge it is drawn against — the edge of the
   * statement it starts on, square to its sketch, whatever its place among
   * them (picked edges are written as selectors in their own order) — and
   * laid along every edge, with the corners between them worked out as a
   * flange's.
   */
  static planAlong(
    model: SheetModel,
    reads: FlangeEdgeRead[],
    profile: { edges: Edge[]; plane: Plane },
    options: ContourEdgeOptions,
    unit: string,
  ): FlangePlan {
    const thickness = model.thickness;
    const normal = profile.plane.normal.normalize();
    const square = reads.filter(read => Math.abs(normal.dot(read.site.frame.along)) >= 1 - 1e-7); // unit: dimensionless
    if (square.length === 0) {
      throw new BuildError(
        "The profile's sketch is not square to the edge.",
        "Sketch on a plane normal to the edge, starting at the edge.",
      );
    }
    const onEdge = mmTol(1e-6);
    const startsOn = (point: Point) => square.find(read => EdgeOps.distancePointToEdge(point, read.edge) < onEdge);
    const pieces = ContourProfile.read(profile.edges, point => startsOn(point) !== undefined);
    const anchor = startsOn(pieces[0].from)!;
    const { runs } = ContourSection.runs(pieces, anchor.site.frame, { thickness, radius: options.radius, face: 'upper', attach: true, unit });
    const layouts = reads.map(read => ContourFlange.layoutOn(read.site, runs, thickness, options.placement, unit));
    return FlangeCorners.plan(model, reads, layouts, {
      gap: options.gap,
      relief: model.rules.relief,
      reliefSize: { depth: model.rules.reliefDepth, width: model.rules.reliefWidth },
      miter: options.miter,
      cornerRelief: options.cornerRelief,
    }, unit);
  }

  private buildAlongEdges(rules: ResolvedRules, context: BuildSceneObjectContext): void {
    const p = context.getProfiler();
    const unit = this.getAuthoredUnit();
    const thickness = rules.thickness;
    const resolved = p.record('Read the walls at the edges', () => Flange.readEdgesFor({
      feature: this,
      edges: this._edges,
      flip: false,
      planKey: ContourFlange.PLAN_KEY,
      names: ContourFlange.NAMES,
    }, rules, context));
    let plan: FlangePlan;
    if ('copied' in resolved) {
      plan = resolved.copied;
    } else {
      const plane = this.getSourcePlane();
      if (!plane) {
        throw new BuildError("contourFlange(): the profile has no plane.", "Draw the profile in a sketch.");
      }
      plan = p.record('Lay the contour flange out', () => ContourFlange.planAlong(
        resolved.model, resolved.reads, { edges: this.extrudable.getGeometries(), plane }, this.edgeOptions(rules), unit));
    }
    this.setState(ContourFlange.PLAN_KEY, plan);
    this.setWarnings('copied' in resolved ? [] : plan.warnings.map(warning => warning.replace(/^flange:/, `${ContourFlange.TOOL}:`)));
    if (!('copied' in resolved)) {
      plan.layouts.forEach((layout, at) => Flange.requireRoom(resolved.reads[at].found.wallFace, layout, unit));
    }

    const kFactor = this._kFactor ?? rules.kFactor;
    let walls: ReturnType<typeof Flange.buildWalls> = [];
    try {
      const placed = Flange.placeWalls(this, plan, resolved.owner, thickness, context, ContourFlange.NAMES);
      walls = placed.walls;
      this.stock = placed.stock;
      const record: SheetRecord = { walls: [], bends: [], rim: [] };
      const classified: ClassifiedFaces = { startFaces: [], endFaces: [], sideFaces: [], internalFaces: [], capFaces: [] };
      walls.forEach((built, at) => {
        // Along an edge the profile is the face the edge is on: the section's upper face, on the side that face is.
        ContourFlange.recordRuns(built.runs, plan.layouts[at].site.side, 'upper', kFactor, record, classified);
        const rim = [built.farEnd, ...built.rim];
        record.rim.push(...rim);
        classified.sideFaces.push(...rim);
      });
      this.keepTips(walls.map(built => built.farEnd), walls.map(built => built.runs[built.runs.length - 1]), 'upper');
      const joins = walls.flatMap(built => built.nearEnd);
      this.getSource()?.removeShapes(this);
      this.recordAndFuse(walls.map(built => built.solid), classified, record, rules, context);
      // The faces the sections started on are where they joined the wall: no bucket names them.
      joins.forEach(face => face.dispose());
      walls = [];
    } finally {
      this.stock = [];
      for (const built of walls) {
        Flange.disposeWall(built);
      }
    }
  }

  /**
   * Writes `runs` — one sweep's walls and bends — into `record`: the
   * section's upper faces on `upperSide`, each wall's two faces, each
   * bend's with its numbers. Each wall's face on `profileFace` — the face
   * the profile is — is a start face, the other an end face.
   */
  private static recordRuns(
    runs: BuiltRun[],
    upperSide: SheetSide,
    profileFace: 'upper' | 'lower',
    kFactor: number,
    record: SheetRecord,
    classified: ClassifiedFaces,
  ): void {
    const onSide = (upper: Face, lower: Face) => upperSide === 'a' ? { a: upper, b: lower } : { a: lower, b: upper };
    for (const built of runs) {
      if ('wall' in built.run) {
        record.walls.push(onSide(built.upper, built.lower));
        classified.startFaces.push(profileFace === 'upper' ? built.upper : built.lower);
        classified.endFaces.push(profileFace === 'upper' ? built.lower : built.upper);
        continue;
      }
      record.bends.push({
        ...onSide(built.upper, built.lower),
        radius: built.run.radius,
        angle: Math.abs(built.run.bend),
        kFactor,
        // A bend turning towards up has its upper face inside.
        insideOn: built.run.bend > 0 ? upperSide : FlangeGeometry.otherSide(upperSide),
      });
    }
  }

  /**
   * Keeps the faces of the far end, and the sheet's faces beside it — on
   * the profile's face, then on the other — so the end edges can be named
   * after the fuse.
   */
  private keepTips(farEnds: Face[], lastRuns: BuiltRun[], profileFace: 'upper' | 'lower'): void {
    const onProfile = profileFace === 'upper';
    this.setState(ContourFlange.TIP_KEY, farEnds);
    this.setState(ContourFlange.TIP_START_KEY, lastRuns.map(run => onProfile ? run.upper : run.lower));
    this.setState(ContourFlange.TIP_END_KEY, lastRuns.map(run => onProfile ? run.lower : run.upper));
  }

  /** Along edges, the contour flange joins the part its edges are on and nothing else. */
  override resolveFusionStock(sceneObjects: SceneObject[]): HeldSolid[] {
    if (this._edges.length === 0) {
      return super.resolveFusionStock(sceneObjects);
    }
    return this.getFusionScope() === 'none' ? [] : this.stock;
  }

  /** The far end follows the fuse with the record, then names the end edges. */
  protected override remapClassifiedBuckets(history: ShapeHistory, finalShapes: Shape[]): void {
    const remapper = new ClassifiedBucketRemapper(history, finalShapes);
    try {
      for (const key of [ContourFlange.TIP_KEY, ContourFlange.TIP_START_KEY, ContourFlange.TIP_END_KEY]) {
        this.setState(key, remapper.followFaces((this.getState(key) as Face[] | undefined) ?? []));
      }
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
   * The end edges are the two long edges of the profile's far end — where
   * a flange or a hem goes next — the one on the profile's side first. With
   * several edges, those on the profile's side come first, in the order of
   * the edges, then the others.
   */
  private nameEndEdges(): void {
    const faces = (key: string) => (this.getState(key) as Face[] | undefined) ?? [];
    const tipEdges = ClassifiedBuckets.edgesOfFaces(faces(ContourFlange.TIP_KEY));
    const bordering = (key: string): Edge[] => {
      const edges = ClassifiedBuckets.edgesOfFaces(faces(key));
      return tipEdges.filter(tip => edges.some(edge => edge.isSame(tip)));
    };
    const ends = [...bordering(ContourFlange.TIP_START_KEY), ...bordering(ContourFlange.TIP_END_KEY)];
    const starts = ((this.getState('start-edges') as Edge[] | undefined) ?? [])
      .filter(edge => !ends.some(end => end.isSame(edge)));
    const sides = ((this.getState('side-edges') as Edge[] | undefined) ?? [])
      .filter(edge => !ends.some(end => end.isSame(edge)));
    this.setState('end-edges', ends);
    this.setState('start-edges', starts);
    this.setState('side-edges', sides);
  }

  /** The plan along edges the contour flange worked out when it last built; undefined for one that starts a part or has not built. */
  builtPlan(): FlangePlan | undefined {
    return this.getState(ContourFlange.PLAN_KEY);
  }

  override getDependencies(): SceneObject[] {
    return [...new Set([...super.getDependencies(), ...this._edges])];
  }

  override createCopy(remap: Map<SceneObject, SceneObject>): SceneObject {
    const copy = new ContourFlange(
      this.remappedLookup(remap),
      this.remappedProfile(remap) as SceneObject,
      this._edges.map(edge => remap.get(edge) ?? edge),
    ).syncWith(this);
    copy._distance = this._distance;
    copy._distance2 = this._distance2;
    copy._side = this._side;
    copy._radius = this._radius;
    copy._kFactor = this._kFactor;
    copy._width = this._width;
    copy._offset = this._offset;
    copy._offsetFrom = this._offsetFrom;
    copy._inset = this._inset ? [...this._inset] : undefined;
    copy._miter = this._miter;
    copy._gap = this._gap;
    copy._cornerRelief = this._cornerRelief;
    return copy;
  }

  override compareTo(other: ContourFlange): boolean {
    return other instanceof ContourFlange
      && super.compareTo(other)
      && this._edges.length === other._edges.length
      && this._edges.every((edge, at) => edge.compareTo(other._edges[at]))
      && this._distance === other._distance
      && this._distance2 === other._distance2
      && this._side === other._side
      && this._radius === other._radius
      && this._kFactor === other._kFactor
      && this._width === other._width
      && this._offset === other._offset
      && this._offsetFrom === other._offsetFrom
      && JSON.stringify(this._inset) === JSON.stringify(other._inset)
      && this._miter === other._miter
      && this._gap === other._gap
      && this._cornerRelief === other._cornerRelief;
  }

  override getType(): string {
    return 'contour-flange';
  }

  /** "Contour Flange", as its timeline rows are named ("Contour Flange 1"). */
  override getDisplayType(): string {
    return 'Contour Flange';
  }

  serialize() {
    const built = this.builtPlan()?.layouts[0];
    return {
      extrudable: this.getSource()?.serialize(),
      edges: this._edges.map(edge => edge.serialize()),
      distance: this._distance ?? undefined,
      distance2: this._distance2 ?? undefined,
      symmetric: this._symmetric || undefined,
      side: this._side,
      radius: this._radius,
      kFactor: this._kFactor,
      width: this._width,
      offset: this._offset,
      offsetFrom: this._offsetFrom === 'end' ? 'end' : undefined,
      inset: this._inset,
      miter: this._miter ? undefined : false,
      gap: this._gap,
      cornerRelief: this._cornerRelief,
      edgeLength: built ? EdgeSpan.rounded(built.site.frame.length) : undefined,
      operationMode: this._operationMode !== 'add' ? this._operationMode : undefined,
      ...this.serializeRules(),
    };
  }
}
