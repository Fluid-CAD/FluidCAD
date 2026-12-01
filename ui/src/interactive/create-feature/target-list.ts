import type { SketchSourceRef } from '../../api';
import type { SceneObjectRender, SourceLocation } from '../../types';
import type { PickSlotChip } from '../pick-slot';
import { solidTargetForRow, solidTargetForShapeId, type SolidTargetOption } from './solid-targets';
import { sourceChip } from './sketch-profiles';

/**
 * One chosen target: a whole-body pick resolved to its statement, or — edit
 * mode only — a kept argument by its position in the statement's own list,
 * preserved verbatim. A keep whose expression resolved to a statement
 * carries that statement's location (`loc`): it converts into its option
 * once the scene offers it, so the chip shows the statement's own label and
 * a re-pick toggles it like create mode.
 */
export type TargetChoice =
  | { kind: 'option'; option: SolidTargetOption }
  | { kind: 'keep'; sourceIndex: number; label: string; loc?: SourceLocation };

/** One target of an edit's full replacement list: a kept argument by its place, or a picked body by statement. */
export type TargetEditRef =
  | { kind: 'verbatim'; sourceIndex: number }
  | ({ kind: 'feature' } & SketchSourceRef);

/**
 * A list of whole bodies a statement names, picked one by one — the
 * `.scope(…)` of the boolean-writing dialogs ({@link ScopeTargetList}), the
 * solids and surfaces a split cuts: the bodies on offer, the chosen ones in
 * pick order, their re-matching across renders and edit-session boundaries,
 * and the request, chip and highlight projections. Which bodies are on offer
 * is its owner's to say ({@link offer}). It holds no DOM and calls no API.
 */
export class TargetList {
  private options: SolidTargetOption[] = [];
  private choices: TargetChoice[] = [];

  /** No target chosen. */
  get isEmpty(): boolean {
    return this.choices.length === 0;
  }

  /** The chosen targets, in pick order (read-only — mutate via the methods). */
  get entries(): readonly TargetChoice[] {
    return this.choices;
  }

  /**
   * Offer `options` — the bodies of a fresh scene — and re-match the chosen
   * targets. Picked options re-match by source line (shape ids died with the
   * render) and drop when their statement stopped offering a body. Keeps
   * survive as text-addressed entries; with `resolveKeeps` a keep whose
   * argument named a statement on offer converts into that statement's
   * option — proper label, create-mode toggling.
   */
  offer(options: SolidTargetOption[], opts: { resolveKeeps?: boolean } = {}): void {
    this.options = options;
    this.choices = this.choices.flatMap((choice): TargetChoice[] => {
      if (choice.kind === 'keep') {
        const match = opts.resolveKeeps && choice.loc ? this.optionAt(choice.loc) : undefined;
        return match ? [{ kind: 'option', option: match }] : [choice];
      }
      const match = this.optionAt(choice.option);
      return match ? [{ kind: 'option', option: match }] : [];
    });
  }

  /** The offered option owning a picked shape, or undefined. */
  optionForShapeId(shapeId: string): SolidTargetOption | undefined {
    return solidTargetForShapeId(shapeId, this.options);
  }

  /** The offered option a timeline row resolves to, or undefined. */
  optionForRow(obj: SceneObjectRender): SolidTargetOption | undefined {
    return solidTargetForRow(obj, this.options);
  }

  /** Whether the list holds `option`'s statement: picked, or a kept target that resolved to it. */
  holds(option: SolidTargetOption): boolean {
    return this.indexOf(option) >= 0;
  }

  /**
   * Toggle a whole-body pick (viewport or timeline). A kept target that
   * resolved to the same statement counts as the same chip — the pick
   * toggles it off instead of duplicating the body.
   */
  toggle(option: SolidTargetOption): void {
    const existing = this.indexOf(option);
    if (existing >= 0) {
      this.choices.splice(existing, 1);
    } else {
      this.choices.push({ kind: 'option', option });
    }
  }

  /** Remove the chip at `index` (its ✕). */
  removeAt(index: number): void {
    this.choices.splice(index, 1);
  }

  /** Drop every chosen target (dialog exit / fresh arm). */
  clear(): void {
    this.choices = [];
  }

  /**
   * Seed the list from an edited statement's own arguments — their `texts`,
   * and for each the call site of the statement a plain name refers to
   * (`refs`, null for any other expression) in `filePath`: one kept chip per
   * argument, each re-picked and toggled like create mode.
   */
  seedArguments(texts: readonly string[], refs: readonly ({ line: number; column: number } | null)[], filePath: string): void {
    this.choices = texts.map((label, sourceIndex) => {
      const ref = refs[sourceIndex];
      return {
        kind: 'keep' as const,
        sourceIndex,
        label,
        loc: ref ? { filePath, line: ref.line, column: ref.column } : undefined,
      };
    });
  }

  /** The chip row, in pick order. */
  chips(): PickSlotChip[] {
    return this.choices.map(choice => choice.kind === 'keep'
      ? { label: `Current: ${choice.label}`, removable: true }
      : sourceChip(choice.option, { removable: true }));
  }

  /** The chosen bodies' shape ids, for the whole-body highlight. */
  shapeIds(): string[] {
    return this.choices.flatMap(choice => choice.kind === 'option' ? choice.option.shapeIds : []);
  }

  /** The create request's list — every chip is a picked body. */
  createRefs(): SketchSourceRef[] {
    return this.choices.flatMap(choice => choice.kind === 'option'
      ? [{ filePath: choice.option.filePath, line: choice.option.line, column: choice.option.column }]
      : []);
  }

  /**
   * The edit request's full replacement list: kept arguments by position
   * mixed with re-picked bodies. An emptied list drops the arguments outright.
   */
  editRefs(): TargetEditRef[] {
    return this.choices.map(choice => choice.kind === 'keep'
      ? { kind: 'verbatim' as const, sourceIndex: choice.sourceIndex }
      : {
        kind: 'feature' as const,
        filePath: choice.option.filePath,
        line: choice.option.line,
        column: choice.option.column,
      });
  }

  /** The offered option at a statement's call site, or undefined. */
  private optionAt(loc: { filePath: string; line: number }): SolidTargetOption | undefined {
    return this.options.find(o => o.filePath === loc.filePath && o.line === loc.line);
  }

  /** Where the list holds `option`'s statement — a pick of it, or a keep that resolved to it — or -1. */
  private indexOf(option: SolidTargetOption): number {
    return this.choices.findIndex(choice => choice.kind === 'option'
      ? choice.option.filePath === option.filePath && choice.option.line === option.line
      : choice.loc !== undefined && choice.loc.filePath === option.filePath && choice.loc.line === option.line);
  }
}
