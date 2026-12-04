// @screenshot hideGrid
import { sketch, extrude, line, plane, select, bridge, curve } from 'fluidcad/core';
import { rect } from 'fluidcad/shapes';
import { edge } from 'fluidcad/filters';

// A block 40 × 20, 10 tall.
sketch('xy', () => {
  rect([0, 0], 40, 20);
});
const block = extrude(10);

// A line in the air beside the block, at the height of its top. The sketch
// returns it so a statement after the sketch can read its ends.
const tail = sketch(plane('xy', 10), () => {
  const l = line([60, 10], [80, 10]);
  return { l };
});

// An edge of the model: the top edge along the front of the block.
const rim = select(edge().onPlane('xy', 10).onPlane('xz'));

// A bridge from the end of that edge to the start of the line.
const br = bridge(rim.end(), tail.geometries.l.start());

// The edge, the bridge and the line as one curve, in the order it is
// walked: it starts at the free end of the edge and ends at the far end of
// the line. The pieces are copied, not changed: the block keeps its edge,
// and the bridge and the sketch hide, as when any tool uses them.
// highlight-next-line
const path = curve(rim, br, tail);
