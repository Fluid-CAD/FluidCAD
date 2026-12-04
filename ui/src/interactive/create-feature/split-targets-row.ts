import type { SketchSourceRef, SourceSlotRef } from '../../api';
import { holdsSurface, modelShapeKindOf } from '../../helpers/scene-utils';
import type { SceneObjectRender } from '../../types';
import type { SelectedEntity } from '../../viewer';
import { PickSlot } from '../pick-slot';
import type { ExtraPickRow, ExtraRowHighlight } from './extra-pick-row';
import type { ArmableControl } from './operand-row-panel';
import { SCOPE_CHANNELS, type PickChannels, type PickOutcome } from './schema/schema-pickers';
import { collectSolidTargets } from './solid-targets';
import { TargetList, type TargetEditRef } from './target-list';

/** What the Solid tab's Targets row says while it names no solid: a split of every solid. */
export const ALL_SOLIDS = 'All solids — or pick the solids to split';

/** What a surface offered to the Solid tab is told: its faces are divided in the Face tab. */
const SURFACE_IN_SOLID_TAB = 'is a surface — divide its faces in the Face tab.';

/**
 * The Targets row of the Split dialog's Solid tab: the solids the
 * statement cuts, each taken whole — a click on a face or an edge of one,
 * or its timeline row, toggles it — numbered in the order the statement
 * lists them. Left empty, the split cuts every solid in scope. A surface is
 * refused, pointing to the Face tab, which divides faces. An edit opens on
 * one kept chip per target of the statement, each turning into its solid
 * once the scene offers it, and writes the list only once it was changed —
 * or whole, when it never held the statement's own (a statement that
 * divided faces, reopened on this tab).
 */
export class SplitTargetsRow implements ArmableControl, ExtraPickRow {
  onArm?: () => void;
  onChange?: () => void;
  onPick?: (outcome: PickOutcome) => void;
  readonly rowRefusal = 'holds no solid to split — pick a solid\'s row, or a solid in the viewport.';

  private readonly slot: PickSlot;
  private readonly targets = new TargetList();
  private sceneObjects: SceneObjectRender[] = [];
  /** Edit mode: what the engine resolved the statement's own targets to, by their place. */
  private keptSources: readonly SourceSlotRef[] = [];
  /** The list is the statement's own, as written: an edit leaves it out. */
  private ownList = false;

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

  /** No solid named — every solid in scope; an edit writes the list whole. */
  reset(): void {
    this.targets.clear();
    this.keptSources = [];
    this.ownList = false;
    this.render();
  }

  /** Edit mode: one kept chip per target of the statement (`texts`, the statements plain names refer to in `refs`). */
  seedKeeps(texts: readonly string[], refs: readonly ({ line: number; column: number } | null)[], filePath: string): void {
    this.targets.seedArguments(texts, refs, filePath);
    this.keptSources = [];
    this.ownList = true;
    this.render();
  }

  /** What the engine resolved the statement's own targets to, which the preview stands on. */
  setKeptSources(sources: readonly SourceSlotRef[]): void {
    this.keptSources = sources;
  }

  /**
   * The solids selected before the dialog opened — each face, edge or
   * vertex naming its solid — join the list, each once; a surface's are
   * passed over. No events fire.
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

  /** A face or an edge of a solid toggles that solid; a surface's points to the Face tab, anything else is refused. */
  async takeClick(shapeId: string): Promise<PickOutcome> {
    const option = this.targets.optionForShapeId(shapeId);
    if (option) {
      this.targets.toggle(option);
      this.changed();
      return 'taken';
    }
    return modelShapeKindOf(shapeId, this.sceneObjects) === 'surface'
      ? { message: `That ${SURFACE_IN_SOLID_TAB}` }
      : { message: 'That shape cannot be split — pick a solid.' };
  }

  /** A solid's timeline row toggles that solid; a surface's points to the Face tab, any other row is not the row's. */
  takeRow(row: SceneObjectRender): PickOutcome {
    const option = this.targets.optionForRow(row);
    if (!option) {
      return holdsSurface(row) ? { message: `${row.name || 'That row'} ${SURFACE_IN_SOLID_TAB}` } : 'ignored';
    }
    this.targets.toggle(option);
    this.changed();
    return 'taken';
  }

  /** Whether the row would take a timeline row ({@link takeRow}), asked without taking it. */
  offers(row: SceneObjectRender): boolean {
    return this.targets.optionForRow(row) !== undefined;
  }

  /** The solids on offer are the scene's; a kept chip turns into its solid once the scene offers it. */
  setScene(sceneObjects: SceneObjectRender[]): boolean {
    this.sceneObjects = sceneObjects;
    this.targets.offer(collectSolidTargets(sceneObjects), { resolveKeeps: true });
    this.render();
    return false;
  }

  paint(): ExtraRowHighlight {
    return { entities: [], wireIds: [], planeQuadIds: [], shapeIds: this.targets.shapeIds() };
  }

  close(): void {}

  release(): void {}

  /** The create request's targets: the picked solids, in order; none for every solid in scope. */
  createRefs(): SketchSourceRef[] {
    return this.targets.createRefs();
  }

  /** An edit's targets: left out while the list is the statement's own as written, else the whole new list — kept targets by their place. */
  editRefs(): TargetEditRef[] | undefined {
    return this.ownList ? undefined : this.targets.editRefs();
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
    this.ownList = false;
    this.render();
  }

  /** The chips, numbered in the statement's argument order, or what an empty list means. */
  private render(): void {
    const chips = this.targets.chips().map((chip, index) => ({ ...chip, badge: String(index + 1) }));
    this.slot.setChips(chips);
    this.slot.setPrompt(chips.length > 0 ? null : ALL_SOLIDS);
  }
}
