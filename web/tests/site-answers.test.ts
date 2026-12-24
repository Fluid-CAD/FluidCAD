import { describe, expect, it, vi } from 'vitest';
import { HeaderRules } from '../header-rules.ts';
import { Bucket, type ReleaseRecord } from '../hosting/release-record.ts';
import { SiteAnswers, type VersionsBucket } from '../hosting/site-answers.ts';
import { SiteHeaders } from '../site-headers.ts';

const SITE = HeaderRules.parse(SiteHeaders.text(SiteHeaders.SITE));
const VERSION = SiteHeaders.text(SiteHeaders.VERSION);
const ISOLATION = SITE[0].headers;

const RECORD: ReleaseRecord = {
  headers: VERSION,
  files: {
    'index.html': { type: 'text/html; charset=utf-8', bytes: 4, hash: 'page', policy: 'header' },
    'licences/index.html': { type: 'text/html; charset=utf-8', bytes: 8, hash: 'licences', policy: 'page' },
    'frames/page.html': { type: 'text/html; charset=utf-8', bytes: 5, hash: 'frame', policy: 'header' },
    'engine/kernel-abc/kernel.wasm': { type: 'application/wasm', bytes: 6, hash: 'kernel', brotli: { bytes: 2, hash: 'packed' }, policy: 'header' },
    'icons/box.png': { type: 'image/png', bytes: 3, hash: 'box', policy: 'none' },
  },
};

/** A bucket with `objects` in it, that notes what it is asked for. */
class MemoryBucket implements VersionsBucket {
  readonly asked: string[] = [];

  constructor(readonly objects: Record<string, string>) {}

  async get(key: string) {
    this.asked.push(key);
    const text = this.objects[key];
    return text === undefined ? null : { body: new Response(text).body!, json: async () => JSON.parse(text) };
  }
}

const bucketOf = (record: ReleaseRecord) => new MemoryBucket({
  [Bucket.recordKey('0.3.0')]: JSON.stringify(record),
  ...Object.fromEntries(['page', 'licences', 'frame', 'kernel', 'packed', 'box'].map((hash) => [Bucket.fileKey(hash), hash])),
});

describe('what the host answers', () => {
  const setUp = (record = RECORD) => {
    const site = new SiteAnswers(SITE);
    const bucket = bucketOf(record);
    const ask = (path: string, init: RequestInit = {}) => site.answer(new Request(`https://web.example.com${path}`, init), bucket);
    return { ask, bucket };
  };

  it('is the file with the headers of its version and those of the site', async () => {
    const { ask } = setUp();
    for (const [path, body] of [['/', 'page'], ['/index.html', 'page'], ['/?project=a', 'page'], ['/frames/page.html', 'frame'], ['/icons/box.png', 'box'], ['/licences/', 'licences']]) {
      const answer = await ask(`/v0.3.0${path}`);
      expect([path, answer.status, await answer.text()]).toEqual([path, 200, body]);
      expect(Object.fromEntries(answer.headers)).toMatchObject(lower({ ...ISOLATION, ...HeaderRules.of(HeaderRules.parse(VERSION), path.split('?')[0]) }));
    }
    expect((await ask('/v0.3.0/frames/page.html')).headers.get('content-security-policy')).toMatch(/^sandbox /);
    expect((await ask('/v0.3.0/icons/box.png')).headers.get('cache-control')).toBe('no-cache');
  });

  it('is a refusal when the policy of a file is not to be found, never the file', async () => {
    for (const headers of ['', VERSION.replaceAll('Content-Security-Policy', 'X-Lost')]) {
      const { ask, bucket } = setUp({ ...RECORD, headers });
      for (const path of ['/', '/frames/page.html', '/engine/kernel-abc/kernel.wasm']) {
        const answer = await ask(`/v0.3.0${path}`);
        expect([answer.status, await answer.text()]).toEqual([500, '']);
        expect(Object.fromEntries(answer.headers)).toMatchObject(lower({ ...ISOLATION, 'Cache-Control': 'no-store' }));
      }
      expect(bucket.asked).toEqual([Bucket.recordKey('0.3.0')]);
    }
  });

  it('is nothing for another spelling of an address, or for what is not there', async () => {
    const { ask } = setUp();
    for (const path of [
      '/v0.3.0//', '//v0.3.0/', '/v0.3.0/frames//page.html', '/v0.3.0/frames/page', '/v0.3.0/frames/page.html/', '/v0.3.0/frames/%70age.html', '/v0.3.0/frames%2Fpage.html', '/V0.3.0/frames/page.html',
      '/%760.3.0/frames/page.html', '/v0.3.0/frames/PAGE.html', '/v0.3.0/constructor', '/v0.3.0/__proto__', '/v0.3.0/nothing.js', '/v0.4.0/', '/v0.3/', '/v0.3.0.json', '/files/frame', '/releases/v0.3.0.json', '/', '/nothing',
    ]) {
      const answer = await ask(path);
      expect([path, answer.status]).toEqual([path, 404]);
      expect(Object.fromEntries(answer.headers)).toMatchObject(lower({ ...ISOLATION, 'Cache-Control': 'no-store' }));
    }
  });

  it('is the address with a slash for a folder without one, with what was asked', async () => {
    const { ask } = setUp();
    for (const [path, location] of [['/v0.3.0', '/v0.3.0/'], ['/v0.3.0?project=a', '/v0.3.0/?project=a'], ['/v0.3.0/licences', '/v0.3.0/licences/']]) {
      const answer = await ask(path);
      expect([answer.status, answer.headers.get('location')]).toEqual([301, location]);
    }
    expect((await ask('/v0.4.0')).status).toBe(404);
  });

  it('is in Brotli for who takes it, and as it is for others', async () => {
    const { ask } = setUp();
    const given = async (init: RequestInit & { cf?: object }) => {
      const request = Object.assign(new Request('https://web.example.com/v0.3.0/engine/kernel-abc/kernel.wasm', init), { cf: init.cf });
      const { headers } = await new SiteAnswers(SITE).answer(request, bucketOf(RECORD));
      return [headers.get('content-encoding'), headers.get('content-length'), headers.get('vary')];
    };
    const packed = ['br', '2', 'Accept-Encoding'];
    const plain = [null, '6', 'Accept-Encoding'];
    expect(await given({ headers: { 'Accept-Encoding': 'gzip, deflate, br, zstd' } })).toEqual(packed);
    expect(await given({ headers: { 'Accept-Encoding': 'br;q=0.8' } })).toEqual(packed);
    expect(await given({ headers: { 'Accept-Encoding': 'gzip, deflate' } })).toEqual(plain);
    expect(await given({ headers: { 'Accept-Encoding': 'gzip, br;q=0' } })).toEqual(plain);
    expect(await given({})).toEqual(plain);
    // Cloudflare says for every browser that it takes Brotli, and what the browser said beside it.
    expect(await given({ headers: { 'Accept-Encoding': 'br, gzip' }, cf: { clientAcceptEncoding: 'gzip' } })).toEqual(plain);
    expect((await ask('/v0.3.0/icons/box.png', { headers: { 'Accept-Encoding': 'br' } })).headers.get('vary')).toBeNull();
  });

  it('is that nothing changed for who has the file, without the bucket being asked, and headers alone to a HEAD', async () => {
    const { ask, bucket } = setUp();
    const path = '/v0.3.0/engine/kernel-abc/kernel.wasm';
    const head = await ask(path, { method: 'HEAD' });
    const tag = head.headers.get('etag')!;
    expect([head.status, await head.text(), head.headers.get('content-length'), head.headers.get('content-type')]).toEqual([200, '', '6', 'application/wasm']);
    for (const known of [tag, tag.replace('W/', ''), `"other", ${tag}`, '*']) {
      const answer = await ask(path, { headers: { 'If-None-Match': known } });
      expect(answer.status).toBe(304);
      expect(Object.fromEntries(answer.headers)).toMatchObject(lower({ ...ISOLATION, ETag: tag, 'Cache-Control': 'public, max-age=31536000, immutable' }));
      expect(answer.headers.get('content-security-policy')).toContain('unsafe-eval');
    }
    expect((await ask(path, { headers: { 'If-None-Match': '"other"' } })).status).toBe(200);
    expect(bucket.asked).toEqual([Bucket.recordKey('0.3.0'), Bucket.fileKey('kernel')]);
  });

  it('is an error nobody keeps when the bucket does not answer, or lacks a file', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { ask, bucket } = setUp();
    delete bucket.objects[Bucket.fileKey('frame')];
    const lacking = await ask('/v0.3.0/frames/page.html');
    const broken = await new SiteAnswers(SITE).answer(new Request('https://web.example.com/v0.3.0/'), { get: async () => { throw new Error('R2'); } });
    for (const answer of [lacking, broken]) {
      expect(answer.status).toBe(503);
      expect(Object.fromEntries(answer.headers)).toMatchObject(lower({ ...ISOLATION, 'Cache-Control': 'no-store' }));
    }
    expect(error).toHaveBeenCalledOnce();
    error.mockRestore();
  });

  it('has a version from the moment it is there', async () => {
    const site = new SiteAnswers(SITE);
    const bucket = new MemoryBucket({});
    const ask = () => site.answer(new Request('https://web.example.com/v0.3.0/'), bucket);
    expect((await ask()).status).toBe(404);
    Object.assign(bucket.objects, bucketOf(RECORD).objects);
    expect((await ask()).status).toBe(200);
  });

  it('is nothing to other methods', async () => {
    const answer = await setUp().ask('/v0.3.0/', { method: 'POST' });
    expect([answer.status, answer.headers.get('allow')]).toEqual([405, 'GET, HEAD']);
    expect(Object.fromEntries(answer.headers)).toMatchObject(lower(ISOLATION));
  });
});

function lower(headers: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]));
}
