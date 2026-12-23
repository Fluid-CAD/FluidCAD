import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import express from '../fixtures/express.ts';
import type { AddressInfo } from 'net';
import { packPackage, type PackPackageResult } from '../../src/packages/package-builder.ts';
import { PackageManifests } from '../../src/packages/package-manifests.ts';
import { PackageProviders } from '../../src/packages/package-providers.ts';
import { TreeHash } from '../../src/packages/tree-hash.ts';
import { FluidCadServer } from '../../src/fluidcad-server/index.ts';
import { LocalSceneHost } from '../../src/host/local-scene-host.ts';
import { createQueryRouter } from '../../src/routes/query.ts';
import { normalizePath } from '../../src/normalize-path.ts';
import { Providers } from '../../../lib/dist/sdk/provider-registry.js';
import { Outputs } from '../../../lib/dist/sdk/output-registry.js';
import { defineProvider } from '../../../lib/dist/sdk/provider.js';
import { PackageProject } from './package-project.ts';

// The second user of the provider API (workspace-panels-plan WP 5.7b, step
// 1): fixtures/parts-summary-project, a package whose only module is a
// provider and an output written against the public entries alone
// (fluidcad/sdk, fluidcad/sdk/kernel, fluidcad/units). It is packed with
// the repository's engine, installed and pinned in a project whose model
// imports nothing from it, and asked about that model the ways a user and
// a workspace ask: the query route, the scene's facts, the output. The custom
// features docs show this very module.

const FIXTURE = path.resolve(__dirname, '../fixtures/parts-summary-project');
const MODULE = 'providers/parts-summary.provider.js';
const DOCS_EXAMPLE = path.resolve(__dirname, '../../../website/docs/custom-features/_examples/parts-summary.provider.js');
const ENGINE_VERSION = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../package.json'), 'utf8')).version as string;

const PKG = '@acme/parts-summary';
const PROVIDER = `${PKG}:parts`;
const OUTPUT = `${PKG}:parts-table`;

/** The parts the package is asked about: the project's own test model, in the project using the package. */
const MODEL = fs.readFileSync(path.join(FIXTURE, 'bench.part.js'), 'utf8');

/** What `parts` answers about that model, in mm. */
const PLATE = { name: 'Plate', count: 1, solids: 1, min: [0, 0, 0], max: [40, 20, 5], size: [40, 20, 5] };
const PIN = { name: 'Pin', count: 1, solids: 1, min: [-3, -3, 0], max: [3, 3, 12], size: [6, 6, 12] };

/** An assembly of that model's parts: two plates and a pin. */
const RIG = [
  `import { assembly, insert } from 'fluidcad/core';`,
  `import { plate, pin } from './plates.part.js';`,
  ``,
  `export const rig = assembly('Rig', () => {`,
  `  insert(plate).grounded();`,
  `  insert(plate).translate(0, 30, 0).name('second plate');`,
  `  insert(pin).translate(60, 0, 0);`,
  `});`,
  ``,
].join('\n');

let scratch: string;
let packed: PackPackageResult;

async function quietly<T>(fn: () => Promise<T>): Promise<T> {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    return await fn();
  } finally {
    log.mockRestore();
    warn.mockRestore();
  }
}

beforeAll(async () => {
  scratch = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'fluidcad-parts-summary-'));
  const ws = path.join(scratch, 'ws');
  fs.cpSync(FIXTURE, ws, { recursive: true });
  packed = await quietly(() => packPackage({ projectPath: ws, fluidcadVersion: ENGINE_VERSION }));
});

afterAll(() => {
  fs.rmSync(scratch, { recursive: true, force: true });
});

describe('the parts summary package: packing', () => {
  it('lists its provider and its output by plain id, ships the module and the README alone, and needs an engine that loads providers', () => {
    const { manifest } = packed;
    expect(manifest.name).toBe(PKG);
    expect(manifest.providers).toEqual([{ id: 'parts', exportName: 'parts', module: MODULE, fact: true }]);
    expect(manifest.outputs).toEqual([
      { id: 'parts-table', exportName: 'partsTable', module: MODULE, title: 'Parts table', formats: ['csv', 'json'], from: 'parts' },
    ]);
    expect(manifest.features).toEqual([]);
    expect(manifest.parts).toEqual([]);
    expect(manifest.files).toContain(MODULE);
    expect(manifest.files).toContain('README.md');
    expect(manifest.files).not.toContain('bench.part.js');
    // No minEngine in the block and no engine pin: the packing engine, which the floor accepts.
    expect(manifest.minEngine).toBe(ENGINE_VERSION);
    expect(packed.warnings).toEqual([]);
  });

  it('imports nothing but public entries: no engine internals, no raw OpenCascade', () => {
    const source = fs.readFileSync(path.join(FIXTURE, MODULE), 'utf8');
    const specifiers = [...source.matchAll(/^import\s[\s\S]*?from\s+'([^']+)';/gm)].map((match) => match[1]);
    expect(specifiers).toEqual(['fluidcad/sdk', 'fluidcad/sdk/kernel', 'fluidcad/units']);
  });

  it('is the module the custom features docs show', () => {
    expect(fs.readFileSync(DOCS_EXAMPLE, 'utf8')).toBe(fs.readFileSync(path.join(FIXTURE, MODULE), 'utf8'));
  });
});

describe('the parts summary package: installed in a project whose model never imports it', () => {
  let project: PackageProject;
  let host: LocalSceneHost | null = null;
  let server: FluidCadServer;
  const closers: (() => Promise<void>)[] = [];

  async function get(url: string): Promise<{ status: number; body: any }> {
    const response = await fetch(url);
    return { status: response.status, body: await response.json() };
  }

  async function serve(): Promise<string> {
    const app = express();
    app.use('/api', createQueryRouter(server));
    const listener = app.listen(0);
    await new Promise<void>((resolve) => listener.once('listening', () => resolve()));
    closers.push(() => new Promise<void>((resolve) => listener.close(() => resolve())));
    return `http://127.0.0.1:${(listener.address() as AddressInfo).port}/api`;
  }

  /** Install the packed archive's files into the project's library, read-only, and pin them as the installer does. */
  async function installAndPin(): Promise<void> {
    const dir = project.packageDir(PKG, packed.manifest.version);
    for (const [rel, bytes] of Object.entries(packed.files)) {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, rel), bytes);
    }
    const integrity = await TreeHash.ofDirectory(dir);
    PackageProject.chmodFiles(dir, 0o444);
    project.config({ [PKG]: { version: packed.manifest.version, integrity } });
    PackageManifests.forget();
  }

  afterEach(async () => {
    PackageProviders.unloadAll();
    while (closers.length > 0) {
      await closers.pop()!();
    }
    await host?.server.close();
    host = null;
    PackageManifests.forget();
    project.dispose();
    vi.restoreAllMocks();
  });

  it('answers each part with its solids and box, tells its fact, refuses a part the model lacks, and writes the table', async () => {
    project = new PackageProject('fluidcad-parts-summary-installed-');
    await installAndPin();
    project.write('plates.part.js', MODEL);
    host = new LocalSceneHost();
    server = new FluidCadServer(host);
    await quietly(() => server.init(project.root));
    expect(await PackageProviders.sync(project.root, server)).toBe(true);
    expect(PackageProviders.loaded()).toEqual([{ name: PKG, version: packed.manifest.version }]);

    const rendered = await server.updateLiveCode(project.at('plates.part.js'), MODEL) as { facts?: string[] } | null;
    expect(rendered?.facts).toContain(PROVIDER);

    const base = await serve();
    expect((await get(`${base}/query`)).body.packages).toMatchObject({ [PROVIDER]: PKG });
    const every = await get(`${base}/query/${encodeURIComponent(PROVIDER)}`);
    expect(every.status).toBe(200);
    expect(every.body.value).toEqual([PLATE, PIN]);
    const one = await get(`${base}/query/${encodeURIComponent(PROVIDER)}?args=${encodeURIComponent(JSON.stringify({ part: 'Pin' }))}`);
    expect(one.body.value).toEqual([PIN]);
    const missing = await get(`${base}/query/${encodeURIComponent(PROVIDER)}?args=${encodeURIComponent(JSON.stringify({ part: 'Lid' }))}`);
    expect(missing.status).toBe(400);
    expect(JSON.stringify(missing.body)).toContain('No part \\"Lid\\" holds a solid. The parts are: Plate, Pin.');
    const typo = await get(`${base}/query/${encodeURIComponent(PROVIDER)}?args=${encodeURIComponent(JSON.stringify({ name: 'Pin' }))}`);
    expect(typo.status).toBe(400);
    expect(JSON.stringify(typo.body)).toContain('parts takes only part, the name of one part; name is not one of its arguments.');

    expect(server.listOutputs()!.find((output) => output.id === OUTPUT)).toMatchObject({
      title: 'Parts table', formats: ['csv', 'json'], from: PROVIDER, scenes: ['part', 'assembly'], package: PKG,
      options: { decimals: { type: 'integer', default: 2, formats: ['csv'] } },
    });
    expect(server.runOutput(OUTPUT, { format: 'csv' } as never)).toMatchObject({
      ok: true,
      files: [{ fileName: 'plates-parts.csv', mime: 'text/csv', data: 'part,count,solids,x (mm),y (mm),z (mm)\nPlate,1,1,40.00,20.00,5.00\nPin,1,1,6.00,6.00,12.00\n' }],
      info: { parts: 2 },
    });
    expect(server.runOutput(OUTPUT, { format: 'csv', options: { decimals: 0 } } as never)).toMatchObject({
      ok: true, files: [{ data: 'part,count,solids,x (mm),y (mm),z (mm)\nPlate,1,1,40,20,5\nPin,1,1,6,6,12\n' }],
    });
    const json = server.runOutput(OUTPUT, { format: 'json' } as never);
    expect(json).toMatchObject({ ok: true, files: [{ fileName: 'plates-parts.json', mime: 'application/json' }] });
    expect(JSON.parse((json as { files: { data: string }[] }).files[0].data)).toEqual({ unit: 'mm', parts: [PLATE, PIN] });
    expect(server.runOutput(OUTPUT, { format: 'json', options: { decimals: 1 } } as never)).toMatchObject({
      ok: false, status: 400, reason: 'decimals applies to CSV only, not to JSON.',
    });

    // Asked in another unit than the scene's, it converts what the kernel measured.
    const scene = (server as any).previousScenes.get(normalizePath(project.at('plates.part.js')));
    expect(Providers.query(scene, 'cm', PROVIDER)).toEqual([
      { ...PLATE, max: [4, 2, 0.5], size: [4, 2, 0.5] },
      { ...PIN, min: [-0.3, -0.3, 0], max: [0.3, 0.3, 1.2], size: [0.6, 0.6, 1.2] },
    ]);
    expect(Outputs.run(scene, 'cm', OUTPUT, { format: 'csv', baseName: 'plates' }).files[0].data)
      .toBe('part,count,solids,x (cm),y (cm),z (cm)\nPlate,1,1,4.00,2.00,0.50\nPin,1,1,0.60,0.60,1.20\n');
  });

  it('answers an assembly with each part once, measured in its own frame, and how many the assembly holds', async () => {
    project = new PackageProject('fluidcad-parts-summary-assembly-');
    await installAndPin();
    project.write('plates.part.js', MODEL);
    project.write('rig.assembly.js', RIG);
    host = new LocalSceneHost();
    server = new FluidCadServer(host);
    await quietly(() => server.init(project.root));
    await PackageProviders.sync(project.root, server);

    // A provider of the test's own, to read the model the package's provider reads: the server tells it the project's root.
    const files = defineProvider({ id: 'files', compute: ({ model }) => ({ kind: model.kind, files: model.parts().map((part) => part.file) }) });
    const unregister = Providers.register(files, '@acme/probe');
    try {
      const rendered = await quietly(() => server.updateLiveCode(project.at('rig.assembly.js'), RIG)) as { facts?: string[] } | null;
      expect(rendered?.facts).toContain(PROVIDER);
      expect(server.query(PROVIDER)!.value).toEqual([{ ...PLATE, count: 2 }, PIN]);
      expect(server.query('@acme/probe:files')!.value).toEqual({ kind: 'assembly', files: ['plates.part.js', 'plates.part.js'] });
      expect(server.runOutput(OUTPUT, { format: 'csv' } as never)).toMatchObject({
        ok: true,
        files: [{ fileName: 'rig-parts.csv', data: 'part,count,solids,x (mm),y (mm),z (mm)\nPlate,2,1,40.00,20.00,5.00\nPin,1,1,6.00,6.00,12.00\n' }],
      });
    } finally {
      unregister();
    }
  });

  it('lists the solids no part() holds as one row, Model, and refuses the table of a model with no solid', async () => {
    project = new PackageProject('fluidcad-parts-summary-loose-');
    await installAndPin();
    const loose = `import { cylinder } from 'fluidcad/core';\n\ncylinder(5, 10);\ncylinder(2, 30);\n`;
    project.write('loose.part.js', loose);
    host = new LocalSceneHost();
    server = new FluidCadServer(host);
    await quietly(() => server.init(project.root));
    await PackageProviders.sync(project.root, server);

    expect((await server.updateLiveCode(project.at('loose.part.js'), loose) as { facts?: string[] }).facts).toContain(PROVIDER);
    expect(server.query(PROVIDER)!.value).toEqual([{ name: 'Model', count: 1, solids: 2, min: [-5, -5, 0], max: [5, 5, 30], size: [10, 10, 30] }]);

    const empty = `import { sketch, circle } from 'fluidcad/core';\n\nsketch('xy', () => { circle([0, 0], 20); });\n`;
    project.write('empty.part.js', empty);
    expect((await server.updateLiveCode(project.at('empty.part.js'), empty) as { facts?: string[] }).facts ?? []).not.toContain(PROVIDER);
    expect(server.query(PROVIDER)!.value).toEqual([]);
    expect(server.runOutput(OUTPUT, { format: 'csv' } as never)).toEqual({
      ok: false, status: 422, reason: 'This model holds no solid, so the parts table would be empty.',
    });
  });
});
