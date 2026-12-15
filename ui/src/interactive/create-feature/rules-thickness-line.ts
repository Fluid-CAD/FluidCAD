import type { SceneObjectRender } from '../../types';
import type { ExpressionField } from '../../ui/expression-field';
import { sceneUnit } from '../../units/scene-unit';
import { roundToUnitDecimals } from '../../units/units';

/** The thickness a rules row states, in the document's unit; empty when the row carries no number. */
export function statedThickness(rules: SceneObjectRender): string {
  const thickness: unknown = rules.object?.thickness;
  if (typeof thickness !== 'number' || !Number.isFinite(thickness)) {
    return '';
  }
  const unit = sceneUnit.current;
  return `${roundToUnitDecimals(thickness, unit)} ${unit}`;
}

/**
 * The line a sheet metal tool's dialog shows of the thickness: never a
 * field — the thickness is the rules' of the part — but what they state,
 * with a link to the Rules dialog. Built over the markup of {@link html},
 * which the panel lays out in its body.
 */
export class RulesThicknessLine {
  /** The link beside the thickness: open the part's Rules dialog. */
  onEditRules?: () => void;

  private readonly line: HTMLElement;
  private readonly value: HTMLElement;

  /** The line's markup, hidden until {@link show}; `title` says why the tool has no thickness of its own. */
  static html(title: string): string {
    return `
        <div data-role="rules-thickness" class="hidden items-center justify-between gap-2" title="${title}">
          <span><span class="text-base-content/70">Thickness</span> <span data-role="rules-thickness-value"></span></span>
          <button data-role="edit-rules" type="button" class="link link-primary text-xs shrink-0">Edit rules</button>
        </div>`;
  }

  constructor(body: HTMLElement) {
    this.line = body.querySelector<HTMLElement>('[data-role="rules-thickness"]')!;
    this.value = this.line.querySelector<HTMLElement>('[data-role="rules-thickness-value"]')!;
    this.line.querySelector('[data-role="edit-rules"]')!.addEventListener('click', () => this.onEditRules?.());
  }

  /**
   * Show the line: the thickness the rules state (`stated`, empty for rules
   * that state no readable number — the line still says where the thickness
   * comes from), or, for null, that the part has no rules.
   */
  show(stated: string | null): void {
    this.setShown(true);
    this.value.textContent = stated === null ? '— no rules' : stated ? `${stated} (rules)` : 'from the rules';
  }

  hide(): void {
    this.setShown(false);
  }

  private setShown(shown: boolean): void {
    // `.flex` outranks `.hidden` in the stylesheet — toggle both.
    this.line.classList.toggle('hidden', !shown);
    this.line.classList.toggle('flex', shown);
  }
}

/**
 * Where the thickness of a tool that can start a part comes from, which is
 * what its dialog shows of it: the rules of the part the statement lands
 * in (`rules`, with the thickness they state as text), the dialog's own
 * field while that part states none and Apply will write them (`field`),
 * or nothing at all — an existing statement in a part without rules
 * (`none`).
 */
export type TabThicknessSource =
  | { kind: 'rules'; text: string }
  | { kind: 'field' }
  | { kind: 'none' };

/**
 * The Thickness row of the tools that can start a part — the Tab, the
 * contour flange and the lofted flange: the part's rules, read only, on a
 * {@link RulesThicknessLine} with its link to the Rules dialog; or, while
 * the part states no rules, a Thickness field whose value Apply writes as
 * `sheetMetal(thickness)` ahead of the statement. Built over the markup of
 * {@link html}, on the field the panel made of its `thickness` input.
 */
export class RulesThicknessRow {
  /** The link beside the thickness: open the part's Rules dialog. */
  onEditRules?: () => void;

  private readonly line: RulesThicknessLine;
  private readonly wrap: HTMLElement;
  private fieldShown = false;

  /**
   * The row's markup: the rules' line and the field, for the tool `noun`
   * ("tab", "contour flange"); `fieldShown`: the field is on show until
   * {@link show} says otherwise.
   */
  static html(noun: string, fieldShown: boolean): string {
    return `
        ${RulesThicknessLine.html(`A ${noun} is as thick as the sheet metal rules of its part say`)}
        <label data-role="thickness-wrap" class="${fieldShown ? 'flex' : 'hidden'} flex-col gap-1.5"
          title="The thickness of the sheet — the part has no sheet metal rules yet, so Apply writes sheetMetal(thickness) ahead of the ${noun}">
          <span class="text-base-content/70">Thickness</span>
          <input data-role="thickness" type="number" step="0.5" min="0" placeholder="required"
            class="input input-sm input-bordered w-full text-xs" />
        </label>`;
  }

  /** `field`: the panel's value field over the row's `thickness` input. */
  constructor(body: HTMLElement, readonly field: ExpressionField) {
    this.line = new RulesThicknessLine(body);
    this.line.onEditRules = () => this.onEditRules?.();
    this.wrap = body.querySelector<HTMLElement>('[data-role="thickness-wrap"]')!;
  }

  /** Show the rules' line, or the field for `field`. */
  show(source: TabThicknessSource): void {
    this.fieldShown = source.kind === 'field';
    // `.flex` outranks `.hidden` in the stylesheet — toggle both.
    this.wrap.classList.toggle('hidden', !this.fieldShown);
    this.wrap.classList.toggle('flex', this.fieldShown);
    if (this.fieldShown) {
      this.line.hide();
    } else {
      this.line.show(source.kind === 'rules' ? source.text : null);
    }
  }

  /** Empty the field. */
  clear(): void {
    this.field.setValue('');
  }

  /**
   * The thickness the field gives while it is on show, as the statement
   * writes it; nothing while the rules give it; or the message keeping
   * Apply back. The rules statement goes to the top of the part, above
   * anything the dialog could declare for it, so a new variable is refused.
   */
  read(): { thickness?: string } | { error: string } {
    if (!this.fieldShown) {
      return {};
    }
    const read = this.field.read();
    if ('error' in read) {
      return { error: read.error === 'empty' ? 'Enter the thickness of the sheet.' : `Enter a valid thickness — ${read.error}.` };
    }
    if (typeof read.value === 'number' && read.value <= 0) {
      return { error: 'The thickness must be greater than 0.' };
    }
    if (read.newVariable) {
      return { error: `"${read.newVariable.name}" is not a variable of this part — enter a number or an existing variable.` };
    }
    return { thickness: String(read.value) };
  }
}
