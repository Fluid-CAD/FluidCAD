import { SheetFrames, SheetTexts } from "../../io/drawing/index.js";
import type { SheetEntity, Vec2 } from "../../io/drawing/index.js";
import { AnnotationObject } from "./annotation.js";
import { CenterlineObject } from "./centerline.js";
import { SectionViewObject } from "./section-view.js";
import { DrawingViewObject } from "./view.js";
import type { SheetObject } from "./sheet.js";

/** The blank left round a text that lies on a hatch, in millimetres of paper. */
const HATCH_MARGIN_MM = 0.8;

/**
 * The placement pass of a sheet: where everything nobody placed goes, once
 * every statement of the sheet has built.
 *
 * A statement builds in the order it is written and knows only what was
 * written before it, so a label cannot keep clear of a dimension written
 * further down. The pass runs after all of them and lays out again what
 * has a choice, in an order that makes each thing an obstacle for what is
 * freer than it is:
 *
 * 1. **What is where its statement puts it.** Every view's outline — what
 *    it shows, after its crop, its breaks or a detail's boundary — with its
 *    own centerlines and break lines, a detail's circle on its parent, and
 *    the title block.
 * 2. **What the user placed.** Dimensions with `.labelAt()`, notes with
 *    `.at()`, centerlines and center marks: laid out exactly as stated,
 *    against nothing, and noted as taken.
 * 3. **Marks on the parents**, which have few places to choose from and
 *    belong to the geometry they name: each section's cutting line with
 *    its arrows and letters, each detail's letter beside its circle —
 *    against 1, 2 and the marks before them.
 * 4. **Automatic dimension lines** — the dimensions drawn between two
 *    extension lines, which stand in rows beside their view: the shorter
 *    before the longer, so that a shorter one takes the row nearer the
 *    view and no extension line crosses a dimension line (equal ones in
 *    the order written) — each against everything before it.
 * 5. **The label under each section and detail.** It can always go a line
 *    further down, so it goes below the dimension rows rather than make
 *    them step round it and end up between their extension lines.
 * 6. **The other automatic annotations** — diameters and radii on their
 *    circles, angles, notes with a leader — in the order written. They
 *    have the most places to choose from, so they are last.
 * 7. **Hatch** is left out round every text that still lies on it.
 *
 * The order reads nothing but the statements and the geometry of this
 * render, so the same drawing is placed the same way every time, and a
 * dimension added to one view moves nothing on another. Nothing is
 * projected or cut here: the pass works on what the views' builds left,
 * and costs the sheet's annotations times its obstacles.
 */
export class SheetPlacement {
  /** Run the pass over `sheet`, unless it ran since the sheet's statements last built. */
  static settle(sheet: SheetObject): void {
    if (sheet.isSettled()) {
      return;
    }
    const views: DrawingViewObject[] = [];
    const annotations: AnnotationObject[] = [];
    for (const statement of sheet.getChildren()) {
      if (statement instanceof DrawingViewObject && statement.getError() === null && statement.getPlaced()) {
        views.push(statement);
      } else if (statement instanceof AnnotationObject && statement.getError() === null) {
        annotations.push(statement);
      }
    }

    // One thing drawn once: a view leaves out its own centerline where a statement draws one, and where a cutting line runs along it.
    for (const annotation of annotations) {
      const view = annotation.getView();
      const drawn = annotation instanceof CenterlineObject ? annotation.getDrawn() : null;
      if (!view || !drawn) {
        continue;
      }
      for (const mark of drawn.marks) {
        const reach = Math.max(mark.reach, sheet.centerMarkAt(mark.at)?.reach ?? 0);
        view.dropCenterlinesAlong({ x: mark.at.x - reach, y: mark.at.y }, { x: mark.at.x + reach, y: mark.at.y });
        view.dropCenterlinesAlong({ x: mark.at.x, y: mark.at.y - reach }, { x: mark.at.x, y: mark.at.y + reach });
      }
      drawn.lines.forEach(([from, to]) => view.dropCenterlinesAlong(from, to));
    }

    // 1. What is where its statement puts it.
    sheet.clearOccupied();
    views.forEach((view) => view.settleOutline());
    sheet.occupy(SheetFrames.titleBlockBox(sheet.getSize(), sheet.getStandard()), 'text', null);

    // 2. What the user placed.
    annotations.filter((annotation) => annotation.isPlacedByUser()).forEach((annotation) => annotation.settle());

    // 3. The marks on the parents.
    views.forEach((view) => view.settleMarks());
    for (const view of views) {
      const line = view instanceof SectionViewObject ? view.getCuttingLine() : null;
      const parent = view.getParentView();
      if (line && parent) {
        line.slice(1).forEach((point, index) => parent.dropCenterlinesAlong(line[index], point));
      }
    }

    // 4. Automatic dimension lines, by length.
    const automatic = annotations.filter((annotation) => !annotation.isPlacedByUser());
    const spans = automatic
      .map((annotation, index) => ({ annotation, index, span: annotation.placementSpan() }))
      .filter((entry): entry is { annotation: AnnotationObject; index: number; span: number } => entry.span !== null)
      .sort((a, b) => a.span - b.span || a.index - b.index);
    const others = automatic.filter((annotation) => annotation.placementSpan() === null);
    spans.forEach((entry) => entry.annotation.settle());

    // 5. The label under each view.
    views.forEach((view) => view.settleLabel());

    // 6. The other automatic annotations, as written.
    others.forEach((annotation) => annotation.settle());

    // 7. Hatch stops short of the text that lies on it.
    const style = sheet.getStyle();
    const texts: Vec2[][] = [];
    const collect = (entities: readonly SheetEntity[]) => {
      for (const entity of entities) {
        if (entity.kind === 'text') {
          texts.push(SheetTexts.box(entity, style));
        }
      }
    };
    views.forEach((view) => collect(view.getFurniture()));
    annotations.forEach((annotation) => collect(annotation.getEntities()));
    views.forEach((view) => view.settleHatch(texts, HATCH_MARGIN_MM));

    sheet.markSettled();
  }
}
