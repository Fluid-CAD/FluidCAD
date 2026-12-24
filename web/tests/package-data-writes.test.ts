import { describe, expect, it } from 'vitest';
import '../../lib/dist/index.js';
import type { RouteCall, RouteReply } from '../../server/src/http/dispatch.ts';
import { PackageDataWrites } from '../worker/package-data-writes.ts';

const REPLY: RouteReply = { status: 200, headers: {}, body: JSON.stringify({ path: 'jobs/1.json' }) };
const write = (scope: string): RouteCall => ({ method: 'POST', url: '/api/package-data/write', body: JSON.stringify({ package: '@acme/nest', scope, path: 'jobs/1.json', text: '1' }) });

describe('a request that changes a file of a package', () => {
  /** Answers `call` where the page says `why` of the project's file. */
  async function answer(call: RouteCall, { why = null as string | null, reply = REPLY } = {}) {
    const steps: string[] = [];
    const writes = new PackageDataWrites(
      { whyNotStored: async (path) => (steps.push(`stored ${path}?`), why) },
      { keep: async (run) => (steps.push('kept for the user'), run()) },
    );
    return { steps, reply: await writes.answer(call, async () => (steps.push('done'), reply)) };
  }

  it('is answered once the project has it, or as refused with the reason', async () => {
    const stored = await answer(write('project'));
    expect(stored).toEqual({ steps: ['done', 'stored data/@acme/nest/jobs/1.json?'], reply: REPLY });
    const { reply } = await answer(write('project'), { why: 'there is no room left. Free some disk space.' });
    expect(reply.status).toBe(507);
    expect(JSON.parse(reply.body as string).error).toBe('The change to “jobs/1.json” is not saved with the project yet: there is no room left. Free some disk space.');
  });

  it('is done in the turn of the user\'s files when it is one of those', async () => {
    expect((await answer({ ...write('user'), body: new TextEncoder().encode(write('user').body as string) })).steps).toEqual(['kept for the user', 'done']);
  });

  it('waits for nothing when it was refused, or is another request', async () => {
    const refused = { ...REPLY, status: 403 };
    expect(await answer(write('project'), { reply: refused })).toEqual({ steps: ['done'], reply: refused });
    for (const call of [{ method: 'GET', url: '/api/package-data/read?scope=user' }, { method: 'POST', url: '/api/files/write', body: '{"scope":"user"}' }, { ...write('user'), body: 'no json' }]) {
      expect((await answer(call)).steps).toEqual(['done']);
    }
  });
});
