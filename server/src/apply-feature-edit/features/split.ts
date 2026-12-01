// split(): option types, statement rendering, chain parsing and the edit renderer.

import type { TSNode } from '../../code-editor/index.ts';
import type { SolvedEmissionTarget } from '../../../../lib/dist/selection/sketch-target.js';
import { objectLiteralEntries, resolveRepeatTargetRef } from '../ast/args.ts';
import { renderRepeatPlaneExpr, type RepeatEditTargetSource, type RepeatPlaneSpec } from './repeat.ts';
import type { ChainParse, ParsedFeatureStatement } from '../parse/parsed-statement.ts';
import { isCopyTargetProducer, isPlaneProducer, isSketchProducer } from '../producers/predicates.ts';
import type { ApplyFeatureEditSpec, EditRenderSpec } from '../spec.ts';
import { ValueSlots, type ChoiceSlot } from '../value-slots.ts';
import { OperandPicks, type OperandPick } from './operand-picks.ts';

export type SplitKeep = 'both' | 'front' | 'back';
export const SPLIT_KEEPS: readonly SplitKeep[] = ['both', 'front', 'back'];

/** The Keep dropdown's slot: a side, a variable named in its place, or the expression computing it. */
export type SplitKeepSlot = ChoiceSlot<SplitKeep>;

/**
 * The cut a split statement names when it is a plane or a sketched edge (a
 * surface or a curve is an operand pick: {@link SplitEditOptions.cut}).
 * The three plane shapes are the repeat mirror's (origin literal / plane
 * statement / picked face as `plane(<selector>)`); a sketched edge adds
 * two more: the seed as the line's statement inside a sketch producer —
 * staged into a sketch export before the statement renders
 * (`SplitSeeds`), exactly as a hole's sketch point placement is — and the
 * staged result, an expression rendered verbatim (`s.geometries.l`).
 */
export type SplitPlaneSpec =
  | RepeatPlaneSpec
  | { kind: 'sketchEdge'; producer: number; target: SolvedEmissionTarget }
  | { kind: 'expression'; expression: string };

/** One edited split's cut: keep the statement's own text, or any create-mode cut. */
export type SplitEditPlane = { kind: 'keep' } | SplitPlaneSpec;

/**
 * How a split statement is rendered and placed:
 * `split(<cut>[, { keep }], …targets)` — the default `both` renders no
 * options object. The cut is named once: `plane` for a plane or a sketched
 * edge, `cut` for a surface or a curve. Targets are the statements whose
 * solids and surfaces are cut, each bound to a variable (featureType
 * `feature` producers); an empty list is the implicit split of every solid
 * in scope. The statement lands at the end of its producers' scope — at the
 * end of the file (or the active part) when it names no statement at all.
 */
export type SplitEditOptions = {
  /** The cut when it is a plane or a sketched edge; absent when {@link cut} names it. */
  plane?: SplitPlaneSpec;
  /**
   * The cut when it is a surface or a curve — what the engine reads by what
   * it holds once built: one whole object by its variable (a surface, a
   * curve, a sketch), or the faces or the edges of one body by their one
   * selector. Absent when {@link plane} names it.
   */
  cut?: OperandPick;
  /** The pieces the split keeps, or an expression computing the side — written bare, `{ keep: side }`. */
  keep: SplitKeepSlot;
  /** The features being split, in argument order — bound producers; empty splits every solid. */
  targets: { producer: number }[];
};

/**
 * The options-object argument: `{ keep: 'front' }`, or nothing for the
 * literal default `both` — an expression always writes the object, bare
 * (`{ keep: side }`), since it may come to anything.
 */
export function renderSplitOptionsArg(keep: SplitKeepSlot): string {
  return ValueSlots.literal(keep) !== 'both' ? `{ keep: ${ValueSlots.source(keep, side => `'${side}'`)} }` : '';
}

/**
 * Render a split statement from its rendered cut expression and target
 * expressions: `split('yz')` / `split(p, { keep: 'front' }, e)` /
 * `split(s.geometries.l, e, f)`. Shared with the route's preview so the
 * previewed text is exactly what the transform writes.
 */
export function renderSplitStatement(
  so: Pick<SplitEditOptions, 'keep'>,
  planeExpr: string,
  targetExprs: string[],
): string {
  const options = renderSplitOptionsArg(so.keep);
  return `split(${[planeExpr, ...(options ? [options] : []), ...targetExprs].join(', ')})`;
}

/**
 * Render a split's cut argument. A staged seed renders its expression
 * verbatim; an unstaged seed has no rendering of its own — the transform
 * stages it first (`SplitSeeds`), so reaching it here is a programming
 * error, reported rather than guessed at.
 */
export function renderSplitPlaneExpr(
  plane: SplitPlaneSpec,
  parts: ApplyFeatureEditSpec['parts'],
  varFor: (producer: number) => string | null,
): string {
  if (plane.kind === 'expression') {
    return plane.expression;
  }
  if (plane.kind === 'sketchEdge') {
    throw new Error('a split seed edge must be exported from its sketch before the statement renders');
  }
  return renderRepeatPlaneExpr(plane, parts, varFor);
}

/**
 * Render a split's cut argument, whichever field names it: a surface or a
 * curve as its pick is written — its variable, or its selector
 * (`b.sideFaces(0, 2)`, `select(edge()…)`, a root argument, so it runs
 * before the split) — a plane or a sketched edge as
 * {@link renderSplitPlaneExpr} writes it.
 */
export function renderSplitCutExpr(
  so: Pick<SplitEditOptions, 'plane' | 'cut'>,
  parts: ApplyFeatureEditSpec['parts'],
  varFor: (producer: number) => string | null,
): string {
  if (so.cut !== undefined) {
    return OperandPicks.render([so.cut], parts, varFor)[0];
  }
  if (so.plane === undefined) {
    throw new Error('a split names its cut in plane or in cut');
  }
  return renderSplitPlaneExpr(so.plane, parts, varFor);
}

export function validSplitKeep(keep: unknown): keep is SplitKeep {
  return typeof keep === 'string' && (SPLIT_KEEPS as readonly string[]).includes(keep);
}

/**
 * Whether a create-mode cut is well formed against its spec: a selector
 * part in range, a plane producer, a sketch producer with a target line, or
 * a non-empty expression. `claimPart` records the selector part it uses so
 * the caller can check every part belongs to exactly one input.
 */
export function validSplitPlane(
  spec: Pick<ApplyFeatureEditSpec, 'producers' | 'parts'>,
  plane: SplitPlaneSpec | undefined,
  claimPart: (part: number) => boolean,
): boolean {
  if (plane === undefined || plane === null) {
    return false;
  }
  if (plane.kind === 'selector') {
    return claimPart(plane.part);
  }
  if (plane.kind === 'standard') {
    return plane.plane === 'xy' || plane.plane === 'xz' || plane.plane === 'yz';
  }
  if (plane.kind === 'plane') {
    return isPlaneProducer(spec as ApplyFeatureEditSpec, plane.producer);
  }
  if (plane.kind === 'sketchEdge') {
    return isSketchProducer(spec as ApplyFeatureEditSpec, plane.producer)
      && plane.target !== null && typeof plane.target === 'object'
      && Number.isInteger(plane.target.line) && (plane.target.line as number) >= 1;
  }
  return plane.kind === 'expression' && typeof plane.expression === 'string' && plane.expression.trim() !== '';
}

/** What a surface or curve cut may be: the operand kinds the engine reads a cut argument as. */
const OPERAND_CUT_KINDS = ['surface', 'curve'] as const;

/**
 * Whether a surface or curve cut is well formed against its spec: a bound
 * surface or curve producer, or a selector part in range naming faces or
 * edges — one whose part does not say what it names is let through, the
 * engine deciding at build ({@link OperandPicks.validate}). `claimPart`
 * records the selector part it uses.
 */
export function validSplitOperand(
  spec: Pick<ApplyFeatureEditSpec, 'producers' | 'parts'>,
  cut: OperandPick | undefined,
  claimPart: (part: number) => boolean,
): boolean {
  if (cut === undefined || cut === null) {
    return false;
  }
  const fits = OPERAND_CUT_KINDS.some(kind => !('error' in OperandPicks.validate(kind, [cut], 'the cut', spec)));
  return fits && (cut.kind !== 'selector' || claimPart(cut.part));
}

/**
 * Whether a create-mode split names its cut once, and well: a plane or a
 * sketched edge in `plane` ({@link validSplitPlane}), or a surface or a
 * curve in `cut` ({@link validSplitOperand}) — never both.
 */
export function validSplitCut(
  spec: Pick<ApplyFeatureEditSpec, 'producers' | 'parts'>,
  so: Pick<SplitEditOptions, 'plane' | 'cut'>,
  claimPart: (part: number) => boolean,
): boolean {
  if (so.cut !== undefined) {
    return so.plane === undefined && validSplitOperand(spec, so.cut, claimPart);
  }
  return validSplitPlane(spec, so.plane, claimPart);
}

/**
 * The options a dialog may write: a keep that is a side, a reference, or an
 * expression — the statement's own (`kept`) taken as it was, typed text
 * checked as a number row's is.
 */
export function validSplitOptions(so: unknown, kept?: ReadonlySet<string>): so is Pick<SplitEditOptions, 'keep'> {
  const s = so as Pick<SplitEditOptions, 'keep'> | undefined;
  return s !== undefined && s !== null && ValueSlots.validChoice(s.keep, SPLIT_KEEPS, kept);
}

/**
 * A `split(<cut>[, options], …targets)` statement's dialog-editable
 * reading. The cut and target expressions are preserved verbatim; the
 * options object must be a plain literal of `keep` — a side, a name
 * standing for one, or the expression computing it; a literal that is no
 * side is refused, the dropdown having nothing to show for it — anything
 * else is a shape the dialog would silently drop on a rewrite, so it
 * refuses. An argument-less target list is legal — an implicit split cuts
 * every solid in scope — and reads as the empty list.
 */
export function parseSplitChain(
  args: TSNode[],
  start: number,
  end: number,
): ChainParse {
  if (args.length < 1) {
    return { error: 'the split has fewer arguments than the dialog understands' };
  }
  let keep: SplitKeepSlot = 'both';
  let rest = args.slice(1);
  if (rest.length > 0 && rest[0].type === 'object') {
    const entries = objectLiteralEntries(rest[0]);
    if (!entries) {
      return { error: 'the split options are not a plain object literal — edit them in the source' };
    }
    for (const [key, node] of entries) {
      if (key === 'keep') {
        const value = ValueSlots.choice(node, SPLIT_KEEPS);
        if (value === null) {
          return { error: "the split keep option is not 'both', 'front' or 'back' — edit it in the source" };
        }
        keep = value;
      } else {
        return { error: `the split option '${key}' has no dialog — edit it in the source` };
      }
    }
    rest = rest.slice(1);
  }
  return {
    parsed: {
      feature: 'split',
      planeText: args[0].text,
      keep,
      targetTexts: rest.map(n => n.text),
      targetRefs: rest.map(n => resolveRepeatTargetRef(n, start)),
    },
    start,
    end,
  };
}

/**
 * Render an edited split statement: resolve the cut — a keep entry re-reads
 * the statement's own argument text, a re-sourced one renders from
 * producers/parts like create mode (a seed edge already staged into its
 * expression), a re-picked surface or curve as its pick — and the target
 * list (`verbatim` keeps by position, re-picked features by bound producer;
 * an absent list keeps every statement target, an empty one makes the
 * split implicit). The options object is rewritten from `keep`, the
 * statement's own when the edit leaves it out. Selector parts must be
 * covered exactly once — for a split the cut is the only input that can
 * claim one.
 */
export function renderEditedSplit(
  parsed: Extract<ParsedFeatureStatement, { feature: 'split' }>,
  spec: EditRenderSpec,
  varFor: (producer: number) => string | null,
): { statement: string } | { error: string } {
  const opts = spec.edit?.split;
  // The expressions the statement already holds: a Keep row left alone
  // sends its own back, which the write takes whatever the text.
  const kept = ValueSlots.kept(parsed);
  const keep = opts?.keep ?? parsed.keep;
  if (!opts || !validSplitOptions({ keep }, kept)) {
    return { error: 'malformed split edit spec' };
  }
  const usedParts = new Set<number>();
  const claimPart = (part: number): boolean => {
    if (!Number.isInteger(part) || part < 0 || part >= spec.parts.length || usedParts.has(part)) {
      return false;
    }
    usedParts.add(part);
    return true;
  };

  const plane = opts.plane ?? { kind: 'keep' };
  let planeExpr: string;
  if (opts.cut !== undefined) {
    if (plane.kind !== 'keep') {
      return { error: 'malformed split edit spec: the cut is named as a plane and as a surface or curve' };
    }
    if (!validSplitOperand(spec, opts.cut, claimPart)) {
      return { error: 'malformed split edit spec: bad cut' };
    }
    planeExpr = renderSplitCutExpr({ cut: opts.cut }, spec.parts, OperandPicks.editNamer(spec, varFor));
  } else if (plane.kind === 'keep') {
    planeExpr = parsed.planeText;
  } else {
    if (plane.kind === 'sketchEdge') {
      return { error: 'malformed split edit spec: the seed edge was not exported from its sketch' };
    }
    if (!validSplitPlane(spec, plane, claimPart)) {
      return { error: 'malformed split edit spec: bad cut' };
    }
    planeExpr = renderSplitPlaneExpr(plane, spec.parts, varFor);
  }

  let targetExprs = parsed.targetTexts;
  if (opts.targets !== undefined) {
    if (!Array.isArray(opts.targets)) {
      return { error: 'malformed split edit spec: bad target list' };
    }
    const usedVerbatim = new Set<number>();
    const exprs: string[] = [];
    for (const target of opts.targets as RepeatEditTargetSource[]) {
      if (target?.kind === 'verbatim') {
        if (!Number.isInteger(target.sourceIndex) || target.sourceIndex < 0
          || target.sourceIndex >= parsed.targetTexts.length || usedVerbatim.has(target.sourceIndex)) {
          return { error: 'malformed split edit spec: a kept target no longer matches the statement' };
        }
        usedVerbatim.add(target.sourceIndex);
        exprs.push(parsed.targetTexts[target.sourceIndex]);
      } else if (target?.kind === 'feature') {
        if (!isCopyTargetProducer(spec as ApplyFeatureEditSpec, target.producer)) {
          return { error: 'malformed split edit spec: a target references a non-feature producer' };
        }
        exprs.push(varFor(target.producer) ?? spec.producers[target.producer].nameHint ?? 'f');
      } else {
        return { error: 'malformed split edit spec: unknown target kind' };
      }
    }
    targetExprs = exprs;
  }
  if (usedParts.size !== spec.parts.length) {
    return { error: 'malformed split edit spec: a selector part belongs to no input' };
  }

  return { statement: renderSplitStatement({ keep }, planeExpr, targetExprs) };
}
