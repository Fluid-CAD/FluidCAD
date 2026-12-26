// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LeftSlot, type LeftSlotOccupant } from '../src/ui/left-slot';

// The left slot beside the rail (agent-chat plan §10.1): occupants register
// a close(), taking the slot closes the others, and they share one width,
// clamped to keep 280 px of scene, covering the scene below 640 px. The
// code editor and the Hub panel are its occupants today.

const root = document.documentElement;
const variable = () => root.style.getPropertyValue('--fluidcad-editor-width');
const animating = () => root.classList.contains('fluidcad-editor-animating');

afterEach(() => {
  vi.unstubAllGlobals();
  root.style.removeProperty('--fluidcad-editor-width');
  root.style.removeProperty('--fluidcad-rail-width');
  root.style.removeProperty('--fluidcad-tree-width');
  root.classList.remove('fluidcad-editor-animating');
  document.body.innerHTML = '';
});

/** An occupant as the panels are: open or not, closing through the slot. */
function occupant(slot: LeftSlot, name: string, log: string[], minWidth = 280) {
  const el = document.createElement('div');
  document.body.appendChild(el);
  let open = false;
  const self: LeftSlotOccupant & { el: HTMLElement; show(): void; isOpen(): boolean } = {
    el,
    show: () => {
      slot.take(self, { el, minWidth });
      open = true;
      log.push(`${name} open`);
    },
    close: () => {
      log.push(`${name} close`);
      if (!open) {
        return;
      }
      open = false;
      slot.release(self);
    },
    isOpen: () => open,
  };
  slot.register(self);
  return self;
}

function drag(handle: HTMLElement, from: number, to: number): void {
  handle.dispatchEvent(new MouseEvent('pointerdown', { clientX: from, bubbles: true }));
  handle.dispatchEvent(new MouseEvent('pointermove', { clientX: to, bubbles: true }));
  handle.dispatchEvent(new MouseEvent('pointerup', { clientX: to, bubbles: true }));
}

/** One event of a finger on the handle: pointer `pointerId`, at `clientX`. */
function touch(handle: HTMLElement, type: string, clientX: number, pointerId = 1): void {
  handle.dispatchEvent(new PointerEvent(type, { clientX, pointerId, pointerType: 'touch', bubbles: true, cancelable: true }));
}

describe('the left slot', () => {
  it('closes every other occupant when one takes it, then sizes the taker at the shared width', () => {
    vi.stubGlobal('innerWidth', 1440);
    const log: string[] = [];
    const slot = new LeftSlot({ width: 500 });
    const editor = occupant(slot, 'editor', log, 240);
    const hub = occupant(slot, 'hub', log);
    const chat = occupant(slot, 'chat', log);

    hub.show();
    expect(log).toEqual(['editor close', 'chat close', 'hub open']);
    expect(slot.holds(hub)).toBe(true);
    expect(hub.el.style.width).toBe('500px');
    expect(variable()).toBe('500px');
    expect(animating()).toBe(true);

    log.length = 0;
    editor.show();
    expect(log).toEqual(['hub close', 'chat close', 'editor open']);
    expect(hub.isOpen()).toBe(false);
    expect(slot.holds(editor)).toBe(true);
    expect(slot.holds(hub)).toBe(false);
    // The Hub's close found the slot already the editor's: the width went straight across.
    expect(variable()).toBe('500px');
    expect(editor.el.style.width).toBe('500px');
  });

  it('gives the width back to the scene when the holder closes, and only then', () => {
    vi.stubGlobal('innerWidth', 1440);
    const log: string[] = [];
    const slot = new LeftSlot();
    const editor = occupant(slot, 'editor', log, 240);
    const hub = occupant(slot, 'hub', log);
    editor.show();
    expect(variable()).toBe('420px');
    // A release from an occupant that doesn't hold the slot changes nothing.
    slot.release(hub);
    expect(variable()).toBe('420px');
    editor.close();
    expect(variable()).toBe('0px');
    expect(slot.holds(editor)).toBe(false);
  });

  it('clamps to each occupant\'s minimum and to what leaves 280 px of scene beside the rail', () => {
    vi.stubGlobal('innerWidth', 1000);
    root.style.setProperty('--fluidcad-rail-width', '48px');
    const log: string[] = [];
    const slot = new LeftSlot({ width: 250 });
    const editor = occupant(slot, 'editor', log, 240);
    const hub = occupant(slot, 'hub', log, 280);
    editor.show();
    expect(editor.el.style.width).toBe('250px');
    hub.show();
    // The Hub's own minimum, without changing the shared width.
    expect(hub.el.style.width).toBe('280px');
    expect(slot.width()).toBe(250);
    slot.setWidth(5000);
    expect(hub.el.style.width).toBe(`${1000 - 48 - 280}px`);
    expect(LeftSlot.clamp(Number.NaN, 240)).toBe(420);
  });

  it('covers the scene below 640 px, and follows the window when asked to lay out again', () => {
    vi.stubGlobal('innerWidth', 600);
    const log: string[] = [];
    const slot = new LeftSlot({ width: 400 });
    const hub = occupant(slot, 'hub', log);
    hub.show();
    expect(hub.el.style.width).toBe('calc(100% - var(--fluidcad-rail-width, 0px))');
    expect(variable()).toBe('0px');
    hub.close();
    vi.stubGlobal('innerWidth', 1440);
    hub.show();
    expect(hub.el.style.width).toBe('400px');
    vi.stubGlobal('innerWidth', 600);
    slot.layout();
    expect(hub.el.style.width).toBe('calc(100% - var(--fluidcad-rail-width, 0px))');
    expect(variable()).toBe('0px');
    vi.stubGlobal('innerWidth', 1440);
    slot.layout();
    expect(hub.el.style.width).toBe('400px');
    expect(variable()).toBe('400px');
  });

  it('drags the holder\'s edge: one width for every occupant, reported for saving, without animation', () => {
    vi.stubGlobal('innerWidth', 1440);
    const log: string[] = [];
    const onResize = vi.fn();
    const slot = new LeftSlot({ width: 420, onResize });
    const editor = occupant(slot, 'editor', log, 240);
    const hub = occupant(slot, 'hub', log);
    const handle = slot.resizeHandle();
    hub.el.appendChild(handle);
    hub.show();
    root.classList.remove('fluidcad-editor-animating');

    drag(handle, 420, 520);
    expect(hub.el.style.width).toBe('520px');
    expect(variable()).toBe('520px');
    expect(animating()).toBe(false);
    expect(onResize).toHaveBeenLastCalledWith(520);
    // Dragged below the Hub's minimum: clamped to it, and that is what is kept.
    drag(handle, 520, 100);
    expect(onResize).toHaveBeenLastCalledWith(280);
    expect(slot.width()).toBe(280);

    editor.show();
    expect(editor.el.style.width).toBe('280px');
  });

  // A finger's 100 px drag on the edge
  // moved it 20 px, then the browser took the pointer for a pan of the page.
  it('the handle keeps a finger\'s drag from the browser, and reaches further where the pointer is coarse', () => {
    const handle = new LeftSlot().resizeHandle();
    expect(handle.classList.contains('touch-none')).toBe(true);
    // The same 4 px to look at; the wider strip is unseen, and only for a coarse pointer.
    expect(handle.classList.contains('w-1')).toBe(true);
    const reach = Array.from(handle.classList).filter((name) => name.includes('before:'));
    expect(reach.length).toBeGreaterThan(0);
    // Under the comfortable density too (ui/density.ts), which also knows the
    // touch screen of a device whose main pointer is a mouse: the same strip,
    // class for class. Under a mouse at the compact density, neither applies.
    const coarse = reach.filter((name) => name.startsWith('pointer-coarse:before:'));
    const comfortable = reach.filter((name) => name.startsWith('comfortable:before:'));
    expect(coarse.length).toBeGreaterThan(0);
    expect(coarse.length + comfortable.length).toBe(reach.length);
    expect(comfortable.map((name) => name.replace('comfortable:', 'pointer-coarse:'))).toEqual(coarse);
  });

  it('a cancelled drag ends where it got to: the pointer\'s later moves resize nothing', () => {
    vi.stubGlobal('innerWidth', 1440);
    const onResize = vi.fn();
    const slot = new LeftSlot({ width: 420, onResize });
    const hub = occupant(slot, 'hub', []);
    const handle = slot.resizeHandle();
    hub.el.appendChild(handle);
    hub.show();

    for (const ending of ['pointercancel', 'lostpointercapture']) {
      slot.setWidth(420);
      onResize.mockClear();
      touch(handle, 'pointerdown', 420);
      touch(handle, 'pointermove', 480);
      expect(hub.el.style.width).toBe('480px');
      touch(handle, ending, 480);
      // The finger is still down and moving as far as it knows; the drag is over.
      touch(handle, 'pointermove', 600);
      touch(handle, 'pointerup', 600);
      expect(hub.el.style.width, ending).toBe('480px');
      expect(onResize).toHaveBeenCalledTimes(1);
      expect(onResize).toHaveBeenLastCalledWith(480);
    }
  });

  it('only the pointer that took the edge moves it, and only its own lift ends the drag', () => {
    vi.stubGlobal('innerWidth', 1440);
    const slot = new LeftSlot({ width: 420 });
    const hub = occupant(slot, 'hub', []);
    const handle = slot.resizeHandle();
    hub.el.appendChild(handle);
    hub.show();

    touch(handle, 'pointerdown', 420, 1);
    touch(handle, 'pointermove', 460, 1);
    // A palm on the handle's strip: another pointer, moving and lifting.
    touch(handle, 'pointermove', 900, 2);
    touch(handle, 'pointerup', 900, 2);
    expect(hub.el.style.width).toBe('460px');
    touch(handle, 'pointermove', 500, 1);
    expect(hub.el.style.width).toBe('500px');
    touch(handle, 'pointerup', 500, 1);
    touch(handle, 'pointermove', 700, 1);
    expect(hub.el.style.width).toBe('500px');
  });

  it('takes a width from the page silently: the holder follows, nothing is saved', () => {
    vi.stubGlobal('innerWidth', 1440);
    const log: string[] = [];
    const onResize = vi.fn();
    const slot = new LeftSlot({ onResize });
    slot.setWidth(360);
    expect(slot.width()).toBe(360);
    expect(variable()).toBe('');
    const editor = occupant(slot, 'editor', log, 240);
    editor.show();
    expect(variable()).toBe('360px');
    slot.setWidth(380);
    expect(editor.el.style.width).toBe('380px');
    slot.setWidth(Number.NaN);
    expect(slot.width()).toBe(380);
    expect(onResize).not.toHaveBeenCalled();
  });

  it('no longer closes an occupant that left', () => {
    vi.stubGlobal('innerWidth', 1440);
    const log: string[] = [];
    const slot = new LeftSlot();
    const hub = { close: vi.fn() };
    const leave = slot.register(hub);
    const editor = occupant(slot, 'editor', log, 240);
    editor.show();
    expect(hub.close).toHaveBeenCalledTimes(1);
    editor.close();
    leave();
    editor.show();
    expect(hub.close).toHaveBeenCalledTimes(1);
  });
});

// The medium layout: between 640 px and the
// desktop layout's 1100, a holder that would leave the scene under 640 px
// lies over it as a drawer instead of pushing it.
describe('the left slot on a window narrower than the desktop layout', () => {
  const RAIL = 48;

  function scene(): HTMLElement {
    const el = document.createElement('div');
    el.id = 'fluidcad-scene';
    const canvas = document.createElement('canvas');
    el.appendChild(canvas);
    document.body.appendChild(el);
    return canvas;
  }

  /** A press and a lift of one pointer on `target`, `travel` px apart. */
  function tap(target: Element, pointerType: string, travel = 0): void {
    const init = { pointerId: 7, pointerType, bubbles: true, cancelable: true };
    target.dispatchEvent(new PointerEvent('pointerdown', { ...init, clientX: 600, clientY: 400 }));
    target.dispatchEvent(new PointerEvent('pointerup', { ...init, clientX: 600 + travel, clientY: 400 }));
  }

  it('says how a holder sits by the window\'s width and the scene it would leave', () => {
    // An upright tablet: the default 420 px pane would leave 352 px of scene.
    expect(LeftSlot.modeFor(420, 820, RAIL)).toBe('overlay');
    // On its side at 1024 it would leave 556, 68 of it clear of the History column and a dialog.
    expect(LeftSlot.modeFor(420, 1024, RAIL)).toBe('overlay');
    // Dragged narrow enough to leave 640 px of scene, it docks.
    expect(LeftSlot.modeFor(1024 - RAIL - 640, 1024, RAIL)).toBe('dock');
    expect(LeftSlot.modeFor(1024 - RAIL - 639, 1024, RAIL)).toBe('overlay');
    expect(LeftSlot.modeFor(240, 1024, RAIL)).toBe('dock');
    // The desktop layout always docks, whatever the pane leaves: nothing there changed.
    expect(LeftSlot.modeFor(800, 1180, RAIL)).toBe('dock');
    expect(LeftSlot.modeFor(420, 1100, RAIL)).toBe('dock');
    expect(LeftSlot.modeFor(1200, 1440, RAIL)).toBe('dock');
    // A phone: the holder covers the scene, as it always did.
    expect(LeftSlot.modeFor(420, 639, RAIL)).toBe('cover');
    expect(LeftSlot.modeFor(240, 640, RAIL)).toBe('overlay');
  });

  it('lays the holder over the scene at its own width and takes nothing from it', () => {
    vi.stubGlobal('innerWidth', 820);
    root.style.setProperty('--fluidcad-rail-width', '48px');
    const slot = new LeftSlot({ width: 420 });
    const editor = occupant(slot, 'editor', [], 240);
    editor.show();
    expect(slot.mode()).toBe('overlay');
    expect(editor.el.style.width).toBe('420px');
    expect(variable()).toBe('0px');
    expect(editor.el.getAttribute('data-left-slot')).toBe('overlay');

    // Turned on its side: it docks, and the scene gives the width up.
    vi.stubGlobal('innerWidth', 1180);
    window.dispatchEvent(new Event('resize'));
    expect(slot.mode()).toBe('dock');
    expect(variable()).toBe('420px');
    expect(editor.el.getAttribute('data-left-slot')).toBe('dock');

    // And upright again.
    vi.stubGlobal('innerWidth', 820);
    window.dispatchEvent(new Event('resize'));
    expect(variable()).toBe('0px');
    expect(editor.el.getAttribute('data-left-slot')).toBe('overlay');

    editor.close();
    expect(slot.mode()).toBeNull();
    expect(editor.el.hasAttribute('data-left-slot')).toBe(false);
  });

  it('marks the holder docked on a desktop window, and unmarks the one it took the slot from', () => {
    vi.stubGlobal('innerWidth', 1440);
    const slot = new LeftSlot({ width: 420 });
    const editor = occupant(slot, 'editor', [], 240);
    const hub = occupant(slot, 'hub', []);
    editor.show();
    expect(editor.el.getAttribute('data-left-slot')).toBe('dock');
    hub.show();
    expect(editor.el.hasAttribute('data-left-slot')).toBe(false);
    expect(hub.el.getAttribute('data-left-slot')).toBe('dock');
    vi.stubGlobal('innerWidth', 600);
    slot.layout();
    expect(hub.el.getAttribute('data-left-slot')).toBe('cover');
  });

  it('closes on a finger\'s or a pen\'s tap on the scene beside it', () => {
    vi.stubGlobal('innerWidth', 820);
    root.style.setProperty('--fluidcad-rail-width', '48px');
    const canvas = scene();
    for (const pointerType of ['touch', 'pen']) {
      const slot = new LeftSlot({ width: 420 });
      const editor = occupant(slot, 'editor', [], 240);
      editor.show();
      tap(canvas, pointerType);
      expect(editor.isOpen(), pointerType).toBe(false);
    }
  });

  it('stays open for a drag on the scene, a mouse, and a tap anywhere but the scene', () => {
    vi.stubGlobal('innerWidth', 820);
    root.style.setProperty('--fluidcad-rail-width', '48px');
    const canvas = scene();
    const bar = document.createElement('button');
    document.body.appendChild(bar);
    const slot = new LeftSlot({ width: 420 });
    const editor = occupant(slot, 'editor', [], 240);
    editor.show();
    // An orbit beside the drawer.
    tap(canvas, 'touch', 60);
    expect(editor.isOpen()).toBe(true);
    // A mouse works the scene beside the pane as it always did.
    tap(canvas, 'mouse');
    expect(editor.isOpen()).toBe(true);
    // A tab, a tool, a rail button: the drawer is worked with from there.
    tap(bar, 'touch');
    tap(editor.el, 'touch');
    expect(editor.isOpen()).toBe(true);
    // Another finger lifting is not this press's lift.
    canvas.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1, pointerType: 'touch', bubbles: true, clientX: 600, clientY: 400 }));
    canvas.dispatchEvent(new PointerEvent('pointerup', { pointerId: 2, pointerType: 'touch', bubbles: true, clientX: 600, clientY: 400 }));
    expect(editor.isOpen()).toBe(true);
    // A press the browser took back.
    canvas.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1, pointerType: 'touch', bubbles: true }));
    canvas.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, pointerType: 'touch', bubbles: true, clientX: 600, clientY: 400 }));
    expect(editor.isOpen()).toBe(true);
    editor.close();
  });

  it('no tap closes a docked holder, nor one that has closed', () => {
    vi.stubGlobal('innerWidth', 1440);
    const canvas = scene();
    const log: string[] = [];
    const slot = new LeftSlot({ width: 420 });
    const editor = occupant(slot, 'editor', log, 240);
    editor.show();
    tap(canvas, 'touch');
    expect(editor.isOpen()).toBe(true);

    vi.stubGlobal('innerWidth', 820);
    slot.layout();
    editor.close();
    log.length = 0;
    tap(canvas, 'touch');
    expect(log).toEqual([]);
  });
});

// In tablet mode the feature tree is docked beside the scene and takes its
// width from it (`--fluidcad-tree-width`, published by the panel rail).
describe('the left slot beside a docked feature tree', () => {
  /** The rail publishes the tree's width, then has the slot lay out again. */
  function dockTree(slot: LeftSlot, width: number): void {
    root.style.setProperty('--fluidcad-tree-width', `${width}px`);
    slot.layout();
  }

  it('narrows a docked holder that would leave under 280 px of scene, and gives the width back when the tree closes', () => {
    vi.stubGlobal('innerWidth', 1180);
    root.style.setProperty('--fluidcad-rail-width', '48px');
    const onResize = vi.fn();
    const slot = new LeftSlot({ width: 700, onResize });
    const editor = occupant(slot, 'editor', [], 240);
    editor.show();
    expect(editor.el.style.width).toBe('700px');
    dockTree(slot, 220);
    expect(slot.mode()).toBe('dock');
    expect(editor.el.style.width).toBe(`${1180 - 48 - 220 - 280}px`);
    expect(variable()).toBe(editor.el.style.width);
    // With build timings on, by as much more.
    dockTree(slot, 270);
    expect(editor.el.style.width).toBe(`${1180 - 48 - 270 - 280}px`);
    dockTree(slot, 0);
    expect(editor.el.style.width).toBe('700px');
    // The width is the user's: none of that was a drag, and nothing is saved.
    expect(slot.width()).toBe(700);
    expect(onResize).not.toHaveBeenCalled();
  });

  it('counts the tree when it is open already, and in a drag', () => {
    vi.stubGlobal('innerWidth', 1180);
    root.style.setProperty('--fluidcad-rail-width', '48px');
    root.style.setProperty('--fluidcad-tree-width', '220px');
    const onResize = vi.fn();
    const slot = new LeftSlot({ width: 700, onResize });
    const editor = occupant(slot, 'editor', [], 240);
    editor.show();
    expect(editor.el.style.width).toBe('632px');
    const handle = slot.resizeHandle();
    editor.el.appendChild(handle);
    drag(handle, 680, 980);
    expect(editor.el.style.width).toBe('632px');
    expect(onResize).toHaveBeenLastCalledWith(632);
  });

  it('counts the project Parameters column beside a docked tree, and only there', () => {
    vi.stubGlobal('innerWidth', 1180);
    root.style.setProperty('--fluidcad-rail-width', '48px');
    root.style.setProperty('--fluidcad-global-params-width', '260px');
    const slot = new LeftSlot({ width: 420 });
    const editor = occupant(slot, 'editor', [], 240);
    editor.show();
    slot.layout();
    expect(editor.el.style.width).toBe('420px');
    dockTree(slot, 220);
    expect(editor.el.style.width).toBe(`${1180 - 48 - 260 - 220 - 280}px`);
    root.style.removeProperty('--fluidcad-global-params-width');
    slot.layout();
    expect(editor.el.style.width).toBe('420px');
  });

  it('lies over the scene where docking beside the tree would leave too little of it, at its own width', () => {
    vi.stubGlobal('innerWidth', 1024);
    root.style.setProperty('--fluidcad-rail-width', '48px');
    const slot = new LeftSlot({ width: 300 });
    const editor = occupant(slot, 'editor', [], 240);
    editor.show();
    expect(slot.mode()).toBe('dock');
    dockTree(slot, 220);
    expect(slot.mode()).toBe('overlay');
    expect(variable()).toBe('0px');
    expect(editor.el.style.width).toBe('300px');
    dockTree(slot, 0);
    expect(slot.mode()).toBe('dock');
    expect(variable()).toBe('300px');

    // Upright: over the scene with the tree or without, and no narrower for it.
    vi.stubGlobal('innerWidth', 820);
    slot.setWidth(420);
    dockTree(slot, 220);
    expect(slot.mode()).toBe('overlay');
    expect(editor.el.style.width).toBe('420px');
  });

  it('closes what lies over the scene to uncover the tree, and leaves what is docked beside it', () => {
    vi.stubGlobal('innerWidth', 1180);
    root.style.setProperty('--fluidcad-rail-width', '48px');
    const slot = new LeftSlot({ width: 420 });
    const editor = occupant(slot, 'editor', [], 240);
    expect(() => slot.uncover()).not.toThrow();
    editor.show();
    dockTree(slot, 220);
    slot.uncover();
    expect(editor.isOpen()).toBe(true);
    for (const width of [820, 600]) {
      vi.stubGlobal('innerWidth', width);
      editor.show();
      slot.uncover();
      expect(editor.isOpen(), String(width)).toBe(false);
    }
  });

  it('keeps the width it had on a window that changes size with no tree docked', () => {
    vi.stubGlobal('innerWidth', 1440);
    root.style.setProperty('--fluidcad-rail-width', '48px');
    const slot = new LeftSlot({ width: 1000 });
    const editor = occupant(slot, 'editor', [], 240);
    editor.show();
    vi.stubGlobal('innerWidth', 1200);
    slot.layout();
    expect(editor.el.style.width).toBe('1000px');
  });
});
