import { DistancePanel } from './distance-panel';

/** The operand row: the faces offset. */
export type OffsetSurfaceRow = 'faces';

/** What the Distance row says under its field: how the side is flipped, and what zero does. */
export const DISTANCE_HINT = 'A negative distance goes to the other side; zero copies the faces.';

/**
 * The Offset dialog of the Surfaces menu — `offset(distance, ...faces)`
 * outside a sketch, a surface at a constant distance from faces. Its rows:
 *
 * - **Faces**, a surface row taking several picks: a face as that face, of
 *   a solid or of a surface, and a surface whole by its timeline row — or
 *   by its one face ({@link OperandSlotControl}). A statement that
 *   names none offsets the `select(…)` written before it, and reopens on
 *   "Current: last selection";
 * - **Distance** ({@link DistancePanel}), measured along the faces'
 *   normals: positive away from a solid's material or on a surface's own
 *   side, negative the other way, which the preview shows. Zero copies the
 *   faces.
 *
 * A surface puts no material anywhere, so there is no operation and no
 * scope. The sketch's Offset and Curves › Offset keep their own dialogs.
 */
export class OffsetSurfacePanel extends DistancePanel<OffsetSurfaceRow> {
  constructor(container: HTMLElement) {
    super(container, {
      id: 'offset-surface',
      title: 'Offset surface',
      editTitle: 'Edit offset surface',
      rows: [
        {
          row: 'faces',
          kind: 'surface',
          label: 'Faces',
          prompt: 'Pick faces of a solid, or surfaces',
          empty: 'Pick the faces to offset: faces of a solid, or surfaces.',
          // An edit keeps each argument of the statement as written until it is taken out.
          ordered: true,
          lastSelection: true,
        },
      ],
      distance: {
        title: 'Every point of the surface is this far from the faces, along their normals; the preview shows the side',
        hint: DISTANCE_HINT,
        zero: true,
      },
    });
  }
}
