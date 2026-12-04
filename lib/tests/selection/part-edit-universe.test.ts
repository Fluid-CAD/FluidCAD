// Re-picking a statement's sources inside a part(): the selector is verified
// against the world before that statement. The part opens before the
// boundary and re-exposes every child's solids, the edited statement's own
// result among them — those must stay out of the universe, or the faces the
// statement itself makes push synthesis off a feature reference and onto
// coordinates.

import { describe, it, expect } from "vitest";
import { setupOC, render } from "../setup.js";
import sketch from "../../core/sketch.js";
import extrude from "../../core/extrude.js";
import chamfer from "../../core/chamfer.js";
import shell from "../../core/shell.js";
import select from "../../core/select.js";
import part from "../../core/part.js";
import { edge, face } from "../../filters/index.js";
import { Scene } from "../../rendering/scene.js";
import { Shape } from "../../common/shape.js";
import { getSceneManager } from "../../scene-manager.js";
import { synthesizeApplyFeature } from "../../selection/explain.js";
import { faceRefsWhere, setLocation } from "./pick-helpers.js";
import { testRect } from "../helpers/profiles.js";

const SHELL_LINE = 6;

/** A 100 x 50 x 50 box with its far top edge chamfered by 25, in a part; optionally shelled. */
function chamferedBox(withShell: boolean): Scene {
  part("Part 1", () => {
    const s = sketch("xy", () => {
      testRect(100, 50);
    });
    setLocation(s, 1);
    const e = extrude(50, s);
    setLocation(e, 4);
    setLocation(chamfer(25, e.endEdges(edge().farthest("x"))), 5);
    if (withShell) {
      setLocation(shell(-2, select(face().above("xy", 24.6).edgeCount(4))), SHELL_LINE);
    }
  });
  return render();
}

/** The chamfered solid: what a rollback to just before the shell displays. */
function chamferedSolid(scene: Scene): Shape {
  const owner = scene.getAllSceneObjects().find(o => o.getType() === "chamfer")!;
  return owner.getAddedShapes().filter(s => s.getType() === "solid")[0];
}

/** The top face and the chamfer face: every face lying wholly at z >= 25 and x >= 0. */
function topAndChamferFaces(solid: Shape) {
  const refs = faceRefsWhere(solid, m => m.z >= 25 - 1e-6)
    .filter(ref => !faceRefsWhere(solid, m => Math.abs(m.x - 100) < 1e-6).some(side => side.sub.index === ref.sub.index));
  expect(refs).toHaveLength(2);
  return refs;
}

describe("re-picked sources inside a part()", () => {
  setupOC();

  const EXPECTED = "select(face().below(e.startFaces()))";

  it("references the extrude when the shell is created", () => {
    const scene = chamferedBox(false);
    const create = synthesizeApplyFeature(scene, topAndChamferFaces(chamferedSolid(scene)), "shell", -2);
    expect(create.ok === false ? create.reason : create.args).toBe(EXPECTED);
  });

  it("names the same selector when the shell is edited", () => {
    const scene = chamferedBox(true);
    const shellIndex = scene.getAllSceneObjects().findIndex(o => o.getType() === "shell");
    const edit = getSceneManager()!.synthesizeApplyFeature(
      scene, topAndChamferFaces(chamferedSolid(scene)), "shell", -2, [], {},
      { index: shellIndex, type: "shell", line: SHELL_LINE, column: 0 },
    );
    expect(edit.ok === false ? edit.reason : edit.args).toBe(EXPECTED);
  });
});
