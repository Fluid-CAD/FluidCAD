import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryFiles } from '../../../lib/dist/platform/memory-files.js';
import { engineTransport, setEngineTransport } from '../../../ui/src/engine-transport/engine-transport';
import { HttpEngineTransport } from '../../../ui/src/engine-transport/http-engine-transport';
import type { PageToWorker, WorkerToPage } from '../../worker/messages.ts';
import { ProjectMirror } from '../project-mirror.ts';
import { WebEngine } from '../web-engine.ts';

/** The browser's workers, and the locks by which one is known to be alive. */
class FakeWorker extends EventTarget {
  static all: FakeWorker[] = [];
  static answers = (worker: FakeWorker) => {
    worker.say({ type: 'alive', lock: `lock-${FakeWorker.all.indexOf(worker)}` });
    worker.say({ type: 'answering' });
  };
  readonly heard: PageToWorker[] = [];
  /** Its way to the page. */
  port: MessagePort;
  /** Its way to the hub. */
  hub: { origin: string; port: MessagePort };
  terminated = false;

  constructor(readonly url: string) {
    super();
    FakeWorker.all.push(this);
  }

  postMessage(message: PageToWorker): void {
    this.heard.push(structuredClone({ ...message, port: undefined, hub: undefined }) as PageToWorker);
    if (message.type === 'start') {
      this.port = message.port;
      this.hub = message.hub;
      queueMicrotask(() => FakeWorker.answers(this));
    } else if (message.type === 'end') {
      queueMicrotask(() => this.say({ type: 'ended' }));
    }
  }

  terminate(): void {
    this.terminated = true;
  }

  say(message: WorkerToPage): void {
    this.dispatchEvent(new MessageEvent('message', { data: message }));
  }

  /** The files it was started with, as text. */
  get files(): Record<string, string> {
    const { project } = this.heard[0] as PageToWorker & { type: 'start' };
    return Object.fromEntries(Object.entries(project.files).map(([path, { content }]) => [path, new TextDecoder().decode(content as Uint8Array)]));
  }
}

const locks = new Map<string, () => void>();

describe('the engine of a page with no server', () => {
  let stopped: number;
  let engine: WebEngine;
  let busy: (number | null)[];
  let held: boolean[];

  beforeEach(() => {
    FakeWorker.all = [];
    locks.clear();
    stopped = 0;
    busy = [];
    held = [];
    vi.stubGlobal('Worker', FakeWorker);
    vi.stubGlobal('navigator', { locks: { request: async (name: string, had: () => void) => void locks.set(name, had) } });
    const files = new MemoryFiles();
    files.load('/projects/demo/a.js', 'a');
    files.load('/projects/demo/b.js', 'b');
    engine = new WebEngine({ url: 'engine.js', project: new ProjectMirror(files, '/projects/demo'), hub: 'https://hub.example.com', events: { onStopped: () => { stopped += 1; }, onLoaded: () => {}, onBusy: (seconds) => busy.push(seconds), onHeld: (isHeld) => held.push(isHeld) } });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    setEngineTransport(new HttpEngineTransport());
  });

  it('is what the page reaches once it answers', async () => {
    await engine.start();
    expect(FakeWorker.all[0].files).toEqual({ 'a.js': 'a', 'b.js': 'b' });
    expect(engineTransport().servesUrls).toBe(false);
  });

  it('is started again over the files as the last one left them', async () => {
    await engine.start();
    const before = engineTransport();
    FakeWorker.all[0].say({ type: 'changes', heard: 0, changes: [
      { kind: 'write', path: '/projects/demo/a.js', bytes: new TextEncoder().encode('changed'), mtimeMs: 2 },
      { kind: 'move', from: '/projects/demo/b.js', to: '/projects/demo/c.js' },
    ] });
    await engine.restart();
    const [first, second] = FakeWorker.all;
    expect(first.heard.map(({ type }) => type)).toEqual(['start', 'end']);
    expect(first.terminated).toBe(true);
    expect(second.files).toEqual({ 'a.js': 'changed', 'c.js': 'b' });
    expect(engineTransport()).not.toBe(before);
    expect(stopped).toBe(0);
  });

  it('hears when what it did is stored', async () => {
    await engine.start();
    const [worker] = FakeWorker.all;
    worker.say({ type: 'is-stored', id: 7, path: 'a.js' });
    await vi.waitFor(() => expect(worker.heard.at(-1)).toMatchObject({ type: 'stored', id: 7, why: null }));
  });

  it('is started again when the page asks the engine to', async () => {
    await engine.start();
    FakeWorker.all[0].say({ type: 'restart' });
    await vi.waitFor(() => expect(FakeWorker.all).toHaveLength(2));
    expect(FakeWorker.all[0].terminated).toBe(true);
  });

  it('asks the hub by a way of its own, which ends with it', async () => {
    const fetched = vi.fn(async () => new Response('{}'));
    vi.stubGlobal('fetch', fetched);
    const ask = ({ hub }: FakeWorker) => hub.port.postMessage({ type: 'get', id: 1, url: `${hub.origin}/api/v1`, accept: '*/*' });
    await engine.start();
    await engine.restart();
    const [first, second] = FakeWorker.all;
    ask(first);
    ask(second);
    await vi.waitFor(() => expect(fetched).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fetched).toHaveBeenCalledTimes(1);
    locks.get('lock-1')!();
    ask(second);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fetched).toHaveBeenCalledTimes(1);
  });

  it('is known to be gone by its lock, and what was asked of it fails', async () => {
    await engine.start();
    const asked = engineTransport().fetch('api/health');
    locks.get('lock-0')!();
    await expect(asked).rejects.toThrow('The engine is gone');
    expect(stopped).toBe(1);
  });

  it('that was told to end is no engine that stopped', async () => {
    await engine.start();
    await engine.end();
    locks.get('lock-0')!();
    expect(stopped).toBe(0);
  });

  it('that is stopped is followed by one that is held, and what was only asked is asked of that one', async () => {
    await engine.start();
    const asked = engineTransport().fetch('api/files/tree');
    const saved = engineTransport().fetch('api/files/write', { method: 'POST', body: '{"path":"a.js","content":"mine"}' });
    const rendered = expect(engineTransport().fetch('api/render', { method: 'POST', body: '{}' })).rejects.toThrow('The engine is gone');
    await engine.stop();
    await rendered;
    const [first, second] = FakeWorker.all;
    expect([first, second].map(({ heard: [start] }) => (start as PageToWorker & { type: 'start' }).isHeld)).toEqual([false, true]);
    expect(held).toEqual([false, true]);
    const got: any[] = [];
    second.port.addEventListener('message', ({ data }) => {
      if (data.type === 'request') {
        got.push([data.method, data.url]);
        second.port.postMessage({ type: 'reply', id: data.id, status: 200, headers: {}, body: data.method });
      }
    });
    second.port.start();
    expect(await (await asked).text()).toBe('GET');
    expect(await (await saved).text()).toBe('POST');
    expect(got).toEqual([['GET', '/api/files/tree'], ['POST', '/api/files/write']]);
    engine.resume();
    expect(second.heard.at(-1)).toMatchObject({ type: 'resume' });
    second.say({ type: 'resumed' });
    expect(held.at(-1)).toBe(false);
  });

  it('ends for good, one that was just being started too', async () => {
    await engine.start();
    const another = engine.restart();
    await engine.end();
    await another;
    expect(FakeWorker.all.map(({ terminated }) => terminated)).toEqual([true, true]);
  });

  it('that a worker cannot run says why', async () => {
    const answers = FakeWorker.answers;
    FakeWorker.answers = (worker) => worker.say({ type: 'failed', error: 'no memory to share' });
    await expect(engine.start()).rejects.toThrow('no memory to share');
    expect(FakeWorker.all[0].terminated).toBe(true);
    FakeWorker.answers = answers;
  });
});
