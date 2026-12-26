// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EngineClient } from '../src/engine-client';
import { setDensityPreference } from '../src/ui/density';
import { PanelRail } from '../src/ui/panel-rail';
import { PartsPanel } from '../src/ui/parts-panel';
import { TimelinePanel } from '../src/ui/timeline-panel';
import { TreePanelState } from '../src/ui/tree-panel-state';

// Whether the tree's column is open: closed by default in tablet mode (the
// app's own page at the comfortable density), open at the compact density as
// it always was, and as the user left it from the moment they toggle it,
// through every rebuild of the column. Wired here as main.ts wires it, with
// the real columns and the real rail.

const root = document.documentElement;

function buildTimeline(container: HTMLElement): TimelinePanel {
  const nothing = () => undefined;
  const client = { savePreference: vi.fn() } as unknown as EngineClient;
  return new TimelinePanel(container, client, nothing, nothing, nothing, () => false, nothing, () => 0, nothing);
}

function buildParts(container: HTMLElement): PartsPanel {
  const nothing = () => {};
  return new PartsPanel(container, nothing, nothing, nothing, nothing, nothing, nothing);
}

/** The page's rail and column, and the swaps a scene of the other kind makes. */
function page() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  let column: TimelinePanel | PartsPanel;
  const tree = new TreePanelState(() => rail.sync());
  const show = (kind: 'part' | 'assembly') => {
    column?.dispose();
    if (kind === 'part') {
      const timeline = buildTimeline(container);
      tree.mount(timeline);
      timeline.update([], -1);
      column = timeline;
    } else {
      const parts = buildParts(container);
      tree.mount(parts);
      parts.update([]);
      column = parts;
    }
    rail?.sync();
  };
  let rail!: PanelRail;
  show('part');
  rail = new PanelRail(container, {
    onToggleTree: () => tree.toggle(),
    isTreeVisible: () => column.isPanelVisible,
    treeChoice: { get: () => tree.choice, set: (choice) => tree.restore(choice) },
  });
  const button = () => container.querySelector<HTMLButtonElement>('button[aria-label="Feature tree"]')!;
  return {
    tree, rail, show,
    press: () => button().click(),
    latched: () => button().getAttribute('aria-pressed') === 'true',
    /** The column itself, on screen or not. */
    shown: () => !container.querySelector('[data-rail-panel]')!.classList.contains('hidden'),
  };
}

beforeEach(() => {
  root.setAttribute('data-fluidcad-app', '');
  setDensityPreference('compact');
});

afterEach(() => {
  // Back to compact while the page is still marked: the controller is the page's one.
  setDensityPreference('compact');
  root.removeAttribute('data-fluidcad-app');
  root.removeAttribute('data-density');
  document.body.innerHTML = '';
});

describe('the tree\'s column until the user toggles it', () => {
  it('is open at the compact density, and closed where the page starts in tablet mode', () => {
    expect(page().shown()).toBe(true);
    setDensityPreference('comfortable');
    const h = page();
    expect(h.shown()).toBe(false);
    expect(h.latched()).toBe(false);
    expect(root.style.getPropertyValue('--fluidcad-tree-width')).toBe('0px');
  });

  it('closes when the density turns comfortable in the middle of a session, and opens when it turns back', () => {
    const h = page();
    setDensityPreference('comfortable');
    expect(h.shown()).toBe(false);
    expect(h.latched()).toBe(false);
    setDensityPreference('compact');
    expect(h.shown()).toBe(true);
    expect(h.latched()).toBe(true);
  });

  it('comes up closed in every column built in tablet mode, the assembly\'s too', () => {
    setDensityPreference('comfortable');
    const h = page();
    h.show('assembly');
    expect(h.shown()).toBe(false);
    h.show('part');
    expect(h.shown()).toBe(false);
  });

  it('stays open on a page that embeds the viewer at the comfortable density', () => {
    root.removeAttribute('data-fluidcad-app');
    root.setAttribute('data-density', 'comfortable');
    expect(page().shown()).toBe(true);
  });
});

describe('the tree\'s column once the user has toggled it', () => {
  it('opens at the rail\'s button in tablet mode, docked, and closes at the next press', () => {
    setDensityPreference('comfortable');
    const h = page();
    h.press();
    expect(h.shown()).toBe(true);
    expect(h.latched()).toBe(true);
    expect(root.style.getPropertyValue('--fluidcad-tree-width')).toBe('220px');
    h.press();
    expect(h.shown()).toBe(false);
    expect(root.style.getPropertyValue('--fluidcad-tree-width')).toBe('0px');
  });

  it('is as they left it in the column a part or an assembly builds next', () => {
    setDensityPreference('comfortable');
    const h = page();
    h.press();
    h.show('assembly');
    expect(h.shown()).toBe(true);
    h.show('part');
    expect(h.shown()).toBe(true);
    h.press();
    h.show('assembly');
    expect(h.shown()).toBe(false);

    // The same at the compact density, where a rebuilt column used to come back open.
    setDensityPreference('compact');
    h.show('part');
    expect(h.shown()).toBe(false);
  });

  it('is left alone when the density changes', () => {
    const h = page();
    h.press();
    h.press();
    expect(h.tree.choice).toBe(true);
    setDensityPreference('comfortable');
    expect(h.shown()).toBe(true);
    h.press();
    setDensityPreference('compact');
    expect(h.shown()).toBe(false);
  });
});

describe('the tree\'s column on a tablet that is turned', () => {
  it('is not opened again by an arrangement the compact density\'s default made', () => {
    const h = page();
    h.rail.followLayout('medium', 'wide');
    setDensityPreference('comfortable');
    h.rail.followLayout('wide', 'medium');
    expect(h.shown()).toBe(false);
  });

  it('is kept as the user left it for each way up', () => {
    setDensityPreference('comfortable');
    const h = page();
    h.press();
    // The first turn moves nothing.
    h.rail.followLayout('medium', 'wide');
    expect(h.shown()).toBe(true);
    h.press();
    h.rail.followLayout('wide', 'medium');
    expect(h.shown()).toBe(true);
    h.rail.followLayout('medium', 'wide');
    expect(h.shown()).toBe(false);
  });
});
