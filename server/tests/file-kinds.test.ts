import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import express from './fixtures/express.ts';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { FileKinds, type FileKindEntry } from '../src/file-kinds.ts';
import { detectKind, isFeatureFile, isFluidScriptFile, isParamsFile, newFileContent } from '../src/file-kind.ts';
import { classifyFile, describeFile } from '../src/files/file-tree.ts';
import { createFileKindsRouter } from '../src/routes/file-kinds.ts';
import { PackageFileKinds } from '../src/packages/package-file-kinds.ts';
import { PackageContributions } from '../src/packages/package-contributions.ts';
import { PackageManifests } from '../src/packages/package-manifests.ts';
import { readProjectConfig } from '../src/project-config.ts';
import { FileKinds as PageFileKinds } from '../../ui/src/editor/file-kinds.ts';
import { PACKAGE_FIXTURES, PackageProject } from './packages/package-project.ts';

// The file kinds registry (docs/workspace-panels-plan.md, WP 4.2): the one
// table of suffixes. `file-kind.test.ts` checks, untouched, that the
// functions the server asks of a path answer as they did before the table;
// this checks the table itself, the route that serves it, and that a kind
// registered later (a package's) reaches the file tree.

/** A document kind as a package might register one: a suffix that is no `.js`, an alias, a workspace. */
const NEST: FileKindEntry = { id: 'nest', suffix: '.nest.json', aliases: ['.nest.jsonc'], role: 'document', title: 'Nesting job', workspace: 'nest', subject: 'none' };

const unregister: Array<() => void> = [];

afterEach(() => {
  for (const off of unregister.splice(0)) {
    off();
  }
});

describe('FileKinds', () => {
  it('registers the core kinds: parts (two suffixes), assemblies, drawings, params as a document with the Parameters column, features as modules, HTML pages as a document with the Page workspace', () => {
    expect(FileKinds.list().map(kind => [kind.id, FileKinds.suffixesOf(kind), kind.role])).toEqual([
      ['part', ['.part.js', '.fluid.js'], 'model'],
      ['assembly', ['.assembly.js'], 'model'],
      ['drawing', ['.drawing.js'], 'model'],
      ['params', ['.params.js'], 'document'],
      ['feature', ['.feature.js'], 'module'],
      ['html', ['.html', '.htm'], 'document'],
    ]);
    const params = FileKinds.byId('params')!;
    expect(params.workspace).toBe('parameters');
    expect(params.subject).toBe('none');
    expect(FileKinds.byId('part')!.sceneKind).toBe('part');
    expect(FileKinds.byId('assembly')!.sceneKind).toBe('assembly');
  });

  it('a .drawing.js file is a drawing: a model that renders as a drawing scene, shown in the sheet workspace, whose suffix no other kind takes', () => {
    const drawing = FileKinds.byId('drawing')!;
    expect({ ...drawing, template: undefined }).toEqual({
      id: 'drawing', suffix: '.drawing.js', role: 'model', sceneKind: 'drawing', title: 'Drawing', workspace: 'sheet', template: undefined,
    });
    expect(FileKinds.of('/ws/bracket.drawing.js')).toBe(drawing);
    expect(FileKinds.of('bracket.DRAWING.js')).toBeNull();
    expect(FileKinds.of('bracket.drawing.json')).toBeNull();
    expect(detectKind('/ws/sub/bracket.drawing.js')).toBe('drawing');
    expect(isFluidScriptFile('bracket.drawing.js')).toBe(true);
    expect(isParamsFile('bracket.drawing.js')).toBe(false);
    expect(isFeatureFile('bracket.drawing.js')).toBe(false);
    // A model, so it opens no page of its own and the tree lists it as one.
    expect(FileKinds.opensPage(drawing)).toBe(false);
    expect(classifyFile('bracket.drawing.js')).toBe('model');
    expect(describeFile('drawings/bracket.drawing.js')).toEqual({ kind: 'model' });
    expect(FileKinds.info().find(kind => kind.id === 'drawing')).toEqual({
      id: 'drawing', suffix: '.drawing.js', role: 'model', sceneKind: 'drawing', title: 'Drawing', workspace: 'sheet', template: true,
    });
    // Being core reserves the suffix.
    expect(() => FileKinds.register({ ...NEST, suffix: '.drawing.js', aliases: [] }))
      .toThrow('The suffix ".drawing.js" of file kind "nest" is already file kind "drawing"\'s.');
    expect(PackageContributions.coreKindOf('.drawing.js')).toEqual({ id: 'drawing', title: 'Drawing' });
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

  it('an .html or .htm file is an HTML page: a document that opens the Page workspace, about no model, listed as source and started blank', () => {
    const html = FileKinds.byId('html')!;
    expect(html).toEqual({ id: 'html', suffix: '.html', aliases: ['.htm'], role: 'document', title: 'HTML page', workspace: 'html-page', subject: 'none' });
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
      id: 'html', suffix: '.html', aliases: ['.htm'], role: 'document', title: 'HTML page', workspace: 'html-page', subject: 'none', template: false,
    });
    expect(info.find(kind => kind.id === 'params')).toEqual({
      id: 'params', suffix: '.params.js', role: 'document', title: 'Global params', workspace: 'parameters', subject: 'none', template: true,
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
        { id: 'drawing', suffix: '.drawing.js', role: 'model', sceneKind: 'drawing', title: 'Drawing', workspace: 'sheet', template: true },
        { id: 'params', suffix: '.params.js', role: 'document', title: 'Global params', workspace: 'parameters', subject: 'none', template: true },
        { id: 'feature', suffix: '.feature.js', role: 'module', title: 'Feature', template: true },
        { id: 'html', suffix: '.html', aliases: ['.htm'], role: 'document', title: 'HTML page', workspace: 'html-page', subject: 'none', template: false },
      ],
    });
  });

  it('lists a kind registered while the server runs', async () => {
    unregister.push(FileKinds.register(NEST));
    const { body } = await kinds();
    expect(body.kinds.map((kind: { id: string }) => kind.id)).toEqual(['part', 'assembly', 'drawing', 'params', 'feature', 'html', 'nest']);
    expect(body.kinds.at(-1)).toEqual({ ...NEST, template: false });
  });
});

// The kinds of document the project's packages declare (WP 4.3):
// `PackageFileKinds.sync` makes the registry hold those of the packages the
// workspace catalog lists, in its order. The packages are the `@acme/kit`
// fixture with a workspace and a document written into its manifest, and a
// copy of it under another name, in a temp library.

const JOB_TEMPLATE = '{\n  "model": "",\n  "sheets": []\n}\n';

/** Give an installed copy a split workspace, a data document opened beside its model, and the template. */
function addJob(dir: string, edit: (manifest: Record<string, any>) => void = () => {}): void {
  const files: Record<string, string> = {
    'ui/sheets.html': '<!doctype html>\n<title>Sheets</title>\n',
    'ui/templates/job.json': JOB_TEMPLATE,
  };
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), content);
  }
  const file = path.join(dir, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  manifest.workspaces = [{ id: 'sheets', title: 'Cut sheets', entry: 'ui/sheets.html', slot: 'split' }];
  manifest.documents = [{ id: 'job', suffix: '.job.json', title: 'Nesting job', workspace: 'sheets', subject: 'field', template: 'ui/templates/job.json' }];
  manifest.files = [...manifest.files, ...Object.keys(files)].sort();
  edit(manifest);
  fs.writeFileSync(file, JSON.stringify(manifest, null, 2) + '\n');
}

describe('PackageFileKinds.sync: the kinds of document of the project\'s packages', () => {
  let project: PackageProject;

  beforeEach(() => {
    project = new PackageProject('fluidcad-package-file-kinds-');
    PackageManifests.forget();
  });

  afterEach(() => {
    PackageFileKinds.clear();
    project.dispose();
  });

  /** Install `@acme/kit` 0.1.0 with the job document into the project's own copy and pin it. */
  async function pinKit(edit?: (manifest: Record<string, any>) => void): Promise<void> {
    const installed = await project.install('@acme/kit', '0.1.0', { target: 'project', edit: (dir) => addJob(dir, edit) });
    project.config({ '@acme/kit': { version: '0.1.0', integrity: installed.integrity } });
  }

  /** Put a copy of the kit, named `name`, with the job document, in the library. */
  function libraryCopy(name: string, edit?: (manifest: Record<string, any>) => void): void {
    const dir = project.packageDir(name, '0.1.0');
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    fs.cpSync(path.join(PACKAGE_FIXTURES, '@acme', 'kit', '0.1.0'), dir, { recursive: true });
    addJob(dir, (manifest) => {
      manifest.name = name;
      edit?.(manifest);
    });
  }

  it('registers a pinned package\'s kind, keyed by the package, its workspace keyed the same way, and takes it out when the pin goes', async () => {
    await pinKit();
    expect(PackageFileKinds.sync(project.root)).toBe(true);
    const kind = FileKinds.of(project.at('cuts/plate.job.json'));
    expect(kind).toMatchObject({ id: '@acme/kit:job', suffix: '.job.json', role: 'document', title: 'Nesting job', workspace: '@acme/kit:sheets', subject: 'field' });
    expect(typeof kind?.template).toBe('function');
    expect(newFileContent('cuts/plate.job.json')).toBe(JOB_TEMPLATE);
    expect(describeFile('cuts/plate.job.json')).toEqual({ kind: 'source' });
    expect(PackageFileKinds.refused()).toEqual([]);
    // Nothing new: nothing changes.
    expect(PackageFileKinds.sync(project.root)).toBe(false);

    project.config(null);
    expect(PackageFileKinds.sync(project.root)).toBe(true);
    expect(FileKinds.of('plate.job.json')).toBeNull();
    expect(newFileContent('cuts/plate.job.json')).toBe('');
    expect(FileKinds.list()).toHaveLength(FileKinds.CORE.length);
  });

  it('leaves the core kinds as they are, before, with and after a package\'s kinds', async () => {
    const before = FileKinds.info().filter((kind) => FileKinds.CORE.some((core) => core.id === kind.id));
    await pinKit();
    PackageFileKinds.sync(project.root);
    expect(FileKinds.info().slice(0, FileKinds.CORE.length)).toEqual(before);
    expect(PageFileKinds.CORE).toEqual(before);
    PackageFileKinds.clear();
    expect(FileKinds.info()).toEqual(before);
  });

  it('takes out a library package\'s kind when the package is removed, and changes a kind its package changes', async () => {
    libraryCopy('@acme/nest');
    PackageFileKinds.sync(project.root);
    expect(FileKinds.of('a.job.json')?.id).toBe('@acme/nest:job');
    // The package installed again with the kind renamed: the registry follows.
    const dir = project.packageDir('@acme/nest', '0.1.0');
    fs.rmSync(dir, { recursive: true });
    PackageManifests.forget();
    libraryCopy('@acme/nest', (manifest) => { manifest.documents[0].title = 'Nest'; });
    expect(PackageFileKinds.sync(project.root)).toBe(true);
    expect(FileKinds.of('a.job.json')?.title).toBe('Nest');
    fs.rmSync(dir, { recursive: true });
    PackageManifests.forget();
    expect(PackageFileKinds.sync(project.root)).toBe(true);
    expect(FileKinds.of('a.job.json')).toBeNull();
  });

  it('a suffix the first package in the catalog\'s order opens is not registered for a later one, which is listed as refused naming the holder, and nothing throws', async () => {
    await pinKit();
    libraryCopy('@bea/nest');
    expect(() => PackageFileKinds.sync(project.root)).not.toThrow();
    expect(FileKinds.of('a.job.json')?.id).toBe('@acme/kit:job');
    expect(PackageFileKinds.refused()).toEqual([{
      id: '@bea/nest:job', suffix: '.job.json', title: 'Nesting job', package: '@bea/nest',
      reason: '@bea/nest\'s Nesting job files (.job.json) are not opened by its workspace: @acme/kit opens .job.json files.',
    }]);
    // The holder goes: the later package's kind takes the suffix.
    project.config(null);
    PackageFileKinds.sync(project.root);
    expect(FileKinds.of('a.job.json')?.id).toBe('@bea/nest:job');
    expect(PackageFileKinds.refused()).toEqual([]);
  });

  it('the project\'s own package keeps a suffix a package only in the library declares too, and a pin keeps it from the project\'s own', async () => {
    project.write('fluidcad.json', JSON.stringify({
      unit: 'mm',
      package: {
        name: '@me/own', version: '0.1.0',
        workspaces: [{ id: 'jobs', title: 'Jobs', entry: 'ui/jobs.html', slot: 'split' }],
        documents: [{ id: 'job', suffix: '.job.json', title: 'Job', workspace: 'jobs', subject: 'field' }],
      },
    }));
    libraryCopy('@bea/nest');
    PackageFileKinds.sync(project.root);
    expect(FileKinds.of('a.job.json')?.id).toBe('@me/own:job');
    expect(PackageFileKinds.refused()).toEqual([{
      id: '@bea/nest:job', suffix: '.job.json', title: 'Nesting job', package: '@bea/nest',
      reason: '@bea/nest\'s Nesting job files (.job.json) are not opened by its workspace: @me/own opens .job.json files.',
    }]);

    // A package the project pins comes before the project's own.
    const installed = await project.install('@acme/kit', '0.1.0', { target: 'project', edit: (dir) => addJob(dir) });
    const config = JSON.parse(fs.readFileSync(project.at('fluidcad.json'), 'utf8'));
    config.dependencies = { '@acme/kit': { version: '0.1.0', integrity: installed.integrity } };
    project.write('fluidcad.json', JSON.stringify(config));
    PackageFileKinds.sync(project.root);
    expect(FileKinds.of('a.job.json')?.id).toBe('@acme/kit:job');
    expect(PackageFileKinds.refused().map((refusal) => refusal.id)).toEqual(['@me/own:job', '@bea/nest:job']);
  });

  it('never takes FluidCAD\'s own suffix, and refuses a kind whose package can\'t be used here', async () => {
    // A project's own block that takes a core suffix is refused whole, as fluidcad.json's problem.
    project.write('fluidcad.json', JSON.stringify({
      unit: 'mm',
      package: {
        name: '@me/own', version: '0.1.0',
        workspaces: [{ id: 'params', title: 'Params', entry: 'ui/params.html', slot: 'full' }],
        documents: [{ id: 'params', suffix: '.params.js', title: 'Params', workspace: 'params' }],
      },
    }));
    PackageFileKinds.sync(project.root);
    expect(FileKinds.of('a.params.js')?.id).toBe('params');
    expect(FileKinds.list()).toHaveLength(FileKinds.CORE.length);
    expect(readProjectConfig(project.root).problems?.package)
      .toContain('whose document "params" has the "suffix" ".params.js", which is FluidCAD\'s own file kind "params" (Global params)');
    // An installed manifest that takes one (put in the library by hand: install refuses it) is read without that document.
    libraryCopy('@bea/nest', (manifest) => { manifest.documents[0].suffix = '.part.js'; });
    PackageFileKinds.sync(project.root);
    expect(FileKinds.of('a.part.js')?.id).toBe('part');
    expect(FileKinds.list()).toHaveLength(FileKinds.CORE.length);

    // Pinned with another tree hash than its files have: its workspace can't open, so neither does its kind.
    await pinKit();
    project.config({ '@acme/kit': { version: '0.1.0', integrity: 'sha256-' + 'A'.repeat(43) + '=' } });
    PackageFileKinds.sync(project.root);
    expect(FileKinds.of('a.job.json')).toBeNull();
    expect(PackageFileKinds.refused().map((refusal) => refusal.id)).toEqual(['@acme/kit:job']);
    expect(PackageFileKinds.refused()[0].reason).toMatch(/^@acme\/kit's Nesting job files \(\.job\.json\) are not opened by its workspace: /);
  });

  it('reads a template only from inside the package\'s ui/', async () => {
    await pinKit((manifest) => { manifest.documents[0].template = 'ui/templates/job.json'; });
    const dir = project.packageDir('@acme/kit', '0.1.0', 'project');
    PackageFileKinds.sync(project.root);
    expect(newFileContent('a.job.json')).toBe(JOB_TEMPLATE);
    // The template swapped for a link out of ui/: the kind starts blank.
    const template = path.join(dir, 'ui', 'templates', 'job.json');
    fs.chmodSync(path.dirname(template), 0o755);
    fs.rmSync(template);
    fs.writeFileSync(path.join(project.scratch, 'secret.json'), '{"secret": true}');
    fs.symlinkSync(path.join(project.scratch, 'secret.json'), template);
    expect(newFileContent('a.job.json')).toBe('');
  });
});

describe('GET /api/file-kinds with the packages\' kinds', () => {
  let project: PackageProject;
  let server: http.Server;
  let baseUrl: string;

  beforeEach(async () => {
    project = new PackageProject('fluidcad-file-kinds-route-');
    PackageManifests.forget();
    const app = express();
    app.use('/api', createFileKindsRouter({ sync: () => PackageFileKinds.sync(project.root), refused: () => PackageFileKinds.refused() }));
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    PackageFileKinds.clear();
    project.dispose();
  });

  it('reads the packages again on every ask: a pin written since is listed, with template: true, and the refused kinds with why', async () => {
    const empty = await (await fetch(`${baseUrl}/api/file-kinds`)).json();
    expect(empty).toEqual({ kinds: FileKinds.info() });
    const installed = await project.install('@acme/kit', '0.1.0', { target: 'project', edit: (dir) => addJob(dir) });
    project.config({ '@acme/kit': { version: '0.1.0', integrity: installed.integrity } });
    const dir = project.packageDir('@bea/nest', '0.1.0');
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    fs.cpSync(path.join(PACKAGE_FIXTURES, '@acme', 'kit', '0.1.0'), dir, { recursive: true });
    addJob(dir, (manifest) => { manifest.name = '@bea/nest'; });

    const body = await (await fetch(`${baseUrl}/api/file-kinds`)).json();
    expect(body.kinds.at(-1)).toEqual({
      id: '@acme/kit:job', suffix: '.job.json', role: 'document', title: 'Nesting job', workspace: '@acme/kit:sheets', subject: 'field', template: true,
    });
    expect(body.kinds.slice(0, FileKinds.CORE.length)).toEqual(PageFileKinds.CORE);
    expect(body.refused).toEqual([expect.objectContaining({ id: '@bea/nest:job', package: '@bea/nest' })]);
  });
});
