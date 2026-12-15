import type { BRepTools_History, TopAbs_ShapeEnum, TopoDS_Face, TopoDS_Shape } from "ocjs-fluidcad";
import { getOC } from "../init.js";
import { Convert } from "../convert.js";
import { Explorer } from "../explorer.js";
import { ShapeOps } from "../shape-ops.js";
import { BooleanOps } from "../boolean-ops.js";
import { ShapeInterference } from "../shape-interference.js";
import { requireValidSolid } from "../solid-validation.js";
import { BuildError } from "../../common/build-error.js";
import type { Face } from "../../common/face.js";
import { Solid } from "../../common/solid.js";
import { ShapeFactory } from "../../common/shape-factory.js";
import { Matrix4 } from "../../math/matrix4.js";
import type { Point } from "../../math/point.js";
import type { Vector3d } from "../../math/vector3d.js";
import { mmTol, mmTol3 } from "../../units/tolerance.js";
import type { BendFrame } from "./bend-zone.js";
import {
  FoldOps,
  type FoldFaceKind,
  type FoldKeep,
  type FoldLine,
  type FoldSpec,
  type SplitPiece,
  type SplitRun,
  type StripFaces,
} from "./fold-ops.js";
import { JogLayouts, type JogLayout, type JogMeasure } from "./jog-layout.js";

/** One jog of one wall of a solid along a straight line drawn on it. */
export type JogSpec = {
  /** The face of the solid the line lies on: one face of the wall, as the solid holds it. */
  face: Face;
  /** The line, two points on the face's plane. It is carried across the face's outline both ways. */
  from: Point;
  to: Point;
  thickness: number;
  /** The inside radius of both bends. */
  radius: number;
  kFactor: number;
  /** Degrees, more than 0 and at most 90: both bends turn by it. */
  angle: number;
  /** Step away from the face the line lies on instead of towards it. */
  flip: boolean;
  keep: FoldKeep;
  offset: number;
  measure: JogMeasure;
  /** Keep the far wall where it is seen square to the walls: the flat grows by the layout's `added`. */
  fixedLength: boolean;
  /** What each face of the solid is (the sheet model's answer, carried by the caller). */
  kindOf: (face: TopoDS_Face) => FoldFaceKind;
  /** The authored unit, for the numbers in the refusals. */
  unit: string;
};

/** Where a jog put its bends and how it moved the two walls beyond the line. */
export type JogPlacement = {
  layout: JogLayout;
  /** The two bends as folded: the first turns towards the step, the second back. */
  frames: [BendFrame, BendFrame];
  /** The move of the middle wall, and of the far wall. */
  middleMove: Matrix4;
  farMove: Matrix4;
  /** The far wall's move before its shift along the wall: where a prism filling the gap it leaves goes. */
  gapMove: Matrix4;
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
};

/** One of the jog's bends: its faces on the line's side of the sheet and on the other side. */
export type JogBendFaces = { onLine: Face[]; onOther: Face[] };

/** A jog made: the new solid, what became of the old one's faces and edges, and the faces it made. */
export type JogResult = JogPlacement & {
  solid: Solid;
  /** From the input solid to `solid`. The caller deletes it. */
  history: BRepTools_History;
  /** The first bend's faces, then the second's. */
  bends: [JogBendFaces, JogBendFaces];
  /** The bends' narrow faces. */
  bendRim: Face[];
  /** The wall the line is on, beyond the line: its middle piece and its far piece, each by side. */
  middleWall: JogBendFaces;
  farWall: JogBendFaces;
  /** Every face of `solid` the side that moved became. */
  moved: Face[];
  /** Every face of `solid` the side that stayed became. */
  stayed: Face[];
};

/**
 * A jog that does not fit on its wall. The far side's refusals say how
 * much flat wall the jog needs past the line and how much there is, and
 * what would fit: a smaller offset, or — when none does — keeping the
 * other side; in code words (`.keep("other")`), and {@link forDialog} in
 * the dialog's ("Fixed side Other").
 */
export class JogRefusal extends BuildError {
  constructor(
    readonly what: 'first-bend' | 'off-wall' | 'into-bend',
    /** How much flat wall the jog needs, with its unit. */
    readonly needs: string,
    /** How much there is past the line, with its unit; null for the first bend. */
    readonly has: string | null,
    /** The largest offset that fits, with its unit, or null. */
    readonly under: string | null,
    /** The side to keep instead when no offset fits and that side has room, or null. */
    readonly keep: FoldKeep | null,
  ) {
    super(
      JogRefusal.say(what, needs, has, under, keep ? `.keep("${keep}")` : null),
      under || keep ? undefined : what === 'first-bend'
        ? "Move the line away from the edge or the bend next to it, or use a smaller radius."
        : "Move the line away from that edge, or use a smaller radius or angle.",
    );
  }

  /** The message as the Jog dialog shows it: the side to keep named as its tab reads. */
  get forDialog(): string {
    return JogRefusal.say(this.what, this.needs, this.has, this.under, this.keep ? `Fixed side ${this.keep === 'other' ? 'Other' : 'Larger'}` : null);
  }

  private static say(what: JogRefusal['what'], needs: string, has: string | null, under: string | null, keep: string | null): string {
    if (what === 'first-bend') {
      return `There is not enough flat material around the line for the jog's first bend (needs ${needs}).`;
    }
    const head = what === 'off-wall'
      ? `The jog runs off the wall (needs ${needs} past the line, has ${has})`
      : `The jog runs into a bend (needs ${needs} of flat wall past the line, has ${has})`;
    const use = under ? `use an offset under ${under}` : keep ? `use ${keep}` : null;
    return use ? `${head}: ${use}.` : `${head}.`;
  }
}

/** A piece of the split, with the stretch between the cuts it lies in: 0 before the first cut, `n` after the last. */
type Placed = { piece: SplitPiece; region: number };

/** A face of a piece with what it was a face of: the wall's own on either side, a narrow face, anything else, or a cut's cap. */
type Classified = { raw: TopoDS_Shape; kind: FoldFaceKind | 'cap' };

/**
 * Makes a jog in a sheet metal solid: two bends of the same radius and
 * angle on two parallel lines, turning opposite ways, with a middle wall
 * between them, so the far side ends up parallel to where it was, shifted
 * square to the wall ({@link JogLayouts}).
 *
 * One split, one history. The solid is cut square to the wall at the four
 * edges of the two bends' strips — five pieces: the side that stays, the
 * first strip, the middle wall, the second strip, the far side — and:
 *
 * 1. the first strip is folded into the first bend as a bend folds it
 *    ({@link FoldOps.foldStrip}), centred on the line;
 * 2. the middle wall is moved by the first bend's move;
 * 3. the second strip is folded the other way, in the place the first
 *    bend's move takes it to;
 * 4. the far side is moved by both bends' moves; with `fixedLength` it is
 *    first moved along the wall by the layout's `added`, so it keeps its
 *    place seen square to the walls, and the gap is filled with a prism of
 *    the wall's section at the cut (a slab is cut off instead where the
 *    flat must be shorter);
 * 5. the pieces are joined.
 *
 * The history runs from the input to the result in three merged steps —
 * the split, then each piece folded or moved, then the join, read from the
 * join's maker — so a face picked on the far side before the jog resolves
 * to its moved image after it. What each face of the solid is comes from
 * the caller (`kindOf`, the sheet model's answer); nothing is recognised.
 */
export class JogOps {
  /** The jog, joined: the new solid and its history. Refusals are `BuildError`s. */
  static jog(solid: Solid, spec: JogSpec): JogResult {
    const oc = getOC();
    const fold = JogOps.foldSpec(spec);
    const line = FoldOps.lineOn(fold, solid);
    const towardsMoving = FoldOps.movingDirection(solid, fold, line);
    const placement = JogOps.placement(spec, line, towardsMoving);
    const { layout } = placement;
    const added = JogOps.added(spec, layout);
    JogOps.requireRoom(solid, spec, line, towardsMoving, layout, added);

    const [first, second] = layout.strips;
    const cuts = [first[0], first[1], second[0], second[1], ...(added < 0 ? [second[1] - added] : [])];
    const spans = cuts.map(offset => FoldOps.spanAt(spec.face, line, towardsMoving, offset));
    const notFirst = () => JogOps.firstBendRefusal(spec, layout);
    if (spans[0] === null || spans[1] === null) {
      throw notFirst();
    }
    if (spans.some(span => span === null)) {
      throw JogOps.farRefusal(solid, spec, line, towardsMoving, layout, added);
    }
    const tools = cuts.map((offset, at) => FoldOps.cut(fold, line, towardsMoving, offset, spans[at]!));
    let run: SplitRun | null = null;
    const owned: { dispose(): void }[] = [];
    const rawOwned: TopoDS_Shape[] = [];
    const history = new oc.BRepTools_History();
    let fused: ReturnType<typeof BooleanOps.fuse> | null = null;
    try {
      run = FoldOps.split(solid.getShape(), tools);
      const regions = JogOps.regionsOf(run, tools.length);
      if (!regions) {
        throw FoldOps.notAcross('jog line');
      }
      const inRegion = (region: number) => regions.filter(placed => placed.region === region).map(placed => placed.piece);
      const fixedPieces = inRegion(0);
      const farPieces = inRegion(tools.length);
      if (fixedPieces.length !== 1 || farPieces.length !== 1) {
        throw FoldOps.notAcross('jog line');
      }
      if (inRegion(1).length === 0) {
        throw notFirst();
      }
      if ([2, 3].some(region => inRegion(region).length === 0) || (added < 0 && inRegion(4).length === 0)) {
        throw JogOps.farRefusal(solid, spec, line, towardsMoving, layout, added);
      }

      // What each face of the pieces was: a face of the wall on either side, a narrow face, anything else, a cap.
      const origins = FoldOps.originsIn(solid.getShape(), run);
      const held = run;
      const classify = (face: TopoDS_Shape): Classified => {
        if (held.capTool(face) >= 0) {
          return { raw: face, kind: 'cap' };
        }
        const origin = origins.find(entry => entry.images.some(image => image.IsSame(face)));
        return { raw: face, kind: origin ? spec.kindOf(oc.TopoDS.Face(origin.source)) : 'other-wall' };
      };
      const stripsOf = (region: number, refuse: () => BuildError): StripFaces[] => inRegion(region).map(piece => {
        const faces = Explorer.findShapes<TopoDS_Face>(piece.raw, oc.TopAbs_ShapeEnum.TopAbs_FACE as TopAbs_ShapeEnum);
        rawOwned.push(...faces);
        const read = FoldOps.readStrip(piece.raw, faces, held, origins, spec.kindOf, [region - 1, region]);
        if (!read || !FoldOps.crossesOnce(read.lineSide, read.caps)) {
          throw refuse();
        }
        return read;
      });
      const intoBend = () => JogOps.farRefusal(solid, spec, line, towardsMoving, layout, added, true);
      const firstStrips = stripsOf(1, notFirst);
      const secondStrips = stripsOf(3, intoBend);
      const middles = inRegion(2);
      for (const piece of middles) {
        const own = Explorer.findShapes(piece.raw, oc.TopAbs_ShapeEnum.TopAbs_FACE as TopAbs_ShapeEnum);
        const kinds = own.map(face => classify(face).kind);
        Explorer.deleteAll(own);
        if (kinds.some(kind => kind === 'bend' || kind === 'other-wall')) {
          throw intoBend();
        }
      }

      // The history in steps: the split; each piece folded or moved; then the join.
      const splitHistory = run.splitter.History() as BRepTools_History;
      history.Merge(splitHistory);
      splitHistory.delete();
      const step = new oc.BRepTools_History();
      owned.push({ dispose: () => step.delete() });
      const fixed = Solid.fromTopoDSSolid(Explorer.toSolid(fixedPieces[0].raw));
      owned.push(fixed);

      const [frame1, frame2] = placement.frames;
      const firstBends = firstStrips.map(read => FoldOps.foldStrip(read, frame1, Matrix4.identity(), spec, step));
      // The second strip is folded where the first bend's move takes it: its development lies where the move's inverse puts it.
      const secondBends = secondStrips.map(read =>
        FoldOps.foldStrip(read, frame2, placement.middleMove.inverse(), { ...spec, flip: !spec.flip }, step));
      for (const folded of [...firstBends, ...secondBends]) {
        owned.push(folded.bend);
        rawOwned.push(...folded.onLine, ...folded.onOther, ...folded.rim);
      }
      const middleMoved = middles.map(piece => JogOps.moveClassified(piece.raw, placement.middleMove, step, classify));
      const farMoved = JogOps.moveClassified(farPieces[0].raw, placement.farMove, step, classify);
      for (const moved of [...middleMoved, farMoved]) {
        owned.push(moved.solid);
        rawOwned.push(...moved.faces.map(face => face.raw));
      }
      // Where the flat is shorter, the slab between the second strip and the far side is cut off.
      for (const piece of added < 0 ? inRegion(4) : []) {
        JogOps.removeAll(piece.raw, step);
      }
      // Where it is longer, a prism of the wall's section fills the gap the far side left.
      const prism = added > 0
        ? JogOps.prismAt(farPieces[0].raw, 3, run, towardsMoving.multiply(added), placement.gapMove, classify)
        : null;
      if (prism) {
        owned.push(prism.solid);
        rawOwned.push(...prism.faces.map(face => face.raw));
      }
      history.Merge(step);

      const movers = [...middleMoved.map(moved => moved.solid), ...secondBends.map(folded => folded.bend), farMoved.solid, ...(prism ? [prism.solid] : [])];
      JogOps.refuseCollision(fixed, firstBends.map(folded => folded.bend), movers, [farMoved.solid, ...(prism ? [prism.solid] : [])]);

      const inputs = [fixed, ...firstBends.map(folded => folded.bend), ...middleMoved.map(moved => moved.solid),
        ...secondBends.map(folded => folded.bend), farMoved.solid, ...(prism ? [prism.solid] : [])];
      fused = BooleanOps.fuse(inputs);
      const solids = fused.result.filter(shape => shape.isSolid()) as Solid[];
      if (solids.length !== 1 || fused.result.length !== 1) {
        fused.result.forEach(shape => shape.dispose());
        throw JogOps.runsIntoPart();
      }
      const result = solids[0];
      try {
        requireValidSolid(result.getShape(), "jog result", 1);
      } catch {
        result.dispose();
        throw new BuildError("The jog could not be made here.", "Move the line, or change the offset, the radius or the angle.");
      }
      const joined = FoldOps.historyOf(fused.maker, inputs.map(piece => piece.getShape()));
      history.Merge(joined);
      joined.delete();

      const maker = fused.maker;
      const images = (raw: TopoDS_Shape): Face[] => FoldOps.imagesIn(result, raw, maker);
      const all = (raws: TopoDS_Shape[]) => FoldOps.unique(raws.flatMap(images));
      const byKind = (moves: { faces: Classified[] }[], kind: FoldFaceKind) =>
        all(moves.flatMap(moved => moved.faces.filter(face => face.kind === kind).map(face => face.raw)));
      const farParts = [farMoved, ...(prism ? [prism] : [])];
      const out: JogResult = {
        ...placement,
        solid: result,
        history,
        bends: [
          { onLine: all(firstBends.flatMap(folded => folded.onLine)), onOther: all(firstBends.flatMap(folded => folded.onOther)) },
          { onLine: all(secondBends.flatMap(folded => folded.onLine)), onOther: all(secondBends.flatMap(folded => folded.onOther)) },
        ],
        bendRim: all([...firstBends, ...secondBends].flatMap(folded => folded.rim)),
        middleWall: { onLine: byKind(middleMoved, 'line-side'), onOther: byKind(middleMoved, 'other-side') },
        farWall: { onLine: byKind(farParts, 'line-side'), onOther: byKind(farParts, 'other-side') },
        moved: all([...middleMoved, ...farParts].flatMap(moved => moved.faces.map(face => face.raw))),
        stayed: all(fixed.getFaces().map(face => face.getShape())),
      };
      return out;
    } catch (error) {
      history.delete();
      throw error;
    } finally {
      fused?.dispose();
      owned.forEach(shape => shape.dispose());
      Explorer.deleteAll(rawOwned);
      tools.forEach(tool => tool.delete());
      run?.release();
    }
  }

  /** The layout of `spec`, or the refusal of an offset too small for its two bends, naming the smallest that fits. */
  static layoutOf(spec: Pick<JogSpec, 'offset' | 'measure' | 'angle' | 'radius' | 'thickness' | 'kFactor' | 'unit'>): JogLayout {
    const layout = JogLayouts.of(spec);
    if ('tooSmall' in layout) {
      const minimum = `${FoldOps.show(layout.tooSmall)} ${spec.unit}`;
      throw new BuildError(
        `The offset must be more than ${minimum} for two bends of this radius and angle.`,
        `Use an offset of more than ${minimum}, or a smaller radius or angle.`,
      );
    }
    return layout;
  }

  // --- the layout --------------------------------------------------------

  private static foldSpec(spec: JogSpec): FoldSpec {
    return {
      face: spec.face,
      from: spec.from,
      to: spec.to,
      thickness: spec.thickness,
      radius: spec.radius,
      kFactor: spec.kFactor,
      angle: spec.angle,
      flip: spec.flip,
      keep: spec.keep,
      align: 'center',
      kindOf: spec.kindOf,
      unit: spec.unit,
      lineName: 'jog line',
    };
  }

  /** The layout, both bends' frames as folded, and the moves of the middle wall and the far side. */
  private static placement(spec: JogSpec, line: FoldLine, towardsMoving: Vector3d): JogPlacement {
    const layout = JogOps.layoutOf(spec);
    const [first, second] = layout.strips;
    const one = FoldOps.bendAt(line, towardsMoving, first[0], spec);
    const two = FoldOps.bendAt(line, towardsMoving, second[0], { ...spec, flip: !spec.flip });
    const middleMove = one.move;
    const frame2: BendFrame = {
      origin: middleMove.transformPoint(two.frame.origin),
      axis: middleMove.transformVector(two.frame.axis).normalize(),
      start: middleMove.transformVector(two.frame.start).normalize(),
      angle: two.frame.angle,
    };
    const added = JogOps.added(spec, layout);
    const gapMove = middleMove.multiply(two.move);
    const farMove = gapMove.multiply(Matrix4.fromTranslationVector(towardsMoving.multiply(added)));
    const middleAt = (line.span[0] + line.span[1]) / 2;
    return {
      layout,
      frames: [one.frame, frame2],
      middleMove,
      farMove,
      gapMove,
      middle: line.from.add(line.along.multiply(middleAt)),
      along: line.along,
      towardsMoving,
      normal: line.normal,
      length: line.span[1] - line.span[0],
    };
  }

  /** How far the far side is moved along the wall in the flat: the layout's `added` with `fixedLength`, beyond a tolerance; else 0. */
  private static added(spec: Pick<JogSpec, 'fixedLength'>, layout: JogLayout): number {
    return spec.fixedLength && Math.abs(layout.added) > mmTol(1e-6) ? layout.added : 0;
  }

  // --- the room on the wall ---------------------------------------------

  /** How much flat wall the jog needs past the line: to the end of its second strip, and of the slab cut off where the flat is shorter. */
  private static needs(layout: JogLayout, added: number): number {
    return layout.strips[1][1] + Math.max(0, -added);
  }

  /** How far the wall reaches from the line's middle, along `direction` in its plane. */
  private static reach(face: Face, middle: Point, direction: Vector3d): number {
    const stretches = FoldOps.segmentsOn(face.getShape() as TopoDS_Face, middle, direction);
    const tolerance = mmTol(1e-6);
    const holding = stretches.find(([lo, hi]) => lo <= tolerance && hi >= -tolerance);
    return holding ? Math.max(0, holding[1]) : 0;
  }

  /** Refuses a jog the wall has no room for past the line, before anything is cut. */
  private static requireRoom(solid: Solid, spec: JogSpec, line: FoldLine, towardsMoving: Vector3d, layout: JogLayout, added: number): void {
    const middle = line.from.add(line.along.multiply((line.span[0] + line.span[1]) / 2));
    const room = JogOps.reach(spec.face, middle, towardsMoving);
    if (room <= JogOps.needs(layout, added) + mmTol(1e-4)) {
      throw JogOps.farRefusal(solid, spec, line, towardsMoving, layout, added);
    }
  }

  /**
   * The refusal of a jog whose far side does not fit: off the wall, or into
   * a bend (what lies past the wall's edge beyond the line's middle), with
   * the room there is and what would fit.
   */
  private static farRefusal(
    solid: Solid,
    spec: JogSpec,
    line: FoldLine,
    towardsMoving: Vector3d,
    layout: JogLayout,
    added: number,
    intoBend = false,
  ): JogRefusal {
    const middle = line.from.add(line.along.multiply((line.span[0] + line.span[1]) / 2));
    const room = JogOps.reach(spec.face, middle, towardsMoving);
    let bend = intoBend;
    if (!bend) {
      const edge = middle.add(towardsMoving.multiply(room));
      for (const neighbour of FoldOps.facesBeyond(solid, spec.face.getShape() as TopoDS_Face, edge)) {
        const kind = spec.kindOf(neighbour);
        neighbour.delete();
        bend ||= kind === 'bend' || kind === 'other-wall';
      }
    }
    const show = (value: number) => `${FoldOps.show(value)} ${spec.unit}`;
    const under = JogOps.largestOffset(spec, room);
    const behind = JogOps.reach(spec.face, middle, towardsMoving.negate());
    const otherFits = under === null
      && behind > JogOps.needs(layout, added) + mmTol(1e-4)
      && room > layout.allowance / 2;
    return new JogRefusal(
      bend ? 'into-bend' : 'off-wall',
      show(JogOps.needs(layout, added)),
      show(room),
      under === null ? null : show(under),
      otherFits ? (spec.keep === 'larger' ? 'other' : 'larger') : null,
    );
  }

  /**
   * The largest offset whose jog fits in `room` past the line (exclusive),
   * or null when even the smallest does not: what the jog needs grows with
   * the middle wall, so the middle wall that just fits is found by halving.
   */
  private static largestOffset(spec: JogSpec, room: number): number | null {
    const lowest = JogLayouts.minimum(spec.measure, spec.angle, spec.radius, spec.thickness);
    const at = (offset: number) => {
      const layout = JogLayouts.of({ ...spec, offset });
      return 'tooSmall' in layout ? null : layout;
    };
    const fits = (offset: number) => {
      const layout = at(offset);
      return layout !== null && JogOps.needs(layout, JogOps.added(spec, layout)) < room - mmTol(1e-4);
    };
    let lo = lowest + mmTol(2e-3);
    if (!fits(lo)) {
      return null;
    }
    let hi = Math.max(spec.offset, lo);
    if (fits(hi)) {
      return null;
    }
    for (let i = 0; i < 60; i++) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    // Rounded down, so the offset named fits.
    return Math.floor(lo * 1000) / 1000;
  }

  private static firstBendRefusal(spec: JogSpec, layout: JogLayout): JogRefusal {
    return new JogRefusal('first-bend', `${FoldOps.show(layout.allowance)} ${spec.unit}`, null, null, null);
  }

  private static runsIntoPart(): BuildError {
    return new BuildError("The jog runs into the part.", "Change the offset or the angle, flip the jog, or keep the other side.");
  }

  // --- the pieces -------------------------------------------------------

  /**
   * Each piece of the split with the stretch it lies in, read from its caps
   * — a cap of cut `j` looking along the cut's normal closes a piece before
   * it, looking against it one after it. Null when a piece has no cap or
   * caps of two stretches: the cuts do not part the wall cleanly.
   */
  private static regionsOf(run: SplitRun, tools: number): Placed[] | null {
    const out: Placed[] = [];
    for (const piece of run.pieces) {
      const regions = new Set(piece.caps.map(cap => cap.outward > 0 ? cap.tool : cap.tool + 1));
      if (regions.size !== 1) {
        return null;
      }
      const region = [...regions][0];
      if (region < 0 || region > tools) {
        return null;
      }
      out.push({ piece, region });
    }
    return out;
  }

  /** `raw` moved by `matrix`, every face and edge recorded onto `history`; each moved face with what its source was. */
  private static moveClassified(
    raw: TopoDS_Shape,
    matrix: Matrix4,
    history: BRepTools_History,
    classify: (face: TopoDS_Shape) => Classified,
  ): { solid: Solid; faces: Classified[] } {
    const oc = getOC();
    const sources = Explorer.findShapes(raw, oc.TopAbs_ShapeEnum.TopAbs_FACE as TopAbs_ShapeEnum);
    try {
      const kinds = sources.map(face => classify(face).kind);
      const { moved, faces } = FoldOps.moveRecorded(raw, matrix, history);
      return { solid: moved, faces: faces.map((face, at) => ({ raw: face, kind: kinds[at] })) };
    } finally {
      Explorer.deleteAll(sources);
    }
  }

  /** Every face and edge of `raw` recorded as removed. */
  private static removeAll(raw: TopoDS_Shape, history: BRepTools_History): void {
    const oc = getOC();
    for (const kind of [oc.TopAbs_ShapeEnum.TopAbs_FACE, oc.TopAbs_ShapeEnum.TopAbs_EDGE] as TopAbs_ShapeEnum[]) {
      Explorer.withShapes(raw, kind, subs => subs.forEach(sub => history.Remove(sub)));
    }
  }

  /**
   * The prism that fills the gap the far side leaves when it is moved along
   * the wall by `shift` in the flat: the far piece's caps of cut `tool`
   * (the wall's section there) swept by `shift`, then moved by `matrix`.
   * Each of its side faces is what the far piece's face beside its edge
   * was: a skin of the wall on either side, or a narrow face.
   */
  private static prismAt(
    far: TopoDS_Shape,
    tool: number,
    run: SplitRun,
    shift: Vector3d,
    matrix: Matrix4,
    classify: (face: TopoDS_Shape) => Classified,
  ): { solid: Solid; faces: Classified[] } {
    const oc = getOC();
    const FACE = oc.TopAbs_ShapeEnum.TopAbs_FACE as TopAbs_ShapeEnum;
    const EDGE = oc.TopAbs_ShapeEnum.TopAbs_EDGE as TopAbs_ShapeEnum;
    const farFaces = Explorer.findShapes<TopoDS_Face>(far, FACE);
    const caps = farFaces.filter(face => run.capTool(face) === tool);
    const sides = farFaces.filter(face => run.capTool(face) < 0);
    const [vec, disposeVec] = Convert.toGpVec(shift);
    const builder = new oc.BRep_Builder();
    const compound = new oc.TopoDS_Compound();
    const kinds: { raw: TopoDS_Shape; kind: FoldFaceKind | 'cap' }[] = [];
    const makers: { delete(): void }[] = [];
    try {
      builder.MakeCompound(compound);
      for (const cap of caps) {
        const maker = new oc.BRepPrimAPI_MakePrism(cap, vec, true, true);
        makers.push(maker);
        builder.Add(compound, maker.Shape());
        Explorer.withShapes(cap, EDGE, edges => {
          for (const edge of edges) {
            const beside = sides.find(face => FoldOps.hasEdge(face, edge));
            const kind = beside ? classify(beside).kind : 'rim';
            for (const generated of ShapeOps.shapeListToArray(maker.Generated(edge))) {
              kinds.push({ raw: generated, kind });
            }
          }
        });
      }
      const solids = Explorer.findShapes(compound, oc.TopAbs_ShapeEnum.TopAbs_SOLID as TopAbs_ShapeEnum);
      let joined: TopoDS_Shape;
      try {
        joined = solids.length === 1 ? solids[0].Oriented(solids[0].Orientation()) : compound.Oriented(compound.Orientation());
      } finally {
        Explorer.deleteAll(solids);
      }
      const [trsf, disposeTrsf] = Convert.toGpTrsf(matrix);
      const transformer = new oc.BRepBuilderAPI_Transform(trsf);
      try {
        transformer.Perform(joined, true);
        const moved = ShapeFactory.adopt(transformer.Shape()) as Solid;
        const faces = kinds.map(entry => ({ raw: transformer.ModifiedShape(entry.raw) as TopoDS_Shape, kind: entry.kind }));
        return { solid: moved, faces };
      } finally {
        transformer.delete();
        disposeTrsf();
        joined.delete();
      }
    } finally {
      Explorer.deleteAll(kinds.map(entry => entry.raw));
      makers.forEach(maker => maker.delete());
      compound.delete();
      builder.delete();
      disposeVec();
      Explorer.deleteAll(farFaces);
    }
  }

  /** Refuses a moved piece that shares volume with the side that stays, or the far side one sharing volume with the first bend. */
  private static refuseCollision(fixed: Solid, firstBends: Solid[], movers: Solid[], far: Solid[]): void {
    const pairs: [Solid, Solid][] = [
      ...movers.map((mover): [Solid, Solid] => [mover, fixed]),
      ...far.flatMap(piece => firstBends.map((bend): [Solid, Solid] => [piece, bend])),
    ];
    for (const [a, b] of pairs) {
      let shared = 0;
      try {
        shared = ShapeInterference.commonVolume(a.getShape(), b.getShape());
      } catch {
        continue;
      }
      if (shared > mmTol3(1e-6)) {
        throw JogOps.runsIntoPart();
      }
    }
  }
}
