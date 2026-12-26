import type { Browser, BrowserContext, Page } from 'playwright';
import { NO_HUB } from './browser.ts';
import { SentMeshes, type Engine, type Files, type Reply } from './engine.ts';
import { tapPort, type PortTap } from './port-tap.ts';

const PATIENCE = { timeout: 60_000 };

/** The built page over a project, with an engine to ask as the desktop's is. */
export class WebPage implements Engine {
  /** What should not have happened: requests to elsewhere, refusals of the page's policy, errors nobody caught. */
  readonly troubles: string[] = [];
  /** Of a package the project has pinned the hub is asked for newer versions, and the privacy page says so. */
  static readonly LOOK_FOR_UPDATES = /^asked for \S+\/api\/v1\/packages\/@[^/]+\/[^/?]+\?engine=/;
  /** The addresses asked for, the page's own first. */
  readonly requests: string[] = [];
  /** Where the use of the app is reported to, in the one test that has it reported. */
  static collector: string | null = null;

  private readonly meshes = new SentMeshes();

  /** @param url Nothing but what is below it is this page's to ask for; `about:blank` for a page that is yet to go somewhere.
   * @param hub The one the site was told of, which is no trouble to ask. Where there is none, to ask is trouble. */
  private constructor(readonly page: Page, private readonly url: string, private readonly hub: string) {}

  /** The page at `url` in a browser of its own, over `project` where one is given. */
  static async open(browser: Browser, url: string, project?: { name: string; files: Files }, hub = NO_HUB): Promise<WebPage> {
    const context = await browser.newContext(WebPage.CONTEXT);
    if (project) {
      await WebPage.give(context, project);
    }
    return WebPage.visit(context, url, hub);
  }

  /** Has the editor open `project` in every tab of `context`. */
  static async give(context: BrowserContext, project: { name: string; files: Files }): Promise<void> {
    await context.addInitScript(({ name, texts, binaries }) => {
      const files: Record<string, { content: string | Uint8Array }> = {};
      texts.forEach(([path, content]) => { files[path] = { content }; });
      binaries.forEach(([path, base64]) => { files[path] = { content: Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0)) }; });
      window.fluidcadProject = { name, files };
    }, WebPage.sendable(project));
  }

  /** `project` as a script can be given it: bytes only as text. */
  private static sendable({ name, files }: { name: string; files: Files }) {
    const all = Object.entries(files);
    return {
      name,
      texts: all.filter((file): file is [string, string] => typeof file[1] === 'string'),
      binaries: all.filter((file): file is [string, Uint8Array] => typeof file[1] !== 'string')
        .map(([path, bytes]): [string, string] => [path, Buffer.from(bytes).toString('base64')]),
    };
  }

  /** Without the site's service worker, which would download all of the site behind every test: `offline.test.ts` has it. */
  static readonly CONTEXT = { viewport: { width: 1440, height: 900 }, acceptDownloads: true, serviceWorkers: 'block' as const };

  /** One more tab of `context`. */
  static async visit(context: BrowserContext, url: string, hub = NO_HUB): Promise<WebPage> {
    const web = new WebPage(await context.newPage(), url.startsWith('http') ? new URL('/', url).href : url, hub);
    web.watch();
    web.page.setDefaultTimeout(15_000);
    await web.page.addInitScript(tapPort);
    // The browser's own dialog for a file's place cannot be answered from here: `projects.test.ts` puts another in its place.
    await web.page.addInitScript(() => { delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker; });
    await web.page.goto(url);
    return web;
  }

  /** Resolves once the engine can render, and has rendered what it opens with. */
  async ready(): Promise<this> {
    await this.page.waitForFunction(() => {
      const { messages = [] } = (globalThis as any).portTap as PortTap;
      return messages.some((text) => text.startsWith('{"type":"scene-rendered"'));
    }, null, PATIENCE);
    return this;
  }

  get root(): string {
    return '/projects/conformance';
  }

  ask(method: string, url: string, body?: unknown): Promise<Reply> {
    return this.page.evaluate(([how, where, what]) => ((globalThis as any).portTap as PortTap).ask(how!, where!, what), [
      method, url, body === undefined ? null : JSON.stringify(body),
    ] as const);
  }

  async render(path: string): Promise<any> {
    await this.ask('POST', 'api/files/open', { path });
    // The engine says all of a render before it answers what asked for it.
    const scenes = (await this.takeMessages()).filter((message) => message.type === 'scene-rendered');
    scenes.forEach((scene) => this.meshes.fill(scene));
    return scenes.at(-1);
  }

  /** How many messages came so far. */
  told(): Promise<number> {
    return this.page.evaluate(() => ((globalThis as any).portTap as PortTap).messages.length);
  }

  async messages(from = 0): Promise<any[]> {
    return (await this.page.evaluate((start) => ((globalThis as any).portTap as PortTap).messages.slice(start), from)).map((text) => JSON.parse(text));
  }

  /** The messages so far, which the page is then rid of: scenes are large. */
  private async takeMessages(): Promise<any[]> {
    return (await this.page.evaluate(() => ((globalThis as any).portTap as PortTap).messages.splice(0))).map((text) => JSON.parse(text));
  }

  async close(): Promise<void> {
    await this.page.context().close();
  }

  private watch(): void {
    this.page.on('request', (request) => {
      this.requests.push(request.url());
      if (!/^(data|blob):/.test(request.url()) && this.url !== 'about:blank' && !request.url().startsWith(this.url) && !(this.hub !== NO_HUB && request.url().startsWith(`${this.hub}/`)) && !(WebPage.collector !== null && request.url().startsWith(WebPage.collector))) {
        this.troubles.push(`asked for ${request.url()}`);
      }
    });
    this.page.on('response', (response) => {
      if (response.status() >= 400) {
        this.troubles.push(`${response.status()} for ${response.url()}`);
      }
    });
    this.page.on('pageerror', (error) => {
      // Playwright's WebKit tells of a fetch another site refused as if nobody had caught it, with the address cut in two at its `//`.
      const told = `${error.name}:${error.message}`;
      // With no service workers allowed, Playwright asks for them in a frame that may not have any.
      const isPlaywright = /service ?worker.*sandboxed/i.test(told);
      if (!isPlaywright && !told.startsWith(`Fetch API cannot load ${this.hub.replace('//', '/')}/`)) {
        this.troubles.push(`not caught: ${error.stack || told}`);
      }
    });
    this.page.on('console', (message) => {
      if (/Content.Security.Policy|Refused to/i.test(message.text())) {
        this.troubles.push(message.text());
      }
    });
  }
}
