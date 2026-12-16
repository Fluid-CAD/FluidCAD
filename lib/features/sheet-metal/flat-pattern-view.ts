import type { TopAbs_ShapeEnum, TopTools_IndexedMapOfShape } from "ocjs-fluidcad";
import type { Edge } from "../../common/edge.js";
import type { Face } from "../../common/face.js";
import type { SceneObject } from "../../common/scene-object.js";
import type { Solid } from "../../common/solid.js";
import { getOC } from "../../oc/init.js";
import { ShapeProps } from "../../oc/props.js";
import { EdgeToCurve2D } from "../../oc/projection/edge-to-curve2d.js";
import { FlatPatternError } from "../../oc/sheet-metal/flat-pattern.js";
import type { FlatPattern } from "../../oc/sheet-metal/flat-pattern.js";
import { DrawingCleanup } from "../../io/drawing/cleanup.js";
import type { DrawingChain } from "../../io/drawing/cleanup.js";
import { Curves, DRAWING_TOLERANCE_MM } from "../../io/drawing/drawing.js";
import type { Curve2D, Vec2 } from "../../io/drawing/drawing.js";
import { FlatDrawing } from "../../io/flat-drawing.js";
import type { Plane } from "../../math/plane.js";
import { Point } from "../../math/point.js";
import type { LengthUnit } from "../../units/units.js";
import { withUnit } from "../../units/registry.js";
import type { FlatFaceRef, FlatFaceRequest } from "./flat-face-request.js";
import { FlatPatterns, type FlatPatternsOptions, type FlatScene, type PartFlat } from "./flat-pattern-service.js";

/** A point of the flat, in the document's unit: x to the right, y up, the flat's lower-left corner at the origin. */
export type FlatPoint = [number, number];

/** A wall of the flat: where it lies, and the faces of the folded part it is. */
export type FlatWallView = {
  id: number;
  /** The feature that built it, as the timeline names it ("Tab 1"). */
  label: string;
  /** Its outline and holes, even-odd. */
  loops: FlatPoint[][];
  /** Its faces in the folded part, by index among the solid's faces (the viewer's face order). */
  faces: number[];
};

/** A bend of the flat: one row of the bend table, its lines and the faces of the folded part it is. */
export type FlatBendView = {
  id: number;
  /** Its number in the table and on the flat, from 1. */
  number: number;
  /** Degrees. */
  angle: number;
  /** Seen from above the flat, the fixed face on the bench: up when the flange rises toward the viewer. */
  direction: 'up' | 'down';
  /** The inside radius. */
  radius: number;
  kFactor: number;
  /** The developed length of the bend. */
  allowance: number;
  /** Set for a bend rolled on a cone: the angle is its turn about the cone's axis, the radius and the allowance are where the cone is widest. */
  conical?: true;
  /** The length of the bend along its axis. */
  length: number;
  /** The bend lines: one, or several where holes and reliefs cut it. */
  lines: FlatPoint[][];
  /** The tangent lines where the strip starts and ends. */
  extents: FlatPoint[][];
  /** Its strip, even-odd. */
  loops: FlatPoint[][];
  faces: number[];
};

/** An instance of a part in an assembly, as a flat pattern lists it. */
export type FlatInstanceView = { id: string; name: string };

/**
 * One sheet metal part's flat pattern, as the flat pane draws it and
 * `get_flat_pattern` reports it. On an assembly, one part template's — a
 * part as one `insert()` built it — in the part's own frame, with how many
 * of it the assembly holds.
 */
export type FlatPatternView = {
  /** The folded solid's id in the scene: the shape the model's faces are indexed in. */
  shapeId: string;
  partName: string | null;
  /**
   * What the pane and the table call the part: its part's name, else the
   * feature holding it ("Tab 1"). On an assembly, the part's name with the
   * configuration it was inserted with (`tray (Long)`), and a number where
   * two templates would share one (`tray 2`): no two parts share a label.
   */
  label: string;
  /** On an assembly: how many of the part it holds — its instances, those in nested assemblies and the replicas counted. Absent on a part. */
  quantity?: number;
  /** On an assembly: the configuration the part was inserted with; absent for the literals, and on a part. */
  configuration?: string;
  /** On an assembly: the part's instances, in insert order. Absent on a part. */
  instances?: FlatInstanceView[];
  /**
   * Set for a plain slab — a flat plate no sheet metal tool built, which
   * the request asked for with `slabs` — and for a body asked for as one
   * that is not (`error.reason` is then `not-a-slab`). Absent on a sheet
   * metal part.
   */
  slab?: true;
  unit: LengthUnit;
  /** The sheet's thickness: the rules', or for a plain slab the distance found between its two sides. 0 for a body that is no slab. */
  thickness: number;
  fixed: {
    /** The wall that stays fixed; null for a sheet with no wall. */
    wall: number | null;
    /** The feature that built it ("Tab 1"); for a sheet with no wall, the one that built the bend it unrolls from. */
    label: string | null;
    /** Whether the request chose it; false for the default. */
    explicit: boolean;
    /**
     * The face on the bench as a request names it again after a rebuild
     * (`fixed` of the next request): the statement that built the wall,
     * which of its walls, and the side. Null for the default.
     */
    face: FlatFaceRef | null;
  };
  /** Why the part has no flat pattern, with the faces of the folded part to show; null when it has one. */
  error: { reason: string; message: string; hint: string | null; faces: number[] } | null;
  size: { width: number; height: number } | null;
  /** The flat's area, in the document's unit squared. */
  area: number | null;
  /** The outline and every hole of the flat, even-odd. */
  loops: FlatPoint[][];
  /** Cuts of no width (walls that touch with no bend). */
  cuts: FlatPoint[][];
  walls: FlatWallView[];
  bends: FlatBendView[];
};

/** Points a quarter turn of an arc is drawn with. */
const ARC_STEPS_PER_QUARTER = 8;

/** Points a free-form curve is drawn with. */
const CURVE_STEPS = 32;

/** Decimals a coordinate is sent with. */
const DECIMALS = 4;

/**
 * The flat patterns of a scene as plain data: the flat pane's drawing (in
 * the view's frame — seen from above, the fixed face on the bench), the bend
 * table's rows, and for every wall and bend the faces of the folded part it
 * came from, which is what lets either pane light up the other.
 */
export class FlatPatternViews {
  /** `fixed`: the faces a request puts on the bench, and `options`: whether it asks for the plain slabs too, as {@link FlatPatterns.of} takes them. */
  static of(scene: FlatScene, unit: LengthUnit, fixed: readonly FlatFaceRequest[] = [], options: FlatPatternsOptions = {}): FlatPatternView[] {
    const labelOf = FlatPatterns.labelsOf(scene);
    return withUnit(unit, () => FlatPatterns.of(scene, fixed, options).map(part => FlatPatternViews.ofPart(part, unit, labelOf)));
  }

  /**
   * Whether a view is of a body asked for as a plain slab that is not one.
   * It has no flat pattern to write and is no part to cut: a run that
   * writes every part leaves it out, and says so.
   */
  static isNoSlab(view: FlatPatternView): boolean {
    return view.error?.reason === 'not-a-slab';
  }

  /**
   * The wall that stays fixed for a part that could not be unfolded, as the
   * engine chooses it — the wall the request chose, else the first wall;
   * null when the face asked for is itself the trouble or the part has no
   * wall.
   */
  private static fixedWallOf(part: PartFlat): number | null {
    if (part.fixed) {
      return part.fixed.wall;
    }
    return part.explicit || !part.model || part.model.walls.length === 0 ? null : 0;
  }

  static ofPart(part: PartFlat, unit: LengthUnit, labelOf: (obj: SceneObject) => string): FlatPatternView {
    const { model, pattern } = part;
    const faceIndex = FaceIndices.of(part.solid);
    try {
      const fixedWall = pattern ? pattern.fixedWall : FlatPatternViews.fixedWallOf(part);
      const view: FlatPatternView = {
        shapeId: part.solid.id,
        partName: part.partName,
        label: part.label,
        ...FlatPatternViews.insertedOf(part),
        ...(part.slab ? { slab: true as const } : {}),
        unit,
        thickness: model ? model.thickness : 0,
        fixed: {
          wall: fixedWall,
          label: !model
            ? null
            : fixedWall !== null
              ? labelOf(model.walls[fixedWall].feature)
              : model.walls.length === 0 && model.bends.length > 0 ? labelOf(model.bends[0].feature) : null,
          explicit: part.explicit,
          face: part.fixedRef,
        },
        error: null,
        size: null,
        area: null,
        loops: [],
        cuts: [],
        walls: [],
        bends: [],
      };
      if (!pattern || !model) {
        const error = part.error!;
        view.error = {
          reason: error instanceof FlatPatternError ? error.reason : 'refused',
          message: error.message,
          hint: error.hint ?? null,
          faces: error instanceof FlatPatternError ? faceIndex.indicesOf(error.faces) : [],
        };
        return view;
      }
      const drawer = new FlatDrawer(pattern, unit);
      view.size = { width: FlatDrawer.round(pattern.size.width), height: FlatDrawer.round(pattern.size.height) };
      view.area = FlatDrawer.round(pattern.faces.reduce((sum, face) => sum + ShapeProps.surfaceArea(face.getShape()), 0));
      view.loops = pattern.faces.flatMap(face => drawer.loops(face));
      view.cuts = drawer.lines(pattern.cuts);
      view.walls = pattern.regions.filter(region => region.kind === 'wall').map(region => {
        const wall = model.walls[region.id];
        return {
          id: region.id,
          label: labelOf(wall.feature),
          loops: drawer.loops(region.face),
          faces: faceIndex.indicesOf([...wall.facesA, ...wall.facesB]),
        };
      });
      const bendIds = [...new Set(pattern.bendLines.map(line => line.bendId))].sort((a, b) => a - b);
      view.bends = bendIds.map((id, at) => {
        const bend = model.bends[id];
        const lines = pattern.bendLines.filter(line => line.bendId === id);
        const extents = FlatPatternViews.extentsOf(pattern, id, bendIds);
        return {
          id,
          number: at + 1,
          angle: FlatDrawer.round(lines[0].angle),
          direction: FlatDrawing.isUp(lines[0]) ? 'up' : 'down',
          radius: FlatDrawer.round(lines[0].radius),
          kFactor: lines[0].kFactor,
          allowance: FlatDrawer.round(lines[0].allowance),
          ...(lines[0].conical ? { conical: true as const } : {}),
          length: FlatDrawer.round(bend.length),
          lines: drawer.lines(lines.map(line => line.edge)),
          extents: drawer.lines(extents),
          loops: pattern.regions.filter(region => region.kind === 'bend' && region.id === id).flatMap(region => drawer.loops(region.face)),
          faces: faceIndex.indicesOf([...bend.facesA, ...bend.facesB]),
        };
      });
      return view;
    } finally {
      faceIndex.delete();
    }
  }

  /**
   * Where the flat lies from its part's own origin: the flat's lower-left
   * corner — the origin of its drawing and of its DXF — measured from the
   * part's origin (0, 0, 0) along the flat's x and y, the origin seen on
   * the bench plane. Add it to a point of the drawing to measure that point
   * from the part's origin instead. In `unit`, rounded as the views are.
   */
  static cornerFromOrigin(pattern: FlatPattern, unit: LengthUnit): FlatPoint {
    return withUnit(unit, () => new FlatDrawer(pattern, unit).cornerFromOrigin());
  }

  /** What a view adds on an assembly: the quantity, the configuration and the instances; nothing on a part. */
  private static insertedOf(part: PartFlat): Pick<FlatPatternView, 'quantity' | 'configuration' | 'instances'> {
    const inserted = part.inserted;
    if (!inserted) {
      return {};
    }
    return {
      quantity: inserted.instances.length,
      ...(inserted.configuration !== null ? { configuration: inserted.configuration } : {}),
      instances: inserted.instances.map(instance => ({ id: instance.instanceId, name: instance.name })),
    };
  }

  /**
   * The tangent lines of one bend. The pattern lists them bend by bend in
   * the order of the bend ids, two per bend, or more where a hole cuts one:
   * each is given to the bend whose strip it bounds.
   */
  private static extentsOf(pattern: FlatPattern, id: number, bendIds: number[]): Edge[] {
    if (pattern.bendExtents.length === bendIds.length * 2) {
      const at = bendIds.indexOf(id);
      return pattern.bendExtents.slice(at * 2, at * 2 + 2);
    }
    const strips = pattern.regions.filter(region => region.kind === 'bend' && region.id === id);
    return pattern.bendExtents.filter(edge => strips.some(region => FlatDrawer.touches(edge, region.face)));
  }
}

/** A solid's faces by their index in the viewer's order (the explorer's first-seen order). */
class FaceIndices {
  private constructor(private readonly map: TopTools_IndexedMapOfShape) {}

  static of(solid: Solid): FaceIndices {
    const oc = getOC();
    const map = new oc.TopTools_IndexedMapOfShape();
    oc.TopExp.MapShapes(solid.getShape(), oc.TopAbs_ShapeEnum.TopAbs_FACE as TopAbs_ShapeEnum, map);
    return new FaceIndices(map);
  }

  indicesOf(faces: readonly Face[]): number[] {
    const out = new Set<number>();
    for (const face of faces) {
      const index = this.map.FindIndex(face.getShape()) - 1;
      if (index >= 0) {
        out.add(index);
      }
    }
    return [...out].sort((a, b) => a - b);
  }

  delete(): void {
    this.map.delete();
  }
}

/** Faces and edges of a flat pattern as polylines in the view's frame. */
class FlatDrawer {
  private readonly plane: Plane;
  private readonly offset: Vec2;
  private readonly tolerance: number;

  constructor(pattern: FlatPattern, unit: LengthUnit) {
    this.tolerance = Curves.tolerance(unit, DRAWING_TOLERANCE_MM);
    this.plane = FlatDrawing.viewPlane(pattern);
    this.offset = FlatDrawing.origin(pattern, this.plane, this.tolerance);
  }

  static round(value: number): number {
    const factor = 10 ** DECIMALS;
    return Math.round(value * factor) / factor + 0;
  }

  /** Whether an edge lies on a face's boundary or across it: the two share a point. */
  static touches(edge: Edge, face: Face): boolean {
    const oc = getOC();
    const progress = new oc.Message_ProgressRange();
    const extrema = new oc.BRepExtrema_DistShapeShape(
      edge.getShape(), face.getShape(), oc.Extrema_ExtFlag.Extrema_ExtFlag_MIN, oc.Extrema_ExtAlgo.Extrema_ExtAlgo_Grad, progress,
    );
    try {
      return extrema.IsDone() && extrema.Value() < 1e-6;
    } finally {
      extrema.delete();
      progress.delete();
    }
  }

  /** Every wire of the face as a closed polygon. */
  loops(face: Face): FlatPoint[][] {
    return face.getWires().flatMap(wire => {
      const chains = DrawingCleanup.chain(this.curves(wire.getEdges()).map(curve => ({ layer: 'outer' as const, curve })), this.tolerance);
      return chains.map(chain => this.polyline(chain, true));
    });
  }

  /** The drawing's origin (the flat's lower-left corner) measured from the world's, along the view's axes. */
  cornerFromOrigin(): FlatPoint {
    const origin = this.plane.worldToLocal(new Point(0, 0, 0));
    return [FlatDrawer.round(this.offset.x - origin.x), FlatDrawer.round(this.offset.y - origin.y)];
  }

  /** Each edge as an open polyline. */
  lines(edges: readonly Edge[]): FlatPoint[][] {
    return this.curves(edges).map(curve => FlatDrawer.points(curve, false).map(p => this.point(p)));
  }

  private curves(edges: readonly Edge[]): Curve2D[] {
    const out: Curve2D[] = [];
    for (const edge of edges) {
      const projected = EdgeToCurve2D.convert(edge.getShape(), this.plane, this.tolerance);
      if (projected.curve) {
        out.push(projected.curve);
      }
    }
    return out;
  }

  private polyline(chain: DrawingChain, closed: boolean): FlatPoint[] {
    const points: FlatPoint[] = [];
    for (const item of chain.items) {
      let sampled = FlatDrawer.points(item.curve, closed);
      if (item.reversed) {
        sampled = [...sampled].reverse();
      }
      const from = points.length === 0 ? 0 : 1;
      points.push(...sampled.slice(from).map(p => this.point(p)));
    }
    if (points.length > 1) {
      const [first, last] = [points[0], points[points.length - 1]];
      if (Math.abs(first[0] - last[0]) < 1e-9 && Math.abs(first[1] - last[1]) < 1e-9) {
        points.pop();
      }
    }
    return points;
  }

  private point(p: Vec2): FlatPoint {
    return [FlatDrawer.round(p.x - this.offset.x), FlatDrawer.round(p.y - this.offset.y)];
  }

  private static points(curve: Curve2D, _closed: boolean): Vec2[] {
    switch (curve.kind) {
      case 'line':
        return [curve.a, curve.b];
      case 'circle':
        return Curves.sample(curve, ARC_STEPS_PER_QUARTER * 4);
      case 'arc':
        return Curves.sample(curve, Math.max(2, Math.ceil((curve.end - curve.start) / (Math.PI / 2) * ARC_STEPS_PER_QUARTER)));
      case 'polyline':
        return curve.closed ? [...curve.points, curve.points[0]] : curve.points;
      default:
        return Curves.sample(curve, CURVE_STEPS);
    }
  }
}
