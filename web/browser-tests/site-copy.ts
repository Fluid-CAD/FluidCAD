import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { EngineBuild } from '../engine-build.ts';
import { SiteServer } from '../serve.ts';
import { ServiceWorkerBuild } from '../service-worker-build.ts';
import { SERVICE_WORKER } from '../service-worker/site-files.ts';
import { SiteHeaders } from '../site-headers.ts';
import { EngineVersions } from '../start/engine-versions.ts';
import { NO_HUB, type Site } from './browser.ts';

const BUILT = path.join(import.meta.dirname, '../dist');

/** What went over the wire for one address. */
export type Sent = { path: string; bytes: number };

/**
 * The site on a disk and an address of its own, for a test to release a
 * version into, to cut off, and to see what was asked of it. It is at one
 * address for as long as it lives, down or not.
 */
export class SiteCopy implements Site {
  readonly hub = NO_HUB;
  /** Everything answered, in order. */
  readonly sent: Sent[] = [];
  /** Asked for each file as it is about to be sent: whether its connection is to break in the middle of it. */
  breaks: (path: string) => boolean = () => false;
  private front: http.Server | null = null;
  private port = 0;
  private readonly sockets = new Set<Socket>();
  /** How often the start page was made anew. */
  private starts = 0;

  private constructor(private readonly folder: string, private readonly behind: { url: string; close(): Promise<void> }) {}

  static async start(): Promise<SiteCopy> {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-site-'));
    fs.cpSync(BUILT, folder, { recursive: true });
    const site = new SiteCopy(folder, await SiteServer.start({ site: folder, hub: NO_HUB }));
    await site.up();
    return site;
  }

  get url(): string {
    return `http://localhost:${this.port}/`;
  }

  get editor(): string {
    return this.editorOf(EngineBuild.version);
  }

  editorOf(version: string): string {
    return `${this.url}${EngineVersions.folderOf(version)}/`;
  }

  async up(): Promise<void> {
    this.front = http.createServer((req, res) => void this.pass(req, res));
    this.front.on('connection', (socket) => {
      this.sockets.add(socket);
      socket.on('close', () => this.sockets.delete(socket));
    });
    await new Promise<void>((resolve) => this.front!.listen(this.port, '127.0.0.1', resolve));
    this.port = (this.front.address() as AddressInfo).port;
  }

  /** As without a network: nothing listens there. */
  async down(): Promise<void> {
    const { front } = this;
    this.front = null;
    const closed = new Promise((resolve) => front?.close(resolve));
    this.sockets.forEach((socket) => socket.destroy());
    await closed;
  }

  async close(): Promise<void> {
    if (this.front) {
      await this.down();
    }
    await this.behind.close();
    fs.rmSync(this.folder, { recursive: true, force: true });
  }

  /**
   * The version just built once more, as `version`: the name is all that
   * differs. The start page knows of `versions` from then on.
   */
  release(version: string, versions: string[]): void {
    const from = path.join(this.folder, EngineVersions.folderOf(EngineBuild.version));
    const to = path.join(this.folder, EngineVersions.folderOf(version));
    if (!fs.existsSync(to)) {
      fs.cpSync(from, to, { recursive: true });
      this.rewrite(to, (text) => text.replaceAll(`"${EngineBuild.version}"`, `"${version}"`).replaceAll(`\`${EngineBuild.version}\``, `\`${version}\``));
      ServiceWorkerBuild.list(to, [SiteHeaders.VERSION_FILE]);
    }
    this.know(versions);
  }

  /** Which versions the site has, for its start page and for who asks. */
  know(versions: string[]): void {
    this.rewrite(this.folder, (text) => text.replace(/\[(["`])\d+\.\d+\.\d+\1(,\1\d+\.\d+\.\d+\1)*\]/g, JSON.stringify(versions)), ['assets', '']);
    this.renameStart();
    const folders = versions.map(EngineVersions.folderOf);
    const rules = fs.readFileSync(path.join(this.folder, EngineVersions.folderOf(EngineBuild.version), SiteHeaders.VERSION_FILE), 'utf8');
    fs.writeFileSync(path.join(this.folder, SiteHeaders.FILE), SiteHeaders.file('/', Object.fromEntries(folders.map((folder) => [folder, rules]))));
    const all = fs.readdirSync(this.folder).filter((name) => EngineVersions.versionOf(name) !== null);
    ServiceWorkerBuild.list(this.folder, [SERVICE_WORKER, SiteHeaders.FILE, ...all.map((folder) => `${folder}/`)]);
  }

  /** As a build with `--no-service-worker` leaves the site. */
  async switchOff(): Promise<void> {
    await ServiceWorkerBuild.write(this.folder, true);
  }

  /** Its code has another name when it is other code, as from a build: a browser asks for the same one no second time. */
  private renameStart(): void {
    const page = path.join(this.folder, 'index.html');
    const text = fs.readFileSync(page, 'utf8');
    const [, name] = /assets\/(web-start-[^"]+)\.js/.exec(text)!;
    const renamed = `${name.replace(/~\d+$/, '')}~${++this.starts}`;
    fs.renameSync(path.join(this.folder, `assets/${name}.js`), path.join(this.folder, `assets/${renamed}.js`));
    this.rewrite(this.folder, (code) => code.replaceAll(`${name}.js`, `${renamed}.js`), ['assets', '']);
  }

  private rewrite(folder: string, change: (text: string) => string, inside = ['', 'assets', 'engine']): void {
    for (const directory of inside.map((name) => path.join(folder, name))) {
      for (const name of fs.readdirSync(directory).filter((file) => /\.(js|json|html)$/.test(file))) {
        const file = path.join(directory, name);
        const text = fs.readFileSync(file, 'utf8');
        const changed = change(text);
        if (changed !== text) {
          fs.writeFileSync(file, changed);
        }
      }
    }
  }

  private async pass(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const answer = await fetch(new URL(req.url!, this.behind.url), { redirect: 'manual' });
    const body = Buffer.from(await answer.arrayBuffer());
    const { pathname } = new URL(req.url!, this.url);
    const headers = Object.fromEntries(answer.headers);
    if (headers.location) {
      headers.location = headers.location.replace(this.behind.url, this.url);
    }
    res.writeHead(answer.status, { ...headers, 'content-length': body.length });
    if (this.breaks(pathname)) {
      res.write(body.subarray(0, body.length / 2), () => res.destroy());
      return;
    }
    this.sent.push({ path: pathname, bytes: body.length });
    res.end(body);
  }
}
