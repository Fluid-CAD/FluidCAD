// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DrawingView, type DrawingBox, type DrawingContent, type DrawingPadding } from '../src/interactive/flat-view/drawing-view';

// The flat pane's drawing view on its own: a 100 × 50 drawing in a host of
// 600 × 400 pixels at (10, 20) on the page, with a padding of its own.

const PADDING: DrawingPadding = { left: 40, right: 20, top: 10, bottom: 30 };
const SIZE = { width: 100, height: 50 };

/** The geometry: two tagged regions of kinds the view knows nothing of, and a path that is none. */
const GEOMETRY = '<path data-region="sheet" data-id="3" d="M 0 0 L 50 0 L 50 50 Z"/>'
  + '<g data-region="hole" data-id="7"><circle data-ref="inner" cx="80" cy="25" r="5"/></g>'
  + '<path data-ref="outline" d="M 0 0 L 100 0"/>';

function mount(width = 600, height = 400) {
  const host = document.createElement('div');
  const legend = document.createElement('div');
  host.appendChild(legend);
  document.body.appendChild(host);
  const area = { width, height };
  host.getBoundingClientRect = () => ({
    left: 10, top: 20, right: 10 + area.width, bottom: 20 + area.height, width: area.width, height: area.height, x: 10, y: 20, toJSON: () => ({}),
  });
  const onHover = vi.fn();
  const view = new DrawingView(host, { padding: PADDING, onHover });
  const svg = host.querySelector<SVGSVGElement>('[data-ref="svg"]')!;
  const scales: number[] = [];
  const content = (geometry = GEOMETRY): DrawingContent => ({
    size: SIZE,
    geometry,
    labels: (unitsPerPixel) => {
      scales.push(unitsPerPixel);
      return `<text data-ref="label" font-size="${11 * unitsPerPixel}">A</text>`;
    },
  });
  const box = (): DrawingBox => {
    const [x, y, w, h] = svg.getAttribute('viewBox')!.split(' ').map(Number);
    return { x, y, width: w, height: h };
  };
  const pointer = (type: string, clientX: number, clientY: number, target: Element = svg, init: { button?: number; pointerId?: number } = {}) => {
    const event = new MouseEvent(type, { bubbles: true, clientX, clientY, button: init.button ?? 0 });
    Object.defineProperty(event, 'pointerId', { value: init.pointerId ?? 1 });
    target.dispatchEvent(event);
  };
  const wheel = (deltaY: number, clientX: number, clientY: number) => {
    const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY, clientX, clientY });
    svg.dispatchEvent(event);
    return event;
  };
  return { host, legend, area, view, svg, onHover, scales, content, box, pointer, wheel };
}

function expectBox(actual: DrawingBox, expected: DrawingBox): void {
  expect(actual.x).toBeCloseTo(expected.x, 9);
  expect(actual.y).toBeCloseTo(expected.y, 9);
  expect(actual.width).toBeCloseTo(expected.width, 9);
  expect(actual.height).toBeCloseTo(expected.height, 9);
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('DrawingView', () => {
  it('fitBox: the drawing fills the room the padding leaves along its tighter side, centred in it', () => {
    const box = DrawingView.fitBox(SIZE, { width: 600, height: 400 }, PADDING);
    // The room is 540 × 360 pixels: the width decides, 100 / 540 units per pixel.
    const unitsPerPixel = 100 / 540;
    expect(box.width).toBeCloseTo(600 * unitsPerPixel, 9);
    expect(box.height).toBeCloseTo(400 * unitsPerPixel, 9);
    expect((0 - box.x) / unitsPerPixel).toBeCloseTo(PADDING.left, 9);
    expect((box.x + box.width - 100) / unitsPerPixel).toBeCloseTo(PADDING.right, 9);
    // Centred in the 360 pixels of room: 50 units are 270 pixels, 45 clear above and below the padding.
    expect((0 - box.y) / unitsPerPixel).toBeCloseTo(PADDING.top + 45, 9);
    expect((box.y + box.height - 50) / unitsPerPixel).toBeCloseTo(PADDING.bottom + 45, 9);
  });

  it('fitBox: an area with no size yet is taken as 600 × 400, and the padding defaults to the view\'s own', () => {
    expect(DrawingView.fitBox(SIZE, { width: 0, height: 0 }, PADDING)).toEqual(DrawingView.fitBox(SIZE, { width: 600, height: 400 }, PADDING));
    expect(DrawingView.fitBox(SIZE, { width: 600, height: 400 })).toEqual(DrawingView.fitBox(SIZE, { width: 600, height: 400 }, DrawingView.PADDING));
  });

  it('puts its svg under what the host holds, with the two layers', () => {
    const { host, legend, svg } = mount();
    expect(host.firstElementChild).toBe(svg);
    expect(host.lastElementChild).toBe(legend);
    expect([...svg.children].map(layer => layer.getAttribute('data-ref'))).toEqual(['geometry', 'labels']);
    expect(svg.hasAttribute('viewBox')).toBe(false);
  });

  it('a content is fitted to the host with the view\'s padding, its geometry and its labels drawn at that scale', () => {
    const { view, svg, content, box, scales } = mount();
    view.setContent(content());
    expectBox(box(), DrawingView.fitBox(SIZE, { width: 600, height: 400 }, PADDING));
    expect(svg.querySelector('[data-ref="geometry"] [data-region="sheet"]')).not.toBeNull();
    expect(scales).toHaveLength(1);
    expect(scales[0]).toBeCloseTo(100 / 540, 9);
    expect(Number(svg.querySelector('[data-ref="label"]')!.getAttribute('font-size'))).toBeCloseTo(11 * 100 / 540, 9);
  });

  it('a drag pans by the pointer\'s distance times the scale, the pointer captured until it is let go', () => {
    const { view, host, svg, content, box, pointer } = mount();
    const capture = vi.fn();
    const release = vi.fn();
    svg.setPointerCapture = capture;
    svg.releasePointerCapture = release;
    view.setContent(content());
    const fitted = box();
    const unitsPerPixel = fitted.width / 600;

    pointer('pointerdown', 300, 200);
    expect(capture).toHaveBeenCalledWith(1);
    expect(host.classList.contains('cursor-grabbing')).toBe(true);
    pointer('pointermove', 330, 180);
    expectBox(box(), { ...fitted, x: fitted.x - 30 * unitsPerPixel, y: fitted.y + 20 * unitsPerPixel });
    // Each move is measured from where the drag began.
    pointer('pointermove', 290, 250);
    expectBox(box(), { ...fitted, x: fitted.x + 10 * unitsPerPixel, y: fitted.y - 50 * unitsPerPixel });
    pointer('pointerup', 290, 250);
    expect(release).toHaveBeenCalledWith(1);
    expect(host.classList.contains('cursor-grabbing')).toBe(false);

    // Let go: a move pans no more.
    const after = box();
    pointer('pointermove', 100, 100);
    expectBox(box(), after);
  });

  it('only the main button drags, and only the pointer that began the drag ends it', () => {
    const { view, content, box, pointer } = mount();
    view.setContent(content());
    const fitted = box();
    pointer('pointerdown', 300, 200, undefined, { button: 2 });
    pointer('pointermove', 350, 200);
    expectBox(box(), fitted);

    pointer('pointerdown', 300, 200, undefined, { pointerId: 1 });
    pointer('pointerup', 300, 200, undefined, { pointerId: 2 });
    pointer('pointermove', 360, 200);
    expect(box().x).toBeCloseTo(fitted.x - 60 * (fitted.width / 600), 9);
  });

  it('a wheel zooms about the pointer: the point under it stays put', () => {
    const { view, content, box, wheel } = mount();
    view.setContent(content());
    const before = box();
    const unitsPerPixel = before.width / 600;
    // The pointer 150 pixels right and 100 down of the host's corner at (10, 20).
    const at = { x: before.x + 150 * unitsPerPixel, y: before.y + 100 * unitsPerPixel };

    const event = wheel(-400, 160, 120);
    expect(event.defaultPrevented).toBe(true);
    const factor = Math.exp(-400 * 0.0015);
    const after = box();
    expect(after.width).toBeCloseTo(before.width * factor, 9);
    expect(after.height).toBeCloseTo(before.height * factor, 9);
    const scale = after.width / 600;
    expect(after.x + 150 * scale).toBeCloseTo(at.x, 9);
    expect(after.y + 100 * scale).toBeCloseTo(at.y, 9);

    // Out again by the same amount: back where it was.
    wheel(400, 160, 120);
    expectBox(box(), before);
  });

  it('nothing pans or zooms before there is a content', () => {
    const { svg, pointer, wheel } = mount();
    pointer('pointerdown', 300, 200);
    pointer('pointermove', 320, 200);
    pointer('pointerup', 320, 200);
    expect(wheel(-100, 100, 100).defaultPrevented).toBe(false);
    expect(svg.hasAttribute('viewBox')).toBe(false);
  });

  it('a redraw after a move keeps the box, and fit() resets it', () => {
    const { view, svg, content, box, wheel, pointer } = mount();
    view.setContent(content());
    const fitted = box();
    wheel(-300, 200, 200);
    pointer('pointerdown', 300, 200);
    pointer('pointermove', 340, 230);
    pointer('pointerup', 340, 230);
    const moved = box();
    expect(moved.width).not.toBeCloseTo(fitted.width, 6);

    view.setContent(content('<path data-ref="other" d="M 0 0 L 1 1"/>'));
    expectBox(box(), moved);
    expect(svg.querySelector('[data-ref="other"]')).not.toBeNull();

    view.fit();
    expectBox(box(), fitted);
    // Fitted again, the view follows the next content.
    view.setContent({ ...content(), size: { width: 200, height: 50 } });
    expectBox(box(), DrawingView.fitBox({ width: 200, height: 50 }, { width: 600, height: 400 }, PADDING));
  });

  it('resetView() forgets the move without drawing: the next content is fitted', () => {
    const { view, content, box, wheel } = mount();
    view.setContent(content());
    const fitted = box();
    wheel(-300, 200, 200);
    const moved = box();
    view.resetView();
    expectBox(box(), moved);
    view.setContent(content());
    expectBox(box(), fitted);
  });

  it('labels are drawn again with the new scale, the geometry left as it is', () => {
    const { view, svg, content, scales, box, wheel, pointer } = mount();
    view.setContent(content());
    const geometry = svg.querySelector('[data-ref="geometry"]')!.firstElementChild;
    scales.length = 0;

    wheel(-400, 160, 120);
    expect(scales).toHaveLength(1);
    expect(scales[0]).toBeCloseTo(box().width / 600, 9);
    expect(scales[0]).toBeCloseTo((100 / 540) * Math.exp(-400 * 0.0015), 9);
    expect(Number(svg.querySelector('[data-ref="label"]')!.getAttribute('font-size'))).toBeCloseTo(11 * scales[0], 9);

    // A pan keeps the scale; the labels are drawn at it.
    pointer('pointerdown', 300, 200);
    pointer('pointermove', 310, 200);
    pointer('pointerup', 310, 200);
    expect(scales[1]).toBeCloseTo(scales[0], 9);
    expect(svg.querySelector('[data-ref="geometry"]')!.firstElementChild).toBe(geometry);
  });

  it('relayout() fits a view left alone to the host\'s new size; a moved one keeps its box and sizes its labels for it', () => {
    const { view, area, content, box, scales, wheel } = mount();
    view.setContent(content());
    area.width = 300;
    area.height = 400;
    view.relayout();
    expectBox(box(), DrawingView.fitBox(SIZE, { width: 300, height: 400 }, PADDING));

    wheel(-200, 100, 100);
    const moved = box();
    area.width = 900;
    scales.length = 0;
    view.relayout();
    expectBox(box(), moved);
    // The box is shown whole in the wider host: its height decides the scale now.
    expect(scales).toHaveLength(1);
    expect(scales[0]).toBeCloseTo(Math.max(moved.width / 900, moved.height / 400), 9);
  });

  it('setGeometry and setLabels replace one layer, the view as it is', () => {
    const { view, svg, content, box, wheel } = mount();
    view.setGeometry('<path data-ref="early"/>');
    expect(svg.querySelector('[data-ref="early"]')).toBeNull();

    view.setContent(content());
    wheel(-200, 100, 100);
    const moved = box();
    view.setGeometry('<path data-ref="lit" d="M 0 0 L 1 1"/>');
    expect(svg.querySelector('[data-ref="geometry"]')!.children).toHaveLength(1);
    expect(svg.querySelector('[data-ref="label"]')).not.toBeNull();
    view.setLabels(unitsPerPixel => `<text data-ref="tag" font-size="${unitsPerPixel}">B</text>`);
    expect(svg.querySelector('[data-ref="label"]')).toBeNull();
    expect(Number(svg.querySelector('[data-ref="tag"]')!.getAttribute('font-size'))).toBeCloseTo(moved.width / 600, 9);
    expectBox(box(), moved);

    // The new labels are the ones a zoom draws again.
    wheel(-200, 100, 100);
    expect(Number(svg.querySelector('[data-ref="tag"]')!.getAttribute('font-size'))).toBeCloseTo(box().width / 600, 9);
  });

  it('a null content empties both layers and leaves the view where it is', () => {
    const { view, svg, content, box } = mount();
    view.setContent(content());
    const fitted = box();
    view.setContent(null);
    expect(svg.querySelector('[data-ref="geometry"]')!.children).toHaveLength(0);
    expect(svg.querySelector('[data-ref="labels"]')!.children).toHaveLength(0);
    expectBox(box(), fitted);
  });

  it('hover reports { kind, id } for a region of any kind, from the nearest tagged element, and null outside', () => {
    const { view, svg, content, onHover, pointer } = mount();
    view.setContent(content());
    pointer('pointermove', 100, 100, svg.querySelector('[data-region="sheet"]')!);
    expect(onHover).toHaveBeenLastCalledWith({ kind: 'sheet', id: 3 });
    pointer('pointermove', 100, 100, svg.querySelector('[data-ref="inner"]')!);
    expect(onHover).toHaveBeenLastCalledWith({ kind: 'hole', id: 7 });
    pointer('pointermove', 100, 100, svg.querySelector('[data-ref="outline"]')!);
    expect(onHover).toHaveBeenLastCalledWith(null);
    pointer('pointermove', 100, 100, svg.querySelector('[data-region="sheet"]')!);
    svg.dispatchEvent(new Event('pointerleave'));
    expect(onHover).toHaveBeenLastCalledWith(null);
    expect(onHover).toHaveBeenCalledTimes(5);
  });

  it('regionOf: a tagged element whose id is no whole number is no region', () => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.innerHTML = '<path data-region="sheet" data-id="1.5"/><path data-region="sheet" data-id="x"/><path data-region="sheet" data-id="12"/>';
    const [fraction, word, whole] = [...svg.children];
    expect(DrawingView.regionOf(fraction)).toBeNull();
    expect(DrawingView.regionOf(word)).toBeNull();
    expect(DrawingView.regionOf(whole)).toEqual({ kind: 'sheet', id: 12 });
    expect(DrawingView.regionOf(null)).toBeNull();
  });

  it('nothing is reported during a drag, not even leaving the drawing', () => {
    const { view, svg, content, onHover, pointer } = mount();
    view.setContent(content());
    const sheet = svg.querySelector('[data-region="sheet"]')!;
    pointer('pointerdown', 100, 100, sheet);
    pointer('pointermove', 120, 110, sheet);
    svg.dispatchEvent(new Event('pointerleave'));
    expect(onHover).not.toHaveBeenCalled();
    pointer('pointerup', 120, 110, sheet);
    pointer('pointermove', 121, 110, sheet);
    expect(onHover).toHaveBeenCalledTimes(1);
    expect(onHover).toHaveBeenLastCalledWith({ kind: 'sheet', id: 3 });
  });
});
