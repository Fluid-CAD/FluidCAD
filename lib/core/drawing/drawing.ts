import { captureSourceLocation } from "../../index.js";
import { getCurrentScene } from "../../scene-manager.js";
import { DrawingScene } from "../../rendering/drawing-scene.js";
import { Drawing } from "../../features/drawing/drawing-definition.js";

/**
 * Declares a technical drawing: a named body of `sheet()`, `view()`,
 * `projectedView()`, dimension and annotation statements. Written in a `*.drawing.js` file and
 * exported from its top level; rendering the file runs the body and shows
 * its sheets.
 *
 *     // bracket.drawing.js
 *     import { drawing, sheet, view, projectedView } from 'fluidcad/drawing';
 *     import { bracket } from './bracket.part.js';
 *
 *     export const bracketDrawing = drawing('Bracket', () => {
 *       sheet('A3', { standard: 'iso' });            // landscape, first angle
 *       const front = view(bracket, 'front').at(120, 170).scale(1, 1);
 *       projectedView(front, 'below');               // the top view, lined up under it
 *       projectedView(front, 'right');
 *       view(bracket, 'iso').at(330, 230).scale(1, 2).hiddenLines(false);
 *     });
 *
 * Returns a LAZY definition: nothing runs until the file renders. A file
 * holds one drawing, with as many sheets as it needs.
 *
 * @param name - The drawing's name, as its title block states it.
 * @param callback - The body: the drawing's sheets and the views on them.
 */
function drawing(name: string, callback: () => unknown): Drawing {
  if (typeof name !== "string" || name.length === 0) {
    throw new Error("drawing(): the first argument is the drawing's name, e.g. drawing('Bracket', () => { ... }).");
  }
  if (typeof callback !== "function") {
    throw new Error("drawing(): the second argument is the body callback placing the drawing's sheets and views.");
  }
  const definition = new Drawing(name, callback, captureSourceLocation());
  // Tracked so an entry render that ran no drawing can name the ones the
  // file declared and never exported, instead of showing an empty window.
  const scene = getCurrentScene();
  if (scene instanceof DrawingScene) {
    scene.trackDefinition(definition);
  }
  return definition;
}

export default drawing;
