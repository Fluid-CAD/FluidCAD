import type { FaceRef, SourceSlotRef } from '../../api';
import { sameEntity } from '../../helpers/entities';
import { modelShapeKindOf } from '../../helpers/scene-utils';
import type { SceneObjectRender, SubSelection } from '../../types';
import type { SelectedEntity } from '../../viewer';
import { PickSlot, type PickSlotChip } from '../pick-slot';
import type { ExtraPickRow, ExtraRowHighlight } from './extra-pick-row';
import type { ArmableControl } from './operand-row-panel';
import { PickChips } from './pick-chips';
import { SCOPE_CHANNELS, type PickChannels, type PickOutcome } from './schema/schema-pickers';

/** The faces of bodies alone. */
const FACE_CHANNELS: PickChannels = { ...SCOPE_CHANNELS, pickFilter: 'face' };

/** What an edit sends for a fixed face it drops: the statement loses its `.fixed(…)`. */
export const NO_FIXED_FACE = { kind: 'none' } as const;

/**
 * The Fixed row of the Unbend dialog: the one face of a wall that stays
 * where it is while the bends lie flat — optional, the part's first wall
 * staying in place without it. A click on a face of a solid takes it, in
 * place of the one the row held; a click on the face it holds, or its
 * chip's ✕, takes it back off. Whether the face is a wall's is the
 * engine's to say, in the preview's words.
 *
 * An edit opens on the statement's own `.fixed(…)` face, its chip reading
 * as a pick of that face would, kept as written until a pick replaces it;
 * its ✕ drops the chain.
 * The pick dies with the render that minted its id.
 */
export class FixedFaceRow implements ArmableControl, ExtraPickRow {
  onArm?: () => void;
  onChange?: () => void;
  onPick?: (outcome: PickOutcome) => void;
  readonly rowRefusal = 'is no face — pick a flat face of the wall that stays in place.';
  readonly pickedNoun = 'faces';

  private readonly slot: PickSlot;
  private sceneObjects: SceneObjectRender[] = [];
  /** The face the row picked of its own, or null. */
  private picked: SelectedEntity | null = null;
  /** Edit mode: the statement's own `.fixed(…)` face as written; null when it has none, or in create mode. */
  private keepText: string | null = null;
  /** Edit mode: the row still holds the statement's own face, untouched. */
  private keeping = false;
  /** Edit mode: what the engine resolved the statement's own face to, once it answered. */
  private kept: SourceSlotRef | null = null;

  constructor(host: HTMLElement) {
    this.slot = new PickSlot(host, { label: 'Fixed', multiple: false });
    this.slot.onArm = () => this.onArm?.();
    this.slot.onRemove = () => {
      this.keeping = false;
      this.picked = null;
      this.render();
      this.onChange?.();
    };
    this.render();
  }

  /** The row picked a face of its own: an edit writes it against the session boundary. */
  get picksGeometry(): boolean {
    return this.picked !== null;
  }

  setArmed(armed: boolean): void {
    this.slot.setArmed(armed);
  }

  /** Create mode: no face, the part's first wall staying in place. */
  reset(): void {
    this.picked = null;
    this.keepText = null;
    this.keeping = false;
    this.kept = null;
    this.render();
  }

  /** Edit mode: the statement's own `.fixed(…)` face, kept as written; null for a statement without one. */
  seedKeep(text: string | null): void {
    this.picked = null;
    this.keepText = text;
    this.keeping = text !== null;
    this.kept = null;
    this.render();
  }

  /** What the engine resolved the statement's own face to: the preview stands on it and the highlight lights it. */
  setKeptSource(source: SourceSlotRef | null): void {
    this.kept = source;
    this.render();
  }

  channels(): PickChannels {
    return FACE_CHANNELS;
  }

  aim(): void {}

  async takeClick(shapeId: string, sub: NonNullable<SubSelection>): Promise<PickOutcome> {
    if (sub.type !== 'face') {
      return 'ignored';
    }
    if (modelShapeKindOf(shapeId, this.sceneObjects) !== 'solid') {
      return { message: 'The fixed face is a face of a wall of the sheet metal part — pick one.' };
    }
    const entity: SelectedEntity = { shapeId, sub: { type: 'face', index: sub.index } };
    const held = this.held();
    this.keeping = false;
    this.picked = held !== null && sameEntity(held, entity) ? null : entity;
    this.render();
    return 'taken';
  }

  takeRow(): PickOutcome {
    return 'ignored';
  }

  setScene(sceneObjects: SceneObjectRender[], opts: { dropEntities: boolean }): boolean {
    this.sceneObjects = sceneObjects;
    if (!opts.dropEntities || this.picked === null) {
      return false;
    }
    this.picked = null;
    this.render();
    return true;
  }

  paint(): ExtraRowHighlight {
    const held = this.held();
    return { entities: held ? [held] : [], wireIds: [], planeQuadIds: [] };
  }

  close(): void {}

  release(): void {}

  /** The picked face as the create request carries it; null while the row holds none. */
  createValue(): FaceRef | null {
    return this.picked ? FixedFaceRow.ref(this.picked) : null;
  }

  /**
   * An edit's fixed face: nothing while the row keeps the statement's own
   * (or the statement has none and the row picked none), the picked face, or
   * {@link NO_FIXED_FACE} once the statement's own was taken off.
   */
  editValue(): FaceRef | typeof NO_FIXED_FACE | undefined {
    if (this.picked) {
      return FixedFaceRow.ref(this.picked);
    }
    return this.keeping || this.keepText === null ? undefined : NO_FIXED_FACE;
  }

  /**
   * The face on the preview wire: the pick, or the statement's own as the
   * engine resolved it; null for none; `unknown` while the statement's own
   * is kept but not resolved to a face yet — the preview waits for it.
   */
  ghost(): FaceRef | null | 'unknown' {
    const held = this.held();
    if (held) {
      return FixedFaceRow.ref(held);
    }
    return this.keeping ? 'unknown' : null;
  }

  /** What the row stands for: its pick, or the statement's own face as the engine resolved it. */
  private held(): SelectedEntity | null {
    if (!this.keeping) {
      return this.picked;
    }
    const entity = this.kept?.kind === 'entities' && this.kept.entities.length === 1 ? this.kept.entities[0] : null;
    return entity && entity.sub.type === 'face' ? { shapeId: entity.shapeId, sub: { type: 'face', index: entity.sub.index } } : null;
  }

  private render(): void {
    const trim = { badge: '●', removable: true };
    let chips: PickSlotChip[] = [];
    if (this.keeping && this.keepText !== null) {
      // The statement's own face reads as a pick of it would, once the engine says which it is.
      chips = [PickChips.own(this.keepText, PickChips.kept(this.kept, this.sceneObjects), trim)];
    } else if (this.picked) {
      chips = [PickChips.entity(this.picked, this.sceneObjects, trim)];
    }
    this.slot.setChips(chips);
    this.slot.setPrompt(chips.length === 0 ? 'Optional — pick a face of the wall that stays in place' : null);
  }

  private static ref(entity: SelectedEntity): FaceRef {
    return { shapeId: entity.shapeId, index: entity.sub.index };
  }
}
