import { param } from 'fluidcad/core';

export const width = param('Width', 60);
export const holes = param('Holes', 4, 'number', { min: 2, max: 8 });
export const finish = param('Finish', 'plain', 'select', { options: ['plain', 'ribbed'] });
