/** `[paper, model]`: `[1, 2]` is 1:2. */
export type ScaleValue = [number, number];

const CUSTOM = 'custom';

/**
 * A view's scale as a control: the ratios a drawing is usually made at, and
 * "Custom…" for any other, which shows two numbers to type (paper : model).
 * `extra` are choices ahead of the ratios that are no ratio ("Auto"); their
 * keys come back from {@link choice} as they are.
 *
 * A native select and two number inputs in `host`; {@link onChange} is told
 * when the user settles on a ratio: a choice of the list at once, a typed
 * one when both numbers are positive and Enter is pressed or the pair of
 * fields is left.
 */
export class ScaleField {
  /** The ratios offered, larger than life first. */
  static readonly RATIOS: readonly ScaleValue[] = [
    [10, 1], [5, 1], [2, 1], [1, 1], [1, 2], [1, 5], [1, 10], [1, 20], [1, 50], [1, 100],
  ];

  onChange?: () => void;

  private readonly select: HTMLSelectElement;
  private readonly custom: HTMLElement;
  private readonly paper: HTMLInputElement;
  private readonly model: HTMLInputElement;
  /** The ratio last shown or told, as text: typing it again changes nothing. */
  private settled: string | null = null;

  constructor(host: HTMLElement, private readonly extra: readonly { key: string; label: string }[] = []) {
    host.insertAdjacentHTML('beforeend', `
      <select data-role="scale" class="select select-sm select-bordered w-full" aria-label="Scale">
        ${extra.map(choice => `<option value="${choice.key}">${choice.label}</option>`).join('')}
        ${ScaleField.RATIOS.map(ratio => `<option value="${ScaleField.text(ratio)}">${ScaleField.text(ratio)}</option>`).join('')}
        <option value="${CUSTOM}">Custom…</option>
      </select>
      <div data-role="scale-custom" class="hidden items-center gap-1.5 mt-1.5">
        <input data-role="scale-paper" type="number" min="0" step="any" inputmode="decimal" class="input input-sm input-bordered w-full min-w-0" aria-label="Scale, on the paper" />
        <span class="text-base-content/60">:</span>
        <input data-role="scale-model" type="number" min="0" step="any" inputmode="decimal" class="input input-sm input-bordered w-full min-w-0" aria-label="Scale, of the model" />
      </div>
    `);
    this.select = host.querySelector<HTMLSelectElement>('[data-role="scale"]')!;
    this.custom = host.querySelector<HTMLElement>('[data-role="scale-custom"]')!;
    this.paper = host.querySelector<HTMLInputElement>('[data-role="scale-paper"]')!;
    this.model = host.querySelector<HTMLInputElement>('[data-role="scale-model"]')!;
    this.select.addEventListener('change', () => {
      const custom = this.select.value === CUSTOM;
      this.showCustom(custom);
      if (custom) {
        // The numbers are to be typed: nothing is settled yet.
        this.paper.focus();
        this.paper.select();
        return;
      }
      this.onChange?.();
    });
    // Two numbers are one ratio: it is settled when Enter is pressed, or when the pair is left, not after the first of them.
    this.custom.addEventListener('focusout', (event) => {
      if (!this.custom.contains(event.relatedTarget as Node | null)) {
        this.settleCustom();
      }
    });
    for (const input of [this.paper, this.model]) {
      input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          this.settleCustom();
        }
      });
    }
  }

  /** Tell of the typed ratio, once: when it is a scale, and not the one told or shown last. */
  private settleCustom(): void {
    const value = this.value;
    if (this.select.value !== CUSTOM || !value) {
      return;
    }
    const text = ScaleField.text(value);
    if (text !== this.settled) {
      this.settled = text;
      this.onChange?.();
    }
  }

  /** "1:2". */
  static text(scale: ScaleValue): string {
    return `${ScaleField.number(scale[0])}:${ScaleField.number(scale[1])}`;
  }

  /** One of the extra choices' keys, while it is the one chosen; null while a ratio is. */
  get choice(): string | null {
    return this.extra.some(choice => choice.key === this.select.value) ? this.select.value : null;
  }

  /** The ratio chosen or typed; null for an extra choice, and for numbers that are no scale. */
  get value(): ScaleValue | null {
    if (this.choice !== null) {
      return null;
    }
    if (this.select.value !== CUSTOM) {
      const [paper, model] = this.select.value.split(':').map(Number);
      return [paper, model];
    }
    const paper = Number(this.paper.value);
    const model = Number(this.model.value);
    return paper > 0 && model > 0 && Number.isFinite(paper) && Number.isFinite(model) ? [paper, model] : null;
  }

  /** Show a ratio (one of the list as that choice, any other as typed numbers), or an extra choice by its key. No change is told. */
  set(value: ScaleValue | string): void {
    if (typeof value === 'string') {
      this.select.value = value;
      this.settled = null;
      this.showCustom(false);
      return;
    }
    const text = ScaleField.text(value);
    this.settled = text;
    const listed = ScaleField.RATIOS.some(ratio => ScaleField.text(ratio) === text);
    this.select.value = listed ? text : CUSTOM;
    this.paper.value = ScaleField.number(value[0]);
    this.model.value = ScaleField.number(value[1]);
    this.showCustom(!listed);
  }

  private showCustom(shown: boolean): void {
    this.custom.classList.toggle('hidden', !shown);
    this.custom.classList.toggle('flex', shown);
    this.custom.hidden = !shown;
  }

  private static number(value: number): string {
    return String(Math.round(value * 1e6) / 1e6);
  }
}
