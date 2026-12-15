import type { LiveHighlight } from '../scene/live-highlight';
import type { SubSelection } from '../types';
import { PanelFrame } from './panel-frame';
import type {
  PanelContext, PanelHandle, PanelInstance, PanelLauncher, PanelModule, PanelPickRequest, PanelPickSession,
  PanelSceneKind, PanelSceneRender, PanelSlot, PanelSpec,
} from './panel';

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
};

/** What is remembered of a panel per workspace. */
type PanelMemory = { open: boolean; ratio: number; stackedRatio: number; state: Record<string, unknown> };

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
 * the first scene it applies to.
 *
 * A panel may take the viewport's clicks ({@link PanelContext.model}`.pick`):
 * the host shows the hint, ends the pick on Esc, and the page asks
 * {@link isPicking} before its own tools get a click.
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
    const entry = new HostedPanel(this, this.env.container, spec);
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
   * After every render: a panel the scene is not for closes, every panel is
   * told, and one left open in this workspace opens with the first scene it
   * applies to.
   */
  handleSceneRendered(render?: PanelSceneRender): void {
    for (const entry of this.entries) {
      const applies = this.applies(entry);
      if (entry.opened && !applies) {
        this.setOpen(entry, false);
        // The scene took it away, not the user: it stays open in the
        // workspace's memory and comes back with the first scene it applies to.
        this.remember(entry, { open: true });
      }
      entry.instance.onSceneRendered?.(render);
      if (!entry.opened && applies && entry.memory.open && entry.memoryKey !== null) {
        this.setOpen(entry, true);
      }
    }
  }

  /** @internal */
  open(entry: HostedPanel, args: unknown): void {
    if (!entry.opened) {
      this.setOpen(entry, true, args);
      return;
    }
    if (this.entries.includes(entry)) {
      entry.instance.onShow?.(args);
    }
  }

  /** @internal */
  setOpen(entry: HostedPanel, open: boolean, args?: unknown): void {
    if (open === entry.opened || !this.entries.includes(entry)) {
      return;
    }
    if (open && !this.applies(entry)) {
      return;
    }
    if (open) {
      // One panel holds a slot: the one there leaves it.
      for (const other of this.entries) {
        if (other !== entry && other.opened && other.spec.slot === entry.spec.slot) {
          this.setOpen(other, false);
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
    this.remember(entry, { open });
  }

  /** @internal */
  dispose(entry: HostedPanel): void {
    if (!this.entries.includes(entry)) {
      return;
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
    this.entries.splice(this.entries.indexOf(entry), 1);
    if (entry.launcher) {
      entry.launcher.onClick = undefined;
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

  private applies(entry: HostedPanel): boolean {
    const scenes = entry.spec.scenes;
    if (!scenes) {
      return true;
    }
    const kind = this.env.sceneKind();
    return kind !== null && scenes.includes(kind);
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

/** A registered panel: its frame, what is remembered of it, and the handle and context it is known by. */
class HostedPanel implements PanelHandle {
  readonly frame: PanelFrame;
  instance!: PanelInstance;
  /** On screen. */
  opened = false;
  launcher: PanelLauncher | null = null;
  memory: PanelMemory;
  memoryKey: string | null = null;

  constructor(private readonly host: PanelHost, container: HTMLElement, readonly spec: PanelSpec) {
    this.frame = new PanelFrame(container, spec, () => this.setOpen(false));
    this.memory = HostedPanel.defaults(spec);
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
  }

  dispose(): void {
    this.host.dispose(this);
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
      model: {
        highlight: entries => host.highlight(entry, entries),
        pick: request => host.startPick(entry, request),
      },
    };
  }
}
