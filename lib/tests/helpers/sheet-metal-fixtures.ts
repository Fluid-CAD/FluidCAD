import type { TopAbs_ShapeEnum, TopoDS_Edge, TopoDS_Vertex } from "ocjs-fluidcad";
import { registerBuilder, SceneParserContext } from "../../index.js";
import { BuildSceneObjectContext, SceneObject } from "../../common/scene-object.js";
import type { Face } from "../../common/face.js";
import type { Shape } from "../../common/shape.js";
import type { Solid } from "../../common/solid.js";
import { ShapeFactory } from "../../common/shape-factory.js";
import type { ShapeHistory } from "../../common/shape-history-tracker.js";
import { Plane } from "../../math/plane.js";
import { Point } from "../../math/point.js";
import { ClassifiedBucketRemapper } from "../../features/classified-buckets.js";
import { disposeBuildTemporaries } from "../../features/build-temporaries.js";
import { ExtrudeBase } from "../../features/extrude-base.js";
import { RulesLookup } from "../../features/sheet-metal/rules-lookup.js";
import type { ResolvedRules, SheetMetalRules } from "../../features/sheet-metal/rules.js";
import { SheetRecords, type SheetRecord, type SheetSide } from "../../features/sheet-metal/sheet-record.js";
import { liveSolidsOf } from "../../helpers/live-solids.js";
import { SubShapeLineage } from "../../helpers/sub-shape-lineage.js";
import { Convert } from "../../oc/convert.js";
import { getOC } from "../../oc/init.js";
import { EdgeOps } from "../../oc/edge-ops.js";
import { FaceOps } from "../../oc/face-ops.js";
import { Geometry } from "../../oc/geometry.js";
import { OccScope } from "../../oc/occ-scope.js";
import { OrientedFaces } from "../../oc/oriented-faces.js";
import { ShapeOps } from "../../oc/shape-ops.js";
import { Vector3d } from "../../math/vector3d.js";

/**
 * One stretch of a sheet's cross-section: a flat run of a length, or a bend
 * of an angle in degrees. A positive angle folds towards side A (up, for a
 * sheet lying on the XY plane); a negative one towards side B.
 */
export type SheetRun = { wall: number } | { bend: number };

export type SheetFixtureOptions = {
  /** Where the cross-section starts: the corner of side B at the sheet's near end. */
  at?: [number, number, number];
  /** The thickness of a fixture in a part that states no rules. */
  thickness?: number;
};

/** A solid a fixture built with the record of what each of its faces is. */
type BuiltSheet = { solid: Solid; record: SheetRecord };

/** Thickness, radius and K-factor of a fixture that follows no rules: a part without a `sheetMetal()`. */
const NO_RULES: ResolvedRules = Object.freeze({
  thickness: 2, radius: 2, kFactor: 0.45, relief: 'rectangle', reliefDepth: 1, reliefWidth: 2, cornerRelief: 'square', gap: 0.1,
});

/**
 * Sheet metal solids built straight from a cross-section, each face named
 * by the edge of the section that swept it — the way a real tool names
 * what it builds, with no look at the result.
 *
 * The section lies in the XZ plane and is swept along +Y. It starts heading
 * +X with side A up (+Z), side B on the plane through the start point.
 */
class SheetFixtureOps {
  static build(runs: SheetRun[], width: number, thickness: number, radius: number, kFactor: number, at: [number, number, number]): BuiltSheet {
    return OccScope.run(({ oc, track }) => {
      // The centre line's pen: where it is, and the way it heads, in the section's (x, z).
      let x = 0;
      let z = thickness / 2;
      let heading = 0;
      const point = (px: number, pz: number) => new Point(at[0] + px, at[1], at[2] + pz);
      const beside = (side: SheetSide, offset = thickness / 2) => {
        const sign = side === 'a' ? 1 : -1;
        return point(x - sign * offset * Math.sin(heading), z + sign * offset * Math.cos(heading));
      };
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

      type Stretch = { run: SheetRun; a: TopoDS_Edge; b: TopoDS_Edge };
      const stretches: Stretch[] = [];
      let lastA = vertexAt(beside('a'));
      let lastB = vertexAt(beside('b'));
      const startA = lastA;
      const startB = lastB;
      for (const run of runs) {
        const fromA = beside('a');
        const fromB = beside('b');
        let midA: Point | null = null;
        let midB: Point | null = null;
        if ('wall' in run) {
          x += run.wall * Math.cos(heading);
          z += run.wall * Math.sin(heading);
        } else {
          // The centre line turns about a point on the side it folds towards.
          const turn = run.bend * Math.PI / 180;
          const side = Math.sign(turn);
          const reach = radius + thickness / 2;
          const cx = x - side * reach * Math.sin(heading);
          const cz = z + side * reach * Math.cos(heading);
          const swing = (angle: number) => {
            x = cx + side * reach * Math.sin(angle);
            z = cz - side * reach * Math.cos(angle);
            heading = angle;
          };
          const from = heading;
          swing(from + turn / 2);
          midA = beside('a');
          midB = beside('b');
          swing(from + turn);
        }
        const nextA = vertexAt(beside('a'));
        const nextB = vertexAt(beside('b'));
        stretches.push({
          run,
          a: edgeOn(midA ? Geometry.makeArcThreePoints(fromA, midA, beside('a')) : Geometry.makeSegment(fromA, beside('a')), lastA, nextA),
          b: edgeOn(midB ? Geometry.makeArcThreePoints(fromB, midB, beside('b')) : Geometry.makeSegment(fromB, beside('b')), lastB, nextB),
        });
        lastA = nextA;
        lastB = nextB;
      }
      const nearEnd = edgeOn(Geometry.makeSegment(point(0, 0), point(0, thickness)), startB, startA);
      const farEnd = edgeOn(Geometry.makeSegment(beside('b'), beside('a')), lastB, lastA);

      const wireMaker = new oc.BRepBuilderAPI_MakeWire();
      wireMaker.Add(nearEnd);
      stretches.forEach(stretch => wireMaker.Add(stretch.a));
      wireMaker.Add(farEnd);
      [...stretches].reverse().forEach(stretch => wireMaker.Add(stretch.b));
      // The outline runs anticlockwise about +Y: on a plane facing that way it bounds the section, not its complement.
      const [sectionPlane, disposePlane] = Convert.toGpPln(Plane.fromPointAndNormal(point(0, 0), new Vector3d(0, 1, 0)));
      const section = track(FaceOps.makeFaceOnPlane(track(wireMaker.Wire()), sectionPlane));
      disposePlane();
      const [sweep, disposeSweep] = Convert.toGpVec(new Vector3d(0, width, 0));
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
            throw new Error(`Sheet fixture: a section edge swept ${swept.length} faces`);
          }
          return oriented.wrapFace(swept[0]);
        };
        const record: SheetRecord = { walls: [], bends: [], rim: [] };
        for (const { run, a, b } of stretches) {
          if ('wall' in run) {
            record.walls.push({ a: sweptBy(a), b: sweptBy(b) });
          } else {
            record.bends.push({
              a: sweptBy(a),
              b: sweptBy(b),
              radius,
              angle: Math.abs(run.bend),
              kFactor,
              insideOn: run.bend > 0 ? 'a' : 'b',
            });
          }
        }
        record.rim.push(
          sweptBy(nearEnd), sweptBy(farEnd),
          oriented.wrapFace(track(prism.FirstShape())), oriented.wrapFace(track(prism.LastShape())),
        );
        return { solid, record };
      } finally {
        oriented.delete();
      }
    });
  }

  /** `built` moved by `matrix`, its record naming the moved faces. */
  static moved(built: BuiltSheet, matrix: Parameters<typeof ShapeOps.transformTracking>[1]): BuiltSheet {
    const faces = SheetFixtureOps.facesOf(built.record);
    const tracked = ShapeOps.transformTracking(built.solid, matrix, faces);
    const image = (face: Face) => tracked.images[faces.indexOf(face)]!;
    const record: SheetRecord = {
      walls: built.record.walls.map(wall => ({ a: image(wall.a), b: image(wall.b) })),
      bends: built.record.bends.map(bend => ({ ...bend, a: image(bend.a), b: image(bend.b) })),
      rim: built.record.rim.map(image),
    };
    built.solid.dispose();
    faces.forEach(face => face.dispose());
    return { solid: tracked.shape as Solid, record };
  }

  static facesOf(record: SheetRecord): Face[] {
    return [
      ...record.walls.flatMap(wall => [wall.a, wall.b]),
      ...record.bends.flatMap(bend => [bend.a, bend.b]),
      ...record.rim,
    ];
  }
}

/**
 * A stand-in for a sheet metal tool that adds material: it builds a sheet
 * from a cross-section, writes its record from that construction and fuses
 * the solid into the scene as a real tool will.
 */
export class SheetFixture extends ExtrudeBase {
  private _kFactor?: number;
  private _radius?: number;

  constructor(
    readonly runs: SheetRun[],
    readonly width: number,
    readonly options: SheetFixtureOptions,
    readonly lookup: RulesLookup,
  ) {
    super();
  }

  rules(rules: unknown): this {
    this.lookup.use(rules as SheetMetalRules);
    return this;
  }

  kFactor(kFactor: number): this {
    this._kFactor = kFactor;
    return this;
  }

  radius(radius: number): this {
    this._radius = radius;
    return this;
  }

  /** The rules the fixture builds by: the part's, or stand-in ones in a part that states none. */
  private builtRules(): ResolvedRules {
    const rules = this.lookup.rules?.getResolved();
    return rules ?? { ...NO_RULES, thickness: this.options.thickness ?? NO_RULES.thickness };
  }

  build(context: BuildSceneObjectContext): void {
    const rules = this.builtRules();
    let built = SheetFixtureOps.build(
      this.runs, this.width, rules.thickness, this._radius ?? rules.radius, this._kFactor ?? rules.kFactor,
      this.options.at ?? [0, 0, 0],
    );
    const transform = context.getTransform();
    if (transform) {
      built = SheetFixtureOps.moved(built, transform);
    }
    SheetRecords.write(this, built.record, rules);
    this.finalizeAndFuse([built.solid], {
      startFaces: built.record.walls.map(wall => wall.a),
      endFaces: built.record.walls.map(wall => wall.b),
      sideFaces: [...built.record.rim],
      internalFaces: [],
      capFaces: [],
    }, context);
    this.setFinalShapes(this.getShapes());
    disposeBuildTemporaries(this, SheetFixtureOps.facesOf(built.record));
  }

  /** The record follows the fuse with the standard buckets, read through the same history. */
  protected override remapClassifiedBuckets(history: ShapeHistory, finalShapes: Shape[]): void {
    const remapper = new ClassifiedBucketRemapper(history, finalShapes);
    let replaced: Shape[];
    try {
      replaced = SheetRecords.carry(this, remapper);
    } finally {
      remapper.dispose();
    }
    super.remapClassifiedBuckets(history, finalShapes);
    disposeBuildTemporaries(this, replaced);
  }

  override getDependencies(): SceneObject[] {
    return this.lookup.dependencies();
  }

  override createCopy(remap: Map<SceneObject, SceneObject>): SceneObject {
    const copy = new SheetFixture(this.runs, this.width, this.options, this.lookup.remapped(remap)).syncWith(this);
    copy._kFactor = this._kFactor;
    copy._radius = this._radius;
    return copy;
  }

  override compareTo(other: SceneObject): boolean {
    return other instanceof SheetFixture && super.compareTo(other)
      && JSON.stringify([this.runs, this.width, this.options]) === JSON.stringify([other.runs, other.width, other.options])
      && this._kFactor === other._kFactor && this._radius === other._radius
      && this.lookup.matches(other.lookup);
  }

  getType(): string {
    return 'extrude';
  }

  serialize() {
    return { runs: this.runs, width: this.width };
  }
}

/**
 * A stand-in for a tool that reshapes a wall another tool recorded, as a
 * bend on a sketch line will: it takes a plate fixture's solid, puts a
 * folded one in its place, says in the lineage that the plate's two faces
 * became the new walls and bends, and records those as its own.
 */
export class SheetRefold extends SceneObject {
  constructor(readonly target: SheetFixture, readonly runs: SheetRun[]) {
    super();
  }

  build(): void {
    const [{ holder, solid }] = liveSolidsOf(this.target);
    const before = SheetRecords.read(this.target)!;
    const standing = (faces: Face[]) => SubShapeLineage.asTheyStand(faces, this.target) as Face[];
    const built = SheetFixtureOps.build(
      this.runs, this.target.width, before.rules.thickness, before.rules.radius, before.rules.kFactor,
      this.target.options.at ?? [0, 0, 0],
    );
    const side = (which: SheetSide) =>
      [...built.record.walls.map(wall => wall[which]), ...built.record.bends.map(bend => bend[which])];
    holder.recordModifiedFaces(standing(before.walls[0].a), side('a'), this);
    holder.recordModifiedFaces(standing(before.walls[0].b), side('b'), this);
    holder.removeShape(solid, this, [built.solid]);
    this.addShape(built.solid);
    SheetRecords.write(this, built.record, before.rules);
  }

  override getDependencies(): SceneObject[] {
    return [this.target];
  }

  override compareTo(other: SceneObject): boolean {
    return other instanceof SheetRefold && super.compareTo(other)
      && this.target.compareTo(other.target) && JSON.stringify(this.runs) === JSON.stringify(other.runs);
  }

  getType(): string {
    return 'extrude';
  }

  serialize() {
    return { runs: this.runs };
  }
}

/** `sheetFixture(runs, width, options?)`: a sheet built from a cross-section, following the part's rules. */
export const sheetFixture = registerBuilder((context: SceneParserContext) =>
  (runs: SheetRun[], width: number, options: SheetFixtureOptions = {}) => {
    const fixture = new SheetFixture(runs, width, options, RulesLookup.capture(context));
    context.addSceneObject(fixture);
    return fixture;
  });

/** `sheetRefold(target, runs)`: the plate `target` reshaped into `runs`, recorded again. */
export const sheetRefold = registerBuilder((context: SceneParserContext) =>
  (target: SheetFixture, runs: SheetRun[]) => {
    const refold = new SheetRefold(target, runs);
    context.addSceneObject(refold);
    return refold;
  });

/** The fixture shapes the sheet metal tests share. Lengths are of the flat runs; bends use the rules' radius. */
export const SheetFixtures = {
  /** One wall, `length` × `width`, lying on the XY plane. */
  plate: (length: number, width: number, options?: SheetFixtureOptions) =>
    sheetFixture([{ wall: length }], width, options),

  /** A base and one wall bent up 90°. */
  L: (base: number, leg: number, width: number, options?: SheetFixtureOptions) =>
    sheetFixture([{ wall: base }, { bend: 90 }, { wall: leg }], width, options),

  /** A base between two walls bent up 90°; the section starts at the top of the first. */
  U: (leg: number, base: number, width: number, options?: SheetFixtureOptions) =>
    sheetFixture([{ wall: leg }, { bend: 90 }, { wall: base }, { bend: 90 }, { wall: leg }], width, options),

  /** A base, a wall bent up 90° and a wall bent back down 90°: one bend folds towards each side. */
  Z: (base: number, step: number, top: number, width: number, options?: SheetFixtureOptions) =>
    sheetFixture([{ wall: base }, { bend: 90 }, { wall: step }, { bend: -90 }, { wall: top }], width, options),

  /** A wall ending in a bend with no wall after it. */
  rolled: (length: number, angle: number, width: number, options?: SheetFixtureOptions) =>
    sheetFixture([{ wall: length }, { bend: angle }], width, options),
};

/** The radius of a cylindrical face: how far a corner of it lies from the cylinder's axis. */
export function radiusOf(face: Face): number {
  const axis = FaceOps.axialSurfaceAxis(face);
  if (!axis) {
    throw new Error("radiusOf: the face is no cylinder");
  }
  return axis.distanceToPoint(face.getEdges()[0].getFirstPoint());
}

/**
 * A face's index among its solid's faces in the viewer's order (the
 * explorer's first-seen order): what a click on the model sends, and what a
 * flat pattern request names a picked face by.
 */
export function viewerFaceIndex(solid: Solid, face: Face): number {
  const oc = getOC();
  const map = new oc.TopTools_IndexedMapOfShape();
  try {
    oc.TopExp.MapShapes(solid.getShape(), oc.TopAbs_ShapeEnum.TopAbs_FACE as TopAbs_ShapeEnum, map);
    return map.FindIndex(face.getShape()) - 1;
  } finally {
    map.delete();
  }
}
