import type { JogKeep, JogMeasure, JogOptionValues, ValueExpr } from '../../api';
import { collectNewVariables, type ExpressionField } from '../../ui/expression-field';
import { niceDefault } from '../../units/apply-unit-defaults';
import { roundToUnitDecimals } from '../../units/units';
import { sceneUnit } from '../../units/scene-unit';
import type { ParsedFeatureOf } from '../feature-dialog-registry';
import { DEFAULT_ANGLE, type FlangeRulesShown } from './flange-panel';
import { OperandRowPanel, type OperandRowSpec } from './operand-row-panel';
import { ChoiceTabs, pictogram, readOptionalValue, type OptionalValueRead } from './panel-controls';
import { RulesThicknessLine } from './rules-thickness-line';

/** The one operand row: the line the wall steps along. */
export type JogRow = 'line';

/** The form's values as the requests carry them, or the message keeping them back. */
export type JogRead = JogOptionValues | { error: string };

/** What an Apply with the line row empty is told. */
export const EMPTY_LINE = 'Pick the line to step along: a line drawn on a wall, or a straight edge lying on one.';

/** What an Apply with more than one line is told: the row is a list, the jog takes one. */
export const ONE_LINE = 'A jog takes one line.';

/** The offset a new jog opens with, in mm; a document in another unit opens on its nearest round number. */
const DEFAULT_OFFSET_MM = 5;

const ROWS: readonly OperandRowSpec<JogRow>[] = [
  {
    row: 'line',
    kind: 'curve',
    label: 'Line',
    prompt: 'Pick a line drawn on a wall, or a straight edge lying on one',
    empty: EMPTY_LINE,
    // A click on a sketch's wire is the line drawn there, never the whole sketch.
    sketchEdges: true,
    // An edit's line reads as a create's: `Line · roots`.
    keptAsPicks: true,
  },
];

/**
 * The step the Measure drawings share, seen from the side: a wall low on the
 * left, a short middle wall up, a wall high on the right — the sheet's two
 * skins round both bends. The lower wall's skins lie at 16 (top) and 19
 * (bottom), the upper wall's at 5 (top) and 8 (bottom).
 */
const STEP = 'M1 19H5A4 4 0 0 0 9 15V9A1 1 0 0 1 10 8H15V5H10A4 4 0 0 0 6 9V15A1 1 0 0 1 5 16H1Z';

/**
 * The measures, each the step with a dimension right of it between the two
 * skins it measures, carried to it dashed: the lower wall's top skin to the
 * upper wall's bottom one (inside), bottom skin to bottom skin (outside),
 * the lower wall's bottom skin to the upper wall's top one (overall).
 */
const MEASURE_PICTOGRAMS: Record<JogMeasure, string> = {
  inside: pictogram(`${STEP}M19.5 8V16`, 'M16.5 8H22M10.5 16H22'),
  outside: pictogram(`${STEP}M19.5 8V19`, 'M16.5 8H22M7 19H22'),
  overall: pictogram(`${STEP}M19.5 5V19`, 'M16.5 5H22M7 19H22'),
};

/**
 * The sheet metal Jog dialog's panel — `jog(line, offset)`, a step in a flat
 * wall along a line drawn on it: two opposite bends of the same radius and
 * angle with a short middle wall, the far side parallel, shifted by the
 * offset. Its rows:
 *
 * - **Line**, the operand row ({@link OperandRowPanel}): a line of a sketch
 *   drawn on a wall's face, taken on its own; a curve lying on the wall;
 *   a straight edge. One line: the row is a list as a bend's, and the
 *   service refuses a second ({@link ONE_LINE});
 * - **Offset**, how far the far side steps — with, once a preview answers,
 *   the bound it must stay above for these bends under it;
 * - **Measure**: what the offset is measured between — the skins facing
 *   each other across the step, the skins on the same side of the sheet, or
 *   the two outermost;
 * - **Angle** and **Flip**: how far both bends turn, and whether the step
 *   goes away from the face the line is drawn on instead of toward it;
 * - **Fixed side**: the side with more material stays (Larger), or the
 *   other one — the arrow on the model shows which, and a click on it
 *   swaps them ({@link toggleKeep});
 * - **Preserve material**: on, the flat pattern stays as it was and the far
 *   side comes closer; off, the far side keeps its place and the flat
 *   grows (`.fixedLength()`);
 * - **Override rules**, a group that opens on this jog's own radius and
 *   K-factor; a field left blank shows what the part's rules give and
 *   writes nothing;
 * - the thickness as the part's rules state it, with a link to the Rules
 *   dialog ({@link RulesThicknessLine}).
 */
export class JogPanel extends OperandRowPanel<JogRow> {
  /** The link beside the thickness: open the part's Rules dialog. */
  onEditRules?: () => void;

  private readonly offsetField: ExpressionField;
  private readonly minimumHint: HTMLElement;
  private readonly measureTabs: ChoiceTabs<JogMeasure>;
  private readonly angleField: ExpressionField;
  private readonly flipToggle: HTMLInputElement;
  private readonly keepTabs: ChoiceTabs<JogKeep>;
  private readonly preserveToggle: HTMLInputElement;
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
      id: 'jog',
      title: 'Jog',
      editTitle: 'Edit jog',
      rows: ROWS,
      bodyHtml: `
        ${OperandRowPanel.slotsHtml(ROWS)}
        <div class="flex flex-col gap-1">
          ${field('offset', 'Offset', 'How far the far side steps, measured as Measure says — jog(line, offset)', `data-unit="length" step="0.5" min="0" value="${DEFAULT_OFFSET_MM}"`)}
          <span data-role="offset-minimum" class="hidden text-xs leading-snug text-base-content/50"></span>
        </div>
        <div class="flex flex-col gap-1.5">
          <span class="text-base-content/70">Measure</span>
          <div data-role="measure-tabs" class="join w-full"></div>
        </div>
        <div class="flex items-end gap-2">
          ${field('angle', 'Angle (°)', 'How far both bends turn, more than 0 and at most 90 — .angle(deg)', `step="5" min="0" max="90" value="${DEFAULT_ANGLE}"`)}
          <label class="flex items-center justify-between gap-2 flex-1 min-w-0 h-8 cursor-pointer"
            title="Step away from the face the line is drawn on instead of toward it — .flip()">
            <span class="text-base-content/70">Flip</span>
            <input data-role="flip" type="checkbox" class="toggle toggle-sm toggle-primary" />
          </label>
        </div>
        <div class="flex flex-col gap-1.5">
          <span class="text-base-content/70">Fixed side</span>
          <div data-role="keep-tabs" class="join w-full"></div>
          <span class="text-xs leading-snug text-base-content/50">The arrow on the model points to the side that stays: click it to swap.</span>
        </div>
        <label class="flex items-center justify-between gap-2 h-8 cursor-pointer"
          title="On: the flat pattern stays as it was, and the far side comes closer. Off: the far side keeps its place, and the flat pattern gets longer — .fixedLength()">
          <span class="text-base-content/70">Preserve material</span>
          <input data-role="preserve" type="checkbox" class="toggle toggle-sm toggle-primary" checked />
        </label>
        <div class="collapse collapse-arrow shrink-0 !min-h-0 border border-base-content/10 rounded-md">
          <input data-role="override-toggle" type="checkbox" class="!min-h-0 !p-0 !h-8" />
          <div class="collapse-title !min-h-0 !py-2 !px-3 !pr-8 text-xs text-base-content/60">Override rules</div>
          <div class="collapse-content px-0 pb-0">
            <div class="flex gap-2 px-3 pb-3">
              ${field('radius', 'Bend radius', 'The inside radius of both bends — .radius(r). Blank: the rules&#39;', 'data-unit="length" step="0.5" min="0"')}
              ${field('k-factor', 'K-factor', 'Where through the thickness both bends keep their length — .kFactor(k). Blank: the rules&#39;', 'step="0.01" min="0" max="1"')}
            </div>
          </div>
        </div>
        ${RulesThicknessLine.html('A jog is as thick as the sheet metal rules of its part say')}
      `,
    });

    this.offsetField = this.valueField('offset');
    this.angleField = this.valueField('angle');
    this.radiusField = this.valueField('radius');
    this.kFactorField = this.valueField('k-factor');
    this.minimumHint = this.role('offset-minimum');
    this.flipToggle = this.role('flip');
    this.flipToggle.addEventListener('change', () => this.onChange?.());
    this.preserveToggle = this.role('preserve');
    this.preserveToggle.addEventListener('change', () => this.onChange?.());
    this.overrideToggle = this.role('override-toggle');

    this.measureTabs = new ChoiceTabs<JogMeasure>(this.role('measure-tabs'), [
      {
        key: 'inside', label: 'Inside', pictogram: MEASURE_PICTOGRAMS.inside,
        title: 'The offset runs between the two skins that face each other across the step',
      },
      {
        key: 'outside', label: 'Outside', pictogram: MEASURE_PICTOGRAMS.outside,
        title: 'The offset runs between the skins on the same side of the sheet: how far the sheet moves — .measure("outside")',
      },
      {
        key: 'overall', label: 'Overall', pictogram: MEASURE_PICTOGRAMS.overall,
        title: 'The offset runs between the two outermost skins — .measure("overall")',
      },
    ], 'inside', { stacked: true });
    this.measureTabs.onChange = () => this.onChange?.();

    this.keepTabs = new ChoiceTabs<JogKeep>(this.role('keep-tabs'), [
      { key: 'larger', label: 'Larger', title: 'The side with more material stays where it is; the other steps' },
      { key: 'other', label: 'Other', title: 'The side Larger would move stays where it is, and the other steps — .keep("other")' },
    ], 'larger');
    this.keepTabs.onChange = () => this.onChange?.();

    this.rulesLine = new RulesThicknessLine(this.body);
    this.rulesLine.onEditRules = () => this.onEditRules?.();
  }

  /** The side that stays. */
  get keep(): JogKeep {
    return this.keepTabs.value;
  }

  /** What the offset is measured between. */
  get measure(): JogMeasure {
    return this.measureTabs.value;
  }

  /** Keep the other side: the arrow on the model was clicked. A change of the panel's, as a click on the tabs is. */
  toggleKeep(): void {
    this.keepTabs.setValue(this.keep === 'larger' ? 'other' : 'larger');
    this.onChange?.();
  }

  /**
   * What the dialog shows of the part's rules: the thickness they state
   * (`thickness`: empty where they state no readable number) and, in the
   * blank fields that override them, what they give this jog. Null: the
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
   * The offset the preview on show must stay above for these bends, in the
   * document's unit, under the Offset field — the engine refuses the bound
   * itself; null takes it away — no preview, or one that did not say.
   */
  setMinimum(minimum: number | null): void {
    const shown = minimum !== null && Number.isFinite(minimum) && minimum > 0;
    const unit = sceneUnit.current;
    this.minimumHint.textContent = shown ? `More than ${roundToUnitDecimals(minimum, unit)} ${unit} for these bends.` : '';
    this.minimumHint.classList.toggle('hidden', !shown);
  }

  /**
   * The form's values, or the message of the first field that keeps them
   * back. The offset is needed, more than 0; a blank angle writes no
   * `.angle()` (90), a blank radius or K-factor follows the rules; Preserve
   * material off writes `.fixedLength()`.
   */
  read(): JogRead {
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
    const offset = take(this.offsetField, 'offset', { min: 0, exclusive: true });
    if (offset === null) {
      error ??= 'Give the offset.';
    }
    // Both ends checked here, in one message: the engine takes 90 but not 0.
    const angle = take(this.angleField, 'angle', { min: Number.NEGATIVE_INFINITY });
    if (typeof angle === 'number' && !(angle > 0 && angle <= 90)) {
      error ??= 'The angle must be more than 0 and at most 90.';
    }
    const values: JogOptionValues = {
      offset: offset ?? 0,
      measure: this.measureTabs.value,
      angle,
      flip: this.flipToggle.checked,
      keep: this.keepTabs.value,
      fixedLength: !this.preserveToggle.checked,
      radius: take(this.radiusField, 'bend radius', { min: 0, exclusive: true }),
      kFactor: take(this.kFactorField, 'K-factor', { min: 0, max: 1 }),
    };
    if (error !== null) {
      return { error };
    }
    const newVariables = collectNewVariables(taken);
    return { ...values, ...(newVariables ? { newVariables } : {}) };
  }

  /** Edit mode: the offset and every option as the statement writes them; the group of overrides opens when it holds one. */
  seedOptions(parsed: ParsedFeatureOf<'jog'>): void {
    this.offsetField.setValue(parsed.offsetArg);
    this.measureTabs.setValue(parsed.measure);
    this.angleField.setValue(parsed.angleText ?? DEFAULT_ANGLE);
    this.flipToggle.checked = parsed.flip;
    this.keepTabs.setValue(parsed.keep);
    this.preserveToggle.checked = !parsed.fixedLength;
    this.radiusField.setValue(parsed.radiusText ?? '');
    this.kFactorField.setValue(parsed.kFactorText ?? '');
    this.overrideToggle.checked = parsed.radiusText !== null || parsed.kFactorText !== null;
    this.setMinimum(null);
  }

  /** Create mode: the default offset measured inside, 90°, toward the face, the larger side kept, material preserved, every rule followed. */
  protected override resetOptions(): void {
    this.offsetField.setValue(niceDefault(DEFAULT_OFFSET_MM, sceneUnit.current));
    this.measureTabs.reset();
    this.angleField.setValue(DEFAULT_ANGLE);
    this.flipToggle.checked = false;
    this.keepTabs.reset();
    this.preserveToggle.checked = true;
    this.radiusField.setValue('');
    this.kFactorField.setValue('');
    this.overrideToggle.checked = false;
    this.setMinimum(null);
  }
}
