// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AnnotationPropertiesPanel } from '../src/interactive/sheet-view/annotation-properties-panel';
import type { DrawingRow } from '../src/interactive/sheet-view/drawing-payload';

// The properties of the annotation selected on a sheet: each control one
// change, what the statement sets itself told from what it has without.

const own = { orientation: false, labelAt: false, precision: false, prefix: false, suffix: false };
const base = { parentId: 's', sheet: 0, status: 'ok', warnings: [], sourceLocation: { filePath: '/ws/a.drawing.js', line: 9, column: 3 } };
const dimension = (more: Record<string, unknown> = {}, row: Record<string, unknown> = {}): DrawingRow => ({
  ...base, id: 'd', kind: 'dimension', name: 'Length',
  dimension: { kind: 'linear', view: 'front', orientation: 'aligned', labelAt: [0, -20], frame: null, value: 100, modelUnit: 'mm', text: '100', precision: 2, prefix: '', suffix: '', supplement: false, dangling: false, own, ...more },
  ...row,
} as unknown as DrawingRow);
const note = (more: Record<string, unknown> = {}): DrawingRow => ({
  ...base, id: 'n', kind: 'note', name: 'General',
  note: { view: null, text: 'BREAK ALL EDGES\n0.5 MAX', at: [30, 30], leader: false, dangling: false, own: { at: true }, ...more },
} as unknown as DrawingRow);

function mount() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const events = { onSet: vi.fn(), onRename: vi.fn(), onReattach: vi.fn(), onDelete: vi.fn(), onClose: vi.fn() };
  const panel = new AnnotationPropertiesPanel(container, events);
  const root = container.querySelector<HTMLElement>('#sheet-annotation-properties')!;
  const role = <T extends HTMLElement = HTMLElement>(name: string) => root.querySelector<T>(`[data-role="${name}"]`)!;
  const type = (name: string, value: string) => {
    const input = role<HTMLInputElement>(name);
    input.value = value;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const shown = (name: string) => !role(name).hidden;
  return { panel, root, role, type, shown, ...events };
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('AnnotationPropertiesPanel', () => {
  it('shows a linear dimension: its name, view and value, how it measures and how it is stated', () => {
    const { panel, role, shown } = mount();
    panel.show(dimension(), 'Front');
    expect(panel.isVisible).toBe(true);
    expect(role('title').textContent).toBe('Dimension');
    expect(role<HTMLInputElement>('name').value).toBe('Length');
    expect(role('view').textContent).toBe('Front');
    expect(role('value').textContent).toBe('100');
    expect(role<HTMLSelectElement>('orientation').value).toBe('aligned');
    expect(role<HTMLInputElement>('precision').value).toBe('2');
    expect(['orientation-row', 'precision-row', 'affix-row', 'position-row'].every(shown)).toBe(true);
    expect(['supplement-row', 'text-row', 'dangling'].some(shown)).toBe(false);
  });

  it('marks what the statement does not set as the default, and offers to take back what it does', () => {
    const { panel, role, onSet } = mount();
    panel.show(dimension(), 'Front');
    expect(role('precision-default').classList.contains('hidden')).toBe(false);
    expect(role('precision-reset').classList.contains('hidden')).toBe(true);
    expect(role('orientation-default').classList.contains('hidden')).toBe(false);
    panel.show(dimension({ precision: 1, orientation: 'vertical', own: { ...own, precision: true, orientation: true } }), 'Front');
    expect(role('precision-default').classList.contains('hidden')).toBe(true);
    role('precision-reset').click();
    expect(onSet).toHaveBeenLastCalledWith({ precision: null });
    role('orientation-reset').click();
    expect(onSet).toHaveBeenLastCalledWith({ orientation: null });
  });

  it('writes each change as the one property it is', () => {
    const { panel, role, type, onSet, onRename } = mount();
    panel.show(dimension(), 'Front');
    type('orientation', 'horizontal');
    expect(onSet).toHaveBeenLastCalledWith({ orientation: 'horizontal' });
    type('precision', '1');
    expect(onSet).toHaveBeenLastCalledWith({ precision: 1 });
    type('prefix', '2× ');
    expect(onSet).toHaveBeenLastCalledWith({ prefix: '2× ' });
    type('suffix', ' H7');
    expect(onSet).toHaveBeenLastCalledWith({ suffix: ' H7' });
    expect(onSet).toHaveBeenCalledTimes(4);
    type('name', 'Overall length');
    expect(onRename).toHaveBeenCalledWith('Overall length');
    expect(role<HTMLInputElement>('suffix').value).toBe(' H7');
  });

  it('states the usual decimals as every one of them when the same number is entered, and takes no number that is none', () => {
    const { panel, role, type, onSet } = mount();
    panel.show(dimension(), 'Front');
    // 2 is the default's most: entered, it is the statement's own, and every decimal is written.
    type('precision', '2');
    expect(onSet).toHaveBeenLastCalledWith({ precision: 2 });
    onSet.mockClear();
    for (const bad of ['', '9', '-1', '1.5', 'x']) {
      type('precision', bad);
    }
    expect(onSet).not.toHaveBeenCalled();
    expect(role<HTMLInputElement>('precision').value).toBe('2');
    panel.show(dimension({ own: { ...own, precision: true } }), 'Front');
    type('precision', '2');
    expect(onSet).not.toHaveBeenCalled();
  });

  it('takes a prefix or a suffix off when it is emptied, and changes nothing that is as it was', () => {
    const { panel, type, onSet, onRename, role } = mount();
    panel.show(dimension({ suffix: ' H7', own: { ...own, suffix: true } }), 'Front');
    type('suffix', ' H7');
    expect(onSet).not.toHaveBeenCalled();
    type('suffix', '');
    expect(onSet).toHaveBeenLastCalledWith({ suffix: null });
    type('name', '  ');
    type('name', 'Length');
    expect(onRename).not.toHaveBeenCalled();
    expect(role<HTMLInputElement>('name').value).toBe('Length');
  });

  it('resets a value placed by hand, and has nothing to reset for one the sheet placed', () => {
    const { panel, role, onSet } = mount();
    panel.show(dimension(), 'Front');
    expect(role<HTMLButtonElement>('reset-position').disabled).toBe(true);
    expect(role('position').textContent).toBe('Placed by the sheet at 0, -20');
    panel.show(dimension({ labelAt: [12, -30], own: { ...own, labelAt: true } }), 'Front');
    expect(role<HTMLButtonElement>('reset-position').disabled).toBe(false);
    expect(role('position').textContent).toBe('Placed by hand at 12, -30');
    role('reset-position').click();
    expect(onSet).toHaveBeenCalledWith({ labelAt: null });
  });

  it('shows a diameter, a radius and an angle by what they are: no orientation, an angle its sector', () => {
    const { panel, role, shown, type, onSet } = mount();
    panel.show(dimension({ kind: 'diameter', orientation: null, text: 'Ø12 H7', suffix: ' H7' }, { name: 'Bore' }), 'Top');
    expect(role('title').textContent).toBe('Diameter');
    expect(shown('orientation-row')).toBe(false);
    expect(role('value').textContent).toBe('Ø12 H7');
    panel.show(dimension({ kind: 'radius', orientation: null, text: 'R10' }), 'Top');
    expect(role('title').textContent).toBe('Radius');
    panel.show(dimension({ kind: 'angle', orientation: null, text: '45°', supplement: true }), 'Front');
    expect(role('title').textContent).toBe('Angle');
    expect(shown('supplement-row')).toBe(true);
    const supplement = role<HTMLInputElement>('supplement');
    expect(supplement.checked).toBe(true);
    supplement.checked = false;
    supplement.dispatchEvent(new Event('change', { bubbles: true }));
    expect(onSet).toHaveBeenLastCalledWith({ supplement: null });
    supplement.checked = true;
    supplement.dispatchEvent(new Event('change', { bubbles: true }));
    expect(onSet).toHaveBeenLastCalledWith({ supplement: true });
    expect(type).toBeDefined();
  });

  it('shows a note: its lines to change, and its place to reset', () => {
    const { panel, role, shown, type, onSet } = mount();
    panel.show(note(), '');
    expect(role('title').textContent).toBe('Note');
    expect(role<HTMLTextAreaElement>('text').value).toBe('BREAK ALL EDGES\n0.5 MAX');
    expect(['view-row', 'value-group', 'orientation-row', 'precision-row', 'affix-row', 'supplement-row'].some(shown)).toBe(false);
    expect(role('position').textContent).toBe('Placed by hand at 30, 30');
    type('text', 'BREAK ALL EDGES\n0.3 MAX\n');
    expect(onSet).toHaveBeenLastCalledWith({ text: 'BREAK ALL EDGES\n0.3 MAX' });
    onSet.mockClear();
    type('text', '   ');
    expect(onSet).not.toHaveBeenCalled();
    expect(role<HTMLTextAreaElement>('text').value).toBe('BREAK ALL EDGES\n0.5 MAX');
    role('reset-position').click();
    expect(onSet).toHaveBeenCalledWith({ labelAt: null });
  });

  it('shows a centerline and a center mark with a name and nothing to set', () => {
    const { panel, role, shown } = mount();
    panel.show({ ...base, id: 'c', kind: 'center-mark', name: 'Corner centre', centerline: { view: 'top', dangling: false } } as unknown as DrawingRow, 'Top');
    expect(role('title').textContent).toBe('Center mark');
    expect(['value-group', 'orientation-row', 'precision-row', 'affix-row', 'text-row', 'position-row', 'dangling'].some(shown)).toBe(false);
    panel.show({ ...base, id: 'c', kind: 'centerline', name: 'Symmetry', centerline: { view: 'top', dangling: false } } as unknown as DrawingRow, 'Top');
    expect(role('title').textContent).toBe('Centerline');
  });

  it('says why a dangling annotation dangles, and offers to re-attach it', () => {
    const { panel, role, shown, onReattach } = mount();
    panel.show(dimension({ dangling: true, text: null, value: null, labelAt: null }, { status: 'error', message: "'Block' has no feature 'Bore'." }), 'Front');
    expect(shown('dangling')).toBe(true);
    expect(role('dangling-reason').textContent).toBe("'Block' has no feature 'Bore'.");
    expect(shown('value')).toBe(false);
    role('reattach').click();
    expect(onReattach).toHaveBeenCalledTimes(1);
  });

  it('keeps what is being typed through a render of the same annotation, and is off while a change is on its way', () => {
    const { panel, role, root, onDelete, onClose } = mount();
    panel.show(dimension(), 'Front');
    const suffix = role<HTMLInputElement>('suffix');
    suffix.focus();
    suffix.value = ' H';
    panel.show(dimension({ precision: 1 }), 'Front');
    expect(suffix.value).toBe(' H');
    expect(role<HTMLInputElement>('precision').value).toBe('1');
    panel.setBusy(true);
    expect(role<HTMLFieldSetElement>('fields').disabled).toBe(true);
    panel.setBusy(false);
    root.querySelector<HTMLButtonElement>('[data-role="delete"]')!.click();
    expect(onDelete).toHaveBeenCalledTimes(1);
    root.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(onClose).toHaveBeenCalledTimes(1);
    panel.hide();
    expect(panel.isVisible).toBe(false);
    // A row that is no annotation shows nothing.
    panel.show({ ...base, id: 'v', kind: 'view', name: 'Front' } as unknown as DrawingRow, '');
    expect(panel.isVisible).toBe(false);
  });
});
