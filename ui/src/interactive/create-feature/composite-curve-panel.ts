import { OperandRowPanel } from './operand-row-panel';

/** The one row of the dialog: the pieces the curve is made of, in the order it is walked. */
export type CompositeCurveRow = 'parts';

/** What the Pieces row says under its chips: where the curve starts. */
export const ORDER_HINT = 'The curve starts at the first piece.';

/** What the dialog notes when the pieces on show do not all touch: how many curves they form. */
export function runsNote(count: number): string {
  return `The pieces form ${count} separate curves.`;
}

/**
 * The Composite dialog of the Curves menu — `curve(...parts)`, several
 * curves and edges joined into one curve object. One row, **Pieces**, a
 * curve row taking several picks ({@link OperandSlotControl}): an edge of a
 * body as that edge, a sketch or a curve object whole, or the one curve
 * clicked of a curve object that holds several. The row is ordered:
 * its chips read in pick order, which is the order the statement writes the
 * pieces in and the curve is walked in — the hint under the row says where
 * it starts — and an edit opens on one chip per piece as written, each kept
 * that way until it is taken out.
 *
 * Pieces that do not all touch form several curves, which is no error —
 * whether several are acceptable is for the tool that uses the result to
 * say — so the dialog only notes how many ({@link setRuns}). A curve puts
 * no material anywhere, so there is no operation and no scope, and the
 * statement has no options.
 */
export class CompositeCurvePanel extends OperandRowPanel<CompositeCurveRow> {
  private readonly note: HTMLElement;

  constructor(container: HTMLElement) {
    super(container, {
      id: 'curve',
      title: 'Composite Curve',
      editTitle: 'Edit composite curve',
      rows: [
        {
          row: 'parts',
          kind: 'curve',
          label: 'Pieces',
          prompt: 'Pick edges of a body, curves, or sketches',
          empty: 'Pick the pieces to join: edges of a body, curves, or sketches.',
          ordered: true,
        },
      ],
      bodyHtml: `
        <div class="flex flex-col gap-1.5">
          <div data-role="parts-slot"></div>
          <span data-role="order-hint" class="text-xs leading-snug text-base-content/50">${ORDER_HINT}</span>
          <span data-role="runs-note"
            class="hidden rounded-md bg-base-200 px-2 py-1 text-xs leading-snug text-base-content/80"></span>
        </div>
      `,
    });
    this.note = this.role('runs-note');
  }

  /** How many curves the pieces on show form: more than one is noted, one or none says nothing. */
  setRuns(count: number): void {
    this.note.textContent = count > 1 ? runsNote(count) : '';
    this.note.classList.toggle('hidden', count <= 1);
  }

  /** Create mode: no preview on show yet, so nothing to note. */
  protected override resetOptions(): void {
    this.setRuns(0);
  }
}
