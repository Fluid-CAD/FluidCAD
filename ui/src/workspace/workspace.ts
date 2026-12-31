import type { LiveHighlightEntry } from '../scene/live-highlight';
import type { SceneObjectRender, SubSelection } from '../types';
import type {
  ModelBuild, ModelBuildOptions, ModelBuildParameters, ModelBuildQuery, ModelParamValue, ModelPictureOptions,
} from './model-builds';

/**
 * A workspace: a surface beside the model that a feature fills and
 * owns (`docs/workspace-panels-plan.md`). The host ({@link WorkspaceHost}) gives
 * it a place, a lifecycle and the calls below; it draws nothing of the
 * workspace's own.
 *
 * Everything that crosses between a workspace and the host is plain data: a
 * workspace is handed elements to fill and an object to call, never the viewer,
 * the engine client or the page's state. That is what lets a workspace run
 * behind a frame later with the same calls as messages.
 */

/**
 * Where a workspace sits.
 * - `split`: beside the model, under it on a narrow window, a splitter between.
 * - `bottom`: a strip centred over the bottom of the scene, as wide as its
 *   content; it takes no room from the model.
 * - `full`: in the model's place, filling the viewport. The scene is hidden
 *   meanwhile, not taken down, so the model does not rebuild on the way
 *   back. A document's tab opens and closes it (`WorkspaceHost.openForDocument`:
 *   an `.html` page), so it has no close button and nothing of it is
 *   remembered. A workspace open in `split` stays beside it.
 */
export type WorkspaceSlot = 'split' | 'bottom' | 'full';

/** The kinds of scene a workspace can apply to. */
export type WorkspaceSceneKind = 'part' | 'assembly' | 'drawing';

/**
 * A button of a workspace's title bar, declared so it shows before the workspace's
 * code runs. With the page's commands (`WorkspaceHostEnv.commands`) it is the
 * command `<workspace id>.<id>`, in Quick Find as "<workspace title>: <label>"
 * while the workspace is open.
 */
export type WorkspaceCommandSpec = {
  /** Unique in the workspace; the button's `data-ref`. */
  id: string;
  /** The tooltip. */
  title: string;
  /** Its short name, after the workspace's title in Quick Find ("Fit"); default the tooltip. */
  label?: string;
  /** SVG markup, set in the page as it is: the app's own buttons only. One of this and {@link iconSrc}. */
  icon?: string;
  /**
   * An image URL, drawn as an `<img>`: a package's button, whose picture is
   * never put in the page as markup. One of this and {@link icon}.
   */
  iconSrc?: string;
  /** A button that stays pressed: `aria-pressed` follows {@link WorkspaceCommand.setPressed}. */
  toggle?: boolean;
  /**
   * Drawn hidden until the workspace shows it ({@link WorkspaceCommand.setHidden}):
   * a button that is there only when the workspace has something for it,
   * which never shows before the workspace has said.
   */
  hidden?: boolean;
  /**
   * Drawn greyed until the workspace enables it ({@link WorkspaceCommand.setEnabled}):
   * a button that is always there and works only while the workspace has
   * something for it (a sheet's Undo with nothing to undo). Greyed, a press
   * does nothing, and neither does Quick Find or a shortcut.
   */
  disabled?: boolean;
  /**
   * The title bar shows {@link label} beside the icon: a package's button
   * that declares one. The app's own buttons are icons alone, their label
   * their name in Quick Find.
   */
  showLabel?: boolean;
  /** More words Quick Find finds it by. */
  keywords?: readonly string[];
  /** Keys that run it while the workspace is open (a letter chord or a modifier combo). */
  shortcut?: string;
};

/** What a workspace declares of itself. */
export type WorkspaceSpec = {
  /** Unique in the project; the key its layout is remembered under. */
  id: string;
  title: string;
  slot: WorkspaceSlot;
  /**
   * What a `split` workspace is open for (D5).
   * - `model`, the default: the model files it was opened beside. Another
   *   model on screen takes it away, its model back brings it back.
   * - `project`: the project, whatever model is on screen. A scene change
   *   never takes it away; {@link scenes} and {@link when} still close it
   *   while the scene does not hold them, as for any workspace.
   * Any other slot ignores it.
   */
  follows?: 'model' | 'project';
  /** The scenes it applies to; omitted, every scene. It closes on any other. */
  scenes?: readonly WorkspaceSceneKind[];
  /**
   * A fact the scene on screen must hold for the workspace to apply: one name
   * the engine tells with every render (`sheetMetal`, `mates`,
   * `sectionView`, or an engine provider's id). As with {@link scenes}, the
   * workspace closes while it does not hold and opens again when it holds once
   * more if it was left open; its launcher is off meanwhile, saying
   * {@link whenMissing}. Omitted, no fact is waited on. One name, not an
   * expression.
   */
  when?: string;
  /**
   * What the launcher says while {@link when} does not hold, as a whole
   * sentence: "This model has no sheet metal part." Default:
   * "<title> has nothing to show for this model."
   */
  whenMissing?: string;
  commands?: readonly WorkspaceCommandSpec[];
  /** The model's share of the width side by side, and of the height stacked, before the splitter is dragged. */
  split?: { ratio: number; stackedRatio: number };
  /** What the close button and the splitter say. */
  closeTitle?: string;
  splitterTitle?: string;
  /**
   * `bar` (the default): a title bar with the title, the workspace's header, its
   * buttons and a close button (none in the `full` slot, whose tab closes
   * it) over the body. `none`: the body alone, for a
   * workspace that draws all of itself and closes itself ({@link WorkspaceContext.close});
   * it declares no {@link commands}.
   */
  chrome?: 'bar' | 'none';
  /**
   * Whether the host keeps the workspace's memory per project: if it is open,
   * where the splitter sits, its {@link WorkspaceContext.state}. Default true.
   * False: nothing outlives the page, and the workspace opens only when asked.
   * A workspace of the `full` slot is never remembered: its tab opens it.
   */
  remember?: boolean;
  /**
   * The package that adds the workspace (`@acme/nest`); omitted, the app's own.
   * Its buttons' shortcuts give way to the app's keys, and its rail
   * button's tooltip names it.
   */
  package?: string;
  /**
   * A button in the side rail that opens and closes the workspace, as its
   * launcher does, and shows whether it is open. It is the workspace's
   * {@link icon} or {@link iconSrc}; a workspace with neither, or of the `full`
   * slot, gets none. Omitted, no button.
   */
  rail?: boolean;
  /**
   * A `full` workspace only: the docked panel column (the timeline's) stays
   * on screen, over the workspace's left edge as it lies over the scene's,
   * instead of under the workspace. For a workspace that shows the scene
   * itself in the model's place — a drawing's sheet, whose rows the column
   * lists. Default false: the workspace covers the column, as an `.html`
   * page does.
   */
  keepsPanels?: boolean;
  /** The workspace's picture, as SVG markup: the app's own workspaces only. */
  icon?: string;
  /** The workspace's picture, as an image URL drawn as an `<img>`: a package's. */
  iconSrc?: string;
};

/** A title bar button, as the workspace drives it. */
export interface WorkspaceCommand {
  /** What a press does. One handler: a second replaces the first. */
  onRun(handler: () => void): void;
  setPressed(pressed: boolean): void;
  setHidden(hidden: boolean): void;
  /** Greyed while false: there, and doing nothing. */
  setEnabled(enabled: boolean): void;
}

/** The elements a workspace fills. */
export interface WorkspaceSurface {
  /** The whole workspace, title bar included: where a workspace looks its own elements up. Its place and visibility are the host's. */
  readonly root: HTMLElement;
  /** The workspace's own part of the title bar, between the title and the command buttons. Never shown with `chrome: 'none'`. */
  readonly header: HTMLElement;
  /** Everything under the title bar. */
  readonly body: HTMLElement;
  /** A button declared in {@link WorkspaceSpec.commands}. */
  command(id: string): WorkspaceCommand;
}

/** A click on the model the workspace asked for: the shape and what of it was hit. */
export type WorkspacePick = { shapeId: string | null; sub: SubSelection | null };

/** A pick of the model in progress. */
export interface WorkspacePickSession {
  /** Hand the viewport's clicks back. Does nothing the second time. */
  end(): void;
}

export type WorkspacePickRequest = {
  /** The line shown over the model while the pick is armed. */
  hint: string;
  /** A click on the model. The pick stays armed until {@link WorkspacePickSession.end}. */
  onPick(pick: WorkspacePick): void;
  /** The host ended the pick: Esc, the model covered by a workspace in its place, or another workspace's pick taking the clicks. */
  onCancel?(): void;
};

/** A render as a workspace is told of it. */
export type WorkspaceSceneRender = {
  /** The statements of the file, in order; empty for an assembly. */
  rows: SceneObjectRender[];
  filePath: string | null;
  /** The whole build: not rolled back, not stopped at a breakpoint. */
  complete: boolean;
  /**
   * The row the timeline has active, one of {@link rows}: the row a
   * rollback stopped at, else the row of the part the user works in. Null
   * (or absent) when neither: a whole build at the file's top level. It
   * also changes between renders, when a part row is clicked
   * ({@link WorkspaceInstance.onActiveRow}).
   */
  activeRow?: SceneObjectRender | null;
};

/**
 * A face or an edge of the model the user selected, as a workspace reads it:
 * plain data, good for the render it was picked in.
 */
export type WorkspaceSelection = {
  shapeId: string;
  sub: { type: 'face' | 'edge'; index: number };
  /** The assembly instance it was picked in; null in a part. */
  instanceId: string | null;
};

/** The model's selection, as a workspace reads and drops it. */
export interface WorkspaceSelectionAccess {
  /** What is selected now, in the order it was picked; empty when nothing is. */
  get(): WorkspaceSelection[];
  /**
   * Called with the selection whenever the user changes it. A render drops
   * the selection without a call: what it held named the shapes of the
   * scene before. Returns the unsubscribe; what is left is dropped with the
   * workspace.
   */
  subscribe(listener: (selection: WorkspaceSelection[]) => void): () => void;
  /** Select nothing. */
  clear(): void;
}

/**
 * View state a workspace holds for each model file while the page lives, kept
 * by the host so the page can read it while the workspace is closed (the flat
 * pane's face on the bench, which an export sends). Scoped to the file on
 * screen; a file keeps its values while another tab shows. Never written
 * anywhere: a reload starts empty. Plain data, replaced by `set` rather
 * than changed in place.
 */
export interface WorkspaceSession {
  get<T>(key: string, fallback: T): T;
  set(key: string, value: unknown): void;
}

/**
 * Named questions about the scene on screen, which the engine's providers
 * answer (`GET /api/query/:id`): plain JSON in and out, so a framed workspace
 * can ask the same as a message.
 */
export interface WorkspaceData {
  /**
   * What provider `id` answers about the scene on screen for `args`. The
   * engine keeps each answer per render and arguments, so asking again
   * before the next render costs nothing. Null when there is none to ask
   * (nothing rendered, an engine that predates providers, a page that lends
   * no queries, the request aborted through `signal`) and when the provider
   * answers null. Rejects with the engine's reason for arguments the
   * provider refuses and for an id nobody registered.
   *
   * With `options.model`, a model this workspace built off screen
   * ({@link WorkspaceContext.models}) is asked instead of the scene on screen:
   * the same as `models.query(model, id, args, signal)`.
   */
  query<T = unknown>(id: string, args?: unknown, signal?: AbortSignal, options?: { model?: ModelBuild }): Promise<T | null>;
}

/**
 * A model to build off screen, as a workspace asks for it
 * ({@link WorkspaceModels.build}).
 *
 * - `model`: a part or assembly by its path (project-relative, or an
 *   installed package's module as the part catalog spells it,
 *   `@scope/name/<module>`: what the part picker answers; or absolute, as
 *   the page keeps a pick, which names the very version picked: what a
 *   framed workspace's builds of its picks send) and an export of
 *   it, built from the file's own values, nothing of any session (D28).
 *   Left out: the model on screen, built from what is on screen (its
 *   session overrides and active row), the values below on top.
 * - `params`: values by `param()` label or `ParamKey.id`, for this build only.
 * - `configuration`: a `configurations()` row, or `Default`. One the model
 *   does not declare is refused, with the rows it does.
 * - `queries`: at most 8 providers to ask while the build's scene exists;
 *   asking one of them later ({@link WorkspaceModels.query}) costs nothing.
 */
export type WorkspaceModelRequest = {
  model?: { path: string; exportName?: string };
  params?: Record<string, ModelParamValue>;
  configuration?: string;
  queries?: ModelBuildQuery[];
};

/**
 * Models built off screen for the workspace (`docs/offscreen-models-plan.md`):
 * the model on screen with other values or another row, or a named part or
 * assembly, built without changing what the user sees — the scene, its
 * camera, the session's values. The page builds one at a time for every
 * workspace, behind the user's renders.
 *
 * A build is a handle, answered at once ({@link ModelBuild}); its outcome
 * comes in `built`. It is the workspace's until it is released, or the workspace
 * goes; the other calls take only this workspace's handles, and reject for any
 * other.
 */
export interface WorkspaceModels {
  /**
   * Build `request`. The handle is answered at once; `options.onChanged`
   * is told when the model's own file, or a project file it read (a
   * helper it imports), changes on disk afterwards (the outcome may be out
   * of date), and `options.signal` aborted releases it.
   * Refused at once (outcome `refused`) on a page that builds no models off
   * screen, and for the model on screen while none is.
   */
  build(request: WorkspaceModelRequest, options?: ModelBuildOptions): ModelBuild;
  /**
   * The model's picture, a `data:image/png;base64,` URL drawn off screen
   * (each side 16 to 2,048 px, default 512; a named view, default
   * `iso-ftr`; for a whole file, one export). Null when it has nothing to
   * draw.
   */
  picture(model: ModelBuild, options?: ModelPictureOptions, signal?: AbortSignal): Promise<string | null>;
  /** The model's parameters and rows, with the values it was built with; null when it did not evaluate. */
  parameters(model: ModelBuild): Promise<ModelBuildParameters | null>;
  /**
   * What provider `id` answers about the model for `args`: free for a
   * query named in the request; any other builds the model again with it
   * added. Null when it did not evaluate and when the provider answers null.
   */
  query<T = unknown>(model: ModelBuild, id: string, args?: unknown, signal?: AbortSignal): Promise<T | null>;
  /** Let the model go: dropped if it still waits. Does nothing for one already released, or another workspace's. */
  release(model: ModelBuild): void;
}

/**
 * The files the engine writes from the scene (its outputs, `GET
 * /api/outputs`: a sheet metal part's flat pattern, a package's), as a
 * workspace offers them: through the page's Export dialog, where the user picks
 * the format and the options and the file is delivered as every export is.
 */
export interface WorkspaceOutputs {
  /**
   * Open the Export dialog on output `id` (`'flat-pattern'`), with `args`
   * its arguments as the output reads them (`{ part }`, plain JSON): the
   * output chosen, on the format picked if it writes it, else on its first.
   * `input` is the data an output that takes input writes from (plain
   * JSON, its `context.input`), which the dialog holds for this opening and
   * sends with the export; an output that writes from its input alone is
   * offered only when opened with one. Does nothing on a page that lends no
   * Export dialog.
   */
  open(id: string, args?: Record<string, unknown>, input?: unknown): void;
}

/** How the workspace is seated. */
export type WorkspaceLayout = {
  /** Under the model rather than beside it. */
  stacked: boolean;
  /**
   * In the model's place: the user pressed the host's maximize button on a
   * `split` workspace's title bar. False for any other slot.
   */
  maximized: boolean;
};

/** What a workspace is handed when it is mounted. */
export interface WorkspaceContext extends WorkspaceSurface {
  readonly spec: WorkspaceSpec;
  readonly isOpen: boolean;
  /**
   * The file whose tab holds the workspace open, absolute
   * (`WorkspaceHost.openForDocument`); null while no document's tab holds it,
   * whatever opened it.
   */
  readonly document: string | null;
  close(): void;
  /** Values remembered per project, as JSON: the workspace's own toggles and folds. */
  readonly state: {
    get<T>(key: string, fallback: T): T;
    set(key: string, value: unknown): void;
  };
  /** Values held for the model file on screen while the page lives; the page reads them through {@link WorkspaceHandle.session}. */
  readonly session: WorkspaceSession;
  /** The faces and edges the user selected in the model. */
  readonly selection: WorkspaceSelectionAccess;
  /** What the engine answers about the scene on screen, or about a model built off screen. */
  readonly data: WorkspaceData;
  /** Models built off screen: their outcomes, pictures, parameters and providers' answers. */
  readonly models: WorkspaceModels;
  /** The files the engine writes from the scene, through the page's Export dialog. */
  readonly outputs: WorkspaceOutputs;
  readonly model: {
    /** Light faces, edges and whole solids of the model, in place of what this workspace lit before; none clears it. */
    highlight(entries: readonly LiveHighlightEntry[]): void;
    /** Take the viewport's clicks until the session ends. */
    pick(request: WorkspacePickRequest): WorkspacePickSession;
  };
}

/**
 * What a workspace opened for a document's tab is shown with when the page
 * gives nothing else (`WorkspaceHost.openForDocument`): the file whose tab is
 * active.
 */
export type WorkspaceDocumentArgs = { document: string };

/** What the host calls on a mounted workspace. Every hook is optional. */
export interface WorkspaceInstance {
  /**
   * The workspace is on screen, with what it was opened with
   * ({@link WorkspaceHandle.open}; for a document's tab what the page passed,
   * else {@link WorkspaceDocumentArgs}; nothing from a launcher or a restored
   * layout). Called again, with the new arguments, when an open workspace is
   * opened again.
   */
  onShow?(args?: unknown): void;
  /** The workspace left the screen. */
  onHide?(): void;
  /** The workspace was seated: side by side or stacked, maximized or not. Its size follows a frame later ({@link onResized}). */
  onLayout?(layout: WorkspaceLayout): void;
  /** The workspace has its new size. */
  onResized?(): void;
  /** The remembered state was read (it arrives after the mount). */
  onStateRestored?(): void;
  /** After every render, open or not; `render` absent for a scene with no part rows (an assembly). */
  onSceneRendered?(render: WorkspaceSceneRender | undefined): void;
  /** What is under the pointer in the model, while the workspace is open. */
  onModelHover?(shapeId: string | null, sub: SubSelection | null): void;
  /**
   * The timeline made another row active between renders (a part row was
   * clicked): `row` is one of the last render's rows, or null. A render
   * says it in {@link WorkspaceSceneRender.activeRow}. Open or not.
   */
  onActiveRow?(row: SceneObjectRender | null): void;
  dispose?(): void;
}

/** A workspace's code. */
export interface WorkspaceModule<I extends WorkspaceInstance = WorkspaceInstance> {
  mount(context: WorkspaceContext): I;
}

/** The menu cell (or any button) a workspace is toggled from. */
export interface WorkspaceLauncher {
  onClick?: () => void;
  setActive(active: boolean): void;
  /**
   * Refuse the press for a reason the launcher says (its tooltip, and its
   * command's line in Quick Find), or lift the refusal with null: the
   * workspace's {@link WorkspaceSpec.when} does not hold of the scene on screen. A
   * launcher without it is never refused.
   */
  setBlocked?(reason: string | null): void;
}

/** A registered workspace, as the page holds it. */
export interface WorkspaceHandle<I extends WorkspaceInstance = WorkspaceInstance> {
  readonly spec: WorkspaceSpec;
  readonly instance: I;
  readonly surface: WorkspaceSurface;
  readonly isOpen: boolean;
  setOpen(open: boolean): void;
  /**
   * Open the workspace on something: `args` reaches {@link WorkspaceInstance.onShow}.
   * An open workspace stays open and is told the new arguments.
   */
  open(args?: unknown): void;
  toggle(): void;
  /** A press toggles the workspace, and the launcher shows whether it is open. */
  bindLauncher(launcher: WorkspaceLauncher): void;
  /**
   * What the workspace holds in its {@link WorkspaceContext.session} for
   * `filePath`, by default the file on screen: what the page reads of it
   * (the Export dialog, the flat pane's face on the bench), open or not.
   */
  session(filePath?: string): Pick<WorkspaceSession, 'get'>;
  /**
   * Close the workspace, unmount its code and remove its frame; the id is free
   * to be registered again. The handle does nothing afterwards.
   */
  dispose(): void;
}
