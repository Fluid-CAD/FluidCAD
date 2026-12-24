import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import type { Browser, BrowserContext } from 'playwright';
import { BROWSER, openBrowser, type Site } from './browser.ts';
import type { Files } from './engine.ts';
import { PickedFolder } from './picked-folder.ts';
import { ProjectTab } from './project-tab.ts';
import { WebPage } from './web-page.ts';

/** Where a project is kept, and how its user comes to it. */
export interface StoredPlace {
  /** A tab with the project open. */
  open(site: Site): Promise<ProjectTab>;
  /** One more tab, with another project of the same files open. */
  openSecond(site: Site): Promise<ProjectTab>;
  /** What is kept of the first project in that place: files by path, folders with a slash at the end. */
  kept(tab: ProjectTab): Promise<Record<string, Buffer>>;
  close(): Promise<void>;
}

class BrowserStorage implements StoredPlace {
  private browser: Browser | null = null;

  constructor(private readonly project: Files) {}

  async open(site: Site): Promise<ProjectTab> {
    this.browser = await openBrowser();
    const context = await this.browser.newContext(WebPage.CONTEXT);
    await context.addInitScript(() => { delete (window as { showDirectoryPicker?: unknown }).showDirectoryPicker; });
    return this.openIn(context, site, 'Bench');
  }

  openSecond(site: Site): Promise<ProjectTab> {
    return this.openIn(this.browser!.contexts()[0], site, 'Second');
  }

  private async openIn(context: BrowserContext, site: Site, name: string): Promise<ProjectTab> {
    const zip = new JSZip();
    Object.entries(this.project).forEach(([file, content]) => zip.file(file, content));
    const tab = await ProjectTab.open(context, site);
    await tab.openFile(`${name}.fluidproj`, await zip.generateAsync({ type: 'nodebuffer' }));
    return tab;
  }

  async kept(tab: ProjectTab): Promise<Record<string, Buffer>> {
    return (await tab.storedBytes())!;
  }

  async close(): Promise<void> {
    await this.browser?.close();
  }
}

export class DiskFolder implements StoredPlace {
  private readonly picked = new PickedFolder();
  private readonly folder = this.picked.make('Bench');
  private readonly second = this.picked.make('Second');

  constructor(private readonly project: Files) {}

  async open(site: Site): Promise<ProjectTab> {
    mkdirSync(path.join(this.folder, '.git'));
    return this.openIn(await this.picked.start(new URL(site.url).origin, [this.folder, this.second]), site, this.folder);
  }

  openSecond(site: Site): Promise<ProjectTab> {
    return this.openIn(this.picked.context!, site, this.second);
  }

  private async openIn(context: BrowserContext, site: Site, folder: string): Promise<ProjectTab> {
    for (const [file, content] of Object.entries(this.project)) {
      mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
      writeFileSync(path.join(folder, file), content);
    }
    const tab = await ProjectTab.open(context, site);
    await PickedFolder.pickNext(tab.page, folder);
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

export const PLACES = [
  { name: `the storage of ${BROWSER}`, isHere: BROWSER !== 'webkit', make: (project: Files): StoredPlace => new BrowserStorage(project) },
  { name: 'a folder of the disk', isHere: BROWSER === 'chromium', make: (project: Files): StoredPlace => new DiskFolder(project) },
];
