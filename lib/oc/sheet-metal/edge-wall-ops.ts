import type { TopoDS_Edge, TopoDS_Shape, TopoDS_Vertex } from "ocjs-fluidcad";
import { BuildError } from "../../common/build-error.js";
import type { Face } from "../../common/face.js";
import { ShapeFactory } from "../../common/shape-factory.js";
import type { Solid } from "../../common/solid.js";
import { Plane } from "../../math/plane.js";
import { Point } from "../../math/point.js";
import { Vector3d } from "../../math/vector3d.js";
import { mmTol } from "../../units/tolerance.js";
import { BooleanOps } from "../boolean-ops.js";
import { Convert } from "../convert.js";
import { Explorer } from "../explorer.js";
import { getOC } from "../init.js";
import { EdgeOps } from "../edge-ops.js";
import { FaceOps } from "../face-ops.js";
import { Geometry } from "../geometry.js";
import { OccScope } from "../occ-scope.js";
import { OrientedFaces } from "../oriented-faces.js";
import { ShapeOps } from "../shape-ops.js";

/**
 * A straight edge of a wall as the tools that grow the sheet from it see
 * it. The three directions are unit vectors at right angles, with
 * `along × up = outward`.
 */
export type EdgeFrame = {
  /** The edge's start, on the face of the wall the sheet folds towards. */
  origin: Point;
  /** Along the edge, from its start to its end. */
  along: Vector3d;
  /** In the wall's plane, away from the wall. */
  outward: Vector3d;
  /** Out of the wall, on the side the sheet folds towards. */
  up: Vector3d;
  /** The edge's length. */
  length: number;
};

/** Where along an edge a tool acts: from `start`, measured from the edge's start, over `length`. */
export type EdgeRange = { start: number; length: number };

/**
 * How wide a tool's wall is and where it sits along its edge. Nothing given
 * is the whole edge; `width` alone is centred; `width` with `offset` starts
 * that far from the edge's start, or ends that far from its end; `inset`
 * leaves a distance at each end and takes what remains.
 */
export type EdgePlacement = {
  width?: number;
  offset?: number;
  from?: 'start' | 'end';
  inset?: [number, number];
};

/** The words {@link EdgeSpan.resolve}'s refusals are said in: the tool's wall ("flange") and the unit of its lengths. */
export type EdgeSpanWords = { noun: string; unit: string };

/** The one place a placement along an edge becomes a range. */
export class EdgeSpan {
  static resolve(edgeLength: number, placement: EdgePlacement, words: EdgeSpanWords): EdgeRange {
    const { noun, unit } = words;
    const tolerance = mmTol(1e-6);
    const show = (value: number) => `${EdgeSpan.rounded(value)} ${unit}`;
    if (placement.inset) {
      const [fromStart, fromEnd] = placement.inset;
      if (!(fromStart >= 0) || !(fromEnd >= 0)) {
        throw new BuildError(
          `${noun}: the distances from the edge's ends must be 0 or more; got ${fromStart} and ${fromEnd}.`,
          "Give the distance from the start, then from the end, e.g. `.inset(25, 15)`.",
        );
      }
      const left = edgeLength - fromStart - fromEnd;
      if (left <= tolerance) {
        throw new BuildError(
          `Nothing is left of the edge (${show(edgeLength)}) after ${show(fromStart)} and ${show(fromEnd)}.`,
          `The two distances must add up to less than ${show(edgeLength)}.`,
        );
      }
      return { start: fromStart, length: left };
    }
    if (placement.width === undefined) {
      return { start: 0, length: edgeLength };
    }
    const width = placement.width;
    if (!(width > 0)) {
      throw new BuildError(
        `${noun}: the width must be greater than 0; got ${width}.`,
        "Give the width along the edge, e.g. `.width(50)`.",
      );
    }
    const offset = placement.offset;
    if (offset !== undefined && !(offset >= 0)) {
      throw new BuildError(
        `${noun}: the distance from the edge's end must be 0 or more; got ${offset}.`,
        "Give the distance from the edge's start, e.g. `.offset(10)`, or from its end: `.offset(10, \"end\")`.",
      );
    }
    const room = edgeLength - (offset ?? 0);
    if (width > room + tolerance) {
      throw new BuildError(
        `The ${noun} is wider than its edge (${show(edgeLength)}).`,
        offset
          ? `${show(room)} of the edge is left ${show(offset)} from its ${placement.from === 'end' ? 'end' : 'start'}.`
          : `The width can be ${show(edgeLength)} at most.`,
      );
    }
    const fitted = Math.min(width, room);
    if (offset === undefined) {
      return { start: (edgeLength - fitted) / 2, length: fitted };
    }
    return { start: placement.from === 'end' ? edgeLength - offset - fitted : offset, length: fitted };
  }

  /** A length as a message shows it: no more decimals than a reader can use. */
  static rounded(value: number): number {
    return Math.round(value * 1e4) / 1e4;
  }
}

/**
 * One stretch of the cross-section a tool sweeps along an edge: a flat run
 * of a length, or a bend through an angle in degrees round an inside
 * radius. A positive angle folds towards the frame's `up`, a negative one
 * away from it.
 */
export type SectionRun = { wall: number } | { bend: number; radius: number };

export type EdgeWallSpec = {
  frame: EdgeFrame;
  thickness: number;
  /**
   * Where the section starts, along `outward` from the edge: 0 on the
   * edge, negative inside the wall (which is then trimmed back that far).
   * It starts heading outward, its upper face level with the frame's origin.
   */
  start: number;
  runs: SectionRun[];
  range: EdgeRange;
};

/** A stretch of the section as built: the face each of its two edges swept. */
export type BuiltRun = {
  run: SectionRun;
  /** The face on the side the frame's `up` looks out of where the section starts. */
  upper: Face;
  lower: Face;
};

/** What {@link EdgeWallOps.build} made, every face named by the edge of the section that swept it. */
export type BuiltEdgeWall = {
  solid: Solid;
  runs: BuiltRun[];
  /** The face the section starts on: where it joins the wall. */
  nearEnd: Face;
  /** The face the section ends on: the sheet's new outline. */
  farEnd: Face;
  /** The two ends of the sweep: at the range's start, and at its end. */
  sides: [Face, Face];
};

/**
 * A sweep of {@link EdgeWallOps.build} once {@link EdgeWallOps.trimmed} has cut
 * it: each run's faces and the far end as before, the face the section
 * started on — whatever is left of it, one face or none — and the rest.
 */
export type TrimmedEdgeWall = {
  solid: Solid;
  runs: BuiltRun[];
  nearEnd: Face[];
  farEnd: Face;
  /** What is left of the sweep's two ends, and the faces the cut left in place of what it took. */
  rim: Face[];
};

/** A corner of an outline drawn on a wall, `x` along the frame's `outward`, `y` along the edge; `via` bows the stroke that reaches it through that point. */
export type WallCorner = { x: number; y: number; via?: { x: number; y: number } };

/** Where a section's centre line is and the way it heads, in the section's own plane: `x` outward, `z` up. */
type Pen = { x: number; z: number; heading: number };

/**
 * The centre line of a section, drawn run by run. Pure arithmetic: the
 * build and whatever needs to know where a section ends without building
 * it (a wall that ends on a target) read the same pen.
 */
class SectionPen {
  x: number;
  z: number;
  heading = 0;

  constructor(start: number, private readonly thickness: number) {
    this.x = start;
    this.z = -thickness / 2;
  }

  /** The point `offset` to the upper (1) or lower (-1) side of the pen. */
  beside(side: 1 | -1, offset = this.thickness / 2): { x: number; z: number } {
    return {
      x: this.x - side * offset * Math.sin(this.heading),
      z: this.z + side * offset * Math.cos(this.heading),
    };
  }

  /** Draw `run`; for a bend, `midway` is called with the pen half way round it. */
  draw(run: SectionRun, midway?: () => void): void {
    if ('wall' in run) {
      this.x += run.wall * Math.cos(this.heading);
      this.z += run.wall * Math.sin(this.heading);
      return;
    }
    // The centre line turns about a point on the side it folds towards.
    const turn = run.bend * Math.PI / 180;
    const side = Math.sign(turn);
    const reach = run.radius + this.thickness / 2;
    const cx = this.x - side * reach * Math.sin(this.heading);
    const cz = this.z + side * reach * Math.cos(this.heading);
    const from = this.heading;
    const swing = (angle: number) => {
      this.x = cx + side * reach * Math.sin(angle);
      this.z = cz - side * reach * Math.cos(angle);
      this.heading = angle;
    };
    swing(from + turn / 2);
    midway?.();
    swing(from + turn);
  }

  state(): Pen {
    return { x: this.x, z: this.z, heading: this.heading };
  }
}

/**
 * Sheet grown from a straight edge of a wall: a cross-section — bends and
 * flat runs, one thickness wide — swept along the edge. Each face of the
 * result is named by the edge of the section that swept it, so the tool
 * that asked can write its record without looking at the solid.
 */
export class EdgeWallOps {
  /** The point of the frame's space at `x` outward, `y` along the edge and `z` up. */
  static pointAt(frame: EdgeFrame, x: number, y: number, z: number): Point {
    return frame.origin
      .add(frame.outward.multiply(x))
      .add(frame.along.multiply(y))
      .add(frame.up.multiply(z));
  }

  /**
   * Where the section of `runs` ends, at mid-thickness, half way along
   * `range`: the point, and the way the sheet heads there.
   */
  static sectionEnd(spec: Omit<EdgeWallSpec, 'range'> & { range: EdgeRange }): { point: Point; heading: Vector3d } {
    const pen = new SectionPen(spec.start, spec.thickness);
    spec.runs.forEach(run => pen.draw(run));
    const { x, z, heading } = pen.state();
    return {
      point: EdgeWallOps.pointAt(spec.frame, x, spec.range.start + spec.range.length / 2, z),
      heading: spec.frame.outward.multiply(Math.cos(heading)).add(spec.frame.up.multiply(Math.sin(heading))),
    };
  }

  /**
   * How far the section of `spec` reaches along the frame's `outward`, its
   * faces' furthest point: past the edge's plane where positive.
   */
  static sectionExtent(spec: Omit<EdgeWallSpec, 'range'>): { outward: number } {
    const pen = new SectionPen(spec.start, spec.thickness);
    let outward = Math.max(pen.beside(1).x, pen.beside(-1).x);
    const take = () => {
      outward = Math.max(outward, pen.beside(1).x, pen.beside(-1).x);
    };
    for (const run of spec.runs) {
      if ('bend' in run) {
        // A bend's furthest point outward may lie inside it: follow it in small turns.
        const steps = Math.max(1, Math.ceil(Math.abs(run.bend) / 5));
        for (let step = 0; step < steps; step++) {
          pen.draw({ bend: run.bend / steps, radius: run.radius });
          take();
        }
      } else {
        pen.draw(run);
        take();
      }
    }
    return { outward };
  }

  static build(spec: EdgeWallSpec): BuiltEdgeWall {
    const { frame, thickness, runs, range } = spec;
    return OccScope.run(({ oc, track }) => {
      const pen = new SectionPen(spec.start, thickness);
      const place = (at: { x: number; z: number }) => EdgeWallOps.pointAt(frame, at.x, range.start, at.z);
      const vertexAt = (p: Point): TopoDS_Vertex => {
        const [pnt, dispose] = Convert.toGpPnt(p);
        const maker = new oc.BRepBuilderAPI_MakeVertex(pnt);
        try {
          return track(maker.Vertex());
        } finally {
          dispose();
        }
      };
      const edgeOn = (curve: ReturnType<typeof Geometry.makeSegment>, from: TopoDS_Vertex, to: TopoDS_Vertex): TopoDS_Edge =>
        track(EdgeOps.makeEdgeFromCurveAndVerticesRaw(track(curve), from, to));

      type Stretch = { run: SectionRun; upper: TopoDS_Edge; lower: TopoDS_Edge };
      const stretches: Stretch[] = [];
      const startUpper = place(pen.beside(1));
      const startLower = place(pen.beside(-1));
      let lastUpper = vertexAt(startUpper);
      let lastLower = vertexAt(startLower);
      const firstUpper = lastUpper;
      const firstLower = lastLower;
      for (const run of runs) {
        const fromUpper = place(pen.beside(1));
        const fromLower = place(pen.beside(-1));
        let midUpper: Point | null = null;
        let midLower: Point | null = null;
        pen.draw(run, () => {
          midUpper = place(pen.beside(1));
          midLower = place(pen.beside(-1));
        });
        const toUpper = place(pen.beside(1));
        const toLower = place(pen.beside(-1));
        const nextUpper = vertexAt(toUpper);
        const nextLower = vertexAt(toLower);
        stretches.push({
          run,
          upper: edgeOn(midUpper ? Geometry.makeArcThreePoints(fromUpper, midUpper, toUpper) : Geometry.makeSegment(fromUpper, toUpper), lastUpper, nextUpper),
          lower: edgeOn(midLower ? Geometry.makeArcThreePoints(fromLower, midLower, toLower) : Geometry.makeSegment(fromLower, toLower), lastLower, nextLower),
        });
        lastUpper = nextUpper;
        lastLower = nextLower;
      }
      const nearEnd = edgeOn(Geometry.makeSegment(startLower, startUpper), firstLower, firstUpper);
      const farEnd = edgeOn(Geometry.makeSegment(place(pen.beside(-1)), place(pen.beside(1))), lastLower, lastUpper);

      const wireMaker = new oc.BRepBuilderAPI_MakeWire();
      wireMaker.Add(nearEnd);
      stretches.forEach(stretch => wireMaker.Add(stretch.upper));
      wireMaker.Add(farEnd);
      [...stretches].reverse().forEach(stretch => wireMaker.Add(stretch.lower));
      // The outline runs anticlockwise about the sweep direction: on a plane facing that way it bounds the section, not its complement.
      const [sectionPlane, disposePlane] = Convert.toGpPln(Plane.fromPointAndNormal(place({ x: 0, z: 0 }), frame.along));
      const section = track(FaceOps.makeFaceOnPlane(track(wireMaker.Wire()), sectionPlane));
      disposePlane();
      const [sweep, disposeSweep] = Convert.toGpVec(frame.along.multiply(range.length));
      const prism = new oc.BRepPrimAPI_MakePrism(section, sweep, false, true);
      disposeSweep();
      const raw = track(prism.Shape());
      const solid = ShapeFactory.fromShape(raw) as Solid;
      const oriented = new OrientedFaces(raw);
      try {
        const sweptBy = (edge: TopoDS_Edge): Face => {
          const swept = ShapeOps.shapeListToArray(track(prism.Generated(edge)));
          swept.forEach(track);
          if (swept.length !== 1) {
            throw new Error(`Edge wall: a section edge swept ${swept.length} faces`);
          }
          return oriented.wrapFace(swept[0]);
        };
        return {
          solid,
          runs: stretches.map(({ run, upper, lower }) => ({ run, upper: sweptBy(upper), lower: sweptBy(lower) })),
          nearEnd: sweptBy(nearEnd),
          farEnd: sweptBy(farEnd),
          sides: [oriented.wrapFace(track(prism.FirstShape())), oriented.wrapFace(track(prism.LastShape()))],
        };
      } finally {
        oriented.delete();
      }
    });
  }

  /**
   * `built` with `tools` cut out of it — its corners trimmed, its bend cut
   * back — every named face followed through the cut by the cut's own
   * history. Each run's two faces and the far end must come out as one face
   * each; the face the section started on as one or none. `rim` holds what
   * is left of the sweep's two ends and every face the tools left in their
   * place. `built` is consumed: its solid and faces are freed here, and
   * what comes back is the caller's.
   */
  static trimmed(built: BuiltEdgeWall, tools: Solid[]): TrimmedEdgeWall {
    const named: Face[] = [built.nearEnd, built.farEnd, ...built.sides, ...built.runs.flatMap(run => [run.upper, run.lower])];
    const taken: Face[] = [];
    const cut = BooleanOps.cutWithHistory([built.solid.getShape()], tools.map(tool => tool.getShape()));
    const oriented = new OrientedFaces(cut.result);
    const descended = new (getOC().TopTools_MapOfShape)();
    let result: TopoDS_Shape | null = cut.result;
    try {
      const solids = Explorer.findShapes(cut.result, Explorer.getOcShapeType("solid"));
      const solidCount = solids.length;
      Explorer.deleteAll(solids);
      if (solidCount !== 1) {
        throw new BuildError(
          "The corners of this flange cut its wall in pieces.",
          "Use corner relief closed, or longer edges between the corners.",
        );
      }
      const imagesOf = (face: Face): Face[] => {
        const raw = face.getShape();
        // The list is freed as it is read.
        const images = ShapeOps.shapeListToArray(cut.maker.Modified(raw));
        try {
          if (images.length === 0) {
            if (cut.maker.IsDeleted(raw) || !oriented.has(raw)) {
              return [];
            }
            descended.Add(raw);
            return [oriented.wrapFace(raw)];
          }
          return images.map(image => {
            descended.Add(image);
            return oriented.wrapFace(image);
          });
        } finally {
          Explorer.deleteAll(images);
        }
      };
      const one = (face: Face, what: string): Face => {
        const images = imagesOf(face);
        if (images.length !== 1) {
          images.forEach(image => image.dispose());
          throw new BuildError(
            images.length === 0
              ? `The corners of this flange leave nothing of its ${what}.`
              : `The corners of this flange cut its ${what} in pieces.`,
            "Use corner relief closed, or longer edges between the corners.",
          );
        }
        taken.push(images[0]);
        return images[0];
      };
      const runs = built.runs.map(run => {
        const what = 'bend' in run.run ? 'bend' : 'wall';
        return { run: run.run, upper: one(run.upper, what), lower: one(run.lower, what) };
      });
      const farEnd = one(built.farEnd, 'wall');
      const near = imagesOf(built.nearEnd);
      taken.push(...near);
      const sides = built.sides.flatMap(imagesOf);
      taken.push(...sides);
      const resultFaces = Explorer.findShapes(cut.result, Explorer.getOcShapeType("face"));
      const created = resultFaces.filter(face => !descended.Contains(face)).map(face => oriented.wrapFace(face));
      Explorer.deleteAll(resultFaces);
      taken.push(...created);
      const solid = ShapeFactory.fromShape(cut.result) as Solid;
      result = null;
      return { solid, runs, nearEnd: near, farEnd, rim: [...sides, ...created] };
    } catch (error) {
      taken.forEach(face => face.dispose());
      throw error;
    } finally {
      result?.delete();
      oriented.delete();
      descended.delete();
      cut.dispose();
      built.solid.dispose();
      named.forEach(face => face.dispose());
    }
  }

  /**
   * A cutter through a wall's thickness: the outline `corners` draw on the
   * wall — anticlockwise seen from the frame's `up` — swept from the wall's
   * far face to the one the frame's origin lies on.
   */
  static throughWall(frame: EdgeFrame, thickness: number, corners: WallCorner[]): Solid {
    return OccScope.run(({ oc, track }) => {
      const place = (at: { x: number; y: number }) => EdgeWallOps.pointAt(frame, at.x, at.y, -thickness);
      const wireMaker = new oc.BRepBuilderAPI_MakeWire();
      corners.forEach((corner, at) => {
        const from = place(corners[(at + corners.length - 1) % corners.length]);
        const to = place(corner);
        const curve = track(corner.via ? Geometry.makeArcThreePoints(from, place(corner.via), to) : Geometry.makeSegment(from, to));
        wireMaker.Add(track(Geometry.makeEdgeFromCurveRaw(curve)));
      });
      const [plane, disposePlane] = Convert.toGpPln(Plane.fromPointAndNormal(place({ x: 0, y: 0 }), frame.up));
      const outline = track(FaceOps.makeFaceOnPlane(track(wireMaker.Wire()), plane));
      disposePlane();
      const [sweep, disposeSweep] = Convert.toGpVec(frame.up.multiply(thickness));
      const prism = new oc.BRepPrimAPI_MakePrism(outline, sweep, false, true);
      disposeSweep();
      return ShapeFactory.fromShape(track(prism.Shape())) as Solid;
    });
  }

  /**
   * The cutter that trims a wall back from its edge to where a section set
   * `start` inside it begins, over `range`; null for a section that starts
   * on the edge.
   */
  static trimTool(frame: EdgeFrame, thickness: number, start: number, range: EdgeRange): Solid | null {
    if (start >= -mmTol(1e-7)) {
      return null;
    }
    const end = range.start + range.length;
    return EdgeWallOps.throughWall(frame, thickness, [
      { x: start, y: range.start },
      { x: 0, y: range.start },
      { x: 0, y: end },
      { x: start, y: end },
    ]);
  }
}
