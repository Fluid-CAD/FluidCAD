import { Thicken } from "../features/thicken.js";
import { registerBuilder, SceneParserContext } from "../index.js";
import { IThicken, ISceneObject } from "./interfaces.js";
import { OperandArguments } from "./operand-arguments.js";
import { type NumberParam, isNumberParam, resolveParam } from "./param.js";

interface ThickenFunction {
  /**
   * Gives a surface a thickness, turning it into a solid. The faces move
   * along their normals by the thickness and a wall closes the gap round
   * the rim; where faces meet at a sharp edge, the thickened faces meet
   * again with a mitred corner (a rounded one outside a free-form face
   * that cannot be extended that far). The solid is added to the model like an
   * extrude: chain `.remove()` to cut it out instead, `.new()` to keep it
   * apart, `.scope(…)` to limit what it combines with, and `.symmetric()`
   * to thicken half to each side.
   *
   * A whole surface is used up: the solid replaces it, and a variable
   * naming the surface now names the solid. Faces of a solid, or some faces
   * of a surface, are left as they are. Which side is along the normal
   * shows in the preview; for a face of a solid it is outward, away from
   * the material.
   * @param thickness - The thickness, not zero: positive along the faces' normals, negative against them.
   * @param surfaces - A surface, a selection of faces (of a surface or of a solid), or a list of them.
   */
  (thickness: NumberParam, surfaces: ISceneObject | ISceneObject[]): IThicken;
}

function build(context: SceneParserContext): ThickenFunction {
  return function thicken(...args: unknown[]) {
    if (context.getActiveSketch()) {
      throw new Error(`thicken: is written outside a sketch; it thickens surfaces and faces of solids.`);
    }
    if (args.length !== 2) {
      throw new Error(`thicken: takes the thickness and the surfaces, thicken(2, s); got ${args.length} argument${args.length === 1 ? '' : 's'}.`);
    }
    if (!isNumberParam(args[0])) {
      throw new Error(`thicken: the thickness must be a number or a parameter; got ${OperandArguments.describe(args[0])}.`);
    }
    const thickness = resolveParam(args[0]);
    const surfaces = OperandArguments.list(args[1], {
      callee: Thicken.TOOL,
      name: 'surfaces',
      takes: 'a surface, a selection of faces or a solid',
      wants: 'the surfaces to thicken',
    });
    return OperandArguments.addTool(context, surfaces, () => new Thicken(thickness, surfaces));
  } as ThickenFunction;
}

export default registerBuilder(build);
