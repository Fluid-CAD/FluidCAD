import { describe, it, expect } from "vitest";
import { setupOC, render } from "../../setup.js";
import sheetMetal from "../../../core/sheet-metal/sheet-metal.js";
import loftedFlange from "../../../core/sheet-metal/lofted-flange.js";
import tab from "../../../core/sheet-metal/tab.js";
import flange from "../../../core/sheet-metal/flange.js";
import hem from "../../../core/sheet-metal/hem.js";
import cutout from "../../../core/sheet-metal/cutout.js";
import unbend from "../../../core/sheet-metal/unbend.js";
import rebend from "../../../core/sheet-metal/rebend.js";
import jog from "../../../core/sheet-metal/jog.js";
import sketch from "../../../core/sketch.js";
import plane from "../../../core/plane.js";
import repeat from "../../../core/repeat.js";
import { arc, circle, line } from "../../../core/2d/index.js";
import type { Edge } from "../../../common/edge.js";
import type { Face } from "../../../common/face.js";
import type { Solid } from "../../../common/solid.js";
import type { SceneObject } from "../../../common/scene-object.js";
import type { Scene } from "../../../rendering/scene.js";
import { SceneTypes } from "../../../common/scene-types.js";
import { nameHintFor } from "../../../selection/types.js";
import { resolveFeatureSources } from "../../../selection/feature-sources.js";
import { getOC } from "../../../oc/init.js";
import { EdgeOps } from "../../../oc/edge-ops.js";
import { FaceOps } from "../../../oc/face-ops.js";
import { FaceQuery } from "../../../oc/face-query.js";
import { ShapeOps } from "../../../oc/shape-ops.js";
import { ShapeProps } from "../../../oc/props.js";
import { ShapeValidator } from "../../../oc/shape-validator.js";
import { BendMath } from "../../../oc/sheet-metal/bend-math.js";
import { FlatPattern } from "../../../oc/sheet-metal/flat-pattern.js";
import { RulesLookup } from "../../../features/sheet-metal/rules-lookup.js";
import { SheetModel, type SheetModelFailure } from "../../../features/sheet-metal/sheet-model.js";
import { LoftedFlange } from "../../../features/sheet-metal/lofted-flange.js";
import { FlatPatterns } from "../../../features/sheet-metal/flat-pattern-service.js";
import { FlatPatternViews } from "../../../features/sheet-metal/flat-pattern-view.js";
import { FileExport } from "../../../io/file-export.js";
import { buildFeatureGhost, type LoftedFlangeGhostRequest } from "../../../rendering/feature-ghost.js";
import { DEFAULT_MESH_CONFIG } from "../../../oc/mesh.js";
import { testRect } from "../../helpers/profiles.js";
import { ghostBox, locatedIn } from "../../helpers/swept-surfaces.js";
import { expectOptionsCarried } from "../../helpers/option-contract.js";
import { radiusOf } from "../../helpers/sheet-metal-fixtures.js";

type Chain = any;
const object = (value: unknown) => value as SceneObject;
const round = (value: number, digits = 6) => Math.round(value * 10 ** digits) / 10 ** digits + 0;
const rad = (degrees: number) => degrees * Math.PI / 180;

const T = 2;
const R = 2;
const K = 0.45;
const GAP = 0.1;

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

/** A face's area, integrated finely: the default is too coarse on curved faces. */
function areaOf(face: Face): number {
  const oc = getOC();
  const props = new oc.GProp_GProps();
  try {
    oc.BRepGProp.SurfaceProperties(face.getShape(), props, 1e-9, false);
    return props.Mass();
  } finally {
    props.delete();
  }
}

function boxOf(shape: Solid | Face) {
  const box = ShapeOps.getExactBoundingBox(shape.getShape());
  return { x: [round(box.minX, 3), round(box.maxX, 3)], y: [round(box.minY, 3), round(box.maxY, 3)], z: [round(box.minZ, 3), round(box.maxZ, 3)] };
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

/**
 * Test only: the solid stands as its record says — each wall's two sides
 * parallel planes one thickness apart, each cylindrical bend's two faces
 * coaxial cylinders, the inside one of the recorded radius and the outside
 * one of the radius and the thickness.
 */
function expectRecordHolds(model: SheetModel) {
  for (const wall of model.walls) {
    const a = FaceOps.getPlane(wall.facesA[0]);
    const b = FaceOps.getPlane(wall.facesB[0]);
    expect(Math.abs(a.normal.dot(b.normal))).toBeCloseTo(1, 9);
    expect(a.distanceToPlane(b)).toBeCloseTo(model.thickness, 8);
  }
  for (const bend of model.bends) {
    if (bend.cone) {
      continue;
    }
    const faces = [...bend.facesA, ...bend.facesB];
    expect(faces.map(face => FaceQuery.forBuilding.surfaceType(face))).toEqual(['cylinder', 'cylinder']);
    const inside = bend.up ? bend.facesA[0] : bend.facesB[0];
    const outside = bend.up ? bend.facesB[0] : bend.facesA[0];
    expect(radiusOf(inside)).toBeCloseTo(bend.radius, 8);
    expect(radiusOf(outside)).toBeCloseTo(bend.radius + model.thickness, 8);
  }
}

/** The flat pattern's area. */
function flatArea(flat: FlatPattern): number {
  return flat.faces.reduce((sum, face) => sum + areaOf(face), 0);
}

/**
 * What the flat pattern's area must be: every wall's face on side A as it
 * is, every cylindrical bend's face on side A stretched across from its own
 * radius to the radius of the layer that keeps its length.
 */
function expectedFlatArea(model: SheetModel): number {
  const walls = model.walls.reduce((sum, wall) => sum + wall.facesA.reduce((s, face) => s + areaOf(face), 0), 0);
  const bends = model.bends.reduce((sum, bend) => {
    const neutral = bend.radius + bend.kFactor * model.thickness;
    return sum + bend.facesA.reduce((s, face) => s + areaOf(face) * neutral / radiusOf(face), 0);
  }, 0);
  return walls + bends;
}

/** The total length of a feature's edges. */
/** A feature's edge bucket as it stands after the build. */
function edgesOf(feature: unknown, bucket: 'start-edges' | 'end-edges' | 'side-edges'): Edge[] {
  return ((feature as SceneObject).getState(bucket) as Edge[] | undefined) ?? [];
}

function edgeLength(shape: unknown): number {
  const edge = getOC().TopoDS.Edge(shape as never);
  try {
    return EdgeOps.getEdgeLengthRaw(edge);
  } finally {
    edge.delete();
  }
}

const square = (size: number, at: number) => testRect(size, size, { at: [at - size / 2, at - size / 2] });

describe("loftedFlange", () => {
  setupOC();

  describe("the plan's table", () => {
    it("joins two parallel offset lines with one wall", () => {
      sheetMetal(T);
      const a = sketch("xy", () => { line([0, 0], [100, 0]); });
      const b = sketch(plane("xy", { offset: 50 }), () => { line([10, 20], [90, 20]); });
      loftedFlange(a as Chain, b as Chain);
      const scene = render();
      const model = modelOf(scene);
      expectValidSolid(model.solid);
      expect(model.walls).toHaveLength(1);
      expect(model.bends).toHaveLength(0);
      expectRecordHolds(model);
      const slant = Math.hypot(50, 20);
      expect(areaOf(model.walls[0].facesA[0])).toBeCloseTo(90 * slant, 6);
      expect(volumeOf(model.solid)).toBeCloseTo(90 * slant * T, 5);
      const flat = FlatPattern.unfold(model);
      try {
        expect(flatArea(flat)).toBeCloseTo(90 * slant, 6);
        expect(round(flat.size.width, 4)).toBe(100);
        expect(flat.size.height).toBeCloseTo(slant, 6);
      } finally {
        flat.dispose();
      }
    });

    it("rolls two concentric circles into a cone whose flat is the textbook annular sector", () => {
      sheetMetal(T);
      const a = sketch("xy", () => { circle([0, 0], 100); });
      const b = sketch(plane("xy", { offset: 80 }), () => { circle([0, 0], 60); });
      loftedFlange(a as Chain, b as Chain).rolled();
      const scene = render();
      const model = modelOf(scene);
      expectValidSolid(model.solid);
      expect(model.walls).toHaveLength(0);
      expect(model.bends).toHaveLength(1);
      const [bend] = model.bends;
      const beta = Math.atan2(20, 80);
      // The gap is the rules' where the cone is narrowest, on the profiles' face.
      const turn = 2 * Math.PI - GAP / 30;
      expect(bend.cone!.halfAngle).toBeCloseTo(beta, 10);
      expect([round(bend.cone!.apex.x), round(bend.cone!.apex.y), round(bend.cone!.apex.z)]).toEqual([0, 0, 200]);
      expect(bend.radius).toBeCloseTo(50, 9);
      expect(rad(bend.angle)).toBeCloseTo(turn, 9);
      expect(bend.up).toBe(true);
      // The cone's volume: the frustum shell between the profiles' face and its offset, square ends.
      const slant = Math.hypot(80, 20);
      expect(volumeOf(model.solid)).toBeCloseTo(turn / 2 * (50 + 30 + T * Math.cos(beta)) * slant * T, 4);

      const flat = FlatPattern.unfold(model);
      try {
        // The layer that keeps its length is K·t out of the inside face: a cone of the same half-angle.
        const outer = (50 + K * T * Math.cos(beta)) / Math.sin(beta);
        const inner = (30 + K * T * Math.cos(beta)) / Math.sin(beta);
        const sector = turn * Math.sin(beta);
        expect(flat.faces).toHaveLength(1);
        expect(flatArea(flat)).toBeCloseTo(sector / 2 * (outer * outer - inner * inner), 6);
        const lengths = flat.faces[0].getEdges().map(edge => round(edgeLength(edge.getShape()), 6)).sort((x, y) => x - y);
        expect(lengths[0]).toBeCloseTo(outer - inner, 6);
        expect(lengths[1]).toBeCloseTo(outer - inner, 6);
        expect(lengths[2]).toBeCloseTo(sector * inner, 6);
        expect(lengths[3]).toBeCloseTo(sector * outer, 6);
        expect(flat.bendLines).toHaveLength(0);
        console.log(`[numbers] rolled cone: R1 ${outer.toFixed(6)} R2 ${inner.toFixed(6)} sector ${(sector * 180 / Math.PI).toFixed(6)}° area ${flatArea(flat).toFixed(6)} expected ${(sector / 2 * (outer * outer - inner * inner)).toFixed(6)} arcs ${lengths[2]} / ${(sector * inner).toFixed(6)}, ${lengths[3]} / ${(sector * outer).toFixed(6)}`);
      } finally {
        flat.dispose();
      }
    });

    it("facets two concentric circles with 12 walls and a bend between each two, less the one at the rip", () => {
      sheetMetal(T);
      const a = sketch("xy", () => { circle([0, 0], 100); });
      const b = sketch(plane("xy", { offset: 80 }), () => { circle([0, 0], 60); });
      loftedFlange(a as Chain, b as Chain).facets(12);
      const scene = render();
      const model = modelOf(scene);
      expectValidSolid(model.solid);
      expect(model.walls).toHaveLength(12);
      expect(model.bends).toHaveLength(11);
      expectRecordHolds(model);
      model.bends.forEach(bend => {
        expect(bend.radius).toBe(R);
        expect(bend.up).toBe(true);
        expect(bend.walls).toHaveLength(2);
      });
      const flat = FlatPattern.unfold(model);
      try {
        expect(flat.faces).toHaveLength(1);
        expect(flat.bendLines).toHaveLength(11);
        expect(flatArea(flat)).toBeCloseTo(expectedFlatArea(model), 4);
        // The cone it replaces: the facets stand outside the circles, by 1 / cos(15°) at their corners.
        const beta = Math.atan2(20, 80);
        const cone = Math.PI * (50 + 30 + 2 * K * T * Math.cos(beta)) * Math.hypot(80, 20);
        expect(flatArea(flat) / cone).toBeGreaterThan(1);
        expect(flatArea(flat) / cone).toBeLessThan(1.03);
        console.log(`[numbers] faceted cone 12: area ${flatArea(flat).toFixed(4)} cone ${cone.toFixed(4)} ratio ${(flatArea(flat) / cone).toFixed(5)}`);
      } finally {
        flat.dispose();
      }
    });

    it("makes a hopper between two plain squares: four bends of the rules' radius, the rip in a wall", () => {
      sheetMetal(T);
      const a = sketch("xy", () => { square(60, 0); });
      const b = sketch(plane("xy", { offset: 50 }), () => { square(100, 0); });
      const lfg = loftedFlange(a as Chain, b as Chain) as Chain;
      const scene = render();
      const model = modelOf(scene);
      expectValidSolid(model.solid);
      expect(model.walls).toHaveLength(5);
      expect(model.bends).toHaveLength(4);
      expectRecordHolds(model);
      // Two faces of a square pyramid whose sides lean by atan(50 / 20): their normals are cos² of that lean apart.
      const lean = Math.atan2(50, 20);
      const turn = Math.acos(Math.cos(lean) ** 2) * 180 / Math.PI;
      model.bends.forEach(bend => {
        expect(bend.radius).toBe(R);
        expect(bend.angle).toBeCloseTo(turn, 8);
        expect(bend.cone).toBeNull();
      });
      const flat = FlatPattern.unfold(model);
      try {
        expect(flat.faces).toHaveLength(1);
        expect(flat.bendLines).toHaveLength(4);
        expect(flatArea(flat)).toBeCloseTo(expectedFlatArea(model), 5);
        flat.bendLines.forEach(bendLine => {
          expect(bendLine.allowance).toBeCloseTo(BendMath.allowance(turn, R, K, T), 8);
          expect(bendLine.up).toBe(true);
        });
      } finally {
        flat.dispose();
      }
      // One long edge per wall and per bend, on each side of the sheet.
      expect(edgesOf(lfg, 'start-edges')).toHaveLength(18);
      expect(edgesOf(lfg, 'end-edges')).toHaveLength(18);
    });

    it("makes a square-to-round from a plain square: it unfolds without overlap and its ends keep the profiles' lengths", () => {
      sheetMetal(T);
      const a = sketch("xy", () => { square(100, 0); });
      const b = sketch(plane("xy", { offset: 80 }), () => { circle([0, 0], 60); });
      const lfg = loftedFlange(a as Chain, b as Chain) as Chain;
      const scene = render();
      const model = modelOf(scene);
      expectValidSolid(model.solid);
      expectRecordHolds(model);
      // Four sides, one of them split at the rip, and each corner fanned out to its quarter circle.
      const perCorner = (model.bends.length) / 4;
      expect(Number.isInteger(perCorner)).toBe(true);
      expect(model.walls).toHaveLength(5 + 4 * (perCorner - 1));
      model.bends.forEach(bend => expect(bend.radius).toBe(R));
      const flat = FlatPattern.unfold(model);
      try {
        expect(flat.faces).toHaveLength(1);
        expect(flat.bendLines).toHaveLength(model.bends.length);
        expect(flatArea(flat)).toBeCloseTo(expectedFlatArea(model), 4);
        const starts = edgesOf(lfg, 'start-edges').map(edge => edgeLength(edge.getShape()));
        const ends = edgesOf(lfg, 'end-edges').map(edge => edgeLength(edge.getShape()));
        // The first half of each list is the profiles' own face.
        const sum = (list: number[]) => list.slice(0, list.length / 2).reduce((total, value) => total + value, 0);
        console.log(`[numbers] square-to-round: walls ${model.walls.length} bends ${model.bends.length} flat ${flat.size.width.toFixed(3)} × ${flat.size.height.toFixed(3)} area ${flatArea(flat).toFixed(4)} expected ${expectedFlatArea(model).toFixed(4)} square end ${sum(starts).toFixed(4)} / 400 round end ${sum(ends).toFixed(4)} / ${(60 * Math.PI).toFixed(4)}`);
        expect(Math.abs(sum(starts) / 400 - 1)).toBeLessThan(0.02);
        expect(Math.abs(sum(ends) / (60 * Math.PI) - 1)).toBeLessThan(0.02);
      } finally {
        flat.dispose();
      }
    });
  });
});

/** A rectangle with rounded corners, centred on the origin, drawn counter-clockwise. */
function roundedRect(width: number, height: number, radius: number) {
  const [w, h, r] = [width / 2, height / 2, radius];
  line([-w + r, -h], [w - r, -h]);
  arc([w - r, -h], [w, -h + r], [w - r, -h + r]);
  line([w, -h + r], [w, h - r]);
  arc([w, h - r], [w - r, h], [w - r, h - r]);
  line([w - r, h], [-w + r, h]);
  arc([-w + r, h], [-w, h - r], [-w + r, h - r]);
  line([-w, h - r], [-w, -h + r]);
  arc([-w, -h + r], [-w + r, -h], [-w + r, -h + r]);
}

/** A stadium along x, centred on the origin: two straight sides `length` long and two half circles of `radius`. */
function stadium(length: number, radius: number) {
  const l = length / 2;
  line([-l, -radius], [l, -radius]);
  arc([l, -radius], [l, radius], [l, 0]);
  line([l, radius], [-l, radius]);
  arc([-l, radius], [-l, -radius], [-l, 0]);
}

/** An open L: `leg` along x, then `leg` along y. */
function openL(leg: number, at: [number, number]) {
  line([at[0], at[1]], [at[0] + leg, at[1]]);
  line([at[0] + leg, at[1]], [at[0] + leg, at[1] + leg]);
}

describe("loftedFlange: profiles, rip and side", () => {
  setupOC();

  const unfolds = (model: SheetModel) => {
    const flat = FlatPattern.unfold(model);
    try {
      expect(flat.faces).toHaveLength(1);
      expect(flatArea(flat)).toBeCloseTo(expectedFlatArea(model), 4);
      return { width: flat.size.width, height: flat.size.height, lines: flat.bendLines.length, area: flatArea(flat) };
    } finally {
      flat.dispose();
    }
  };

  it("fans a square with rounded corners out to a circle, each corner arc in facets", () => {
    sheetMetal(T);
    const a = sketch("xy", () => { roundedRect(100, 100, 10); });
    const b = sketch(plane("xy", { offset: 80 }), () => { circle([0, 0], 60); });
    loftedFlange(a as Chain, b as Chain).facets(6);
    const scene = render();
    const model = modelOf(scene);
    expectValidSolid(model.solid);
    expectRecordHolds(model);
    // Four sides (one split at the rip) and five facets between the six bends of each corner.
    expect(model.walls).toHaveLength(5 + 4 * 5);
    expect(model.bends).toHaveLength(24);
    expect(unfolds(model).lines).toBe(24);
  });

  it("keeps a corner faceted under .rolled() when it is no cone, with a warning", () => {
    sheetMetal(T);
    const a = sketch("xy", () => { roundedRect(100, 100, 10); });
    const b = sketch(plane("xy", { offset: 80 }), () => { circle([0, 0], 60); });
    const lfg = loftedFlange(a as Chain, b as Chain).facets(6).rolled() as Chain;
    const scene = render();
    const model = modelOf(scene);
    expect(model.bends).toHaveLength(24);
    expect(model.bends.every(bend => bend.cone === null)).toBe(true);
    expect(object(lfg).getWarnings()).toEqual(["loftedFlange: a curved region is neither a cone nor a cylinder, so it stays faceted."]);
  });

  it("rolls the round ends of two stadiums on one axis each into cones between flat walls", () => {
    sheetMetal(T);
    const a = sketch("xy", () => { stadium(60, 40); });
    const b = sketch(plane("xy", { offset: 60 }), () => { stadium(60, 25); });
    const lfg = loftedFlange(a as Chain, b as Chain).rolled() as Chain;
    const scene = render();
    const model = modelOf(scene);
    expectValidSolid(model.solid);
    expect(object(lfg).getWarnings()).toEqual([]);
    // Two straight sides (one split at the rip) and two half cones.
    expect(model.walls).toHaveLength(3);
    expect(model.bends).toHaveLength(2);
    const beta = Math.atan2(15, 60);
    model.bends.forEach(bend => {
      expect(bend.cone!.halfAngle).toBeCloseTo(beta, 9);
      expect(bend.angle).toBeCloseTo(180, 8);
      expect(bend.radius).toBeCloseTo(40, 8);
      expect(bend.walls).toHaveLength(2);
    });
    const flat = FlatPattern.unfold(model);
    try {
      expect(flat.faces).toHaveLength(1);
      // Each half cone: half the sector of the layer that keeps its length.
      const outer = (40 + K * T * Math.cos(beta)) / Math.sin(beta);
      const inner = (25 + K * T * Math.cos(beta)) / Math.sin(beta);
      const cones = 2 * (Math.PI * Math.sin(beta)) / 2 * (outer * outer - inner * inner);
      const walls = model.walls.reduce((sum, wall) => sum + areaOf(wall.facesA[0]), 0);
      expect(flatArea(flat)).toBeCloseTo(cones + walls, 5);
      // A conical bend has its centre line and its two tangent lines, as any bend joining walls.
      expect(flat.bendLines).toHaveLength(2);
      expect(flat.bendExtents).toHaveLength(4);
      flat.bendLines.forEach(bendLine => expect(edgeLength(bendLine.edge.getShape())).toBeCloseTo(outer - inner, 6));
      // Their rows give the turn about the cone's axis, and the radius and allowance where the cone is widest.
      flat.bendLines.forEach(bendLine => {
        expect(bendLine.conical).toBe(true);
        expect(bendLine.angle).toBeCloseTo(180, 8);
        expect(bendLine.radius).toBeCloseTo(40, 8);
        expect(bendLine.allowance).toBeCloseTo(Math.PI * (40 + K * T * Math.cos(beta)), 8);
      });
    } finally {
      flat.dispose();
    }
  });

  it("lists a conical bend in the bend table as a cone, and draws a rolled cone's flat with true arcs", () => {
    sheetMetal(T);
    const a = sketch("xy", () => { stadium(60, 40); });
    const b = sketch(plane("xy", { offset: 60 }), () => { stadium(60, 25); });
    loftedFlange(a as Chain, b as Chain).rolled();
    const scene = render();
    const [view] = FlatPatternViews.of(scene, 'mm');
    expect(view.error).toBeNull();
    // The profiles' face lies on the bench: the flat is seen from outside the part, and the cones curl away from the viewer.
    expect(view.bends.map(bend => [bend.angle, bend.radius, bend.conical, bend.direction])).toEqual([[180, 40, true, 'down'], [180, 40, true, 'down']]);
    const [part] = FlatPatterns.of(scene);
    const dxf = FileExport.exportFlat(part.pattern!, { format: 'dxf', unit: 'mm' }, 'stadium-flat.dxf');
    const text = dxf.data as string;
    const kinds = [...text.matchAll(/\n\s*0\r?\n([A-Z]+)\r?\n/g)].map(match => match[1]);
    // Four arcs of circles (two per cone) on the outline, no spline in their place.
    expect(kinds.filter(kind => kind === 'ARC')).toHaveLength(4);
    expect(kinds).not.toContain('SPLINE');
  });

  it.each([
    ["the right side", [50, -25, 0]],
    ["the back", [10, 50, 0]],
    ["the left side", [-50, 20, 0]],
    ["the front, off its middle", [-30, -50, 0]],
  ] as const)("unfolds a square-to-round split on %s to one flat of the same walls and bends", (_where, rip) => {
    sheetMetal(T);
    const a = sketch("xy", () => { square(100, 0); });
    const b = sketch(plane("xy", { offset: 80 }), () => { circle([0, 0], 60); });
    loftedFlange(a as Chain, b as Chain).facets(6).rip([...rip]);
    const model = modelOf(render());
    expectValidSolid(model.solid);
    expectRecordHolds(model);
    expect(model.walls).toHaveLength(4 * 6 + 1);
    const flat = unfolds(model);
    expect(flat.lines).toBe(24);
    // The walls and bends are those of the default split; only the two halves of the split wall differ.
    expect(Math.abs(flat.area - 25000)).toBeLessThan(120);
  });

  it("joins a square to a square turned 45° with eight triangular walls, every corner rounded by the bend radius", () => {
    sheetMetal(T);
    const a = sketch("xy", () => { square(60, 0); });
    const b = sketch(plane("xy", { offset: 60 }), () => {
      line([40, 0], [0, 40]);
      line([0, 40], [-40, 0]);
      line([-40, 0], [0, -40]);
      line([0, -40], [40, 0]);
    });
    loftedFlange(a as Chain, b as Chain);
    const model = modelOf(render());
    expectValidSolid(model.solid);
    expectRecordHolds(model);
    expect(model.walls).toHaveLength(9);
    expect(model.bends).toHaveLength(8);
    model.bends.forEach(bend => expect(bend.radius).toBe(R));
    expect(unfolds(model).lines).toBe(8);
  });

  it("joins a rectangle to a rectangle of other proportions: four walls leaning differently", () => {
    sheetMetal(T);
    const a = sketch("xy", () => { testRect(120, 40, { at: [-60, -20] }); });
    const b = sketch(plane("xy", { offset: 60 }), () => { testRect(50, 90, { at: [-25, -45] }); });
    loftedFlange(a as Chain, b as Chain);
    const model = modelOf(render());
    expectValidSolid(model.solid);
    expectRecordHolds(model);
    expect(model.walls).toHaveLength(5);
    expect(model.bends).toHaveLength(4);
    expect(unfolds(model).lines).toBe(4);
  });

  it("joins an open L to a smaller open L: two walls and the bend between them", () => {
    sheetMetal(T);
    const a = sketch("xy", () => { openL(60, [0, 0]); });
    const b = sketch(plane("xy", { offset: 40 }), () => { openL(40, [5, 5]); });
    loftedFlange(a as Chain, b as Chain);
    const scene = render();
    const model = modelOf(scene);
    expectValidSolid(model.solid);
    expectRecordHolds(model);
    expect(model.walls).toHaveLength(2);
    expect(model.bends).toHaveLength(1);
    expect(model.bends[0].radius).toBe(R);
    expect(unfolds(model).lines).toBe(1);
  });

  it.each([
    // By default the middle of the longest side; the first of equals.
    { name: "by default in the middle of the longest side", rip: null, at: [0, -30, 0] },
    // A point near the right side goes to the nearest point of the profile.
    { name: "at the point of the profile nearest .rip()", rip: [33, 10, 0] as [number, number, number], at: [30, 10, 0] },
  ])("splits the sheet $name", ({ rip, at }) => {
    sheetMetal(T);
    const a = sketch("xy", () => { square(60, 0); });
    const b = sketch(plane("xy", { offset: 50 }), () => { square(100, 0); });
    const lfg = loftedFlange(a as Chain, b as Chain) as Chain;
    if (rip) lfg.rip(rip);
    modelOf(render());
    const built = (object(lfg) as LoftedFlange).builtRip()!;
    expect([round(built.x, 6), round(built.y, 6), round(built.z, 6)]).toEqual(at);
  });

  it("leaves the rules' gap at the rip, between two parallel edges", () => {
    sheetMetal(T).gap(0.5);
    const a = sketch("xy", () => { square(60, 0); });
    const b = sketch(plane("xy", { offset: 50 }), () => { square(100, 0); });
    const lfg = loftedFlange(a as Chain, b as Chain).rip([30, 10, 0]) as Chain;
    const scene = render();
    const model = modelOf(scene);
    const ends = (object(lfg).getState('side-faces') as Face[]).slice(-2).map(face => FaceOps.getPlane(face));
    expect(Math.abs(ends[0].normal.dot(ends[1].normal))).toBeCloseTo(1, 9);
    expect(ends[0].distanceToPlane(ends[1])).toBeCloseTo(0.5, 8);
    expect(model.walls).toHaveLength(5);
  });

  it("moves a rip picked on a curve to where the curve faces a straight side", () => {
    sheetMetal(T);
    const a = sketch("xy", () => { circle([0, 0], 60); });
    const b = sketch(plane("xy", { offset: 80 }), () => { square(100, 0); });
    const lfg = loftedFlange(a as Chain, b as Chain).rip([30 * Math.cos(rad(80)), 30 * Math.sin(rad(80)), 0]) as Chain;
    const model = modelOf(render());
    expectValidSolid(model.solid);
    const rip = (object(lfg) as LoftedFlange).builtRip()!;
    expect([round(rip.x, 6), round(rip.y, 6)]).toEqual([0, 30]);
  });

  it("splits a rolled cone at the rip point, anywhere round it", () => {
    sheetMetal(T);
    const a = sketch("xy", () => { circle([0, 0], 100); });
    const b = sketch(plane("xy", { offset: 80 }), () => { circle([0, 0], 60); });
    const lfg = loftedFlange(a as Chain, b as Chain).rolled().rip([0, 60, 0]) as Chain;
    const scene = render();
    modelOf(scene);
    const rip = (object(lfg) as LoftedFlange).builtRip()!;
    expect([round(rip.x, 6), round(rip.y, 6)]).toEqual([0, 50]);
  });

  it.each([
    // An open profile's outside is its right, looking along it.
    { side: null, planes: [0, -T] },
    { side: 'outside' as const, planes: [0, -T] },
    { side: 'inside' as const, planes: [0, T] },
    { side: 'center' as const, planes: [T / 2, -T / 2] },
  ])("puts the thickness of an open transition where .side($side) says", ({ side, planes }) => {
    sheetMetal(T);
    const a = sketch("xy", () => { line([0, 0], [100, 0]); });
    const b = sketch(plane("xy", { offset: 50 }), () => { line([0, 0], [100, 0]); });
    const lfg = loftedFlange(a as Chain, b as Chain) as Chain;
    if (side) lfg.side(side);
    const model = modelOf(render());
    const [wall] = model.walls;
    // Where each side of the wall lies along y: the profiles are at y = 0.
    expect([FaceOps.getPlane(wall.facesA[0]).origin.y, FaceOps.getPlane(wall.facesB[0]).origin.y].map(y => round(y, 9))).toEqual(planes);
  });

  it.each([
    { side: null, a: 50, b: 52, inside: 50, up: true },
    { side: 'inside' as const, a: 50, b: 48, inside: 48, up: false },
  ])("keeps the profiles on the inside face of a closed transition, or on its outside face: .side($side)", ({ side, a: onA, b: onB, inside, up }) => {
    sheetMetal(T);
    const a = sketch("xy", () => { circle([0, 0], 100); });
    const b = sketch(plane("xy", { offset: 80 }), () => { circle([0, 0], 100); });
    const lfg = loftedFlange(a as Chain, b as Chain).rolled() as Chain;
    if (side) lfg.side(side);
    const model = modelOf(render());
    expectValidSolid(model.solid);
    const [bend] = model.bends;
    expect(bend.cone).toBeNull();
    expect(radiusOf(bend.facesA[0])).toBeCloseTo(onA, 9);
    expect(radiusOf(bend.facesB[0])).toBeCloseTo(onB, 9);
    expect(bend.radius).toBeCloseTo(inside, 9);
    expect(bend.up).toBe(up);
  });
});

describe("loftedFlange: refusals", () => {
  setupOC();

  const refusal = (draw: () => unknown): string => {
    sheetMetal(T);
    draw();
    const errors = errorsOf(render());
    expect(errors).toHaveLength(1);
    return errors[0];
  };

  it("refuses one open and one closed profile", () => {
    expect(refusal(() => {
      const a = sketch("xy", () => { square(60, 0); });
      const b = sketch(plane("xy", { offset: 50 }), () => { line([0, 0], [50, 0]); });
      loftedFlange(a as Chain, b as Chain);
    })).toContain("Both profiles must be open, or both closed.");
  });

  it("refuses profiles on the same plane", () => {
    expect(refusal(() => {
      const a = sketch("xy", () => { square(60, 0); });
      const b = sketch("xy", () => { square(100, 0); });
      loftedFlange(a as Chain, b as Chain);
    })).toContain("The profiles must be on different planes.");
  });

  it("refuses profiles on planes that are not parallel", () => {
    expect(refusal(() => {
      const a = sketch("xy", () => { square(60, 0); });
      const b = sketch(plane("xz", { offset: 50 }), () => { square(100, 0); });
      loftedFlange(a as Chain, b as Chain);
    })).toContain("The profiles' planes must be parallel.");
  });

  it("refuses profiles whose sides and corners do not face each other", () => {
    expect(refusal(() => {
      const a = sketch("xy", () => { openL(60, [0, 0]); });
      const b = sketch(plane("xy", { offset: 40 }), () => { line([0, 0], [40, 0]); });
      loftedFlange(a as Chain, b as Chain);
    })).toContain("The profiles do not turn the same way.");
  });

  it("refuses a curve tighter than the bends that would facet it", () => {
    expect(refusal(() => {
      const a = sketch("xy", () => { circle([0, 0], 3); });
      const b = sketch(plane("xy", { offset: 50 }), () => { circle([0, 0], 3); });
      loftedFlange(a as Chain, b as Chain).facets(8);
    })).toContain("A wall of the transition has no flat left between its bends.");
  });

  it("refuses a rip on a corner's curve, which no flat wall crosses", () => {
    expect(refusal(() => {
      const a = sketch("xy", () => { roundedRect(100, 100, 10); });
      const b = sketch(plane("xy", { offset: 80 }), () => { roundedRect(60, 60, 10); });
      loftedFlange(a as Chain, b as Chain).rip([50 - 10 + 10 * Math.SQRT1_2, -50 + 10 - 10 * Math.SQRT1_2, 0]);
    })).toContain("The sheet cannot be split there: the rip must cross a flat wall.");
  });

  it("refuses options that do not go together", () => {
    const rules = sheetMetal(T);
    const a = object(sketch("xy", () => { square(60, 0); }));
    const b = object(sketch(plane("xy", { offset: 50 }), () => { square(100, 0); }));
    const lookup = () => RulesLookup.capture({ getLastStatement: () => rules } as never);
    const message = (set: (feature: LoftedFlange) => void) => {
      const feature = new LoftedFlange(lookup(), a, b);
      set(feature);
      try {
        feature.validate();
        return null;
      } catch (error) {
        return (error as Error).message;
      }
    };
    expect(message(f => { f.facets(12).tolerance(0.2); })).toContain(".facets() is given together with .tolerance()");
    expect(message(f => { f.facets(0); })).toContain("the number of facets must be a whole number of 1 or more");
    expect(message(f => { f.tolerance(0); })).toContain("the tolerance must be greater than 0");
    expect(message(f => { f.side('left' as never); })).toContain('"left" is not a side of the profiles');
    expect(message(f => { f.kFactor(2); })).toContain("the K-factor must be between 0 and 1");
    expect(message(f => { (f as Chain).remove(); })).toContain("loftedFlange() adds material");
    expect(message(() => {})).toBeNull();
  });
});

describe("loftedFlange with the other sheet metal tools", () => {
  setupOC();

  /** A hopper 60 → 100 over 50, its rip in the front side. Walls: 0 and 4 the halves of the front, 1 right, 2 back, 3 left. */
  const hopper = () => {
    sheetMetal(T);
    const a = sketch("xy", () => { square(60, 0); });
    const b = sketch(plane("xy", { offset: 50 }), () => { square(100, 0); });
    return loftedFlange(a as Chain, b as Chain) as Chain;
  };
  const flatOf = (model: SheetModel) => {
    const flat = FlatPattern.unfold(model);
    try {
      expect(flat.faces).toHaveLength(1);
      return { area: flatArea(flat), lines: flat.bendLines.length, holes: flat.faces[0].getWires().length - 1 };
    } finally {
      flat.dispose();
    }
  };

  it("takes a flange on the straight end edge of a wall", () => {
    const lfg = hopper();
    // The long edges along the first profile, on its own face: wall, bend, wall, … — index 2 is the right wall's.
    flange(10, lfg.startEdges(2)).inset(4, 4);
    const model = modelOf(render());
    expectValidSolid(model.solid);
    expect(model.walls).toHaveLength(6);
    expect(model.bends).toHaveLength(5);
    expect(flatOf(model).lines).toBe(5);
  });

  it("takes a hem on the straight end edge of a wall", () => {
    const lfg = hopper();
    hem(6, lfg.endEdges(2)).inset(6, 6);
    const model = modelOf(render());
    expectValidSolid(model.solid);
    expect(model.bends).toHaveLength(5);
    expect(model.bends[4].angle).toBe(180);
    expect(flatOf(model).lines).toBe(5);
  });

  it("takes a cut-out through its walls, square to each", () => {
    hopper();
    const s = sketch(plane("yz", { offset: 100 }), () => { circle([0, 25], 16); });
    cutout(s as Chain);
    const model = modelOf(render());
    expectValidSolid(model.solid);
    expect(model.walls).toHaveLength(5);
    // Through the right wall and the left one.
    expect(flatOf(model).holes).toBe(2);
  });

  it("unbends and rebends one of its bends: the part and its flat come back", () => {
    const lfg = hopper();
    const u = unbend(lfg.bendFaces(0)) as Chain;
    rebend(u);
    // The same hopper beside it, left alone.
    const a = sketch("xy", () => { square(60, 300); });
    const b = sketch(plane("xy", { offset: 50 }), () => { square(100, 300); });
    loftedFlange(a as Chain, b as Chain).new();
    const scene = render();
    expect(errorsOf(scene)).toEqual([]);
    const [folded, plain] = solidsOf(scene).map(solid => modelOf(scene, solid));
    expectValidSolid(folded.solid);
    expect(folded.walls).toHaveLength(5);
    expect(folded.bends).toHaveLength(4);
    expect(volumeOf(folded.solid) / volumeOf(plain.solid)).toBeCloseTo(1, 5);
    expect(flatOf(folded).area).toBeCloseTo(flatOf(plain).area, 3);
  });

  it("lays one of its bends flat: one wall fewer, the same flat", () => {
    const lfg = hopper();
    unbend(lfg.bendFaces(0));
    const scene = render();
    const model = modelOf(scene);
    expectValidSolid(model.solid);
    expect(model.walls).toHaveLength(4);
    expect(model.bends).toHaveLength(3);
  });

  it("refuses to unbend a rolled cone, saying what the flat pattern is for", () => {
    sheetMetal(T);
    const a = sketch("xy", () => { circle([0, 0], 100); });
    const b = sketch(plane("xy", { offset: 80 }), () => { circle([0, 0], 60); });
    loftedFlange(a as Chain, b as Chain).rolled();
    unbend();
    const errors = errorsOf(render());
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("A rolled cone cannot be laid flat with unbend().");
  });

  it("takes a jog across a wall", () => {
    sheetMetal(T);
    const a = sketch("xy", () => { line([-50, 0], [50, 0]); });
    const b = sketch(plane("xy", { offset: 60 }), () => { line([-50, 0], [50, 0]); });
    const lfg = loftedFlange(a as Chain, b as Chain) as Chain;
    let drawn: Chain;
    sketch(lfg.startFaces(), () => { drawn = line([10, -100], [10, 100]); });
    jog(drawn, 5).keep('other');
    const scene = render();
    const model = modelOf(scene);
    expectValidSolid(model.solid);
    expect(model.walls).toHaveLength(3);
    expect(model.bends).toHaveLength(2);
    expect(flatOf(model).area).toBeCloseTo(6000, 4);
  });

  it("stands beside an existing part as a body of its own with .new()", () => {
    sheetMetal(T);
    tab(sketch(plane("xy", { offset: -T }), () => { testRect(200, 200, { at: [-100, -100] }); }) as Chain);
    const a = sketch("xy", () => { line([-30, 0], [30, 0]); });
    const b = sketch(plane("xy", { offset: 50 }), () => { line([-50, -20], [50, -20]); });
    loftedFlange(a as Chain, b as Chain).new();
    const scene = render();
    expect(errorsOf(scene)).toEqual([]);
    const solids = solidsOf(scene);
    expect(solids).toHaveLength(2);
    solids.forEach(solid => expect(SheetModel.isFailure(SheetModel.of(solid, scene))).toBe(false));
  });

  it("joins a part it touches with Add, as a tab does: carrying on a wall in its plane, it becomes that wall", () => {
    sheetMetal(T);
    // A plate standing up, 100 × 40 below z = 0, and a transition rising from its top edge straight up.
    tab(sketch("xz", () => { testRect(100, 40, { at: [-50, -40] }); }) as Chain);
    const a = sketch("xy", () => { line([-50, 0], [50, 0]); });
    const b = sketch(plane("xy", { offset: 40 }), () => { line([-50, 0], [50, 0]); });
    loftedFlange(a as Chain, b as Chain);
    const scene = render();
    const model = modelOf(scene);
    expectValidSolid(model.solid);
    expect(boxOf(model.solid)).toMatchObject({ x: [-50, 50], z: [-40, 40] });
    // One wall: the plate and the transition are one flat sheet, the plate's (the earlier tool's).
    expect(model.walls).toHaveLength(1);
    expect(model.bends).toHaveLength(0);
    expect(object(model.walls[0].feature).getType()).toBe("tab");
    const [view] = FlatPatternViews.of(scene, 'mm');
    expect(view.error).toBeNull();
    expect(view.size).toEqual({ width: 100, height: 80 });
  });

  it("joins a part it touches with Add, as a tab does: standing on a wall, it is joined to it but the part does not unfold", () => {
    sheetMetal(T);
    tab(sketch("xy", () => { testRect(200, 200, { at: [-100, -100] }); }) as Chain);
    // The first profile on the plate's top face: the transition rises from it, with no bend between them.
    const a = sketch(plane("xy", { offset: T }), () => { line([-30, 0], [30, 0]); });
    const b = sketch(plane("xy", { offset: 50 }), () => { line([-50, -20], [50, -20]); });
    loftedFlange(a as Chain, b as Chain);
    const scene = render();
    const model = modelOf(scene);
    expectValidSolid(model.solid);
    expect(model.walls.map(wall => object(wall.feature).getType())).toEqual(["tab", "lofted-flange"]);
    // As for a tab standing on a wall: a sheet joined with no bend is not one folded sheet, and the flat pattern says which wall.
    const [view] = FlatPatternViews.of(scene, 'mm');
    expect(view.error).toMatchObject({ reason: 'unjoined' });
    expect(view.error!.message).toBe("This part cannot be unfolded: a wall of Lofted Flange 1 is not joined to the rest of the sheet by a bend.");
  });
});

describe("loftedFlange as a scene object", () => {
  setupOC();

  it("is repeated with its sketches: each copy a sheet metal part of its own", () => {
    sheetMetal(T);
    const a = sketch("xy", () => { square(60, 0); });
    const b = sketch(plane("xy", { offset: 50 }), () => { circle([0, 0], 30); });
    const lfg = loftedFlange(a as Chain, b as Chain).facets(4).rip([30, 5, 0]);
    repeat("linear", "x", { count: 2, offset: 150 }, lfg as Chain);
    const scene = render();
    expect(errorsOf(scene)).toEqual([]);
    const solids = solidsOf(scene);
    expect(solids).toHaveLength(2);
    const models = solids.map(solid => modelOf(scene, solid));
    expect(models[1].walls).toHaveLength(models[0].walls.length);
    expect(models[1].bends).toHaveLength(models[0].bends.length);
    expect(volumeOf(solids[1])).toBeCloseTo(volumeOf(solids[0]), 5);
    const boxes = solids.map(boxOf);
    expect(boxes[1].x.map(x => round(x - 150, 3))).toEqual(boxes[0].x);
    // The rip moved with the copy.
    const rips = scene.getAllSceneObjects().filter((o): o is LoftedFlange => o instanceof LoftedFlange).map(o => o.builtRip()!);
    expect(rips.map(rip => [round(rip.x, 6), round(rip.y, 6)])).toEqual([[30, 5], [180, 5]]);
  });

  it("is mirrored by a repeat: the image of the original", () => {
    sheetMetal(T);
    const a = sketch("xy", () => { openL(60, [10, 0]); });
    const b = sketch(plane("xy", { offset: 40 }), () => { openL(40, [15, 5]); });
    const lfg = loftedFlange(a as Chain, b as Chain);
    repeat("mirror", "yz", lfg as Chain);
    const scene = render();
    expect(errorsOf(scene)).toEqual([]);
    const solids = solidsOf(scene);
    expect(solids).toHaveLength(2);
    const boxes = solids.map(boxOf);
    expect(boxes[1].x).toEqual([-boxes[0].x[1], -boxes[0].x[0]]);
    expect(boxes[1].y).toEqual(boxes[0].y);
    expect(volumeOf(solids[1])).toBeCloseTo(volumeOf(solids[0]), 6);
  });

  it("carries every option through serialize, compare and copy", () => {
    const rules = sheetMetal(T);
    const a = object(sketch("xy", () => { square(60, 0); }));
    const b = object(sketch(plane("xy", { offset: 50 }), () => { square(100, 0); }));
    const lookup = () => RulesLookup.capture({ getLastStatement: () => null } as never);
    expectOptionsCarried(() => new LoftedFlange(lookup(), a, b), {
      facets: f => { f.facets(12); },
      tolerance: f => { f.tolerance(0.2); },
      rolled: f => { f.rolled(); },
      rip: f => { f.rip([30, 5, 0]); },
      side: f => { f.side('inside'); },
      kFactor: f => { f.kFactor(0.3); },
      rules: f => { f.rules(rules as Chain); },
      new: f => { f.new(); },
    });
    const feature = new LoftedFlange(lookup(), a, b);
    expect(feature.getDependencies()).toEqual(expect.arrayContaining([a, b]));
  });

  it("is registered under its type, name and hint", () => {
    sheetMetal(T);
    const a = sketch("xy", () => { square(60, 0); });
    const b = sketch(plane("xy", { offset: 50 }), () => { square(100, 0); });
    const lfg = object(loftedFlange(a as Chain, b as Chain));
    expect(lfg.getType()).toBe('lofted-flange');
    expect(lfg.getDisplayType()).toBe('Lofted Flange');
    expect(SceneTypes.isEngineType('lofted-flange')).toBe(true);
    expect(nameHintFor('lofted-flange')).toBe('lfg');
  });
});

describe("loftedFlange: the dialog's preview and sources", () => {
  setupOC();
  const FILE = "/tmp/lofted-flange.fluid.js";

  const request = (overrides: Partial<LoftedFlangeGhostRequest> = {}): LoftedFlangeGhostRequest => ({
    feature: 'lofted-flange', op: 'add',
    profile: { filePath: FILE, line: 3 }, second: { filePath: FILE, line: 4 },
    facets: null, tolerance: null, rolled: false, side: null, rip: null, thickness: null,
    ...overrides,
  });
  const profiles = (first: () => void, second: () => void, height = 80) => {
    locatedIn(FILE, sketch("xy", first), 3);
    locatedIn(FILE, sketch(plane("xy", { offset: height }), second), 4);
  };

  it("shows the transition the build would make, and where it is split", () => {
    sheetMetal(T);
    profiles(() => { square(100, 0); }, () => { circle([0, 0], 60); });
    const scene = render();
    const ghost = buildFeatureGhost(scene, request(), DEFAULT_MESH_CONFIG);
    expect(ghost.ok).toBe(true);
    if (!ghost.ok) return;
    const box = ghostBox(ghost);
    // The sheet stands outside the profiles: the square's sides lean in, so their outer faces start a little out and below.
    expect(box.x[0]).toBeLessThan(-50);
    expect(box.x[0]).toBeGreaterThan(-50 - T);
    expect(box.z[1]).toBeGreaterThan(80);
    expect(ghost.derived).toMatchObject({ ripX: 0, ripY: -50, ripZ: 0 });
    expect(ghost.derived).not.toHaveProperty('warning');
    // Nothing was added to the scene.
    expect(solidsOf(scene)).toHaveLength(0);
  });

  it("follows every option: facets, rolled, side and rip", () => {
    sheetMetal(T);
    profiles(() => { circle([0, 0], 100); }, () => { circle([0, 0], 60); });
    const scene = render();
    const rolled = buildFeatureGhost(scene, request({ rolled: true, rip: [0, 50, 0] }), DEFAULT_MESH_CONFIG);
    expect(rolled.ok).toBe(true);
    if (!rolled.ok) return;
    expect([rolled.derived!.ripX, rolled.derived!.ripY, rolled.derived!.ripZ].map(value => round(value as number, 6))).toEqual([0, 50, 0]);
    const inside = buildFeatureGhost(scene, request({ rolled: true, side: 'inside' }), DEFAULT_MESH_CONFIG);
    expect(ghostBox(inside).x.map(x => round(x, 1))).toEqual([-50, 50]);
    expect(ghostBox(buildFeatureGhost(scene, request({ rolled: true }), DEFAULT_MESH_CONFIG)).x[1]).toBeGreaterThan(51.9);
    // Twelve facets stand outside the circle: their corners reach 50 / cos 15°.
    const faceted = ghostBox(buildFeatureGhost(scene, request({ facets: 12 }), DEFAULT_MESH_CONFIG));
    expect(faceted.x[1]).toBeGreaterThan(52.5);
  });

  it("says when a region asked rolled stays faceted", () => {
    sheetMetal(T);
    profiles(() => { square(100, 0); }, () => { circle([0, 0], 60); });
    const ghost = buildFeatureGhost(render(), request({ rolled: true, facets: 4 }), DEFAULT_MESH_CONFIG);
    expect(ghost).toMatchObject({ ok: true, derived: { warning: "loftedFlange: a curved region is neither a cone nor a cylinder, so it stays faceted." } });
  });

  it("takes the dialog's thickness while the part states no rules, and asks for rules without one", () => {
    profiles(() => { square(60, 0); }, () => { square(100, 0); }, 50);
    const scene = render();
    expect(buildFeatureGhost(scene, request({ thickness: 1.5 }), DEFAULT_MESH_CONFIG).ok).toBe(true);
    expect(buildFeatureGhost(scene, request(), DEFAULT_MESH_CONFIG))
      .toEqual({ ok: false, reason: "loftedFlange() needs sheet metal rules.", surface: true });
  });

  it("refuses what the build would refuse, in its words", () => {
    sheetMetal(T);
    profiles(() => { square(60, 0); }, () => { line([0, 0], [50, 0]); });
    expect(buildFeatureGhost(render(), request(), DEFAULT_MESH_CONFIG))
      .toMatchObject({ ok: false, reason: "Both profiles must be open, or both closed.", surface: true });
  });

  it("gives the edit dialog both profile sketches", () => {
    sheetMetal(T);
    const a = locatedIn(FILE, sketch("xy", () => { square(60, 0); }), 3);
    const b = locatedIn(FILE, sketch(plane("xy", { offset: 50 }), () => { square(100, 0); }), 4);
    const lfg = locatedIn(FILE, loftedFlange(a as Chain, b as Chain), 6);
    const scene = render();
    expect(errorsOf(scene)).toEqual([]);
    const index = scene.getAllSceneObjects().indexOf(object(lfg));
    expect(resolveFeatureSources(scene, { index, type: "lofted-flange", line: 6, column: 0 })).toMatchObject({
      ok: true, feature: "lofted-flange",
      profile: { kind: "sketch", filePath: FILE, line: 3 },
      second: { kind: "sketch", filePath: FILE, line: 4 },
    });
    expect(object(lfg).serialize()).toMatchObject({ thickness: T, builtRip: [0, -30, 0] });
  });
});
