import { toolIndex, type QuickFindTool, type ToolIndex } from '../ui/quick-find/tool-index';
import { formatShortcut, isChord, ShortcutManager, ShortcutTakenError } from '../ui/shortcut-manager';

/**
 * The page's commands (`docs/workspace-panels-plan.md`, 2.6): one
 * declaration per command, which every surface that offers it reads — the
 * toolbar cell, Quick Find, the shortcut, a workspace's title bar button. A
 * surface registers what the command is ({@link CommandSpec}, plain data, as
 * a package's manifest will declare it) and what it does; it drives the
 * command's state through the handle it gets back, and every surface shows
 * that state.
 */

/** The bench a command belongs to: it is offered only while that kind of scene is on screen. */
export type CommandContext = 'part' | 'assembly';

/** What a command declares of itself. */
export type CommandSpec = {
  /**
   * Unique on the page, and stable between sessions (Quick Find's pins keep
   * it): `part:flat-pattern` for a toolbar tool, `flat-pattern.fit` for a
   * workspace's button (`<workspace id>.<command id>`).
   */
  id: string;
  /** Its name: what Quick Find lists it as. */
  title: string;
  /** SVG markup, for a command drawn inline (a workspace's title bar buttons). */
  icon?: string;
  /** An image URL, for a command with a PNG icon (the toolbar's tools). */
  iconSrc?: string;
  /** What it does: a button's tooltip, and Quick Find's line beside the title. Default the title. */
  tip?: string;
  /** Where its button sits: `workspace:<workspace id>` for a workspace's title bar, or the toolbar group of a toolbar tool. */
  toolbar?: string;
  /** A button that stays pressed (Bend extents): it says so with `aria-pressed`. */
  toggle?: boolean;
  /** Listed in Quick Find; default true. */
  quickFind?: boolean;
  /** Where Quick Find says it lives: `Curves`, `Flat pattern`. */
  bench?: string;
  /** More words Quick Find finds it by. */
  keywords?: readonly string[];
  /**
   * A letter chord or a modifier combo, as `ShortcutManager` takes them
   * (`fp`, `mod+shift+e`): bound, not only shown in Quick Find.
   */
  shortcut?: string;
  /** Offered only on this bench; omitted, on every one. */
  context?: CommandContext;
  /**
   * The package that adds it (`@acme/nest`); omitted, the app's own. Its
   * {@link shortcut} gives way to the app's keys, and to another package's
   * that comes first ({@link CommandRegistry.setPackageOrder}): a shortcut
   * that lost is left unbound, and Quick Find says why.
   */
  package?: string;
};

/** What a command does, and when it can be reached: the half of a registration that is code. */
export type CommandBinding = {
  /** Exactly what a press of its button does. */
  run(): void;
  /** Whether its button is on screen now (its toolbar shows it, its workspace is open); default always. */
  isAvailable?(): boolean;
};

/** A registered command, as the surface that registered it drives it. */
export interface CommandHandle {
  readonly spec: CommandSpec;
  /** False while the tool has nothing to work on: offered, greyed. */
  readonly enabled: boolean;
  /** Why the command is refused now, said wherever it is offered; null while it is not. */
  readonly blocked: string | null;
  /** Armed: its dialog is open, its toggle is on. */
  readonly pressed: boolean;
  /** Taken off every surface that offers it. */
  readonly hidden: boolean;
  /** Reachable now: registered, not hidden, on the bench on screen, and its button shown. */
  readonly available: boolean;
  /**
   * Why its {@link CommandSpec.shortcut} is not bound, as Quick Find says
   * it in place of the keys ("Ctrl+S is not bound: FluidCAD uses it."); null
   * while it is bound, and for a command with none.
   */
  readonly shortcutUnbound: string | null;
  /** What a press does; nothing while the command is disabled, blocked or removed. */
  run(): void;
  setEnabled(enabled: boolean): void;
  setBlocked(reason: string | null): void;
  setPressed(pressed: boolean): void;
  setHidden(hidden: boolean): void;
  /** Take the command off the page: out of Quick Find, its shortcut freed. Does nothing the second time. */
  remove(): void;
}

/** Where a registry lists its commands and binds their keys. */
export type CommandRegistryOptions = {
  /** The Quick Find index each command with `quickFind` is listed in. */
  index?: ToolIndex;
  /** The keyboard manager each command's shortcut is bound on; or later, {@link CommandRegistry.bindShortcuts}. */
  shortcuts?: ShortcutManager;
  /** The bench on screen, for the commands that name one; or later, {@link CommandRegistry.setContext}. */
  context?: () => CommandContext | null;
  /**
   * Keys the page answers outside the keyboard manager, which a package's
   * shortcut may not take: the app's own, as much as the manager's.
   */
  reserved?: readonly string[];
};

/**
 * Keys the page answers outside its keyboard manager, which a package's
 * shortcut never takes: the code editor's toggle (a window listener in
 * main.ts, so it works from inside the editor too), and the desktop app's
 * menu (`shell/src/menu.ts`), whose accelerators the shell takes before the
 * page sees the key: its own items, and those of the roles it lists (Cut,
 * Copy, Paste, Select All, the zoom, full screen, the developer tools,
 * Minimize, Hide, Hide Others, Quit).
 */
export const PAGE_RESERVED_SHORTCUTS: readonly string[] = [
  'mod+b',
  'mod+n', 'mod+shift+n', 'mod+o', 'mod+shift+o', 'mod+s', 'mod+alt+s', 'mod+e', 'mod+w', 'mod+shift+w',
  'mod+z', 'mod+shift+z', 'mod+p',
  'mod+x', 'mod+c', 'mod+v', 'mod+a',
  'mod+0', 'mod+=', 'mod+shift+=', 'mod+-',
  'ctrl+meta+f',
  'ctrl+shift+i', 'mod+alt+i',
  'mod+m', 'mod+h', 'mod+alt+h', 'mod+q',
];

/**
 * Every command of the page. It lists each in Quick Find (the
 * {@link ToolIndex}, so the popover and its pins read commands as they
 * read any tool) and binds each shortcut on one {@link ShortcutManager}.
 *
 * A second command under an id takes the place of the first, as a second
 * tool does in the Quick Find index: a toolbar rebuilt after a catalog
 * change registers its tools anew. The first handle then does nothing to
 * the page. Two of the app's commands of different ids may not share a
 * shortcut: the manager throws, and the second command is not registered.
 *
 * A package's command ({@link CommandSpec.package}) never throws for its
 * shortcut. The app's keys always win: the ones its commands hold, the ones
 * bound on the manager directly, the {@link CommandRegistryOptions.reserved}
 * ones, a chord that would make one of those wait, and keys the app binds
 * after the package did, which take them from it. Between packages the
 * order the page gives ({@link setPackageOrder}) decides, then the order of
 * registration. A shortcut that lost is not bound; its command stays, and
 * says why ({@link CommandHandle.shortcutUnbound}). It is bound again as
 * soon as the keys are free.
 */
export class CommandRegistry {
  private readonly entries = new Map<string, RegisteredCommand>();
  /** Each command's bound shortcut, by id: the binding finds the command by id, so a command registered again under its id keeps it. */
  private readonly bound = new Map<string, { keys: string; unbind: () => void }>();
  /** Why a package's command's shortcut is not bound, by id. */
  private readonly unbound = new Map<string, string>();
  private readonly listeners = new Set<() => void>();
  private readonly index: ToolIndex | null;
  private readonly reserved: readonly string[];
  private shortcuts: ShortcutManager | null;
  private chordsWhen: (() => boolean) | null = null;
  private context: () => CommandContext | null;
  /** The packages in the order their shortcuts win, the first first. */
  private packageOrder: readonly string[] = [];
  /** Counts registrations: between two commands of one package, the earlier wins the keys. */
  private registrations = 0;

  constructor(options: CommandRegistryOptions = {}) {
    this.index = options.index ?? null;
    this.shortcuts = options.shortcuts ?? null;
    this.context = options.context ?? (() => null);
    this.reserved = options.reserved ?? [];
  }

  /**
   * Add a command: `binding` is what it does, or an object that also says
   * when it can be reached. Its shortcut is bound at once (an app's command
   * throws when another of the app's has the keys; a package's gives way),
   * and it is in Quick Find unless it says not.
   */
  register(spec: CommandSpec, binding: CommandBinding | (() => void)): CommandHandle {
    const code: CommandBinding = typeof binding === 'function' ? { run: binding } : binding;
    const before = this.bound.get(spec.id)?.keys;
    // First: a refused shortcut leaves the page as it was.
    if (spec.package === undefined) {
      this.bindShortcut(spec);
      this.unbound.delete(spec.id);
    }
    const entry = new RegisteredCommand(this, spec, code, ++this.registrations);
    this.entries.get(spec.id)?.detach();
    this.entries.set(spec.id, entry);
    if (this.index && spec.quickFind !== false) {
      entry.unindex = this.index.register(CommandRegistry.toolOf(entry, code));
    }
    // A package's keys are settled with the others'; an app's command that let keys go may free them for one.
    if (spec.package !== undefined || (before !== undefined && before !== spec.shortcut)) {
      this.claimShortcuts();
    }
    this.emit();
    return entry;
  }

  /**
   * The packages in the order their shortcuts win over each other's, the
   * first first (the workspace catalog's: the project's pins, then the library's
   * packages, then the project's own). A package not named comes after
   * every one named. The shortcuts are bound again by it.
   */
  setPackageOrder(names: readonly string[]): void {
    if (names.length === this.packageOrder.length && names.every((name, i) => name === this.packageOrder[i])) {
      return;
    }
    this.packageOrder = [...names];
    if (this.claimShortcuts()) {
      this.emit();
    }
  }

  get(id: string): CommandHandle | undefined {
    return this.entries.get(id);
  }

  /** Every command's declaration, in the order they were registered. */
  list(): readonly CommandSpec[] {
    return [...this.entries.values()].map(entry => entry.spec);
  }

  /** Hear every registration, removal and change of state; returns the unsubscribe. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Bind every command's shortcut on `manager`, and the shortcuts of those
   * registered later: the page's one manager for keys that hold in every
   * mode (ShortcutManager's one-manager rule). A letter chord holds only
   * while `chordsWhen` does — the page's letters stand down while the
   * sketcher's own chords are live, which live on another manager.
   */
  bindShortcuts(manager: ShortcutManager, options: { chordsWhen?: () => boolean } = {}): void {
    for (const { unbind } of this.bound.values()) {
      unbind();
    }
    this.bound.clear();
    this.unbound.clear();
    this.shortcuts = manager;
    this.chordsWhen = options.chordsWhen ?? null;
    // The app's first: a package's keys give way to them whatever the order.
    for (const entry of this.entries.values()) {
      if (entry.spec.package === undefined) {
        this.bindShortcut(entry.spec);
      }
    }
    this.claimShortcuts();
    this.emit();
  }

  /** Where the registry learns the bench on screen, for the commands that name one. */
  setContext(source: () => CommandContext | null): void {
    this.context = source;
    this.emit();
  }

  /** @internal Whether a command's bench is on screen. */
  inContext(spec: CommandSpec): boolean {
    return spec.context === undefined || this.context() === spec.context;
  }

  /** @internal A command left the page, or another took its id. */
  forget(entry: RegisteredCommand): void {
    if (this.entries.get(entry.spec.id) !== entry) {
      return;
    }
    this.entries.delete(entry.spec.id);
    this.unbound.delete(entry.spec.id);
    const bound = this.bound.get(entry.spec.id);
    if (bound) {
      bound.unbind();
      this.bound.delete(entry.spec.id);
      // Keys freed: a package's shortcut that lost them may have them now.
      this.claimShortcuts();
    }
    this.emit();
  }

  /** @internal Why the command's shortcut is not bound; null while it is, or it has none. */
  unboundReason(entry: RegisteredCommand): string | null {
    return this.entries.get(entry.spec.id) === entry ? this.unbound.get(entry.spec.id) ?? null : null;
  }

  /** @internal */
  emit(): void {
    for (const listener of [...this.listeners]) {
      listener();
    }
  }

  /**
   * Bind the command's keys, finding the command by id when they are
   * pressed; a binding of the same keys under the id stays as it is.
   * Throws, changing nothing, when another command holds the keys. The
   * app's commands' keys: they take keys a package's command holds.
   */
  private bindShortcut(spec: CommandSpec): void {
    const current = this.bound.get(spec.id);
    if (current && current.keys === spec.shortcut) {
      return;
    }
    if (spec.shortcut && this.shortcuts) {
      const keys = spec.shortcut;
      const unbind = this.shortcuts.register(keys, () => this.entries.get(spec.id)?.run(), { when: this.whenOf(spec.id, keys) });
      current?.unbind();
      this.bound.set(spec.id, { keys, unbind });
    } else if (current) {
      current.unbind();
      this.bound.delete(spec.id);
    }
  }

  /** While the keys of command `id` run it: it can be reached and run, and a letter chord while the page's letters are live. */
  private whenOf(id: string, keys: string): () => boolean {
    return () => {
      const entry = this.entries.get(id);
      return entry !== undefined && entry.available && entry.runnable
        && (!isChord(keys) || this.chordsWhen === null || this.chordsWhen());
    };
  }

  /**
   * Settle the packages' shortcuts: in the packages' order, then the order
   * of registration, each command keeps the keys it holds or takes them,
   * unless an earlier one has them, the app has them or keys they would
   * contend with, or they are reserved; one that lost is unbound, saying
   * why. Never throws. Returns whether anything changed.
   */
  private claimShortcuts(): boolean {
    let changed = false;
    const release = (id: string) => {
      const held = this.bound.get(id);
      if (held) {
        held.unbind();
        this.bound.delete(id);
        changed = true;
      }
    };
    const refuse = (id: string, reason: string) => {
      release(id);
      if (this.unbound.get(id) !== reason) {
        this.unbound.set(id, reason);
        changed = true;
      }
    };
    const claims = [...this.entries.values()]
      .filter(entry => entry.spec.package !== undefined)
      .sort((a, b) => this.rankOf(a.spec.package!) - this.rankOf(b.spec.package!) || a.order - b.order);
    // Keys a command no longer asks for are let go first, so others may take them.
    for (const entry of claims) {
      const held = this.bound.get(entry.spec.id);
      if (held && held.keys !== entry.spec.shortcut) {
        release(entry.spec.id);
      }
    }
    if (!this.shortcuts) {
      return changed;
    }
    const winners: RegisteredCommand[] = [];
    for (const entry of claims) {
      const { id, shortcut: keys } = entry.spec;
      if (!keys) {
        if (this.unbound.delete(id)) {
          changed = true;
        }
        continue;
      }
      if (!ShortcutManager.isShortcut(keys)) {
        refuse(id, `"${keys}" is not bound: it is not a shortcut FluidCAD reads.`);
        continue;
      }
      const reserved = this.reserved.find(other => ShortcutManager.overlaps(keys, other));
      if (reserved !== undefined) {
        refuse(id, CommandRegistry.takenBy(keys, null, reserved));
        continue;
      }
      const rival = winners.find(other => ShortcutManager.contends(keys, other.spec.shortcut!));
      if (rival) {
        refuse(id, CommandRegistry.takenBy(keys, rival.spec.package ?? null, rival.spec.shortcut!));
        continue;
      }
      if (this.bound.has(id)) {
        winners.push(entry);
        continue;
      }
      // A later package holding keys these contend with lets them go: it loses them when its turn comes.
      for (const other of claims) {
        const held = this.bound.get(other.spec.id);
        if (other !== entry && held && !winners.includes(other) && ShortcutManager.contends(keys, held.keys)) {
          release(other.spec.id);
        }
      }
      try {
        const unbind = this.shortcuts.register(keys, () => this.entries.get(id)?.run(), {
          when: this.whenOf(id, keys),
          givesWay: taker => this.yielded(id, keys, taker),
        });
        this.bound.set(id, { keys, unbind });
        this.unbound.delete(id);
        winners.push(entry);
        changed = true;
      } catch (err) {
        // The app holds the keys, on the manager or through one of its commands.
        refuse(id, CommandRegistry.takenBy(keys, null, err instanceof ShortcutTakenError ? err.holder : keys));
      }
    }
    return changed;
  }

  /** The app took a package's command's keys: they are not its now. */
  private yielded(id: string, keys: string, taker: string): void {
    if (this.bound.get(id)?.keys === keys) {
      this.bound.delete(id);
    }
    this.unbound.set(id, CommandRegistry.takenBy(keys, null, taker));
    this.emit();
  }

  /** Where a package stands in the order its shortcuts win in; one not named comes last. */
  private rankOf(name: string): number {
    const rank = this.packageOrder.indexOf(name);
    return rank < 0 ? this.packageOrder.length : rank;
  }

  /**
   * Why `keys` are not bound, in a short sentence: `owner` (a package, or
   * null for the app) holds `holder`, the same keys or keys they contend with.
   */
  static takenBy(keys: string, owner: string | null, holder: string): string {
    const what = ShortcutManager.contends(keys, holder) ? 'it' : formatShortcut(holder);
    return `${formatShortcut(keys)} is not bound: ${owner ?? 'FluidCAD'} uses ${what}.`;
  }

  /** The command as Quick Find lists it, answering live from its handle. */
  private static toolOf(entry: RegisteredCommand, code: CommandBinding): QuickFindTool {
    const { spec } = entry;
    return {
      id: spec.id,
      label: spec.title,
      tip: spec.tip ?? spec.title,
      bench: spec.bench ?? '',
      iconSrc: spec.iconSrc ?? null,
      ...(spec.icon !== undefined ? { iconSvg: spec.icon } : {}),
      ...(spec.shortcut !== undefined ? { shortcut: spec.shortcut } : {}),
      ...(spec.keywords !== undefined ? { keywords: spec.keywords } : {}),
      shortcutUnbound: () => entry.shortcutUnbound,
      isAvailable: () => entry.available,
      isDisabled: () => !entry.runnable,
      disabledReason: () => entry.blocked,
      isActive: () => entry.pressed,
      // Exactly what a press does: Quick Find offers no disabled tool.
      run: () => code.run(),
    };
  }
}

/** One registration: its state, and its places in the index and the registry. */
class RegisteredCommand implements CommandHandle {
  private _enabled = true;
  private _blocked: string | null = null;
  private _pressed = false;
  private _hidden = false;
  /** Still the command under its id. */
  private live = true;
  /** Its exit from the Quick Find index. */
  unindex: (() => void) | null = null;

  constructor(
    private readonly registry: CommandRegistry,
    readonly spec: CommandSpec,
    private readonly code: CommandBinding,
    /** When it was registered: between two commands of one package, the earlier has the keys. */
    readonly order: number,
  ) {}

  get enabled(): boolean {
    return this._enabled;
  }

  get blocked(): string | null {
    return this._blocked;
  }

  get pressed(): boolean {
    return this._pressed;
  }

  get hidden(): boolean {
    return this._hidden;
  }

  get available(): boolean {
    return this.live && !this._hidden && this.registry.inContext(this.spec) && (this.code.isAvailable?.() ?? true);
  }

  get shortcutUnbound(): string | null {
    return this.registry.unboundReason(this);
  }

  /** Neither disabled nor blocked. */
  get runnable(): boolean {
    return this._enabled && this._blocked === null;
  }

  run(): void {
    if (this.live && this.runnable) {
      this.code.run();
    }
  }

  setEnabled(enabled: boolean): void {
    if (this._enabled !== enabled) {
      this._enabled = enabled;
      this.changed();
    }
  }

  setBlocked(reason: string | null): void {
    if (this._blocked !== reason) {
      this._blocked = reason;
      this.changed();
    }
  }

  setPressed(pressed: boolean): void {
    if (this._pressed !== pressed) {
      this._pressed = pressed;
      this.changed();
    }
  }

  setHidden(hidden: boolean): void {
    if (this._hidden !== hidden) {
      this._hidden = hidden;
      this.changed();
    }
  }

  remove(): void {
    if (!this.live) {
      return;
    }
    this.detach();
    this.registry.forget(this);
  }

  /** Off the page: out of the index (unless another took its place there), and silent from now on. */
  detach(): void {
    this.live = false;
    this.unindex?.();
    this.unindex = null;
  }

  private changed(): void {
    if (this.live) {
      this.registry.emit();
    }
  }
}

/**
 * The page's commands: every toolbar dropdown's tools register here, and
 * each is in the page's Quick Find index. The page binds the shortcuts
 * ({@link CommandRegistry.bindShortcuts}) and says which bench is on screen.
 */
export const commandRegistry = new CommandRegistry({ index: toolIndex, reserved: PAGE_RESERVED_SHORTCUTS });
