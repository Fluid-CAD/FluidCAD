import type { Edge } from "../common/edge.js";
import type { Point } from "../math/point.js";
import type { BoundingBox } from "./types.js";
import { getOC } from "../oc/init.js";
import { EdgeOps } from "../oc/edge-ops.js";
import { ShapeOps } from "../oc/shape-ops.js";
import { WireOps, type WalkStep } from "../oc/wire-ops.js";
import { mmTol } from "../units/tolerance.js";

/** One connected run of edges: its walk, and whether it closes into a loop. */
export type CurveRun = { steps: WalkStep[]; closed: boolean };

/**
 * What pieces given in order join into: the runs, each walked, and the
 * tolerance ends were joined within — or the point where the pieces branch.
 */
export type CurveWalkResult = { runs: CurveRun[]; tolerance: number } | { fork: Point };

/** A curve by its two ends, and the joint each belongs to once the ends are joined. */
type Span = {
  /** Where the curve starts and where it ends. */
  ends: [Point, Point];
  /** The joint each end belongs to. */
  joints: [number, number];
};

/** An edge of the pieces, once: its first mention. Its ends are those of its curve, whatever the orientation the edge carries. */
type Member = Span & {
  edge: Edge;
  /** The piece that named it first. */
  piece: number;
  /** Whether the edge's own direction runs against its curve. */
  reversed: boolean;
  box: BoundingBox;
};

/** One end of a member: its start (0) or its end (1), as its curve runs. */
type MemberEnd = { member: number; side: 0 | 1 };

/** A member in a sequence, and whether the sequence runs it as its curve does. */
type Passage = { member: number; forward: boolean };

/**
 * How pieces a user listed on purpose — the parts of a composite curve —
 * join into runs, and which way each run is walked. Geometry only: the
 * edges are read, nothing is built.
 *
 * **Joining.** An edge named twice (the same edge of the model, in two
 * pieces or twice in one) counts once, at its first mention, and so does an
 * edge lying on one already named. Ends that meet exactly are joined; so
 * are two ends that only nearly meet, within the tolerance sketch profiles
 * chain with (`WireOps.connectTolerance`). Three or more ends at one point,
 * or an end on the middle of another edge, is a fork, reported with the
 * point: a curve cannot branch, and no branch is picked.
 *
 * **Walk order.** A solid's edge has a direction of its own that nobody
 * sees, so the order given leads:
 *
 * 1. The first piece of a run sits at an end of it — one of its ends free,
 *    the other meeting the next piece: the run starts at that free end,
 *    whatever the piece's own direction.
 * 2. Where that leaves a choice, the first piece's own direction decides.
 *    Alone, the run is the piece as it runs. In the middle of an open run,
 *    the run goes the way the piece does, from the open end before it. In a
 *    closed loop, the run starts where the piece starts.
 * 3. A piece of several edges counts as one, in its own direction: that of
 *    its first edge by the same two rules, the edges after it standing for
 *    the next piece.
 * 4. Several runs come in the order of the first piece of each, each by the
 *    rules above with its own first piece.
 */
export class CurveWalk {
  /** The runs the pieces join into, walked; `pieces[i]` holds piece `i`'s edges in its own order. */
  static join(pieces: readonly (readonly Edge[])[]): CurveWalkResult {
    const members = CurveWalk.members(pieces);
    const tolerance = WireOps.connectTolerance(members.map(member => member.edge));
    const joints = CurveWalk.joinEnds(members, tolerance);

    for (const [joint, ends] of joints) {
      const at = members[ends[0].member].ends[ends[0].side];
      if (CurveWalk.branches(ends) || CurveWalk.touchesAnother(at, joint, members, tolerance)) {
        return { fork: at };
      }
    }

    const runs: CurveRun[] = [];
    const walked = new Set<number>();
    members.forEach((_, lead) => {
      if (walked.has(lead)) {
        return;
      }
      // The members are in the order given, so the first one no run has yet
      // is the first edge of the first piece of the next run.
      const run = CurveWalk.walk(lead, members, joints);
      run.passages.forEach(passage => walked.add(passage.member));
      runs.push({
        closed: run.closed,
        steps: run.passages.map(passage => ({ edge: members[passage.member].edge, forward: passage.forward })),
      });
    });
    return { runs, tolerance };
  }

  /**
   * Where three or more ends of the edges meet at one point, or null: a
   * branch, which no curve has. The one reading of it — {@link join} refuses
   * its pieces by the same joints. Every edge counts, a closed one with both
   * its ends at its seam and an edge given twice twice; an end on the middle
   * of another edge is no branch here.
   *
   * Ends meet as `join` joins them: exactly, or within `tolerance`. Left
   * out, only ends that meet exactly do, which is right for the edges of
   * one wire: its chaining has made the joints already, and two ends it
   * joined share a vertex.
   */
  static branchPoint(edges: readonly Edge[], tolerance = 0): Point | null {
    const spans: Span[] = edges.map(edge => ({ ends: [edge.getFirstPoint(), edge.getLastPoint()], joints: [-1, -1] }));
    for (const ends of CurveWalk.joinEnds(spans, tolerance).values()) {
      if (CurveWalk.branches(ends)) {
        return spans[ends[0].member].ends[ends[0].side];
      }
    }
    return null;
  }

  /** Whether a joint is a branch: three or more ends at its point. */
  private static branches(ends: readonly MemberEnd[]): boolean {
    return ends.length > 2;
  }

  /** Every edge of the pieces once, in the order given, with its ends read. */
  private static members(pieces: readonly (readonly Edge[])[]): Member[] {
    const reversedFlag = getOC().TopAbs_Orientation.TopAbs_REVERSED;
    const members: Member[] = [];
    pieces.forEach((edges, piece) => {
      for (const edge of edges) {
        const reversed = edge.getShape().Orientation() === reversedFlag;
        const first = edge.getFirstPoint();
        const last = edge.getLastPoint();
        const ends: [Point, Point] = reversed ? [last, first] : [first, last];
        if (members.some(member => CurveWalk.sameEdge(member, edge, ends))) {
          continue;
        }
        members.push({ edge, piece, ends, reversed, joints: [-1, -1], box: ShapeOps.getBoundingBox(edge) });
      }
    });
    return members;
  }

  /**
   * Whether `edge` is one the pieces already hold: the same edge of the
   * model, or another edge lying on it ({@link lieTogether}).
   */
  private static sameEdge(member: Member, edge: Edge, ends: [Point, Point]): boolean {
    return member.edge.isSame(edge) || CurveWalk.lieTogether(member.edge, member.ends, edge, ends);
  }

  /**
   * Whether two edges lie on one another: the same two ends, either way
   * round, and the same middle — as a sketch's projection of a body's edge
   * lies on that edge.
   */
  private static lieTogether(a: Edge, aEnds: readonly [Point, Point], b: Edge, bEnds: readonly [Point, Point]): boolean {
    // unit: OCCT-internal floor — two points at one place.
    const exact = mmTol(1e-7);
    const meet = (p: Point, q: Point) => p.distanceTo(q) < exact;
    const sameEnds = (meet(aEnds[0], bEnds[0]) && meet(aEnds[1], bEnds[1]))
      || (meet(aEnds[0], bEnds[1]) && meet(aEnds[1], bEnds[0]));
    return sameEnds && meet(EdgeOps.getEdgeMidPoint(a), EdgeOps.getEdgeMidPoint(b));
  }

  /**
   * Where two different edges of the pieces lie on one another, or null:
   * the middle of the first such pair. {@link join} counts the second of
   * them as the first again and walks on; a reader that must know which of
   * the two edges it was given asks here first. An edge named twice — the
   * same edge of the model — is no overlap.
   */
  static overlap(pieces: readonly (readonly Edge[])[]): Point | null {
    const spans = pieces.flat().map(edge => ({ edge, ends: [edge.getFirstPoint(), edge.getLastPoint()] as const }));
    for (let i = 0; i < spans.length; i++) {
      for (let j = i + 1; j < spans.length; j++) {
        if (!spans[i].edge.isSame(spans[j].edge) && CurveWalk.lieTogether(spans[i].edge, spans[i].ends, spans[j].edge, spans[j].ends)) {
          return EdgeOps.getEdgeMidPoint(spans[i].edge);
        }
      }
    }
    return null;
  }

  /**
   * Groups the ends into joints and writes each member's two. Ends that
   * meet exactly share a joint. Two such joints within `tolerance` of each
   * other are one — ends that nearly meet — unless an edge runs from one to
   * the other: the two ends of an edge shorter than the tolerance stay two
   * points.
   */
  private static joinEnds(members: Span[], tolerance: number): Map<number, MemberEnd[]> {
    const ends: MemberEnd[] = members.flatMap((_, member) => [{ member, side: 0 as const }, { member, side: 1 as const }]);
    const pointOf = (end: MemberEnd) => members[end.member].ends[end.side];
    const group = ends.map((_, i) => i);
    const root = (i: number): number => group[i] === i ? i : (group[i] = root(group[i]));
    const unite = (a: number, b: number) => {
      const [low, high] = [root(a), root(b)].sort((x, y) => x - y);
      group[high] = low;
    };

    // unit: OCCT-internal floor — two ends at one point.
    const exact = mmTol(1e-7);
    for (let i = 0; i < ends.length; i++) {
      for (let j = i + 1; j < ends.length; j++) {
        if (pointOf(ends[i]).distanceTo(pointOf(ends[j])) < exact) {
          unite(i, j);
        }
      }
    }

    const exactOf = ends.map((_, i) => root(i));
    const pair = (a: number, b: number) => a < b ? `${a}:${b}` : `${b}:${a}`;
    const spanned = new Set(members.map((_, m) => pair(exactOf[2 * m], exactOf[2 * m + 1])));
    const near: [number, number][] = [];
    for (let i = 0; i < ends.length; i++) {
      for (let j = i + 1; j < ends.length; j++) {
        const [a, b] = [exactOf[i], exactOf[j]];
        if (a !== b && !spanned.has(pair(a, b)) && pointOf(ends[i]).distanceTo(pointOf(ends[j])) < tolerance) {
          near.push([i, j]);
        }
      }
    }
    near.forEach(([i, j]) => unite(i, j));

    const joints = new Map<number, MemberEnd[]>();
    ends.forEach((end, i) => {
      const joint = root(i);
      members[end.member].joints[end.side] = joint;
      joints.set(joint, [...(joints.get(joint) ?? []), end]);
    });
    return joints;
  }

  /**
   * Whether the point of a joint lies on the middle of an edge that does
   * not end there: a tail touching a circle anywhere along it, a line
   * ending on another line.
   */
  private static touchesAnother(at: Point, joint: number, members: Member[], tolerance: number): boolean {
    return members.some(member => {
      if (member.joints.includes(joint)) {
        return false;
      }
      const { box } = member;
      const outside = at.x < box.minX - tolerance || at.x > box.maxX + tolerance
        || at.y < box.minY - tolerance || at.y > box.maxY + tolerance
        || at.z < box.minZ - tolerance || at.z > box.maxZ + tolerance;
      if (outside || member.ends.some(end => end.distanceTo(at) < tolerance)) {
        return false;
      }
      return EdgeOps.distancePointToEdge(at, member.edge) < tolerance;
    });
  }

  /**
   * The run `lead` — the first edge of its first piece — belongs to, in
   * walk order (see the class comment for the rules).
   */
  private static walk(lead: number, members: Member[], joints: Map<number, MemberEnd[]>): { passages: Passage[]; closed: boolean } {
    const own: Passage = { member: lead, forward: !members[lead].reversed };
    const after = CurveWalk.follow(own, members, joints);
    const samePiece = (passage: Passage) => members[passage.member].piece === members[lead].piece;

    if (after.closed) {
      // The loop from the lead, in the lead's own direction.
      const loop = [own, ...after.passages];
      const others = loop.length - 1;
      let ahead = 0;
      while (ahead < others && samePiece(loop[1 + ahead])) {
        ahead++;
      }
      let behind = 0;
      while (ahead + behind < others && samePiece(loop[loop.length - 1 - behind])) {
        behind++;
      }
      if (behind > 0 && ahead === 0) {
        // The lead ends its piece: the piece runs from the lead backwards.
        return { passages: [CurveWalk.turned(own), ...CurveWalk.reversed(after.passages)], closed: true };
      }
      if (behind > 0 && ahead + behind < others) {
        // The lead is inside its piece: the loop starts where the piece does.
        const start = loop.length - behind;
        return { passages: [...loop.slice(start), ...loop.slice(0, start)], closed: true };
      }
      return { passages: loop, closed: true };
    }

    const before = CurveWalk.reversed(CurveWalk.follow(CurveWalk.turned(own), members, joints).passages);
    const sequence = [...before, own, ...after.passages];
    const at = before.length;
    let first = at;
    while (first > 0 && samePiece(sequence[first - 1])) {
      first--;
    }
    let last = at;
    while (last < sequence.length - 1 && samePiece(sequence[last + 1])) {
      last++;
    }
    // The piece's own direction along the sequence: from its first edge
    // into the rest of it, or that edge's own direction where it is alone
    // or inside the piece — which the sequence already follows.
    const pieceRunsOn = !(at === last && first < last);
    const startsRun = first === 0;
    const endsRun = last === sequence.length - 1;
    const runsOn = startsRun !== endsRun ? startsRun : pieceRunsOn;
    return { passages: runsOn ? sequence : CurveWalk.reversed(sequence), closed: false };
  }

  /**
   * The members met leaving `from` the way it is run, one after another,
   * until an open end, or until the walk is back at `from` (`closed`).
   */
  private static follow(from: Passage, members: Member[], joints: Map<number, MemberEnd[]>): { passages: Passage[]; closed: boolean } {
    const passages: Passage[] = [];
    let current = from;
    for (;;) {
      const exit: 0 | 1 = current.forward ? 1 : 0;
      const joint = joints.get(members[current.member].joints[exit])!;
      const next = joint.find(end => !(end.member === current.member && end.side === exit));
      if (!next) {
        return { passages, closed: false };
      }
      if (next.member === from.member) {
        return { passages, closed: true };
      }
      current = { member: next.member, forward: next.side === 0 };
      passages.push(current);
    }
  }

  private static turned(passage: Passage): Passage {
    return { member: passage.member, forward: !passage.forward };
  }

  /** The same members walked the other way: last first, each turned. */
  private static reversed(passages: Passage[]): Passage[] {
    return passages.map(CurveWalk.turned).reverse();
  }
}
