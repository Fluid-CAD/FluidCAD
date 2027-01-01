import { captureSourceLocation } from "../../index.js";
import { SheetObject } from "../../features/drawing/sheet.js";
import type { SheetOptions, SheetPaper } from "../../features/drawing/sheet.js";
import { drawingSceneFor } from "./scope.js";

/**
 * Starts a sheet of the drawing: the statements after it, up to the next
 * `sheet()`, belong to it.
 *
 *     sheet('A3', { standard: 'iso' });               // landscape, first angle
 *     sheet('A4', { orientation: 'portrait' });
 *     sheet('B', { standard: 'asme' });               // 11 × 17 in, third angle
 *     sheet({ width: 600, height: 300 });             // any paper, in millimetres
 *     sheet('A3', { style: { dimension: { textHeight: 5, decimalSeparator: '.' } } });
 *
 * Sheet coordinates are paper millimetres from the bottom-left corner, Y
 * up. The standard fixes how projected views are laid out: `'iso'` is first
 * angle (the view from above sits below the front view), `'asme'` third
 * angle (it sits above); `'ansi'` is read as `'asme'`. The sheet comes with
 * a border and a title block in that standard's style, the title block in
 * the bottom-right corner.
 *
 * The standard also gives the sheet its style — line widths, text height,
 * and how dimensions are drawn: arrowheads, the blank before an extension
 * line and its run past the dimension line, whether a value lies along its
 * line (`'iso'`) or stays upright (`'asme'`), the mark before its decimals
 * (a comma, a point), how far centerlines run on. `style` states any of
 * those values itself: `widths` (`wide`, `narrow`), `text` (`font`,
 * `height`) and `dimension` (`textHeight`, `arrowLength`, `arrowWidth`,
 * `extensionGap`, `extensionOvershoot`, `textGap`, `offset`, `spacing`,
 * `text`, `decimalSeparator`, `centerlineOvershoot`, `centerMarkSize`,
 * `leaderLanding`) and `section` — how section and detail views are named
 * and a cut is hatched (`cuttingLine`, `cuttingWidth`, `endLength`,
 * `overshoot`, `arrows`, `arrowShaft`, `arrowLength`, `arrowWidth`,
 * `letterHeight`, `labelGap`, `hatchAngle`, `hatchSpacing`) —, lengths in
 * millimetres of paper. The standards' values
 * are placeholders, not checked against the standards' texts: no sheet is
 * claimed to conform to one.
 *
 * @param size - `'A0'` to `'A4'`, `'A'` to `'E'`, or `{ width, height }` in millimetres.
 * @param options - `standard` (`'iso'` | `'asme'`), `orientation` (`'landscape'` | `'portrait'`) and `style` (values stated over the standard's).
 */
function sheet(size: SheetPaper, options?: SheetOptions): SheetObject {
  const scene = drawingSceneFor("sheet()");
  const object = new SheetObject(size, options);
  const location = captureSourceLocation();
  if (location) {
    object.setSourceLocation(location);
  }
  scene.addSheet(object);
  return object;
}

export default sheet;
