import { describe, it, expect, afterAll } from "vitest";
import { setupOC, render } from "../../setup.js";
import sheetMetal from "../../../core/sheet-metal/sheet-metal.js";
import tab from "../../../core/sheet-metal/tab.js";
import flange from "../../../core/sheet-metal/flange.js";
import contourFlange from "../../../core/sheet-metal/contour-flange.js";
import bend from "../../../core/sheet-metal/bend.js";
import hem from "../../../core/sheet-metal/hem.js";
import cutout from "../../../core/sheet-metal/cutout.js";
import unbend from "../../../core/sheet-metal/unbend.js";
import rebend from "../../../core/sheet-metal/rebend.js";
import sketch from "../../../core/sketch.js";
import select from "../../../core/select.js";
import extrude from "../../../core/extrude.js";
import plane from "../../../core/plane.js";
import repeat from "../../../core/repeat.js";
import part from "../../../core/part.js";
import { line } from "../../../core/2d/index.js";
import { face } from "../../../filters/index.js";
import type { Face } from "../../../common/face.js";
import type { Solid } from "../../../common/solid.js";
import type { SceneObject } from "../../../common/scene-object.js";
import type { Scene } from "../../../rendering/scene.js";
import { getSceneManager } from "../../../scene-manager.js";
import { SubShapeLineage } from "../../../helpers/sub-shape-lineage.js";
import { getOC } from "../../../oc/init.js";
import { ShapeOps } from "../../../oc/shape-ops.js";
import { FaceOps } from "../../../oc/face-ops.js";
import { EdgeOps } from "../../../oc/edge-ops.js";
import { Explorer } from "../../../oc/explorer.js";
import { ShapeValidator } from "../../../oc/shape-validator.js";
import { BendMath } from "../../../oc/sheet-metal/bend-math.js";
import { FlatPattern } from "../../../oc/sheet-metal/flat-pattern.js";
import { SheetModel } from "../../../features/sheet-metal/sheet-model.js";
import { Unbend } from "../../../features/sheet-metal/unbend.js";
import { Rebend } from "../../../features/sheet-metal/rebend.js";
import { Cutout } from "../../../features/sheet-metal/cutout.js";
import { testRect } from "../../helpers/profiles.js";
import { expectOptionsCarried } from "../../helpers/option-contract.js";
import { RulesLookup } from "../../../features/sheet-metal/rules-lookup.js";
import { SceneTypes } from "../../../common/scene-types.js";
import { nameHintFor } from "../../../selection/types.js";
import { resolveFeatureSources } from "../../../selection/feature-sources.js";
import { buildFeatureGhost, type UnbendGhostRequest } from "../../../rendering/feature-ghost.js";
import { DEFAULT_MESH_CONFIG } from "../../../oc/mesh.js";
import { DefaultNames } from "../../../rendering/default-names.js";
import { FlatPatternViews } from "../../../features/sheet-metal/flat-pattern-view.js";
import { ghostBox, locatedIn } from "../../helpers/swept-surfaces.js";

type Chain = any;
const object = (value: unknown) => value as SceneObject;
const round = (value: number) => Math.round(value * 1e4) / 1e4 + 0;

const T = 2;
const R = 2;
const K = 0.45;
const allowance = (angle: number, radius = R) => BendMath.allowance(angle, radius, K, T);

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

function boxOf(shape: { getShape(): any }) {
  const box = ShapeOps.getExactBoundingBoxRaw(shape.getShape());
  return {
    x: [round(box.minX), round(box.maxX)],
    y: [round(box.minY), round(box.maxY)],
    z: [round(box.minZ), round(box.maxZ)],
  };
}

/** Volume integrated to 1e-9: the default is too coarse for faces bounded by B-splines. */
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

function expectValidSolid(solid: Solid) {
  expect(ShapeValidator.validate(solid.getShape()).findings).toEqual([]);
}

/** The scene's one part and its sheet model. */
function partOf(scene: Scene, at = 0): { solid: Solid; model: SheetModel } {
  expect(errorsOf(scene)).toEqual([]);
  const solids = solidsOf(scene);
  const solid = solids[at];
  expectValidSolid(solid);
  const model = SheetModel.of(solid, scene);
  if (SheetModel.isFailure(model)) {
    throw new Error(`no sheet model: ${model.reason}`);
  }
  return { solid, model };
}

/** The part's flat pattern: its size, area and holes. */
function flatOf(model: SheetModel) {
  const pattern = FlatPattern.unfold(model);
  try {
    return {
      width: round(pattern.size.width),
      height: round(pattern.size.height),
      area: round(areaOf(pattern.faces)),
      holes: pattern.faces.flatMap(one => one.getHoleWires()).length,
      lines: pattern.bendLines.length,
    };
  } finally {
    pattern.dispose();
  }
}

/** What a round trip must bring back: the solid's measure, its sheet model wall for wall and bend for bend, its flat pattern. */
function measure(scene: Scene, at = 0) {
  const { solid, model } = partOf(scene, at);
  return {
    makers: makersOf(scene, model),
    solid,
    volume: volumeOf(solid),
    box: boxOf(solid),
    faces: solid.getFaces().length,
    walls: model.walls.map(wall => ({ a: wall.facesA.length, b: wall.facesB.length, area: round(areaOf([...wall.facesA, ...wall.facesB])) })),
    bends: model.bends.map(one => ({
      radius: round(one.radius), angle: round(one.angle), kFactor: one.kFactor, up: one.up, walls: one.walls,
      area: round(areaOf([...one.facesA, ...one.facesB])),
    })),
    flat: flatOf(model),
  };
}

/** How the timeline names the tool that made each wall and each bend of `model`. */
function makersOf(scene: Scene, model: SheetModel): { walls: string[]; bends: string[] } {
  const labels = DefaultNames.labelsFor(scene.getAllSceneObjects());
  const label = (object: SceneObject) => DefaultNames.labelFor(object, labels);
  return { walls: model.walls.map(wall => label(wall.feature)), bends: model.bends.map(bend => label(bend.feature)) };
}

/** The largest distance from a vertex of either solid to the other's boundary. */
function deviation(one: Solid, other: Solid): number {
  const oc = getOC();
  const VERTEX = oc.TopAbs_ShapeEnum.TopAbs_VERTEX as any;
  const skin = (solid: Solid) => ShapeOps.makeCompoundRaw(solid.getFaces().map(own => own.getShape()));
  let largest = 0;
  for (const [from, to] of [[one, other], [other, one]] as const) {
    const target = skin(to);
    try {
      for (const vertex of Explorer.findShapes(from.getShape(), VERTEX)) {
        largest = Math.max(largest, EdgeOps.distanceBetweenRaw(vertex, target));
        vertex.delete();
      }
    } finally {
      target.delete();
    }
  }
  return largest;
}

/** `build` measured as it stands, then unbent (with `between` done flat) and rebent: both measures. */
function roundTrip(build: () => Chain, between?: (built: Chain, u: Chain) => void) {
  build();
  const before = measure(render());
  fresh();
  const built = build();
  const u = unbend();
  between?.(built, u);
  rebend(u);
  const scene = render();
  const after = measure(scene);
  return { before, after, scene };
}

/** The round trip brought the part back: same volume, box, faces, sheet model and flat pattern; the solids congruent. */
function expectRestored(before: ReturnType<typeof measure>, after: ReturnType<typeof measure>) {
  // A folded bend's edges are carried onto its cylinder as the bend tool's are: exact curves on the
  // surface, their 3D curves within the kernel's tolerance — the volume within a millionth.
  expect(Math.abs(after.volume - before.volume)).toBeLessThan(1e-6 * before.volume);
  expect(after.box).toEqual(before.box);
  expect(after.faces).toBe(before.faces);
  // Every wall and bend told by the tool that made it before the unbend, not by the rebend.
  expect(after.makers).toEqual(before.makers);
  expect(after.walls).toEqual(before.walls);
  expect(after.bends).toEqual(before.bends);
  expect(after.flat).toEqual(before.flat);
  expect(deviation(before.solid, after.solid)).toBeLessThan(1e-4);
}

/** A 100 × 60 base tab on XY, 2 thick: bottom at z = 0 (side A), top at z = 2 (side B). */
function basePlate(): Chain {
  return tab(sketch("xy", () => { testRect(100, 60); }));
}

/** An L: the base and a 40 flange up on its right edge (x = 100). */
function lPart(): Chain {
  sheetMetal(T);
  const base = basePlate();
  return { base, f: flange(40, base.endEdges(2)) };
}

/** A U: the base with a 40 flange up on its left and its right edges. */
function uPart(): Chain {
  sheetMetal(T);
  const base = basePlate();
  return { base, left: flange(40, base.endEdges(0)), right: flange(40, base.endEdges(2)) };
}

/** A 20 × 10 slot across the right bend line of the L or the U, laid flat: from x = 90 to 110 on the flat part's top. */
function slotAcrossBend() {
  return cutout(sketch(plane("xy", { offset: T }), () => { testRect(20, 10, { at: [90, 25] }); }));
}

describe("unbend() and rebend()", () => {
  setupOC();
  afterAll(() => FlatPattern.clearCache());

  describe("an L", () => {
    it("unbend() lays the bend flat: one wall, no bend, the flat pattern's outline, the same flat pattern", () => {
      lPart();
      const before = measure(render());
      fresh();
      lPart();
      const u = unbend();
      const scene = render();
      const { solid, model } = partOf(scene);
      expect(model.walls).toHaveLength(1);
      expect(model.bends).toHaveLength(0);
      const length = 100 - (R + T) + allowance(90) + (40 - (R + T));
      expect(boxOf(solid)).toEqual({ x: [0, round(length)], y: [0, 60], z: [0, T] });
      expect(volumeOf(solid)).toBeCloseTo(length * 60 * T, 6);
      expect(flatOf(model)).toEqual({ ...before.flat, lines: 0 });
      // The seams between the strip and its walls are kept: the strip is two faces of its own.
      expect(solid.getFaces().length).toBeGreaterThan(6);
      expect(object(u).getWarnings()).toEqual([Unbend.OPEN_WARNING]);
    });

    it("unbend() then rebend() with nothing between brings the part back", () => {
      const { before, after, scene } = roundTrip(lPart);
      expectRestored(before, after);
      expect(before.makers).toEqual({ walls: ["Tab 1", "Flange 1"], bends: ["Flange 1"] });
      const unbends = scene.getAllSceneObjects().filter(o => o instanceof Unbend);
      expect(unbends.map(o => o.getWarnings())).toEqual([[]]);
    });

    it("the flat pattern view names the walls by the tools that made them: the unbend's while flat, their own once folded back", () => {
      lPart();
      const [before] = FlatPatternViews.of(render(), 'mm');
      fresh();
      lPart();
      unbend();
      const [flat] = FlatPatternViews.of(render(), 'mm');
      fresh();
      lPart();
      rebend(unbend());
      const [after] = FlatPatternViews.of(render(), 'mm');
      expect(before.fixed.label).toBe("Tab 1");
      expect(before.walls.map(wall => wall.label)).toEqual(["Tab 1", "Flange 1"]);
      // While flat, the base, the strip and the flange are one wall the unbend joined (drawn as its three faces).
      expect(flat.fixed.label).toBe("Unbend 1");
      expect(new Set(flat.walls.map(wall => [wall.id, wall.label].join(" ")))).toEqual(new Set(["0 Unbend 1"]));
      expect(after.fixed).toEqual(before.fixed);
      expect(after.label).toBe(before.label);
      expect(after.walls.map(wall => wall.label)).toEqual(before.walls.map(wall => wall.label));
    });

    it("a slot cut across the bend line while flat goes round the bend once folded; the flat pattern shows it straight", () => {
      const { before, after } = roundTrip(lPart, () => { slotAcrossBend(); });
      const { model } = { model: SheetModel.of(after.solid, render()) as SheetModel };
      expect(after.box).toEqual(before.box);
      expect(after.walls.length).toBe(2);
      expect(after.bends.map(one => [one.radius, one.angle, one.walls])).toEqual([[R, 90, [0, 1]]]);
      // The slot is on the base, round the bend and up the flange: the bend is two faces on each side.
      expect(model.bends[0].facesA.length).toBe(2);
      expect(model.bends[0].facesB.length).toBe(2);
      // Flat, it is the 20 × 10 slot, straight.
      // The slot parts the bend line in two.
      expect(after.flat).toEqual({ ...before.flat, area: round(before.flat.area - 200), holes: 1, lines: 2 });
      const removed = 200 * T - BendMath.allowance(90, R, K, T) * 10 * T + (Math.PI / 2) * T * (R + T / 2) * 10;
      expect(Math.abs(after.volume - (before.volume - removed))).toBeLessThan(1e-6 * before.volume);
    });

    it("a face of the flange picked before the unbend is that face after the rebend", () => {
      lPart();
      const pick = select(face().onPlane("yz", 100));
      unbend();
      rebend();
      const scene = render();
      const { solid } = partOf(scene);
      const picked = object(pick).getShapes() as Face[];
      expect(picked).toHaveLength(1);
      const holder = scene.getAllSceneObjects().find(o => o.getType() === 'flange')!;
      const standing = SubShapeLineage.asTheyStand(picked, holder) as Face[];
      expect(standing).toHaveLength(1);
      expect(solid.getFaces().some(own => own.isSame(standing[0]))).toBe(true);
      const plane = FaceOps.getPlane(standing[0]);
      expect(Math.abs(plane.normal.x)).toBeCloseTo(1, 9);
      expect(plane.origin.x).toBeCloseTo(100, 9);
    });

    it(".fixed(face) keeps the flange in place and lays the base flat beside it", () => {
      const { f } = lPart();
      const outside = select(face().onPlane("yz", 100));
      unbend().fixed(outside);
      const { solid, model } = partOf(render());
      expect(model.walls).toHaveLength(1);
      const length = 100 - (R + T) + allowance(90) + (40 - (R + T));
      // The flange stays standing at x = 98..100; the base hangs below it, flat in its plane.
      expect(boxOf(solid)).toEqual({ x: [98, 100], y: [0, 60], z: [round(40 - length), 40] });
      void f;
    });

    it(".fixed() takes a face given by an accessor in the chained call", () => {
      const { base } = lPart();
      const u = unbend().fixed(base.startFaces());
      const { solid } = partOf(render());
      expect(object(u).getError()).toBeFalsy();
      expect(boxOf(solid)).toEqual({ x: [0, round(100 - (R + T) + allowance(90) + (40 - (R + T)))], y: [0, 60], z: [0, 2] });
    });
  });

  describe("a U", () => {
    it("unbend(f) lays one bend flat; the other stays as it was", () => {
      const { before } = { before: (() => { uPart(); return measure(render()); })() };
      fresh();
      const { right } = uPart();
      unbend(right);
      const { model } = partOf(render());
      expect(model.walls).toHaveLength(2);
      expect(model.bends.map(one => [round(one.radius), one.angle, one.walls])).toEqual([[R, 90, [0, 1]]]);
      // The flat pattern is the same; the first wall is still the base, joined with the right flange.
      expect(flatOf(model)).toEqual({ ...before.flat, lines: 1 });
      expect(model.walls[0].feature.getType()).toBe('unbend');
    });

    it("rebend brings every wall and bend back in its place", () => {
      const { before, after } = roundTrip(() => {
        const part = uPart();
        return part;
      });
      expectRestored(before, after);
    });

    it("one bend's round trip, with the other bent: the ids come back as they were", () => {
      uPart();
      const before = measure(render());
      fresh();
      const { right } = uPart();
      const u = unbend(right.bendFaces());
      rebend(u);
      const after = measure(render());
      expectRestored(before, after);
    });

    it("nested unbends fold back in reverse", () => {
      uPart();
      const before = measure(render());
      fresh();
      const { left, right } = uPart();
      const u1 = unbend(left);
      const u2 = unbend(right);
      slotAcrossBend();
      rebend(u2);
      rebend(u1);
      const scene = render();
      const after = measure(scene);
      expect(after.walls.length).toBe(3);
      expect(after.makers).toEqual(before.makers);
      expect(before.makers).toEqual({ walls: ["Tab 1", "Flange 1", "Flange 2"], bends: ["Flange 1", "Flange 2"] });
      expect(after.bends.map(one => [one.radius, one.angle, one.walls])).toEqual(before.bends.map(one => [one.radius, one.angle, one.walls]));
      expect(after.flat).toEqual({ ...before.flat, area: round(before.flat.area - 200), holes: 1, lines: 3 });
    });
  });

  describe("the tools that made the walls and bends", () => {
    it("nested: the inner rebend gives back the outer unbend's wall, the outer its own walls", () => {
      const { left, right } = uPart();
      const u1 = unbend(left);
      const u2 = unbend(right);
      const inner = measure(render());
      expect(inner.makers).toEqual({ walls: ["Unbend 2"], bends: [] });
      fresh();
      const again = uPart();
      const v1 = unbend(again.left);
      rebend(unbend(again.right));
      const between = measure(render());
      // The base and the left flange still flat, one wall of the first unbend; the right flange its own again.
      expect(between.makers).toEqual({ walls: ["Unbend 1", "Flange 2"], bends: ["Flange 2"] });
      fresh();
      const last = uPart();
      const w1 = unbend(last.left);
      rebend(unbend(last.right));
      rebend(w1);
      expect(measure(render()).makers).toEqual({ walls: ["Tab 1", "Flange 1", "Flange 2"], bends: ["Flange 1", "Flange 2"] });
      void u1; void u2; void v1;
    });

    it("a tray: its four bends laid flat and folded back, every wall and bend the flange's again", () => {
      const { before, after } = roundTrip(() => {
        sheetMetal(T);
        const base = basePlate();
        return flange(20, base.endEdges());
      });
      expect(before.makers).toEqual({ walls: ["Tab 1", "Flange 1", "Flange 1", "Flange 1", "Flange 1"], bends: ["Flange 1", "Flange 1", "Flange 1", "Flange 1"] });
      expectRestored(before, after);
    });

    it("a message naming a wall's maker after a round trip names the tool that made the wall", () => {
      sheetMetal(T);
      const cf = contourFlange(sketch("xz", () => {
        line([0, 0], [100, 0]);
        line([100, 0], [100, 40]);
        line([100, 40], [20, 40]);
        line([20, 40], [20, 15]);
        line([20, 15], [60, 15]);
      })).distance(30).name("Spiral");
      rebend(unbend((cf as Chain).bendFaces(0)));
      const u = unbend((cf as Chain).bendFaces(6));
      render();
      expect(object(u).getError()).toBe("Laid flat, the wall of Spiral would run into the part.\nHint: Unbend fewer bends, or keep another wall in place: .fixed(face).");
    });
  });

  describe("bends from every tool", () => {
    it("contour flange: a Z's two bends", () => {
      const { before, after } = roundTrip(() => {
        sheetMetal(T);
        return contourFlange(sketch("xz", () => {
          line([0, 0], [40, 0]);
          line([40, 0], [40, 30]);
          line([40, 30], [80, 30]);
        })).distance(60);
      });
      expectRestored(before, after);
    });

    it("bend(): a fold of the plate along a line", () => {
      const { before, after } = roundTrip(() => {
        sheetMetal(T);
        const base = basePlate();
        let drawn: Chain;
        sketch(base.endFaces(), () => { drawn = line([50, 0], [50, 60]); });
        return bend(drawn);
      });
      expectRestored(before, after);
    });

    it("hem(): a closed hem, 180°", () => {
      const { before, after } = roundTrip(() => {
        sheetMetal(T);
        return hem(6, basePlate().endEdges(3));
      });
      expect(before.bends.map(one => one.angle)).toEqual([180]);
      expectRestored(before, after);
    });

    it("hem(): a rolled hem, its bend joining one wall", () => {
      const { before, after } = roundTrip(() => {
        sheetMetal(T);
        return hem(basePlate().endEdges(3)).type("rolled").radius(2);
      });
      expect(before.bends.map(one => [one.angle, one.walls])).toEqual([[270, [0]]]);
      expectRestored(before, after);
    });
  });

  describe("material on the strip", () => {
    it("a tab one sheet thick in the sheet's plane, bridging a slot in the strip, folds with it", () => {
      const { before, after } = roundTrip(lPart, () => {
        slotAcrossBend();
        tab(sketch("xy", () => { testRect(2, 10, { at: [97, 25] }); }));
      });
      expect(after.bends.map(one => [one.radius, one.angle, one.walls])).toEqual([[R, 90, [0, 1]]]);
      // The bridge splits the slot in two, flat as folded.
      expect(after.flat).toMatchObject({ width: before.flat.width, height: before.flat.height, holes: 2, area: round(before.flat.area - 180) });
    });

    it("a block standing on the strip cannot be folded: the rebend names it", () => {
      lPart();
      unbend();
      sketch(plane("xy", { offset: T }), () => { testRect(2, 20, { at: [97, 20] }); });
      (extrude(5) as Chain).name("Block");
      const r = rebend();
      render();
      expect(object(r).getError()).toContain("The flattened bend can no longer be folded: Block");
    });

    it("a pocket half through the strip cannot be folded", () => {
      lPart();
      unbend();
      // From half way through the sheet up: a pocket 1 deep in the strip's top.
      sketch(plane("xy", { offset: T / 2 }), () => { testRect(2, 20, { at: [97, 20] }); });
      (extrude(5) as Chain).remove().name("Pocket");
      const r = rebend();
      render();
      expect(object(r).getError()).toContain("The flattened bend can no longer be folded: Pocket");
    });
  });

  describe("refusals and warnings", () => {
    it("a face that is no bend's", () => {
      const { base } = lPart();
      const u = unbend(base.endFaces());
      render();
      expect(object(u).getError()).toBe("Pick the curved face of a bend.\nHint: Pick the round face where the sheet turns, or give the feature that made it: unbend(f).");
    });

    it("a side that would run into the part once flat: the unbend names its wall", () => {
      fresh();
      sheetMetal(T);
      // A spiral: base, up, back over the base, down, and a last wall in towards the middle.
      const cf = contourFlange(sketch("xz", () => {
        line([0, 0], [100, 0]);
        line([100, 0], [100, 40]);
        line([100, 40], [20, 40]);
        line([20, 40], [20, 15]);
        line([20, 15], [60, 15]);
      })).distance(30).name("Spiral");
      // The last bend: laid flat with the base in place, the last wall goes on down through the base.
      const u = unbend((cf as Chain).bendFaces(6));
      render();
      expect(object(u).getError()).toBe("Laid flat, the wall of Spiral would run into the part.\nHint: Unbend fewer bends, or keep another wall in place: .fixed(face).");
    });

    it("a bend a plain cut went through first: the unbend names the cut", () => {
      lPart();
      sketch(plane("xy", { offset: 2 }), () => { testRect(1, 20, { at: [96.5, 20] }); });
      (extrude(20) as Chain).symmetric().remove().name("Notch");
      const u = unbend();
      render();
      expect(object(u).getError()).toBe("This bend cannot be laid flat: Notch changed it.\nHint: Unbend before that feature, or remove it.");
    });

    it("a rebend with no unbend before it", () => {
      lPart();
      const r = rebend();
      render();
      expect(object(r).getError()).toBe("There is no unbend to fold back.\nHint: Add unbend() before it, or pass the unbend: rebend(u).");
    });

    it("an unbend folded back twice", () => {
      lPart();
      const u = unbend();
      rebend(u);
      const again = rebend(u);
      render();
      expect(object(again).getError()).toContain("That unbend is already folded back.");
    });

    it("an unbend no rebend folds back builds, with a warning", () => {
      lPart();
      const u = unbend();
      const scene = render();
      expect(object(u).getError()).toBeFalsy();
      expect(object(u).getWarnings()).toEqual([Unbend.OPEN_WARNING]);
      expect(errorsOf(scene)).toEqual([]);
    });

    it("rebend() folds back the nearest open unbend before it", () => {
      const { left, right } = uPart();
      const u1 = unbend(left);
      const u2 = unbend(right);
      const r1 = rebend();
      const r2 = rebend();
      render();
      expect((object(r1) as Rebend).unbendOperand).toBe(u2);
      expect((object(r2) as Rebend).unbendOperand).toBe(u1);
    });

    it("the cut-out's refusal across a bend points to unbend … rebend", () => {
      expect(Cutout.ACROSS_BEND_HINT).toContain("unbend() and rebend()");
    });
  });

  describe("the previews", () => {
    const FILE = "/ws/unbend.fluid.js";
    const located = <T,>(value: T, line: number) => locatedIn(FILE, value, line);
    const unbendGhost = (scene: Scene, options: Partial<UnbendGhostRequest> = {}) => buildFeatureGhost(scene, {
      feature: "unbend", bends: [], all: true, fixed: null, ...options,
    }, DEFAULT_MESH_CONFIG);
    const rebendGhost = (scene: Scene, line: number | null, exclude?: number) => buildFeatureGhost(scene, {
      feature: "rebend",
      unbend: line === null ? null : { filePath: FILE, line },
      ...(exclude ? { exclude: { filePath: FILE, line: exclude } } : {}),
    }, DEFAULT_MESH_CONFIG);
    /** A pick of the part's first face that is curved (a bend's), or flat. */
    const facePick = (scene: Scene, curved = true) => {
      const solid = solidsOf(scene)[0];
      const faces = Explorer.findFacesWrapped(solid);
      const index = faces.findIndex(one => (FaceOps.tryGetPlane(one as Face) === null) === curved);
      faces.forEach(one => one.dispose());
      return { shapeId: solid.id, index };
    };
    it("unbend: the part laid flat, as the build lays it", () => {
      lPart();
      const scene = render();
      const all = unbendGhost(scene);
      expect(all).toMatchObject({ ok: true, derived: { bendCount: 1 } });
      const box = ghostBox(all);
      expect(box.y).toEqual([0, 60]);
      expect(box.z).toEqual([0, 2]);
      expect(box.x[1]).toBeCloseTo(136.5553, 3);
      expect(ghostBox(unbendGhost(scene, { all: false, bends: [facePick(scene)] }))).toEqual(box);
    });

    it("unbend: refuses what the build refuses, in its words", () => {
      lPart();
      const scene = render();
      expect(unbendGhost(scene, { all: false })).toEqual({ ok: false, reason: "Pick the curved face of a bend, or choose All bends." });
      expect(unbendGhost(scene, { all: false, bends: [facePick(scene, false)] }))
        .toMatchObject({ ok: false, reason: expect.stringContaining("Pick the curved face of a bend.") });
      fresh();
      sheetMetal(T);
      basePlate();
      expect(unbendGhost(render())).toMatchObject({ ok: false, reason: expect.stringContaining("This part has no bend to unbend.") });
    });

    it("unbend, edited: the part read as it stood before the unbend", () => {
      lPart();
      located(unbend(), 4);
      const scene = render();
      expect(ghostBox(unbendGhost(scene, { exclude: { filePath: FILE, line: 4 } })).x[1]).toBeCloseTo(136.5553, 3);
    });

    it("rebend: the bends folded back, cuts and all; refused without an unbend", () => {
      lPart();
      located(unbend(), 4);
      slotAcrossBend();
      const scene = render();
      expect(ghostBox(rebendGhost(scene, 4))).toEqual({ x: [0, 100], y: [0, 60], z: [0, 40] });
      expect(rebendGhost(scene, null)).toMatchObject({ ok: false, reason: expect.stringContaining("There is no unbend to fold back.") });
      expect(rebendGhost(scene, 99)).toEqual({ ok: false, reason: "That unbend is not in the rendered scene." });
    });

    it("rebend, in a part, a cut between: the part found where the cut left it", () => {
      (part as Chain)("Bracket", () => {
        lPart();
        located(unbend(), 4);
        slotAcrossBend();
      });
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      expect(ghostBox(rebendGhost(scene, 4))).toEqual({ x: [0, 100], y: [0, 60], z: [0, 40] });
    });

    it("rebend, edited: the part read as it stood before the rebend", () => {
      lPart();
      const u = located(unbend(), 4);
      located(rebend(u), 5);
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      expect(ghostBox(rebendGhost(scene, 4, 5))).toEqual({ x: [0, 100], y: [0, 60], z: [0, 40] });
    });
  });

  describe("the statements as scene objects", () => {
    it("carry .fixed() through copy, compare, dependencies and serialize", () => {
      const { base, f } = lPart();
      const lookup = () => RulesLookup.capture({ getLastStatement: () => null } as never);
      expectOptionsCarried(() => new Unbend(lookup(), [object(f)]), {
        fixed: u => { u.fixed(object(base.endFaces())); },
      });
    });

    it("are known types with variable hints", () => {
      expect(SceneTypes.ENGINE.has("unbend")).toBe(true);
      expect(SceneTypes.ENGINE.has("rebend")).toBe(true);
      expect(nameHintFor("unbend")).toBe("ub");
      expect(nameHintFor("rebend")).toBe("rb");
    });

    it("a repeat of the rebend alone copies its unbend with it, which finds no bends where it lands", () => {
      lPart();
      const u = unbend();
      const r = rebend(u);
      (repeat as Chain)("linear", "y", { count: 2, offset: 100 }, r);
      const scene = render();
      expect(object(r).getError()).toBeFalsy();
      expect(object(u).getWarnings()).toEqual([]);
      const copies = (type: string, original: unknown) => scene.getAllSceneObjects()
        .filter(o => o.getType() === type && o !== object(original)).map(o => o.getError());
      expect(copies("unbend", u)).toEqual(["unbend: the bends of this copy are not on a part.\nHint: Repeat the unbend together with the part it unbends."]);
      expect(copies("rebend", r)).toEqual(["rebend: its unbend did not build.\nHint: Fix the error on the unbend first."]);
    });

    it("give the edit dialog their bends, fixed face and unbend", () => {
      const FILE = "/tmp/unbend-sources.fluid.js";
      const { base, f } = lPart();
      locatedIn(FILE, base, 3);
      const u = locatedIn(FILE, unbend(f), 4);
      const r = locatedIn(FILE, rebend(u), 5);
      const outside = select(face().onPlane("yz", 100));
      const fixed = locatedIn(FILE, unbend().fixed(outside), 6);
      locatedIn(FILE, rebend(fixed), 7);
      const all = locatedIn(FILE, unbend(), 8);
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      const sourcesOf = (value: unknown, line: number, type: string) =>
        resolveFeatureSources(scene, { index: scene.getAllSceneObjects().indexOf(object(value)), type, line, column: 0 });
      expect(sourcesOf(u, 4, "unbend")).toMatchObject({
        ok: true, feature: "unbend", all: false, fixed: null,
        bends: { kind: "entities", entities: [{ sub: { type: "face" } }] },
      });
      expect(sourcesOf(r, 5, "rebend")).toMatchObject({ ok: true, feature: "rebend", unbend: { kind: "sketch", line: 4 } });
      expect(sourcesOf(fixed, 6, "unbend")).toMatchObject({ ok: true, feature: "unbend", all: true, fixed: { kind: "entities" } });
      expect(sourcesOf(all, 8, "unbend")).toMatchObject({ ok: true, feature: "unbend", all: true, fixed: null });
    });
  });

  describe("repeats", () => {
    it("repeat('linear') of a part with its unbend, a cut and its rebend gives each copy its slot round the bend", () => {
      const { base, f } = lPart();
      const u = unbend();
      const slot = slotAcrossBend();
      const r = rebend(u);
      (repeat as Chain)("linear", "y", { count: 2, offset: 100 }, base, f, u, slot, r);
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      const solids = solidsOf(scene);
      expect(solids).toHaveLength(2);
      const measured = solids.map((_, at) => measure(scene, at));
      for (const one of measured) {
        expect(one.bends.map(b => [b.radius, b.angle])).toEqual([[R, 90]]);
        expect(one.flat.holes).toBe(1);
      }
      // Each copy's walls and bend are told by that copy's own tab and flange, as the copy before its unbend.
      const makers = solids.map((_, at) => {
        const { model } = partOf(scene, at);
        return { walls: model.walls.map(wall => wall.feature), bends: model.bends.map(one => one.feature) };
      });
      for (const one of makers) {
        expect(one.walls.map(maker => maker.getType())).toEqual(["tab", "flange"]);
        expect(one.bends.map(maker => maker.getType())).toEqual(["flange"]);
      }
      const [first, second] = makers;
      expect(new Set([...first.walls, ...first.bends]).size).toBe(2);
      expect([...second.walls, ...second.bends].some(maker => first.walls.includes(maker))).toBe(false);
      expect(measured.map(one => one.box.y).sort((x, y) => x[0] - y[0])).toEqual([[0, 60], [100, 160]]);
    });
  });
});
