/**
 * The types of `window.fluidcad.workspace`: what a package workspace's page
 * talks to FluidCAD with. The object itself is `workspace-client.js`, beside
 * this file, which the server puts first in every page it serves under
 * `/api/package-ui/`; this file only describes it, so a page's author gets
 * completion and checking. It is published as `fluidcad/workspace` (types
 * only): a page script names it on its first line,
 *
 *     /// <reference types="fluidcad/workspace" />
 *
 * or a page built with its own `tsconfig.json` lists it in `types`.
 *
 * Two maps are the whole surface, as the page's tables are
 * (`ui/src/workspace/frame-bridge.ts`, `FRAME_METHODS` and `FRAME_EVENTS`):
 * {@link WorkspaceRequests}, each method a frame may ask with its params and
 * its answer, and {@link WorkspaceEvents}, each event a frame may hear with
 * what it carries. `server/tests/workspace-client-types.test.ts` fails when
 * either map and its table part, and compiles a page against this file.
 *
 * A method added to the bridge is a row in `FRAME_METHODS`, a handler in
 * `FramedWorkspace.HANDLERS`, a member in `workspace-client.js`, and here a
 * row in {@link WorkspaceRequests} (and the member's declaration, in
 * {@link FluidcadWorkspace} or the interface of its group). An event is a
 * row in `FRAME_EVENTS` and a row in {@link WorkspaceEvents}.
 *
 * Plain JSON crosses: nothing here is a class, and nothing is a path but
 * one from the project's root.
 */

// ---------------------------------------------------------------------------
// The requests: method → { params, result }.
// ---------------------------------------------------------------------------

/**
 * Every method a page may ask with `workspace.request(method, params)`: its
 * params (`undefined` for a method that takes none) and what it resolves
 * to (`null` for a method that answers nothing). The members of
 * {@link FluidcadWorkspace} send these for you.
 */
export interface WorkspaceRequests {
  'workspace.close': { params: undefined; result: null };
  'command.set': { params: WorkspaceCommandSet; result: null };
  'state.set': { params: WorkspaceValueSet; result: null };
  /** What is directly in a folder of the package's own (`files`); a folder not there yet lists empty. */
  'files.list': { params: { scope: WorkspaceFileScope; dir?: string }; result: { entries: WorkspaceFileEntry[] } };
  'files.read': { params: { scope: WorkspaceFileScope; path: string; as?: 'text' | 'base64' }; result: { text: string } | { base64: string } };
  /** Replaces the whole file, or makes it (`files`): at most 8 MB. */
  'files.write': { params: WorkspaceFileWrite; result: null };
  'files.delete': { params: { scope: WorkspaceFileScope; path: string }; result: null };
  /** The file as a `data:` URL of its type (`files`), which an `<img>` shows as it is. */
  'files.url': { params: { scope: WorkspaceFileScope; path: string }; result: { url: string } };
  'session.set': { params: WorkspaceValueSet; result: null };
  /** Opens the Export dialog on one of the engine's outputs; `input` is the data an output that takes input writes from, at most 1 MB as JSON. */
  'outputs.open': { params: WorkspaceOutputOpen; result: null };
  /** Hands the user a file the page made: the desktop's Save dialog, a browser's download. From a click. */
  'files.save': { params: WorkspaceSaveOptions; result: { result: WorkspaceSaveResult } };
  /** Puts text on the clipboard. From a click. */
  'clipboard.write': { params: { text: string }; result: null };
  /** Prints a document of the page's own, alone; none of its scripts runs. From a click. */
  'page.print': { params: WorkspacePrintOptions; result: { result: WorkspacePrintResult } };
  /** A provider's answer about the model on screen (`scene:read`), or about a model the page built (`model`); null when it has none. */
  'data.query': { params: { provider: string; args?: unknown; model?: number }; result: unknown };
  'selection.get': { params: undefined; result: WorkspaceSelectionEntry[] };
  'selection.clear': { params: undefined; result: null };
  'model.highlight': { params: { entries: WorkspaceHighlight[] }; result: null };
  /** Opens the tab of a project file the user picked for the workspace; from a click. Left out, `exportName` is any of that file's. */
  'model.open': { params: WorkspaceOpenRef; result: null };
  /** Puts the instances of the assembly on screen back where the model opens them; from a click. Left out, `instances` is every one. */
  'model.resetPose': { params: { instances?: string[] }; result: null };
  'model.pick': { params: { hint: string }; result: { pick: number } };
  'model.endPick': { params: { pick: number }; result: null };
  'document.read': { params: undefined; result: { text: string } };
  'document.write': { params: { text: string }; result: null };
  'documents.create': { params: WorkspaceNewDocument; result: { path: string } };
  /** Null when the user cancelled the picker. */
  'parts.pick': { params: WorkspacePickOptions | undefined; result: { picked: WorkspacePick[] } | null };
  'parts.describe': { params: WorkspacePickRef; result: WorkspacePartDescription };
  'parts.picked': { params: undefined; result: { picked: WorkspacePick[] } };
  /** Left out, every pick. */
  'parts.forget': { params: { picks?: WorkspacePickRef[] } | undefined; result: null };
  /** A picture of the model on screen (`scene:read`), or of a model the page built (`model`). */
  'model.screenshot': { params: WorkspaceScreenshotOptions & { model?: number }; result: WorkspacePicture };
  /** Several pictures of the model on screen (`scene:read`), in one request: one for each shot, in their order. */
  'model.screenshots': { params: WorkspaceScreenshotsOptions & { model?: number }; result: WorkspacePictures };
  /** The parameters of the model on screen (`scene:read`), or of a model the page built (`model`). */
  'model.parameters': { params: { model?: number } | undefined; result: WorkspaceModelParameters };
  'model.materials': { params: undefined; result: { materials: WorkspaceMaterial[] } };
  /** A handle at once; the outcome comes as `model-built`. */
  'model.build': { params: WorkspaceBuildOptions | undefined; result: { model: number } };
  'model.release': { params: { model: number }; result: null };
}

/** A method of {@link WorkspaceRequests}. */
export type WorkspaceMethod = keyof WorkspaceRequests;

/** What `method` takes. */
export type WorkspaceParams<M extends WorkspaceMethod> = WorkspaceRequests[M]['params'];

/** What `method` resolves to. */
export type WorkspaceResult<M extends WorkspaceMethod> = WorkspaceRequests[M]['result'];

/** The params argument of `request(method, …)`: optional when the method may be asked with none. */
export type WorkspaceParamsArgument<M extends WorkspaceMethod> =
  undefined extends WorkspaceParams<M> ? [params?: WorkspaceParams<M>] : [params: WorkspaceParams<M>];

// ---------------------------------------------------------------------------
// The events: name → what it carries.
// ---------------------------------------------------------------------------

/** Every event a page may hear with `workspace.on(name, listener)`, and what the listener is handed. */
export interface WorkspaceEvents {
  /** Opened again while open. */
  show: { args: WorkspaceShowArgs };
  /** Beside the model, or under it on a narrow window. */
  layout: WorkspaceLayout;
  theme: WorkspaceTheme;
  /** A title bar button was pressed. */
  command: { id: string };
  /** The project's values were restored. */
  state: { state: Record<string, unknown> };
  /** Files of a folder of the package's own changed on disk, not by the page's own writes (`files`). */
  'files-changed': { scope: WorkspaceFileScope; paths: string[] };
  /** Another model file came on screen: these are the workspace's values for it. */
  session: { sessionValues: Record<string, unknown> };
  /** A render (`scene:read`); null when there is no model on screen. */
  scene: WorkspaceScene | null;
  /** The timeline's active row (`scene:read`). */
  'active-row': { id: string } | null;
  /** What the user selected (`selection`). */
  selection: WorkspaceSelectionEntry[];
  /** What is under the pointer, when it changes (`selection`). */
  hover: { shapeId: string | null; sub: WorkspaceSub | null };
  /** A click on the model while the page's pick is armed (`selection`). */
  pick: { pick: number; shapeId: string | null; sub: WorkspaceSub | null };
  /** The user pressed Esc during the page's pick (`selection`). */
  'pick-cancelled': { pick: number };
  /** A title bar button declared with `pick` opened the picker, and the user chose these. */
  'parts-picked': { button: string; picked: WorkspacePick[] };
  /** What the workspace may use changed, not by the page's own doing. */
  'picks-changed': { picked: WorkspacePick[] };
  /** How a model the page asked for was built. */
  'model-built': WorkspaceModelOutcome;
  /** A file that model was built from changed on disk. */
  'model-changed': { model: number };
}

/** An event of {@link WorkspaceEvents}. */
export type WorkspaceEventName = keyof WorkspaceEvents;

// ---------------------------------------------------------------------------
// window.fluidcad.workspace
// ---------------------------------------------------------------------------

/** `window.fluidcad.workspace`. */
export interface FluidcadWorkspace {
  /** Resolves once FluidCAD answered the page's hello: everything the page needs for its first draw. */
  readonly ready: Promise<WorkspaceReady>;
  /**
   * A call. Resolves to the answer; rejects with a {@link WorkspaceError}.
   * A method this FluidCAD does not know rejects with `unknown-method`.
   */
  request<M extends WorkspaceMethod>(method: M, ...params: WorkspaceParamsArgument<M>): Promise<WorkspaceResult<M>>;
  /** Listens to an event. Answers the function that stops listening. */
  on<E extends WorkspaceEventName>(name: E, listener: (data: WorkspaceEvents[E]) => void): () => void;
  /** Closes the workspace. */
  close(): Promise<null>;
  /** Values kept for the project, on this computer, across restarts. At most 256 KB as JSON. */
  readonly state: WorkspaceValues;
  /**
   * Files of the package's own, in the project's folder of the package and
   * in the FluidCAD folder's (`files`); and `save`, a file the page hands the
   * user, which needs no permission.
   */
  readonly files: WorkspaceFilesApi;
  /** Values kept for the model file on screen while the app is open. At most 256 KB as JSON. */
  readonly session: WorkspaceValues;
  /** The engine's outputs, opened in the Export dialog. */
  readonly outputs: WorkspaceOutputsApi;
  /** A title bar button the workspace declares, by its id. */
  command(id: string): WorkspaceCommand;
  /** The clipboard, written from a click. */
  readonly clipboard: WorkspaceClipboardApi;
  /**
   * Prints a document of the page's own, alone, with its `@page` rules.
   * Call it in a click's handler; it waits for the print dialog with no
   * time limit. None of the document's scripts runs.
   */
  print(options: WorkspacePrintOptions): Promise<{ result: WorkspacePrintResult }>;
  /** The document whose tab opened the workspace; refused in a workspace no document opened. */
  readonly document: WorkspaceDocumentApi;
  /** New documents of the package's own kinds (`files`). */
  readonly documents: WorkspaceDocumentsApi;
  /** Parts the user picks for the workspace. */
  readonly parts: WorkspacePartsApi;
  /** The model on screen, and models built off screen. */
  readonly model: WorkspaceModelApi;
  /** The app's look, as last told; null before `ready`. */
  readonly theme: WorkspaceTheme | null;
  /** Where the workspace sits, as last told. */
  readonly layout: WorkspaceLayout;
}

/** A store of values, `state` or `session`. `get` is synchronous: the client holds the values. */
export interface WorkspaceValues {
  get(key: string): unknown;
  get<T>(key: string, fallback: T): T;
  /** Keeps `value` (plain JSON; null clears the key) under `key`, at most 128 characters. */
  set(key: string, value: unknown): Promise<null>;
}

/**
 * The package's own folders (`files`), and `save`, a file the page hands the
 * user (no permission). `project` is `data/@scope/name/` in the
 * project, committed with it; `user` is `data/@scope/name/` in the FluidCAD
 * folder, shared by every project on the computer. Every path is from that
 * folder, with forward slashes.
 */
export interface WorkspaceFilesApi {
  /** What is directly in `dir` (the folder itself, left out), sorted. */
  list(scope: WorkspaceFileScope, dir?: string): Promise<{ entries: WorkspaceFileEntry[] }>;
  /** The file's text, as UTF-8; or its bytes in base64, with `{ as: 'base64' }`. */
  read(scope: WorkspaceFileScope, path: string, options?: { as?: 'text' }): Promise<{ text: string }>;
  read(scope: WorkspaceFileScope, path: string, options: { as: 'base64' }): Promise<{ base64: string }>;
  /** Replaces the whole file, or makes it with the folders it needs: a string is its text. At most 8 MB. */
  write(scope: WorkspaceFileScope, path: string, content: string | { text: string; base64?: never } | { base64: string; text?: never }): Promise<null>;
  delete(scope: WorkspaceFileScope, path: string): Promise<null>;
  /** The file as a `data:` URL of its type, for an `<img>`. */
  url(scope: WorkspaceFileScope, path: string): Promise<{ url: string }>;
  /**
   * Saves a file where the user chooses: the desktop's Save dialog, a
   * browser's download. Needs no permission. Call it in a click's handler;
   * it waits for the user with no time limit. Rejects with `failed` when
   * the file could not be written.
   */
  save(options: WorkspaceSaveOptions): Promise<{ result: WorkspaceSaveResult }>;
}

/** The engine's outputs: kinds of file it writes, such as a flat pattern or a package's cut list. */
export interface WorkspaceOutputsApi {
  /**
   * Opens the Export dialog on output `id` (`'@acme/nest:sheets'`), where the
   * user picks the format and saves the file. `args` are its arguments;
   * `input` is data the page computed, plain JSON of at most 1 MB, which an
   * output that declares `input: true` writes from (`context.input`). An
   * output that writes from its input alone is offered only when opened
   * with one. Needs no permission.
   */
  open(id: string, options?: { args?: Record<string, unknown>; input?: unknown }): Promise<null>;
}

/** A title bar button, as the page sets its look. */
export interface WorkspaceCommand {
  set(look: { pressed?: boolean; hidden?: boolean }): Promise<null>;
}

/** The clipboard. */
export interface WorkspaceClipboardApi {
  /** Puts `text` on the clipboard, at most 1 MB as UTF-8. Call it in a click's handler. */
  write(text: string): Promise<null>;
}

/** The document whose tab opened the workspace. */
export interface WorkspaceDocumentApi {
  read(): Promise<{ text: string }>;
  /** Saves the document's whole text, as the editor does: at most 8 MB as UTF-8. */
  write(text: string): Promise<null>;
}

/** New documents of the kinds the package declares (`files`). */
export interface WorkspaceDocumentsApi {
  /**
   * Makes `<name><suffix>` in the folder of the model on screen (the
   * project's root with none), numbered when the name is taken
   * (`bench-2.quote.json`), never over another file; its path from the
   * project's root. With `open: true` its tab opens after.
   */
  create(options: WorkspaceNewDocument): Promise<{ path: string }>;
}

/** A document `documents.create` makes. */
export interface WorkspaceNewDocument {
  /** One of the package's kinds of document, by its id in the package: `quote`. */
  id: string;
  /** The file's name without the suffix: `bench`. At most 100 characters, in no folder. */
  name: string;
  /** Its whole text: at most 8 MB as UTF-8, and JSON for a `.json` suffix. */
  text: string;
  /** Open its tab once it is made. */
  open?: boolean;
}

/** Parts the user picks: the page learns only what was chosen. */
export interface WorkspacePartsApi {
  /** Opens the part picker; call it in a click's handler. Null when the user cancelled. */
  pick(options?: WorkspacePickOptions): Promise<{ picked: WorkspacePick[] } | null>;
  /** A picked part's parameters, configuration rows and picture. */
  describe(part: WorkspacePickRef): Promise<WorkspacePartDescription>;
  /** What the workspace may use now. */
  picked(): Promise<{ picked: WorkspacePick[] }>;
  /** Gives those picks up; left out, all of them. */
  forget(parts?: WorkspacePickRef[]): Promise<null>;
}

/** The model on screen (`scene:read`), and models built off screen. */
export interface WorkspaceModelApi {
  /**
   * Opens the tab of a file the user picked for the workspace, as Quick Open
   * does; call it in a click's handler. A pick of an installed package is
   * refused: it has no tab.
   */
  open(part: WorkspaceOpenRef): Promise<null>;
  /**
   * Puts the instances of the assembly on screen back where the model opens
   * them, where its statements and mates put them: what the user dragged in
   * the view is undone, and nothing is written. `instances` names the ones
   * to put back, by `instanceId`; left out, every one. Call it in a click's
   * handler. Refused when the model on screen is not an assembly.
   */
  resetPose(options?: { instances?: string[] }): Promise<null>;
  /** A picture of the model on screen; the user's view does not move. */
  screenshot(options: WorkspaceScreenshotOptions): Promise<WorkspacePicture>;
  /** Up to 64 pictures of the model on screen in one request, waited for with no time limit. */
  screenshots(options: WorkspaceScreenshotsOptions): Promise<WorkspacePictures>;
  /** The parameters of the model on screen. */
  parameters(): Promise<WorkspaceModelParameters>;
  /** The materials table the Properties panel picks from. */
  materials(): Promise<{ materials: WorkspaceMaterial[] }>;
  /** Builds a model off screen and resolves to its outcome; rejects with `refused` or `cancelled`. */
  build(options?: WorkspaceBuildOptions): Promise<WorkspaceBuiltModel>;
}

/** What `window.fluidcad` holds. */
export interface Fluidcad {
  readonly workspace: FluidcadWorkspace;
}

declare global {
  interface Window {
    /** FluidCAD's client: in every page FluidCAD serves a package workspace from. */
    fluidcad: Fluidcad;
  }
}

// ---------------------------------------------------------------------------
// What crosses: refusals, ready, the scene.
// ---------------------------------------------------------------------------

/**
 * Why a request was refused: the code of a {@link WorkspaceError}.
 *
 * - `denied`: the package did not declare the permission, or the call was not from a click.
 * - `unknown-method`: this FluidCAD has no such method.
 * - `bad-params`: the params do not read; the message says which.
 * - `busy`: too much at once.
 * - `failed`: FluidCAD could not do it; the message is its sentence.
 * - `timeout`: no answer in 30 seconds.
 * - `refused`, `cancelled`: a model the page asked for was not built.
 */
export type WorkspaceErrorCode = 'denied' | 'unknown-method' | 'bad-params' | 'busy' | 'failed' | 'timeout' | 'refused' | 'cancelled';

/** What a request rejects with: an `Error` whose message is a sentence, with its code. */
export interface WorkspaceError extends Error {
  code: WorkspaceErrorCode;
  /** On a build refused or cancelled: the number of the model. */
  model?: number;
}

/** What a workspace may be allowed, beyond drawing in its own frame. */
export type WorkspacePermission = 'scene:read' | 'selection' | 'files';

/** What `ready` resolves to. */
export interface WorkspaceReady {
  /** The workspace API FluidCAD speaks. */
  api: number;
  /** The workspace's keyed id (`@acme/nest:sheets`) and its title. */
  workspace: { id: string; title: string };
  permissions: WorkspacePermission[];
  theme: WorkspaceTheme | null;
  layout: WorkspaceLayout;
  show: { args: WorkspaceShowArgs };
  /** The last render; null without `scene:read`, or before the first. */
  scene: WorkspaceScene | null;
}

/**
 * What the workspace was opened with: null from its launcher;
 * `{ command, args }` from a command of the package, its plain id and the
 * `args` of its `run`; `{ document, subject }` from a document's tab, each a
 * path from the project's root.
 */
export type WorkspaceShowArgs =
  | null
  | { command: string; args: unknown }
  | { document: string; subject: string | null };

/** The app's look: `<html data-theme>`, whether it is dark, and the app's colour variables. */
export interface WorkspaceTheme {
  name: string;
  scheme: 'dark' | 'light';
  vars: Record<string, string>;
}

/**
 * Where the workspace sits: beside the model, or under it on a narrow window
 * (`stacked`); in the model's place while the user has it maximized with the
 * title bar's maximize button (`maximized`), which is FluidCAD's own.
 */
export interface WorkspaceLayout {
  stacked: boolean;
  maximized: boolean;
}

/** A render, as a page with `scene:read` is told it. */
export interface WorkspaceScene {
  /** The model file on screen, from the project's root; null when not known or not under it. */
  filePath: string | null;
  kind: 'part' | 'assembly' | null;
  /** The facts the engine told of the scene; null when it told none. */
  facts: string[] | null;
  /** False when rolled back or stopped at a breakpoint. */
  complete: boolean;
  /** The id of the timeline's active row; null for none. */
  activeRow: string | null;
  /** The file's statements, in order; empty for an assembly. */
  rows: WorkspaceSceneRow[];
}

/** A statement of the file on screen: nothing of its shapes or meshes. */
export interface WorkspaceSceneRow {
  id: string | null;
  type: string | null;
  name: string | null;
  parentId: string | null;
}

// ---------------------------------------------------------------------------
// Buttons, values, the selection.
// ---------------------------------------------------------------------------

/** The params of `command.set`. */
export interface WorkspaceCommandSet {
  id: string;
  pressed?: boolean;
  hidden?: boolean;
}

/** The params of `state.set` and `session.set`. */
export interface WorkspaceValueSet {
  key: string;
  value: unknown;
}

/** What `outputs.open` asks: the output's id, its arguments, and the data an output that takes input writes from. */
export interface WorkspaceOutputOpen {
  id: string;
  args?: Record<string, unknown>;
  /** Plain JSON, at most 1 MB as JSON: the output's `context.input`. Refused by an output without `input: true`. */
  input?: unknown;
}

/** Which of the package's own folders: the project's, or the person's in the FluidCAD folder. */
export type WorkspaceFileScope = 'project' | 'user';

/** One entry of a folder's listing: a path from the package's folder. */
export interface WorkspaceFileEntry {
  path: string;
  /** Bytes; 0 for a folder. */
  size: number;
  mtimeMs: number;
  /** A folder, which a listing of its own opens. */
  dir: boolean;
}

/** The params of `files.write`: the file, and its whole content as text or as base64, never both. */
export type WorkspaceFileWrite =
  | { scope: WorkspaceFileScope; path: string; text: string; base64?: never }
  | { scope: WorkspaceFileScope; path: string; base64: string; text?: never };

/** What of a shape was hit: a face's or an edge's index. */
export interface WorkspaceSub {
  type: string;
  index: number;
}

/** One entry of the selection. */
export interface WorkspaceSelectionEntry {
  shapeId: string;
  sub: { type: 'face' | 'edge'; index: number };
  /** The assembly instance it was picked in; null in a part. */
  instanceId: string | null;
}

/**
 * What to light in the 3D view: a face or an edge by its index, or a whole
 * solid. At most 2,000 in one `model.highlight`, a solid counted once.
 */
export type WorkspaceHighlight = WorkspaceEntityHighlight | WorkspaceSolidHighlight;

/** A face or an edge of a shape, by its index. */
export interface WorkspaceEntityHighlight {
  shapeId: string;
  kind: 'face' | 'edge';
  index: number;
  instanceId?: string;
  /** `#rgb` or `#rrggbb`. */
  color?: string;
  /** Drawn faint. */
  dim?: boolean;
}

/** A whole solid: every face of the shape lit, as each face would be. No index. */
export interface WorkspaceSolidHighlight {
  shapeId: string;
  kind: 'solid';
  /** In an assembly, the instance the solid is in. */
  instanceId?: string;
  /** `#rgb` or `#rrggbb`. */
  color?: string;
  /** Drawn faint. */
  dim?: boolean;
}

// ---------------------------------------------------------------------------
// Out of the frame: files, the clipboard, printing.
// ---------------------------------------------------------------------------

/**
 * A file for `files.save`: its name, and its content as `text` (saved as
 * UTF-8) or as `base64` (its bytes), one of the two, at most 32 MB.
 */
export type WorkspaceSaveOptions = WorkspaceSaveFile & ({ text: string; base64?: never } | { base64: string; text?: never });

/** What a file for `files.save` is, besides its content. */
export interface WorkspaceSaveFile {
  /** The name offered: a base name, cut to 200 characters; folders and characters a name cannot hold are taken out. */
  name: string;
  /** Its media type, such as `text/csv`; left out, text or bytes. */
  mime?: string;
  /** The file types the Save dialog offers, at most 8; a browser has none. */
  filters?: WorkspaceFileFilter[];
}

/** A file type of the Save dialog. */
export interface WorkspaceFileFilter {
  name: string;
  /** Without their dot: `csv`, `tar.gz`; `*` for any file. */
  extensions: string[];
}

/** How `files.save` ended: saved where the user chose, downloaded (a browser says no more), or the dialog cancelled. */
export type WorkspaceSaveResult = 'saved' | 'downloaded' | 'cancelled';

/** A document for `page.print`. */
export interface WorkspacePrintOptions {
  /**
   * The whole document, at most 4 MB as UTF-8. None of its scripts runs,
   * and it loads nothing: styles inline, pictures and fonts as `data:` URLs,
   * everything drawn before it is handed over.
   */
  html: string;
  /** Its title when it has none of its own, cut to 200 characters. */
  title?: string;
  /** In the desktop app, a PDF saved where the user picks instead of the print dialog. A browser's print dialog offers Save as PDF itself. */
  pdf?: boolean;
}

/**
 * How `page.print` ended. In the desktop app: `printed`, `cancelled`, or
 * `saved` (a PDF). In a browser, `closed`: the print dialog closed, and a
 * browser does not say whether it printed.
 */
export type WorkspacePrintResult = 'printed' | 'cancelled' | 'saved' | 'closed';

// ---------------------------------------------------------------------------
// Parts the user picks.
// ---------------------------------------------------------------------------

/** What the picker offers. */
export interface WorkspacePickOptions {
  /** Default both. */
  kinds?: ('part' | 'assembly')[];
  multiple?: boolean;
  /** Ask for a count of each. */
  quantities?: boolean;
  /** The line the picker shows. */
  hint?: string;
}

/** A pick by its file and its export: what `parts.describe`, `parts.forget` and `model.build` name. */
export interface WorkspacePickRef {
  path: string;
  exportName: string;
}

/** What `model.open` names: a pick's file, and its export or none. */
export interface WorkspaceOpenRef {
  path: string;
  exportName?: string;
}

/** A part or an assembly the user picked for the workspace. */
export interface WorkspacePick extends WorkspacePickRef {
  /** From the project's root; `@scope/name/<module>` for a package's part. */
  path: string;
  kind: 'part' | 'assembly';
  /** The part's or the assembly's own name, else its export's. */
  name: string;
  /** How many the user chose, when the picker asked for counts. */
  quantity?: number;
}

/** What `parts.describe` answers of a pick. */
export interface WorkspacePartDescription extends WorkspacePickRef {
  kind: 'part' | 'assembly';
  name: string;
  /** The installed package the part comes from; null for the project's own. */
  package: { name: string; version: string } | null;
  unit: string | null;
  parameters: WorkspacePartParameter[];
  configurations: { name: string; values: Record<string, unknown> }[];
  /** A `data:image/png;base64,` URL; null when it draws nothing. */
  thumbnail: string | null;
}

/** A parameter of a picked part, at its default. */
export interface WorkspacePartParameter {
  name: string;
  value: unknown;
  /** How it is edited: `number`, `slider`, `checkbox`, `text`, `select`, … */
  type: string;
  min?: number;
  max?: number;
  step?: number;
  options?: { label: string; value: unknown }[];
  description?: string;
  group?: string;
}

// ---------------------------------------------------------------------------
// Pictures and parameters.
// ---------------------------------------------------------------------------

/** The sides a picture looks from: front looks along +Y, top down -Z; `iso-ftr` is from the front, top and right. */
export type WorkspaceView =
  | 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom'
  | 'iso-ftr' | 'iso-fbr' | 'iso-ftl' | 'iso-fbl' | 'iso-btr' | 'iso-bbr' | 'iso-btl' | 'iso-bbl';

/** A picture to draw. */
export interface WorkspaceScreenshotOptions extends WorkspacePictureTargets {
  /** Whole pixels, 16 to 2048. */
  width: number;
  height: number;
  /** Left out, the picture looks the way the user does; a model built off screen is drawn from `iso-ftr`. */
  view?: WorkspaceView | null;
  /** Leave the background out. */
  transparent?: boolean;
  /** Frame the whole model from the user's side (a named view always does). */
  fitToModel?: boolean;
}

/**
 * What a picture is about, by shape ids and assembly instance ids: a
 * solid's `shape.id` and an instance's `instanceId`, as a provider answers
 * them, and as the selection and `pick` tell them. 1 to 64 ids a list. With
 * any of the three, only the model's bodies are drawn. An id the model does
 * not hold is passed over.
 */
export interface WorkspacePictureTargets {
  /** Left out of the picture. Not with `focus`. */
  hide?: string[] | null;
  /** Drawn as they are, everything else faint. Not with `hide`. */
  focus?: string[] | null;
  /** Framed, from the named view or the user's side; refused (`failed`) when none of them is in the model. */
  fitTo?: WorkspacePictureFit | null;
}

/** The shapes a picture frames. */
export interface WorkspacePictureFit {
  shapes: string[];
  /** The frame's size as a multiple of what the shapes cover: 1 (flush) to 10; 1.2 left out. */
  margin?: number | null;
}

/** Several pictures of the model, drawn the same way: each side 16 to 512. */
export interface WorkspaceScreenshotsOptions extends Pick<WorkspaceScreenshotOptions, 'width' | 'height' | 'view' | 'transparent' | 'fitToModel'> {
  /** At most 64. */
  shots: WorkspaceShot[];
}

/** One picture of a batch: the page's key for it, and what it is about. */
export interface WorkspaceShot extends WorkspacePictureTargets {
  /** 1 to 128 characters; its picture is answered under it. */
  key: string;
}

/** A picture: a `data:image/png;base64,` URL an `<img>` shows as it is. */
export interface WorkspacePicture {
  png: string;
}

/** The pictures of a batch, in the order of its shots. */
export interface WorkspacePictures {
  pictures: WorkspaceShotPicture[];
}

/** A shot's picture, or the sentence that says why it has none: nothing to frame, a batch too long to send. */
export type WorkspaceShotPicture = { key: string; png: string; error?: undefined } | { key: string; error: string; png?: undefined };

/** A parameter's value as `param()` gives one. */
export type WorkspaceParamValue = string | number | boolean | (string | number)[];

/** How a parameter is edited. */
export interface WorkspaceParamControl {
  min?: number;
  max?: number;
  step?: number;
  options?: { label: string; value: WorkspaceParamValue | null }[];
  multi?: boolean;
  description?: string;
  group?: string;
}

/** A `param()` of the model. */
export interface WorkspaceModelParameter extends WorkspaceParamControl {
  /** Its label. */
  name: string;
  /** The `part()` or `assembly()` that declares it. */
  body: string | null;
  /** The value the user sees. */
  value: WorkspaceParamValue | null;
  /** Its literal. */
  default: WorkspaceParamValue | null;
  type: string;
}

/** A parameter of the project (`*.params.js`). */
export interface WorkspaceGlobalParameter extends WorkspaceParamControl {
  /** Its file, from the project's root. */
  file: string;
  /** Its label. */
  name: string;
  /** The identifier an expression types. */
  identifier: string;
  /** Null when it is an expression the server could not work out. */
  value: WorkspaceParamValue | null;
  type: string;
  /** An expression of others. */
  derived: boolean;
}

/** What `model.parameters` answers. */
export interface WorkspaceModelParameters {
  /** The model file, from the project's root; null with no model on screen. */
  file: string | null;
  kind: 'part' | 'assembly' | null;
  unit: string | null;
  parameters: WorkspaceModelParameter[];
  /** The configuration row showing; `Default` for the literals. */
  configuration: string;
  configurations: { name: string; values: Record<string, WorkspaceParamValue | null> }[];
  /** The project's parameters; null when the server could not list them, and for a model built off screen. */
  globals: { unit: string | null; parameters: WorkspaceGlobalParameter[] } | null;
}

/** One material of what `model.materials` answers: a provider reads the same table as `context.materials`. */
export interface WorkspaceMaterial {
  /** What a part's `.material(id)` names. */
  id: string;
  name: string;
  /** In `densityUnit`. */
  density: number;
  densityUnit: 'g/cm³' | 'kg/m³' | 'g/mm³' | 'lbs/in³';
  /** FluidCAD's own, the project's `fluidcad.json`, or the user's own list in Settings. */
  source: 'builtin' | 'project' | 'global';
}

// ---------------------------------------------------------------------------
// Building off screen.
// ---------------------------------------------------------------------------

/** What `model.build` builds. */
export interface WorkspaceBuildOptions {
  /** A part the user picked for the workspace; left out, the model on screen (`scene:read`). */
  model?: WorkspacePickRef;
  /** Values by `param()` label, put on top. At most 200. */
  params?: Record<string, WorkspaceParamValue>;
  /** A row of the model's configurations, or `Default`. */
  configuration?: string;
  /** Up to 8 providers, answered while the model is built. */
  queries?: { provider: string; args?: unknown }[];
}

/** A model that built: all of it, or with some features failed (`build-error`). */
export interface WorkspaceModelRendered {
  model: number;
  state: 'rendered' | 'build-error';
  kind: 'part' | 'assembly' | null;
  unit: string | null;
  facts: string[] | null;
  /** False when a `breakpoint()` stopped it. */
  complete: boolean;
  /** The configuration row it ran with. */
  configuration: string;
  /** The `params` nothing declared. */
  unusedParams: string[];
  bounds: { min: [number, number, number]; max: [number, number, number] } | null;
  solidCount: number;
  durationMs: number;
  /** Each failed feature, at most 20. */
  errors: { row: string; message: string }[];
}

/** A model whose file did not run. */
export interface WorkspaceModelCompileError {
  model: number;
  state: 'compile-error';
  message: string;
}

/** A model that could not be built: a row or an export it does not have, a file no longer there. */
export interface WorkspaceModelRefused {
  model: number;
  state: 'refused';
  message: string;
}

/** A build dropped before it ran. */
export interface WorkspaceModelCancelled {
  model: number;
  state: 'cancelled';
}

/** What `model-built` tells. */
export type WorkspaceModelOutcome = WorkspaceModelRendered | WorkspaceModelCompileError | WorkspaceModelRefused | WorkspaceModelCancelled;

/** What can be asked of a model built off screen. Its asks wait with no time limit: it may be built again. */
export interface WorkspaceBuiltModelApi {
  /**
   * Drawn from the build, framed on the whole model or on `fitTo`, its
   * background left out. The ids are this build's, as its queries answered them.
   */
  screenshot(options: WorkspaceScreenshotOptions): Promise<WorkspacePicture>;
  /** Up to 64 pictures of the build in one request. */
  screenshots(options: WorkspaceScreenshotsOptions): Promise<WorkspacePictures>;
  parameters(): Promise<WorkspaceModelParameters>;
  /** A provider's answer about this model; one not named in `queries` builds it again. */
  query<T = unknown>(provider: string, args?: unknown): Promise<T | null>;
  /** Lets the model go. */
  release(): Promise<null>;
}

/** What `model.build()` resolves to: the outcome, and what can be asked of the model. */
export type WorkspaceBuiltModel = (WorkspaceModelRendered | WorkspaceModelCompileError) & WorkspaceBuiltModelApi;
