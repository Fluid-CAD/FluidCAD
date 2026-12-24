import { beforeEach, describe, expect, it } from 'vitest';
import { AppPreferences, type PreferenceRecord } from '../../../server/src/project-store/app-preferences.ts';
import { MemoryTable } from '../../../server/tests/fixtures/memory-table.ts';
import { EngineVersions } from '../engine-versions.ts';
import { UpgradeOffers } from '../upgrade-offers.ts';

describe('a newer version', () => {
  const versions = new EngineVersions(['0.3.0', '0.4.0']);
  let offers: UpgradeOffers;

  beforeEach(() => {
    offers = new UpgradeOffers(new AppPreferences(new MemoryTable<PreferenceRecord>()));
  });

  it('is offered to a project on an older one, and to no other', async () => {
    expect(await offers.for('lamp', '0.3.0', versions)).toBe('0.4.0');
    expect(await offers.for('lamp', '0.4.0', versions)).toBeNull();
    expect(await offers.for('lamp', null, versions)).toBeNull();
  });

  it('is not offered again once the user kept theirs, until there is a newer one yet', async () => {
    await offers.decline('lamp', '0.4.0');
    expect(await offers.for('lamp', '0.3.0', versions)).toBeNull();
    expect(await offers.for('desk', '0.3.0', versions)).toBe('0.4.0');
    expect(await offers.for('lamp', '0.3.0', new EngineVersions(['0.4.0', '0.4.1']))).toBe('0.4.1');
  });

  it('is never offered to a project the user wants to hear nothing for, as long as that is there', async () => {
    await offers.mute('lamp');
    expect(await offers.for('lamp', '0.3.0', new EngineVersions(['0.9.0']))).toBeNull();
    await offers.forget('lamp');
    expect(await offers.for('lamp', '0.3.0', versions)).toBe('0.4.0');
  });
});
