import { cylinder } from 'fluidcad/core';

// Not a script: its statement belongs to the script that calls it.
export const post = (n) => cylinder(n, 2 * n).new();
