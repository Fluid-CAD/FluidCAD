import { describe, expect, it } from 'vitest';
import type { AngularFrame, RadialFrame, SpanFrame } from '../../lib/drafting/dimension-label';
import { placedDimension, readingSide } from '../../lib/drafting/dimension-label';
import { RadialDimensions } from '../../lib/drafting/radial-dimension';
import type { DimensionStyle } from '../../lib/dist/io/drawing/sheet-style';
import { SheetLabels } from '../src/interactive/sheet-view/sheet-labels';
import { SheetOverlay } from '../src/interactive/sheet-view/sheet-overlay';

// The page's half of `.labelAt(u, v)`: where a value's text is for a
// placement, and the placement that puts it under the cursor — each way
// round, in the three frames.

const ISO: DimensionStyle = {
  textHeight: 3.5, arrowLength: 3, arrowWidth: 0.8, extensionGap: 1, extensionOvershoot: 2, textGap: 1, offset: 10, spacing: 8,
  text: 'aligned', decimalSeparator: ',', centerlineOvershoot: 3, centerMarkSize: 1.5, leaderLanding: 4,
};
const UPRIGHT: DimensionStyle = { ...ISO, text: 'horizontal' };
const SPAN: SpanFrame = { type: 'span', from: [100, 50], to: [180, 50], toAnchor: [180, 50], arrows: 'both' };
const UPRIGHT_SPAN: SpanFrame = { type: 'span', from: [60, 40], to: [60, 90], toAnchor: [60, 90], arrows: 'both' };
const CIRCLE: RadialFrame = { type: 'radial', center: [200, 120], radius: 12, diameter: true };
const ANGLE: AngularFrame = { type: 'angular', at: [58, 12], startAngle: (3 * Math.PI) / 4, sweep: Math.PI / 4 };

const near = (a: readonly number[], b: readonly number[], digits = 9) => {
  expect(a[0]).toBeCloseTo(b[0], digits);
  expect(a[1]).toBeCloseTo(b[1], digits);
};

describe('SheetLabels', () => {
  it('sets a span\'s value one clearance off its line on the reading side, and back', () => {
    // Above a level line; to the left of an upright one.
    near(SheetLabels.centerOf(SPAN, [10, 20], ISO)!, [150, 50 + 20 + 1 + 1.75]);
    near(SheetLabels.centerOf(SPAN, [10, -20], ISO)!, [150, 50 - 20 + 1 + 1.75]);
    near(SheetLabels.centerOf(UPRIGHT_SPAN, [0, 15], ISO)!, [60 - 15 - 2.75, 65]);
    for (const frame of [SPAN, UPRIGHT_SPAN]) {
      for (const coords of [[10, 20], [-55, -30], [0, 0]] as [number, number][]) {
        near(SheetLabels.coordsForCenter(frame, SheetLabels.centerOf(frame, coords, ISO)!, ISO), coords);
      }
    }
    // A value set upright sits in a break of its line: where it attaches.
    near(SheetLabels.centerOf(SPAN, [10, 20], UPRIGHT)!, [150, 70]);
    near(SheetLabels.coordsForCenter(SPAN, [150, 70], UPRIGHT), [10, 20]);
  });

  it('sets a radial value on the side of its leader it is read from, which the sketcher\'s inverse does not', () => {
    // A leader to the right and up: the value above it. To the left and up: still above, which is the leader's clockwise side.
    for (const coords of [[20, 20], [-20, 20], [-20, -20], [20, -20], [30, 2], [-25, 6]] as [number, number][]) {
      const placed = placedDimension(CIRCLE, coords)!;
      const n: [number, number] = [-placed.along[1], placed.along[0]];
      const side = readingSide(n);
      const center = SheetLabels.centerOf(CIRCLE, coords, ISO)!;
      near(center, [placed.attach[0] + n[0] * side * 2.75, placed.attach[1] + n[1] * side * 2.75]);
      // The engine's layout sets the text's baseline one gap off the leader on that side: half a capital further is its middle.
      const layout = RadialDimensions.layout({ frame: CIRCLE, label: coords, textWidth: 10, style: ISO })!;
      near(center, [layout.text.at[0] + n[0] * side * 1.75, layout.text.at[1] + n[1] * side * 1.75]);
      near(SheetLabels.coordsForCenter(CIRCLE, center, ISO), coords, 7);
    }
    // Left of the centre the reading side is the clockwise one: the text is above the leader, not below it.
    expect(SheetLabels.centerOf(CIRCLE, [-20, 0], ISO)![1]).toBeGreaterThan(120);
    expect(SheetLabels.centerOf(CIRCLE, [20, 0], ISO)![1]).toBeGreaterThan(120);
  });

  it('answers a placement all the way round a circle, and parks a value pulled onto the centre', () => {
    for (let degrees = 0; degrees < 360; degrees += 7) {
      const angle = (degrees * Math.PI) / 180;
      const center: [number, number] = [200 + 30 * Math.cos(angle), 120 + 30 * Math.sin(angle)];
      const coords = SheetLabels.coordsForCenter(CIRCLE, center, ISO);
      expect(Number.isFinite(coords[0]) && Number.isFinite(coords[1])).toBe(true);
      // The text lands under the cursor, but straight below the centre: there its side flips
      // away from the cursor on either hand, and it lands one of the two clearances beside it.
      const landed = SheetLabels.centerOf(CIRCLE, coords, ISO)!;
      const below = Math.abs(degrees - 270) < 6;
      expect(Math.hypot(landed[0] - center[0], landed[1] - center[1])).toBeLessThan(below ? 2 * 2.75 + 1e-6 : 1e-6);
    }
    // Straight above it the side flips towards the cursor: two placements set the text alike, and either is the answer.
    const steep = SheetLabels.centerOf(CIRCLE, [-3, 25], ISO)!;
    near(SheetLabels.centerOf(CIRCLE, SheetLabels.coordsForCenter(CIRCLE, steep, ISO), ISO)!, steep, 7);
    expect(SheetLabels.coordsForCenter(CIRCLE, [200, 120], ISO)).toEqual([0, 0]);
    expect(SheetLabels.coordsForCenter(CIRCLE, [201, 120], ISO)).toEqual([0, 0]);
  });

  it('sets an upright radial value on its line inside the circle and beside a landing outside it', () => {
    near(SheetLabels.centerOf(CIRCLE, [5, 3], UPRIGHT)!, [205, 123]);
    near(SheetLabels.coordsForCenter(CIRCLE, [205, 123], UPRIGHT), [5, 3]);
    const outside = SheetLabels.centerOf(CIRCLE, [20, 20], UPRIGHT, 10)!;
    near(outside, [200 + 20 + 4 + 1 + 5, 140]);
    near(SheetLabels.coordsForCenter(CIRCLE, outside, UPRIGHT, 10), [20, 20]);
    const left = SheetLabels.centerOf(CIRCLE, [-20, 20], UPRIGHT, 10)!;
    near(left, [200 - 20 - 4 - 1 - 5, 140]);
    near(SheetLabels.coordsForCenter(CIRCLE, left, UPRIGHT, 10), [-20, 20]);
  });

  it('sets an angle\'s value one clearance outside its arc, and back', () => {
    for (const coords of [[20, 0], [25, 4], [15, -8]] as [number, number][]) {
      const placed = placedDimension(ANGLE, coords)!;
      const center = SheetLabels.centerOf(ANGLE, coords, ISO)!;
      near(center, [placed.attach[0] + placed.push[0] * 2.75, placed.attach[1] + placed.push[1] * 2.75]);
      near(SheetLabels.coordsForCenter(ANGLE, center, ISO), coords);
    }
    // Nearer the corner than an arc can be drawn: the tightest arc there is, towards the cursor.
    const tight = SheetLabels.coordsForCenter(ANGLE, [58 - 0.5, 12 + 0.2], ISO);
    expect(Math.hypot(tight[0], tight[1])).toBeCloseTo(2, 9);
    expect(SheetLabels.centerOf(ANGLE, [0, 0], ISO)).toBeNull();
  });

  it('writes a placement to whole millimetres, or to a hundredth', () => {
    expect(SheetLabels.written([12.4, -7.6], true)).toEqual([12, -8]);
    expect(SheetLabels.written([12.437, -0.004], false)).toEqual([12.44, 0]);
    expect(Object.is(SheetLabels.written([-0.2, 0], true)[0], 0)).toBe(true);
  });

  it('states a value to be as the sheet will, near enough', () => {
    expect(SheetLabels.valueText('linear', 12.5)).toBe('12.5');
    expect(SheetLabels.valueText('linear', 12.5, ISO)).toBe('12,5');
    expect(SheetLabels.valueText('diameter', 8.000000001)).toBe('Ø8');
    expect(SheetLabels.valueText('radius', 10)).toBe('R10');
    expect(SheetLabels.valueText('angle', 45.004)).toBe('45°');
  });

  it('draws a dimension by the engine\'s layouts: a span, a radius, an angle', () => {
    const span = SheetLabels.shapes({ frame: SPAN, fromEdge: [[100, 30], [100, 50]] }, [0, 20], '80', ISO);
    expect(span.filter(shape => shape.kind === 'fill')).toHaveLength(2);
    expect(span.find(shape => shape.kind === 'text')).toMatchObject({ text: '80', align: 'center', valign: 'baseline', rotation: 0, at: [140, 71] });
    // The dimension line, and an extension line from each end of the span.
    expect(span.filter(shape => shape.kind === 'line')).toHaveLength(3);
    const radial = SheetLabels.shapes({ frame: { ...CIRCLE, diameter: false } }, [20, 20], 'R12', ISO);
    expect(radial.filter(shape => shape.kind === 'fill')).toHaveLength(1);
    expect(radial.some(shape => shape.kind === 'text' && shape.text === 'R12')).toBe(true);
    const angular = SheetLabels.shapes({ frame: ANGLE }, [20, 0], '45°', ISO);
    expect(angular.filter(shape => shape.kind === 'arc')).toHaveLength(1);
    expect(angular.filter(shape => shape.kind === 'line')).toHaveLength(0);
    // With the lines behind its rays, an arc beyond their ends is carried out to by extension lines.
    const carried = SheetLabels.shapes({ frame: ANGLE, rays: [[0, 10], [0, 12]] }, [20, 0], '45°', ISO);
    expect(carried.filter(shape => shape.kind === 'line')).toHaveLength(2);
    // A placement that cannot be drawn draws nothing.
    expect(SheetLabels.shapes({ frame: ANGLE }, [0, 0], '45°', ISO)).toEqual([]);
  });
});

describe('SheetOverlay', () => {
  it('writes shapes as markup of the page, its Y turned down', () => {
    const markup = SheetOverlay.markup([
      { kind: 'line', a: [10, 20], b: [30, 20] },
      { kind: 'fill', outline: [[0, 0], [3, 1], [3, -1]] },
      { kind: 'arc', arc: { center: [50, 50], radius: 10, a0: 0, sweep: Math.PI / 2 } },
      { kind: 'text', text: 'R<10', at: [40, 60], height: 3.58, rotation: Math.PI / 2, align: 'center', valign: 'middle' },
    ], 100, 'class="sheet-preview"');
    expect(markup).toContain('<path data-shape="line" d="M 10 80 L 30 80" class="sheet-preview"/>');
    expect(markup).toContain('<path data-shape="fill" d="M 0 100 L 3 99 L 3 101 Z" class="sheet-preview"/>');
    // Counter-clockwise on the paper is sweep-flag 0 on a page whose Y runs down.
    expect(markup).toContain('d="M 60 50 A 10 10 0 0 0 50 40"');
    // Set by its middle: the baseline half a capital under it, which for a text read from the right is to its right.
    expect(markup).toContain('<text data-shape="text" x="41.79" y="40" font-size="5" text-anchor="middle" transform="rotate(-90 41.79 40)" class="sheet-preview">R&lt;10</text>');
  });

  it('writes a whole turn as a circle', () => {
    expect(SheetOverlay.markup([{ kind: 'arc', arc: { center: [50, 40], radius: 6, a0: 0, sweep: 2 * Math.PI } }], 100)).toBe('<circle data-shape="arc" cx="50" cy="60" r="6"/>');
  });

  it('turns what an annotation drew into shapes', () => {
    const shapes = SheetOverlay.ofEntities([
      { kind: 'curve', layer: 'dimensions', width: 'narrow', curve: { kind: 'line', a: { x: 1, y: 2 }, b: { x: 3, y: 4 } } },
      { kind: 'curve', layer: 'dimensions', width: 'narrow', curve: { kind: 'arc', center: { x: 0, y: 0 }, radius: 5, start: 1, end: 2 } },
      { kind: 'curve', layer: 'centerlines', width: 'narrow', curve: { kind: 'circle', center: { x: 9, y: 9 }, radius: 2 } },
      { kind: 'fill', layer: 'dimensions', outline: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }] },
      { kind: 'text', layer: 'dimensions', text: '80', at: { x: 10, y: 20 }, height: 3.5, align: 'center', valign: 'baseline' },
      { kind: 'text', layer: 'notes', text: 'NOTE', at: { x: 10, y: 20 }, height: 3.5, align: 'left', valign: 'top' },
      { kind: 'curve', layer: 'dimensions', width: 'narrow', curve: { kind: 'polyline', points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }], closed: false } },
    ]);
    expect(shapes.slice(0, 4)).toEqual([
      { kind: 'line', a: [1, 2], b: [3, 4] },
      { kind: 'arc', arc: { center: [0, 0], radius: 5, a0: 1, sweep: 1 } },
      { kind: 'arc', arc: { center: [9, 9], radius: 2, a0: 0, sweep: 2 * Math.PI } },
      { kind: 'fill', outline: [[0, 0], [1, 0], [0, 1]] },
    ]);
    expect(shapes[4]).toMatchObject({ kind: 'text', text: '80', at: [10, 20], valign: 'baseline' });
    // The top of the capitals as a baseline: a capital's height lower.
    expect(shapes[5]).toMatchObject({ kind: 'text', text: 'NOTE', at: [10, 16.5], align: 'left' });
    expect(shapes.slice(6).every(shape => shape.kind === 'line')).toBe(true);
    expect(shapes.slice(6).length).toBeGreaterThan(1);
  });
});
