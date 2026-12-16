import {
  FRAME_API_VERSION, FRAME_EVENTS, FRAME_HELLO_TIMEOUT_MS, FRAME_KEY_MAX_CHARS, FRAME_MAX_MESSAGE_BYTES, FRAME_MAX_PENDING,
  FRAME_MAX_REQUESTS_PER_SECOND, FRAME_MAX_STATE_BYTES, FRAME_METHODS, FrameJson, PANEL_PERMISSIONS,
  type FrameErrorCode, type FrameRequest, type FrameTheme, type PanelPermission,
} from './frame-bridge';
import { FrameErrors } from './frame-errors';
import { FrameThemes } from './frame-theme';
import type { PanelContext, PanelInstance, PanelLayout, PanelModule } from './panel';
import { SandboxedFrame } from './sandboxed-frame';

/** What a framed panel needs of the page. */
export type FramedPanelDeps = {
  /** The panel's page, on the route that serves a package's `ui/` with the isolation headers (`/api/package-ui/…`). */
  url: string;
  /** What the panel was granted: a request or an event that needs more is refused or never sent. */
  permissions: readonly PanelPermission[];
  /** Where the app's theme is read and watched; default the page's own. */
  theme?: Pick<typeof FrameThemes, 'read' | 'observe'>;
};

/**
 * The key, in the panel's {@link PanelContext.state} and
 * {@link PanelContext.session}, that holds everything its frame keeps
 * through `state.set` and `session.set`: one object, so `init` can hand the
 * frame all of it and its size has one bound.
 */
const VALUES_KEY = 'frame';

/** What a handler answers: the request's result (none is null), and what the panel does once the answer is sent. */
type FrameAnswer = { result?: unknown; after?(): void };

/** What one method does, with `params` already plain JSON. It throws a {@link FrameRefusal} to refuse. */
type FrameHandler = (panel: FramedPanel, params: unknown) => FrameAnswer | Promise<FrameAnswer>;

/** A request refused, with the code and the sentence its response carries. */
class FrameRefusal extends Error {
  constructor(readonly code: FrameErrorCode, message: string) {
    super(message);
  }
}

/** One frame's life, from built to taken down. */
type FrameLife = {
  frame: SandboxedFrame;
  /** What every request must echo; null until the frame said `hello`. */
  token: string | null;
  /** Requests being worked on. */
  pending: number;
  /** The second being counted for the request rate, and the requests in it. */
  windowStart: number;
  windowCount: number;
};

/**
 * A package's panel (plan 2.11): an ordinary panel to the host, whose body
 * is a {@link SandboxedFrame} on the package's own page. The title bar, its
 * buttons and the close button are the host's; this class turns the
 * {@link PanelContext} it was handed into messages for the page, and the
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
 * The frame exists only while the panel is open: a closed panel runs none
 * of the package's code. What the page wants kept, it keeps through
 * `state.set` (per workspace) and `session.set` (per model file).
 */
export class FramedPanel implements PanelInstance {
  /**
   * What each method does: the rows of {@link FRAME_METHODS} this panel
   * answers. A row with no handler here is answered `unknown-method`. No
   * prototype, as the table it mirrors.
   */
  static readonly HANDLERS: Record<string, FrameHandler> = Object.assign(Object.create(null) as Record<string, FrameHandler>, {
    'panel.close': (panel, params) => {
      if (params !== null) {
        throw new FrameRefusal('bad-params', 'panel.close takes no params.');
      }
      return { after: () => panel.panel.close() };
    },
    'command.set': (panel, params) => {
      const { id, pressed, hidden } = FramedPanel.record(params, ['id', 'pressed', 'hidden']);
      if (typeof id !== 'string' || !panel.commandIds.has(id)) {
        throw new FrameRefusal('bad-params', 'command.set: "id" is not a button this panel declares.');
      }
      for (const flag of [pressed, hidden]) {
        if (flag !== undefined && typeof flag !== 'boolean') {
          throw new FrameRefusal('bad-params', 'command.set: "pressed" and "hidden" are true or false.');
        }
      }
      const command = panel.panel.command(id);
      if (typeof pressed === 'boolean') {
        command.setPressed(pressed);
      }
      if (typeof hidden === 'boolean') {
        command.setHidden(hidden);
      }
      return {};
    },
    'state.set': (panel, params) => {
      panel.panel.state.set(VALUES_KEY, FramedPanel.withValue('state.set', panel.values(panel.panel.state), params));
      return {};
    },
    'session.set': (panel, params) => {
      panel.panel.session.set(VALUES_KEY, FramedPanel.withValue('session.set', panel.values(panel.panel.session), params));
      return {};
    },
  } satisfies Record<string, FrameHandler>);

  private readonly permissions: ReadonlySet<PanelPermission>;
  private readonly commandIds: ReadonlySet<string>;
  private readonly themes: Pick<typeof FrameThemes, 'read' | 'observe'>;
  private readonly errors = new FrameErrors();
  private readonly stage: HTMLElement;
  /** "The page tried to leave", and "The panel did not start": each with a Reload button. */
  private readonly leftNotice: HTMLElement;
  private readonly stalledNotice: HTMLElement;

  /** The frame on screen; null while the panel is closed or a notice shows in the frame's place. */
  private life: FrameLife | null = null;
  /** What the panel was opened with last, as the frame is told it. */
  private showArgs: unknown = null;
  private layout: PanelLayout = { stacked: false };
  private helloTimer: ReturnType<typeof setTimeout> | null = null;
  private stopTheme: (() => void) | null = null;

  static module(deps: FramedPanelDeps): PanelModule<FramedPanel> {
    return { mount: context => new FramedPanel(context, deps) };
  }

  constructor(private readonly panel: PanelContext, private readonly deps: FramedPanelDeps) {
    this.permissions = new Set(deps.permissions.filter(permission => PANEL_PERMISSIONS.includes(permission)));
    this.commandIds = new Set((panel.spec.commands ?? []).map(command => command.id));
    this.themes = deps.theme ?? FrameThemes;

    panel.body.innerHTML = `
      <div data-ref="stage" class="relative flex-1 min-h-0 flex flex-col hidden"></div>
      <div data-ref="left" class="hidden flex-1 flex flex-col items-center justify-center gap-2 px-6 text-center text-xs text-base-content/70">
        <p class="text-sm font-medium text-base-content/85">The page tried to leave</p>
        <p>It moved its frame to another address, so the frame was taken down.</p>
        <button data-ref="left-reload" type="button" class="btn btn-xs">Reload</button>
      </div>
      <div data-ref="stalled" class="hidden flex-1 flex flex-col items-center justify-center gap-2 px-6 text-center text-xs text-base-content/70">
        <p class="text-sm font-medium text-base-content/85">The panel did not start</p>
        <p>Its page did not answer.</p>
        <button data-ref="stalled-reload" type="button" class="btn btn-xs">Reload</button>
      </div>
    `;
    const ref = <T extends HTMLElement>(name: string) => panel.body.querySelector<T>(`[data-ref="${name}"]`)!;
    this.stage = ref('stage');
    this.leftNotice = ref('left');
    this.stalledNotice = ref('stalled');
    // The badge in the host's title bar, the list over the page: neither is the frame's to draw.
    panel.header.append(this.errors.badge);
    panel.body.prepend(this.errors.list);
    ref<HTMLButtonElement>('left-reload').addEventListener('click', () => this.load());
    ref<HTMLButtonElement>('stalled-reload').addEventListener('click', () => this.load());

    // A press of a declared button is the frame's to handle: it is told, and says how the button looks with command.set.
    for (const id of this.commandIds) {
      panel.command(id).onRun(() => this.tell('command', { id }));
    }
  }

  /** The `<iframe>` on screen; null while there is none. */
  get frame(): HTMLIFrameElement | null {
    return this.life?.frame.element ?? null;
  }

  /** Opened, or opened again: a frame that is up is told the new arguments; else one is built. */
  onShow(args?: unknown): void {
    this.showArgs = FramedPanel.plain(args);
    if (this.life) {
      // Before its hello the frame is told nothing: its init carries these.
      this.tell('show', { args: this.showArgs });
      return;
    }
    this.load();
  }

  /** A closed panel has no frame: the package's code stops with it. */
  onHide(): void {
    this.takeDown();
    this.leftNotice.classList.add('hidden');
    this.stalledNotice.classList.add('hidden');
    this.errors.clear();
  }

  onLayout(layout: PanelLayout): void {
    this.layout = { stacked: layout.stacked === true };
    this.tell('layout', this.layout);
  }

  onStateRestored(): void {
    this.tell('state', { state: this.values(this.panel.state) });
  }

  dispose(): void {
    this.takeDown();
  }

  /** A new frame on the panel's page, in place of the one there and of any notice. */
  private load(): void {
    this.takeDown();
    this.leftNotice.classList.add('hidden');
    this.stalledNotice.classList.add('hidden');
    this.errors.clear();
    if (!this.panel.isOpen) {
      return;
    }
    this.stage.classList.remove('hidden');
    const life: FrameLife = { frame: null!, token: null, pending: 0, windowStart: 0, windowCount: 0 };
    life.frame = new SandboxedFrame(this.stage, {
      url: this.deps.url,
      title: this.panel.spec.title,
      className: 'flex-1 w-full min-h-0 border-0 bg-base-100',
      handlers: {
        onError: message => this.errors.add(message),
        onHello: () => this.greet(life),
        onRequest: request => this.answer(life, request),
      },
      onLeft: () => this.left(),
    });
    this.life = life;
    this.helloTimer = setTimeout(() => this.stalled(life), FRAME_HELLO_TIMEOUT_MS);
    this.stopTheme = this.themes.observe(theme => this.tell('theme', FramedPanel.themeOf(theme)));
  }

  /** The frame out of the page, and everything that waited on it or watched for it stopped. */
  private takeDown(): void {
    if (this.helloTimer !== null) {
      clearTimeout(this.helloTimer);
      this.helloTimer = null;
    }
    this.stopTheme?.();
    this.stopTheme = null;
    this.life?.frame.dispose();
    this.life = null;
    this.stage.classList.add('hidden');
    // How the buttons looked was the page's doing (command.set): the next page starts with them as declared.
    for (const id of this.commandIds) {
      const command = this.panel.command(id);
      command.setPressed(false);
      command.setHidden(false);
    }
  }

  /** The document was replaced: the frame comes down, and a notice offers the panel's page again. */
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
   */
  private greet(life: FrameLife): void {
    if (life !== this.life) {
      return;
    }
    if (life.token !== null) {
      this.left();
      return;
    }
    if (this.helloTimer !== null) {
      clearTimeout(this.helloTimer);
      this.helloTimer = null;
    }
    life.token = crypto.randomUUID();
    life.frame.post({
      type: 'init',
      api: FRAME_API_VERSION,
      token: life.token,
      panel: { id: this.panel.spec.id, title: this.panel.spec.title },
      permissions: PANEL_PERMISSIONS.filter(permission => this.permissions.has(permission)),
      theme: FramedPanel.themeOf(this.themes.read()),
      layout: this.layout,
      state: this.values(this.panel.state),
      sessionValues: this.values(this.panel.session),
      show: { args: this.showArgs },
    });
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
    if (needs !== null && !this.permissions.has(needs)) {
      refuse('denied', `${method} needs the permission "${needs}", which this panel does not declare.`);
      return;
    }
    if (life.pending >= FRAME_MAX_PENDING) {
      refuse('busy', `More than ${FRAME_MAX_PENDING} requests are waiting for an answer.`);
      return;
    }
    const params = FrameJson.read(request.params, FRAME_MAX_MESSAGE_BYTES);
    if (params === null) {
      refuse('bad-params', `${method}: "params" must be plain JSON of at most ${FRAME_MAX_MESSAGE_BYTES} bytes.`);
      return;
    }
    if (!Object.hasOwn(FramedPanel.HANDLERS, method)) {
      refuse('unknown-method', `${method} is not available in this FluidCAD.`);
      return;
    }

    life.pending += 1;
    const done = (answer: FrameAnswer) => {
      life.pending -= 1;
      const sent = life.frame.post({ type: 'response', id, ok: true, result: answer?.result ?? null });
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
      console.error(`FluidCAD: the panel "${this.panel.spec.id}" could not answer ${method}.`, err);
      refuse('failed', `${method} failed.`);
    };
    let answer: FrameAnswer | Promise<FrameAnswer>;
    try {
      answer = FramedPanel.HANDLERS[method](this, params.value);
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
   * Tell the frame something happened, if it may know: the event is a row
   * of {@link FRAME_EVENTS} whose permission the panel holds. Nothing
   * before the frame's `hello`, and nothing once it is down.
   */
  private tell(name: string, data?: unknown): void {
    const life = this.life;
    if (!life || life.token === null || !Object.hasOwn(FRAME_EVENTS, name)) {
      return;
    }
    const needs = FRAME_EVENTS[name].permission;
    if (needs !== null && !this.permissions.has(needs)) {
      return;
    }
    life.frame.post(data === undefined ? { type: 'event', name } : { type: 'event', name, data });
  }

  /** What the frame kept through `state.set` or `session.set`: one object under {@link VALUES_KEY}, read as plain JSON; empty when there is none or it is not one. */
  private values(store: { get<T>(key: string, fallback: T): T }): Record<string, unknown> {
    const kept = FrameJson.read(store.get<unknown>(VALUES_KEY, null), FRAME_MAX_STATE_BYTES)?.value;
    return FramedPanel.isRecord(kept) ? kept : {};
  }

  /**
   * `values` with the `{ key, value }` of a `state.set` or `session.set`
   * request in it. Refused: a key that is not a short string, no value, and
   * a value that takes the whole past {@link FRAME_MAX_STATE_BYTES}.
   */
  private static withValue(method: string, values: Record<string, unknown>, params: unknown): Record<string, unknown> {
    const record = FramedPanel.record(params, ['key', 'value']);
    const { key } = record;
    if (typeof key !== 'string' || key === '' || key.length > FRAME_KEY_MAX_CHARS || key === '__proto__') {
      throw new FrameRefusal('bad-params', `${method}: "key" is a string of 1 to ${FRAME_KEY_MAX_CHARS} characters.`);
    }
    if (!Object.hasOwn(record, 'value')) {
      throw new FrameRefusal('bad-params', `${method}: "value" is missing; null clears a key.`);
    }
    const next = { ...values, [key]: record.value };
    if (FrameJson.size(next, FRAME_MAX_STATE_BYTES) < 0) {
      throw new FrameRefusal('bad-params', `${method}: the panel would keep more than ${FRAME_MAX_STATE_BYTES} bytes.`);
    }
    return next;
  }

  /** `params` as an object holding no key but `keys`; refused otherwise. */
  private static record(params: unknown, keys: readonly string[]): Record<string, unknown> {
    if (!FramedPanel.isRecord(params)) {
      throw new FrameRefusal('bad-params', '"params" must be an object.');
    }
    for (const key of Object.keys(params)) {
      if (!keys.includes(key)) {
        throw new FrameRefusal('bad-params', `"params" has a field this method does not read: "${key.slice(0, FRAME_KEY_MAX_CHARS)}".`);
      }
    }
    return params;
  }

  private static isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  /** What a panel was opened with, as a frame may be handed it: plain JSON, or null. */
  private static plain(value: unknown): unknown {
    return FrameJson.read(value, FRAME_MAX_MESSAGE_BYTES)?.value ?? null;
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
