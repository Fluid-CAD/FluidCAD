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
// registered later (a package's) reaches the file tree.

/** A document kind as a package might register one: a suffix that is no `.js`, an alias, a panel. */
const NEST: FileKindEntry = { id: 'nest', suffix: '.nest.json', aliases: ['.nest.jsonc'], role: 'document', title: 'Nesting job', panel: 'nest', subject: 'none' };

const unregister: Array<() => void> = [];

afterEach(() => {
  for (const off of unregister.splice(0)) {
    off();
  }
});

describe('FileKinds', () => {
  it('registers the core kinds: parts (two suffixes), assemblies, params as a document with the Parameters column, features as modules, HTML pages as a document with the Page panel', () => {
    expect(FileKinds.list().map(kind => [kind.id, FileKinds.suffixesOf(kind), kind.role])).toEqual([
      ['part', ['.part.js', '.fluid.js'], 'model'],
      ['assembly', ['.assembly.js'], 'model'],
      ['params', ['.params.js'], 'document'],
      ['feature', ['.feature.js'], 'module'],
      ['html', ['.html', '.htm'], 'document'],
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
    expect(() => FileKinds.register({ ...NEST, id: 'params' })).toThrow('A file kind "params" is already registered.');
    expect(() => FileKinds.register({ ...NEST, aliases: ['.fluid.js'] }))
      .toThrow('The suffix ".fluid.js" of file kind "nest" is already file kind "part"\'s.');
    // A core document kind's suffix, its alias too, is no package's to take.
    expect(() => FileKinds.register({ ...NEST, suffix: '.html', aliases: [] }))
      .toThrow('The suffix ".html" of file kind "nest" is already file kind "html"\'s.');
    expect(() => FileKinds.register({ ...NEST, aliases: ['.htm'] }))
      .toThrow('The suffix ".htm" of file kind "nest" is already file kind "html"\'s.');
    expect(FileKinds.byId('nest')).toBeNull();
    const off = FileKinds.register(NEST);
    expect(FileKinds.of('/ws/sheet.nest.jsonc')?.id).toBe('nest');
    off();
    off();
    expect(FileKinds.of('/ws/sheet.nest.jsonc')).toBeNull();
    expect(FileKinds.list()).toHaveLength(FileKinds.CORE.length);
  });

  it('a registered document kind is no model, starts blank without a template, and is listed as source whatever its extension', () => {
    expect(classifyFile('sheet.nest.json')).toBe('source');
    expect(classifyFile('sheet.nest.jsonc')).toBe('other');
    unregister.push(FileKinds.register(NEST));
    expect(detectKind('sheet.nest.json')).toBeNull();
    expect(isFluidScriptFile('sheet.nest.json')).toBe(false);
    expect(isParamsFile('sheet.nest.json')).toBe(false);
    expect(isFeatureFile('sheet.nest.json')).toBe(false);
    expect(newFileContent('sheet.nest.json')).toBe('');
    expect(classifyFile('sheet.nest.jsonc')).toBe('source');
    expect(describeFile('old/sheet.nest.jsonc')).toEqual({ kind: 'source' });
    // The core kinds are listed as before.
    expect(describeFile('a.part.js')).toEqual({ kind: 'model' });
    expect(describeFile('project.params.js')).toEqual({ kind: 'source', params: true });
    expect(describeFile('standoff.feature.js')).toEqual({ kind: 'source' });
    expect(describeFile('notes.txt')).toEqual({ kind: 'other' });
  });

  it('an .html or .htm file is an HTML page: a document that opens the Page panel, about no model, listed as source and started blank', () => {
    const html = FileKinds.byId('html')!;
    expect(html).toEqual({ id: 'html', suffix: '.html', aliases: ['.htm'], role: 'document', title: 'HTML page', panel: 'html-page', subject: 'none' });
    expect(FileKinds.of('/ws/reports/sweep.html')).toBe(html);
    expect(FileKinds.of('C:\\proj\\old.htm')).toBe(html);
    // Matched by case, as every kind is, and by what the name ends in.
    expect(FileKinds.of('REPORT.HTML')).toBeNull();
    expect(FileKinds.of('report.Htm')).toBeNull();
    expect(FileKinds.of('report.html.bak')).toBeNull();
    expect(FileKinds.of('report.xhtml')).toBeNull();
    expect(detectKind('report.html')).toBeNull();
    expect(isFluidScriptFile('report.html')).toBe(false);
    expect(isParamsFile('report.html')).toBe(false);
    expect(isFeatureFile('report.html')).toBe(false);
    expect(newFileContent('report.html')).toBe('');
    expect(newFileContent('old.htm')).toBe('');
    expect(classifyFile('report.html')).toBe('source');
    expect(describeFile('reports/old.htm')).toEqual({ kind: 'source' });
    expect(describeFile('REPORT.HTML')).toEqual({ kind: 'other' });
  });

  it('serves the kinds as plain data: whether a template exists, never the template', () => {
    unregister.push(FileKinds.register(NEST));
    const info = FileKinds.info();
    expect(info.find(kind => kind.id === 'nest')).toEqual({ ...NEST, template: false });
    expect(info.find(kind => kind.id === 'html')).toEqual({
      id: 'html', suffix: '.html', aliases: ['.htm'], role: 'document', title: 'HTML page', panel: 'html-page', subject: 'none', template: false,
    });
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
        { id: 'html', suffix: '.html', aliases: ['.htm'], role: 'document', title: 'HTML page', panel: 'html-page', subject: 'none', template: false },
      ],
    });
  });

  it('lists a kind registered while the server runs', async () => {
    unregister.push(FileKinds.register(NEST));
    const { body } = await kinds();
    expect(body.kinds.map((kind: { id: string }) => kind.id)).toEqual(['part', 'assembly', 'params', 'feature', 'html', 'nest']);
    expect(body.kinds.at(-1)).toEqual({ ...NEST, template: false });
  });
});
