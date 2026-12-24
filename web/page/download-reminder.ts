import type { AppPreferences } from '../../server/src/project-store/app-preferences.ts';
import type { KeepingState } from '../../ui/src/project/kept-project';

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
/** Work that is only in the browser is let be for this long. */
const PATIENCE_MS = 10 * MINUTE_MS;
const isTime = (value: unknown): value is number => typeof value === 'number';

/**
 * When to remind the user that a project is in this browser alone. Seldom:
 * once they worked on it for a while, and at most once a day, whatever the
 * project.
 */
export class DownloadReminder {
  /** Until it is known when the last one was, there is none. */
  private snoozedAt = Infinity;
  private workingSince: number | null = null;

  constructor(private readonly preferences: AppPreferences, private readonly now: () => number = Date.now) {}

  async begin(): Promise<void> {
    this.snoozedAt = await this.preferences.get('download-reminded-at', isTime) ?? 0;
  }

  isDue(copy: KeepingState['copy']): boolean {
    if (copy === null || !copy.hasUndownloadedWork) {
      this.workingSince = null;
      return false;
    }
    this.workingSince ??= this.now();
    const downloadedAt = copy.downloadedAt === null ? 0 : Date.parse(copy.downloadedAt);
    return this.now() - this.workingSince >= PATIENCE_MS
      && this.now() - downloadedAt >= DAY_MS
      && this.now() - this.snoozedAt >= DAY_MS;
  }

  /** The user saw it, and does not want to be told again for now. */
  snooze(): void {
    this.snoozedAt = this.now();
    void this.preferences.set('download-reminded-at', this.snoozedAt);
  }
}
