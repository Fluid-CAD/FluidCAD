import { assembly, insert, mate } from 'fluidcad/core';
import { connectingRod, connectingRodCap } from './connecting-rod.part.js';
import { piston } from './piston.part.js';
import { pistonPin } from './piston-pin.part.js';
import { pistonRing } from './piston-ring.part.js';

// One piston with its rod, pin and three rings. The engine has four of them.
export const pistonAssembly = assembly('Piston assembly', () => {
  const rod = insert(connectingRod).grounded().name('Rod');
  const cap = insert(connectingRodCap).translate(0, 0, -97.673428).name('Rod cap');
  const head = insert(piston).translate(188.970989, 0, 0).name('Piston');
  const pin = insert(pistonPin).translate(-194.494654, 0, 0).name('Pin');
  const topRing = insert(pistonRing).translate(0, 0, 62.720889).name('Top ring');
  const oilRing = insert(pistonRing).translate(0, 0, 27.853339).name('Oil ring');
  const middleRing = insert(pistonRing).translate(120.996748, 0, 0).name('Middle ring');

  mate('fastened', cap.connectors.c1, rod.connectors.c3).flip();
  mate('fastened', topRing.connectors.c1, head.connectors.c3);
  mate('fastened', oilRing.connectors.c1, head.connectors.c5);
  mate('fastened', middleRing.connectors.c1, head.connectors.c4);
  mate('fastened', pin.connectors.c1, rod.connectors.c1);
  mate('revolute', head.connectors.c1, pin.connectors.c1);
  return { rod, head };
});
