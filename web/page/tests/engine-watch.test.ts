// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EngineTransport } from '../../../ui/src/engine-transport/engine-transport';
import { toolIndex } from '../../../ui/src/ui/quick-find/tool-index';
import { EngineWatch } from '../../usage/engine-watch.ts';
import type { UsageReporter } from '../../usage/usage-reporter.ts';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('what the page asks of its engine', () => {
  let said: unknown[][];
  let answer: () => Promise<Response>;
  let transport: EngineTransport;
  let stream: EventTarget;
  const active = new Set<string>();
  let forget: (() => void)[];

  beforeEach(() => {
    vi.useFakeTimers();
    // Its own: the watches of the tests before go on, as no page is ever closed.
    const mine: unknown[][] = said = [];
    active.clear();
    stream = new EventTarget();
    answer = async () => json({ success: true });
    const usage = {
      toolUsed: (...args: unknown[]) => void mine.push(['tool', ...args]),
      acted: (action: string) => void mine.push(['action', action]),
      rendered: (isBroken: boolean) => void mine.push(['broken', isBroken]),
      opened: () => {},
    } as unknown as UsageReporter;
    transport = new EngineWatch(usage).over({ servesUrls: false, fetch: () => answer(), openStream: () => stream } as unknown as EngineTransport);
    forget = ['part:sketch', 'part:extrude', 'part:shell', 'sketch:line', 'sketch:guide', 'constraint:dimension', 'custom:secret'].map((id) =>
      toolIndex.register({ id, label: id, tip: id, bench: 'Part', iconSrc: '', isAvailable: () => true, isActive: () => active.has(id), run: () => {} } as Parameters<typeof toolIndex.register>[0]));
  });

  afterEach(() => {
    forget.forEach((drop) => drop());
    vi.useRealTimers();
  });

  /** The user clicks, and these tools are open then. */
  const now = async (...ids: string[]) => {
    active.clear();
    ids.forEach((id) => active.add(id));
    window.dispatchEvent(new Event('click'));
    await vi.advanceTimersByTimeAsync(300);
  };
  const post = (route: string, body: unknown = {}) => transport.fetch(`api/${route}`, { method: 'POST', body: JSON.stringify(body) });

  it('says of a tool, once it is closed, how often it was applied and refused', async () => {
    await now('part:extrude');
    answer = async () => json({ success: false, reason: 'secret' });
    await post('apply-feature', { feature: 'extrude' });
    answer = async () => json({ success: true });
    await post('apply-feature', { feature: 'extrude' });
    await now();
    expect(said).toEqual([['tool', 'part:extrude', 1, 1]]);
  });

  it('says of one that was closed with nothing made that there was no use', async () => {
    await now('part:shell');
    await post('apply-feature', { feature: 'shell', preview: true });
    await now('part:extrude');
    expect(said).toEqual([['tool', 'part:shell', 0, 0]]);
  });

  it('takes no sketch that was looked into for one that was dropped', async () => {
    await now('part:sketch');
    await now();
    expect(said).toEqual([]);
  });

  it('waits for an answer that comes after the dialog is closed', async () => {
    let reply!: (response: Response) => void;
    answer = () => new Promise((resolve) => { reply = resolve; });
    await now('part:extrude');
    void post('apply-feature', { feature: 'extrude' });
    await now();
    reply(json({ success: true }));
    await vi.advanceTimersByTimeAsync(3_000);
    expect(said).toEqual([['tool', 'part:extrude', 1, 0]]);
  });

  it('gives what is drawn to the drawing tool, and a dimension to the one tool for them', async () => {
    await now('sketch:line', 'sketch:guide');
    await post('sketch/insert-solved', { geometry: [{}], constraints: [] });
    await now('constraint:dimension');
    await post('sketch/add-constraint', { kind: 'radius' });
    await now();
    expect(said).toEqual(expect.arrayContaining([['tool', 'sketch:line', 1, 0], ['tool', 'sketch:guide', 1, 0], ['tool', 'constraint:dimension', 1, 0]]));
    expect(said).toHaveLength(3);
  });

  it('counts what needs no tool open, but not when it failed', async () => {
    await post('editor/undo');
    await post('assembly-mate', { create: { type: 'planar' } });
    answer = async () => json({ error: 'secret' }, 422);
    await post('editor/redo');
    await vi.advanceTimersByTimeAsync(0);
    expect(said).toEqual([['action', 'undo'], ['tool', 'assembly:planar', 1, 0]]);
  });

  it('gives the page its answers untouched', async () => {
    const reply = await post('apply-feature', { feature: 'extrude' });
    expect(await reply.json()).toEqual({ success: true });
    answer = async () => { throw new TypeError('The engine is gone'); };
    await expect(post('editor/undo')).rejects.toThrow('gone');
  });

  it('sees of a scene only whether it has errors', () => {
    transport.openStream();
    const scene = (rest: object) => stream.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ type: 'scene-rendered', ...rest }) }));
    scene({ result: [{ name: 'secret', hasError: false }] });
    scene({ result: [{ name: 'secret', hasError: true }] });
    scene({ result: [], compileError: { message: 'secret' } });
    stream.dispatchEvent(new MessageEvent('message', { data: '{"type":"other","hasError":true}' }));
    expect(said).toEqual([['broken', false], ['broken', true], ['broken', true]]);
  });
});
