import { SceneObject } from "../common/scene-object.js";
import { Shape } from "../common/shape.js";
import { Operands } from "../common/operands.js";
import { ICompositeCurve } from "../core/interfaces.js";
import { CurveOperand } from "../helpers/curve-operand.js";
import { CurveObject } from "./curve-object.js";

/**
 * `curve(...parts)`: several curves and edges joined into one curve object,
 * so a run made of different pieces — an edge of a solid, a bridge, a
 * sketch — can be used wherever one curve is expected, and under one name.
 *
 * It makes no new geometry: the result is a copy of the pieces, joined end
 * to end. Pieces that connect form one wire; pieces that do not touch form
 * one wire per connected run — whether several are acceptable is for the
 * tool that reads the curve to say. Nothing is smoothed and nothing is
 * merged into one spline.
 *
 * The parts are read as curves (`CurveOperand`): sketches, sketch
 * statements, curve objects, selections of edges. The order they are given
 * in leads the walk (`CurveOperand.wiresAsGiven`), so the same parts in
 * another order are another curve. The tool has no options.
 */
export class CompositeCurve extends CurveObject implements ICompositeCurve {
  /** The name the tool's refusals speak in, and the callee of its statement. */
  static readonly TOOL = 'curve';

  constructor(private parts: SceneObject[]) {
    super();
  }

  /** The parts, in the order given. */
  get partOperands(): readonly SceneObject[] {
    return this.parts;
  }

  protected override toolName(): string {
    return CompositeCurve.TOOL;
  }

  protected buildCurves(): Shape[] {
    return CurveOperand.wiresAsGiven(this.parts, CompositeCurve.TOOL);
  }

  /**
   * The parts are read, not used up. A sketch or a curve leaves the screen
   * and stays readable: a later statement may read it again. An edge of a
   * body is that body's still — the solid or the surface stays on screen
   * and in the model — and the highlight of the selection that named it
   * leaves the display, what it selects still readable.
   */
  protected override consumeOperands(): void {
    for (const part of this.parts) {
      part.removeShapesFromDisplay(this);
    }
  }

  override getType(): string {
    return 'curve';
  }

  /**
   * What it makes: an unnamed row reads "Composite Curve 1", where the type
   * would read "Curve 1".
   */
  override getDisplayType(): string {
    return 'Composite Curve';
  }

  override getDependencies(): SceneObject[] {
    return Operands.all(this.parts);
  }

  override createCopy(remap: Map<SceneObject, SceneObject>): SceneObject {
    return new CompositeCurve(Operands.remap(this.parts, remap));
  }

  override compareTo(other: SceneObject): boolean {
    return other instanceof CompositeCurve && super.compareTo(other)
      && Operands.same(this.parts, other.parts);
  }

  serialize() {
    return {
      parts: Operands.serialize(this.parts),
    };
  }
}
