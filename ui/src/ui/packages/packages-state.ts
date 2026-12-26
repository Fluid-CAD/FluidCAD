import type { InstalledPackage, PackageManifest, PackagesClient, PackagesOverview, PackageTarget, PinnedPackage } from '../../api';
import { FRAME_API_VERSION, WORKSPACE_PERMISSIONS } from '../../workspace/frame-bridge';

type Listener = (overview: PackagesOverview | null) => void;

/**
 * What the page knows of the packages — `GET /api/packages`: the user
 * library, the open project's copy and its pins, the missing ones and the
 * library-folder copy offer. Settings → Packages, the project's Packages
 * dialog and the top bar's mark all read this one copy. Nothing broadcasts
 * after an install or a removal (the CLI in another process included), so
 * whoever changes something calls {@link refresh}; opening a package
 * surface refreshes too.
 */
export class PackagesState {
  current: PackagesOverview | null = null;
  private readonly listeners = new Set<Listener>();
  /** The latest refresh — an older one's answer is dropped. */
  private ticket = 0;

  constructor(readonly client: PackagesClient) {}

  async refresh(): Promise<PackagesOverview | null> {
    const ticket = ++this.ticket;
    const overview = await this.client.overview();
    if (ticket !== this.ticket) {
      return this.current;
    }
    this.current = overview;
    for (const fn of this.listeners) {
      fn(overview);
    }
    return overview;
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** The pins installed in neither the project copy nor the library. */
  get missing(): PinnedPackage[] {
    return (this.current?.pins ?? []).filter((pin) => pin.availability === 'missing');
  }

  /** Whether a project is open (the project target and the pins exist only then). */
  get hasProject(): boolean {
    return this.current?.project != null;
  }

  /**
   * Whether this host keeps a user library, which every project can use
   * packages from. Without one (a browser, where a project holds all it uses)
   * a package only ever installs into the project. Assumed until the first
   * overview says.
   */
  get hasLibrary(): boolean {
    return this.current?.library.path !== null;
  }

  /**
   * Whether the open project is itself a package: its `fluidcad.json` has
   * a `package` block, readable or not. A block the engine can't read still
   * counts, so the top bar shows Publish and the dialog can say what is
   * wrong with it, never Share.
   */
  get isPackageProject(): boolean {
    return this.current?.package != null || this.current?.packageProblem !== undefined;
  }

  /** The project's own package, when its block reads. */
  get package(): { name: string; version: string } | null {
    return this.current?.package ?? null;
  }

  /** Why the project's `package` block can't be read, when it can't. */
  get packageProblem(): string | null {
    return this.current?.packageProblem ?? null;
  }
}

/** How the package UI words a package: its name and version, its contents, its size. */
export class PackageText {
  /**
   * A package's name, `@acme/nest`, as the engine's `PackageName.PATTERN`
   * has it: what the sentence of `files` names a folder with. A manifest's
   * name is its author's: one that is not a package's is left out of it.
   */
  private static readonly PACKAGE_NAME = /^@[a-z][a-z0-9]*(?:-[a-z0-9]+)*\/[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

  /** `@acme/gears 1.2.0`. */
  static label(name: string, version: string | null): string {
    return version ? `${name} ${version}` : name;
  }

  /** `5 features, 2 parts, 1 workspace`; `no features or parts` for an empty manifest. */
  static contents(manifest: Pick<PackageManifest, 'features' | 'parts' | 'workspaces'> | null): string {
    if (!manifest) {
      return 'unreadable manifest';
    }
    const parts: string[] = [];
    const features = manifest.features?.length ?? 0;
    const partCount = (manifest.parts ?? []).filter((p) => p.kind !== 'assembly').length;
    const assemblies = (manifest.parts ?? []).length - partCount;
    const workspaces = PackageText.workspacesOf(manifest).length;
    if (features > 0) {
      parts.push(PackageText.count(features, 'feature'));
    }
    if (partCount > 0) {
      parts.push(PackageText.count(partCount, 'part'));
    }
    if (assemblies > 0) {
      parts.push(PackageText.count(assemblies, 'assembly', 'assemblies'));
    }
    if (workspaces > 0) {
      parts.push(PackageText.count(workspaces, 'workspace'));
    }
    return parts.length > 0 ? parts.join(', ') : 'no features or parts';
  }

  /**
   * The workspaces a manifest declares, as the page lists them: each entry with
   * a string id and a title, once per id, in manifest order. The manifest
   * is the package author's: a title is only ever set as text.
   */
  static workspacesOf(manifest: Pick<PackageManifest, 'workspaces'> | null): { id: string; title: string }[] {
    const out: { id: string; title: string }[] = [];
    const seen = new Set<string>();
    for (const raw of Array.isArray(manifest?.workspaces) ? manifest.workspaces : []) {
      const workspace = raw as { id?: unknown; title?: unknown } | null;
      if (workspace && typeof workspace === 'object' && typeof workspace.id === 'string' && typeof workspace.title === 'string'
        && workspace.title.trim() !== '' && !seen.has(workspace.id)) {
        seen.add(workspace.id);
        out.push({ id: workspace.id, title: workspace.title });
      }
    }
    return out;
  }

  /**
   * What a package's workspaces may do with the permission `name`, in one
   * sentence the user reads before trusting the package; `workspaces` is how
   * many it has. Each says what the workspace's page may do and no more: the
   * package's own code runs in the engine whatever its workspaces may do,
   * which the install dialog's last sentence says. `packageName` is the
   * package's, when it is known: the sentence of `files` names the package's
   * folder in the project with it (`data/@acme/nest/`). A name this FluidCAD
   * does not know is said as such: it is not granted. The engine keeps the
   * same words for `fluidcad install` and the MCP tools
   * (`PackageContributions.permissionSentence`), and
   * `server/tests/workspace-api-version.test.ts` fails when they differ.
   */
  static permission(name: string, workspaces: number, packageName?: string | null): string {
    const subject = workspaces === 1 ? 'Its workspace' : 'Its workspaces';
    switch (name) {
      case 'scene:read':
        return `${subject} can read the model on screen: which file is open, the name and type of each feature, `
          + 'its parameters, pictures of it, and what FluidCAD and installed packages work out from it, such as flat patterns.';
      case 'selection':
        return `${subject} can see what you point at and select in the 3D view, clear the selection, `
          + 'light up faces and edges there, and ask you to click on the model to pick something.';
      case 'files': {
        const folder = typeof packageName === 'string' && PackageText.PACKAGE_NAME.test(packageName) ? `data/${packageName}/` : 'its folder under data/';
        return workspaces === 1
          ? `${subject} can keep files of its own in this project (${folder}) and in your FluidCAD folder. It cannot read your other files.`
          : `${subject} can keep files of their own in this project (${folder}) and in your FluidCAD folder. They cannot read your other files.`;
      }
      default:
        return `${subject} ${workspaces === 1 ? 'asks' : 'ask'} for ${JSON.stringify(name)}, which this FluidCAD does not know and will not grant.`;
    }
  }

  /** What a package's workspaces may do when they ask for no permission, in the words of {@link permission}. */
  static noPermission(workspaces: number): string {
    return workspaces === 1
      ? 'Its workspace draws in its own frame and reads nothing of the model.'
      : 'Its workspaces draw in their own frame and read nothing of the model.';
  }

  /**
   * What a manifest's workspaces may do, a line each: the sentence of every
   * permission this FluidCAD grants, in the order of `WORKSPACE_PERMISSIONS`,
   * or the no-permission sentence when there is none; then one for each
   * name it declares that this FluidCAD does not know. Empty for a package
   * without workspaces. The manifest's `name` is the package's, for the
   * sentence of `files`.
   */
  static workspaceAccess(manifest: (Pick<PackageManifest, 'workspaces' | 'permissions'> & { name?: unknown }) | null): string[] {
    const workspaces = PackageText.workspacesOf(manifest).length;
    if (workspaces === 0) {
      return [];
    }
    const declared = Array.isArray(manifest?.permissions) ? manifest.permissions : [];
    const packageName = typeof manifest?.name === 'string' ? manifest.name : null;
    const names = declared.filter((name): name is string => typeof name === 'string');
    const granted = WORKSPACE_PERMISSIONS.filter((name) => names.includes(name));
    const unknown = [...new Set(names.filter((name) => !(WORKSPACE_PERMISSIONS as readonly string[]).includes(name)))];
    const lines = granted.length > 0
      ? granted.map((name) => PackageText.permission(name, workspaces, packageName))
      : [PackageText.noPermission(workspaces)];
    return [...lines, ...unknown.map((name) => PackageText.permission(name, workspaces))];
  }

  /**
   * What the user reads, before and after an install, of a package whose
   * manifest lists a provider or an output: their code runs in the engine
   * whenever a project is open, whether a model imports the package or not
   * (workspace-panels WP 5.7a). Null for any other package. The engine
   * keeps the same words for `fluidcad install` and the MCP tools
   * (`PackageContributions.providerCodeSentence`), and
   * `server/tests/workspace-api-version.test.ts` fails when they differ.
   */
  static providerCode(manifest: Pick<PackageManifest, 'providers' | 'outputs'> | null): string | null {
    const lists = (value: unknown) => Array.isArray(value) && value.length > 0;
    return lists(manifest?.providers) || lists(manifest?.outputs)
      ? 'Its code runs in FluidCAD whenever a project is open, to work out what its workspaces and exports show.'
      : null;
  }

  /**
   * Why a package's workspaces stay off on this FluidCAD: they were packed
   * against a newer workspace API than the page's. Null when they can open,
   * and for a package without workspaces. The rest of the package works.
   */
  static workspaceApiProblem(manifest: Pick<PackageManifest, 'workspaces' | 'workspaceApi'> | null): string | null {
    const api = manifest?.workspaceApi;
    if (typeof api !== 'number' || !Number.isSafeInteger(api) || api <= FRAME_API_VERSION || PackageText.workspacesOf(manifest).length === 0) {
      return null;
    }
    return `Its workspaces need a newer FluidCAD (workspace API ${api}; this one has ${FRAME_API_VERSION}); the rest of the package works.`;
  }

  /**
   * Where a package's workspaces can be opened once it is installed into
   * `target`: from the library, in every project (a library package adds
   * its workspaces to every project, as it offers its features); from a
   * project's copy, in that project.
   */
  static workspaceScope(target: PackageTarget, workspaces: number): string {
    const them = workspaces === 1 ? 'its workspace' : 'its workspaces';
    return target === 'library'
      ? `Installed in your library, ${them} can be opened in every project.`
      : `Installed in this project, ${them} can be opened in this project.`;
  }

  /** `48.6 kB`, `812 B`, `2.4 MB`. */
  static bytes(bytes: number): string {
    if (bytes < 1000) {
      return `${bytes} B`;
    }
    if (bytes < 1_000_000) {
      return `${(bytes / 1000).toFixed(1)} kB`;
    }
    return `${(bytes / 1_000_000).toFixed(1)} MB`;
  }

  /** One library row's details: contents and size, or why its manifest can't be read. */
  static installed(entry: InstalledPackage): string {
    return entry.manifest
      ? `${PackageText.contents(entry.manifest)} · ${PackageText.bytes(entry.bytes)}`
      : entry.problem ?? 'Its manifest.json can\'t be read.';
  }

  /** `needs FluidCAD 0.0.45 or newer (packed on 0.0.46)`. */
  static engine(manifest: Pick<PackageManifest, 'minEngine' | 'engine'>): string {
    return manifest.engine && manifest.engine !== manifest.minEngine
      ? `Needs FluidCAD ${manifest.minEngine} or newer (packed on ${manifest.engine}).`
      : `Needs FluidCAD ${manifest.minEngine} or newer.`;
  }

  private static count(n: number, one: string, many = `${one}s`): string {
    return `${n} ${n === 1 ? one : many}`;
  }
}
