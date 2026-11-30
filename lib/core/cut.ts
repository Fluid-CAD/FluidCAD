import { SceneObject } from "../common/scene-object.js";
import { registerBuilder, SceneParserContext } from "../index.js";
import { Extrude } from "../features/extrude.js";
import { ExtrudeToFace } from "../features/extrude-to-face.js";
import { ExtrudeTwoDistances } from "../features/extrude-two-distances.js";
import { ExtrudeBase, type ProfileSource } from "../features/extrude-base.js";
import { implicitProfile } from "../features/offset-outline-guard.js";
import { SelectSceneObject } from "../features/select.js";
import { Extrudable } from "../helpers/types.js";
import { ICut, ISceneObject } from "./interfaces.js";
import { type NumberParam, isNumberParam, resolveParam } from "./param.js";

interface CutFunction {
  /**
   * Cuts through all using the last sketch
   * @param target - The sketch to cut with
   */
  (): ICut;
  /**
   * Cuts using the given sketch with a default distance.
   * @param target - The sketch to cut with
   */
  (target: ISceneObject): ICut;
  /**
   * Cuts using the given sketch by a given distance.
   * @param distance - The cut depth
   * @param target - The sketch or face-bearing scene object to cut with
   */
  (distance: NumberParam, target?: ISceneObject): ICut;
  /**
   * Cuts by two distances using the last sketch.
   * @param distance1 - The first cut distance
   * @param distance2 - The second cut distance
   */
  (distance1: NumberParam, distance2: NumberParam): ICut;
  /**
   * Cuts by two distances using the given sketch.
   * @param distance1 - The first cut distance
   * @param distance2 - The second cut distance
   * @param target - The sketch or face-bearing scene object to cut with
   */
  (distance1: NumberParam, distance2: NumberParam, target: ISceneObject): ICut;
  /**
   * Cuts up to a specific face using the last sketch.
   * @param face - A face selection to cut up to
   */
  (face: ISceneObject): ICut;
  /**
   * Cuts up to the first intersecting face using the last sketch.
   * @param face - The literal `'first-face'`
   */
  (face: 'first-face'): ICut;
  /**
   * Cuts up to the last intersecting face using the last sketch.
   * @param face - The literal `'last-face'`
   */
  (face: 'last-face'): ICut;
  /**
   * Cuts up to a specific face using the given sketch.
   * @param face - A face selection to cut up to
   * @param target - The sketch or face-bearing scene object to cut with
   */
  (face: ISceneObject, target: ISceneObject): ICut;
  /**
   * Cuts up to the first intersecting face using the given sketch.
   * @param face - The literal `'first-face'`
   * @param target - The sketch to cut with
   */
  (face: 'first-face', target: ISceneObject): ICut;
  /**
   * Cuts up to the last intersecting face using the given sketch.
   * @param face - The literal `'last-face'`
   * @param target - The sketch to cut with
   */
  (face: 'last-face', target: ISceneObject): ICut;
}

function isExtrudable(obj: any): obj is Extrudable {
  return obj instanceof SceneObject && obj.isExtrudable();
}

/**
 * A trailing argument that is not a sketch but bears faces — a face
 * selection, or a feature's face accessor (`e.endFaces()`): the cut sweeps
 * those faces in place of a sketch profile, as `extrude()` does.
 */
function isFaceSource(obj: any): boolean {
  if (!(obj instanceof SceneObject) || isExtrudable(obj)) {
    return false;
  }
  if (obj instanceof SelectSceneObject) {
    return obj.shapeType() === 'face';
  }
  return true;
}

function build(context: SceneParserContext): CutFunction {

  function doCut(params: any[], extrudable?: ProfileSource): ExtrudeBase {
    if (params.length === 0) {
      return new Extrude(0, extrudable).asCut();
    }
    else if (params.length === 1) {
      if (isNumberParam(params[0])) {
        return new Extrude(resolveParam(params[0] as NumberParam), extrudable).asCut();
      }
      else if (params[0] === 'first-face') {
        return new ExtrudeToFace('first-face', extrudable).asCut();
      }
      else if (params[0] === 'last-face') {
        return new ExtrudeToFace('last-face', extrudable).asCut();
      }
      else if (params[0] instanceof SceneObject) {
        context.addSceneObject(params[0] as SceneObject);
        return new ExtrudeToFace(params[0] as SceneObject, extrudable).asCut();
      }
      else {
        throw new Error("Invalid parameter for cut function.");
      }
    }
    else if (params.length === 2) {
      if (isNumberParam(params[0]) && isNumberParam(params[1])) {
        return new ExtrudeTwoDistances(resolveParam(params[0] as NumberParam), resolveParam(params[1] as NumberParam), extrudable).asCut();
      }
    }

    throw new Error("Invalid parameters for cut function.");
  }

  return function cut() {
    const args = [...arguments];

    let extrudable: ProfileSource | undefined;
    const last = args.length > 0 ? args[args.length - 1] : undefined;
    if (last !== undefined && isExtrudable(last)) {
      extrudable = args.pop() as Extrudable;
    } else if (last !== undefined && args.length >= 2 && isFaceSource(last)) {
      // With one argument a face selection is the up-to-face target, so a
      // face source always follows a distance or a target.
      extrudable = args.pop() as SceneObject;
      context.addSceneObject(extrudable);
    } else {
      extrudable = implicitProfile(context);
    }

    const result = doCut(args, extrudable);
    context.addSceneObject(result);
    return result;
  } as CutFunction;
}

export default registerBuilder(build)
