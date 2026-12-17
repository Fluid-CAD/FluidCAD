/** How much of its edge a flange takes, as the Width select and the statement's chains say it. */
export type FlangePlacementKind = 'full' | 'centred' | 'start' | 'end' | 'both';

/** One of the three lengths a placement is told by: the flange's width, and its distance from each end of the edge. */
export type FlangeDimension = 'width' | 'start' | 'end';

/** Where a flange lies on its edge: the edge's length, and the run the flange takes of it, measured from the edge's start. */
export type FlangeSpan = { edgeLength: number; spanStart: number; spanLength: number };

/** Values for a placement's fields; a field left out keeps what it holds. */
export type FlangeDimensions = Partial<Record<FlangeDimension, number>>;

/** A placement, the values to write into its fields, and where they put the flange. */
export type FlangePlacementChange = { kind: FlangePlacementKind; dimensions: FlangeDimensions; span: FlangeSpan };

/** The dimensions each placement is told by, which are the fields it shows and the ones edited on the model. */
export const PLACEMENT_DIMENSIONS: Record<FlangePlacementKind, readonly FlangeDimension[]> = {
  full: [],
  centred: ['width'],
  start: ['width', 'start'],
  end: ['width', 'end'],
  both: ['start', 'end'],
};

/** Which of the three dimensions `kind` edits; the others follow from them. */
export function editableDimensions(kind: FlangePlacementKind): Record<FlangeDimension, boolean> {
  const own = PLACEMENT_DIMENSIONS[kind];
  return { start: own.includes('start'), width: own.includes('width'), end: own.includes('end') };
}

/** A distance from an end of the edge never reaches past that end. */
const distance = (value: number): number => Math.max(0, value);

/** The three dimensions of a span. */
function measured(span: FlangeSpan): Record<FlangeDimension, number> {
  return {
    width: span.spanLength,
    start: distance(span.spanStart),
    end: distance(span.edgeLength - span.spanStart - span.spanLength),
  };
}

/** The span between two distances from the ends of an edge. */
function between(edgeLength: number, start: number, end: number): FlangeSpan {
  return { edgeLength, spanStart: start, spanLength: edgeLength - start - end };
}

/** The span of a width about the middle of an edge. */
function centred(edgeLength: number, width: number): FlangeSpan {
  return { edgeLength, spanStart: (edgeLength - width) / 2, spanLength: width };
}

/** `span` said in the placement `kind`: of its dimensions, those in `written` (all of them when left out). */
function said(kind: FlangePlacementKind, span: FlangeSpan, written?: readonly FlangeDimension[]): FlangePlacementChange {
  const all = measured(span);
  const dimensions: FlangeDimensions = {};
  for (const dimension of PLACEMENT_DIMENSIONS[kind]) {
    if (!written || written.includes(dimension)) {
      dimensions[dimension] = all[dimension];
    }
  }
  return { kind, dimensions, span };
}

/**
 * The values that say `span` in the placement `kind`, so that a switch of
 * placement leaves the flange where it is. Centred keeps the width alone: a
 * span off the edge's middle moves onto it.
 */
export function convertPlacement(kind: FlangePlacementKind, span: FlangeSpan): FlangePlacementChange {
  return said(kind, kind === 'centred' ? centred(span.edgeLength, span.spanLength) : span);
}

/**
 * One end of the flange moved to `fromThatEnd` from the edge's end on its
 * side, the other end staying where `span` has it — written in the fields
 * the placement has: the distance itself where it has one, the width that
 * follows where it has that. Centred cannot move one end alone: the width
 * changes about the middle. Full becomes From both ends, the other
 * distance zero.
 */
export function moveSpanEnd(
  kind: FlangePlacementKind,
  span: FlangeSpan,
  which: 'start' | 'end',
  fromThatEnd: number,
): FlangePlacementChange {
  const moved = distance(fromThatEnd);
  if (kind === 'centred') {
    return said(kind, centred(span.edgeLength, span.edgeLength - 2 * moved));
  }
  const held = measured(span);
  const next = between(span.edgeLength, which === 'start' ? moved : held.start, which === 'end' ? moved : held.end);
  // A placement that was Full has no field holding the other distance yet: both are written.
  return kind === 'full' ? said('both', next) : said(kind, next, [which, 'width']);
}

/**
 * The flange made `width` wide, keeping what the placement keeps fixed: the
 * middle for Centred, its own end for From start and From end, the start
 * for From both ends — whose end distance takes the change. Full becomes
 * Centred.
 */
export function resizeSpan(kind: FlangePlacementKind, span: FlangeSpan, width: number): FlangePlacementChange {
  const held = measured(span);
  switch (kind) {
    case 'start':
      return said(kind, { ...span, spanStart: held.start, spanLength: width }, ['width']);
    case 'end':
      return said(kind, between(span.edgeLength, span.edgeLength - held.end - width, held.end), ['width']);
    case 'both':
      return said(kind, between(span.edgeLength, held.start, distance(span.edgeLength - held.start - width)), ['end']);
    default:
      return said('centred', centred(span.edgeLength, width));
  }
}
