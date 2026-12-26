// The solved-sketch constraint bar (sketch-rewrite P4): a floating row of
// constraint/dimension buttons below the main toolbar, replacing the legacy
// segment-conversion bar inside solved sketches. Dumb view — the service
// decides enablement and applies statements. Buttons are icon-only: the
// artwork comes from CONSTRAINT_KIND_ICONS (shared with the timeline rows)
// and `aria-label`/tooltip carry the name.
//
// Under the comfortable density (ui/density.ts) the bar holds only the
// buttons the current picks allow, and grows and shrinks with them: at a
// finger's size all fifteen are 700 px wide, most of an upright tablet, and
// a pick greys most of them. What is left out is still named, with its
// reason, in Quick Find. Under the compact density every button shows,
// greyed where it cannot be used.

import {
  CONSTRAINT_KIND_ICONS,
  CONSTRAINT_REMOVE_ICON,
  ICON_IMG_FALLBACK,
} from '../../ui/object-icons';
import type { ConstraintButtonId, ConstraintOption } from './legality';
import { currentDensity, onDensityChange } from '../../ui/density';
import { iconUrl } from '../../ui/icon-url';
import { toolIndex } from '../../ui/quick-find/tool-index';

const BUTTONS: { id: ConstraintButtonId; label: string }[] = [
  { id: 'coincident', label: 'Coincident' },
  { id: 'horizontal', label: 'Horizontal' },
  { id: 'vertical', label: 'Vertical' },
  { id: 'parallel', label: 'Parallel' },
  { id: 'perpendicular', label: 'Perpendicular' },
  { id: 'tangent', label: 'Tangent' },
  { id: 'equal', label: 'Equal' },
  { id: 'concentric', label: 'Concentric' },
  { id: 'collinear', label: 'Collinear' },
  { id: 'midpoint', label: 'Midpoint' },
  { id: 'symmetric', label: 'Symmetric' },
  { id: 'fix', label: 'Fix' },
  { id: 'dimension', label: 'Dimension' },
  { id: 'angle', label: 'Angle' },
];

/**
 * Letter chords for the constraint buttons, typed with nothing focused while
 * the bar is up. They share the sketch-mode ShortcutManager with the drawing
 * tools (`c` circle, `l` line, `p` polygon, `m` mirror, `f` fillet, `a`
 * arc…), so the kinds whose initial is taken use a two-letter chord; single
 * letters go to the kinds whose initial is free. `s` alone opens Quick Find
 * in every mode, so Symmetric is `sy`. Each chord fires the same path as a
 * click, and only while the button is enabled for the picks — otherwise the
 * key is not consumed at all.
 */
export const CONSTRAINT_SHORTCUTS: Record<ConstraintButtonId, string> = {
  coincident: 'cc',
  horizontal: 'h',
  vertical: 'v',
  parallel: 'pa',
  perpendicular: 'pe',
  tangent: 't',
  equal: 'e',
  concentric: 'cn',
  collinear: 'cl',
  midpoint: 'mp',
  symmetric: 'sy',
  fix: 'fx',
  dimension: 'd',
  angle: 'da',
};

/**
 * Button ids are constraint kinds, with one exception: `dimension` arms the
 * two-pick flow that ends in a distance/radius/diameter statement, so it
 * wears the distance artwork.
 */
function iconFor(id: ConstraintButtonId): string {
  return CONSTRAINT_KIND_ICONS[id === 'dimension' ? 'distance' : id];
}

// `comfortable:min-w-11`: under the comfortable density (ui/density.ts) the
// buttons are 44 px tall like every `btn-sm`, and as wide, where the icon and
// its padding alone made them 34.
const BTN_ENABLED = 'btn btn-ghost btn-sm px-1.5 comfortable:min-w-11 shrink-0';
const BTN_DISABLED = 'btn btn-ghost btn-sm px-1.5 comfortable:min-w-11 shrink-0 btn-disabled';
const BTN_ARMED = 'btn btn-soft btn-primary btn-sm px-1.5 comfortable:min-w-11 shrink-0';
/** The artwork carries its own colour, so disabling desaturates instead. */
const ICON_ENABLED = 'w-5 h-5 object-contain shrink-0';
const ICON_DISABLED = 'w-5 h-5 object-contain shrink-0 opacity-30 grayscale';

/**
 * How tall the bar is while it shows, published on its container as a length
 * and removed while it is hidden. Where the window is tight the bar wraps to
 * a second row when its buttons do not fit in one, and reaches down past
 * where a docked dialog starts: the dialog starts under it by this
 * (`.fluidcad-dialog-dock` in styles.css).
 */
export const CONSTRAINT_BAR_HEIGHT_VARIABLE = '--fluidcad-constraint-bar-height';

/**
 * Keep {@link CONSTRAINT_BAR_HEIGHT_VARIABLE} on `container` at the bar's
 * height, as it shows, hides and wraps, by the window's width or by the
 * buttons that come and go: the bar's own box is what is watched.
 */
function publishHeight(container: HTMLElement, bar: HTMLElement): void {
  // No observer (an old browser, a test's DOM): nothing is published, and a
  // dialog starts where it always did.
  if (typeof ResizeObserver === 'undefined') {
    return;
  }
  new ResizeObserver(() => {
    const height = Math.round(bar.getBoundingClientRect().height);
    if (height > 0) {
      container.style.setProperty(CONSTRAINT_BAR_HEIGHT_VARIABLE, `${height}px`);
    } else {
      container.style.removeProperty(CONSTRAINT_BAR_HEIGHT_VARIABLE);
    }
  }).observe(bar);
}

export class SolvedConstraintToolbar {
  /** Fired when an enabled constraint button is clicked. */
  onApply?: (id: ConstraintButtonId) => void;
  /** Fired when the delete button is clicked (a constraint badge is picked). */
  onDelete?: () => void;
  /** Fired when an enabled button is hovered/unhovered — the ghost preview. */
  onHoverButton?: (id: ConstraintButtonId | null) => void;

  private root: HTMLDivElement;
  private buttons = new Map<ConstraintButtonId, HTMLButtonElement>();
  /** The box each button and its tooltip are in: what is hidden to take a button off the bar. */
  private wrappers = new Map<ConstraintButtonId, HTMLDivElement>();
  private icons = new Map<ConstraintButtonId, HTMLImageElement>();
  private tooltips = new Map<ConstraintButtonId, HTMLDivElement>();
  private dividers: HTMLDivElement[] = [];
  private deleteWrapper: HTMLDivElement;
  private deleteBtn: HTMLButtonElement;
  private deleteIcon: HTMLImageElement;
  private deleteTip: HTMLDivElement;
  private options: ConstraintOption[] = [];
  private busy = false;
  private dimensionArmed = false;
  private deleteEnabled = false;
  private deleteLabel: string | null = null;
  /** Why Delete is disabled for the current picks, when there is a specific reason. */
  private deleteReason: string | null = null;
  /** The button {@link onHoverButton} last named, until it is told `null`. */
  private hovered: ConstraintButtonId | null = null;

  constructor(container: HTMLElement) {
    this.root = document.createElement('div');
    // Same overlay slot as the legacy conversion bar (the two never show
    // together — this one owns solved sketches). z below the navbar's 120.
    //
    // `tight:` (styles.css: the comfortable density, or a window narrower
    // than the desktop layout): centred on the scene, a bar of many buttons
    // reaches under the History column on one side and over the view sphere
    // on the other. There it lives in the band between the two instead, from
    // the History column's edge (`--fluidcad-tree-clear`, 0px while the
    // column is hidden) to 10 px short of the view sphere (80 px wide, 10 px
    // in from the scene's right edge), or of the pen mode button beside it
    // while there is one (`--fluidcad-pen-button-room`), centred in that band
    // and as wide as its buttons, and wraps to a second row where one does
    // not fit: every button stays in sight, which a bar that scrolled would
    // not give.
    this.root.className = 'absolute top-[106px] left-[calc(50%+var(--fluidcad-editor-width,0px)/2)] -translate-x-1/2 z-[110] '
      + 'panel-bg border border-base-content/10 rounded-md shadow-sm '
      + 'px-1.5 py-1 flex items-center gap-0.5 hidden '
      + 'tight:left-[calc(var(--fluidcad-scene-left,0px)+var(--fluidcad-tree-clear,0px)+12px)] '
      + 'tight:right-[calc(var(--fluidcad-scene-right,0px)+100px+var(--fluidcad-pen-button-room,0px))] '
      + 'tight:translate-x-0 tight:w-fit tight:mx-auto tight:flex-wrap tight:justify-center';

    for (const { id, label } of BUTTONS) {
      if (id === 'dimension') {
        this.root.appendChild(this.divider());
      }
      const { wrapper, btn, icon, tip } = this.button(iconFor(id), label);
      btn.addEventListener('click', () => {
        if (!btn.disabled) {
          this.onApply?.(id);
        }
      });
      btn.addEventListener('mouseenter', () => {
        if (!btn.disabled) {
          this.hover(id);
        }
      });
      btn.addEventListener('mouseleave', () => this.hover(null));
      this.root.appendChild(wrapper);
      this.buttons.set(id, btn);
      this.wrappers.set(id, wrapper);
      this.icons.set(id, icon);
      this.tooltips.set(id, tip);
    }

    this.root.appendChild(this.divider());
    const del = this.button(CONSTRAINT_REMOVE_ICON, 'Delete');
    del.btn.addEventListener('click', () => {
      if (!del.btn.disabled) {
        this.onDelete?.();
      }
    });
    this.root.appendChild(del.wrapper);
    this.deleteWrapper = del.wrapper;
    this.deleteBtn = del.btn;
    this.deleteIcon = del.icon;
    this.deleteTip = del.tip;

    this.render();
    container.appendChild(this.root);
    publishHeight(container, this.root);
    // For as long as the page: the bar is built once and never taken down.
    onDensityChange(() => this.render());

    // Quick Find lists the constraints while the bar is up, greyed with the
    // button's own reason when the picks don't allow one.
    for (const { id, label } of BUTTONS) {
      toolIndex.register({
        id: `constraint:${id}`,
        label,
        tip: label,
        bench: 'Constraint',
        iconSrc: iconUrl(iconFor(id)),
        shortcut: CONSTRAINT_SHORTCUTS[id],
        isAvailable: () => this.isVisible,
        isDisabled: () => !this.isEnabled(id),
        disabledReason: () => {
          const reason = this.options.find(o => o.id === id)?.reason;
          return reason ? `${label}: ${reason}` : `${label} needs a different pick`;
        },
        isActive: () => id === 'dimension' && this.dimensionArmed,
        run: () => {
          if (this.isEnabled(id)) {
            this.onApply?.(id);
          }
        },
      });
    }
  }

  private divider(): HTMLDivElement {
    const divider = document.createElement('div');
    divider.className = 'w-px h-5 bg-base-content/[0.12] mx-0.5 shrink-0';
    this.dividers.push(divider);
    return divider;
  }

  private button(iconPng: string, label: string): {
    wrapper: HTMLDivElement; btn: HTMLButtonElement; icon: HTMLImageElement; tip: HTMLDivElement;
  } {
    const wrapper = document.createElement('div');
    wrapper.className = 'relative group shrink-0';
    const btn = document.createElement('button');
    btn.setAttribute('aria-label', label);
    btn.innerHTML = `<img src="${iconUrl(iconPng)}" ${ICON_IMG_FALLBACK} class="${ICON_ENABLED}" alt="" />`;
    const tip = document.createElement('div');
    tip.className = 'absolute top-full left-1/2 -translate-x-1/2 mt-1.5 px-2 py-1 rounded '
      + 'bg-base-300 text-base-content text-xs whitespace-nowrap opacity-0 pointer-events-none '
      + 'group-hover:opacity-100 transition-opacity z-[200]';
    tip.textContent = label;
    wrapper.appendChild(btn);
    wrapper.appendChild(tip);
    return { wrapper, btn, icon: btn.querySelector('img')!, tip };
  }

  show(): void {
    this.root.classList.remove('hidden');
  }

  hide(): void {
    this.root.classList.add('hidden');
  }

  get isVisible(): boolean {
    return !this.root.classList.contains('hidden');
  }

  setOptions(options: ConstraintOption[]): void {
    this.options = options;
    this.render();
  }

  setBusy(busy: boolean): void {
    this.busy = busy;
    this.render();
  }

  /** The two-pick dimension flow's armed state (locked plan §0.4). */
  setDimensionArmed(armed: boolean): void {
    this.dimensionArmed = armed;
    this.render();
  }

  /** `label` names what Delete would remove when it is not a picked badge
   * (the selected edges, a vertex pick standing in for its coincident
   * ring); `reason` says why a pick cannot be deleted. */
  setDeleteEnabled(enabled: boolean, label?: string, reason?: string): void {
    this.deleteEnabled = enabled;
    this.deleteLabel = enabled ? label ?? null : null;
    this.deleteReason = enabled ? null : reason ?? null;
    this.render();
  }

  /** Whether a click (or its shortcut) on `id` would do anything right now. */
  isEnabled(id: ConstraintButtonId): boolean {
    const btn = this.buttons.get(id);
    return btn !== undefined && !btn.disabled;
  }

  private hover(id: ConstraintButtonId | null): void {
    this.hovered = id;
    this.onHoverButton?.(id);
  }

  private render(): void {
    // Hidden by what the picks allow and never by `busy`: that greys the
    // whole bar for the moment a statement takes to apply, and hiding on it
    // would empty the bar and fill it again at every apply.
    const hidesUnusable = currentDensity() === 'comfortable';
    for (const { id, label } of BUTTONS) {
      const btn = this.buttons.get(id)!;
      const icon = this.icons.get(id)!;
      const tip = this.tooltips.get(id)!;
      const option = this.options.find(o => o.id === id);
      // The dimension tool arms without a legal pick set — that IS the
      // two-pick flow: arm first, pick twice, get the value input.
      const armed = id === 'dimension' && this.dimensionArmed;
      const usable = armed || option?.enabled === true || id === 'dimension';
      const enabled = !this.busy && usable;
      this.wrappers.get(id)!.classList.toggle('hidden', hidesUnusable && !usable);
      btn.disabled = !enabled;
      btn.className = armed ? BTN_ARMED : enabled ? BTN_ENABLED : BTN_DISABLED;
      icon.className = enabled ? ICON_ENABLED : ICON_DISABLED;
      const text = armed
        ? 'Dimension armed — pick two points/entities, one line, or one circle/arc'
        : option?.enabled
          ? `Add ${label.toLowerCase()}`
          : option?.reason
            ? `${label} — ${option.reason}`
            : label;
      tip.textContent = text;
      const kbd = document.createElement('kbd');
      kbd.className = 'kbd kbd-xs ml-1.5';
      kbd.textContent = CONSTRAINT_SHORTCUTS[id];
      tip.appendChild(kbd);
    }
    this.deleteWrapper.classList.toggle('hidden', hidesUnusable && !this.deleteEnabled);
    this.deleteBtn.disabled = this.busy || !this.deleteEnabled;
    this.deleteBtn.className = this.deleteBtn.disabled ? BTN_DISABLED : BTN_ENABLED;
    this.deleteIcon.className = this.deleteBtn.disabled ? ICON_DISABLED : ICON_ENABLED;
    this.deleteTip.textContent = this.deleteEnabled
      ? `${this.deleteLabel ?? 'Delete the picked constraint'} (Del)`
      : this.deleteReason
        ?? 'Select edges, click a constraint badge, or click a vertex that shares a coincident, to delete it';
    this.syncDividers();
    // A button taken away from under the pointer never sends its
    // `mouseleave`: the preview it asked for would stay on the sketch.
    if (this.hovered && this.wrappers.get(this.hovered)!.classList.contains('hidden')) {
      this.hover(null);
    }
  }

  /** A divider parts two groups of buttons: it shows while some button does on both sides of it. */
  private syncDividers(): void {
    const items = [...this.root.children];
    const isShownButton = (item: Element) =>
      !this.dividers.includes(item as HTMLDivElement) && !item.classList.contains('hidden');
    for (const divider of this.dividers) {
      const at = items.indexOf(divider);
      const parts = items.slice(0, at).some(isShownButton) && items.slice(at + 1).some(isShownButton);
      divider.classList.toggle('hidden', !parts);
    }
  }
}
