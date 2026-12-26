/** One scene on its way from the engine to the screen: moments of one clock (ms since 1970), and lengths (ms). */
export interface SceneTrip {
  version: number;
  /** The engine began the render. */
  began: number;
  /** The message was made into what the port takes. */
  serialized: number;
  serializeMs: number;
  sent: number;
  /** What `postMessage` took of the worker. */
  postMs: number;
  arrived: number;
  /** What reading `event.data` took of the page. */
  readMs: number;
  /** Characters of text, and bytes beside it. */
  text: number;
  binary: number;
  /** The page said the scene is on screen: two frames after it was drawn. */
  shown: number;
}

/** What {@link probePage} leaves in the page. */
export interface PageProbe {
  trips: SceneTrip[];
  /** The types of the engine's messages so far. */
  types: string[];
  /** Resolves with how long the engine took to answer. */
  ask(method: string, url: string, body: unknown): Promise<number>;
  /** The longest time the page's thread was at one thing since this was last asked, and how long it was at such things of 50 ms and more. */
  takeBlocks(): { longest: number; blocked: number };
}

/**
 * Runs in the engine's worker before its own script: notes each scene that
 * is sent, and tells the page of it over the worker's own channel, which
 * takes no notice of a message it does not know.
 */
export function probeWorker(): void {
  const now = () => performance.timeOrigin + performance.now();
  const isScene = (text: unknown): text is string => typeof text === 'string' && text.startsWith('{"type":"scene-rendered"');
  let began = 0;
  let serializeMs = 0;
  let serialized = 0;
  const { stringify } = JSON;
  JSON.stringify = (...args: any[]) => {
    const start = performance.now();
    const text = (stringify as any)(...args);
    if (isScene(text)) {
      serializeMs = performance.now() - start;
      serialized = now();
    }
    return text;
  };
  // The first render begins before the page has a stream to be told on.
  const tell = self.postMessage.bind(self) as (message: any) => void;
  self.postMessage = (message: any) => {
    if (message?.type === 'loaded' && began === 0) {
      began = now();
    }
    tell(message);
  };
  const post = MessagePort.prototype.postMessage;
  MessagePort.prototype.postMessage = function (this: MessagePort, message: any, ...rest: any[]) {
    const start = performance.now();
    (post as any).call(this, message, ...rest);
    if (message?.type !== 'message') {
      return;
    }
    if (isScene(message.text)) {
      const version = Number(/"sceneVersion":(\d+)\}?$/.exec(message.text.slice(-40))?.[1]);
      tell({ type: 'probe', trip: { version, began, serialized, serializeMs, sent: now(), postMs: performance.now() - start } });
    } else if (message.text.startsWith('{"type":"render-version"') && message.text.includes('"state":"start"')) {
      began = now();
    }
  };
}

/** Runs in the page before its own scripts: the other end of {@link probeWorker}, and a way to ask the engine. */
export function probePage(): void {
  const now = () => performance.timeOrigin + performance.now();
  const trips = new Map<number, any>();
  const trip = (version: number) => trips.get(version) ?? trips.set(version, { version }).get(version);
  const waiting = new Map<number, () => void>();
  let engine: MessagePort | null = null;
  let id = 1e9;
  let last = performance.now();
  let longest = 0;
  let blocked = 0;
  // A timer that is late says how long the thread was at something else.
  setInterval(() => {
    const at = performance.now();
    longest = Math.max(longest, at - last);
    blocked += at - last >= 50 ? at - last : 0;
    last = at;
  }, 4);

  const probe: PageProbe = {
    get trips() { return [...trips.values()]; },
    types: [],
    ask: (method, url, body) => new Promise((resolve) => {
      const start = performance.now();
      waiting.set(++id, () => resolve(performance.now() - start));
      engine!.postMessage({ type: 'request', id, method, url: `/${url}`, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    }),
    takeBlocks: () => {
      const taken = { longest, blocked };
      longest = blocked = 0;
      return taken;
    },
  };
  globalThis.MessageChannel = class extends MessageChannel {
    constructor() {
      super();
      this.port1.addEventListener('message', (event) => {
        const arrived = now();
        const start = performance.now();
        const { data } = event;
        const readMs = performance.now() - start;
        if (data?.type === 'opened') {
          engine = this.port1;
        } else if (data?.type === 'message') {
          const type = /^\{"type":"([^"]*)"/.exec(data.text.slice(0, 80))?.[1] ?? '';
          probe.types.push(type);
          if (type === 'scene-rendered') {
            const version = Number(/"sceneVersion":(\d+)\}?$/.exec(data.text.slice(-40))?.[1]);
            const binary = Object.values(data).reduce((sum: number, value: any) => sum + (value?.byteLength ?? 0), 0);
            Object.assign(trip(version), { arrived, readMs, text: data.text.length, binary });
          }
        } else if (data?.type === 'reply') {
          waiting.get(data.id)?.();
          waiting.delete(data.id);
        }
      });
      const post = this.port1.postMessage.bind(this.port1) as (...args: any[]) => void;
      this.port1.postMessage = (message: any, ...rest: any[]) => {
        const applied = message?.type === 'message' && /^\{"type":"scene-applied","version":(\d+)\}$/.exec(message.text);
        if (applied) {
          trip(Number(applied[1])).shown = now();
        }
        post(message, ...rest);
      };
    }
  };
  globalThis.Worker = class extends Worker {
    constructor(url: string | URL, options?: WorkerOptions) {
      super(url, options);
      this.addEventListener('message', ({ data }) => {
        if (data?.type === 'probe') {
          Object.assign(trip(data.trip.version), data.trip);
        }
      });
    }
  };
  (globalThis as any).perfProbe = probe;
}
