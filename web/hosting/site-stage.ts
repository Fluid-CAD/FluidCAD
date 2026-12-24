import { createHash } from 'crypto';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import zlib from 'zlib';
import { build } from 'esbuild';
import { contentTypeOf } from '../content-types.ts';
import { HeaderRules } from '../header-rules.ts';
import { SiteHeaders } from '../site-headers.ts';
import { EngineVersions } from '../start/engine-versions.ts';
import { Bucket, type ReleasedFile, type ReleaseRecord } from './release-record.ts';

/** A file to put into the bucket. */
export type Upload = { key: string; file: string };

const compress = promisify<zlib.InputType, zlib.BrotliOptions, Buffer>(zlib.brotliCompress);

const MIB = 1024 * 1024;

/**
 * Turns the built site (`web/dist`) into what the host is given: the start
 * page as a Pages deployment, and each version as files for the bucket with a
 * record of them.
 */
export class SiteStage {
  static readonly OUTPUT = path.join(import.meta.dirname, 'out');

  /** For one file: Cloudflare's in a Pages deployment, and Wrangler's for what it puts into R2. */
  private static readonly LIMITS = { pages: 25 * MIB, bucket: 300 * MIB };

  /** In `_routes.json`, by Cloudflare. */
  private static readonly MOST_ROUTES = 100;

  private static readonly PACKABLE = new Set(['.css', '.html', '.ico', '.js', '.json', '.svg', '.ttf', '.txt', '.wasm']);

  /** For what is not there: the start page would be given in its place if there were no such file. */
  private static readonly NOT_FOUND = `<!DOCTYPE html>
<html lang="en">
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'">
<title>Not found - FluidCAD</title>
<p>There is nothing at this address. <a href="/">Your projects</a></p>
</html>
`;

  /**
   * @param site The built site.
   * @param out A folder of its own for what it writes, kept from one run to the next: compressing takes long.
   * @param quality Of the compression, up to 11.
   */
  constructor(private readonly site: string, private readonly out: string, private readonly quality = 11) {}

  /** The folder to deploy. */
  get pages(): string {
    return path.join(this.out, 'pages');
  }

  /** The versions the start page names. */
  get versions(): string[] {
    return (JSON.parse(fs.readFileSync(path.join(this.site, EngineVersions.FILE), 'utf8')) as { versions: string[] }).versions;
  }

  /** The record of `version`, which is in the site, and the files it speaks of. */
  async release(version: string): Promise<{ record: ReleaseRecord; uploads: Upload[] }> {
    const folder = path.join(this.site, EngineVersions.folderOf(version));
    const headers = fs.readFileSync(path.join(folder, SiteHeaders.VERSION_FILE), 'utf8');
    const rules = HeaderRules.parse(headers);
    const uploads = new Map<string, Upload>();
    const files: ReleaseRecord['files'] = {};
    const add = (hash: string, file: string) => uploads.set(hash, { key: Bucket.fileKey(hash), file });
    const names = SiteStage.filesOf(folder);
    await Promise.all(names.map(async (name) => {
      const file = path.join(folder, name);
      SiteStage.check(name, file, SiteStage.LIMITS.bucket);
      const content = fs.readFileSync(file);
      const hash = SiteStage.hash(content);
      add(hash, file);
      files[name] = { type: contentTypeOf(name), bytes: content.length, hash, policy: SiteStage.policyOf(name, content, HeaderRules.of(rules, SiteStage.addressOf(name))) };
      const packed = await this.pack(name, content, hash);
      if (packed !== null) {
        files[name].brotli = { bytes: packed.bytes, hash: packed.hash };
        add(packed.hash, packed.file);
      }
    }));
    return { record: { headers, files: Object.fromEntries(names.map((name) => [name, files[name]])) }, uploads: [...uploads.values()] };
  }

  /** Writes {@link pages}. Of what is there already it changes only what differs, so a host that serves it may go on. */
  async writePages(): Promise<void> {
    this.putPages(await SiteStage.worker());
  }

  /** @param worker What {@link worker} answered. */
  putPages(worker: string): void {
    const names = SiteStage.filesOf(this.site).filter((name) => name !== SiteHeaders.FILE && EngineVersions.versionOf(name.split('/')[0]) === null);
    names.forEach((name) => SiteStage.check(name, path.join(this.site, name), SiteStage.LIMITS.pages));
    const contents = new Map<string, Buffer>(names.map((name) => [name, fs.readFileSync(path.join(this.site, name))]));
    contents.set('404.html', Buffer.from(SiteStage.NOT_FOUND));
    // The versions have theirs in their records: `_headers` has room for some eight.
    contents.set(SiteHeaders.FILE, Buffer.from(SiteHeaders.file('/', {})));
    contents.set('_routes.json', Buffer.from(JSON.stringify(SiteStage.routes(names))));
    contents.set('_worker.js', Buffer.from(worker));
    fs.mkdirSync(this.pages, { recursive: true });
    SiteStage.filesOf(this.pages).filter((name) => !contents.has(name)).forEach((name) => fs.rmSync(path.join(this.pages, name)));
    for (const [name, content] of contents) {
      const file = path.join(this.pages, name);
      if (!fs.existsSync(file) || !fs.readFileSync(file).equals(content)) {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, content);
      }
    }
  }

  /** `site-worker.ts` as one file, with the headers of this build in it. */
  static async worker(): Promise<string> {
    const { outputFiles } = await build({
      entryPoints: [path.join(import.meta.dirname, 'site-worker.ts')],
      bundle: true,
      write: false,
      format: 'esm',
      platform: 'neutral',
      target: 'es2022',
      define: { SITE_RULES: JSON.stringify(SiteHeaders.text(SiteHeaders.SITE)) },
      logLevel: 'warning',
    });
    return outputFiles[0].text;
  }

  /**
   * Everything is the site's code to answer, but the files of the start page,
   * under the very addresses they have: a request for them costs nothing, and
   * no other spelling of an address reaches them.
   */
  static routes(names: string[]): { version: 1; include: string[]; exclude: string[] } {
    const addresses = names.flatMap((name) => {
      const [folder, ...rest] = name.split('/');
      return rest.length > 0 ? [`/${folder}/*`] : name === 'index.html' ? ['/', '/index.html'] : [`/${name}`];
    });
    const exclude = [...new Set(addresses)].sort();
    if (exclude.length + 1 > SiteStage.MOST_ROUTES) {
      throw new Error(`The start page has ${exclude.length} files and folders at its root. Cloudflare Pages takes ${SiteStage.MOST_ROUTES - 1}: put some into a folder.`);
    }
    return { version: 1, include: ['/*'], exclude };
  }

  private async pack(name: string, content: Buffer, hash: string): Promise<{ bytes: number; hash: string; file: string } | null> {
    if (!SiteStage.PACKABLE.has(path.extname(name)) || content.length < 1024) {
      return null;
    }
    const file = path.join(this.out, 'brotli', `${this.quality}-${hash}`);
    if (!fs.existsSync(file)) {
      const { BROTLI_PARAM_QUALITY, BROTLI_PARAM_LGWIN, BROTLI_PARAM_SIZE_HINT, BROTLI_MAX_WINDOW_BITS } = zlib.constants;
      const packed = await compress(content, { params: {
        [BROTLI_PARAM_QUALITY]: this.quality, [BROTLI_PARAM_LGWIN]: BROTLI_MAX_WINDOW_BITS, [BROTLI_PARAM_SIZE_HINT]: content.length,
      } });
      fs.mkdirSync(path.dirname(file), { recursive: true });
      // Under its name only once it is whole: a run may be cut short.
      fs.writeFileSync(`${file}~`, packed);
      fs.renameSync(`${file}~`, file);
    }
    const packed = fs.readFileSync(file);
    return packed.length < content.length * 0.95 ? { bytes: packed.length, hash: SiteStage.hash(packed), file } : null;
  }

  private static policyOf(name: string, content: Buffer, headers: Record<string, string>): ReleasedFile['policy'] {
    if (headers['Content-Security-Policy'] !== undefined) {
      return 'header';
    }
    if (path.extname(name) !== '.html') {
      return 'none';
    }
    if (!content.includes('<meta http-equiv="Content-Security-Policy"')) {
      throw new Error(`${name} has no content security policy, neither in ${SiteHeaders.VERSION_FILE} nor in itself.`);
    }
    return 'page';
  }

  private static check(name: string, file: string, limit: number): void {
    const { size } = fs.statSync(file);
    if (size > limit) {
      throw new Error(`${name} is ${(size / MIB).toFixed(1)} MiB: the place it goes to takes ${limit / MIB} MiB a file.`);
    }
    if (!/^[\w.@~+/-]+$/.test(name)) {
      throw new Error(`${name} would have another name in an address. Files of the site have letters, digits and . _ - ~ @ + only.`);
    }
  }

  /** A folder's page has the folder's own address. */
  static addressOf(name: string): string {
    return `/${name.replace(/(^|\/)index\.html$/, '$1')}`;
  }

  static filesOf(folder: string): string[] {
    return fs.readdirSync(folder, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => path.relative(folder, path.join(entry.parentPath, entry.name)).replaceAll(path.sep, '/'))
      .sort();
  }

  static hash(content: Buffer): string {
    return createHash('sha256').update(content).digest('hex');
  }
}
