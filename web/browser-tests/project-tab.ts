import type { BrowserContext, Page } from 'playwright';
import { expect } from 'vitest';
import type { Site } from './browser.ts';
import { json } from './engine.ts';
import { WebPage } from './web-page.ts';

export const POLL = { timeout: 15_000 };

/** A tab of the site as its user has it: the start page, and the editor over a project that is kept. */
export class ProjectTab {
  private constructor(readonly web: WebPage, private readonly site: Site) {}

  static async open(context: BrowserContext, site: Site, url = site.url): Promise<ProjectTab> {
    return new ProjectTab(await WebPage.visit(context, url, site.hub), site);
  }

  get page(): Page {
    return this.web.page;
  }

  /** The id of the project that is open. */
  get id(): string {
    return new URL(this.page.url()).searchParams.get('project')!;
  }

  button(name: string | RegExp) {
    return this.page.getByRole('button', { name, exact: typeof name === 'string' });
  }

  /** What the header says of the project, for a screen reader too. */
  get status() {
    return this.page.locator('[data-ref="project"] [role="status"]');
  }

  get notice() {
    return this.page.locator('#fluidcad-project-notice');
  }

  /** What the page says in place of a project. */
  get message() {
    return this.page.getByRole('alertdialog');
  }

  async create(name: string): Promise<void> {
    await this.button('New Project').first().click();
    await this.page.getByRole('textbox', { name: /name/i }).fill(name);
    await this.button(/^Create/).last().click();
    await this.ready();
  }

  card(name: string) {
    return this.page.locator('[data-project-path]').filter({ has: this.page.getByText(name, { exact: true }) });
  }

  async openCard(name: string): Promise<void> {
    await this.card(name).click();
    await this.ready();
  }

  /** Opens a project file from the start page. */
  async openFile(name: string, buffer: Buffer): Promise<void> {
    const [chooser] = await Promise.all([this.page.waitForEvent('filechooser'), this.button('Open Project File').first().click()]);
    await chooser.setFiles({ name, mimeType: 'application/zip', buffer });
    await this.ready();
  }

  async ready(): Promise<void> {
    await this.page.waitForURL(/\?project=/);
    await this.web.ready();
  }

  async toStart(): Promise<void> {
    await this.page.locator('[data-ref="project"]').click();
    await this.page.getByText('All projects').click();
    await this.page.waitForURL(this.site.url);
    await this.page.locator('[data-project-path]').first().waitFor();
  }

  async reload(): Promise<void> {
    await this.page.reload();
    await this.web.ready();
  }

  /** The code editor, which comes after the model, opens its own file once more. Only then is another one the test's to open. */
  async settled(from = 0): Promise<void> {
    await expect.poll(async () => (await this.web.messages(from)).map(({ type }) => type), { timeout: 30_000 }).toEqual(expect.arrayContaining(['scene-rendered', 'editor-capabilities']));
  }

  /** Ends the engine as a crash does. */
  async killEngine(): Promise<void> {
    const [engine] = this.page.workers().filter((worker) => worker.url().includes('/engine/'));
    await engine.evaluate(() => self.close()).catch(() => {});
    await this.button('Restart engine').waitFor();
  }

  async restartEngine(): Promise<void> {
    await this.killEngine();
    const from = await this.web.told();
    await this.button('Restart engine').click();
    await this.settled(from);
  }

  /** Resolves once all is stored. A short while of storing is not shown: what still says so after one is true. */
  async saved(): Promise<void> {
    await this.page.waitForTimeout(700);
    await expect.poll(() => this.status.textContent(), POLL).toContain('Saved');
  }

  /** Shows the code, if it is not. */
  async showCode(): Promise<void> {
    const line = this.page.locator('.view-line').first();
    // A page that was closed with its code on screen has it there again, in a moment.
    if (!await line.waitFor({ timeout: 2_000 }).then(() => true, () => false)) {
      await this.button('Code editor').click();
      await line.waitFor();
    }
  }

  /** Has `text` in place of all there is in the file that is shown. */
  async type(text: string): Promise<void> {
    await this.showCode();
    await this.page.locator('.view-line').first().click();
    await this.page.keyboard.press(await this.command('a'));
    await this.page.keyboard.insertText(text);
  }

  async save(): Promise<void> {
    await this.showCode();
    await this.page.locator('.view-line').first().click();
    await this.page.keyboard.press(await this.command('s'));
  }

  /** The code on screen, top to bottom. */
  code(): Promise<string> {
    return this.page.locator('.monaco-editor').first().locator('.view-line').evaluateAll((lines) => lines
      .map((line) => ({ top: parseFloat((line as HTMLElement).style.top), text: line.textContent!.replaceAll('\u00a0', ' ') }))
      .sort((a, b) => a.top - b.top).map(({ text }) => text).join('\n'));
  }

  /** A file as the engine has it. */
  async read(path: string): Promise<string | undefined> {
    return (await json(this.web, 'GET', `api/files/read?path=${encodeURIComponent(path)}`)).content;
  }

  async write(path: string, content: string): Promise<void> {
    expect((await this.web.ask('POST', 'api/files/write', { path, content })).status).toBe(200);
  }

  /** The size of the model along x, y and z. */
  async size(): Promise<number[] | undefined> {
    const { shapes } = await json(this.web, 'GET', 'api/scene/shapes');
    const solid = shapes.find(({ type }: { type: string }) => type === 'solid');
    const { boundingBox } = solid ? await json(this.web, 'GET', `api/shape-properties?shapeId=${solid.shapeId}`) : { boundingBox: null };
    return boundingBox && ['x', 'y', 'z'].map((axis) => Math.round(1e3 * (boundingBox.max[axis] - boundingBox.min[axis])) / 1e3);
  }

  /** What the browser's storage holds of a project as text, null when it has none of it. */
  async stored(id = this.id): Promise<Record<string, string> | null> {
    const files = await this.storedBytes(id);
    return files && Object.fromEntries(Object.entries(files).map(([path, bytes]) => [path, bytes.toString('utf8')]));
  }

  /** The same byte for byte: files by path, and a folder as a path that ends with a slash. Without what is only the editor's, or half written. */
  async storedBytes(id = this.id): Promise<Record<string, Buffer> | null> {
    let files = await this.readStored(id);
    if (files === null) {
      // Or a file was replaced while it was read.
      await this.page.waitForTimeout(200);
      files = await this.readStored(id);
    }
    return files && Object.fromEntries(Object.entries(files).map(([path, base64]) => [path, Buffer.from(base64, 'base64')]));
  }

  private readStored(id: string): Promise<Record<string, string> | null> {
    return this.page.evaluate(async (project) => {
      const found: Record<string, string> = {};
      const base64 = async (file: File) => {
        let bytes = '';
        new Uint8Array(await file.arrayBuffer()).forEach((byte) => { bytes += String.fromCharCode(byte); });
        return btoa(bytes);
      };
      const walk = async (directory: FileSystemDirectoryHandle, prefix: string) => {
        for await (const [name, handle] of (directory as any).entries()) {
          if (handle.kind === 'directory') {
            found[`${prefix}${name}/`] = '';
            await walk(handle, `${prefix}${name}/`);
          } else if (!name.endsWith('.crswap') && prefix !== '.fluidcad/') {
            found[prefix + name] = await base64(await handle.getFile());
          }
        }
      };
      try {
        const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('projects');
        await walk(await root.getDirectoryHandle(project), '');
      } catch {
        return null;
      }
      return Object.fromEntries(Object.entries(found).sort(([a], [b]) => (a < b ? -1 : 1)));
    }, id);
  }

  /** The editor goes by the browser's name, and WebKit says it is on a Mac. */
  private async command(key: string): Promise<string> {
    return `${await this.page.evaluate(() => navigator.userAgent.includes('Macintosh')) ? 'Meta' : 'Control'}+${key}`;
  }
}
