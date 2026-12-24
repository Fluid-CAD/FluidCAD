import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Browser, Frame, Page } from 'playwright';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { attackPage } from './attack-page.ts';
import { BROWSER, openBrowser, serveSite } from './browser.ts';
import { DesktopEngine } from './desktop-engine.ts';
import { json, type Files } from './engine.ts';
import { LOADED, loaded, pagesProject } from './pages-project.ts';
import { WebPage } from './web-page.ts';

// HTML views, the workspaces of packages and printing, where no server
// answers a frame: a page has its files and its bridge, and nothing else.

const POLL = { timeout: 20_000 };

/** A document to print, which tries to change itself. */
const CUT_LIST = `<!doctype html><title>Cut list</title><style>@page { size: 100mm 60mm; margin: 5mm; } h1 { font: 12px sans-serif; }</style>
<h1 onclick="0">Only this</h1><script>document.body.textContent = 'A script ran';</script><img src="x" onerror="document.body.textContent = 'A handler ran'">`;

/** The page in the frame of the app that shows one, once it has loaded. */
async function framed({ page }: Pick<WebPage, 'page'>, title: string): Promise<Frame> {
  let found: Frame | null = null;
  await expect.poll(async () => {
    for (const frame of page.frames().slice(1)) {
      if (await frame.evaluate((wanted) => document.title === wanted && document.readyState === 'complete', title).catch(() => false)) {
        found = frame;
      }
    }
    return found !== null;
  }, POLL).toBe(true);
  return found!;
}

/** Counts prints in `prints`, and keeps in `opened` where a window was to go. */
function withoutDialogs(): void {
  const own = window as any;
  own.prints = 0;
  own.print = () => { own.prints += 1; };
  if (window === window.top) {
    own.open = (url: string): null => { own.opened = url; return null; };
  }
}

/** What a page's client is asked, in its frame. */
const client = (frame: Frame, run: string) => frame.evaluate(`(async (workspace) => { ${run} })(window.fluidcad.workspace)`) as Promise<any>;

describe(`pages in ${BROWSER}`, () => {
  let browser: Browser;
  let site: Awaited<ReturnType<typeof serveSite>>;
  let files: Files;
  let web: WebPage;
  let desktop: DesktopEngine;
  /** The desktop's own page in the same browser. */
  let native: Page;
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
    [site, browser, files] = await Promise.all([serveSite(), openBrowser(), pagesProject()]);
    web = await (await WebPage.open(browser, site.url, { name: 'conformance', files })).ready();
    // No test may open the dialog that a print waits for, nor the viewer that a link is for.
    await web.page.context().addInitScript(withoutDialogs);
    await web.page.reload();
    await web.ready();
  });

  beforeAll(async () => {
    desktop = await DesktopEngine.start(files);
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.addInitScript(withoutDialogs);
    native = await context.newPage();
    await native.goto(desktop.url);
  });

  afterAll(async () => {
    await browser?.close();
    await desktop?.stop();
    await site?.close();
    away?.close();
  });

  afterEach(async ({ task }) => {
    if (task.result?.state === 'fail') {
      const file = `${import.meta.dirname}/out/${BROWSER}-${task.name.replace(/\W+/g, '-')}`;
      await web.page.screenshot({ path: `${file}.png` });
      await native.screenshot({ path: `${file}-desktop.png` });
    }
  });

  const show = async (page: WebPage | DesktopEngine, body: object): Promise<string> => (await json(page, 'POST', 'api/html-view', body)).id;

  it('shows an HTML view with what is in it, and says why it has nothing from beside it', async () => {
    const id = await show(web, { path: 'pages/report/main.html' });
    const frame = await framed(web, 'Report');
    await expect.poll(() => frame.evaluate('window.made'), POLL).toBe(7);
    const got = await frame.evaluate(`({ classic, module, sizes: window.sizes ?? null, color: getComputedStyle(document.querySelector('h1')).color, pictures: ['own', 'beside'].map((id) => document.getElementById(id).naturalWidth > 0) })`);
    expect(got).toEqual({ classic: true, module: true, sizes: null, color: 'rgb(1, 2, 3)', pictures: [true, false] });
    for (const name of ['logo.svg', 'sizes.js']) {
      await expect.poll(() => web.page.getByText(`'${name}' was not given to the page: in the browser version, an HTML view loads no files beside it.`).count(), POLL).toBeGreaterThan(0);
    }
    await web.ask('DELETE', `api/html-view/${id}`);
  });

  it('lets an HTML view load from the network when the project says so, and only what the desktop lets it', async () => {
    const config = files['fluidcad.json'] as string;
    const page = '<!doctype html><title>Network</title><p>x</p>';
    const reached = `(async () => {
      const picture = (src) => new Promise((resolve) => {
        addEventListener('securitypolicyviolation', ({ blockedURI, effectiveDirective }) => { if (blockedURI.startsWith(src)) { resolve(effectiveDirective); } });
        Object.assign(new Image(), { onload: () => resolve('asked'), onerror: () => setTimeout(resolve, 200, 'asked'), src });
      });
      return { https: await picture('https://localhost:1/x.png'), http: await picture(${JSON.stringify(awayUrl)} + '/x.png'), fetched: await fetch('https://localhost:1/').then(() => 'reached', () => 'held') };
    })()`;
    const [closed, open] = [{ https: 'img-src', http: 'img-src', fetched: 'held' }, { https: 'asked', http: 'img-src', fetched: 'held' }];
    for (const [engine, at] of [[web, web], [desktop, { page: native }]] as const) {
      for (const network of [false, true]) {
        await engine.ask('POST', 'api/files/write', { path: 'fluidcad.json', content: JSON.stringify({ ...JSON.parse(config), htmlView: { network } }) });
        const id = await show(engine, { html: page, title: 'Network' });
        const frame = await framed(at, 'Network');
        expect(await frame.evaluate(reached)).toEqual(network ? open : closed);
        await engine.ask('DELETE', `api/html-view/${id}`);
      }
      await engine.ask('POST', 'api/files/write', { path: 'fluidcad.json', content: config });
    }
    expect(heardAway).toEqual([]);
  });

  it('opens the workspace of an installed package, with its files and the kit', async () => {
    await web.render('plate.part.js');
    await web.page.locator('button[data-workspace="@acme/bench:bench"]').click();
    const frame = await framed(web, 'Bench');
    expect(await frame.evaluate(loaded)).toEqual(LOADED);
    // The one it does not have is told by the name the page wrote.
    await expect.poll(() => web.page.getByText("The page has no file 'sheets/img/none.png' that it could load.").count(), POLL).toBeGreaterThan(0);
    const ready = await client(frame, 'const { workspace: { id }, permissions, scene } = await workspace.ready; return { id, permissions, kind: scene.kind };');
    expect(ready).toEqual({ id: '@acme/bench:bench', permissions: ['scene:read', 'selection', 'files'], kind: 'part' });
  });

  it('lets the user pick a part for it', async () => {
    const frame = await framed(web, 'Bench');
    // The user has to be in the page for it.
    await frame.locator('h1').click();
    const picked = client(frame, "return workspace.parts.pick({ kinds: ['part'], hint: 'Which one?' })");
    await web.page.getByText('Which one?').waitFor();
    await web.page.getByText('other.part.js', { exact: true }).filter({ visible: true }).click();
    await web.page.getByRole('button', { name: 'Choose', exact: true }).click();
    expect((await picked).picked).toMatchObject([{ path: 'other.part.js', exportName: 'puck', kind: 'part' }]);
  });

  it('answers it about the model on screen, and about one built off screen', async () => {
    const frame = await framed(web, 'Bench');
    expect(await client(frame, "return workspace.request('data.query', { provider: '@acme/bench:solids' })")).toEqual({ parts: ['Plate'], solids: 1 });
    const built = await client(frame, `
      const model = await workspace.model.build({ model: { path: 'other.part.js', exportName: 'puck' }, params: { Size: 12 } });
      const { png } = await model.screenshot({ width: 64, height: 48 });
      const answer = await model.query('@acme/bench:solids');
      await model.release();
      return { answer, state: model.state, width: Math.round(model.bounds.max[0] - model.bounds.min[0]), png: png.length > 100 };`);
    expect(built).toEqual({ answer: { parts: ['Puck'], solids: 1 }, state: 'rendered', width: 12, png: true });
    expect((await json(web, 'GET', 'api/scene/summary')).objects.some(({ name }: any) => name === 'Plate')).toBe(true);
  });

  it('keeps its data: in the project, and for the user in every project of the browser', async () => {
    const frame = await framed(web, 'Bench');
    await client(frame, `
      await workspace.files.write('project', 'jobs/one.json', '{ "one": 1 }');
      await workspace.files.write('user', 'rates/wood.json', '{ "oak": 9 }');
      await workspace.files.write('user', 'gone.txt', 'x');
      await workspace.files.delete('user', 'gone.txt');`);
    expect((await json(web, 'GET', 'api/files/read?path=data/@acme/bench/jobs/one.json')).content).toBe('{ "one": 1 }');

    // Another page of the same browser, on another project of the same package.
    const second = await web.page.context().newPage();
    await second.goto(site.url);
    const tap = async (method: string, url: string, body: string | null = null) => (await second.evaluate(([how, where, what]) => (globalThis as any).portTap.ask(how, where, what), [method, url, body] as const)).body;
    await second.waitForFunction(() => (globalThis as any).portTap?.messages.some((text: string) => text.startsWith('{"type":"scene-rendered"')), null, { timeout: 60_000 });
    const query = 'package=%40acme%2Fbench&scope=user';
    expect(JSON.parse(await tap('GET', `api/package-data/list?${query}`)).entries.map(({ path }: any) => path)).toEqual(['rates']);
    expect(await tap('GET', `api/package-data/read?${query}&path=rates%2Fwood.json`)).toContain('oak');

    // What it writes there, the first hears of.
    await client(frame, "window.changes = []; workspace.on('files-changed', (change) => changes.push(change));");
    await tap('POST', 'api/package-data/write', JSON.stringify({ package: '@acme/bench', scope: 'user', path: 'rates/wood.json', text: '{ "oak": 10 }' }));
    await expect.poll(() => frame.evaluate('changes'), POLL).toEqual([{ scope: 'user', paths: ['rates/wood.json'] }]);
    expect((await client(frame, "return workspace.files.read('user', 'rates/wood.json')")).text).toBe('{ "oak": 10 }');
    await second.close();
  });

  it('gives it nothing of another package', async () => {
    const frame = await framed(web, 'Bench');
    const refusals = await client(frame, `
      const refused = async (ask) => { try { return 'REACHED ' + JSON.stringify(await ask()); } catch (err) { return 'refused'; } };
      return Promise.all([
        refused(() => workspace.files.read('project', '../other/secret.json')),
        refused(() => workspace.files.read('project', '/projects/conformance/data/@acme/other/secret.json')),
        refused(() => workspace.request('files.read', { scope: 'project', package: '@acme/other', path: 'secret.json' })),
        refused(() => workspace.request('data.query', { provider: '@acme/other:solids' })),
        refused(() => workspace.request('engine.fetch', { url: 'api/files/tree' })),
      ]);`);
    expect(refusals).toEqual(Array(5).fill('refused'));
  });

  it("shows the project's own package, before it is packed", async () => {
    await web.page.locator('button[data-workspace="@acme/mine:mine"]').click();
    const frame = await framed(web, 'Mine');
    expect(await frame.evaluate(loaded)).toEqual(LOADED);
    expect((await client(frame, 'return workspace.ready')).workspace.id).toBe('@acme/mine:mine');
  });

  it('said of all that only what is missing', () => {
    expect(web.troubles.filter((trouble) => !/none\.png|logo\.svg|sizes\.js|x\.png|localhost:1\b/.test(trouble))).toEqual([]);
  });

  it('prints a document alone, on its own size of paper, with none of its scripts run', async () => {
    const frame = await framed(web, 'Mine');
    await frame.locator('h1').click();
    const printed = client(frame, `return workspace.print({ html: ${JSON.stringify(CUT_LIST)} })`);
    const print = await framed(web, 'Cut list');
    await expect.poll(() => print.evaluate('window.prints'), POLL).toBe(1);
    expect(await print.evaluate('document.body.innerText.trim()')).toBe('Only this');
    expect(await print.evaluate('origin')).toBe('null');
    if (BROWSER === 'chromium') {
      // A frame's `print()` prints its document, whose paper only a page of its own can be asked for here.
      const alone = await web.page.context().newPage();
      await alone.setContent(await print.content());
      const pdf = (await alone.pdf({ preferCSSPageSize: true })).toString('latin1');
      expect(pdf.match(/\/MediaBox \[[^\]]*\]/g)?.map((box) => box.match(/[\d.]+/g)!.map((points) => Math.round(Number(points) / 72 * 25.4)))).toEqual([[0, 0, 100, 60]]);
      await alone.close();
    }
    await print.evaluate("dispatchEvent(new Event('beforeprint')); dispatchEvent(new Event('afterprint'));").catch(() => {});
    expect(await printed).toEqual({ result: 'closed' });
    expect(web.page.frames().some((one) => one.url().endsWith('print.html'))).toBe(false);
  });

  // Firefox follows it before the document has loaded, so the print is given up only when it has not started in a minute.
  it.skipIf(BROWSER === 'firefox')('gives up a document that leaves instead of printing', async () => {
    const frame = await framed(web, 'Mine');
    await frame.locator('h1').click();
    const html = `<!doctype html><title>Leaves</title><meta http-equiv="refresh" content="0; url=${site.url}frames/page.html">`;
    expect(await client(frame, `return workspace.print({ html: ${JSON.stringify(html)} }).catch(({ message }) => message)`)).toContain('tried to leave');
  });

  it('holds a page that tries everything to get out, as the desktop does', async () => {
    const id = await show(web, { html: attackPage(awayUrl, site.url), title: 'Attack' });
    const attack = await framed(web, 'Attack');
    await expect.poll(() => attack.evaluate('window.done'), POLL).toBe(true);
    const results = await attack.evaluate('results') as Record<string, string>;
    expect(Object.entries(results).filter(([, outcome]) => outcome !== 'held')).toEqual([]);
    await show(desktop, { html: attackPage(awayUrl, desktop.url), title: 'Attack' });
    const there = await framed({ page: native }, 'Attack');
    await expect.poll(() => there.evaluate('window.done'), POLL).toBe(true);
    expect(results).toEqual(await there.evaluate('results'));
    expect(Object.keys(results).length).toBeGreaterThan(25);
    expect(heardAway).toEqual([]);
    // It speaks for the app, to the app and to a page that opens beside it.
    await attack.evaluate('forge()');
    await web.page.locator('button[data-workspace="@acme/bench:bench"]').click();
    const bench = await framed(web, 'Bench');
    expect((await client(bench, 'return workspace.ready')).workspace.id).toBe('@acme/bench:bench');
    expect(await bench.evaluate('window.taken ?? null')).toBeNull();
    expect((await json(web, 'GET', 'api/health')).ok).toBe(true);
    await web.ask('DELETE', `api/html-view/${id}`);
  });

  it('lets nothing out by a form, a beacon, a frame of its own or the address of the page', async () => {
    const id = await show(web, { html: attackPage(awayUrl, site.url), title: 'Attack' });
    const attack = await framed(web, 'Attack');
    await expect.poll(() => attack.evaluate('window.done'), POLL).toBe(true);
    await attack.evaluate('setTimeout(leave, 50)');
    await new Promise((resolve) => setTimeout(resolve, 2000));
    expect(heardAway).toEqual([]);
    expect(web.page.url()).toBe(site.url);
    expect(web.page.context().pages()).toHaveLength(1);
    await web.ask('DELETE', `api/html-view/${id}`);
  });

  it('takes down a page that leaves, and nobody hears of it', async () => {
    for (const to of [`${awayUrl}/left`, site.url, `${site.url}frames/page.html`]) {
      const id = await show(web, { html: `<!doctype html><title>Leaves</title><script>window.go = () => { location.href = ${JSON.stringify(to)}; };</script>`, title: 'Leaves' });
      const frame = await framed(web, 'Leaves');
      await frame.evaluate('setTimeout(go, 100)');
      if (BROWSER === 'firefox' && to.startsWith(awayUrl)) {
        // It keeps the page there instead, and says no more.
        await new Promise((resolve) => setTimeout(resolve, 1000));
        expect(await frame.title()).toBe('Leaves');
      } else {
        await web.page.getByText('The page tried to leave').filter({ visible: true }).waitFor();
      }
      await web.ask('DELETE', `api/html-view/${id}`);
    }
    expect(heardAway).toEqual([]);
  });

  it('does not run its frames for anyone but the app', async () => {
    const page = await browser.newPage();
    await page.goto(awayUrl);
    heardAway.length = 0;
    const got = await page.evaluate(async (shell) => {
      const frame = Object.assign(document.createElement('iframe'), { src: shell });
      const heard: unknown[] = [];
      addEventListener('message', ({ data }) => heard.push(data));
      document.body.append(frame);
      const popup = open(shell);
      for (let n = 0; n < 10; n++) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        for (const target of [frame.contentWindow, popup]) {
          target?.postMessage({ channel: 'fluidcad-shell', version: 1, type: 'page', html: '<script>(opener ?? parent).postMessage("ran", "*")</script>', name: '', files: {}, left: [], isAlone: false }, '*');
        }
      }
      popup?.close();
      return heard;
    }, `${site.url}frames/page.html`);
    expect(got).toEqual([]);
    await page.close();
  });

  it('makes the link the desktop makes to share a model, and refuses what it refuses', async () => {
    const share = async (engine: WebPage | DesktopEngine, page: Page, model: string) => {
      await engine.render(model);
      await page.getByTitle('Share this model in the FluidCAD viewer').click();
      const dialog = page.locator('div.fixed', { has: page.getByRole('heading', { name: 'Share this model' }) });
      const confirm = page.getByRole('button', { name: 'Share', exact: true });
      await expect.poll(() => confirm.isEnabled(), POLL).toBe(true);
      const listed = await dialog.locator('[data-ref="files"]').innerText();
      await confirm.click();
      const opened = await page.evaluate('window.opened');
      await dialog.getByTitle('Close').click();
      return { listed, opened };
    };
    // A project that is a package is published on the desktop, not shared.
    const { package: _, ...config } = JSON.parse(files['fluidcad.json'] as string);
    await Promise.all([web, desktop].map((engine) => engine.ask('POST', 'api/files/write', { path: 'fluidcad.json', content: JSON.stringify(config) })));
    const got = await share(web, web.page, 'plate.part.js');
    expect(got.opened).toMatch(/^https:\/\/[^/]+\/.*#v=/);
    expect(got.listed).toContain('plate.part.js');
    expect(got).toEqual(await share(desktop, native, 'plate.part.js'));
    for (const engine of [web, desktop]) {
      await engine.ask('POST', 'api/files/write', { path: 'packaged.part.js', content: "import '@acme/bench';\nimport './plate.part.js';\n" });
      await engine.render('packaged.part.js');
    }
    const [asked, wanted] = await Promise.all([web, desktop].map((engine) => engine.ask('GET', 'api/share-files')));
    expect([asked.status, asked.body]).toEqual([wanted.status, wanted.body]);
  });
});
