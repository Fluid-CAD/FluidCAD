// Document unit (the unit chip's dropup). Neither call touches a number — a
// document's numbers ARE its unit; only the declaration changes.

import type { LengthUnit } from '../units/units';
import { postAcked } from './internal/http';

export type SetUnitResult = { success: boolean; reason?: string };

/**
 * Make a part file declare `unit('…')`. The server relays to the editor
 * host, which rewrites its live buffer and re-renders — so success here
 * means "dispatched"; the new unit shows up with the next scene-rendered.
 */
export function setDocumentUnit(filePath: string, unit: LengthUnit | null): Promise<SetUnitResult> {
  return postAcked('api/set-unit', { filePath, unit });
}

/** Write the project unit into `fluidcad.json` and recompute the current file. */
export function setProjectUnit(unit: LengthUnit): Promise<SetUnitResult> {
  return postAcked('api/project/unit', { unit });
}
