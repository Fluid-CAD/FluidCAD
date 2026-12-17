import { BuildError } from "../../common/build-error.js";
import type { Edge } from "../../common/edge.js";
import type { Face } from "../../common/face.js";
import type { Solid } from "../../common/solid.js";
import type { Vertex } from "../../common/vertex.js";
import type { Matrix4 } from "../../math/matrix4.js";
import type { Point } from "../../math/point.js";
import type { Vector3d } from "../../math/vector3d.js";
import { EdgeConvexityOps } from "../../oc/edge-convexity.js";
import { EdgeOps } from "../../oc/edge-ops.js";
import { EdgeSpan, EdgeWallOps, type EdgeFrame, type EdgeRange } from "../../oc/sheet-metal/edge-wall-ops.js";
import {
  ReliefOps, type BendEndSite, type BendReliefShape, type BendReliefSite, type BendReliefSize,
  type CornerReliefShape, type CornerReliefSite,
} from "../../oc/sheet-metal/relief-ops.js";
import { mmTol } from "../../units/tolerance.js";
import { FlangeGeometry, type FlangeLayout, type FlangeOptions, type FlangeSite } from "./flange-geometry.js";
import type { Bend, SheetModel, WallAtEdge } from "./sheet-model.js";

/** One edge of a flange statement as the build reads it from the part's sheet model. */
export type FlangeEdgeRead = {
  /** The edge as the solid holds it. */
  edge: Edge;
  /** The wall at the edge, as the sheet model gives it: the side of the face the edge is on. */
  found: WallAtEdge;
  /** The edge as the statement folds it: its frame, flipped where asked. */
  site: FlangeSite;
};

/**
 * One cut a flange's corners need, in the model's space: the solids are
 * made from these by {@link FlangeCuts.solid}, and a copy made by a repeat
 * moves them with itself ({@link FlangeCuts.moved}).
 */
export type FlangeCut =
  /** Trims a new wall back to the plane halving its corner with a neighbour: see `ReliefOps.miterTrim`. */
  | { kind: 'miter'; corner: Point; own: Vector3d; other: Vector3d; gap: number }
  /** Takes a stretch of a bend away whole at one of its ends. */
  | { kind: 'bend-end'; site: BendEndSite }
  /** A square or round hole through the wall where two bend lines cross. */
  | { kind: 'corner-relief'; site: CornerReliefSite; type: CornerReliefShape }
  /** A bend relief past the end of a flange whose edge runs on into flat material. */
  | { kind: 'bend-relief'; site: BendReliefSite; type: BendReliefShape; size: BendReliefSize };

/**
 * A flange statement's walls with their corners worked out: each edge's
 * layout, its sweep reaching past a mitred corner or pulled back from a
 * square one; the cuts of each new wall; the cuts of the part the walls
 * join; and the warnings for corners that could not be mitred.
 */
export type FlangePlan = {
  layouts: FlangeLayout[];
  /** Per layout, the cuts of the new wall. */
  wallCuts: FlangeCut[][];
  /** The cuts of the part, beside each layout's trim and bend reliefs. */
  stockCuts: FlangeCut[];
  warnings: string[];
};

/** What the corners of a statement are worked out with: the gap, the bend relief past an end, the mitre and the corner relief. */
export type FlangeCornerOptions = Pick<FlangeOptions, 'gap' | 'relief' | 'reliefSize'> & { miter: boolean; cornerRelief: CornerReliefShape };

/**
 * The bend of a section that meets its neighbour's at a corner of the wall:
 * the section's first bend, after the walls that run on in the wall's own
 * plane. `line` is where it starts along the frame's outward from the edge,
 * `angle` its turn in degrees — towards the frame's up when positive — and
 * `radius` its inside radius.
 */
export type CornerBend = { line: number; angle: number; radius: number };

/** One end of one of the statement's edges: which edge, which end of its site (0 its start, 1 its end). */
type End = { flange: number; end: 0 | 1 };

/** What lies at one end of one of the statement's edges, read from the solid and its sheet model. */
type Neighbour =
  /** Another edge of the statement ends here: on the same face, or on the other face of the wall through a corner of its thickness. */
  | { kind: 'edge'; other: End; sameFace: boolean }
  /** The wall's outline runs on along a bend an earlier tool recorded. */
  | { kind: 'bend'; bend: Bend; seam: Edge; away: Vector3d }
  /** The wall's outline runs on along a narrow face of the sheet. */
  | { kind: 'outline'; away: Vector3d }
  /** Nothing to go by. */
  | { kind: 'none' };

/**
 * The corners of a flange statement: where its edges meet each other, an
 * earlier flange, or flat material the bend must not tear, and what is cut
 * there. Mitres are made at outside corners between edges of one face of a
 * wall; every other meeting ends square, the gap apart. A corner relief is
 * cut where two bends meet at an outside corner, unless it is closed.
 *
 * What an edge meets is read from the topology of the solid and from the
 * sheet model's recorded bends — never by comparing positions. The
 * geometry worked out from it (the plane halving a corner, where two bend
 * lines cross) is arithmetic on the edges' frames.
 */
export class FlangeCorners {
  /** Below this a direction counts as lying along another; dimensionless. */
  private static readonly PARALLEL = 1e-6;

  /**
   * The vertex of `edge` at the start and at the end of `site`: the start
   * is the end {@link FlangeGeometry.siteAt} took, the one the site's
   * `along` runs away from. Fresh wrappers, the caller's to free.
   */
  private static verticesOf(edge: Edge, site: FlangeSite): [Vertex, Vertex] {
    const first = edge.getFirstVertex();
    const last = edge.getLastVertex();
    const runsForward = first.toPoint().vectorTo(last.toPoint()).dot(site.frame.along) > 0;
    return runsForward ? [first, last] : [last, first];
  }

  /**
   * The plan of a flange over `reads`, laid out one by one as `layouts`:
   * what each end of each edge meets, and the cuts that follow. `options`
   * are the statement's, resolved against the rules; `unit` names lengths
   * in messages and warnings.
   */
  static plan(
    model: SheetModel,
    reads: FlangeEdgeRead[],
    layouts: FlangeLayout[],
    options: FlangeCornerOptions,
    unit: string,
  ): FlangePlan {
    const thickness = model.thickness;
    const tolerance = mmTol(1e-6);
    const show = (value: number) => `${EdgeSpan.rounded(value)} ${unit}`;
    const neighbours = FlangeCorners.neighbours(model, reads);
    const sweeps = layouts.map(layout => ({ ...layout.spec.range }));
    const wallCuts: FlangeCut[][] = layouts.map(() => []);
    const stockCuts: FlangeCut[] = [];
    const warnings: string[] = [];
    /** How far into each bend, from each end of its edge, a corner relief takes it away. */
    const bendTaken = layouts.map(() => [0, 0] as [number, number]);
    /** How far into the wall, from each edge, a corner relief reaches. */
    const cornerReach = layouts.map(() => 0);

    const frameOf = (at: End) => layouts[at.flange].site.frame;
    /** Where the section starts: the wall is trimmed back to it, and a bend relief past an end reaches it. */
    const bendLineOf = (at: End) => layouts[at.flange].bendLine;
    /** Each section's bend at the corner — its own position, turn and radius — or none for a section that never bends. */
    const cornerBends = layouts.map(layout => FlangeCorners.cornerBend(layout));
    /** Where the bend that meets at the corner starts: what bend lines cross at, and corner reliefs are set from. */
    const cornerLineOf = (at: End) => cornerBends[at.flange]?.line ?? bendLineOf(at);
    const reaches = (at: End) => {
      const { range, site } = layouts[at.flange];
      return at.end === 0 ? range.start <= tolerance : range.start + range.length >= site.frame.length - tolerance;
    };
    /** The end's point, on the face the frame's origin lies on. */
    const pointOf = (at: End) => {
      const frame = frameOf(at);
      return at.end === 0 ? frame.origin : frame.origin.add(frame.along.multiply(frame.length));
    };
    /** Along the edge from the end, into the edge. */
    const inward = (at: End) => at.end === 0 ? frameOf(at).along : frameOf(at).along.multiply(-1);
    /** Grow the sweep past the end (positive), or pull it back from it (negative). */
    const extend = (at: End, by: number) => {
      const sweep = sweeps[at.flange];
      if (at.end === 0) {
        sweep.start -= by;
      }
      sweep.length += by;
    };
    /** How far the sweep reaches past the end; negative where it is pulled back. */
    const overhang = (at: End) => {
      const sweep = sweeps[at.flange];
      return at.end === 0 ? -sweep.start : sweep.start + sweep.length - frameOf(at).length;
    };
    const relief = FlangeCorners.bendReliefOf(options);
    /** A bend relief past the end, into flat material the bend would tear: none where the bend starts on the edge. */
    const reliefPast = (at: End) => {
      if (bendLineOf(at) >= -tolerance) {
        return;
      }
      const frame = frameOf(at);
      stockCuts.push({
        kind: 'bend-relief',
        site: { frame, at: at.end === 0 ? 0 : frame.length, away: at.end === 0 ? -1 : 1, bendLine: bendLineOf(at) },
        ...relief,
      });
    };
    /** The cut that takes the corner bend of `at` away from past its sweep's end up to `upTo` along the edge from the end. */
    const bendEnd = (at: End, upTo: number) => {
      const bend = cornerBends[at.flange];
      if (!bend) {
        return;
      }
      const frame = frameOf(at);
      const margin = thickness + Math.max(0, overhang(at));
      const range: EdgeRange = at.end === 0
        ? { start: -margin, length: upTo + margin }
        : { start: frame.length - upTo, length: upTo + margin };
      wallCuts[at.flange].push({
        kind: 'bend-end',
        site: { frame, start: bend.line, bend: bend.angle, radius: bend.radius, range },
      });
      bendTaken[at.flange][at.end] = Math.max(bendTaken[at.flange][at.end], upTo);
    };
    /**
     * Where the line `a`'s bend starts on crosses the line `other`, given by
     * a point on the edge it is set from, that edge's outward and its offset
     * along it: the point, on the face `a`'s frame starts from, and how far
     * along `a`'s edge from its end. Null where the lines run side by side.
     */
    const crossing = (a: End, other: { origin: Point; outward: Vector3d; bendLine: number }) => {
      const u = inward(a);
      const outward = frameOf(a).outward;
      const across = u.dot(other.outward);
      if (Math.abs(across) < FlangeCorners.PARALLEL) {
        return null;
      }
      const corner = pointOf(a);
      // On a's bend line: corner + s·u + bendLine(a)·outward; on the other: (X − origin)·outward' = bendLine'.
      const line = cornerLineOf(a);
      const along = (other.bendLine - line * outward.dot(other.outward) + corner.vectorTo(other.origin).dot(other.outward)) / across;
      return { along, point: corner.add(u.multiply(along)).add(outward.multiply(line)) };
    };
    const lineOf = (at: End) => ({ origin: pointOf(at), outward: frameOf(at).outward, bendLine: cornerLineOf(at) });
    const named = (at: End) => {
      const p = pointOf(at);
      return `(${EdgeSpan.rounded(p.x)}, ${EdgeSpan.rounded(p.y)}, ${EdgeSpan.rounded(p.z)})`;
    };
    /** From where two bend lines cross to the sides of the relief cut there: the larger bend's outside radius. */
    const reliefReach = (radii: number[]) => Math.max(...radii) + thickness;
    const radiusOf = (at: End) => cornerBends[at.flange]?.radius ?? 0;
    const takeCornerRelief = (at: End, along: number, reach: number) => {
      bendEnd(at, Math.max(0, along) + reach);
      cornerReach[at.flange] = Math.max(cornerReach[at.flange], -cornerLineOf(at) + reach);
    };
    /**
     * A corner relief cut where bend lines cross: from the part where it
     * reaches back into it, and — where a section runs on in the wall's
     * plane before its bend, so the crossing lies out on the new walls —
     * from the walls of `ends` too.
     */
    const cutCornerRelief = (cut: FlangeCut & { kind: 'corner-relief' }, ends: End[]) => {
      if (ends.some(at => cornerLineOf(at) < cut.site.reach - tolerance)) {
        stockCuts.push(cut);
      }
      for (const at of ends) {
        if (cornerLineOf(at) > tolerance) {
          wallCuts[at.flange].push(cut);
        }
      }
    };
    /** How an outline that runs on from `at` in `away` turns, seen from the edge: out of the wall (convex), on in line, or into it. */
    const turnOf = (at: End, away: Vector3d): 'convex' | 'straight' | 'concave' => {
      const turn = away.dot(frameOf(at).outward);
      if (turn < -FlangeCorners.PARALLEL) {
        return 'convex';
      }
      return turn <= FlangeCorners.PARALLEL && away.dot(inward(at)) < 0 ? 'straight' : 'concave';
    };

    const seen = new Set<string>();
    const key = (at: End) => `${at.flange}:${at.end}`;
    neighbours.forEach((ends, flange) => ends.forEach((neighbour, end) => {
      const a: End = { flange, end: end as 0 | 1 };
      if (seen.has(key(a)) || !reaches(a)) {
        return;
      }
      seen.add(key(a));
      const uA = inward(a);

      if (neighbour.kind === 'edge') {
        const b = neighbour.other;
        const uB = inward(b);
        const turn = turnOf(a, uB);
        if (!reaches(b)) {
          // The other edge's flange stops short of the corner: to this one it is outline.
          if (turn !== 'convex') {
            reliefPast(a);
          }
          return;
        }
        seen.add(key(b));
        const gap = options.gap;
        const cross = crossing(a, lineOf(b));
        if (options.miter && neighbour.sameFace && turn !== 'concave') {
          const corner = pointOf(a);
          const cosine = Math.max(-1, Math.min(1, uA.dot(uB)));
          const sine = Math.sqrt(1 - cosine * cosine);
          // A wall reaching `r` past its edge's plane meets the bisector r·cot(φ/2) past the corner.
          const cotHalf = sine < FlangeCorners.PARALLEL ? 0 : (1 + cosine) / sine;
          for (const [own, ownDir, otherDir] of [[a, uA, uB], [b, uB, uA]] as const) {
            extend(own, FlangeCorners.sectionReach(layouts[own.flange]) * cotHalf + thickness);
            wallCuts[own.flange].push({ kind: 'miter', corner, own: ownDir, other: otherDir, gap });
          }
        } else {
          if (options.miter) {
            warnings.push(
              `flange: the corner at ${named(a)} is ${neighbour.sameFace ? 'an inside corner' : 'between edges on opposite sides of the sheet'}; `
              + `its walls end square there, ${show(gap)} apart.`,
            );
          }
          for (const own of [a, b]) {
            const towards = turn === 'convex' && cross ? Math.max(0, FlangeCorners.alongFrom(pointOf(own), inward(own), cross.point)) : 0;
            extend(own, -(towards + gap / 2));
            if (turn === 'concave') {
              reliefPast(own);
            }
          }
        }
        if (turn === 'convex' && cross && options.cornerRelief !== 'closed' && cornerBends[a.flange] && cornerBends[b.flange]) {
          const reach = reliefReach([radiusOf(a), radiusOf(b)]);
          cutCornerRelief({
            kind: 'corner-relief',
            site: { centre: cross.point, along: [uA, uB], up: frameOf(a).up, reach },
            type: options.cornerRelief,
          }, [a, b]);
          takeCornerRelief(a, cross.along, reach);
          takeCornerRelief(b, FlangeCorners.alongFrom(pointOf(b), uB, cross.point), reach);
        }
        return;
      }

      if (neighbour.kind === 'none') {
        return;
      }
      const turn = turnOf(a, neighbour.away);
      if (neighbour.kind === 'outline') {
        if (turn !== 'convex') {
          reliefPast(a);
        }
        return;
      }

      // The outline runs on along the line an earlier flange's bend starts on.
      const read = reads[flange];
      const seam = FlangeCorners.seamFrame(read, neighbour.seam);
      const shift = FlangeCorners.faceShift(read, thickness);
      const cross = seam && turn === 'convex' ? crossing(a, { origin: seam.origin.add(shift), outward: seam.outward, bendLine: 0 }) : null;
      if (seam && cross && options.cornerRelief !== 'closed' && cornerBends[flange]) {
        const reach = reliefReach([radiusOf(a), neighbour.bend.radius]);
        cutCornerRelief({
          kind: 'corner-relief',
          site: { centre: cross.point, along: [uA, neighbour.away], up: frameOf(a).up, reach },
          type: options.cornerRelief,
        }, [a]);
        takeCornerRelief(a, cross.along, reach);
        // The earlier bend, cut back as far from the corner, on the face its seam is on.
        const corner = pointOf(a).subtract(shift);
        const upTo = Math.max(0, FlangeCorners.alongFrom(corner, neighbour.away, cross.point.subtract(shift))) + reach;
        const forward = neighbour.away.dot(seam.along) > 0;
        const foldsTowardsFace = neighbour.bend.up === (read.found.side === 'a');
        stockCuts.push({
          kind: 'bend-end',
          site: {
            frame: { ...seam, origin: corner, length: upTo + thickness },
            start: 0,
            bend: foldsTowardsFace ? neighbour.bend.angle : -neighbour.bend.angle,
            radius: neighbour.bend.radius,
            range: forward ? { start: -thickness, length: upTo + thickness } : { start: -upTo, length: upTo + thickness },
          },
        });
        return;
      }
      // Closed, or no corner to relieve: the new flange keeps the gap from the earlier one.
      extend(a, -options.gap);
      if (turn !== 'convex') {
        reliefPast(a);
      }
    }));

    layouts.forEach((layout, at) => {
      const [fromStart, fromEnd] = bendTaken[at];
      const room = layout.site.frame.length - fromStart - fromEnd;
      if (fromStart + fromEnd > 0 && room <= tolerance) {
        throw new BuildError(
          `The ${options.cornerRelief} corner relief takes ${show(Math.max(fromStart, fromEnd))} of the bend from each corner; `
          + `the ${show(layout.site.frame.length)} edge leaves ${show(Math.max(0, room))} for the bend.`,
          "Use .cornerRelief(\"closed\"), a smaller bend radius, or longer edges.",
        );
      }
    });

    return {
      layouts: layouts.map((layout, at) => ({
        ...layout,
        spec: { ...layout.spec, range: sweeps[at] },
        cornerReach: cornerReach[at],
      })),
      wallCuts,
      stockCuts,
      warnings,
    };
  }

  /**
   * The bend of `layout`'s section that meets a neighbour's at a corner:
   * its first bend, set out by the walls before it — none for a flange, a
   * wall's length in the wall's plane for a contour flange whose profile
   * leaves the edge straight. Null for a section with no bend.
   */
  static cornerBend(layout: FlangeLayout): CornerBend | null {
    let line = layout.spec.start;
    for (const run of layout.spec.runs) {
      if ('wall' in run) {
        line += run.wall;
        continue;
      }
      return { line, angle: run.bend, radius: run.radius };
    }
    return null;
  }

  /** How far along `direction` from `from` the point `to` lies. */
  private static alongFrom(from: Point, direction: Vector3d, to: Point): number {
    return from.vectorTo(to).dot(direction);
  }

  /**
   * How far a flange's section reaches past the plane of its edge, along
   * the frame's outward: 0 for one kept inside it.
   */
  static sectionReach(layout: FlangeLayout): number {
    return Math.max(0, EdgeWallOps.sectionExtent(layout.spec).outward);
  }

  /** The shape and size of the bend relief the statement's bends take. */
  private static bendReliefOf(options: FlangeCornerOptions): { type: BendReliefShape; size: BendReliefSize } {
    return {
      type: options.relief,
      size: options.relief === 'tear' ? { depth: 0, width: options.gap } : options.reliefSize,
    };
  }

  /**
   * From the face the edge was picked on to the face its site's origin is
   * on: nothing unless the flange is flipped.
   */
  private static faceShift(read: FlangeEdgeRead, thickness: number): Vector3d {
    const flipped = read.site.side !== read.found.side;
    return read.found.up.multiply(flipped ? -thickness : 0);
  }

  /**
   * The frame of the line an earlier bend starts on — the seam between the
   * wall's face and that bend's face — as a flange's frame is read: along
   * the seam with the wall on its left seen from outside, out of the wall
   * towards the bend, up out of the face.
   */
  private static seamFrame(read: FlangeEdgeRead, seam: Edge): EdgeFrame | null {
    const along = EdgeConvexityOps.tangentIn(seam, read.found.wallFace);
    if (!along) {
      return null;
    }
    const up = read.found.up;
    const first = seam.getFirstPoint();
    const last = seam.getLastPoint();
    const forward = first.vectorTo(last).dot(along) > 0;
    return { origin: forward ? first : last, along, outward: along.cross(up).normalize(), up, length: first.distanceTo(last) };
  }

  /**
   * What lies at each end of each edge: another edge of the statement (on
   * the same face, sharing the end's vertex, or on the wall's other face,
   * the two ends joined by an edge through the thickness), the seam of an
   * earlier flange's bend, or a narrow face of the outline — with the
   * direction the outline runs on in.
   */
  private static neighbours(model: SheetModel, reads: FlangeEdgeRead[]): [Neighbour, Neighbour][] {
    const solid = model.solid;
    const skin = new Set<Face>([...model.sideA, ...model.sideB]);
    const bendOf = (face: Face): Bend | undefined => model.bends.find(bend => bend.facesA.includes(face) || bend.facesB.includes(face));
    const throughThickness = (v: Vertex, w: Vertex): boolean => solid.getEdges().some(edge => {
      const first = edge.getFirstVertex();
      const last = edge.getLastVertex();
      try {
        const joins = (first.isSame(v) && last.isSame(w)) || (first.isSame(w) && last.isSame(v));
        return joins && solid.getFacesOfEdge(edge).every(face => !skin.has(face));
      } finally {
        first.dispose();
        last.dispose();
      }
    });

    const vertices = reads.map(read => FlangeCorners.verticesOf(read.edge, read.site));
    try {
      return FlangeCorners.neighboursAt(model, reads, vertices, throughThickness, bendOf);
    } finally {
      vertices.flat().forEach(vertex => vertex.dispose());
    }
  }

  private static neighboursAt(
    model: SheetModel,
    reads: FlangeEdgeRead[],
    vertices: [Vertex, Vertex][],
    throughThickness: (v: Vertex, w: Vertex) => boolean,
    bendOf: (face: Face) => Bend | undefined,
  ): [Neighbour, Neighbour][] {
    const solid = model.solid;
    return reads.map((read, flange) => vertices[flange].map((vertex, end): Neighbour => {
      for (let other = 0; other < reads.length; other++) {
        if (other === flange) {
          continue;
        }
        for (const otherEnd of [0, 1] as const) {
          const theirs = vertices[other][otherEnd];
          if (theirs.isSame(vertex)) {
            return { kind: 'edge', other: { flange: other, end: otherEnd }, sameFace: reads[other].found.wallFace.isSame(read.found.wallFace) };
          }
        }
      }
      for (let other = 0; other < reads.length; other++) {
        if (other === flange || reads[other].found.wall.id !== read.found.wall.id || reads[other].found.side === read.found.side) {
          continue;
        }
        for (const otherEnd of [0, 1] as const) {
          if (throughThickness(vertex, vertices[other][otherEnd])) {
            return { kind: 'edge', other: { flange: other, end: otherEnd }, sameFace: false };
          }
        }
      }
      const next = read.found.wallFace.getEdges().find(edge => !edge.isSame(read.edge) && FlangeCorners.endsAt(edge, vertex) !== null);
      if (!next) {
        return { kind: 'none' };
      }
      const away = FlangeCorners.awayFrom(next, vertex);
      const across = solid.getFacesOfEdge(next).find(face => !face.isSame(read.found.wallFace));
      const bend = across ? bendOf(across) : undefined;
      return bend ? { kind: 'bend', bend, seam: next, away } : { kind: 'outline', away };
    }) as [Neighbour, Neighbour]);
  }

  /** Which end of `edge` is `vertex`: 'start', 'end', or null for neither. */
  private static endsAt(edge: Edge, vertex: Vertex): 'start' | 'end' | null {
    const first = edge.getFirstVertex();
    const last = edge.getLastVertex();
    try {
      return first.isSame(vertex) ? 'start' : last.isSame(vertex) ? 'end' : null;
    } finally {
      first.dispose();
      last.dispose();
    }
  }

  /** The direction `edge` leaves `vertex` in, one of its ends. */
  private static awayFrom(edge: Edge, vertex: Vertex): Vector3d {
    const raw = edge.getShape() as Parameters<typeof EdgeOps.getEdgeTangentRaw>[0];
    return FlangeCorners.endsAt(edge, vertex) === 'start'
      ? EdgeOps.getEdgeTangentRaw(raw, 'start')
      : EdgeOps.getEdgeTangentRaw(raw, 'end').multiply(-1);
  }
}

/** Making the solids of a flange's cuts, and moving a plan with a copy of the flange. */
export class FlangeCuts {
  /**
   * The solid of `cut`; `size` is how big a block the trims are, enough to
   * take everything of a wall beyond their plane.
   */
  static solid(cut: FlangeCut, thickness: number, size: number): Solid | null {
    switch (cut.kind) {
      case 'miter':
        return ReliefOps.miterTrim(cut.corner, cut.own, cut.other, cut.gap, size);
      case 'bend-end':
        return ReliefOps.bendEnd(cut.site, thickness);
      case 'corner-relief':
        return ReliefOps.cornerRelief(cut.site, cut.type, thickness);
      case 'bend-relief':
        return ReliefOps.bendRelief(cut.site, cut.type, cut.size, thickness);
    }
  }

  /** The solids of `cuts`, freed together when one of them fails. */
  static solids(cuts: FlangeCut[], thickness: number, size: number): Solid[] {
    const made: Solid[] = [];
    try {
      for (const cut of cuts) {
        const solid = FlangeCuts.solid(cut, thickness, size);
        if (solid) {
          made.push(solid);
        }
      }
      return made;
    } catch (error) {
      made.forEach(solid => solid.dispose());
      throw error;
    }
  }

  /** `plan` as a copy moved by `matrix` builds it. */
  static moved(plan: FlangePlan, matrix: Matrix4): FlangePlan {
    return {
      layouts: plan.layouts.map(layout => FlangeGeometry.movedLayout(layout, matrix)),
      wallCuts: plan.wallCuts.map(cuts => cuts.map(cut => FlangeCuts.movedCut(cut, matrix))),
      stockCuts: plan.stockCuts.map(cut => FlangeCuts.movedCut(cut, matrix)),
      warnings: plan.warnings,
    };
  }

  private static movedCut(cut: FlangeCut, matrix: Matrix4): FlangeCut {
    const point = (p: Point) => p.transform(matrix);
    const direction = (from: Point, v: Vector3d) => point(from).vectorTo(point(from.add(v))).normalize();
    switch (cut.kind) {
      case 'miter':
        return { ...cut, corner: point(cut.corner), own: direction(cut.corner, cut.own), other: direction(cut.corner, cut.other) };
      case 'corner-relief': {
        const { centre, along, up } = cut.site;
        return {
          ...cut,
          site: { ...cut.site, centre: point(centre), along: [direction(centre, along[0]), direction(centre, along[1])], up: direction(centre, up) },
        };
      }
      case 'bend-end': {
        const moved = FlangeGeometry.movedFrame(cut.site.frame, matrix);
        const range = moved.reversed ? FlangeGeometry.reversedRange(cut.site.range, cut.site.frame.length) : cut.site.range;
        return { kind: 'bend-end', site: { ...cut.site, frame: moved.frame, range } };
      }
      case 'bend-relief': {
        const moved = FlangeGeometry.movedFrame(cut.site.frame, matrix);
        const site: BendReliefSite = moved.reversed
          ? { ...cut.site, frame: moved.frame, at: cut.site.frame.length - cut.site.at, away: cut.site.away === 1 ? -1 : 1 }
          : { ...cut.site, frame: moved.frame };
        return { ...cut, site };
      }
    }
  }
}
