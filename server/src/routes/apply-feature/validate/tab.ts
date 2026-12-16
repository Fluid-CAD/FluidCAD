// tab request validation.

import {
  sheetMetalRulesFromRequest,
  validTabOperation,
  validTabSide,
  type RegionPickSpec,
  type SheetMetalRulesOptions,
  type TabOperation,
  type TabSide,
} from '../../../apply-feature-edit/index.ts';
import { validateScopeLocs, validateSketchLoc, type SketchLoc } from '../locations.ts';
import { validateRegionPicks } from '../regions.ts';
import { isSketchProfileFeature } from './common.ts';

/** The dialog-editable tab options, shared by the create and edit paths. */
export type TabOptionSet = { op: TabOperation; side: TabSide };

/**
 * The tab request's shape. The profile is a sketch — `active` consumes it
 * implicitly, `bound` binds it to a variable. `rules` is the request's
 * `thickness`, sent while the part states no rules: the rules the
 * statement brings with it, stated only where there are none.
 */
export type TabRequest = TabOptionSet & {
  profile: { mode: 'active' | 'bound' } & SketchLoc;
  /** Solid statements the fusion is scoped to; empty writes no `.scope(…)`. */
  scope: SketchLoc[];
  /** The picked profile regions, declared in the sketch on apply; empty writes no `.region(…)`. */
  regions: RegionPickSpec[];
  rules?: SheetMetalRulesOptions;
};

/** Validate the option fields both tab requests carry: the operation and the side of the sketch plane. */
export function validateTabOptions(body: any): TabOptionSet | { error: string } {
  const { op, side } = body ?? {};
  if (!validTabOperation(op)) {
    return {
      error: op === 'remove'
        ? 'a tab adds material: op must be "add" or "new" — cut a sheet metal part with cut() or extrude().remove()'
        : 'op must be "add" or "new"',
    };
  }
  if (!validTabSide(side)) {
    return { error: 'side must be "one", "flip" or "symmetric"' };
  }
  return { op, side };
}

export function validateTab(body: any): TabRequest | { error: string } {
  const options = validateTabOptions(body);
  if ('error' in options) {
    return options;
  }
  const mode = body?.profile?.mode;
  const loc = validateSketchLoc(body?.profile);
  if ((mode !== 'active' && mode !== 'bound') || !loc || !isSketchProfileFeature(body?.profile?.feature)) {
    return {
      error: mode === 'face'
        ? 'a tab is made from a sketch, not from a face: profile must be {mode: "active"|"bound", filePath, line} of the sketch — draw the sketch on the face instead'
        : 'profile must be {mode: "active"|"bound", filePath, line} of the sketch',
    };
  }
  const scopeResult = validateScopeLocs(body, options.op);
  if ('error' in scopeResult) {
    return scopeResult;
  }
  const regionResult = validateRegionPicks(body);
  if ('error' in regionResult) {
    return regionResult;
  }
  const request: TabRequest = { ...options, profile: { mode, ...loc }, scope: scopeResult.scope, regions: regionResult.regions };
  if (body.thickness === undefined || body.thickness === null) {
    return request;
  }
  const rules = sheetMetalRulesFromRequest({ thickness: body.thickness });
  return 'error' in rules ? rules : { ...request, rules };
}
