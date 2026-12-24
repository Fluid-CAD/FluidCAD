// POST /apply-feature, the sheet metal rules create branch.

import type { RouteRequest, RouteResponse } from '../../../http/router.ts';
import { renderSheetMetalRulesStatement } from '../../../apply-feature-edit/index.ts';
import { validateSheetMetalRules } from '../validate/sheet-metal-rules.ts';
import type { ApplyFeatureRequestContext } from '../context.ts';

// The rules name no geometry, so there is nothing to synthesize: the
// statement is its values. It is written at the top of the active part —
// the tools that follow the rules come after it.
export async function handleSheetMetalRules(ctx: ApplyFeatureRequestContext, req: RouteRequest, res: RouteResponse): Promise<void> {
  const { fluidCadServer, dispatcher, preview, newVariables, activePartFor } = ctx;
  const rules = validateSheetMetalRules(req.body);
  if ('error' in rules) {
    res.status(400).json({ error: rules.error });
    return;
  }
  try {
    const filePath = fluidCadServer.getCurrentFileName();
    if (!filePath) {
      res.status(404).json({ success: false, reason: 'No rendered scene' });
      return;
    }
    const statement = renderSheetMetalRulesStatement(rules);
    if (preview === true) {
      res.json({ success: true, preview: statement });
      return;
    }
    const activePart = activePartFor(filePath);
    await dispatcher.dispatch(res, {
      feature: 'sheet-metal-rules',
      sheetMetalRules: rules,
      position: 'top',
      filePath,
      producers: [],
      parts: [],
      imports: [],
      newVariables,
      ...(activePart ? { activePart } : {}),
    }, { success: true, preview: statement });
  } catch (err: any) {
    res.status(500).json({ success: false, reason: err?.message ?? String(err) });
  }
}
