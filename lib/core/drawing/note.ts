import { captureSourceLocation } from "../../index.js";
import { NoteObject } from "../../features/drawing/note.js";
import { drawingSceneFor } from "./scope.js";

/**
 * Writes a note on the current sheet.
 *
 *     note('BREAK ALL EDGES 0.5').at(30, 40);
 *     note('DRILL THROUGH\n2 PLACES').leader(top.feature('Bore').internalFaces());
 *     note('GROUND').leader(front.feature('Base').endFaces()).at(200, 180).name('Finish');
 *
 * `.at(x, y)` places it: where its first line starts, on its baseline, in
 * paper millimetres from the sheet's bottom-left corner. A line feed in
 * the text starts a new line below. `.leader(ref)` points it at geometry
 * of a view — a point of it, the middle of an edge, the rim of a circle or
 * a hole; a face seen from the front takes a dot instead of an arrowhead.
 * A note with a leader and no `.at()` is put outside the view it points
 * into; one with neither starts in the top-left corner of the sheet's
 * frame. `.name(label)` names the row.
 *
 * A leader whose reference names nothing any more leaves the note
 * dangling, as a dimension is: its row says why and nothing is drawn.
 *
 * @param text - What the note says.
 */
function note(text: string): NoteObject {
  const scene = drawingSceneFor("note()");
  const sheet = scene.getCurrentSheet();
  if (!sheet) {
    throw new Error("note(): a note goes on a sheet — start one first, e.g. sheet('A3').");
  }
  const object = new NoteObject(scene, sheet, text);
  const location = captureSourceLocation();
  if (location) {
    object.setSourceLocation(location);
  }
  scene.addAnnotation(object);
  return object;
}

export default note;
