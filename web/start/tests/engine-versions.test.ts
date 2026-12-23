import { describe, expect, it } from 'vitest';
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

  it('has an address of its own', () => {
    expect(EngineVersions.addressOf('0.3.0', 'a-b')).toBe('v0.3.0/?project=a-b');
  });
});
