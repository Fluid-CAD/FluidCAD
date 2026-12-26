import type { Browser, BrowserContext } from 'playwright';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SAMPLES } from '../samples/catalog.ts';
import { BROWSER, openBrowser, serveSite, type Site } from './browser.ts';
import { POLL, ProjectTab } from './project-tab.ts';
import { WebPage } from './web-page.ts';

// The samples on the start page, each opened as a visitor opens it, and
// built by this version's engine. Playwright's WebKit for Linux keeps no
// project, so there are none in it.

describe.skipIf(BROWSER === 'webkit')(`the samples in ${BROWSER}`, () => {
  let browser: Browser;
  let site: Site;
  let context: BrowserContext;
  let tab: ProjectTab;

  beforeAll(async () => {
    [site, browser] = await Promise.all([serveSite(), openBrowser()]);
    context = await browser.newContext(WebPage.CONTEXT);
  });

  // A tab for each, so that none leaves a page that is still loading.
  beforeEach(async () => {
    tab = await ProjectTab.open(context, site);
    await samples().waitFor();
  });

  afterEach(async () => {
    const { troubles } = tab.web;
    await tab.page.close();
    expect(troubles).toEqual([]);
  });

  afterAll(async () => {
    await browser?.close();
    await site?.close();
  });

  const samples = () => tab.page.getByRole('region', { name: 'Samples' });
  const sample = (title: string) => samples().getByRole('button', { name: title });

  it('are what a first visit shows, each with its picture', async () => {
    expect(await samples().getByRole('button').count()).toBe(SAMPLES.length);
    expect(await tab.page.getByText('No projects yet').isVisible()).toBe(false);
    const widths = () => samples().locator('img').evaluateAll((images) => images.map((image) => (image as HTMLImageElement).naturalWidth));
    await expect.poll(async () => (await widths()).filter((width) => width > 0).length, POLL).toBe(SAMPLES.length);
  });

  it.each(SAMPLES)('“$title” opens on its model, which builds without an error', async ({ title, main }) => {
    await sample(title).click();
    await tab.ready();
    const scene = (await tab.web.messages()).findLast(({ type }) => type === 'scene-rendered');
    expect(scene.absPath.split('/').at(-1)).toBe(main);
    expect(scene.compileError ?? null).toBeNull();
    expect(scene.result.length).toBeGreaterThan(0);
    expect(scene.result.filter((row: any) => row.hasError).map((row: any) => row.errorMessage)).toEqual([]);
    expect(await tab.page.title()).toBe(`${title} - FluidCAD`);
  });

  // The page's editor is there first then, and asks for the model before there is an engine to build it.
  it('open without an error where the engine takes its time', async () => {
    const { page } = tab;
    let isEngineThere = false;
    await page.route(/\/kernel-[^/]+\/.*\.wasm$/, async (route) => {
      await page.locator('.monaco-editor').first().waitFor({ state: 'attached' });
      await page.waitForTimeout(1500);
      isEngineThere = true;
      await route.continue();
    });
    await sample('Lantern').click();
    await tab.ready();
    const scenes = (await tab.web.messages()).filter(({ type }) => type === 'scene-rendered');
    expect(scenes.map(({ compileError }) => compileError?.message)).toEqual([undefined]);
    expect(isEngineThere).toBe(true);
    expect(await page.getByText('Solid 1', { exact: true }).isVisible()).toBe(true);
  });

  it('are below the projects once there are some', async () => {
    const card = await tab.card(SAMPLES[0].title).boundingBox();
    expect((await samples().boundingBox())!.y).toBeGreaterThan(card!.y + card!.height);
  });

  it('open the copy there is', async () => {
    const { title } = SAMPLES[0];
    const copy = await tab.card(title).getAttribute('data-project-path');
    await sample(title).click();
    await tab.ready();
    expect(tab.id).toBe(copy);
  });
});
