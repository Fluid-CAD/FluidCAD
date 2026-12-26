import { readFile } from 'node:fs/promises';
import type { Frame } from 'playwright';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { BROWSER, serveSite, type Site } from './browser.ts';
import { json } from './engine.ts';
import { client, framed } from './page-frame.ts';
import { pagesProject } from './pages-project.ts';
import { POLL, ProjectTab } from './project-tab.ts';
import { DiskFolder, PLACES, type StoredPlace } from './stored-places.ts';

// What a package's workspace keeps, in a project that is itself kept: in the
// project and for the user, past reloads, a download, and an engine or a tab
// that ends. What a workspace was told is kept has to be there afterwards.

const BENCH = 'button[data-workspace="@acme/bench:bench"]';
const DATA = 'data/@acme/bench/';

PLACES.forEach(({ name, isHere, make }) => describe.skipIf(!isHere)(`what a workspace keeps, with its project in ${name}`, () => {
  let place: StoredPlace;
  let site: Site;
  let tab: ProjectTab;
  let address: string;

  beforeAll(async () => {
    site = await serveSite();
    place = make(await pagesProject());
    tab = await place.open(site);
    address = tab.page.url();
  });

  afterAll(async () => {
    await place?.close();
    await site?.close();
  });

  afterEach(async ({ task }) => {
    if (task.result?.state === 'fail') {
      await tab.page.screenshot({ path: `${import.meta.dirname}/out/${BROWSER}-${task.name.replace(/\W+/g, '-')}.png` }).catch(() => {});
    }
  });

  /** The bench's page, opened when it is not. */
  async function bench(from = tab): Promise<Frame> {
    if (await from.page.locator('iframe[data-ref="frame"]').filter({ visible: true }).count() === 0) {
      await from.page.locator(BENCH).click();
    }
    const frame = await framed(from.web, 'Bench');
    await client(frame, 'await workspace.ready;');
    return frame;
  }

  const write = (frame: Frame, scope: string, path: string, text: string) => client(frame, `return workspace.files.write('${scope}', '${path}', ${JSON.stringify(text)}).then(() => 'kept', ({ message }) => message)`);
  const read = async (frame: Frame, scope: string, path: string) => client(frame, `return workspace.files.read('${scope}', '${path}').then(({ text }) => text, () => null)`);

  /** Makes the browser take `ms` to store a file called `file`, or refuse it with the error `refusal`. */
  const hinder = (file: string, how: { ms?: number; refusal?: string }) => tab.page.evaluate(([wanted, { ms = 0, refusal }]) => {
    const { createWritable } = FileSystemFileHandle.prototype;
    FileSystemFileHandle.prototype.createWritable = async function (options) {
      if (this.name === wanted) {
        await new Promise((resolve) => setTimeout(resolve, ms));
        if (refusal) {
          throw new DOMException(refusal, refusal);
        }
      }
      return createWritable.call(this, options);
    };
  }, [file, how] as const);

  /** The tab ends at once, asked nothing, and the project is opened in another. */
  async function comeBack(): Promise<void> {
    const context = tab.page.context();
    // One left keeps a browser with a profile open.
    const next = await context.newPage();
    await tab.page.close();
    tab = await ProjectTab.open(context, site, address);
    await next.close();
    await tab.settled();
  }

  it('is in the project and there for the workspace after a reload', async () => {
    await tab.settled();
    const frame = await bench();
    expect(await write(frame, 'project', 'jobs/one.json', '{ "one": 1 }')).toBe('kept');
    expect(await write(frame, 'user', 'rates/wood.json', '{ "oak": 9 }')).toBe('kept');
    expect((await place.kept(tab))[`${DATA}jobs/one.json`].toString()).toBe('{ "one": 1 }');
    await tab.reload();
    await tab.settled();
    const again = await bench();
    expect(await read(again, 'project', 'jobs/one.json')).toBe('{ "one": 1 }');
    expect(await read(again, 'user', 'rates/wood.json')).toBe('{ "oak": 9 }');
  });

  it('goes along in the file that is downloaded, but for what is the user\'s own', async ({ skip }) => {
    // A folder is the user's already, and is not offered for download.
    skip(place instanceof DiskFolder);
    await tab.page.locator('[data-ref="project"]').click();
    const [download] = await Promise.all([tab.page.waitForEvent('download'), tab.page.getByText('Download as ZIP').click()]);
    const other = await ProjectTab.open(tab.page.context(), site);
    await other.openFile(download.suggestedFilename(), await readFile(await download.path()));
    expect(await other.read(`${DATA}jobs/one.json`)).toBe('{ "one": 1 }');
    expect(Object.keys((await other.storedBytes())!).filter((file) => file.includes('wood'))).toEqual([]);
    await other.page.close();
  });

  it('is there for the user in another project, and not what is the first project\'s', async () => {
    const other = await place.openSecond(site);
    await other.settled();
    const frame = await bench(other);
    expect(await read(frame, 'user', 'rates/wood.json')).toBe('{ "oak": 9 }');
    expect(await read(frame, 'project', 'jobs/one.json')).toBeNull();
    await other.page.close();
  });

  it('is told as kept only once it is, so that a tab closed right after loses nothing', async () => {
    const frame = await bench();
    await hinder('late.json', { ms: 1_500 });
    const began = Date.now();
    expect(await write(frame, 'project', 'jobs/late.json', '{ "late": 1 }')).toBe('kept');
    expect(Date.now() - began).toBeGreaterThan(1_400);
    await comeBack();
    expect((await place.kept(tab))[`${DATA}jobs/late.json`].toString()).toBe('{ "late": 1 }');
    expect(await write(await bench(), 'user', 'rates/late.json', '{ "late": 2 }')).toBe('kept');
    await comeBack();
    expect(await read(await bench(), 'user', 'rates/late.json')).toBe('{ "late": 2 }');
  });

  it('is told as not kept, with the reason, when the browser does not store it', async () => {
    const frame = await bench();
    await hinder('full.json', { refusal: 'QuotaExceededError' });
    expect(await write(frame, 'project', 'jobs/full.json', '{}')).toContain('no room left');
    expect(await write(frame, 'project', 'jobs/fits.json', '{}')).toBe('kept');
    await client(frame, "await workspace.files.delete('project', 'jobs/full.json')");
    await tab.saved();
    const kept = await place.kept(tab);
    expect([`${DATA}jobs/full.json` in kept, `${DATA}jobs/fits.json` in kept]).toEqual([false, true]);
  });

  it('is still there for a workspace that was open as its engine died, which goes on with the next', async () => {
    const frame = await bench();
    await frame.evaluate('window.mark = "typed"');
    await tab.killEngine();
    await tab.page.getByText('The engine stopped unexpectedly. Your project is as you left it.').waitFor();
    expect(await write(frame, 'project', 'jobs/lost.json', '{}')).not.toBe('kept');
    const from = await tab.web.told();
    await tab.button('Restart engine').click();
    await tab.settled(from);
    const after = await bench();
    await expect.poll(() => read(after, 'project', 'jobs/one.json'), POLL).toBe('{ "one": 1 }');
    expect(await read(after, 'user', 'rates/wood.json')).toBe('{ "oak": 9 }');
    expect(await write(after, 'project', 'jobs/after.json', '{ "after": 1 }')).toBe('kept');
    expect((await place.kept(tab))[`${DATA}jobs/after.json`].toString()).toBe('{ "after": 1 }');
    expect(await client(after, "return workspace.request('data.query', { provider: '@acme/bench:solids' })")).toMatchObject({ solids: 1 });
    expect(await after.evaluate('window.mark ?? null')).toBe('typed');
    expect((await json(tab.web, 'GET', 'api/health')).ok).toBe(true);
  });

  it('is told as not kept when the engine is ended before it is', async () => {
    const frame = await bench();
    await hinder('slow.json', { ms: 6_000 });
    const pending = write(frame, 'project', 'jobs/slow.json', '{}');
    await tab.page.waitForTimeout(500);
    const from = await tab.web.told();
    await tab.page.locator('[data-ref="project"]').click();
    await tab.button('Restart engine').click();
    expect(await pending).not.toBe('kept');
    await tab.settled(from);
  });

  it('is told as not kept when the user stops an engine that hangs, and lets the next one wait', async () => {
    const frame = await bench();
    const model = await tab.read('plate.part.js');
    expect((await tab.web.ask('POST', 'api/files/write', { path: 'plate.part.js', content: `${model}\nfor (let n = 1; n > 0;) { n = n % 7 + 1; }\n` })).status).toBe(200);
    // Its answer comes after the render, and so never.
    void tab.web.ask('POST', 'api/files/open', { path: 'plate.part.js' }).catch(() => {});
    const notice = tab.page.locator('#fluidcad-engine-notice');
    await tab.page.waitForTimeout(1_000);
    const pending = write(frame, 'project', 'jobs/hung.json', '{}');
    await notice.getByRole('button', { name: 'Stop' }).click({ timeout: 40_000 });
    expect(await pending).not.toBe('kept');
    await notice.getByText('The engine was stopped').waitFor();
    const next = await bench();
    await expect.poll(() => write(next, 'project', 'jobs/by-itself.json', '{}'), POLL).toBe('kept');
    await tab.page.waitForTimeout(1_000);
    expect(await notice.getByText('The engine was stopped').isVisible()).toBe(true);
    const from = await tab.web.told();
    // A model changed that is not the one it would render first: the engine goes on.
    expect((await tab.web.ask('POST', 'api/files/write', { path: 'plate.part.js', content: model })).status).toBe(200);
    await expect.poll(async () => (await tab.web.messages(from)).map(({ type }) => type), { timeout: 60_000 }).toContain('scene-rendered');
    expect(await notice.isVisible()).toBe(false);
  });
}));
