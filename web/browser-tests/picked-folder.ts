import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, type BrowserContext, type Page } from 'playwright';
import { WebPage } from './web-page.ts';

/**
 * Chromium over folders of the disk. A script can neither click the folder
 * picker nor its question for permission, so the browser is started on a
 * profile that has the permission already, and a folder is dropped on the
 * page for its handle, which the page's picker then answers.
 */
export class PickedFolder {
  /** Holds the folders, and beside them the profile: a page is let into no folder of that. */
  private readonly home = mkdtempSync(path.join(os.tmpdir(), 'fluidcad-folders-'));
  context: BrowserContext | null = null;

  /** Makes the folder `name`, empty. */
  make(name: string): string {
    const folder = path.join(this.home, name);
    mkdirSync(folder, { recursive: true });
    return folder;
  }

  /** Starts the browser, in which `origin` may use `folders`. */
  async start(origin: string, folders: string[]): Promise<BrowserContext> {
    const profile = this.make('profile');
    const pattern = `${origin},*`;
    const last_modified = '13400000000000000';
    // What "Allow on every visit" leaves behind.
    const exceptions = {
      file_system_access_extended_permission: { [pattern]: { last_modified, setting: 1 } },
      file_system_access_chooser_data: { [pattern]: { last_modified, setting: { 'chosen-objects': folders.map((folder) => ({
        path: folder, 'display-name': path.basename(folder), 'is-directory': true, readable: true, writable: true,
      })) } } },
    };
    mkdirSync(path.join(profile, 'Default'));
    writeFileSync(path.join(profile, 'Default/Preferences'), JSON.stringify({ profile: { content_settings: { exceptions } } }));
    this.context = await chromium.launchPersistentContext(profile, {
      ...WebPage.CONTEXT,
      channel: 'chromium',
      // Chromium asks its maker about files a page writes to the disk. Nothing leaves the machine.
      args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'],
    });
    await this.context.addInitScript(answerPicker);
    return this.context;
  }

  async stop(): Promise<void> {
    await this.context?.close();
    rmSync(this.home, { recursive: true, force: true });
  }

  /** Makes `folder` what the page's picker answers next. */
  static async pickNext(page: Page, folder: string): Promise<void> {
    await page.evaluate(() => { (window as any).isPicking = true; });
    const devtools = await page.context().newCDPSession(page);
    const data = { items: [] as never[], files: [folder], dragOperationsMask: 1 };
    for (const type of ['dragEnter', 'dragOver', 'drop'] as const) {
      await devtools.send('Input.dispatchDragEvent', { type, x: 50, y: 300, data });
    }
    await devtools.detach();
    for (const end = Date.now() + 5_000; !await page.evaluate(() => Boolean((window as any).picked)); await page.waitForTimeout(20)) {
      if (Date.now() > end) {
        throw new Error(`The page was not given ${folder}.`);
      }
    }
  }
}

/** Runs in the page before its own scripts. */
function answerPicker(): void {
  const page = window as any;
  page.showDirectoryPicker = async () => {
    const handle = page.picked;
    page.picked = null;
    if (!handle) {
      throw new DOMException('dismissed', 'AbortError');
    }
    return handle;
  };
  for (const type of ['dragenter', 'dragover', 'drop']) {
    window.addEventListener(type, (event: any) => {
      if (!page.isPicking) {
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      if (type === 'drop') {
        page.isPicking = false;
        event.dataTransfer.items[0].getAsFileSystemHandle().then((handle: unknown) => { page.picked = handle; });
      }
    }, { capture: true });
  }
}
