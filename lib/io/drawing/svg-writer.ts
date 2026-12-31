import type { LengthUnit } from "../../units/units.js";
import { MM_PER_UNIT } from "../../units/units.js";
import type { Curve2D, Drawing2D, DrawingLayer, DrawingSource, Vec2, WrittenLayer } from "./drawing.js";
import { Curves, DRAWING_TOLERANCE_MM, DrawingLayers } from "./drawing.js";
import type { Sheet } from "./sheet.js";
import { Sheets } from "./sheet.js";
import { Aci } from "./aci.js";
import { BSplineCurve2D } from "./bspline.js";
import { DrawingCleanup } from "./cleanup.js";
import type { DrawingChain, DrawingChainItem } from "./cleanup.js";

/** What an SVG is drawn with; both are millimetres on paper, whatever the document's unit. */
export interface SvgWriterOptions {
  /** The width visible edges are stroked with. Hidden and tangent edges take half of it. */
  strokeWidth?: number;
  /** The blank band kept around the drawing. */
  margin?: number;
  /** The document's `<title>` — "Top view". Without one the file is titled "Drawing". */
  title?: string;
}

/** What a sheet's SVG is drawn with. */
export interface SvgSheetOptions {
  /**
   * The width visible edges are stroked with, in millimetres on the paper
   * at every scale. Hidden and tangent edges take half of it.
   */
  strokeWidth?: number;
  /** The document's `<title>`. Without one, the sheet's name, else "Sheet". */
  title?: string;
}

export const SVG_DEFAULT_STROKE_WIDTH_MM = 0.25;
export const SVG_DEFAULT_MARGIN_MM = 5;

/** The unit `width` and `height` are given in: millimetres for a metric document, inches for an imperial one. */
const PAGE_UNIT: Record<LengthUnit, 'mm' | 'in'> = { mm: 'mm', cm: 'mm', m: 'mm', in: 'in', ft: 'in' };
const MM_PER_PAGE_UNIT = { mm: 1, in: 25.4 } as const;

/** A model view's layers as a drawing program lists them, when their style gives no `label`. */
const LAYER_LABELS: ReadonlyMap<DrawingLayer, string> = new Map([['visible', 'Visible'], ['tangent', 'Tangent'], ['hidden', 'Hidden']]);

/**
 * The built-in kinds of line stroked at half the width, when their style
 * does not say (`thin`): what is behind, beside or around the main lines.
 */
const THIN_LAYERS: ReadonlySet<DrawingLayer> = new Set(['tangent', 'hidden', 'bend-extent']);

/**
 * Each broken line type's dashes and gaps, in visible stroke widths: a
 * hidden or dashed line 3 mm and 1 mm at the default width, a chain 6, 1,
 * 1, 1.
 */
const DASH_WIDTHS: Record<'hidden' | 'dashed' | 'chain', number[]> = { hidden: [12, 4], dashed: [12, 4], chain: [24, 4, 4, 4] };

/**
 * Decimals a length is written with, per unit — the same physical fineness
 * in each: a ten-millionth of a millimetre. That is a hundred times finer
 * than the distance under which the drawing takes two points for one, and
 * coarse enough that the kernel's own rounding (a 15 that comes out as
 * 14.999999998) is written as the 15 it is. Trailing zeros are trimmed.
 */
const DECIMALS: Record<LengthUnit | 'deg', number> = { mm: 7, cm: 8, m: 10, in: 9, ft: 10, deg: 9 };

/**
 * The longest sweep one `A` command is given. An SVG arc is stated by its
 * two ends and its radii, and a reader works the centre out from them: near
 * a half turn that centre swings wildly with the last written decimal (two
 * ends a hair less than a diameter apart leave it anywhere along the
 * bisector). A third of a turn keeps it as exact as the ends are, and means
 * the large-arc flag is never needed.
 */
const MAX_ARC_SWEEP = (2 * Math.PI) / 3;

type BSpline = Extract<Curve2D, { kind: 'bspline' }>;

/** Model → SVG user space: X as it is, Y measured down from the drawing's top. */
type Flip = (p: Vec2) => Vec2;

/** A length of the drawing as text, at its unit's decimals. */
type Format = (value: number) => string;

/**
 * A `Drawing2D` as an SVG document.
 *
 * - **Size.** One user unit is one document unit: the `viewBox` is the
 *   drawing's bounds plus the margin, in the document's unit, and `width` /
 *   `height` give the same box its physical size (mm for a metric document,
 *   in for an imperial one). A 40 mm edge is 40 units long and prints 40 mm.
 * - **Y flip in the numbers.** SVG's Y runs down the page, the drawing's up.
 *   Every Y is written as `top − y` (and each arc's sweep flag turned to
 *   match) rather than put right by a `transform`: cutting software reads
 *   plain coordinates most reliably. X is the model's own.
 * - **Layers** are one `<g>` each — `hidden`, `tangent`, `visible`, in that
 *   order so the visible edges paint last; any drawing's in its layer order
 *   reversed — carrying Inkscape's layer attributes and nothing but
 *   presentation attributes: no `<style>`, no script, nothing fetched. The
 *   file is safe behind an `<img>`. A layer's style may ask for a `label`
 *   and a `thin` stroke.
 * - **Curves** are native: one `<path>` per chain (`L`, `A`, `Q`, `C`,
 *   a loop closed with `Z`), a lone circle a `<circle>`. A spline of degree three
 *   or less is its exact Bézier segments; a higher or rational one is first
 *   brought to the cubic within the drawing's own tolerance of it.
 *
 * The output depends on nothing but the drawing and the options: the same
 * drawing is the same bytes.
 */
export class SvgWriter {
  static write(drawing: Drawing2D, options: SvgWriterOptions = {}): string {
    const strokeMm = options.strokeWidth ?? SVG_DEFAULT_STROKE_WIDTH_MM;
    const marginMm = options.margin ?? SVG_DEFAULT_MARGIN_MM;
    if (!Number.isFinite(strokeMm) || strokeMm <= 0) {
      throw new Error(`SVG stroke width must be a positive number of millimetres, got ${strokeMm}`);
    }
    if (!Number.isFinite(marginMm) || marginMm < 0) {
      throw new Error(`SVG margin must be zero or a positive number of millimetres, got ${marginMm}`);
    }
    SvgWriter.checkSplines(drawing);

    const mmPerUnit = MM_PER_UNIT[drawing.unit];
    const stroke = strokeMm / mmPerUnit;
    const margin = marginMm / mmPerUnit;
    const tolerance = Curves.tolerance(drawing.unit, DRAWING_TOLERANCE_MM);

    // An empty drawing is a blank page of margins around the origin.
    const bounds = drawing.bounds ?? Curves.boundsOf(drawing.entities) ?? { min: { x: 0, y: 0 }, max: { x: 0, y: 0 } };
    const top = bounds.max.y;
    const flip: Flip = (p) => ({ x: p.x, y: top - p.y });
    let left = bounds.min.x - margin;
    let upper = -margin;
    let width = bounds.max.x - bounds.min.x + 2 * margin;
    let height = bounds.max.y - bounds.min.y + 2 * margin;
    // A box with no width or height renders nothing at all (a lone
    // horizontal line with no margin): give it the stroke it is drawn with.
    if (!(width >= stroke)) {
      left -= (stroke - width) / 2;
      width = stroke;
    }
    if (!(height >= stroke)) {
      upper -= (stroke - height) / 2;
      height = stroke;
    }

    const pageUnit = PAGE_UNIT[drawing.unit];
    const toPage = mmPerUnit / MM_PER_PAGE_UNIT[pageUnit];
    const n = (value: number) => SvgWriter.number(value, DECIMALS[drawing.unit]);
    const page = (value: number) => SvgWriter.number(value, DECIMALS[pageUnit]);
    const lines: string[] = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" version="1.1"'
        + ` width="${page(width * toPage)}${pageUnit}" height="${page(height * toPage)}${pageUnit}"`
        + ` viewBox="${n(left)} ${n(upper)} ${n(width)} ${n(height)}">`,
      `  <title>${SvgWriter.escape(options.title ?? 'Drawing')}</title>`,
    ];

    const chains = DrawingCleanup.chain(drawing.entities, tolerance, DrawingLayers.order(drawing));
    // One group per layer, painted back to front: what wins an overlap goes
    // on last. A kind of line with a named style is on the layer of that
    // name, with the kinds that share it; a model view's are its own.
    const written = DrawingLayers.written(drawing);
    const usedIds = new Set<string>();
    for (const layer of [...written].reverse()) {
      const ofLayer = chains.filter((chain) => layer.layers.includes(chain.layer));
      lines.push(`  ${SvgWriter.layerGroup(drawing, layer, stroke, n, usedIds)}`);
      for (const chain of ofLayer) {
        lines.push(`    ${SvgWriter.element(chain, flip, tolerance, n)}`);
      }
      lines.push('  </g>');
    }
    lines.push('</svg>');
    return lines.join('\n') + '\n';
  }

  /**
   * A sheet as one SVG page: the paper, and every view at its place and
   * scale.
   *
   * - **Size.** One user unit is one millimetre of paper: `width` and
   *   `height` are the sheet's, the `viewBox` is `0 0 width height`. A paper
   *   point (x, y) — origin bottom-left, Y up — is written at
   *   (x, height − y); as in {@link write} the flip and the view's scale are
   *   in the numbers, not in a `transform`.
   * - **Paper widths.** Strokes and dashes are millimetres of paper whatever
   *   a view's scale and the model's unit: a hidden line's dashes are as long
   *   at 1:10 as at 1:1.
   * - **Views** are one `<g>` each, in the sheet's order, with the row they
   *   are (`data-view`), their scale (`data-scale`, "1:2"), where the model's
   *   origin is on the paper (`data-at`, "x y" in paper millimetres, Y up)
   *   and the paper millimetres per model unit (`data-factor`). A point of
   *   the page (x, y) is the view's drawing point
   *   ((x − at.x) / factor, (height − y − at.y) / factor).
   * - **Layers** are groups inside their view, as in {@link write}.
   * - **Curves** are one element per entity of the view's drawing, never
   *   chained: each says which entity it is (`data-entity`, its place in the
   *   view's `drawing.entities`), its kind of line (`data-layer`) and, when
   *   the entity has them, its sources (`data-sources`: `body:edge:index` or
   *   `body:face:index`, space separated, a `?` after an ambiguous one). A
   *   pick on the page is a view and an entity, and through the sources an
   *   edge or a face of the model. Round caps and joins make the entities of
   *   one outline meet as a chain's would; a dashed line starts its dashes
   *   anew at each.
   *
   * Nothing is clipped: a view that reaches over the paper's edge is written
   * as it is (`Sheets.bounds` tells). The output depends on nothing but the
   * sheet and the options.
   */
  static writeSheet(sheet: Sheet, options: SvgSheetOptions = {}): string {
    const stroke = options.strokeWidth ?? SVG_DEFAULT_STROKE_WIDTH_MM;
    if (!Number.isFinite(stroke) || stroke <= 0) {
      throw new Error(`SVG stroke width must be a positive number of millimetres, got ${stroke}`);
    }
    Sheets.check(sheet);
    for (const view of sheet.views) {
      SvgWriter.checkSplines(view.drawing);
    }

    const { width, height } = sheet.size;
    const n = (value: number) => SvgWriter.number(value, DECIMALS.mm);
    const flip: Flip = (p) => ({ x: p.x, y: height - p.y });
    const lines: string[] = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" version="1.1"'
        + ` width="${n(width)}mm" height="${n(height)}mm" viewBox="0 0 ${n(width)} ${n(height)}">`,
      `  <title>${SvgWriter.escape(options.title ?? sheet.name ?? 'Sheet')}</title>`,
    ];

    const usedIds = new Set<string>();
    sheet.views.forEach((view, index) => {
      const { drawing } = view;
      const viewId = SvgWriter.uniqueId(`view-${index + 1}`, usedIds);
      lines.push(
        `  <g id="${viewId}" class="view" inkscape:groupmode="layer" inkscape:label="${SvgWriter.escape(view.id)}"`
        + ` data-view="${SvgWriter.escape(view.id)}" data-scale="${SvgWriter.escape(Sheets.scaleText(view.scale))}"`
        + ` data-at="${n(view.at.x)} ${n(view.at.y)}" data-factor="${SvgWriter.number(Sheets.factor(view))}">`,
      );
      // Whether a curve closes, and the cubic a spline is written as, are
      // settled on the drawing at its own tolerance, before the scale: a
      // view is the same curves at every scale, only larger.
      const tolerance = Curves.tolerance(drawing.unit, DRAWING_TOLERANCE_MM);
      const paperTolerance = tolerance * Sheets.factor(view);
      for (const layer of [...DrawingLayers.written(drawing)].reverse()) {
        lines.push(`    ${SvgWriter.layerGroup(drawing, layer, stroke, n, usedIds, `${viewId}-`)}`);
        drawing.entities.forEach((entity, place) => {
          if (!layer.layers.includes(entity.layer)) {
            return;
          }
          const { curve } = entity;
          const written = curve.kind === 'bspline' && (curve.degree > 3 || curve.weights) ? BSplineCurve2D.toCubic(curve, tolerance) : curve;
          const chain: DrawingChain = {
            layer: entity.layer,
            closed: Curves.isClosed(curve, tolerance),
            items: [{ curve: Sheets.curve(view, written), reversed: false }],
          };
          const sources = entity.sources && entity.sources.length > 0
            ? ` data-sources="${entity.sources.map(SvgWriter.source).join(' ')}"`
            : '';
          const attributes = ` data-entity="${place}" data-layer="${SvgWriter.escape(entity.layer)}"${sources}`;
          lines.push(`      ${SvgWriter.element(chain, flip, paperTolerance, n, attributes)}`);
        });
        lines.push('    </g>');
      }
      lines.push('  </g>');
    });
    lines.push('</svg>');
    return lines.join('\n') + '\n';
  }

  /** A source as a sheet's SVG names it: `0:edge:17`, `0:face:3?` for an ambiguous one. */
  private static source(source: DrawingSource): string {
    return `${source.body}:${source.sub.type}:${source.sub.index}${source.ambiguous ? '?' : ''}`;
  }

  private static checkSplines(drawing: Drawing2D): void {
    for (const entity of drawing.entities) {
      if (entity.curve.kind === 'bspline') {
        const invalid = BSplineCurve2D.invalidReason(entity.curve);
        if (invalid) {
          throw new Error(`Cannot write B-spline to SVG: ${invalid}`);
        }
      }
    }
  }

  /**
   * The opening tag of a layer's group: its id (after `prefix`, unique in
   * the file), its label, and the stroke its curves are drawn with — `stroke`
   * is the visible width in user units, which the dashes are counted in.
   */
  private static layerGroup(
    drawing: Drawing2D,
    layer: WrittenLayer,
    stroke: number,
    n: Format,
    usedIds: Set<string>,
    prefix = '',
  ): string {
    const first = layer.layers[0];
    const named = DrawingLayers.ownStyle(drawing, first) !== undefined;
    const id = SvgWriter.uniqueId(prefix + (named ? layer.style.name : first), usedIds);
    const label = layer.style.label ?? (named ? layer.style.name : (LAYER_LABELS.get(first) ?? layer.style.name));
    const thin = layer.style.thin ?? THIN_LAYERS.has(first);
    const layerStroke = thin ? stroke / 2 : stroke;
    const { lineType } = layer.style;
    const dash = lineType === 'continuous'
      ? ''
      : ` stroke-dasharray="${DASH_WIDTHS[lineType].map((widths) => n(stroke * widths)).join(' ')}"`;
    const kinds = named ? ` class="${SvgWriter.escape(layer.layers.join(' '))}"` : '';
    return `<g id="${SvgWriter.escape(id)}"${kinds} inkscape:groupmode="layer" inkscape:label="${SvgWriter.escape(label)}"`
      + ` fill="none" stroke="${Aci.paper(layer.style.color)}" stroke-width="${n(layerStroke)}"`
      + ` stroke-linecap="round" stroke-linejoin="round"${dash}>`;
  }

  /**
   * A number as SVG text: fixed notation to `decimals` places, trailing
   * zeros trimmed, never an exponent, never `-0`. Exposed for the tests.
   */
  static number(value: number, decimals = 9): string {
    if (!Number.isFinite(value)) {
      throw new Error(`Cannot write ${value} to SVG`);
    }
    if (Math.abs(value) >= 1e15) {
      throw new Error(`Cannot write ${value} to SVG: too large for fixed notation`);
    }
    let text = value.toFixed(decimals);
    if (text.includes('.')) {
      text = text.replace(/0+$/, '').replace(/\.$/, '');
    }
    return text === '-0' ? '0' : text;
  }

  private static escape(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  /** An XML id made of a layer name: letters, digits, `-`, `_` and `.` kept, the rest `_`, never starting with a digit, unique in the file. */
  private static uniqueId(name: string, used: Set<string>): string {
    let base = name.replace(/[^A-Za-z0-9_.-]/g, '_');
    if (!/^[A-Za-z_]/.test(base)) {
      base = `layer_${base}`;
    }
    let id = base;
    for (let i = 2; used.has(id); i++) {
      id = `${base}_${i}`;
    }
    used.add(id);
    return id;
  }

  // ─── Elements ───────────────────────────────────────────────────────────

  /** One chain as one element: a lone circle a `<circle>`, anything else a `<path>`. */
  private static element(chain: DrawingChain, flip: Flip, tolerance: number, n: Format, attributes = ''): string {
    const only = chain.items.length === 1 ? chain.items[0].curve : null;
    if (only?.kind === 'circle') {
      const center = flip(only.center);
      return `<circle${attributes} cx="${n(center.x)}" cy="${n(center.y)}" r="${n(only.radius)}"/>`;
    }
    const commands: string[] = [];
    // A loop whose last side is a straight line leaves that side to `Z`,
    // which draws exactly it: back to the start, with a proper corner there.
    const last = chain.items[chain.items.length - 1];
    const closedByLine = chain.closed && chain.items.length > 1 && last.curve.kind === 'line';
    const drawn = closedByLine ? chain.items.slice(0, -1) : chain.items;
    drawn.forEach((item, index) => {
      if (index === 0) {
        const start = flip(SvgWriter.startOf(item));
        commands.push(`M ${n(start.x)} ${n(start.y)}`);
      }
      SvgWriter.draw(commands, item, flip, tolerance, n);
    });
    if (chain.closed) {
      commands.push('Z');
    }
    return `<path${attributes} d="${commands.join(' ')}"/>`;
  }

  /** Where the item starts, walked the way the chain walks it. */
  private static startOf(item: DrawingChainItem): Vec2 {
    const { curve } = item;
    if (curve.kind === 'circle') {
      // Only ever a chain of its own (written as `<circle>`); for completeness, its zero angle.
      return Curves.circlePoint(curve.center, curve.radius, 0);
    }
    const ends = Curves.endpoints(curve)!;
    return item.reversed ? ends[1] : ends[0];
  }

  /** The path commands that draw `item` from where the pen is (its start) to its end. */
  private static draw(commands: string[], item: DrawingChainItem, flip: Flip, tolerance: number, n: Format): void {
    const { curve, reversed } = item;
    const lineTo = (p: Vec2) => {
      const q = flip(p);
      commands.push(`L ${n(q.x)} ${n(q.y)}`);
    };
    switch (curve.kind) {
      case 'line':
        lineTo(reversed ? curve.a : curve.b);
        return;
      case 'circle':
        SvgWriter.arcs(commands, n, curve.radius, curve.radius, 0, 0, 2 * Math.PI, reversed, flip,
          (angle) => Curves.circlePoint(curve.center, curve.radius, angle));
        return;
      case 'arc':
        SvgWriter.arcs(commands, n, curve.radius, curve.radius, 0, curve.start, curve.end, reversed, flip,
          (angle) => Curves.circlePoint(curve.center, curve.radius, angle));
        return;
      case 'ellipse': {
        const rx = Math.hypot(curve.major.x, curve.major.y);
        SvgWriter.arcs(commands, n, rx, rx * curve.ratio, Math.atan2(curve.major.y, curve.major.x), curve.start, curve.end, reversed, flip,
          (t) => Curves.ellipsePoint(curve, t));
        return;
      }
      case 'bspline':
        SvgWriter.beziers(commands, curve, reversed, flip, tolerance, n);
        return;
      case 'polyline': {
        // A closed polyline is a chain of its own: its last side is the path's `Z`.
        const points = reversed ? [...curve.points].reverse() : curve.points;
        for (const point of points.slice(1)) {
          lineTo(point);
        }
        return;
      }
    }
  }

  /**
   * `A` commands for a circular or elliptical arc from parameter `start` to
   * `end` (counter-clockwise in the drawing), or back when `reversed`, in
   * pieces of at most {@link MAX_ARC_SWEEP}.
   *
   * `rotation` is the major axis' angle in the drawing; flipped with Y it
   * turns the other way on the page. The sweep flag is SVG's "towards
   * positive angles", which on a page whose Y runs down is clockwise: a
   * drawing's counter-clockwise arc is flag 0, the same arc walked backwards
   * flag 1.
   */
  private static arcs(
    commands: string[],
    n: Format,
    rx: number,
    ry: number,
    rotation: number,
    start: number,
    end: number,
    reversed: boolean,
    flip: Flip,
    at: (parameter: number) => Vec2,
  ): void {
    const sweep = end - start;
    const pieces = Math.max(1, Math.ceil(sweep / MAX_ARC_SWEEP - 1e-9));
    let degrees = (-rotation * 180) / Math.PI;
    // The axis of an ellipse has no direction: keep the angle in (−90°, 90°].
    degrees -= 180 * Math.round(degrees / 180);
    if (degrees <= -90) {
      degrees += 180;
    }
    const flag = reversed ? 1 : 0;
    for (let i = 1; i <= pieces; i++) {
      const f = reversed ? 1 - i / pieces : i / pieces;
      const to = flip(at(start + sweep * f));
      commands.push(`A ${n(rx)} ${n(ry)} ${SvgWriter.number(degrees, DECIMALS.deg)} 0 ${flag} ${n(to.x)} ${n(to.y)}`);
    }
  }

  /**
   * A spline as Bézier commands: exact for a non-rational curve of degree
   * three or less; anything else through the cubic that lies within the
   * drawing's tolerance of it — the distance under which the drawing takes
   * two points for one, so it is the same curve by the drawing's own measure.
   */
  private static beziers(commands: string[], curve: BSpline, reversed: boolean, flip: Flip, tolerance: number, n: Format): void {
    const exact = curve.degree > 3 || curve.weights ? BSplineCurve2D.toCubic(curve, tolerance) : curve;
    let segments = BSplineCurve2D.bezierSegments(exact);
    if (reversed) {
      segments = segments.map((segment) => [...segment].reverse()).reverse();
    }
    const letter = ['', 'L', 'Q', 'C'][exact.degree];
    for (const segment of segments) {
      const points = segment.slice(1).map(flip);
      commands.push(`${letter} ${points.map((p) => `${n(p.x)} ${n(p.y)}`).join(' ')}`);
    }
  }
}
