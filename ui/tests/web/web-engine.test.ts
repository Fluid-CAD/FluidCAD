import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { engineTransport, setEngineTransport } from '../../src/engine-transport/engine-transport';
import { HttpEngineTransport } from '../../src/engine-transport/http-engine-transport';
import { WebEngine } from '../../src/web/web-engine';
import type { PageToWorker, ProjectContents, WorkerToPage } from '../../src/web/worker-messages';

/** The browser's workers, and the locks by which one is known to be alive. */
class FakeWorker extends EventTarget {
  static all: FakeWorker[] = [];
  static answers = (worker: FakeWorker) => {
    worker.say({ type: 'alive', lock: `lock-${FakeWorker.all.indexOf(worker)}` });
    worker.say({ type: 'answering' });
  };
  readonly heard: PageToWorker[] = [];
  terminated = false;

  constructor(readonly url: string) {
    super();
    FakeWorker.all.push(this);
  }

  postMessage(message: PageToWorker): void {
    this.heard.push(structuredClone({ ...message, port: undefined, hub: undefined }) as PageToWorker);
    if (message.type === 'start') {
      queueMicrotask(() => FakeWorker.answers(this));
    } else {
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
    return Object.fromEntries(Object.entries(project.files).map(([path, { content }]) => [path, String(content)]));
  }
}

const locks = new Map<string, () => void>();
const FILES: ProjectContents = { 'a.js': { content: 'a' }, 'b.js': { content: 'b' } };

describe('the engine of a page with no server', () => {
  let stopped: number;
  let engine: WebEngine;

  beforeEach(() => {
    FakeWorker.all = [];
    locks.clear();
    stopped = 0;
    vi.stubGlobal('Worker', FakeWorker);
    vi.stubGlobal('navigator', { locks: { request: async (name: string, had: () => void) => void locks.set(name, had) } });
    engine = new WebEngine({ url: 'engine.js', name: 'demo', files: FILES, hub: 'https://hub.example.com', onStopped: () => { stopped += 1; } });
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
    FakeWorker.all[0].say({ type: 'files', changed: { 'a.js': { content: 'changed' }, 'b.js': null, 'c.js': { content: 'c' } } });
    await engine.restart();
    const [first, second] = FakeWorker.all;
    expect(first.heard.map(({ type }) => type)).toEqual(['start', 'end']);
    expect(first.terminated).toBe(true);
    expect(second.files).toEqual({ 'a.js': 'changed', 'c.js': 'c' });
    expect(engineTransport()).not.toBe(before);
    expect(stopped).toBe(0);
  });

  it('is started again when the page asks the engine to', async () => {
    await engine.start();
    FakeWorker.all[0].say({ type: 'restart' });
    await vi.waitFor(() => expect(FakeWorker.all).toHaveLength(2));
    expect(FakeWorker.all[0].terminated).toBe(true);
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

  it('that a worker cannot run says why', async () => {
    const answers = FakeWorker.answers;
    FakeWorker.answers = (worker) => worker.say({ type: 'failed', error: 'no memory to share' });
    await expect(engine.start()).rejects.toThrow('no memory to share');
    expect(FakeWorker.all[0].terminated).toBe(true);
    FakeWorker.answers = answers;
  });
});
