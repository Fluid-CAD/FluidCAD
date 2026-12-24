import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import type { Browser, BrowserContext } from 'playwright';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { EngineBuild } from '../engine-build.ts';
import { ProjectExport } from '../../shell/src/project-file/project-export.ts';
import { ProjectImport } from '../../shell/src/project-file/project-import.ts';
import { BROWSER, openBrowser, serveSite, type Site } from './browser.ts';
import { DesktopEngine } from './desktop-engine.ts';
import { json } from './engine.ts';
import { PLATE } from './plate.ts';
import { POLL, ProjectTab } from './project-tab.ts';
import { WebPage } from './web-page.ts';

// A project kept in the browser, from the start page through its editing to
// the file the user takes away, past every way a tab or its engine can end.
// Each test goes on from the one before. Playwright's WebKit for Linux has no
// file system of its own to keep a project in, so there only what the page
// says of that is seen.

/** A disc, as high as asked. In one line, as Playwright's Firefox puts in several twice. */
const DISC = (height: number) => 'import { circle, extrude, part, sketch } from "fluidcad/core"; '
  + `export const part1 = part("Part 1", () => { sketch("xy", () => { circle([0, 0], 40); }); extrude(${height}); });`;
const PART = 'part1.part.js';

/** The project file the desktop app makes of a folder `name` in `desk` with these files. */
async function exportFromDesktop(desk: string, name: string, files: Record<string, string | Uint8Array>): Promise<string> {
  const root = path.join(desk, name);
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), content);
  }
  const file = path.join(desk, ProjectExport.fileNameOf(root));
  await ProjectExport.write(root, file);
  return file;
}

const filesIn = (folder: string): Record<string, string> => Object.fromEntries(readdirSync(folder, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => path.join(entry.parentPath, entry.name))
  .map((file) => [path.relative(folder, file), readFileSync(file, 'base64')]));

/** Without the picture and the rest the editor keeps in the project. */
const withoutOwn = (files: Record<string, string>) => Object.fromEntries(Object.entries(files).filter(([file]) => !file.startsWith('.fluidcad')));

describe.skipIf(BROWSER === 'webkit')(`a project in the storage of ${BROWSER}`, () => {
  let browser: Browser;
  let site: Site;
  let context: BrowserContext;
  let tab: ProjectTab;
  let project: string;

  beforeAll(async () => {
    [site, browser] = await Promise.all([serveSite(), openBrowser()]);
    context = await browser.newContext(WebPage.CONTEXT);
    await context.addInitScript(() => { delete (window as { showDirectoryPicker?: unknown }).showDirectoryPicker; });
    tab = await ProjectTab.open(context, site);
  });

  afterAll(async () => {
    await browser?.close();
    await site?.close();
  });

  afterEach(async ({ task }) => {
    if (task.result?.state === 'fail') {
      await tab.page.screenshot({ path: `${import.meta.dirname}/out/${BROWSER}-${task.name.replace(/\W+/g, '-')}.png` }).catch(() => {});
    }
  });

  /** The project in a new tab, the one before being gone. */
  const again = async () => {
    tab = await ProjectTab.open(context, site, `${site.editor}?project=${project}`);
    await tab.web.ready();
  };

  it('is made on the start page, and has the name its user gave it', async () => {
    await tab.create('Desk lamp');
    project = tab.id;
    expect(await tab.page.title()).toBe('Desk lamp - FluidCAD');
    expect(await tab.page.locator('[data-ref="project"]').textContent()).toContain('Desk lamp');
    await tab.saved();
    expect(Object.keys((await tab.stored())!)).toContain(PART);
  });

  it('keeps what is typed when it is saved, and what a dialog and a request make at once', async () => {
    await tab.type(DISC(10));
    await expect.poll(() => tab.size(), POLL).toEqual([40, 40, 10]);
    expect((await tab.stored())![PART]).not.toContain('extrude(10)');
    await tab.save();
    await expect.poll(async () => (await tab.stored())![PART], POLL).toBe(DISC(10));
    await tab.write('sizes.params.js', PLATE['sizes.params.js']);
    expect((await tab.web.ask('POST', 'api/files/mkdir', { path: 'to come' })).status).toBe(200);
    await expect.poll(() => tab.stored(), POLL).toMatchObject({ 'sizes.params.js': PLATE['sizes.params.js'], 'to come/': '' });
    await tab.saved();
  });

  it('is as it was after a reload, its empty folder too', async () => {
    const before = await tab.stored();
    await tab.reload();
    await expect.poll(() => tab.size(), POLL).toEqual([40, 40, 10]);
    expect(await tab.read('sizes.params.js')).toBe(PLATE['sizes.params.js']);
    expect(JSON.stringify(await json(tab.web, 'GET', 'api/files/tree'))).toContain('to come');
    expect(await tab.stored()).toEqual(before);
  });

  it('has the unsaved text back after its tab crashed, and the file as it was', async () => {
    await tab.type(DISC(25));
    await tab.page.waitForTimeout(600);
    if (BROWSER === 'chromium') {
      // As the system does when memory runs out.
      const { processInfo } = await (await browser.newBrowserCDPSession()).send('SystemInfo.getProcessInfo');
      processInfo.filter(({ type }) => type === 'renderer').forEach(({ id }) => process.kill(id, 'SIGKILL'));
    }
    await tab.page.close();
    await again();
    await tab.page.getByText(`Your unsaved changes to ${PART} are back.`).waitFor();
    await expect.poll(() => tab.size(), POLL).toEqual([40, 40, 25]);
    await tab.showCode();
    await expect.poll(() => tab.code(), POLL).toContain('extrude(25)');
    expect((await tab.stored())![PART]).toBe(DISC(10));
    await tab.save();
    await expect.poll(async () => (await tab.stored())![PART], POLL).toBe(DISC(25));
  });

  it('asks which text stays when the file of an unsaved one has changed since', async () => {
    const changeOnDisk = async (height: number) => {
      await tab.type(DISC(height));
      await tab.page.waitForTimeout(600);
      await tab.page.close();
      // As another version of the page, or a tool of the browser's, would.
      const other = await ProjectTab.open(context, site);
      await other.page.evaluate(async ([id, path, text]) => {
        const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('projects');
        const writable = await (await (await root.getDirectoryHandle(id)).getFileHandle(path)).createWritable();
        await writable.write(text);
        await writable.close();
      }, [project, PART, DISC(height + 1)]);
      await other.page.close();
      await again();
    };
    await changeOnDisk(30);
    await tab.notice.getByText(`${PART} changed on disk, and you have unsaved changes to it.`).waitFor();
    expect((await tab.stored())![PART]).toBe(DISC(31));
    await tab.notice.getByRole('button', { name: 'Compare' }).click();
    const dialog = () => tab.page.getByRole('dialog', { name: PART });
    await dialog().getByText('extrude(30)').waitFor();
    await dialog().getByText('extrude(31)').waitFor();
    await dialog().getByRole('button', { name: 'Use the one on disk' }).click();
    await expect.poll(() => tab.size(), POLL).toEqual([40, 40, 31]);
    await expect.poll(() => tab.notice.isVisible(), POLL).toBe(false);

    await changeOnDisk(35);
    await tab.notice.getByRole('button', { name: 'Compare' }).click();
    await dialog().getByRole('button', { name: 'Keep mine' }).click();
    expect((await tab.stored())![PART]).toBe(DISC(36));
    await tab.save();
    await expect.poll(async () => (await tab.stored())![PART], POLL).toBe(DISC(35));
  });

  it('loses nothing to an engine that dies in the middle of the work', async () => {
    await tab.type(DISC(12));
    await tab.write('last.params.js', '// the last thing made');
    const [engine] = tab.page.workers().filter((worker) => worker.url().includes('/engine/'));
    await engine.evaluate(() => self.close()).catch(() => {});
    const restart = tab.button('Restart engine');
    await restart.waitFor();
    const from = await tab.web.told();
    await restart.click();
    await expect.poll(async () => (await tab.web.messages(from)).some(({ type }) => type === 'scene-rendered'), { timeout: 30_000 }).toBe(true);
    expect(await tab.read('last.params.js')).toBe('// the last thing made');
    expect((await tab.stored())!['last.params.js']).toBe('// the last thing made');
    await expect.poll(() => tab.size(), POLL).toEqual([40, 40, 12]);
    await tab.save();
    await expect.poll(async () => (await tab.stored())![PART], POLL).toBe(DISC(12));
  });

  it('says what could not be stored and why, asks before the tab closes, and tries again', async () => {
    await tab.page.evaluate(() => {
      const { getFileHandle } = FileSystemDirectoryHandle.prototype;
      FileSystemDirectoryHandle.prototype.getFileHandle = function (name, options) {
        return options?.create && name.includes('full') ? Promise.reject(new DOMException('No room', 'QuotaExceededError')) : getFileHandle.call(this, name, options);
      };
      (window as any).makeRoom = () => { FileSystemDirectoryHandle.prototype.getFileHandle = getFileHandle; };
    });
    await tab.write('full.params.js', '// too much');
    await expect.poll(() => tab.status.textContent(), POLL).toContain('Not saved');
    await tab.notice.getByText('full.params.js: there is no room left. Free some disk space.').waitFor();
    const asked = tab.page.waitForEvent('dialog');
    tab.page.close({ runBeforeUnload: true }).catch(() => {});
    const dialog = await asked;
    expect(dialog.type()).toBe('beforeunload');
    await dialog.dismiss();
    await tab.page.evaluate(() => (window as any).makeRoom());
    await tab.notice.getByRole('button', { name: 'Try again' }).click();
    await tab.saved();
    expect((await tab.stored())!['full.params.js']).toBe('// too much');
    expect(await tab.notice.isVisible()).toBe(false);
  });

  it('is in one tab at a time, and what is unsaved goes along to the one that takes it', async () => {
    await tab.type(DISC(14));
    const first = tab;
    tab = await ProjectTab.open(context, site, `${site.editor}?project=${project}`);
    await tab.message.getByText('“Desk lamp” is open in another tab', { exact: true }).waitFor();
    await tab.message.getByRole('button', { name: 'Open it here' }).click();
    await tab.web.ready();
    await tab.showCode();
    await expect.poll(() => tab.code(), POLL).toContain('extrude(14)');
    await first.message.getByText('“Desk lamp” is open in another tab now').waitFor();
    await expect.poll(() => first.page.workers().filter((worker) => worker.url().includes('/engine/')), POLL).toEqual([]);
    const before = await tab.stored();
    await first.page.bringToFront();
    await first.page.keyboard.insertText('nothing');
    await first.page.waitForTimeout(600);
    expect(await tab.stored()).toEqual(before);

    await first.message.getByRole('button', { name: 'Open it here' }).click();
    await tab.message.getByText('“Desk lamp” is open in another tab now').waitFor();
    await first.web.ready();
    await first.showCode();
    await expect.poll(() => first.code(), POLL).toContain('extrude(14)');
    await tab.page.close();
    tab = first;
    await tab.save();
    await expect.poll(async () => (await tab.stored())![PART], POLL).toBe(DISC(14));
  });

  it('opens by itself once the other tab is closed', async () => {
    const first = tab;
    tab = await ProjectTab.open(context, site, `${site.editor}?project=${project}`);
    await tab.message.getByText('is open in another tab').waitFor();
    await first.page.close();
    await tab.web.ready();
    expect(await tab.message.count()).toBe(0);
  });

  it('takes in a STEP file of several solids, with all it is made into', async () => {
    const desktop = await DesktopEngine.start({ ...PLATE, 'plate.part.js': `import { circle, extrude, part, sketch } from 'fluidcad/core';

export const pair = part('Pair', () => {
  sketch('xy', () => { circle([0, 0], 10); });
  extrude(5).new();
  sketch('xz', () => { circle([0, 0], 4); });
  extrude(50).new();
});
` });
    let step: string;
    let wanted: Record<string, string>;
    try {
      await desktop.render('plate.part.js');
      const { shapes } = await json(desktop, 'GET', 'api/scene/shapes');
      const shapeIds = shapes.filter(({ type }: { type: string }) => type === 'solid').map(({ shapeId }: { shapeId: string }) => shapeId);
      expect(shapeIds).toHaveLength(2);
      step = (await desktop.ask('POST', 'api/export', { format: 'step', shapeIds, includeColors: true })).body;
      expect((await desktop.ask('POST', 'api/import-file', { fileName: 'pair.step', data: Buffer.from(step, 'latin1').toString('base64') })).status).toBe(200);
      wanted = Object.fromEntries(await Promise.all(['brep', 'colors.json', 'import.json']
        .map(async (type) => [`imports/pair.${type}`, (await desktop.ask('GET', `api/files/raw?path=imports/pair.${type}`)).body])));
    } finally {
      await desktop.stop();
    }
    await tab.page.locator('input[type="file"][accept=".step,.stp"]').setInputFiles({ name: 'pair.step', mimeType: 'application/step', buffer: Buffer.from(step, 'latin1') });
    const solids = async () => (await json(tab.web, 'GET', 'api/scene/shapes')).shapes.filter(({ type }: { type: string }) => type === 'solid').length;
    await expect.poll(solids, { timeout: 30_000 }).toBe(3);
    await tab.saved();
    const timeless = (files: Record<string, string>) => Object.fromEntries(Object.entries(files)
      .filter(([path]) => /^imports\/./.test(path)).map(([path, content]) => [path, content.replace(/"importedAt": ".*?"/, '')]));
    expect(timeless((await tab.stored())!)).toEqual(timeless(wanted));
    await tab.reload();
    await expect.poll(solids, { timeout: 30_000 }).toBe(3);
    expect(timeless((await tab.stored())!)).toEqual(timeless(wanted));
  });

  it('hands its exports over where the user says, and tells one who changed their mind nothing', async () => {
    await tab.page.evaluate(() => {
      (window as any).showSaveFilePicker = async (options: any) => {
        (window as any).asked = options;
        if ((window as any).isRefusing) {
          throw new DOMException('The user aborted a request.', 'AbortError');
        }
        return (await navigator.storage.getDirectory()).getFileHandle(options.suggestedName, { create: true });
      };
    });
    const exportStep = async () => {
      await tab.button('Export a solid or surface').click();
      await tab.page.locator('button:has([data-thumb])').first().click();
      await tab.page.locator('[data-ref="export-btn"]').filter({ visible: true }).click();
    };
    await exportStep();
    const written = () => tab.page.evaluate(async () => {
      try {
        return await (await (await (await navigator.storage.getDirectory()).getFileHandle('part1.step')).getFile()).text();
      } catch {
        return '';
      }
    });
    await expect.poll(written, POLL).toContain('END-ISO-10303-21');
    expect(await tab.page.evaluate(() => (window as any).asked)).toMatchObject({ suggestedName: 'part1.step', types: [{ accept: { 'application/octet-stream': ['.step', '.stp'] } }] });
  });

  it('is on the start page with its picture, is downloaded and deleted there, and comes back from the file', async () => {
    await tab.page.waitForTimeout(2_500);
    await tab.toStart();
    const picture = tab.card('Desk lamp').locator('img');
    await expect.poll(() => picture.evaluate((image: HTMLImageElement) => image.naturalWidth).catch(() => 0), POLL).toBeGreaterThan(100);
    const menu = async (item: string | RegExp) => {
      await tab.card('Desk lamp').hover();
      await tab.button('More actions for Desk lamp').click();
      await tab.page.getByRole('menuitem', { name: item }).click();
    };
    const before = await tab.stored(project);
    const [download] = await Promise.all([tab.page.waitForEvent('download'), menu('Download as ZIP')]);
    const file = await download.path();
    await expect.poll(() => tab.card('Desk lamp').textContent(), POLL).toContain('Downloaded');
    await menu(/Delete/);
    await tab.page.getByRole('dialog').getByRole('button', { name: /Delete/ }).click();
    await expect.poll(() => tab.card('Desk lamp').count(), POLL).toBe(0);
    expect(await tab.stored(project)).toBeNull();

    const { readFile } = await import('node:fs/promises');
    await tab.openFile(download.suggestedFilename(), await readFile(file));
    expect(tab.id).not.toBe(project);
    expect(await tab.page.title()).toBe('Desk lamp - FluidCAD');
    await tab.saved();
    expect(await tab.stored()).toEqual(before);
  });

  it('is downloaded from the editor as it is there, saved or not yet', async () => {
    await tab.write('newest.params.js', '// new');
    await tab.page.locator('[data-ref="project"]').click();
    await tab.page.getByText('Changes not downloaded').waitFor();
    const [download] = await Promise.all([tab.page.waitForEvent('download'), tab.page.getByText('Download as ZIP').click()]);
    expect(download.suggestedFilename()).toMatch(/^Desk lamp\./);
    await tab.page.locator('[data-ref="project"]').click();
    await tab.page.getByText(/^Downloaded/).waitFor();
    await tab.page.keyboard.press('Escape');
  });

  it('is deleted while its address is still about, which then says so', async () => {
    const address = tab.page.url();
    await tab.toStart();
    await tab.card('Desk lamp').hover();
    await tab.button('More actions for Desk lamp').click();
    await tab.page.getByRole('menuitem', { name: /Delete/ }).click();
    await tab.page.getByRole('dialog').getByRole('button', { name: /Delete/ }).click();
    await expect.poll(() => tab.card('Desk lamp').count(), POLL).toBe(0);
    await tab.page.goto(address);
    await tab.message.getByText('This project is not in this browser').waitFor();
    await tab.message.getByRole('button', { name: 'All projects' }).click();
    await tab.page.waitForURL(site.url);
  });

  it('is not what an ordinary ZIP file holds, which is refused in words and not kept', async () => {
    const zip = new JSZip().file('Photos/1.jpg', Buffer.from([255, 216, 255])).file('Photos/notes.txt', 'Dear all');
    const cards = await tab.page.locator('[data-project-path]').count();
    const [chooser] = await Promise.all([tab.page.waitForEvent('filechooser'), tab.button('Open ZIP').first().click()]);
    await chooser.setFiles({ name: 'holiday.zip', mimeType: 'application/zip', buffer: await zip.generateAsync({ type: 'nodebuffer' }) });
    await tab.page.getByText('There is no FluidCAD project in “holiday.zip”: it has no model file at its top.').waitFor();
    expect(await tab.page.locator('[data-project-path]').count()).toBe(cards);
  });

  it('comes from the desktop app and goes back to it with every byte', async () => {
    const desk = mkdtempSync(path.join(tmpdir(), 'fluidcad-desktop-'));
    try {
      const file = await exportFromDesktop(desk, 'Desk plate', {
        ...PLATE,
        // Another engine's would be asked about first.
        'fluidcad.json': `{\n    "engine": "${EngineBuild.version}"\n}\n`,
        'fonts/Own.ttf': Buffer.from([0, 255, 13, 10, 26, 128]),
        'packages/@acme/kit/1.0.0/manifest.json': '{ "name": "@acme/kit", "version": "1.0.0" }\r\n',
      });
      await tab.openFile(path.basename(file), readFileSync(file));
      await expect.poll(() => tab.size(), POLL).toBeDefined();
      await tab.saved();
      await tab.page.locator('[data-ref="project"]').click();
      const [download] = await Promise.all([tab.page.waitForEvent('download'), tab.page.getByText('Download as ZIP').click()]);
      const back = path.join(desk, download.suggestedFilename());
      await download.saveAs(back);
      await (await ProjectImport.open(back)).unpackTo(path.join(desk, 'Back'));
      expect(withoutOwn(filesIn(path.join(desk, 'Back')))).toEqual(filesIn(path.join(desk, 'Desk plate')));
    } finally {
      rmSync(desk, { recursive: true, force: true });
    }
  });

  it('asked nobody but its own site, and broke none of its rules', () => {
    expect(tab.web.troubles).toEqual([]);
  });
});

describe(`the two pages in ${BROWSER}`, () => {
  let browser: Browser;
  let site: Site;

  beforeAll(async () => {
    [site, browser] = await Promise.all([serveSite(), openBrowser()]);
  });

  afterAll(async () => {
    await browser?.close();
    await site?.close();
  });

  it('say so where the browser has nowhere to keep a project', async () => {
    const context = await browser.newContext(WebPage.CONTEXT);
    await context.addInitScript(() => {
      delete (window as { showDirectoryPicker?: unknown }).showDirectoryPicker;
      Object.defineProperty(navigator.storage, 'getDirectory', { value: () => Promise.reject(new DOMException('Not here', 'SecurityError')) });
    });
    const tab = await ProjectTab.open(context, site, `${site.editor}?project=some`);
    await tab.message.getByRole('button', { name: 'All projects' }).waitFor();
    expect(await tab.message.textContent()).toMatch(/private|browser/i);
    expect(tab.page.workers()).toEqual([]);
    await context.close();
  });

  it('are light from the first frame for who has them light', async () => {
    const context = await browser.newContext(WebPage.CONTEXT);
    await context.addInitScript(() => {
      const themes: string[] = [];
      (window as any).themes = themes;
      const look = () => {
        themes.push(document.body ? getComputedStyle(document.body).backgroundColor : 'none');
        if (performance.now() < 3_000) {
          requestAnimationFrame(look);
        }
      };
      requestAnimationFrame(look);
    });
    await context.addInitScript(({ name, files }) => {
      if (location.pathname !== '/') {
        window.fluidcadProject = { name, files };
      }
    }, { name: 'plate', files: Object.fromEntries(Object.entries(PLATE).map(([path, content]) => [path, { content }])) });
    const tab = await ProjectTab.open(context, site, site.editor);
    await tab.web.ready();
    await tab.button(/light|theme/i).first().click();
    await expect.poll(() => tab.page.evaluate(() => document.documentElement.dataset.theme), POLL).toBe('fluidcad-light');
    await expect.poll(() => tab.page.evaluate(() => new Promise((resolve, reject) => {
      const request = indexedDB.open('fluidcad-preferences');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const got = request.result.transaction('preferences').objectStore('preferences').get('theme');
        got.onsuccess = () => { request.result.close(); resolve(got.result?.value); };
      };
    })), POLL).toBe('fluidcad-light');
    const shades = async () => [...new Set(await tab.page.evaluate(() => (window as any).themes as string[]))].filter((shade) => shade !== 'none' && shade !== 'rgba(0, 0, 0, 0)');
    for (const url of [site.editor, site.url]) {
      await tab.page.goto(url);
      await tab.page.waitForTimeout(3_000);
      expect(await tab.page.evaluate(() => document.documentElement.dataset.theme), url).toBe('fluidcad-light');
      expect(await shades(), url).toHaveLength(1);
    }
    await context.close();
  });
});
