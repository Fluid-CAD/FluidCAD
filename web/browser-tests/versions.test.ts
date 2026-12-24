import type { Browser, BrowserContext, Page } from 'playwright';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { EngineBuild } from '../engine-build.ts';
import { BROWSER, openBrowser } from './browser.ts';
import { SiteCopy } from './site-copy.ts';
import { WebPage } from './web-page.ts';

// Several versions of the app on one site: a project stays with its own until
// the user moves it, and opens nowhere else. Playwright's WebKit for Linux has
// no file system to keep a project in, and so no project to open.

const CURRENT = EngineBuild.version;
const NEXT = '9.1.0';
const LONG = { timeout: 60_000 };

describe.skipIf(BROWSER === 'webkit')(`the versions of the site in ${BROWSER}`, () => {
  let browser: Browser;
  let site: SiteCopy;
  let context: BrowserContext;
  let page: Page;

  beforeAll(async () => {
    [site, browser] = await Promise.all([SiteCopy.start(), openBrowser()]);
    await site.release(NEXT, [CURRENT, NEXT]);
  });

  afterAll(async () => {
    await browser?.close();
    await site?.close();
  });

  beforeEach(async () => {
    site.know([CURRENT, NEXT]);
    context = await browser.newContext(WebPage.CONTEXT);
    // Projects in the browser everywhere: no test can answer a folder picker.
    await context.addInitScript(() => { delete (window as { showDirectoryPicker?: unknown }).showDirectoryPicker; });
    page = await context.newPage();
  });

  afterEach(async ({ task }) => {
    if (task.result?.state === 'fail') {
      await page.screenshot({ path: `${import.meta.dirname}/out/${BROWSER}-${task.name.replace(/\W+/g, '-')}.png` }).catch(() => {});
    }
    await context.close();
  });

  /** Opens the ZIP of a project with its pin at `version`, from the start page. */
  const openPinned = async (version: string) => {
    await page.goto(site.url);
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Open ZIP' }).first().click()]);
    await chooser.setFiles({ name: 'Lamp.zip', mimeType: 'application/zip', buffer: await projectFile(version) });
  };
  const card = () => page.locator('[data-project-path]');
  const offer = () => page.locator('#fluidcad-upgrade-offer');
  const editorOf = (version: string) => page.waitForURL(`${site.editorOf(version)}?project=*`, LONG);
  const rendered = () => page.waitForFunction(() => document.querySelector('#fluidcad-viewer canvas') !== null && !document.querySelector('#fluidcad-loading:not(.hidden)'), null, LONG);
  /** The version the engine behind the page says it is. */
  const pinOf = () => page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const projects = await root.getDirectoryHandle('projects');
    const [id] = await Array.fromAsync((projects as unknown as { keys(): AsyncIterable<string> }).keys());
    const project = await projects.getDirectoryHandle(id);
    return JSON.parse(await (await (await project.getFileHandle('fluidcad.json')).getFile()).text()).engine as string;
  });

  it('opens each project in its own, side by side, and offers the newer one in the editor', async () => {
    await openPinned(CURRENT);
    await editorOf(CURRENT);
    await rendered();
    await offer().getByText(`FluidCAD ${NEXT} is available`).waitFor(LONG);
    expect(await pinOf()).toBe(CURRENT);

    const other = await context.newPage();
    await other.goto(site.url);
    await other.getByRole('button', { name: 'New Project' }).first().click();
    await other.getByRole('textbox', { name: /name/i }).fill('Desk');
    await other.getByRole('button', { name: /^Create/ }).last().click();
    await other.waitForURL(`${site.editorOf(NEXT)}?project=*`, LONG);
    await other.close();

    await offer().getByRole('button', { name: `Upgrade to ${NEXT}` }).click();
    await editorOf(NEXT);
    await rendered();
    await page.goto(site.url);
    await expect.poll(() => card().filter({ hasText: 'Lamp' }).textContent()).toContain(`latest (${NEXT})`);
  }, 180_000);

  it('says no more of it once the user keeps theirs', async () => {
    await openPinned(CURRENT);
    await editorOf(CURRENT);
    await offer().getByRole('button', { name: `Keep ${CURRENT}` }).click(LONG);
    await page.waitForTimeout(500);
    await page.reload();
    await rendered();
    await page.waitForTimeout(2_000);
    expect(await offer().isVisible()).toBe(false);
    expect(await pinOf()).toBe(CURRENT);
  }, 120_000);

  it('changes the version from the start page, and back', async () => {
    await openPinned(CURRENT);
    await editorOf(CURRENT);
    await page.goto(site.url);
    await card().getByRole('button', { name: `${CURRENT} · update` }).click();
    const dialog = page.getByRole('dialog', { name: 'Engine version' });
    expect(await dialog.getByRole('button', { name: 'Compare first' }).isVisible()).toBe(false);
    await dialog.getByRole('button', { name: `Switch to ${NEXT}` }).click();
    await card().getByText(`latest (${NEXT})`).waitFor();
    expect(await pinOf()).toBe(NEXT);
    await card().getByRole('button', { name: /More actions/ }).click();
    await page.getByRole('menuitem', { name: 'Change engine version…' }).click();
    await dialog.getByText(CURRENT).click();
    await dialog.getByRole('button', { name: `Switch to ${CURRENT}` }).click();
    await card().getByText(`${CURRENT} · update`).waitFor();
  }, 120_000);

  it('asks before it moves a project whose version is not here, in the editor as on the start page', async () => {
    await openPinned(NEXT);
    await editorOf(NEXT);
    await rendered();
    const address = page.url();
    // The address of a version that has the project, with another pin meanwhile.
    await page.goto(site.url);
    await setPin(page, '0.1.0');
    await page.goto(address);
    const message = page.getByRole('alertdialog');
    await message.getByRole('heading', { name: `Open with FluidCAD ${CURRENT}?` }).waitFor(LONG);
    expect(await pinOf()).toBe('0.1.0');
    await message.getByRole('button', { name: `Move to ${CURRENT}` }).click();
    await editorOf(CURRENT);
    await rendered();
    expect(await pinOf()).toBe(CURRENT);
  }, 120_000);

  it('opens nothing newer than it has, and an address of another version where the project belongs', async () => {
    await openPinned(NEXT);
    await editorOf(NEXT);
    const id = new URL(page.url()).searchParams.get('project');
    await page.goto(`${site.editorOf(CURRENT)}?project=${id}`);
    await editorOf(NEXT);
    await rendered();
    site.know([CURRENT]);
    await page.goto(`${site.editorOf(CURRENT)}?project=${id}`);
    const message = page.getByRole('alertdialog');
    await message.getByRole('heading', { name: '“Lamp” needs a newer FluidCAD' }).waitFor(LONG);
    expect(await message.textContent()).toContain(`made with FluidCAD ${NEXT}`);
    await message.getByRole('button', { name: 'All projects' }).click();
    await page.waitForURL(site.url);
    await card().click();
    await page.getByRole('alert').getByText(`made with FluidCAD ${NEXT}`).waitFor();
    expect(await pinOf()).toBe(NEXT);
  }, 120_000);
});

/** Pins the only project there is to `version`, behind the app's back. */
async function setPin(page: Page, version: string): Promise<void> {
  await page.evaluate(async (engine) => {
    const root = await navigator.storage.getDirectory();
    const projects = await root.getDirectoryHandle('projects');
    const [id] = await Array.fromAsync((projects as unknown as { keys(): AsyncIterable<string> }).keys());
    const file = await (await projects.getDirectoryHandle(id)).getFileHandle('fluidcad.json');
    const writable = await file.createWritable();
    await writable.write(JSON.stringify({ engine }));
    await writable.close();
  }, version);
}

async function projectFile(version: string): Promise<Buffer> {
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  zip.file('fluidcad.json', JSON.stringify({ engine: version }));
  zip.file('lamp.part.js', `import { extrude, rect, sketch } from 'fluidcad/core';\nsketch('top', () => { rect(20, 10); });\nextrude(5);\n`);
  return zip.generateAsync({ type: 'nodebuffer' });
}
