import { OperandRowPanel } from './operand-row-panel';
import { UnbendChoiceRow } from './unbend-choice-row';

/** The row that takes picks: the unbend to fold back. */
export type RebendRow = 'unbend';

/**
 * The sheet metal Rebend dialog — `rebend(<unbend>)`: the bends an unbend
 * laid flat folded back, cuts and all. Its one row, **Unbend**
 * ({@link UnbendChoiceRow}), the unbend it folds back: one no rebend folds
 * back yet, the nearest by default, chosen in its dropdown or by its
 * timeline row.
 */
export class RebendPanel extends OperandRowPanel<never, RebendRow> {
  readonly unbend: UnbendChoiceRow;

  constructor(container: HTMLElement) {
    super(container, {
      id: 'rebend',
      title: 'Rebend',
      editTitle: 'Edit rebend',
      rows: [],
      bodyHtml: `<div data-role="unbend-slot"></div>`,
    });
    this.unbend = this.armable('unbend', new UnbendChoiceRow(this.role('unbend-slot')));
  }
}
