import { describe, expect, it } from 'vitest';
import { BrowserSceneHost, type ScenePackages } from '../src/browser-scene-host.ts';

const LIVE = 'virtual:live-render:';

async function hostOver(files: Record<string, string>, packages: ScenePackages | null = null, engine: Record<string, object> = {}) {
  const host = new BrowserSceneHost({ read: path => files[path] ?? null, exists: path => path in files }, engine, packages);
  await host.init('/p');
  return host;
}

const GRAPH = {
  '/p/main.part.js': `import { a } from './a.js'; import './shared.js'; export const main = a;`,
  '/p/a.js': `import { size } from './shared.js'; export const a = size; export const later = () => import('./lazy.js');`,
  '/p/shared.js': `export const size = 1;`,
  '/p/lazy.js': `export default 1;`,
  '/p/other.part.js': `import './shared.js';`,
};

describe('BrowserSceneHost', () => {
  it('answers the files a module reaches and the files that reach it', async () => {
    const host = await hostOver(GRAPH);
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
    const files: Record<string, string> = { ...GRAPH };
    const host = await hostOver(files);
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
    const host = await hostOver({ '/p/main.part.js': `export const from = 'file';` });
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

  it('resolves every export before any builds, as the desktop does', async () => {
    const order: string[] = [];
    const definition = (name: string) => ({ getType: () => 'part-definition', materialize: () => order.push(`built ${name}`) });
    const host = await hostOver(
      { '/p/main.part.js': `import { part } from 'fluidcad/core'; export const b = part('b'); export const a = async () => part('a'); export class K {}` },
      null, { 'fluidcad/core': { part: definition } },
    );
    await host.loadModule('/p/main.part.js', { onExports: exports => order.push(exports.map(([name]) => name).join()) });
    expect(order).toEqual(['b,a,K', 'built b', 'built a']);
  });

  it('refuses Node\'s modules, statically and not', async () => {
    const host = await hostOver({ '/p/a.part.js': `import fs from 'node:fs';`, '/p/b.part.js': `await import('f' + 's');` });
    await expect(host.loadModule('/p/a.part.js')).rejects.toThrow('Module "node:fs" is not allowed');
    await expect(host.loadModule('/p/b.part.js')).rejects.toThrow('Module "fs" is not allowed');
  });

  it('names the package whose module is evaluating', async () => {
    const seen: (string | null)[] = [];
    const packages: ScenePackages = {
      refresh() {}, setOverlayPins() {}, resolvedPackages: () => [], packageProblems: () => [],
      resolve: specifier => (specifier === '@acme/kit' ? '/packages/kit/index.js' : null),
      ownerOf: path => (path.startsWith('/packages/kit/') ? '@acme/kit' : null),
    };
    const host = await hostOver({
      '/p/main.part.js': `import '@acme/kit'; import { note } from 'fluidcad/core'; note();`,
      '/packages/kit/index.js': `import './helper.js'; import { note } from 'fluidcad/core'; await 1; note();`,
      '/packages/kit/helper.js': `import { note } from 'fluidcad/core'; note();`,
    }, packages, { 'fluidcad/core': { note: () => seen.push(host.evaluatingPackage()) } });
    await host.loadModule('/p/main.part.js');
    expect(seen).toEqual(['@acme/kit', '@acme/kit', null]);
    expect(host.getModuleDependencies('/p/main.part.js')).toEqual(['/p/main.part.js']);
  });
});
