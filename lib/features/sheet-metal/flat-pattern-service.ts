import { BuildError } from "../../common/build-error.js";
import type { Face } from "../../common/face.js";
import type { SceneObject } from "../../common/scene-object.js";
import type { Shape } from "../../common/shape.js";
import type { Solid } from "../../common/solid.js";
import { heldBodiesOf, liveSolidsFrom } from "../../helpers/live-solids.js";
import { SubShapeLineage } from "../../helpers/sub-shape-lineage.js";
import { FlatPattern, FlatPatternError } from "../../oc/sheet-metal/flat-pattern.js";
import { DefaultNames } from "../../rendering/default-names.js";
import { Part } from "../part.js";
import { FlatPatternSettings } from "./flat-pattern.js";
import { SheetModel } from "./sheet-model.js";

/** A scene, as the flat patterns read it. */
export type FlatScene = { getAllSceneObjects(): SceneObject[]; getTimelineObjects?(): SceneObject[] };

/**
 * One sheet metal part of a scene and its flat pattern — or why it has
 * none. `pattern` is the engine's cached one: the caller neither keeps it
 * past the scene nor disposes it.
 */
export type PartFlat = {
  solid: Solid;
  /** The object holding the solid at the end of the scene. */
  holder: SceneObject;
  /** The `part()` the solid is built in, by name; null for a solid outside every part. */
  partName: string | null;
  model: SheetModel;
  /** The `flatPattern()` statement that chose the fixed face; null when the defaults apply. */
  settings: FlatPatternSettings | null;
  /** The face asked to lie on the bench, as the features after the statement left it; null for the default. */
  fixedFace: Face | null;
  pattern: FlatPattern | null;
  /** Why the part has no flat pattern: the engine's refusal, or a fixed face that is gone. */
  error: FlatPatternError | BuildError | null;
};

/**
 * The flat patterns of a scene (step 15): every solid that has a sheet
 * model — rules, and built with sheet metal tools (step 03) — unfolded
 * about the wall its `flatPattern()` statement chose, or the default one.
 * Solids with no sheet model are not sheet metal and are left out without
 * a word. What the flat pane, the bend table and the exports read.
 */
export class FlatPatterns {
  static of(scene: FlatScene): PartFlat[] {
    const objects = scene.getAllSceneObjects();
    const settings = objects.filter((obj): obj is FlatPatternSettings => obj instanceof FlatPatternSettings && !obj.getError());
    const out: PartFlat[] = [];
    for (const { holder, body } of heldBodiesOf(objects)) {
      if (!body.isSolid()) {
        continue;
      }
      const solid = body as Solid;
      const model = SheetModel.of(solid, scene);
      if (SheetModel.isFailure(model)) {
        continue;
      }
      const chosen = FlatPatterns.settingsFor(solid, settings);
      const entry: PartFlat = {
        solid, holder, partName: FlatPatterns.partNameOf(holder), model,
        settings: chosen, fixedFace: null, pattern: null, error: null,
      };
      try {
        const face = chosen ? FlatPatterns.fixedFaceOf(chosen, solid) : null;
        entry.fixedFace = face;
        entry.pattern = FlatPattern.of(model, { ...(face ? { fixed: face } : {}), scene });
      } catch (error) {
        if (!(error instanceof BuildError)) {
          throw error;
        }
        entry.error = error;
      }
      out.push(entry);
    }
    return out;
  }

  /** The last `flatPattern()` statement whose part became `solid`; null when none did. */
  static settingsFor(solid: Solid, settings: readonly FlatPatternSettings[]): FlatPatternSettings | null {
    for (let i = settings.length - 1; i >= 0; i--) {
      const choice = settings[i].getChoice();
      if (!choice) {
        continue;
      }
      const now = choice.solid === solid
        ? [solid]
        : liveSolidsFrom({ holder: choice.holder, solid: choice.solid }).map(held => held.solid);
      if (now.includes(solid)) {
        return settings[i];
      }
    }
    return null;
  }

  /**
   * The statement's face as the features after it left it, a face of
   * `solid` on a wall: the first piece when a cut divided it. A face a
   * feature took away entirely is an error that says so.
   */
  static fixedFaceOf(settings: FlatPatternSettings, solid: Solid): Face | null {
    const choice = settings.getChoice();
    if (!choice?.face) {
      return null;
    }
    const own = (shape: Shape) => solid.getFace(shape.getShape());
    if (choice.solid === solid) {
      return own(choice.face) ?? choice.face;
    }
    const now = SubShapeLineage.asTheyStand([choice.face], choice.holder, { settled: shape => own(shape) !== null });
    const faces = now.map(own).filter((face): face is Face => face !== null);
    if (faces.length === 0) {
      throw new BuildError(
        "The fixed face of the flat pattern is no longer in the part.",
        "Set the fixed face again, or delete the Flat Pattern row to unfold about the first wall.",
      );
    }
    return faces[0];
  }

  /** The name of the `part()` an object is built in; null outside every part. */
  static partNameOf(obj: SceneObject): string | null {
    for (let at: SceneObject | null = obj; at; at = at.getParent()) {
      if (at instanceof Part) {
        return at.partName;
      }
    }
    return null;
  }

  /** How the timeline names each object ("Tab 1"), for the labels a view shows. */
  static labelsOf(scene: FlatScene): (obj: SceneObject) => string {
    const objects = typeof scene.getTimelineObjects === 'function' ? scene.getTimelineObjects() : scene.getAllSceneObjects();
    const labels = DefaultNames.labelsFor(objects);
    return obj => DefaultNames.labelFor(obj, labels);
  }
}
