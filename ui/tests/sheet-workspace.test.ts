// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SHEET_WORKSPACE, SheetWorkspace } from '../src/interactive/sheet-view/sheet-workspace';
import type { WorkspaceContext } from '../src/workspace/workspace';

// The sheet workspace's room: the pane starts right of the docked panel
// column and ends above the caption, so the paper is never under either,
// and its fit keeps clear of the error banner.

type Rect = { left: number; top: number; width: number; height: number };
const place = (el: HTMLElement, rect: () => Rect) => {
  el.getBoundingClientRect = () => {
    const { left, top, width, height } = rect();
    return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) };
  };
};

function mount(more: Partial<ConstructorParameters<typeof SheetWorkspace>[1]> = {}) {
  const page = document.createElement('div');
  const root = document.createElement('div');
  const header = document.createElement('div');
  const body = document.createElement('div');
  root.append(header, body);
  const panel = document.createElement('div');
  panel.dataset.railPanel = '';
  const banner = document.createElement('div');
  banner.id = 'fluidcad-error-banner';
  page.append(root, panel, banner);
  document.body.appendChild(page);
  const handlers = new Map<string, () => void>();
  const pressed = new Map<string, boolean>();
  const hidden = new Map<string, boolean>();
  const enabled = new Map<string, boolean>();
  const context = {
    root, header, body,
    command: (id: string) => ({
      onRun: (run: () => void) => handlers.set(id, run),
      setPressed: (value: boolean) => pressed.set(id, value),
      setHidden: (value: boolean) => hidden.set(id, value),
      setEnabled: (value: boolean) => enabled.set(id, value),
    }),
  } as unknown as WorkspaceContext;
  const deps = { onExport: vi.fn(), onInsertTool: vi.fn(), onProjectedTool: vi.fn(), onSectionTool: vi.fn(), onAnnotationTool: vi.fn(), onHistory: vi.fn(), ...more };
  const workspace = new SheetWorkspace(context, deps);
  const ground = body.querySelector<HTMLElement>('[data-ref="sheet-ground"]')!;
  const host = body.querySelector<HTMLElement>('[data-ref="sheet-pane"]')!;
  const caption = body.querySelector<HTMLElement>('[data-ref="sheet-caption"]')!;
  // The ground at (48, 104), 1392 × 796; the pane what its margins leave of it.
  const area = { width: 1392, height: 796 };
  place(ground, () => ({ left: 48, top: 104, ...area }));
  place(host, () => {
    const left = parseFloat(host.style.marginLeft) || 0;
    const bottom = parseFloat(host.style.marginBottom) || 0;
    return { left: 48 + left, top: 104, width: area.width - left, height: area.height - bottom };
  });
  const column = { left: 60, width: 220 };
  place(panel, () => ({ left: column.left, top: 116, width: column.width, height: 300 }));
  const error = { height: 0 };
  place(banner, () => ({ left: 444, top: 112, width: 600, height: error.height }));
  const svg = host.querySelector<SVGSVGElement>('svg[data-ref="svg"]')!;
  const sheet = {
    key: 'a#0',
    sheet: { name: 'Sheet 1', size: { width: 420, height: 297 }, views: [] },
    page: { svg: '<svg viewBox="0 0 420 297"><g stroke-width="0.5"><path d="M 0 0 L 1 1"/></g></svg>' },
  } as unknown as Parameters<SheetWorkspace['show']>[0];
  /** The paper's edges in pixels from the pane's own corner. */
  const paper = () => {
    const [x, y, w, h] = svg.getAttribute('viewBox')!.split(' ').map(Number);
    const rect = host.getBoundingClientRect();
    const scale = Math.max(w / rect.width, h / rect.height);
    const offsetX = (rect.width * scale - w) / 2;
    const offsetY = (rect.height * scale - h) / 2;
    return { left: (offsetX - x) / scale, top: (offsetY - y) / scale, right: (offsetX - x + 420) / scale, bottom: (offsetY - y + 297) / scale };
  };
  return { workspace, ground, host, caption, panel, column, area, error, sheet, paper, handlers, pressed, hidden, enabled, deps };
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('SheetWorkspace', () => {
  it('the pane starts right of the docked column and ends above the caption, and the fit is into what is left', () => {
    const { workspace, host, caption, sheet, paper } = mount();
    workspace.show(sheet, 'Sheet 1 — A3 · ISO');
    // The column ends at 280 on the page, 232 into the ground; a little air after it.
    expect(host.style.marginLeft).toBe('240px');
    expect(host.style.marginBottom).toBe('32px');
    expect(caption.textContent).toBe('Sheet 1 — A3 · ISO');
    // The caption is no child of the pane, which clips: it lies in the strip under it.
    expect(host.contains(caption)).toBe(false);
    const rect = host.getBoundingClientRect();
    const fitted = paper();
    expect(fitted.left).toBeGreaterThanOrEqual(28 - 1e-6);
    expect(fitted.right).toBeLessThanOrEqual(rect.width - 28 + 1e-6);
    expect(fitted.top).toBeGreaterThanOrEqual(28 - 1e-6);
    expect(fitted.bottom).toBeLessThanOrEqual(rect.height - 28 + 1e-6);
  });

  it('follows the column: resized, hidden, and not docked on a narrow page', () => {
    const { workspace, host, column, area, sheet } = mount();
    workspace.show(sheet, 'Sheet 1');
    column.width = 300;
    workspace.panelChanged();
    expect(host.style.marginLeft).toBe('320px');
    // Hidden: the pane is the whole ground.
    column.width = 0;
    workspace.panelChanged();
    expect(host.style.marginLeft).toBe('');
    // A phone: the column would take half the ground, so it lies over the pane as it does over the model.
    column.width = 220;
    area.width = 400;
    workspace.onResized();
    expect(host.style.marginLeft).toBe('');
    area.width = 1392;
    workspace.onResized();
    expect(host.style.marginLeft).toBe('240px');
  });

  it('no caption, no strip', () => {
    const { workspace, host } = mount();
    workspace.show(null, '', 'This drawing has no render to show yet.');
    expect(host.style.marginBottom).toBe('');
  });

  it('a fit keeps the paper under the error banner, unless the banner is too tall to fit under', () => {
    const { workspace, error, sheet, paper } = mount();
    workspace.show(sheet, 'Sheet 1');
    const clear = paper().top;
    // A banner of one line: from 112 to 164 on the page, 60 into the pane.
    error.height = 52;
    workspace.onResized();
    expect(paper().top).toBeGreaterThan(60 + 28);
    // Gone again.
    error.height = 0;
    workspace.onResized();
    expect(paper().top).toBeCloseTo(clear, 6);
    // A compile error with its excerpt, over half the pane: the sheet stays as it was.
    error.height = 420;
    workspace.onResized();
    expect(paper().top).toBeCloseTo(clear, 6);
  });

  // The view properties panel lay over the right of the paper once a view was picked.
  it('a pick moves nothing, and a fit asked for while a dialog is docked over the right keeps the paper beside it', () => {
    const { workspace, host, handlers, sheet, paper } = mount();
    const dialog = document.createElement('div');
    dialog.className = 'fluidcad-dialog-dock';
    document.body.appendChild(dialog);
    const dock = { width: 0 };
    // Docked top right of the model's area, 16 from its edge, as the feature dialogs are.
    place(dialog, () => ({ left: 1440 - 16 - dock.width, top: 196, width: dock.width, height: dock.width > 0 ? 420 : 0 }));
    workspace.show(sheet, 'Sheet 1');
    const before = paper();

    // A view is picked: the panel is there, and the paper is where it was — also after a render and a resize.
    dock.width = 380;
    expect(paper()).toEqual(before);
    workspace.show(sheet, 'Sheet 1');
    workspace.onResized();
    expect(paper()).toEqual(before);
    expect(before.right).toBeGreaterThan(1440 - 16 - 380 - host.getBoundingClientRect().left);

    // Fit: the paper ends left of the panel, with the fit's own room.
    handlers.get('fit')!();
    const beside = paper();
    expect(beside.right).toBeLessThanOrEqual(1440 - 16 - 380 - host.getBoundingClientRect().left - 28);
    expect(beside.left).toBeGreaterThanOrEqual(28 - 1e-6);

    // The view is let go: the panel is gone, and again nothing moves until a fit is asked for.
    dock.width = 0;
    workspace.show(sheet, 'Sheet 1');
    workspace.onResized();
    expect(paper()).toEqual(beside);
    handlers.get('fit')!();
    expect(paper().right).toBeCloseTo(before.right, 6);
    expect(paper().left).toBeCloseTo(before.left, 6);
  });

  it('a sheet shown for the first time is fitted beside a dialog docked then, and one across the page is no dock', () => {
    const { workspace, host, handlers, sheet, paper } = mount();
    const dialog = document.createElement('div');
    dialog.className = 'fluidcad-dialog-dock';
    document.body.appendChild(dialog);
    const dock = { left: 1440 - 16 - 380, width: 380 };
    place(dialog, () => ({ left: dock.left, top: 196, width: dock.width, height: 420 }));
    workspace.show(sheet, 'Sheet 1');
    expect(paper().right).toBeLessThanOrEqual(dock.left - host.getBoundingClientRect().left - 28);
    // A phone's sheet across the bottom of the page.
    dock.left = 0;
    dock.width = 1440;
    handlers.get('fit')!();
    expect(paper().right).toBeGreaterThan(1440 - 16 - 380 - host.getBoundingClientRect().left);
  });

  it('Undo, Redo, Insert view, Projected view, Section view, Detail view, Auxiliary view, Dimension, Centerline, Note, Fit and Export are its buttons', () => {
    const { workspace, handlers, sheet, paper, deps } = mount();
    workspace.show(sheet, 'Sheet 1');
    expect([...handlers.keys()].sort()).toEqual(['auxiliary-view', 'centerline', 'detail-view', 'dimension', 'export', 'fit', 'insert-view', 'note', 'projected-view', 'redo', 'section-view', 'undo']);
    expect(SHEET_WORKSPACE.commands!.map(command => command.id)).toEqual(['undo', 'redo', 'insert-view', 'projected-view', 'section-view', 'detail-view', 'auxiliary-view', 'dimension', 'centerline', 'note', 'fit', 'export']);
    // The section and detail tools tell the page which, beside the view tools, and stay down while they have the pane.
    for (const tool of ['section-view', 'detail-view', 'auxiliary-view'] as const) {
      handlers.get(tool)!();
      expect(deps.onSectionTool).toHaveBeenLastCalledWith(tool);
      workspace.setToolPressed(tool, true);
      expect(SHEET_WORKSPACE.commands!.find(command => command.id === tool)!.toggle).toBe(true);
    }
    // The annotation tools tell the page which, and stay down while they have the pane; the dimension tool has the sketcher's key.
    for (const tool of ['dimension', 'centerline', 'note'] as const) {
      handlers.get(tool)!();
      expect(deps.onAnnotationTool).toHaveBeenLastCalledWith(tool);
      workspace.setToolPressed(tool, true);
    }
    const declared = Object.fromEntries(SHEET_WORKSPACE.commands!.map(command => [command.id, command]));
    expect([declared.dimension.toggle, declared.centerline.toggle, declared.note.toggle]).toEqual([true, true, true]);
    expect(declared.dimension.shortcut).toBe('d');
    const fitted = paper();
    handlers.get('fit')!();
    expect(paper()).toEqual(fitted);
    handlers.get('export')!();
    expect(deps.onExport).toHaveBeenCalledTimes(1);
    handlers.get('insert-view')!();
    handlers.get('projected-view')!();
    expect(deps.onInsertTool).toHaveBeenCalledTimes(1);
    expect(deps.onProjectedTool).toHaveBeenCalledTimes(1);
    // The page's own Undo and Redo are under the sheet's buttons: these step the same history.
    handlers.get('undo')!();
    handlers.get('redo')!();
    expect(deps.onHistory.mock.calls).toEqual([['undo'], ['redo']]);
  });

  it('a tool\'s button is down while its tool has the pane, and Undo and Redo are greyed, never hidden, each without a step of its own', () => {
    const { workspace, pressed, hidden, enabled } = mount();
    workspace.setToolPressed('insert-view', true);
    expect(pressed.get('insert-view')).toBe(true);
    workspace.setToolPressed('insert-view', false);
    workspace.setToolPressed('projected-view', true);
    expect([pressed.get('insert-view'), pressed.get('projected-view')]).toEqual([false, true]);
    // Declared greyed, so they are before the workspace has said anything; and neither is declared hidden.
    const declared = Object.fromEntries(SHEET_WORKSPACE.commands!.map(command => [command.id, command]));
    expect([declared.undo.disabled, declared.redo.disabled]).toEqual([true, true]);
    expect(SHEET_WORKSPACE.commands!.some(command => command.hidden)).toBe(false);
    workspace.setHistory({ undo: false, redo: false });
    expect([enabled.get('undo'), enabled.get('redo')]).toEqual([false, false]);
    // A drag: a step to undo. Then an undo: one to redo, and none left to undo.
    workspace.setHistory({ undo: true, redo: false });
    expect([enabled.get('undo'), enabled.get('redo')]).toEqual([true, false]);
    workspace.setHistory({ undo: false, redo: true });
    expect([enabled.get('undo'), enabled.get('redo')]).toEqual([false, true]);
    expect(hidden.size).toBe(0);
  });
});

describe('SheetWorkspace: what the sheet has to be put right', () => {
  it('says how many annotations dangle before the caption, for as long as any does, and a press tells the page', () => {
    const { workspace, ground, sheet, deps } = mount();
    const badge = ground.querySelector<HTMLButtonElement>('[data-ref="sheet-dangling"]')!;
    const onDangling = vi.fn();
    (deps as { onDangling?: () => void }).onDangling = onDangling;
    workspace.show(sheet, 'Sheet 1 — A3 · ISO');
    expect(badge.classList.contains('hidden')).toBe(true);
    expect(badge.classList.contains('inline-flex')).toBe(false);
    workspace.show(sheet, 'Sheet 1 — A3 · ISO', '', { text: '2 dangling dimensions', title: 'Height: no feature' });
    expect(badge.classList.contains('hidden')).toBe(false);
    expect(badge.textContent!.trim()).toBe('2 dangling dimensions');
    expect(badge.title).toBe('Height: no feature');
    // Beside the caption in its strip, not in the pane, which clips.
    expect(badge.parentElement).toBe(ground.querySelector('[data-ref="sheet-caption"]')!.parentElement);
    badge.click();
    expect(onDangling).toHaveBeenCalledTimes(1);
    // Put right: the next render says nothing, and the count is gone.
    workspace.show(sheet, 'Sheet 1 — A3 · ISO');
    expect(badge.classList.contains('hidden')).toBe(true);
    expect(badge.textContent!.trim()).toBe('');
  });

  it('the pick tool\'s drag is the page\'s: asked when a press is dragged, told its release as a click, and told when Escape calls it off', () => {
    const drags = { onPickDragStart: vi.fn(() => true), onPickDragCancel: vi.fn(), onPickClick: vi.fn(), onPickMove: vi.fn() };
    const { workspace, host, sheet, paper } = mount(drags);
    workspace.show(sheet, 'Sheet 1');
    workspace.pane.armPick({ hint: 'Crop: drag across what the view keeps', snaps: false });
    const svg = host.querySelector<SVGSVGElement>('svg[data-ref="svg"]')!;
    const pointer = (type: string, clientX: number, clientY: number, buttons = 0) => {
      const event = new MouseEvent(type, { bubbles: true, clientX, clientY, button: 0, buttons });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      svg.dispatchEvent(event);
    };
    const before = paper();
    pointer('pointerdown', 600, 400);
    pointer('pointermove', 640, 430, 1);
    expect(drags.onPickDragStart).toHaveBeenCalledTimes(1);
    expect(drags.onPickMove).toHaveBeenCalledTimes(1);
    pointer('pointerup', 700, 480);
    expect(drags.onPickClick).toHaveBeenCalledTimes(1);
    expect(drags.onPickClick.mock.calls[0][2]).toMatchObject({ clientX: 700, clientY: 480 });
    // The sheet did not pan under the drag.
    expect(paper()).toEqual(before);
    pointer('pointerdown', 600, 400);
    pointer('pointermove', 640, 430, 1);
    host.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(drags.onPickDragCancel).toHaveBeenCalledTimes(1);
    pointer('pointerup', 700, 480);
    expect(drags.onPickClick).toHaveBeenCalledTimes(1);
  });
});
