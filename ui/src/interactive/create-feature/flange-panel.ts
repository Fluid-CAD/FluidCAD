import type {
  BendRelief, CornerRelief, FlangeMeasure, FlangeOptionValues, FlangePlacement, FlangePosition, FlangeRelief, ValueExpr,
} from '../../api';
import { collectNewVariables, type ExpressionField } from '../../ui/expression-field';
import { niceDefault } from '../../units/apply-unit-defaults';
import { sceneUnit } from '../../units/scene-unit';
import { roundToUnitDecimals } from '../../units/units';
import type { Viewer } from '../../viewer';
import type { ParsedFeatureOf } from '../feature-dialog-registry';
import { FlangeEdgeRow } from './flange-edge-row';
import {
  PLACEMENT_DIMENSIONS, type FlangeDimension, type FlangeDimensions, type FlangePlacementKind,
} from './flange-placement';
import { FlangeTargetRow } from './flange-target-row';
import { OperandRowPanel } from './operand-row-panel';
import {
  ChoiceDropdown, ChoiceTabs, DIRECTION_GROUP_CLASSES, OpTabs, pictogram, readOptionalValue, type OptionalValueRead,
} from './panel-controls';
import { RulesThicknessLine } from './rules-thickness-line';
import { BEND_RELIEF_PICTOGRAMS, CORNER_RELIEF_PICTOGRAMS, type BendDefaults } from './sheet-metal-rules-panel';

/** The rows that take picks: the edge the flange grows from, and what it runs up to. */
export type FlangeRow = 'edge' | 'target';

/** How the new wall's length is given: typed, or up to a plane or a face. */
export type FlangeEndType = 'blind' | 'upto';

/** The bend relief the dialog offers: the rules' own, or one of this statement's. */
type ReliefChoice = 'rules' | BendRelief;

/** The corner relief the dialog offers: the rules' own, or one of this statement's. */
type CornerChoice = 'rules' | CornerRelief;

/** What the dialog shows of the part's rules: the thickness as stated, what they give a bend, and their gap. */
export type FlangeRulesShown = { thickness: string; bend: BendDefaults; gap: number | null };

/** The form's values as the requests carry them — the length null for a flange that runs up to its target — or the message keeping them back. */
export type FlangeRead = (FlangeOptionValues & { length: ValueExpr | null }) | { error: string };

/** The length a new flange opens with, in mm; a document in another unit opens on its nearest round number. */
const DEFAULT_LENGTH_MM = 20;

/** The bend angle a statement leaves out. */
export const DEFAULT_ANGLE = 90;

/** Where the plane of the picked edge stands in the Position drawings. */
const EDGE_PLANE = 'M17 1V23';

/**
 * The positions, each a cross-section of the wall and its flange against
 * the plane of the picked edge, dashed: the flange's outer face in it, its
 * inner face in it, the bend starting at it.
 */
const POSITION_PICTOGRAMS: Record<FlangePosition, string> = {
  'material-inside': pictogram('M3 16H11A2 2 0 0 0 13 14V4H17V14A6 6 0 0 1 11 20H3Z', EDGE_PLANE),
  'material-outside': pictogram('M3 16H15A2 2 0 0 0 17 14V4H21V14A6 6 0 0 1 15 20H3Z', EDGE_PLANE),
  'bend-outside': pictogram('M3 16H17A2 2 0 0 0 19 14V4H23V14A6 6 0 0 1 17 20H3Z', EDGE_PLANE),
};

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

/**
 * The sheet metal Flange dialog — `flange(length, edge)`, a wall along a
 * straight edge of an existing wall, joined to it by a bend. Its rows:
 *
 * - **Add / New** ({@link OpTabs}): the wall joined to the part, or kept
 *   with its bend as a part of its own;
 * - **Edge** ({@link FlangeEdgeRow}), the edges the flange grows from;
 * - **Length**, typed (Blind) or found by a target (Up to: a plane or a
 *   face, {@link FlangeTargetRow}, shown in place of the field);
 * - **Angle** and **Flip**, the bend's angle and its side;
 * - **Position**, where the flange sits against the plane of the edge, and
 *   **Measure from**, what the length is measured from — off show beside an
 *   up-to target, which says where the wall ends;
 * - **Width**: a select of the five placements with the fields each is told
 *   by ({@link PLACEMENT_DIMENSIONS}), on every edge alike;
 * - **Gap** and **Mitre**, with several edges: the gap left where two walls
 *   meet at a corner, and whether they meet mitred or end square;
 * - **Override rules**, a group that opens on this bend's own radius,
 *   K-factor, bend relief and corner relief; a field left blank shows what
 *   the part's rules give and writes nothing;
 * - the thickness as the part's rules state it, with a link to the Rules
 *   dialog ({@link RulesThicknessLine}).
 *
 * The dialog opens with Edge armed; Up to is armed by a switch to it or a
 * click on it. `viewer` is the Up to row's, which shows the origin planes
 * while it is armed.
 */
export class FlangePanel extends OperandRowPanel<never, FlangeRow> {
  /** The Width select moved off `from`: the service converts the fields so the flange stays where it is; a change follows. */
  onPlacementChange?: (from: FlangePlacementKind) => void;
  /** The link beside the thickness: open the part's Rules dialog. */
  onEditRules?: () => void;

  readonly edge: FlangeEdgeRow;
  readonly target: FlangeTargetRow;
  private readonly tabs: OpTabs<'new'>;
  private readonly endTabs: ChoiceTabs<FlangeEndType>;
  private readonly positionTabs: ChoiceTabs<FlangePosition>;
  private readonly fromTabs: ChoiceTabs<FlangeMeasure>;
  private readonly reliefTabs: ChoiceDropdown<ReliefChoice>;
  private readonly cornerChoice: ChoiceDropdown<CornerChoice>;
  private readonly gapField: ExpressionField;
  private readonly miterToggle: HTMLInputElement;
  /** Edit mode: the statement states a gap or square ends, which the dialog shows whatever the edges. */
  private statesCorners = false;
  private readonly lengthField: ExpressionField;
  private readonly angleField: ExpressionField;
  private readonly flipToggle: HTMLInputElement;
  private readonly placementSelect: HTMLSelectElement;
  private readonly dimensionFields: Record<FlangeDimension, ExpressionField>;
  private readonly overrideToggle: HTMLInputElement;
  private readonly radiusField: ExpressionField;
  private readonly kFactorField: ExpressionField;
  private readonly reliefDepthField: ExpressionField;
  private readonly reliefWidthField: ExpressionField;
  private readonly rulesLine: RulesThicknessLine;
  /** The placement the select stood on before its last change. */
  private shownPlacement: FlangePlacementKind = 'full';

  constructor(container: HTMLElement, viewer: Viewer) {
    const field = (role: string, label: string, title: string, attrs: string) => `
          <label data-role="${role}-wrap" class="flex flex-col gap-1.5 flex-1 min-w-0" title="${title}">
            <span class="text-base-content/70">${label}</span>
            <input data-role="${role}" type="number" ${attrs} class="input input-sm input-bordered w-full text-xs" />
          </label>`;
    super(container, {
      id: 'flange',
      title: 'Flange',
      editTitle: 'Edit flange',
      rows: [],
      bodyHtml: `
        <div data-role="tabs" class="join w-full"></div>
        <div data-role="edge-slot"></div>
        <div class="flex flex-col gap-1.5">
          <span class="text-base-content/70">Length</span>
          <div data-role="end-tabs" class="join w-full"></div>
          <input data-role="length" data-unit="length" type="number" step="1" min="0" value="${DEFAULT_LENGTH_MM}"
            title="How long the new wall is, from what Measure from says — flange(length, edge)"
            class="input input-sm input-bordered w-full text-xs" />
        </div>
        <div data-role="target-slot"></div>
        <div class="flex items-end gap-2">
          ${field('angle', 'Angle (°)', 'The bend angle, between 0 and 180 — .angle(deg)', `step="5" min="0" max="180" value="${DEFAULT_ANGLE}"`)}
          <label class="flex items-center justify-between gap-2 flex-1 min-w-0 h-8 cursor-pointer" title="Bend to the other side — .flip()">
            <span class="text-base-content/70">Flip</span>
            <input data-role="flip" type="checkbox" class="toggle toggle-sm toggle-primary" />
          </label>
        </div>
        <div class="flex flex-col gap-1.5">
          <span class="text-base-content/70">Position</span>
          <div data-role="position-tabs" class="join w-full"></div>
        </div>
        <div data-role="from-wrap" class="flex flex-col gap-1.5">
          <span class="text-base-content/70">Measure from</span>
          <div data-role="from-tabs" class="join w-full"></div>
        </div>
        <div class="flex flex-col gap-2 ${DIRECTION_GROUP_CLASSES.join(' ')}">
          <label class="flex flex-col gap-1.5" title="How much of the edge the flange takes, and where along it">
            <span class="text-base-content/70">Width</span>
            <select data-role="placement" class="select select-sm select-bordered w-full text-xs">
              ${PLACEMENTS.map(({ kind, label }) => `<option value="${kind}">${label}</option>`).join('')}
            </select>
          </label>
          <div data-role="dimension-rows" class="hidden gap-2">
            ${field('width', 'Width', 'How wide the flange is along the edge — .width(w)', 'data-unit="length" step="1" min="0"')}
            ${field('start', 'From start', 'The distance from the start of the edge to the flange — .offset(o), .inset(a, b)', 'data-unit="length" step="1" min="0"')}
            ${field('end', 'From end', 'The distance from the flange to the end of the edge — .offset(o, &quot;end&quot;), .inset(a, b)', 'data-unit="length" step="1" min="0"')}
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
                ${field('radius', 'Bend radius', 'The inside radius of this bend — .radius(r). Blank: the rules&#39;', 'data-unit="length" step="0.5" min="0"')}
                ${field('k-factor', 'K-factor', 'Where through the thickness this bend keeps its length — .kFactor(k). Blank: the rules&#39;', 'step="0.01" min="0" max="1"')}
              </div>
              <div class="flex flex-col gap-1.5">
                <span class="text-base-content/70">Bend relief</span>
                <div data-role="relief-choice"></div>
              </div>
              <div data-role="relief-size" class="hidden gap-2">
                ${field('relief-depth', 'Relief depth', 'How far the bend relief runs past the bend — .relief(type, { depth }). Blank: the rules&#39;', 'data-unit="length" step="0.5" min="0"')}
                ${field('relief-width', 'Relief width', 'The width of the bend relief — .relief(type, { width }). Blank: the rules&#39;', 'data-unit="length" step="0.5" min="0"')}
              </div>
              <div class="flex flex-col gap-1.5">
                <span class="text-base-content/70">Corner relief</span>
                <div data-role="corner-relief-choice"></div>
              </div>
            </div>
          </div>
        </div>
        ${RulesThicknessLine.html('A flange is as thick as the sheet metal rules of its part say')}
      `,
    });

    this.tabs = new OpTabs<'new'>(this.role('tabs'), [
      { op: 'add', label: 'Add', title: 'Join the flange to the wall it grows from — flange()' },
      { op: 'new', label: 'New', title: 'Keep the wall and its bend as a separate part — flange().new()' },
    ]);
    this.tabs.onChange = () => this.onChange?.();

    this.edge = this.armable('edge', new FlangeEdgeRow(this.role('edge-slot')));
    this.target = this.armable('target', new FlangeTargetRow(this.role('target-slot'), viewer));

    this.endTabs = new ChoiceTabs<FlangeEndType>(this.role('end-tabs'), [
      { key: 'blind', label: 'Blind', title: 'The wall is as long as the length says' },
      { key: 'upto', label: 'Up to', title: 'The wall ends on a plane or a face — .upTo(target)' },
    ], 'blind');
    this.endTabs.onChange = () => {
      this.syncEnd();
      // The switch is for picking the target: the next click is its.
      if (this.endType === 'upto') {
        this.armRow('target');
      }
      this.onChange?.();
    };

    this.positionTabs = new ChoiceTabs<FlangePosition>(this.role('position-tabs'), [
      {
        key: 'material-inside', label: 'Material inside', pictogram: POSITION_PICTOGRAMS['material-inside'],
        title: 'The outer face of the flange lies in the plane of the edge: the part keeps its overall size',
      },
      {
        key: 'material-outside', label: 'Material outside', pictogram: POSITION_PICTOGRAMS['material-outside'],
        title: 'The inner face of the flange lies in the plane of the edge — .position("material-outside")',
      },
      {
        key: 'bend-outside', label: 'Bend outside', pictogram: POSITION_PICTOGRAMS['bend-outside'],
        title: 'The bend starts at the plane of the edge, the wall untouched — .position("bend-outside")',
      },
    ], 'material-inside', { stacked: true });
    this.positionTabs.onChange = () => this.onChange?.();

    this.fromTabs = new ChoiceTabs<FlangeMeasure>(this.role('from-tabs'), [
      { key: 'outer', label: 'Outer', title: 'The length runs from the outer virtual corner of the bend' },
      { key: 'inner', label: 'Inner', title: 'The length runs from the inner virtual corner of the bend — .from("inner")' },
      { key: 'bend', label: 'Bend', title: 'The length runs from the end of the bend — .from("bend")' },
    ], 'outer');
    this.fromTabs.onChange = () => this.onChange?.();

    this.reliefTabs = new ChoiceDropdown<ReliefChoice>(this.role('relief-choice'), [
      { key: 'rules', label: 'From the rules', title: 'The bend relief the part\'s rules state' },
      { key: 'rectangle', label: 'Rectangle', title: 'A square-ended cut at each end of this bend — .relief("rectangle")', pictogram: BEND_RELIEF_PICTOGRAMS.rectangle },
      { key: 'obround', label: 'Obround', title: 'A round-ended cut at each end of this bend — .relief("obround")', pictogram: BEND_RELIEF_PICTOGRAMS.obround },
      { key: 'tear', label: 'Tear', title: 'A slit with no width at each end of this bend — .relief("tear")', pictogram: BEND_RELIEF_PICTOGRAMS.tear },
    ], 'rules');
    this.reliefTabs.onChange = () => {
      this.syncRelief();
      this.onChange?.();
    };

    this.cornerChoice = new ChoiceDropdown<CornerChoice>(this.role('corner-relief-choice'), [
      { key: 'rules', label: 'From the rules', title: 'The corner relief the part\'s rules state' },
      { key: 'square', label: 'Square', title: 'A square cut where this flange\'s bend meets another at a corner — .cornerRelief("square")', pictogram: CORNER_RELIEF_PICTOGRAMS.square },
      { key: 'round', label: 'Round', title: 'A round cut where this flange\'s bend meets another at a corner — .cornerRelief("round")', pictogram: CORNER_RELIEF_PICTOGRAMS.round },
      { key: 'closed', label: 'Closed', title: 'No cut: the walls meet the gap apart — .cornerRelief("closed")', pictogram: CORNER_RELIEF_PICTOGRAMS.closed },
    ], 'rules');
    this.cornerChoice.onChange = () => this.onChange?.();

    this.lengthField = this.valueField('length');
    this.angleField = this.valueField('angle');
    this.dimensionFields = {
      width: this.valueField('width'),
      start: this.valueField('start'),
      end: this.valueField('end'),
    };
    this.radiusField = this.valueField('radius');
    this.kFactorField = this.valueField('k-factor');
    this.reliefDepthField = this.valueField('relief-depth');
    this.reliefWidthField = this.valueField('relief-width');
    this.gapField = this.valueField('gap');
    this.miterToggle = this.role('miter');
    this.miterToggle.addEventListener('change', () => this.onChange?.());

    this.flipToggle = this.role('flip');
    this.flipToggle.addEventListener('change', () => this.onChange?.());
    this.overrideToggle = this.role('override-toggle');
    this.placementSelect = this.role('placement');
    this.placementSelect.addEventListener('change', () => {
      const from = this.shownPlacement;
      this.syncPlacement();
      this.onPlacementChange?.(from);
      this.onChange?.();
    });

    this.rulesLine = new RulesThicknessLine(this.body);
    this.rulesLine.onEditRules = () => this.onEditRules?.();
  }

  get op(): 'add' | 'new' {
    return this.tabs.op;
  }

  get endType(): FlangeEndType {
    return this.endTabs.value;
  }

  get placement(): FlangePlacementKind {
    return this.placementSelect.value as FlangePlacementKind;
  }

  /** Programmatic placement choice (a handle on the model that the placement on show cannot follow); no change event fires. */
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

  /**
   * What the dialog shows of the part's rules: the thickness they state
   * (`thickness`: empty where they state no readable number) and, in the
   * blank fields that override them, what they give this bend. Null: the
   * part states none.
   */
  setRules(rules: FlangeRulesShown | null): void {
    this.rulesLine.show(rules?.thickness ?? null);
    const unit = sceneUnit.current;
    const placeholder = (role: string, value: number | null | undefined) => {
      this.role<HTMLInputElement>(role).placeholder = typeof value === 'number' ? String(roundToUnitDecimals(value, unit)) : 'rules';
    };
    placeholder('radius', rules?.bend.radius);
    placeholder('relief-depth', rules?.bend.reliefDepth);
    placeholder('relief-width', rules?.bend.reliefWidth);
    placeholder('gap', rules?.gap);
    this.role<HTMLInputElement>('k-factor').placeholder = rules ? String(rules.bend.kFactor) : 'rules';
  }

  /**
   * Gap and Mitre are for flanges over several edges, or a statement that
   * states them: shown or not, as the service finds the edges.
   */
  setCornersShown(several: boolean): void {
    this.setShown('corners', several || this.statesCorners);
  }

  /**
   * The form's values, or the message of the first field that keeps them
   * back. A blank angle, radius, K-factor, relief size or gap writes
   * nothing; a field of the placement on show must be given. Beside an
   * up-to target there is no length, and the measure is the default the
   * statement leaves out. Off show, Gap and Mitre write nothing.
   */
  read(): FlangeRead {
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
    // A dimension that does not read sets the message, so the zero standing in for it is never sent.
    const dimension = (name: FlangeDimension): ValueExpr =>
      take(this.dimensionFields[name], DIMENSIONS[name].label, DIMENSIONS[name].range, true) ?? 0;
    const blind = this.endType === 'blind';
    const corners = this.isShown('corners');
    const values: FlangeOptionValues & { length: ValueExpr | null } = {
      op: this.tabs.op,
      length: blind ? take(this.lengthField, 'length', { min: 0, exclusive: true }, true) : null,
      angle: take(this.angleField, 'angle', { min: 0, max: 180 }),
      flip: this.flipToggle.checked,
      position: this.positionTabs.value,
      from: blind ? this.fromTabs.value : 'outer',
      radius: take(this.radiusField, 'bend radius', { min: 0, exclusive: true }),
      kFactor: take(this.kFactorField, 'K-factor', { min: 0, max: 1 }),
      placement: this.readPlacement(dimension),
      relief: this.readRelief(take),
      miter: corners ? this.miterToggle.checked : true,
      gap: corners ? take(this.gapField, 'gap', { min: 0, exclusive: true }) : null,
      cornerRelief: this.cornerChoice.value === 'rules' ? null : this.cornerChoice.value,
    };
    if (error !== null) {
      return { error };
    }
    const newVariables = collectNewVariables(taken);
    return { ...values, ...(newVariables ? { newVariables } : {}) };
  }

  /** Edit mode: every option as the statement writes it; the group of overrides opens when it holds one. */
  seedOptions(parsed: ParsedFeatureOf<'flange'>): void {
    this.tabs.setOp(parsed.op);
    this.endTabs.setValue(parsed.upToText === null ? 'blind' : 'upto');
    this.lengthField.setValue(parsed.lengthText ?? '');
    this.angleField.setValue(parsed.angleText ?? DEFAULT_ANGLE);
    this.flipToggle.checked = parsed.flip;
    this.positionTabs.setValue(parsed.position);
    this.fromTabs.setValue(parsed.from);
    const placement = parsed.placement;
    this.placementSelect.value = placement.kind;
    this.dimensionFields.width.setValue('widthText' in placement ? placement.widthText : '');
    this.dimensionFields.start.setValue(
      placement.kind === 'both' ? placement.startText : placement.kind === 'start' ? placement.offsetText : '');
    this.dimensionFields.end.setValue(
      placement.kind === 'both' ? placement.endText : placement.kind === 'end' ? placement.offsetText : '');
    this.radiusField.setValue(parsed.radiusText ?? '');
    this.kFactorField.setValue(parsed.kFactorText ?? '');
    this.reliefTabs.setValue(parsed.relief?.type ?? 'rules');
    this.reliefDepthField.setValue(parsed.relief?.depthText ?? '');
    this.reliefWidthField.setValue(parsed.relief?.widthText ?? '');
    this.cornerChoice.setValue(parsed.cornerRelief ?? 'rules');
    this.miterToggle.checked = parsed.miter;
    this.gapField.setValue(parsed.gapText ?? '');
    this.statesCorners = !parsed.miter || parsed.gapText !== null;
    this.overrideToggle.checked = parsed.radiusText !== null || parsed.kFactorText !== null || parsed.relief !== null
      || parsed.cornerRelief !== null;
    this.syncEnd();
    this.syncPlacement();
    this.syncRelief();
    this.setCornersShown(false);
  }

  /** Create mode: Add, a blind flange of the default length at 90°, the whole edge, every rule followed. */
  protected override resetOptions(): void {
    this.tabs.reset();
    this.endTabs.reset();
    this.lengthField.setValue(niceDefault(DEFAULT_LENGTH_MM, sceneUnit.current));
    this.angleField.setValue(DEFAULT_ANGLE);
    this.flipToggle.checked = false;
    this.positionTabs.reset();
    this.fromTabs.reset();
    this.placementSelect.value = 'full';
    this.reliefTabs.reset();
    this.cornerChoice.reset();
    this.miterToggle.checked = true;
    this.statesCorners = false;
    this.setShown('corners', false);
    for (const blank of [
      ...Object.values(this.dimensionFields), this.radiusField, this.kFactorField, this.reliefDepthField, this.reliefWidthField, this.gapField,
    ]) {
      blank.setValue('');
    }
    this.overrideToggle.checked = false;
    this.syncEnd();
    this.syncPlacement();
    this.syncRelief();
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

  /** This statement's own relief: none for the rules', a tear without sizes, else the type with the sizes given. */
  private readRelief(take: (field: ExpressionField, label: string, range: { min: number; exclusive?: boolean }) => ValueExpr | null): FlangeRelief | null {
    const type = this.reliefTabs.value;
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

  /** Blind shows the length and what it is measured from; Up to its target in their place. */
  private syncEnd(): void {
    const blind = this.endType === 'blind';
    this.role('length').classList.toggle('hidden', !blind);
    this.setShown('from-wrap', blind);
    this.setRowShown('target', !blind);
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

  /** A relief of this statement's own has sizes to give, unless it is a tear. */
  private syncRelief(): void {
    this.setShown('relief-size', this.reliefTabs.value === 'rectangle' || this.reliefTabs.value === 'obround');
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
