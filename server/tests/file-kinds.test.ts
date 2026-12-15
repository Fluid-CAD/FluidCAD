import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import http from 'http';
import { FileKinds, type FileKindEntry } from '../src/file-kinds.ts';
import { detectKind, isFeatureFile, isFluidScriptFile, isParamsFile, newFileContent } from '../src/file-kind.ts';
import { classifyFile, describeFile } from '../src/files/file-tree.ts';
import { createFileKindsRouter } from '../src/routes/file-kinds.ts';
import { FileKinds as PageFileKinds } from '../../ui/src/editor/file-kinds.ts';

// The file kinds registry (docs/workspace-panels-plan.md, WP 4.2): the one
// table of suffixes. `file-kind.test.ts` checks, untouched, that the
// functions the server asks of a path answer as they did before the table;
// this checks the table itself, the route that serves it, and that a kind
// registered later (a package's, the HTML view's) reaches the file tree.

/** A document kind as WP H.3 registers it: a suffix that is no `.js`, an alias, a panel. */
const HTML: FileKindEntry = { id: 'html', suffix: '.html', aliases: ['.htm'], role: 'document', title: 'HTML page', panel: 'html-view', subject: 'none' };

const unregister: Array<() => void> = [];

afterEach(() => {
  for (const off of unregister.splice(0)) {
    off();
  }
});

describe('FileKinds', () => {
  it('registers the core kinds: parts (two suffixes), assemblies, params as a document with the Parameters column, features as modules', () => {
    expect(FileKinds.list().map(kind => [kind.id, FileKinds.suffixesOf(kind), kind.role])).toEqual([
      ['part', ['.part.js', '.fluid.js'], 'model'],
      ['assembly', ['.assembly.js'], 'model'],
      ['params', ['.params.js'], 'document'],
      ['feature', ['.feature.js'], 'module'],
    ]);
    const params = FileKinds.byId('params')!;
    expect(params.panel).toBe('parameters');
    expect(params.subject).toBe('none');
    expect(FileKinds.byId('part')!.sceneKind).toBe('part');
    expect(FileKinds.byId('assembly')!.sceneKind).toBe('assembly');
  });

  it('finds a path\'s kind by the suffix it ends in, an alias included, and none for any other file', () => {
    expect(FileKinds.of('/ws/a.part.js')?.id).toBe('part');
    expect(FileKinds.of('C:\\proj\\legacy.fluid.js')?.id).toBe('part');
    expect(FileKinds.of('robot.assembly.js')?.id).toBe('assembly');
    expect(FileKinds.of('project.params.js')?.id).toBe('params');
    expect(FileKinds.of('boss.feature.js')?.id).toBe('feature');
    expect(FileKinds.of('helper.js')).toBeNull();
    expect(FileKinds.of('a.PART.JS')).toBeNull();
    expect(FileKinds.of('')).toBeNull();
  });

  it('the longest suffix wins, whatever order the kinds came in', () => {
    unregister.push(FileKinds.register({ id: 'script', suffix: '.js', role: 'module', title: 'Script' }));
    expect(FileKinds.of('helper.js')?.id).toBe('script');
    expect(FileKinds.of('a.part.js')?.id).toBe('part');
    expect(FileKinds.of('p.params.js')?.id).toBe('params');
    expect(detectKind('a.part.js')).toBe('part');
    expect(isParamsFile('helper.js')).toBe(false);
  });

  it('refuses a kind whose id or suffix another kind holds, naming it, and takes a registered kind out again', () => {
    expect(() => FileKinds.register({ ...HTML, id: 'params' })).toThrow('A file kind "params" is already registered.');
    expect(() => FileKinds.register({ ...HTML, aliases: ['.fluid.js'] }))
      .toThrow('The suffix ".fluid.js" of file kind "html" is already file kind "part"\'s.');
    expect(FileKinds.byId('html')).toBeNull();
    const off = FileKinds.register(HTML);
    expect(FileKinds.of('/ws/report.htm')?.id).toBe('html');
    off();
    off();
    expect(FileKinds.of('/ws/report.htm')).toBeNull();
    expect(FileKinds.list()).toHaveLength(FileKinds.CORE.length);
  });

  it('a registered document kind is no model, starts blank without a template, and is listed as source whatever its extension', () => {
    expect(classifyFile('report.html')).toBe('other');
    unregister.push(FileKinds.register(HTML));
    expect(detectKind('report.html')).toBeNull();
    expect(isFluidScriptFile('report.html')).toBe(false);
    expect(isParamsFile('report.html')).toBe(false);
    expect(isFeatureFile('report.html')).toBe(false);
    expect(newFileContent('report.html')).toBe('');
    expect(classifyFile('report.html')).toBe('source');
    expect(describeFile('old/report.htm')).toEqual({ kind: 'source' });
    // The core kinds are listed as before.
    expect(describeFile('a.part.js')).toEqual({ kind: 'model' });
    expect(describeFile('project.params.js')).toEqual({ kind: 'source', params: true });
    expect(describeFile('standoff.feature.js')).toEqual({ kind: 'source' });
    expect(describeFile('notes.txt')).toEqual({ kind: 'other' });
  });

  it('serves the kinds as plain data: whether a template exists, never the template', () => {
    unregister.push(FileKinds.register(HTML));
    const info = FileKinds.info();
    expect(info.find(kind => kind.id === 'html')).toEqual({ ...HTML, template: false });
    expect(info.find(kind => kind.id === 'params')).toEqual({
      id: 'params', suffix: '.params.js', role: 'document', title: 'Global params', panel: 'parameters', subject: 'none', template: true,
    });
    expect(JSON.parse(JSON.stringify(info))).toEqual(info);
  });

  it('the page\'s editor knows the core kinds as the server serves them, before it has asked', () => {
    expect(PageFileKinds.CORE).toEqual(FileKinds.info());
  });
});

describe('GET /api/file-kinds', () => {
  let server: http.Server;
  let baseUrl: string;

  beforeAll(async () => {
    const app = express();
    app.use('/api', createFileKindsRouter());
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  async function kinds(): Promise<{ status: number; body: any }> {
    const res = await fetch(`${baseUrl}/api/file-kinds`);
    return { status: res.status, body: await res.json() };
  }

  it('answers every kind, in order, as data', async () => {
    const { status, body } = await kinds();
    expect(status).toBe(200);
    expect(body).toEqual({
      kinds: [
        { id: 'part', suffix: '.part.js', aliases: ['.fluid.js'], role: 'model', sceneKind: 'part', title: 'Part', template: true },
        { id: 'assembly', suffix: '.assembly.js', role: 'model', sceneKind: 'assembly', title: 'Assembly', template: true },
        { id: 'params', suffix: '.params.js', role: 'document', title: 'Global params', panel: 'parameters', subject: 'none', template: true },
        { id: 'feature', suffix: '.feature.js', role: 'module', title: 'Feature', template: true },
      ],
    });
  });

  it('lists a kind registered while the server runs', async () => {
    unregister.push(FileKinds.register(HTML));
    const { body } = await kinds();
    expect(body.kinds.map((kind: { id: string }) => kind.id)).toEqual(['part', 'assembly', 'params', 'feature', 'html']);
    expect(body.kinds.at(-1)).toEqual({ ...HTML, template: false });
  });
});
