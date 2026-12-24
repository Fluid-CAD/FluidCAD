import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { build } from 'esbuild';
import { SERVICE_WORKER, SITE_FILES, type SiteFiles } from './service-worker/site-files.ts';

/** What the site needs to work without a network: the service worker, and lists of what a whole copy has. */
export class ServiceWorkerBuild {
  /** Writes the worker to the root of the site; with `isOff` the one that takes itself and its copies away. */
  static async write(site: string, isOff: boolean): Promise<void> {
    await build({
      entryPoints: [path.join(import.meta.dirname, 'service-worker', isOff ? 'off.ts' : 'main.ts')],
      outfile: path.join(site, SERVICE_WORKER),
      bundle: true,
      format: 'iife',
      platform: 'browser',
      target: 'es2022',
      minify: true,
      logLevel: 'warning',
    });
  }

  /**
   * Lists the files of `folder` in it, all but those in `without`: names, and folders with a slash at their end.
   */
  static list(folder: string, without: readonly string[]): void {
    const files: SiteFiles['files'] = {};
    const hash = crypto.createHash('sha256');
    const paths = fs.readdirSync(folder, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => path.relative(folder, path.join(entry.parentPath, entry.name)).replaceAll(path.sep, '/'))
      .filter((file) => file !== SITE_FILES && !without.some((name) => (name.endsWith('/') ? file.startsWith(name) : file === name)));
    for (const file of paths.sort()) {
      const content = fs.readFileSync(path.join(folder, file));
      hash.update(`${file}\0${content.length}\0`).update(content);
      files[file.replace(/(^|\/)index\.html$/, '$1')] = file.endsWith('.html') ? null : content.length;
    }
    fs.writeFileSync(path.join(folder, SITE_FILES), JSON.stringify({ build: hash.digest('hex').slice(0, 16), files } satisfies SiteFiles));
  }
}
