import { BuildError } from "../../common/build-error.js";
import type { SceneObject } from "../../common/scene-object.js";
import type { HeldShape } from "../../helpers/live-solids.js";
import { Part } from "../part.js";
import { SheetMetalRules } from "./rules.js";

/** What a tool that takes a body as it is and puts it elsewhere does to it, as its refusal says it. */
export type BodyMove = 'moved' | 'turned' | 'copied';

/**
 * A sheet metal part: a part that states sheet metal rules — a `part()`
 * whose body holds a `sheetMetal()`, or a file without parts that holds one
 * at its top level.
 */
export class SheetMetalPart {
  /** The part `object` is written in; null at the file's top level. */
  static partOf(object: SceneObject): Part | null {
    for (let parent = object.getParent(); parent; parent = parent.getParent()) {
      if (parent instanceof Part) {
        return parent;
      }
    }
    return null;
  }

  /**
   * Whether the part `object` is written in states sheet metal rules,
   * anywhere in its body. `sceneObjects` are the statements the top level
   * is read from, for an object no part holds.
   */
  static holds(object: SceneObject, sceneObjects: readonly SceneObject[]): boolean {
    const part = SheetMetalPart.partOf(object);
    if (!part) {
      return sceneObjects.some(candidate => candidate instanceof SheetMetalRules && SheetMetalPart.partOf(candidate) === null);
    }
    const statesRules = (container: SceneObject): boolean =>
      container.getChildren().some(child => child instanceof SheetMetalRules || statesRules(child));
    return statesRules(part);
  }

  /**
   * Refuse `tool` taking a body of a sheet metal part. The walls and bends
   * of such a part are the faces its tools recorded; a body put elsewhere
   * as it is — moved, turned or copied — is new faces nothing recorded, so
   * the part would stop being one. Curves, sketches and connectors of the
   * part are not bodies and are let through.
   */
  static refuseTaking(tool: string, done: BodyMove, held: readonly HeldShape[], sceneObjects: readonly SceneObject[]): void {
    if (!held.some(({ holder, shape }) => shape.isBody() && SheetMetalPart.holds(holder, sceneObjects))) {
      return;
    }
    throw new BuildError(
      `${tool}: a sheet metal part cannot be ${done} with ${tool}().`,
      done === 'copied'
        ? "Repeat its sheet metal features with repeat(), or insert the part several times in an assembly."
        : "Draw its first sketch where the part belongs, or place the part in an assembly with insert().",
    );
  }
}
