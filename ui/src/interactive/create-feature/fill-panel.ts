import type { FillContinuity } from '../../api';
import { OperandRowPanel } from './operand-row-panel';
import { ChoiceTabs } from './panel-controls';

/** The operand rows: the closed loop, the faces to be continuous with, and what the fill passes through. */
export type FillRow = 'boundary' | 'adjacent' | 'guides';

/** The row that takes vertices among its picks. */
export type FillGuideRow = 'guides';

/** What the Adjacent faces row says under it: what an empty row is continuous with. */
export const ADJACENT_HINT = "Empty: the faces along a surface's rim";

/**
 * The Fill dialog of the Surfaces menu — `fill(...boundary)`, a surface
 * inside one closed loop of edges and curves. Its rows:
 *
 * - **Boundary**, a curve row taking several picks, side by side: an edge
 *   of a solid or a surface as that edge, a line or an arc of a sketch as
 *   that entity, a curve whole ({@link OperandSlotControl});
 * - **Continuity**: *Position* (the default), *Tangent* or *Curvature* —
 *   how the fill meets the faces beside its boundary;
 * - **Adjacent faces**, a row of single faces, optional: the faces to be
 *   continuous with. Left empty, the fill follows the faces along a
 *   surface's rim; an edge of a solid has two faces beside it, and the one
 *   to follow is picked here. Position has no use for them, so the row is
 *   off show there, and the statement writes none;
 * - **Guides**, a curve row that takes vertices too, optional: the points
 *   and curves the fill passes through, each kept one by one in an edit.
 *
 * A surface puts no material anywhere, so there is no operation and no
 * scope.
 */
export class FillPanel extends OperandRowPanel<FillRow> {
  private readonly tabs: ChoiceTabs<FillContinuity>;

  constructor(container: HTMLElement) {
    super(container, {
      id: 'fill',
      title: 'Fill',
      editTitle: 'Edit fill',
      rows: [
        {
          row: 'boundary',
          kind: 'curve',
          label: 'Boundary',
          prompt: 'Pick the edges and curves that form one closed loop',
          empty: 'Pick the boundary: the edges and curves that form one closed loop.',
          // A boundary is picked side by side: a line of a sketch is that line, not its sketch.
          sketchEdges: true,
        },
        {
          row: 'adjacent',
          kind: 'surface',
          label: 'Adjacent faces',
          prompt: 'Pick the faces to be continuous with',
          optional: true,
          facesOnly: true,
        },
        {
          row: 'guides',
          kind: 'curve',
          label: 'Guides',
          prompt: 'Pick points or curves the fill passes through',
          optional: true,
          vertices: true,
          sketchEdges: true,
          // An edit keeps each guide as written until it is taken out: a point has no pick to stand for it.
          ordered: true,
        },
      ],
      bodyHtml: `
        <div data-role="boundary-slot"></div>
        <div class="flex flex-col gap-1.5">
          <span class="text-base-content/70">Continuity</span>
          <div data-role="continuity" class="join w-full"></div>
        </div>
        <div data-role="adjacent-group" class="flex flex-col gap-1.5">
          <div data-role="adjacent-slot"></div>
          <span data-role="adjacent-hint" class="text-xs leading-snug text-base-content/50">${ADJACENT_HINT}</span>
        </div>
        <div data-role="guides-slot"></div>
      `,
    });
    this.tabs = new ChoiceTabs<FillContinuity>(this.role('continuity'), [
      {
        key: 'g0',
        label: 'Position',
        title: 'The fill meets the faces beside its boundary at the boundary only, at an angle',
      },
      {
        key: 'g1',
        label: 'Tangent',
        title: "The fill flows out of the faces beside its boundary, with no crease — .continuity('g1')",
      },
      {
        key: 'g2',
        label: 'Curvature',
        title: "The fill carries on those faces' bend as well — .continuity('g2')",
      },
    ], 'g0', { compact: true });
    this.tabs.onChange = () => {
      this.syncAdjacent();
      this.onChange?.();
    };
    this.syncAdjacent();
  }

  /** How the fill meets the faces beside its boundary. */
  get continuity(): FillContinuity {
    return this.tabs.value;
  }

  /** Edit mode: the continuity as the statement writes it. */
  seedContinuity(continuity: FillContinuity): void {
    this.tabs.setValue(continuity);
    this.syncAdjacent();
  }

  /** Create mode: Position, the statement's own default. */
  protected override resetOptions(): void {
    this.tabs.setValue('g0');
    this.syncAdjacent();
  }

  /** The adjacent faces are on show wherever the fill is continuous with something: not at Position. */
  private syncAdjacent(): void {
    this.setRowShown('adjacent', this.continuity !== 'g0', this.role('adjacent-group'));
  }
}
