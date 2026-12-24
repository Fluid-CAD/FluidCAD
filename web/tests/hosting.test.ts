import fs from 'fs';
import os from 'os';
import path from 'path';
import zlib from 'zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CloudflareHost, WranglerBucket, type Host } from '../hosting/host.ts';
import { Publisher } from '../hosting/publisher.ts';
import { Bucket, type ReleaseRecord } from '../hosting/release-record.ts';
import { SiteStage, type Upload } from '../hosting/site-stage.ts';
import { Wrangler } from '../hosting/wrangler.ts';
import { SiteHeaders } from '../site-headers.ts';
import { EngineVersions } from '../start/engine-versions.ts';

/** A host in memory. After `lasts` steps that change it, it is gone. */
class MemoryHost implements Host {
  readonly objects = new Map<string, string>();
  readonly steps: string[] = [];
  /** The versions the start page names, at each address. */
  readonly named: Record<string, string[]> = {};
  lasts = Infinity;

  async read(key: string): Promise<string | null> {
    return this.objects.get(key) ?? null;
  }

  async put(uploads: Upload[]): Promise<void> {
    for (const { key, file } of uploads) {
      this.step(key.startsWith('files/') ? 'files' : key);
      this.objects.set(key, fs.readFileSync(file, 'latin1'));
    }
  }

  async deploy(pages: string, where: 'next' | 'live'): Promise<string> {
    this.step(where);
    this.named[where] = JSON.parse(fs.readFileSync(path.join(pages, EngineVersions.FILE), 'utf8')).versions;
    return where;
  }

  private step(name: string): void {
    if (this.lasts-- <= 0) {
      throw new Error('cut off');
    }
    if (this.steps.at(-1) !== name) {
      this.steps.push(name);
    }
  }
}

describe('the hosting', () => {
  let folder: string;
  let site: string;
  let stage: SiteStage;
  const put = (file: string, content: string | Buffer = file) => {
    fs.mkdirSync(path.dirname(path.join(site, file)), { recursive: true });
    fs.writeFileSync(path.join(site, file), content);
  };
  /** As a build leaves the site. */
  const build = (version: string, versions: string[]) => {
    put('index.html', `start of ${version}`);
    put(EngineVersions.FILE, JSON.stringify({ versions }));
    ['assets/web-start.js', 'privacy/index.html', 'service-worker.js', SiteHeaders.FILE].forEach((file) => put(file));
    const prefix = EngineVersions.folderOf(version);
    ['index.html', 'engine/worker-A.js', 'frames/page.html'].forEach((file) => put(`${prefix}/${file}`));
    put(`${prefix}/engine/kernel-a/kernel.wasm`, Buffer.alloc(5000, 'kernel'));
    put(`${prefix}/${SiteHeaders.VERSION_FILE}`, SiteHeaders.text(SiteHeaders.VERSION));
  };

  beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-hosting-test-'));
    site = path.join(folder, 'dist');
    stage = new SiteStage(site, path.join(folder, 'out'), 1);
    build('0.3.0', ['0.3.0']);
  });
  afterEach(() => fs.rmSync(folder, { recursive: true, force: true }));

  describe('stages', () => {
    it('a version as its files, each once, and a record of them', async () => {
      put('v0.3.0/engine/again.wasm', Buffer.alloc(5000, 'kernel'));
      const { record, uploads } = await stage.release('0.3.0');
      expect(Object.keys(record.files)).toEqual(['engine/again.wasm', 'engine/kernel-a/kernel.wasm', 'engine/worker-A.js', 'frames/page.html', 'headers.txt', 'index.html']);
      expect(Object.fromEntries(Object.entries(record.files).map(([name, { hasPolicy }]) => [name, hasPolicy]))).toMatchObject({ 'index.html': true, 'frames/page.html': true, 'engine/worker-A.js': true, 'headers.txt': false });
      const kernel = record.files['engine/kernel-a/kernel.wasm'];
      expect(kernel).toMatchObject({ type: 'application/wasm', bytes: 5000 });
      expect(record.files['engine/again.wasm'].hash).toBe(kernel.hash);
      expect(new Set(uploads.map(({ key }) => key)).size).toBe(uploads.length);
      const packed = uploads.find(({ key }) => key === Bucket.fileKey(kernel.brotli!.hash))!;
      expect(zlib.brotliDecompressSync(fs.readFileSync(packed.file)).length).toBe(5000);
      expect(record.headers).toBe(SiteHeaders.text(SiteHeaders.VERSION));
    });

    it('no page without a policy, no file that is too large, and none that an address would name otherwise', async () => {
      put('v0.3.0/other.html');
      await expect(stage.release('0.3.0')).rejects.toThrow('other.html has no content security policy');
      fs.rmSync(path.join(site, 'v0.3.0/other.html'));
      put('v0.3.0/a b.js');
      await expect(stage.release('0.3.0')).rejects.toThrow('a b.js would have another name in an address');
      put('assets/large.bin', '');
      fs.truncateSync(path.join(site, 'assets/large.bin'), 25 * 1024 * 1024 + 1);
      await expect(stage.writePages()).rejects.toThrow('assets/large.bin is 25.0 MiB: the place it goes to takes 25 MiB a file.');
    });

    it('the start page alone, with the code that has the rest, and changes what differs', async () => {
      await stage.writePages();
      const files = SiteStage.filesOf(stage.pages);
      expect(files).toEqual(['404.html', '_headers', '_routes.json', '_worker.js', 'assets/web-start.js', 'index.html', 'privacy/index.html', 'service-worker.js', 'versions.json']);
      const read = (name: string) => fs.readFileSync(path.join(stage.pages, name), 'utf8');
      expect(read('_headers')).toBe(SiteHeaders.file('/', {}));
      expect(JSON.parse(read('_routes.json'))).toEqual({ version: 1, include: ['/*'], exclude: ['/', '/assets/*', '/index.html', '/privacy/*', '/service-worker.js', '/versions.json'] });
      const { mtimeMs } = fs.statSync(path.join(stage.pages, '404.html'));
      fs.renameSync(path.join(site, 'assets/web-start.js'), path.join(site, 'assets/web-start-2.js'));
      stage.putPages('other');
      expect(SiteStage.filesOf(stage.pages)).toContain('assets/web-start-2.js');
      expect(SiteStage.filesOf(stage.pages)).not.toContain('assets/web-start.js');
      expect(fs.statSync(path.join(stage.pages, '404.html')).mtimeMs).toBe(mtimeMs);
    });

    it('no more routes than Cloudflare takes', () => {
      expect(() => SiteStage.routes(Array.from({ length: 100 }, (_, index) => `${index}.js`))).toThrow('Cloudflare Pages takes 99');
    });

    it('nothing that would empty the storage of the site, with the projects in it', async () => {
      await stage.writePages();
      const names = [...SiteHeaders.SITE, ...SiteHeaders.VERSION].flatMap(({ headers }) => Object.keys(headers).map((name) => name.toLowerCase()));
      expect(names).not.toContain('clear-site-data');
      SiteStage.filesOf(stage.pages).filter((name) => name.startsWith('_')).forEach((name) => expect(fs.readFileSync(path.join(stage.pages, name), 'utf8')).not.toMatch(/clear-site-data/i));
    });
  });

  describe('releases', () => {
    let host: MemoryHost;
    let checked: [string, string[]][];
    const publish = (version: string | null) => new Publisher({ host, stage, say: () => {}, check: async (url, versions) => { checked.push([url, versions]); } }).run(version);
    const recordOf = (version: string) => JSON.parse(host.objects.get(Bucket.recordKey(version))!) as ReleaseRecord;

    beforeEach(() => {
      host = new MemoryHost();
      checked = [];
    });

    it('the files first, then what makes them a version, and last the start page that names it', async () => {
      await publish('0.3.0');
      expect(host.steps).toEqual(['files', 'releases/v0.3.0.json', 'next', Bucket.RELEASED, 'live']);
      expect(checked).toEqual([['next', ['0.3.0']]]);
      const files = Object.values(recordOf('0.3.0').files);
      expect(files.flatMap(({ hash, brotli }) => [hash, ...brotli ? [brotli.hash] : []]).filter((hash) => !host.objects.has(Bucket.fileKey(hash)))).toEqual([]);
    });

    it('the next version beside the one before, of which nothing changes', async () => {
      await publish('0.3.0');
      const before = new Map(host.objects);
      build('0.4.0', ['0.3.0', '0.4.0']);
      await publish('0.4.0');
      expect(await Publisher.released(host)).toEqual(['0.3.0', '0.4.0']);
      expect(host.named.live).toEqual(['0.3.0', '0.4.0']);
      before.delete(Bucket.RELEASED);
      before.forEach((content, key) => expect(host.objects.get(key)).toBe(content));
    });

    it('no other build of a version that is there, and the same one as often as it is asked to', async () => {
      await publish('0.3.0');
      const { size } = host.objects;
      host.steps.length = 0;
      await publish('0.3.0');
      expect(host.steps).toEqual(['next', 'live']);
      expect(host.objects.size).toBe(size);
      put('v0.3.0/engine/worker-A.js', 'another build');
      await expect(publish('0.3.0')).rejects.toThrow('FluidCAD 0.3.0 is on the host already, and is another build: 1 files differ (engine/worker-A.js)');
      put('v0.3.0/engine/worker-A.js', 'v0.3.0/engine/worker-A.js');
      put(`v0.3.0/${SiteHeaders.VERSION_FILE}`, SiteHeaders.text(SiteHeaders.VERSION).replace('sandbox', 'x'));
      await expect(publish('0.3.0')).rejects.toThrow('is another build');
      expect(host.steps).toEqual(['next', 'live']);
    });

    it('nothing to anybody when it is cut off, wherever that is, and all of it when it is run again', async () => {
      await publish('0.3.0');
      const start = new Map(host.objects);
      build('0.4.0', ['0.3.0', '0.4.0']);
      let cuts = 0;
      for (let lasts = 0; ; lasts++) {
        host = new MemoryHost();
        start.forEach((content, key) => host.objects.set(key, content));
        host.named.live = ['0.3.0'];
        host.lasts = lasts;
        const failed = await publish('0.4.0').then(() => false, () => true);
        if (!failed) {
          break;
        }
        cuts++;
        expect(host.named.live).toEqual(['0.3.0']);
        const isThere = host.objects.has(Bucket.recordKey('0.4.0'));
        if (isThere) {
          expect(Object.values(recordOf('0.4.0').files).every(({ hash }) => host.objects.has(Bucket.fileKey(hash)))).toBe(true);
        }
        host.lasts = Infinity;
        await publish('0.4.0');
        expect(host.named.live).toEqual(['0.3.0', '0.4.0']);
        expect(await Publisher.released(host)).toEqual(['0.3.0', '0.4.0']);
      }
      expect(cuts).toBeGreaterThan(8);
    });

    it('nothing that the check finds wrong', async () => {
      const publisher = new Publisher({ host, stage, say: () => {}, check: async () => { throw new Error('wrong'); } });
      await expect(publisher.run('0.3.0')).rejects.toThrow('wrong');
      expect(host.named.live).toBeUndefined();
      expect(await Publisher.released(host)).toEqual([]);
    });

    it('the start page alone, of an earlier release too, and never one that names what is not there', async () => {
      await publish('0.3.0');
      const earlier = path.join(folder, 'earlier');
      fs.cpSync(site, earlier, { recursive: true });
      build('0.4.0', ['0.3.0', '0.4.0']);
      await expect(publish(null)).rejects.toThrow('The start page names FluidCAD 0.4.0, which is not on the host.');
      await publish('0.4.0');
      stage = new SiteStage(earlier, path.join(folder, 'out-earlier'), 1);
      await publish(null);
      expect(host.named.live).toEqual(['0.3.0']);
      expect(host.objects.has(Bucket.recordKey('0.4.0'))).toBe(true);
      expect(await Publisher.released(host)).toEqual(['0.3.0', '0.4.0']);
    });
  });

  describe('the way into the bucket', () => {
    const uploads = Array.from({ length: 60 }, (_, index) => ({ key: `files/${index}`, file: `/${index}` }));
    const listed = (args: string[]) => (JSON.parse(fs.readFileSync(args.find((arg) => arg.startsWith('--filename='))!.slice('--filename='.length), 'utf8')) as Upload[]).map(({ key }) => key);

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('sends what a broken connection kept back once more, and each file at the end', async () => {
      const there = new Set<string>();
      let runs = 0;
      vi.spyOn(Wrangler, 'run').mockImplementation(async (args) => {
        runs++;
        if (runs === 2 || runs === 3) {
          return { code: 1, said: 'TypeError: fetch failed' };
        }
        listed(args).forEach((key) => there.add(key));
        return { code: 0, said: '' };
      });
      await new WranglerBucket(['--remote']).put(uploads);
      expect([...there]).toEqual(uploads.map(({ key }) => key));
      expect(runs).toBe(5);
    });

    it('says what Wrangler said when it stays broken, and sends nothing after it', async () => {
      const run = vi.spyOn(Wrangler, 'run').mockResolvedValue({ code: 1, said: 'TypeError: fetch failed' });
      await expect(new WranglerBucket(['--remote']).put(uploads)).rejects.toThrow('fetch failed');
      expect(run).toHaveBeenCalledTimes(4);
    });
  });

  it('names one project and one bucket, in Wrangler\'s file as in the code', () => {
    const config = fs.readFileSync(path.join(import.meta.dirname, '../hosting/wrangler.toml'), 'utf8');
    expect(config).toContain(`name = "${CloudflareHost.PROJECT}"`);
    expect(config).toContain(`bucket_name = "${WranglerBucket.NAME}"`);
    expect(config).toContain(`pages_build_output_dir = "${path.relative(path.join(import.meta.dirname, '../hosting'), new SiteStage('', SiteStage.OUTPUT).pages)}"`);
  });
});
