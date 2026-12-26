import type { Browser, BrowserContext, Page } from 'playwright';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { EngineBuild } from '../engine-build.ts';
import { BROWSER, openBrowser } from './browser.ts';
import { PLATE } from './plate.ts';
import { POLL, ProjectTab } from './project-tab.ts';
import { SiteCopy } from './site-copy.ts';
import { WebPage } from './web-page.ts';

// The site without a network, by its service worker: what was opened once
// opens again, isolated as before, and half of a version never does.

const CURRENT = `v${EngineBuild.version}`;
const LONG = { timeout: 60_000 };

describe(`the site without a network in ${BROWSER}`, () => {
  let browser: Browser;
  let site: SiteCopy;
  let context: BrowserContext;

  beforeAll(async () => {
    [site, browser] = await Promise.all([SiteCopy.start(), openBrowser()]);
  });

  afterAll(async () => {
    await browser?.close();
    await site?.close();
  });

  afterEach(async ({ task }) => {
    if (task.result?.state === 'fail') {
      await context.pages().at(-1)?.screenshot({ path: `${import.meta.dirname}/out/${BROWSER}-${task.name.replace(/\W+/g, '-')}.png` }).catch(() => {});
    }
    await context.close();
    site.breaks = () => false;
  });

  /** A browser with the plate for a project in every editor, which needs no storage. */
  const newContext = async () => {
    context = await browser.newContext({ ...WebPage.CONTEXT, serviceWorkers: 'allow' });
    await context.addInitScript(({ files }) => {
      if (location.pathname !== '/') {
        window.fluidcadProject = { name: 'plate', files };
      }
    }, { files: Object.fromEntries(Object.entries(PLATE).map(([path, content]) => [path, { content }])) });
  };
  /** The folders the browser has whole copies of. */
  const whole = (page: Page) => page.evaluate(async () => {
    const found: string[] = [];
    for (const name of await caches.keys()) {
      if ((await (await caches.open(name)).keys()).some(({ url }) => url.endsWith('/~whole'))) {
        found.push(/^fluidcad-1 ([^@]*)@/.exec(name)![1]);
      }
    }
    return found.sort();
  });
  const isIsolated = (page: Page) => page.evaluate(() => crossOriginIsolated);
  const isOffline = async (url: string) => {
    await expect(fetch(url)).rejects.toThrow();
  };

  it('opens and is reloaded, the editor and the start page, once it was open for a moment', async () => {
    await newContext();
    site.sent.length = 0;
    const tab = await ProjectTab.open(context, site, site.editor);
    await tab.web.ready();
    const shown = site.sent.slice();
    await expect.poll(() => whole(tab.page), LONG).toEqual(['', CURRENT]);
    const megabytes = (sent: typeof shown) => `${sent.length} files, ${(sent.reduce((sum, { bytes }) => sum + bytes, 0) / 1e6).toFixed(1)} MB`;
    console.log(`${BROWSER}: until the model is on screen ${megabytes(shown)}, all of it ${megabytes(site.sent)}`);
    // What the page had loaded is had from the browser itself, not a second time: but for
    // the kernel, which is too large for the cache of a browser that keeps it in memory, as a test's does.
    // Playwright's WebKit has no such cache at all: a file comes as often as it is asked for.
    const large = BROWSER === 'webkit' ? [] : site.sent.filter(({ path, bytes }) => bytes > 1e6 && !path.includes('/kernel-')).map(({ path }) => path);
    expect(large.filter((path, index) => large.indexOf(path) !== index)).toEqual([]);

    await site.down();
    await isOffline(site.url);
    await tab.page.reload();
    await tab.web.ready();
    expect(await isIsolated(tab.page)).toBe(true);
    await tab.page.reload();
    await tab.web.ready();
    await tab.showCode();
    await tab.page.goto(site.url);
    await tab.page.getByRole('region', { name: 'Samples' }).waitFor();
    expect(await isIsolated(tab.page)).toBe(true);
    // A tab of its own, with nothing of the first one's in memory.
    await tab.page.close();
    const other = await ProjectTab.open(context, site, `${site.editor}?project=some`);
    await other.web.ready();
    expect(other.web.troubles).toEqual([]);

    await site.up();
    site.sent.length = 0;
    await other.page.reload();
    await other.web.ready();
    await other.page.waitForTimeout(3_000);
    console.log(`${BROWSER}: a second visit ${megabytes(site.sent)}: ${site.sent.map(({ path }) => path).join(' ')}`);
    expect(site.sent.reduce((sum, { bytes }) => sum + bytes, 0)).toBeLessThan(200_000);
  }, 180_000);

  it('does not open a version that was cut short, says so, and has the rest of it later', async () => {
    await newContext();
    site.breaks = (path) => path.endsWith('/editor-types/occt.json');
    const tab = await ProjectTab.open(context, site, site.editor);
    await tab.web.ready();
    await tab.page.evaluate(() => navigator.serviceWorker.ready);
    await expect.poll(async () => tab.page.evaluate(async () => (await Promise.all((await caches.keys()).map(async (name) => (await (await caches.open(name)).keys()).length))).reduce((a, b) => a + b, 0)), LONG).toBeGreaterThan(150);
    expect(await whole(tab.page)).not.toContain(CURRENT);

    await site.down();
    await tab.page.reload().catch(() => {});
    await tab.page.getByRole('heading', { name: `FluidCAD ${EngineBuild.version} cannot be reached` }).waitFor();
    await site.up();
    site.breaks = () => false;
    site.sent.length = 0;
    await tab.page.getByRole('link', { name: 'Try again' }).click();
    await tab.web.ready();
    await expect.poll(() => whole(tab.page), LONG).toEqual(['', CURRENT]);
    await site.down();
    await tab.page.reload();
    await tab.web.ready();
    await site.up();
  }, 180_000);

  // Playwright's WebKit keeps no projects.
  it.skipIf(BROWSER === 'webkit')('opens a sample nobody opened before', async () => {
    context = await browser.newContext({ ...WebPage.CONTEXT, serviceWorkers: 'allow' });
    const tab = await ProjectTab.open(context, site);
    const open = async (title: string) => {
      await tab.page.getByRole('region', { name: 'Samples' }).getByRole('button', { name: title }).click();
      await tab.ready();
    };
    await open('Lantern');
    await expect.poll(() => whole(tab.page), LONG).toEqual(['', CURRENT]);
    await site.down();
    await tab.page.goto(site.url);
    await open('Toggle clamp');
    expect(await tab.page.title()).toBe('Toggle clamp - FluidCAD');
    await site.up();
  }, 180_000);

  it('says so where nothing of it is there yet', async () => {
    await newContext();
    const page = await context.newPage();
    await page.goto(site.url);
    await expect.poll(() => whole(page), LONG).toEqual(['']);
    await site.down();
    await page.goto(`${site.editor}?project=some`);
    await page.getByRole('heading', { name: /cannot be reached/ }).waitFor();
    await page.getByRole('link', { name: 'All projects' }).click();
    await page.getByRole('region', { name: 'Samples' }).waitFor();
    await site.up();
  }, 120_000);

  // The last one: the site stays without from here on.
  it('is rid of its service worker, and of all it kept, at the first visit after the site has it off', async () => {
    await newContext();
    const page = await context.newPage();
    await page.goto(site.url);
    await expect.poll(() => whole(page), LONG).toEqual(['']);
    await site.switchOff();
    await page.goto(site.url);
    const left = () => page.evaluate(async () => [(await navigator.serviceWorker.getRegistrations()).length, (await caches.keys()).length]);
    await expect.poll(left, LONG).toEqual([0, 0]);
    await page.reload();
    await page.getByRole('region', { name: 'Samples' }).waitFor();
    expect(await page.evaluate(() => [navigator.serviceWorker.controller, crossOriginIsolated])).toEqual([null, true]);
  }, 120_000);
});
