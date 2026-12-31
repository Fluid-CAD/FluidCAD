import { iconUrl } from '../../ui/icon-url';
import type { OptionButton } from '../../ui/controls';
import { PanelShell } from '../create-feature/panel-controls';
import { PartChoices } from './part-choices';
import { ScaleField, type ScaleValue } from './scale-field';
import { ViewGhost } from './view-drag';

/** A part a view can be inserted of: an export of a part file of the project. */
export type InsertPartChoice = {
  /** `<absPath>::<exportName>`. */
  key: string;
  /** The part's module, absolute. */
  file: string;
  exportName: string;
  kind: 'value' | 'factory';
  /** The name the part was given: what the views' rows say they draw. */
  partName: string;
  /** The file as the project lists it. */
  path: string;
  /** The part's picture (a `data:` URL the thumbnail renderer drew of its scan); none where it could not be drawn. */
  thumb?: string | null;
};

export type InsertViewEvents = {
  /** The part, the orientation or the scale changed. */
  onChange(): void;
  /** Cancel, or Escape inside the panel. */
  onCancel(): void;
};

const LABEL = 'text-xs text-base-content/60';
const SELECT = 'select select-sm select-bordered w-full';

/**
 * What the insert view tool asks while it is armed, docked where a
 * feature's dialog is: the part to draw, where it is seen from, and the
 * scale. Nothing is applied from here: a click on the sheet places the view
 * as the panel has it then.
 *
 * The part is chosen from a list of the project's parts, each its picture
 * and its name ({@link PartChoices}). They are listed as they are found
 * ({@link setParts}); until the one the sheet already draws is among them
 * the panel names it and says the project's parts are being listed.
 */
export class InsertViewPanel {
  private readonly shell: PanelShell;
  private readonly part: OptionButton<string>;
  /** What the part's list was last drawn from: a list that did not change is left be, open or not. */
  private listed = '';
  private readonly orientation: HTMLSelectElement;
  private readonly scaleField: ScaleField;
  private readonly status: HTMLElement;
  private parts: InsertPartChoice[] = [];
  /** The part's name to choose as soon as it is listed: the one the sheet's views draw. */
  private preferred: string | null = null;
  /** The file the part to choose is of, when known: of two parts of its name, the one of this file. */
  private preferredFile: string | null = null;
  /** With no part named: the stem of the file to prefer (a drawing `plate.drawing.js` is likely of `plate.part.js`). */
  private preferredStem: string | null = null;
  /** The user chose a part by hand: a longer list does not move the choice. */
  private chosen = false;

  constructor(container: HTMLElement, private readonly events: InsertViewEvents) {
    this.shell = new PanelShell(container, 'sheet-insert-view', 'Insert view', iconUrl('view'), 'inside');
    this.shell.widen('wide');
    this.shell.onEscape = () => this.events.onCancel();
    this.shell.body.insertAdjacentHTML('beforeend', `
      <div class="flex flex-col gap-1">
        <span class="${LABEL}">Part</span>
        <div data-role="part-host"></div>
      </div>
      <label class="flex flex-col gap-1">
        <span class="${LABEL}">Orientation</span>
        <select data-role="orientation" class="${SELECT}">
          ${ViewGhost.ORIENTATIONS.map(key => `<option value="${key}">${key === 'iso' ? 'Isometric' : `${key[0].toUpperCase()}${key.slice(1)}`}</option>`).join('')}
        </select>
      </label>
      <div class="flex flex-col gap-1">
        <span class="${LABEL}">Scale</span>
        <div data-role="scale-host"></div>
      </div>
      <p data-role="status" class="text-[11px] leading-snug text-base-content/55"></p>
    `);
    this.shell.footer.insertAdjacentHTML('beforeend', `
      <span class="flex-1 min-w-0 text-[11px] text-base-content/55">Click on the sheet to place it.</span>
      <button data-role="cancel" type="button" class="btn btn-ghost btn-sm">Cancel</button>
    `);
    const role = <T extends HTMLElement>(name: string) => this.shell.body.querySelector<T>(`[data-role="${name}"]`)!;
    this.part = PartChoices.button('Part', 'Choose a part…');
    this.part.element.dataset.role = 'part';
    role('part-host').appendChild(this.part.element);
    this.orientation = role<HTMLSelectElement>('orientation');
    this.status = role('status');
    this.scaleField = new ScaleField(role('scale-host'));
    this.scaleField.onChange = () => this.events.onChange();
    this.part.onChange = () => {
      this.chosen = true;
      this.events.onChange();
    };
    this.orientation.addEventListener('change', () => this.events.onChange());
    this.shell.footer.querySelector('[data-role="cancel"]')!.addEventListener('click', () => this.events.onCancel());
  }

  get isVisible(): boolean {
    return this.shell.isVisible;
  }

  /**
   * Open on `preferred` (a part's name, the one the sheet's views draw; null
   * for none) at `scale`, with no part listed yet. A sheet that draws
   * nothing yet opens on the part whose file is named as the drawing's is
   * (`stem`: `plate` for `plate.drawing.js`), when the project has one.
   * `file` is the module the preferred part is of, absolute, where the
   * drawing says it: two parts of the project may share a name.
   */
  show(preferred: string | null, scale: ScaleValue, stem: string | null = null, file: string | null = null): void {
    this.preferred = preferred;
    this.preferredFile = preferred === null ? null : file;
    this.preferredStem = preferred === null ? stem : null;
    this.chosen = false;
    this.parts = [];
    this.orientation.value = 'front';
    this.scaleField.set(scale);
    this.paint(true);
    this.shell.show();
  }

  hide(): void {
    this.part.close();
    if (this.shell.isVisible) {
      this.shell.hide();
    }
  }

  /** The parts found so far; `listing` while more may come. */
  setParts(parts: InsertPartChoice[], listing: boolean): void {
    this.parts = parts;
    this.paint(listing);
  }

  /** Why the click was refused, under the panel; null takes it away. */
  setMessage(text: string | null): void {
    this.shell.setMessage(text);
  }

  /** The part chosen; null while it is not listed yet. */
  get partChoice(): InsertPartChoice | null {
    const key = this.part.value;
    return this.parts.find(part => part.key === key) ?? null;
  }

  /** The name of the part chosen, or of the one waited for. */
  get partName(): string | null {
    return this.partChoice?.partName ?? this.preferred;
  }

  get orientationChoice(): string {
    return this.orientation.value;
  }

  /** The scale chosen; 1:1 while what is typed is none. */
  get scale(): ScaleValue {
    return this.scaleField.value ?? [1, 1];
  }

  private paint(listing: boolean): void {
    const before = this.chosen ? this.part.value ?? null : null;
    const kept = before !== null && this.parts.some(part => part.key === before) ? before : null;
    const named = (part: InsertPartChoice) => (part.path.split('/').pop() ?? part.path).replace(/\.(part|fluid)\.js$/, '');
    const wanted = kept
      ?? this.parts.find(part => part.partName === this.preferred && part.file === this.preferredFile)?.key
      // By its name alone once the list is whole, or with no file to tell it by: the part of that file may yet come.
      ?? (listing && this.preferredFile !== null ? undefined : this.parts.find(part => part.partName === this.preferred)?.key)
      ?? (this.preferredStem !== null ? this.parts.find(part => named(part) === this.preferredStem)?.key : undefined)
      ?? null;
    const items = PartChoices.items(this.parts);
    // The part the sheet draws is not listed yet: it is named meanwhile, and chosen when it comes.
    const waiting = wanted === null && listing && this.preferred !== null;
    if (waiting) {
      items.unshift({ value: '', label: this.preferred! });
    }
    const listed = JSON.stringify(items);
    if (listed !== this.listed) {
      this.listed = listed;
      this.part.setItems(items);
    }
    // With none to prefer, the first listed, as a select opens on its first option.
    this.part.setValue(wanted ?? (waiting ? '' : this.parts[0]?.key));
    this.status.textContent = listing ? 'Listing the project\'s parts…'
      : this.parts.length === 0 ? 'The project has no part to draw.' : '';
    this.status.hidden = this.status.textContent === '';
  }
}
