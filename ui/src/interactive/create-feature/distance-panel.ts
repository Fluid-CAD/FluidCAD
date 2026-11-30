import type { NewVariable, ValueExpr } from '../../api';
import type { ExpressionField } from '../../ui/expression-field';
import { niceDefault } from '../../units/apply-unit-defaults';
import { sceneUnit } from '../../units/scene-unit';
import { OperandRowPanel, type OperandRowSpec } from './operand-row-panel';

/** The distance a new offset opens with, in mm; a document in another unit opens on its nearest round number. */
const DEFAULT_DISTANCE_MM = 1;

/** The distance as the requests carry it, with the declaration a new name commits — or why it can't be sent. */
export type DistanceRead = { distance: ValueExpr; newVariables?: NewVariable[] } | { error: string };

/** What a dialog's Distance row says, and whether it takes zero. */
export type DistanceSpec = {
  /** The row's tooltip: how the distance is measured. */
  title: string;
  /** What the row says under its field: how the side is flipped, and what zero does where it is taken. */
  hint: string;
  /** Zero is a distance the tool makes something of (a copy), not one it refuses. */
  zero?: boolean;
};

/**
 * The panel of an offset dialog (Curves › Offset, Surfaces › Offset): its
 * operand rows one under another ({@link OperandRowPanel}), then a
 * **Distance** field — a length or an expression ({@link valueField}) whose
 * sign picks the side, which the preview shows. The tool says how the
 * distance is measured, and whether zero is a distance it takes.
 */
export abstract class DistancePanel<R extends string> extends OperandRowPanel<R> {
  private readonly distanceField: ExpressionField;
  private readonly takesZero: boolean;

  protected constructor(
    container: HTMLElement,
    opts: { id: string; title: string; editTitle: string; rows: readonly OperandRowSpec<R>[]; distance: DistanceSpec },
  ) {
    super(container, {
      id: opts.id,
      title: opts.title,
      editTitle: opts.editTitle,
      rows: opts.rows,
      bodyHtml: `
        ${OperandRowPanel.slotsHtml(opts.rows)}
        <label class="flex flex-col gap-1.5" title="${opts.distance.title}">
          <span class="text-base-content/70">Distance</span>
          <input data-role="distance" data-unit="length" type="number" step="0.5" value="${DEFAULT_DISTANCE_MM}"
            class="input input-sm input-bordered w-full text-xs" />
          <span data-role="distance-hint" class="text-xs leading-snug text-base-content/50">${opts.distance.hint}</span>
        </label>
      `,
    });
    this.takesZero = opts.distance.zero === true;
    this.distanceField = this.valueField('distance');
  }

  /**
   * The distance — a number, or an expression with the declaration a new
   * name commits — or the message keeping the requests back: an empty or
   * unreadable field, or zero where the tool refuses it.
   */
  readDistance(): DistanceRead {
    const read = this.readSigned(this.distanceField, 'distance', { zero: this.takesZero });
    if ('error' in read) {
      return read;
    }
    const { value, ...declared } = read;
    return { distance: value, ...declared };
  }

  /** Edit mode: the statement's own distance — a number, or the expression as written. */
  seedDistance(distance: ValueExpr): void {
    this.distanceField.setValue(distance);
  }

  /** Create mode: the default distance, in the document's unit. */
  protected override resetOptions(): void {
    this.distanceField.setValue(niceDefault(DEFAULT_DISTANCE_MM, sceneUnit.current));
  }
}
