// offset(distance, ...faces) outside a sketch, the offset surface: option types, statement rendering, chain parsing and the edit renderer.

import type { TSNode } from '../../code-editor/index.ts';
import { anyValueArg } from '../ast/args.ts';
import type { ChainParse, ParsedFeatureStatement } from '../parse/parsed-statement.ts';
import { OperandRows, type RowEdits, type RowPicks } from './operand-rows.ts';
import type { ApplyFeatureEditSpec, EditRenderSpec } from '../spec.ts';
import { formatValue, SignedValue, type ValueExpr } from '../value-expr.ts';

/**
 * The callee an offset surface's statement calls. Inside a sketch the same
 * callee is the sketch tool, and outside one with a trailing object the
 * offset curve (`editableKindOf` tells the three apart).
 */
export const OFFSET_SURFACE_CALLEE = 'offset';

/** The one row of `offset(distance, ...faces)`: the faces, every argument after the distance. */
export type OffsetSurfaceRow = 'faces';

/**
 * The row `offset(distance, ...faces)` is written from, after its distance:
 * a rest row of surface picks — a surface whole by its statement's
 * variable, faces of a body by their selector — each an argument of its
 * own, the faces picked on one body synthesized together. A list among the
 * arguments reads as its elements, as the engine reads it; no argument at
 * all reads as an empty row, the `select(…)` written before the call, and
 * stays so while the row is kept.
 */
export const OFFSET_SURFACE_ROWS = new OperandRows<OffsetSurfaceRow>({
  callee: OFFSET_SURFACE_CALLEE,
  tool: 'offset surface',
  values: ['distance'],
  rows: {
    faces: {
      kind: 'surface',
      label: 'the faces row',
      wants: 'faces or a surface',
      rest: {
        ordered: false,
        spread: 'offset() spreads a list into its faces, so they cannot be shown one by one — edit it in the source',
      },
    },
  },
  shapeError: 'offset() takes the distance and the faces as its arguments — edit it in the source',
});

/**
 * The distance: a number or an expression (`d`, `wall / 2`), its sign the
 * side — positive along the faces' normals — and zero a copy of the faces,
 * which the engine takes.
 */
export const OFFSET_SURFACE_DISTANCE = new SignedValue('distance');

/**
 * How an offset surface statement is rendered and placed: `offset(<distance>,
 * <faces>…)` — the picks of the dialog's row in pick order, each an
 * argument of its own, a surface whole by its statement's variable, faces
 * of a body by their selector. The tool has no chained options. It lands at
 * the end of the scope its picks pin, where a picked face is known to
 * resolve.
 */
export type OffsetSurfaceEditOptions = RowPicks<OffsetSurfaceRow> & {
  distance: ValueExpr;
};

/**
 * An edit of an offset surface: the faces the statement's own, verbatim,
 * while kept (absent too) — none stays none — or the whole new list, each
 * entry one of the statement's own operands by its place or a new pick; the
 * distance replaced when given, else as written.
 */
export type OffsetSurfaceEdit = RowEdits<OffsetSurfaceRow> & {
  distance?: ValueExpr;
};

/** The parsed reading of an offset surface statement. */
type ParsedOffsetSurface = Extract<ParsedFeatureStatement, { feature: 'offset-surface' }>;

/**
 * Render an offset surface statement from its distance and its row's picks,
 * each producer under `varFor`'s variable. Shared by the route's preview and
 * the transform, so the previewed text is exactly what the transform writes.
 */
export function renderOffsetSurfaceStatement(
  os: OffsetSurfaceEditOptions,
  parts: ApplyFeatureEditSpec['parts'],
  varFor: (producer: number) => string | null,
): string {
  return OFFSET_SURFACE_ROWS.call(OFFSET_SURFACE_ROWS.arguments(os, parts, varFor), [formatValue(os.distance)]);
}

/**
 * Read `offset(distance, ...faces)` back: the distance as a number or the
 * expression computing it, and as written; the faces — each argument, a
 * list's elements — with the statement a bare variable names, and the
 * arguments as written, which a kept row writes again; none at all for a
 * statement that offsets the selection before it. A spread among the faces,
 * an empty list or a distance no dialog field can hold is refused.
 */
export function parseOffsetSurfaceChain(args: TSNode[], start: number, end: number): ChainParse {
  const rows = OFFSET_SURFACE_ROWS.parse(args, start);
  if ('error' in rows) {
    return rows;
  }
  const distance = anyValueArg(args[0]);
  if (distance === null) {
    return { error: 'the offset distance is not a plain number or expression — edit it in the source' };
  }
  return { parsed: { feature: 'offset-surface', distance, distanceArg: args[0].text, ...rows }, start, end };
}

/**
 * Why a create spec cannot be written, or null: the distance a number or an
 * expression — zero too, a copy — the faces at least one surface pick (a
 * bound surface statement, or a face selector part), and every selector
 * part belonging to exactly one pick.
 */
export function offsetSurfaceCreateError(spec: ApplyFeatureEditSpec): string | null {
  const os = spec.offsetSurface;
  if (!os) {
    return OFFSET_SURFACE_ROWS.malformed();
  }
  const distance = OFFSET_SURFACE_DISTANCE.specError(os.distance, detail => OFFSET_SURFACE_ROWS.malformed(detail));
  if (distance !== null) {
    return distance;
  }
  const rows = OFFSET_SURFACE_ROWS.check(os, spec);
  return 'error' in rows ? rows.error : OFFSET_SURFACE_ROWS.partsError(rows.parts, spec);
}

/**
 * Render an edited offset surface: the distance as the edit gives it, else
 * as written; the faces the statement's own, verbatim, while kept — a
 * statement with none keeps none — or the new list. The members after the
 * call — a `.name('…')` — are the caller's to keep.
 */
export function renderEditedOffsetSurface(
  parsed: ParsedOffsetSurface,
  spec: EditRenderSpec,
  varFor: (producer: number) => string | null,
): { statement: string } | { error: string } {
  const edit: OffsetSurfaceEdit = spec.edit?.offsetSurface ?? {};
  const distance = OFFSET_SURFACE_DISTANCE.specError(edit.distance ?? parsed.distance, detail => OFFSET_SURFACE_ROWS.malformed(detail));
  if (distance !== null) {
    return { error: distance };
  }
  const rows = OFFSET_SURFACE_ROWS.edited(edit, parsed, spec, varFor);
  if ('error' in rows) {
    return rows;
  }
  const error = OFFSET_SURFACE_ROWS.partsError(rows.parts, spec);
  if (error) {
    return { error };
  }
  const distanceText = edit.distance === undefined ? parsed.distanceArg : formatValue(edit.distance);
  return { statement: OFFSET_SURFACE_ROWS.call(rows.args, [distanceText]) };
}
