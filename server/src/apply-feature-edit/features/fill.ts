// fill(...boundary): option types, statement rendering, chain parsing, the edit renderer and the staging of its guides that are sketch points.

import type { TSNode } from '../../code-editor/index.ts';
import type { ChainSegment } from '../ast/chain.ts';
import type { ChainParse, ParsedFeatureStatement } from '../parse/parsed-statement.ts';
import type { ApplyFeatureEditSpec, EditRenderSpec } from '../spec.ts';
import { EndSpecs } from './end.ts';
import type { KeptOperand } from './operand-picks.ts';
import { OperandRows, type RowEdits, type RowPick, type RowPicks } from './operand-rows.ts';
import { WordOption } from './word-option.ts';

/** The callee a fill's statement calls. It has one form. */
export const FILL_CALLEE = 'fill';

/** The rows of a fill: the boundary, the faces to be continuous with, and the guides. */
export type FillRow = 'boundary' | 'adjacent' | 'guides';

/** The row of a fill whose picks may be points. */
export type FillGuideRow = 'guides';

/** How the fill meets the faces beside its boundary: position (the default, first), tangent or curvature. */
export const FILL_CONTINUITIES = ['g0', 'g1', 'g2'] as const;

export type FillContinuity = typeof FILL_CONTINUITIES[number];

/** `.continuity()`: one value for every matched boundary edge, nothing at the default. */
export const FILL_CONTINUITY = new WordOption<FillContinuity>('continuity', FILL_CONTINUITIES);

/** The refusal of a row whose list is spread, which cannot be shown pick by pick. */
function spreadRefusal(call: string, row: string): string {
  return `${call} spreads a list into its ${row}, so they cannot be shown one by one — edit it in the source`;
}

/**
 * The rows `fill(...boundary).adjacent(...faces).guides(...guides)` is
 * written from. The boundary is the call's arguments: curve picks — a
 * sketch or a curve whole by its statement's variable, edges of a body by
 * their selector — in any order, the edges picked on one body synthesized
 * together. The adjacent faces and the guides are chained rows, each
 * written only when it holds a pick: surface picks synthesized together,
 * and guides in pick order — curves as the boundary's, and points. A list
 * among a row's arguments reads as its elements, as the engine reads it.
 */
export const FILL_ROWS = new OperandRows<FillRow, FillGuideRow>({
  callee: FILL_CALLEE,
  tool: 'fill',
  rows: {
    boundary: {
      kind: 'curve',
      label: 'the boundary row',
      wants: 'the edges of one closed loop',
      rest: { ordered: false, spread: spreadRefusal('fill()', 'boundary pieces') },
    },
    adjacent: {
      kind: 'surface',
      label: 'the adjacent faces row',
      wants: 'faces',
      chain: true,
      rest: { ordered: false, spread: spreadRefusal('.adjacent()', 'faces') },
    },
    guides: {
      kind: 'guide',
      label: 'the guides row',
      wants: 'points or curves',
      chain: true,
      rest: { ordered: true, spread: spreadRefusal('.guides()', 'guides') },
    },
  },
  shapeError: 'fill() is given an empty list among its picks — edit it in the source',
});

/**
 * How a fill statement is rendered and placed: `fill(<boundary>…)`, then
 * `.continuity('g1' | 'g2')`, left out at position; `.adjacent(<faces>…)`,
 * left out when the row is empty and at position continuity, where it has
 * no effect; `.guides(<guides>…)`, left out when the row is empty. It lands
 * at the end of the scope its picks pin.
 */
export type FillEditOptions = RowPicks<FillRow, FillGuideRow> & {
  continuity: FillContinuity;
};

/**
 * An edit of a fill: each row the statement's own, verbatim, while kept
 * (absent too), or its whole new list — none at all empties a chained row;
 * the continuity replaced when given, else as the statement has it.
 */
export type FillEdit = RowEdits<FillRow, FillGuideRow> & {
  continuity?: FillContinuity;
};

/** The parsed reading of a fill statement. */
type ParsedFill = Extract<ParsedFeatureStatement, { feature: 'fill' }>;

/** The statement from each row's argument and the continuity, each chain left out as {@link FillEditOptions} says, in canonical order. */
function statementOf(args: Record<FillRow, string>, continuity: FillContinuity): string {
  return FILL_ROWS.call(args)
    + FILL_CONTINUITY.chain(continuity)
    + (continuity === 'g0' ? '' : FILL_ROWS.chain('adjacent', args))
    + FILL_ROWS.chain('guides', args);
}

/**
 * Render a fill statement from its rows' picks and its continuity, each
 * producer under `varFor`'s variable. Shared by the route's preview and the
 * transform, so the previewed text is exactly what the transform writes.
 * Its guides are staged first: a sketch point is named by its export.
 */
export function renderFillStatement(
  fill: FillEditOptions,
  parts: ApplyFeatureEditSpec['parts'],
  varFor: (producer: number) => string | null,
): string {
  return statementOf(FILL_ROWS.arguments(fill, parts, varFor), fill.continuity);
}

/**
 * Read `fill(...boundary)` back: the boundary's pieces — each argument, a
 * list's elements — the adjacent faces and the guides off their chains,
 * none where the statement does not chain them, each with the statement a
 * bare variable names and the arguments as written, which a kept row writes
 * again; and the continuity, position when the statement leaves it out. The
 * chains may come in any order. A spread in a row, an empty list or a
 * continuity that is not one of its words is refused.
 */
export function parseFillChain(
  args: TSNode[],
  recognized: Map<string, ChainSegment>,
  start: number,
  end: number,
): ChainParse {
  const rows = FILL_ROWS.parse(args, start, recognized);
  if ('error' in rows) {
    return rows;
  }
  const continuity = FILL_CONTINUITY.read(recognized.get('continuity'));
  if ('error' in continuity) {
    return continuity;
  }
  return { parsed: { feature: 'fill', continuity: continuity.value, ...rows }, start, end };
}

/**
 * Why a create spec cannot be written, or null: the continuity one of its
 * words; the boundary at least one curve pick; the adjacent faces surface
 * picks and the guides curve picks or points — a sketch point already
 * staged into its expression — either row empty when the fill has none;
 * and every selector part belonging to exactly one pick.
 */
export function fillCreateError(spec: ApplyFeatureEditSpec): string | null {
  const fill = spec.fill;
  if (!fill || !FILL_CONTINUITY.has(fill.continuity)) {
    return FILL_ROWS.malformed();
  }
  const rows = FILL_ROWS.check(fill, spec);
  return 'error' in rows ? rows.error : FILL_ROWS.partsError(rows.parts, spec);
}

/**
 * Render an edited fill: each row the statement's own, verbatim, while
 * kept, or its new list; the continuity as the edit gives it, else as the
 * statement has it. The chains are written in their canonical order — so
 * `.adjacent(…)` is left out once the fill meets its neighbours in position
 * only, whatever the row holds. The members after them — a `.name('…')` —
 * are the caller's to keep.
 */
export function renderEditedFill(
  parsed: ParsedFill,
  spec: EditRenderSpec,
  varFor: (producer: number) => string | null,
): { statement: string } | { error: string } {
  const edit: FillEdit = spec.edit?.fill ?? {};
  const continuity = edit.continuity ?? parsed.continuity;
  if (!FILL_CONTINUITY.has(continuity)) {
    return { error: FILL_ROWS.malformed('bad continuity') };
  }
  const rows = FILL_ROWS.edited(edit, parsed, spec, varFor);
  if ('error' in rows) {
    return rows;
  }
  const error = FILL_ROWS.partsError(rows.parts, spec);
  return error ? { error } : { statement: statementOf(rows.args, continuity) };
}

/**
 * A fill's guides that are sketch points are named through their sketches'
 * return values (`s.geometries.p1`), which may not exist yet: the exports
 * are authored first, in one pass against the original buffer — as a
 * bridge's sketch point ends are — and the spec then names each by its
 * expression, so an Apply is one write and a refusal never leaves a
 * half-edited file.
 */
export class FillGuidePoints {
  /** The guides a create or an edit spec carries: the new list of an edit, none for a kept row. */
  private static guides(spec: ApplyFeatureEditSpec): (RowPick | KeptOperand)[] {
    if (!spec.edit) {
      return spec.fill?.guides ?? [];
    }
    const guides = spec.edit.fill?.guides;
    return guides?.kind === 'picks' ? guides.picks : [];
  }

  /** Whether the spec's fill has a guide a sketch must export first. */
  static needsStaging(spec: ApplyFeatureEditSpec): boolean {
    return spec.feature === 'fill'
      && FillGuidePoints.guides(spec).some(guide => guide.kind === 'point' && EndSpecs.isSketchPoint(guide.point));
  }

  /** Author every export the spec's sketch point guides need; the spec comes back naming each by its expression. */
  static async prepare(code: string, spec: ApplyFeatureEditSpec): Promise<{ code: string; spec: ApplyFeatureEditSpec } | { error: string }> {
    if (!FillGuidePoints.needsStaging(spec)) {
      return { code, spec };
    }
    const guides = FillGuidePoints.guides(spec);
    const staged = await EndSpecs.stage(code, spec, guides.map(guide => guide.kind === 'point' ? guide.point : undefined));
    if ('error' in staged) {
      return staged;
    }
    const named = guides.map((guide, i) => guide.kind === 'point' ? { kind: 'point' as const, point: staged.ends[i]! } : guide);
    const next = staged.spec;
    return {
      code: staged.code,
      spec: next.edit
        ? { ...next, edit: { ...next.edit, fill: { ...next.edit.fill, guides: { kind: 'picks', picks: named } } } }
        : { ...next, fill: { ...next.fill!, guides: named as RowPick[] } },
    };
  }
}
