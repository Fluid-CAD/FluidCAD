// A feature row's Rename reaching the drawings that reference the feature
// by name: the route plans against the declaring file, sends each
// drawing's edit through the apply-feature round trip ahead of the part
// file's own — a drawing on disk as much as one an editor holds — and
// names in its answer the references it could not follow. A feature no
// drawing references is renamed by the host alone, as it always was.

import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import express from '../fixtures/express.ts';
import http from 'http';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { createTimelineRouter } from '../../src/routes/timeline.ts';
import { createApplyFeatureRouter } from '../../src/routes/apply-feature/index.ts';
import { FeatureEditDispatcher } from '../../src/edit-dispatch.ts';
import { PackageEditGuard } from '../../src/packages/package-edit-guard.ts';
import { GeneratedReadOnlyError, GeneratedRows } from '../../src/generated-rows.ts';
import { createSketchEditsRouter } from '../../src/routes/sketch-edits.ts';

let server: http.Server;
let baseUrl: string;
let project: string;
let relayed: any[];
/** The host's buffers, keyed by absolute path — what each round trip edits and what it leaves behind. */
let buffers: Record<string, string>;
/** The host's undo stacks: a file's text before each edit that changed it. */
let history: Record<string, string[]>;
let currentFile: string;
/** The numbered labels of the last render, by line of the part file. */
let labels: Record<number, string>;
/** The rows of the last render the engine owns. */
let generated: GeneratedRows;

const PLATE = [
  `import { part, sketch, rect, circle, extrude, cut } from 'fluidcad/core';`,
  ``,
  `export const plate = part('Plate', () => {`,
  `  sketch('top', () => rect(80, 40));`,
  `  extrude(6).name('Base');`,
  `  sketch('top', () => circle([0, 0], 20));`,
  `  extrude(10).name('Boss');`,
  `  sketch('top', () => circle([0, 0], 8));`,
  `  cut();`,
  `});`,
  ``,
  `export const cover = part('Cover', () => {`,
  `  sketch('top', () => rect(80, 40));`,
  `  extrude(2).name('Skin');`,
  `});`,
  ``,
].join('\n');

/** Another file with a Boss of its own. */
const LID = [
  `import { part, sketch, rect, extrude } from 'fluidcad/core';`,
  ``,
  `export const lid = part('Lid', () => {`,
  `  sketch('top', () => rect(80, 40));`,
  `  extrude(3).name('Boss');`,
  `});`,
  ``,
].join('\n');

const PLATE_DRAWING = [
  `import { drawing, sheet, view, projectedView, dimension, diameter } from 'fluidcad/drawing';`,
  `import { plate } from './plate.part.js';`,
  `import { lid } from './lid.part.js';`,
  ``,
  `export const plateDrawing = drawing('Plate', () => {`,
  `  sheet('A4');`,
  `  const front = view(plate, 'front').name('View 1').at(45, 146).scale(2, 1);`,
  `  const side = projectedView(front, 'right').name('Projected view 2').at(250, 146);`,
  `  const top = view(lid, 'front').at(45, 40);`,
  `  dimension(front.feature('Base').startEdges(), front.feature('Boss').endEdges()).labelAt(12, 0);`,
  `  diameter(side.feature('Boss').sideFaces());`,
  `  diameter(side.feature('Cut 1').internalFaces());`,
  `  diameter(top.feature('Boss').sideFaces());`,
  `});`,
  ``,
].join('\n');

/** In a subfolder, under another name for the part, with a reference no static read can follow. */
const DETAIL_DRAWING = [
  `import { drawing, sheet, view, diameter } from 'fluidcad/drawing';`,
  `import { plate as base, cover } from '../plate.part.js';`,
  ``,
  `const marked = (v) => diameter(v.feature('Boss').sideFaces());`,
  `export const detail = drawing('Detail', () => {`,
  `  sheet('A4');`,
  `  diameter(view(base, 'top').at(100, 100).feature('Boss').sideFaces());`,
  `  marked(view(base, 'front'));`,
  `  diameter(view(cover, 'top').feature('Boss').sideFaces());`,
  `});`,
  ``,
].join('\n');

const fakeServer = {
  getCurrentCode: () => buffers[currentFile],
  getCurrentFileName: () => currentFile,
  getLiveBuffer: (filePath: string) => buffers[filePath] ?? null,
  getRowLabel: (location: { filePath: string; line: number }) =>
    location.filePath === currentFile ? labels[location.line] ?? null : null,
};

async function post(path: string, body: unknown): Promise<{ status: number; body: any }> {
  const res = await fetch(`${baseUrl}/api${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

/**
 * Play the editor host until `pending` settles: every relayed spec is run
 * through /code/apply-feature against the buffer of the file it names —
 * loaded from disk when the host had none — and the result becomes that
 * file's buffer, one entry on its undo stack. A legacy `rename-feature`
 * goes through /code/set-feature-name the same way.
 */
async function actAsEditor(
  pending: Promise<{ status: number; body: any }>,
): Promise<{ status: number; body: any; order: string[]; refused: string[] }> {
  const order: string[] = [];
  const refused: string[] = [];
  let done = false;
  const settled = pending.then((value) => {
    done = true;
    return value;
  });
  let handled = 0;
  const apply = async (filePath: string, route: string, body: (code: string) => unknown) => {
    buffers[filePath] ??= await readFile(filePath, 'utf8');
    const res = await fetch(`${baseUrl}/api/code/${route}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body(buffers[filePath])),
    });
    const result = await res.json();
    if (result.error) {
      refused.push(result.error);
    } else if (typeof result.newCode === 'string' && result.newCode !== buffers[filePath]) {
      (history[filePath] ??= []).push(buffers[filePath]);
      buffers[filePath] = result.newCode;
    }
  };
  while (!done || handled < relayed.length) {
    const msg = relayed[handled];
    if (!msg) {
      await new Promise((resolve) => setTimeout(resolve, 5));
      continue;
    }
    handled++;
    if (msg.type === 'apply-feature-edit') {
      order.push(msg.spec.filePath);
      await apply(msg.spec.filePath, 'apply-feature', (code) => ({ code, spec: msg.spec }));
    } else if (msg.type === 'rename-feature') {
      order.push(`legacy:${msg.filePath}`);
      await apply(msg.filePath, 'set-feature-name', (code) => ({ code, sourceLine: msg.line, name: msg.name }));
    }
  }
  return { ...(await settled), order, refused };
}

describe('feature rename across the project', () => {
  const file = (name: string) => join(project, name);
  const rename = (line: number, name: string) => actAsEditor(post('/rename-feature', {
    sourceLocation: { filePath: currentFile, line, column: 2 }, name,
  }));

  beforeAll(async () => {
    project = await mkdtemp(join(tmpdir(), 'fluidcad-feature-rename-'));
    const app = express();
    app.use(express.json());
    const guard = new PackageEditGuard(() => project, () => currentFile, () => generated);
    const send = guard.guardSend((msg: any) => {
      relayed.push(msg);
      return true;
    });
    const dispatcher = new FeatureEditDispatcher(fakeServer as any, send, { ackTimeoutMs: 500, packages: guard });
    app.use('/api', createTimelineRouter(fakeServer as any, send, () => {}, { dispatcher, projectPath: project }));
    app.use('/api', createApplyFeatureRouter(fakeServer as any, send, { dispatcher }));
    app.use('/api', createSketchEditsRouter(fakeServer as any, send, project, dispatcher));
    app.use('/api', PackageEditGuard.errorHandler());
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(project, { recursive: true, force: true });
  });

  beforeEach(async () => {
    await rm(project, { recursive: true, force: true });
    await mkdir(join(project, 'drawings'), { recursive: true });
    // The drawings and the other part live on disk only; the part comes from the host's buffer.
    await writeFile(file('plate.part.js'), '// stale on disk — the buffer wins\n');
    await writeFile(file('lid.part.js'), LID);
    await writeFile(file('plate.drawing.js'), PLATE_DRAWING);
    await writeFile(file('drawings/detail.drawing.js'), DETAIL_DRAWING);
    relayed = [];
    history = {};
    labels = {};
    generated = GeneratedRows.NONE;
    currentFile = file('plate.part.js');
    buffers = { [currentFile]: PLATE };
  });

  it('rewrites the name in the part file and every reference in the drawings that show the part', async () => {
    const result = await rename(7, 'Lug');
    expect(result.status).toBe(200);
    expect(result.body.success).toBe(true);
    // The drawings first, the part last — each file once.
    expect(result.order.slice(0, -1).sort()).toEqual([file('drawings/detail.drawing.js'), file('plate.drawing.js')]);
    expect(result.order.at(-1)).toBe(file('plate.part.js'));

    expect(buffers[file('plate.part.js')]).toBe(PLATE.replace(`.name('Boss')`, `.name('Lug')`));
    expect(buffers[file('plate.drawing.js')]).toBe(PLATE_DRAWING
      .replace(`front.feature('Boss')`, `front.feature('Lug')`)
      .replace(`side.feature('Boss')`, `side.feature('Lug')`));
    // The lid's Boss, in a view of the lid, is another file's feature.
    expect(buffers[file('plate.drawing.js')]).toContain(`top.feature('Boss')`);
    expect(buffers[file('drawings/detail.drawing.js')]).toBe(DETAIL_DRAWING
      .replace(`view(base, 'top').at(100, 100).feature('Boss')`, `view(base, 'top').at(100, 100).feature('Lug')`));
    expect(buffers[file('lid.part.js')]).toBeUndefined();
  });

  it('is one undo step in each file it edits', async () => {
    await rename(7, 'Lug');
    expect(history).toEqual({
      [file('plate.part.js')]: [PLATE],
      [file('plate.drawing.js')]: [PLATE_DRAWING],
      [file('drawings/detail.drawing.js')]: [DETAIL_DRAWING],
    });
    const edits = relayed.filter((msg) => msg.type === 'apply-feature-edit').map((msg) => msg.spec.filePath);
    expect(new Set(edits).size).toBe(edits.length);
  });

  it('names the references it could not follow, left as written', async () => {
    const result = await rename(7, 'Lug');
    expect(result.body).toEqual({
      success: true,
      unresolved: [{ filePath: file('drawings/detail.drawing.js'), count: 1, lines: [4] }],
      notice: '1 feature() reference could not be followed to "Boss" and was left as written: detail.drawing.js (line 4)',
    });
    expect(buffers[file('drawings/detail.drawing.js')]).toContain(`const marked = (v) => diameter(v.feature('Boss').sideFaces());`);
  });

  it('edits the buffer of a drawing an editor holds, not its file', async () => {
    const open = PLATE_DRAWING.replace(`sheet('A4');`, `sheet('A3');`);
    buffers[file('plate.drawing.js')] = open;
    await rename(7, 'Lug');
    expect(buffers[file('plate.drawing.js')]).toBe(open
      .replace(`front.feature('Boss')`, `front.feature('Lug')`)
      .replace(`side.feature('Boss')`, `side.feature('Lug')`));
    expect(await readFile(file('plate.drawing.js'), 'utf8')).toBe(PLATE_DRAWING);
  });

  it('follows the numbered label of a feature that had no name written', async () => {
    labels = { 9: 'Cut 1' };
    const result = await rename(9, 'Bore');
    expect(result.status).toBe(200);
    expect(result.order).toEqual([file('plate.drawing.js'), file('plate.part.js')]);
    expect(buffers[file('plate.part.js')]).toContain(`  cut().name('Bore');`);
    expect(buffers[file('plate.drawing.js')]).toBe(PLATE_DRAWING.replace(`side.feature('Cut 1')`, `side.feature('Bore')`));
  });

  it('follows nothing for an unnamed feature whose label is not known', async () => {
    const result = await rename(9, 'Bore');
    expect(result.body).toEqual({ success: true });
    expect(result.order).toEqual([`legacy:${file('plate.part.js')}`]);
    expect(buffers[file('plate.part.js')]).toContain(`  cut().name('Bore');`);
    expect(buffers[file('plate.drawing.js')]).toBeUndefined();
  });

  it('renames a feature no drawing references through the host alone, as before', async () => {
    const result = await rename(14, 'Shell');
    expect(result.status).toBe(200);
    expect(result.body).toEqual({ success: true });
    expect(relayed).toEqual([{ type: 'rename-feature', filePath: currentFile, line: 14, name: 'Shell' }]);
    expect(buffers[file('plate.part.js')]).toBe(PLATE.replace(`.name('Skin')`, `.name('Shell')`));
  });

  it('answers at once, the same, when the project has no drawing at all', async () => {
    await rm(file('plate.drawing.js'));
    await rm(join(project, 'drawings'), { recursive: true });
    const result = await rename(7, 'Lug');
    expect(result.body).toEqual({ success: true });
    expect(relayed).toEqual([{ type: 'rename-feature', filePath: currentFile, line: 7, name: 'Lug' }]);
    expect(buffers[file('plate.part.js')]).toBe(PLATE.replace(`.name('Boss')`, `.name('Lug')`));
  });

  it('leaves the drawings alone when the file already holds the name — the host refuses it', async () => {
    const result = await rename(7, 'Base');
    expect(result.body).toEqual({ success: true });
    expect(result.order).toEqual([`legacy:${file('plate.part.js')}`]);
    expect(result.refused).toEqual([`'Base' is already the name of the extrude at line 5`]);
    expect(buffers[file('plate.part.js')]).toBe(PLATE);
    expect(history).toEqual({});
  });

  it('keeps a view\'s own rename in its drawing', async () => {
    currentFile = file('plate.drawing.js');
    buffers = { [currentFile]: PLATE_DRAWING };
    const result = await rename(7, 'Front');
    expect(result.body).toEqual({ success: true });
    expect(relayed).toEqual([{ type: 'rename-feature', filePath: currentFile, line: 7, name: 'Front' }]);
    expect(buffers[currentFile]).toContain(`const front = view(plate, 'front').name('Front').at(45, 146).scale(2, 1);`);
  });

  it('refuses a row the engine owns before any drawing follows', async () => {
    generated = {
      refusal: (target: any) => (target.location?.line === 7 ? new GeneratedReadOnlyError('Boss is generated and is read-only.') : null),
    } as unknown as GeneratedRows;
    const refusedRename = await post('/rename-feature', { sourceLocation: { filePath: currentFile, line: 7, column: 2 }, name: 'Lug' });
    expect(refusedRename.status).toBe(403);
    expect(refusedRename.body).toEqual({ success: false, reason: 'Boss is generated and is read-only.', code: 'generated-read-only' });
    expect(relayed).toEqual([]);
  });

  it('rejects a malformed body', async () => {
    expect((await post('/rename-feature', { sourceLocation: { filePath: currentFile }, name: 'x' })).status).toBe(400);
    expect((await post('/rename-feature', { sourceLocation: { filePath: currentFile, line: 7 }, name: 4 })).status).toBe(400);
  });

  it('lets a part\'s rename reach the drawings that import it', async () => {
    const result = await actAsEditor(post('/rename-part', {
      sourceLocation: { filePath: currentFile, line: 3, column: 0 }, name: 'Base plate',
    }));
    expect(result.status).toBe(200);
    expect(buffers[file('plate.part.js')]).toContain(`export const basePlate = part('Base plate', () => {`);
    expect(buffers[file('plate.drawing.js')]).toContain(`import { basePlate } from './plate.part.js';`);
    expect(buffers[file('plate.drawing.js')]).toContain(`const front = view(basePlate, 'front')`);
    expect(buffers[file('drawings/detail.drawing.js')]).toContain(`import { basePlate as base, cover } from '../plate.part.js';`);
  });
});
