import { afterEach, describe, expect, it } from "vitest";
import type { TopoDS_Edge, TopoDS_Face } from "ocjs-fluidcad";
import { setupOC } from "../setup.js";
import { SplitOps, type SplitCutter, type SplitFacesResult } from "../../oc/split-ops.js";
import { ColorTransfer } from "../../oc/color-transfer.js";
import { EdgeOps } from "../../oc/edge-ops.js";
import { FaceOps } from "../../oc/face-ops.js";
import { Geometry } from "../../oc/geometry.js";
import { ProjectionOps } from "../../oc/projection-ops.js";
import { ShapeProps } from "../../oc/props.js";
import { WireOps } from "../../oc/wire-ops.js";
import { requireValidSheet } from "../../oc/sheet-validation.js";
import { SheetOps } from "../../oc/sheet-ops.js";
import { FaceColorView } from "../../common/face-color-view.js";
import { Edge } from "../../common/edge.js";
import { Face } from "../../common/face.js";
import { Sheet } from "../../common/sheet.js";
import type { SceneObject } from "../../common/scene-object.js";
import { Plane } from "../../math/plane.js";
import { Point } from "../../math/point.js";
import { Vector3d } from "../../math/vector3d.js";
import { TestSheets, cylinderWall } from "../helpers/sheets.js";

const owned: { dispose(): void }[] = [];
function keep<T extends { dispose(): void }>(item: T): T {
  owned.push(item);
  return item;
}

const area = (sheet: Sheet) => ShapeProps.surfaceArea(sheet.getShape());
const centroid = (sheet: Sheet) => ShapeProps.measure(sheet).centroid;

/**
 * Divides every face of `sheet` with no colours; what it made is kept for
 * disposal. Each surface comes with the side its pieces lie on (`mixed`
 * when it holds pieces of both).
 */
function split(sheet: Sheet, cutter: SplitCutter): SplitFacesResult<Sheet> & { pieces: { body: Sheet; side: string }[] } {
  const result = SplitOps.splitFaces<Sheet>(ColorTransfer.plain(sheet), null, cutter);
  result.bodies.forEach(({ body }) => keep(body));
  result.dropped.forEach(keep);
  const sideOf = (sides: string[]) => (new Set(sides).size === 1 ? sides[0] : 'mixed');
  return { ...result, pieces: result.bodies.map(({ body, pieces }) => ({ body, side: sideOf(pieces.map(piece => piece.side)) })) };
}

/** The plane through `point` facing `normal`. */
const planeAt = (point: Point, normal: Vector3d): SplitCutter => ({ kind: 'plane', plane: Plane.fromPointAndNormal(point, normal) });

/** A line edge, kept. */
const lineEdge = (a: Point, b: Point) => keep(EdgeOps.makeLineEdge(a, b));

/** The edges `curve` throws onto `sheet` along `direction`, as a curve cutter. */
function projected(curve: Edge, sheet: Sheet, direction: Vector3d): { cutter: SplitCutter; edges: Edge[] } {
  const wire = keep(WireOps.makeWireFromEdges([curve]));
  const images = ProjectionOps.alongDirection(wire, sheet.getShape(), direction).map(keep);
  const edges = images.flatMap(image => image.getEdges());
  expect(edges.length).toBeGreaterThan(0);
  return { cutter: { kind: 'curve', edges: edges.map(edge => edge.getShape() as TopoDS_Edge) }, edges };
}

/** Where a curve edge runs: from its start to its end, as it is oriented. */
function travel(edge: Edge): Vector3d {
  const raw = edge.getShape() as TopoDS_Edge;
  return EdgeOps.pointAlongRaw(raw, 1).subtract(EdgeOps.pointAlongRaw(raw, 0)).toVector3d().normalize();
}

describe("SplitOps.splitFaces of a whole surface", () => {
  setupOC();
  afterEach(() => {
    for (const item of owned.reverse()) item.dispose();
    owned.length = 0;
  });

  describe("by a plane", () => {
    it("cuts a plate through it into two surfaces whose areas sum to the plate's", () => {
      // 40 × 20 on XY from the origin; the plane x = 10 faces +x.
      const plate = keep(TestSheets.plate(40, 20));
      const { pieces, history } = split(plate, planeAt(new Point(10, 0, 0), new Vector3d(1, 0, 0)));

      expect(pieces.map(piece => piece.side)).toEqual(['front', 'back']);
      expect(pieces.every(piece => piece.body instanceof Sheet)).toBe(true);
      expect(area(pieces[0].body)).toBeCloseTo(600, 6);
      expect(area(pieces[1].body)).toBeCloseTo(200, 6);
      expect(area(pieces[0].body) + area(pieces[1].body)).toBeCloseTo(area(plate), 6);
      expect(centroid(pieces[0].body).x).toBeCloseTo(25, 6);
      for (const piece of pieces) {
        expect(() => requireValidSheet(piece.body.getShape(), "piece", 1)).not.toThrow();
      }
      // The plate's face was cut in two: the history says so.
      expect(history!.modifiedFaces).toHaveLength(1);
      expect(history!.modifiedFaces[0].results).toHaveLength(2);
    });

    it("leaves a plate the plane misses undivided", () => {
      const plate = keep(TestSheets.plate(40, 20));
      const { pieces, history } = split(plate, planeAt(new Point(100, 0, 0), new Vector3d(1, 0, 0)));

      expect(pieces).toEqual([]);
      expect(history).toBeNull();
    });

    it("cuts a two-face strip across both faces into two surfaces of two faces each", () => {
      // An L of two walls, 10 tall; the plane z = 5 crosses both.
      const strip = keep(TestSheets.strip([[0, 0], [20, 0], [20, 20]], 10));
      const { pieces } = split(strip, planeAt(new Point(0, 0, 5), new Vector3d(0, 0, 1)));

      expect(pieces).toHaveLength(2);
      expect(pieces.map(piece => piece.body.getFaces().length)).toEqual([2, 2]);
      expect(centroid(pieces[0].body).z).toBeCloseTo(7.5, 6);
      expect(centroid(pieces[1].body).z).toBeCloseTo(2.5, 6);
      expect(area(pieces[0].body) + area(pieces[1].body)).toBeCloseTo(area(strip), 6);
    });

    it("parts a tube at a plane through its seam into its two halves", () => {
      // The seam lies on the plane y = 0: the cut runs along it, an edge the
      // tube already had, and through the opposite side.
      const tube = keep(cylinderWall(10, 20, 2 * Math.PI));
      const { pieces } = split(tube, planeAt(new Point(0, 0, 0), new Vector3d(0, 1, 0)));

      expect(pieces).toHaveLength(2);
      expect(area(pieces[0].body)).toBeCloseTo(Math.PI * 10 * 20, 6);
      expect(area(pieces[1].body)).toBeCloseTo(Math.PI * 10 * 20, 6);
      expect(centroid(pieces[0].body).y).toBeGreaterThan(0);
    });
  });

  describe("by a surface", () => {
    it("cuts a plate where a crossing surface meets it, front on the cutter's normal side", () => {
      // Half a cylinder wall of radius 15 about Z crosses the plate from its
      // bottom rim to its left rim: a quarter disc near the origin, the rest
      // beyond it.
      const plate = keep(TestSheets.plate(40, 20));
      const wall = keep(cylinderWall(15, 20, Math.PI, -10));
      const cutter: SplitCutter = { kind: 'surface', faces: wall.getFaces().map(face => face.getShape() as TopoDS_Face) };
      const { pieces } = split(plate, cutter);

      expect(pieces).toHaveLength(2);
      const quarter = Math.PI * 15 * 15 / 4;
      // The wall's normal points away from its axis or toward it: front is that way.
      const at = new Point(15 * Math.SQRT1_2, 15 * Math.SQRT1_2, 0);
      const outward = FaceOps.nearestOnSurfaceRaw(cutter.faces[0], at)!.normal.dot(new Vector3d(1, 1, 0)) > 0;
      const [front, back] = pieces.map(piece => area(piece.body));
      expect(outward ? front : back).toBeCloseTo(800 - quarter, 4);
      expect(outward ? back : front).toBeCloseTo(quarter, 4);
    });

    it("leaves a plate undivided by a surface that reaches only half way across", () => {
      // A flat face on x = 20 spanning y from -5 to 10: it enters the plate's
      // bottom rim and stops in the middle.
      const plate = keep(TestSheets.plate(40, 20));
      const stub = keep(Face.fromTopoDSFace(FaceOps.makeSquareFace(
        new Plane(new Point(20, 2.5, 0), new Vector3d(0, 1, 0), new Vector3d(1, 0, 0)), 7.5,
      )));
      const { pieces } = split(plate, { kind: 'surface', faces: [stub.getShape() as TopoDS_Face] });

      expect(pieces).toEqual([]);
    });

    it("keeps a tube one surface, its face divided, when a surface slits one side of it", () => {
      // A slit from rim to rim on the +y side divides the tube's face at
      // its seam and the slit; the two faces still meet along the seam.
      const tube = keep(cylinderWall(10, 20, 2 * Math.PI));
      const slit = keep(Face.fromTopoDSFace(FaceOps.makeSquareFace(
        new Plane(new Point(0, 10, 10), new Vector3d(0, 0, 1), new Vector3d(1, 0, 0)), 15,
      )));
      const { pieces, history } = split(tube, { kind: 'surface', faces: [slit.getShape() as TopoDS_Face] });

      expect(pieces).toHaveLength(1);
      expect(pieces[0].body.getFaces()).toHaveLength(2);
      expect(area(pieces[0].body)).toBeCloseTo(area(tube), 6);
      expect(() => requireValidSheet(pieces[0].body.getShape(), "piece", 1)).not.toThrow();
      expect(history!.modifiedFaces[0].results).toHaveLength(2);
    });
  });

  describe("by a curve on the surface", () => {
    it("cuts a plate along a projected line from rim to rim, front to the right of the curve", () => {
      const plate = keep(TestSheets.plate(40, 20));
      const line = lineEdge(new Point(10, -5, 30), new Point(10, 25, 30));
      const { cutter, edges } = projected(line, plate, new Vector3d(0, 0, -1));
      const { pieces } = split(plate, cutter);

      expect(pieces).toHaveLength(2);
      // Right of the travel, seen from the plate's +z side: tangent × +z.
      const right = travel(edges[0]).cross(new Vector3d(0, 0, 1));
      const front = pieces.find(piece => piece.side === 'front')!.body;
      const back = pieces.find(piece => piece.side === 'back')!.body;
      expect(Math.sign(centroid(front).x - 10)).toBe(Math.sign(right.x));
      expect(Math.sign(centroid(back).x - 10)).toBe(-Math.sign(right.x));
      expect(area(front) + area(back)).toBeCloseTo(800, 6);
    });

    it("cuts a disc out of a plate along a closed projected circle: the outside is the front of a counter-clockwise circle", () => {
      const plate = keep(TestSheets.plate(40, 20));
      const circle = keep(Geometry.makeEdgeFromCircle(Geometry.makeCircle(new Point(20, 10, 30), 5, new Vector3d(0, 0, 1))));
      const { cutter, edges } = projected(circle, plate, new Vector3d(0, 0, -1));
      const { pieces } = split(plate, cutter);

      expect(pieces).toHaveLength(2);
      const disc = pieces.find(piece => Math.abs(area(piece.body) - Math.PI * 25) < 1e-4)!;
      const holed = pieces.find(piece => piece !== disc)!;
      expect(area(holed.body)).toBeCloseTo(800 - Math.PI * 25, 4);
      // The image runs counter-clockwise seen from +z when its tangent at
      // the circle's +x point runs +y.
      const at = new Point(25, 10, 0);
      const counterClockwise = SplitOps.nearestOnCurve(at, cutter.kind === 'curve' ? cutter.edges : []).tangent.y > 0;
      expect(edges.length).toBeGreaterThan(0);
      expect(holed.side).toBe(counterClockwise ? 'front' : 'back');
      expect(disc.side).toBe(counterClockwise ? 'back' : 'front');
    });

    it("cuts a curved surface along a projected curve into two sound surfaces whose shared rim is the curve", () => {
      // Half a tube of radius 10 about Z, 20 tall; a slanted line thrown on it along -y.
      const pipe = keep(TestSheets.halfPipe(10, 20));
      const line = lineEdge(new Point(-15, 20, 2), new Point(15, 20, 18));
      const { cutter, edges } = projected(line, pipe, new Vector3d(0, -1, 0));
      const { pieces } = split(pipe, cutter);

      expect(pieces).toHaveLength(2);
      for (const piece of pieces) {
        expect(() => requireValidSheet(piece.body.getShape(), "piece", 1)).not.toThrow();
      }
      expect(area(pieces[0].body) + area(pieces[1].body)).toBeCloseTo(Math.PI * 10 * 20, 4);
      const [a, b] = pieces.map(piece => piece.body.getBoundaryEdges());
      const shared = a.filter(edge => b.some(other => other.getShape().IsSame(edge.getShape())));
      expect(shared.length).toBeGreaterThan(0);
      for (const edge of shared) {
        expect(EdgeOps.edgeLiesOnRaw(edge.getShape() as TopoDS_Edge, edges.map(curve => curve.getShape()), 1e-4)).toBe(true);
      }
    });

    it("leaves a plate undivided by a curve that stops inside it", () => {
      const plate = keep(TestSheets.plate(40, 20));
      const stub = lineEdge(new Point(10, 0, 0), new Point(10, 12, 0));
      const { pieces } = split(plate, { kind: 'curve', edges: [stub.getShape() as TopoDS_Edge] });

      expect(pieces).toEqual([]);
    });

    it("refuses a curve floating off the surface", () => {
      const plate = keep(TestSheets.plate(40, 20));
      const above = lineEdge(new Point(10, -5, 0.5), new Point(10, 25, 0.5));

      expect(() => split(plate, { kind: 'curve', edges: [above.getShape() as TopoDS_Edge] }))
        .toThrow("split: the curve does not lie on the surface.");
    });
  });

  it("keeps a painted face's colour on both pieces", () => {
    const plate = keep(TestSheets.plate(40, 20));
    const author = { getOrder: () => 0 } as unknown as SceneObject;
    const colors = new FaceColorView([{ face: plate.getFaces()[0], color: "#ff0000", setBy: author }]);
    try {
      const result = SplitOps.splitFaces<Sheet>({ shape: plate, colors }, null, planeAt(new Point(10, 0, 0), new Vector3d(1, 0, 0)));
      result.bodies.forEach(({ body }) => keep(body));
      try {
        expect(result.bodies).toHaveLength(2);
        for (const piece of result.bodies) {
          const painted = result.colors.filter(record => record.shape === piece.body);
          expect(painted.map(record => record.color)).toEqual(["#ff0000"]);
          expect(painted[0].setBy).toBe(author);
        }
      } finally {
        ColorTransfer.disposeCarried(result.colors);
      }
    } finally {
      colors.delete();
    }
  });

  it("refuses to cut a solid with a surface or a curve", () => {
    const plate = keep(TestSheets.plate(40, 20));
    const box = keep(TestSheets.closedBox(10, 10, 10));
    const solid = keep(SheetOps.solidFromClosed(box));
    const surface: SplitCutter = { kind: 'surface', faces: plate.getFaces().map(face => face.getShape() as TopoDS_Face) };

    expect(() => SplitOps.splitSolid(ColorTransfer.plain(solid), surface)).toThrow("split: a surface cuts surfaces, not solids.");
  });
});
