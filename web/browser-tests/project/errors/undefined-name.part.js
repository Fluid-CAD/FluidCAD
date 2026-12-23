import { cylinder, part } from 'fluidcad/core';

export const broken = part('Broken', () => {
  cylinder(5, 10);
  const half = heigth / 2;
  cylinder(2, half);
});
