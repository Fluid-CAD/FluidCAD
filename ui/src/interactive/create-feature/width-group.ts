import type { FlangePlacement, ValueExpr } from '../../api';
import type { ParsedFeatureOf } from '../feature-dialog-registry';
import type { ExpressionField } from '../../ui/expression-field';
import { sceneUnit } from '../../units/scene-unit';
import { roundToUnitDecimals } from '../../units/units';
import { PLACEMENT_DIMENSIONS, type FlangeDimension, type FlangeDimensions, type FlangePlacementKind } from './flange-placement';
import { DIRECTION_GROUP_CLASSES } from './panel-controls';

/** The placements in the order the Width select lists them. */
export const PLACEMENTS: readonly { kind: FlangePlacementKind; label: string }[] = [
  { kind: 'full', label: 'Full' },
  { kind: 'centred', label: 'Centred' },
  { kind: 'start', label: 'From start' },
  { kind: 'end', label: 'From end' },
  { kind: 'both', label: 'From both ends' },
];

/** How a message names each dimension of a placement, and the range a plain number in its field must keep. */
export const DIMENSIONS: Record<FlangeDimension, { label: string; range: { min: number; exclusive?: boolean } }> = {
  width: { label: 'width', range: { min: 0, exclusive: true } },
  start: { label: 'distance from the start', range: { min: 0 } },
  end: { label: 'distance from the end', range: { min: 0 } },
};

/** The group's tooltips: the select's, and each field's before the chain it writes. */
export type WidthGroupWords = { group: string; width: string; start: string; end: string };

/** What the group reads and shows of the dialog it sits in: a field, an element and a block by role. */
export type WidthGroupHost = {
  field(role: string): ExpressionField;
  element<T extends HTMLElement>(role: string): T;
  show(role: string, shown: boolean): void;
};

/** A placement as a statement states it, read back by the server. */
type ParsedPlacement = ParsedFeatureOf<'flange'>['placement'];

/**
 * The Width group of the dialogs that grow sheet from an edge — flange,
 * hem, contour flange along edges: a select of how much of the edge the
 * statement takes and where along it ({@link PLACEMENTS}), and the fields
 * that placement asks for (Width, From start, From end) shown under it
 * ({@link PLACEMENT_DIMENSIONS}). The markup is {@link html}; the dialog
 * builds the group over it once its body is in place.
 */
export class WidthGroup {
  /** A change of the select: the placement it stood on before. */
  onChange?: (from: FlangePlacementKind) => void;
  readonly fields: Readonly<Record<FlangeDimension, ExpressionField>>;
  private readonly select: HTMLSelectElement;
  /** The placement the select stood on before its last change. */
  private shown: FlangePlacementKind = 'full';

  /** The words a tool's group says it with, the tool named: "How wide the hem is along the edge". */
  static wordsFor(noun: string): WidthGroupWords {
    return {
      group: `How much of the edge the ${noun} takes, and where along it`,
      width: `How wide the ${noun} is along the edge`,
      start: `The distance from the start of the edge to the ${noun}`,
      end: `The distance from the ${noun} to the end of the edge`,
    };
  }

  /**
   * The group's markup. With `role`, the group is one block of that role,
   * hidden until the dialog shows it (a contour flange's, along edges only).
   */
  static html(words: WidthGroupWords, opts: { role?: string } = {}): string {
    const field = (role: FlangeDimension, label: string, title: string) => `
          <label data-role="${role}-wrap" class="flex flex-col gap-1.5 flex-1 min-w-0" title="${title}">
            <span class="text-base-content/70">${label}</span>
            <input data-role="${role}" type="number" data-unit="length" step="1" min="0" class="input input-sm input-bordered w-full text-xs" />
          </label>`;
    const block = opts.role
      ? `data-role="${opts.role}" class="hidden flex-col gap-2 ${DIRECTION_GROUP_CLASSES.join(' ')}"`
      : `class="flex flex-col gap-2 ${DIRECTION_GROUP_CLASSES.join(' ')}"`;
    return `
        <div ${block}>
          <label class="flex flex-col gap-1.5" title="${words.group}">
            <span class="text-base-content/70">Width</span>
            <select data-role="placement" class="select select-sm select-bordered w-full text-xs">
              ${PLACEMENTS.map(({ kind, label }) => `<option value="${kind}">${label}</option>`).join('')}
            </select>
          </label>
          <div data-role="dimension-rows" class="hidden gap-2">
            ${field('width', 'Width', `${words.width} — .width(w)`)}
            ${field('start', 'From start', `${words.start} — .offset(o), .inset(a, b)`)}
            ${field('end', 'From end', `${words.end} — .offset(o, &quot;end&quot;), .inset(a, b)`)}
          </div>
        </div>`;
  }

  constructor(private readonly host: WidthGroupHost) {
    this.fields = { width: host.field('width'), start: host.field('start'), end: host.field('end') };
    this.select = host.element<HTMLSelectElement>('placement');
    this.select.addEventListener('change', () => {
      const from = this.shown;
      this.sync();
      this.onChange?.(from);
    });
  }

  /** The placement on show. */
  get kind(): FlangePlacementKind {
    return this.select.value as FlangePlacementKind;
  }

  /** Programmatic placement choice; no change event fires. */
  set(kind: FlangePlacementKind): void {
    this.select.value = kind;
    this.sync();
  }

  /** Write the placement's fields; a dimension left out keeps what its field holds. No change event fires. */
  setDimensions(dimensions: FlangeDimensions): void {
    const unit = sceneUnit.current;
    for (const dimension of Object.keys(dimensions) as FlangeDimension[]) {
      this.fields[dimension].setValue(roundToUnitDecimals(dimensions[dimension], unit));
    }
  }

  /** The placement a statement states, and its fields as written. */
  seed(placement: ParsedPlacement): void {
    this.select.value = placement.kind;
    this.fields.width.setValue('widthText' in placement ? placement.widthText : '');
    this.fields.start.setValue(
      placement.kind === 'both' ? placement.startText : placement.kind === 'start' ? placement.offsetText : '');
    this.fields.end.setValue(
      placement.kind === 'both' ? placement.endText : placement.kind === 'end' ? placement.offsetText : '');
    this.sync();
  }

  /** Create mode: the whole edge, the fields blank. */
  reset(): void {
    this.select.value = 'full';
    for (const field of Object.values(this.fields)) {
      field.setValue('');
    }
    this.sync();
  }

  /** The placement on show as the requests carry it, each of its fields read by `dimension`. */
  read(dimension: (name: FlangeDimension) => ValueExpr): FlangePlacement {
    const kind = this.kind;
    switch (kind) {
      case 'full':
        return { kind };
      case 'centred':
        return { kind, width: dimension('width') };
      case 'both':
        return { kind, start: dimension('start'), end: dimension('end') };
      default:
        return { kind, width: dimension('width'), offset: dimension(kind) };
    }
  }

  /** The fields of the placement on show. */
  private sync(): void {
    this.shown = this.kind;
    const shown = PLACEMENT_DIMENSIONS[this.shown];
    for (const dimension of Object.keys(this.fields) as FlangeDimension[]) {
      this.host.show(`${dimension}-wrap`, shown.includes(dimension));
    }
    this.host.show('dimension-rows', shown.length > 0);
  }
}
