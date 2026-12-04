// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { CustomFeaturesMenu, type CustomFeatureCellSpec } from '../src/interactive/create-feature/schema/custom-features-menu';
import { FinishSketchButton } from '../src/interactive/create-feature/finish-sketch-button';
import { ToolbarPins } from '../src/ui/toolbar-pins';
import { Navbar } from '../src/ui/navbar/navbar';
import { viewportChrome } from '../src/ui/viewport-chrome';
import { TOOLBAR_BTN_ACTIVE, TOOLBAR_BTN_BASE } from '../src/ui/toolbar-styles';

// The toolbar's Custom button and its dropdown on their own: where the
// group sits, the grid's order, what opens and closes it, the armed look,
// the sketch swap, cells coming and going under an open dropdown, and the
// dropdown staying on screen. The catalog's use of it (which entries go in,
// a cell opening its dialog) is in schema-feature-service.test.ts.

beforeAll(() => {
  // jsdom has no ResizeObserver/rAF; the scroller only measures with them.
  (globalThis as any).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  (globalThis as any).requestAnimationFrame ??= (cb: () => void) => setTimeout(cb, 0);
  (globalThis as any).cancelAnimationFrame ??= (id: number) => clearTimeout(id);
});

/** Every menu a test mounts — closed afterwards, so no dropdown's document listeners outlive its test. */
const mounted: CustomFeaturesMenu[] = [];

afterEach(() => {
  for (const menu of mounted.splice(0)) {
    menu.close();
  }
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

function mount(pins?: ToolbarPins) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const navbar = new Navbar(container);
  // The page's tool groups, in the order the page builds them, before the menu.
  const groups = {
    create: navbar.addGroup('create', { immune: true }),
    modify: navbar.addGroup('modify'),
    repeat: navbar.addGroup('repeat'),
    connector: navbar.addGroup('connector', { mode: 'all' }),
  };
  const menu = new CustomFeaturesMenu(navbar, pins ? { pins } : {});
  mounted.push(menu);
  const wrap = container.querySelector<HTMLElement>('[data-tool="custom-features"]')!;
  const button = wrap.querySelector('button')!;
  const host = wrap.parentElement!;
  const panel = () => document.querySelector<HTMLElement>('[data-role="custom-features-menu"]');
  const cellButton = (id: string) => panel()!.querySelector<HTMLButtonElement>(`[data-tool="feature:${id}"] button`)!;
  return { container, navbar, groups, menu, wrap, button, host, panel, cellButton };
}

const spec = (id: string, label: string, extra: Partial<CustomFeatureCellSpec> = {}): CustomFeatureCellSpec => ({
  id, label, iconSrc: `api/features/asset?id=${id}`, tip: label, group: 'create', ...extra,
});

const hidden = (el: HTMLElement) => el.classList.contains('hidden');
const press = (target: EventTarget) => target.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
const escape = (target: EventTarget = document.body) =>
  target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));

describe('the Custom features button', () => {
  it('sits last on the bar in a group of its own, shown only while it lists a feature', () => {
    const { groups, host, menu } = mount();
    const track = [...groups.create.parentElement!.children];
    expect(track.indexOf(host)).toBe(track.indexOf(groups.connector) + 2);
    expect(track.at(-1)).toBe(host);
    expect(hidden(host)).toBe(true);

    const standoff = menu.add(spec('acme.standoff', 'Standoff'));
    expect(hidden(host)).toBe(false);
    expect(menu.isVisible).toBe(true);
    standoff.remove();
    expect(hidden(host)).toBe(true);
    expect(menu.isVisible).toBe(false);
  });

  it('says what it is on hover, and opens a dropdown below it', () => {
    const { wrap, button, menu, panel } = mount();
    menu.add(spec('acme.standoff', 'Standoff'));
    expect(wrap.dataset.tip).toBe('Custom features');
    expect(button.getAttribute('aria-label')).toBe('Custom features');
    expect(button.textContent!.trim()).toBe('Custom');
    expect(panel()).toBeNull();

    button.click();
    expect(menu.isOpen).toBe(true);
    expect(panel()).not.toBeNull();
    expect(button.getAttribute('aria-expanded')).toBe('true');
    // The hover tooltip would sit on the dropdown.
    expect(wrap.classList.contains('tooltip')).toBe(false);

    button.click();
    expect(menu.isOpen).toBe(false);
    expect(panel()).toBeNull();
    expect(wrap.classList.contains('tooltip')).toBe(true);
  });

  it('lists create-group features first, then modify, each by label, in three columns', () => {
    const { button, menu, panel } = mount();
    menu.add(spec('acme.taper', 'Taper', { group: 'modify' }));
    menu.add(spec('acme.standoff', 'Standoff'));
    menu.add(spec('acme.chamferAll', 'Chamfer all', { group: 'modify' }));
    menu.add(spec('acme.boltCircle', 'Bolt circle'));
    menu.add(spec('acme.boss', 'Boss'));
    expect(menu.entries.map(c => c.spec.label)).toEqual(['Bolt circle', 'Boss', 'Standoff', 'Chamfer all', 'Taper']);

    button.click();
    const grid = panel()!.firstElementChild as HTMLElement;
    expect(grid.className).toContain('grid-cols-[repeat(3,');
    expect([...grid.children].map(cell => cell.textContent)).toEqual(['Bolt circle', 'Boss', 'Standoff', 'Chamfer all', 'Taper']);
    // Each cell: the feature's icon over its label, the label truncating with the whole of it on hover.
    const cell = grid.children[0] as HTMLElement;
    expect(cell.dataset.tool).toBe('feature:acme.boltCircle');
    expect(cell.title).toBe('Bolt circle');
    expect(cell.querySelector('img')!.getAttribute('src')).toBe('api/features/asset?id=acme.boltCircle');
    expect(cell.querySelector('img')!.getAttribute('onerror')).toContain('icons/solid.png');
    expect(cell.querySelector('span')!.className).toContain('truncate');
  });

  it("opens a cell's feature and closes", () => {
    const { button, menu, cellButton } = mount();
    const standoff = menu.add(spec('acme.standoff', 'Standoff'));
    const boss = menu.add(spec('acme.boss', 'Boss'));
    standoff.onClick = vi.fn();
    boss.onClick = vi.fn();
    button.click();
    cellButton('acme.boss').click();
    expect(boss.onClick).toHaveBeenCalledOnce();
    expect(standoff.onClick).not.toHaveBeenCalled();
    expect(menu.isOpen).toBe(false);
  });

  it('closes on Escape, which goes no further — a dialog under it stays open', () => {
    const { button, menu } = mount();
    menu.add(spec('acme.standoff', 'Standoff'));
    const dialogEscape = vi.fn();
    document.addEventListener('keydown', dialogEscape);
    button.click();
    escape();
    expect(menu.isOpen).toBe(false);
    expect(dialogEscape).not.toHaveBeenCalled();
    // Closed, Escape is the dialog's again.
    escape();
    expect(dialogEscape).toHaveBeenCalledOnce();
    document.removeEventListener('keydown', dialogEscape);
  });

  it('closes on a press or a wheel anywhere but the dropdown', () => {
    const { button, menu, panel, cellButton } = mount();
    menu.add(spec('acme.standoff', 'Standoff'));
    button.click();
    press(cellButton('acme.standoff'));
    panel()!.dispatchEvent(new WheelEvent('wheel', { bubbles: true }));
    expect(menu.isOpen).toBe(true);
    press(document.body);
    expect(menu.isOpen).toBe(false);

    button.click();
    document.body.dispatchEvent(new WheelEvent('wheel', { bubbles: true }));
    expect(menu.isOpen).toBe(false);
  });

  it('closes when a dialog opens — not when one closes', () => {
    const { button, menu } = mount();
    menu.add(spec('acme.standoff', 'Standoff'));
    viewportChrome.setDialogOpen('fluidcad-test-open', true);
    button.click();
    viewportChrome.setDialogOpen('fluidcad-test-open', false);
    expect(menu.isOpen).toBe(true);
    viewportChrome.setDialogOpen('fluidcad-test-other', true);
    expect(menu.isOpen).toBe(false);
    viewportChrome.setDialogOpen('fluidcad-test-other', false);
  });

  it("reads as armed while one of its features' dialogs is open", () => {
    const { button, menu } = mount();
    const standoff = menu.add(spec('acme.standoff', 'Standoff'));
    const boss = menu.add(spec('acme.boss', 'Boss'));
    expect(button.className).toContain('btn-ghost');
    standoff.setActive(true);
    expect(menu.isActive).toBe(true);
    expect(button.className).toContain('btn-primary');
    // Handing over from one feature's dialog to another's stays armed.
    boss.setActive(true);
    standoff.setActive(false);
    expect(button.className).toContain('btn-primary');
    boss.setActive(false);
    expect(menu.isActive).toBe(false);
    expect(button.className).toContain('btn-ghost');
    // An armed feature that leaves the catalog takes the armed look with it.
    boss.setActive(true);
    boss.remove();
    expect(button.className).toContain('btn-ghost');
  });

  it('leaves the bar with the create buttons while a sketch is up, closing the dropdown', () => {
    const { groups, host, button, menu } = mount();
    menu.add(spec('acme.standoff', 'Standoff'));
    const finish = new FinishSketchButton(groups.create, () => [menu]);
    button.click();
    finish.setVisible(true);
    expect(hidden(host)).toBe(true);
    expect(menu.isOpen).toBe(false);
    menu.open();
    expect(menu.isOpen).toBe(false);
    // A feature arriving mid-sketch stays off the bar.
    menu.add(spec('acme.boss', 'Boss'));
    expect(hidden(host)).toBe(true);
    finish.setVisible(false);
    expect(hidden(host)).toBe(false);
  });

  it('keeps an open dropdown in step as cells come, go and change', () => {
    const { host, button, menu, panel } = mount();
    const standoff = menu.add(spec('acme.standoff', 'Standoff'));
    const boss = menu.add(spec('acme.boss', 'Boss'));
    button.click();
    const labels = () => [...panel()!.firstElementChild!.children].map(cell => cell.textContent);

    menu.add(spec('acme.boltCircle', 'Bolt circle'));
    expect(labels()).toEqual(['Bolt circle', 'Boss', 'Standoff']);
    // A changed feature is a new cell where the old one was taken out.
    standoff.remove();
    menu.add(spec('acme.standoff', 'Anchor post'));
    expect(labels()).toEqual(['Anchor post', 'Bolt circle', 'Boss']);
    boss.remove();
    expect(labels()).toEqual(['Anchor post', 'Bolt circle']);
    expect(menu.isOpen).toBe(true);

    for (const cell of menu.entries) {
      cell.remove();
    }
    expect(menu.isOpen).toBe(false);
    expect(hidden(host)).toBe(true);
    // Removing twice is harmless.
    boss.remove();
    expect(menu.entries).toEqual([]);
  });

  it('greys an entry it can not offer, its tooltip saying why', () => {
    const { button, menu, cellButton } = mount();
    const broken = menu.add(spec('acme.standoff', 'Standoff', {
      tip: "Standoff can't be offered: the feature id 'acme.standoff' is used by more than one builder",
      disabled: true,
    }));
    broken.onClick = vi.fn();
    button.click();
    const cell = cellButton('acme.standoff');
    expect(cell.disabled).toBe(true);
    expect(cell.className).toContain('pointer-events-none');
    expect(cell.parentElement!.title).toBe("Standoff can't be offered: the feature id 'acme.standoff' is used by more than one builder");
    cell.click();
    expect(broken.onClick).not.toHaveBeenCalled();
    // An entry with no id still lists.
    menu.add(spec(null as unknown as string, 'bolt-boss', { tip: "bolt-boss can't be offered: boom", disabled: true, id: null }));
    expect(menu.entries.map(c => c.spec.label)).toEqual(['bolt-boss', 'Standoff']);
  });

  it('hangs centred under the button and stays on screen at narrow widths', () => {
    const { button, menu, panel } = mount();
    menu.add(spec('acme.standoff', 'Standoff'));
    // A fixed box shrinks to fit the room right of where it stands, as a browser lays it out.
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return Math.max(0, Math.min(270, window.innerWidth - (parseFloat(this.style.left) || 0)));
    });
    const at = (left: number) => vi.spyOn(button, 'getBoundingClientRect').mockReturnValue(
      { left, right: left + 40, width: 40, top: 54, bottom: 104, height: 50, x: left, y: 54, toJSON: () => ({}) },
    );
    const windowWidth = (width: number) => Object.defineProperty(window, 'innerWidth', { value: width, configurable: true });
    const original = window.innerWidth;
    try {
      windowWidth(1024);
      at(300);
      button.click();
      expect(panel()!.style.left).toBe(`${300 + 20 - 135}px`);
      expect(panel()!.style.top).toBe('110px');
      menu.close();

      // Near the right edge of a narrow window: pulled in, whole, to keep its right edge on screen.
      windowWidth(320);
      at(250);
      button.click();
      expect(panel()!.style.left).toBe(`${320 - 270 - 8}px`);
      // The window narrowing under an open dropdown that stood further right: measured whole again.
      menu.close();
      windowWidth(1024);
      at(900);
      button.click();
      windowWidth(320);
      at(250);
      window.dispatchEvent(new Event('resize'));
      expect(panel()!.style.left).toBe(`${320 - 270 - 8}px`);
      // The window widening moves it back under the button.
      windowWidth(1024);
      window.dispatchEvent(new Event('resize'));
      expect(panel()!.style.left).toBe(`${250 + 20 - 135}px`);
      menu.close();

      // Near the left edge (the bar scrolled): pulled in from the left.
      at(0);
      button.click();
      expect(panel()!.style.left).toBe('8px');
      expect(panel()!.className).toContain('max-w-[calc(100vw-16px)]');
    } finally {
      windowWidth(original);
    }
  });
});

describe('features from packages', () => {
  it('lists the workspace first, then each package under its own heading', () => {
    const h = mount();
    h.menu.add(spec('acme.boss', 'Boss', { package: { name: '@acme/kit', version: '0.1.0', availability: 'dependency' } }));
    h.menu.add(spec('ws.taper', 'Taper'));
    h.menu.add(spec('beta.gear', 'Gear', { package: { name: '@beta/gears', version: '2.0.0', availability: 'library' } }));
    h.menu.add(spec('ws.bracket', 'Bracket'));
    h.button.click();
    const panel = h.panel()!;
    const groups = [...panel.querySelectorAll<HTMLElement>('[data-group]')];
    expect(groups.map(g => g.dataset.group)).toEqual(['workspace', '@acme/kit', '@beta/gears']);
    expect(groups.map(g => [...g.children].map(c => c.textContent))).toEqual([['Bracket', 'Taper'], ['Boss'], ['Gear']]);
    expect(groups.every(g => g.className.includes('grid-cols-[repeat(3,'))).toBe(true);
    const headings = [...panel.querySelectorAll<HTMLElement>('[data-group-heading]')];
    expect(headings.map(x => x.textContent!.trim())).toEqual(['This project', '@acme/kit0.1.0', '@beta/gears2.0.0']);
    expect(headings.map(x => x.querySelector('[data-ref="pin"]') !== null)).toEqual([false, false, false]);
    expect(panel.querySelector('[data-ref="not-in-project"]')).toBeNull();
  });

  it('keeps the plain grid, with no headings, while no package is listed', () => {
    const h = mount();
    h.menu.add(spec('ws.taper', 'Taper'));
    h.button.click();
    expect(h.panel()!.querySelector('[data-group-heading]')).toBeNull();
    expect(h.panel()!.firstElementChild!.className).toContain('grid-cols-[repeat(3,');
  });

  it('moves a cell to its package\'s group when its package changes under an open dropdown', () => {
    const h = mount();
    h.menu.add(spec('ws.taper', 'Taper'));
    const boss = h.menu.add(spec('acme.boss', 'Boss', { package: { name: '@acme/kit', version: '0.1.0', availability: 'library' } }));
    h.button.click();
    boss.setPackage({ name: '@acme/kit', version: '0.1.0', availability: 'dependency' });
    expect(boss.el.title).toBe('Boss');
    expect(h.cellButton('acme.boss')).not.toBeNull();
  });
});

describe('features pinned to the toolbar', () => {
  const kit = { name: '@acme/kit', version: '0.1.0', availability: 'dependency' as const };
  const gears = { name: '@beta/gears', version: '2.0.0', availability: 'library' as const };
  /** The bar's groups that show, by key-ish marker: a pinned group's source, else the Custom button's. */
  const barOrder = (container: HTMLElement) => [...container.querySelectorAll<HTMLElement>('[data-package], [data-tool="custom-features"]')]
    .filter(el => !hidden(el.dataset.package ? el : el.parentElement!))
    .map(el => el.dataset.package ?? 'custom');
  /** The tools on a pinned group, by its source. */
  const pinnedTools = (container: HTMLElement, source: string) =>
    [...container.querySelectorAll<HTMLElement>(`[data-package="${source}"] [data-tool]`)].map(el => el.dataset.tool);
  const listedTools = (panel: HTMLElement) => [...panel.querySelectorAll<HTMLElement>('[data-tool]')].map(el => el.dataset.tool);

  function pinnedMount() {
    const pins = new ToolbarPins();
    const changes = vi.fn();
    pins.onChange = changes;
    const h = mount(pins);
    h.menu.add(spec('ws.taper', 'Taper'));
    h.menu.add(spec('acme.boss', 'Boss', { package: kit }));
    h.menu.add(spec('beta.gear', 'Gear', { package: gears, tip: 'Gear — A spur gear', description: 'A spur gear' }));
    h.menu.add(spec('beta.rack', 'Rack', { package: gears }));
    const pinOf = (tool: string) => h.panel()!.querySelector<HTMLElement>(`[data-tool="${tool}"] [data-ref="pin"]`)!;
    return { ...h, pins, changes, pinOf };
  }

  it('pins a feature from its cell: it leaves the dropdown for its package\'s group before the Custom button', () => {
    const h = pinnedMount();
    h.button.click();
    expect(listedTools(h.panel()!)).toEqual(['feature:ws.taper', 'feature:acme.boss', 'feature:beta.gear', 'feature:beta.rack']);
    h.pinOf('feature:beta.gear').click();
    expect(h.changes).toHaveBeenLastCalledWith(['custom:@beta/gears/feature:beta.gear'], []);
    // Only the one feature: its package's other stays in the dropdown.
    expect(listedTools(h.panel()!)).toEqual(['feature:ws.taper', 'feature:acme.boss', 'feature:beta.rack']);
    expect(pinnedTools(h.container, '@beta/gears')).toEqual(['feature:beta.gear']);
    const group = h.container.querySelector<HTMLElement>('[data-package="@beta/gears"]')!;
    const gear = group.querySelector<HTMLElement>('[data-tool="feature:beta.gear"]')!;
    expect(gear.className).toContain('tooltip');
    // The description alone, as a built-in tool's tooltip — no label, no package.
    expect(gear.dataset.tip).toBe('A spur gear');
    expect(gear.hasAttribute('title')).toBe(false);
    expect(gear.querySelector('button')!.className).toBe(TOOLBAR_BTN_BASE);
    expect(hidden(gear.querySelector<HTMLElement>('[data-ref="pin"]')!)).toBe(true);
    // Its own group, between dividers, right before the Custom button's.
    expect(group.nextElementSibling).toBe(h.host.previousElementSibling);
    expect(group.previousElementSibling!.className).toContain('w-px');

    // The rack joins the gear in the gears' group; the project's own lead the bar.
    h.pinOf('feature:beta.rack').click();
    h.pinOf('feature:ws.taper').click();
    h.pinOf('feature:acme.boss').click();
    expect(pinnedTools(h.container, '@beta/gears')).toEqual(['feature:beta.gear', 'feature:beta.rack']);
    expect(barOrder(h.container)).toEqual(['workspace', '@acme/kit', '@beta/gears']);
    expect(h.changes).toHaveBeenLastCalledWith([
      'custom:@acme/kit/feature:acme.boss',
      'custom:@beta/gears/feature:beta.gear',
      'custom:@beta/gears/feature:beta.rack',
      'custom:feature:ws.taper',
    ], []);
  });

  it('unpins from a right-click on the pinned feature, putting it alone back in the dropdown', () => {
    const h = pinnedMount();
    h.pins.set(['custom:@beta/gears/feature:beta.gear', 'custom:@beta/gears/feature:beta.rack']);
    expect(h.changes).not.toHaveBeenCalled();
    const gearButton = h.container.querySelector<HTMLElement>('[data-package="@beta/gears"] [data-tool="feature:beta.gear"] button')!;
    gearButton.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 20, clientY: 30 }));
    const rows = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    expect(rows.map(r => r.textContent!.trim())).toEqual(['Unpin']);
    rows[0].click();
    expect(h.changes).toHaveBeenLastCalledWith(['custom:@beta/gears/feature:beta.rack'], []);
    expect(pinnedTools(h.container, '@beta/gears')).toEqual(['feature:beta.rack']);
    h.button.click();
    const gear = h.panel()!.querySelector<HTMLElement>('[data-group="@beta/gears"] [data-tool="feature:beta.gear"]')!;
    expect(gear.title).toBe('A spur gear');
    expect(gear.dataset.tip).toBeUndefined();
  });

  it('opens no unpin menu on a right-click in the dropdown', () => {
    const h = pinnedMount();
    h.button.click();
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    h.cellButton('beta.gear').dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(document.querySelector('[role="menuitem"]')).toBeNull();
  });

  it('arms the pinned button, not the Custom one, while its dialog is open', () => {
    const h = pinnedMount();
    h.pins.set(['custom:@acme/kit/feature:acme.boss']);
    const boss = h.menu.entries.find(c => c.spec.id === 'acme.boss')!;
    const onClick = vi.fn();
    boss.onClick = onClick;
    h.container.querySelector<HTMLButtonElement>('[data-tool="feature:acme.boss"] button')!.click();
    expect(onClick).toHaveBeenCalledOnce();
    boss.setActive(true);
    expect(h.menu.isActive).toBe(false);
    expect(boss.el.querySelector('button')!.className).toBe(TOOLBAR_BTN_ACTIVE);
    expect(h.button.className).toBe(TOOLBAR_BTN_BASE);
  });

  it('hides the pinned groups during a sketch, and drops a group whose features leave the catalog', () => {
    const h = pinnedMount();
    h.pins.set(['custom:@beta/gears/feature:beta.gear']);
    const group = h.container.querySelector<HTMLElement>('[data-package="@beta/gears"]')!;
    h.menu.setSketchHidden(true);
    expect(hidden(group)).toBe(true);
    h.menu.setSketchHidden(false);
    expect(hidden(group)).toBe(false);
    for (const cell of h.menu.entries.filter(c => c.spec.package?.name === '@beta/gears')) {
      cell.remove();
    }
    expect(h.container.querySelector('[data-package]')).toBeNull();
    // Still pinned: the feature returns to the bar once offered again.
    expect(h.pins.pinnedTools).toEqual(['custom:@beta/gears/feature:beta.gear']);
    h.menu.add(spec('beta.gear', 'Gear', { package: gears }));
    expect(pinnedTools(h.container, '@beta/gears')).toEqual(['feature:beta.gear']);
  });

  it('with every feature pinned, the Custom button says so — or leaves the bar with no way to the hub', () => {
    const pins = new ToolbarPins();
    const h = mount(pins);
    h.menu.add(spec('acme.boss', 'Boss', { package: kit }));
    pins.pin('custom:@acme/kit/feature:acme.boss');
    expect(h.menu.isVisible).toBe(false);
    expect(hidden(h.host)).toBe(true);
    h.menu.setEmptyAction(() => undefined);
    expect(hidden(h.host)).toBe(false);
    h.button.click();
    expect(h.panel()!.querySelector('[data-ref="empty"]')!.textContent).toContain('Every custom feature is pinned to the toolbar');
  });

  it('keeps a package pinned whole from before: each of its features becomes a pin of its own, the first unpin retiring the package', () => {
    const h = pinnedMount();
    h.pins.set([], ['@beta/gears']);
    expect(pinnedTools(h.container, '@beta/gears')).toEqual(['feature:beta.gear', 'feature:beta.rack']);
    expect(h.changes).toHaveBeenLastCalledWith(
      ['custom:@beta/gears/feature:beta.gear', 'custom:@beta/gears/feature:beta.rack'], ['@beta/gears']);
    h.menu.unpinCell(h.menu.entries.find(c => c.spec.id === 'beta.rack')!);
    expect(h.changes).toHaveBeenLastCalledWith(['custom:@beta/gears/feature:beta.gear'], []);
    expect(pinnedTools(h.container, '@beta/gears')).toEqual(['feature:beta.gear']);
  });

  it('gives an entry that cannot be offered no pin', () => {
    const h = pinnedMount();
    h.menu.add({ id: null, label: 'Broken', iconSrc: 'x', tip: 'Broken can\'t be offered', group: 'create', disabled: true });
    h.button.click();
    const broken = h.menu.entries.find(c => c.spec.label === 'Broken')!.el;
    expect(h.panel()!.contains(broken)).toBe(true);
    expect(hidden(broken.querySelector<HTMLElement>('[data-ref="pin"]')!)).toBe(true);
  });
});

describe('the Custom button with no custom features (H11)', () => {
  it('stays on the bar, says none are installed, and opens the Hub panel from its button', () => {
    const { host, menu, button, panel } = mount();
    const openHub = vi.fn();
    menu.setEmptyAction(openHub);
    expect(hidden(host)).toBe(false);
    expect(menu.isVisible).toBe(true);
    button.click();
    expect(panel()!.querySelector('[data-ref="empty"]')!.textContent).toContain('No custom features installed. Check FluidCAD Hub');
    panel()!.querySelector<HTMLButtonElement>('[data-ref="open-hub"]')!.click();
    expect(openHub).toHaveBeenCalledTimes(1);
    expect(menu.isOpen).toBe(false);
  });

  it('still leaves the bar during a sketch, and lists features again once one arrives', () => {
    const { host, menu, button, panel } = mount();
    menu.setEmptyAction(() => undefined);
    menu.setSketchHidden(true);
    expect(hidden(host)).toBe(true);
    menu.setSketchHidden(false);
    expect(hidden(host)).toBe(false);
    menu.add(spec('acme.standoff', 'Standoff'));
    button.click();
    expect(panel()!.querySelector('[data-ref="empty"]')).toBeNull();
    expect(panel()!.querySelector('[data-tool="feature:acme.standoff"]')).not.toBeNull();
  });
});
