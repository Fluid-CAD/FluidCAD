import { Curves } from '../../../../lib/io/drawing/drawing';
import type { SheetEntity } from '../../../../lib/dist/io/drawing/sheet';
import type { OverlayShape } from './sheet-labels';

/** The height of a capital to the size of the font a sheet's text is set in: what turns a stated text height into a `font-size`. */
const CAP_HEIGHT = 0.716;
/** How many pieces a curve with no arc or line to write is drawn as. */
const SAMPLES = 32;

/**
 * What the pane draws over the page and no export has, as SVG markup in
 * page millimetres (origin top-left, Y down): a dimension carried by the
 * cursor, a dangling annotation's last good drawing. The shapes come in
 * paper millimetres, Y up ({@link OverlayShape}), as the engine's layouts
 * and a row's `ghost` have them. Text is set as text, in a font near the
 * sheet's: an overlay is looked at for a moment, never measured.
 */
export class SheetOverlay {
  /**
   * The shapes as markup on a page `height` millimetres tall. `attributes`
   * is written on every element (a class, what the pointer finds it by).
   */
  static markup(shapes: readonly OverlayShape[], height: number, attributes = ''): string {
    const n = (value: number) => String(Number(value.toFixed(3)));
    const point = (p: readonly [number, number]) => `${n(p[0])} ${n(height - p[1])}`;
    const extra = attributes === '' ? '' : ` ${attributes}`;
    let markup = '';
    for (const shape of shapes) {
      switch (shape.kind) {
        case 'line':
          markup += `<path data-shape="line" d="M ${point(shape.a)} L ${point(shape.b)}"${extra}/>`;
          break;
        case 'arc': {
          const { center, radius, a0, sweep } = shape.arc;
          if (Math.abs(sweep) >= 2 * Math.PI - 1e-9) {
            markup += `<circle data-shape="arc" cx="${n(center[0])}" cy="${n(height - center[1])}" r="${n(radius)}"${extra}/>`;
            break;
          }
          const at = (angle: number): [number, number] => [center[0] + radius * Math.cos(angle), center[1] + radius * Math.sin(angle)];
          // The page's Y runs down: a counter-clockwise sweep of the paper is sweep-flag 0 there.
          markup += `<path data-shape="arc" d="M ${point(at(a0))} A ${n(radius)} ${n(radius)} 0 ${Math.abs(sweep) > Math.PI ? 1 : 0} ${sweep >= 0 ? 0 : 1} ${point(at(a0 + sweep))}"${extra}/>`;
          break;
        }
        case 'fill':
          markup += `<path data-shape="fill" d="M ${shape.outline.map(point).join(' L ')} Z"${extra}/>`;
          break;
        case 'text': {
          // The baseline's point: a text set by its middle stands half its height under it.
          const up: [number, number] = [-Math.sin(shape.rotation), Math.cos(shape.rotation)];
          const drop = shape.valign === 'middle' ? shape.height / 2 : 0;
          const base: [number, number] = [shape.at[0] - up[0] * drop, shape.at[1] - up[1] * drop];
          const [x, y] = [n(base[0]), n(height - base[1])];
          const anchor = shape.align === 'center' ? 'middle' : shape.align === 'right' ? 'end' : 'start';
          const turn = Math.abs(shape.rotation) > 1e-9 ? ` transform="rotate(${n((-shape.rotation * 180) / Math.PI)} ${x} ${y})"` : '';
          markup += `<text data-shape="text" x="${x}" y="${y}" font-size="${n(shape.height / CAP_HEIGHT)}" text-anchor="${anchor}"${turn}${extra}>${SheetOverlay.escape(shape.text)}</text>`;
          break;
        }
      }
    }
    return markup;
  }

  /**
   * A sheet's entities — what an annotation drew — as shapes: its lines and
   * arcs, its arrowheads, its text. A curve that is neither a line nor an
   * arc is drawn as the short lines along it.
   */
  static ofEntities(entities: readonly SheetEntity[]): OverlayShape[] {
    const shapes: OverlayShape[] = [];
    for (const entity of entities) {
      if (entity.kind === 'fill') {
        shapes.push({ kind: 'fill', outline: entity.outline.map(p => [p.x, p.y] as [number, number]) });
      } else if (entity.kind === 'text') {
        const up: [number, number] = [-Math.sin(entity.rotation ?? 0), Math.cos(entity.rotation ?? 0)];
        // The top of the capitals, or the lowest a letter reaches, as a baseline: a capital's height under the one, a fifth of it over the other.
        const shift = entity.valign === 'top' ? -entity.height : entity.valign === 'bottom' ? entity.height * 0.2 : 0;
        shapes.push({
          kind: 'text',
          text: entity.text,
          at: [entity.at.x + up[0] * shift, entity.at.y + up[1] * shift],
          height: entity.height,
          rotation: entity.rotation ?? 0,
          align: entity.align,
          valign: entity.valign === 'middle' ? 'middle' : 'baseline',
        });
      } else if (entity.kind === 'curve') {
        // A hatch is nothing an annotation draws: it has no shapes here.
        const { curve } = entity;
        if (curve.kind === 'line') {
          shapes.push({ kind: 'line', a: [curve.a.x, curve.a.y], b: [curve.b.x, curve.b.y] });
        } else if (curve.kind === 'circle') {
          shapes.push({ kind: 'arc', arc: { center: [curve.center.x, curve.center.y], radius: curve.radius, a0: 0, sweep: 2 * Math.PI } });
        } else if (curve.kind === 'arc') {
          shapes.push({ kind: 'arc', arc: { center: [curve.center.x, curve.center.y], radius: curve.radius, a0: curve.start, sweep: curve.end - curve.start } });
        } else {
          const points = Curves.sample(curve, SAMPLES);
          for (let i = 0; i + 1 < points.length; i++) {
            shapes.push({ kind: 'line', a: [points[i].x, points[i].y], b: [points[i + 1].x, points[i + 1].y] });
          }
        }
      }
    }
    return shapes;
  }

  private static escape(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
}
