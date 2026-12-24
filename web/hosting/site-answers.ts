import { HeaderRules, type HeaderRule } from '../header-rules.ts';
import { EngineVersions } from '../start/engine-versions.ts';
import { Bucket, type ReleasedFile, type ReleaseRecord } from './release-record.ts';

/** What is used here of an R2 bucket. */
export interface VersionsBucket {
  get(key: string): Promise<{ body: ReadableStream; json<T>(): Promise<T> } | null>;
}

/** What Cloudflare adds to a request, of which this is used: what the browser itself said, where Cloudflare says something else for it. */
type HostRequest = Request & { cf?: { clientAcceptEncoding?: string } };
/** `manual`: the body is compressed as its header says, and is not to be compressed again. */
type HostResponseInit = ResponseInit & { encodeBody?: 'manual' };

type Release = { rules: HeaderRule[]; files: Record<string, ReleasedFile> };

/**
 * Answers for everything on the site that is no file of the start page: the
 * released versions, out of the bucket, and what does not exist.
 *
 * An address is taken as it is written. The same text finds the file and its
 * headers, so no other spelling of it gets the file without them.
 */
export class SiteAnswers {
  /** The versions asked for so far. They never change; one that is not there may yet be. */
  private readonly releases = new Map<string, Release>();

  /** @param site The rules for all of the site (`SiteHeaders.SITE`). */
  constructor(private readonly site: readonly HeaderRule[]) {}

  async answer(request: Request, bucket: VersionsBucket): Promise<Response> {
    const { pathname, search } = new URL(request.url);
    const ofSite = HeaderRules.of(this.site, pathname);
    const without = (status: number, headers: Record<string, string> = {}) =>
      new Response(status === 404 ? 'There is nothing at this address.' : null, {
        status, headers: { ...ofSite, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
      });
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return without(405, { Allow: 'GET, HEAD' });
    }
    try {
      const [, folder, path] = /^\/([^/]+)(\/.*)?$/.exec(pathname) ?? [];
      const version = EngineVersions.versionOf(folder ?? '');
      const release = version === null ? null : await this.releaseOf(version, bucket);
      if (release === null) {
        return without(404);
      }
      const file = SiteAnswers.fileAt(release, path ?? '');
      if (file === null) {
        return SiteAnswers.fileAt(release, `${path ?? ''}/`) === null ? without(404) : without(301, { Location: `${pathname}/${search}` });
      }
      const headers = { ...ofSite, ...HeaderRules.of(release.rules, path) };
      if (file.policy === 'header' && headers['Content-Security-Policy'] === undefined) {
        return without(500);
      }
      return await SiteAnswers.give(request, file, headers, bucket) ?? without(503);
    } catch (error) {
      console.error(error);
      return without(503);
    }
  }

  private async releaseOf(version: string, bucket: VersionsBucket): Promise<Release | null> {
    const known = this.releases.get(version);
    if (known !== undefined) {
      return known;
    }
    const stored = await (await bucket.get(Bucket.recordKey(version)))?.json<ReleaseRecord>();
    if (stored === undefined) {
      return null;
    }
    const release = { rules: HeaderRules.parse(stored.headers), files: stored.files };
    this.releases.set(version, release);
    return release;
  }

  private static fileAt({ files }: Release, path: string): ReleasedFile | null {
    const name = path.replace(/^\//, '').replace(/(^|\/)$/, '$1index.html');
    return path.startsWith('/') && Object.hasOwn(files, name) ? files[name] : null;
  }

  /** Null when the bucket does not have what the record says it has. */
  private static async give(request: HostRequest, file: ReleasedFile, ofFile: Record<string, string>, bucket: VersionsBucket): Promise<Response | null> {
    // Weak, as it is of the file however it is compressed on its way.
    const tag = `W/"${file.hash.slice(0, 32)}"`;
    const headers: Record<string, string> = { 'Cache-Control': 'no-cache', ...ofFile, ETag: tag, ...file.brotli && { Vary: 'Accept-Encoding' } };
    if (SiteAnswers.has(request, tag)) {
      return new Response(null, { status: 304, headers });
    }
    const brotli = SiteAnswers.takesBrotli(request) ? file.brotli : undefined;
    const { bytes, hash } = brotli ?? file;
    Object.assign(headers, { 'Content-Type': file.type, 'Content-Length': String(bytes) }, brotli && { 'Content-Encoding': 'br' });
    const init: HostResponseInit = { headers, ...brotli && { encodeBody: 'manual' } };
    if (request.method === 'HEAD') {
      return new Response(null, init);
    }
    const stored = await bucket.get(Bucket.fileKey(hash));
    return stored === null ? null : new Response(stored.body, init);
  }

  private static has(request: Request, tag: string): boolean {
    const known = request.headers.get('If-None-Match')?.split(',').map((one) => one.trim()) ?? [];
    return known.some((one) => one === '*' || one.replace(/^(W\/)?/, 'W/') === tag);
  }

  private static takesBrotli(request: HostRequest): boolean {
    const said = request.cf?.clientAcceptEncoding ?? request.headers.get('Accept-Encoding') ?? '';
    return said.split(',').some((one) => /^\s*br\s*(;\s*q=(?!0(\.0*)?\s*$)|$)/i.test(one));
  }
}
