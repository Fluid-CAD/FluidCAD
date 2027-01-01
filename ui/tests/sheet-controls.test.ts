// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DrawingRow } from '../src/interactive/sheet-view/drawing-payload';
import { InsertViewPanel, type InsertPartChoice } from '../src/interactive/sheet-view/insert-view-panel';
import { ScaleField } from '../src/interactive/sheet-view/scale-field';
import { ViewPropertiesPanel } from '../src/interactive/sheet-view/view-properties-panel';
import { CreateDrawingDialog } from '../src/ui/create-drawing-dialog';
import { SheetSettingsPopover } from '../src/ui/sheet-settings-popover';

// The controls a drawing is edited with: what each shows of a view or a
// sheet, and what each asks for when it is changed.

type Properties = NonNullable<DrawingRow['properties']>;
const none = { at: false, scale: false, hiddenLines: false, tangentEdges: false, rotate: false, configuration: false, aligned: false };
const row = (name: string, properties: Partial<Properties> = {}): DrawingRow => ({
  id: name, kind: properties.parent ? 'projected-view' : 'view', name, parentId: 's1', sheet: 0, status: 'ok', warnings: [],
  sourceLocation: { filePath: '/ws/a.drawing.js', line: 7, column: 3 },
  properties: {
    model: 'Bracket', orientation: 'front', side: null, parent: null, aligned: false, at: [86, 202], scale: [2, 1],
    hiddenLines: true, tangentEdges: 'solid', rotate: 0, configuration: 'Default', configurations: ['Default'], own: none, ...properties,
  },
} as DrawingRow);

const change = (el: Element, value?: string | boolean) => {
  if (typeof value === 'string') {
    (el as HTMLInputElement | HTMLSelectElement).value = value;
  } else if (typeof value === 'boolean') {
    (el as HTMLInputElement).checked = value;
  }
  el.dispatchEvent(new Event('change', { bubbles: true }));
};

afterEach(() => {
  document.body.innerHTML = '';
});

describe('ScaleField', () => {
  function mount(extra: { key: string; label: string }[] = []) {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const field = new ScaleField(host, extra);
    const onChange = vi.fn();
    field.onChange = onChange;
    const select = host.querySelector<HTMLSelectElement>('[data-role="scale"]')!;
    const paper = host.querySelector<HTMLInputElement>('[data-role="scale-paper"]')!;
    const model = host.querySelector<HTMLInputElement>('[data-role="scale-model"]')!;
    const custom = host.querySelector<HTMLElement>('[data-role="scale-custom"]')!;
    return { field, onChange, select, paper, model, custom };
  }

  it('offers the usual ratios, and tells a choice of one at once', () => {
    const { field, onChange, select } = mount();
    expect([...select.options].map(option => option.value)).toEqual(['10:1', '5:1', '2:1', '1:1', '1:2', '1:5', '1:10', '1:20', '1:50', '1:100', 'custom']);
    field.set([1, 2]);
    expect(select.value).toBe('1:2');
    expect(onChange).not.toHaveBeenCalled();
    change(select, '1:5');
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(field.value).toEqual([1, 5]);
  });

  it('shows a ratio that is none of the list as typed numbers', () => {
    const { field, select, paper, model, custom } = mount();
    field.set([3, 4]);
    expect(select.value).toBe('custom');
    expect([paper.value, model.value]).toEqual(['3', '4']);
    expect(custom.hidden).toBe(false);
    expect(field.value).toEqual([3, 4]);
    field.set([1, 1]);
    expect(custom.hidden).toBe(true);
  });

  it('a typed ratio is one change: told when Enter is pressed or the pair is left, not after its first number', () => {
    const { field, onChange, select, paper, model, custom } = mount();
    field.set([1, 2]);
    change(select, 'custom');
    // Choosing Custom settles nothing: the numbers are to be typed.
    expect(onChange).not.toHaveBeenCalled();
    paper.value = '3';
    paper.dispatchEvent(new Event('change', { bubbles: true }));
    // On to the other number of the pair.
    custom.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: model }));
    expect(onChange).not.toHaveBeenCalled();
    model.value = '4';
    model.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(field.value).toEqual([3, 4]);
    // Leaving the pair with the same ratio tells nothing again; another ratio does.
    custom.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }));
    expect(onChange).toHaveBeenCalledTimes(1);
    model.value = '8';
    custom.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }));
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('numbers that are no scale are no value and tell nothing', () => {
    const { field, onChange, select, paper, model } = mount();
    change(select, 'custom');
    paper.value = '0';
    model.value = '2';
    model.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(field.value).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('takes choices that are no ratio ahead of the list', () => {
    const { field, select } = mount([{ key: 'auto', label: 'Auto' }]);
    expect(select.options[0].value).toBe('auto');
    field.set('auto');
    expect(field.choice).toBe('auto');
    expect(field.value).toBeNull();
    field.set([1, 2]);
    expect(field.choice).toBeNull();
  });
});

describe('ViewPropertiesPanel', () => {
  function mount() {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const events = { onSet: vi.fn(), onAlign: vi.fn(), onRename: vi.fn(), onDelete: vi.fn(), onClose: vi.fn() };
    const panel = new ViewPropertiesPanel(container, events);
    const root = container.querySelector<HTMLElement>('#sheet-view-properties')!;
    const role = <T extends HTMLElement = HTMLElement>(name: string) => root.querySelector<T>(`[data-role="${name}"]`)!;
    const shown = (name: string) => !role(name).hidden && !role(name).classList.contains('hidden');
    return { panel, events, root, role, shown };
  }

  it('a view(): its name, model, scale, orientation, hidden lines, tangent edges and turn; nothing of a projected view', () => {
    const { panel, role, shown, root } = mount();
    panel.show(row('Front', { rotate: 15, tangentEdges: 'phantom', own: { ...none, at: true, scale: true } }), '');
    expect(panel.isVisible).toBe(true);
    expect(role('title').textContent).toBe('View');
    expect(role<HTMLInputElement>('name').value).toBe('Front');
    expect(role('model').textContent).toBe('Bracket');
    expect(role<HTMLSelectElement>('scale').value).toBe('2:1');
    expect(role<HTMLSelectElement>('orientation').value).toBe('front');
    expect(role<HTMLInputElement>('hiddenLines').checked).toBe(true);
    expect(role<HTMLSelectElement>('tangentEdges').value).toBe('phantom');
    expect(role<HTMLInputElement>('rotate').value).toBe('15');
    expect(root.querySelector('[data-role="position"]')!.textContent).toBe('at 86, 202');
    expect(['orientation-row', 'rotate-row'].map(shown)).toEqual([true, true]);
    expect(['side-row', 'aligned-row', 'configuration-row'].map(shown)).toEqual([false, false, false]);
    // Nothing is inherited by a view(): no mark, no way back to a parent.
    for (const key of ['scale', 'hiddenLines', 'tangentEdges']) {
      expect(shown(`${key}-inherited`)).toBe(false);
      expect(shown(`${key}-inherit`)).toBe(false);
    }
  });

  it('a projected view: its side and alignment, each inherited value marked with its parent\'s name, each of its own with a way back', () => {
    const { panel, role, shown, events } = mount();
    panel.show(row('Top', { parent: 'Front', side: 'below', aligned: true, own: { ...none, hiddenLines: true } }), 'Front');
    expect(role('title').textContent).toBe('Projected view');
    expect(role<HTMLSelectElement>('side').value).toBe('below');
    expect(role<HTMLInputElement>('aligned').checked).toBe(true);
    expect(['side-row', 'aligned-row'].map(shown)).toEqual([true, true]);
    expect(['orientation-row', 'rotate-row', 'configuration-row'].map(shown)).toEqual([false, false, false]);
    // The scale and the tangent edges are the parent's; the hidden lines its own.
    expect([shown('scale-inherited'), role('scale-inherited').textContent]).toEqual([true, 'from Front']);
    expect(shown('tangentEdges-inherited')).toBe(true);
    expect(shown('hiddenLines-inherited')).toBe(false);
    expect([shown('scale-inherit'), shown('tangentEdges-inherit'), shown('hiddenLines-inherit')]).toEqual([false, false, true]);
    // Back to the parent's: the call is taken off.
    role('hiddenLines-inherit').click();
    expect(events.onSet).toHaveBeenLastCalledWith({ hiddenLines: null });
    // Changing an inherited value gives the view its own.
    change(role('scale'), '1:2');
    expect(events.onSet).toHaveBeenLastCalledWith({ scale: [1, 2] });
  });

  it('switches the centerlines a view draws by itself, which a projected view has from its parent until it has its own', () => {
    const { panel, role, shown, events } = mount();
    panel.show(row('Front', { centerlines: true, own: { ...none, centerlines: false } } as never), '');
    const centerlines = role<HTMLInputElement>('centerlines');
    expect(centerlines.checked).toBe(true);
    expect(shown('centerlines-inherited')).toBe(false);
    centerlines.checked = false;
    centerlines.dispatchEvent(new Event('change', { bubbles: true }));
    expect(events.onSet).toHaveBeenLastCalledWith({ centerlines: false });
    panel.show(row('Top', { parent: 'Front', side: 'below', aligned: true, centerlines: false, own: { ...none, centerlines: false } } as never), 'Front');
    expect(role<HTMLInputElement>('centerlines').checked).toBe(false);
    expect([shown('centerlines-inherited'), role('centerlines-inherited').textContent]).toEqual([true, 'from Front']);
    expect(role('centerlines-inherited').title).toContain('centerlines setting');
    panel.show(row('Top', { parent: 'Front', side: 'below', aligned: true, centerlines: true, own: { ...none, centerlines: true } } as never), 'Front');
    expect(shown('centerlines-inherit')).toBe(true);
    role('centerlines-inherit').click();
    expect(events.onSet).toHaveBeenLastCalledWith({ centerlines: null });
  });

  it('each control asks for its one change', () => {
    const { panel, role, events } = mount();
    panel.show(row('Front', { configurations: ['Default', 'Wide'] }), '');
    change(role('orientation'), 'top');
    change(role('hiddenLines'), false);
    change(role('tangentEdges'), 'hidden');
    change(role('rotate'), '90');
    change(role('configuration'), 'Wide');
    expect(events.onSet.mock.calls.map(call => call[0])).toEqual([
      { orientation: 'top' }, { hiddenLines: false }, { tangentEdges: 'hidden' }, { rotate: 90 }, { configuration: 'Wide' },
    ]);
    // No turn and the default configuration are no call at all.
    change(role('rotate'), '360');
    change(role('configuration'), 'Default');
    expect(events.onSet.mock.calls.slice(-2).map(call => call[0])).toEqual([{ rotate: null }, { configuration: null }]);
    change(role('name'), 'Elevation');
    expect(events.onRename).toHaveBeenCalledWith('Elevation');
    role('name').parentElement!.closest('#sheet-view-properties')!.querySelector<HTMLElement>('[data-role="delete"]')!.click();
    expect(events.onDelete).toHaveBeenCalledTimes(1);
  });

  it('the alignment switch asks to line the view up or to free it; an emptied name is put back and asks nothing', () => {
    const { panel, role, events } = mount();
    panel.show(row('Side', { parent: 'Front', side: 'right', aligned: true }), 'Front');
    change(role('aligned'), false);
    expect(events.onAlign).toHaveBeenCalledWith(false);
    change(role('name'), '   ');
    expect(events.onRename).not.toHaveBeenCalled();
    expect(role<HTMLInputElement>('name').value).toBe('Side');
  });

  it('the configuration is offered only for a part that has several, and an orientation only the code states is left alone', () => {
    const { panel, role, shown } = mount();
    panel.show(row('Front', { configurations: ['Default', 'Wide'], configuration: 'Wide', orientation: 'xz' as never }), '');
    expect(shown('configuration-row')).toBe(true);
    expect(role<HTMLSelectElement>('configuration').value).toBe('Wide');
    const orientation = role<HTMLSelectElement>('orientation');
    expect(orientation.value).toBe('');
    expect(orientation.selectedOptions[0].textContent).toBe('As the code has it');
  });

  it('is off while a change is on its way, says a refusal under itself, and hides with the view', () => {
    const { panel, role, root } = mount();
    panel.show(row('Front'), '');
    panel.setBusy(true);
    expect(role<HTMLFieldSetElement>('fields').disabled).toBe(true);
    expect(root.querySelector<HTMLButtonElement>('[data-role="delete"]')!.disabled).toBe(true);
    panel.setBusy(false);
    expect(role<HTMLFieldSetElement>('fields').disabled).toBe(false);
    panel.setMessage('A projected view cannot be turned.');
    expect(root.querySelector('[data-role="message"]')!.textContent).toBe('A projected view cannot be turned.');
    expect(root.querySelector('[data-role="message"]')!.classList.contains('hidden')).toBe(false);
    // The same view drawn anew keeps the panel and its message.
    panel.show(row('Front', { scale: [1, 2] }), '');
    expect(role<HTMLSelectElement>('scale').value).toBe('1:2');
    expect(root.querySelector('[data-role="message"]')!.textContent).toBe('A projected view cannot be turned.');
    panel.hide();
    expect(panel.isVisible).toBe(false);
  });

  it('Escape inside it lets the view go', () => {
    const { panel, role, events } = mount();
    panel.show(row('Front'), '');
    role('name').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(events.onClose).toHaveBeenCalledTimes(1);
  });
});

describe('InsertViewPanel', () => {
  const part = (name: string, path: string, exportName = name.toLowerCase()): InsertPartChoice =>
    ({ key: `/ws/${path}::${exportName}`, file: `/ws/${path}`, exportName, kind: 'value', partName: name, path });

  function mount() {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const events = { onChange: vi.fn(), onCancel: vi.fn() };
    const panel = new InsertViewPanel(container, events);
    const root = container.querySelector<HTMLElement>('#sheet-insert-view')!;
    const role = <T extends HTMLElement = HTMLElement>(name: string) => root.querySelector<T>(`[data-role="${name}"]`)!;
    return { panel, events, root, role };
  }
  /** The open part list's rows: it hangs off the page's body. */
  const rows = () => [...document.body.querySelectorAll<HTMLElement>('[role="listbox"] [role="option"]')];

  it('opens on the part the sheet draws, named before it is listed and chosen when it is', () => {
    const { panel, role } = mount();
    panel.show('Bracket', [1, 2]);
    expect(panel.isVisible).toBe(true);
    expect(panel.partChoice).toBeNull();
    expect(panel.partName).toBe('Bracket');
    expect(role('part').textContent).toBe('Bracket');
    expect(role('status').textContent).toBe('Listing the project\'s parts…');
    expect(panel.scale).toEqual([1, 2]);
    expect(panel.orientationChoice).toBe('front');
    panel.setParts([part('Plate', 'plate.part.js')], true);
    expect(panel.partChoice).toBeNull();
    panel.setParts([part('Plate', 'plate.part.js'), part('Bracket', 'bracket.part.js')], false);
    expect(panel.partChoice?.exportName).toBe('bracket');
    expect(role('status').hidden).toBe(true);
    expect(role('part').textContent).toBe('Bracket');
    role('part').click();
    expect(rows().map(row => row.textContent)).toEqual(['Plate', 'Bracket']);
    expect(rows().map(row => row.getAttribute('aria-selected'))).toEqual(['false', 'true']);
  });

  it('the part is chosen from a list of pictures and names: the chosen one on the button, a row each, the placeholder where a part has no picture', () => {
    const { panel, role } = mount();
    panel.show('Bracket', [1, 1]);
    // No picture yet, the part not listed: the box is there, empty.
    expect(role('part').querySelector('[data-choice-placeholder]')).not.toBeNull();
    panel.setParts([
      { ...part('Bracket', 'bracket.part.js'), thumb: 'data:image/png;base64,QlJB' },
      { ...part('Plate', 'plate.part.js'), thumb: null },
    ], false);
    const button = role<HTMLButtonElement>('part');
    expect(button.getAttribute('aria-haspopup')).toBe('listbox');
    expect(button.getAttribute('aria-label')).toBe('Part');
    expect(button.querySelector('img')!.getAttribute('src')).toBe('data:image/png;base64,QlJB');
    expect(button.textContent).toBe('Bracket');
    button.click();
    expect(button.getAttribute('aria-expanded')).toBe('true');
    const [bracket, plate] = rows();
    expect(bracket.querySelector('img')!.getAttribute('src')).toBe('data:image/png;base64,QlJB');
    expect(plate.querySelector('img')).toBeNull();
    expect(plate.querySelector('[data-choice-placeholder]')).not.toBeNull();
    // Names that tell the parts apart say no file.
    expect(rows().map(row => row.textContent)).toEqual(['Bracket', 'Plate']);
  });

  it('a part says its file where another has its name or the file has several, and its export too where that is not its name', () => {
    const { panel, role } = mount();
    panel.show(null, [1, 1]);
    panel.setParts([
      part('Bracket', 'bracket.part.js'),
      part('Plate', 'plate.part.js'),
      part('Washer', 'pair.part.js'),
      part('Plate', 'pair.part.js', 'puck'),
    ], false);
    role('part').click();
    expect(rows().map(row => [...row.querySelectorAll('span.truncate')].map(line => line.textContent))).toEqual([
      ['Bracket'],
      ['Plate', 'plate.part.js'],
      ['Washer', 'pair.part.js'],
      ['Plate', 'pair.part.js · puck'],
    ]);
  });

  it('the keys choose: an arrow opens the list on the chosen part, arrows walk it, Enter chooses, and Escape closes the list and not the panel', () => {
    const { panel, role, events } = mount();
    panel.show('Bracket', [1, 1]);
    panel.setParts([part('Bracket', 'bracket.part.js'), part('Plate', 'plate.part.js'), part('Nut', 'nut.part.js')], false);
    const button = role<HTMLButtonElement>('part');
    const key = (target: Element, name: string) => target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
    key(button, 'ArrowDown');
    expect(rows().length).toBe(3);
    expect(document.activeElement).toBe(rows()[0]);
    key(rows()[0], 'ArrowDown');
    key(rows()[1], 'ArrowDown');
    expect(document.activeElement).toBe(rows()[2]);
    key(rows()[2], 'ArrowUp');
    key(rows()[1], 'Enter');
    expect(rows().length).toBe(0);
    expect(panel.partChoice?.partName).toBe('Plate');
    expect(button.textContent).toBe('Plate');
    expect(document.activeElement).toBe(button);
    expect(events.onChange).toHaveBeenCalledTimes(1);
    // Escape with the list open closes the list; the tool stays armed.
    key(button, 'Enter');
    expect(rows().length).toBe(3);
    key(rows()[1], 'Escape');
    expect(rows().length).toBe(0);
    expect(events.onCancel).not.toHaveBeenCalled();
    expect(panel.partChoice?.partName).toBe('Plate');
    // And the list goes with the panel.
    button.click();
    panel.hide();
    expect(rows().length).toBe(0);
  });

  it('of two parts of the name the sheet draws, the one of the file it draws is chosen, however the list comes', () => {
    const { panel } = mount();
    panel.show('Plate', [2, 1], null, '/ws/plate.part.js');
    // Another file's part of that name comes first: not taken while the drawing's own may yet come.
    panel.setParts([part('Plate', 'pair.part.js', 'puck')], true);
    expect(panel.partChoice).toBeNull();
    expect(panel.partName).toBe('Plate');
    panel.setParts([part('Plate', 'pair.part.js', 'puck'), part('Plate', 'plate.part.js')], false);
    expect(panel.partChoice?.file).toBe('/ws/plate.part.js');
    // The file gone from the project: the name is what is left to go by.
    panel.show('Plate', [2, 1], null, '/ws/plate.part.js');
    panel.setParts([part('Plate', 'pair.part.js', 'puck')], false);
    expect(panel.partChoice?.exportName).toBe('puck');
  });

  it('a sheet that draws nothing opens on the part whose file is named as the drawing\'s is', () => {
    const { panel } = mount();
    panel.show(null, [1, 1], 'plate');
    panel.setParts([part('Bracket', 'bracket.part.js'), part('Cover plate', 'parts/plate.part.js', 'plate')], false);
    expect(panel.partChoice?.exportName).toBe('plate');
  });

  it('a part chosen by hand stays chosen as the list grows, and every change is told', () => {
    const { panel, role, events } = mount();
    panel.show('Bracket', [1, 1]);
    panel.setParts([part('Bracket', 'bracket.part.js'), part('Plate', 'plate.part.js')], true);
    role('part').click();
    rows()[1].click();
    change(role('orientation'), 'iso');
    change(role('scale'), '1:5');
    expect(events.onChange).toHaveBeenCalledTimes(3);
    panel.setParts([part('Bracket', 'bracket.part.js'), part('Plate', 'plate.part.js'), part('Nut', 'nut.part.js')], false);
    expect(panel.partChoice?.partName).toBe('Plate');
    expect(panel.orientationChoice).toBe('iso');
    expect(panel.scale).toEqual([1, 5]);
  });

  it('says when the project has no part, and Cancel and Escape ask to put the tool down', () => {
    const { panel, role, root, events } = mount();
    panel.show(null, [1, 1]);
    panel.setParts([], false);
    expect(role('status').textContent).toBe('The project has no part to draw.');
    root.querySelector<HTMLElement>('[data-role="cancel"]')!.click();
    role('part').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(events.onCancel).toHaveBeenCalledTimes(2);
  });
});

describe('SheetSettingsPopover', () => {
  function mount() {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const anchor = document.createElement('button');
    container.appendChild(anchor);
    const popover = new SheetSettingsPopover(container);
    const ref = <T extends HTMLElement = HTMLElement>(name: string) => container.querySelector<T>(`[data-ref="sheet-settings"] [data-ref="${name}"]`)!;
    return { popover, container, anchor, ref };
  }

  it('asks for a sheet: ISO A0–A4 and ANSI A–E, the standard, how it lies and its name', async () => {
    const { popover, anchor, ref } = mount();
    const asked = popover.open(anchor, { title: 'Add sheet', confirmLabel: 'Add', fields: { name: true, format: true }, initial: {} });
    expect([...ref<HTMLSelectElement>('size').options].map(option => option.value)).toEqual(['A0', 'A1', 'A2', 'A3', 'A4', 'A', 'B', 'C', 'D', 'E']);
    expect([ref<HTMLSelectElement>('size').value, ref<HTMLSelectElement>('standard').value, ref<HTMLSelectElement>('orientation').value]).toEqual(['A3', 'iso', 'landscape']);
    ref<HTMLInputElement>('name').value = ' Details ';
    change(ref('size'), 'A4');
    change(ref('orientation'), 'portrait');
    ref('ok').click();
    expect(await asked).toEqual({ size: 'A4', standard: 'iso', orientation: 'portrait', name: 'Details' });
    expect(popover.isOpen).toBe(false);
  });

  it('the standard follows the paper until it is chosen by hand, or was given', async () => {
    const { popover, anchor, ref } = mount();
    void popover.open(anchor, { title: 'Add sheet', confirmLabel: 'Add', fields: { name: true, format: true }, initial: {} });
    change(ref('size'), 'C');
    expect(ref<HTMLSelectElement>('standard').value).toBe('asme');
    change(ref('standard'), 'iso');
    change(ref('size'), 'D');
    expect(ref<HTMLSelectElement>('standard').value).toBe('iso');
    // A sheet that has a standard keeps it when its paper changes.
    void popover.open(anchor, { title: 'Sheet', confirmLabel: 'Apply', fields: { name: false, format: true }, initial: { size: 'A3', standard: 'iso', orientation: 'landscape' } });
    change(ref('size'), 'B');
    expect(ref<HTMLSelectElement>('standard').value).toBe('iso');
    expect(ref('name-row').hidden).toBe(true);
  });

  it('Escape, Cancel, a press beside it and another opening answer nothing', async () => {
    const { popover, anchor, ref } = mount();
    const request = { title: 'Rename sheet', confirmLabel: 'Rename', fields: { name: true, format: false }, initial: { name: 'Sheet 1' } };
    const escaped = popover.open(anchor, request);
    expect(ref('format-rows').hidden).toBe(true);
    expect(ref<HTMLInputElement>('name').value).toBe('Sheet 1');
    ref('name').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(await escaped).toBeNull();
    const cancelled = popover.open(anchor, request);
    ref('cancel').click();
    expect(await cancelled).toBeNull();
    const outside = popover.open(anchor, request);
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(await outside).toBeNull();
    const replaced = popover.open(anchor, request);
    const entered = popover.open(anchor, request);
    expect(await replaced).toBeNull();
    ref<HTMLInputElement>('name').value = 'Overview';
    ref('name').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect((await entered)?.name).toBe('Overview');
  });
});

describe('CreateDrawingDialog', () => {
  const scanOf = (parts: [string, string][]) => ({ file: '/ws/bracket.part.js', assemblies: [], errors: [], parts: parts.map(([exportName, partName]) => ({ exportName, partName, kind: 'value', rootId: 'r', objects: [] })) });

  function mount(parts: [string, string][] = [['bracket', 'Bracket']], answer: Record<string, unknown> = { success: true, path: 'bracket.drawing.js', absPath: '/ws/bracket.drawing.js', scale: [2, 1], fits: true, placed: true }) {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const deps = {
      scan: vi.fn(async () => scanOf(parts)),
      create: vi.fn(async () => answer),
      open: vi.fn(),
      notify: vi.fn(),
      thumbnails: { of: vi.fn((part: { exportName: string }) => `data:image/png;base64,${part.exportName}`), release: vi.fn() },
    };
    const dialog = new CreateDrawingDialog(container, deps as never);
    const ref = <T extends HTMLElement = HTMLElement>(name: string) => container.querySelector<T>(`[data-ref="create-drawing"] [data-ref="${name}"]`)!;
    return { dialog, deps, container, ref };
  }
  const settle = () => new Promise(resolve => setTimeout(resolve, 0));

  it('opens on an A3 ISO sheet with three views and an isometric at the scale that fits, and asks for exactly that', async () => {
    const { dialog, deps, ref } = mount();
    dialog.show({ absPath: '/ws/bracket.part.js', label: 'bracket.part.js' });
    await settle();
    expect(dialog.isOpen).toBe(true);
    expect(ref('subject').textContent).toBe('bracket.part.js');
    // A file of one part asks for no part.
    expect(ref('part-row').hidden).toBe(true);
    ref('create-btn').click();
    await settle();
    expect(deps.create).toHaveBeenCalledWith({ part: '/ws/bracket.part.js', size: 'A3', standard: 'iso', orientation: 'landscape', views: 'three-view+iso', scale: 'auto' });
    expect(deps.open).toHaveBeenCalledWith('/ws/bracket.drawing.js');
    expect(dialog.isOpen).toBe(false);
    expect(deps.notify).not.toHaveBeenCalled();
  });

  it('a file of several parts asks which, and what is chosen is sent', async () => {
    const { dialog, deps, ref, container } = mount([['plate', 'Plate'], ['lid', 'Cover']]);
    dialog.show({ absPath: '/ws/parts.part.js', label: 'parts.part.js' });
    await settle();
    expect(ref('part-row').hidden).toBe(false);
    // Each part its picture, drawn of the scan, its name, and its export under it where that is not its name.
    expect(deps.thumbnails.of.mock.calls.map(call => call[0].exportName)).toEqual(['plate', 'lid']);
    expect(deps.thumbnails.release).toHaveBeenCalledTimes(1);
    expect(ref('part').textContent).toBe('Plate');
    expect(ref('part').querySelector('img')!.getAttribute('src')).toBe('data:image/png;base64,plate');
    ref('part').click();
    const options = [...document.body.querySelectorAll<HTMLElement>('[role="listbox"] [role="option"]')];
    expect(options.map(option => [...option.querySelectorAll('span.truncate')].map(line => line.textContent))).toEqual([['Plate'], ['Cover', 'lid']]);
    expect(options.map(option => option.querySelector('img')?.getAttribute('src'))).toEqual(['data:image/png;base64,plate', 'data:image/png;base64,lid']);
    options[1].click();
    expect(ref('part').textContent).toBe('Cover');
    change(ref('size'), 'B');
    // The standard followed the paper.
    expect(ref<HTMLSelectElement>('standard').value).toBe('asme');
    change(ref('orientation'), 'portrait');
    change(ref('views'), 'front');
    change(container.querySelector('[data-ref="create-drawing"] [data-role="scale"]')!, '1:2');
    ref('create-btn').click();
    await settle();
    expect(deps.create).toHaveBeenCalledWith({ part: '/ws/parts.part.js', exportName: 'lid', size: 'B', standard: 'asme', orientation: 'portrait', views: 'front', scale: [1, 2] });
  });

  it('a refusal is said in the dialog, which stays; views that do not fit are told once the drawing is open', async () => {
    const refused = mount(undefined, { success: false, reason: 'bracket.part.js exports no part.' });
    refused.dialog.show({ absPath: '/ws/bracket.part.js', label: 'bracket.part.js' });
    refused.ref('create-btn').click();
    await settle();
    expect(refused.ref('status').textContent).toBe('bracket.part.js exports no part.');
    expect(refused.dialog.isOpen).toBe(true);
    expect(refused.deps.open).not.toHaveBeenCalled();

    const tight = mount(undefined, { success: true, path: 'b.drawing.js', absPath: '/ws/b.drawing.js', scale: [1, 1], fits: false, placed: true });
    tight.dialog.show({ absPath: '/ws/bracket.part.js', label: 'bracket.part.js' });
    tight.ref('create-btn').click();
    await settle();
    expect(tight.deps.open).toHaveBeenCalledWith('/ws/b.drawing.js');
    expect(tight.deps.notify.mock.calls[0][0]).toContain('do not fit the sheet at 1:1');
  });

  it('sketches where the views go: the top view under the front at first angle, over it at third', () => {
    const boxes = (svg: string) => Object.fromEntries([...svg.matchAll(/<g data-view="(\w+)"><rect x="([\d.]+)" y="([\d.]+)"/g)].map(match => [match[1], { x: Number(match[2]), y: Number(match[3]) }]));
    const iso = boxes(CreateDrawingDialog.sketch({ size: 'A3', orientation: 'landscape', standard: 'iso', views: 'three-view+iso' }));
    expect(Object.keys(iso)).toEqual(['front', 'top', 'side', 'iso']);
    expect(iso.top.y).toBeGreaterThan(iso.front.y);
    expect(iso.side.x).toBeGreaterThan(iso.front.x);
    expect(iso.side.y).toBe(iso.front.y);
    expect([iso.iso.x, iso.iso.y]).toEqual([iso.side.x, iso.top.y]);
    const asme = boxes(CreateDrawingDialog.sketch({ size: 'B', orientation: 'landscape', standard: 'asme', views: 'three-view' }));
    expect(Object.keys(asme)).toEqual(['front', 'top', 'side']);
    expect(asme.top.y).toBeLessThan(asme.front.y);
    expect(Object.keys(boxes(CreateDrawingDialog.sketch({ size: 'A4', orientation: 'portrait', standard: 'iso', views: 'front' })))).toEqual(['front']);
    expect(boxes(CreateDrawingDialog.sketch({ size: 'A4', orientation: 'portrait', standard: 'iso', views: 'none' }))).toEqual({});
    // A standing sheet is drawn standing.
    const viewBox = /viewBox="-1 -1 ([\d.]+) ([\d.]+)"/.exec(CreateDrawingDialog.sketch({ size: 'A4', orientation: 'portrait', standard: 'iso', views: 'none' }))!;
    expect(Number(viewBox[1])).toBeLessThan(Number(viewBox[2]));
  });

  it('Escape and Cancel close it and create nothing', async () => {
    const { dialog, deps, ref } = mount();
    dialog.show({ absPath: '/ws/bracket.part.js', label: 'bracket.part.js' });
    ref('cancel-btn').click();
    expect(dialog.isOpen).toBe(false);
    dialog.show({ absPath: '/ws/bracket.part.js', label: 'bracket.part.js' });
    ref('size').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(dialog.isOpen).toBe(false);
    await settle();
    expect(deps.create).not.toHaveBeenCalled();
  });
});
