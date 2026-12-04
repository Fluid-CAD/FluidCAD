// A split's targets on the wire: the dialog's tab — the mode, Solid or Face — the targets it reads in it, and the refusal of a statement of the other kind.

import { SplitStock } from '../../../../lib/dist/features/split-stock.js';
import type { StatementProduct } from '../../apply-feature-edit/index.ts';
import { normalizePath } from '../../normalize-path.ts';
import { validateSketchLoc, type SketchLoc } from './locations.ts';
import { OperandInputs, type OperandEditInput, type OperandInput } from './operand-inputs.ts';

/** What a split does to its targets, as the dialog's tab says: cut solids, or divide faces. */
export type SplitMode = 'solid' | 'face';

/**
 * A split's targets, in the mode they are read in: the solid statements it
 * cuts by call site, none for every solid in scope; or the faces it divides
 * — the picks of a surface row (`OperandInput`), a surface whole by its
 * statement or faces of solids and surfaces by their viewport address, at
 * least one.
 */
export type SplitTargetsInput =
  | { mode: 'solid'; targets: SketchLoc[] }
  | { mode: 'face'; targets: OperandInput[] };

/** One element of an edited split's solid targets: one of the statement's own kept by its place, or a solid statement by call site. */
export type SplitSolidEditInput = { kind: 'verbatim'; sourceIndex: number } | { kind: 'feature'; loc: SketchLoc };

/** The request field the targets ride in, as the refusals name it. */
const SLOT = 'targets';

/**
 * The targets row of the split dialog, Solid or Face tab, as the create,
 * the edit and the preview read it. The request carries the tab
 * (`mode`), solid when it leaves it out; the targets are checked against
 * it — the shapes at once, and, once the rendered scene says what each
 * statement left, the kind of each — so a target of the other tab is
 * refused before anything is written, rather than built in the other mode.
 */
export class SplitTargets {
  /** The modes, as a request names them. */
  static readonly MODES: readonly SplitMode[] = ['solid', 'face'];

  /** How many solid statements a split may name. */
  static readonly MAX_SOLIDS = 16;

  /**
   * The synthesis kind the faces a split divides are named under: a surface
   * tool's face row ('thicken'), which takes faces of solids and surfaces
   * alike. The split's own kind is its cut's, whose synthesis refuses a flat
   * surface's faces as a cut it reads as their plane — which faces to divide
   * never are.
   */
  static readonly SYNTHESIS = 'thicken' as const;

  /** The refusal of a face-mode split naming nothing to divide. */
  static readonly NOTHING_TO_DIVIDE = 'split: the Face tab divides the faces and surfaces it is given — pick at least one';

  /** The request's mode: `solid` when it is left out; anything but the two is refused. */
  static mode(raw: unknown): SplitMode | { error: string } {
    if (raw === undefined || raw === null) {
      return 'solid';
    }
    return SplitTargets.MODES.includes(raw as SplitMode) ? raw as SplitMode : { error: 'mode must be "solid" or "face"' };
  }

  /**
   * A create's targets in `mode`: solid statements by call site — none, or
   * up to {@link MAX_SOLIDS}, each once — or a non-empty row of surfaces and
   * faces, each once. Every statement must live in `filePath`, the file the
   * split is written in.
   */
  static validate(raw: unknown, mode: SplitMode, filePath: string): SplitTargetsInput | { error: string } {
    if (mode === 'face') {
      const targets = SplitTargets.faceRow(raw, OperandInputs.validate);
      return 'error' in targets ? targets : SplitTargets.inFile({ mode, targets: OperandInputs.distinct(targets) }, filePath);
    }
    if (raw === undefined || raw === null) {
      return { mode, targets: [] };
    }
    if (!Array.isArray(raw) || raw.length > SplitTargets.MAX_SOLIDS) {
      return { error: `targets must be 0-${SplitTargets.MAX_SOLIDS} feature statements to split` };
    }
    const targets: SketchLoc[] = [];
    const seen = new Set<string>();
    for (const pick of raw) {
      const loc = SplitTargets.solidLoc(pick);
      if ('error' in loc) {
        return loc;
      }
      const key = `${normalizePath(loc.filePath)}:${loc.line}`;
      if (seen.has(key)) {
        return { error: 'the same feature was picked twice — each target must be different' };
      }
      seen.add(key);
      targets.push(loc);
    }
    return SplitTargets.inFile({ mode, targets }, filePath);
  }

  /**
   * An edit's face-mode targets: the row's new elements in their order — the
   * statement's own kept by their place, surfaces and faces picked — at
   * least one, every statement in `filePath`.
   */
  static validateFaceEdit(raw: unknown, filePath: string): OperandEditInput[] | { error: string } {
    const targets = SplitTargets.faceRow(raw, OperandInputs.validateEdit);
    if ('error' in targets) {
      return targets;
    }
    return OperandInputs.statements(targets).some(loc => normalizePath(loc.filePath) !== normalizePath(filePath))
      ? { error: SplitTargets.ELSEWHERE }
      : OperandInputs.distinct(targets);
  }

  /**
   * An edit's solid-mode targets: the statement's own kept by their place
   * (`{kind: "verbatim", sourceIndex}`) and solid statements re-picked
   * (`{kind: "feature", filePath, line, column}`), each once; an empty list
   * makes the split implicit.
   */
  static validateSolidEdit(raw: unknown): SplitSolidEditInput[] | { error: string } {
    if (!Array.isArray(raw) || raw.length > SplitTargets.MAX_SOLIDS) {
      return { error: `targets must be 0-${SplitTargets.MAX_SOLIDS} kept or re-picked features` };
    }
    const targets: SplitSolidEditInput[] = [];
    const seenIndices = new Set<number>();
    const seenLocs = new Set<string>();
    for (const pick of raw as ({ kind?: unknown; sourceIndex?: unknown } | null)[]) {
      if (pick?.kind === 'verbatim') {
        const index = pick.sourceIndex as number;
        if (!Number.isInteger(index) || index < 0 || seenIndices.has(index)) {
          return { error: 'each kept target must carry a distinct {sourceIndex} into the statement' };
        }
        seenIndices.add(index);
        targets.push({ kind: 'verbatim', sourceIndex: index });
        continue;
      }
      if (pick?.kind === 'face' || pick?.kind === 'statement') {
        return { error: SplitTargets.FACE_IN_SOLID_TAB };
      }
      if (pick?.kind !== 'feature') {
        return { error: 'each target must be {kind: "verbatim"|"feature", …}' };
      }
      const loc = validateSketchLoc(pick);
      if (!loc) {
        return { error: 'each re-picked target must be the {filePath, line} of a feature statement' };
      }
      const key = `${normalizePath(loc.filePath)}:${loc.line}`;
      if (seenLocs.has(key)) {
        return { error: 'the same feature was picked twice — each target must be different' };
      }
      seenLocs.add(key);
      targets.push({ kind: 'feature', loc });
    }
    return targets;
  }

  /**
   * Why the statements among the targets cannot be split in `mode`, or null:
   * in the Face tab a statement must hold a surface (a solid's faces are
   * picked, not the solid), in the Solid tab it must not (a surface is
   * divided in the Face tab). `targets` are the request's in order, a face
   * pick or a target kept as written `null` (it fits); `productOf` is what
   * the rendered scene says a statement left, null where it does not say
   * — then the statement is let through, for the build to decide. Where
   * the other targets do fit, the refusal is the build's own, of solids
   * mixed with faces; where none does, the tab's.
   */
  static kindRefusal(
    mode: SplitMode,
    targets: readonly ({ filePath: string; line: number; column?: number } | null)[],
    productOf: (loc: { filePath: string; line: number; column?: number }) => StatementProduct | null,
  ): string | null {
    const fits = targets.map(loc => {
      const product = loc === null ? null : productOf(loc);
      return product === null || product.surface === (mode === 'face');
    });
    const misfit = fits.indexOf(false);
    if (misfit < 0) {
      return null;
    }
    const tab = mode === 'face'
      ? 'the Face tab divides faces and surfaces: pick the faces of a solid to divide them, or cut the solid in the Solid tab'
      : 'the Solid tab cuts solids: divide a surface in the Face tab';
    if (fits.some(Boolean)) {
      return `${SplitStock.mixRefusal().diagnostic} Target ${misfit + 1} is ${mode === 'face' ? 'no surface' : 'a surface'} — ${tab}.`;
    }
    return `split: target ${misfit + 1} ${mode === 'face' ? 'holds no surface' : 'is a surface'} — ${tab}.`;
  }

  /** The refusal of a statement in another file than the split. */
  private static readonly ELSEWHERE = 'the split targets live in a different file than the statement';

  /** The refusal of a face picked in the Solid tab. */
  private static readonly FACE_IN_SOLID_TAB = 'the Solid tab cuts solid statements — faces and surfaces are divided with mode "face"';

  /** A face-mode row read by `read` (a create's picks, an edit's elements): no empty one, in the tab's own words. */
  private static faceRow<I>(
    raw: unknown,
    read: (raw: unknown, kind: 'surface', slot: string) => I[] | { error: string },
  ): I[] | { error: string } {
    if (Array.isArray(raw) && raw.length === 0) {
      return { error: SplitTargets.NOTHING_TO_DIVIDE };
    }
    return read(raw, 'surface', SLOT);
  }

  /** A solid target: a statement by call site, bare or as a statement pick; a face is the Face tab's. */
  private static solidLoc(pick: unknown): SketchLoc | { error: string } {
    const kind = (pick as { kind?: unknown } | null)?.kind;
    if (kind === 'face' || kind === 'edge') {
      return { error: SplitTargets.FACE_IN_SOLID_TAB };
    }
    return validateSketchLoc(pick) ?? { error: 'each target must be the {filePath, line} of a feature statement' };
  }

  /** The targets, when every statement among them lives in `filePath`. */
  private static inFile(input: SplitTargetsInput, filePath: string): SplitTargetsInput | { error: string } {
    const statements = input.mode === 'face' ? OperandInputs.statements(input.targets) : input.targets;
    return statements.some(loc => normalizePath(loc.filePath) !== normalizePath(filePath))
      ? { error: SplitTargets.ELSEWHERE }
      : input;
  }
}
