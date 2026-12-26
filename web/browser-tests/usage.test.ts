import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import JSZip from 'jszip';
import type { Browser, BrowserContext } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BROWSER, NO_HUB, openBrowser, serveSite, type Site } from './browser.ts';
import { PLATE } from './plate.ts';
import { POLL, ProjectTab } from './project-tab.ts';
import { WebPage } from './web-page.ts';

type Reported = { event: string; properties: Record<string, unknown> };

// What the site reports of its use, to a collector on this machine: it says
// nothing at all elsewhere, which the other tests see to. Playwright's WebKit
// for Linux keeps no project.

describe.skipIf(BROWSER === 'webkit')(`the reports on the use of the app in ${BROWSER}`, () => {
  let browser: Browser;
  let site: Site;
  let context: BrowserContext;
  let tab: ProjectTab;
  let collector: http.Server;
  let bodies: string[] = [];

  beforeAll(async () => {
    collector = http.createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(chunk as Buffer);
      }
      bodies.push(`${req.method} ${JSON.stringify(req.headers)}\n${Buffer.concat(chunks)}`);
      res.writeHead(200, { 'Access-Control-Allow-Origin': '*' }).end('{}');
    });
    await new Promise<void>((resolve) => { collector.listen(0, '127.0.0.1', resolve); });
    WebPage.collector = `http://localhost:${(collector.address() as AddressInfo).port}`;
    [site, browser] = await Promise.all([serveSite(NO_HUB, WebPage.collector), openBrowser()]);
    context = await browser.newContext(WebPage.CONTEXT);
    await context.addInitScript(() => { delete (window as { showDirectoryPicker?: unknown }).showDirectoryPicker; });
    tab = await ProjectTab.open(context, site);
  });

  afterAll(async () => {
    WebPage.collector = null;
    await browser?.close();
    await site?.close();
    await new Promise((resolve) => { collector.close(resolve); });
  });

  const reports = (): Reported[] => bodies.flatMap((body) => JSON.parse(body.slice(body.indexOf('\n') + 1)).batch);
  const of = (event: string) => reports().filter((report) => report.event === event).map(({ properties }) => properties);
  const note = () => tab.page.locator('[data-usage-note]');
  const picture = (name: string) => tab.page.screenshot({ path: path.join(import.meta.dirname, 'out', `usage-${name}-${BROWSER}.png`) });

  it('are told of on the first page, once', async () => {
    await note().getByText('Your models are never part of it').waitFor();
    await picture('note');
    await note().getByRole('button').click();
    await expect.poll(() => note().count(), POLL).toBe(0);
  });

  it('say which tools were used, over the start page and the editor, and nothing of the model', async () => {
    const zip = new JSZip();
    Object.entries(PLATE).forEach(([file, text]) => zip.file(file, text));
    await tab.openFile('Hush-hush gadget.zip', await zip.generateAsync({ type: 'nodebuffer' }));
    const { page } = tab;
    await page.locator('canvas').first().waitFor();
    expect(await note().count()).toBe(0);
    // The file ends in a sketch, and opens in it.
    // Firefox may miss a click this soon after the project is there.
    await expect.poll(async () => {
      await tab.button('Finish sketch').click({ timeout: 1000 }).catch(() => {});
      return tab.button('Revolve a sketch around an axis').isVisible();
    }, { ...POLL, interval: 1000 }).toBe(true);
    await tab.button('Revolve a sketch around an axis').click();
    // No sooner than a hand would.
    await tab.button('Apply').waitFor();
    await page.waitForTimeout(200);
    await page.keyboard.press('Escape');
    await tab.button('Extrude a sketch or a face').click();
    await page.getByRole('textbox', { name: 'Distance' }).fill('8');
    await tab.button('Apply').click();
    await expect.poll(async () => (await tab.web.ask('GET', 'api/files/read?path=plate.part.js')).body, POLL).toContain('extrude(8');
    await tab.toStart();

    await expect.poll(() => of('page left').map((left) => left.page), POLL).toEqual(['start', 'editor']);
    expect(of('visit started')).toMatchObject([{ visit: 'first', last_tool: null, browser: BROWSER === 'firefox' ? 'firefox' : 'chrome' }]);
    expect(of('project opened')).toMatchObject([{ from: 'zip' }]);
    expect(of('tool dropped')).toMatchObject([{ tool: 'part:revolve' }]);
    expect(of('tool used')).toMatchObject([{ tool: 'part:extrude', times: 1, refused: 0 }]);
    expect(new Set(reports().map(({ properties }) => properties.distinct_id)).size).toBe(1);

    const all = bodies.join('\n');
    for (const secret of ['gadget', 'plate', 'sizes', 'Width', site.url, tab.web.requests.find((url) => url.includes('project='))!, new RegExp('cookie|referer', 'i')]) {
      expect(all).not.toMatch(secret instanceof RegExp ? secret : new RegExp(secret.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'));
    }
    expect(tab.web.troubles).toEqual([]);
  });

  // Which stands between the page and the network, and lets go of what a page asks for as it closes.
  it('arrive from a page that is left while the service worker is there', async () => {
    const worked = await browser.newContext({ ...WebPage.CONTEXT, serviceWorkers: 'allow' });
    try {
      const page = await worked.newPage();
      await page.goto(site.url);
      await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
      await page.locator('[data-usage-note]').waitFor();
      bodies = [];
      await page.goto(new URL('/privacy/', site.url).href);
      await expect.poll(() => reports().map(({ event }) => event), POLL).toContain('page left');
    } finally {
      await worked.close();
    }
  });

  it('end when the user switches them off', async () => {
    await tab.openCard('Hush-hush gadget');
    await tab.button('Settings').click();
    const dialog = tab.page.getByRole('dialog').filter({ visible: true });
    await dialog.locator('[data-tab="advanced"]').click();
    await dialog.getByLabel(/Share anonymous analytics/).click();
    await picture('setting');
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await tab.button('Close settings').or(dialog.getByRole('button', { name: 'Cancel' })).last().click();
    bodies = [];
    await tab.page.keyboard.press('Control+z');
    await tab.toStart();
    await tab.page.reload();
    await tab.card('Hush-hush gadget').waitFor();
    await tab.page.waitForTimeout(500);
    expect(bodies).toEqual([]);
  });
});
