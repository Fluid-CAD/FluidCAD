import type {
  ContourFlangeExtent, ContourFlangeOptionValues, ContourSide, CornerRelief, FlangePlacement, ValueExpr,
} from '../../api';
import { collectNewVariables, type ExpressionField } from '../../ui/expression-field';
import { niceDefault } from '../../units/apply-unit-defaults';
import { sceneUnit } from '../../units/scene-unit';
import { roundToUnitDecimals } from '../../units/units';
import type { ParsedFeatureOf } from '../feature-dialog-registry';
import { ContourProfileRow } from './contour-profile-row';
import { FlangeEdgeRow } from './flange-edge-row';
import { DIMENSIONS, PLACEMENTS } from './flange-panel';
import { PLACEMENT_DIMENSIONS, type FlangeDimension, type FlangeDimensions, type FlangePlacementKind } from './flange-placement';
import { OperandRowPanel } from './operand-row-panel';
import {
  ChoiceDropdown, ChoiceTabs, DIRECTION_GROUP_CLASSES, OpTabs, pictogram, readOptionalValue, type OptionalValueRead,
} from './panel-controls';
import { RulesThicknessLine } from './rules-thickness-line';
import { CORNER_RELIEF_PICTOGRAMS } from './sheet-metal-rules-panel';
import type { TabThicknessSource } from './tab-panel';

/** The rows that take picks: the sketch of the profile, and the edges it runs along. */
export type ContourFlangeRow = 'profile' | 'edges';

/** How a contour flange that starts a part is swept, as the extrude's Direction says it. */
export type ContourDirection = 'one' | 'symmetric' | 'two';

/** The corner relief the dialog offers: the rules' own, or one of this statement's. */
type CornerChoice = 'rules' | CornerRelief;

/** What the dialog shows of the part's rules: the thickness as stated, and what they give the bends and the corners. */
export type ContourRulesShown = { thickness: string; radius: number | null; kFactor: number | null; gap: number | null };

/** The form's values as the requests carry them — the thickness only while the dialog's own field gives it — or the message keeping them back. */
export type ContourFlangeRead = (ContourFlangeOptionValues & { thickness?: string }) | { error: string };

/** The distance a new contour flange opens with, in mm; a document in another unit opens on its nearest round number. */
const DEFAULT_DISTANCE_MM = 100;

/** The profile the Side drawings fold, dashed: a segment to the right, then up. */
const PROFILE_LINE = 'M3 19H17V5';

/** Where the sheet goes for each side: inside the drawn L (its left, walking it from its start), outside it, or across it. */
const SIDE_PICTOGRAMS: Record<ContourSide, string> = {
  left: pictogram('M3 19H17V5H14V16H3Z', PROFILE_LINE),
  right: pictogram('M3 19H17V5H20V22H3Z', PROFILE_LINE),
  center: pictogram('M3 20.5H18.5V5H15.5V17.5H3Z', PROFILE_LINE),
};

/**
 * The sheet metal Contour Flange dialog — `contourFlange(profile)` or
 * `contourFlange(profile, edges)`: walls and bends folded from an open
 * sketch profile. Its rows:
 *
 * - **Add / New** ({@link OpTabs});
 * - **Profile** ({@link ContourProfileRow}), the sketch of the open profile;
 * - **Edges** ({@link FlangeEdgeRow}), optional: none starts a part, edges
 *   of a wall run the profile along them;
 * - starting a part: **Direction** and **Distance** — the extrude's one
 *   direction, symmetric or two directions — and **Side**, which side of the
 *   profile the sheet goes to;
 * - along edges: the flange's **Width** group, and with several edges **Gap**
 *   and **Mitre**;
 * - **Override rules**: the bend radius of the sharp corners and the
 *   K-factor, and along edges the corner relief;
 * - the thickness as the part's rules state it, with a link to the Rules
 *   dialog, or — starting a part that states no rules — a Thickness field
 *   Apply writes as `sheetMetal(thickness)` ahead of the statement.
 *
 * The dialog opens with Profile armed; a click on Edges arms it for edges
 * picked in the view.
 */
export class ContourFlangePanel extends OperandRowPanel<never, ContourFlangeRow> {
  /** The Width select moved off `from`: the service converts the fields so the flange stays where it is; a change follows. */
  onPlacementChange?: (from: FlangePlacementKind) => void;
  /** The link beside the thickness: open the part's Rules dialog. */
  onEditRules?: () => void;

  readonly profile: ContourProfileRow;
  readonly edges: FlangeEdgeRow;
  private readonly tabs: OpTabs<'new'>;
  private readonly directionSelect: HTMLSelectElement;
  private readonly distanceField: ExpressionField;
  private readonly distance2Field: ExpressionField;
  private readonly sideTabs: ChoiceTabs<ContourSide>;
  private readonly placementSelect: HTMLSelectElement;
  private readonly dimensionFields: Record<FlangeDimension, ExpressionField>;
  private readonly gapField: ExpressionField;
  private readonly miterToggle: HTMLInputElement;
  private readonly overrideToggle: HTMLInputElement;
  private readonly radiusField: ExpressionField;
  private readonly kFactorField: ExpressionField;
  private readonly cornerChoice: ChoiceDropdown<CornerChoice>;
  private readonly rulesLine: RulesThicknessLine;
  private readonly thicknessField: ExpressionField;
  /** Whether the statement runs along edges: its rows for edges are on show, those of a start of a part not. */
  private alongEdges = false;
  /** Edit mode: the statement states a gap or square ends, which the dialog shows whatever the edges. */
  private statesCorners = false;
  private thicknessSource: TabThicknessSource = { kind: 'none' };
  /** The placement the select stood on before its last change. */
  private shownPlacement: FlangePlacementKind = 'full';

  constructor(container: HTMLElement) {
    const field = (role: string, label: string, title: string, attrs: string) => `
          <label data-role="${role}-wrap" class="flex flex-col gap-1.5 flex-1 min-w-0" title="${title}">
            <span class="text-base-content/70" data-role="${role}-label">${label}</span>
            <input data-role="${role}" type="number" ${attrs} class="input input-sm input-bordered w-full text-xs" />
          </label>`;
    super(container, {
      id: 'contour-flange',
      title: 'Contour Flange',
      editTitle: 'Edit contour flange',
      rows: [],
      bodyHtml: `
        <div data-role="tabs" class="join w-full"></div>
        <div data-role="profile-slot"></div>
        <div data-role="edges-slot"></div>
        <div data-role="extent" class="flex flex-col gap-2">
          <label class="flex flex-col gap-1.5" title="How the profile is swept along its sketch's normal">
            <span class="text-base-content/70">Direction</span>
            <select data-role="direction" class="select select-sm select-bordered w-full text-xs">
              <option value="one">One direction</option>
              <option value="symmetric">Symmetric</option>
              <option value="two">Two directions</option>
            </select>
          </label>
          <div class="flex gap-2">
            ${field('distance', 'Distance', 'How far the profile is swept — .distance(d)', `data-unit="length" step="1" min="0" value="${DEFAULT_DISTANCE_MM}"`)}
            ${field('distance2', 'Distance 2', 'How far it is swept the other way — .distance(d1, d2)', `data-unit="length" step="1" min="0" value="0"`)}
          </div>
        </div>
        <div data-role="side-wrap" class="flex flex-col gap-1.5">
          <span class="text-base-content/70">Side</span>
          <div data-role="side-tabs" class="join w-full"></div>
        </div>
        <div data-role="width-group" class="hidden flex-col gap-2 ${DIRECTION_GROUP_CLASSES.join(' ')}">
          <label class="flex flex-col gap-1.5" title="How much of each edge the contour flange takes, and where along it">
            <span class="text-base-content/70">Width</span>
            <select data-role="placement" class="select select-sm select-bordered w-full text-xs">
              ${PLACEMENTS.map(({ kind, label }) => `<option value="${kind}">${label}</option>`).join('')}
            </select>
          </label>
          <div data-role="dimension-rows" class="hidden gap-2">
            ${field('width', 'Width', 'How wide it is along the edge — .width(w)', 'data-unit="length" step="1" min="0"')}
            ${field('start', 'From start', 'The distance from the start of the edge — .offset(o), .inset(a, b)', 'data-unit="length" step="1" min="0"')}
            ${field('end', 'From end', 'The distance from the end of the edge — .offset(o, &quot;end&quot;), .inset(a, b)', 'data-unit="length" step="1" min="0"')}
          </div>
        </div>
        <div data-role="corners" class="hidden items-end gap-2">
          ${field('gap', 'Gap', 'The gap left where two walls meet at a corner — .gap(g). Blank: the rules&#39;', 'data-unit="length" step="0.1" min="0"')}
          <label class="flex items-center justify-between gap-2 flex-1 min-w-0 h-8 cursor-pointer"
            title="Walls meeting at an outside corner are trimmed to meet on its bisector; off, they end square — .miter(false)">
            <span class="text-base-content/70">Mitre</span>
            <input data-role="miter" type="checkbox" class="toggle toggle-sm toggle-primary" checked />
          </label>
        </div>
        <div class="collapse collapse-arrow shrink-0 !min-h-0 border border-base-content/10 rounded-md">
          <input data-role="override-toggle" type="checkbox" class="!min-h-0 !p-0 !h-8" />
          <div class="collapse-title !min-h-0 !py-2 !px-3 !pr-8 text-xs text-base-content/60">Override rules</div>
          <div class="collapse-content px-0 pb-0">
            <div class="flex flex-col gap-3 px-3 pb-3">
              <div class="flex gap-2">
                ${field('radius', 'Bend radius', 'The inside radius of the bends at the sharp corners; drawn arcs keep theirs — .radius(r). Blank: the rules&#39;', 'data-unit="length" step="0.5" min="0"')}
                ${field('k-factor', 'K-factor', 'Where through the thickness the bends keep their length — .kFactor(k). Blank: the rules&#39;', 'step="0.01" min="0" max="1"')}
              </div>
              <div data-role="corner-relief-wrap" class="hidden flex-col gap-1.5">
                <span class="text-base-content/70">Corner relief</span>
                <div data-role="corner-relief-choice"></div>
              </div>
            </div>
          </div>
        </div>
        ${RulesThicknessLine.html('A contour flange is as thick as the sheet metal rules of its part say')}
        <label data-role="thickness-wrap" class="hidden flex-col gap-1.5"
          title="The thickness of the sheet — the part has no sheet metal rules yet, so Apply writes sheetMetal(thickness) ahead of the contour flange">
          <span class="text-base-content/70">Thickness</span>
          <input data-role="thickness" type="number" step="0.5" min="0" placeholder="required"
            class="input input-sm input-bordered w-full text-xs" />
        </label>
      `,
    });

    this.tabs = new OpTabs<'new'>(this.role('tabs'), [
      { op: 'add', label: 'Add', title: 'Join the contour flange to what it touches — contourFlange()' },
      { op: 'new', label: 'New', title: 'Keep it as a separate part — contourFlange().new()' },
    ]);
    this.tabs.onChange = () => this.onChange?.();

    this.profile = this.armable('profile', new ContourProfileRow(this.role('profile-slot')));
    this.edges = this.armable('edges', new FlangeEdgeRow(this.role('edges-slot'), {
      label: 'Edges',
      prompt: 'Optional — pick edges of a wall to run the profile along',
      notAWall: 'A contour flange runs along a wall of a sheet metal part — pick an edge of one.',
    }));

    this.directionSelect = this.role('direction');
    this.directionSelect.addEventListener('change', () => {
      this.syncExtent();
      this.onChange?.();
    });
    this.distanceField = this.valueField('distance');
    this.distance2Field = this.valueField('distance2');

    this.sideTabs = new ChoiceTabs<ContourSide>(this.role('side-tabs'), [
      { key: 'left', label: 'Left', pictogram: SIDE_PICTOGRAMS.left, title: 'The sheet goes to the left of the profile, walking it from its start' },
      { key: 'right', label: 'Right', pictogram: SIDE_PICTOGRAMS.right, title: 'The sheet goes to the right of the profile — .side("right")' },
      { key: 'center', label: 'Center', pictogram: SIDE_PICTOGRAMS.center, title: 'Half the thickness each side of the profile — .side("center")' },
    ], 'left', { stacked: true });
    this.sideTabs.onChange = () => this.onChange?.();

    this.placementSelect = this.role('placement');
    this.placementSelect.addEventListener('change', () => {
      const from = this.shownPlacement;
      this.syncPlacement();
      this.onPlacementChange?.(from);
      this.onChange?.();
    });
    this.dimensionFields = {
      width: this.valueField('width'),
      start: this.valueField('start'),
      end: this.valueField('end'),
    };
    this.gapField = this.valueField('gap');
    this.miterToggle = this.role('miter');
    this.miterToggle.addEventListener('change', () => this.onChange?.());

    this.overrideToggle = this.role('override-toggle');
    this.radiusField = this.valueField('radius');
    this.kFactorField = this.valueField('k-factor');
    this.cornerChoice = new ChoiceDropdown<CornerChoice>(this.role('corner-relief-choice'), [
      { key: 'rules', label: 'From the rules', title: 'The corner relief the part\'s rules state' },
      { key: 'square', label: 'Square', title: 'A square cut where a bend meets another at a corner — .cornerRelief("square")', pictogram: CORNER_RELIEF_PICTOGRAMS.square },
      { key: 'round', label: 'Round', title: 'A round cut where a bend meets another at a corner — .cornerRelief("round")', pictogram: CORNER_RELIEF_PICTOGRAMS.round },
      { key: 'closed', label: 'Closed', title: 'No cut: the walls meet the gap apart — .cornerRelief("closed")', pictogram: CORNER_RELIEF_PICTOGRAMS.closed },
    ], 'rules');
    this.cornerChoice.onChange = () => this.onChange?.();

    this.rulesLine = new RulesThicknessLine(this.body);
    this.rulesLine.onEditRules = () => this.onEditRules?.();
    this.thicknessField = this.valueField('thickness');
  }

  get op(): 'add' | 'new' {
    return this.tabs.op;
  }

  get direction(): ContourDirection {
    return this.directionSelect.value as ContourDirection;
  }

  get placement(): FlangePlacementKind {
    return this.placementSelect.value as FlangePlacementKind;
  }

  /** Whether the statement runs along edges: the rows of a start of a part give way to the edges' Width group. */
  get isAlongEdges(): boolean {
    return this.alongEdges;
  }

  /**
   * The form follows the edges: none starts a part (Direction, Distance,
   * Side), some run the profile along them (Width, the corner relief), and
   * several meet at corners (Gap, Mitre).
   */
  setEdges(count: number): void {
    this.alongEdges = count > 0;
    this.setShown('extent', !this.alongEdges);
    this.setShown('side-wrap', !this.alongEdges);
    this.setShown('width-group', this.alongEdges);
    this.setShown('corner-relief-wrap', this.alongEdges);
    this.setShown('corners', this.alongEdges && (count > 1 || this.statesCorners));
    this.syncThickness();
  }

  /** Programmatic placement choice; no change event fires. */
  setPlacement(kind: FlangePlacementKind): void {
    this.placementSelect.value = kind;
    this.syncPlacement();
  }

  /** Write the placement's fields; a dimension left out keeps what its field holds. No change event fires. */
  setDimensions(dimensions: FlangeDimensions): void {
    const unit = sceneUnit.current;
    for (const dimension of Object.keys(dimensions) as FlangeDimension[]) {
      this.dimensionFields[dimension].setValue(roundToUnitDecimals(dimensions[dimension], unit));
    }
  }

  /** What the dialog shows of the thickness: the rules' line, its own field (only starting a part), or that there are no rules. */
  setThickness(source: TabThicknessSource): void {
    this.thicknessSource = source;
    this.syncThickness();
  }

  /** The rules' values, in the blank fields that override them; null: the part states none. */
  setRules(rules: ContourRulesShown | null): void {
    const unit = sceneUnit.current;
    const placeholder = (role: string, value: number | null | undefined) => {
      this.role<HTMLInputElement>(role).placeholder = typeof value === 'number' ? String(roundToUnitDecimals(value, unit)) : 'rules';
    };
    placeholder('radius', rules?.radius);
    placeholder('gap', rules?.gap);
    this.role<HTMLInputElement>('k-factor').placeholder = typeof rules?.kFactor === 'number' ? String(rules.kFactor) : 'rules';
  }

  /**
   * The form's values, or the message of the first field that keeps them
   * back. Starting a part they carry the extent and the side, along edges
   * the placement and the corners'; a blank radius, K-factor or gap writes
   * nothing.
   */
  read(): ContourFlangeRead {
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
    const along = this.alongEdges;
    let extent: ContourFlangeExtent | null = null;
    if (!along) {
      const direction = this.direction;
      if (direction === 'two') {
        const distance = take(this.distanceField, 'first distance', { min: 0 }, true) ?? 0;
        const distance2 = take(this.distance2Field, 'second distance', { min: 0 }, true) ?? 0;
        if (distance === 0 && distance2 === 0) {
          error ??= 'The two distances cannot both be 0.';
        }
        extent = { kind: 'two', distance, distance2 };
      } else {
        const distance = take(this.distanceField, 'distance', { min: 0, exclusive: true }, true) ?? 0;
        extent = { kind: direction, distance };
      }
    }
    const corners = this.isShown('corners');
    const dimension = (name: FlangeDimension): ValueExpr =>
      take(this.dimensionFields[name], DIMENSIONS[name].label, DIMENSIONS[name].range, true) ?? 0;
    const values: ContourFlangeOptionValues = {
      op: this.tabs.op,
      extent,
      side: along ? 'left' : this.sideTabs.value,
      radius: take(this.radiusField, 'bend radius', { min: 0, exclusive: true }),
      kFactor: take(this.kFactorField, 'K-factor', { min: 0, max: 1 }),
      placement: along ? this.readPlacement(dimension) : { kind: 'full' },
      miter: along && corners ? this.miterToggle.checked : true,
      gap: along && corners ? take(this.gapField, 'gap', { min: 0, exclusive: true }) : null,
      cornerRelief: along && this.cornerChoice.value !== 'rules' ? this.cornerChoice.value : null,
    };
    if (error !== null) {
      return { error };
    }
    const newVariables = collectNewVariables(taken);
    const read: ContourFlangeOptionValues & { thickness?: string } = { ...values, ...(newVariables ? { newVariables } : {}) };
    if (this.thicknessShown()) {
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
  seedOptions(parsed: ParsedFeatureOf<'contour-flange'>): void {
    this.tabs.setOp(parsed.op);
    const extent = parsed.extent;
    this.directionSelect.value = extent?.kind ?? 'one';
    this.distanceField.setValue(extent?.distanceText ?? niceDefault(DEFAULT_DISTANCE_MM, sceneUnit.current));
    this.distance2Field.setValue(extent?.kind === 'two' ? extent.distance2Text : 0);
    this.sideTabs.setValue(parsed.side);
    const placement = parsed.placement;
    this.placementSelect.value = placement.kind;
    this.dimensionFields.width.setValue('widthText' in placement ? placement.widthText : '');
    this.dimensionFields.start.setValue(
      placement.kind === 'both' ? placement.startText : placement.kind === 'start' ? placement.offsetText : '');
    this.dimensionFields.end.setValue(
      placement.kind === 'both' ? placement.endText : placement.kind === 'end' ? placement.offsetText : '');
    this.radiusField.setValue(parsed.radiusText ?? '');
    this.kFactorField.setValue(parsed.kFactorText ?? '');
    this.cornerChoice.setValue(parsed.cornerRelief ?? 'rules');
    this.miterToggle.checked = parsed.miter;
    this.gapField.setValue(parsed.gapText ?? '');
    this.statesCorners = !parsed.miter || parsed.gapText !== null;
    this.overrideToggle.checked = parsed.radiusText !== null || parsed.kFactorText !== null || parsed.cornerRelief !== null;
    this.syncExtent();
    this.syncPlacement();
    this.setEdges(parsed.edgeText === null ? 0 : 1);
  }

  /** Create mode: Add, one direction at the default distance on the left, the whole edge, every rule followed. */
  protected override resetOptions(): void {
    this.tabs.reset();
    this.directionSelect.value = 'one';
    this.distanceField.setValue(niceDefault(DEFAULT_DISTANCE_MM, sceneUnit.current));
    this.distance2Field.setValue(0);
    this.sideTabs.reset();
    this.placementSelect.value = 'full';
    this.cornerChoice.reset();
    this.miterToggle.checked = true;
    this.statesCorners = false;
    for (const blank of [...Object.values(this.dimensionFields), this.radiusField, this.kFactorField, this.gapField, this.thicknessField]) {
      blank.setValue('');
    }
    this.overrideToggle.checked = false;
    this.syncExtent();
    this.syncPlacement();
    this.setEdges(0);
  }

  /** The placement on show as the requests carry it, each of its fields read by `dimension`. */
  private readPlacement(dimension: (name: FlangeDimension) => ValueExpr): FlangePlacement {
    const kind = this.placement;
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

  /** The second distance only for two directions; the first named after what it measures. */
  private syncExtent(): void {
    const direction = this.direction;
    this.role('distance-label').textContent = direction === 'two' ? 'Distance 1' : direction === 'symmetric' ? 'Total distance' : 'Distance';
    this.setShown('distance2-wrap', direction === 'two');
  }

  /** The fields of the placement on show. */
  private syncPlacement(): void {
    this.shownPlacement = this.placement;
    const shown = PLACEMENT_DIMENSIONS[this.shownPlacement];
    for (const dimension of Object.keys(this.dimensionFields) as FlangeDimension[]) {
      this.setShown(`${dimension}-wrap`, shown.includes(dimension));
    }
    this.setShown('dimension-rows', shown.length > 0);
  }

  /** The Thickness field is for a contour flange that starts a part stating no rules; elsewhere the rules' line shows. */
  private thicknessShown(): boolean {
    return this.thicknessSource.kind === 'field' && !this.alongEdges;
  }

  private syncThickness(): void {
    const field = this.thicknessShown();
    this.setShown('thickness-wrap', field);
    if (field) {
      this.rulesLine.hide();
    } else {
      this.rulesLine.show(this.thicknessSource.kind === 'rules' ? this.thicknessSource.text : null);
    }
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
