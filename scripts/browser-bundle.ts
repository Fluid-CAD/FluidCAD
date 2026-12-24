// Bundles the entries a browser runs, with no stand-in for a Node module.
// It sees what the import boundary cannot: a package whose browser build
// lacks something, and Node reached through a package.

import path from 'path';
import { fileURLToPath } from 'url';
import { build, type Message } from 'esbuild';
import { EngineBuild } from '../web/engine-build.ts';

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
    'server/src/project-store/project-drafts.ts',
    'server/src/project-store/project-store.ts',
    'server/src/project-store/project-thumbnails.ts',
    'server/src/project-store/stored-projects.ts',
    'web/frames/page-shell.ts',
    'web/page/project-session.ts',
    'web/start/web-start-host.ts',
    'web/worker/main.ts',
  ];

  /**
   * What keeps `entry` from bundling for a browser, a line each; empty when
   * nothing does. The bundle is made and thrown away.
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
        define: { FLUIDCAD_SITE: '{}' },
        plugins: [EngineBuild.browser],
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
