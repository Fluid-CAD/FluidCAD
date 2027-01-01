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
  /** A finger's event: pointer 1 is the first to land, and so the primary one. */
  const finger = (type: string, pointerId: number, clientX: number, clientY: number) => {
    svg.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, pointerType: 'touch', pointerId, clientX, clientY,
      button: type === 'pointermove' ? -1 : 0,
      buttons: type === 'pointerup' || type === 'pointercancel' ? 0 : 1,
      isPrimary: pointerId === 1,
    }));
  };
  return { host, legend, area, view, svg, onHover, scales, content, box, pointer, wheel, finger };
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

  it('without limits the wheel zooms as far as it is turned; with them it stops at each end, the point under it still put', () => {
    const free = mount();
    free.view.setContent(free.content());
    for (let i = 0; i < 30; i++) {
      free.wheel(-1000, 160, 120);
    }
    expect(free.box().width / 600).toBeLessThan(1e-12);

    const host = document.createElement('div');
    document.body.appendChild(host);
    host.getBoundingClientRect = () => ({ left: 10, top: 20, right: 610, bottom: 420, width: 600, height: 400, x: 10, y: 20, toJSON: () => ({}) });
    const view = new DrawingView(host, { padding: PADDING, limits: { finest: 0.01, smallest: 0.1 } });
    const svg = host.querySelector<SVGSVGElement>('[data-ref="svg"]')!;
    view.setContent(free.content());
    const box = () => {
      const [x, y, width, height] = svg.getAttribute('viewBox')!.split(' ').map(Number);
      return { x, y, width, height };
    };
    const wheel = (deltaY: number) => svg.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY, clientX: 160, clientY: 120 }));
    const before = box();
    const at = { x: before.x + 150 * (before.width / 600), y: before.y + 100 * (before.width / 600) };
    for (let i = 0; i < 30; i++) {
      wheel(-1000);
    }
    // In: a hundredth of a unit to the pixel.
    expect(box().width / 600).toBeCloseTo(0.01, 12);
    expect(box().x + 150 * 0.01).toBeCloseTo(at.x, 9);
    expect(box().y + 100 * 0.01).toBeCloseTo(at.y, 9);
    for (let i = 0; i < 30; i++) {
      wheel(1000);
    }
    // Out: the 100 × 50 drawing a tenth of the 600 × 400 host, along its width, which fills first.
    expect(box().width / 600).toBeCloseTo((100 / 600) / 0.1, 12);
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
    expect(onHover).toHaveBeenLastCalledWith({ kind: 'sheet', id: 3, key: '3' });
    pointer('pointermove', 100, 100, svg.querySelector('[data-ref="inner"]')!);
    expect(onHover).toHaveBeenLastCalledWith({ kind: 'hole', id: 7, key: '7' });
    pointer('pointermove', 100, 100, svg.querySelector('[data-ref="outline"]')!);
    expect(onHover).toHaveBeenLastCalledWith(null);
    pointer('pointermove', 100, 100, svg.querySelector('[data-region="sheet"]')!);
    svg.dispatchEvent(new Event('pointerleave'));
    expect(onHover).toHaveBeenLastCalledWith(null);
    expect(onHover).toHaveBeenCalledTimes(5);
  });

  it('regionOf: the id as it is written is the key, and a number only when it is a whole one', () => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.innerHTML = '<path data-region="sheet" data-id="1.5"/><path data-region="view" data-id="4d9dcf4d-f67a"/><path data-region="sheet" data-id="12"/>'
      + '<path data-region="sheet"/><path data-region="sheet" data-id=""/><path data-id="3"/>';
    const [fraction, word, whole, bare, empty, untagged] = [...svg.children];
    expect(DrawingView.regionOf(fraction)).toEqual({ kind: 'sheet', id: NaN, key: '1.5' });
    expect(DrawingView.regionOf(word)).toEqual({ kind: 'view', id: NaN, key: '4d9dcf4d-f67a' });
    expect(DrawingView.regionOf(whole)).toEqual({ kind: 'sheet', id: 12, key: '12' });
    expect(DrawingView.regionOf(bare)).toBeNull();
    expect(DrawingView.regionOf(empty)).toBeNull();
    expect(DrawingView.regionOf(untagged)).toBeNull();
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
    expect(onHover).toHaveBeenLastCalledWith({ kind: 'sheet', id: 3, key: '3' });
  });
  // -- Two fingers -----------------------------------------------------------
  // The svg has `touch-action: none`, so the browser pinches nothing itself:
  // without these a finger could pan the drawing and never zoom it.

  it('one finger pans as the mouse does', () => {
    const { view, content, box, finger } = mount();
    view.setContent(content());
    const fitted = box();
    const unitsPerPixel = fitted.width / 600;
    finger('pointerdown', 1, 300, 200);
    finger('pointermove', 1, 330, 180);
    expectBox(box(), { ...fitted, x: fitted.x - 30 * unitsPerPixel, y: fitted.y + 20 * unitsPerPixel });
    finger('pointerup', 1, 330, 180);
    finger('pointermove', 1, 100, 100);
    expectBox(box(), { ...fitted, x: fitted.x - 30 * unitsPerPixel, y: fitted.y + 20 * unitsPerPixel });
  });

  it('two fingers spreading zoom in about the point between them, which stays put', () => {
    const { view, svg, host, content, box, finger } = mount();
    const capture = vi.fn();
    svg.setPointerCapture = capture;
    svg.releasePointerCapture = vi.fn();
    view.setContent(content());
    const before = box();
    const unitsPerPixel = before.width / 600;
    // Fingers at (110, 120) and (210, 120): between them (160, 120), which
    // is 150 pixels right and 100 down of the host's corner at (10, 20).
    const at = { x: before.x + 150 * unitsPerPixel, y: before.y + 100 * unitsPerPixel };

    finger('pointerdown', 1, 110, 120);
    finger('pointerdown', 2, 210, 120);
    expect(capture).toHaveBeenCalledWith(1);
    expect(capture).toHaveBeenCalledWith(2);
    // Landing changes nothing.
    expectBox(box(), before);

    // Twice as far apart, about the same midpoint: twice the size on screen.
    finger('pointermove', 1, 60, 120);
    finger('pointermove', 2, 260, 120);
    const after = box();
    expect(after.width).toBeCloseTo(before.width / 2, 9);
    expect(after.height).toBeCloseTo(before.height / 2, 9);
    const scale = after.width / 600;
    expect(after.x + 150 * scale).toBeCloseTo(at.x, 9);
    expect(after.y + 100 * scale).toBeCloseTo(at.y, 9);
    expect(host.classList.contains('cursor-grabbing')).toBe(true);

    // Back together: back where it was.
    finger('pointermove', 1, 110, 120);
    finger('pointermove', 2, 210, 120);
    expectBox(box(), before);
  });

  it('two fingers moving together pan by their distance, and zoom nothing', () => {
    const { view, content, box, finger } = mount();
    view.setContent(content());
    const before = box();
    const unitsPerPixel = before.width / 600;
    finger('pointerdown', 1, 110, 120);
    finger('pointerdown', 2, 210, 120);
    finger('pointermove', 1, 150, 90);
    finger('pointermove', 2, 250, 90);
    expectBox(box(), { ...before, x: before.x - 40 * unitsPerPixel, y: before.y + 30 * unitsPerPixel });
  });

  it('a pinch that also moves keeps the drawing\'s point between the fingers', () => {
    const { view, content, box, finger } = mount();
    view.setContent(content());
    const before = box();
    const unitsPerPixel = before.width / 600;
    const at = { x: before.x + 150 * unitsPerPixel, y: before.y + 100 * unitsPerPixel };
    finger('pointerdown', 1, 110, 120);
    finger('pointerdown', 2, 210, 120);
    // Half as far apart, the midpoint moved to (260, 220): 250 right and 200 down of the corner.
    finger('pointermove', 1, 235, 220);
    finger('pointermove', 2, 285, 220);
    const after = box();
    expect(after.width).toBeCloseTo(before.width * 2, 9);
    const scale = after.width / 600;
    expect(after.x + 250 * scale).toBeCloseTo(at.x, 9);
    expect(after.y + 200 * scale).toBeCloseTo(at.y, 9);
  });

  it('a pinch starts from where a one-finger pan left the drawing', () => {
    const { view, content, box, finger } = mount();
    view.setContent(content());
    const fitted = box();
    const unitsPerPixel = fitted.width / 600;
    finger('pointerdown', 1, 300, 200);
    finger('pointermove', 1, 340, 200);
    const panned = box();
    expectBox(panned, { ...fitted, x: fitted.x - 40 * unitsPerPixel });
    finger('pointerdown', 2, 440, 200);
    expectBox(box(), panned);
    // The first finger's moves pinch now; they pan no more by themselves.
    finger('pointermove', 1, 340, 230);
    finger('pointermove', 2, 440, 230);
    expectBox(box(), { ...panned, y: panned.y - 30 * unitsPerPixel });
  });

  it('when one finger of a pinch lifts, the other goes on panning from where it is', () => {
    const { view, svg, host, content, box, finger } = mount();
    const release = vi.fn();
    svg.setPointerCapture = vi.fn();
    svg.releasePointerCapture = release;
    view.setContent(content());
    finger('pointerdown', 1, 110, 120);
    finger('pointerdown', 2, 210, 120);
    finger('pointermove', 1, 60, 120);
    finger('pointermove', 2, 260, 120);
    const pinched = box();
    const scale = pinched.width / 600;

    finger('pointerup', 2, 260, 120);
    expect(release).toHaveBeenCalledWith(2);
    // Nothing jumps as the finger lifts.
    expectBox(box(), pinched);
    expect(host.classList.contains('cursor-grabbing')).toBe(true);

    finger('pointermove', 1, 80, 150);
    expectBox(box(), { ...pinched, x: pinched.x - 20 * scale, y: pinched.y - 30 * scale });
    finger('pointerup', 1, 80, 150);
    expect(release).toHaveBeenCalledWith(1);
    expect(host.classList.contains('cursor-grabbing')).toBe(false);
    finger('pointermove', 1, 300, 300);
    expectBox(box(), { ...pinched, x: pinched.x - 20 * scale, y: pinched.y - 30 * scale });
  });

  it('a finger the browser cancels ends the pinch as a lift does, and both cancelled end everything', () => {
    const { view, host, content, box, finger } = mount();
    view.setContent(content());
    finger('pointerdown', 1, 110, 120);
    finger('pointerdown', 2, 210, 120);
    finger('pointermove', 2, 310, 120);
    const pinched = box();
    finger('pointercancel', 1, 110, 120);
    expectBox(box(), pinched);
    finger('pointercancel', 2, 310, 120);
    expect(host.classList.contains('cursor-grabbing')).toBe(false);
    finger('pointermove', 2, 400, 300);
    expectBox(box(), pinched);
  });

  it('a third finger joins nothing, and its lift ends nothing', () => {
    const { view, content, box, finger } = mount();
    view.setContent(content());
    const before = box();
    finger('pointerdown', 1, 110, 120);
    finger('pointerdown', 2, 210, 120);
    finger('pointerdown', 3, 400, 300);
    finger('pointermove', 3, 450, 350);
    expectBox(box(), before);
    finger('pointerup', 3, 450, 350);
    // The pair still pinches.
    finger('pointermove', 1, 60, 120);
    finger('pointermove', 2, 260, 120);
    expect(box().width).toBeCloseTo(before.width / 2, 9);
  });

  it('tells no hover while two fingers pinch', () => {
    const { view, svg, content, onHover, finger } = mount();
    view.setContent(content());
    finger('pointerdown', 1, 110, 120);
    finger('pointerdown', 2, 210, 120);
    onHover.mockClear();
    finger('pointermove', 1, 100, 120);
    svg.dispatchEvent(new MouseEvent('pointerleave'));
    expect(onHover).not.toHaveBeenCalled();
  });

  it('labels are drawn again at the pinch\'s scale', () => {
    const { view, content, scales, box, finger } = mount();
    view.setContent(content());
    finger('pointerdown', 1, 110, 120);
    finger('pointerdown', 2, 210, 120);
    finger('pointermove', 2, 310, 120);
    expect(scales.at(-1)).toBeCloseTo(box().width / 600, 9);
  });

  it('a first finger landing forgets fingers whose lift never arrived', () => {
    const { view, content, box, finger } = mount();
    view.setContent(content());
    const fitted = box();
    const unitsPerPixel = fitted.width / 600;
    finger('pointerdown', 1, 110, 120);
    finger('pointerdown', 2, 210, 120);
    // Neither lift is heard. The next touch is a first finger again: it pans.
    finger('pointerdown', 1, 300, 200);
    finger('pointermove', 1, 320, 200);
    expectBox(box(), { ...fitted, x: fitted.x - 20 * unitsPerPixel });
  });

  it('two fingers do nothing before there is a content', () => {
    const { svg, finger } = mount();
    finger('pointerdown', 1, 110, 120);
    finger('pointerdown', 2, 210, 120);
    finger('pointermove', 2, 310, 120);
    expect(svg.hasAttribute('viewBox')).toBe(false);
  });
});

describe('DrawingView: clicks, frames and a view put back', () => {
  /** A view that tells clicks and draws its moves once a frame, with the frames run by hand. */
  function mountFramed() {
    const host = document.createElement('div');
    document.body.appendChild(host);
    host.getBoundingClientRect = () => ({ left: 0, top: 0, right: 600, bottom: 400, width: 600, height: 400, x: 0, y: 0, toJSON: () => ({}) });
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
    vi.stubGlobal('cancelAnimationFrame', (handle: number) => { frames[handle - 1] = () => undefined; });
    const onClick = vi.fn();
    const onHover = vi.fn();
    const view = new DrawingView(host, { padding: PADDING, onClick, onHover, framed: true });
    const svg = host.querySelector<SVGSVGElement>('[data-ref="svg"]')!;
    const pointer = (type: string, clientX: number, clientY: number, target: Element = svg) => {
      const event = new MouseEvent(type, { bubbles: true, clientX, clientY, button: 0 });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      target.dispatchEvent(event);
    };
    const flush = () => { for (const frame of frames.splice(0)) frame(0); };
    const viewBox = () => svg.getAttribute('viewBox');
    view.setContent({ size: SIZE, geometry: '<rect data-region="view" data-id="row-a" width="10" height="10"/><path data-ref="bare" d="M 0 0 L 100 0"/>', labels: () => '' });
    return { host, view, svg, onClick, onHover, pointer, flush, viewBox, frames };
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('a press let go where it landed is a click on its region, and moves nothing', () => {
    const { svg, view, onClick, pointer, viewBox, frames } = mountFramed();
    const fitted = viewBox();
    const region = svg.querySelector('[data-region="view"]')!;
    pointer('pointerdown', 100, 100, region);
    pointer('pointermove', 102, 103, region);
    pointer('pointerup', 102, 103);
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(onClick.mock.calls[0][0]).toEqual({ kind: 'view', id: NaN, key: 'row-a' });
    expect(frames).toHaveLength(0);
    expect(viewBox()).toBe(fitted);
    expect(view.state!.moved).toBe(false);
    // Beside every region: a click on none.
    pointer('pointerdown', 300, 300, svg.querySelector('[data-ref="bare"]')!);
    pointer('pointerup', 300, 300);
    expect(onClick).toHaveBeenLastCalledWith(null, expect.anything());
  });

  it('a press that moves past the slop pans, and is no click', () => {
    const { svg, view, onClick, pointer, flush, viewBox } = mountFramed();
    const fitted = view.state!.box;
    pointer('pointerdown', 100, 100, svg.querySelector('[data-region="view"]')!);
    pointer('pointermove', 100 + DrawingView.CLICK_SLOP + 6, 100);
    pointer('pointerup', 100 + DrawingView.CLICK_SLOP + 6, 100);
    flush();
    expect(onClick).not.toHaveBeenCalled();
    expect(view.state!.moved).toBe(true);
    const unitsPerPixel = fitted.width / 600;
    expect(Number(viewBox()!.split(' ')[0])).toBeCloseTo(fitted.x - (DrawingView.CLICK_SLOP + 6) * unitsPerPixel, 9);
  });

  it('the moves of a frame are drawn once, with the last', () => {
    const { view, pointer, flush, viewBox, frames } = mountFramed();
    const fitted = viewBox();
    pointer('pointerdown', 100, 100);
    pointer('pointermove', 120, 100);
    pointer('pointermove', 140, 100);
    pointer('pointermove', 160, 100);
    // Nothing written yet, and one frame asked for.
    expect(viewBox()).toBe(fitted);
    expect(frames).toHaveLength(1);
    flush();
    const box = view.state!.box;
    expect(viewBox()).toBe(`${box.x} ${box.y} ${box.width} ${box.height}`);
    expect(viewBox()).not.toBe(fitted);
    // A content set while a frame waits is drawn at once, with the box as it stands.
    pointer('pointermove', 180, 100);
    view.setGeometry('<g/>');
    view.relayout();
    const now = view.state!.box;
    expect(viewBox()).toBe(`${now.x} ${now.y} ${now.width} ${now.height}`);
    flush();
    expect(viewBox()).toBe(`${now.x} ${now.y} ${now.width} ${now.height}`);
  });

  it('a view is put back as it was left: its box when moved, fitted when not', () => {
    const { view, pointer, flush, viewBox } = mountFramed();
    const content = { size: SIZE, geometry: '<g/>', labels: () => '' };
    const fitted = view.state!;
    expect(fitted.moved).toBe(false);
    pointer('pointerdown', 100, 100);
    pointer('pointermove', 160, 130);
    pointer('pointerup', 160, 130);
    flush();
    const moved = view.state!;
    expect(moved.moved).toBe(true);
    // Another drawing with nothing kept: fitted.
    view.setState(null);
    view.setContent(content);
    expectBox(view.state!.box, fitted.box);
    // Back to the first: where it was left.
    view.setState(moved);
    view.setContent(content);
    expectBox(view.state!.box, moved.box);
    expect(viewBox()).toBe(`${moved.box.x} ${moved.box.y} ${moved.box.width} ${moved.box.height}`);
    // One that was never moved follows the host as it is now.
    view.setState(fitted);
    view.setContent(content);
    expectBox(view.state!.box, fitted.box);
    expect(view.state!.moved).toBe(false);
  });

  it('a new padding fits again, unless the view was moved', () => {
    const { view, pointer, flush } = mountFramed();
    const before = view.state!.box;
    view.setPadding({ ...PADDING, left: PADDING.left + 200 });
    const after = view.state!.box;
    expect(after.width).toBeGreaterThan(before.width);
    expectBox(after, DrawingView.fitBox(SIZE, { width: 600, height: 400 }, { ...PADDING, left: PADDING.left + 200 }));
    pointer('pointerdown', 100, 100);
    pointer('pointermove', 160, 130);
    pointer('pointerup', 160, 130);
    flush();
    const moved = view.state!.box;
    view.setPadding(PADDING);
    expectBox(view.state!.box, moved);
  });
});

describe('DrawingView: a drag the host takes, and a point of the window in the drawing', () => {
  /** A view that tells clicks; `take` says whether its host takes the drag of a region. */
  function mountDrag(take: boolean | 'none') {
    const host = document.createElement('div');
    document.body.appendChild(host);
    host.getBoundingClientRect = () => ({ left: 10, top: 20, right: 610, bottom: 420, width: 600, height: 400, x: 10, y: 20, toJSON: () => ({}) });
    const onClick = vi.fn();
    const onHover = vi.fn();
    const session = { move: vi.fn(), end: vi.fn(), cancel: vi.fn() };
    const onDragStart = vi.fn(() => (take === true ? session : null));
    const view = new DrawingView(host, { padding: PADDING, onClick, onHover, ...(take === 'none' ? {} : { onDragStart }) });
    const svg = host.querySelector<SVGSVGElement>('[data-ref="svg"]')!;
    const pointer = (type: string, clientX: number, clientY: number, target: Element = svg) => {
      const event = new MouseEvent(type, { bubbles: true, clientX, clientY, button: 0 });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      target.dispatchEvent(event);
    };
    view.setContent({ size: SIZE, geometry: '<rect data-region="view" data-id="row-a" width="10" height="10"/><path data-ref="bare" d="M 0 0 L 100 0"/>', labels: () => '' });
    const region = svg.querySelector('[data-region="view"]')!;
    const bare = svg.querySelector('[data-ref="bare"]')!;
    return { host, view, svg, onClick, onHover, onDragStart, session, pointer, region, bare, viewBox: () => svg.getAttribute('viewBox') };
  }

  it('a press on a region that moves past the slop is the host\'s to take: its session is told the moves and the release, and nothing pans', () => {
    const { session, onDragStart, onClick, onHover, pointer, region, viewBox, host } = mountDrag(true);
    const fitted = viewBox();
    pointer('pointerdown', 100, 100, region);
    pointer('pointermove', 102, 101, region);
    expect(onDragStart).not.toHaveBeenCalled();
    pointer('pointermove', 110, 104, region);
    expect(onDragStart).toHaveBeenCalledTimes(1);
    // The region pressed, the move that passed the slop, and where the press landed.
    expect(onDragStart.mock.calls[0][0]).toEqual({ kind: 'view', id: NaN, key: 'row-a' });
    expect((onDragStart.mock.calls[0][1] as MouseEvent).clientX).toBe(110);
    expect(onDragStart.mock.calls[0][2]).toEqual({ clientX: 100, clientY: 100 });
    expect(session.move).toHaveBeenCalledTimes(1);
    pointer('pointermove', 140, 120);
    expect(session.move).toHaveBeenCalledTimes(2);
    // No hover is told, no pan drawn and the hand does not close: the gesture is the host's.
    expect(onHover).not.toHaveBeenCalled();
    expect(viewBox()).toBe(fitted);
    expect(host.classList.contains('cursor-grabbing')).toBe(false);
    pointer('pointerup', 140, 120);
    expect(session.end).toHaveBeenCalledTimes(1);
    expect(session.cancel).not.toHaveBeenCalled();
    // A drag is no click.
    expect(onClick).not.toHaveBeenCalled();
    // Over: moves are hovers again.
    pointer('pointermove', 150, 120);
    expect(session.move).toHaveBeenCalledTimes(2);
    expect(onHover).toHaveBeenCalled();
  });

  it('a press that stays within the slop is still a click, asked of nobody', () => {
    const { onDragStart, onClick, pointer, region } = mountDrag(true);
    pointer('pointerdown', 100, 100, region);
    pointer('pointermove', 102, 102, region);
    pointer('pointerup', 102, 102, region);
    expect(onDragStart).not.toHaveBeenCalled();
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(onClick.mock.calls[0][0]).toEqual({ kind: 'view', id: NaN, key: 'row-a' });
  });

  it('a press the host does not take pans, on no region as on one', () => {
    const empty = mountDrag(false);
    const fitted = empty.viewBox();
    empty.pointer('pointerdown', 300, 300, empty.bare);
    empty.pointer('pointermove', 340, 320, empty.bare);
    empty.pointer('pointerup', 340, 320, empty.bare);
    // Asked all the same, with no region: a tool of the host's may draw from anywhere.
    expect(empty.onDragStart).toHaveBeenCalledTimes(1);
    expect(empty.onDragStart.mock.calls[0][0]).toBeNull();
    expect(empty.viewBox()).not.toBe(fitted);

    const refused = mountDrag(false);
    const before = refused.viewBox();
    refused.pointer('pointerdown', 100, 100, refused.region);
    refused.pointer('pointermove', 140, 120, refused.region);
    expect(refused.onDragStart).toHaveBeenCalledTimes(1);
    expect(refused.viewBox()).not.toBe(before);
    expect(refused.host.classList.contains('cursor-grabbing')).toBe(true);
    refused.pointer('pointerup', 140, 120, refused.region);
    expect(refused.onClick).not.toHaveBeenCalled();
  });

  it('without the hook a press on a region pans as it always did', () => {
    const { pointer, region, viewBox, onClick } = mountDrag('none');
    const fitted = viewBox();
    pointer('pointerdown', 100, 100, region);
    pointer('pointermove', 140, 120, region);
    pointer('pointerup', 140, 120, region);
    expect(viewBox()).not.toBe(fitted);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('a drag taken away is cancelled, not ended: by the browser, and by cancelDrag, after which the press does nothing more', () => {
    const browser = mountDrag(true);
    browser.pointer('pointerdown', 100, 100, browser.region);
    browser.pointer('pointermove', 140, 120, browser.region);
    browser.pointer('pointercancel', 140, 120);
    expect(browser.session.cancel).toHaveBeenCalledTimes(1);
    expect(browser.session.end).not.toHaveBeenCalled();

    const called = mountDrag(true);
    const fitted = called.viewBox();
    called.pointer('pointerdown', 100, 100, called.region);
    called.pointer('pointermove', 140, 120, called.region);
    called.view.cancelDrag();
    expect(called.session.cancel).toHaveBeenCalledTimes(1);
    called.pointer('pointermove', 180, 150);
    called.pointer('pointerup', 180, 150);
    expect(called.session.move).toHaveBeenCalledTimes(1);
    expect(called.session.end).not.toHaveBeenCalled();
    expect(called.viewBox()).toBe(fitted);
    expect(called.onClick).not.toHaveBeenCalled();
    // With no drag under way it does nothing.
    called.view.cancelDrag();
    expect(called.session.cancel).toHaveBeenCalledTimes(1);
  });

  it('toDrawing: a point of the window in the drawing\'s unit, at any pan and zoom', () => {
    const { view, svg, pointer, bare } = mountDrag('none');
    // Fitted: the drawing's corner is where the padding and the centring put it.
    const fitted = DrawingView.fitBox(SIZE, { width: 600, height: 400 }, PADDING);
    const scale = fitted.width / 600;
    expect(view.unitsPerPixel).toBeCloseTo(scale, 9);
    const corner = view.toDrawing(10 - fitted.x / scale, 20 - fitted.y / scale)!;
    expect(corner.x).toBeCloseTo(0, 9);
    expect(corner.y).toBeCloseTo(0, 9);
    const far = view.toDrawing(10 + (SIZE.width - fitted.x) / scale, 20 + (SIZE.height - fitted.y) / scale)!;
    expect(far.x).toBeCloseTo(SIZE.width, 9);
    expect(far.y).toBeCloseTo(SIZE.height, 9);
    // Zoomed about a point, that point of the drawing is still under it; panned, the drawing follows the hand.
    const under = view.toDrawing(250, 180)!;
    svg.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -400, clientX: 250, clientY: 180 }));
    expect(view.toDrawing(250, 180)!.x).toBeCloseTo(under.x, 9);
    expect(view.toDrawing(250, 180)!.y).toBeCloseTo(under.y, 9);
    pointer('pointerdown', 250, 180, bare);
    pointer('pointermove', 310, 150, bare);
    pointer('pointerup', 310, 150, bare);
    expect(view.toDrawing(310, 150)!.x).toBeCloseTo(under.x, 9);
    expect(view.toDrawing(310, 150)!.y).toBeCloseTo(under.y, 9);
  });

  it('toDrawing is null before any content', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = new DrawingView(host);
    expect(view.toDrawing(0, 0)).toBeNull();
    expect(view.unitsPerPixel).toBeNull();
  });
});
