import { engineFetch } from '../engine-transport/engine-transport';
import type { FrameFileScope } from './frame-bridge';
import type { FramedWorkspaceFileEntry, FramedWorkspacePackageData } from './framed-workspace';

/**
 * A refusal of the package data routes: the store's sentence, its code
 * (`bad-path`, `not-used`, `full`, …; `PackageDataErrorCode` on the server)
 * and the status it came with.
 */
export class PackageDataRequestError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
    this.name = 'PackageDataRequestError';
  }
}

/** A change in a package's own folders, as the server tells the page (`package-data-changed`). */
export type PackageDataChange = { package: string; scope: FrameFileScope; paths: string[] };

/**
 * The page's side of the package data store (`/api/package-data/…`,
 * `server/src/routes/package-data.ts`, WP D1): a package's two folders,
 * `project` and `user`, every path from the package's folder. The page
 * calls it for a workspace granted `files`, with that workspace's own
 * package ({@link bind}): a frame never names one, and the server refuses a
 * package the project does not use or that does not declare `files`.
 */
export class PackageDataClient {
  static readonly BASE = 'api/package-data';

  constructor(private readonly fetcher: typeof engineFetch = engineFetch) {}

  /** What is directly in `dir` of the package's folder (the folder itself for ''), sorted; a folder not there yet lists empty. */
  async list(packageName: string, scope: FrameFileScope, dir: string): Promise<FramedWorkspaceFileEntry[]> {
    const query: Record<string, string> = { package: packageName, scope };
    if (dir !== '') {
      query.dir = dir;
    }
    const answer = await this.get<{ entries?: FramedWorkspaceFileEntry[] }>('list', query);
    return Array.isArray(answer.entries) ? answer.entries : [];
  }

  /** A file's bytes as `text` or `base64`, with its type. */
  read(packageName: string, scope: FrameFileScope, path: string, as: 'text' | 'base64'): Promise<{ type: string; text?: string; base64?: string }> {
    return this.get('read', { package: packageName, scope, path, as });
  }

  /** Replaces the whole file, or makes it. */
  async write(packageName: string, scope: FrameFileScope, path: string, content: { text: string } | { base64: string }): Promise<void> {
    await this.post('write', { package: packageName, scope, path, ...content });
  }

  async remove(packageName: string, scope: FrameFileScope, path: string): Promise<void> {
    await this.post('delete', { package: packageName, scope, path });
  }

  /** What a workspace of `packageName` is lent: these calls, with its package bound. */
  bind(packageName: string): FramedWorkspacePackageData {
    return {
      list: (scope, dir) => this.list(packageName, scope, dir),
      read: (scope, path, as) => this.read(packageName, scope, path, as),
      write: (scope, path, content) => this.write(packageName, scope, path, content),
      remove: (scope, path) => this.remove(packageName, scope, path),
    };
  }

  private get<T>(route: string, query: Record<string, string>): Promise<T> {
    return this.answer<T>(this.fetcher(`${PackageDataClient.BASE}/${route}?${new URLSearchParams(query)}`));
  }

  private post<T>(route: string, body: Record<string, unknown>): Promise<T> {
    return this.answer<T>(this.fetcher(`${PackageDataClient.BASE}/${route}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }));
  }

  /** The route's answer; a refusal as a {@link PackageDataRequestError} carrying the store's sentence and code. */
  private async answer<T>(pending: Promise<Response>): Promise<T> {
    const res = await pending;
    if (res.ok) {
      return (await res.json()) as T;
    }
    let message = `The package's files could not be reached (${res.status}).`;
    let code = 'failed';
    try {
      const body = await res.json();
      if (typeof body?.error === 'string' && body.error !== '') {
        message = body.error;
      }
      if (typeof body?.code === 'string') {
        code = body.code;
      }
    } catch {
      // No JSON: the status is all there is.
    }
    throw new PackageDataRequestError(res.status, code, message);
  }
}
