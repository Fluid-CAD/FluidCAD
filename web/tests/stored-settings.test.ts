import { describe, expect, it } from 'vitest';
import { AppPreferences, type PreferenceRecord } from '../../server/src/project-store/app-preferences.ts';
import { MemoryTable } from '../../server/tests/fixtures/memory-table.ts';
import { StoredSettings, type SettingsRecord } from '../worker/stored-settings.ts';

const isText = (value: unknown): value is string => typeof value === 'string';

describe('the editor\'s settings in a browser', () => {
  const browser = () => ({ settings: new MemoryTable<SettingsRecord>(), preferences: new MemoryTable<PreferenceRecord>() });
  const open = ({ settings, preferences }: ReturnType<typeof browser>) => StoredSettings.open(settings, new AppPreferences(preferences));

  it('are none at first, which the engine takes for the defaults', async () => {
    const settings = await open(browser());
    expect(() => settings.read()).toThrow();
    await expect(settings.readLater()).rejects.toThrow();
  });

  it('are there for the next engine, and the theme and unit for the start page', async () => {
    const shared = browser();
    await (await open(shared)).write(JSON.stringify({ theme: 'fluidcad-light', defaultProjectUnit: 'in', showGrid: false }));
    expect(JSON.parse((await open(shared)).read())).toEqual({ theme: 'fluidcad-light', defaultProjectUnit: 'in', showGrid: false });
    const app = new AppPreferences(shared.preferences);
    expect([await app.get('theme', isText), await app.get('new-project-unit', isText)]).toEqual(['fluidcad-light', 'in']);
  });

  it('follow what another tab, or the start page, changed', async () => {
    const shared = browser();
    const [one, other] = [await open(shared), await open(shared)];
    await one.write(JSON.stringify({ theme: 'fluidcad-dark', showGrid: false }));
    await new AppPreferences(shared.preferences).set('theme', 'fluidcad-light');
    expect(JSON.parse(await other.readLater())).toEqual({ theme: 'fluidcad-light', showGrid: false });
  });

  it.each(['settings', 'preferences'] as const)('never have another theme than the start page, though the page is left as the %s are written', async (cut) => {
    const shared = browser();
    const never = Object.assign(Object.create(shared[cut]), { update: () => new Promise<never>(() => {}) });
    void (await open({ ...shared, [cut]: never })).write('{"theme":"fluidcad-light"}');
    await new Promise((resolve) => setTimeout(resolve));
    const theme = await open(shared).then((settings) => JSON.parse(settings.read()).theme).catch((): null => null);
    expect(theme).toBe(await new AppPreferences(shared.preferences).get('theme', isText));
  });

  it('last as long as the engine where the browser keeps nothing', async () => {
    const refuse = async () => { throw new DOMException('no storage', 'InvalidStateError'); };
    const nothing = { all: refuse, get: refuse, update: refuse };
    const settings = await StoredSettings.open(nothing, new AppPreferences(nothing));
    await settings.write('{"showGrid":false}');
    expect(JSON.parse(await settings.readLater())).toEqual({ showGrid: false });
  });
});
