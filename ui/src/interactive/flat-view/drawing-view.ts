/** The extent of a drawing, in its own unit: it runs from 0 to `width` and from 0 to `height`, y down. */
export type DrawingSize = { width: number; height: number };

/** The view box a drawing is seen through, in the drawing's unit with y down. */
export type DrawingBox = { x: number; y: number; width: number; height: number };

/** Pixels kept clear round the drawing when it is fitted. */
export type DrawingPadding = { left: number; right: number; top: number; bottom: number };

/**
 * A part of the drawing a hover or a click finds: an element tagged
 * `data-region="<kind>"` and `data-id="<id>"`. `key` is the id as it is
 * written; `id` the same as a number, NaN for an id that is no integer (a
 * sheet's views go by the ids of their rows).
 */
export type DrawingRegion = { kind: string; id: number; key: string };

/** A view as it stands: its box, and whether the user moved it (false: it follows the host's size, fitted). */
export type DrawingViewState = { box: DrawingBox; moved: boolean };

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
  /**
   * A press let go where it landed, within {@link DrawingView.CLICK_SLOP}
   * pixels: the region it landed on, null for none. With it, a press pans
   * only once it has moved past the slop, so a click moves nothing; without
   * it, every press pans from its first move. A finger of a pinch is never
   * a click.
   */
  onClick?: (region: DrawingRegion | null, event: PointerEvent) => void;
  /**
   * Pan and zoom are drawn once a frame: the moves of a frame are added up
   * and the view box written with the last. Without it, each move is drawn
   * as it comes.
   */
  framed?: boolean;
  /**
   * How far the wheel and a pinch zoom: in to `finest` units of the drawing
   * to a pixel and no further, and out until the drawing is `smallest` of
   * the host (0.1: a tenth) along the side that fills it first. Without it,
   * there is no end either way.
   */
  limits?: { finest: number; smallest: number };
  /**
   * A press moved past {@link DrawingView.CLICK_SLOP} (needs
   * {@link onClick}, which is what makes a press wait for the slop): the
   * host may take the gesture for a drag of its own by answering a session,
   * which is then told every move and how the press ended in place of the
   * pan; null, and the press pans as it always did. `region` is what the
   * press landed on, null for none: a tool of the host's may draw from
   * anywhere. `press` is where the press landed, which the first move is
   * already past. Never asked for the fingers of a pinch.
   */
  onDragStart?: (region: DrawingRegion | null, event: PointerEvent, press: { clientX: number; clientY: number }) => DrawingDragSession | null;
};

/** A drag the host took from the view ({@link DrawingViewOptions.onDragStart}). */
export type DrawingDragSession = {
  /** The pointer moved; the first call is the move that passed the slop. */
  move(event: PointerEvent): void;
  /** The press was let go. */
  end(event: PointerEvent): void;
  /** The gesture was taken away (the browser cancelled it, a second finger landed, {@link DrawingView.cancelDrag}): nothing is to come of it. */
  cancel(): void;
};

/**
 * A flat drawing in an element, to look at: pan by dragging, zoom with the
 * wheel about the pointer or with two fingers about the point between them,
 * fit. The flat pane's drawing (`FlatViewPane`),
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
  /** How far a press may move, in pixels, and still be a click ({@link DrawingViewOptions.onClick}). */
  static readonly CLICK_SLOP = 4;

  readonly svg: SVGSVGElement;
  private readonly geometryLayer: SVGGElement;
  private readonly labelLayer: SVGGElement;
  private padding: DrawingPadding;
  private readonly onHover?: (region: DrawingRegion | null) => void;
  private readonly onClick?: (region: DrawingRegion | null, event: PointerEvent) => void;
  private readonly framed: boolean;
  private readonly limits: { finest: number; smallest: number } | null;
  private readonly onDragStart?: DrawingViewOptions['onDragStart'];
  /** The drag the host took from the press under way ({@link DrawingViewOptions.onDragStart}), with its pointer. */
  private taken: { session: DrawingDragSession; pointer: number } | null = null;
  /** The frame the box is written on, while one is asked for ({@link DrawingViewOptions.framed}). */
  private frame: number | null = null;

  private content: DrawingContent | null = null;
  private box: DrawingBox | null = null;
  /** The view box was moved by hand: a new content keeps it rather than fitting again. */
  private moved = false;
  /**
   * The press that pans: where it landed, the box then, and what it landed
   * on. `panning` once it moved the view: from its first move, or past the
   * click slop when clicks are told.
   */
  private drag: { x: number; y: number; box: DrawingBox; pointer: number; panning: boolean; region: DrawingRegion | null } | null = null;
  /** The fingers on the drawing, by pointer id, where each was last heard from (client px). */
  private fingers = new Map<number, { x: number; y: number }>();
  /**
   * Two fingers on the drawing: the pair, and what it started from — the box,
   * the point between the fingers and how far apart they were (client px).
   * Every move is measured from there, as a drag's is from its press.
   */
  private pinch: { a: number; b: number; box: DrawingBox; midX: number; midY: number; spread: number } | null = null;

  constructor(private readonly host: HTMLElement, options: DrawingViewOptions = {}) {
    this.padding = options.padding ?? DrawingView.PADDING;
    this.onHover = options.onHover;
    this.onClick = options.onClick;
    this.framed = options.framed === true;
    this.limits = options.limits ?? null;
    this.onDragStart = options.onDragStart;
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

  /** The view as it stands, to put back later ({@link setState}); null before any content. */
  get state(): DrawingViewState | null {
    return this.box ? { box: { ...this.box }, moved: this.moved } : null;
  }

  /**
   * Put a view back as {@link state} gave it, for the content that comes
   * next: its box when the user had moved it, else fitted to the host as
   * it is now. Null: nothing was kept, the next content is fitted. Draws
   * nothing: {@link setContent} does.
   */
  setState(state: DrawingViewState | null): void {
    this.moved = state?.moved === true;
    this.box = state?.moved ? { ...state.box } : null;
  }

  /** The room a fit leaves round the drawing from now on; fits again unless the user moved the view. */
  setPadding(padding: DrawingPadding): void {
    const { left, right, top, bottom } = this.padding;
    if (padding.left === left && padding.right === right && padding.top === top && padding.bottom === bottom) {
      return;
    }
    this.padding = padding;
    this.relayout();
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

  /**
   * The point of the drawing under a point of the window, in the drawing's
   * unit (y down, as the content's markup has it); null before any content.
   */
  toDrawing(clientX: number, clientY: number): { x: number; y: number } | null {
    if (!this.box) {
      return null;
    }
    const rect = this.host.getBoundingClientRect();
    const scale = DrawingView.unitsPerPixel(this.box, rect);
    // The box is centred in the area along its looser side, as the wheel has it.
    const offsetX = (rect.width * scale - this.box.width) / 2;
    const offsetY = (rect.height * scale - this.box.height) / 2;
    return {
      x: this.box.x - offsetX + (clientX - rect.left) * scale,
      y: this.box.y - offsetY + (clientY - rect.top) * scale,
    };
  }

  /** How many units of the drawing a pixel shows now; null before any content. */
  get unitsPerPixel(): number | null {
    return this.box ? DrawingView.unitsPerPixel(this.box, this.host.getBoundingClientRect()) : null;
  }

  /**
   * Call off the drag the host took ({@link DrawingViewOptions.onDragStart}):
   * its session is cancelled and the rest of the press does nothing. Nothing
   * when no such drag is under way.
   */
  cancelDrag(): void {
    const taken = this.taken;
    if (!taken) {
      return;
    }
    this.taken = null;
    this.svg.releasePointerCapture?.(taken.pointer);
    taken.session.cancel();
  }

  /** The region an event landed on: the nearest `[data-region]` of its target, else null. */
  static regionOf(target: EventTarget | null): DrawingRegion | null {
    const el = target as Element | null;
    const tagged = el?.closest?.('[data-region]');
    if (!tagged) {
      return null;
    }
    const kind = tagged.getAttribute('data-region');
    const key = tagged.getAttribute('data-id');
    if (!kind || key === null || key === '') {
      return null;
    }
    const id = Number(key);
    return { kind, id: Number.isInteger(id) ? id : NaN, key };
  }

  // -------------------------------------------------------------------------

  private fitted(content: DrawingContent): DrawingBox {
    const rect = this.host.getBoundingClientRect();
    return DrawingView.fitBox(content.size, { width: rect.width, height: rect.height }, this.padding);
  }

  private applyBox(): void {
    if (this.frame !== null) {
      // What a frame was to draw is drawn now.
      cancelAnimationFrame(this.frame);
      this.frame = null;
    }
    const box = this.box!;
    this.svg.setAttribute('viewBox', `${box.x} ${box.y} ${box.width} ${box.height}`);
    this.svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    this.drawLabels();
  }

  /** The box changed under the pointer: drawn at once, or with the next frame ({@link DrawingViewOptions.framed}). */
  private moveBox(): void {
    this.moved = true;
    if (!this.framed) {
      this.applyBox();
      return;
    }
    this.frame ??= requestAnimationFrame(() => {
      this.frame = null;
      if (this.box) {
        this.applyBox();
      }
    });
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

  /**
   * The factor a zoom from `scale` (units per pixel) may take of the
   * `factor` asked for, within {@link DrawingViewOptions.limits}: the one
   * asked for without them, or in an area with no size.
   */
  private zoomWithin(factor: number, scale: number, rect: { width: number; height: number }): number {
    if (!this.limits || !this.content || !(rect.width > 0) || !(rect.height > 0) || !(scale > 0)) {
      return factor;
    }
    const { size } = this.content;
    // The scale the drawing fills the area at, along the side that fills first.
    const filling = Math.max(size.width / rect.width, size.height / rect.height);
    const finest = this.limits.finest;
    const coarsest = Math.max(filling / this.limits.smallest, finest);
    return Math.min(Math.max(scale * factor, finest), coarsest) / scale;
  }

  private bind(): void {
    this.svg.addEventListener('pointermove', (event) => {
      const finger = this.fingers.get(event.pointerId);
      if (finger) {
        finger.x = event.clientX;
        finger.y = event.clientY;
      }
      if (this.pinch) {
        // The pair's moves pinch; nothing else pans or hovers meanwhile.
        if (event.pointerId === this.pinch.a || event.pointerId === this.pinch.b) {
          this.applyPinch();
        }
        return;
      }
      if (this.taken) {
        if (event.pointerId === this.taken.pointer) {
          this.taken.session.move(event);
        }
        return;
      }
      if (this.drag) {
        if (!this.drag.panning) {
          if (Math.hypot(event.clientX - this.drag.x, event.clientY - this.drag.y) <= DrawingView.CLICK_SLOP) {
            return;
          }
          // Past the slop: the host may take the gesture for a drag of its own.
          const session = this.onDragStart?.(this.drag.region, event, { clientX: this.drag.x, clientY: this.drag.y }) ?? null;
          if (session) {
            this.taken = { session, pointer: this.drag.pointer };
            this.drag = null;
            session.move(event);
            return;
          }
          this.drag.panning = true;
          this.host.classList.add('cursor-grabbing');
        }
        const scale = DrawingView.unitsPerPixel(this.drag.box, this.host.getBoundingClientRect());
        this.box = {
          ...this.drag.box,
          x: this.drag.box.x - (event.clientX - this.drag.x) * scale,
          y: this.drag.box.y - (event.clientY - this.drag.y) * scale,
        };
        this.moveBox();
        return;
      }
      this.onHover?.(DrawingView.regionOf(event.target));
    });
    this.svg.addEventListener('pointerleave', () => {
      if (!this.drag && !this.pinch && !this.taken) {
        this.onHover?.(null);
      }
    });
    this.svg.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || !this.box) {
        return;
      }
      if (event.pointerType === 'touch') {
        if (event.isPrimary) {
          // The first finger to land: no other can still be down, whatever
          // a release that never arrived left on the books.
          this.fingers.clear();
          this.pinch = null;
        }
        this.fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (this.pinch) {
          // A third finger joins nothing.
          return;
        }
        // A second finger beside a drag the host took: that drag is off, and this finger pans.
        this.cancelDrag();
        const first = this.drag?.pointer;
        if (first !== undefined && first !== event.pointerId && this.fingers.has(first)) {
          // A second finger beside the one that pans: the two pinch, from
          // where the drawing is now.
          this.drag = null;
          this.svg.setPointerCapture?.(event.pointerId);
          this.beginPinch(first, event.pointerId);
          return;
        }
      }
      // With clicks told, a press is one until it moves past the slop.
      const panning = this.onClick === undefined;
      this.drag = {
        x: event.clientX, y: event.clientY, box: { ...this.box }, pointer: event.pointerId,
        panning, region: panning ? null : DrawingView.regionOf(event.target),
      };
      this.svg.setPointerCapture?.(event.pointerId);
      if (panning) {
        this.host.classList.add('cursor-grabbing');
      }
    });
    const release = (event: PointerEvent) => {
      this.fingers.delete(event.pointerId);
      const taken = this.taken;
      if (taken && event.pointerId === taken.pointer) {
        this.taken = null;
        this.svg.releasePointerCapture?.(event.pointerId);
        if (event.type === 'pointerup') {
          taken.session.end(event);
        } else {
          taken.session.cancel();
        }
        return;
      }
      const pinch = this.pinch;
      if (pinch && (event.pointerId === pinch.a || event.pointerId === pinch.b)) {
        // One of the pair lifted, or the browser took it away: the pinch is
        // over where it stands. The finger that stays goes on panning, from
        // where it is — measured from its press it would jump.
        this.svg.releasePointerCapture?.(event.pointerId);
        this.pinch = null;
        const other = event.pointerId === pinch.a ? pinch.b : pinch.a;
        const stays = this.fingers.get(other);
        if (stays && this.box) {
          this.drag = { x: stays.x, y: stays.y, box: { ...this.box }, pointer: other, panning: true, region: null };
        } else {
          this.host.classList.remove('cursor-grabbing');
        }
        return;
      }
      if (this.drag?.pointer === event.pointerId) {
        const { panning, region } = this.drag;
        this.svg.releasePointerCapture?.(event.pointerId);
        this.drag = null;
        this.host.classList.remove('cursor-grabbing');
        if (!panning && event.type === 'pointerup') {
          this.onClick?.(region, event);
        }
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
      const scale = DrawingView.unitsPerPixel(this.box, rect);
      const factor = this.zoomWithin(Math.exp(event.deltaY * 0.0015), scale, rect);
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
      this.moveBox();
    }, { passive: false });
  }

  /** The pair of fingers `a` and `b` starts to pinch, from the box as it is and from where they are. */
  private beginPinch(a: number, b: number): void {
    const p = this.fingers.get(a)!;
    const q = this.fingers.get(b)!;
    this.pinch = {
      a,
      b,
      box: { ...this.box! },
      midX: (p.x + q.x) / 2,
      midY: (p.y + q.y) / 2,
      spread: Math.hypot(q.x - p.x, q.y - p.y),
    };
  }

  /**
   * Two fingers moved: the drawing is scaled by how far apart they are now
   * against how far apart they were, and the point of the drawing that was
   * between them stays between them. So spreading zooms in about the
   * midpoint, and moving both the same way pans by that much.
   */
  private applyPinch(): void {
    const pinch = this.pinch!;
    const p = this.fingers.get(pinch.a);
    const q = this.fingers.get(pinch.b);
    if (!p || !q) {
      return;
    }
    const rect = this.host.getBoundingClientRect();
    const spread = Math.hypot(q.x - p.x, q.y - p.y);
    // Two fingers that landed on one point have no spread to compare with:
    // they pan, and zoom nothing.
    const scale = DrawingView.unitsPerPixel(pinch.box, rect);
    const factor = this.zoomWithin(pinch.spread >= 1 ? pinch.spread / Math.max(spread, 1) : 1, scale, rect);
    // As the wheel has it: the box is centred in the area along its looser side.
    const offsetX = (rect.width * scale - pinch.box.width) / 2;
    const offsetY = (rect.height * scale - pinch.box.height) / 2;
    // The point of the drawing that was between the fingers as they began...
    const px = pinch.box.x - offsetX + (pinch.midX - rect.left) * scale;
    const py = pinch.box.y - offsetY + (pinch.midY - rect.top) * scale;
    // ...is put between them where they are now, at the new scale.
    const midX = (p.x + q.x) / 2;
    const midY = (p.y + q.y) / 2;
    this.box = {
      x: px + offsetX * factor - (midX - rect.left) * scale * factor,
      y: py + offsetY * factor - (midY - rect.top) * scale * factor,
      width: pinch.box.width * factor,
      height: pinch.box.height * factor,
    };
    this.moveBox();
  }
}
