/** The extent of a drawing, in its own unit: it runs from 0 to `width` and from 0 to `height`, y down. */
export type DrawingSize = { width: number; height: number };

/** The view box a drawing is seen through, in the drawing's unit with y down. */
export type DrawingBox = { x: number; y: number; width: number; height: number };

/** Pixels kept clear round the drawing when it is fitted. */
export type DrawingPadding = { left: number; right: number; top: number; bottom: number };

/** A part of the drawing a hover finds: an element tagged `data-region="<kind>"` and `data-id="<id>"`. */
export type DrawingRegion = { kind: string; id: number };

/** What a view shows. */
export type DrawingContent = {
  size: DrawingSize;
  /** SVG markup of the first layer, in the drawing's unit. */
  geometry: string;
  /** SVG markup of the second layer for a given scale, so what it draws can be sized in screen pixels. */
  labels: (unitsPerPixel: number) => string;
};

export type DrawingViewOptions = {
  /** Defaults to {@link DrawingView.PADDING}. */
  padding?: DrawingPadding;
  /** The region under the pointer; null when it is on none or leaves the drawing. Not told while dragging. */
  onHover?: (region: DrawingRegion | null) => void;
};

/**
 * A flat drawing in an element, to look at: pan by dragging, zoom with the
 * wheel about the pointer, fit. The flat pane's drawing (`FlatViewPane`),
 * with nothing of sheet metal in it: what it draws is the pane's. It puts an
 * `<svg>` in its host, which is to be positioned and to clip what overflows,
 * under whatever else the host holds.
 *
 * Two layers: the geometry (`[data-ref="geometry"]`), markup in the
 * drawing's unit, whose strokes are to carry
 * `vector-effect="non-scaling-stroke"` so they keep their width at any zoom;
 * and the labels (`[data-ref="labels"]`), made by a function of the scale
 * (units per pixel) and drawn again whenever it changes, so text and marks
 * keep their size on screen.
 *
 * A drawing is fitted to the host until the user moves it; from then on a
 * new content or a new size of the host keeps the view, until {@link fit}.
 */
export class DrawingView {
  /** The padding a view fits with when given none. */
  static readonly PADDING: DrawingPadding = { left: 24, right: 24, top: 24, bottom: 24 };

  readonly svg: SVGSVGElement;
  private readonly geometryLayer: SVGGElement;
  private readonly labelLayer: SVGGElement;
  private readonly padding: DrawingPadding;
  private readonly onHover?: (region: DrawingRegion | null) => void;

  private content: DrawingContent | null = null;
  private box: DrawingBox | null = null;
  /** The view box was moved by hand: a new content keeps it rather than fitting again. */
  private moved = false;
  private drag: { x: number; y: number; box: DrawingBox; pointer: number } | null = null;

  constructor(private readonly host: HTMLElement, options: DrawingViewOptions = {}) {
    this.padding = options.padding ?? DrawingView.PADDING;
    this.onHover = options.onHover;
    host.classList.add('cursor-grab');
    host.insertAdjacentHTML('afterbegin', `
      <svg data-ref="svg" class="absolute inset-0 w-full h-full text-base-content" xmlns="http://www.w3.org/2000/svg">
        <g data-ref="geometry"></g>
        <g data-ref="labels"></g>
      </svg>
    `);
    this.svg = host.querySelector<SVGSVGElement>(':scope > [data-ref="svg"]')!;
    this.geometryLayer = this.svg.querySelector<SVGGElement>('[data-ref="geometry"]')!;
    this.labelLayer = this.svg.querySelector<SVGGElement>('[data-ref="labels"]')!;
    this.bind();
  }

  /**
   * Show a drawing, fitted to the host unless the user moved the view; null
   * empties both layers and leaves the view where it is.
   */
  setContent(content: DrawingContent | null): void {
    this.content = content;
    if (!content) {
      this.geometryLayer.innerHTML = '';
      this.labelLayer.innerHTML = '';
      return;
    }
    if (!this.moved || !this.box) {
      this.box = this.fitted(content);
    }
    this.applyBox();
    this.geometryLayer.innerHTML = content.geometry;
  }

  /** Replace the first layer of the drawing on screen, the view as it is. Nothing without a content. */
  setGeometry(geometry: string): void {
    if (!this.content) {
      return;
    }
    this.content = { ...this.content, geometry };
    this.geometryLayer.innerHTML = geometry;
  }

  /** Replace what draws the second layer of the drawing on screen, the view as it is. Nothing without a content. */
  setLabels(labels: (unitsPerPixel: number) => string): void {
    if (!this.content) {
      return;
    }
    this.content = { ...this.content, labels };
    this.drawLabels();
  }

  /** Show the whole drawing, and fit what comes next. */
  fit(): void {
    this.resetView();
    if (this.content) {
      this.box = this.fitted(this.content);
      this.applyBox();
    }
  }

  /** Forget that the user moved the view: the next content is fitted. Draws nothing. */
  resetView(): void {
    this.moved = false;
  }

  /** The host has a new size: fit again unless the user moved the view, and size the labels for it. */
  relayout(): void {
    if (!this.content) {
      return;
    }
    if (!this.moved || !this.box) {
      this.box = this.fitted(this.content);
    }
    this.applyBox();
  }

  /**
   * The box an area of `pixels` shows the whole of a drawing of `size` in,
   * `padding` pixels clear of it on each side and centred in what is left.
   * An area with no size yet is taken as 600 × 400.
   */
  static fitBox(size: DrawingSize, pixels: { width: number; height: number }, padding: DrawingPadding = DrawingView.PADDING): DrawingBox {
    const width = Math.max(size.width, 1e-6);
    const height = Math.max(size.height, 1e-6);
    const pxWidth = pixels.width > 0 ? pixels.width : 600;
    const pxHeight = pixels.height > 0 ? pixels.height : 400;
    // The room the drawing has once the padding has its own, in pixels.
    const roomX = Math.max(pxWidth - padding.left - padding.right, 24);
    const roomY = Math.max(pxHeight - padding.top - padding.bottom, 24);
    const unitsPerPixel = Math.max(width / roomX, height / roomY);
    // Centred in that room; the box is the whole area (y runs down, the drawing from 0 to its height).
    const x = -padding.left * unitsPerPixel - (roomX * unitsPerPixel - width) / 2;
    const y = -padding.top * unitsPerPixel - (roomY * unitsPerPixel - height) / 2;
    return { x, y, width: pxWidth * unitsPerPixel, height: pxHeight * unitsPerPixel };
  }

  /** The region an event landed on: the nearest `[data-region]` of its target, else null. */
  static regionOf(target: EventTarget | null): DrawingRegion | null {
    const el = target as Element | null;
    const tagged = el?.closest?.('[data-region]');
    if (!tagged) {
      return null;
    }
    const kind = tagged.getAttribute('data-region');
    const id = Number(tagged.getAttribute('data-id'));
    return kind && Number.isInteger(id) ? { kind, id } : null;
  }

  // -------------------------------------------------------------------------

  private fitted(content: DrawingContent): DrawingBox {
    const rect = this.host.getBoundingClientRect();
    return DrawingView.fitBox(content.size, { width: rect.width, height: rect.height }, this.padding);
  }

  private applyBox(): void {
    const box = this.box!;
    this.svg.setAttribute('viewBox', `${box.x} ${box.y} ${box.width} ${box.height}`);
    this.svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    this.drawLabels();
  }

  private drawLabels(): void {
    if (!this.content || !this.box) {
      return;
    }
    this.labelLayer.innerHTML = this.content.labels(DrawingView.unitsPerPixel(this.box, this.host.getBoundingClientRect()));
  }

  /** The scale a box is drawn at in an area: the box is shown whole, so its tighter side decides. An area with no size yet is taken as 600 wide. */
  private static unitsPerPixel(box: DrawingBox, rect: { width: number; height: number }): number {
    return rect.width > 0 && rect.height > 0
      ? Math.max(box.width / rect.width, box.height / rect.height)
      : box.width / 600;
  }

  private bind(): void {
    this.svg.addEventListener('pointermove', (event) => {
      if (this.drag) {
        const scale = DrawingView.unitsPerPixel(this.drag.box, this.host.getBoundingClientRect());
        this.box = {
          ...this.drag.box,
          x: this.drag.box.x - (event.clientX - this.drag.x) * scale,
          y: this.drag.box.y - (event.clientY - this.drag.y) * scale,
        };
        this.moved = true;
        this.applyBox();
        return;
      }
      this.onHover?.(DrawingView.regionOf(event.target));
    });
    this.svg.addEventListener('pointerleave', () => {
      if (!this.drag) {
        this.onHover?.(null);
      }
    });
    this.svg.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || !this.box) {
        return;
      }
      this.drag = { x: event.clientX, y: event.clientY, box: { ...this.box }, pointer: event.pointerId };
      this.svg.setPointerCapture?.(event.pointerId);
      this.host.classList.add('cursor-grabbing');
    });
    const release = (event: PointerEvent) => {
      if (this.drag?.pointer === event.pointerId) {
        this.svg.releasePointerCapture?.(event.pointerId);
        this.drag = null;
        this.host.classList.remove('cursor-grabbing');
      }
    };
    this.svg.addEventListener('pointerup', release);
    this.svg.addEventListener('pointercancel', release);
    this.svg.addEventListener('wheel', (event) => {
      if (!this.box) {
        return;
      }
      event.preventDefault();
      const rect = this.host.getBoundingClientRect();
      const factor = Math.exp(event.deltaY * 0.0015);
      const scale = DrawingView.unitsPerPixel(this.box, rect);
      // The point under the pointer stays put. The box is centred in the area along its looser side.
      const offsetX = (rect.width * scale - this.box.width) / 2;
      const offsetY = (rect.height * scale - this.box.height) / 2;
      const px = this.box.x - offsetX + (event.clientX - rect.left) * scale;
      const py = this.box.y - offsetY + (event.clientY - rect.top) * scale;
      this.box = {
        x: px - (px - this.box.x) * factor,
        y: py - (py - this.box.y) * factor,
        width: this.box.width * factor,
        height: this.box.height * factor,
      };
      this.moved = true;
      this.applyBox();
    }, { passive: false });
  }
}
