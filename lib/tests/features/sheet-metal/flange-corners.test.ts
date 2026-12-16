import { describe, it, expect } from "vitest";
import { setupOC, render } from "../../setup.js";
import { getSceneManager } from "../../../scene-manager.js";
import sheetMetal from "../../../core/sheet-metal/sheet-metal.js";
import tab from "../../../core/sheet-metal/tab.js";
import flange from "../../../core/sheet-metal/flange.js";
import sketch from "../../../core/sketch.js";
import plane from "../../../core/plane.js";
import repeat from "../../../core/repeat.js";
import { line } from "../../../core/2d/index.js";
import { coincident, fix } from "../../../core/constraints/index.js";
import type { Face } from "../../../common/face.js";
import type { Solid } from "../../../common/solid.js";
import type { SceneObject } from "../../../common/scene-object.js";
import type { Scene } from "../../../rendering/scene.js";
import { Vector3d } from "../../../math/vector3d.js";
import { Point } from "../../../math/point.js";
import { ShapeOps } from "../../../oc/shape-ops.js";
import { ShapeProps } from "../../../oc/props.js";
import { ShapeValidator } from "../../../oc/shape-validator.js";
import { ShapeInterference } from "../../../oc/shape-interference.js";
import { FaceOps } from "../../../oc/face-ops.js";
import { FaceQuery } from "../../../oc/face-query.js";
import { Explorer } from "../../../oc/explorer.js";
import { EdgeQuery } from "../../../oc/edge-query.js";
import { RulesLookup } from "../../../features/sheet-metal/rules-lookup.js";
import { SheetModel, type SheetModelFailure } from "../../../features/sheet-metal/sheet-model.js";
import { Flange } from "../../../features/sheet-metal/flange.js";
import { testRect, testL } from "../../helpers/profiles.js";
import { expectOptionsCarried } from "../../helpers/option-contract.js";
import { radiusOf } from "../../helpers/sheet-metal-fixtures.js";
import { buildFeatureGhost, type FlangeGhostRequest } from "../../../rendering/feature-ghost.js";
import { DEFAULT_MESH_CONFIG } from "../../../oc/mesh.js";
import { ghostBox } from "../../helpers/swept-surfaces.js";

type Chain = any;
const object = (value: unknown) => value as SceneObject;
const round = (value: number) => Math.round(value * 1e6) / 1e6 + 0;

const T = 2;
const R = 2;
const GAP = 0.1;
/** Along the edge, how far a wall stops short of a 90° corner's bisector at a depth d: d + this. */
const MITRE_OFFSET = GAP / Math.SQRT2;
/** The cross-section of a 20 mm flange at 90°, material inside, t = r = 2: a quarter ring of radii 2 and 4, and a wall 16 past it. */
const BEND_AREA = Math.PI / 4 * ((R + T) ** 2 - R ** 2);
const SECTION = BEND_AREA + 16 * T;
/**
 * The section's first moment about the plane of its edge, depth d measured
 * into the plate: the wall's (d from 0 to 2, 16 high) and the bend's — its
 * centre 4 in, `4·area − ∫ρ² dρ ∫ sin φ dφ`.
 */
const BEND_MOMENT = 4 * BEND_AREA - ((R + T) ** 3 - R ** 3) / 3;
const MOMENT = 16 * T * T / 2 + BEND_MOMENT;
/** A corner relief at a 90° corner of two such bends: centred 4 in from each edge, reaching r + t = 4 each way. */
const RELIEF_REACH = R + T;
const CROSSING = 4;

function fresh() {
  getSceneManager().startScene();
  getSceneManager().setCurrentFile("");
}

function solidsOf(scene: Scene): Solid[] {
  return scene.getAllSceneObjects()
    .filter(o => !o.isContainer())
    .flatMap(o => o.getShapes())
    .filter(shape => shape.isSolid()) as Solid[];
}

function errorsOf(scene: Scene): string[] {
  return scene.getAllSceneObjects().flatMap(o => o.getError() ? [`${o.getType()}: ${o.getError()}`] : []);
}

const volumeOf = (solid: Solid) => ShapeProps.getProperties(solid.getShape()).volumeMm3;
const areaOf = (face: Face) => ShapeProps.measure(face).surfaceAreaMm2!;

function boxOf(shape: Solid | Face) {
  const box = ShapeOps.getExactBoundingBox(shape.getShape());
  return {
    x: [round(box.minX), round(box.maxX)],
    y: [round(box.minY), round(box.maxY)],
    z: [round(box.minZ), round(box.maxZ)],
  };
}

function modelOf(scene: Scene, solid?: Solid): SheetModel {
  expect(errorsOf(scene)).toEqual([]);
  const solids = solidsOf(scene);
  if (!solid) {
    expect(solids).toHaveLength(1);
  }
  const answer = SheetModel.of(solid ?? solids[0], scene);
  if (SheetModel.isFailure(answer)) {
    throw new Error(`no sheet model: ${(answer as SheetModelFailure).reason}`);
  }
  return answer;
}

function expectValidSolid(solid: Solid) {
  expect(ShapeValidator.validate(solid.getShape()).findings).toEqual([]);
}

/** A 100 × 60 base tab on XY, 2 thick, bottom at z = 0 (side A). Its top edges, endEdges(0..3): x = 0, y = 0, x = 100, y = 60. */
function basePlate(width = 100, depth = 60): Chain {
  const s = sketch("xy", () => { testRect(width, depth); });
  return tab(s);
}

/** A tab on a closed polygon. */
function polygonPlate(points: [number, number][]): Chain {
  const s = sketch("xy", () => {
    const lines = points.map((p, i) => line(p, points[(i + 1) % points.length]));
    lines.forEach((l, i) => coincident(l.end(), lines[(i + 1) % lines.length].start()));
    fix(lines[0].start(), points[0]);
  });
  return tab(s);
}

/** The L of `testL`: its top edges endEdges(0..5) run (0,60)→(0,0)→(60,0)→(60,20)→(20,20)→(20,60)→(0,60); the inside corner is (20, 20). */
function lPlate(): Chain {
  const s = sketch("xy", () => { testL(); });
  return tab(s);
}

/**
 * Test only: the statement's new walls rebuilt from the plan it stored, as
 * separate solids, and the volume each pair shares — none, when the corners
 * did their work.
 */
function sharedBetweenWalls(f: unknown): number[] {
  const plan = (f as Flange).builtPlan()!;
  const walls = Flange.buildWalls(plan, T);
  try {
    const shared: number[] = [];
    for (let i = 0; i < walls.length; i++) {
      for (let j = i + 1; j < walls.length; j++) {
        shared.push(round(ShapeInterference.commonVolume(walls[i].solid.getShape(), walls[j].solid.getShape())));
      }
    }
    return shared;
  } finally {
    walls.forEach(Flange.disposeWall);
  }
}

/**
 * Test only: the planar faces of the solid square to `normal` within `near`
 * of `corner` in plan — the two trimmed ends meeting at a corner — and the
 * distance between their planes.
 */
function endsAt(solid: Solid, corner: [number, number], normal: Vector3d, near = 6) {
  const faces = solid.getFaces().filter(face => {
    const plane = FaceOps.tryGetPlane(face);
    if (!plane || Math.abs(Math.abs(plane.normal.dot(normal)) - 1) > 1e-9) {
      return false;
    }
    const box = boxOf(face);
    return Math.abs((box.x[0] + box.x[1]) / 2 - corner[0]) < near && Math.abs((box.y[0] + box.y[1]) / 2 - corner[1]) < near;
  });
  const planes = faces.map(face => FaceOps.getPlane(face));
  return { count: faces.length, distance: planes.length === 2 ? round(planes[0].distanceToPlane(planes[1])) : NaN, faces };
}

/** Test only: every new wall and bend of the model stands as recorded — the wall's sides one thickness apart, the bend's faces coaxial cylinders of r and r + t. */
function expectRecordHolds(model: SheetModel, radius = R) {
  for (const wall of model.walls.slice(1)) {
    const a = FaceOps.getPlane(wall.facesA[0]);
    const b = FaceOps.getPlane(wall.facesB[0]);
    expect(Math.abs(a.normal.dot(b.normal))).toBeCloseTo(1, 9);
    expect(a.distanceToPlane(b)).toBeCloseTo(model.thickness, 9);
  }
  for (const bend of model.bends) {
    const faces = [...bend.facesA, ...bend.facesB];
    expect(faces.map(face => FaceQuery.forBuilding.surfaceType(face))).toEqual(['cylinder', 'cylinder']);
    const radii = faces.map(face => radiusOf(face)).sort((x, y) => x - y);
    expect(radii[0]).toBeCloseTo(radius, 9);
    expect(radii[1]).toBeCloseTo(radius + model.thickness, 9);
    const [one, other] = faces.map(face => FaceOps.axialSurfaceAxis(face)!);
    expect(Math.abs(one.direction.dot(other.direction))).toBeCloseTo(1, 9);
    expect(one.distanceToPoint(other.origin)).toBeCloseTo(0, 9);
  }
}

/** The mitred, closed tray of 20 mm walls on the 100 × 60 plate: the base trimmed 4 all round, each wall short of each bisector by d + g'. */
const CLOSED_TRAY = 92 * 52 * 2 + 2 * (100 + 60) * SECTION - 8 * (MOMENT + MITRE_OFFSET * SECTION);
/** What a corner relief takes from the mitred bends at one corner: each bend from its mitre to 8 along its edge. */
const BENDS_TAKEN = 2 * (8 * BEND_AREA - BEND_MOMENT - MITRE_OFFSET * BEND_AREA);

describe("flange on several edges", () => {
  setupOC();

  describe("the four sides of a plate: a tray", () => {
    it("is one valid solid: 5 walls, 4 bends, each bend joining the base and its own wall", () => {
      sheetMetal(2);
      const base = basePlate();
      const f = flange(20, base.endEdges());
      const scene = render();
      const model = modelOf(scene);
      expectValidSolid(model.solid);
      expect(model.walls).toHaveLength(5);
      expect(model.bends).toHaveLength(4);
      expect(model.bends.map(bend => bend.walls)).toEqual([[0, 1], [0, 2], [0, 3], [0, 4]]);
      expect(model.walls.slice(1).every(wall => wall.feature === object(f))).toBe(true);
      expect(model.bends.map(bend => [bend.radius, bend.angle, bend.kFactor, bend.up])).toEqual(Array(4).fill([2, 90, 0.45, false]));
      expect(boxOf(model.solid)).toEqual({ x: [0, 100], y: [0, 60], z: [0, 20] });
      expect(object(f).getWarnings()).toEqual([]);
    });

    it("its volume is the hand-computed one: mitred walls, square corner reliefs", () => {
      sheetMetal(2);
      const base = basePlate();
      flange(20, base.endEdges());
      const model = modelOf(render());
      // Each relief: a 4 × 4 square of the base, and both bends taken back to 8 from the corner.
      expect(volumeOf(model.solid)).toBeCloseTo(CLOSED_TRAY - 4 * 4 * 4 * 2 - 4 * BENDS_TAKEN, 3);
    });

    it("no two walls share any volume, and the base wall is not shared by any", () => {
      sheetMetal(2);
      const base = basePlate();
      const f = flange(20, base.endEdges());
      render();
      expect(sharedBetweenWalls(f)).toEqual([0, 0, 0, 0, 0, 0]);
    });

    it("the mitred ends at a corner are two parallel faces the rules' gap apart, on the corner's bisector", () => {
      sheetMetal(2);
      const base = basePlate();
      flange(20, base.endEdges());
      const model = modelOf(render());
      const bisector = new Vector3d(1, -1, 0).normalize();
      for (const corner of [[0, 0], [100, 60]] as [number, number][]) {
        const ends = endsAt(model.solid, corner, bisector);
        expect(ends.count).toBe(2);
        expect(ends.distance).toBeCloseTo(GAP, 6);
      }
      const other = endsAt(model.solid, [100, 0], new Vector3d(1, 1, 0).normalize());
      expect(other.distance).toBeCloseTo(GAP, 6);
    });

    it(".gap(0.5) keeps the mitred ends 0.5 apart", () => {
      sheetMetal(2);
      const base = basePlate();
      (flange(20, base.endEdges()) as Chain).gap(0.5);
      const model = modelOf(render());
      expect(endsAt(model.solid, [0, 0], new Vector3d(1, -1, 0).normalize()).distance).toBeCloseTo(0.5, 6);
    });

    it("the rules' gap is the default: sheetMetal(2).gap(0.3)", () => {
      sheetMetal(2).gap(0.3);
      const base = basePlate();
      flange(20, base.endEdges());
      const model = modelOf(render());
      expect(endsAt(model.solid, [0, 0], new Vector3d(1, -1, 0).normalize()).distance).toBeCloseTo(0.3, 6);
    });

    it("the solid agrees with its record: walls one thickness thick, bends coaxial cylinders of r and r + t", () => {
      sheetMetal(2);
      const base = basePlate();
      flange(20, base.endEdges());
      expectRecordHolds(modelOf(render()));
    });

    it("a list of edges builds the same tray as the selection that holds them all", () => {
      sheetMetal(2);
      const base = basePlate();
      flange(20, [base.endEdges(0), base.endEdges(1), base.endEdges(2), base.endEdges(3)]);
      const listed = volumeOf(modelOf(render()).solid);
      fresh();
      sheetMetal(2);
      const again = basePlate();
      flange(20, again.endEdges());
      expect(volumeOf(modelOf(render()).solid)).toBeCloseTo(listed, 6);
    });

    it("an edge given twice is taken once", () => {
      sheetMetal(2);
      const base = basePlate();
      flange(20, [base.endEdges(), base.endEdges(1)]);
      expect(modelOf(render()).walls).toHaveLength(5);
    });
  });

  describe("corner relief", () => {
    const trayWith = (relief: 'square' | 'round' | 'closed') => {
      fresh();
      sheetMetal(2);
      const base = basePlate();
      (flange(20, base.endEdges()) as Chain).cornerRelief(relief);
      return modelOf(render());
    };

    it("square: a 4 × 4 square notch at each corner of the base, the bends cut back square", () => {
      const model = trayWith('square');
      expectValidSolid(model.solid);
      const top = model.walls[0].facesB;
      expect(top).toHaveLength(1);
      // The trimmed base, 92 × 52, less a 4 × 4 square at each corner: 4 sides and 2 edges per notch.
      expect(top[0].getEdges()).toHaveLength(12);
      expect(areaOf(top[0])).toBeCloseTo(92 * 52 - 4 * 16, 4);
      // Each bend runs between the reliefs, 8 in from each corner.
      expect(model.bends.map(bend => round(bend.length))).toEqual([44, 84, 44, 84]);
      expect(volumeOf(model.solid)).toBeCloseTo(CLOSED_TRAY - 4 * 32 - 4 * BENDS_TAKEN, 3);
    });

    it("round: a quarter disc of radius 4 at each corner of the base, the bends cut back as far", () => {
      const model = trayWith('round');
      expectValidSolid(model.solid);
      const top = model.walls[0].facesB[0];
      // 4 sides and one arc per corner.
      expect(top.getEdges()).toHaveLength(8);
      expect(areaOf(top)).toBeCloseTo(92 * 52 - 4 * Math.PI * 16 / 4, 4);
      expect(top.getEdges().filter(edge => !EdgeQuery.isLineEdge(edge))).toHaveLength(4);
      expect(model.bends.map(bend => round(bend.length))).toEqual([44, 84, 44, 84]);
      expect(volumeOf(model.solid)).toBeCloseTo(CLOSED_TRAY - 4 * 2 * 4 * Math.PI - 4 * BENDS_TAKEN, 3);
    });

    it("closed: no cut; the mitred bends meet the gap apart and the base keeps its corners", () => {
      const model = trayWith('closed');
      expectValidSolid(model.solid);
      const top = model.walls[0].facesB[0];
      expect(areaOf(top)).toBeCloseTo(92 * 52, 4);
      expect(volumeOf(model.solid)).toBeCloseTo(CLOSED_TRAY, 3);
      // The bends are mitred too: their ends are on the bisector, the gap apart.
      expect(endsAt(model.solid, [0, 0], new Vector3d(1, -1, 0).normalize()).distance).toBeCloseTo(GAP, 6);
    });

    it("the rules' corner relief is used unless the statement says otherwise", () => {
      sheetMetal(2).cornerRelief("round");
      const base = basePlate();
      flange(20, base.endEdges());
      const model = modelOf(render());
      expect(model.walls[0].facesB[0].getEdges()).toHaveLength(8);
    });

    it("its reach follows the bend: radius 1 cuts 3 each way", () => {
      sheetMetal(2);
      const base = basePlate();
      (flange(20, base.endEdges()) as Chain).radius(1);
      const model = modelOf(render());
      expectValidSolid(model.solid);
      // The bends start 3 in; the reliefs are centred there and reach 3: the bends run from 6 to 94 and 6 to 54.
      expect(model.bends.map(bend => round(bend.length))).toEqual([48, 88, 48, 88]);
      expect(areaOf(model.walls[0].facesB[0])).toBeCloseTo(94 * 54 - 4 * 9, 4);
      expectRecordHolds(model, 1);
    });
  });

  describe("every corner relief, mitred and square", () => {
    for (const relief of ['square', 'round', 'closed'] as const) {
      for (const miter of [true, false]) {
        it(`${relief}, ${miter ? 'mitred' : 'square ends'}: one valid solid, 5 walls and 4 bends, the walls apart, as recorded`, () => {
          sheetMetal(2);
          const base = basePlate();
          const f = (flange(20, base.endEdges()) as Chain).cornerRelief(relief).miter(miter);
          const model = modelOf(render());
          expectValidSolid(model.solid);
          expect(model.walls).toHaveLength(5);
          expect(model.bends.map(bend => bend.walls)).toEqual([[0, 1], [0, 2], [0, 3], [0, 4]]);
          expect(sharedBetweenWalls(f)).toEqual([0, 0, 0, 0, 0, 0]);
          expect(object(f).getWarnings()).toEqual([]);
          expectRecordHolds(model);
        });
      }
    }
  });

  describe(".miter(false)", () => {
    it("ends each wall square, each short of the other's bend line by half the gap: walls apart, the corner open", () => {
      sheetMetal(2);
      const base = basePlate();
      const f = (flange(20, base.endEdges()) as Chain).miter(false);
      const scene = render();
      const model = modelOf(scene);
      expectValidSolid(model.solid);
      expect(model.walls).toHaveLength(5);
      expect(sharedBetweenWalls(f)).toEqual([0, 0, 0, 0, 0, 0]);
      // The ends are square to their edges, 4.05 from each corner.
      expect(boxOf(model.walls[2].facesB[0]).x).toEqual([4.05, 95.95]);
      expect(boxOf(model.walls[1].facesB[0]).y).toEqual([4.05, 55.95]);
      // The wall along y = 0 ends on the plane x = 4.05.
      const square = endsAt(model.solid, [4.05, 1], new Vector3d(1, 0, 0), 3);
      expect(square.count).toBe(1);
      expect(boxOf(square.faces[0]).x).toEqual([4.05, 4.05]);
      expect(endsAt(model.solid, [0, 0], new Vector3d(1, -1, 0).normalize()).count).toBe(0);
      expect(object(f).getWarnings()).toEqual([]);
      // The square reliefs take the bends from 4.05 to 8.
      const sweeps = 2 * (100 - 8.1) + 2 * (60 - 8.1);
      expect(volumeOf(model.solid)).toBeCloseTo(92 * 52 * 2 - 4 * 32 + sweeps * SECTION - 8 * (8 - 4.05) * BEND_AREA, 3);
    });

    it("square ends without a corner relief", () => {
      sheetMetal(2);
      const base = basePlate();
      (flange(20, base.endEdges()) as Chain).miter(false).cornerRelief("closed");
      const model = modelOf(render());
      expectValidSolid(model.solid);
      const sweeps = 2 * (100 - 8.1) + 2 * (60 - 8.1);
      expect(volumeOf(model.solid)).toBeCloseTo(92 * 52 * 2 + sweeps * SECTION, 3);
    });
  });

  describe("two neighbouring edges where no mitre can be made", () => {
    it("a top edge and a bottom edge meeting at a corner: square ends with the gap, and a warning naming the corner", () => {
      sheetMetal(2);
      const base = basePlate();
      // The top edge along y = 0 bends up, the bottom edge along x = 0 bends down.
      const f = flange(20, [base.endEdges(1), base.startEdges(0)]);
      const scene = render();
      const model = modelOf(scene);
      expectValidSolid(model.solid);
      expect(model.walls).toHaveLength(3);
      expect(model.bends.map(bend => bend.up)).toEqual([false, true]);
      expect(object(f).getWarnings()).toEqual([
        "flange: the corner at (0, 0, 2) is between edges on opposite sides of the sheet; its walls end square there, 0.1 mm apart.",
      ]);
      expect(sharedBetweenWalls(f)).toEqual([0]);
      expect(boxOf(model.walls[1].facesB[0]).x).toEqual([4.05, 100]);
      expect(boxOf(model.walls[2].facesA[0]).y).toEqual([4.05, 60]);
      expect(boxOf(model.solid).z).toEqual([-18, 20]);
      // Both trims, the square relief at the corner, the walls from 4.05, their bends from 8.
      const base_ = 12000 - 800 - 480 + 32 - 32;
      expect(volumeOf(model.solid)).toBeCloseTo(base_ + (100 - 4.05 + 60 - 4.05) * SECTION - 2 * (8 - 4.05) * BEND_AREA, 3);
    });
  });

  describe("a flange next to an earlier one", () => {
    it("gets a corner relief where its bend meets the earlier bend, found through the sheet model; both bends are cut back", () => {
      sheetMetal(2);
      const base = basePlate();
      const first = flange(20, base.endEdges(0));
      const second = flange(20, base.endEdges(1));
      const scene = render();
      const model = modelOf(scene);
      expectValidSolid(model.solid);
      expect(model.walls).toHaveLength(3);
      expect(model.bends).toHaveLength(2);
      expect(model.bends[0].feature).toBe(first);
      expect(model.bends[1].feature).toBe(second);
      expect(model.bends.map(bend => bend.walls)).toEqual([[0, 1], [0, 2]]);
      // The relief is centred where the bend lines cross (4, 4) and reaches 4: the earlier bend now starts at y = 8, the new one at x = 8.
      expect(round(model.bends[0].length)).toBe(52);
      expect(round(model.bends[1].length)).toBe(92);
      const top = model.walls[0].facesB[0];
      expect(areaOf(top)).toBeCloseTo(96 * 56 - 16, 4);
      // The earlier flange, the new one, the 4 × 4 square of base, and each bend's stretch of 4 and 8 the relief took.
      expect(volumeOf(model.solid)).toBeCloseTo(
        96 * 60 * 2 + 60 * SECTION - 96 * 4 * 2 + 96 * SECTION - 32 - 4 * BEND_AREA - 8 * BEND_AREA, 3);
      expect(object(second).getWarnings()).toEqual([]);
    });

    it("closed: no relief; the new flange keeps the gap from the earlier bend", () => {
      sheetMetal(2);
      const base = basePlate();
      flange(20, base.endEdges(0));
      (flange(20, base.endEdges(1)) as Chain).cornerRelief("closed");
      const model = modelOf(render());
      expectValidSolid(model.solid);
      expect(boxOf(model.walls[2].facesB[0]).x).toEqual([4.1, 100]);
      expect(volumeOf(model.solid)).toBeCloseTo(96 * 60 * 2 + 60 * SECTION - 96 * 4 * 2 + (96 - GAP) * SECTION, 3);
    });

    it("a round relief there cuts a quarter disc out of the base", () => {
      sheetMetal(2);
      const base = basePlate();
      flange(20, base.endEdges(0));
      (flange(20, base.endEdges(1)) as Chain).cornerRelief("round");
      const model = modelOf(render());
      expectValidSolid(model.solid);
      expect(areaOf(model.walls[0].facesB[0])).toBeCloseTo(96 * 56 - 4 * Math.PI, 4);
    });
  });

  describe("partial width on each edge", () => {
    it(".inset(10, 10): each wall inset on its own edge, a bend relief at each end, no mitre", () => {
      sheetMetal(2);
      const base = basePlate();
      const f = (flange(20, base.endEdges()) as Chain).inset(10, 10);
      const model = modelOf(render());
      expectValidSolid(model.solid);
      expect(model.walls).toHaveLength(5);
      expect(boxOf(model.walls[2].facesB[0]).x).toEqual([10, 90]);
      expect(boxOf(model.walls[1].facesB[0]).y).toEqual([10, 50]);
      expect(object(f).getWarnings()).toEqual([]);
      expect(sharedBetweenWalls(f)).toEqual([0, 0, 0, 0, 0, 0]);
      // Each trim 4 deep over 80 or 40; eight rectangle reliefs 2 wide, 5 deep.
      expect(volumeOf(model.solid)).toBeCloseTo(12000 - 2 * (80 + 40) * 4 * 2 - 8 * 2 * 5 * 2 + 2 * (80 + 40) * SECTION, 3);
    });
  });

  describe("an outline with a step", () => {
    it("a full-width flange whose bend ends beside material that stays flat gets a bend relief there", () => {
      sheetMetal(2);
      const base = lPlate();
      // The inner edge along y = 20, from x = 60 to 20: at (20, 20) the plate goes on, up the inner edge x = 20.
      const f = flange(20, base.endEdges(3));
      const model = modelOf(render());
      expectValidSolid(model.solid);
      expect(model.walls).toHaveLength(2);
      expect(object(f).getWarnings()).toEqual([]);
      const top = model.walls[0].facesB[0];
      // The L (2000) less the 40 × 4 trim and a relief 2 wide, 5 deep, past (20, 20) along -x.
      expect(areaOf(top)).toBeCloseTo(2000 - 160 - 10, 4);
      expect(volumeOf(model.solid)).toBeCloseTo(4000 - 320 - 20 + 40 * SECTION, 3);
    });
  });

  describe("an inside corner", () => {
    it("is not mitred: the walls end square, the gap apart, each with a bend relief into the corner, and a warning names it", () => {
      sheetMetal(2);
      const base = lPlate();
      const f = flange(20, [base.endEdges(3), base.endEdges(4)]);
      const model = modelOf(render());
      expectValidSolid(model.solid);
      expect(model.walls).toHaveLength(3);
      expect(object(f).getWarnings()).toEqual([
        "flange: the corner at (20, 20, 2) is an inside corner; its walls end square there, 0.1 mm apart.",
      ]);
      expect(sharedBetweenWalls(f)).toEqual([0]);
      expect(boxOf(model.walls[1].facesB[0]).x).toEqual([20.05, 60]);
      expect(boxOf(model.walls[2].facesB[0]).y).toEqual([20.05, 60]);
      // Two trims of 40 × 4, two reliefs of 2 × 5 overlapping in 2 × 2, two walls of 39.95.
      expect(volumeOf(model.solid)).toBeCloseTo(4000 - 640 - (20 - 4) * 2 + 79.9 * SECTION, 3);
    });

    it("the whole L outline: outside corners mitred, the inside one square with the warning", () => {
      sheetMetal(2);
      const base = lPlate();
      const f = flange(20, base.endEdges());
      const model = modelOf(render());
      expectValidSolid(model.solid);
      expect(model.walls).toHaveLength(7);
      expect(model.bends).toHaveLength(6);
      expect(object(f).getWarnings()).toHaveLength(1);
      expect(sharedBetweenWalls(f).every(shared => shared === 0)).toBe(true);
      expect(endsAt(model.solid, [0, 0], new Vector3d(1, -1, 0).normalize()).distance).toBeCloseTo(GAP, 6);
    });
  });

  describe("other corners, angles and positions", () => {
    const hexagon = [0, 60, 120, 180, 240, 300].map(a => [50 + 40 * Math.cos(a * Math.PI / 180), 50 + 40 * Math.sin(a * Math.PI / 180)] as [number, number]);
    const triangle: [number, number][] = [[0, 0], [100, 0], [50, 50 * Math.sqrt(3)]];

    for (const [name, points, length, walls] of [['a hexagon (120° corners)', hexagon, 15, 7], ['a triangle (60° corners)', triangle, 10, 4]] as const) {
      it(`${name}: every corner mitred, the walls apart`, () => {
        sheetMetal(2);
        const base = polygonPlate(points as [number, number][]);
        const f = flange(length, base.endEdges());
        const model = modelOf(render());
        expectValidSolid(model.solid);
        expect(model.walls).toHaveLength(walls);
        expect(model.bends).toHaveLength(walls - 1);
        expect(object(f).getWarnings()).toEqual([]);
        expect(sharedBetweenWalls(f).every(shared => shared === 0)).toBe(true);
        expectRecordHolds(model);
      });
    }

    it("the hexagon's mitred ends are the gap apart, on the bisector of the corner at (90, 50)", () => {
      sheetMetal(2);
      const base = polygonPlate(hexagon);
      flange(15, base.endEdges());
      const model = modelOf(render());
      // The edges meeting at (90, 50) run at ±60° from it: their bisector is the x axis, the mitre square to y.
      expect(endsAt(model.solid, [88, 50], new Vector3d(0, 1, 0)).distance).toBeCloseTo(GAP, 6);
    });

    const variants: [string, (f: Chain) => Chain, number[]][] = [
      ['at 60°', f => f.angle(60), [0, 20]],
      ['at 120°', f => f.angle(120), [0, 20]],
      ['material outside', f => f.position('material-outside'), [-2, 102]],
      ['bend outside', f => f.position('bend-outside'), [-4, 104]],
      ['flipped', f => f.flip(), [0, 100]],
    ];
    for (const [name, change, xs] of variants) {
      it(`a tray ${name}: valid, mitred the gap apart, the walls apart`, () => {
        sheetMetal(2);
        const base = basePlate();
        const f = change(flange(20, base.endEdges()));
        const model = modelOf(render());
        expectValidSolid(model.solid);
        expect(model.walls).toHaveLength(5);
        expect(sharedBetweenWalls(f).every(shared => shared === 0)).toBe(true);
        expect(endsAt(model.solid, [0, 0], new Vector3d(1, -1, 0).normalize(), 12).distance).toBeCloseTo(GAP, 6);
        expect(boxOf(model.solid).x[0]).toBeLessThanOrEqual(xs[0] + 1e-6);
        expectRecordHolds(model);
      });
    }

    it("bend outside: the walls reach past the edges' ends and meet at the corner, mitred", () => {
      sheetMetal(2);
      const base = basePlate();
      (flange(20, base.endEdges()) as Chain).position('bend-outside');
      const model = modelOf(render());
      // The outside of each wall is r + t = 4 past its edge, and the walls run to the corner beyond the plate.
      expect(boxOf(model.solid)).toEqual({ x: [-4, 104], y: [-4, 64], z: [0, 20] });
    });
  });

  describe("what is refused", () => {
    const errorOf = (make: () => unknown, rules: () => void = () => { sheetMetal(2); }) => {
      fresh();
      rules();
      const f = make();
      render();
      return object(f).getError();
    };

    it("edges of two parts", () => {
      expect(errorOf(() => {
        const a = basePlate().new();
        const s = sketch("xy", () => { testRect(50, 50, { at: [200, 0] }); });
        const b = (tab(s) as Chain).new();
        return flange(20, [a.endEdges(0), b.endEdges(0)]);
      })).toBe("All edges of one flange must be on the same part.\nHint: Give the edges of each part a flange statement of their own.");
    });

    it("corner reliefs that leave nothing of a bend between them", () => {
      expect(errorOf(() => flange(20, basePlate(10, 10).endEdges()))).toBe(
        "The square corner relief takes 8 mm of the bend from each corner; the 10 mm edge leaves 0 mm for the bend."
        + "\nHint: Use .cornerRelief(\"closed\"), a smaller bend radius, or longer edges.");
      expect(errorOf(() => (flange(20, basePlate(10, 10).endEdges()) as Chain).cornerRelief("closed"))).toBeNull();
    });

    it("a corner relief deeper than the wall", () => {
      expect(errorOf(() => {
        const strip = basePlate(100, 7);
        flange(20, strip.endEdges(0));
        return flange(20, strip.endEdges(1));
      })).toBe("The corner relief reaches 8 mm into the wall from its edge; the wall is 7 mm deep there."
        + "\nHint: Use .cornerRelief(\"closed\"), or a smaller bend radius.");
    });

    it("walls of one statement that run into each other", () => {
      expect(errorOf(() => {
        const base = basePlate(100, 20);
        return (flange(40, [base.endEdges(1), base.endEdges(3)]) as Chain).angle(135);
      })).toBe("The walls of this flange run into each other.\nHint: Change the angle or the position, or give the edges a flange statement each.");
    });

    it("values no corner has", () => {
      expect(errorOf(() => (flange(20, basePlate().endEdges()) as Chain).gap(0))).toContain("flange: the gap must be greater than 0; got 0.");
      expect(errorOf(() => (flange(20, basePlate().endEdges()) as Chain).gap(-1))).toContain("got -1.");
      expect(errorOf(() => (flange(20, basePlate().endEdges()) as Chain).cornerRelief("tear"))).toContain("\"tear\" is not a corner relief.");
      expect(errorOf(() => (flange(20, basePlate().endEdges()) as Chain).miter("no"))).toContain("flange: .miter() takes true or false; got no.");
    });

    it("the builder refuses an empty list and a list with something that is no edge", () => {
      sheetMetal(2);
      const base = basePlate();
      expect(() => (flange as Chain)(20, [])).toThrow("flange() takes a length and an edge (or a list of edges)");
      expect(() => (flange as Chain)(20, [base.endEdges(0), 3])).toThrow("flange() takes a length and an edge (or a list of edges)");
    });
  });

  describe("names", () => {
    it("endEdges(0..3) are the walls' inside tip edges in the order of the edges, (4..7) the outside ones", () => {
      sheetMetal(2);
      const base = basePlate();
      const tray = flange(20, base.endEdges()) as Chain;
      const lip = flange(10, tray.endEdges(1));
      const model = modelOf(render());
      expectValidSolid(model.solid);
      expect(model.walls).toHaveLength(6);
      expect(model.bends[4].feature).toBe(lip);
      // The wall along y = 0 is the second; its inside tip edge is on y = 2 at z = 20, so the lip folds in over the tray,
      // its outside in the plane z = 20, 10 from the outside of that wall.
      const lipWall = model.walls[5];
      expect(boxOf(lipWall.facesA[0]).y[1]).toBeCloseTo(10, 6);
      expect(boxOf(model.solid)).toEqual({ x: [0, 100], y: [0, 60], z: [0, 20] });
      // Its edge is the mitred wall's: 100 less 2 + g' at each end.
      expect(model.bends[4].length).toBeCloseTo(100 - 2 * (2 + MITRE_OFFSET), 6);
      expect(object(tray).getState('end-edges')).toHaveLength(8);
    });
  });

  describe("repeats", () => {
    it("repeat('linear') of a tab and its tray gives each copy its own tray", () => {
      sheetMetal(2);
      const s = sketch("xy", () => { testRect(100, 60); });
      const base = (tab(s) as Chain).new();
      const f = flange(20, base.endEdges());
      (repeat as Chain)("linear", "x", { count: 2, offset: 150 }, base, f);
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      const solids = solidsOf(scene);
      expect(solids).toHaveLength(2);
      const volumes = solids.map(solid => {
        const model = modelOf(scene, solid);
        expectValidSolid(solid);
        expect(model.walls).toHaveLength(5);
        expect(model.bends).toHaveLength(4);
        return volumeOf(solid);
      });
      expect(volumes[1]).toBeCloseTo(volumes[0], 4);
      expect(solids.map(solid => boxOf(solid).x).sort((a, b) => a[0] - b[0])).toEqual([[0, 100], [150, 250]]);
    });

    it("repeat('mirror') of a tab and a two-edge flange mirrors its mitre and its relief", () => {
      sheetMetal(2);
      const s = sketch("xy", () => { testRect(100, 60); });
      const base = (tab(s) as Chain).new();
      const f = flange(20, [base.endEdges(0), base.endEdges(1)]);
      (repeat as Chain)("mirror", plane("yz", 150), base, f);
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      const solids = solidsOf(scene);
      expect(solids).toHaveLength(2);
      const volumes = solids.map(solid => {
        expectValidSolid(solid);
        const model = modelOf(scene, solid);
        expect(model.walls).toHaveLength(3);
        return volumeOf(solid);
      });
      expect(volumes[1]).toBeCloseTo(volumes[0], 4);
      const mirrored = solids.find(solid => boxOf(solid).x[0] > 150)!;
      expect(endsAt(mirrored, [300, 0], new Vector3d(1, 1, 0).normalize()).distance).toBeCloseTo(GAP, 6);
    });
  });

  describe("the statement", () => {
    it("carries the corner options through copy, compare and serialize", () => {
      sheetMetal(2);
      const base = basePlate();
      const edge = base.endEdges() as SceneObject;
      const lookup = () => RulesLookup.capture({ getLastStatement: () => null } as never);
      expectOptionsCarried(() => new Flange(lookup(), 20, [edge]), {
        miter: f => { f.miter(false); },
        gap: f => { f.gap(0.5); },
        cornerRelief: f => { f.cornerRelief('round'); },
      });
      const other = base.endEdges(0) as SceneObject;
      expect(new Flange(lookup(), 20, [edge]).compareTo(new Flange(lookup(), 20, [edge, other]))).toBe(false);
    });

    it("lists every edge operand among what it depends on, and serializes them", () => {
      sheetMetal(2);
      const base = basePlate();
      const a = base.endEdges(0);
      const b = base.endEdges(1);
      const f = (flange(20, [a, b]) as Chain).miter(false).gap(0.2).cornerRelief('closed') as Flange;
      expect(f.getDependencies()).toEqual(expect.arrayContaining([a, b]));
      expect(f.serialize()).toMatchObject({ miter: false, gap: 0.2, cornerRelief: 'closed' });
      expect((f.serialize() as { edges: unknown[] }).edges).toHaveLength(2);
    });
  });

  describe("the preview", () => {
    function edgeRef(scene: Scene, from: [number, number, number], to: [number, number, number]) {
      const [solid] = solidsOf(scene);
      const edges = Explorer.findEdgesWrapped(solid);
      const near = (p: Point, q: [number, number, number]) => p.distanceTo(new Point(...q)) < 1e-6;
      const index = edges.findIndex(edge => (near(edge.getFirstPoint(), from) && near(edge.getLastPoint(), to))
        || (near(edge.getFirstPoint(), to) && near(edge.getLastPoint(), from)));
      expect(index).toBeGreaterThanOrEqual(0);
      const shapeId = scene.getAllSceneObjects().flatMap(o => o.getShapes()).find(shape => shape === solid)!.id;
      return { shapeId, index, kind: 'edge' as const };
    }
    const request = (edges: FlangeGhostRequest['edges'], over: Partial<FlangeGhostRequest> = {}): FlangeGhostRequest => ({
      feature: 'flange', op: 'add', edges, length: 20, upTo: null, angle: 90, flip: false,
      position: 'material-inside', from: 'outer', radius: null, kFactor: null,
      width: null, offset: null, offsetFrom: 'start', inset: null, relief: null, reliefDepth: null, reliefWidth: null,
      miter: true, gap: null, cornerRelief: null,
      ...over,
    });

    it("shows each wall with its corner as the build makes it, and answers each edge's frame", () => {
      sheetMetal(2);
      basePlate();
      const scene = render();
      const bottom = edgeRef(scene, [0, 0, 2], [100, 0, 2]);
      const left = edgeRef(scene, [0, 0, 2], [0, 60, 2]);
      const ghost = buildFeatureGhost(scene, request([bottom, left]), DEFAULT_MESH_CONFIG);
      expect(ghost.ok).toBe(true);
      if (!ghost.ok) return;
      expect(ghost.solids).toHaveLength(2);
      const box = ghostBox(ghost);
      expect(box.x.map(round)).toEqual([0, 100]);
      expect(box.y.map(round)).toEqual([0, 60]);
      expect(box.z.map(round)).toEqual([0, 20]);
      expect(ghost.derived).toMatchObject({
        edgeCount: 2,
        'frame0.alongX': 1, 'frame0.edgeLength': 100, 'frame0.spanLength': 100,
        'frame1.edgeLength': 60, 'frame1.spanStart': 0,
        alongX: 1, edgeLength: 100,
      });
      // The preview builds nothing into the model.
      expect(modelOf(scene).walls).toHaveLength(1);
    });

    it("a mitred corner leaves the walls apart in the preview too", () => {
      sheetMetal(2);
      basePlate();
      const scene = render();
      const bottom = edgeRef(scene, [0, 0, 2], [100, 0, 2]);
      const left = edgeRef(scene, [0, 0, 2], [0, 60, 2]);
      const ghost = buildFeatureGhost(scene, request([bottom, left], { cornerRelief: 'closed' }), DEFAULT_MESH_CONFIG);
      expect(ghost.ok).toBe(true);
    });

    it("refuses edges of two parts", () => {
      sheetMetal(2);
      basePlate().new();
      const s = sketch("xy", () => { testRect(50, 50, { at: [200, 0] }); });
      (tab(s) as Chain).new();
      const scene = render();
      const [one, two] = solidsOf(scene);
      const id = (solid: Solid) => scene.getAllSceneObjects().flatMap(o => o.getShapes()).find(shape => shape === solid)!.id;
      const ghost = buildFeatureGhost(scene, request([{ shapeId: id(one), index: 0, kind: 'edge' }, { shapeId: id(two), index: 0, kind: 'edge' }]), DEFAULT_MESH_CONFIG);
      expect(ghost).toMatchObject({ ok: false, reason: "All edges of one flange must be on the same part." });
    });
  });
});
