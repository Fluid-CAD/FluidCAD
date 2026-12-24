import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';
import type { Browser, BrowserContext } from 'playwright';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { renamedFont } from '../../lib/tests/helpers/font-files.ts';
import { FakeHub } from '../../server/tests/fixtures/fake-hub.ts';
import { SearchFixture } from '../../server/tests/fixtures/search-fixture.ts';
import { TreeHash } from '../../server/src/packages/tree-hash.ts';
import { EngineBuild } from '../engine-build.ts';
import { BROWSER, openBrowser, serveSite, type Site } from './browser.ts';
import { json } from './engine.ts';
import { Packages, type PackedPackage } from './packages.ts';
import { PickedFolder } from './picked-folder.ts';
import { PLATE } from './plate.ts';
import { POLL, ProjectTab } from './project-tab.ts';
import { WebPage } from './web-page.ts';

// Packages and fonts in a project that is kept, by the browser or in a
// folder of the disk, past reloads, a download, and an engine or a tab that
// ends in the middle of an installation. What is kept is read where it is
// kept, not asked of the page. Each test goes on from the one before.

const KIT = '@acme/kit';
const FONT = Buffer.from(renamedFont('LiberationMono-Regular.ttf', 'Homestead1'));
const CONFIG = { unit: 'mm', engine: EngineBuild.version };
const PROJECT: Record<string, string> = {
  ...PLATE,
  'fluidcad.json': JSON.stringify(CONFIG, null, 2),
  'tray.part.js': `import { circle, extrude, part, sketch } from 'fluidcad/core';
import { standoff } from '@acme/kit';

export const tray = part('Tray', () => {
  sketch('xy', () => {
    circle([0, 0], 60);
  });
  const base = extrude(5);
  standoff(base.endFaces(), { height: 12 });
});
`,
};

/** Where a project is kept, and how its user comes to it. */
interface Place {
  /** A tab with the project open, and what is kept of it in that place: files by path, folders with a slash at the end. */
  open(site: Site): Promise<ProjectTab>;
  kept(tab: ProjectTab): Promise<Record<string, Buffer>>;
  close(): Promise<void>;
}

class BrowserStorage implements Place {
  private browser: Browser | null = null;

  async open(site: Site): Promise<ProjectTab> {
    this.browser = await openBrowser();
    const context = await this.browser.newContext(WebPage.CONTEXT);
    await context.addInitScript(() => { delete (window as { showDirectoryPicker?: unknown }).showDirectoryPicker; });
    const tab = await ProjectTab.open(context, site);
    const zip = new JSZip();
    Object.entries(PROJECT).forEach(([file, text]) => zip.file(file, text));
    await tab.openFile('Bench.fluidproj', await zip.generateAsync({ type: 'nodebuffer' }));
    return tab;
  }

  async kept(tab: ProjectTab): Promise<Record<string, Buffer>> {
    return (await tab.storedBytes())!;
  }

  async close(): Promise<void> {
    await this.browser?.close();
  }
}

class DiskFolder implements Place {
  private readonly picked = new PickedFolder();
  private readonly folder = this.picked.make('Bench');

  async open(site: Site): Promise<ProjectTab> {
    Object.entries(PROJECT).forEach(([file, text]) => writeFileSync(path.join(this.folder, file), text));
    mkdirSync(path.join(this.folder, '.git'));
    const tab = await ProjectTab.open(await this.picked.start(new URL(site.url).origin, [this.folder]), site);
    await PickedFolder.pickNext(tab.page, this.folder);
    await tab.button('Open Project').click();
    await tab.ready();
    return tab;
  }

  async kept(): Promise<Record<string, Buffer>> {
    const files: Record<string, Buffer> = {};
    for (const entry of readdirSync(this.folder, { recursive: true, encoding: 'utf8' })) {
      const file = path.join(this.folder, entry);
      if (!/^\.(git|fluidcad)(\/|$)/.test(entry)) {
        const isFolder = statSync(file).isDirectory();
        files[isFolder ? `${entry}/` : entry] = isFolder ? Buffer.alloc(0) : readFileSync(file);
      }
    }
    return files;
  }

  async close(): Promise<void> {
    await this.picked.stop();
  }
}

const PLACES = [
  { name: `the storage of ${BROWSER}`, isHere: BROWSER !== 'webkit', make: () => new BrowserStorage() },
  { name: 'a folder of the disk', isHere: BROWSER === 'chromium', make: () => new DiskFolder() },
];

PLACES.forEach(({ name, isHere, make }) => describe.skipIf(!isHere)(`packages and fonts of a project in ${name}`, () => {
  let place: Place;
  let hub: FakeHub;
  let site: Site;
  let kit: PackedPackage;
  let tab: ProjectTab;
  let context: BrowserContext;
  let address: string;
  const tabs: ProjectTab[] = [];

  beforeAll(async () => {
    place = make();
    [hub, kit] = await Promise.all([FakeHub.start(), Packages.kit()]);
    await hub.addArchive(kit.zip);
    hub.searchAnswer = SearchFixture.answer([SearchFixture.row({ origin: hub.origin, fullName: KIT, version: kit.version })]);
    site = await serveSite(hub.origin);
    hub.readers.add(new URL(site.url).origin);
    tab = await place.open(site);
    tabs.push(tab);
    context = tab.page.context();
    address = tab.page.url();
  });

  afterAll(async () => {
    await place.close();
    await site?.close();
    await hub?.stop();
  });

  afterEach(async ({ task }) => {
    if (task.result?.state === 'fail') {
      await tab.page.screenshot({ path: `${import.meta.dirname}/out/${BROWSER}-${task.name.replace(/\W+/g, '-')}.png` }).catch(() => {});
    }
  });

  /** What is kept of the kit: the hash of its files where they are, and its pin. */
  async function kept(): Promise<{ hash: string | null; dependencies: object; rest: object }> {
    const files = await place.kept(tab);
    const folder = `packages/${KIT}/${kit.version}/`;
    const own = Object.entries(files).filter(([file]) => file.startsWith(folder) && !file.endsWith('/')).map(([file, bytes]) => [file.slice(folder.length), bytes]);
    const { dependencies = {}, ...rest } = JSON.parse(files['fluidcad.json'].toString());
    return { hash: own.length === 0 ? null : TreeHash.ofFiles(Object.fromEntries(own)), dependencies, rest };
  }

  const packagesKept = async () => Object.keys(await place.kept(tab)).filter((file) => file.startsWith('packages/'));
  /** All of `packages/` but the folder itself, which an installation that ends early leaves on the desktop too. */
  const leftInPackages = async () => (await packagesKept()).filter((file) => file !== 'packages/');
  const whole = () => ({ hash: kit.integrity, dependencies: Packages.pins(kit), rest: CONFIG });
  const none: Awaited<ReturnType<typeof kept>> = { hash: null, dependencies: {}, rest: CONFIG };
  const listed = async () => (await json(tab.web, 'GET', 'api/packages')).project.packages.map(({ name, version }: { name: string; version: string }) => `${name}@${version}`);
  const tray = async () => JSON.stringify(await tab.web.render('tray.part.js'));

  async function installFromHub(): Promise<void> {
    const panel = tab.page.locator('[data-role="hub-panel"]');
    if (!await panel.isVisible()) {
      await tab.button('FluidCAD Hub').click();
    }
    // The kit's page may still be there from the time before.
    const back = panel.locator('[data-ref="back"]');
    if (await back.isVisible()) {
      await back.click();
    }
    await panel.locator('[data-ref="open"]').first().click();
    await panel.locator('[data-ref="install"]').click();
    await panel.locator('[data-ref="result"]').waitFor();
  }

  async function removeFromProject(): Promise<void> {
    await tab.button('Packages in this project').first().click();
    const dialog = tab.page.locator('[data-role="project-packages"]');
    await dialog.getByRole('button', { name: 'Remove', exact: true }).click();
    await dialog.getByRole('button', { name: 'Remove from project' }).click();
    await dialog.getByText('This project uses no packages yet').waitFor();
    await dialog.locator('[data-ref="done"]').click();
  }

  async function restartEngine(): Promise<void> {
    const [engine] = tab.page.workers().filter((worker) => worker.url().includes('/engine/'));
    await engine.evaluate(() => self.close()).catch(() => {});
    const from = await tab.web.told();
    await tab.button('Restart engine').click();
    await settled(from);
  }

  /** The code editor, which comes after the model, opens its own file once more. Only then is another one the test's to open. */
  async function settled(from = 0): Promise<void> {
    await expect.poll(async () => (await tab.web.messages(from)).map(({ type }) => type), { timeout: 30_000 }).toEqual(expect.arrayContaining(['scene-rendered', 'editor-capabilities']));
  }

  async function reload(): Promise<void> {
    await tab.reload();
    await settled();
  }

  /** The tab ends at once, and the project is opened in another. */
  async function comeBack(): Promise<void> {
    await tab.page.close();
    tab = await ProjectTab.open(context, site, address);
    tabs.push(tab);
    await settled();
  }

  it('keeps a package as the hub sent it, with its pin, and has it after a reload', async () => {
    await installFromHub();
    await tab.saved();
    expect(await kept()).toEqual(whole());
    await reload();
    expect(await listed()).toEqual([`${KIT}@${kit.version}`]);
    const scene = await tray();
    expect(scene).toContain('Standoff');
    expect(scene).not.toContain('differs from');
    await tab.saved();
    expect(await kept()).toEqual(whole());
  });

  it('keeps a font file from the Text dialog, and the text is set in it after a reload', async () => {
    await tab.web.render('plate.part.js');
    await tab.button('Text').click();
    const chooser = tab.page.waitForEvent('filechooser');
    await tab.button('Add font file…').click();
    await (await chooser).setFiles({ name: 'Brand.ttf', mimeType: 'font/ttf', buffer: FONT });
    const row = tab.page.locator('[data-role="font"]').filter({ visible: true });
    await expect.poll(() => row.inputValue(), POLL).toBe(Packages.BRAND);
    await tab.button('Apply').click();
    await expect.poll(async () => (await place.kept(tab))['plate.part.js'].toString(), POLL).toContain(`.font('${Packages.BRAND}')`);
    await tab.saved();
    await reload();
    expect((await place.kept(tab))['fonts/Brand.ttf'].equals(FONT)).toBe(true);
    await expectText();
  });

  /** The text is there, and in the project's font: another in its place would be a warning. */
  async function expectText(): Promise<void> {
    await tab.web.render('plate.part.js');
    const { objects } = await json(tab.web, 'GET', 'api/scene/summary');
    expect(JSON.stringify(objects)).toContain('text');
    expect(objects.flatMap(({ warnings = [] }: { warnings?: string[] }) => warnings)).toEqual([]);
    expect((await json(tab.web, 'GET', 'api/fonts')).fonts[0]).toMatchObject({ family: Packages.BRAND, source: 'project' });
  }

  it('has both in the file that is downloaded, which opens as another project with them', async ({ skip }) => {
    // A folder is the user's already, and is not offered for download.
    skip(place instanceof DiskFolder);
    const before = await place.kept(tab);
    await tab.page.locator('[data-ref="project"]').click();
    const [download] = await Promise.all([tab.page.waitForEvent('download'), tab.page.getByText('Download project').click()]);
    const file = await readFile(await download.path());
    const project = tab;
    tab = await ProjectTab.open(context, site);
    try {
      await tab.openFile(download.suggestedFilename(), file);
      await tab.saved();
      expect(new URL(tab.page.url()).search).not.toBe(new URL(address).search);
      expect(await tab.storedBytes()).toEqual(Object.fromEntries(Object.entries(before).sort(([a], [b]) => (a < b ? -1 : 1))));
      expect(await listed()).toEqual([`${KIT}@${kit.version}`]);
      expect(await tray()).toContain('Standoff');
      await expectText();
    } finally {
      await tab.page.close();
      tab = project;
    }
  });

  it('is rid of a package that was removed, after a reload too', async () => {
    await removeFromProject();
    await tab.saved();
    expect(await kept()).toEqual(none);
    expect(await packagesKept()).toEqual([]);
    await reload();
    expect(await listed()).toEqual([]);
    expect(await tray()).toContain('is not a dependency of this project');
    expect(await packagesKept()).toEqual([]);
  });

  it('has nothing of an installation whose engine died before the package was in place', async () => {
    for (const end of [restartEngine, comeBack]) {
      const { token } = await json(tab.web, 'POST', 'api/hub/inspect', { name: KIT, version: null, target: 'project' });
      expect(token).toBeTruthy();
      await end();
      await tab.saved();
      expect(await leftInPackages()).toEqual([]);
      expect(await listed()).toEqual([]);
      expect(await tray()).toContain('is not a dependency of this project');
    }
    await installFromHub();
    await tab.saved();
    expect(await kept()).toEqual(whole());
    await removeFromProject();
    await tab.saved();
  });

  it('says that a package is no dependency of the project when its engine died before the pin was written', async () => {
    await installFromHub();
    await tab.write('fluidcad.json', PROJECT['fluidcad.json']);
    await restartEngine();
    await tab.saved();
    expect(await kept()).toEqual({ ...none, hash: kit.integrity });
    expect(await tray()).toContain('is not a dependency of this project');
    await installFromHub();
    await tab.saved();
    expect(await kept()).toEqual(whole());
    expect(await tray()).toContain('Standoff');
    await removeFromProject();
    await tab.saved();
  });

  it('says that a package is missing when the tab ended before all of it was stored, and puts the whole of it over that part', async () => {
    await tab.page.evaluate(() => {
      const { createWritable } = FileSystemFileHandle.prototype;
      FileSystemFileHandle.prototype.createWritable = function (options) {
        return this.name === 'standoff.feature.js' ? new Promise(() => {}) : createWritable.call(this, options);
      };
    });
    await installFromHub();
    await expect.poll(async () => (await kept()).dependencies, POLL).toEqual(Packages.pins(kit));
    await tab.page.waitForTimeout(1_000);
    await comeBack();
    const files = await packagesKept();
    expect(files.length).toBeGreaterThan(10);
    expect(files.filter((file) => file.endsWith('manifest.json') || file.includes('.tmp'))).toEqual([]);
    expect(await listed()).toEqual([]);
    expect(await tray()).toContain("isn't installed");
    await tab.page.locator('[data-ref="install-missing"]').filter({ visible: true }).click();
    const consent = tab.page.locator('[data-role="package-consent"]');
    await consent.locator('[data-ref="install"]').click();
    await consent.waitFor({ state: 'hidden' });
    await tab.saved();
    expect(await kept()).toEqual(whole());
    expect(await tray()).toContain('Standoff');
  });

  it('asked nobody but its own site and the hub, and broke none of its rules', () => {
    expect(tabs.length).toBeGreaterThan(1);
    // A feature of a package has another picture where it has none of its own, and this hub's search names one it lacks.
    const troubles = tabs.flatMap(({ web }) => web.troubles).filter((trouble) => !/^404 .*\/(icons\/@acme\/kit:\w+\.png|files\/standoff\.svg)$/.test(trouble));
    expect(troubles).toEqual([]);
  });
}));
