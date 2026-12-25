// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import {
  COARSE_POINTER_MAX_PIXEL_RATIO, PIXEL_RATIO_CAP_KEY, PIXEL_RATIO_CAP_PARAM, parsePixelRatioCap, renderPixelRatio,
} from '../src/scene/render-pixel-ratio';
import { guardCanvasTouch } from '../src/input/canvas-touch-guard';

// The 3D view renders at the screen's own pixel ratio, as it always has,
// except on a dense screen of a device with a finger or a pen: the drawing
// buffer grows with the square of the ratio, and a tablet pays for it.

const fine = (devicePixelRatio: number, override: string | null = null) =>
  renderPixelRatio({ devicePixelRatio, coarsePointer: false, override });
const coarse = (devicePixelRatio: number, override: string | null = null) =>
  renderPixelRatio({ devicePixelRatio, coarsePointer: true, override });

describe('the pixel ratio the view renders at', () => {
  it('is the screen\'s own on a device with no finger or pen, however dense', () => {
    for (const ratio of [1, 1.25, 1.5, 2, 2.5, 3, 4]) {
      expect(fine(ratio)).toBe(ratio);
    }
  });

  it('is the screen\'s own on a tablet up to the cap: an iPad at 2 is as it was', () => {
    expect(COARSE_POINTER_MAX_PIXEL_RATIO).toBe(2);
    for (const ratio of [1, 1.5, 2]) {
      expect(coarse(ratio)).toBe(ratio);
    }
  });

  it('is held at the cap on a denser tablet', () => {
    expect(coarse(2.625)).toBe(2);
    expect(coarse(3)).toBe(2);
    expect(coarse(4)).toBe(2);
  });

  it('an override is the highest ratio on any device, and never raises the screen\'s own', () => {
    expect(coarse(3, '1.5')).toBe(1.5);
    expect(fine(3, '1.5')).toBe(1.5);
    expect(fine(2, '1')).toBe(1);
    expect(coarse(2, '3')).toBe(2);
    expect(coarse(3, '2.5')).toBe(2.5);
  });

  it('an override of none, or one above the screen\'s ratio, renders a dense tablet as before the cap', () => {
    expect(coarse(3, 'none')).toBe(3);
    expect(coarse(3, ' NONE ')).toBe(3);
    expect(coarse(3, '8')).toBe(3);
  });

  it('an override that is not a figure a view could render at is no override', () => {
    for (const bad of ['', '  ', 'two', '0', '-1', '0.1', 'NaN', 'Infinity']) {
      expect(parsePixelRatioCap(bad)).toBeNull();
      expect(coarse(3, bad)).toBe(2);
      expect(fine(3, bad)).toBe(3);
    }
    expect(parsePixelRatioCap(null)).toBeNull();
    expect(parsePixelRatioCap(undefined)).toBeNull();
  });

  it('falls back to 1 where the screen reports no ratio', () => {
    expect(fine(0)).toBe(1);
    expect(fine(Number.NaN)).toBe(1);
  });
});

describe('the ratio as the page gives it', () => {
  const ratio = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');
  const matchMedia = window.matchMedia;

  function device(devicePixelRatio: number, coarsePointer: boolean): void {
    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: devicePixelRatio });
    window.matchMedia = ((query: string) => ({ matches: coarsePointer && query === '(any-pointer: coarse)' })) as typeof window.matchMedia;
  }

  afterEach(() => {
    if (ratio) {
      Object.defineProperty(window, 'devicePixelRatio', ratio);
    } else {
      delete (window as { devicePixelRatio?: number }).devicePixelRatio;
    }
    window.matchMedia = matchMedia;
    localStorage.removeItem(PIXEL_RATIO_CAP_KEY);
    history.replaceState(null, '', location.pathname);
  });

  it('reads the device: any coarse pointer, not the primary one', () => {
    device(3, true);
    expect(renderPixelRatio()).toBe(2);
    device(3, false);
    expect(renderPixelRatio()).toBe(3);
  });

  it('takes the override from storage, and from the address before it', () => {
    device(3, true);
    localStorage.setItem(PIXEL_RATIO_CAP_KEY, '1.5');
    expect(renderPixelRatio()).toBe(1.5);
    history.replaceState(null, '', `${location.pathname}?${PIXEL_RATIO_CAP_PARAM}=none`);
    expect(renderPixelRatio()).toBe(3);
    // An address that says nothing usable leaves the storage in charge.
    history.replaceState(null, '', `${location.pathname}?${PIXEL_RATIO_CAP_PARAM}=lots`);
    expect(renderPixelRatio()).toBe(1.5);
  });
});

// The same canvas, guarded against what a tablet's browser would do with a
// gesture on it: Scribble, a selection, the callout.
describe('the canvas keeps its touches', () => {
  function touchMove(cancelable = true): Event {
    return new Event('touchmove', { bubbles: true, cancelable });
  }

  it('prevents the default of a touchmove on the canvas, and only there', () => {
    const canvas = document.createElement('canvas');
    const beside = document.createElement('div');
    document.body.append(canvas, beside);
    const release = guardCanvasTouch(canvas);
    const on = touchMove();
    canvas.dispatchEvent(on);
    expect(on.defaultPrevented).toBe(true);
    const off = touchMove();
    beside.dispatchEvent(off);
    expect(off.defaultPrevented).toBe(false);
    release();
    canvas.remove();
    beside.remove();
  });

  it('asks for a listener that is not passive: a passive one could prevent nothing', () => {
    const canvas = document.createElement('canvas');
    const asked: unknown[] = [];
    const add = canvas.addEventListener.bind(canvas);
    canvas.addEventListener = ((type: string, listener: EventListener, options?: unknown) => {
      if (type === 'touchmove') {
        asked.push(options);
      }
      add(type, listener, options as AddEventListenerOptions);
    }) as typeof canvas.addEventListener;
    guardCanvasTouch(canvas)();
    expect(asked).toEqual([{ passive: false }]);
  });

  it('leaves alone a move the browser has already made its own', () => {
    const canvas = document.createElement('canvas');
    const release = guardCanvasTouch(canvas);
    const e = touchMove(false);
    expect(() => canvas.dispatchEvent(e)).not.toThrow();
    expect(e.defaultPrevented).toBe(false);
    release();
  });

  it('lets the pointer events of the same gesture through untouched', () => {
    const canvas = document.createElement('canvas');
    const release = guardCanvasTouch(canvas);
    for (const type of ['pointerdown', 'pointermove', 'pointerup']) {
      const e = new PointerEvent(type, { bubbles: true, cancelable: true, pointerType: 'touch' });
      canvas.dispatchEvent(e);
      expect(e.defaultPrevented).toBe(false);
    }
    release();
  });

  it('a press held on the canvas selects nothing, and the guard takes back what it set', () => {
    const canvas = document.createElement('canvas');
    const release = guardCanvasTouch(canvas);
    expect(canvas.style.getPropertyValue('user-select')).toBe('none');
    release();
    expect(canvas.style.getPropertyValue('user-select')).toBe('');
    const after = touchMove();
    canvas.dispatchEvent(after);
    expect(after.defaultPrevented).toBe(false);
  });
});
