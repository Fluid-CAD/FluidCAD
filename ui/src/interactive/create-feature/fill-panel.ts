import type { FillContinuity, FillOpKind } from '../../api';
import { OperandRowPanel } from './operand-row-panel';
import { ChoiceTabs, OpTabs } from './panel-controls';

/** The operand rows: the closed loop, the faces to be continuous with, and what the fill passes through. */
export type FillRow = 'boundary' | 'adjacent' | 'guides';

/** The row that takes vertices among its picks. */
export type FillGuideRow = 'guides';

/** What the Adjacent faces row says under it: what an empty row is continuous with. */
export const ADJACENT_HINT = "Empty: the faces along a surface's rim";

/** The options as the dialog holds them, an edit's seed. */
export type FillOptions = { op: FillOpKind; continuity: FillContinuity };

/**
 * The Fill dialog of the Surfaces menu — `fill(...boundary)`, a surface
 * inside one closed loop of edges and curves. Its rows:
 *
 * - **Join / New** ({@link OpTabs}): the fill joined to the surfaces whose
 *   rim it runs along — one surface, a solid once that closes them — or
 *   kept a surface of its own (`.new()`). There is no Remove and no scope:
 *   a fill takes nothing away and is never fused with a solid;
 * - **Boundary**, a curve row taking several picks, side by side: an edge
 *   of a solid or a surface as that edge, a line or an arc of a sketch as
 *   that entity, a curve whole — or, of a curve object that holds several,
 *   the one curve clicked ({@link OperandSlotControl});
 * - **Continuity**: *Position* (the default), *Tangent* or *Curvature* —
 *   how the fill meets the faces beside its boundary;
 * - **Adjacent faces**, a row of single faces, optional: the faces to be
 *   continuous with. Left empty, the fill follows the faces along a
 *   surface's rim; an edge of a solid has two faces beside it, and the one
 *   to follow is picked here. Position has no use for them, so the row is
 *   off show there, and the statement writes none;
 * - **Guides**, a curve row that takes vertices too, optional: the points
 *   and curves the fill passes through, each kept one by one in an edit.
 */
export class FillPanel extends OperandRowPanel<FillRow> {
  private readonly opTabs: OpTabs<FillOpKind>;
  private readonly continuityTabs: ChoiceTabs<FillContinuity>;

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
        <div data-role="tabs" class="join w-full"></div>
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
    this.opTabs = new OpTabs<FillOpKind>(this.role('tabs'), [
      {
        op: 'add',
        label: 'Join',
        title: 'Join the surfaces whose rim the fill runs along; a solid once that closes them — fill()',
      },
      { op: 'new', label: 'New', title: 'Keep the fill a surface of its own — fill().new()' },
    ]);
    this.opTabs.onChange = () => this.onChange?.();
    this.continuityTabs = new ChoiceTabs<FillContinuity>(this.role('continuity'), [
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
    this.continuityTabs.onChange = () => {
      this.syncAdjacent();
      this.onChange?.();
    };
    this.syncAdjacent();
  }

  /** Joined to the surfaces whose rim it runs along (`'add'`), or a surface of its own (`'new'`). */
  get op(): FillOpKind {
    return this.opTabs.op;
  }

  /** How the fill meets the faces beside its boundary. */
  get continuity(): FillContinuity {
    return this.continuityTabs.value;
  }

  /** Edit mode: the operation and the continuity as the statement writes them. */
  seedOptions(options: FillOptions): void {
    this.opTabs.setOp(options.op);
    this.continuityTabs.setValue(options.continuity);
    this.syncAdjacent();
  }

  /** Create mode: Join and Position, the statement's own defaults. */
  protected override resetOptions(): void {
    this.opTabs.reset();
    this.continuityTabs.setValue('g0');
    this.syncAdjacent();
  }

  /** The adjacent faces are on show wherever the fill is continuous with something: not at Position. */
  private syncAdjacent(): void {
    this.setRowShown('adjacent', this.continuity !== 'g0', this.role('adjacent-group'));
  }
}
