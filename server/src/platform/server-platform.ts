import type * as esbuild from 'esbuild';
import type { SceneHost } from '../host/scene-host.ts';

/** Where the user's preferences are kept: one text, whose content is `preferences.ts`'s affair. */
export interface PreferenceStore {
  /** The stored text. Throws when nothing was stored, or it cannot be read. */
  read(): string;
  /** {@link read}, for a caller that can wait. */
  readLater(): Promise<string>;
  write(text: string): Promise<void>;
}

/** What of esbuild the server uses, which `esbuild-wasm` has too. */
export type ModuleBundler = Pick<typeof esbuild, 'build'>;

/** A scene host over a project's files that a caller opened for itself, and closes. */
export type ProjectHost = SceneHost & { close(): Promise<void> };

/** The files the server lends the pages it serves, all of them text. */
export type PageAsset = 'bridge.js' | 'workspace-client.js' | 'workspace-kit.css';

/**
 * What the server asks of the machine it runs on beyond what the engine
 * does (`lib/platform`: the files, the fonts, the hashes). Like that one
 * there is one per process or worker, installed once and read through
 * {@link serverPlatform}. It needs nothing of the engine's, whose platform
 * takes the CLI's commands longer to load than they run.
 */
export interface ServerPlatform {
  /** An environment variable; undefined where there is no environment. */
  env(name: string): string | undefined;
  /**
   * The user's home directory, or null where there is none. Without one
   * nothing is kept for the user apart from the project and the
   * preferences: no package library and no data folder of the user's
   * (`FluidcadHome`).
   */
  homeDirectory(): string | null;
  /** Whether the user can run the CLI on the project; if not, what is said to them names what the page has instead. */
  hasCommandLine: boolean;
  /**
   * The folder that has the `data/` of the user's packages (`PackageData`),
   * where a host keeps that apart from a home directory it does not have.
   * Left out, it is the one of `FluidcadHome`.
   */
  userDataDirectory?(): string;
  preferences: PreferenceStore;
  /** The version of the engine that is running; `0.0.0` when its package does not say. */
  engineVersion: string;
  /** Where the JavaScript grammar of tree-sitter is, as `Language.load` takes it: a path, or a URL in a browser. */
  grammarLocation: string;
  /** The text of a file the engine ships for the pages it serves, or null in a build that lacks it. */
  pageAsset(name: PageAsset): string | null;
  /** Loads esbuild, at its first use rather than when the server starts; null where there is no bundler. */
  loadBundler: (() => Promise<ModuleBundler>) | null;
  /**
   * Makes a scene host for an engine beside the running one, or in a
   * process that runs none (`InProcessEngine`). With `linkEngine` false it
   * writes nothing to the project. Null where the running engine is the only
   * one there can be.
   */
  createProjectHost: ((options: { linkEngine?: boolean }) => Promise<ProjectHost>) | null;
}

let installed: ServerPlatform | null = null;

/** Makes `next` the platform the server reads from now on. */
export function installServerPlatform(next: ServerPlatform): void {
  installed = next;
}

/** Another place for the user's preferences, the rest of the platform as it is: for a host that has to read them first. */
export function installPreferences(preferences: PreferenceStore): void {
  installed = { ...current(), preferences };
}

function current(): ServerPlatform {
  if (!installed) {
    throw new Error('No server platform installed. Call installServerPlatform() before using the server.');
  }
  return installed;
}

/** The installed platform. Each member is looked up as it is read, so a module may import this before one is installed. */
export const serverPlatform: Readonly<ServerPlatform> = {
  env: (name) => current().env(name),
  homeDirectory: () => current().homeDirectory(),
  get hasCommandLine() {
    return current().hasCommandLine;
  },
  get userDataDirectory() {
    return current().userDataDirectory;
  },
  get preferences() {
    return current().preferences;
  },
  get engineVersion() {
    return current().engineVersion;
  },
  get grammarLocation() {
    return current().grammarLocation;
  },
  pageAsset: (name) => current().pageAsset(name),
  get loadBundler() {
    return current().loadBundler;
  },
  get createProjectHost() {
    return current().createProjectHost;
  },
};
