import type { ParsedScopeChain, ScopeTargetRef, SketchSourceRef, SourceSlotRef } from '../../api';
import type { SceneObjectRender, SourceLocation } from '../../types';
import type { ExtraPickRow, ExtraRowHighlight } from './extra-pick-row';
import type { ArmableControl } from './operand-row-panel';
import { SCOPE_CHANNELS, type PickChannels, type PickOutcome } from './schema/schema-pickers';
import { ScopeSlotControl } from './scope-slot';
import { ScopeTargetList } from './scope-targets';

/**
 * The Scope row of an operand-row dialog whose result is a solid fused with
 * or cut from the model (Surfaces › Thicken): the `.scope(…)` slot every
 * boolean-writing dialog shows ({@link ScopeSlotControl}) over the solids it
 * holds ({@link ScopeTargetList}), as a row beside the operand rows — the
 * panel arms it by a click on it, the service routes picks into it. While
 * it is armed a click on a face or an edge of a solid, or a solid's
 * timeline row, toggles that solid whole; the solids on offer are those of
 * the part the statement lands in ({@link partLocation}).
 *
 * An edit opens on one kept chip per argument of the statement's chain
 * ({@link seedKeeps}), each turning into its solid once the pre-statement
 * scene offers it. Hidden — the operation is New, a body of its own — it
 * lights nothing and the requests leave it out, while it keeps its chips
 * for a switch back.
 */
export class ScopeRow implements ArmableControl, ExtraPickRow {
  onArm?: () => void;
  onChange?: () => void;
  onPick?: (outcome: PickOutcome) => void;
  readonly rowRefusal = 'is no solid to scope the operation to — pick a solid\'s row, or a solid in the viewport.';
  /** The part whose solids the row offers, the one the statement lands in; null offers the top level's. The service says which. */
  partLocation: () => SourceLocation | null = () => null;

  private readonly slot: ScopeSlotControl;
  private readonly targets = new ScopeTargetList();
  private sceneObjects: SceneObjectRender[] = [];
  /** The user changed the list since the dialog opened: an edit writes it. */
  private touched = false;
  /** The edited statement is a body of its own already: its chain, if any, is not the user's New to drop. */
  private hiddenOnOpen = false;

  /** `noun` names the tool in a refusal: "That shape cannot scope the thicken …". */
  constructor(host: HTMLElement, private readonly noun: string) {
    this.slot = new ScopeSlotControl(host);
    this.slot.onArm = () => this.onArm?.();
    this.slot.onRemove = (index) => {
      this.targets.removeAt(index);
      this.changed();
      this.onChange?.();
    };
  }

  /** The row is on show: the operation is Add or Remove. */
  get visible(): boolean {
    return this.slot.visible;
  }

  /** Shown for Add and Remove, hidden for New — a body of its own has no boolean to scope. */
  setVisible(visible: boolean): void {
    this.slot.setVisible(visible);
  }

  setArmed(armed: boolean): void {
    this.slot.setArmed(armed);
  }

  /** Create mode: no solid chosen, the boolean runs against every solid it meets. */
  reset(): void {
    this.targets.clear();
    this.touched = false;
    this.hiddenOnOpen = false;
    this.render();
  }

  /**
   * Edit mode, once the operation is seeded: one kept chip per argument of
   * the statement's `.scope(…)` chain (`filePath` its file).
   */
  seedKeeps(parsed: ParsedScopeChain, filePath: string): void {
    this.targets.seedKeeps(parsed, filePath);
    this.touched = false;
    this.hiddenOnOpen = !this.visible;
    this.render();
  }

  channels(): PickChannels {
    return SCOPE_CHANNELS;
  }

  aim(): void {}

  /** A face or an edge of a solid on offer toggles that solid; anything else is refused. */
  async takeClick(shapeId: string): Promise<PickOutcome> {
    this.offer();
    const option = this.targets.optionForShapeId(shapeId);
    if (!option) {
      return { message: `That shape cannot scope the ${this.noun} — pick a solid in the same part.` };
    }
    this.targets.toggle(option);
    this.changed();
    return 'taken';
  }

  /** A solid's timeline row toggles that solid; any other row is not the row's. */
  takeRow(row: SceneObjectRender): PickOutcome {
    this.offer();
    const option = this.targets.optionForRow(row);
    if (!option) {
      return 'ignored';
    }
    this.targets.toggle(option);
    this.changed();
    return 'taken';
  }

  /** The chosen solids re-find their statements; a kept chip turns into its solid once the scene offers it. Nothing the user picked is an edge or a face. */
  setScene(sceneObjects: SceneObjectRender[]): boolean {
    this.sceneObjects = sceneObjects;
    this.offer();
    this.render();
    return false;
  }

  paint(): ExtraRowHighlight {
    return { entities: [], wireIds: [], planeQuadIds: [], shapeIds: this.visible ? this.targets.shapeIds() : [] };
  }

  close(): void {}

  release(): void {}

  /** The create request's scope: the chosen solids, none while hidden. */
  createRefs(): SketchSourceRef[] | undefined {
    return this.visible ? this.targets.createRefs() : undefined;
  }

  /**
   * An edit's scope, against the statement's own chain of `written`
   * arguments: left out while the list is as the statement has it, `[]`
   * once the row was hidden over a statement that has a chain — the user
   * chose New —, else the whole new list: kept targets by their place,
   * picked solids by statement.
   */
  editRefs(written: number): ScopeTargetRef[] | undefined {
    if (!this.visible) {
      return written > 0 && !this.hiddenOnOpen ? [] : undefined;
    }
    return this.touched ? this.targets.editRefs() : undefined;
  }

  /**
   * The preview's scope: the solids by call site, none while hidden. A kept
   * chip travels as the statement its argument named, else as what the
   * engine resolved that argument to (`resolved`, by argument); null when a
   * target is neither — a cut scoped to part of its scope is another cut,
   * not a partial one.
   */
  ghostRefs(resolved: readonly SourceSlotRef[] = []): { filePath: string; line: number }[] | null {
    if (!this.visible) {
      return [];
    }
    const refs: { filePath: string; line: number }[] = [];
    for (const target of this.targets.entries) {
      if (target.kind === 'option') {
        refs.push({ filePath: target.option.filePath, line: target.option.line });
        continue;
      }
      if (target.loc) {
        refs.push({ filePath: target.loc.filePath, line: target.loc.line });
        continue;
      }
      const source = resolved[target.sourceIndex];
      if (source?.kind !== 'sketch') {
        return null;
      }
      refs.push({ filePath: source.filePath, line: source.line });
    }
    return refs;
  }

  /** The solids on offer, for the part the statement lands in as of now. */
  private offer(): void {
    this.targets.setScene(this.sceneObjects, this.partLocation(), { resolveKeeps: true });
  }

  private changed(): void {
    this.touched = true;
    this.render();
  }

  private render(): void {
    this.slot.setChips(this.targets.chips());
  }
}
