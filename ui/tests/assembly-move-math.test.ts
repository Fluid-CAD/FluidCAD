import { describe, expect, it } from 'vitest';
import { Ray, Vector3 } from 'three';
import {
  closestPointOnAxisToRay,
  echoedTexts,
  moveReadoutText,
  pointOnViewPlane,
  projectOntoAxis,
  touchedAxes,
} from '../src/interactive/assembly-move/move-math';

describe('assembly move math', () => {
  it('projects a point onto the world axis through an origin', () => {
    const origin = new Vector3(1, 2, 3);
    expect(projectOntoAxis(new Vector3(9, 8, 7), origin, 0).toArray()).toEqual([9, 2, 3]);
    expect(projectOntoAxis(new Vector3(9, 8, 7), origin, 1).toArray()).toEqual([1, 8, 3]);
    expect(projectOntoAxis(new Vector3(9, 8, 7), origin, 2).toArray()).toEqual([1, 2, 7]);
  });

  it('reads the axis point nearest the cursor ray, and nothing looking down the axis', () => {
    const origin = new Vector3(0, 1, 0);
    // Looking down -Z at x = 5: the X axis through (0, 1, 0) is crossed at x = 5.
    const ray = new Ray(new Vector3(5, 0, 10), new Vector3(0, 0, -1));
    expect(closestPointOnAxisToRay(origin, 0, ray)?.toArray()).toEqual([5, 1, 0]);
    // Straight down the Z axis: no reading.
    expect(closestPointOnAxisToRay(origin, 2, ray)).toBeNull();
    // The nearest point behind the camera is no reading either.
    const away = new Ray(new Vector3(5, 0, -10), new Vector3(0, 0, -1));
    expect(closestPointOnAxisToRay(origin, 0, away)).toBeNull();
  });

  it('meets the plane through a point square to the view', () => {
    const ray = new Ray(new Vector3(3, 4, 10), new Vector3(0, 0, -1));
    const point = pointOnViewPlane(ray, new Vector3(0, 0, 2), new Vector3(0, 0, -1));
    expect(point?.toArray()).toEqual([3, 4, 2]);
  });

  it('echoes the source text of every coordinate the move left alone', () => {
    const texts = { x: 'w', y: '0', z: 'h + 2' };
    const touched = touchedAxes(new Vector3(5, 1e-9, 0), 1e-6);
    expect(touched).toEqual([true, false, false]);
    expect(echoedTexts(texts, touched)).toEqual([null, '0', 'h + 2']);
    // Every coordinate moved, or nothing readable: the numbers alone.
    expect(echoedTexts(texts, [true, true, true])).toBeUndefined();
    expect(echoedTexts(null, [true, false, false])).toBeUndefined();
    expect(echoedTexts({ x: null, y: null, z: 'h' }, [false, false, true])).toBeUndefined();
  });

  it('words the offset and what the point landed on', () => {
    expect(moveReadoutText(new Vector3(8, 0, -2.5), 'mm', 'vertex')).toBe('Δ 8.00, 0.00, -2.50 mm · onto a vertex');
    expect(moveReadoutText(new Vector3(1, 0, 0), 'mm', 'aligned')).toContain('in line with a vertex');
    expect(moveReadoutText(new Vector3(1, 0, 0), 'mm', 'face')).toContain('on a face');
    expect(moveReadoutText(new Vector3(-0.0001, 0, 0), 'mm', 'free')).toBe('Δ 0.00, 0.00, 0.00 mm');
  });
});
