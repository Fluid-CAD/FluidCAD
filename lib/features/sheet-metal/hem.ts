import { BuildError } from "../../common/build-error.js";
import { BuildSceneObjectContext, SceneObject } from "../../common/scene-object.js";
import type { Shape } from "../../common/shape.js";
import type { ShapeHistory } from "../../common/shape-history-tracker.js";
import type { IHem } from "../../core/interfaces.js";
import type { HeldSolid } from "../../helpers/live-solids.js";
import { EdgeSpan, type EdgePlacement, type TrimmedEdgeWall } from "../../oc/sheet-metal/edge-wall-ops.js";
import { HemSections, type HemPosition, type HemSection, type HemSize, type HemType } from "../../oc/sheet-metal/hem-section.js";
import type { BendReliefShape, BendReliefSize } from "../../oc/sheet-metal/relief-ops.js";
import { ClassifiedBucketRemapper, type FusedEdgeBuckets } from "../classified-buckets.js";
import type { ClassifiedFaces } from "../extrude-base.js";
import { EdgeSheet, SheetTips } from "./edge-sheet.js";
import { FlangeCorners, type FlangeEdgeRead, type FlangePlan } from "./flange-corners.js";
import { FlangeGeometry, type FlangeLayout, type FlangeSite, type ReliefWords } from "./flange-geometry.js";
import { Flange, type EdgeToolNames } from "./flange.js";
import type { RulesLookup } from "./rules-lookup.js";
import { SheetMetalRules, type ReliefSize, type ResolvedRules } from "./rules.js";
import { SheetMetalFeature } from "./sheet-metal-feature.js";
import type { SheetModel } from "./sheet-model.js";
import type { SheetRecord } from "./sheet-record.js";

/** What a hem statement asks for, every option resolved against the rules. */
export type HemOptions = {
  size: HemSize;
  position: HemPosition;
  kFactor: number;
  placement: EdgePlacement;
  relief: BendReliefShape;
  reliefSize: BendReliefSize;
  miter: boolean;
};

/**
 * `hem(length, edges)`: the border of a wall folded back on itself along
 * each of one or more straight edges — closed (flat against the wall, the
 * rules' minimal gap apart), open (a gap), teardrop (a rounder fold whose
 * flat comes back down to the wall) or rolled (a curl with no flat).
 *
 * A hem is a section swept along the edge exactly as a flange is: the
 * edges are read from the part's sheet model, the wall is trimmed back so
 * the fold stays inside the part (position inside), partial widths get
 * bend reliefs, and neighbouring edges are mitred with a corner relief —
 * the flange's build steps, shared through its static helpers and
 * {@link EdgeSheet}. Only the section is the hem's own
 * ({@link HemSections}). Its record — one bend per edge and, but for a
 * roll, the returning flat as a wall — is written from the runs that swept
 * each face.
 */
export class Hem extends SheetMetalFeature implements IHem {
  /** The statement's callee, which every refusal leads with. */
  static readonly TOOL = 'hem';

  /** How the hem is named in the refusals it shares with the flange. */
  static readonly NAMES: EdgeToolNames = {
    callee: 'hem',
    noun: 'hem',
    example: 'hem(8, base.endEdges(0)) or hem(8, [e1, e2])',
    curvedHint: 'A hem folds along a straight edge of a wall.',
    collisionHint: 'Shorten it, flip it, or fold it on another edge.',
    outside: '.position("outside")',
    closedCorner: 'closed corner reliefs in the rules (`.cornerRelief("closed")`)',
  };

  /** How a bend relief's refusals name the hem. */
  private static readonly RELIEF_WORDS: ReliefWords = { tool: 'hem', outside: '.position("outside")' };

  /** State key of the plan the hem worked out from its edges: what a copy rebuilds from. */
  private static readonly PLAN_KEY = 'hem-plan';

  /** The far end of each section and the faces beside it, whose edges the next hem or flange takes. */
  private static readonly TIPS = new SheetTips({ tip: 'hem-tip-faces', start: 'hem-tip-start', end: 'hem-tip-end' });

  private _type: HemType = 'closed';
  private _gap?: number;
  private _radius?: number;
  private _angle?: number;
  private _flip = false;
  private _position: HemPosition = 'inside';
  private _kFactor?: number;
  private _width?: number;
  private _offset?: number;
  private _offsetFrom?: 'start' | 'end';
  private _inset?: [number, number];
  private _relief?: BendReliefShape;
  private _reliefSize?: ReliefSize;
  private _miter = true;

  /** The solid the hem joins, as its trim left it: what its fuse runs against. */
  private stock: HeldSolid[] = [];

  constructor(lookup: RulesLookup, private readonly _length: number | null, private readonly _edges: SceneObject[]) {
    super(lookup);
  }

  protected callee(): string {
    return Hem.TOOL;
  }

  /** The statement's edge operands, in the order written: each may stand for one edge or several. */
  get edgeOperands(): readonly SceneObject[] {
    return this._edges;
  }

  type(type: HemType): this {
    this._type = type;
    return this;
  }

  gap(gap: number): this {
    this._gap = gap;
    return this;
  }

  radius(radius: number): this {
    this._radius = radius;
    return this;
  }

  angle(degrees: number): this {
    this._angle = degrees;
    return this;
  }

  flip(): this {
    this._flip = true;
    return this;
  }

  position(position: HemPosition): this {
    this._position = position;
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

  override validate(): void {
    super.validate();
    const tool = Hem.TOOL;
    const oneOf = <T extends string>(value: T, allowed: readonly T[], what: string, call: string) => {
      if (!allowed.includes(value)) {
        throw new BuildError(
          `${tool}: "${value}" is not a ${what}.`,
          `Use one of ${allowed.map(name => `"${name}"`).join(', ')}: ${call}("${allowed[0]}").`,
        );
      }
    };
    oneOf(this._type, HemSections.TYPES, 'type of hem', '.type');
    oneOf(this._position, HemSections.POSITIONS, 'position', '.position');
    if (this._relief !== undefined) {
      oneOf(this._relief, SheetMetalRules.BEND_RELIEFS, 'bend relief', '.relief');
    }
    if (this._offsetFrom !== undefined) {
      oneOf(this._offsetFrom, ['start', 'end'] as const, 'end of the edge', '.offset(10, ');
    }
    if (typeof this._miter !== 'boolean') {
      throw new BuildError(`${tool}: .miter() takes true or false; got ${String(this._miter)}.`, "Write .miter(false) for square ends.");
    }
    const rolled = this._type === 'rolled';
    if (rolled && this._length !== null) {
      throw new BuildError(
        `${tool}: a rolled hem takes no length.`,
        "Leave it out and give the roll's radius and angle: hem(edge).type(\"rolled\").radius(2).",
      );
    }
    if (!rolled && this._length === null) {
      throw new BuildError(`${tool}() needs a length.`, `Give it, e.g. hem(8, edge), or roll the edge: hem(edge).type("rolled").radius(2).`);
    }
    if (rolled && this._gap !== undefined) {
      throw new BuildError(`${tool}: .gap() does not apply to a rolled hem.`, "Take it out: a roll has no returning flat.");
    }
    if (this._radius !== undefined && (this._type === 'closed' || this._type === 'open')) {
      throw new BuildError(
        `${tool}: .radius() applies to a teardrop or a rolled hem.`,
        `Take it out: a ${this._type} hem folds round half its gap.`,
      );
    }
    if (this._angle !== undefined && !rolled) {
      throw new BuildError(`${tool}: .angle() applies to a rolled hem.`, "Take it out, or roll the edge: .type(\"rolled\").");
    }
    if (this._gap !== undefined && !(typeof this._gap === 'number' && this._gap > 0)) {
      throw new BuildError("The gap must be larger than 0.", "Give the distance between the wall and the returning flat, e.g. `.gap(0.5)`.");
    }
    if (this._kFactor !== undefined && !(this._kFactor >= 0 && this._kFactor <= 1)) {
      throw new BuildError(
        `${tool}: the K-factor must be between 0 and 1; got ${this._kFactor}.`,
        "0 puts the layer that keeps its length on the inside face of the bend, 1 on the outside face.",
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
    if (this.scopeObjects().length > 0) {
      throw new BuildError(`${tool}: .scope() does not apply.`, "Take it out: a hem joins the part its edge is on.");
    }
  }

  private placement(): EdgePlacement {
    return { width: this._width, offset: this._offset, from: this._offsetFrom, inset: this._inset };
  }

  /** The statement's options, with the rules' values where it gives none. */
  options(rules: ResolvedRules): HemOptions {
    return Hem.resolveOptions(rules, {
      type: this._type,
      length: this._length,
      gap: this._gap,
      radius: this._radius,
      angle: this._angle,
      position: this._position,
      kFactor: this._kFactor,
      placement: this.placement(),
      relief: this._relief,
      reliefSize: this._reliefSize,
      miter: this._miter,
    });
  }

  /**
   * The rules' values under what a statement states: the gap of a closed
   * or teardrop hem is the rules' minimal gap, an open hem's the thickness;
   * a teardrop's radius is the rules' bend radius; a roll turns 270°. A
   * rolled hem has no default radius.
   */
  static resolveOptions(
    rules: ResolvedRules,
    stated: {
      type: HemType; length: number | null; gap?: number; radius?: number; angle?: number;
      position: HemPosition; kFactor?: number; placement: EdgePlacement;
      relief?: BendReliefShape; reliefSize?: ReliefSize; miter: boolean;
    },
  ): HemOptions {
    const { type } = stated;
    return {
      size: {
        type,
        length: stated.length,
        gap: stated.gap ?? (type === 'open' ? rules.thickness : rules.gap),
        radius: stated.radius ?? (type === 'teardrop' ? rules.radius : null),
        angle: stated.angle ?? HemSections.DEFAULT_ROLL,
      },
      position: stated.position,
      kFactor: stated.kFactor ?? rules.kFactor,
      placement: stated.placement,
      relief: stated.relief ?? rules.relief,
      reliefSize: {
        depth: stated.reliefSize?.depth ?? rules.reliefDepth,
        width: stated.reliefSize?.width ?? rules.reliefWidth,
      },
      miter: stated.miter,
    };
  }

  /**
   * The layout of a hem along one edge: its section swept over the part of
   * the edge `options` leave, starting where its position puts the bend,
   * with a bend relief at each end of the bend that stops inside the wall.
   */
  static layoutOn(site: FlangeSite, section: HemSection, thickness: number, options: HemOptions, rules: ResolvedRules, unit: string): FlangeLayout {
    const range = EdgeSpan.resolve(site.frame.length, options.placement, { noun: 'hem', unit });
    const bendLine = HemSections.start(options.position, section.radius, thickness);
    return {
      site,
      range,
      bendLine,
      wallLength: section.flat,
      spec: { frame: site.frame, thickness, start: bendLine, runs: section.runs, range },
      reliefs: FlangeGeometry.reliefs(site.frame, range, bendLine, {
        relief: options.relief,
        reliefSize: options.reliefSize,
        gap: rules.gap,
      }, unit, Hem.RELIEF_WORDS),
    };
  }

  /**
   * The plan of a hem along `reads`: the one section the options ask for,
   * laid along every edge, with the corners between them worked out as a
   * flange's — mitred the rules' gap apart, their bends cut back where the
   * rules' corner relief takes them.
   */
  static planAlong(model: SheetModel, reads: FlangeEdgeRead[], options: HemOptions, rules: ResolvedRules, unit: string): FlangePlan {
    const thickness = model.thickness;
    const section = HemSections.section(options.size, thickness, unit);
    const layouts = reads.map(read => Hem.layoutOn(read.site, section, thickness, options, rules, unit));
    const plan = FlangeCorners.plan(model, reads, layouts, {
      gap: rules.gap,
      relief: options.relief,
      reliefSize: options.reliefSize,
      miter: options.miter,
      cornerRelief: rules.cornerRelief,
    }, unit);
    return { ...plan, warnings: plan.warnings.map(warning => warning.replace(/^flange:/, `${Hem.TOOL}:`)) };
  }

  build(context: BuildSceneObjectContext): void {
    const p = context.getProfiler();
    const rules = this.resolvedRules();
    const unit = this.getAuthoredUnit();
    const thickness = rules.thickness;
    const resolved = p.record('Read the walls at the edges', () => Flange.readEdgesFor({
      feature: this,
      edges: this._edges,
      flip: this._flip,
      planKey: Hem.PLAN_KEY,
      names: Hem.NAMES,
    }, rules, context));
    const options = this.options(rules);
    const plan = 'copied' in resolved
      ? resolved.copied
      : p.record('Lay the hem out', () => Hem.planAlong(resolved.model, resolved.reads, options, rules, unit));
    this.setState(Hem.PLAN_KEY, plan);
    this.setWarnings('copied' in resolved ? [] : plan.warnings);
    if (!('copied' in resolved)) {
      plan.layouts.forEach((layout, at) => Flange.requireRoom(resolved.reads[at].found.wallFace, layout, unit, Hem.NAMES));
    }

    let walls: TrimmedEdgeWall[] = [];
    try {
      const placed = Flange.placeWalls(this, plan, resolved.owner, thickness, context, Hem.NAMES);
      walls = placed.walls;
      this.stock = placed.stock;
      const record: SheetRecord = { walls: [], bends: [], rim: [] };
      const classified: ClassifiedFaces = { startFaces: [], endFaces: [], sideFaces: [], internalFaces: [], capFaces: [] };
      walls.forEach((built, at) => {
        // The fold turns towards up: its inside, and the returning flat's face towards the wall, are the section's upper faces.
        EdgeSheet.recordRuns(built.runs, plan.layouts[at].site.side, 'upper', options.kFactor, record, classified);
        const rim = [built.farEnd, ...built.rim];
        record.rim.push(...rim);
        classified.sideFaces.push(...rim);
      });
      Hem.TIPS.keep(this, walls.map(built => built.farEnd), walls.map(built => built.runs[built.runs.length - 1]), 'upper');
      const joins = walls.flatMap(built => built.nearEnd);
      this.recordAndFuse(walls.map(built => built.solid), classified, record, rules, context);
      // The faces the sections started on are where they joined the wall: no bucket names them.
      joins.forEach(face => face.dispose());
      walls = [];
    } finally {
      this.stock = [];
      // A hem refused before it reached the model leaves nothing behind.
      walls.forEach(Flange.disposeWall);
    }
  }

  /** The hem joins the part its edges are on and nothing else. */
  override resolveFusionStock(sceneObjects: SceneObject[]): HeldSolid[] {
    return this.getFusionScope() === 'none' ? [] : this.stock;
  }

  /** The far end follows the fuse with the record, then names the end edges. */
  protected override remapClassifiedBuckets(history: ShapeHistory, finalShapes: Shape[]): void {
    const remapper = new ClassifiedBucketRemapper(history, finalShapes);
    try {
      Hem.TIPS.follow(this, remapper);
    } finally {
      remapper.dispose();
    }
    super.remapClassifiedBuckets(history, finalShapes);
    Hem.TIPS.nameEndEdges(this);
  }

  protected override classifyExtrudeEdges(remapped?: FusedEdgeBuckets): void {
    super.classifyExtrudeEdges(remapped);
    Hem.TIPS.nameEndEdges(this);
  }

  /** The plan the hem worked out when it last built; undefined for one that has not built. */
  builtPlan(): FlangePlan | undefined {
    return this.getState(Hem.PLAN_KEY);
  }

  override getDependencies(): SceneObject[] {
    return [...new Set([...super.getDependencies(), ...this._edges])];
  }

  override createCopy(remap: Map<SceneObject, SceneObject>): SceneObject {
    const copy = new Hem(this.remappedLookup(remap), this._length, this._edges.map(edge => remap.get(edge) ?? edge)).syncWith(this);
    copy._type = this._type;
    copy._gap = this._gap;
    copy._radius = this._radius;
    copy._angle = this._angle;
    copy._flip = this._flip;
    copy._position = this._position;
    copy._kFactor = this._kFactor;
    copy._width = this._width;
    copy._offset = this._offset;
    copy._offsetFrom = this._offsetFrom;
    copy._inset = this._inset ? [...this._inset] : undefined;
    copy._relief = this._relief;
    copy._reliefSize = this._reliefSize ? { ...this._reliefSize } : undefined;
    copy._miter = this._miter;
    return copy;
  }

  override compareTo(other: Hem): boolean {
    return other instanceof Hem
      && super.compareTo(other)
      && this._edges.length === other._edges.length
      && this._edges.every((edge, at) => edge.compareTo(other._edges[at]))
      && this._length === other._length
      && this._type === other._type
      && this._gap === other._gap
      && this._radius === other._radius
      && this._angle === other._angle
      && this._flip === other._flip
      && this._position === other._position
      && this._kFactor === other._kFactor
      && this._width === other._width
      && this._offset === other._offset
      && this._offsetFrom === other._offsetFrom
      && JSON.stringify(this._inset) === JSON.stringify(other._inset)
      && this._relief === other._relief
      && JSON.stringify(this._reliefSize) === JSON.stringify(other._reliefSize)
      && this._miter === other._miter;
  }

  override getType(): string {
    return 'hem';
  }

  serialize() {
    const built = this.builtPlan()?.layouts[0];
    return {
      edges: this._edges.map(edge => edge.serialize()),
      length: this._length ?? undefined,
      type: this._type !== 'closed' ? this._type : undefined,
      gap: this._gap,
      radius: this._radius,
      angle: this._angle,
      flip: this._flip || undefined,
      position: this._position !== 'inside' ? this._position : undefined,
      kFactor: this._kFactor,
      width: this._width,
      offset: this._offset,
      offsetFrom: this._offsetFrom === 'end' ? 'end' : undefined,
      inset: this._inset,
      relief: this._relief,
      reliefSize: this._reliefSize,
      miter: this._miter ? undefined : false,
      edgeLength: built ? EdgeSpan.rounded(built.site.frame.length) : undefined,
      operationMode: this._operationMode !== 'add' ? this._operationMode : undefined,
      ...this.serializeRules(),
    };
  }
}
