import { cylinder, part } from 'fluidcad/core';
import { tooThin } from './thrower.js';

export const thin = part('Thin', () => {
  cylinder(tooThin(1), 10);
});
