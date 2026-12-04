import type { SplitMode } from '../../api';
import type { SceneObjectRender, SubSelection } from '../../types';
import type { StandardPlaneId } from '../../scene/standard-planes';
import type { Viewer } from '../../viewer';
import type { ExtraPickRow, ExtraRowHighlight } from './extra-pick-row';
import { NO_CHANNELS, type PickChannels, type PickOutcome } from './schema/schema-pickers';
import type { SplitCutSlotControl } from './split-cut-slot';

/** What a timeline row that is no cut is told, in each tab. */
const NO_CUT: Record<SplitMode, string> = {
  solid: 'is no cut for solids — pick a plane\'s row or a sketch line\'s, or a plane, a flat face or a sketch line in the viewport.',
  face: 'is no cut — pick a plane\'s, a surface\'s or a curve\'s row, or a plane, a face, an edge or a sketch line in the viewport.',
};

/**
 * The Cut row of the Split dialog as its service drives it: the panel's
 * {@link SplitCutSlotControl}, with what the viewer does for it. While it
 * is armed it shows the origin planes, a click on one landing in the row,
 * takes faces, sketch wires — and edges, where the cut divides faces — and
 * takes the `plane()` quads the service hands it ({@link pickPlaneQuad}).
 */
export class SplitCutRow implements ExtraPickRow {
  onPick?: (outcome: PickOutcome) => void;
  readonly pickedNoun = 'faces and edges';

  /** The row holds the armed border: the origin planes it showed are its picks. */
  private aimed = false;

  constructor(private readonly control: SplitCutSlotControl, private readonly viewer: Viewer) {}

  /** What a timeline row that is no cut of the tab's is told. */
  get rowRefusal(): string {
    return NO_CUT[this.control.mode];
  }

  /** Faces — and edges, where the cut divides faces —, sketch wires and `plane()` quads. */
  channels(): PickChannels {
    return { ...NO_CHANNELS, pickFilter: this.control.mode === 'solid' ? 'face' : 'all', sketchWires: true, planes: true };
  }

  aim(armed: boolean): void {
    this.aimed = armed;
    if (armed) {
      this.viewer.showStandardPlanes(this.onStandardPick);
    } else {
      this.viewer.hideStandardPlanes();
    }
  }

  takeClick(shapeId: string, sub: NonNullable<SubSelection>): Promise<PickOutcome> {
    return Promise.resolve(this.control.takeClick(shapeId, sub));
  }

  takeRow(row: SceneObjectRender): PickOutcome {
    return this.control.takeRow(row);
  }

  setScene(sceneObjects: SceneObjectRender[], opts: { dropEntities: boolean }): boolean {
    return this.control.setScene(sceneObjects, opts);
  }

  paint(): ExtraRowHighlight {
    return this.control.highlight();
  }

  close(): void {}

  release(): void {
    this.aimed = false;
    this.viewer.pickPlanes = false;
    this.viewer.hideStandardPlanes();
  }

  /** A `plane()` quad clicked while the row is armed. */
  pickPlaneQuad(shapeId: string): void {
    this.onPick?.(this.control.takePlaneQuad(shapeId));
  }

  /** A shown origin plane clicked while the row is armed. */
  private readonly onStandardPick = (plane: StandardPlaneId): void => {
    if (this.aimed) {
      this.onPick?.(this.control.takeStandard(plane));
    }
  };
}
