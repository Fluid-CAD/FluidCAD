import type { BendAlign, BendKeep, BendOptionValues, ValueExpr } from '../../api';
import { collectNewVariables, type ExpressionField } from '../../ui/expression-field';
import { roundToUnitDecimals } from '../../units/units';
import { sceneUnit } from '../../units/scene-unit';
import type { ParsedFeatureOf } from '../feature-dialog-registry';
import { DEFAULT_ANGLE, type FlangeRulesShown } from './flange-panel';
import { OperandRowPanel, type OperandRowSpec } from './operand-row-panel';
import { ChoiceTabs, readOptionalValue, type OptionalValueRead } from './panel-controls';
import { RulesThicknessLine } from './rules-thickness-line';

/** The one operand row: the lines the wall folds along. */
export type BendRow = 'lines';

/** The form's values as the requests carry them, or the message keeping them back. */
export type BendRead = BendOptionValues | { error: string };

/** What an Apply with the lines row empty is told. */
export const EMPTY_LINES = 'Pick the line to bend along: a line drawn on a wall, or a straight edge lying on one.';

const ROWS: readonly OperandRowSpec<BendRow>[] = [
  {
    row: 'lines',
    kind: 'curve',
    label: 'Lines',
    prompt: 'Pick a line drawn on a wall, or a straight edge lying on one',
    empty: EMPTY_LINES,
    // A click on a sketch's wire is the line drawn there, never the whole sketch.
    sketchEdges: true,
    // An edit's lines read as a create's: `Line · roots`, one chip each.
    keptAsPicks: true,
  },
];

/**
 * The sheet metal Bend dialog's panel — `bend(lines)`, a flat wall folded
 * along each line drawn on it. Its rows:
 *
 * - **Lines**, the operand row ({@link OperandRowPanel}): a line of a sketch
 *   drawn on a wall's face, taken on its own; a curve lying on the wall;
 *   a straight edge;
 * - **Angle** and **Flip**: how far the moving side turns, and whether it
 *   turns away from the face the line is drawn on instead of toward it;
 * - **Fixed side**: the side with more material stays (Larger), or the
 *   other one — the arrow on the model shows which, and a click on it
 *   swaps them ({@link toggleKeep});
 * - **Alignment**: the bend's strip centred on the line, starting at it
 *   or ending at it;
 * - **Override rules**, a group that opens on this bend's own radius and
 *   K-factor; a field left blank shows what the part's rules give and
 *   writes nothing;
 * - the thickness as the part's rules state it, with a link to the Rules
 *   dialog ({@link RulesThicknessLine}).
 */
export class BendPanel extends OperandRowPanel<BendRow> {
  /** The link beside the thickness: open the part's Rules dialog. */
  onEditRules?: () => void;

  private readonly angleField: ExpressionField;
  private readonly flipToggle: HTMLInputElement;
  private readonly keepTabs: ChoiceTabs<BendKeep>;
  private readonly alignTabs: ChoiceTabs<BendAlign>;
  private readonly overrideToggle: HTMLInputElement;
  private readonly radiusField: ExpressionField;
  private readonly kFactorField: ExpressionField;
  private readonly rulesLine: RulesThicknessLine;

  constructor(container: HTMLElement) {
    const field = (role: string, label: string, title: string, attrs: string) => `
          <label data-role="${role}-wrap" class="flex flex-col gap-1.5 flex-1 min-w-0" title="${title}">
            <span class="text-base-content/70">${label}</span>
            <input data-role="${role}" type="number" ${attrs} class="input input-sm input-bordered w-full text-xs" />
          </label>`;
    super(container, {
      id: 'bend',
      title: 'Bend',
      editTitle: 'Edit bend',
      rows: ROWS,
      bodyHtml: `
        ${OperandRowPanel.slotsHtml(ROWS)}
        <div class="flex items-end gap-2">
          ${field('angle', 'Angle (°)', 'How far the moving side turns, more than 0 and less than 180 — .angle(deg)', `step="5" min="0" max="180" value="${DEFAULT_ANGLE}"`)}
          <label class="flex items-center justify-between gap-2 flex-1 min-w-0 h-8 cursor-pointer"
            title="Turn away from the face the line is drawn on instead of toward it — .flip()">
            <span class="text-base-content/70">Flip</span>
            <input data-role="flip" type="checkbox" class="toggle toggle-sm toggle-primary" />
          </label>
        </div>
        <div class="flex flex-col gap-1.5">
          <span class="text-base-content/70">Fixed side</span>
          <div data-role="keep-tabs" class="join w-full"></div>
          <span class="text-xs leading-snug text-base-content/50">The arrow on the model points to the side that stays: click it to swap.</span>
        </div>
        <div class="flex flex-col gap-1.5">
          <span class="text-base-content/70">Alignment</span>
          <div data-role="align-tabs" class="join w-full"></div>
        </div>
        <div class="collapse collapse-arrow shrink-0 !min-h-0 border border-base-content/10 rounded-md">
          <input data-role="override-toggle" type="checkbox" class="!min-h-0 !p-0 !h-8" />
          <div class="collapse-title !min-h-0 !py-2 !px-3 !pr-8 text-xs text-base-content/60">Override rules</div>
          <div class="collapse-content px-0 pb-0">
            <div class="flex gap-2 px-3 pb-3">
              ${field('radius', 'Bend radius', 'The inside radius of this bend — .radius(r). Blank: the rules&#39;', 'data-unit="length" step="0.5" min="0"')}
              ${field('k-factor', 'K-factor', 'Where through the thickness this bend keeps its length — .kFactor(k). Blank: the rules&#39;', 'step="0.01" min="0" max="1"')}
            </div>
          </div>
        </div>
        ${RulesThicknessLine.html('A bend is as thick as the sheet metal rules of its part say')}
      `,
    });

    this.angleField = this.valueField('angle');
    this.radiusField = this.valueField('radius');
    this.kFactorField = this.valueField('k-factor');
    this.flipToggle = this.role('flip');
    this.flipToggle.addEventListener('change', () => this.onChange?.());
    this.overrideToggle = this.role('override-toggle');

    this.keepTabs = new ChoiceTabs<BendKeep>(this.role('keep-tabs'), [
      { key: 'larger', label: 'Larger', title: 'The side with more material stays where it is; the other turns' },
      { key: 'other', label: 'Other', title: 'The side Larger would move stays where it is, and the other turns — .keep("other")' },
    ], 'larger');
    this.keepTabs.onChange = () => this.onChange?.();

    this.alignTabs = new ChoiceTabs<BendAlign>(this.role('align-tabs'), [
      { key: 'center', label: 'Center', title: 'The bend is centred on the line, half of it to each side' },
      { key: 'start', label: 'Start', title: 'The bend starts at the line and lies on the side that moves — .align("start")' },
      { key: 'end', label: 'End', title: 'The bend ends at the line and lies on the side that stays — .align("end")' },
    ], 'center');
    this.alignTabs.onChange = () => this.onChange?.();

    this.rulesLine = new RulesThicknessLine(this.body);
    this.rulesLine.onEditRules = () => this.onEditRules?.();
  }

  /** The side that stays. */
  get keep(): BendKeep {
    return this.keepTabs.value;
  }

  /** Where the bend sits on its line. */
  get align(): BendAlign {
    return this.alignTabs.value;
  }

  /** Keep the other side: the arrow on the model was clicked. A change of the panel's, as a click on the tabs is. */
  toggleKeep(): void {
    this.keepTabs.setValue(this.keep === 'larger' ? 'other' : 'larger');
    this.onChange?.();
  }

  /**
   * What the dialog shows of the part's rules: the thickness they state
   * (`thickness`: empty where they state no readable number) and, in the
   * blank fields that override them, what they give this bend. Null: the
   * part states none.
   */
  setRules(rules: FlangeRulesShown | null): void {
    this.rulesLine.show(rules?.thickness ?? null);
    const radius = rules?.bend.radius;
    this.role<HTMLInputElement>('radius').placeholder = typeof radius === 'number'
      ? String(roundToUnitDecimals(radius, sceneUnit.current))
      : 'rules';
    this.role<HTMLInputElement>('k-factor').placeholder = rules ? String(rules.bend.kFactor) : 'rules';
  }

  /**
   * The form's values, or the message of the first field that keeps them
   * back. A blank angle writes no `.angle()` (90), a blank radius or
   * K-factor follows the rules.
   */
  read(): BendRead {
    let error: string | null = null;
    const taken: Exclude<OptionalValueRead, { error: string }>[] = [];
    const take = (field: ExpressionField, label: string, range: Parameters<typeof readOptionalValue>[2]): ValueExpr | null => {
      const read = readOptionalValue(field, label, range);
      if ('error' in read) {
        error ??= read.error;
        return null;
      }
      taken.push(read);
      return read.value;
    };
    const angle = take(this.angleField, 'angle', { min: 0, max: 180 });
    // The engine takes neither end of the range: a fold of 0° or 180° is none.
    if (typeof angle === 'number' && (angle <= 0 || angle >= 180)) {
      error ??= 'The angle must be more than 0 and less than 180.';
    }
    const values: BendOptionValues = {
      angle,
      flip: this.flipToggle.checked,
      keep: this.keepTabs.value,
      align: this.alignTabs.value,
      radius: take(this.radiusField, 'bend radius', { min: 0, exclusive: true }),
      kFactor: take(this.kFactorField, 'K-factor', { min: 0, max: 1 }),
    };
    if (error !== null) {
      return { error };
    }
    const newVariables = collectNewVariables(taken);
    return { ...values, ...(newVariables ? { newVariables } : {}) };
  }

  /** Edit mode: every option as the statement writes it; the group of overrides opens when it holds one. */
  seedOptions(parsed: ParsedFeatureOf<'bend'>): void {
    this.angleField.setValue(parsed.angleText ?? DEFAULT_ANGLE);
    this.flipToggle.checked = parsed.flip;
    this.keepTabs.setValue(parsed.keep);
    this.alignTabs.setValue(parsed.align);
    this.radiusField.setValue(parsed.radiusText ?? '');
    this.kFactorField.setValue(parsed.kFactorText ?? '');
    this.overrideToggle.checked = parsed.radiusText !== null || parsed.kFactorText !== null;
  }

  /** Create mode: 90°, toward the face, the larger side kept, the bend centred, every rule followed. */
  protected override resetOptions(): void {
    this.angleField.setValue(DEFAULT_ANGLE);
    this.flipToggle.checked = false;
    this.keepTabs.reset();
    this.alignTabs.reset();
    this.radiusField.setValue('');
    this.kFactorField.setValue('');
    this.overrideToggle.checked = false;
  }
}
