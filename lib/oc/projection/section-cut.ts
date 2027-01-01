import type { TopAbs_ShapeEnum, TopoDS_Shape } from "ocjs-fluidcad";
import { getOC } from "../init.js";
import { Explorer } from "../explorer.js";
import { BooleanOps } from "../boolean-ops.js";
import { RenderSeams } from "../render-seams.js";
import { ShapeHasher } from "../shape-hash.js";
import { ShapeOps } from "../shape-ops.js";
import { Solid } from "../../common/solid.js";
import type { Face } from "../../common/face.js";
import type { DrawingSource } from "../../io/drawing/drawing.js";

/** A point or a direction in space, as plain numbers. */
type Triple = readonly [number, number, number];

/**
 * Where a section cuts, in space: the cutting line's points in turn, lying
 * in the plane of the view the line is drawn on; `depth`, the unit
 * direction that view is seen along (either way — the cut runs through the
 * whole model along it); and `sight`, the unit direction the section is
 * seen in, square to `depth`: what lies behind the line, looking that way,
 * is kept, and what lies before it is cut away.
 */
export type SectionCutLine = {
  points: readonly Triple[];
  depth: Triple;
  sight: Triple;
  /**
   * A half section: only what lies before the line **and** beyond its
   * first point, towards its second, is cut away — a quarter of the model.
   */
  half?: boolean;
  /**
   * One stretch of an unfolded section, a line of two points: beside what
   * lies before the line, everything beyond its first point (`from`) or
   * beyond its second (`to`) is taken away too, so that only what is behind
   * this stretch of the line remains.
   */
  keep?: { from: boolean; to: boolean };
};

/**
 * What a cut left of one view's bodies.
 *
 * `solids` are the pieces that remain, new shapes the caller owns through
 * {@link dispose}. `faces` and `edges` say, for each of them and each place
 * in its indexed lists (`Shape.getIndexedShapes`), what of the bodies handed
 * in it is: a face is the face it was cut from; an edge is the edge it is a
 * stretch of, or — an edge the cut made — the faces the cut went through
 * there. A face the cut made has no source (`null`): those are `cutFaces`,
 * each with the place of the body it closes.
 */
export type SectionCutResult = {
  solids: Solid[];
  faces: (DrawingSource | null)[][];
  edges: DrawingSource[][][];
  cutFaces: { face: Face; body: number; solid: number; edges: number[] }[];
  dispose(): void;
};

/**
 * The cut of a section view: a view's solids less everything on the
 * viewer's side of the cutting line, with the history that says which face
 * and edge of the model each face and edge of the remainder is.
 *
 * The tool is a prism: the area on the viewer's side of the line, closed
 * far outside the model, swept through the model along the parent view's
 * line of sight. For a straight line that is a box with one face on the
 * cutting plane; a line with more points gives a stepped tool the same
 * way. Each solid is cut on its own (`BooleanOps.cutWithHistory`: solids
 * handed to one boolean together are first cut by each other).
 */
export class SectionCut {
  static cut(stocks: readonly Solid[], line: SectionCutLine): SectionCutResult {
    const result: SectionCutResult = {
      solids: [],
      faces: [],
      edges: [],
      cutFaces: [],
      dispose: () => result.solids.forEach((solid) => solid.dispose()),
    };
    if (stocks.length === 0) {
      return result;
    }
    const tool = SectionCut.tool(stocks, line);
    try {
      stocks.forEach((stock, body) => {
        const cut = BooleanOps.cutWithHistory([stock.getShape()], [tool], { stage: 'Section cut' });
        const hasher = new ShapeHasher();
        try {
          if (cut.empty) {
            return;
          }
          // What each face and edge of the body became, by the boolean's history: its images, or itself when the cut left it alone.
          const known = { face: new Map<number, number>(), edge: new Map<number, number>() };
          for (const type of ['face', 'edge'] as const) {
            const kind = Explorer.getOcShapeType(type) as TopAbs_ShapeEnum;
            stock.getIndexedShapes(type).forEach((shape, index) => {
              const raw = shape.getShape();
              const images = ShapeOps.shapeListToArray(cut.maker.Modified(raw));
              try {
                const same = images.filter((image) => image.ShapeType() === kind);
                if (same.length === 0 && !cut.maker.IsDeleted(raw)) {
                  same.push(raw);
                }
                for (const image of same) {
                  const key = hasher.key(image);
                  if (!known[type].has(key)) {
                    known[type].set(key, index);
                  }
                }
              } finally {
                Explorer.deleteAll(images);
              }
            });
          }

          const raws = Explorer.findShapes(cut.result, Explorer.getOcShapeType('solid') as TopAbs_ShapeEnum);
          try {
            for (const raw of raws) {
              const solid = Solid.fromTopoDSSolid(Explorer.toSolid(raw));
              // The joins inside one swept wall stay out of the section as they stay out of every other view.
              RenderSeams.throughHistory(solid, [stock], cut.maker);
              if (stock.getRenderSeams().length === 0) {
                // A body with no such join of its own still gets them from the cut: a round wall cut open is several
                // faces joined along its old meridian, which no view of the whole body draws.
                SectionCut.meridians(solid, stock, cut.maker);
              }
              const faces = solid.getIndexedShapes('face') as Face[];
              const faceSources = faces.map((face): DrawingSource | null => {
                const index = known.face.get(hasher.key(face.getShape()));
                return index === undefined ? null : { body, sub: { type: 'face', index } };
              });
              // The faces each edge of the remainder borders, by the edge's key.
              const bordered = new Map<number, number[]>();
              faces.forEach((face, place) => {
                for (const edge of face.getEdges()) {
                  const key = hasher.key(edge.getShape());
                  bordered.set(key, [...(bordered.get(key) ?? []), place]);
                }
              });
              const edgeSources = solid.getIndexedShapes('edge').map((edge): DrawingSource[] => {
                const key = hasher.key(edge.getShape());
                const index = known.edge.get(key);
                if (index !== undefined) {
                  return [{ body, sub: { type: 'edge', index } }];
                }
                // An edge the cut made lies in the faces it went through there.
                const through = (bordered.get(key) ?? []).map((place) => faceSources[place]).filter((source): source is DrawingSource => source !== null);
                return through.filter((source, place) => through.findIndex((other) => other.sub.index === source.sub.index) === place);
              });
              result.solids.push(solid);
              result.faces.push(faceSources);
              result.edges.push(edgeSources);
              const places = new Map<number, number>();
              solid.getIndexedShapes('edge').forEach((edge, place) => places.set(hasher.key(edge.getShape()), place));
              faces.forEach((face, place) => {
                if (faceSources[place] === null) {
                  const edges = face.getEdges().map((edge) => places.get(hasher.key(edge.getShape()))).filter((index): index is number => index !== undefined);
                  result.cutFaces.push({ face, body, solid: result.solids.length - 1, edges });
                }
              });
            }
          } finally {
            Explorer.deleteAll(raws);
          }
        } finally {
          hasher.delete();
          cut.result.delete();
          cut.dispose();
        }
      });
      return result;
    } catch (error) {
      result.dispose();
      throw error;
    } finally {
      tool.delete();
    }
  }

  /** Marks the joins between the pieces the cut left of one face of `stock` as seams of `solid`: lines no view draws. */
  private static meridians(solid: Solid, stock: Solid, maker: { Modified(shape: TopoDS_Shape): Parameters<typeof ShapeOps.shapeListToArray>[0] }): void {
    const groups: TopoDS_Shape[][] = [];
    const owned: TopoDS_Shape[] = [];
    try {
      for (const face of stock.getIndexedShapes('face')) {
        const images = ShapeOps.shapeListToArray(maker.Modified(face.getShape()));
        owned.push(...images);
        if (images.length > 1) {
          groups.push(images);
        }
      }
      RenderSeams.fromFaceGroups(solid, groups);
    } finally {
      Explorer.deleteAll(owned);
    }
  }

  /**
   * The solid a section takes away: the area before the cutting line —
   * from the line, run on past the model at both ends, back towards the
   * viewer to beyond the model — swept along `depth` from beyond the model
   * on one side to beyond it on the other.
   */
  private static tool(stocks: readonly Solid[], line: SectionCutLine): TopoDS_Shape {
    const oc = getOC();
    const box = ShapeOps.unionBoundingBoxes(stocks.map((stock) => ShapeOps.getBoundingBox(stock)));
    const corners = ShapeOps.boundingBoxCorners(box).map((corner): Triple => [corner.x, corner.y, corner.z]);
    const centre: Triple = [0, 1, 2].map((axis) => corners.reduce((sum, corner) => sum + corner[axis], 0) / corners.length) as unknown as Triple;
    const minus = (a: Triple, b: Triple): Triple => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
    const along = (a: Triple, direction: Triple, by: number): Triple => [a[0] + direction[0] * by, a[1] + direction[1] * by, a[2] + direction[2] * by];
    const dot = (a: Triple, b: Triple) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const length = (a: Triple) => Math.hypot(a[0], a[1], a[2]);
    // Everything of the model is within `reach` of its box's middle.
    const reach = Math.max(...corners.map((corner) => length(minus(corner, centre)))) * 1.5 + 1;
    const far = (point: Triple) => length(minus(point, centre)) + 2 * reach;

    const { points, depth, sight } = line;
    const first = points[0];
    const last = points[points.length - 1];
    const unit = (v: Triple): Triple => {
      const size = length(v);
      return [v[0] / size, v[1] / size, v[2] / size];
    };
    // Only the corners of the line are corners of the tool: its two ends lie on the stretches run on past them, and a
    // point on a straight stretch would split the cutting face in two.
    const corner = (index: number) => {
      const [before, after] = [unit(minus(points[index], points[index - 1])), unit(minus(points[index + 1], points[index]))];
      return length(minus(before, after)) > 1e-9;
    };
    let outline: Triple[];
    if (line.half || line.keep) {
      const run = unit(minus(points[1], first));
      const reachOut = far(first) + far(points[1]);
      if (line.half) {
        // A quarter: before the line, and from its first point on.
        const end = along(first, run, reachOut);
        outline = [first, end, along(end, sight, -reachOut), along(first, sight, -reachOut)];
      } else {
        // Round the stretch that stays: before the line all along, and — where the stretch has an end — everything beyond it, behind the line too.
        const [p, q] = [first, points[1]];
        const [before, after] = [along(p, run, -reachOut), along(q, run, reachOut)];
        outline = [
          ...(line.keep!.from ? [along(before, sight, reachOut), along(p, sight, reachOut), p] : [before]),
          ...(line.keep!.to ? [q, along(q, sight, reachOut), along(after, sight, reachOut)] : [after]),
          along(after, sight, -reachOut),
          along(before, sight, -reachOut),
        ];
      }
    } else {
      outline = [
        along(first, unit(minus(first, points[1])), far(first)),
        ...points.filter((_point, index) => index > 0 && index < points.length - 1 && corner(index)),
        along(last, unit(minus(last, points[points.length - 2])), far(last)),
      ];
      const back = Math.max(...outline.map(far));
      outline.push(along(outline[outline.length - 1], sight, -back), along(outline[0], sight, -back));
    }
    // The outline on the plane beyond the model on the near side; the sweep carries it to beyond the far side.
    const placed = outline.map((point) => along(point, depth, dot(minus(centre, point), depth) - reach));

    const polygon = new oc.BRepBuilderAPI_MakePolygon();
    const owned: { delete(): void }[] = [polygon];
    try {
      for (const point of placed) {
        const pnt = new oc.gp_Pnt(point[0], point[1], point[2]);
        owned.push(pnt);
        polygon.Add(pnt);
      }
      polygon.Close();
      const wire = polygon.Wire();
      owned.push(wire);
      const face = new oc.BRepBuilderAPI_MakeFace(wire, true);
      owned.push(face);
      const base = face.Face();
      owned.push(base);
      const sweep = new oc.gp_Vec(depth[0] * 2 * reach, depth[1] * 2 * reach, depth[2] * 2 * reach);
      owned.push(sweep);
      const prism = new oc.BRepPrimAPI_MakePrism(base, sweep, false, true);
      owned.push(prism);
      return prism.Shape();
    } finally {
      owned.reverse().forEach((item) => item.delete());
    }
  }
}
