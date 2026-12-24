import type { Files } from '../engine.ts';

/** One case of the measurement: a project, the model it opens with, and edits of it. */
export interface PerfCase {
  name: string;
  files: Files;
  /** The edits to time, each a file with its new text for the `n`th time, and no two the same. */
  edits: Record<string, (n: number) => { path: string; content: string }>;
}

const SHARED = {
  'init.js': `import { init } from 'fluidcad'\n\nexport default await init()\n`,
  'fluidcad.json': '{ "unit": "mm" }',
};

/** A closed outline of `points`, each pinned: the statements a sketch of it has. */
const OUTLINE = `const outline = (points) => {
  const lines = points.map((point, n) => line(point, points[(n + 1) % points.length]));
  lines.forEach((each, n) => {
    coincident(each.end(), lines[(n + 1) % lines.length].start());
    fix(each.start(), points[n]);
  });
};
`;

/**
 * Projects made up for measuring, of the kinds people have. The assembly has
 * the measures of the one the desktop's numbers are of
 * (`scripts/perf/assembly-load.mjs`): 187 instances of 58 parts in 38 files,
 * two of them gears whose teeth are 760 points each.
 */
export class PerfProjects {
  static all(): PerfCase[] {
    return [PerfProjects.small(), PerfProjects.heavy(), PerfProjects.assembly()];
  }

  private static small(): PerfCase {
    const model = (height: number) => `import { circle, cut, extrude, fillet, line, part, sketch } from 'fluidcad/core';
import { coincident, fix } from 'fluidcad/constraints';

${OUTLINE}
export const bracket = part('Bracket', () => {
  sketch('xy', () => outline([[-30, -20], [30, -20], [30, 20], [-30, 20]]));
  const base = extrude(${height});
  fillet(4, base.sideEdges());
  sketch(base.endFaces(), () => {
    circle([-18, 0], 8);
    circle([18, 0], 8);
  });
  cut();
});
`;
    return {
      name: 'small',
      files: { ...SHARED, 'bracket.part.js': model(10) },
      edits: { height: (n) => ({ path: 'bracket.part.js', content: model(10 + n) }) },
    };
  }

  /** A plate with 196 rounded pegs, all one solid: nothing of its mesh is left after an edit. */
  private static heavy(): PerfCase {
    const model = (height: number) => `import { circle, extrude, fillet, line, part, sketch } from 'fluidcad/core';
import { coincident, fix } from 'fluidcad/constraints';

${OUTLINE}
export const pegs = part('Pegs', () => {
  sketch('xy', () => outline([[0, 0], [280, 0], [280, 280], [0, 280]]));
  const plate = extrude(10);
  sketch(plate.endFaces(), () => {
    for (let x = 0; x < 14; x++) {
      for (let y = 0; y < 14; y++) {
        circle([10 + 20 * x, 10 + 20 * y], 12);
      }
    }
  });
  const pegs = extrude(${height});
  fillet(3, pegs.endEdges());
});
`;
    return {
      name: 'heavy',
      files: { ...SHARED, 'pegs.part.js': model(12) },
      edits: { height: (n) => ({ path: 'pegs.part.js', content: model(12 + n) }) },
    };
  }

  private static assembly(): PerfCase {
    const bracket = (index: number, thickness: number) => `import { circle, cut, extrude, fillet, line, param, part, sketch } from 'fluidcad/core';
import { coincident, fix } from 'fluidcad/constraints';

${OUTLINE}
export const bracket${index} = part('Bracket ${index}', () => {
  const width = param('Width', ${40 + index}, 'number');
  sketch('xy', () => outline([[0, 0], [width, 0], [width, 12], [14, 12], [12, 30], [0, 30]]));
  const base = extrude(${thickness});
  fillet(2, base.sideEdges());
  sketch(base.endFaces(), () => {
    circle([6, 6], 5);
    circle([6, 22], 4);
    circle([width - 6, 6], 5);
  });
  cut();
});
`;
    const gear = `import { circle, cut, extrude, line, param, part, sketch } from 'fluidcad/core';
import { coincident, fix } from 'fluidcad/constraints';

${OUTLINE}
export const gear = part('Gear', () => {
  const radius = param('Radius', 20, 'number');
  const points = Array.from({ length: 760 }, (_, n) => {
    const angle = (2 * Math.PI * n) / 760;
    const reach = radius + 2 * Math.tanh(3 * Math.sin(20 * angle));
    return [reach * Math.cos(angle), reach * Math.sin(angle)];
  });
  sketch('xy', () => outline(points));
  const body = extrude(8);
  sketch(body.endFaces(), () => circle([0, 0], 10));
  cut();
});
`;
    const FILES = 37;
    const indices = Array.from({ length: FILES }, (_, n) => n);
    const model = (shift: number) => {
      const inserts = Array.from({ length: 185 }, (_, n) => {
        const index = n % FILES;
        // Every second time around 19 of the files have a width of their own: 56 parts of 37 files.
        const width = Math.floor(n / FILES) % 2 === 1 && index < 19 ? `, { Width: ${60 + index} }` : '';
        return `  insert(bracket${index}${width}).translate(${70 * (n % 14) + (n === 0 ? shift : 0)}, ${40 * Math.floor(n / 14)}, 0);`;
      });
      return `import { assembly, insert } from 'fluidcad/core';
import { gear } from './parts/gear.part.js';
${indices.map((index) => `import { bracket${index} } from './parts/bracket-${index}.part.js';`).join('\n')}

export const rig = assembly('Rig', () => {
${inserts.join('\n')}
  insert(gear).translate(0, -60, 0);
  insert(gear, { Radius: 26 }).translate(80, -60, 0);
});
`;
    };
    return {
      name: 'assembly',
      files: {
        ...SHARED,
        'rig.assembly.js': model(0),
        'parts/gear.part.js': gear,
        ...Object.fromEntries(indices.map((index) => [`parts/bracket-${index}.part.js`, bracket(index, 5)])),
      },
      edits: {
        'move one': (n) => ({ path: 'rig.assembly.js', content: model(-n) }),
        'change a part': (n) => ({ path: 'parts/bracket-0.part.js', content: bracket(0, 5 + n) }),
      },
    };
  }
}
