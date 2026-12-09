import type { SceneObjectRender } from '../../types';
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
