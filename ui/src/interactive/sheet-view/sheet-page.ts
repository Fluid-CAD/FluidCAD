import { Curves } from '../../../../lib/io/drawing/drawing';
import { MM_PER_UNIT } from '../../../../lib/units/units';
import type { SheetEntity } from '../../../../lib/dist/io/drawing/sheet';
import type { DrawingPage, DrawingRow, Sheet } from './drawing-payload';
import { SheetOverlay } from './sheet-overlay';
import { ViewMapping } from '../../../../lib/drafting/view-mapping';

/** A dangling annotation's last good drawing: its row's id, and what it drew (`DrawingRow.ghost`). */
export type SheetGhost = { id: string; entities: readonly SheetEntity[] };

/**
 * What a view shows of itself, or of a view made of it, and is taken by on
 * the sheet: a section's cutting line and a detail's circle or rectangle
 * where the parent shows them, a view's own crop and its break lines, and
 * the edge an auxiliary view is folded about (shown, not taken). `id` is
 * the row the handle is of, `owner` the view the shapes lie on and move
 * with — the parent's for a cutting line, a detail's shape and a fold edge,
 * the view's own for a crop and a break. Points are paper millimetres, Y up.
 */
export type SheetHandle =
  | {
    kind: 'cut';
    id: string;
    owner: string;
    /** The line as drawn, from end to end. */
    points: [number, number][];
    /** Whether each point is one the statement gives, to be taken by itself. */
    ends: boolean;
    /** Each of the statement's points: whether it is a reference, anchored to the model. */
    anchored: boolean[];
    /** Where the statement's points are, when they are not the drawn line's own corners: a stepped line's, a half section's. */
    marks?: [number, number][];
    /** A line the statement's own points do not give — the part's `section()` does: picked by it, not dragged. */
    fixed?: boolean;
  }
  | { kind: 'circle'; id: string; owner: string; center: [number, number]; radius: number; anchored: boolean }
  /** A detail's rectangle on its parent: its lower left and upper right corners. */
  | { kind: 'rectangle'; id: string; owner: string; from: [number, number]; to: [number, number]; anchored: boolean }
  /** What a view is cropped to. */
  | { kind: 'crop'; id: string; owner: string; shape: { center: [number, number]; radius: number } | { from: [number, number]; to: [number, number] } }
  /** One break of a view, by its place among them: where its two lines are along `axis`, and how far they run across it. */
  | { kind: 'break'; id: string; owner: string; index: number; axis: 'x' | 'y'; from: number; to: number; span: [number, number] }
  /** The edge an auxiliary view is folded about, on its parent. */
  | { kind: 'fold'; id: string; owner: string; points: [number, number][] };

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
   * of this sheet last drew. `handles`: the cutting lines and detail
   * circles of this sheet's views.
   */
  static content(
    sheet: Sheet,
    page: DrawingPage | undefined,
    annotations: readonly string[] = [],
    ghosts: readonly SheetGhost[] = [],
    handles: readonly SheetHandle[] = [],
  ): SheetPageContent {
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
      + `<g data-ref="sheet-annotations">${SheetPage.hits(written, annotations)}</g>`
      // Over all of it: a cutting line crosses its parent view, and is taken before the view is.
      + `<g data-ref="sheet-handles">${SheetPage.handles(handles, height)}</g>`;
    return { size: { width, height }, markup, views, error, thinnest: SheetPage.thinnest(written) };
  }

  /**
   * Each view's box on the page, in the sheet's order; a view that draws
   * nothing, or whose scale is no scale, has none. The engine's
   * `Sheets.bounds`, worked out here from the same numbers: its module
   * reaches the kernel's, which the page does not load. A point of a
   * view's drawing is on the paper where `ViewMapping.toPaper` says: at
   * `at + factor · p`, `factor` the paper millimetres one unit of the
   * drawing is drawn as, less what a broken view's breaks closed up.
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
      // By the engine's own rule: a broken view is shorter than its drawing.
      const placement = { at: view.at, factor, ...(view.breaks?.length ? { breaks: view.breaks } : {}) };
      const { x: left, y: bottom } = ViewMapping.toPaper(placement, bounds.min);
      const { x: right, y: top } = ViewMapping.toPaper(placement, bounds.max);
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

  /**
   * What takes the pointer for a cutting line and a detail's circle where
   * the parent view shows them, on a page `height` millimetres tall. The
   * written page draws both (with the view's row as `data-source`); these
   * lie over them, unseen and wide enough to point at: the line or the
   * circle itself (`data-region="cut-line"`, `"detail-circle"`, `data-id`
   * the view's row) to pick the view and to drag the whole of it, and
   * marks to take one point by (`.sheet-handle`: `"cut-end:<n>"` a point
   * of a line given by two or more, `"cut-add:<n>"` half-way between two of
   * them, where a drag adds a point, `"detail-radius"` the circle's rim), which
   * styles.css shows while the view is pointed at or selected. A point
   * that is a reference says so (`data-anchored`). All carry `data-owner`,
   * the parent view they move with while that is dragged.
   */
  static handles(handles: readonly SheetHandle[], height: number): string {
    const n = (value: number) => String(Number(value.toFixed(3)));
    let markup = '';
    for (const handle of handles) {
      const common = `data-id="${SheetPage.escape(handle.id)}" data-owner="${SheetPage.escape(handle.owner)}" vector-effect="non-scaling-stroke"`;
      const mark = (region: string, at: readonly [number, number], anchored: boolean, role: string) =>
        `<circle class="sheet-handle" data-region="${region}" data-handle="${role}"${anchored ? ' data-anchored=""' : ''} cx="${n(at[0])}" cy="${n(height - at[1])}" r="1.2" ${common}/>`;
      if (handle.kind === 'cut') {
        if (handle.points.length < 2) {
          continue;
        }
        markup += `<polyline class="sheet-cut-hit" data-region="cut-line" points="${handle.points.map(point => `${n(point[0])},${n(height - point[1])}`).join(' ')}" ${common}/>`;
        if (handle.fixed) {
          continue;
        }
        if (handle.ends) {
          const marks = handle.marks ?? handle.points;
          marks.forEach((point, index) => {
            markup += mark(`cut-end:${index}`, point, handle.anchored[index] === true, 'end');
            // Half-way to the next point: dragged off the line, one more point of it.
            const next = marks[index + 1];
            if (next) {
              markup += mark(`cut-add:${index + 1}`, [(point[0] + next[0]) / 2, (point[1] + next[1]) / 2], false, 'add');
            }
          });
        } else {
          // A line through one point is taken whole: one mark at its middle, which says whether the point is anchored.
          const [a, b] = [handle.points[0], handle.points[handle.points.length - 1]];
          markup += mark('cut-line', [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], handle.anchored[0] === true, 'middle');
        }
      } else if (handle.kind === 'circle') {
        const { center, radius } = handle;
        markup += `<circle class="sheet-circle-hit" data-region="detail-circle" cx="${n(center[0])}" cy="${n(height - center[1])}" r="${n(radius)}" ${common}/>`;
        markup += mark('detail-circle', center, handle.anchored, 'center');
        // Down and to the right: the detail's letter stands up and to the right of the circle.
        markup += mark('detail-radius', [center[0] + radius * Math.SQRT1_2, center[1] - radius * Math.SQRT1_2], false, 'radius');
      } else if (handle.kind === 'rectangle' || (handle.kind === 'crop' && 'from' in handle.shape)) {
        const { from, to } = handle.kind === 'rectangle' ? handle : handle.shape as { from: [number, number]; to: [number, number] };
        const [left, right, bottom, top] = [Math.min(from[0], to[0]), Math.max(from[0], to[0]), Math.min(from[1], to[1]), Math.max(from[1], to[1])];
        const crop = handle.kind === 'crop';
        markup += `<rect class="${crop ? 'sheet-crop-hit' : 'sheet-circle-hit'}" data-region="${crop ? 'crop-move' : 'detail-rect'}" x="${n(left)}" y="${n(height - top)}" width="${n(right - left)}" height="${n(top - bottom)}" ${common}/>`;
        // From the lower left counter-clockwise: the order a drag reads a corner's number in (`SectionDrag.corners`).
        ([[left, bottom], [right, bottom], [right, top], [left, top]] as [number, number][]).forEach((corner, index) => {
          markup += mark(`${crop ? 'crop-corner' : 'detail-corner'}:${index}`, corner, !crop && handle.kind === 'rectangle' && handle.anchored, index % 2 === 0 ? 'corner' : 'corner-other');
        });
      } else if (handle.kind === 'crop') {
        const { center, radius } = handle.shape as { center: [number, number]; radius: number };
        markup += `<circle class="sheet-crop-hit" data-region="crop-move" cx="${n(center[0])}" cy="${n(height - center[1])}" r="${n(radius)}" ${common}/>`;
        markup += mark('crop-move', center, false, 'center');
        markup += mark('crop-radius', [center[0] + radius * Math.SQRT1_2, center[1] - radius * Math.SQRT1_2], false, 'radius');
      } else if (handle.kind === 'break') {
        const [low, high] = handle.span;
        for (const end of ['from', 'to'] as const) {
          const at = handle[end];
          const region = `break:${handle.index}:${end}`;
          const [a, b]: [number, number][] = handle.axis === 'x' ? [[at, low], [at, high]] : [[low, at], [high, at]];
          markup += `<line class="sheet-break-hit" data-region="${region}" data-axis="${handle.axis}" x1="${n(a[0])}" y1="${n(height - a[1])}" x2="${n(b[0])}" y2="${n(height - b[1])}" ${common}/>`;
          markup += mark(region, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], false, handle.axis === 'x' ? 'break-x' : 'break-y');
        }
      } else {
        markup += `<polyline class="sheet-fold-edge" points="${handle.points.map(point => `${n(point[0])},${n(height - point[1])}`).join(' ')}" ${common}/>`;
      }
    }
    return markup;
  }

  /**
   * The handles of a sheet's views, as their rows tell them: those of
   * `sheet` (its place among the drawing's) that built. `shown`: the sheet
   * itself, which says how far a view's break lines run across it.
   */
  static handlesOf(rows: readonly DrawingRow[], sheet: number, shown?: Sheet): SheetHandle[] {
    const handles: SheetHandle[] = [];
    const boxes = new Map((shown ? SheetPage.views(shown) : []).map(box => [box.id, box]));
    for (const row of rows) {
      if (row.sheet !== sheet) {
        continue;
      }
      const line = row.section?.line;
      if (row.section && line && line.paper.length >= 2) {
        const through = row.section.through;
        // Where the statement's points are: told by the row, else the line's own ends when the statement gives as many.
        const points = row.section.points?.paper ?? (through.length >= 2 && through.length === line.paper.length ? line.paper : null);
        const drawn = row.section.path?.paper ?? line.paper;
        handles.push({
          kind: 'cut',
          id: row.id,
          owner: row.section.parent,
          points: drawn.map(point => [point[0], point[1]]),
          ends: points !== null && points.length >= 2,
          anchored: through.map(point => point.kind === 'reference'),
          ...(points !== null && points.length >= 2 ? { marks: points.map((point): [number, number] => [point[0], point[1]]) } : {}),
          ...(row.section.named ? { fixed: true } : {}),
        });
      }
      const circle = row.detail?.circle;
      if (row.detail && circle) {
        handles.push({
          kind: 'circle',
          id: row.id,
          owner: row.detail.parent,
          center: [circle.paper.center[0], circle.paper.center[1]],
          radius: circle.paper.radius,
          anchored: row.detail.center?.kind === 'reference',
        });
      }
      const rectangle = row.detail?.rectangle;
      if (row.detail && rectangle) {
        handles.push({
          kind: 'rectangle',
          id: row.id,
          owner: row.detail.parent,
          from: [rectangle.paper.from[0], rectangle.paper.from[1]],
          to: [rectangle.paper.to[0], rectangle.paper.to[1]],
          anchored: row.detail.corners?.some(corner => corner.kind === 'reference') === true,
        });
      }
      const fold = row.auxiliary?.line;
      if (row.auxiliary && fold && fold.paper.length >= 2) {
        handles.push({ kind: 'fold', id: row.id, owner: row.auxiliary.parent, points: fold.paper.map((point): [number, number] => [point[0], point[1]]) });
      }
      if (row.crop?.paper) {
        const paper = row.crop.paper;
        handles.push({
          kind: 'crop',
          id: row.id,
          owner: row.id,
          shape: 'center' in paper ? { center: [paper.center[0], paper.center[1]], radius: paper.radius } : { from: [paper.from[0], paper.from[1]], to: [paper.to[0], paper.to[1]] },
        });
      }
      const box = boxes.get(row.id);
      (row.breaks ?? []).forEach((gone, index) => {
        if (!gone.paper || !box || !shown) {
          return;
        }
        const axis = gone.direction === 'horizontal' ? 'x' : 'y';
        // Across the view's frame: as far as the view is pointed at.
        const span: [number, number] = axis === 'x' ? [shown.size.height - box.y - box.height, shown.size.height - box.y] : [box.x, box.x + box.width];
        handles.push({ kind: 'break', id: row.id, owner: row.id, index, axis, from: gone.paper.from, to: gone.paper.to, span });
      });
    }
    return handles;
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
