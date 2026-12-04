import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { setupOC, render } from "../setup.js";
import * as core from "../../core/index.js";
import * as constraints from "../../core/constraints/index.js";
import { Solid } from "../../common/solid.js";
import { Sheet } from "../../common/sheet.js";
import { ShapeProps } from "../../oc/props.js";
import type { Scene } from "../../rendering/scene.js";

// The worked example of the website's surfaces/workflow page, step by step:
// two profiles, a loft surface, a fill that joins it, a thicken. Each step
// is a file of its own that holds the steps before it, so every one must
// keep building, and the last one must stay the vase the page describes.

const EXAMPLES = new URL("../../../website/docs/surfaces/_examples/", import.meta.url);

function build(name: string): Scene {
  const source = readFileSync(new URL(`workflow-${name}.js`, EXAMPLES), "utf8");
  const globals = { ...core, ...constraints };
  new Function(...Object.keys(globals), source.replace(/^import .* from .*;$/gm, ""))(...Object.values(globals));
  const scene = render();
  expect(scene.getRenderedObjects().filter(object => object.hasError).map(object => object.errorMessage)).toEqual([]);
  return scene;
}

/** What the step's own statement, the last of its file, holds. */
function bodies(scene: Scene) {
  const shapes = scene.getAllSceneObjects().at(-1)!.getShapes();
  return { solids: shapes.filter(shape => shape instanceof Solid), surfaces: shapes.filter(shape => shape instanceof Sheet) };
}

describe("the surface workflow example", () => {
  setupOC();

  it("draws the two profiles", () => {
    build("profiles");
  });

  it("lofts the two profiles into one surface, open at both ends", () => {
    const { solids, surfaces } = bodies(build("loft"));
    expect(solids).toHaveLength(0);
    expect(surfaces).toHaveLength(1);
  });

  it("fills the bottom rim into the same surface, the mouth left open", () => {
    const { solids, surfaces } = bodies(build("fill"));
    expect(solids).toHaveLength(0);
    expect(surfaces).toHaveLength(1);
  });

  it("thickens the vase inward into one solid of the documented volume", () => {
    const { solids, surfaces } = bodies(build("thicken"));
    expect(surfaces).toHaveLength(0);
    expect(solids).toHaveLength(1);
    expect(ShapeProps.getProperties(solids[0].getShape()).volumeMm3).toBeCloseTo(18986.649, 2);
  });
});
