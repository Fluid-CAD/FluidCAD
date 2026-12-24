// Builds FluidCAD as a folder any static server can serve, the engine and all:
//
//   npm run build:web                       into web/dist
//   npm run build:web -- --base=/app/       for a host that serves it there
//   npm run build:web -- --no-service-worker   takes the service worker away from who has it
//   npm run build:web -- --released=0.3.0,0.4.0   of these versions and this one, not of those that are here
//
//   web/dist/                the start page, `web/start`
//   web/dist/v<version>/     the editor and its engine, `web/page` and `web/worker`
//   web/dist/manifest.webmanifest   what it is installed as, `web/app`
//   web/dist/versions.json   which versions there are, for the editors to know
//   web/dist/service-worker.js   what has the site work without a network, `web/service-worker`
//   web/dist/_headers        what both have to be served with
//
// A project stays with the version it was made with, so the versions released
// before stay too: a `v<version>/` that is there already is left as it is, and
// the start page is built to know of it. Where the host has them, `--released`
// names them instead (`web/hosting/publish.ts` does). The files are the same
// whatever the path: only `_headers`, which names the paths in full, is
// written for `--base`. The script builds `lib` and `server` first: the engine
// and the editor's types are made of their output.

import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';
import { parseArgs } from 'util';
import { build, type Plugin } from 'vite';
import { EditorTypes } from '../scripts/build-editor-types.ts';
import { EngineBuild } from './engine-build.ts';
import { FrameBuild } from './frame-build.ts';
import { LicencesPage } from './licences/licences-page.ts';
import { PrivacyPage } from './licences/privacy-page.ts';
import { ThirdPartyPackages } from './licences/third-party.ts';
import { SiteHeaders } from './site-headers.ts';
import { ServiceWorkerBuild } from './service-worker-build.ts';
import { SERVICE_WORKER } from './service-worker/site-files.ts';
import { EngineVersions } from './start/engine-versions.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');

export class WebBuild {
  static readonly OUTPUT = path.join(import.meta.dirname, 'dist');

  /** What a browser needs to install the site as an app. */
  private static readonly APP = path.join(import.meta.dirname, 'app');

  /** @param released The versions the site has beside this one where it is served; null for those that are here. */
  static async run({ base, hasServiceWorker, released }: { base: string; hasServiceWorker: boolean; released: string[] | null }): Promise<void> {
    const site = WebBuild.OUTPUT;
    WebBuild.clear(site, EngineBuild.version);
    await WebBuild.writeEditor(path.join(site, EngineVersions.folderOf(EngineBuild.version)));
    const here = WebBuild.versionsIn(site);
    const versions = released === null ? here : [...new Set([...released, EngineBuild.version])];
    const packages = new ThirdPartyPackages();
    await build({
      ...WebBuild.noting(packages),
      configFile: path.join(REPO_ROOT, 'ui/vite.web-start.config.ts'),
      define: { FLUIDCAD_VERSIONS: JSON.stringify(versions) },
      build: { outDir: site, emptyOutDir: false },
    });
    const licensed = versions.map((version) => ({ version, folder: EngineVersions.folderOf(version) }))
      .filter(({ version, folder }) => !here.includes(version) || fs.existsSync(path.join(site, folder, LicencesPage.NAME)));
    LicencesPage.writeForSite(site, licensed, packages.all);
    PrivacyPage.write(site);
    fs.cpSync(WebBuild.APP, site, { recursive: true });
    fs.writeFileSync(path.join(site, EngineVersions.FILE), JSON.stringify({ versions }));
    const folders = here.map(EngineVersions.folderOf);
    await ServiceWorkerBuild.write(site, !hasServiceWorker);
    ServiceWorkerBuild.list(site, [SERVICE_WORKER, ...folders.map((folder) => `${folder}/`)]);
    const headers = folders.map((folder) => [folder, fs.readFileSync(path.join(site, folder, SiteHeaders.VERSION_FILE), 'utf8')]);
    fs.writeFileSync(path.join(site, SiteHeaders.FILE), SiteHeaders.file(base, Object.fromEntries(headers)));
  }

  private static async writeEditor(folder: string): Promise<void> {
    const { worker, bundled } = await EngineBuild.write(folder);
    const packages = new ThirdPartyPackages();
    bundled.forEach((file) => packages.add(file));
    await build({
      ...WebBuild.noting(packages),
      configFile: path.join(REPO_ROOT, 'ui/vite.web.config.ts'),
      define: { 'import.meta.env.ENGINE_WORKER': JSON.stringify(worker), 'import.meta.env.HUB_ORIGIN': JSON.stringify(SiteHeaders.HUB) },
      build: { outDir: folder, emptyOutDir: false },
    });
    EditorTypes.write(folder);
    await FrameBuild.write(folder);
    LicencesPage.writeForVersion(folder, EngineBuild.version, packages.all);
    ServiceWorkerBuild.list(folder, []);
    fs.writeFileSync(path.join(folder, SiteHeaders.VERSION_FILE), SiteHeaders.text(SiteHeaders.VERSION));
  }

  /** For a build of Vite's: has `packages` know every file that is in its bundles, those of the workers too. */
  private static noting(packages: ThirdPartyPackages): { plugins: Plugin[]; worker: { plugins(): Plugin[] } } {
    const plugin = (): Plugin => ({
      name: 'fluidcad-third-party',
      generateBundle(_options, bundle) {
        for (const chunk of Object.values(bundle)) {
          if (chunk.type === 'chunk') {
            Object.entries(chunk.modules).filter(([, { renderedLength }]) => renderedLength > 0).forEach(([id]) => packages.add(id));
          }
        }
        // A style sheet goes to a file of its own, and leaves nothing in the code.
        [...this.getModuleIds()].filter((id) => /\.css(\?|$)/.test(id)).forEach((id) => packages.addStyle(id.split('?')[0]));
      },
    });
    return { plugins: [plugin()], worker: { plugins: () => [plugin()] } };
  }

  /** Removes what this build makes anew, and nothing of the versions released before `version`. */
  static clear(site: string, version: string): void {
    fs.mkdirSync(site, { recursive: true });
    for (const name of fs.readdirSync(site)) {
      const other = EngineVersions.versionOf(name);
      if (other === null || other === version) {
        fs.rmSync(path.join(site, name), { recursive: true, force: true });
      }
    }
  }

  /** The versions that are whole in the site: one whose build was cut short has no headers yet. */
  static versionsIn(site: string): string[] {
    return fs.readdirSync(site)
      .filter((name) => fs.existsSync(path.join(site, name, SiteHeaders.VERSION_FILE)))
      .map(EngineVersions.versionOf)
      .filter((version) => version !== null);
  }

  /** The folder's files with their sizes, the largest first. */
  static files(): { path: string; bytes: number }[] {
    return fs.readdirSync(WebBuild.OUTPUT, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => path.join(entry.parentPath, entry.name))
      .map((file) => ({ path: path.relative(WebBuild.OUTPUT, file), bytes: fs.statSync(file).size }))
      .sort((a, b) => b.bytes - a.bytes);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({
    options: { base: { type: 'string', default: '/' }, 'service-worker': { type: 'boolean', default: true }, released: { type: 'string' } },
    allowNegative: true,
  });
  const released = values.released === undefined ? null : EngineVersions.named(values.released);
  await WebBuild.run({ base: values.base, hasServiceWorker: values['service-worker'], released });
  const { versions } = JSON.parse(fs.readFileSync(path.join(WebBuild.OUTPUT, EngineVersions.FILE), 'utf8')) as { versions: string[] };
  const files = WebBuild.files();
  const megabytes = (bytes: number) => `${(bytes / 1e6).toFixed(1)} MB`;
  console.log(`web/dist: ${files.length} files, ${megabytes(files.reduce((sum, { bytes }) => sum + bytes, 0))}; versions ${versions.join(', ')}`);
  files.slice(0, 8).forEach((file) => console.log(`  ${megabytes(file.bytes).padStart(8)}  ${file.path}`));
}
