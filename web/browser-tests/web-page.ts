import type { Browser, Page } from 'playwright';
import { NO_HUB } from './browser.ts';
import { SentMeshes, type Engine, type Files, type Reply } from './engine.ts';
import { tapPort, type PortTap } from './port-tap.ts';

const PATIENCE = { timeout: 60_000 };

/** The built page over a project, with an engine to ask as the desktop's is. */
export class WebPage implements Engine {
  /** What should not have happened: requests to elsewhere, refusals of the page's policy, errors nobody caught. */
  readonly troubles: string[] = [];
  /** The addresses asked for, the page's own first. */
  readonly requests: string[] = [];

  private readonly meshes = new SentMeshes();

  private constructor(readonly page: Page, private readonly url: string, private readonly hub: string) {}

  /** `hub` is the one the site was told of, which is no trouble to ask. */
  static async open(browser: Browser, url: string, project?: { name: string; files: Files }, hub = NO_HUB): Promise<WebPage> {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    const web = new WebPage(await context.newPage(), url, hub);
    web.watch();
    web.page.setDefaultTimeout(15_000);
    await context.addInitScript(tapPort);
    if (project) {
      await context.addInitScript(({ name, texts, binaries }) => {
        const files: Record<string, { content: string | Uint8Array }> = {};
        texts.forEach(([path, content]) => { files[path] = { content }; });
        binaries.forEach(([path, base64]) => { files[path] = { content: Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0)) }; });
        window.fluidcadProject = { name, files };
      }, WebPage.sendable(project));
    }
    await web.page.goto(url);
    return web;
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
      if (!/^(data|blob):/.test(request.url()) && !request.url().startsWith(this.url) && !request.url().startsWith(`${this.hub}/`)) {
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
      if (!told.startsWith(`Fetch API cannot load ${this.hub.replace('//', '/')}/`)) {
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
