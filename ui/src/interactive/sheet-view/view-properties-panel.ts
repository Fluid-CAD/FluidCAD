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

const LABEL = 'text-xs text-base-content/60';
const SELECT = 'select select-sm select-bordered w-full';

/**
 * The properties of the view selected on a sheet, docked where a feature's
 * dialog is (`PanelShell`): its name, scale, where it is seen from (a
 * `view()`) or the side of its parent it sits on (a projected view), hidden
 * lines, tangent edges, whether it draws the centerlines and center marks
 * of its model's cylinders by itself, the turn on the paper and the
 * configuration (a `view()`), and whether a projected view is lined up with
 * its parent.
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
    for (const input of [name, rotate]) {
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
    const projected = properties.parent !== null;
    this.shell.setTitle(projected ? 'Projected view' : 'View');
    this.shell.setIcon(iconUrl(projected ? 'projected-view' : 'view'));
    const name = this.role<HTMLInputElement>('name');
    if (typing !== name) {
      name.value = row.name;
    }
    this.role('model').textContent = properties.model ?? '—';
    this.scale.set(properties.scale);

    this.toggle('orientation-row', !projected);
    this.toggle('side-row', projected);
    this.toggle('rotate-row', !projected);
    this.toggle('aligned-row', projected);
    this.toggle('configuration-row', !projected && properties.configurations.length > 1);
    if (projected) {
      this.role<HTMLSelectElement>('side').value = properties.side ?? 'right';
      this.role<HTMLInputElement>('aligned').checked = properties.aligned;
    } else {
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
      mark.textContent = inherited ? `from ${parentName || 'its parent'}` : '';
      mark.title = inherited ? `This view has no ${INHERITED_AS[key]} of its own: it follows ${parentName || 'its parent'}. Change it here to give it one.` : '';
      mark.classList.toggle('hidden', !inherited);
      this.role(`${key}-inherit`).classList.toggle('hidden', !(projected && properties.own[key]));
    }
    this.shell.footer.querySelector<HTMLElement>('[data-role="position"]')!.textContent = properties.at ? `at ${ViewPropertiesPanel.mm(properties.at[0])}, ${ViewPropertiesPanel.mm(properties.at[1])}` : '';
    if (!this.shell.isVisible) {
      this.shell.show();
    }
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
