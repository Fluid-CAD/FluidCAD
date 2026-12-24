import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { EngineBuild } from '../engine-build.ts';
import { ServiceWorkerBuild } from '../service-worker-build.ts';
import { SERVICE_WORKER } from '../service-worker/site-files.ts';
import { SiteHeaders } from '../site-headers.ts';
import { EngineVersions } from '../start/engine-versions.ts';
import { NO_HUB, startSite, type ServedSite, type Site } from './browser.ts';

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

  private constructor(private readonly folder: string, private readonly behind: ServedSite) {}

  static async start(): Promise<SiteCopy> {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-site-'));
    fs.cpSync(BUILT, folder, { recursive: true });
    const site = new SiteCopy(folder, await startSite(folder, NO_HUB));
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
  async release(version: string, versions: string[]): Promise<void> {
    const from = path.join(this.folder, EngineVersions.folderOf(EngineBuild.version));
    const to = path.join(this.folder, EngineVersions.folderOf(version));
    if (!fs.existsSync(to)) {
      fs.cpSync(from, to, { recursive: true });
      this.rewrite(to, (text) => text.replaceAll(`"${EngineBuild.version}"`, `"${version}"`).replaceAll(`\`${EngineBuild.version}\``, `\`${version}\``));
      ServiceWorkerBuild.list(to, [SiteHeaders.VERSION_FILE]);
      await this.behind.add?.(version);
    }
    this.know(versions);
  }

  /** Which versions the site has, for its start page and for who asks. */
  know(versions: string[]): void {
    this.rewrite(this.folder, (text) => text.replace(/\[(["`])\d+\.\d+\.\d+(-[\w.]+)?\1(,\1\d+\.\d+\.\d+(-[\w.]+)?\1)*\]/g, JSON.stringify(versions)), ['assets', '']);
    this.renameStart();
    const folders = versions.map(EngineVersions.folderOf);
    const rules = fs.readFileSync(path.join(this.folder, EngineVersions.folderOf(EngineBuild.version), SiteHeaders.VERSION_FILE), 'utf8');
    fs.writeFileSync(path.join(this.folder, SiteHeaders.FILE), SiteHeaders.file('/', Object.fromEntries(folders.map((folder) => [folder, rules]))));
    const all = fs.readdirSync(this.folder).filter((name) => EngineVersions.versionOf(name) !== null);
    ServiceWorkerBuild.list(this.folder, [SERVICE_WORKER, SiteHeaders.FILE, ...all.map((folder) => `${folder}/`)]);
    this.behind.refresh?.();
  }

  /** As a build with `--no-service-worker` leaves the site. */
  async switchOff(): Promise<void> {
    await ServiceWorkerBuild.write(this.folder, true);
    this.behind.refresh?.();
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

  /** Hands the request on as it is, and the answer back as it came, compressed or not. */
  private async pass(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const behind = new URL(this.behind.url);
    const answer = await new Promise<http.IncomingMessage>((resolve, reject) => {
      http.request({ hostname: '127.0.0.1', port: behind.port, path: req.url, method: req.method, headers: { ...req.headers, host: behind.host } }, resolve).on('error', reject).end();
    });
    const chunks: Buffer[] = [];
    for await (const chunk of answer) {
      chunks.push(chunk as Buffer);
    }
    const body = Buffer.concat(chunks);
    const { pathname } = new URL(req.url!, this.url);
    const { 'transfer-encoding': _, connection: __, ...headers } = answer.headers;
    if (headers.location) {
      headers.location = headers.location.replace(this.behind.url, this.url);
    }
    res.writeHead(answer.statusCode!, answer.statusCode === 304 ? headers : { ...headers, 'content-length': body.length });
    if (this.breaks(pathname)) {
      res.write(body.subarray(0, body.length / 2), () => res.destroy());
      return;
    }
    this.sent.push({ path: pathname, bytes: body.length });
    res.end(body);
  }
}
