import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';
import type { Browser } from 'playwright';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { EngineBuild } from '../engine-build.ts';
import { BROWSER, openBrowser, serveSite } from './browser.ts';
import { DesktopEngine } from './desktop-engine.ts';
import { Comparison, json, type Files } from './engine.ts';
import { Packages, type PackedPackage } from './packages.ts';
import { WebPage } from './web-page.ts';

// Packages a project brings along in its `packages/` folder: what the page's
// engine makes of them against what the desktop's does.

const REPO = path.join(import.meta.dirname, '../..');

const POLL = { timeout: 15_000 };

const BASE = `  sketch('xy', () => {
    circle([0, 0], 60);
  });
  const base = extrude(5);
`;

const MODELS: Files = {
  'init.js': `import { init } from 'fluidcad';\n\nexport default await init();\n`,
  'tray.part.js': `import { circle, extrude, part, sketch } from 'fluidcad/core';
import { fastener, standoff, twist } from '@acme/kit';

export const tray = part('Tray', () => {
${BASE}  const boss = standoff(base.endFaces(), { height: 12 });
  twist(boss.endFaces(), { height: 8, angle: 45 });
});
`,
  'disc.part.js': `import { circle, extrude, part, sketch } from 'fluidcad/core';

export const disc = part('Disc', () => {
${BASE}});
`,
  'machine.assembly.js': `import { assembly, insert } from 'fluidcad/core';
import { badge, motor, plaque, spacer, stack, washer } from '@acme/kit';
import { tray } from './tray.part.js';

export const machine = assembly('Machine', () => {
  insert(tray).grounded();
  insert(motor).translate(80, 0, 0);
  insert(spacer, { Length: 1.5 }).translate(0, 80, 0);
  insert(washer(20, 3)).translate(0, -80, 0);
  insert(badge).translate(-120, 0, 0);
  insert(plaque, { Font: 'fonts/mine.ttf' }).translate(-120, 40, 0);
  insert(stack).translate(0, 0, 60);
});
`,
  'crates.assembly.js': `import { assembly, insert } from 'fluidcad/core';
import { crate, spurPart } from '@acme/generated';

export const crates = assembly('Crates', () => {
  insert(crate, { width: 60 }).grounded();
  insert(spurPart, { teeth: 30 }).translate(100, 0, 0);
});
`,
  'problems/gone.part.js': `import { gear } from '@acme/gone';\n\ngear();\n`,
  'problems/changed.part.js': `import { cylinder } from 'fluidcad/core';\nimport { thing } from '@acme/changed';\n\ncylinder(thing, 5);\n`,
  'problems/unpinned.part.js': `import { gear } from '@acme/unheard-of';\n\ngear();\n`,
  'problems/npm.part.js': `import { size } from '@acme/npm';\n\nsize();\n`,
  'problems/node.part.js': `import { size } from '@acme/node';\n\nsize();\n`,
  'problems/subpath.part.js': `import { spacer } from '@acme/kit/parts/spacer.part.js';\n\nspacer();\n`,
};

/** A project with every one of `packed` installed and pinned, and pins of one that is not there and of one that was changed. */
function projectWith(packed: PackedPackage[]): Files {
  const changed = Packages.byHand('@acme/changed', { 'index.js': 'export const thing = 10;\n' });
  const npm = Packages.byHand('@acme/npm', { 'index.js': "import { chunk } from 'lodash';\nexport const size = () => chunk([]);\n" });
  const node = Packages.byHand('@acme/node', { 'index.js': "import fs from 'node:fs';\nexport const size = () => fs.statSync('/');\n" });
  const all = [...packed, changed, npm, node];
  return {
    ...MODELS,
    ...Object.assign({}, ...all.map((one) => Packages.installed(one))),
    'packages/@acme/changed/1.0.0/index.js': 'export const thing = 11;\n',
    'fonts/mine.ttf': packed[0].files['fonts/brand.ttf'],
    'fluidcad.json': JSON.stringify({
      unit: 'mm',
      dependencies: { ...Packages.pins(...all), '@acme/gone': { version: '2.0.0', integrity: changed.integrity } },
    }, null, 2),
  };
}

describe(`packages of a project in ${BROWSER}`, () => {
  let browser: Browser;
  let site: Awaited<ReturnType<typeof serveSite>>;
  let web: WebPage;
  let desktop: DesktopEngine;

  beforeAll(async () => {
    const files = projectWith(await Promise.all([Packages.kit(), Packages.generated(), Packages.summary()]));
    [site, browser, desktop] = await Promise.all([serveSite(), openBrowser(), DesktopEngine.start(files)]);
    web = await WebPage.open(browser, site.editor, { name: 'conformance', files }).then((page) => page.ready());
  });

  afterAll(async () => {
    await browser?.close();
    await desktop?.stop();
    await site?.close();
  });

  afterEach(async ({ task }) => {
    if (task.result?.state === 'fail') {
      await web.page.screenshot({ path: `${import.meta.dirname}/out/${BROWSER}-${task.name.replace(/\W+/g, '-')}.png` });
    }
  });

  const both = <T>(ask: (engine: WebPage | DesktopEngine) => Promise<T>) => Promise.all([web, desktop].map(async (engine) => Comparison.plain(await ask(engine), engine.root)));

  it.each(['tray.part.js', 'machine.assembly.js', 'crates.assembly.js'])('renders %s as the desktop does', async (model) => {
    const [got, wanted] = await both(async (engine) => ({
      scene: await engine.render(model),
      summary: await json(engine, 'GET', 'api/scene/summary'),
      shapes: await json(engine, 'GET', 'api/scene/shapes'),
    }));
    expect(wanted.scene.compileError ?? null).toBeNull();
    expect(wanted.summary.objects.filter((object: any) => object.hasError)).toEqual([]);
    expect(Comparison.differences(got, wanted)).toEqual([]);
  });

  it.each(['gone', 'changed', 'unpinned', 'subpath'])('says of problems/%s what the desktop does', async (name) => {
    const [got, wanted] = await both(async (engine) => (await engine.render(`problems/${name}.part.js`)).compileError);
    expect(wanted.packageProblems).toHaveLength(1);
    expect(got).toEqual(wanted);
  });

  it.each([['npm', 'lodash'], ['node', 'node:fs']])('refuses a package that needs the %s module %s in plain words', async (name, module) => {
    const { compileError } = await web.render(`problems/${name}.part.js`);
    expect(compileError.message).toContain(name === 'npm'
      ? "Cannot find module 'lodash': in a browser a model can import the project's own files, FluidCAD's modules and installed FluidCAD packages, but no Node or npm module"
      : `Module "${module}" is not allowed in FluidCAD scripts.`);
    expect((await desktop.render(`problems/${name}.part.js`)).compileError.message).toContain(module);
  });

  it('lists the packages, and what each brings, as the desktop does', async () => {
    await both((engine) => engine.render('machine.assembly.js'));
    for (const route of ['packages/types', 'features/catalog', 'part-catalog/files', 'part-catalog/generated', 'materials', 'files/tree', 'workspaces/catalog', 'outputs', 'query']) {
      const [got, wanted] = await both((engine) => json(engine, 'GET', `api/${route}`));
      expect(Comparison.differences(got, wanted), route).toEqual([]);
    }
    const [got, wanted] = await both((engine) => json(engine, 'GET', 'api/packages'));
    expect(got.pins.map(({ name, availability }: any) => [name, availability])).toContainEqual(['@acme/gone', 'missing']);
    // There is no library in a browser: what is installed goes into the project.
    expect({ ...got, library: null, defaultTarget: null }).toEqual({ ...wanted, library: null, defaultTarget: null });
    expect(got.library).toEqual({ ...wanted.library, path: null });
    expect(got.defaultTarget).toBe('project');
  });

  it('has the pictures and the files of a package, which nobody may write to', async () => {
    const pictures = JSON.stringify([await json(web, 'GET', 'api/features/catalog'), (await json(web, 'GET', 'api/part-catalog/generated')).entries]);
    const urls = ['@acme/kit:standoff', '@acme/kit:fastener'].map((id) => `api/features/asset?id=${encodeURIComponent(id)}&path=.%2F${id.split(':')[1]}.svg`);
    expect(pictures).toContain('./standoff.svg');
    const inPackage = 'packages/@acme/kit/0.1.0/features/standoff.feature.js';
    for (const [method, url, body] of [
      ...urls.map((url) => ['GET', url]),
      ['GET', 'api/packages/file/@acme/kit/0.1.0/docs/standoff.md'],
      ['GET', 'api/packages/file/@acme/kit/0.1.0/nothing.md'],
      ['GET', `api/files/read?path=${encodeURIComponent(inPackage)}`],
      ['POST', 'api/files/write', { path: inPackage, content: '' }],
      ['POST', 'api/files/delete', { path: inPackage }],
      ['POST', 'api/files/rename', { from: inPackage, to: 'mine.feature.js' }],
    ] as [string, string, unknown?][]) {
      const [got, wanted] = await both(async (engine) => {
        const { status, headers, body: answer } = await engine.ask(method, url, body);
        return { status, type: headers['content-type'], answer };
      });
      expect(Comparison.differences(Comparison.plain(readable(got), web.root), Comparison.plain(readable(wanted), desktop.root)), url).toEqual([]);
      expect(got.status, url).toBe(method === 'POST' || url.includes('nothing') ? wanted.status : 200);
    }
    expect((await web.ask('POST', 'api/files/write', { path: inPackage, content: '' })).status).toBeGreaterThanOrEqual(400);
  });

  it('draws what a feature of a package would build, and answers its questions about the model', async () => {
    const [got, wanted] = await both(async (engine) => {
      await engine.render('disc.part.js');
      const { shapes } = await json(engine, 'GET', 'api/scene/shapes');
      const { shapeId } = shapes.find(({ type }: any) => type === 'solid');
      const pick = { kind: 'entities', entities: [{ shapeId, index: 2, kind: 'face' }] };
      return {
        ghost: await json(engine, 'POST', 'api/feature-ghost', { feature: 'custom', custom: { id: '@acme/kit:standoff', values: { height: 7 }, picks: { face: [pick] } } }),
        summary: await json(engine, 'GET', `api/query/${encodeURIComponent('@acme/parts-summary:parts')}`),
        table: (await engine.ask('POST', 'api/export', { output: '@acme/parts-summary:parts-table', format: 'csv' })).body,
      };
    });
    expect(wanted.ghost.error ?? null).toBeNull();
    expect(wanted.summary.value).toBeDefined();
    expect(wanted.table).toContain('Disc');
    expect(Comparison.differences(got, wanted)).toEqual([]);
  });

  it('puts a feature of a package in the model with its dialog, and changes a value of one that is there', async () => {
    const { page } = web;
    await page.setViewportSize({ width: 1900, height: 900 });
    await web.render('disc.part.js');
    await page.getByRole('button', { name: 'Custom features' }).click();
    const tool = page.getByText('Standoff', { exact: true }).filter({ visible: true });
    // The icon is the package's own picture, not the one that stands in for a missing one.
    await expect.poll(() => tool.locator('xpath=ancestor::button').locator('img').evaluate((img: HTMLImageElement) => img.src.startsWith('blob:') && img.naturalWidth > 0), POLL).toBe(true);
    await tool.click();
    const height = page.getByText('Height', { exact: true }).filter({ visible: true }).locator('xpath=following::input[1]');
    await page.mouse.click(740, 450);
    await height.fill('7');
    await page.getByRole('button', { name: 'Apply', exact: true }).click();
    const saved = async () => (await json(web, 'GET', 'api/files/read?path=disc.part.js')).content;
    await expect.poll(saved, POLL).toMatch(/import \{ standoff \} from '@acme\/kit';[^]*standoff\(base\.endFaces\(\), \{ height: 7 \}\)/);
    await page.getByText('Standoff 1').first().dblclick();
    await height.fill('9');
    await page.getByRole('button', { name: 'Apply', exact: true }).click();
    await expect.poll(saved, POLL).toContain('{ height: 9 }');
    expect((await json(web, 'GET', 'api/scene/summary')).objects.filter((object: any) => object.hasError)).toEqual([]);
  });

  it('hashes what the desktop hashed to the same', async () => {
    const { outputFiles: [bundle] } = await build({
      stdin: { contents: "export { TreeHash } from './server/src/packages/tree-hash.ts';", resolveDir: REPO },
      bundle: true, write: false, format: 'iife', globalName: 'hashing', platform: 'browser', plugins: [EngineBuild.browser], logLevel: 'error',
    });
    const { cases } = JSON.parse(fs.readFileSync(path.join(REPO, 'server/tests/fixtures/conformance/tree-hash-vectors.json'), 'utf8'));
    const hashes = await web.page.evaluate(`(() => { ${bundle.text}
      return ${JSON.stringify(cases)}.map(({ files }) => hashing.TreeHash.ofFiles(files.map(({ path, base64 }) => ({ path, bytes: Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0)) }))));
    })()`);
    expect(hashes).toEqual(cases.map(({ integrity }: { integrity: string }) => integrity));
  });

  it('asked nobody but its own site, and broke none of its rules', () => {
    // A project's own feature has no icon in the site either, which the page finds out by asking.
    expect(web.troubles.filter((trouble) => !/^404 .*\/icons\/@acme\/kit:\w+\.png$/.test(trouble) && !WebPage.LOOK_FOR_UPDATES.test(trouble))).toEqual([]);
  });
});

/** An answer whose text is JSON, read. */
function readable({ answer, ...rest }: { status: number; type: string; answer: string }): object {
  return { ...rest, answer: /json/.test(rest.type) ? JSON.parse(answer) : answer };
}
