import type { ChildProcess } from 'child_process';
import fs from 'fs';
import net from 'net';
import path from 'path';
import { WranglerBucket, type Host } from './host.ts';
import type { Upload } from './site-stage.ts';
import { Wrangler } from './wrangler.ts';

/**
 * Cloudflare on this machine: Wrangler runs the site's code in Cloudflare's
 * own runtime, over a bucket that is a folder. Nothing leaves the machine.
 * What it does not have is what is in front of a site at Cloudflare: the
 * zone, with its settings, and its compression.
 */
export class LocalHost implements Host {
  private readonly bucket: WranglerBucket;
  private readonly env: NodeJS.ProcessEnv;
  private readonly served = new Map<'next' | 'live', { child: ChildProcess; url: string }>();

  /** @param folder What it keeps: the bucket, and the start pages deployed to it. */
  constructor(private readonly folder: string) {
    fs.mkdirSync(folder, { recursive: true });
    this.env = Wrangler.localEnv(path.join(folder, 'config'));
    this.bucket = new WranglerBucket(['--local', `--persist-to=${this.state}`], this.env);
  }

  read(key: string): Promise<string | null> {
    return this.bucket.read(key);
  }

  put(uploads: Upload[]): Promise<void> {
    return this.bucket.put(uploads);
  }

  async deploy(pages: string, where: 'next' | 'live'): Promise<string> {
    await this.stop(where);
    fs.rmSync(this.pagesOf(where), { recursive: true, force: true });
    fs.cpSync(pages, this.pagesOf(where), { recursive: true });
    return this.serve(where);
  }

  /** Serves what was deployed last, at `port` or any that is free. */
  async serve(where: 'next' | 'live', port = 0, pages = this.pagesOf(where)): Promise<string> {
    if (!fs.existsSync(pages)) {
      throw new Error('Nothing was published here yet: run `npm run publish:web -- --local` first.');
    }
    const at = port === 0 ? await LocalHost.freePort() : port;
    const child = Wrangler.start([
      'pages', 'dev', pages, '--ip=127.0.0.1', `--port=${at}`, `--inspector-port=${await LocalHost.freePort()}`, `--persist-to=${this.state}`, '--log-level=warn',
      '--show-interactive-dev-session=false',
    ], this.env);
    let said = '';
    child.stdout!.on('data', (text) => { said += text; });
    child.stderr!.on('data', (text) => { said += text; });
    const url = `http://localhost:${at}/`;
    this.served.set(where, { child, url });
    for (const until = Date.now() + 60_000; ;) {
      if (await fetch(url).then(({ ok }) => ok, () => false)) {
        return url;
      }
      if (child.exitCode !== null || Date.now() > until) {
        await this.stop(where);
        throw new Error(`Wrangler does not serve the site. It said:\n${said}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  async close(): Promise<void> {
    await Promise.all([...this.served.keys()].map((where) => this.stop(where)));
  }

  private async stop(where: 'next' | 'live'): Promise<void> {
    const child = this.served.get(where)?.child;
    this.served.delete(where);
    if (child && child.exitCode === null && child.signalCode === null) {
      const gone = new Promise((resolve) => child.on('close', resolve));
      child.kill('SIGTERM');
      await gone;
    }
  }

  private pagesOf(where: 'next' | 'live'): string {
    return path.join(this.folder, `pages-${where}`);
  }

  private get state(): string {
    return path.join(this.folder, 'state');
  }

  private static freePort(): Promise<number> {
    return new Promise((resolve, reject) => {
      const server = net.createServer();
      server.on('error', reject);
      server.listen(0, '127.0.0.1', () => {
        const { port } = server.address() as net.AddressInfo;
        server.close(() => resolve(port));
      });
    });
  }
}
