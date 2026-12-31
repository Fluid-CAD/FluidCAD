import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { Router } from '../../src/http/router.ts';
import { createTimelineRouter } from '../../src/routes/timeline.ts';
import { FeatureEditDispatcher } from '../../src/edit-dispatch.ts';
import { applyFeatureEdit } from '../../src/apply-feature-edit/index.ts';
import { setFeatureName } from '../../src/code-editor/index.ts';
import { FluidCadServer } from '../../src/fluidcad-server/index.ts';
import type { SceneRenderedData } from '../../src/fluidcad-server/render-types.ts';
import { postToRouter } from '../fixtures/post-to-router.ts';
import { OVER_VITE, projectHost, type ProjectSceneHost } from '../fixtures/project-host.ts';

// A feature's rename over a real engine and real files: a part the server
// renders, two drawings on disk that reference its features by name — one
// of them by the numbered label the render gave an unnamed feature — and a
// stand-in for the editor that applies each edit the route dispatches to
// the file it names. The drawings are never rendered: their references are
// followed by reading their text.
//
// The route addresses a statement by its row's line, so the lines must be
// the file's: under Vitest, Vite's runner puts its own lines above a
// module's (`OVER_VITE`), and the sequence runs with the browser's scene
// host only (the `browser-host` project of vitest.config.ts).

const FIXTURE = path.resolve(__dirname, '../../../lib/tests/fixtures/drawing');

const SHEET = [
  `import { drawing, sheet, view, projectedView, dimension, diameter } from 'fluidcad/drawing';`,
  `import { bracket } from './bracket.part.js';`,
  ``,
  `export const bracketDrawing = drawing('Bracket', () => {`,
  `  sheet('A3');`,
  `  const front = view(bracket, 'front').name('Front').at(74, 208).scale(2, 1);`,
  `  const top = projectedView(front, 'below').name('Top');`,
  `  dimension(front.feature('Extrude 1').startFaces(), front.feature('Extrude 1').endFaces());`,
  `  diameter(top.feature('Cut 1').internalFaces());`,
  `});`,
  ``,
].join('\n');

const DETAIL = [
  `import { drawing, sheet, view, diameter } from 'fluidcad/drawing';`,
  `import { bracket as model } from '../bracket.part.js';`,
  ``,
  `export const holeDetail = drawing('Hole', () => {`,
  `  sheet('A4');`,
  `  diameter(view(model, 'top').at(100, 100).scale(4, 1).feature('Cut 1').internalFaces());`,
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

describe.skipIf(OVER_VITE)('a feature rename over a real engine', () => {
  let root: string;
  let host: ProjectSceneHost;
  let engine: FluidCadServer;
  let router: Router;
  let dispatcher: FeatureEditDispatcher;
  let partFile: string;
  let rendered: SceneRenderedData;
  /** The files the route's edits went to, in order. */
  let edited: string[];
  /** The editor's undo stacks: a file's text before each edit. */
  let history: Record<string, string[]>;

  const at = (rel: string) => path.join(root, rel).replace(/\\/g, '/');
  const read = (rel: string) => fs.readFileSync(at(rel), 'utf8');
  const row = (name: string) => {
    const found = (rendered.result as any[]).find((candidate) => candidate.name === name);
    if (!found) {
      throw new Error(`no row named ${name} among ${(rendered.result as any[]).map((candidate) => candidate.name).join(', ')}`);
    }
    return found;
  };
  /** The editor's write of one file: saved, one step on its undo stack, and rendered when it is the part. */
  const write = async (filePath: string, before: string, after: string) => {
    (history[filePath] ??= []).push(before);
    fs.writeFileSync(filePath, after);
    if (filePath === partFile) {
      rendered = (await quietly(() => engine.updateLiveCode(filePath, after)))!;
    }
  };

  beforeAll(async () => {
    root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'fluidcad-feature-rename-engine-')).replace(/\\/g, '/');
    fs.cpSync(FIXTURE, root, { recursive: true });
    fs.mkdirSync(path.join(root, 'details'));
    fs.writeFileSync(path.join(root, 'bracket.drawing.js'), SHEET);
    fs.writeFileSync(path.join(root, 'details/hole.drawing.js'), DETAIL);
    fs.writeFileSync(path.join(root, 'init.js'), `import { init } from 'fluidcad'\n\nexport default await init()\n`);
    partFile = at('bracket.part.js');
    host = projectHost();
    engine = new FluidCadServer(host);
    await quietly(() => engine.init(root));

    edited = [];
    history = {};
    dispatcher = new FeatureEditDispatcher(engine, (msg) => {
      if (msg.type !== 'apply-feature-edit') {
        return false;
      }
      const { editId, ...spec } = msg.spec;
      edited.push(spec.filePath);
      void (async () => {
        const code = fs.readFileSync(spec.filePath, 'utf8');
        const result = await applyFeatureEdit(code, spec);
        if (!result.error && result.newCode !== code) {
          await write(spec.filePath, code, result.newCode);
        }
        dispatcher.settle(editId, result.error, result.error ? undefined : result.newCode !== code);
      })();
      return true;
    });
    router = new Router();
    // The host's own rename, for a feature nothing references.
    const legacy = (msg: any) => {
      if (msg.type === 'rename-feature') {
        edited.push(`legacy:${msg.filePath}`);
        const code = fs.readFileSync(msg.filePath, 'utf8');
        void setFeatureName(code, msg.line, msg.name).then((result) => write(msg.filePath, code, result.newCode));
      }
    };
    router.use(createTimelineRouter(engine, legacy, () => {}, { dispatcher, projectPath: root }));
    rendered = (await quietly(() => engine.updateLiveCode(partFile, read('bracket.part.js'))))!;
  }, 120_000);

  afterAll(async () => {
    await host.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('knows an unnamed feature by the label the render listed it under', () => {
    expect(rendered.compileError).toBeUndefined();
    const cut = row('Cut 1');
    expect(read('bracket.part.js').split('\n')[cut.sourceLocation.line - 1]).toBe('  cut(-8);');
    expect(engine.getRowLabel(cut.sourceLocation)).toBe('Cut 1');
    expect(engine.getRowLabel({ filePath: partFile, line: row('Extrude 1').sourceLocation.line })).toBe('Extrude 1');
    // A part names itself, and a line no row starts on has no label.
    expect(engine.getRowLabel(row('Bracket').sourceLocation)).toBeNull();
    expect(engine.getRowLabel({ filePath: partFile, line: 1 })).toBeNull();
    expect(engine.getRowLabel({ filePath: at('bracket.drawing.js'), line: cut.sourceLocation.line })).toBeNull();
  });

  it('naming the feature rewrites the part file and both drawings, each in one step', async () => {
    const res = await postToRouter(router, '/rename-feature', { sourceLocation: row('Cut 1').sourceLocation, name: 'Bore' });
    expect(res.body).toEqual({ success: true });
    expect(res.status).toBe(200);
    expect(edited.slice(0, -1).sort()).toEqual([at('bracket.drawing.js'), at('details/hole.drawing.js')]);
    expect(edited.at(-1)).toBe(partFile);

    expect(read('bracket.part.js')).toContain(`  cut(-8).name('Bore');`);
    expect(read('bracket.drawing.js')).toBe(SHEET.replace(`top.feature('Cut 1')`, `top.feature('Bore')`));
    expect(read('details/hole.drawing.js')).toBe(DETAIL.replace(`.feature('Cut 1')`, `.feature('Bore')`));
    expect(Object.fromEntries(Object.entries(history).map(([file, steps]) => [file, steps.length]))).toEqual({
      [partFile]: 1, [at('bracket.drawing.js')]: 1, [at('details/hole.drawing.js')]: 1,
    });
    // The render that follows lists the row under its name, which is no numbered label any more.
    expect(rendered.compileError).toBeUndefined();
    expect(row('Bore').hasCustomName).toBe(true);
    expect(engine.getRowLabel(row('Bore').sourceLocation)).toBeNull();
  });

  it('each file goes back to what it was with its one step', () => {
    for (const [file, steps] of Object.entries(history)) {
      fs.writeFileSync(file, steps.pop()!);
    }
    expect(read('bracket.drawing.js')).toBe(SHEET);
    expect(read('details/hole.drawing.js')).toBe(DETAIL);
    expect(read('bracket.part.js')).toBe(fs.readFileSync(path.join(FIXTURE, 'bracket.part.js'), 'utf8'));
  });

  it('renaming the feature again follows the name written on it', async () => {
    rendered = (await quietly(() => engine.updateLiveCode(partFile, read('bracket.part.js'))))!;
    edited = [];
    await postToRouter(router, '/rename-feature', { sourceLocation: row('Extrude 1').sourceLocation, name: 'Body' });
    expect(read('bracket.drawing.js')).toBe(SHEET.replaceAll(`front.feature('Extrude 1')`, `front.feature('Body')`));
    expect(edited).toEqual([at('bracket.drawing.js'), partFile]);

    edited = [];
    const res = await postToRouter(router, '/rename-feature', { sourceLocation: row('Body').sourceLocation, name: 'Angle' });
    expect(res.body).toEqual({ success: true });
    expect(edited).toEqual([at('bracket.drawing.js'), partFile]);
    expect(read('bracket.part.js')).toContain(`  extrude(40).symmetric().name('Angle');`);
    expect(read('bracket.drawing.js')).toBe(SHEET.replaceAll(`front.feature('Extrude 1')`, `front.feature('Angle')`));
    expect(read('details/hole.drawing.js')).toBe(DETAIL);
  });

  it('a feature no drawing references is renamed by the host alone', async () => {
    edited = [];
    const sketchRow = (rendered.result as any[]).find((candidate) => candidate.type === 'sketch');
    const res = await postToRouter(router, '/rename-feature', { sourceLocation: sketchRow.sourceLocation, name: 'Profile' });
    expect(res.body).toEqual({ success: true });
    expect(edited).toEqual([`legacy:${partFile}`]);
  });
});
