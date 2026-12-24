// The server platform over Node. Every path to what the engine ships is taken
// from this module's own directory, two levels under `server/` both in
// `server/src/platform` (the --experimental-transform-types dev path) and in
// `server/dist/platform` (the packaged build).
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { PageAsset, PreferenceStore, ServerPlatform } from './server-platform.ts';

const PACKAGE_ROOT = path.resolve(import.meta.dirname, '../../..');

/** `preferences.json` in the operating system's configuration folder, looked up at every call. */
class PreferencesFile implements PreferenceStore {
  read(): string {
    return fs.readFileSync(PreferencesFile.path(), 'utf-8');
  }

  readLater(): Promise<string> {
    return fs.promises.readFile(PreferencesFile.path(), 'utf-8');
  }

  async write(text: string): Promise<void> {
    await fs.promises.mkdir(PreferencesFile.directory(), { recursive: true });
    await fs.promises.writeFile(PreferencesFile.path(), text, 'utf-8');
  }

  private static path(): string {
    return path.join(PreferencesFile.directory(), 'preferences.json');
  }

  private static directory(): string {
    if (process.platform === 'win32') {
      return path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'fluidcad');
    }
    if (process.platform === 'darwin') {
      return path.join(os.homedir(), 'Library', 'Application Support', 'fluidcad');
    }
    // Linux / other
    const xdg = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
    return path.join(xdg, 'fluidcad');
  }
}

/** What the engine's package holds, found from this module. */
class EnginePackage {
  private static readVersion: string | null = null;

  /** From its `package.json`, read once: a running engine's version does not change. */
  static version(): string {
    EnginePackage.readVersion ??= EnginePackage.versionOf(path.join(PACKAGE_ROOT, 'package.json'));
    return EnginePackage.readVersion;
  }

  /**
   * A page asset, from `server/dist/html-view/` in a build, where
   * `build:server` copies it, or from `server/src/html-view/` when the server
   * runs from source. A build that lacks the copy reads the source beside it.
   */
  static pageAsset(name: PageAsset): string | null {
    const candidates = [path.resolve(import.meta.dirname, '../html-view', name), path.join(PACKAGE_ROOT, 'server/src/html-view', name)];
    for (const candidate of candidates) {
      try {
        return fs.readFileSync(candidate, 'utf8');
      } catch {
        // The next place.
      }
    }
    return null;
  }

  private static versionOf(packageJson: string): string {
    try {
      const parsed = JSON.parse(fs.readFileSync(packageJson, 'utf8'));
      return typeof parsed?.version === 'string' ? parsed.version : '0.0.0';
    } catch {
      return '0.0.0';
    }
  }
}

export const nodeServerPlatform: ServerPlatform = {
  env: (name) => process.env[name],
  homeDirectory: () => os.homedir(),
  hasCommandLine: true,
  preferences: new PreferencesFile(),
  get engineVersion() {
    return EnginePackage.version();
  },
  // The JavaScript grammar is vendored in this package (`server/vendor/`)
  // rather than pulled from `tree-sitter-wasms`, which ships 50 MB of grammars
  // for every language to deliver the one file we load. This must not regress
  // to a lookup that depends on where npm hoisted a dependency: that is what
  // broke the earlier relative-path approach when fluidcad was installed from
  // npm.
  grammarLocation: path.join(PACKAGE_ROOT, 'server/vendor/tree-sitter-javascript.wasm'),
  pageAsset: (name) => EnginePackage.pageAsset(name),
  loadBundler: () => import('esbuild'),
  createProjectHost: async ({ linkEngine }) => {
    const { LocalSceneHost } = await import('../host/local-scene-host.ts');
    return new LocalSceneHost(undefined, { linkEngine });
  },
};
