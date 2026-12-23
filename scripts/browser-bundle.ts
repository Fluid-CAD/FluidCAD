// Bundles the entries a browser runs, with no stand-in for anything Node has.
// It sees what the import boundary cannot: a package whose browser build
// lacks something, and Node reached through a package.

import path from 'path';
import { fileURLToPath } from 'url';
import { build, type Message } from 'esbuild';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export class BrowserBundle {
  /** Every module of the repository that has to bundle for a browser. */
  static readonly ENTRIES = [
    'lib/platform/browser.ts',
  ];

  /**
   * What keeps `entry` from bundling for a browser, a line each; empty when
   * nothing does. The bundle is made and thrown away.
   *
   * `path` stays an import: a browser build gives it a POSIX one.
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
        external: ['path'],
        plugins: [{
          name: 'browser-platform',
          setup({ onResolve }) {
            onResolve({ filter: /\/default\.js$/ }, ({ path: specifier, resolveDir }) =>
              path.resolve(resolveDir, specifier) === path.join(REPO_ROOT, 'lib/platform/default.js')
                ? { path: path.join(REPO_ROOT, 'lib/platform/browser.ts') }
                : null);
          },
        }],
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

  private static describe({ text, location }: Message): string {
    return location ? `${location.file}:${location.line}: ${text}` : text;
  }
}
