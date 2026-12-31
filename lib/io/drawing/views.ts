import { Plane, isStandardPlane, toPlane } from "../../math/plane.js";
import type { StandardPlane } from "../../math/plane.js";
import { Point } from "../../math/point.js";
import { Vector3d } from "../../math/vector3d.js";

/** A direction in model space, as an array or as named components. */
export type ViewVector = readonly [number, number, number] | { x: number; y: number; z: number };

/**
 * A view by where the viewer looks: `direction` is the line of sight, from
 * the viewer into the model (a front view looks along `[0, 1, 0]`), and
 * `up` the model direction that points up on the drawing. `up` need not be
 * square to `direction` — its part across the line of sight is what counts
 * — and defaults to the Z axis, or to the Y axis for a view along Z.
 */
export type DrawingViewDirection = { direction: ViewVector; up?: ViewVector };

/** A view by name: one of the six standard planes (under either name), or the isometric view. */
export type DrawingViewName = StandardPlane | 'iso';

/** Anything a drawing view can be given as: a name, a direction, or the plane the model is drawn on. */
export type DrawingView = DrawingViewName | DrawingViewDirection | Plane;

/** Below this (sine of the angle) `up` runs along the line of sight and says nothing about the drawing's upright. */
const MIN_UP_SINE = 1e-9;

/**
 * The plane a drawing view is drawn on: its normal points at the viewer,
 * its X axis to the right of the drawing and its Y axis up. The origin is
 * the model's, so a drawing keeps model coordinates along the plane's axes.
 */
export class DrawingViews {
  /**
   * The isometric view: the viewer stands at (+X, −Y, +Z) and looks at the
   * origin along `[-1, 1, -1]`, Z up — the view that shows the faces of the
   * `'top'`, `'front'` and `'right'` views together, each axis foreshortened
   * alike (√⅔).
   */
  static readonly ISO: Required<DrawingViewDirection> = { direction: [-1, 1, -1], up: [0, 0, 1] };

  static isName(value: unknown): value is DrawingViewName {
    return value === 'iso' || isStandardPlane(value);
  }

  /** The plane of `view`; throws for a name that is none and for a direction that fixes no frame. */
  static plane(view: DrawingView): Plane {
    if (view instanceof Plane) {
      return view;
    }
    if (typeof view === 'string') {
      if (view === 'iso') {
        return DrawingViews.looking(DrawingViews.ISO.direction, DrawingViews.ISO.up);
      }
      if (!isStandardPlane(view)) {
        throw new Error(`Unknown drawing view ${JSON.stringify(view)}.`);
      }
      return toPlane(view);
    }
    if (!view || typeof view !== 'object' || !('direction' in view)) {
      throw new Error(`Unknown drawing view ${JSON.stringify(view)}.`);
    }
    return DrawingViews.looking(view.direction, view.up);
  }

  /** The plane seen along `direction` with `up` upright. */
  static looking(direction: ViewVector, up?: ViewVector): Plane {
    const sight = DrawingViews.vector(direction, 'direction');
    if (!(sight.length() > 0)) {
      throw new Error('A drawing view needs a direction: the one given has no length.');
    }
    const normal = sight.normalize().multiply(-1);
    const chosen = up !== undefined
      ? DrawingViews.vector(up, 'up')
      : Math.hypot(normal.x, normal.y) > MIN_UP_SINE ? Vector3d.unitZ() : Vector3d.unitY();
    // What of `up` lies across the line of sight is the drawing's Y axis.
    const across = chosen.subtract(normal.multiply(chosen.dot(normal)));
    if (!(chosen.length() > 0) || across.length() <= MIN_UP_SINE * chosen.length()) {
      throw new Error("A drawing view's up vector must not run along its direction.");
    }
    const y = across.normalize();
    return new Plane(new Point(0, 0, 0), y.cross(normal).normalize(), normal, y);
  }

  private static vector(value: ViewVector, what: string): Vector3d {
    const [x, y, z] = Array.isArray(value)
      ? value as readonly number[]
      : [(value as { x: number }).x, (value as { y: number }).y, (value as { z: number }).z];
    if (![x, y, z].every((n) => typeof n === 'number' && Number.isFinite(n))) {
      throw new Error(`A drawing view's ${what} must be three finite numbers.`);
    }
    return new Vector3d(x, y, z);
  }
}
