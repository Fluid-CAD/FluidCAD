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
};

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
 * a line through one point runs, the flip, its hatch and its alignment; a
 * detail view its letter and the radius of its circle. Which fields a view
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
      // Off is said; on is the sheet's own hatch again, which no call says.
      this.events.onSet({ hatch: (event.target as HTMLInputElement).checked ? null : false });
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
      this.role<HTMLInputElement>('flip').checked = row.section.flip;
      this.showHatch(typing);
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
    const at = row.detail?.circle?.boundary.center ?? properties.at;
    this.shell.footer.querySelector<HTMLElement>('[data-role="position"]')!.textContent = at ? `at ${ViewPropertiesPanel.mm(at[0])}, ${ViewPropertiesPanel.mm(at[1])}` : '';
    if (!this.shell.isVisible) {
      this.shell.show();
    }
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
    const { section, detail } = row;
    const root = properties.parent === null && !section && !detail;
    const projected = !root && !section && !detail && properties.side !== null;
    const point = (given: { kind: 'point'; at: [number, number] } | { kind: 'reference'; reference: string }): string =>
      (given.kind === 'point' ? `${ViewPropertiesPanel.mm(given.at[0])}, ${ViewPropertiesPanel.mm(given.at[1])}` : ViewPropertiesPanel.referenceName(given.reference));
    const anchored = (given: { kind: string }[]) => (given.some(one => one.kind === 'reference')
      ? 'A point named by the model follows it when the part changes. Drag it on the sheet to place it by hand instead.'
      : 'Placed by hand, in the parent view\'s plane. Drag it on the sheet to move it.');
    return {
      title: section ? 'Section view' : detail ? 'Detail view' : projected ? 'Projected view' : 'View',
      icon: section ? 'section-view' : detail ? 'detail-view' : projected ? 'projected-view' : 'view',
      orientation: root,
      rotate: root,
      configuration: root && properties.configurations.length > 1,
      side: projected,
      aligned: projected || section !== undefined,
      label: section !== undefined || detail !== undefined,
      // A line through one point, and a stepped one, which runs one way and steps the other.
      direction: section !== undefined && (section.through.length === 1 || (section as { stepped?: boolean }).stepped === true),
      flip: section !== undefined,
      hatch: section !== undefined,
      radius: detail !== undefined,
      through: section && section.through.length > 0
        ? { title: 'Cuts through', text: section.through.map(point).join(' → '), hint: anchored(section.through) }
        : detail?.center
          ? { title: 'Centre', text: point(detail.center), hint: anchored([detail.center]) }
          : null,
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
