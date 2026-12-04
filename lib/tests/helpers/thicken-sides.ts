/**
 * A thickness of 2 along the normals, against them, and half to each side:
 * the three ways a thicken goes, each with its `index` in a table of what
 * that side builds.
 */
export const THICKEN_SIDES = [
  { side: "+2", thickness: 2, symmetric: false },
  { side: "-2", thickness: -2, symmetric: false },
  { side: "symmetric 2", thickness: 2, symmetric: true },
].map((side, index) => ({ ...side, index }));

export type ThickenSide = typeof THICKEN_SIDES[number];
