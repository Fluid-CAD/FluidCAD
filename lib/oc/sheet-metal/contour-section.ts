import { BuildError } from "../../common/build-error.js";
import type { Edge } from "../../common/edge.js";
import type { Plane } from "../../math/plane.js";
import type { Point } from "../../math/point.js";
import type { Vector3d } from "../../math/vector3d.js";
import { mmTol } from "../../units/tolerance.js";
import { CurveClassifier } from "../curve-classifier.js";
import { EdgeOps } from "../edge-ops.js";
import { EdgeSpan, type EdgeFrame, type SectionRun } from "./edge-wall-ops.js";

/** One drawn piece of an open profile, oriented the way the profile runs. */
export type ContourPiece =
  | { kind: 'line'; from: Point; to: Point }
  | { kind: 'arc'; from: Point; to: Point; through: Point; centre: Point; radius: number };

/**
 * Which face of the sheet a drawn profile is: the one on the side the
 * section's frame calls up, the one below it, or the middle of the
 * thickness.
 */
export type ContourFace = 'upper' | 'lower' | 'centre';

/** Which side of a profile its sheet goes to, looking along it from its start with the sketch plane's normal towards the eye. */
export type ContourSide = 'left' | 'right' | 'center';

/** What a section is made of besides the profile: the sheet, the radius its sharp corners are bent round, and how lengths are named. */
export type ContourSectionOptions = {
  thickness: number;
  /** The inside radius of the bend at each sharp corner. */
  radius: number;
  face: ContourFace;
  /**
   * Along an edge: the section starts heading along the frame's outward,
   * continuing the wall, and turns into the profile's first piece by a bend
   * at the edge — none when the profile leaves the edge in the wall's plane.
   */
  attach: boolean;
  unit: string;
};

/** A section of an open profile: its runs, from the profile's start. */
export type ContourSectionRuns = { runs: SectionRun[] };

/** A direction in a section's plane: `x` along the frame's outward, `z` along its up. */
type Flat = { x: number; z: number };

/** One piece as the section reads it: where it heads at each end, and its length or its turn. */
type Course =
  | { kind: 'line'; headingIn: number; headingOut: number; length: number }
  | { kind: 'arc'; headingIn: number; headingOut: number; radius: number; turn: number };

/**
 * An open sketch profile read as the sheet a contour flange folds: its
 * lines and arcs put end to end in the order the profile runs, then turned
 * into a section of walls and bends ({@link ContourSection}). The profile is
 * the sketch's own geometry; nothing here reads a solid.
 */
export class ContourProfile {
  /**
   * The pieces of `edges` from the profile's start to its end. The start is
   * the free end `startAt` accepts — along an edge, the end lying on it —
   * or, without `startAt` or where both ends are accepted, the end the
   * first drawn piece runs from. Closed profiles, branches, profiles of
   * several chains and curves other than lines and arcs are refused.
   */
  static read(edges: Edge[], startAt?: (point: Point) => boolean): ContourPiece[] {
    if (edges.length === 0) {
      throw new BuildError(
        "contourFlange() needs a profile: its sketch has no lines.",
        "Draw an open chain of lines and arcs in the sketch.",
      );
    }
    const tolerance = mmTol(1e-7);
    type Drawn = { edge: Edge; from: Point; to: Point; kind: 'line' | 'arc' };
    const drawn: Drawn[] = edges.map(edge => {
      const curve = CurveClassifier.classify(edge);
      if (curve.kind !== 'line' && curve.kind !== 'arc' && curve.kind !== 'circle') {
        throw new BuildError("Only lines and arcs can be folded.", "Draw the profile with lines and arcs: a free curve has no bends to fold.");
      }
      if (curve.closed) {
        throw ContourProfile.closed();
      }
      return { edge, from: edge.getFirstPoint(), to: edge.getLastPoint(), kind: curve.kind === 'line' ? 'line' : 'arc' };
    });

    // The ends of the pieces, joined where they meet.
    const nodes: Point[] = [];
    const nodeOf = (point: Point): number => {
      const found = nodes.findIndex(node => node.distanceTo(point) < tolerance);
      if (found >= 0) {
        return found;
      }
      nodes.push(point);
      return nodes.length - 1;
    };
    const ends = drawn.map(piece => [nodeOf(piece.from), nodeOf(piece.to)] as const);
    const touching = nodes.map((_, node) => ends.flatMap((pair, at) => pair.filter(end => end === node).map(() => at)));
    if (touching.some(pieces => pieces.length > 2)) {
      throw ContourProfile.notOneChain();
    }
    const free = touching.flatMap((pieces, node) => pieces.length === 1 ? [node] : []);
    if (free.length === 0) {
      throw ContourProfile.closed();
    }

    const startNode = ContourProfile.startNode(free, nodes, ends, startAt);
    const ordered: ContourPiece[] = [];
    const used = new Set<number>();
    let node = startNode;
    while (true) {
      const next = touching[node].find(at => !used.has(at));
      if (next === undefined) {
        break;
      }
      used.add(next);
      const piece = drawn[next];
      const forward = ends[next][0] === node;
      const from = forward ? piece.from : piece.to;
      const to = forward ? piece.to : piece.from;
      if (piece.kind === 'line') {
        ordered.push({ kind: 'line', from, to });
      } else {
        const circle = CurveClassifier.classify(piece.edge);
        ordered.push({
          kind: 'arc',
          from,
          to,
          through: EdgeOps.getEdgeMidPointRaw(piece.edge.getShape()),
          centre: circle.center!,
          radius: circle.radius!,
        });
      }
      node = forward ? ends[next][1] : ends[next][0];
    }
    if (used.size !== drawn.length) {
      throw ContourProfile.notOneChain();
    }
    return ordered;
  }

  /** The node the profile starts from: see {@link read}. */
  private static startNode(free: number[], nodes: Point[], ends: (readonly [number, number])[], startAt?: (point: Point) => boolean): number {
    const accepted = startAt ? free.filter(node => startAt(nodes[node])) : free;
    if (accepted.length === 0) {
      throw new BuildError(
        "The profile does not start on the edge.",
        "Sketch on a plane normal to the edge, starting at the edge.",
      );
    }
    if (accepted.length === 1) {
      return accepted[0];
    }
    // Both ends will do: the profile runs the way its first drawn piece does.
    // Walking from either free end, the first piece is met forward from one of them.
    const [first] = ends;
    for (const node of accepted) {
      if (ContourProfile.meetsForward(node, first, ends)) {
        return node;
      }
    }
    return accepted[0];
  }

  /** Whether walking the chain from `start` reaches the piece of `target` ends at its first end. */
  private static meetsForward(start: number, target: readonly [number, number], ends: (readonly [number, number])[]): boolean {
    const used = new Set<number>();
    let node = start;
    for (let step = 0; step < ends.length; step++) {
      const at = ends.findIndex((pair, index) => !used.has(index) && (pair[0] === node || pair[1] === node));
      if (at < 0) {
        return false;
      }
      used.add(at);
      if (ends[at] === target) {
        return target[0] === node;
      }
      node = ends[at][0] === node ? ends[at][1] : ends[at][0];
    }
    return false;
  }

  /** The direction the profile leaves its start in. */
  static startDirection(pieces: ContourPiece[], normal: Vector3d): Vector3d {
    const first = pieces[0];
    if (first.kind === 'line') {
      return first.from.vectorTo(first.to).normalize();
    }
    const radial = first.centre.vectorTo(first.from);
    const turning = radial.cross(first.centre.vectorTo(first.through)).dot(normal) > 0 ? 1 : -1;
    return normal.cross(radial).normalize().multiply(turning);
  }

  private static closed(): BuildError {
    return new BuildError("contourFlange() needs an open profile.", "Use tab() for a closed one.");
  }

  private static notOneChain(): BuildError {
    return new BuildError("The profile must be one chain.", "Draw the profile as one run of lines and arcs, end to end, with no branches.");
  }
}

/**
 * The section a contour flange sweeps, worked out from its profile: every
 * straight segment a wall, every sharp corner a bend of the given inside
 * radius, every arc a bend of its own radius. The drawn profile is one face
 * of the sheet ({@link ContourFace}): at a sharp corner that face is rounded
 * by the inside radius where it is the inside of the bend, by the radius
 * and the thickness where it is the outside, by the radius and half the
 * thickness for the middle — so each wall lies on its drawn segment and
 * every bend has the inside radius asked for. Pure arithmetic on the
 * profile's points.
 */
export class ContourSection {
  /** Below this, in radians, two pieces meet tangent. */
  private static readonly TANGENT = 1e-6;

  /**
   * The runs of `pieces` read in a section plane spanned by `frame`'s
   * outward and up: a bend turning towards up is positive.
   */
  static runs(pieces: ContourPiece[], frame: Pick<EdgeFrame, 'outward' | 'up'>, options: ContourSectionOptions): ContourSectionRuns {
    const { thickness, radius, face, unit } = options;
    const tolerance = mmTol(1e-6);
    const show = (value: number) => `${EdgeSpan.rounded(value)} ${unit}`;
    const flat = (v: Vector3d): Flat => ({ x: v.dot(frame.outward), z: v.dot(frame.up) });
    const courses = pieces.map(piece => ContourSection.courseOf(piece, flat));
    const name = (at: number) => `segment ${at + 1}`;

    courses.forEach((course, at) => {
      if (course.kind === 'arc' && Math.abs(course.turn) > Math.PI + ContourSection.TANGENT) {
        throw new BuildError(
          `The arc of the profile's ${name(at)} turns ${EdgeSpan.rounded(Math.abs(course.turn) * 180 / Math.PI)}°; a bend turns 180° at most.`,
          "Draw it as two arcs.",
        );
      }
    });

    /** The turn at the start of each piece: from the piece before it, or for the first from the wall it attaches to; null where they meet tangent. */
    const corners: (number | null)[] = courses.map((course, at) => {
      const before = at === 0 ? (options.attach ? 0 : course.headingIn) : courses[at - 1].headingOut;
      const turn = ContourSection.wrap(course.headingIn - before);
      if (Math.abs(turn) < ContourSection.TANGENT) {
        return null;
      }
      if (Math.abs(turn) > Math.PI - ContourSection.TANGENT) {
        throw new BuildError(
          at === 0 ? "The profile turns straight back over the wall from the edge." : `The profile turns back on itself at the start of its ${name(at)}.`,
          "A corner turns less than 180°: leave room for its bend.",
        );
      }
      const arcBeside = course.kind === 'arc' || (at > 0 && courses[at - 1].kind === 'arc');
      if (arcBeside) {
        throw new BuildError(
          at === 0
            ? "The profile's first arc does not leave the edge in the wall's plane."
            : `An arc of the profile meets the piece beside it at a corner, at the start of its ${name(at)}.`,
          "Draw each arc tangent to the pieces beside it: only corners between straight segments are bent with the rules' radius.",
        );
      }
      return turn;
    });

    /** The radius the drawn face is rounded by at a sharp corner turning by `turn`. */
    const drawnRadius = (turn: number) => face === 'centre'
      ? radius + thickness / 2
      : (face === 'upper') === (turn > 0) ? radius : radius + thickness;
    const setback = (turn: number | null) => turn === null ? 0 : drawnRadius(turn) * Math.tan(Math.abs(turn) / 2);

    const runs: SectionRun[] = [];
    courses.forEach((course, at) => {
      const corner = corners[at];
      if (corner !== null) {
        runs.push({ bend: ContourSection.settled(corner * 180 / Math.PI), radius });
      }
      if (course.kind === 'arc') {
        const inside = course.radius - (face === 'centre' ? thickness / 2 : (face === 'upper') === (course.turn > 0) ? 0 : thickness);
        if (!(inside > tolerance)) {
          throw new BuildError(
            `The arc of the profile's ${name(at)} (radius ${show(course.radius)}) is too tight for a ${show(thickness)} sheet on the outside of its bend.`,
            `Draw it with a radius over ${show(course.radius - inside)}, or put the sheet on the arc's other side.`,
          );
        }
        runs.push({ bend: ContourSection.settled(course.turn * 180 / Math.PI), radius: ContourSection.settled(inside) });
        return;
      }
      const end = at + 1 < courses.length ? corners[at + 1] : null;
      const needs = setback(corner) + setback(end);
      const wall = course.length - needs;
      if (wall < -tolerance) {
        throw new BuildError(
          `The profile's ${name(at)} (${show(course.length)}) is too short for its bends: it needs at least ${show(needs)}.`,
          "Lengthen it, or bend its corners round a smaller radius with .radius().",
        );
      }
      if (wall <= tolerance) {
        return;
      }
      const last = runs[runs.length - 1];
      if (last && 'wall' in last && corner === null) {
        // Two segments in line are one wall.
        runs[runs.length - 1] = { wall: last.wall + wall };
        return;
      }
      runs.push({ wall });
    });
    if (runs.length === 0) {
      throw new BuildError("contourFlange(): the profile leaves nothing to fold.", "Draw longer segments.");
    }
    return { runs };
  }

  /**
   * The frame a contour flange that starts a part sweeps its section in:
   * from the profile's start, `outward` the way the profile leaves it,
   * `along` the sketch plane's normal, `up` to the profile's right — so a
   * profile drawn on the left side of the sheet is its upper face. The
   * origin sits on the section's upper face: on the profile for the left
   * side, a thickness to the right of it for the right side, half one for
   * the middle.
   */
  static baseFrame(pieces: ContourPiece[], plane: Plane, side: ContourSide, thickness: number, length: number): { frame: EdgeFrame; face: ContourFace } {
    const along = plane.normal.normalize();
    const outward = ContourProfile.startDirection(pieces, along);
    const up = outward.cross(along).normalize();
    const lift = side === 'left' ? 0 : side === 'right' ? thickness : thickness / 2;
    return {
      frame: { origin: pieces[0].from.add(up.multiply(lift)), along, outward, up, length },
      face: side === 'left' ? 'upper' : side === 'right' ? 'lower' : 'centre',
    };
  }

  /**
   * A drawn radius or angle to nine decimals: what the sketch solver leaves
   * of an arc of radius 5 (5.000000000000001) is recorded, and built, as 5.
   */
  private static settled(value: number): number {
    return Math.round(value * 1e9) / 1e9; // unit: the profile's lengths, or degrees
  }

  /** `piece` as the section reads it, in the plane `flat` maps directions into. */
  private static courseOf(piece: ContourPiece, flat: (v: Vector3d) => Flat): Course {
    if (piece.kind === 'line') {
      const d = flat(piece.from.vectorTo(piece.to));
      const heading = Math.atan2(d.z, d.x);
      return { kind: 'line', headingIn: heading, headingOut: heading, length: piece.from.distanceTo(piece.to) };
    }
    const a = flat(piece.centre.vectorTo(piece.from));
    const b = flat(piece.centre.vectorTo(piece.to));
    const m = flat(piece.centre.vectorTo(piece.through));
    const sign = a.x * m.z - a.z * m.x > 0 ? 1 : -1;
    const start = Math.atan2(a.z, a.x);
    const end = Math.atan2(b.z, b.x);
    const sweep = ContourSection.positive(sign > 0 ? end - start : start - end);
    const headingIn = start + sign * Math.PI / 2;
    return { kind: 'arc', headingIn, headingOut: headingIn + sign * sweep, radius: piece.radius, turn: sign * sweep };
  }

  /** `angle` brought into (−π, π]. */
  private static wrap(angle: number): number {
    let wrapped = angle % (2 * Math.PI);
    if (wrapped <= -Math.PI) {
      wrapped += 2 * Math.PI;
    } else if (wrapped > Math.PI) {
      wrapped -= 2 * Math.PI;
    }
    return wrapped;
  }

  /** `angle` brought into (0, 2π]. */
  private static positive(angle: number): number {
    const wrapped = angle % (2 * Math.PI);
    return wrapped <= 1e-12 ? wrapped + 2 * Math.PI : wrapped; // unit: radians
  }
}
