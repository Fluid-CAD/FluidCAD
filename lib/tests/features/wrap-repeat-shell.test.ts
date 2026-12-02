import { describe, it, expect } from "vitest";
import { setupOC, render } from "../setup.js";
import sketch from "../../core/sketch.js";
import wrap from "../../core/wrap.js";
import extrude from "../../core/extrude.js";
import shell from "../../core/shell.js";
import plane from "../../core/plane.js";
import repeat from "../../core/repeat.js";
import { circle } from "../../core/2d/index.js";
import { SceneObject } from "../../common/scene-object.js";
import { Extrude } from "../../features/extrude.js";
import { Scene } from "../../rendering/scene.js";
import { ShapeProps } from "../../oc/props.js";
import { testRect } from "../helpers/profiles.js";

function buildErrors(scene: Scene): { type: string; err: string | null }[] {
  return scene.getSceneObjects()
    .map(o => ({ type: o.getType(), err: o.getError() }))
    .filter(e => e.err);
}

function solidVolumes(scene: Scene): number[] {
  return scene.getSceneObjects()
    .filter(o => !o.isContainer())
    .flatMap(o => o.getShapes())
    .filter(sh => sh.isSolid())
    .map(sh => ShapeProps.getProperties(sh.getShape()).volumeMm3)
    .sort((a, b) => a - b);
}

// Extruded circle(40) → R=20, z ∈ [0, 50]; shell(-2) off the top face leaves
// a cup with a 2 mm wall and floor.
const CUP_VOLUME = Math.PI * 20 * 20 * 50 - Math.PI * 18 * 18 * 48;
// Developed rect(8, 20) pocket through the wall, radii 18..20:
// (s/R)/2 · (R² - (R-t)²) · h
const POCKET_VOLUME = ((8 / 20) / 2) * (20 * 20 - 18 * 18) * 20;

describe("wrap on extrude.sideFaces() under repeat", () => {
  setupOC();

  function cupWithPocket() {
    const s = sketch("top", () => {
      circle([0, 0], 40);
    });
    const e = extrude(50, s) as unknown as Extrude;
    shell(-2, e.endFaces());
    const s2 = sketch(plane("front", 50), () => {
      testRect(8, 20, { at: [-4, 10] });
    });
    return wrap(2, s2, e.sideFaces()).remove() as unknown as SceneObject;
  }

  it("repeats the pocket without rebuilding the shelled body", () => {
    const pocket = cupWithPocket();
    repeat("circular", "z", { count: 5, angle: 360 }, pocket);

    const scene = render();
    expect(buildErrors(scene)).toEqual([]);

    const volumes = solidVolumes(scene);
    expect(volumes.length).toBe(1);
    expect(volumes[0]).toBeCloseTo(CUP_VOLUME - 5 * POCKET_VOLUME, 0);
  });

  it("clones the wrap and its sketch per instance, never the extrude it stands on", () => {
    const pocket = cupWithPocket();
    repeat("circular", "z", { count: 3, angle: 360 }, pocket);

    const scene = render();
    const types = scene.getSceneObjects().map(o => o.getType());
    expect(types.filter(t => t === "extrude").length).toBe(1);
    expect(types.filter(t => t === "wrap").length).toBe(3);
  });

  it("repeats the pocket as the implicit last feature", () => {
    cupWithPocket();
    repeat("circular", "z", { count: 4, angle: 360 });

    const scene = render();
    expect(buildErrors(scene)).toEqual([]);

    const volumes = solidVolumes(scene);
    expect(volumes.length).toBe(1);
    expect(volumes[0]).toBeCloseTo(CUP_VOLUME - 4 * POCKET_VOLUME, 0);
  });
});
