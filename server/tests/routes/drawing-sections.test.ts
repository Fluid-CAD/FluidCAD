import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { Router } from '../../src/http/router.ts';
import { createDrawingEditsRouter } from '../../src/routes/drawing-edits.ts';
import { FeatureEditDispatcher } from '../../src/edit-dispatch.ts';
import { applyFeatureEdit, type ApplyFeatureEditSpec } from '../../src/apply-feature-edit/index.ts';
import type { FluidCadServer } from '../../src/fluidcad-server/index.ts';
import { postToRouter } from '../fixtures/post-to-router.ts';

// The routes of section and detail views against a stand-in engine that
// answers what the last render would: what each route reads of the rows
// (where the parent is, which way a section is seen, the letters taken),
// what it asks the engine of a pick, and the one edit it sends.

const SAMPLE = [
  `import { drawing, sheet, view, sectionView, detailView } from 'fluidcad/drawing';`,
  `import { block } from './block.part.js';`,
  ``,
  `export const d = drawing('Block', () => {`,
  `  sheet('A3', { standard: 'iso' });`,
  `  const front = view(block, 'front').at(170, 210);`,
  `  const a = sectionView(front).through([20, 0]).vertical();`,
  `  const b = detailView(a).circle([0, 8], 12).at(330, 150);`,
  `  const c = sectionView(front).through([0, 6], [100, 6]).label('F');`,
  `});`,
  ``,
].join('\n');

let root: string;
let drawingFile: string;
let code: string;
let relayed: any[];
let asked: any[];
let answer: (request: any) => any;
let router: Router;
/** What a test changes of the rows the stand-in engine answers with. */
let patch: (rows: any[]) => void;

function rows() {
  const at = (line: number) => ({ filePath: drawingFile, line, column: 3 });
  const own = { at: false, scale: false, hiddenLines: false, tangentEdges: false, centerlines: false, rotate: false, configuration: false, aligned: false };
  const base = { model: 'Block', orientation: 'front', scale: [1, 1], hiddenLines: true, tangentEdges: 'solid', centerlines: true, rotate: 0, configuration: 'Default', configurations: ['Default'], own, side: null };
  return [
    { id: 's1', kind: 'sheet', name: 'Sheet 1', parentId: null, sheet: 0, status: 'ok', warnings: [], sourceLocation: at(5) },
    { id: 'v1', kind: 'view', name: 'View 1', parentId: 's1', sheet: 0, view: 0, status: 'ok', warnings: [], sourceLocation: at(6), properties: { ...base, parent: null, aligned: false, at: [170, 210] } },
    {
      id: 'v2', kind: 'section-view', name: 'Section view 1', parentId: 's1', sheet: 0, view: 1, status: 'ok', warnings: [], sourceLocation: at(7),
      properties: { ...base, hiddenLines: false, parent: 'v1', aligned: true, at: [120, 210] },
      section: { parent: 'v1', label: 'A', ownLabel: false, flip: false, direction: 'vertical', through: [{ kind: 'point', at: [20, 0] }], line: { model: [[20, -8], [20, 38]], paper: [[190, 202], [190, 248]] }, sight: [-1, 0], hatch: { angle: 45, spacing: 3 }, ownHatch: false },
    },
    {
      id: 'v3', kind: 'detail-view', name: 'Detail view 1', parentId: 's1', sheet: 0, view: 2, status: 'ok', warnings: [], sourceLocation: at(8),
      properties: { ...base, scale: [2, 1], parent: 'v2', aligned: false, at: [330, 134], own: { ...own, at: true } },
      detail: { parent: 'v2', label: 'B', ownLabel: false, center: { kind: 'point', at: [0, 8] }, radius: 12, circle: { model: { center: [0, 8], radius: 12 }, paper: { center: [120, 218], radius: 12 }, boundary: { center: [330, 150], radius: 24 } } },
    },
    {
      id: 'v4', kind: 'section-view', name: 'Section view 2', parentId: 's1', sheet: 0, view: 3, status: 'ok', warnings: [], sourceLocation: at(9),
      // A line that leans: seen along (-0.6, 0.8).
      properties: { ...base, hiddenLines: false, parent: 'v1', aligned: true, at: [140, 250] },
      section: { parent: 'v1', label: 'F', ownLabel: true, flip: false, direction: null, through: [{ kind: 'point', at: [0, 6] }, { kind: 'point', at: [100, 6] }], line: { model: [[0, 6], [100, 6]], paper: [[170, 216], [270, 216]] }, sight: [-0.6, 0.8], hatch: { angle: 45, spacing: 3 }, ownHatch: false },
    },
  ];
}

const post = (route: string, body: unknown) => postToRouter(router, route, body);
const at = (line: number) => ({ filePath: drawingFile, line });
const PICK = { entity: 4, sources: [{ body: 0, sub: { type: 'face', index: 13 } }] };

async function sent(): Promise<{ spec: ApplyFeatureEditSpec; code: string }> {
  expect(relayed).toHaveLength(1);
  const { editId, ...spec } = relayed[0].spec;
  const result = await applyFeatureEdit(code, spec);
  expect(result.error).toBeUndefined();
  return { spec, code: result.newCode };
}

async function written(): Promise<string[]> {
  const before = code.split('\n');
  return (await sent()).code.split('\n').filter((line) => !before.includes(line)).map((line) => line.trim());
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'fluidcad-drawing-sections-')).replace(/\\/g, '/');
  drawingFile = `${root}/block.drawing.js`;
  fs.writeFileSync(drawingFile, SAMPLE);
  code = SAMPLE;
  relayed = [];
  asked = [];
  patch = () => {};
  answer = () => ({
    ok: true,
    unit: 'mm',
    dimension: null,
    references: [{ text: "feature('Bore').internalFaces(face().cylinder())", tier: 'bucket-filter', source: PICK.sources[0], snap: null, feature: { name: 'Bore', named: true }, anchor: { kind: 'circle', center: { x: 20, y: 0 }, radius: 6 } }],
  });
  const fakeServer = {
    getCurrentFileName: () => drawingFile,
    getCurrentCode: () => code,
    getCurrentDrawing: () => {
      const all = rows();
      patch(all);
      return { name: 'Block', rows: all, drawing: { sheets: [{ views: [{ drawing: { bounds: { min: { x: 0, y: 0 }, max: { x: 100, y: 30 } } } }] }] }, dangling: 0, cache: { projections: 0, hits: 0 }, warnings: [] };
    },
    getGeneratedRows: () => ({ refusal: (): null => null }),
    resolveDrawingPicks: (request: any) => {
      asked.push(request);
      return answer(request);
    },
  } as unknown as FluidCadServer;
  const dispatcher = new FeatureEditDispatcher(fakeServer, (msg) => {
    relayed.push(msg);
    return false;
  });
  router = new Router();
  router.use(createDrawingEditsRouter({ fluidCadServer: fakeServer, dispatcher, projectPath: root }));
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('POST /drawing/insert-section-view', () => {
  it('writes the next letter no view has, and answers it', async () => {
    const res = await post('/drawing/insert-section-view', { parent: at(6), through: [[60, 0]] });
    expect(res.status).toBe(200);
    // A, B and F are taken; C is the next.
    expect(res.body).toMatchObject({ success: true, filePath: drawingFile, label: 'C', line: 10 });
    expect(await written()).toEqual([`const section1 = sectionView(front).through([60, 0]).vertical().label('C').name('Section view 3');`]);
    expect(asked).toEqual([]);
  });

  it('a pick is resolved in the parent, as what a leader points at, and written as its reference', async () => {
    const res = await post('/drawing/insert-section-view', { parent: at(6), through: [{ pick: { ...PICK, extra: 'dropped' } }], direction: 'horizontal', label: 'X' });
    expect(res.status).toBe(200);
    expect(asked).toEqual([{ view: 'v1', picks: [PICK], purpose: 'leader' }]);
    expect(res.body.references).toMatchObject([{ text: "feature('Bore').internalFaces(face().cylinder())", feature: { name: 'Bore', named: true } }]);
    expect(await written()).toEqual([
      `import { face } from 'fluidcad/filters';`,
      `const section1 = sectionView(front).through(front.feature('Bore').internalFaces(face().cylinder())).horizontal().label('X').name('Section view 3');`,
    ]);
  });

  it('a place is brought onto the line of sight through the parent: by the direction, by two points, by what a pick stands for', async () => {
    await post('/drawing/insert-section-view', { parent: at(6), through: [[60, 0]], at: [100, 190] });
    expect((await written())[0]).toContain(`.at(100, 210);`);
    relayed = [];
    await post('/drawing/insert-section-view', { parent: at(6), through: [[60, 0]], direction: 'horizontal', at: [100, 190] });
    expect((await written())[0]).toContain(`.at(170, 190);`);
    relayed = [];
    // From the bore's centre (20, 0) to (20, 30): an upright line, seen to its left.
    await post('/drawing/insert-section-view', { parent: at(6), through: [{ pick: PICK }, [20, 30]], at: [100, 190] });
    expect((await written())[1]).toContain(`.at(100, 210);`);
    relayed = [];
    // Freed, it is written where it was put.
    await post('/drawing/insert-section-view', { parent: at(6), through: [[60, 0]], at: [100, 190], aligned: false });
    expect((await written())[0]).toContain(`.aligned(false).at(100, 190);`);
  });

  it('a pick no reference names is refused, or written as the numbers given with it', async () => {
    answer = () => ({ ok: false, reason: 'No reference names what was picked.' });
    let res = await post('/drawing/insert-section-view', { parent: at(6), through: [{ pick: PICK }] });
    expect(res.status).toBe(422);
    expect(res.body).toEqual({ success: false, reason: 'No reference names what was picked.', pick: 0 });
    expect(relayed).toEqual([]);
    res = await post('/drawing/insert-section-view', { parent: at(6), through: [{ pick: PICK, at: [20, 0] }] });
    expect(res.status).toBe(200);
    expect(res.body.literal).toEqual([{ index: 0, reason: 'No reference names what was picked.' }]);
    expect((await written())[0]).toContain(`.through([20, 0]).vertical()`);
  });

  it('a parent that is no view of the last render is refused', async () => {
    const res = await post('/drawing/insert-section-view', { parent: at(5), through: [[0, 0]] });
    expect(res.status).toBe(422);
    expect(res.body.reason).toContain('line 5 is not a view of the drawing');
  });
});

describe('POST /drawing/insert-detail-view', () => {
  it('of a section, about a point or a pick of it', async () => {
    let res = await post('/drawing/insert-detail-view', { parent: at(7), center: [0, -8], radius: 6, scale: [4, 1], at: [300, 60] });
    expect(res.body).toMatchObject({ success: true, label: 'C' });
    expect(await written()).toEqual([`const detail1 = detailView(a).circle([0, -8], 6).scale(4, 1).label('C').name('Detail view 2').at(300, 60);`]);
    relayed = [];
    res = await post('/drawing/insert-detail-view', { parent: at(7), center: { pick: PICK }, radius: 6 });
    expect(asked).toEqual([{ view: 'v2', picks: [PICK], purpose: 'leader' }]);
    expect((await written())[1]).toBe(`const detail1 = detailView(a).circle(a.feature('Bore').internalFaces(face().cylinder()), 6).label('C').name('Detail view 2');`);
  });
});

describe('the view routes on a section and a detail', () => {
  it('move-view brings a lined up section onto its line of sight, whichever way that runs', async () => {
    await post('/drawing/move-view', { sourceLocation: at(7), at: [100, 190] });
    expect(await written()).toEqual([`const a = sectionView(front).through([20, 0]).vertical().at(100, 210);`]);
    relayed = [];
    // Along (-0.6, 0.8) from the parent at (170, 210): (140, 250) is on the line, (150, 250) 6 short of it.
    await post('/drawing/move-view', { sourceLocation: at(9), at: [150, 250] });
    expect(await written()).toEqual([`const c = sectionView(front).through([0, 6], [100, 6]).label('F').at(143.6, 245.2);`]);
    relayed = [];
    await post('/drawing/move-view', { sourceLocation: at(8), at: [300, 140] });
    expect(await written()).toEqual([`const b = detailView(a).circle([0, 8], 12).at(300, 140);`]);
  });

  it('align-view frees a section where it is, and lines it up again', async () => {
    const res = await post('/drawing/align-view', { sourceLocation: at(7), aligned: false });
    expect(res.status).toBe(200);
    expect(await written()).toEqual([`const a = sectionView(front).through([20, 0]).vertical().aligned(false).at(120, 210);`]);
    relayed = [];
    const refused = await post('/drawing/align-view', { sourceLocation: at(8), aligned: false });
    expect(refused.status).toBe(422);
    expect(refused.body.reason).toContain('a detailView() is placed freely already');
  });

  it('view-properties: a section\'s own values, and its points as numbers without asking the engine', async () => {
    await post('/drawing/view-properties', { sourceLocation: at(7), set: { flip: true, label: 'K', hatch: { angle: 30 }, direction: 'horizontal', through: [[25, 0]] } });
    expect(await written()).toEqual([`const a = sectionView(front).through([25, 0]).flip().label('K').hatch({ angle: 30 }).horizontal();`]);
    expect(asked).toEqual([]);
  });

  it('view-properties: a point picked is resolved in the view the section is made of, a detail\'s in its own parent', async () => {
    let res = await post('/drawing/view-properties', { sourceLocation: at(9), set: { through: [null, { pick: PICK }] } });
    expect(res.status).toBe(200);
    expect(asked).toEqual([{ view: 'v1', picks: [PICK], purpose: 'leader' }]);
    expect(res.body.references).toHaveLength(1);
    expect((await written())[1]).toBe(`const c = sectionView(front).through([0, 6], front.feature('Bore').internalFaces(face().cylinder())).label('F');`);
    relayed = [];
    asked = [];
    res = await post('/drawing/view-properties', { sourceLocation: at(8), set: { center: { pick: PICK }, radius: 5 } });
    expect(asked).toEqual([{ view: 'v2', picks: [PICK], purpose: 'leader' }]);
    expect((await written())[1]).toBe(`const b = detailView(a).circle(a.feature('Bore').internalFaces(face().cylinder()), 5).at(330, 150);`);
  });

  it('a malformed body is a 400, and nothing is sent', async () => {
    const bad: [string, unknown][] = [
      ['/drawing/insert-section-view', { parent: at(6) }],
      ['/drawing/insert-section-view', { parent: at(6), through: [[0, 0]], flip: 'yes' }],
      ['/drawing/insert-section-view', { parent: at(6), through: [[0, 0]], label: ' ' }],
      ['/drawing/insert-section-view', { parent: at(6), through: [{ pick: PICK, at: [1] }] }],
      ['/drawing/insert-detail-view', { parent: at(6), center: [0, 0], radius: 'wide' }],
      ['/drawing/insert-detail-view', { parent: at(6), center: [0, 0], radius: 5, scale: [1] }],
      ['/drawing/view-properties', { sourceLocation: at(7), set: { through: 'here' } }],
      ['/drawing/view-properties', { sourceLocation: at(7), set: { through: [[0]] } }],
      ['/drawing/view-properties', { sourceLocation: at(8), set: { center: null } }],
      ['/drawing/insert-section-view', { parent: at(6), through: [[0, 0], [1, 1], [2, 5]] }],
      ['/drawing/insert-section-view', { parent: at(6), through: [[0, 0]], stepped: true }],
      ['/drawing/insert-section-view', { parent: at(6), through: [[0, 0], [1, 1]], direction: 'vertical' }],
      ['/drawing/insert-auxiliary-view', { parent: at(6), edge: [[0, 0]] }],
      ['/drawing/insert-auxiliary-view', { parent: at(6), edge: [[0, 0], [1, 1], [2, 2]] }],
      ['/drawing/insert-auxiliary-view', { parent: at(6), edge: [{ pick: PICK }], flip: 1 }],
      ['/drawing/insert-detail-view', { parent: at(6), rectangle: [[0, 0]] }],
      ['/drawing/insert-detail-view', { parent: at(6), rectangle: [[0, 0], [5, 5]], radius: 5 }],
      ['/drawing/view-properties', { sourceLocation: at(8), set: { rectangle: [[0, 0]] } }],
      ['/drawing/view-properties', { sourceLocation: at(7), set: { addThrough: [1, 2] } }],
      ['/drawing/view-properties', { sourceLocation: at(6), set: { setBreak: { from: 1 } } }],
      ['/drawing/view-properties', { sourceLocation: at(8), set: { center: [0, 0], rectangle: [[0, 0], [5, 5]] } }],
    ];
    for (const [route, body] of bad) {
      const res = await post(route, body);
      expect(`${route} ${JSON.stringify(body)} → ${res.status}`).toMatch(/→ 400$/);
    }
    expect(relayed).toEqual([]);
  });
});

describe('the kinds of section, by the routes', () => {
  it('an offset section: three places it passes through, stepped, brought onto the line of sight its direction gives', async () => {
    const res = await post('/drawing/insert-section-view', { parent: at(6), through: [{ pick: PICK, at: [20, 0] }, [80, 18], [90, -18]], stepped: true, direction: 'horizontal', at: [200, 120] });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, label: 'C' });
    // Level: seen from above, looking down — the view is straight below or above its parent, whatever the points say.
    expect((await written()).pop()).toBe(`const section1 = sectionView(front).through(front.feature('Bore').internalFaces(face().cylinder()), [80, 18], [90, -18]).stepped().horizontal().label('C').name('Section view 3').at(170, 120);`);
  });

  it('view-properties passes the kind, the half, a point added and one taken off', async () => {
    let res = await post('/drawing/view-properties', { sourceLocation: at(7), set: { kind: 'half', half: 'start' } });
    expect(res.status).toBe(200);
    expect(await written()).toEqual([`const a = sectionView(front).through([20, 0]).vertical().half('start');`]);
    relayed = [];
    res = await post('/drawing/view-properties', { sourceLocation: at(9), set: { addThrough: { index: 1, point: { pick: PICK } } } });
    expect(res.status).toBe(200);
    expect(asked).toEqual([{ view: 'v1', picks: [PICK], purpose: 'leader' }]);
    expect((await written())[1]).toBe(`const c = sectionView(front).through([0, 6], front.feature('Bore').internalFaces(face().cylinder()), [100, 6]).label('F').stepped();`);
    relayed = [];
    res = await post('/drawing/view-properties', { sourceLocation: at(9), set: { removeThrough: 0 } });
    expect(await written()).toEqual([`const c = sectionView(front).through([100, 6]).label('F');`]);
    relayed = [];
    res = await post('/drawing/view-properties', { sourceLocation: at(7), set: { kind: 'unfolded' } });
    expect(res.status).toBe(422);
    expect(res.body.reason).toContain('three points or more');
  });

  it("cuts where the part's section() is; taken off it, the line is written where it is drawn, seen the same way", async () => {
    let res = await post('/drawing/view-properties', { sourceLocation: at(7), set: { section: 'Middle' } });
    expect(res.status).toBe(200);
    expect(await written()).toEqual([`const a = sectionView(front).section('Middle');`]);
    // The section as the render has it: its line from (20, -8) to (20, 38), seen towards -X — to the left of a line that runs up.
    code = (await sent()).code;
    relayed = [];
    res = await post('/drawing/view-properties', { sourceLocation: at(7), set: { section: null } });
    expect(res.status).toBe(200);
    expect(await written()).toEqual([`const a = sectionView(front).through([20, -8], [20, 38]);`]);
    // Seen the other way by the part's own section: the ends are written in the other order.
    relayed = [];
    patch = (all) => { all[2].section.sight = [1, 0]; };
    res = await post('/drawing/view-properties', { sourceLocation: at(7), set: { section: null } });
    expect(await written()).toEqual([`const a = sectionView(front).through([20, 38], [20, -8]);`]);
  });
});

describe('POST /drawing/insert-auxiliary-view', () => {
  const edge = { text: "feature('Body').sideFaces(3)", tier: 'bucket-index', source: PICK.sources[0], snap: null, feature: { name: 'Body', named: true }, anchor: { kind: 'line', a: { x: 58, y: 12 }, b: { x: 40, y: 30 } } };

  it('one pick of something straight: read as a line, written as its reference, and placed square to it from outside', async () => {
    answer = () => ({ ok: true, unit: 'mm', dimension: null, references: [edge] });
    const res = await post('/drawing/insert-auxiliary-view', { parent: at(6), edge: [{ pick: PICK }], at: [240, 260] });
    expect(res.status).toBe(200);
    expect(asked).toEqual([{ view: 'v1', picks: [PICK], purpose: 'angle', ends: 2 }]);
    expect(res.body.references).toMatchObject([{ text: "feature('Body').sideFaces(3)" }]);
    const [line] = (await written()).slice(-1);
    // The middle of the parent's picture is at (50, 15): the view looks back at it from beyond the ramp, along (-1, -1)/√2, and slides along that.
    const placed = /\.at\(([\d.]+), ([\d.]+)\);$/.exec(line)!;
    expect(line).toMatch(/^const auxiliary1 = auxiliaryView\(front, front\.feature\('Body'\)\.sideFaces\(3\)\)\.name\('Auxiliary view 1'\)\.at\(/);
    expect(Number(placed[1]) - 170).toBeCloseTo(Number(placed[2]) - 210, 1);
    expect(Number(placed[1])).toBeCloseTo(230, 1);
  });

  it('two points, flipped and freed', async () => {
    const res = await post('/drawing/insert-auxiliary-view', { parent: at(6), edge: [[58, 12], [40, 30]], flip: true, aligned: false, at: [60, 90], name: 'Ramp' });
    expect(res.status).toBe(200);
    expect(asked).toEqual([]);
    expect((await written()).pop()).toBe(`const auxiliary1 = auxiliaryView(front, [58, 12], [40, 30]).flip().name('Ramp').aligned(false).at(60, 90);`);
  });

  it('a pick that is a cylinder seen from the side, or a point, is refused', async () => {
    answer = () => ({ ok: true, unit: 'mm', dimension: null, references: [{ ...edge, anchor: { kind: 'silhouettes', lines: [[{ x: 0, y: 0 }, { x: 1, y: 0 }], [{ x: 0, y: 2 }, { x: 1, y: 2 }]], diameter: 2 } }] });
    const res = await post('/drawing/insert-auxiliary-view', { parent: at(6), edge: [{ pick: PICK }] });
    expect(res.status).toBe(422);
    expect(res.body.reason).toContain('folded about something straight');
    expect(relayed).toEqual([]);
  });
});

describe('crop, breaks and a rectangular detail, by the routes', () => {
  it('a crop is set, its boundary switched, and taken off', async () => {
    let res = await post('/drawing/view-properties', { sourceLocation: at(6), set: { crop: { from: [-12, -4], to: [66, 34], boundary: true } } });
    expect(res.status).toBe(200);
    expect(await written()).toEqual([`const front = view(block, 'front').at(170, 210).crop({ from: [-12, -4], to: [66, 34] }, { boundary: true });`]);
    code = (await sent()).code;
    relayed = [];
    res = await post('/drawing/view-properties', { sourceLocation: at(6), set: { cropBoundary: false } });
    expect(await written()).toEqual([`const front = view(block, 'front').at(170, 210).crop({ from: [-12, -4], to: [66, 34] });`]);
    relayed = [];
    res = await post('/drawing/view-properties', { sourceLocation: at(6), set: { crop: null } });
    expect((await sent()).code).toBe(SAMPLE);
  });

  it('a break is added; one end of it dragged is written with the rest of it as the render has it', async () => {
    let res = await post('/drawing/view-properties', { sourceLocation: at(6), set: { addBreak: { from: 30, to: 70, gap: 6 } } });
    expect(res.status).toBe(200);
    expect(await written()).toEqual([`const front = view(block, 'front').at(170, 210).break({ from: 30, to: 70, gap: 6 });`]);
    code = (await sent()).code;
    relayed = [];
    patch = (all) => { all[1].breaks = [{ direction: 'horizontal', from: 30, to: 70, gap: 6, ownGap: true, paper: { from: 200, to: 206 } }]; };
    res = await post('/drawing/view-properties', { sourceLocation: at(6), set: { setBreak: { index: 0, to: 82.5 } } });
    expect(res.status).toBe(200);
    expect(await written()).toEqual([`const front = view(block, 'front').at(170, 210).break({ from: 30, to: 82.5, gap: 6 });`]);
    // The gap handed back to the sheet.
    relayed = [];
    res = await post('/drawing/view-properties', { sourceLocation: at(6), set: { setBreak: { index: 0, gap: null } } });
    expect(await written()).toEqual([`const front = view(block, 'front').at(170, 210).break({ from: 30, to: 70 });`]);
    relayed = [];
    res = await post('/drawing/view-properties', { sourceLocation: at(6), set: { setBreak: { index: 1, to: 5 } } });
    expect(res.status).toBe(422);
    expect(res.body.reason).toContain('no break 2');
    res = await post('/drawing/view-properties', { sourceLocation: at(6), set: { removeBreak: 0 } });
    expect((await sent()).code).toBe(SAMPLE);
  });

  it('a rectangular detail is inserted by two corners, one of them a pick; a corner is moved', async () => {
    let res = await post('/drawing/insert-detail-view', { parent: at(6), rectangle: [[34, 8], { pick: PICK }], at: [325, 130] });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ label: 'C' });
    expect((await written()).pop()).toBe(`const detail1 = detailView(front).rectangle([34, 8], front.feature('Bore').internalFaces(face().cylinder())).label('C').name('Detail view 2').at(325, 130);`);
    relayed = [];
    res = await post('/drawing/view-properties', { sourceLocation: at(8), set: { rectangle: [[-10, 0], [10, 14]] } });
    expect(await written()).toEqual([`const b = detailView(a).at(330, 150).rectangle([-10, 0], [10, 14]);`]);
  });
});

