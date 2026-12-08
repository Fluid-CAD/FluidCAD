import { registerBuilder, SceneParserContext } from "../index.js";
import { normalizeAxis } from "../helpers/normalize.js";
import { resolvePlane } from "../helpers/resolve.js";
import { SceneObject } from "../common/scene-object.js";
import { PlaneLike } from "../math/plane.js";
import { MirrorShape } from "../features/mirror-shape.js";
import { PlaneObjectBase } from "../features/plane-renderable-base.js";
import { AxisLike, isAxisLike, isStandardAxis } from "../math/axis.js";
import { isPlaneLike } from "../math/plane.js";
import { GeometrySceneObject } from "../features/2d/geometry.js";
import { MirrorShape2D } from "../features/mirror-shape2d.js";
import { AxisObjectBase } from "../features/axis-renderable-base.js";
import { SketchDatum } from "../features/2d/solved/datum.js";
import { AxisObject } from "../features/axis.js";
import { AxisFromEdge } from "../features/axis-from-edge.js";
import { IGeometry, IMirror, IMirror2D, IReference, ISceneObject } from "./interfaces.js";

/**
 * The 2D `line` parameters are typed as sketch geometry, not `ISceneObject`:
 * a plane datum is also an `ISceneObject`, and with the wider type
 * `mirror(plane, shape)` resolved to the 2D overload and lost `IMirror`'s
 * boolean methods (`.new()` …) in the editor.
 */
interface MirrorFunction {

  /**
  * [2D] Mirror all sketch geometries across a given line.
  * @param line The line to mirror across
  */
  (line: IGeometry | IReference): IMirror2D;

  /**
  * [2D] Mirror all sketch geometries across a given axis.
  * @param axis The axis to mirror across — `xAxis()` / `yAxis()` for the sketch's own axes; a bare `'x'` is the WORLD axis
  */
  (axis: AxisLike): IMirror2D;

  /**
  * [2D] Mirror given sketch geometries across a given line.
  * @param line The line to mirror across
  * @param geometries The geometries to mirror
  */
  (line: IGeometry | IReference, ...geometries: ISceneObject[]): IMirror2D;

  /**
  * [2D] Mirror given sketch geometries across a given axis.
  * @param axis The axis to mirror across — `xAxis()` / `yAxis()` for the sketch's own axes; a bare `'x'` is the WORLD axis
  * @param geometries The geometries to mirror
  */
  (axis: AxisLike, ...geometries: ISceneObject[]): IMirror2D;

  /**
  * [3D] Mirror the last statement's bodies (solids and surfaces) across a given plane.
  * @param plane The plane to mirror across
  */
  (plane: PlaneLike): IMirror;

  /**
  * [3D] Mirror given shapes across a given plane. A mirrored solid follows the
  * add / new / remove mode; the image of a surface or a curve is always a
  * separate body. In a sheet metal part a mirrored solid must be kept as a
  * new body (`.new()`): the image is then a sheet metal body too.
  * @param plane The plane to mirror across
  * @param objects The objects to mirror: their solids, surfaces and the curves they hold
  */
  (plane: PlaneLike, ...objects: ISceneObject[]): IMirror;

}

/**
 * The 2D mirror's axis. Kept local rather than shared with `resolveAxis` in
 * helpers/resolve: a mirror line lives inside the active sketch already, and
 * the shared helper would re-register it at scene level.
 */
function resolveAxis(arg: any, context: SceneParserContext): AxisObjectBase {
  if (arg instanceof AxisObjectBase) {
    return arg;
  }
  if (arg instanceof SketchDatum) {
    // xAxis()/yAxis(): the sketch plane's own axis, promoted on demand.
    const axis = arg.toAxisObject('mirror', context.getActiveSketch());
    context.addSceneObject(axis);
    return axis;
  }
  if (arg instanceof SceneObject) {
    const axis = new AxisFromEdge(arg);
    context.addSceneObject(axis);
    return axis;
  }
  const a = normalizeAxis(arg);
  const axis = new AxisObject(a);
  context.addSceneObject(axis);
  return axis;
}

function build(context: SceneParserContext): MirrorFunction {
  return function mirror(): any {
    const activeSketch = context.getActiveSketch();
    const firstArg = arguments[0];

    if (activeSketch) {
      const isPlaneArg = firstArg instanceof PlaneObjectBase
        || (!isAxisLike(firstArg) && !(firstArg instanceof SceneObject) && isPlaneLike(firstArg));
      if (isPlaneArg) {
        throw new Error("Cannot specify a plane for mirror inside a sketch. Use mirror(axis) or mirror(line) instead.");
      }
    } else if (firstArg instanceof SceneObject && !(firstArg instanceof PlaneObjectBase)) {
      throw new Error("mirror(line) is only valid inside a sketch. For 3D mirroring, specify a plane: mirror(plane).");
    } else if (isStandardAxis(firstArg) || firstArg instanceof SketchDatum) {
      throw new Error("Cannot specify an axis for mirror outside a sketch. For 3D mirroring, specify a plane: mirror(plane).");
    }

    if (arguments.length === 1) {
      if (activeSketch && (isAxisLike(arguments[0]) || arguments[0] instanceof SceneObject || arguments[0] instanceof SketchDatum)) {
        const axis = resolveAxis(arguments[0], context);
        const mirror = new MirrorShape2D(axis);
        context.addSceneObject(mirror);
        // Statement time, before any constraint can name an image —
        // solver-backed sources get tied image entities.
        mirror.registerSolverImages(activeSketch);
        return mirror;
      }

      const planeObj = resolvePlane(arguments[0], context);
      const mirror = new MirrorShape(planeObj);
      context.addSceneObject(mirror);
      return mirror;
    }

    if (arguments.length >= 2) {
      const args = Array.from(arguments);

      if (activeSketch && (isAxisLike(args[0]) || args[0] instanceof SceneObject || args[0] instanceof SketchDatum)) {
        const axis = resolveAxis(args[0], context);
        const targetObjects = args.slice(1) as GeometrySceneObject[];
        const mirror = new MirrorShape2D(axis, targetObjects);
        context.addSceneObject(mirror);
        // Statement time, before any constraint can name an image —
        // solver-backed sources get tied image entities.
        mirror.registerSolverImages(activeSketch);
        return mirror;
      }

      const planeObj = resolvePlane(args[0], context);
      const targetObjects = args.slice(1) as SceneObject[];
      const mirror = new MirrorShape(planeObj, targetObjects);
      context.addSceneObject(mirror);
      return mirror;
    }

    throw new Error("Invalid arguments for mirror function");
  }
}

export default registerBuilder(build);
