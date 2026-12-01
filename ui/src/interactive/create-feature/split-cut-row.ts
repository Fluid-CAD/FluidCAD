import type { SceneObjectRender, SubSelection } from '../../types';
import type { StandardPlaneId } from '../../scene/standard-planes';
import type { Viewer } from '../../viewer';
import type { ExtraPickRow, ExtraRowHighlight } from './extra-pick-row';
import { NO_CHANNELS, type PickChannels, type PickOutcome } from './schema/schema-pickers';
import type { SplitCutSlotControl } from './split-cut-slot';

/**
 * The Cut row of the Split dialog as its service drives it: the panel's
 * {@link SplitCutSlotControl}, with what the viewer does for it. While it
 * is armed it shows the origin planes, a click on one landing in the row,
 * takes faces, edges and sketch wires, and takes the `plane()` quads the
 * service hands it ({@link pickPlaneQuad}).
 */
export class SplitCutRow implements ExtraPickRow {
  onPick?: (outcome: PickOutcome) => void;
  readonly rowRefusal = 'is no cut — pick a plane\'s, a surface\'s or a curve\'s row, or a plane, a face, an edge or a sketch line in the viewport.';
  readonly pickedNoun = 'faces and edges';

  /** The row holds the armed border: the origin planes it showed are its picks. */
  private aimed = false;

  constructor(private readonly control: SplitCutSlotControl, private readonly viewer: Viewer) {}

  /** Faces and edges, sketch wires and `plane()` quads. */
  channels(): PickChannels {
    return { ...NO_CHANNELS, pickFilter: 'all', sketchWires: true, planes: true };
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

  hoverBodies(shapeId: string, sub: SubSelection): string[] | null {
    return this.control.hoverBodies(shapeId, sub);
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
