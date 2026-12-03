import { DistancePanel } from './distance-panel';

/** The operand rows: the curves offset, and the faces the offset lies on — `{ on }`. */
export type OffsetCurveRow = 'edges' | 'on';

/** What the Distance row says under its field: how the side is flipped. */
export const DISTANCE_HINT = 'A negative distance goes to the other side.';

/**
 * The Offset dialog of the Curves menu — `offset(distance, edges, { on })`
 * outside a sketch, a curve running beside edges at a constant distance,
 * lying on faces. Its rows:
 *
 * - **Edges**, a curve row taking several picks: an edge of a body as that
 *   edge, a sketch or a curve object whole — or its one curve clicked,
 *   where it holds several ({@link OperandSlotControl});
 * - **On faces**, a surface row taking several: a face of a body as that
 *   face, a surface whole — the faces the edges lie on, and the result too;
 * - **Distance** ({@link DistancePanel}), measured straight through space;
 *   its sign picks the side, which the preview shows. Never zero.
 *
 * The dialog opens with Edges armed, the first pick there handing the border
 * to an empty On faces ({@link OperandRowPanel}); On faces is not filled
 * from the picked edges. A curve puts no material anywhere, so there is no
 * operation and no scope. The sketch's Offset and Surfaces › Offset keep
 * their own dialogs.
 */
export class OffsetCurvePanel extends DistancePanel<OffsetCurveRow> {
  constructor(container: HTMLElement) {
    super(container, {
      id: 'offset-curve',
      title: 'Offset curve',
      editTitle: 'Edit offset curve',
      rows: [
        {
          row: 'edges',
          kind: 'curve',
          label: 'Edges',
          prompt: 'Pick edges of a body, curves, or sketches',
          empty: 'Pick the edges to offset: edges of a body, curves, or sketches.',
        },
        {
          row: 'on',
          kind: 'surface',
          label: 'On faces',
          prompt: 'Pick the faces the edges lie on, or surfaces',
          empty: 'Pick the faces the edges lie on: faces of a body, or surfaces.',
        },
      ],
      distance: {
        title: 'Every point of the offset is this far from the edges, measured straight through space; the preview shows the side',
        hint: DISTANCE_HINT,
      },
    });
  }
}
