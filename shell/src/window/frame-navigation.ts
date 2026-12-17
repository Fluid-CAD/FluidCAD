/**
 * Where a frame inside a window's document may go.
 *
 * The engine's page shows pages that are not its own in sandboxed frames: an
 * HTML view, a package workspace's page. Each is served by the engine itself,
 * so a frame that stays on the origin of the window's document is where it
 * should be. A frame that asks for anything else is leaving: another site
 * (which would get whatever the frame put in the URL), a `data:` or `blob:`
 * document (which would not carry the policy the engine served the page
 * with), or a shell document. None of those is allowed.
 */
export class FrameNavigation {
  /**
   * Whether a frame of the document at `documentUrl` may load `url`: an
   * HTTP(S) URL of that document's own origin, and nothing else.
   */
  static allowed(url: string, documentUrl: string): boolean {
    if (!/^https?:\/\//i.test(url)) {
      return false;
    }
    const target = FrameNavigation.originOf(url);
    return target !== null && target === FrameNavigation.originOf(documentUrl);
  }

  private static originOf(url: string): string | null {
    try {
      const origin = new URL(url).origin;
      // A URL with no origin of its own (`data:`, `file:`) reads as "null": it matches nothing.
      return origin === 'null' ? null : origin;
    } catch {
      return null;
    }
  }
}
