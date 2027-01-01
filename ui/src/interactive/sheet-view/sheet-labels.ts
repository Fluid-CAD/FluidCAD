import { AngularDimensions } from '../../../../lib/drafting/angular-dimension';
import { labelAttach, labelCoordsForCenter, labelCoordsOf, placedDimension, readingSide } from '../../../../lib/drafting/dimension-label';
import type { ArcStretch, DimensionFrame, LabelCoords, RadialFrame } from '../../../../lib/drafting/dimension-label';
import type { FramedDimension } from '../../../../lib/drafting/dimension-frame';
import { LinearDimensions } from '../../../../lib/drafting/linear-dimension';
import { RadialDimensions } from '../../../../lib/drafting/radial-dimension';
import { add, norm, perp, scale, sub } from '../../../../lib/drafting/vec2';
import type { Vec2 } from '../../../../lib/drafting/vec2';
import type { DimensionStyle } from '../../../../lib/dist/io/drawing/sheet-style';

/** What the pane draws over the page for a dimension that is not the page's yet, in paper millimetres, Y up. */
export type OverlayShape =
  | { kind: 'line'; a: Vec2; b: Vec2 }
  | { kind: 'arc'; arc: ArcStretch }
  | { kind: 'fill'; outline: Vec2[] }
  /** `at` is the point the text is set by: `align` the end of its line, `valign` its height. `rotation` in radians, counter-clockwise. */
  | { kind: 'text'; text: string; at: Vec2; height: number; rotation: number; align: 'left' | 'center' | 'right'; valign: 'baseline' | 'middle' };

/** How wide a capital of a value is to its height, near enough for a value carried by the cursor: the engine measures the font, the page does not load it. */
const WIDTH_PER_HEIGHT = 0.76;
/** Below this a length is nothing. */
const EPS = 1e-9;
/** An angle's arc is not pulled tighter round its corner than this, in paper millimetres. */
const MIN_ARC_MM = 2;

/**
 * The page's half of `.labelAt(u, v)` on a sheet: where a value's text is
 * for a placement, which placement puts it under the cursor, and what a
 * dimension carried by the cursor draws. The frames and the layouts are the
 * engine's own (`lib/drafting`), fed the sheet's style, so what follows the
 * cursor is what the render draws once the placement is written.
 *
 * A value is carried by the middle of its text. In a span and an angular
 * frame that is `labelCoordsForCenter` with the sheet's clearance. In a
 * radial frame a sheet sets the value on the side of its leader it is read
 * from ({@link readingSide}), where `labelCoordsForCenter` — the sketcher's —
 * has it always on the leader's counter-clockwise side: the inverse is
 * written here for the sheet's rule.
 */
export class SheetLabels {
  /** How far the middle of a value's text is off the point it attaches at: nothing for a value set upright in a break of its line. */
  static clearance(style: DimensionStyle): number {
    return style.text === 'horizontal' ? 0 : style.textGap + style.textHeight / 2;
  }

  /** How wide `text` is as a value, near enough to draw it before the engine has measured it. */
  static widthOf(text: string, style: DimensionStyle): number {
    return [...text].length * style.textHeight * WIDTH_PER_HEIGHT;
  }

  /**
   * Where the middle of a value's text is for the placement `coords`; null
   * for a placement that draws nothing (an angle's value on its corner).
   */
  static centerOf(frame: DimensionFrame, coords: LabelCoords, style: DimensionStyle, textWidth = 0): Vec2 | null {
    const placed = placedDimension(frame, coords);
    if (!placed) {
      return null;
    }
    const clearance = SheetLabels.clearance(style);
    if (frame.type === 'radial') {
      if (style.text === 'horizontal') {
        // Upright: on the line inside the circle, beside a level landing outside it.
        if (norm(coords) <= frame.radius + EPS) {
          return placed.attach;
        }
        const side = placed.along[0] < -EPS ? -1 : 1;
        return [placed.attach[0] + side * (style.leaderLanding + style.textGap + textWidth / 2), placed.attach[1]];
      }
      const n = perp(placed.along);
      return add(placed.attach, scale(n, readingSide(n) * clearance));
    }
    return add(placed.attach, scale(placed.push, clearance));
  }

  /**
   * The placement that sets the middle of a value's text on `center`: the
   * text follows the cursor and its line, leader or arc trails behind it.
   * The inverse of {@link centerOf} wherever the dimension can be drawn;
   * nearer its centre or corner than its text can be, the nearest placement
   * that can.
   */
  static coordsForCenter(frame: DimensionFrame, center: Vec2, style: DimensionStyle, textWidth = 0): LabelCoords {
    const clearance = SheetLabels.clearance(style);
    if (frame.type === 'radial') {
      return SheetLabels.radialCoords(frame, center, style, clearance, textWidth);
    }
    return labelCoordsForCenter(frame, center, { clearance: () => clearance, minArcRadius: MIN_ARC_MM });
  }

  /**
   * A radial value's placement for the middle of its text. Lying along its
   * leader it sits `k` off the leader on its reading side: the leader's
   * bearing is the text's turned by atan(k / reach) towards that side, and
   * which side that is depends on the bearing itself — to the right of the
   * centre the value is above its leader, to its left below. Each side is
   * tried, and the one that lands the text on `center` is kept. Straight
   * above the centre both do, and the first is kept; in the narrow wedge
   * straight below it neither does — the side flips away from the text on
   * either hand — and the one that lands the text nearer is.
   */
  private static radialCoords(frame: RadialFrame, center: Vec2, style: DimensionStyle, k: number, textWidth: number): LabelCoords {
    const rel = sub(center, frame.center);
    const length = norm(rel);
    if (length < EPS) {
      return [0, 0];
    }
    if (style.text === 'horizontal') {
      if (length <= frame.radius + EPS) {
        return rel;
      }
      // Beside a level landing: the leader's elbow is that much nearer the circle than the text's middle.
      const side = rel[0] < 0 ? -1 : 1;
      const elbow: Vec2 = [rel[0] - side * (style.leaderLanding + style.textGap + textWidth / 2), rel[1]];
      return norm(elbow) > frame.radius + EPS && (elbow[0] < -EPS ? -1 : 1) === side ? elbow : scale(rel, (frame.radius + EPS * 10) / length);
    }
    const reach = Math.sqrt(Math.max(length * length - k * k, 0));
    if (reach < EPS) {
      return [0, 0];
    }
    const bearing = Math.atan2(rel[1], rel[0]);
    let best: { coords: LabelCoords; miss: number } | null = null;
    for (const side of [1, -1]) {
      const angle = bearing - side * Math.atan2(k, reach);
      const coords: LabelCoords = [Math.cos(angle) * reach, Math.sin(angle) * reach];
      const landed = SheetLabels.centerOf(frame, coords, style);
      const miss = landed ? norm(sub(landed, center)) : Infinity;
      if (!best || miss < best.miss - EPS) {
        best = { coords, miss };
      }
    }
    return best!.coords;
  }

  /** A placement as it is written: to whole millimetres when `whole`, else to a hundredth. */
  static written(coords: LabelCoords, whole: boolean): LabelCoords {
    const round = (value: number) => (whole ? Math.round(value) : Math.round(value * 100) / 100) + 0;
    return [round(coords[0]), round(coords[1])];
  }

  /** The point of the paper a placement names: where the value attaches. */
  static attachOf(frame: DimensionFrame, coords: LabelCoords): Vec2 {
    return labelAttach(frame, coords);
  }

  /** A point of the paper as a placement. */
  static coordsOf(frame: DimensionFrame, attach: Vec2): LabelCoords {
    return labelCoordsOf(frame, attach);
  }

  /**
   * Everything a dimension placed at `label` draws, by the engine's own
   * layouts: its lines, arcs, arrowheads and value. Empty for a placement
   * that cannot be drawn. `framed` with the lines behind a span's ends or an
   * angle's rays draws the extension lines from them; a bare frame — a
   * dimension already on the sheet, being dragged — from the span's ends.
   */
  static shapes(framed: FramedDimension | { frame: DimensionFrame }, label: LabelCoords, text: string, style: DimensionStyle): OverlayShape[] {
    const textWidth = SheetLabels.widthOf(text, style);
    const shapes: OverlayShape[] = [];
    const line = ([a, b]: [Vec2, Vec2]) => shapes.push({ kind: 'line', a, b });
    const frame = framed.frame;
    if (frame.type === 'span') {
      const edges = framed as Extract<FramedDimension, { frame: { type: 'span' } }>;
      const layout = LinearDimensions.layout({
        frame, label, textWidth, style,
        ...(edges.fromEdge ? { fromEdge: edges.fromEdge } : {}),
        ...(edges.toEdge ? { toEdge: edges.toEdge } : {}),
      });
      if (!layout) {
        return [];
      }
      [...layout.extensions, ...layout.lines].forEach(line);
      layout.arrows.forEach(outline => shapes.push({ kind: 'fill', outline }));
      shapes.push({ kind: 'text', text, at: layout.text.at, height: style.textHeight, rotation: layout.text.rotation, align: 'center', valign: layout.text.valign });
      return shapes;
    }
    if (frame.type === 'radial') {
      const layout = RadialDimensions.layout({ frame, label, textWidth, style });
      if (!layout) {
        return [];
      }
      layout.lines.forEach(line);
      layout.arcs.forEach(arc => shapes.push({ kind: 'arc', arc }));
      layout.arrows.forEach(outline => shapes.push({ kind: 'fill', outline }));
      shapes.push({ kind: 'text', text, at: layout.text.at, height: style.textHeight, rotation: layout.text.rotation, align: layout.text.align, valign: layout.text.valign });
      return shapes;
    }
    const rays = (framed as Extract<FramedDimension, { frame: { type: 'angular' } }>).rays
      // Without the lines behind the rays nothing says where an extension line would start: none is drawn.
      ?? [[-Infinity, Infinity], [-Infinity, Infinity]];
    const layout = AngularDimensions.layout({ frame, label, rays, textWidth, style });
    if (!layout) {
      return [];
    }
    layout.extensions.forEach(line);
    layout.arcs.forEach(arc => shapes.push({ kind: 'arc', arc }));
    layout.arrows.forEach(outline => shapes.push({ kind: 'fill', outline }));
    shapes.push({ kind: 'text', text, at: layout.text.at, height: style.textHeight, rotation: layout.text.rotation, align: 'center', valign: layout.text.valign });
    return shapes;
  }

  /**
   * A value as a dimension to be states it, near enough until the engine
   * does: to two decimals without the zeros that say nothing, the style's
   * mark before them, a Ø or an R before a diameter or a radius, a degree
   * sign after an angle.
   */
  static valueText(kind: 'linear' | 'diameter' | 'radius' | 'angle', value: number, style?: Pick<DimensionStyle, 'decimalSeparator'>): string {
    const rounded = Number(Number(value.toPrecision(12)).toFixed(2));
    const number = String(rounded === 0 ? 0 : rounded).replace('.', style?.decimalSeparator ?? '.');
    return kind === 'diameter' ? `Ø${number}` : kind === 'radius' ? `R${number}` : kind === 'angle' ? `${number}°` : number;
  }
}
