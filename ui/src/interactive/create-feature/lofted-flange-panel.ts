import type { LoftedFlangeOptionValues, LoftSide, RipPoint, ValueExpr } from '../../api';
import { collectNewVariables, type ExpressionField } from '../../ui/expression-field';
import { worldFromMm } from '../../units/scene-scale';
import { sceneUnit } from '../../units/scene-unit';
import { roundToUnitDecimals } from '../../units/units';
import type { ParsedFeatureOf } from '../feature-dialog-registry';
import { ContourProfileRow, type ProfileRowWords } from './contour-profile-row';
import { OperandRowPanel } from './operand-row-panel';
import { ChoiceTabs, OpTabs, pictogram, readOptionalValue, type OptionalValueRead } from './panel-controls';
import { RipPointRow, type LineSegment } from './rip-point-row';
import { RulesThicknessLine } from './rules-thickness-line';
import type { TabThicknessSource } from './tab-panel';

/** The rows that take picks: the two profile sketches, and the point where the sheet is split. */
export type LoftedFlangeRow = 'profile' | 'second' | 'rip';

/** How curved regions are made: flat facets with a bend between each two, or kept smooth where they are a cone or a cylinder. */
export type LoftShape = 'faceted' | 'rolled';

/** What says how finely a curve is cut into facets: how far a facet may stand off it, or how many bends it gets. */
export type FacetRule = 'tolerance' | 'count';

/** The form's values as the requests carry them — the thickness only while the dialog's own field gives it — or the message keeping them back. */
export type LoftedFlangeRead = (LoftedFlangeOptionValues & { thickness?: string }) | { error: string };

/** How far a facet may stand off its curve when the statement says nothing, in mm (the engine's `LoftedFlange.DEFAULT_TOLERANCE_MM`). */
export const DEFAULT_TOLERANCE_MM = 0.1;

/** The bends per curve the Count field opens on. */
export const DEFAULT_FACETS = 12;

/** What both rows on one sketch is told. */
export const SAME_SKETCH = 'That sketch is the other profile already — a lofted flange joins two different sketches.';

/** What an Apply with an empty sketch is told. */
export const EMPTY_LOFT_SKETCH = 'Draw the profile in the sketch first.';

/** The words of each profile row: a chain of lines and arcs, open or closed. */
const PROFILE_WORDS: Record<'profile' | 'second', ProfileRowWords> = {
  profile: {
    emptyProfile: 'Pick the sketch of the first profile.',
    rowRefusal: 'is no sketch — pick the sketch holding the first profile.',
  },
  second: {
    emptyProfile: 'Pick the sketch of the second profile, on a parallel plane.',
    rowRefusal: 'is no sketch — pick the sketch holding the second profile.',
  },
};

/** The profile the Side drawings stand on, dashed: one slanted side of the transition, seen from the side. */
const PROFILE_LINE = 'M6 20L11 4';

/** Where the thickness goes for each side: away from the middle of the part (drawn to the left), towards it, or half each way. */
const SIDE_PICTOGRAMS: Record<LoftSide, string> = {
  outside: pictogram('M6 20L11 4H7.5L2.5 20Z', PROFILE_LINE),
  inside: pictogram('M6 20L11 4H14.5L9.5 20Z', PROFILE_LINE),
  center: pictogram('M4.25 20L9.25 4H12.75L7.75 20Z', PROFILE_LINE),
};

/**
 * The sheet metal Lofted Flange dialog — `loftedFlange(a, b)`: a transition
 * between two sketch profiles on parallel planes, made of flat walls and
 * bends so that it unfolds. Its rows:
 *
 * - **Add / New** ({@link OpTabs});
 * - **Profile 1** and **Profile 2** ({@link ContourProfileRow}), the two
 *   sketches: Profile 1 opens armed, and hands the border to Profile 2 once
 *   it holds a sketch; one sketch cannot be both;
 * - **Shape**: Faceted, or Rolled — curved regions stay smooth where they
 *   are a cone or a cylinder (`.rolled()`);
 * - **Facets**: how curved regions are cut — by a tolerance (blank: the
 *   engine's default, never written) or by a count (`.tolerance(t)`,
 *   `.facets(n)`); on show rolled too, for the regions that stay faceted;
 * - **Rip point** ({@link RipPointRow}), optional: a click on Profile 1
 *   where the sheet is split (`.rip([x, y, z])`);
 * - **Side**: which side of the profiles the thickness goes to;
 * - the thickness as the part's rules state it, with a link to the Rules
 *   dialog, or — in a part that states no rules — a Thickness field Apply
 *   writes as `sheetMetal(thickness)` ahead of the statement;
 * - **Override rules**: the K-factor.
 *
 * A note under Shape says what the preview warns of: a region asked
 * rolled that stays faceted.
 */
export class LoftedFlangePanel extends OperandRowPanel<never, LoftedFlangeRow> {
  /** The link beside the thickness: open the part's Rules dialog. */
  onEditRules?: () => void;

  readonly profile: ContourProfileRow;
  readonly second: ContourProfileRow;
  readonly rip: RipPointRow;
  private readonly tabs: OpTabs<'new'>;
  private readonly shapeTabs: ChoiceTabs<LoftShape>;
  private readonly facetTabs: ChoiceTabs<FacetRule>;
  private readonly toleranceField: ExpressionField;
  private readonly facetsField: ExpressionField;
  private readonly sideTabs: ChoiceTabs<LoftSide>;
  private readonly overrideToggle: HTMLInputElement;
  private readonly kFactorField: ExpressionField;
  private readonly rulesLine: RulesThicknessLine;
  private readonly thicknessField: ExpressionField;
  private readonly note: HTMLElement;
  private thicknessSource: TabThicknessSource = { kind: 'none' };

  /**
   * @param locateRip - Where the pointer's last press lands on the lines of a clicked sketch shape, for the Rip point row.
   */
  constructor(container: HTMLElement, locateRip: (segments: readonly LineSegment[]) => RipPoint | null) {
    const input = (role: string, attrs: string) =>
      `<input data-role="${role}" type="number" ${attrs} class="input input-sm input-bordered w-full text-xs" />`;
    super(container, {
      id: 'lofted-flange',
      title: 'Lofted Flange',
      editTitle: 'Edit lofted flange',
      rows: [],
      bodyHtml: `
        <div data-role="tabs" class="join w-full"></div>
        <div data-role="profile-slot"></div>
        <div data-role="second-slot"></div>
        <div class="flex flex-col gap-1.5">
          <span class="text-base-content/70">Shape</span>
          <div data-role="shape-tabs" class="join w-full"></div>
          <div data-role="rolled-note" class="hidden text-xs leading-snug text-warning"></div>
        </div>
        <div class="flex flex-col gap-1.5" title="How finely curved regions are cut into flat facets with a bend between each two">
          <span class="text-base-content/70">Facets</span>
          <div data-role="facet-tabs" class="join w-full"></div>
          <label data-role="tolerance-wrap" class="flex flex-col gap-1.5"
            title="The most a facet may stand off the curve it replaces — .tolerance(t). Blank: the default">
            ${input('tolerance', 'data-unit="length" step="0.05" min="0"')}
          </label>
          <label data-role="facets-wrap" class="hidden flex-col gap-1.5"
            title="The bends each curved region is made with, a whole number — .facets(n)">
            ${input('facets', `step="1" min="1" value="${DEFAULT_FACETS}"`)}
          </label>
        </div>
        <div data-role="rip-slot"></div>
        <div class="flex flex-col gap-1.5">
          <span class="text-base-content/70">Side</span>
          <div data-role="side-tabs" class="join w-full"></div>
        </div>
        ${RulesThicknessLine.html('A lofted flange is as thick as the sheet metal rules of its part say')}
        <label data-role="thickness-wrap" class="hidden flex-col gap-1.5"
          title="The thickness of the sheet — the part has no sheet metal rules yet, so Apply writes sheetMetal(thickness) ahead of the lofted flange">
          <span class="text-base-content/70">Thickness</span>
          <input data-role="thickness" type="number" step="0.5" min="0" placeholder="required"
            class="input input-sm input-bordered w-full text-xs" />
        </label>
        <div class="collapse collapse-arrow shrink-0 !min-h-0 border border-base-content/10 rounded-md">
          <input data-role="override-toggle" type="checkbox" class="!min-h-0 !p-0 !h-8" />
          <div class="collapse-title !min-h-0 !py-2 !px-3 !pr-8 text-xs text-base-content/60">Override rules</div>
          <div class="collapse-content px-0 pb-0">
            <div class="flex gap-2 px-3 pb-3">
              <label class="flex flex-col gap-1.5 flex-1 min-w-0"
                title="Where through the thickness the bends keep their length — .kFactor(k). Blank: the rules&#39;">
                <span class="text-base-content/70">K-factor</span>
                ${input('k-factor', 'step="0.01" min="0" max="1"')}
              </label>
            </div>
          </div>
        </div>
      `,
    });

    this.tabs = new OpTabs<'new'>(this.role('tabs'), [
      { op: 'add', label: 'Add', title: 'Join the lofted flange to what it touches — loftedFlange()' },
      { op: 'new', label: 'New', title: 'Keep it as a separate part — loftedFlange().new()' },
    ]);
    this.tabs.onChange = () => this.onChange?.();

    // Each row refuses the sketch the other holds: one sketch is one profile.
    const heldBy = (other: () => ContourProfileRow) => (loc: { filePath: string; line: number }) => {
      const held = other().sketch();
      return held && held.filePath === loc.filePath && held.line === loc.line ? SAME_SKETCH : null;
    };
    this.profile = this.armable('profile', new ContourProfileRow(this.role('profile-slot'), PROFILE_WORDS.profile, {
      label: 'Profile 1', preselect: false, keptAsPicks: true, refuse: heldBy(() => this.second),
    }), { handsOn: true });
    this.second = this.armable('second', new ContourProfileRow(this.role('second-slot'), PROFILE_WORDS.second, {
      label: 'Profile 2', preselect: false, keptAsPicks: true, refuse: heldBy(() => this.profile),
    }), { handsOn: true });
    this.rip = this.armable('rip', new RipPointRow(this.role('rip-slot'), {
      profile: () => this.profile.sketch(),
      locate: locateRip,
    }));

    this.shapeTabs = new ChoiceTabs<LoftShape>(this.role('shape-tabs'), [
      { key: 'faceted', label: 'Faceted', title: 'Every curved region is cut into flat facets with a bend between each two: made on a press brake' },
      { key: 'rolled', label: 'Rolled', title: 'A curved region stays smooth where it is a cone or a cylinder; any other stays faceted — .rolled()' },
    ], 'faceted');
    this.shapeTabs.onChange = () => this.onChange?.();

    this.facetTabs = new ChoiceTabs<FacetRule>(this.role('facet-tabs'), [
      { key: 'tolerance', label: 'Tolerance', title: 'As many bends as keep every facet within a distance of its curve — .tolerance(t)' },
      { key: 'count', label: 'Count', title: 'A number of bends per curved region — .facets(n)' },
    ], 'tolerance');
    this.facetTabs.onChange = () => {
      this.syncFacets();
      this.onChange?.();
    };
    this.toleranceField = this.valueField('tolerance');
    this.facetsField = this.valueField('facets');

    this.sideTabs = new ChoiceTabs<LoftSide>(this.role('side-tabs'), [
      { key: 'outside', label: 'Outside', pictogram: SIDE_PICTOGRAMS.outside, title: 'The profiles are the inside of the part: the thickness goes outward' },
      { key: 'inside', label: 'Inside', pictogram: SIDE_PICTOGRAMS.inside, title: 'The profiles are the outside of the part: the thickness goes inward — .side("inside")' },
      { key: 'center', label: 'Center', pictogram: SIDE_PICTOGRAMS.center, title: 'Half the thickness each side of the profiles — .side("center")' },
    ], 'outside', { stacked: true });
    this.sideTabs.onChange = () => this.onChange?.();

    this.overrideToggle = this.role('override-toggle');
    this.kFactorField = this.valueField('k-factor');
    this.rulesLine = new RulesThicknessLine(this.body);
    this.rulesLine.onEditRules = () => this.onEditRules?.();
    this.thicknessField = this.valueField('thickness');
    this.note = this.role('rolled-note');
    this.syncFacets();
  }

  get op(): 'add' | 'new' {
    return this.tabs.op;
  }

  /** The tolerance a statement without `.facets()` or `.tolerance()` builds with, in the document's unit. */
  static defaultTolerance(): number {
    return roundToUnitDecimals(worldFromMm(DEFAULT_TOLERANCE_MM), sceneUnit.current);
  }

  /** What the dialog shows of the thickness: the rules' line, its own field, or that there are no rules. */
  setThickness(source: TabThicknessSource): void {
    this.thicknessSource = source;
    const field = source.kind === 'field';
    this.setShown('thickness-wrap', field);
    if (field) {
      this.rulesLine.hide();
    } else {
      this.rulesLine.show(source.kind === 'rules' ? source.text : null);
    }
  }

  /** The rules' K-factor, in the blank field that overrides it; null: the part states none. */
  setRules(rules: { kFactor: number | null } | null): void {
    this.role<HTMLInputElement>('k-factor').placeholder = typeof rules?.kFactor === 'number' ? String(rules.kFactor) : 'rules';
  }

  /** What the preview warns of, beside the rows, without holding Apply; null takes the note away. */
  setNote(text: string | null): void {
    // The engine names its statement first, for the timeline's row; the dialog is that statement already.
    this.note.textContent = (text ?? '').replace(/^loftedFlange: /, '').replace(/^./, first => first.toUpperCase());
    this.note.classList.toggle('hidden', !text);
  }

  /**
   * The form's values, or the message of the first field that keeps them
   * back. A blank tolerance — or the default typed out — writes nothing;
   * the count is a whole number of 1 or more; a blank K-factor follows the
   * rules.
   */
  read(): LoftedFlangeRead {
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
    let facets: ValueExpr | null = null;
    let tolerance: ValueExpr | null = null;
    if (this.facetTabs.value === 'count') {
      facets = take(this.facetsField, 'number of facets', { min: 1 });
      if (facets === null) {
        error ??= 'Enter the number of facets.';
      } else if (typeof facets === 'number' && !Number.isInteger(facets)) {
        error ??= 'The number of facets must be a whole number.';
      }
    } else {
      tolerance = take(this.toleranceField, 'tolerance', { min: 0, exclusive: true });
      if (tolerance === LoftedFlangePanel.defaultTolerance()) {
        tolerance = null;
      }
    }
    const values: LoftedFlangeOptionValues = {
      op: this.tabs.op,
      facets,
      tolerance,
      rolled: this.shapeTabs.value === 'rolled',
      side: this.sideTabs.value,
      kFactor: take(this.kFactorField, 'K-factor', { min: 0, max: 1 }),
    };
    if (error !== null) {
      return { error };
    }
    const newVariables = collectNewVariables(taken);
    const read: LoftedFlangeOptionValues & { thickness?: string } = { ...values, ...(newVariables ? { newVariables } : {}) };
    if (this.thicknessSource.kind === 'field') {
      const thickness = this.thicknessField.read();
      if ('error' in thickness) {
        return { error: thickness.error === 'empty' ? 'Enter the thickness of the sheet.' : `Enter a valid thickness — ${thickness.error}.` };
      }
      if (typeof thickness.value === 'number' && thickness.value <= 0) {
        return { error: 'The thickness must be greater than 0.' };
      }
      // The rules statement goes to the top of the part, above anything this dialog could declare for it.
      if (thickness.newVariable) {
        return { error: `"${thickness.newVariable.name}" is not a variable of this part — enter a number or an existing variable.` };
      }
      read.thickness = String(thickness.value);
    }
    return read;
  }

  /** Edit mode: every option as the statement writes it; the group of overrides opens when it holds one. */
  seedOptions(parsed: ParsedFeatureOf<'lofted-flange'>): void {
    this.tabs.setOp(parsed.op);
    this.shapeTabs.setValue(parsed.rolled ? 'rolled' : 'faceted');
    this.facetTabs.setValue(parsed.facetsText !== null ? 'count' : 'tolerance');
    this.facetsField.setValue(parsed.facetsText ?? DEFAULT_FACETS);
    this.toleranceField.setValue(parsed.toleranceText ?? '');
    this.sideTabs.setValue(parsed.side);
    this.kFactorField.setValue(parsed.kFactorText ?? '');
    this.thicknessField.setValue('');
    this.overrideToggle.checked = parsed.kFactorText !== null;
    this.setNote(null);
    this.syncFacets();
  }

  /** Create mode: Add, faceted by the default tolerance, the default rip, outside, every rule followed. */
  protected override resetOptions(): void {
    this.tabs.reset();
    this.shapeTabs.reset();
    this.facetTabs.reset();
    this.facetsField.setValue(DEFAULT_FACETS);
    this.sideTabs.reset();
    for (const blank of [this.toleranceField, this.kFactorField, this.thicknessField]) {
      blank.setValue('');
    }
    this.overrideToggle.checked = false;
    this.setNote(null);
    this.syncFacets();
  }

  /** One field under the Facets choice: the tolerance, its default as the blank field's placeholder, or the count. */
  private syncFacets(): void {
    const count = this.facetTabs.value === 'count';
    this.setShown('facets-wrap', count);
    this.setShown('tolerance-wrap', !count);
    this.role<HTMLInputElement>('tolerance').placeholder = String(LoftedFlangePanel.defaultTolerance());
  }

  /** Show or hide a flex block of the body. */
  private setShown(role: string, shown: boolean): void {
    const block = this.role(role);
    // `.flex` outranks `.hidden` in the stylesheet — toggle both.
    block.classList.toggle('hidden', !shown);
    block.classList.toggle('flex', shown);
  }
}
