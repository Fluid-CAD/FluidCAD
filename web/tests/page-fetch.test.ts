import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { HubLineToWorker, WorkerToHubLine } from '../worker/hub-messages.ts';
import { PageFetch } from '../worker/page-fetch.ts';

const URL = 'https://hub.example.com/api/v1/packages/@acme/kit/versions/1.0.0/archive';

describe('the worker\'s way to the hub', () => {
  let page: MessagePort;
  let heard: WorkerToHubLine[];
  let hub: PageFetch;

  beforeEach(() => {
    const { port1, port2 } = new MessageChannel();
    page = port1;
    heard = [];
    page.onmessage = ({ data }) => heard.push(data);
    hub = new PageFetch(port2);
  });

  afterEach(() => page.close());

  const say = (message: HubLineToWorker) => page.postMessage(message);
  const asked = async (count: number) => { await expect.poll(() => heard.length).toBe(count); };

  it('asks the page, and answers as fetch does while the body still comes', async () => {
    const answer = hub.fetch(URL, { headers: { accept: 'application/zip', authorization: 'Bearer x' } });
    await asked(1);
    // Nothing but what is read and how: whatever else was in the request stays here.
    expect(heard).toEqual([{ type: 'get', id: 1, url: URL, accept: 'application/zip' }]);
    say({ type: 'head', id: 1, status: 200, statusText: 'OK', headers: [['x-fluidcad-integrity', 'sha256-a']] });
    const response = await answer;
    expect([response.status, response.headers.get('x-fluidcad-integrity')]).toEqual([200, 'sha256-a']);
    say({ type: 'chunk', id: 1, bytes: new Uint8Array([1, 2]) });
    say({ type: 'chunk', id: 1, bytes: new Uint8Array([3]) });
    say({ type: 'end', id: 1 });
    expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([1, 2, 3]);
  });

  it('keeps answers apart, one without a body among them', async () => {
    const [one, two] = [hub.fetch(`${URL}?1`), hub.fetch(`${URL}?2`)];
    say({ type: 'head', id: 2, status: 204, statusText: '', headers: [] });
    say({ type: 'end', id: 2 });
    say({ type: 'head', id: 1, status: 404, statusText: '', headers: [] });
    say({ type: 'chunk', id: 1, bytes: new TextEncoder().encode('none') });
    say({ type: 'end', id: 1 });
    expect((await two).status).toBe(204);
    expect(await (await one).text()).toBe('none');
  });

  it('fails with the page\'s reason, before the answer or in the middle of it', async () => {
    const none = hub.fetch(URL);
    say({ type: 'failed', id: 1, reason: 'it does not answer' });
    await expect(none).rejects.toThrow('it does not answer');
    const some = hub.fetch(URL);
    say({ type: 'head', id: 2, status: 200, statusText: '', headers: [] });
    say({ type: 'chunk', id: 2, bytes: new Uint8Array(1) });
    const { body } = await some;
    say({ type: 'failed', id: 2, reason: 'the connection was lost' });
    await expect(new Response(body).arrayBuffer()).rejects.toThrow('the connection was lost');
  });

  it('tells the page when nobody waits any more', async () => {
    const giveUp = new AbortController();
    const waiting = hub.fetch(URL, { signal: giveUp.signal });
    giveUp.abort(new Error('enough'));
    await expect(waiting).rejects.toThrow('enough');
    const read = hub.fetch(URL);
    say({ type: 'head', id: 2, status: 200, statusText: '', headers: [] });
    await (await read).body!.cancel();
    await asked(4);
    expect(heard.filter(({ type }) => type === 'abort')).toEqual([{ type: 'abort', id: 1 }, { type: 'abort', id: 2 }]);
    await expect(hub.fetch(URL, { signal: giveUp.signal })).rejects.toThrow('enough');
  });

  it('only reads', async () => {
    await expect(hub.fetch(URL, { method: 'PUT' })).rejects.toThrow('only reads');
    await expect(hub.fetch(URL, { method: 'POST', body: '{}' })).rejects.toThrow('only reads');
  });
});
