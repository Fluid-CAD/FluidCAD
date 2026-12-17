// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FlatLayerTable } from '../src/ui/flat-layer-table';
import { FlatLayers } from '../../lib/io/drawing/flat-layers';

// The export dialog's layer table for a flat pattern (step 15): one row per
// kind of line, each cell editable, every edit handed on as the changes from
// the default table, Reset back to the defaults, and a note when two rows
// share a layer name.

afterEach(() => {
  document.body.innerHTML = '';
});

function mountTable() {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const table = new FlatLayerTable(host);
  const onChange = vi.fn();
  table.onChange = onChange;
  const cell = <T extends HTMLElement>(kind: string, name: string): T =>
    table.root.querySelector<T>(`[data-kind="${kind}"][data-cell="${name}"]`)!;
  return { table, onChange, cell };
}

describe('FlatLayerTable', () => {
  it('shows the default table: one row per kind, with its layer, colour, line type and whether it is exported', () => {
    const { table, cell } = mountTable();
    expect(table.value).toEqual(FlatLayers.resolve());
    expect(FlatLayers.KINDS.map(kind => cell<HTMLInputElement>(kind, 'name').value)).toEqual(['OUTER', 'INNER', 'BEND_UP', 'BEND_DOWN', 'BEND_EXTENT']);
    expect(FlatLayers.KINDS.map(kind => cell<HTMLButtonElement>(kind, 'color').textContent!.trim())).toEqual(['7', '7', '5', '1', '8']);
    expect(FlatLayers.KINDS.map(kind => cell<HTMLSelectElement>(kind, 'lineType').value)).toEqual(['continuous', 'continuous', 'dashed', 'dashed', 'continuous']);
    expect(FlatLayers.KINDS.map(kind => cell<HTMLInputElement>(kind, 'export').checked)).toEqual([true, true, true, true, false]);
  });

  it('hands each edit on as the changes from the defaults, cell by cell', () => {
    const { onChange, cell } = mountTable();
    const name = cell<HTMLInputElement>('outer', 'name');
    name.value = 'CUT';
    name.dispatchEvent(new Event('input'));
    expect(onChange).toHaveBeenLastCalledWith({ outer: { name: 'CUT' } });
    const type = cell<HTMLSelectElement>('bend-up', 'lineType');
    type.value = 'chain';
    type.dispatchEvent(new Event('change'));
    expect(onChange).toHaveBeenLastCalledWith({ outer: { name: 'CUT' }, 'bend-up': { lineType: 'chain' } });
    const extents = cell<HTMLInputElement>('bend-extent', 'export');
    extents.checked = true;
    extents.dispatchEvent(new Event('change'));
    expect(onChange).toHaveBeenLastCalledWith({ outer: { name: 'CUT' }, 'bend-up': { lineType: 'chain' }, 'bend-extent': { export: true } });
  });

  it('picks a colour from the swatches 1–9 or by index 1–255', () => {
    const { table, onChange, cell } = mountTable();
    cell<HTMLButtonElement>('outer', 'color').click();
    const picker = table.root.querySelector('[data-ref="aci-picker"]')!;
    expect([...picker.querySelectorAll('[data-aci]')].map(swatch => swatch.getAttribute('data-aci'))).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9']);
    picker.querySelector<HTMLButtonElement>('[data-aci="6"]')!.click();
    expect(onChange).toHaveBeenLastCalledWith({ outer: { color: 6 } });
    expect(table.root.querySelector('[data-ref="aci-picker"]')).toBeNull();
    expect(cell<HTMLButtonElement>('outer', 'color').textContent!.trim()).toBe('6');
    cell<HTMLButtonElement>('inner', 'color').click();
    const index = table.root.querySelector<HTMLInputElement>('[data-ref="aci-index"]')!;
    index.value = '256';
    index.dispatchEvent(new Event('input'));
    expect(index.classList.contains('input-error')).toBe(true);
    index.dispatchEvent(new Event('change'));
    expect(onChange).toHaveBeenCalledTimes(1);
    index.value = '140';
    index.dispatchEvent(new Event('change'));
    expect(onChange).toHaveBeenLastCalledWith({ outer: { color: 6 }, inner: { color: 140 } });
  });

  it('says when two rows share a layer name: the first row\'s colour and line type are used', () => {
    const { table, cell } = mountTable();
    const name = cell<HTMLInputElement>('inner', 'name');
    name.value = 'outer';
    name.dispatchEvent(new Event('input'));
    const note = table.root.querySelector('[data-ref="note"]')!;
    expect(note.classList.contains('hidden')).toBe(false);
    expect(note.textContent).toBe('Inner cut-outs shares the layer OUTER with outer outline: it is written in that row\'s colour and line type.');
  });

  it('holds back a name a DXF cannot take, saying why', () => {
    const { table, onChange, cell } = mountTable();
    const name = cell<HTMLInputElement>('bend-down', 'name');
    name.value = 'BEND/DOWN';
    name.dispatchEvent(new Event('input'));
    expect(onChange).not.toHaveBeenCalled();
    const problem = table.root.querySelector('[data-ref="problem"]')!;
    expect(problem.classList.contains('hidden')).toBe(false);
    expect(problem.textContent).toMatch(/^Bend line, down: the layer name "BEND\/DOWN" holds a character a DXF layer name cannot/);
  });

  it('Reset goes back to the defaults and says so with null', () => {
    const { table, onChange, cell } = mountTable();
    table.setRows(FlatLayers.resolve({ outer: { name: 'CUT', color: 6 } }));
    expect(cell<HTMLInputElement>('outer', 'name').value).toBe('CUT');
    table.root.querySelector<HTMLButtonElement>('[data-ref="reset"]')!.click();
    expect(onChange).toHaveBeenLastCalledWith(null);
    expect(table.value).toEqual(FlatLayers.resolve());
    expect(FlatLayerTable.overridesOf(table.value)).toEqual({});
  });
});
