import type { DrawingViewPropertyChanges } from '../../api';
import { iconUrl } from '../../ui/icon-url';
import { PanelShell } from '../create-feature/panel-controls';
import type { DrawingRow } from './drawing-payload';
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
  through: { title: string; text: string; hint: string } | null;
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
const KIND_LABELS: Record<SectionKind, string> = { full: 'Full', half: 'Half', offset: 'Offset (stepped)', unfolded: 'Unfolded (aligned)' };
/** How many points of a cutting line each kind takes, at the least and at the most. */
const KIND_POINTS: Record<SectionKind, [number, number]> = { full: [1, 2], half: [1, 2], offset: [2, Infinity], unfolded: [3, Infinity] };

const LABEL = 'text-xs text-base-content/60';
const SELECT = 'select select-sm select-bordered w-full';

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
    this.shell.widen('wide');
    this.shell.onEscape = () => this.events.onClose();
    const inherit = (key: Inheritable) => `
      <span class="flex items-center gap-1.5 min-w-0">
        <span data-role="${key}-inherited" class="hidden truncate text-[11px] text-base-content/45"></span>
        <button type="button" data-role="${key}-inherit" class="hidden link link-hover text-[11px] text-primary shrink-0">Use parent's</button>
      </span>`;
    this.shell.body.insertAdjacentHTML('beforeend', `
      <fieldset data-role="fields" class="flex flex-col gap-3 min-w-0 border-0 p-0 m-0 disabled:opacity-60">
        <label class="flex flex-col gap-1">
          <span class="${LABEL}">Name</span>
          <input data-role="name" type="text" spellcheck="false" class="input input-sm input-bordered w-full" />
        </label>
        <div class="flex items-baseline justify-between gap-2">
          <span class="${LABEL}">Model</span>
          <span data-role="model" class="truncate text-base-content/85"></span>
        </div>
        <label data-role="label-row" class="flex flex-col gap-1" title="The letter the view is named with on the sheet. Empty: the next letter no section or detail has.">
          <span class="${LABEL}">Letter</span>
          <input data-role="label" type="text" spellcheck="false" maxlength="8" class="input input-sm input-bordered w-full" />
        </label>
        <div data-role="through-row" class="flex items-baseline justify-between gap-2">
          <span class="${LABEL} shrink-0" data-role="through-title">Cuts through</span>
          <span data-role="through" class="truncate text-base-content/85 text-right"></span>
        </div>
        <div data-role="points-row" class="flex items-center justify-between gap-2 -mt-2">
          <span class="text-[11px] text-base-content/45">Drag a point on the sheet, or the mark between two for one more.</span>
          <button type="button" data-role="point-remove" class="link link-hover text-[11px] text-primary shrink-0" title="Take the last point of the cutting line off">Remove last</button>
        </div>
        <label data-role="named-row" class="flex flex-col gap-1" title="Cut where a section() statement of the part cuts, and follow it when the part moves it. Only the ones square to the parent view are listed.">
          <span class="${LABEL}">From the part's section</span>
          <select data-role="named" class="${SELECT}"></select>
        </label>
        <label data-role="kind-row" class="flex flex-col gap-1" title="What kind of cut the line makes. A full and a half section take a line through one point or two; an offset one is stepped through two points or more; an unfolded one follows a line with a bend, three points or more.">
          <span class="${LABEL}">Kind</span>
          <select data-role="kind" class="${SELECT}"></select>
        </label>
        <label data-role="half-row" class="flex flex-col gap-1">
          <span class="${LABEL}">The half that is cut</span>
          <select data-role="half" class="${SELECT}">
            <option value="end">Towards the line's end</option>
            <option value="start">Towards the line's start</option>
          </select>
        </label>
        <label data-role="direction-row" class="flex flex-col gap-1">
          <span class="${LABEL}">Cutting line</span>
          <select data-role="direction" class="${SELECT}">
            <option value="vertical">Upright</option>
            <option value="horizontal">Level</option>
          </select>
        </label>
        <label data-role="flip-row" class="flex items-center gap-2 cursor-pointer" title="Look the other way: the arrows turn round, and a section lined up with its parent moves to its other side.">
          <input data-role="flip" type="checkbox" class="checkbox checkbox-sm checkbox-primary" />
          <span>Flip the direction it is seen in</span>
        </label>
        <label data-role="radius-row" class="flex flex-col gap-1">
          <span class="${LABEL}">Radius of the circle</span>
          <input data-role="radius" type="number" step="any" min="0" inputmode="decimal" class="input input-sm input-bordered w-full" />
        </label>
        <div class="flex flex-col gap-1">
          <div class="flex items-center justify-between gap-2"><span class="${LABEL}">Scale</span>${inherit('scale')}</div>
          <div data-role="scale-host"></div>
        </div>
        <label data-role="orientation-row" class="flex flex-col gap-1">
          <span class="${LABEL}">Orientation</span>
          <select data-role="orientation" class="${SELECT}"></select>
        </label>
        <label data-role="side-row" class="flex flex-col gap-1">
          <span class="${LABEL}">Side of its parent</span>
          <select data-role="side" class="${SELECT}">
            ${SIDES.map(side => `<option value="${side}">${side[0].toUpperCase()}${side.slice(1)}</option>`).join('')}
          </select>
        </label>
        <div class="flex items-center justify-between gap-2">
          <label class="flex items-center gap-2 cursor-pointer">
            <input data-role="hiddenLines" type="checkbox" class="checkbox checkbox-sm checkbox-primary" />
            <span>Hidden lines</span>
          </label>
          ${inherit('hiddenLines')}
        </div>
        <div class="flex flex-col gap-1">
          <div class="flex items-center justify-between gap-2"><span class="${LABEL}">Tangent edges</span>${inherit('tangentEdges')}</div>
          <select data-role="tangentEdges" class="${SELECT}">
            ${TANGENT.map(([key, label]) => `<option value="${key}">${label}</option>`).join('')}
          </select>
        </div>
        <div class="flex items-center justify-between gap-2">
          <label class="flex items-center gap-2 cursor-pointer" title="Draw the centerlines and center marks of the model's cylinders and holes. Off, only the ones written by hand are drawn.">
            <input data-role="centerlines" type="checkbox" class="checkbox checkbox-sm checkbox-primary" />
            <span>Centerlines</span>
          </label>
          ${inherit('centerlines')}
        </div>
        <label data-role="rotate-row" class="flex flex-col gap-1">
          <span class="${LABEL}">Rotation (degrees)</span>
          <input data-role="rotate" type="number" step="any" inputmode="decimal" class="input input-sm input-bordered w-full" />
        </label>
        <label data-role="configuration-row" class="flex flex-col gap-1">
          <span class="${LABEL}">Configuration</span>
          <select data-role="configuration" class="${SELECT}"></select>
        </label>
        <div data-role="hatch-row" class="flex flex-col gap-1.5">
          <label class="flex items-center gap-2 cursor-pointer">
            <input data-role="hatch" type="checkbox" class="checkbox checkbox-sm checkbox-primary" />
            <span>Hatch the cut faces</span>
          </label>
          <div data-role="hatch-values" class="grid grid-cols-2 gap-2">
            <label class="flex flex-col gap-1">
              <span class="${LABEL}">Angle (degrees)</span>
              <input data-role="hatch-angle" type="number" step="any" inputmode="decimal" class="input input-sm input-bordered w-full" />
            </label>
            <label class="flex flex-col gap-1">
              <span class="${LABEL}">Spacing (mm)</span>
              <input data-role="hatch-spacing" type="number" step="any" min="0" inputmode="decimal" class="input input-sm input-bordered w-full" />
            </label>
          </div>
        </div>
        <label data-role="aligned-row" class="flex items-center gap-2 cursor-pointer">
          <input data-role="aligned" type="checkbox" class="checkbox checkbox-sm checkbox-primary" />
          <span>Aligned with parent</span>
        </label>
        <div data-role="crop-row" class="flex flex-col gap-1.5 border-t border-base-content/10 pt-3">
          <div class="flex items-center justify-between gap-2">
            <span class="${LABEL} shrink-0">Crop</span>
            <span data-role="crop-text" class="truncate text-base-content/85 text-right"></span>
          </div>
          <div class="flex items-center gap-2">
            <button data-role="crop-draw" type="button" class="btn btn-sm flex-1" title="Draw what the view keeps: click two corners of a rectangle on it — Tab for a circle"></button>
            <button data-role="crop-remove" type="button" class="btn btn-ghost btn-sm" title="Show the whole view again">Remove crop</button>
          </div>
          <label data-role="crop-boundary-row" class="flex items-center gap-2 cursor-pointer" title="Draw a narrow line round what the view keeps">
            <input data-role="crop-boundary" type="checkbox" class="checkbox checkbox-sm checkbox-primary" />
            <span>Draw the boundary</span>
          </label>
        </div>
        <div data-role="breaks-row" class="flex flex-col gap-1.5">
          <div class="flex items-center justify-between gap-2">
            <span class="${LABEL} shrink-0">Breaks</span>
            <button data-role="break-add" type="button" class="btn btn-sm" title="Leave a strip of the view out and close it up: click where the strip starts and where it ends — Tab to shorten the view up the sheet">Add a break…</button>
          </div>
          <div data-role="breaks" class="flex flex-col gap-1.5"></div>
        </div>
      </fieldset>
    `);
    this.shell.footer.insertAdjacentHTML('beforeend', `
      <span data-role="position" class="flex-1 min-w-0 truncate text-[11px] text-base-content/50 tabular-nums"></span>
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
    this.role('point-remove').addEventListener('click', () => {
      const count = this.row?.section?.through.length ?? 0;
      if (count > 1) {
        this.events.onSet({ removeThrough: count - 1 });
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
    this.role('model').textContent = properties.model ?? '—';
    this.scale.set(properties.scale);

    this.toggle('orientation-row', fields.orientation);
    this.toggle('side-row', fields.side);
    this.toggle('rotate-row', fields.rotate);
    this.toggle('aligned-row', fields.aligned);
    this.toggle('configuration-row', fields.configuration);
    this.toggle('label-row', fields.label);
    this.toggle('through-row', fields.through !== null);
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
      named.replaceChildren(new Option('No — a line of its own', ''), ...fields.named.map(name => new Option(name, name)));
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
      this.role('through-title').textContent = fields.through.title;
      const through = this.role('through');
      through.textContent = fields.through.text;
      through.title = fields.through.hint;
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

  /** The view's crop and its breaks: what it is cut to in words, and each break with its gap. A gap being typed keeps what is typed. */
  private showTrim(row: DrawingRow, typing: HTMLInputElement | null): void {
    const crop = row.crop;
    const mm = ViewPropertiesPanel.mm;
    this.role('crop-text').textContent = !crop ? 'The whole view'
      : crop.kind === 'circle' ? `Circle · radius ${mm(crop.radius)}`
      : `Rectangle · ${mm(Math.abs(crop.to[0] - crop.from[0]))} × ${mm(Math.abs(crop.to[1] - crop.from[1]))}`;
    this.role('crop-draw').textContent = crop ? 'Crop again…' : 'Crop…';
    this.toggle('crop-remove', crop !== undefined);
    this.toggle('crop-boundary-row', crop !== undefined);
    this.role<HTMLInputElement>('crop-boundary').checked = crop?.boundary === true;
    const list = this.role('breaks');
    if (typing && list.contains(typing)) {
      return;
    }
    list.replaceChildren(...(row.breaks ?? []).map((gone, index) => {
      const item = document.createElement('div');
      item.className = 'flex items-center gap-2';
      item.dataset.break = String(index);
      item.innerHTML = `
        <span class="flex-1 min-w-0 truncate text-base-content/85" title="The strip left out, in the view's own coordinates. Drag its two lines on the sheet to move them."></span>
        <label class="flex items-center gap-1 shrink-0" title="The blank left between the two sides, millimetres of paper. Empty: the sheet's own.">
          <span class="${LABEL}">gap</span>
          <input data-break-gap="${index}" type="number" step="any" min="0" inputmode="decimal" class="input input-xs input-bordered w-14" />
        </label>
        <button type="button" data-break-remove="${index}" class="btn btn-ghost btn-xs btn-square text-error shrink-0" title="Remove this break" aria-label="Remove this break">✕</button>`;
      item.querySelector('span')!.textContent = `${gone.direction === 'horizontal' ? 'Across' : 'Up'} · ${mm(gone.from)} → ${mm(gone.to)}`;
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
        ? { title: 'Cuts along', text: `the part's section ${named}`, hint: 'Where the part\'s own section() cuts: it follows the part. Choose "a line of its own" below to move it by hand.' }
        : section && section.through.length > 0
          ? { title: 'Cuts through', text: section.through.map(point).join(' → '), hint: anchored(section.through) }
          : detail?.corners
            ? { title: 'Corners', text: detail.corners.map(point).join(' → '), hint: anchored(detail.corners) }
            : detail?.center
              ? { title: 'Centre', text: point(detail.center), hint: anchored([detail.center]) }
              : auxiliary && auxiliary.edge.length > 0
                ? { title: 'Folded about', text: auxiliary.edge.map(point).join(' → '), hint: 'The edge of the parent view this one looks square at.' }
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
    const feature = /feature\('((?:[^'\\]|\\.)*)'\)/.exec(reference)?.[1];
    return feature !== undefined ? `${feature} (follows the model)` : `${reference} (follows the model)`;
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
