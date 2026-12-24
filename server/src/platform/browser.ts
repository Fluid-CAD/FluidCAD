import type { ModuleBundler, PageAsset, PreferenceStore, ServerPlatform } from './server-platform.ts';

/** Preferences held in memory: a host that keeps them hands in the stored text, and stores what is written. */
export class MemoryPreferences implements PreferenceStore {
  constructor(
    private text: string | null = null,
    private readonly store: (text: string) => Promise<void> = async () => {},
  ) {}

  read(): string {
    if (this.text === null) {
      throw new Error('No preferences are stored.');
    }
    return this.text;
  }

  async readLater(): Promise<string> {
    return this.read();
  }

  async write(text: string): Promise<void> {
    await this.store(text);
    this.text = text;
  }
}

/** What a browser build ships of the engine, which no machine can answer for it. */
export type BrowserServerBuild = Pick<ServerPlatform, 'engineVersion' | 'grammarLocation'> & {
  pageAssets: Readonly<Record<PageAsset, string>>;
  /** In memory for the session when left out. */
  preferences?: PreferenceStore;
  loadBundler?: () => Promise<ModuleBundler>;
};

/** The server platform of a browser: no environment, no home directory, and what `build` ships. */
export function browserServerPlatform(build: BrowserServerBuild): ServerPlatform {
  return {
    env: () => undefined,
    homeDirectory: () => null,
    hasCommandLine: false,
    preferences: build.preferences ?? new MemoryPreferences(),
    engineVersion: build.engineVersion,
    grammarLocation: build.grammarLocation,
    pageAsset: (name) => build.pageAssets[name],
    loadBundler: build.loadBundler ?? null,
    createProjectHost: null,
  };
}
