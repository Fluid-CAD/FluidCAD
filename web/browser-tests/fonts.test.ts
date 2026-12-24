import type { Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { renamedFont } from '../../lib/tests/helpers/font-files.ts';
import { BROWSER, openBrowser, serveSite } from './browser.ts';
import { DesktopEngine } from './desktop-engine.ts';
import { Comparison, json, type Engine } from './engine.ts';
import { PLATE } from './plate.ts';
import { WebPage } from './web-page.ts';

// The fonts of a text in the page: the site's own, which come when they are
// first used, and the project's, which come and go while it is open. What the
// desktop makes of the same files is the measure.

const POLL = { timeout: 30_000 };
const BRAND = 'Homestead1 Mono';

const lettered = (font: string) => `import { extrude, sketch, text } from 'fluidcad/core';

sketch('xy', () => {
  text('Agß 1').size(10)${font};
});
extrude(2);
`;

const FILES = {
  'init.js': `import { init } from 'fluidcad';\n\nexport default await init();\n`,
  'a-plain.part.js': `import { cylinder } from 'fluidcad/core';\n\ncylinder(5, 5);\n`,
  'default.part.js': lettered(''),
  'serif.part.js': lettered(".font('Liberation Serif')"),
  'brand.part.js': lettered(`.font('${BRAND}')`),
};

describe(`fonts in ${BROWSER}`, () => {
  let browser: Browser;
  let site: Awaited<ReturnType<typeof serveSite>>;
  let web: WebPage;
  let desktop: DesktopEngine;

  beforeAll(async () => {
    [site, browser, desktop] = await Promise.all([serveSite(), openBrowser(), DesktopEngine.start(FILES)]);
    web = await WebPage.open(browser, site.url, { name: 'conformance', files: FILES }).then((page) => page.ready());
  });

  afterAll(async () => {
    await browser?.close();
    await desktop?.stop();
    await site?.close();
  });

  /** The font files the page asked for so far. */
  const fetched = () => web.requests.filter((url) => url.endsWith('.ttf')).map((url) => url.split('/').at(-1));
  const both = <T>(ask: (engine: WebPage | DesktopEngine) => Promise<T>) => Promise.all([web, desktop].map(ask));
  /** What there is of the shown model, its solids measured. */
  const shown = async (engine: Engine & { root: string }) => {
    const summary = await json(engine, 'GET', 'api/scene/summary');
    const { shapes } = await json(engine, 'GET', 'api/scene/shapes');
    const solids = shapes.filter(({ type }: { type: string }) => type === 'solid');
    const measured = await Promise.all(solids.map(({ shapeId }: { shapeId: string }) => json(engine, 'GET', `api/shape-properties?shapeId=${shapeId}`)));
    // What was built now and what is of an earlier render is each engine's own story.
    summary.objects.forEach((object: { fromCache?: boolean }) => delete object.fromCache);
    return Comparison.plain({ summary, shapes, measured }, engine.root);
  };
  const warningsOf = async (engine: Engine) => {
    const { objects } = await json(engine, 'GET', 'api/scene/summary');
    return objects.flatMap(({ warnings = [] }: { warnings?: string[] }) => warnings);
  };

  it('fetches a font when a text is first set in it, and once', async () => {
    await web.render('a-plain.part.js');
    expect(fetched()).toEqual([]);
    await web.render('default.part.js');
    expect(fetched()).toEqual(['LiberationSans-Regular.ttf']);
    await web.render('a-plain.part.js');
    await web.render('default.part.js');
    expect(fetched()).toEqual(['LiberationSans-Regular.ttf']);
  });

  it('puts no other font in place of one that did not come, and has it on the next render', async () => {
    await web.page.route('**/LiberationSerif-Regular.ttf', (route) => route.fulfill({ status: 503 }));
    const errors = async () => (await json(web, 'GET', 'api/scene/summary')).objects.filter((object: any) => object.hasError);
    await web.render('serif.part.js');
    expect(JSON.stringify(await errors())).toContain('LiberationSerif-Regular.ttf could not be loaded: the server answered 503');
    await web.page.unroute('**/LiberationSerif-Regular.ttf');
    await web.ask('POST', 'api/files/write', { path: 'serif.part.js', content: `${FILES['serif.part.js']}\n` });
    await web.render('serif.part.js');
    expect(await errors()).toEqual([]);
    await desktop.ask('POST', 'api/files/write', { path: 'serif.part.js', content: `${FILES['serif.part.js']}\n` });
    await desktop.render('serif.part.js');
    const [got, wanted] = await both(shown);
    expect(Comparison.differences(got, wanted)).toEqual([]);
  });

  it('says that another font stands in for one that is not there', async () => {
    await both((engine) => engine.render('brand.part.js'));
    const [got, wanted] = await both(shown);
    expect(Comparison.differences(got, wanted)).toEqual([]);
    expect(await warningsOf(web)).toEqual([expect.stringContaining(`no font "${BRAND}" here that can be used, so the text is set in "Liberation Sans"`)]);
  });

  it('sets the text in the project\'s font once its file is there, and in the stand-in once it is gone', async () => {
    const before = await shown(web);
    const data = Buffer.from(renamedFont('LiberationMono-Regular.ttf', 'Homestead1')).toString('base64');
    await both((engine) => engine.ask('POST', 'api/files/write-binary', { path: 'fonts/brand.ttf', data }));
    await expect.poll(() => both(warningsOf), POLL).toEqual([[], []]);
    const [got, wanted] = await both(shown);
    expect(Comparison.differences(got, wanted)).toEqual([]);
    expect(Comparison.differences(got, before)).not.toEqual([]);
    const [fonts, desktops] = await both((engine) => json(engine, 'GET', 'api/fonts'));
    expect(fonts.fonts).toEqual([
      { family: BRAND, source: 'project', files: ['fonts/brand.ttf'] },
      ...['Mono', 'Sans', 'Serif'].map((kind) => ({ family: `Liberation ${kind}`, source: 'bundled' })),
    ]);
    expect(desktops.fonts[0]).toEqual(fonts.fonts[0]);

    await both((engine) => engine.ask('POST', 'api/files/delete', { path: 'fonts/brand.ttf' }));
    await expect.poll(async () => (await both(warningsOf)).map((warnings) => warnings.length), POLL).toEqual([1, 1]);
    expect(Comparison.differences(await shown(web), before)).toEqual([]);
  });

  it('draws the outline of a text being typed, and measures one being imported, as the desktop does', async () => {
    const axis = (x: number, y: number, z: number) => ({ x, y, z });
    const preview = { text: 'Ab', position: [0, 0], plane: { origin: axis(0, 0, 0), normal: axis(0, 0, 1), xDirection: axis(1, 0, 0) }, options: { size: 10, font: 'Liberation Sans', weight: 700 } };
    const texts = [{ families: ['Arial', 'sans-serif'], bold: false, italic: true, lines: ['Wide'] }, { families: ['serif'], bold: true, italic: false, lines: ['Wide'] }];
    const [got, wanted] = await both(async (engine) => ({
      preview: await json(engine, 'POST', 'api/text-preview', preview),
      measures: (await json(engine, 'POST', 'api/font-measure', { texts })).measures,
    }));
    expect(got.preview.polylines.length).toBeGreaterThan(10);
    expect(Comparison.differences(got.preview, wanted.preview)).toEqual([]);
    expect(got.measures.map(({ family }: { family: string }) => family)).toEqual(['Liberation Sans', 'Liberation Serif']);
    expect(got.measures).toEqual(wanted.measures);
  });

  it('has a font file chosen in the Text dialog put in the project, and the text set in it', async () => {
    const other = await WebPage.open(browser, site.url, { name: 'plate', files: PLATE }).then((page) => page.ready());
    const { page } = other;
    await page.getByRole('button', { name: 'Text', exact: true }).click();
    const row = page.locator('[data-role="font"]').filter({ visible: true });
    await expect.poll(() => row.locator('option').allTextContents(), POLL).toEqual(['Default', 'Liberation Mono', 'Liberation Sans', 'Liberation Serif']);
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Add font file…' }).click();
    await (await chooser).setFiles({ name: 'Brand.ttf', mimeType: 'font/ttf', buffer: Buffer.from(renamedFont('LiberationMono-Regular.ttf', 'Homestead1')) });
    await expect.poll(() => row.inputValue(), POLL).toBe(BRAND);
    expect(await row.locator('optgroup').evaluateAll((groups) => groups.map((group) => (group as HTMLOptGroupElement).label))).toEqual(['In this project', 'Included with FluidCAD']);
    await page.getByRole('button', { name: 'Apply', exact: true }).click();
    await expect.poll(async () => (await json(other, 'GET', 'api/files/read?path=plate.part.js')).content, POLL).toContain(`.font('${BRAND}')`);
    expect((await json(other, 'GET', 'api/files/tree')).files.map(({ path }: { path: string }) => path)).toContain('fonts/Brand.ttf');
    expect(await warningsOf(other)).toEqual([]);
    expect(other.troubles).toEqual([]);
    await other.close();
  });

  it('asked nobody but its own site, and broke none of its rules', () => {
    expect(web.troubles.filter((trouble) => !trouble.startsWith('503 for'))).toEqual([]);
  });
});
