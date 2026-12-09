import { ShapeFactory } from "../../common/shape-factory.js";
import type { Solid } from "../../common/solid.js";
import { Plane } from "../../math/plane.js";
import type { Point } from "../../math/point.js";
import { Vector3d } from "../../math/vector3d.js";
import { Convert } from "../convert.js";
import { FaceOps } from "../face-ops.js";
import { Geometry } from "../geometry.js";
import { OccScope } from "../occ-scope.js";
import { EdgeWallOps, type EdgeFrame, type EdgeRange, type WallCorner } from "./edge-wall-ops.js";

/** The shape of the cut at the end of one bend. */
export type BendReliefShape = 'rectangle' | 'obround' | 'tear';

/** The shape of the cut where two bends meet at a corner; a closed corner has none. */
export type CornerReliefShape = 'square' | 'round' | 'closed';

/** The end of a bend that stops inside a wall: where its relief is cut. */
export type BendReliefSite = {
  /** The frame of the edge the bend runs along. */
  frame: EdgeFrame;
  /** Where the bend ends, along the edge from its start. */
  at: number;
  /** The way along the edge the relief lies from there, away from the bend: 1 towards the edge's end, -1 towards its start. */
  away: 1 | -1;
  /** Where the bend starts, along the frame's `outward` from the edge: 0 or less. */
  bendLine: number;
};

/** The two sizes of a bend relief; a tear has neither, only the width of its cut. */
export type BendReliefSize = {
  /** How far the relief runs into the wall past the line the bend starts on. */
  depth: number;
  /** How wide it is along the edge. */
  width: number;
};

/** A corner of a wall where two bends meet: where its corner relief is cut. */
export type CornerReliefSite = {
  /** Where the lines the two bends start on cross, on the face of the wall the bends' frames start from. */
  centre: Point;
  /** Along each of the two bend lines, away from the corner: unit vectors in the wall's plane. */
  along: [Vector3d, Vector3d];
  /** Out of that face, on the side the sheet folds to: the cut runs one thickness the other way. */
  up: Vector3d;
  /** From the centre to the sides of a square relief, along each bend line; the radius of a round one. */
  reach: number;
};

/**
 * A stretch of a bend at one of its ends, to be cut away whole: the bend
 * swept along its frame over `range`, starting `start` along the frame's
 * `outward` and turning `bend` degrees (towards `up` when positive) round
 * the inside radius `radius`, with the section's upper face level with the
 * frame's origin.
 */
export type BendEndSite = {
  frame: EdgeFrame;
  start: number;
  bend: number;
  radius: number;
  range: EdgeRange;
};

/**
 * The cuts that let a sheet fold where a bend stops short of the wall's
 * end, or where two bends meet at a corner of the wall. Each is a cutter
 * through the wall's thickness, beside the bend, or a solid the bend is
 * cut back or trimmed by.
 */
export class ReliefOps {
  /**
   * How far a relief of `type` reaches into the wall past the bend's line.
   * A rectangle reaches its depth. An obround keeps its full width up to
   * that line, so its round end — half its width deep — lies past it even
   * when the depth asked for is less. A tear stops on the line.
   */
  static reach(type: BendReliefShape, size: BendReliefSize): number {
    switch (type) {
      case 'rectangle':
        return size.depth;
      case 'obround':
        return Math.max(size.depth, size.width / 2);
      case 'tear':
        return 0;
    }
  }

  /**
   * The cutter of one bend relief: a slot from the wall's edge to past the
   * bend's line, square or round ended; for a tear, a slit `size.width`
   * wide that stops on that line.
   */
  static bendRelief(site: BendReliefSite, type: BendReliefShape, size: BendReliefSize, thickness: number): Solid {
    const far = site.at + site.away * size.width;
    const low = Math.min(site.at, far);
    const high = Math.max(site.at, far);
    const deep = site.bendLine - ReliefOps.reach(type, size);
    let corners: WallCorner[];
    if (type === 'obround') {
      const centre = deep + size.width / 2;
      corners = [
        { x: centre, y: low, via: { x: deep, y: (low + high) / 2 } },
        { x: 0, y: low },
        { x: 0, y: high },
        { x: centre, y: high },
      ];
    } else {
      corners = [
        { x: deep, y: low },
        { x: 0, y: low },
        { x: 0, y: high },
        { x: deep, y: high },
      ];
    }
    return EdgeWallOps.throughWall(site.frame, thickness, corners);
  }

  /**
   * The cutter of a corner relief through the wall's thickness: a square
   * centred where the two bend lines cross, its sides along them — a
   * rhombus where they do not cross square —, or a circle there; nothing
   * for a closed corner. The bends themselves are cut back as far by
   * {@link bendEnd}.
   */
  static cornerRelief(site: CornerReliefSite, type: CornerReliefShape, thickness: number): Solid | null {
    if (type === 'closed') {
      return null;
    }
    return OccScope.run(({ oc, track }) => {
      const { up, reach } = site;
      // Drawn on the wall's far face and swept back through it, anticlockwise about the sweep.
      const centre = site.centre.subtract(up.multiply(thickness));
      let [a, b] = site.along.map(direction => direction.multiply(reach));
      if (a.cross(b).dot(up) < 0) {
        [a, b] = [b, a];
      }
      const wireMaker = new oc.BRepBuilderAPI_MakeWire();
      if (type === 'round') {
        const circle = track(Geometry.makeCircle(centre, reach, up));
        wireMaker.Add(track(Geometry.makeEdgeFromCircleRaw(circle)));
      } else {
        const corners = [centre.add(a).add(b), centre.subtract(a).add(b), centre.subtract(a).subtract(b), centre.add(a).subtract(b)];
        corners.forEach((corner, at) => {
          const next = corners[(at + 1) % corners.length];
          wireMaker.Add(track(Geometry.makeEdgeFromCurveRaw(track(Geometry.makeSegment(corner, next)))));
        });
      }
      const wire = track(wireMaker.Wire());
      const [plane, disposePlane] = Convert.toGpPln(Plane.fromPointAndNormal(centre, up));
      const outline = track(FaceOps.makeFaceOnPlane(wire, plane));
      disposePlane();
      const [sweep, disposeSweep] = Convert.toGpVec(up.multiply(thickness));
      const prism = new oc.BRepPrimAPI_MakePrism(outline, sweep, false, true);
      disposeSweep();
      return ShapeFactory.fromShape(track(prism.Shape())) as Solid;
    });
  }

  /**
   * The cutter that takes a stretch of a bend away whole, at one of its
   * ends: the bend's own section over `site.range`, its two round faces a
   * little inside and outside the bend's so the cut leaves none of them
   * behind. It stops on the planes the bend starts and ends on, so the wall
   * beyond the bend and the wall it starts from are left as they are.
   */
  static bendEnd(site: BendEndSite, thickness: number): Solid {
    const margin = Math.min(thickness / 20, site.radius / 2);
    const { frame } = site;
    const built = EdgeWallOps.build({
      frame: { ...frame, origin: frame.origin.add(frame.up.multiply(margin)) },
      thickness: thickness + 2 * margin,
      start: site.start,
      runs: [{ bend: site.bend, radius: site.radius - margin }],
      range: site.range,
    });
    for (const face of [built.nearEnd, built.farEnd, ...built.sides, ...built.runs.flatMap(run => [run.upper, run.lower])]) {
      face.dispose();
    }
    return built.solid;
  }

  /**
   * The cutter that trims a wall running from `corner` along `own` back to
   * the plane that halves the corner it makes with the wall running along
   * `other` — both directions in the wall's plane, away from the corner —
   * stopping `gap / 2` short of that plane. Two walls trimmed so, each by
   * its own, meet `gap` apart. The cutter is a block `size` across, big
   * enough to take everything of the wall on the far side.
   */
  static miterTrim(corner: Point, own: Vector3d, other: Vector3d, gap: number, size: number): Solid {
    const normal = own.subtract(other).normalize();
    return ReliefOps.beyond(corner.add(normal.multiply(gap / 2)), normal, size);
  }

  /** A block `size` across behind the plane through `point` square to `keep`: it takes what lies on the side `keep` points away from. */
  private static beyond(point: Point, keep: Vector3d, size: number): Solid {
    return OccScope.run(({ oc, track }) => {
      const helper = Math.abs(keep.x) < 0.9 ? Vector3d.unitX() : Vector3d.unitY();
      const u = keep.cross(helper).normalize();
      const v = keep.cross(u).normalize();
      // Anticlockwise about the sweep, which runs away from the side kept.
      const corners = [
        point.add(u.multiply(size)).add(v.multiply(size)),
        point.add(u.multiply(size)).subtract(v.multiply(size)),
        point.subtract(u.multiply(size)).subtract(v.multiply(size)),
        point.subtract(u.multiply(size)).add(v.multiply(size)),
      ];
      const wireMaker = new oc.BRepBuilderAPI_MakeWire();
      corners.forEach((corner, at) => {
        const next = corners[(at + 1) % corners.length];
        wireMaker.Add(track(Geometry.makeEdgeFromCurveRaw(track(Geometry.makeSegment(corner, next)))));
      });
      const [plane, disposePlane] = Convert.toGpPln(Plane.fromPointAndNormal(point, keep.multiply(-1)));
      const outline = track(FaceOps.makeFaceOnPlane(track(wireMaker.Wire()), plane));
      disposePlane();
      const [sweep, disposeSweep] = Convert.toGpVec(keep.multiply(-size));
      const prism = new oc.BRepPrimAPI_MakePrism(outline, sweep, false, true);
      disposeSweep();
      return ShapeFactory.fromShape(track(prism.Shape())) as Solid;
    });
  }
}
