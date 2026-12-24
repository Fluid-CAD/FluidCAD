import type { Browser, Page } from 'playwright';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { BROWSER, openBrowser, serveSite, type Site } from './browser.ts';
import { DesktopEngine } from './desktop-engine.ts';
import { json } from './engine.ts';
import { PLATE } from './plate.ts';
import { WebPage } from './web-page.ts';

// The page as its user has it: one part, changed in the sketch, with a
// dialog, a parameter and in the code, and taken out of it. Each test goes on
// from the one before.

const POLL = { timeout: 15_000 };

const solids = (shapes: { type: string; shapeId: string }[]) => shapes.filter(({ type }) => type === 'solid').map(({ shapeId }) => shapeId);

describe(`the page in ${BROWSER}`, () => {
  let browser: Browser;
  let site: Site;
  let web: WebPage;
  let page: Page;

  beforeAll(async () => {
    [site, browser] = await Promise.all([serveSite(), openBrowser()]);
    web = await WebPage.open(browser, site.editor, { name: 'plate', files: PLATE }).then((opened) => opened.ready());
    page = web.page;
  });

  afterAll(async () => {
    await browser?.close();
    await site?.close();
  });

  afterEach(async ({ task }) => {
    if (task.result?.state === 'fail') {
      await page.screenshot({ path: `${import.meta.dirname}/out/${BROWSER}-${task.name.replace(/\W+/g, '-')}.png` });
    }
  });

  const button = (name: string) => page.getByRole('button', { name, exact: true });
  /** The model's text on disk, or what stands for one. */
  const saved = async (path = 'plate.part.js') => (await json(web, 'GET', `api/files/read?path=${path}`)).content;
  /** The code on screen, top to bottom. */
  const code = () => page.locator('.view-line').evaluateAll((lines) => lines
    .map((line) => ({ top: parseFloat((line as HTMLElement).style.top), text: line.textContent!.replaceAll('\u00a0', ' ') }))
    .sort((a, b) => a.top - b.top).map(({ text }) => text).join('\n'));
  /** The size of the only solid along x, y and z. */
  const size = async () => {
    const { shapes } = await json(web, 'GET', 'api/scene/shapes');
    const { boundingBox } = await json(web, 'GET', `api/shape-properties?shapeId=${solids(shapes)[0]}`);
    return boundingBox && ['x', 'y', 'z'].map((axis) => Math.round(1e3 * (boundingBox.max[axis] - boundingBox.min[axis])) / 1e3);
  };
  /** Puts the caret at the end of the line that has `text`. */
  const goToEndOf = async (text: string) => {
    await page.locator('.view-line', { hasText: text }).first().click({ position: { x: 30, y: 8 } });
    await page.keyboard.press('End');
  };

  it('opens on the sketch the model ends with, and changes a dimension in it', async () => {
    await button('Finish sketch').waitFor();
    // The diameter's label is drawn in the scene, which first turns to the
    // sketch. Firefox has it nearer the centre, on the desktop's page as well.
    const [x, y] = BROWSER === 'firefox' ? [735, 490] : [765, 462];
    const value = page.locator('input.expression-input').filter({ visible: true });
    await expect.poll(async () => {
      await page.mouse.dblclick(x, y);
      return value.count();
    }, { ...POLL, interval: 500 }).toBe(1);
    expect(await value.inputValue()).toBe('20');
    await value.fill('24');
    await value.press('Enter');
    await expect.poll(() => saved(), POLL).toContain('diameter(c, 24)');
    await button('Finish sketch').click();
  });

  it('adds a feature with its dialog, whose statement is then in the code', async () => {
    await button('Extrude a sketch or a face').click();
    await page.getByRole('textbox', { name: 'Distance' }).fill('8');
    await button('Apply').click();
    await expect.poll(size, POLL).toEqual([60, 40, 18]);
    await button('Code editor').click();
    await expect.poll(code, POLL).toMatch(/const s = sketch\(base\.endFaces\(\), \(\) => \{[^]*\n {2}extrude\(8, s\)/);
  });

  it('changes a global parameter, in its file and in the model', async () => {
    await button('Global Parameters').click();
    const width = page.locator('[data-global-params] input').first();
    await width.fill('70');
    await width.press('Enter');
    await expect.poll(size, POLL).toEqual([70, 40, 18]);
    expect(await saved('sizes.params.js')).toContain("param('Width', 70)");
    await button('Global Parameters').click();
  });

  it('renders what is typed, and what undo and redo bring back', async () => {
    await goToEndOf('const base = extrude(10)');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Shift+ArrowLeft');
    await page.keyboard.press('Shift+ArrowLeft');
    await page.keyboard.type('15');
    await expect.poll(size, POLL).toEqual([70, 40, 23]);
    await button('Undo').click();
    await expect.poll(size, POLL).toEqual([70, 40, 18]);
    await button('Redo').click();
    await expect.poll(size, POLL).toEqual([70, 40, 23]);
  });

  it('says where the code is wrong, and nothing more once it is right', async () => {
    await goToEndOf('const base = extrude(15)');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Backspace');
    const message = page.locator('[data-ref="message"]').filter({ visible: true });
    await expect.poll(() => message.textContent(), POLL).toMatch(/Unexpected token|missing/);
    const { compileError } = await json(web, 'GET', 'api/scene/compile-error');
    expect(compileError.sourceLocation.line).toBeGreaterThanOrEqual(23);
    await page.keyboard.type(');');
    await expect.poll(() => message.count(), POLL).toBe(0);
    await expect.poll(size, POLL).toEqual([70, 40, 23]);
  });

  it('stays at hand while a slow model renders, and shows the newer one after it', async () => {
    await goToEndOf('const base = extrude(15)');
    await page.keyboard.press('Enter');
    const from = await web.told();
    await page.keyboard.insertText('for (const end = Date.now() + 3000; Date.now() < end;);');
    await expect.poll(async () => (await web.messages(from)).filter(({ state }) => state === 'start').length, { ...POLL, interval: 20 }).toBe(1);
    const asked = Date.now();
    await page.keyboard.press('Shift+Home');
    await page.keyboard.type('cylinderless');
    await page.keyboard.press('Shift+Home');
    await page.keyboard.press('Delete');
    await goToEndOf('extrude(8, s)');
    await code();
    expect(Date.now() - asked, 'the page waited for the render').toBeLessThan(2_000);
    await goToEndOf('const base = extrude(15)');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Backspace');
    await page.keyboard.type('2');
    await expect.poll(size, POLL).toEqual([70, 40, 20]);
    expect((await json(web, 'GET', 'api/scene/compile-error')).compileError).toBeNull();
  });

  it('exports what the desktop exports', async () => {
    // The editor goes by the browser's name, and WebKit says it is on a Mac.
    const mac = await page.evaluate(() => navigator.userAgent.includes('Macintosh'));
    await page.keyboard.press(mac ? 'Meta+s' : 'Control+s');
    await expect.poll(() => saved(), POLL).toContain('extrude(12)');
    const files = Object.fromEntries(await Promise.all(Object.keys(PLATE).map(async (path) => [path, await saved(path)])));
    const desktop = await DesktopEngine.start(files);
    try {
      await desktop.render('plate.part.js');
      const step = await download('STEP');
      const shapeIds = solids((await json(desktop, 'GET', 'api/scene/shapes')).shapes);
      const wanted = (await desktop.ask('POST', 'api/export', { format: 'step', shapeIds, includeColors: true })).body;
      // The header says when it was written.
      const data = (text: string) => text.slice(text.indexOf('DATA;'));
      expect(data(step)).toBe(data(wanted));
      const stl = (await desktop.ask('POST', 'api/export', { format: 'stl', shapeIds, resolution: 'medium' })).body;
      expect(volume(stl)).toBeGreaterThan(30_000);
      expect(volume(await download('STL')) / volume(stl)).toBeCloseTo(1, 3);
    } finally {
      await desktop.stop();
    }
  });

  it('takes a picture of the model', async () => {
    const { headers, body } = await web.ask('POST', 'api/screenshot', { width: 400, height: 300 });
    expect(headers['content-type']).toContain('image/png');
    const colours = await page.evaluate(async (bytes) => {
      const image = await createImageBitmap(new Blob([Uint8Array.from(bytes, (byte) => byte.charCodeAt(0))], { type: 'image/png' }));
      const canvas = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
      canvas.drawImage(image, 0, 0);
      return [image.width, image.height, new Set(new Uint32Array(canvas.getImageData(0, 0, image.width, image.height).data.buffer)).size];
    }, body);
    expect(colours.slice(0, 2)).toEqual([400, 300]);
    expect(colours[2]).toBeGreaterThan(20);
  });

  it('asked nobody but its own site, and broke none of its rules', () => {
    expect(web.requests.length).toBeGreaterThan(10);
    expect(web.troubles).toEqual([]);
  });

  it('does what is clicked while the code editor still loads, once it has', async () => {
    web = await WebPage.open(browser, site.editor, { name: 'plate', files: PLATE });
    page = web.page;
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    let asked = false;
    await page.route('**/monaco-setup-*.js', async (route) => {
      asked = true;
      await held;
      await route.continue();
    });
    await page.reload();
    await web.ready();
    await expect.poll(() => asked, POLL).toBe(true);
    await button('Finish sketch').click();
    // The engine has its answer from the page long before the editor is there.
    await page.waitForTimeout(500);
    expect(await saved()).not.toContain('.close()');
    release();
    await expect.poll(() => saved(), POLL).toContain('.close()');
  });

  /** The file the export dialog hands over for the model's one solid. */
  async function download(format: 'STEP' | 'STL'): Promise<string> {
    await button('Export a solid or surface').click();
    await page.locator('button:has([data-thumb])').first().click();
    await page.getByRole('radio', { name: format, exact: true }).filter({ visible: true }).click();
    const [file] = await Promise.all([page.waitForEvent('download'), page.locator('[data-ref="export-btn"]').filter({ visible: true }).click()]);
    expect(file.suggestedFilename()).toBe(`plate.${format.toLowerCase()}`);
    const chunks: Buffer[] = [];
    for await (const chunk of await file.createReadStream()) {
      chunks.push(chunk);
    }
    return Buffer.concat(chunks).toString('latin1');
  }

  /** What the triangles of an STL enclose. */
  function volume(stl: string): number {
    const at = [...stl.matchAll(/vertex (\S+) (\S+) (\S+)/g)].map(([, ...place]) => place.map(Number));
    let six = 0;
    for (let n = 0; n < at.length; n += 3) {
      const [[ax, ay, az], [bx, by, bz], [cx, cy, cz]] = at.slice(n, n + 3);
      six += ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
    }
    return six / 6;
  }
});
