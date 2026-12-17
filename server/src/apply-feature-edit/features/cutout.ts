// cutout(profile): option types, statement rendering, chain parsing and the edit renderer.

import type { CutoutThrough } from '../../../../lib/dist/features/sheet-metal/cutout.js';
import type { CutoutExtent } from '../../../../lib/dist/oc/sheet-metal/cutout-ops.js';
import type { TSNode } from '../../code-editor/index.ts';
import type { ChainSegment } from '../ast/chain.ts';
import type { ChainParse, ParsedFeatureStatement, ParsedScopeChain } from '../parse/parsed-statement.ts';
import { isScopeTargetProducer, isSketchProducer } from '../producers/predicates.ts';
import { renderScopeChain } from '../render/chains.ts';
import { editSourceVar, resolveEditedScopeExprs } from '../render/edit-sources.ts';
import type { ApplyFeatureEditSpec, EditRenderSpec, EditSketchSource } from '../spec.ts';
import type { RepeatEditTargetSource } from './repeat.ts';
import { WordOption } from './word-option.ts';

export type { CutoutExtent, CutoutThrough };

/** The callee a cut-out's statement calls. */
export const CUTOUT_CALLEE = 'cutout';

/** Which footprint is cut where the sketch is tilted to the wall, the default first: the engine's `Cutout.EXTENTS`, in its order. */
export const CUTOUT_EXTENTS = ['union', 'near', 'far', 'middle'] as const satisfies readonly CutoutExtent[];

/** Which walls along the projection are cut, the default first: the engine's `Cutout.THROUGHS`, in its order. */
export const CUTOUT_THROUGHS = ['all', 'first'] as const satisfies readonly CutoutThrough[];

/** `.extent(…)`: nothing for the union, `.extent('near' | 'far' | 'middle')`. */
export const CUTOUT_EXTENT = new WordOption<CutoutExtent>('extent', CUTOUT_EXTENTS);

/** `.through(…)`: nothing for every wall, `.through('first')`. */
export const CUTOUT_THROUGH = new WordOption<CutoutThrough>('through', CUTOUT_THROUGHS);

/**
 * The chains an extrude takes that a cut-out refuses: read to be left to
 * the source, where the build says the engine's refusal. A cut-out goes
 * through the sheet square to it, takes every region of its profile, and
 * only removes.
 */
const CUTOUT_FOREIGN = ['thin', 'draft', 'endOffset', 'drill', 'region', 'add', 'remove', 'new', 'symmetric', 'surface'] as const;

/** What a cut-out's dialog decides beside its profile and its scope: the chains of its statement. */
export type CutoutOptions = {
  extent: CutoutExtent;
  through: CutoutThrough;
};

/**
 * How a cut-out statement is rendered and placed: `cutout(<sketch>)`, the
 * sketch always bound (producers[0]), then `.extent(…)` and `.through(…)`
 * when not the default, then `.scope(…)`.
 */
export type CutoutEditOptions = CutoutOptions & {
  /** Producer indices of the `.scope(…)` targets, in pick order; absent or empty writes no chain. */
  scope?: number[];
};

/** An edit of a cut-out: its options restated, its profile and scope kept when absent. */
export type CutoutEdit = CutoutOptions & {
  /** Re-sourced profile sketch; absent keeps the statement's own argument. */
  profile?: EditSketchSource;
  /** Full replacement `.scope(…)` list; absent keeps the statement's chain, an empty list drops it. */
  scope?: RepeatEditTargetSource[];
};

/** The cut-out arm of {@link ParsedFeatureStatement}. */
export type ParsedCutout = Extract<ParsedFeatureStatement, { feature: 'cutout' }>;

/** The refusal of a spec the dialog does not send, with what is wrong when given. */
function malformed(detail?: string | null): string {
  const refusal = 'malformed cutout edit spec';
  return detail ? `${refusal}: ${detail}` : refusal;
}

/** Why a cut-out's options cannot be written, or null: each one of the engine's words. */
export function cutoutOptionsError(co: CutoutOptions | undefined): string | null {
  if (!co || typeof co !== 'object') {
    return 'malformed cutout options';
  }
  if (!CUTOUT_EXTENT.has(co.extent)) {
    return CUTOUT_EXTENT.refusal;
  }
  return CUTOUT_THROUGH.has(co.through) ? null : CUTOUT_THROUGH.refusal;
}

/**
 * Render a cut-out statement, its chains in canonical order, each only
 * when it is not the default: `.extent(…)`, `.through('first')`, then
 * `.scope(…)`.
 */
export function renderCutoutStatement(co: CutoutOptions, profileExpr: string | null, scopeExprs: string[]): string {
  return `${CUTOUT_CALLEE}(${profileExpr ?? ''})`
    + CUTOUT_EXTENT.chain(co.extent)
    + CUTOUT_THROUGH.chain(co.through)
    + renderScopeChain(scopeExprs);
}

/**
 * Render a create spec's cut-out: the bound profile under `varFor`'s
 * variable, the scope under `scopeExprs`. Shared by the route's preview and
 * the transform, so the previewed text is exactly what the transform writes.
 */
export function renderCreatedCutout(
  co: CutoutEditOptions,
  varFor: (producer: number) => string | null,
  scopeExprs: string[],
): string {
  return renderCutoutStatement(co, varFor(0) ?? 's', scopeExprs);
}

/**
 * Why a create spec's cut-out cannot be written, or null. The profile
 * sketch is always producers[0], bound; the scope targets are bound solid
 * producers following it. A cut-out carries no selector parts.
 */
export function cutoutCreateError(spec: ApplyFeatureEditSpec): string | null {
  const co = spec.cutout;
  const refusal = cutoutOptionsError(co);
  if (!co || refusal) {
    return malformed(co ? refusal : null);
  }
  const scope = co.scope ?? [];
  const valid = Array.isArray(scope)
    && spec.parts.length === 0
    && spec.producers.length === 1 + scope.length
    && isSketchProducer(spec, 0)
    && spec.producers[0].bind !== false
    && scope.every(producer => producer !== 0 && isScopeTargetProducer(spec, producer));
  return valid ? null : malformed();
}

/**
 * Read `cutout()` / `cutout(<sketch>)` back with its chains, in any order:
 * the profile as written (null for the last sketch, taken implicitly),
 * each word as the choice it names, the scope as every profile feature's.
 * The chains of an extrude a cut-out has no use for are left to the source,
 * where the build says the engine's refusal.
 */
export function parseCutoutChain(
  args: TSNode[],
  recognized: Map<string, ChainSegment>,
  start: number,
  end: number,
  scope: ParsedScopeChain,
): ChainParse {
  if (args.length > 1 || args[0]?.type === 'spread_element') {
    return { error: 'cutout() takes one sketch — edit it in the source' };
  }
  const foreign = CUTOUT_FOREIGN.find(name => recognized.has(name));
  if (foreign) {
    return { error: `a cut-out takes no .${foreign}() — edit it in the source` };
  }
  const extent = CUTOUT_EXTENT.read(recognized.get('extent'));
  if ('error' in extent) {
    return extent;
  }
  const through = CUTOUT_THROUGH.read(recognized.get('through'));
  if ('error' in through) {
    return through;
  }
  return {
    parsed: {
      feature: 'cutout',
      profileText: args[0]?.text ?? null,
      extent: extent.value,
      through: through.value,
      ...scope,
    },
    start,
    end,
  };
}

/**
 * Render an edited cut-out: the options as the edit gives them; the
 * profile and the scope the edit's, else the statement's own. The members
 * after the chains — a `.name('…')` — are the caller's to keep.
 */
export function renderEditedCutout(
  parsed: ParsedCutout,
  spec: EditRenderSpec,
  varFor: (producer: number) => string | null,
): { statement: string } | { error: string } {
  const edit = spec.edit?.cutout;
  const refusal = cutoutOptionsError(edit);
  if (!edit || refusal) {
    return { error: malformed(edit ? refusal : null) };
  }
  if (spec.parts.length > 0) {
    return { error: malformed('a cut-out takes no selector parts') };
  }
  let profileText = parsed.profileText;
  if (edit.profile !== undefined && edit.profile.kind !== 'keep') {
    const varName = editSourceVar(spec, edit.profile.producer, varFor);
    if (typeof varName !== 'string') {
      return varName;
    }
    profileText = varName;
  }
  const scope = resolveEditedScopeExprs(spec, CUTOUT_CALLEE, edit.scope, parsed.scopeTexts, varFor);
  if ('error' in scope) {
    return scope;
  }
  return { statement: renderCutoutStatement(edit, profileText, scope.exprs) };
}
