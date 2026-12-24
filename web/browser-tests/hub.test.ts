import fs from 'node:fs';
import path from 'node:path';
import type { Browser } from 'playwright';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { FakeHub } from '../../server/tests/fixtures/fake-hub.ts';
import { SearchFixture } from '../../server/tests/fixtures/search-fixture.ts';
import { BROWSER, openBrowser, serveSite } from './browser.ts';
import { DesktopEngine } from './desktop-engine.ts';
import { Comparison, json, type Engine, type Files } from './engine.ts';
import { Packages, type PackedPackage } from './packages.ts';
import { WebPage } from './web-page.ts';

// Packages found on a hub of another origin, installed, updated and removed
// in the page, against what the desktop makes of the same hub. The hub sends
// other sites' pages what `FakeHub.readers` says and no more.

const POLL = { timeout: 30_000 };
const PICTURE = fs.readFileSync(path.join(import.meta.dirname, '../../ui/public/icons/box.png'));
const KIT = '@acme/kit';

const TRAY = `import { circle, extrude, part, sketch } from 'fluidcad/core';
import { standoff } from '@acme/kit';

export const tray = part('Tray', () => {
  sketch('xy', () => {
    circle([0, 0], 60);
  });
  const base = extrude(5);
  standoff(base.endFaces(), { height: 12 });
});
`;

const PROJECT: Files = {
  'init.js': `import { init } from 'fluidcad';\n\nexport default await init();\n`,
  'fluidcad.json': '{\n  "unit": "mm"\n}\n',
  'tray.part.js': TRAY,
};

describe(`the hub in ${BROWSER}`, () => {
  let browser: Browser;
  let site: Awaited<ReturnType<typeof serveSite>>;
  let hub: FakeHub;
  let web: WebPage;
  let desktop: DesktopEngine;
  let first: PackedPackage;
  let second: PackedPackage;

  beforeAll(async () => {
    [hub, first, second] = await Promise.all([
      FakeHub.start(),
      Packages.kit('0.1.0'),
      Packages.kit('0.2.0', (files) => { files['README.md'] = '# Kit\n\nNewer than it was.\n\n![A box](images/box.png)\n'; }),
    ]);
    await hub.addArchive(first.zip);
    list('0.1.0');
    [site, browser, desktop] = await Promise.all([serveSite(hub.origin), openBrowser(), DesktopEngine.start(PROJECT, hub.origin)]);
    hub.readers.add(new URL(site.url).origin);
    web = await open(PROJECT);
  });

  afterAll(async () => {
    await browser?.close();
    await desktop?.stop();
    await site?.close();
    await hub?.stop();
  });

  afterEach(async ({ task }) => {
    if (task.result?.state === 'fail') {
      await web.page.screenshot({ path: `${import.meta.dirname}/out/${BROWSER}-${task.name.replace(/\W+/g, '-')}.png` });
    }
  });

  const open = async (files: Files): Promise<WebPage> => (await WebPage.open(browser, site.editor, { name: 'conformance', files }, hub.origin)).ready();

  /** What a search finds: the kit at `version`, with a picture. */
  function list(version: string): void {
    const [card] = [...hub.media.keys()];
    const row = SearchFixture.row({ origin: hub.origin, fullName: KIT, version, likes: 3, installs: 12, cardId: card ?? hub.addMedia(KIT, PICTURE, { caption: 'The kit' }) });
    row.features = [{ id: 'standoff', label: 'Standoff', iconUrl: `${hub.origin}/api/v1/packages/${KIT}/versions/${version}/files/features/standoff.svg` }];
    hub.searchAnswer = SearchFixture.answer([row]);
  }

  const both = <T>(ask: (engine: WebPage | DesktopEngine) => Promise<T>) => Promise.all([web, desktop].map(async (engine) => Comparison.plain(await ask(engine), engine.root)));

  /** The kit as `engine` has it in its project: each file's bytes and its pin. */
  async function installed(engine: Engine, packed: PackedPackage): Promise<{ files: Record<string, string | number>; pins: object }> {
    const files = await Promise.all(Object.keys(packed.files).map(async (file) => {
      const { status, body } = await engine.ask('GET', `api/files/raw?path=${encodeURIComponent(`packages/${KIT}/${packed.version}/${file}`)}`);
      return [file, status === 200 ? body : status] as const;
    }));
    const config = JSON.parse((await json(engine, 'GET', 'api/files/read?path=fluidcad.json')).content);
    return { files: Object.fromEntries(files), pins: config.dependencies ?? {} };
  }

  const inFull = (packed: PackedPackage) => Object.fromEntries(Object.entries(packed.files).map(([file, bytes]) => [file, Buffer.from(bytes).toString('latin1')]));

  const panel = () => web.page.locator('[data-role="hub-panel"]');
  const shown = (images: string) => panel().locator(images).evaluateAll((all) => all.map((img) => (img as HTMLImageElement).naturalWidth > 0));

  async function openHub(): Promise<void> {
    if (!(await panel().isVisible())) {
      await web.page.getByRole('button', { name: 'FluidCAD Hub' }).click();
    }
  }

  /** The kit's page in the panel, read again. */
  async function openKit(): Promise<void> {
    await openHub();
    const back = panel().locator('[data-ref="back"]');
    if (await back.isVisible()) {
      await back.click();
    }
    await panel().locator('[data-ref="open"]').first().click();
    await panel().locator('[data-ref="install"], [data-ref="caption"]').first().waitFor();
  }

  it('finds packages, with their pictures, and offers nothing that needs an account', async () => {
    await openHub();
    await panel().getByText('A test kit').waitFor();
    await expect.poll(() => shown('[data-role="hub-results"] img, [data-ref="thumb"] img, [data-ref="chip"] img'), POLL).toEqual([true, true]);
    expect(await panel().getByText('Sign in').filter({ visible: true }).count()).toBe(0);
    const [got, wanted] = await both((engine) => json(engine, 'GET', 'api/hub/search?q=kit'));
    expect(Comparison.differences(got, wanted)).toEqual([]);
  });

  it('shows a package as the desktop does', async () => {
    await openKit();
    await expect.poll(() => shown('[data-ref="media"] img, [data-feature] img'), POLL).toEqual([true, true, true, true]);
    expect(await panel().locator('[data-ref="like"]').count()).toBe(0);
    for (const url of [`packages/${KIT}`, `packages/${KIT}/versions/0.1.0`, `packages/${KIT}/versions/9.0.0`, `files/${KIT}/0.1.0/features/standoff.feature.js`]) {
      const [got, wanted] = await both(async (engine) => (({ status, body }) => ({ status, body }))(await engine.ask('GET', `api/hub/${url}`)));
      expect(Comparison.differences(got, wanted), url).toEqual([]);
    }
  });

  it('refuses a download that is not what the hub or the archive says, as the desktop does', async () => {
    const others = Buffer.from(second.zip);
    for (const plan of [
      { bytes: others },
      { integrity: second.integrity },
      { bytes: first.zip.subarray(0, 900) },
      { error: { status: 429, code: 'rate-limited', message: 'Too many downloads.' } },
      // Last: a browser may ask for the rest of what it has the start of.
      { truncateAfterBytes: 900 },
    ]) {
      const answers: any[] = [];
      for (const engine of [web, desktop]) {
        hub.nextDownload = plan;
        const { status, body } = await engine.ask('POST', 'api/hub/inspect', { name: KIT, version: '0.1.0', target: 'project' });
        answers.push({ status, ...JSON.parse(body) });
      }
      const [got, wanted] = answers;
      expect(got.status, Object.keys(plan)[0]).toBeGreaterThanOrEqual(400);
      expect({ status: got.status, code: got.code }).toEqual({ status: wanted.status, code: wanted.code });
      if (!('truncateAfterBytes' in plan)) {
        expect(got.error).toBe(wanted.error);
      }
    }
    expect((await json(web, 'GET', 'api/packages')).project.packages).toEqual([]);
    expect(Object.keys((await installed(web, first)).pins)).toEqual([]);
  });

  it('installs one into the project, the same files and pin as the desktop’s, and the model that uses it renders', async () => {
    await openKit();
    await panel().locator('[data-ref="install"]').click();
    await panel().locator('[data-ref="result"]').waitFor();
    expect(await panel().locator('[data-ref="result"]').innerText()).toContain('this project\'s packages/ folder');
    const inspected = await json(desktop, 'POST', 'api/hub/inspect', { name: KIT, version: null, target: 'project' });
    await desktop.ask('POST', 'api/packages/install', { token: inspected.token, target: 'project', pin: true });
    const [got, wanted] = await Promise.all([web, desktop].map((engine) => installed(engine, first)));
    expect(got).toEqual({ files: inFull(first), pins: Packages.pins(first) });
    expect(wanted).toEqual(got);
    const [scene, desktopScene] = await both((engine) => engine.render('tray.part.js'));
    expect(Comparison.differences(scene, desktopScene)).toEqual([]);
    expect(JSON.stringify(scene)).toContain('Standoff');
  });

  it('moves the project to a newer version', async () => {
    await hub.addArchive(second.zip);
    list('0.2.0');
    await openKit();
    const upgrade = panel().locator('[data-ref="install"]');
    expect(await upgrade.innerText()).toContain('Upgrade to 0.2.0');
    await upgrade.click();
    await panel().getByText('This project now uses').waitFor();
    expect(await installed(web, second)).toEqual({ files: inFull(second), pins: Packages.pins(second) });
    expect(JSON.stringify(await web.render('tray.part.js'))).toContain('Standoff');
  });

  it('removes one, its pin and every version of it', async () => {
    const { page } = web;
    await page.getByRole('button', { name: 'Packages in this project' }).first().click();
    const dialog = page.locator('[data-role="project-packages"]');
    await dialog.getByRole('button', { name: 'Remove', exact: true }).click();
    expect(await dialog.locator('[data-ref="status"]').innerText()).toContain('stop rendering without it');
    await dialog.getByRole('button', { name: 'Remove from project' }).click();
    await dialog.getByText('This project uses no packages yet').waitFor();
    for (const packed of [first, second]) {
      const { files, pins } = await installed(web, packed);
      expect(new Set(Object.values(files))).toEqual(new Set([404]));
      expect(pins).toEqual({});
    }
    await dialog.locator('[data-ref="done"]').click();
  });

  it('gets a missing package back once the user agreed to it, and only the one that is pinned', async () => {
    await web.close();
    const pinned = (integrity: string): Files => ({ ...PROJECT, 'fluidcad.json': JSON.stringify({ unit: 'mm', dependencies: { [KIT]: { version: '0.1.0', integrity } } }) });
    web = await open(pinned(second.integrity));
    const install = () => web.page.locator('[data-ref="install-missing"]').filter({ visible: true }).click();
    await install();
    await web.page.getByText('aren\'t the files the project was built with').first().waitFor();
    expect(await web.page.locator('[data-role="package-consent"]').isVisible()).toBe(false);
    await web.close();

    web = await open(pinned(first.integrity));
    await install();
    const consent = web.page.locator('[data-role="package-consent"]');
    await consent.getByText('Install only packages you trust').waitFor();
    await expect.poll(() => consent.locator('[data-ref="features"] img').evaluateAll((all) => all.map((img) => (img as HTMLImageElement).src.startsWith('data:image/'))), POLL).toContain(true);
    await consent.locator('[data-ref="install"]').click();
    await consent.waitFor({ state: 'hidden' });
    expect(await installed(web, first)).toEqual({ files: inFull(first), pins: Packages.pins(first) });
  });

  it('refuses a package whose files were changed in the project', async () => {
    const changed = `packages/${KIT}/0.1.0/features/standoff.feature.js`;
    const files = { ...PROJECT, ...Packages.installed(first), 'fluidcad.json': JSON.stringify({ unit: 'mm', dependencies: Packages.pins(first) }) };
    await web.close();
    web = await open({ ...files, [changed]: `${Buffer.from(first.files['features/standoff.feature.js'])}\n// changed\n` });
    const scene = JSON.stringify(await web.render('tray.part.js'));
    expect(scene).toContain('differs from the one this project was built with');
  });

  it('reaches the hub from the page alone, and sends it nothing but what it reads', async () => {
    const sent = hub.requests.filter(({ headers }) => headers.origin);
    expect(sent.length).toBeGreaterThan(10);
    expect(new Set(sent.map(({ method }) => method))).toEqual(new Set(['GET']));
    expect(hub.requests.filter(({ method }) => method === 'OPTIONS')).toEqual([]);
    for (const { headers } of sent) {
      expect([headers.cookie, headers.authorization, headers.referer]).toEqual([undefined, undefined, undefined]);
    }
    const asked = hub.requests.length;
    const [engine] = web.page.workers().filter((worker) => worker.url().includes('/engine/'));
    expect(await engine.evaluate((url) => fetch(url).then(() => 'reached', () => 'refused'), `${hub.origin}/api/v1`)).toBe('refused');
    expect(hub.requests.length).toBe(asked);
  });

  it('says so when the hub does not let the page read, and goes on with what the project has', async () => {
    await web.close();
    hub.readers.clear();
    web = await open({ ...PROJECT, ...Packages.installed(first), 'fluidcad.json': JSON.stringify({ unit: 'mm', dependencies: Packages.pins(first) }) });
    expect(JSON.stringify(await web.render('tray.part.js'))).toContain('Standoff');
    await openHub();
    await panel().getByText(`Couldn’t reach ${new URL(hub.origin).host}`).waitFor();
    await panel().getByText('or doesn’t let this page read its packages').waitFor();
    hub.readers.add(new URL(site.url).origin);
    // Other words than before: a browser may keep the answer it was not let read for as long as any other.
    await panel().getByRole('searchbox').or(panel().locator('input')).first().fill('kit');
    await panel().getByText('A test kit').waitFor();
    const refused = web.troubles.filter((trouble) => !/^404 .*\/icons\/@acme\/kit:\w+\.png$/.test(trouble));
    expect(refused).toEqual([]);
  });
});
