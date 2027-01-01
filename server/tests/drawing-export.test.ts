import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import express from './fixtures/express.ts';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { FluidCadServer } from '../src/fluidcad-server/index.ts';
import { createExportRouter, EXPORT_WARNINGS_HEADER, OUTPUT_INFO_HEADER } from '../src/routes/export.ts';
import { SheetExports } from '../src/routes/sheet-exports.ts';
import { DxfReader } from '../../lib/dist/io/drawing/dxf-reader.js';
import { projectHost, type ProjectSceneHost } from './fixtures/project-host.ts';

// `POST /api/export` when the file on screen is a drawing file
// (docs/tech-drawings-plan.md 5.3): `svg` or `dxf` is one of its sheets, picked by
// number or name, and what sets a model's view on a plane is refused. Over
// a real engine: the drawing is the engine's fixture with a second sheet
// that holds a view that does not build.

const FIXTURE = path.resolve(__dirname, '../../lib/tests/fixtures/drawing');

const TWO_SHEETS = [
  `import { drawing, sheet, view, projectedView } from 'fluidcad/drawing';`,
  `import { bracket } from './bracket.part.js';`,
  ``,
  `export const bracketDrawing = drawing('Bracket', () => {`,
  `  sheet('A3').name('Overview');`,
  `  const front = view(bracket, 'front').at(120, 170);`,
  `  projectedView(front, 'right');`,
  `  sheet('A4').name('Details');`,
  `  view(bracket, 'top').at(80, 120).name('Plan');`,
  `  view(42, 'iso').at(200, 60).name('Broken');`,
  `});`,
  ``,
].join('\n');

async function quietly<T>(fn: () => Promise<T>): Promise<T> {
  const spies = (['log', 'table', 'warn', 'error'] as const).map((name) => vi.spyOn(console, name).mockImplementation(() => {}));
  try {
    return await fn();
  } finally {
    for (const spy of spies) {
      spy.mockRestore();
    }
  }
}

describe('POST /api/export of a drawing file', () => {
  let root: string;
  let host: ProjectSceneHost;
  let engine: FluidCadServer;
  let server: http.Server;
  let url: string;

  const at = (rel: string) => path.join(root, rel).replace(/\\/g, '/');

  async function post(body: unknown): Promise<{ status: number; body: any; text: string; headers: Headers }> {
    const res = await fetch(`${url}/api/export`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const text = await res.text();
    let parsed: any = null;
    try { parsed = JSON.parse(text); } catch { /* a file */ }
    return { status: res.status, body: parsed, text, headers: res.headers };
  }

  const warningsOf = (headers: Headers): string[] => JSON.parse(decodeURIComponent(headers.get(EXPORT_WARNINGS_HEADER) ?? '%5B%5D'));
  const infoOf = (headers: Headers): unknown => JSON.parse(decodeURIComponent(headers.get(OUTPUT_INFO_HEADER) ?? 'null'));
  const open = (file: string, code: string) => quietly(() => engine.updateLiveCode(at(file), code));

  beforeAll(async () => {
    root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'fluidcad-drawing-export-')).replace(/\\/g, '/');
    fs.cpSync(FIXTURE, root, { recursive: true });
    fs.writeFileSync(path.join(root, 'init.js'), `import { init } from 'fluidcad'\n\nexport default await init()\n`);
    fs.writeFileSync(path.join(root, 'two.drawing.js'), TWO_SHEETS);
    host = projectHost();
    engine = new FluidCadServer(host);
    await quietly(() => engine.init(root));

    const app = express();
    app.use(express.json());
    app.use('/api', createExportRouter(engine, root));
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    url = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await host.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('writes the one sheet of a drawing as the page shows it, named after the file', async () => {
    await open('bracket.drawing.js', fs.readFileSync(at('bracket.drawing.js'), 'utf8'));
    const res = await post({ format: 'svg' });
    expect(res.body?.error).toBeUndefined();
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('image/svg+xml');
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="bracket.svg"');
    expect(infoOf(res.headers)).toEqual({ sheet: 1, name: 'Sheet 1', of: 1 });
    expect(warningsOf(res.headers)).toEqual([]);
    // The sheet, not a view on a plane: the paper, its border and title block, and the four views.
    expect(res.text).toContain('width="420mm" height="297mm" viewBox="0 0 420 297"');
    expect(res.text).toContain('data-sheet-layer="border"');
    expect(res.text.match(/class="view"/g)).toHaveLength(4);
    expect(res.text).toContain('data-sources="');
    // What the engine's writer makes of the rendered sheet, byte for byte.
    expect(engine.writeDrawingSheet(0)).toBe(res.text);
    expect(engine.writeDrawingSheet(1)).toBeNull();
  });

  it('asks which sheet of several, then writes the one named by number or by name', async () => {
    await open('two.drawing.js', TWO_SHEETS);
    const which = await post({ format: 'svg' });
    expect(which.status).toBe(400);
    expect(which.body.sheets).toEqual([{ number: 1, name: 'Overview' }, { number: 2, name: 'Details' }]);
    expect(which.body.error).toBe('The drawing has 2 sheets and an export writes one: pass sheet, a number or a name — 1 (Overview), 2 (Details).');

    const first = await post({ format: 'svg', sheet: 1 });
    expect(first.status).toBe(200);
    expect(first.headers.get('content-disposition')).toBe('attachment; filename="two-1.svg"');
    expect(infoOf(first.headers)).toEqual({ sheet: 1, name: 'Overview', of: 2 });
    expect(first.text).toContain('width="420mm" height="297mm"');
    expect(first.text.match(/class="view"/g)).toHaveLength(2);
    expect(warningsOf(first.headers)).toEqual([]);

    for (const sheet of ['Details', 'details', '2', 2]) {
      const second = await post({ format: 'svg', sheet });
      expect(second.status).toBe(200);
      expect(second.headers.get('content-disposition')).toBe('attachment; filename="two-2.svg"');
      expect(infoOf(second.headers)).toEqual({ sheet: 2, name: 'Details', of: 2 });
      expect(second.text).toContain('width="297mm" height="210mm"');
    }

    const none = await post({ format: 'svg', sheet: 3 });
    expect(none.status).toBe(400);
    expect(none.body.error).toBe('The drawing has no sheet 3. Its sheets: 1 (Overview), 2 (Details).');
    expect((await post({ format: 'svg', sheet: 'Cover' })).body.error).toBe('The drawing has no sheet named "Cover". Its sheets: 1 (Overview), 2 (Details).');
    expect((await post({ format: 'svg', sheet: true })).body.error).toBe('sheet must be a sheet\'s number, from 1, or its name.');
  });

  it('writes a sheet without the view that did not build and says so; strict fails instead', async () => {
    await open('two.drawing.js', TWO_SHEETS);
    const lenient = await post({ format: 'svg', sheet: 2 });
    expect(lenient.status).toBe(200);
    expect(lenient.text.match(/class="view"/g)).toHaveLength(1);
    const warnings = warningsOf(lenient.headers);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/^Broken: view\(\): the first argument is the part to draw/);

    const strict = await post({ format: 'svg', sheet: 2, strict: true });
    expect(strict.status).toBe(422);
    expect(strict.body.problems).toEqual(warnings);
    expect(strict.body.error).toMatch(/^Sheet 2 \(Details\) has a row that did not build: Broken: view\(\)/);
    // A sheet whose rows all built passes strict.
    expect((await post({ format: 'svg', sheet: 1, strict: true })).status).toBe(200);
    expect((await post({ format: 'svg', sheet: 1, strict: 'yes' })).body.error).toBe('strict must be a boolean.');
  });

  it('saves a sheet in the project, answering which sheet it is and its warnings', async () => {
    await open('two.drawing.js', TWO_SHEETS);
    const res = await post({ format: 'svg', sheet: 'Details', saveAsPath: 'details.svg' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ savedTo: at('details.svg'), sheet: 2, name: 'Details', of: 2 });
    expect(res.body.warnings).toHaveLength(1);
    expect(fs.readFileSync(at('details.svg'), 'utf8')).toContain('viewBox="0 0 297 210"');
    expect(res.body.bytesWritten).toBe(fs.statSync(at('details.svg')).size);
    expect((await post({ format: 'svg', sheet: 1, saveAsPath: '../out.svg' })).status).toBe(400);
  });

  it('draws with the stroke width asked for, in place of the sheet\'s own', async () => {
    await open('bracket.drawing.js', fs.readFileSync(at('bracket.drawing.js'), 'utf8'));
    const plain = await post({ format: 'svg' });
    const wide = await post({ format: 'svg', strokeWidth: 0.9 });
    expect(wide.status).toBe(200);
    expect(wide.text).toContain('stroke-width="0.9"');
    expect(plain.text).not.toContain('stroke-width="0.9"');
    expect((await post({ format: 'svg', strokeWidth: 0 })).body.error).toBe('strokeWidth must be a number of millimetres greater than 0.');
  });

  it('refuses what sets a model\'s view or picks its bodies, saying the views are set in the file', async () => {
    await open('bracket.drawing.js', fs.readFileSync(at('bracket.drawing.js'), 'utf8'));
    const view = await post({ format: 'svg', plane: 'top', hiddenLines: true, tangentEdges: false });
    expect(view.status).toBe(400);
    expect(view.body.error).toMatch(/^plane, hiddenLines, tangentEdges do not apply to a drawing file: its views are set in the file /);
    expect((await post({ format: 'svg', plane: 'front' })).body.error).toMatch(/^plane does not apply to a drawing file: its views are set in the file /);

    for (const [body, named] of [
      [{ shapeIds: 'all' }, 'shapeIds'],
      [{ assembly: {} }, 'assembly'],
      [{ configuration: 'Wide' }, 'configuration'],
      [{ margin: 2 }, 'margin'],
      [{ shapeIds: ['a'], resolution: 'fine' }, 'shapeIds, resolution'],
    ] as const) {
      const res = await post({ format: 'svg', ...body });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(new RegExp(`^${named} (does|do) not apply to a drawing file: it exports its sheets`));
    }

    const flat = await post({ format: 'svg', flat: true });
    expect(flat.status).toBe(400);
    expect(flat.body.error).toMatch(/^A drawing file exports its sheets: a flat pattern or another output is exported from the part's/);
    expect((await post({ format: 'dxf', output: 'flat-pattern' })).body.error).toBe(flat.body.error);
  });

  it('writes a sheet as a DXF in millimetres of paper, its text as TEXT or as outlines', async () => {
    await open('bracket.drawing.js', fs.readFileSync(at('bracket.drawing.js'), 'utf8'));
    const res = await post({ format: 'dxf' });
    expect(res.body?.error).toBeUndefined();
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('image/vnd.dxf');
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="bracket.dxf"');
    expect(infoOf(res.headers)).toEqual({ sheet: 1, name: 'Sheet 1', of: 1 });
    expect(warningsOf(res.headers)).toEqual([]);
    // What the engine's writer makes of the rendered sheet, byte for byte.
    const asDxf = { format: 'dxf', text: 'text' } as const;
    expect(engine.writeDrawingSheet(0, asDxf)).toBe(res.text);
    const read = DxfReader.read(res.text);
    expect(read.unit).toEqual({ name: 'mm', mm: 1 });
    expect(read.layers.map((layer) => layer.name).sort()).toEqual(['BORDER', 'CENTERLINES', 'HIDDEN', 'TANGENT', 'TEXT', 'TITLE-BLOCK', 'VISIBLE']);
    expect(read.texts.map((text) => text.lines[0])).toEqual(expect.arrayContaining(['TITLE', 'Bracket', '1:1']));
    expect(res.text).toContain('$EXTMAX\r\n10\r\n420.0\r\n20\r\n297.0\r\n');

    // The letters' outlines instead: no TEXT entity, curves on the TEXT layer.
    const outlines = await post({ format: 'dxf', text: 'outlines' });
    expect(outlines.status).toBe(200);
    const outlined = DxfReader.read(outlines.text);
    expect(outlined.texts).toEqual([]);
    expect(outlined.layers.find((layer) => layer.name === 'TEXT')!.count).toBeGreaterThan(read.texts.length);
    expect((await post({ format: 'dxf', text: 'text' })).text).toBe(res.text);

    // A stroke width is the layers' lineweights, in hundredths of a millimetre.
    const wide = await post({ format: 'dxf', strokeWidth: 0.7 });
    expect(wide.text).toMatch(/\r\n2\r\nVISIBLE\r\n70\r\n0\r\n62\r\n7\r\n6\r\nContinuous\r\n370\r\n70\r\n/);
    expect(res.text).toMatch(/\r\n2\r\nVISIBLE\r\n70\r\n0\r\n62\r\n7\r\n6\r\nContinuous\r\n370\r\n50\r\n/);

    expect((await post({ format: 'dxf', text: 'paths' })).body.error).toBe('text must be "text" (TEXT entities in the sheet\'s font, the default) or "outlines" (the letters\' outlines as curves).');
    expect((await post({ format: 'svg', text: 'outlines' })).body.error).toBe('text applies to a DXF of a drawing ("text" or "outlines"): the text of a sheet\'s SVG is always its letters\' outlines.');
    const view = await post({ format: 'dxf', plane: 'top', shapeIds: 'all' });
    expect(view.status).toBe(400);
    expect(view.body.error).toMatch(/^plane does not apply to a drawing file: its views are set in the file .* A DXF of a drawing is one of its sheets: it takes sheet, strict, text and strokeWidth\.$/);
    expect((await post({ format: 'dxf', margin: 2 })).body.error).toMatch(/^margin does not apply to a drawing file: .* A DXF of a drawing takes sheet, strict, text and strokeWidth\.$/);
  });

  it('writes one DXF a sheet of several, strict and warnings as for an SVG, and saves it in the project', async () => {
    await open('two.drawing.js', TWO_SHEETS);
    const which = await post({ format: 'dxf' });
    expect(which.status).toBe(400);
    expect(which.body.sheets).toEqual((await post({ format: 'svg' })).body.sheets);
    expect(which.body.error).toBe((await post({ format: 'svg' })).body.error);
    for (const sheet of which.body.sheets as { number: number; name: string }[]) {
      const dxf = await post({ format: 'dxf', sheet: sheet.number });
      const svg = await post({ format: 'svg', sheet: sheet.number });
      expect(dxf.status).toBe(200);
      expect(dxf.headers.get('content-disposition')).toBe(`attachment; filename="two-${sheet.number}.dxf"`);
      expect(infoOf(dxf.headers)).toEqual(infoOf(svg.headers));
      expect(warningsOf(dxf.headers)).toEqual(warningsOf(svg.headers));
      expect((await post({ format: 'dxf', sheet: sheet.name })).text).toBe(dxf.text);
      const strict = await post({ format: 'dxf', sheet: sheet.number, strict: true });
      const strictSvg = await post({ format: 'svg', sheet: sheet.number, strict: true });
      expect(strict.status).toBe(strictSvg.status);
      expect(strict.body?.error).toBe(strictSvg.body?.error);
    }
    const saved = await post({ format: 'dxf', sheet: 1, saveAsPath: 'first.dxf' });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ savedTo: at('first.dxf'), sheet: 1, of: 2 });
    expect(fs.readFileSync(at('first.dxf'), 'utf8')).toBe((await post({ format: 'dxf', sheet: 1 })).text);
  });

  it('refuses step and stl, and a format that is none', async () => {
    await open('bracket.drawing.js', fs.readFileSync(at('bracket.drawing.js'), 'utf8'));
    for (const format of ['step', 'stl']) {
      const res = await post({ format, shapeIds: 'all' });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe(`A drawing file exports its sheets, as svg or dxf: ${format.toUpperCase()} is exported from the part's or the assembly's own file.`);
    }
    expect((await post({ format: 'pdf' })).body.error).toBe('Invalid format. A drawing file exports its sheets as "svg" or "dxf".');
  });

  it('strict says each row that did not build on a line of its own, its hint beside it', async () => {
    await open('hints.drawing.js', [
      `import { drawing, sheet, view, projectedView } from 'fluidcad/drawing';`,
      `import { bracket } from './bracket.part.js';`,
      ``,
      `export const bracketDrawing = drawing('Bracket', () => {`,
      `  sheet('A3');`,
      `  const broken = view(bracket, 'top').scale(0, 1).name('Plan');`,
      `  projectedView(broken, 'right').name('Side');`,
      `  view(bracket, 'sideways').name('Odd');`,
      `});`,
      ``,
    ].join('\n'));
    const strict = await post({ format: 'svg', strict: true });
    expect(strict.status).toBe(422);
    expect(strict.body.problems).toEqual([
      'Plan: view(): .scale(paper, model) takes two positive numbers — .scale(1, 2) is 1:2.',
      "Side: projectedView(): the parent view did not build. Hint: Fix the parent view's row first.",
      `Odd: view(): Unknown drawing view "sideways". Use 'front', 'back', 'top', 'bottom', 'left', 'right', 'iso', a plane's axis name such as 'xz', or { direction, up }.`,
    ]);
    expect(strict.body.error).toBe(`Sheet 1 has rows that did not build:\n${strict.body.problems.join('\n')}`);
    // Without strict the same lines are the warnings.
    expect(warningsOf((await post({ format: 'svg' })).headers)).toEqual(strict.body.problems);
  });

  it('leaves a part\'s export as it was, and refuses sheet, strict and text there', async () => {
    await open('bracket.part.js', fs.readFileSync(at('bracket.part.js'), 'utf8'));
    const top = await post({ format: 'svg', shapeIds: 'all', plane: 'top' });
    expect(top.status).toBe(200);
    expect(top.headers.get('content-disposition')).toBe('attachment; filename="export-top.svg"');
    expect(top.headers.get(OUTPUT_INFO_HEADER)).toBeNull();
    expect(top.text).not.toContain('data-sheet-layer');

    const needsPlane = await post({ format: 'svg', shapeIds: 'all' });
    expect(needsPlane.status).toBe(400);
    expect(needsPlane.body.error).toMatch(/^SVG draws the model's view on a plane/);

    for (const body of [{ sheet: 1 }, { strict: true }, { text: 'outlines' }, { format: 'dxf', text: 'text' }]) {
      const res = await post({ format: 'svg', shapeIds: 'all', plane: 'top', ...body });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('sheet, strict and text export the sheets of a drawing file (*.drawing.js), and the file on screen is none: open the drawing file to export its sheets.');
    }
    expect(engine.getDrawing()).toBeNull();
  });
});

describe('SheetExports', () => {
  it('answers 404 for a drawing file with nothing rendered, and after the body\'s own refusals', () => {
    const write = () => '<svg/>';
    expect(SheetExports.answer(null, { format: 'svg' }, 'bracket', write)).toEqual({ ok: false, status: 404, body: { error: 'No active scene to export.' } });
    expect(SheetExports.answer(null, { format: 'svg', plane: 'top' }, 'bracket', write)).toMatchObject({ ok: false, status: 400 });
  });

  it('refuses a drawing with no sheet, and carries the drawing\'s own notices as warnings', () => {
    const empty = { name: 'Empty', drawing: { sheets: [] }, rows: [], cache: { projections: 0, hits: 0 }, warnings: [] };
    expect(SheetExports.answer(empty, { format: 'svg' }, 'empty', () => null)).toEqual({
      ok: false, status: 422, body: { error: 'The drawing has no sheet to export: add one, e.g. sheet(\'A3\').' },
    });

    const noticed = {
      name: 'Bare',
      drawing: { sheets: [{ size: { width: 100, height: 50 }, views: [] }] },
      rows: [{ id: 's', kind: 'sheet' as const, name: 'Sheet 1', parentId: null, sheet: 0, status: 'ok' as const, warnings: ['a view reaches beyond the sheet'] }],
      cache: { projections: 0, hits: 0 },
      warnings: ['There is no font "Liberation Sans" here'],
    };
    const asked: unknown[] = [];
    const answer = SheetExports.answer(noticed, { format: 'svg', strokeWidth: 0.5 }, 'bare', (sheet, options) => {
      asked.push([sheet, options]);
      return '<svg/>';
    });
    expect(asked).toEqual([[0, { strokeWidth: 0.5 }]]);
    expect(answer).toMatchObject({
      ok: true,
      data: '<svg/>',
      fileName: 'bare.svg',
      warnings: ['Sheet 1: a view reaches beyond the sheet', 'There is no font "Liberation Sans" here'],
      info: { sheet: 1, name: 'Sheet 1', of: 1 },
    });
    // A writer that fails is the request's problem, said in its words.
    expect(SheetExports.answer(noticed, { format: 'svg' }, 'bare', () => { throw new Error('a view has no curves'); }))
      .toEqual({ ok: false, status: 422, body: { error: 'a view has no curves' } });
  });
});
