// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PALM_CONTACT_MIN_PX, PALM_GUARD_AFTER_PEN_MS,
  fingersOnlyNavigate, looksLikePalm, onInputModeChange, onPenArrive, parsePenModePreference, penIsDown, penJustLeft,
  penModeOn, penModePreference, penSeen, resetInputMode, resumeKeptPenMode, setPenMode, setPenModePreference,
} from '../src/input/input-mode';
import { PenModeToggle } from '../src/ui/viewport-chrome';
import type { PointerKind } from '../src/input/pointer-kind';

// The pen acts on the model, fingers move the view: "pen mode". It switches
// on at the first pen contact, and from then on it is the user's to switch,
// with a button that was not there before.

function pointer(type: string, kind: PointerKind, id = 1, init: PointerEventInit = {}): PointerEvent {
  return new PointerEvent(type, { bubbles: true, cancelable: true, pointerType: kind, pointerId: id, ...init });
}

function send(type: string, kind: PointerKind, id = 1, init: PointerEventInit = {}): void {
  document.body.dispatchEvent(pointer(type, kind, id, init));
}

function penTap(): void {
  send('pointerdown', 'pen', 4);
  send('pointerup', 'pen', 4);
}

beforeEach(() => {
  resetInputMode();
});

afterEach(() => {
  resetInputMode();
  // The suite shares one window: leave it believing in a mouse.
  send('pointerdown', 'mouse');
  document.body.innerHTML = '';
});

describe('pen mode', () => {
  it('is off, with no pen seen, where only a mouse and fingers have touched the page', () => {
    send('pointerdown', 'mouse');
    send('pointerdown', 'touch');
    expect(penSeen()).toBe(false);
    expect(penModeOn()).toBe(false);
    expect(fingersOnlyNavigate()).toBe(false);
  });

  it('switches on at the first pen contact, not at a hover', () => {
    send('pointermove', 'pen', 4, { buttons: 0 });
    expect(penSeen()).toBe(false);
    send('pointerdown', 'pen', 4);
    expect(penSeen()).toBe(true);
    expect(penModeOn()).toBe(true);
    expect(fingersOnlyNavigate()).toBe(true);
  });

  it('stays on while fingers and a mouse are used after the pen', () => {
    penTap();
    send('pointerdown', 'touch');
    send('pointerdown', 'mouse');
    expect(penModeOn()).toBe(true);
  });

  it('stays off once the user has switched it off, whatever the pen does next', () => {
    penTap();
    setPenMode(false);
    penTap();
    send('pointermove', 'pen', 4, { buttons: 0 });
    expect(penModeOn()).toBe(false);
    expect(penSeen()).toBe(true);
    setPenMode(true);
    expect(penModeOn()).toBe(true);
  });

  it('tells its subscribers when a pen is first seen and at every switch, and at nothing else', () => {
    const heard = vi.fn();
    const stop = onInputModeChange(heard);
    send('pointerdown', 'touch');
    expect(heard).toHaveBeenCalledTimes(0);
    penTap();
    expect(heard).toHaveBeenCalledTimes(1);
    penTap();
    setPenMode(true);
    expect(heard).toHaveBeenCalledTimes(1);
    setPenMode(false);
    expect(heard).toHaveBeenCalledTimes(2);
    stop();
    setPenMode(true);
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it('knows while a pen is in contact, through a lift and through a cancel', () => {
    expect(penIsDown()).toBe(false);
    send('pointerdown', 'pen', 4);
    expect(penIsDown()).toBe(true);
    send('pointerup', 'touch', 1);
    expect(penIsDown()).toBe(true);
    send('pointerup', 'pen', 4);
    expect(penIsDown()).toBe(false);
    send('pointerdown', 'pen', 4);
    send('pointercancel', 'pen', 4);
    expect(penIsDown()).toBe(false);
  });
});

describe('where the pen is', () => {
  const hover = { buttons: 0 };

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('a pen arrives when it comes into range and when it touches down, not while it moves on above the glass', () => {
    const arrived = vi.fn();
    const stop = onPenArrive(arrived);
    send('pointermove', 'pen', 4, hover);
    expect(arrived).toHaveBeenCalledTimes(1);
    send('pointermove', 'pen', 4, hover);
    send('pointermove', 'pen', 4, hover);
    expect(arrived).toHaveBeenCalledTimes(1);
    send('pointerdown', 'pen', 4);
    expect(arrived).toHaveBeenCalledTimes(2);
    // Writing, lifting and hovering on: still here.
    send('pointermove', 'pen', 4, { buttons: 1 });
    send('pointerup', 'pen', 4);
    send('pointermove', 'pen', 4, hover);
    expect(arrived).toHaveBeenCalledTimes(2);
    // Out of range and back.
    send('pointerout', 'pen', 4, hover);
    send('pointermove', 'pen', 4, hover);
    expect(arrived).toHaveBeenCalledTimes(3);
    stop();
    send('pointerdown', 'pen', 4);
    expect(arrived).toHaveBeenCalledTimes(3);
  });

  it('a pen passing from one element to another has not left; a mouse and a finger never arrive', () => {
    const arrived = vi.fn();
    const stop = onPenArrive(arrived);
    send('pointermove', 'mouse', 1, hover);
    send('pointerdown', 'touch', 2);
    send('pointermove', 'touch', 2);
    expect(arrived).toHaveBeenCalledTimes(0);
    send('pointermove', 'pen', 4, hover);
    send('pointerout', 'pen', 4, { ...hover, relatedTarget: document.body });
    send('pointermove', 'pen', 4, hover);
    expect(arrived).toHaveBeenCalledTimes(1);
    stop();
  });

  it('the mode is already the pen\'s when its first contact is announced', () => {
    const modes: boolean[] = [];
    const stop = onPenArrive(() => modes.push(penModeOn()));
    send('pointerdown', 'pen', 4);
    expect(modes).toEqual([true]);
    stop();
  });

  it('a pen has just left for a moment after it lifts, is cancelled or leaves range, and not while one is down', () => {
    expect(penJustLeft()).toBe(false);
    send('pointerdown', 'pen', 4);
    expect(penJustLeft()).toBe(false);
    send('pointerup', 'pen', 4);
    expect(penJustLeft()).toBe(true);
    vi.advanceTimersByTime(PALM_GUARD_AFTER_PEN_MS - 1);
    expect(penJustLeft()).toBe(true);
    vi.advanceTimersByTime(2);
    expect(penJustLeft()).toBe(false);

    send('pointerdown', 'pen', 4);
    send('pointercancel', 'pen', 4);
    expect(penJustLeft()).toBe(true);
    send('pointerdown', 'pen', 4);
    expect(penJustLeft()).toBe(false);
    send('pointerup', 'pen', 4);
    vi.advanceTimersByTime(PALM_GUARD_AFTER_PEN_MS + 1);

    // Hovering only, then out of range.
    send('pointermove', 'pen', 4, hover);
    expect(penJustLeft()).toBe(false);
    send('pointerout', 'pen', 4, hover);
    expect(penJustLeft()).toBe(true);
    // A finger's lift, and a mouse leaving the window, say nothing of the pen.
    vi.advanceTimersByTime(PALM_GUARD_AFTER_PEN_MS + 1);
    send('pointerup', 'touch', 2);
    send('pointerout', 'mouse', 1, hover);
    expect(penJustLeft()).toBe(false);
  });

  it('a pen that leaves range without a lift being heard is no longer down', () => {
    send('pointerdown', 'pen', 4);
    send('pointerout', 'pen', 4, hover);
    expect(penIsDown()).toBe(false);
  });
});

describe('a contact too wide for a fingertip', () => {
  const touch = (width?: number, height?: number) => pointer('pointerdown', 'touch', 1, { width, height });

  it('is told by its larger side, from the figure up', () => {
    expect(looksLikePalm(touch(PALM_CONTACT_MIN_PX, 20))).toBe(true);
    expect(looksLikePalm(touch(40, PALM_CONTACT_MIN_PX + 80))).toBe(true);
    expect(looksLikePalm(touch(PALM_CONTACT_MIN_PX - 1, PALM_CONTACT_MIN_PX - 1))).toBe(false);
  });

  it('is not what a platform reports where it measures nothing, nor a fingertip or a flat thumb', () => {
    expect(looksLikePalm(touch())).toBe(false);
    expect(looksLikePalm(touch(1, 1))).toBe(false);
    expect(looksLikePalm(touch(23, 23))).toBe(false);
    expect(looksLikePalm(touch(48, 44))).toBe(false);
    expect(looksLikePalm(touch(90, 70))).toBe(false);
  });

  it('is never a pen or a mouse, whatever size they report', () => {
    for (const kind of ['pen', 'mouse'] as const) {
      expect(looksLikePalm(pointer('pointerdown', kind, 1, { width: 300, height: 300 }))).toBe(false);
    }
  });
});

describe('the user\'s switch, kept', () => {
  const KEY = 'fluidcad-pen-mode';

  beforeEach(() => {
    // The app's own page: the only one that keeps the choice in storage.
    document.documentElement.setAttribute('data-fluidcad-app', '');
    localStorage.removeItem(KEY);
  });

  afterEach(() => {
    resetInputMode();
    document.documentElement.removeAttribute('data-fluidcad-app');
    localStorage.removeItem(KEY);
  });

  it('reads any value as a preference, auto for whatever is not one', () => {
    expect(parsePenModePreference('on')).toBe('on');
    expect(parsePenModePreference('off')).toBe('off');
    expect(parsePenModePreference('auto')).toBe('auto');
    expect(parsePenModePreference(true)).toBe('auto');
    expect(parsePenModePreference(undefined)).toBe('auto');
  });

  it('is auto until the switch is touched: the mode coming on by itself is no choice and keeps nothing', () => {
    expect(penModePreference()).toBe('auto');
    penTap();
    expect(penModeOn()).toBe(true);
    expect(penModePreference()).toBe('auto');
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('a flip is the choice, and is kept for the next page', () => {
    penTap();
    setPenMode(false);
    expect(penModePreference()).toBe('off');
    expect(localStorage.getItem(KEY)).toBe('off');
    setPenMode(true);
    expect(penModePreference()).toBe('on');
    expect(localStorage.getItem(KEY)).toBe('on');
  });

  it('a page that begins with the mode left off stays off at the first pen contact, and shows its button from then', () => {
    localStorage.setItem(KEY, 'off');
    resumeKeptPenMode();
    expect(penModePreference()).toBe('off');
    expect(penSeen()).toBe(false);
    penTap();
    expect(penModeOn()).toBe(false);
    expect(penSeen()).toBe(true);
  });

  it('a page that begins with the mode left on has it on, and its button, before any pen', () => {
    const heard = vi.fn();
    const stop = onInputModeChange(heard);
    localStorage.setItem(KEY, 'on');
    resumeKeptPenMode();
    expect(penModeOn()).toBe(true);
    expect(fingersOnlyNavigate()).toBe(true);
    expect(penSeen()).toBe(true);
    expect(heard).toHaveBeenCalledTimes(1);
    stop();
  });

  it('the saved preference has the last word, and auto goes by whether a pen was seen', () => {
    localStorage.setItem(KEY, 'on');
    resumeKeptPenMode();
    setPenModePreference('auto');
    expect(penModeOn()).toBe(false);
    expect(localStorage.getItem(KEY)).toBeNull();
    penTap();
    expect(penModeOn()).toBe(true);
    setPenModePreference('off');
    expect(penModeOn()).toBe(false);
    expect(localStorage.getItem(KEY)).toBe('off');
    setPenModePreference('auto');
    expect(penModeOn()).toBe(true);
  });

  it('a kept value that is not a choice is as good as none', () => {
    localStorage.setItem(KEY, 'sometimes');
    resumeKeptPenMode();
    expect(penModePreference()).toBe('auto');
    expect(penModeOn()).toBe(false);
  });

  it('a viewer in a page that is not the app keeps nothing in that page\'s storage, and reads nothing from it', () => {
    document.documentElement.removeAttribute('data-fluidcad-app');
    localStorage.setItem(KEY, 'on');
    resumeKeptPenMode();
    expect(penModeOn()).toBe(false);
    localStorage.removeItem(KEY);
    penTap();
    setPenMode(false);
    expect(penModePreference()).toBe('off');
    expect(localStorage.getItem(KEY)).toBeNull();
  });
});

describe('the pen mode button', () => {
  function mount() {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const toggle = new PenModeToggle(container);
    const shown = () => toggle.element.parentElement!.style.display !== 'none';
    return { container, toggle, button: toggle.element, shown };
  }

  it('is not shown until a pen has touched the screen', () => {
    const { button, shown, toggle } = mount();
    expect(shown()).toBe(false);
    send('pointerdown', 'touch');
    expect(shown()).toBe(false);
    penTap();
    expect(shown()).toBe(true);
    expect(button.getAttribute('aria-pressed')).toBe('true');
    toggle.dispose();
  });

  it('names itself and says which way the mode is', () => {
    const { button, toggle } = mount();
    penTap();
    expect(button.getAttribute('aria-label')).toBe('Pen mode');
    expect(button.dataset.role).toBe('pen-mode');
    expect(button.textContent?.trim()).toBe('Pen mode');
    expect(button.title).toContain('fingers only move the view');
    expect(button.querySelector('svg')).not.toBeNull();
    toggle.dispose();
  });

  it('switches the mode off and on again, and stays on screen either way', () => {
    const { button, shown, toggle } = mount();
    penTap();
    button.click();
    expect(penModeOn()).toBe(false);
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(button.textContent?.trim()).toBe('Pen mode off');
    expect(button.title).toContain('fingers select');
    expect(shown()).toBe(true);
    button.click();
    expect(penModeOn()).toBe(true);
    expect(button.getAttribute('aria-pressed')).toBe('true');
    toggle.dispose();
  });

  it('is shown from the start where the mode was left on, with no pen yet', () => {
    setPenModePreference('on');
    const { button, shown, toggle } = mount();
    expect(shown()).toBe(true);
    expect(button.getAttribute('aria-pressed')).toBe('true');
    toggle.dispose();
  });

  it('follows a switch made elsewhere, and goes with its viewer', () => {
    const { container, button, toggle } = mount();
    penTap();
    setPenMode(false);
    expect(button.getAttribute('aria-pressed')).toBe('false');
    toggle.dispose();
    expect(container.children).toHaveLength(0);
    setPenMode(true);
    expect(button.getAttribute('aria-pressed')).toBe('false');
  });
});
