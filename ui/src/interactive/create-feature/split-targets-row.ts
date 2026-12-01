import type { SketchSourceRef, SourceSlotRef } from '../../api';
import { BODY_KINDS } from '../../helpers/scene-utils';
import type { SceneObjectRender } from '../../types';
import type { SelectedEntity } from '../../viewer';
import { PickSlot } from '../pick-slot';
import type { ExtraPickRow, ExtraRowHighlight } from './extra-pick-row';
import type { ArmableControl } from './operand-row-panel';
import { SCOPE_CHANNELS, type PickChannels, type PickOutcome } from './schema/schema-pickers';
import { collectSolidTargets } from './solid-targets';
import { TargetList, type TargetEditRef } from './target-list';

/** What the Targets row says while it names no body: a split of every solid. */
export const ALL_SOLIDS = 'All solids — or pick the solids and surfaces to split';

/**
 * The Targets row of the Split dialog: the solids and surfaces the
 * statement cuts, each a body taken whole — a click on a face or an edge of
 * one, or its timeline row, toggles it — numbered in the order the
 * statement lists them. Left empty, the split cuts every solid in scope
 * (surfaces only when named). An edit opens on one kept chip per target of
 * the statement, each turning into its body once the scene offers it, and
 * writes the list only once it was changed.
 */
export class SplitTargetsRow implements ArmableControl, ExtraPickRow {
  onArm?: () => void;
  onChange?: () => void;
  onPick?: (outcome: PickOutcome) => void;
  readonly rowRefusal = 'holds no solid or surface to split — pick a body\'s row, or a solid or a surface in the viewport.';

  private readonly slot: PickSlot;
  private readonly targets = new TargetList();
  /** Edit mode: what the engine resolved the statement's own targets to, by their place. */
  private keptSources: readonly SourceSlotRef[] = [];
  /** The user changed the list since the dialog opened: an edit writes it. */
  private touched = false;

  constructor(host: HTMLElement) {
    this.slot = new PickSlot(host, { label: 'Targets', multiple: true });
    this.slot.onArm = () => this.onArm?.();
    this.slot.onRemove = (index) => {
      this.targets.removeAt(index);
      this.changed();
      this.onChange?.();
    };
    this.render();
  }

  setArmed(armed: boolean): void {
    this.slot.setArmed(armed);
  }

  /** Create mode: no body named — every solid in scope. */
  reset(): void {
    this.targets.clear();
    this.keptSources = [];
    this.touched = false;
    this.render();
  }

  /** Edit mode: one kept chip per target of the statement (`texts`, the statements plain names refer to in `refs`). */
  seedKeeps(texts: readonly string[], refs: readonly ({ line: number; column: number } | null)[], filePath: string): void {
    this.targets.seedArguments(texts, refs, filePath);
    this.keptSources = [];
    this.touched = false;
    this.render();
  }

  /** What the engine resolved the statement's own targets to, which the preview stands on. */
  setKeptSources(sources: readonly SourceSlotRef[]): void {
    this.keptSources = sources;
  }

  /**
   * The bodies selected before the dialog opened — each face or edge naming
   * its solid or surface — join the list, each once. No events fire.
   */
  takeSelection(entities: readonly SelectedEntity[]): void {
    for (const entity of entities) {
      const option = this.targets.optionForShapeId(entity.shapeId);
      if (option && !this.targets.holds(option)) {
        this.targets.toggle(option);
      }
    }
    this.render();
  }

  channels(): PickChannels {
    return SCOPE_CHANNELS;
  }

  aim(): void {}

  /** A face or an edge of a solid or a surface toggles that body; anything else is refused. */
  async takeClick(shapeId: string): Promise<PickOutcome> {
    const option = this.targets.optionForShapeId(shapeId);
    if (!option) {
      return { message: 'That shape cannot be split — pick a solid or a surface.' };
    }
    this.targets.toggle(option);
    this.changed();
    return 'taken';
  }

  /** A body's timeline row toggles that body; any other row is not the row's. */
  takeRow(row: SceneObjectRender): PickOutcome {
    const option = this.targets.optionForRow(row);
    if (!option) {
      return 'ignored';
    }
    this.targets.toggle(option);
    this.changed();
    return 'taken';
  }

  /** Whether the row would take a timeline row ({@link takeRow}), asked without taking it. */
  offers(row: SceneObjectRender): boolean {
    return this.targets.optionForRow(row) !== undefined;
  }

  /** The bodies on offer are the scene's solids and surfaces; a kept chip turns into its body once the scene offers it. */
  setScene(sceneObjects: SceneObjectRender[]): boolean {
    this.targets.offer(collectSolidTargets(sceneObjects, BODY_KINDS), { resolveKeeps: true });
    this.render();
    return false;
  }

  paint(): ExtraRowHighlight {
    return { entities: [], wireIds: [], planeQuadIds: [], shapeIds: this.targets.shapeIds() };
  }

  close(): void {}

  release(): void {}

  /** The create request's targets: the picked bodies, in order; none for every solid in scope. */
  createRefs(): SketchSourceRef[] {
    return this.targets.createRefs();
  }

  /** An edit's targets: left out while the list is as the statement has it, else the whole new list — kept targets by their place. */
  editRefs(): TargetEditRef[] | undefined {
    return this.touched ? this.targets.editRefs() : undefined;
  }

  /**
   * The targets on the preview wire, by call site: a pick by its statement,
   * a kept target by the statement its name refers to or the engine
   * resolved it to. Null while a kept target stands for nothing the preview
   * can read.
   */
  ghostRefs(): { filePath: string; line: number }[] | null {
    const refs: { filePath: string; line: number }[] = [];
    for (const choice of this.targets.entries) {
      const source = choice.kind === 'keep' ? this.keptSources[choice.sourceIndex] : undefined;
      const loc = choice.kind === 'option' ? choice.option
        : choice.loc ?? (source?.kind === 'sketch' ? source : undefined);
      if (!loc) {
        return null;
      }
      refs.push({ filePath: loc.filePath, line: loc.line });
    }
    return refs;
  }

  private changed(): void {
    this.touched = true;
    this.render();
  }

  /** The chips, numbered in the statement's argument order, or what an empty list means. */
  private render(): void {
    const chips = this.targets.chips().map((chip, index) => ({ ...chip, badge: String(index + 1) }));
    this.slot.setChips(chips);
    this.slot.setPrompt(chips.length > 0 ? null : ALL_SOLIDS);
  }
}
