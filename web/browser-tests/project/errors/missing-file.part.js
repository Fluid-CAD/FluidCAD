import { cylinder, part } from 'fluidcad/core';
import { size } from './nowhere.js';

export const broken = part('Broken', () => {
  cylinder(size, 10);
});
