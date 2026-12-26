import { cylinder, part } from 'fluidcad/core';
import { tooThick } from './thrower.js';

export const broken = part('Broken', () => {
  cylinder(tooThick(5), 10);
});
