import type { Browser, BrowserContext } from 'playwright';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { BROWSER, openBrowser, serveSite, type Site } from './browser.ts';
import type { Files } from './engine.ts';
import { PLATE } from './plate.ts';
import { POLL, ProjectTab } from './project-tab.ts';
import { WebPage } from './web-page.ts';

// An engine that is at one thing for long: the page says so, and the user
// can have another in its place, which is not to hang on the same model.

const DISC = (height: string) => 'import { circle, extrude, part, sketch } from "fluidcad/core"; '
  + `export const disc = part("Disc", () => { sketch("xy", () => { circle([0, 0], 40); }); extrude(${height}); });`;
const ENDLESS = DISC('(() => { let n = 1; while (n > 0) { n = n % 7 + 1; } return n; })()');
const ENDLESS_RECURSION = DISC('(function again(n) { return again(n + 1) + 1; })(0)');
/** Every ball is a statement of its own: many times what the engine gets through before the page says that it is busy. */
const LONG = 'import { part, sphere } from "fluidcad/core"; '
  + 'export const long = part("Long", () => { for (let n = 0; n < 4000; n++) { sphere(20 + n % 7).translate(n * 3, (n * 7) % 90, (n * 13) % 50); } });';
const BUSY = { timeout: 30_000 };

describe(`an engine that is busy for long, in ${BROWSER}`, () => {
  let browser: Browser;
  let site: Site;
  let context: BrowserContext;
  let tab: ProjectTab;

  beforeAll(async () => {
    [site, browser] = await Promise.all([serveSite(), openBrowser()]);
  });

  afterAll(async () => {
    await browser?.close();
    await site?.close();
  });

  afterEach(async ({ task }) => {
    if (task.result?.state === 'fail') {
      await tab.page.screenshot({ path: `${import.meta.dirname}/out/${BROWSER}-${task.name.replace(/\W+/g, '-')}.png` }).catch(() => {});
    }
    await context.close();
  });

  const open = async (model: string) => {
    const files: Files = { 'init.js': PLATE['init.js'], 'fluidcad.json': PLATE['fluidcad.json'], 'disc.part.js': model };
    context = await browser.newContext(WebPage.CONTEXT);
    await context.addInitScript((texts) => {
      window.fluidcadProject = { name: 'disc', files: Object.fromEntries(Object.entries(texts).map(([path, content]) => [path, { content }])) };
    }, files as Record<string, string>);
    tab = await ProjectTab.open(context, site, site.editor);
  };
  const notice = () => tab.page.locator('#fluidcad-engine-notice');
  const isBusy = () => notice().getByText('has been busy for a while').waitFor(BUSY);
  const stop = async () => {
    const from = await tab.web.told();
    await notice().getByRole('button', { name: 'Stop' }).click();
    await notice().getByText('The engine was stopped').waitFor(BUSY);
    // The page is connected to the next one a moment later.
    await expect.poll(async () => (await tab.web.messages(from)).map(({ type }) => type), POLL).toContain('render-held');
  };
  const engines = () => tab.page.workers().filter((worker) => worker.url().includes('/engine/worker-')).length;

  it('is stopped as the page has only just opened, and the model can be mended', async () => {
    await open(ENDLESS);
    await isBusy();
    await stop();
    await tab.page.waitForTimeout(3_000);
    expect(engines()).toBe(1);
    await tab.showCode();
    await expect.poll(() => tab.code(), POLL).toContain('while (n > 0)');
    expect(await notice().getByText('The engine was stopped').isVisible()).toBe(true);
    await tab.type(DISC('9'));
    await expect.poll(() => tab.size(), BUSY).toEqual([40, 40, 9]);
    expect(await notice().isVisible()).toBe(false);
    expect(tab.web.troubles).toEqual([]);
  });

  it('is stopped with text that is not saved, which stays, is saved without a render, and is rendered when asked', async () => {
    await open(DISC('10'));
    await tab.web.ready();
    await tab.type(ENDLESS);
    await isBusy();
    // What the user does meanwhile waits for the next engine.
    await tab.save();
    await stop();
    await expect.poll(() => tab.read('disc.part.js'), POLL).toBe(ENDLESS);
    expect(await tab.code()).toContain('while (n > 0)');
    await tab.save();
    await tab.page.waitForTimeout(2_000);
    expect(await notice().getByText('The engine was stopped').isVisible()).toBe(true);
    await notice().getByRole('button', { name: 'Render now' }).click();
    await isBusy();
    await stop();
    await tab.type(DISC('11'));
    await expect.poll(() => tab.size(), BUSY).toEqual([40, 40, 11]);
    expect(tab.web.troubles).toEqual([]);
  }, 120_000);

  it('is not at a recursion without an end: that is an error of the model', async () => {
    await open(DISC('10'));
    await tab.web.ready();
    await tab.type(ENDLESS_RECURSION);
    await tab.page.getByText(/call stack|too much recursion/i).first().waitFor();
    await tab.type(DISC('12'));
    await expect.poll(() => tab.size(), POLL).toEqual([40, 40, 12]);
    expect(await notice().isVisible()).toBe(false);
  });

  it('is left alone by itself, and says nothing more to who waits', async () => {
    await open(LONG);
    await isBusy();
    await notice().getByRole('button', { name: 'Keep waiting' }).click();
    await tab.page.waitForTimeout(3_000);
    expect(await notice().isVisible()).toBe(false);
  });

  it('is stopped in the middle of the kernel', async () => {
    await open(LONG);
    await isBusy();
    await stop();
    await tab.type(DISC('13'));
    await expect.poll(() => tab.size(), BUSY).toEqual([40, 40, 13]);
    expect(tab.web.troubles).toEqual([]);
  });
});
