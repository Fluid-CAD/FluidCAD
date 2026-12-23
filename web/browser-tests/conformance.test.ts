import type { Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BROWSER, openBrowser, serveSite } from './browser.ts';
import { DesktopEngine } from './desktop-engine.ts';
import { Comparison, json } from './engine.ts';
import { ConformanceProject } from './models.ts';
import { WebPage } from './web-page.ts';

// The engine in the page against the desktop's: the same project, rendered
// by both, and all that either says of it compared.

const project = new ConformanceProject();

describe(`the engine in ${BROWSER}`, () => {
  let browser: Browser;
  let site: Awaited<ReturnType<typeof serveSite>>;
  let web: WebPage;
  let desktop: DesktopEngine;

  beforeAll(async () => {
    [site, browser, desktop] = await Promise.all([serveSite(), openBrowser(), DesktopEngine.start(project.files)]);
    web = await WebPage.open(browser, site.url, { name: 'conformance', files: project.files }).then((page) => page.ready());
  });

  afterAll(async () => {
    await browser?.close();
    await desktop?.stop();
    await site?.close();
  });

  const answers = (model: string) => Promise.all([web, desktop].map(async (engine) => Comparison.plain({
    scene: await engine.render(model),
    summary: await json(engine, 'GET', 'api/scene/summary'),
    shapes: await json(engine, 'GET', 'api/scene/shapes'),
  }, engine.root)));

  it.each([...project.models, 'errors/failed-feature.part.js'])('renders %s as the desktop does', async (model) => {
    const [got, wanted] = await answers(model);
    expect(wanted.scene.absPath).toBe(`/${model}`);
    expect(process.env.ALL_EXAMPLES ? null : wanted.scene.compileError ?? null).toBeNull();
    expect(Comparison.differences(got, wanted)).toEqual([]);
  });

  it('says which feature could not be built, and builds the others', async () => {
    const [{ summary }] = await answers('errors/failed-feature.part.js');
    expect(summary.objects.filter((object: any) => object.hasError)).toMatchObject([{ kind: 'fillet', sourceLocation: { line: 10 } }]);
    expect(summary.objects.at(-1)).toMatchObject({ kind: 'cylinder', visible: true });
  });

  it('asks for a package the project does not have', async () => {
    const [{ scene: { compileError } }, desktops] = await answers('errors/missing-package.part.js');
    expect(compileError.packageProblems).toMatchObject([{ code: 'not-pinned', name: '@nobody/gears' }]);
    expect(compileError).toEqual(desktops.scene.compileError);
  });

  // The desktop's words are its bundler's, which often names no line.
  it.each([
    ['syntax', { line: 4, column: 17 }, 'Unexpected token'],
    ['undefined-name', { line: 5 }, 'heigth'],
    ['missing-file', { line: 2 }, "Cannot find module './nowhere.js'"],
    ['missing-export', { line: 5 }, 'tooThick'],
    // Of the call in the model, as a statement made by an imported function is.
    ['imported-throw', { line: 5 }, 'A wall of 1 mm is too thin.'],
  ])('places the error of %s', async (name, place, message) => {
    const [{ scene: { compileError } }, desktops] = await answers(`errors/${name}.part.js`);
    expect(compileError.message).toContain(message);
    expect(compileError.sourceLocation).toMatchObject({ filePath: `/errors/${name}.part.js`, ...place });
    // WebKit points at the end of a name that is not there, not at its start.
    expect(desktops.scene.compileError.sourceLocation?.line ?? place.line).toBe(place.line);
  });

  // Monaco throws of its own accord over as many files as all the examples are.
  it.skipIf(process.env.ALL_EXAMPLES)('asked nobody but its own site for it, and broke none of its rules', () => {
    // A project's own feature has no icon in the site, which the page finds out by asking.
    expect(web.troubles.filter((trouble) => !/^404 .*\/icons\/(standoff|fastener|twist|gear|vent-grid)\.png$/.test(trouble))).toEqual([]);
  });
});
