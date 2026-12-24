/** The documents that sandboxed frames start as (`web/frame-build.ts`). */
const SHELLS = ['page', 'network', 'print'];

/**
 * Has the documents of sandboxed frames at hand for a page without a network.
 * Such a frame has an origin of its own, and no browser asks a service worker
 * for it: it comes from the site, or from the browser's own cache, where this
 * puts it. That cache keeps what a frame loaded apart from what a page did,
 * so each has to be in a frame once.
 */
export class FrameShells {
  static async load(container: HTMLElement): Promise<void> {
    await Promise.all(SHELLS.map((shell) => new Promise<void>((resolve) => {
      const frame = document.createElement('iframe');
      frame.setAttribute('sandbox', 'allow-scripts allow-forms');
      frame.setAttribute('referrerpolicy', 'no-referrer');
      frame.hidden = true;
      frame.ariaHidden = 'true';
      frame.tabIndex = -1;
      frame.addEventListener('load', () => {
        frame.remove();
        resolve();
      });
      frame.src = `frames/${shell}.html`;
      container.appendChild(frame);
    })));
  }
}
