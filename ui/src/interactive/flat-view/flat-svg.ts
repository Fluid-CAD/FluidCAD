import type { FlatBendView, FlatPatternView, FlatPoint } from '../../api';

/** A region of the flat the panes light up together: a wall or a bend, by its id. */
export type FlatRegion = { kind: 'wall' | 'bend'; id: number };

/** What the drawing shows besides the flat itself. */
export type FlatSvgOptions = {
  /** The tangent lines where each bend's strip starts and ends. */
  extents: boolean;
  /** The region drawn lit (hovered in either pane); null for none. */
  highlight: FlatRegion | null;
};

/** The viewBox the drawing is seen through, in the flat's own unit with y down. */
export type FlatViewBox = { x: number; y: number; width: number; height: number };

/** The colours of the bend lines: the legend draws the same. */
export const FLAT_COLORS = {
  up: '#3b8fd9',
  down: '#e5484d',
  extent: '#8a8f98',
  edge: 'currentColor',
  fill: 'rgba(77,165,223,0.10)',
  lit: 'rgba(77,165,223,0.38)',
  fixed: '#4DA5DF',
} as const;

/** The theme's page colour, behind a tag's number and in the pin's eye. */
const PAGE = 'var(--color-base-100, #1e1e1e)';

/** Decimals a dimension is written with. */
const DIMENSION_DECIMALS = 2;

/** Pixels kept clear round the flat when it is fitted: the height's dimension on the left, the width's and the legend below. */
export type FlatFitPadding = { left: number; right: number; top: number; bottom: number };
export const FIT_PADDING: FlatFitPadding = { left: 48, right: 24, top: 24, bottom: 72 };

/**
 * The flat pane's drawing as SVG markup, seen from above with the fixed face
 * on the bench (the view's frame is the engine's: x to the right, y up, the
 * flat's lower-left corner at the origin). SVG's y runs down, so every point
 * is drawn at `(x, height - y)`.
 *
 * Two layers: {@link geometry} — the flat, its regions (each a path tagged
 * `data-kind`/`data-id`, which is how a hover finds its wall or bend), the
 * outline, the cuts, the bend lines and the extents, all in the flat's unit
 * with strokes that do not scale; and {@link labels} — the bend numbers, the
 * Fixed pin and the overall dimensions — sized in screen pixels, so they are
 * drawn again whenever the zoom changes (`unitsPerPixel`).
 */
export class FlatSvg {
  /** The box the drawing area shows the whole flat in, its pixels `pad` clear of the flat on each side. */
  static fitBox(view: FlatPatternView, pixels: { width: number; height: number }, pad: FlatFitPadding = FIT_PADDING): FlatViewBox {
    const width = Math.max(view.size?.width ?? 1, 1e-6);
    const height = Math.max(view.size?.height ?? 1, 1e-6);
    const pxWidth = pixels.width > 0 ? pixels.width : 600;
    const pxHeight = pixels.height > 0 ? pixels.height : 400;
    // The room the drawing has once the dimensions and the legend have theirs, in pixels.
    const roomX = Math.max(pxWidth - pad.left - pad.right, 24);
    const roomY = Math.max(pxHeight - pad.top - pad.bottom, 24);
    const unitsPerPixel = Math.max(width / roomX, height / roomY);
    // Centred in that room; the box is the whole drawing area (the SVG's y runs down, the flat from 0 to its height).
    const x = -pad.left * unitsPerPixel - (roomX * unitsPerPixel - width) / 2;
    const y = -pad.top * unitsPerPixel - (roomY * unitsPerPixel - height) / 2;
    return { x, y, width: pxWidth * unitsPerPixel, height: pxHeight * unitsPerPixel };
  }

  /** The flat, its regions, outline, cuts, bend lines and (when asked) extents. */
  static geometry(view: FlatPatternView, options: FlatSvgOptions): string {
    const h = view.size?.height ?? 0;
    const parts: string[] = [];
    parts.push(`<path data-ref="flat-fill" d="${FlatSvg.pathOf(view.loops, h)}" fill="${FLAT_COLORS.fill}" fill-rule="evenodd" stroke="none"/>`);
    for (const wall of view.walls) {
      parts.push(FlatSvg.region('wall', wall.id, wall.loops, h, options.highlight));
    }
    for (const bend of view.bends) {
      parts.push(FlatSvg.region('bend', bend.id, bend.loops, h, options.highlight));
    }
    parts.push(`<path data-ref="flat-outline" d="${FlatSvg.pathOf(view.loops, h)}" fill="none" stroke="${FLAT_COLORS.edge}" stroke-width="1.25" vector-effect="non-scaling-stroke" stroke-linejoin="round" pointer-events="none"/>`);
    if (view.cuts.length > 0) {
      parts.push(`<path data-ref="flat-cuts" d="${FlatSvg.linesOf(view.cuts, h)}" fill="none" stroke="${FLAT_COLORS.edge}" stroke-width="1.25" vector-effect="non-scaling-stroke" pointer-events="none"/>`);
    }
    if (options.extents) {
      const extents = view.bends.flatMap(bend => bend.extents);
      if (extents.length > 0) {
        parts.push(`<path data-ref="flat-extents" d="${FlatSvg.linesOf(extents, h)}" fill="none" stroke="${FLAT_COLORS.extent}" stroke-width="0.75" vector-effect="non-scaling-stroke" pointer-events="none"/>`);
      }
    }
    for (const bend of view.bends) {
      const color = bend.direction === 'up' ? FLAT_COLORS.up : FLAT_COLORS.down;
      const dash = bend.direction === 'up' ? '' : ' stroke-dasharray="7 4"';
      parts.push(`<path data-ref="flat-bend-line" data-id="${bend.id}" data-direction="${bend.direction}" d="${FlatSvg.linesOf(bend.lines, h)}" fill="none" stroke="${color}" stroke-width="1.6"${dash} vector-effect="non-scaling-stroke" pointer-events="none"/>`);
    }
    return parts.join('');
  }

  /**
   * The bend numbers (a tag on each bend's longest line), the Fixed pin on
   * the fixed wall and the overall width and height, each `unitsPerPixel`
   * sized so it reads the same at any zoom. A tag is the page's colour
   * ringed in its bend's; the tag of a lit bend is filled with it.
   */
  static labels(view: FlatPatternView, unitsPerPixel: number, highlight: FlatRegion | null = null): string {
    const h = view.size?.height ?? 0;
    const px = (n: number) => n * unitsPerPixel;
    const parts: string[] = [];
    const font = px(11);

    for (const bend of view.bends) {
      const at = FlatSvg.tagPoint(bend);
      if (!at) {
        continue;
      }
      const color = bend.direction === 'up' ? FLAT_COLORS.up : FLAT_COLORS.down;
      const lit = highlight?.kind === 'bend' && highlight.id === bend.id;
      const [x, y] = [at[0], h - at[1]];
      parts.push(`<g data-ref="flat-bend-tag" data-id="${bend.id}" pointer-events="none"${lit ? ' data-lit="true"' : ''}>`
        + `<circle cx="${n(x)}" cy="${n(y)}" r="${n(px(9))}" fill="${lit ? color : PAGE}" stroke="${color}" stroke-width="${n(px(1.5))}"/>`
        + `<text x="${n(x)}" y="${n(y)}" font-size="${n(font)}" text-anchor="middle" dominant-baseline="central" fill="${lit ? '#ffffff' : 'currentColor'}" font-weight="600">${bend.number}</text>`
        + '</g>');
    }

    const fixed = view.walls.find(wall => wall.id === view.fixed.wall);
    if (fixed && fixed.loops.length > 0) {
      const [cx, cy] = FlatSvg.pinPoint(fixed.loops);
      const [x, y] = [cx, h - cy];
      const r = px(6);
      parts.push(`<g data-ref="flat-fixed-pin" pointer-events="none">`
        + `<path d="M ${n(x)} ${n(y)} L ${n(x - r * 0.75)} ${n(y - r * 1.6)} A ${n(r)} ${n(r)} 0 1 1 ${n(x + r * 0.75)} ${n(y - r * 1.6)} Z" fill="${FLAT_COLORS.fixed}" stroke="none"/>`
        + `<circle cx="${n(x)}" cy="${n(y - r * 2.1)}" r="${n(r * 0.42)}" fill="${PAGE}"/>`
        + `<text x="${n(x + px(10))}" y="${n(y - r * 2.1)}" font-size="${n(font)}" dominant-baseline="central" fill="${FLAT_COLORS.fixed}" font-weight="600">Fixed</text>`
        + '</g>');
    }

    if (view.size) {
      const { width, height } = view.size;
      const gap = px(18);
      const tick = px(5);
      // The width, under the flat.
      const yw = h + gap;
      parts.push(`<g data-ref="flat-dimension" data-axis="x" pointer-events="none" stroke="currentColor" stroke-opacity="0.55" fill="currentColor">`
        + `<line x1="0" y1="${n(h + px(4))}" x2="0" y2="${n(yw + tick)}" stroke-width="${n(px(1))}"/>`
        + `<line x1="${n(width)}" y1="${n(h + px(4))}" x2="${n(width)}" y2="${n(yw + tick)}" stroke-width="${n(px(1))}"/>`
        + `<line x1="0" y1="${n(yw)}" x2="${n(width)}" y2="${n(yw)}" stroke-width="${n(px(1))}"/>`
        + `<text x="${n(width / 2)}" y="${n(yw + px(13))}" font-size="${n(font)}" text-anchor="middle" stroke="none" fill-opacity="0.85">${FlatSvg.length(width)}</text>`
        + '</g>');
      // The height, left of it.
      const xh = -gap;
      parts.push(`<g data-ref="flat-dimension" data-axis="y" pointer-events="none" stroke="currentColor" stroke-opacity="0.55" fill="currentColor">`
        + `<line x1="${n(-px(4))}" y1="0" x2="${n(xh - tick)}" y2="0" stroke-width="${n(px(1))}"/>`
        + `<line x1="${n(-px(4))}" y1="${n(h)}" x2="${n(xh - tick)}" y2="${n(h)}" stroke-width="${n(px(1))}"/>`
        + `<line x1="${n(xh)}" y1="0" x2="${n(xh)}" y2="${n(h)}" stroke-width="${n(px(1))}"/>`
        + `<text x="${n(xh - px(6))}" y="${n(h / 2)}" font-size="${n(font)}" text-anchor="middle" stroke="none" fill-opacity="0.85" transform="rotate(-90 ${n(xh - px(6))} ${n(h / 2)})">${FlatSvg.length(height)}</text>`
        + '</g>');
    }
    return parts.join('');
  }

  /** The region under a pointer: the region path an event landed on, else null. */
  static regionOf(target: EventTarget | null): FlatRegion | null {
    const el = target as Element | null;
    const path = el?.closest?.('[data-region]');
    if (!path) {
      return null;
    }
    const kind = path.getAttribute('data-region');
    const id = Number(path.getAttribute('data-id'));
    return (kind === 'wall' || kind === 'bend') && Number.isInteger(id) ? { kind, id } : null;
  }

  /** A length as the drawing writes it: two decimals, trailing zeros dropped. */
  static length(value: number): string {
    return String(Number(value.toFixed(DIMENSION_DECIMALS)));
  }

  /** The `d` of closed loops, flipped to SVG's y down. */
  static pathOf(loops: FlatPoint[][], height: number): string {
    return loops
      .filter(loop => loop.length > 1)
      .map(loop => `M ${loop.map(([x, y]) => `${n(x)} ${n(height - y)}`).join(' L ')} Z`)
      .join(' ');
  }

  /** The `d` of open polylines, flipped to SVG's y down. */
  static linesOf(lines: FlatPoint[][], height: number): string {
    return lines
      .filter(line => line.length > 1)
      .map(line => `M ${line.map(([x, y]) => `${n(x)} ${n(height - y)}`).join(' L ')}`)
      .join(' ');
  }

  private static region(kind: 'wall' | 'bend', id: number, loops: FlatPoint[][], height: number, highlight: FlatRegion | null): string {
    const lit = highlight !== null && highlight.kind === kind && highlight.id === id;
    return `<path data-region="${kind}" data-id="${id}" d="${FlatSvg.pathOf(loops, height)}" fill="${lit ? FLAT_COLORS.lit : 'transparent'}" fill-rule="evenodd" stroke="none"${lit ? ' data-lit="true"' : ''}/>`;
  }

  /** Where a bend's number sits: the middle of its longest line. */
  private static tagPoint(bend: FlatBendView): FlatPoint | null {
    let best: FlatPoint[] | null = null;
    let bestLength = -1;
    for (const line of bend.lines) {
      const length = FlatSvg.polylineLength(line);
      if (length > bestLength) {
        best = line;
        bestLength = length;
      }
    }
    if (!best || best.length === 0) {
      return null;
    }
    let walked = 0;
    for (let i = 1; i < best.length; i++) {
      const [ax, ay] = best[i - 1];
      const [bx, by] = best[i];
      const step = Math.hypot(bx - ax, by - ay);
      if (walked + step >= bestLength / 2 && step > 0) {
        const t = (bestLength / 2 - walked) / step;
        return [ax + (bx - ax) * t, ay + (by - ay) * t];
      }
      walked += step;
    }
    return best[0];
  }

  private static polylineLength(line: FlatPoint[]): number {
    let length = 0;
    for (let i = 1; i < line.length; i++) {
      length += Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]);
    }
    return length;
  }

  /** The area centroid of a closed loop; its first point for a loop with no area. */
  /**
   * Where the Fixed pin goes on a wall: its outline's centroid, or — when
   * that falls in a hole or outside an L-shaped wall — the nearest point on
   * a few steps up and down from it that lies on the material.
   */
  static pinPoint(loops: FlatPoint[][]): FlatPoint {
    const [cx, cy] = FlatSvg.centroid(loops[0]);
    const ys = loops[0].map(point => point[1]);
    const span = Math.max(...ys) - Math.min(...ys);
    for (const step of [0, 0.15, -0.15, 0.3, -0.3, 0.42, -0.42]) {
      const candidate: FlatPoint = [cx, cy + step * span];
      if (FlatSvg.onMaterial(candidate, loops)) {
        return candidate;
      }
    }
    return [cx, cy];
  }

  /** Whether a point lies on the material of loops read even-odd (the outline and its holes). */
  static onMaterial([x, y]: FlatPoint, loops: FlatPoint[][]): boolean {
    let inside = false;
    for (const loop of loops) {
      for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
        const [xi, yi] = loop[i];
        const [xj, yj] = loop[j];
        if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
          inside = !inside;
        }
      }
    }
    return inside;
  }

  static centroid(loop: FlatPoint[]): FlatPoint {
    let area = 0;
    let cx = 0;
    let cy = 0;
    for (let i = 0; i < loop.length; i++) {
      const [x0, y0] = loop[i];
      const [x1, y1] = loop[(i + 1) % loop.length];
      const cross = x0 * y1 - x1 * y0;
      area += cross;
      cx += (x0 + x1) * cross;
      cy += (y0 + y1) * cross;
    }
    if (Math.abs(area) < 1e-12) {
      return loop[0] ?? [0, 0];
    }
    return [cx / (3 * area), cy / (3 * area)];
  }
}

/** A coordinate as written into the markup. */
function n(value: number): string {
  return String(Math.round(value * 1e4) / 1e4);
}
