// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppPreferences, type PreferenceRecord } from '../../../server/src/project-store/app-preferences.ts';
import { MemoryTable } from '../../../server/tests/fixtures/memory-table.ts';
import { UsageCollector } from '../../usage/usage-collector.ts';
import { UsageNote } from '../../usage/usage-note.ts';
import { UsageReporter } from '../../usage/usage-reporter.ts';

const MINUTE = 60_000;

describe('the reporter of what the app is used for', () => {
  let preferences: AppPreferences;
  let sent: { event: string; [property: string]: unknown }[];

  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2027-01-10T10:00:00Z') });
    preferences = new AppPreferences(new MemoryTable<PreferenceRecord>());
    sent = [];
  });

  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  /** Into the list there is now: pages of the tests before go on, as none is ever closed. */
  const collector = (into = sent) => ({ take: (_visit: string, reports: any[]) => void into.push(...reports.map(({ event, properties }) => ({ event, ...properties }))) });
  const page = async (name: 'start' | 'editor' = 'editor') => {
    const usage = UsageReporter.start(name, preferences, collector())!;
    await usage.isNews();
    return usage;
  };
  const leave = async () => {
    window.dispatchEvent(new Event('pagehide'));
    await vi.advanceTimersByTimeAsync(0);
  };
  const events = () => sent.map(({ event }) => event);

  it('begins a visit once, whichever pages it goes over, and knows only that the browser was here before', async () => {
    await page('start');
    await vi.advanceTimersByTimeAsync(20_000);
    await page('editor');
    await vi.advanceTimersByTimeAsync(20_000);
    expect(events()).toEqual(['visit started']);
    expect(sent[0]).toMatchObject({ visit: 'first', away: null, last_tool: null });
  });

  it('gives each visit a number of its own, and says at the next how the last one ended', async () => {
    const usage = await page();
    usage.toolUsed('part:loft', 0, 2);
    usage.rendered(true);
    await vi.advanceTimersByTimeAsync(20_000);
    const first = await preferences.get('usage', (value): value is any => true);
    await vi.advanceTimersByTimeAsync(3 * 24 * 60 * MINUTE);
    sent = [];
    await page();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ event: 'visit started', visit: 'second', away: 'under a week', last_tool: 'part:loft', last_minutes: 0, last_broken: true });
    const second = await preferences.get('usage', (value): value is any => true);
    expect(second.visit).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(second.visit).not.toBe(first.visit);
  });

  it('counts the same tool again into one report, and tells one that came to nothing', async () => {
    const usage = await page();
    usage.toolUsed('sketch:line', 2, 0);
    usage.toolUsed('sketch:line', 3, 1);
    usage.acted('undo');
    usage.acted('undo');
    usage.toolUsed('part:shell', 0, 0);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(sent.slice(1)).toEqual([
      { event: 'tool used', tool: 'sketch:line', times: 5, refused: 1 },
      { event: 'action', action: 'undo', times: 2 },
      { event: 'tool dropped', tool: 'part:shell', refused: 0 },
    ]);
  });

  it('says how a page was left', async () => {
    const usage = await page();
    usage.opened('part:sweep');
    await vi.advanceTimersByTimeAsync(5 * MINUTE);
    await leave();
    expect(sent.at(-1)).toMatchObject({ event: 'page left', page: 'editor', minutes: 5, open_tool: 'part:sweep', broken: false });
  });

  it('takes work after a long pause for another visit', async () => {
    const usage = await page();
    usage.acted('undo');
    await vi.advanceTimersByTimeAsync(31 * MINUTE);
    usage.toolUsed('part:extrude', 1, 0);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(events()).toEqual(['visit started', 'action', 'visit started', 'tool used']);
  });

  it('reports no more than so much of one visit', async () => {
    const usage = await page();
    for (let round = 0; round < 400; round++) {
      usage.acted(round % 2 === 0 ? 'undo' : 'redo');
      if (round % 50 === 0) {
        await vi.advanceTimersByTimeAsync(20_000);
      }
    }
    await vi.advanceTimersByTimeAsync(20_000);
    expect(sent).toHaveLength(300);
  });

  it('is silent once it is switched off, in this visit and the next', async () => {
    const usage = await page();
    usage.acted('undo');
    usage.share(false);
    usage.acted('redo');
    await leave();
    const again = await page();
    expect(again.shares).toBe(false);
    again.toolUsed('part:extrude', 1, 0);
    await leave();
    await vi.advanceTimersByTimeAsync(20_000);
    // Said before it was switched off.
    expect(sent.map(({ event }) => event)).toEqual(['visit started']);
  });

  it('tells the user once, asks nothing, and says nothing of it to who switched it off', async () => {
    const note = () => document.querySelector('[data-usage-note]');
    await UsageNote.show(await page(), '/privacy/');
    expect(note()!.textContent).toContain('Your models are never part of it');
    expect(note()!.querySelectorAll('button')).toHaveLength(1);
    note()!.querySelector('button')!.click();
    expect(note()).toBeNull();
    await UsageNote.show(await page(), '/privacy/');
    expect(note()).toBeNull();
    preferences = new AppPreferences(new MemoryTable<PreferenceRecord>());
    const usage = await page();
    usage.share(false);
    await UsageNote.show(usage, '/privacy/');
    expect(note()).toBeNull();
  });
});

describe('the collector of the page', () => {
  const at = (address: string) => {
    document.head.innerHTML = `<meta name="fluidcad-usage" content="${address}">`;
    return UsageCollector.ofPage('0.4.0');
  };

  afterEach(() => {
    document.head.innerHTML = '';
    vi.unstubAllGlobals();
  });

  it('is there on the site itself alone, and for the tests', () => {
    expect(at('https://us.i.posthog.com')).toBeNull();
    expect(at('%USAGE_COLLECTOR%')).toBeNull();
    expect(at('http://localhost:4000')).not.toBeNull();
    vi.stubGlobal('location', { hostname: 'web.fluidcad.io' });
    expect(at('https://us.i.posthog.com')).not.toBeNull();
    vi.stubGlobal('location', { hostname: 'fluidcad-web.pages.dev' });
    expect(at('https://us.i.posthog.com')).toBeNull();
  });

  it('asks for no profile and no place, and sends no cookie and no address', () => {
    const fetch = vi.fn(async () => new Response());
    vi.stubGlobal('fetch', fetch);
    at('http://localhost:4000')!.take('a-visit', [{ event: 'action', timestamp: 'now', properties: { action: 'undo', times: 1 } }]);
    const [address, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(address).toBe('http://localhost:4000/batch/');
    expect(init).toMatchObject({ method: 'POST', keepalive: true, credentials: 'omit', referrerPolicy: 'no-referrer' });
    expect(JSON.parse(init.body as string).batch).toEqual([{
      event: 'action', timestamp: 'now',
      properties: { action: 'undo', times: 1, distinct_id: 'a-visit', $session_id: 'a-visit', version: '0.4.0', $process_person_profile: false, $geoip_disable: true },
    }]);
  });
});
