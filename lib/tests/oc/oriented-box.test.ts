import { describe, it, expect } from "vitest";
import type { TopoDS_Shape } from "ocjs-fluidcad";
import { setupOC } from "../setup.js";
import { getOC } from "../../oc/init.js";
import { Mesh } from "../../oc/mesh.js";
import { ShapeOps } from "../../oc/shape-ops.js";
import { ShapeProps } from "../../oc/props.js";
import { OrientedBox, type OrientedBoxMeasure, type Vec3 } from "../../oc/oriented-box.js";
import { ShapeFactory } from "../../common/shape-factory.js";
import type { Shape } from "../../common/shape.js";
import { Solid } from "../../common/solid.js";
import { Matrix4 } from "../../math/matrix4.js";
import { Point } from "../../math/point.js";
import { DrawingModels } from "../io/drawing/models.js";

/**
 * A triangulated box of the given size, turned about Z by `angle` radians:
 * the price calculator's own test mesh, as flat arrays.
 */
function boxMesh(l: number, w: number, t: number, angle = 0): { vertices: number[]; indices: number[] } {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const p = (x: number, y: number, z: number) => [x * c - y * s, x * s + y * c, z];
  const corners = [p(0, 0, 0), p(l, 0, 0), p(l, w, 0), p(0, w, 0), p(0, 0, t), p(l, 0, t), p(l, w, t), p(0, w, t)];
  const quads = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
  return {
    vertices: corners.flat(),
    indices: quads.flatMap(([a, b, cc, d]) => [a, b, cc, a, cc, d]),
  };
}

/** A box turned 30° about Z, then tipped 0.4 rad about X: no side along a world axis. */
const TURN = Matrix4.fromRotationX(0.4).multiply(Matrix4.fromRotationZ(Math.PI / 6));

function turned(raw: TopoDS_Shape): Shape {
  return ShapeOps.transform(ShapeFactory.fromShape(raw), TURN);
}

/** Where `TURN` takes a point. */
function turnedPoint(x: number, y: number, z: number): Vec3 {
  const p = TURN.transformPoint(new Point(x, y, z));
  return [p.x, p.y, p.z];
}

/** Where `TURN` takes a direction. */
function turnedDirection(x: number, y: number, z: number): Vec3 {
  const tip = turnedPoint(x, y, z);
  const origin = turnedPoint(0, 0, 0);
  return [tip[0] - origin[0], tip[1] - origin[1], tip[2] - origin[2]];
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

/** The box's axes are unit, square to each other, and the third is the first two's cross product. */
function expectFrame(box: OrientedBoxMeasure): void {
  const [a, b, c] = box.axes;
  for (const axis of box.axes) {
    expect(Math.hypot(...axis)).toBeCloseTo(1, 12);
  }
  expect(dot(a, b)).toBeCloseTo(0, 12);
  const ab = cross(a, b);
  for (let k = 0; k < 3; k++) {
    expect(c[k]).toBeCloseTo(ab[k], 12);
  }
}

function expectAlong(axis: Vec3, direction: Vec3): void {
  expect(Math.abs(dot(axis, direction)) / Math.hypot(...direction)).toBeCloseTo(1, 9);
}

function expectPoint(actual: Vec3, expected: Vec3, digits = 6): void {
  for (let k = 0; k < 3; k++) {
    expect(actual[k]).toBeCloseTo(expected[k], digits);
  }
}

describe("the oriented box of a mesh (the price calculator's geometry tests)", () => {
  it("measures an axis-aligned panel", () => {
    const { vertices, indices } = boxMesh(1040, 650, 18);
    const box = OrientedBox.ofMesh(vertices, indices);
    expect(box.size).toEqual([1040, 650, 18]);
    expect(box.axes).toEqual([[1, 0, 0], [0, 1, 0], [0, 0, 1]]);
    expect(box.center).toEqual([520, 325, 9]);
  });

  it("measures a panel modelled at an angle in the assembly", () => {
    const { vertices, indices } = boxMesh(1200, 40, 30, 0.27);
    const box = OrientedBox.ofMesh(vertices, indices);
    expect(box.size[0]).toBeCloseTo(1200, 1);
    expect(box.size[1]).toBeCloseTo(40, 1);
    expect(box.size[2]).toBeCloseTo(30, 1);
    expectAlong(box.axes[0], [Math.cos(0.27), Math.sin(0.27), 0]);
    expectFrame(box);
  });

  it("measures nothing for a mesh with no triangle, and a flat mesh by its outline", () => {
    expect(OrientedBox.ofMesh([], [])).toEqual({ size: [0, 0, 0], axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], center: [0, 0, 0] });
    expect(OrientedBox.ofMesh([1, 2, 3], []).size).toEqual([0, 0, 0]);

    // One face of the turned panel: a rectangle with no thickness, its sides along the panel's.
    const { vertices, indices } = boxMesh(1200, 40, 30, 0.27);
    const flat = OrientedBox.ofMesh(vertices, indices.slice(0, 6));
    expect(flat.size[0]).toBeCloseTo(1200, 6);
    expect(flat.size[1]).toBeCloseTo(40, 6);
    expect(flat.size[2]).toBeCloseTo(0, 9);
    expectAlong(flat.axes[2], [0, 0, 1]);
  });
});

describe("ShapeOps.orientedBox", () => {
  setupOC();

  it("measures a box turned 30° (and tipped) along its own sides, with its axes and its middle", () => {
    const box = ShapeOps.orientedBox(turned(DrawingModels.box([60, 40, 10])));
    expect(box.size[0]).toBeCloseTo(60, 6);
    expect(box.size[1]).toBeCloseTo(40, 6);
    expect(box.size[2]).toBeCloseTo(10, 6);
    expectAlong(box.axes[0], turnedDirection(1, 0, 0));
    expectAlong(box.axes[1], turnedDirection(0, 1, 0));
    expectAlong(box.axes[2], turnedDirection(0, 0, 1));
    expectFrame(box);
    expectPoint(box.center, turnedPoint(30, 20, 5));
  });

  it("measures a cylinder within the deflection, its length along its axis", () => {
    const deflection = 0.01;
    const box = ShapeOps.orientedBox(ShapeFactory.fromShape(DrawingModels.cylinder(5, 30)), { deflection });
    expect(box.size[0]).toBeCloseTo(30, 6);
    expect(box.size[1]).toBeGreaterThan(10 - 2 * deflection);
    expect(box.size[1]).toBeLessThanOrEqual(10 + 1e-9);
    expect(box.size[2]).toBeGreaterThan(10 - 2 * deflection);
    expect(box.size[2]).toBeLessThanOrEqual(box.size[1]);
    expectAlong(box.axes[0], [0, 0, 1]);
    expectFrame(box);
    expectPoint(box.center, [0, 0, 15], 1);
  });

  it("measures an L-shaped plate by the box round the L, not its turned footprint", () => {
    const plate = DrawingModels.fuse(DrawingModels.box([60, 15, 5]), DrawingModels.box([20, 40, 5]));
    const box = ShapeOps.orientedBox(turned(plate));
    expect(box.size[0]).toBeCloseTo(60, 6);
    expect(box.size[1]).toBeCloseTo(40, 6);
    expect(box.size[2]).toBeCloseTo(5, 6);
    expectAlong(box.axes[0], turnedDirection(1, 0, 0));
    expectAlong(box.axes[2], turnedDirection(0, 0, 1));
    expectPoint(box.center, turnedPoint(30, 20, 2.5));
  });

  it("measures a plate with a round end within the deflection asked, and within the default's", () => {
    // 70 long and 30 wide, a half disc of radius 15 on its end: 85 long, the tip on the curve.
    const plate = turned(DrawingModels.fuse(DrawingModels.box([70, 30, 6], [0, -15, 0]), DrawingModels.cylinder(15, 6, [70, 0, 0])));
    for (const deflection of [0.05, 0.002]) {
      const box = ShapeOps.orientedBox(plate, { deflection });
      expect(box.size[0]).toBeGreaterThan(85 - deflection);
      expect(box.size[0]).toBeLessThanOrEqual(85 + 1e-6);
      expect(box.size[1]).toBeCloseTo(30, 6);
      expect(box.size[2]).toBeCloseTo(6, 6);
      expectAlong(box.axes[0], turnedDirection(1, 0, 0));
    }
    const diagonal = Math.hypot(85, 30, 6);
    const fine = ShapeOps.orientedBox(plate);
    expect(fine.size[0]).toBeGreaterThan(85 - diagonal * 1e-4);
    expect(fine.size[0]).toBeLessThanOrEqual(85 + 1e-6);
  });

  it("measures a shape with no face as nothing: an empty solid, an edge", () => {
    const oc = getOC();
    const raw = new oc.TopoDS_Solid();
    const builder = new oc.BRep_Builder();
    builder.MakeSolid(raw);
    builder.delete();
    const empty = Solid.fromTopoDSSolid(raw);
    expect(ShapeOps.orientedBox(empty)).toEqual(OrientedBox.empty());
    expect(Mesh.of(empty)).toEqual({ vertices: [], indices: [] });

    const from = new oc.gp_Pnt(0, 0, 0);
    const to = new oc.gp_Pnt(10, 0, 0);
    const edge = ShapeFactory.fromShape(new oc.BRepBuilderAPI_MakeEdge(from, to).Edge());
    from.delete();
    to.delete();
    expect(ShapeOps.orientedBox(edge).size).toEqual([0, 0, 0]);
  });
});

describe("Mesh.of", () => {
  setupOC();

  /** The volume a closed mesh holds, by the divergence theorem: positive when every triangle faces out. */
  function enclosed(mesh: { vertices: number[]; indices: number[] }): number {
    const v = (i: number): Vec3 => [mesh.vertices[3 * i], mesh.vertices[3 * i + 1], mesh.vertices[3 * i + 2]];
    let six = 0;
    for (let i = 0; i < mesh.indices.length; i += 3) {
      six += dot(v(mesh.indices[i]), cross(v(mesh.indices[i + 1]), v(mesh.indices[i + 2])));
    }
    return six / 6;
  }

  it("lists the triangles of every face, wound outward, in place", () => {
    const mesh = Mesh.of(turned(DrawingModels.box([60, 40, 10])));
    expect(mesh.indices.length).toBe(12 * 3);
    expect(mesh.vertices.length).toBe(24 * 3);
    expect(enclosed(mesh)).toBeCloseTo(24000, 6);
    expect(Math.max(...mesh.indices)).toBe(23);
  });

  it("reads the triangulation the shape holds when it is fine enough, and meshes finer when asked", () => {
    const cylinder = ShapeFactory.fromShape(DrawingModels.cylinder(10, 20));
    const fine = Mesh.of(cylinder, { deflection: 0.01 });
    const again = Mesh.of(cylinder, { deflection: 0.5 });
    expect(again.indices.length).toBe(fine.indices.length);
    const finer = Mesh.of(cylinder, { deflection: 0.001 });
    expect(finer.indices.length).toBeGreaterThan(fine.indices.length);
    expect(enclosed(finer)).toBeGreaterThan(enclosed(fine));
    expect(enclosed(finer)).toBeLessThan(Math.PI * 100 * 20);
  });

  it("refuses a deflection that is not a positive number", () => {
    const box = ShapeFactory.fromShape(DrawingModels.box([1, 1, 1]));
    expect(() => Mesh.of(box, { deflection: 0 })).toThrow(/Mesh\.of: deflection must be a positive number/);
    expect(() => Mesh.of(box, { deflection: Number.NaN })).toThrow(/deflection must be a positive number/);
    expect(() => Mesh.of(box, { deflection: "1" as never })).toThrow(/deflection must be a positive number/);
  });
});

describe("ShapeProps.volume, area and centroid", () => {
  setupOC();

  it("measure a turned box and a cylinder", () => {
    const box = turned(DrawingModels.box([60, 40, 10])) as Solid;
    expect(ShapeProps.volume(box)).toBeCloseTo(24000, 6);
    expect(ShapeProps.area(box)).toBeCloseTo(2 * (60 * 40 + 60 * 10 + 40 * 10), 6);
    expectPoint(ShapeProps.centroid(box), turnedPoint(30, 20, 5));

    const cylinder = ShapeFactory.fromShape(DrawingModels.cylinder(5, 30, [1, 2, 3])) as Solid;
    expect(ShapeProps.volume(cylinder)).toBeCloseTo(Math.PI * 25 * 30, 6);
    expect(ShapeProps.area(cylinder)).toBeCloseTo(2 * Math.PI * 25 + 2 * Math.PI * 5 * 30, 6);
    expectPoint(ShapeProps.centroid(cylinder), [1, 2, 18]);
  });

  it("measure a face's area, and no area for an edge", () => {
    const oc = getOC();
    const box = ShapeFactory.fromShape(DrawingModels.box([60, 40, 10]));
    const faces = box.getSubShapes("face");
    const areas = faces.map((face) => ShapeProps.area(face)).sort((a, b) => b - a);
    expect(areas[0]).toBeCloseTo(2400, 6);
    const from = new oc.gp_Pnt(0, 0, 0);
    const to = new oc.gp_Pnt(10, 0, 0);
    expect(ShapeProps.area(ShapeFactory.fromShape(new oc.BRepBuilderAPI_MakeEdge(from, to).Edge()))).toBe(0);
    from.delete();
    to.delete();
  });
});
