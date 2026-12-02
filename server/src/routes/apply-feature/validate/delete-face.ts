// delete face request validation.

import {
  DELETE_FACE_MODE,
  DELETE_FACE_ROWS,
  type DeleteFaceMode,
  type DeleteFaceRow,
} from '../../../apply-feature-edit/index.ts';
import { OperandInputs, type RowEditInputs, type RowInputs } from '../operand-inputs.ts';

/**
 * The delete face request: the picks of its faces row (faces of solids and
 * surfaces; a statement naming faces by its call site) and what happens to
 * the gap they leave — heal when left out.
 */
export type DeleteFaceRequest = {
  rows: RowInputs<DeleteFaceRow>;
  mode: DeleteFaceMode;
};

/** An edit of a delete face: the faces given anew, and the mode; each absent keeps the statement's own. */
export type DeleteFaceEditRequest = {
  rows: RowEditInputs<DeleteFaceRow>;
  mode?: DeleteFaceMode;
};

/** The mode field of a request body, as sent. */
type ModeField = { mode?: unknown } | null | undefined;

/**
 * A create's faces and mode: at least one face — the dialog writes the
 * faces it picked, never the `select(…)` before the statement, so an empty
 * row is refused here rather than by the engine — and a mode absent, null
 * or one of the three.
 */
export function validateDeleteFace(body: unknown): DeleteFaceRequest | { error: string } {
  const mode = DELETE_FACE_MODE.fromRequest((body as ModeField)?.mode);
  if ('error' in mode) {
    return mode;
  }
  const rows = OperandInputs.validateRows(body, DELETE_FACE_ROWS.kinds);
  return 'error' in rows ? rows : { rows, mode: mode.value };
}

/**
 * An edit's faces and mode: the faces absent or `{kind: "keep"}` to keep
 * the statement's own arguments — none stays none, the selection before
 * the call — else the whole new list, which holds at least one face; the
 * mode absent or null to keep the statement's own, else one of the three
 * (heal drops the `.mode()` chain).
 */
export function validateDeleteFaceEdit(body: unknown): DeleteFaceEditRequest | { error: string } {
  const mode = DELETE_FACE_MODE.editFromRequest((body as ModeField)?.mode);
  if ('error' in mode) {
    return mode;
  }
  const rows = OperandInputs.validateRowEdits(body, DELETE_FACE_ROWS.kinds);
  if ('error' in rows) {
    return rows;
  }
  return { rows, ...(mode.value !== undefined ? { mode: mode.value } : {}) };
}
