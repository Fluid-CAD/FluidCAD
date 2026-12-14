import { BuildError } from "../../common/build-error.js";
import type { Edge } from "../../common/edge.js";
import type { Face } from "../../common/face.js";
import { BuildSceneObjectContext, SceneObject } from "../../common/scene-object.js";
import type { Shape } from "../../common/shape.js";
import type { ShapeHistory } from "../../common/shape-history-tracker.js";
import type { ILoftedFlange } from "../../core/interfaces.js";
import type { Extrudable } from "../../helpers/types.js";
import type { Plane } from "../../math/plane.js";
import { Point, type PointLike } from "../../math/point.js";
import { convertLength, type LengthUnit } from "../../units/units.js";
import { LoftPlan, type LoftLayout, type LoftProfile } from "../../oc/sheet-metal/loft-plan.js";
import { LoftProfiles } from "../../oc/sheet-metal/loft-profile.js";
import { LoftNoFlatError, LoftSkin, type BuiltLoft, type LoftFrame, type LoftShapes } from "../../oc/sheet-metal/loft-skin.js";
import { ClassifiedBucketRemapper, ClassifiedBuckets, type FusedEdgeBuckets } from "../classified-buckets.js";
import type { ClassifiedFaces } from "../extrude-base.js";
import type { RulesLookup } from "./rules-lookup.js";
import type { ResolvedRules } from "./rules.js";
import { SheetMetalFeature } from "./sheet-metal-feature.js";
import { SheetRecords, type SheetRecord } from "./sheet-record.js";
import { Tab } from "./tab.js";

/** Which side of the profiles the sheet's thickness goes to. */
export type LoftSide = 'outside' | 'inside' | 'center';

/** The options of a lofted flange, every one resolved to a value. */
export type LoftOptions = {
  facets: number | null;
  tolerance: number;
  rolled: boolean;
  side: LoftSide;
  /** A point of the first profile (the nearest one on it is taken); null for the default place. */
  rip: Point | null;
};

/** A lofted flange laid out: what the build and the preview both make their solid from. */
export type LoftedLayout = { layout: LoftLayout; frame: LoftFrame; offsetA: number; offsetB: number; radius: number; shapes: LoftShapes | null };

/**
 * `loftedFlange(a, b)`: a sheet metal transition between two sketch
 * profiles on parallel planes — a square-to-round, a cone, a hopper. The
 * sheet touches both profiles along straight lines: every straight side is
 * a flat wall, every curved region is cut into flat facets with a bend of
 * the rules' radius between each two (`.facets()`, `.tolerance()`), or kept
 * smooth where it is a cone or a cylinder (`.rolled()`). A sharp corner
 * facing a corner is one bend; one facing a curve is rounded by the bend
 * radius, and the facets fan out from it. Closed profiles are split at the
 * rip (`.rip()`), by the rules' gap, so the part unfolds.
 *
 * The record is written from the layout: each facet a wall, each line two
 * facets meet on a bend, each smooth region a bend on its cone or cylinder.
 */
export class LoftedFlange extends SheetMetalFeature implements ILoftedFlange {
  static readonly TOOL = 'loftedFlange';
  static readonly SIDES: readonly LoftSide[] = ['outside', 'inside', 'center'];
  /** The most a facet stands off the curve it replaces, when the statement gives neither a count nor a tolerance (mm). */
  static readonly DEFAULT_TOLERANCE_MM = 0.1;
  /**
   * How much wider than the bend radius a sharp corner facing a curve may
   * be rounded, tried in turn until every facet fanning out from it keeps
   * {@link FLAT_SHARE} of itself flat.
   */
  private static readonly CORNER_SCALES = [1, 1.15, 1.3, 1.5, 1.75, 2, 2.5, 3, 4];
  private static readonly FLAT_SHARE = 0.2;

  /** State keys of the narrow faces along each profile, whose long edges are the start and the end edges. */
  private static readonly START_RIM = 'lofted-flange-start-rim';
  private static readonly END_RIM = 'lofted-flange-end-rim';
  /** State key of where the sheet was split, for the dialog's marker. */
  private static readonly RIP_KEY = 'lofted-flange-rip';

  private _facets?: number;
  private _tolerance?: number;
  private _rolled = false;
  private _side?: LoftSide;
  private _rip?: PointLike;
  private _kFactor?: number;

  constructor(lookup: RulesLookup, first: SceneObject, second: SceneObject) {
    super(lookup, [first, second]);
  }

  protected callee(): string {
    return LoftedFlange.TOOL;
  }

  facets(count: number): this {
    this._facets = count;
    return this;
  }

  tolerance(tolerance: number): this {
    this._tolerance = tolerance;
    return this;
  }

  rolled(on = true): this {
    this._rolled = on;
    return this;
  }

  rip(point: PointLike): this {
    this._rip = point;
    return this;
  }

  side(side: LoftSide): this {
    this._side = side;
    return this;
  }

  kFactor(kFactor: number): this {
    this._kFactor = kFactor;
    return this;
  }

  override validate(): void {
    super.validate();
    const tool = LoftedFlange.TOOL;
    if (this._facets !== undefined && !(Number.isInteger(this._facets) && this._facets >= 1)) {
      throw new BuildError(`${tool}: the number of facets must be a whole number of 1 or more; got ${this._facets}.`, "Give the bends each curve is made with, e.g. `.facets(12)`.");
    }
    if (this._tolerance !== undefined && !(typeof this._tolerance === 'number' && this._tolerance > 0)) {
      throw new BuildError(`${tool}: the tolerance must be greater than 0; got ${this._tolerance}.`, "Give the most a facet may stand off its curve, e.g. `.tolerance(0.2)`.");
    }
    if (this._facets !== undefined && this._tolerance !== undefined) {
      throw new BuildError(`${tool}: .facets() is given together with .tolerance().`, "Keep one: a number of bends per curve, or how far a facet may stand off it.");
    }
    if (typeof this._rolled !== 'boolean') {
      throw new BuildError(`${tool}: .rolled() takes true or false; got ${String(this._rolled)}.`, "Write .rolled() for smooth cones and cylinders.");
    }
    if (this._side !== undefined && !LoftedFlange.SIDES.includes(this._side)) {
      throw new BuildError(
        `${tool}: "${this._side}" is not a side of the profiles.`,
        `Use one of ${LoftedFlange.SIDES.map(name => `"${name}"`).join(', ')}: .side("inside").`,
      );
    }
    if (this._rip !== undefined && LoftedFlange.pointOf(this._rip) === null) {
      throw new BuildError(`${tool}: .rip() takes a point of the first profile.`, "Give its coordinates, e.g. `.rip([50, 0, 0])`.");
    }
    if (this._kFactor !== undefined && !(this._kFactor >= 0 && this._kFactor <= 1)) {
      throw new BuildError(
        `${tool}: the K-factor must be between 0 and 1; got ${this._kFactor}.`,
        "0 puts the layer that keeps its length on the inside face of the bend, 1 on the outside face.",
      );
    }
    if (this.isRegionPicking()) {
      throw new BuildError(`${tool}: .region() does not apply.`, "Take it out: the profiles are taken whole.");
    }
    if (this.scopeObjects().length > 0) {
      throw new BuildError(`${tool}: .scope() does not apply.`, "Take it out: a lofted flange joins the bodies it touches.");
    }
    if (this._symmetric) {
      throw new BuildError(`${tool}: .symmetric() does not apply.`, 'Use .side("center") to put half the thickness on each side of the profiles.');
    }
  }

  private static pointOf(value: unknown): Point | null {
    if (value instanceof Point) {
      return value;
    }
    const numbers = Array.isArray(value)
      ? value
      : value && typeof value === 'object' && 'x' in value && 'y' in value && 'z' in value
        ? [(value as { x: unknown }).x, (value as { y: unknown }).y, (value as { z: unknown }).z]
        : null;
    return numbers && numbers.length === 3 && numbers.every(n => typeof n === 'number' && Number.isFinite(n))
      ? new Point(numbers[0] as number, numbers[1] as number, numbers[2] as number)
      : null;
  }

  /** The default tolerance in `unit`. */
  static defaultTolerance(unit: LengthUnit): number {
    return convertLength(LoftedFlange.DEFAULT_TOLERANCE_MM, 'mm', unit);
  }

  /** The statement's options, with the defaults where it gives none. */
  options(): LoftOptions {
    return {
      facets: this._facets ?? null,
      tolerance: this._tolerance ?? LoftedFlange.defaultTolerance(this.getAuthoredUnit()),
      rolled: this._rolled,
      side: this._side ?? 'outside',
      rip: this._rip === undefined ? null : LoftedFlange.pointOf(this._rip),
    };
  }

  /**
   * The layout of a lofted flange between two profiles read on their
   * planes: the one place the build and the preview work it out.
   */
  static layoutOf(
    first: { edges: Edge[]; plane: Plane },
    second: { edges: Edge[]; plane: Plane },
    options: LoftOptions,
    rules: { thickness: number; radius: number; gap: number },
    unit: string,
  ): LoftedLayout {
    const plane = first.plane;
    const normal = plane.normal.normalize();
    if (Math.abs(Math.abs(normal.dot(second.plane.normal.normalize())) - 1) > 1e-9) {
      throw new BuildError(
        "The profiles' planes must be parallel.",
        "Draw the second profile on a plane offset from the first one's: plane(\"xy\", { offset: 80 }).",
      );
    }
    const height = plane.origin.vectorTo(second.plane.origin).dot(normal);
    if (Math.abs(height) < 1e-6) {
      throw new BuildError("The profiles must be on different planes.", "Draw the second profile on a plane offset from the first one's.");
    }
    // A right-handed frame on the first profile's plane, whatever the plane's own axes (a mirrored copy's are left-handed).
    const x = plane.xDirection.normalize();
    const frame: LoftFrame = { origin: plane.origin, x, y: normal.cross(x).normalize(), z: normal };
    const local = (point: Point) => {
      const offset = frame.origin.vectorTo(point);
      return { x: offset.dot(frame.x), y: offset.dot(frame.y) };
    };
    const a: LoftProfile = LoftProfiles.read(first.edges, local);
    const b: LoftProfile = LoftProfiles.read(second.edges, local);
    const t = rules.thickness;
    // Side A is the profiles' own face; for the middle, the face inside a closed profile.
    const [offsetA, offsetB] = options.side === 'outside' ? [0, t] : options.side === 'inside' ? [0, -t] : [-t / 2, t / 2];
    const [least, most] = [Math.min(offsetA, offsetB), Math.max(offsetA, offsetB)];
    const ripLocal = options.rip ? local(options.rip) : null;
    const bendRadius = (sign: 1 | -1) => sign > 0 ? rules.radius - least : rules.radius + most;
    // A sharp corner facing a curve is rounded by the bend radius, or by as much more as its bends need to keep a flat between them.
    let fits: LoftedLayout | null = null;
    let refusal: unknown = null;
    for (const scale of LoftedFlange.CORNER_SCALES) {
      const layout = LoftPlan.layout(a, b, {
        height,
        facets: options.facets,
        tolerance: options.tolerance,
        rolled: options.rolled,
        gap: rules.gap,
        rip: ripLocal ? { x: ripLocal.x, y: ripLocal.y } : null,
        bendRadius,
        cornerRadius: sign => bendRadius(sign) * scale,
        unit,
      });
      const laid: LoftedLayout = { layout, frame, offsetA, offsetB, radius: rules.radius, shapes: null };
      try {
        laid.shapes = LoftSkin.shapes(laid);
      } catch (error) {
        if (!(error instanceof LoftNoFlatError)) {
          throw error;
        }
        refusal ??= error;
        continue;
      }
      fits ??= laid;
      if (laid.shapes.share >= LoftedFlange.FLAT_SHARE || !layout.rounded) {
        return laid;
      }
    }
    if (!fits) {
      throw refusal;
    }
    return fits;
  }

  /** The two profiles as the statement gives them; anything that is no sketch is refused. */
  private profiles(): [Extrudable, Extrudable] {
    const sources = this.getSources();
    const sketches = sources.map(source => Tab.sketchOf(source));
    if (sources.length !== 2 || sketches.some(sketch => !sketch)) {
      throw new BuildError(
        "loftedFlange() takes two sketches.",
        "Draw each profile in a sketch of its own, on two parallel planes, and pass both: loftedFlange(a, b).",
      );
    }
    return [sources[0] as unknown as Extrudable, sources[1] as unknown as Extrudable];
  }

  /** The rip point as the build reads it: a copy made by a repeat takes its original's, moved with it. */
  private builtOptions(context: BuildSceneObjectContext): LoftOptions {
    const options = this.options();
    const transform = this.getCloneSource() ? context.getTransform() : null;
    return options.rip && transform ? { ...options, rip: transform.transformPoint(options.rip) } : options;
  }

  build(context: BuildSceneObjectContext): void {
    const p = context.getProfiler();
    const rules = this.resolvedRules();
    const [first, second] = this.profiles();
    const laid = p.record('Lay the transition out', () => LoftedFlange.layoutOf(
      { edges: first.getGeometries(), plane: first.getPlane() },
      { edges: second.getGeometries(), plane: second.getPlane() },
      this.builtOptions(context),
      rules,
      this.getAuthoredUnit(),
    ));
    this.setWarnings(laid.layout.warnings);
    const rip = laid.layout.rip;
    this.setState(LoftedFlange.RIP_KEY, rip
      ? laid.frame.origin.add(laid.frame.x.multiply(rip.x)).add(laid.frame.y.multiply(rip.y))
      : null);
    const built = p.record('Build walls and bends', () => LoftSkin.build(laid, laid.shapes ?? undefined));
    const { record, classified } = LoftedFlange.recordOf(built, this._kFactor ?? rules.kFactor);
    this.setState(LoftedFlange.START_RIM, built.startRim);
    this.setState(LoftedFlange.END_RIM, built.endRim);
    for (const source of this.getSources()) {
      source.removeShapes(this);
    }
    this.recordAndFuse([built.solid], classified, record, rules, context);
  }

  /** The record of a built transition: side A the profiles' face (the inner one for the middle). */
  static recordOf(built: BuiltLoft, kFactor: number): { record: SheetRecord; classified: ClassifiedFaces } {
    const record: SheetRecord = { walls: [], bends: [], rim: [...built.startRim, ...built.endRim, ...built.ends] };
    const classified: ClassifiedFaces = { startFaces: [], endFaces: [], sideFaces: [...record.rim], internalFaces: [], capFaces: [] };
    for (const region of built.regions) {
      if (region.kind === 'wall') {
        record.walls.push({ a: region.a, b: region.b });
        classified.startFaces.push(region.a);
        classified.endFaces.push(region.b);
        continue;
      }
      record.bends.push({
        a: region.a, b: region.b, radius: region.radius, angle: region.angle, kFactor, insideOn: region.insideOn,
        ...(region.conical ? { conical: true } : {}),
      });
    }
    return { record, classified };
  }

  /** Where the sheet was split when the statement last built, in the model; null for open profiles or before a build. */
  builtRip(): Point | null {
    return (this.getState(LoftedFlange.RIP_KEY) as Point | null | undefined) ?? null;
  }

  /** The narrow faces along the profiles follow the fuse with the record, then name the start and end edges. */
  protected override remapClassifiedBuckets(history: ShapeHistory, finalShapes: Shape[]): void {
    const remapper = new ClassifiedBucketRemapper(history, finalShapes);
    try {
      for (const key of [LoftedFlange.START_RIM, LoftedFlange.END_RIM]) {
        this.setState(key, remapper.followFaces((this.getState(key) as Face[] | undefined) ?? []));
      }
    } finally {
      remapper.dispose();
    }
    super.remapClassifiedBuckets(history, finalShapes);
    this.nameEdges();
  }

  protected override classifyExtrudeEdges(remapped?: FusedEdgeBuckets): void {
    super.classifyExtrudeEdges(remapped);
    this.nameEdges();
  }

  /**
   * The start edges are the sheet's long edges along the first profile —
   * those of the profiles' face in the order the profile runs, then the
   * other face's; the end edges those along the second. The rest are side
   * edges.
   */
  private nameEdges(): void {
    const faces = (key: string) => (this.getState(key) as Face[] | undefined) ?? [];
    const skinA = ClassifiedBuckets.edgesOfFaces([...faces('start-faces'), ...this.skin('a')]);
    const skinB = ClassifiedBuckets.edgesOfFaces([...faces('end-faces'), ...this.skin('b')]);
    const along = (key: string): Edge[] => {
      const rim = ClassifiedBuckets.edgesOfFaces(faces(key));
      const on = (skin: Edge[]) => rim.filter(edge => skin.some(other => other.isSame(edge)));
      return [...on(skinA), ...on(skinB)];
    };
    const starts = along(LoftedFlange.START_RIM);
    const ends = along(LoftedFlange.END_RIM);
    const named = [...starts, ...ends];
    const rest = ['start-edges', 'end-edges', 'side-edges']
      .flatMap(key => (this.getState(key) as Edge[] | undefined) ?? [])
      .filter(edge => !named.some(other => other.isSame(edge)));
    this.setState('start-edges', starts);
    this.setState('end-edges', ends);
    this.setState('side-edges', rest.filter((edge, at) => rest.findIndex(other => other.isSame(edge)) === at));
  }

  /** The bend faces on one side of the sheet, from the record. */
  private skin(side: 'a' | 'b'): Face[] {
    const record = SheetRecords.read(this);
    return record ? record.bends.flatMap(bend => bend[side]) : [];
  }

  override createCopy(remap: Map<SceneObject, SceneObject>): SceneObject {
    const [first, second] = this.getSources().map(source => remap.get(source) ?? source);
    const copy = new LoftedFlange(this.remappedLookup(remap), first, second).syncWith(this);
    copy._facets = this._facets;
    copy._tolerance = this._tolerance;
    copy._rolled = this._rolled;
    copy._side = this._side;
    copy._rip = this._rip;
    copy._kFactor = this._kFactor;
    return copy;
  }

  override compareTo(other: LoftedFlange): boolean {
    return other instanceof LoftedFlange
      && super.compareTo(other)
      && this._facets === other._facets
      && this._tolerance === other._tolerance
      && this._rolled === other._rolled
      && this._side === other._side
      && JSON.stringify(LoftedFlange.pointOf(this._rip)) === JSON.stringify(LoftedFlange.pointOf(other._rip))
      && this._kFactor === other._kFactor;
  }

  override getType(): string {
    return 'lofted-flange';
  }

  /** "Lofted Flange", as its timeline rows are named ("Lofted Flange 1"). */
  override getDisplayType(): string {
    return 'Lofted Flange';
  }

  serialize() {
    const [first, second] = this.getSources();
    const rip = this._rip === undefined ? null : LoftedFlange.pointOf(this._rip);
    const builtRip = this.builtRip();
    return {
      extrudable: first?.serialize(),
      second: second?.serialize(),
      facets: this._facets,
      tolerance: this._tolerance,
      rolled: this._rolled || undefined,
      side: this._side,
      rip: rip ? [rip.x, rip.y, rip.z] : undefined,
      builtRip: builtRip ? [builtRip.x, builtRip.y, builtRip.z] : undefined,
      kFactor: this._kFactor,
      operationMode: this._operationMode !== 'add' ? this._operationMode : undefined,
      ...this.serializeRules(),
    };
  }
}
