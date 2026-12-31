/** The ground a clamped tooltip keeps from the window's edges, in px. */
const EDGE_PX = 8;

/**
 * Keeps a daisyUI tooltip that hangs under its button (`tooltip
 * tooltip-bottom`, the toolbar's) inside the window. The tooltip is centred
 * on the button, so a sentence under a button near the window's edge runs
 * off it and is cut. Measured as the pointer or the focus comes to the
 * button, the tooltip is moved sideways by what it overhangs
 * (`--tt-shift`, which styles.css adds to its transform under
 * `data-tip-clamped`); its tail stays under the button.
 *
 * Nothing changes for a tooltip that fits: its shift is 0.
 */
export class TooltipClamp {
  /** Clamp the tooltip of `wrap`, the element that wears `tooltip` and `data-tip`. */
  static attach(wrap: HTMLElement): void {
    wrap.dataset.tipClamped = '';
    const place = () => TooltipClamp.place(wrap);
    wrap.addEventListener('pointerenter', place);
    wrap.addEventListener('focusin', place);
  }

  /**
   * The shift, in px, that brings a box `width` wide centred on `center`
   * inside `[EDGE_PX, viewport - EDGE_PX]`: positive to the right. A box
   * wider than the room is laid from the left edge.
   */
  static shift(center: number, width: number, viewport: number): number {
    const left = center - width / 2;
    const right = center + width / 2;
    if (left < EDGE_PX || width > viewport - 2 * EDGE_PX) {
      return EDGE_PX - left;
    }
    return right > viewport - EDGE_PX ? viewport - EDGE_PX - right : 0;
  }

  private static place(wrap: HTMLElement): void {
    const view = wrap.ownerDocument.defaultView;
    if (!view) {
      return;
    }
    const tip = view.getComputedStyle(wrap, '::before');
    const side = (value: string) => parseFloat(value) || 0;
    // The tooltip's own box: its text as wide as it lays out (`max-content`, capped), padding included.
    const width = side(tip.width) + (tip.boxSizing === 'border-box' ? 0 : side(tip.paddingLeft) + side(tip.paddingRight));
    const rect = wrap.getBoundingClientRect();
    const shift = width > 0 ? TooltipClamp.shift(rect.left + rect.width / 2, width, view.innerWidth) : 0;
    wrap.style.setProperty('--tt-shift', `${Math.round(shift)}px`);
  }
}
