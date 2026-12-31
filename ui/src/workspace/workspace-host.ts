import { isEditableTarget } from '../editable-target';
import type { LiveHighlight } from '../scene/live-highlight';
import type { SubSelection } from '../types';
import type { RailWorkspaceButton } from '../ui/panel-rail';
import type { CommandHandle, CommandRegistry, CommandSpec } from './commands';
import { WorkspaceFrame } from './workspace-frame';
import type {
  WorkspaceCommandSpec, WorkspaceContext, WorkspaceData, WorkspaceHandle, WorkspaceInstance, WorkspaceLauncher, WorkspaceModelRequest, WorkspaceModels, WorkspaceModule, WorkspaceOutputs,
  WorkspacePickRequest, WorkspaceDocumentArgs, WorkspacePickSession, WorkspaceSceneKind, WorkspaceSceneRender, WorkspaceSelection, WorkspaceSession, WorkspaceSlot,
  WorkspaceSpec,
} from './workspace';
import type {
  ModelBuild, ModelBuildOptions, ModelBuildParameters, ModelBuildRefused, ModelBuildRequest, ModelBuilds, ModelPictureOptions,
} from './model-builds';
import type { SceneObjectRender } from '../types';

/**
 * The page's selection of the model, as the host reads it: the same calls
 * the chat's scene host lends (`ChatSceneHost`), so one object can serve
 * both. Entries other than faces and edges are not a workspace's.
 */
export type WorkspaceHostSelection = {
  selection(): readonly { shapeId: string; sub: { type: string; index: number }; instanceId?: string | null }[];
  /** Called whenever the user changes the selection; returns the unsubscribe. */
  addSelectionListener(listener: () => void): () => void;
  clearSelection(): void;
};

/** What the host needs of the page around it. */
export type WorkspaceHostEnv = {
  /** The full-size element the scene and its chrome are in (`#fluidcad-viewer`). */
  container: HTMLElement;
  /** The element the 3D scene renders into (`#fluidcad-scene`). */
  scene: HTMLElement;
  /** The model's light the workspaces draw with, drawn again after every render. */
  highlight: Pick<LiveHighlight, 'draw'>;
  /** The kind of scene on screen; null when there is none. */
  sceneKind: () => WorkspaceSceneKind | null;
  /**
   * The facts the engine told of the scene on screen (`scene-rendered`'s
   * `facts`): what a workspace's {@link WorkspaceSpec.when} waits on. Null for a
   * scene told with none (an engine that predates facts): every `when`
   * holds of it, as before there were facts. Absent, the same for every
   * scene. While no scene is on screen ({@link sceneKind} null) no fact
   * holds, whatever this says.
   */
  sceneFacts?: () => readonly string[] | null;
  /**
   * The project's root, absolute: the layouts are remembered for it, and
   * the model files a split workspace is open on are remembered from it. Null
   * when unknown: the layouts are then the "default" project's, and the
   * files go by their whole paths.
   */
  projectKey: () => Promise<string | null>;
  /** Told when a workspace's pick of the model arms or ends, so other tools step aside. */
  onPickingChange?: () => void;
  /**
   * Frames the model in the scene again, as Fit to view does, clear of the
   * `coverLeft` px of the scene's left edge a side panel lies over: a workspace
   * opened, closed or was resized.
   */
  refitModel?: (coverLeft: number) => void;
  /**
   * The page's commands. Given, each workspace's buttons ({@link WorkspaceSpec.commands})
   * are registered there as `<workspace id>.<command id>` and drawn from there:
   * Quick Find lists them while the workspace is open, and a shortcut one
   * declares runs it then.
   */
  commands?: CommandRegistry;
  /**
   * The page's toolbar. Given, a `full` workspace's buttons are toolbar cells,
   * not title bar buttons, and while it is open they are all the toolbar
   * shows: the model's tools are not the page's. Absent, they stay in its
   * title bar.
   */
  toolbar?: WorkspaceToolbar;
  /** The model's selection the workspaces read ({@link WorkspaceContext.selection}); absent, nothing is ever selected. */
  selection?: WorkspaceHostSelection;
  /**
   * How the workspaces ask the engine's providers ({@link WorkspaceContext.data}):
   * the page's `queryProvider`. Absent, every query answers null, as with
   * nothing rendered.
   */
  query?: WorkspaceData['query'];
  /**
   * The page's off-screen model builds ({@link WorkspaceContext.models}): one
   * {@link ModelBuilds} for the page, shared by every workspace, first-party
   * and framed alike. The host names the model on screen for a workspace that
   * names none ({@link filePath}, built with `base: 'session'`), a named
   * one is built with `base: 'literals'` (D28), and each workspace's builds are
   * released when it goes. Absent, every build is refused.
   */
  models?: Pick<ModelBuilds, 'build' | 'picture' | 'parameters' | 'query' | 'release'>;
  /**
   * How the workspaces open the page's Export dialog on one of the engine's
   * outputs ({@link WorkspaceContext.outputs}). Absent, opening one does nothing.
   */
  openOutput?: WorkspaceOutputs['open'];
  /**
   * The model file on screen, read at each render: what each workspace's
   * {@link WorkspaceContext.session} is scoped to. Absent, the file the last
   * render named.
   */
  filePath?: () => string | null;
  /**
   * The page's side rail. Given, a workspace that asks for one
   * ({@link WorkspaceSpec.rail}) has a button there while it is registered.
   */
  rail?: WorkspaceRailHost;
};

/** The side rail, as the host puts its workspaces' buttons on it ({@link WorkspaceHostEnv.rail}). */
export type WorkspaceRailHost = {
  /** Add a workspace's button; returns its removal. */
  addWorkspace(button: RailWorkspaceButton): () => void;
  /** Read every button's state again: a workspace opened or closed, a render changed what the workspaces wait on. */
  sync(): void;
};

/** The page's toolbar, as a `full` workspace takes it over ({@link WorkspaceHostEnv.toolbar}). */
export type WorkspaceToolbar = {
  /** Show `tools` on the bar in place of every tool of its own; null, give the bar back. */
  cover(tools: HTMLElement | null): void;
};

/**
 * What is remembered of a workspace per project, as it is stored.
 *
 * - `open`: a workspace of the bottom slot is open in the project. A workspace of
 *   the split slot is open with no model to belong to yet (opened while no
 *   model was on screen): it belongs to the next model it opens on. A memory
 *   written before split workspaces belonged to their models (`open: true` and no
 *   `files`) reads the same way, once.
 *   A split workspace that follows the project ({@link WorkspaceSpec.follows})
 *   reads it as a workspace of the bottom slot does: open in the project.
 * - `files`: the split slot only, and a workspace that follows the model. The
 *   model files the workspace is open on, from the project's root
 *   ({@link WorkspaceHost.fileKey}); on any other model it is closed. Neither
 *   read nor written for one that follows the project.
 * - `ratio`, `stackedRatio`, `state`: where the splitter sits and the workspace's
 *   own state, the same on every model.
 * - `maximized`: the split slot only. The workspace takes the model's place
 *   whenever it is open ({@link WorkspaceHost.setMaximized}), on every model.
 */
type WorkspaceMemory = { open: boolean; files: string[]; ratio: number; stackedRatio: number; maximized: boolean; state: Record<string, unknown> };

/**
 * What a workspace is opened or closed by, which decides what is remembered of it.
 * - `user`: by hand, or by the page for the user: its launcher, its close
 *   button, the workspace closing itself, the page's handle.
 * - `scene`: a render, the workspace applying to the scene on screen or not.
 * - `document`: a document's tab entered or left ({@link WorkspaceHost.openForDocument}).
 */
type WorkspaceCause = 'user' | 'scene' | 'document';

/**
 * A kind of document as the host reads it (`FileKinds` of the editor): the
 * workspace opening a file of the kind opens, by its id, and how a file of the
 * kind names the model it is about (`import`, `field`; `none` or absent, no
 * model).
 */
export type WorkspaceDocumentKind = { readonly workspace?: string; readonly subject?: 'import' | 'field' | 'none' };

/** The document whose tab is active, holding its kind's workspace open: in the `full` slot, or in the `split` slot beside the model it is about. */
type HeldDocument = {
  /** The file, as its tab names it. */
  path: string;
  /** Its kind's workspace. */
  entry: HostedWorkspace;
  /** What the workspace was opened with. */
  args: unknown;
  /** The user closed the workspace while the file stayed active: it stays closed until the tab is activated again. */
  closed: boolean;
};

const MEMORY_PREFIX = 'fluidcad.workspace:';
/** Air a refit leaves between the side panel and the model, in px. */
const SIDE_PANEL_AIR_PX = 12;
/** Narrower than this the split stacks: the model on top, the workspace below. */
export const STACK_BELOW_PX = 1100;
/** The splitter's thickness. */
const SPLITTER_PX = 6;
/** The model's share of the width side by side, and of the height stacked. */
export const DEFAULT_SPLIT = { ratio: 0.55, stackedRatio: 0.58 };
/** How far the splitter goes either way: neither side gets less than this share. */
const MIN_SHARE = 0.22;
/** Over the scene and its overlays; under the bottom slot and the dialogs. */
const SPLIT_SEAT = 'z-[90]';
/**
 * The bottom slot's seat, all in CSS so it follows the variables it reads
 * without a layout pass. Centred on the scene, not the window — the rail,
 * the editor pane and a split workspace take real width off its sides — and
 * no wider than the scene, so a workspace that wraps its content wraps it
 * instead of being clipped. It sits 1.5rem off the scene's bottom edge;
 * under Tailwind's `lg` the scale bar and the unit chips own that row, so
 * it sits one row up (68px). A bare embed with no status chips moves it
 * with `--fluidcad-animation-bottom`. Over the drag readout (z 110), which
 * lifts itself above the open strip ({@link WorkspaceHost.openElement}).
 * `tight:` (styles.css: the comfortable density) is one row up at any
 * width: the chips are larger there and reach the centre.
 */
const BOTTOM_SEAT = 'bottom-[calc(var(--fluidcad-scene-bottom,0px)+var(--fluidcad-animation-bottom,1.5rem))] '
  + 'max-lg:bottom-[calc(var(--fluidcad-scene-bottom,0px)+var(--fluidcad-animation-bottom,68px))] '
  + 'tight:bottom-[calc(var(--fluidcad-scene-bottom,0px)+var(--fluidcad-animation-bottom,68px))] '
  + 'left-[calc(50%+(var(--fluidcad-scene-left,0px)-var(--fluidcad-scene-right,0px))/2)] -translate-x-1/2 z-[115] '
  + 'w-max max-w-[calc(100%-var(--fluidcad-scene-left,0px)-var(--fluidcad-scene-right,0px)-1rem)]';
/**
 * The full slot's seat: the model's area, all in CSS so it follows the
 * variables without a layout pass. Under the toolbars; from the left edge
 * the docked panel column starts at (`--fluidcad-panel-left`: past the
 * rail's gutter, the code column and the project Parameters column, so the
 * code shows beside the page and a floating rail stays clickable); to the
 * split workspace and its splitter on the right, or above it stacked. Over every
 * layer the scene's own overlays sit in (the History column, the view
 * settings, the bottom slot: z 99 to 116), under the toolbars' menus and the
 * dialogs. The readouts drawn higher than that over the scene step back while
 * it is open (`[data-scene-overlay]`, styles.css). A workspace that keeps the
 * panel column ({@link WorkspaceSpec.keepsPanels}) has the same seat, a layer
 * lower (z 118), with the column over it (z 119) and both under the toolbar
 * and its tooltips ({@link FULL_PANELS_FLAG}, {@link KEEPS_PANELS_FLAG}).
 */
const FULL_SEAT = 'top-[var(--fluidcad-chrome-top,104px)] left-[var(--fluidcad-panel-left,0px)] '
  + 'right-[var(--fluidcad-scene-right,0px)] bottom-[var(--fluidcad-scene-bottom,0px)] z-[119]';
/** Set on the container, to the workspace's id, while a workspace holds the full slot: what styles.css hides the scene's readouts by. */
const FULL_FLAG = 'workspaceFull';
/**
 * Set on the container beside {@link FULL_FLAG} while the workspace in the
 * full slot keeps the docked panel column on screen
 * ({@link WorkspaceSpec.keepsPanels}): what styles.css lifts the column over
 * the workspace by.
 */
const FULL_PANELS_FLAG = 'workspaceFullPanels';
/**
 * Set on the root of a workspace that keeps the docked panel column
 * ({@link WorkspaceSpec.keepsPanels}), for as long as it lives: with
 * {@link FULL_PANELS_FLAG} on the container, styles.css seats it one layer
 * under the column, and the column one under the toolbar, whose tooltips
 * hang over both.
 */
const KEEPS_PANELS_FLAG = 'workspaceKeepsPanels';
/**
 * A maximized split workspace's seat ({@link WorkspaceHost.setMaximized}): the
 * model's area as the full slot's seat has it, to the container's right and
 * bottom edges, since the scene, hidden, keeps the room it had beside the
 * workspace. The full slot's layer: over the scene's own overlays.
 */
const MAXIMIZED_SEAT = 'top-[var(--fluidcad-chrome-top,104px)] left-[var(--fluidcad-panel-left,0px)] right-0 bottom-0 z-[119]';

/**
 * The workspaces (`docs/workspace-panels-plan.md`, phase 1): each
 * registered with what it declares ({@link WorkspaceSpec}) and its code
 * ({@link WorkspaceModule}), and given a frame, a place, a lifecycle and the
 * calls of {@link WorkspaceContext}.
 *
 * The `split` slot seats one workspace beside the model, the model on the left;
 * on a window narrower than {@link STACK_BELOW_PX} the workspace goes under the
 * model. The splitter between them is dragged. The scene gives up the room
 * through `--fluidcad-scene-right` / `--fluidcad-scene-bottom`, which the
 * scene and the chrome hung on its right and bottom edges read.
 *
 * The `bottom` slot lays one workspace over the bottom of the scene, centred
 * ({@link seatBottom}). It takes no room: the scene keeps its size and the
 * model is not framed again. A bottom workspace is opened on something
 * ({@link WorkspaceHandle.open}).
 *
 * The `full` slot puts one workspace in the model's place, a document tab's
 * content ({@link openForDocument}): the scene is hidden, not taken down,
 * so the model does not rebuild when the workspace goes, and nothing about it
 * is laid out again or framed again either way. A workspace open in the split
 * slot stays beside it. Nothing of a full workspace is remembered. On a page
 * with a toolbar ({@link WorkspaceHostEnv.toolbar}) its buttons are all the
 * toolbar shows meanwhile.
 *
 * One workspace holds a slot at a time: opening another closes it. The slots
 * are independent of each other.
 *
 * Where the splitter sits, whether a workspace is open and the workspace's own
 * state are remembered per project, unless the workspace says not to
 * ({@link WorkspaceSpec.remember}). A workspace that does not apply to the
 * scene on screen closes; one left open in the project opens again with
 * the first scene it applies to. A workspace applies to the kinds of scene it
 * names ({@link WorkspaceSpec.scenes}) while the fact it waits on holds
 * ({@link WorkspaceSpec.when}, from the engine with each render); while that
 * fact does not hold its launcher is off, saying why
 * ({@link WorkspaceSpec.whenMissing}).
 *
 * A workspace of the split slot belongs to the model it was opened beside
 * (WP 5.9), unless it follows the project ({@link WorkspaceSpec.follows}):
 * then it is open or closed in the project whatever model is on screen, as a
 * bottom workspace is, and a scene change never takes it away. Opened by any
 * route — its launcher, a command, the page's code,
 * an agent — it is open on the model file on screen, or, opened while none
 * is, on the next one shown. Another model on screen, it closes, the scene's
 * doing, not the user's; its model back, it opens again, shown what it was
 * last shown with on that model. Open or closed is kept per model file;
 * where the splitter sits and the workspace's own state are the same on every
 * model. One workspace may be open on several models: it is one workspace, shown
 * each model's arguments, and its session turned to each model's values, as
 * the models come and go. A file renamed keeps its workspaces
 * ({@link handleFileRenamed}); a file deleted takes what was remembered of
 * it ({@link handleFileRemoved}). A model's tab closed takes its workspace off
 * the screen with it, the model leaving it, and what is remembered stays, so
 * the workspace is back with the file. What the scene holds still decides on
 * top of that: a workspace open on a model whose render loses the fact it waits
 * on closes, and comes back with it. A workspace not remembered
 * ({@link WorkspaceSpec.remember} false, the Page workspace) belongs to its models
 * all the same, for the page's life.
 *
 * A split workspace's maximize button ({@link setMaximized}) puts it in the
 * model's place, the scene hidden as under a full workspace, until it is
 * pressed again, Esc, or the workspace closes; remembered with its share of
 * the room. It is the host's: the workspace is told only how it is seated
 * ({@link WorkspaceInstance.onLayout}).
 *
 * A workspace may take the viewport's clicks ({@link WorkspaceContext.model}`.pick`):
 * the host shows the hint, ends the pick on Esc, and the page asks
 * {@link isPicking} before its own tools get a click. That one question in
 * the page's click chain serves every workspace: the viewer's click
 * interceptors are asked before a click is picked and never see what it
 * hit, so the host cannot take the click there.
 *
 * A workspace reads the model's selection ({@link WorkspaceContext.selection}) and
 * holds view state per model file in its session
 * ({@link WorkspaceContext.session}): in memory only, scoped to the file on
 * screen, each file's kept while another tab shows, and readable by the
 * page through the handle ({@link WorkspaceHandle.session}) whether the workspace
 * is open or not. It asks the engine's providers through the page
 * ({@link WorkspaceContext.data}), never the engine client itself, and has the
 * engine's outputs written through the page's Export dialog
 * ({@link WorkspaceContext.outputs}).
 *
 * With the page's commands ({@link WorkspaceHostEnv.commands}) a workspace's title
 * bar buttons are commands, offered while it is open and removed with it.
 *
 * A document's tab shows its kind's workspace ({@link openForDocument}): in
 * the full slot for a document about no model, in the split slot beside
 * the model for one about a model. Leaving the tab closes it again
 * ({@link leaveDocument}): the tab, not the project's memory, holds such
 * a workspace open, and the models it is open on are left as they were.
 *
 * A workspace may be registered at any time: one registered after a render is
 * told of that render at once, as the others were, and one left open in
 * the project opens as soon as its memory is read. A workspace that asks for
 * it has a button in the side rail ({@link WorkspaceSpec.rail}).
 */
export class WorkspaceHost {
  private readonly entries: HostedWorkspace[] = [];
  private readonly splitter: HTMLDivElement;
  private readonly hint: HTMLDivElement;
  private readonly project: Promise<string | null>;
  /** The project's root once {@link project} answers: what the model files are remembered from. Null until then, and when unknown. */
  private root: string | null = null;
  private stacked = false;
  private dragging: { pointer: number; moved: boolean } | null = null;
  private refitFrame = 0;
  private picking: { entry: HostedWorkspace; request: WorkspacePickRequest } | null = null;
  /** The workspace whose light is on the model, so closing another leaves it lit. */
  private lit: HostedWorkspace | null = null;
  /** The model file on screen as of the last render: the file the sessions are of. */
  private sceneFile: string | null = null;
  /** The document whose tab is active, while its kind's workspace is one of the host's. */
  private document: HeldDocument | null = null;
  /** The last render the workspaces were told of; null before the first. */
  private rendered: { render: WorkspaceSceneRender | undefined } | null = null;
  /** The split workspace in the model's place, maximized; null while none is. */
  private maximized: HostedWorkspace | null = null;
  private readonly onKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && this.picking) {
      event.preventDefault();
      event.stopPropagation();
      const { request } = this.picking;
      this.endPick();
      request.onCancel?.();
    }
  };
  /**
   * Esc restores a maximized workspace when nothing else takes it, as the
   * app's other last-resort Esc handlers decide (the dialogs that close on
   * Esc from anywhere, `PanelShell`): an Esc another handler consumed
   * (`defaultPrevented`), or typed into a text field or the code editor, is
   * left alone. Heard on the window as it bubbles, so every handler of the
   * page hears it first; a pick's Esc never gets here.
   */
  private readonly onMaximizedKey = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented || isEditableTarget(event.target) || !this.maximized) {
      return;
    }
    event.preventDefault();
    this.setMaximized(this.maximized, false);
  };

  constructor(private readonly env: WorkspaceHostEnv) {
    this.splitter = document.createElement('div');
    this.splitter.dataset.ref = 'workspace-splitter';
    // `touch-none`: the drag is the splitter's from its first pixel; left to
    // the browser, a finger's movement becomes a pan of the page a few pixels
    // in and the pointer is cancelled. And 6 px is a mouse's target, not a
    // finger's: where the main pointer is a finger an unseen strip 9 px
    // deep on every side takes the press too, 24 px across the bar whichever
    // way it lies (side by side or stacked), as the History panel's
    // breakpoint bar grows its own reach. A mouse gets the 6 px it always had.
    // The same under the comfortable density (`comfortable:`, ui/density.ts),
    // which also knows the touch screen of a device whose main pointer is a mouse.
    this.splitter.className = 'absolute z-[91] hidden bg-base-content/10 hover:bg-primary/40 transition-colors touch-none '
      + 'pointer-coarse:before:absolute pointer-coarse:before:-inset-[9px] '
      + 'comfortable:before:absolute comfortable:before:-inset-[9px]';
    env.container.appendChild(this.splitter);
    this.hint = document.createElement('div');
    this.hint.dataset.ref = 'workspace-pick-hint';
    // Over the scene, above a full workspace's layer: it steps back while one is open.
    this.hint.dataset.sceneOverlay = '';
    this.hint.className = 'fluidcad-scene-message absolute top-[calc(var(--fluidcad-chrome-top,104px)+12px)] '
      + 'left-[calc(50%+(var(--fluidcad-scene-left,0px)-var(--fluidcad-scene-right,0px))/2)] z-[150] hidden -translate-x-1/2 '
      + 'panel-bg border border-primary/40 rounded-full px-4 py-1.5 text-xs text-base-content/85 shadow pointer-events-none';
    env.container.appendChild(this.hint);
    this.bindSplitter();
    window.addEventListener('resize', () => this.layout());
    this.project = env.projectKey().catch(() => null);
    // Before any workspace's memory is read: the files in it are from the root.
    void this.project.then((root) => {
      this.root = root;
    });
  }

  /**
   * The project's root, absolute, once the page knows it; null when it
   * cannot: what the workspaces' memory is kept for. What else the page keeps
   * per project for its workspaces (their picks, WP 5.12) is read for the
   * same root.
   */
  get projectRoot(): Promise<string | null> {
    return this.project;
  }

  /** Add a workspace: its frame is built and its code mounted, hidden until it is opened. */
  register<I extends WorkspaceInstance>(spec: WorkspaceSpec, module: WorkspaceModule<I>): WorkspaceHandle<I> {
    if (this.entries.some(entry => entry.spec.id === spec.id)) {
      throw new Error(`A workspace "${spec.id}" is already registered.`);
    }
    const entry = new HostedWorkspace(this, this.env.container, spec, this.env.commands, this.env.toolbar !== undefined);
    const root = entry.frame.root;
    if (spec.slot === 'bottom') {
      WorkspaceHost.seatBottom(root);
    } else if (spec.slot === 'full') {
      root.classList.add(...FULL_SEAT.split(' '));
      // Opaque, in the model's place: nothing under it reads through.
      if (root.classList.contains('panel-bg')) {
        root.classList.replace('panel-bg', 'bg-base-100');
      }
    } else {
      root.classList.add(SPLIT_SEAT);
    }
    this.entries.push(entry);
    entry.instance = module.mount(entry.context());
    // Registered after a render: told of it as the workspaces registered before were.
    if (this.rendered) {
      entry.instance.onSceneRendered?.(this.rendered.render);
    }
    this.addRailButton(entry);
    void this.project.then((key) => {
      if (this.entries.includes(entry)) {
        this.restore(entry, key);
      }
    });
    return entry as unknown as WorkspaceHandle<I>;
  }

  /**
   * A workspace's button as a command of the page: `<workspace id>.<command id>`,
   * listed in Quick Find as "<workspace title>: <label>" ("Flat pattern: Fit"),
   * its tooltip the button's, under the workspace's title as its bench.
   */
  static commandSpec(workspace: WorkspaceSpec, command: WorkspaceCommandSpec): CommandSpec {
    return {
      id: WorkspaceFrame.commandId(workspace.id, command.id),
      title: `${workspace.title}: ${command.label ?? command.title}`,
      tip: command.title,
      ...(command.icon !== undefined ? { icon: command.icon } : {}),
      ...(command.iconSrc !== undefined ? { iconSrc: command.iconSrc } : {}),
      toolbar: WorkspaceFrame.toolbarOf(workspace.id),
      bench: workspace.title,
      ...(command.toggle ? { toggle: true } : {}),
      ...(command.keywords ? { keywords: command.keywords } : {}),
      ...(command.shortcut ? { shortcut: command.shortcut } : {}),
      ...(workspace.package !== undefined ? { package: workspace.package } : {}),
    };
  }

  /** What a workspace's rail button is called: its title, and the package that adds it. */
  static railLabelOf(spec: WorkspaceSpec): string {
    return spec.package !== undefined ? `${spec.title} (${spec.package})` : spec.title;
  }

  /**
   * Seat an element in the bottom slot: the strip centred over the bottom of
   * the scene. For a host's bottom workspaces, and for a page that shows such a
   * workspace on its own, with no host (the read-only viewer's animate bar).
   */
  static seatBottom(root: HTMLElement): void {
    root.classList.add(...BOTTOM_SEAT.split(' '));
  }

  /** The root of the workspace open in `slot`, for what must keep clear of it; null when the slot is empty. */
  openElement(slot: WorkspaceSlot): HTMLElement | null {
    return this.entries.find(entry => entry.opened && entry.spec.slot === slot)?.frame.root ?? null;
  }

  /** A workspace's pick owns the viewport's clicks. */
  get isPicking(): boolean {
    return this.picking !== null;
  }

  /** A click on the model while a pick is armed: it is the workspace's. */
  handleClick(shapeId: string | null, sub: SubSelection | null): void {
    this.picking?.request.onPick({ shapeId, sub });
  }

  /** What is under the pointer in the model, told to the open workspaces. */
  handleModelHover(shapeId: string | null, sub: SubSelection | null): void {
    for (const entry of this.entries) {
      if (entry.opened) {
        entry.instance.onModelHover?.(shapeId, sub);
      }
    }
  }

  /**
   * After every render: a workspace the scene is not for (its kind, the fact the
   * workspace waits on, or — a split workspace — another model than the ones it is
   * open on) closes, with the session still of the model it was shown on;
   * the sessions turn to the file on screen; every workspace is told; one that
   * stays open on another model of its own is shown what it last had on
   * that one; one open on this model, or left open in this project, opens
   * with it; and each launcher says whether the scene has what its workspace
   * waits on.
   *
   * The scene takes workspaces away and brings them back, never the user: what
   * is remembered of them does not change, except that a split workspace open
   * with no model to belong to now belongs to this one.
   */
  handleSceneRendered(render?: WorkspaceSceneRender): void {
    this.rendered = { render };
    let file = this.sceneFile;
    if (this.env.filePath) {
      file = this.env.filePath();
    } else if (render) {
      file = render.filePath;
    }
    const key = this.keyOf(file);
    const moved = key !== this.sceneKey;
    // What goes leaves first, while its session is still the file it was shown on.
    for (const entry of [...this.entries]) {
      if (entry.opened && !this.stays(entry, key, moved)) {
        this.setOpen(entry, false, undefined, 'scene');
      }
    }
    this.sceneFile = file;
    // A split workspace open on no model belongs to the first one shown with it.
    const adopted = new Set<HostedWorkspace>();
    for (const entry of [...this.entries]) {
      if (key !== null && entry.opened && WorkspaceHost.followsModel(entry.spec) && entry.memory.open && this.document?.entry !== entry) {
        this.tie(entry, key);
        adopted.add(entry);
      }
    }
    for (const entry of [...this.entries]) {
      if (!this.entries.includes(entry)) {
        continue;
      }
      entry.instance.onSceneRendered?.(render);
      // Open on this model too: the same workspace, shown what it last had on this one.
      if (moved && key !== null && entry.opened && WorkspaceHost.followsModel(entry.spec) && !adopted.has(entry) && this.document?.entry !== entry) {
        this.open(entry, entry.argsOn(key), 'scene');
      }
    }
    this.openWanted();
    for (const entry of this.entries) {
      this.blockLauncher(entry);
    }
    // What the workspaces wait on may hold now, or no more: the rail's buttons say so.
    this.env.rail?.sync();
  }

  /**
   * A model file was renamed or moved (the editor's rename, which rewrites
   * the files that import it): the workspaces open on it are open on the new
   * path, shown what they were shown there, and the scene, if it showed the
   * file, shows it under the new name until the next render says so. One
   * whose memory of the file a deletion took first (the watcher can tell the
   * old name gone before the rename answers) gets it back.
   */
  handleFileRenamed(fromPath: string, toPath: string): void {
    const from = this.keyOf(fromPath);
    const to = this.keyOf(toPath);
    if (from === null || to === null || from === to) {
      return;
    }
    for (const entry of this.entries) {
      if (entry.moveFile(from, to)) {
        this.remember(entry, {});
      }
    }
    if (this.sceneKey === from) {
      this.sceneFile = toPath;
    }
    this.openWanted();
    this.env.rail?.sync();
  }

  /**
   * A file was deleted (the tab menu's Remove file, an agent, the disk): what
   * the workspaces remember of it goes. A workspace open beside it stays while the
   * scene shows it; the page's life long the workspaces keep the file in mind,
   * so a rename this deletion was the first half of, or the file back on
   * disk (a checkout in mid-flight), gives it back ({@link handleFileRenamed},
   * {@link handleFileAdded}).
   */
  handleFileRemoved(path: string): void {
    const key = this.keyOf(path);
    if (key === null) {
      return;
    }
    for (const entry of this.entries) {
      if (entry.dropFile(key)) {
        this.remember(entry, {});
      }
    }
  }

  /**
   * A file appeared on disk: a workspace whose memory of it a deletion took
   * this page's life (a checkout that removed and wrote it again) is open on
   * it again, unless another split workspace was opened on it meanwhile.
   */
  handleFileAdded(path: string): void {
    const key = this.keyOf(path);
    if (key === null) {
      return;
    }
    for (const entry of this.entries) {
      const taken = entry.spec.slot === 'split'
        && this.entries.some(other => other !== entry && other.spec.slot === 'split' && other.memory.files.includes(key));
      if (entry.undropFile(key, taken)) {
        this.remember(entry, {});
      }
    }
    this.openWanted();
    this.env.rail?.sync();
  }

  /**
   * A document's tab became active (`kind`, the file's kind, names the workspace
   * it shows): the kind's workspace opens with `args` (default
   * {@link WorkspaceDocumentArgs}), and the document entered before is left. A
   * document about no model opens a workspace of the full slot, in the model's
   * place; one about a model (`kind.subject` `import` or `field`) opens a
   * workspace of the split slot, beside the model. From one document of the kind
   * to the next the workspace stays open and is told the new file. Activated
   * again while it stays active — its tab clicked again, its code shown —
   * the workspace is told only what is new, and opened again if it was closed
   * meanwhile, by hand too.
   *
   * The tab holds the workspace open while its file is active: leaving closes
   * it, nothing of it is remembered in the project, and a render that
   * takes it away brings it back with a scene it applies to. One the user
   * closes stays closed until the tab is activated again. A split workspace the
   * user had open before is the same workspace: its launcher toggles it while
   * the document holds it, opening it on the document, and leaving the
   * document leaves it open, about no document, as the user had it.
   *
   * Returns whether the kind's workspace took the model's place (a workspace of the
   * full slot). False too when the workspace is none of the host's (the
   * Parameters column, which is the page's own) or none that fits the kind
   * (a split workspace for a document about no model): the page opens what it
   * opens — and the document entered before is left all the same.
   */
  openForDocument(kind: WorkspaceDocumentKind, absPath: string, args?: unknown): boolean {
    const about = kind.subject === 'import' || kind.subject === 'field';
    const entry = kind.workspace === undefined
      ? undefined
      : this.entries.find(candidate => candidate.spec.id === kind.workspace
        && (candidate.spec.slot === 'full' || (about && candidate.spec.slot === 'split')));
    const held = this.document;
    if (!entry || (held && held.entry !== entry)) {
      this.leaveDocument();
    }
    if (!entry) {
      return false;
    }
    const full = entry.spec.slot === 'full';
    const same = held !== null && held.entry === entry && held.path === absPath ? held : null;
    const shown = args ?? same?.args ?? ({ document: absPath } satisfies WorkspaceDocumentArgs);
    if (same && entry.opened && (args === undefined || JSON.stringify(args) === JSON.stringify(same.args))) {
      // Its tab clicked again, as it is: nothing new to tell.
      same.closed = false;
      return full;
    }
    this.document = { path: absPath, entry, args: shown, closed: false };
    this.open(entry, shown, 'document');
    return full;
  }

  /**
   * The document's tab is no longer active (another tab is, or none): the
   * workspace it opened closes, and the model is back in its place. A split
   * workspace the user had open on the model on screen before the document took
   * it stays open, about no document, shown what it last had on that model;
   * one open on another model only closes, and is back with that model. A
   * split workspace the document's took the place of comes back if it is open
   * on the model on screen.
   */
  leaveDocument(): void {
    const held = this.document;
    if (!held) {
      return;
    }
    this.document = null;
    const entry = held.entry;
    if (entry.spec.slot !== 'split') {
      this.setOpen(entry, false, undefined, 'document');
      return;
    }
    if (entry.opened && this.wanted(entry, this.sceneKey)) {
      // Shown again with what it had on this model: no document holds it now.
      this.open(entry, entry.argsOn(this.sceneKey), 'document');
      return;
    }
    this.setOpen(entry, false, undefined, 'document');
    // The split workspace open on this model before the document's took its place comes back.
    this.openWanted();
  }

  /**
   * The active document's file changed what its workspace is to be shown (the
   * model it names, say): the workspace is told `args` if it is open, and is
   * opened with them when its tab is activated again. Nothing for a file
   * whose tab holds no workspace, and a workspace the user closed stays closed.
   */
  updateDocument(absPath: string, args: unknown): void {
    const held = this.document;
    if (!held || held.path !== absPath || JSON.stringify(args) === JSON.stringify(held.args)) {
      return;
    }
    held.args = args;
    if (held.entry.opened) {
      held.entry.instance.onShow?.(args);
    }
  }

  /** The file whose tab holds one of the host's workspaces open (closed by hand meanwhile too); null when none does. */
  get documentPath(): string | null {
    return this.document?.path ?? null;
  }

  /** @internal The file whose tab holds `entry` open; null when no document's does. */
  documentOf(entry: HostedWorkspace): string | null {
    return this.document?.entry === entry ? this.document.path : null;
  }

  /**
   * What a workspace's launcher says while it is off: the workspace's
   * {@link WorkspaceSpec.whenMissing}, or one made of its title.
   */
  static whenMissingOf(spec: WorkspaceSpec): string {
    return spec.whenMissing ?? `${spec.title} has nothing to show for this model.`;
  }

  /**
   * @internal Turn the workspace's launcher off, saying why, while the scene on
   * screen is told not to hold the fact the workspace waits on; on otherwise.
   * Nothing for a launcher that cannot be refused.
   */
  blockLauncher(entry: HostedWorkspace): void {
    entry.launcher?.setBlocked?.(this.factMissing(entry) ? WorkspaceHost.whenMissingOf(entry.spec) : null);
  }

  /**
   * The timeline made another row active without a render (a part row
   * clicked): every workspace is told, open or not. `row` is one of the last
   * render's rows, or null.
   */
  handleActiveRow(row: SceneObjectRender | null): void {
    for (const entry of [...this.entries]) {
      entry.instance.onActiveRow?.(row);
    }
  }

  /** @internal The file the workspaces' sessions are of now. */
  get sessionFile(): string | null {
    return this.sceneFile;
  }

  /** @internal The model's faces and edges selected, as plain data. */
  selection(): WorkspaceSelection[] {
    const selected: WorkspaceSelection[] = [];
    for (const entity of this.env.selection?.selection() ?? []) {
      const { type, index } = entity.sub;
      if (type === 'face' || type === 'edge') {
        selected.push({ shapeId: entity.shapeId, sub: { type, index }, instanceId: entity.instanceId ?? null });
      }
    }
    return selected;
  }

  /** @internal */
  subscribeSelection(entry: HostedWorkspace, listener: (selection: WorkspaceSelection[]) => void): () => void {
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
   * @internal A workspace's query, passed to the page as it was asked. Always
   * a promise, so a page that throws at once rejects as one that fails later.
   */
  async query<T>(id: string, args: unknown, signal: AbortSignal | undefined): Promise<T | null> {
    if (!this.env.query) {
      return null;
    }
    return this.env.query<T>(id, args, signal);
  }

  /**
   * @internal A workspace's off-screen build: the model it names, from its own
   * values (`literals`), or the model on screen, from what is on screen
   * (`session`), with the workspace's values on top (D28). The build is the
   * workspace's: released with it. Refused at once, with no request, on a page
   * that lends no builds, for a workspace that is gone, and for the model on
   * screen while none is.
   */
  buildModel(entry: HostedWorkspace, request: WorkspaceModelRequest, options: ModelBuildOptions = {}): ModelBuild {
    const models = this.env.models;
    if (!models || !this.entries.includes(entry)) {
      return WorkspaceHost.refusedModel(request.model?.path ?? '', 'This page builds no models off screen.');
    }
    const onScreen = this.env.filePath ? this.env.filePath() : this.sceneFile;
    if (!request.model && !onScreen) {
      return WorkspaceHost.refusedModel('', 'No model is on screen to build.');
    }
    const target: Pick<ModelBuildRequest, 'file' | 'exportName' | 'base'> = request.model
      ? {
        file: request.model.path,
        ...(request.model.exportName !== undefined ? { exportName: request.model.exportName } : {}),
        base: 'literals',
      }
      : { file: onScreen!, base: 'session' };
    const build = models.build({
      ...target,
      ...(request.params !== undefined ? { params: request.params } : {}),
      ...(request.configuration !== undefined ? { configuration: request.configuration } : {}),
      ...(request.queries !== undefined ? { queries: request.queries } : {}),
    }, options);
    entry.models.set(build, entry.hold(() => models.release(build)));
    return build;
  }

  /** @internal A workspace lets one of its builds go; another workspace's, or one already gone, is left alone. */
  releaseModel(entry: HostedWorkspace, build: ModelBuild): void {
    const release = entry.models.get(build);
    if (release) {
      entry.models.delete(build);
      release();
    }
  }

  /** @internal The picture of one of a workspace's builds. */
  async modelPicture(entry: HostedWorkspace, build: ModelBuild, options: ModelPictureOptions | undefined, signal: AbortSignal | undefined): Promise<string | null> {
    return this.modelsOf(entry, build).picture(build, options, signal);
  }

  /** @internal The parameters of one of a workspace's builds. */
  async modelParameters(entry: HostedWorkspace, build: ModelBuild): Promise<ModelBuildParameters | null> {
    return this.modelsOf(entry, build).parameters(build);
  }

  /** @internal A provider's answer about one of a workspace's builds. */
  async modelQuery<T>(entry: HostedWorkspace, build: ModelBuild, id: string, args: unknown, signal: AbortSignal | undefined): Promise<T | null> {
    return this.modelsOf(entry, build).query<T>(build, id, args, signal);
  }

  /** The page's builds, for a build `entry` holds; throws for any other. */
  private modelsOf(entry: HostedWorkspace, build: ModelBuild): NonNullable<WorkspaceHostEnv['models']> {
    const models = this.env.models;
    if (!models || !entry.models.has(build)) {
      throw new Error('This model build is not this workspace\'s: it was released, or it was never built for it.');
    }
    return models;
  }

  /**
   * The models of a workspace context no page builds for (the read-only
   * viewer's standalone animate bar): every build refused at once, every
   * other call rejecting as for a build that is not the workspace's.
   */
  static readonly NO_MODELS: WorkspaceModels = {
    build: request => WorkspaceHost.refusedModel(request.model?.path ?? '', 'This page builds no models off screen.'),
    picture: async () => {
      throw new Error('This page builds no models off screen.');
    },
    parameters: async () => {
      throw new Error('This page builds no models off screen.');
    },
    query: async () => {
      throw new Error('This page builds no models off screen.');
    },
    release: () => {},
  };

  /** A build refused before any request: the handle a workspace is answered with, already settled and released. */
  private static refusedModel(file: string, message: string): ModelBuild {
    const outcome: ModelBuildRefused = { state: 'refused', status: 0, message };
    return { id: 0, request: { file }, outcome, built: Promise.resolve(outcome), released: true };
  }

  /** @internal A workspace's output, handed to the page's Export dialog as it was asked, its input too; nothing from a workspace that is gone. */
  openOutput(entry: HostedWorkspace, id: string, args: Record<string, unknown> | undefined, input?: unknown): void {
    if (this.entries.includes(entry)) {
      if (input === undefined) {
        this.env.openOutput?.(id, args);
      } else {
        this.env.openOutput?.(id, args, input);
      }
    }
  }

  /** @internal */
  open(entry: HostedWorkspace, args: unknown, cause: WorkspaceCause = 'user'): void {
    if (!entry.opened) {
      this.setOpen(entry, true, args, cause);
      return;
    }
    if (this.entries.includes(entry)) {
      // What it is shown on the model on screen; a document's arguments are the document's.
      if (this.document?.entry !== entry) {
        entry.shown(this.sceneKey, args);
      }
      entry.instance.onShow?.(args);
    }
  }

  /** @internal */
  setOpen(entry: HostedWorkspace, open: boolean, args?: unknown, cause: WorkspaceCause = 'user'): void {
    if (open === entry.opened || !this.entries.includes(entry)) {
      return;
    }
    if (open && !this.applies(entry)) {
      return;
    }
    const held = this.document?.entry === entry ? this.document : null;
    if (held) {
      // Closed by the user while its file stays active, it stays closed until the tab is activated again.
      held.closed = !open && cause === 'user';
      if (open && args === undefined) {
        // Its launcher opened it while a document holds it: it is shown that document.
        args = held.args;
      }
    }
    if (open) {
      // One workspace holds a slot: the one there leaves it.
      for (const other of this.entries) {
        if (other !== entry && other.opened && other.spec.slot === entry.spec.slot) {
          this.setOpen(other, false, undefined, cause);
        }
      }
    }
    entry.opened = open;
    entry.launcher?.setActive(open);
    const split = entry.spec.slot === 'split';
    if (entry.spec.slot === 'full') {
      this.coverModel(entry, open);
    }
    if (!open) {
      entry.instance.onHide?.();
      if (this.picking?.entry === entry) {
        this.endPick();
      }
      entry.frame.setVisible(false);
      if (split) {
        this.splitter.classList.add('hidden');
      }
      // What the workspace lit goes with it; another workspace's light stays.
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
      if (held === null) {
        entry.shown(this.sceneKey, args);
      }
      entry.instance.onShow?.(args);
    }
    // The bottom and full slots take no room from the model: the scene keeps
    // its size (hidden under a full workspace), and the model its framing.
    if (split) {
      this.layout();
      this.refitModel();
    } else if (entry.spec.slot === 'full' && this.entries.some(other => other.opened && other.spec.slot === 'split' && other.memory.maximized)) {
      // A maximized split workspace gives the model's place to the full slot's workspace, and takes it back when that goes.
      this.layout();
    }
    this.rememberOpen(entry, open, held !== null, cause);
    this.env.rail?.sync();
  }

  /**
   * What is remembered of a workspace opened or closed. The scene and a
   * document's tab open and close workspaces, not the user: the project's
   * memory stays as it was, while a document holds the workspace too — except
   * that a split workspace opened by any route, a document's tab holding it
   * aside, belongs to the model on screen, or, none on screen, to the next
   * one (by the user's hand only).
   *
   * Closed by the user, a split workspace no longer belongs to the model on
   * screen, held by a document or not: the user closed it there. A workspace of
   * another slot, or one that follows the project, is remembered open or
   * closed in the project as the user left it; held by a document, only once
   * the user closes one they had open before.
   */
  private rememberOpen(entry: HostedWorkspace, open: boolean, held: boolean, cause: WorkspaceCause): void {
    const key = this.sceneKey;
    if (WorkspaceHost.followsModel(entry.spec)) {
      if (open && !held) {
        if (key !== null) {
          this.tie(entry, key);
        } else if (cause === 'user' && !entry.memory.open) {
          this.remember(entry, { open: true });
        }
      } else if (!open && cause === 'user' && (entry.forget(key) || entry.memory.open)) {
        this.remember(entry, { open: false });
      }
      return;
    }
    if (cause === 'user' && (!held || (!open && entry.memory.open))) {
      this.remember(entry, { open });
    }
  }

  /**
   * `entry` belongs to the model `key`: open on it, and not waiting for a
   * model any more. One model has one split workspace: another open on it no
   * longer is.
   */
  private tie(entry: HostedWorkspace, key: string): void {
    for (const other of this.entries) {
      if (other !== entry && other.spec.slot === entry.spec.slot && other.forget(key)) {
        this.remember(other, {});
      }
    }
    if (entry.tie(key)) {
      this.remember(entry, {});
    }
  }

  /**
   * A workspace's button in the side rail, when it asks for one and has a
   * picture to show there: removed with the workspace. Not for a workspace of the
   * `full` slot, which its document's tab opens.
   */
  private addRailButton(entry: HostedWorkspace): void {
    const { spec } = entry;
    if (!spec.rail || !this.env.rail || spec.slot === 'full' || (spec.icon === undefined && spec.iconSrc === undefined)) {
      return;
    }
    entry.hold(this.env.rail.addWorkspace({
      id: spec.id,
      label: WorkspaceHost.railLabelOf(spec),
      ...(spec.iconSrc !== undefined ? { iconSrc: spec.iconSrc } : { icon: spec.icon }),
      isOpen: () => entry.opened,
      blocked: () => (this.entries.includes(entry) && this.factMissing(entry) ? WorkspaceHost.whenMissingOf(spec) : null),
      toggle: () => entry.toggle(),
    }));
  }

  /**
   * The model's area under a full workspace, or back: the scene hidden but kept
   * — its canvas, its camera, the model on it — so nothing rebuilds and
   * nothing is framed again on the way back; the container marked with the
   * workspace's id, which hides the readouts drawn over the scene above the
   * workspace's layer (`[data-scene-overlay]`, styles.css); the toolbar showing
   * the workspace's buttons in place of the model's tools. A pick of the model
   * ends, told as Esc tells it: there is no model to click.
   */
  private coverModel(entry: HostedWorkspace, covered: boolean): void {
    this.env.scene.style.visibility = covered ? 'hidden' : '';
    // A workspace with no title bar has no cells: the bar is emptied all the same.
    this.env.toolbar?.cover(covered ? entry.frame.tools ?? document.createElement('div') : null);
    if (covered) {
      this.env.container.dataset[FULL_FLAG] = entry.spec.id;
    } else {
      delete this.env.container.dataset[FULL_FLAG];
    }
    if (covered && entry.spec.keepsPanels) {
      this.env.container.dataset[FULL_PANELS_FLAG] = '';
    } else {
      delete this.env.container.dataset[FULL_PANELS_FLAG];
    }
    if (covered && this.picking) {
      const { request } = this.picking;
      this.endPick();
      request.onCancel?.();
    }
  }

  /** @internal */
  dispose(entry: HostedWorkspace): void {
    if (!this.entries.includes(entry)) {
      return;
    }
    // Going away is not a close by hand: what is remembered stays as it was.
    entry.memoryKey = null;
    if (this.document?.entry === entry) {
      // The document's workspace going away leaves the document.
      this.leaveDocument();
    }
    this.setOpen(entry, false);
    // A closed workspace can still hold a pick or a light; neither outlives it.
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
      // The launcher is nobody's now: no reason of this workspace's keeps it off.
      entry.launcher.onClick = undefined;
      entry.launcher.setBlocked?.(null);
      entry.launcher = null;
    }
  }

  /** @internal */
  startPick(entry: HostedWorkspace, request: WorkspacePickRequest): WorkspacePickSession {
    const displaced = this.picking;
    this.endPick();
    const picking = { entry, request };
    this.picking = picking;
    this.hint.textContent = request.hint;
    this.hint.classList.remove('hidden');
    window.addEventListener('keydown', this.onKey, true);
    this.env.onPickingChange?.();
    // Another workspace's pick ended by this one is told as Esc tells it: that workspace did not end it itself.
    if (displaced && displaced.entry !== entry) {
      displaced.request.onCancel?.();
    }
    return {
      end: () => {
        if (this.picking === picking) {
          this.endPick();
        }
      },
    };
  }

  /** @internal */
  highlight(entry: HostedWorkspace, entries: Parameters<LiveHighlight['draw']>[0]): void {
    this.lit = entries.length > 0 ? entry : null;
    this.env.highlight.draw(entries);
  }

  /** @internal */
  remember(entry: HostedWorkspace, change: Partial<WorkspaceMemory>): void {
    entry.memory = { ...entry.memory, ...change };
    if (!entry.memoryKey) {
      return;
    }
    // The model files are a split workspace's alone, one that follows the model; being maximized, any split workspace's.
    const { files, maximized, ...rest } = entry.memory;
    const stored = {
      ...rest,
      ...(entry.spec.slot === 'split' ? { maximized } : {}),
      ...(WorkspaceHost.followsModel(entry.spec) ? { files } : {}),
    };
    try {
      globalThis.localStorage?.setItem(entry.memoryKey, JSON.stringify(stored));
    } catch {
      // A browser that keeps nothing: the layout is not remembered.
    }
  }

  /**
   * A model file as the workspaces' memory names it: from the project's
   * root, with forward slashes (`parts/bracket.part.js`); a file outside
   * the root, or any while the root is not known, by its whole path, with
   * forward slashes.
   */
  static fileKey(root: string | null, path: string): string {
    const file = path.replace(/\\/g, '/');
    const base = root?.replace(/\\/g, '/').replace(/\/+$/, '');
    return base && file.startsWith(`${base}/`) ? file.slice(base.length + 1) : file;
  }

  /** {@link fileKey} of `path` in this project; null for no file. */
  private keyOf(path: string | null | undefined): string | null {
    return path ? WorkspaceHost.fileKey(this.root, path) : null;
  }

  /** The model file on screen as the workspaces' memory names it; null while none is. */
  private get sceneKey(): string | null {
    return this.keyOf(this.sceneFile);
  }

  /**
   * Whether a workspace is to be open on the model `key` (null: none on screen)
   * when it applies to the scene: a document's while its tab holds it and the
   * user did not close it; a split workspace's when it is open on that model, or
   * open with no model to belong to yet; one that follows the project when it
   * is open in the project, remembered or not; another slot's when it is left
   * open in the project.
   */
  private wanted(entry: HostedWorkspace, key: string | null): boolean {
    const held = this.document?.entry === entry ? this.document : null;
    if (held) {
      return !held.closed;
    }
    if (entry.spec.slot === 'split') {
      if (!WorkspaceHost.followsModel(entry.spec)) {
        return entry.memory.open;
      }
      return entry.memory.open || (key !== null && entry.memory.files.includes(key));
    }
    return entry.memory.open && entry.memoryKey !== null;
  }

  /**
   * Whether an open workspace stays open through a render of the model `key`:
   * it applies to the scene, and — a split workspace that follows the model
   * and no document holds, when the render is of another model — it is open
   * on that one too. The same model rendered again keeps what is open beside
   * it; one that follows the project stays whatever the model.
   */
  private stays(entry: HostedWorkspace, key: string | null, moved: boolean): boolean {
    if (!this.applies(entry)) {
      return false;
    }
    if (!moved || !WorkspaceHost.followsModel(entry.spec) || this.document?.entry === entry) {
      return true;
    }
    return this.wanted(entry, key);
  }

  /**
   * Open each workspace the model on screen wants open and does not have open
   * (the scene's doing): a document's first, which takes its slot; then each
   * split workspace open on this model; then one waiting for a model, or left
   * open in the project — these only into a slot that is free. Each is
   * shown what it last had on this model.
   */
  private openWanted(): void {
    const key = this.sceneKey;
    const rank = (entry: HostedWorkspace) => (this.document?.entry === entry ? 0
      : key !== null && entry.spec.slot === 'split' && entry.memory.files.includes(key) ? 1 : 2);
    const waiting = this.entries
      .filter(entry => !entry.opened && this.wanted(entry, key) && this.applies(entry))
      .sort((a, b) => rank(a) - rank(b));
    for (const entry of waiting) {
      // An opening before this one may have changed what this one wants.
      if (entry.opened || !this.entries.includes(entry) || !this.wanted(entry, key)) {
        continue;
      }
      const held = this.document?.entry === entry ? this.document : null;
      if (!held && this.entries.some(other => other !== entry && other.opened && other.spec.slot === entry.spec.slot)) {
        continue;
      }
      this.setOpen(entry, true, held ? held.args : entry.argsOn(key), 'scene');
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
   * Whether the workspace is for the scene on screen: one of the kinds it
   * names, and the fact it waits on holds — no fact holds while no scene is
   * on screen, and every one of a scene told with none.
   */
  private applies(entry: HostedWorkspace): boolean {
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
   * Whether the scene on screen is told not to hold the fact the workspace
   * waits on: false for a workspace that waits on none, while no scene is on
   * screen, and for a scene told with no facts.
   */
  private factMissing(entry: HostedWorkspace): boolean {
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
   * Seat the workspace of the split slot: side by side, the workspace taking what
   * the model leaves of the width right of the scene's left gutter; stacked
   * under a narrow window, the workspace taking the bottom of the height.
   * Maximized ({@link setMaximized}), it takes the model's place instead,
   * unless a workspace of the full slot holds it: the scene keeps the room it
   * would have, hidden, so nothing is framed again on the way back.
   */
  layout(): void {
    const style = this.env.container.style;
    const entry = this.entries.find(candidate => candidate.opened && candidate.spec.slot === 'split');
    const full = this.entries.some(candidate => candidate.opened && candidate.spec.slot === 'full');
    const maximized = entry !== undefined && entry.memory.maximized && !full;
    this.coverMaximized(maximized ? entry : null);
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
    entry.instance.onLayout?.({ stacked: this.stacked, maximized });
    entry.frame.setMaximized(maximized, !full);
    const root = entry.frame.root;
    const workspace = root.style;
    const splitter = this.splitter.style;
    if (!this.stacked) {
      const room = Math.max(0, width - left);
      const workspaceWidth = Math.round(room * (1 - entry.memory.ratio));
      style.setProperty('--fluidcad-scene-right', `${workspaceWidth + SPLITTER_PX}px`);
      style.removeProperty('--fluidcad-scene-bottom');
      Object.assign(workspace, { top: `${top}px`, right: '0px', bottom: '0px', left: '', width: `${workspaceWidth}px`, height: '' });
      Object.assign(splitter, { top: `${top}px`, bottom: '0px', right: `${workspaceWidth}px`, left: '', width: `${SPLITTER_PX}px`, height: '', cursor: 'col-resize' });
      root.classList.add('border-l');
      root.classList.remove('border-t');
    } else {
      const room = Math.max(0, height - top);
      const workspaceHeight = Math.round(room * (1 - entry.memory.stackedRatio));
      style.setProperty('--fluidcad-scene-bottom', `${workspaceHeight + SPLITTER_PX}px`);
      style.removeProperty('--fluidcad-scene-right');
      Object.assign(workspace, { top: '', right: '0px', bottom: '0px', left: `${left}px`, width: '', height: `${workspaceHeight}px` });
      Object.assign(splitter, { top: '', bottom: `${workspaceHeight}px`, right: '0px', left: `${left}px`, width: '', height: `${SPLITTER_PX}px`, cursor: 'row-resize' });
      root.classList.add('border-t');
      root.classList.remove('border-l');
    }
    WorkspaceHost.seatMaximized(root, maximized);
    this.splitter.classList.toggle('hidden', maximized);
    // The scene's size changes with the variables; the workspace draws once it has its own.
    requestAnimationFrame(() => entry.instance.onResized?.());
  }

  /**
   * A split workspace's element in the model's place, or back beside it: the
   * maximized seat's classes in place of the split seat's and its own
   * position, without its border, and opaque, as the full slot's is, so
   * nothing under it reads through.
   */
  private static seatMaximized(root: HTMLElement, maximized: boolean): void {
    const seat = MAXIMIZED_SEAT.split(' ');
    if (!maximized) {
      root.classList.remove(...seat);
      root.classList.add(SPLIT_SEAT);
      if (root.classList.contains('bg-base-100')) {
        root.classList.replace('bg-base-100', 'panel-bg');
      }
      return;
    }
    Object.assign(root.style, { top: '', right: '', bottom: '', left: '', width: '', height: '' });
    root.classList.remove(SPLIT_SEAT, 'border-l', 'border-t');
    root.classList.add(...seat);
    if (root.classList.contains('panel-bg')) {
      root.classList.replace('panel-bg', 'bg-base-100');
    }
  }

  /**
   * The model's area under a maximized split workspace, or back: the scene
   * hidden but kept, as under a full workspace ({@link coverModel}); the
   * container marked with the workspace's id, so the readouts over the scene
   * step back; a pick of the model ended, told as Esc tells it; and Esc
   * heard, to restore it ({@link onMaximizedKey}). A workspace of the full slot
   * open meanwhile keeps the model covered.
   */
  private coverMaximized(next: HostedWorkspace | null): void {
    if (next === this.maximized) {
      return;
    }
    this.maximized = next;
    if (!next) {
      window.removeEventListener('keydown', this.onMaximizedKey);
      if (!this.entries.some(entry => entry.opened && entry.spec.slot === 'full')) {
        this.env.scene.style.visibility = '';
        delete this.env.container.dataset[FULL_FLAG];
      }
      return;
    }
    this.env.scene.style.visibility = 'hidden';
    this.env.container.dataset[FULL_FLAG] = next.spec.id;
    window.addEventListener('keydown', this.onMaximizedKey);
    if (this.picking) {
      const { request } = this.picking;
      this.endPick();
      request.onCancel?.();
    }
  }

  /**
   * @internal Put the split workspace `entry` in the model's place, or back
   * beside it: its maximize button, and Esc. Remembered with its share of
   * the room, so it is maximized whenever it opens again, on any model. The
   * workspace is told how it is seated ({@link WorkspaceInstance.onLayout}).
   * Nothing for a workspace of another slot, and no maximizing while a
   * workspace of the full slot holds the model's place.
   */
  setMaximized(entry: HostedWorkspace, maximized: boolean): void {
    if (entry.spec.slot !== 'split' || !this.entries.includes(entry) || entry.memory.maximized === maximized) {
      return;
    }
    if (maximized && this.entries.some(other => other.opened && other.spec.slot === 'full')) {
      return;
    }
    this.remember(entry, { maximized });
    if (entry.opened) {
      this.layout();
    }
  }

  /**
   * Whether a workspace of `spec` belongs to the models it is opened beside
   * (WP 5.9): a split workspace that does not follow the project
   * ({@link WorkspaceSpec.follows}).
   */
  static followsModel(spec: WorkspaceSpec): boolean {
    return spec.slot === 'split' && spec.follows !== 'project';
  }

  /**
   * Frame the model in the room the workspace leaves it, two frames on: the
   * scene takes its new size from the layout's variables and the canvas
   * follows it a frame later, and a fit solved before that would frame the
   * old size. Only on the edges — a workspace opening or closing, the splitter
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
   * reaches, with a little air: the room a refit leaves it. 0 when none shows,
   * and when it stands beside the scene instead of over it (tablet mode): the
   * scene is then clear from edge to edge.
   */
  sidePanelCover(): number {
    const sceneRect = this.env.scene.getBoundingClientRect();
    let cover = 0;
    for (const panel of this.env.container.querySelectorAll<HTMLElement>('[data-rail-panel]')) {
      if (panel.classList.contains('hidden') || panel.getClientRects().length === 0) {
        continue;
      }
      const reach = Math.round(panel.getBoundingClientRect().right - sceneRect.left);
      if (reach > 0) {
        cover = Math.max(cover, reach + SIDE_PANEL_AIR_PX);
      }
    }
    return cover;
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
      // Only the pointer that took the splitter moves it: a second finger on
      // its strip, or a palm, is another pointer.
      if (!this.dragging || this.dragging.pointer !== event.pointerId || !entry) {
        return;
      }
      const containerRect = this.env.container.getBoundingClientRect();
      const sceneRect = this.env.scene.getBoundingClientRect();
      if (!this.stacked) {
        const left = sceneRect.left;
        const room = containerRect.right - left;
        entry.memory.ratio = WorkspaceHost.share((event.clientX - left) / room, entry.memory.ratio);
      } else {
        const top = sceneRect.top;
        const room = containerRect.bottom - top;
        entry.memory.stackedRatio = WorkspaceHost.share((event.clientY - top) / room, entry.memory.stackedRatio);
      }
      this.dragging.moved = true;
      this.layout();
    });
    // A lift, the browser taking the pointer back (`pointercancel`: a palm
    // rejected, a system gesture) or the capture going any other way
    // (`lostpointercapture`) all end the drag the same way, with the share it
    // reached. After a lift or a cancel the capture's own loss follows and
    // finds no drag left.
    const release = (event: PointerEvent) => {
      if (this.dragging?.pointer === event.pointerId) {
        if (event.type !== 'lostpointercapture') {
          this.splitter.releasePointerCapture?.(event.pointerId);
        }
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
    this.splitter.addEventListener('lostpointercapture', release);
  }

  // -------------------------------------------------------------------------
  // Memory

  /**
   * Read what the project remembers of a workspace, and open it if the model
   * on screen wants it open. What the page did with the workspace before the
   * project was known is kept with it: the models it was opened on, and
   * whether it waits for one. A memory written before split workspaces belonged
   * to their models (`open: true`, no `files`) waits for a model: the workspace
   * belongs to the first it opens on.
   */
  private restore(entry: HostedWorkspace, project: string | null): void {
    this.root = project;
    // What the page tied the workspace to before the root was known, by whole paths, goes from the root now.
    entry.memory = { ...entry.memory, files: [...new Set(entry.memory.files.map(file => WorkspaceHost.fileKey(project, file)))] };
    if (entry.spec.remember === false || entry.spec.slot === 'full') {
      // Nothing is kept: the workspace has its defaults, and opens when asked —
      // a full workspace by its tab, never by the project.
      entry.instance.onStateRestored?.();
      return;
    }
    entry.memoryKey = `${MEMORY_PREFIX}${entry.spec.id}:${project ?? 'default'}`;
    const defaults = HostedWorkspace.defaults(entry.spec);
    const before = entry.memory;
    try {
      const raw = globalThis.localStorage?.getItem(entry.memoryKey);
      if (raw) {
        const saved = JSON.parse(raw) as Partial<WorkspaceMemory>;
        const files = Array.isArray(saved.files)
          ? saved.files.filter((file): file is string => typeof file === 'string' && file !== '')
          : [];
        entry.memory = {
          open: saved.open === true || before.open,
          // A workspace that follows the project reads no model files: open alone decides.
          files: WorkspaceHost.followsModel(entry.spec) ? [...new Set([...files, ...before.files])] : [],
          ratio: WorkspaceHost.share(saved.ratio, defaults.ratio),
          stackedRatio: WorkspaceHost.share(saved.stackedRatio, defaults.stackedRatio),
          maximized: entry.spec.slot === 'split' && saved.maximized === true,
          state: saved.state && typeof saved.state === 'object' && !Array.isArray(saved.state) ? { ...saved.state } : {},
        };
      }
    } catch {
      entry.memory = { ...defaults, open: before.open, files: before.files };
    }
    entry.instance.onStateRestored?.();
    if (entry.opened && entry.spec.slot === 'split') {
      // Open before its memory was read: seated as it is remembered, maximized or not.
      this.layout();
    }
    this.openWanted();
  }

  private static share(value: unknown, fallback: number): number {
    return typeof value === 'number' && Number.isFinite(value) ? Math.min(1 - MIN_SHARE, Math.max(MIN_SHARE, value)) : fallback;
  }
}

/** A registered workspace: its frame, its commands, what is remembered of it, and the handle and context it is known by. */
class HostedWorkspace implements WorkspaceHandle {
  readonly frame: WorkspaceFrame;
  instance!: WorkspaceInstance;
  /** On screen. */
  opened = false;
  launcher: WorkspaceLauncher | null = null;
  memory: WorkspaceMemory;
  memoryKey: string | null = null;
  /** Its buttons as commands of the page; none without the page's commands. */
  private commands: CommandHandle[] = [];
  /** Its session values by model file (`''` for none): memory only, for the page's life. */
  private readonly sessions = new Map<string, Map<string, unknown>>();
  /**
   * What it was last shown with on each model it is open on, by the model's
   * {@link WorkspaceHost.fileKey}: memory only, for the page's life. A model
   * back on screen opens it with these; a page loaded again, with nothing.
   */
  private readonly argsByFile = new Map<string, unknown>();
  /** What it was last shown with, whatever the model: what it carries to the model it comes to belong to. */
  private lastArgs: unknown = undefined;
  /** The models a deletion took from its memory this page's life: a rename or the file back on disk gives them back. */
  private readonly dropped = new Set<string>();
  /** What the workspace subscribed to on the page, dropped with it. */
  private readonly held = new Set<() => void>();
  /** The models built off screen for it, each with what releases it ({@link WorkspaceHost.buildModel}). */
  readonly models = new Map<ModelBuild, () => void>();

  constructor(
    private readonly host: WorkspaceHost,
    container: HTMLElement,
    readonly spec: WorkspaceSpec,
    registry?: CommandRegistry,
    toolbar = false,
  ) {
    // The commands first: the frame draws its buttons from them.
    if (registry && spec.chrome !== 'none') {
      try {
        for (const command of spec.commands ?? []) {
          const handle = registry.register(WorkspaceHost.commandSpec(spec, command), {
            // The workspace's handler, which the frame holds: a press, Quick Find and the keys all land there.
            run: () => this.frame.runCommand(command.id),
            isAvailable: () => this.opened,
          });
          // Hidden before the frame draws it: a button declared hidden never shows until the workspace says.
          if (command.hidden === true) {
            handle.setHidden(true);
          }
          // Greyed before the frame draws it: a button declared disabled does nothing until the workspace says.
          if (command.disabled === true) {
            handle.setEnabled(false);
          }
          this.commands.push(handle);
        }
      } catch (error) {
        // A shortcut another command holds: none of the workspace's commands stay.
        this.removeCommands();
        throw error;
      }
    }
    this.frame = new WorkspaceFrame(container, spec, {
      onClose: () => this.setOpen(false),
      // The host's own button, never the workspace's: a press maximizes it, or restores it.
      onMaximize: () => this.host.setMaximized(this, !this.memory.maximized),
      registry,
      toolbar,
    });
    // What styles.css seats it under the panel column by, while it holds the full slot.
    if (spec.keepsPanels) {
      this.frame.root.dataset[KEEPS_PANELS_FLAG] = '';
    }
    this.memory = HostedWorkspace.defaults(spec);
  }

  /** Take its commands off the page. */
  removeCommands(): void {
    for (const command of this.commands) {
      command.remove();
    }
    this.commands = [];
  }

  /**
   * Keep a subscription the workspace took on the page until it unsubscribes or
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

  /** The workspace is gone: what it subscribed to and what it held per file go with it. */
  release(): void {
    for (const unsubscribe of [...this.held]) {
      unsubscribe();
    }
    this.held.clear();
    this.models.clear();
    this.sessions.clear();
    this.argsByFile.clear();
    this.dropped.clear();
  }

  /** The workspace's session values for one model file. */
  sessionOf(filePath: string | null): WorkspaceSession {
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

  static defaults(spec: WorkspaceSpec): WorkspaceMemory {
    const { ratio, stackedRatio } = spec.split ?? DEFAULT_SPLIT;
    return { open: false, files: [], ratio, stackedRatio, maximized: false, state: {} };
  }

  /** It was shown `args` (on screen, or told them while there), on the model `key`, or on none. */
  shown(key: string | null, args: unknown): void {
    this.lastArgs = args;
    if (key !== null) {
      this.argsByFile.set(key, args);
    }
  }

  /** What it was last shown with on the model `key`; on none, what it was last shown with. Nothing for a model it was never shown on this page. */
  argsOn(key: string | null): unknown {
    return key === null ? this.lastArgs : this.argsByFile.get(key);
  }

  /**
   * It is open on the model `key`, and waits for a model no more; a workspace
   * that waited carries what it was last shown with to the model. Whether
   * its memory changed.
   */
  tie(key: string): boolean {
    if (!this.memory.open && this.memory.files.includes(key)) {
      return false;
    }
    if (!this.argsByFile.has(key)) {
      this.argsByFile.set(key, this.lastArgs);
    }
    const files = this.memory.files.includes(key) ? this.memory.files : [...this.memory.files, key];
    this.memory = { ...this.memory, open: false, files };
    return true;
  }

  /** It is closed on the model `key` (null: none). Whether its memory changed. */
  forget(key: string | null): boolean {
    if (key === null || !this.memory.files.includes(key)) {
      return false;
    }
    this.argsByFile.delete(key);
    this.memory = { ...this.memory, files: this.memory.files.filter(file => file !== key) };
    return true;
  }

  /** The model `from` is at `to` now: open on it there, shown what it was shown. Whether its memory changed. */
  moveFile(from: string, to: string): boolean {
    const held = this.memory.files.includes(from);
    if (!held && !this.dropped.delete(from)) {
      return false;
    }
    if (this.argsByFile.has(from)) {
      this.argsByFile.set(to, this.argsByFile.get(from));
      this.argsByFile.delete(from);
    }
    const files = this.memory.files.filter(file => file !== from && file !== to);
    this.memory = { ...this.memory, files: [...files, to] };
    return true;
  }

  /** The model `key` was deleted: it is no longer remembered, and kept in mind for the page's life. Whether its memory changed. */
  dropFile(key: string): boolean {
    if (!this.memory.files.includes(key)) {
      return false;
    }
    this.dropped.add(key);
    this.memory = { ...this.memory, files: this.memory.files.filter(file => file !== key) };
    return true;
  }

  /**
   * The model `key` is back on disk: open on it again if a deletion took it
   * this page's life, unless `taken` (another workspace is open on it now).
   * Whether its memory changed.
   */
  undropFile(key: string, taken: boolean): boolean {
    if (!this.dropped.delete(key) || taken || this.memory.files.includes(key)) {
      return false;
    }
    this.memory = { ...this.memory, files: [...this.memory.files, key] };
    return true;
  }

  get surface(): WorkspaceFrame {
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

  bindLauncher(launcher: WorkspaceLauncher): void {
    this.launcher = launcher;
    launcher.onClick = () => this.toggle();
    launcher.setActive(this.opened);
    this.host.blockLauncher(this);
  }

  dispose(): void {
    this.host.dispose(this);
  }

  session(filePath?: string): Pick<WorkspaceSession, 'get'> {
    const { get } = this.sessionOf(filePath ?? this.host.sessionFile);
    return { get };
  }

  context(): WorkspaceContext {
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
      get document() {
        return host.documentOf(entry);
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
        query: <T>(id: string, args?: unknown, signal?: AbortSignal, options?: { model?: ModelBuild }) => (options?.model
          ? host.modelQuery<T>(entry, options.model, id, args, signal)
          : host.query<T>(id, args, signal)),
      },
      models: {
        build: (request, options) => host.buildModel(entry, request, options),
        picture: (model, options, signal) => host.modelPicture(entry, model, options, signal),
        parameters: model => host.modelParameters(entry, model),
        query: <T>(model: ModelBuild, id: string, args?: unknown, signal?: AbortSignal) => host.modelQuery<T>(entry, model, id, args, signal),
        release: model => host.releaseModel(entry, model),
      },
      outputs: {
        open: (id, args, input) => host.openOutput(entry, id, args, input),
      },
      model: {
        highlight: entries => host.highlight(entry, entries),
        pick: request => host.startPick(entry, request),
      },
    };
  }
}
