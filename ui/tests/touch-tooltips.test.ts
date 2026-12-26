// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { longPressMs } from '../src/input/pointer-kind';
import { TOOLTIP_LINGER_MS, TOUCH_POINTER_ATTR, holdTooltipOnLongPress } from '../src/ui/touch-tooltips';

/**
 * Tooltips under a finger: a tap leaves the
 * tapped button `:hover`, and its tooltip stood there until the next tap.
 * While a finger is the pointer in use the page says so and the stylesheet
 * shows no tooltip for a hover; a long press reads one instead.
 */

const root = document.documentElement;

function use(pointerType: 'mouse' | 'touch' | 'pen', type = 'pointerdown'): void {
  window.dispatchEvent(new PointerEvent(type, { pointerType }));
}

/** A rail button in its tooltip host. */
function host(tip: string | null = 'Feature tree') {
  const wrap = document.createElement('span');
  wrap.className = 'tooltip tooltip-right';
  if (tip !== null) {
    wrap.dataset.tip = tip;
  }
  const button = document.createElement('button');
  const clicks = vi.fn();
  button.addEventListener('click', clicks);
  wrap.appendChild(button);
  document.body.appendChild(wrap);
  return { wrap, button, clicks };
}

function event(type: string, pointerType: string, init: PointerEventInit = {}): PointerEvent {
  return new PointerEvent(type, { pointerId: 3, pointerType, isPrimary: true, button: 0, bubbles: true, cancelable: true, clientX: 20, clientY: 20, ...init });
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  use('mouse');
  root.removeAttribute('data-fluidcad-app');
  root.removeAttribute(TOUCH_POINTER_ATTR);
  document.body.innerHTML = '';
});

describe('the mark for a finger in use', () => {
  it('is on the app\'s page while a finger is the pointer in use, and off again when a mouse or a pen moves', () => {
    root.setAttribute('data-fluidcad-app', '');
    use('touch');
    expect(root.hasAttribute(TOUCH_POINTER_ATTR)).toBe(true);
    // A mouse picked up again: hover works as it always did, without a click.
    use('mouse', 'pointermove');
    expect(root.hasAttribute(TOUCH_POINTER_ATTR)).toBe(false);
    use('touch');
    // A pen hovers: its tooltips are its own.
    use('pen', 'pointermove');
    expect(root.hasAttribute(TOUCH_POINTER_ATTR)).toBe(false);
  });

  it('is never put on a page that is not the app', () => {
    use('touch');
    expect(root.hasAttribute(TOUCH_POINTER_ATTR)).toBe(false);
  });
});

describe('a long press on a control with a tooltip', () => {
  it('shows the tooltip while the finger rests and a moment after the lift, and does not press the control', () => {
    const h = host();
    holdTooltipOnLongPress(h.wrap);
    h.button.dispatchEvent(event('pointerdown', 'touch'));
    vi.advanceTimersByTime(longPressMs('touch') - 10);
    expect(h.wrap.classList.contains('tooltip-open')).toBe(false);
    vi.advanceTimersByTime(20);
    expect(h.wrap.classList.contains('tooltip-open')).toBe(true);
    // Held as long as one likes.
    vi.advanceTimersByTime(5000);
    expect(h.wrap.classList.contains('tooltip-open')).toBe(true);

    h.button.dispatchEvent(event('pointerup', 'touch'));
    // The click the lift sends is the tooltip's, not the button's.
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    h.button.dispatchEvent(click);
    expect(h.clicks).not.toHaveBeenCalled();
    vi.advanceTimersByTime(TOOLTIP_LINGER_MS - 10);
    expect(h.wrap.classList.contains('tooltip-open')).toBe(true);
    vi.advanceTimersByTime(20);
    expect(h.wrap.classList.contains('tooltip-open')).toBe(false);
  });

  it('gives the button its press back where a tap\'s lift is heard only after the tooltip showed', () => {
    const h = host();
    holdTooltipOnLongPress(h.wrap);
    const downAt = Date.now();
    h.button.dispatchEvent(event('pointerdown', 'touch'));
    vi.advanceTimersByTime(longPressMs('touch') + 100);
    expect(h.wrap.classList.contains('tooltip-open')).toBe(true);
    const up = event('pointerup', 'touch');
    Object.defineProperty(up, 'timeStamp', { value: downAt + 73 });
    h.button.dispatchEvent(up);
    expect(h.wrap.classList.contains('tooltip-open')).toBe(false);
    h.button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(h.clicks).toHaveBeenCalledTimes(1);
  });

  it('leaves a plain tap the control\'s own, with no tooltip left behind', () => {
    const h = host();
    holdTooltipOnLongPress(h.wrap);
    h.button.dispatchEvent(event('pointerdown', 'touch'));
    vi.advanceTimersByTime(100);
    h.button.dispatchEvent(event('pointerup', 'touch'));
    h.button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(h.clicks).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(5000);
    expect(h.wrap.classList.contains('tooltip-open')).toBe(false);
  });

  it('is for a finger or a pen: a mouse has its hover', () => {
    const h = host();
    holdTooltipOnLongPress(h.wrap);
    h.button.dispatchEvent(event('pointerdown', 'mouse'));
    vi.advanceTimersByTime(5000);
    expect(h.wrap.classList.contains('tooltip-open')).toBe(false);

    h.button.dispatchEvent(event('pointerup', 'mouse'));
    h.button.dispatchEvent(event('pointerdown', 'pen'));
    vi.advanceTimersByTime(longPressMs('pen') + 10);
    expect(h.wrap.classList.contains('tooltip-open')).toBe(true);
  });

  it('with nothing to read is the control\'s own press, click and all', () => {
    const h = host(null);
    holdTooltipOnLongPress(h.wrap);
    h.button.dispatchEvent(event('pointerdown', 'touch'));
    vi.advanceTimersByTime(longPressMs('touch') + 10);
    expect(h.wrap.classList.contains('tooltip-open')).toBe(false);
    h.button.dispatchEvent(event('pointerup', 'touch'));
    h.button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(h.clicks).toHaveBeenCalledTimes(1);
  });

  it('closes at once when detached', () => {
    const h = host();
    const detach = holdTooltipOnLongPress(h.wrap);
    h.button.dispatchEvent(event('pointerdown', 'touch'));
    vi.advanceTimersByTime(longPressMs('touch') + 10);
    expect(h.wrap.classList.contains('tooltip-open')).toBe(true);
    detach();
    expect(h.wrap.classList.contains('tooltip-open')).toBe(false);
  });
});
