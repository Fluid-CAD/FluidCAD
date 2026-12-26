import type { AppPreferences } from '../../server/src/project-store/app-preferences.ts';

/** Some browsers ask the user, who is not to be asked at every visit. */
const ASK_MS = 7 * 24 * 60 * 60 * 1000;
const isTime = (value: unknown): value is number => typeof value === 'number';

/** The browser's promise not to clear the projects away by itself, which it gives when asked, or does not. */
export class Persistence {
  private isSeenTo = false;

  constructor(private readonly browser: Pick<StorageManager, 'persist' | 'persisted'>, private readonly preferences: AppPreferences) {}

  /** Asks for it, now and then. The browser may ask the user, so nothing should wait for it. */
  async seeTo(): Promise<void> {
    if (this.isSeenTo) {
      return;
    }
    this.isSeenTo = true;
    const askedAt = await this.preferences.get('persistence-asked-at', isTime);
    if (await this.browser.persisted() || (askedAt !== null && Date.now() - askedAt < ASK_MS)) {
      return;
    }
    await this.browser.persist();
    await this.preferences.set('persistence-asked-at', Date.now());
  }

  /** Whether the browser was asked, and did not promise it. */
  async isRefused(): Promise<boolean> {
    return await this.preferences.get('persistence-asked-at', isTime) !== null && !await this.browser.persisted();
  }
}
