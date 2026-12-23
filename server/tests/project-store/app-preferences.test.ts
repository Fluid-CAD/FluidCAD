import { describe, expect, it } from 'vitest';
import { AppPreferences, type PreferenceRecord } from '../../src/project-store/app-preferences.ts';
import { MemoryTable } from '../fixtures/memory-table.ts';

const isText = (value: unknown): value is string => typeof value === 'string';

describe('the preferences of the app in a browser', () => {
  it('are kept by name, for every version of the app to read', async () => {
    const table = new MemoryTable<PreferenceRecord>();
    const preferences = new AppPreferences(table);
    expect(await preferences.get('theme', isText)).toBeNull();
    await preferences.set('theme', 'fluidcad-light');
    expect(await new AppPreferences(table).get('theme', isText)).toBe('fluidcad-light');
    expect(await table.all()).toEqual([{ id: 'theme', value: 'fluidcad-light' }]);

    await table.update('theme', () => ({ id: 'theme', value: { from: 'elsewhere' } }));
    expect(await preferences.get('theme', isText)).toBeNull();
  });

  it('remember the notices last dismissed', async () => {
    const preferences = new AppPreferences(new MemoryTable<PreferenceRecord>());
    for (let i = 0; i < 101; i++) {
      await preferences.dismissNotice(`n${i}`);
    }
    await preferences.dismissNotice('n50');
    const dismissed = await preferences.dismissedNotices();
    expect(dismissed.slice(0, 3)).toEqual(['n50', 'n100', 'n99']);
    expect(dismissed).toHaveLength(100);
  });

  it('are as if never set where the browser keeps nothing', async () => {
    const refuse = () => Promise.reject(new DOMException('no', 'InvalidStateError'));
    const preferences = new AppPreferences({ all: refuse, get: refuse, update: refuse });
    await preferences.set('theme', 'fluidcad-light');
    await preferences.dismissNotice('n');
    expect(await preferences.get('theme', isText)).toBeNull();
    expect(await preferences.dismissedNotices()).toEqual([]);
  });
});
