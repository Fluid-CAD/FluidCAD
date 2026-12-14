import type { Geom_Surface, TopoDS_Edge, TopoDS_Face, TopoDS_Shape, TopoDS_Vertex } from "ocjs-fluidcad";
import { BuildError } from "../../common/build-error.js";
import { Face } from "../../common/face.js";
import { Sheet } from "../../common/sheet.js";
import type { Solid } from "../../common/solid.js";
import { Point } from "../../math/point.js";
import { Vector3d } from "../../math/vector3d.js";
import { Convert } from "../convert.js";
import { Explorer } from "../explorer.js";
import { getOC } from "../init.js";
import { SheetOps } from "../sheet-ops.js";
import { LoftPlan, Vec, type LoftLayout, type LoftLine, type LoftPlaneStation, type LoftRolledStation, type LoftVec3 } from "./loft-plan.js";

/** The frame a layout is read in: the first profile's plane. */
export type LoftFrame = { origin: Point; x: Vector3d; y: Vector3d; z: Vector3d };

export type LoftSkinSpec = {
  layout: LoftLayout;
  frame: LoftFrame;
  /** Where side A's faces lie from the profiles' own face, along the facets' normals (out of a closed profile). */
  offsetA: number;
  /** Where side B's faces lie. */
  offsetB: number;
  /** The inside radius of the bends between facets. */
  radius: number;
};

/** One wall or bend of a built transition, with its face on each side of the sheet. */
export type BuiltLoftRegion =
  | { kind: 'wall'; a: Face; b: Face }
  | {
    kind: 'bend';
    a: Face;
    b: Face;
    /** The inside radius; of a cone, where it is widest. */
    radius: number;
    /** How far the bend turns about its axis, in degrees. */
    angle: number;
    insideOn: 'a' | 'b';
    /** Whether the bend is a cone: a rolled region between arcs of two radii. */
    conical: boolean;
  };

/** A lofted flange as built. Every face is a face of `solid`. */
export type BuiltLoft = {
  solid: Solid;
  /** Walls and bends in the order the profiles run. */
  regions: BuiltLoftRegion[];
  /** The narrow faces along the first profile, region by region. */
  startRim: Face[];
  /** The narrow faces along the second profile. */
  endRim: Face[];
  /** The two narrow faces where the sheet starts and ends: the sides of the rip, or the ends of open profiles. */
  ends: Face[];
};

/** A facet as it is cut: its four corners on the profiles' own face. */
type WallShape = { station: LoftPlaneStation; bl: LoftVec3; br: LoftVec3; tr: LoftVec3; tl: LoftVec3 };

/** The bend between two facets: a cylinder tangent to both. */
type BendShape = {
  /** A point on the axis. */
  centre: LoftVec3;
  /** The axis, turning from the first facet to the second right-handed. */
  axis: LoftVec3;
  /** From the axis to the line the bend leaves the first facet on. */
  radial: LoftVec3;
  angle: number;
  /** The radius on the profiles' own face. */
  radius: number;
  /** 1 where the axis is behind the facets (their normals look away from it). */
  sign: 1 | -1;
  /** Where the bend leaves the first facet and meets the second. */
  leaves: LoftLine;
  meets: LoftLine;
  /** The line the two facets would meet on, were the bend sharp. */
  crease: LoftLine;
};

/** The walls and bends of a transition as they are cut, station by station: a bend at the index of the facet it leaves. */
export type LoftShapes = { bends: (BendShape | null)[]; walls: (WallShape | null)[]; share: number };

/** A facet with no flat between its bends: the refusal a wider corner rounding may lift. */
export class LoftNoFlatError extends BuildError {}

/**
 * The solid of a lofted flange, made from its layout: every facet a flat
 * wall one thickness deep, every line two facets meet on a cylindrical bend
 * of the rules' radius about an axis along that line, every smooth region
 * the cone or cylinder through its two arcs. Each face is made on its own
 * surface from the layout's numbers — the walls from their corners, the
 * bends from the lines they leave their walls on — and the faces sewn into
 * one solid, so which face is which wall or bend is known from the making,
 * never read back.
 *
 * The narrow faces are square to the sheet everywhere: along the profiles,
 * a wall ends on its profile's line and a bend runs from one wall's end to
 * the next.
 */
export class LoftSkin {
  /** A facet narrower than this between its bends is no wall. */
  private static readonly MIN_FLAT = 1e-4;
  private static readonly SEWING_TOLERANCE = 1e-6;

  /**
   * The walls and bends of `spec` as they are cut, without making them:
   * refused where a facet has no flat left between its bends. `share` is
   * the least part of a facet, measured along either profile, that stays
   * flat.
   */
  static shapes(spec: LoftSkinSpec): LoftShapes {
    const { layout } = spec;
    const stations = layout.stations;
    const bends = stations.map((station, at) => {
      const next = stations[at + 1];
      return station.kind === 'plane' && next?.kind === 'plane' ? LoftSkin.bendBetween(station, next, spec) : null;
    });
    // The line between station `at` and the next: where the first ends, where the second starts, and where their surfaces would meet sharp.
    const boundary = (at: number): { before: LoftLine; after: LoftLine; sharp: LoftLine } => {
      const [one, two] = [stations[at], stations[at + 1]];
      const bend = bends[at];
      if (bend) {
        return { before: bend.leaves, after: bend.meets, sharp: bend.crease };
      }
      const ruling = one.kind === 'rolled' ? LoftSkin.rulingOf(one, one.tau1, layout.height) : LoftSkin.rulingOf(two as LoftRolledStation, (two as LoftRolledStation).tau0, layout.height);
      return { before: ruling, after: ruling, sharp: ruling };
    };
    let share = 1;
    const walls = stations.map((station, at): WallShape | null => {
      if (station.kind !== 'plane') {
        return null;
      }
      const [first, last] = [at === 0, at === stations.length - 1];
      const left = first ? layout.start! : boundary(at - 1).after;
      const right = last ? layout.end! : boundary(at).before;
      const wall = LoftSkin.wallOf(station, left, right);
      const whole = LoftSkin.wallOf(station, first ? layout.start! : boundary(at - 1).sharp, last ? layout.end! : boundary(at).sharp, false);
      const along = (from: LoftVec3, to: LoftVec3) => Vec.dot(Vec.sub(to, from), station.d);
      share = Math.min(share, along(wall.bl, wall.br) / along(whole.bl, whole.br), along(wall.tl, wall.tr) / along(whole.tl, whole.tr));
      return wall;
    });
    return { bends, walls, share };
  }

  static build(spec: LoftSkinSpec, shapes: LoftShapes = LoftSkin.shapes(spec)): BuiltLoft {
    const { layout } = spec;
    const stations = layout.stations;
    const { bends, walls } = shapes;
    const maker = new FaceMaker(spec);
    try {
      const regions: { kind: 'wall' | 'bend'; a: TopoDS_Face; b: TopoDS_Face; numbers?: Omit<Extract<BuiltLoftRegion, { kind: 'bend' }>, 'kind' | 'a' | 'b'> }[] = [];
      const startRim: TopoDS_Face[] = [];
      const endRim: TopoDS_Face[] = [];
      const ends: TopoDS_Face[] = [];
      const inside = (sign: 1 | -1): 'a' | 'b' => (sign > 0) === (spec.offsetA < spec.offsetB) ? 'a' : 'b';
      const closeEnd = (line: LoftLine, station: LoftPlaneStation | LoftRolledStation, tau: number) => {
        const n = station.kind === 'plane' ? station.n : LoftSkin.normalAt(station, tau, layout.height);
        const bottom = LoftSkin.atHeight(line, 0);
        const top = LoftSkin.atHeight(line, layout.height);
        ends.push(maker.quad(
          Vec.add(bottom, Vec.scale(n, spec.offsetA)), Vec.add(top, Vec.scale(n, spec.offsetA)),
          Vec.add(top, Vec.scale(n, spec.offsetB)), Vec.add(bottom, Vec.scale(n, spec.offsetB)),
        ));
      };
      stations.forEach((station, at) => {
        if (station.kind === 'plane') {
          const wall = walls[at]!;
          const n = station.n;
          const on = (point: LoftVec3, offset: number) => Vec.add(point, Vec.scale(n, offset));
          const [oa, ob] = [spec.offsetA, spec.offsetB];
          regions.push({
            kind: 'wall',
            a: maker.quad(on(wall.bl, oa), on(wall.br, oa), on(wall.tr, oa), on(wall.tl, oa)),
            b: maker.quad(on(wall.bl, ob), on(wall.br, ob), on(wall.tr, ob), on(wall.tl, ob)),
          });
          startRim.push(maker.quad(on(wall.bl, oa), on(wall.br, oa), on(wall.br, ob), on(wall.bl, ob)));
          endRim.push(maker.quad(on(wall.tl, oa), on(wall.tr, oa), on(wall.tr, ob), on(wall.tl, ob)));
          if (at === 0) {
            closeEnd(layout.start!, station, station.tau);
          }
          if (at === stations.length - 1) {
            closeEnd(layout.end!, station, station.tau);
          }
          const bend = bends[at];
          if (bend) {
            const next = walls[at + 1]!;
            const built = maker.cylinder(bend, wall, next);
            regions.push({
              kind: 'bend', a: built.a, b: built.b,
              numbers: { radius: spec.radius, angle: bend.angle * 180 / Math.PI, insideOn: inside(bend.sign), conical: false },
            });
            startRim.push(built.startRim);
            endRim.push(built.endRim);
          }
          return;
        }
        const built = maker.rolled(station, layout.height);
        const conical = Math.abs(station.radiusA - station.radiusB) > 1e-9;
        const least = Math.min(spec.offsetA, spec.offsetB);
        const most = Math.max(spec.offsetA, spec.offsetB);
        // The inside face is the one nearer the axis: the lower one of an arc turning counter-clockwise.
        const insideRadius = Math.max(station.radiusA, station.radiusB) + (station.turn > 0 ? least : -most) * built.cosine;
        regions.push({
          kind: 'bend', a: built.a, b: built.b,
          numbers: {
            radius: insideRadius,
            angle: Math.abs(station.tau1 - station.tau0) * 180 / Math.PI,
            insideOn: inside(station.turn),
            conical,
          },
        });
        startRim.push(built.startRim);
        endRim.push(built.endRim);
        if (at === 0) {
          closeEnd(LoftSkin.rulingOf(station, station.tau0, layout.height), station, station.tau0);
        }
        if (at === stations.length - 1) {
          closeEnd(LoftSkin.rulingOf(station, station.tau1, layout.height), station, station.tau1);
        }
      });

      const all = [...regions.flatMap(region => [region.a, region.b]), ...startRim, ...endRim, ...ends];
      const { solid, imageOf } = LoftSkin.sewn(all);
      const faces = solid.getFaces();
      const own = (raw: TopoDS_Face): Face => {
        const image = imageOf(raw);
        const found = faces.find(face => face.getShape().IsSame(image));
        if (!found) {
          throw new Error("LoftSkin: a face of the transition is not in the sewn solid");
        }
        return found;
      };
      return {
        solid,
        regions: regions.map((region): BuiltLoftRegion => region.kind === 'wall'
          ? { kind: 'wall', a: own(region.a), b: own(region.b) }
          : { kind: 'bend', a: own(region.a), b: own(region.b), ...region.numbers! }),
        startRim: startRim.map(own),
        endRim: endRim.map(own),
        ends: ends.map(own),
      };
    } finally {
      maker.dispose();
    }
  }

  /** The faces sewn into one solid, and what the sewing made of each face. */
  private static sewn(faces: TopoDS_Face[]): { solid: Solid; imageOf: (face: TopoDS_Face) => TopoDS_Shape } {
    const oc = getOC();
    const images = new Map<TopoDS_Face, TopoDS_Shape>();
    const { sewn, freeEdges } = SheetOps.sewRaw(faces, LoftSkin.SEWING_TOLERANCE, sewing => {
      for (const face of faces) {
        if (sewing.IsModifiedSubShape(face)) {
          images.set(face, sewing.ModifiedSubShape(face));
        }
      }
    });
    try {
      const shells = Explorer.findShapes(sewn, oc.TopAbs_ShapeEnum.TopAbs_SHELL as never);
      if (freeEdges > 0 || shells.length !== 1) {
        Explorer.deleteAll(shells);
        throw new BuildError(
          "loftedFlange: the walls and bends of this transition do not close into one sheet.",
          "Use fewer facets or a larger tolerance; if it still fails, the profiles are too tight for the sheet's thickness.",
        );
      }
      const shell = oc.TopoDS.Shell(shells[0]);
      Explorer.deleteAll(shells);
      const sheet = Sheet.fromTopoDSShell(shell);
      const solid = SheetOps.solidFromClosed(sheet, 'loftedFlange');
      return { solid, imageOf: face => images.get(face) ?? face };
    } finally {
      sewn.delete();
    }
  }

  /** The cylinder of the bend between two facets, tangent to both, its axis along the line they meet on. */
  private static bendBetween(first: LoftPlaneStation, second: LoftPlaneStation, spec: LoftSkinSpec): BendShape {
    const crease = LoftPlan.crease(first, second);
    const sign = (second.tau > first.tau ? 1 : -1) as 1 | -1;
    const angle = Math.acos(Math.min(1, Math.max(-1, Vec.dot(first.n, second.n))));
    // The inside face is the lower one where the facets turn counter-clockwise, the upper one where they turn back.
    const least = Math.min(spec.offsetA, spec.offsetB);
    const most = Math.max(spec.offsetA, spec.offsetB);
    const radius = sign > 0 ? spec.radius - least : spec.radius + most;
    const bisector = Vec.unit(Vec.add(first.n, second.n));
    const centre = Vec.add(crease.point, Vec.scale(bisector, -sign * radius / Math.cos(angle / 2)));
    const axis = Vec.unit(Vec.cross(first.n, second.n));
    const radial = Vec.scale(first.n, sign);
    return {
      centre, axis, radial, angle, radius, sign, crease,
      leaves: { point: Vec.add(centre, Vec.scale(first.n, sign * radius)), direction: axis },
      meets: { point: Vec.add(centre, Vec.scale(second.n, sign * radius)), direction: axis },
    };
  }

  /** A facet cut to the lines on its two sides and to the profiles' planes. */
  private static wallOf(station: LoftPlaneStation, left: LoftLine, right: LoftLine, checked = true): WallShape {
    const meet = (base: LoftVec3, line: LoftLine): LoftVec3 => {
      // base + s·d = line.point + k·line.direction, both in the facet's plane.
      const across = Vec.cross(line.direction, station.d);
      const k = Vec.dot(Vec.cross(Vec.sub(base, line.point), station.d), across) / Vec.dot(across, across);
      return Vec.add(line.point, Vec.scale(line.direction, k));
    };
    const wall: WallShape = {
      station,
      bl: meet(station.pa, left), br: meet(station.pa, right),
      tl: meet(station.pb, left), tr: meet(station.pb, right),
    };
    const widthA = Vec.dot(Vec.sub(wall.br, wall.bl), station.d);
    const widthB = Vec.dot(Vec.sub(wall.tr, wall.tl), station.d);
    if (checked && (!(widthA > LoftSkin.MIN_FLAT) || !(widthB > LoftSkin.MIN_FLAT))) {
      throw new LoftNoFlatError(
        "A wall of the transition has no flat left between its bends.",
        "Use a smaller bend radius, or .rolled() where a curve is a cone; a curve tighter than the bend radius cannot be made of facets.",
      );
    }
    return wall;
  }

  /** Where a line crosses the plane `z` above the first profile's. */
  private static atHeight(line: LoftLine, z: number): LoftVec3 {
    const k = (z - line.point.z) / line.direction.z;
    return Vec.add(line.point, Vec.scale(line.direction, k));
  }

  /** The straight line of a smooth region where its arcs run in direction `tau`. */
  static rulingOf(station: LoftRolledStation, tau: number, height: number): LoftLine {
    const at = (radius: number, z: number): LoftVec3 => ({
      x: station.centre.x + station.turn * radius * Math.sin(tau),
      y: station.centre.y - station.turn * radius * Math.cos(tau),
      z,
    });
    const [pa, pb] = [at(station.radiusA, 0), at(station.radiusB, height)];
    return { point: pa, direction: Vec.unit(Vec.sub(pb, pa)) };
  }

  /** The normal of a smooth region along that line, to the profiles' right. */
  private static normalAt(station: LoftRolledStation, tau: number, height: number): LoftVec3 {
    const d = { x: Math.cos(tau), y: Math.sin(tau), z: 0 };
    const ruling = LoftSkin.rulingOf(station, tau, height);
    return Vec.unit(Vec.scale(Vec.cross(d, ruling.direction), Math.sign(height)));
  }
}

/** Makes the faces of a transition in the world, from points and lines of the layout's frame. Owns what it makes until disposed. */
class FaceMaker {
  private readonly made: { delete(): void }[] = [];

  constructor(private readonly spec: LoftSkinSpec) {}

  dispose(): void {
    for (const item of this.made) {
      item.delete();
    }
    this.made.length = 0;
  }

  private keep<T extends { delete(): void }>(item: T): T {
    this.made.push(item);
    return item;
  }

  private point(local: LoftVec3): Point {
    const { origin, x, y, z } = this.spec.frame;
    return origin.add(x.multiply(local.x)).add(y.multiply(local.y)).add(z.multiply(local.z));
  }

  private vector(local: LoftVec3): Vector3d {
    const { x, y, z } = this.spec.frame;
    return x.multiply(local.x).add(y.multiply(local.y)).add(z.multiply(local.z));
  }

  /** A flat face on four corners, in order round it. */
  quad(p0: LoftVec3, p1: LoftVec3, p2: LoftVec3, p3: LoftVec3): TopoDS_Face {
    const oc = getOC();
    const corners = [p0, p1, p2, p3].map(local => Convert.toGpPnt(this.point(local)));
    const polygon = new oc.BRepBuilderAPI_MakePolygon(corners[0][0], corners[1][0], corners[2][0], corners[3][0], true);
    try {
      const wire = polygon.Wire();
      const maker = new oc.BRepBuilderAPI_MakeFace(wire, true);
      try {
        if (!maker.IsDone()) {
          throw new Error("LoftSkin: a flat face of the transition could not be made");
        }
        return this.keep(maker.Face());
      } finally {
        maker.delete();
        wire.delete();
      }
    } finally {
      polygon.delete();
      corners.forEach(([, dispose]) => dispose());
    }
  }

  /** The two faces of the bend between two walls, and the narrow faces at its ends. */
  cylinder(bend: BendShape, before: WallShape, after: WallShape): { a: TopoDS_Face; b: TopoDS_Face; startRim: TopoDS_Face; endRim: TopoDS_Face } {
    const oc = getOC();
    const along = (point: LoftVec3) => Vec.dot(Vec.sub(point, bend.centre), bend.axis);
    // Round the bend from the wall it leaves to the wall it meets, along the first profile, then back along the second.
    const loop: [number, number][] = [
      [0, along(before.br)], [bend.angle, along(after.bl)], [bend.angle, along(after.tl)], [0, along(before.tr)],
    ];
    const face = (offset: number) => {
      const [location, disposeLocation] = Convert.toGpPnt(this.point(bend.centre));
      const [z, disposeZ] = Convert.toGpDir(this.vector(bend.axis));
      const [x, disposeX] = Convert.toGpDir(this.vector(bend.radial));
      const placement = new oc.gp_Ax3(location, z, x);
      try {
        const surface = this.keep(new oc.Geom_CylindricalSurface(placement, bend.radius + bend.sign * offset));
        return this.onSurface(surface, loop);
      } finally {
        placement.delete();
        disposeX();
        disposeZ();
        disposeLocation();
      }
    };
    const a = face(this.spec.offsetA);
    const b = face(this.spec.offsetB);
    return { a: a.face, b: b.face, startRim: this.ruled(a.edges[0], b.edges[0]), endRim: this.ruled(a.edges[2], b.edges[2]) };
  }

  /** The two faces of a smooth region, on the cone or cylinder through its arcs, and the narrow faces at its ends. */
  rolled(station: LoftRolledStation, height: number): { a: TopoDS_Face; b: TopoDS_Face; startRim: TopoDS_Face; endRim: TopoDS_Face; cosine: number } {
    const oc = getOC();
    const up = Math.sign(height);
    const rise = Math.abs(height);
    const semiAngle = Math.atan2(station.radiusB - station.radiusA, rise);
    const [cosine, sine] = [Math.cos(semiAngle), Math.sin(semiAngle)];
    const span = Math.abs(station.tau1 - station.tau0);
    // The surface's angle grows counter-clockwise seen against its axis: start it at the end of the region it grows from.
    const forward = station.turn * up > 0;
    const tauAtZero = forward ? station.tau0 : station.tau1;
    const radial: LoftVec3 = { x: station.turn * Math.sin(tauAtZero), y: -station.turn * Math.cos(tauAtZero), z: 0 };
    const slant = rise / cosine;
    const loop: [number, number][] = forward
      ? [[0, 0], [span, 0], [span, slant], [0, slant]]
      : [[span, 0], [0, 0], [0, slant], [span, slant]];
    const face = (offset: number) => {
      // Out of a closed profile is away from the axis where the arcs turn counter-clockwise.
      const out = station.turn * offset;
      const radius = station.radiusA + out * cosine;
      const far = station.radiusB + out * cosine;
      if (!(radius > 1e-6) || !(far > 1e-6)) {
        throw new BuildError(
          "A rolled region of the transition is tighter than the sheet is thick.",
          "Use larger arcs, or put the thickness on the other side with .side().",
        );
      }
      const centre: LoftVec3 = { x: station.centre.x, y: station.centre.y, z: -up * out * sine };
      const [location, disposeLocation] = Convert.toGpPnt(this.point(centre));
      const [z, disposeZ] = Convert.toGpDir(this.vector({ x: 0, y: 0, z: up }));
      const [x, disposeX] = Convert.toGpDir(this.vector(radial));
      const placement = new oc.gp_Ax3(location, z, x);
      try {
        const surface: Geom_Surface = Math.abs(semiAngle) < 1e-9
          ? this.keep(new oc.Geom_CylindricalSurface(placement, radius))
          : this.keep(new oc.Geom_ConicalSurface(placement, semiAngle, radius));
        return this.onSurface(surface, loop);
      } finally {
        placement.delete();
        disposeX();
        disposeZ();
        disposeLocation();
      }
    };
    const a = face(this.spec.offsetA);
    const b = face(this.spec.offsetB);
    return { a: a.face, b: b.face, startRim: this.ruled(a.edges[0], b.edges[0]), endRim: this.ruled(a.edges[2], b.edges[2]), cosine };
  }

  /**
   * The face of `surface` inside the four-cornered loop of parameters, each
   * side a straight line in the parameters. The edges come back in the
   * loop's order.
   */
  private onSurface(surface: Geom_Surface, loop: [number, number][]): { face: TopoDS_Face; edges: TopoDS_Edge[] } {
    const oc = getOC();
    const vertices: TopoDS_Vertex[] = loop.map(([u, v]) => {
      const at = surface.Value(u, v);
      const maker = new oc.BRepBuilderAPI_MakeVertex(at);
      try {
        return this.keep(maker.Vertex());
      } finally {
        maker.delete();
        at.delete();
      }
    });
    const wire = new oc.BRepBuilderAPI_MakeWire();
    const edges: TopoDS_Edge[] = [];
    try {
      loop.forEach(([u, v], at) => {
        const [nextU, nextV] = loop[(at + 1) % loop.length];
        const length = Math.hypot(nextU - u, nextV - v);
        const start = new oc.gp_Pnt2d(u, v);
        const direction = new oc.gp_Dir2d(nextU - u, nextV - v);
        const line = new oc.Geom2d_Line(start, direction);
        const maker = new oc.BRepBuilderAPI_MakeEdge(line, surface, vertices[at], vertices[(at + 1) % loop.length], 0, length);
        try {
          if (!maker.IsDone()) {
            throw new Error("LoftSkin: an edge of a bend could not be made");
          }
          const edge = this.keep(maker.Edge());
          oc.BRepLib.BuildCurves3d(edge);
          edges.push(edge);
          wire.Add(edge);
        } finally {
          maker.delete();
          line.delete();
          direction.delete();
          start.delete();
        }
      });
      const outline = wire.Wire();
      const maker = new oc.BRepBuilderAPI_MakeFace(surface, outline, true);
      try {
        if (!maker.IsDone()) {
          throw new Error("LoftSkin: a face of a bend could not be made");
        }
        return { face: this.keep(maker.Face()), edges };
      } finally {
        maker.delete();
        outline.delete();
      }
    } finally {
      wire.delete();
    }
  }

  /** The face ruled between two edges that run the same way: square to the sheet along the end of a bend. */
  private ruled(first: TopoDS_Edge, second: TopoDS_Edge): TopoDS_Face {
    const oc = getOC();
    const ruled = oc.BRepFill.Face(first, second);
    // Where the end lies in one plane (a cylinder cut square), a plane face on the same edges: later cuts meet a plane, not a B-spline.
    const wire = oc.BRepTools.OuterWire(ruled);
    const flat = new oc.BRepBuilderAPI_MakeFace(wire, true);
    try {
      if (flat.IsDone()) {
        ruled.delete();
        return this.keep(flat.Face());
      }
      return this.keep(ruled);
    } finally {
      flat.delete();
      wire.delete();
    }
  }
}
