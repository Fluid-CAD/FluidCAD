/**
 * Fades the bottom of a scrolling list while there is more of it below, so
 * it never seems to end on a half-cut row; at the bottom (or when it all
 * fits) the fade goes and the last row shows whole. It sets
 * `data-scroll-fade="bottom"` on the element, which styles.css masks.
 */
export class ScrollEdgeFade {
  private readonly observer: ResizeObserver | null;
  private readonly onScroll = () => this.sync();

  constructor(private readonly element: HTMLElement) {
    element.addEventListener('scroll', this.onScroll, { passive: true });
    this.observer = typeof ResizeObserver === 'function' ? new ResizeObserver(() => this.sync()) : null;
    this.observer?.observe(element);
    this.sync();
  }

  /** Check again: after the list's rows changed. */
  sync(): void {
    const { scrollTop, clientHeight, scrollHeight } = this.element;
    const more = scrollHeight - (scrollTop + clientHeight) > 1;
    if (more) {
      this.element.dataset.scrollFade = 'bottom';
    } else {
      delete this.element.dataset.scrollFade;
    }
  }

  dispose(): void {
    this.element.removeEventListener('scroll', this.onScroll);
    this.observer?.disconnect();
    delete this.element.dataset.scrollFade;
  }
}
