import { ICON_IMG_FALLBACK } from '../../ui/object-icons';
import { isShownOnBar, toolIndex, toolSlug } from '../../ui/quick-find/tool-index';
import { TOOLBAR_BTN_ACTIVE, TOOLBAR_BTN_BASE, TOOLBAR_BTN_ICON, TOOLBAR_BTN_LABEL } from '../../ui/toolbar-styles';

/**
 * What a dialog needs of the control it opens from: the click that toggles
 * it, the armed styling, the greyed state while the tool has nothing to work
 * on, and taking the control away with the dialog. A {@link FeatureButton}
 * on the bar is one; a cell of a toolbar dropdown (`ToolMenu`, the custom
 * features menu) is the other.
 */
export interface FeatureLauncher {
  onClick?: () => void;
  setActive(active: boolean): void;
  setDisabled(disabled: boolean): void;
  /**
   * Refuse the tool for a reason the control says in its tooltip, or lift
   * the refusal with null: a tool the part at hand cannot take (Translate
   * in a sheet metal part). Apart from {@link setDisabled}, which the
   * tool's own dialog keeps setting: the control is off while either holds.
   */
  setBlocked(reason: string | null): void;
  remove(): void;
}

/** A launcher on no surface: a service built with it opens only through its own `enter()`. */
export function detachedLauncher(): FeatureLauncher {
  return {
    setActive: () => {},
    setDisabled: () => {},
    setBlocked: () => {},
    remove: () => {},
  };
}

/**
 * The toolbar button every feature service registers: an icon with a muted
 * caption inside a daisyUI tooltip wrapper (which hides with the button so
 * no phantom toolbar gap), toggling armed styling. The service owns the
 * enter/exit toggle via `onClick`.
 *
 * The button also tracks its own visible/disabled/active state and emits
 * {@link onStateChange} on every transition, so another surface can mirror
 * it and delegate clicks straight back through {@link click} — every
 * service's coordination then runs unchanged whichever surface was clicked.
 */
export class FeatureButton implements FeatureLauncher {
  onClick?: () => void;
  /** Fired whenever `visible`, `disabled`, or `active` changes. */
  onStateChange?: () => void;

  private readonly button: HTMLButtonElement;
  private readonly wrap: HTMLElement;
  private readonly icon: string;
  private readonly label: string;
  private readonly tip: string;
  private _visible = true;
  private _disabled = false;
  /** Why the part at hand cannot take the tool ({@link setBlocked}); null while it can. */
  private blockedReason: string | null = null;
  private _active = false;
  /** Takes the button out of the Quick Find index ({@link remove}). */
  private readonly unindex: () => void;

  constructor(group: HTMLElement, opts: {
    icon: string;
    label: string;
    tip: string;
    ariaLabel: string;
    /** `data-tool` marker on the wrapper — an anchor for sibling buttons. */
    datasetTool?: string;
    /** Prepend to the group instead of appending (the Plane button). */
    prepend?: boolean;
  }) {
    this.icon = opts.icon;
    this.label = opts.label;
    this.tip = opts.tip;
    this.button = document.createElement('button');
    this.button.className = TOOLBAR_BTN_BASE;
    this.button.setAttribute('aria-label', opts.ariaLabel);
    this.button.innerHTML = `<img src="${opts.icon}" ${ICON_IMG_FALLBACK} class="${TOOLBAR_BTN_ICON}" alt="" /><span class="${TOOLBAR_BTN_LABEL}">${opts.label}</span>`;
    this.button.addEventListener('click', () => this.onClick?.());
    this.wrap = document.createElement('span');
    this.wrap.className = 'tooltip tooltip-bottom shrink-0';
    this.wrap.dataset.tip = opts.tip;
    if (opts.datasetTool) {
      this.wrap.dataset.tool = opts.datasetTool;
    }
    this.wrap.appendChild(this.button);
    if (opts.prepend) {
      group.prepend(this.wrap);
    } else {
      group.appendChild(this.wrap);
    }
    // Quick Find lists the button under `part:<tool>`, answering its live
    // state; a click from there is a click here.
    this.unindex = toolIndex.register({
      id: `part:${opts.datasetTool ?? toolSlug(opts.label)}`,
      label: opts.label,
      tip: opts.tip,
      bench: 'Part',
      iconSrc: opts.icon,
      isAvailable: () => isShownOnBar(this.wrap),
      isDisabled: () => this.disabled,
      disabledReason: () => this.blockedReason,
      isActive: () => this._active,
      run: () => this.click(),
    });
  }

  /** The button's icon URL, for surfaces that mirror the button. */
  get iconSrc(): string {
    return this.icon;
  }

  /** The button's caption, for surfaces that mirror the button. */
  get labelText(): string {
    return this.label;
  }

  get visible(): boolean {
    return this._visible;
  }

  get disabled(): boolean {
    return this._disabled || this.blockedReason !== null;
  }

  get active(): boolean {
    return this._active;
  }

  /**
   * Programmatically trigger the button: runs exactly what a toolbar click
   * would (enter/exit plus every `onEnter` hook in main.ts).
   */
  click(): void {
    this.button.click();
  }

  setDisabled(disabled: boolean): void {
    if (this._disabled === disabled) {
      return;
    }
    this._disabled = disabled;
    this.button.disabled = this.disabled;
    this.onStateChange?.();
  }

  setBlocked(reason: string | null): void {
    if (this.blockedReason === reason) {
      return;
    }
    this.blockedReason = reason;
    this.button.disabled = this.disabled;
    // The wrapper keeps its tooltip while the button is off: it says why.
    this.wrap.dataset.tip = reason ?? this.tip;
    this.onStateChange?.();
  }

  setActive(active: boolean): void {
    if (this._active === active) {
      return;
    }
    this._active = active;
    this.button.className = active ? TOOLBAR_BTN_ACTIVE : TOOLBAR_BTN_BASE;
    this.onStateChange?.();
  }

  setVisible(visible: boolean): void {
    if (this._visible === visible) {
      return;
    }
    this._visible = visible;
    this.wrap.classList.toggle('hidden', !visible);
    this.onStateChange?.();
  }

  /**
   * Hide (or restore) this button while a sketch is being edited — the
   * Finish Sketch button owns the create group then. It rides a separate
   * class from {@link setVisible} so the owning service's per-render
   * visibility updates keep flowing underneath: leaving sketch mode drops
   * back to whatever `visible` currently says.
   */
  setSketchHidden(hidden: boolean): void {
    this.wrap.classList.toggle('feature-sketch-hidden', hidden);
  }

  /** Take the button off its group for good (a feature its catalog no longer offers). */
  remove(): void {
    this.unindex();
    this.wrap.remove();
  }
}
