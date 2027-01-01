import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { Router } from '../../src/http/router.ts';
import { createDrawingEditsRouter } from '../../src/routes/drawing-edits.ts';
import { FeatureEditDispatcher } from '../../src/edit-dispatch.ts';
import { PackageEditGuard } from '../../src/packages/package-edit-guard.ts';
import { GeneratedRows } from '../../src/generated-rows.ts';
import { applyFeatureEdit, type ApplyFeatureEditSpec } from '../../src/apply-feature-edit/index.ts';
import type { FluidCadServer } from '../../src/fluidcad-server/index.ts';
import { postToRouter } from '../fixtures/post-to-router.ts';
import { PackageProject } from '../packages/package-project.ts';

// The routes the sheet's annotation tools call. The engine is a stand-in:
// it answers the rows of the last render and, for a pick, the reference the
// real one would find (`drawing-annotations.engine.test.ts` runs that for
// real). What is checked here is what each route asks the engine, what it
// refuses, what it sends — to the drawing, and to the part file when a
// pick names a feature for the first time — and what it answers.

const SAMPLE = [
  `import { drawing, sheet, view, projectedView, dimension, diameter, note } from 'fluidcad/drawing';`,
  `import { plate } from './plate.part.js';`,
  ``,
  `export const d = drawing('Plate', () => {`,
  `  sheet('A3');`,
  `  const front = view(plate, 'front').at(70, 130);`,
  `  const top = projectedView(front, 'below');`,
  `  dimension(front.feature('Base').startFaces(), front.feature('Gone').endFaces());`,
  `  diameter(top.feature('Bore').internalFaces());`,
  `  note('DRILL').leader(top.feature('Bore').internalFaces());`,
  `  note('BREAK ALL EDGES');`,
  `});`,
  ``,
].join('\n');

const PART = [
  `import { circle, cut, extrude, part, sketch } from 'fluidcad/core';`,
  ``,
  `export const plate = part('Plate', () => {`,
  `  sketch('top', () => {`,
  `    circle([0, 0], 30);`,
  `  });`,
  `  extrude(10);`,
  `  extrude(30).name('Boss');`,
  `});`,
  ``,
].join('\n');

let root: string;
let drawingFile: string;
let partFile: string;
let code: string;
let current: string;
/** Every edit the routes sent, in order. */
let relayed: any[];
/** What the engine was asked to resolve. */
let asked: any[];
/** What the engine answers a pick with. */
let answer: (request: any) => any;
let generated: GeneratedRows;
let router: Router;
let dispatcher: FeatureEditDispatcher;

function rows() {
  const at = (line: number) => ({ filePath: drawingFile, line, column: 3 });
  const row = (id: string, kind: string, name: string, line: number, extra: Record<string, unknown> = {}) =>
    ({ id, kind, name, parentId: kind === 'sheet' ? null : 's1', sheet: 0, status: 'ok', warnings: [], sourceLocation: at(line), ...extra });
  return [
    row('s1', 'sheet', 'Sheet 1', 5),
    row('v1', 'view', 'View 1', 6, { view: 0, properties: {} }),
    row('v2', 'projected-view', 'Projected view 1', 7, { view: 1, properties: {} }),
    row('d1', 'dimension', 'Dimension 1', 8, { status: 'error', message: "'Plate' has no feature 'Gone'.", dimension: { kind: 'linear', view: 'v1', dangling: true } }),
    row('d2', 'dimension', 'Diameter 1', 9, { dimension: { kind: 'diameter', view: 'v2', dangling: false } }),
    row('n1', 'note', 'Note 1', 10, { note: { view: 'v2', text: 'DRILL', leader: true, dangling: false } }),
    row('n2', 'note', 'Note 2', 11, { note: { view: null, text: 'BREAK ALL EDGES', leader: false, dangling: false } }),
  ];
}

/** A reference as the engine answers it. */
const reference = (text: string, feature: null | { name: string; named: boolean; line?: number; generated?: boolean; file?: string }, anchor: unknown = { kind: 'line', a: { x: 0, y: 0 }, b: { x: 30, y: 0 } }) => ({
  text,
  tier: feature ? 'bucket' : 'model-filter',
  source: { body: 0, sub: { type: 'edge', index: 1 } },
  snap: null,
  imports: [],
  feature: feature && {
    name: feature.name,
    named: feature.named,
    sourceLocation: feature.line === undefined ? null : { filePath: feature.file ?? partFile, line: feature.line, column: 3 },
    generated: feature.generated ?? false,
  },
  anchor,
});

const PICK = { entity: 4, sources: [{ body: 0, sub: { type: 'edge', index: 1 } }, { body: 0, sub: { type: 'face', index: 2 }, ambiguous: true }] };
const post = (route: string, body: unknown) => postToRouter(router, route, body);
const at = (line: number, file = drawingFile) => ({ filePath: file, line });

/** The file each relayed edit names, as the editor's round trip would leave it. */
async function applied(spec: ApplyFeatureEditSpec & { editId?: string }, to: string): Promise<string> {
  const { editId, ...rest } = spec;
  expect(typeof editId).toBe('string');
  const result = await applyFeatureEdit(to, rest);
  expect(result.error).toBeUndefined();
  return result.newCode;
}

function build(options: { packages?: PackageEditGuard; deliver?: (msg: any) => boolean } = {}): void {
  const fakeServer = {
    getCurrentFileName: () => current,
    getCurrentCode: () => (current === drawingFile ? code : null),
    getCurrentDrawing: () => (current === drawingFile ? { name: 'Plate', rows: rows(), drawing: { sheets: [] }, dangling: 1, cache: { projections: 0, hits: 0 }, warnings: [] } : null),
    getGeneratedRows: () => generated,
    resolveDrawingPicks: (request: any) => {
      asked.push(request);
      return answer(request);
    },
  } as unknown as FluidCadServer;
  dispatcher = new FeatureEditDispatcher(fakeServer, (msg) => {
    relayed.push(msg);
    return options.deliver ? options.deliver(msg) : false;
  }, options.packages ? { packages: options.packages } : {});
  router = new Router();
  router.use(createDrawingEditsRouter({ fluidCadServer: fakeServer, dispatcher, projectPath: root }));
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'fluidcad-drawing-annotations-')).replace(/\\/g, '/');
  drawingFile = `${root}/plate.drawing.js`;
  partFile = `${root}/plate.part.js`;
  fs.writeFileSync(drawingFile, SAMPLE);
  fs.writeFileSync(partFile, PART);
  code = SAMPLE;
  current = drawingFile;
  relayed = [];
  asked = [];
  generated = GeneratedRows.NONE;
  answer = () => ({ ok: true, references: [reference(`feature('Boss').endEdges()`, { name: 'Boss', named: true, line: 8 })], dimension: { kind: 'linear', orientation: 'aligned', value: 30 }, unit: 'mm' });
  build();
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('the annotation routes — what they refuse', () => {
  it('a malformed body is a 400, and nothing is asked or sent', async () => {
    const bad: [string, unknown][] = [
      ['/drawing/resolve-picks', {}],
      ['/drawing/resolve-picks', { view: at(6), picks: [] }],
      ['/drawing/resolve-picks', { view: at(6), picks: [PICK, PICK, PICK] }],
      ['/drawing/resolve-picks', { view: at(6), picks: [{ sources: [] }] }],
      ['/drawing/resolve-picks', { view: at(6), picks: [{ sources: [{ body: 0, sub: { type: 'vertex', index: 1 } }] }] }],
      ['/drawing/resolve-picks', { view: at(6), picks: [{ ...PICK, snap: 'middle' }] }],
      ['/drawing/resolve-picks', { view: at(6), picks: [{ ...PICK, point: [1] }] }],
      ['/drawing/resolve-picks', { view: at(6), picks: [PICK], kind: 'ordinate' }],
      ['/drawing/resolve-picks', { view: at(6), picks: [PICK], cursor: 'here' }],
      ['/drawing/insert-dimension', { picks: [PICK] }],
      ['/drawing/insert-dimension', { view: at(6), picks: [PICK], kind: 'centerline' }],
      ['/drawing/insert-dimension', { view: at(6), picks: [PICK], orientation: 'diagonal' }],
      ['/drawing/insert-dimension', { view: at(6), picks: [PICK], precision: 12 }],
      ['/drawing/insert-dimension', { view: at(6), picks: [PICK], prefix: 'a\nb' }],
      ['/drawing/insert-dimension', { view: at(6), picks: [PICK], labelAt: [1] }],
      ['/drawing/insert-centerline', { view: at(6), picks: [PICK, PICK], kind: 'center-mark' }],
      ['/drawing/insert-centerline', { view: at(6), picks: [PICK], kind: 'axis' }],
      ['/drawing/insert-note', { sheet: at(5) }],
      ['/drawing/insert-note', { sheet: at(5), text: '  ' }],
      ['/drawing/insert-note', { text: 'X' }],
      ['/drawing/insert-note', { sheet: at(5), pick: PICK, text: 'X' }],
      ['/drawing/insert-note', { view: at(6), pick: { sources: [] }, text: 'X' }],
      ['/drawing/annotation-properties', { sourceLocation: at(9) }],
      ['/drawing/annotation-properties', { sourceLocation: at(9), set: {} }],
      ['/drawing/annotation-properties', { sourceLocation: at(9), set: { colour: 'red' } }],
      ['/drawing/reattach', { sourceLocation: at(8) }],
      ['/drawing/reattach', { sourceLocation: at(8), pick: PICK, index: 2 }],
      ['/drawing/reattach', { sourceLocation: at(8), pick: PICK, view: { line: 6 } }],
    ];
    for (const [route, body] of bad) {
      const res = await post(route, body);
      expect([route, JSON.stringify(body), res.status]).toEqual([route, JSON.stringify(body), 400]);
    }
    expect(asked).toEqual([]);
    expect(relayed).toEqual([]);
  });

  it('a file that is no drawing is refused by every route that writes, with one sentence', async () => {
    const calls: [string, unknown][] = [
      ['/drawing/insert-dimension', { view: at(7, partFile), picks: [PICK] }],
      ['/drawing/insert-centerline', { view: at(7, partFile), picks: [PICK] }],
      ['/drawing/insert-note', { sheet: at(7, partFile), text: 'X' }],
      ['/drawing/insert-note', { view: at(7, partFile), pick: PICK, text: 'X' }],
      ['/drawing/annotation-properties', { sourceLocation: at(7, partFile), set: { precision: 1 } }],
      ['/drawing/reattach', { sourceLocation: at(7, partFile), pick: PICK }],
    ];
    for (const [route, body] of calls) {
      const res = await post(route, body);
      expect([route, res.status, res.body]).toEqual([route, 422, {
        success: false, code: 'not-a-drawing', reason: 'plate.part.js is not a drawing — sheets and views are edited in a *.drawing.js file.',
      }]);
    }
    expect(relayed).toEqual([]);
  });

  it('a pick is resolved in the drawing on screen, in a view of its last render', async () => {
    let res = await post('/drawing/insert-dimension', { view: at(5), picks: [PICK] });
    expect(res.status).toBe(422);
    expect(res.body.reason).toBe('line 5 is not a view of the drawing as it was last rendered — wait for the render and try again');
    current = `${root}/other.drawing.js`;
    for (const route of ['/drawing/insert-dimension', '/drawing/resolve-picks', '/drawing/insert-centerline']) {
      res = await post(route, { view: at(6), picks: [PICK] });
      expect([route, res.status, res.body.reason]).toEqual([route, 422, 'a pick is resolved in the drawing on screen — open the drawing and wait for its render']);
    }
    expect(asked).toEqual([]);
    expect(relayed).toEqual([]);
  });

  it("the engine's refusal of a pick is the answer, and nothing is sent", async () => {
    answer = () => ({ ok: false, reason: 'The pick names nothing in the model the view draws now: the model changed since the view was drawn.', pick: 1 });
    for (const [route, body] of [
      ['/drawing/resolve-picks', { view: at(6), picks: [PICK, PICK] }],
      ['/drawing/insert-dimension', { view: at(6), picks: [PICK, PICK] }],
      ['/drawing/insert-centerline', { view: at(6), picks: [PICK, PICK] }],
      ['/drawing/insert-note', { view: at(6), pick: PICK, text: 'X' }],
      ['/drawing/reattach', { sourceLocation: at(9), pick: PICK }],
    ] as [string, unknown][]) {
      const res = await post(route, body);
      expect([route, res.status, res.body]).toEqual([route, 422, { success: false, reason: 'The pick names nothing in the model the view draws now: the model changed since the view was drawn.', pick: 1 }]);
    }
    expect(relayed).toEqual([]);
  });

  it('an edit the code does not take is a 422 with the reason, before anything is sent', async () => {
    let res = await post('/drawing/annotation-properties', { sourceLocation: at(6), set: { precision: 2 } });
    expect(res.status).toBe(422);
    expect(res.body.reason).toBe('line 6 is not a dimension, a centerline, a center mark or a note — the code changed since the drawing was rendered');
    res = await post('/drawing/annotation-properties', { sourceLocation: at(9), set: { orientation: 'horizontal' } });
    expect(res.body.reason).toBe('only a dimension() measures across, up or along — diameter() has no orientation');
    res = await post('/drawing/reattach', { sourceLocation: at(6), pick: PICK });
    expect(res.status).toBe(422);
    expect(res.body.reason).toContain('line 6 is not a dimension, a centerline, a center mark or a note of the drawing on screen');
    res = await post('/drawing/reattach', { sourceLocation: at(9), pick: PICK, index: 1 });
    expect(res.body.reason).toBe('the annotation has one reference: there is no reference 2 to attach');
    res = await post('/drawing/reattach', { sourceLocation: at(8), pick: PICK, index: 1, view: at(7) });
    expect(res.body.reason).toBe('both references of an annotation are of one view — pick in the view its other reference is in');
    res = await post('/drawing/reattach', { sourceLocation: at(11), pick: PICK });
    expect(res.body.reason).toBe('the annotation names no view to pick in — say which view the pick is in');
    // A drawing statement imported under another name.
    code = SAMPLE.replace('view, projectedView', 'view as v, projectedView').replace('view(plate', 'v(plate');
    res = await post('/drawing/insert-dimension', { view: at(6), picks: [PICK] });
    expect(res.status).toBe(422);
    expect(res.body.reason).toContain('this file imports view as v');
    expect(relayed).toEqual([]);
  });

  it('a drawing of an installed package is read-only', async () => {
    const project = new PackageProject('fluidcad-annotations-read-only-');
    try {
      const { dir } = await project.install('@acme/kit', '0.1.0', { target: 'project' });
      root = project.root;
      build({ packages: new PackageEditGuard(() => project.root, () => null) });
      const file = `${dir}/sheets/spacer.drawing.js`;
      for (const [route, body] of [
        ['/drawing/insert-dimension', { view: at(6, file), picks: [PICK] }],
        ['/drawing/insert-note', { sheet: at(5, file), text: 'X' }],
        ['/drawing/annotation-properties', { sourceLocation: at(8, file), set: { precision: 1 } }],
        ['/drawing/reattach', { sourceLocation: at(8, file), pick: PICK }],
      ] as [string, unknown][]) {
        const res = await post(route, body);
        expect([route, res.status, res.body.code]).toEqual([route, 403, 'package-read-only']);
      }
      expect(relayed).toEqual([]);
    } finally {
      project.dispose();
    }
  });
});

describe('the annotation routes — what they ask and write', () => {
  it('resolve-picks asks for the view by its row, passes the picks on and writes nothing', async () => {
    const res = await post('/drawing/resolve-picks', { view: at(7), picks: [{ ...PICK, snap: 'end', point: [40, 30], junk: 1 }], cursor: [5, 6], kind: 'linear', orientation: 'vertical' });
    expect(res.status).toBe(200);
    expect(asked).toEqual([{
      view: 'v2',
      picks: [{ entity: 4, sources: [{ body: 0, sub: { type: 'edge', index: 1 } }, { body: 0, sub: { type: 'face', index: 2 } }], snap: 'end', point: [40, 30] }],
      purpose: 'linear',
      cursor: [5, 6],
      orientation: 'vertical',
    }]);
    expect(res.body).toEqual({
      success: true,
      references: [{
        text: `feature('Boss').endEdges()`, tier: 'bucket', source: { body: 0, sub: { type: 'edge', index: 1 } }, snap: null,
        feature: { name: 'Boss', named: true }, anchor: { kind: 'line', a: { x: 0, y: 0 }, b: { x: 30, y: 0 } },
      }],
      dimension: { kind: 'linear', orientation: 'aligned', value: 30, unit: 'mm' },
      wouldName: [],
    });
    expect(relayed).toEqual([]);
  });

  it('resolve-picks says which features a pick would name, and leaves the kind to the engine when none is asked', async () => {
    answer = () => ({
      ok: true, unit: 'in', dimension: { kind: 'angle', orientation: null, value: 45 },
      references: [reference(`feature('Extrude 1').endEdges()`, { name: 'Extrude 1', named: false, line: 7 }), reference(`feature('Extrude 1').sideFaces(2)`, { name: 'Extrude 1', named: false, line: 7 })],
    });
    const res = await post('/drawing/resolve-picks', { view: at(6), picks: [PICK, PICK] });
    expect(asked[0].purpose).toBe('auto');
    expect(res.body.dimension).toEqual({ kind: 'angle', orientation: null, value: 45, unit: 'deg', supplement: false });
    expect(res.body.wouldName).toEqual([{ filePath: partFile, line: 7, name: 'Extrude 1' }]);
    expect(relayed).toEqual([]);
  });

  it('an angle of the sector beside the one that holds both lines is asked of the engine and written as .supplement()', async () => {
    const lines = [reference(`feature('Boss').sideFaces(0)`, { name: 'Boss', named: true, line: 8 }), reference(`feature('Boss').sideFaces(1)`, { name: 'Boss', named: true, line: 8 })];
    answer = (request) => ({ ok: true, unit: 'mm', dimension: { kind: 'angle', orientation: null, value: request.supplement ? 45 : 135 }, references: lines });
    let res = await post('/drawing/resolve-picks', { view: at(6), picks: [PICK, PICK], supplement: true });
    expect(asked[0].supplement).toBe(true);
    expect(res.body.dimension).toEqual({ kind: 'angle', orientation: null, value: 45, unit: 'deg', supplement: true });

    res = await post('/drawing/insert-dimension', { view: at(6), picks: [PICK, PICK], supplement: true, labelAt: [18, 1] });
    expect(res.body).toMatchObject({ success: true, kind: 'angle', value: 45, unit: 'deg', supplement: true });
    expect((await applied(relayed[0].spec, code)).split('\n')[res.body.line - 1].trim())
      .toBe(`angle(front.feature('Boss').sideFaces(0), front.feature('Boss').sideFaces(1)).supplement().labelAt(18, 1);`);

    // Left out, or false, it is the sector that holds both: nothing is asked and nothing written of it.
    relayed = [];
    asked.length = 0;
    res = await post('/drawing/insert-dimension', { view: at(6), picks: [PICK, PICK], supplement: false });
    expect(asked[0].supplement).toBeUndefined();
    expect(res.body).toMatchObject({ kind: 'angle', value: 135, supplement: false });
    expect((await applied(relayed[0].spec, code)).split('\n')[res.body.line - 1]).not.toContain('supplement');

    // A dimension that is no angle has no sector: the word is not written on it.
    relayed = [];
    answer = () => ({ ok: true, unit: 'mm', dimension: { kind: 'linear', orientation: 'aligned', value: 30 }, references: [lines[0]] });
    res = await post('/drawing/insert-dimension', { view: at(6), picks: [PICK], supplement: true });
    expect(res.body.supplement).toBeUndefined();
    expect((await applied(relayed[0].spec, code)).split('\n')[res.body.line - 1]).not.toContain('supplement');
    expect((await post('/drawing/insert-dimension', { view: at(6), picks: [PICK], supplement: 'yes' })).status).toBe(400);
  });

  it('one point the engine holds for a second pick resolves with no dimension, and is not written alone', async () => {
    answer = () => ({ ok: true, unit: 'mm', dimension: null, references: [reference(`feature('Boss').endEdges().end()`, { name: 'Boss', named: true, line: 8 })] });
    const would = await post('/drawing/resolve-picks', { view: at(6), picks: [{ ...PICK, snap: 'end', point: [40, 30] }] });
    expect(would.status).toBe(200);
    expect(would.body).toMatchObject({ success: true, dimension: null });
    const res = await post('/drawing/insert-dimension', { view: at(6), picks: [{ ...PICK, snap: 'end', point: [40, 30] }] });
    expect(res.status).toBe(422);
    expect(res.body).toEqual({ success: false, reason: 'One point measures nothing: pick a second point or an edge.' });
    expect(relayed).toEqual([]);
  });

  it('insert-dimension writes the statement the picks make, as one edit, and answers what it made', async () => {
    answer = () => ({
      ok: true, unit: 'mm', dimension: { kind: 'linear', orientation: 'horizontal', value: 60 },
      references: [reference(`feature('Boss').sideFaces().center()`, { name: 'Boss', named: true, line: 8 }), reference(`edges(edge().line().onPlane('yz'))`, null)],
    });
    const res = await post('/drawing/insert-dimension', { view: at(7), picks: [PICK, PICK], cursor: [1, 2], labelAt: [0, 12], precision: 1, suffix: ' REF', name: 'Offset' });
    expect(res.status).toBe(200);
    // After the last statement about the top view, one line lower for the import the filter needs.
    expect(res.body).toMatchObject({ success: true, filePath: drawingFile, line: 12, kind: 'linear', orientation: 'horizontal', value: 60, unit: 'mm' });
    expect(res.body.references.map((made: { text: string }) => made.text)).toEqual([`feature('Boss').sideFaces().center()`, `edges(edge().line().onPlane('yz'))`]);
    expect(res.body.named).toBeUndefined();
    expect(relayed).toHaveLength(1);
    expect(relayed[0].spec.filePath).toBe(drawingFile);
    const after = (await applied(relayed[0].spec, code)).split('\n');
    expect(after[11]).toBe(`  dimension(top.feature('Boss').sideFaces().center(), top.edges(edge().line().onPlane('yz'))).horizontal().labelAt(0, 12).precision(1).suffix(' REF').name('Offset');`);
    expect(after[2]).toBe(`import { edge } from 'fluidcad/filters';`);
  });

  it('insert-dimension writes the kind the engine inferred: a diameter, a radius, an angle', async () => {
    for (const [kind, text] of [['diameter', `diameter(front.feature('Boss').endEdges());`], ['radius', `radius(front.feature('Boss').endEdges());`]] as const) {
      relayed = [];
      answer = () => ({ ok: true, unit: 'mm', dimension: { kind, orientation: null, value: 6 }, references: [reference(`feature('Boss').endEdges()`, { name: 'Boss', named: true, line: 8 })] });
      const res = await post('/drawing/insert-dimension', { view: at(6), picks: [PICK] });
      expect(res.body).toMatchObject({ kind, orientation: null, value: 6 });
      expect((await applied(relayed[0].spec, code)).split('\n')[res.body.line - 1].trim()).toBe(text);
    }
  });

  it('insert-centerline marks one circle and gives anything else a centerline, unless told', async () => {
    const one = [reference(`feature('Bore').internalFaces()`, { name: 'Bore', named: true, line: 8 })];
    answer = (request) => ({ ok: true, unit: 'mm', dimension: null, references: one });
    let res = await post('/drawing/insert-centerline', { view: at(7), picks: [PICK] });
    expect(asked.map((request) => request.purpose)).toEqual(['center-mark']);
    expect(res.body).toMatchObject({ success: true, kind: 'center-mark' });
    expect((await applied(relayed[0].spec, code)).split('\n')[res.body.line - 1]).toBe(`  centerMark(top.feature('Bore').internalFaces());`);

    relayed = [];
    asked = [];
    answer = (request) => (request.purpose === 'center-mark' ? { ok: false, reason: 'A center mark takes a circle or an arc the view sees along its axis: pick one.' } : { ok: true, unit: 'mm', dimension: null, references: one });
    res = await post('/drawing/insert-centerline', { view: at(6), picks: [PICK] });
    expect(asked.map((request) => request.purpose)).toEqual(['center-mark', 'centerline']);
    expect(res.body.kind).toBe('centerline');
    expect((await applied(relayed[0].spec, code)).split('\n')[res.body.line - 1]).toBe(`  centerline(front.feature('Bore').internalFaces());`);

    relayed = [];
    asked = [];
    res = await post('/drawing/insert-centerline', { view: at(6), picks: [PICK], kind: 'center-mark' });
    expect(res.status).toBe(422);
    expect(asked.map((request) => request.purpose)).toEqual(['center-mark']);
    expect(relayed).toEqual([]);
  });

  it('insert-note writes a note on its sheet without asking the engine, and one with a leader from a pick', async () => {
    let res = await post('/drawing/insert-note', { sheet: at(5), text: 'DEBURR', at: [30, 30] });
    expect(res.body).toEqual({ success: true, filePath: drawingFile, line: 12 });
    expect(asked).toEqual([]);
    expect((await applied(relayed[0].spec, code)).split('\n')[11]).toBe(`  note('DEBURR').at(30, 30);`);

    relayed = [];
    res = await post('/drawing/insert-note', { view: at(6), pick: PICK, text: 'TURNED', name: 'Finish' });
    expect(asked[0]).toMatchObject({ view: 'v1', purpose: 'leader' });
    expect(res.body.line).toBe(9);
    expect((await applied(relayed[0].spec, code)).split('\n')[8]).toBe(`  note('TURNED').leader(front.feature('Boss').endEdges()).name('Finish');`);
  });

  it('annotation-properties sends what is set, a note\'s place as at or as labelAt', async () => {
    let res = await post('/drawing/annotation-properties', { sourceLocation: at(9), set: { labelAt: [-20, 20], precision: 1, prefix: null, junk: 1 } });
    expect(res.body).toEqual({ success: true, filePath: drawingFile, line: 9 });
    expect(relayed[0].spec.drawingEdit).toEqual({ op: 'annotation-properties', line: 9, set: { labelAt: [-20, 20], precision: 1, prefix: null } });
    expect((await applied(relayed[0].spec, code)).split('\n')[8]).toBe(`  diameter(top.feature('Bore').internalFaces()).labelAt(-20, 20).precision(1);`);
    relayed = [];
    res = await post('/drawing/annotation-properties', { sourceLocation: at(11), set: { at: [30, 40] } });
    expect((await applied(relayed[0].spec, code)).split('\n')[10]).toBe(`  note('BREAK ALL EDGES').at(30, 40);`);
  });

  it('reattach picks for what the statement is, in its own view, and rewrites the one reference', async () => {
    answer = () => ({ ok: true, unit: 'mm', dimension: null, references: [reference(`feature('Boss').endEdges()`, { name: 'Boss', named: true, line: 8 })] });
    let res = await post('/drawing/reattach', { sourceLocation: at(8), index: 1, pick: PICK });
    expect(asked).toEqual([{ view: 'v1', picks: [{ entity: 4, sources: [{ body: 0, sub: { type: 'edge', index: 1 } }, { body: 0, sub: { type: 'face', index: 2 } }] }], purpose: 'linear', ends: 2 }]);
    expect(res.body).toMatchObject({ success: true, filePath: drawingFile, line: 8, references: [{ text: `feature('Boss').endEdges()` }] });
    expect((await applied(relayed[0].spec, code)).split('\n')[7]).toBe(`  dimension(front.feature('Base').startFaces(), front.feature('Boss').endEdges());`);

    // A statement of one reference may go to another view; a note's pick is a leader's.
    relayed = [];
    asked = [];
    res = await post('/drawing/reattach', { sourceLocation: at(9), view: at(6), pick: PICK });
    expect(asked[0]).toMatchObject({ view: 'v1', purpose: 'diameter', ends: 1 });
    expect((await applied(relayed[0].spec, code)).split('\n')[8]).toBe(`  diameter(front.feature('Boss').endEdges());`);
    relayed = [];
    asked = [];
    res = await post('/drawing/reattach', { sourceLocation: at(10), pick: PICK });
    expect(asked[0]).toMatchObject({ view: 'v2', purpose: 'leader', ends: 1 });
    expect((await applied(relayed[0].spec, code)).split('\n')[9]).toBe(`  note('DRILL').leader(top.feature('Boss').endEdges());`);
    // A note with no leader is given one, in the view named.
    relayed = [];
    res = await post('/drawing/reattach', { sourceLocation: at(11), view: at(7), pick: PICK });
    expect((await applied(relayed[0].spec, code)).split('\n')[10]).toBe(`  note('BREAK ALL EDGES').leader(top.feature('Boss').endEdges());`);
  });
});

describe('the annotation routes — naming a feature on its first pick', () => {
  const unnamed = (extra: Record<string, unknown> = {}) => () => ({
    ok: true, unit: 'mm', dimension: { kind: 'linear', orientation: 'aligned', value: 10 },
    references: [
      reference(`feature('Extrude 1').startFaces()`, { name: 'Extrude 1', named: false, line: 7, ...extra }),
      reference(`feature('Extrude 1').endFaces()`, { name: 'Extrude 1', named: false, line: 7, ...extra }),
    ],
  });

  it('writes the numbered label on the statement in the part file first, once, then the annotation — two edits, each its file\'s own', async () => {
    answer = unnamed();
    const res = await post('/drawing/insert-dimension', { view: at(6), picks: [PICK, PICK] });
    expect(res.status).toBe(200);
    expect(res.body.named).toEqual([{ filePath: partFile, line: 7, name: 'Extrude 1' }]);
    expect(res.body.unnamed).toBeUndefined();
    expect(relayed.map((msg) => msg.spec.filePath)).toEqual([partFile, drawingFile]);
    expect(relayed[0].spec.featureRename).toEqual({ sourceLine: 7, name: 'Extrude 1' });
    expect((await applied(relayed[0].spec, PART)).split('\n')[6]).toBe(`  extrude(10).name('Extrude 1');`);
    expect((await applied(relayed[1].spec, code)).split('\n')[res.body.line - 1]).toBe(`  dimension(front.feature('Extrude 1').startFaces(), front.feature('Extrude 1').endFaces());`);
  });

  it('every route that writes a reference names: a centerline, a note, a re-attached reference', async () => {
    answer = () => ({ ...unnamed()(), references: [unnamed()().references[0]], dimension: null });
    for (const [route, body] of [
      ['/drawing/insert-centerline', { view: at(6), picks: [PICK] }],
      ['/drawing/insert-note', { view: at(6), pick: PICK, text: 'X' }],
      ['/drawing/reattach', { sourceLocation: at(9), pick: PICK }],
    ] as [string, unknown][]) {
      relayed = [];
      const res = await post(route, body);
      expect([route, res.body.named]).toEqual([route, [{ filePath: partFile, line: 7, name: 'Extrude 1' }]]);
      expect(relayed.map((msg) => msg.spec.filePath)).toEqual([partFile, drawingFile]);
    }
  });

  it('a part of an installed package keeps its numbered label, and is dimensioned all the same', async () => {
    const project = new PackageProject('fluidcad-annotations-package-part-');
    try {
      const { dir } = await project.install('@acme/kit', '0.1.0', { target: 'project' });
      root = project.root;
      drawingFile = project.at('plate.drawing.js');
      current = drawingFile;
      build({ packages: new PackageEditGuard(() => project.root, () => null) });
      answer = unnamed({ file: `${dir}/spacer.part.js` });
      const resolved = await post('/drawing/resolve-picks', { view: at(6), picks: [PICK, PICK] });
      expect(resolved.body.wouldName).toEqual([]);
      const res = await post('/drawing/insert-dimension', { view: at(6), picks: [PICK, PICK] });
      expect(res.status).toBe(200);
      expect(res.body.named).toBeUndefined();
      expect(res.body.unnamed).toEqual([{ name: 'Extrude 1', reason: 'its part belongs to an installed package, which is read-only' }]);
      expect(relayed.map((msg) => msg.spec.filePath)).toEqual([drawingFile]);
      expect((await applied(relayed[0].spec, code)).split('\n')[res.body.line - 1]).toBe(`  dimension(front.feature('Extrude 1').startFaces(), front.feature('Extrude 1').endFaces());`);
    } finally {
      project.dispose();
    }
  });

  it('a generated part keeps its numbered label', async () => {
    answer = unnamed({ generated: true });
    let res = await post('/drawing/insert-dimension', { view: at(6), picks: [PICK, PICK] });
    expect(res.body.unnamed).toEqual([{ name: 'Extrude 1', reason: 'its part is made by a generated definition, which has no statement to name' }]);
    expect(relayed.map((msg) => msg.spec.filePath)).toEqual([drawingFile]);
    // So does a row the last render marks as the engine's own.
    relayed = [];
    answer = unnamed();
    generated = GeneratedRows.of([{ type: 'part', name: 'Made', sourceLocation: { filePath: partFile, line: 7 }, object: { generated: { definition: 'spacer' } } }], null);
    res = await post('/drawing/insert-dimension', { view: at(6), picks: [PICK, PICK] });
    expect(res.body.unnamed).toHaveLength(1);
    expect(relayed.map((msg) => msg.spec.filePath)).toEqual([drawingFile]);
  });

  it('a feature whose statement is not known, or whose file refuses the name, keeps its label and the annotation is still written', async () => {
    answer = unnamed({ line: undefined });
    let res = await post('/drawing/insert-dimension', { view: at(6), picks: [PICK, PICK] });
    expect(res.body.unnamed).toEqual([{ name: 'Extrude 1', reason: 'its statement is not known' }]);
    expect(relayed.map((msg) => msg.spec.filePath)).toEqual([drawingFile]);

    // The editor refuses the part file's edit: the drawing's goes through.
    relayed = [];
    build({
      deliver: (msg) => {
        setTimeout(() => dispatcher.settle(msg.spec.editId, msg.spec.filePath === partFile ? "the name 'Extrude 1' is taken" : undefined, true), 0);
        return true;
      },
    });
    answer = unnamed();
    res = await post('/drawing/insert-dimension', { view: at(6), picks: [PICK, PICK] });
    expect(res.status).toBe(200);
    expect(res.body.named).toBeUndefined();
    expect(res.body.unnamed).toEqual([{ name: 'Extrude 1', reason: "the name 'Extrude 1' is taken" }]);
    expect(relayed.map((msg) => msg.spec.filePath)).toEqual([partFile, drawingFile]);
  });

  it('a named feature, and a filter over the whole model, name nothing', async () => {
    answer = () => ({ ok: true, unit: 'mm', dimension: { kind: 'radius', orientation: null, value: 10 }, references: [reference(`faces(face().cylinderCurve())`, null)] });
    const res = await post('/drawing/insert-dimension', { view: at(6), picks: [PICK] });
    expect(res.body.named).toBeUndefined();
    expect(res.body.unnamed).toBeUndefined();
    expect(relayed.map((msg) => msg.spec.filePath)).toEqual([drawingFile]);
  });
});
