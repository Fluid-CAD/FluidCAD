import type { FlangeEdgeRef, SourceSlotRef } from '../../api';
import { sameEntity } from '../../helpers/entities';
import { modelShapeKindOf } from '../../helpers/scene-utils';
import type { SceneObjectRender, SourceLocation, SubSelection } from '../../types';
import type { SelectedEntity } from '../../viewer';
import { EntitySlotControl } from './entity-slot';
import type { ExtraPickRow, ExtraRowHighlight } from './extra-pick-row';
import type { ArmableControl } from './operand-row-panel';
import { ENTITY_CHIP } from './operand-slot';
import { SCOPE_CHANNELS, type PickChannels, type PickOutcome } from './schema/schema-pickers';

/** What an Apply with the Edge row empty is told. */
export const EMPTY_EDGE = 'Pick the edge of a wall the flange grows from.';

/**
 * The Edge row of the Flange dialog: the one edge of a wall the flange
 * grows from — or the narrow face along it, which stands for that edge. A
 * click on an edge or a face of a solid takes it in place of what the row
 * held, and a click on what it holds takes it back off. Whether the edge is
 * one a flange can grow from — straight, on the outline of a wall of a sheet
 * metal part — is the engine's to say, in the preview's words.
 *
 * An edit opens on the statement's own edge as a "Current: …" chip, kept as
 * written until a pick replaces it; the chip's ✕ goes back to it. The pick
 * dies with the render that minted its ids.
 */
export class FlangeEdgeRow implements ArmableControl, ExtraPickRow {
  onArm?: () => void;
  onChange?: () => void;
  onPick?: (outcome: PickOutcome) => void;
  readonly rowRefusal = 'is no edge — pick an edge of a wall in the viewport.';
  readonly pickedNoun = 'edges';

  private readonly slot: EntitySlotControl;
  private sceneObjects: SceneObjectRender[] = [];
  private picked: SelectedEntity | null = null;
  /** Edit mode: the statement's own edge as written; null in create mode. */
  private keepText: string | null = null;
  /** Edit mode: what the engine resolved the statement's own edge to, once it answered. */
  private kept: SourceSlotRef | null = null;

  constructor(host: HTMLElement) {
    this.slot = new EntitySlotControl(host, { label: 'Edge', prompt: 'Pick an edge of a wall' });
    this.slot.onArm = () => this.onArm?.();
    this.slot.onRemove = () => {
      this.hold(null);
      this.onChange?.();
    };
  }

  /** The row picked an edge or a face of its own: an edit writes it against the session boundary. */
  get picksGeometry(): boolean {
    return this.picked !== null;
  }

  setArmed(armed: boolean): void {
    this.slot.setArmed(armed);
  }

  /** Create mode: nothing picked, no statement of its own. */
  reset(): void {
    this.picked = null;
    this.keepText = null;
    this.kept = null;
    this.slot.reset();
  }

  /** Edit mode: the statement's own edge as a "Current: …" chip, nothing picked. */
  seedKeep(text: string): void {
    this.picked = null;
    this.keepText = text;
    this.kept = null;
    this.slot.seedKeep(text);
  }

  /** What the engine resolved the statement's own edge to: the preview stands on it and the highlight lights it. */
  setKeptSource(source: SourceSlotRef | null): void {
    this.kept = source;
  }

  /** Edges and faces of bodies. */
  channels(): PickChannels {
    return SCOPE_CHANNELS;
  }

  aim(): void {}

  async takeClick(shapeId: string, sub: NonNullable<SubSelection>): Promise<PickOutcome> {
    if (sub.type !== 'edge' && sub.type !== 'face') {
      return 'ignored';
    }
    if (modelShapeKindOf(shapeId, this.sceneObjects) !== 'solid') {
      return { message: 'A flange grows from a wall of a sheet metal part — pick an edge of one.' };
    }
    const entity: SelectedEntity = { shapeId, sub };
    this.hold(this.picked && sameEntity(this.picked, entity) ? null : entity);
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
    this.hold(null);
    return true;
  }

  paint(): ExtraRowHighlight {
    const held = this.picked ?? this.keptEntity();
    return { entities: held ? [held] : [], wireIds: [], planeQuadIds: [] };
  }

  close(): void {}

  release(): void {}

  /** The picked edge as the create request carries it; null while the row holds none. */
  createValue(): FlangeEdgeRef | null {
    return this.picked ? FlangeEdgeRow.ref(this.picked) : null;
  }

  /** An edit's edge: the pick, or nothing while the row keeps the statement's own. */
  editValue(): FlangeEdgeRef | undefined {
    return this.createValue() ?? undefined;
  }

  /**
   * The edge on the preview wire: the pick, or the statement's own as the
   * engine resolved it; null while the row holds none, or that is not known.
   */
  ghost(): FlangeEdgeRef | null {
    const held = this.picked ?? this.keptEntity();
    return held ? FlangeEdgeRow.ref(held) : null;
  }

  /** The statement that made the body the edge is picked on; null while the row picked none. */
  pickedAt(): SourceLocation | null {
    const shapeId = this.picked?.shapeId;
    return shapeId === undefined ? null
      : this.sceneObjects.find(obj => obj.sceneShapes?.some(shape => shape.shapeId === shapeId))?.sourceLocation ?? null;
  }

  /** The statement's own edge in the scene on show, while the row keeps it and it resolved to the one edge or face. */
  private keptEntity(): SelectedEntity | null {
    if (this.keepText === null || this.kept?.kind !== 'entities' || this.kept.entities.length !== 1) {
      return null;
    }
    const { shapeId, sub } = this.kept.entities[0];
    return sub.type === 'vertex' ? null : { shapeId, sub: { type: sub.type, index: sub.index } };
  }

  private hold(entity: SelectedEntity | null): void {
    this.picked = entity;
    this.slot.setChip(entity && (entity.sub.type === 'edge' || entity.sub.type === 'face') ? ENTITY_CHIP[entity.sub.type] : null);
  }

  private static ref(entity: SelectedEntity): FlangeEdgeRef {
    return { kind: entity.sub.type === 'face' ? 'face' : 'edge', shapeId: entity.shapeId, index: entity.sub.index };
  }
}
