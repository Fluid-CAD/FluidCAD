import { afterEach, describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';
import { Gate, RunningServer, type Page } from './fixtures/running-server.ts';

// The server program from outside, as its hosts and pages see it: which
// messages each gets, in what order, for the renders that overlap most of
// all. A render is held in the middle by a statement of the model itself
// (`Gate`), so what arrives meanwhile is no matter of timing.

/** A cylinder: one row, its radius in the scene's text. */
const cylinder = (radius: number) => `import { cylinder } from 'fluidcad/core';\ncylinder(${radius}, 10);\n`;
const BROKEN = `import { cylinder } from 'fluidcad/core';\ncylinder(5, 10;\n`;

const gates: Gate[] = [];
async function gate(): Promise<Gate> {
  const made = await new Gate().open();
  gates.push(made);
  return made;
}

afterEach(async () => {
  gates.splice(0).forEach((made) => made.close());
  await RunningServer.stopAll();
});

const isEnd = (version: number) => ({ type, version: of, state }: any) => type === 'render-version' && of === version && state !== 'start';
const isStart = (version: number) => ({ type, version: of, state }: any) => type === 'render-version' && of === version && state === 'start';

/** Opens the file as an editor host does, and waits for its scene; the page's messages so far are dropped. */
async function open(server: RunningServer, page: Page, file: string): Promise<any> {
  const from = page.messages.length;
  server.send({ type: 'process-file', filePath: server.file(file) });
  await page.until(({ type, state }) => type === 'render-version' && state !== 'start', from);
  const scene = page.messages.slice(from).find(({ type }) => type === 'scene-rendered');
  await server.settled(page);
  page.messages.length = 0;
  server.host.messages.length = 0;
  return scene;
}

describe('the running server: starting and ending', () => {
  it('says it is ready, then that its engine is, and can be found until it ends', async () => {
    const server = await RunningServer.start({ files: { 'fluidcad.json': '{ "unit": "in" }' } });
    const url = `http://localhost:${server.port}`;
    expect(server.host.messages).toEqual([
      { type: 'ready', port: server.port, url },
      { type: 'init-complete', success: true },
    ]);
    expect(server.output.split('\n')[0]).toMatch(new RegExp(`^FluidCAD engine \\d+\\.\\d+\\.\\d+(-[\\w.]+)? listening on ${url}$`));
    const { startedAt, version, ...health } = await server.get('/health');
    expect(health).toEqual({ ok: true, projectPath: server.project, workspacePath: server.project, enginePin: null, unit: 'in', pid: server.pid, has: { hub: true, account: true, agent: true, pages: true } });
    const instance = server.file('.fluidcad/instance.json');
    const registry = path.join(server.home, '.fluidcad/instances.json');
    const entry = { projectPath: server.project, workspacePath: server.project, port: server.port, pid: server.pid, version, startedAt };
    expect(JSON.parse(fs.readFileSync(instance, 'utf8'))).toEqual({ schemaVersion: 1, ...entry, unit: 'in' });
    expect(JSON.parse(fs.readFileSync(registry, 'utf8')).instances).toEqual([entry]);

    expect(await server.end(() => server.kill('SIGTERM'))).toEqual({ code: 0, signal: null });
    expect(fs.existsSync(instance)).toBe(false);
    expect(JSON.parse(fs.readFileSync(registry, 'utf8')).instances).toEqual([]);
  });

  it.each([
    ['on SIGINT', (server: RunningServer) => server.kill('SIGINT')],
    ['when its host is gone', (server: RunningServer) => server.disconnect()],
  ])('ends well %s, even mid-render', async (_when, cause) => {
    const held = await gate();
    const server = await RunningServer.start({ files: { 'a.part.js': held.hold('a') + cylinder(5) } });
    server.send({ type: 'process-file', filePath: server.file('a.part.js') });
    await held.reached('a');
    expect(await server.end(() => cause(server))).toEqual({ code: 0, signal: null });
    expect(fs.existsSync(server.file('.fluidcad/instance.json'))).toBe(false);
  });

  it('ends with the code its host restarts it on when a page asks, and refuses where no host does', async () => {
    const restarted = await RunningServer.start({ env: { FLUIDCAD_RESTART_EXIT_CODE: '75' } });
    expect(await restarted.end(async () => {
      expect(await restarted.post('/engine/restart')).toEqual({ restarting: true });
    })).toEqual({ code: 75, signal: null });
    expect(fs.existsSync(restarted.file('.fluidcad/instance.json'))).toBe(false);

    const alone = await RunningServer.start();
    expect((await alone.post('/engine/restart')).error).toMatch(/^This engine can't restart itself\./);
  });

  it('tells a page and the host why nothing renders in a project without an engine', async () => {
    const server = await RunningServer.start({ files: { 'init.js': null, 'a.part.js': cylinder(5) } });
    const page = await server.connect();
    server.send({ type: 'process-file', filePath: server.file('a.part.js') });
    await page.until(isEnd(1));
    expect(page.told()).toEqual(['init-complete', 'render 1 start', 'processing-file', 'scene a.part.js: compile error, 0 rows', 'render 1 error a.part.js']);
    const reason = `This project has no init.js, so there is no engine to build the model with. Run \`npx fluidcad init\` in ${server.project}, then reload.`;
    const shown = {
      absPath: server.file('a.part.js'), sceneKind: 'part', unit: 'mm', declaredUnit: null, projectUnit: 'mm',
      result: [], rollbackStop: -1, compileError: { message: reason, filePath: server.file('a.part.js') },
    };
    expect(page.messages[3]).toEqual({ type: 'scene-rendered', ...shown, facts: [], sceneVersion: 1 });
    expect(server.host.messages.at(-1)).toEqual({ type: 'scene-rendered', ...shown });
    expect(server.output).toContain(`FluidCAD: ${reason}`);
  });

  it('tells a page and the host that its engine could not start, and stays up', async () => {
    const server = await RunningServer.start({ files: { 'init.js': `throw new Error('no engine today');\n` } });
    const failed = server.host.messages.at(-1);
    expect(failed).toEqual({ type: 'init-complete', success: false, error: expect.stringContaining('no engine today') });
    const page = await server.connect();
    expect(await page.until(() => true)).toEqual(failed);
    expect((await server.get('/health')).ok).toBe(true);
  });
});

describe('the running server: one render', () => {
  it('opens a file for its host: the scene to both, and to the page when it began and ended', async () => {
    const server = await RunningServer.start({ files: { 'a.part.js': cylinder(5) } });
    const page = await server.connect();
    server.send({ type: 'process-file', filePath: server.file('a.part.js') });
    await page.until(isEnd(1));
    expect(page.told()).toEqual(['init-complete', 'render 1 start', 'processing-file', 'scene a.part.js: 1 rows', 'render 1 end a.part.js']);
    const { result, timeline, ...scene } = page.messages[3];
    expect(result).toMatchObject([{ type: 'cylinder', hasError: false }]);
    const units = { unit: 'mm', declaredUnit: null as string | null, projectUnit: 'mm' };
    expect(scene).toEqual({
      type: 'scene-rendered', absPath: server.file('a.part.js'), sceneKind: 'part', ...units, rollbackStop: 0,
      breakpointHit: false, breakpoints: [], params: [], properties: [], objectWarnings: [], facts: [], sceneVersion: 1,
      configurations: { active: 'Default', modified: false, names: [], rows: {}, tables: [] },
    });
    await server.settled(page);
    expect(server.host.told()).toEqual(['ready', 'init-complete', 'scene a.part.js: 1 rows']);
    expect(server.host.messages[2]).toEqual({
      type: 'scene-rendered', absPath: server.file('a.part.js'), sceneKind: 'part', ...units, result, rollbackStop: 0,
      breakpointHit: false, breakpoints: [], timeline,
    });
  });

  it('opens a file for a page, and answers once it is rendered', async () => {
    const server = await RunningServer.start({ files: { 'a.part.js': cylinder(5) } });
    const page = await server.connect();
    expect(await server.post('/files/open', { path: 'a.part.js' })).toEqual({ success: true, path: 'a.part.js', absPath: server.file('a.part.js') });
    await page.until(isEnd(1));
    expect(page.told(1)).toEqual(['render 1 start', 'processing-file', 'scene a.part.js: 1 rows', 'render 1 end a.part.js']);
  });

  it('shows the last good scene with a compile error, and recovers from it', async () => {
    const server = await RunningServer.start({ files: { 'a.part.js': cylinder(5) } });
    const page = await server.connect();
    await page.until(({ type }) => type === 'init-complete');
    const good = await open(server, page, 'a.part.js');
    const fileName = server.file('a.part.js');

    server.send({ type: 'live-update', fileName, code: BROKEN });
    await page.until(isEnd(2));
    await server.settled(page);
    expect(page.told()).toEqual(['render 2 start', 'scene a.part.js: compile error, 1 rows', 'render 2 error a.part.js']);
    expect(page.messages[1]).toMatchObject({ result: good.result, rollbackStop: 0, unit: 'mm', compileError: { filePath: fileName } });
    expect(server.host.told()).toEqual(['scene a.part.js: compile error, 1 rows']);
    expect(server.host.messages[0].compileError).toEqual(page.messages[1].compileError);
    expect((await server.get('/scene/compile-error')).compileError).toEqual(page.messages[1].compileError);

    const outcome = await server.post('/render', { filePath: fileName, code: cylinder(7) });
    expect(outcome).toEqual({ state: 'rendered', version: 3, absPath: fileName, durationMs: expect.any(Number) });
    await server.settled(page);
    expect(page.told(3)).toEqual(['render 3 start', 'scene a.part.js: 1 rows', 'render 3 end a.part.js']);
    expect(page.messages[4]).not.toHaveProperty('compileError');
    expect(server.host.told(1)).toEqual(['scene a.part.js: 1 rows']);
  });

  it('answers a page how its render went', async () => {
    const server = await RunningServer.start({ files: { 'a.part.js': cylinder(5) } });
    const filePath = server.file('a.part.js');
    expect(await server.post('/render', { filePath, code: BROKEN })).toEqual({
      state: 'compile-error', version: 1, durationMs: expect.any(Number), compileError: expect.objectContaining({ filePath }),
    });
    const failing = `import { cylinder, shell } from 'fluidcad/core';\nimport { face } from 'fluidcad/filters';\ncylinder(5, 10);\nshell(-1, face().circle(999));\n`;
    expect(await server.post('/render', { filePath, code: failing })).toMatchObject({ state: 'build-error', version: 2, absPath: filePath, objectErrors: [{ index: 1 }] });
    expect(await server.post('/render', { filePath, code: cylinder(6), changes: true })).toMatchObject({ state: 'rendered', version: 3, changes: { reused: 0 } });
    expect(await server.post('/render', { filePath: server.file('sizes.params.js'), code: '' })).toMatchObject({ error: expect.stringContaining('is a parameters file') });
  });

  it('rolls back for the host as a render of its own, and for the page without one', async () => {
    const two = `import { cylinder, sphere } from 'fluidcad/core';\ncylinder(5, 10);\nsphere(20);\n`;
    const server = await RunningServer.start({ files: { 'a.part.js': two } });
    const page = await server.connect();
    await open(server, page, 'a.part.js');
    server.send({ type: 'rollback', fileName: server.file('a.part.js'), index: 0 });
    await page.until(isEnd(2));
    await server.settled(page);
    expect(page.told()).toEqual(['render 2 start', 'scene a.part.js: 2 rows', 'render 2 end a.part.js']);
    expect(page.messages[1].rollbackStop).toBe(0);
    expect(server.host.messages).toMatchObject([{ type: 'scene-rendered', rollbackStop: 0 }]);

    expect(await server.post('/rollback', { index: 1 })).toEqual({ success: true, state: 'rendered', objectErrors: [] });
    await server.settled(page);
    expect(page.told(3)).toEqual(['scene a.part.js: 2 rows']);
    expect(server.host.messages).toMatchObject([{ rollbackStop: 0 }, { type: 'scene-rendered', rollbackStop: 1 }]);
    // Nothing was ever rendered of this one: it began, and that is all.
    server.send({ type: 'rollback', fileName: server.file('b.part.js'), index: 0 });
    await server.settled(page);
    expect(page.told(4)).toEqual(['render 3 start']);
  });

  it('renders again with a parameter\'s value, and without it', async () => {
    const code = `import { cylinder, param, part } from 'fluidcad/core';\nexport const pin = part('Pin', () => {\n  cylinder(param('Radius', 5), 10);\n});\n`;
    const server = await RunningServer.start({ files: { 'a.part.js': code } });
    const page = await server.connect();
    await open(server, page, 'a.part.js');
    expect(await server.post('/set-param', { label: 'Radius', value: 8 })).toEqual({ success: true });
    expect(await server.post('/reset-params')).toEqual({ success: true });
    await server.settled(page);
    expect(page.told()).toEqual(['scene a.part.js: 2 rows', 'scene a.part.js: 2 rows']);
    expect(page.messages.map(({ params }) => params.map((param: any) => [param.label, param.currentValue]))).toEqual([[['Radius', 8]], [['Radius', 5]]]);
    expect(server.host.told()).toEqual(['scene a.part.js: 2 rows', 'scene a.part.js: 2 rows']);
  });
});

describe('the running server: renders that overlap', () => {
  it('sends only the newest of a burst of edits from the host', async () => {
    const held = await gate();
    const server = await RunningServer.start({ files: { 'a.part.js': cylinder(5) } });
    const page = await server.connect();
    await open(server, page, 'a.part.js');
    const fileName = server.file('a.part.js');
    server.send({ type: 'live-update', fileName, code: held.hold('one') + cylinder(2) });
    await held.reached('one');
    server.send({ type: 'live-update', fileName, code: held.hold('two') + cylinder(3) });
    server.send({ type: 'live-update', fileName, code: held.hold('three') + cylinder(4) });
    await page.until(isStart(4));
    ['one', 'two', 'three'].forEach((name) => held.release(name));
    await page.until(isEnd(4));
    await server.settled(page);
    expect(page.told()).toEqual(['render 2 start', 'render 3 start', 'render 4 start', 'scene a.part.js: 1 rows', 'render 4 end a.part.js']);
    expect(server.host.told()).toEqual(['scene a.part.js: 1 rows']);
    // Those that waited each evaluated the newest text, and only the last of them was sent.
    expect(held.evaluated).toEqual(['one', 'three', 'three']);
    expect(page.messages[3].result[0].object.radius).toBe(4);
  });

  it('tells the page whose edits were overtaken so', async () => {
    const held = await gate();
    const server = await RunningServer.start({ files: { 'a.part.js': cylinder(5) } });
    const page = await server.connect();
    const filePath = server.file('a.part.js');
    const outcomes: Promise<any>[] = [];
    for (const [version, code] of [[1, held.hold('one') + cylinder(1)], [2, BROKEN], [3, cylinder(3)]] as const) {
      outcomes.push(server.post('/render', { filePath, code }));
      await (version === 1 ? held.reached('one') : page.until(isStart(version)));
    }
    held.release('one');
    expect(await Promise.all(outcomes)).toEqual([
      { state: 'superseded', version: 1, durationMs: expect.any(Number) },
      { state: 'superseded', version: 2, durationMs: expect.any(Number) },
      { state: 'rendered', version: 3, absPath: filePath, durationMs: expect.any(Number) },
    ]);
    await server.settled(page);
    expect(page.told(1)).toEqual(['render 1 start', 'processing-file', 'render 2 start', 'render 3 start', 'scene a.part.js: 1 rows', 'render 3 end a.part.js']);
    expect(server.host.told(2)).toEqual(['scene a.part.js: 1 rows']);
  });

  it('shows only the file switched to while another rendered', async () => {
    const held = await gate();
    const server = await RunningServer.start({ files: { 'a.part.js': held.hold('a') + cylinder(5), 'b.part.js': cylinder(6) } });
    const page = await server.connect();
    server.send({ type: 'process-file', filePath: server.file('a.part.js') });
    await held.reached('a');
    server.send({ type: 'process-file', filePath: server.file('b.part.js') });
    await page.until(isStart(2));
    held.release('a');
    await page.until(isEnd(2));
    await server.settled(page);
    expect(page.told(1)).toEqual([
      'render 1 start', 'processing-file', 'render 2 start', 'processing-file', 'scene b.part.js: 1 rows', 'render 2 end b.part.js',
    ]);
    expect(server.host.told(2)).toEqual(['scene b.part.js: 1 rows']);
  });

  it('empties the scene of a file that is closed, and of no other', async () => {
    const held = await gate();
    const server = await RunningServer.start({ files: { 'a.part.js': cylinder(5), 'b.part.js': held.hold('b') + cylinder(6) } });
    const page = await server.connect();
    await open(server, page, 'a.part.js');
    expect((await server.post('/files/close', { path: 'b.part.js' })).success).toBe(true);
    expect((await server.post('/files/close', { path: 'a.part.js' })).success).toBe(true);
    await server.settled(page);
    expect(page.messages).toEqual([{ type: 'scene-closed', sceneVersion: 2 }]);

    // Closed while it renders: that render says nothing more.
    server.send({ type: 'process-file', filePath: server.file('b.part.js') });
    await held.reached('b');
    expect((await server.post('/files/close', { path: 'b.part.js' })).success).toBe(true);
    held.release('b');
    server.send({ type: 'process-file', filePath: server.file('a.part.js') });
    await page.until(isEnd(5));
    await server.settled(page);
    expect(page.told(1)).toEqual([
      'render 3 start', 'processing-file', 'scene-closed', 'render 5 start', 'processing-file', 'scene a.part.js: 1 rows', 'render 5 end a.part.js',
    ]);
    expect(server.host.told()).toEqual(['scene a.part.js: 1 rows']);
  });

  it('folds an edit of another file into the model on screen when told to keep it', async () => {
    const files = {
      'a.part.js': `import { cylinder } from 'fluidcad/core';\nimport { R } from './size.part.js';\ncylinder(R, 10);\n`,
      'size.part.js': 'export const R = 5;\n',
    };
    const server = await RunningServer.start({ files });
    const page = await server.connect();
    await open(server, page, 'a.part.js');
    server.send({ type: 'live-update', fileName: server.file('size.part.js'), code: 'export const R = 6;\n', keepCurrent: true });
    await page.until(isEnd(2));
    server.send({ type: 'live-update', fileName: server.file('size.part.js'), code: 'export const R = 7;\n' });
    await page.until(isEnd(3));
    expect(page.told()).toEqual([
      'render 2 start', 'scene a.part.js: 1 rows', 'render 2 end a.part.js',
      'render 3 start', 'processing-file', 'scene size.part.js: 0 rows', 'render 3 end size.part.js',
    ]);
  });
});

describe('the running server: its pages', () => {
  it('tells a page that connects while a model renders so, and one that connects later what is on screen', async () => {
    const held = await gate();
    const server = await RunningServer.start({ files: { 'a.part.js': cylinder(5), 'b.part.js': held.hold('b') + cylinder(6) } });
    const first = await server.connect();
    await server.settled(first);
    expect(first.told()).toEqual(['init-complete']);
    await open(server, first, 'a.part.js');
    server.send({ type: 'editor-hello', editor: 'vscode', capabilities: { undoRedo: true } });
    await first.until(({ type }) => type === 'editor-capabilities');
    server.send({ type: 'process-file', filePath: server.file('b.part.js') });
    await held.reached('b');

    const during = await server.connect();
    await server.settled(during);
    expect(during.told()).toEqual(['init-complete', 'scene a.part.js: 1 rows', 'processing-file', 'editor-capabilities']);
    held.release('b');
    await during.until(isEnd(2));
    expect(during.told(4)).toEqual(['scene b.part.js: 1 rows', 'render 2 end b.part.js']);

    const after = await server.connect();
    await server.settled(after);
    expect(after.told()).toEqual(['init-complete', 'scene b.part.js: 1 rows', 'editor-capabilities']);
    expect(after.messages[1]).toEqual(during.messages[4]);
    expect(after.messages[2]).toEqual({ type: 'editor-capabilities', undoRedo: true });
  });

  it('tells two pages the same, and the one that stays goes on hearing', async () => {
    const server = await RunningServer.start({ files: { 'a.part.js': cylinder(5) } });
    const [one, two] = [await server.connect(), await server.connect()];
    server.send({ type: 'process-file', filePath: server.file('a.part.js') });
    await two.until(isEnd(1));
    await server.settled(one, two);
    expect(one.messages).toEqual(two.messages);
    expect(two.told(1)).toEqual(['render 1 start', 'processing-file', 'scene a.part.js: 1 rows', 'render 1 end a.part.js']);
    await two.close();
    await server.post('/render', { filePath: server.file('a.part.js'), code: cylinder(6) });
    await server.settled(one);
    expect(one.told(5)).toEqual(['render 2 start', 'scene a.part.js: 1 rows', 'render 2 end a.part.js']);
    expect(two.messages).toHaveLength(5);
  });

  it('hands an edit to the editor that announced itself: the page, or the host before it', async () => {
    const server = await RunningServer.start({ files: { 'a.part.js': cylinder(5) } });
    const page = await server.connect();
    await open(server, page, 'a.part.js');
    page.send({ type: 'editor-hello', editor: 'monaco', capabilities: { undoRedo: true } });
    await page.until(({ type }) => type === 'editor-capabilities');
    await server.post('/clear-breakpoints');
    expect(await page.until(({ type }) => type === 'host-message')).toEqual({ type: 'host-message', message: { type: 'clear-breakpoints' } });
    expect(server.host.messages).toEqual([]);

    server.send({ type: 'editor-hello', editor: 'neovim', capabilities: { undoRedo: false } });
    expect(await page.until(({ type }) => type === 'editor-capabilities', 2)).toEqual({ type: 'editor-capabilities', undoRedo: false });
    await server.post('/clear-breakpoints');
    expect(await server.host.until(() => true)).toEqual({ type: 'clear-breakpoints' });
    expect(page.messages).toHaveLength(3);
  });
});

describe('the running server: its host\'s other messages', () => {
  it('passes highlights on, answers an export, and says what went wrong', async () => {
    const server = await RunningServer.start({ files: { 'a.part.js': cylinder(5) } });
    const page = await server.connect();
    server.send({ type: 'export-scene', shapeIds: [], options: { format: 'stl' } });
    expect(await server.host.until(({ type }) => type === 'export-complete')).toEqual({ type: 'export-complete', success: false, error: 'No active scene to export.' });
    const scene = await open(server, page, 'a.part.js');
    const [{ shapeId }] = scene.result[0].sceneShapes;

    server.send({ type: 'show-shape-properties', shapeId });
    server.send({ type: 'highlight-shape', shapeId });
    server.send({ type: 'clear-highlight' });
    await page.until(({ type }) => type === 'clear-highlight');
    expect(page.messages).toEqual([{ type: 'show-shape-properties', shapeId }, { type: 'highlight-shape', shapeId }, { type: 'clear-highlight' }]);

    server.send({ type: 'export-scene', shapeIds: [shapeId], options: { format: 'step' } });
    const step = await server.host.until(({ type }) => type === 'export-complete');
    expect(step).toEqual({ type: 'export-complete', success: true, data: expect.any(String), fileName: expect.stringMatching(/\.step$/) });
    expect(Buffer.from(step.data, 'base64').toString('utf8')).toMatch(/^ISO-10303-21;/);
    server.host.messages.length = 0;
    server.send({ type: 'export-scene', shapeIds: [shapeId], options: { format: 'svg', plane: 'nowhere' } });
    expect((await server.host.until(() => true)).error).toMatch(/^SVG draws the model's view on a plane: plane must be one of /);
    server.host.messages.length = 0;
    server.send({ type: 'import-file', projectPath: server.project, fileName: 'bad.step', data: Buffer.from('nothing').toString('base64') });
    expect(await server.host.until(() => true)).toEqual({ type: 'error', message: expect.any(String) });
  });
});

describe('the running server: files that change on disk', () => {
  const files = {
    'a.part.js': `import { cylinder } from 'fluidcad/core';\nimport { R } from './size.js';\nimport { depth } from './sizes.params.js';\ncylinder(R, depth);\n`,
    'size.js': 'export const R = 5;\n',
    'sizes.params.js': `import { param } from 'fluidcad/core';\nexport const depth = param('Depth', 10);\n`,
  };

  it('tells the page of each, and renders the model again for one it is built from', async () => {
    const server = await RunningServer.start({ files });
    const page = await server.connect();
    await open(server, page, 'a.part.js');

    server.write('notes.txt', 'hello');
    expect(await page.until(({ type }) => type === 'file-added')).toEqual({
      type: 'file-added', path: 'notes.txt', absPath: server.file('notes.txt'), kind: 'other', mtimeMs: expect.any(Number),
    });
    server.write('size.js', 'export const R = 6;\n');
    await page.until(isEnd(2));
    fs.rmSync(server.file('notes.txt'));
    await page.until(({ type }) => type === 'file-removed');
    expect(page.told()).toEqual([
      'file-added notes.txt', 'file-changed size.js', 'render 2 start', 'scene a.part.js: 1 rows', 'render 2 end a.part.js', 'file-removed notes.txt',
    ]);
  });

  it('tells the page of the global parameters again when their file changes', async () => {
    const server = await RunningServer.start({ files });
    const page = await server.connect();
    await open(server, page, 'a.part.js');
    server.write('sizes.params.js', files['sizes.params.js'].replace('10', '12'));
    await page.until(isEnd(2));
    const told = await page.until(({ type }) => type === 'global-params');
    expect(told.files[0].params).toMatchObject([{ label: 'Depth', value: 12 }]);
    expect(page.told()[0]).toBe('file-changed sizes.params.js');
  });

  it('knows the host\'s word of a file the page wrote for its own', async () => {
    const server = await RunningServer.start({ files });
    const page = await server.connect();
    await open(server, page, 'a.part.js');
    const code = 'export const other = 1;\n';
    await server.post('/files/write', { path: 'b.part.js', content: code });
    server.send({ type: 'live-update', fileName: server.file('b.part.js'), code });
    await page.until(({ type }) => type === 'file-added');
    await server.settled(page);
    expect(page.told()).toEqual(['file-added b.part.js']);
  });
});
