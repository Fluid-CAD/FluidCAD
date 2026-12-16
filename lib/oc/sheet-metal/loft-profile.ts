import { BuildError } from "../../common/build-error.js";
import type { Edge } from "../../common/edge.js";
import type { Point } from "../../math/point.js";
import { mmTol } from "../../units/tolerance.js";
import { CurveClassifier } from "../curve-classifier.js";
import { EdgeOps } from "../edge-ops.js";
import type { LoftPiece, LoftProfile, LoftVec2 } from "./loft-plan.js";

/**
 * A sketch profile read for a lofted flange: its lines and arcs put end to
 * end as one chain, open or closed, in the 2D frame of a plane. The profile
 * is the sketch's own geometry; nothing here reads a solid.
 */
export class LoftProfiles {
  /**
   * The chain `edges` make, each point read by `local` — its place in the
   * frame of the first profile's plane, dropped onto it along its normal.
   * Branches, several chains and curves other than lines and arcs are
   * refused. An open chain runs the way its first drawn piece does.
   */
  static read(edges: Edge[], local: (point: Point) => LoftVec2): LoftProfile {
    if (edges.length === 0) {
      throw new BuildError("loftedFlange() needs two profiles: a sketch has no lines.", "Draw each profile as one chain of lines and arcs.");
    }
    const tolerance = mmTol(1e-7);
    type Drawn = { from: Point; to: Point; piece: (forward: boolean) => LoftPiece; closed: boolean };
    const drawn: Drawn[] = edges.map(edge => {
      const curve = CurveClassifier.classify(edge);
      const [from, to] = [edge.getFirstPoint(), edge.getLastPoint()];
      if (curve.kind === 'line') {
        return {
          from, to, closed: false,
          piece: forward => forward ? { kind: 'line', from: local(from), to: local(to) } : { kind: 'line', from: local(to), to: local(from) },
        };
      }
      if (curve.kind !== 'arc' && curve.kind !== 'circle') {
        throw new BuildError("Only lines and arcs can be folded.", "Draw each profile with lines and arcs.");
      }
      const centre = local(curve.center!);
      const radius = curve.radius!;
      if (curve.closed) {
        const at = local(from);
        return { from, to: from, closed: true, piece: () => ({ kind: 'arc', from: at, to: at, centre, radius, sweep: 2 * Math.PI }) };
      }
      const angleOf = (point: LoftVec2) => Math.atan2(point.y - centre.y, point.x - centre.x);
      const positive = (angle: number) => ((angle % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
      const [a0, am, a1] = [angleOf(local(from)), angleOf(local(EdgeOps.getEdgeMidPointRaw(edge.getShape()))), angleOf(local(to))];
      const round = positive(a1 - a0);
      const sweep = positive(am - a0) < round ? round : round - 2 * Math.PI;
      return {
        from, to, closed: false,
        piece: forward => forward
          ? { kind: 'arc', from: local(from), to: local(to), centre, radius, sweep }
          : { kind: 'arc', from: local(to), to: local(from), centre, radius, sweep: -sweep },
      };
    });
    if (drawn.some(piece => piece.closed)) {
      if (drawn.length > 1) {
        throw LoftProfiles.notOneChain();
      }
      return { closed: true, pieces: [drawn[0].piece(true)] };
    }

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
      throw LoftProfiles.notOneChain();
    }
    const free = touching.flatMap((pieces, node) => pieces.length === 1 ? [node] : []);
    const closed = free.length === 0;
    if (!closed && free.length !== 2) {
      throw LoftProfiles.notOneChain();
    }
    // The chain runs the way its first drawn piece does: from the free end that reaches it forward, or round from its start.
    const walk = (start: number): { pieces: LoftPiece[]; firstForward: boolean; used: number } => {
      const pieces: LoftPiece[] = [];
      const used = new Set<number>();
      let firstForward = false;
      let node = start;
      while (true) {
        const next = touching[node].find(at => !used.has(at));
        if (next === undefined) {
          break;
        }
        used.add(next);
        const forward = ends[next][0] === node;
        if (next === 0) {
          firstForward = forward;
        }
        pieces.push(drawn[next].piece(forward));
        node = forward ? ends[next][1] : ends[next][0];
      }
      return { pieces, firstForward, used: used.size };
    };
    let walked = walk(closed ? ends[0][0] : free[0]);
    if (!walked.firstForward && !closed) {
      walked = walk(free[1]);
    }
    if (walked.used !== drawn.length) {
      throw LoftProfiles.notOneChain();
    }
    return { closed, pieces: walked.pieces };
  }

  private static notOneChain(): BuildError {
    return new BuildError("Each profile must be one chain.", "Draw each profile as one run of lines and arcs, end to end, with no branches.");
  }
}
