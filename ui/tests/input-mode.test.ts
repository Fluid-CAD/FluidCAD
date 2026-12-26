// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PALM_CONTACT_MIN_PX, PALM_GUARD_AFTER_PEN_MS,
  fingersOnlyNavigate, looksLikePalm, onInputModeChange, onPenArrive, parsePenModePreference, penIsDown, penJustLeft,
  penModeOn, penModePreference, penSeen, resetInputMode, resumeKeptPenMode, setPenMode, setPenModePreference,
} from '../src/input/input-mode';
import type { EngineClient } from '../src/engine-client';
import { DIALOG_DOCK_CLASS, PanelShell } from '../src/interactive/create-feature/panel-controls';
import { VIEW_SPHERE_INSET, VIEW_SPHERE_SIZE } from '../src/scene/view-sphere-box';
import { NormalViewButton, PEN_BUTTON_ATTR, PenModeToggle, SettingsPanel } from '../src/ui/settings-panel';
import { viewportChrome } from '../src/ui/viewport-chrome';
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
  // The suite's files share one page, and a dialog an earlier one showed and
  // never hid is still on this list: the column's layout goes by it.
  for (const id of viewportChrome.openDialogIds) {
    viewportChrome.setDialogOpen(id, false);
  }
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
  /** The column under the view sphere, and the button beside the sphere, as the viewer builds them. */
  function mount() {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const panel = new SettingsPanel(container, { savePreference: vi.fn() } as unknown as EngineClient, vi.fn());
    const column = panel.panelHost;
    const toggle = new PenModeToggle(container);
    const seat = toggle.element.parentElement!;
    /** Laid out at all: neither it nor what it is in is taken away. */
    const shown = () => {
      for (let el: HTMLElement | null = toggle.element; el; el = el.parentElement) {
        if (el.style.display === 'none') {
          return false;
        }
      }
      return true;
    };
    const circle = (title: string) => column.querySelector<HTMLButtonElement>(`button[title="${title}"]`)!;
    return { container, panel, column, toggle, seat, button: toggle.element, shown, circle };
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

  it('stands left of the view sphere, centred on the height its axes cross at, and not in the column under it', () => {
    const { container, column, seat, toggle } = mount();
    penTap();
    expect(seat.parentElement).toBe(container);
    expect(column.contains(seat)).toBe(false);
    // The sphere's box is 80 px wide and 10 px in from the scene's top right corner.
    expect([VIEW_SPHERE_SIZE, VIEW_SPHERE_INSET]).toEqual([80, 10]);
    expect(seat.style.top).toBe('calc(var(--fluidcad-chrome-top, 104px) + 50px)');
    expect(seat.classList.contains('-translate-y-1/2')).toBe(true);
    // Its right edge 8 px left of the box.
    expect(seat.style.right).toBe('calc(var(--fluidcad-scene-right, 0px) + 98px)');
    expect(seat.classList.contains('translate-x-1/2')).toBe(false);
    toggle.dispose();
  });

  it('is where it was while a dialog is docked under the sphere', () => {
    const { container, seat, shown, toggle } = mount();
    penTap();
    const place = () => [seat.className, seat.style.cssText, seat.parentElement === container, shown()];
    const before = place();
    viewportChrome.setDialogOpen('extrude', true);
    expect(place()).toEqual(before);
    viewportChrome.setDialogOpen('extrude', false);
    expect(place()).toEqual(before);
    toggle.dispose();
  });

  it('takes the sphere\'s own place in a view that hides it, level as before and centred over the column', () => {
    const { container, seat, shown, toggle } = mount();
    penTap();
    const level = seat.style.top;
    toggle.setSphereVisible(false);
    expect(shown()).toBe(true);
    expect(seat.style.right).toBe('calc(var(--fluidcad-scene-right, 0px) + 50px)');
    expect(seat.classList.contains('translate-x-1/2')).toBe(true);
    expect(seat.style.top).toBe(level);
    // Nothing has to make room beside a sphere that is not there.
    expect(container.hasAttribute(PEN_BUTTON_ATTR)).toBe(false);
    toggle.setSphereVisible(true);
    expect(seat.style.right).toBe('calc(var(--fluidcad-scene-right, 0px) + 98px)');
    expect(container.hasAttribute(PEN_BUTTON_ATTR)).toBe(true);
    toggle.dispose();
  });

  it('is an icon alone, and wears what the column\'s circles do, lit and not', () => {
    const { panel, button, toggle, circle } = mount();
    /** What a circle of the column wears, but for the gap to the one over it. */
    const worn = (title: string) => [...circle(title).classList].filter(name => name !== 'mt-2').join(' ');
    penTap();
    expect(button.textContent?.trim()).toBe('');
    expect(button.querySelectorAll('svg')).toHaveLength(1);
    // The parameters button latches too: the two are lit alike.
    panel.setParamsButtonActive(true);
    expect(button.className).toBe(worn('Toggle parameters'));
    expect(button.classList.contains('btn-primary')).toBe(true);
    button.click();
    panel.setParamsButtonActive(false);
    expect(button.className).toBe(worn('Toggle parameters'));
    expect(button.className).toBe(worn('Fit to view'));
    expect(button.classList.contains('btn-primary')).toBe(false);
    toggle.dispose();
  });

  it('names itself and says which way the mode is', () => {
    const { button, toggle } = mount();
    penTap();
    expect(button.getAttribute('aria-label')).toBe('Pen mode');
    expect(button.dataset.role).toBe('pen-mode');
    expect(button.title).toContain('fingers only move the view');
    toggle.dispose();
  });

  it('switches the mode off and on again, and stays on screen either way', () => {
    const { button, shown, toggle } = mount();
    penTap();
    button.click();
    expect(penModeOn()).toBe(false);
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(button.getAttribute('aria-label')).toBe('Pen mode');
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

  it('says on the viewer that it is there, for what has to keep clear of it, and only while it is', () => {
    const { container, button, toggle } = mount();
    const said = () => container.hasAttribute(PEN_BUTTON_ATTR);
    expect(said()).toBe(false);
    send('pointerdown', 'touch');
    expect(said()).toBe(false);
    penTap();
    expect(said()).toBe(true);
    // It is there with the mode off as well.
    button.click();
    expect(said()).toBe(true);
    toggle.dispose();
    expect(said()).toBe(false);
  });

  it('follows a switch made elsewhere, and goes with its viewer', () => {
    const { container, seat, button, toggle } = mount();
    penTap();
    setPenMode(false);
    expect(button.getAttribute('aria-pressed')).toBe('false');
    toggle.dispose();
    expect(container.contains(seat)).toBe(false);
    setPenMode(true);
    expect(button.getAttribute('aria-pressed')).toBe('false');
  });
});

describe('the circle that stays while a dialog is docked', () => {
  const VARIABLE = '--fluidcad-beside-dialog';
  let resized: (() => void)[] = [];
  let watched = new Set<Element>();
  const dialogs: PanelShell[] = [];

  beforeEach(() => {
    resized = [];
    watched = new Set();
    vi.stubGlobal('ResizeObserver', class {
      private readonly mine = new Set<Element>();
      constructor(callback: () => void) {
        resized.push(callback);
      }
      observe(el: Element): void {
        this.mine.add(el);
        watched.add(el);
      }
      disconnect(): void {
        this.mine.forEach(el => watched.delete(el));
        this.mine.clear();
      }
    });
  });

  afterEach(() => {
    dialogs.splice(0).forEach(dialog => dialog.destroy());
    vi.unstubAllGlobals();
  });

  function place(el: Element, left: number, right: number): void {
    el.getBoundingClientRect = () => ({ left, right, width: right - left }) as DOMRect;
  }

  function mount() {
    const container = document.createElement('div');
    document.body.appendChild(container);
    place(container, 0, 1180);
    const panel = new SettingsPanel(container, { savePreference: vi.fn() } as unknown as EngineClient, vi.fn());
    const normal = new NormalViewButton(panel.stayingHost, vi.fn());
    // Shown to a finger, while there is a sketch to look straight at.
    normal.setNeeded(true);
    send('pointerdown', 'touch');
    const [circles, staying] = [...panel.panelHost.children] as HTMLElement[];
    /** A real dialog, its box `width` wide against the 16 px it keeps from the container's edge. */
    const dialog = (id: string, width: number) => {
      const shell = new PanelShell(container, id, id, 'icons/extrude.png', 'inside');
      dialogs.push(shell);
      const box = document.getElementById(id)!.querySelector('[data-role="box"]')!;
      place(box, 1164 - width, 1164);
      return { shell, box };
    };
    const beside = () => staying.style.getPropertyValue(VARIABLE);
    return { container, panel, normal, circles, staying, dialog, beside };
  }

  it('stays, the same button, when the other circles step aside', () => {
    const { panel, normal, circles, staying, dialog } = mount();
    const before = normal.element.className;
    const { shell } = dialog('extrude', 240);
    shell.show();
    expect(circles.style.display).toBe('none');
    expect([...staying.children]).toEqual([normal.element]);
    expect([normal.element, staying, panel.panelHost].map(el => el.style.display)).toEqual(['', '', '']);
    expect(normal.element.className).toBe(before);
    shell.hide();
    expect(circles.style.display).toBe('');
    expect(staying.className).toBe(circles.className);
    expect(panel.panelHost.className.split(' ')).not.toContain('sm:contents');
    normal.dispose();
  });

  it('takes its top from where the dialogs take theirs, and leaves a bottom sheet\'s layout to the column', () => {
    const { panel, normal, staying, dialog } = mount();
    dialog('extrude', 240).shell.show();
    const top = 'sm:top-[var(--fluidcad-dialog-top,196px)]';
    const classes = staying.className.split(' ');
    expect(DIALOG_DOCK_CLASS.split(' ')).toEqual(expect.arrayContaining(['fluidcad-dialog-dock', top]));
    expect(classes).toEqual(expect.arrayContaining(['fluidcad-dialog-dock', top, 'sm:absolute', 'sm:-mt-2']));
    // A circle of the column has 8 px over it: taken back, its own top is the dialog's.
    expect(normal.element.classList.contains('mt-2')).toBe(true);
    // Below `sm:` it is the foot of a column that is still there.
    expect(classes.filter(name => !name.includes('sm:'))).toEqual(['flex', 'flex-col', 'items-end', 'fluidcad-dialog-dock']);
    expect(panel.panelHost.className.split(' ')).toEqual(expect.arrayContaining(['absolute', 'flex', 'sm:contents']));
    normal.dispose();
  });

  it('stands 8 px left of the dialog, whichever is open and however wide', () => {
    const { normal, dialog, beside } = mount();
    const common = dialog('extrude', 240);
    const wider = dialog('repeat', 288);
    expect(beside()).toBe('');
    common.shell.show();
    expect(beside()).toBe('264px');
    // One hands over to the other: both are open for a moment.
    wider.shell.show();
    expect(beside()).toBe('312px');
    common.shell.hide();
    expect(beside()).toBe('312px');
    wider.shell.hide();
    expect(beside()).toBe('');
    normal.dispose();
  });

  it('goes left of a card the dialog floats beside itself, as the card comes and goes', () => {
    const { normal, dialog, beside } = mount();
    const { shell, box } = dialog('hole', 272);
    const card = shell.addSideCard();
    place(card, 0, 0);
    shell.show();
    expect(beside()).toBe('296px');
    expect([...watched]).toEqual(expect.arrayContaining([box, card]));
    place(card, 660, 884);
    resized.forEach(tell => tell());
    expect(beside()).toBe('528px');
    place(card, 0, 0);
    resized.forEach(tell => tell());
    expect(beside()).toBe('296px');
    normal.dispose();
  });

  it('is gone with its viewer, which then follows no dialog', () => {
    const { panel, normal, circles, staying, dialog } = mount();
    const { shell, box } = dialog('extrude', 240);
    shell.show();
    normal.dispose();
    panel.dispose();
    expect(staying.children).toHaveLength(0);
    expect(watched.has(box)).toBe(false);
    shell.hide();
    expect(circles.style.display).toBe('none');
  });
});
