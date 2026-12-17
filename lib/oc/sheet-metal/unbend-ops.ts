import type { BRepTools_History, TopAbs_ShapeEnum, TopoDS_Edge, TopoDS_Face, TopoDS_Shape } from "ocjs-fluidcad";
import { getOC } from "../init.js";
import { Convert } from "../convert.js";
import { Explorer } from "../explorer.js";
import { FaceOps } from "../face-ops.js";
import { ShapeOps } from "../shape-ops.js";
import { BooleanOps } from "../boolean-ops.js";
import { ShapeProps } from "../props.js";
import { ShapeInterference } from "../shape-interference.js";
import { ThickenOps } from "../thicken-ops.js";
import { requireValidSolid } from "../solid-validation.js";
import { BendZone, type BendFrame } from "./bend-zone.js";
import { FoldOps, type SplitPiece, type SplitRun, type StripFaces } from "./fold-ops.js";
import { BuildError } from "../../common/build-error.js";
import { Face } from "../../common/face.js";
import { Solid } from "../../common/solid.js";
import type { SheetSide } from "../../features/sheet-metal/sheet-record.js";
import { Matrix4 } from "../../math/matrix4.js";
import type { Point } from "../../math/point.js";
import type { Vector3d } from "../../math/vector3d.js";
import { mmTol, mmTol3 } from "../../units/tolerance.js";

/**
 * One bend as an unbend laid it flat, in the coordinates it was laid flat
 * in: everything a rebend reads to fold it back (D1, §13). Nothing here is
 * read off the flat part again.
 */
export type FlatStrip = {
  /** The bend's axis and the line it starts on, seen from the side that stays; it turns right-handed through `frame.angle`. */
  frame: BendFrame;
  /** The inside radius. */
  radius: number;
  kFactor: number;
  thickness: number;
  /** The side of the sheet the bend's inside face is on. */
  insideOn: SheetSide;
  /** How far the bend runs along its axis, measured from the frame's origin. */
  reach: [number, number];
  /** The move the side beyond the bend took; null when nothing lay beyond it (a roll's free end). */
  move: Matrix4 | null;
  /** The bend's id in the sheet model when it was laid flat. */
  bend: number;
  /** What the bend was crossed from, and what lay beyond it, by id in the sheet model then. */
  near: SheetNode | null;
  far: SheetNode[];
};

/** A wall or a bend of the sheet model, by id. */
export type SheetNode = { kind: 'wall' | 'bend'; id: number };

/** What a face of the solid is while bends are laid flat or folded back: a face of a wall (by a key) or of a bend on one side, or a narrow face. */
export type SheetRole =
  | { kind: 'wall'; key: string; side: SheetSide }
  | { kind: 'bend'; id: number; side: SheetSide }
  | { kind: 'rim' };

/** One step of a run, read in the run's result. */
export type StripStep = { inside: Face[]; outside: Face[]; rim: Face[]; moved: Face[]; from: SheetRole[] };

/** A run of unbends or rebends: the new solid, its history from the input, and what each of its faces is. The caller disposes it. */
export type StripRun = {
  solid: Solid;
  /** From the input solid to `solid`, every step in turn. */
  history: BRepTools_History;
  roles: Map<Face, SheetRole>;
  /**
   * Per step, in the order they ran: the faces it made of the strip, on the
   * inside and outside of the sheet, and its narrow faces; the faces of the
   * side beyond that it moved — all as faces of `solid`; and what the faces
   * of the strip were before the step.
   */
  steps: StripStep[];
  dispose(): void;
};

/** What one step does to a strip piece's face on the inside of the sheet. */
type Remake = (inside: Face, frame: BendFrame, developed: number, track: (source: TopoDS_Edge, image: TopoDS_Edge) => void) => Face;

/** One step laid out: where the strip is, how its inside face is remade, how the side beyond moves, how the pieces join. */
type StepPlan = {
  strip: FlatStrip;
  /** The cut on the side that stays, and the cut on the side beyond (none for a roll). */
  tools: TopoDS_Face[];
  remake: Remake;
  move: Matrix4 | null;
  keepFaces: boolean;
  /** What each face of the solid is to this step. */
  kindOf: (face: TopoDS_Face) => 'inside' | 'outside' | 'rim' | 'other';
  /** The strip piece's faces read, before it is remade: refuse it here (rebend's prism test). */
  check?: (piece: PieceRead) => void;
  refuseCut: () => BuildError;
  refuseCollision: () => BuildError;
  refuseFaces: (faces: TopoDS_Shape[]) => BuildError;
};

/** A strip piece's faces sorted. */
type PieceRead = {
  piece: SplitPiece;
  inside: TopoDS_Face[];
  outside: TopoDS_Face[];
  rim: TopoDS_Face[];
  caps: TopoDS_Face[][];
  /** Faces of the input whose pieces are on the strip and are none of its own. */
  stray: TopoDS_Shape[];
  /** The input face each face of the piece is a piece of. */
  origin: Map<TopoDS_Face, TopoDS_Shape>;
};

/**
 * Lays bends of a sheet metal solid flat, and folds such strips back — the
 * kernel side of `unbend()` and `rebend()`, one bend at a time, with the
 * history of every face and edge (the composite of step 16, see
 * {@link FoldOps}).
 *
 * **Unbend** of one bend: the solid is split at the bend's two tangent
 * planes, square to the sheet where the bend starts and where it ends; the
 * piece between, the bend, is replaced by its development — its inside face
 * laid flat ({@link BendZone.flatten}) and thickened through the sheet —
 * and the side beyond is moved by the move the flat pattern gives it
 * (`shift · turn`), so it lies flat beside the strip. The three are joined
 * with their faces kept apart: the seams between the strip and its walls
 * stay, so a face of a wall picked before stays that face.
 *
 * **Rebend** is the same, backwards, from the strip's place as the unbend
 * recorded it: split at the strip's two edges, the strip's inside face
 * wrapped back onto the bend's cylinder ({@link BendZone.fold}) and
 * thickened, the side beyond moved back, the pieces joined and merged.
 * A strip that is no longer one sheet thick and square through cannot be
 * folded, and is refused with the faces that are in the way.
 */
export class UnbendOps {
  /** Lays `strips` flat on `solid`, one after another. `roles` says what each face of `solid` is. */
  static unbend(solid: Solid, strips: FlatStrip[], roles: Map<Face, SheetRole>, names: UnbendNames): StripRun {
    return UnbendOps.runAll(solid, strips, roles, (current, strip, at, kindOf) => ({
      strip,
      tools: UnbendOps.bendCuts(strip),
      remake: (inside, frame, developed, track) => BendZone.flatten(inside, frame, developed, Matrix4.identity(), track),
      move: strip.move,
      keepFaces: true,
      kindOf: face => {
        const role = kindOf(face);
        if (role?.kind === 'bend' && role.id === strip.bend) {
          return role.side === strip.insideOn ? 'inside' : 'outside';
        }
        return role?.kind === 'rim' ? 'rim' : 'other';
      },
      refuseCut: () => names.joined(at),
      refuseCollision: () => names.overlap(at),
      refuseFaces: faces => names.notFlat(at, faces),
      check: read => UnbendOps.checkBent(read, strip, faces => names.notFlat(at, faces)),
    }), (role, strip) => ({ kind: 'wall', key: `bend-${strip.bend}`, side: role }));
  }

  /**
   * Folds `strips` back on `solid`, the last first. `othersFlat` says
   * strips of another unbend still lie flat on the solid: its faces are
   * then kept apart to the end, as the unbend left them, and merged by the
   * rebend that folds the last of them.
   */
  static rebend(solid: Solid, strips: FlatStrip[], roles: Map<Face, SheetRole>, names: RebendNames, othersFlat = false): StripRun {
    const reversed = [...strips].reverse();
    return UnbendOps.runAll(solid, reversed, roles, (current, strip, at, kindOf) => ({
      strip,
      tools: UnbendOps.stripCuts(strip),
      remake: (inside, frame, developed, track) => BendZone.fold(inside, frame, developed, Matrix4.identity(), strip.radius, track),
      move: strip.move ? strip.move.inverse() : null,
      // While a strip still lies flat beside its walls, merging faces would join a wall, that strip and the
      // wall beyond it into one face, and the fold of that strip would part it into faces whose history names
      // all three. The faces are merged once, when every strip is folded.
      keepFaces: othersFlat || at < reversed.length - 1,
      kindOf: face => {
        const role = kindOf(face);
        if (role?.kind === 'wall') {
          return role.side === strip.insideOn ? 'inside' : 'outside';
        }
        return role?.kind === 'rim' ? 'rim' : 'other';
      },
      check: read => UnbendOps.checkFlat(read, strip, faces => names.notFoldable(strips.length - 1 - at, faces)),
      refuseCut: () => names.joined(strips.length - 1 - at),
      refuseCollision: () => names.collides(strips.length - 1 - at),
      refuseFaces: faces => names.notFoldable(strips.length - 1 - at, faces),
    }), (side, strip) => ({ kind: 'bend', id: strip.bend, side }));
  }

  /** The development's width: the developed radius times the angle. */
  static widthOf(strip: FlatStrip): number {
    return UnbendOps.developed(strip) * strip.frame.angle * Math.PI / 180;
  }

  static developed(strip: { radius: number; kFactor: number; thickness: number }): number {
    return strip.radius + strip.kFactor * strip.thickness;
  }

  /** `frame` moved by `matrix`, a rigid move. */
  static moveFrame(frame: BendFrame, matrix: Matrix4): BendFrame {
    return {
      origin: matrix.transformPoint(frame.origin),
      axis: matrix.transformVector(frame.axis).normalize(),
      start: matrix.transformVector(frame.start).normalize(),
      angle: frame.angle,
    };
  }

  /** How far `faces` reach along the axis of `frame`, measured from its origin, exactly. */
  static reachOf(faces: Face[], frame: BendFrame): [number, number] {
    const oc = getOC();
    const across = frame.axis.cross(frame.start).normalize();
    const toLocal = Matrix4.fromBasis(frame.start, across, frame.axis, frame.origin).inverse();
    const compound = ShapeOps.makeCompoundRaw(faces.map(face => face.getShape()));
    const [trsf, disposeTrsf] = Convert.toGpTrsf(toLocal);
    const location = new oc.TopLoc_Location(trsf);
    try {
      const moved = compound.Moved(location, false);
      try {
        const box = ShapeOps.getExactBoundingBoxRaw(moved);
        return [box.minZ, box.maxZ];
      } finally {
        moved.delete();
      }
    } finally {
      compound.delete();
      location.delete();
      disposeTrsf();
    }
  }

  // --- the run ----------------------------------------------------------

  private static runAll(
    solid: Solid,
    strips: FlatStrip[],
    roles: Map<Face, SheetRole>,
    plan: (current: Solid, strip: FlatStrip, at: number, kindOf: (face: TopoDS_Face) => SheetRole | undefined) => StepPlan,
    stripRole: (side: SheetSide, strip: FlatStrip) => SheetRole,
  ): StripRun {
    const oc = getOC();
    const total = new oc.BRepTools_History();
    const made: Solid[] = [];
    let current = solid;
    let currentRoles = roles;
    const steps: StripStep[] = [];
    let done = false;
    try {
      for (let at = 0; at < strips.length; at++) {
        const strip = strips[at];
        const roleOf = (raw: TopoDS_Face) => {
          const own = current.getFace(raw);
          return own ? currentRoles.get(own) : undefined;
        };
        const step = plan(current, strip, at, roleOf);
        let result: StepResult;
        try {
          result = UnbendOps.step(current, step);
        } finally {
          step.tools.forEach(tool => tool.delete());
        }
        made.push(result.solid);
        total.Merge(result.history);
        const from = result.from.map(raw => roleOf(raw as TopoDS_Face)).filter((role): role is SheetRole => role !== undefined);
        const follow = (faces: Face[]) => UnbendOps.follow(faces, result.history, result.solid);
        const next = new Map<Face, SheetRole>();
        const insideSide = strip.insideOn;
        const outsideSide: SheetSide = insideSide === 'a' ? 'b' : 'a';
        result.inside.forEach(face => next.set(face, stripRole(insideSide, strip)));
        result.outside.forEach(face => next.set(face, stripRole(outsideSide, strip)));
        result.rim.forEach(face => { if (!next.has(face)) next.set(face, { kind: 'rim' }); });
        for (const [own, role] of currentRoles) {
          for (const image of follow([own])) {
            if (!next.has(image)) {
              next.set(image, role);
            }
          }
        }
        for (const own of result.solid.getFaces()) {
          if (!next.has(own)) {
            next.set(own, { kind: 'rim' });
          }
        }
        for (const earlier of steps) {
          earlier.inside = follow(earlier.inside);
          earlier.outside = follow(earlier.outside);
          earlier.rim = follow(earlier.rim);
          earlier.moved = follow(earlier.moved);
        }
        steps.push({ inside: result.inside, outside: result.outside, rim: result.rim, moved: result.moved, from });
        result.history.delete();
        currentRoles = next;
        current = result.solid;
      }
      const finalSolid = current;
      const out: StripRun = {
        solid: finalSolid,
        history: total,
        roles: currentRoles,
        steps,
        dispose: () => {
          total.delete();
          made.filter(shape => shape !== finalSolid).forEach(shape => shape.dispose());
        },
      };
      done = true;
      return out;
    } finally {
      if (!done) {
        total.delete();
        made.forEach(shape => shape.dispose());
      }
    }
  }

  /** One strip: split, remade, the side beyond moved, joined. */
  private static step(solid: Solid, plan: StepPlan): StepResult {
    const oc = getOC();
    const strip = plan.strip;
    const cut = UnbendOps.cutAt(solid, plan.tools);
    if (!cut) {
      throw plan.refuseCut();
    }
    const owned: { dispose(): void }[] = [];
    const history = new oc.BRepTools_History();
    const pieceFaces: TopoDS_Face[] = [];
    let fused: ReturnType<typeof BooleanOps.fuse> | null = null;
    let kept = false;
    const onInside: TopoDS_Face[] = [];
    const onOutside: TopoDS_Face[] = [];
    const rimFaces: TopoDS_Face[] = [];
    let movedFaces: TopoDS_Shape[] = [];
    try {
      const splitHistory = cut.run.splitter.History() as BRepTools_History;
      history.Merge(splitHistory);
      splitHistory.delete();
      const stepHistory = new oc.BRepTools_History();
      owned.push({ dispose: () => stepHistory.delete() });

      const fixed = Solid.fromTopoDSSolid(Explorer.toSolid(cut.fixed.raw));
      owned.push(fixed);

      // Each piece of strip: its faces sorted, refused when anything but the strip's own is on it.
      const origins = FoldOps.originsIn(solid.getShape(), cut.run);
      const reads: PieceRead[] = [];
      for (const piece of cut.strips) {
        const read = UnbendOps.readPiece(piece, cut.run, origins, plan.kindOf, pieceFaces);
        if (read.stray.length > 0) {
          throw plan.refuseFaces(read.stray);
        }
        if (read.inside.length !== 1 || read.outside.length !== 1) {
          throw plan.refuseFaces([...read.inside, ...read.outside].map(face => read.origin.get(face) ?? face));
        }
        plan.check?.(read);
        reads.push(read);
      }

      // Each piece remade: its inside face carried across, thickened through the sheet.
      const developed = UnbendOps.developed(strip);
      const made: Solid[] = [];
      for (const read of reads) {
        const tracked: [TopoDS_Edge, TopoDS_Edge][] = [];
        const inside = Face.fromTopoDSFace(oc.TopoDS.Face(read.inside[0]));
        let remade: Face;
        try {
          remade = plan.remake(inside, strip.frame, developed, (source, image) => tracked.push([source, image]));
        } catch {
          tracked.forEach(([a, b]) => { a.delete(); b.delete(); });
          throw plan.refuseFaces([read.origin.get(read.inside[0]) ?? read.inside[0]]);
        } finally {
          inside.dispose();
        }
        let thick: Solid[] = [];
        try {
          thick = ThickenOps.simpleSolids(remade.getShape(), -strip.thickness, "strip");
        } catch {
          thick = [];
        }
        if (thick.length !== 1) {
          thick.forEach(piece => piece.dispose());
          remade.dispose();
          tracked.forEach(([a, b]) => { a.delete(); b.delete(); });
          throw plan.refuseFaces([read.origin.get(read.inside[0]) ?? read.inside[0]]);
        }
        const local = new oc.BRepTools_History();
        let solidPiece = thick[0];
        const ownInside: TopoDS_Face[] = [];
        const ownOutside: TopoDS_Face[] = [];
        const ownRim: TopoDS_Face[] = [];
        try {
          const faces: StripFaces = { piece: read.piece.raw, lineSide: read.inside[0], otherSide: read.outside[0], rim: read.rim, caps: read.caps };
          FoldOps.recordStrip(local, solidPiece, remade, faces, tracked, ownInside, ownOutside, ownRim);
          const direct = FoldOps.direct(solidPiece, local);
          if (direct) {
            solidPiece.dispose();
            solidPiece = direct.solid;
            for (const list of [ownInside, ownOutside, ownRim]) {
              list.forEach((face, index) => { list[index] = direct.image(face); face.delete(); });
            }
            direct.release();
          }
          stepHistory.Merge(local);
        } finally {
          local.delete();
          remade.dispose();
          tracked.forEach(([a, b]) => { a.delete(); b.delete(); });
        }
        made.push(solidPiece);
        owned.push(solidPiece);
        onInside.push(...ownInside);
        onOutside.push(...ownOutside);
        rimFaces.push(...ownRim);
      }

      // The side beyond, moved, every face and edge recorded.
      let moved: Solid | null = null;
      if (cut.moving) {
        if (!plan.move) {
          throw plan.refuseCut();
        }
        const done = FoldOps.moveRecorded(cut.moving.raw, plan.move, stepHistory);
        moved = done.moved;
        movedFaces = done.faces;
        owned.push(moved);
      }
      history.Merge(stepHistory);

      if (moved) {
        let shared = 0;
        try {
          shared = ShapeInterference.commonVolume(moved.getShape(), fixed.getShape());
        } catch {
          shared = 0;
        }
        if (shared > mmTol3(1e-6)) {
          throw plan.refuseCollision();
        }
      }

      const pieces = [fixed, ...made, ...(moved ? [moved] : [])];
      fused = BooleanOps.fuse(pieces, { keepFaces: plan.keepFaces });
      const solids = fused.result.filter(shape => shape.isSolid()) as Solid[];
      if (solids.length !== 1 || fused.result.length !== 1) {
        fused.result.forEach(shape => shape.dispose());
        throw plan.refuseCollision();
      }
      const result = solids[0];
      try {
        requireValidSolid(result.getShape(), "unbend result", 1);
      } catch {
        result.dispose();
        throw plan.refuseCut();
      }
      const joined = FoldOps.historyOf(fused.maker, pieces.map(piece => piece.getShape()));
      history.Merge(joined);
      joined.delete();
      if (plan.keepFaces) {
        result.markNoSimplify();
      }
      const images = (raw: TopoDS_Shape): Face[] => FoldOps.imagesIn(result, raw, fused!.maker);
      const out: StepResult = {
        solid: result,
        history,
        inside: FoldOps.unique(onInside.flatMap(images)),
        outside: FoldOps.unique(onOutside.flatMap(images)),
        rim: FoldOps.unique(rimFaces.flatMap(images)),
        moved: FoldOps.unique(movedFaces.flatMap(images)),
        from: reads.flatMap(read => [read.inside[0], read.outside[0], ...read.rim].map(face => read.origin.get(face)!)),
      };
      kept = true;
      return out;
    } finally {
      fused?.dispose();
      if (!kept) {
        history.delete();
      }
      owned.forEach(shape => shape.dispose());
      onInside.forEach(face => face.delete());
      onOutside.forEach(face => face.delete());
      rimFaces.forEach(face => face.delete());
      movedFaces.forEach(face => face.delete());
      Explorer.deleteAll(pieceFaces);
      cut.release();
    }
  }

  /** The solid split by `tools`, read as the side that stays, the strip's pieces and the side beyond; null when it does not read so. */
  private static cutAt(solid: Solid, tools: TopoDS_Face[]): { run: SplitRun; fixed: SplitPiece; moving: SplitPiece | null; strips: SplitPiece[]; release(): void } | null {
    const run = FoldOps.split(solid.getShape(), tools);
    const two = tools.length === 2;
    const fixed = run.pieces.filter(piece => FoldOps.capsOf(piece, 0, 1) && !(two && FoldOps.capsOf(piece, 1, -1)));
    const moving = two ? run.pieces.filter(piece => FoldOps.capsOf(piece, 1, -1) && !FoldOps.capsOf(piece, 0, 1)) : [];
    const strips = run.pieces.filter(piece => FoldOps.capsOf(piece, 0, -1) && (!two || FoldOps.capsOf(piece, 1, 1))
      && !FoldOps.capsOf(piece, 0, 1));
    const joined = two && run.pieces.some(piece => FoldOps.capsOf(piece, 0, 1) && FoldOps.capsOf(piece, 1, -1));
    if (joined || fixed.length !== 1 || (two && moving.length !== 1) || strips.length === 0
      || fixed.length + moving.length + strips.length !== run.pieces.length) {
      run.release();
      return null;
    }
    return { run, fixed: fixed[0], moving: moving[0] ?? null, strips, release: () => run.release() };
  }

  /** A strip piece's faces sorted by what the input face each is a piece of is to the step. */
  private static readPiece(
    piece: SplitPiece,
    run: SplitRun,
    origins: { source: TopoDS_Shape; images: TopoDS_Shape[] }[],
    kindOf: (face: TopoDS_Face) => 'inside' | 'outside' | 'rim' | 'other',
    owned: TopoDS_Face[],
  ): PieceRead {
    const oc = getOC();
    const faces = Explorer.findShapes<TopoDS_Face>(piece.raw, oc.TopAbs_ShapeEnum.TopAbs_FACE as TopAbs_ShapeEnum);
    owned.push(...faces);
    const read: PieceRead = { piece, inside: [], outside: [], rim: [], caps: [[], []], stray: [], origin: new Map() };
    for (const face of faces) {
      const tool = run.capTool(face);
      if (tool >= 0) {
        read.caps[tool].push(face);
        continue;
      }
      const origin = origins.find(entry => entry.images.some(image => image.IsSame(face)));
      if (!origin) {
        read.stray.push(face);
        continue;
      }
      read.origin.set(face, origin.source);
      const kind = kindOf(oc.TopoDS.Face(origin.source));
      if (kind === 'inside') {
        read.inside.push(face);
      } else if (kind === 'outside') {
        read.outside.push(face);
      } else if (kind === 'rim') {
        read.rim.push(face);
      } else {
        read.stray.push(origin.source);
      }
    }
    // A narrow face goes through the sheet: it meets the strip's face on both sides.
    if (read.stray.length === 0 && read.inside.length === 1 && read.outside.length === 1) {
      for (const rim of read.rim) {
        if (!FoldOps.sharedEdge(rim, read.inside[0]) || !FoldOps.sharedEdge(rim, read.outside[0])) {
          read.stray.push(read.origin.get(rim) ?? rim);
        }
      }
    }
    return read;
  }

  /**
   * A flat strip that folds: its face on each side lies on the plane the
   * unbend laid it on, one sheet apart, and the piece is that face carried
   * straight through the sheet — as much material as the face's area times
   * the thickness. A pocket, a boss or a slanted face fails.
   */
  private static checkFlat(read: PieceRead, strip: FlatStrip, refuse: (faces: TopoDS_Shape[]) => BuildError): void {
    const tolerance = mmTol(1e-5);
    const onPlane = (face: TopoDS_Face, offset: number) => {
      const own = Face.fromTopoDSFace(getOC().TopoDS.Face(face));
      try {
        const plane = FaceOps.tryGetPlane(own);
        if (!plane || Math.abs(Math.abs(plane.normal.dot(strip.frame.start)) - 1) > 1e-7) {
          return false;
        }
        const at = strip.frame.origin.vectorTo(plane.origin).dot(strip.frame.start);
        return Math.abs(at - offset) <= tolerance;
      } finally {
        own.dispose();
      }
    };
    const inside = read.inside[0];
    const outside = read.outside[0];
    const bad: TopoDS_Shape[] = [];
    if (!onPlane(inside, strip.radius)) {
      bad.push(read.origin.get(inside) ?? inside);
    }
    if (!onPlane(outside, strip.radius + strip.thickness)) {
      bad.push(read.origin.get(outside) ?? outside);
    }
    if (bad.length === 0) {
      const area = ShapeProps.surfaceArea(inside);
      const volume = ShapeProps.getVolumeAndCentroid(read.piece.raw).volume;
      const expected = area * strip.thickness;
      if (Math.abs(ShapeProps.surfaceArea(outside) - area) > 1e-6 * Math.max(area, 1)
        || Math.abs(volume - expected) > 1e-5 * Math.max(expected, 1)) {
        bad.push(...read.rim.map(face => read.origin.get(face) ?? face));
      }
    }
    if (bad.length > 0) {
      throw refuse(bad);
    }
  }

  /**
   * A bend that lays flat: every narrow face across it goes straight
   * through the sheet, out from the bend's axis — a side of the bend, or a
   * cut made square to the sheet. A face cut through it at a slant fails:
   * laid flat, the strip would take its inside face's outline through the
   * sheet, and the folded part would not be the part.
   */
  private static checkBent(read: PieceRead, strip: FlatStrip, refuse: (faces: TopoDS_Shape[]) => BuildError): void {
    const bad = read.rim.filter(face => !UnbendOps.isRadial(face, strip)).map(face => read.origin.get(face) ?? face);
    if (bad.length > 0) {
      throw refuse(bad);
    }
  }

  /**
   * Whether `face` lies along the lines out from the strip's axis: at each
   * point of a grid over its parameters, its normal square to the way out
   * from the axis there. A side of the bend (square to the axis) and a cut
   * folded with the bend are; a plane cut at a slant through it is not.
   */
  private static isRadial(face: TopoDS_Face, strip: FlatStrip): boolean {
    const oc = getOC();
    const { origin, axis } = strip.frame;
    const own = oc.TopoDS.Face(face);
    const bounds = oc.BRepTools.UVBounds(own);
    own.delete();
    for (const fu of [0.25, 0.5, 0.75]) {
      for (const fv of [0.25, 0.5, 0.75]) {
        const uv = { u: bounds.UMin + (bounds.UMax - bounds.UMin) * fu, v: bounds.VMin + (bounds.VMax - bounds.VMin) * fv };
        const normal = FaceOps.outwardNormalRaw(face, uv);
        if (!normal) {
          continue;
        }
        const from = origin.vectorTo(FaceOps.pointAtRaw(face, uv));
        const out = from.subtract(axis.multiply(from.dot(axis)));
        if (out.length() < mmTol(1e-6)) {
          continue;
        }
        if (Math.abs(normal.dot(out.normalize())) > 1e-3) {
          return false;
        }
      }
    }
    return true;
  }

  // --- the cuts ---------------------------------------------------------

  /** The cuts at a bend's two tangent planes: where it starts and, unless nothing lies beyond it, where it ends. */
  private static bendCuts(strip: FlatStrip): TopoDS_Face[] {
    const frame = strip.frame;
    const end = Matrix4.fromAxisAngle(frame.axis, frame.angle * Math.PI / 180).transformVector(frame.start).normalize();
    const tools = [UnbendOps.halfPlane(strip, frame.origin, frame.start)];
    if (strip.move) {
      tools.push(UnbendOps.halfPlane(strip, frame.origin, end));
    }
    return tools;
  }

  /** The cuts at a flat strip's two edges: where the bend starts and one development further on. */
  private static stripCuts(strip: FlatStrip): TopoDS_Face[] {
    const frame = strip.frame;
    const across = frame.axis.cross(frame.start).normalize();
    const tools = [UnbendOps.halfPlane(strip, frame.origin, frame.start)];
    if (strip.move) {
      tools.push(UnbendOps.halfPlane(strip, frame.origin.add(across.multiply(UnbendOps.widthOf(strip))), frame.start));
    }
    return tools;
  }

  /**
   * A rectangle square to the sheet through the axis line at `origin`,
   * reaching from the axis along `radial` across the sheet's thickness — a
   * little inside the inside radius to a little past the outside — and along
   * the axis over the bend's reach and a hair past it. Its normal is
   * `axis × radial`: the way the bend turns there.
   */
  private static halfPlane(strip: FlatStrip, origin: Point, radial: Vector3d): TopoDS_Face {
    const frame = strip.frame;
    const margin = Math.min(strip.thickness, strip.radius) * 0.5;
    const lo = Math.max(strip.radius - margin, 0);
    const hi = strip.radius + strip.thickness + Math.max(margin, strip.thickness * 0.5);
    const reach = mmTol(0.01);
    const [u0, u1] = [strip.reach[0] - reach, strip.reach[1] + reach];
    const at = (u: number, r: number): Point => origin.add(frame.axis.multiply(u)).add(radial.multiply(r));
    return FoldOps.polygonFace([at(u0, lo), at(u1, lo), at(u1, hi), at(u0, hi)]);
  }

  // --- small helpers ----------------------------------------------------

  /** What `history` made of `faces`, as faces of `solid`. */
  private static follow(faces: Face[], history: BRepTools_History, solid: Solid): Face[] {
    const out: Face[] = [];
    for (const face of faces) {
      for (const image of FoldOps.imagesThrough(history, face.getShape())) {
        const own = solid.getFace(image as TopoDS_Face);
        if (own && !out.includes(own)) {
          out.push(own);
        }
        image.delete();
      }
    }
    return out;
  }
}

/** One step done: the new solid, its history from the step's input, the strip's faces in it. */
type StepResult = {
  solid: Solid;
  history: BRepTools_History;
  inside: Face[];
  outside: Face[];
  rim: Face[];
  moved: Face[];
  /** The faces of the step's input the strip's pieces were cut from (owned by the input solid). */
  from: TopoDS_Shape[];
};

/** The refusals of an unbend, by step: the caller words them with the part's names. */
export type UnbendNames = {
  /** The bend's two sides are joined by material other than the bend. */
  joined(step: number): BuildError;
  /** The side beyond, laid flat, runs into the side that stays. */
  overlap(step: number): BuildError;
  /** Something other than the bend is on it: `faces` (faces of the step's input). */
  notFlat(step: number, faces: TopoDS_Shape[]): BuildError;
};

/** The refusals of a rebend, by the unbend's step. */
export type RebendNames = {
  joined(step: number): BuildError;
  collides(step: number): BuildError;
  notFoldable(step: number, faces: TopoDS_Shape[]): BuildError;
};
