// An installed package read with no disk under it, as in a browser that
// holds the project in memory: found, checked against its pin, its manifest
// and its pages read.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
// The engine first: the workspace catalog the pages are found in reaches lib's registries, which load in its order.
import '../../../lib/dist/index.js';
import { installPlatform } from '../../../lib/dist/platform/index.js';
import { MemoryFiles } from '../../../lib/dist/platform/memory-files.js';
import { nodePlatform } from '../../../lib/dist/platform/node.js';
import { PackageIntegrity } from '../../src/packages/package-integrity.ts';
import { PackageLayout } from '../../src/packages/package-manifest.ts';
import { PackageManifests } from '../../src/packages/package-manifests.ts';
import { PackageRoots } from '../../src/packages/package-roots.ts';
import { PackageUi } from '../../src/packages/package-ui.ts';
import { TreeHash } from '../../src/packages/tree-hash.ts';

const DIRECTORY = '/project/packages/@acme/kit/1.0.0';
const TREE: Record<string, string> = {
  'manifest.json': JSON.stringify({ name: '@acme/kit', version: '1.0.0', features: [], parts: [] }),
  'index.js': 'export {};\n',
  'docs/index.md': '# Kit\n',
  'ui/page.html': '<p>größe</p>',
};

describe('an installed package in memory', () => {
  let files: MemoryFiles;

  beforeEach(() => {
    files = new MemoryFiles();
    installPlatform({ ...nodePlatform, files });
    for (const [rel, text] of Object.entries(TREE)) {
      files.load(`${DIRECTORY}/${rel}`, text);
    }
    forget();
  });

  afterEach(() => {
    installPlatform(nodePlatform);
    forget();
  });

  function forget(): void {
    PackageRoots.forget();
    PackageIntegrity.forget();
    PackageManifests.forget();
  }

  it('is found by its place and its manifest', () => {
    expect(PackageRoots.locate('@acme/kit', '1.0.0', '/project')?.directory).toBe(DIRECTORY);
    expect(PackageRoots.owner(`${DIRECTORY}/ui/page.html`, '/project')?.name).toBe('@acme/kit');
    expect(PackageRoots.locate('@acme/kit', '2.0.0', '/project')).toBeNull();
    expect(PackageManifests.of(DIRECTORY)?.name).toBe('@acme/kit');
    expect(PackageLayout.docsIn(DIRECTORY)).toEqual(['docs/index.md']);
  });

  it('has the hash its files have, which a changed file changes', async () => {
    const encoder = new TextEncoder();
    const integrity = TreeHash.ofFiles(Object.fromEntries(Object.entries(TREE).map(([rel, text]) => [rel, encoder.encode(text)])));

    expect(PackageIntegrity.of(DIRECTORY)).toBe(integrity);
    expect(await TreeHash.ofDirectory(DIRECTORY)).toBe(integrity);
    files.write(`${DIRECTORY}/index.js`, 'export const a = 1;\n');
    expect(PackageIntegrity.of(DIRECTORY)).not.toBe(integrity);
  });

  it('lends its pages up to their size', async () => {
    const page = { file: `${DIRECTORY}/ui/page.html`, packagePath: 'ui/page.html', type: 'text/html', document: true };
    expect(new TextDecoder().decode(await PackageUi.read(page) as Uint8Array)).toBe(TREE['ui/page.html']);

    files.write(page.file, new Uint8Array(PackageLayout.UI_FILE_BYTES + 1));
    expect(await PackageUi.read(page)).toMatchObject({ status: 413, code: 'too-large' });
    files.removeFile(page.file);
    expect(await PackageUi.read(page)).toMatchObject({ status: 404, code: 'not-found' });
  });
});
