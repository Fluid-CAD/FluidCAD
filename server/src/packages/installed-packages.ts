import { PackageContributions } from './package-contributions.ts';
import { PackageInstallError } from './package-install-error.ts';
import { PackageManifests } from './package-manifests.ts';
import { PackageName } from './package-name.ts';
import { PackagePinError, PackagePins, type PinOptions } from './package-pins.ts';
import { PackageRoots, type PackageLocation } from './package-roots.ts';
import { Semver } from './semver.ts';
import { TreeHash } from './tree-hash.ts';

/** The pin that using an installed package would write, not written ({@link InstalledPackages.planInstalled}). */
export type InstalledPlan = {
  name: string;
  version: string;
  location: PackageLocation;
  integrity: string;
  /** `pin` when the project doesn't pin the package yet; `unchanged` when it pins exactly this. */
  pin: 'pin' | 'unchanged';
};

/**
 * The packages a machine already has, as a project comes to use one: which
 * version a name means, whether the project may pin it, and the refusals.
 * Nothing here installs, copies or writes, so what only uses a package
 * (applying its feature, previewing an assembly) needs no installer.
 */
export class InstalledPackages {
  /**
   * The pin that using `spec` writes (`ProjectPackages.useInstalled`,
   * `PackageAdoption.adoptForUse`), decided and checked but not written: the
   * version (the one asked for, else the one the project pins, else the
   * newest installed), where it is installed, its tree hash, and whether the
   * pin is new (`pin`) or already there (`unchanged`). The same refusals,
   * thrown before anything is written. What an assembly preview resolves a
   * library package through in memory, the very pin its Apply writes.
   */
  static async planInstalled(spec: string, project: string, options: PinOptions = {}): Promise<InstalledPlan> {
    const { name, version: asked } = InstalledPackages.parseSpec(spec);
    if (!PackagePins.isProject(project)) {
      throw new PackagePinError('not-a-project', `${project} is not a FluidCAD project (no fluidcad.json or init.js), so nothing can be pinned there.`);
    }
    const version = asked ?? PackagePins.of(project)[name]?.version ?? InstalledPackages.newest(name, project);
    const location = version ? PackageRoots.locate(name, version, project) : null;
    if (!version || !location) {
      throw new PackageInstallError('not-installed', InstalledPackages.notInstalledSentence(name, asked));
    }
    const integrity = await TreeHash.ofDirectory(location.directory);
    const pin = PackagePins.check(project, name, version, integrity, options);
    InstalledPackages.checkDocuments(project, name, PackageManifests.of(location.directory));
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
    return InstalledPackages.newestInstalled(name, project)?.version ?? null;
  }
}
