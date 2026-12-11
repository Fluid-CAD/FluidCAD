import { describe, it, expect, afterAll } from "vitest";
import { setupOC, render } from "../../setup.js";
import sheetMetal from "../../../core/sheet-metal/sheet-metal.js";
import tab from "../../../core/sheet-metal/tab.js";
import jog from "../../../core/sheet-metal/jog.js";
import bend from "../../../core/sheet-metal/bend.js";
import flange from "../../../core/sheet-metal/flange.js";
import unbend from "../../../core/sheet-metal/unbend.js";
import rebend from "../../../core/sheet-metal/rebend.js";
import { getSceneManager } from "../../../scene-manager.js";
import sketch from "../../../core/sketch.js";
import select from "../../../core/select.js";
import plane from "../../../core/plane.js";
import repeat from "../../../core/repeat.js";
import { line } from "../../../core/2d/index.js";
import { edge, face } from "../../../filters/index.js";
import type { Face } from "../../../common/face.js";
import type { Solid } from "../../../common/solid.js";
import type { Scene } from "../../../rendering/scene.js";
import type { SceneObject } from "../../../common/scene-object.js";
import { Jog } from "../../../features/sheet-metal/jog.js";
import { ShapeOps } from "../../../oc/shape-ops.js";
import { getOC } from "../../../oc/init.js";
import { FaceOps } from "../../../oc/face-ops.js";
import { FaceQuery } from "../../../oc/face-query.js";
import { radiusOf } from "../../helpers/sheet-metal-fixtures.js";
import { ShapeValidator } from "../../../oc/shape-validator.js";
import { BendMath } from "../../../oc/sheet-metal/bend-math.js";
import { JogLayouts, type JogMeasure } from "../../../oc/sheet-metal/jog-layout.js";
import { FlatPattern } from "../../../oc/sheet-metal/flat-pattern.js";
import { SheetModel, type SheetModelFailure } from "../../../features/sheet-metal/sheet-model.js";
import { testRect } from "../../helpers/profiles.js";
import { expectOptionsCarried } from "../../helpers/option-contract.js";
import { buildFeatureGhost, type JogGhostRequest } from "../../../rendering/feature-ghost.js";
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
const allowance = (angle: number) => BendMath.allowance(angle, R, K, T);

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

function errorOf(scene: Scene): string {
  return scene.getAllSceneObjects().find(o => o.getType() === 'jog')!.getError() ?? '';
}

function boxOf(shape: { getShape(): any }) {
  const box = ShapeOps.getExactBoundingBoxRaw(shape.getShape());
  return {
    x: [round(box.minX), round(box.maxX)],
    y: [round(box.minY), round(box.maxY)],
    z: [round(box.minZ), round(box.maxZ)],
  };
}

/** Volume integrated to 1e-9. */
function volumeOf(solid: Solid): number {
  const oc = getOC();
  const props = new oc.GProp_GProps();
  try {
    oc.BRepGProp.VolumeProperties(solid.getShape(), props, 1e-9, false, false);
    return props.Mass();
  } finally {
    props.delete();
  }
}

function areaOf(faces: Face[]): number {
  const oc = getOC();
  return faces.reduce((sum, one) => {
    const props = new oc.GProp_GProps();
    try {
      oc.BRepGProp.SurfaceProperties(one.getShape(), props, 1e-9, false);
      return sum + props.Mass();
    } finally {
      props.delete();
    }
  }, 0);
}

/** Test only: every wall's two sides are parallel planes a thickness apart; every bend's faces coaxial cylinders of its radius. */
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
  for (const one of model.bends) {
    const inside = one.up ? one.facesA : one.facesB;
    const outside = one.up ? one.facesB : one.facesA;
    expect(inside.length).toBeGreaterThan(0);
    expect(outside.length).toBe(inside.length);
    const faces = [...inside, ...outside];
    expect(faces.every(face => FaceQuery.forBuilding.surfaceType(face) === 'cylinder')).toBe(true);
    inside.forEach(face => expect(radiusOf(face)).toBeCloseTo(one.radius, 9));
    outside.forEach(face => expect(radiusOf(face)).toBeCloseTo(one.radius + model.thickness, 9));
    const [first, ...others] = faces.map(face => FaceOps.axialSurfaceAxis(face)!);
    for (const other of others) {
      expect(Math.abs(first.direction.dot(other.direction))).toBeCloseTo(1, 9);
      expect(first.distanceToPoint(other.origin)).toBeCloseTo(0, 9);
    }
  }
}

function modelOf(scene: Scene, at = 0): SheetModel {
  expect(errorsOf(scene)).toEqual([]);
  const solids = solidsOf(scene);
  expect(solids.length).toBeGreaterThan(at);
  expect(ShapeValidator.validate(solids[at].getShape()).findings).toEqual([]);
  const answer = SheetModel.of(solids[at], scene);
  if (SheetModel.isFailure(answer)) {
    throw new Error(`no sheet model: ${(answer as SheetModelFailure).reason}`);
  }
  expectRecordHolds(answer);
  return answer;
}

/** The part's flat pattern: its size, area, holes and bend lines with their directions. */
function flatOf(model: SheetModel) {
  const pattern = FlatPattern.unfold(model);
  try {
    return {
      width: round(pattern.size.width),
      height: round(pattern.size.height),
      area: round(areaOf(pattern.faces)),
      holes: pattern.faces.flatMap(one => one.getHoleWires()).length,
      lines: pattern.bendLines.map(one => ({ angle: round(one.angle), up: one.up })),
    };
  } finally {
    pattern.dispose();
  }
}

/** The z of a wall's two sides, low then high: for walls lying flat. */
function levelsOf(model: SheetModel, wall: number): [number, number] {
  const zs = [...model.walls[wall].facesA, ...model.walls[wall].facesB].map(face => {
    const box = boxOf(face);
    expect(box.z[1] - box.z[0]).toBeLessThan(1e-6);
    return box.z[0];
  });
  return [Math.min(...zs), Math.max(...zs)];
}

/** The offsets of a jog stepped up from the plate, measured on the part: between the facing skins, the same side's, the outermost. */
function offsetsOf(model: SheetModel): Record<JogMeasure, number> {
  const [fixedLow, fixedHigh] = levelsOf(model, 0);
  const [farLow, farHigh] = levelsOf(model, 2);
  return {
    inside: round(farLow - fixedHigh),
    outside: round(farLow - fixedLow),
    overall: round(farHigh - fixedLow),
  };
}

/** A 100 × 60 base tab on XY, 2 thick: bottom at z = 0 (side A), top at z = 2 (side B). */
function basePlate(): Chain {
  return tab(sketch("xy", () => { testRect(100, 60); }));
}

/** A line on the plate's top face, in world coordinates. */
function lineOnTop(base: Chain, from: [number, number], to: [number, number]): Chain {
  let drawn: Chain;
  sketch(base.endFaces(), () => { drawn = line(from, to); });
  return drawn;
}

/** Lines on a face, in world coordinates, drawn in one sketch. */
function linesOn(faceOperand: Chain, ...ends: [[number, number], [number, number]][]): Chain[] {
  const drawn: Chain[] = [];
  sketch(faceOperand, () => { ends.forEach(([from, to]) => drawn.push(line(from, to))); });
  return drawn;
}

/** The layout of a jog of the test's sheet. */
function layoutOf(offset: number, measure: JogMeasure = 'inside', angle = 90) {
  const layout = JogLayouts.of({ offset, measure, angle, radius: R, thickness: T, kFactor: K });
  if ('tooSmall' in layout) {
    throw new Error("too small");
  }
  return layout;
}

describe("jog()", () => {
  setupOC();
  afterAll(() => FlatPattern.clearCache());

  describe("a plate", () => {
    it("steps a 100 × 60 plate along its middle: three walls, two bends one up and one down, the far wall parallel, the flat the plate", () => {
      sheetMetal(T);
      const base = basePlate();
      const j = jog(lineOnTop(base, [50, 0], [50, 60]), 5);
      const scene = render();
      const model = modelOf(scene);
      expect(model.walls).toHaveLength(3);
      expect(model.bends).toHaveLength(2);
      expect(model.bends.map(one => [one.angle, one.walls, one.feature])).toEqual([[90, [0, 1], object(j)], [90, [1, 2], object(j)]]);
      expect(model.bends.map(one => one.up).sort()).toEqual([false, true]);
      // The tab's wall keeps the side that stayed; the middle and far walls are the jog's.
      expect(model.walls.map(wall => wall.feature.getType())).toEqual(['tab', 'jog', 'jog']);
      // The far side (x < 50, the tie's other side) steps up 5 between the facing skins.
      expect(offsetsOf(model)).toEqual({ inside: 5, outside: 7, overall: 9 });
      // Material is preserved: the far side came closer by developed − projected, and the flat is the plate.
      const layout = layoutOf(5);
      expect(boxOf(model.solid).x).toEqual([round(layout.added), 100]);
      expect(boxOf(model.solid).z).toEqual([0, 9]);
      const flat = flatOf(model);
      expect(flat).toMatchObject({ width: 100, height: 60, area: 6000, holes: 0 });
      // The bend table shows one bend up and one down.
      expect(flat.lines.map(one => one.up).sort()).toEqual([false, true]);
      expect(flat.lines.map(one => one.angle)).toEqual([90, 90]);
    });

    for (const angle of [90, 45]) {
      for (const measure of JogLayouts.MEASURES) {
        it(`.measure('${measure}') at ${angle}°: the offset is found between the skins it names`, () => {
          sheetMetal(T);
          const base = basePlate();
          const chain = jog(lineOnTop(base, [50, 0], [50, 60]), 10).measure(measure);
          if (angle !== 90) {
            chain.angle(angle);
          }
          const model = modelOf(render());
          expect(offsetsOf(model)[measure]).toBe(10);
          expect(model.bends.map(one => one.angle)).toEqual([angle, angle]);
          // The middle wall slopes at the angle.
          const normal = FaceOps.getPlane(model.walls[1].facesA[0]).normal;
          expect(Math.abs(normal.z)).toBeCloseTo(Math.cos(angle * Math.PI / 180) === 0 ? 0 : Math.sin((90 - angle) * Math.PI / 180), 9);
          expect(flatOf(model)).toMatchObject({ width: 100, height: 60, area: 6000 });
        });
      }
    }

    it(".fixedLength(): the far edge keeps its place seen from above; the flat grows by developed − projected", () => {
      sheetMetal(T);
      const base = basePlate();
      jog(lineOnTop(base, [50, 0], [50, 60]), 5).fixedLength();
      const model = modelOf(render());
      expect(model.walls).toHaveLength(3);
      expect(boxOf(model.solid).x).toEqual([0, 100]);
      expect(offsetsOf(model).inside).toBe(5);
      const layout = layoutOf(5);
      const flat = flatOf(model);
      expect(flat.width).toBe(round(100 + layout.added));
      expect(flat.area).toBe(round((100 + layout.added) * 60));
      expect(flat.lines).toHaveLength(2);
    });

    it(".fixedLength() at 45°", () => {
      sheetMetal(T);
      const base = basePlate();
      jog(lineOnTop(base, [50, 0], [50, 60]), 10).angle(45).measure('outside').fixedLength();
      const model = modelOf(render());
      expect(boxOf(model.solid).x).toEqual([0, 100]);
      expect(offsetsOf(model).outside).toBe(10);
      const layout = layoutOf(10, 'outside', 45);
      expect(flatOf(model).width).toBe(round(100 + layout.added));
    });

    it(".fixedLength() where the flat must be shorter: a shallow jog with a K-factor under 0.5 cuts a slab off", () => {
      sheetMetal(T);
      const base = basePlate();
      jog(lineOnTop(base, [50, 0], [50, 60]), 0.5).angle(20).measure('outside').kFactor(0.3).fixedLength();
      const model = modelOf(render());
      const layout = JogLayouts.of({ offset: 0.5, measure: 'outside', angle: 20, radius: R, thickness: T, kFactor: 0.3 });
      if ('tooSmall' in layout) throw new Error("too small");
      expect(layout.added).toBeLessThan(0);
      expect(boxOf(model.solid).x).toEqual([0, 100]);
      expect(offsetsOf(model).outside).toBe(0.5);
      expect(flatOf(model).width).toBe(round(100 + layout.added));
    });

    it(".flip() steps down, away from the face the line is drawn on", () => {
      sheetMetal(T);
      const base = basePlate();
      jog(lineOnTop(base, [50, 0], [50, 60]), 5).flip();
      const model = modelOf(render());
      expect(boxOf(model.solid).z).toEqual([-7, 2]);
      const [fixedLow] = levelsOf(model, 0);
      const [, farHigh] = levelsOf(model, 2);
      // Stepping down, the facing skins are the fixed wall's bottom and the far wall's top.
      expect(round(fixedLow - farHigh)).toBe(5);
      expect(model.bends.map(one => one.up).sort()).toEqual([false, true]);
    });

    it(".keep('other') keeps the other side and steps the larger", () => {
      sheetMetal(T);
      const base = basePlate();
      jog(lineOnTop(base, [30, 0], [30, 60]), 5).keep('other');
      const model = modelOf(render());
      // x < 30 stays; the side past 30 steps up and comes closer.
      expect(boxOf(model.walls[0].facesA[0]).x[0]).toBe(0);
      expect(boxOf(model.solid).x[1]).toBe(round(100 - layoutOf(5).added));
      expect(offsetsOf(model).inside).toBe(5);
    });

    it("an offset just above the smallest builds; at the smallest and below it is refused, naming the smallest", () => {
      sheetMetal(T);
      const base = basePlate();
      jog(lineOnTop(base, [50, 0], [50, 60]), 4.01);
      expect(offsetsOf(modelOf(render())).inside).toBe(4.01);
      for (const offset of [4, 3]) {
        fresh();
        sheetMetal(T);
        const again = basePlate();
        jog(lineOnTop(again, [50, 0], [50, 60]), offset);
        expect(errorOf(render())).toBe(
          "The offset is too small for two bends of this radius and angle (minimum 4 mm).\nHint: Use an offset over 4 mm, or a smaller radius or angle.");
      }
    });

    it("a face and an edge picked on the far side before the jog still resolve after it", () => {
      sheetMetal(T);
      const base = basePlate();
      const tip = base.endEdges(0);
      jog(lineOnTop(base, [50, 0], [50, 60]), 5);
      const f = flange(20, tip);
      const scene = render();
      const model = modelOf(scene);
      expect(object(f).getError()).toBeNull();
      expect(model.walls).toHaveLength(4);
      expect(model.bends).toHaveLength(3);
      // The flange stands on the moved tip, at the far wall's height and where the far side came to.
      const flangeWall = model.walls.find(wall => wall.feature === object(f))!;
      const box = boxOf(flangeWall.facesA[0]);
      expect(box.z[1]).toBeGreaterThan(9 + 10);
      expect(box.x[0]).toBeLessThan(layoutOf(5).added + 1e-6);
    });
  });

  describe("a part with bends", () => {
    it("a flange on the far side moves with it and keeps its record", () => {
      sheetMetal(T);
      const base = basePlate();
      const f = flange(20, base.endEdges(edge().onPlane(plane("yz", 0))));
      // x < 35 with the flange (3300) is the smaller side: it steps.
      jog(lineOnTop(base, [35, 0], [35, 60]), 5);
      const model = modelOf(render());
      expect(model.walls).toHaveLength(4);
      expect(model.bends).toHaveLength(3);
      const flangeWall = model.walls.find(wall => wall.feature === object(f))!;
      // The flange stood up at x = 0 from its bend, z = T + R = 4 up to 20; stepped with its side, 7 higher.
      const zs = [...flangeWall.facesA, ...flangeWall.facesB].map(face => boxOf(face).z);
      expect(Math.min(...zs.map(z => z[0]))).toBe(11);
      expect(Math.max(...zs.map(z => z[1]))).toBe(27);
      const flat = flatOf(model);
      expect(flat.lines).toHaveLength(3);
    });

    it("a jog after a bend, on the wall the bend left: four walls, three bends, the flat the plate", () => {
      sheetMetal(T);
      const base = basePlate();
      // The bend keeps x < 80 and folds the rest up; the jog's line is drawn on the part as the bend left it.
      bend(lineOnTop(base, [80, 0], [80, 60]));
      const [l] = linesOn(select(face().onPlane("xy", T)), [[30, 0], [30, 60]]);
      jog(l, 5);
      const model = modelOf(render());
      expect(model.walls).toHaveLength(4);
      expect(model.bends).toHaveLength(3);
      expect(flatOf(model)).toMatchObject({ width: 100, height: 60, area: 6000 });
    });

    it("unbend() and rebend() of each of the jog's bends bring the part back", () => {
      const build = () => {
        sheetMetal(T);
        const base = basePlate();
        return jog(lineOnTop(base, [50, 0], [50, 60]), 5);
      };
      build();
      const before = modelOf(render());
      const beforeBox = boxOf(before.solid);
      const beforeVolume = volumeOf(before.solid);
      const beforeFlat = flatOf(before);
      for (const at of [0, 1]) {
        fresh();
        const j = build();
        const u = unbend(j.bendFaces(at * 2));
        rebend(u);
        const after = modelOf(render());
        expect(boxOf(after.solid)).toEqual(beforeBox);
        expect(Math.abs(volumeOf(after.solid) - beforeVolume)).toBeLessThan(1e-6 * beforeVolume);
        expect(after.walls).toHaveLength(3);
        expect(after.bends.map(one => [one.angle, one.up])).toEqual(before.bends.map(one => [one.angle, one.up]));
        expect(flatOf(after)).toEqual(beforeFlat);
      }
    });

    it("unbend() of one of the jog's bends lays it flat: two walls, one bend", () => {
      sheetMetal(T);
      const base = basePlate();
      const j = jog(lineOnTop(base, [50, 0], [50, 60]), 5);
      unbend(j.bendFaces(0));
      const model = modelOf(render());
      expect(model.bends).toHaveLength(1);
      expect(flatOf(model)).toMatchObject({ width: 100, height: 60, area: 6000 });
    });
  });

  describe("refusals", () => {
    it("a line too near the edge for the first bend: the larger side steps, the strip leaves the wall on the side that stays", () => {
      sheetMetal(T);
      const base = basePlate();
      jog(lineOnTop(base, [99, 0], [99, 60]), 5).keep('other');
      expect(errorOf(render())).toContain("There is not enough flat material around the line for the jog's first bend (needs 4.555 mm).");
    });

    it("a jog that runs off the wall names the largest offset that fits", () => {
      sheetMetal(T);
      const base = basePlate();
      // x > 93 steps: 7 past the line, where the jog needs ba/2 + m + ba = 7.833 with a middle wall of 1.
      jog(lineOnTop(base, [93, 0], [93, 60]), 5);
      const message = errorOf(render());
      expect(message).toMatch(/^The jog runs off the wall \(needs 7\.833 mm past the line, has 7 mm\)/);
      // 7 − 1.5·ba is the longest middle wall: an offset under 4 + 0.167.
      expect(message).toMatch(/: use an offset under 4\.16[67] mm\.$/);
    });

    it("a jog that runs off the wall with no offset fitting names the other side", () => {
      sheetMetal(T);
      const base = basePlate();
      jog(lineOnTop(base, [94, 0], [94, 60]), 5);
      expect(errorOf(render())).toBe(
        'The jog runs off the wall (needs 7.833 mm past the line, has 6 mm): use .keep("other").');
    });

    it("a jog that runs into a flange's bend", () => {
      sheetMetal(T);
      const base = basePlate();
      flange(20, base.endEdges(edge().onPlane(plane("yz", 100))));
      jog(lineOnTop(base, [90, 0], [90, 60]), 5);
      // The flange's bend starts R + T = 4 in from the plate's end: 6 of flat wall past the line.
      expect(errorOf(render())).toBe('The jog runs into a bend (needs 7.833 mm of flat wall past the line, has 6 mm): use .keep("other").');
    });

    it("a line drawn on a plane, not on a wall's face", () => {
      sheetMetal(T);
      basePlate();
      let drawn: Chain;
      sketch(plane("xy", { offset: 10 }), () => { drawn = line([50, 0], [50, 60]); });
      jog(drawn, 5);
      expect(errorOf(render())).toContain("Draw the jog line on a flat wall.");
    });

    it("a step that runs into the part: a flange of the side that stays folded back over the side that steps", () => {
      sheetMetal(T);
      const base = basePlate();
      // A flange at x = 100 leaning back over the plate (150°); the side past x = 50 stays with it, the rest steps up 40 into it.
      flange(80, base.endEdges(edge().onPlane(plane("yz", 100)))).angle(150);
      jog(lineOnTop(base, [50, 0], [50, 60]), 40);
      const message = errorOf(render());
      expect(message).toContain("The jog runs into the part.");
    });

    it("refuses an offset, an angle, a radius or a K-factor out of range, and unknown words", () => {
      for (const [set, offset, message] of [
        [(j: Chain) => j, 0, "jog: the offset must be greater than 0; got 0."],
        [(j: Chain) => j.angle(120), 5, "jog: the angle must be more than 0° and at most 90°; got 120."],
        [(j: Chain) => j.radius(0), 5, "jog: the bend radius must be greater than 0; got 0."],
        [(j: Chain) => j.kFactor(2), 5, "jog: the K-factor must be between 0 and 1; got 2."],
        [(j: Chain) => j.keep('smaller'), 5, 'jog: "smaller" is not a side to keep.'],
        [(j: Chain) => j.measure('middle'), 5, 'jog: "middle" is not a way to measure the offset.'],
      ] as const) {
        fresh();
        sheetMetal(T);
        const base = basePlate();
        set(jog(lineOnTop(base, [30, 0], [30, 60]), offset));
        expect(errorOf(render())).toContain(message);
      }
    });
  });

  describe("repeats", () => {
    it("repeat('linear') of a jog steps the plate again where the moved line lands", () => {
      sheetMetal(T);
      const base = basePlate();
      // x < 30 steps; the copy's line lands at x = 70, on the plate still, where x > 70 is the smaller side.
      const j = jog(lineOnTop(base, [30, 0], [30, 60]), 5);
      (repeat as Chain)("linear", "x", { count: 2, offset: 40 }, j);
      const model = modelOf(render());
      expect(model.walls).toHaveLength(5);
      expect(model.bends).toHaveLength(4);
      expect(new Set(model.bends.map(one => one.feature)).size).toBe(2);
      // Both ends step up 5 between the facing skins.
      expect(boxOf(model.solid).z).toEqual([0, 9]);
      expect(flatOf(model)).toMatchObject({ width: 100, height: 60, area: 6000 });
    });
  });

  describe("the accessors", () => {
    it("bendFaces() are the jog's four bend faces", () => {
      sheetMetal(T);
      const base = basePlate();
      const j = jog(lineOnTop(base, [50, 0], [50, 60]), 5);
      const scene = render();
      const model = modelOf(scene);
      const faces = object(j).getState('bend-faces') as Face[];
      expect(faces).toHaveLength(4);
      const own = model.bends.flatMap(one => [...one.facesA, ...one.facesB]);
      expect(faces.every(face => own.some(mine => mine.isSame(face)))).toBe(true);
    });
  });

  describe("the preview", () => {
    const request = (line: JogGhostRequest['line'], over: Partial<JogGhostRequest> = {}): JogGhostRequest => ({
      feature: 'jog', line, offset: 5, measure: 'inside', angle: 90, flip: false, keep: 'larger', fixedLength: false, radius: null, kFactor: null, ...over,
    });
    const FILE = "jog-preview.fluid.js";
    let at = 0;
    function lineRef(line: Chain): JogGhostRequest['line'][number] {
      at += 1;
      locatedIn(FILE, line, at);
      return { kind: 'statement', filePath: FILE, line: at };
    }

    it("is the jog's bends and the side that moved, as the build makes them, with the line for the dialog's glyph", () => {
      sheetMetal(T);
      const base = basePlate();
      const l = lineOnTop(base, [50, 0], [50, 60]);
      const scene = render();
      const ghost = buildFeatureGhost(scene, request([lineRef(l)]), DEFAULT_MESH_CONFIG);
      expect(ghost.ok).toBe(true);
      if (!ghost.ok) return;
      const box = ghostBox(ghost);
      expect(box.z[1]).toBeCloseTo(9, 4);
      expect(box.x[0]).toBeCloseTo(layoutOf(5).added, 4);
      expect(box.x[1]).toBeLessThan(50 + allowance(90) / 2 + 1e-4);
      expect(ghost.derived).toMatchObject({ lineCount: 1, middleX: 50, middleY: 30, middleZ: T, fixedX: 1, normalZ: 1, length: 60, added: 0 });
      expect(ghost.derived!.minimum).toBeCloseTo(4, 9);
      expect(modelOf(scene).walls).toHaveLength(1);
    });

    it("follows fixed length: the far edge stays and the flat's growth is derived", () => {
      sheetMetal(T);
      const base = basePlate();
      const l = lineOnTop(base, [50, 0], [50, 60]);
      const scene = render();
      const ghost = buildFeatureGhost(scene, request([lineRef(l)], { fixedLength: true }), DEFAULT_MESH_CONFIG);
      expect(ghost.ok).toBe(true);
      if (!ghost.ok) return;
      expect(ghostBox(ghost).x[0]).toBeCloseTo(0, 4);
      expect(ghost.derived!.added).toBeCloseTo(layoutOf(5).added, 9);
    });

    it("refuses what the build refuses, in the dialog's words", () => {
      sheetMetal(T);
      const base = basePlate();
      const l = lineOnTop(base, [50, 0], [50, 60]);
      const near = lineOnTop(base, [94, 0], [94, 60]);
      const scene = render();
      const small = buildFeatureGhost(scene, request([lineRef(l)], { offset: 3 }), DEFAULT_MESH_CONFIG);
      expect(small).toMatchObject({
        ok: false,
        surface: true,
        reason: "The offset is too small for two bends of this radius and angle (minimum 4 mm).",
      });
      const off = buildFeatureGhost(scene, request([lineRef(near)]), DEFAULT_MESH_CONFIG);
      expect(off).toMatchObject({ ok: false, surface: true, reason: "The jog runs off the wall (needs 7.833 mm past the line, has 6 mm): use Fixed side Other." });
    });
  });

  describe("the statement", () => {
    it("is a known feature type with its own variable hint", () => {
      expect(SceneTypes.ENGINE.has('jog')).toBe(true);
      expect(nameHintFor('jog')).toBe('jg');
    });

    it("carries every option through copy, compare, serialize and dependencies", () => {
      sheetMetal(T);
      const base = basePlate();
      const l = object(lineOnTop(base, [30, 0], [30, 60]));
      const rules = new SheetMetalRules(3);
      const lookup = () => RulesLookup.capture({ getLastStatement: () => null } as never);
      expectOptionsCarried(() => new Jog(lookup(), l, 5), {
        angle: j => { j.angle(45); },
        flip: j => { j.flip(); },
        keep: j => { j.keep('other'); },
        measure: j => { j.measure('overall'); },
        fixedLength: j => { j.fixedLength(); },
        radius: j => { j.radius(1); },
        kFactor: j => { j.kFactor(0.3); },
        rules: j => { j.rules(rules); },
      });
      expect(new Jog(lookup(), l, 5).compareTo(new Jog(lookup(), l, 6))).toBe(false);
    });

    it("lists its line and its rules among what it depends on", () => {
      const sm = sheetMetal(T);
      const base = basePlate();
      const l = lineOnTop(base, [30, 0], [30, 60]);
      const j = object(jog(l, 5));
      expect(j.getDependencies()).toContain(object(l));
      expect(j.getDependencies()).toContain(object(sm));
    });

    it("takes one line and a number", () => {
      sheetMetal(T);
      const base = basePlate();
      const l = lineOnTop(base, [30, 0], [30, 60]);
      expect(() => (jog as Chain)(l)).toThrow("jog() takes a line drawn on a wall and the offset, e.g. jog(l, 5); got");
      expect(() => (jog as Chain)(5, l)).toThrow("jog() takes a line drawn on a wall and the offset");
    });

    it("names its line for the edit dialog: the sketch line by its own statement", () => {
      const FILE = "jog-sources.fluid.js";
      sheetMetal(T);
      const base = basePlate();
      const l = locatedIn(FILE, lineOnTop(base, [30, 0], [30, 60]), 5);
      const j = locatedIn(FILE, jog(l, 5), 7);
      const scene = render();
      const index = scene.getAllSceneObjects().indexOf(object(j));
      const result = resolveFeatureSources(scene, { index, type: "jog", line: 7, column: 0 });
      expect(result).toEqual({ ok: true, feature: "jog", line: [{ kind: "sketch", filePath: FILE, line: 5, column: 0 }] });
    });
  });
});
