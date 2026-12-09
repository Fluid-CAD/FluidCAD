import { ChoiceTabs, pictogram, readOptionalValue } from './panel-controls';
import { FeaturePanel } from './feature-panel';
import type { BendRelief, CornerRelief, NewVariable, SheetMetalRulesValues, ValueExpr } from '../../api';
import { ExpressionField, collectNewVariables } from '../../ui/expression-field';
import { VariableInfo } from '../../ui/expression-core';
import { iconUrl } from '../../ui/icon-url';
import { sceneUnit } from '../../units/scene-unit';
import { convertLength, roundToUnitDecimals } from '../../units/units';

/** What the dialog holds, ready to send, or the message to show when a field is invalid. */
export type SheetMetalRulesRead =
  | (SheetMetalRulesValues & { newVariables?: NewVariable[] })
  | { error: string };

/** The engine's default K-factor and, in millimetres, its default minimal gap. */
const DEFAULT_K_FACTOR = 0.45;
export const DEFAULT_GAP_MM = 0.1;

/** What a bend is built with where nothing overrides it; null where the value it follows is not a number. */
export type BendDefaults = { radius: number | null; kFactor: number; reliefDepth: number | null; reliefWidth: number | null };

/**
 * What the engine uses for a bend where the rules leave a value out, from
 * the thickness and the bend radius in force (left out: the thickness's
 * own): the radius follows the thickness, the relief's depth half the
 * radius, its width the thickness. A null is a value that is no number yet.
 */
export function bendDefaults(thickness: number | null, radius: number | null = thickness): BendDefaults {
  return {
    radius: thickness,
    kFactor: DEFAULT_K_FACTOR,
    reliefDepth: radius !== null ? radius / 2 : null,
    reliefWidth: thickness,
  };
}

/** The bend reliefs: the edge of a wall with a narrower flange leaving it, seen flat, and the cut at each end of the bend. */
export const BEND_RELIEF_PICTOGRAMS: Record<BendRelief, string> = {
  rectangle: pictogram('M2 10H6.5V17H9V4H15V17H17.5V10H22'),
  obround: pictogram('M2 10H6.5V15.75A1.25 1.25 0 0 0 9 15.75V4H15V15.75A1.25 1.25 0 0 0 17.5 15.75V10H22'),
  tear: pictogram('M2 10H8V4H16V10H22M8 10V17M16 10V17'),
};

/** The corner reliefs: two flanges leaving the corner of a wall, seen flat, and the cut where their bends meet. */
export const CORNER_RELIEF_PICTOGRAMS: Record<CornerRelief, string> = {
  square: pictogram('M3 3H13V8H10.5V13.5H16V11H21V21'),
  round: pictogram('M3 3H13V8A3.6 3.6 0 1 0 16 11H21V21'),
  closed: pictogram('M3 3H13V11H21V21'),
};

/**
 * The sheet metal Rules dialog: the thickness, and the rules every sheet
 * metal tool of the part follows — bend radius, K-factor, bend relief with
 * its two sizes, corner relief and minimal gap. Only the thickness must be
 * given: a field left blank shows the engine's default as its placeholder
 * and writes nothing, so the statement stays as short as what was decided.
 * Pure DOM and form state; the service owns the apply call.
 */
export class SheetMetalRulesPanel extends FeaturePanel {
  private thicknessField: ExpressionField;
  private radiusField: ExpressionField;
  private kFactorField: ExpressionField;
  private reliefDepthField: ExpressionField;
  private reliefWidthField: ExpressionField;
  private gapField: ExpressionField;
  private reliefTabs: ChoiceTabs<BendRelief>;
  private cornerTabs: ChoiceTabs<CornerRelief>;

  constructor(container: HTMLElement) {
    super(container, {
      id: 'fluidcad-sheet-metal-rules-panel',
      title: 'Sheet Metal Rules',
      icon: iconUrl('sheet-metal-rules'),
      bodyHtml: `
        <label class="flex flex-col gap-1.5" title="The thickness of the sheet — sheetMetal(thickness)">
          <span class="text-base-content/70">Thickness</span>
          <input data-role="thickness" type="number" step="0.5" min="0"
            class="input input-sm input-bordered w-full text-xs" />
        </label>
        <div class="grid grid-cols-2 gap-2">
          <label class="flex flex-col gap-1.5"
            title="The inside radius of every bend — .radius(r). Blank: equal to the thickness">
            <span class="text-base-content/70">Bend radius</span>
            <input data-role="radius" type="number" step="0.5" min="0"
              class="input input-sm input-bordered w-full text-xs" />
          </label>
          <label class="flex flex-col gap-1.5"
            title="Where through the thickness a bend keeps its length: 0 is the inside face, 1 the outside — .kFactor(k)">
            <span class="text-base-content/70">K-factor</span>
            <input data-role="k-factor" type="number" step="0.01" min="0" max="1"
              class="input input-sm input-bordered w-full text-xs" />
          </label>
        </div>
        <div class="flex flex-col gap-1.5">
          <span class="text-base-content/70">Bend relief</span>
          <div data-role="relief-tabs" class="join w-full"></div>
        </div>
        <div class="grid grid-cols-2 gap-2">
          <label class="flex flex-col gap-1.5"
            title="How far a bend relief runs past the bend — .reliefSize({ depth }). Blank: half the bend radius">
            <span class="text-base-content/70">Relief depth</span>
            <input data-role="relief-depth" type="number" step="0.5" min="0"
              class="input input-sm input-bordered w-full text-xs" />
          </label>
          <label class="flex flex-col gap-1.5"
            title="The width of a bend relief — .reliefSize({ width }). Blank: equal to the thickness">
            <span class="text-base-content/70">Relief width</span>
            <input data-role="relief-width" type="number" step="0.5" min="0"
              class="input input-sm input-bordered w-full text-xs" />
          </label>
        </div>
        <div class="flex flex-col gap-1.5">
          <span class="text-base-content/70">Corner relief</span>
          <div data-role="corner-tabs" class="join w-full"></div>
        </div>
        <label class="flex flex-col gap-1.5"
          title="The gap kept between walls that would touch: at mitred corners and rips — .gap(g)">
          <span class="text-base-content/70">Minimal gap</span>
          <input data-role="gap" type="number" step="0.05" min="0"
            class="input input-sm input-bordered w-full text-xs" />
        </label>
      `,
    });

    this.reliefTabs = new ChoiceTabs<BendRelief>(
      this.role('relief-tabs'),
      [
        { key: 'rectangle', label: 'Rectangle', title: 'A square-ended cut at each end of a bend', pictogram: BEND_RELIEF_PICTOGRAMS.rectangle },
        { key: 'obround', label: 'Obround', title: 'A round-ended cut at each end of a bend — .relief(\'obround\')', pictogram: BEND_RELIEF_PICTOGRAMS.obround },
        { key: 'tear', label: 'Tear', title: 'A slit with no width at each end of a bend — .relief(\'tear\')', pictogram: BEND_RELIEF_PICTOGRAMS.tear },
      ],
      'rectangle',
      { stacked: true },
    );
    this.reliefTabs.onChange = () => this.handleChange();

    this.cornerTabs = new ChoiceTabs<CornerRelief>(
      this.role('corner-tabs'),
      [
        { key: 'square', label: 'Square', title: 'A square cut where bends meet at a corner', pictogram: CORNER_RELIEF_PICTOGRAMS.square },
        { key: 'round', label: 'Round', title: 'A round cut where bends meet at a corner — .cornerRelief(\'round\')', pictogram: CORNER_RELIEF_PICTOGRAMS.round },
        { key: 'closed', label: 'Closed', title: 'The walls brought together, the minimal gap apart — .cornerRelief(\'closed\')', pictogram: CORNER_RELIEF_PICTOGRAMS.closed },
      ],
      'square',
      { stacked: true },
    );
    this.cornerTabs.onChange = () => this.handleChange();

    this.thicknessField = this.enhance('thickness');
    this.radiusField = this.enhance('radius');
    this.kFactorField = this.enhance('k-factor');
    this.reliefDepthField = this.enhance('relief-depth');
    this.reliefWidthField = this.enhance('relief-width');
    this.gapField = this.enhance('gap');
    for (const role of ['thickness', 'radius']) {
      this.role<HTMLInputElement>(role).addEventListener('input', () => this.syncPlaceholders());
    }
  }

  /** The variables every field's dropdown offers. */
  setScopeVariables(variables: VariableInfo[]): void {
    for (const field of this.allFields()) {
      field.setVariables(variables);
    }
  }

  /** Open for a new statement: every field blank, the thickness waiting for its value. */
  show(): void {
    this.shell.setTitle(null);
    this.fill(null);
    this.open();
  }

  /** Open over an existing statement, its values in the fields; what it leaves out stays blank. */
  showEdit(values: SheetMetalRulesValues): void {
    this.shell.setTitle('Edit Sheet Metal Rules');
    this.fill(values);
    this.open();
  }

  values(): SheetMetalRulesRead {
    const thickness = readOptionalValue(this.thicknessField, 'thickness', { min: 0, exclusive: true });
    if ('error' in thickness) {
      return thickness;
    }
    if (thickness.value === null) {
      return { error: 'Enter the thickness of the sheet.' };
    }
    const reads = [
      readOptionalValue(this.radiusField, 'bend radius', { min: 0, exclusive: true }),
      readOptionalValue(this.kFactorField, 'K-factor', { min: 0, max: 1 }),
      readOptionalValue(this.reliefDepthField, 'relief depth', { min: 0 }),
      readOptionalValue(this.reliefWidthField, 'relief width', { min: 0, exclusive: true }),
      readOptionalValue(this.gapField, 'minimal gap', { min: 0, exclusive: true }),
    ];
    for (const read of reads) {
      if ('error' in read) {
        return read;
      }
    }
    const ok = reads as { value: ValueExpr | null; newVariable?: NewVariable }[];
    return {
      thickness: thickness.value,
      radius: ok[0].value,
      kFactor: ok[1].value,
      relief: this.reliefTabs.value,
      reliefDepth: ok[2].value,
      reliefWidth: ok[3].value,
      cornerRelief: this.cornerTabs.value,
      gap: ok[4].value,
      newVariables: collectNewVariables([thickness, ...ok]),
    };
  }

  private open(): void {
    this.shell.setPreview(null);
    this.shell.setMessage(null);
    this.syncPlaceholders();
    this.shell.show();
    this.role<HTMLInputElement>('thickness').focus();
  }

  private fill(values: SheetMetalRulesValues | null): void {
    const set = (field: ExpressionField, value: ValueExpr | null | undefined) => field.setValue(value ?? '');
    set(this.thicknessField, values?.thickness);
    set(this.radiusField, values?.radius);
    set(this.kFactorField, values?.kFactor);
    set(this.reliefDepthField, values?.reliefDepth);
    set(this.reliefWidthField, values?.reliefWidth);
    set(this.gapField, values?.gap);
    this.reliefTabs.setValue(values?.relief ?? 'rectangle');
    this.cornerTabs.setValue(values?.cornerRelief ?? 'square');
  }

  private handleChange(): void {
    this.onChange?.();
  }

  /**
   * Each blank field shows what the engine will use: the number when the
   * fields it follows hold numbers, else the rule in words.
   */
  private syncPlaceholders(): void {
    const unit = sceneUnit.current;
    const numberOf = (field: ExpressionField): number | null => {
      const read = field.read();
      return !('error' in read) && typeof read.value === 'number' ? read.value : null;
    };
    const show = (value: number): string => String(roundToUnitDecimals(value, unit));
    const thickness = numberOf(this.thicknessField);
    const radiusRead = this.radiusField.read();
    const radiusBlank = 'error' in radiusRead && radiusRead.error === 'empty';
    const radius = radiusBlank ? thickness : numberOf(this.radiusField);
    const placeholder = (role: string, text: string) => {
      this.role<HTMLInputElement>(role).placeholder = text;
    };
    const defaults = bendDefaults(thickness, radius);
    placeholder('thickness', 'required');
    placeholder('radius', defaults.radius !== null ? show(defaults.radius) : 'thickness');
    placeholder('k-factor', String(defaults.kFactor));
    placeholder('relief-depth', defaults.reliefDepth !== null ? show(defaults.reliefDepth) : 'radius / 2');
    placeholder('relief-width', defaults.reliefWidth !== null ? show(defaults.reliefWidth) : 'thickness');
    placeholder('gap', show(convertLength(DEFAULT_GAP_MM, 'mm', unit)));
  }

  private allFields(): ExpressionField[] {
    return [
      this.thicknessField, this.radiusField, this.kFactorField,
      this.reliefDepthField, this.reliefWidthField, this.gapField,
    ];
  }
}
