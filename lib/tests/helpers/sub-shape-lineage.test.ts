import { describe, it, expect } from "vitest";
import { setupOC, render } from "../setup.js";
import sketch from "../../core/sketch.js";
import extrude from "../../core/extrude.js";
import subtract from "../../core/subtract.js";
import type { Face } from "../../common/face.js";
import type { Solid } from "../../common/solid.js";
import type { SceneObject } from "../../common/scene-object.js";
import type { ISelection } from "../../core/interfaces.js";
import type { ExtrudeBase } from "../../features/extrude-base.js";
import type { Scene } from "../../rendering/scene.js";
import { SubShapeLineage } from "../../helpers/sub-shape-lineage.js";
import { testRect } from "./profiles.js";

function solidsOf(scene: Scene): Solid[] {
  return scene.getAllSceneObjects()
    .filter(o => !o.isContainer())
    .flatMap(o => o.getShapes())
    .filter(shape => shape.isSolid()) as Solid[];
}

/** A lazy accessor's shapes, built the way a consuming statement would build it. */
function resolved(selection: ISelection): Face[] {
  const lazy = selection as unknown as SceneObject;
  lazy.build();
  return lazy.getShapes() as Face[];
}

const held = (faces: Face[], solids: Solid[]) => faces.map(face => solids.some(solid => solid.hasFace(face.getShape())));

describe("SubShapeLineage", () => {
  setupOC();

  it("follows a face the next feature left alone and the one after cut", () => {
    sketch("xy", () => { testRect(100, 60); });
    const plate = extrude(2) as unknown as ExtrudeBase;
    // Fused under the plate: its top face is not touched.
    sketch("xy", () => { testRect(10, 10, { at: [10, 10] }); });
    extrude(-5);
    sketch("xy", () => { testRect(10, 80, { at: [60, -10] }); });
    extrude(20).symmetric().remove();
    const top = plate.endFaces();
    const scene = render();
    const solids = solidsOf(scene);

    expect(solids).toHaveLength(2);
    const faces = resolved(top);
    expect(faces).toHaveLength(2);
    expect(held(faces, solids)).toEqual([true, true]);
  });

  it("lists the objects a feature's body went to, in the order they took it", () => {
    sketch("xy", () => { testRect(100, 60); });
    const plate = extrude(2) as unknown as SceneObject;
    sketch("xy", () => { testRect(10, 10, { at: [10, 10] }); });
    const boss = extrude(-5) as unknown as SceneObject;
    sketch("xy", () => { testRect(10, 80, { at: [60, -10] }); });
    const cut = extrude(20).symmetric().remove() as unknown as SceneObject;
    render();

    expect(SubShapeLineage.holdersFrom(plate)).toEqual([plate, boss, cut]);
    expect(SubShapeLineage.holdersFrom(boss)).toEqual([boss, cut]);
    // A world before the cut: its taking the body has not happened there.
    expect(SubShapeLineage.holdersFrom(plate, new Set([plate, boss]))).toEqual([plate, boss]);
  });

  it("stops at a face the reader says it is looking for", () => {
    sketch("xy", () => { testRect(100, 60); });
    const plate = extrude(2) as unknown as ExtrudeBase;
    sketch("xy", () => { testRect(10, 80, { at: [60, -10] }); });
    extrude(20).symmetric().remove();
    render();

    const asBuilt = plate.getState('end-faces') as Face[];
    expect(SubShapeLineage.asTheyStand(asBuilt, plate)).toHaveLength(2);
    expect(SubShapeLineage.asTheyStand(asBuilt, plate, { settled: () => true })).toEqual(asBuilt);
  });

  it("follows a face through subtract()", () => {
    sketch("xy", () => { testRect(100, 60); });
    const plate = extrude(2).new() as unknown as ExtrudeBase;
    sketch("xy", () => { testRect(20, 20, { at: [40, 20] }); });
    const tool = extrude(20).symmetric().new();
    subtract(plate, tool);
    const top = plate.endFaces();
    const scene = render();
    const solids = solidsOf(scene);

    expect(solids).toHaveLength(1);
    const faces = resolved(top);
    expect(faces).toHaveLength(1);
    expect(held(faces, solids)).toEqual([true]);
    expect(faces[0].getHoleWires()).toHaveLength(1);
  });
});
