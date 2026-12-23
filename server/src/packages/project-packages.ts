import { PackageArchive } from './package-archive.ts';
import { PackageContributions } from './package-contributions.ts';
import {
  PackageInstallError,
  PackageInstaller,
  type InstalledPackage,
  type PackageInstallResult,
} from './package-installer.ts';
import { PackageManifests } from './package-manifests.ts';
import { PackageName } from './package-name.ts';
import { PackagePinError, PackagePins, type PinnedPackage, type PinOptions } from './package-pins.ts';
import { PackageRoots, type PackageLocation, type PackageTarget } from './package-roots.ts';
import { Semver } from './semver.ts';
import { TreeHash } from './tree-hash.ts';
import { readProjectConfig } from '../project-config.ts';
import type { HubRelease } from '../hub/hub-releases.ts';

export type InstallInspectedRequest = {
  token: string;
  target: PackageTarget;
  /** The open project; needed for the `project` target and for a pin. */
  project?: string | null;
  /** Pin into the project even when installing into the library. A project target always pins. */
  pin?: boolean;
  replace?: boolean;
  /**
   * Move the project's pin of an older version to this one (hub-plan H11
   * decision 7: the Hub panel's "Upgrade to X", until P10's previewed
   * upgrade). Without it a pin of another version is refused.
   */
  upgrade?: boolean;
};

/** An install, and what it did to the project's pin: null when it pinned nothing. */
export type InstallOutcome = PackageInstallResult & { pin: 'pinned' | 'unchanged' | null };

/** `fluidcad install @scope/name[@version]`: where the package was found, and what changed. */
export type UseInstalledOutcome = {
  location: PackageLocation;
  integrity: string;
  pin: 'pinned' | 'unchanged';
  /** The copy into the project, when one was asked for and the package came from the library. */
  copied: PackageInstallResult | null;
};

/** The pin `ProjectPackages.useInstalled` would write, not written (see `planInstalled`). */
export type InstalledPlan = {
  name: string;
  version: string;
  location: PackageLocation;
  integrity: string;
  /** `pin` when the project doesn't pin the package yet; `unchanged` when it pins exactly this. */
  pin: 'pin' | 'unchanged';
};

export type RemoveOutcome = {
  removed: PackageLocation;
  /** The open project's pin of the removed version when nothing installs it any more; null otherwise. */
  strandedPin: PinnedPackage | null;
};

/** A package project's identity: the `name` and `version` of its `package` block. */
export type PackageIdentity = { name: string; version: string };

/** The two roots and a project's pins, as `fluidcad packages` and `GET /api/packages` show them. */
export type PackagesOverview = {
  /**
   * `source`: where the path comes from — `FLUIDCAD_PACKAGES`, the Settings
   * preference, or the default. `path` is null, and nothing is installed,
   * where there is no library (a browser).
   */
  library: { path: string | null; source: 'env' | 'preference' | 'default'; packages: InstalledPackage[] };
  /** Null outside a project. */
  project: { path: string; packages: InstalledPackage[] } | null;
  /** Null outside a project. */
  pins: PinnedPackage[] | null;
  /** Why the pins couldn't be read (a broken `dependencies` map). */
  pinsProblem?: string;
  /**
   * The package this project is (the `package` block of its
   * `fluidcad.json`, ui-packages-plan N1): what the page's Publish button
   * and dialog are about. Null for a plain project and outside a project.
   */
  package: PackageIdentity | null;
  /**
   * Why the `package` block couldn't be read (`readProjectConfig().problems.package`).
   * The project still counts as a package (U7): the page shows Publish,
   * and the dialog opens on this sentence.
   */
  packageProblem?: string;
  /**
   * Each pinned package with a newer version the library holds or the hub
   * offers this engine (`HubReleases`, hub-plan H10), with the newest one:
   * the "update available" chip (the previewed upgrade is Stage P10's).
   * Empty outside a project.
   */
  updates: Record<string, string>;
  /** Where each of {@link updates} is: `library` when the library holds that version, else `hub`. */
  updatesFrom: Record<string, UpdateSource>;
  /**
   * What the hub's owner said about a pinned package (H12, `HubReleases`,
   * kept 10 minutes): the package deprecated, with its message. Only pins
   * with something to say; empty outside a project or when the hub wasn't
   * asked.
   */
  hubMarks: Record<string, HubPinMarks>;
};

/** A pinned package's marks from the hub: its deprecation. */
export type HubPinMarks = {
  deprecated: string;
};

/** Where a newer version of a pinned package is. */
export type UpdateSource = 'library' | 'hub';

/** The newer versions of a project's pins, and where each one is. */
export type PinUpdates = { updates: Record<string, string>; updatesFrom: Record<string, UpdateSource> };

/**
 * The install flows a project sees, shared by the CLI and the routes:
 * install an inspected archive and pin it, pin (and optionally copy in) a
 * package already installed, and the overview of both roots plus the pins.
 * A pin is checked before anything is installed or copied, so a refused
 * pin leaves everything as it was.
 */
export class ProjectPackages {
  static async installInspected(request: InstallInspectedRequest): Promise<InstallOutcome> {
    const inspection = PackageArchive.peek(request.token);
    if (!inspection) {
      throw new PackageInstallError('unknown-token', PackageInstaller.GONE);
    }
    const project = request.project ?? null;
    const pinning = request.target === 'project' || request.pin === true;
    const { name, version } = inspection.manifest;
    if (pinning) {
      if (!project) {
        throw new PackagePinError('not-a-project', `There is no open project to pin ${name} ${version} into.`);
      }
      PackagePins.check(project, name, version, inspection.integrity, { upgrade: request.upgrade });
      ProjectPackages.checkDocuments(project, name, inspection.manifest);
    }
    const result = await PackageInstaller.install(request.token, request.target, { project, replace: request.replace });
    const pin = pinning ? PackagePins.pin(project!, name, version, result.integrity, { upgrade: request.upgrade }) : null;
    return { ...result, pin };
  }

  /**
   * Pin an installed package into `project` (`@scope/name`, or
   * `@scope/name@version`), and with `copy` copy it from the library into
   * the project too. Without a version it takes the version the project
   * already pins, else the newest one installed. `upgrade` lets the pin move
   * up to an exact version asked for (`PinOptions`).
   */
  static async useInstalled(spec: string, project: string, options: { copy?: boolean } & PinOptions = {}): Promise<UseInstalledOutcome> {
    const pinOptions: PinOptions = { upgrade: options.upgrade };
    const { name, version, location, integrity } = await ProjectPackages.planInstalled(spec, project, pinOptions);
    const copied = options.copy && location.target === 'library'
      ? await PackageInstaller.copy(name, version, 'project', project)
      : null;
    const pin = PackagePins.pin(project, name, version, integrity, pinOptions);
    return { location: copied ?? location, integrity, pin, copied };
  }

  /**
   * The pin {@link useInstalled} writes for `spec`, decided and checked but
   * not written: the version (the one asked for, else the one the project
   * pins, else the newest installed), where it is installed, its tree hash,
   * and whether the pin is new (`pin`) or already there (`unchanged`). The
   * same refusals, thrown before anything is written. What an assembly
   * preview resolves a library package through in memory, the very pin its
   * Apply writes.
   */
  static async planInstalled(spec: string, project: string, options: PinOptions = {}): Promise<InstalledPlan> {
    const { name, version: asked } = ProjectPackages.parseSpec(spec);
    if (!PackagePins.isProject(project)) {
      throw new PackagePinError('not-a-project', `${project} is not a FluidCAD project (no fluidcad.json or init.js), so nothing can be pinned there.`);
    }
    const version = asked ?? PackagePins.of(project)[name]?.version ?? ProjectPackages.newest(name, project);
    const location = version ? PackageRoots.locate(name, version, project) : null;
    if (!version || !location) {
      throw new PackageInstallError('not-installed', ProjectPackages.notInstalledSentence(name, asked));
    }
    const integrity = await TreeHash.ofDirectory(location.directory);
    const pin = PackagePins.check(project, name, version, integrity, options);
    ProjectPackages.checkDocuments(project, name, PackageManifests.of(location.directory));
    return { name, version, location, integrity, pin };
  }

  /**
   * Refuse to pin `name`, whose manifest is `manifest`, when one of its
   * kinds of document opens a suffix that another package the project pins
   * already opens: a file of the suffix can open only one workspace. Thrown
   * (`document-suffix`, a 409) before anything is installed, copied or
   * written, naming both packages. A package installed into the library
   * alone is never refused for this: the file kinds then leave the later
   * package's kind unused (`PackageFileKinds`).
   */
  static checkDocuments(project: string, name: string, manifest: unknown): void {
    const documents = PackageContributions.read(manifest).documents ?? [];
    if (documents.length === 0) {
      return;
    }
    let pins: ReturnType<typeof PackagePins.of>;
    try {
      pins = PackagePins.of(project);
    } catch (err) {
      // Pins that can't be read are refused by the pin check itself.
      if (err instanceof PackagePinError) {
        return;
      }
      throw err;
    }
    for (const [other, pin] of Object.entries(pins)) {
      if (other === name) {
        continue;
      }
      const location = PackageRoots.locate(other, pin.version, project);
      const theirs = location ? PackageContributions.read(PackageManifests.of(location.directory)).documents ?? [] : [];
      for (const document of documents) {
        const held = theirs.find((candidate) => candidate.suffix === document.suffix);
        if (held) {
          throw new PackagePinError('document-suffix',
            `${name} opens ${document.suffix} files (${document.title}), and ${other}, which this project uses, already opens them (${held.title}). ` +
            `A file can open only one package's workspace, so ${name} was not added to the project. Remove ${other} from the project first to use ${name} here.`);
        }
      }
    }
  }

  /**
   * Take an installed package out of `target`. When the open project pins
   * that version and no root holds it any more, `strandedPin` is the pin:
   * the project will ask for the package again (research §3, Settings).
   */
  static remove(name: string, version: string | null, target: PackageTarget, project?: string | null): RemoveOutcome {
    const removed = PackageInstaller.remove(name, version, target, project);
    let strandedPin: PinnedPackage | null = null;
    if (project && PackagePins.isProject(project)) {
      try {
        strandedPin = PackagePins.missing(project).find((pin) => pin.name === name && pin.version === removed.version) ?? null;
      } catch (err) {
        if (!(err instanceof PackagePinError)) {
          throw err;
        }
      }
    }
    return { removed, strandedPin };
  }

  static overview(project?: string | null): PackagesOverview {
    const library = PackageRoots.libraryPath();
    const overview: PackagesOverview = {
      library: { path: library, source: PackageRoots.librarySource(), packages: library === null ? [] : PackageInstaller.list('library', project) },
      project: null,
      pins: null,
      package: null,
      updates: {},
      updatesFrom: {},
      hubMarks: {},
    };
    if (project) {
      overview.project = { path: PackageRoots.projectCopyPath(project), packages: PackageInstaller.list('project', project) };
      Object.assign(overview, ProjectPackages.identity(project));
      try {
        overview.pins = PackagePins.availability(project);
        Object.assign(overview, ProjectPackages.updates(overview.pins, overview.library.packages));
      } catch (err) {
        if (!(err instanceof PackagePinError)) {
          throw err;
        }
        overview.pins = [];
        overview.pinsProblem = err.message;
      }
    }
    return overview;
  }

  /**
   * The project's own package identity for the overview: the block's
   * name and version when it reads, else the problem sentence when the
   * block is there but broken; neither for a plain project.
   */
  private static identity(project: string): Pick<PackagesOverview, 'package' | 'packageProblem'> {
    const config = readProjectConfig(project);
    if (config.package) {
      return { package: { name: config.package.name, version: config.package.version } };
    }
    if (config.problems?.package !== undefined) {
      return { package: null, packageProblem: config.problems.package };
    }
    return { package: null };
  }

  /**
   * For each pin with one, the newest version above it: from the library,
   * or from `hub` (name → the version the hub offers this engine,
   * `HubReleases.newest`). The library wins a tie, since that version is
   * already here.
   */
  static updates(pins: readonly PinnedPackage[], library: readonly PackageLocation[], hub: Readonly<Record<string, string>> = {}): PinUpdates {
    const result: PinUpdates = { updates: {}, updatesFrom: {} };
    for (const pin of pins) {
      const pinned = Semver.parse(pin.version);
      if (!pinned) {
        continue;
      }
      let newest: { version: Semver; from: UpdateSource } | null = null;
      for (const installed of library) {
        const version = installed.name === pin.name ? Semver.parse(installed.version) : null;
        if (version && Semver.compare(version, pinned) > 0 && (!newest || Semver.compare(version, newest.version) > 0)) {
          newest = { version, from: 'library' };
        }
      }
      const offered = Semver.parse(hub[pin.name]);
      if (offered && Semver.compare(offered, pinned) > 0 && (!newest || Semver.compare(offered, newest.version) > 0)) {
        newest = { version: offered, from: 'hub' };
      }
      if (newest) {
        result.updates[pin.name] = newest.version.toString();
        result.updatesFrom[pin.name] = newest.from;
      }
    }
    return result;
  }

  /**
   * `overview` with the hub's releases (`HubReleases.newest`) counted in
   * its updates. Nothing changes outside a project or for a broken pin map.
   */
  static withHubReleases(overview: PackagesOverview, hub: Readonly<Record<string, string>>): PackagesOverview {
    if (!overview.pins || overview.pinsProblem) {
      return overview;
    }
    return { ...overview, ...ProjectPackages.updates(overview.pins, overview.library.packages, hub) };
  }

  /**
   * `overview` with the hub's marks on its pins (`HubReleases.releases`):
   * a package the hub lists as deprecated. Nothing changes outside a project
   * or for a broken pin map.
   */
  static withHubMarks(overview: PackagesOverview, hub: Readonly<Record<string, HubRelease>>): PackagesOverview {
    if (!overview.pins || overview.pinsProblem) {
      return overview;
    }
    const hubMarks: Record<string, HubPinMarks> = {};
    for (const pin of overview.pins) {
      const deprecated = hub[pin.name]?.deprecated ?? null;
      if (deprecated) {
        hubMarks[pin.name] = { deprecated };
      }
    }
    return { ...overview, hubMarks };
  }

  /**
   * The not-installed refusal, with the command that downloads it (hub-plan
   * H8; HD31: packages install only from the hub): "`@acme/gears` 1.2.0
   * isn't in your library — `fluidcad install @acme/gears@1.2.0` downloads
   * it from the hub."
   */
  static notInstalledSentence(name: string, version: string | null): string {
    const which = version ? `${name} ${version}` : name;
    const spec = version ? `${name}@${version}` : name;
    return `${which} isn't in your library — \`fluidcad install ${spec}\` downloads it from the hub.`;
  }

  /** `@acme/gears` or `@acme/gears@1.2.0`. */
  static parseSpec(spec: string): { name: string; version: string | null } {
    const at = spec.lastIndexOf('@');
    const name = at > 0 ? spec.slice(0, at) : spec;
    const version = at > 0 ? spec.slice(at + 1) : null;
    if (!PackageName.isValid(name)) {
      throw new PackageInstallError('not-installed', `${JSON.stringify(spec)} is not a package name: ${PackageName.RULE}.`);
    }
    if (version !== null && !Semver.isValid(version)) {
      throw new PackageInstallError('not-installed', `${JSON.stringify(version)} is not a version, as in ${name}@1.2.0.`);
    }
    return { name, version };
  }

  /**
   * The newest version of `name` installed in the roots `project` resolves
   * from (the project copy and the library; the library alone outside a
   * project), where it is; null when none holds it.
   */
  static newestInstalled(name: string, project?: string | null): PackageLocation | null {
    let newest: { location: PackageLocation; version: Semver } | null = null;
    for (const root of PackageRoots.rootsFor(project)) {
      for (const entry of PackageRoots.installedIn(root, project)) {
        const version = entry.name === name ? Semver.parse(entry.version) : null;
        if (version && (!newest || Semver.compare(version, newest.version) > 0)) {
          newest = { location: entry, version };
        }
      }
    }
    return newest?.location ?? null;
  }

  /** The newest version of `name` installed in either root. */
  private static newest(name: string, project: string): string | null {
    return ProjectPackages.newestInstalled(name, project)?.version ?? null;
  }
}
