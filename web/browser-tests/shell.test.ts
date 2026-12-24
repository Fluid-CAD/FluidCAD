import type { Browser, Page } from 'playwright';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { BROWSER, openBrowser, serveSite, type Site } from './browser.ts';
import { json } from './engine.ts';
import { PLATE } from './plate.ts';
import { WebPage } from './web-page.ts';

// What surrounds the project: its menu, the settings, what is said of the
// agent, the pages of words, and what the app is installed as.

const POLL = { timeout: 15_000 };

describe(`around the project in ${BROWSER}`, () => {
  let browser: Browser;
  let site: Site;
  let web: WebPage | null = null;

  beforeAll(async () => {
    [site, browser] = await Promise.all([serveSite(), openBrowser()]);
  });

  afterEach(async () => {
    await web?.close();
    web = null;
  });

  afterAll(async () => {
    await browser?.close();
    await site?.close();
  });

  const openPlate = async () => {
    web = await (await WebPage.open(browser, site.editor, { name: 'plate', files: PLATE })).ready();
    return web.page;
  };
  const openMenu = (page: Page) => page.locator('[data-ref="project"]').click();
  /** The keys the menu shows, whatever the system: Playwright's WebKit says it is a Mac. */
  const mainKey = async (page: Page) => (await page.evaluate(() => /Mac|iPhone|iPad/.test(navigator.platform)) ? 'Meta' : 'Control');

  it('says that the agent is in the desktop version', async () => {
    const page = await openPlate();
    await page.getByRole('button', { name: 'Agent', exact: true }).click();
    const panel = page.getByRole('complementary', { name: 'Agent' });
    await panel.getByText('The agent is available only in the desktop version').waitFor();
    await page.getByRole('button', { name: 'Code editor' }).click();
    await panel.waitFor({ state: 'hidden' });
    expect(web!.troubles).toEqual([]);
  });

  it('has the desktop\'s commands in the project\'s menu, and their keys', async () => {
    const page = await openPlate();
    await openMenu(page);
    await page.getByRole('button', { name: 'Export…' }).click();
    const stepOffer = page.getByRole('radio', { name: 'STEP' });
    await stepOffer.waitFor();
    await page.getByRole('button', { name: 'Cancel' }).filter({ visible: true }).click();
    await stepOffer.waitFor({ state: 'hidden' });
    // The page has these to itself: the browser would save it, or print it.
    await page.keyboard.press(`${await mainKey(page)}+p`);
    await page.getByPlaceholder('Open or create a file…').waitFor();
    await page.keyboard.press('Escape');

    const from = await web!.told();
    await openMenu(page);
    await page.getByRole('button', { name: 'Restart engine' }).click();
    await expect.poll(async () => (await web!.messages(from)).some(({ type }) => type === 'scene-rendered'), { timeout: 30_000 }).toBe(true);
    expect(web!.troubles).toEqual([]);
  });

  it('says how to give a project its engine, which works', async () => {
    const { 'init.js': _, ...files } = PLATE;
    web = await (await WebPage.open(browser, site.editor, { name: 'plate', files })).ready();
    const { page } = web;
    const reason = page.getByText('This project has no init.js').filter({ visible: true }).first();
    await reason.waitFor();
    expect(await reason.textContent()).not.toContain('npx');
    await openMenu(page);
    await page.getByRole('button', { name: 'New or open file…' }).click();
    await page.getByPlaceholder('Open or create a file…').fill('init.js');
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await web!.ask('GET', 'api/files/read?path=init.js')).status, POLL).toBe(200);

    const from = await web.told();
    await openMenu(page);
    await page.getByRole('button', { name: 'Restart engine' }).click();
    await expect.poll(async () => (await web!.messages(from)).some(({ type, compileError, result }) => type === 'scene-rendered' && !compileError && result.length > 0), { timeout: 30_000 }).toBe(true);
    await reason.waitFor({ state: 'hidden' });
  });

  it('opens the privacy notice from the menu', async () => {
    const page = await openPlate();
    await openMenu(page);
    const [opened] = await Promise.all([page.context().waitForEvent('page'), page.getByRole('button', { name: 'Privacy' }).click()]);
    await opened.waitForURL(`${site.url}privacy/`);
    await opened.getByText('Anonymous analytics').first().waitFor();
    await opened.close();
  });

  it('keeps every setting for the next engine and the next visit', async () => {
    const page = await openPlate();
    const before = await json(web!, 'GET', 'api/preferences');
    await page.getByRole('button', { name: 'Settings' }).click();
    const dialog = page.getByRole('dialog').filter({ visible: true });
    const tab = (name: string) => dialog.locator(`[data-tab="${name}"]`).click();
    /** The label is above it, and is not said to be its. */
    const field = (label: string) => dialog.locator('label', { hasText: label }).filter({ visible: true }).locator('+ *');
    await tab('appearance');
    await dialog.getByRole('button', { name: 'Light' }).click();
    await tab('editor');
    await field('Font size (px)').fill('17');
    await dialog.getByLabel('Word wrap').click();
    await dialog.getByLabel('Open the editor at startup').click();
    await tab('sketch');
    await field('Snap radius (px)').fill('13');
    await field('Pick radius (px)').fill('9');
    await tab('timeline');
    await dialog.getByLabel('Show constraints').click();
    await dialog.getByLabel('Show regions').click();
    await tab('units');
    await field('Unit for new projects').selectOption('in');
    await tab('materials');
    await dialog.locator('[data-ref="name"]').fill('Bog oak');
    await dialog.locator('[data-ref="density"]').fill('0.9');
    await dialog.getByRole('button', { name: 'Add', exact: true }).click();
    await tab('advanced');
    await field('Maximum workers count').fill('2');
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    const settings = async () => {
      const now = await json(web!, 'GET', 'api/preferences');
      return Object.fromEntries(Object.keys(now).filter((name) => JSON.stringify(now[name]) !== JSON.stringify(before[name])).map((name) => [name, now[name]]));
    };
    const changed = {
      theme: 'fluidcad-light',
      editorFontSize: 17,
      editorWordWrap: !before.editorWordWrap,
      editorOpen: !before.editorOpen,
      snapRadiusPx: 13,
      pickRadiusPx: 9,
      timelineShowConstraints: !before.timelineShowConstraints,
      timelineShowRegions: !before.timelineShowRegions,
      defaultProjectUnit: 'in',
      maxWorkers: 2,
      materials: { 'bog-oak': { name: 'Bog oak', density: 0.9 } },
    };
    await expect.poll(settings, POLL).toEqual(changed);
    await page.reload();
    await web!.ready();
    expect(await settings()).toEqual(changed);
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('fluidcad-light');
    expect(web!.troubles).toEqual([]);
  });

  it('leads to it from the start page, and is an app a browser can install', async () => {
    web = await WebPage.open(browser, site.url);
    const { page } = web;
    const [opened] = await Promise.all([page.context().waitForEvent('page'), page.getByRole('link', { name: 'Privacy', exact: true }).click()]);
    await opened.getByText('Anonymous analytics').first().waitFor();
    await opened.close();
    expect(await page.getByRole('link', { name: 'OpenCascade source' }).getAttribute('href')).toBe('https://github.com/Fluid-CAD/opencascade.js');
    const manifest = await page.evaluate(async () => {
      const { href } = document.querySelector<HTMLLinkElement>('link[rel="manifest"]')!;
      const answer = await fetch(href);
      return { type: answer.headers.get('content-type'), ...await answer.json() };
    });
    expect(manifest).toMatchObject({ type: 'application/manifest+json', name: 'FluidCAD', start_url: './', scope: './', display: 'standalone' });
    if (BROWSER === 'chromium') {
      const devtools = await page.context().newCDPSession(page);
      expect((await devtools.send('Page.getAppManifest')).errors).toEqual([]);
      const { installabilityErrors } = await devtools.send('Page.getInstallabilityErrors');
      // Every test is in a window that keeps nothing, and no such window installs an app.
      expect(installabilityErrors.map(({ errorId }) => errorId).filter((error) => error !== 'in-incognito')).toEqual([]);
    }
    expect(web.troubles).toEqual([]);
  });
});
