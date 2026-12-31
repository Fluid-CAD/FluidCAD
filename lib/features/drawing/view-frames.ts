import { Plane } from "../../math/plane.js";
import { Point } from "../../math/point.js";
import { Vector3d } from "../../math/vector3d.js";
import { Sheets } from "../../io/drawing/index.js";
import type { DrawingViewDirection, DrawingViewName, Vec3, ViewFrame } from "../../io/drawing/index.js";
import type { SheetProjection } from "./sheet.js";

/** Where a view looks from, as `view()` takes it: a standard view's name, `'iso'`, or a direction with its upright. */
export type ViewOrientation = DrawingViewName | DrawingViewDirection;

/** The side of its parent a projected view sits on, on the paper. */
export type ViewSide = 'above' | 'below' | 'left' | 'right';

/** The names a frame is looked up under, the plain ones first. */
const NAMED: readonly DrawingViewName[] = ['front', 'back', 'top', 'bottom', 'left', 'right', 'iso'];

/** Below this a component of a frame's axis is rounding, not direction. */
const EPSILON = 1e-12;

/**
 * The frames of a drawing's views: a view's own from its orientation, a
 * turned one, and the frame of a view projected from another.
 */
export class ViewFrames {
  static readonly SIDES: readonly ViewSide[] = ['above', 'below', 'left', 'right'];

  private static named: { name: DrawingViewName; frame: ViewFrame }[] | null = null;

  /**
   * The frame of `orientation`, under its name when it is a standard view's
   * — a direction that looks as `'front'` does is the front view; throws for
   * a name that is none and a direction that fixes no frame.
   */
  static of(orientation: ViewOrientation): ViewFrame {
    const frame = Sheets.frame(orientation);
    return frame.name ? frame : ViewFrames.withName(frame);
  }

  /**
   * `frame` turned by `degrees` on the paper, counter-clockwise: the model
   * direction that was drawn to the right is drawn at that angle. The model's
   * origin stays where it is.
   */
  static turned(frame: ViewFrame, degrees: number): ViewFrame {
    if (degrees % 360 === 0) {
      return frame;
    }
    const angle = (degrees * Math.PI) / 180;
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    const mix = (a: Vec3, fa: number, b: Vec3, fb: number): Vec3 => ViewFrames.clean([
      fa * a[0] + fb * b[0], fa * a[1] + fb * b[1], fa * a[2] + fb * b[2],
    ]);
    return ViewFrames.withName({
      origin: frame.origin,
      x: mix(frame.x, cos, frame.y, -sin),
      y: mix(frame.x, sin, frame.y, cos),
      normal: frame.normal,
    });
  }

  /**
   * The side of the model a view placed on `side` of its parent shows, as
   * the side of the parent's picture the viewer stands on. Third angle: the
   * view on the right is the view from the right. First angle: it is the
   * view from the left, drawn on the far side.
   */
  static shown(side: ViewSide, projection: SheetProjection): ViewSide {
    if (projection === 'third') {
      return side;
    }
    return ({ above: 'below', below: 'above', left: 'right', right: 'left' } as const)[side];
  }

  /**
   * The frame of the view of the model from `from` — a side of the parent's
   * picture: the parent's frame folded over the edge between the two, so
   * the axis they share is drawn the same way in both and the two views
   * line up along it.
   */
  static seenFrom(parent: ViewFrame, from: ViewSide): ViewFrame {
    const { x, y, normal } = parent;
    const flip = (v: Vec3): Vec3 => ViewFrames.clean([-v[0], -v[1], -v[2]]);
    const frame: Omit<ViewFrame, 'name' | 'origin'> = from === 'right' ? { x: flip(normal), y, normal: x }
      : from === 'left' ? { x: normal, y, normal: flip(x) }
      : from === 'above' ? { x, y: flip(normal), normal: y }
      : { x, y: normal, normal: flip(y) };
    return ViewFrames.withName({ origin: parent.origin, ...frame });
  }

  /** The plane `DrawingExport.fromView` draws the frame's view on. */
  static plane(frame: ViewFrame): Plane {
    const vector = (v: Vec3) => new Vector3d(v[0], v[1], v[2]);
    return new Plane(new Point(frame.origin[0], frame.origin[1], frame.origin[2]), vector(frame.x), vector(frame.normal), vector(frame.y));
  }

  /** `frame` under the name of the standard view it is, when it is one. */
  static withName(frame: Omit<ViewFrame, 'name'>): ViewFrame {
    ViewFrames.named ??= NAMED.map((name) => ({ name, frame: Sheets.frame(name) }));
    const same = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 1e-9;
    const known = ViewFrames.named.find((entry) =>
      same(entry.frame.x, frame.x) && same(entry.frame.y, frame.y) && same(entry.frame.normal, frame.normal) && same(entry.frame.origin, frame.origin));
    const { origin, x, y, normal } = frame;
    return known ? { name: known.name, origin, x, y, normal } : { origin, x, y, normal };
  }

  /** A direction without the rounding a turn leaves: a quarter turn of an axis is an axis. */
  private static clean(v: Vec3): Vec3 {
    const one = (n: number) => (Math.abs(n) < EPSILON ? 0 : Math.abs(Math.abs(n) - 1) < EPSILON ? Math.sign(n) : n);
    return [one(v[0]), one(v[1]), one(v[2])];
  }
}
