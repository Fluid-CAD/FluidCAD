import { Curves } from '../../../../lib/io/drawing/drawing';
import { MM_PER_UNIT } from '../../../../lib/units/units';
import type { SheetEntity } from '../../../../lib/dist/io/drawing/sheet';
import type { DrawingPage, Sheet } from './drawing-payload';
import { SheetOverlay } from './sheet-overlay';

/** A dangling annotation's last good drawing: its row's id, and what it drew (`DrawingRow.ghost`). */
export type SheetGhost = { id: string; entities: readonly SheetEntity[] };

/** A view's place on the page: its row's id and the box its curves fill, in page millimetres (origin top-left, y down). */
export type SheetViewBox = { id: string; x: number; y: number; width: number; height: number };

/** What the sheet pane draws of a sheet. */
export type SheetPageContent = {
  size: { width: number; height: number };
  /** SVG markup in page millimetres: the paper, the written page on it, a frame over each view, and what takes the pointer for each annotation. */
  markup: string;
  views: SheetViewBox[];
  /** Why the page could not be drawn; the paper is drawn empty then. */
  error: string | null;
  /** The narrowest stroke of the written page, in millimetres; null for a page with none. */
  thinnest: number | null;
};

/**
 * A sheet as the pane draws it. The lines and the text are the page an
 * export writes (`SvgWriter.writeSheet`, sent with the render as
 * `drawing.pages`), put in the pane as it is: nothing is drawn a second
 * time here, so the screen and the export cannot differ. Around it this
 * adds what a screen needs and a file does not: the paper itself, white
 * with its edge, and over each view (the written page's `g[data-view]`) a
 * frame that takes the pointer
 * (`data-region="view"`, `data-id` the view's row), drawn only when the
 * view is hovered or selected; and over each annotation (what the written
 * page draws with its row's id as `data-source`: a dimension's lines,
 * arrowheads and value) the same shapes again, unseen and wide enough to
 * point at (`data-region="annotation"`, `data-id` the annotation's row) —
 * a line a quarter of a millimetre wide is no target. A dangling
 * annotation draws nothing on the written page; where the engine remembers
 * what it drew before its reference broke ({@link SheetGhost}), that is
 * drawn in its place (`.sheet-annotation-ghost`, which styles.css draws
 * red), and takes the pointer for its row as the shapes of a sound one do.
 */
export class SheetPage {
  /** How far a view's frame stands off its curves, in millimetres of paper: a view of one thin line can still be pointed at. */
  static readonly FRAME_MARGIN = 3;

  /**
   * `annotations`: the row ids of the drawing's annotations, which the
   * written page names as `data-source`. `ghosts`: what the dangling ones
   * of this sheet last drew.
   */
  static content(sheet: Sheet, page: DrawingPage | undefined, annotations: readonly string[] = [], ghosts: readonly SheetGhost[] = []): SheetPageContent {
    const { width, height } = sheet.size;
    const views = SheetPage.views(sheet);
    const error = page === undefined
      ? 'The engine sent no page for this sheet.'
      : 'error' in page ? page.error : null;
    const written = page !== undefined && 'svg' in page ? SheetPage.inner(page.svg) : '';
    const frames = views.map(view =>
      `<rect class="sheet-view-frame" data-region="view" data-id="${SheetPage.escape(view.id)}"`
      + ` x="${view.x}" y="${view.y}" width="${view.width}" height="${view.height}" rx="1" vector-effect="non-scaling-stroke"/>`).join('');
    const markup = `<rect data-ref="sheet-shadow" class="sheet-paper-shadow" x="1.2" y="1.2" width="${width}" height="${height}"/>`
      + `<rect data-ref="sheet-paper" class="sheet-paper" x="0" y="0" width="${width}" height="${height}" vector-effect="non-scaling-stroke"/>`
      + `<g data-ref="sheet-page">${written}</g>`
      + `<g data-ref="sheet-views">${frames}</g>`
      + `<g data-ref="sheet-ghosts">${SheetPage.ghosts(ghosts, height)}</g>`
      // Over the frames: a dimension that crosses its view is pointed at before the view is.
      + `<g data-ref="sheet-annotations">${SheetPage.hits(written, annotations)}</g>`;
    return { size: { width, height }, markup, views, error, thinnest: SheetPage.thinnest(written) };
  }

  /**
   * Each view's box on the page, in the sheet's order; a view that draws
   * nothing, or whose scale is no scale, has none. The engine's
   * `Sheets.bounds`, worked out here from the same numbers: its module
   * reaches the kernel's, which the page does not load. A point p of a
   * view's drawing is on the paper at `at + factor · p`, `factor` the
   * paper millimetres one unit of the drawing is drawn as.
   */
  static views(sheet: Sheet): SheetViewBox[] {
    const boxes: SheetViewBox[] = [];
    const margin = SheetPage.FRAME_MARGIN;
    for (const view of sheet.views) {
      const bounds = view.drawing.bounds ?? Curves.boundsOf(view.drawing.entities);
      const factor = (view.scale.paper / view.scale.model) * MM_PER_UNIT[view.drawing.unit];
      if (!bounds || !Number.isFinite(factor) || factor <= 0) {
        continue;
      }
      const left = view.at.x + factor * bounds.min.x;
      const right = view.at.x + factor * bounds.max.x;
      const bottom = view.at.y + factor * bounds.min.y;
      const top = view.at.y + factor * bounds.max.y;
      // The paper's Y runs up from its bottom edge, the page's down from its top.
      boxes.push({
        id: view.id,
        x: left - margin,
        y: sheet.size.height - top - margin,
        width: right - left + 2 * margin,
        height: top - bottom + 2 * margin,
      });
    }
    return boxes;
  }

  /**
   * What is inside the root `<svg>` of a written page, to put in the app's
   * own page: without its `<title>` (there a title is a tooltip over the
   * whole sheet), and with every `id` and `class` kept as `data-page-id`
   * and `data-page-class` instead. A file's names are its own; in the page
   * they would be the page's — a layer of class `outline` takes the
   * stylesheet's `.outline`, and an id may be one the page already has.
   * What is drawn is untouched: the written page styles nothing by class
   * or id. Each stroke's width is said a second time, as the custom
   * property `--sheet-w`, for the pane's rule that keeps a line from
   * going thinner than a pixel on screen (styles.css): the attribute stays
   * the page's. Empty for markup with no root element.
   */
  static inner(svg: string): string {
    const open = /<svg\b[^>]*>/.exec(svg);
    const close = svg.lastIndexOf('</svg>');
    if (!open || close < open.index + open[0].length) {
      return '';
    }
    return svg.slice(open.index + open[0].length, close)
      .replace(/<title>[^<]*<\/title>/, '')
      .replace(/(<[a-zA-Z][^<>]*?\s)(id|class)=(?=")/g, '$1data-page-$2=')
      .replace(/(<[a-zA-Z][^<>]*?\s)(id|class)=(?=")/g, '$1data-page-$2=')
      .replace(SheetPage.STROKE_WIDTH, '$1stroke-width="$2" style="--sheet-w:$2"');
  }

  /** Each dangling annotation's last good drawing, on a page `height` millimetres tall: drawn, and what its row is pointed at by. */
  static ghosts(ghosts: readonly SheetGhost[], height: number): string {
    return ghosts.map(ghost => SheetOverlay.markup(
      SheetOverlay.ofEntities(ghost.entities),
      height,
      `class="sheet-annotation-ghost" data-region="annotation" data-id="${SheetPage.escape(ghost.id)}" vector-effect="non-scaling-stroke"`,
    )).join('');
  }

  /** What says where a shape is: all a copy of it that only takes the pointer keeps. */
  private static readonly GEOMETRY: ReadonlySet<string> = new Set([
    'd', 'points', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'width', 'height', 'transform',
  ]);

  /**
   * What takes the pointer for the annotations of a written page: each
   * shape `written` draws for one of `annotations` (`data-source` its row
   * id) once more, with its geometry and nothing of its look
   * (`.sheet-annotation-hit`, which styles.css strokes unseen and wide).
   * A filled shape — an arrowhead, a value's letters — says so
   * (`data-filled`): all of it is the target, not its outline alone.
   */
  static hits(written: string, annotations: readonly string[]): string {
    if (annotations.length === 0) {
      return '';
    }
    const ids = new Set(annotations);
    let hits = '';
    for (const tag of written.matchAll(/<([a-zA-Z]+)\b([^<>]*?)\/>/g)) {
      const attributes = new Map<string, string>();
      for (const attribute of tag[2].matchAll(/\s([a-zA-Z_:][\w:.-]*)="([^"]*)"/g)) {
        attributes.set(attribute[1], attribute[2]);
      }
      const source = attributes.get('data-source');
      if (source === undefined || !ids.has(source)) {
        continue;
      }
      const geometry = [...attributes].filter(([name]) => SheetPage.GEOMETRY.has(name)).map(([name, value]) => ` ${name}="${value}"`).join('');
      const fill = attributes.get('fill');
      hits += `<${tag[1]} class="sheet-annotation-hit" data-region="annotation" data-id="${source}"`
        + `${fill !== undefined && fill !== 'none' ? ' data-filled=""' : ''}${geometry} vector-effect="non-scaling-stroke"/>`;
    }
    return hits;
  }

  /** A positive `stroke-width` attribute of an element that has no `style` of its own. */
  private static readonly STROKE_WIDTH = /(<[a-zA-Z](?![^<>]*\sstyle=)[^<>]*?\s)stroke-width="(\d*\.?\d+)"/g;

  /** The narrowest stroke width {@link inner} marked in `markup`; null when it marked none. */
  static thinnest(markup: string): number | null {
    let thinnest: number | null = null;
    for (const match of markup.matchAll(/\sstyle="--sheet-w:(\d*\.?\d+)"/g)) {
      const width = Number(match[1]);
      if (width > 0 && (thinnest === null || width < thinnest)) {
        thinnest = width;
      }
    }
    return thinnest;
  }

  private static escape(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  }
}
