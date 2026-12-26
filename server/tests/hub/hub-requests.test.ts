import { describe, expect, it } from 'vitest';
import { HubRequests } from '../../src/hub/hub-requests.ts';

// The hub's requests over something else than Node's `fetch`: a browser's
// page. What they are held to is told by hub-transport.test.ts.

describe('HubRequests', () => {
  it('go over what they are given, also those that may not wait long', async () => {
    const sent: RequestInit[] = [];
    const requests = new HubRequests({ fetch: async (_url, init) => { sent.push(init); return new Response('{}'); } });
    await requests.send('https://hub.example.com/api/v1');
    await requests.within(50).send('https://hub.example.com/api/v1', { headers: { accept: '*/*' } });
    expect(sent.map(({ method, headers }) => ({ method, headers }))).toEqual([
      { method: 'GET', headers: { accept: 'application/json' } },
      { method: 'GET', headers: { accept: '*/*' } },
    ]);
  });

  it('are asked again once when nothing came, then say why in the words of what carries them', async () => {
    let asked = 0;
    const requests = new HubRequests({ fetch: async () => { asked += 1; throw new Error('it does not answer'); }, retryDelayMs: 1 });
    await expect(requests.send('https://hub.example.com/api/v1')).rejects.toMatchObject({
      code: 'network', message: "Couldn't reach https://hub.example.com: it does not answer.",
    });
    expect(asked).toBe(2);
  });

  it('end what carries them when the time is up', async () => {
    const requests = new HubRequests({
      fetch: (_url, { signal }) => new Promise((_resolve, reject) => signal!.addEventListener('abort', () => reject(signal!.reason))),
    });
    await expect(requests.within(20).send('https://hub.example.com/x')).rejects.toMatchObject({
      code: 'timeout', message: "https://hub.example.com didn't answer within 20 ms.",
    });
  });
});
