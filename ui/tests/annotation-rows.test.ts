import { describe, expect, it } from 'vitest';
import { ANNOTATION_KINDS, AnnotationRows } from '../src/interactive/sheet-view/annotation-rows';
import type { DrawingRow } from '../src/interactive/sheet-view/drawing-payload';

// A drawing's annotations as the page reads them, whichever kind they are.

const row = (kind: string, more: Record<string, unknown> = {}, sheet = 0): DrawingRow =>
  ({ id: kind, kind, name: kind, parentId: 's', sheet, status: 'ok', warnings: [], ...more } as unknown as DrawingRow);
const DIMENSION = row('dimension', { dimension: { view: 'front', text: '80', dangling: false } });
const CENTERLINE = row('centerline', { centerline: { view: 'top', dangling: true } });
const MARK = row('center-mark', { centerline: { view: 'top', dangling: false } });
const LEADER = row('note', { note: { view: 'top', text: 'RAMP MACHINED', leader: true, dangling: true } });
const NOTE = row('note', { note: { view: null, text: 'BREAK ALL EDGES\n0.5 MAX', leader: false, dangling: false } });

describe('AnnotationRows', () => {
  it('names each kind in words, one and many', () => {
    expect(Object.keys(ANNOTATION_KINDS).sort()).toEqual(['center-mark', 'centerline', 'dimension', 'note']);
    expect([DIMENSION, CENTERLINE, MARK, NOTE].map(AnnotationRows.kindOf).map(kind => kind.many)).toEqual(['dimensions', 'centerlines', 'center marks', 'notes']);
    expect(AnnotationRows.kindOf(row('balloon')).one).toBe('annotation');
  });

  it('tells an annotation from a sheet and a view', () => {
    expect([DIMENSION, CENTERLINE, MARK, NOTE].every(AnnotationRows.is)).toBe(true);
    expect([row('sheet'), row('view'), row('projected-view')].some(AnnotationRows.is)).toBe(false);
    expect(AnnotationRows.isView(row('projected-view'))).toBe(true);
    expect(AnnotationRows.isView(NOTE)).toBe(false);
  });

  it('reads the view a centerline, a center mark and a note are of as it reads a dimension\'s', () => {
    expect([DIMENSION, CENTERLINE, MARK, LEADER, NOTE].map(AnnotationRows.viewOf)).toEqual(['front', 'top', 'top', 'top', null]);
    expect(AnnotationRows.viewOf(row('view', { dimension: { view: 'x' } }))).toBeNull();
  });

  it('states a dimension\'s value and the first line of a note, and nothing for a centerline', () => {
    expect([DIMENSION, CENTERLINE, MARK, LEADER, NOTE].map(AnnotationRows.textOf)).toEqual(['80', null, null, 'RAMP MACHINED', 'BREAK ALL EDGES…']);
  });

  it('counts the dangling ones of every kind, and names them by their kind when they are of one', () => {
    const rows = [DIMENSION, CENTERLINE, MARK, LEADER, NOTE, row('centerline', { centerline: { view: 'side', dangling: true } }, 1)];
    expect(AnnotationRows.danglingCount(rows)).toBe(3);
    expect(AnnotationRows.danglingCount(rows, 1)).toBe(1);
    expect(AnnotationRows.danglingLabel(rows)).toBe('3 dangling annotations');
    expect(AnnotationRows.danglingLabel([CENTERLINE])).toBe('1 dangling centerline');
    expect(AnnotationRows.danglingLabel([LEADER, { ...LEADER, id: 'other' }])).toBe('2 dangling notes');
    expect(AnnotationRows.danglingLabel([DIMENSION, MARK])).toBe('');
  });
});
