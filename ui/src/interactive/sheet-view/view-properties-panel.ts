import type { DrawingViewPropertyChanges } from '../../api';
import { iconUrl } from '../../ui/icon-url';
import { ICON_CLOSE } from '../../ui/icons';
import { PanelShell } from '../create-feature/panel-controls';
import type { DrawingRow } from './drawing-payload';
import { PanelClasses } from './panel-classes';
import { ScaleField } from './scale-field';
import { ViewGhost } from './view-drag';

export type ViewPropertiesEvents = {
  /** One property changed: what to write (null takes the view's own call off, back to what it inherits). */
  onSet(changes: DrawingViewPropertyChanges): void;
  /** "Aligned with parent" was switched. */
  onAlign(aligned: boolean): void;
  /** "Crop…" or "Add a break…": the shape to keep, or the strip to leave out, is drawn on the view with the mouse. */
  onTrim?(tool: 'crop' | 'break'): void;
  /** The name was changed. */
  onRename(name: string): void;
  onDelete(): void;
  /** Escape inside the panel: the view is let go. */
  onClose(): void;
};

const SIDES = ['above', 'below', 'left', 'right'] as const;
const TANGENT = [['solid', 'Solid'], ['phantom', 'Phantom'], ['hidden', 'Not drawn']] as const;
const INHERITABLE = ['scale', 'hiddenLines', 'tangentEdges', 'centerlines'] as const;
/** What a view follows its parent in, in words: "This view has no … of its own". */
const INHERITED_AS: Record<typeof INHERITABLE[number], string> = {
  scale: 'scale',
  hiddenLines: 'hidden lines setting',
  tangentEdges: 'tangent edges setting',
  centerlines: 'centerlines setting',
};
type Inheritable = typeof INHERITABLE[number];

/** A point the view is made by, as the panel lists it: the feature or the numbers it is, and whether it follows the model. */
export type ViewPanelPoint = { text: string; follows: boolean; title: string };

/** What the panel shows of a view: its title and icon, and which fields it has ({@link ViewPropertiesPanel.fieldsOf}). */
export type ViewPanelFields = {
  title: string;
  icon: string;
  orientation: boolean;
  rotate: boolean;
  configuration: boolean;
  side: boolean;
  aligned: boolean;
  label: boolean;
  direction: boolean;
  flip: boolean;
  hatch: boolean;
  radius: boolean;
  /** Where a section cuts, or a detail's centre, in words; null for a view that has neither. */
  through: { title: string; text: string; hint: string; points: ViewPanelPoint[] } | null;
  /** The kinds a section can be with the points its line has, its own among them; null for a view that is no section, and for one cut where the part's `section()` is. */
  kinds: { value: SectionKind; label: string }[] | null;
  /** Whether a half section says which half cuts. */
  half: boolean;
  /** Whether a section's line has points to take off: two or more of its own. */
  points: boolean;
  /** The part's `section()`s a section can cut along — those square to its parent; null when there is none to choose. */
  named: string[] | null;
  /** Whether the view can be cropped and broken: one that built. */
  trim: boolean;
};

type SectionKind = 'full' | 'half' | 'offset' | 'unfolded';
const KIND_LABELS: Record<SectionKind, string> = { full: 'Full', half: 'Half', offset: 'Offset', unfolded: 'Unfolded' };
/** How many points of a cutting line each kind takes, at the least and at the most. */
const KIND_POINTS: Record<SectionKind, [number, number]> = { full: [1, 2], half: [1, 2], offset: [2, Infinity], unfolded: [3, Infinity] };

const C = PanelClasses;
/** Which way a break shortens the view: across the sheet, or up it. */
const BREAK_ICONS = {
  horizontal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12h18"/><path d="M7 8l-4 4 4 4"/><path d="M17 8l4 4-4 4"/></svg>',
  vertical: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v18"/><path d="M8 7l4-4 4 4"/><path d="M8 17l4 4 4-4"/></svg>',
} as const;

/**
 * The properties of the view selected on a sheet, docked where a feature's
 * dialog is (`PanelShell`): its name, scale, where it is seen from (a
 * `view()`) or the side of its parent it sits on (a projected view), hidden
 * lines, tangent edges, whether it draws the centerlines and center marks
 * of its model's cylinders by itself, the turn on the paper and the
 * configuration (a `view()`), and whether a projected view is lined up with
 * its parent. A section view also has its letter, where it cuts, which way
 * a line through one point runs, its kind (full, half, offset, unfolded),
 * the part's `section()` it may cut along, the flip, its hatch and its
 * alignment; a detail view its letter and the radius of its circle; an
 * auxiliary view its flip and its alignment. Every view that built can be
 * cropped and broken from here: the shape and the strip are drawn on the
 * sheet, and the panel lists them, with each break's gap. Which fields a view
 * has is {@link ViewPropertiesPanel.fieldsOf}: one it does not have is not
 * shown.
 *
 * There is no Apply: each control writes its one change as it is made
 * ({@link ViewPropertiesEvents}), and the render that follows shows the
 * panel what the view is then. While a change is on its way the controls
 * are off ({@link setBusy}); a refusal is said under the panel
 * ({@link setMessage}).
 *
 * A projected view takes its scale, hidden lines, tangent edges and centerlines from its
 * parent unless its own statement sets them: such a value is marked
 * "from <parent>", changing it gives the view its own, and "Use parent's"
 * beside a value of its own takes that back.
 */
export class ViewPropertiesPanel {
  private readonly shell: PanelShell;
  private readonly fields: HTMLFieldSetElement;
  private readonly scale: ScaleField;
  private row: DrawingRow | null = null;
  private parentName = '';
  /** The hatch each section stated before it was switched off here, by its statement: what switching it back on writes. Kept while the page lives. */
  private readonly hatches = new Map<string, { angle: number; spacing: number }>();

  constructor(container: HTMLElement, private readonly events: ViewPropertiesEvents) {
    this.shell = new PanelShell(container, 'sheet-view-properties', 'View', iconUrl('view'), 'inside');
    this.shell.widen('wider');
    this.shell.onEscape = () => this.events.onClose();
    this.shell.header.insertAdjacentHTML('beforeend', `
      <span data-role="model" class="ml-auto min-w-0 truncate pl-2 ${C.LABEL}" title="The part this view draws"></span>
    `);
    const inherit = (key: Inheritable) => `
      <span class="flex items-center justify-end gap-1.5 min-w-0">
        <span data-role="${key}-inherited" class="hidden truncate ${C.NOTE}"></span>
        <button type="button" data-role="${key}-inherit" class="hidden ${C.LINK}">Use parent's</button>
      </span>`;
    // The remark stands between the label and the toggle, outside the label: its button is no part of the switch.
    const inheritedToggle = (key: 'hiddenLines' | 'centerlines', text: string, title = '') => `
      <div class="${C.TOGGLE_ROW}">
        <label for="sheet-view-${key}" class="${C.LABEL} shrink-0 cursor-pointer" title="${title}">${text}</label>
        <span class="flex items-center justify-end gap-2 min-w-0">
          ${inherit(key)}
          <input id="sheet-view-${key}" data-role="${key}" type="checkbox" class="${C.TOGGLE}" />
        </span>
      </div>`;
    this.shell.body.insertAdjacentHTML('beforeend', `
      <fieldset data-role="fields" class="${C.FIELDS}">
        <div class="${C.FIRST_GROUP}">
          <div class="flex gap-2">
            <label class="${C.FIELD} flex-1">
              <span class="${C.LABEL}">Name</span>
              <input data-role="name" type="text" spellcheck="false" class="${C.INPUT}" />
            </label>
            <label data-role="label-row" class="${C.FIELD} w-16 shrink-0" title="The letter the view is named with on the sheet. Empty: the next letter no section or detail has.">
              <span class="${C.LABEL}">Letter</span>
              <input data-role="label" type="text" spellcheck="false" maxlength="8" class="${C.INPUT}" />
            </label>
          </div>
          <label data-role="configuration-row" class="${C.FIELD}">
            <span class="${C.LABEL}">Configuration</span>
            <select data-role="configuration" class="${C.SELECT}"></select>
          </label>
          <div data-role="seen-row" class="flex gap-2">
            <label data-role="orientation-row" class="${C.FIELD} flex-1">
              <span class="${C.LABEL}">Orientation</span>
              <select data-role="orientation" class="${C.SELECT}"></select>
            </label>
            <label data-role="rotate-row" class="${C.FIELD} w-24 shrink-0" title="How far the view is turned on the paper, anticlockwise">
              <span class="${C.LABEL}">Rotation (°)</span>
              <input data-role="rotate" type="number" step="any" inputmode="decimal" class="${C.INPUT}" />
            </label>
          </div>
          <div class="${C.FIELD}">
            <div class="flex items-center justify-between gap-2"><span class="${C.LABEL}">Scale</span>${inherit('scale')}</div>
            <div data-role="scale-host"></div>
          </div>
          <label data-role="side-row" class="${C.FIELD}">
            <span class="${C.LABEL}">Side of its parent</span>
            <select data-role="side" class="${C.SELECT}">
              ${SIDES.map(side => `<option value="${side}">${side[0].toUpperCase()}${side.slice(1)}</option>`).join('')}
            </select>
          </label>
          <label data-role="aligned-row" class="${C.TOGGLE_ROW} cursor-pointer">
            <span class="${C.LABEL}">Aligned with parent</span>
            <input data-role="aligned" type="checkbox" class="${C.TOGGLE}" />
          </label>
        </div>
        <div data-role="through-group" class="${C.GROUP}">
          <span data-role="through-title" class="${C.HEADING}"></span>
          <label data-role="named-row" class="${C.FIELD}" title="Cut where a section() statement of the part cuts, and follow it when the part moves it. Only the ones square to the parent view are listed.">
            <span class="${C.LABEL}">Placed by</span>
            <select data-role="named" class="${C.SELECT}"></select>
          </label>
          <div data-role="through-row" class="flex flex-col gap-1">
            <span data-role="through-label" class="${C.LABEL}"></span>
            <ul data-role="through" class="flex flex-col"></ul>
            <span data-role="points-row" class="${C.NOTE}">Drag a point on the sheet to move it, or the mark between two to add one.</span>
          </div>
          <div data-role="cut-row" class="${C.PAIR}">
            <label data-role="kind-row" class="${C.FIELD}" title="What kind of cut the line makes. A full and a half section take a line through one point or two; an offset one is stepped through two points or more; an unfolded one follows a line with a bend, three points or more.">
              <span class="${C.LABEL}">Kind</span>
              <select data-role="kind" class="${C.SELECT}"></select>
            </label>
            <label data-role="direction-row" class="${C.FIELD}">
              <span class="${C.LABEL}">Direction</span>
              <select data-role="direction" class="${C.SELECT}">
                <option value="vertical">Upright</option>
                <option value="horizontal">Level</option>
              </select>
            </label>
            <label data-role="half-row" class="${C.FIELD} col-span-2">
              <span class="${C.LABEL}">Half that is cut</span>
              <select data-role="half" class="${C.SELECT}">
                <option value="end">Towards the line's end</option>
                <option value="start">Towards the line's start</option>
              </select>
            </label>
          </div>
          <label data-role="radius-row" class="${C.FIELD}">
            <span class="${C.LABEL}">Radius</span>
            <input data-role="radius" type="number" step="any" min="0" inputmode="decimal" class="${C.INPUT}" />
          </label>
          <label data-role="flip-row" class="${C.TOGGLE_ROW} cursor-pointer" title="Look the other way: the arrows turn round, and a section lined up with its parent moves to its other side.">
            <span class="${C.LABEL}">Flip direction</span>
            <input data-role="flip" type="checkbox" class="${C.TOGGLE}" />
          </label>
        </div>
        <div data-role="hatch-row" class="${C.GROUP}">
          <label class="${C.TOGGLE_ROW} cursor-pointer" title="Hatch the faces the section cuts">
            <span class="${C.HEADING}">Hatch</span>
            <input data-role="hatch" type="checkbox" class="${C.TOGGLE}" />
          </label>
          <div data-role="hatch-values" class="${C.PAIR}">
            <label class="${C.FIELD}">
              <span class="${C.LABEL}">Angle (°)</span>
              <input data-role="hatch-angle" type="number" step="any" inputmode="decimal" class="${C.INPUT}" />
            </label>
            <label class="${C.FIELD}">
              <span class="${C.LABEL}">Spacing (mm)</span>
              <input data-role="hatch-spacing" type="number" step="any" min="0" inputmode="decimal" class="${C.INPUT}" />
            </label>
          </div>
        </div>
        <div class="${C.GROUP}">
          <span class="${C.HEADING}">Edges</span>
          <div class="flex flex-col gap-1.5">
            ${inheritedToggle('hiddenLines', 'Hidden lines')}
            ${inheritedToggle('centerlines', 'Centerlines', "Draw the centerlines and center marks of the model's cylinders and holes. Off, only the ones written by hand are drawn.")}
          </div>
          <div class="${C.FIELD}">
            <div class="flex items-center justify-between gap-2"><span class="${C.LABEL}">Tangent edges</span>${inherit('tangentEdges')}</div>
            <select data-role="tangentEdges" class="${C.SELECT}" aria-label="Tangent edges">
              ${TANGENT.map(([key, label]) => `<option value="${key}">${label}</option>`).join('')}
            </select>
          </div>
        </div>
        <div data-role="crop-row" class="${C.LIST_GROUP}">
          <div class="${C.GROUP_HEAD}">
            <span class="${C.HEADING}">Crop</span>
            <button data-role="crop-draw" type="button" class="btn btn-xs font-medium" title="Draw what the view keeps: drag across it, or click two corners. Tab for a circle."></button>
          </div>
          <div data-role="crop-item" class="flex flex-col gap-1">
            <div class="${C.ITEM}">
              <span data-role="crop-text" class="flex-1 min-w-0 tabular-nums"></span>
              <button data-role="crop-remove" type="button" class="${C.ITEM_REMOVE}" title="Remove the crop: show the whole view again" aria-label="Remove the crop">${ICON_CLOSE}</button>
            </div>
            <label class="${C.TOGGLE_ROW} cursor-pointer" title="Draw a narrow line round what the view keeps">
              <span class="${C.LABEL}">Draw the boundary</span>
              <input data-role="crop-boundary" type="checkbox" class="${C.TOGGLE}" />
            </label>
          </div>
        </div>
        <div data-role="breaks-row" class="${C.LIST_GROUP}">
          <div class="${C.GROUP_HEAD}">
            <span class="${C.HEADING}">Breaks</span>
            <button data-role="break-add" type="button" class="btn btn-xs font-medium" title="Leave a strip of the view out and close it up: drag across the strip, or click where it starts and where it ends. Tab to shorten the view up the sheet.">Add break…</button>
          </div>
          <div data-role="break-list" class="${C.TABLE_FRAME}">
            <table class="${C.TABLE}">
              <thead class="${C.TABLE_HEAD}">
                <tr>
                  <th scope="col" class="w-8"><span class="sr-only">Direction</span></th>
                  <th scope="col" title="Where the strip left out starts, in the view's own coordinates">From</th>
                  <th scope="col" title="Where the strip left out ends, in the view's own coordinates">To</th>
                  <th scope="col" class="w-16" title="The blank left between the two sides, millimetres of paper">Gap (mm)</th>
                  <th scope="col" class="w-8"><span class="sr-only">Remove</span></th>
                </tr>
              </thead>
              <tbody data-role="breaks"></tbody>
            </table>
          </div>
        </div>
      </fieldset>
    `);
    this.shell.footer.insertAdjacentHTML('beforeend', `
      <span data-role="position" class="flex-1 min-w-0 truncate ${C.NOTE} tabular-nums" title="Where the view stands on the sheet, millimetres from its lower left corner"></span>
      <button data-role="delete" type="button" class="btn btn-ghost btn-sm text-error">Delete</button>
    `);
    this.fields = this.role<HTMLFieldSetElement>('fields');
    this.scale = new ScaleField(this.role('scale-host'));
    this.scale.onChange = () => {
      const value = this.scale.value;
      if (value) {
        this.events.onSet({ scale: value });
      }
    };
    const name = this.role<HTMLInputElement>('name');
    name.addEventListener('change', () => {
      const next = name.value.trim();
      if (this.row && next !== '' && next !== this.row.name) {
        this.events.onRename(next);
      } else if (this.row) {
        name.value = this.row.name;
      }
    });
    const rotate = this.role<HTMLInputElement>('rotate');
    rotate.addEventListener('change', () => {
      const degrees = Number(rotate.value);
      if (rotate.value.trim() !== '' && Number.isFinite(degrees) && degrees !== this.row?.properties?.rotate) {
        // No turn is no call: the statement loses its `.rotate()`.
        this.events.onSet({ rotate: degrees % 360 === 0 ? null : degrees });
      }
    });
    const label = this.role<HTMLInputElement>('label');
    label.addEventListener('change', () => {
      const next = label.value.trim();
      const own = this.row?.section ?? this.row?.detail;
      if (own && next !== own.label) {
        // Emptied: the drawing hands the view its letter again.
        this.events.onSet({ label: next === '' ? null : next });
      }
    });
    const radius = this.role<HTMLInputElement>('radius');
    radius.addEventListener('change', () => {
      const value = Number(radius.value);
      if (radius.value.trim() !== '' && Number.isFinite(value) && value > 0 && value !== this.row?.detail?.radius) {
        this.events.onSet({ radius: value });
      } else if (this.row?.detail?.radius != null) {
        radius.value = String(this.row.detail.radius);
      }
    });
    const hatchAngle = this.role<HTMLInputElement>('hatch-angle');
    const hatchSpacing = this.role<HTMLInputElement>('hatch-spacing');
    const hatchChanged = () => {
      const changes = ViewPropertiesPanel.hatchChange(this.row?.section?.hatch ?? null, hatchAngle.value, hatchSpacing.value);
      if (changes) {
        this.events.onSet(changes);
      } else {
        this.showHatch();
      }
    };
    hatchAngle.addEventListener('change', hatchChanged);
    hatchSpacing.addEventListener('change', hatchChanged);
    this.role<HTMLInputElement>('hatch').addEventListener('change', (event) => {
      const on = (event.target as HTMLInputElement).checked;
      const key = this.rowKey();
      const section = this.row?.section;
      if (!on) {
        // A pattern the statement states goes with the call that stated it: kept here, for switching the hatch back on.
        if (key && section?.ownHatch && section.hatch) {
          this.hatches.set(key, { ...section.hatch });
        }
        this.events.onSet({ hatch: false });
        return;
      }
      // On is the pattern it had before it was switched off here, else the sheet's own, which no call says.
      const kept = key ? this.hatches.get(key) : undefined;
      if (key) {
        this.hatches.delete(key);
      }
      this.events.onSet({ hatch: kept ?? null });
    });
    this.role<HTMLSelectElement>('kind').addEventListener('change', (event) => {
      this.events.onSet({ kind: (event.target as HTMLSelectElement).value as SectionKind });
    });
    this.role<HTMLSelectElement>('half').addEventListener('change', (event) => {
      this.events.onSet({ half: (event.target as HTMLSelectElement).value as 'end' | 'start' });
    });
    this.role<HTMLSelectElement>('named').addEventListener('change', (event) => {
      const value = (event.target as HTMLSelectElement).value;
      this.events.onSet({ section: value === '' ? null : value });
    });
    this.role('through').addEventListener('click', (event) => {
      const button = (event.target as HTMLElement).closest<HTMLElement>('[data-point-remove]');
      if (button) {
        this.events.onSet({ removeThrough: Number(button.dataset.pointRemove) });
      }
    });
    this.role('crop-draw').addEventListener('click', () => this.events.onTrim?.('crop'));
    this.role('crop-remove').addEventListener('click', () => this.events.onSet({ crop: null }));
    this.role<HTMLInputElement>('crop-boundary').addEventListener('change', (event) => {
      this.events.onSet({ cropBoundary: (event.target as HTMLInputElement).checked });
    });
    this.role('break-add').addEventListener('click', () => this.events.onTrim?.('break'));
    const breaks = this.role('breaks');
    breaks.addEventListener('click', (event) => {
      const button = (event.target as HTMLElement).closest<HTMLElement>('[data-break-remove]');
      if (button) {
        this.events.onSet({ removeBreak: Number(button.dataset.breakRemove) });
      }
    });
    breaks.addEventListener('change', (event) => {
      const input = event.target as HTMLInputElement;
      if (input.dataset.breakGap === undefined) {
        return;
      }
      const index = Number(input.dataset.breakGap);
      const was = this.row?.breaks?.[index];
      const value = Number(input.value);
      if (input.value.trim() === '') {
        // Emptied: the sheet's own gap again.
        this.events.onSet({ setBreak: { index, gap: null } });
      } else if (Number.isFinite(value) && value >= 0 && value !== was?.gap) {
        this.events.onSet({ setBreak: { index, gap: value } });
      } else if (was) {
        input.value = String(was.gap);
      }
    });
    breaks.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
        event.preventDefault();
        event.target.blur();
      }
    });
    this.role<HTMLInputElement>('flip').addEventListener('change', (event) => {
      this.events.onSet({ flip: (event.target as HTMLInputElement).checked });
    });
    this.role<HTMLSelectElement>('direction').addEventListener('change', (event) => {
      this.events.onSet({ direction: (event.target as HTMLSelectElement).value as 'vertical' | 'horizontal' });
    });
    for (const input of [name, rotate, label, radius, hatchAngle, hatchSpacing]) {
      input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          input.blur();
        }
      });
    }
    this.role<HTMLSelectElement>('orientation').addEventListener('change', (event) => {
      this.events.onSet({ orientation: (event.target as HTMLSelectElement).value });
    });
    this.role<HTMLSelectElement>('side').addEventListener('change', (event) => {
      this.events.onSet({ side: (event.target as HTMLSelectElement).value as typeof SIDES[number] });
    });
    this.role<HTMLInputElement>('hiddenLines').addEventListener('change', (event) => {
      this.events.onSet({ hiddenLines: (event.target as HTMLInputElement).checked });
    });
    this.role<HTMLInputElement>('centerlines').addEventListener('change', (event) => {
      this.events.onSet({ centerlines: (event.target as HTMLInputElement).checked });
    });
    this.role<HTMLSelectElement>('tangentEdges').addEventListener('change', (event) => {
      this.events.onSet({ tangentEdges: (event.target as HTMLSelectElement).value as 'solid' | 'phantom' | 'hidden' });
    });
    this.role<HTMLSelectElement>('configuration').addEventListener('change', (event) => {
      const value = (event.target as HTMLSelectElement).value;
      this.events.onSet({ configuration: value === 'Default' ? null : value });
    });
    this.role<HTMLInputElement>('aligned').addEventListener('change', (event) => {
      this.events.onAlign((event.target as HTMLInputElement).checked);
    });
    for (const key of INHERITABLE) {
      this.role(`${key}-inherit`).addEventListener('click', () => this.events.onSet({ [key]: null }));
    }
    this.shell.footer.querySelector('[data-role="delete"]')!.addEventListener('click', () => this.events.onDelete());
  }

  get isVisible(): boolean {
    return this.shell.isVisible;
  }

  /**
   * Show a view's row; `parentName` is the name of the view a projected
   * view is projected from. The same row again (a render of the same
   * view) keeps the panel as it is but for its values, and a message.
   */
  show(row: DrawingRow, parentName: string): void {
    const properties = row.properties;
    if (!properties) {
      this.hide();
      return;
    }
    // A field being typed in keeps what is typed while the view is drawn anew under it.
    const typing = document.activeElement instanceof HTMLInputElement && this.fields.contains(document.activeElement)
      && this.row?.sourceLocation?.line === row.sourceLocation?.line ? document.activeElement : null;
    this.row = row;
    this.parentName = parentName;
    const fields = ViewPropertiesPanel.fieldsOf(row);
    // A view made of another takes what it does not set from that one.
    const projected = properties.parent !== null;
    this.shell.setTitle(fields.title);
    this.shell.setIcon(iconUrl(fields.icon));
    const name = this.role<HTMLInputElement>('name');
    if (typing !== name) {
      name.value = row.name;
    }
    this.shell.header.querySelector<HTMLElement>('[data-role="model"]')!.textContent = properties.model ?? '';
    this.scale.set(properties.scale);

    this.toggle('seen-row', fields.orientation || fields.rotate);
    this.toggle('orientation-row', fields.orientation);
    this.toggle('side-row', fields.side);
    this.toggle('rotate-row', fields.rotate);
    this.toggle('aligned-row', fields.aligned);
    this.toggle('configuration-row', fields.configuration);
    this.toggle('label-row', fields.label);
    // What the view is cut, circled or folded by: a group of its own, there for a view that has any of it.
    this.toggle('through-group', fields.through !== null || fields.direction || fields.flip || fields.radius || fields.kinds !== null || fields.named !== null);
    this.role('through-title').textContent = row.section ? 'Cutting line' : fields.radius ? 'Boundary' : fields.through?.title ?? 'Direction';
    this.toggle('through-row', fields.through !== null && fields.through.points.length > 0);
    // Where the points are all the group has to say, its heading names them.
    this.toggle('through-label', row.section !== undefined || fields.radius);
    this.role('kind-row').classList.toggle('col-span-2', !fields.direction);
    this.toggle('cut-row', fields.kinds !== null || fields.direction || fields.half);
    this.toggle('direction-row', fields.direction);
    this.toggle('flip-row', fields.flip);
    this.toggle('hatch-row', fields.hatch);
    this.toggle('radius-row', fields.radius);
    this.toggle('points-row', fields.points);
    this.toggle('kind-row', fields.kinds !== null);
    this.toggle('half-row', fields.half);
    this.toggle('named-row', fields.named !== null);
    this.toggle('crop-row', fields.trim);
    this.toggle('breaks-row', fields.trim);
    if (fields.kinds !== null) {
      const kind = this.role<HTMLSelectElement>('kind');
      kind.replaceChildren(...fields.kinds.map(({ value, label }) => new Option(label, value)));
      kind.value = row.section!.kind;
    }
    if (fields.half) {
      this.role<HTMLSelectElement>('half').value = row.section!.half ?? 'end';
    }
    if (fields.named !== null) {
      const named = this.role<HTMLSelectElement>('named');
      named.replaceChildren(new Option('Its own points', ''), ...fields.named.map(name => new Option(`Part section: ${name}`, name)));
      named.value = row.section!.named ?? '';
    }
    if (fields.trim) {
      this.showTrim(row, typing);
    }
    if (fields.label) {
      const label = this.role<HTMLInputElement>('label');
      if (typing !== label) {
        label.value = (row.section ?? row.detail)?.label ?? '';
      }
    }
    if (fields.through !== null) {
      this.showPoints(fields.through, fields.points);
    }
    if (row.section) {
      this.role<HTMLSelectElement>('direction').value = row.section.direction ?? 'vertical';
      this.showHatch(typing);
    }
    if (fields.flip) {
      this.role<HTMLInputElement>('flip').checked = (row.section ?? row.auxiliary)!.flip;
    }
    if (fields.radius) {
      const radius = this.role<HTMLInputElement>('radius');
      if (typing !== radius) {
        radius.value = row.detail?.radius != null ? String(row.detail.radius) : '';
      }
    }
    if (fields.aligned) {
      this.role<HTMLInputElement>('aligned').checked = properties.aligned;
    }
    if (fields.side) {
      this.role<HTMLSelectElement>('side').value = properties.side ?? 'right';
    }
    if (fields.orientation) {
      const orientation = this.role<HTMLSelectElement>('orientation');
      const named = typeof properties.orientation === 'string' ? properties.orientation : null;
      const listed = named !== null && ViewGhost.ORIENTATIONS.includes(named);
      orientation.innerHTML = ViewGhost.ORIENTATIONS.map(key => `<option value="${key}">${key === 'iso' ? 'Isometric' : `${key[0].toUpperCase()}${key.slice(1)}`}</option>`).join('')
        // A plane's axes or a direction, which only the code states: shown, and left alone unless a named view is chosen.
        + (listed ? '' : '<option value="" disabled>As the code has it</option>');
      orientation.value = listed ? named! : '';
      const rotate = this.role<HTMLInputElement>('rotate');
      if (typing !== rotate) {
        rotate.value = String(properties.rotate);
      }
      const configuration = this.role<HTMLSelectElement>('configuration');
      configuration.replaceChildren(...properties.configurations.map((entry) => {
        const option = document.createElement('option');
        option.value = entry;
        option.textContent = entry;
        return option;
      }));
      configuration.value = properties.configuration;
    }
    this.role<HTMLInputElement>('hiddenLines').checked = properties.hiddenLines;
    this.role<HTMLSelectElement>('tangentEdges').value = properties.tangentEdges;
    this.role<HTMLInputElement>('centerlines').checked = properties.centerlines;
    for (const key of INHERITABLE) {
      const inherited = projected && !properties.own[key];
      const mark = this.role(`${key}-inherited`);
      const how = ViewPropertiesPanel.inheritance(row, key, parentName || 'its parent');
      mark.textContent = inherited ? how.mark : '';
      mark.title = inherited ? how.title : '';
      mark.classList.toggle('hidden', !inherited);
      const back = this.role(`${key}-inherit`);
      back.textContent = how.back;
      back.classList.toggle('hidden', !(projected && properties.own[key]));
    }
    // Where the statement's `.at()` is: the model's origin, or for a detail the centre of its circle.
    const square = row.detail?.rectangle?.boundary;
    const at = row.detail?.circle?.boundary.center ?? (square ? [(square.from[0] + square.to[0]) / 2, (square.from[1] + square.to[1]) / 2] : properties.at);
    this.shell.footer.querySelector<HTMLElement>('[data-role="position"]')!.textContent = at ? `at ${ViewPropertiesPanel.mm(at[0])}, ${ViewPropertiesPanel.mm(at[1])}` : '';
    if (!this.shell.isVisible) {
      this.shell.show();
    }
  }

  /** The picked row's statement, as what is remembered of it is kept under; null for a row no statement is known of. */
  private rowKey(): string | null {
    const location = this.row?.sourceLocation;
    return location ? `${location.filePath}:${location.line}` : null;
  }

  /** The points the view is made by, one a line: what each is, and that it follows the model where it does. `removable`: each can be taken off. */
  private showPoints(through: NonNullable<ViewPanelFields['through']>, removable: boolean): void {
    this.role('through-label').textContent = through.title;
    const list = this.role('through');
    list.title = through.hint;
    list.replaceChildren(...through.points.map((point, index) => {
      const item = document.createElement('li');
      item.className = C.ITEM;
      // Filled as its handle on the sheet is, for a point the model carries; a ring for one placed by hand.
      item.innerHTML = `
        <span class="size-2 shrink-0 rounded-full border border-primary ${point.follows ? 'bg-primary' : ''}" aria-hidden="true"></span>
        <span data-role="point-text" class="flex-1 min-w-0 truncate tabular-nums"></span>
        <span class="shrink-0 ${C.NOTE}">${point.follows ? 'follows the model' : 'placed by hand'}</span>
        ${removable ? `<button type="button" data-point-remove="${index}" class="${C.ITEM_REMOVE}" title="Take this point off the line" aria-label="Take point ${index + 1} off the line">${ICON_CLOSE}</button>` : ''}`;
      const text = item.querySelector<HTMLElement>('[data-role="point-text"]')!;
      text.textContent = point.text;
      text.title = point.title;
      return item;
    }));
  }

  /** The view's crop and its breaks: what it is cut to in words, and each break with its gap. A gap being typed keeps what is typed. */
  private showTrim(row: DrawingRow, typing: HTMLInputElement | null): void {
    const crop = row.crop;
    const mm = ViewPropertiesPanel.mm;
    this.role('crop-text').textContent = !crop ? ''
      : crop.kind === 'circle' ? `Circle, radius ${mm(crop.radius)}`
      : `Rectangle, ${mm(Math.abs(crop.to[0] - crop.from[0]))} × ${mm(Math.abs(crop.to[1] - crop.from[1]))}`;
    this.role('crop-draw').textContent = crop ? 'Redraw…' : 'Crop…';
    this.toggle('crop-item', crop !== undefined);
    this.role<HTMLInputElement>('crop-boundary').checked = crop?.boundary === true;
    const breaks = row.breaks ?? [];
    this.toggle('break-list', breaks.length > 0);
    const list = this.role('breaks');
    if (typing && list.contains(typing)) {
      return;
    }
    list.replaceChildren(...breaks.map((gone, index) => {
      const item = document.createElement('tr');
      item.dataset.break = String(index);
      item.title = 'Drag the break\'s two lines on the sheet to move them.';
      const way = gone.direction === 'horizontal' ? 'Across the sheet' : 'Up the sheet';
      const range = `${mm(gone.from)} to ${mm(gone.to)}`;
      item.innerHTML = `
        <td><span class="block text-base-content/65 [&>svg]:size-3.5" role="img" aria-label="${way}" title="${way}">${BREAK_ICONS[gone.direction]}</span></td>
        <td>${mm(gone.from)}</td>
        <td>${mm(gone.to)}</td>
        <td><input data-break-gap="${index}" type="number" step="any" min="0" inputmode="decimal" class="input input-xs input-bordered w-12 px-1.5" title="Empty: the sheet's own gap" aria-label="Gap of the break from ${range}, millimetres" /></td>
        <td><button type="button" data-break-remove="${index}" class="${C.ITEM_REMOVE}" title="Remove this break" aria-label="Remove the break from ${range}">${ICON_CLOSE}</button></td>`;
      item.querySelector<HTMLInputElement>('input')!.value = String(gone.gap);
      return item;
    }));
  }

  /** The hatch's controls as the picked section has it; a field being typed in keeps what is typed. */
  private showHatch(typing: HTMLInputElement | null = null): void {
    const hatch = this.row?.section?.hatch ?? null;
    this.role<HTMLInputElement>('hatch').checked = hatch !== null;
    this.toggle('hatch-values', hatch !== null);
    for (const [role, value] of [['hatch-angle', hatch?.angle], ['hatch-spacing', hatch?.spacing]] as const) {
      const input = this.role<HTMLInputElement>(role);
      if (typing !== input) {
        input.value = value === undefined ? '' : String(value);
      }
    }
  }

  /**
   * Which of the panel's fields a view has, by what its row is. A `view()`
   * has an orientation, a turn and a configuration; a projected view a
   * side and an alignment; a section its letter, its cutting line, a
   * direction while the line goes through one point, a flip, a hatch and
   * an alignment; a detail its letter and its circle. A field a kind does
   * not have is not shown. A view of a kind the page does not know has what
   * every view has: its name, scale, lines and centerlines.
   */
  static fieldsOf(row: DrawingRow): ViewPanelFields {
    const properties = row.properties!;
    const { section, detail, auxiliary } = row;
    const root = properties.parent === null && !section && !detail && !auxiliary;
    const projected = !root && !section && !detail && !auxiliary && properties.side !== null;
    const point = (given: { kind: 'point'; at: [number, number] } | { kind: 'reference'; reference: string }): string =>
      (given.kind === 'point' ? `${ViewPropertiesPanel.mm(given.at[0])}, ${ViewPropertiesPanel.mm(given.at[1])}` : ViewPropertiesPanel.referenceName(given.reference));
    const listed = (given: ({ kind: 'point'; at: [number, number] } | { kind: 'reference'; reference: string })[]): ViewPanelPoint[] => given.map(one => (one.kind === 'point'
      ? { text: point(one), follows: false, title: point(one) }
      : { text: ViewPropertiesPanel.featureOf(one.reference) ?? one.reference, follows: true, title: one.reference }));
    const anchored = (given: { kind: string }[]) => (given.some(one => one.kind === 'reference')
      ? 'A point named by the model follows it when the part changes. Drag it on the sheet to place it by hand instead.'
      : 'Placed by hand, in the parent view\'s plane. Drag it on the sheet to move it.');
    const named = section?.named ?? null;
    // The kinds the line's points allow, and the one it is whatever its points.
    const count = section?.through.length ?? 0;
    const kinds = section && named === null && count > 0
      ? (Object.keys(KIND_LABELS) as SectionKind[])
        .filter(kind => kind === section.kind || (count >= KIND_POINTS[kind][0] && count <= KIND_POINTS[kind][1]))
        .map(kind => ({ value: kind, label: KIND_LABELS[kind] }))
      : null;
    const sections = section ? [...new Set([...(section.sections ?? []), ...(named !== null ? [named] : [])])] : [];
    return {
      title: section ? 'Section view' : detail ? 'Detail view' : auxiliary ? 'Auxiliary view' : projected ? 'Projected view' : 'View',
      icon: section ? 'section-view' : detail ? 'detail-view' : auxiliary ? 'auxiliary-view' : projected ? 'projected-view' : 'view',
      orientation: root,
      rotate: root,
      configuration: root && properties.configurations.length > 1,
      side: projected,
      aligned: projected || section !== undefined || auxiliary !== undefined,
      label: section !== undefined || detail !== undefined,
      // A line through one point, and a stepped one, which runs one way and steps the other.
      direction: section !== undefined && named === null && (section.through.length === 1 || section.stepped === true),
      flip: section !== undefined || auxiliary !== undefined,
      hatch: section !== undefined,
      radius: detail !== undefined && detail.shape !== 'rectangle',
      through: section && named !== null
        ? { title: 'Cuts along', text: `the part's section ${named}`, hint: 'Where the part\'s own section() cuts: it follows the part. Choose "Its own points" to move it by hand.', points: [] }
        : section && section.through.length > 0
          ? { title: 'Cuts through', text: section.through.map(point).join(' → '), hint: anchored(section.through), points: listed(section.through) }
          : detail?.corners
            ? { title: 'Corners', text: detail.corners.map(point).join(' → '), hint: anchored(detail.corners), points: listed(detail.corners) }
            : detail?.center
              ? { title: 'Centre', text: point(detail.center), hint: anchored([detail.center]), points: listed([detail.center]) }
              : auxiliary && auxiliary.edge.length > 0
                ? { title: 'Folded about', text: auxiliary.edge.map(point).join(' → '), hint: 'The edge of the parent view this one looks square at.', points: listed(auxiliary.edge) }
                : null,
      kinds,
      half: section !== undefined && section.kind === 'half',
      points: section !== undefined && named === null && section.through.length > 1,
      named: sections.length > 0 ? sections : null,
      trim: row.status === 'ok' && row.view != null,
    };
  }

  /** A reference as the panel names it: the feature it is of, else what the statement says. */
  static referenceName(reference: string): string {
    return `${ViewPropertiesPanel.featureOf(reference) ?? reference} (follows the model)`;
  }

  /** The feature a reference is of; null for one that names none. */
  private static featureOf(reference: string): string | null {
    return /feature\('((?:[^'\\]|\\.)*)'\)/.exec(reference)?.[1] ?? null;
  }

  /**
   * What a change of the hatch's angle or spacing writes: both, as the
   * fields have them now, so the statement says the whole pattern. Null for
   * a value that is no angle or no spacing, and for what the section has
   * already.
   */
  static hatchChange(hatch: { angle: number; spacing: number } | null, angleText: string, spacingText: string): { hatch: { angle: number; spacing: number } } | null {
    const angle = Number(angleText);
    const spacing = Number(spacingText);
    if (angleText.trim() === '' || spacingText.trim() === '' || !Number.isFinite(angle) || !Number.isFinite(spacing) || spacing <= 0) {
      return null;
    }
    return hatch && hatch.angle === angle && hatch.spacing === spacing ? null : { hatch: { angle, spacing } };
  }

  /**
   * How a view made of another has a value it does not set, in words: its
   * parent's — but a section draws no hidden lines whatever its parent
   * does, and a detail is drawn at twice its parent's scale.
   */
  static inheritance(row: DrawingRow, key: Inheritable, parentName: string): { mark: string; title: string; back: string } {
    if (row.section && key === 'hiddenLines') {
      return { mark: 'off for a section', title: 'A section draws no edges behind the cut unless it is told to.', back: 'Default' };
    }
    if (row.detail && key === 'scale') {
      return { mark: `twice ${parentName}`, title: `This detail has no scale of its own: it is drawn at twice the scale of ${parentName}. Change it here to give it one.`, back: 'Twice parent\'s' };
    }
    return {
      mark: `from ${parentName}`,
      title: `This view has no ${INHERITED_AS[key]} of its own: it follows ${parentName}. Change it here to give it one.`,
      back: 'Use parent\'s',
    };
  }

  hide(): void {
    this.row = null;
    if (this.shell.isVisible) {
      this.shell.hide();
    }
    this.setBusy(false);
  }

  /** A change is on its way: the controls are off until it is answered. */
  setBusy(busy: boolean): void {
    this.fields.disabled = busy;
    this.shell.footer.querySelector<HTMLButtonElement>('[data-role="delete"]')!.disabled = busy;
  }

  /** Why the last change was refused, under the panel; null takes it away. */
  setMessage(text: string | null): void {
    this.shell.setMessage(text);
  }

  private role<T extends HTMLElement = HTMLElement>(name: string): T {
    return this.shell.body.querySelector<T>(`[data-role="${name}"]`)!;
  }

  private toggle(role: string, shown: boolean): void {
    // The attribute, not the class: the rows are flex, which a class of the same weight would not hide.
    this.role(role).hidden = !shown;
  }

  private static mm(value: number): string {
    return String(Math.round(value * 10) / 10);
  }
}
