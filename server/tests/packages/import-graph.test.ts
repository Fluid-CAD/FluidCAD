import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DocumentSubjects } from '../../src/files/document-subjects.ts';
import { ModuleClosure, ModuleClosurePackageError } from '../../src/packages/module-closure.ts';
import { installServerPlatform } from '../../src/platform/index.ts';
import { nodeServerPlatform } from '../../src/platform/node.ts';

// The modules of a model where there is no bundler, against what esbuild says
// of the same files: a link made from them is the same (`share-files`).

let project: string;

beforeEach(() => {
  project = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-imports-')));
});

afterEach(() => {
  installServerPlatform(nodeServerPlatform);
  fs.rmSync(project, { recursive: true, force: true });
});

function write(files: Record<string, string>): void {
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(project, name)), { recursive: true });
    fs.writeFileSync(path.join(project, name), text);
  }
}

async function both<T>(ask: () => Promise<T>): Promise<[T, T]> {
  installServerPlatform(nodeServerPlatform);
  const bundler = await ask();
  installServerPlatform({ ...nodeServerPlatform, loadBundler: null });
  return [await ask(), bundler];
}

const closure = (...entries: string[]) => () => ModuleClosure.of(project, { entries, wrapperName: '__entry__.js', pinnedPackages: ['@acme/gears'] })
  .then((made) => ({ files: made.files, importers: made.files.map((file) => made.importersOf(file)) }), (err: Error) => err);

describe('the modules of a model without a bundler', () => {
  it('are those a bundler reaches, in the same order', async () => {
    write({
      'init.js': "import { init } from 'fluidcad';\nexport default await init();\n",
      'main.part.js': `import { part } from 'fluidcad/core';
const late = () => import('./late.js');
import { hole } from './lib/hole.js';
export * from './lib';
export { a } from './a';
import sizes from './sizes.json' with { type: 'json' };
const same = require('./same.js');
// import './comment.js';
const text = "import './string.js'";
`,
      'late.js': '', 'same.js': '',
      'lib/hole.js': "import './deep/z.js'; import '../a.js';\n",
      'lib/index.js': "export const lib = 1;\n",
      'lib/deep/z.js': '#!/usr/bin/env node\n',
      'a.js': "import './b.js'; export const a = 1;\n", 'b.js': "import './a.js';\n",
      'sizes.json': '{}', 'comment.js': '', 'string.js': '', 'unused.js': '',
    });
    const [got, wanted] = await both(closure('./init.js', './main.part.js'));
    expect(got).toEqual(wanted);
    expect((got as { files: string[] }).files).toHaveLength(10);
  });

  it('outside the project are named as a bundler names them', async () => {
    write({ 'project/a.js': "import '../beside.js';", 'beside.js': '' });
    project = path.join(project, 'project');
    const [got, wanted] = await both(closure('./a.js'));
    project = path.dirname(project);
    expect(got).toEqual(wanted);
    expect((got as { files: string[] }).files).toEqual(['../beside.js', 'a.js']);
  });

  it.each([
    ['one that is not there', { 'a.js': "import './b.js';\n\n  import x from './none.js';", 'b.js': "export * from './sub/none';" }],
    ['a module of Node', { 'a.js': "import fs from 'node:fs';" }],
    ['a module of npm', { 'a.js': "import { chunk } from 'no-such-module-anywhere';" }],
    ['a file that is no module', { 'a.js': "import './motor.step';", 'motor.step': 'ISO' }],
    ['many that are not there', { 'a.js': Array.from({ length: 7 }, (_, n) => `import './none-${n}.js';`).join('\n') }],
  ])('are refused in the same words: %s', async (_, files) => {
    write(files as unknown as Record<string, string>);
    const [got, wanted] = await both(closure('./a.js')) as [Error, Error];
    expect(wanted).toBeInstanceOf(Error);
    expect(got.message.split('\n').sort()).toEqual(wanted.message.split('\n').sort());
  });

  it('are refused where the source is wrong, at the same line', async () => {
    write({ 'a.js': "import './b.js';\n", 'b.js': 'const a = 1;\nconst = 2;\n' });
    const [got, wanted] = await both(closure('./a.js')) as [Error, Error];
    expect(wanted.message).toMatch(/b\.js:2:6: ERROR: /);
    expect(got.message).toMatch(/^Build failed with 1 error:\nb\.js:2:6: ERROR: /);
  });

  it('may import no package the project pins', async () => {
    write({ 'a.js': "import './b.js';", 'b.js': "import { gear } from '@acme/gears/parts/gear.part.js';" });
    const [got, wanted] = await both(closure('./a.js'));
    expect(got).toBeInstanceOf(ModuleClosurePackageError);
    expect(got).toEqual(wanted);
    expect(got).toMatchObject({ packageName: '@acme/gears', importer: (wanted as ModuleClosurePackageError).importer });
  });

  it('say what a document is about', async () => {
    write({
      'cuts.nest.js': "import './none.part.js';\nimport { nest } from '@acme/nest';\nimport { size } from './sizes.js';\nimport { b } from './parts/b.part';\nimport { c } from './c.part.js';\n",
      'sizes.js': 'this is not a module', 'parts/b.part.js': 'nor is this', 'c.part.js': '',
    });
    const [got, wanted] = await both(() => DocumentSubjects.of(project, path.join(project, 'cuts.nest.js'), 'import'));
    expect(got).toBe('parts/b.part.js');
    expect(wanted).toBe(got);
  });
});
