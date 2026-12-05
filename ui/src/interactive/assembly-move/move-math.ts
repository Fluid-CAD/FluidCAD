import { Plane, type Ray, Vector3 } from 'three';
import { formatLength, type LengthUnit } from '../../units/units';

/** A world axis by index: 0 X, 1 Y, 2 Z. */
export type MoveAxis = 0 | 1 | 2;

/** Per-axis source texts of a `.translate()` call (null: not readable as text). */
export type AxisTexts = { x: string | null; y: string | null; z: string | null };

/**
 * What the moved point landed on: a vertex, in line with one along the
 * locked axis, a face, or nothing (the view plane, or the axis line).
 */
export type MoveSnap = 'vertex' | 'aligned' | 'face' | 'free';

const AXIS_LETTERS = ['X', 'Y', 'Z'] as const;

/**
 * Below this |sin| between the cursor ray and a locked axis the two are taken
 * as parallel: looking straight down the axis, the cursor no longer says
 * where along it the point is.
 */
const PARALLEL_SIN = 1e-3;

export function axisLetter(axis: MoveAxis): 'X' | 'Y' | 'Z' {
  return AXIS_LETTERS[axis];
}

export function axisVector(axis: MoveAxis): Vector3 {
  return new Vector3().setComponent(axis, 1);
}

/** `point` moved onto the line through `origin` along the world axis: only that coordinate is kept. */
export function projectOntoAxis(point: Vector3, origin: Vector3, axis: MoveAxis): Vector3 {
  return origin.clone().setComponent(axis, point.getComponent(axis));
}

/**
 * The point of the line through `origin` along the world axis nearest the
 * cursor ray, or null when the ray runs along the axis (no reading) or the
 * nearest point lies behind the camera.
 */
export function closestPointOnAxisToRay(origin: Vector3, axis: MoveAxis, ray: Ray): Vector3 | null {
  const u = axisVector(axis);
  const v = ray.direction.clone().normalize();
  const w0 = origin.clone().sub(ray.origin);
  const b = u.dot(v);
  const denominator = 1 - b * b;
  if (denominator < PARALLEL_SIN * PARALLEL_SIN) {
    return null;
  }
  const d = u.dot(w0);
  const e = v.dot(w0);
  // Line parameter s along the axis, ray parameter t along the view.
  const s = (b * e - d) / denominator;
  const t = (e - b * d) / denominator;
  if (t < 0) {
    return null;
  }
  return origin.clone().addScaledVector(u, s);
}

/**
 * Where the cursor ray meets the plane through `point` square to the view —
 * the free-drag plane, so a point with nothing under it moves the way a
 * dragged part does. Null when the ray runs along the plane.
 */
export function pointOnViewPlane(ray: Ray, point: Vector3, viewDirection: Vector3): Vector3 | null {
  const normal = viewDirection.clone().normalize().negate();
  const plane = new Plane().setFromNormalAndCoplanarPoint(normal, point);
  return ray.intersectPlane(plane, new Vector3());
}

/** Which coordinates a move changes: the others keep their source text. */
export function touchedAxes(delta: Vector3, tolerance: number): [boolean, boolean, boolean] {
  return [
    Math.abs(delta.x) > tolerance,
    Math.abs(delta.y) > tolerance,
    Math.abs(delta.z) > tolerance,
  ];
}

/**
 * The `.translate()` texts a commit sends back: the existing text of every
 * coordinate the move left alone (`.translate(w, 0, h)` moved along X keeps
 * `0` and `h`), null where the new number goes. Undefined when no text
 * survives — the write then takes the numbers alone.
 */
export function echoedTexts(
  existing: AxisTexts | null | undefined,
  touched: [boolean, boolean, boolean],
): [string | null, string | null, string | null] | undefined {
  if (!existing) {
    return undefined;
  }
  const texts: [string | null, string | null, string | null] = [
    touched[0] ? null : existing.x,
    touched[1] ? null : existing.y,
    touched[2] ? null : existing.z,
  ];
  return texts.some(text => text !== null) ? texts : undefined;
}

const SNAP_WORDS: Record<MoveSnap, string> = {
  vertex: ' · onto a vertex',
  aligned: ' · in line with a vertex',
  face: ' · on a face',
  free: '',
};

/** The pill's value while a part moves: `Δ 10, 0, -5 mm · onto a vertex`. */
export function moveReadoutText(delta: Vector3, unit: LengthUnit, snap: MoveSnap): string {
  const coordinates = [delta.x, delta.y, delta.z].map(value => formatLength(value, unit, { suffix: false }));
  return `Δ ${coordinates.join(', ')} ${unit}${SNAP_WORDS[snap]}`;
}
