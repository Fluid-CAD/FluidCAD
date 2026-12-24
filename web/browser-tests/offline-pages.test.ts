import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Browser, BrowserContext } from 'playwright';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { attackPage } from './attack-page.ts';
import { BROWSER, openBrowser } from './browser.ts';
import { json } from './engine.ts';
import { client, framed } from './page-frame.ts';
import { pagesProject } from './pages-project.ts';
import { SiteCopy } from './site-copy.ts';
import { WebPage } from './web-page.ts';

// The pages of packages and projects where the site's service worker answers
// for the site: the documents their frames start as keep the policies that
// hold them, with a network and without one.

const LONG = { timeout: 60_000 };
const SHELLS = ['page', 'network', 'print'];

describe(`pages by the service worker in ${BROWSER}`, () => {
  let browser: Browser;
  let site: SiteCopy;
  let context: BrowserContext;
  let web: WebPage;
  let away: http.Server;
  let awayUrl: string;
  const heardAway: string[] = [];

  beforeAll(async () => {
    away = http.createServer((req, res) => {
      heardAway.push(req.url!);
      res.writeHead(200, { 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin' }).end();
    });
    await new Promise<void>((resolve) => away.listen(0, '127.0.0.1', resolve));
    awayUrl = `http://127.0.0.1:${(away.address() as AddressInfo).port}`;
    [site, browser] = await Promise.all([SiteCopy.start(), openBrowser()]);
    context = await browser.newContext({ ...WebPage.CONTEXT, serviceWorkers: 'allow' });
    await WebPage.give(context, { name: 'conformance', files: await pagesProject() });
    await context.addInitScript(() => {
      (window as any).shells = 0;
      const isShell = (node: Node) => node instanceof HTMLIFrameElement && node.src.includes('/frames/');
      new MutationObserver((changes) => changes.forEach(({ removedNodes }) => { (window as any).shells += [...removedNodes].filter(isShell).length; })).observe(document, { childList: true, subtree: true });
    });
    web = await (await WebPage.visit(context, site.editor)).ready();
    await vi.waitUntil(() => web.page.evaluate(async () => {
      const names = (await caches.keys()).filter((name) => name.startsWith('fluidcad-1 v'));
      const whole = await Promise.all(names.map(async (name) => (await (await caches.open(name)).keys()).some(({ url }) => url.endsWith('/~whole'))));
      return whole.includes(true);
    }), { ...LONG, interval: 500 });
    // The browser's own cache has them once each was in a frame, which the page then takes away.
    await vi.waitUntil(() => web.page.evaluate((count) => (window as any).shells === count, SHELLS.length), { ...LONG, interval: 500 });
    await web.page.reload();
    await web.ready();
    expect(await web.page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
  }, 120_000);

  afterAll(async () => {
    await browser?.close();
    await site?.close();
    away?.close();
  });

  afterEach(async ({ task }) => {
    if (task.result?.state === 'fail') {
      await web.page.screenshot({ path: `${import.meta.dirname}/out/${BROWSER}-${task.name.replace(/\W+/g, '-')}.png` }).catch(() => {});
    }
  });

  const policies = () => web.page.evaluate((shells) => Promise.all(shells.map(async (shell) => {
    const response = await fetch(`frames/${shell}.html`);
    return { text: await response.text(), policy: response.headers.get('content-security-policy'), embedder: response.headers.get('cross-origin-embedder-policy') };
  })), SHELLS);

  /** The documents that come in a sandboxed frame, by what they say there. */
  const ready = () => web.page.evaluate(async (shells) => {
    const came = await Promise.all(shells.map((shell) => new Promise<string | null>((resolve) => {
      const frame = document.createElement('iframe');
      frame.setAttribute('sandbox', 'allow-scripts');
      addEventListener('message', ({ source, data }) => source === frame.contentWindow && data?.type === 'ready' && resolve(shell));
      setTimeout(resolve, 5_000, null);
      frame.src = `frames/${shell}.html`;
      document.body.append(frame);
    })));
    document.querySelectorAll('body > iframe').forEach((frame) => frame.remove());
    return came;
  }, SHELLS);

  const isHeld = async () => {
    const { id } = await json(web, 'POST', 'api/html-view', { html: attackPage(awayUrl, site.editor), title: 'Attack' });
    const attack = await framed(web, 'Attack');
    await expect.poll(() => attack.evaluate('window.done'), LONG).toBe(true);
    const results = await attack.evaluate('results') as Record<string, string>;
    expect(Object.entries(results).filter(([, outcome]) => outcome !== 'held')).toEqual([]);
    expect(Object.keys(results).length).toBeGreaterThan(25);
    expect(heardAway).toEqual([]);
    await web.ask('DELETE', `api/html-view/${id}`);
  };

  const worksIn = async () => {
    await web.render('plate.part.js');
    await web.page.locator('button[data-workspace="@acme/bench:bench"]').click();
    const bench = await framed(web, 'Bench');
    expect((await client(bench, 'return workspace.ready')).workspace.id).toBe('@acme/bench:bench');
    expect(await bench.evaluate('origin')).toBe('null');
  };

  it('are held as they are without it', async () => {
    await isHeld();
    await worksIn();
  });

  it('open without a network, with the policies the site gave them, and are held still', async () => {
    const before = await policies();
    before.forEach(({ policy }) => expect(policy).toMatch(/\bsandbox allow-/));
    await site.down();
    await web.page.reload();
    await web.ready();
    expect(await policies()).toEqual(before);
    // A sandboxed frame comes from the browser's own cache, which Playwright's WebKit has none of.
    const hasFrames = BROWSER !== 'webkit';
    expect(await ready()).toEqual(SHELLS.map((shell) => (hasFrames ? shell : null)));
    // One that is opened by itself is given by the service worker for certain.
    const alone = await context.newPage();
    const answer = await alone.goto(`${site.editor}frames/page.html`);
    expect(answer!.fromServiceWorker()).toBe(true);
    expect(await alone.evaluate('origin')).toBe('null');
    await alone.close();
    if (hasFrames) {
      await isHeld();
      await worksIn();
    }
  });

  it('has nothing in the place of one that is not there', async () => {
    const got = await web.page.evaluate(() => Promise.all(['frames/other.html', '../v0.0.1/frames/page.html'].map((address) => fetch(address).then(() => 'answered', () => 'failed'))));
    expect(got).toEqual(['failed', 'failed']);
    await site.up();
  });
});
