import type { DrawingAnnotationPropertyChanges } from '../../api';
import { iconUrl } from '../../ui/icon-url';
import { PanelShell } from '../create-feature/panel-controls';
import { AnnotationRows } from './annotation-rows';
import type { DrawingRow } from './drawing-payload';
import { PanelClasses } from './panel-classes';

export type AnnotationPropertiesEvents = {
  /** One property changed: what to write (null takes the statement's own call off, back to what it has without it). */
  onSet(changes: DrawingAnnotationPropertyChanges): void;
  /** The name was changed. */
  onRename(name: string): void;
  /** "Re-attach" of a dangling annotation. */
  onReattach(): void;
  onDelete(): void;
  /** Escape inside the panel: the annotation is let go. */
  onClose(): void;
};

const ORIENTATIONS = [['aligned', 'Aligned'], ['horizontal', 'Horizontal'], ['vertical', 'Vertical']] as const;
/** The most decimals a value is stated to (`.precision()`). */
const MOST_DECIMALS = 8;

const C = PanelClasses;

type Defaulted = 'precision' | 'orientation';

/**
 * The properties of the annotation selected on a sheet, docked where a
 * view's are (`PanelShell`): its name, and for a dimension how it measures
 * (a linear one across, up or along; an angle its sector or the one beside
 * it), how its value is stated (decimals, prefix, suffix) and where it
 * stands; for a note its text and its place. A centerline and a center mark
 * have a name and nothing else to set.
 *
 * As in a view's panel there is no Apply: each control writes its one
 * change as it is made ({@link AnnotationPropertiesEvents}), and the render
 * that follows shows the panel what the annotation is then. A value the
 * statement does not set itself is marked "default"; "Use default" beside
 * one it does set takes the call off. A value placed by hand has "Reset
 * position", which gives its place back to the sheet's own layout.
 *
 * A dangling annotation says why in the panel and offers "Re-attach".
 */
export class AnnotationPropertiesPanel {
  private readonly shell: PanelShell;
  private readonly fields: HTMLFieldSetElement;
  private row: DrawingRow | null = null;

  constructor(container: HTMLElement, private readonly events: AnnotationPropertiesEvents) {
    this.shell = new PanelShell(container, 'sheet-annotation-properties', 'Dimension', iconUrl('dimension'), 'inside');
    this.shell.widen('wider');
    this.shell.onEscape = () => this.events.onClose();
    const defaulted = (key: Defaulted) => `
      <span class="flex items-center gap-1.5 min-w-0">
        <span data-role="${key}-default" class="hidden truncate ${C.NOTE}">default</span>
        <button type="button" data-role="${key}-reset" class="hidden ${C.LINK}">Use default</button>
      </span>`;
    this.shell.body.insertAdjacentHTML('beforeend', `
      <fieldset data-role="fields" class="${C.FIELDS}">
        <div data-role="dangling" hidden class="flex flex-col gap-2 rounded-md border border-error/40 bg-error/10 px-3 py-2.5">
          <span data-role="dangling-reason" class="text-xs leading-snug text-base-content"></span>
          <button type="button" data-role="reattach" class="btn btn-sm btn-error btn-outline self-start">Re-attach</button>
        </div>
        <div class="${C.FIRST_GROUP}">
          <label class="${C.FIELD}">
            <span class="${C.LABEL}">Name</span>
            <input data-role="name" type="text" spellcheck="false" class="${C.INPUT}" />
          </label>
          <div data-role="view-row" class="flex items-baseline justify-between gap-3">
            <span class="${C.LABEL}">View</span>
            <span data-role="view" class="truncate"></span>
          </div>
          <label data-role="text-row" class="${C.FIELD}">
            <span class="${C.LABEL}">Text</span>
            <textarea data-role="text" rows="3" spellcheck="false" class="textarea textarea-sm textarea-bordered w-full leading-snug resize-y"></textarea>
          </label>
        </div>
        <div data-role="value-group" class="${C.GROUP}">
          <div class="flex items-baseline justify-between gap-3">
            <span class="${C.HEADING}">Value</span>
            <span data-role="value" class="truncate text-sm font-semibold tabular-nums"></span>
          </div>
          <div data-role="orientation-row" class="${C.FIELD}">
            <div class="flex items-center justify-between gap-2"><span class="${C.LABEL}">Measured</span>${defaulted('orientation')}</div>
            <select data-role="orientation" class="${C.SELECT}" aria-label="Measured">
              ${ORIENTATIONS.map(([key, label]) => `<option value="${key}">${label}</option>`).join('')}
            </select>
          </div>
          <label data-role="supplement-row" class="${C.TOGGLE_ROW} cursor-pointer" title="Measure the angle beside the one that holds both lines: what is left of 180°.">
            <span class="${C.LABEL}">Supplementary angle</span>
            <input data-role="supplement" type="checkbox" class="${C.TOGGLE}" />
          </label>
          <div data-role="precision-row" class="${C.FIELD}">
            <div class="flex items-center justify-between gap-2"><span class="${C.LABEL}">Decimals</span>${defaulted('precision')}</div>
            <input data-role="precision" type="number" min="0" max="${MOST_DECIMALS}" step="1" inputmode="numeric" class="${C.INPUT}" aria-label="Decimals" />
          </div>
          <div data-role="affix-row" class="${C.PAIR}">
            <label class="${C.FIELD}">
              <span class="${C.LABEL}">Prefix</span>
              <input data-role="prefix" type="text" spellcheck="false" placeholder="2× " class="${C.INPUT}" />
            </label>
            <label class="${C.FIELD}">
              <span class="${C.LABEL}">Suffix</span>
              <input data-role="suffix" type="text" spellcheck="false" placeholder=" H7" class="${C.INPUT}" />
            </label>
          </div>
        </div>
        <div data-role="position-row" class="${C.GROUP}">
          <div class="${C.GROUP_HEAD}">
            <span class="${C.HEADING}">Position</span>
            <button type="button" data-role="reset-position" class="btn btn-xs font-medium shrink-0">Reset</button>
          </div>
          <span data-role="position" class="${C.LABEL} tabular-nums"></span>
        </div>
      </fieldset>
    `);
    this.shell.footer.insertAdjacentHTML('beforeend', `
      <span class="flex-1"></span>
      <button data-role="delete" type="button" class="btn btn-ghost btn-sm text-error">Delete</button>
    `);
    this.fields = this.role<HTMLFieldSetElement>('fields');

    const name = this.role<HTMLInputElement>('name');
    name.addEventListener('change', () => {
      const next = name.value.trim();
      if (this.row && next !== '' && next !== this.row.name) {
        this.events.onRename(next);
      } else if (this.row) {
        name.value = this.row.name;
      }
    });
    this.role<HTMLSelectElement>('orientation').addEventListener('change', (event) => {
      this.events.onSet({ orientation: (event.target as HTMLSelectElement).value as typeof ORIENTATIONS[number][0] });
    });
    this.role<HTMLInputElement>('supplement').addEventListener('change', (event) => {
      this.events.onSet({ supplement: (event.target as HTMLInputElement).checked ? true : null });
    });
    const precision = this.role<HTMLInputElement>('precision');
    precision.addEventListener('change', () => {
      const decimals = Number(precision.value);
      const dimension = this.row?.dimension;
      if (precision.value.trim() === '' || !Number.isInteger(decimals) || decimals < 0 || decimals > MOST_DECIMALS) {
        precision.value = dimension ? String(dimension.precision) : '';
      } else if (dimension && (decimals !== dimension.precision || !dimension.own.precision)) {
        this.events.onSet({ precision: decimals });
      }
    });
    for (const affix of ['prefix', 'suffix'] as const) {
      const input = this.role<HTMLInputElement>(affix);
      input.addEventListener('change', () => {
        if (this.row?.dimension && input.value !== this.row.dimension[affix]) {
          // Nothing written is no call: the statement loses it.
          this.events.onSet({ [affix]: input.value === '' ? null : input.value });
        }
      });
    }
    const text = this.role<HTMLTextAreaElement>('text');
    text.addEventListener('change', () => {
      const next = text.value.replace(/\s+$/, '');
      if (this.row?.note && next.trim() !== '' && next !== this.row.note.text) {
        this.events.onSet({ text: next });
      } else if (this.row?.note) {
        text.value = this.row.note.text;
      }
    });
    for (const input of [name, precision, this.role<HTMLInputElement>('prefix'), this.role<HTMLInputElement>('suffix')]) {
      input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          input.blur();
        }
      });
    }
    // A note's lines are parted by Enter: Ctrl or Cmd with it writes the text.
    text.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        text.blur();
      }
    });
    this.role('precision-reset').addEventListener('click', () => this.events.onSet({ precision: null }));
    this.role('orientation-reset').addEventListener('click', () => this.events.onSet({ orientation: null }));
    this.role('reset-position').addEventListener('click', () => this.events.onSet({ labelAt: null }));
    this.role('reattach').addEventListener('click', () => this.events.onReattach());
    this.shell.footer.querySelector('[data-role="delete"]')!.addEventListener('click', () => this.events.onDelete());
  }

  get isVisible(): boolean {
    return this.shell.isVisible;
  }

  /** "Dimension", "Diameter", "Center mark" … and the icon its row wears. */
  static describe(row: DrawingRow): { title: string; icon: string } {
    const kind = row.dimension?.kind;
    if (row.kind === 'dimension') {
      return kind === 'diameter' ? { title: 'Diameter', icon: 'dimension-diameter' }
        : kind === 'radius' ? { title: 'Radius', icon: 'dimension-radius' }
        : kind === 'angle' ? { title: 'Angle', icon: 'dimension-angle' }
        : { title: 'Dimension', icon: 'dimension' };
    }
    return row.kind === 'centerline' ? { title: 'Centerline', icon: 'centerline' }
      : row.kind === 'center-mark' ? { title: 'Center mark', icon: 'center-mark' }
      : row.kind === 'note' ? { title: 'Note', icon: 'note' }
      : { title: 'Annotation', icon: 'dimension' };
  }

  /**
   * Show an annotation's row; `viewName` is the name of the view it is of
   * (empty for a note on its sheet). The same row again (a render of the
   * same annotation) keeps the panel as it is but for its values.
   */
  show(row: DrawingRow, viewName: string): void {
    if (!AnnotationRows.is(row)) {
      this.hide();
      return;
    }
    // A field being typed in keeps what is typed while the annotation is drawn anew under it.
    const active = document.activeElement;
    const typing = (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) && this.fields.contains(active)
      && this.row?.sourceLocation?.line === row.sourceLocation?.line ? active : null;
    this.row = row;
    const { dimension, note } = row;
    const described = AnnotationPropertiesPanel.describe(row);
    this.shell.setTitle(described.title);
    this.shell.setIcon(iconUrl(described.icon));
    const set = (role: string, value: string) => {
      const input = this.role<HTMLInputElement | HTMLTextAreaElement>(role);
      if (typing !== input) {
        input.value = value;
      }
    };
    set('name', row.name);

    const dangling = AnnotationRows.dangling(row);
    this.toggle('dangling', dangling);
    this.role('dangling-reason').textContent = row.message ?? 'Its reference names nothing to measure any more.';

    this.toggle('view-row', viewName !== '');
    this.role('view').textContent = viewName;
    this.toggle('value-group', dimension !== undefined);
    this.toggle('value', dimension !== undefined && dimension.text !== null);
    this.role('value').textContent = dimension?.text ?? '';

    const linear = dimension?.kind === 'linear';
    this.toggle('orientation-row', linear);
    if (linear) {
      this.role<HTMLSelectElement>('orientation').value = dimension.orientation ?? 'aligned';
      this.mark('orientation', dimension.own.orientation, 'This dimension measures along the line between what it measures, as a dimension does that says nothing else.');
    }
    this.toggle('supplement-row', dimension?.kind === 'angle');
    this.role<HTMLInputElement>('supplement').checked = dimension?.supplement === true;
    this.toggle('precision-row', dimension !== undefined);
    this.toggle('affix-row', dimension !== undefined);
    if (dimension) {
      set('precision', String(dimension.precision));
      this.mark('precision', dimension.own.precision, 'This dimension states its value to its unit\'s usual decimals, without the zeros that say nothing. Change it here to state every decimal.');
      set('prefix', dimension.prefix);
      set('suffix', dimension.suffix);
    }
    this.toggle('text-row', note !== undefined);
    if (note) {
      set('text', note.text);
    }

    const placed = dimension ? dimension.own.labelAt : note ? note.own.at : false;
    const at = dimension ? dimension.labelAt : note ? note.at : null;
    this.toggle('position-row', dimension !== undefined || note !== undefined);
    this.role('position').textContent = at === null ? ''
      : `${placed ? 'Placed by hand at' : 'Placed by the sheet at'} ${AnnotationPropertiesPanel.mm(at[0])}, ${AnnotationPropertiesPanel.mm(at[1])}`;
    const reset = this.role<HTMLButtonElement>('reset-position');
    reset.disabled = !placed;
    reset.title = placed
      ? 'Give the place back to the sheet: it is put clear of its view and of what is written beside it.'
      : 'It is where the sheet put it: drag it to place it by hand.';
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

  /** A value the statement sets itself offers "Use default"; one it does not is marked "default". */
  private mark(key: Defaulted, own: boolean, title: string): void {
    const mark = this.role(`${key}-default`);
    mark.classList.toggle('hidden', own);
    mark.title = own ? '' : title;
    this.role(`${key}-reset`).classList.toggle('hidden', !own);
  }

  private role<T extends HTMLElement = HTMLElement>(name: string): T {
    return this.shell.body.querySelector<T>(`[data-role="${name}"]`)!;
  }

  private toggle(role: string, shown: boolean): void {
    // The attribute, not the class: the rows are flex, which a class of the same weight would not hide.
    this.role(role).hidden = !shown;
  }

  private static mm(value: number): string {
    return String(Math.round(value * 100) / 100);
  }
}
