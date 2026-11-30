import { PanelShell } from './panel-controls';
import type { DialogWidth, EscapeScope } from './panel-controls';
import { ExpressionField } from '../../ui/expression-field';
import { applyUnitDefaults } from '../../units/apply-unit-defaults';
import { sceneUnit } from '../../units/scene-unit';

/**
 * What a change of a dialog's value says about itself: `continuous` while a
 * control is being dragged (a slider's track), so a dialog that previews on
 * every change can throttle a drag rather than debounce it.
 */
export type PanelChange = { continuous?: boolean };

/**
 * The base every create/edit feature dialog panel shares: the PanelShell with
 * its Escape wiring, the Apply / Exit buttons in the shell's pinned footer,
 * the preview/warnings/message/enable delegates, and the ExpressionField wiring (Enter
 * applies, typing fires change). Subclasses pass their body HTML — it renders
 * in the scrolling body under the title — and wire their controls off
 * `this.body`.
 */
export abstract class FeaturePanel {
  onChange?: (change?: PanelChange) => void;
  onApply?: () => void;
  onExit?: () => void;

  protected readonly shell: PanelShell;
  protected readonly body: HTMLDivElement;
  private readonly applyBtn: HTMLButtonElement;
  private readonly unsubscribeUnit: () => void;

  constructor(
    container: HTMLElement,
    opts: {
      id: string; title: string; icon: string; bodyHtml: string;
      /** Footer's dismiss label; 'Cancel' for the one-shot sketch tools. */
      exitLabel?: string;
      /**
       * Where Escape closes the dialog; `'anywhere'` (the default) also from
       * the viewport, since a pick moves focus out of it. The sketch-mode
       * dialogs pass `'inside'`: the sketch toolbar's Escape already exits
       * their tool, which closes them.
       */
      escape?: EscapeScope;
      /** A wider float for a dialog whose rows would crowd the default column. */
      width?: DialogWidth;
    },
  ) {
    this.shell = new PanelShell(container, opts.id, opts.title, opts.icon, opts.escape ?? 'anywhere');
    if (opts.width) {
      this.shell.widen(opts.width);
    }
    this.shell.onEscape = () => this.onExit?.();
    this.body = this.shell.body;
    this.body.insertAdjacentHTML('beforeend', opts.bodyHtml);
    this.shell.footer.insertAdjacentHTML('beforeend', `
      <button data-role="apply" class="btn btn-primary btn-sm flex-1">Apply</button>
      <button data-role="exit" class="btn btn-ghost btn-sm">${opts.exitLabel ?? 'Exit'}</button>
    `);
    // Length defaults are authored in mm; rewrite them for the document
    // unit now and whenever it changes — but never under an open dialog,
    // whose fields may hold the user's edit or an edit-mode seed.
    applyUnitDefaults(this.body);
    this.unsubscribeUnit = sceneUnit.subscribe(() => {
      if (!this.shell.isVisible) {
        applyUnitDefaults(this.body);
      }
    });
    this.applyBtn = this.shell.footer.querySelector('[data-role="apply"]')!;
    this.applyBtn.addEventListener('click', () => this.onApply?.());
    this.shell.footer.querySelector('[data-role="exit"]')!.addEventListener('click', () => this.onExit?.());
  }

  get isVisible(): boolean {
    return this.shell.isVisible;
  }

  hide(): void {
    this.shell.hide();
  }

  /** Remove the dialog from the page for good (a dialog built from data that changed). */
  destroy(): void {
    this.unsubscribeUnit();
    this.shell.destroy();
  }

  setPreview(text: string | null): void {
    this.shell.setPreview(text);
  }

  setMessage(text: string | null): void {
    this.shell.setMessage(text);
  }

  /** What the values would build with, short of what was asked, one line each; none hides them ({@link PanelShell.setWarnings}). */
  setWarnings(lines: readonly string[]): void {
    this.shell.setWarnings(lines);
  }

  setApplyEnabled(enabled: boolean): void {
    this.applyBtn.disabled = !enabled;
  }

  /** The body element carrying `data-role="name"`. */
  protected role<T extends HTMLElement = HTMLElement>(name: string): T {
    return this.body.querySelector<T>(`[data-role="${name}"]`)!;
  }

  /**
   * Wrap a dialog input in an ExpressionField wired to the panel: Enter
   * applies, typing fires change, and the field owns the input's keyboard
   * handling (variable dropdown, type="text" for identifiers).
   */
  protected enhance(role: string): ExpressionField {
    const input = this.role<HTMLInputElement>(role);
    const field = new ExpressionField(input);
    field.onSubmit = () => this.onApply?.();
    input.addEventListener('input', () => this.onChange?.());
    return field;
  }
}
