// What the server takes from the machine: on Node from the operating system
// and the engine's package, and in a browser, which has neither, from what
// its build ships.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
// The engine first: lib's registries load in its order.
import '../../../lib/dist/index.js';
import { installPlatform } from '../../../lib/dist/platform/index.js';
import { MemoryFiles } from '../../../lib/dist/platform/memory-files.js';
import { nodePlatform } from '../../../lib/dist/platform/node.js';
import { EngineHealth } from '../../src/engine-health.ts';
import { FluidcadHome } from '../../src/fluidcad-home.ts';
import { WorkspaceKit } from '../../src/html-view/workspace-kit.ts';
import { HubConfig } from '../../src/hub/hub-config.ts';
import { LibraryMove } from '../../src/packages/library-move.ts';
import { ModuleClosure } from '../../src/packages/module-closure.ts';
import { PackageData } from '../../src/packages/package-data.ts';
import { PackageOffers } from '../../src/packages/package-offers.ts';
import { PackageRoots } from '../../src/packages/package-roots.ts';
import { ProjectPackages } from '../../src/packages/project-packages.ts';
import { browserServerPlatform, MemoryPreferences } from '../../src/platform/browser.ts';
import { installServerPlatform, serverPlatform } from '../../src/platform/index.ts';
import { nodeServerPlatform } from '../../src/platform/node.ts';
import { loadPreferences, loadPreferencesSync, savePreferences } from '../../src/preferences.ts';
import { ModelBuildPaths } from '../../src/routes/model-build-answers.ts';

const ROOT = path.resolve(import.meta.dirname, '../../..');

describe('the server platform on Node', () => {
  it("has the running engine's version, from its package", () => {
    const { version } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    expect(nodeServerPlatform.engineVersion).toBe(version);
  });

  it('has the grammar and the page assets the package ships', () => {
    expect(fs.statSync(nodeServerPlatform.grammarLocation).isFile()).toBe(true);
    for (const name of ['bridge.js', 'workspace-client.js', 'workspace-kit.css'] as const) {
      expect(nodeServerPlatform.pageAsset(name)).toBe(fs.readFileSync(path.join(ROOT, 'server/src/html-view', name), 'utf8'));
    }
  });

  it('reads the environment and the home directory as they are now', () => {
    expect(nodeServerPlatform.homeDirectory()).toBe(os.homedir());
    process.env.FLUIDCAD_PLATFORM_TEST = 'set';
    expect(nodeServerPlatform.env('FLUIDCAD_PLATFORM_TEST')).toBe('set');
    delete process.env.FLUIDCAD_PLATFORM_TEST;
    expect(nodeServerPlatform.env('FLUIDCAD_PLATFORM_TEST')).toBeUndefined();
  });
});

describe('the server in a browser', () => {
  const PROJECT = '/project';
  let files: MemoryFiles;

  beforeEach(() => {
    files = new MemoryFiles();
    files.load(`${PROJECT}/fluidcad.json`, '{}');
    files.load(`${PROJECT}/packages/@acme/kit/1.0.0/manifest.json`, JSON.stringify({ name: '@acme/kit', version: '1.0.0', features: [], parts: [] }));
    installPlatform({ ...nodePlatform, files });
    installServerPlatform(browserServerPlatform({
      engineVersion: '1.2.3',
      grammarLocation: 'https://app.example/grammar.wasm',
      pageAssets: { 'bridge.js': 'bridge();', 'workspace-client.js': 'client();', 'workspace-kit.css': 'body {}' },
    }));
    PackageRoots.forget();
  });

  afterEach(() => {
    installPlatform(nodePlatform);
    installServerPlatform(nodeServerPlatform);
    PackageRoots.forget();
  });

  it('is what its build ships', () => {
    expect(serverPlatform.engineVersion).toBe('1.2.3');
    expect(serverPlatform.grammarLocation).toBe('https://app.example/grammar.wasm');
    expect(WorkspaceKit.read('workspace-kit.css')).toBe('body {}');
  });

  it('starts from the default preferences and keeps what is saved', async () => {
    const prefs = await loadPreferences();
    expect(prefs.theme).toBe(loadPreferencesSync().theme);
    await savePreferences({ ...prefs, editorFontSize: 21 });
    expect((await loadPreferences()).editorFontSize).toBe(21);
    expect(loadPreferencesSync().editorFontSize).toBe(21);
  });

  it('takes stored preferences from its host, and hands them back to store', async () => {
    const stored: string[] = [];
    const preferences = new MemoryPreferences('{"editorFontSize": 17}', async (text) => void stored.push(text));
    installServerPlatform({ ...serverPlatform, preferences });
    const prefs = await loadPreferences();
    expect(prefs.editorFontSize).toBe(17);
    await savePreferences({ ...prefs, editorFontSize: 18 });
    expect(JSON.parse(stored[0]).editorFontSize).toBe(18);
  });

  it('has no FluidCAD folder of the user, and says so when one is needed', () => {
    expect(FluidcadHome.find()).toBeNull();
    expect(() => FluidcadHome.file('agent-credentials.json')).toThrow('no home directory');
  });

  it("keeps the packages' data of the user where its host says there is a folder for it", () => {
    expect(PackageData.dataDir('user', PROJECT)).toBeNull();
    installServerPlatform({ ...browserServerPlatform({ engineVersion: '1.2.3', grammarLocation: '', pageAssets: {} }), userDataDirectory: () => '/user' });
    expect(PackageData.dataDir('user', PROJECT)).toBe('/user/data');
    expect(FluidcadHome.find()).toBeNull();
  });

  it('has no package library: packages are found in the project and go there', () => {
    expect(PackageRoots.libraryPath()).toBeNull();
    expect(PackageRoots.rootsFor(PROJECT)).toEqual([{ target: 'project', root: `${PROJECT}/packages` }]);
    expect(PackageRoots.rootsFor(null)).toEqual([]);
    expect(PackageRoots.targetFor('library', PROJECT)).toBe('project');
    expect(PackageRoots.locate('@acme/kit', '1.0.0', PROJECT)?.target).toBe('project');
    expect(() => PackageRoots.rootFor('library', PROJECT)).toThrow(PackageRoots.NO_LIBRARY);
    expect(PackageRoots.checkLibraryPath('/library')).toBe(PackageRoots.NO_LIBRARY);
  });

  it('has no library even when the stored preferences name one', async () => {
    await savePreferences({ ...(await loadPreferences()), packageLibraryPath: '/library' });
    PackageRoots.forget();
    expect(PackageRoots.libraryPath()).toBeNull();
  });

  it('lists an empty library beside the project, and offers nothing from it', () => {
    const overview = ProjectPackages.overview(PROJECT);
    expect(overview.library).toEqual({ path: null, source: 'default', packages: [] });
    expect(overview.project?.packages.map((entry) => entry.name)).toEqual(['@acme/kit']);
    expect(PackageOffers.of(PROJECT)).toEqual([]);
    LibraryMove.note(null, null);
    expect(LibraryMove.offer()).toBeNull();
  });

  it("keeps a package's files in the project alone", () => {
    expect(PackageData.dataDir('user', PROJECT)).toBeNull();
    expect(PackageData.root('project', PROJECT, '@acme/kit')).toBe(`${PROJECT}/data/@acme/kit`);
    expect(() => PackageData.root('user', PROJECT, '@acme/kit')).toThrow(expect.objectContaining({ code: 'no-user-folder', status: 409 }));
  });

  it('follows imports itself without a bundler, and by one where there is one', async () => {
    await expect(ModuleClosure.of(PROJECT, { entries: ['./model.part.js'] })).rejects.toThrow('Could not resolve "./model.part.js"');
    await expect(ModuleClosure.of(PROJECT, { entries: ['./model.part.js'], plugins: [] })).rejects.toThrow('this build has no bundler');
    const asked: unknown[] = [];
    const bundler = { build: async (options: unknown) => { asked.push(options); return { errors: [], metafile: { inputs: { 'model.part.js': { imports: [] } } } }; } };
    installServerPlatform({ ...serverPlatform, loadBundler: async () => bundler as any });
    expect((await ModuleClosure.of(PROJECT, { entries: ['./model.part.js'] })).files).toEqual(['model.part.js']);
    expect(asked).toHaveLength(1);
  });

  it('has no environment: the default hub, and an engine that says how to restart it', () => {
    process.env[HubConfig.ENV_URL] = 'https://elsewhere.example';
    try {
      expect(HubConfig.resolve().origin).toBe(HubConfig.DEFAULT_URL);
    } finally {
      delete process.env[HubConfig.ENV_URL];
    }
    expect(new EngineHealth({ broadcast: () => {}, feature: async () => null }).restartExitCode).toBeNull();
  });

  it('names no path from a home directory', () => {
    expect(ModelBuildPaths.relativize(`read ${PROJECT}/x.js and /elsewhere/y.js`, PROJECT)).toBe('read x.js and /elsewhere/y.js');
  });
});
