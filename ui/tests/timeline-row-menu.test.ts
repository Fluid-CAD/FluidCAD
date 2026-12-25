// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TimelinePanel } from '../src/ui/timeline-panel';
import type { EngineClient } from '../src/engine-client';
import type { SceneObjectRender } from '../src/types';

// The row menu without a right-click. A finger has no right button, and
// Safari on an iPad sends no `contextmenu` for a long press, so every row a
// right-click answers with actions wears a dots button that opens the very
// same menu; and "Move into part…" in that menu is the drag onto a part row
// without the drag — the same targets, the same call.

Element.prototype.scrollIntoView = vi.fn();

const MODEL = '/ws/bracket.part.js';
const OTHER = '/ws/cover.part.js';
const LOOSE = '/ws/notes.fluid.js';
const PACKAGE_FILE = '/lib/@acme/kit/0.1.0/plate.part.js';
const KIT = { name: '@acme/kit', version: '0.1.0' };

const at = (filePath: string, line: number) => ({ filePath, line, column: 1 });

// `type` is the backend's name for the row: sketch curves and package cuts
// carry names `ObjectType` does not list.
function row(id: string, extra: Partial<Omit<SceneObjectRender, 'type'>> & { type: string }): SceneObjectRender {
  return { id, name: id, visible: true, sceneShapes: [], ownShapes: [], ...extra } as unknown as SceneObjectRender;
}

const FRAME = {
  origin: { x: 0, y: 0, z: 0 }, xDirection: { x: 1, y: 0, z: 0 },
  yDirection: { x: 0, y: 1, z: 0 }, normal: { x: 0, y: 0, z: 1 },
};

/**
 * body > [pad, connector bolt], profile (a closed sketch) > [edge, a placed
 * dimension], boss, round, lid, then a part and a feature of another file,
 * a feature of a file with no part, a package's part and its feature, and
 * a row with no statement.
 */
function scene(): SceneObjectRender[] {
  return [
    row('body', { type: 'part', isContainer: true, sourceLocation: at(MODEL, 1) }),
    row('pad', { type: 'extrude', parentId: 'body', sourceLocation: at(MODEL, 2) }),
    row('bolt', { type: 'connector', parentId: 'body', sourceLocation: at(MODEL, 3), object: { name: 'bolt', ...FRAME } }),
    row('profile', { type: 'sketch', isContainer: true, closed: true, sourceLocation: at(MODEL, 10) }),
    row('edge', { type: 'line', parentId: 'profile', sourceLocation: at(MODEL, 11) }),
    row('width', {
      type: 'constraint', uniqueType: 'constraint-distance', parentId: 'profile', sourceLocation: at(MODEL, 12),
      object: { label: [4, 2], spec: { axis: 'x' } },
    }),
    row('boss', { type: 'extrude', sourceLocation: at(MODEL, 20) }),
    row('round', { type: 'fillet', sourceLocation: at(MODEL, 21) }),
    row('lid', { type: 'part', isContainer: true, sourceLocation: at(MODEL, 30) }),
    row('cover', { type: 'part', isContainer: true, sourceLocation: at(OTHER, 1) }),
    row('rim', { type: 'extrude', sourceLocation: at(OTHER, 9) }),
    row('stray', { type: 'extrude', sourceLocation: at(LOOSE, 4) }),
    row('plate', { type: 'part', isContainer: true, sourceLocation: at(PACKAGE_FILE, 4), package: KIT }),
    row('plate-hole', { type: 'cut', parentId: 'plate', sourceLocation: at(PACKAGE_FILE, 6), package: KIT }),
    row('ghost', { type: 'extrude' }),
  ];
}

afterEach(() => {
  document.body.innerHTML = '';
});

function mount(options: { editor?: boolean; items?: SceneObjectRender[]; moves?: boolean } = {}) {
  const items = options.items ?? scene();
  const container = document.createElement('div');
  document.body.appendChild(container);
  const editor = {
    addBreakpoint: vi.fn(),
    gotoSource: vi.fn(),
    renameFeature: vi.fn(),
    removeFeature: vi.fn(),
  };
  const client = {
    savePreference: vi.fn(),
    rollback: vi.fn(),
    editor: options.editor === false ? undefined : editor,
  } as unknown as EngineClient;
  const timeline = new TimelinePanel(
    container, client,
    () => undefined, () => undefined, () => undefined, () => false, () => undefined, () => 1, () => undefined,
  );
  const setActivePart = vi.fn(() => false);
  timeline.setActivePart = setActivePart;
  timeline.isFeatureEditable = (obj) => obj.type === 'extrude' || obj.type === 'fillet';
  timeline.onFeatureEdit = vi.fn();
  timeline.onToggleRowShown = vi.fn();
  timeline.onCopyConnector = vi.fn();
  const onMoveToPart = vi.fn();
  if (options.moves !== false) {
    timeline.onMoveToPart = onMoveToPart;
  }
  timeline.update(items, items.length - 1);
  // The folded groups hold rows with menus of their own.
  container.querySelector<HTMLElement>('[data-constraints-toggle]')?.click();
  container.querySelector<HTMLElement>('[data-group-toggle]')?.click();

  const indexOf = (id: string) => items.findIndex((o) => o.id === id);
  const rowEl = (id: string) => container.querySelector<HTMLElement>(`[data-index="${indexOf(id)}"]`)!;
  const dots = (id: string) => rowEl(id).querySelector<HTMLButtonElement>('[data-row-menu]');
  /** The open menu's rows, by action; null while no menu is showing. */
  const menuActions = () => {
    const menu = container.querySelector('.menu');
    return menu ? Array.from(menu.querySelectorAll<HTMLElement>('[data-action]')).map((el) => el.dataset.action!) : null;
  };
  const menuLabels = () => Array.from(container.querySelectorAll<HTMLElement>('.menu [data-action]')).map((el) => el.textContent!.trim());
  const rightClick = (id: string) => {
    rowEl(id).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 20, clientY: 20 }));
  };
  const action = (name: string) => container.querySelector<HTMLButtonElement>(`[data-action="${name}"]`);
  /** The parts the open "Move into" list offers, by row id. */
  const moveTargets = () => Array.from(container.querySelectorAll<HTMLElement>('[data-move-target]'))
    .map((el) => items[Number(el.dataset.moveTarget)].id);
  const pickTarget = (id: string) => container.querySelector<HTMLElement>(`[data-move-target="${indexOf(id)}"]`)!.click();
  return {
    container, timeline, client, editor, items, setActivePart, onMoveToPart,
    indexOf, rowEl, dots, menuActions, menuLabels, rightClick, action, moveTargets, pickTarget,
  };
}

/** A drag carries a `dataTransfer` jsdom has no constructor for. */
function dragEvent(type: string): Event {
  return Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
    dataTransfer: { setData: vi.fn(), setDragImage: vi.fn(), effectAllowed: '', dropEffect: '' },
  });
}

describe('timeline — the row menu from the dots', () => {
  it('gives every row a right-click answers with actions a dots button that opens the same menu', () => {
    const h = mount();
    const withMenu: string[] = [];
    for (const obj of h.items) {
      h.rightClick(obj.id!);
      const fromRightClick = h.menuActions();
      // Any click outside dismisses; the next open would too.
      h.rightClick('ghost');
      if (fromRightClick === null) {
        expect(h.dots(obj.id!), `dots on ${obj.id}`).toBeNull();
        continue;
      }
      withMenu.push(obj.id!);
      const dots = h.dots(obj.id!);
      expect(dots, `dots on ${obj.id}`).not.toBeNull();
      dots!.click();
      expect(h.menuActions(), `menu of ${obj.id}`).toEqual(fromRightClick);
    }
    // A package's rows keep their one-line note and no button; a row with
    // no statement has neither.
    expect(withMenu).toEqual(['body', 'pad', 'bolt', 'profile', 'edge', 'width', 'boss', 'round', 'lid', 'cover', 'rim', 'stray']);
  });

  it('lists Rename, Edit, Breakpoint here and Remove on a feature row, a part being the only row with a material', () => {
    const h = mount();
    h.dots('pad')!.click();
    expect(h.menuLabels()).toEqual(['Rename', 'Edit feature', 'Breakpoint here', 'Remove']);
    h.dots('profile')!.click();
    expect(h.menuLabels()).toEqual(['Rename', 'Edit sketch', 'Move into part…', 'Breakpoint here', 'Remove']);
    h.dots('bolt')!.click();
    expect(h.menuLabels()).toEqual(['Rename', 'Copy…', 'Breakpoint here', 'Remove']);
    h.dots('width')!.click();
    expect(h.menuLabels()).toEqual(['Rename', 'Reset label position', 'Breakpoint here', 'Remove']);
    h.dots('body')!.click();
    expect(h.menuLabels()).toEqual(['Rename', 'Set material…', 'Set appearance…', 'Breakpoint here', 'Remove']);
  });

  it('runs the menu\'s actions on the row whose dots opened it', () => {
    const h = mount();
    h.dots('round')!.click();
    h.action('remove')!.click();
    expect(h.editor.removeFeature).toHaveBeenCalledWith(at(MODEL, 21));
    h.dots('boss')!.click();
    h.action('edit')!.click();
    const edited = vi.mocked(h.timeline.onFeatureEdit!).mock.calls[0];
    expect(edited.slice(0, 2)).toEqual([expect.objectContaining({ id: 'boss' }), h.indexOf('boss')]);
    h.dots('bolt')!.click();
    h.action('copy-connector')!.click();
    expect(h.timeline.onCopyConnector).toHaveBeenCalledWith(expect.objectContaining({ id: 'bolt' }));
  });

  it('opens the menu without rolling back to the row, editing it or activating its part', () => {
    const h = mount();
    h.dots('boss')!.click();
    h.dots('boss')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    h.dots('lid')!.click();
    expect(h.client.rollback).not.toHaveBeenCalled();
    expect(h.editor.addBreakpoint).not.toHaveBeenCalled();
    expect(h.timeline.onFeatureEdit).not.toHaveBeenCalled();
    expect(h.setActivePart).not.toHaveBeenCalled();
    expect(h.menuActions()).not.toBeNull();
  });

  it('names each button, and shows a part\'s always and the others the way a row\'s eye is shown', () => {
    const h = mount();
    const part = h.dots('lid')!;
    expect(part.title).toBe('Part actions');
    expect(part.getAttribute('aria-label')).toBe('Part actions: lid');
    expect(part.classList.contains('opacity-0')).toBe(false);

    const feature = h.dots('boss')!;
    expect(feature.title).toBe('Feature actions');
    expect(feature.getAttribute('aria-label')).toBe('Feature actions: boss');
    expect(feature.getAttribute('aria-haspopup')).toBe('menu');
    // The eye's own reveal, which styles.css answers where nothing hovers —
    // unless the control names its own opacity for a coarse pointer.
    for (const cls of ['opacity-0', 'group-hover:opacity-100']) {
      expect(feature.classList.contains(cls), cls).toBe(true);
    }
    expect(feature.className).not.toContain('pointer-coarse:opacity-');
  });

  it('keeps a quote in a row\'s name inside the button\'s label', () => {
    const items = scene();
    items.find((o) => o.id === 'boss')!.name = 'the "big" boss';
    const h = mount({ items });
    expect(h.dots('boss')!.getAttribute('aria-label')).toBe('Feature actions: the "big" boss');
    expect(h.dots('boss')!.dataset.rowMenu).toBe(String(h.indexOf('boss')));
  });

  it('sits after the eye on a row that has one, the eye alone pushing the pair to the row\'s end', () => {
    const h = mount();
    const eye = h.rowEl('profile').querySelector<HTMLElement>('[data-show-eye]')!;
    const dots = h.dots('profile')!;
    expect(eye.nextElementSibling).toBe(dots);
    expect(eye.classList.contains('ml-auto')).toBe(true);
    expect(dots.classList.contains('ml-auto')).toBe(false);
    // Alone, the dots do the pushing.
    expect(h.dots('boss')!.classList.contains('ml-auto')).toBe(true);
    // Neither is taller than the row's text line.
    expect(dots.classList.contains('h-5')).toBe(true);
  });

  it('offers no button on a host without an editor: there is no action to open', () => {
    const h = mount({ editor: false });
    expect(h.container.querySelector('[data-row-menu]')).toBeNull();
  });
});

describe('timeline — Move into part…', () => {
  it('lists exactly the part rows a drop of the row would land on', () => {
    const h = mount();
    // What takes a drop: the model's top-level parts, in any file — not a package's.
    const dropRows = Array.from(h.container.querySelectorAll<HTMLElement>('[data-drop-part="true"]'))
      .map((el) => h.items[Number(el.dataset.index)].id);
    expect(dropRows).toEqual(['body', 'lid', 'cover']);

    h.dots('boss')!.click();
    expect(h.action('move-to-part')!.textContent!.trim()).toBe('Move into part…');
    h.action('move-to-part')!.click();
    // The list took the menu's place, and it is still open.
    expect(h.action('rename')).toBeNull();
    // A drop on `cover` would be turned down: its file is not the row's.
    expect(h.moveTargets()).toEqual(['body', 'lid']);
    expect(h.container.querySelector('[data-ref="move-targets"]')!.textContent).toContain('Move into');

    h.rightClick('rim');
    h.action('move-to-part')!.click();
    expect(h.moveTargets()).toEqual(['cover']);
  });

  it('makes the call a drop on the part row makes', () => {
    const h = mount();
    h.rowEl('boss').dispatchEvent(dragEvent('dragstart'));
    h.rowEl('lid').dispatchEvent(dragEvent('drop'));
    h.rowEl('boss').dispatchEvent(dragEvent('dragend'));
    expect(h.onMoveToPart).toHaveBeenCalledTimes(1);

    h.dots('boss')!.click();
    h.action('move-to-part')!.click();
    h.pickTarget('lid');
    expect(h.onMoveToPart).toHaveBeenCalledTimes(2);
    expect(h.onMoveToPart.mock.calls[1]).toEqual(h.onMoveToPart.mock.calls[0]);
    expect(h.onMoveToPart.mock.calls[1]).toEqual([MODEL, [20], at(MODEL, 30)]);
    // Picking closed the list.
    expect(h.container.querySelector('[data-move-target]')).toBeNull();
  });

  it('moves the whole selection from a row that is part of it, as a drag of that row does', () => {
    const h = mount();
    h.rowEl('round').dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
    h.rowEl('boss').dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
    h.rowEl('profile').dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));

    h.dots('round')!.click();
    expect(h.action('move-to-part')!.textContent!.trim()).toBe('Move 3 features into part…');
    h.action('move-to-part')!.click();
    expect(h.container.querySelector('[data-ref="move-targets"]')!.textContent).toContain('Move 3 features into');
    h.pickTarget('body');
    expect(h.onMoveToPart).toHaveBeenLastCalledWith(MODEL, [10, 20, 21], at(MODEL, 1));

    // The dots left the selection alone; a row outside it moves by itself.
    h.rowEl('round').dispatchEvent(dragEvent('dragstart'));
    h.rowEl('body').dispatchEvent(dragEvent('drop'));
    h.rowEl('round').dispatchEvent(dragEvent('dragend'));
    expect(h.onMoveToPart.mock.calls[1]).toEqual(h.onMoveToPart.mock.calls[0]);
  });

  it('moves a row outside the selection alone', () => {
    const h = mount();
    h.rowEl('round').dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
    h.rightClick('boss');
    expect(h.action('move-to-part')!.textContent!.trim()).toBe('Move into part…');
    h.action('move-to-part')!.click();
    h.pickTarget('lid');
    expect(h.onMoveToPart).toHaveBeenCalledWith(MODEL, [20], at(MODEL, 30));
  });

  it('is absent on the rows that do not drag, and where no part would take the row', () => {
    const h = mount();
    // Parts, children of a part or a sketch: none of them drags.
    for (const id of ['body', 'lid', 'pad', 'bolt', 'edge', 'width']) {
      expect(h.rowEl(id).hasAttribute('draggable'), id).toBe(false);
      h.dots(id)!.click();
      expect(h.action('move-to-part'), id).toBeNull();
      expect(h.action('rename'), id).not.toBeNull();
    }
    // Drags, but its file has no part.
    expect(h.rowEl('stray').getAttribute('draggable')).toBe('true');
    h.dots('stray')!.click();
    expect(h.action('move-to-part')).toBeNull();
  });

  it('is absent while sketching, when no row drags and no part takes a drop', () => {
    const items = [...scene(), row('open', { type: 'sketch', isContainer: true, sourceLocation: at(MODEL, 40) })];
    const h = mount({ items });
    expect(h.container.querySelector('[data-drop-part], [draggable]')).toBeNull();
    h.dots('boss')!.click();
    expect(h.action('rename')).not.toBeNull();
    expect(h.action('move-to-part')).toBeNull();
  });

  it('is absent on a host that moves nothing', () => {
    const h = mount({ moves: false });
    h.dots('boss')!.click();
    expect(h.action('move-to-part')).toBeNull();
  });
});
