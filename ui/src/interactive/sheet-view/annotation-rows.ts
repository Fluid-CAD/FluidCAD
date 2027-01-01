import type { DrawingRow } from './drawing-payload';

/** What the rail and the sheet say of one kind of annotation. */
export type AnnotationKind = {
  /** The kind in words, as a sentence names one ("dimension") and several ("dimensions"). */
  one: string;
  many: string;
};

/**
 * The kinds of annotation a drawing's rows come in, by `DrawingRow.kind`.
 * A kind the engine adds is listed here to be named in words; one that is
 * not listed yet is still an annotation ({@link AnnotationRows.is}) and is
 * called by the general word.
 */
export const ANNOTATION_KINDS: Readonly<Record<string, AnnotationKind>> = {
  dimension: { one: 'dimension', many: 'dimensions' },
  centerline: { one: 'centerline', many: 'centerlines' },
  'center-mark': { one: 'center mark', many: 'center marks' },
  note: { one: 'note', many: 'notes' },
};

/** What an annotation of a kind {@link ANNOTATION_KINDS} does not list is called. */
const ANNOTATION: AnnotationKind = { one: 'annotation', many: 'annotations' };

/** The kinds of view a drawing's rows come in. */
const VIEW_KINDS: ReadonlySet<string> = new Set(['view', 'projected-view', 'section-view', 'detail-view', 'auxiliary-view']);
/** The rows a drawing is built of: everything else on a sheet annotates them. */
const STRUCTURE_KINDS: ReadonlySet<string> = new Set(['sheet', ...VIEW_KINDS]);

/** What a row's annotation says of itself, whichever kind it is: the part of `DrawingRow.dimension`, `.centerline` and `.note` every kind is read by. */
type AnnotationProperties = { view?: string | null; text?: string | null; dangling?: boolean };

/**
 * A drawing's annotations as the page reads them — a dimension, a
 * centerline, a center mark, a note: rows that draw on a sheet, measure or
 * mark a view and hold nothing. The centerlines and center marks a view
 * draws by itself are no rows: they are the view's, and no statement. Read by `row.kind` and by the few values every kind states (the
 * view it is of, the text the sheet states, whether it dangles), so a new
 * kind is listed and drawn without a line here changing.
 */
export class AnnotationRows {
  /** Whether `row` is an annotation: a row that is neither a sheet nor a view. */
  static is(row: Pick<DrawingRow, 'kind'> | null | undefined): boolean {
    return row != null && !STRUCTURE_KINDS.has(row.kind) && !AnnotationRows.isView(row);
  }

  /**
   * Whether `row` is a view: what has a place on the sheet, properties, and
   * can be dragged — a `view()`, a projected view, a section, a detail. So
   * is a row of a kind this page does not know that states a view's
   * properties: a kind of view the engine adds is listed, picked and moved
   * as a plain view until the page learns what more it has.
   */
  static isView(row: (Pick<DrawingRow, 'kind'> & { properties?: unknown }) | null | undefined): boolean {
    return row != null && (VIEW_KINDS.has(row.kind) || (row.kind !== 'sheet' && row.properties != null));
  }

  /** The row id of the view a view is made of — projected from, cut or enlarged; null for a `view()`, and for a row that is no view. */
  static parentOf(row: DrawingRow): string | null {
    return AnnotationRows.isView(row) ? row.section?.parent ?? row.detail?.parent ?? row.auxiliary?.parent ?? row.properties?.parent ?? null : null;
  }

  /** The words for `row`'s kind. */
  static kindOf(row: Pick<DrawingRow, 'kind'>): AnnotationKind {
    return ANNOTATION_KINDS[row.kind] ?? ANNOTATION;
  }

  /** The row id of the view an annotation is of; null for one that names none, and for a row that is no annotation. */
  static viewOf(row: DrawingRow): string | null {
    return AnnotationRows.is(row) ? AnnotationRows.properties(row)?.view ?? null : null;
  }

  /**
   * What the sheet states for an annotation — a dimension's value, the
   * first line of a note; null when it states nothing, or did not build.
   */
  static textOf(row: DrawingRow): string | null {
    const text = AnnotationRows.is(row) ? AnnotationRows.properties(row)?.text : null;
    if (typeof text !== 'string' || text === '') {
      return null;
    }
    const [first, ...rest] = text.split('\n');
    return rest.length > 0 ? `${first}…` : first;
  }

  /** Whether an annotation's references name nothing to measure any more. */
  static dangling(row: DrawingRow): boolean {
    return AnnotationRows.is(row) && AnnotationRows.properties(row)?.dangling === true;
  }

  /** How many of `rows` dangle; with `sheet`, of that sheet only. */
  static danglingCount(rows: readonly DrawingRow[], sheet?: number): number {
    return rows.filter(row => (sheet === undefined || row.sheet === sheet) && AnnotationRows.dangling(row)).length;
  }

  /** "1 dangling dimension", "3 dangling dimensions", "2 dangling annotations" for kinds that differ; empty for none. */
  static danglingLabel(rows: readonly DrawingRow[]): string {
    const dangling = rows.filter(row => AnnotationRows.dangling(row));
    if (dangling.length === 0) {
      return '';
    }
    const kinds = new Set(dangling.map(row => row.kind));
    const kind = kinds.size === 1 ? AnnotationRows.kindOf(dangling[0]) : ANNOTATION;
    return `${dangling.length} dangling ${dangling.length === 1 ? kind.one : kind.many}`;
  }

  private static properties(row: DrawingRow): AnnotationProperties | undefined {
    return row.dimension ?? row.centerline ?? row.note;
  }
}
