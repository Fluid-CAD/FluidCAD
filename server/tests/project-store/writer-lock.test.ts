import { afterEach, describe, expect, it } from 'vitest';
import { ProjectInUseError, WriterLock, type WriterLockOptions, type WriterState } from '../../src/project-store/writer-lock.ts';

// Over Node's own Web Locks and broadcast channels, which it has from 24.5:
// each lock here is what one tab has.
describe.skipIf(!globalThis.navigator?.locks)('the right to write a project', () => {
  const tabs: WriterLock[] = [];
  let project = '';

  afterEach(() => {
    tabs.splice(0).forEach((tab) => tab.release());
  });

  async function tab(options: WriterLockOptions = {}): Promise<{ lock: WriterLock; states: WriterState[] }> {
    const states: WriterState[] = [];
    const lock = await WriterLock.request(project, { answerMs: 50, ...options, onState: (state) => states.push(state) });
    tabs.push(lock);
    return { lock, states };
  }

  it('is one tab\'s, and the next one\'s in turn when that goes', async () => {
    project = 'in turn';
    const [first, second, third] = [await tab(), await tab(), await tab()];
    expect([first, second, third].map(({ lock }) => lock.state)).toEqual(['writing', 'waiting', 'waiting']);

    first.lock.release();
    await expect.poll(() => second.lock.state).toBe('writing');
    expect(third.lock.state).toBe('waiting');
    second.lock.release();
    await expect.poll(() => third.lock.state).toBe('writing');
    expect(first.states).toEqual(['writing', 'released']);
    expect(second.states).toEqual(['waiting', 'writing', 'released']);
  });

  it('keeps projects apart', async () => {
    project = 'one';
    const one = await tab();
    project = 'another';
    expect([one.lock.state, (await tab()).lock.state]).toEqual(['writing', 'writing']);
  });

  it('goes to the tab that asks for it once the other has stored what it had, before any that waited longer', async () => {
    project = 'asked for';
    let stored = false;
    let yields = 0;
    const first = await tab({ onYield: async () => {
      yields++;
      await new Promise((resolve) => setTimeout(resolve, 150));
      stored = true;
    } });
    const [patient, asking] = [await tab(), await tab()];
    const taking = asking.lock.takeOver();
    void asking.lock.takeOver();
    expect(await taking).toBe(true);
    expect([stored, yields]).toEqual([true, 1]);
    expect([first, patient, asking].map(({ lock }) => lock.state)).toEqual(['yielded', 'waiting', 'writing']);

    asking.lock.release();
    await expect.poll(() => patient.lock.state).toBe('writing');
  });

  it('is given up also when what was left could not be stored', async () => {
    project = 'failing';
    const first = await tab({ onYield: () => Promise.reject(new Error('full')) });
    const second = await tab();
    expect(await second.lock.takeOver()).toBe(true);
    expect(first.lock.state).toBe('yielded');
  });

  it('is taken from a tab that does not answer, which is told', async () => {
    project = 'frozen';
    let yields = 0;
    const first = await tab({ onYield: async () => { yields++; } });
    // A frozen tab hears what was said on its channel only later.
    const { channel } = first.lock as unknown as { channel: BroadcastChannel };
    const { onmessage } = channel;
    const heard: MessageEvent[] = [];
    channel.onmessage = (event: MessageEvent) => heard.push(event);
    const second = await tab();
    expect(await second.lock.takeOver()).toBe(true);
    await expect.poll(() => first.lock.state).toBe('stolen');
    heard.forEach((event) => onmessage.call(channel, event));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(yields).toBe(0);
    expect(first.states).toEqual(['writing', 'stolen']);
    expect(second.lock.state).toBe('writing');
  });

  it('is asked for in passing by what needs the project closed', async () => {
    project = 'closed';
    expect(await WriterLock.whileFree(project, async () => 'done')).toBe('done');
    const { lock } = await tab();
    await expect(WriterLock.whileFree(project, async () => 'done')).rejects.toThrow(ProjectInUseError);
    lock.release();
    await expect.poll(() => WriterLock.whileFree(project, async () => 'done').catch(() => 'in use')).toBe('done');
  });
});
