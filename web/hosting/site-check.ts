import fs from 'fs';
import http from 'http';
import https from 'https';
import path from 'path';
import zlib from 'zlib';
import { contentTypeOf } from '../content-types.ts';
import { HeaderRules, type HeaderRule } from '../header-rules.ts';
import { SiteHeaders } from '../site-headers.ts';
import { EngineVersions } from '../start/engine-versions.ts';
import { SiteStage } from './site-stage.ts';

interface Answer {
  status: number;
  headers: http.IncomingHttpHeaders;
  /** The names as they were sent, each as often as it was. */
  names: string[];
  body: Buffer;
  /** As it came over the wire. */
  bytes: number;
}

/**
 * Asks a host of the site for every file of it, and for what it should not
 * give, and compares with the built site: the bytes, the type and the headers,
 * of which `SiteHeaders` has the only list. For the host on this machine, and
 * for the real one after a release.
 */
export class SiteCheck {
  /** One of the frames, whose policy is all that holds what runs in them. */
  private static readonly FRAME = 'frames/page.html';
  /** How many times running the site has to be there before it is looked at. */
  private static readonly STEADY = 10;
  /** It would take the user's projects with it. */
  private static readonly NEVER = ['clear-site-data'];
  /** What a zone at Cloudflare may add until it is told not to: see README.md. */
  private static readonly OF_ZONE = ['nel', 'report-to', 'speculation-rules', 'set-cookie'];

  private readonly problems: string[] = [];
  private readonly site: HeaderRule[] = SiteHeaders.SITE.map(({ path: pattern, headers }) => ({ path: pattern, headers }));
  /** What was sent for each address that has a file. */
  private readonly sent = new Map<string, number>();

  /**
   * @param url Where the site is, with a slash at its end.
   * @param folder The built site, `web/dist`.
   */
  constructor(private readonly url: string, private readonly folder: string) {}

  /** @returns What is wrong, a line each. */
  async run(versions: string[]): Promise<string[]> {
    await this.newest(versions[0]);
    await this.start();
    for (const version of versions) {
      await this.version(version);
    }
    await this.missing(versions[0]);
    return this.problems;
  }

  /** How much came over the wire for the files, in bytes. */
  get total(): number {
    return [...this.sent.values()].reduce((sum, bytes) => sum + bytes, 0);
  }

  /**
   * A deployment is not everywhere at once, and what answers for the versions
   * comes later than the start page. Waits until both have been there several
   * times running, three minutes at most, and goes on in any case: what is
   * wrong then is told by file.
   */
  private async newest(version: string | undefined): Promise<void> {
    const pages = ['/', ...version === undefined ? [] : [`/${EngineVersions.folderOf(version)}/`]];
    const isThere = async (address: string): Promise<boolean> => {
      const answer = await this.ask(address).catch((): null => null);
      return answer !== null && answer.body.equals(fs.readFileSync(path.join(this.folder, address, 'index.html')));
    };
    for (let running = 0, until = Date.now() + 180_000; running < SiteCheck.STEADY && Date.now() < until;) {
      const there = (await Promise.all(pages.map(isThere))).every(Boolean);
      running = there ? running + 1 : 0;
      if (!there) {
        await new Promise((resolve) => setTimeout(resolve, 2_000));
      }
    }
  }

  private async start(): Promise<void> {
    const names = SiteStage.filesOf(this.folder).filter((name) => name !== SiteHeaders.FILE && EngineVersions.versionOf(name.split('/')[0]) === null);
    await SiteCheck.each(names, (name) => this.file(SiteStage.addressOf(name), path.join(this.folder, name), this.site));
    const page = await this.ask('/index.html');
    this.expect(page.status === 308 && page.headers.location === '/' || page.headers['content-security-policy'] !== undefined, '/index.html', 'is given without its policy');
  }

  private async version(version: string): Promise<void> {
    const prefix = `/${EngineVersions.folderOf(version)}`;
    const folder = path.join(this.folder, prefix);
    const rules = [...this.site, ...HeaderRules.parse(fs.readFileSync(path.join(folder, SiteHeaders.VERSION_FILE), 'utf8')).map((rule) => ({ ...rule, path: `${prefix}${rule.path}` }))];
    const names = SiteStage.filesOf(folder);
    await SiteCheck.each(names, (name) => this.file(`${prefix}${SiteStage.addressOf(name)}`, path.join(folder, name), rules));
    await this.file(`${prefix}/index.html`, path.join(folder, 'index.html'), rules);
    await this.file(`${prefix}/?project=some`, path.join(folder, 'index.html'), rules);
    await this.file(`${prefix}/${SiteCheck.FRAME}?x=/index.html`, path.join(folder, SiteCheck.FRAME), rules);
    const bare = await this.ask(`${prefix}?project=some`);
    this.expect(bare.status === 301 && bare.headers.location === `${prefix}/?project=some`, prefix, `is answered with ${bare.status} to ${bare.headers.location}`);
    await this.spellings(prefix, HeaderRules.of(rules, `${prefix}/${SiteCheck.FRAME}`)['Content-Security-Policy']);
    await this.exchange(`${prefix}/${names.find((name) => name.endsWith('.wasm') && fs.statSync(path.join(folder, name)).size > 1e6)}`);
  }

  /** One file, at its address, as it was built and with its headers, each once. */
  private async file(address: string, file: string, rules: HeaderRule[]): Promise<void> {
    const answer = await this.ask(address, { 'Accept-Encoding': 'br, gzip' });
    const pathname = address.split('?')[0];
    this.sent.set(pathname, answer.bytes);
    if (!this.expect(answer.status === 200, address, `is answered with ${answer.status}`)) {
      return;
    }
    this.expect(answer.body.equals(fs.readFileSync(file)), address, 'is not the file that was built');
    this.headers(address, answer, HeaderRules.of(rules, pathname));
    const [type, expected] = [answer.headers['content-type'], contentTypeOf(file)].map(SiteCheck.typeOf);
    this.expect(type === expected, address, `is of type ${type}, not ${expected}`);
    if (HeaderRules.of(rules, pathname)['Cache-Control'] === undefined) {
      this.expect(/no-cache|max-age=0/.test(answer.headers['cache-control'] ?? ''), address, `may be kept without asking: ${answer.headers['cache-control']}`);
    }
    if (answer.body.length > 1e5 && /javascript|json|wasm|css/.test(expected)) {
      this.expect(answer.bytes < answer.body.length / 2, address, `comes with ${answer.bytes} of ${answer.body.length} bytes: is it compressed?`);
    }
  }

  private headers(address: string, answer: Answer, expected: Record<string, string>): void {
    for (const [name, value] of Object.entries(expected)) {
      const is = answer.headers[name.toLowerCase()];
      this.expect(is === value, address, `has ${name} "${is}", not "${value}"`);
    }
    const twice = answer.names.filter((name, index) => answer.names.indexOf(name) !== index);
    this.expect(twice.length === 0, address, `has ${twice.join(', ')} twice`);
    // The preview address is in a zone of Cloudflare's own.
    const unwanted = [...SiteCheck.NEVER, ...new URL(this.url).hostname.endsWith('.pages.dev') ? [] : SiteCheck.OF_ZONE].filter((name) => answer.names.includes(name));
    this.expect(unwanted.length === 0, address, `has ${unwanted.join(', ')}`);
  }

  /** A file of the frames in other spellings of its address: with its policy, or not at all. */
  private async spellings(prefix: string, policy: string): Promise<void> {
    const [folder, file] = SiteCheck.FRAME.split('/');
    const spelled = [
      `${prefix}/${folder}/page`, `${prefix}/${folder}/page.html/`, `${prefix}/${folder}//${file}`, `/${prefix}/${folder}/${file}`, `${prefix}//${folder}/${file}`,
      `${prefix}/${folder}/%70age.html`, `${prefix}/${folder}/page%2ehtml`, `${prefix}/${folder}%2f${file}`, `${prefix}%2f${folder}/${file}`, `/%76${prefix.slice(2)}/${folder}/${file}`,
      `${prefix}/${folder}/PAGE.HTML`, `${prefix.toUpperCase()}/${folder}/${file}`, `${prefix}/${folder}/./${file}`, `${prefix}/x/../${folder}/${file}`, `${prefix}/x/%2e%2e/${folder}/${file}`,
      `/assets/../${prefix}/${folder}/${file}`, `/assets/..%2f${prefix}/${folder}/${file}`, `/privacy/..${prefix}/${folder}/${file}`, `${prefix}/${folder}/${file}%00`, `${prefix}/${folder}/${file};x`,
      `${prefix}/${folder}\\${file}`, `${prefix}/${folder}/${file}.br`, `/files/${file}`, `/releases${prefix}.json`,
    ];
    await SiteCheck.each(spelled, async (address) => {
      const answer = await this.ask(address);
      const isRefused = answer.status >= 300 && answer.status < 500;
      this.expect(isRefused || answer.status === 200 && answer.headers['content-security-policy'] === policy, address, `is answered with ${answer.status} and the policy "${answer.headers['content-security-policy']}"`);
      // What Cloudflare takes for no address at all it turns away itself, before our code.
      if (answer.status !== 400) {
        this.isolated(address, answer);
      }
    });
  }

  /** What a browser does with a file it has, and with parts of one. */
  private async exchange(address: string): Promise<void> {
    const asBrowsers = await this.ask(address, { 'Accept-Encoding': 'gzip, deflate, br, zstd' });
    this.expect(asBrowsers.headers['content-encoding'] !== undefined, address, 'is not compressed for a browser');
    // In this order, as Cloudflare's runtime on this machine takes the first one named.
    const packed = await this.ask(address, { 'Accept-Encoding': 'br, gzip' });
    this.expect(packed.status === 200 && packed.headers['content-encoding'] === 'br' && /accept-encoding/i.test(packed.headers.vary ?? ''), address, `is not given in Brotli to who takes it (${packed.status}, ${packed.headers['content-encoding']}, Vary: ${packed.headers.vary})`);
    const plain = await this.ask(address, { 'Accept-Encoding': 'identity' });
    this.expect(plain.status === 200 && plain.headers['content-encoding'] === undefined, address, `is given in ${plain.headers['content-encoding']} to who asked for it as it is`);
    const again = await this.ask(address, { 'If-None-Match': packed.headers.etag ?? '', 'Accept-Encoding': 'br' });
    this.expect(again.status === 304 && again.bytes === 0, address, `is answered with ${again.status} when the browser has it already`);
    this.isolated(address, again);
    const part = await this.ask(address, { Range: 'bytes=0-99', 'Accept-Encoding': 'identity' });
    this.expect(part.status === 206 && part.bytes === 100 || part.status === 200 && part.body.equals(plain.body), address, `is answered with ${part.status} and ${part.bytes} bytes for a part of it`);
    const head = await this.ask(address, {}, 'HEAD');
    this.expect(head.status === 200 && head.bytes === 0, address, `is answered with ${head.status} to a HEAD`);
    const post = await this.ask(address, {}, 'POST');
    this.expect(post.status === 405, address, `is answered with ${post.status} to a POST`);
    this.isolated(address, post);
  }

  private async missing(version: string | undefined): Promise<void> {
    const start = fs.readFileSync(path.join(this.folder, 'index.html'));
    const inVersion = version === undefined ? [] : ['nothing.js', 'engine/nothing.js', 'assets/nothing.js', 'nothing/', 'constructor'].map((name) => `/${EngineVersions.folderOf(version)}/${name}`);
    for (const address of ['/nothing', '/nothing.html', '/assets/nothing.js', '/v99.0.0/', '/v99.0.0/index.html', '/_headers', '/_worker.js', '/_routes.json', ...inVersion]) {
      const answer = await this.ask(address);
      this.expect(answer.status === 404, address, `is answered with ${answer.status}, not 404`);
      this.expect(answer.headers['cache-control'] === 'no-store', address, `may be kept though it is not there: ${answer.headers['cache-control']}`);
      this.expect(!answer.body.equals(start), address, 'is answered with the start page');
      this.isolated(address, answer);
    }
  }

  private isolated(address: string, answer: Answer): void {
    this.headers(address, answer, this.site[0].headers);
  }

  private expect(is: boolean, address: string, problem: string): boolean {
    if (!is) {
      this.problems.push(`${address} ${problem}`);
    }
    return is;
  }

  /** JavaScript and icons have two names each, and browsers take both. */
  private static typeOf(this: void, type = ''): string {
    return type.split(';')[0].replace('application/javascript', 'text/javascript').replace('image/vnd.microsoft.icon', 'image/x-icon');
  }

  private static async each<T>(all: T[], work: (one: T) => Promise<void>): Promise<void> {
    const left = [...all];
    await Promise.all(Array.from({ length: 8 }, async () => {
      while (left.length > 0) {
        await work(left.shift()!);
      }
    }));
  }

  /** With the address as it is written, which `fetch` would tidy up. */
  private ask(address: string, headers: Record<string, string> = {}, method = 'GET'): Promise<Answer> {
    const { protocol, hostname, port } = new URL(this.url);
    return new Promise((resolve, reject) => {
      // Cloudflare turns away programs that do not say what they are.
      const request = (protocol === 'https:' ? https : http).request({ hostname, port, path: address, method, headers: { 'User-Agent': 'fluidcad-site-check/1.0', ...headers } }, (response) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('error', reject);
        response.on('end', () => {
          const raw = Buffer.concat(chunks);
          const names = response.rawHeaders.filter((_, index) => index % 2 === 0).map((name) => name.toLowerCase());
          try {
            resolve({ status: response.statusCode!, headers: response.headers, names, bytes: raw.length, body: SiteCheck.unpack(raw, response.headers['content-encoding']) });
          } catch (error) {
            reject(new Error(`${address} is not in ${response.headers['content-encoding']} as it says: ${(error as Error).message}`));
          }
        });
      });
      request.on('error', reject);
      request.end();
    });
  }

  private static unpack(body: Buffer, encoding: string | undefined): Buffer {
    switch (body.length > 0 ? encoding : undefined) {
      case 'br':
        return zlib.brotliDecompressSync(body);
      case 'gzip':
        return zlib.gunzipSync(body);
      case 'zstd':
        return zlib.zstdDecompressSync(body);
      default:
        return body;
    }
  }
}
