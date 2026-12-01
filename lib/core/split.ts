import { registerBuilder, SceneParserContext } from "../index.js";
import { SceneObject } from "../common/scene-object.js";
import { isPlaneLike, PlaneLike } from "../math/plane.js";
import { GeometrySceneObject } from "../features/2d/geometry.js";
import { CutterFromSketchEdge } from "../features/cutter-from-sketch-edge.js";
import { SplitCutSource, type SplitCut } from "../features/split-cutter.js";
import { resolvePlane } from "../helpers/resolve.js";
import { materializePartArgs } from "../features/part-args.js";
import { Split, SPLIT_KEEP_VALUES } from "../features/split.js";
import type { SplitOptions } from "../features/split.js";
import { ICurveResult, IGeometry, IPlane, ISceneObject, ISplit, ISurfaceResult } from "./interfaces.js";

export type { SplitOptions, SplitKeep, SplitSide } from "../features/split.js";

interface SplitFunction {
  /**
   * Splits surfaces with another surface, or trims them along a curve that
   * lies on them: each surface the cut divides becomes the pieces on either
   * side, each a surface of its own. The cut must run from rim to rim, or
   * close on itself inside the surface; one that stops short leaves the
   * surface as it is (and when nothing is divided the statement warns).
   * Surfaces only: name them as targets — a solid is refused.
   *
   *     split(other, s);                               // s is cut where `other` crosses it
   *     split(other, { keep: 'back' }, s);             // and the back side kept
   *     const pc = project(sk, s);
   *     split(pc, { keep: 'front' }, s);               // trim s along the projected curve
   *     split(ic, s);                                  // an intersection curve works the same way
   *
   * A cutting surface stays in the scene (the usual next step is to trim it
   * the other way); a curve leaves the screen and stays readable. To cut
   * with a finite flat surface, pass the surface object: a selection of
   * planar faces on one plane means that whole plane.
   *
   * @param cut - A surface (an object that built one, or a selection of faces not all flat on one plane), or a curve lying on the targets (a projected or intersection curve, an edge selection).
   * @param targets - The surfaces to cut.
   */
  (cut: ISurfaceResult | ICurveResult, ...targets: ISceneObject[]): ISplit;
  /**
   * Splits surfaces with another surface, or along a curve on them, with
   * options. `front` is the side a cutting surface's normals point to; for
   * a curve, to the right of the curve travelled the way it runs, seen from
   * the surface's outer side (tangent × the surface's normal) — for a
   * closed curve drawn counter-clockwise on a surface facing you, the
   * outside.
   * @param cut - A surface, or a curve lying on the targets.
   * @param options - `keep` (`'both'`, `'front'`, `'back'`).
   * @param targets - The surfaces to cut.
   */
  (cut: ISurfaceResult | ICurveResult, options: SplitOptions, ...targets: ISceneObject[]): ISplit;
  /**
   * Splits solids and surfaces with a plane: every body the plane crosses
   * becomes the pieces on either side, each a body of its own — a solid's
   * with a flat cap on the plane. Without targets every solid in scope is a
   * candidate (a surface is split only when named); a body the plane misses
   * is left as it is.
   *
   *     split('xz');                                   // every solid, at the XZ plane
   *     split(p, boss);                                // one body, at a plane() statement
   *     split(select(face().onPlane('xy', 30)));       // at a planar face
   *     split('yz', { keep: 'front' }, body);          // keep the normal side only
   *     split(plane('xy', 12));                        // 12 above XY
   *     split('xz', s);                                // a surface: two surfaces
   *
   * `keep` drops the pieces on one side — `front` is the side the plane
   * normal points to. To cut away from a plane, offset the plane itself
   * (`plane('xy', 12)`, `plane(select(face()…), -8)`).
   *
   * @param plane - An origin plane (`'xy'`, `'xz'`, `'yz'`), a `plane()` statement, or a planar face selection.
   * @param targets - The solids and surfaces to split; none for every solid in scope.
   */
  (plane: PlaneLike | IPlane | ISceneObject, ...targets: ISceneObject[]): ISplit;
  /**
   * Splits solids and surfaces with a plane, with options.
   * @param plane - An origin plane (`'xy'`, `'xz'`, `'yz'`), a `plane()` statement, or a planar face selection.
   * @param options - `keep` (`'both'`, `'front'`, `'back'`).
   * @param targets - The solids and surfaces to split; none for every solid in scope.
   */
  (plane: PlaneLike | IPlane | ISceneObject, options: SplitOptions, ...targets: ISceneObject[]): ISplit;
  /**
   * Splits solids and surfaces along a sketched edge, as if the edge were
   * extruded out of its sketch both ways. A straight line seeds the infinite
   * plane that contains it and stands normal to its sketch; any other edge —
   * an arc, a circle, an ellipse, an elliptical arc, a spline — sweeps a
   * curved surface that cuts the bodies it passes through (a curve that
   * stops inside a body does not split it). The sketch is consumed for
   * display like an extrude's profile (the timeline eye shows it again); the
   * edge stays readable, so a construction edge is the usual seed.
   *
   *     let seed;
   *     sketch('xy', () => { seed = line([0, -50], [0, 50]).guide(); … });
   *     extrude(20);
   *     split(seed);                                   // at the plane the line sweeps
   *     sketch('xy', () => { seed = arc([-50, 0], [50, 0], [0, 30]).guide(); … });
   *     split(seed, { keep: 'back' });                 // along the arc's curved surface
   *     split(seed, { keep: 'front' }, s);             // trim a surface along the arc's sweep
   *
   * @param edge - A `line()`, `arc()`, `circle()`, `ellipse()`, `eArc()` or spline of a sketch.
   * @param targets - The solids and surfaces to split; none for every solid in scope.
   */
  (edge: IGeometry, ...targets: ISceneObject[]): ISplit;
  /**
   * Splits solids and surfaces along a sketched edge, with options. `front`
   * is the side to the right of the edge when travelling it from the
   * sketch's front (edge tangent × sketch normal) — for a circle drawn
   * counter-clockwise, the outside.
   * @param edge - A `line()`, `arc()`, `circle()`, `ellipse()`, `eArc()` or spline of a sketch.
   * @param options - `keep` (`'both'`, `'front'`, `'back'`).
   * @param targets - The solids and surfaces to split; none for every solid in scope.
   */
  (edge: IGeometry, options: SplitOptions, ...targets: ISceneObject[]): ISplit;
}

function isOptionsBag(value: unknown): value is SplitOptions {
  return value !== null && typeof value === 'object' && !Array.isArray(value) && !(value instanceof SceneObject);
}

function validateOptions(options: unknown): SplitOptions {
  if (options === undefined) {
    return {};
  }
  if (!isOptionsBag(options)) {
    throw new Error(`split(): the options are an object { keep? } (got ${options === null ? 'null' : typeof options}).`);
  }
  const { keep } = options as SplitOptions;
  if (keep !== undefined && !SPLIT_KEEP_VALUES.includes(keep)) {
    throw new Error(`split(): keep must be 'both', 'front' or 'back' (got ${JSON.stringify(keep)}).`);
  }
  for (const key of Object.keys(options)) {
    if (key !== 'keep') {
      throw new Error(
        key === 'offset'
          ? "split(): there is no offset option — offset the plane itself: split(plane('xy', 12)) or split(plane(face, -8))."
          : `split(): unknown option '${key}' — the options are { keep? }.`,
      );
    }
  }
  return keep !== undefined ? { keep } : {};
}

/**
 * The cut a split's first argument names. A sketched edge seeds what it
 * would sweep out of its sketch — a line its plane, a curve its sheet; an
 * origin plane or a `plane()` statement is that plane, read the way
 * `mirror(plane, …)` reads one. Any other scene object — a surface, a
 * curve, a selection — is taken as it is: what it stands for (a planar face
 * selection's plane, a surface, a curve) shows only once it is built, so
 * the split decides there (`SplitCutSource`).
 */
function resolveCutter(arg: unknown, context: SceneParserContext): SplitCut {
  if (arg instanceof GeometrySceneObject) {
    const cutter = new CutterFromSketchEdge(arg);
    cutter.markInternal();
    context.addSceneObject(cutter);
    return cutter;
  }
  if (isPlaneLike(arg)) {
    return resolvePlane(arg, context);
  }
  if (arg instanceof SceneObject) {
    context.addSceneObject(arg);
    return arg;
  }
  throw new Error(SplitCutSource.NOT_A_CUT);
}

function build(context: SceneParserContext): SplitFunction {
  return function split(...args: unknown[]): ISplit {
    if (context.getActiveSketch()) {
      throw new Error("split() is a 3D operation and cannot be used inside a sketch. Close the sketch first, then split the solid.");
    }
    if (args.length === 0) {
      throw new Error("split() takes the cut first — a plane ('xy', a plane() statement, a planar face), a sketched edge, a surface or a curve.");
    }

    const cutter = resolveCutter(args[0], context);

    let options: SplitOptions = {};
    let rest = args.slice(1);
    if (rest.length > 0 && isOptionsBag(rest[0])) {
      options = validateOptions(rest[0]);
      rest = rest.slice(1);
    }

    const targets = materializePartArgs(rest) as unknown[];
    for (let i = 0; i < targets.length; i++) {
      if (!(targets[i] instanceof SceneObject)) {
        throw new Error(`split(): target ${i + 1} is not a feature (got ${typeof targets[i]}).`);
      }
    }

    const feature = new Split(cutter, targets.length > 0 ? targets as SceneObject[] : null, options);
    context.addSceneObject(feature);
    return feature;
  } as SplitFunction;
}

export default registerBuilder<SplitFunction>(build);
