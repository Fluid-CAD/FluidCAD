import { describe, expect, it } from 'vitest';
import {
  convertPlacement, editableDimensions, moveSpanEnd, PLACEMENT_DIMENSIONS, resizeSpan,
  type FlangePlacementKind, type FlangeSpan,
} from '../src/interactive/create-feature/flange-placement';

// How much of its edge a flange takes is said five ways — Full, Centred,
// From start, From end, From both ends. These are the sums behind the Width
// select and the handles on the model: the same span said in another
// placement, one end moved, the width changed — each as the values of the
// fields that placement has, with where they put the flange.

/** A 100 edge, the flange 25 in from its start and 15 from its end. */
const SPAN: FlangeSpan = { edgeLength: 100, spanStart: 25, spanLength: 60 };
/** The whole edge. */
const FULL: FlangeSpan = { edgeLength: 100, spanStart: 0, spanLength: 100 };
const span = (spanStart: number, spanLength: number): FlangeSpan => ({ edgeLength: 100, spanStart, spanLength });

describe('the fields of each placement', () => {
  it('tells each placement by its own dimensions, which are the ones edited on the model', () => {
    expect(PLACEMENT_DIMENSIONS).toEqual({
      full: [], centred: ['width'], start: ['width', 'start'], end: ['width', 'end'], both: ['start', 'end'],
    });
    expect(editableDimensions('full')).toEqual({ start: false, width: false, end: false });
    expect(editableDimensions('centred')).toEqual({ start: false, width: true, end: false });
    expect(editableDimensions('start')).toEqual({ start: true, width: true, end: false });
    expect(editableDimensions('end')).toEqual({ start: false, width: true, end: true });
    expect(editableDimensions('both')).toEqual({ start: true, width: false, end: true });
  });
});

describe('switching placement', () => {
  it('says the same span in the placement switched to', () => {
    expect(convertPlacement('start', SPAN)).toEqual({ kind: 'start', dimensions: { width: 60, start: 25 }, span: SPAN });
    expect(convertPlacement('end', SPAN)).toEqual({ kind: 'end', dimensions: { width: 60, end: 15 }, span: SPAN });
    expect(convertPlacement('both', SPAN)).toEqual({ kind: 'both', dimensions: { start: 25, end: 15 }, span: SPAN });
    expect(convertPlacement('full', SPAN)).toEqual({ kind: 'full', dimensions: {}, span: SPAN });
  });

  it('keeps the width for Centred, which moves a span off the middle onto it', () => {
    expect(convertPlacement('centred', SPAN)).toEqual({ kind: 'centred', dimensions: { width: 60 }, span: span(20, 60) });
    // A span already about the middle stays where it is.
    expect(convertPlacement('centred', span(30, 40)).span).toEqual(span(30, 40));
  });

  it('starts from the whole edge when the placement was Full: the width the edge\'s length, the distances zero', () => {
    expect(convertPlacement('centred', FULL).dimensions).toEqual({ width: 100 });
    expect(convertPlacement('start', FULL).dimensions).toEqual({ width: 100, start: 0 });
    expect(convertPlacement('end', FULL).dimensions).toEqual({ width: 100, end: 0 });
    expect(convertPlacement('both', FULL).dimensions).toEqual({ start: 0, end: 0 });
  });

  it('goes round every placement and comes back to the same span, Centred apart', () => {
    let at = SPAN;
    for (const kind of ['start', 'both', 'end', 'full', 'both'] as FlangePlacementKind[]) {
      at = convertPlacement(kind, at).span;
    }
    expect(at).toEqual(SPAN);
  });
});

describe('moving one end', () => {
  it('writes the matching distance for From both ends, the other end staying', () => {
    expect(moveSpanEnd('both', SPAN, 'start', 40)).toEqual({ kind: 'both', dimensions: { start: 40 }, span: span(40, 45) });
    expect(moveSpanEnd('both', SPAN, 'end', 5)).toEqual({ kind: 'both', dimensions: { end: 5 }, span: span(25, 70) });
  });

  it('writes the offset and the width for the start of From start, the width alone for its end', () => {
    expect(moveSpanEnd('start', SPAN, 'start', 40)).toEqual({ kind: 'start', dimensions: { start: 40, width: 45 }, span: span(40, 45) });
    expect(moveSpanEnd('start', SPAN, 'end', 5)).toEqual({ kind: 'start', dimensions: { width: 70 }, span: span(25, 70) });
  });

  it('mirrors that for From end', () => {
    expect(moveSpanEnd('end', SPAN, 'end', 5)).toEqual({ kind: 'end', dimensions: { end: 5, width: 70 }, span: span(25, 70) });
    expect(moveSpanEnd('end', SPAN, 'start', 40)).toEqual({ kind: 'end', dimensions: { width: 45 }, span: span(40, 45) });
  });

  it('changes the width of Centred about the middle, the moved end giving it', () => {
    expect(moveSpanEnd('centred', span(20, 60), 'start', 30)).toEqual({ kind: 'centred', dimensions: { width: 40 }, span: span(30, 40) });
    expect(moveSpanEnd('centred', span(20, 60), 'end', 10)).toEqual({ kind: 'centred', dimensions: { width: 80 }, span: span(10, 80) });
  });

  it('turns Full into From both ends, the other distance zero', () => {
    expect(moveSpanEnd('full', FULL, 'start', 12)).toEqual({ kind: 'both', dimensions: { start: 12, end: 0 }, span: span(12, 88) });
    expect(moveSpanEnd('full', FULL, 'end', 12)).toEqual({ kind: 'both', dimensions: { start: 0, end: 12 }, span: span(0, 88) });
  });

  it('never puts an end past the end of the edge', () => {
    expect(moveSpanEnd('both', SPAN, 'start', -8).dimensions).toEqual({ start: 0 });
  });
});

describe('changing the width', () => {
  it('keeps the middle for Centred, and turns Full into Centred', () => {
    expect(resizeSpan('centred', span(20, 60), 30)).toEqual({ kind: 'centred', dimensions: { width: 30 }, span: span(35, 30) });
    expect(resizeSpan('full', FULL, 30)).toEqual({ kind: 'centred', dimensions: { width: 30 }, span: span(35, 30) });
  });

  it('keeps the start for From start and the end for From end', () => {
    expect(resizeSpan('start', SPAN, 30)).toEqual({ kind: 'start', dimensions: { width: 30 }, span: span(25, 30) });
    expect(resizeSpan('end', SPAN, 30)).toEqual({ kind: 'end', dimensions: { width: 30 }, span: span(55, 30) });
  });

  it('keeps the start for From both ends, the end distance taking the change', () => {
    expect(resizeSpan('both', SPAN, 30)).toEqual({ kind: 'both', dimensions: { end: 45 }, span: span(25, 30) });
    // No wider than what the start leaves of the edge.
    expect(resizeSpan('both', SPAN, 90)).toEqual({ kind: 'both', dimensions: { end: 0 }, span: span(25, 75) });
  });
});
