import type { GhostPlaneRef, RepeatEditPlaneRef, RepeatPlaneRef, SourceSlotRef } from '../../api';
import { toggleEntity } from '../../helpers/entities';
import type { StandardPlaneId } from '../../scene/standard-planes';
import type { SceneObjectRender, SubSelection } from '../../types';
import type { SelectedEntity, Viewer } from '../../viewer';
import type { ExtraPickRow, ExtraRowHighlight } from './extra-pick-row';
import type { ArmableControl } from './operand-row-panel';
import { ENTITY_CHIP } from './operand-slot';
import {
  collectPlaneOptions, labelWithPlaneNames, planeOptionForLocation, planeOptionForShape, planeQuadShapeIds,
  standardPlaneFromText, type PlaneOption,
} from './plane-bases';
import { PlaneSlotControl, type StandardPlane } from './plane-slot';
import { NO_CHANNELS, type PickChannels, type PickOutcome } from './schema/schema-pickers';

/** What an Apply with the Up to row empty is told. */
export const EMPTY_TARGET = 'Pick what the flange runs up to: a plane or a face.';

/** What a click on a plane the dialog cannot name is told. */
const PLANE_UNAVAILABLE = 'That plane cannot be referenced — only plane() features can end a flange.';

/**
 * The Up to row of the Flange dialog: the plane or the face the new wall
 * ends on, over the mirror dialog's plane slot ({@link PlaneSlotControl}).
 * While it is armed it shows the origin planes, a click on one landing in
 * the row, and takes a face as that face and a `plane()` by its quad — which
 * the service hands it ({@link pickPlaneQuad}) — or by its timeline row. A
 * pick takes the place of what the row held; a click on the face it holds
 * takes it back off.
 *
 * An edit opens on the statement's own target as a "Current: …" chip (an
 * origin plane's name as that plane), kept as written until a pick replaces
 * it; the chip's ✕ goes back to it. It answers the target as each request
 * carries it: {@link createValue}, {@link editValue}, {@link ghost}.
 */
export class FlangeTargetRow implements ArmableControl, ExtraPickRow {
  onArm?: () => void;
  onChange?: () => void;
  onPick?: (outcome: PickOutcome) => void;
  readonly rowRefusal = 'is no plane — pick a plane\'s row, or a plane or a face in the viewport.';
  readonly pickedNoun = 'faces';

  private readonly slot: PlaneSlotControl;
  private sceneObjects: SceneObjectRender[] = [];
  private planes: PlaneOption[] = [];
  /** The picked face (the slot's `face` mode), or null. */
  private face: SelectedEntity | null = null;
  /** Edit mode: the statement's own target as written; null in create mode. */
  private keepText: string | null = null;
  /** Edit mode: what the engine resolved the statement's own target to, once it answered. */
  private kept: SourceSlotRef | null = null;
  /** The row holds the armed border: the origin planes it showed are its picks. */
  private aimed = false;

  constructor(host: HTMLElement, private readonly viewer: Viewer) {
    this.slot = new PlaneSlotControl(host, { label: 'Up to', prompt: 'Pick a plane or a face' });
    this.slot.onArm = () => this.onArm?.();
    this.slot.onChange = () => this.onChange?.();
    // The chip's ✕ went back to the statement's own target, or the prompt.
    this.slot.onModeChange = () => {
      this.face = null;
    };
  }

  /** The row picked a face of its own: an edit writes it against the session boundary. */
  get picksGeometry(): boolean {
    return this.slot.selection?.kind === 'face' && this.face !== null;
  }

  setArmed(armed: boolean): void {
    this.slot.setArmed(armed);
  }

  /** Create mode: nothing picked, no statement of its own. */
  reset(): void {
    this.face = null;
    this.keepText = null;
    this.kept = null;
    this.slot.reset();
  }

  /** Edit mode: the statement's own target as a "Current: …" chip, or none for a flange with a length. */
  seedKeep(text: string | null): void {
    this.face = null;
    this.keepText = text;
    this.kept = null;
    this.slot.seedKeep(text);
  }

  /** What the engine resolved the statement's own target to: the preview stands on it and the highlight lights it. */
  setKeptSource(source: SourceSlotRef | null): void {
    this.kept = source;
  }

  /** Faces and `plane()` quads. */
  channels(): PickChannels {
    return { ...NO_CHANNELS, pickFilter: 'face', planes: true };
  }

  aim(armed: boolean): void {
    this.aimed = armed;
    if (armed) {
      this.viewer.showStandardPlanes(this.onStandardPick);
    } else {
      this.viewer.hideStandardPlanes();
    }
  }

  async takeClick(shapeId: string, sub: NonNullable<SubSelection>): Promise<PickOutcome> {
    if (sub.type !== 'face') {
      return 'ignored';
    }
    this.face = toggleEntity(this.slot.selection?.kind === 'face' ? this.face : null, { shapeId, sub });
    this.slot.setFaceChip(this.face ? ENTITY_CHIP.face : null);
    return 'taken';
  }

  /** A `plane()`'s row is that plane; any other row is not the row's. */
  takeRow(row: SceneObjectRender): PickOutcome {
    if (row.type !== 'plane') {
      return 'ignored';
    }
    const option = row.sourceLocation ? planeOptionForLocation(this.planes, row.sourceLocation) : undefined;
    return option ? this.takePlane(option) : { message: PLANE_UNAVAILABLE };
  }

  /** A `plane()` quad clicked while the row is armed. */
  pickPlaneQuad(shapeId: string): void {
    const option = planeOptionForShape(shapeId, this.sceneObjects, this.planes);
    this.onPick?.(option ? this.takePlane(option) : { message: PLANE_UNAVAILABLE });
  }

  /** The planes on offer rebuild, a picked one re-finds its statement, and a picked face drops with the ids the render retired. */
  setScene(sceneObjects: SceneObjectRender[], opts: { dropEntities: boolean }): boolean {
    this.sceneObjects = sceneObjects;
    this.planes = collectPlaneOptions(sceneObjects);
    this.slot.setOptions(this.planes);
    void this.relabel();
    if (!opts.dropEntities || this.face === null) {
      return false;
    }
    this.face = null;
    this.slot.setFaceChip(null);
    return true;
  }

  paint(): ExtraRowHighlight {
    const lit: ExtraRowHighlight = { entities: [], wireIds: [], planeQuadIds: [] };
    const selection = this.slot.selection;
    if (selection?.kind === 'plane') {
      lit.planeQuadIds.push(...planeQuadShapeIds(selection.option, this.sceneObjects));
    } else if (selection?.kind === 'face' && this.face) {
      lit.entities.push(this.face);
    } else if (selection?.kind === 'keep' && this.kept?.kind === 'sketch') {
      lit.planeQuadIds.push(...planeQuadShapeIds(this.kept, this.sceneObjects));
    } else if (selection?.kind === 'keep') {
      const face = this.keptFace();
      lit.entities.push(...(face ? [face] : []));
    }
    return lit;
  }

  close(): void {}

  release(): void {
    this.aimed = false;
    this.viewer.pickPlanes = false;
    this.viewer.hideStandardPlanes();
  }

  /** The create request's target; null while the row holds none of its own. */
  createValue(): RepeatPlaneRef | null {
    const selection = this.slot.selection;
    if (selection?.kind === 'standard') {
      return { kind: 'standard', plane: selection.plane };
    }
    if (selection?.kind === 'plane') {
      const { filePath, line, column } = selection.option;
      return { kind: 'plane', filePath, line, column };
    }
    return selection?.kind === 'face' && this.face ? { kind: 'face', entity: this.face } : null;
  }

  /**
   * An edit's target: `keep` while the row holds the statement's own — an
   * origin plane's name read back as that very plane among it — else the
   * new one; null while it holds none.
   */
  editValue(): RepeatEditPlaneRef | null {
    const selection = this.slot.selection;
    if (selection?.kind === 'keep' || (selection?.kind === 'standard' && this.writtenAs(selection.plane))) {
      return { kind: 'keep' };
    }
    return this.createValue();
  }

  /**
   * The target on the preview wire: the row's pick, or the statement's own
   * as the engine resolved it — an origin plane read off its name. Null
   * while the row holds none, or that is not known.
   */
  ghost(): GhostPlaneRef | null {
    const selection = this.slot.selection;
    switch (selection?.kind) {
      case 'standard':
        return { kind: 'standard', plane: selection.plane };
      case 'plane':
        return { kind: 'plane', filePath: selection.option.filePath, line: selection.option.line };
      case 'face':
        return this.face ? FlangeTargetRow.faceRef(this.face) : null;
      case 'keep':
        return this.keptGhost();
      default:
        return null;
    }
  }

  private takePlane(option: PlaneOption): PickOutcome {
    this.face = null;
    this.slot.selectOption(option);
    return 'taken';
  }

  /** The statement's own target as a face of the scene on show, when it resolved to one. */
  private keptFace(): SelectedEntity | null {
    const entity = this.kept?.kind === 'entities' && this.kept.entities.length === 1 ? this.kept.entities[0] : null;
    return entity?.sub.type === 'face' ? { shapeId: entity.shapeId, sub: { type: 'face', index: entity.sub.index } } : null;
  }

  private keptGhost(): GhostPlaneRef | null {
    if (this.kept?.kind === 'sketch') {
      return { kind: 'plane', filePath: this.kept.filePath, line: this.kept.line };
    }
    const face = this.keptFace();
    if (face) {
      return FlangeTargetRow.faceRef(face);
    }
    const standard = standardPlaneFromText(this.keepText);
    return standard ? { kind: 'standard', plane: standard } : null;
  }

  /** The statement's own target is this origin plane, written as its name. */
  private writtenAs(plane: StandardPlane): boolean {
    return this.keepText?.trim().match(/^['"](xy|xz|yz)['"]$/)?.[1] === plane;
  }

  /** The planes under their variables' names, unless the scene moved on meanwhile. */
  private async relabel(): Promise<void> {
    const planes = this.planes;
    const labeled = await labelWithPlaneNames(planes);
    if (this.planes === planes) {
      this.planes = labeled;
      this.slot.setOptions(labeled);
    }
  }

  private static faceRef(face: SelectedEntity): GhostPlaneRef {
    return { kind: 'face', shapeId: face.shapeId, index: face.sub.index };
  }

  /** A shown origin plane clicked while the row is armed. */
  private readonly onStandardPick = (plane: StandardPlaneId): void => {
    if (this.aimed) {
      this.face = null;
      this.slot.selectStandard(plane);
      this.onPick?.('taken');
    }
  };
}
