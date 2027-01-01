import { describe, expect, it } from 'vitest';
import { DrawingPayloads, type DrawingPayload, type Sheet } from '../src/interactive/sheet-view/drawing-payload';
import { SheetPage } from '../src/interactive/sheet-view/sheet-page';

// What the sheet pane draws of a sheet: the written page as it is, on paper, with a frame over each view.

const line = (x1: number, y1: number, x2: number, y2: number) => ({ layer: 'sharp', curve: { kind: 'line', a: { x: x1, y: y1 }, b: { x: x2, y: y2 } } });

function sheet(): Sheet {
  return {
    name: 'Overview',
    size: { width: 420, height: 297 },
    views: [
      // 60 × 30 mm at 1:1, the model's origin at (120, 170) on the paper.
      { id: 'row-front', view: {}, drawing: { unit: 'mm', entities: [line(0, 0, 60, 0), line(60, 0, 60, 30)] }, at: { x: 120, y: 170 }, scale: { paper: 1, model: 1 } },
      // An inch model at 1:2: 25.4 / 2 paper millimetres a unit.
      { id: 'row-"inch"', view: {}, drawing: { unit: 'in', entities: [line(-1, -1, 1, 1)] }, at: { x: 300, y: 100 }, scale: { paper: 1, model: 2 } },
      // A view that draws nothing has no frame.
      { id: 'row-empty', view: {}, drawing: { unit: 'mm', entities: [] }, at: { x: 10, y: 10 }, scale: { paper: 1, model: 1 } },
    ],
  } as unknown as Sheet;
}

const PAGE = '<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="420mm" height="297mm" viewBox="0 0 420 297">\n'
  + '  <title>Overview</title>\n'
  + '  <g id="sheet-border" class="sheet-layer" data-sheet-layer="border" stroke="#000000"><path data-sheet-entity="0" stroke-width="0.5" d="M 20 287 L 410 287"/></g>\n'
  + '  <g id="view-1" class="view" data-view="row-front" data-scale="1:1">\n'
  + '    <g id="view-1-VISIBLE" class="sharp outline" stroke="#000000" stroke-width="0.5"><path data-entity="0" data-layer="sharp" d="M 120 127 L 180 127"/></g>\n'
  + '  </g>\n</svg>\n';

describe('SheetPage', () => {
  it('each view has a frame where its curves are on the page, y down, with a margin', () => {
    const m = SheetPage.FRAME_MARGIN;
    const [front, inch, ...rest] = SheetPage.views(sheet());
    expect(rest).toEqual([]);
    expect(front).toEqual({ id: 'row-front', x: 120 - m, y: 297 - 200 - m, width: 60 + 2 * m, height: 30 + 2 * m });
    expect(inch.id).toBe('row-"inch"');
    expect(inch.x).toBeCloseTo(300 - 12.7 - m, 9);
    expect(inch.y).toBeCloseTo(297 - (100 + 12.7) - m, 9);
    expect(inch.width).toBeCloseTo(25.4 + 2 * m, 9);
    expect(inch.height).toBeCloseTo(25.4 + 2 * m, 9);
  });

  it('the page is put in as it was written, its ids and classes kept out of the app\'s own', () => {
    const inner = SheetPage.inner(PAGE);
    expect(inner).not.toContain('<svg');
    expect(inner).not.toContain('<title>');
    expect(inner).not.toContain('<?xml');
    // No class or id of the file reaches the page's stylesheet (`.outline` is one of its utilities).
    expect(inner).not.toMatch(/\s(id|class)="/);
    expect(inner).toContain('data-page-id="view-1" data-page-class="view" data-view="row-front"');
    expect(inner).toContain('data-page-class="sharp outline"');
    // What is drawn is the file's, to the character.
    expect(inner).toContain('<path data-entity="0" data-layer="sharp" d="M 120 127 L 180 127"/>');
    expect(inner).toContain('stroke="#000000" stroke-width="0.5"');
    expect(SheetPage.inner('not a page')).toBe('');
  });

  it('each stroke says its width a second time for the screen, and the page its narrowest', () => {
    const inner = SheetPage.inner(PAGE.replace('<path data-entity="0"', '<path data-entity="9" stroke-width="0.25" d="M 0 0"/><path data-entity="0"'));
    expect(inner).toContain('<path data-sheet-entity="0" stroke-width="0.5" style="--sheet-w:0.5" d="M 20 287 L 410 287"/>');
    expect(inner).toContain('stroke="#000000" stroke-width="0.5" style="--sheet-w:0.5">');
    expect(inner).toContain('stroke-width="0.25" style="--sheet-w:0.25"');
    // Without what is said for the screen, it is the page as written.
    expect(inner.replace(/ style="--sheet-w:[\d.]+"/g, '')).not.toContain('style=');
    expect(SheetPage.thinnest(inner)).toBe(0.25);
    expect(SheetPage.content(sheet(), { svg: PAGE }).thinnest).toBe(0.5);
    expect(SheetPage.content(sheet(), { error: 'no' }).thinnest).toBeNull();
    // An element with a style of its own keeps it.
    expect(SheetPage.inner('<svg><g style="opacity:1" stroke-width="0.5"/></svg>')).toBe('<g style="opacity:1" stroke-width="0.5"/>');
  });

  it('the content is the paper, the page and a frame a view that takes the pointer', () => {
    const content = SheetPage.content(sheet(), { svg: PAGE });
    expect(content.size).toEqual({ width: 420, height: 297 });
    expect(content.error).toBeNull();
    expect(content.markup.indexOf('data-ref="sheet-paper"')).toBeLessThan(content.markup.indexOf('data-ref="sheet-page"'));
    expect(content.markup.indexOf('data-ref="sheet-page"')).toBeLessThan(content.markup.indexOf('data-ref="sheet-views"'));
    expect(content.markup).toContain('class="sheet-view-frame" data-region="view" data-id="row-front"');
    // A row's id is written as an attribute's value.
    expect(content.markup).toContain('data-id="row-&quot;inch&quot;"');
    expect(content.markup.match(/sheet-view-frame/g)).toHaveLength(2);
  });

  it('an annotation takes the pointer over a copy of each shape the page draws for it, and nothing else does', () => {
    const written = '<svg viewBox="0 0 420 297">'
      + '<g data-sheet-layer="border" stroke="#000000"><path data-sheet-entity="0" data-source="border" stroke-width="0.5" d="M 20 287 L 410 287"/></g>'
      + '<g data-sheet-layer="dimensions" fill="none" stroke="#000000">'
      + '<path data-sheet-entity="1" data-source="d1" stroke-width="0.25" d="M 70 98 L 150 98"/>'
      + '<path data-sheet-entity="2" data-source="d1" fill="#000000" stroke="none" d="M 70 98 L 73 97.6 L 73 98.4 Z"/>'
      + '<path data-sheet-entity="3" data-source="d2" data-text="80" fill="#000000" stroke="none" d="M 1 1 L 2 2 Z"/>'
      + '</g></svg>';
    const content = SheetPage.content(sheet(), { svg: written }, ['d1', 'd9']);
    const hits = /<g data-ref="sheet-annotations">(.*)<\/g><g data-ref="sheet-handles">/.exec(content.markup)![1];
    expect(hits).toBe(
      '<path class="sheet-annotation-hit" data-region="annotation" data-id="d1" d="M 70 98 L 150 98" vector-effect="non-scaling-stroke"/>'
      + '<path class="sheet-annotation-hit" data-region="annotation" data-id="d1" data-filled="" d="M 70 98 L 73 97.6 L 73 98.4 Z" vector-effect="non-scaling-stroke"/>',
    );
    // Over the views' frames, which it is pointed at before; the page itself is as it was written.
    expect(content.markup.indexOf('data-ref="sheet-annotations"')).toBeGreaterThan(content.markup.indexOf('data-ref="sheet-views"'));
    expect(content.markup).toContain('data-source="d1" stroke-width="0.25" style="--sheet-w:0.25" d="M 70 98 L 150 98"');
    // With no annotation named, nothing is added.
    expect(SheetPage.content(sheet(), { svg: written }).markup).toContain('<g data-ref="sheet-annotations"></g>');
  });

  it('a dangling annotation\'s last good drawing is drawn in its place, and takes the pointer for its row', () => {
    const ghost = [
      { kind: 'curve' as const, layer: 'dimensions', width: 'narrow' as const, curve: { kind: 'line' as const, a: { x: 70, y: 199 }, b: { x: 150, y: 199 } } },
      { kind: 'fill' as const, layer: 'dimensions', outline: [{ x: 70, y: 199 }, { x: 73, y: 199.4 }, { x: 73, y: 198.6 }] },
      { kind: 'text' as const, layer: 'dimensions', text: '80', at: { x: 110, y: 200 }, height: 3.58, align: 'center' as const, valign: 'baseline' as const },
    ];
    const content = SheetPage.content(sheet(), { svg: '<svg viewBox="0 0 420 297"></svg>' }, ['d"3'], [{ id: 'd"3', entities: ghost }]);
    const drawn = /<g data-ref="sheet-ghosts">(.*?)<\/g>/.exec(content.markup)![1];
    const own = 'class="sheet-annotation-ghost" data-region="annotation" data-id="d&quot;3" vector-effect="non-scaling-stroke"';
    expect(drawn).toBe(
      `<path data-shape="line" d="M 70 98 L 150 98" ${own}/>`
      + `<path data-shape="fill" d="M 70 98 L 73 97.6 L 73 98.4 Z" ${own}/>`
      + `<text data-shape="text" x="110" y="97" font-size="5" text-anchor="middle" ${own}>80</text>`,
    );
    // Over the views' frames, as the shapes of a sound annotation are; with none, the group is empty.
    expect(content.markup.indexOf('data-ref="sheet-ghosts"')).toBeGreaterThan(content.markup.indexOf('data-ref="sheet-views"'));
    expect(SheetPage.content(sheet(), undefined).markup).toContain('<g data-ref="sheet-ghosts"></g>');
  });

  it('a sheet that could not be written is empty paper, and says why', () => {
    const failed = SheetPage.content(sheet(), { error: 'Cannot write B-spline to SVG: no poles' });
    expect(failed.error).toBe('Cannot write B-spline to SVG: no poles');
    expect(failed.markup).toContain('data-ref="sheet-paper"');
    expect(failed.markup).toContain('<g data-ref="sheet-page"></g>');
    expect(SheetPage.content(sheet(), undefined).error).toMatch(/no page/);
  });
});

describe('DrawingPayloads', () => {
  const payload = (): DrawingPayload => ({
    name: 'Bracket',
    drawing: { sheets: [sheet(), { size: { width: 500, height: 200 }, views: [] } as unknown as Sheet] },
    rows: [
      { id: 's1', kind: 'sheet', name: 'Overview', parentId: null, sheet: 0, status: 'ok', warnings: [], info: { format: 'A3', size: { width: 420, height: 297 }, orientation: 'landscape', standard: 'iso', projection: 'first' } },
      { id: 'row-front', kind: 'view', name: 'View 1', parentId: 's1', sheet: 0, view: 0, status: 'ok', warnings: [] },
      { id: 'bad', kind: 'view', name: 'View 2', parentId: 's1', sheet: 0, view: null, status: 'error', message: 'no part', warnings: [] },
      { id: 's2', kind: 'sheet', name: 'Sheet 2', parentId: null, sheet: 1, status: 'ok', warnings: [], info: { format: null, size: { width: 500, height: 200 }, orientation: 'landscape', standard: 'asme', projection: 'third' } },
    ],
    cache: { projections: 1, hits: 0 },
    warnings: [],
  });

  it('lists the sheets with their paper, standard, views and failed rows', () => {
    expect(DrawingPayloads.sheets(payload())).toEqual([
      { index: 0, rowId: 's1', name: 'Overview', format: 'A3 · ISO', views: 3, errors: 1, dangling: 0, info: { format: 'A3', standard: 'iso', orientation: 'landscape' } },
      // A size given in millimetres has no named format: a form that changes the sheet opens on none.
      { index: 1, rowId: 's2', name: 'Sheet 2', format: '500 × 200 mm · ASME', views: 0, errors: 0, dangling: 0, info: { format: null, standard: 'asme', orientation: 'landscape' } },
    ]);
  });

  it('a standing named format says so, and a sheet no row tells of states its size', () => {
    const drawing = payload();
    drawing.rows[0] = { ...drawing.rows[0], info: { ...drawing.rows[0].info!, format: 'B', standard: 'asme', orientation: 'portrait' } };
    drawing.rows.pop();
    const [first, second] = DrawingPayloads.sheets(drawing);
    expect(first.format).toBe('B · ASME portrait');
    expect(second).toMatchObject({ rowId: null, name: 'Sheet 2', format: '500 × 200 mm' });
  });

  it('counts the dangling annotations, of the drawing and of each sheet', () => {
    const drawing = payload();
    const dimension = (id: string, sheet: number, dangling: boolean) => ({
      id, kind: 'dimension', name: id, parentId: sheet === 0 ? 's1' : 's2', sheet, status: dangling ? 'error' : 'ok', warnings: [],
      dimension: { view: 'row-front', orientation: 'auto', labelAt: null, value: null, modelUnit: null, text: null, dangling, own: { orientation: false, labelAt: false } },
    });
    drawing.rows.push(dimension('d1', 0, true), dimension('d2', 0, false), dimension('d3', 1, true), dimension('d4', 1, true) as never);
    const [first, second] = DrawingPayloads.sheets(drawing as DrawingPayload);
    // A dangling annotation is a row that did not build, and is counted as what it is too.
    expect(first).toMatchObject({ errors: 2, dangling: 1 });
    expect(second).toMatchObject({ errors: 2, dangling: 2 });
    // A render that came without the count is read by its rows; one with it is taken at its word.
    expect(DrawingPayloads.of({ ...drawing, dangling: undefined })!.dangling).toBe(3);
    expect(DrawingPayloads.of({ ...drawing, dangling: 5 })!.dangling).toBe(5);
  });

  it('reads a message\'s drawing, and refuses what is none', () => {
    expect(DrawingPayloads.of(undefined)).toBeNull();
    expect(DrawingPayloads.of({ rows: [] })).toBeNull();
    expect(DrawingPayloads.of({ drawing: { sheets: [] }, rows: [], name: 3, warnings: ['a', 4] })).toEqual({
      name: null, drawing: { sheets: [] }, rows: [], dangling: 0, cache: { projections: 0, hits: 0 }, warnings: ['a'],
    });
    expect(DrawingPayloads.of({ ...payload(), pages: [{ svg: '<svg/>' }] })!.pages).toEqual([{ svg: '<svg/>' }]);
  });
});
