import type { LiveHighlight } from '../scene/live-highlight';
import type { SubSelection } from '../types';
import type { CommandHandle, CommandRegistry, CommandSpec } from './commands';
import { PanelFrame } from './panel-frame';
import type {
  PanelCommandSpec, PanelContext, PanelData, PanelHandle, PanelInstance, PanelLauncher, PanelModule, PanelOutputs, PanelPickRequest,
  PanelDocumentArgs, PanelPickSession, PanelSceneKind, PanelSceneRender, PanelSelection, PanelSession, PanelSlot, PanelSpec,
} from './panel';
import type { SceneObjectRender } from '../types';

/**
 * The page's selection of the model, as the host reads it: the same calls
 * the chat's scene host lends (`ChatSceneHost`), so one object can serve
 * both. Entries other than faces and edges are not a panel's.
 */
export type PanelHostSelection = {
  selection(): readonly { shapeId: string; sub: { type: string; index: number }; instanceId?: string | null }[];
  /** Called whenever the user changes the selection; returns the unsubscribe. */
  addSelectionListener(listener: () => void): () => void;
  clearSelection(): void;
};

/** What the host needs of the page around it. */
export type PanelHostEnv = {
  /** The full-size element the scene and its chrome are in (`#fluidcad-viewer`). */
  container: HTMLElement;
  /** The element the 3D scene renders into (`#fluidcad-scene`). */
  scene: HTMLElement;
  /** The model's light the panels draw with, drawn again after every render. */
  highlight: Pick<LiveHighlight, 'draw'>;
  /** The kind of scene on screen; null when there is none. */
  sceneKind: () => PanelSceneKind | null;
  /**
   * The facts the engine told of the scene on screen (`scene-rendered`'s
   * `facts`): what a panel's {@link PanelSpec.when} waits on. Null for a
   * scene told with none (an engine that predates facts): every `when`
   * holds of it, as before there were facts. Absent, the same for every
   * scene. While no scene is on screen ({@link sceneKind} null) no fact
   * holds, whatever this says.
   */
  sceneFacts?: () => readonly string[] | null;
  /** The workspace root the layouts are remembered for; null when unknown. */
  workspaceKey: () => Promise<string | null>;
  /** Told when a panel's pick of the model arms or ends, so other tools step aside. */
  onPickingChange?: () => void;
  /**
   * Frames the model in the scene again, as Fit to view does, clear of the
   * `coverLeft` px of the scene's left edge a side panel lies over: a panel
   * opened, closed or was resized.
   */
  refitModel?: (coverLeft: number) => void;
  /**
   * The page's commands. Given, each panel's buttons ({@link PanelSpec.commands})
   * are registered there as `<panel id>.<command id>` and drawn from there:
   * Quick Find lists them while the panel is open, and a shortcut one
   * declares runs it then.
   */
  commands?: CommandRegistry;
  /** The model's selection the panels read ({@link PanelContext.selection}); absent, nothing is ever selected. */
  selection?: PanelHostSelection;
  /**
   * How the panels ask the engine's providers ({@link PanelContext.data}):
   * the page's `queryProvider`. Absent, every query answers null, as with
   * nothing rendered.
   */
  query?: PanelData['query'];
  /**
   * How the panels open the page's Export dialog on one of the engine's
   * outputs ({@link PanelContext.outputs}). Absent, opening one does nothing.
   */
  openOutput?: PanelOutputs['open'];
  /**
   * The model file on screen, read at each render: what each panel's
   * {@link PanelContext.session} is scoped to. Absent, the file the last
   * render named.
   */
  filePath?: () => string | null;
};

/** What is remembered of a panel per workspace. */
type PanelMemory = { open: boolean; ratio: number; stackedRatio: number; state: Record<string, unknown> };

/**
 * What a panel is opened or closed by, which decides what is remembered of it.
 * - `user`: by hand, or by the page for the user: its launcher, its close
 *   button, the panel closing itself, the page's handle.
 * - `scene`: a render, the panel applying to the scene on screen or not.
 * - `document`: a document's tab entered or left ({@link PanelHost.openForDocument}).
 */
type PanelCause = 'user' | 'scene' | 'document';

/**
 * A kind of document as the host reads it (`FileKinds` of the editor): the
 * panel opening a file of the kind opens, by its id.
 */
export type PanelDocumentKind = { readonly panel?: string };

/** The document whose tab is active, and what the host did for it. */
type HeldDocument = {
  /** The file, as its tab names it. */
  path: string;
  /** Its kind's panel. */
  entry: HostedPanel;
  /**
   * The panel was closed when the file was entered, so the document is what
   * holds it open: leaving closes it again, and while the file stays active
   * a render that takes it away brings it back with a scene it applies to.
   * Nothing of it is remembered in the workspace: the tab is what opens it.
   */
  owns: boolean;
  /** The user closed the panel while the file stayed active: activating the file again does not reopen it. */
  dismissed: boolean;
  /** The panel the document's took the slot from, which leaving puts back. */
  displaced: HostedPanel | null;
  /** What the panel was opened with. */
  args: unknown;
};

const MEMORY_PREFIX = 'fluidcad.panel:';
/** Air a refit leaves between the side panel and the model, in px. */
const SIDE_PANEL_AIR_PX = 12;
/** Narrower than this the split stacks: the model on top, the panel below. */
export const STACK_BELOW_PX = 1100;
/** The splitter's thickness. */
const SPLITTER_PX = 6;
/** The model's share of the width side by side, and of the height stacked. */
const DEFAULT_SPLIT = { ratio: 0.55, stackedRatio: 0.58 };
/** How far the splitter goes either way: neither side gets less than this share. */
const MIN_SHARE = 0.22;
/** Over the scene and its overlays; under the bottom slot and the dialogs. */
const SPLIT_SEAT = 'z-[90]';
/**
 * The bottom slot's seat, all in CSS so it follows the variables it reads
 * without a layout pass. Centred on the scene, not the window — the rail,
 * the editor pane and a split panel take real width off its sides — and
 * no wider than the scene, so a panel that wraps its content wraps it
 * instead of being clipped. It sits 1.5rem off the scene's bottom edge;
 * under Tailwind's `lg` the scale bar and the unit chips own that row, so
 * it sits one row up (68px). A bare embed with no status chips moves it
 * with `--fluidcad-animation-bottom`. Over the drag readout (z 110), which
 * lifts itself above the open strip ({@link PanelHost.openElement}).
 */
const BOTTOM_SEAT = 'bottom-[calc(var(--fluidcad-scene-bottom,0px)+var(--fluidcad-animation-bottom,1.5rem))] '
  + 'max-lg:bottom-[calc(var(--fluidcad-scene-bottom,0px)+var(--fluidcad-animation-bottom,68px))] '
  + 'left-[calc(50%+(var(--fluidcad-scene-left,0px)-var(--fluidcad-scene-right,0px))/2)] -translate-x-1/2 z-[115] '
  + 'w-max max-w-[calc(100%-var(--fluidcad-scene-left,0px)-var(--fluidcad-scene-right,0px)-1rem)]';

/**
 * The workspace's panels (`docs/workspace-panels-plan.md`, phase 1): each
 * registered with what it declares ({@link PanelSpec}) and its code
 * ({@link PanelModule}), and given a frame, a place, a lifecycle and the
 * calls of {@link PanelContext}.
 *
 * The `split` slot seats one panel beside the model, the model on the left;
 * on a window narrower than {@link STACK_BELOW_PX} the panel goes under the
 * model. The splitter between them is dragged. The scene gives up the room
 * through `--fluidcad-scene-right` / `--fluidcad-scene-bottom`, which the
 * scene and the chrome hung on its right and bottom edges read.
 *
 * The `bottom` slot lays one panel over the bottom of the scene, centred
 * ({@link seatBottom}). It takes no room: the scene keeps its size and the
 * model is not framed again. A bottom panel is opened on something
 * ({@link PanelHandle.open}).
 *
 * One panel holds a slot at a time: opening another closes it. The slots
 * are independent of each other.
 *
 * Where the splitter sits, whether a panel is open and the panel's own
 * state are remembered per workspace, unless the panel says not to
 * ({@link PanelSpec.remember}). A panel that does not apply to the
 * scene on screen closes; one left open in the workspace opens again with
 * the first scene it applies to. A panel applies to the kinds of scene it
 * names ({@link PanelSpec.scenes}) while the fact it waits on holds
 * ({@link PanelSpec.when}, from the engine with each render); while that
 * fact does not hold its launcher is off, saying why
 * ({@link PanelSpec.whenMissing}).
 *
 * A panel may take the viewport's clicks ({@link PanelContext.model}`.pick`):
 * the host shows the hint, ends the pick on Esc, and the page asks
 * {@link isPicking} before its own tools get a click. That one question in
 * the page's click chain serves every panel: the viewer's click
 * interceptors are asked before a click is picked and never see what it
 * hit, so the host cannot take the click there.
 *
 * A panel reads the model's selection ({@link PanelContext.selection}) and
 * holds view state per model file in its session
 * ({@link PanelContext.session}): in memory only, scoped to the file on
 * screen, each file's kept while another tab shows, and readable by the
 * page through the handle ({@link PanelHandle.session}) whether the panel
 * is open or not. It asks the engine's providers through the page
 * ({@link PanelContext.data}), never the engine client itself, and has the
 * engine's outputs written through the page's Export dialog
 * ({@link PanelContext.outputs}).
 *
 * With the page's commands ({@link PanelHostEnv.commands}) a panel's title
 * bar buttons are commands, offered while it is open and removed with it.
 *
 * A document's tab opens its kind's panel ({@link openForDocument}) and
 * leaving the tab closes it again ({@link leaveDocument}): the tab, not the
 * workspace's memory, holds such a panel open, and one the user closes
 * stays closed until the file is opened again.
 */
export class PanelHost {
  private readonly entries: HostedPanel[] = [];
  private readonly splitter: HTMLDivElement;
  private readonly hint: HTMLDivElement;
  private readonly workspace: Promise<string | null>;
  private stacked = false;
  private dragging: { pointer: number; moved: boolean } | null = null;
  private refitFrame = 0;
  private picking: { entry: HostedPanel; request: PanelPickRequest } | null = null;
  /** The panel whose light is on the model, so closing another leaves it lit. */
  private lit: HostedPanel | null = null;
  /** The model file on screen as of the last render: the file the sessions are of. */
  private sceneFile: string | null = null;
  /** The document whose tab is active, while its kind's panel is one of the host's. */
  private document: HeldDocument | null = null;
  private readonly onKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && this.picking) {
      event.preventDefault();
      event.stopPropagation();
      const { request } = this.picking;
      this.endPick();
      request.onCancel?.();
    }
  };

  constructor(private readonly env: PanelHostEnv) {
    this.splitter = document.createElement('div');
    this.splitter.dataset.ref = 'panel-splitter';
    this.splitter.className = 'absolute z-[91] hidden bg-base-content/10 hover:bg-primary/40 transition-colors';
    env.container.appendChild(this.splitter);
    this.hint = document.createElement('div');
    this.hint.dataset.ref = 'panel-pick-hint';
    this.hint.className = 'absolute top-[calc(var(--fluidcad-chrome-top,104px)+12px)] z-[150] hidden -translate-x-1/2 '
      + 'panel-bg border border-primary/40 rounded-full px-4 py-1.5 text-xs text-base-content/85 shadow pointer-events-none';
    env.container.appendChild(this.hint);
    this.bindSplitter();
    window.addEventListener('resize', () => this.layout());
    this.workspace = env.workspaceKey().catch(() => null);
  }

  /** Add a panel: its frame is built and its code mounted, hidden until it is opened. */
  register<I extends PanelInstance>(spec: PanelSpec, module: PanelModule<I>): PanelHandle<I> {
    if (this.entries.some(entry => entry.spec.id === spec.id)) {
      throw new Error(`A panel "${spec.id}" is already registered.`);
    }
    const entry = new HostedPanel(this, this.env.container, spec, this.env.commands);
    if (spec.slot === 'bottom') {
      PanelHost.seatBottom(entry.frame.root);
    } else {
      entry.frame.root.classList.add(SPLIT_SEAT);
    }
    this.entries.push(entry);
    entry.instance = module.mount(entry.context());
    void this.workspace.then((key) => {
      if (this.entries.includes(entry)) {
        this.restore(entry, key);
      }
    });
    return entry as unknown as PanelHandle<I>;
  }

  /**
   * A panel's button as a command of the page: `<panel id>.<command id>`,
   * listed in Quick Find as "<panel title>: <label>" ("Flat pattern: Fit"),
   * its tooltip the button's, under the panel's title as its bench.
   */
  static commandSpec(panel: PanelSpec, command: PanelCommandSpec): CommandSpec {
    return {
      id: PanelFrame.commandId(panel.id, command.id),
      title: `${panel.title}: ${command.label ?? command.title}`,
      tip: command.title,
      icon: command.icon,
      toolbar: PanelFrame.toolbarOf(panel.id),
      bench: panel.title,
      ...(command.toggle ? { toggle: true } : {}),
      ...(command.keywords ? { keywords: command.keywords } : {}),
      ...(command.shortcut ? { shortcut: command.shortcut } : {}),
    };
  }

  /**
   * Seat an element in the bottom slot: the strip centred over the bottom of
   * the scene. For a host's bottom panels, and for a page that shows such a
   * panel on its own, with no host (the read-only viewer's animate bar).
   */
  static seatBottom(root: HTMLElement): void {
    root.classList.add(...BOTTOM_SEAT.split(' '));
  }

  /** The root of the panel open in `slot`, for what must keep clear of it; null when the slot is empty. */
  openElement(slot: PanelSlot): HTMLElement | null {
    return this.entries.find(entry => entry.opened && entry.spec.slot === slot)?.frame.root ?? null;
  }

  /** A panel's pick owns the viewport's clicks. */
  get isPicking(): boolean {
    return this.picking !== null;
  }

  /** A click on the model while a pick is armed: it is the panel's. */
  handleClick(shapeId: string | null, sub: SubSelection | null): void {
    this.picking?.request.onPick({ shapeId, sub });
  }

  /** What is under the pointer in the model, told to the open panels. */
  handleModelHover(shapeId: string | null, sub: SubSelection | null): void {
    for (const entry of this.entries) {
      if (entry.opened) {
        entry.instance.onModelHover?.(shapeId, sub);
      }
    }
  }

  /**
   * After every render: the sessions turn to the file on screen, a panel
   * the scene is not for (its kind, or the fact the panel waits on) closes,
   * every panel is told, one left open in this workspace opens with the
   * first scene it applies to, and each launcher says whether the scene
   * has what its panel waits on.
   */
  handleSceneRendered(render?: PanelSceneRender): void {
    if (this.env.filePath) {
      this.sceneFile = this.env.filePath();
    } else if (render) {
      this.sceneFile = render.filePath;
    }
    for (const entry of this.entries) {
      const applies = this.applies(entry);
      const held = this.heldByDocument(entry);
      if (entry.opened && !applies) {
        this.setOpen(entry, false, undefined, 'scene');
        // The scene took it away, not the user: it stays open in the
        // workspace's memory and comes back with the first scene it applies
        // to — a document's, while its file stays active.
        if (!held) {
          this.remember(entry, { open: true });
        }
      }
      entry.instance.onSceneRendered?.(render);
      const wanted = held || (entry.memory.open && entry.memoryKey !== null);
      // A document's panel keeps its slot while its file is active: one
      // remembered open waits until the file is left.
      if (!entry.opened && applies && wanted && !this.slotHeldByDocument(entry)) {
        this.setOpen(entry, true, held ? this.document?.args : undefined, 'scene');
      }
      this.blockLauncher(entry);
    }
  }

  /**
   * A document's tab became active (`kind`, the file's kind, names the panel
   * it opens): the kind's panel opens, if it is one of the host's, with
   * `args` (default {@link PanelDocumentArgs}), and the document entered
   * before is left. Activated again while it stays active — its tab clicked
   * again — the panel is told the new arguments; one the user closed in the
   * meantime stays closed until the file is left and opened again.
   *
   * The document holds its panel only while its file is active: nothing of
   * it is remembered in the workspace, a render that takes it away brings it
   * back with a scene it applies to, and a panel remembered open in the same
   * slot waits until the file is left. A panel that was open already is the
   * user's, and stays open when the file is left; so is one the page opens
   * again through its handle while the file is active (the user's Quick
   * Find, an agent's page shown in it).
   *
   * Returns whether the kind's panel is one of the host's: when not (the
   * Parameters column, which is the page's own), the page opens it.
   */
  openForDocument(kind: PanelDocumentKind, absPath: string, args?: unknown): boolean {
    const entry = kind.panel === undefined ? undefined : this.entries.find(candidate => candidate.spec.id === kind.panel);
    const held = this.document;
    if (held && entry && held.entry === entry && held.path === absPath) {
      // The same file again: told anything new, or opened again if a render
      // took it away — never against the user's close.
      if (!held.dismissed && (args !== undefined || !entry.opened)) {
        if (args !== undefined) {
          held.args = args;
        }
        this.open(entry, held.args, 'document');
      }
      return true;
    }
    // Another document: the last one's panel makes way, and the panel it
    // took the slot from waits to see whether this one's takes it too.
    const waiting = this.leave(false);
    if (entry) {
      const shown: PanelDocumentArgs = { document: absPath };
      this.document = { path: absPath, entry, owns: !entry.opened, dismissed: false, displaced: null, args: args ?? shown };
      this.open(entry, this.document.args, 'document');
    }
    if (waiting) {
      const now = this.document;
      if (now && now.owns && now.entry.opened && now.entry.spec.slot === waiting.spec.slot) {
        now.displaced ??= waiting;
      } else {
        this.setOpen(waiting, true, undefined, 'document');
      }
    }
    return entry !== undefined;
  }

  /**
   * The document's tab is no longer active (another tab is, or none): the
   * panel it opened closes and the panel it took the slot from comes back.
   * A panel the user closed or opened by hand meanwhile is left as it is.
   */
  leaveDocument(): void {
    this.leave(true);
  }

  /**
   * Leave the document entered, if any. Returns the panel it took the slot
   * from, when `restore` is false and that panel is to come back: the caller
   * decides.
   */
  private leave(restore: boolean): HostedPanel | null {
    const held = this.document;
    if (!held) {
      return null;
    }
    const owned = this.heldByDocument(held.entry);
    if (owned && held.entry.opened) {
      // Closed while still held, so the workspace's memory of it stays as it was.
      this.setOpen(held.entry, false, undefined, 'document');
    }
    this.document = null;
    const displaced = held.displaced;
    if (!owned || !displaced || !this.entries.includes(displaced) || displaced.opened) {
      return null;
    }
    if (restore) {
      this.setOpen(displaced, true, undefined, 'document');
      return null;
    }
    return displaced;
  }

  /** Whether the active document holds the panel open: it opened it, and the user has not closed it since. */
  private heldByDocument(entry: HostedPanel): boolean {
    const held = this.document;
    return held !== null && held.entry === entry && held.owns && !held.dismissed;
  }

  /** Whether another panel holds `entry`'s slot for the active document. */
  private slotHeldByDocument(entry: HostedPanel): boolean {
    const holder = this.document?.entry;
    return holder !== undefined && holder !== entry && holder.opened && holder.spec.slot === entry.spec.slot && this.heldByDocument(holder);
  }

  /**
   * What a panel's launcher says while it is off: the panel's
   * {@link PanelSpec.whenMissing}, or one made of its title.
   */
  static whenMissingOf(spec: PanelSpec): string {
    return spec.whenMissing ?? `${spec.title} has nothing to show for this model.`;
  }

  /**
   * @internal Turn the panel's launcher off, saying why, while the scene on
   * screen is told not to hold the fact the panel waits on; on otherwise.
   * Nothing for a launcher that cannot be refused.
   */
  blockLauncher(entry: HostedPanel): void {
    entry.launcher?.setBlocked?.(this.factMissing(entry) ? PanelHost.whenMissingOf(entry.spec) : null);
  }

  /**
   * The timeline made another row active without a render (a part row
   * clicked): every panel is told, open or not. `row` is one of the last
   * render's rows, or null.
   */
  handleActiveRow(row: SceneObjectRender | null): void {
    for (const entry of [...this.entries]) {
      entry.instance.onActiveRow?.(row);
    }
  }

  /** @internal The file the panels' sessions are of now. */
  get sessionFile(): string | null {
    return this.sceneFile;
  }

  /** @internal The model's faces and edges selected, as plain data. */
  selection(): PanelSelection[] {
    const selected: PanelSelection[] = [];
    for (const entity of this.env.selection?.selection() ?? []) {
      const { type, index } = entity.sub;
      if (type === 'face' || type === 'edge') {
        selected.push({ shapeId: entity.shapeId, sub: { type, index }, instanceId: entity.instanceId ?? null });
      }
    }
    return selected;
  }

  /** @internal */
  subscribeSelection(entry: HostedPanel, listener: (selection: PanelSelection[]) => void): () => void {
    if (!this.env.selection || !this.entries.includes(entry)) {
      return () => {};
    }
    const off = this.env.selection.addSelectionListener(() => listener(this.selection()));
    return entry.hold(off);
  }

  /** @internal */
  clearSelection(): void {
    this.env.selection?.clearSelection();
  }

  /**
   * @internal A panel's query, passed to the page as it was asked. Always
   * a promise, so a page that throws at once rejects as one that fails later.
   */
  async query<T>(id: string, args: unknown, signal: AbortSignal | undefined): Promise<T | null> {
    if (!this.env.query) {
      return null;
    }
    return this.env.query<T>(id, args, signal);
  }

  /** @internal A panel's output, handed to the page's Export dialog as it was asked; nothing from a panel that is gone. */
  openOutput(entry: HostedPanel, id: string, args: Record<string, unknown> | undefined): void {
    if (this.entries.includes(entry)) {
      this.env.openOutput?.(id, args);
    }
  }

  /** @internal */
  open(entry: HostedPanel, args: unknown, cause: PanelCause = 'user'): void {
    const held = this.document;
    if (cause === 'user' && held?.entry === entry && this.heldByDocument(entry)) {
      // Opened by the user, or by the page for the user (an agent's page
      // shown in it), while a document's tab holds it: the panel is the
      // user's now, and stays open — on what it shows — when the file is
      // left. Remembered as if opened by hand: open, and the panel it took
      // the slot from closed, not to come back.
      held.owns = false;
      if (held.displaced) {
        this.remember(held.displaced, { open: false });
        held.displaced = null;
      }
      if (entry.opened) {
        this.remember(entry, { open: true });
      }
    }
    if (!entry.opened) {
      this.setOpen(entry, true, args, cause);
      return;
    }
    if (this.entries.includes(entry)) {
      entry.instance.onShow?.(args);
    }
  }

  /** @internal */
  setOpen(entry: HostedPanel, open: boolean, args?: unknown, cause: PanelCause = 'user'): void {
    if (open === entry.opened || !this.entries.includes(entry)) {
      return;
    }
    if (open && !this.applies(entry)) {
      return;
    }
    const held = this.document;
    if (!open && cause === 'user' && held?.entry === entry) {
      // Closed by the user while its file is active: not reopened for it until the file is opened again.
      held.dismissed = true;
    }
    if (open) {
      // One panel holds a slot: the one there leaves it — for the document,
      // when it is the document's panel that takes it, to come back when the
      // file is left.
      const forDocument = this.heldByDocument(entry);
      for (const other of this.entries) {
        if (other !== entry && other.opened && other.spec.slot === entry.spec.slot) {
          if (forDocument && held) {
            held.displaced ??= other;
          }
          this.setOpen(other, false, undefined, forDocument ? 'document' : cause);
        }
      }
    }
    entry.opened = open;
    entry.launcher?.setActive(open);
    const split = entry.spec.slot === 'split';
    if (!open) {
      entry.instance.onHide?.();
      if (this.picking?.entry === entry) {
        this.endPick();
      }
      entry.frame.setVisible(false);
      if (split) {
        this.splitter.classList.add('hidden');
      }
      // What the panel lit goes with it; another panel's light stays.
      if (this.lit === null || this.lit === entry) {
        this.lit = null;
        this.env.highlight.draw([]);
      }
    } else {
      entry.frame.setVisible(true);
      if (split) {
        this.splitter.title = entry.spec.splitterTitle ?? `Drag to share the room between the model and ${entry.spec.title}`;
        this.splitter.classList.remove('hidden');
      }
      entry.instance.onShow?.(args);
    }
    // The bottom slot takes no room: the scene and the model stay as they are.
    if (split) {
      this.layout();
      this.refitModel();
    }
    // A document's tab opens and closes its panel, not the user: the
    // workspace's memory of the panel, and of the one it made way for, stays.
    if (cause !== 'document' && !this.heldByDocument(entry)) {
      this.remember(entry, { open });
    }
  }

  /** @internal */
  dispose(entry: HostedPanel): void {
    if (!this.entries.includes(entry)) {
      return;
    }
    if (this.document?.entry === entry) {
      // The document's panel going away leaves the document.
      this.leave(true);
    }
    if (this.document?.displaced === entry) {
      this.document.displaced = null;
    }
    // Going away is not a close by hand: what is remembered stays as it was.
    entry.memoryKey = null;
    this.setOpen(entry, false);
    // A closed panel can still hold a pick or a light; neither outlives it.
    if (this.picking?.entry === entry) {
      this.endPick();
    }
    if (this.lit === entry) {
      this.lit = null;
      this.env.highlight.draw([]);
    }
    entry.instance.dispose?.();
    entry.frame.dispose();
    entry.removeCommands();
    entry.release();
    this.entries.splice(this.entries.indexOf(entry), 1);
    if (entry.launcher) {
      // The launcher is nobody's now: no reason of this panel's keeps it off.
      entry.launcher.onClick = undefined;
      entry.launcher.setBlocked?.(null);
      entry.launcher = null;
    }
  }

  /** @internal */
  startPick(entry: HostedPanel, request: PanelPickRequest): PanelPickSession {
    this.endPick();
    const picking = { entry, request };
    this.picking = picking;
    this.hint.textContent = request.hint;
    this.hint.classList.remove('hidden');
    this.positionHint();
    window.addEventListener('keydown', this.onKey, true);
    this.env.onPickingChange?.();
    return {
      end: () => {
        if (this.picking === picking) {
          this.endPick();
        }
      },
    };
  }

  /** @internal */
  highlight(entry: HostedPanel, entries: Parameters<LiveHighlight['draw']>[0]): void {
    this.lit = entries.length > 0 ? entry : null;
    this.env.highlight.draw(entries);
  }

  /** @internal */
  remember(entry: HostedPanel, change: Partial<PanelMemory>): void {
    entry.memory = { ...entry.memory, ...change };
    if (!entry.memoryKey) {
      return;
    }
    try {
      globalThis.localStorage?.setItem(entry.memoryKey, JSON.stringify(entry.memory));
    } catch {
      // A browser that keeps nothing: the layout is not remembered.
    }
  }

  private endPick(): void {
    if (!this.picking) {
      return;
    }
    this.picking = null;
    this.hint.classList.add('hidden');
    window.removeEventListener('keydown', this.onKey, true);
    this.env.onPickingChange?.();
  }

  /**
   * Whether the panel is for the scene on screen: one of the kinds it
   * names, and the fact it waits on holds — no fact holds while no scene is
   * on screen, and every one of a scene told with none.
   */
  private applies(entry: HostedPanel): boolean {
    const { scenes, when } = entry.spec;
    const kind = this.env.sceneKind();
    if (scenes && (kind === null || !scenes.includes(kind))) {
      return false;
    }
    if (when === undefined) {
      return true;
    }
    return kind !== null && !this.factMissing(entry);
  }

  /**
   * Whether the scene on screen is told not to hold the fact the panel
   * waits on: false for a panel that waits on none, while no scene is on
   * screen, and for a scene told with no facts.
   */
  private factMissing(entry: HostedPanel): boolean {
    const fact = entry.spec.when;
    if (fact === undefined || this.env.sceneKind() === null) {
      return false;
    }
    const facts = this.env.sceneFacts?.() ?? null;
    return facts !== null && !facts.includes(fact);
  }

  // -------------------------------------------------------------------------
  // Layout

  /**
   * Seat the panel of the split slot: side by side, the panel taking what
   * the model leaves of the width right of the scene's left gutter; stacked
   * under a narrow window, the panel taking the bottom of the height.
   */
  layout(): void {
    const style = this.env.container.style;
    const entry = this.entries.find(candidate => candidate.opened && candidate.spec.slot === 'split');
    if (!entry) {
      style.removeProperty('--fluidcad-scene-right');
      style.removeProperty('--fluidcad-scene-bottom');
      return;
    }
    const containerRect = this.env.container.getBoundingClientRect();
    const sceneRect = this.env.scene.getBoundingClientRect();
    const left = Math.max(0, sceneRect.left - containerRect.left);
    const top = Math.max(0, sceneRect.top - containerRect.top);
    const width = containerRect.width;
    const height = containerRect.height;
    this.stacked = width < STACK_BELOW_PX;
    entry.instance.onLayout?.({ stacked: this.stacked });
    const root = entry.frame.root;
    const panel = root.style;
    const splitter = this.splitter.style;
    if (!this.stacked) {
      const room = Math.max(0, width - left);
      const panelWidth = Math.round(room * (1 - entry.memory.ratio));
      style.setProperty('--fluidcad-scene-right', `${panelWidth + SPLITTER_PX}px`);
      style.removeProperty('--fluidcad-scene-bottom');
      Object.assign(panel, { top: `${top}px`, right: '0px', bottom: '0px', left: '', width: `${panelWidth}px`, height: '' });
      Object.assign(splitter, { top: `${top}px`, bottom: '0px', right: `${panelWidth}px`, left: '', width: `${SPLITTER_PX}px`, height: '', cursor: 'col-resize' });
      root.classList.add('border-l');
      root.classList.remove('border-t');
    } else {
      const room = Math.max(0, height - top);
      const panelHeight = Math.round(room * (1 - entry.memory.stackedRatio));
      style.setProperty('--fluidcad-scene-bottom', `${panelHeight + SPLITTER_PX}px`);
      style.removeProperty('--fluidcad-scene-right');
      Object.assign(panel, { top: '', right: '0px', bottom: '0px', left: `${left}px`, width: '', height: `${panelHeight}px` });
      Object.assign(splitter, { top: '', bottom: `${panelHeight}px`, right: '0px', left: `${left}px`, width: '', height: `${SPLITTER_PX}px`, cursor: 'row-resize' });
      root.classList.add('border-t');
      root.classList.remove('border-l');
    }
    this.positionHint();
    // The scene's size changes with the variables; the panel draws once it has its own.
    requestAnimationFrame(() => entry.instance.onResized?.());
  }

  /**
   * Frame the model in the room the panel leaves it, two frames on: the
   * scene takes its new size from the layout's variables and the canvas
   * follows it a frame later, and a fit solved before that would frame the
   * old size. Only on the edges — a panel opening or closing, the splitter
   * let go — never on a render.
   */
  private refitModel(): void {
    if (!this.env.refitModel) {
      return;
    }
    cancelAnimationFrame(this.refitFrame);
    this.refitFrame = requestAnimationFrame(() => {
      this.refitFrame = requestAnimationFrame(() => {
        this.refitFrame = 0;
        this.env.refitModel?.(this.sidePanelCover());
      });
    });
  }

  /**
   * How far into the scene, from its left edge, the History (or Parts) panel
   * reaches, with a little air: the room a refit leaves it. 0 when none shows.
   */
  sidePanelCover(): number {
    const sceneRect = this.env.scene.getBoundingClientRect();
    let cover = 0;
    for (const panel of this.env.container.querySelectorAll<HTMLElement>('[data-rail-panel]')) {
      if (panel.classList.contains('hidden') || panel.getClientRects().length === 0) {
        continue;
      }
      cover = Math.max(cover, panel.getBoundingClientRect().right - sceneRect.left + SIDE_PANEL_AIR_PX);
    }
    return Math.max(0, Math.round(cover));
  }

  private positionHint(): void {
    const containerRect = this.env.container.getBoundingClientRect();
    const sceneRect = this.env.scene.getBoundingClientRect();
    this.hint.style.left = `${sceneRect.left - containerRect.left + sceneRect.width / 2}px`;
  }

  private bindSplitter(): void {
    const dragged = () => this.entries.find(entry => entry.opened && entry.spec.slot === 'split');
    this.splitter.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) {
        return;
      }
      event.preventDefault();
      this.dragging = { pointer: event.pointerId, moved: false };
      this.splitter.setPointerCapture?.(event.pointerId);
    });
    this.splitter.addEventListener('pointermove', (event) => {
      const entry = dragged();
      if (!this.dragging || !entry) {
        return;
      }
      const containerRect = this.env.container.getBoundingClientRect();
      const sceneRect = this.env.scene.getBoundingClientRect();
      if (!this.stacked) {
        const left = sceneRect.left;
        const room = containerRect.right - left;
        entry.memory.ratio = PanelHost.share((event.clientX - left) / room, entry.memory.ratio);
      } else {
        const top = sceneRect.top;
        const room = containerRect.bottom - top;
        entry.memory.stackedRatio = PanelHost.share((event.clientY - top) / room, entry.memory.stackedRatio);
      }
      this.dragging.moved = true;
      this.layout();
    });
    const release = (event: PointerEvent) => {
      if (this.dragging?.pointer === event.pointerId) {
        this.splitter.releasePointerCapture?.(event.pointerId);
        const moved = this.dragging.moved;
        this.dragging = null;
        const entry = dragged();
        if (entry) {
          this.remember(entry, {});
        }
        if (moved) {
          this.refitModel();
        }
      }
    };
    this.splitter.addEventListener('pointerup', release);
    this.splitter.addEventListener('pointercancel', release);
  }

  // -------------------------------------------------------------------------
  // Memory

  private restore(entry: HostedPanel, workspace: string | null): void {
    if (entry.spec.remember === false) {
      // Nothing is kept: the panel has its defaults, and opens when asked.
      entry.instance.onStateRestored?.();
      return;
    }
    entry.memoryKey = `${MEMORY_PREFIX}${entry.spec.id}:${workspace ?? 'default'}`;
    const defaults = HostedPanel.defaults(entry.spec);
    try {
      const raw = globalThis.localStorage?.getItem(entry.memoryKey);
      if (raw) {
        const saved = JSON.parse(raw) as Partial<PanelMemory>;
        entry.memory = {
          open: saved.open === true,
          ratio: PanelHost.share(saved.ratio, defaults.ratio),
          stackedRatio: PanelHost.share(saved.stackedRatio, defaults.stackedRatio),
          state: saved.state && typeof saved.state === 'object' && !Array.isArray(saved.state) ? { ...saved.state } : {},
        };
      }
    } catch {
      entry.memory = defaults;
    }
    entry.instance.onStateRestored?.();
    if (entry.memory.open && !entry.opened) {
      this.setOpen(entry, true);
    }
  }

  private static share(value: unknown, fallback: number): number {
    return typeof value === 'number' && Number.isFinite(value) ? Math.min(1 - MIN_SHARE, Math.max(MIN_SHARE, value)) : fallback;
  }
}

/** A registered panel: its frame, its commands, what is remembered of it, and the handle and context it is known by. */
class HostedPanel implements PanelHandle {
  readonly frame: PanelFrame;
  instance!: PanelInstance;
  /** On screen. */
  opened = false;
  launcher: PanelLauncher | null = null;
  memory: PanelMemory;
  memoryKey: string | null = null;
  /** Its buttons as commands of the page; none without the page's commands. */
  private commands: CommandHandle[] = [];
  /** Its session values by model file (`''` for none): memory only, for the page's life. */
  private readonly sessions = new Map<string, Map<string, unknown>>();
  /** What the panel subscribed to on the page, dropped with it. */
  private readonly held = new Set<() => void>();

  constructor(private readonly host: PanelHost, container: HTMLElement, readonly spec: PanelSpec, registry?: CommandRegistry) {
    // The commands first: the frame draws its buttons from them.
    if (registry && spec.chrome !== 'none') {
      try {
        for (const command of spec.commands ?? []) {
          this.commands.push(registry.register(PanelHost.commandSpec(spec, command), {
            // The panel's handler, which the frame holds: a press, Quick Find and the keys all land there.
            run: () => this.frame.runCommand(command.id),
            isAvailable: () => this.opened,
          }));
        }
      } catch (error) {
        // A shortcut another command holds: none of the panel's commands stay.
        this.removeCommands();
        throw error;
      }
    }
    this.frame = new PanelFrame(container, spec, () => this.setOpen(false), registry);
    this.memory = HostedPanel.defaults(spec);
  }

  /** Take its commands off the page. */
  removeCommands(): void {
    for (const command of this.commands) {
      command.remove();
    }
    this.commands = [];
  }

  /**
   * Keep a subscription the panel took on the page until it unsubscribes or
   * goes ({@link release}); the unsubscribe handed back does both.
   */
  hold(unsubscribe: () => void): () => void {
    this.held.add(unsubscribe);
    return () => {
      if (this.held.delete(unsubscribe)) {
        unsubscribe();
      }
    };
  }

  /** The panel is gone: what it subscribed to and what it held per file go with it. */
  release(): void {
    for (const unsubscribe of [...this.held]) {
      unsubscribe();
    }
    this.held.clear();
    this.sessions.clear();
  }

  /** The panel's session values for one model file. */
  sessionOf(filePath: string | null): PanelSession {
    const key = filePath ?? '';
    return {
      get: <T>(name: string, fallback: T): T => {
        const values = this.sessions.get(key);
        return values?.has(name) ? values.get(name) as T : fallback;
      },
      set: (name, value) => {
        let values = this.sessions.get(key);
        if (!values) {
          values = new Map();
          this.sessions.set(key, values);
        }
        values.set(name, value);
      },
    };
  }

  static defaults(spec: PanelSpec): PanelMemory {
    return { open: false, ...(spec.split ?? DEFAULT_SPLIT), state: {} };
  }

  get surface(): PanelFrame {
    return this.frame;
  }

  get isOpen(): boolean {
    return this.opened;
  }

  setOpen(open: boolean): void {
    this.host.setOpen(this, open);
  }

  open(args?: unknown): void {
    this.host.open(this, args);
  }

  toggle(): void {
    this.setOpen(!this.opened);
  }

  bindLauncher(launcher: PanelLauncher): void {
    this.launcher = launcher;
    launcher.onClick = () => this.toggle();
    launcher.setActive(this.opened);
    this.host.blockLauncher(this);
  }

  dispose(): void {
    this.host.dispose(this);
  }

  session(filePath?: string): Pick<PanelSession, 'get'> {
    const { get } = this.sessionOf(filePath ?? this.host.sessionFile);
    return { get };
  }

  context(): PanelContext {
    const entry = this;
    const { host, frame, spec } = this;
    return {
      spec,
      root: frame.root,
      header: frame.header,
      body: frame.body,
      command: id => frame.command(id),
      get isOpen() {
        return entry.opened;
      },
      close: () => this.setOpen(false),
      state: {
        get: <T>(key: string, fallback: T): T => (key in entry.memory.state ? entry.memory.state[key] as T : fallback),
        set: (key, value) => host.remember(entry, { state: { ...entry.memory.state, [key]: value } }),
      },
      // The file is the one on screen at each call: a render of another tab turns the session to that file's.
      session: {
        get: <T>(key: string, fallback: T): T => entry.sessionOf(host.sessionFile).get(key, fallback),
        set: (key, value) => entry.sessionOf(host.sessionFile).set(key, value),
      },
      selection: {
        get: () => host.selection(),
        subscribe: listener => host.subscribeSelection(entry, listener),
        clear: () => host.clearSelection(),
      },
      data: {
        query: <T>(id: string, args?: unknown, signal?: AbortSignal) => host.query<T>(id, args, signal),
      },
      outputs: {
        open: (id, args) => host.openOutput(entry, id, args),
      },
      model: {
        highlight: entries => host.highlight(entry, entries),
        pick: request => host.startPick(entry, request),
      },
    };
  }
}
