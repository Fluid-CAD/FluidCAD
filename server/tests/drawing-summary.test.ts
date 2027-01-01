import { describe, it, expect } from 'vitest';
import type { DrawingRender, DrawingRow } from 'fluidcad';
import { DrawingSummary } from '../src/fluidcad-server/scene-summary.ts';

// The summary of a drawing's annotations: every kind of dimension with what
// it is, and the centerlines, center marks and notes beside them.

const row = (values: Partial<DrawingRow> & Pick<DrawingRow, 'id' | 'kind' | 'name'>): DrawingRow => ({ parentId: 's', sheet: 0, status: 'ok', warnings: [], ...values });

const dimension = (values: Partial<NonNullable<DrawingRow['dimension']>>): NonNullable<DrawingRow['dimension']> => ({
  kind: 'linear', view: 'v', orientation: 'aligned', labelAt: [0, 10], frame: null, value: 1, modelUnit: 'mm', text: '1',
  precision: 2, prefix: '', suffix: '', dangling: false,
  own: { orientation: false, labelAt: false, precision: false, prefix: false, suffix: false },
  ...values,
});

describe('DrawingSummary.of — annotations', () => {
  it('lists each dimension with its kind, and the centerlines, center marks and notes of the sheet', () => {
    const render: DrawingRender = {
      name: 'Block',
      drawing: { sheets: [{ name: 'Sheet 1', size: { width: 420, height: 297 }, views: [] }] },
      rows: [
        { ...row({ id: 's', kind: 'sheet', name: 'Sheet 1' }), parentId: null, info: { format: 'A3', size: { width: 420, height: 297 }, orientation: 'landscape', standard: 'iso', projection: 'first' } },
        row({ id: 'd1', kind: 'dimension', name: 'Bore', dimension: dimension({ kind: 'diameter', orientation: null, text: 'Ø12', value: 12 }) }),
        row({ id: 'd2', kind: 'dimension', name: 'Ramp', status: 'error', message: 'gone', dimension: dimension({ kind: 'angle', value: null, text: null, dangling: true, modelUnit: null }) }),
        row({ id: 'c1', kind: 'center-mark', name: 'Center mark 1', centerline: { view: 'v', dangling: false } }),
        row({ id: 'c2', kind: 'centerline', name: 'Axis', status: 'error', message: 'gone', centerline: { view: 'v', dangling: true } }),
        row({ id: 'n1', kind: 'note', name: 'Note 1', note: { view: null, text: 'BREAK ALL EDGES\n0.5 MAX', at: [30, 30], leader: false, dangling: false, own: { at: true } } }),
        row({ id: 'n2', kind: 'note', name: 'Finish', warnings: ['The note reaches beyond the edge of its sheet.'], note: { view: 'v', text: 'GROUND', at: [1, 2], leader: true, dangling: false, own: { at: false } } }),
      ],
      dangling: 2,
      cache: { projections: 0, hits: 0 },
      warnings: [],
    };
    const [sheet] = DrawingSummary.of(render).sheets;
    expect(sheet.dimensions).toEqual([
      { id: 'd1', name: 'Bore', kind: 'diameter', view: 'v', text: 'Ø12', dangling: false, status: 'ok', warnings: [] },
      { id: 'd2', name: 'Ramp', kind: 'angle', view: 'v', dangling: true, status: 'error', message: 'gone', warnings: [] },
    ]);
    expect(sheet.annotations).toEqual([
      { id: 'c1', name: 'Center mark 1', kind: 'center-mark', view: 'v', dangling: false, status: 'ok', warnings: [] },
      { id: 'c2', name: 'Axis', kind: 'centerline', view: 'v', dangling: true, status: 'error', message: 'gone', warnings: [] },
      { id: 'n1', name: 'Note 1', kind: 'note', text: 'BREAK ALL EDGES\n0.5 MAX', dangling: false, status: 'ok', warnings: [] },
      { id: 'n2', name: 'Finish', kind: 'note', view: 'v', text: 'GROUND', dangling: false, status: 'ok', warnings: ['The note reaches beyond the edge of its sheet.'] },
    ]);
    expect(sheet.views).toEqual([]);
  });
});
