// deleteFace(...faces).mode(mode): option types, statement rendering, chain parsing and the edit renderer.

import type { TSNode } from '../../code-editor/index.ts';
import type { ChainSegment } from '../ast/chain.ts';
import type { ChainParse, ParsedFeatureStatement } from '../parse/parsed-statement.ts';
import type { ApplyFeatureEditSpec, EditRenderSpec } from '../spec.ts';
import { OperandRows, type RowEdits, type RowPicks } from './operand-rows.ts';
import { WordOption } from './word-option.ts';

/** The callee a delete face's statement calls. It has one form. */
export const DELETE_FACE_CALLEE = 'deleteFace';

/** The one row of `deleteFace(...faces)`: the faces, every argument. */
export type DeleteFaceRow = 'faces';

/**
 * What happens to the gap the faces leave: the faces around it grown until
 * they close it (heal, the default, first), one new face per opening (cap),
 * or nothing (open). The engine's `DeleteFace.MODES`, in its order — the
 * order of the dialog's tabs.
 */
export const DELETE_FACE_MODES = ['heal', 'cap', 'open'] as const;

export type DeleteFaceMode = typeof DELETE_FACE_MODES[number];

/** `.mode()`: nothing at heal, `.mode('cap')` or `.mode('open')`. */
export const DELETE_FACE_MODE = new WordOption<DeleteFaceMode>('mode', DELETE_FACE_MODES);

/**
 * The row `deleteFace(...faces)` is written from: a rest row of surface
 * picks — faces of solids and surfaces by their selector, the faces picked
 * on one body synthesized together, each selector an argument of its own;
 * a statement naming faces (a face selection) by its variable. A list
 * among the arguments reads as its elements, as the engine reads it; no
 * argument at all reads as an empty row — the `select(…)` written before
 * the call, which the engine deletes in its place — and stays so while the
 * row is kept.
 */
export const DELETE_FACE_ROWS = new OperandRows<DeleteFaceRow>({
  callee: DELETE_FACE_CALLEE,
  tool: 'delete face',
  rows: {
    faces: {
      kind: 'surface',
      label: 'the faces row',
      wants: 'faces',
      rest: {
        ordered: false,
        spread: 'deleteFace() spreads a list into its faces, so they cannot be shown one by one — edit it in the source',
      },
    },
  },
  shapeError: 'deleteFace() takes the faces as its arguments — edit it in the source',
});

/**
 * How a delete face statement is rendered and placed: `deleteFace(<faces>…)`
 * — the picks of the dialog's row in pick order, each an argument of its
 * own — then `.mode('cap' | 'open')`, left out at heal. It lands at the end
 * of the scope its picks pin, where a picked face is known to resolve.
 */
export type DeleteFaceEditOptions = RowPicks<DeleteFaceRow> & {
  mode: DeleteFaceMode;
};

/**
 * An edit of a delete face: the faces the statement's own, verbatim, while
 * kept (absent too) — none stays none, the selection before the call — or
 * the whole new list, each entry one of the statement's own operands by its
 * place or a new pick; the mode replaced when given, else as written.
 */
export type DeleteFaceEdit = RowEdits<DeleteFaceRow> & {
  mode?: DeleteFaceMode;
};

/** The parsed reading of a delete face statement. */
type ParsedDeleteFace = Extract<ParsedFeatureStatement, { feature: 'delete-face' }>;

/** The statement from its faces argument and its mode, the chain left out at heal. */
function statementOf(args: Record<DeleteFaceRow, string>, mode: DeleteFaceMode): string {
  return DELETE_FACE_ROWS.call(args) + DELETE_FACE_MODE.chain(mode);
}

/**
 * Render a delete face statement from its row's picks and its mode, each
 * producer under `varFor`'s variable. Shared by the route's preview and the
 * transform, so the previewed text is exactly what the transform writes.
 */
export function renderDeleteFaceStatement(
  df: DeleteFaceEditOptions,
  parts: ApplyFeatureEditSpec['parts'],
  varFor: (producer: number) => string | null,
): string {
  return statementOf(DELETE_FACE_ROWS.arguments(df, parts, varFor), df.mode);
}

/**
 * Read `deleteFace(...faces)` back: the faces — each argument, a list's
 * elements — with the statement a bare variable names and the arguments as
 * written, which a kept row writes again, none at all for a statement that
 * deletes the selection before it; and the mode off `.mode()`, heal when
 * the statement leaves it out. A spread among the faces, an empty list, or
 * a `.mode()` that does not spell one of the three modes as its one
 * argument is refused.
 */
export function parseDeleteFaceChain(
  args: TSNode[],
  recognized: Map<string, ChainSegment>,
  start: number,
  end: number,
): ChainParse {
  const rows = DELETE_FACE_ROWS.parse(args, start);
  if ('error' in rows) {
    return rows;
  }
  const mode = DELETE_FACE_MODE.read(recognized.get('mode'));
  if ('error' in mode) {
    return mode;
  }
  return { parsed: { feature: 'delete-face', mode: mode.value, ...rows }, start, end };
}

/**
 * Why a create spec cannot be written, or null: the mode one of the three,
 * the faces at least one surface pick (a face selector part, or a bound
 * statement), and every selector part belonging to exactly one pick.
 */
export function deleteFaceCreateError(spec: ApplyFeatureEditSpec): string | null {
  const df = spec.deleteFace;
  if (!df || !DELETE_FACE_MODE.has(df.mode)) {
    return DELETE_FACE_ROWS.malformed();
  }
  const rows = DELETE_FACE_ROWS.check(df, spec);
  return 'error' in rows ? rows.error : DELETE_FACE_ROWS.partsError(rows.parts, spec);
}

/**
 * Render an edited delete face: the faces the statement's own, verbatim,
 * while kept — a statement with none keeps none — or the new list; the mode
 * as the edit gives it, else as the statement has it, the chain written at
 * cap and open and left out at heal. The members after the call — a
 * `.name('…')` — are the caller's to keep.
 */
export function renderEditedDeleteFace(
  parsed: ParsedDeleteFace,
  spec: EditRenderSpec,
  varFor: (producer: number) => string | null,
): { statement: string } | { error: string } {
  const edit: DeleteFaceEdit = spec.edit?.deleteFace ?? {};
  const mode = edit.mode ?? parsed.mode;
  if (!DELETE_FACE_MODE.has(mode)) {
    return { error: DELETE_FACE_ROWS.malformed('bad mode') };
  }
  const rows = DELETE_FACE_ROWS.edited(edit, parsed, spec, varFor);
  if ('error' in rows) {
    return rows;
  }
  const error = DELETE_FACE_ROWS.partsError(rows.parts, spec);
  return error ? { error } : { statement: statementOf(rows.args, mode) };
}
