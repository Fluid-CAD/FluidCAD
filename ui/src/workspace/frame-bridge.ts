/**
 * The page's side of the frame bridge (`docs/workspace-panels-plan.md`, 2.9
 * and 2.11): what a sandboxed frame and the page say to each other, and the
 * one door each message comes in by. Two kinds of frame use it:
 *
 * - The Page workspace (`html-view-workspace.ts`), whose frames run the bridge the
 *   server puts first in every HTML view (`server/src/html-view/bridge.js`).
 *   Such a page says `loaded` and `error`, and is told nothing.
 * - A package's workspace (`framed-workspace.ts`), whose frames also run the workspace
 *   client (`server/src/html-view/workspace-client.js`), which says `hello` and
 *   `request` and is told `init`, `response` and `event`.
 *
 * The two scripts send and read the shapes below: change them and this file
 * together. What a page's author is told of them is the client's types,
 * `server/src/html-view/workspace-client.d.ts` (`fluidcad/workspace`): a row
 * added to {@link FRAME_METHODS} or {@link FRAME_EVENTS} is a row of its
 * request map or its event map too, which a test holds.
 *
 * Every message, either way, is a plain object with `channel:
 * 'fluidcad-frame'` and `version: 1`, and a `type`.
 *
 * A frame says:
 *
 * ```
 * { type: 'loaded' }
 * { type: 'error', message: '<text>' }
 * { type: 'hello', api: 1 }
 * { type: 'request', id: 7, token: '<the init's>', method: 'state.set', params?: <json> }
 * ```
 *
 * The page says, to a frame that said `hello`:
 *
 * ```
 * { type: 'init', api: 1, token: '<random>', workspace: { id, title }, permissions: [],
 *   theme: { name, scheme, vars }, layout: { stacked, maximized }, state: {}, sessionValues: {}, show: { args },
 *   scene?: { filePath, kind, facts, complete, activeRow, rows: [{ id, type, name, parentId }] } | null }
 * { type: 'response', id: 7, ok: true, result: <json> }
 * { type: 'response', id: 7, ok: false, error: { code: 'bad-params', message: '<sentence>' } }
 * { type: 'event', name: 'theme', data?: <json> }
 * ```
 *
 * The methods a `request` may name are the rows of {@link FRAME_METHODS},
 * the events a frame may be told the rows of {@link FRAME_EVENTS}; each row
 * says the permission it needs. `init` carries `scene` only for a workspace
 * granted `scene:read`.
 *
 * What each method reads and answers, and what each event carries:
 *
 * ```
 * workspace.close      none → none
 * command.set      { id, pressed?, hidden? } → none
 * state.set        { key, value } → none
 * files.list       { scope, dir? } → { entries: [{ path, size, mtimeMs, dir }] }: a folder of the package's own
 * files.read       { scope, path, as?: 'text' | 'base64' } → { text } | { base64 }
 * files.write      { scope, path, text } | { scope, path, base64 } → none
 * files.delete     { scope, path } → none
 * files.url        { scope, path } → { url }: the file as a data: URL
 * session.set      { key, value } → none
 * outputs.open     { id, args?, input? } → none: the Export dialog on an output, input the data it writes from
 * files.save       { name, mime?, text | base64, filters?: [{ name, extensions }] }
 *                  → { result: 'saved' | 'downloaded' | 'cancelled' }: a file where the user chooses
 * clipboard.write  { text } → none
 * page.print       { html, title?, pdf? } → { result: 'printed' | 'cancelled' | 'saved' | 'closed' }: a document printed alone
 * data.query       { provider, args? } → the provider's answer, or null
 * selection.get    none → [{ shapeId, sub: { type, index }, instanceId }]
 * selection.clear  none → none
 * model.highlight  { entries: [{ shapeId, kind: 'face' | 'edge', index, instanceId?, color?, dim? }
 *                  | { shapeId, kind: 'solid', instanceId?, color?, dim? }] } → none
 * model.open       { path, exportName? } → none: the tab of a project file the user picked for the workspace
 * model.resetPose  { instances?: [instanceId] } → none: the assembly on screen back as it opens, what the user dragged undone
 * model.pick       { hint } → { pick: 3 }
 * model.endPick    { pick } → none
 * document.read    none → { text }: the file whose tab opened the workspace
 * document.write   { text } → none: that file's whole text, as the editor saves it
 * documents.create { id, name, text, open? } → { path }: a new document of one of the package's own kinds
 * parts.pick       { kinds?: ['part', 'assembly'], multiple?, quantities?, hint? }
 *                  → { picked: [{ path, exportName, kind, name, quantity? }] } | null (cancelled)
 * parts.describe   { path, exportName } → { path, exportName, kind, name, package, unit,
 *                  parameters: [{ name, value, type, min?, max?, step?, options?, description?, group? }],
 *                  configurations: [{ name, values }], thumbnail }: of a pick the frame was told
 * parts.picked     none → { picked: [{ path, exportName, kind, name, quantity? }] }: what the workspace may use now
 * parts.forget     { picks?: [{ path, exportName }] } → none: the workspace no longer uses those (left out, any)
 * model.screenshot { width, height, view?, transparent?, fitToModel?, hide?, focus?, fitTo?: { shapes, margin? }, model? }
 *                  → { png }: a picture of the model on screen, or of a model the frame built
 * model.screenshots { width, height, view?, transparent?, fitToModel?, shots: [{ key, hide?, focus?, fitTo? }], model? }
 *                  → { pictures: [{ key, png } | { key, error }] }: several pictures of the model on screen, or of a model
 *                  the frame built, in the order of `shots`
 * model.parameters { model? } | none → { file, kind, unit,
 *                  parameters: [{ name, body, value, default, type, min?, max?, step?, options?, multi?, description?, group? }],
 *                  configuration, configurations: [{ name, values }],
 *                  globals: { unit, parameters: [{ file, name, identifier, value, type, derived, min?, … }] } | null }
 * model.materials  none → { materials: [{ id, name, density, densityUnit, source }] }: the materials table
 * model.build      { model?: { path, exportName }, params?, configuration?, queries?: [{ provider, args? }] }
 *                  → { model: 3 }: a handle at once; the outcome comes as `model-built`
 * model.release    { model } → none
 * data.query       { provider, args?, model } → the answer about a model the frame built, or null
 *
 * show            { args }
 * layout          { stacked, maximized }
 * theme           { name, scheme, vars }
 * command         { id }
 * state           { state }
 * files-changed   { scope, paths }: files of the package's own folder changed, by anything but this workspace's own write
 * session         { sessionValues }: the model file on screen changed, and these are the workspace's values for it
 * scene           as `init`'s `scene`
 * active-row      { id } | null
 * selection       as `selection.get` answers
 * hover           { shapeId, sub: { type, index } | null }
 * pick            { pick, shapeId, sub: { type, index } | null }
 * pick-cancelled  { pick }
 * parts-picked    { button, picked }: a title bar button declared with `pick` opened the picker, and the user chose these
 * picks-changed   { picked }: what the workspace may use changed, not by the frame's own doing; as `parts.picked` answers
 * model-built     { model, state, … }: how a model the frame asked for was built (see below)
 * model-changed   { model }: a file that model was built from changed on disk
 * ```
 *
 * `files.save` hands the user a file the frame made: the desktop's Save
 * dialog (`saved`, or `cancelled`), a browser's download (`downloaded`,
 * the most a browser tells). `text` is saved as UTF-8, `base64` as the
 * bytes it holds; exactly one of them, at most
 * {@link FRAME_MAX_SAVE_BYTES} either way. `name` is what the dialog
 * offers, cut to a base name of at most {@link FRAME_FILE_NAME_MAX_CHARS}
 * characters: no folder, no control character, none a system refuses in
 * a name. `filters` are the dialog's file types, at most
 * {@link FRAME_MAX_FILE_FILTERS}, each extension without its dot (`*` for
 * any); a browser has none. A file that could not be written is `failed`.
 * `clipboard.write` puts at most {@link FRAME_MAX_CLIPBOARD_BYTES} of text
 * on the clipboard. Both act only while the workspace's frame has the focus
 * (the user clicked into it), as `parts.pick` does, and `files.save` one
 * file at a time for the workspace.
 *
 * `page.print` prints a document the frame hands over, at most
 * {@link FRAME_MAX_PRINT_BYTES}, alone and with its own `@page` rules: the
 * engine serves it as a page of its own (`/api/print-view`), where none of
 * its scripts runs, so everything in it is inline. `title` is its title when
 * it has none, cut to {@link FRAME_PRINT_TITLE_MAX_CHARS} characters. It is
 * answered when the dialog closes: on the desktop `printed` or `cancelled`,
 * or with `pdf` a PDF `saved` (or `cancelled`); in a browser, which cannot
 * tell, `closed` (`pdf` changes nothing there: its dialog offers Save as
 * PDF). As `files.save`, from a click only, one print at a time for the
 * workspace; a print that does not start, a dialog open too long, and the
 * workspace closing end it.
 *
 * The `files.*` methods (workspace-improvements-plan 3.1, WP D2) reach the
 * two folders of the workspace's own package and nothing else: `scope`
 * `project` is `<project>/data/@scope/name/`, committed with the project;
 * `user` is `data/@scope/name/` in the FluidCAD folder, shared by every
 * project on the machine. The frame never names a package: the page asks
 * for the one the workspace came with. Every path is from that folder, with
 * forward slashes, at most {@link FRAME_FILE_PATH_MAX_CHARS} characters, of
 * a data file's type (the server's rules, `PackageData.checkPath`, say
 * which; a path they refuse is `bad-params`, with their sentence). A file is
 * at most {@link FRAME_MAX_FILE_BYTES}; past a limit of the folder the
 * write is `failed`, with the sentence. `files.write` replaces the whole
 * file, as text (UTF-8) or as `base64`, and makes the folders it needs;
 * the writes and removals of one file are made one after the other, in the
 * order asked, and one asked while the frame lived is made even if the
 * workspace closes meanwhile. `files.list` lists what is directly in `dir`
 * (the folder itself by default), sorted; a folder that is not there yet
 * lists empty. `files.url` answers the file as a `data:` URL of its type,
 * which an `<img>` shows as it is. `files-changed` tells the paths of the
 * folder that changed on disk, by anything but this workspace's own writes
 * and removals of the last second: another window, a git pull, another
 * project in the `user` folder.
 *
 * `documents.create` (WP D3) makes a project file of one of the document
 * kinds the workspace's own package declares (`id`, the kind's plain id):
 * `<name><suffix>` in the folder of the model on screen (the project's root
 * with none), numbered before the suffix when the name is taken
 * (`bench-2.quote.json`), never over another file. `name` is a base name of
 * at most {@link FRAME_DOCUMENT_NAME_MAX_CHARS} characters; `text` at most
 * {@link FRAME_MAX_DOCUMENT_BYTES}, and JSON for a `.json` suffix. It answers
 * the file's path from the project's root; `open: true` then opens its tab,
 * which opens the kind's workspace on it.
 *
 * `parts.pick` opens the part picker (WP 5.10), and is answered when the
 * user closes it: what they chose, each export once in the order chosen,
 * its path from the project's root (`@scope/name/<module>` for a
 * package's part), with `quantity` when the workspace asked for counts; null
 * when they cancelled. It opens only while the workspace's frame has the focus
 * (the user clicked into it), one picker at a time for the whole page. What
 * a frame was told it picked is the workspace's grant: `parts.describe`
 * answers it (`thumbnail` a `data:image/png;base64,` URL, or null) and
 * refuses anything else.
 *
 * The grant outlives the frame (WP 5.12): the host keeps it for the workspace
 * and the document the workspace was opened on (none, for a workspace no document
 * opened), past the frame and the page, until the user removes it from the
 * workspace's title bar, where the host lists it, or the frame forgets it. A
 * later frame of the same workspace on the same document asks `parts.picked`
 * for what it may use; another workspace, or another document, holds none of
 * it. A workspace holds at most 256 picks for a document: a `parts.pick`
 * answer that would pass that is refused (`busy`), nothing granted, and
 * says to remove some first. `parts.forget` removes the picks named (a
 * pick not held is passed over), or every one without `picks`.
 * `picks-changed` tells the whole list when it changed by anything but the
 * frame's own `parts.pick`, `parts-picked` or `parts.forget`: the user
 * removed some in the title bar, a picked file was renamed (its pick is of
 * the new path) or deleted (its pick is gone), the workspace's document was
 * renamed or deleted. A package's pick is kept as it was picked, that
 * version; a build of it once that version is gone is refused.
 *
 * `model.screenshot` draws the model on screen as an agent's screenshot is
 * drawn (`take-screenshot`), off screen in a renderer of its own, and puts
 * the user's camera back exactly as it was: what the user sees does not
 * move. `width` and `height` are whole pixels, each
 * {@link FRAME_PICTURE_MIN_SIDE} to {@link FRAME_PICTURE_MAX_SIDE}. `view`
 * is one of {@link FRAME_VIEW_NAMES}, the model framed from that side; left
 * out, the picture looks the way the user does. `transparent` leaves the
 * background out; `fitToModel` frames the whole model from the user's side
 * (a named view always does). `png` is a `data:image/png;base64,` URL.
 *
 * `hide`, `focus` and `fitTo` say what a picture is about, by shape ids and
 * assembly instance ids: the ids a provider answers (a solid's `shape.id`,
 * an instance's `instanceId`), and the selection and `pick` tell. Each list
 * holds 1 to {@link FRAME_MAX_PICTURE_IDS} ids. `hide` leaves those out of
 * the picture; `focus` draws them as they are and everything else faint;
 * the two are exclusive. `fitTo` frames those shapes from the named view,
 * or from the user's side, `margin` the frame's size as a multiple of what
 * they cover ({@link FRAME_FIT_MARGIN_MIN}, flush, to
 * {@link FRAME_FIT_MARGIN_MAX}; 1.2 left out). With any of the three only
 * the model's bodies are drawn: no sketch, plane or axis. An id the model
 * does not hold draws nothing and fails nothing; a `fitTo` none of whose
 * shapes is in the model is refused (`failed`): there is nothing to frame.
 * The answer is a picture or that refusal, never a list of the ids the
 * model holds.
 *
 * `model.screenshots` draws up to {@link FRAME_MAX_PICTURES} pictures of
 * the model on screen, or of a model the frame built (`model`), in one
 * request: the size, the view and the flags are
 * the batch's, each side at most {@link FRAME_BATCH_PICTURE_MAX_SIDE}; each
 * of `shots` gives its own `hide`, `focus` and `fitTo`, and a `key` of the
 * page's (a string of 1 to {@link FRAME_KEY_MAX_CHARS} characters) its
 * picture is answered under. They are drawn one after the other, as single
 * pictures are, and answered once, in the order of `shots`: `{ key, png }`,
 * or `{ key, error }` for a shot that could not be drawn (nothing to frame,
 * the answer grown past {@link FRAME_MAX_OUT_BYTES}), the others drawn all
 * the same.
 *
 * `model.parameters` reads the parameters of the model on screen as its
 * last render told them: each `param()` of its parts or its assembly with
 * the value the user sees (the active configuration row's, and any value
 * set for the session), its literal (`default`), how it is edited (`type`)
 * and the part or assembly that declares it (`body`, the name given to
 * `part()` or `assembly()`); the rows of its `configurations()` table and
 * the one showing (`configuration`, `Default` for the literals); the unit
 * its lengths are in. Then the project's parameters (`*.params.js`), each
 * with its file from the project's root, in the project's unit; `globals`
 * is null when the server could not list them. With no model on screen,
 * `file` and `kind` are null and the model's lists empty. Nothing is
 * written.
 *
 * `model.materials` reads the materials table, what the Properties panel
 * picks from and `GET /api/materials` answers: FluidCAD's built-ins, the
 * project's `fluidcad.json` map and the user's own list in Settings
 * (`source` `builtin`, `project`, `global`), each with its density in the
 * unit it declares (`densityUnit`, one of `g/cm³`, `kg/m³`, `g/mm³`,
 * `lbs/in³`). The same table a provider reads as `context.materials`.
 *
 * `model.build` builds a model off screen (`docs/offscreen-models-plan.md`,
 * WP 5.11b.4) without changing anything the user sees: the scene, its
 * camera, the session's values and row, the files. With no `model`, the
 * model on screen, from what the user sees (the session's values and row),
 * with `params` and `configuration` on top; it needs `scene:read`. With
 * `model`, a part or an assembly the user picked for this workspace (`parts.pick`,
 * `parts-picked`), named by the `path` and `exportName` it was told,
 * built from its file's own values (nothing of any session) with `params`
 * and `configuration` on top; it needs no permission, and any model not
 * picked is denied. `params` are values by `param()` label (or `ParamKey`
 * id), each a string, a finite number, true or false, or a list of strings
 * and numbers, at most {@link FRAME_MAX_MODEL_PARAMS}; `configuration` a
 * row of the model's `configurations()` table, or `Default` for the
 * literals; `queries` at most {@link FRAME_MAX_MODEL_QUERIES} providers,
 * asked while the model is built so that asking them later costs nothing.
 * The answer comes at once: `model`, a number for the frame's life, its
 * handle. A frame holds at most {@link FRAME_MAX_MODELS} handles and at
 * most {@link FRAME_MAX_WAITING_MODELS} of its builds wait at a time; more
 * is `busy`. The page builds one model at a time for every workspace, each
 * behind the user's renders.
 *
 * The outcome is told as `model-built`, to that frame only: `model` and
 * `state` — `rendered`, `build-error` (it built, some features failed),
 * `compile-error` (the file did not run), `refused` (a row or an export it
 * does not have, a file no longer there, the page could not build it) or
 * `cancelled`. With `rendered` and `build-error`: `kind`, `unit`, `facts`,
 * `complete` (false when a `breakpoint()` stopped it), `configuration` (the
 * row it ran with), `unusedParams` (the `params` nothing declared),
 * `bounds` (`{ min, max }` or null), `solidCount`, `durationMs` and
 * `errors`, each failed feature's `{ row, message }`, at most
 * {@link FRAME_MAX_MODEL_ERRORS}, each cut to {@link FRAME_MESSAGE_MAX_CHARS}.
 * With `compile-error` and `refused`: `message`, cut, paths from the
 * project's root, no source text. Nothing else: never a path of the
 * page's, a build's id, or a mesh. A handle released before its outcome is
 * told nothing.
 *
 * A handle is asked as the model on screen is, with `model` added:
 * `model.screenshot` and `model.screenshots` (pictures drawn off screen
 * from the build, from the named `view`, `iso-ftr` when none is named,
 * framed on the whole model or on `fitTo`'s shapes, the background always
 * left out; `hide`, `focus` and `fitTo` name that build's own shape and
 * instance ids, the ones its providers answered), `model.parameters` (the
 * parameters and rows with the values the build ran with; `file` the path
 * the frame was told for a picked model, the file on screen's path for the
 * model on screen; `globals` null) and `data.query` (a query named in
 * `queries` costs nothing; any other builds the model again with it
 * added). These need no permission of their own: the handle is the grant
 * ({@link FRAME_HANDLE_METHODS}). A number the frame was not answered, or
 * released, is `bad-params`. `model.release` lets one go (a build still
 * waiting is dropped); releasing it again does nothing. Every handle goes
 * with the frame.
 *
 * `model-changed` says a file the model was built from changed on disk:
 * its own, or a project file it read (a helper it imports). The outcome
 * describes the files as they were; build again for the new.
 */

/** What a frame said, as the page reads it. */
export type FrameMessage =
  | { type: 'loaded' }
  | { type: 'error'; message: string }
  | { type: 'hello'; api: number }
  | { type: 'request'; id: number; token: string; method: string; params: unknown };

/** A frame's call, as {@link FrameBridgeHandlers.onRequest} is handed it. `params` is as it came: not yet checked. */
export type FrameRequest = { id: number; token: string; method: string; params: unknown };

/** The tag every bridge message carries, and the version of its shapes. */
export const FRAME_CHANNEL = 'fluidcad-frame';
export const FRAME_BRIDGE_VERSION = 1;
/** An error's text is cut to this many characters. */
export const FRAME_MESSAGE_MAX_CHARS = 1000;

/**
 * The version of what a workspace's page may rely on: the methods, the events
 * and what `init` carries. The engine's `WORKSPACE_API_VERSION`
 * (`lib/sdk/version.ts`, which the page does not import) under the name
 * the page knows it by: `fluidcad pack` writes that number into a
 * package's manifest, and the engine refuses the workspaces of a package
 * whose number is higher. `server/tests/workspace-api-version.test.ts` fails
 * when the two, or the frame's client's, differ.
 */
export const FRAME_API_VERSION = 1;
/** A frame that has not said `hello` this long after it was built did not start. */
export const FRAME_HELLO_TIMEOUT_MS = 5000;
/** Requests of one frame the page works on at a time; the next is answered `busy`. */
export const FRAME_MAX_PENDING = 32;
/** A request's `params` as JSON may be this long, in bytes; a longer one is answered `bad-params`. */
export const FRAME_MAX_MESSAGE_BYTES = 1024 * 1024;
/** Requests one frame may make in a second; the next is answered `busy`. */
export const FRAME_MAX_REQUESTS_PER_SECOND = 200;
/** A request's `method` and `token` are at most this long; a longer one is no request. */
export const FRAME_NAME_MAX_CHARS = 64;
/** How deep a request's `params` may nest. */
export const FRAME_MAX_DEPTH = 32;
/** All a workspace keeps through `state.set`, as JSON, may be this long in bytes; and the same through `session.set` for one model file. */
export const FRAME_MAX_STATE_BYTES = 256 * 1024;
/** A key of `state.set` and `session.set` is at most this long. */
export const FRAME_KEY_MAX_CHARS = 128;
/** A file a workspace keeps (`files.write`) is at most this long, in bytes: the store's own limit (`PackageData.FILE_BYTES`). */
export const FRAME_MAX_FILE_BYTES = 8 * 1024 * 1024;
/** A path of a `files.*` method, from the package's folder, is at most this long (`PackageData.PATH_LENGTH`). */
export const FRAME_FILE_PATH_MAX_CHARS = 200;
/** The package's two folders a `files.*` method names: the project's, and the person's in the FluidCAD folder. */
export const FRAME_FILE_SCOPES = Object.freeze(['project', 'user'] as const);
/** One of {@link FRAME_FILE_SCOPES}. */
export type FrameFileScope = typeof FRAME_FILE_SCOPES[number];

/** The `name` of `documents.create`, a base name the kind's suffix is put after, is at most this long. */
export const FRAME_DOCUMENT_NAME_MAX_CHARS = 100;

/** A provider's or an output's id is at most this long. */
export const FRAME_ID_MAX_CHARS = 128;
/** The `args` of `data.query` and `outputs.open` as JSON may be this long, in bytes: a query's go to the engine in an address. */
export const FRAME_MAX_ARGS_BYTES = 4096;
/** The `input` of `outputs.open`, the data an output that takes input writes from, as JSON may be this long, in bytes: what the export route takes (`OutputRequests.MAX_INPUT_BYTES`). */
export const FRAME_MAX_OUTPUT_INPUT_BYTES = 1024 * 1024;
/** The most a file `files.save` saves holds, in bytes: the text as UTF-8, or what the base64 decodes to. */
export const FRAME_MAX_SAVE_BYTES = 32 * 1024 * 1024;
/** The name `files.save` offers is cut to this many characters. */
export const FRAME_FILE_NAME_MAX_CHARS = 200;
/** The file types one `files.save` may offer in the Save dialog. */
export const FRAME_MAX_FILE_FILTERS = 8;
/** The text `clipboard.write` copies is at most this long, in UTF-8 bytes. */
export const FRAME_MAX_CLIPBOARD_BYTES = 1024 * 1024;
/** The document `page.print` prints is at most this long, in UTF-8 bytes: the print view route's cap (`PrintViews.MAX_HTML_BYTES`). */
export const FRAME_MAX_PRINT_BYTES = 4 * 1024 * 1024;
/** The title `page.print` gives a document is cut to this many characters: the print view route's cut. */
export const FRAME_PRINT_TITLE_MAX_CHARS = 200;
/**
 * Entries one `model.highlight` may hold: faces, edges and whole solids, a
 * solid counted once, before the viewport draws it as every face it has.
 */
export const FRAME_MAX_HIGHLIGHTS = 2000;
/** Instance ids one `model.resetPose` may name; left out, it puts every instance back. */
export const FRAME_MAX_RESET_INSTANCES = 2000;
/** A pick's hint is cut to this many characters. */
export const FRAME_HINT_MAX_CHARS = 200;
/** What the page says to a frame in one answer or one event may be this long as JSON, in bytes; a longer one is not sent. */
export const FRAME_MAX_OUT_BYTES = 32 * 1024 * 1024;
/**
 * The longest text `document.write` puts in a document, in UTF-8 bytes: the
 * most the editor's files route reads back (`MAX_READ_BYTES` in
 * `server/src/routes/files.ts`), so the editor and the workspace can always open
 * what the workspace wrote.
 */
export const FRAME_MAX_DOCUMENT_BYTES = 8 * 1024 * 1024;
/**
 * The sides of a `model.screenshot` picture, in whole pixels. At the most,
 * a picture of 2,048 by 2,048 is 16 MiB of pixels before PNG packs it, well
 * inside {@link FRAME_MAX_OUT_BYTES} once written out in base64.
 */
export const FRAME_PICTURE_MIN_SIDE = 16;
export const FRAME_PICTURE_MAX_SIDE = 2048;
/** The ids one list of a picture (`hide`, `focus`, `fitTo.shapes`) may name: the agent's screenshot's cap (`ScreenshotRequests.MAX_IDS`). */
export const FRAME_MAX_PICTURE_IDS = 64;
/**
 * `fitTo.margin`, the frame's size as a multiple of what its shapes cover:
 * 1 is flush with the picture's edge (the agent's screenshot's range,
 * `ScreenshotRequests.MIN_FIT_MARGIN` and `MAX_FIT_MARGIN`).
 */
export const FRAME_FIT_MARGIN_MIN = 1;
export const FRAME_FIT_MARGIN_MAX = 10;
/**
 * The pictures one `model.screenshots` may ask for, and the longest side of
 * each: 64 pictures of 512 by 512 pixels stay inside {@link FRAME_MAX_OUT_BYTES}
 * as a model's PNGs come out.
 */
export const FRAME_MAX_PICTURES = 64;
export const FRAME_BATCH_PICTURE_MAX_SIDE = 512;

/**
 * The handles of models built off screen one frame may hold
 * (`docs/offscreen-models-plan.md`, 3.2 and D32): small on the page, each
 * its request and its outcome; one more `model.build` is `busy`.
 */
export const FRAME_MAX_MODELS = 64;
/** The builds of one frame that may wait for their outcome at a time; one more `model.build` is `busy`. */
export const FRAME_MAX_WAITING_MODELS = 16;
/** The providers one `model.build` may name in `queries` (the route's cap). */
export const FRAME_MAX_MODEL_QUERIES = 8;
/** The values one `model.build` may give in `params` (the route's cap). */
export const FRAME_MAX_MODEL_PARAMS = 200;
/** A parameter's label or `ParamKey` id in `params`, and a row's name in `configuration`, are at most this long (the route's cap). */
export const FRAME_MODEL_NAME_MAX_CHARS = 300;
/** The failed features a `model-built` lists. */
export const FRAME_MAX_MODEL_ERRORS = 20;

/**
 * The sides a `model.screenshot` may look from: the named views an agent's
 * screenshot knows (`NAMED_VIEW_DIRECTIONS` in `ui/src/screenshot-view.ts`,
 * which `eyeTargetForNamedView` reads; a test keeps the two lists equal).
 * Front looks along +Y, top down -Z; `iso-ftr` is from the front, top and
 * right.
 */
export const FRAME_VIEW_NAMES = Object.freeze([
  'front', 'back', 'left', 'right', 'top', 'bottom',
  'iso-ftr', 'iso-fbr', 'iso-ftl', 'iso-fbl', 'iso-btr', 'iso-bbr', 'iso-btl', 'iso-bbl',
] as const);

/** One of {@link FRAME_VIEW_NAMES}. */
export type FrameViewName = typeof FRAME_VIEW_NAMES[number];

/**
 * What a package's workspace may be allowed, beyond drawing in its own frame
 * (plan 2.11, "Permissions"); `files` keeps files of the package's own
 * (workspace-improvements-plan 3.1).
 */
export type WorkspacePermission = 'scene:read' | 'selection' | 'files';

/** Every permission a workspace can hold, in the order the user is told them (`PackageContributions.PERMISSIONS`). */
export const WORKSPACE_PERMISSIONS: readonly WorkspacePermission[] = ['scene:read', 'selection', 'files'];

/**
 * A row of {@link FRAME_METHODS} or {@link FRAME_EVENTS}: the permission it
 * needs, null for none; and for a method whose `params` may be longer than
 * {@link FRAME_MAX_MESSAGE_BYTES}, how long they may be as JSON.
 */
export type FrameGate = { permission: WorkspacePermission | null; maxBytes?: number };

/**
 * Every method a frame's `request` may name, with the permission it needs.
 * The one table: a method that is not a row here is answered
 * `unknown-method`, and a row whose permission the workspace was not granted is
 * answered `denied` (`FramedWorkspace`, the only reader). No prototype, so a
 * name like `constructor` finds nothing.
 *
 * The `files.*` methods need `files`: what that permission's sentence
 * names, the package's own two folders. A file's text, escapes counted, or
 * its base64 may be twice {@link FRAME_MAX_FILE_BYTES} long as JSON; the
 * handler holds the file itself to that.
 *
 * `document.read` and `document.write` need no permission: they reach only
 * the one file whose tab opened the workspace, and are refused for a workspace no
 * document opened. A document's text, escapes counted, may be twice
 * {@link FRAME_MAX_DOCUMENT_BYTES} long as JSON; the handler holds the text
 * itself to that. `documents.create` needs `files` (decision D7): it makes
 * a new project file, of the package's own kinds only, and replaces none.
 *
 * `outputs.open` needs no permission: it opens the Export dialog, where
 * the user chooses whether a file is written. Its `input`, the data an
 * output that takes input writes from, is held to
 * {@link FRAME_MAX_OUTPUT_INPUT_BYTES} by the handler; the row's `maxBytes`
 * is twice that, room for the rest of the params.
 *
 * `files.save`, `clipboard.write` and `page.print` need no permission: the
 * user chooses where a file goes and whether a document prints, as with a
 * browser's download and print, and each acts only on a click in the
 * workspace's page. Their text may be twice its bound as JSON,
 * escapes counted, and a file's base64 is a third longer than its bytes:
 * each row's `maxBytes` is twice the bound, which the handler holds the
 * text or the bytes themselves to.
 *
 * `parts.pick`, `parts.describe`, `parts.picked` and `parts.forget` need no
 * permission either: as with a browser's file dialog, the workspace learns only
 * what the user chose for it in the picker, which opens only from a click
 * in the workspace's page or on its title bar, describes and lists only that,
 * and forgets only its own.
 *
 * `model.open` needs no permission either, for the same reason: it opens
 * the tab of a file the user picked for the workspace (a pick of the project's
 * own; an installed package's file has no tab), and nothing else, from a
 * click in the workspace's page as `parts.pick` does.
 *
 * `model.resetPose` needs none either: it puts the parts of the assembly on
 * screen back where the model's own statements and mates put them, which
 * undoes only what the user dragged in the view and writes nothing, and
 * it does so from a click in the workspace's page, as `model.open` does. It
 * is answered alike whether or not the model holds the instances it names.
 *
 * `model.screenshot`, `model.screenshots`, `model.parameters` and
 * `model.materials` need `scene:read`: pictures of the model on screen,
 * its parameters and the materials its parts name are what that
 * permission's sentence names. None changes anything the user sees or
 * keeps.
 *
 * `model.build` and `model.release` need no permission in the table: the
 * gate of a build is per call, by the model it names (the model on screen
 * needs `scene:read`, a model the user picked for the workspace needs nothing
 * more), and a release reaches only the frame's own handles. Asking about
 * a model the frame built is the one exception to this table: see
 * {@link FRAME_HANDLE_METHODS}.
 */
export const FRAME_METHODS: Readonly<Record<string, FrameGate>> = Object.freeze(Object.assign(Object.create(null) as Record<string, FrameGate>, {
  'workspace.close': { permission: null },
  'command.set': { permission: null },
  'state.set': { permission: null },
  'files.list': { permission: 'files' },
  'files.read': { permission: 'files' },
  'files.write': { permission: 'files', maxBytes: 2 * FRAME_MAX_FILE_BYTES },
  'files.delete': { permission: 'files' },
  'files.url': { permission: 'files' },
  'session.set': { permission: null },
  'outputs.open': { permission: null, maxBytes: 2 * FRAME_MAX_OUTPUT_INPUT_BYTES },
  'files.save': { permission: null, maxBytes: 2 * FRAME_MAX_SAVE_BYTES },
  'clipboard.write': { permission: null, maxBytes: 2 * FRAME_MAX_CLIPBOARD_BYTES },
  'page.print': { permission: null, maxBytes: 2 * FRAME_MAX_PRINT_BYTES },
  'data.query': { permission: 'scene:read' },
  'selection.get': { permission: 'selection' },
  'selection.clear': { permission: 'selection' },
  'model.highlight': { permission: 'selection' },
  'model.open': { permission: null },
  'model.resetPose': { permission: null },
  'model.pick': { permission: 'selection' },
  'model.endPick': { permission: 'selection' },
  'document.read': { permission: null },
  'document.write': { permission: null, maxBytes: 2 * FRAME_MAX_DOCUMENT_BYTES },
  'documents.create': { permission: 'files', maxBytes: 2 * FRAME_MAX_DOCUMENT_BYTES },
  'parts.pick': { permission: null },
  'parts.describe': { permission: null },
  'parts.picked': { permission: null },
  'parts.forget': { permission: null },
  'model.screenshot': { permission: 'scene:read' },
  'model.screenshots': { permission: 'scene:read' },
  'model.parameters': { permission: 'scene:read' },
  'model.materials': { permission: 'scene:read' },
  'model.build': { permission: null },
  'model.release': { permission: null },
} satisfies Record<string, FrameGate>));

/**
 * The one exception to the gate of {@link FRAME_METHODS}: the methods that,
 * called with `model` (the handle `model.build` answered the frame), are
 * let past the permission of their row, and checked instead against the
 * handles the frame holds (`FramedWorkspace`, the only reader; a number it
 * does not hold is `bad-params`). Without `model`, each is gated by its row
 * as every other method is.
 *
 * Why: a handle is a grant of its own. What the frame built, it was let
 * build — the model on screen only under `scene:read`, a part or an
 * assembly only when the user picked it for this workspace (D29: the pick is
 * the grant, `scene:read` is about the screen) — so a picture of it, its
 * parameters and its providers' answers, asked by that frame, reach no
 * more than the build did. Asking them under `scene:read` instead would
 * make a picked part's flat pattern need a permission about the screen.
 *
 * `model.screenshots` is one of them for the same reason: a batch of
 * pictures of a built model shows no more than its pictures one by one.
 *
 * These four and no other (a test holds it); written here once, beside
 * the table it bends.
 */
export const FRAME_HANDLE_METHODS: readonly string[] = Object.freeze(['data.query', 'model.screenshot', 'model.screenshots', 'model.parameters']);

/**
 * Every event a frame may be told, with the permission it needs: an event
 * that is not a row here, or whose permission the workspace was not granted, is
 * never sent.
 */
export const FRAME_EVENTS: Readonly<Record<string, FrameGate>> = Object.freeze(Object.assign(Object.create(null) as Record<string, FrameGate>, {
  show: { permission: null },
  layout: { permission: null },
  theme: { permission: null },
  command: { permission: null },
  state: { permission: null },
  // Told only the frames of the package whose folder it is, and never of their own writes.
  'files-changed': { permission: 'files' },
  session: { permission: null },
  scene: { permission: 'scene:read' },
  'active-row': { permission: 'scene:read' },
  selection: { permission: 'selection' },
  hover: { permission: 'selection' },
  pick: { permission: 'selection' },
  'pick-cancelled': { permission: 'selection' },
  'parts-picked': { permission: null },
  // Told only the frame of the workspace whose picks they are: its own grants.
  'picks-changed': { permission: null },
  // Told only the frame that holds the model: its own outcome and its own files.
  'model-built': { permission: null },
  'model-changed': { permission: null },
} satisfies Record<string, FrameGate>));

/** Why a request was refused. `failed` carries the engine's sentence. */
export type FrameErrorCode = 'denied' | 'unknown-method' | 'bad-params' | 'busy' | 'failed';

/**
 * The app's look, as a frame is told it: the value of `<html data-theme>`,
 * whether it is dark, and the app's colour variables as they compute.
 */
export type FrameTheme = { name: string; scheme: 'dark' | 'light'; vars: Record<string, string> };

/** A statement of the file on screen, as a frame is told it: nothing of its shapes or its meshes. */
export type FrameSceneRow = { id: string | null; type: string | null; name: string | null; parentId: string | null };

/** A render, as a frame with `scene:read` is told it. */
export type FrameScene = {
  /** The file on screen, from the project's root; null when it is not known or not under it. */
  filePath: string | null;
  kind: 'part' | 'assembly' | null;
  /** The facts the engine told of the scene; null when it told none. */
  facts: string[] | null;
  /** The whole build: not rolled back, not stopped at a breakpoint. */
  complete: boolean;
  /** The id of the row the timeline has active; null for none. */
  activeRow: string | null;
  /** The statements of the file, in order; empty for an assembly. */
  rows: FrameSceneRow[];
};

/** Everything a workspace needs to draw its first frame without a call. */
export type FrameInit = {
  type: 'init';
  api: number;
  /** Random, new for each frame: every request echoes it. */
  token: string;
  workspace: { id: string; title: string };
  permissions: WorkspacePermission[];
  theme: FrameTheme;
  layout: { stacked: boolean; maximized: boolean };
  /** What the workspace kept for the project, and for the model file on screen. */
  state: Record<string, unknown>;
  sessionValues: Record<string, unknown>;
  /** What the workspace was opened with; null for nothing. */
  show: { args: unknown };
  /** The last render, for a workspace granted `scene:read` (null before the first); absent for any other. */
  scene?: FrameScene | null;
};

/** The answer to the request of that `id`. */
export type FrameResponse =
  | { type: 'response'; id: number; ok: true; result: unknown }
  | { type: 'response'; id: number; ok: false; error: { code: FrameErrorCode; message: string } };

/** Something happened. One-way: the page never waits on the frame. */
export type FrameEvent = { type: 'event'; name: string; data?: unknown };

/** What the page says to a frame. */
export type HostMessage = FrameInit | FrameResponse | FrameEvent;

/** What the page does with what its frame says. */
export type FrameBridgeHandlers = {
  /** The frame's document loaded (after its own load handlers ran). */
  onLoaded?(): void;
  /** A script error, an unhandled rejection, or a load the isolation blocked: plain text. */
  onError?(message: string): void;
  /** The workspace client started, speaking that version of the workspace API. */
  onHello?(api: number): void;
  /** A call. Only its envelope was checked: the token, the method and the `params` are the handler's to check. */
  onRequest?(request: FrameRequest): void;
};

/**
 * Plain JSON out of what a frame sent. A message crosses by structured
 * clone, which also carries what JSON does not (a `Map`, a `Date`, a
 * `BigInt`, an object that holds itself), and a frame chooses how much of
 * it. Nothing a frame sent is kept, stored or passed on before it went
 * through here.
 */
export class FrameJson {
  /**
   * A copy of `value` holding only what JSON holds, as `{ value }`; null
   * when it holds anything else, nests deeper than {@link FRAME_MAX_DEPTH},
   * has a key named `__proto__`, or is longer as JSON than `maxBytes`. As
   * `JSON.stringify` does, a property that is `undefined` is left out and an
   * `undefined` in a list is null. The walk stops at the first byte over
   * the limit, so a large message costs no more than the limit.
   */
  static read(value: unknown, maxBytes: number): { value: unknown } | null {
    const budget = { left: maxBytes };
    const copy = FrameJson.copy(value === undefined ? null : value, budget, 0);
    return copy === FrameJson.REFUSED ? null : { value: copy };
  }

  /** How long `value` is as JSON, in bytes; -1 when {@link read} refuses it. */
  static size(value: unknown, maxBytes: number): number {
    const budget = { left: maxBytes };
    return FrameJson.copy(value === undefined ? null : value, budget, 0) === FrameJson.REFUSED ? -1 : maxBytes - budget.left;
  }

  private static readonly REFUSED = Symbol('refused');

  private static copy(value: unknown, budget: { left: number }, depth: number): unknown {
    if (value === null) {
      return FrameJson.spend(budget, 4) ? null : FrameJson.REFUSED;
    }
    if (typeof value === 'boolean') {
      return FrameJson.spend(budget, 5) ? value : FrameJson.REFUSED;
    }
    if (typeof value === 'number') {
      return Number.isFinite(value) && FrameJson.spend(budget, 24) ? value : FrameJson.REFUSED;
    }
    if (typeof value === 'string') {
      return FrameJson.spendText(budget, value) ? value : FrameJson.REFUSED;
    }
    if (typeof value !== 'object' || depth >= FRAME_MAX_DEPTH) {
      return FrameJson.REFUSED;
    }
    if (Array.isArray(value)) {
      if (!FrameJson.spend(budget, 2 + value.length)) {
        return FrameJson.REFUSED;
      }
      const list: unknown[] = [];
      for (let at = 0; at < value.length; at++) {
        const item = FrameJson.copy(value[at] === undefined ? null : value[at], budget, depth + 1);
        if (item === FrameJson.REFUSED) {
          return FrameJson.REFUSED;
        }
        list.push(item);
      }
      return list;
    }
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      return FrameJson.REFUSED;
    }
    if (!FrameJson.spend(budget, 2)) {
      return FrameJson.REFUSED;
    }
    const record: Record<string, unknown> = {};
    for (const key of Object.keys(value)) {
      const item = (value as Record<string, unknown>)[key];
      if (item === undefined) {
        continue;
      }
      if (key === '__proto__' || !FrameJson.spendText(budget, key) || !FrameJson.spend(budget, 2)) {
        return FrameJson.REFUSED;
      }
      const copied = FrameJson.copy(item, budget, depth + 1);
      if (copied === FrameJson.REFUSED) {
        return FrameJson.REFUSED;
      }
      record[key] = copied;
    }
    return record;
  }

  private static spend(budget: { left: number }, bytes: number): boolean {
    budget.left -= bytes;
    return budget.left >= 0;
  }

  /** A string's quotes and its UTF-8 bytes; a character JSON escapes counts as its escape. */
  private static spendText(budget: { left: number }, text: string): boolean {
    if (!FrameJson.spend(budget, 2 + text.length)) {
      return false;
    }
    let more = 0;
    for (let at = 0; at < text.length; at++) {
      const code = text.charCodeAt(at);
      if (code > 0x7ff) {
        more += 2;
      } else if (code > 0x7f || code === 0x22 || code === 0x5c) {
        more += 1;
      } else if (code < 0x20) {
        more += 5;
      }
    }
    return FrameJson.spend(budget, more);
  }
}

/**
 * Listens to one frame, and speaks to it. A message is taken only when it
 * comes from that frame's window (`event.source === frame.contentWindow`) —
 * any other window, the page's own included, is ignored — and only in one
 * of the shapes above; everything else is dropped without a word. What it
 * carries is data: an error's text is handed on as a string, for
 * `textContent`, never evaluated nor put in the page as HTML.
 *
 * The frame's origin is opaque (sandboxed without `allow-same-origin`), so
 * the source check, not the origin, is what says who spoke; and for the
 * same reason what the page says goes to the frame's window with target
 * `'*'`: whatever document sits in the frame receives it. So the page says
 * nothing before the frame's `hello`, and nothing after {@link dispose}.
 */
export class FrameBridge {
  private readonly listener = (event: MessageEvent) => this.receive(event);
  private disposed = false;

  constructor(
    private readonly frame: HTMLIFrameElement,
    private readonly handlers: FrameBridgeHandlers,
    private readonly host: Window = window,
  ) {
    host.addEventListener('message', this.listener);
  }

  /** Stop listening: the frame is gone or replaced. */
  dispose(): void {
    if (!this.disposed) {
      this.disposed = true;
      this.host.removeEventListener('message', this.listener);
    }
  }

  /** A message's data as one of the bridge's shapes, or null when it is none of them. */
  static parse(data: unknown): FrameMessage | null {
    if (data === null || typeof data !== 'object' || Array.isArray(data)) {
      return null;
    }
    const record = data as Record<string, unknown>;
    if (record.channel !== FRAME_CHANNEL || record.version !== FRAME_BRIDGE_VERSION) {
      return null;
    }
    if (record.type === 'loaded') {
      return { type: 'loaded' };
    }
    if (record.type === 'error' && typeof record.message === 'string') {
      return { type: 'error', message: record.message.slice(0, FRAME_MESSAGE_MAX_CHARS) };
    }
    if (record.type === 'hello' && Number.isSafeInteger(record.api) && (record.api as number) > 0) {
      return { type: 'hello', api: record.api as number };
    }
    if (record.type === 'request' && Number.isSafeInteger(record.id) && (record.id as number) >= 0
      && FrameBridge.isName(record.token) && FrameBridge.isName(record.method)) {
      return { type: 'request', id: record.id as number, token: record.token, method: record.method, params: record.params };
    }
    return null;
  }

  /**
   * Say `message` to the frame: to its window, with target `'*'` (an opaque
   * origin cannot be named). Nothing after {@link dispose}, nothing to a
   * frame that has no window, and a message that cannot be cloned is not
   * sent. Answers whether it went.
   */
  post(message: HostMessage): boolean {
    const target = this.frame.contentWindow;
    if (this.disposed || target === null) {
      return false;
    }
    try {
      target.postMessage({ channel: FRAME_CHANNEL, version: FRAME_BRIDGE_VERSION, ...message }, '*');
      return true;
    } catch {
      return false;
    }
  }

  /** A request's token or method: a string that is not empty and not long. */
  private static isName(value: unknown): value is string {
    return typeof value === 'string' && value !== '' && value.length <= FRAME_NAME_MAX_CHARS;
  }

  private receive(event: MessageEvent): void {
    const source = this.frame.contentWindow;
    if (this.disposed || source === null || event.source !== source) {
      return;
    }
    const message = FrameBridge.parse(event.data);
    if (!message) {
      return;
    }
    if (message.type === 'loaded') {
      this.handlers.onLoaded?.();
    } else if (message.type === 'error') {
      this.handlers.onError?.(message.message);
    } else if (message.type === 'hello') {
      this.handlers.onHello?.(message.api);
    } else {
      const { id, token, method, params } = message;
      this.handlers.onRequest?.({ id, token, method, params });
    }
  }
}
