import { BuildError } from "../../common/build-error.js";
import { BuildSceneObjectContext, SceneObject } from "../../common/scene-object.js";
import type { Face } from "../../common/face.js";
import type { Shape } from "../../common/shape.js";
import type { Solid } from "../../common/solid.js";
import type { IFlatPattern } from "../../core/interfaces.js";
import { heldBodiesOf, liveSolidsOf } from "../../helpers/live-solids.js";
import { SheetModel } from "./sheet-model.js";

/**
 * What a `flatPattern()` statement recorded when it built: the part it is
 * about (the solid and the object holding it then) and the face that lies
 * on the bench, a face of that solid; `face` is null for a statement that
 * keeps the default.
 */
export type FlatPatternChoice = { holder: SceneObject; solid: Solid; face: Face | null };

/**
 * `flatPattern(face)`: the choices a part's flat pattern is made with. It
 * builds nothing — the flat pattern is derived from the folded part (D5)
 * and can never be out of date — and only records which wall stays fixed:
 * the wall `face` is on, that face lying on the bench, the flat seen from
 * above it. Without the statement the part's first wall stays fixed, its
 * side A down.
 *
 * The face is read through the features before the statement, as any face
 * operand is; the flat pane, the bend table and the exports follow it to
 * where the features after left it (`FlatPatterns`). `.part(body)` names the
 * body when the statement says nothing else about it (`flatPattern()`), or
 * checks the face is on it.
 */
export class FlatPatternSettings extends SceneObject implements IFlatPattern {
  private static readonly CHOICE_KEY = 'flat-pattern-choice';

  private _part: SceneObject | null = null;

  constructor(private readonly _face: SceneObject | null) {
    super();
  }

  /** The face operand, as written; null for `flatPattern()`. */
  get faceOperand(): SceneObject | null {
    return this._face;
  }

  /** The `.part()` operand, as written. */
  get partOperand(): SceneObject | null {
    return this._part;
  }

  part(body: SceneObject): this {
    if (!(body instanceof SceneObject)) {
      throw new Error("flatPattern().part() takes the feature that built the body, e.g. .part(base).");
    }
    this._part = body;
    return this;
  }

  getType(): string {
    return 'flat-pattern';
  }

  override getDisplayType(): string {
    return 'Flat Pattern';
  }

  /** A choice row: it draws nothing and nothing consumes it, so it is never dimmed. */
  override isAlwaysVisible(): boolean {
    return true;
  }

  build(context?: BuildSceneObjectContext): void {
    const objects = context?.getSceneObjects() ?? [];
    const bodies = heldBodiesOf(objects).filter(({ body }) => body.isSolid());
    let named: { holder: SceneObject; solid: Solid }[] | null = null;
    if (this._part) {
      named = liveSolidsOf(this._part).map(({ holder, solid }) => ({ holder, solid: solid as Solid }));
      if (named.length === 0) {
        throw new BuildError(
          "flatPattern().part(): this feature holds no solid any more.",
          "Name the feature that built the sheet metal part, e.g. .part(base).",
        );
      }
    }

    if (!this._face) {
      if (!named) {
        this.setState(FlatPatternSettings.CHOICE_KEY, null);
        return;
      }
      if (named.length > 1) {
        throw new BuildError(
          "flatPattern().part(): this feature holds more than one solid.",
          "Pass a face of the one to unfold: flatPattern(face).",
        );
      }
      const { holder, solid } = named[0];
      this.requireModel(solid, objects);
      this.setState(FlatPatternSettings.CHOICE_KEY, { holder, solid, face: null } satisfies FlatPatternChoice);
      return;
    }

    const picked = this._face.getShapes();
    if (picked.length === 0) {
      throw new BuildError(
        "flatPattern: the face is no longer in the part.",
        "Set the fixed face again: a feature before the statement changed it.",
      );
    }
    if (picked.length > 1 || !picked[0].isFace()) {
      throw new BuildError(
        "flatPattern() takes one face: the face of a wall that lies on the bench.",
        "Pick one flat face of a wall, e.g. flatPattern(base.startFaces()).",
      );
    }
    const face = picked[0] as Face;
    const held = bodies.find(({ body }) => FlatPatternSettings.holds(body, face));
    if (!held) {
      throw new BuildError("flatPattern: this face is not a face of a sheet metal part.", "Pick a flat face of a wall of the part.");
    }
    const solid = held.body as Solid;
    if (named && !named.some(entry => entry.solid === solid)) {
      throw new BuildError(
        "flatPattern(): the face is not on the body .part() names.",
        "Pick a face of that body, or name the body the face is on.",
      );
    }
    const model = this.requireModel(solid, objects);
    const own = solid.getFace(face.getShape());
    const wall = SheetModel.wallAtFace(model, own ?? face);
    if (SheetModel.isFailure(wall)) {
      throw new BuildError(`flatPattern: ${wall.message}`, wall.hint ?? "Pick the top or bottom face of a wall.");
    }
    this.setState(FlatPatternSettings.CHOICE_KEY, { holder: held.holder, solid, face: own ?? face } satisfies FlatPatternChoice);
  }

  /** What the last build recorded; null for `flatPattern()` with nothing to say, or before it built. */
  getChoice(): FlatPatternChoice | null {
    return this.getState(FlatPatternSettings.CHOICE_KEY) ?? null;
  }

  private requireModel(solid: Solid, objects: SceneObject[]): SheetModel {
    const model = SheetModel.of(solid, objects);
    if (SheetModel.isFailure(model)) {
      throw new BuildError(`flatPattern: ${model.message}`, model.hint ?? "A flat pattern is made of a part built with sheet metal tools.");
    }
    return model;
  }

  private static holds(body: Shape, face: Face): boolean {
    return body.getSubShapes('face').some(own => own.isSame(face));
  }

  /** What the timeline row carries: whether the statement names a face and a part. */
  serialize() {
    const choice = this.getChoice();
    return {
      fixedFace: this._face !== null,
      part: this._part !== null,
      shapeId: choice?.solid.id ?? null,
    };
  }

  override getDependencies(): SceneObject[] {
    return [...(this._face ? [this._face] : []), ...(this._part ? [this._part] : [])];
  }

  override createCopy(remap: Map<SceneObject, SceneObject>): SceneObject {
    const copy = new FlatPatternSettings(this._face ? remap.get(this._face) ?? this._face : null);
    copy._part = this._part ? remap.get(this._part) ?? this._part : null;
    return copy;
  }

  override compareTo(other: FlatPatternSettings): boolean {
    if (!(other instanceof FlatPatternSettings) || !super.compareTo(other)) {
      return false;
    }
    const same = (a: SceneObject | null, b: SceneObject | null) => (a === null) === (b === null) && (a === null || a.compareTo(b!));
    return same(this._face, other._face) && same(this._part, other._part);
  }
}
