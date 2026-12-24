// The mesh reads take each node, normal and triangle out of the kernel with as
// few objects as they can. What they answer is what reading them one at a time,
// placed by the face's location, answers: to the last bit, since a mesh is
// named by its content.

import { beforeAll, describe, expect, it } from "vitest";
import type { TopAbs_ShapeEnum, TopoDS_Edge, TopoDS_Face, TopoDS_Shape } from "ocjs-fluidcad";
import { getOC } from "../../oc/init.js";
import { Explorer } from "../../oc/explorer.js";
import { Mesh } from "../../oc/mesh.js";
import { setupOC } from "../setup.js";

type Arrays = { vertices: number[]; normals: number[]; indices: number[] };

/** The straightforward reading: everything placed through `Transformed`, whatever the location. */
function oneByOne(face: TopoDS_Face): Arrays {
  const oc = getOC();
  const location = new oc.TopLoc_Location();
  const triangulation = oc.BRep_Tool.Triangulation(face, location, 0)!;
  oc.BRepLib_ToolTriangulatedShape.ComputeNormals(face, triangulation, new oc.Poly_Connect(triangulation));
  const transform = location.Transformation();
  const reversed = face.Orientation() !== oc.TopAbs_Orientation.TopAbs_FORWARD;
  const arrays: Arrays = { vertices: [], normals: [], indices: [] };
  for (let i = 1; i <= triangulation.NbNodes(); i++) {
    const p = triangulation.Node(i).Transformed(transform);
    arrays.vertices.push(p.X(), p.Y(), p.Z());
    const d = triangulation.Normal(i).Transformed(transform);
    arrays.normals.push(...(reversed ? [-d.X(), -d.Y(), -d.Z()] : [d.X(), d.Y(), d.Z()]));
  }
  for (let i = 1; i <= triangulation.NbTriangles(); i++) {
    const t = triangulation.Triangles().Value(i);
    const [a, b, c] = [t.Value(1) - 1, t.Value(2) - 1, t.Value(3) - 1];
    arrays.indices.push(...(reversed ? [b, a, c] : [a, b, c]));
  }
  return arrays;
}

describe("reading a placed mesh", () => {
  setupOC();

  let still: TopoDS_Shape;
  let placed: TopoDS_Shape;

  const faces = (shape: TopoDS_Shape) => Explorer.findShapes(shape, getOC().TopAbs_ShapeEnum.TopAbs_FACE as TopAbs_ShapeEnum).map((face) => Explorer.toFace(face));

  beforeAll(() => {
    const oc = getOC();
    // A tube has flat and curved faces, and the bore's are reversed.
    still = new oc.BRepAlgoAPI_Cut(new oc.BRepPrimAPI_MakeCylinder(10, 7).Shape(), new oc.BRepPrimAPI_MakeCylinder(4, 7).Shape()).Shape();
    Mesh.ensureTriangulated(still);
    const turn = new oc.gp_Trsf();
    turn.SetRotation(new oc.gp_Ax1(new oc.gp_Pnt(1, 2, 3), new oc.gp_Dir(1, 1, 0.3)), 0.7);
    placed = still.Moved(new oc.TopLoc_Location(turn), false);
  });

  it("answers the vertices, normals and triangles of a face to the bit, placed or not, forward or reversed", () => {
    const orientations = new Set<unknown>();
    for (const shape of [still, placed]) {
      for (const face of faces(shape)) {
        orientations.add(face.Orientation());
        const { vertices, normals, indices } = Mesh.extractFaceTriangulationRaw(face)!;
        expect({ vertices, normals, indices }).toEqual(oneByOne(face));
      }
    }
    expect(orientations.size).toBe(2);
  });

  it("leaves the kernel's own triangulation as it was", () => {
    for (const face of faces(placed)) {
      const first = Mesh.extractFaceTriangulationRaw(face);
      expect(Mesh.extractFaceTriangulationRaw(face)).toEqual(first);
    }
    for (const [index, face] of faces(still).entries()) {
      expect(Mesh.extractFaceTriangulationRaw(face)!.vertices).not.toEqual(Mesh.extractFaceTriangulationRaw(faces(placed)[index])!.vertices);
    }
  });

  it("puts an edge's polyline on the vertices of its placed face", () => {
    const oc = getOC();
    for (const face of faces(placed)) {
      const { vertices } = Mesh.extractFaceTriangulationRaw(face)!;
      const corners = new Set(Array.from({ length: vertices.length / 3 }, (_, i) => vertices.slice(i * 3, i * 3 + 3).join()));
      for (const found of Explorer.findShapes(face, oc.TopAbs_ShapeEnum.TopAbs_EDGE as TopAbs_ShapeEnum)) {
        const line = Mesh.discretizeEdgeOnFace(oc.TopoDS.Edge(found) as TopoDS_Edge, face)!;
        for (let i = 0; i < line.vertices.length; i += 3) {
          expect(corners).toContain(line.vertices.slice(i, i + 3).join());
        }
      }
    }
  });

  it("reads a free edge where it is placed, twice the same", () => {
    const oc = getOC();
    const edge = new oc.BRepBuilderAPI_MakeEdge(new oc.gp_Pnt(0, 0, 0), new oc.gp_Pnt(5, 0, 0)).Edge();
    Mesh.discretizeEdgeRaw(edge);
    const move = new oc.gp_Trsf();
    move.SetTranslation(new oc.gp_Vec(1, 2, 3));
    const moved = edge.Moved(new oc.TopLoc_Location(move), false);
    expect(Mesh.discretizeEdgeRaw(moved).vertices).toEqual([1, 2, 3, 6, 2, 3]);
    expect(Mesh.discretizeEdgeRaw(moved).vertices).toEqual([1, 2, 3, 6, 2, 3]);
    expect(Mesh.discretizeEdgeRaw(edge).vertices).toEqual([0, 0, 0, 5, 0, 0]);
  });
});

describe("the distinct shapes of a kind", () => {
  setupOC();

  it("come in the order the explorer reaches them, each as its first visit has it", () => {
    const oc = getOC();
    const { TopAbs_FACE, TopAbs_WIRE, TopAbs_EDGE, TopAbs_VERTEX, TopAbs_SOLID, TopAbs_SHAPE } = oc.TopAbs_ShapeEnum;
    const solid = new oc.BRepAlgoAPI_Cut(new oc.BRepPrimAPI_MakeBox(9, 8, 7).Shape(), new oc.BRepPrimAPI_MakeCylinder(4, 7).Shape()).Shape();
    for (const kind of [TopAbs_SOLID, TopAbs_FACE, TopAbs_WIRE, TopAbs_EDGE, TopAbs_VERTEX] as TopAbs_ShapeEnum[]) {
      const visited: TopoDS_Shape[] = [];
      for (const explorer = new oc.TopExp_Explorer(solid, kind, TopAbs_SHAPE as TopAbs_ShapeEnum); explorer.More(); explorer.Next()) {
        const current = explorer.Current();
        if (!visited.some((shape) => shape.IsSame(current))) {
          visited.push(current);
        }
      }
      const found = Explorer.findShapes(solid, kind);
      expect(found).toHaveLength(visited.length);
      expect(found.every((shape, i) => shape.IsEqual(visited[i]))).toBe(true);
    }
  });
});
