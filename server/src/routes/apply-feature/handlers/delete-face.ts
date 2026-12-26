// POST /apply-feature, the delete face create branch.

import type { RouteRequest, RouteResponse } from '../../../http/router.ts';
import {
  DELETE_FACE_ROWS,
  renderDeleteFaceStatement,
  type DeleteFaceEditOptions,
  type DeleteFaceRow,
} from '../../../apply-feature-edit/index.ts';
import { createFromOperandRows } from '../operand-row-create.ts';
import { validateDeleteFace } from '../validate/delete-face.ts';
import type { ApplyFeatureRequestContext } from '../context.ts';

// The delete face — `deleteFace(...faces)` — takes its faces, a row of
// surface picks: faces of solids and surfaces synthesized together into
// selectors under the tool's own synthesis kind (which refuses anything
// but faces), each selector an argument of its own, a statement naming
// faces bound to its variable; and its mode, written as `.mode('cap')` or
// `.mode('open')` and left out at heal.
export async function handleDeleteFace(ctx: ApplyFeatureRequestContext, req: RouteRequest, res: RouteResponse): Promise<void> {
  const request = validateDeleteFace(req.body);
  if ('error' in request) {
    res.status(400).json({ error: request.error });
    return;
  }
  await createFromOperandRows<DeleteFaceRow, DeleteFaceEditOptions>(ctx, res, {
    feature: 'delete-face',
    kinds: DELETE_FACE_ROWS.kinds,
    rows: request.rows,
    differentFiles: 'the faces come from different files',
    payload: rows => ({ ...rows, mode: request.mode }),
    statement: renderDeleteFaceStatement,
    spec: deleteFace => ({ deleteFace }),
  });
}
