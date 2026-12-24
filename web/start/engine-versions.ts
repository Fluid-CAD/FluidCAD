import { Semver } from '../../server/src/packages/semver.ts';

/** With which version of the app a project opens, by the engine version its `fluidcad.json` asks for. */
export type VersionRoute =
  /** The version it is pinned to; the newest one for a project without a pin. */
  | { kind: 'open'; version: string }
  /** Its version is not published here. This one is the nearest newer; the user has to agree. */
  | { kind: 'move'; version: string }
  /** It was made with a newer version than any here, which could misread it. */
  | { kind: 'too-new' };

/**
 * The versions of the app this site has. Each is whole, page and engine, and
 * stays at a path of its own for good, so a project's models are always built
 * by the engine they were made with.
 */
export class EngineVersions {
  /** Oldest first. */
  private readonly published: string[];

  /** @param published At least one version. */
  constructor(published: string[]) {
    this.published = [...published].sort((a, b) => Semver.compare(Semver.parse(a), Semver.parse(b)));
  }

  /** What new projects are made with. */
  get latest(): string {
    return this.published.at(-1);
  }

  route(pin: string | null): VersionRoute {
    if (pin === null || this.published.includes(pin)) {
      return { kind: 'open', version: pin ?? this.latest };
    }
    const wanted = Semver.parse(pin);
    if (wanted === null) {
      return { kind: 'move', version: this.latest };
    }
    const version = this.published.find((candidate) => Semver.parse(candidate).compareTo(wanted) > 0);
    return version === undefined ? { kind: 'too-new' } : { kind: 'move', version };
  }

  /** The folder `version` is in, beside the start page. */
  static folderOf(version: string): string {
    return `v${version}`;
  }

  /** The version whose folder has this name, null for any other name. */
  static versionOf(folder: string): string | null {
    return folder.startsWith('v') && Semver.parse(folder.slice(1)) !== null ? folder.slice(1) : null;
  }

  /** Where `version` has the project with this id open, relative to the start page. */
  static addressOf(version: string, projectId: string): string {
    return `${EngineVersions.folderOf(version)}/?project=${encodeURIComponent(projectId)}`;
  }
}
