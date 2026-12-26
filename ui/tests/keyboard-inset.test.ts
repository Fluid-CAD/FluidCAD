// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  KEYBOARD_INSET_VARIABLE, KEYBOARD_OPEN_ATTR, KeyboardInset, keyboardInsetOf, liftedTranslate,
  type KeyboardInsetEnv, type ViewportLike,
} from '../src/ui/keyboard-inset';

/**
 * The on-screen keyboard's inset: a tablet's
 * keyboard is laid over the page and only `visualViewport` says so. These
 * keep the arithmetic, what is published and to whom, and how a focused
 * field is brought out from under the keyboard. jsdom lays nothing out, so
 * every box here is given its rectangle by hand.
 */

/** A `visualViewport` that can be resized and panned as a keyboard does it. */
class FakeViewport extends EventTarget {
  height = 768;
  offsetTop = 0;
  scale = 1;

  set(next: Partial<Pick<FakeViewport, 'height' | 'offsetTop' | 'scale'>>, event: 'resize' | 'scroll' = 'resize'): void {
    Object.assign(this, next);
    this.dispatchEvent(new Event(event));
  }
}

const LAYOUT_HEIGHT = 768;

function mount(options: { app?: boolean; viewport?: FakeViewport | null } = {}) {
  const root = document.createElement('html');
  if (options.app !== false) {
    root.setAttribute('data-fluidcad-app', '');
  }
  const viewport = options.viewport === undefined ? new FakeViewport() : options.viewport;
  const published: number[] = [];
  let focused: Element | null = null;
  let onFocus: (() => void) | null = null;
  let onResize: (() => void) | null = null;
  const env: KeyboardInsetEnv = {
    root,
    viewport: viewport as unknown as ViewportLike | null,
    layoutHeight: () => LAYOUT_HEIGHT,
    activeElement: () => focused,
    onFocusIn: (fn) => {
      onFocus = fn;
      return () => {};
    },
    onWindowResize: (fn) => {
      onResize = fn;
      return () => {};
    },
    publish: px => published.push(px),
  };
  const keyboard = new KeyboardInset(env);
  keyboard.start();
  return {
    root, viewport: viewport!, keyboard, published,
    focus: (el: Element | null) => {
      focused = el;
      onFocus?.();
    },
    resizeWindow: () => onResize?.(),
  };
}

/** Give `el` a rectangle, as a browser's layout would. */
function place(el: Element, top: number, bottom: number): void {
  el.getBoundingClientRect = () => ({ top, bottom, left: 0, right: 100, width: 100, height: bottom - top, x: 0, y: top, toJSON: () => ({}) });
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('the keyboard inset\'s arithmetic', () => {
  it('is the layout viewport less the visual viewport and its offset', () => {
    expect(keyboardInsetOf(768, { height: 400, offsetTop: 0, scale: 1 })).toBe(368);
    // The browser panned the page up under the keyboard: less of the bottom is covered.
    expect(keyboardInsetOf(768, { height: 400, offsetTop: 120, scale: 1 })).toBe(248);
    expect(keyboardInsetOf(768, { height: 400, offsetTop: 368, scale: 1 })).toBe(0);
    expect(keyboardInsetOf(768, { height: 400.4, offsetTop: 0, scale: 1 })).toBe(368);
  });

  it('is zero with no keyboard, for anything too small to be one, and while the page is zoomed', () => {
    expect(keyboardInsetOf(768, { height: 768, offsetTop: 0, scale: 1 })).toBe(0);
    // A scrollbar the visual viewport leaves out, a bar part way through sliding.
    expect(keyboardInsetOf(768, { height: 753, offsetTop: 0, scale: 1 })).toBe(0);
    expect(keyboardInsetOf(768, { height: 721, offsetTop: 0, scale: 1 })).toBe(0);
    expect(keyboardInsetOf(768, { height: 720, offsetTop: 0, scale: 1 })).toBe(48);
    // A viewport taller than the layout (read mid-rotation) covers nothing.
    expect(keyboardInsetOf(768, { height: 1024, offsetTop: 0, scale: 1 })).toBe(0);
    // Zoomed in, the part outside the visual viewport is reached by panning: not a keyboard.
    expect(keyboardInsetOf(768, { height: 384, offsetTop: 0, scale: 2 })).toBe(0);
    expect(keyboardInsetOf(768, { height: 400, offsetTop: 0, scale: 1.005 })).toBe(368);
  });

  it('is never more than the window', () => {
    expect(keyboardInsetOf(300, { height: 0, offsetTop: -200, scale: 1 })).toBe(300);
  });
});

describe('the keyboard inset tracker', () => {
  it('publishes the inset on the page, to the value editors and to its listeners, and takes it back', () => {
    const h = mount();
    const heard: number[] = [];
    h.keyboard.onChange(px => heard.push(px));
    // No keyboard: the page is not touched at all.
    expect(h.root.style.getPropertyValue(KEYBOARD_INSET_VARIABLE)).toBe('');
    expect(h.root.hasAttribute(KEYBOARD_OPEN_ATTR)).toBe(false);
    expect(h.published).toEqual([]);

    h.viewport.set({ height: 400 });
    expect(h.keyboard.inset).toBe(368);
    expect(h.root.style.getPropertyValue(KEYBOARD_INSET_VARIABLE)).toBe('368px');
    expect(h.root.hasAttribute(KEYBOARD_OPEN_ATTR)).toBe(true);
    expect(h.published).toEqual([368]);
    expect(heard).toEqual([368]);

    // The same height again says nothing twice.
    h.viewport.set({ height: 400 });
    expect(heard).toEqual([368]);

    // The browser pans the visual viewport: a `scroll`, and a smaller strip covered.
    h.viewport.set({ offsetTop: 100 }, 'scroll');
    expect(h.root.style.getPropertyValue(KEYBOARD_INSET_VARIABLE)).toBe('268px');

    h.viewport.set({ height: 768, offsetTop: 0 });
    expect(h.keyboard.inset).toBe(0);
    expect(h.root.style.getPropertyValue(KEYBOARD_INSET_VARIABLE)).toBe('');
    expect(h.root.hasAttribute(KEYBOARD_OPEN_ATTR)).toBe(false);
    expect(h.published).toEqual([368, 268, 0]);
    expect(heard).toEqual([368, 268, 0]);
  });

  it('reads the viewport again when the window itself changes size', () => {
    const h = mount();
    h.viewport.height = 400;
    h.resizeWindow();
    expect(h.keyboard.inset).toBe(368);
  });

  it('does nothing on a page that is not the app, or in a browser with no visual viewport', () => {
    const embedded = mount({ app: false });
    embedded.viewport.set({ height: 400 });
    expect(embedded.keyboard.inset).toBe(0);
    expect(embedded.root.style.getPropertyValue(KEYBOARD_INSET_VARIABLE)).toBe('');
    expect(embedded.published).toEqual([]);

    const old = mount({ viewport: null });
    expect(old.keyboard.inset).toBe(0);
    expect(old.published).toEqual([]);
  });
});

describe('a field focused under the keyboard', () => {
  /** A list 300 px tall at the bottom of the window, holding a field `fieldTop` px down the page. */
  function scroller(fieldTop: number) {
    const list = document.createElement('div');
    list.style.overflowY = 'auto';
    Object.defineProperty(list, 'scrollHeight', { value: 900 });
    Object.defineProperty(list, 'clientHeight', { value: 300 });
    place(list, 468, 768);
    const field = document.createElement('input');
    place(field, fieldTop, fieldTop + 24);
    list.appendChild(field);
    document.body.appendChild(list);
    return { list, field };
  }

  it('is scrolled into the part of its list the keyboard leaves in sight', () => {
    const h = mount();
    const { list, field } = scroller(700);
    h.focus(field);
    // No keyboard: nothing moves.
    expect(list.scrollTop).toBe(0);

    // The keyboard takes 268 px: what shows ends at 500, less the 8 px kept clear.
    h.viewport.set({ height: 500 });
    expect(list.scrollTop).toBe(724 - 492);
  });

  it('is followed from field to field while the keyboard stays up', () => {
    const h = mount();
    const { list, field } = scroller(480);
    h.viewport.set({ height: 500 });
    // The keyboard was up before the focus came: the field (480 to 504) runs 12 px past what shows.
    h.focus(field);
    expect(list.scrollTop).toBe(504 - 492);
  });

  it('is not pushed out by the top to be shown at the bottom, and a field above the list\'s top comes down', () => {
    const h = mount();
    const tall = scroller(470);
    // A field taller than what shows: its top stays in sight.
    place(tall.field, 470, 700);
    h.viewport.set({ height: 500 });
    h.focus(tall.field);
    // The list's top edge is at 468: the field's top can rise 2 px to it, not the 208 its bottom asks for.
    expect(tall.list.scrollTop).toBe(2);

    document.body.innerHTML = '';
    const above = scroller(400);
    above.list.scrollTop = 200;
    h.focus(above.field);
    expect(above.list.scrollTop).toBe(200 - (468 - 400));
  });

  it('leaves alone a box that does not scroll for the user, and whatever is not typed into', () => {
    const h = mount();
    const clipped = scroller(700);
    clipped.list.style.overflowY = 'hidden';
    h.viewport.set({ height: 500 });
    h.focus(clipped.field);
    expect(clipped.list.scrollTop).toBe(0);

    document.body.innerHTML = '';
    const withButton = scroller(700);
    const button = document.createElement('button');
    place(button, 700, 724);
    withButton.list.appendChild(button);
    h.focus(button);
    expect(withButton.list.scrollTop).toBe(0);
    const checkbox = Object.assign(document.createElement('input'), { type: 'checkbox' });
    place(checkbox, 700, 724);
    withButton.list.appendChild(checkbox);
    h.focus(checkbox);
    expect(withButton.list.scrollTop).toBe(0);

    // The code editor keeps its own caret in sight.
    document.body.innerHTML = '';
    const code = scroller(700);
    const monaco = document.createElement('div');
    monaco.className = 'monaco-editor';
    const area = document.createElement('textarea');
    place(area, 700, 724);
    monaco.appendChild(area);
    code.list.appendChild(monaco);
    h.focus(area);
    expect(code.list.scrollTop).toBe(0);
  });

  /** A menu floating over the page with a Rename field in it, as a row menu has. */
  function menu(top: number, bottom: number, fieldTop: number) {
    const shell = document.createElement('div');
    shell.style.position = 'fixed';
    place(shell, top, bottom);
    const row = document.createElement('div');
    const field = document.createElement('input');
    place(field, fieldTop, fieldTop + 24);
    row.appendChild(field);
    shell.appendChild(row);
    document.body.appendChild(shell);
    return { shell, field };
  }

  it('lifts the menu or popover that holds it when there is nothing to scroll, and puts it back', () => {
    const h = mount();
    const { shell, field } = menu(560, 700, 660);
    h.focus(field);
    h.viewport.set({ height: 500 });
    // The field ends at 684 and may end at 492: the menu goes up 192 px.
    expect(shell.style.translate).toBe(liftedTranslate('', 192));

    // The keyboard leaves: the menu is where it was put.
    h.viewport.set({ height: 768 });
    expect(shell.style.translate ?? '').toBe('');
  });

  it('puts the menu back when the focus goes elsewhere, and never lifts it past the window\'s top', () => {
    const h = mount();
    h.viewport.set({ height: 500 });
    const first = menu(560, 700, 660);
    h.focus(first.field);
    expect(first.shell.style.translate).not.toBe('');
    h.focus(document.body);
    expect(first.shell.style.translate ?? '').toBe('');

    // A menu that starts 100 px down can rise 92 (8 px are kept at the top).
    const high = menu(100, 700, 660);
    h.focus(high.field);
    expect(high.shell.style.translate).toBe(liftedTranslate('', 92));
  });

  it('does not move a box as tall as the window: a backdrop or a docked panel is laid out by the stylesheet', () => {
    const h = mount();
    h.viewport.set({ height: 500 });
    const { shell, field } = menu(0, 768, 660);
    h.focus(field);
    expect(shell.style.translate ?? '').toBe('');
  });

  it('adds the lift to a translate the box already has', () => {
    expect(liftedTranslate('none', 40)).toBe('0px calc(0px - 40px)');
    expect(liftedTranslate('', 40)).toBe('0px calc(0px - 40px)');
    // Centred with `-translate-x-1/2`, as the popovers are.
    expect(liftedTranslate('-50%', 40)).toBe('-50% calc(0px - 40px)');
    expect(liftedTranslate('-50% 12px', 40)).toBe('-50% calc(12px - 40px)');
    expect(liftedTranslate('1px 2px 3px', 40)).toBe('1px calc(2px - 40px) 3px');
  });
});

describe('the page\'s own tracker', () => {
  it('is not started on a page that is not marked as the app (this test\'s document)', async () => {
    const spy = vi.spyOn(document.documentElement.style, 'setProperty');
    const { keyboardInset, onKeyboardInsetChange } = await import('../src/ui/keyboard-inset');
    expect(keyboardInset()).toBe(0);
    onKeyboardInsetChange(() => {})();
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});
