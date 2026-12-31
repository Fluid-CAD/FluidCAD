import type { CommandCatalogEntry, PackageRef, WorkspaceCatalog, WorkspaceCatalogEntry } from '../api';
import { ICON_PUZZLE, ICON_REFRESH } from '../ui/icons';
import type { CommandHandle, CommandRegistry } from './commands';
import { WORKSPACE_PERMISSIONS, type WorkspacePermission } from './frame-bridge';
import { FramedWorkspace, type FramedWorkspaceDeps, type FramedWorkspaceNewDocuments } from './framed-workspace';
import type { PackageDataChange, PackageDataClient } from './package-data-client';
import { WorkspacePicks } from './workspace-picks';
import type { WorkspaceCommandSpec, WorkspaceHandle, WorkspaceLauncher, WorkspaceSceneKind, WorkspaceSpec } from './workspace';
import { DEFAULT_SPLIT, type WorkspaceHost } from './workspace-host';
import type { PackageToolbar } from './package-toolbar';

/** The page's kinds of file as a workspace's new documents need them (WP D3). */
export type ContributedDocumentKinds = Pick<FramedWorkspaceNewDocuments, 'create' | 'open'> & {
  /** Every kind of file the page knows now (`FileKinds.list`); a package's kind of document is keyed, `@acme/kerf:quote`. */
  list(): readonly { id: string; suffix: string; role: string }[];
};

/** What the page lends the packages' workspaces and commands. */
export type ContributedWorkspacesDeps = {
  /** `GET /api/workspaces/catalog`: null when the server can't answer, which leaves the page as it is. */
  fetchCatalog(): Promise<WorkspaceCatalog | null>;
  /** Where a package path of a package is served on the sandboxed route (`/api/package-ui/…`); `ref` null for the project's own. */
  pageUrl(ref: PackageRef | null, packagePath: string): string;
  /** Where an icon a workspace or a command declares is served: its keyed id, the package path, its package. */
  iconUrl(key: string, packagePath: string, ref: PackageRef | null): string;
  /** A file's path from the project's root, at once: what a frame is told of the file on screen. */
  relativePath(absPath: string): string | null;
  /** The model file on screen, absolute; null with none: what a frame is told of an assembly's file, whose scene has no render. */
  sceneFile(): string | null;
  sceneKind(): WorkspaceSceneKind | null;
  sceneFacts(): readonly string[] | null;
  /** The Export dialog on one of the engine's outputs: what a command's `run.output` does. */
  openOutput(id: string, args?: Record<string, unknown>): void;
  /** How a workspace hands the user a file it made (`files.save`); absent, it can't. */
  deliver?: FramedWorkspaceDeps['deliver'];
  /** How a workspace puts text on the clipboard (`clipboard.write`); absent, it can't. */
  copyText?: FramedWorkspaceDeps['copyText'];
  /** How a workspace prints a document of its own (`page.print`); absent, it can't. */
  print?: FramedWorkspaceDeps['print'];
  /** The main toolbar's buttons for the commands that name a group; absent, none has a button. */
  toolbar?: PackageToolbar;
  /** Where a frame reads the app's theme; default the page's own. */
  theme?: FramedWorkspaceDeps['theme'];
  /** How a workspace a document's tab opened reads and writes that document; absent, it can't. */
  documents?: FramedWorkspaceDeps['documents'];
  /**
   * The package data store (WP D2): each workspace granted `files` is lent
   * it bound to its own package; absent, none can keep files.
   */
  data?: Pick<PackageDataClient, 'bind'>;
  /**
   * The page's kinds of file, and how it makes and opens one (WP D3): each
   * workspace granted `files` makes documents of its own package's kinds
   * with it; absent, none can.
   */
  documentKinds?: ContributedDocumentKinds;
  /** The part picker and the descriptions of picks (WP 5.10); absent, a workspace can ask for neither. */
  parts?: FramedWorkspaceDeps['parts'];
  /** Opens a model file's tab: what `model.open` does with a pick of the project's own (WP F2); absent, it is refused. */
  openModel?: FramedWorkspaceDeps['openModel'];
  /** Puts the assembly on screen back as it opens: what `model.resetPose` does; absent, it is refused. */
  resetPose?: FramedWorkspaceDeps['resetPose'];
  /** Pictures and parameters of the model on screen (WP 5.11a), for the workspaces granted `scene:read`; absent, none can ask. */
  model?: FramedWorkspaceDeps['model'];
  /** The catalog was put on the page: a document's tab that waited for its workspace finds it now. */
  onApplied?(): void;
};

/** A workspace of the catalog on the page: its launcher, and its workspace unless the catalog refuses it. */
type HeldWorkspace = {
  /** The declaration it was put on the page from, as text: a refresh compares it. */
  signature: string;
  entry: WorkspaceCatalogEntry;
  /** Null when its package can't be used here, or the page could not take it. */
  handle: WorkspaceHandle<FramedWorkspace> | null;
  /** The command that toggles it, in Quick Find; null for a workspace of the `full` slot, which its document opens. */
  launcher: CommandHandle | null;
};

/** A command of the catalog on the page. */
type HeldCommand = {
  signature: string;
  entry: CommandCatalogEntry;
  handle: CommandHandle;
  /** Takes its toolbar button off the bar; null when it has none. */
  unplace: (() => void) | null;
};

/**
 * The host's own title bar button on a workspace of the open project's own
 * package: its author edits the page and loads it again. Not a plain id, so
 * no button a package declares can have it.
 */
const RELOAD_BUTTON: WorkspaceCommandSpec = {
  id: 'fluidcad:reload',
  title: 'Load the page again, with your changes to ui/',
  label: 'Reload',
  icon: ICON_REFRESH,
};

/**
 * The workspaces and commands of the project's packages on the page (plan
 * 2.11, WP 5.3c), from the workspace catalog (`GET /api/workspaces/catalog`): what
 * the project pins, the library's packages it does not pin (D14) and the
 * open project's own package, read without running any of their code.
 *
 * - Each workspace is a {@link FramedWorkspace} on its page, registered with the
 *   host under its keyed id (`@acme/nest:sheets`), with its title bar
 *   buttons drawn from its icons. Its launcher is a command, toggled from
 *   Quick Find under the package's name (`workspace:<key>`), and from the side
 *   rail when the workspace asks for a button there. While the scene lacks
 *   what the workspace waits on, the launcher is off and says so.
 * - Each top-level command is a command of the page (`command:<key>`),
 *   with a toolbar button when it names a group ({@link PackageToolbar}):
 *   it opens its workspace with `{ command, args }`, or the Export dialog on an
 *   output. It is off, saying why, while its workspace's launcher is.
 * - A package the catalog says can't be used here (`problem`) has its
 *   launchers and commands listed and off, saying why, and no workspace.
 * - Shortcuts are bound through the registry, which gives a package's
 *   keys way to the app's, and orders the packages as the catalog does
 *   ({@link packageOrder}).
 *
 * {@link refresh} reads the catalog again and changes only what changed: a
 * declaration that is the same keeps its workspace, its frame and its state; a
 * changed one (another version, another page) is replaced; one gone takes
 * its workspace, launcher, commands, buttons and keys off the page.
 */
export class ContributedWorkspaces {
  /**
   * What the packages' workspaces were given by the part picker, by workspace and
   * document: the one store every framed workspace keeps its frame's picks in
   * (WP 5.10), where the off-screen build (WP 5.11b.4) finds a workspace's
   * grant. It keeps them past the frame and the page (WP 5.12), in the
   * page's `localStorage` for the project, read once its root is known.
   * The page tells it of the files renamed and deleted.
   */
  readonly picks = new WorkspacePicks(WorkspacePicks.pageStorage());
  private readonly workspaces = new Map<string, HeldWorkspace>();
  private readonly commandsHeld = new Map<string, HeldCommand>();
  /** Counts refreshes: only the last one asked for is put on the page. */
  private ticket = 0;
  private syncing = false;
  /** The pages of the project's own package load again when this runs out: changes under `ui/` settle first. */
  private reloadTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * How long changes under `ui/` are let settle before the pages load again:
   * a build that writes the page (`vite build --watch`) writes several files.
   */
  static readonly RELOAD_DELAY_MS = 300;

  constructor(
    private readonly host: WorkspaceHost,
    private readonly commands: CommandRegistry,
    private readonly deps: ContributedWorkspacesDeps,
  ) {
    // A workspace's launcher refused or let go: the commands that open the workspace follow it.
    commands.subscribe(() => this.syncBlocks());
    // The picks the workspaces hold, read before any workspace's memory is (the host reads those once the root is known too).
    void host.projectRoot.then(root => this.picks.load(root));
  }

  /** The command id of a workspace's launcher: `workspace:@acme/nest:sheets`. */
  static launcherId(key: string): string {
    return `workspace:${key}`;
  }

  /** The command id of a package's command: `command:@acme/nest:nest`. */
  static commandId(key: string): string {
    return `command:${key}`;
  }

  /** The package a keyed id names: `@acme/nest:sheets` → `@acme/nest`. */
  static packageOf(key: string): string {
    const at = key.lastIndexOf(':');
    return at < 0 ? key : key.slice(0, at);
  }

  /**
   * How a workspace of `packageName` makes documents: of that package's own
   * kinds only, read when asked, so kinds that came or went since are seen.
   */
  static newDocumentsOf(packageName: string, kinds: ContributedDocumentKinds): FramedWorkspaceNewDocuments {
    return {
      suffixOf: (id) => kinds.list().find(kind => kind.role === 'document' && kind.id === `${packageName}:${id}`)?.suffix ?? null,
      create: (path, text) => kinds.create(path, text),
      open: (absPath) => kinds.open(absPath),
    };
  }

  /** The plain id in a keyed id: `@acme/nest:nest` → `nest`. */
  static plainIdOf(key: string): string {
    return key.slice(key.lastIndexOf(':') + 1);
  }

  /**
   * The packages of a catalog in the order their shortcuts win, the first
   * first: the catalog's own (`WorkspaceCatalog.of` on the server), the
   * project's pins by name, then the library's packages by name, then the
   * open project's own.
   */
  static packageOrder(catalog: WorkspaceCatalog): string[] {
    const tiers = new Map<string, number>();
    for (const entry of [...catalog.workspaces, ...catalog.commands]) {
      const name = ContributedWorkspaces.packageOf(entry.id);
      if (!tiers.has(name)) {
        tiers.set(name, entry.package === null ? 2 : entry.package.availability === 'library' ? 1 : 0);
      }
    }
    return [...tiers.entries()]
      .sort(([a, tierA], [b, tierB]) => tierA - tierB || (a < b ? -1 : a > b ? 1 : 0))
      .map(([name]) => name);
  }

  /**
   * The workspace's spec, as the host seats it: the keyed id, the package, the
   * buttons and the rail picture as images (`iconOf` makes a package path
   * an URL), and a close button named after the title. A workspace of the open
   * project's own package has a Reload button too.
   */
  static specOf(entry: WorkspaceCatalogEntry, iconOf: (packagePath: string) => string): WorkspaceSpec {
    const buttons: WorkspaceCommandSpec[] = (entry.commands ?? []).map(button => ({
      id: button.id,
      title: button.title,
      // A package's label is the text beside its icon, as the package's docs say, and its name in Quick Find.
      ...(button.label !== undefined ? { label: button.label, showLabel: true } : {}),
      iconSrc: iconOf(button.icon),
      ...(button.toggle === true ? { toggle: true } : {}),
      ...(button.hidden === true ? { hidden: true } : {}),
      ...(button.keywords !== undefined ? { keywords: button.keywords } : {}),
      ...(button.shortcut !== undefined ? { shortcut: button.shortcut } : {}),
    }));
    if (entry.package === null) {
      buttons.push(RELOAD_BUTTON);
    }
    const scenes = (entry.scenes ?? []).filter((kind): kind is 'part' | 'assembly' => kind === 'part' || kind === 'assembly');
    return {
      id: entry.id,
      title: entry.title,
      slot: entry.slot === 'full' ? 'full' : 'split',
      ...(entry.follows === 'project' ? { follows: 'project' } : {}),
      ...(entry.scenes !== undefined ? { scenes } : {}),
      ...(entry.when !== undefined ? { when: entry.when } : {}),
      ...(entry.whenMissing !== undefined ? { whenMissing: entry.whenMissing } : {}),
      commands: buttons,
      split: {
        ratio: entry.split?.ratio ?? DEFAULT_SPLIT.ratio,
        stackedRatio: entry.split?.stackedRatio ?? DEFAULT_SPLIT.stackedRatio,
      },
      closeTitle: `Close ${entry.title}`,
      package: ContributedWorkspaces.packageOf(entry.id),
      ...(entry.rail === true ? { rail: true } : {}),
      ...(entry.icon !== undefined ? { iconSrc: iconOf(entry.icon) } : {}),
    };
  }

  /**
   * `absPath` from the project's `root`, with forward slashes; null when
   * the root is not known yet, or the file is outside it.
   */
  static relativeTo(root: string | null, absPath: string): string | null {
    if (!root) {
      return null;
    }
    const base = root.replace(/\\/g, '/').replace(/\/+$/, '');
    const path = absPath.replace(/\\/g, '/');
    return path.startsWith(`${base}/`) ? path.slice(base.length + 1) : null;
  }

  /** Whether a file, from the project's root, is under `ui/`: the folder a workspace of the project's own package is served from. */
  static isUiFile(path: string): boolean {
    return path.replace(/\\/g, '/').startsWith('ui/');
  }

  /**
   * A file of the project was added, changed or removed (`path` from the
   * project's root). One under `ui/` is the page of a workspace of the open
   * project's own package, or what the page loads: once the changes have
   * settled ({@link RELOAD_DELAY_MS}), each such workspace that is open
   * loads its page again, as its Reload button does. An installed package's
   * workspaces never do: their pages are the version that was packed, and
   * read-only.
   */
  fileChanged(path: string): void {
    if (!ContributedWorkspaces.isUiFile(path) || ![...this.workspaces.values()].some(held => held.entry.package === null)) {
      return;
    }
    if (this.reloadTimer !== null) {
      clearTimeout(this.reloadTimer);
    }
    this.reloadTimer = setTimeout(() => {
      this.reloadTimer = null;
      for (const held of this.workspaces.values()) {
        if (held.entry.package === null && held.handle?.isOpen) {
          held.handle.instance.reload();
        }
      }
    }, ContributedWorkspaces.RELOAD_DELAY_MS);
  }

  /**
   * Files of a package's own folder changed on disk (`package-data-changed`):
   * each workspace of that package on the page is told, and tells its frame
   * what it was not the writer of ({@link FramedWorkspace.filesChanged}).
   */
  dataChanged(change: PackageDataChange): void {
    if (typeof change?.package !== 'string' || !Array.isArray(change.paths)) {
      return;
    }
    for (const [key, held] of this.workspaces) {
      if (ContributedWorkspaces.packageOf(key) === change.package) {
        held.handle?.instance.filesChanged(change.scope, change.paths);
      }
    }
  }

  /** The workspace of a keyed id on the page; null when there is none (gone, or refused). */
  workspace(key: string): WorkspaceHandle<FramedWorkspace> | null {
    return this.workspaces.get(key)?.handle ?? null;
  }

  /**
   * Read the catalog and put it on the page: what is new is added, what
   * changed is replaced, what is gone is taken off, and what is the same is
   * not touched. Never throws; a catalog that can't be read leaves the page
   * as it is.
   */
  async refresh(): Promise<void> {
    const ticket = ++this.ticket;
    let catalog: WorkspaceCatalog | null;
    try {
      catalog = await this.deps.fetchCatalog();
    } catch {
      catalog = null;
    }
    if (ticket !== this.ticket || catalog === null) {
      return;
    }
    this.apply(catalog);
  }

  private apply(catalog: WorkspaceCatalog): void {
    // The order first, so the keys registered next are settled by it.
    this.commands.setPackageOrder(ContributedWorkspaces.packageOrder(catalog));
    const workspaces = new Map<string, WorkspaceCatalogEntry>();
    for (const entry of catalog.workspaces) {
      if (ContributedWorkspaces.isEntry(entry) && typeof entry.entry === 'string') {
        workspaces.set(entry.id, entry);
      }
    }
    const commands = new Map<string, CommandCatalogEntry>();
    for (const entry of catalog.commands) {
      if (ContributedWorkspaces.isEntry(entry) && typeof entry.run === 'object' && entry.run !== null) {
        commands.set(entry.id, entry);
      }
    }
    // Off the page first what is gone or changed, so what replaces it finds its ids free.
    for (const [key, held] of [...this.workspaces]) {
      const next = workspaces.get(key);
      if (!next || JSON.stringify(next) !== held.signature) {
        this.dropWorkspace(key, held);
      }
    }
    for (const [key, held] of [...this.commandsHeld]) {
      const next = commands.get(key);
      if (!next || JSON.stringify(next) !== held.signature) {
        this.dropCommand(key, held);
      }
    }
    for (const entry of workspaces.values()) {
      if (!this.workspaces.has(entry.id)) {
        this.workspaces.set(entry.id, this.addWorkspace(entry));
      }
    }
    for (const entry of commands.values()) {
      if (!this.commandsHeld.has(entry.id)) {
        this.commandsHeld.set(entry.id, this.addCommand(entry));
      }
    }
    this.syncBlocks();
    this.deps.onApplied?.();
  }

  private addWorkspace(entry: WorkspaceCatalogEntry): HeldWorkspace {
    const signature = JSON.stringify(entry);
    const name = ContributedWorkspaces.packageOf(entry.id);
    const iconOf = (packagePath: string) => this.deps.iconUrl(entry.id, packagePath, entry.package);
    let launcher: CommandHandle | null = null;
    // What the host drives: the launcher's pressed state and its refusal.
    const binding: WorkspaceLauncher = {
      setActive: active => launcher?.setPressed(active),
      setBlocked: reason => launcher?.setBlocked(reason),
    };
    // A workspace of the full slot is a document's: its tab opens it, not a
    // launcher. A split workspace may be a document's too, and keeps its
    // launcher: the two open the same workspace (`WorkspaceHost.openForDocument`).
    if (entry.slot !== 'full') {
      const scenes = entry.scenes ?? [];
      launcher = this.commands.register({
        id: ContributedWorkspaces.launcherId(entry.id),
        title: entry.title,
        bench: name,
        package: name,
        toggle: true,
        ...(entry.icon !== undefined ? { iconSrc: iconOf(entry.icon) } : { icon: ICON_PUZZLE }),
        keywords: ['workspace', name],
        // A workspace for one kind of scene is offered on that bench only.
        ...(scenes.length === 1 ? { context: scenes[0] } : {}),
      }, () => binding.onClick?.());
    }
    if (entry.problem !== undefined) {
      launcher?.setBlocked(entry.problem);
      return { signature, entry, handle: null, launcher };
    }
    const permissions = (entry.permissions ?? []).filter((name): name is WorkspacePermission => (WORKSPACE_PERMISSIONS as readonly string[]).includes(name));
    let handle: WorkspaceHandle<FramedWorkspace>;
    try {
      handle = this.host.register(ContributedWorkspaces.specOf(entry, iconOf), FramedWorkspace.module({
        url: this.deps.pageUrl(entry.package, entry.entry),
        permissions,
        relativePath: absPath => this.deps.relativePath(absPath),
        sceneFile: () => this.deps.sceneFile(),
        sceneKind: () => this.deps.sceneKind(),
        sceneFacts: () => this.deps.sceneFacts(),
        ...(entry.package === null ? { reload: RELOAD_BUTTON.id } : {}),
        ...(this.deps.theme ? { theme: this.deps.theme } : {}),
        ...(this.deps.deliver ? { deliver: this.deps.deliver } : {}),
        ...(this.deps.copyText ? { copyText: this.deps.copyText } : {}),
        ...(this.deps.print ? { print: this.deps.print } : {}),
        ...(this.deps.documents ? { documents: this.deps.documents } : {}),
        // The folders of the workspace's own package, by the name its keyed id
        // carries (the project's own package's too): the frame never names one.
        ...(this.deps.data && permissions.includes('files') ? { data: this.deps.data.bind(name) } : {}),
        // And the documents it makes: of the same package's kinds (decision D7).
        ...(this.deps.documentKinds && permissions.includes('files')
          ? { newDocuments: ContributedWorkspaces.newDocumentsOf(name, this.deps.documentKinds) }
          : {}),
        ...(this.deps.parts ? { parts: this.deps.parts } : {}),
        ...(this.deps.openModel ? { openModel: this.deps.openModel } : {}),
        ...(this.deps.resetPose ? { resetPose: this.deps.resetPose } : {}),
        ...(this.deps.model ? { model: this.deps.model } : {}),
        picks: this.picks,
        pickButtons: ContributedWorkspaces.pickButtonsOf(entry),
      }));
    } catch (err) {
      // Never out of a refresh: the workspace is listed, off, saying so.
      console.warn(`FluidCAD: the workspace ${entry.id} could not be added:`, err);
      launcher?.setBlocked(`${entry.title} could not be added to the page.`);
      return { signature, entry, handle: null, launcher };
    }
    if (launcher) {
      handle.bindLauncher(binding);
    }
    return { signature, entry, handle, launcher };
  }

  private dropWorkspace(key: string, held: HeldWorkspace): void {
    this.workspaces.delete(key);
    held.handle?.dispose();
    held.launcher?.remove();
  }

  private addCommand(entry: CommandCatalogEntry): HeldCommand {
    const signature = JSON.stringify(entry);
    const name = ContributedWorkspaces.packageOf(entry.id);
    const id = ContributedWorkspaces.commandId(entry.id);
    const iconSrc = entry.icon !== undefined ? this.deps.iconUrl(entry.id, entry.icon, entry.package) : undefined;
    const handle = this.commands.register({
      id,
      title: entry.title,
      ...(entry.tip !== undefined ? { tip: entry.tip } : {}),
      bench: name,
      package: name,
      ...(iconSrc !== undefined ? { iconSrc } : { icon: ICON_PUZZLE }),
      ...(entry.keywords !== undefined ? { keywords: entry.keywords } : {}),
      ...(entry.context === 'part' || entry.context === 'assembly' ? { context: entry.context } : {}),
      ...(entry.shortcut !== undefined ? { shortcut: entry.shortcut } : {}),
      ...(entry.toolbar !== undefined ? { toolbar: entry.toolbar } : {}),
    }, () => this.run(entry));
    handle.setBlocked(this.blockOf(entry));
    const unplace = entry.toolbar !== undefined && iconSrc !== undefined && this.deps.toolbar
      ? this.deps.toolbar.place({
        command: id,
        package: name,
        group: entry.toolbar,
        iconSrc,
        label: entry.title,
        tip: entry.tip ?? entry.title,
        ...(entry.context === 'part' || entry.context === 'assembly' ? { context: entry.context } : {}),
      })
      : null;
    return { signature, entry, handle, unplace };
  }

  private dropCommand(key: string, held: HeldCommand): void {
    this.commandsHeld.delete(key);
    held.unplace?.();
    held.handle.remove();
  }

  /** What a command does: open its workspace, told which command and with what, or the Export dialog on an output. */
  private run(entry: CommandCatalogEntry): void {
    const { run } = entry;
    if ('workspace' in run) {
      this.workspaces.get(run.workspace)?.handle?.open({ command: ContributedWorkspaces.plainIdOf(entry.id), args: run.args ?? null });
    } else if ('output' in run && typeof run.output === 'string') {
      const args = run.args;
      this.deps.openOutput(run.output, typeof args === 'object' && args !== null && !Array.isArray(args) ? args as Record<string, unknown> : undefined);
    }
  }

  /** Why a command is off now: its package's problem, or its workspace's launcher's refusal. */
  private blockOf(entry: CommandCatalogEntry): string | null {
    if (entry.problem !== undefined) {
      return entry.problem;
    }
    if (!('workspace' in entry.run)) {
      return null;
    }
    const workspace = this.workspaces.get(entry.run.workspace);
    if (!workspace) {
      return `${entry.title} opens a workspace that is not here.`;
    }
    if (workspace.entry.slot === 'full') {
      return `${workspace.entry.title} opens with a document of its kind.`;
    }
    return workspace.launcher?.blocked ?? null;
  }

  /** Each command as its workspace's launcher is now. */
  private syncBlocks(): void {
    if (this.syncing) {
      return;
    }
    this.syncing = true;
    try {
      for (const held of this.commandsHeld.values()) {
        held.handle.setBlocked(this.blockOf(held.entry));
      }
    } finally {
      this.syncing = false;
    }
  }

  /** The title bar buttons of a workspace that open the part picker, by id, with the `pick` each declares. */
  static pickButtonsOf(entry: WorkspaceCatalogEntry): Record<string, unknown> {
    const buttons: Record<string, unknown> = {};
    for (const button of entry.commands ?? []) {
      if (button.pick !== undefined && button.pick !== null) {
        buttons[button.id] = button.pick;
      }
    }
    return buttons;
  }

  /** An entry of the catalog with what every one has: a keyed id and a title. */
  private static isEntry(entry: unknown): entry is { id: string; title: string } {
    const record = entry as { id?: unknown; title?: unknown } | null;
    return typeof record === 'object' && record !== null && typeof record.id === 'string' && record.id.includes(':')
      && typeof record.title === 'string';
  }
}
