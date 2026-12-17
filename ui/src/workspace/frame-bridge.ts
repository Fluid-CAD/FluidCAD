/**
 * The page's side of the frame bridge (`docs/workspace-panels-plan.md`, 2.9
 * and 2.11): what a sandboxed frame and the page say to each other, and the
 * one door each message comes in by. Two kinds of frame use it:
 *
 * - The Page panel (`html-view-panel.ts`), whose frames run the bridge the
 *   server puts first in every HTML view (`server/src/html-view/bridge.js`).
 *   Such a page says `loaded` and `error`, and is told nothing.
 * - A package's panel (`framed-panel.ts`), whose frames also run the panel
 *   client (`server/src/html-view/panel-client.js`), which says `hello` and
 *   `request` and is told `init`, `response` and `event`.
 *
 * The two scripts send and read the shapes below: change them and this file
 * together.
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
 * { type: 'init', api: 1, token: '<random>', panel: { id, title }, permissions: [],
 *   theme: { name, scheme, vars }, layout: { stacked }, state: {}, sessionValues: {}, show: { args },
 *   scene?: { filePath, kind, facts, complete, activeRow, rows: [{ id, type, name, parentId }] } | null }
 * { type: 'response', id: 7, ok: true, result: <json> }
 * { type: 'response', id: 7, ok: false, error: { code: 'bad-params', message: '<sentence>' } }
 * { type: 'event', name: 'theme', data?: <json> }
 * ```
 *
 * The methods a `request` may name are the rows of {@link FRAME_METHODS},
 * the events a frame may be told the rows of {@link FRAME_EVENTS}; each row
 * says the permission it needs. `init` carries `scene` only for a panel
 * granted `scene:read`.
 *
 * What each method reads and answers, and what each event carries:
 *
 * ```
 * panel.close      none → none
 * command.set      { id, pressed?, hidden? } → none
 * state.set        { key, value } → none
 * session.set      { key, value } → none
 * outputs.open     { id, args? } → none
 * data.query       { provider, args? } → the provider's answer, or null
 * selection.get    none → [{ shapeId, sub: { type, index }, instanceId }]
 * selection.clear  none → none
 * model.highlight  { entries: [{ shapeId, kind, index, instanceId?, color?, dim? }] } → none
 * model.pick       { hint } → { pick: 3 }
 * model.endPick    { pick } → none
 * document.read    none → { text }: the file whose tab opened the panel
 * document.write   { text } → none: that file's whole text, as the editor saves it
 * parts.pick       { kinds?: ['part', 'assembly'], multiple?, quantities?, hint? }
 *                  → { picked: [{ path, exportName, kind, name, quantity? }] } | null (cancelled)
 * parts.describe   { path, exportName } → { path, exportName, kind, name, package, unit,
 *                  parameters: [{ name, value, type, min?, max?, step?, options?, description?, group? }],
 *                  configurations: [{ name, values }], thumbnail }: of a pick the frame was told
 * model.screenshot { width, height, view?, transparent?, fitToModel? } → { png }: a picture of the model on screen
 * model.parameters none → { file, kind, unit,
 *                  parameters: [{ name, body, value, default, type, min?, max?, step?, options?, multi?, description?, group? }],
 *                  configuration, configurations: [{ name, values }],
 *                  globals: { unit, parameters: [{ file, name, identifier, value, type, derived, min?, … }] } | null }
 *
 * show            { args }
 * layout          { stacked }
 * theme           { name, scheme, vars }
 * command         { id }
 * state           { state }
 * session         { sessionValues }: the model file on screen changed, and these are the panel's values for it
 * scene           as `init`'s `scene`
 * active-row      { id } | null
 * selection       as `selection.get` answers
 * hover           { shapeId, sub: { type, index } | null }
 * pick            { pick, shapeId, sub: { type, index } | null }
 * pick-cancelled  { pick }
 * parts-picked    { button, picked }: a title bar button declared with `pick` opened the picker, and the user chose these
 * ```
 *
 * `parts.pick` opens the part picker (WP 5.10), and is answered when the
 * user closes it: what they chose, each export once in the order chosen,
 * its path from the workspace's root (`@scope/name/<module>` for a
 * package's part), with `quantity` when the panel asked for counts; null
 * when they cancelled. It opens only while the panel's frame has the focus
 * (the user clicked into it), one picker at a time for the whole page. What
 * a frame was told it picked is its grant for its life: `parts.describe`
 * answers it (`thumbnail` a `data:image/png;base64,` URL, or null) and
 * refuses anything else.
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
 * `model.parameters` reads the parameters of the model on screen as its
 * last render told them: each `param()` of its parts or its assembly with
 * the value the user sees (the active configuration row's, and any value
 * set for the session), its literal (`default`), how it is edited (`type`)
 * and the part or assembly that declares it (`body`, the name given to
 * `part()` or `assembly()`); the rows of its `configurations()` table and
 * the one showing (`configuration`, `Default` for the literals); the unit
 * its lengths are in. Then the project's parameters (`*.params.js`), each
 * with its file from the workspace's root, in the project's unit; `globals`
 * is null when the server could not list them. With no model on screen,
 * `file` and `kind` are null and the model's lists empty. Nothing is
 * written.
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
 * The version of what a panel's page may rely on: the methods, the events
 * and what `init` carries. The engine's `PANEL_API_VERSION`
 * (`lib/sdk/version.ts`, which the page does not import) under the name
 * the page knows it by: `fluidcad pack` writes that number into a
 * package's manifest, and the engine refuses the panels of a package
 * whose number is higher. `server/tests/panel-api-version.test.ts` fails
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
/** All a panel keeps through `state.set`, as JSON, may be this long in bytes; and the same through `session.set` for one model file. */
export const FRAME_MAX_STATE_BYTES = 256 * 1024;
/** A key of `state.set` and `session.set` is at most this long. */
export const FRAME_KEY_MAX_CHARS = 128;

/** A provider's or an output's id is at most this long. */
export const FRAME_ID_MAX_CHARS = 128;
/** The `args` of `data.query` and `outputs.open` as JSON may be this long, in bytes: a query's go to the engine in an address. */
export const FRAME_MAX_ARGS_BYTES = 4096;
/** Faces and edges one `model.highlight` may light. */
export const FRAME_MAX_HIGHLIGHTS = 2000;
/** A pick's hint is cut to this many characters. */
export const FRAME_HINT_MAX_CHARS = 200;
/** What the page says to a frame in one answer or one event may be this long as JSON, in bytes; a longer one is not sent. */
export const FRAME_MAX_OUT_BYTES = 32 * 1024 * 1024;
/**
 * The longest text `document.write` puts in a document, in UTF-8 bytes: the
 * most the editor's files route reads back (`MAX_READ_BYTES` in
 * `server/src/routes/files.ts`), so the editor and the panel can always open
 * what the panel wrote.
 */
export const FRAME_MAX_DOCUMENT_BYTES = 8 * 1024 * 1024;
/**
 * The sides of a `model.screenshot` picture, in whole pixels. At the most,
 * a picture of 2,048 by 2,048 is 16 MiB of pixels before PNG packs it, well
 * inside {@link FRAME_MAX_OUT_BYTES} once written out in base64.
 */
export const FRAME_PICTURE_MIN_SIDE = 16;
export const FRAME_PICTURE_MAX_SIDE = 2048;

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

/** What a package's panel may be allowed, beyond drawing in its own frame (plan 2.11, "Permissions"). */
export type PanelPermission = 'scene:read' | 'selection';

/** Every permission a panel can hold. */
export const PANEL_PERMISSIONS: readonly PanelPermission[] = ['scene:read', 'selection'];

/**
 * A row of {@link FRAME_METHODS} or {@link FRAME_EVENTS}: the permission it
 * needs, null for none; and for a method whose `params` may be longer than
 * {@link FRAME_MAX_MESSAGE_BYTES}, how long they may be as JSON.
 */
export type FrameGate = { permission: PanelPermission | null; maxBytes?: number };

/**
 * Every method a frame's `request` may name, with the permission it needs.
 * The one table: a method that is not a row here is answered
 * `unknown-method`, and a row whose permission the panel was not granted is
 * answered `denied` (`FramedPanel`, the only reader). No prototype, so a
 * name like `constructor` finds nothing.
 *
 * `document.read` and `document.write` need no permission: they reach only
 * the one file whose tab opened the panel, and are refused for a panel no
 * document opened. A document's text, escapes counted, may be twice
 * {@link FRAME_MAX_DOCUMENT_BYTES} long as JSON; the handler holds the text
 * itself to that.
 *
 * `parts.pick` and `parts.describe` need no permission either: as with a
 * browser's file dialog, the panel learns only what the user chose for it
 * in the picker, which opens only from a click in the panel's page or on
 * its title bar, and describes only that.
 *
 * `model.screenshot` and `model.parameters` need `scene:read`: a picture of
 * the model on screen and its parameters are what that permission's
 * sentence names. Neither changes anything the user sees or keeps.
 */
export const FRAME_METHODS: Readonly<Record<string, FrameGate>> = Object.freeze(Object.assign(Object.create(null) as Record<string, FrameGate>, {
  'panel.close': { permission: null },
  'command.set': { permission: null },
  'state.set': { permission: null },
  'session.set': { permission: null },
  'outputs.open': { permission: null },
  'data.query': { permission: 'scene:read' },
  'selection.get': { permission: 'selection' },
  'selection.clear': { permission: 'selection' },
  'model.highlight': { permission: 'selection' },
  'model.pick': { permission: 'selection' },
  'model.endPick': { permission: 'selection' },
  'document.read': { permission: null },
  'document.write': { permission: null, maxBytes: 2 * FRAME_MAX_DOCUMENT_BYTES },
  'parts.pick': { permission: null },
  'parts.describe': { permission: null },
  'model.screenshot': { permission: 'scene:read' },
  'model.parameters': { permission: 'scene:read' },
} satisfies Record<string, FrameGate>));

/**
 * Every event a frame may be told, with the permission it needs: an event
 * that is not a row here, or whose permission the panel was not granted, is
 * never sent.
 */
export const FRAME_EVENTS: Readonly<Record<string, FrameGate>> = Object.freeze(Object.assign(Object.create(null) as Record<string, FrameGate>, {
  show: { permission: null },
  layout: { permission: null },
  theme: { permission: null },
  command: { permission: null },
  state: { permission: null },
  session: { permission: null },
  scene: { permission: 'scene:read' },
  'active-row': { permission: 'scene:read' },
  selection: { permission: 'selection' },
  hover: { permission: 'selection' },
  pick: { permission: 'selection' },
  'pick-cancelled': { permission: 'selection' },
  'parts-picked': { permission: null },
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
  /** The file on screen, from the workspace's root; null when it is not known or not under it. */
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

/** Everything a panel needs to draw its first frame without a call. */
export type FrameInit = {
  type: 'init';
  api: number;
  /** Random, new for each frame: every request echoes it. */
  token: string;
  panel: { id: string; title: string };
  permissions: PanelPermission[];
  theme: FrameTheme;
  layout: { stacked: boolean };
  /** What the panel kept for the workspace, and for the model file on screen. */
  state: Record<string, unknown>;
  sessionValues: Record<string, unknown>;
  /** What the panel was opened with; null for nothing. */
  show: { args: unknown };
  /** The last render, for a panel granted `scene:read` (null before the first); absent for any other. */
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
  /** The panel client started, speaking that version of the panel API. */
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
