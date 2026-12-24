import type { Browser } from 'playwright';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { BROWSER, openBrowser, serveSite, type Site } from './browser.ts';
import { json } from './engine.ts';
import { PLATE } from './plate.ts';
import { WebPage } from './web-page.ts';

// The site itself: what it offers, and what it does when its engine cannot be
// there or is gone.

const POLL = { timeout: 15_000 };

describe(`the site in ${BROWSER}`, () => {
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

  it('goes from the editor to the start page when no project is asked for', async () => {
    web = await WebPage.open(browser, site.editor);
    await web.page.waitForURL(site.url);
    await web.page.getByRole('region', { name: /projects/i }).waitFor();
    expect(web.troubles).toEqual([]);
  });

  it('offers only what its engine has', async () => {
    const asked = Date.now();
    web = await (await WebPage.open(browser, site.editor, { name: 'plate', files: PLATE })).ready();
    console.log(`${BROWSER} ${browser.version()}: first render after ${Date.now() - asked} ms`);
    const { page } = web;
    expect((await json(web, 'GET', 'api/health')).has).toEqual({ hub: true, account: false, agent: false, pages: false });
    await page.getByRole('button', { name: 'Code editor' }).waitFor();
    expect(await page.getByRole('button', { name: 'FluidCAD Hub' }).isVisible()).toBe(true);
    expect(await page.getByRole('button', { name: 'Agent' }).isVisible()).toBe(false);
    await page.getByRole('button', { name: 'Settings' }).click();
    const tabs = page.locator('[data-tab]').filter({ visible: true });
    expect(await tabs.evaluateAll((buttons) => buttons.map((tab) => (tab as HTMLElement).dataset.tab)))
      .toEqual(['appearance', 'editor', 'sketch', 'timeline', 'units', 'materials', 'packages', 'advanced']);
    expect(web.troubles).toEqual([]);
  });

  it('notices an engine that is gone, and starts another over the same files', async () => {
    web = await (await WebPage.open(browser, site.editor, { name: 'plate', files: PLATE })).ready();
    const { page } = web;
    expect((await web.ask('POST', 'api/files/write', { path: 'sizes.params.js', content: PLATE['sizes.params.js'].replace('60', '90') })).status).toBe(200);
    const [engine] = page.workers().filter((worker) => worker.url().includes('/engine/'));
    await expect.poll(async () => (await web!.messages()).filter(({ type }) => type === 'scene-rendered').length, POLL).toBeGreaterThan(1);
    await engine.evaluate(() => self.close()).catch(() => {});
    const restart = page.getByRole('button', { name: 'Restart engine' });
    await restart.waitFor();
    const from = await web.told();
    await restart.click();
    await expect.poll(async () => (await web!.messages(from)).some(({ type }) => type === 'scene-rendered'), { timeout: 30_000 }).toBe(true);
    expect((await json(web, 'GET', 'api/files/read?path=sizes.params.js')).content).toContain('90');
    await expect.poll(() => restart.count(), POLL).toBe(0);
  });

  it('says what is missing where the page may not share memory', async () => {
    web = await WebPage.open(browser, 'about:blank', { name: 'plate', files: PLATE });
    const { page } = web;
    await page.route(site.editor, async (route) => {
      const answer = await route.fetch();
      const { 'cross-origin-embedder-policy': _, ...headers } = answer.headers();
      await route.fulfill({ response: answer, headers });
    });
    await page.goto(site.editor);
    await page.getByText('this page may not share memory between threads').waitFor();
    expect(page.workers()).toEqual([]);
  });
});
