import path from 'path';
import { platform } from '../../../lib/dist/platform/index.js';
import { Router, type RouteResponse } from '../http/router.ts';
import { ImageAssets } from '../files/image-assets.ts';
import { isWithin } from '../files/is-within.ts';
import { statOf } from '../files/stat-of.ts';
import { loadPreferences } from '../preferences.ts';
import { PackageArchive, PackageArchiveError } from '../packages/package-archive.ts';
import { PackageInstallError, PackageInstaller } from '../packages/package-installer.ts';
import { LibraryMove } from '../packages/library-move.ts';
import { PackageLayout } from '../packages/package-manifest.ts';
import { PackageManifests } from '../packages/package-manifests.ts';
import { PackageName } from '../packages/package-name.ts';
import { PackagePinError, PackagePins } from '../packages/package-pins.ts';
import { PackageRoots, type PackageTarget } from '../packages/package-roots.ts';
import { ProjectPackages } from '../packages/project-packages.ts';
import { PackageTypeLibs } from '../packages/package-type-libs.ts';
import { Semver } from '../packages/semver.ts';
import type { HubReleases } from '../hub/hub-releases.ts';

export type PackagesRouterOptions = {
  /** The open project; empty when the server runs without one (no project target, no pins). */
  projectPath: string;
  /**
   * The hub's releases of the pinned packages (hub-plan H10, feeding P10),
   * counted in `GET /api/packages`' `updates`; without it only the library
   * is (the tests that never reach a hub).
   */
  releases?: HubReleases;
  /**
   * A package was installed, copied or removed, or a pin written: what the
   * server derives from the installed packages follows (the packages'
   * kinds of document).
   */
  onChanged?(): void;
};

/**
 * The package routes (research §3), for the engine page's Packages dialog
 * and Settings → Packages. Packages install only from the hub (HD31): no
 * route takes an archive from the page. The hub download inspects the
 * archive inside the engine (`PackageArchive.inspect`), and the token it
 * answers is what `install`, `discard` and `inspected-icon` take: H10's
 * `POST /api/hub/inspect` (`routes/hub.ts`) hands it to the page.
 *
 * - `POST /api/packages/install { token, target, replace?, pin?, upgrade? }`:
 *   renames an inspected archive into the user library or the project copy
 *   under its manifest's name, and pins it into the open project when the
 *   target is `project` or `pin` is true; `upgrade` lets that pin move up
 *   from an older version (the Hub panel's "Upgrade to X", H11).
 * - `GET /api/packages/inspected-icon?token=&id=`: a feature's icon from an
 *   inspected archive, for the consent dialog; `POST /api/packages/discard
 *   { token }` drops an inspection the user declined.
 * - `GET /api/packages`: both roots and the project's pins, each with where
 *   it is installed (`availability`), and each pin's newer version from the
 *   library or the hub (`updates`, `updatesFrom`), and what the hub's owner
 *   said about a pin (`hubMarks`: a deprecated package; H12).
 * - `POST /api/packages/copy { name, version, to }`: Copy into project
 *   (`to: 'project'`) and Add to my library (`to: 'library'`).
 * - `DELETE /api/packages/@scope/name/<version>?target=library|project`
 *   (the version may be left out when only one is installed).
 * - `GET /api/packages/types`: the pinned packages' sources, for the
 *   in-page editor's language service (`PackageTypeLibs`).
 * - `GET /api/packages/file/@scope/name/<version>/<path…>`: a text file of
 *   an installed package (the project copy first, then the library), for an
 *   agent reading its docs, README or sources through the MCP tool
 *   `read_package_file`: the library lies outside the project its file
 *   tools read. Answers `{ name, version, path, target, content }`. Only a
 *   file the package's manifest lists (or `manifest.json`), of at most
 *   {@link MAX_PACKAGE_FILE_BYTES}, that is text: 404 `not-installed` or
 *   `not-found`, 413 `too-large`, 415 `not-text`.
 * - `POST /api/packages/library-offer`: copy what the folder the library was
 *   in before the last Settings change holds into the library;
 *   `DELETE /api/packages/library-offer` declines that (`GET` shows the offer
 *   as `libraryOffer`).
 *
 * A refusal is a 4xx whose `error` is the sentence the CLI prints, with its
 * `code`; a pin that would change is a 409 and leaves everything as it was.
 */
/** The largest file `GET /api/packages/file/…` answers. */
export const MAX_PACKAGE_FILE_BYTES = 512 * 1024;

export function createPackagesRouter(options: PackagesRouterOptions): Router {
  const router = new Router();
  const project = options.projectPath || null;

  router.post('/packages/install', async (req, res) => {
    const { token, target, replace, pin, upgrade } = req.body ?? {};
    if (typeof token !== 'string' || !PackageRoots.isTarget(target)) {
      res.status(400).json({ error: 'Expected { token, target: "library" | "project" }.' });
      return;
    }
    if (target === 'project' && !project) {
      res.status(400).json({ error: 'There is no open project to install into.' });
      return;
    }
    try {
      res.json(await ProjectPackages.installInspected({ token, target, project, replace: replace === true, pin: pin === true, upgrade: upgrade === true }));
      options.onChanged?.();
    } catch (err) {
      PackageRefusal.send(res, err);
    }
  });

  router.post('/packages/discard', (req, res) => {
    const { token } = req.body ?? {};
    if (typeof token !== 'string') {
      res.status(400).json({ error: 'Expected { token }.' });
      return;
    }
    PackageArchive.discard(token);
    res.json({ success: true });
  });

  router.get('/packages/inspected-icon', async (req, res) => {
    const { token, id } = req.query;
    if (typeof token !== 'string' || typeof id !== 'string') {
      res.status(400).json({ error: 'Expected ?token=&id=.' });
      return;
    }
    const icon = PackageArchive.iconOf(token, id);
    if ('error' in icon) {
      res.status(icon.status).json({ error: icon.error });
      return;
    }
    // The feature asset route's headers: an SVG served alone stays inert.
    await ImageAssets.send(res, icon.file, `${id}'s icon is not an image.`);
  });

  router.get('/packages', async (_req, res) => {
    try {
      // `problems`: the pins installed in neither root, structured for an
      // Install action (empty without a project). `libraryOffer`: what the
      // folder the library just left still holds.
      let overview = ProjectPackages.overview(project);
      if (options.releases && overview.pins && overview.pins.length > 0) {
        const releases = await options.releases.releases(overview.pins.map((pin) => pin.name));
        const newest: Record<string, string> = {};
        for (const [name, release] of Object.entries(releases)) {
          if (release.newest) {
            newest[name] = release.newest;
          }
        }
        overview = ProjectPackages.withHubMarks(ProjectPackages.withHubReleases(overview, newest), releases);
      }
      res.json({
        ...overview,
        problems: PackagePins.problems(project),
        defaultTarget: await preferredTarget(),
        libraryOffer: LibraryMove.offer(),
      });
    } catch (err) {
      PackageRefusal.send(res, err);
    }
  });

  router.get('/packages/types', (_req, res) => {
    try {
      // The pins' sources for the in-page editor's language service: it
      // re-registers them only when `key` changes, so no-cache is enough.
      res.setHeader('Cache-Control', 'no-cache');
      res.json(PackageTypeLibs.of(project));
    } catch (err: any) {
      res.status(500).json({ error: err?.message ?? String(err) });
    }
  });

  router.get('/packages/file/:scope/:name/:version/*path', async (req, res) => {
    const name = `${req.params.scope}/${req.params.name}`;
    const version = req.params.version;
    const segments: string[] = Array.isArray(req.params.path) ? req.params.path : [String(req.params.path ?? '')];
    const relative = segments.join('/');
    const badPath = segments.some((part) => part === '' || part === '.' || part === '..' || part.includes('/') || part.includes('\\'));
    if (!PackageName.isValid(name) || !Semver.isValid(version) || badPath) {
      res.status(400).json({ error: 'Expected GET /api/packages/file/@scope/name/<version>/<path inside the package>.', code: 'bad-request' });
      return;
    }
    const location = PackageRoots.locate(name, version, project);
    if (!location) {
      res.status(404).json({ error: `${name} ${version} isn't installed here.`, code: 'not-installed' });
      return;
    }
    const manifest = PackageManifests.of(location.directory);
    if (relative !== PackageLayout.MANIFEST && !(manifest?.files ?? []).includes(relative)) {
      res.status(404).json({ error: `${name} ${version} has no file ${JSON.stringify(relative)}.`, code: 'not-found' });
      return;
    }
    try {
      const file = path.join(location.directory, ...segments);
      // A link out of the package is never followed.
      const real = platform.files.canonical(file);
      const root = platform.files.canonical(location.directory);
      if (real !== root && !isWithin(root, real)) {
        res.status(404).json({ error: `${name} ${version} has no file ${JSON.stringify(relative)}.`, code: 'not-found' });
        return;
      }
      const stat = statOf(real);
      if (stat.kind !== 'file') {
        res.status(404).json({ error: `${name} ${version} has no file ${JSON.stringify(relative)}.`, code: 'not-found' });
        return;
      }
      if (stat.size > MAX_PACKAGE_FILE_BYTES) {
        res.status(413).json({ error: `${relative} is ${stat.size} bytes, over the ${MAX_PACKAGE_FILE_BYTES / 1024} kB this route reads.`, code: 'too-large' });
        return;
      }
      const bytes = await platform.files.readBytesLater(real);
      if (bytes.includes(0)) {
        res.status(415).json({ error: `${relative} is not a text file.`, code: 'not-text' });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json({ name, version, path: relative, target: location.target, content: new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes) });
    } catch (err: any) {
      if (err?.code === 'ENOENT') {
        res.status(404).json({ error: `${name} ${version} has no file ${JSON.stringify(relative)}.`, code: 'not-found' });
        return;
      }
      res.status(500).json({ error: err?.message ?? String(err) });
    }
  });

  router.post('/packages/copy', async (req, res) => {
    const { name, version, to } = req.body ?? {};
    if (!PackageName.isValid(name) || !Semver.isValid(version) || !PackageRoots.isTarget(to)) {
      res.status(400).json({ error: 'Expected { name: "@scope/name", version, to: "library" | "project" }.' });
      return;
    }
    if (!project) {
      res.status(400).json({ error: 'Copying between the library and a project needs an open project.' });
      return;
    }
    try {
      res.json(await PackageInstaller.copy(name, version, to, project));
      options.onChanged?.();
    } catch (err) {
      PackageRefusal.send(res, err);
    }
  });

  router.post('/packages/library-offer', async (_req, res) => {
    try {
      const copied = await LibraryMove.copy(project);
      if (!copied) {
        res.status(404).json({ error: 'The library folder hasn\'t changed, so there is nothing to copy.' });
        return;
      }
      if (copied.copies.every((copy) => copy.status !== 'refused')) {
        LibraryMove.dismiss();
      }
      res.json(copied);
      options.onChanged?.();
    } catch (err) {
      PackageRefusal.send(res, err);
    }
  });

  router.delete('/packages/library-offer', (_req, res) => {
    LibraryMove.dismiss();
    res.json({ success: true });
  });

  router.delete('/packages/:scope/:name{/:version}', (req, res) => {
    const name = `${req.params.scope}/${req.params.name}`;
    const version = req.params.version ?? null;
    const target = req.query.target ?? 'library';
    if (!PackageName.isValid(name) || (version !== null && !Semver.isValid(version)) || !PackageRoots.isTarget(target)) {
      res.status(400).json({ error: 'Expected DELETE /api/packages/@scope/name/<version>?target=library|project.' });
      return;
    }
    if (target === 'project' && !project) {
      res.status(400).json({ error: 'There is no open project to remove a package from.' });
      return;
    }
    try {
      // `unpin`: the whole package out of the project, its pin too.
      res.json(target === 'project' && version === null && req.query.unpin === '1'
        ? ProjectPackages.drop(name, project)
        : ProjectPackages.remove(name, version, target, project));
      options.onChanged?.();
    } catch (err) {
      PackageRefusal.send(res, err);
    }
  });

  /** The "New packages go to" setting, as far as it can be followed here. */
  async function preferredTarget(): Promise<PackageTarget> {
    return PackageRoots.targetFor((await loadPreferences()).packageInstallTarget, project);
  }

  return router;
}

/** How the package routes answer a refusal: 409 for what conflicts with what is there, 404 for a token that is gone, 400 otherwise. */
class PackageRefusal {
  static send(res: RouteResponse, err: unknown): void {
    const status = PackageRefusal.status(err);
    if (status === null) {
      res.status(500).json({ error: (err as Error)?.message ?? String(err) });
      return;
    }
    const { message, code } = err as { message: string; code: string };
    res.status(status).json({ error: message, code });
  }

  private static status(err: unknown): number | null {
    if (err instanceof PackageArchiveError) {
      return 400;
    }
    if (err instanceof PackageInstallError) {
      if (err.code === 'unknown-token') {
        return 404;
      }
      return err.code === 'conflict' || err.code === 'not-a-package-folder' ? 409 : 400;
    }
    if (err instanceof PackagePinError) {
      return err.conflict ? 409 : 400;
    }
    return null;
  }
}
