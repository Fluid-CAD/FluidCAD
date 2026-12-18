import { describe, expect, it } from 'vitest';
import { PackageDataClient, PackageDataRequestError } from '../src/workspace/package-data-client';

// The page's side of the package data store (WP D2): what a workspace granted
// `files` is lent, bound to its own package, calling the routes of WP D1.

/** A fetch that answers `answer` and records every call. */
function fetcher(answer: { status: number; body: unknown }) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetch = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return { ok: answer.status >= 200 && answer.status < 300, status: answer.status, json: async () => answer.body } as Response;
  }) as unknown as typeof globalThis.fetch;
  return { calls, fetch };
}

describe('PackageDataClient', () => {
  it('asks the routes with the package it was bound to, and answers what they answer', async () => {
    const { calls, fetch } = fetcher({ status: 200, body: { entries: [{ path: 'quotes', size: 0, mtimeMs: 1, dir: true }], type: 'application/json', text: '{}' } });
    const data = new PackageDataClient(fetch).bind('@acme/nest');
    expect(await data.list('project', '')).toEqual([{ path: 'quotes', size: 0, mtimeMs: 1, dir: true }]);
    await data.list('user', 'quotes');
    expect(await data.read('user', 'materials.json', 'text')).toMatchObject({ text: '{}' });
    await data.write('project', 'quotes/desk.json', { text: '{"total":42}' });
    await data.write('project', 'thumbs/desk.png', { base64: 'iVBORw0K' });
    await data.remove('project', 'quotes/old.json');
    expect(calls.map(({ url, init }) => [url, init?.method ?? 'GET', init?.body ? JSON.parse(String(init.body)) : null])).toEqual([
      ['api/package-data/list?package=%40acme%2Fnest&scope=project', 'GET', null],
      ['api/package-data/list?package=%40acme%2Fnest&scope=user&dir=quotes', 'GET', null],
      ['api/package-data/read?package=%40acme%2Fnest&scope=user&path=materials.json&as=text', 'GET', null],
      ['api/package-data/write', 'POST', { package: '@acme/nest', scope: 'project', path: 'quotes/desk.json', text: '{"total":42}' }],
      ['api/package-data/write', 'POST', { package: '@acme/nest', scope: 'project', path: 'thumbs/desk.png', base64: 'iVBORw0K' }],
      ['api/package-data/delete', 'POST', { package: '@acme/nest', scope: 'project', path: 'quotes/old.json' }],
    ]);
  });

  it('rejects a refusal with the store\'s sentence and code, and a refusal without them with the status', async () => {
    const refused = fetcher({ status: 413, body: { error: 'The package\'s folder would hold 64.1 MB; it can hold at most 64 MB.', code: 'full' } });
    const err = await new PackageDataClient(refused.fetch).write('@acme/nest', 'user', 'big.json', { text: '{}' }).catch(e => e);
    expect(err).toBeInstanceOf(PackageDataRequestError);
    expect(err).toMatchObject({ status: 413, code: 'full', message: 'The package\'s folder would hold 64.1 MB; it can hold at most 64 MB.' });
    const bare = fetcher({ status: 502, body: null });
    await expect(new PackageDataClient(bare.fetch).list('@acme/nest', 'user', '')).rejects.toMatchObject({
      status: 502, code: 'failed', message: 'The package\'s files could not be reached (502).',
    });
  });
});
