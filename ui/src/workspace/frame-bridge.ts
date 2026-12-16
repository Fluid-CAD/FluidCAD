/**
 * The page's side of the frame bridge (`docs/workspace-panels-plan.md`, 2.9):
 * what a sandboxed frame may say to the page, and the one door it comes in
 * by. Its first user is the Page panel (`html-view-panel.ts`), whose frames
 * run the bridge the server puts first in every HTML view
 * (`server/src/html-view/bridge.js`, which sends the shapes below: change
 * both together). Phase 5's framed panels extend this file rather than
 * writing another.
 *
 * A frame says two things, and nothing else:
 *
 * ```
 * { channel: 'fluidcad-frame', version: 1, type: 'loaded' }
 * { channel: 'fluidcad-frame', version: 1, type: 'error', message: '<text>' }
 * ```
 */

/** What a frame said, as the page reads it. */
export type FrameMessage = { type: 'loaded' } | { type: 'error'; message: string };

/** The tag every bridge message carries, and the version of its shapes. */
export const FRAME_CHANNEL = 'fluidcad-frame';
export const FRAME_BRIDGE_VERSION = 1;
/** An error's text is cut to this many characters. */
export const FRAME_MESSAGE_MAX_CHARS = 1000;

/** What the page does with what its frame says. */
export type FrameBridgeHandlers = {
  /** The frame's document loaded (after its own load handlers ran). */
  onLoaded?(): void;
  /** A script error, an unhandled rejection, or a load the isolation blocked: plain text. */
  onError?(message: string): void;
};

/**
 * Listens to one frame. A message is taken only when it comes from that
 * frame's window (`event.source === frame.contentWindow`) — any other
 * window, the page's own included, is ignored — and only in one of the
 * shapes above; everything else is dropped without a word. What it carries
 * is data: an error's text is handed on as a string, for `textContent`,
 * never evaluated nor put in the page as HTML.
 *
 * The frame's origin is opaque (sandboxed without `allow-same-origin`), so
 * the source check, not the origin, is what says who spoke.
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
    return null;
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
    } else {
      this.handlers.onError?.(message.message);
    }
  }
}
