import { Axis } from "../math/axis.js";
import { AxisObjectBase } from "./axis-renderable-base.js";
import type { ConnectorAxis } from "./connector-axis.js";

/**
 * An axis a pattern follows: a concrete Axis, a scene-resident axis object,
 * or a connector's Z axis ({@link ConnectorAxis}).
 */
export type AxisSource = Axis | AxisObjectBase | ConnectorAxis;

/**
 * Whether two axis sources are the same, structurally. A feature's
 * `compareTo` runs during cache-compare — before any render — when an
 * `AxisObjectBase` source may not yet have its resolved `Axis` state:
 * comparing via `getAxis()` at that point would NPE. Sources of different
 * kinds never match.
 */
export function sameAxisSource(a: AxisSource, b: AxisSource): boolean {
  if (a instanceof Axis || b instanceof Axis) {
    return a instanceof Axis && b instanceof Axis && a.equals(b);
  }
  // Two lazy sources: an axis object matches only an axis object, a
  // connector's axis only a connector's.
  if ((a instanceof AxisObjectBase) !== (b instanceof AxisObjectBase)) {
    return false;
  }
  return a.compareTo(b as AxisObjectBase);
}
