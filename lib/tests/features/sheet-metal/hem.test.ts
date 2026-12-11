import { describe, it, expect, afterAll } from "vitest";
import { setupOC, render } from "../../setup.js";
import { getSceneManager } from "../../../scene-manager.js";
import sheetMetal from "../../../core/sheet-metal/sheet-metal.js";
import tab from "../../../core/sheet-metal/tab.js";
import flange from "../../../core/sheet-metal/flange.js";
import hem from "../../../core/sheet-metal/hem.js";
import sketch from "../../../core/sketch.js";
import extrude from "../../../core/extrude.js";
import repeat from "../../../core/repeat.js";
import { circle, line } from "../../../core/2d/index.js";
import type { Face } from "../../../common/face.js";
import type { Solid } from "../../../common/solid.js";
import type { SceneObject } from "../../../common/scene-object.js";
import type { Scene } from "../../../rendering/scene.js";
import { SceneTypes } from "../../../common/scene-types.js";
import { nameHintFor } from "../../../selection/types.js";
import { Point } from "../../../math/point.js";
import { Explorer } from "../../../oc/explorer.js";
import { EdgeOps } from "../../../oc/edge-ops.js";
import { ShapeOps } from "../../../oc/shape-ops.js";
import { ShapeProps } from "../../../oc/props.js";
import { ShapeValidator } from "../../../oc/shape-validator.js";
import { FaceOps } from "../../../oc/face-ops.js";
import { FaceQuery } from "../../../oc/face-query.js";
import { BendMath } from "../../../oc/sheet-metal/bend-math.js";
import { FlatPattern } from "../../../oc/sheet-metal/flat-pattern.js";
import { FlatPatternViews } from "../../../features/sheet-metal/flat-pattern-view.js";
import { FlatDrawing } from "../../../io/flat-drawing.js";
import { FlatLayers } from "../../../io/drawing/flat-layers.js";
import { RulesLookup } from "../../../features/sheet-metal/rules-lookup.js";
import { SheetMetalRules } from "../../../features/sheet-metal/rules.js";
import { SheetModel, type SheetModelFailure } from "../../../features/sheet-metal/sheet-model.js";
import { Hem } from "../../../features/sheet-metal/hem.js";
import { testRect } from "../../helpers/profiles.js";
import { expectOptionsCarried } from "../../helpers/option-contract.js";
import { radiusOf } from "../../helpers/sheet-metal-fixtures.js";
import { buildFeatureGhost, type HemGhostRequest } from "../../../rendering/feature-ghost.js";
import { DEFAULT_MESH_CONFIG } from "../../../oc/mesh.js";
import { ghostBox, locatedIn } from "../../helpers/swept-surfaces.js";
import { resolveFeatureSources } from "../../../selection/feature-sources.js";

type Chain = any;
const object = (value: unknown) => value as SceneObject;
const round = (value: number) => Math.round(value * 1e6) / 1e6 + 0;
const rad = (degrees: number) => degrees * Math.PI / 180;

const T = 2;
const R = 2;
const K = 0.45;
/** The rules' minimal gap (D7), 0.1 mm: a closed hem lies this far over its wall, folded round half of it. */
const GAP = SheetMetalRules.DEFAULT_GAP_MM;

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

/** Test only: each wall two parallel planes a thickness apart, each bend two coaxial cylinders of the recorded radius and r + t. */
function expectRecordHolds(model: SheetModel) {
  for (const wall of model.walls) {
    const a = FaceOps.getPlane(wall.facesA[0]);
    const b = FaceOps.getPlane(wall.facesB[0]);
    expect(Math.abs(a.normal.dot(b.normal))).toBeCloseTo(1, 9);
    expect(a.distanceToPlane(b)).toBeCloseTo(model.thickness, 9);
  }
  for (const bend of model.bends) {
    const faces = [...bend.facesA, ...bend.facesB];
    expect(faces.map(face => FaceQuery.forBuilding.surfaceType(face))).toEqual(['cylinder', 'cylinder']);
    const inside = bend.up ? bend.facesA[0] : bend.facesB[0];
    const outside = bend.up ? bend.facesB[0] : bend.facesA[0];
    expect(radiusOf(inside)).toBeCloseTo(bend.radius, 9);
    expect(radiusOf(outside)).toBeCloseTo(bend.radius + model.thickness, 9);
  }
}

/** The area of a section: its walls, and each bend's annular sector. */
function sectionArea(walls: number[], bends: { angle: number; radius: number }[], thickness = T): number {
  return walls.reduce((sum, wall) => sum + wall * thickness, 0)
    + bends.reduce((sum, bend) => sum + rad(bend.angle) * thickness * (bend.radius + thickness / 2), 0);
}

/** The developed length of a bend (BendMath): angle (rad) × (r + k·t). */
const allowance = (angle: number, radius: number) => BendMath.allowance(angle, radius, K, T);

/** The shortest distance between two faces. */
const distanceBetween = (one: Face, other: Face) => EdgeOps.distanceBetweenRaw(one.getShape(), other.getShape());

function fresh() {
  getSceneManager().startScene();
  getSceneManager().setCurrentFile("");
}

/** A 100 × 60 base tab on XY, 2 thick: bottom at z = 0 (side A), top at z = 2 (side B). */
function basePlate(): Chain {
  return tab(sketch("xy", () => { testRect(100, 60); }));
}

/**
 * The base's top edges as its tab lists them: `back` (`endEdges(3)`) along
 * y = 60, a hem on it folds over the top towards −y; `right`
 * (`endEdges(2)`) along x = 100.
 */
const back = (base: Chain) => base.endEdges(3);
const right = (base: Chain) => base.endEdges(2);

/** The scene's one part, unfolded. */
function flatOf(scene: Scene = render()) {
  const pattern = FlatPattern.unfold(modelOf(scene), { scene });
  try {
    return { width: pattern.size.width, height: pattern.size.height, lines: pattern.bendLines.length };
  } finally {
    pattern.dispose();
  }
}

describe("hem", () => {
  setupOC();
  afterAll(() => FlatPattern.clearCache());

  describe("the four types, with their defaults, on the back edge of a 100 × 60 plate", () => {
    it("closed (the default): one 180° bend round half the rules' gap, the flat that gap over the wall, never touching it", () => {
      sheetMetal(2);
      const h = hem(6, back(basePlate()));
      const model = modelOf(render());
      expectValidSolid(model.solid);
      expect(model.walls).toHaveLength(2);
      expect(model.bends.map(bend => [round(bend.radius), bend.angle, bend.kFactor, bend.walls])).toEqual([[GAP / 2, 180, K, [0, 1]]]);
      expect(model.bends[0].feature).toBe(object(h));
      // Inside: the fold's outside on the edge's plane, the flat back to 6 from it.
      expect(boxOf(model.solid)).toEqual({ x: [0, 100], y: [0, 60], z: [0, T + GAP + T] });
      expect(boxOf(model.walls[1].facesA[0]).y).toEqual([54, 60 - GAP / 2 - T]);
      // The two layers are the gap apart, and nothing of the hem comes nearer the wall:
      // the plate's top (side B) goes round the inside of the fold and faces it.
      const wallTop = model.walls[0].facesB[0];
      expect(distanceBetween(wallTop, model.walls[1].facesB[0])).toBeCloseTo(GAP, 9);
      expect(distanceBetween(wallTop, model.walls[1].facesA[0])).toBeCloseTo(GAP + T, 9);
      expect(volumeOf(model.solid)).toBeCloseTo(100 * (60 - GAP / 2 - T) * T + 100 * sectionArea([6 - GAP / 2 - T], [{ angle: 180, radius: GAP / 2 }]), 6);
      expectRecordHolds(model);
    });

    it("open: the gap is the thickness unless .gap() says, round half of it", () => {
      sheetMetal(2);
      hem(6, back(basePlate())).type("open");
      let model = modelOf(render());
      expectValidSolid(model.solid);
      expect(model.bends.map(bend => [bend.radius, bend.angle])).toEqual([[T / 2, 180]]);
      expect(boxOf(model.solid).z).toEqual([0, T + T + T]);
      fresh();
      sheetMetal(2);
      hem(8, back(basePlate())).type("open").gap(1);
      model = modelOf(render());
      expect(model.bends.map(bend => [bend.radius, bend.angle])).toEqual([[0.5, 180]]);
      expect(distanceBetween(model.walls[0].facesB[0], model.walls[1].facesB[0])).toBeCloseTo(1, 9);
      expectRecordHolds(model);
    });

    it("teardrop: the rules' radius and gap, the bend past 180° by α, the flat's end the gap from the wall", () => {
      sheetMetal(2);
      hem(8, back(basePlate())).type("teardrop");
      let model = modelOf(render());
      expectValidSolid(model.solid);
      // r 2, gap 0.1, t 2, length 8: X = 8 − 2 − 2 = 4, α = atan(1.9 / 4) + asin(2 / √(4² + 1.9²)) = 52.2566°.
      expect(model.bends.map(bend => [bend.radius, round(bend.angle)])).toEqual([[R, 232.256591]]);
      expect(boxOf(model.solid).z).toEqual([0, T + 2 * R + T]);
      expect(distanceBetween(model.walls[0].facesB[0], model.walls[1].facesB[0])).toBeCloseTo(GAP, 9);
      expectRecordHolds(model);
      fresh();
      sheetMetal(2);
      hem(8, back(basePlate())).type("teardrop").radius(1.5).gap(0.5);
      model = modelOf(render());
      expectValidSolid(model.solid);
      expect(model.bends.map(bend => [bend.radius, round(bend.angle)])).toEqual([[1.5, 211.518357]]);
      expect(distanceBetween(model.walls[0].facesB[0], model.walls[1].facesB[0])).toBeCloseTo(0.5, 9);
      expectRecordHolds(model);
    });

    it("rolled: one bend through the angle (270 by default), no flat, joining one wall", () => {
      sheetMetal(2);
      hem(back(basePlate())).type("rolled").radius(2);
      let model = modelOf(render());
      expectValidSolid(model.solid);
      expect(model.walls).toHaveLength(1);
      expect(model.bends.map(bend => [bend.radius, bend.angle, bend.walls])).toEqual([[2, 270, [0]]]);
      // The curl's top 2r + t over the wall, its outside on the edge's plane.
      expect(boxOf(model.solid)).toEqual({ x: [0, 100], y: [0, 60], z: [0, T + 2 * 2 + T] });
      expect(volumeOf(model.solid)).toBeCloseTo(100 * 56 * T + 100 * sectionArea([], [{ angle: 270, radius: 2 }]), 6);
      expectRecordHolds(model);
      fresh();
      sheetMetal(2);
      hem(back(basePlate())).type("rolled").radius(2).angle(200);
      model = modelOf(render());
      expect(model.bends.map(bend => bend.angle)).toEqual([200]);
    });
  });

  describe("position, flip and width", () => {
    it("inside keeps the part's size; outside adds the fold beyond the edge", () => {
      sheetMetal(2);
      hem(6, back(basePlate()));
      const inside = boxOf(modelOf(render()).solid);
      fresh();
      sheetMetal(2);
      hem(6, back(basePlate())).position("outside");
      const model = modelOf(render());
      expectValidSolid(model.solid);
      expect(inside.y).toEqual([0, 60]);
      expect(boxOf(model.solid).y).toEqual([0, 60 + GAP / 2 + T]);
      // The flat still ends 6 back from the fold's outside.
      expect(boxOf(model.walls[1].facesA[0]).y[0]).toBeCloseTo(60 + GAP / 2 + T - 6, 9);
    });

    it("flip folds under the plate", () => {
      sheetMetal(2);
      hem(6, back(basePlate())).flip();
      const model = modelOf(render());
      expectValidSolid(model.solid);
      expect(boxOf(model.solid).z).toEqual([-(GAP + T), T]);
      expect(model.bends.map(bend => bend.up)).toEqual([true]);
    });

    it("a hem narrower than its edge gets the bend relief at each end", () => {
      sheetMetal(2);
      hem(6, back(basePlate())).width(50);
      const model = modelOf(render());
      expectValidSolid(model.solid);
      expect(boxOf(model.walls[1].facesA[0]).x).toEqual([25, 75]);
      const reliefs = model.solid.getFaces().filter(face => FaceQuery.forBuilding.surfaceType(face) === 'plane'
        && Math.abs(FaceOps.getPlane(face).normal.x) > 0.99 && boxOf(face).z[0] === 0);
      // The plate's two ends, and the two sides of each relief's cut.
      expect(reliefs.length).toBeGreaterThanOrEqual(4);
    });
  });

  describe("the flat pattern: each type adds what BendMath says", () => {
    // Inside: the wall loses r + t to the fold, the fold adds its allowance and the flat
    // (length − (r + t)); a roll adds its allowance alone. t 2, K 0.45.
    const cases: [string, () => void, number][] = [
      // 60 − 2.05 + π·(0.05 + 0.9) + 3.95 = 64.884513
      ["closed 6", () => hem(6, back(basePlate())), 60 - 2.05 + allowance(180, 0.05) + 3.95],
      // 60 − 3 + π·(1 + 0.9) + 3 = 65.969026
      ["open 6", () => hem(6, back(basePlate())).type("open"), 60 - 3 + allowance(180, 1) + 3],
      // α = 31.518357°, flat √(4.5² + 1² − 1.5²) = √19: 60 − 3.5 + 3.691692·2.4 + 4.358899 = 69.718959
      ["teardrop 8 r 1.5 gap 0.5", () => hem(8, back(basePlate())).type("teardrop").radius(1.5).gap(0.5),
        60 - 3.5 + allowance(211.51835697556, 1.5) + Math.sqrt(19)],
      // 60 − 4 + θ·2.9: 200° 66.122910, 270° 69.665928, 290° 70.678219
      ["rolled 200", () => hem(back(basePlate())).type("rolled").radius(2).angle(200), 56 + allowance(200, 2)],
      ["rolled 270", () => hem(back(basePlate())).type("rolled").radius(2), 56 + allowance(270, 2)],
      ["rolled 290", () => hem(back(basePlate())).type("rolled").radius(2).angle(290), 56 + allowance(290, 2)],
      // Outside: nothing trimmed. 60 + π·0.95 + 3.95 = 66.934513
      ["closed 6 outside", () => hem(6, back(basePlate())).position("outside"), 60 + allowance(180, 0.05) + 3.95],
    ];
    for (const [label, build, length] of cases) {
      it(label, () => {
        fresh();
        sheetMetal(2);
        build();
        const flat = flatOf(render());
        expect(flat.width).toBeCloseTo(100, 9);
        expect(flat.height).toBeCloseTo(length, 6);
      });
    }

    it("the hand-worked lengths", () => {
      expect(60 - 2.05 + allowance(180, 0.05) + 3.95).toBeCloseTo(64.884513, 6);
      expect(60 - 3.5 + allowance(211.51835697556, 1.5) + Math.sqrt(19)).toBeCloseTo(69.718959, 6);
      expect(56 + allowance(270, 2)).toBeCloseTo(69.665928, 6);
    });

    it("a closed hem's flat does not overlap: only its folded shape nests", () => {
      sheetMetal(2);
      hem(6, [back(basePlate())]);
      expect(flatOf(render())).toMatchObject({ lines: 1 });
    });

    it("a roll draws as any bend: its line, its tangent lines, its row in the bend table, its layers in a drawing", () => {
      sheetMetal(2);
      hem(back(basePlate())).type("rolled").radius(2);
      const scene = render();
      // The plate keeps y 0..56 (r + t = 4 trimmed off the 60); the roll's strip runs on from 56 by its
      // allowance, 270° × (2 + 0.45 × 2) = 13.665928, to the outline's edge at 69.665928.
      const roll = allowance(270, 2);
      const edgeBox = (edge: { getShape(): any }) => {
        const box = ShapeOps.getExactBoundingBox(edge.getShape());
        return { x: [round(box.minX), round(box.maxX)], y: [round(box.minY), round(box.maxY)] };
      };
      const pattern = FlatPattern.unfold(modelOf(scene), { scene });
      try {
        expect(pattern.bendLines).toHaveLength(1);
        const [bendLine] = pattern.bendLines;
        // The line half the allowance past the wall, as for any bend: 62.832964.
        expect(edgeBox(bendLine.edge)).toEqual({ x: [0, 100], y: Array(2).fill(round(56 + roll / 2)) });
        expect(bendLine).toMatchObject({ bendId: 0, angle: 270, radius: 2, kFactor: K });
        expect(bendLine.allowance).toBeCloseTo(roll, 12);
        // The start line, where the rolling begins, and the end line, on the outline.
        expect(pattern.bendExtents.map(edgeBox)).toEqual([
          { x: [0, 100], y: [56, 56] },
          { x: [0, 100], y: Array(2).fill(round(56 + roll)) },
        ]);
        // A drawing (DXF, SVG), every layer on: the line on its direction's layer, the start line on
        // bend-extent; the end line lies on the outline, which draws it.
        const drawing = FlatDrawing.of(pattern, FlatLayers.DEFAULTS.map(row => ({ ...row, export: true })), 'mm');
        const count = (layer: string) => drawing.entities.filter(entity => entity.layer === layer).length;
        expect([count('bend-up'), count('bend-down'), count('bend-extent')]).toEqual([1, 0, 1]);
      } finally {
        pattern.dispose();
      }
      // Its row, as the flat pane and its bend table show it: Up, as the plate's other folds over the top.
      const [view] = FlatPatternViews.of(scene, 'mm');
      expect(view.bends).toHaveLength(1);
      expect(view.bends[0]).toMatchObject({ id: 0, number: 1, angle: 270, direction: 'up', radius: 2, kFactor: K, allowance: 13.6659 });
      expect(view.bends[0].lines).toHaveLength(1);
      expect(view.bends[0].extents).toHaveLength(2);
    });

    it("a fold joining two walls draws as before: the closed hem's line and tangent lines, on the bend layers", () => {
      sheetMetal(2);
      hem(6, back(basePlate()));
      const scene = render();
      const pattern = FlatPattern.unfold(modelOf(scene), { scene });
      try {
        // 60 − 2.05 = 57.95 kept, the fold's strip π × 0.95 = 2.984513 long, then the 3.95 flat.
        const fold = allowance(180, GAP / 2);
        const ys = (edge: { getShape(): any }) => {
          const box = ShapeOps.getExactBoundingBox(edge.getShape());
          return [round(box.minY), round(box.maxY)];
        };
        expect(pattern.bendLines.map(line => ys(line.edge))).toEqual([Array(2).fill(round(57.95 + fold / 2))]);
        expect(pattern.bendExtents.map(ys)).toEqual([[57.95, 57.95], Array(2).fill(round(57.95 + fold))]);
        const drawing = FlatDrawing.of(pattern, FlatLayers.DEFAULTS.map(row => ({ ...row, export: true })), 'mm');
        const count = (layer: string) => drawing.entities.filter(entity => entity.layer === layer).length;
        expect([count('bend-up'), count('bend-down'), count('bend-extent')]).toEqual([1, 0, 2]);
      } finally {
        pattern.dispose();
      }
    });
  });

  describe("on more than the edge of a plate", () => {
    it("on a flange's end: the flange's top folded back on its inside", () => {
      sheetMetal(2);
      const f = flange(20, back(basePlate())) as Chain;
      const h = hem(6, f.endEdges(0));
      const scene = render();
      const model = modelOf(scene);
      expectValidSolid(model.solid);
      expect(model.walls).toHaveLength(3);
      expect(model.bends.map(bend => [round(bend.radius), bend.angle, bend.walls])).toEqual([[R, 90, [0, 1]], [GAP / 2, 180, [1, 2]]]);
      expect(model.bends[1].feature).toBe(object(h));
      // The flange keeps its height; the hem's flat lies the gap from the flange.
      expect(boxOf(model.solid).z).toEqual([0, 20]);
      const nearest = Math.min(...[...model.walls[1].facesA, ...model.walls[1].facesB]
        .flatMap(face => [...model.walls[2].facesA, ...model.walls[2].facesB].map(other => distanceBetween(face, other))));
      expect(nearest).toBeCloseTo(GAP, 9);
      expect(flatOf(scene).lines).toBe(2);
    });

    it("on two neighbouring edges: mitred the rules' gap apart, the corners not touching", () => {
      sheetMetal(2);
      const base = basePlate();
      hem(6, [right(base), back(base)]);
      const scene = render();
      const model = modelOf(scene);
      expectValidSolid(model.solid);
      expect(model.walls).toHaveLength(3);
      expect(model.bends.map(bend => [round(bend.radius), bend.angle, bend.walls])).toEqual([[GAP / 2, 180, [0, 1]], [GAP / 2, 180, [0, 2]]]);
      // The two flats stay apart across the mitre.
      const [one, other] = [model.walls[1], model.walls[2]];
      expect(distanceBetween(one.facesA[0], other.facesA[0])).toBeGreaterThan(GAP - 1e-6);
      expect(distanceBetween(model.bends[0].facesB[0], model.bends[1].facesB[0])).toBeGreaterThan(0);
      expectRecordHolds(model);
      const flat = flatOf(scene);
      expect(flat.width).toBeCloseTo(100 - 2.05 + allowance(180, 0.05) + 3.95, 6);
      expect(flat.height).toBeCloseTo(60 - 2.05 + allowance(180, 0.05) + 3.95, 6);
    });

    it("on the whole outline: four hems mitred at four corners", () => {
      sheetMetal(2);
      hem(6, basePlate().endEdges());
      const scene = render();
      const model = modelOf(scene);
      expectValidSolid(model.solid);
      expect(model.walls).toHaveLength(5);
      expect(model.bends.every(bend => bend.angle === 180)).toBe(true);
      expect(flatOf(scene).lines).toBe(4);
    });
  });

  describe("what is refused", () => {
    const errorOf = (make: (base: Chain) => unknown) => {
      fresh();
      sheetMetal(2);
      const base = basePlate();
      let h: unknown;
      try {
        h = make(base);
      } catch (error) {
        return (error as Error).message;
      }
      render();
      return object(h).getError();
    };

    it("the plan's refusals", () => {
      expect(errorOf(base => hem(back(base)).type("rolled"))).toBe("A rolled hem needs a radius.\nHint: Give the inside radius of the curl, e.g. `.radius(2)`.");
      expect(errorOf(base => hem(8, back(base)).gap(0))).toContain("The gap must be larger than 0.");
      expect(errorOf(base => hem(8, back(base)).type("teardrop").radius(1).gap(3)))
        .toContain("The teardrop does not close with this radius and gap: use a gap under 2 mm.");
      expect(errorOf(base => hem(4, back(base)).type("teardrop").radius(1)))
        .toContain("The teardrop does not close with this radius and length: use a length over 4 mm.");
    });

    it("a length the type does not take, or none where it needs one", () => {
      expect(errorOf(base => hem(8, back(base)).type("rolled").radius(2))).toContain("hem: a rolled hem takes no length.");
      expect(errorOf(base => hem(back(base)))).toContain("hem() needs a length.");
      expect(errorOf(base => hem(2, back(base)))).toContain("The hem is shorter than its fold (2.05 mm): use a length over 2.05 mm.");
    });

    it("options the type does not use", () => {
      expect(errorOf(base => hem(8, back(base)).radius(2))).toContain("hem: .radius() applies to a teardrop or a rolled hem.");
      expect(errorOf(base => hem(8, back(base)).type("open").angle(200))).toContain("hem: .angle() applies to a rolled hem.");
      expect(errorOf(base => hem(back(base)).type("rolled").radius(2).gap(1))).toContain("hem: .gap() does not apply to a rolled hem.");
      expect(errorOf(base => hem(8, back(base)).type("wavy" as never))).toContain('hem: "wavy" is not a type of hem.');
      expect(errorOf(base => hem(8, back(base)).position("center" as never))).toContain('hem: "center" is not a position.');
    });

    it("a roll that would run into its wall", () => {
      expect(errorOf(base => hem(back(base)).type("rolled").radius(2).angle(310)))
        .toContain("The roll runs into its wall at 310°: use an angle under 300°.");
    });

    it("what a flange refuses, in the hem's words", () => {
      fresh();
      sheetMetal(2);
      const disc = tab(sketch("xy", () => { circle([0, 0], 30); })) as Chain;
      const curved = hem(6, disc.endEdges(0));
      render();
      expect(object(curved).getError()).toBe("A hem needs a straight edge.\nHint: A hem folds along a straight edge of a wall.");
      fresh();
      sheetMetal(2);
      const plate = extrude(2, sketch("xy", () => { testRect(100, 60); })) as Chain;
      const loose = hem(6, plate.endEdges(0));
      render();
      expect(object(loose).getError()).toBe("This body was not made with sheet metal tools.\nHint: Start it with tab() or contourFlange().");
      expect(errorOf(base => hem(6, back(base)).width(120))).toContain("The hem is wider than its edge (100 mm).");
      expect(errorOf(base => hem(6, back(base)).offset(10))).toContain("hem: .offset() needs a width.");
    });

    it("the builder's arguments", () => {
      expect(errorOf(() => (hem as Chain)())).toContain("hem() takes a length and an edge");
      expect(errorOf(() => (hem as Chain)(8))).toContain("hem() takes a length and an edge");
      expect(errorOf(base => (hem as Chain)(8, back(base), 3))).toContain("hem() takes a length and an edge");
    });
  });

  describe("repeats", () => {
    it("repeat('linear') of a tab and its hem gives each copy its own part, hemmed alike", () => {
      sheetMetal(2);
      const base = (tab(sketch("xy", () => { testRect(40, 30); })) as Chain).new();
      const h = hem(6, base.endEdges(3));
      (repeat as Chain)("linear", "x", { count: 2, offset: 100 }, base, h);
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      const solids = solidsOf(scene);
      expect(solids).toHaveLength(2);
      for (const solid of solids) {
        const model = modelOf(scene, solid);
        expectValidSolid(solid);
        expect(model.walls).toHaveLength(2);
        expect(model.bends.map(bend => [round(bend.radius), bend.angle])).toEqual([[GAP / 2, 180]]);
        expect(boxOf(solid).z).toEqual([0, T + GAP + T]);
      }
      expect(solids.map(solid => boxOf(solid).x).sort((a, b) => a[0] - b[0])).toEqual([[0, 40], [100, 140]]);
    });
  });

  describe("the statement", () => {
    it("carries every option to its copies and comparisons", () => {
      const rules = new SheetMetalRules(2);
      const edge = object(sketch("xy", () => { line([0, 0], [10, 0]); }));
      const lookup = () => RulesLookup.capture({ getLastStatement: () => null } as never);
      expectOptionsCarried(() => new Hem(lookup(), 8, [edge]), {
        type: h => { h.type('open'); },
        gap: h => { h.gap(1); },
        radius: h => { h.radius(1.5); },
        angle: h => { h.angle(200); },
        flip: h => { h.flip(); },
        position: h => { h.position('outside'); },
        kFactor: h => { h.kFactor(0.3); },
        width: h => { h.width(50); },
        offset: h => { h.width(50).offset(10, 'end'); },
        inset: h => { h.inset(25, 15); },
        relief: h => { h.relief('obround', { depth: 3 }); },
        miter: h => { h.miter(false); },
        rules: h => { h.rules(rules); },
      });
    });

    it("lists its edges and its rules among what it depends on", () => {
      const sm = sheetMetal(2);
      const edge = back(basePlate());
      const h = hem(6, edge) as unknown as Hem;
      expect(h.getDependencies()).toEqual(expect.arrayContaining([object(edge), object(sm)]));
    });

    it("is typed hem, an engine type, bound as hm", () => {
      sheetMetal(2);
      const h = hem(6, back(basePlate())) as unknown as Hem;
      expect(h.getType()).toBe('hem');
      expect(SceneTypes.ENGINE.has('hem')).toBe(true);
      expect(nameHintFor('hem')).toBe('hm');
    });

    it("serializes what the edit dialog reads back", () => {
      sheetMetal(2);
      const h = hem(8, back(basePlate())).type("teardrop").radius(1.5).gap(0.5).inset(10, 20) as unknown as Hem;
      render();
      expect(h.serialize()).toMatchObject({ length: 8, type: 'teardrop', radius: 1.5, gap: 0.5, inset: [10, 20], edgeLength: 100, thickness: 2 });
      fresh();
      sheetMetal(2);
      const rolled = hem(back(basePlate())).type("rolled").radius(2).angle(250).position("outside") as unknown as Hem;
      render();
      expect(rolled.serialize()).toMatchObject({ type: 'rolled', radius: 2, angle: 250, position: 'outside' });
      expect(rolled.serialize().length).toBeUndefined();
    });

    it("names its faces and its far end's edges", () => {
      sheetMetal(2);
      const h = hem(12, back(basePlate())) as Chain;
      const picks = [h.startFaces(), h.endFaces(), h.bendFaces(), h.endEdges()];
      // A flange on the hem's outer end edge: the part grows a third wall.
      const next = flange(10, h.endEdges(1));
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      const [start, end, bend, tip] = picks.map(pick => {
        const selection = object(pick);
        selection.build({ getSceneObjects: () => scene.getAllSceneObjects() } as never);
        return selection.getShapes();
      });
      expect([start, end, bend, tip].map(shapes => shapes.length)).toEqual([1, 1, 2, 2]);
      // The far end's two long edges at y = 48: inside the fold (z = 2.1), then outside (z = 4.1).
      expect(tip.map((edge: Chain) => round(edge.getFirstPoint().y))).toEqual([48, 48]);
      expect(tip.map((edge: Chain) => round(edge.getFirstPoint().z))).toEqual([T + GAP, T + GAP + T]);
      const model = modelOf(scene);
      expect(model.walls).toHaveLength(3);
      expect(model.bends.map(one => one.feature)).toEqual([object(h), object(next)]);
    });
  });

  describe("the preview", () => {
    const FILE = "/tmp/hem-test.fluid.js";

    function edgeRef(scene: Scene, from: [number, number, number], to: [number, number, number]) {
      const [solid] = solidsOf(scene);
      const edges = Explorer.findEdgesWrapped(solid);
      const near = (p: Point, q: [number, number, number]) => p.distanceTo(new Point(...q)) < 1e-6;
      const index = edges.findIndex(edge => (near(edge.getFirstPoint(), from) && near(edge.getLastPoint(), to))
        || (near(edge.getFirstPoint(), to) && near(edge.getLastPoint(), from)));
      expect(index).toBeGreaterThanOrEqual(0);
      return { shapeId: solid.id, index, kind: 'edge' as const };
    }
    const request = (over: Partial<HemGhostRequest> = {}): HemGhostRequest => ({
      feature: 'hem', edges: [], length: 6, type: 'closed', gap: null, radius: null, angle: null,
      flip: false, position: 'inside', kFactor: null, width: null, offset: null, offsetFrom: 'start', inset: null,
      relief: null, reliefDepth: null, reliefWidth: null, miter: true,
      ...over,
    });

    it("the fold the build sweeps, for each type, with the edge's frame for the dialog", () => {
      sheetMetal(2);
      locatedIn(FILE, basePlate(), 3);
      const scene = render();
      const edges = [edgeRef(scene, [0, 60, 2], [100, 60, 2])];
      const closed = buildFeatureGhost(scene, request({ edges }), DEFAULT_MESH_CONFIG);
      expect(ghostBox(closed)).toEqual({ x: [0, 100], y: [54, 60], z: [0, T + GAP + T] });
      expect(closed.ok && closed.derived).toMatchObject({ edgeLength: 100, spanStart: 0, spanLength: 100 });
      expect(ghostBox(buildFeatureGhost(scene, request({ edges, type: 'rolled', radius: 2, length: null }), DEFAULT_MESH_CONFIG)))
        .toEqual({ x: [0, 100], y: [60 - 2 * (2 + T), 60], z: [0, T + 4 + T] });
      expect(ghostBox(buildFeatureGhost(scene, request({ edges, position: 'outside', width: 50 }), DEFAULT_MESH_CONFIG)))
        .toEqual({ x: [25, 75], y: [60 - 6 + GAP / 2 + T, 60 + GAP / 2 + T], z: [0, T + GAP + T] });
      // A value the type does not use is left out, as the dialog keeps it.
      expect(ghostBox(buildFeatureGhost(scene, request({ edges, radius: 3, angle: 200 }), DEFAULT_MESH_CONFIG)).z).toEqual([0, T + GAP + T]);
      expect(modelOf(scene).walls).toHaveLength(1);
    });

    it("says what the build would refuse, in its words", () => {
      sheetMetal(2);
      basePlate();
      const scene = render();
      const edges = [edgeRef(scene, [0, 60, 2], [100, 60, 2])];
      expect(buildFeatureGhost(scene, request({ edges, type: 'rolled', length: null }), DEFAULT_MESH_CONFIG))
        .toEqual({ ok: false, reason: "A rolled hem needs a radius.", surface: true });
      expect(buildFeatureGhost(scene, request({ edges: [] }), DEFAULT_MESH_CONFIG))
        .toMatchObject({ ok: false, reason: "Pick the edge of a wall to fold back." });
    });

    it("refuses a hem that runs into the part, as Apply does, and still shows one that fits", () => {
      // The tray: a 100 × 60 base, its walls 20 high; the back wall's inside top edge, y = 58, z = 20.
      fresh();
      sheetMetal(2);
      const base = basePlate();
      flange(20, base.endEdges());
      const scene = render();
      const [solid] = solidsOf(scene);
      const index = Explorer.findEdgesWrapped(solid).findIndex(edge => [edge.getFirstPoint(), edge.getLastPoint()]
        .every(p => Math.abs(p.y - 58) < 1e-6 && Math.abs(p.z - 20) < 1e-6));
      expect(index).toBeGreaterThanOrEqual(0);
      const edges = [{ shapeId: solid.id, index, kind: 'edge' as const }];
      // 25 long, folded down the inside of a 20 high wall: through the floor.
      expect(buildFeatureGhost(scene, request({ edges, length: 25 }), DEFAULT_MESH_CONFIG))
        .toEqual({ ok: false, reason: "The hem runs into the part.", surface: true });
      expect(buildFeatureGhost(scene, request({ edges, length: 6 }), DEFAULT_MESH_CONFIG).ok).toBe(true);
      // Apply: the same statement fails the build in the same words.
      fresh();
      sheetMetal(2);
      const walls = flange(20, basePlate().endEdges()) as Chain;
      const h = hem(25, walls.endEdges(3));
      render();
      expect(object(h).getError()).toBe("The hem runs into the part.\nHint: Shorten it, flip it, or fold it on another edge.");
    });
  });

  describe("the edit dialog's sources", () => {
    const FILE = "/tmp/hem-sources.fluid.js";

    it("gives the edges as picks on the solid as it stood before", () => {
      sheetMetal(2);
      const base = basePlate();
      const h = locatedIn(FILE, hem(6, back(base)), 5);
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      const index = scene.getAllSceneObjects().indexOf(object(h));
      const result = resolveFeatureSources(scene, { index, type: "hem", line: 5, column: 0 });
      expect(result).toMatchObject({
        ok: true, feature: "hem",
        edges: { kind: "entities", entities: [{ sub: { type: "edge" } }] },
      });
    });
  });
});
