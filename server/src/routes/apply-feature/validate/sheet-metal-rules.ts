// sheet metal rules request validation.

import { sheetMetalRulesFromRequest, type SheetMetalRulesOptions } from '../../../apply-feature-edit/index.ts';

/**
 * The rules request, a create's and an edit's alike: the thickness, and
 * each other rule the dialog was given a value for — one left blank is
 * absent or null, and the statement leaves it to the engine's default.
 */
export function validateSheetMetalRules(body: any): SheetMetalRulesOptions | { error: string } {
  return sheetMetalRulesFromRequest(body);
}
