import { describe, it, expect, afterAll } from "vitest";
import { setupOC, render } from "../../setup.js";
import { getSceneManager } from "../../../scene-manager.js";
import sheetMetal from "../../../core/sheet-metal/sheet-metal.js";
import tab from "../../../core/sheet-metal/tab.js";
import flange from "../../../core/sheet-metal/flange.js";
import contourFlange from "../../../core/sheet-metal/contour-flange.js";
import sketch from "../../../core/sketch.js";
import extrude from "../../../core/extrude.js";
import hole from "../../../core/hole.js";
import plane from "../../../core/plane.js";
import repeat from "../../../core/repeat.js";
import { arc, circle, line } from "../../../core/2d/index.js";
import { coincident, fix } from "../../../core/constraints/index.js";
import type { Edge } from "../../../common/edge.js";
import type { Face } from "../../../common/face.js";
import type { Solid } from "../../../common/solid.js";
import type { SceneObject } from "../../../common/scene-object.js";
import type { Scene } from "../../../rendering/scene.js";
import { Matrix4 } from "../../../math/matrix4.js";
import { Point } from "../../../math/point.js";
import { getOC } from "../../../oc/init.js";
import { BooleanBuilders } from "../../../oc/boolean-builders.js";
import { FaceOps } from "../../../oc/face-ops.js";
import { FaceQuery } from "../../../oc/face-query.js";
import { ShapeOps } from "../../../oc/shape-ops.js";
import { ShapeProps } from "../../../oc/props.js";
import { BendMath } from "../../../oc/sheet-metal/bend-math.js";
import { FlatPattern, FlatPatternError, type FlatPatternOptions } from "../../../oc/sheet-metal/flat-pattern.js";
import { SheetModel } from "../../../features/sheet-metal/sheet-model.js";
import { testL, testRect } from "../../helpers/profiles.js";
import { SheetFixtures, sheetFixture, type SheetFixture } from "../../helpers/sheet-metal-fixtures.js";

type Chain = any;
const object = (value: unknown) => value as SceneObject;
const round = (value: number) => Math.round(value * 1e6) / 1e6 + 0;
const rad = (degrees: number) => degrees * Math.PI / 180;

const T = 2;
const R = 2;
const K = 0.45;

/** The developed length of a bend: BendMath's allowance, angle(rad) × (r + k·t). */
const allowance = (angle: number, radius = R, kFactor = K) => BendMath.allowance(angle, radius, kFactor, T);
/** Where the flat's area × t departs from the volume over one bend L long: its strip is θ·L·(r + k·t), its section θ·t·(r + t/2). */
const stretch = (angle: number, length: number, kFactor = K) => rad(angle) * length * T * T * (kFactor - 0.5);
/**
 * A wall end mitred through the thickness, the wall bent up by `angle`: the
 * skin outside the corner reaches t·sin(angle) past the inside one. The flat
 * keeps what both skins have, the inside length, so the wedge between them —
 * a triangle t by t·sin(angle) in section, `height` long — is in the volume
 * and not in the flat.
 */
const mitreEnd = (height: number, angle = 90) => height * T * T * Math.sin(rad(angle)) / 2;
/** The radius a bend is developed at: its neutral layer's. */
const NEUTRAL = R + K * T;
/** ∫ ρ² dρ through the thickness of a bend: what a mitre cut across the bend takes of its volume per unit of sin or cos swept. */
const BEND_WEDGE = ((R + T) ** 3 - R ** 3) / 3;
/** Along a mitred edge, each side stops half the rules' gap (0.1) short of the corner's bisector: √2 times that along the edge. */
const MITRE_GAP = 0.05 * Math.SQRT2;

function solidsOf(scene: Scene): Solid[] {
  return scene.getAllSceneObjects()
    .filter(o => !o.isContainer())
    .flatMap(o => o.getShapes())
    .filter(shape => shape.isSolid()) as Solid[];
}

function errorsOf(scene: Scene): string[] {
  return scene.getAllSceneObjects().flatMap(o => o.getError() ? [`${o.getType()}: ${o.getError()}`] : []);
}

/** The sheet models of the scene's solids, in the scene's order. */
function modelsOf(scene: Scene): SheetModel[] {
  expect(errorsOf(scene)).toEqual([]);
  return solidsOf(scene).map(solid => {
    const answer = SheetModel.of(solid, scene);
    if (SheetModel.isFailure(answer)) {
      throw new Error(`no sheet model: ${answer.message}`);
    }
    return answer;
  });
}

/** The scene's one sheet metal part, unfolded (cached). */
function unfold(scene: Scene, options: Omit<FlatPatternOptions, 'scene'> = {}): { model: SheetModel; pattern: FlatPattern } {
  const models = modelsOf(scene);
  expect(models).toHaveLength(1);
  return { model: models[0], pattern: FlatPattern.of(models[0], { ...options, scene }) };
}

/** The refusal the part gives. */
function refusalOf(model: SheetModel, options: FlatPatternOptions = {}): FlatPatternError {
  try {
    FlatPattern.unfold(model, options).dispose();
  } catch (error) {
    if (error instanceof FlatPatternError) {
      return error;
    }
    throw error;
  }
  throw new Error("expected the part to be refused");
}

function fresh() {
  getSceneManager().startScene();
  getSceneManager().setCurrentFile("");
}

const volumeOf = (model: SheetModel) => ShapeProps.getProperties(model.solid.getShape()).volumeMm3;
const areaOf = (pattern: FlatPattern) => pattern.faces.reduce((sum, face) => sum + ShapeProps.surfaceArea(face.getShape()), 0);
const holesOf = (pattern: FlatPattern) => pattern.faces.map(face => face.getHoleWires().length);

/** Flat area × thickness less the part's volume: what the skin and the bends' stretch add. */
const excessOf = (pattern: FlatPattern, model: SheetModel) => areaOf(pattern) * pattern.thickness - volumeOf(model);

/** `[min, max]` of an edge's or a face's geometry along each world axis. */
function boxOf(shape: Edge | Face) {
  const box = ShapeOps.getExactBoundingBox(shape.getShape());
  return {
    x: [round(box.minX), round(box.maxX)],
    y: [round(box.minY), round(box.maxY)],
    z: [round(box.minZ), round(box.maxZ)],
  };
}

const lengthOf = (edge: Edge) => round(edge.getFirstPoint().distanceTo(edge.getLastPoint()));

function isValid(face: Face): boolean {
  const check = new (getOC().BRepCheck_Analyzer)(face.getShape(), true, false);
  try {
    return check.IsValid();
  } finally {
    check.delete();
  }
}

/** The outline's length: every edge of every face, holes included. */
function perimeterOf(pattern: FlatPattern): number {
  return pattern.faces.reduce((sum, face) => sum + face.getEdges().reduce((edges, edge) => edges + ShapeProps.measure(edge).length!, 0), 0);
}

/** Whether `point` (world) lies in the flat. */
const inFlat = (pattern: FlatPattern, point: [number, number, number]) =>
  pattern.faces.some(face => FaceOps.isPointInsideFace(new Point(...point), face));

/** The checks every unfolding gets: one valid face per sheet, and the plane the fixed face is on. */
function expectSound(pattern: FlatPattern, faces = 1) {
  expect(pattern.faces).toHaveLength(faces);
  expect(pattern.faces.every(isValid)).toBe(true);
  for (const face of pattern.faces) {
    const facePlane = FaceOps.getPlane(face);
    expect(facePlane.normal.dot(pattern.plane.normal)).toBeCloseTo(1, 9);
    expect(pattern.plane.distanceToPoint(facePlane.origin)).toBeCloseTo(0, 9);
  }
  expect(pattern.bendExtents).toHaveLength(2 * pattern.bendLines.length);
  expect(pattern.cuts).toEqual([]);
}

/** A comparable account of a pattern, rounded: what "the same result" means. */
function described(pattern: FlatPattern) {
  return {
    faces: pattern.faces.length,
    holes: holesOf(pattern),
    size: [round(pattern.size.width), round(pattern.size.height)],
    area: round(areaOf(pattern)),
    normal: pattern.plane.normal.toArray().map(round),
    x: pattern.plane.xDirection.toArray().map(round),
    lines: pattern.bendLines.map(bendLine => ({ ...bendLine, edge: boxOf(bendLine.edge) })),
    extents: pattern.bendExtents.map(boxOf),
    placements: [...pattern.placements].map(([id, placement]) => [id, placement.elements.map(round)]),
    fixed: [pattern.fixedWall, pattern.side],
  };
}

/** `first` less `second`, as area: both are faces in one plane. */
function areaOutside(first: Face[], second: Face[]): number {
  const oc = getOC();
  const a = ShapeOps.makeCompoundRaw(first.map(face => face.getShape()));
  const b = ShapeOps.makeCompoundRaw(second.map(face => face.getShape()));
  const progress = new oc.Message_ProgressRange();
  const cut = new oc.BRepAlgoAPI_Cut(a, b, progress);
  try {
    const left = cut.Shape();
    try {
      return ShapeProps.surfaceArea(left);
    } finally {
      left.delete();
    }
  } finally {
    BooleanBuilders.release(cut);
    progress.delete();
    b.delete();
    a.delete();
  }
}

/**
 * The same flat from either side: `other`, made with the other face of the
 * fixed wall on the bench, lies one thickness from `pattern` and covers
 * exactly the same material — the same area and size, nothing of either
 * outside the other.
 */
function expectSameFlat(pattern: FlatPattern, other: FlatPattern) {
  expect(areaOf(other)).toBeCloseTo(areaOf(pattern), 6);
  expect(other.size.width).toBeCloseTo(pattern.size.width, 6);
  expect(other.size.height).toBeCloseTo(pattern.size.height, 6);
  expect(holesOf(other)).toEqual(holesOf(pattern));
  expect(other.plane.normal.dot(pattern.plane.normal)).toBeCloseTo(-1, 9);
  const offset = pattern.plane.normal.multiply(other.plane.origin.vectorTo(pattern.plane.origin).dot(pattern.plane.normal));
  const moved = other.faces.map(face => ShapeOps.transform(face, Matrix4.fromTranslationVector(offset)) as Face);
  try {
    expect(areaOutside(pattern.faces, moved)).toBeLessThan(1e-6);
    expect(areaOutside(moved, pattern.faces)).toBeLessThan(1e-6);
  } finally {
    moved.forEach(face => face.dispose());
  }
}

/** `model` as a pocket taking the whole of side B would leave it: every wall and bend with its side A only. */
function oneSided(model: SheetModel): SheetModel {
  return Object.assign(Object.create(Object.getPrototypeOf(model)), model, {
    walls: model.walls.map(wall => ({ ...wall, facesB: [] })),
    bends: model.bends.map(bend => ({ ...bend, facesB: [] })),
  }) as SheetModel;
}

/** A 100 × 60 tab on XY, 2 thick, bottom (side A) at z = 0. Its top edges endEdges(0..3): x = 0, y = 0, x = 100, y = 60. */
function basePlate(width = 100, depth = 60): Chain {
  return tab(sketch("xy", () => { testRect(width, depth); }));
}
const topShort = (base: Chain) => base.endEdges(0);
const topLong = (base: Chain) => base.endEdges(1);

function polygonPlate(points: [number, number][]): Chain {
  const s = sketch("xy", () => {
    const lines = points.map((p, i) => line(p, points[(i + 1) % points.length]));
    lines.forEach((l, i) => coincident(l.end(), lines[(i + 1) % lines.length].start()));
    fix(lines[0].start(), points[0]);
  });
  return tab(s);
}

/** An L for the top long edge, on the side plane x = 0: 30 up from the edge, then 20 out (−y). */
function edgeL() {
  return sketch(plane("yz", 0), () => {
    line([0, 2], [0, 32]);
    line([0, 32], [-20, 32]);
  });
}

describe("FlatPattern", () => {
  setupOC();
  afterAll(() => FlatPattern.clearCache());

  describe("the step 03 fixtures", () => {
    it("a flat plate: the plate itself, no bend line", () => {
      sheetMetal(2);
      SheetFixtures.plate(100, 60);
      const { model, pattern } = unfold(render());
      expectSound(pattern);
      expect(pattern.size).toEqual({ width: 100, height: 60 });
      expect(pattern.bendLines).toEqual([]);
      expect(boxOf(pattern.faces[0])).toEqual({ x: [0, 100], y: [0, 60], z: [2, 2] });
      expect(pattern.fixedWall).toBe(0);
      expect(pattern.side).toBe('a');
      expect(pattern.thickness).toBe(T);
      expect(excessOf(pattern, model)).toBeCloseTo(0, 6);
    });

    it("an L 50 / 30 (outside), t = r = 2, k = 0.45: 50 + 30 − 3.445 = 76.555, one bend line in the strip's middle, up", () => {
      sheetMetal(2);
      // Flat runs 50 − 4 and 30 − 4: the drawing's outside sizes less the setback.
      const setback = BendMath.setback(90, R, T);
      SheetFixtures.L(50 - setback, 30 - setback, 40);
      const { model, pattern } = unfold(render());
      expectSound(pattern);
      const width = BendMath.flatLength(50, 30, 90, R, K, T);
      expect(width).toBeCloseTo(50 + 30 - 3.445, 3);
      expect(pattern.size.width).toBeCloseTo(width, 9);
      expect(pattern.size.height).toBeCloseTo(40, 9);
      // The base stays where it is (x 0..46, side A up at z = 2); the bend line is half the allowance past it.
      expect(pattern.bendLines).toHaveLength(1);
      const [bendLine] = pattern.bendLines;
      expect(boxOf(bendLine.edge)).toEqual({ x: Array(2).fill(round(46 + allowance(90) / 2)), y: [0, 40], z: [2, 2] });
      expect(bendLine).toMatchObject({ bendId: 0, angle: 90, up: true, radius: R, kFactor: K });
      expect(bendLine.allowance).toBeCloseTo(allowance(90), 12);
      expect(pattern.bendExtents.map(boxOf)).toEqual([
        { x: [46, 46], y: [0, 40], z: [2, 2] },
        { x: Array(2).fill(round(46 + allowance(90))), y: [0, 40], z: [2, 2] },
      ]);
      expect(excessOf(pattern, model)).toBeCloseTo(stretch(90, 40), 6);
    });

    it("the same L with its bend recorded at k = 0.3: the width changes by the difference in allowance", () => {
      sheetMetal(2);
      SheetFixtures.L(46, 26, 40);
      const at45 = unfold(render()).pattern.size.width;
      fresh();
      sheetMetal(2);
      (SheetFixtures.L(46, 26, 40) as SheetFixture).kFactor(0.3);
      const { model, pattern } = unfold(render());
      expect(model.bends[0].kFactor).toBe(0.3);
      expect(pattern.size.width).toBeCloseTo(46 + 26 + allowance(90, R, 0.3), 9);
      expect(pattern.size.width - at45).toBeCloseTo(allowance(90, R, 0.3) - allowance(90, R, K), 9);
      expect(pattern.bendLines[0].kFactor).toBe(0.3);
      expect(excessOf(pattern, model)).toBeCloseTo(stretch(90, 40, 0.3), 6);
    });

    it("a U: the runs and two allowances; both bends up", () => {
      sheetMetal(2);
      SheetFixtures.U(20, 50, 40);
      const { model, pattern } = unfold(render());
      expectSound(pattern);
      expect(pattern.size.width).toBeCloseTo(20 + 50 + 20 + 2 * allowance(90), 9);
      expect(pattern.size.height).toBeCloseTo(40, 9);
      expect(pattern.bendLines.map(bendLine => bendLine.up)).toEqual([true, true]);
      expect(pattern.bendLines.map(bendLine => boxOf(bendLine.edge).x[0])).toEqual([
        round(20 + allowance(90) / 2),
        round(20 + allowance(90) + 50 + allowance(90) / 2),
      ]);
      expect(excessOf(pattern, model)).toBeCloseTo(2 * stretch(90, 40), 6);
    });

    it("a Z: the runs and two allowances; up, then down", () => {
      sheetMetal(2);
      SheetFixtures.Z(40, 20, 30, 50);
      const { model, pattern } = unfold(render());
      expectSound(pattern);
      expect(pattern.size.width).toBeCloseTo(40 + 20 + 30 + 2 * allowance(90), 9);
      expect(pattern.size.height).toBeCloseTo(50, 9);
      expect(pattern.bendLines.map(bendLine => bendLine.up)).toEqual([true, false]);
      expect(excessOf(pattern, model)).toBeCloseTo(2 * stretch(90, 50), 6);
    });

    for (const angle of [60, 135]) {
      it(`a ${angle}° bend: 30 + 20 + its allowance`, () => {
        sheetMetal(2);
        sheetFixture([{ wall: 30 }, { bend: angle }, { wall: 20 }], 40);
        const { model, pattern } = unfold(render());
        expectSound(pattern);
        expect(pattern.size.width).toBeCloseTo(30 + 20 + allowance(angle), 9);
        expect(pattern.size.height).toBeCloseTo(40, 9);
        expect(pattern.bendLines.map(bendLine => [bendLine.angle, bendLine.up])).toEqual([[angle, true]]);
        expect(boxOf(pattern.bendLines[0].edge).x).toEqual(Array(2).fill(round(30 + allowance(angle) / 2)));
        expect(excessOf(pattern, model)).toBeCloseTo(stretch(angle, 40), 6);
      });
    }

    it("a rolled half tube (one bend, no wall): π × the neutral radius across, no bend line", () => {
      sheetMetal(2);
      sheetFixture([{ bend: 180 }], 40);
      const { model, pattern } = unfold(render());
      expect(model.walls).toEqual([]);
      expectSound(pattern);
      // The 40 edge is the longest: it lies along x.
      expect(pattern.size.width).toBeCloseTo(40, 9);
      expect(pattern.size.height).toBeCloseTo(Math.PI * (R + K * T), 9);
      expect(pattern.bendLines).toEqual([]);
      expect(pattern.bendExtents).toEqual([]);
      expect(pattern.fixedWall).toBeNull();
      expect(pattern.placements.size).toBe(0);
      expect(excessOf(pattern, model)).toBeCloseTo(stretch(180, 40), 6);
    });

    it("a rolled end (a bend joining one wall): developed, its line and tangent lines drawn as a fold's", () => {
      sheetMetal(2);
      SheetFixtures.rolled(30, 90, 40);
      const { model, pattern } = unfold(render());
      expectSound(pattern);
      expect(Math.max(pattern.size.width, pattern.size.height)).toBeCloseTo(40, 9);
      expect(Math.min(pattern.size.width, pattern.size.height)).toBeCloseTo(30 + allowance(90), 9);
      // The wall stays at x 0..30; the roll's strip runs on to 30 + its allowance, the outline's edge.
      // Its line is half the allowance past the wall, as an L's; its start line, where the rolling begins, at 30.
      expect(pattern.bendLines).toHaveLength(1);
      const [bendLine] = pattern.bendLines;
      expect(boxOf(bendLine.edge)).toMatchObject({ x: Array(2).fill(round(30 + allowance(90) / 2)), y: [0, 40] });
      expect(bendLine).toMatchObject({ bendId: 0, angle: 90, up: true, radius: R, kFactor: K });
      expect(bendLine.allowance).toBeCloseTo(allowance(90), 12);
      expect(pattern.bendExtents.map(boxOf).map(box => [box.x, box.y])).toEqual([
        [[30, 30], [0, 40]],
        [Array(2).fill(round(30 + allowance(90))), [0, 40]],
      ]);
      expect(excessOf(pattern, model)).toBeCloseTo(stretch(90, 40), 6);
    });

    it("a hole on a wall: one hole, the area less the hole's", () => {
      sheetMetal(2);
      SheetFixtures.L(46, 26, 40);
      sketch("xy", () => { circle([20, 20], 10); });
      extrude(20).symmetric().remove();
      const { model, pattern } = unfold(render());
      expectSound(pattern);
      expect(holesOf(pattern)).toEqual([1]);
      expect(pattern.size.width).toBeCloseTo(46 + 26 + allowance(90), 9);
      expect(areaOf(pattern)).toBeCloseTo((46 + 26 + allowance(90)) * 40 - Math.PI * 25, 6);
      expect(excessOf(pattern, model)).toBeCloseTo(stretch(90, 40), 6);
    });

    it("a hole across the bend: as wide along the bend as the hole, across it 6 + the allowance + 6", () => {
      sheetMetal(2);
      SheetFixtures.L(46, 26, 40);
      // A box x 40..60, y 15..25, z −10..10: 6 off the base (x 40..46), the whole bend, and the leg up to z = 10 (6 past the bend).
      sketch("xy", () => { testRect(20, 10, { at: [40, 15] }); });
      extrude(20).symmetric().remove();
      const { model, pattern } = unfold(render());
      expectSound(pattern);
      expect(holesOf(pattern)).toEqual([1]);
      const hole = pattern.faces[0].getHoleWires()[0];
      const box = ShapeOps.getExactBoundingBox(hole.getShape());
      expect(round(box.maxY - box.minY)).toBe(10);
      expect([round(box.minX), round(box.maxX)]).toEqual([40, round(46 + allowance(90) + 6)]);
      expect(round(box.maxX - box.minX)).toBe(round(6 + allowance(90) + 6));
      // The bend line stops at the hole: two stretches, 15 and 15.
      expect(pattern.bendLines.map(bendLine => lengthOf(bendLine.edge))).toEqual([15, 15]);
      expect(pattern.bendLines.map(bendLine => bendLine.bendId)).toEqual([0, 0]);
      expect(excessOf(pattern, model)).toBeCloseTo(stretch(90, 30), 6);
    });

    it("the fixed wall named by its id and side is the wall its face names", () => {
      sheetMetal(2);
      SheetFixtures.L(46, 26, 40);
      const scene = render();
      const [model] = modelsOf(scene);
      for (const side of ['a', 'b'] as const) {
        const face = (side === 'a' ? model.walls[1].facesA : model.walls[1].facesB)[0];
        const byFace = FlatPattern.unfold(model, { scene, fixed: face });
        const byWall = FlatPattern.unfold(model, { scene, fixed: { wall: 1, side } });
        try {
          expect(described(byWall)).toEqual(described(byFace));
          expect([byWall.fixedWall, byWall.side]).toEqual([1, side]);
        } finally {
          byFace.dispose();
          byWall.dispose();
        }
      }
      // The cache tells the two sides of one wall apart, and a wall from a face of it.
      const a = FlatPattern.of(model, { scene, fixed: { wall: 1, side: 'a' } });
      const b = FlatPattern.of(model, { scene, fixed: { wall: 1, side: 'b' } });
      expect(a).not.toBe(b);
      expect(FlatPattern.of(model, { scene, fixed: { wall: 1, side: 'a' } })).toBe(a);
      expect([a.side, b.side]).toEqual(['a', 'b']);
    });

    it("another fixed wall: the same outline (area, perimeter, size), placed from that wall", () => {
      sheetMetal(2);
      SheetFixtures.L(46, 26, 40);
      const scene = render();
      const { model, pattern } = unfold(scene);
      const leg = unfold(scene, { fixed: model.walls[1].facesA[0] }).pattern;
      expectSound(leg);
      expect(leg.fixedWall).toBe(1);
      expect(areaOf(leg)).toBeCloseTo(areaOf(pattern), 6);
      expect(perimeterOf(leg)).toBeCloseTo(perimeterOf(pattern), 6);
      expect(leg.size.width).toBeCloseTo(pattern.size.width, 9);
      // The leg stays put (its side A, inside the bend, at x = 48 facing −x); the base turned up against it.
      expect(leg.plane.normal.toArray().map(round)).toEqual([-1, 0, 0]);
      expect(leg.placements.get(1)!.elements).toEqual(Matrix4.identity().elements);
      expect(leg.placements.get(0)!.elements).not.toEqual(Matrix4.identity().elements);
      expect(pattern.placements.get(0)!.elements).toEqual(Matrix4.identity().elements);
      expect(leg.bendLines.map(bendLine => bendLine.up)).toEqual([true]);
      // Fixed on the base's other side: the same outline seen from below; the bend now folds away.
      const below = unfold(scene, { fixed: model.walls[0].facesB[0] }).pattern;
      expect(below.side).toBe('b');
      expect(below.plane.normal.toArray().map(round)).toEqual([0, 0, -1]);
      expect(areaOf(below)).toBeCloseTo(areaOf(pattern), 6);
      expect(below.bendLines.map(bendLine => bendLine.up)).toEqual([false]);
      expect(boxOf(below.faces[0]).z).toEqual([0, 0]);
    });

    it("the default fixed wall stays the first one when a later, larger flange is added", () => {
      sheetMetal(2);
      const strip = tab(sketch("xy", () => { testRect(20, 100); })) as Chain;
      flange(150, topShort(strip));
      const { model, pattern } = unfold(render());
      expect(model.walls[0].feature).toBe(object(strip));
      expect(pattern.fixedWall).toBe(0);
      expect(pattern.placements.get(0)!.elements).toEqual(Matrix4.identity().elements);
      // The tab's side A, its bottom face, is the flat's plane.
      expect(pattern.plane.normal.toArray().map(round)).toEqual([0, 0, -1]);
      expect(boxOf(pattern.faces[0]).z).toEqual([0, 0]);
      expect(pattern.size.width).toBeCloseTo(16 + allowance(90) + 146, 9);
    });
  });

  describe("the two sides of the sheet: the flat is the blank a square cut makes, whichever side lies on the bench", () => {
    /** The flat with the first wall's other face on the bench. */
    const turnedOver = (scene: Scene, model: SheetModel) => unfold(scene, { fixed: model.walls[0].facesB[0] }).pattern;

    it("a part with no bevel: both sides give the flat one skin gives, to the last digit", () => {
      sheetMetal(2);
      SheetFixtures.L(46, 26, 40);
      const scene = render();
      const { model, pattern } = unfold(scene);
      expect(pattern.size.width).toBeCloseTo(46 + 26 + allowance(90), 9);
      expect(areaOf(pattern)).toBeCloseTo((46 + 26 + allowance(90)) * 40, 9);
      expect(excessOf(pattern, model)).toBeCloseTo(stretch(90, 40), 6);
      // Every piece is the face on the bench's side itself, moved or developed: nothing was cut.
      expect(pattern.regions.map(region => round(ShapeProps.surfaceArea(region.face.getShape())))).toEqual(
        [46 * 40, 26 * 40, allowance(90) * 40].map(round),
      );
      expectSameFlat(pattern, turnedOver(scene, model));
    });

    it("a countersunk hole: the flat has the opening that goes through, the bore, from either side", () => {
      sheetMetal(2);
      const base = basePlate();
      flange(30, topShort(base));
      // Ø 6 through, countersunk to Ø 8 at 90° from the top face: 8 across on the top skin, 6 on the bottom.
      hole(6, base.endFaces().center()).countersink(8, 90);
      const scene = render();
      const { model, pattern } = unfold(scene);
      expect(model.foreign).toEqual([]);
      for (const flat of [pattern, turnedOver(scene, model)]) {
        expectSound(flat);
        expect(holesOf(flat)).toEqual([1]);
        const box = ShapeOps.getExactBoundingBox(flat.faces[0].getHoleWires()[0].getShape());
        expect([round(box.maxX - box.minX), round(box.maxY - box.minY)]).toEqual([6, 6]);
        // The plate less the setback, the strip, the wall 26 high, less the bore.
        expect(areaOf(flat)).toBeCloseTo((96 + allowance(90) + 26) * 60 - Math.PI * 9, 6);
      }
      expectSameFlat(pattern, turnedOver(scene, model));
    });

    it("a pocket open on one side only is no hole, from either side", () => {
      sheetMetal(2);
      const base = basePlate();
      flange(30, topShort(base));
      // Ø 10, 1 deep from the bottom face: half way through.
      sketch("xy", () => { circle([50, 30], 10); });
      extrude(1).remove();
      const scene = render();
      const { model, pattern } = unfold(scene);
      for (const flat of [pattern, turnedOver(scene, model)]) {
        expectSound(flat);
        expect(holesOf(flat)).toEqual([0]);
        expect(areaOf(flat)).toBeCloseTo((96 + allowance(90) + 26) * 60, 6);
      }
    });

    it("a hole drilled across a bend line is a hole there too: on the bend it is the smaller of the two skins' openings, from either side", () => {
      sheetMetal(2);
      // The wall stands 30 high on the plate's short edge; its bend's skins are 2 and 4 from the axis, 4 above the bottom.
      const base = basePlate(50, 40);
      flange(30, topShort(base));
      // Ø 4 along x at z = 4.5: 2.5 up the wall from the bend line, and 1.5 down into the bend —
      // asin(1.5 / 4) round the outside skin, asin(1.5 / 2) round the inside one.
      sketch("yz", () => { circle([20, 4.5], 4); });
      extrude(200).symmetric().remove();
      const scene = render();
      const { model, pattern } = unfold(scene);
      const onBend = Math.asin(1.5 / 4) / (Math.PI / 2) * allowance(90);
      for (const flat of [pattern, turnedOver(scene, model)]) {
        expect(flat.faces).toHaveLength(1);
        expect(isValid(flat.faces[0])).toBe(true);
        expect(holesOf(flat)).toEqual([1]);
        const box = ShapeOps.getExactBoundingBox(flat.faces[0].getHoleWires()[0].getShape());
        expect(box.maxX - box.minX).toBeCloseTo(2.5 + onBend, 4);
        expect(box.maxY - box.minY).toBeCloseTo(4, 4);
        // The hole stops short of the bend's centre line and parts the line the bend starts on: one line, three tangent stretches.
        expect(flat.bendLines.map(bendLine => lengthOf(bendLine.edge))).toEqual([40]);
        expect(flat.bendExtents).toHaveLength(3);
        expect(flat.cuts).toEqual([]);
      }
      expectSameFlat(pattern, turnedOver(scene, model));
    });
  });

  describe("parts that cannot be unfolded", () => {
    it("an ordinary boss on a wall: the error names the extrude and carries its faces", () => {
      sheetMetal(2);
      basePlate();
      const boss = sketch("xy", () => { circle([50, 30], 10); });
      const extruded = extrude(5);
      const scene = render();
      const [model] = modelsOf(scene);
      const refusal = refusalOf(model, { scene });
      expect(refusal).toBeInstanceOf(FlatPatternError);
      expect(refusal.reason).toBe('foreign');
      expect(refusal.diagnostic).toBe("This part cannot be unfolded: Extrude 1 added material that is not sheet metal.");
      // The boss's own faces: its round side and its top, faces of the solid on neither side of the sheet.
      expect(refusal.faces.length).toBeGreaterThan(0);
      expect(refusal.faces.every(face => model.rim.includes(face))).toBe(true);
      expect(refusal.faces.some(face => FaceQuery.forBuilding.surfaceType(face) === 'cylinder')).toBe(true);
      expect(object(boss)).toBeDefined();
      // Without the scene, the feature is named by its type.
      expect(refusalOf(model).diagnostic).toBe("This part cannot be unfolded: Extrude added material that is not sheet metal.");
      expect(() => FlatPattern.of(model, { scene })).toThrow(FlatPatternError);
      expect(object(extruded).getError()).toBeFalsy();
    });

    it("a closed square tube: closed-loop, the closing bend's faces attached", () => {
      sheetMetal(2);
      // A U on its side, mirrored where its legs end: the legs join, the walls close round.
      const u = SheetFixtures.U(20, 50, 40);
      repeat("mirror", "yz", u);
      const scene = render();
      const [model] = modelsOf(scene);
      expect(model.walls).toHaveLength(4);
      expect(model.bends).toHaveLength(4);
      const refusal = refusalOf(model, { scene });
      expect(refusal.reason).toBe('closed-loop');
      expect(refusal.diagnostic).toBe("This part cannot be unfolded: the sheet closes on itself; it needs a gap.");
      expect(refusal.walls).toHaveLength(2);
      const closing = model.bends.find(bend => bend.walls.join() === refusal.walls.join())!;
      expect(refusal.faces).toEqual([...closing.facesA, ...closing.facesB]);
    });

    it("a part that folds back over itself: the overlap error names the two walls", () => {
      sheetMetal(2);
      // A plate with a 20 wide notch; a 30 flange on the notch's left side unfolds across it onto the right arm.
      const plate = polygonPlate([[0, 0], [100, 0], [100, 60], [60, 60], [60, 20], [40, 20], [40, 60], [0, 60]]);
      flange(30, plate.endEdges(4));
      const scene = render();
      const [model] = modelsOf(scene);
      const refusal = refusalOf(model, { scene });
      expect(refusal.reason).toBe('overlap');
      expect(refusal.diagnostic).toBe("This part cannot be unfolded: the flat pattern overlaps itself (the walls of Tab 1 and Flange 1).");
      expect(refusal.walls).toEqual([0, 1]);
      expect(refusal.faces).toEqual([...model.walls[0].facesA, ...model.walls[0].facesB, ...model.walls[1].facesA, ...model.walls[1].facesB]);
    });

    it("an inside corner: its two walls overlap once flat, and the error names them", () => {
      sheetMetal(2);
      const l = tab(sketch("xy", () => { testL(); })) as Chain;
      // The two edges meeting at the inside corner (20, 20).
      flange(20, [l.endEdges(3), l.endEdges(4)]);
      const scene = render();
      const [model] = modelsOf(scene);
      const refusal = refusalOf(model, { scene });
      expect(refusal.reason).toBe('overlap');
      expect(refusal.diagnostic).toBe("This part cannot be unfolded: the flat pattern overlaps itself (two walls of Flange 1).");
      expect(refusal.walls).toEqual([1, 2]);
    });

    it("a wall no bend reaches (what a cut taking a whole bend away would leave): unjoined, naming the wall", () => {
      sheetMetal(2);
      SheetFixtures.L(46, 26, 40);
      const scene = render();
      const [model] = modelsOf(scene);
      // The record without its bend: the leg stands apart from the base.
      const cut = Object.assign(Object.create(Object.getPrototypeOf(model)), model, { bends: [] }) as SheetModel;
      const refusal = refusalOf(cut, { scene });
      expect(refusal.reason).toBe('unjoined');
      expect(refusal.diagnostic).toMatch(/^This part cannot be unfolded: a wall of .+ is not joined to the rest of the sheet by a bend\.$/);
      expect(refusal.walls).toEqual([1]);
      expect(refusal.faces).toEqual([...model.walls[1].facesA, ...model.walls[1].facesB]);
    });

    it("a fixed face that is no wall's: a bend's or one on the thickness, each told what to pick", () => {
      sheetMetal(2);
      SheetFixtures.L(46, 26, 40);
      const [model] = modelsOf(render());
      const onBend = refusalOf(model, { fixed: model.bends[0].facesA[0] });
      expect(onBend.reason).toBe('fixed-not-wall');
      expect(onBend.diagnostic).toBe("This face is a bend, not a flat wall.");
      expect(onBend.hint).toBe("Pick the top or bottom face of a wall.");
      expect(onBend.faces).toEqual([model.bends[0].facesA[0]]);
      const onRim = refusalOf(model, { fixed: model.rim[0] });
      expect(onRim.reason).toBe('fixed-not-wall');
      expect(onRim.diagnostic).toBe("This face is on the thickness of the sheet, not on a wall.");
      expect(onRim.hint).toBe("Pick the top or bottom face of a wall.");
      const gone = refusalOf(model, { fixed: { wall: 7, side: 'a' } });
      expect(gone.reason).toBe('fixed-not-wall');
      expect(gone.diagnostic).toBe("This wall is no longer in the part.");
    });
  });

  describe("what the tools build", () => {
    it("a tab: its outline", () => {
      sheetMetal(2);
      basePlate();
      const { model, pattern } = unfold(render());
      expectSound(pattern);
      expect(pattern.size).toEqual({ width: 100, height: 60 });
      expect(boxOf(pattern.faces[0])).toEqual({ x: [0, 100], y: [0, 60], z: [0, 0] });
      expect(pattern.bendLines).toEqual([]);
      expect(excessOf(pattern, model)).toBeCloseTo(0, 6);
    });

    describe("a flange on the tab's short edge (x = 0), 40 long", () => {
      /** Where the base ends, measured in from the edge: where the bend starts for each position, by hand. */
      const baseEndOf = (position: string, angle: number) => {
        if (position === 'bend-outside') {
          return 0;
        }
        if (position === 'material-inside') {
          return angle > 90 ? R + T : BendMath.setback(angle, R, T);
        }
        return angle > 90 ? R : BendMath.insideSetback(angle, R);
      };
      /** The new wall's flat length for each way of measuring its 40. */
      const wallFlatOf = (from: string, angle: number) => {
        const sharp = Math.min(angle, 180 - angle);
        return from === 'outer' ? 40 - BendMath.setback(sharp, R, T)
          : from === 'inner' ? 40 - BendMath.insideSetback(sharp, R) : 40;
      };
      for (const position of ['material-inside', 'material-outside', 'bend-outside'] as const) {
        for (const from of ['outer', 'inner', 'bend'] as const) {
          for (const angle of [90, 60, 135]) {
            it(`${position}, from ${from}, ${angle}°: the base, the allowance and the wall's flat length`, () => {
              sheetMetal(2);
              const base = basePlate();
              flange(40, topShort(base)).position(position).from(from).angle(angle);
              const { model, pattern } = unfold(render());
              expectSound(pattern);
              const baseEnd = baseEndOf(position, angle);
              expect(pattern.size.width).toBeCloseTo(100 - baseEnd + allowance(angle) + wallFlatOf(from, angle), 6);
              expect(pattern.size.height).toBeCloseTo(60, 9);
              // The base keeps its place: its bottom (side A) on z = 0, the bend line half the allowance past its end.
              expect(pattern.bendLines).toHaveLength(1);
              expect(boxOf(pattern.bendLines[0].edge)).toEqual({
                x: Array(2).fill(round(baseEnd - allowance(angle) / 2)), y: [0, 60], z: [0, 0],
              });
              // Bent up from the top face: away from the bottom face the flat is seen from.
              expect(pattern.bendLines.map(bendLine => [bendLine.angle, bendLine.up])).toEqual([[angle, false]]);
              expect(excessOf(pattern, model)).toBeCloseTo(stretch(angle, 60), 4);
            });
          }
        }
      }
    });

    describe("partial width on the long edge, 50 centred, with each bend relief", () => {
      for (const relief of ['rectangle', 'obround', 'tear'] as const) {
        it(`${relief}: the relief notches are cut out of the flat`, () => {
          sheetMetal(2);
          const base = basePlate();
          flange(40, topLong(base)).width(50).relief(relief);
          const { model, pattern } = unfold(render());
          expectSound(pattern);
          const { reliefWidth, reliefDepth, gap } = model.rules;
          // Each relief's area as the flange tests work it out: through the bend zone (r + t) and past it.
          const notch = relief === 'rectangle' ? reliefWidth * (R + T + reliefDepth)
            : relief === 'obround' ? reliefWidth * (R + T) + Math.PI * (reliefWidth / 2) ** 2 / 2
              : gap * (R + T);
          // The base loses the bend zone under the flange (4 deep, 50 wide) and both notches; the strip and the 36 wall are added.
          expect(areaOf(pattern)).toBeCloseTo(100 * 60 - (R + T) * 50 - 2 * notch + allowance(90) * 50 + 36 * 50, 6);
          expect(pattern.size.width).toBeCloseTo(100, 9);
          expect(pattern.size.height).toBeCloseTo(60 - (R + T) + allowance(90) + 36, 9);
          expect(pattern.bendLines.map(bendLine => boxOf(bendLine.edge))).toEqual([
            { x: [25, 75], y: Array(2).fill(round(R + T - allowance(90) / 2)), z: [0, 0] },
          ]);
          expect(pattern.bendLines[0].up).toBe(false);
          expect(excessOf(pattern, model)).toBeCloseTo(stretch(90, 50), 6);
        });
      }
    });

    describe("a flange round the whole outline: a tray with mitred corners", () => {
      // Plate 100 × 60, flanges 20 from the outside: each wall 16 flat, each bend cut back 4 (r + t) from the corners.
      const width = 100 - 2 * (R + T) + 2 * (allowance(90) + 16);
      const height = 60 - 2 * (R + T) + 2 * (allowance(90) + 16);

      it("square corner reliefs: one face, no overlap, 4 bend lines, the relief notches present", () => {
        sheetMetal(2);
        flange(20, basePlate().endEdges());
        const { model, pattern } = unfold(render());
        expectSound(pattern);
        expect(holesOf(pattern)).toEqual([0]);
        expect(pattern.size.width).toBeCloseTo(width, 9);
        expect(pattern.size.height).toBeCloseTo(height, 9);
        expect(pattern.bendLines.map(bendLine => [bendLine.bendId, bendLine.up, lengthOf(bendLine.edge)])).toEqual([
          [0, false, 44], [1, false, 84], [2, false, 44], [3, false, 84],
        ]);
        // The square relief (4 each way from where the bend lines cross, 4 in from the corner) is out of the flat; the plate inside it is not.
        expect(inFlat(pattern, [6, 6, 0])).toBe(false);
        expect(inFlat(pattern, [2, 2, 0])).toBe(false);
        expect(inFlat(pattern, [7.5, 7.5, 0])).toBe(false);
        expect(inFlat(pattern, [20, 20, 0])).toBe(true);
        // Each of the 8 wall ends stops at its inside skin's end: its wedge (16 × t²/2 = 32) is not in the flat.
        expect(excessOf(pattern, model)).toBeCloseTo(stretch(90, 2 * 44 + 2 * 84) - 8 * mitreEnd(16), 6);
        // The plate 92 × 52 less its four 4 × 4 relief corners, the strips 44 and 84 long, and the walls 16 high,
        // as long as their inside skin: the edge less t and the mitre's gap at each end. 10 741.108.
        expect(areaOf(pattern)).toBeCloseTo(
          92 * 52 - 4 * 16
          + 2 * (44 + 84) * allowance(90)
          + 2 * 16 * (60 - 2 * (T + MITRE_GAP)) + 2 * 16 * (100 - 2 * (T + MITRE_GAP)),
          6,
        );
      });

      it("round corner reliefs: the quarter disc is out of the flat", () => {
        sheetMetal(2);
        flange(20, basePlate().endEdges()).cornerRelief("round");
        const { model, pattern } = unfold(render());
        expectSound(pattern);
        expect(pattern.size.width).toBeCloseTo(width, 9);
        expect(pattern.bendLines).toHaveLength(4);
        expect(inFlat(pattern, [5, 5, 0])).toBe(false);
        // Past the disc (4 from its centre at (4, 4)), the plate is whole.
        expect(inFlat(pattern, [7.5, 7.5, 0])).toBe(true);
        expect(excessOf(pattern, model)).toBeCloseTo(stretch(90, 2 * 44 + 2 * 84) - 8 * mitreEnd(16), 6);
      });

      it("closed corners: the mitred bends keep what both skins have, the inside skin's shorter ends, so nothing overlaps", () => {
        sheetMetal(2);
        flange(20, basePlate().endEdges()).cornerRelief("closed");
        const { model, pattern } = unfold(render());
        expectSound(pattern);
        expect(holesOf(pattern)).toEqual([0]);
        expect(pattern.size.width).toBeCloseTo(width, 6);
        expect(pattern.size.height).toBeCloseTo(height, 6);
        // The plate keeps its corner.
        expect(inFlat(pattern, [6, 6, 0])).toBe(true);
        // A bend turned φ from the plate ends, on the skin ρ' from its axis, (r + t) − ρ'·sin φ from the corner
        // (and the gap): the inside skin (ρ' = r) is the shorter all the way round. Its line (φ = 45°) is the
        // edge less 2 × ((r + t) − r·sin 45° + gap).
        const end = R + T - R * Math.SQRT1_2 + MITRE_GAP;
        expect(pattern.bendLines.map(bendLine => bendLine.edge.getFirstPoint().distanceTo(bendLine.edge.getLastPoint()))).toEqual(
          [60, 100, 60, 100].map(edge => expect.closeTo(edge - 2 * end, 6) as unknown as number),
        );
        // Between its corners each bend runs square, the edge less 2 × (r + t + gap) long. At each of its two ends
        // it then runs on to the inside skin's mitre: ∫ r·sin φ · ρ dφ = ρ·r of flat, where the volume has
        // ∫∫ ρ'·sin φ · ρ' dρ' dφ = ((r + t)³ − r³) / 3. The 8 wall ends stop at their inside skin as before.
        const square = [60, 100, 60, 100].map(edge => edge - 2 * (R + T + MITRE_GAP));
        expect(excessOf(pattern, model)).toBeCloseTo(
          stretch(90, square.reduce((sum, length) => sum + length, 0)) + 8 * (NEUTRAL * R * T - BEND_WEDGE) - 8 * mitreEnd(16),
          6,
        );
        // Between the two strips of a corner there is no material: at (3, 3) and (1, 1) the notch, at (1, 3) a strip.
        expect(inFlat(pattern, [3, 3, 0])).toBe(false);
        expect(inFlat(pattern, [1, 1, 0])).toBe(false);
        expect(inFlat(pattern, [1, 3, 0])).toBe(true);
      });

      it("walls leaning out at 60°: each wall ends on its inside skin's mitre line, clear of its neighbour", () => {
        sheetMetal(2);
        flange(20, basePlate().endEdges()).angle(60);
        const scene = render();
        const { model, pattern } = unfold(scene);
        expectSound(pattern);
        expect(holesOf(pattern)).toEqual([0]);
        // Each base edge loses the 60° setback (r + t)·tan 30°; each wall is 20 less that setback, past the allowance.
        const setback = BendMath.setback(60, R, T);
        expect(pattern.size.width).toBeCloseTo(100 - 2 * setback + 2 * (allowance(60) + 20 - setback), 6);
        expect(pattern.size.height).toBeCloseTo(60 - 2 * setback + 2 * (allowance(60) + 20 - setback), 6);
        expect(pattern.bendLines.map(bendLine => [bendLine.angle, bendLine.up])).toEqual(Array(4).fill([60, false]));
        // The wall on the edge y = 0, s up its outside face from the plate's edge, lies s·cos 60° out from that
        // edge: the mitre at the corner (0, 0) ends its outside skin at x = −s·cos 60° + gap, and its inside skin
        // t·sin 60° further in. In the flat the wall is at y = setback − allowance − (s − setback), so its end is
        // the line x = y·cos 60° + c, c = t·sin 60° + gap − (2·setback − allowance)·cos 60°.
        const c = T * Math.sin(rad(60)) + MITRE_GAP - (2 * setback - allowance(60)) * Math.cos(rad(60));
        for (const y of [-2, -8, -16]) {
          const x = y * Math.cos(rad(60)) + c;
          expect(inFlat(pattern, [x + 0.02, y, 0])).toBe(true);
          expect(inFlat(pattern, [x - 0.02, y, 0])).toBe(false);
          // The neighbour, the wall on the edge x = 0, ends on the mirrored line: nothing lies on the bisector.
          expect(inFlat(pattern, [y, x + 0.02, 0])).toBe(true);
          expect(inFlat(pattern, [y, x - 0.02, 0])).toBe(false);
          expect(inFlat(pattern, [y, y, 0])).toBe(false);
        }
        // The bends are cut back square by the reliefs; each of the 8 wall ends leaves its wedge out, 20 − setback high.
        expect(excessOf(pattern, model)).toBeCloseTo(
          stretch(60, model.bends.reduce((sum, bend) => sum + bend.length, 0)) - 8 * mitreEnd(20 - setback, 60),
          6,
        );
      });

      for (const [name, build] of [
        ["square corner reliefs", () => flange(20, basePlate().endEdges())],
        ["closed corners", () => flange(20, basePlate().endEdges()).cornerRelief("closed")],
        ["walls leaning out at 60°", () => flange(20, basePlate().endEdges()).angle(60)],
      ] as [string, () => void][]) {
        it(`${name}, the tab's top face on the bench: the same flat, every bend the other way`, () => {
          sheetMetal(2);
          build();
          const scene = render();
          const { model, pattern } = unfold(scene);
          const inside = unfold(scene, { fixed: model.walls[0].facesB[0] }).pattern;
          expectSound(inside);
          expect(inside.side).toBe('b');
          expect(inside.bendLines.map(bendLine => bendLine.up)).toEqual(pattern.bendLines.map(bendLine => !bendLine.up));
          expectSameFlat(pattern, inside);
        });
      }

      it("a tray whose inside skin is gone uses the outside skin alone: its closed corners overlap and are cut back to the bisector, the gap left as a slit", () => {
        sheetMetal(2);
        flange(20, basePlate().endEdges()).cornerRelief("closed");
        const [whole] = modelsOf(render());
        // What a pocket taking the whole inside skin would leave: every wall and bend with its side A only.
        const model = oneSided(whole);
        const pattern = FlatPattern.unfold(model);
        try {
          expectSound(pattern);
          expect(holesOf(pattern)).toEqual([0]);
          expect(pattern.size.width).toBeCloseTo(width, 6);
          expect(pattern.size.height).toBeCloseTo(height, 6);
          expect(pattern.bendLines).toHaveLength(4);
          expect(inFlat(pattern, [6, 6, 0])).toBe(true);
          // The outside skin's strips run past the bisector and are cut back to it: on it, the slit; beside it, a strip.
          expect(inFlat(pattern, [2, 2, 0])).toBe(false);
          expect(inFlat(pattern, [2.2, 1.8, 0])).toBe(true);
          expect(inFlat(pattern, [1.8, 2.2, 0])).toBe(true);
          // The outside skin's walls are the mitres' t longer at each end: the wedges are in the flat twice over.
          const bends = model.bends.map(bend => bend.length);
          const plain = stretch(90, bends.reduce((sum, length) => sum + length, 0)) + 8 * mitreEnd(16);
          expect(Math.abs(excessOf(pattern, model) - plain)).toBeLessThan(4 * allowance(90) ** 2 * T / 2);
        } finally {
          pattern.dispose();
        }
      });

      it("walls leaning out at 60° with the inside skin gone: the outside skin's walls overlap along each corner's bisector and are cut back to it", () => {
        sheetMetal(2);
        flange(20, basePlate().endEdges()).angle(60);
        const [whole] = modelsOf(render());
        const pattern = FlatPattern.unfold(oneSided(whole));
        try {
          expectSound(pattern);
          expect(holesOf(pattern)).toEqual([0]);
          // At the corner (0, 0): on the bisector, and 0.04 to either side, is the slit (the rules' gap is 0.1); 0.14 off, a wall.
          for (const d of [-0.8, -1, -1.2]) {
            expect(inFlat(pattern, [d, d, 0])).toBe(false);
            expect(inFlat(pattern, [d + 0.03, d - 0.03, 0])).toBe(false);
            expect(inFlat(pattern, [d + 0.1, d - 0.1, 0])).toBe(true);
            expect(inFlat(pattern, [d - 0.1, d + 0.1, 0])).toBe(true);
          }
        } finally {
          pattern.dispose();
        }
      });
    });

    describe("every other case of steps 11 and 12 unfolds without overlap", () => {
      const lPlate = () => tab(sketch("xy", () => { testL(); })) as Chain;
      const hexagon = [0, 60, 120, 180, 240, 300].map(a => [50 + 40 * Math.cos(rad(a)), 50 + 40 * Math.sin(rad(a))] as [number, number]);
      const triangle: [number, number][] = [[0, 0], [100, 0], [50, 50 * Math.sqrt(3)]];
      // [name, build, bend lines, whether the walls are mitred (the skin then departs from the volume at their ends)]
      const cases: [string, () => void, number, boolean][] = [
        [".width(50).offset(10)", () => { flange(40, topLong(basePlate())).width(50).offset(10); }, 1, false],
        [".width(50).offset(10, 'end')", () => { flange(40, topLong(basePlate())).width(50).offset(10, "end"); }, 1, false],
        [".inset(25, 15)", () => { flange(40, topLong(basePlate())).inset(25, 15); }, 1, false],
        [".inset(0, 40): one relief", () => { flange(40, topLong(basePlate())).inset(0, 40); }, 1, false],
        ["a sized relief", () => { flange(40, topLong(basePlate())).width(50).relief("rectangle", { depth: 3, width: 5 }); }, 1, false],
        ["bend outside, partial: no relief", () => { flange(40, topLong(basePlate())).width(50).position("bend-outside"); }, 1, false],
        ["the two flanges of #110", () => { const base = basePlate(); flange(30, base.endEdges(3)); flange(30, topLong(base)).inset(25, 15); }, 2, false],
        [".miter(false)", () => { flange(20, basePlate().endEdges()).miter(false); }, 4, false],
        [".miter(false), closed", () => { flange(20, basePlate().endEdges()).miter(false).cornerRelief("closed"); }, 4, false],
        ["edges on opposite sides of the sheet", () => { const base = basePlate(); flange(20, [base.endEdges(1), base.startEdges(0)]); }, 2, false],
        ["a flange next to an earlier one", () => { const base = basePlate(); flange(20, base.endEdges(0)); flange(20, base.endEdges(1)); }, 2, false],
        ["... closed", () => { const base = basePlate(); flange(20, base.endEdges(0)); flange(20, base.endEdges(1)).cornerRelief("closed"); }, 2, false],
        ["... round", () => { const base = basePlate(); flange(20, base.endEdges(0)); flange(20, base.endEdges(1)).cornerRelief("round"); }, 2, false],
        [".inset(10, 10) on every edge", () => { flange(20, basePlate().endEdges()).inset(10, 10); }, 4, false],
        ["a hexagon (120° corners)", () => { flange(15, polygonPlate(hexagon).endEdges()); }, 6, true],
        ["a triangle (60° corners)", () => { flange(10, polygonPlate(triangle).endEdges()); }, 3, true],
        ["a tray at 60°", () => { flange(20, basePlate().endEdges()).angle(60); }, 4, true],
        ["a tray at 120°", () => { flange(20, basePlate().endEdges()).angle(120); }, 4, true],
        ["a tray, material outside", () => { flange(20, basePlate().endEdges()).position("material-outside"); }, 4, true],
        ["a tray, bend outside", () => { flange(20, basePlate().endEdges()).position("bend-outside"); }, 4, true],
        ["a tray, flipped", () => { flange(20, basePlate().endEdges()).flip(); }, 4, true],
      ];
      for (const [name, build, lines, mitred] of cases) {
        it(`${name}: one valid face, ${lines} bend line(s)`, () => {
          sheetMetal(2);
          build();
          const { model, pattern } = unfold(render());
          expectSound(pattern);
          expect(holesOf(pattern)).toEqual([0]);
          expect(new Set(pattern.bendLines.map(bendLine => bendLine.bendId)).size).toBe(lines);
          const plain = model.bends.reduce((sum, bend) => sum + stretch(bend.angle, bend.length), 0);
          if (mitred) {
            // The skins part from the neutral layer at the mitred ends (longer outside the bends, shorter inside):
            // a few t² per end, far less than a wall's height × t each.
            const ends = 2 * model.bends.length;
            expect(Math.abs(excessOf(pattern, model) - plain)).toBeLessThan(ends * 20 * T * T / 2);
          } else {
            expect(excessOf(pattern, model)).toBeCloseTo(plain, 4);
          }
        });
      }

      it("an outline with a step: the wall stands beside the plate's arm, which it touches once flat; the line between is a cut", () => {
        sheetMetal(2);
        // The L's inner edge along y = 20, x 20..60: at (20, 20) the plate goes on up the arm x 0..20.
        flange(20, lPlate().endEdges(3));
        const { model, pattern } = unfold(render());
        expect(pattern.faces).toHaveLength(1);
        expect(isValid(pattern.faces[0])).toBe(true);
        // The bend relief beside the bend (x 18..20, y 15..20) is closed in by the arm, the strip and the wall: a hole.
        expect(holesOf(pattern)).toEqual([1]);
        // The strip and the wall (y 16 .. 16 + allowance + 16) lie against the arm along x = 20 from y = 20: cut, not joined.
        expect(pattern.cuts.map(boxOf)).toEqual([{ x: [20, 20], y: [20, round(16 + allowance(90) + 16)], z: [0, 0] }]);
        expect(areaOf(pattern)).toBeCloseTo(2000 - 40 * 4 - 2 * 5 + 40 * allowance(90) + 40 * 16, 6);
        expect(pattern.bendLines.map(bendLine => boxOf(bendLine.edge))).toEqual([
          { x: [20, 60], y: Array(2).fill(round(16 + allowance(90) / 2)), z: [0, 0] },
        ]);
        expect(excessOf(pattern, model)).toBeCloseTo(stretch(90, 40), 4);
      });

      it("the whole L outline is refused at its inside corner", () => {
        sheetMetal(2);
        flange(20, lPlate().endEdges());
        const scene = render();
        const [model] = modelsOf(scene);
        const refusal = refusalOf(model, { scene });
        expect(refusal.reason).toBe('overlap');
        expect(refusal.diagnostic).toBe("This part cannot be unfolded: the flat pattern overlaps itself (two walls of Flange 1).");
      });
    });

    describe("a flange on a flange's end edge", () => {
      it("the inner end edge: a U, both bends the same way", () => {
        sheetMetal(2);
        const first = flange(40, topShort(basePlate())) as Chain;
        flange(15, first.endEdges(0));
        const { model, pattern } = unfold(render());
        expectSound(pattern);
        const setback = BendMath.setback(90, R, T);
        // Base 100 − 4; the first wall 40 − 4 − 4 between its bends; the second 15 − 4.
        expect(pattern.size.width).toBeCloseTo((100 - setback) + allowance(90) + (40 - 2 * setback) + allowance(90) + (15 - setback), 9);
        expect(pattern.bendLines.map(bendLine => bendLine.up)).toEqual([false, false]);
        expect(pattern.bendLines.map(bendLine => boxOf(bendLine.edge).x[0])).toEqual([
          round(setback - allowance(90) / 2),
          round(setback - allowance(90) - (40 - 2 * setback) - allowance(90) / 2),
        ]);
        expect(excessOf(pattern, model)).toBeCloseTo(2 * stretch(90, 60), 6);
      });

      it("the outer end edge at 60°: a Z, the second bend the other way", () => {
        sheetMetal(2);
        const first = flange(40, topShort(basePlate())) as Chain;
        flange(15, first.endEdges(1)).angle(60);
        const { model, pattern } = unfold(render());
        expectSound(pattern);
        expect(pattern.bendLines.map(bendLine => [bendLine.angle, bendLine.up])).toEqual([[90, false], [60, true]]);
        const setback = BendMath.setback(90, R, T);
        const second = BendMath.setback(60, R, T);
        expect(pattern.size.width).toBeCloseTo((100 - setback) + allowance(90) + (40 - setback - second) + allowance(60) + (15 - second), 9);
        expect(excessOf(pattern, model)).toBeCloseTo(stretch(90, 60) + stretch(60, 60), 6);
      });
    });

    describe("a contour flange starting a part (profiles on the front plane, swept 120 or 100)", () => {
      const out = BendMath.setback(90, R, T);
      const into = BendMath.insideSetback(90, R);
      const cases: { name: string; profile: () => unknown; depth: number; walls: number[]; bends: { angle: number; radius?: number }[]; up: boolean[]; side?: 'left' | 'right' }[] = [
        { name: "an L 50 / 30", profile: () => sketch("xz", () => { line([0, 0], [50, 0]); line([50, 0], [50, 30]); }), depth: 120, walls: [50 - out, 30 - out], bends: [{ angle: 90 }], up: [false] },
        { name: "a Z", profile: () => sketch("xz", () => { line([0, 0], [40, 0]); line([40, 0], [40, 30]); line([40, 30], [80, 30]); }), depth: 100, walls: [40 - out, 30 - out - into, 40 - into], bends: [{ angle: 90 }, { angle: 90 }], up: [false, true] },
        { name: "a U", profile: () => sketch("xz", () => { line([0, 30], [0, 0]); line([0, 0], [60, 0]); line([60, 0], [60, 30]); }), depth: 100, walls: [30 - out, 60 - 2 * out, 30 - out], bends: [{ angle: 90 }, { angle: 90 }], up: [false, false] },
        {
          name: "a hat",
          profile: () => sketch("xz", () => { line([0, 0], [20, 0]); line([20, 0], [20, 30]); line([20, 30], [60, 30]); line([60, 30], [60, 0]); line([60, 0], [80, 0]); }),
          depth: 120, walls: [20 - out, 30 - out - into, 40 - 2 * into, 30 - into - out, 20 - out], bends: Array(4).fill({ angle: 90 }), up: [false, true, true, false],
        },
        { name: "an arc of radius 5 drawn in a corner", profile: () => sketch("xz", () => { line([0, 0], [40, 0]); arc([40, 0], [45, 5], [40, 5]); line([45, 5], [45, 30]); }), depth: 100, walls: [40, 25], bends: [{ angle: 90, radius: 5 }], up: [true], side: 'right' },
        { name: "a rolled region (arc radius 20, inside 18)", profile: () => sketch("xz", () => { line([0, 0], [30, 0]); arc([30, 0], [50, 20], [30, 20]); line([50, 20], [50, 50]); }), depth: 100, walls: [30, 30], bends: [{ angle: 90, radius: 18 }], up: [false] },
      ];
      for (const { name, profile, depth, walls, bends, up, side } of cases) {
        it(`${name}: Σ wall runs + Σ allowance across, ${up.length} bend line(s)`, () => {
          sheetMetal(2);
          const cf = contourFlange(profile() as never).distance(depth) as Chain;
          if (side) {
            cf.side(side);
          }
          const { model, pattern } = unfold(render());
          expectSound(pattern);
          const across = walls.reduce((sum, run) => sum + run, 0) + bends.reduce((sum, bend) => sum + allowance(bend.angle, bend.radius ?? R), 0);
          // The longer side lies along x.
          const [long, short] = [depth, across].sort((a, b) => b - a);
          expect(pattern.size.width).toBeCloseTo(long, 6);
          expect(pattern.size.height).toBeCloseTo(short, 6);
          expect(pattern.bendLines.map(bendLine => bendLine.up)).toEqual(up);
          expect(pattern.bendLines.map(bendLine => lengthOf(bendLine.edge))).toEqual(up.map(() => depth));
          expect(excessOf(pattern, model)).toBeCloseTo(bends.reduce((sum, bend) => sum + stretch(bend.angle, depth), 0), 4);
        });
      }

      it("a profile ending in an arc: a rolled end, developed, its line half the allowance past the wall", () => {
        sheetMetal(2);
        contourFlange(sketch("xz", () => { line([0, 0], [30, 0]); arc([30, 0], [40, 10], [30, 10]); })).distance(50).side("right");
        const { model, pattern } = unfold(render());
        expectSound(pattern);
        expect(model.bends.map(bend => bend.walls)).toEqual([[0]]);
        expect(pattern.size.width).toBeCloseTo(50, 9);
        expect(pattern.size.height).toBeCloseTo(30 + allowance(90, 10), 6);
        expect(pattern.bendLines).toHaveLength(1);
        const centre = boxOf(pattern.bendLines[0].edge);
        expect(centre.x[0]).toBeCloseTo(30 + allowance(90, 10) / 2, 6);
        expect(centre.x[1]).toBeCloseTo(centre.x[0], 9);
        expect(centre.y[1] - centre.y[0]).toBeCloseTo(50, 9);
        expect(pattern.bendLines[0]).toMatchObject({ angle: 90, radius: 10 });
        expect(pattern.bendExtents.map(edge => boxOf(edge).x[0])).toEqual([
          expect.closeTo(30, 6), expect.closeTo(30 + allowance(90, 10), 6),
        ]);
        expect(excessOf(pattern, model)).toBeCloseTo(stretch(90, 50), 4);
      });

      it("a profile of arcs only records no wall: fixed on its first bend, developed, no bend line", () => {
        sheetMetal(2);
        contourFlange(sketch("xz", () => { arc([0, 0], [40, 0], [20, 0]); })).distance(50);
        const { model, pattern } = unfold(render());
        expect(model.walls).toEqual([]);
        expect(model.bends.map(bend => [bend.angle, bend.radius])).toEqual([[180, 18]]);
        expectSound(pattern);
        expect(pattern.fixedWall).toBeNull();
        expect(pattern.size.width).toBeCloseTo(allowance(180, 18), 6);
        expect(pattern.size.height).toBeCloseTo(50, 9);
        expect(pattern.bendLines).toEqual([]);
        expect(excessOf(pattern, model)).toBeCloseTo(stretch(180, 50), 4);
      });
    });

    describe("a contour flange along edges of a tab", () => {
      const attach = BendMath.insideSetback(90, R);
      const top = BendMath.setback(90, R, T);
      /** The L's flat past the plate: two allowances, 30 up less the bends', 20 out less the top bend's. */
      const lFlat = 2 * allowance(90) + (30 - attach - top) + (20 - top);

      it("one edge: the plate whole, then the L; down and up", () => {
        sheetMetal(2);
        contourFlange(edgeL(), topLong(basePlate()));
        const { model, pattern } = unfold(render());
        expectSound(pattern);
        expect(pattern.size.width).toBeCloseTo(60 + lFlat, 6);
        expect(pattern.size.height).toBeCloseTo(100, 9);
        expect(pattern.bendLines.map(bendLine => bendLine.up)).toEqual([false, true]);
        // The bend starts on the edge (y = 0): the line half an allowance out.
        expect(boxOf(pattern.bendLines[0].edge)).toEqual({ x: [0, 100], y: Array(2).fill(round(-allowance(90) / 2)), z: [0, 0] });
        expect(excessOf(pattern, model)).toBeCloseTo(2 * stretch(90, 100), 4);
      });

      it("two edges, mitred: one face, 4 bend lines, the later bends meeting on the bisector without overlapping", () => {
        sheetMetal(2);
        const base = basePlate();
        contourFlange(edgeL(), [topLong(base), topShort(base)]);
        const scene = render();
        const { model, pattern } = unfold(scene);
        expectSound(pattern);
        expect(holesOf(pattern)).toEqual([0]);
        expect(pattern.size.width).toBeCloseTo(100 + lFlat, 6);
        expect(pattern.size.height).toBeCloseTo(60 + lFlat, 6);
        expect(pattern.bendLines.map(bendLine => [bendLine.bendId, bendLine.up])).toEqual([[0, false], [1, true], [2, false], [3, true]]);
        // The bends from the plate are cut back by the corner relief (r + t).
        expect([0, 2].map(i => lengthOf(pattern.bendLines[i].edge))).toEqual([100 - (R + T), 60 - (R + T)]);
        // The bends from the plate are straight. The walls standing up are mitred at 45°: each stops at its
        // inside skin's end and leaves its wedge out. The later bends turn outwards about an axis r + t outside
        // the standing wall, so they run on past the corner: turned φ, the skin ρ' from the axis ends
        // ρ'·cos φ short of the bend's far end, and the skin outside the bend (ρ' = r + t) is the shorter. Its
        // line (φ = 45°) is the bend less (r + t)·cos 45°; from the far end back, the flat lacks
        // ∫ (r + t)·cos φ · ρ dφ = ρ·(r + t), the volume ((r + t)³ − r³) / 3. The top walls meet on a cut square to the sheet.
        expect([1, 3].map(i => pattern.bendLines[i].edge.getFirstPoint().distanceTo(pattern.bendLines[i].edge.getLastPoint()))).toEqual(
          [1, 3].map(i => expect.closeTo(model.bends[i].length - (R + T) * Math.SQRT1_2, 6) as unknown as number),
        );
        expect(excessOf(pattern, model)).toBeCloseTo(
          stretch(90, 100 - (R + T)) + stretch(90, 60 - (R + T))
          + stretch(90, model.bends[1].length) + stretch(90, model.bends[3].length)
          - 2 * (NEUTRAL * (R + T) * T - BEND_WEDGE)
          - 2 * mitreEnd(30 - attach - top),
          6,
        );
        // From the other side: the same flat.
        const inside = unfold(scene, { fixed: model.walls[0].facesB[0] }).pattern;
        expectSameFlat(pattern, inside);
      });

      it("a leading strip in the plate's plane merges with the plate's wall", () => {
        sheetMetal(2);
        const base = basePlate();
        contourFlange(sketch(plane("yz", 0), () => { line([0, 2], [-10, 2]); line([-10, 2], [-10, 22]); }), topLong(base));
        const { model, pattern } = unfold(render());
        expect(model.walls).toHaveLength(2);
        expectSound(pattern);
        expect(pattern.size.width).toBeCloseTo(100, 9);
        expect(pattern.size.height).toBeCloseTo(60 + (10 - attach) + allowance(90) + (20 - attach), 6);
        expect(pattern.bendLines.map(bendLine => boxOf(bendLine.edge))).toEqual([
          { x: [0, 100], y: Array(2).fill(round(-(10 - attach) - allowance(90) / 2)), z: [0, 0] },
        ]);
        expect(excessOf(pattern, model)).toBeCloseTo(stretch(90, 100), 4);
      });
    });

    describe("a mirrored part", () => {
      it("a flanged tab mirrored as a new body: the same flat, its bend line mirrored too", () => {
        sheetMetal(2);
        const base = (basePlate() as Chain).new();
        const f = flange(20, topShort(base));
        repeat("mirror", plane("yz", 150) as never, base, f);
        const scene = render();
        const models = modelsOf(scene);
        expect(models).toHaveLength(2);
        const patterns = models.map(model => FlatPattern.of(model, { scene }));
        const setback = BendMath.setback(90, R, T);
        for (const [i, pattern] of patterns.entries()) {
          expectSound(pattern);
          expect(pattern.size.width).toBeCloseTo(100 - setback + allowance(90) + 16, 9);
          expect(pattern.bendLines.map(bendLine => bendLine.up)).toEqual([false]);
          expect(excessOf(pattern, models[i])).toBeCloseTo(stretch(90, 60), 6);
        }
        expect(patterns.map(pattern => boxOf(pattern.bendLines[0].edge).x[0]).sort((a, b) => a - b)).toEqual([
          round(setback - allowance(90) / 2),
          round(300 - setback + allowance(90) / 2),
        ]);
        expect(areaOf(patterns[1])).toBeCloseTo(areaOf(patterns[0]), 6);
      });

      it("mirrored through its own plane: side A turns over, the bend still folds towards it", () => {
        sheetMetal(2);
        const fixture = SheetFixtures.L(46, 26, 40, { at: [0, 0, 10] }).new() as SheetFixture;
        repeat("mirror", "xy", fixture);
        const scene = render();
        const patterns = modelsOf(scene).map(model => FlatPattern.of(model, { scene }));
        expect(patterns.map(pattern => pattern.plane.normal.z).map(round).sort()).toEqual([-1, 1]);
        expect(patterns.map(pattern => pattern.bendLines.map(bendLine => bendLine.up))).toEqual([[true], [true]]);
        expect(patterns.map(pattern => round(pattern.size.width))).toEqual(Array(2).fill(round(46 + 26 + allowance(90))));
      });
    });
  });

  describe("caching", () => {
    const build = (unrelated: number | null) => {
      sheetMetal(2);
      if (unrelated !== null) {
        sketch("xy", () => { testRect(unrelated, 10, { at: [-200, -200] }); });
        extrude(10).new();
      }
      flange(20, basePlate().endEdges()).cornerRelief("closed");
      const scene = render();
      const solid = solidsOf(scene).find(candidate => !SheetModel.isFailure(SheetModel.of(candidate, scene)))!;
      const model = SheetModel.of(solid, scene) as SheetModel;
      return { scene, model };
    };

    it("gives the same pattern twice; a fresh unfolding is the same result", () => {
      const { scene, model } = build(null);
      const first = FlatPattern.of(model, { scene });
      expect(FlatPattern.of(model, { scene })).toBe(first);
      // Disposing a cached pattern leaves it to the cache.
      first.dispose();
      expect(first.faces[0].getShape().IsNull()).toBe(false);
      const again = FlatPattern.unfold(model, { scene });
      try {
        expect(again).not.toBe(first);
        expect(described(again)).toEqual(described(first));
      } finally {
        again.dispose();
      }
      // Another fixed face is another pattern.
      expect(FlatPattern.of(model, { scene, fixed: model.walls[0].facesB[0] })).not.toBe(first);
    });

    it("gives the same result after an unrelated edit elsewhere in the file", () => {
      const before = described(FlatPattern.of(build(12).model));
      fresh();
      expect(described(FlatPattern.of(build(31).model))).toEqual(before);
    });

    it("keeps the last few patterns of a solid laid on many faces, the one asked for again among them (#125)", () => {
      const { scene, model } = build(null);
      // A base and four flanges, either side down: ten patterns of one solid.
      const sides = model.walls.flatMap(wall => [{ wall: wall.id, side: "a" as const }, { wall: wall.id, side: "b" as const }]);
      expect(sides.length).toBeGreaterThan(8);
      const kept = FlatPattern.of(model, { scene, fixed: sides[0] });
      const dropped = FlatPattern.of(model, { scene, fixed: sides[1] });
      for (const fixed of sides.slice(2)) {
        // Asked for between every other: never the one asked for longest ago.
        expect(FlatPattern.of(model, { scene, fixed: sides[0] })).toBe(kept);
        // The pattern answered with is never the one freed to make room.
        expect(FlatPattern.of(model, { scene, fixed }).faces[0].isReleased()).toBe(false);
      }
      expect(kept.faces[0].isReleased()).toBe(false);
      expect(dropped.faces[0].isReleased()).toBe(true);
      // Asked for again, it is unfolded again.
      const again = FlatPattern.of(model, { scene, fixed: sides[1] });
      expect(again).not.toBe(dropped);
      expect(again.faces[0].isReleased()).toBe(false);
    });

    it("remembers a refusal, and clearCache forgets everything", () => {
      sheetMetal(2);
      basePlate();
      sketch("xy", () => { circle([50, 30], 10); });
      extrude(5);
      const scene = render();
      const [model] = modelsOf(scene);
      let first: unknown = null;
      try {
        FlatPattern.of(model, { scene });
      } catch (error) {
        first = error;
      }
      expect(first).toBeInstanceOf(FlatPatternError);
      expect(() => FlatPattern.of(model, { scene })).toThrow(first as Error);
      FlatPattern.clearCache();
      let second: unknown = null;
      try {
        FlatPattern.of(model, { scene });
      } catch (error) {
        second = error;
      }
      expect(second).not.toBe(first);
      expect((second as FlatPatternError).diagnostic).toBe((first as FlatPatternError).diagnostic);
    });
  });

  describe("the kernel", () => {
    /**
     * Every kernel object made while `run` runs: embind makes each handle
     * with `Object.create` from a prototype descending from its ClassHandle.
     * Answers the ones not deleted when `run` returns.
     */
    function undeleted(run: () => void): number {
      const oc = getOC();
      const probe = new oc.gp_Pnt(0, 0, 0);
      let base: object = Object.getPrototypeOf(probe);
      while (Object.getPrototypeOf(base) !== Object.prototype) {
        base = Object.getPrototypeOf(base);
      }
      probe.delete();
      const made: { isDeleted(): boolean }[] = [];
      const create = Object.create;
      Object.create = function (prototype: object | null, properties?: PropertyDescriptorMap) {
        const handle = properties === undefined ? create(prototype) : create(prototype, properties);
        if (prototype !== null && (prototype === base || Object.prototype.isPrototypeOf.call(base, prototype))) {
          made.push(handle);
        }
        return handle;
      } as typeof Object.create;
      try {
        run();
      } finally {
        Object.create = create;
      }
      return made.filter(handle => !handle.isDeleted()).length;
    }

    it("the ledger sees a handle left undeleted", () => {
      let kept: { delete(): void } | null = null;
      expect(undeleted(() => { kept = new (getOC().gp_Pnt)(1, 2, 3); })).toBe(1);
      kept!.delete();
    });

    const parts: [string, () => void, Omit<FlatPatternOptions, 'scene'>?][] = [
      ["a tray (square reliefs)", () => { flange(20, basePlate().endEdges()); }],
      ["a tray with closed corners (mitred bends)", () => { flange(20, basePlate().endEdges()).cornerRelief("closed"); }],
      ["an L with a hole across its bend", () => {
        SheetFixtures.L(46, 26, 40);
        sketch("xy", () => { testRect(20, 10, { at: [40, 15] }); });
        extrude(20).symmetric().remove();
      }],
      ["a profile of arcs only", () => { contourFlange(sketch("xz", () => { arc([0, 0], [40, 0], [20, 0]); })).distance(50); }],
      ["a tray leaning out at 60° (mitred walls)", () => { flange(20, basePlate().endEdges()).angle(60); }],
      ["a wall with a hole drilled across its bend line (the two skins' openings differ)", () => {
        flange(30, topShort(basePlate(50, 40)));
        sketch("yz", () => { circle([20, 4.5], 4); });
        extrude(200).symmetric().remove();
      }],
      ["a countersunk hole", () => {
        const base = basePlate();
        flange(30, topShort(base));
        hole(6, base.endFaces().center()).countersink(8, 90);
      }],
      ["an outline with a step (a cut)", () => { flange(20, (tab(sketch("xy", () => { testL(); })) as Chain).endEdges(3)); }],
    ];
    for (const [name, build] of parts) {
      it(`unfolding ${name} leaves no kernel object behind`, () => {
        sheetMetal(2);
        build();
        const { model } = unfold(render());
        // Once first, so whatever the scene's faces cache for themselves is made before the count.
        FlatPattern.unfold(model).dispose();
        expect(undeleted(() => FlatPattern.unfold(model).dispose())).toBe(0);
      });
    }

    it("a refusal leaves no kernel object behind either", () => {
      sheetMetal(2);
      const plate = polygonPlate([[0, 0], [100, 0], [100, 60], [60, 60], [60, 20], [40, 20], [40, 60], [0, 60]]);
      flange(30, plate.endEdges(4));
      const [model] = modelsOf(render());
      expect(refusalOf(model).reason).toBe('overlap');
      expect(undeleted(() => expect(refusalOf(model).reason).toBe('overlap'))).toBe(0);
    });

    it("unfolds the tray well under 200 ms", () => {
      sheetMetal(2);
      flange(20, basePlate().endEdges());
      const { model } = unfold(render());
      FlatPattern.unfold(model).dispose();
      const times: number[] = [];
      for (let i = 0; i < 5; i++) {
        const start = performance.now();
        FlatPattern.unfold(model).dispose();
        times.push(performance.now() - start);
      }
      times.sort((a, b) => a - b);
      expect(times[2]).toBeLessThan(200);
    });
  });
});
