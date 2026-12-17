import type {
  BRepAlgoAPI_Splitter, BRepTools_History, TopAbs_ShapeEnum, TopoDS_Edge, TopoDS_Face, TopoDS_Shape,
} from "ocjs-fluidcad";
import { getOC } from "../init.js";
import { Convert } from "../convert.js";
import { Explorer } from "../explorer.js";
import { FaceOps } from "../face-ops.js";
import { ShapeOps } from "../shape-ops.js";
import { BooleanOps } from "../boolean-ops.js";
import { BooleanBuilders } from "../boolean-builders.js";
import { ShapeProps } from "../props.js";
import { ShapeInterference } from "../shape-interference.js";
import { ThickenOps } from "../thicken-ops.js";
import { requireValidSolid } from "../solid-validation.js";
import { DirectFaces } from "../direct-faces.js";
import { BendMath } from "./bend-math.js";
import { BendZone, type BendFrame } from "./bend-zone.js";
import { BuildError } from "../../common/build-error.js";
import { Face } from "../../common/face.js";
import { Solid } from "../../common/solid.js";
import { ShapeFactory } from "../../common/shape-factory.js";
import { Matrix4 } from "../../math/matrix4.js";
import { Point } from "../../math/point.js";
import type { Vector3d } from "../../math/vector3d.js";
import { mmTol, mmTol3 } from "../../units/tolerance.js";

/** Where the bend sits on its line: centred on it, or starting at it on the fixed side, or ending at it on the moving side. */
export type FoldAlign = 'center' | 'start' | 'end';

/** Which side of the line stays where it is: the larger one, or the other. */
export type FoldKeep = 'larger' | 'other';

/** What a face of the solid is to the fold: a face of the wall the line is on (on the line's side or the other), a narrow face, or anything else. */
export type FoldFaceKind = 'line-side' | 'other-side' | 'rim' | 'bend' | 'other-wall';

/** A side of a fold, for the points a caller asks about: the side that stays, the bend's strip, the side that moves, or none of them. */
export type FoldSide = 'fixed' | 'strip' | 'moving' | 'none';

/**
 * A bend whose strip is not flat material of its wall under the alignment
 * chosen: it leaves the wall or runs into a bend. When another alignment's
 * strip passes the same test, the message names it — in code words
 * (`.align("start")`), and {@link forDialog} in the dialog's ("alignment
 * Start"); when none does, it says what the bend needs and how to make room.
 */
export class StripRefusal extends BuildError {
  constructor(
    /** The strip's width with its unit, "4.555 mm". */
    readonly needs: string,
    /** The alignment whose strip fits, or null when none does. */
    readonly fits: FoldAlign | null,
  ) {
    super(
      StripRefusal.say(needs, fits ? `.align("${fits}")` : null),
      fits ? undefined : "Move the line away from the edge or the bend next to it, or use a smaller radius.",
    );
  }

  /** The message as the Bend dialog shows it: the alignment named as its tab reads. */
  get forDialog(): string {
    return StripRefusal.say(this.needs, this.fits ? `alignment ${this.fits[0].toUpperCase()}${this.fits.slice(1)}` : null);
  }

  private static say(needs: string, use: string | null): string {
    const head = `There is not enough flat material around the line for this bend (needs ${needs})`;
    return use ? `${head}: use ${use}.` : `${head}.`;
  }
}

/** One fold of one wall of a solid along a straight line drawn on it. */
export type FoldSpec = {
  /** The face of the solid the line lies on: one face of the wall, as the solid holds it. */
  face: Face;
  /** The line, two points on the face's plane. It is carried across the face's outline both ways. */
  from: Point;
  to: Point;
  thickness: number;
  /** The inside radius of the bend. */
  radius: number;
  kFactor: number;
  /** Degrees, more than 0 and less than 180. */
  angle: number;
  /** Fold away from the face the line lies on instead of towards it. */
  flip: boolean;
  keep: FoldKeep;
  align: FoldAlign;
  /** What each face of the solid is (the sheet model's answer, carried by the caller). */
  kindOf: (face: TopoDS_Face) => FoldFaceKind;
  /** Points whose side of the fold the caller wants to know (other lines of the same statement). */
  probes?: readonly Point[];
  /** The authored unit, for the numbers in the refusals. */
  unit: string;
  /** What the refusals call the line: "bend line" unless given ("jog line"). */
  lineName?: string;
};

/** Where one fold put the bend and how it moved the far side. */
export type FoldPlacement = {
  /** The bend's axis and the line it starts on, turning right-handed through the angle. */
  frame: BendFrame;
  /** The move of the side that moves. */
  move: Matrix4;
  /** On the face, in its plane: the middle of the line as carried across the wall. */
  middle: Point;
  /** Along the line, unit. */
  along: Vector3d;
  /** In the face's plane, square to the line, from the side that stays towards the side that moves. */
  towardsMoving: Vector3d;
  /** The face's outward normal. */
  normal: Vector3d;
  /** How long the line is, carried across the wall. */
  length: number;
  /** Where the bend's strip starts and ends, measured from the line along `towardsMoving`. */
  strip: [number, number];
};

/** A fold made: the new solid, what became of the old one's faces and edges, and the faces it made. */
export type FoldResult = FoldPlacement & {
  solid: Solid;
  /** From the input solid to `solid`. The caller deletes it. */
  history: BRepTools_History;
  /** The bend's faces on the line's side of the sheet, and on the other side: one each, more where a cut-out runs across the strip. */
  bendOnLineSide: Face[];
  bendOnOtherSide: Face[];
  /** The bend's narrow faces: its two ends, and the walls of the holes it carries. */
  bendRim: Face[];
  /** Every face of `solid` the side that moved became. */
  moved: Face[];
  /** Every face of `solid` the side that stayed became — a narrow face the join merged across the bend among them. */
  stayed: Face[];
  /** Per probe, its side of the fold. */
  probeSides: FoldSide[];
};

/** The pieces of a fold before they are joined: what a preview shows. The caller disposes them. */
export type FoldPreview = FoldPlacement & {
  /** The bend, as solids: one, more where a cut-out runs across the strip. */
  bends: Solid[];
  /** The side that moves, moved. */
  moved: Solid;
};

/** A piece of a split, with which caps it has and which way they look. */
export type SplitPiece = { raw: TopoDS_Shape; caps: { tool: number; outward: number }[] };

/** A strip test passed: the split, its fixed and moving pieces and its strips read; released by the caller. */
type StripCut = {
  run: SplitRun;
  fixed: SplitPiece;
  moving: SplitPiece;
  strips: StripFaces[];
  release(): void;
};

/** What one splitter made, kept alive until the caller is done reading it. */
export type SplitRun = {
  splitter: BRepAlgoAPI_Splitter;
  pieces: SplitPiece[];
  release(): void;
  /** Which tool made `face` (a cap), or −1. */
  capTool(face: TopoDS_Shape): number;
  /** What the splitter made of a face of the input: its pieces, itself, or nothing. */
  imagesOf(face: TopoDS_Shape): TopoDS_Shape[];
};

/** The fold laid out and its pieces made, before they are joined. */
type FoldPlan = FoldPlacement & {
  /** The strip, folded into a bend: one solid per piece of strip. */
  bends: Solid[];
  bendOnLineSide: TopoDS_Face[];
  bendOnOtherSide: TopoDS_Face[];
  /** What became of each face and edge of the input in the pieces kept: split, moved, folded. */
  history: BRepTools_History;
  fixed: Solid;
  moved: Solid;
  /** The moved piece's faces as the move made them. */
  movedFaces: TopoDS_Shape[];
  bendRim: TopoDS_Face[];
  probeSides: FoldSide[];
  /** Frees what the plan made, but `keep`. */
  release(keep?: readonly object[]): void;
};

/**
 * Folds part of a sheet metal solid about a straight line drawn on one of
 * its walls — the piece of body that moves, with its history. The pieces:
 *
 * 1. **Sides.** The solid is split across the wall at the line (a cut one
 *    sheet thick, along the line carried to the wall's outline) to tell its
 *    two sides apart and weigh them: by default the larger side stays.
 * 2. **Strip.** The bend is as wide in the flat as its allowance; two cuts
 *    square to the wall bound that strip where the alignment puts it. The
 *    solid is split again by them into the side that stays, the strip and
 *    the side that moves. Each piece is told by the caps the cuts made in it
 *    and which way they look — the splitter's own history, nothing searched.
 * 3. **Bend.** The strip's face on the line's side is wrapped onto the
 *    bend's cylinder ({@link BendZone.fold}, which carries the holes in it)
 *    and thickened through the sheet.
 * 4. **Move.** The side that moves is turned about the bend's axis by the
 *    angle, shifted back by the strip's width first, so it meets the bend.
 * 5. **Join** the side that stays, the bend and the moved side.
 *
 * The history runs from the input to the result: the split, then each face
 * and edge of the moved side to its moved image, the strip's two faces to
 * the bend's two faces, the strip's narrow faces to the bend's, then the
 * join. A face picked on the moved side before the fold therefore resolves
 * to its moved image after it.
 *
 * What a face of the solid is — the wall's own, a narrow face, a bend,
 * another wall — is the caller's answer (`kindOf`, from the sheet model):
 * the fold reads no face's shape to decide it.
 */
export class FoldOps {
  /** Splitter fuzzy value: the one the feature booleans use. */
  static get FUZZY(): number {
    return mmTol(1e-4);
  }

  /** The fold, joined: the new solid and its history. Refusals are `BuildError`s. */
  static fold(solid: Solid, spec: FoldSpec): FoldResult {
    const plan = FoldOps.plan(solid, spec);
    let fused: ReturnType<typeof BooleanOps.fuse> | null = null;
    try {
      FoldOps.refuseCollision(plan);
      fused = BooleanOps.fuse([plan.fixed, ...plan.bends, plan.moved]);
      const solids = fused.result.filter(shape => shape.isSolid()) as Solid[];
      if (solids.length !== 1 || fused.result.length !== 1) {
        fused.result.forEach(shape => shape.dispose());
        throw new BuildError("The folded side runs into the part.", "Change the angle, flip the bend, or keep the other side.");
      }
      const result = solids[0];
      try {
        requireValidSolid(result.getShape(), "bend result", 1);
      } catch {
        result.dispose();
        throw new BuildError("The bend could not be made here.", "Move the line, or change the radius or the angle.");
      }
      const joined = FoldOps.historyOf(fused.maker, [plan.fixed, ...plan.bends, plan.moved].map(piece => piece.getShape()));
      plan.history.Merge(joined);
      joined.delete();
      const images = (raw: TopoDS_Shape): Face[] => FoldOps.imagesIn(result, raw, fused!.maker);
      const out: FoldResult = {
        frame: plan.frame,
        move: plan.move,
        middle: plan.middle,
        along: plan.along,
        towardsMoving: plan.towardsMoving,
        normal: plan.normal,
        length: plan.length,
        strip: plan.strip,
        solid: result,
        history: plan.history,
        bendOnLineSide: FoldOps.unique(plan.bendOnLineSide.flatMap(images)),
        bendOnOtherSide: FoldOps.unique(plan.bendOnOtherSide.flatMap(images)),
        bendRim: FoldOps.unique(plan.bendRim.flatMap(images)),
        moved: FoldOps.unique(plan.movedFaces.flatMap(images)),
        stayed: FoldOps.unique(plan.fixed.getFaces().flatMap(face => images(face.getShape()))),
        probeSides: plan.probeSides,
      };
      plan.history = null as unknown as BRepTools_History;
      return out;
    } finally {
      fused?.dispose();
      if (plan.history) {
        plan.history.delete();
      }
      plan.release();
    }
  }

  /** The fold's pieces, not joined: the bend and the moved side, for a preview. */
  static preview(solid: Solid, spec: FoldSpec): FoldPreview {
    const plan = FoldOps.plan(solid, spec);
    try {
      const out: FoldPreview = {
        frame: plan.frame,
        move: plan.move,
        middle: plan.middle,
        along: plan.along,
        towardsMoving: plan.towardsMoving,
        normal: plan.normal,
        length: plan.length,
        strip: plan.strip,
        bends: plan.bends,
        moved: plan.moved,
      };
      return out;
    } finally {
      plan.history.delete();
      plan.release([...plan.bends, plan.moved]);
    }
  }

  /**
   * Where a fold of `spec` goes, without making it: the line carried across
   * the face and the sides weighed, for a preview that marks the side that
   * stays before anything is built.
   */
  static place(solid: Solid, spec: FoldSpec): FoldPlacement {
    const line = FoldOps.lineOn(spec, solid);
    const towardsMoving = FoldOps.movingDirection(solid, spec, line);
    return FoldOps.placement(spec, line, towardsMoving);
  }

  /**
   * What `history` made of `raw`: its images, or `raw` itself when the
   * history leaves it alone. The caller deletes the shapes returned.
   */
  static imagesThrough(history: BRepTools_History, raw: TopoDS_Shape): TopoDS_Shape[] {
    const images = ShapeOps.shapeListToArray(history.Modified(raw));
    if (images.length > 0) {
      return images;
    }
    return history.IsRemoved(raw) ? [] : [raw.Oriented(raw.Orientation())];
  }

  // --- the plan ---------------------------------------------------------

  private static plan(solid: Solid, spec: FoldSpec): FoldPlan {
    const oc = getOC();
    const line = FoldOps.lineOn(spec, solid);
    const towardsMoving = FoldOps.movingDirection(solid, spec, line);
    const placement = FoldOps.placement(spec, line, towardsMoving);
    const cutOrRefusal = FoldOps.cutStrip(solid, spec, line, towardsMoving, placement.strip);
    if (cutOrRefusal === 'across') {
      throw FoldOps.notAcross(spec.lineName);
    }
    if (cutOrRefusal === 'needs') {
      throw FoldOps.notEnough(solid, spec, line, towardsMoving, placement.strip);
    }
    const cut = cutOrRefusal;
    const run = cut.run;
    const owned: { dispose(): void }[] = [];
    const history = new oc.BRepTools_History();
    let kept = false;
    try {
      // The history runs in steps, each merged onto the last: what the split
      // made of the input; then what the fold and the move made of the pieces.
      const splitHistory = run.splitter.History() as BRepTools_History;
      history.Merge(splitHistory);
      splitHistory.delete();
      const stepHistory = new oc.BRepTools_History();
      owned.push({ dispose: () => stepHistory.delete() });

      const fixed = Solid.fromTopoDSSolid(Explorer.toSolid(cut.fixed.raw));
      owned.push(fixed);
      const moving = cut.moving.raw;

      // The strip, folded.
      const frame = placement.frame;
      const bends: Solid[] = [];
      const onLine: TopoDS_Face[] = [];
      const onOther: TopoDS_Face[] = [];
      const bendRim: TopoDS_Face[] = [];
      for (const read of cut.strips) {
        const folded = FoldOps.foldStrip(read, frame, Matrix4.identity(), spec, stepHistory);
        bends.push(folded.bend);
        owned.push(folded.bend);
        onLine.push(...folded.onLine);
        onOther.push(...folded.onOther);
        bendRim.push(...folded.rim);
      }

      // The side that moves, moved, every face, edge and vertex recorded.
      const { moved, faces: movedFaces } = FoldOps.moveRecorded(moving, placement.move, stepHistory);
      owned.push(moved);
      history.Merge(stepHistory);

      // Which side each probe lies on.
      const probeSides = (spec.probes ?? []).map(point => FoldOps.sideOf(point, cut.fixed.raw, cut.strips.map(strip => strip.piece), moving));

      kept = true;
      const toRelease = owned;
      return {
        ...placement,
        bends,
        bendOnLineSide: onLine,
        bendOnOtherSide: onOther,
        history,
        fixed,
        moved,
        movedFaces,
        bendRim,
        probeSides,
        release: (keep: readonly object[] = []) => {
          for (const shape of toRelease) {
            if (!keep.includes(shape)) {
              shape.dispose();
            }
          }
          onLine.forEach(face => face.delete());
          onOther.forEach(face => face.delete());
          bendRim.forEach(face => face.delete());
          movedFaces.forEach(face => face.delete());
          cut.release();
        },
      };
    } finally {
      if (!kept) {
        owned.forEach(shape => shape.dispose());
        history.delete();
        cut.release();
      }
    }
  }

  /**
   * One piece of strip folded into its bend: its face on the line's side
   * wrapped onto the bend's cylinder ({@link BendZone.fold}; `placement`
   * puts the flat strip where the frame's development lies, as `fold`
   * takes it) and thickened through the sheet, on direct faces. What the
   * strip's faces and edges became is merged onto `history`. The bend's
   * faces on the line's side and on the other, and its narrow faces, are
   * copies the caller deletes; the bend solid is the caller's.
   */
  static foldStrip(
    read: StripFaces,
    frame: BendFrame,
    placement: Matrix4,
    spec: Pick<FoldSpec, 'radius' | 'kFactor' | 'thickness' | 'flip'>,
    history: BRepTools_History,
  ): { bend: Solid; onLine: TopoDS_Face[]; onOther: TopoDS_Face[]; rim: TopoDS_Face[] } {
    const oc = getOC();
    const developed = spec.radius + spec.kFactor * spec.thickness;
    const lineSideInside = !spec.flip;
    const lineSideRadius = lineSideInside ? spec.radius : spec.radius + spec.thickness;
    const tracked: [TopoDS_Edge, TopoDS_Edge][] = [];
    const lineSideFace = Face.fromTopoDSFace(oc.TopoDS.Face(read.lineSide));
    let folded: Face;
    try {
      folded = BendZone.fold(lineSideFace, frame, developed, placement, lineSideRadius,
        (source, image) => tracked.push([source, image]));
    } finally {
      lineSideFace.dispose();
    }
    let thick: Solid[];
    try {
      thick = ThickenOps.simpleSolids(folded.getShape(), -spec.thickness, "bend");
    } catch {
      folded.dispose();
      tracked.forEach(([a, b]) => { a.delete(); b.delete(); });
      throw new BuildError("The bend could not be made here.", "Move the line, or change the radius or the angle.");
    }
    if (thick.length !== 1) {
      thick.forEach(piece => piece.dispose());
      folded.dispose();
      tracked.forEach(([a, b]) => { a.delete(); b.delete(); });
      throw new BuildError("The bend could not be made here.", "Move the line, or change the radius or the angle.");
    }
    const local = new oc.BRepTools_History();
    let made = thick[0];
    const onLine: TopoDS_Face[] = [];
    const onOther: TopoDS_Face[] = [];
    const rim: TopoDS_Face[] = [];
    try {
      FoldOps.recordStrip(local, made, folded, read, tracked, onLine, onOther, rim);
      // The inside face is wrapped onto a left-handed cylinder; the bend goes into the join on direct ones, as every body does.
      const direct = FoldOps.direct(made, local);
      if (direct) {
        made.dispose();
        made = direct.solid;
        for (const list of [onLine, onOther, rim]) {
          list.forEach((face, at) => { list[at] = direct.image(face); face.delete(); });
        }
        direct.release();
      }
      history.Merge(local);
    } catch (error) {
      made.dispose();
      Explorer.deleteAll([...onLine, ...onOther, ...rim]);
      throw error;
    } finally {
      local.delete();
      folded.dispose();
      tracked.forEach(([a, b]) => { a.delete(); b.delete(); });
    }
    return { bend: made, onLine, onOther, rim };
  }

  /**
   * The strip test, as the fold makes it: the two cuts square to the wall
   * at `strip` (from the line, towards the side that moves), the solid
   * split by them, and its pieces read — one fixed piece, one moving piece,
   * and strips between them made of the wall's own faces only, each a clean
   * band from one cut to the other. 'across' when the cuts do not part the
   * solid in two sides; 'needs' when the strip is not flat material of the
   * wall: it leaves the wall or runs into a bend. Otherwise the cut, which
   * the caller releases.
   */
  private static cutStrip(
    solid: Solid,
    spec: FoldSpec,
    line: FoldLine,
    towardsMoving: Vector3d,
    strip: [number, number],
  ): StripCut | 'across' | 'needs' {
    const oc = getOC();
    const spans = strip.map(offset => FoldOps.spanAt(spec.face, line, towardsMoving, offset));
    if (spans.some(span => span === null)) {
      return 'needs';
    }
    const tools = strip.map((offset, at) => FoldOps.cut(spec, line, towardsMoving, offset, spans[at]!));
    let run: SplitRun | null = null;
    const faces: TopoDS_Face[] = [];
    let kept = false;
    try {
      run = FoldOps.split(solid.getShape(), tools);
      const fixedPieces = run.pieces.filter(piece => FoldOps.capsOf(piece, 0, 1) && !FoldOps.capsOf(piece, 1, -1));
      const movingPieces = run.pieces.filter(piece => FoldOps.capsOf(piece, 1, -1) && !FoldOps.capsOf(piece, 0, 1));
      const strips = run.pieces.filter(piece => FoldOps.capsOf(piece, 0, -1) && FoldOps.capsOf(piece, 1, 1));
      if (run.pieces.some(piece => FoldOps.capsOf(piece, 0, 1) && FoldOps.capsOf(piece, 1, -1))
        || fixedPieces.length !== 1 || movingPieces.length !== 1) {
        return 'across';
      }
      if (strips.length === 0 || strips.length + 2 !== run.pieces.length) {
        return 'needs';
      }
      // What each face of a strip came from: the wall's faces and narrow faces only.
      const origins = FoldOps.originsIn(solid.getShape(), run);
      const reads: StripFaces[] = [];
      for (const piece of strips) {
        const own = Explorer.findShapes<TopoDS_Face>(piece.raw, oc.TopAbs_ShapeEnum.TopAbs_FACE as TopAbs_ShapeEnum);
        faces.push(...own);
        const read = FoldOps.readStrip(piece.raw, own, run, origins, spec.kindOf);
        if (!read || !FoldOps.crossesOnce(read.lineSide, read.caps)) {
          return 'needs';
        }
        reads.push(read);
      }
      kept = true;
      const held = run;
      return {
        run: held,
        fixed: fixedPieces[0],
        moving: movingPieces[0],
        strips: reads,
        release: () => {
          Explorer.deleteAll(faces);
          held.release();
        },
      };
    } finally {
      tools.forEach(tool => tool.delete());
      if (!kept) {
        Explorer.deleteAll(faces);
        run?.release();
      }
    }
  }

  /**
   * The refusal of a strip that is not flat material of the wall, naming
   * the alignment that would fit when another would: the first of center,
   * start, end — the one chosen left out — whose strip passes the same
   * test. The strip's width is the same at every alignment.
   */
  private static notEnough(solid: Solid, spec: FoldSpec, line: FoldLine, towardsMoving: Vector3d, strip: [number, number]): StripRefusal {
    const width = strip[1] - strip[0];
    const fits = (['center', 'start', 'end'] as const).filter(align => align !== spec.align).find(align => {
      const cut = FoldOps.cutStrip(solid, spec, line, towardsMoving, FoldOps.stripAt(align, width));
      if (typeof cut === 'string') {
        return false;
      }
      cut.release();
      return true;
    });
    return new StripRefusal(`${FoldOps.show(width)} ${spec.unit}`, fits ?? null);
  }

  /** Where the strip of `width` lies for `align`, measured from the line towards the side that moves. */
  private static stripAt(align: FoldAlign, width: number): [number, number] {
    return align === 'start' ? [0, width] : align === 'end' ? [-width, 0] : [-width / 2, width / 2];
  }

  // --- the line and its sides ------------------------------------------

  /**
   * Where the line drawn from `from` to `to` crosses `face`, carried to the
   * face's outline: the middle of that stretch, for a caller that follows a
   * line from one fold to the next. Refused as the fold refuses it.
   */
  static middleOf(face: Face, from: Point, to: Point, lineName?: string): Point {
    const line = FoldOps.carry(face, from, to, lineName);
    const [lo, hi] = (line.inside ?? [line.span]).reduce((best, segment) => segment[1] - segment[0] > best[1] - best[0] ? segment : best);
    return line.from.add(line.along.multiply((lo + hi) / 2));
  }

  /** The line as drawn, checked to lie on the face's plane, and carried across the face's outline; a line running on into a bend or another wall is refused. */
  static lineOn(spec: FoldSpec, solid: Solid): FoldLine {
    const name = spec.lineName ?? 'bend line';
    const line = FoldOps.carry(spec.face, spec.from, spec.to, name);
    const raw = spec.face.getShape() as TopoDS_Face;
    for (const end of line.span) {
      const point = line.from.add(line.along.multiply(end));
      for (const neighbour of FoldOps.facesBeyond(solid, raw, point)) {
        const kind = spec.kindOf(neighbour);
        neighbour.delete();
        if (kind === 'bend' || kind === 'other-wall') {
          throw new BuildError(
            `A ${name} must stay on one wall.`,
            "Draw the line across one wall only, from one edge of its outline to another, not into a bend.",
          );
        }
      }
    }
    return line;
  }

  /** The line on the face's plane, carried to the outline: the stretches the drawn line touches, or the one nearest it. */
  private static carry(face: Face, from: Point, to: Point, name = 'bend line'): FoldLine {
    const plane = FaceOps.tryGetPlane(face);
    const offFace = () => new BuildError(`Draw the ${name} on a flat wall.`, "Sketch the line on the face of a wall of the part and pick it.");
    if (!plane) {
      throw offFace();
    }
    const chord = from.vectorTo(to);
    const length = chord.length();
    const normal = face.calculateNormal();
    const tolerance = mmTol(1e-5);
    if (length < tolerance
      || Math.abs(plane.signedDistanceToPoint(from)) > tolerance
      || Math.abs(plane.signedDistanceToPoint(to)) > tolerance) {
      throw offFace();
    }
    const along = chord.normalize();
    const segments = FoldOps.segmentsOn(face.getShape() as TopoDS_Face, from, along);
    if (segments.length === 0) {
      throw FoldOps.notAcross(name);
    }
    let chosen = segments.filter(([lo, hi]) => hi > tolerance && lo < length - tolerance);
    if (chosen.length === 0) {
      const gap = ([lo, hi]: [number, number]) => Math.max(lo - length, -hi, 0);
      chosen = [segments.reduce((best, segment) => gap(segment) < gap(best) ? segment : best)];
    }
    return {
      from,
      along,
      normal,
      span: [Math.min(...chosen.map(([lo]) => lo)), Math.max(...chosen.map(([, hi]) => hi))],
      inside: chosen,
    };
  }

  /** The faces of `solid` beside `face` along the edges of `face` that `point` lies on. The caller deletes them. */
  static facesBeyond(solid: Solid, face: TopoDS_Face, point: Point): TopoDS_Face[] {
    const oc = getOC();
    const EDGE = oc.TopAbs_ShapeEnum.TopAbs_EDGE as TopAbs_ShapeEnum;
    const FACE = oc.TopAbs_ShapeEnum.TopAbs_FACE as TopAbs_ShapeEnum;
    const tolerance = mmTol(1e-4);
    const out: TopoDS_Face[] = [];
    const [gp, dispose] = Convert.toGpPnt(point);
    try {
      Explorer.withShapes(face, EDGE, edges => {
        for (const edge of edges) {
          const vertexMaker = new oc.BRepBuilderAPI_MakeVertex(gp);
          const vertex = vertexMaker.Vertex();
          const progress = new oc.Message_ProgressRange();
          const distance = new oc.BRepExtrema_DistShapeShape(edge, vertex, oc.Extrema_ExtFlag.Extrema_ExtFlag_MIN, oc.Extrema_ExtAlgo.Extrema_ExtAlgo_Grad, progress);
          const near = distance.IsDone() && distance.Value() <= tolerance;
          distance.delete();
          progress.delete();
          vertex.delete();
          vertexMaker.delete();
          if (!near) {
            continue;
          }
          Explorer.withShapes(solid.getShape(), FACE, faces => {
            for (const other of faces) {
              if (other.IsSame(face) || !FoldOps.hasEdge(other, edge)) {
                continue;
              }
              out.push(oc.TopoDS.Face(other));
            }
          });
        }
      });
    } finally {
      dispose();
    }
    return out;
  }

  /** From the side that stays towards the side that moves: the two sides of the line split apart and weighed. */
  static movingDirection(solid: Solid, spec: FoldSpec, line: FoldLine): Vector3d {
    const across = line.normal.cross(line.along).normalize();
    const tool = FoldOps.cut(spec, line, across, 0, line.span);
    let run: SplitRun | null = null;
    try {
      run = FoldOps.split(solid.getShape(), [tool]);
      // A piece whose cap looks along `across` lies behind the line.
      const behind = run.pieces.filter(piece => FoldOps.capsOf(piece, 0, 1));
      const ahead = run.pieces.filter(piece => FoldOps.capsOf(piece, 0, -1));
      if (behind.length !== 1 || ahead.length !== 1 || run.pieces.length !== 2 || behind[0] === ahead[0]) {
        throw FoldOps.notAcross(spec.lineName);
      }
      const volumeOf = (piece: SplitPiece) => ShapeProps.getVolumeAndCentroid(piece.raw).volume;
      const back = volumeOf(behind[0]);
      const front = volumeOf(ahead[0]);
      // On a tie the side behind the line stays: `across` is the face's normal × the line, so behind is on the line's right seen from the face.
      const tie = Math.abs(back - front) <= 1e-9 * Math.max(back, front);
      const backLarger = tie || back > front;
      const backStays = spec.keep === 'larger' ? backLarger : !backLarger;
      return backStays ? across : across.negate();
    } finally {
      tool.delete();
      run?.release();
    }
  }

  /** The bend's frame and the moved side's move, from the line, the side that moves and the options. */
  private static placement(spec: FoldSpec, line: FoldLine, towardsMoving: Vector3d): FoldPlacement {
    const allowance = BendMath.allowance(spec.angle, spec.radius, spec.kFactor, spec.thickness);
    const strip = FoldOps.stripAt(spec.align, allowance);
    const { frame, move } = FoldOps.bendAt(line, towardsMoving, strip[0], spec);
    const middleAt = (line.span[0] + line.span[1]) / 2;
    const middle = line.from.add(line.along.multiply(middleAt));
    return {
      frame,
      move,
      middle,
      along: line.along,
      towardsMoving,
      normal: line.normal,
      length: line.span[1] - line.span[0],
      strip,
    };
  }

  /**
   * A bend of `spec`'s numbers whose strip starts `start` from the line
   * towards the side that moves, folding towards the face the line is on
   * (away from it with `flip`): its frame, and the move of the side beyond
   * it — turned about the axis by the angle, shifted back by the strip's
   * width first, so it meets the bend.
   */
  static bendAt(
    line: FoldLine,
    towardsMoving: Vector3d,
    start: number,
    spec: Pick<FoldSpec, 'angle' | 'radius' | 'kFactor' | 'thickness' | 'flip'>,
  ): { frame: BendFrame; move: Matrix4 } {
    const allowance = BendMath.allowance(spec.angle, spec.radius, spec.kFactor, spec.thickness);
    const rise = spec.flip ? line.normal.negate() : line.normal;
    // The inside skin: the line's face, or the face one sheet behind it for a fold away from it.
    const insideOffset = spec.flip ? line.normal.multiply(-spec.thickness) : line.normal.multiply(0);
    const startLine = line.from.add(towardsMoving.multiply(start)).add(insideOffset);
    const origin = startLine.add(rise.multiply(spec.radius));
    const axis = towardsMoving.cross(rise).normalize();
    const frame: BendFrame = { origin, axis, start: rise.negate(), angle: spec.angle };
    const move = Matrix4.fromRotationAroundAxis(origin, axis, spec.angle * Math.PI / 180)
      .multiply(Matrix4.fromTranslationVector(towardsMoving.multiply(-allowance)));
    return { frame, move };
  }

  /**
   * Where the cut at `offset` crosses the face along the line: from the
   * outline crossing nearest the line's start to the one nearest its end.
   * Null where it does not cross the face at all.
   */
  static spanAt(face: Face, line: FoldLine, towardsMoving: Vector3d, offset: number): [number, number] | null {
    const from = line.from.add(towardsMoving.multiply(offset));
    const segments = FoldOps.segmentsOn(face.getShape() as TopoDS_Face, from, line.along);
    if (segments.length === 0) {
      return null;
    }
    const [lo, hi] = line.span;
    const start = segments.map(([a]) => a).reduce((best, a) => Math.abs(a - lo) < Math.abs(best - lo) ? a : best);
    const end = segments.map(([, b]) => b).reduce((best, b) => Math.abs(b - hi) < Math.abs(best - hi) ? b : best);
    return end > start ? [Math.min(start, lo), Math.max(end, hi)] : null;
  }

  /**
   * The cut square to the wall at `offset` from the line along `normalDir`:
   * a rectangle over `span` along the line, one sheet deep under the face,
   * reaching a little past both ends and both faces so the splitter cuts
   * clean through the outline. Its normal is `normalDir`.
   */
  static cut(
    spec: FoldSpec,
    line: FoldLine,
    normalDir: Vector3d,
    offset: number,
    span: [number, number],
  ): TopoDS_Face {
    const reach = Math.max(spec.thickness * 0.5, mmTol(0.01));
    const base = line.from.add(normalDir.multiply(offset));
    const a = span[0] - reach;
    const b = span[1] + reach;
    const top = reach;
    const bottom = -(spec.thickness + reach);
    const at = (s: number, h: number) => base.add(line.along.multiply(s)).add(line.normal.multiply(h));
    const corners = [at(a, bottom), at(b, bottom), at(b, top), at(a, top)];
    // Wound so the rectangle's normal is `normalDir`.
    const wound = line.along.cross(line.normal).dot(normalDir) > 0 ? corners : [...corners].reverse();
    return FoldOps.polygonFace(wound);
  }

  // --- splitting --------------------------------------------------------

  /** `shape` split by `tools`; each piece with the caps each tool made in it and which way they look along the tool's normal. */
  static split(shape: TopoDS_Shape, tools: TopoDS_Face[]): SplitRun {
    const oc = getOC();
    const FACE = oc.TopAbs_ShapeEnum.TopAbs_FACE as TopAbs_ShapeEnum;
    const SOLID = oc.TopAbs_ShapeEnum.TopAbs_SOLID as TopAbs_ShapeEnum;
    const argumentList = new oc.TopTools_ListOfShape();
    const toolList = new oc.TopTools_ListOfShape();
    const progress = new oc.Message_ProgressRange();
    const splitter = new oc.BRepAlgoAPI_Splitter();
    const capMaps = tools.map(() => new oc.TopTools_MapOfShape());
    const rawPieces: TopoDS_Shape[] = [];
    let result: TopoDS_Shape | null = null;
    const release = () => {
      Explorer.deleteAll(rawPieces);
      capMaps.forEach(map => map.delete());
      result?.delete();
      BooleanBuilders.release(splitter);
      progress.delete();
      argumentList.delete();
      toolList.delete();
    };
    try {
      argumentList.Append(shape).delete();
      tools.forEach(tool => toolList.Append(tool).delete());
      splitter.SetArguments(argumentList);
      splitter.SetTools(toolList);
      splitter.SetNonDestructive(true);
      splitter.SetFuzzyValue(FoldOps.FUZZY);
      splitter.Build(progress);
      if (!splitter.IsDone() || splitter.HasErrors()) {
        throw new BuildError("The bend could not be made here.", "Move the line, or change the radius or the angle.");
      }
      result = splitter.Shape();
      tools.forEach((tool, at) => {
        const images = ShapeOps.shapeListToArray(splitter.Modified(tool));
        images.forEach(image => { capMaps[at].Add(image); image.delete(); });
        if (images.length === 0 && !splitter.IsDeleted(tool)) {
          capMaps[at].Add(tool);
        }
      });
      const normals = tools.map(tool => FaceOps.calculateNormalRaw(tool));
      rawPieces.push(...Explorer.findShapes(result, SOLID));
      const pieces: SplitPiece[] = rawPieces.map(raw => {
        const caps: { tool: number; outward: number }[] = [];
        Explorer.withShapes(raw, FACE, faces => {
          for (const face of faces) {
            const at = capMaps.findIndex(map => map.Contains(face));
            if (at < 0) {
              continue;
            }
            const outward = FaceOps.outwardNormalRaw(oc.TopoDS.Face(face));
            if (outward) {
              caps.push({ tool: at, outward: Math.sign(outward.dot(normals[at])) });
            }
          }
        });
        return { raw, caps };
      });
      return {
        splitter,
        pieces,
        release,
        capTool: (face: TopoDS_Shape) => capMaps.findIndex(map => map.Contains(face)),
        imagesOf: (face: TopoDS_Shape) => {
          const images = ShapeOps.shapeListToArray(splitter.Modified(face));
          if (images.length > 0) {
            return images;
          }
          return splitter.IsDeleted(face) ? [] : [face];
        },
      };
    } catch (error) {
      release();
      throw error;
    }
  }

  /** Whether `piece` has a cap of tool `tool` looking `sense` along the tool's normal. */
  static capsOf(piece: SplitPiece, tool: number, sense: 1 | -1): boolean {
    return piece.caps.some(cap => cap.tool === tool && cap.outward === sense);
  }

  /** For each face of the pieces, the face of `shape` it is a piece of (`IsSame` pairs). */
  static originsIn(shape: TopoDS_Shape, run: SplitRun): { source: TopoDS_Shape; images: TopoDS_Shape[] }[] {
    const oc = getOC();
    const FACE = oc.TopAbs_ShapeEnum.TopAbs_FACE as TopAbs_ShapeEnum;
    const out: { source: TopoDS_Shape; images: TopoDS_Shape[] }[] = [];
    Explorer.withShapes(shape, FACE, faces => {
      for (const face of faces) {
        out.push({ source: oc.TopoDS.Face(face), images: run.imagesOf(face).map(image => oc.TopoDS.Face(image)) });
      }
    });
    return out;
  }

  /**
   * A strip's faces sorted: its face on the line's side and on the other
   * side (one each), its narrow faces with the face each is a piece of, and
   * the caps the cuts made. Null when the strip holds anything but the
   * wall's own faces and narrow faces: a bend, another wall. `cuts` are the
   * split's tools that bound the strip, the one nearer the side that stays
   * first: the first two for a bend's split.
   */
  static readStrip(
    piece: TopoDS_Shape,
    faces: TopoDS_Face[],
    run: SplitRun,
    origins: { source: TopoDS_Shape; images: TopoDS_Shape[] }[],
    kindOf: (face: TopoDS_Face) => FoldFaceKind,
    cuts: readonly [number, number] = [0, 1],
  ): StripFaces | null {
    const oc = getOC();
    const caps: TopoDS_Face[][] = [[], []];
    const lineSide: TopoDS_Face[] = [];
    const otherSide: TopoDS_Face[] = [];
    const rim: TopoDS_Face[] = [];
    for (const face of faces) {
      const tool = FoldOps.capTool(face, run);
      if (tool >= 0) {
        const at = cuts.indexOf(tool);
        if (at < 0) {
          return null;
        }
        caps[at].push(face);
        continue;
      }
      const origin = origins.find(entry => entry.images.some(image => image.IsSame(face)));
      if (!origin) {
        return null;
      }
      const kind = kindOf(oc.TopoDS.Face(origin.source));
      if (kind === 'line-side') {
        lineSide.push(face);
      } else if (kind === 'other-side') {
        otherSide.push(face);
      } else if (kind === 'rim') {
        rim.push(face);
      } else {
        return null;
      }
    }
    if (lineSide.length !== 1 || otherSide.length !== 1 || caps[0].length === 0 || caps[1].length === 0) {
      return null;
    }
    return { piece, lineSide: lineSide[0], otherSide: otherSide[0], rim, caps };
  }

  /** Which tool made `face`, or −1 for a face no cut made. */
  static capTool(face: TopoDS_Shape, run: SplitRun): number {
    return run.capTool(face);
  }

  /**
   * Whether the strip's face is a clean band between the two cuts: going
   * round its outer boundary, each stretch from one cut to the other is a
   * single edge of the wall's outline. A corner of the outline inside the
   * strip — the line too near where the outline turns — leaves no flat band
   * to fold.
   */
  static crossesOnce(face: TopoDS_Face, caps: TopoDS_Face[][]): boolean {
    const oc = getOC();
    const EDGE = oc.TopAbs_ShapeEnum.TopAbs_EDGE as TopAbs_ShapeEnum;
    const capEdges = caps.map(list => {
      const map = new oc.TopTools_MapOfShape();
      list.forEach(cap => Explorer.withShapes(cap, EDGE, edges => edges.forEach(edge => map.Add(edge))));
      return map;
    });
    const typed = oc.TopoDS.Face(face);
    const wire = oc.BRepTools.OuterWire(typed);
    const explorer = new oc.BRepTools_WireExplorer(wire, typed);
    const marks: number[] = [];
    try {
      for (; explorer.More(); explorer.Next()) {
        const edge = explorer.Current();
        marks.push(capEdges[0].Contains(edge) ? 0 : capEdges[1].Contains(edge) ? 1 : -1);
      }
    } finally {
      explorer.delete();
      wire.delete();
      typed.delete();
      capEdges.forEach(map => map.delete());
    }
    const firstCap = marks.findIndex(mark => mark >= 0);
    if (firstCap < 0) {
      return false;
    }
    const ordered = [...marks.slice(firstCap), ...marks.slice(0, firstCap)];
    let lastCap = ordered[0];
    let run = 0;
    for (let at = 1; at <= ordered.length; at++) {
      const mark = at === ordered.length ? ordered[0] : ordered[at];
      if (mark < 0) {
        run++;
        continue;
      }
      if (mark !== lastCap && run !== 1) {
        return false;
      }
      lastCap = mark;
      run = 0;
    }
    return true;
  }

  /**
   * Records what the strip became: its face on the line's side is the
   * folded face, its face on the other side the thickened bend's far face,
   * each narrow face the bend's narrow face grown from its edge; the edges
   * of the two faces likewise.
   */
  static recordStrip(
    history: BRepTools_History,
    bend: Solid,
    folded: Face,
    strip: StripFaces,
    tracked: [TopoDS_Edge, TopoDS_Edge][],
    onLine: TopoDS_Face[],
    onOther: TopoDS_Face[],
    bendRim: TopoDS_Face[],
  ): void {
    const oc = getOC();
    const FACE = oc.TopAbs_ShapeEnum.TopAbs_FACE as TopAbs_ShapeEnum;
    const EDGE = oc.TopAbs_ShapeEnum.TopAbs_EDGE as TopAbs_ShapeEnum;
    const bendFaces = Explorer.findShapes<TopoDS_Face>(bend.getShape(), FACE);
    try {
      const start = bendFaces.find(face => face.IsSame(folded.getShape()));
      if (!start) {
        throw new Error("FoldOps: the thickened bend lost its folded face");
      }
      const startEdges = new oc.TopTools_MapOfShape();
      Explorer.withShapes(start, EDGE, edges => edges.forEach(edge => startEdges.Add(edge)));
      const sides = bendFaces.filter(face => face !== start
        && Explorer.findShapes(face, EDGE).some(edge => { const hit = startEdges.Contains(edge); edge.delete(); return hit; }));
      const end = bendFaces.find(face => face !== start && !sides.includes(face));
      startEdges.delete();
      if (!end) {
        throw new Error("FoldOps: the thickened bend has no far face");
      }
      history.AddModified(strip.lineSide, start);
      history.AddModified(strip.otherSide, end);
      onLine.push(oc.TopoDS.Face(start));
      onOther.push(oc.TopoDS.Face(end));
      const imageOf = (edge: TopoDS_Shape) => tracked.find(([source]) => source.IsSame(edge))?.[1] ?? null;
      for (const [source, image] of tracked) {
        history.AddModified(source, image);
      }
      // Each narrow face of the strip meets its line-side face along one edge; the bend's face grown from that edge's image is its image.
      for (const rim of strip.rim) {
        const shared = FoldOps.sharedEdge(rim, strip.lineSide);
        const image = shared ? imageOf(shared) : null;
        shared?.delete();
        const grown = image ? sides.find(face => FoldOps.hasEdge(face, image)) : undefined;
        if (!grown) {
          continue;
        }
        history.AddModified(rim, grown);
        bendRim.push(oc.TopoDS.Face(grown));
        const far = FoldOps.sharedEdge(rim, strip.otherSide);
        const farImage = far ? FoldOps.sharedEdge(grown, end) : null;
        if (far && farImage) {
          history.AddModified(far, farImage);
        }
        far?.delete();
        farImage?.delete();
      }
      // The bend's end faces at the strip's lateral ends, grown from an edge that was no narrow face's: still the bend's rim.
      for (const side of sides) {
        if (!bendRim.some(face => face.IsSame(side)) && !FoldOps.onCap(side, strip, tracked)) {
          bendRim.push(oc.TopoDS.Face(side));
        }
      }
    } finally {
      Explorer.deleteAll(bendFaces);
    }
  }

  /** Whether the bend's narrow face `side` was grown from an edge of a cut: it is where the bend meets the pieces beside it. */
  private static onCap(side: TopoDS_Face, strip: StripFaces, tracked: [TopoDS_Edge, TopoDS_Edge][]): boolean {
    for (const cap of strip.caps.flat()) {
      const edge = FoldOps.sharedEdge(cap, strip.lineSide);
      if (!edge) {
        continue;
      }
      const image = tracked.find(([source]) => source.IsSame(edge))?.[1];
      edge.delete();
      if (image && FoldOps.hasEdge(side, image)) {
        return true;
      }
    }
    return false;
  }

  /** The edge two faces share, or null. The caller deletes it. */
  static sharedEdge(a: TopoDS_Shape, b: TopoDS_Shape): TopoDS_Edge | null {
    const oc = getOC();
    const EDGE = oc.TopAbs_ShapeEnum.TopAbs_EDGE as TopAbs_ShapeEnum;
    const edges = Explorer.findShapes<TopoDS_Edge>(a, EDGE);
    try {
      const found = edges.find(edge => FoldOps.hasEdge(b, edge));
      return found ? oc.TopoDS.Edge(found) : null;
    } finally {
      Explorer.deleteAll(edges);
    }
  }

  static hasEdge(face: TopoDS_Shape, edge: TopoDS_Shape): boolean {
    const oc = getOC();
    const edges = Explorer.findShapes(face, oc.TopAbs_ShapeEnum.TopAbs_EDGE as TopAbs_ShapeEnum);
    try {
      return edges.some(own => own.IsSame(edge));
    } finally {
      Explorer.deleteAll(edges);
    }
  }

  /** `piece` moved by `matrix` as a copy, every face and edge recorded as modified into its image. */
  static moveRecorded(piece: TopoDS_Shape, matrix: Matrix4, history: BRepTools_History): { moved: Solid; faces: TopoDS_Shape[] } {
    const oc = getOC();
    const [trsf, disposeTrsf] = Convert.toGpTrsf(matrix);
    const transformer = new oc.BRepBuilderAPI_Transform(trsf);
    try {
      transformer.Perform(piece, true);
      const movedRaw = transformer.Shape();
      const moved = ShapeFactory.adopt(movedRaw) as Solid;
      const faces: TopoDS_Shape[] = [];
      for (const kind of [oc.TopAbs_ShapeEnum.TopAbs_FACE, oc.TopAbs_ShapeEnum.TopAbs_EDGE] as TopAbs_ShapeEnum[]) {
        Explorer.withShapes(piece, kind, subs => {
          for (const sub of subs) {
            const image = transformer.ModifiedShape(sub);
            history.AddModified(sub, image);
            if (kind === oc.TopAbs_ShapeEnum.TopAbs_FACE) {
              faces.push(image);
            } else {
              image.delete();
            }
          }
        });
      }
      return { moved, faces };
    } finally {
      transformer.delete();
      disposeTrsf();
    }
  }

  /**
   * `solid` with every face on a left-handed surface rebuilt onto its direct
   * twin ({@link DirectFaces}), what became of each face and edge merged
   * onto `history`; null when nothing needed it. `image` answers the
   * rebuilt face for a face of `solid` (a copy the caller owns).
   */
  static direct(solid: Solid, history: BRepTools_History): { solid: Solid; image(face: TopoDS_Face): TopoDS_Face; release(): void } | null {
    const oc = getOC();
    const direct = DirectFaces.applyRaw(solid.getShape());
    if (!direct.changed) {
      direct.dispose();
      return null;
    }
    const step = new oc.BRepTools_History();
    try {
      for (const kind of [oc.TopAbs_ShapeEnum.TopAbs_FACE, oc.TopAbs_ShapeEnum.TopAbs_EDGE] as TopAbs_ShapeEnum[]) {
        Explorer.withShapes(solid.getShape(), kind, subs => {
          for (const sub of subs) {
            const image = direct.modified(sub);
            if (!image.IsSame(sub)) {
              step.AddModified(sub, image);
              image.delete();
            }
          }
        });
      }
      history.Merge(step);
    } finally {
      step.delete();
    }
    const rebuilt = ShapeFactory.adopt(direct.shape.Oriented(direct.shape.Orientation())) as Solid;
    return {
      solid: rebuilt,
      image: (face: TopoDS_Face) => {
        const image = direct.modified(face);
        return oc.TopoDS.Face(image.IsSame(face) ? face : image);
      },
      release: () => direct.dispose(),
    };
  }

  /**
   * What a join made of the faces and edges of its `inputs`, read through
   * the maker's lineage queries — which follow any rebuild the join ran on
   * its inputs first — as a history of its own. The caller deletes it.
   */
  static historyOf(maker: { Modified(shape: TopoDS_Shape): unknown; Generated(shape: TopoDS_Shape): unknown; IsDeleted(shape: TopoDS_Shape): boolean }, inputs: TopoDS_Shape[]): BRepTools_History {
    const oc = getOC();
    const history = new oc.BRepTools_History();
    for (const kind of [oc.TopAbs_ShapeEnum.TopAbs_FACE, oc.TopAbs_ShapeEnum.TopAbs_EDGE] as TopAbs_ShapeEnum[]) {
      for (const input of inputs) {
        Explorer.withShapes(input, kind, subs => {
          for (const sub of subs) {
            const images = ShapeOps.shapeListToArray(maker.Modified(sub) as never);
            const generated = ShapeOps.shapeListToArray(maker.Generated(sub) as never);
            try {
              for (const image of images) {
                if (!image.IsSame(sub)) {
                  history.AddModified(sub, image);
                }
              }
              for (const image of generated) {
                history.AddGenerated(sub, image);
              }
              if (images.length === 0 && maker.IsDeleted(sub)) {
                history.Remove(sub);
              }
            } finally {
              Explorer.deleteAll(images);
              Explorer.deleteAll(generated);
            }
          }
        });
      }
    }
    return history;
  }

  /** Refuses a moved side that shares volume with the side that stays. */
  private static refuseCollision(plan: FoldPlan): void {
    let shared = 0;
    try {
      shared = ShapeInterference.commonVolume(plan.moved.getShape(), plan.fixed.getShape());
    } catch {
      return;
    }
    if (shared > mmTol3(1e-6)) {
      throw new BuildError("The folded side runs into the part.", "Change the angle, flip the bend, or keep the other side.");
    }
  }

  /** Which side of the fold `point` lies on, as the pieces lie before the move. */
  private static sideOf(point: Point, fixed: TopoDS_Shape, strips: TopoDS_Shape[], moving: TopoDS_Shape): FoldSide {
    const on = (shape: TopoDS_Shape) => FoldOps.touches(shape, point);
    if (on(moving)) {
      return strips.some(on) ? 'strip' : 'moving';
    }
    if (strips.some(on)) {
      return 'strip';
    }
    return on(fixed) ? 'fixed' : 'none';
  }

  /** Whether `point` is in or on `solid`. */
  static touches(solid: TopoDS_Shape, point: Point): boolean {
    const oc = getOC();
    const [gp, dispose] = Convert.toGpPnt(point);
    const classifier = new oc.BRepClass3d_SolidClassifier(solid, gp, mmTol(1e-5));
    try {
      const state = classifier.State();
      return state === oc.TopAbs_State.TopAbs_IN || state === oc.TopAbs_State.TopAbs_ON;
    } finally {
      classifier.delete();
      dispose();
    }
  }

  // --- small kernel helpers --------------------------------------------

  /**
   * Where the infinite line through `from` along `along` lies on `face`:
   * the stretches inside it, as distances from `from`, in order.
   */
  static segmentsOn(face: TopoDS_Face, from: Point, along: Vector3d): [number, number][] {
    const oc = getOC();
    const box = ShapeOps.getBoundingBox(face);
    const reach = Math.hypot(box.maxX - box.minX, box.maxY - box.minY, box.maxZ - box.minZ)
      + from.distanceTo(new Point((box.minX + box.maxX) / 2, (box.minY + box.maxY) / 2, (box.minZ + box.maxZ) / 2))
      + mmTol(1);
    const [a, disposeA] = Convert.toGpPnt(from.add(along.multiply(-reach)));
    const [b, disposeB] = Convert.toGpPnt(from.add(along.multiply(reach)));
    const maker = new oc.BRepBuilderAPI_MakeEdge(a, b);
    const edge = maker.Edge();
    const progress = new oc.Message_ProgressRange();
    const common = new oc.BRepAlgoAPI_Common(face, edge, progress);
    try {
      if (!common.IsDone()) {
        return [];
      }
      const shape = common.Shape();
      const pieces: [number, number][] = [];
      try {
        Explorer.withShapes(shape, oc.TopAbs_ShapeEnum.TopAbs_EDGE as TopAbs_ShapeEnum, edges => {
          for (const raw of edges) {
            const typed = oc.TopoDS.Edge(raw);
            const first = oc.TopExp.FirstVertex(typed, false);
            const last = oc.TopExp.LastVertex(typed, false);
            const p1 = Convert.toPoint(oc.BRep_Tool.Pnt(first), true);
            const p2 = Convert.toPoint(oc.BRep_Tool.Pnt(last), true);
            first.delete();
            last.delete();
            typed.delete();
            const t1 = from.vectorTo(p1).dot(along);
            const t2 = from.vectorTo(p2).dot(along);
            // A stretch along the outline is no crossing of the face.
            if (FaceOps.isPointInsideFace(p1.add(p1.vectorTo(p2).multiply(0.5)), face)) {
              pieces.push([Math.min(t1, t2), Math.max(t1, t2)]);
            }
          }
        });
      } finally {
        shape.delete();
      }
      pieces.sort((x, y) => x[0] - y[0]);
      const joined: [number, number][] = [];
      const touch = mmTol(1e-6);
      for (const piece of pieces) {
        const last = joined[joined.length - 1];
        if (last && piece[0] <= last[1] + touch) {
          last[1] = Math.max(last[1], piece[1]);
        } else {
          joined.push([...piece]);
        }
      }
      return joined;
    } finally {
      BooleanBuilders.release(common);
      progress.delete();
      edge.delete();
      maker.delete();
      disposeA();
      disposeB();
    }
  }

  /** A planar face bounded by the closed polygon through `corners`. */
  static polygonFace(corners: Point[]): TopoDS_Face {
    const oc = getOC();
    const points = corners.map(corner => Convert.toGpPnt(corner));
    const polygon = new oc.BRepBuilderAPI_MakePolygon(points[0][0], points[1][0], points[2][0], points[3][0], true);
    try {
      const wire = polygon.Wire();
      try {
        const maker = new oc.BRepBuilderAPI_MakeFace(wire, true);
        try {
          return maker.Face();
        } finally {
          maker.delete();
        }
      } finally {
        wire.delete();
      }
    } finally {
      polygon.delete();
      points.forEach(([, dispose]) => dispose());
    }
  }

  /** What the join made of `raw`, as faces of `result`. */
  static imagesIn(result: Solid, raw: TopoDS_Shape, maker: { Modified(shape: TopoDS_Shape): unknown; IsDeleted(shape: TopoDS_Shape): boolean }): Face[] {
    const images = ShapeOps.shapeListToArray(maker.Modified(raw) as never);
    const candidates = images.length > 0 ? images : (maker.IsDeleted(raw) ? [] : [raw]);
    const out = candidates.map(image => result.getFace(image)).filter((face): face is Face => !!face);
    images.forEach(image => image.delete());
    return out;
  }

  static unique(faces: Face[]): Face[] {
    return faces.filter((face, at) => faces.indexOf(face) === at);
  }

  static notAcross(name = 'bend line'): BuildError {
    return new BuildError(
      `The ${name} must cross the wall from edge to edge.`,
      "Draw it across one stretch of the wall, ending on its outline, not where the wall turns into a bend.",
    );
  }

  static show(value: number): string {
    return String(Math.round(value * 1000) / 1000);
  }
}

/** A line on a face: where it was drawn from, its direction, the face's normal, and the stretch across the face as distances from `from`. */
export type FoldLine = { from: Point; along: Vector3d; normal: Vector3d; span: [number, number]; inside?: [number, number][] };

/** A strip's faces, sorted. */
export type StripFaces = {
  piece: TopoDS_Shape;
  lineSide: TopoDS_Face;
  otherSide: TopoDS_Face;
  rim: TopoDS_Face[];
  /** Per cut, the caps it made in the strip. */
  caps: TopoDS_Face[][];
};

