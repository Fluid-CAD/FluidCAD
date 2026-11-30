// Resolving an edit spec's kept-or-replaced sources into the variables and selector arguments a re-render uses.

import type { RepeatEditTargetSource } from '../features/repeat.ts';
import { isScopeTargetProducer, isWireProducer } from '../producers/predicates.ts';
import { renderSelectorPartExpr } from './selectors.ts';
import type { ApplyFeatureEditSpec, EditRenderSpec } from '../spec.ts';

/**
 * The selector argument list an edited statement renders: the user's
 * expression text wins over a re-picked selection (the create path's
 * contract), and with neither the statement's own args stay verbatim.
 */
export function editedSelectorArgs(
  spec: EditRenderSpec,
  argsText: string,
  varFor: (producer: number) => string | null,
): string {
  const partsArgs = spec.parts.length > 0
    ? spec.parts
      .map(part => renderSelectorPartExpr(part, part.producer === null ? null : varFor(part.producer), varFor))
      .join(', ')
    : null;
  return spec.rawArgs?.trim() || partsArgs || argsText;
}

/**
 * Variable text of a re-sourced sketch/wire slot: the binding's name, else
 * the hint. The route types each slot's producer ('sketch' for profiles,
 * 'wire' for paths/guides, 'offset' for an extrude's face-offset profile —
 * `allowOffset` opts that in for exactly that slot), so accepting these here
 * stays sound — the callee check happens where the producer binds.
 */
export function editSourceVar(
  spec: EditRenderSpec,
  producer: number,
  varFor: (producer: number) => string | null,
  allowOffset = false,
): string | { error: string } {
  const offsetProducer = allowOffset
    && Number.isInteger(producer) && producer >= 0 && producer < spec.producers.length
    && spec.producers[producer].featureType === 'offset';
  if (!offsetProducer && !isWireProducer(spec as ApplyFeatureEditSpec, producer)) {
    return { error: 'malformed edit spec: a re-sourced slot references a non-sketch producer' };
  }
  return varFor(producer) ?? spec.producers[producer].nameHint ?? 's';
}

/**
 * Resolve an edited statement's replacement `.scope(…)` list into rendered
 * expressions: `verbatim` keeps re-read the statement's own argument texts
 * by position, re-picked solids render their bound producers' variables. An
 * absent list keeps the statement's own texts; an EMPTY list is legal — it
 * drops the chain (whole-scene fusion). Shared by every feature that writes
 * the chain (rib, extrude, sweep, loft, revolve, thicken).
 */
export function resolveEditedScopeExprs(
  spec: EditRenderSpec,
  feature: string,
  scope: RepeatEditTargetSource[] | undefined,
  scopeTexts: string[],
  varFor: (producer: number) => string | null,
): { exprs: string[] } | { error: string } {
  if (scope === undefined) {
    return { exprs: scopeTexts };
  }
  if (!Array.isArray(scope)) {
    return { error: `malformed ${feature} edit spec` };
  }
  const usedVerbatim = new Set<number>();
  const exprs: string[] = [];
  for (const target of scope) {
    if (target?.kind === 'verbatim') {
      if (!Number.isInteger(target.sourceIndex) || target.sourceIndex < 0
        || target.sourceIndex >= scopeTexts.length || usedVerbatim.has(target.sourceIndex)) {
        return { error: `malformed ${feature} edit spec: a kept scope target no longer matches the statement` };
      }
      usedVerbatim.add(target.sourceIndex);
      exprs.push(scopeTexts[target.sourceIndex]);
    } else if (target?.kind === 'feature') {
      if (!isScopeTargetProducer(spec as ApplyFeatureEditSpec, target.producer)) {
        return { error: `malformed ${feature} edit spec: a scope target references a non-feature producer` };
      }
      exprs.push(varFor(target.producer) ?? spec.producers[target.producer].nameHint ?? 'f');
    } else {
      return { error: `malformed ${feature} edit spec: unknown scope target kind` };
    }
  }
  return { exprs };
}
