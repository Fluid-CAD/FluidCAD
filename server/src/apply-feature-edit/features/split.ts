// split(): option types, statement rendering, chain parsing and the edit renderer.

import type { TSNode } from '../../code-editor/index.ts';
import type { SolvedEmissionTarget } from '../../../../lib/dist/selection/sketch-target.js';
import { objectLiteralEntries, resolveRepeatTargetRef } from '../ast/args.ts';
import type { ChainSegment } from '../ast/chain.ts';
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
 * One target of a split as a create spec carries it, every target of one
 * mode: a statement whose solids the split cuts — a bound feature producer,
 * `{ producer }` (the solid mode) — or what it divides (the face mode): a
 * surface whole, a bound surface producer, or faces of bodies by their
 * selector part ({@link OperandPick}).
 */
export type SplitTarget = { producer: number } | OperandPick;

/** One target of an edited split: one of the statement's own kept by its place, a re-picked solid statement, or a re-picked surface or faces. */
export type SplitEditTarget = RepeatEditTargetSource | OperandPick;

/**
 * How a split statement is rendered and placed: `split(<cut>, …targets)`,
 * then `.keep(<side>)` when it keeps one side — the default `both` writes no
 * chain. The cut is named once: `plane` for a plane or a sketched edge,
 * `cut` for a surface or a curve. The targets are of one mode
 * ({@link SplitTarget}): the statements whose solids are cut, each bound to
 * a variable, an empty list the implicit split of every solid in scope; or
 * the faces divided — a surface whole by its variable, faces of bodies by
 * their selector — each an argument of its own. The statement lands at the
 * end of its producers' scope — at the end of the file (or the active part)
 * when it names no statement at all.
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
  /** The pieces the split keeps, or an expression computing the side — written as the chain, `.keep(side)`. */
  keep: SplitKeepSlot;
  /** What the split cuts or divides, in argument order, all of one mode; empty splits every solid. */
  targets: SplitTarget[];
};

/**
 * The `.keep()` chain: `.keep('front')`, or nothing for the literal default
 * `both` — an expression always writes the chain, bare (`.keep(side)`),
 * since it may come to anything.
 */
export function renderSplitKeepChain(keep: SplitKeepSlot): string {
  return ValueSlots.literal(keep) !== 'both' ? `.keep(${ValueSlots.source(keep, side => `'${side}'`)})` : '';
}

/**
 * Render a split statement from its rendered cut expression and target
 * expressions: `split('yz')` / `split(p, e).keep('front')` /
 * `split(s.geometries.l, e, f)`. Shared with the route's preview so the
 * previewed text is exactly what the transform writes.
 */
export function renderSplitStatement(
  so: Pick<SplitEditOptions, 'keep'>,
  planeExpr: string,
  targetExprs: string[],
): string {
  return `split(${[planeExpr, ...targetExprs].join(', ')})${renderSplitKeepChain(so.keep)}`;
}

/** Whether a split target is a face-mode pick — a surface or faces — rather than a solid statement. */
function isFaceTarget(target: SplitTarget): target is OperandPick {
  return 'kind' in target;
}

/**
 * The target arguments, in order: a solid statement by its variable (`f`
 * when `varFor` has none), a surface by its variable and faces by their
 * selector, as a surface operand is written ({@link OperandPicks.render}).
 */
export function renderSplitTargetExprs(
  targets: SplitTarget[],
  parts: ApplyFeatureEditSpec['parts'],
  varFor: (producer: number) => string | null,
): string[] {
  return targets.map(target => isFaceTarget(target)
    ? OperandPicks.render([target], parts, varFor)[0]
    : varFor(target.producer) ?? 'f');
}

/**
 * Whether a create spec's targets are of one mode, and well formed: bound
 * feature producers, each once — the solids it cuts, none for every solid
 * in scope — or surface picks, each once: bound surface producers and
 * selector parts naming faces, `claimPart` recording the parts they use.
 */
export function validSplitTargets(
  spec: Pick<ApplyFeatureEditSpec, 'producers' | 'parts'>,
  targets: unknown,
  claimPart: (part: number) => boolean,
): boolean {
  if (!Array.isArray(targets) || targets.some(target => typeof target !== 'object' || target === null)) {
    return false;
  }
  const picks = (targets as SplitTarget[]).filter(isFaceTarget);
  if (picks.length === 0) {
    const producers = (targets as { producer: number }[]).map(target => target.producer);
    return producers.every(producer => isCopyTargetProducer(spec as ApplyFeatureEditSpec, producer))
      && new Set(producers).size === producers.length;
  }
  if (picks.length !== targets.length) {
    return false;
  }
  const valid = OperandPicks.validate('surface', picks, 'the targets', spec);
  return !('error' in valid)
    && OperandPicks.distinct(valid).length === valid.length
    && valid.every(pick => pick.kind !== 'selector' || claimPart(pick.part));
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

/** The words of a side the dialog's dropdown cannot show. */
const NOT_A_SIDE = "is not 'both', 'front' or 'back' — edit it in the source";

/**
 * The side the deprecated options object names — `{ keep: <side> }` —
 * or null for an object that names none (`{}`). Any other key, or an
 * object that is no plain literal, is a shape the dialog would drop on a
 * rewrite, so it refuses.
 */
function readKeepOption(object: TSNode): { keep: SplitKeepSlot | null } | { error: string } {
  const entries = objectLiteralEntries(object);
  if (!entries) {
    return { error: 'the split options are not a plain object literal — edit them in the source' };
  }
  let keep: SplitKeepSlot | null = null;
  for (const [key, node] of entries) {
    if (key !== 'keep') {
      return { error: `the split option '${key}' has no dialog — edit it in the source` };
    }
    keep = ValueSlots.choice(node, SPLIT_KEEPS);
    if (keep === null) {
      return { error: `the split keep option ${NOT_A_SIDE}` };
    }
  }
  return { keep };
}

/** The side the `.keep(<side>)` chain names: its one argument. */
function readKeepChain(segment: ChainSegment): { keep: SplitKeepSlot } | { error: string } {
  const keep = segment.args.length === 1 ? ValueSlots.choice(segment.args[0], SPLIT_KEEPS) : null;
  return keep === null ? { error: `the .keep() argument ${NOT_A_SIDE}` } : { keep };
}

/**
 * A `split(<cut>, …targets).keep(<side>)` statement's dialog-editable
 * reading. The cut and target expressions are preserved verbatim. The side
 * — a literal, a name standing for one, or the expression computing it —
 * comes from the `.keep()` chain, or from the deprecated options object
 * after the cut (`split(cut, { keep }, …targets)`), which an edit rewrites
 * as the chain; `both` when neither names one. A literal that is no side is
 * refused, the dropdown having nothing to show for it; so are an options
 * object holding anything but `keep` and a side named both ways — shapes
 * the dialog would silently drop on a rewrite. An argument-less target list
 * is legal — an implicit split cuts every solid in scope — and reads as the
 * empty list.
 */
export function parseSplitChain(
  args: TSNode[],
  recognized: Map<string, ChainSegment>,
  start: number,
  end: number,
): ChainParse {
  if (args.length < 1) {
    return { error: 'the split has fewer arguments than the dialog understands' };
  }
  let keep: SplitKeepSlot | null = null;
  let rest = args.slice(1);
  if (rest.length > 0 && rest[0].type === 'object') {
    const option = readKeepOption(rest[0]);
    if ('error' in option) {
      return option;
    }
    keep = option.keep;
    rest = rest.slice(1);
  }
  const chained = recognized.get('keep');
  if (chained) {
    if (keep !== null) {
      return { error: 'the split names its side twice, in { keep } and in .keep() — edit it in the source' };
    }
    const chain = readKeepChain(chained);
    if ('error' in chain) {
      return chain;
    }
    keep = chain.keep;
  }
  return {
    parsed: {
      feature: 'split',
      planeText: args[0].text,
      keep: keep ?? 'both',
      targetTexts: rest.map(n => n.text),
      targetRefs: rest.map(n => resolveRepeatTargetRef(n, start)),
    },
    start,
    end,
  };
}

/**
 * An edited split's target arguments, in the order given: a target the
 * statement keeps as written, by its place; a re-picked solid statement by
 * its variable; a re-picked surface or faces as a surface operand is
 * written, `claimPart` recording the selector parts they use. The new
 * targets are of one mode: solids beside faces are refused.
 */
function editedSplitTargets(
  targets: unknown,
  targetTexts: string[],
  spec: EditRenderSpec,
  varFor: (producer: number) => string | null,
  claimPart: (part: number) => boolean,
): { exprs: string[] } | { error: string } {
  if (!Array.isArray(targets)) {
    return { error: 'malformed split edit spec: bad target list' };
  }
  const name = OperandPicks.editNamer(spec, varFor);
  const usedVerbatim = new Set<number>();
  const modes = new Set<'solid' | 'face'>();
  const exprs: string[] = [];
  for (const target of targets as (SplitEditTarget | null)[]) {
    if (target?.kind === 'verbatim') {
      if (!Number.isInteger(target.sourceIndex) || target.sourceIndex < 0
        || target.sourceIndex >= targetTexts.length || usedVerbatim.has(target.sourceIndex)) {
        return { error: 'malformed split edit spec: a kept target no longer matches the statement' };
      }
      usedVerbatim.add(target.sourceIndex);
      exprs.push(targetTexts[target.sourceIndex]);
    } else if (target?.kind === 'feature') {
      if (!isCopyTargetProducer(spec as ApplyFeatureEditSpec, target.producer)) {
        return { error: 'malformed split edit spec: a target references a non-feature producer' };
      }
      modes.add('solid');
      exprs.push(name(target.producer) ?? 'f');
    } else if (target?.kind === 'producer' || target?.kind === 'selector') {
      const valid = OperandPicks.validate('surface', [target], 'a target', spec);
      if ('error' in valid) {
        return { error: `malformed split edit spec: ${valid.error}` };
      }
      if (target.kind === 'selector' && !claimPart(target.part)) {
        return { error: 'malformed split edit spec: a selector part belongs to two inputs' };
      }
      modes.add('face');
      exprs.push(...OperandPicks.render(valid, spec.parts, name));
    } else {
      return { error: 'malformed split edit spec: unknown target kind' };
    }
  }
  if (modes.size > 1) {
    return { error: 'malformed split edit spec: the targets are solids or faces, not both' };
  }
  return { exprs };
}

/**
 * Render an edited split statement: resolve the cut — a keep entry re-reads
 * the statement's own argument text, a re-sourced one renders from
 * producers/parts like create mode (a seed edge already staged into its
 * expression), a re-picked surface or curve as its pick — and the target
 * list ({@link editedSplitTargets}; an absent list keeps every statement
 * target, an empty one makes the split implicit). The side is written as
 * the `.keep()` chain — the statement's own when the edit leaves it out,
 * whichever form wrote it — and none for `both`. Selector parts must be
 * covered exactly once, by the cut and the targets.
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
    const targets = editedSplitTargets(opts.targets, parsed.targetTexts, spec, varFor, claimPart);
    if ('error' in targets) {
      return targets;
    }
    targetExprs = targets.exprs;
  }
  if (usedParts.size !== spec.parts.length) {
    return { error: 'malformed split edit spec: a selector part belongs to no input' };
  }

  return { statement: renderSplitStatement({ keep }, planeExpr, targetExprs) };
}
