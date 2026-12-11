import type { FlangeEdgeRef, SelectionBoundaryRef, SourceSlotRef } from '../../api';
import { sameEntity } from '../../helpers/entities';
import { modelShapeKindOf } from '../../helpers/scene-utils';
import type { SceneObjectRender, SourceLocation, SubSelection } from '../../types';
import type { SelectedEntity } from '../../viewer';
import { PickSlot, type PickSlotChip } from '../pick-slot';
import { expandDoubleClick } from '../pick-expansion';
import type { ExtraPickRow, ExtraRowHighlight } from './extra-pick-row';
import type { ArmableControl } from './operand-row-panel';
import { ENTITY_CHIP } from './operand-slot';
import { SCOPE_CHANNELS, type PickChannels, type PickOutcome } from './schema/schema-pickers';

/** The faces of bodies alone: a row of faces takes no edge. */
const FACE_CHANNELS: PickChannels = { ...SCOPE_CHANNELS, pickFilter: 'face' };

/** What an Apply with the Edge row empty is told. */
export const EMPTY_EDGE = 'Pick the edge of a wall the flange grows from.';

/**
 * How the row reads in its dialog: its label, its prompt while empty, and
 * what a pick of anything but a solid's edge or face is told; what a
 * timeline row is told after its name, and what it picks, the flange's
 * unless given.
 */
export type EdgeRowWords = { label: string; prompt: string; notAWall: string; rowRefusal?: string; pickedNoun?: string };

/** The Flange dialog's words. */
const FLANGE_WORDS: EdgeRowWords = {
  label: 'Edge',
  prompt: 'Pick edges of a wall — double-click for its outline',
  notAWall: 'A flange grows from a wall of a sheet metal part — pick an edge of one.',
};

/**
 * The Edge row of the Flange dialog: the edges of a wall the flange grows
 * from — each an edge, or the narrow face along one, which stands for that
 * edge. A click on an edge or a face of a solid adds it to the list, and a
 * click on one the row holds takes it back off; a double-click takes the
 * group the edge belongs to (a tab's whole top outline: its classified
 * bucket) as the pick dialogs' double-click does ({@link expandDoubleClick}).
 * Whether an edge is one a flange can grow from — straight, on the outline
 * of a wall of a sheet metal part — is the engine's to say, in the
 * preview's words.
 *
 * An edit opens on the statement's own edge argument, kept as written until
 * a pick changes it: the first pick starts from the edges the engine
 * resolved the argument to, as a list slot's does, and adds to them or takes
 * one off. With `keptAsPicks` the argument reads as a create's picks — one
 * `Edge` chip per edge it resolved to, the argument as written their
 * tooltip — and a chip's ✕ takes that edge off, the others then picks; an
 * argument that resolved to anything but edges and faces, or not yet, keeps
 * one "Current: …" chip, whose ✕ empties the row for edges picked afresh.
 * The picks die with the render that minted their ids.
 *
 * With `facesOnly` the row takes faces of solids and nothing else — the
 * Unbend dialog's Bends, the curved faces of the bends to lay flat.
 */
export class FlangeEdgeRow implements ArmableControl, ExtraPickRow {
  onArm?: () => void;
  onChange?: () => void;
  onPick?: (outcome: PickOutcome) => void;
  readonly rowRefusal: string;
  readonly pickedNoun: string;

  private readonly slot: PickSlot;
  private sceneObjects: SceneObjectRender[] = [];
  /** The edges and faces the row holds of its own, in the order picked. */
  private picked: SelectedEntity[] = [];
  /** Edit mode: the statement's own edge argument as written; null in create mode. */
  private keepText: string | null = null;
  /** Edit mode: the row still holds the statement's own argument, untouched. */
  private keeping = false;
  /** Edit mode: what the engine resolved the statement's own argument to, once it answered. */
  private kept: SourceSlotRef | null = null;
  /** What the row says while it holds nothing ({@link setPrompt}). */
  private prompt: string;

  constructor(
    host: HTMLElement,
    private readonly words: EdgeRowWords = FLANGE_WORDS,
    private readonly opts: { keptAsPicks?: boolean; facesOnly?: boolean } = {},
  ) {
    this.rowRefusal = words.rowRefusal ?? 'is no edge — pick an edge of a wall in the viewport.';
    this.pickedNoun = words.pickedNoun ?? 'edges';
    this.prompt = words.prompt;
    this.slot = new PickSlot(host, { label: words.label, multiple: true });
    this.slot.onArm = () => this.onArm?.();
    this.slot.onRemove = (index) => {
      if (this.keeping) {
        // A chip of an edge the argument resolved to takes that edge off; the "Current: …" chip, all of them.
        const kept = this.keptAsChips();
        this.keeping = false;
        this.picked = kept.filter((_, at) => at !== index);
      } else {
        this.picked = this.picked.filter((_, at) => at !== index);
      }
      this.render();
      this.onChange?.();
    };
    this.render();
  }

  /** The row picked edges of its own: an edit writes them against the session boundary. */
  get picksGeometry(): boolean {
    return !this.keeping && this.picked.length > 0;
  }

  /** Edit mode: the row still holds the statement's own argument, written as it is. */
  get keepsStatement(): boolean {
    return this.keeping;
  }

  /** How many edges the row holds: its picks, or what the statement's own argument resolved to. */
  get count(): number {
    return this.held().length;
  }

  setArmed(armed: boolean): void {
    this.slot.setArmed(armed);
  }

  /** What the row says while it holds nothing, in place of its words' prompt. */
  setPrompt(prompt: string): void {
    this.prompt = prompt;
    this.render();
  }

  /** Create mode: nothing picked, no statement of its own. */
  reset(): void {
    this.picked = [];
    this.keepText = null;
    this.keeping = false;
    this.kept = null;
    this.render();
  }

  /** Edit mode: the statement's own edge argument as a "Current: …" chip, nothing picked. */
  seedKeep(text: string): void {
    this.picked = [];
    this.keepText = text;
    this.keeping = true;
    this.kept = null;
    this.render();
  }

  /** What the engine resolved the statement's own argument to: the preview stands on it and the highlight lights it. */
  setKeptSource(source: SourceSlotRef | null): void {
    this.kept = source;
    this.render();
  }

  /** Edges and faces of bodies; faces alone with `facesOnly`. */
  channels(): PickChannels {
    return this.opts.facesOnly ? FACE_CHANNELS : SCOPE_CHANNELS;
  }

  aim(): void {}

  async takeClick(shapeId: string, sub: NonNullable<SubSelection>): Promise<PickOutcome> {
    if ((sub.type !== 'edge' && sub.type !== 'face') || !this.takes(sub.type)) {
      return 'ignored';
    }
    if (modelShapeKindOf(shapeId, this.sceneObjects) !== 'solid') {
      return { message: this.words.notAWall };
    }
    const entity: SelectedEntity = { shapeId, sub };
    this.startPicking();
    this.picked = this.picked.some(held => sameEntity(held, entity))
      ? this.picked.filter(held => !sameEntity(held, entity))
      : [...this.picked, entity];
    this.render();
    return 'taken';
  }

  /**
   * A double-click on an edge or a face of a solid: its two clicks have
   * toggled it already; the group it belongs to joins the list, the seed
   * among them, so it ends up held either way. `before` is an edit
   * session's boundary. A render that lands meanwhile drops the answer:
   * its ids are stale.
   */
  async takeDoubleClick(shapeId: string, sub: NonNullable<SubSelection>, before?: SelectionBoundaryRef): Promise<PickOutcome> {
    if ((sub.type !== 'edge' && sub.type !== 'face') || !this.takes(sub.type)) {
      return 'ignored';
    }
    if (modelShapeKindOf(shapeId, this.sceneObjects) !== 'solid') {
      return { message: this.words.notAWall };
    }
    const scene = this.sceneObjects;
    const expansion = await expandDoubleClick({ shapeId, sub }, before);
    if (this.sceneObjects !== scene) {
      return 'ignored';
    }
    if ('error' in expansion) {
      return { message: expansion.error };
    }
    const members = expansion.members.filter(member =>
      member.sub !== undefined && member.sub !== null && this.takes(member.sub.type) && modelShapeKindOf(member.shapeId, this.sceneObjects) === 'solid');
    this.startPicking();
    const fresh = members.filter(member => !this.picked.some(held => sameEntity(held, member)));
    if (fresh.length === 0) {
      this.render();
      return 'ignored';
    }
    this.picked = [...this.picked, ...fresh];
    this.render();
    return 'taken';
  }

  takeRow(): PickOutcome {
    return 'ignored';
  }

  setScene(sceneObjects: SceneObjectRender[], opts: { dropEntities: boolean }): boolean {
    this.sceneObjects = sceneObjects;
    if (!opts.dropEntities || this.picked.length === 0) {
      return false;
    }
    this.picked = [];
    this.render();
    return true;
  }

  paint(): ExtraRowHighlight {
    return { entities: this.held(), wireIds: [], planeQuadIds: [] };
  }

  close(): void {}

  release(): void {}

  /** The picked edges as the create request carries them; null while the row holds none. */
  createValue(): FlangeEdgeRef[] | null {
    return this.keeping || this.picked.length === 0 ? null : this.picked.map(FlangeEdgeRow.ref);
  }

  /** An edit's edges: the picks, or nothing while the row keeps the statement's own. */
  editValue(): FlangeEdgeRef[] | undefined {
    return this.createValue() ?? undefined;
  }

  /**
   * The edges on the preview wire: the picks, or the statement's own as the
   * engine resolved them; null while the row holds none, or that is not
   * known.
   */
  ghost(): FlangeEdgeRef[] | null {
    const held = this.held();
    return held.length === 0 ? null : held.map(FlangeEdgeRow.ref);
  }

  /** Where `entity` stands among the edges on the preview wire; -1 for one the row does not hold. */
  indexOf(entity: SelectedEntity): number {
    return this.held().findIndex(held => sameEntity(held, entity));
  }

  /** The statement that made the body the first edge is picked on; null while the row picked none. */
  pickedAt(): SourceLocation | null {
    const shapeId = this.keeping ? undefined : this.picked[0]?.shapeId;
    return shapeId === undefined ? null
      : this.sceneObjects.find(obj => obj.sceneShapes?.some(shape => shape.shapeId === shapeId))?.sourceLocation ?? null;
  }

  /** Whether the row takes a pick of this kind: an edge or a face, or a face alone with `facesOnly`. */
  private takes(type: string): boolean {
    return type === 'face' || (type === 'edge' && !this.opts.facesOnly);
  }

  /** The first pick of an edit leaves the statement's own argument for the edges it resolved to, which the pick adds to. */
  private startPicking(): void {
    if (this.keeping) {
      this.keeping = false;
      this.picked = this.keptEntities();
    }
  }

  /** What the row stands for: its picks, or the statement's own edges as the engine resolved them. */
  private held(): SelectedEntity[] {
    return this.keeping ? this.keptEntities() : this.picked;
  }

  /** The statement's own edges in the scene on show, while they resolved to edges and faces. */
  private keptEntities(): SelectedEntity[] {
    if (this.keepText === null || this.kept?.kind !== 'entities') {
      return [];
    }
    const entities: SelectedEntity[] = [];
    for (const { shapeId, sub } of this.kept.entities) {
      if (sub.type === 'vertex' || !this.takes(sub.type)) {
        return [];
      }
      entities.push({ shapeId, sub: { type: sub.type, index: sub.index } });
    }
    return entities;
  }

  /** The kept argument's edges as the chips show them: one each with `keptAsPicks`, none while it reads as one "Current: …" chip. */
  private keptAsChips(): SelectedEntity[] {
    return this.opts.keptAsPicks ? this.keptEntities() : [];
  }

  private render(): void {
    let chips: PickSlotChip[];
    const kept = this.keeping ? this.keptAsChips() : [];
    if (this.keeping && this.keepText !== null && kept.length > 0) {
      const title = this.keepText;
      chips = kept.map((entity, at) => ({ label: ENTITY_CHIP[entity.sub.type], title, badge: String(at + 1), removable: true }));
    } else if (this.keeping && this.keepText !== null) {
      chips = [{ label: `Current: ${this.keepText}`, title: this.keepText, badge: '●', removable: true }];
    } else {
      chips = this.picked.map((entity, at) => ({
        label: ENTITY_CHIP[entity.sub.type],
        badge: String(at + 1),
        removable: true,
      }));
    }
    this.slot.setChips(chips);
    this.slot.setPrompt(chips.length === 0 ? this.prompt : null);
  }

  private static ref(entity: SelectedEntity): FlangeEdgeRef {
    return { kind: entity.sub.type === 'face' ? 'face' : 'edge', shapeId: entity.shapeId, index: entity.sub.index };
  }
}
