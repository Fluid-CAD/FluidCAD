import type { CommandCatalogEntry, PackageRef, PanelCatalog, PanelCatalogEntry } from '../api';
import { ICON_PUZZLE, ICON_REFRESH } from '../ui/icons';
import type { CommandHandle, CommandRegistry } from './commands';
import { PANEL_PERMISSIONS, type PanelPermission } from './frame-bridge';
import { FramedPanel, type FramedPanelDeps } from './framed-panel';
import { PanelPicks } from './panel-picks';
import type { PanelCommandSpec, PanelHandle, PanelLauncher, PanelSceneKind, PanelSpec } from './panel';
import { DEFAULT_SPLIT, type PanelHost } from './panel-host';
import type { PackageToolbar } from './package-toolbar';

/** What the page lends the packages' panels and commands. */
export type ContributedPanelsDeps = {
  /** `GET /api/panels/catalog`: null when the server can't answer, which leaves the page as it is. */
  fetchCatalog(): Promise<PanelCatalog | null>;
  /** Where a package path of a package is served on the sandboxed route (`/api/package-ui/…`); `ref` null for the workspace's own. */
  pageUrl(ref: PackageRef | null, packagePath: string): string;
  /** Where an icon a panel or a command declares is served: its keyed id, the package path, its package. */
  iconUrl(key: string, packagePath: string, ref: PackageRef | null): string;
  /** A file's path from the workspace's root, at once: what a frame is told of the file on screen. */
  relativePath(absPath: string): string | null;
  sceneKind(): PanelSceneKind | null;
  sceneFacts(): readonly string[] | null;
  /** The Export dialog on one of the engine's outputs: what a command's `run.output` does. */
  openOutput(id: string, args?: Record<string, unknown>): void;
  /** The main toolbar's buttons for the commands that name a group; absent, none has a button. */
  toolbar?: PackageToolbar;
  /** Where a frame reads the app's theme; default the page's own. */
  theme?: FramedPanelDeps['theme'];
  /** How a panel a document's tab opened reads and writes that document; absent, it can't. */
  documents?: FramedPanelDeps['documents'];
  /** The part picker and the descriptions of picks (WP 5.10); absent, a panel can ask for neither. */
  parts?: FramedPanelDeps['parts'];
  /** Pictures and parameters of the model on screen (WP 5.11a), for the panels granted `scene:read`; absent, none can ask. */
  model?: FramedPanelDeps['model'];
  /** The catalog was put on the page: a document's tab that waited for its panel finds it now. */
  onApplied?(): void;
};

/** A panel of the catalog on the page: its launcher, and its panel unless the catalog refuses it. */
type HeldPanel = {
  /** The declaration it was put on the page from, as text: a refresh compares it. */
  signature: string;
  entry: PanelCatalogEntry;
  /** Null when its package can't be used here, or the page could not take it. */
  handle: PanelHandle<FramedPanel> | null;
  /** The command that toggles it, in Quick Find; null for a panel of the `full` slot, which its document opens. */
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
 * The host's own title bar button on a panel of the open workspace's own
 * package: its author edits the page and loads it again. Not a plain id, so
 * no button a package declares can have it.
 */
const RELOAD_BUTTON: PanelCommandSpec = {
  id: 'fluidcad:reload',
  title: 'Load the page again, with your changes to ui/',
  label: 'Reload',
  icon: ICON_REFRESH,
};

/**
 * The panels and commands of the workspace's packages on the page (plan
 * 2.11, WP 5.3c), from the panel catalog (`GET /api/panels/catalog`): what
 * the project pins, the library's packages it does not pin (D14) and the
 * open workspace's own package, read without running any of their code.
 *
 * - Each panel is a {@link FramedPanel} on its page, registered with the
 *   host under its keyed id (`@acme/nest:sheets`), with its title bar
 *   buttons drawn from its icons. Its launcher is a command, toggled from
 *   Quick Find under the package's name (`panel:<key>`), and from the side
 *   rail when the panel asks for a button there. While the scene lacks
 *   what the panel waits on, the launcher is off and says so.
 * - Each top-level command is a command of the page (`command:<key>`),
 *   with a toolbar button when it names a group ({@link PackageToolbar}):
 *   it opens its panel with `{ command, args }`, or the Export dialog on an
 *   output. It is off, saying why, while its panel's launcher is.
 * - A package the catalog says can't be used here (`problem`) has its
 *   launchers and commands listed and off, saying why, and no panel.
 * - Shortcuts are bound through the registry, which gives a package's
 *   keys way to the app's, and orders the packages as the catalog does
 *   ({@link packageOrder}).
 *
 * {@link refresh} reads the catalog again and changes only what changed: a
 * declaration that is the same keeps its panel, its frame and its state; a
 * changed one (another version, another page) is replaced; one gone takes
 * its panel, launcher, commands, buttons and keys off the page.
 */
export class ContributedPanels {
  /**
   * What the packages' panels were given by the part picker, by panel and
   * document: the one store every framed panel keeps its frame's picks in
   * (WP 5.10), where the off-screen build (WP 5.11b.4) finds a panel's
   * grant. It keeps them past the frame and the page (WP 5.12), in the
   * page's `localStorage` for the workspace, read once its root is known.
   * The page tells it of the files renamed and deleted.
   */
  readonly picks = new PanelPicks(PanelPicks.pageStorage());
  private readonly panels = new Map<string, HeldPanel>();
  private readonly commandsHeld = new Map<string, HeldCommand>();
  /** Counts refreshes: only the last one asked for is put on the page. */
  private ticket = 0;
  private syncing = false;

  constructor(
    private readonly host: PanelHost,
    private readonly commands: CommandRegistry,
    private readonly deps: ContributedPanelsDeps,
  ) {
    // A panel's launcher refused or let go: the commands that open the panel follow it.
    commands.subscribe(() => this.syncBlocks());
    // The picks the workspace's panels hold, read before any panel's memory is (the host reads those once the root is known too).
    void host.workspaceRoot.then(root => this.picks.load(root));
  }

  /** The command id of a panel's launcher: `panel:@acme/nest:sheets`. */
  static launcherId(key: string): string {
    return `panel:${key}`;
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

  /** The plain id in a keyed id: `@acme/nest:nest` → `nest`. */
  static plainIdOf(key: string): string {
    return key.slice(key.lastIndexOf(':') + 1);
  }

  /**
   * The packages of a catalog in the order their shortcuts win, the first
   * first: the catalog's own (`PanelCatalog.of` on the server), the
   * project's pins by name, then the library's packages by name, then the
   * open workspace's own.
   */
  static packageOrder(catalog: PanelCatalog): string[] {
    const tiers = new Map<string, number>();
    for (const entry of [...catalog.panels, ...catalog.commands]) {
      const name = ContributedPanels.packageOf(entry.id);
      if (!tiers.has(name)) {
        tiers.set(name, entry.package === null ? 2 : entry.package.availability === 'library' ? 1 : 0);
      }
    }
    return [...tiers.entries()]
      .sort(([a, tierA], [b, tierB]) => tierA - tierB || (a < b ? -1 : a > b ? 1 : 0))
      .map(([name]) => name);
  }

  /**
   * The panel's spec, as the host seats it: the keyed id, the package, the
   * buttons and the rail picture as images (`iconOf` makes a package path
   * an URL), and a close button named after the title. A panel of the open
   * workspace's own package has a Reload button too.
   */
  static specOf(entry: PanelCatalogEntry, iconOf: (packagePath: string) => string): PanelSpec {
    const buttons: PanelCommandSpec[] = (entry.commands ?? []).map(button => ({
      id: button.id,
      title: button.title,
      ...(button.label !== undefined ? { label: button.label } : {}),
      iconSrc: iconOf(button.icon),
      ...(button.toggle === true ? { toggle: true } : {}),
      ...(button.keywords !== undefined ? { keywords: button.keywords } : {}),
      ...(button.shortcut !== undefined ? { shortcut: button.shortcut } : {}),
    }));
    if (entry.package === null) {
      buttons.push(RELOAD_BUTTON);
    }
    const scenes = (entry.scenes ?? []).filter((kind): kind is PanelSceneKind => kind === 'part' || kind === 'assembly');
    return {
      id: entry.id,
      title: entry.title,
      slot: entry.slot === 'full' ? 'full' : 'split',
      ...(entry.scenes !== undefined ? { scenes } : {}),
      ...(entry.when !== undefined ? { when: entry.when } : {}),
      ...(entry.whenMissing !== undefined ? { whenMissing: entry.whenMissing } : {}),
      commands: buttons,
      split: {
        ratio: entry.split?.ratio ?? DEFAULT_SPLIT.ratio,
        stackedRatio: entry.split?.stackedRatio ?? DEFAULT_SPLIT.stackedRatio,
      },
      closeTitle: `Close ${entry.title}`,
      package: ContributedPanels.packageOf(entry.id),
      ...(entry.rail === true ? { rail: true } : {}),
      ...(entry.icon !== undefined ? { iconSrc: iconOf(entry.icon) } : {}),
    };
  }

  /**
   * `absPath` from the workspace's `root`, with forward slashes; null when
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

  /** The panel of a keyed id on the page; null when there is none (gone, or refused). */
  panel(key: string): PanelHandle<FramedPanel> | null {
    return this.panels.get(key)?.handle ?? null;
  }

  /**
   * Read the catalog and put it on the page: what is new is added, what
   * changed is replaced, what is gone is taken off, and what is the same is
   * not touched. Never throws; a catalog that can't be read leaves the page
   * as it is.
   */
  async refresh(): Promise<void> {
    const ticket = ++this.ticket;
    let catalog: PanelCatalog | null;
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

  private apply(catalog: PanelCatalog): void {
    // The order first, so the keys registered next are settled by it.
    this.commands.setPackageOrder(ContributedPanels.packageOrder(catalog));
    const panels = new Map<string, PanelCatalogEntry>();
    for (const entry of catalog.panels) {
      if (ContributedPanels.isEntry(entry) && typeof entry.entry === 'string') {
        panels.set(entry.id, entry);
      }
    }
    const commands = new Map<string, CommandCatalogEntry>();
    for (const entry of catalog.commands) {
      if (ContributedPanels.isEntry(entry) && typeof entry.run === 'object' && entry.run !== null) {
        commands.set(entry.id, entry);
      }
    }
    // Off the page first what is gone or changed, so what replaces it finds its ids free.
    for (const [key, held] of [...this.panels]) {
      const next = panels.get(key);
      if (!next || JSON.stringify(next) !== held.signature) {
        this.dropPanel(key, held);
      }
    }
    for (const [key, held] of [...this.commandsHeld]) {
      const next = commands.get(key);
      if (!next || JSON.stringify(next) !== held.signature) {
        this.dropCommand(key, held);
      }
    }
    for (const entry of panels.values()) {
      if (!this.panels.has(entry.id)) {
        this.panels.set(entry.id, this.addPanel(entry));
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

  private addPanel(entry: PanelCatalogEntry): HeldPanel {
    const signature = JSON.stringify(entry);
    const name = ContributedPanels.packageOf(entry.id);
    const iconOf = (packagePath: string) => this.deps.iconUrl(entry.id, packagePath, entry.package);
    let launcher: CommandHandle | null = null;
    // What the host drives: the launcher's pressed state and its refusal.
    const binding: PanelLauncher = {
      setActive: active => launcher?.setPressed(active),
      setBlocked: reason => launcher?.setBlocked(reason),
    };
    // A panel of the full slot is a document's: its tab opens it, not a
    // launcher. A split panel may be a document's too, and keeps its
    // launcher: the two open the same panel (`PanelHost.openForDocument`).
    if (entry.slot !== 'full') {
      const scenes = entry.scenes ?? [];
      launcher = this.commands.register({
        id: ContributedPanels.launcherId(entry.id),
        title: entry.title,
        bench: name,
        package: name,
        toggle: true,
        ...(entry.icon !== undefined ? { iconSrc: iconOf(entry.icon) } : { icon: ICON_PUZZLE }),
        keywords: ['panel', name],
        // A panel for one kind of scene is offered on that bench only.
        ...(scenes.length === 1 ? { context: scenes[0] } : {}),
      }, () => binding.onClick?.());
    }
    if (entry.problem !== undefined) {
      launcher?.setBlocked(entry.problem);
      return { signature, entry, handle: null, launcher };
    }
    let handle: PanelHandle<FramedPanel>;
    try {
      handle = this.host.register(ContributedPanels.specOf(entry, iconOf), FramedPanel.module({
        url: this.deps.pageUrl(entry.package, entry.entry),
        permissions: (entry.permissions ?? []).filter((name): name is PanelPermission => (PANEL_PERMISSIONS as readonly string[]).includes(name)),
        relativePath: absPath => this.deps.relativePath(absPath),
        sceneKind: () => this.deps.sceneKind(),
        sceneFacts: () => this.deps.sceneFacts(),
        ...(entry.package === null ? { reload: RELOAD_BUTTON.id } : {}),
        ...(this.deps.theme ? { theme: this.deps.theme } : {}),
        ...(this.deps.documents ? { documents: this.deps.documents } : {}),
        ...(this.deps.parts ? { parts: this.deps.parts } : {}),
        ...(this.deps.model ? { model: this.deps.model } : {}),
        picks: this.picks,
        pickButtons: ContributedPanels.pickButtonsOf(entry),
      }));
    } catch (err) {
      // Never out of a refresh: the panel is listed, off, saying so.
      console.warn(`FluidCAD: the panel ${entry.id} could not be added:`, err);
      launcher?.setBlocked(`${entry.title} could not be added to the page.`);
      return { signature, entry, handle: null, launcher };
    }
    if (launcher) {
      handle.bindLauncher(binding);
    }
    return { signature, entry, handle, launcher };
  }

  private dropPanel(key: string, held: HeldPanel): void {
    this.panels.delete(key);
    held.handle?.dispose();
    held.launcher?.remove();
  }

  private addCommand(entry: CommandCatalogEntry): HeldCommand {
    const signature = JSON.stringify(entry);
    const name = ContributedPanels.packageOf(entry.id);
    const id = ContributedPanels.commandId(entry.id);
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

  /** What a command does: open its panel, told which command and with what, or the Export dialog on an output. */
  private run(entry: CommandCatalogEntry): void {
    const { run } = entry;
    if ('panel' in run) {
      this.panels.get(run.panel)?.handle?.open({ command: ContributedPanels.plainIdOf(entry.id), args: run.args ?? null });
    } else if ('output' in run && typeof run.output === 'string') {
      const args = run.args;
      this.deps.openOutput(run.output, typeof args === 'object' && args !== null && !Array.isArray(args) ? args as Record<string, unknown> : undefined);
    }
  }

  /** Why a command is off now: its package's problem, or its panel's launcher's refusal. */
  private blockOf(entry: CommandCatalogEntry): string | null {
    if (entry.problem !== undefined) {
      return entry.problem;
    }
    if (!('panel' in entry.run)) {
      return null;
    }
    const panel = this.panels.get(entry.run.panel);
    if (!panel) {
      return `${entry.title} opens a panel that is not here.`;
    }
    if (panel.entry.slot === 'full') {
      return `${panel.entry.title} opens with a document of its kind.`;
    }
    return panel.launcher?.blocked ?? null;
  }

  /** Each command as its panel's launcher is now. */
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

  /** The title bar buttons of a panel that open the part picker, by id, with the `pick` each declares. */
  static pickButtonsOf(entry: PanelCatalogEntry): Record<string, unknown> {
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
