import { BuildSceneObjectContext, SceneObject } from "../common/scene-object.js";
import { BuildError } from "../common/build-error.js";
import { Operands } from "../common/operands.js";
import type { BodyShape } from "../common/body-shape.js";
import type { Edge } from "../common/edge.js";
import type { Face } from "../common/face.js";
import { Sheet } from "../common/sheet.js";
import type { Vertex } from "../common/vertex.js";
import { IFill } from "../core/interfaces.js";
import { CurveOperand, type CurveLoop } from "../helpers/curve-operand.js";
import { FaceOperand } from "../helpers/face-operand.js";
import type { HeldBody } from "../helpers/live-solids.js";
import type { Point } from "../math/point.js";
import { FaceOps } from "../oc/face-ops.js";
import { FillOps, type FillBoundaryEdge, type FillOrder, type FillResult } from "../oc/fill-ops.js";
import { KernelTraps } from "../oc/kernel-traps.js";
import { ShapeOps } from "../oc/shape-ops.js";
import { SheetOps } from "../oc/sheet-ops.js";
import { TracedSewing } from "../oc/traced-sewing.js";
import { mmTol } from "../units/tolerance.js";
import { AnchoredLazyVertex } from "./anchored-vertex.js";
import { LazyVertex } from "./lazy-vertex.js";
import { PointResolver } from "./point-resolver.js";
import { SurfaceObject, type SurfaceBuild, type SurfaceJoin } from "./surface-object.js";

/** How a fill meets the faces beside its boundary: position, tangent or curvature. */
export type FillContinuity = 'g0' | FillOrder;

/** The values `.continuity()` takes. */
const CONTINUITIES: readonly FillContinuity[] = ['g0', 'g1', 'g2'];

/** What a fill passes through besides its boundary. */
export type FillGuides = { guidePoints: Point[]; guideCurves: Edge[] };

/**
 * What a fill is made from once its operands are read: the same for the
 * build, which reads them off the scene, and for the preview, which reads
 * them off a dialog's picks.
 */
export type FillInput = FillGuides & {
  /** The boundary: one closed loop of its source edges (`CurveOperand.loopEdges`). */
  loop: CurveLoop;
  continuity: FillContinuity;
  /** The bodies whose faces lie beside the boundary's edges. */
  bodies: readonly BodyShape[];
  /**
   * The faces `.adjacent()` lists, null where it is left out: one list per
   * thing listed — a face on its own, or the faces of a surface or a solid
   * given whole, of which one beside the boundary is enough.
   */
  adjacent: readonly (readonly Face[])[] | null;
};

/**
 * A fill's surface, what there is to tell about it though it built, and
 * how far its edges may stand off its boundary — the gap a sewing to the
 * surfaces along the boundary closes: the build tolerance, the gaps the
 * boundary's ends were joined across, and how far the fit missed it.
 */
export type FillOutcome = { sheet: Sheet; warnings: string[]; tolerance: number };

/**
 * `fill(...boundary)`: a surface of one face inside a closed loop of edges
 * and curves — a cap on an opening, a patch between curves no sweep or
 * loft describes, a flat face inside a closed sketch.
 *
 * `.continuity()` says how it meets the faces beside its boundary:
 * position (the default), tangent or curvature. One level holds for every
 * edge that is matched to a face; `.adjacent()` chooses which are:
 *
 * | Boundary edge | No `.adjacent()` | With `.adjacent(faces)` |
 * |---|---|---|
 * | a rim edge of a surface (one face beside it) | matched to that face | matched if the face is listed |
 * | an edge of a solid (two faces beside it) | position only, with a warning | matched to the listed one of the two; both listed is refused |
 * | a free curve (a sketch, a curve object) | position only | position only |
 *
 * `.guides()` gives points and curves the surface passes through.
 * A loop that lies in a plane, with no face to match and no guide, is
 * filled with that plane exactly.
 *
 * The fill joins every surface with a rim edge in its boundary: it is
 * sewn into them along their rims (`SurfaceObject`'s join), one body —
 * still a surface while it has a rim, a solid once none is left (the last
 * end of a tube, the opened top of a box). Each surface leaves its holder
 * for that body, and the fill holds it; a variable naming the surface
 * reaches it. An edge between two faces of a surface, an edge of a solid
 * and a free curve join nothing, and the result is never fused with a
 * solid it touches. `.new()` keeps the fill a surface of its own, joined
 * to nothing; so does a boundary with no rim edge in it.
 * Where its boundary runs along a surface's rim, it faces as the faces
 * beside it do (`FillOps.continuing`), whatever order the rim came in;
 * elsewhere its side follows the boundary's walk.
 *
 * Apart from the surfaces it joins, the boundary and the guides are read,
 * not used up: a sketch or a curve leaves the screen and stays readable,
 * an edge of a solid leaves the solid as it is.
 */
export class Fill extends SurfaceObject implements IFill {
  /** The statement's callee, which every refusal and warning leads with. */
  static readonly TOOL = 'fill';

  /** How a refusal names what `.adjacent()` was given. */
  static readonly ADJACENT = `${Fill.TOOL}: .adjacent()`;

  /** What the refusal of a fill the sewing leaves apart from a surface suggests instead. */
  private static readonly APART_HINT = `Use .new() to keep the fill a surface of its own.`;

  /** The largest angle, in radians, a fill may stand off a face it is to be tangent to before the row says so: the kernel's own. */
  private static readonly TANGENT_TOLERANCE = 0.01;

  /**
   * The largest difference of curvature a fill may have from a face it is
   * to match before the row says so, as the angle, in radians, that
   * difference turns through over the size of the boundary: the
   * difference times that size, so the same shape answers the same at any
   * scale and in any unit.
   */
  private static readonly CURVATURE_TOLERANCE = 0.05;

  private _continuity: FillContinuity = 'g0';
  private _adjacent: SceneObject[] = [];
  private _guides: SceneObject[] = [];

  constructor(private boundary: SceneObject[]) {
    super();
  }

  /** The boundary's pieces, in the order given. */
  get boundaryOperands(): readonly SceneObject[] {
    return this.boundary;
  }

  /** What `.adjacent()` lists, in the order given; none where it is left out. */
  get adjacentOperands(): readonly SceneObject[] {
    return this._adjacent;
  }

  /** What `.guides()` lists, in the order given. */
  get guideOperands(): readonly SceneObject[] {
    return this._guides;
  }

  continuity(value: FillContinuity): this {
    if (!CONTINUITIES.includes(value)) {
      throw new Error(`${Fill.TOOL}: .continuity() takes 'g0', 'g1' or 'g2'.`);
    }
    this._continuity = value;
    return this;
  }

  adjacent(...faces: (SceneObject | SceneObject[])[]): this {
    this._adjacent = this.adoptAll('adjacent', faces, `faces: a face selection, or a surface or a solid for all of its faces`);
    return this;
  }

  guides(...guides: (SceneObject | SceneObject[])[]): this {
    this._guides = this.adoptAll('guides', guides, `points and curves: a vertex, a sketch, a curve or a selection of edges`);
    return this;
  }

  /** The operands a chained method was given, lists flattened, each taken as an argument is; anything else is refused where the statement is written. */
  private adoptAll(method: string, given: readonly unknown[], takes: string): SceneObject[] {
    const operands = given.flat();
    if (!operands.every(operand => operand instanceof SceneObject)) {
      throw new Error(`${Fill.TOOL}: .${method}() takes ${takes}.`);
    }
    return (operands as SceneObject[]).map(operand => this.adoptOperand(operand));
  }

  /**
   * The fill's surface and, unless `.new()` keeps it apart, the surfaces
   * whose rim its boundary runs along, which the build sews it into.
   */
  protected buildSheets(context: BuildSceneObjectContext): SurfaceBuild {
    const scope = this.operandScope(context);
    const held = FaceOperand.bodiesIn(scope);
    const loop = CurveOperand.loopEdges(this.boundary, Fill.TOOL);
    const { sheet, warnings, tolerance } = Fill.sheetOf({
      loop,
      continuity: this._continuity,
      bodies: held.map(({ body }) => body as BodyShape),
      adjacent: this._adjacent.length > 0
        ? this._adjacent.flatMap(operand => Fill.listed(operand, FaceOperand.faces(operand, scope, Fill.ADJACENT).map(found => found.face)))
        : null,
      ...Fill.guidesOf(this._guides),
    });
    this.setWarnings(warnings);
    return { sheets: [sheet], join: this._operationMode === 'new' ? undefined : Fill.joinOf(loop, held, tolerance) };
  }

  /**
   * The surfaces a fill of `loop` joins: each surface among `held` with a
   * rim edge in the boundary — one face of it beside the edge — with those
   * edges, each surface once, in the order `held` gives them. An edge
   * between two faces of a surface, an edge of a solid and a free curve
   * join nothing. Undefined where nothing is joined. `tolerance` is the
   * fill's ({@link FillOutcome}).
   */
  static joinOf(loop: CurveLoop, held: readonly HeldBody[], tolerance: number): SurfaceJoin | undefined {
    const surfaces = held.flatMap(({ body, holder }) => {
      if (!(body instanceof Sheet)) {
        return [];
      }
      const along = loop.steps.map(({ edge }) => edge).filter(edge => body.isBoundaryEdge(edge.getShape()));
      return along.length > 0 ? [{ sheet: body, holder, along }] : [];
    });
    return surfaces.length > 0 ? { surfaces, tolerance, hint: Fill.APART_HINT } : undefined;
  }

  /**
   * The refusal the build would give of joining `outcome`'s surface to the
   * surfaces whose rim `loop` runs along ({@link joinOf}), read from the
   * same sewing the build makes — for the preview, which draws the fill's
   * face alone. Null where the join holds, or nothing is joined. What the
   * sewing made is freed.
   */
  static refusalOfJoining(outcome: FillOutcome, loop: CurveLoop, held: readonly HeldBody[]): BuildError | null {
    const join = Fill.joinOf(loop, held, outcome.tolerance);
    if (!join) {
      return null;
    }
    try {
      TracedSewing.release(SurfaceObject.joined([outcome.sheet], join, Fill.TOOL));
      return null;
    } catch (error) {
      if (KernelTraps.isTrap(error)) {
        throw error;
      }
      // The sheet and solid validations throw plain errors: the build's row
      // shows their message, and so does the preview.
      return error instanceof BuildError ? error : new BuildError(error instanceof Error ? error.message : String(error));
    }
  }

  /**
   * The faces one operand of `.adjacent()` stands for, as the fill counts
   * what was listed: each face of a selection on its own, the faces of a
   * surface or a solid given whole as one.
   */
  static listed(operand: SceneObject, faces: Face[]): Face[][] {
    return operand.isSelection() || operand.isLazy() ? faces.map(face => [face]) : [faces];
  }

  /** How a refusal names guide `index` of the guides: `fill: guide 2`. */
  static guideLabel(index: number): string {
    return `${Fill.TOOL}: guide ${index + 1}`;
  }

  /**
   * The guides as the fill takes them: a vertex or a sketch point as the
   * point it names, anything else as the curves it holds (`CurveOperand`),
   * which refuses a face or a body in the guide's name.
   */
  static guidesOf(guides: readonly SceneObject[]): FillGuides {
    const read: FillGuides = { guidePoints: [], guideCurves: [] };
    guides.forEach((guide, i) => Fill.readGuide(guide, i, read));
    return read;
  }

  /** Reads guide `index` into `read`, as {@link guidesOf} reads each. */
  static readGuide(guide: SceneObject, index: number, read: FillGuides): void {
    if (guide instanceof LazyVertex) {
      // A vertex taken on a selection that matches nothing has no point to read.
      read.guidePoints.push(Fill.attempt(() => PointResolver.toWorld(guide), () => new BuildError(
        `${Fill.guideLabel(index)} names no point.`,
        `Check what the point is taken on: a selection that matches nothing has no start or end.`,
      )));
      return;
    }
    const shapes = guide.getShapes();
    if (shapes.length > 0 && shapes.every(shape => shape.isVertex())) {
      read.guidePoints.push(...(shapes as Vertex[]).map(vertex => vertex.toPoint()));
    } else {
      read.guideCurves.push(...CurveOperand.edges(guide, Fill.guideLabel(index)));
    }
  }

  /**
   * The fill of `input`: each edge of the boundary given the face it is to
   * be continuous with, the surface fitted (`FillOps.fill`), and what the
   * fit missed told as warnings. A boundary the kernel cannot fit, or fits
   * with a face that is not sound, is refused with what went wrong.
   */
  static sheetOf(input: FillInput): FillOutcome {
    const warnings: string[] = [];
    const edges = Fill.matched(input, warnings);
    const corner = Fill.corner(edges);
    if (corner) {
      // Asked anyway, the kernel either finds nothing or a surface blown out
      // round the corners: the end of a 40 × 20 box held to its four walls
      // rose 42 over its rim, dipped 2 under it and bulged 4 past the walls.
      throw new BuildError(
        `${Fill.TOOL}: the faces beside the boundary meet at an angle at ${CurveOperand.formatPoint(corner)}: one surface cannot be tangent to both.`,
        `Use position continuity, leave one of them out of .adjacent(), or round the corner first (a fillet on the edge between the two faces).`,
      );
    }
    const result = Fill.attempt(
      () => FillOps.fill({ edges, tolerance: input.loop.tolerance, guidePoints: input.guidePoints, guideCurves: input.guideCurves }),
      detail => {
        // A loop that crosses itself bounds no surface: say that, where the
        // kernel only reports the face it made of it as unsound.
        const crossing = FillOps.crossing({ edges, tolerance: input.loop.tolerance });
        return crossing
          ? new BuildError(
            `${Fill.TOOL}: the boundary crosses itself at ${CurveOperand.formatPoint(crossing)}: no surface is bounded by it.`,
            `Redraw the boundary so that no two of its curves cross or touch away from their ends.`,
          )
          : new BuildError(
            `${Fill.TOOL}: could not fit a surface to this boundary (${detail}).`,
            `Try position continuity, fewer guides, or split the boundary into simpler patches.`,
          );
      },
    );
    // Facing as the faces round the opening do, whichever order its edges came in.
    const face = FillOps.continuing(result.face, input.loop.steps.flatMap(({ edge }) => {
      const beside = Fill.facesBeside(edge, input.bodies);
      return beside.length === 1 ? [{ edge, neighbour: beside[0] }] : [];
    }));
    try {
      warnings.push(...Fill.missed(result, input.loop));
      const tolerance = Math.max(SheetOps.SEWING_TOLERANCE, input.loop.tolerance, result.positionError);
      return { sheet: SheetOps.fromFace(face), warnings, tolerance };
    } finally {
      face.dispose();
    }
  }

  /**
   * The boundary's edges, each with the face it is to be continuous with
   * (see the table on the class): the one face beside a rim edge, or the
   * listed one of the faces beside an edge of a solid. An edge between two
   * faces that is left at position is told, numbered by its place in the
   * boundary's walk; both of its faces listed is refused.
   */
  private static matched(input: FillInput, warnings: string[]): FillBoundaryEdge[] {
    const { loop, continuity, adjacent } = input;
    if (continuity === 'g0') {
      if (adjacent) {
        warnings.push(`${Fill.TOOL}: .adjacent() has no effect with position continuity.`);
      }
      return loop.steps;
    }
    const reached = new Set<readonly Face[]>();
    const edges = loop.steps.map((step, i) => {
      const beside = Fill.facesBeside(step.edge, input.bodies);
      const candidates = adjacent ? beside.filter(face => {
        const lists = adjacent.filter(list => list.some(listed => listed.isSame(face)));
        lists.forEach(list => reached.add(list));
        return lists.length > 0;
      }) : beside;
      if (adjacent && candidates.length > 1) {
        throw new BuildError(
          `${Fill.TOOL}: both faces beside edge ${i + 1} are in .adjacent(); list the one to be continuous with.`,
          `An edge of a solid lies between two faces: the fill can continue only one of them.`,
        );
      }
      if (candidates.length === 1) {
        return { ...step, support: { face: candidates[0], order: continuity } };
      }
      if (beside.length > 1) {
        warnings.push(`${Fill.TOOL}: edge ${i + 1} lies between two faces and was matched by position only; list one of them in .adjacent().`);
      }
      return step;
    });
    const stray = adjacent ? adjacent.length - reached.size : 0;
    if (stray > 0) {
      warnings.push(stray === 1
        ? `${Fill.TOOL}: a face in .adjacent() is not beside the boundary.`
        : `${Fill.TOOL}: ${stray} faces in .adjacent() are not beside the boundary.`);
    }
    return edges;
  }

  /**
   * Where two faces the fill is to continue meet at an angle at a corner
   * of the boundary, the first such corner in the boundary's walk: two
   * edges in a row, each matched to a face, whose faces' normals differ
   * where the edges meet. No one surface is tangent to both there — the
   * end of a square tube held to its four walls. Null where there is none.
   */
  private static corner(edges: readonly FillBoundaryEdge[]): Point | null {
    if (edges.length < 2) {
      return null;
    }
    for (const [i, step] of edges.entries()) {
      const next = edges[(i + 1) % edges.length];
      if (!step.support || !next.support || step.support.face.isSame(next.support.face)) {
        continue;
      }
      // Where the walk leaves one edge and enters the next, along each edge's own curve.
      const leaving = FaceOps.outwardNormalOnEdge(step.support.face, step.edge, step.forward ? 1 : 0);
      const entering = FaceOps.outwardNormalOnEdge(next.support.face, next.edge, next.forward ? 0 : 1);
      if (leaving && entering && leaving.cross(entering).length() > Math.sin(Fill.TANGENT_TOLERANCE)) {
        return step.forward ? step.edge.getLastPoint() : step.edge.getFirstPoint();
      }
    }
    return null;
  }

  /** The faces of the bodies that `edge` bounds, each once: none for a free curve, one for a rim edge, two for an edge of a solid. */
  private static facesBeside(edge: Edge, bodies: readonly BodyShape[]): Face[] {
    return [...new Set(bodies.flatMap(body => body.getFacesOfEdge(edge)))];
  }

  /**
   * What a fill that built did not reach, one warning each: its boundary
   * by more than the build tolerance; its guides by more than the
   * boundary's ends were joined within; the tangent, or the curvature, of
   * the faces it was matched to.
   */
  private static missed(result: FillResult, loop: CurveLoop): string[] {
    const warnings: string[] = [];
    // unit: the gap a later feature can still close along a shared edge.
    if (result.positionError > mmTol(1e-3)) {
      warnings.push(`${Fill.TOOL}: the surface is up to ${Fill.rounded(result.positionError)} away from its boundary.`);
    }
    if (result.guideError !== undefined && result.guideError > loop.tolerance) {
      warnings.push(`${Fill.TOOL}: the surface passes up to ${Fill.rounded(result.guideError)} from its guides.`);
    }
    if (result.tangentError !== undefined && result.tangentError > Fill.TANGENT_TOLERANCE) {
      warnings.push(`${Fill.TOOL}: the surface is up to ${Fill.rounded(result.tangentError * 180 / Math.PI)}° off tangent to its adjacent faces.`);
    }
    if (result.curvatureError !== undefined && result.curvatureError * Fill.sizeOf(loop) > Fill.CURVATURE_TOLERANCE) {
      warnings.push(`${Fill.TOOL}: the surface does not match the curvature of its adjacent faces.`);
    }
    return warnings;
  }

  /** The size of a boundary: the diagonal of the box round its edges. */
  private static sizeOf(loop: CurveLoop): number {
    const boxes = loop.steps.map(step => ShapeOps.getBoundingBox(step.edge));
    const span = (min: 'minX' | 'minY' | 'minZ', max: 'maxX' | 'maxY' | 'maxZ') =>
      Math.max(...boxes.map(box => box[max])) - Math.min(...boxes.map(box => box[min]));
    return Math.hypot(span('minX', 'maxX'), span('minY', 'maxY'), span('minZ', 'maxZ'));
  }

  /** A measured error as a warning says it: two significant digits, however small. */
  private static rounded(value: number): string {
    return String(+value.toPrecision(2));
  }

  /**
   * What the statement read is left standing. A sketch or a curve of the
   * boundary or of the guides leaves the screen and stays readable; an
   * edge of a body is that body's still, and the highlight of the
   * selection that named it leaves the display. A guide point anchored on
   * a selection takes that selection with it, as any tool takes an anchor.
   * The faces of `.adjacent()` stay as they are, a selection's highlight
   * gone.
   */
  protected override consumeOperands(): void {
    for (const operand of [...this.boundary, ...this._guides]) {
      if (operand instanceof AnchoredLazyVertex) {
        operand.consumeFor(this);
      } else {
        operand.removeShapesFromDisplay(this);
      }
    }
    this.releaseFaceOperands(this._adjacent);
  }

  override getType(): string {
    return 'fill';
  }

  override getDependencies(): SceneObject[] {
    return Operands.all(this.boundary, this._adjacent, this._guides);
  }

  override createCopy(remap: Map<SceneObject, SceneObject>): SceneObject {
    const copy = new Fill(Operands.remap(this.boundary, remap));
    copy._continuity = this._continuity;
    copy._adjacent = Operands.remap(this._adjacent, remap);
    copy._guides = Operands.remap(this._guides, remap);
    if (this._operationMode === 'new') {
      copy.new();
    }
    return copy;
  }

  override compareTo(other: SceneObject): boolean {
    return other instanceof Fill && super.compareTo(other)
      && this._continuity === other._continuity
      && Operands.same(this.boundary, other.boundary)
      && Operands.same(this._adjacent, other._adjacent)
      && Operands.same(this._guides, other._guides);
  }

  serialize() {
    return {
      boundary: Operands.serialize(this.boundary),
      continuity: this._continuity,
      adjacent: Operands.serialize(this._adjacent),
      guides: Operands.serialize(this._guides),
      ...(this._operationMode === 'new' ? { operationMode: 'new' as const } : {}),
    };
  }
}
