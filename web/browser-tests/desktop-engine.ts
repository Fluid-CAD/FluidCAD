import fs from 'node:fs';
import path from 'node:path';
import { RunningServer, type Page } from '../../server/tests/fixtures/running-server.ts';
import { SentMeshes, type Engine, type Files, type Reply } from './engine.ts';

/** The server the desktop has, over a project and a home made for it. */
export class DesktopEngine implements Engine {
  private readonly meshes = new SentMeshes();

  private constructor(private readonly server: RunningServer, private readonly page: Page) {}

  /** Over `files`, with the hub at `hub`: with none it asks one that is not there. */
  static async start(files: Files, hub?: string): Promise<DesktopEngine> {
    const server = await RunningServer.start({ files, home: DesktopEngine.siteFonts(), env: hub ? { FLUIDCAD_HUB_URL: hub } : {} });
    return new DesktopEngine(server, await server.connect());
  }

  /** The site's fonts where a Linux machine has its user's: the two are compared in the same letters, whatever else is installed. */
  private static siteFonts(): Record<string, Uint8Array> {
    const folder = path.join(import.meta.dirname, '../fonts/liberation');
    return Object.fromEntries(fs.readdirSync(folder).filter((name) => name.endsWith('.ttf'))
      .map((name) => [`.local/share/fonts/${name}`, fs.readFileSync(path.join(folder, name))]));
  }

  get root(): string {
    return this.server.project;
  }

  /** Where its own page is. */
  get url(): string {
    return `http://localhost:${this.server.port}/`;
  }

  async ask(method: string, url: string, body?: unknown): Promise<Reply> {
    const reply = await fetch(`http://127.0.0.1:${this.server.port}/${url}`, {
      method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: reply.status, headers: Object.fromEntries(reply.headers), body: Buffer.from(await reply.arrayBuffer()).toString('latin1') };
  }

  async render(path: string): Promise<any> {
    const from = this.page.messages.length;
    await this.ask('POST', 'api/files/open', { path });
    const { version } = await this.page.until((message) => message.type === 'render-version' && message.state === 'start', from);
    await this.page.until((message) => message.type === 'render-version' && message.version === version && message.state !== 'start', from);
    // A page that does not say it keeps them is sent every mesh.
    return this.meshes.fill(this.page.messages.slice(from).findLast((message) => message.type === 'scene-rendered'));
  }

  async stop(): Promise<void> {
    await this.page.close();
    await RunningServer.stopAll();
  }
}
