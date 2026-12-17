import { describe, it, expect } from "vitest";
import { setupOC, render } from "../../setup.js";
import sheetMetal from "../../../core/sheet-metal/sheet-metal.js";
import sketch from "../../../core/sketch.js";
import extrude from "../../../core/extrude.js";
import plane from "../../../core/plane.js";
import select from "../../../core/select.js";
import fillet from "../../../core/fillet.js";
import hole from "../../../core/hole.js";
import fuse from "../../../core/fuse.js";
import subtract from "../../../core/subtract.js";
import repeat from "../../../core/repeat.js";
import { point } from "../../../core/2d/index.js";
import { edge as edgeFilter } from "../../../filters/index.js";
import type { Face } from "../../../common/face.js";
import type { Solid } from "../../../common/solid.js";
import type { SceneObject } from "../../../common/scene-object.js";
import type { Scene } from "../../../rendering/scene.js";
import type { SolvedPoint } from "../../../features/2d/solved/point.js";
import { SheetRecords } from "../../../features/sheet-metal/sheet-record.js";
import { SubShapeLineage } from "../../../helpers/sub-shape-lineage.js";
import { FaceQuery } from "../../../oc/face-query.js";
import { testRect } from "../../helpers/profiles.js";
import { SheetFixtures, sheetFixture, SheetFixture, radiusOf } from "../../helpers/sheet-metal-fixtures.js";

function solidsOf(scene: Scene): Solid[] {
  return scene.getAllSceneObjects()
    .filter(o => !o.isContainer())
    .flatMap(o => o.getShapes())
    .filter(shape => shape.isSolid()) as Solid[];
}

function errorsOf(scene: Scene): string[] {
  return scene.getAllSceneObjects().flatMap(o => o.getError() ? [`${o.getType()}: ${o.getError()}`] : []);
}

const rounded = (values: number[]) => values.map(value => Math.round(value * 1e6) / 1e6 + 0);
const normalOf = (face: Face) => rounded(face.calculateNormal().toArray());

/**
 * A fixture's recorded faces as the features after it left them, entry by
 * entry. A face the lineage answers is a face of a solid in the scene, or
 * one a feature recorded as removed (`removed`: swallowed by a fuse, cut
 * away). Any other is `lost`: a face the lineage lost track of.
 */
function standing(fixture: SceneObject, scene: Scene) {
  const solids = solidsOf(scene);
  const record = SheetRecords.read(fixture)!;
  const gone = scene.getAllSceneObjects().flatMap(o => o.getRemovedFaces());
  const lost: Face[] = [];
  const removed: Face[] = [];
  const follow = (faces: Face[]) => {
    const now = SubShapeLineage.asTheyStand(faces, fixture) as Face[];
    // Answered through each solid's own face: the lineage's wrappers carry
    // no orientation, the solid's do.
    return now.flatMap(face => {
      const own = solids.map(solid => solid.getFace(face.getShape())).find(found => found !== null);
      if (!own) {
        (gone.some(other => other.isSame(face)) ? removed : lost).push(face);
      }
      return own ? [own] : [];
    });
  };
  return {
    walls: record.walls.map(wall => ({ a: follow(wall.a), b: follow(wall.b) })),
    bends: record.bends.map(bend => ({ a: follow(bend.a), b: follow(bend.b) })),
    rim: follow(record.rim),
    lost,
    removed,
    solids,
  };
}

/** Whether the faces are all different faces. */
const distinct = (faces: Face[]) => new Set(faces).size === faces.length;

describe("sheet records through the lineage", () => {
  setupOC();

  it("a cut across a recorded face: both pieces of each side are followed, into both solids", () => {
    sheetMetal(2);
    const plate = SheetFixtures.plate(100, 60);
    sketch("xy", () => { testRect(10, 80, { at: [60, -10] }); });
    extrude(20).symmetric().remove();
    const scene = render();
    expect(errorsOf(scene)).toEqual([]);
    const now = standing(plate, scene);

    expect(now.solids).toHaveLength(2);
    expect(now.walls[0].a.map(normalOf)).toEqual([[0, 0, 1], [0, 0, 1]]);
    expect(now.walls[0].b.map(normalOf)).toEqual([[0, 0, -1], [0, 0, -1]]);
    expect(distinct([...now.walls[0].a, ...now.walls[0].b])).toBe(true);
    // The two ends as they were, and each long side in two pieces.
    expect(now.rim).toHaveLength(6);
    expect(now.lost.map(normalOf)).toEqual([]);
  });

  it("a face the next feature left alone and the one after cut is still followed", () => {
    sheetMetal(2);
    const plate = SheetFixtures.plate(100, 60);
    // Fused under the plate: it changes side B and leaves side A as it was.
    sketch("xy", () => { testRect(10, 10, { at: [10, 10] }); });
    extrude(-5);
    sketch("xy", () => { testRect(10, 80, { at: [60, -10] }); });
    extrude(20).symmetric().remove();
    const scene = render();
    expect(errorsOf(scene)).toEqual([]);
    const now = standing(plate, scene);

    expect(now.solids).toHaveLength(2);
    expect(now.walls[0].a.map(normalOf)).toEqual([[0, 0, 1], [0, 0, 1]]);
    expect(now.walls[0].b).toHaveLength(2);
    expect(now.lost.map(normalOf)).toEqual([]);
  });

  it("a hole: each side is the same face with the hole in it", () => {
    sheetMetal(2);
    const plate = SheetFixtures.plate(100, 60);
    const s = sketch(plane("xy", 2), () => ({ p: point([30, 20]) }));
    hole(6, s.geometries.p as unknown as SolvedPoint);
    const scene = render();
    expect(errorsOf(scene)).toEqual([]);
    const now = standing(plate, scene);

    expect(now.solids).toHaveLength(1);
    expect(now.walls[0].a.map(normalOf)).toEqual([[0, 0, 1]]);
    expect(now.walls[0].b.map(normalOf)).toEqual([[0, 0, -1]]);
    expect(now.walls[0].a[0].getHoleWires()).toHaveLength(1);
    expect(now.walls[0].b[0].getHoleWires()).toHaveLength(1);
    expect(now.rim).toHaveLength(4);
    expect(now.lost.map(normalOf)).toEqual([]);
    expect(now.solids[0].getFaces()).toHaveLength(7);
  });

  it("a fillet on the outline: both sides and the four narrow faces are followed to their trimmed selves", () => {
    sheetMetal(2);
    const plate = SheetFixtures.plate(100, 60);
    select(edgeFilter().verticalTo("xy"));
    fillet(5);
    const scene = render();
    expect(errorsOf(scene)).toEqual([]);
    const now = standing(plate, scene);

    expect(now.solids[0].getFaces()).toHaveLength(10);
    expect(now.walls[0].a.map(normalOf)).toEqual([[0, 0, 1]]);
    expect(now.walls[0].b.map(normalOf)).toEqual([[0, 0, -1]]);
    expect(now.rim).toHaveLength(4);
    expect(now.rim.every(face => FaceQuery.isPlanarFace(face))).toBe(true);
    expect(distinct([...now.walls[0].a, ...now.walls[0].b, ...now.rim])).toBe(true);
    expect(now.lost.map(normalOf)).toEqual([]);
  });

  it("a second recording feature fused in the same plane: both records lead to the merged faces", () => {
    sheetMetal(2);
    const first = SheetFixtures.plate(100, 60);
    const second = SheetFixtures.plate(50, 60, { at: [100, 0, 0] });
    const scene = render();
    expect(errorsOf(scene)).toEqual([]);
    const one = standing(first, scene);
    const two = standing(second, scene);

    expect(one.solids).toHaveLength(1);
    expect(one.solids[0].getFaces()).toHaveLength(6);
    expect(one.walls[0].a.map(normalOf)).toEqual([[0, 0, 1]]);
    expect(two.walls[0].a).toEqual(one.walls[0].a);
    expect(two.walls[0].b).toEqual(one.walls[0].b);
    expect(one.walls[0].b.map(normalOf)).toEqual([[0, 0, -1]]);
    // The faces where they met are inside the solid now: nothing stands for them.
    expect(one.rim).toHaveLength(3);
    expect(two.rim).toHaveLength(3);
    expect(one.removed.map(normalOf)).toEqual([[1, 0, 0]]);
    expect(one.lost.map(normalOf)).toEqual([]);
    expect(two.lost.map(normalOf)).toEqual([]);
  });

  it("a second recording feature fused across a bend: each record keeps its own faces", () => {
    sheetMetal(2);
    const base = SheetFixtures.plate(100, 60);
    const flange = sheetFixture([{ bend: 90 }, { wall: 30 }], 60, { at: [100, 0, 0] });
    const scene = render();
    expect(errorsOf(scene)).toEqual([]);
    const baseNow = standing(base, scene);
    const flangeNow = standing(flange, scene);

    expect(baseNow.solids).toHaveLength(1);
    expect(baseNow.walls[0].a.map(normalOf)).toEqual([[0, 0, 1]]);
    expect(baseNow.walls[0].b.map(normalOf)).toEqual([[0, 0, -1]]);
    expect(flangeNow.walls[0].a.map(normalOf)).toEqual([[-1, 0, 0]]);
    expect(flangeNow.walls[0].b.map(normalOf)).toEqual([[1, 0, 0]]);
    expect(flangeNow.bends[0].a).toHaveLength(1);
    expect(flangeNow.bends[0].b).toHaveLength(1);
    expect(radiusOf(flangeNow.bends[0].a[0])).toBeCloseTo(2, 9);
    expect(radiusOf(flangeNow.bends[0].b[0])).toBeCloseTo(4, 9);
    const skin = [
      ...baseNow.walls[0].a, ...baseNow.walls[0].b,
      ...flangeNow.walls[0].a, ...flangeNow.walls[0].b, ...flangeNow.bends[0].a, ...flangeNow.bends[0].b,
    ];
    expect(distinct(skin)).toBe(true);
    expect(baseNow.lost.map(normalOf)).toEqual([]);
    expect(flangeNow.lost.map(normalOf)).toEqual([]);
  });

  it("repeat('linear'): each copy records its own faces, in its own solid", () => {
    sheetMetal(2);
    const fixture = SheetFixtures.L(50, 30, 40).new() as SheetFixture;
    repeat("linear", "x", { count: 3, offset: 150 }, fixture);
    const scene = render();
    expect(errorsOf(scene)).toEqual([]);
    const recorders = scene.getAllSceneObjects().filter(o => SheetRecords.has(o));
    expect(recorders).toHaveLength(3);

    const homes = new Set<Solid>();
    for (const recorder of recorders) {
      const now = standing(recorder, scene);
      expect(now.lost.map(normalOf)).toEqual([]);
      expect(now.walls.map(wall => wall.a.map(normalOf))).toEqual([[[0, 0, 1]], [[-1, 0, 0]]]);
      expect(now.bends[0].a).toHaveLength(1);
      expect(now.rim).toHaveLength(4);
      const faces = [...now.walls.flatMap(wall => [...wall.a, ...wall.b]), ...now.bends.flatMap(bend => [...bend.a, ...bend.b]), ...now.rim];
      const home = now.solids.filter(solid => faces.every(face => solid.getFaces().includes(face)));
      expect(home).toHaveLength(1);
      homes.add(home[0]);
    }
    expect(homes.size).toBe(3);
  });

  it("repeat('mirror'): the copy's record names the mirrored faces, side for side", () => {
    sheetMetal(2);
    const fixture = SheetFixtures.L(50, 30, 40, { at: [20, 0, 0] }).new() as SheetFixture;
    repeat("mirror", "yz", fixture);
    const scene = render();
    expect(errorsOf(scene)).toEqual([]);
    const recorders = scene.getAllSceneObjects().filter(o => SheetRecords.has(o));
    expect(recorders).toHaveLength(2);
    const copy = recorders.find(o => o !== fixture)!;
    const now = standing(copy, scene);

    expect(now.lost.map(normalOf)).toEqual([]);
    expect(now.walls.map(wall => wall.a.map(normalOf))).toEqual([[[0, 0, 1]], [[1, 0, 0]]]);
    expect(now.walls.map(wall => wall.b.map(normalOf))).toEqual([[[0, 0, -1]], [[-1, 0, 0]]]);
    expect(radiusOf(now.bends[0].a[0])).toBeCloseTo(2, 9);
    expect(radiusOf(now.bends[0].b[0])).toBeCloseTo(4, 9);
    expect(SheetRecords.read(copy)!.bends[0]).toMatchObject({ radius: 2, angle: 90, kFactor: 0.45, insideOn: 'a' });
    expect(now.rim).toHaveLength(4);
  });

  it("repeat('mirror') fused with its original: both records lead into the one solid", () => {
    sheetMetal(2);
    const fixture = SheetFixtures.L(50, 30, 40);
    repeat("mirror", "yz", fixture);
    const scene = render();
    expect(errorsOf(scene)).toEqual([]);
    const copy = scene.getAllSceneObjects().find(o => SheetRecords.has(o) && o !== fixture)!;
    const original = standing(fixture, scene);
    const mirrored = standing(copy, scene);

    expect(original.solids).toHaveLength(1);
    expect(original.lost.map(normalOf)).toEqual([]);
    expect(mirrored.lost.map(normalOf)).toEqual([]);
    // The two bases became one face on each side.
    expect(original.walls[0].a).toHaveLength(1);
    expect(mirrored.walls[0].a).toEqual(original.walls[0].a);
    expect(mirrored.walls[0].b).toEqual(original.walls[0].b);
    expect(original.walls[1].a.map(normalOf)).toEqual([[-1, 0, 0]]);
    expect(mirrored.walls[1].a.map(normalOf)).toEqual([[1, 0, 0]]);
  });

  it("fuse() with another body: the recorded faces are followed into the fused solid", () => {
    sheetMetal(2);
    const plate = SheetFixtures.plate(100, 60);
    sketch(plane("xy", 1), () => { testRect(20, 20, { at: [90, 20] }); });
    const block = extrude(10).new();
    fuse(plate, block);
    const scene = render();
    expect(errorsOf(scene)).toEqual([]);
    const now = standing(plate, scene);

    expect(now.solids).toHaveLength(1);
    expect(now.walls[0].a.map(normalOf)).toEqual([[0, 0, 1]]);
    expect(now.walls[0].b.map(normalOf)).toEqual([[0, 0, -1]]);
    expect(now.rim).toHaveLength(4);
    expect(now.lost.map(normalOf)).toEqual([]);
  });

  it("subtract() of another body: the recorded faces are followed into what is left", () => {
    sheetMetal(2);
    const plate = SheetFixtures.plate(100, 60);
    sketch("xy", () => { testRect(20, 20, { at: [90, 20] }); });
    const block = extrude(20).symmetric().new();
    subtract(plate, block);
    const scene = render();
    expect(errorsOf(scene)).toEqual([]);
    const now = standing(plate, scene);

    expect(now.solids).toHaveLength(1);
    expect(now.walls[0].a.map(normalOf)).toEqual([[0, 0, 1]]);
    expect(now.walls[0].b.map(normalOf)).toEqual([[0, 0, -1]]);
    // The far end is in two pieces either side of the notch.
    expect(now.rim).toHaveLength(5);
    expect(now.lost.map(normalOf)).toEqual([]);
    expect(now.solids[0].getFaces()).toHaveLength(10);
  });
});
