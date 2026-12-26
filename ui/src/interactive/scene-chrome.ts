import { visibleBounds, watchVisibleBounds, type Box } from '../ui/value-entry-touch';

/** Where the scene is on the page, and what lies over it, all in client px. */
export type SceneLayout = {
  /** The canvas: what a point of the model is projected onto. */
  canvas: Box;
  /** The part of it that can be seen: not what an on-screen keyboard covers. */
  visible: Box;
  /** The top left corner of the container the overlays are placed in. */
  origin: { left: number; top: number };
  /** The boxes that take a press of their own over the scene. */
  chrome: Box[];
};

function covers(box: Box, other: Box): boolean {
  return box.left <= other.left && box.top <= other.top && box.right >= other.right && box.bottom >= other.bottom;
}

/**
 * Where the bars, dialogs, panels, circles and chips over the scene are, for
 * an overlay that keeps clear of them.
 *
 * Nothing here knows them by name. What is asked is the page itself: whatever
 * hangs in the viewer's container or beside the canvas, has a box, and takes
 * a press there. A button that moves to another corner, a panel that opens or
 * a workspace's own bar is kept clear of without a word here.
 *
 * Reading boxes makes the browser lay the page out, so it is done once and
 * kept until one of them changes size (which is also how one is shown, or
 * hidden), one is added or taken away, or the window changes. {@link read} is
 * then free to be called every frame.
 */
export class SceneChrome {
  private layout: SceneLayout | null = null;
  private readonly watched = new Set<Element>();
  private readonly sizes: ResizeObserver | null;
  private readonly children: MutationObserver;
  private stopWatching: (() => void) | null = null;

  /**
   * @param container What the overlays over the scene are placed in.
   * @param canvas The scene's.
   * @param own The overlay that asks: not in its own way.
   * @param onChange The layout {@link read} last gave no longer holds.
   */
  constructor(
    private readonly container: HTMLElement,
    private readonly canvas: HTMLElement,
    private readonly own: Element,
    private readonly onChange: () => void,
  ) {
    // No observer (an old browser, a test's DOM): the window's resize is what is left.
    this.sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => this.changed());
    this.children = new MutationObserver(() => this.changed());
  }

  /** Follow the page until {@link unwatch}. */
  watch(): void {
    if (this.stopWatching) {
      return;
    }
    const changed = () => this.changed();
    window.addEventListener('resize', changed);
    const stopBounds = watchVisibleBounds(changed);
    this.stopWatching = () => {
      window.removeEventListener('resize', changed);
      stopBounds();
      this.children.disconnect();
      this.sizes?.disconnect();
      this.watched.clear();
      this.layout = null;
    };
  }

  unwatch(): void {
    this.stopWatching?.();
    this.stopWatching = null;
  }

  /** The layout now: the same object for as long as nothing about it has changed. */
  read(): SceneLayout {
    if (this.layout) {
      return this.layout;
    }
    const canvas = this.canvas.getBoundingClientRect();
    const origin = this.container.getBoundingClientRect();
    this.observe(this.canvas);
    const chrome: Box[] = [];
    // The view sphere is beside the canvas, in the scene's own element.
    for (const host of new Set([this.container, this.canvas.parentElement ?? this.container])) {
      this.collectIn(host, canvas, chrome);
    }
    this.layout = { canvas, visible: visibleBounds(canvas), origin, chrome };
    return this.layout;
  }

  private collectIn(host: Element, scene: Box, into: Box[]): void {
    this.children.observe(host, { childList: true });
    for (const child of host.children) {
      if (child !== this.own && !child.contains(this.canvas)) {
        this.collect(child, scene, into);
      }
    }
  }

  /**
   * The box of `el` where it has one that takes presses, else those of what
   * is in it: a wrapper with no size, a column that lets presses through
   * between its cards.
   */
  private collect(el: Element, scene: Box, into: Box[]): void {
    // The hidden ones too: to be shown is to change size.
    this.observe(el);
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') {
      return;
    }
    const box = el.getBoundingClientRect();
    if (box.width > 0 && box.height > 0 && style.pointerEvents !== 'none') {
      // A layer over the whole scene (a modal's backdrop) lies over whoever
      // asks as well: there is no keeping clear of it, nor a need to.
      if (!covers(box, scene)) {
        into.push(box);
      }
      return;
    }
    this.collectIn(el, scene, into);
  }

  /** Once an element: the observer reports each new one it is given. */
  private observe(el: Element): void {
    if (this.sizes && !this.watched.has(el)) {
      this.watched.add(el);
      this.sizes.observe(el);
    }
  }

  private changed(): void {
    this.layout = null;
    this.onChange();
  }
}
