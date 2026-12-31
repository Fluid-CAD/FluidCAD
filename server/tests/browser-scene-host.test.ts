import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StackFrames } from '../../lib/dist/common/stack-frames.js';
import { installPlatform } from '../../lib/dist/platform/index.js';
import { MemoryFiles } from '../../lib/dist/platform/memory-files.js';
import { nodePlatform } from '../../lib/dist/platform/node.js';
import { FeatureNamespaces } from '../../lib/dist/sdk/feature-namespaces.js';
import { BrowserSceneHost } from '../src/host/browser-scene-host.ts';
import { PackageResolver } from '../src/packages/resolver.ts';

// The browser's scene host over files held in memory, as a page has them.

const LIVE = 'virtual:live-render:';

let files: MemoryFiles;
let host: BrowserSceneHost;

async function open(project: Record<string, string>, packages?: PackageResolver): Promise<void> {
  Object.entries(project).forEach(([file, text]) => files.load(file, text));
  host = new BrowserSceneHost(packages);
  await host.init('/p');
}

/** Loads `file` and answers what the load failed with. */
const failure = (file: string): Promise<Error> => host.loadModuleRaw(file).then(() => { throw new Error(`${file} loaded`); }, (error) => error);

beforeEach(() => {
  files = new MemoryFiles();
  installPlatform({ ...nodePlatform, files });
});

afterEach(async () => {
  await host?.close();
  installPlatform(nodePlatform);
});

const GRAPH = {
  '/p/main.part.js': `import { a } from './a.js'; import './shared.js'; export const main = a;`,
  '/p/a.js': `import { size } from './shared.js'; export const a = size; export const later = () => import('./lazy.js');`,
  '/p/shared.js': `export const size = 1;`,
  '/p/lazy.js': `export default 1;`,
  '/p/other.part.js': `import './shared.js';`,
};

describe('BrowserSceneHost', () => {
  it('answers the files a module reaches and the files that reach it', async () => {
    await open(GRAPH);
    expect(host.getModuleDependencies('/p/main.part.js')).toEqual([]);
    await host.loadModule(`${LIVE}/p/main.part.js`);
    await host.loadModule('/p/other.part.js');
    expect(host.getModuleDependencies('/p/main.part.js').sort()).toEqual(['/p/a.js', '/p/lazy.js', '/p/main.part.js', '/p/shared.js']);
    expect(host.getModuleImporters('/p/shared.js').sort()).toEqual(['/p/a.js', '/p/main.part.js', '/p/other.part.js']);
    expect(host.getModuleImporters('/p/main.part.js')).toEqual([]);
    host.invalidateModule();
    expect(host.getModuleDependencies('/p/other.part.js').sort()).toEqual(['/p/other.part.js', '/p/shared.js']);
  });

  it('puts held imports back after a scratch build', async () => {
    await open(GRAPH);
    await host.loadModule('/p/main.part.js');
    const restore = host.holdModuleImports('/p/main.part.js');
    host.setRenderOverlay({ code: new Map([['/p/main.part.js', `import './lazy.js'; export const main = 'scratch';`]]), pins: {} });
    host.invalidateModule();
    expect((await host.loadModule('/p/main.part.js')).main).toBe('scratch');
    expect(host.getModuleDependencies('/p/main.part.js').sort()).toEqual(['/p/lazy.js', '/p/main.part.js']);
    host.setRenderOverlay(null);
    restore();
    expect(host.getModuleDependencies('/p/main.part.js')).toContain('/p/a.js');
  });

  it('reads the overlay, then the buffer, then the file, and keeps the buffer the overlay hides', async () => {
    await open({ '/p/main.part.js': `export const from = 'file';` });
    const from = async () => {
      host.invalidateModule();
      return (await host.loadModule('/p/main.part.js')).from;
    };
    expect(await from()).toBe('file');
    host.setBuffer(`${LIVE}/p/main.part.js`, `export const from = 'buffer';`);
    expect(await from()).toBe('buffer');
    host.setRenderOverlay({ code: new Map([['/p/main.part.js', `export const from = 'overlay';`]]), pins: {} });
    expect(await from()).toBe('overlay');
    expect(host.getBuffer('/p/main.part.js')).toBe(`export const from = 'buffer';`);
    host.setRenderOverlay(null);
    expect(await from()).toBe('buffer');
  });

  it('reads the file again once the buffer kept for it is dropped', async () => {
    await open({ '/p/main.part.js': `export const from = 'file';` });
    host.setBuffer(`${LIVE}/p/main.part.js`, `export const from = 'buffer';`);
    expect((await host.loadModule('/p/main.part.js')).from).toBe('buffer');
    host.dropBuffer('/p/main.part.js');
    expect(host.getBuffer('/p/main.part.js')).toBeNull();
    host.invalidateModule();
    expect((await host.loadModule('/p/main.part.js')).from).toBe('file');
  });

  it('gives a model the library the server runs', async () => {
    const core = await import('../../lib/dist/core/index.js') as Record<string, unknown>;
    await open({ '/p/main.part.js': `export { sketch } from 'fluidcad/core';` });
    expect((await host.loadModuleRaw('/p/main.part.js')).sketch).toBe(core.sketch);
  });

  it.each([
    ['a Node module', `import path from 'path';`, /Cannot find module 'path': in a browser a model can import/],
    ['an npm package', `import _ from 'lodash';`, /Cannot find module 'lodash'/],
    ['a blocked module', `import fs from 'node:fs';`, /^Module "node:fs" is not allowed in FluidCAD scripts/],
    ['an engine module there is not', `import x from 'fluidcad/nope';`, /FluidCAD has no module of that name/],
    ['a TypeScript file', `import { a } from './a.ts';`, /TypeScript and JSX files \(\/p\/a\.ts\) run only in the desktop version/],
    ['a TypeScript file by its bare name', `import { a } from './a';`, /TypeScript and JSX files/],
    ['a stylesheet', `import './a.css';`, /\/p\/a\.css is not a JavaScript or JSON file/],
    ['a file that is not there', `import './nowhere.js';`, /there is no file \/p\/nowhere\.js/],
  ])('refuses %s at the import, in words', async (_, statement, message) => {
    await open({ '/p/main.part.js': `const first = 1;\n${statement}`, '/p/a.ts': 'export const a: number = 1;', '/p/a.css': '' });
    const error = await failure('/p/main.part.js');
    expect(error.message).toMatch(message);
    expect(StackFrames.parse(error.stack!.slice(error.stack!.indexOf('\n') + 1))[0]).toEqual({ filePath: '/p/main.part.js', line: 2, column: 1 });
  });

  it('refuses a blocked module whose name is put together at run time', async () => {
    await open({ '/p/main.part.js': `await import('f' + 's');` });
    expect((await failure('/p/main.part.js')).message).toContain('Module "fs" is not allowed');
  });

  it('imports the assets the desktop does', async () => {
    await open({
      '/p/main.part.js': `import svg from './a.svg'; import png from './a.png'; import raw from './a.step?raw'; import url from './a.step?url'; import data, { size } from './a.json';
        export const result = [svg, png, raw, url, data, size];`,
      '/p/a.svg': '<svg/>', '/p/a.png': '', '/p/a.step': 'ISO-10303;', '/p/a.json': '\uFEFF{ "size": 3 }',
    });
    expect((await host.loadModuleRaw('/p/main.part.js')).result).toEqual(['data:image/svg+xml,%3Csvg%2F%3E', '/a.png', 'ISO-10303;', '/a.step', { size: 3 }, 3]);
  });

  it('names the package whose module is evaluating, to the engine too', async () => {
    const seen: (string | null)[] = [];
    Object.assign(globalThis, { noteOwner: () => seen.push(FeatureNamespaces.current()) });
    class Kit extends PackageResolver {
      override resolve(specifier: string) {
        return specifier === '@acme/kit' ? { entry: '/packages/kit/index.js' } as any : null;
      }
      override ownerOf(file: string) {
        return file.startsWith('/packages/kit/') ? { name: '@acme/kit', stamp: 'kit@1' } as any : null;
      }
    }
    try {
      await open({
        '/p/main.part.js': `import '@acme/kit'; noteOwner();`,
        '/packages/kit/index.js': `import './helper.js'; await 1; noteOwner();`,
        '/packages/kit/helper.js': `noteOwner();`,
      }, new Kit());
      await host.loadModule('/p/main.part.js');
      expect(seen).toEqual(['@acme/kit', '@acme/kit', null]);
      expect(host.getModuleDependencies('/p/main.part.js')).toEqual(['/p/main.part.js']);
    } finally {
      delete (globalThis as { noteOwner?: unknown }).noteOwner;
    }
  });

  it('gives the engine back its stack reader when it closes', async () => {
    const reader = () => [];
    const before = StackFrames.use(reader);
    try {
      await open(GRAPH);
      await host.close();
      expect(StackFrames.use(before)).toBe(reader);
    } finally {
      StackFrames.use(before);
    }
  });
});
