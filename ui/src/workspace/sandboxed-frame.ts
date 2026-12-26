import { putFrame } from '../engine-transport/handed-page';
import { FrameBridge, type FrameBridgeHandlers, type HostMessage } from './frame-bridge';

/** After a quiet frame's page has loaded, focus that moves into it this soon goes back: the page took it, not the user. */
const QUIET_FOCUS_MS = 1000;

/** What a sandboxed frame is built with. */
export type SandboxedFrameOptions = {
  /** The document's own URL, on a route of the engine that serves it with the isolation headers. */
  url: string;
  /** The frame's accessible name. */
  title: string;
  /** The frame's classes; default a white page filling its parent. */
  className?: string;
  /**
   * Built by no doing of the user's (a view arriving, its file changed): the
   * keyboard stays where it is while the page loads and a moment after.
   */
  quiet?: boolean;
  /** What the page does with what the frame says. */
  handlers: FrameBridgeHandlers;
  /** The frame was handed its document. Called only where no server answers it ({@link SandboxedFrame.waits}). */
  onHanded?(): void;
  /** The document was replaced (the frame loaded once more): the frame is down already. */
  onLeft(): void;
};

/**
 * One sandboxed frame, from the moment it is put in the page until it is
 * taken down: the `<iframe>` — `sandbox="allow-scripts allow-forms"` (no
 * `allow-same-origin`: an opaque origin, which the server's policy says
 * again), `referrerpolicy="no-referrer"`, and `src` the document's own URL,
 * never `srcdoc`, so the document never runs with the page's origin — and
 * the {@link FrameBridge} that is the only way anything comes out of it or
 * goes into it. Where no server answers a frame, `src` is a document of the
 * site's with the same policy, which is handed the page (`putFrame`).
 *
 * A frame loads once, one that is handed its page twice. A `load` more is
 * the document replaced: the page navigated itself away, which no policy of
 * its own stops (and a navigation the app page's policy blocked fires it
 * too, in Chromium). The frame is taken down and
 * {@link SandboxedFrameOptions.onLeft} called. Showing something else is a
 * new `SandboxedFrame`.
 */
export class SandboxedFrame {
  readonly element: HTMLIFrameElement;
  private readonly bridge: FrameBridge;
  /** `load` events so far: one more than the document's is the document replaced. */
  private loads = 0;
  private readonly given: ReturnType<typeof putFrame>;
  private disposed = false;
  /** Focus the frame takes before this time goes back to {@link focusBefore}. */
  private quietUntil: number;
  private readonly focusBefore: Element | null;

  constructor(parent: HTMLElement, private readonly options: SandboxedFrameOptions) {
    const quiet = options.quiet === true;
    this.quietUntil = quiet ? Number.POSITIVE_INFINITY : 0;
    this.focusBefore = quiet ? document.activeElement : null;
    const frame = document.createElement('iframe');
    frame.dataset.ref = 'frame';
    frame.className = options.className ?? 'flex-1 w-full min-h-0 border-0 bg-white';
    frame.title = options.title;
    frame.setAttribute('sandbox', 'allow-scripts allow-forms');
    frame.setAttribute('referrerpolicy', 'no-referrer');
    this.element = frame;
    this.bridge = new FrameBridge(frame, {
      ...options.handlers,
      onLoaded: () => {
        options.handlers.onLoaded?.();
        this.keepFocus();
      },
    });
    frame.addEventListener('load', () => this.frameLoaded());
    frame.addEventListener('focus', () => this.keepFocus());
    this.given = putFrame(parent, frame, options.url, { onHanded: () => options.onHanded?.() });
  }

  /** Whether the document comes later, by {@link SandboxedFrameOptions.onHanded}. */
  get waits(): boolean {
    return this.given.loads > 1;
  }

  /** Whether the frame is in the page still. */
  get live(): boolean {
    return !this.disposed;
  }

  /** Say `message` to the frame; nothing once it is down. Answers whether it went. */
  post(message: HostMessage): boolean {
    return this.bridge.post(message);
  }

  /** Take the frame down: out of the page, and nothing more is heard from it or said to it. */
  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.given.stop();
    this.bridge.dispose();
    this.element.remove();
  }

  /** The frame loaded: its document, or after that another in its place. */
  private frameLoaded(): void {
    if (this.disposed) {
      return;
    }
    this.loads += 1;
    if (this.loads > this.given.loads) {
      this.dispose();
      this.options.onLeft();
      return;
    }
    if (this.loads < this.given.loads) {
      return;
    }
    if (this.quietUntil === Number.POSITIVE_INFINITY) {
      this.quietUntil = performance.now() + QUIET_FOCUS_MS;
    }
    this.keepFocus();
  }

  /**
   * Built by no doing of the user's, the frame never takes the keyboard:
   * focus the page moves into its frame while it loads, and just after,
   * goes back where it was.
   */
  private keepFocus(): void {
    const frame = this.element;
    if (this.disposed || document.activeElement !== frame || performance.now() > this.quietUntil) {
      return;
    }
    const before = this.focusBefore;
    if (before instanceof HTMLElement && before.isConnected && before !== frame && before !== document.body) {
      before.focus({ preventScroll: true });
    } else {
      frame.blur();
    }
  }
}
