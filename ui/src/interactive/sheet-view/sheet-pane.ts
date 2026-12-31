import { DrawingView, type DrawingPadding, type DrawingRegion, type DrawingViewState } from '../flat-view/drawing-view';
import type { DrawingPage, Sheet } from './drawing-payload';
import { SheetPage, type SheetPageContent } from './sheet-page';

/** A sheet for the pane to show. */
export type SheetPaneSheet = {
  /**
   * What the view of the sheet is kept under: the document and the sheet's
   * place in it. The same key again is the same sheet drawn anew (the pan
   * and zoom stay); another key is another sheet, which comes up as it was
   * last left, or fitted.
   */
  key: string;
  sheet: Sheet;
  /** The sheet written as a page; absent when the engine sent none. */
  page: DrawingPage | undefined;
};

export type SheetPaneEvents = {
  /** A click on a view (its row's id), or on the paper or beside it (null). */
  onPick?: (viewId: string | null) => void;
  /** The view under the pointer changed; null when it is on none. */
  onHover?: (viewId: string | null) => void;
};

/** Pixels a fit keeps clear round the paper. */
const PADDING = 28;
/** The narrowest a line of the page is drawn on screen, in pixels ({@link SheetPane.THIN_VARIABLE}). */
const THINNEST_PX = 1;
/** As far in as the wheel goes: millimetres of paper to a pixel. */
const FINEST_MM_PER_PX = 0.01;
/** As far out as the wheel goes: the sheet this much of the pane, along the side that fills it first. */
const SMALLEST_FRACTION = 0.1;

/**
 * The sheet pane: one sheet of a drawing on a neutral ground, to look at
 * and to pick its views in. Pan by dragging, zoom with the wheel or two
 * fingers, fit; the view under the pointer lights, and a click selects it.
 *
 * What is drawn is the page an export writes ({@link SheetPage}), on white
 * paper with black lines in either theme, as it prints. The pan and zoom of
 * each sheet are kept while the page lives, by the sheet's key: a render of
 * the same sheet changes what is drawn and not where it is looked at from,
 * and going to another sheet or another drawing and back finds the view as
 * it was left.
 *
 * Pure DOM in the element it is given, which is to be positioned and to
 * clip. Views are neither dragged nor snapped here.
 *
 * On screen only, a line is never thinner than a pixel: at a fit a narrow
 * line of 0.25 mm would be drawn over half a pixel and all but vanish. Every
 * stroke of the page is drawn wider by the one amount that brings the
 * narrowest to a pixel ({@link THIN_VARIABLE}, which styles.css adds to each
 * stroke's true width), so wide stays heavier than narrow; zoomed in to
 * where the narrowest is a pixel wide by itself the amount is 0 and the
 * widths are the paper's. The written page, and so an export, is untouched.
 */
export class SheetPane {
  /**
   * Set on the pane: the millimetres of paper each stroke of the page is
   * drawn wider than its true width, 0 or more.
   */
  static readonly THIN_VARIABLE = '--sheet-thin';

  private readonly drawing: DrawingView;
  private readonly notice: HTMLElement;
  /** Each sheet's view as it was left, by its key. */
  private readonly views = new Map<string, DrawingViewState>();
  private key: string | null = null;
  private content: SheetPageContent | null = null;
  private hovered: string | null = null;
  private selected: string | null = null;
  private clearTop = 0;

  constructor(private readonly host: HTMLElement, private readonly events: SheetPaneEvents = {}) {
    host.classList.add('sheet-pane', 'relative', 'overflow-hidden', 'bg-base-300', 'select-none', 'touch-none');
    host.insertAdjacentHTML('beforeend', `
      <div data-ref="sheet-notice" class="hidden absolute inset-x-6 top-1/2 -translate-y-1/2 text-center text-xs text-base-content/60 pointer-events-none"></div>
    `);
    this.notice = host.querySelector<HTMLElement>(':scope > [data-ref="sheet-notice"]')!;
    this.drawing = new DrawingView(host, {
      padding: this.padding(),
      framed: true,
      limits: { finest: FINEST_MM_PER_PX, smallest: SMALLEST_FRACTION },
      onHover: region => this.hover(SheetPane.viewOf(region)),
      onClick: region => this.events.onPick?.(SheetPane.viewOf(region)),
    });
    // The paper is its own colours whatever the theme's text colour is.
    this.drawing.svg.classList.remove('text-base-content');
  }

  /**
   * Draw a sheet; null empties the pane and says `message` in its place (a
   * drawing with no sheet yet, a file that did not compile and has no
   * render to keep).
   */
  show(sheet: SheetPaneSheet | null, message = ''): void {
    if (this.key !== null) {
      const state = this.drawing.state;
      if (state) {
        this.views.set(this.key, state);
      }
    }
    if (!sheet) {
      this.key = null;
      this.content = null;
      this.hovered = null;
      this.drawing.setContent(null);
      this.say(message);
      return;
    }
    if (sheet.key !== this.key) {
      // Another sheet: as it was last left, or fitted.
      this.drawing.setState(this.views.get(sheet.key) ?? null);
      this.hovered = null;
    }
    this.key = sheet.key;
    this.content = SheetPage.content(sheet.sheet, sheet.page);
    const thinnest = this.content.thinnest;
    this.drawing.setContent({
      size: this.content.size,
      geometry: this.content.markup,
      // No labels: what is told the scale is the stroke's floor, with every pan and zoom.
      labels: (mmPerPixel) => {
        const widen = thinnest === null ? 0 : Math.max(0, THINNEST_PX * mmPerPixel - thinnest);
        this.host.style.setProperty(SheetPane.THIN_VARIABLE, String(Number(widen.toFixed(4))));
        return '';
      },
    });
    this.say(this.content.error ?? '');
    this.mark();
  }

  /** The view drawn as selected: a view's row id, or null for none. One that is not on the sheet marks nothing. */
  setSelected(viewId: string | null): void {
    if (viewId === this.selected) {
      return;
    }
    this.selected = viewId;
    this.mark();
  }

  /** Show the whole sheet, and keep fitting it until it is moved again. */
  fit(): void {
    this.drawing.fit();
  }

  /** The pane has a new size. */
  relayout(): void {
    this.drawing.relayout();
  }

  /**
   * How much of the pane's top a banner lies over, in pixels: a fit keeps
   * the paper clear of it.
   */
  setClearTop(pixels: number): void {
    const clear = Math.max(0, Math.round(pixels));
    if (clear === this.clearTop) {
      return;
    }
    this.clearTop = clear;
    this.drawing.setPadding(this.padding());
  }

  /** Forget the view kept for every sheet whose key starts with `prefix` (a document that is gone). */
  forget(prefix: string): void {
    for (const key of [...this.views.keys()]) {
      if (key.startsWith(prefix)) {
        this.views.delete(key);
      }
    }
  }

  private padding(): DrawingPadding {
    return { left: PADDING, right: PADDING, top: PADDING + this.clearTop, bottom: PADDING };
  }

  private static viewOf(region: DrawingRegion | null): string | null {
    return region?.kind === 'view' ? region.key : null;
  }

  private hover(viewId: string | null): void {
    if (viewId === this.hovered) {
      return;
    }
    this.hovered = viewId;
    this.mark();
    this.events.onHover?.(viewId);
  }

  private say(message: string): void {
    this.notice.textContent = message;
    this.notice.classList.toggle('hidden', message === '');
  }

  /**
   * Mark the hovered and the selected view on what is drawn: their frames,
   * and their groups of the written page (`g[data-view]`), which
   * styles.css tints. Attributes on the few elements that change: nothing
   * is drawn again.
   */
  private mark(): void {
    const svg = this.drawing.svg;
    for (const el of svg.querySelectorAll('[data-hover], [data-selected]')) {
      el.removeAttribute('data-hover');
      el.removeAttribute('data-selected');
    }
    const set = (viewId: string | null, attribute: string) => {
      if (viewId === null) {
        return;
      }
      for (const el of svg.querySelectorAll('.sheet-view-frame[data-id], g[data-view]')) {
        if ((el.getAttribute('data-id') ?? el.getAttribute('data-view')) === viewId) {
          el.setAttribute(attribute, '');
        }
      }
    };
    set(this.hovered, 'data-hover');
    set(this.selected, 'data-selected');
  }
}
