import { describe, expect, it } from 'vitest';
import { AppPreferences, type PreferenceRecord } from '../../../server/src/project-store/app-preferences.ts';
import { MemoryTable } from '../../../server/tests/fixtures/memory-table.ts';
import { DownloadReminder } from '../download-reminder.ts';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

describe('the reminder to download a project', () => {
  it('comes after a while of work no file has, and at most once a day', async () => {
    let now = 100 * DAY;
    const table = new MemoryTable<PreferenceRecord>();
    const reminder = new DownloadReminder(new AppPreferences(table), () => now);
    const copy = { downloadedAt: null, hasUndownloadedWork: true };
    expect(reminder.isDue(copy)).toBe(false);
    await reminder.begin();
    expect(reminder.isDue(copy)).toBe(false);
    now += 11 * MINUTE;
    expect(reminder.isDue(copy)).toBe(true);
    reminder.snooze();
    await new Promise((resolve) => setTimeout(resolve));
    now += 23 * 60 * MINUTE;
    expect(reminder.isDue(copy)).toBe(false);
    // The same day, in another project.
    const other = new DownloadReminder(new AppPreferences(table), () => now);
    await other.begin();
    other.isDue(copy);
    now += 30 * MINUTE;
    expect(other.isDue(copy)).toBe(false);
    now += DAY;
    expect(other.isDue(copy)).toBe(true);
  });

  it('is not for a folder, for work that was downloaded, or for a file of today', async () => {
    let now = 100 * DAY;
    const reminder = new DownloadReminder(new AppPreferences(new MemoryTable<PreferenceRecord>()), () => now);
    await reminder.begin();
    const today = { downloadedAt: new Date(now).toISOString(), hasUndownloadedWork: true };
    for (const copy of [null, { ...today, hasUndownloadedWork: false }, today]) {
      reminder.isDue(copy);
      now += 20 * MINUTE;
      expect(reminder.isDue(copy)).toBe(false);
    }
  });
});
