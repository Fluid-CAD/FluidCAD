import { assembly, connector, insert, mate, replicate } from 'fluidcad/core';
import { crankShaft } from './crank-shaft.part.js';
import { pistonAssembly } from './piston.assembly.js';

export const engine = assembly('Four-cylinder engine', () => {
  const crank = insert(crankShaft).translate(0, 285.44472, 0).name('Crankshaft');

  // What the crank turns around, and the axis of each cylinder.
  const crankAxis = connector('crankAxis', [0, 0, 0]).rotate('x', -90);
  const cylinder1 = connector('cylinder1', [0, 156, 157.2]);
  const cylinder2 = connector('cylinder2', [0, 156 + 114, 157.2]);
  const cylinder3 = connector('cylinder3', [0, 156 + 114 * 2, 157.2]);
  const cylinder4 = connector('cylinder4', [0, 156 + 114 * 3, 157.2]);

  mate('revolute', crank.connectors.c1, crankAxis).name('crank-drive');

  // The first piston: its rod turns on the crank, its head slides in the cylinder.
  const first = insert(pistonAssembly).name('Piston');
  mate('revolute', first.parts.rod.connectors.c2, crank.connectors.c2).flip();
  mate('slider', cylinder1, first.parts.head.connectors.c2);

  // The other three, held as the first one is.
  replicate(first, [crank.connectors.c2, cylinder1], [
    [crank.connectors.c3, cylinder2],
    [crank.connectors.c4, cylinder3],
    [crank.connectors.c5, cylinder4],
  ]);
});
