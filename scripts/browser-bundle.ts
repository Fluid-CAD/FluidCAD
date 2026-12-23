// Bundles the entries a browser runs, with no stand-in for a Node module.
// It sees what the import boundary cannot: a package whose browser build
// lacks something, and Node reached through a package.

import path from 'path';
import { fileURLToPath } from 'url';
import { build, type Message, type Plugin } from 'esbuild';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export class BrowserBundle {
  /** Every module of the repository that has to bundle for a browser. */
  static readonly ENTRIES = [
    'lib/browser/index.ts',
    'server/src/engine-app.ts',
    'server/src/host/browser-scene-host.ts',
    'server/src/message-port-connections.ts',
    'server/src/module-runner/module-runner.ts',
    'server/src/module-runner/project-resolver.ts',
    'server/src/project-store/folder-watcher.ts',
    'server/src/project-store/picked-folders.ts',
    'server/src/project-store/project-archive.ts',
    'server/src/project-store/project-store.ts',
    'server/src/project-store/stored-projects.ts',
    'web/start/web-start-host.ts',
  ];

  /**
   * The files a browser build puts its own in place of (`REPLACED` in
   * `import-boundary.ts`), each with the text it could put there. The
   * server reads the compiled library, so the library's is there twice.
   */
  private static readonly REPLACEMENTS: Record<string, string> = {
    'lib/platform/default.js': `import './browser.js';`,
    'lib/dist/platform/default.js': `import './browser.js';`,
    'server/src/platform/default.ts': `
      import { browserServerPlatform } from './browser.ts';
      import { installServerPlatform } from './server-platform.ts';
      installServerPlatform(browserServerPlatform({
        engineVersion: '0.0.0',
        grammarLocation: '/tree-sitter-javascript.wasm',
        pageAssets: { 'bridge.js': '', 'workspace-client.js': '', 'workspace-kit.css': '' },
      }));`,
    'server/src/packages/scratch-owner.ts': `
      export class ScratchOwner {
        static readonly PREFIX = '0-';
        static isRunning(): boolean { return false; }
      }`,
  };

  /**
   * What keeps `entry` from bundling for a browser, a line each; empty when
   * nothing does. The bundle is made and thrown away.
   *
   * Three imports stay as they are. A browser build gives `path` a POSIX one.
   * The kernel is served as its package ships it, never bundled: its threads
   * start from that same file, by its URL. And tree-sitter's one file for
   * every machine asks for `fs` once it has found itself in Node, which a
   * bundler cannot see it never does in a browser.
   */
  static async problemsOf(entry: string): Promise<string[]> {
    try {
      const { warnings } = await build({
        entryPoints: [path.join(REPO_ROOT, entry)],
        absWorkingDir: REPO_ROOT,
        bundle: true,
        write: false,
        format: 'esm',
        platform: 'browser',
        logLevel: 'silent',
        external: ['path', 'ocjs-fluidcad'],
        plugins: [BrowserBundle.browserBuild],
      });
      return warnings.map(BrowserBundle.describe);
    } catch (err) {
      const errors = (err as { errors?: Message[] }).errors;
      if (!errors) {
        throw err;
      }
      return errors.map(BrowserBundle.describe);
    }
  }

  private static readonly browserBuild: Plugin = {
    name: 'browser-build',
    setup({ onResolve, onLoad }) {
      onResolve({ filter: /\/(default|scratch-owner)\.(js|ts)$/ }, ({ path: specifier, resolveDir }) => {
        const file = path.resolve(resolveDir, specifier);
        return BrowserBundle.replacementOf(file) === undefined ? null : { path: file, namespace: 'replaced' };
      });
      onLoad({ filter: /.*/, namespace: 'replaced' }, ({ path: file }) =>
        ({ contents: BrowserBundle.replacementOf(file), resolveDir: path.dirname(file), loader: 'ts' }));
      onResolve({ filter: /^fs$/ }, ({ importer }) =>
        importer.endsWith(path.join('web-tree-sitter', 'tree-sitter.js')) ? { path: 'fs', external: true } : null);
    },
  };

  private static replacementOf(file: string): string | undefined {
    return BrowserBundle.REPLACEMENTS[path.relative(REPO_ROOT, file).replaceAll(path.sep, '/')];
  }

  private static describe({ text, location }: Message): string {
    return location ? `${location.file}:${location.line}: ${text}` : text;
  }
}
