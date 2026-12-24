// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppPreferences, type PreferenceRecord } from '../../../server/src/project-store/app-preferences.ts';
import { MemoryTable } from '../../../server/tests/fixtures/memory-table.ts';
import { ProjectVersion } from '../project-version.ts';

const ROOT = 'https://app.example.com/';

describe('the version of an open project', () => {
  let published: string[] | null;
  let pin: string | null;
  let moved: string[];
  let went: string[];
  let version: ProjectVersion;
  let container: HTMLElement;

  beforeEach(() => {
    published = ['0.3.0', '0.4.0'];
    pin = '0.3.0';
    moved = [];
    went = [];
    container = document.body.appendChild(document.createElement('div'));
    vi.stubGlobal('fetch', async () => {
      if (published === null) {
        throw new TypeError('Failed to fetch');
      }
      return Response.json({ versions: published });
    });
    version = new ProjectVersion({
      session: { id: 'lamp', pin: async () => pin, moveTo: async (to) => { moved.push(to); pin = to; } },
      own: '0.3.0',
      root: ROOT,
      preferences: new AppPreferences(new MemoryTable<PreferenceRecord>()),
    });
  });

  afterEach(() => {
    container.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const card = () => container.querySelector<HTMLElement>('#fluidcad-upgrade-offer:not(.hidden)');
  const click = (label: string) => [...card()!.querySelectorAll('button')].find((button) => button.textContent.trim() === label)!.click();
  const watch = async () => {
    version.watch(container, (address) => went.push(address));
    await vi.waitFor(() => expect(card()).not.toBeNull());
  };

  it('is this page\'s for its own pin and for none, whether the site answers or not', async () => {
    published = null;
    expect(await version.answer()).toEqual({ kind: 'here' });
    pin = null;
    expect(await version.answer()).toEqual({ kind: 'here' });
  });

  it('is elsewhere on the site, a newer one the user may move to, too new, or not known', async () => {
    pin = '0.4.0';
    expect(await version.answer()).toEqual({ kind: 'elsewhere', address: `${ROOT}v0.4.0/?project=lamp` });
    pin = '0.1.0';
    expect(await version.answer()).toEqual({ kind: 'move', pin: '0.1.0', version: '0.3.0' });
    pin = '0.5.0';
    expect(await version.answer()).toEqual({ kind: 'too-new', pin: '0.5.0', latest: '0.4.0' });
    published = null;
    expect(await version.answer()).toEqual({ kind: 'unknown', pin: '0.5.0' });
    expect(moved).toEqual([]);
  });

  it('is left for a newer one when the user takes the offer', async () => {
    await watch();
    expect(card()!.textContent).toContain('FluidCAD 0.4.0 is available');
    expect(moved).toEqual([]);
    click('Upgrade to 0.4.0');
    await vi.waitFor(() => expect(went).toEqual([`${ROOT}v0.4.0/?project=lamp`]));
    expect(moved).toEqual(['0.4.0']);
  });

  it('stays, without another word, when the user keeps it; a release is seen when they come back an hour later', async () => {
    await watch();
    vi.useFakeTimers({ toFake: ['Date'] });
    click('Keep 0.3.0');
    expect(card()).toBeNull();
    published = ['0.3.0', '0.4.0', '0.5.0'];
    window.dispatchEvent(new Event('focus'));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(card()).toBeNull();
    vi.setSystemTime(Date.now() + 61 * 60 * 1000);
    window.dispatchEvent(new Event('focus'));
    await vi.waitFor(() => expect(card()!.textContent).toContain('FluidCAD 0.5.0 is available'));
    expect(moved).toEqual([]);
  });
});
