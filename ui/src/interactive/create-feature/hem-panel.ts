import type { BendRelief, FlangeRelief, HemOptionValues, HemPosition, HemType, ValueExpr } from '../../api';
import { collectNewVariables, type ExpressionField } from '../../ui/expression-field';
import { niceDefault } from '../../units/apply-unit-defaults';
import { sceneUnit } from '../../units/scene-unit';
import { roundToUnitDecimals } from '../../units/units';
import type { ParsedFeatureOf } from '../feature-dialog-registry';
import { FlangeEdgeRow } from './flange-edge-row';
import { DIMENSIONS, WidthGroup } from './width-group';
import { type FlangeDimension, type FlangeDimensions, type FlangePlacementKind } from './flange-placement';
import { OperandRowPanel } from './operand-row-panel';
import {
  ChoiceDropdown, ChoiceTabs, pictogram, readOptionalValue, type OptionalValueRead,
} from './panel-controls';
import { RulesThicknessLine } from './rules-thickness-line';
import { BEND_RELIEF_PICTOGRAMS, type BendDefaults } from './sheet-metal-rules-panel';

/** The one row that takes picks: the edges the hem folds. */
export type HemRow = 'edge';

/** The bend relief the dialog offers: the rules' own, or one of this statement's. */
type ReliefChoice = 'rules' | BendRelief;

/** What the dialog shows of the part's rules: the thickness as stated, what they give a bend, their gap, and the thickness as a number. */
export type HemRulesShown = { thickness: string; bend: BendDefaults; gap: number | null; sheet: number | null };

/** The form's values as the requests carry them — the length null for a roll — or the message keeping them back. */
export type HemRead = (HemOptionValues & { length: ValueExpr | null }) | { error: string };

/** The length a new hem opens with, in mm; a document in another unit opens on its nearest round number. */
const DEFAULT_LENGTH_MM = 8;

/** How far a roll turns when the statement says nothing. */
export const DEFAULT_ROLL = 270;

/** Which of the size fields each type shows. */
export const HEM_FIELDS: Record<HemType, readonly ('length' | 'gap' | 'radius' | 'angle')[]> = {
  closed: ['length', 'gap'],
  open: ['length', 'gap'],
  teardrop: ['length', 'radius', 'gap'],
  rolled: ['radius', 'angle'],
};

/**
 * The four types, each a cross-section of the wall with its border folded
 * back over it at the right: closed, the two layers together; open, a gap
 * between them; teardrop, a rounder curl whose flat comes back down to the
 * wall; rolled, a curl with no flat.
 */
export const HEM_TYPE_PICTOGRAMS: Record<HemType, string> = {
  closed: pictogram('M3 18H17A3.5 3.5 0 0 0 17 11H8V14H17A0.5 0.5 0 0 1 17 15H3Z'),
  open: pictogram('M3 19H16A5.5 5.5 0 0 0 16 8H8V11H16A2.5 2.5 0 0 1 16 16H3Z'),
  teardrop: pictogram('M3 19H15A7 7 0 1 0 10.19 6.91L3.94 12.82L6 15L12.25 9.09A4 4 0 1 1 15 16H3Z'),
  rolled: pictogram('M3 19H13A7 7 0 1 0 6 12H9A4 4 0 1 1 13 16H3Z'),
};

/** Where the plane of the picked edge stands in the Position drawings. */
const EDGE_PLANE = 'M17 1V23';

/** The positions: a hem against the plane of its edge, dashed — the fold's outside in it, or the fold starting at it. */
const POSITION_PICTOGRAMS: Record<HemPosition, string> = {
  inside: pictogram('M3 18H13A4 4 0 0 0 13 10H6V13H13A1 1 0 0 1 13 15H3Z', EDGE_PLANE),
  outside: pictogram('M3 18H17A4 4 0 0 0 17 10H10V13H17A1 1 0 0 1 17 15H3Z', EDGE_PLANE),
};

/**
 * The sheet metal Hem dialog — `hem(length, edges)`, the border of a wall
 * folded back on itself along straight edges. Its rows:
 *
 * - **Edge** ({@link FlangeEdgeRow}), the edges the hem folds;
 * - **Type**, closed, open, teardrop or rolled, each drawn as its section;
 * - the sizes the type takes ({@link HEM_FIELDS}): **Length**, from the
 *   outside of the fold to the end of the hem; **Gap**, between the wall and
 *   the returning flat; **Radius** of a teardrop's or a roll's curl; the
 *   **Angle** a roll turns;
 * - **Flip**, to fold to the other side, and **Position**, whether the fold
 *   keeps inside the part's size or is added beyond the edge;
 * - **Width**, the flange's select of five placements with its fields;
 * - **Mitre**, with several edges;
 * - **Override rules**, a group that opens on this hem's own K-factor and
 *   bend relief; a field left blank shows what the part's rules give;
 * - the thickness as the part's rules state it ({@link RulesThicknessLine}).
 */
export class HemPanel extends OperandRowPanel<never, HemRow> {
  /** The Width select moved off `from`: the service converts the fields so the hem stays where it is; a change follows. */
  onPlacementChange?: (from: FlangePlacementKind) => void;
  /** The link beside the thickness: open the part's Rules dialog. */
  onEditRules?: () => void;

  readonly edge: FlangeEdgeRow;
  private readonly typeTabs: ChoiceTabs<HemType>;
  private readonly positionTabs: ChoiceTabs<HemPosition>;
  private readonly reliefChoice: ChoiceDropdown<ReliefChoice>;
  private readonly lengthField: ExpressionField;
  private readonly gapField: ExpressionField;
  private readonly radiusField: ExpressionField;
  private readonly angleField: ExpressionField;
  private readonly flipToggle: HTMLInputElement;
  private readonly miterToggle: HTMLInputElement;
  private readonly widthGroup: WidthGroup;
  private readonly overrideToggle: HTMLInputElement;
  private readonly kFactorField: ExpressionField;
  private readonly reliefDepthField: ExpressionField;
  private readonly reliefWidthField: ExpressionField;
  private readonly rulesLine: RulesThicknessLine;
  /** The rules on show, for the placeholders a switch of type changes. */
  private rules: HemRulesShown | null = null;
  /** Edit mode: the statement states square ends, which the dialog shows whatever the edges. */
  private statesMiter = false;

  constructor(container: HTMLElement) {
    const field = (role: string, label: string, title: string, attrs: string) => `
          <label data-role="${role}-wrap" class="flex flex-col gap-1.5 flex-1 min-w-0" title="${title}">
            <span class="text-base-content/70">${label}</span>
            <input data-role="${role}" type="number" ${attrs} class="input input-sm input-bordered w-full text-xs" />
          </label>`;
    super(container, {
      id: 'hem',
      title: 'Hem',
      editTitle: 'Edit hem',
      rows: [],
      bodyHtml: `
        <div data-role="edge-slot"></div>
        <div class="flex flex-col gap-1.5">
          <span class="text-base-content/70">Type</span>
          <div data-role="type-tabs" class="join w-full"></div>
        </div>
        <div class="flex items-end gap-2">
          ${field('length', 'Length', 'From the outside of the fold to the end of the hem — hem(length, edge)', `data-unit="length" step="1" min="0" value="${DEFAULT_LENGTH_MM}"`)}
          ${field('radius', 'Radius', 'The inside radius of the curl — .radius(r)', 'data-unit="length" step="0.5" min="0"')}
          ${field('gap', 'Gap', 'The distance between the wall and the returning flat — .gap(g)', 'data-unit="length" step="0.1" min="0"')}
          ${field('angle', 'Angle (°)', 'How far the roll turns, more than 180 and less than 360 — .angle(deg)', `step="10" min="180" max="360" value="${DEFAULT_ROLL}"`)}
        </div>
        <div class="flex items-end gap-2">
          <label class="flex items-center justify-between gap-2 flex-1 min-w-0 h-8 cursor-pointer" title="Fold to the other side of the sheet — .flip()">
            <span class="text-base-content/70">Flip</span>
            <input data-role="flip" type="checkbox" class="toggle toggle-sm toggle-primary" />
          </label>
          <label data-role="miter-wrap" class="hidden items-center justify-between gap-2 flex-1 min-w-0 h-8 cursor-pointer"
            title="Hems meeting at an outside corner are trimmed to meet on its bisector; off, they end square — .miter(false)">
            <span class="text-base-content/70">Mitre</span>
            <input data-role="miter" type="checkbox" class="toggle toggle-sm toggle-primary" checked />
          </label>
        </div>
        <div class="flex flex-col gap-1.5">
          <span class="text-base-content/70">Position</span>
          <div data-role="position-tabs" class="join w-full"></div>
        </div>
        ${WidthGroup.html(WidthGroup.wordsFor('hem'))}
        <div class="collapse collapse-arrow shrink-0 !min-h-0 border border-base-content/10 rounded-md">
          <input data-role="override-toggle" type="checkbox" class="!min-h-0 !p-0 !h-8" />
          <div class="collapse-title !min-h-0 !py-2 !px-3 !pr-8 text-xs text-base-content/60">Override rules</div>
          <div class="collapse-content px-0 pb-0">
            <div class="flex flex-col gap-3 px-3 pb-3">
              ${field('k-factor', 'K-factor', 'Where through the thickness this hem’s bend keeps its length — .kFactor(k). Blank: the rules&#39;', 'step="0.01" min="0" max="1"')}
              <div class="flex flex-col gap-1.5">
                <span class="text-base-content/70">Bend relief</span>
                <div data-role="relief-choice"></div>
              </div>
              <div data-role="relief-size" class="hidden gap-2">
                ${field('relief-depth', 'Relief depth', 'How far the bend relief runs past the fold — .relief(type, { depth }). Blank: the rules&#39;', 'data-unit="length" step="0.5" min="0"')}
                ${field('relief-width', 'Relief width', 'The width of the bend relief — .relief(type, { width }). Blank: the rules&#39;', 'data-unit="length" step="0.5" min="0"')}
              </div>
            </div>
          </div>
        </div>
        ${RulesThicknessLine.html('A hem is as thick as the sheet metal rules of its part say')}
      `,
    });

    this.edge = this.armable('edge', new FlangeEdgeRow(this.role('edge-slot'), {
      label: 'Edge',
      prompt: 'Pick edges of a wall — double-click for its outline',
      notAWall: 'A hem folds back a wall of a sheet metal part — pick an edge of one.',
    }, { keptAsPicks: true }));

    this.typeTabs = new ChoiceTabs<HemType>(this.role('type-tabs'), [
      { key: 'closed', label: 'Closed', pictogram: HEM_TYPE_PICTOGRAMS.closed, title: 'Folded flat over the wall, the rules’ minimal gap from it' },
      { key: 'open', label: 'Open', pictogram: HEM_TYPE_PICTOGRAMS.open, title: 'Folded back a gap from the wall — .type("open")' },
      { key: 'teardrop', label: 'Teardrop', pictogram: HEM_TYPE_PICTOGRAMS.teardrop, title: 'Curled round a radius, its flat brought back down to the wall — .type("teardrop")' },
      { key: 'rolled', label: 'Rolled', pictogram: HEM_TYPE_PICTOGRAMS.rolled, title: 'Curled round a radius, with no flat — .type("rolled")' },
    ], 'closed', { stacked: true });
    this.typeTabs.onChange = () => {
      this.syncType();
      this.onChange?.();
    };

    this.positionTabs = new ChoiceTabs<HemPosition>(this.role('position-tabs'), [
      {
        key: 'inside', label: 'Inside', pictogram: POSITION_PICTOGRAMS.inside,
        title: 'The outside of the fold lies in the plane of the edge: the part keeps its overall size',
      },
      {
        key: 'outside', label: 'Outside', pictogram: POSITION_PICTOGRAMS.outside,
        title: 'The fold starts at the edge, the wall untouched — .position("outside")',
      },
    ], 'inside', { stacked: true });
    this.positionTabs.onChange = () => this.onChange?.();

    this.reliefChoice = new ChoiceDropdown<ReliefChoice>(this.role('relief-choice'), [
      { key: 'rules', label: 'From the rules', title: 'The bend relief the part\'s rules state' },
      { key: 'rectangle', label: 'Rectangle', title: 'A square-ended cut at each end of the fold — .relief("rectangle")', pictogram: BEND_RELIEF_PICTOGRAMS.rectangle },
      { key: 'obround', label: 'Obround', title: 'A round-ended cut at each end of the fold — .relief("obround")', pictogram: BEND_RELIEF_PICTOGRAMS.obround },
      { key: 'tear', label: 'Tear', title: 'A slit with no width at each end of the fold — .relief("tear")', pictogram: BEND_RELIEF_PICTOGRAMS.tear },
    ], 'rules');
    this.reliefChoice.onChange = () => {
      this.syncRelief();
      this.onChange?.();
    };

    this.lengthField = this.valueField('length');
    this.gapField = this.valueField('gap');
    this.radiusField = this.valueField('radius');
    this.angleField = this.valueField('angle');
    this.widthGroup = new WidthGroup({
      field: role => this.valueField(role),
      element: role => this.role(role),
      show: (role, shown) => this.setShown(role, shown),
    });
    this.widthGroup.onChange = (from) => {
      this.onPlacementChange?.(from);
      this.onChange?.();
    };
    this.kFactorField = this.valueField('k-factor');
    this.reliefDepthField = this.valueField('relief-depth');
    this.reliefWidthField = this.valueField('relief-width');
    this.flipToggle = this.role('flip');
    this.flipToggle.addEventListener('change', () => this.onChange?.());
    this.miterToggle = this.role('miter');
    this.miterToggle.addEventListener('change', () => this.onChange?.());
    this.overrideToggle = this.role('override-toggle');

    this.rulesLine = new RulesThicknessLine(this.body);
    this.rulesLine.onEditRules = () => this.onEditRules?.();
  }

  get type(): HemType {
    return this.typeTabs.value;
  }

  get placement(): FlangePlacementKind {
    return this.widthGroup.kind;
  }

  /** Programmatic placement choice (a handle on the model that the placement on show cannot follow); no change event fires. */
  setPlacement(kind: FlangePlacementKind): void {
    this.widthGroup.set(kind);
  }

  /** Write the placement's fields; a dimension left out keeps what its field holds. No change event fires. */
  setDimensions(dimensions: FlangeDimensions): void {
    this.widthGroup.setDimensions(dimensions);
  }

  /**
   * What the dialog shows of the part's rules: the thickness they state
   * and, in the blank fields, what they give this hem — the gap of a closed
   * hem and a teardrop is the rules' minimal gap, an open hem's the
   * thickness; a teardrop curls round the rules' bend radius. Null: the
   * part states none.
   */
  setRules(rules: HemRulesShown | null): void {
    this.rules = rules;
    this.rulesLine.show(rules?.thickness ?? null);
    this.syncPlaceholders();
  }

  /** Mitre is for hems over several edges, or a statement that states square ends. */
  setCornersShown(several: boolean): void {
    this.setShown('miter-wrap', several || this.statesMiter);
  }

  /**
   * The form's values, or the message of the first field that keeps them
   * back. The fields the type does not show write nothing; a blank gap,
   * teardrop radius, K-factor or relief size writes nothing either, and so
   * does a roll's angle of 270. A roll needs its radius, every other type
   * its length.
   */
  read(): HemRead {
    let error: string | null = null;
    const taken: Exclude<OptionalValueRead, { error: string }>[] = [];
    const take = (field: ExpressionField, label: string, range: Parameters<typeof readOptionalValue>[2], needed = false): ValueExpr | null => {
      const read = readOptionalValue(field, label, range);
      if ('error' in read) {
        error ??= read.error;
        return null;
      }
      if (read.value === null && needed) {
        error ??= `Enter the ${label}.`;
      }
      taken.push(read);
      return read.value;
    };
    const dimension = (name: FlangeDimension): ValueExpr =>
      take(this.widthGroup.fields[name], DIMENSIONS[name].label, DIMENSIONS[name].range, true) ?? 0;
    const type = this.type;
    const shows = (name: (typeof HEM_FIELDS)[HemType][number]) => HEM_FIELDS[type].includes(name);
    const positive = { min: 0, exclusive: true };
    const length = shows('length') ? take(this.lengthField, 'length', positive, true) : null;
    const radius = shows('radius') ? take(this.radiusField, 'radius', positive, type === 'rolled') : null;
    const gap = shows('gap') ? take(this.gapField, 'gap', positive) : null;
    let angle = shows('angle') ? take(this.angleField, 'angle', { min: 180 }) : null;
    if (typeof angle === 'number' && !(angle > 180 && angle < 360)) {
      error ??= 'The angle must be more than 180 and less than 360.';
    }
    if (angle === DEFAULT_ROLL) {
      angle = null;
    }
    const several = this.isShown('miter-wrap');
    const values: HemOptionValues & { length: ValueExpr | null } = {
      length,
      type,
      gap,
      radius,
      angle,
      flip: this.flipToggle.checked,
      position: this.positionTabs.value,
      kFactor: take(this.kFactorField, 'K-factor', { min: 0, max: 1 }),
      placement: this.widthGroup.read(dimension),
      relief: this.readRelief(take),
      miter: several ? this.miterToggle.checked : true,
    };
    if (error !== null) {
      return { error };
    }
    const newVariables = collectNewVariables(taken);
    return { ...values, ...(newVariables ? { newVariables } : {}) };
  }

  /** Edit mode: every option as the statement writes it; the group of overrides opens when it holds one. */
  seedOptions(parsed: ParsedFeatureOf<'hem'>): void {
    this.typeTabs.setValue(parsed.type);
    this.lengthField.setValue(parsed.lengthText ?? niceDefault(DEFAULT_LENGTH_MM, sceneUnit.current));
    this.gapField.setValue(parsed.gapText ?? '');
    this.radiusField.setValue(parsed.radiusText ?? '');
    this.angleField.setValue(parsed.angleText ?? DEFAULT_ROLL);
    this.flipToggle.checked = parsed.flip;
    this.positionTabs.setValue(parsed.position);
    this.widthGroup.seed(parsed.placement);
    this.kFactorField.setValue(parsed.kFactorText ?? '');
    this.reliefChoice.setValue(parsed.relief?.type ?? 'rules');
    this.reliefDepthField.setValue(parsed.relief?.depthText ?? '');
    this.reliefWidthField.setValue(parsed.relief?.widthText ?? '');
    this.miterToggle.checked = parsed.miter;
    this.statesMiter = !parsed.miter;
    this.overrideToggle.checked = parsed.kFactorText !== null || parsed.relief !== null;
    this.syncType();
    this.syncRelief();
    this.setCornersShown(false);
  }

  /** Create mode: a closed hem of the default length over the whole edge, inside, every rule followed. */
  protected override resetOptions(): void {
    this.typeTabs.reset();
    this.lengthField.setValue(niceDefault(DEFAULT_LENGTH_MM, sceneUnit.current));
    this.angleField.setValue(DEFAULT_ROLL);
    this.flipToggle.checked = false;
    this.positionTabs.reset();
    this.widthGroup.reset();
    this.reliefChoice.reset();
    this.miterToggle.checked = true;
    this.statesMiter = false;
    this.setShown('miter-wrap', false);
    for (const blank of [
      this.gapField, this.radiusField, this.kFactorField, this.reliefDepthField, this.reliefWidthField,
    ]) {
      blank.setValue('');
    }
    this.overrideToggle.checked = false;
    this.syncType();
    this.syncRelief();
  }

  /**
   * The fields of the type on show, and their placeholders. A roll needs a
   * radius: switched to with the field blank, it takes the rules' bend
   * radius, so the preview shows at once.
   */
  private syncType(): void {
    const shown = HEM_FIELDS[this.type];
    for (const name of ['length', 'gap', 'radius', 'angle'] as const) {
      this.setShown(`${name}-wrap`, shown.includes(name));
    }
    if (this.type === 'rolled' && this.role<HTMLInputElement>('radius').value.trim() === '' && typeof this.rules?.bend.radius === 'number') {
      this.radiusField.setValue(roundToUnitDecimals(this.rules.bend.radius, sceneUnit.current));
    }
    this.syncPlaceholders();
  }

  /** The blank fields show what the rules give the type on show. */
  private syncPlaceholders(): void {
    const unit = sceneUnit.current;
    const rules = this.rules;
    const shown = (value: number | null | undefined, otherwise = 'rules') =>
      typeof value === 'number' ? String(roundToUnitDecimals(value, unit)) : otherwise;
    this.role<HTMLInputElement>('gap').placeholder = shown(this.type === 'open' ? rules?.sheet : rules?.gap);
    this.role<HTMLInputElement>('radius').placeholder = this.type === 'rolled' ? 'required' : shown(rules?.bend.radius);
    this.role<HTMLInputElement>('relief-depth').placeholder = shown(rules?.bend.reliefDepth);
    this.role<HTMLInputElement>('relief-width').placeholder = shown(rules?.bend.reliefWidth);
    this.role<HTMLInputElement>('k-factor').placeholder = rules ? String(rules.bend.kFactor) : 'rules';
  }


  /** This statement's own relief: none for the rules', a tear without sizes, else the type with the sizes given. */
  private readRelief(take: (field: ExpressionField, label: string, range: { min: number; exclusive?: boolean }) => ValueExpr | null): FlangeRelief | null {
    const type = this.reliefChoice.value;
    if (type === 'rules') {
      return null;
    }
    if (type === 'tear') {
      return { type };
    }
    return {
      type,
      depth: take(this.reliefDepthField, 'relief depth', { min: 0 }),
      width: take(this.reliefWidthField, 'relief width', { min: 0, exclusive: true }),
    };
  }


  /** A relief of this statement's own has sizes to give, unless it is a tear. */
  private syncRelief(): void {
    this.setShown('relief-size', this.reliefChoice.value === 'rectangle' || this.reliefChoice.value === 'obround');
  }

  /** Whether a block of the body is on show. */
  private isShown(role: string): boolean {
    return !this.role(role).classList.contains('hidden');
  }

  /** Show or hide a flex block of the body. */
  private setShown(role: string, shown: boolean): void {
    const block = this.role(role);
    // `.flex` outranks `.hidden` in the stylesheet — toggle both.
    block.classList.toggle('hidden', !shown);
    block.classList.toggle('flex', shown);
  }
}
