// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SheetExportAnswer, SheetExportBody } from '../src/api';
import { SheetExportDialog, type SheetExportTarget } from '../src/ui/sheet-export-dialog';

// Export for a drawing file: its sheets as SVG pages, pictures or DXF files, one request a sheet.

const TARGET: SheetExportTarget = { fileBase: 'bracket', sheets: [{ number: 1, name: 'Overview' }, { number: 2, name: 'Details' }], current: 2 };
const file = (sheet: number, warnings: string[] = [], format: 'svg' | 'dxf' = 'svg'): SheetExportAnswer => ({
  ok: true, blob: new Blob([`<svg viewBox="0 0 420 297">${sheet}</svg>`]), fileName: `bracket-${sheet}.${format}`, warnings, info: { sheet, name: `S${sheet}`, of: 2 },
});

function mount(answer: (body: SheetExportBody) => SheetExportAnswer = body => file(Number(body.sheet), [], body.format)) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const exportSheet = vi.fn(async (body: SheetExportBody) => answer(body));
  const deliver = vi.fn(async (_blob: Blob, _name: string, _filters: unknown[]) => 'downloaded' as const);
  const rasterize = vi.fn(async (_svg: Blob, _pixelsPerMm: number) => new Blob(['png'], { type: 'image/png' }));
  const dialog = new SheetExportDialog(container, { exportSheet, deliver, rasterize });
  const ref = <T extends HTMLElement>(name: string) => container.querySelector<T>(`[data-ref="${name}"]`)!;
  const press = async () => {
    ref<HTMLButtonElement>('export-btn').click();
    for (let i = 0; i < 20; i++) {
      await new Promise(resolve => setTimeout(resolve, 0));
    }
  };
  const format = (name: string) => {
    const radio = container.querySelector<HTMLInputElement>(`[data-format="${name}"]`)!;
    radio.checked = true;
    radio.dispatchEvent(new Event('change', { bubbles: true }));
  };
  return { container, dialog, exportSheet, deliver, rasterize, ref, press, format };
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('SheetExportDialog', () => {
  it('opens on the sheet on screen, offers each sheet and all of them, in SVG, PNG or DXF', () => {
    const { dialog, ref, container } = mount();
    dialog.show(TARGET);
    expect(dialog.isOpen).toBe(true);
    const select = ref<HTMLSelectElement>('sheet');
    expect([...select.options].map(option => [option.value, option.textContent])).toEqual([['1', '1 — Overview'], ['2', '2 — Details'], ['all', 'All sheets (2)']]);
    expect(select.value).toBe('2');
    const formats = [...container.querySelectorAll<HTMLInputElement>('[data-format]')];
    expect(formats.map(radio => [radio.dataset.format, radio.disabled, radio.checked])).toEqual([['svg', false, true], ['png', false, false], ['dxf', false, false]]);
    // The text choice belongs to a DXF.
    expect(ref('text-section').classList.contains('hidden')).toBe(true);
    // One sheet is no choice.
    dialog.show({ fileBase: 'one', sheets: [{ number: 1, name: 'Sheet 1' }], current: 1 });
    expect(ref('sheet-section').classList.contains('hidden')).toBe(true);
  });

  it('exports the sheet picked as one SVG, sending nothing a drawing refuses', async () => {
    const { dialog, exportSheet, deliver, press } = mount();
    dialog.show(TARGET);
    await press();
    expect(exportSheet).toHaveBeenCalledTimes(1);
    expect(exportSheet).toHaveBeenCalledWith({ format: 'svg', sheet: 2 });
    expect(deliver).toHaveBeenCalledWith(expect.any(Blob), 'bracket-2.svg', [{ name: 'SVG Images', extensions: ['svg'] }]);
    expect(dialog.isOpen).toBe(false);
  });

  it('the stroke width and the strict switch ride along when set', async () => {
    const { dialog, exportSheet, press, ref } = mount();
    dialog.show(TARGET);
    ref<HTMLInputElement>('stroke-width').value = '0.7';
    ref<HTMLInputElement>('strict').checked = true;
    await press();
    expect(exportSheet).toHaveBeenCalledWith({ format: 'svg', sheet: 2, strict: true, strokeWidth: 0.7 });
  });

  it('all sheets: one request each, delivered as one zip', async () => {
    const { dialog, exportSheet, deliver, press, ref } = mount();
    dialog.show(TARGET);
    ref<HTMLSelectElement>('sheet').value = 'all';
    await press();
    expect(exportSheet.mock.calls.map(([body]) => body.sheet)).toEqual([1, 2]);
    expect(deliver).toHaveBeenCalledTimes(1);
    expect(deliver.mock.calls[0][1]).toBe('bracket-sheets.zip');
    expect(deliver.mock.calls[0][2]).toEqual([{ name: 'ZIP Archives', extensions: ['zip'] }]);
  });

  it('the server\'s notes stay on screen after the file is written, each under its sheet when there are several', async () => {
    const { dialog, press, ref } = mount(body => file(Number(body.sheet), Number(body.sheet) === 2 ? ['View 4: did not build'] : []));
    dialog.show(TARGET);
    ref<HTMLSelectElement>('sheet').value = 'all';
    await press();
    expect(dialog.isOpen).toBe(true);
    expect(ref('notes').textContent).toBe('Exported, with a note:Sheet 2: View 4: did not build');
  });

  it('strict: the rows that did not build are listed, and nothing is delivered', async () => {
    const { dialog, deliver, press, ref } = mount(() => ({ ok: false, status: 422, error: 'Sheet 2 has a row that did not build: View 4: no part', problems: ['View 4: no part'] }));
    dialog.show(TARGET);
    ref<HTMLInputElement>('strict').checked = true;
    await press();
    expect(deliver).not.toHaveBeenCalled();
    expect(dialog.isOpen).toBe(true);
    expect(ref('notes').textContent).toBe('Not exported: a row of the sheet did not build.View 4: no part');
    expect(ref<HTMLButtonElement>('export-btn').disabled).toBe(false);
  });

  it('a refusal that lists the sheets offers them as they are now', async () => {
    const { dialog, press, ref } = mount(() => ({
      ok: false, status: 400, error: 'The drawing has no sheet 2. Its sheets: 1 (Only).', sheets: [{ number: 1, name: 'Only' }],
    }));
    dialog.show(TARGET);
    await press();
    expect(ref('error').textContent).toBe('The drawing has no sheet 2. Its sheets: 1 (Only).');
    expect([...ref<HTMLSelectElement>('sheet').options].map(option => option.textContent)).toEqual(['1 — Only']);
  });

  it('PNG: the page the engine wrote, drawn at the resolution picked', async () => {
    const { dialog, exportSheet, deliver, rasterize, press, format, ref } = mount();
    dialog.show(TARGET);
    format('png');
    expect(ref('dpi-section').classList.contains('hidden')).toBe(false);
    ref<HTMLSelectElement>('dpi').value = '300';
    await press();
    expect(exportSheet).toHaveBeenCalledWith({ format: 'svg', sheet: 2 });
    expect(rasterize).toHaveBeenCalledTimes(1);
    expect(rasterize.mock.calls[0][1]).toBeCloseTo(300 / 25.4, 9);
    expect(deliver).toHaveBeenCalledWith(expect.any(Blob), 'bracket-2.png', [{ name: 'PNG Images', extensions: ['png'] }]);
  });

  it('DXF: the sheet as a DXF file, its text as text unless outlines are picked', async () => {
    const { dialog, exportSheet, deliver, rasterize, press, format, ref } = mount();
    dialog.show(TARGET);
    format('dxf');
    expect(ref('text-section').classList.contains('hidden')).toBe(false);
    expect(ref('dpi-section').classList.contains('hidden')).toBe(true);
    expect(ref<HTMLSelectElement>('text').value).toBe('text');
    await press();
    expect(exportSheet).toHaveBeenLastCalledWith({ format: 'dxf', sheet: 2 });
    expect(deliver).toHaveBeenLastCalledWith(expect.any(Blob), 'bracket-2.dxf', [{ name: 'DXF Drawings', extensions: ['dxf'] }]);
    expect(rasterize).not.toHaveBeenCalled();

    dialog.show(TARGET);
    ref<HTMLSelectElement>('text').value = 'outlines';
    ref<HTMLInputElement>('strict').checked = true;
    ref<HTMLInputElement>('stroke-width').value = '0.35';
    await press();
    expect(exportSheet).toHaveBeenLastCalledWith({ format: 'dxf', sheet: 2, strict: true, strokeWidth: 0.35, text: 'outlines' });

    // Back on SVG the text choice is neither shown nor sent.
    dialog.show(TARGET);
    format('svg');
    expect(ref('text-section').classList.contains('hidden')).toBe(true);
    await press();
    expect(exportSheet).toHaveBeenLastCalledWith({ format: 'svg', sheet: 2, strict: true, strokeWidth: 0.35 });
  });

  it('DXF, all sheets: one request each, one zip of .dxf files, and a name of its own when the server gives none', async () => {
    const { dialog, exportSheet, deliver, press, format, ref } = mount(body => ({ ...file(Number(body.sheet)), fileName: null } as never));
    dialog.show(TARGET);
    format('dxf');
    ref<HTMLSelectElement>('sheet').value = 'all';
    await press();
    expect(exportSheet.mock.calls.map(([body]) => [body.format, body.sheet])).toEqual([['dxf', 1], ['dxf', 2]]);
    expect(deliver).toHaveBeenCalledTimes(1);
    expect(deliver.mock.calls[0][1]).toBe('bracket-sheets.zip');
    dialog.show(TARGET);
    ref<HTMLSelectElement>('sheet').value = '1';
    await press();
    expect(deliver.mock.calls[1][1]).toBe('bracket-1.dxf');
  });

  it('a cancelled save keeps the dialog open and says nothing; a drawing with no sheet cannot be exported', async () => {
    const { dialog, deliver, press, ref } = mount();
    deliver.mockResolvedValueOnce('cancelled' as never);
    dialog.show(TARGET);
    await press();
    expect(dialog.isOpen).toBe(true);
    expect(ref('status').classList.contains('hidden')).toBe(true);
    dialog.show({ fileBase: 'empty', sheets: [], current: 1 });
    expect(ref<HTMLButtonElement>('export-btn').disabled).toBe(true);
    expect(ref('error').textContent).toMatch(/no sheet/);
    expect(ref('status').classList.contains('hidden')).toBe(false);
  });
});
