import { SceneObject } from "../common/scene-object.js";
import { DeleteFace } from "../features/delete-face.js";
import { registerBuilder, SceneParserContext } from "../index.js";
import { IDeleteFace, ISceneObject } from "./interfaces.js";
import { OperandArguments } from "./operand-arguments.js";

interface DeleteFaceFunction {
  /**
   * Removes faces from a body. By default the faces around the gap are
   * extended until they close it, so the body is what it would be without
   * the feature: a fillet, a hole, a boss or a pocket goes and the history
   * before it stays as it is. Select the whole feature — every face of
   * it — or the neighbours cannot meet and the statement is refused, naming
   * how many faces could not be removed. Healing works on solids.
   *
   * Chain `.mode('cap')` to close each opening with one new face through
   * its rim instead (its plane where the rim is flat), or `.mode('open')`
   * to leave it open: a solid then becomes a surface, its rim answered by
   * `boundaryEdges()`, ready to be filled or thickened.
   *
   * The faces may belong to several bodies; each is treated on its own,
   * changed in place in the model's history as a fillet changes it.
   * Selecting every face of a body is refused: remove the body with
   * `remove()`. With no faces given, the preceding `select(…)` is used.
   * @param faces - Selections of faces of solids or surfaces, or lists of them.
   */
  (...faces: (ISceneObject | ISceneObject[])[]): IDeleteFace;
}

/**
 * The faces of `deleteFace(...faces)`, in the order written: each argument
 * one scene object or a list of them, the lists flattened. Something that
 * is not a scene object is refused, naming its place. That they hold faces
 * is read when the statement builds (`FaceOperand`).
 */
export function deleteFaceOperands(args: readonly unknown[]): SceneObject[] {
  const pieces = args.flatMap(arg => Array.isArray(arg) ? arg as unknown[] : [arg]);
  pieces.forEach((piece, i) => {
    if (!(piece instanceof SceneObject)) {
      throw new Error(`${DeleteFace.TOOL}: argument ${i + 1} must be a selection of faces; got ${OperandArguments.describe(piece)}.`);
    }
  });
  return pieces as SceneObject[];
}

function build(context: SceneParserContext): DeleteFaceFunction {
  return function deleteFace(...args: unknown[]) {
    if (context.getActiveSketch()) {
      throw new Error(`${DeleteFace.TOOL}: is written outside a sketch; it removes faces of a solid or a surface.`);
    }
    const faces = deleteFaceOperands(args);
    if (faces.length === 0) {
      const implicit = context.getLastSelection();
      if (!implicit) {
        throw new Error(`${DeleteFace.TOOL}: give the faces to delete.`);
      }
      faces.push(implicit);
    }
    for (const face of faces) {
      context.addSceneObject(face);
    }
    const tool = new DeleteFace(faces);
    context.addSceneObject(tool);
    return tool;
  } as DeleteFaceFunction;
}

export default registerBuilder(build);
