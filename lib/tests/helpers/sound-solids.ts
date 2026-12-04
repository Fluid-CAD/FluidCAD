import { expect } from "vitest";
import { getOC } from "../../oc/init.js";
import { ShapeProps } from "../../oc/props.js";
import { ShapeValidator } from "../../oc/shape-validator.js";
import type { Shape } from "../../common/shape.js";

/**
 * The material a fillet of `radius` takes off `length` of a right-angled
 * edge, or adds along an inside corner: (1 − π/4)·r² for each unit of
 * length.
 */
export const filletLoss = (radius: number, length: number) => (1 - Math.PI / 4) * radius ** 2 * length;

/**
 * Expects `shape` to be one solid a later feature can build on: sound as
 * the kernel checks it (`ShapeValidator`: valid, closed, a positive
 * volume), FORWARD — its material read from its shells, since a fillet or a
 * boolean on a reversed solid builds an inside-out result — and measuring
 * `volume` to `digits` decimals as the scene measures it.
 */
export function expectSoundSolid(shape: Shape, volume: number, digits = 0): void {
  const raw = shape.getShape();
  expect(shape.isSolid()).toBe(true);
  const validation = ShapeValidator.validate(raw);
  expect(validation.findings).toEqual([]);
  expect(validation.solids).toBe(1);
  expect(raw.Orientation()).toBe(getOC().TopAbs_Orientation.TopAbs_FORWARD);
  expect(ShapeProps.getProperties(raw).volumeMm3).toBeCloseTo(volume, digits);
}
