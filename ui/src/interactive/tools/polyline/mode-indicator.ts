import type { ModeId } from './types';

const MODE_LABELS: Record<ModeId, string> = {
  line: 'Line',
  aLine: 'A-Line',
  arc: 'Arc',
  tArc: 'T-Arc',
  tLine: 'T-Line',
};

/** Beside the cursor: a label, not a target — the cursor could never reach it anyway. */
const FOLLOWING_CLASS = ['pointer-events-none'];
/**
 * Docked: centered on the scene, one row above the tool's chips (see
 * `TOOL_CHIPS_CLASS` in sketch-tool.ts), and pressable.
 */
const DOCKED_CLASS = [
  'pointer-events-auto', 'left-[calc(50%+var(--fluidcad-scene-left,0px)/2)]', '-translate-x-1/2',
  // `tight:`: raised with the chips under it (see SKETCH_CHIPS_CLASS in
  // sketch-toolbar-service.ts), and by what the two rows of chips under it
  // are taller for under the comfortable density (styles.css).
  'bottom-[164px]', 'max-lg:bottom-[208px]', 'tight:bottom-[calc(208px+2*var(--fluidcad-chip-row-grow,0px))]',
];
/** A badge a finger can hit: as tall as the chips are, 32 px and 44 under the comfortable density. */
const DOCKED_BADGE_CLASS = ['min-h-8', 'comfortable:min-h-11', 'px-3', 'cursor-pointer', 'touch-manipulation', 'select-none'];

/**
 * The polyline's segment mode, named beside the pointer.
 *
 * For a pointer that hovers it is a label that follows the cursor and says
 * which key changes the mode. A finger has no cursor to follow and no Space
 * to press: for it ({@link setDocked}) the badge sits still above the tool's
 * chips and is the button that changes the mode — a tap is the Space.
 */
export class ModeIndicator {
  private el: HTMLDivElement;
  private badge: HTMLDivElement;
  private labelSpan: HTMLSpanElement;
  private keyHint: HTMLSpanElement;
  private snapHint: HTMLDivElement;
  private docked = false;

  /**
   * @param onCycle What a tap on the docked badge does: what Space does.
   */
  constructor(container: HTMLElement, onCycle?: () => void) {
    this.el = document.createElement('div');
    this.el.className = 'absolute z-[999] pointer-events-none hidden';
    this.el.dataset.ref = 'polyline-mode';

    const badge = document.createElement('div');
    badge.className = 'panel-bg border border-base-content/10 rounded-md px-2 py-0.5 shadow-sm flex items-center gap-1.5';
    this.badge = badge;

    this.labelSpan = document.createElement('span');
    this.labelSpan.className = 'text-xs font-mono text-base-content/70';

    const hint = document.createElement('span');
    hint.className = 'text-[10px] text-base-content/30';
    hint.textContent = 'Space';
    this.keyHint = hint;

    badge.appendChild(this.labelSpan);
    badge.appendChild(hint);
    this.el.appendChild(badge);

    // Inert while the badge follows the cursor (nothing can press what takes
    // no pointer events). A press takes no focus: a size readout open beside
    // it keeps the caret and the on-screen keyboard.
    badge.addEventListener('mousedown', (e) => e.preventDefault());
    badge.addEventListener('click', () => {
      if (this.docked) {
        onCycle?.();
      }
    });

    // A mode's snap tooltip (e.g. tArc's "Tangent arc up to intersection"),
    // shown as a second badge line under the mode label while a snap is live.
    this.snapHint = document.createElement('div');
    this.snapHint.className = 'mt-1 panel-bg border border-base-content/10 rounded-md px-2 py-0.5 '
      + 'shadow-sm text-xs text-warning whitespace-nowrap hidden';
    this.el.appendChild(this.snapHint);

    container.appendChild(this.el);
  }

  /**
   * Dock the badge as a button (the pointer in use cannot hover), or let it
   * follow the cursor as a label (it can).
   */
  setDocked(docked: boolean): void {
    if (this.docked === docked) {
      return;
    }
    this.docked = docked;
    for (const name of FOLLOWING_CLASS) {
      this.el.classList.toggle(name, !docked);
    }
    for (const name of DOCKED_CLASS) {
      this.el.classList.toggle(name, docked);
    }
    for (const name of DOCKED_BADGE_CLASS) {
      this.badge.classList.toggle(name, docked);
    }
    this.keyHint.textContent = docked ? 'tap to change' : 'Space';
    if (docked) {
      this.badge.setAttribute('role', 'button');
      this.badge.setAttribute('aria-label', 'Change the segment mode (Space)');
      // The dock places it; where the cursor last was no longer does.
      this.el.style.left = '';
      this.el.style.top = '';
    } else {
      this.badge.removeAttribute('role');
      this.badge.removeAttribute('aria-label');
    }
  }

  setHint(text: string | null): void {
    if (text) {
      this.snapHint.textContent = text;
      this.snapHint.classList.remove('hidden');
    } else {
      this.snapHint.classList.add('hidden');
    }
  }

  show(modeId: ModeId): void {
    this.labelSpan.textContent = MODE_LABELS[modeId];
    this.el.classList.remove('hidden');
  }

  hide(): void {
    this.el.classList.add('hidden');
  }

  update(modeId: ModeId): void {
    this.labelSpan.textContent = MODE_LABELS[modeId];
  }

  updatePosition(clientX: number, clientY: number): void {
    if (this.docked) {
      return;
    }
    this.el.style.left = `${clientX + 16}px`;
    this.el.style.top = `${clientY + 16}px`;
  }

  dispose(): void {
    this.el.remove();
  }
}
