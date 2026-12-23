import { RunningServer, type Page } from '../../server/tests/fixtures/running-server.ts';
import { SentMeshes, type Engine, type Files, type Reply } from './engine.ts';

/** The server the desktop has, over a project and a home made for it. */
export class DesktopEngine implements Engine {
  private readonly meshes = new SentMeshes();

  private constructor(private readonly server: RunningServer, private readonly page: Page) {}

  static async start(files: Files): Promise<DesktopEngine> {
    const server = await RunningServer.start({ files });
    return new DesktopEngine(server, await server.connect());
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
