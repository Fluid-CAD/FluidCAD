import type { PreferenceStore } from '../../server/src/platform/server-platform.ts';
import { AppPreferences } from '../../server/src/project-store/app-preferences.ts';
import { IndexedDbTable, type RecordTable } from '../../server/src/project-store/record-table.ts';

/** The one record of the table: the text of the desktop's `~/.fluidcad/preferences.json`. */
export interface SettingsRecord {
  id: string;
  text: string;
}

const isText = (value: unknown): value is string => typeof value === 'string';

/**
 * The editor's settings, kept in the browser and shared by every project and
 * tab. The theme and the unit of new projects are also the start page's, which
 * has them among the {@link AppPreferences}. Where the browser keeps nothing,
 * they last as long as the engine.
 */
export class StoredSettings implements PreferenceStore {
  private static readonly ID = 'editor';
  private text: string | null = null;

  /** @param table Where they are kept; a parameter, as `app` is, for the tests. */
  constructor(
    private readonly table: RecordTable<SettingsRecord> = new IndexedDbTable('settings'),
    private readonly app: AppPreferences = new AppPreferences(),
  ) {}

  /** The settings, read once, so that {@link read} has them. */
  static async open(...stores: ConstructorParameters<typeof StoredSettings>): Promise<StoredSettings> {
    const settings = new StoredSettings(...stores);
    await settings.refresh();
    return settings;
  }

  read(): string {
    if (this.text === null) {
      throw new Error('No settings are stored.');
    }
    return this.text;
  }

  /** As they are now: another tab may have changed them. */
  async readLater(): Promise<string> {
    await this.refresh();
    return this.read();
  }

  async write(text: string): Promise<void> {
    this.text = text;
    // What the start page has too comes first, as it is what counts when the
    // page is left in the middle: the two never have different themes.
    const { theme, defaultProjectUnit } = JSON.parse(text);
    await this.app.set('theme', theme);
    await this.app.set('new-project-unit', defaultProjectUnit);
    await this.table.update(StoredSettings.ID, () => ({ id: StoredSettings.ID, text })).catch(() => {});
  }

  private async refresh(): Promise<void> {
    const [record, theme, defaultProjectUnit] = await Promise.all([
      this.table.get(StoredSettings.ID).catch((): null => null),
      this.app.get('theme', isText),
      this.app.get('new-project-unit', isText),
    ]);
    const settings = {
      ...JSON.parse(record?.text ?? this.text ?? '{}'),
      ...(theme === null ? {} : { theme }),
      ...(defaultProjectUnit === null ? {} : { defaultProjectUnit }),
    };
    if (Object.keys(settings).length > 0) {
      this.text = JSON.stringify(settings, null, 2);
    }
  }
}
