import fs from 'fs';
import path from 'path';
import type { Upload } from './site-stage.ts';
import { inTemporaryFolder } from './temporary-folder.ts';
import { Wrangler } from './wrangler.ts';

/** Where a release goes. */
export interface Host {
  /** The text under `key` in the bucket, null when there is none. */
  read(key: string): Promise<string | null>;
  /** Resolves once all of them are there. */
  put(uploads: Upload[]): Promise<void>;
  /** Has `pages` served, `next` at an address only we know and `live` at the site's own. Answers the address. */
  deploy(pages: string, where: 'next' | 'live'): Promise<string>;
}

/** The bucket as Wrangler reaches it, here (`--local`) or at Cloudflare (`--remote`). */
export class WranglerBucket {
  static readonly NAME = 'fluidcad-web-versions';
  /** Files on their way at once. With Wrangler's own twenty a connection may not come about in time, and it gives up then. */
  private static readonly AT_ONCE = 4;
  /** Files given to Wrangler in one go. It gives all of them up at the first connection that breaks. */
  private static readonly TOGETHER = 25;
  /** How often such a lot is tried. Sending a file again does no harm: it is the same file under the same name. */
  private static readonly TRIES = 4;

  constructor(private readonly place: string[], private readonly env: NodeJS.ProcessEnv = {}) {}

  read(key: string): Promise<string | null> {
    return inTemporaryFolder(async (folder) => {
      const file = path.join(folder, 'read');
      const { code, said } = await Wrangler.run(['r2', 'object', 'get', `${WranglerBucket.NAME}/${key}`, `--file=${file}`, ...this.place], this.env);
      if (code !== 0 && said.includes('The specified key does not exist')) {
        return null;
      }
      WranglerBucket.succeeded(code, said, `Could not read ${key}`);
      return fs.readFileSync(file, 'utf8');
    });
  }

  async put(uploads: Upload[]): Promise<void> {
    for (let sent = 0; sent < uploads.length; sent += WranglerBucket.TOGETHER) {
      await this.putTogether(uploads.slice(sent, sent + WranglerBucket.TOGETHER));
    }
  }

  private putTogether(uploads: Upload[]): Promise<void> {
    return inTemporaryFolder(async (folder) => {
      const list = path.join(folder, 'uploads.json');
      fs.writeFileSync(list, JSON.stringify(uploads));
      // Known to Wrangler and not in its help. It waits by itself where Cloudflare takes only so many requests at a time.
      const command = ['r2', 'bulk', 'put', WranglerBucket.NAME, `--filename=${list}`, `--concurrency=${WranglerBucket.AT_ONCE}`, '--force', ...this.place];
      let { code, said } = await Wrangler.run(command, this.env);
      for (let tries = 1; code !== 0 && tries < WranglerBucket.TRIES; tries++) {
        ({ code, said } = await Wrangler.run(command, this.env));
      }
      WranglerBucket.succeeded(code, said, `Could not put ${uploads.length} files into the bucket`);
    });
  }

  static succeeded(code: number | null, said: string, failure: string): void {
    if (code !== 0) {
      throw new Error(`${failure}. Wrangler said:\n${said.trim()}`);
    }
  }
}

/** Cloudflare itself, by the login of whoever runs this (`wrangler login`, or `CLOUDFLARE_API_TOKEN`). */
export class CloudflareHost implements Host {
  static readonly PROJECT = 'fluidcad-web';
  /** The site's own address, which the project is given once, by hand. */
  static readonly SITE = 'https://web.fluidcad.io/';
  private static readonly BRANCHES = { next: 'next', live: 'main' };

  private readonly bucket = new WranglerBucket(['--remote']);

  read(key: string): Promise<string | null> {
    return this.bucket.read(key);
  }

  put(uploads: Upload[]): Promise<void> {
    return this.bucket.put(uploads);
  }

  static deployCommand(pages: string, where: 'next' | 'live'): string[] {
    return ['pages', 'deploy', pages, `--project-name=${CloudflareHost.PROJECT}`, `--branch=${CloudflareHost.BRANCHES[where]}`, '--commit-dirty=true'];
  }

  deploy(pages: string, where: 'next' | 'live'): Promise<string> {
    return inTemporaryFolder(async (folder) => {
      const told = path.join(folder, 'told.ndjson');
      const { code, said } = await Wrangler.run(CloudflareHost.deployCommand(pages, where), { WRANGLER_OUTPUT_FILE_PATH: told });
      WranglerBucket.succeeded(code, said, 'Could not deploy the start page');
      const entries = fs.readFileSync(told, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as { type: string; url?: string });
      const { url } = entries.find(({ type }) => type === 'pages-deploy-detailed')!;
      return `${url!.replace(/\/$/, '')}/`;
    });
  }
}
