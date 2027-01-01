import { getCurrentScene } from "../../scene-manager.js";
import { DrawingScene } from "../../rendering/drawing-scene.js";

/**
 * The drawing scene a `sheet()`, `view()`, `projectedView()`, `sectionView()`, `detailView()`, `auxiliaryView()`, `dimension()` or other drawing statement is
 * written into; throws, naming `statement`, anywhere else — outside a
 * `*.drawing.js` render, or outside a `drawing()` body.
 */
export function drawingSceneFor(statement: string): DrawingScene {
  const scene = getCurrentScene();
  if (!(scene instanceof DrawingScene)) {
    throw new Error(`${statement} can only be used in *.drawing.js files.`);
  }
  if (!scene.isBodyRunning()) {
    throw new Error(`${statement} is written inside a drawing's body — drawing('Name', () => { ${statement}; … }).`);
  }
  return scene;
}
