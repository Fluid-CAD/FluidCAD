// Curve and surface operands: the picks an operand slot holds, their rendering, read-back and check.

import type { SolvedEmissionTarget } from '../../../../lib/dist/selection/sketch-target.js';
import { isExpressionText, type TSNode } from '../../code-editor/index.ts';
import { resolveRepeatTargetRef, type OperandList } from '../ast/args.ts';
import { isSketchProducer, isSurfaceProducer, isWireProducer } from '../producers/predicates.ts';
import { renderSelectorPartExpr } from '../render/selectors.ts';
import type { ApplyFeatureEditSpec } from '../spec.ts';

/**
 * One pick of a curve or surface operand. A click on standalone construction
 * geometry means the whole object — a sketch, a curve object, an object
 * holding a surface — and is written as that statement's variable; a click
 * on a body means the edge or the face itself, written as a selector.
 */
export type OperandPick =
  /** A whole object, by its statement: `producers[producer]`, bound to a variable. */
  | { kind: 'producer'; producer: number }
  /** An edge or a face of a body: the selector rendered from `parts[part]`. */
  | { kind: 'selector'; part: number };

/**
 * One entity of a sketch as a curve operand of its own — a line, an arc, a
 * spline picked where its sketch was not: an entity statement of the sketch
 * `producers[producer]`, by its `target` (the line it is drawn on). It is
 * named through the sketch's return value (`s.geometries.l1`), which may
 * not exist yet, so the export staging authors it first
 * (`OperandRowExports`, `SurfaceProfiles.prepare`) and the pick is written
 * as a {@link StagedPick}.
 */
export type SketchEntityPick = { kind: 'sketch'; producer: number; target: SolvedEmissionTarget };

/** A sketch entity once staged: the expression its export wrote. Only the staging produces it. */
export type StagedPick = { kind: 'expression'; expression: string };

/** One pick of a curve operand: a whole curve, edges of a body, or one entity of a sketch on its own. */
export type CurvePick = OperandPick | SketchEntityPick | StagedPick;

/**
 * One of the statement's own operands kept by an edit, as written: the
 * element at `sourceIndex` of the slot the statement holds (re-read at apply
 * time, never text captured when the dialog opened).
 */
export type KeptOperand = { kind: 'verbatim'; sourceIndex: number };

/**
 * One element of a slot an edit replaces: a new pick, or one of the
 * statement's own operands kept as written — so an edit says "kept, new,
 * kept" in the order it writes them, and adding, removing or moving an
 * operand rewrites nothing of the ones that stay.
 */
export type OperandEditPick = OperandPick | KeptOperand;

/**
 * An operand slot in an edit: keep the statement's own argument text, or
 * replace it with these elements, in this order — new picks, and operands of
 * the statement kept as written ({@link KeptOperand}). An absent slot reads
 * as `keep`, so an edit that touches only values leaves the operand
 * byte-identical.
 */
export type OperandEdit = { kind: 'keep' } | { kind: 'picks'; picks: OperandEditPick[] };

/** The producers and selector parts an operand's picks index into. */
type OperandSpec = Pick<ApplyFeatureEditSpec, 'producers' | 'parts'>;

/** What each kind of slot takes, as a refusal says it. */
const TAKES = { curve: 'curves and edges', surface: 'surfaces and faces' } as const;

/**
 * The picks of a curve or surface operand slot, for every tool that takes
 * one: how they are written into a statement, read back out of one, and
 * checked against the spec that carries them. A tool's statement renderer is
 * its callee, its operand arguments from here, and its chained options.
 */
export class OperandPicks {
  /**
   * One expression per pick, in pick order: a whole object's bound variable
   * (the caller's `varFor` supplies its fallback name; `f` when it has
   * none), an edge's or a face's selector. Shared with the routes'
   * previews, which pass their namer's variables; the transform passes its
   * bindings'.
   */
  static render(
    picks: OperandPick[],
    parts: ApplyFeatureEditSpec['parts'],
    varFor: (producer: number) => string | null,
  ): string[] {
    return picks.map(pick => {
      if (pick.kind === 'producer') {
        return varFor(pick.producer) ?? 'f';
      }
      const part = parts[pick.part];
      return renderSelectorPartExpr(part, part.producer === null ? null : varFor(part.producer), varFor);
    });
  }

  /**
   * The variable an edit writes for a producer: the transform's binding,
   * else the producer's own hint — what a re-picked operand's whole object
   * is written as.
   */
  static editNamer(
    spec: Pick<ApplyFeatureEditSpec, 'producers'>,
    varFor: (producer: number) => string | null,
  ): (producer: number) => string | null {
    return producer => varFor(producer) ?? spec.producers[producer].nameHint ?? null;
  }

  /**
   * One argument for a slot: the bare expression for a single pick
   * (`sweep(spine)`), a list for several (`[a, b.sideEdges(0)]`).
   */
  static argument(exprs: string[]): string {
    return exprs.length === 1 ? exprs[0] : `[${exprs.join(', ')}]`;
  }

  /**
   * The expressions an edited slot writes: the statement's own texts while
   * the slot is kept; once it is replaced, each element in the order given —
   * a new pick rendered, a kept operand the text `kept` has at its index
   * (one the statement does not have writes nothing: {@link keeps} is the
   * check).
   */
  static edited(
    edit: OperandEdit | undefined,
    kept: string[],
    parts: ApplyFeatureEditSpec['parts'],
    varFor: (producer: number) => string | null,
  ): string[] {
    if (edit === undefined || edit.kind === 'keep') {
      return kept;
    }
    return edit.picks.flatMap(pick => {
      if (pick.kind !== 'verbatim') {
        return OperandPicks.render([pick], parts, varFor);
      }
      return OperandPicks.keeps(pick, kept) ? [kept[pick.sourceIndex]] : [];
    });
  }

  /** Whether `pick` names an operand the statement's slot has: an index into `kept`. */
  static keeps(pick: KeptOperand, kept: string[]): boolean {
    return Number.isInteger(pick.sourceIndex) && pick.sourceIndex >= 0 && pick.sourceIndex < kept.length;
  }

  /**
   * The elements of a slot with each named once, the first time it is
   * given: the same whole object, the same selector part, the same kept
   * operand or — in a guide row — the same point a second time is the same
   * piece of geometry, and so is the same entity of a sketch; it writes
   * nothing. An element of no known kind stays, for the check to refuse.
   */
  static distinct<P>(picks: P[]): P[] {
    const seen = new Set<string>();
    return picks.filter(raw => {
      const pick = raw as {
        kind?: unknown; producer?: unknown; part?: unknown; sourceIndex?: unknown; point?: unknown; target?: unknown; expression?: unknown;
      } | null;
      const named = pick?.kind === 'producer' ? pick.producer
        : pick?.kind === 'selector' ? pick.part
          : pick?.kind === 'verbatim' ? pick.sourceIndex
            : pick?.kind === 'point' && pick.point ? JSON.stringify(pick.point)
              : pick?.kind === 'sketch' && pick.target ? JSON.stringify([pick.producer, pick.target])
                : pick?.kind === 'expression' ? pick.expression : undefined;
      if (typeof named !== 'number' && typeof named !== 'string') {
        return true;
      }
      const key = `${String(pick!.kind)}:${named}`;
      if (seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    });
  }

  /**
   * Reads a slot's argument back: a list's elements, or the bare expression
   * as the one element, each with the statement a bare variable names. The
   * texts are verbatim — whatever the argument holds is what a kept slot
   * writes again — so nothing is refused here.
   */
  static parse(arg: TSNode, start: number): OperandList {
    return OperandPicks.parseArguments(OperandPicks.elements(arg), start);
  }

  /** The operands an argument holds: a list's elements, or the bare expression as the one. */
  static elements(arg: TSNode): TSNode[] {
    return arg.type === 'array' ? arg.namedChildren.filter(child => child.type !== 'comment') : [arg];
  }

  /** Reads a slot written as the call's own arguments, one operand each (`fuse(a, b)`). */
  static parseArguments(args: TSNode[], start: number): OperandList {
    return {
      texts: args.map(arg => arg.text),
      refs: args.map(arg => resolveRepeatTargetRef(arg, start)),
    };
  }

  /**
   * Reads `picks` as the picks of `slot` in `spec`. A curve slot takes
   * curve producers (a bound wire or sketch statement) and edge selectors;
   * a surface slot takes surface holders and face selectors. A selector
   * whose part does not say what it names (a whole feature, a custom
   * accessor) is let through: the engine decides at build. The refusal
   * names the slot.
   */
  static validate(
    kind: 'curve' | 'surface',
    picks: unknown,
    slot: string,
    spec: OperandSpec,
  ): OperandPick[] | { error: string } {
    if (!Array.isArray(picks)) {
      return { error: `${slot} must be a list of picks` };
    }
    const valid: OperandPick[] = [];
    for (const pick of picks as { kind?: unknown; producer?: unknown; part?: unknown }[]) {
      if (pick?.kind === 'producer') {
        const producer = pick.producer as number;
        const fits = kind === 'curve'
          ? isWireProducer(spec as ApplyFeatureEditSpec, producer)
          : isSurfaceProducer(spec as ApplyFeatureEditSpec, producer);
        if (!fits || !spec.producers[producer].bind) {
          return { error: `${slot} takes ${TAKES[kind]}: a pick references a statement that is neither` };
        }
        valid.push({ kind: 'producer', producer });
        continue;
      }
      if (pick?.kind !== 'selector') {
        return { error: `${slot} holds a pick of an unknown kind` };
      }
      const part = pick.part as number;
      if (!Number.isInteger(part) || part < 0 || part >= spec.parts.length) {
        return { error: `${slot} holds a pick that references no selector part` };
      }
      const names = OperandPicks.namedBy(spec.parts[part]);
      if (names !== null && names !== (kind === 'curve' ? 'edge' : 'face')) {
        return { error: `${slot} takes ${TAKES[kind]}, not ${names === 'face' ? 'a face' : 'an edge'}` };
      }
      valid.push({ kind: 'selector', part });
    }
    return valid;
  }

  /**
   * Reads `pick` as one pick of the curve operand `slot`: a whole curve or
   * edges of a body as {@link validate} reads them, an entity of a sketch
   * by its sketch producer and its target, a staged one by its expression.
   */
  static validateCurve(pick: unknown, slot: string, spec: OperandSpec): CurvePick | { error: string } {
    const raw = pick as { kind?: unknown; producer?: unknown; target?: unknown; expression?: unknown } | null;
    if (raw?.kind === 'sketch') {
      const producer = raw.producer as number;
      if (!isSketchProducer(spec as ApplyFeatureEditSpec, producer) || typeof raw.target !== 'object' || raw.target === null) {
        return { error: `${slot} names a sketch entity without its sketch or its target` };
      }
      return { kind: 'sketch', producer, target: raw.target as SolvedEmissionTarget };
    }
    if (raw?.kind === 'expression') {
      return isExpressionText(raw.expression)
        ? { kind: 'expression', expression: raw.expression }
        : { error: `${slot} has an empty expression` };
    }
    const valid = OperandPicks.validate('curve', [pick], slot, spec);
    return 'error' in valid ? valid : valid[0];
  }

  /** A pick that names a sketch entity by a target the export can read: one not staged yet. A malformed one is the spec check's to refuse. */
  static isSketchEntity(pick: { kind?: unknown } | null | undefined): pick is SketchEntityPick {
    const raw = pick as { kind?: unknown; target?: unknown } | null | undefined;
    return raw?.kind === 'sketch' && typeof raw.target === 'object' && raw.target !== null;
  }

  /**
   * What a selector part names, where the part says: a bucket accessor's
   * name ends in its kind (`sideEdges`, `faces`) — a fold's wall accessor
   * (`fixedWall`, `farWall`) names faces — a global `select()` leads with
   * its filter (`edge()…`, `face()…`). Null when it says neither.
   */
  private static namedBy(part: ApplyFeatureEditSpec['parts'][number]): 'edge' | 'face' | null {
    if (part.producer !== null && part.accessor !== '') {
      if (/edges$/i.test(part.accessor)) {
        return 'edge';
      }
      return /(faces|wall)$/i.test(part.accessor) ? 'face' : null;
    }
    const filter = (part.filterArgs ?? '').trimStart();
    if (/^edge\s*\(/.test(filter)) {
      return 'edge';
    }
    return /^face\s*\(/.test(filter) ? 'face' : null;
  }
}
