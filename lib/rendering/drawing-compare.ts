import type { SceneObject } from "../common/scene-object.js";
import { AssemblyCompare } from "./assembly-compare.js";
import { DrawingScene } from "./drawing-scene.js";
import type { RenderChangeTracker } from "./render-changes.js";
import type { SceneCompareOptions } from "./scene-compare.js";

export class DrawingCompare {
  /**
   * Carry `oldScene`'s builds over to `newScene` and free the rest, for two
   * renders of a drawing.
   *
   * The parts the views draw are paired as an assembly's templates are
   * (`AssemblyCompare`): by what they are — the part's name and the values
   * its variant resolved — not by their place in the scene, and all or
   * nothing per part. A part whose statements still read the same keeps its
   * build and, with it, the very wrappers of its bodies, which is what the
   * view cache knows a projected view by (`ViewCache`): changing a view,
   * adding one, or writing the views in another order rebuilds no part and
   * projects nothing again. A part that changed rebuilds whole, and its
   * views are projected again.
   *
   * Sheets and views are never carried over — each builds on every render,
   * which costs a placement — but a row that is still the same sheet or the
   * same view keeps its id, so a selection on the page survives the render:
   * sheets pair by their place, views by what they show
   * (`DrawingViewObject.signature`: model, orientation or side,
   * configuration), in order among those that show the same, and what is
   * written about the views — dimensions, centerlines, notes — by what
   * each reads (`AnnotationObject.signature`), likewise in order.
   *
   * The old scene is freed as `AssemblyCompare` frees one: a host drops it
   * once this returns.
   */
  static compare(oldScene: DrawingScene, newScene: DrawingScene, changes?: RenderChangeTracker, options?: SceneCompareOptions): DrawingScene {
    if (oldScene === newScene) {
      return newScene;
    }
    // Paired before the old rows are destroyed with their scene.
    const rows = DrawingCompare.pairRows(oldScene, newScene);
    AssemblyCompare.compare(oldScene, newScene, changes, options);
    for (const [oldRow, newRow] of rows) {
      const staleId = newRow.id;
      newRow.inheritIdentityFrom(oldRow);
      newScene.reindexObject(newRow, staleId);
    }
    return newScene;
  }

  private static pairRows(oldScene: DrawingScene, newScene: DrawingScene): [SceneObject, SceneObject][] {
    const pairs: [SceneObject, SceneObject][] = [];
    const oldSheets = oldScene.getSheetObjects();
    newScene.getSheetObjects().forEach((sheet, index) => {
      if (oldSheets[index]) {
        pairs.push([oldSheets[index], sheet]);
      }
    });

    const waiting = new Map<string, SceneObject[]>();
    for (const view of oldScene.getViewObjects()) {
      const key = `${view.getType()}|${view.signature()}`;
      const queue = waiting.get(key);
      if (queue) {
        queue.push(view);
      } else {
        waiting.set(key, [view]);
      }
    }
    for (const view of newScene.getViewObjects()) {
      const match = waiting.get(`${view.getType()}|${view.signature()}`)?.shift();
      if (match) {
        pairs.push([match, view]);
      }
    }

    const written = new Map<string, SceneObject[]>();
    for (const annotation of oldScene.getAnnotationObjects()) {
      const key = `${oldSheets.indexOf(annotation.getSheet())}|${annotation.signature()}`;
      written.set(key, [...(written.get(key) ?? []), annotation]);
    }
    const newSheets = newScene.getSheetObjects();
    for (const annotation of newScene.getAnnotationObjects()) {
      const match = written.get(`${newSheets.indexOf(annotation.getSheet())}|${annotation.signature()}`)?.shift();
      if (match) {
        pairs.push([match, annotation]);
      }
    }
    return pairs;
  }
}
