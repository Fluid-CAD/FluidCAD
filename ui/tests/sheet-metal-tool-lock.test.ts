// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

// Translate, Rotate and Copy in a sheet metal part: the engine refuses them
// on a part that states sheet metal rules, so their launchers are off while
// such a part is the one new statements land in, each saying why in its
// tooltip and in Quick Find — and on again in an ordinary part.

import { FeatureButton } from '../src/interactive/create-feature/feature-button';
import { SheetMetalToolLock } from '../src/interactive/create-feature/sheet-metal-tool-lock';
import { ToolMenu } from '../src/interactive/create-feature/tool-menu';
import { Navbar } from '../src/ui/navbar';
import { toolIndex } from '../src/ui/quick-find/tool-index';
import { ToolbarPins } from '../src/ui/toolbar-pins';

// The toolbar measures itself with a ResizeObserver, which jsdom lacks.
class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
if (typeof ResizeObserver === 'undefined') {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = ResizeObserverStub;
}

const menus: ToolMenu[] = [];

afterEach(() => {
  for (const menu of menus.splice(0)) {
    menu.close();
  }
  vi.clearAllMocks();
  document.body.innerHTML = '';
});

const REASON = SheetMetalToolLock.REASON;

/** The bar as main.ts builds it for the three tools: Copy as a button, Translate and Rotate as Transform cells. */
function mount(pins?: ToolbarPins) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const navbar = new Navbar(container);
  navbar.addGroup('create', { immune: true });
  const copy = new FeatureButton(navbar.addGroup('repeat'), {
    icon: 'icons/copy-linear.png', label: 'Copy', tip: 'Copy solids and connectors', ariaLabel: 'Copy',
  });
  const transform = new ToolMenu(navbar, {
    ...(pins ? { pins } : {}),
    group: 'transform', label: 'Transform', icon: 'transform', tip: 'Transform tools', tool: 'transform',
    bench: 'Transform', quickFindPrefix: 'part', emptyText: 'No tools yet',
  });
  menus.push(transform);
  const translate = transform.add({ id: 'translate', label: 'Translate', iconSrc: 'icons/translate.png', tip: 'Translate solids along the world axes', order: 10 });
  const rotate = transform.add({ id: 'rotate', label: 'Rotate', iconSrc: 'icons/rotate.png', tip: 'Rotate solids around an axis', order: 20 });

  // What main.ts asks the Rules dialog: whether the part at hand states rules
  // (`SheetMetalRulesService.partStatesRules`, in sheet-metal-rules-dialog.test.ts).
  let sheetMetal = false;
  const lock = new SheetMetalToolLock([translate, rotate, copy], () => sheetMetal);
  /** The part new statements land in becomes a sheet metal part, or an ordinary one: a render, or a click on a part row. */
  const enter = (kind: 'sheet metal part' | 'ordinary part') => {
    sheetMetal = kind === 'sheet metal part';
    lock.sync();
  };
  const copyWrap = container.querySelector<HTMLElement>('[data-tip="Copy solids and connectors"]')!;
  const copyButton = copyWrap.querySelector('button')!;
  const cell = (id: string) => document.querySelector<HTMLElement>(`[data-tool="${id}"]`)!;
  const open = () => container.querySelector<HTMLElement>('[data-tool="transform"] button')!.click();
  return { copy, translate, rotate, enter, lock, copyWrap, copyButton, cell, open };
}

describe('the tools a sheet metal part cannot take', () => {
  it('are off in a part that states rules, each tooltip saying why', () => {
    const h = mount();
    h.enter('sheet metal part');
    h.open();

    expect(h.copyButton.disabled).toBe(true);
    expect(h.copyWrap.dataset.tip).toBe(REASON);
    for (const id of ['translate', 'rotate']) {
      expect(h.cell(id).querySelector('button')!.disabled).toBe(true);
      expect(h.cell(id).title).toBe(REASON);
    }
    expect(h.copy.disabled).toBe(true);
    expect(h.translate.disabled).toBe(true);
    expect(h.rotate.disabled).toBe(true);
  });

  it('are on in an ordinary part of the same file, with their own tooltips', () => {
    const h = mount();
    h.enter('ordinary part');
    h.open();

    expect(h.copyButton.disabled).toBe(false);
    expect(h.copyWrap.dataset.tip).toBe('Copy solids and connectors');
    expect(h.cell('translate').querySelector('button')!.disabled).toBe(false);
    expect(h.cell('translate').title).toBe('Translate solids along the world axes');
    expect(h.cell('rotate').title).toBe('Rotate solids around an axis');
  });

  it('follow the part at hand: off on the sheet metal part, on again on the other one', () => {
    const h = mount();
    h.enter('ordinary part');
    expect(h.translate.disabled).toBe(false);

    h.enter('sheet metal part');
    expect(h.translate.disabled).toBe(true);
    expect(h.rotate.disabled).toBe(true);
    expect(h.copy.disabled).toBe(true);

    h.enter('ordinary part');
    expect(h.translate.disabled).toBe(false);
    expect(h.rotate.disabled).toBe(false);
    expect(h.copy.disabled).toBe(false);
    expect(h.copyWrap.dataset.tip).toBe('Copy solids and connectors');
  });

  it('say why in Quick Find, and nothing once they are on again', () => {
    const h = mount();
    h.enter('sheet metal part');
    for (const id of ['part:copy', 'part:translate', 'part:rotate']) {
      const entry = toolIndex.get(id)!;
      expect(entry.isDisabled!()).toBe(true);
      expect(entry.disabledReason!()).toBe(REASON);
    }

    h.enter('ordinary part');
    for (const id of ['part:copy', 'part:translate', 'part:rotate']) {
      const entry = toolIndex.get(id)!;
      expect(entry.isDisabled!()).toBe(false);
      expect(entry.disabledReason!()).toBeNull();
    }
  });

  it('stay off whatever the tool\'s own dialog says, until the part changes', () => {
    const h = mount();
    h.enter('sheet metal part');
    h.translate.setDisabled(false);
    h.copy.setDisabled(false);
    expect(h.translate.disabled).toBe(true);
    expect(h.copyButton.disabled).toBe(true);

    // The dialog's own greying still holds once the lock is lifted.
    h.translate.setDisabled(true);
    h.enter('ordinary part');
    expect(h.translate.disabled).toBe(true);
    h.translate.setDisabled(false);
    expect(h.translate.disabled).toBe(false);
  });

  it('a pinned tool says why in the toolbar\'s own tooltip', () => {
    const pins = new ToolbarPins();
    const h = mount(pins);
    pins.pin('part:translate');
    h.enter('sheet metal part');
    expect(h.translate.pinned).toBe(true);
    expect(h.cell('translate').dataset.tip).toBe(REASON);
    h.enter('ordinary part');
    expect(h.cell('translate').dataset.tip).toBe('Translate solids along the world axes');
  });
});
