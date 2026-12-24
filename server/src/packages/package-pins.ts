import path from 'path';
import { platform } from '../../../lib/dist/platform/index.js';
import {
  PROJECT_CONFIG_FILENAME,
  isProjectConfigUnreadable,
  readProjectConfig,
  removeDependency,
  writeDependency,
  type PackageDependencies,
} from '../project-config.ts';
import type { PackageProblem } from '../ws-protocol.ts';
import { PackageRoots, type PackageTarget } from './package-roots.ts';
import { Semver } from './semver.ts';

/**
 * Why a pin is refused. `document-suffix`: the package opens files of a
 * suffix another package the project pins already opens
 * (`InstalledPackages.checkDocuments`).
 */
export type PackagePinErrorCode =
  | 'not-a-project' | 'unreadable-config' | 'broken-dependencies' | 'version-change' | 'integrity-mismatch' | 'document-suffix';

/** A refusal to write a pin, worded for the user. */
export class PackagePinError extends Error {
  constructor(readonly code: PackagePinErrorCode, message: string) {
    super(message);
    this.name = 'PackagePinError';
  }

  /** The pin stands against what the project already pins (a 409): another version, other contents, a suffix taken. */
  get conflict(): boolean {
    return this.code === 'version-change' || this.code === 'integrity-mismatch' || this.code === 'document-suffix';
  }
}

/** How a pin may be written: `upgrade` lets an existing pin move to a newer version (the Hub panel's "Upgrade to X"). */
export type PinOptions = { upgrade?: boolean };

/** Where a pinned package is found for its project, if anywhere. */
export type PackageAvailability = PackageTarget | 'missing';

/** One pin, and where it is installed. */
export type PinnedPackage = {
  name: string;
  version: string;
  integrity: string;
  availability: PackageAvailability;
  /** The installed directory; null when the pin is missing. */
  directory: string | null;
};

/**
 * A project's package pins (K5): `fluidcad.json` `dependencies`, one exact
 * version plus the tree hash per package. This is the only place a pin is
 * written, and its one rule is that a pin never silently changes: a pin to
 * another version is Stage P10's previewed upgrade, and a pin to the same
 * version with another hash means the files aren't the ones the project
 * was built with.
 *
 * The one asked-for move (hub-plan H11 decision 7, until P10): the Hub
 * panel's "Upgrade to X" passes `{ upgrade: true }`, which lets a pin move
 * to a newer version, never an older one, and never to other contents of
 * the same version.
 */
export class PackagePins {
  /** A directory holding `fluidcad.json` or `init.js`: what the CLI pins into when it runs there. */
  static isProject(dir: string): boolean {
    return platform.files.exists(path.join(dir, PROJECT_CONFIG_FILENAME)) || platform.files.exists(path.join(dir, 'init.js'));
  }

  /** The project's pins; empty when it pins nothing. A broken map is refused rather than read as empty. */
  static of(project: string): PackageDependencies {
    const config = readProjectConfig(project);
    if (config.problems?.dependencies) {
      throw new PackagePinError('broken-dependencies', `${config.problems.dependencies} Fix it first.`);
    }
    return config.dependencies ?? {};
  }

  /**
   * Whether pinning `name` at `version` with `integrity` is new (`pin`),
   * already there (`unchanged`), or refused. Checked before anything is
   * installed, so a refusal leaves the library, the project copy and
   * `fluidcad.json` as they were.
   */
  static check(project: string, name: string, version: string, integrity: string, options: PinOptions = {}): 'pin' | 'unchanged' {
    if (!PackagePins.isProject(project)) {
      throw new PackagePinError('not-a-project', `${project} is not a FluidCAD project (no fluidcad.json or init.js), so nothing can be pinned there.`);
    }
    const config = readProjectConfig(project);
    if (isProjectConfigUnreadable(config)) {
      throw new PackagePinError('unreadable-config', `${config.error} Fix it before pinning a package.`);
    }
    const existing = PackagePins.of(project)[name];
    if (!existing) {
      return 'pin';
    }
    if (existing.version !== version && options.upgrade === true && PackagePins.isNewer(version, existing.version)) {
      return 'pin';
    }
    if (existing.version !== version) {
      throw new PackagePinError('version-change',
        `This project pins ${name} ${existing.version}; pinning ${version} instead would change its geometry, and upgrading a pin isn't supported yet. ` +
        `The pin was left at ${existing.version}.`);
    }
    if (existing.integrity !== integrity) {
      throw new PackagePinError('integrity-mismatch',
        `This project pins ${name} ${version} with different contents (${existing.integrity}); these files aren't the package the project was built with. ` +
        'The pin was left as it was.');
    }
    return 'unchanged';
  }

  /** Write the pin after {@link check}; a pin already there writes nothing. */
  static pin(project: string, name: string, version: string, integrity: string, options: PinOptions = {}): 'pinned' | 'unchanged' {
    if (PackagePins.check(project, name, version, integrity, options) === 'unchanged') {
      return 'unchanged';
    }
    writeDependency(project, name, { version, integrity });
    return 'pinned';
  }

  /** Take the pin of `name` out; the project's models can't use the package from then on. */
  static unpin(project: string, name: string): void {
    removeDependency(project, name);
  }

  /** Whether `version` is above `than` by semver precedence (false when either isn't a version). */
  private static isNewer(version: string, than: string): boolean {
    const next = Semver.parse(version);
    const now = Semver.parse(than);
    return next !== null && now !== null && Semver.compare(next, now) > 0;
  }

  /** Every pin of the project and where it is installed: the project copy first, then the library. */
  static availability(project: string): PinnedPackage[] {
    return Object.entries(PackagePins.of(project))
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([name, pin]) => {
        const location = PackageRoots.locate(name, pin.version, project);
        return {
          name,
          version: pin.version,
          integrity: pin.integrity,
          availability: location?.target ?? 'missing',
          directory: location?.directory ?? null,
        };
      });
  }

  /** The pins installed in neither root. */
  static missing(project: string): PinnedPackage[] {
    return PackagePins.availability(project).filter((pin) => pin.availability === 'missing');
  }

  /**
   * The project's missing packages as structured project problems, each
   * carrying `{ name, version }` for an Install action and the sentence a
   * render of a model importing it reports. Empty for a project that pins
   * nothing missing, and for no project or a broken pin map (which has its
   * own warning, `describeProjectDependenciesProblem`).
   */
  static problems(project: string | null): PackageProblem[] {
    if (!project || !PackagePins.isProject(project)) {
      return [];
    }
    let missing: PinnedPackage[];
    try {
      missing = PackagePins.missing(project);
    } catch {
      return [];
    }
    return missing.map((pin) => ({
      code: 'missing',
      name: pin.name,
      version: pin.version,
      message: PackagePins.missingSentence(pin.name, pin.version),
    }));
  }

  /**
   * The startup warnings for {@link problems}: one line per missing package,
   * whose sentence names the command that downloads it from the hub.
   */
  static describeProblems(project: string | null): string[] {
    return PackagePins.problems(project).map((problem) =>
      `FluidCAD: ${problem.message} \`fluidcad install\` alone fetches every missing one.`);
  }

  /**
   * The sentence for a pin installed in neither root (research §3), shared
   * with the engine's resolver, so the missing-package banner, the editors'
   * diagnostics and the startup warning all say it: it names the command
   * that downloads the package, since packages install only from the hub
   * (hub-plan H8, HD31).
   */
  static missingSentence(name: string, version: string): string {
    return `This project uses \`${name}\` ${version}, which isn't installed: \`fluidcad install ${name}@${version}\` downloads it from the hub.`;
  }
}
