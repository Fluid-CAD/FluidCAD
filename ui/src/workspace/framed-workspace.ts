import type { DeliveryResult, DesktopFileFilter } from '../desktop';
import type { LiveHighlightEntry } from '../scene/live-highlight';
import type { GlobalParamsSnapshot, SceneObjectRender, SubSelection, UIConfigurations, UIParamDefinition } from '../types';
import {
  FRAME_API_VERSION, FRAME_BATCH_PICTURE_MAX_SIDE, FRAME_DOCUMENT_NAME_MAX_CHARS, FRAME_EVENTS, FRAME_FILE_NAME_MAX_CHARS, FRAME_FILE_PATH_MAX_CHARS,
  FRAME_FILE_SCOPES, FRAME_FIT_MARGIN_MAX, FRAME_FIT_MARGIN_MIN, FRAME_HANDLE_METHODS, FRAME_HELLO_TIMEOUT_MS, FRAME_HINT_MAX_CHARS, FRAME_ID_MAX_CHARS,
  FRAME_KEY_MAX_CHARS, FRAME_MAX_ARGS_BYTES, FRAME_MAX_CLIPBOARD_BYTES, FRAME_MAX_DOCUMENT_BYTES, FRAME_MAX_FILE_BYTES, FRAME_MAX_FILE_FILTERS,
  FRAME_MAX_HIGHLIGHTS, FRAME_MAX_RESET_INSTANCES, FRAME_MAX_MESSAGE_BYTES, FRAME_MAX_MODEL_ERRORS, FRAME_MAX_MODEL_PARAMS, FRAME_MAX_MODEL_QUERIES, FRAME_MAX_MODELS,
  FRAME_MAX_OUT_BYTES, FRAME_MAX_OUTPUT_INPUT_BYTES, FRAME_MAX_PENDING, FRAME_MAX_PICTURE_IDS, FRAME_MAX_PICTURES, FRAME_MAX_PRINT_BYTES, FRAME_MAX_REQUESTS_PER_SECOND,
  FRAME_MAX_SAVE_BYTES, FRAME_MAX_STATE_BYTES, FRAME_MAX_WAITING_MODELS, FRAME_MESSAGE_MAX_CHARS, FRAME_METHODS, FRAME_MODEL_NAME_MAX_CHARS,
  FRAME_PICTURE_MAX_SIDE, FRAME_PICTURE_MIN_SIDE, FRAME_PRINT_TITLE_MAX_CHARS,
  FRAME_VIEW_NAMES, FrameJson, WORKSPACE_PERMISSIONS,
  type FrameErrorCode, type FrameFileScope, type FrameInit, type FrameRequest, type FrameScene, type FrameTheme, type FrameViewName,
  type WorkspacePermission,
} from './frame-bridge';
import { FrameErrors } from './frame-errors';
import { FrameThemes } from './frame-theme';
import type { ModelBuild, ModelBuildOutcome, ModelBuildParameters, ModelBuildQuery, ModelParamValue } from './model-builds';
import type { PrintOutcome, PrintRequest } from './print-host';
import type {
  WorkspaceContext, WorkspaceInstance, WorkspaceLayout, WorkspaceModelRequest, WorkspaceModule, WorkspacePickSession, WorkspaceSceneKind, WorkspaceSceneRender, WorkspaceSelection,
} from './workspace';
import {
  PICK_KINDS, WorkspacePicks, type WorkspaceParts, type PartDescription, type PartPick, type PartPickSession, type PartsPickOptions, type PickRef,
} from './workspace-picks';
import { WorkspacePicksMenu } from './workspace-picks-menu';
import { SandboxedFrame } from './sandboxed-frame';

/**
 * How the page reads and writes the file whose tab opened a workspace (its
 * absolute path, never told to the frame): through the files routes the
 * editor uses, so an open editor buffer and the file watcher see a write.
 * Each rejects with a sentence the frame is told.
 */
export type FramedWorkspaceDocuments = {
  read(absPath: string): Promise<string>;
  write(absPath: string, text: string): Promise<void>;
};

/**
 * What a picture is about, as `model.screenshot` (or one shot of
 * `model.screenshots`) named it and the workspace checked it: shape and
 * instance ids, at most {@link FRAME_MAX_PICTURE_IDS} a list. `hide` and
 * `focus` are empty when not given, and never both given; `fitTo` null when
 * not given, its `margin` null for the default.
 */
export type FramedWorkspacePictureTargets = {
  hide: string[];
  focus: string[];
  fitTo: { shapes: string[]; margin: number | null } | null;
};

/**
 * How the page makes documents of the kinds the workspace's own package
 * declares (`documents.create`, WP D3), bound to that package as
 * {@link FramedWorkspacePackageData} is: the frame names a kind by its plain
 * id, never a package.
 */
export type FramedWorkspaceNewDocuments = {
  /** The suffix of the package's own document kind `id` (`quote` → `.quote.json`); null when it declares none such, or the page does not use it. */
  suffixOf(id: string): string | null;
  /**
   * Make the file at `path`, from the project's root, holding `text`:
   * numbered before its suffix when the name is taken
   * (`bench-2.quote.json`), never over another file. Resolves to the file
   * made; rejects with a sentence the frame is told.
   */
  create(path: string, text: string): Promise<{ path: string; absPath: string }>;
  /** Open the file's tab and make it active, as the file list does: its kind's workspace opens on it. */
  open(absPath: string): void;
};

/** One entry of a folder of the package's own, as the page reads it: a path from the package's folder. */
export type FramedWorkspaceFileEntry = { path: string; size: number; mtimeMs: number; dir: boolean };

/**
 * How the page reaches the two folders of the workspace's own package
 * (`files.*`, WP D2): the package data routes (`/api/package-data/…`),
 * with the package already bound, so the frame never names one. Paths are
 * from the package's folder. Each rejects with an Error whose message is the
 * sentence the frame is told; one whose `code` is `bad-path` or
 * `bad-request` is params the store refused, told as `bad-params`.
 */
export type FramedWorkspacePackageData = {
  list(scope: FrameFileScope, dir: string): Promise<readonly FramedWorkspaceFileEntry[]>;
  /** The file's bytes as `text` (UTF-8) or `base64`, and its type, `image/png`. */
  read(scope: FrameFileScope, path: string, as: 'text' | 'base64'): Promise<{ type: string; text?: string; base64?: string }>;
  /** Replaces the whole file, or makes it, with the folders it needs. */
  write(scope: FrameFileScope, path: string, content: { text: string } | { base64: string }): Promise<void>;
  remove(scope: FrameFileScope, path: string): Promise<void>;
};

/**
 * A picture of the model on screen, as `model.screenshot` asked for it and
 * the workspace checked it: whole pixels within the bridge's limits, a named
 * view or null for the user's own, and what it is about.
 */
export type FramedWorkspacePicture = {
  width: number;
  height: number;
  view: FrameViewName | null;
  transparent: boolean;
  fitToModel: boolean;
} & FramedWorkspacePictureTargets;

/**
 * The parameters of the model on screen as the page holds them, for
 * `model.parameters`: what the last render told (the page's own shapes,
 * absolute paths and all), which the workspace makes anew, field by field,
 * into what the frame is told.
 */
export type FramedWorkspaceParameters = {
  /** The model file on screen, absolute; null with none. */
  file: string | null;
  kind: WorkspaceSceneKind | null;
  /** The unit the model's lengths are in; null when not known. */
  unit: string | null;
  /** Its `param()`s, values as the user sees them. */
  params: readonly UIParamDefinition[];
  /** Its `configurations()` rows and the one showing; null when it has no table or no render told. */
  configurations: UIConfigurations | null;
  /** The project's parameters; null when the server could not list them. */
  globals: GlobalParamsSnapshot | null;
};

/**
 * What the page lends a framed workspace of the model on screen (WP 5.11a).
 * Each rejects with a sentence the frame is told.
 */
export type FramedWorkspaceModel = {
  /**
   * A PNG of the model on screen as a `data:image/png;base64,` URL, drawn
   * off screen as an agent's screenshot is, the user's camera and view left
   * exactly as they were. With `hide`, `focus` or `fitTo`, only the model's
   * bodies are drawn, and an id the model does not hold is passed over.
   * Null when `fitTo` names shapes none of which the model draws: there is
   * nothing to frame.
   */
  picture(request: FramedWorkspacePicture): Promise<string | null>;
  parameters(): Promise<FramedWorkspaceParameters>;
  /**
   * The materials table, as `GET /api/materials` answers it: the built-ins,
   * the project's and the user's own. Absent, `model.materials` is refused.
   */
  materials?(): Promise<readonly unknown[]>;
};

/** What a framed workspace needs of the page. */
export type FramedWorkspaceDeps = {
  /** The workspace's page, on the route that serves a package's `ui/` with the isolation headers (`/api/package-ui/…`). */
  url: string;
  /** What the workspace was granted: a request or an event that needs more is refused or never sent. */
  permissions: readonly WorkspacePermission[];
  /** Where the app's theme is read and watched; default the page's own. */
  theme?: Pick<typeof FrameThemes, 'read' | 'observe'>;
  /**
   * `absPath` from the project's root, with forward slashes; null for a
   * file that is not under it or while the root is not known. A frame is
   * never told an absolute path.
   */
  relativePath(absPath: string): string | null;
  /**
   * The model file on screen, absolute; null with none. What the frame is
   * told the scene's file is when the render names none: an assembly's
   * scene has no part rows, and so no render.
   */
  sceneFile(): string | null;
  /** The kind of scene on screen; null when there is none. */
  sceneKind(): WorkspaceSceneKind | null;
  /** The facts the engine told of the scene on screen; null when it told none. */
  sceneFacts(): readonly string[] | null;
  /**
   * A title bar button of the host's own, among the spec's, that loads the
   * page again (the author's page being written). It is not the page's: a
   * press is never told to the frame, and `command.set` cannot change it.
   */
  reload?: string;
  /**
   * Hands the user a file `files.save` made, as the Export dialog does
   * (`deliverFile`): the desktop's Save dialog, a browser's download.
   * Absent, `files.save` is refused.
   */
  deliver?(blob: Blob, name: string, filters: DesktopFileFilter[]): Promise<DeliveryResult>;
  /** Puts text on the clipboard from the app's page (`navigator.clipboard.writeText`); absent, `clipboard.write` is refused. */
  copyText?(text: string): Promise<void>;
  /**
   * Prints a document `page.print` handed over, alone (`PrintHost`):
   * resolves when its dialog closed, rejects with a sentence; `signal`
   * aborts it when the workspace closes. Absent, `page.print` is refused.
   */
  print?(request: PrintRequest, signal: AbortSignal): Promise<PrintOutcome>;
  /** Reading and writing the workspace's document; absent, `document.read` and `document.write` are refused. */
  documents?: FramedWorkspaceDocuments;
  /**
   * The folders of the workspace's own package (WP D2), for a workspace granted
   * `files`; absent, every `files.*` method is refused.
   */
  data?: FramedWorkspacePackageData;
  /**
   * Making documents of the package's own kinds (WP D3), for a workspace
   * granted `files`; absent, `documents.create` is refused.
   */
  newDocuments?: FramedWorkspaceNewDocuments;
  /**
   * The part picker and the descriptions of picks (WP 5.10); absent,
   * `parts.pick` and `parts.describe` are refused and a title bar button
   * that opens the picker does nothing.
   */
  parts?: WorkspaceParts;
  /**
   * Where what the frame picked is kept, by workspace and by document, out of
   * the frame's reach; default a store of this workspace's own, for the page's
   * life. The page lends one store to all its framed workspaces, which keeps
   * the picks past the frame and the page (D30, WP 5.12) and is what a
   * build of a picked model is checked against (WP 5.11b.4).
   */
  picks?: WorkspacePicks;
  /**
   * Opens a model file's tab, as Quick Open does (WP F2): the file of a pick
   * of the project's own, absolute (never told to the frame). Resolves once
   * the tab is on its way; rejects with a sentence the frame is told.
   * Absent, `model.open` is refused.
   */
  openModel?(absPath: string): Promise<void>;
  /**
   * Puts the instances of the assembly on screen back where its last
   * render placed them and solves again: the configuration the model opens
   * in, what the user dragged in the view undone. `instances` are the ones
   * to put back, by id, those the model does not hold passed over; null,
   * all of them. `'none'` when no assembly is on screen, `'busy'` while the
   * user is dragging a part. Absent, `model.resetPose` is refused.
   */
  resetPose?(instances: readonly string[] | null): 'reset' | 'none' | 'busy';
  /**
   * The title bar buttons that open the part picker, by id, with what each
   * asks for: the manifest's `pick`, read leniently
   * ({@link FramedWorkspace.buttonPickOf}). A press of one opens the picker
   * instead of being told as `command`.
   */
  pickButtons?: Readonly<Record<string, unknown>>;
  /**
   * Pictures and parameters of the model on screen (WP 5.11a), and the
   * materials table; absent, `model.screenshot`, `model.parameters` and
   * `model.materials` are refused.
   */
  model?: FramedWorkspaceModel;
};

/**
 * The key, in the workspace's {@link WorkspaceContext.state} and
 * {@link WorkspaceContext.session}, that holds everything its frame keeps
 * through `state.set` and `session.set`: one object, so `init` can hand the
 * frame all of it and its size has one bound.
 */
const VALUES_KEY = 'frame';

/** What a handler answers: the request's result (none is null), and what the workspace does once the answer is sent. */
type FrameAnswer = { result?: unknown; after?(): void };

/** What one method does for the frame that asked (`life`), with `params` already plain JSON. It throws a {@link FrameRefusal} to refuse. */
type FrameHandler = (workspace: FramedWorkspace, params: unknown, life: FrameLife) => FrameAnswer | Promise<FrameAnswer>;

/** The fields a `model.highlight` entry may have: those of {@link LiveHighlightEntry} (`index` for a face or an edge only). */
const HIGHLIGHT_FIELDS = ['shapeId', 'kind', 'index', 'instanceId', 'color', 'dim'] as const satisfies readonly ('index' | keyof LiveHighlightEntry)[];

/** A highlight's colour, as the viewport reads one: `#rgb` or `#rrggbb`. */
const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

/** The `mime` of `files.save`: a type and a subtype, and parameters such as `charset=utf-8`. */
const MEDIA_TYPE = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}(?:\s*;\s*[a-z0-9!#$&^_.+-]{1,64}=[a-z0-9!#$&^_.+-]{1,64}){0,4}$/i;

/** An extension a `files.save` file type offers: without its dot (`csv`, `tar.gz`), or `*` for any file. */
const FILE_EXTENSION = /^(?:\*|[a-z0-9_+-][a-z0-9_+.-]{0,31})$/i;

/** The extensions one `files.save` file type may list, and how long its name may be. */
const FILE_FILTER_MAX_EXTENSIONS = 16;
const FILE_FILTER_NAME_MAX_CHARS = 100;

/** When a long name is cut, its extension is kept if it is this long or less, its dot counted. */
const KEPT_EXTENSION_MAX_CHARS = 16;

/** Half of a UTF-16 surrogate pair standing alone: no file name holds one. */
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

/** How a picture crosses the bridge: a PNG's bytes in base64, as a data URL (WP 5.11a; the off-screen pictures of WP 5.11b use the same). */
const PNG_DATA_URL = 'data:image/png;base64,';

/** What `{"png":""}` adds to a picture's URL as JSON. */
const ANSWER_PNG_OVERHEAD = '{"png":""}'.length;

/** Why there is no picture of the model on screen when the page drew none: `fitTo` named nothing it draws. */
const NOTHING_TO_FRAME_ON_SCREEN = 'none of the shapes to frame is in the model on screen.';

/** Why there is no picture of a model the frame built when the page drew none. */
const NOTHING_TO_DRAW_BUILT = 'that model has nothing to draw: it did not build, built no shape, or holds none of the shapes to frame.';

/** The fields of `model.screenshot` that say how the picture is drawn; `model.screenshots` takes them for the whole batch. */
const PICTURE_FIELDS = ['width', 'height', 'view', 'transparent', 'fitToModel'] as const;

/** The fields that say what a picture is about: of `model.screenshot`, and of each shot of `model.screenshots`. */
const TARGET_FIELDS = ['hide', 'focus', 'fitTo'] as const;

/** What `{"pictures":[]}` adds to the pictures of a `model.screenshots` answer as JSON. */
const ANSWER_PICTURES_OVERHEAD = '{"pictures":[]}'.length;

/** The fields of `model.screenshots`. */
const PICTURES_FIELDS = [...PICTURE_FIELDS, 'shots'] as const;

/** The fields of `model.build`. */
const BUILD_FIELDS = ['model', 'params', 'configuration', 'queries'] as const;

/** The fields of `files.write`: the file, and its whole content as text or as base64. */
const FILE_WRITE_FIELDS = ['scope', 'path', 'text', 'base64'] as const;

/** Base64's alphabet, padded at the end; one character class, so megabytes are one linear scan (the length is checked beside it). */
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/** A file's type as a `data:` URL may carry it: `image/png`, `image/svg+xml`. */
const DATA_URL_TYPE = /^[a-z]+\/[a-z0-9.+-]+$/;

/** What a document's name may not hold: a folder's separator, what Windows refuses in a name, control characters. */
// eslint-disable-next-line no-control-regex
const DOCUMENT_NAME_REFUSED = /[\/\\:*?"<>|\u0000-\u001f\u007f]/;

/** The view an off-screen model's picture looks from when none is named: it has no user's view to take. */
const MODEL_PICTURE_VIEW: FrameViewName = 'iso-ftr';

/** The configuration row a model shows when no row of its table is: its `param()` literals. */
const DEFAULT_CONFIGURATION = 'Default';

/** A request refused, with the code and the sentence its response carries. */
class FrameRefusal extends Error {
  constructor(readonly code: FrameErrorCode, message: string) {
    super(message);
  }
}

/** A pick as its frame is told it: where the file is, the export, what it is, its name, and how many when counted. */
type FramePick = { path: string; exportName: string; kind: 'part' | 'assembly'; name: string; quantity?: number };

/**
 * A model the frame built off screen, under the number it was answered
 * (`model.build`): the page's build, and the model's file as the frame may
 * be told it (`model.parameters`): the path it was told for a pick, the
 * file on screen's from the project's root, null when neither is known.
 */
type FrameModel = { build: ModelBuild; file: string | null };

/** What `model.build` builds, checked: the model it names (none: the one on screen) and the frame's path of it. */
type FrameModelTarget = { model: WorkspaceModelRequest['model'] | null; file: string | null };

/** One shot of `model.screenshots`, checked: the page's key for its picture, and what the picture is about. */
type FrameShot = { key: string } & FramedWorkspacePictureTargets;

/** One picture of a `model.screenshots` answer: the shot's key, and its PNG or why it has none. */
type FrameShotPicture = { key: string; png: string } | { key: string; error: string };

/** One frame's life, from built to taken down. */
type FrameLife = {
  frame: SandboxedFrame;
  /**
   * The file whose tab held the workspace open when the frame was built
   * (`WorkspaceContext.document`), the only one it may read and write; null for
   * a frame opened on no document. Another document gets another frame.
   */
  document: string | null;
  /** What every request must echo; null until the frame said `hello`. */
  token: string | null;
  /** Requests being worked on. */
  pending: number;
  /** The second being counted for the request rate, and the requests in it. */
  windowStart: number;
  windowCount: number;
  /** Aborts the queries the frame is waiting on. */
  readonly queries: AbortController;
  /** The pick of the model the frame holds, under the number the frame knows it by. */
  pick: { id: number; session: WorkspacePickSession } | null;
  /** The number of the last pick the frame started. */
  picks: number;
  /** The frame lit something on the model. */
  lit: boolean;
  /** The session values the frame's client holds, as JSON: what `init` or the last `session` event carried, and what it set since. */
  sessionTold: string;
  /** What the frame was last told is under the pointer. */
  hover: string | null;
  /** Stops the selection being told to the frame; null when the workspace may not see it. */
  stopSelection: (() => void) | null;
  /** The part picker the frame opened, while it is on screen. */
  picker: PartPickSession | null;
  /** The models the frame built off screen and holds, by the number each was answered; at most {@link FRAME_MAX_MODELS}. */
  readonly models: Map<number, FrameModel>;
  /** The number of the last model the frame built: the next is one more, never one the frame was answered before. */
  modelCount: number;
  /**
   * The picks the frame knows it may use, as JSON of what it would be told:
   * what they were at its `hello`, and after each change it made itself or
   * was told of. A change that leaves them so is not told.
   */
  picksTold: string;
};

/**
 * A package's workspace (plan 2.11): an ordinary workspace to the host, whose body
 * is a {@link SandboxedFrame} on the package's own page. The title bar, its
 * buttons and the close button are the host's; this class turns the
 * {@link WorkspaceContext} it was handed into messages for the page, and the
 * page's requests into calls on it.
 *
 * The page is not trusted. It is told nothing before its `hello`, which is
 * answered once with `init` and a random token; a second `hello`, or a
 * second load, is the document replaced, and takes the frame down. A
 * request is dropped unless it echoes the token, then goes through one
 * gate: the method must be a row of {@link FRAME_METHODS}, its permission
 * must be granted, the frame must be within its limits, and `params` must
 * be plain JSON of a bounded size, which each method then checks field by
 * field. Every request that passes the token gets exactly one response.
 * Events go through {@link FRAME_EVENTS} the same way.
 *
 * What the frame is told of the model is plain data made here, field by
 * field, and copied once more on its way out ({@link FrameJson}): no object
 * of the page's crosses, and of a render only each row's id, type, name and
 * parent. What only some workspaces may know is not made for the others: a
 * workspace without `selection` never listens to the selection.
 *
 * What the frame holds of the model (a pick, a light, queries it waits on)
 * ends with the frame, whatever takes it down.
 *
 * The frame exists only while the workspace is open: a closed workspace runs none
 * of the package's code. What the page wants kept, it keeps through
 * `state.set` (per project) and `session.set` (per model file); a workspace
 * granted `files` keeps files of its package's own (`files.*`, WP D2), in
 * the project's folder of the package and the person's, through what the
 * page lends ({@link FramedWorkspacePackageData}), bound to the workspace's
 * package: the frame never names one. The writes and removals of one file
 * are made one after the other, past the frame's life; a change on disk of
 * the folder is told as `files-changed`, but for the echo of the frame's own
 * writes ({@link filesChanged}). It makes documents of its package's own
 * kinds too (`documents.create`, WP D3), beside the model on screen, through
 * what the page lends ({@link FramedWorkspaceNewDocuments}).
 *
 * A workspace a document's tab opened reads and writes that one file
 * (`document.read`, `document.write`), and no other: the frame is built for
 * the document whose tab holds the workspace ({@link WorkspaceContext.document}),
 * and another document, or none, gets a new frame. The frame is never told
 * the file's absolute path; what it is shown with says where the document
 * is in the project.
 *
 * What the frame hands the user goes out through the page, which its sandbox
 * keeps it from (WP C1): a file (`files.save`, as the Export dialog hands
 * one: the desktop's Save dialog, a browser's download) and text for the
 * clipboard (`clipboard.write`). Each only while the frame has the focus a
 * click into it gave it, as the part picker; one Save dialog at a time for
 * the workspace. The frame is told what the dialog came to, never where the
 * file went. A document it prints (`page.print`, WP C2) goes the same way,
 * through the page's print host, one print at a time; closing the workspace
 * ends a print it opened.
 *
 * The part picker (WP 5.10) is opened by the user's click: from the page,
 * `parts.pick` is honoured only while the frame has the focus (the frame
 * is the page's active element, which a click into it makes it); from the
 * title bar, a button the manifest declares with `pick` opens it, and the
 * frame is told `parts-picked`. One picker at a time for the whole page.
 * What the frame was told it picked is the workspace's grant, kept by the host
 * ({@link WorkspacePicks}, by workspace and document), never by the frame: it may
 * describe those picks (`parts.describe`), build them, and open the tab of
 * one of the project's own (`model.open`, from a click as the picker is;
 * an installed package's file has no tab), and nothing
 * else. The grant outlives the frame (WP 5.12, D30): the next frame of
 * the workspace on the same document holds the same picks (`parts.picked`)
 * until the user removes them from the title bar, where the host shows
 * them ({@link WorkspacePicksMenu}), or the frame forgets them itself
 * (`parts.forget`). A change the frame did not make itself — a removal in
 * the title bar, a picked file renamed or deleted — is told as
 * `picks-changed`. Taking the frame down closes a picker it opened; the
 * picks stay.
 *
 * A workspace with `scene:read` takes pictures of the model on screen
 * (`model.screenshot`) and reads its parameters (`model.parameters`,
 * WP 5.11a), through what the page lends ({@link FramedWorkspaceModel}). A
 * picture is drawn off screen and leaves the user's camera as it was; the
 * pictures a workspace asks for are drawn one after the other, a batch of
 * them (`model.screenshots`) answered once. A picture may be about some
 * shapes, by the ids the frame names (`hide`, `focus`, `fitTo`); an id the
 * model does not hold is passed over, and the frame is never told which it
 * holds: it gets a picture, or no picture for a `fitTo` with nothing to
 * frame. Of the
 * parameters, the frame is told each field made anew, the file on screen
 * and the project's params files as paths from the project's root, never
 * where a declaration sits in the source.
 *
 * A frame builds models off screen (`model.build`, WP 5.11b.4) through the
 * page's model builds ({@link WorkspaceContext.models}), as a first-party workspace
 * does: the model on screen with other values under `scene:read`, or a
 * model the user picked for it with nothing more. A picked model is built
 * from the pick the host holds — its absolute path, the version picked —
 * matched by the path and export the frame was told; the frame never names
 * a file the page builds, and never sends text. Each build is a handle,
 * a number answered at once; its outcome is told as `model-built`, cut to
 * the fields the plan lists, and a change on disk of a file it read as
 * `model-changed`. Asked with `model`, `model.screenshot`,
 * `model.parameters` and `data.query` reach that build instead of the
 * screen, past their row's permission: the one exception to the gate
 * ({@link FRAME_HANDLE_METHODS}), where the handle is checked instead. A
 * frame holds at most {@link FRAME_MAX_MODELS} handles, at most
 * {@link FRAME_MAX_WAITING_MODELS} of them waiting; they go with the frame,
 * each released, a build still waiting dropped: a later frame builds again,
 * from the picks the workspace still holds.
 */
export class FramedWorkspace implements WorkspaceInstance {
  /**
   * What each method does: the rows of {@link FRAME_METHODS} this workspace
   * answers. A row with no handler here is answered `unknown-method`. No
   * prototype, as the table it mirrors.
   */
  /**
   * How long after a frame's own write or removal of a file a change told of
   * that file is its echo (the server's watcher telling what the frame did),
   * dropped rather than told as `files-changed`.
   */
  static readonly OWN_WRITE_MS = 1000;

  static readonly HANDLERS: Record<string, FrameHandler> = Object.assign(Object.create(null) as Record<string, FrameHandler>, {
    'workspace.close': (workspace, params) => {
      if (params !== null) {
        throw new FrameRefusal('bad-params', 'workspace.close takes no params.');
      }
      return { after: () => workspace.workspace.close() };
    },
    'command.set': (workspace, params) => {
      const { id, pressed, hidden } = FramedWorkspace.record(params, ['id', 'pressed', 'hidden']);
      if (typeof id !== 'string' || !workspace.commandIds.has(id)) {
        throw new FrameRefusal('bad-params', 'command.set: "id" is not a button this workspace declares.');
      }
      for (const flag of [pressed, hidden]) {
        if (flag !== undefined && typeof flag !== 'boolean') {
          throw new FrameRefusal('bad-params', 'command.set: "pressed" and "hidden" are true or false.');
        }
      }
      const command = workspace.workspace.command(id);
      if (typeof pressed === 'boolean') {
        command.setPressed(pressed);
      }
      if (typeof hidden === 'boolean') {
        command.setHidden(hidden);
      }
      return {};
    },
    'state.set': (workspace, params) => {
      workspace.workspace.state.set(VALUES_KEY, FramedWorkspace.withValue('state.set', workspace.values(workspace.workspace.state), params));
      return {};
    },
    'files.list': (workspace, params) => {
      const { scope, dir } = FramedWorkspace.record(params, ['scope', 'dir']);
      const at = FramedWorkspace.scopeOf('files.list', scope);
      if (dir !== undefined && (typeof dir !== 'string' || dir.length > FRAME_FILE_PATH_MAX_CHARS)) {
        throw new FrameRefusal('bad-params', `files.list: "dir" is a folder's path from the package's folder, at most ${FRAME_FILE_PATH_MAX_CHARS} characters.`);
      }
      const data = workspace.dataOf('files.list');
      // What the frame wrote in that folder is in the listing.
      return workspace.filesSettled(key => key.startsWith(`${at}:`))
        .then(() => data.list(at, typeof dir === 'string' ? dir : ''))
        .then(
          (entries) => ({
            result: {
              entries: (Array.isArray(entries) ? entries : []).map((entry: FramedWorkspaceFileEntry) => ({
                path: String(entry.path), size: Number(entry.size), mtimeMs: Number(entry.mtimeMs), dir: entry.dir === true,
              })),
            },
          }),
          (err) => {
            throw FramedWorkspace.fileRefusal(err, 'The folder could not be listed.');
          },
        );
    },
    'files.read': (workspace, params) => {
      const record = FramedWorkspace.record(params, ['scope', 'path', 'as']);
      const { at, path } = FramedWorkspace.fileOf('files.read', record);
      const as = record.as ?? 'text';
      if (as !== 'text' && as !== 'base64') {
        throw new FrameRefusal('bad-params', 'files.read: "as" is "text" or "base64".');
      }
      const data = workspace.dataOf('files.read');
      // A read after a write of the same file reads what was written.
      return workspace.filesSettled(key => key === `${at}:${path}`)
        .then(() => data.read(at, path, as))
        .then(
          (read) => ({ result: as === 'text' ? { text: String(read.text ?? '') } : { base64: String(read.base64 ?? '') } }),
          (err) => {
            throw FramedWorkspace.fileRefusal(err, 'The file could not be read.');
          },
        );
    },
    'files.write': (workspace, params) => {
      const record = FramedWorkspace.record(params, FILE_WRITE_FIELDS);
      const { at, path } = FramedWorkspace.fileOf('files.write', record);
      const content = FramedWorkspace.fileContentOf(record);
      const data = workspace.dataOf('files.write');
      // One write or removal of a file at a time, in the order the frame
      // asked: the last one asked is what the file holds. One asked while
      // the frame lived is made even if the workspace closes meanwhile.
      return workspace.queueFile(at, path, () => data.write(at, path, content)).then(
        () => ({}),
        (err) => {
          throw FramedWorkspace.fileRefusal(err, 'The file could not be written.');
        },
      );
    },
    'files.delete': (workspace, params) => {
      const { at, path } = FramedWorkspace.fileOf('files.delete', FramedWorkspace.record(params, ['scope', 'path']));
      const data = workspace.dataOf('files.delete');
      return workspace.queueFile(at, path, () => data.remove(at, path)).then(
        () => ({}),
        (err) => {
          throw FramedWorkspace.fileRefusal(err, 'The file could not be deleted.');
        },
      );
    },
    'files.url': (workspace, params) => {
      const { at, path } = FramedWorkspace.fileOf('files.url', FramedWorkspace.record(params, ['scope', 'path']));
      const data = workspace.dataOf('files.url');
      return workspace.filesSettled(key => key === `${at}:${path}`)
        .then(() => data.read(at, path, 'base64'))
        .then(
          (read) => {
            const type = typeof read.type === 'string' && DATA_URL_TYPE.test(read.type) ? read.type : 'application/octet-stream';
            return { result: { url: `data:${type};base64,${String(read.base64 ?? '')}` } };
          },
          (err) => {
            throw FramedWorkspace.fileRefusal(err, 'The file could not be read.');
          },
        );
    },
    'session.set': (workspace, params, life) => {
      const next = FramedWorkspace.withValue('session.set', workspace.values(workspace.workspace.session), params);
      workspace.workspace.session.set(VALUES_KEY, next);
      // The frame's client holds the same now: nothing to tell it at the next render of this file.
      life.sessionTold = JSON.stringify(next);
      return {};
    },
    'outputs.open': (workspace, params) => {
      const { id, args, input } = FramedWorkspace.record(params, ['id', 'args', 'input']);
      if (!FramedWorkspace.isId(id)) {
        throw new FrameRefusal('bad-params', `outputs.open: "id" is a string of 1 to ${FRAME_ID_MAX_CHARS} characters.`);
      }
      if (args !== undefined && (!FramedWorkspace.isRecord(args) || FrameJson.size(args, FRAME_MAX_ARGS_BYTES) < 0)) {
        throw new FrameRefusal('bad-params', `outputs.open: "args" is an object of at most ${FRAME_MAX_ARGS_BYTES} bytes.`);
      }
      // The data an output that takes input writes from, handed to the dialog for this opening; the gate read it as plain JSON.
      if (input !== undefined && FrameJson.size(input, FRAME_MAX_OUTPUT_INPUT_BYTES) < 0) {
        throw new FrameRefusal('bad-params', `outputs.open: "input" is plain JSON of at most ${FRAME_MAX_OUTPUT_INPUT_BYTES} bytes.`);
      }
      workspace.workspace.outputs.open(id, args as Record<string, unknown> | undefined, input);
      return {};
    },
    'files.save': async (workspace, params, life) => {
      const file = FramedWorkspace.savedFileOf(params);
      const deliver = workspace.deps.deliver;
      if (!deliver) {
        throw new FrameRefusal('failed', 'files.save: this FluidCAD cannot save files here.');
      }
      // The user saves: only while the frame has the focus a click into it gave it.
      if (!workspace.hasFocus(life)) {
        throw new FrameRefusal('denied', 'files.save saves only from a click in the workspace.');
      }
      // One Save dialog at a time for the workspace, whichever of its frames asked.
      if (workspace.saving) {
        throw new FrameRefusal('busy', 'files.save: a file is being saved already.');
      }
      workspace.saving = true;
      let outcome: DeliveryResult;
      try {
        outcome = await deliver(file.blob, file.name, file.filters);
      } catch (err) {
        throw new FrameRefusal('failed', FramedWorkspace.reasonOf(err, 'files.save: the file could not be saved.'));
      } finally {
        workspace.saving = false;
      }
      if (outcome !== 'saved' && outcome !== 'downloaded' && outcome !== 'cancelled') {
        throw new FrameRefusal('failed', 'files.save: the file could not be written.');
      }
      return { result: { result: outcome } };
    },
    'clipboard.write': async (workspace, params, life) => {
      const { text } = FramedWorkspace.record(params, ['text']);
      if (typeof text !== 'string') {
        throw new FrameRefusal('bad-params', 'clipboard.write: "text" is the text to copy, a string.');
      }
      if (new TextEncoder().encode(text).length > FRAME_MAX_CLIPBOARD_BYTES) {
        throw new FrameRefusal('bad-params', `clipboard.write: "text" is at most ${FRAME_MAX_CLIPBOARD_BYTES} bytes as UTF-8.`);
      }
      const copyText = workspace.deps.copyText;
      if (!copyText) {
        throw new FrameRefusal('failed', 'clipboard.write: this FluidCAD cannot copy here.');
      }
      if (!workspace.hasFocus(life)) {
        throw new FrameRefusal('denied', 'clipboard.write copies only from a click in the workspace.');
      }
      try {
        await copyText(text);
      } catch (err) {
        throw new FrameRefusal('failed', FramedWorkspace.reasonOf(err, 'clipboard.write: the text could not be copied.'));
      }
      return {};
    },
    'page.print': async (workspace, params, life) => {
      const request = FramedWorkspace.printOf(params);
      const print = workspace.deps.print;
      if (!print) {
        throw new FrameRefusal('failed', 'page.print: this FluidCAD cannot print here.');
      }
      if (!workspace.hasFocus(life)) {
        throw new FrameRefusal('denied', 'page.print prints only from a click in the workspace.');
      }
      // One print at a time for the workspace, whichever of its frames asked; closing the workspace ends it.
      if (workspace.printing !== null) {
        throw new FrameRefusal('busy', 'page.print: a print is open already.');
      }
      const printing = new AbortController();
      workspace.printing = printing;
      let outcome: PrintOutcome;
      try {
        outcome = await print(request, printing.signal);
      } catch (err) {
        throw new FrameRefusal('failed', FramedWorkspace.reasonOf(err, 'page.print: the document could not be printed.'));
      } finally {
        if (workspace.printing === printing) {
          workspace.printing = null;
        }
        // The keyboard back where the user clicked, whatever the answer.
        if (life === workspace.life) {
          life.frame.element.focus();
        }
      }
      return { result: { result: outcome } };
    },
    'data.query': async (workspace, params, life) => {
      const record = FramedWorkspace.record(params, ['provider', 'args', 'model']);
      const { provider, args, model } = record;
      // With `model`, a model the frame built off screen is asked instead of the scene on screen.
      const held = model === undefined ? null : workspace.heldModel(life, model, 'data.query');
      if (!FramedWorkspace.isId(provider)) {
        throw new FrameRefusal('bad-params', `data.query: "provider" is a string of 1 to ${FRAME_ID_MAX_CHARS} characters.`);
      }
      if (args !== undefined && FrameJson.size(args, FRAME_MAX_ARGS_BYTES) < 0) {
        throw new FrameRefusal('bad-params', `data.query: "args" is at most ${FRAME_MAX_ARGS_BYTES} bytes.`);
      }
      let answer: unknown;
      try {
        // A query the build named is kept with it; any other builds the model again with it added.
        answer = held
          ? await workspace.workspace.models.query(held.build, provider, args, life.queries.signal)
          : await workspace.workspace.data.query(provider, args, life.queries.signal);
      } catch (err) {
        // The engine's own sentence: arguments the provider refuses, an id nobody registered.
        const reason = err instanceof Error && err.message !== '' ? err.message : `The engine could not answer "${provider}".`;
        throw new FrameRefusal('failed', reason.slice(0, FRAME_MESSAGE_MAX_CHARS));
      }
      return { result: answer ?? null };
    },
    'selection.get': (workspace, params) => {
      if (params !== null) {
        throw new FrameRefusal('bad-params', 'selection.get takes no params.');
      }
      return { result: FramedWorkspace.selectionOf(workspace.workspace.selection.get()) };
    },
    'selection.clear': (workspace, params) => {
      if (params !== null) {
        throw new FrameRefusal('bad-params', 'selection.clear takes no params.');
      }
      workspace.workspace.selection.clear();
      return {};
    },
    'model.highlight': (workspace, params, life) => {
      const entries = FramedWorkspace.highlights(FramedWorkspace.record(params, ['entries']).entries);
      // An entry that names nothing of the scene on screen lights nothing, and is answered as any other: what the scene holds is not told here.
      workspace.workspace.model.highlight(entries);
      life.lit = entries.length > 0;
      return {};
    },
    'model.open': (workspace, params, life) => {
      const { path, exportName } = FramedWorkspace.record(params, ['path', 'exportName']);
      if (typeof path !== 'string' || path === '' || (exportName !== undefined && (typeof exportName !== 'string' || exportName === ''))) {
        throw new FrameRefusal('bad-params', 'model.open: "path" is that of a pick, as parts.pick answered it, and "exportName" its export or none.');
      }
      // The user opens it: only while the frame has the focus a click into it gave it, before anything of the picks is read.
      if (!workspace.hasFocus(life)) {
        throw new FrameRefusal('denied', 'model.open opens a file only while the workspace has the focus: call it from a click in the workspace.');
      }
      // The pick is the grant: a file the user chose for this workspace in the part picker, nothing else.
      const held = workspace.picks.list(workspace.workspace.spec.id, life.document);
      const pick = held.find(other => other.path === path && (exportName === undefined || other.exportName === exportName));
      if (!pick) {
        throw new FrameRefusal('denied', 'model.open: that file was not chosen for this workspace in the part picker.');
      }
      if (pick.package) {
        throw new FrameRefusal('failed', 'model.open: installed packages are read-only and have no tab.');
      }
      const open = workspace.deps.openModel;
      if (!open) {
        throw new FrameRefusal('failed', 'model.open: this FluidCAD cannot open files here.');
      }
      // Refused at once above; answered once the page has the tab on its way.
      return Promise.resolve().then(() => open(pick.absPath)).then(
        () => ({}),
        (err) => {
          throw new FrameRefusal('failed', FramedWorkspace.reasonOf(err, `model.open: ${pick.path} could not be opened.`));
        },
      );
    },
    'model.resetPose': (workspace, params, life) => {
      // No params at all is every instance, as an object without "instances" is.
      const { instances } = FramedWorkspace.record(params ?? {}, ['instances']);
      const named = instances === undefined ? null : instances;
      if (named !== null && (!Array.isArray(named) || named.length === 0 || named.length > FRAME_MAX_RESET_INSTANCES
        || named.some(id => typeof id !== 'string' || id === '' || id.length > 256))) {
        throw new FrameRefusal('bad-params', `model.resetPose: "instances" is a list of 1 to ${FRAME_MAX_RESET_INSTANCES} instance ids, or left out for every instance.`);
      }
      // The user moves the parts back: only while the frame has the focus a click into it gave it.
      if (!workspace.hasFocus(life)) {
        throw new FrameRefusal('denied', 'model.resetPose moves the parts only while the workspace has the focus: call it from a click in the workspace.');
      }
      const reset = workspace.deps.resetPose;
      if (!reset) {
        throw new FrameRefusal('failed', 'model.resetPose: this FluidCAD cannot move the parts here.');
      }
      // An id the model does not hold is passed over, and answered as any other: what the scene holds is not told here.
      switch (reset(named as readonly string[] | null)) {
        case 'none':
          throw new FrameRefusal('failed', 'model.resetPose: the model on screen is not an assembly.');
        case 'busy':
          throw new FrameRefusal('failed', 'model.resetPose: a part is being dragged.');
        default:
          return {};
      }
    },
    'model.pick': (workspace, params, life) => {
      const { hint } = FramedWorkspace.record(params, ['hint']);
      const text = typeof hint === 'string' ? FramedWorkspace.oneLine(hint).slice(0, FRAME_HINT_MAX_CHARS) : '';
      if (text === '') {
        throw new FrameRefusal('bad-params', 'model.pick: "hint" is the line shown over the model, a string that is not empty.');
      }
      // One pick a frame: the one it held ends.
      FramedWorkspace.endPick(life);
      life.picks += 1;
      const id = life.picks;
      const session = workspace.workspace.model.pick({
        // Under the workspace's name, so the line over the model says who asks.
        hint: `${workspace.workspace.spec.title}: ${text}`,
        onPick: (pick) => {
          if (life.pick?.id === id) {
            workspace.tell('pick', { pick: id, shapeId: FramedWorkspace.text(pick.shapeId), sub: FramedWorkspace.subOf(pick.sub) });
          }
        },
        onCancel: () => {
          if (life.pick?.id === id) {
            life.pick = null;
            workspace.tell('pick-cancelled', { pick: id });
          }
        },
      });
      life.pick = { id, session };
      return { result: { pick: id } };
    },
    'model.endPick': (_workspace, params, life) => {
      const { pick } = FramedWorkspace.record(params, ['pick']);
      if (!Number.isSafeInteger(pick) || (pick as number) < 1 || (pick as number) > life.picks) {
        throw new FrameRefusal('bad-params', 'model.endPick: "pick" is not a pick this workspace started.');
      }
      // A pick that ended already (Esc, a later pick) ends again without a word, as the host's does.
      if (life.pick?.id === pick) {
        FramedWorkspace.endPick(life);
      }
      return {};
    },
    'document.read': async (workspace, params, life) => {
      if (params !== null) {
        throw new FrameRefusal('bad-params', 'document.read takes no params.');
      }
      const { file, documents } = workspace.documentOf(life, 'document.read');
      let text: string;
      try {
        text = await documents.read(file);
      } catch (err) {
        throw new FrameRefusal('failed', FramedWorkspace.reasonOf(err, 'The document could not be read.'));
      }
      return { result: { text } };
    },
    'document.write': (workspace, params, life) => {
      const { text } = FramedWorkspace.record(params, ['text']);
      if (typeof text !== 'string') {
        throw new FrameRefusal('bad-params', 'document.write: "text" is the document\'s whole text, a string.');
      }
      if (new TextEncoder().encode(text).length > FRAME_MAX_DOCUMENT_BYTES) {
        throw new FrameRefusal('bad-params', `document.write: "text" is at most ${FRAME_MAX_DOCUMENT_BYTES} bytes as UTF-8.`);
      }
      const { file, documents } = workspace.documentOf(life, 'document.write');
      // One write at a time, in the order the frame asked: the last one asked
      // is what the file holds. A write asked while the frame held the
      // document is made even if the workspace closes meanwhile: it is that
      // document's, and what the user did in the workspace is kept.
      const written = workspace.writing.then(() => documents.write(file, text));
      workspace.writing = written.catch(() => undefined);
      return written.then(
        () => ({}),
        (err) => {
          throw err instanceof FrameRefusal ? err : new FrameRefusal('failed', FramedWorkspace.reasonOf(err, 'The document could not be written.'));
        },
      );
    },
    'documents.create': (workspace, params, life) => {
      const { id, name, text, open } = FramedWorkspace.record(params, ['id', 'name', 'text', 'open']);
      if (!FramedWorkspace.isId(id)) {
        throw new FrameRefusal('bad-params', `documents.create: "id" is the id of one of the package's kinds of document, a string of 1 to ${FRAME_ID_MAX_CHARS} characters.`);
      }
      if (!FramedWorkspace.isDocumentName(name)) {
        throw new FrameRefusal('bad-params', `documents.create: "name" is a file's name without its suffix, 1 to ${FRAME_DOCUMENT_NAME_MAX_CHARS} characters, in no folder: no / \\ : * ? " < > |, not starting with a dot nor ending with a dot or a space.`);
      }
      if (typeof text !== 'string') {
        throw new FrameRefusal('bad-params', 'documents.create: "text" is the document\'s whole text, a string.');
      }
      if (new TextEncoder().encode(text).length > FRAME_MAX_DOCUMENT_BYTES) {
        throw new FrameRefusal('bad-params', `documents.create: "text" is at most ${FRAME_MAX_DOCUMENT_BYTES} bytes as UTF-8.`);
      }
      if (open !== undefined && typeof open !== 'boolean') {
        throw new FrameRefusal('bad-params', 'documents.create: "open" is true or false.');
      }
      const documents = workspace.deps.newDocuments;
      if (!documents) {
        throw new FrameRefusal('failed', 'documents.create: this workspace cannot make documents here.');
      }
      const suffix = documents.suffixOf(id);
      if (suffix === null) {
        throw new FrameRefusal('bad-params', `documents.create: the package has no kind of document "${id}" here.`);
      }
      if (suffix.endsWith('.json')) {
        try {
          JSON.parse(text);
        } catch (err) {
          throw new FrameRefusal('bad-params', `documents.create: a ${suffix} file holds JSON, and "text" is not JSON: ${FramedWorkspace.reasonOf(err, 'it does not parse')}`);
        }
      }
      const path = `${workspace.sceneFolder()}${name}${suffix}`;
      return documents.create(path, text).then(
        (made) => ({
          result: { path: workspace.deps.relativePath(made.absPath) ?? made.path },
          // The tab opens once the frame has the path, and only while the frame that asked is still up.
          after: open === true ? () => {
            if (life.frame.live) {
              documents.open(made.absPath);
            }
          } : undefined,
        }),
        (err) => {
          throw new FrameRefusal('failed', FramedWorkspace.reasonOf(err, 'The document could not be made.'));
        },
      );
    },
    'parts.pick': (workspace, params, life) => {
      const options = FramedWorkspace.pickOptions(params);
      const parts = workspace.deps.parts;
      if (!parts) {
        throw new FrameRefusal('failed', 'parts.pick: this FluidCAD has no part picker here.');
      }
      // The user starts the picker: only while the frame has the focus a click into it gave it.
      if (!workspace.hasFocus(life)) {
        throw new FrameRefusal('denied', 'parts.pick opens the picker only while the workspace has the focus: call it from a click in the workspace.');
      }
      if (life.picker !== null || parts.picking()) {
        throw new FrameRefusal('busy', 'parts.pick: a part picker is open already.');
      }
      // The keyboard back where the user clicked, whatever the answer.
      const refocus = () => {
        if (life === workspace.life) {
          life.frame.element.focus();
        }
      };
      return workspace.pickParts(life, options).then(
        (picked) => {
          refocus();
          return { result: picked === null ? null : { picked } };
        },
        (err) => {
          refocus();
          throw err;
        },
      );
    },
    'parts.describe': async (workspace, params, life) => {
      const { path, exportName } = FramedWorkspace.record(params, ['path', 'exportName']);
      if (typeof path !== 'string' || path === '' || typeof exportName !== 'string' || exportName === '') {
        throw new FrameRefusal('bad-params', 'parts.describe: "path" and "exportName" are those of a pick, as parts.pick answered them.');
      }
      const pick = workspace.picks.find(workspace.workspace.spec.id, life.document, path, exportName);
      if (!pick) {
        throw new FrameRefusal('denied', 'parts.describe: that part was not chosen for this workspace in the part picker.');
      }
      const parts = workspace.deps.parts;
      if (!parts) {
        throw new FrameRefusal('failed', 'parts.describe: this FluidCAD cannot describe parts here.');
      }
      let description: PartDescription;
      try {
        description = await parts.describe(pick);
      } catch (err) {
        throw new FrameRefusal('failed', FramedWorkspace.reasonOf(err, `FluidCAD could not describe ${pick.exportName}.`));
      }
      return { result: FramedWorkspace.descriptionOf(pick, description) };
    },
    'parts.picked': (workspace, params, life) => {
      if (params !== null) {
        throw new FrameRefusal('bad-params', 'parts.picked takes no params.');
      }
      const picked = workspace.framePicks(life);
      life.picksTold = JSON.stringify(picked);
      return { result: { picked } };
    },
    'parts.forget': (workspace, params, life) => {
      const { picks } = FramedWorkspace.record(params === null ? {} : params, ['picks']);
      let which: PickRef[] | null = null;
      if (picks !== undefined) {
        if (!Array.isArray(picks)) {
          throw new FrameRefusal('bad-params', 'parts.forget: "picks" is a list of { path, exportName }, as parts.picked answers them; left out, every pick.');
        }
        which = picks.map((pick) => {
          const { path, exportName } = FramedWorkspace.record(pick, ['path', 'exportName']);
          if (typeof path !== 'string' || path === '' || typeof exportName !== 'string' || exportName === '') {
            throw new FrameRefusal('bad-params', 'parts.forget: each of "picks" is { path, exportName }, as parts.picked answers them.');
          }
          return { path, exportName };
        });
      }
      // A pick the workspace does not hold is passed over, as a model released twice.
      workspace.picks.forget(workspace.workspace.spec.id, life.document, which, life);
      life.picksTold = JSON.stringify(workspace.framePicks(life));
      return {};
    },
    'model.screenshot': (workspace, params, life) => {
      const { model: handle, ...fields } = FramedWorkspace.record(params, [...PICTURE_FIELDS, ...TARGET_FIELDS, 'model']);
      const picture = {
        ...FramedWorkspace.pictureOf('model.screenshot', fields, FRAME_PICTURE_MAX_SIDE),
        ...FramedWorkspace.targetsOf('model.screenshot', fields),
      };
      if (handle !== undefined) {
        return workspace.modelPicture(life, workspace.heldModel(life, handle, 'model.screenshot'), picture);
      }
      const model = workspace.deps.model;
      if (!model) {
        throw new FrameRefusal('failed', 'model.screenshot: this FluidCAD cannot take pictures of the model here.');
      }
      // One picture at a time for the workspace, in the order asked: each is
      // drawn and written out whole, its pixels let go, before the next is
      // started, so a page that asks for many at once holds one at a time.
      // One asked by a frame that is gone by its turn is not drawn.
      const drawn = workspace.drawing.then(() => {
        if (life !== workspace.life) {
          throw new FrameRefusal('failed', 'model.screenshot: the workspace closed before the picture was drawn.');
        }
        return model.picture(picture);
      });
      workspace.drawing = drawn.catch(() => undefined);
      return drawn.then(
        png => FramedWorkspace.pictureAnswer(png, NOTHING_TO_FRAME_ON_SCREEN),
        (err) => {
          throw err instanceof FrameRefusal ? err : new FrameRefusal('failed', FramedWorkspace.reasonOf(err, 'model.screenshot: the picture could not be drawn.'));
        },
      );
    },
    'model.screenshots': (workspace, params, life) => {
      const { shots, model: handle, ...fields } = FramedWorkspace.record(params, [...PICTURES_FIELDS, 'model']);
      const shared = FramedWorkspace.pictureOf('model.screenshots', fields, FRAME_BATCH_PICTURE_MAX_SIDE);
      const list = FramedWorkspace.shotsOf(shots);
      if (handle !== undefined) {
        return workspace.modelPictures(life, workspace.heldModel(life, handle, 'model.screenshots'), shared, list);
      }
      const model = workspace.deps.model;
      if (!model) {
        throw new FrameRefusal('failed', 'model.screenshots: this FluidCAD cannot take pictures of the model here.');
      }
      // On the same line as single pictures: the batch's are drawn one after
      // the other, each written out before the next, and the line moves on
      // once the last is.
      const drawn = workspace.drawing.then(() => workspace.drawShots(life, list, (targets) => model.picture({ ...shared, ...targets }), NOTHING_TO_FRAME_ON_SCREEN));
      workspace.drawing = drawn.catch(() => undefined);
      return drawn.then(pictures => ({ result: { pictures } }));
    },
    'model.parameters': async (workspace, params, life) => {
      // No params, or an empty object: the model on screen. With `model`, a model the frame built.
      const { model: handle } = FramedWorkspace.record(params === null ? {} : params, ['model']);
      if (handle !== undefined) {
        return { result: await workspace.modelParameters(workspace.heldModel(life, handle, 'model.parameters')) };
      }
      const model = workspace.deps.model;
      if (!model) {
        throw new FrameRefusal('failed', 'model.parameters: this FluidCAD cannot read the model\'s parameters here.');
      }
      let source: FramedWorkspaceParameters;
      try {
        source = await model.parameters();
      } catch (err) {
        throw new FrameRefusal('failed', FramedWorkspace.reasonOf(err, 'model.parameters: the parameters could not be read.'));
      }
      return { result: workspace.parametersOf(source) };
    },
    'model.materials': async (workspace, params) => {
      if (params !== null) {
        throw new FrameRefusal('bad-params', 'model.materials takes no params.');
      }
      const model = workspace.deps.model;
      if (!model || typeof model.materials !== 'function') {
        throw new FrameRefusal('failed', 'model.materials: this FluidCAD cannot read the materials here.');
      }
      let list: readonly unknown[];
      try {
        list = await model.materials();
      } catch (err) {
        throw new FrameRefusal('failed', FramedWorkspace.reasonOf(err, 'model.materials: the materials could not be read.'));
      }
      return { result: { materials: FramedWorkspace.materialsOf(list) } };
    },
    'model.build': (workspace, params, life) => {
      const { model, params: values, configuration, queries } = FramedWorkspace.record(params === null ? {} : params, BUILD_FIELDS);
      // The gate first: the model it names, before what it would be built with is read.
      const target = workspace.modelTargetOf(life, model);
      const request = FramedWorkspace.buildValuesOf(values, configuration, queries);
      if (life.models.size >= FRAME_MAX_MODELS) {
        throw new FrameRefusal('busy', `model.build: this workspace holds ${FRAME_MAX_MODELS} models already; release one with model.release first.`);
      }
      const waiting = [...life.models.values()].filter(held => held.build.outcome === null).length;
      if (waiting >= FRAME_MAX_WAITING_MODELS) {
        throw new FrameRefusal('busy', `model.build: ${FRAME_MAX_WAITING_MODELS} of this workspace's models wait to be built already; ask again once one is.`);
      }
      return { result: { model: workspace.buildModel(life, target, request) } };
    },
    'model.release': (workspace, params, life) => {
      const { model } = FramedWorkspace.record(params, ['model']);
      if (!Number.isSafeInteger(model) || (model as number) < 1 || (model as number) > life.modelCount) {
        throw new FrameRefusal('bad-params', 'model.release: "model" is not a model this workspace built: a number model.build answered it.');
      }
      // A model released already is released again without a word, as a pick ended twice.
      const held = life.models.get(model as number);
      if (held) {
        life.models.delete(model as number);
        workspace.workspace.models.release(held.build);
      }
      return {};
    },
  } satisfies Record<string, FrameHandler>);

  private readonly permissions: ReadonlySet<WorkspacePermission>;
  private readonly commandIds: ReadonlySet<string>;
  /** The buttons declared hidden: each new page starts with them hidden, as the first did. */
  private readonly hiddenIds: ReadonlySet<string>;
  /** What the frame was told it picked, by workspace and document. */
  private readonly picks: WorkspacePicks;
  /** The parts the workspace can use, in its title bar: the host's button and the list it opens. */
  private readonly picksMenu: WorkspacePicksMenu;
  /** Stops this workspace being told when the picks change. */
  private readonly stopPicks: () => void;
  private readonly themes: Pick<typeof FrameThemes, 'read' | 'observe'>;
  private readonly errors = new FrameErrors();
  private readonly stage: HTMLElement;
  /** "The page tried to leave", and "The workspace did not start": each with a Reload button. */
  private readonly leftNotice: HTMLElement;
  private readonly stalledNotice: HTMLElement;

  /** The frame on screen; null while the workspace is closed or a notice shows in the frame's place. */
  private life: FrameLife | null = null;
  /** What the workspace was opened with last, as the frame is told it. */
  private showArgs: unknown = null;
  private layout: WorkspaceLayout = { stacked: false, maximized: false };
  private helloTimer: ReturnType<typeof setTimeout> | null = null;
  private stopTheme: (() => void) | null = null;
  /** The last render as a frame is told it, kept while the workspace is closed so `init` carries it; null before the first, and always for a workspace that may not read the scene. */
  private scene: FrameScene | null = null;
  /** The document writes the frames asked for, one after the other. */
  private writing: Promise<unknown> = Promise.resolve();
  /**
   * The writes and removals of the package's files the frames asked for, by
   * `scope:path`: each file's one after the other. A key is dropped once
   * its last one is done.
   */
  private readonly fileQueues = new Map<string, Promise<void>>();
  /**
   * The files the frames wrote or removed, by `scope:path`, and when (the
   * request, and again its end): a change told of one within
   * {@link FramedWorkspace.OWN_WRITE_MS} is that write's echo, not told.
   */
  private readonly ownWrites = new Map<string, number>();
  /** The pictures of the model the frames asked for, one after the other. */
  private drawing: Promise<unknown> = Promise.resolve();
  /** A file a frame asked `files.save` for is being saved: a Save dialog may be up. */
  private saving = false;
  /** The print a frame asked `page.print` for, while its dialog is open: closing the workspace aborts it. */
  private printing: AbortController | null = null;

  static module(deps: FramedWorkspaceDeps): WorkspaceModule<FramedWorkspace> {
    return { mount: context => new FramedWorkspace(context, deps) };
  }

  constructor(private readonly workspace: WorkspaceContext, private readonly deps: FramedWorkspaceDeps) {
    this.permissions = new Set(deps.permissions.filter(permission => WORKSPACE_PERMISSIONS.includes(permission)));
    this.commandIds = new Set((workspace.spec.commands ?? []).map(command => command.id).filter(id => id !== deps.reload));
    this.hiddenIds = new Set((workspace.spec.commands ?? []).filter(command => command.hidden === true && this.commandIds.has(command.id)).map(command => command.id));
    this.themes = deps.theme ?? FrameThemes;
    this.picks = deps.picks ?? new WorkspacePicks();

    workspace.body.innerHTML = `
      <div data-ref="stage" class="relative flex-1 min-h-0 flex flex-col hidden"></div>
      <div data-ref="left" class="hidden flex-1 flex flex-col items-center justify-center gap-2 px-6 text-center text-xs text-base-content/70">
        <p class="text-sm font-medium text-base-content/85">The page tried to leave</p>
        <p>It moved its frame to another address, so the frame was taken down.</p>
        <button data-ref="left-reload" type="button" class="btn btn-xs">Reload</button>
      </div>
      <div data-ref="stalled" class="hidden flex-1 flex flex-col items-center justify-center gap-2 px-6 text-center text-xs text-base-content/70">
        <p class="text-sm font-medium text-base-content/85">The workspace did not start</p>
        <p>Its page did not answer.</p>
        <button data-ref="stalled-reload" type="button" class="btn btn-xs">Reload</button>
      </div>
    `;
    const ref = <T extends HTMLElement>(name: string) => workspace.body.querySelector<T>(`[data-ref="${name}"]`)!;
    this.stage = ref('stage');
    this.leftNotice = ref('left');
    this.stalledNotice = ref('stalled');
    // The parts the workspace can use, beside it: the host's too. A removal there is not the frame's doing, so it is told.
    this.picksMenu = new WorkspacePicksMenu({
      title: workspace.spec.title,
      host: workspace.root,
      list: () => this.picks.list(workspace.spec.id, this.picksDocument),
      remove: which => void this.picks.forget(workspace.spec.id, this.picksDocument, which, this.picksMenu),
    });
    // The badge in the host's title bar, the list over the page: neither is the frame's to draw.
    workspace.header.append(this.errors.badge, this.picksMenu.button);
    workspace.body.prepend(this.errors.list);
    this.stopPicks = this.picks.subscribe(origin => this.picksChanged(origin));
    this.picksMenu.sync();
    ref<HTMLButtonElement>('left-reload').addEventListener('click', () => this.load());
    ref<HTMLButtonElement>('stalled-reload').addEventListener('click', () => this.load());

    // A press of a declared button is the frame's to handle: it is told, and says how the button looks with command.set.
    // A button that opens the part picker opens it, and the frame is told what was chosen.
    const pickButtons = deps.pickButtons ?? {};
    for (const id of this.commandIds) {
      const pick = Object.hasOwn(pickButtons, id) ? FramedWorkspace.buttonPickOf(pickButtons[id]) : null;
      workspace.command(id).onRun(pick ? () => this.pickFromButton(id, pick) : () => this.tell('command', { id }));
    }
    const declared = new Set((workspace.spec.commands ?? []).map(command => command.id));
    if (deps.reload !== undefined && declared.has(deps.reload)) {
      workspace.command(deps.reload).onRun(() => this.load());
    }
  }

  /** The `<iframe>` on screen; null while there is none. */
  get frame(): HTMLIFrameElement | null {
    return this.life?.frame.element ?? null;
  }

  /**
   * The document whose picks the title bar shows: the one the frame on
   * screen was built for, else the one whose tab holds the workspace now; null
   * for none.
   */
  private get picksDocument(): string | null {
    return this.life ? this.life.document : this.workspace.document;
  }

  /**
   * Opened, or opened again: a frame that is up is told the new arguments;
   * else one is built. A frame is built anew too when the workspace is now held
   * open by another document, or by none: a frame reads and writes only the
   * document it was built for.
   */
  onShow(args?: unknown): void {
    this.showArgs = FramedWorkspace.plain(args);
    if (this.life && this.life.document === this.workspace.document) {
      // Before its hello the frame is told nothing: its init carries these.
      this.tell('show', { args: this.showArgs });
      return;
    }
    this.load();
  }

  /** A closed workspace has no frame: the package's code stops with it, and so does a print it opened. */
  onHide(): void {
    this.picksMenu.close();
    this.printing?.abort();
    this.takeDown();
    this.leftNotice.classList.add('hidden');
    this.stalledNotice.classList.add('hidden');
    this.errors.clear();
  }

  onLayout(layout: WorkspaceLayout): void {
    this.layout = { stacked: layout.stacked === true, maximized: layout.maximized === true };
    this.tell('layout', this.layout);
  }

  onStateRestored(): void {
    this.tell('state', { state: this.values(this.workspace.state) });
  }

  /**
   * A render. The frame's session values are those of the model file on
   * screen: when the render brought another file's, the frame is told them.
   * A workspace that may read the scene keeps the render, cut down, and tells
   * the frame.
   */
  onSceneRendered(render: WorkspaceSceneRender | undefined): void {
    const life = this.life;
    if (life && life.token !== null) {
      const sessionValues = this.values(this.workspace.session);
      const told = JSON.stringify(sessionValues);
      if (told !== life.sessionTold) {
        life.sessionTold = told;
        this.tell('session', { sessionValues });
      }
    }
    if (!this.sends('scene')) {
      return;
    }
    this.scene = this.sceneOf(render);
    this.tell('scene', this.scene);
  }

  onActiveRow(row: SceneObjectRender | null): void {
    if (!this.sends('active-row')) {
      return;
    }
    const id = FramedWorkspace.text(row?.id);
    if (this.scene) {
      this.scene = { ...this.scene, activeRow: id };
    }
    this.tell('active-row', id === null ? null : { id });
  }

  /** What is under the pointer in the model: told when it changes, not at every move. */
  onModelHover(shapeId: string | null, sub: SubSelection | null): void {
    const life = this.life;
    if (!life || !this.sends('hover')) {
      return;
    }
    const data = { shapeId: FramedWorkspace.text(shapeId), sub: FramedWorkspace.subOf(sub) };
    const hover = JSON.stringify(data);
    if (hover !== life.hover) {
      life.hover = hover;
      this.tell('hover', data);
    }
  }

  dispose(): void {
    this.printing?.abort();
    this.takeDown();
    this.stopPicks();
    this.picksMenu.dispose();
  }

  /**
   * Files of the package's own folder `scope` changed on disk (`paths` from
   * that folder): the frame is told `files-changed`, but for the files this
   * workspace's frames wrote or removed in the last
   * {@link OWN_WRITE_MS}, whose change is their own write's echo. Nothing when
   * every path is such an echo, for a workspace not granted `files`, and while
   * no frame is up.
   */
  filesChanged(scope: string, paths: readonly string[]): void {
    if (!this.sends('files-changed') || !(FRAME_FILE_SCOPES as readonly string[]).includes(scope)) {
      return;
    }
    const now = Date.now();
    for (const [key, at] of this.ownWrites) {
      if (now - at > FramedWorkspace.OWN_WRITE_MS) {
        this.ownWrites.delete(key);
      }
    }
    const others = paths.filter(path => typeof path === 'string' && !this.ownWrites.has(`${scope}:${path}`));
    if (others.length > 0) {
      this.tell('files-changed', { scope, paths: others });
    }
  }

  /**
   * The page loads again, as the Reload button does, when the workspace is
   * open: its author changed it (a file under the project's `ui/`). A
   * closed workspace has no frame, and builds a new one when it opens.
   */
  reload(): void {
    if (this.workspace.isOpen) {
      this.load();
    }
  }

  /** A new frame on the workspace's page, in place of the one there and of any notice. */
  private load(): void {
    this.takeDown();
    this.leftNotice.classList.add('hidden');
    this.stalledNotice.classList.add('hidden');
    this.errors.clear();
    if (!this.workspace.isOpen) {
      return;
    }
    this.stage.classList.remove('hidden');
    const life: FrameLife = {
      frame: null!, document: this.workspace.document, token: null, pending: 0, windowStart: 0, windowCount: 0,
      queries: new AbortController(), pick: null, picks: 0, lit: false, sessionTold: '', hover: null, stopSelection: null,
      picker: null, models: new Map(), modelCount: 0, picksTold: '[]',
    };
    life.frame = new SandboxedFrame(this.stage, {
      url: this.deps.url,
      title: this.workspace.spec.title,
      className: 'flex-1 w-full min-h-0 border-0 bg-base-100',
      handlers: {
        onError: message => this.errors.add(message),
        onHello: api => this.greet(life, api),
        onRequest: request => this.answer(life, request),
      },
      onHanded: () => this.awaitHello(life),
      onLeft: () => this.left(),
    });
    this.life = life;
    // The title bar shows the picks of the document this frame is for.
    this.picksMenu.sync();
    if (!life.frame.waits) {
      this.awaitHello(life);
    }
    this.stopTheme = this.themes.observe(theme => this.tell('theme', FramedWorkspace.themeOf(theme)));
    if (this.sends('selection')) {
      life.stopSelection = this.workspace.selection.subscribe(selection => this.tell('selection', FramedWorkspace.selectionOf(selection)));
    }
  }

  /** The frame has its page, which has so long to say hello. */
  private awaitHello(life: FrameLife): void {
    this.helloTimer = setTimeout(() => this.stalled(life), FRAME_HELLO_TIMEOUT_MS);
  }

  /** The frame out of the page, and everything that waited on it or watched for it stopped. */
  private takeDown(): void {
    if (this.helloTimer !== null) {
      clearTimeout(this.helloTimer);
      this.helloTimer = null;
    }
    this.stopTheme?.();
    this.stopTheme = null;
    const life = this.life;
    this.life = null;
    if (life) {
      life.frame.dispose();
      // What the frame held of the model goes with it: its pick, its light, the listening, the queries it waited on.
      FramedWorkspace.endPick(life);
      life.stopSelection?.();
      life.stopSelection = null;
      life.queries.abort();
      if (life.lit) {
        life.lit = false;
        this.workspace.model.highlight([]);
      }
      // And the picker it opened closes. What it picked stays the workspace's, for its next frame on this document (WP 5.12).
      const picker = life.picker;
      life.picker = null;
      picker?.cancel();
      // And the models it built: each released, a build that still waits dropped; an outcome that comes later is told nobody.
      const models = [...life.models.values()];
      life.models.clear();
      for (const held of models) {
        this.workspace.models.release(held.build);
      }
      this.picksMenu.sync();
    }
    this.stage.classList.add('hidden');
    // How the buttons looked was the page's doing (command.set): the next page starts with them as declared, a hidden one hidden.
    for (const id of this.commandIds) {
      const command = this.workspace.command(id);
      command.setPressed(false);
      command.setHidden(this.hiddenIds.has(id));
    }
  }

  /** The document was replaced: the frame comes down, and a notice offers the workspace's page again. */
  private left(): void {
    this.takeDown();
    this.leftNotice.classList.remove('hidden');
  }

  /** No `hello` in time: a page the route refused, or a client that failed. */
  private stalled(life: FrameLife): void {
    if (life !== this.life || life.token !== null) {
      return;
    }
    this.takeDown();
    this.stalledNotice.classList.remove('hidden');
  }

  /**
   * The frame's `hello`. The first is answered with `init`, under a new
   * token. A second is another document in the frame, which must not be
   * handed anything: the frame is taken down.
   *
   * A client that says a newer workspace API than {@link FRAME_API_VERSION} is
   * answered all the same, and logged: the client is the server's own, put
   * in the page by the route, so only a page and an engine of different
   * builds (a stale cache) can disagree, and the frame's own requests are
   * still checked one by one.
   */
  private greet(life: FrameLife, api: number): void {
    if (life !== this.life) {
      return;
    }
    if (life.token !== null) {
      this.left();
      return;
    }
    if (api > FRAME_API_VERSION) {
      console.warn(`FluidCAD: the workspace ${this.workspace.spec.id} says workspace API ${api}, newer than this page's ${FRAME_API_VERSION}: `
        + 'the page and the engine are of different builds; reloading the page may help.');
    }
    if (this.helloTimer !== null) {
      clearTimeout(this.helloTimer);
      this.helloTimer = null;
    }
    life.token = crypto.randomUUID();
    const sessionValues = this.values(this.workspace.session);
    life.sessionTold = JSON.stringify(sessionValues);
    // What it may use from here: it asks with parts.picked, and is told a change.
    life.picksTold = JSON.stringify(this.framePicks(life));
    const init: FrameInit = {
      type: 'init',
      api: FRAME_API_VERSION,
      token: life.token,
      workspace: { id: this.workspace.spec.id, title: this.workspace.spec.title },
      permissions: WORKSPACE_PERMISSIONS.filter(permission => this.permissions.has(permission)),
      theme: FramedWorkspace.themeOf(this.themes.read()),
      layout: this.layout,
      state: this.values(this.workspace.state),
      sessionValues,
      show: { args: this.showArgs },
    };
    if (this.sends('scene')) {
      init.scene = FramedWorkspace.plain(this.scene, FRAME_MAX_OUT_BYTES) as FrameScene | null;
    }
    life.frame.post(init);
  }

  /**
   * One request, through the gate. Without this frame's token it is dropped
   * with no answer. Past that it gets exactly one response: a refusal from
   * the gate, or what the method's handler answers.
   */
  private answer(life: FrameLife, request: FrameRequest): void {
    if (life !== this.life || life.token === null || request.token !== life.token) {
      return;
    }
    const { id, method } = request;
    const refuse = (code: FrameErrorCode, message: string) => {
      life.frame.post({ type: 'response', id, ok: false, error: { code, message } });
    };

    const now = performance.now();
    if (now - life.windowStart >= 1000) {
      life.windowStart = now;
      life.windowCount = 0;
    }
    life.windowCount += 1;
    if (life.windowCount > FRAME_MAX_REQUESTS_PER_SECOND) {
      refuse('busy', 'Too many requests in a second.');
      return;
    }
    if (!Object.hasOwn(FRAME_METHODS, method)) {
      refuse('unknown-method', `There is no method "${method}".`);
      return;
    }
    const needs = FRAME_METHODS[method].permission;
    const lacks = needs !== null && !this.permissions.has(needs);
    const denied = () => refuse('denied', `${method} needs the permission "${needs}", which this workspace does not declare.`);
    // The one exception to the table (FRAME_HANDLE_METHODS, where it says
    // why): a call about a model the frame built is let past the row's
    // permission, and its handler checks the handle against the frame's.
    const byHandle = lacks && FramedWorkspace.namesModel(method, request.params);
    if (lacks && !byHandle) {
      denied();
      return;
    }
    if (life.pending >= FRAME_MAX_PENDING) {
      refuse('busy', `More than ${FRAME_MAX_PENDING} requests are waiting for an answer.`);
      return;
    }
    const maxBytes = FRAME_METHODS[method].maxBytes ?? FRAME_MAX_MESSAGE_BYTES;
    const params = FrameJson.read(request.params, maxBytes);
    if (params === null) {
      refuse('bad-params', `${method}: "params" must be plain JSON of at most ${maxBytes} bytes.`);
      return;
    }
    // What the handler reads must still name a model: else it is a call about the screen, which the row denies.
    if (byHandle && !FramedWorkspace.namesModel(method, params.value)) {
      denied();
      return;
    }
    if (!Object.hasOwn(FramedWorkspace.HANDLERS, method)) {
      refuse('unknown-method', `${method} is not available in this FluidCAD.`);
      return;
    }

    life.pending += 1;
    const done = (answer: FrameAnswer) => {
      life.pending -= 1;
      // The answer leaves as plain JSON, copied: nothing of the page's own goes with it.
      const result = FrameJson.read(answer?.result, FRAME_MAX_OUT_BYTES);
      const sent = result !== null && life.frame.post({ type: 'response', id, ok: true, result: result.value });
      if (!sent && life.frame.live) {
        // A result that cannot cross: the request still gets its one answer.
        refuse('failed', `${method}: the answer could not be sent.`);
      }
      answer?.after?.();
    };
    const fail = (err: unknown) => {
      life.pending -= 1;
      if (err instanceof FrameRefusal) {
        refuse(err.code, err.message);
        return;
      }
      console.error(`FluidCAD: the workspace "${this.workspace.spec.id}" could not answer ${method}.`, err);
      refuse('failed', `${method} failed.`);
    };
    let answer: FrameAnswer | Promise<FrameAnswer>;
    try {
      answer = FramedWorkspace.HANDLERS[method](this, params.value, life);
    } catch (err) {
      fail(err);
      return;
    }
    if (answer instanceof Promise) {
      answer.then(done, fail);
    } else {
      done(answer);
    }
  }

  /**
   * Whether a call of `method` with `params` is about a model the frame
   * built, and so takes the exception of {@link FRAME_HANDLE_METHODS}: the
   * method is one of those, and its params an object that holds a `model`.
   * Asked of the params as they came (to refuse before reading them, as
   * the table does) and again of the plain copy the handler is handed.
   */
  private static namesModel(method: string, params: unknown): boolean {
    return FRAME_HANDLE_METHODS.includes(method) && FramedWorkspace.isRecord(params)
      && Object.hasOwn(params, 'model') && params.model !== undefined;
  }

  /**
   * Tell the frame something happened, if it may know: the event is a row
   * of {@link FRAME_EVENTS} whose permission the workspace holds. Nothing
   * before the frame's `hello`, and nothing once it is down.
   */
  private tell(name: string, data?: unknown): void {
    const life = this.life;
    if (!life || life.token === null || !this.sends(name)) {
      return;
    }
    if (data === undefined) {
      life.frame.post({ type: 'event', name });
      return;
    }
    // What is told leaves as plain JSON, copied; what is not, or is too long, is not told.
    const plain = FrameJson.read(data, FRAME_MAX_OUT_BYTES);
    if (plain !== null) {
      life.frame.post({ type: 'event', name, data: plain.value });
    }
  }

  /**
   * Whether this workspace's frame may be told event `name`: a row of
   * {@link FRAME_EVENTS} whose permission the workspace holds. Also what says
   * whether the workspace gathers what the event would carry at all.
   */
  private sends(name: string): boolean {
    if (!Object.hasOwn(FRAME_EVENTS, name)) {
      return false;
    }
    const needs = FRAME_EVENTS[name].permission;
    return needs === null || this.permissions.has(needs);
  }

  /**
   * A render as a frame is told it: where the file is in the project, the
   * scene's kind and facts, and of each row its id, type, name and parent.
   * Nothing else of a row is read: not its object, not its shapes, not a
   * mesh. A scene with no part rows (an assembly) is told with its kind,
   * facts and file and no rows; null when there is no scene at all. The
   * file is the render's, else the one the page says is on screen: an
   * assembly comes with no render to name it. `init` carries what this made
   * of the last render, so the frame is told the same either way.
   */
  private sceneOf(render: WorkspaceSceneRender | undefined): FrameScene | null {
    const kind = this.deps.sceneKind();
    if (!render && kind === null) {
      return null;
    }
    const facts = this.deps.sceneFacts();
    const file = render && typeof render.filePath === 'string' ? render.filePath : this.deps.sceneFile();
    return {
      filePath: typeof file === 'string' ? this.pathOf(file) : null,
      kind: kind === 'part' || kind === 'assembly' ? kind : null,
      facts: Array.isArray(facts) ? facts.filter(fact => typeof fact === 'string') : null,
      complete: render ? render.complete === true : true,
      activeRow: FramedWorkspace.text(render?.activeRow?.id),
      rows: (render?.rows ?? []).map(row => ({
        id: FramedWorkspace.text(row.id),
        type: FramedWorkspace.text(row.type),
        name: FramedWorkspace.text(row.name),
        parentId: FramedWorkspace.text(row.parentId),
      })),
    };
  }

  /** A file's path from the project's root, as the page says it; null when the page gives none, or one that is not relative. */
  private pathOf(absPath: string): string | null {
    const path = this.deps.relativePath(absPath);
    return FramedWorkspace.isRelative(path) ? path : null;
  }

  /** A path a frame may be told: a string that is not empty, does not start at a root or a drive, and does not climb. */
  private static isRelative(path: unknown): path is string {
    return typeof path === 'string' && path !== '' && !/^([/\\]|[A-Za-z]:)/.test(path) && !path.split(/[/\\]/).includes('..');
  }

  /**
   * What `model.parameters` answers: the page's parameters of the model on
   * screen made anew, field by field. Of a `param()`, its label (`name`),
   * the body that declares it, its value as the user sees it, its literal,
   * and how it is edited; never where it was written. The file on screen and
   * each params file as paths from the project's root.
   */
  private parametersOf(source: FramedWorkspaceParameters): Record<string, unknown> {
    const given = FramedWorkspace.isRecord(source) ? source : ({} as Partial<FramedWorkspaceParameters>);
    const configurations = FramedWorkspace.isRecord(given.configurations) ? given.configurations : null;
    const rows = FramedWorkspace.isRecord(configurations?.rows) ? configurations.rows : {};
    const names = Array.isArray(configurations?.names)
      ? configurations.names.filter((name): name is string => typeof name === 'string' && Object.hasOwn(rows, name))
      : [];
    const parameters = (Array.isArray(given.params) ? given.params : [])
      // A project parameter is the Parameters column's row, told under `globals`.
      .filter(param => FramedWorkspace.isRecord(param) && typeof param.label === 'string' && param.kind !== 'global')
      .map(param => ({
        name: param.label,
        body: FramedWorkspace.text(param.body),
        value: FramedWorkspace.paramValueOf(param.currentValue),
        default: FramedWorkspace.paramValueOf(param.defaultValue),
        type: String(param.controlType),
        ...FramedWorkspace.controlOf(param),
      }));
    return {
      file: typeof given.file === 'string' ? this.pathOf(given.file) : null,
      kind: given.kind === 'part' || given.kind === 'assembly' ? given.kind : null,
      unit: FramedWorkspace.text(given.unit),
      parameters,
      configuration: typeof configurations?.active === 'string' ? configurations.active : DEFAULT_CONFIGURATION,
      configurations: names.map(name => ({ name, values: FramedWorkspace.cellsOf(rows[name]) })),
      globals: FramedWorkspace.globalsOf(given.globals),
    };
  }

  /**
   * What `model.materials` answers of the table the page read: each
   * material made anew with its five fields, `{ id, name, density,
   * densityUnit, source }`, and nothing else; an entry without an id, a
   * name or a density is left out.
   */
  private static materialsOf(list: unknown): Record<string, unknown>[] {
    if (!Array.isArray(list)) {
      return [];
    }
    const materials: Record<string, unknown>[] = [];
    for (const entry of list) {
      if (!FramedWorkspace.isRecord(entry) || typeof entry.id !== 'string' || typeof entry.name !== 'string') {
        continue;
      }
      if (typeof entry.density !== 'number' || !Number.isFinite(entry.density)) {
        continue;
      }
      materials.push({
        id: entry.id,
        name: entry.name,
        density: entry.density,
        densityUnit: FramedWorkspace.text(entry.densityUnit),
        source: FramedWorkspace.text(entry.source),
      });
    }
    return materials;
  }

  /**
   * The project's parameters as `model.parameters` tells them: each export
   * of each params file, with its file from the project's root, its label
   * (`name`), the identifier an expression types (`identifier`), its value,
   * how it is edited, and whether it is an expression of others
   * (`derived`, its value null when the server could not work it out);
   * never its expression or where it sits. Null when the server listed
   * none.
   */
  private static globalsOf(snapshot: GlobalParamsSnapshot | null | undefined): Record<string, unknown> | null {
    if (!FramedWorkspace.isRecord(snapshot) || !Array.isArray(snapshot.files)) {
      return null;
    }
    const parameters: Record<string, unknown>[] = [];
    for (const file of snapshot.files) {
      const path = FramedWorkspace.isRecord(file) ? file.relPath : null;
      if (!FramedWorkspace.isRelative(path) || !Array.isArray(file.params)) {
        continue;
      }
      for (const param of file.params) {
        if (FramedWorkspace.isRecord(param) && typeof param.label === 'string' && typeof param.name === 'string') {
          parameters.push({
            file: path,
            name: param.label,
            identifier: param.name,
            value: FramedWorkspace.paramValueOf(param.value),
            type: String(param.controlType),
            derived: param.derived === true,
            ...FramedWorkspace.controlOf(param),
          });
        }
      }
    }
    return { unit: FramedWorkspace.text(snapshot.projectUnit), parameters };
  }

  /** What says how a parameter is edited, the fields it has of them: its bounds and step, its choices, whether it takes several, its words and its group. */
  private static controlOf(param: Partial<Record<'min' | 'max' | 'step' | 'options' | 'multi' | 'description' | 'group', unknown>>): Record<string, unknown> {
    const made: Record<string, unknown> = {};
    for (const key of ['min', 'max', 'step'] as const) {
      if (typeof param[key] === 'number' && Number.isFinite(param[key])) {
        made[key] = param[key];
      }
    }
    if (Array.isArray(param.options)) {
      made.options = param.options
        .filter(option => FramedWorkspace.isRecord(option))
        .map(option => ({ label: String(option.label), value: FramedWorkspace.paramValueOf(option.value) }));
    }
    if (typeof param.multi === 'boolean') {
      made.multi = param.multi;
    }
    for (const key of ['description', 'group'] as const) {
      if (typeof param[key] === 'string') {
        made[key] = param[key];
      }
    }
    return made;
  }

  /** A configuration row's cells, label to value, each made anew. */
  private static cellsOf(row: unknown): Record<string, unknown> {
    const cells: Record<string, unknown> = {};
    if (FramedWorkspace.isRecord(row)) {
      for (const [label, value] of Object.entries(row)) {
        if (label !== '__proto__') {
          cells[label] = FramedWorkspace.paramValueOf(value);
        }
      }
    }
    return cells;
  }

  /** A parameter's value as `param()` gives one: a string, a finite number, true or false, or a list of strings and numbers; anything else null. */
  private static paramValueOf(value: unknown): string | number | boolean | (string | number)[] | null {
    if (typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) {
      return value;
    }
    if (Array.isArray(value)) {
      return value.filter((item): item is string | number => typeof item === 'string' || (typeof item === 'number' && Number.isFinite(item)));
    }
    return null;
  }

  /**
   * How `method` draws its pictures, from the fields of {@link PICTURE_FIELDS}
   * in `fields`, checked: `width` and `height` whole pixels from
   * {@link FRAME_PICTURE_MIN_SIDE} to `maxSide`, `view` one of the bridge's
   * names (left out or null: the user's), `transparent` and `fitToModel`
   * true or false (default false). What the picture is about is none: the
   * caller reads it ({@link targetsOf}). Refused otherwise.
   */
  private static pictureOf(method: string, fields: Record<string, unknown>, maxSide: number): FramedWorkspacePicture {
    const { width, height, view, transparent, fitToModel } = fields;
    for (const side of [width, height]) {
      if (!Number.isSafeInteger(side) || (side as number) < FRAME_PICTURE_MIN_SIDE || (side as number) > maxSide) {
        throw new FrameRefusal('bad-params', `${method}: "width" and "height" are whole numbers of pixels, ${FRAME_PICTURE_MIN_SIDE} to ${maxSide}.`);
      }
    }
    if (view !== undefined && view !== null && !(FRAME_VIEW_NAMES as readonly unknown[]).includes(view)) {
      throw new FrameRefusal('bad-params',
        `${method}: "view" is one of ${FRAME_VIEW_NAMES.join(', ')}; left out, the picture looks the way the user does.`);
    }
    for (const flag of [transparent, fitToModel]) {
      if (flag !== undefined && typeof flag !== 'boolean') {
        throw new FrameRefusal('bad-params', `${method}: "transparent" and "fitToModel" are true or false.`);
      }
    }
    return {
      width: width as number,
      height: height as number,
      view: typeof view === 'string' ? view as FrameViewName : null,
      transparent: transparent === true,
      fitToModel: fitToModel === true,
      hide: [],
      focus: [],
      fitTo: null,
    };
  }

  /**
   * What a picture is about, from the fields of {@link TARGET_FIELDS} in
   * `fields`, checked as the agent's screenshot checks them
   * (`ScreenshotRequests`): `hide` and `focus` lists of 1 to
   * {@link FRAME_MAX_PICTURE_IDS} shape or instance ids, each a string of 1
   * to {@link FRAME_ID_MAX_CHARS} characters, never both; `fitTo`
   * `{ shapes, margin? }`, its shapes such a list and its margin from
   * {@link FRAME_FIT_MARGIN_MIN} to {@link FRAME_FIT_MARGIN_MAX}. Left out or
   * null, each is none. `label` starts every refusal (`bad-params`).
   */
  private static targetsOf(label: string, fields: Record<string, unknown>): FramedWorkspacePictureTargets {
    const { hide, focus, fitTo } = fields;
    const given = (value: unknown) => value !== undefined && value !== null;
    if (given(hide) && given(focus)) {
      throw new FrameRefusal('bad-params', `${label}: "hide" and "focus" are exclusive: hide leaves shapes out of the picture, focus draws everything else faint.`);
    }
    const targets: FramedWorkspacePictureTargets = { hide: [], focus: [], fitTo: null };
    for (const [name, value] of [['hide', hide], ['focus', focus]] as const) {
      if (given(value)) {
        targets[name] = FramedWorkspace.idsOf(label, name, value);
      }
    }
    if (given(fitTo)) {
      if (!FramedWorkspace.isRecord(fitTo)) {
        throw new FrameRefusal('bad-params', `${label}: "fitTo" is { shapes, margin? }: the shape or instance ids to frame.`);
      }
      const { shapes, margin } = FramedWorkspace.record(fitTo, ['shapes', 'margin']);
      const ids = FramedWorkspace.idsOf(label, 'fitTo.shapes', shapes);
      if (given(margin) && (typeof margin !== 'number' || !(margin >= FRAME_FIT_MARGIN_MIN && margin <= FRAME_FIT_MARGIN_MAX))) {
        throw new FrameRefusal('bad-params',
          `${label}: "fitTo.margin" is a number from ${FRAME_FIT_MARGIN_MIN} to ${FRAME_FIT_MARGIN_MAX}: 1 frames the shapes flush with the picture's edge.`);
      }
      targets.fitTo = { shapes: ids, margin: typeof margin === 'number' ? margin : null };
    }
    return targets;
  }

  /** A list of shape or instance ids a picture names under `name`, made anew; refused (`bad-params`) for anything else. */
  private static idsOf(label: string, name: string, value: unknown): string[] {
    if (!Array.isArray(value) || value.length < 1 || value.length > FRAME_MAX_PICTURE_IDS || !value.every(id => FramedWorkspace.isId(id))) {
      throw new FrameRefusal('bad-params',
        `${label}: "${name}" is a list of 1 to ${FRAME_MAX_PICTURE_IDS} shape or instance ids, each a string of 1 to ${FRAME_ID_MAX_CHARS} characters.`);
    }
    return [...value] as string[];
  }

  /**
   * The `shots` of `model.screenshots`, checked: a list of at most
   * {@link FRAME_MAX_PICTURES}, each `{ key, hide?, focus?, fitTo? }`, its
   * key a string of 1 to {@link FRAME_KEY_MAX_CHARS} characters and the
   * rest as {@link targetsOf} reads them. Refused (`bad-params`) whole for
   * any shot that does not read: nothing is drawn.
   */
  private static shotsOf(shots: unknown): FrameShot[] {
    if (!Array.isArray(shots) || shots.length > FRAME_MAX_PICTURES) {
      throw new FrameRefusal('bad-params', `model.screenshots: "shots" is a list of at most ${FRAME_MAX_PICTURES} { key, hide?, focus?, fitTo? }.`);
    }
    return shots.map((shot, at) => {
      const { key, ...fields } = FramedWorkspace.record(shot, ['key', ...TARGET_FIELDS]);
      if (typeof key !== 'string' || key === '' || key.length > FRAME_KEY_MAX_CHARS) {
        throw new FrameRefusal('bad-params',
          `model.screenshots: shots[${at}]: "key" is a string of 1 to ${FRAME_KEY_MAX_CHARS} characters, the page's name for its picture.`);
      }
      return { key, ...FramedWorkspace.targetsOf(`model.screenshots: shots[${at}]`, fields) };
    });
  }

  /**
   * A picture the page drew, as `method` may hand it to the frame: a PNG
   * data URL. Refused (`failed`) for anything else: for null with
   * `nothing`, the page's reason for drawing none.
   */
  private static pngOf(method: string, png: unknown, nothing: string): string {
    if (png === null) {
      throw new FrameRefusal('failed', `${method}: ${nothing}`);
    }
    if (typeof png !== 'string' || !png.startsWith(PNG_DATA_URL)) {
      throw new FrameRefusal('failed', `${method}: the picture could not be drawn.`);
    }
    return png;
  }

  /**
   * What `model.screenshot` answers with a picture the page drew: `{ png }`
   * for a PNG data URL short enough to send. Refused for anything else, and
   * for null with `nothing`.
   */
  private static pictureAnswer(png: unknown, nothing: string): FrameAnswer {
    const url = FramedWorkspace.pngOf('model.screenshot', png, nothing);
    // Base64 is one byte a character: the answer's length as JSON is the URL's and its few characters around it.
    if (url.length + ANSWER_PNG_OVERHEAD > FRAME_MAX_OUT_BYTES) {
      throw new FrameRefusal('failed', `model.screenshot: the picture is longer than ${FRAME_MAX_OUT_BYTES} bytes; ask for a smaller one.`);
    }
    return { result: { png: url } };
  }

  /**
   * The pictures of `shots`, as `model.screenshots` answers them, in their
   * order: each drawn with `draw` once the one before it is written out,
   * `{ key, png }`, or `{ key, error }` with the sentence for one that could
   * not be drawn (`nothing` when the page drew none, the answer grown past
   * {@link FRAME_MAX_OUT_BYTES}), the shots after it drawn all the same.
   * Refused once the frame is gone: it draws no more.
   */
  private async drawShots(
    life: FrameLife,
    shots: readonly FrameShot[],
    draw: (targets: FramedWorkspacePictureTargets) => Promise<string | null>,
    nothing: string,
  ): Promise<FrameShotPicture[]> {
    const pictures: FrameShotPicture[] = [];
    let length = ANSWER_PICTURES_OVERHEAD;
    for (const { key, ...targets } of shots) {
      if (life !== this.life) {
        throw new FrameRefusal('failed', 'model.screenshots: the workspace closed before the pictures were drawn.');
      }
      // What an entry adds to the answer as JSON besides its picture: its key, the field names, a comma.
      const around = JSON.stringify({ key, png: '' }).length + 1;
      let picture: FrameShotPicture;
      try {
        const png = FramedWorkspace.pngOf('model.screenshots', await draw(targets), nothing);
        if (length + around + png.length > FRAME_MAX_OUT_BYTES) {
          throw new FrameRefusal('failed', `model.screenshots: the pictures are longer than ${FRAME_MAX_OUT_BYTES} bytes together; ask for fewer or smaller ones.`);
        }
        picture = { key, png };
      } catch (err) {
        picture = { key, error: FramedWorkspace.reasonOf(err, 'model.screenshots: the picture could not be drawn.') };
      }
      length += 'png' in picture ? around + picture.png.length : JSON.stringify(picture).length + 1;
      pictures.push(picture);
    }
    return pictures;
  }

  /**
   * The model the frame holds under the number `model`, for `method`.
   * Refused (`bad-params`) for anything else: a number the frame was never
   * answered, one it released, another frame's, not a number at all. This
   * is the check {@link FRAME_HANDLE_METHODS} stands for.
   */
  private heldModel(life: FrameLife, model: unknown, method: string): FrameModel {
    const held = Number.isSafeInteger(model) ? life.models.get(model as number) : undefined;
    if (!held) {
      throw new FrameRefusal('bad-params', `${method}: "model" is not a model this workspace holds: a number model.build answered it, not released since.`);
    }
    return held;
  }

  /**
   * The gate of `model.build`, by the model it names. None: the model on
   * screen, which needs `scene:read`. `{ path, exportName }`: a pick this
   * frame holds of exactly that file and export, built from what the host
   * kept of it — its absolute path, the version the user picked — never
   * from the path the frame sent; it needs no permission. Anything else is
   * refused: a shape that is not that (`bad-params`), a model the user did
   * not pick for this workspace (`denied`, whatever the workspace was granted:
   * `scene:read` is about the screen).
   */
  private modelTargetOf(life: FrameLife, model: unknown): FrameModelTarget {
    if (model === undefined) {
      if (!this.permissions.has('scene:read')) {
        throw new FrameRefusal('denied', 'model.build: the model on screen needs the permission "scene:read", which this workspace does not declare. '
          + 'A model the user picked for the workspace needs none: name it as parts.pick answered it.');
      }
      return { model: null, file: null };
    }
    if (!FramedWorkspace.isRecord(model)) {
      throw new FrameRefusal('bad-params', 'model.build: "model" is { path, exportName } of a pick, as parts.pick answered it; left out, the model on screen.');
    }
    const { path, exportName } = FramedWorkspace.record(model, ['path', 'exportName']);
    if (typeof path !== 'string' || path === '' || (exportName !== undefined && (typeof exportName !== 'string' || exportName === ''))) {
      throw new FrameRefusal('bad-params', 'model.build: "model" is { path, exportName } of a pick, as parts.pick answered it; left out, the model on screen.');
    }
    // A pick is always of one export: a file named alone was never picked.
    const pick = typeof exportName === 'string' ? this.picks.find(this.workspace.spec.id, life.document, path, exportName) : null;
    if (!pick) {
      throw new FrameRefusal('denied', 'model.build: that model was not chosen for this workspace in the part picker.');
    }
    return { model: { path: pick.absPath, exportName: pick.exportName }, file: FramedWorkspace.pickOf(pick)?.path ?? null };
  }

  /**
   * What a `model.build` builds the model with, checked here before any
   * request leaves the page: `params` an object of at most
   * {@link FRAME_MAX_MODEL_PARAMS} values, each named by a label (or a
   * `ParamKey` id) of 1 to {@link FRAME_MODEL_NAME_MAX_CHARS} characters and
   * a string, a finite number, true or false, or a list of strings and
   * numbers; `configuration` a row's name; `queries` at most
   * {@link FRAME_MAX_MODEL_QUERIES} of `{ provider, args? }`, each `args` at
   * most {@link FRAME_MAX_ARGS_BYTES} bytes. Each made anew; refused
   * (`bad-params`) otherwise.
   */
  private static buildValuesOf(values: unknown, configuration: unknown, queries: unknown): Omit<WorkspaceModelRequest, 'model'> {
    const request: Omit<WorkspaceModelRequest, 'model'> = {};
    if (values !== undefined) {
      if (!FramedWorkspace.isRecord(values) || Object.keys(values).length > FRAME_MAX_MODEL_PARAMS) {
        throw new FrameRefusal('bad-params', `model.build: "params" is an object of at most ${FRAME_MAX_MODEL_PARAMS} values, by parameter label.`);
      }
      const given: Record<string, ModelParamValue> = {};
      for (const [name, value] of Object.entries(values)) {
        const made = FramedWorkspace.paramValueOf(value);
        const whole = made !== null && (!Array.isArray(value) || (made as unknown[]).length === value.length);
        if (name === '' || name.length > FRAME_MODEL_NAME_MAX_CHARS || !whole) {
          throw new FrameRefusal('bad-params', `model.build: each of "params" is named by a label of 1 to ${FRAME_MODEL_NAME_MAX_CHARS} characters, `
            + 'and is a string, a finite number, true or false, or a list of strings and numbers.');
        }
        given[name] = made;
      }
      request.params = given;
    }
    if (configuration !== undefined) {
      if (typeof configuration !== 'string' || configuration === '' || configuration.length > FRAME_MODEL_NAME_MAX_CHARS) {
        throw new FrameRefusal('bad-params', 'model.build: "configuration" is the name of a row of the model\'s configurations() table, or "Default".');
      }
      request.configuration = configuration;
    }
    if (queries !== undefined) {
      if (!Array.isArray(queries) || queries.length > FRAME_MAX_MODEL_QUERIES) {
        throw new FrameRefusal('bad-params', `model.build: "queries" is a list of at most ${FRAME_MAX_MODEL_QUERIES} { provider, args? }.`);
      }
      request.queries = queries.map((query): ModelBuildQuery => {
        const { provider, args } = FramedWorkspace.record(query, ['provider', 'args']);
        if (!FramedWorkspace.isId(provider)) {
          throw new FrameRefusal('bad-params', `model.build: each query's "provider" is a string of 1 to ${FRAME_ID_MAX_CHARS} characters.`);
        }
        if (args !== undefined && FrameJson.size(args, FRAME_MAX_ARGS_BYTES) < 0) {
          throw new FrameRefusal('bad-params', `model.build: each query's "args" is at most ${FRAME_MAX_ARGS_BYTES} bytes.`);
        }
        return args === undefined ? { provider } : { provider, args };
      });
    }
    return request;
  }

  /**
   * Build `target` with `request` for the frame of `life`, through the
   * page's model builds ({@link WorkspaceContext.models}, the host naming the
   * model on screen and the base each starts from): its number, the frame's
   * handle, answered at once. The outcome is told as `model-built` when it
   * comes, a file it was built from changing as `model-changed`; neither
   * once the frame released the handle or is gone.
   */
  private buildModel(life: FrameLife, target: FrameModelTarget, request: Omit<WorkspaceModelRequest, 'model'>): number {
    life.modelCount += 1;
    const number = life.modelCount;
    const holds = (build: ModelBuild) => life === this.life && life.models.get(number)?.build === build;
    let build: ModelBuild | null = null;
    build = this.workspace.models.build({ ...(target.model ? { model: target.model } : {}), ...request }, {
      onChanged: (changed) => {
        if (holds(changed)) {
          this.tell('model-changed', { model: number });
        }
      },
    });
    const held = build;
    // The model on screen is the file the host named, which the frame may be told from the project's root.
    life.models.set(number, { build: held, file: target.model ? target.file : this.pathOf(held.request.file) });
    void held.built.then((outcome) => {
      if (holds(held)) {
        this.tell('model-built', FramedWorkspace.builtOf(number, outcome));
      }
    });
    return number;
  }

  /**
   * The picture of a model the frame holds, as `model.screenshot` answers
   * it: drawn off screen from the build's meshes (the page builds it again
   * if the server let it go), from the named view or {@link MODEL_PICTURE_VIEW},
   * framed on the whole model, or on `fitTo`'s shapes, with its background
   * left out (the flags are taken and change nothing: an off-screen model
   * has no view of the user's to keep). `hide`, `focus` and `fitTo` name
   * the build's own shape and instance ids. Refused when the model has
   * nothing to draw.
   */
  private modelPicture(life: FrameLife, held: FrameModel, picture: FramedWorkspacePicture): Promise<FrameAnswer> {
    return this.drawModel(life, held, picture, picture).then(
      png => FramedWorkspace.pictureAnswer(png, NOTHING_TO_DRAW_BUILT),
      (err) => {
        throw err instanceof FrameRefusal ? err : new FrameRefusal('failed', FramedWorkspace.reasonOf(err, 'model.screenshot: the picture could not be drawn.'));
      },
    );
  }

  /**
   * The pictures of a model the frame holds, as `model.screenshots` answers
   * them: each shot drawn as {@link modelPicture} draws one, one after the
   * other, a shot that cannot be drawn carrying its sentence
   * ({@link drawShots}).
   */
  private modelPictures(life: FrameLife, held: FrameModel, picture: FramedWorkspacePicture, shots: readonly FrameShot[]): Promise<FrameAnswer> {
    return this.drawShots(life, shots, targets => this.drawModel(life, held, picture, targets), NOTHING_TO_DRAW_BUILT)
      .then(pictures => ({ result: { pictures } }));
  }

  /** A picture of a model the frame holds, drawn as `picture` says and about `targets`; null when there is nothing to draw. */
  private drawModel(life: FrameLife, held: FrameModel, picture: FramedWorkspacePicture, targets: FramedWorkspacePictureTargets): Promise<string | null> {
    const fitTo = targets.fitTo ? { shapes: targets.fitTo.shapes, ...(targets.fitTo.margin !== null ? { margin: targets.fitTo.margin } : {}) } : null;
    return this.workspace.models.picture(held.build, {
      width: picture.width,
      height: picture.height,
      view: picture.view ?? MODEL_PICTURE_VIEW,
      hide: targets.hide,
      focus: targets.focus,
      fitTo,
    }, life.queries.signal);
  }

  /**
   * The parameters of a model the frame holds, as `model.parameters`
   * answers them, in the shape it answers for the model on screen: each
   * `param()` with the value the build ran with, the rows and the one it
   * ran with, its unit; `file` the frame's path of the model; `globals`
   * null (a build does not report the project's parameters as the
   * Parameters column lists them). Refused for a model that did not build.
   */
  private async modelParameters(held: FrameModel): Promise<Record<string, unknown>> {
    let source: ModelBuildParameters | null;
    try {
      source = await this.workspace.models.parameters(held.build);
    } catch (err) {
      throw new FrameRefusal('failed', FramedWorkspace.reasonOf(err, 'model.parameters: the parameters could not be read.'));
    }
    const outcome = held.build.outcome;
    if (!source || !outcome || (outcome.state !== 'rendered' && outcome.state !== 'build-error')) {
      throw new FrameRefusal('failed', 'model.parameters: that model did not build: it has no parameters to read.');
    }
    const told = this.parametersOf({
      file: null,
      kind: outcome.kind,
      unit: source.unit,
      params: source.params as unknown as FramedWorkspaceParameters['params'],
      configurations: source.configurations as unknown as FramedWorkspaceParameters['configurations'],
      globals: null,
    });
    return { ...told, file: held.file };
  }

  /**
   * A model's outcome as `model-built` tells it (`docs/offscreen-models-plan.md`
   * 3.1), made anew field by field: the number and the state; of a model
   * that built, its kind, unit, facts, whether it ran whole, the row it ran
   * with, the values nothing declared, its bounds, solids, time and each
   * failed feature's row and message, cut; of one that did not, its
   * message, cut. Nothing else of the page's outcome: not its file, its
   * export, its parameters, rows or ids, nor whether it was reused.
   */
  private static builtOf(model: number, outcome: ModelBuildOutcome): Record<string, unknown> {
    const cut = (text: unknown) => String(text ?? '').slice(0, FRAME_MESSAGE_MAX_CHARS);
    const number = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
    const texts = (list: unknown) => (Array.isArray(list) ? list.filter((item): item is string => typeof item === 'string') : null);
    if (outcome?.state === 'rendered' || outcome?.state === 'build-error') {
      return {
        model,
        state: outcome.state,
        kind: outcome.kind === 'part' || outcome.kind === 'assembly' ? outcome.kind : null,
        unit: FramedWorkspace.text(outcome.unit),
        facts: texts(outcome.facts),
        complete: outcome.complete === true,
        configuration: typeof outcome.configuration === 'string' ? outcome.configuration : DEFAULT_CONFIGURATION,
        unusedParams: texts(outcome.unusedParams) ?? [],
        bounds: FramedWorkspace.boundsOf(outcome.bounds),
        solidCount: number(outcome.solidCount),
        durationMs: number(outcome.durationMs),
        errors: (Array.isArray(outcome.errors) ? outcome.errors : []).slice(0, FRAME_MAX_MODEL_ERRORS)
          .map(error => ({ row: cut(error?.row), message: cut(error?.message) })),
      };
    }
    if (outcome?.state === 'compile-error' || outcome?.state === 'refused') {
      const message = typeof outcome.message === 'string' && outcome.message !== '' ? outcome.message : 'The model could not be built.';
      return { model, state: outcome.state, message: cut(message) };
    }
    return { model, state: 'cancelled' };
  }

  /** A build's bounds as a frame is told them: `{ min, max }`, each three finite numbers; null for anything else. */
  private static boundsOf(bounds: unknown): { min: number[]; max: number[] } | null {
    const corner = (value: unknown) => (Array.isArray(value) && value.length === 3 && value.every(n => typeof n === 'number' && Number.isFinite(n))
      ? [...value] as number[]
      : null);
    if (!FramedWorkspace.isRecord(bounds)) {
      return null;
    }
    const min = corner(bounds.min);
    const max = corner(bounds.max);
    return min && max ? { min, max } : null;
  }

  /** Whether the frame has the focus: it is the page's active element, as a click into it makes it. */
  private hasFocus(life: FrameLife): boolean {
    const element = life.frame.element;
    return element.isConnected && element.ownerDocument.activeElement === element;
  }

  /**
   * Open the part picker for the frame of `life`, under the workspace's title.
   * Answers what the frame is to be told it picked, null when the user
   * cancelled or the frame is gone; what is answered is granted to the
   * workspace first. Rejects (`busy`) when the workspace would hold more picks
   * than it may ({@link WorkspacePicks.MAX}): nothing is granted.
   */
  private pickParts(life: FrameLife, options: PartsPickOptions): Promise<FramePick[] | null> {
    const session = this.deps.parts!.pick({ ...options, workspace: this.workspace.spec.title });
    life.picker = session;
    return session.result.then(
      picks => this.grant(life, session, picks),
      () => this.grant(life, session, null),
    );
  }

  /**
   * The picker of `session` closed with `picks`: those a frame may be told,
   * kept as the workspace's grant for the frame's document while the frame is
   * the one on screen. The frame is not told of its own grant
   * (`picks-changed`): it is answered. Refused whole (`busy`) past the
   * workspace's limit, with a sentence that says to remove some first.
   */
  private grant(life: FrameLife, session: PartPickSession, picks: readonly PartPick[] | null): FramePick[] | null {
    if (life.picker === session) {
      life.picker = null;
    }
    if (life !== this.life || !Array.isArray(picks)) {
      return null;
    }
    const told: FramePick[] = [];
    const kept: PartPick[] = [];
    for (const pick of picks) {
      const one = FramedWorkspace.pickOf(pick);
      if (one) {
        told.push(one);
        kept.push(pick);
      }
    }
    if (told.length === 0) {
      return null;
    }
    if (!this.picks.grant(this.workspace.spec.id, life.document, kept, life)) {
      throw new FrameRefusal('busy', `parts.pick: ${this.workspace.spec.title} can use at most ${WorkspacePicks.MAX} parts here, `
        + 'and these would take it past that: remove some first (parts.forget, or the list in the workspace\'s title bar), then pick again.');
    }
    life.picksTold = JSON.stringify(this.framePicks(life));
    return told;
  }

  /** What the frame of `life` may use now, as it is told it: the workspace's picks for its document, each made anew ({@link pickOf}). */
  private framePicks(life: FrameLife): FramePick[] {
    return this.picks.list(this.workspace.spec.id, life.document)
      .map(pick => FramedWorkspace.pickOf(pick))
      .filter((pick): pick is FramePick => pick !== null);
  }

  /**
   * The picks changed, by `origin`: the title bar shows them as they are,
   * and the frame on screen is told `picks-changed` when what it may use
   * is not what it knows — unless it made the change itself (its own
   * `parts.pick`, `parts-picked` or `parts.forget`, which it was answered).
   */
  private picksChanged(origin: unknown): void {
    this.picksMenu.sync();
    const life = this.life;
    if (!life || life.token === null || origin === life) {
      return;
    }
    const picked = this.framePicks(life);
    const told = JSON.stringify(picked);
    if (told !== life.picksTold) {
      life.picksTold = told;
      this.tell('picks-changed', { picked });
    }
  }

  /**
   * A title bar button declared with `pick` was pressed: the picker opens
   * for the frame on screen, and the frame is told what the user chose. A
   * press before the frame's hello, with a picker up, or with no picker
   * lent, does nothing; a cancel tells nothing. A choice past the workspace's
   * limit is told nobody: the list of what the workspace holds opens, saying
   * to remove some first.
   */
  private pickFromButton(button: string, options: PartsPickOptions): void {
    const life = this.life;
    const parts = this.deps.parts;
    if (!life || life.token === null || !parts || life.picker !== null || parts.picking()) {
      return;
    }
    void this.pickParts(life, options).then(
      (picked) => {
        if (picked !== null && life === this.life) {
          this.tell('parts-picked', { button, picked });
        }
      },
      () => {
        if (life === this.life) {
          this.picksMenu.open(FramedWorkspace.fullNote(this.workspace.spec.title));
        }
      },
    );
  }

  /** What the title bar's list says when the user chose more than the workspace may hold. */
  static fullNote(title: string): string {
    return `${title} can use at most ${WorkspacePicks.MAX} parts here. Remove some, then choose again.`;
  }

  /**
   * The document a frame's `document.read` or `document.write` reaches: the
   * file whose tab opened the workspace when the frame was built, while that
   * tab still holds it. Refused for a frame no document opened, and for a
   * page that lends no way to reach one.
   */
  private documentOf(life: FrameLife, method: string): { file: string; documents: FramedWorkspaceDocuments } {
    const documents = this.deps.documents;
    if (!documents || life.document === null) {
      throw new FrameRefusal('failed', `${method}: this workspace was not opened on a document.`);
    }
    if (life.document !== this.workspace.document) {
      throw new FrameRefusal('failed', `${method}: the document this workspace was opened on is no longer open.`);
    }
    return { file: life.document, documents };
  }

  /**
   * The folder of the model on screen, from the project's root with a
   * trailing slash (`shop/`), where `documents.create` makes a document;
   * empty, the project's root, with no model or one outside the project.
   */
  private sceneFolder(): string {
    const file = this.deps.sceneFile();
    const path = file === null ? null : this.deps.relativePath(file);
    const slash = path?.lastIndexOf('/') ?? -1;
    return path && slash > 0 ? path.slice(0, slash + 1) : '';
  }

  /**
   * Whether `name` may name a new document, its kind's suffix put after it:
   * a base name, no folder, nothing a file system refuses (`/ \ : * ? " < > |`,
   * control characters), not hidden, and not ending in what Windows drops.
   */
  private static isDocumentName(name: unknown): name is string {
    return typeof name === 'string' && name.length > 0 && name.length <= FRAME_DOCUMENT_NAME_MAX_CHARS
      && !DOCUMENT_NAME_REFUSED.test(name) && !name.startsWith('.') && !/[. ]$/.test(name) && name.trim() !== '';
  }

  /** The folders of the workspace's own package, as the page lends them; refused when it lends none. */
  private dataOf(method: string): FramedWorkspacePackageData {
    if (!this.deps.data) {
      throw new FrameRefusal('failed', `${method}: this workspace cannot keep files here.`);
    }
    return this.deps.data;
  }

  /**
   * Run `work` once every write and removal of the same file asked before
   * it is done, whether those failed or not; the file is noted as this
   * workspace's own write when it is asked and again when it is done, so its
   * echo is not told ({@link filesChanged}).
   */
  private queueFile(scope: FrameFileScope, path: string, work: () => Promise<void>): Promise<void> {
    const key = `${scope}:${path}`;
    this.ownWrites.set(key, Date.now());
    const done = (this.fileQueues.get(key) ?? Promise.resolve()).then(work).finally(() => {
      this.ownWrites.set(key, Date.now());
    });
    const tail = done.catch(() => undefined);
    this.fileQueues.set(key, tail);
    void tail.then(() => {
      if (this.fileQueues.get(key) === tail) {
        this.fileQueues.delete(key);
      }
    });
    return done;
  }

  /** Settles once every write and removal asked so far of the files whose `scope:path` `match` takes is done. */
  private async filesSettled(match: (key: string) => boolean): Promise<void> {
    await Promise.all([...this.fileQueues].filter(([key]) => match(key)).map(([, tail]) => tail));
  }

  /** A `files.*` method's `scope`: one of the package's two folders; refused otherwise. */
  private static scopeOf(method: string, scope: unknown): FrameFileScope {
    if (typeof scope !== 'string' || !(FRAME_FILE_SCOPES as readonly string[]).includes(scope)) {
      throw new FrameRefusal('bad-params', `${method}: "scope" is "project" or "user".`);
    }
    return scope as FrameFileScope;
  }

  /**
   * The file a `files.*` method names: its scope, and its path from the
   * package's folder, a string of 1 to {@link FRAME_FILE_PATH_MAX_CHARS}
   * characters. The store holds the path to its rules, and says which it
   * breaks.
   */
  private static fileOf(method: string, record: Record<string, unknown>): { at: FrameFileScope; path: string } {
    const at = FramedWorkspace.scopeOf(method, record.scope);
    const { path } = record;
    if (typeof path !== 'string' || path === '' || path.length > FRAME_FILE_PATH_MAX_CHARS) {
      throw new FrameRefusal('bad-params', `${method}: "path" is a file's path from the package's folder, 1 to ${FRAME_FILE_PATH_MAX_CHARS} characters.`);
    }
    return { at, path };
  }

  /**
   * What `files.write` puts in the file: `text` or `base64`, exactly one,
   * at most {@link FRAME_MAX_FILE_BYTES} as bytes. Refused otherwise.
   */
  private static fileContentOf(record: Record<string, unknown>): { text: string } | { base64: string } {
    const { text, base64 } = record;
    if ((text === undefined) === (base64 === undefined)) {
      throw new FrameRefusal('bad-params', 'files.write: give the file\'s whole content as "text" or as "base64", and only one of them.');
    }
    if (text !== undefined) {
      if (typeof text !== 'string') {
        throw new FrameRefusal('bad-params', 'files.write: "text" is a string.');
      }
      if (new TextEncoder().encode(text).length > FRAME_MAX_FILE_BYTES) {
        throw new FrameRefusal('bad-params', `files.write: a file is at most ${FRAME_MAX_FILE_BYTES} bytes; "text" is more as UTF-8.`);
      }
      return { text };
    }
    if (typeof base64 !== 'string' || base64.length % 4 !== 0 || !BASE64.test(base64)) {
      throw new FrameRefusal('bad-params', 'files.write: "base64" is the file\'s bytes in base64.');
    }
    const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
    if ((base64.length / 4) * 3 - padding > FRAME_MAX_FILE_BYTES) {
      throw new FrameRefusal('bad-params', `files.write: a file is at most ${FRAME_MAX_FILE_BYTES} bytes; "base64" holds more.`);
    }
    return { base64 };
  }

  /**
   * A refusal of the package data store as the frame is told it: params the
   * store refused (`bad-path`, `bad-request`) are `bad-params`, anything
   * else `failed`; with the store's sentence, else `fallback`.
   */
  private static fileRefusal(err: unknown, fallback: string): FrameRefusal {
    if (err instanceof FrameRefusal) {
      return err;
    }
    const code = (err as { code?: unknown } | null)?.code;
    return new FrameRefusal(code === 'bad-path' || code === 'bad-request' ? 'bad-params' : 'failed', FramedWorkspace.reasonOf(err, fallback));
  }

  /** What went wrong, as a sentence for the frame: the error's own, else `fallback`. */
  private static reasonOf(err: unknown, fallback: string): string {
    const reason = err instanceof Error && err.message !== '' ? err.message : fallback;
    return reason.slice(0, FRAME_MESSAGE_MAX_CHARS);
  }

  /**
   * The params of `files.save` as the file to hand the user: its bytes in a
   * blob of the type `mime` names (UTF-8 text by default for `text`, bytes
   * for `base64`), its name ({@link fileNameOf}) and the dialog's file types
   * ({@link filtersOf}). Refused: neither or both of `text` and `base64`,
   * base64 that does not read, more than {@link FRAME_MAX_SAVE_BYTES}, a
   * type that is not one.
   */
  private static savedFileOf(params: unknown): { blob: Blob; name: string; filters: DesktopFileFilter[] } {
    const { name, mime, text, base64, filters } = FramedWorkspace.record(params, ['name', 'mime', 'text', 'base64', 'filters']);
    const fileName = FramedWorkspace.fileNameOf(name);
    if (mime !== undefined && (typeof mime !== 'string' || !MEDIA_TYPE.test(mime))) {
      throw new FrameRefusal('bad-params', 'files.save: "mime" is a media type, such as "text/csv".');
    }
    if ((text === undefined) === (base64 === undefined)) {
      throw new FrameRefusal('bad-params', 'files.save: the file is "text" or "base64", one of the two.');
    }
    let bytes: Uint8Array<ArrayBuffer>;
    if (text !== undefined) {
      if (typeof text !== 'string') {
        throw new FrameRefusal('bad-params', 'files.save: "text" is the file\'s text, a string.');
      }
      bytes = new TextEncoder().encode(text);
    } else {
      bytes = FramedWorkspace.bytesOf(base64);
    }
    if (bytes.length > FRAME_MAX_SAVE_BYTES) {
      throw new FrameRefusal('bad-params', `files.save: a file is at most ${FRAME_MAX_SAVE_BYTES} bytes.`);
    }
    const type = typeof mime === 'string' ? mime : text !== undefined ? 'text/plain;charset=utf-8' : 'application/octet-stream';
    return { blob: new Blob([bytes], { type }), name: fileName, filters: FramedWorkspace.filtersOf(filters) };
  }

  /** The bytes `files.save`'s `base64` holds; refused when it is not base64 (a `data:` URL is not) or holds more than a file may. */
  private static bytesOf(base64: unknown): Uint8Array<ArrayBuffer> {
    const refused = () => new FrameRefusal('bad-params', 'files.save: "base64" is the file\'s bytes in base64, without a "data:" prefix.');
    if (typeof base64 !== 'string') {
      throw refused();
    }
    // Four characters for every three bytes: a longer text holds more than a file may, and is not decoded.
    if (base64.length > Math.ceil(FRAME_MAX_SAVE_BYTES / 3) * 4) {
      throw new FrameRefusal('bad-params', `files.save: a file is at most ${FRAME_MAX_SAVE_BYTES} bytes.`);
    }
    let binary: string;
    try {
      binary = atob(base64);
    } catch {
      throw refused();
    }
    const bytes = new Uint8Array(binary.length);
    for (let at = 0; at < binary.length; at++) {
      bytes[at] = binary.charCodeAt(at);
    }
    return bytes;
  }

  /**
   * The name `files.save` offers, as a base name every system takes: what
   * follows the last `/` or `\`, without control characters or half a
   * surrogate pair, each character Windows refuses in a name (`<>:"|?*`)
   * made `_`, without white space at its ends or dots at its end; cut to
   * {@link FRAME_FILE_NAME_MAX_CHARS} characters, its extension kept.
   * Refused when nothing is left.
   */
  private static fileNameOf(name: unknown): string {
    if (typeof name !== 'string') {
      throw new FrameRefusal('bad-params', 'files.save: "name" is the file\'s name, a string.');
    }
    const base = name.split(/[/\\]/).pop()!
      .replace(/[\u0000-\u001f\u007f-\u009f]/g, '')
      .replace(LONE_SURROGATE, '')
      .replace(/[<>:"|?*]/g, '_')
      .replace(/^\s+|[\s.]+$/g, '');
    if (base === '') {
      throw new FrameRefusal('bad-params', 'files.save: "name" leaves no file name once its folders and the characters a name cannot hold are taken out.');
    }
    if (Array.from(base).length <= FRAME_FILE_NAME_MAX_CHARS) {
      return base;
    }
    const dot = base.lastIndexOf('.');
    const extension = dot > 0 && base.length - dot <= KEPT_EXTENSION_MAX_CHARS ? base.slice(dot) : '';
    const stem = Array.from(extension === '' ? base : base.slice(0, dot));
    return stem.slice(0, FRAME_FILE_NAME_MAX_CHARS - extension.length).join('').replace(/[\s.]+$/, '') + extension;
  }

  /**
   * The file types `files.save` offers in the Save dialog: at most
   * {@link FRAME_MAX_FILE_FILTERS}, each `{ name, extensions }`, its name on
   * one line and its extensions without their dot (`csv`), or `*` for any
   * file. None when left out.
   */
  private static filtersOf(filters: unknown): DesktopFileFilter[] {
    if (filters === undefined) {
      return [];
    }
    if (!Array.isArray(filters) || filters.length > FRAME_MAX_FILE_FILTERS) {
      throw new FrameRefusal('bad-params', `files.save: "filters" is a list of at most ${FRAME_MAX_FILE_FILTERS} file types.`);
    }
    return filters.map((filter) => {
      const { name, extensions } = FramedWorkspace.record(filter, ['name', 'extensions']);
      const label = typeof name === 'string' ? FramedWorkspace.oneLine(name).slice(0, FILE_FILTER_NAME_MAX_CHARS) : '';
      if (label === '' || !Array.isArray(extensions) || extensions.length === 0 || extensions.length > FILE_FILTER_MAX_EXTENSIONS
        || !extensions.every(extension => typeof extension === 'string' && FILE_EXTENSION.test(extension))) {
        throw new FrameRefusal('bad-params', `files.save: a file type is { name, extensions }: a name, and 1 to ${FILE_FILTER_MAX_EXTENSIONS} extensions without their dot, such as "csv", or "*" for any file.`);
      }
      return { name: label, extensions: [...extensions] as string[] };
    });
  }

  /**
   * The params of `page.print` as a request: `html` the whole document, at
   * most {@link FRAME_MAX_PRINT_BYTES} as UTF-8; `title` a line, cut to
   * {@link FRAME_PRINT_TITLE_MAX_CHARS} characters, null when empty or left
   * out; `pdf` true or false, default false.
   */
  private static printOf(params: unknown): PrintRequest {
    const { html, title, pdf } = FramedWorkspace.record(params, ['html', 'title', 'pdf']);
    if (typeof html !== 'string' || html.trim() === '') {
      throw new FrameRefusal('bad-params', 'page.print: "html" is the document to print, a string that is not empty.');
    }
    if (new TextEncoder().encode(html).length > FRAME_MAX_PRINT_BYTES) {
      throw new FrameRefusal('bad-params', `page.print: "html" is at most ${FRAME_MAX_PRINT_BYTES} bytes as UTF-8.`);
    }
    if (title !== undefined && title !== null && typeof title !== 'string') {
      throw new FrameRefusal('bad-params', 'page.print: "title" is a line of text.');
    }
    if (pdf !== undefined && typeof pdf !== 'boolean') {
      throw new FrameRefusal('bad-params', 'page.print: "pdf" is true or false.');
    }
    const line = typeof title === 'string' ? FramedWorkspace.oneLine(title).slice(0, FRAME_PRINT_TITLE_MAX_CHARS) : '';
    return { html, title: line === '' ? null : line, pdf: pdf === true };
  }

  /**
   * The params of `parts.pick` as options: `kinds` a list of `part` and
   * `assembly` (default both), `multiple` and `quantities` true or false
   * (default false), `hint` a line of text, cut. No params is every
   * default. Refused otherwise.
   */
  private static pickOptions(params: unknown): PartsPickOptions {
    const { kinds, multiple, quantities, hint } = FramedWorkspace.record(params === null ? {} : params, ['kinds', 'multiple', 'quantities', 'hint']);
    if (kinds !== undefined && (!Array.isArray(kinds) || kinds.length === 0 || !kinds.every(kind => kind === 'part' || kind === 'assembly'))) {
      throw new FrameRefusal('bad-params', 'parts.pick: "kinds" is a list of "part" and "assembly", not empty.');
    }
    for (const flag of [multiple, quantities]) {
      if (flag !== undefined && typeof flag !== 'boolean') {
        throw new FrameRefusal('bad-params', 'parts.pick: "multiple" and "quantities" are true or false.');
      }
    }
    if (hint !== undefined && typeof hint !== 'string') {
      throw new FrameRefusal('bad-params', 'parts.pick: "hint" is the line the picker shows, a string.');
    }
    return {
      kinds: kinds === undefined ? [...PICK_KINDS] : PICK_KINDS.filter(kind => (kinds as unknown[]).includes(kind)),
      multiple: multiple === true,
      quantities: quantities === true,
      hint: FramedWorkspace.hintOf(hint),
    };
  }

  /**
   * A title bar button's `pick`, as the manifest declares it, read
   * leniently: what it holds of `kinds` (both when nothing), `multiple`,
   * `quantities` and `hint`; null for one that is not an object.
   */
  static buttonPickOf(raw: unknown): PartsPickOptions | null {
    if (!FramedWorkspace.isRecord(raw)) {
      return null;
    }
    const kinds = Array.isArray(raw.kinds) ? PICK_KINDS.filter(kind => (raw.kinds as unknown[]).includes(kind)) : [];
    return {
      kinds: kinds.length > 0 ? kinds : [...PICK_KINDS],
      multiple: raw.multiple === true,
      quantities: raw.quantities === true,
      hint: FramedWorkspace.hintOf(raw.hint),
    };
  }

  /** A picker's hint on one line, cut to its limit; null for none. */
  private static hintOf(hint: unknown): string | null {
    const text = typeof hint === 'string' ? FramedWorkspace.oneLine(hint).slice(0, FRAME_HINT_MAX_CHARS) : '';
    return text === '' ? null : text;
  }

  /**
   * A pick as its frame is told it, made anew of its fields: never its
   * absolute path or its package. Null for one whose path is not relative,
   * climbs, or is not a path at all.
   */
  private static pickOf(pick: PartPick): FramePick | null {
    const { path, exportName, kind, name, quantity } = pick ?? ({} as PartPick);
    if (!FramedWorkspace.isRelative(path) || typeof exportName !== 'string' || exportName === '' || (kind !== 'part' && kind !== 'assembly')) {
      return null;
    }
    const told: FramePick = { path, exportName, kind, name: typeof name === 'string' && name !== '' ? name : exportName };
    if (Number.isSafeInteger(quantity) && (quantity as number) > 0) {
      told.quantity = quantity;
    }
    return told;
  }

  /** What `parts.describe` answers: the pick as its frame knows it, and the description, made anew field by field. */
  private static descriptionOf(pick: PartPick, description: PartDescription): Record<string, unknown> {
    const told = FramedWorkspace.pickOf(pick)!;
    const text = (value: unknown) => (typeof value === 'string' ? value : null);
    const number = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);
    const parameters = (Array.isArray(description?.parameters) ? description.parameters : []).map((parameter) => {
      const made: Record<string, unknown> = { name: String(parameter.name), value: parameter.value ?? null, type: String(parameter.type) };
      for (const key of ['min', 'max', 'step'] as const) {
        if (number(parameter[key]) !== undefined) {
          made[key] = parameter[key];
        }
      }
      if (Array.isArray(parameter.options)) {
        made.options = parameter.options.map(option => ({ label: String(option.label), value: option.value }));
      }
      if (typeof parameter.description === 'string') {
        made.description = parameter.description;
      }
      if (typeof parameter.group === 'string') {
        made.group = parameter.group;
      }
      return made;
    });
    const configurations = (Array.isArray(description?.configurations) ? description.configurations : []).map(row => ({
      name: String(row.name),
      values: FramedWorkspace.isRecord(row.values) ? { ...row.values } : {},
    }));
    const thumbnail = text(description?.thumbnail);
    return {
      path: told.path,
      exportName: told.exportName,
      kind: told.kind,
      name: told.name,
      package: pick.package ? { name: String(pick.package.name), version: String(pick.package.version) } : null,
      unit: text(description?.unit),
      parameters,
      configurations,
      thumbnail: thumbnail !== null && thumbnail.startsWith('data:image/png;base64,') ? thumbnail : null,
    };
  }

  /** End the pick the frame holds, if it holds one. The frame is not told: it asked, or it is gone. */
  private static endPick(life: FrameLife): void {
    const pick = life.pick;
    life.pick = null;
    pick?.session.end();
  }

  /**
   * The entries of a `model.highlight`, each made anew of the fields
   * {@link LiveHighlightEntry} has; refused when it is anything else. A
   * face or an edge by its index; a whole solid (`kind: 'solid'`) with no
   * index, which the viewport draws as every face of that shape. Counted
   * as one entry each, before a solid is drawn as its faces.
   */
  private static highlights(entries: unknown): LiveHighlightEntry[] {
    if (!Array.isArray(entries) || entries.length > FRAME_MAX_HIGHLIGHTS) {
      throw new FrameRefusal('bad-params', `model.highlight: "entries" is a list of at most ${FRAME_MAX_HIGHLIGHTS}.`);
    }
    return entries.map((entry) => {
      const record = FramedWorkspace.record(entry, HIGHLIGHT_FIELDS);
      const { shapeId, kind, index, instanceId, color, dim } = record;
      const solid = kind === 'solid' && !Object.hasOwn(record, 'index');
      const entity = (kind === 'face' || kind === 'edge') && Number.isSafeInteger(index) && (index as number) >= 0;
      if (!FramedWorkspace.isId(shapeId) || (!solid && !entity)) {
        throw new FrameRefusal('bad-params', 'model.highlight: an entry is { shapeId, kind: "face" or "edge", index }, the index a whole number from 0, '
          + 'or { shapeId, kind: "solid" } with no index, the whole shape.');
      }
      if (instanceId !== undefined && !FramedWorkspace.isId(instanceId)) {
        throw new FrameRefusal('bad-params', 'model.highlight: "instanceId" is a string that is not empty.');
      }
      if (color !== undefined && (typeof color !== 'string' || !HEX_COLOR.test(color))) {
        throw new FrameRefusal('bad-params', 'model.highlight: "color" is a hex colour, #rgb or #rrggbb.');
      }
      if (dim !== undefined && typeof dim !== 'boolean') {
        throw new FrameRefusal('bad-params', 'model.highlight: "dim" is true or false.');
      }
      const made: LiveHighlightEntry = solid ? { shapeId, kind: 'solid' } : { shapeId, kind: kind as 'face' | 'edge', index: index as number };
      if (typeof instanceId === 'string') {
        made.instanceId = instanceId;
      }
      if (typeof color === 'string') {
        made.color = color;
      }
      if (typeof dim === 'boolean') {
        made.dim = dim;
      }
      return made;
    });
  }

  /** The selection as a frame is told it: each entry made anew of its three fields. */
  private static selectionOf(selection: readonly WorkspaceSelection[]): WorkspaceSelection[] {
    const told: WorkspaceSelection[] = [];
    for (const entry of selection) {
      const sub = FramedWorkspace.subOf(entry.sub);
      if (typeof entry.shapeId === 'string' && sub && (sub.type === 'face' || sub.type === 'edge')) {
        told.push({ shapeId: entry.shapeId, sub: { type: sub.type, index: sub.index }, instanceId: FramedWorkspace.text(entry.instanceId) });
      }
    }
    return told;
  }

  /** What of a shape was hit, as a frame is told it: its type and index, nothing else it carries. */
  private static subOf(sub: SubSelection | null | undefined): { type: string; index: number } | null {
    if (!sub || typeof sub.type !== 'string' || !Number.isSafeInteger(sub.index)) {
      return null;
    }
    return { type: sub.type, index: sub.index };
  }

  /** A string as it is; anything else null. */
  private static text(value: unknown): string | null {
    return typeof value === 'string' ? value : null;
  }

  /** A string on one line: control characters and runs of white space are one space each, none at the ends. */
  private static oneLine(text: string): string {
    return text.replace(/[\u0000-\u001f\u007f-\u009f\s]+/g, ' ').trim();
  }

  /** A provider's, an output's or a shape's id: a string that is not empty and not long. */
  private static isId(value: unknown): value is string {
    return typeof value === 'string' && value !== '' && value.length <= FRAME_ID_MAX_CHARS;
  }

  /** What the frame kept through `state.set` or `session.set`: one object under {@link VALUES_KEY}, read as plain JSON; empty when there is none or it is not one. */
  private values(store: { get<T>(key: string, fallback: T): T }): Record<string, unknown> {
    const kept = FrameJson.read(store.get<unknown>(VALUES_KEY, null), FRAME_MAX_STATE_BYTES)?.value;
    return FramedWorkspace.isRecord(kept) ? kept : {};
  }

  /**
   * `values` with the `{ key, value }` of a `state.set` or `session.set`
   * request in it. Refused: a key that is not a short string, no value, and
   * a value that takes the whole past {@link FRAME_MAX_STATE_BYTES}.
   */
  private static withValue(method: string, values: Record<string, unknown>, params: unknown): Record<string, unknown> {
    const record = FramedWorkspace.record(params, ['key', 'value']);
    const { key } = record;
    if (typeof key !== 'string' || key === '' || key.length > FRAME_KEY_MAX_CHARS || key === '__proto__') {
      throw new FrameRefusal('bad-params', `${method}: "key" is a string of 1 to ${FRAME_KEY_MAX_CHARS} characters.`);
    }
    if (!Object.hasOwn(record, 'value')) {
      throw new FrameRefusal('bad-params', `${method}: "value" is missing; null clears a key.`);
    }
    const next = { ...values, [key]: record.value };
    if (FrameJson.size(next, FRAME_MAX_STATE_BYTES) < 0) {
      throw new FrameRefusal('bad-params', `${method}: the workspace would keep more than ${FRAME_MAX_STATE_BYTES} bytes.`);
    }
    return next;
  }

  /** `params` (or an entry of a list in it) as an object holding no key but `keys`; refused otherwise. */
  private static record(params: unknown, keys: readonly string[]): Record<string, unknown> {
    if (!FramedWorkspace.isRecord(params)) {
      throw new FrameRefusal('bad-params', 'An object was expected: "params", or an entry of a list in it.');
    }
    for (const key of Object.keys(params)) {
      if (!keys.includes(key)) {
        throw new FrameRefusal('bad-params', `A field this method does not read: "${key.slice(0, FRAME_KEY_MAX_CHARS)}".`);
      }
    }
    return params;
  }

  private static isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  /** A value as a frame may be handed it (what a workspace was opened with, the last render): plain JSON of at most `maxBytes`, or null. */
  private static plain(value: unknown, maxBytes = FRAME_MAX_MESSAGE_BYTES): unknown {
    return FrameJson.read(value, maxBytes)?.value ?? null;
  }

  /** A theme's three fields and nothing else, its variables as strings. */
  private static themeOf(theme: FrameTheme): FrameTheme {
    const vars: Record<string, string> = {};
    for (const [name, value] of Object.entries(theme.vars ?? {})) {
      if (name.startsWith('--') && typeof value === 'string') {
        vars[name] = value;
      }
    }
    return { name: String(theme.name), scheme: theme.scheme === 'light' ? 'light' : 'dark', vars };
  }
}
