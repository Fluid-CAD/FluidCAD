import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import express from '../fixtures/express.ts';
import type { AddressInfo } from 'net';
import { FluidCadServer } from '../../src/fluidcad-server/index.ts';
import { LocalSceneHost } from '../../src/host/local-scene-host.ts';
import { PackageProviders } from '../../src/packages/package-providers.ts';
import { WorkspaceCatalog } from '../../src/packages/workspace-catalog.ts';
import { PackageLayout } from '../../src/packages/package-manifest.ts';
import { PackageManifests } from '../../src/packages/package-manifests.ts';
import { createQueryRouter } from '../../src/routes/query.ts';
import { Providers } from '../../../lib/dist/sdk/provider-registry.js';
import { Outputs } from '../../../lib/dist/sdk/output-registry.js';
import { defineProvider } from '../../../lib/dist/sdk/provider.js';
import { defineOutput } from '../../../lib/dist/sdk/output.js';
import { FeatureNamespaces } from '../../../lib/dist/sdk/feature-namespaces.js';
import { PackageProject } from './package-project.ts';

// A package's providers and outputs (workspace-panels-plan WP 5.7a, D20):
// the engine loads them for every package the workspaces are offered from — a
// pin, the newest of each library package the project does not pin, the
// open project's own — whether a model imports the package or not.
// Here the package sits in a temp user library, unpinned, and the model
// never imports it.

const PKG = '@scratch/sheets';

/** A cylinder, built with nothing from any package. */
const MODEL = [
  `import { cylinder } from 'fluidcad/core';`,
  ``,
  `cylinder(10, 20);`,
  ``,
].join('\n');

/** One provider that tells a fact, one output writing from it: what the package's `providers/` folder holds. */
const PROVIDER_MODULE = [
  `import { defineProvider, defineOutput } from 'fluidcad/sdk';`,
  ``,
  `export const sheets = defineProvider({`,
  `  id: 'sheets',`,
  `  compute: ({ scene, unit }) => ({ objects: scene.getAllSceneObjects().length, unit }),`,
  `  fact: (scene) => scene.getAllSceneObjects().length > 0,`,
  `});`,
  ``,
  `export const sheetsCsv = defineOutput({`,
  `  id: 'sheets-csv',`,
  `  title: 'Sheets as CSV',`,
  `  formats: ['csv'],`,
  `  from: sheets,`,
  `  write: (data, _options, _format, { baseName }) => ({`,
  `    files: [{ fileName: baseName + '.csv', data: 'objects\\n' + data.objects + '\\n', mime: 'text/csv' }],`,
  `  }),`,
  `});`,
  ``,
].join('\n');

let project: PackageProject;
let host: LocalSceneHost | null;
let server: FluidCadServer;

/** Write `@scratch/sheets@version` into the temp library: a manifest as pack writes it, its provider module, a workspace waiting on its fact. */
function installInLibrary(version: string, providerModule = PROVIDER_MODULE, extra: Record<string, unknown> = {}): string {
  const dir = project.packageDir(PKG, version);
  const files: Record<string, string> = {
    'index.js': 'export {};\n',
    'fluidcad.json': JSON.stringify({ unit: 'mm' }),
    'providers/sheets.provider.js': providerModule,
    'ui/sheets.html': '<!doctype html><p>Sheets</p>\n',
  };
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), content);
  }
  const manifest = {
    manifestVersion: PackageLayout.MANIFEST_VERSION,
    name: PKG,
    version,
    engine: '0.1.0',
    minEngine: '0.0.46',
    sdkVersion: 1,
    unit: 'mm',
    fileUnits: {},
    contents: [],
    features: [],
    parts: [],
    workspaceApi: 1,
    permissions: ['scene:read'],
    workspaces: [{ id: 'sheets', title: 'Sheets', entry: 'ui/sheets.html', slot: 'split', when: 'sheets' }],
    providers: [{ id: 'sheets', exportName: 'sheets', module: 'providers/sheets.provider.js', fact: true }],
    outputs: [{ id: 'sheets-csv', exportName: 'sheetsCsv', module: 'providers/sheets.provider.js', title: 'Sheets as CSV', formats: ['csv'], from: 'sheets' }],
    ...extra,
    files: [...Object.keys(files), PackageLayout.MANIFEST].filter((file) => file !== PackageLayout.MANIFEST).sort(),
  };
  fs.writeFileSync(path.join(dir, PackageLayout.MANIFEST), JSON.stringify(manifest, null, 2));
  return dir;
}

async function start(): Promise<void> {
  host = new LocalSceneHost();
  server = new FluidCadServer(host);
  await server.init(project.root);
}

function sync(): Promise<boolean> {
  return PackageProviders.sync(project.root, server);
}

async function render(): Promise<{ facts?: string[] }> {
  const data = await server.updateLiveCode(project.at('plain.part.js'), MODEL);
  expect(data).not.toBeNull();
  return data as { facts?: string[] };
}

async function serve(): Promise<string> {
  const app = express();
  app.use('/api', createQueryRouter(server));
  const listener = app.listen(0);
  await new Promise<void>((resolve) => listener.once('listening', () => resolve()));
  closers.push(() => new Promise<void>((resolve) => listener.close(() => resolve())));
  return `http://127.0.0.1:${(listener.address() as AddressInfo).port}/api`;
}

const closers: (() => Promise<void>)[] = [];

async function get(url: string): Promise<{ status: number; body: any }> {
  const response = await fetch(url);
  return { status: response.status, body: await response.json() };
}

/** The workspace catalog's entry for the package's workspace. */
function workspace() {
  return WorkspaceCatalog.of(project.root).workspaces.find((entry) => entry.id === `${PKG}:sheets`);
}

beforeEach(() => {
  project = new PackageProject('fluidcad-package-providers-');
  project.config(null);
  project.write('plain.part.js', MODEL);
  host = null;
});

afterEach(async () => {
  PackageProviders.unloadAll();
  while (closers.length > 0) {
    await closers.pop()!();
  }
  await host?.server.close();
  PackageManifests.forget();
  project.dispose();
  vi.restoreAllMocks();
});

describe('a package\'s providers and outputs, loaded for a project that does not import it', () => {
  it('registers them keyed by the package: the query answers about a model that never imports it, the fact is told, the output listed', async () => {
    installInLibrary('1.0.0');
    await start();
    expect(await sync()).toBe(true);
    expect(PackageProviders.loaded()).toEqual([{ name: PKG, version: '1.0.0' }]);

    const base = await serve();
    const listed = await get(`${base}/query`);
    expect(listed.body.providers).toContain(`${PKG}:sheets`);
    expect(listed.body.packages).toEqual({ [`${PKG}:sheets`]: PKG });

    const rendered = await render();
    expect(rendered.facts).toContain(`${PKG}:sheets`);
    const answered = await get(`${base}/query/${encodeURIComponent(`${PKG}:sheets`)}`);
    expect(answered.status).toBe(200);
    expect(answered.body.value.objects).toBeGreaterThan(0);

    const outputs = server.listOutputs()!;
    expect(outputs.find((output) => output.id === `${PKG}:sheets-csv`)).toMatchObject({
      title: 'Sheets as CSV', formats: ['csv'], from: `${PKG}:sheets`, package: PKG,
    });
    const written = server.runOutput(`${PKG}:sheets-csv`, { format: 'csv' } as any);
    expect(written).toMatchObject({ ok: true, files: [{ fileName: expect.stringMatching(/\.csv$/) }] });

    // The workspace waits on the fact by its key, as the scene tells it.
    expect(workspace()).toMatchObject({ when: `${PKG}:sheets` });
    expect(workspace()).not.toHaveProperty('problem');

    // Nothing changed: a second sync loads nothing again.
    expect(await sync()).toBe(false);
  });

  it('takes all three out when the package leaves the library, and the next version\'s in when it is upgraded', async () => {
    const first = installInLibrary('1.0.0');
    await start();
    await sync();
    const before = Providers.get(`${PKG}:sheets`);
    expect(before).not.toBeNull();

    installInLibrary('1.1.0', PROVIDER_MODULE.replace("'Sheets as CSV'", "'Sheets 1.1'"), {
      outputs: [{ id: 'sheets-csv', exportName: 'sheetsCsv', module: 'providers/sheets.provider.js', title: 'Sheets 1.1', formats: ['csv'], from: 'sheets' }],
    });
    expect(await sync()).toBe(true);
    expect(PackageProviders.loaded()).toEqual([{ name: PKG, version: '1.1.0' }]);
    expect(Providers.get(`${PKG}:sheets`)).not.toBe(before);
    expect(Outputs.get(`${PKG}:sheets-csv`)!.title).toBe('Sheets 1.1');

    fs.rmSync(project.packageDir(PKG, '1.1.0'), { recursive: true, force: true });
    fs.rmSync(first, { recursive: true, force: true });
    expect(await sync()).toBe(true);
    expect(PackageProviders.loaded()).toEqual([]);
    expect(Providers.get(`${PKG}:sheets`)).toBeNull();
    expect(Outputs.get(`${PKG}:sheets-csv`)).toBeNull();
    expect((await render()).facts ?? []).not.toContain(`${PKG}:sheets`);
    const base = await serve();
    expect((await get(`${base}/query/${encodeURIComponent(`${PKG}:sheets`)}`)).status).toBe(404);
  });

  it('registers an output that takes input and writes from no provider, and runs it with the input a request hands it', async () => {
    const cutList = [
      ``,
      `export const cutList = defineOutput({`,
      `  id: 'cut-list',`,
      `  title: 'Cut list',`,
      `  formats: ['csv'],`,
      `  input: true,`,
      `  write: (data, _options, _format, { baseName, input }) => ({`,
      `    files: [{ fileName: baseName + '-cuts.csv', data: (data === undefined ? '' : 'data!') + input.rows.join('\\n'), mime: 'text/csv' }],`,
      `  }),`,
      `});`,
      ``,
    ].join('\n');
    installInLibrary('1.0.0', PROVIDER_MODULE + cutList, {
      outputs: [
        { id: 'sheets-csv', exportName: 'sheetsCsv', module: 'providers/sheets.provider.js', title: 'Sheets as CSV', formats: ['csv'], from: 'sheets' },
        { id: 'cut-list', exportName: 'cutList', module: 'providers/sheets.provider.js', title: 'Cut list', formats: ['csv'], input: true },
      ],
    });
    await start();
    expect(await sync()).toBe(true);
    expect(PackageProviders.problemOf(PKG, '1.0.0')).toBeNull();
    const listed = server.listOutputs()!.find((output) => output.id === `${PKG}:cut-list`);
    expect(listed).toEqual({ id: `${PKG}:cut-list`, title: 'Cut list', formats: ['csv'], input: true, options: {}, scenes: ['part', 'assembly'], package: PKG });

    await render();
    const written = server.runOutput(`${PKG}:cut-list`, { format: 'csv', input: { rows: ['Shelf,600', 'Leg,720'] } });
    expect(written).toMatchObject({ ok: true, files: [{ fileName: 'plain-cuts.csv', data: 'Shelf,600\nLeg,720', mime: 'text/csv' }] });
    // The package's other output takes none.
    expect(server.runOutput(`${PKG}:sheets-csv`, { format: 'csv', input: { rows: [] } })).toMatchObject({ ok: false, status: 400 });
  });

  it('keeps a module that throws from failing a render: it registers nothing, is logged with its package and file, and closes the package\'s workspaces', async () => {
    installInLibrary('1.0.0', `import { defineProvider } from 'fluidcad/sdk';\nthrow new Error('no sheets today');\n`);
    await start();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await sync()).toBe(true);
    expect(warn.mock.calls.map((call) => String(call[0]))).toContainEqual(
      expect.stringContaining(`${PKG} 1.0.0: providers/sheets.provider.js could not be loaded: no sheets today`),
    );
    expect(Providers.get(`${PKG}:sheets`)).toBeNull();
    expect(Outputs.get(`${PKG}:sheets-csv`)).toBeNull();

    const rendered = await render();
    expect(rendered.facts).not.toContain(`${PKG}:sheets`);
    expect(workspace()!.problem).toBe(
      `${PKG} 1.0.0 could not load providers/sheets.provider.js: no sheets today. Its workspaces stay closed until it loads; its features and parts still work.`,
    );
  });

  it('refuses a provider of another package than the one whose module exports it, and an output whose provider no module exports', async () => {
    installInLibrary('1.0.0');
    project.config(null);
    // An engine that hands back what a module's evaluation made: here a
    // provider another package's module defined, re-exported, and an output
    // writing from a provider nothing exports.
    const previous = FeatureNamespaces.use(() => '@other/kit');
    const theirs = defineProvider({ id: 'stock', compute: () => 1 });
    FeatureNamespaces.use(previous);
    const hidden = defineProvider({ id: 'hidden', compute: () => 1 });
    const orphan = defineOutput({ id: 'orphan', title: 'Orphan', formats: ['txt'], from: hidden, write: () => ({ files: [] }) });
    const mine = defineProvider({ id: 'sheets', compute: () => 2 });
    const engine = {
      loadProviderModules: async (files: readonly string[]) => files.map((file) => ({
        file,
        providers: [{ exportName: 'stock', provider: theirs }, { exportName: 'sheets', provider: mine }],
        outputs: [{ exportName: 'orphan', output: orphan }],
        deps: [file],
      })),
    };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await PackageProviders.sync(project.root, engine)).toBe(true);
    expect(Providers.get('@other/kit:stock')).toBeNull();
    expect(Providers.get(`${PKG}:stock`)).toBeNull();
    expect(Providers.get(`${PKG}:sheets`)).toBe(mine);
    expect(Outputs.get(`${PKG}:orphan`)).toBeNull();
    const logged = warn.mock.calls.map((call) => String(call[0]));
    expect(logged).toContainEqual(expect.stringContaining('its provider \'stock\' can\'t be registered: Provider "@other/kit:stock" belongs to @other/kit, not to @scratch/sheets.'));
    expect(logged).toContainEqual(`FluidCAD: ${PKG} 1.0.0: providers/sheets.provider.js is not fully used: its output 'orphan' writes from the provider 'hidden', which no provider module of ${PKG} exports.`);
    // The first problem closes its workspaces.
    expect(PackageProviders.problemOf(PKG, '1.0.0')).toBe(`${PKG} 1.0.0 could not use providers/sheets.provider.js: its provider 'stock' can't be registered: `
      + `Provider "@other/kit:stock" belongs to @other/kit, not to ${PKG}. Its workspaces stay closed until it loads; its features and parts still work.`);
    expect(PackageProviders.problemOf(PKG, '0.9.0')).toBeNull();
  });

  it('loads the open project\'s own package from its providers/ folder, keyed by its name, and again when a module changes', async () => {
    project.config(null, { package: { name: '@scratch/own', version: '0.1.0' } });
    project.write('providers/own.provider.js', PROVIDER_MODULE);
    await start();
    expect(await sync()).toBe(true);
    expect(PackageProviders.loaded()).toEqual([{ name: '@scratch/own', version: null }]);
    const first = Providers.get('@scratch/own:sheets');
    expect(first).not.toBeNull();
    expect(Outputs.get('@scratch/own:sheets-csv')!.snapshot()).toMatchObject({ from: '@scratch/own:sheets', package: '@scratch/own' });
    expect((await render()).facts).toContain('@scratch/own:sheets');

    expect(PackageProviders.noteFileChange(project.at('model.part.js'))).toBe(false);
    project.write('providers/own.provider.js', PROVIDER_MODULE.replace("'Sheets as CSV'", "'Own sheets'"));
    expect(PackageProviders.noteFileChange(project.at('providers/own.provider.js'))).toBe(true);
    expect(await sync()).toBe(true);
    expect(Providers.get('@scratch/own:sheets')).not.toBe(first);
    expect(Outputs.get('@scratch/own:sheets-csv')!.title).toBe('Own sheets');
  });

  it('loads nothing before the engine is up, and again once it is', async () => {
    installInLibrary('1.0.0');
    host = new LocalSceneHost();
    server = new FluidCadServer(host);
    expect(await sync()).toBe(false);
    expect(Providers.get(`${PKG}:sheets`)).toBeNull();
    await server.init(project.root);
    expect(await sync()).toBe(true);
    expect(Providers.get(`${PKG}:sheets`)).not.toBeNull();
  });
});
