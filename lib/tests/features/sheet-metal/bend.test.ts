import { describe, it, expect, afterAll } from "vitest";
import { setupOC, render } from "../../setup.js";
import sheetMetal from "../../../core/sheet-metal/sheet-metal.js";
import tab from "../../../core/sheet-metal/tab.js";
import bend from "../../../core/sheet-metal/bend.js";
import flange from "../../../core/sheet-metal/flange.js";
import flatPattern from "../../../core/sheet-metal/flat-pattern.js";
import { FlatPatterns } from "../../../features/sheet-metal/flat-pattern-service.js";
import { getSceneManager } from "../../../scene-manager.js";
import sketch from "../../../core/sketch.js";
import select from "../../../core/select.js";
import extrude from "../../../core/extrude.js";
import plane from "../../../core/plane.js";
import repeat from "../../../core/repeat.js";
import { circle, intersect, line } from "../../../core/2d/index.js";
import { coincident, fix } from "../../../core/constraints/index.js";
import { edge, face } from "../../../filters/index.js";
import type { Face } from "../../../common/face.js";
import type { Solid } from "../../../common/solid.js";
import type { Scene } from "../../../rendering/scene.js";
import type { SceneObject } from "../../../common/scene-object.js";
import { SubShapeLineage } from "../../../helpers/sub-shape-lineage.js";
import { Bend } from "../../../features/sheet-metal/bend.js";
import { ShapeOps } from "../../../oc/shape-ops.js";
import { getOC } from "../../../oc/init.js";
import { FaceOps } from "../../../oc/face-ops.js";
import { FaceQuery } from "../../../oc/face-query.js";
import { radiusOf } from "../../helpers/sheet-metal-fixtures.js";
import { ShapeProps } from "../../../oc/props.js";
import { ShapeValidator } from "../../../oc/shape-validator.js";
import { BendMath } from "../../../oc/sheet-metal/bend-math.js";
import { FlatPattern } from "../../../oc/sheet-metal/flat-pattern.js";
import { SheetModel, type SheetModelFailure } from "../../../features/sheet-metal/sheet-model.js";
import { testRect } from "../../helpers/profiles.js";
import { expectOptionsCarried } from "../../helpers/option-contract.js";
import { buildFeatureGhost, type BendGhostRequest } from "../../../rendering/feature-ghost.js";
import { DEFAULT_MESH_CONFIG } from "../../../oc/mesh.js";
import { ghostBox, locatedIn } from "../../helpers/swept-surfaces.js";
import { resolveFeatureSources } from "../../../selection/feature-sources.js";
import { SceneTypes } from "../../../common/scene-types.js";
import { nameHintFor } from "../../../selection/types.js";
import { RulesLookup } from "../../../features/sheet-metal/rules-lookup.js";
import { SheetMetalRules } from "../../../features/sheet-metal/rules.js";

type Chain = any;
const object = (value: unknown) => value as SceneObject;
const round = (value: number) => Math.round(value * 1e4) / 1e4 + 0;

const T = 2;
const R = 2;
const K = 0.45;
const allowance = (angle: number, radius = R, kFactor = K) => BendMath.allowance(angle, radius, kFactor, T);

function solidsOf(scene: Scene): Solid[] {
  return scene.getAllSceneObjects()
    .filter(o => !o.isContainer())
    .flatMap(o => o.getShapes())
    .filter(shape => shape.isSolid()) as Solid[];
}

function errorsOf(scene: Scene): string[] {
  return scene.getAllSceneObjects().flatMap(o => o.getError() ? [`${o.getType()}: ${o.getError()}`] : []);
}

function boxOf(shape: { getShape(): any }) {
  const box = ShapeOps.getExactBoundingBoxRaw(shape.getShape());
  return {
    x: [round(box.minX), round(box.maxX)],
    y: [round(box.minY), round(box.maxY)],
    z: [round(box.minZ), round(box.maxZ)],
  };
}

function expectValidSolid(solid: Solid) {
  expect(ShapeValidator.validate(solid.getShape()).findings).toEqual([]);
}

/**
 * Test only: the solid stands as its record says — each wall's faces on its
 * two sides parallel planes one thickness apart, each bend's faces coaxial
 * cylinders, the inside ones (on the side it folds towards) of the recorded
 * radius and the outside ones of the radius and the thickness.
 */
function expectRecordHolds(model: SheetModel) {
  for (const wall of model.walls) {
    expect(wall.facesA.length).toBeGreaterThan(0);
    expect(wall.facesB.length).toBeGreaterThan(0);
    for (const a of wall.facesA) {
      for (const b of wall.facesB) {
        const pa = FaceOps.getPlane(a);
        const pb = FaceOps.getPlane(b);
        expect(Math.abs(pa.normal.dot(pb.normal))).toBeCloseTo(1, 9);
        expect(pa.distanceToPlane(pb)).toBeCloseTo(model.thickness, 9);
      }
    }
  }
  for (const bend of model.bends) {
    const inside = bend.up ? bend.facesA : bend.facesB;
    const outside = bend.up ? bend.facesB : bend.facesA;
    expect(inside.length).toBeGreaterThan(0);
    expect(outside.length).toBe(inside.length);
    const faces = [...inside, ...outside];
    expect(faces.every(face => FaceQuery.forBuilding.surfaceType(face) === 'cylinder')).toBe(true);
    inside.forEach(face => expect(radiusOf(face)).toBeCloseTo(bend.radius, 9));
    outside.forEach(face => expect(radiusOf(face)).toBeCloseTo(bend.radius + model.thickness, 9));
    const [one, ...others] = faces.map(face => FaceOps.axialSurfaceAxis(face)!);
    for (const other of others) {
      expect(Math.abs(one.direction.dot(other.direction))).toBeCloseTo(1, 9);
      expect(one.distanceToPoint(other.origin)).toBeCloseTo(0, 9);
    }
  }
}

function modelOf(scene: Scene): SheetModel {
  expect(errorsOf(scene)).toEqual([]);
  const solids = solidsOf(scene);
  expect(solids).toHaveLength(1);
  expectValidSolid(solids[0]);
  const answer = SheetModel.of(solids[0], scene);
  if (SheetModel.isFailure(answer)) {
    throw new Error(`no sheet model: ${(answer as SheetModelFailure).reason}`);
  }
  expectRecordHolds(answer);
  return answer;
}

/** The faces' area, integrated to 1e-9: the default integration is too coarse for a hole a bend carries as a B-spline. */
function areaOf(faces: Face[]): number {
  const oc = getOC();
  return faces.reduce((sum, face) => {
    const props = new oc.GProp_GProps();
    try {
      oc.BRepGProp.SurfaceProperties(face.getShape(), props, 1e-9, false);
      return sum + props.Mass();
    } finally {
      props.delete();
    }
  }, 0);
}
const volumeOf = (solid: Solid) => ShapeProps.getProperties(solid.getShape()).volumeMm3;

/**
 * The volume of a plate of `area` folded once along a line `length` long:
 * the bend's sector holds θ·t·(r + t/2) per unit length where its flat
 * strip held θ·(r + k·t)·t.
 */
const foldedVolume = (area: number, angle: number, length: number) =>
  area * T + (angle * Math.PI / 180) * T * T * (0.5 - K) * length;

/** The flat pattern of `model`, checked against the outline before bending: its size, its area and its holes. */
function expectFlat(model: SheetModel, width: number, height: number, area: number, holes = 0) {
  const flat = FlatPattern.unfold(model);
  expect(flat.size.width).toBeCloseTo(width, 6);
  expect(flat.size.height).toBeCloseTo(height, 6);
  expect(areaOf(flat.faces)).toBeCloseTo(area, 4);
  expect(flat.faces.flatMap(face => face.getHoleWires())).toHaveLength(holes);
  return flat;
}

/** A 100 × 60 base tab on the XY plane, 2 thick: bottom at z = 0 (side A), top at z = 2 (side B). */
function basePlate(): Chain {
  return tab(sketch("xy", () => { testRect(100, 60); }));
}

/** A line on the plate's top face, in world coordinates. */
function lineOnTop(base: Chain, from: [number, number], to: [number, number]): Chain {
  let drawn: Chain;
  sketch(base.endFaces(), () => { drawn = line(from, to); });
  return drawn;
}

/** A closed outline through `points`, drawn inside a sketch. */
function polygon(points: [number, number][]) {
  const lines = points.map((p, i) => line(p, points[(i + 1) % points.length]));
  for (let i = 0; i < lines.length; i++) {
    coincident(lines[i].end(), lines[(i + 1) % lines.length].start());
  }
  fix(lines[0].start(), points[0]);
}

/** Lines on a face, in world coordinates, drawn in one sketch. */
function linesOn(faceOperand: Chain, ...ends: [[number, number], [number, number]][]): Chain[] {
  const drawn: Chain[] = [];
  sketch(faceOperand, () => { ends.forEach(([from, to]) => drawn.push(line(from, to))); });
  return drawn;
}

describe("bend()", () => {
  setupOC();
  afterAll(() => FlatPattern.clearCache());

  it("folds a 100 × 60 plate along its middle: two walls, one bend, the flat pattern the plate again", () => {
    sheetMetal(T);
    const base = basePlate();
    bend(lineOnTop(base, [50, 0], [50, 60]));
    const scene = render();
    const model = modelOf(scene);
    expect(model.walls).toHaveLength(2);
    expect(model.bends).toHaveLength(1);
    expect(model.bends[0]).toMatchObject({ radius: R, angle: 90, kFactor: K, walls: [0, 1] });
    // A tie: the side on the line's right, seen from the face (+x here), stays.
    const ba = allowance(90);
    const start = 50 + ba / 2;
    expect(boxOf(model.solid)).toEqual({
      x: [round(start - R - T), 100],
      y: [0, 60],
      z: [0, round(T + R + (50 - ba / 2))],
    });
    // Material is folded, not added: only the bend's own volume differs from its strip's, as the K-factor says.
    expect(volumeOf(model.solid)).toBeCloseTo(foldedVolume(6000, 90, 60), 2);
    // The tab's wall keeps the side that stayed (still the first wall), the bend's own the side that moved.
    expect(boxOf(model.walls[0].facesA[0]).x).toEqual([round(start), 100]);
    expect(model.walls[1].feature.getType()).toBe('bend');
    expect(model.bends[0].up).toBe(false);
    expectFlat(model, 100, 60, 6000);
    const top = T + R + (50 - ba / 2);
    // The tab's narrow face at x = 0, as it stands: the moved tip's end, lying flat at the top.
    const sides = object(base).getState('side-faces') as Face[];
    const end = sides.find(face => boxOf(face).x[1] === 0)!;
    const standing = SubShapeLineage.asTheyStand([end], object(base)) as Face[];
    expect(standing).toHaveLength(1);
    expect(boxOf(standing[0])).toEqual({ x: [round(start - R - T), round(start - R)], y: [0, 60], z: [round(top), round(top)] });
    expect(model.solid.getFaces().some(face => face.isSame(standing[0]))).toBe(true);
  });

  it("a face and an edge picked on the moving side before the bend still resolve after it", () => {
    sheetMetal(T);
    const base = basePlate();
    const tip = base.endEdges(0);
    bend(lineOnTop(base, [50, 0], [50, 60]));
    const f = flange(20, tip);
    const scene = render();
    const model = modelOf(scene);
    expect(model.walls).toHaveLength(3);
    expect(model.bends).toHaveLength(2);
    const ba = allowance(90);
    const start = 50 + ba / 2;
    const top = T + R + (50 - ba / 2);
    // The flange grows from the moved tip and bends towards the face its edge is on, which now looks +x: it runs over the part at the top.
    expect(object(f).getError()).toBeNull();
    const flangeWall = model.walls.find(wall => wall.feature === object(f))!;
    const wallBox = boxOf(flangeWall.facesA[0]);
    expect(wallBox.z[0]).toBeGreaterThan(top - T - 1e-6);
    expect(wallBox.x[0]).toBeGreaterThan(start - R - T);
  });

  describe("the options", () => {
    for (const angle of [30, 150]) {
      it(`.angle(${angle}): the bend's angle, the flat pattern unchanged`, () => {
        sheetMetal(T);
        const base = basePlate();
        bend(lineOnTop(base, [30, 0], [30, 60])).angle(angle);
        const scene = render();
        const model = modelOf(scene);
        expect(model.bends[0].angle).toBe(angle);
        expect(volumeOf(model.solid)).toBeCloseTo(foldedVolume(6000, angle, 60), 2);
        expectFlat(model, 100, 60, 6000);
      });
    }

    it(".flip() folds down, away from the face the line is drawn on", () => {
      sheetMetal(T);
      const base = basePlate();
      bend(lineOnTop(base, [30, 0], [30, 60])).flip();
      const scene = render();
      const model = modelOf(scene);
      const box = boxOf(model.solid);
      expect(box.z[0]).toBeLessThan(-20);
      expect(box.z[1]).toBe(T);
      expect(model.bends[0].up).toBe(true);
      expectFlat(model, 100, 60, 6000);
    });

    it(".keep('other') keeps the smaller side and moves the larger", () => {
      sheetMetal(T);
      const base = basePlate();
      bend(lineOnTop(base, [30, 0], [30, 60])).keep('other');
      const scene = render();
      const model = modelOf(scene);
      const ba = allowance(90);
      expect(boxOf(model.walls[0].facesA[0]).x).toEqual([0, round(30 - ba / 2)]);
      expect(boxOf(model.solid).z[1]).toBeCloseTo(T + R + 70 - ba / 2, 4);
      expectFlat(model, 100, 60, 6000);
    });

    for (const [align, from, to] of [['center', -0.5, 0.5], ['start', 0, 1], ['end', -1, 0]] as const) {
      it(`.align('${align}') places the bend's strip on the line`, () => {
        sheetMetal(T);
        const base = basePlate();
        bend(lineOnTop(base, [70, 0], [70, 60])).align(align);
        const scene = render();
        const model = modelOf(scene);
        const ba = allowance(90);
        // The larger side (x < 70) stays; the strip runs from the line towards +x.
        const placement = (object(scene.getAllSceneObjects().find(o => o.getType() === 'bend')) as unknown as Bend).builtPlacements()[0];
        expect(placement.strip[0]).toBeCloseTo(from * ba, 9);
        expect(placement.strip[1]).toBeCloseTo(to * ba, 9);
        expect(boxOf(model.walls[0].facesA[0]).x).toEqual([0, round(70 + from * ba)]);
        expectFlat(model, 100, 60, 6000);
      });
    }
  });


  describe("what the strip and the moving side carry", () => {
    it("a hole inside the strip survives on the bend; the flat pattern shows the original circle", () => {
      sheetMetal(T);
      const base = basePlate();
      // 3 across, inside the 4.56 wide strip.
      sketch("xy", () => { circle([50, 30], 3); });
      extrude(10).symmetric().remove();
      bend(lineOnTop(base, [50, 0], [50, 60]));
      const scene = render();
      const model = modelOf(scene);
      expect(model.walls).toHaveLength(2);
      expect(model.bends).toHaveLength(1);
      expectFlat(model, 100, 60, 6000 - Math.PI * 1.5 * 1.5, 1);
    });

    it("a hole wider than the strip, across both its edges: the flat pattern shows the original circle", () => {
      sheetMetal(T);
      const base = basePlate();
      sketch("xy", () => { circle([50, 30], 6); });
      extrude(10).symmetric().remove();
      bend(lineOnTop(base, [50, 0], [50, 60]));
      const scene = render();
      const model = modelOf(scene);
      expect(model.walls).toHaveLength(2);
      expect(model.bends).toHaveLength(1);
      expectFlat(model, 100, 60, 6000 - Math.PI * 9, 1);
    });

    it("a flange on the moving side moves with it and keeps its record", () => {
      sheetMetal(T);
      const base = basePlate();
      const f = flange(20, base.endEdges(edge().onPlane(plane("yz", 100))));
      bend(lineOnTop(base, [70, 0], [70, 60]));
      const scene = render();
      const model = modelOf(scene);
      expect(model.walls).toHaveLength(3);
      expect(model.bends).toHaveLength(2);
      const flangeWall = model.walls.find(wall => wall.feature === object(f))!;
      // The flange stood up at x = 100; folded with its side, it now lies flat above the part, looking down.
      const box = boxOf(flangeWall.facesA[0]);
      expect(box.z[1] - box.z[0]).toBeLessThan(1e-6);
      expect(box.z[0]).toBeGreaterThan(25);
      const flat = FlatPattern.unfold(model);
      expect(flat.bendLines).toHaveLength(2);
    });
  });

  describe("several lines", () => {
    it("two lines in one statement: three walls, two bends, the flat pattern the plate", () => {
      sheetMetal(T);
      const base = basePlate();
      const [l1, l2] = linesOn(base.endFaces(), [[30, 0], [30, 60]], [[70, 0], [70, 60]]);
      bend([l1, l2]);
      const scene = render();
      const model = modelOf(scene);
      expect(model.walls).toHaveLength(3);
      expect(model.bends).toHaveLength(2);
      expect(model.walls.map(wall => wall.feature.getType())).toEqual(['tab', 'bend', 'bend']);
      expect(model.bends.map(b => b.walls)).toEqual([[0, 1], [0, 2]]);
      // A channel: both sides up.
      expect(boxOf(model.solid).z[1]).toBeGreaterThan(25);
      expectFlat(model, 100, 60, 6000);
    });

    it("two statements in sequence: three walls, the second line drawn on the part as the first left it", () => {
      sheetMetal(T);
      const base = basePlate();
      bend(lineOnTop(base, [30, 0], [30, 60]));
      const [l2] = linesOn(select(face().onPlane("xy", T)), [[70, 0], [70, 60]]);
      bend(l2);
      const scene = render();
      const model = modelOf(scene);
      expect(model.walls).toHaveLength(3);
      expect(model.bends).toHaveLength(2);
      expectFlat(model, 100, 60, 6000);
    });

    it("two statements on lines of one sketch drawn before both: the second finds the face the first reshaped; one ear up, one flipped down", () => {
      sheetMetal(T);
      const base = tab(sketch("xy", () => {
        polygon([[0, 0], [100, 0], [100, 60], [90, 60], [90, 80], [70, 80], [70, 60], [30, 60], [30, 80], [10, 80], [10, 60], [0, 60]]);
      }));
      const [l1, l2] = linesOn(base.endFaces(), [[10, 60], [30, 60]], [[70, 60], [90, 60]]);
      bend(l1).angle(45).align("start");
      bend(l2).angle(45).flip().align("start");
      const scene = render();
      const model = modelOf(scene);
      expect(model.walls).toHaveLength(3);
      expect(model.bends).toHaveLength(2);
      const box = boxOf(model.solid);
      expect(box.z[1]).toBeGreaterThan(10);
      expect(box.z[0]).toBeLessThan(-10);
      expectFlat(model, 100, 80, 6000 + 2 * 400);
    });

    it("a line drawn before a bend on the side that bend moved is no longer on the part", () => {
      sheetMetal(T);
      const base = basePlate();
      const [l1, l2] = linesOn(base.endFaces(), [[30, 0], [30, 60]], [[70, 0], [70, 60]]);
      bend(l1).keep("other");
      bend(l2);
      const scene = render();
      expect(errorsOf(scene)).toEqual([
        "bend: bend: the face its line was drawn on is no longer in the part.\nHint: Draw the sketch after the features that change that face.",
      ]);
    });

    it("a tab with two ears: a line across each ear's root folds both up", () => {
      sheetMetal(T);
      const base = tab(sketch("xy", () => {
        polygon([[0, 0], [100, 0], [100, 60], [90, 60], [90, 80], [70, 80], [70, 60], [30, 60], [30, 80], [10, 80], [10, 60], [0, 60]]);
      }));
      const [l1, l2] = linesOn(base.endFaces(), [[10, 65], [30, 65]], [[70, 65], [90, 65]]);
      bend([l1, l2]);
      const scene = render();
      const model = modelOf(scene);
      expect(model.walls).toHaveLength(3);
      expect(model.bends).toHaveLength(2);
      expect(boxOf(model.solid).z[1]).toBeGreaterThan(10);
      expectFlat(model, 100, 80, 6000 + 2 * 400);
    });

    it("a straight edge of a curve lying on the wall — a plane's cut through it — is a bend line too", () => {
      sheetMetal(T);
      const base = basePlate();
      const cut = (intersect as Chain)(base.endFaces(), plane("yz", { offset: 30 }));
      bend(cut);
      const model = modelOf(render());
      expect(model.walls).toHaveLength(2);
      expect(model.bends).toHaveLength(1);
      const ba = allowance(90);
      expect(boxOf(model.walls[0].facesA[0]).x).toEqual([round(30 + ba / 2), 100]);
      expectFlat(model, 100, 60, 6000);
    });

    it("lines on the ears' root itself: .align('start') puts each bend in its ear; centred, half of it would be in the base", () => {
      const ears = () => tab(sketch("xy", () => {
        polygon([[0, 0], [100, 0], [100, 60], [90, 60], [90, 80], [70, 80], [70, 60], [30, 60], [30, 80], [10, 80], [10, 60], [0, 60]]);
      }));
      sheetMetal(T);
      const base = ears();
      const [l1, l2] = linesOn(base.endFaces(), [[10, 60], [30, 60]], [[70, 60], [90, 60]]);
      bend([l1, l2]).align("start");
      const model = modelOf(render());
      expect(model.walls).toHaveLength(3);
      expect(model.bends).toHaveLength(2);
      // Each bend starts on the root and rises from there: the base keeps its 100 × 60.
      expect(boxOf(model.walls[0].facesA[0])).toMatchObject({ x: [0, 100], y: [0, 60] });
      expectFlat(model, 100, 80, 6000 + 2 * 400);

      getSceneManager().startScene();
      getSceneManager().setCurrentFile("");
      sheetMetal(T);
      const again = ears();
      const [c1] = linesOn(again.endFaces(), [[10, 60], [30, 60]]);
      const centred = bend(c1);
      render();
      // Refused, naming the alignment that fits, with no other hint.
      expect(object(centred).getError()).toBe('There is not enough flat material around the line for this bend (needs 4.555 mm): use .align("start").');
    });

    it("a diagonal line: a valid part, the flat pattern the plate", () => {
      sheetMetal(T);
      const base = basePlate();
      bend(lineOnTop(base, [20, 0], [60, 60]));
      const scene = render();
      const model = modelOf(scene);
      expect(model.walls).toHaveLength(2);
      expect(model.bends).toHaveLength(1);
      expectFlat(model, 100, 60, 6000);
    });
  });

  describe("refusals", () => {
    const errorOf = (scene: Scene) => scene.getAllSceneObjects().find(o => o.getType() === 'bend')!.getError();

    it("a line drawn on a plane, not on a wall's face", () => {
      sheetMetal(T);
      basePlate();
      let l: Chain;
      sketch("xy", () => { l = line([50, 0], [50, 60]); });
      bend(l);
      expect(errorOf(render())).toContain("Draw the bend line on a flat wall.");
    });

    it("a line that does not cross the wall, even carried on", () => {
      sheetMetal(T);
      const base = basePlate();
      bend(lineOnTop(base, [0, 80], [100, 80]));
      expect(errorOf(render())).toContain("The bend line must cross the wall from edge to edge.");
    });

    it("a straight edge of the part: it lies on its wall's outline, so it does not cross the wall", () => {
      sheetMetal(T);
      const base = basePlate();
      const b = bend(base.endEdges(edge().onPlane("yz")));
      render();
      expect(object(b).getError()).toContain("The bend line must cross the wall from edge to edge.");
    });

    it("a line too near the edge for its bend: the strip leaves the wall centred and at the start; at the end it fits, and the message says so", () => {
      sheetMetal(T);
      const base = basePlate();
      bend(lineOnTop(base, [1, 0], [1, 60]));
      expect(errorOf(render())).toBe(`There is not enough flat material around the line for this bend (needs ${Math.round(allowance(90) * 1000) / 1000} mm): use .align("end").`);
    });

    it("a line whose strip runs into a flange's bend, centred: the end alignment keeps it on the wall, and the message names it", () => {
      sheetMetal(T);
      const base = basePlate();
      flange(20, base.endEdges(edge().onPlane(plane("yz", 100))));
      bend(lineOnTop(base, [95, 0], [95, 60]));
      expect(errorOf(render())).toBe('There is not enough flat material around the line for this bend (needs 4.555 mm): use .align("end").');
    });

    it("a wall too narrow for the bend at any alignment: the message says what it needs and how to make room, naming none", () => {
      sheetMetal(T);
      const base = tab(sketch("xy", () => { polygon([[0, 0], [4, 0], [4, 60], [0, 60]]); }));
      bend(lineOnTop(base, [2, 0], [2, 60]));
      expect(errorOf(render())).toBe(
        "There is not enough flat material around the line for this bend (needs 4.555 mm).\n"
        + "Hint: Move the line away from the edge or the bend next to it, or use a smaller radius.",
      );
    });

    it("a line running into a flange's bend", () => {
      sheetMetal(T);
      const base = basePlate();
      flange(20, base.endEdges(edge().onPlane(plane("xz", 0))));
      bend(lineOnTop(base, [50, 0], [50, 60]));
      expect(errorOf(render())).toContain("A bend line must stay on one wall.");
    });

    it("a folded side that runs into the part", () => {
      sheetMetal(T);
      const base = basePlate();
      flange(40, base.endEdges(edge().onPlane(plane("yz", 0))));
      bend(lineOnTop(base, [40, 0], [40, 60])).angle(150);
      expect(errorOf(render())).toContain("The folded side runs into the part.");
    });
  });

  describe("repeats", () => {
    it("repeat('linear') of a bend folds the plate again where the moved line lands", () => {
      sheetMetal(T);
      const base = basePlate();
      const b = bend(lineOnTop(base, [30, 0], [30, 60]));
      (repeat as Chain)("linear", "x", { count: 2, offset: 40 }, b);
      const scene = render();
      const model = modelOf(scene);
      expect(model.walls).toHaveLength(3);
      expect(model.bends).toHaveLength(2);
      // The copy's line lands at x = 70, where the larger side is the one with the first bend: the side past 70 rises.
      expect(new Set(model.bends.map(one => one.feature)).size).toBe(2);
      const ba = allowance(90);
      expect(boxOf(model.walls[0].facesA[0]).x).toEqual([round(30 + ba / 2), round(70 - ba / 2)]);
      expectFlat(model, 100, 60, 6000);
    });
  });

  describe("the accessors", () => {
    it("bendFaces() are the bend's two faces; movedFaces() the skin of the side that moved", () => {
      sheetMetal(T);
      const base = basePlate();
      const b = bend(lineOnTop(base, [30, 0], [30, 60]));
      // The flat pattern with a moved face on the bench: the moved wall stays fixed.
      flatPattern(b.movedFaces(0));
      const scene = render();
      const model = modelOf(scene);
      const bendFaces = object(b).getState('bend-faces') as Face[];
      expect(bendFaces).toHaveLength(2);
      expect(bendFaces.every(face => [...model.bends[0].facesA, ...model.bends[0].facesB].some(own => own.isSame(face)))).toBe(true);
      const moved = object(b).getState(Bend.MOVED_KEY) as Face[];
      const movedWall = model.walls[1];
      expect(moved).toHaveLength(2);
      expect(moved.every(face => [...movedWall.facesA, ...movedWall.facesB].some(own => own.isSame(face)))).toBe(true);
      const [entry] = FlatPatterns.of(scene);
      expect(entry.error).toBeNull();
      expect(entry.pattern!.fixedWall).toBe(1);
    });
  });

  describe("the preview", () => {
    const request = (lines: BendGhostRequest['lines'], over: Partial<BendGhostRequest> = {}): BendGhostRequest => ({
      feature: 'bend', lines, angle: 90, flip: false, keep: 'larger', align: 'center', radius: null, kFactor: null, ...over,
    });
    const FILE = "bend-preview.fluid.js";
    let at = 0;
    /** The line as the dialog's row names it: by its own statement. */
    function lineRef(scene: Scene, line: Chain): BendGhostRequest['lines'][number] {
      at += 1;
      locatedIn(FILE, line, at);
      return { kind: 'statement', filePath: FILE, line: at };
    }

    it("is the bend and the side that moved, folded as the build folds them, with the line for the dialog's glyph", () => {
      sheetMetal(T);
      const base = basePlate();
      const l = lineOnTop(base, [30, 0], [30, 60]);
      const scene = render();
      const ghost = buildFeatureGhost(scene, request([lineRef(scene, l)]), DEFAULT_MESH_CONFIG);
      expect(ghost.ok).toBe(true);
      if (!ghost.ok) return;
      const ba = allowance(90);
      const box = ghostBox(ghost);
      // The smaller side (x < 30) rises from the bend, the inside face 2 short of where the bend starts.
      expect(box.z[1]).toBeCloseTo(T + R + 30 - ba / 2, 4);
      expect(box.x[0]).toBeCloseTo(30 + ba / 2 - R - T, 4);
      expect(box.x[1]).toBeLessThan(30 + ba / 2 + 1);
      expect(ghost.derived).toMatchObject({ lineCount: 1, middleX: 30, middleY: 30, middleZ: T, fixedX: 1, normalZ: 1, length: 60 });
      // A preview builds nothing into the model.
      expect(modelOf(scene).walls).toHaveLength(1);
    });

    it("shows every line's fold: both ears of a tab, each risen from its root", () => {
      sheetMetal(T);
      const base = tab(sketch("xy", () => {
        polygon([[0, 0], [100, 0], [100, 60], [90, 60], [90, 80], [70, 80], [70, 60], [30, 60], [30, 80], [10, 80], [10, 60], [0, 60]]);
      }));
      const [l1, l2] = linesOn(base.endFaces(), [[10, 60], [30, 60]], [[70, 60], [90, 60]]);
      const scene = render();
      const ghost = buildFeatureGhost(scene, request([lineRef(scene, l1), lineRef(scene, l2)], { align: 'start' }), DEFAULT_MESH_CONFIG);
      expect(ghost.ok).toBe(true);
      if (!ghost.ok) return;
      // Both ears stand up: the preview runs from the left ear to the right one, and rises.
      const box = ghostBox(ghost);
      expect(box.x[0]).toBeCloseTo(10, 4);
      expect(box.x[1]).toBeCloseTo(90, 4);
      expect(box.z[1]).toBeGreaterThan(15);
      expect(ghost.derived).toMatchObject({ lineCount: 2, 'line0.middleX': 20, 'line1.middleX': 80, fixedY: -1 });
    });

    it("follows keep, and refuses what the build refuses in its words", () => {
      sheetMetal(T);
      const base = basePlate();
      const l = lineOnTop(base, [30, 0], [30, 60]);
      const near = lineOnTop(base, [1, 0], [1, 60]);
      const scene = render();
      const kept = buildFeatureGhost(scene, request([lineRef(scene, l)], { keep: 'other' }), DEFAULT_MESH_CONFIG);
      expect(kept.ok).toBe(true);
      if (kept.ok) {
        expect(kept.derived).toMatchObject({ fixedX: -1 });
        expect(ghostBox(kept).z[1]).toBeGreaterThan(60);
      }
      const refused = buildFeatureGhost(scene, request([lineRef(scene, near)]), DEFAULT_MESH_CONFIG);
      expect(refused).toMatchObject({ ok: false, surface: true });
      // The dialog's words: the alignment as its tab reads.
      expect((refused as { reason: string }).reason).toBe("There is not enough flat material around the line for this bend (needs 4.555 mm): use alignment End.");
    });

    it("names the alignment that fits for each line as the dialog reads it: Start at an ear's root", () => {
      sheetMetal(T);
      const base = tab(sketch("xy", () => {
        polygon([[0, 0], [100, 0], [100, 60], [90, 60], [90, 80], [70, 80], [70, 60], [30, 60], [30, 80], [10, 80], [10, 60], [0, 60]]);
      }));
      const [l1, l2] = linesOn(base.endFaces(), [[10, 60], [30, 60]], [[70, 60], [90, 60]]);
      const scene = render();
      const centred = buildFeatureGhost(scene, request([lineRef(scene, l1), lineRef(scene, l2)]), DEFAULT_MESH_CONFIG);
      expect(centred).toMatchObject({ ok: false, surface: true, reason: "There is not enough flat material around the line for this bend (needs 4.555 mm): use alignment Start." });
      const atEnd = buildFeatureGhost(scene, request([lineRef(scene, l1)], { align: 'end' }), DEFAULT_MESH_CONFIG);
      expect(atEnd).toMatchObject({ ok: false, reason: "There is not enough flat material around the line for this bend (needs 4.555 mm): use alignment Start." });
    });
  });

  describe("the statement", () => {
    it("is a known feature type with its own variable hint", () => {
      expect(SceneTypes.ENGINE.has('bend')).toBe(true);
      expect(nameHintFor('bend')).toBe('bd');
    });

    it("carries every option through copy, compare, serialize and dependencies", () => {
      sheetMetal(T);
      const base = basePlate();
      const l = object(lineOnTop(base, [30, 0], [30, 60]));
      const rules = new SheetMetalRules(3);
      const lookup = () => RulesLookup.capture({ getLastStatement: () => null } as never);
      expectOptionsCarried(() => new Bend(lookup(), [l]), {
        angle: b => { b.angle(45); },
        flip: b => { b.flip(); },
        keep: b => { b.keep('other'); },
        align: b => { b.align('start'); },
        radius: b => { b.radius(1); },
        kFactor: b => { b.kFactor(0.3); },
        rules: b => { b.rules(rules); },
      });
    });

    it("lists its lines and its rules among what it depends on", () => {
      const sm = sheetMetal(T);
      const base = basePlate();
      const l = lineOnTop(base, [30, 0], [30, 60]);
      const b = object(bend(l));
      expect(b.getDependencies()).toContain(object(l));
      expect(b.getDependencies()).toContain(object(sm));
    });

    it("refuses an angle, a radius or a K-factor out of range, and unknown keep and align values", () => {
      for (const [set, message] of [
        [(b: Chain) => b.angle(180), "bend: the angle must be more than 0° and less than 180°; got 180."],
        [(b: Chain) => b.radius(0), "bend: the bend radius must be greater than 0; got 0."],
        [(b: Chain) => b.kFactor(2), "bend: the K-factor must be between 0 and 1; got 2."],
        [(b: Chain) => b.keep('smaller'), 'bend: "smaller" is not a side to keep.'],
        [(b: Chain) => b.align('middle'), 'bend: "middle" is not an alignment.'],
      ] as const) {
        getSceneManager().startScene();
        getSceneManager().setCurrentFile("");
        sheetMetal(T);
        const base = basePlate();
        set(bend(lineOnTop(base, [30, 0], [30, 60])));
        const scene = render();
        expect(scene.getAllSceneObjects().find(o => o.getType() === 'bend')!.getError()).toContain(message);
      }
    });

    it("names its lines for the edit dialog: the sketch line by its own statement, one slot per line", () => {
      const FILE = "bend-sources.fluid.js";
      sheetMetal(T);
      const base = basePlate();
      const l = locatedIn(FILE, lineOnTop(base, [30, 0], [30, 60]), 5);
      const b = locatedIn(FILE, bend(l), 7);
      const scene = render();
      const index = scene.getAllSceneObjects().indexOf(object(b));
      const result = resolveFeatureSources(scene, { index, type: "bend", line: 7, column: 0 });
      expect(result).toEqual({ ok: true, feature: "bend", lines: [{ kind: "sketch", filePath: FILE, line: 5, column: 0 }] });
    });
  });
});
