import { toolIndex, type QuickFindTool, type ToolIndex } from '../ui/quick-find/tool-index';
import { isChord, type ShortcutManager } from '../ui/shortcut-manager';

/**
 * The page's commands (`docs/workspace-panels-plan.md`, 2.6): one
 * declaration per command, which every surface that offers it reads — the
 * toolbar cell, Quick Find, the shortcut, a panel's title bar button. A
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
   * panel's button (`<panel id>.<command id>`).
   */
  id: string;
  /** Its name: what Quick Find lists it as. */
  title: string;
  /** SVG markup, for a command drawn inline (a panel's title bar buttons). */
  icon?: string;
  /** An image URL, for a command with a PNG icon (the toolbar's tools). */
  iconSrc?: string;
  /** What it does: a button's tooltip, and Quick Find's line beside the title. Default the title. */
  tip?: string;
  /** Where its button sits: `panel:<panel id>` for a panel's title bar, or the toolbar group of a toolbar tool. */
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
};

/** What a command does, and when it can be reached: the half of a registration that is code. */
export type CommandBinding = {
  /** Exactly what a press of its button does. */
  run(): void;
  /** Whether its button is on screen now (its toolbar shows it, its panel is open); default always. */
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
};

/**
 * Every command of the page. It lists each in Quick Find (the
 * {@link ToolIndex}, so the popover and its pins read commands as they
 * read any tool) and binds each shortcut on one {@link ShortcutManager}.
 *
 * A second command under an id takes the place of the first, as a second
 * tool does in the Quick Find index: a toolbar rebuilt after a catalog
 * change registers its tools anew. The first handle then does nothing to
 * the page. Two commands of different ids may not share a shortcut: the
 * manager throws, and the second command is not registered.
 */
export class CommandRegistry {
  private readonly entries = new Map<string, RegisteredCommand>();
  /** Each command's bound shortcut, by id: the binding finds the command by id, so a command registered again under its id keeps it. */
  private readonly bound = new Map<string, { keys: string; unbind: () => void }>();
  private readonly listeners = new Set<() => void>();
  private readonly index: ToolIndex | null;
  private shortcuts: ShortcutManager | null;
  private chordsWhen: (() => boolean) | null = null;
  private context: () => CommandContext | null;

  constructor(options: CommandRegistryOptions = {}) {
    this.index = options.index ?? null;
    this.shortcuts = options.shortcuts ?? null;
    this.context = options.context ?? (() => null);
  }

  /**
   * Add a command: `binding` is what it does, or an object that also says
   * when it can be reached. Its shortcut is bound at once (throwing when
   * another command has the keys), and it is in Quick Find unless it says not.
   */
  register(spec: CommandSpec, binding: CommandBinding | (() => void)): CommandHandle {
    const code: CommandBinding = typeof binding === 'function' ? { run: binding } : binding;
    // First: a refused shortcut leaves the page as it was.
    this.bindShortcut(spec);
    const entry = new RegisteredCommand(this, spec, code);
    this.entries.get(spec.id)?.detach();
    this.entries.set(spec.id, entry);
    if (this.index && spec.quickFind !== false) {
      entry.unindex = this.index.register(CommandRegistry.toolOf(entry, code));
    }
    this.emit();
    return entry;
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
    this.shortcuts = manager;
    this.chordsWhen = options.chordsWhen ?? null;
    for (const entry of this.entries.values()) {
      this.bindShortcut(entry.spec);
    }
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
    const bound = this.bound.get(entry.spec.id);
    if (bound) {
      bound.unbind();
      this.bound.delete(entry.spec.id);
    }
    this.emit();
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
   * Throws, changing nothing, when another command holds the keys.
   */
  private bindShortcut(spec: CommandSpec): void {
    const current = this.bound.get(spec.id);
    if (current && current.keys === spec.shortcut) {
      return;
    }
    if (spec.shortcut && this.shortcuts) {
      const keys = spec.shortcut;
      const unbind = this.shortcuts.register(keys, () => this.entries.get(spec.id)?.run(), {
        when: () => {
          const entry = this.entries.get(spec.id);
          return entry !== undefined && entry.available && entry.runnable
            && (!isChord(keys) || this.chordsWhen === null || this.chordsWhen());
        },
      });
      current?.unbind();
      this.bound.set(spec.id, { keys, unbind });
    } else if (current) {
      current.unbind();
      this.bound.delete(spec.id);
    }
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
export const commandRegistry = new CommandRegistry({ index: toolIndex });
