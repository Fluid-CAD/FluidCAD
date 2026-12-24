import { IndexedDbTable, type RecordTable } from './record-table.ts';

/**
 * What the user set for the app, whatever the project. Every version of the
 * app at this address reads and writes the same ones, older ones too: a name
 * and the form of its value never change, and a new meaning gets a new name.
 */
export interface AppPreferenceValues {
  /** The name of the theme. */
  'theme': string;
  /** The length unit new projects are made in; without one, millimetres. */
  'new-project-unit': string;
  /** The ids of the notices the user dismissed, the last one first. */
  'dismissed-notices': string[];
  /** When the browser was last asked to keep the app's data for good, in milliseconds since the epoch. */
  'persistence-asked-at': number;
  /** When the user last put off downloading a project, in milliseconds since the epoch. */
  'download-reminded-at': number;
  /** The version each project was last seen pinned to, by its id. */
  'project-pins': Record<string, string>;
  /** The user's copy of each sample, the project's id by the sample's. */
  'sample-projects': Record<string, string>;
  /** Whether the user was told that the app counts what it is used for. */
  'usage-told': boolean;
  /** Whether the user switched that off. */
  'usage-off': boolean;
  /** What is remembered of the last visit for it. */
  'usage': UsageNotes;
  /** What the user said to a newer version, by the project's id: `declined` is the newest they kept their own over, `muted` that they want to hear of none. */
  'upgrade-choices': Record<string, { declined?: string; muted?: boolean }>;
}

/** One visit, as `web/usage` remembers it until the next. */
export interface UsageNotes {
  /** Its number, which no other visit has. */
  visit: string;
  startedAt: number;
  lastAt: number;
  /** How many there were, with this one. */
  visits: number;
  /** The name of the tool used last. */
  lastTool: string | null;
  /** Whether the model on screen had errors. */
  broken: boolean;
  /** How much was reported of it. */
  reports: number;
}

/** One preference as it is kept. */
export interface PreferenceRecord {
  id: string;
  value: unknown;
}

/**
 * The user's preferences, in the browser. No page fails for want of them:
 * where the browser keeps nothing, they are as if never set.
 */
export class AppPreferences {
  /** How many dismissed notices are remembered. */
  private static readonly MAX_DISMISSED = 100;

  /** @param table Where they are kept; a parameter for the tests. */
  constructor(private readonly table: RecordTable<PreferenceRecord> = new IndexedDbTable('preferences')) {}

  /** The value, or null when there is none, or one of another form than `isValid` knows. */
  async get<K extends keyof AppPreferenceValues>(name: K, isValid: (value: unknown) => value is AppPreferenceValues[K]): Promise<AppPreferenceValues[K] | null> {
    try {
      const value = (await this.table.get(name))?.value;
      return isValid(value) ? value : null;
    } catch {
      return null;
    }
  }

  async set<K extends keyof AppPreferenceValues>(name: K, value: AppPreferenceValues[K]): Promise<void> {
    await this.change(name, () => value);
  }

  async dismissedNotices(): Promise<string[]> {
    return await this.get('dismissed-notices', AppPreferences.isNames) ?? [];
  }

  async dismissNotice(id: string): Promise<void> {
    await this.change('dismissed-notices', (value) =>
      [id, ...(AppPreferences.isNames(value) ? value : []).filter((known) => known !== id)].slice(0, AppPreferences.MAX_DISMISSED));
  }

  private async change(name: keyof AppPreferenceValues, change: (value: unknown) => unknown): Promise<void> {
    try {
      await this.table.update(name, (record) => ({ id: name, value: change(record?.value) }));
    } catch {
      // As documented: not kept.
    }
  }

  private static isNames(value: unknown): value is string[] {
    return Array.isArray(value) && value.every((name) => typeof name === 'string');
  }
}
