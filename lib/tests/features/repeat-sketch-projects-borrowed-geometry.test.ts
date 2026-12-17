import { describe, it, expect } from "vitest";
import { setupOC, render } from "../setup.js";
import sketch from "../../core/sketch.js";
import extrude from "../../core/extrude.js";
import plane from "../../core/plane.js";
import repeat from "../../core/repeat.js";
import { project } from "../../core/2d/index.js";
import { Edge } from "../../common/edge.js";
import { Solid } from "../../common/solid.js";
import { SceneObject } from "../../common/scene-object.js";
import { Sketch } from "../../features/2d/sketch.js";
import { testRect } from "../helpers/profiles.js";

function insideSketch(obj: SceneObject): boolean {
  for (let p: SceneObject | null = obj; p; p = p.getParent()) {
    if (p instanceof Sketch) {
      return true;
    }
  }
  return false;
}

// User repro (chair back slats): a repeated extrude whose sketch holds a
// `project(otherSketch.geometries.edge).guide()` reference. cloneWithTransform
// froze the borrowed edge for every instance, as it does for a sweep path, but
// nothing reads that stand-in: the cloned sketch's children never build (the
// sketch copies its source's shapes) and the cloned projection carries the
// source's prepared edges. The frozen edge stayed on screen as a loose curve,
// one per instance.
describe("repeat of a feature whose sketch projects another sketch's geometry", () => {
  setupOC();

  it("leaves no loose curve per instance", () => {
    const base = sketch("xy", () => {
      const { r } = testRect(20, 20);
      return { r };
    });
    extrude(10).new();

    const s2 = sketch(plane("xy", 30), () => {
      project(base.geometries.r).guide();
      testRect(10, 10, { at: [40, 0] });
    });
    const e = extrude(5, s2).new();
    repeat("linear", "y", { count: 3, offset: 40 }, e);

    const scene = render();

    const all = scene.getAllSceneObjects();
    expect(all.filter(o => o.getError()).map(o => `${o.getType()}: ${o.getError()}`)).toEqual([]);

    // Leaf statements only: a container (the repeat) reports its children's shapes too.
    const leaves = all.filter(o => !o.isContainer() && !insideSketch(o));
    expect(leaves.flatMap(o => o.getShapes().filter(s => s instanceof Solid))).toHaveLength(4);
    const looseCurveOwners = leaves.flatMap(o => o.getShapes().filter(s => s instanceof Edge).map(() => o.getType()));
    expect(looseCurveOwners).toEqual([]);
  });
});
