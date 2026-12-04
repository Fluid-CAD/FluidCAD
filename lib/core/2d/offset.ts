import { SceneObject } from "../../common/scene-object.js";
import { Offset } from "../../features/2d/offset.js";
import { OffsetCurve } from "../../features/offset-curve.js";
import { OffsetSurface } from "../../features/offset-surface.js";
import { EdgeTargetArg } from "../../features/2d/geometry.js";
import { Sketch } from "../../features/2d/sketch.js";
import { EdgeFilterBuilder } from "../../filters/edge/edge-filter.js";
import { FilterBuilderBase } from "../../filters/filter-builder-base.js";
import { registerBuilder, SceneParserContext } from "../../index.js";
import { IGeometry, IOffset, IOffsetCurve, IOffsetSurface, ISceneObject } from "../interfaces.js";
import { OperandArguments, type OperandArgument } from "../operand-arguments.js";
import { type NumberParam, isNumberParam, isBooleanParam, resolveParam } from "../param.js";
import { addTargetObjects, sketchLastSelection } from "../target-utils.js";

interface OffsetFunction {
  /**
   * [3D] Offsets curves along faces, written outside a sketch: a curve
   * beside `edges` at `distance`, measured straight through space, lying on
   * the faces given in `{ on }` — a line set back from an edge of a body, the
   * inner boundary of a band along a rim, a curve beside a projected curve.
   *
   * The sign picks the side. Walking along the edges standing on the
   * outside of the faces, a positive distance goes to the left, a negative
   * one to the right. Edges along the rim of the faces — one face beside
   * each — are walked the way that face's boundary runs, so a positive
   * distance goes onto the faces.
   *
   * The result holds one curve per chain of the edges, each running the same
   * way as its source, in source order: `edges()`, `start()` and `end()`
   * read it. A sketch or a curve given as the edges is hidden and stays
   * readable; the faces are read, not used up.
   * @param distance - The distance, not zero: positive for the left side, negative for the right.
   * @param edges - Curves: a selection of edges, a curve object, a sketch, or a list of those. They must lie on the faces.
   * @param options - `{ on }`: the faces the curve lies on — a face selection, a surface, a solid, or a list of those.
   */
  (distance: NumberParam, edges: ISceneObject | ISceneObject[], options: { on: ISceneObject | ISceneObject[] }): IOffsetCurve;

  /**
   * [2D] Offsets sketch geometry, written inside a `sketch(…)` callback: each
   * chain of the targets is offset on the sketch plane by `distance`, a
   * closed loop outward for a positive distance and inward for a negative
   * one, an open chain to its left or right. With no targets, offsets the
   * whole sketch, or the `select(…)` written just before it in the sketch.
   * The result is sketch geometry: mark the sources `.guide()` to keep them
   * out of the profile, chain `.close()` to cap an open offset.
   * @param distance - The offset distance (defaults to 1): positive grows a closed loop, negative shrinks it.
   * @param targets - Optional geometries to offset instead of the whole sketch — statements, projections (`project(face)`), edge accessors (`l.edge(0)`) — or edge filters (`edge().arc()`).
   */
  (distance?: NumberParam, ...targets: (IGeometry | EdgeFilterBuilder)[]): IOffset;

  /**
   * [3D] Offsets faces, written outside a sketch: a surface at `distance`
   * from the faces along their normals — out of a solid's material, or to a
   * surface's own side, for a positive distance; the other way for a
   * negative one. A distance of 0 copies the faces where they are.
   *
   * Faces of one body that share edges make one surface, their offsets
   * extended or trimmed to meet again where the faces meet at a sharp edge;
   * faces of different bodies, or that do not touch, make one surface each.
   * `faces()` and `boundaryEdges()` read the result. With no faces given,
   * the `select(…)` written just before it is used. The faces are read, not
   * used up; a selection's highlight leaves the display.
   *
   * Before, this form traced the outline of coplanar faces as edges to
   * extrude. That outline is now drawn in a sketch on the face,
   * `sketch(face, () => { offset(d, project(face).guide()) })`, the face's
   * holes, if any, projected and offset apart by `-d`.
   * @param distance - The distance: positive along the faces' normals, negative against them, 0 for a copy.
   * @param faces - Faces of solids or of surfaces (a face selection, `b.sideFaces()`), whole surfaces, whole solids, or lists of those.
   */
  (distance: NumberParam, ...faces: (ISceneObject | ISceneObject[])[]): IOffsetSurface;
}

/** The edges argument of `offset(distance, edges, { on: faces })`, as its refusals name it. */
const OFFSET_CURVE_EDGES: OperandArgument & { callee: string; name: string } = {
  callee: 'offset',
  name: 'edges',
  takes: 'curves — a selection of edges, a curve, a sketch —',
  wants: 'the curves to offset',
};

/** The faces argument of `offset(distance, ...faces)`, as its refusals name it. */
const OFFSET_SURFACE_FACES: OperandArgument & { callee: string; name: string } = {
  callee: OffsetSurface.TOOL,
  name: 'faces',
  takes: 'faces, a surface or a solid',
  wants: 'the faces to offset',
};

/**
 * Whether a value is a plain object, `{ on: faces }`: an object literal — not
 * a scene object, a list, a filter or a parameter, which are all instances
 * of classes.
 */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  // `Object.prototype` (of any realm: its own prototype is null), or none.
  return prototype === null || Object.getPrototypeOf(prototype) === null;
}

/**
 * The options object of an `offset` written outside a sketch: its trailing
 * argument when that is a plain object, else null. Its presence is what
 * makes the statement an offset curve.
 */
export function partOffsetOptions(args: readonly unknown[]): Record<string, unknown> | null {
  const last = args[args.length - 1];
  return isPlainObject(last) ? last : null;
}

/**
 * The arguments of `offset(distance, edges, { on: faces })` outside a
 * sketch: the distance (a number or a parameter, read now), the edges and
 * the faces, each one scene object or a non-empty list. An options object
 * with any key but `on`, or without it, a distance that is not a number, a
 * count other than three, an empty list or an item that is not a scene
 * object is refused. A zero distance is the curve's own refusal, when it
 * builds.
 */
export function partOffsetCurveArgs(args: readonly unknown[]): { distance: number; edges: SceneObject[]; on: SceneObject[] } {
  const options = partOffsetOptions(args);
  const keys = options ? Object.keys(options) : [];
  if (!options || keys.length !== 1 || keys[0] !== 'on') {
    throw new Error("offset: the only option is { on: faces }.");
  }
  if (args.length < 3) {
    throw new Error("offset: an offset curve needs a distance and the edges before { on }: offset(distance, edges, { on: faces }).");
  }
  if (args.length > 3) {
    throw new Error(`offset: an offset curve takes one edges argument, got ${args.length - 2}: put several objects in one list, as in offset(2, [a, b], { on: faces }).`);
  }
  const [distance, edges] = args;
  if (!isNumberParam(distance)) {
    throw new Error(`offset: the distance must be a number; got ${OperandArguments.describe(distance)}.`);
  }
  const listed = OperandArguments.list(edges, OFFSET_CURVE_EDGES);
  const on: unknown[] = Array.isArray(options.on) ? options.on : [options.on];
  if (on.length === 0 || on.some(item => !(item instanceof SceneObject))) {
    throw new Error("offset: { on } needs the faces the curve lies on.");
  }
  return { distance: resolveParam(distance), edges: listed, on: on as SceneObject[] };
}

/**
 * The arguments of `offset(distance, ...faces)` outside a sketch without
 * `{ on }`: the distance (a number or a parameter, read now) and the faces,
 * each argument one scene object or a non-empty list of them. Given no
 * faces, the `select(…)` written just before the call is the faces, as a
 * 3D operation takes it; with none, the call is refused. A distance that is
 * not a number, an empty list or an item that is not a scene object is
 * refused. Whether the faces are faces at all is the surface's to say, when
 * it builds.
 */
export function partOffsetSurfaceArgs(
  args: readonly unknown[],
  context: Pick<SceneParserContext, 'getLastSelection'>,
): { distance: number; faces: SceneObject[] } {
  const [distance, ...rest] = args;
  if (!isNumberParam(distance)) {
    throw new Error(`offset: the distance must be a number; got ${OperandArguments.describe(distance)}.`);
  }
  const faces = rest.flatMap(arg => OperandArguments.list(arg, OFFSET_SURFACE_FACES));
  if (faces.length === 0) {
    const lastSelection = context.getLastSelection();
    if (!lastSelection) {
      throw new Error("offset: outside a sketch, give the faces to offset.");
    }
    faces.push(lastSelection);
  }
  return { distance: resolveParam(distance), faces };
}

/** The distance an offset's first argument gives (1 when it is left out), and the removeOriginal flag it no longer takes. */
function offsetDistance(args: unknown[]): number {
  const distance = isNumberParam(args[0]) ? resolveParam(args[0] as NumberParam) : 1;
  if (args.some(a => isBooleanParam(a))) {
    throw new Error("offset() no longer takes a removeOriginal flag — mark the sources .guide() instead");
  }
  return distance;
}

/** The arguments an offset outline takes as targets: scene objects and edge filters. */
function outlineTargets(args: unknown[]): EdgeTargetArg[] {
  return args.filter(
    (a): a is EdgeTargetArg => a instanceof SceneObject || a instanceof FilterBuilderBase,
  );
}

/**
 * Inside a sketch: the sketch tool, offsetting its targets or, given none,
 * the whole sketch (null targets) or its last selection, added after them.
 */
function sketchOffset(context: SceneParserContext, args: unknown[], activeSketch: Sketch): Offset {
  const distance = offsetDistance(args);
  let targets = outlineTargets(args);
  if (targets.length === 0) {
    targets = sketchLastSelection(context, activeSketch);
  }
  addTargetObjects(targets, context);
  const off = new Offset(distance, targets.length > 0 ? targets : null);
  context.addSceneObject(off);
  return off;
}

function build(context: SceneParserContext): OffsetFunction {
  return function offset(...args: any[]) {
    const activeSketch = context.getActiveSketch();
    if (activeSketch) {
      return sketchOffset(context, args, activeSketch);
    }
    if (partOffsetOptions(args)) {
      const { distance, edges, on } = partOffsetCurveArgs(args);
      return OperandArguments.addTool(context, [...edges, ...on], () => new OffsetCurve(distance, edges, on));
    }
    const { distance, faces } = partOffsetSurfaceArgs(args, context);
    return OperandArguments.addTool(context, faces, () => new OffsetSurface(distance, faces));
  } as OffsetFunction;
}

export default registerBuilder(build);
