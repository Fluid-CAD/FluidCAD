// The in-memory project the prototype opens.
export const PROJECT = '/projects/demo';
export const MODEL = `${PROJECT}/bracket.part.js`;
export const FILES: Record<string, string> = {
  [`${PROJECT}/fluidcad.json`]: '{\n  "unit": "mm"\n}\n',
  [`${PROJECT}/init.js`]: "import { init } from 'fluidcad'\n\nexport default await init()\n",
  [`${PROJECT}/sizes.js`]: 'export const WIDTH = 40;\nexport const DEPTH = 24;\n',
  [MODEL]: `import { extrude, part, sketch } from 'fluidcad/core';
import { rect } from 'fluidcad/shapes';
import { WIDTH, DEPTH } from './sizes.js';

export const bracket = part('Bracket', () => {
  sketch('xy', () => {
    rect([0, 0], WIDTH, DEPTH);
  });
  const body = extrude(10);
});
`,
};
