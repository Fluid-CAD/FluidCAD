import type { BRepTools_History } from "ocjs-fluidcad";
import type { SceneObject } from "../../common/scene-object.js";
import { ShapeHistoryTracker } from "../../common/shape-history-tracker.js";
import type { Solid } from "../../common/solid.js";
import { recordModifierHistory } from "../../helpers/scene-helpers.js";
import { ColorTransfer } from "../../oc/color-transfer.js";
import { RecordedMaker } from "../../oc/traced-sewing.js";
import { SheetRecords, type KeptSheetRecord } from "./sheet-record.js";

/** What a fold hands back: the solid it made of the part, the history from one to the other, and its release. */
export type FoldRun = {
  solid: Solid;
  history: BRepTools_History;
  dispose(): void;
};

/**
 * The solid a sheet metal fold made of a part — a bend, a jog, an unbend, a
 * rebend — joining the scene in the part's place.
 */
export class FoldedSolid {

  /**
   * Places `run.solid` in the scene in place of `solid`, as `feature`'s:
   * with its history, the part's face colours and the sheet record.
   * `alsoKeep` writes what else the feature keeps of the run, before the
   * solid joins the scene. The run is released either way, and its solid
   * with it when the solid never joined.
   */
  static keep(
    feature: SceneObject,
    run: FoldRun,
    holder: SceneObject,
    solid: Solid,
    record: KeptSheetRecord,
    alsoKeep?: () => void,
  ): void {
    let kept = false;
    const colors = holder.getFaceColors(solid);
    try {
      const maker = new RecordedMaker(run.solid.getShape(), run.history);
      const history = ShapeHistoryTracker.collect(maker, [solid]);
      const carried = ColorTransfer.applyThroughMaker([{ shape: solid, colors }], [run.solid], maker);
      recordModifierHistory(history, holder, feature);
      feature.recordCarriedColors(carried);
      holder.removeShape(solid, feature, [run.solid]);
      SheetRecords.keep(feature, record);
      alsoKeep?.();
      feature.addShape(run.solid);
      kept = true;
    } finally {
      colors.delete();
      run.dispose();
      if (!kept) {
        run.solid.dispose();
      }
    }
  }
}
