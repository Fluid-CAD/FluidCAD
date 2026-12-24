import { describe, expect, it, vi } from 'vitest';
import { EngineVersions } from '../engine-versions.ts';

describe('the version a project opens with', () => {
  const versions = new EngineVersions(['0.10.0', '0.3.0', '0.4.1']);

  it('is the one it is pinned to, and the newest without a pin', () => {
    expect(versions.latest).toBe('0.10.0');
    expect(versions.route('0.4.1')).toEqual({ kind: 'open', version: '0.4.1' });
    expect(versions.route(null)).toEqual({ kind: 'open', version: '0.10.0' });
  });

  it('is only ever the nearest newer one when its own is not published, and none when it is newer than all', () => {
    expect(versions.route('0.0.41')).toEqual({ kind: 'move', version: '0.3.0' });
    expect(versions.route('0.4.0')).toEqual({ kind: 'move', version: '0.4.1' });
    expect(versions.route('0.10.1')).toEqual({ kind: 'too-new' });
    expect(versions.route('newest')).toEqual({ kind: 'move', version: '0.10.0' });
  });

  it('has a newer one to move to unless it is the newest, or not a version at all', () => {
    expect(versions.upgradeFor('0.4.1')).toBe('0.10.0');
    expect(versions.upgradeFor('0.0.41')).toBe('0.10.0');
    expect(['0.10.0', '0.11.0', 'newest', null].map((pin) => versions.upgradeFor(pin))).toEqual([null, null, null, null]);
    expect(versions.all).toEqual(['0.10.0', '0.4.1', '0.3.0']);
  });

  it('is among those the site says it has, if that can be read', async () => {
    const at = (answer: () => Response) => {
      vi.stubGlobal('fetch', async () => answer());
      return EngineVersions.at('https://app.example.com/');
    };
    expect((await at(() => Response.json({ versions: ['0.4.1', 'x', 3, '0.3.0'], more: 1 })))!.all).toEqual(['0.4.1', '0.3.0']);
    expect(await at(() => Response.json({ versions: [] }))).toBeNull();
    expect(await at(() => new Response('<html>'))).toBeNull();
    expect(await at(() => { throw new TypeError('Failed to fetch'); })).toBeNull();
    vi.unstubAllGlobals();
  });

  it('is named to a command in a list, which has nothing else in it', () => {
    expect(EngineVersions.named('0.3.0, 0.10.0-beta.1')).toEqual(['0.3.0', '0.10.0-beta.1']);
    expect(EngineVersions.named('')).toEqual([]);
    expect(() => EngineVersions.named('0.3.0,v0.4.0')).toThrow('"v0.4.0" is no version.');
  });

  it('has an address of its own', () => {
    expect(EngineVersions.addressOf('0.3.0', 'a-b')).toBe('v0.3.0/?project=a-b');
  });
});
