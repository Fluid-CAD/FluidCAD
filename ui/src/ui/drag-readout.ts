// Live drag readout pill — shows the dragged slider/revolute joint's
// current value (Travel in document units / Angle in degrees) while the
// user drags, so they can read a number straight into `.limits(min, max)`.
//
// A bottom-center pill on the animate bar's row; while the bar is open the
// pill lifts to sit just above it (the bar's height varies with wrapping, so
// the offset is measured, not fixed). Always
// reports the document unit / degrees — what `.limits()` takes — never the
// Measure tool's display unit, so the value is copy-pasteable. The number
// is untouched; only the suffix names the unit.

import type { MateReadout } from '../../../lib/assembly-solver/index.js';
import { sceneUnit } from '../units/scene-unit';

/** One-decimal format that never prints "-0.0". */
function fmt1(n: number): string {
  const s = n.toFixed(1);
  return s === '-0.0' ? '0.0' : s;
}

export class DragReadout {
  private pill: HTMLDivElement;
  private label: HTMLSpanElement;
  private value: HTMLSpanElement;
  private errorTimer: number | null = null;
  private obstacle: (() => HTMLElement | null) | null = null;
  /**
   * A tool's standing line ({@link showText}): what the pill returns to when
   * a flashed error runs out, instead of hiding.
   */
  private resting: { label: string; value: string } | null = null;

  constructor(private readonly container: HTMLElement) {
    this.pill = document.createElement('div');
    // Centered on the scene rather than the window, on the same row as the
    // animate bar (see the bottom slot in workspace/workspace-host.ts for the `lg`
    // breakpoint reasoning). `tight:` (styles.css) raises it the same way:
    // under the comfortable density the status chips reach the centre on a
    // window of any width.
    this.pill.className = 'absolute bottom-6 max-lg:bottom-[68px] tight:bottom-[68px] left-[calc(50%+var(--fluidcad-scene-left,0px)/2)] -translate-x-1/2 z-[110] panel-bg border border-base-content/10 rounded-full px-4 py-2 text-xs text-base-content/80 select-none flex items-center gap-2 cursor-default hidden';

    this.label = document.createElement('span');
    this.label.className = 'text-base-content/50';
    this.pill.appendChild(this.label);

    this.value = document.createElement('span');
    this.value.className = 'font-medium tabular-nums';
    this.pill.appendChild(this.value);

    container.appendChild(this.pill);
  }

  /**
   * An element the pill must clear when visible — the open animate bar.
   * Returns null while nothing is in the way.
   */
  setObstacle(obstacle: () => HTMLElement | null): void {
    this.obstacle = obstacle;
  }

  /** Lift the pill above the obstacle, or fall back to the CSS row. */
  private place(): void {
    const el = this.obstacle?.() ?? null;
    if (!el) {
      this.pill.style.bottom = '';
      return;
    }
    const containerBottom = this.container.getBoundingClientRect().bottom;
    const gap = 8;
    this.pill.style.bottom = `${containerBottom - el.getBoundingClientRect().top + gap}px`;
  }

  /**
   * Flash a transient error in the pill (a gizmo pose commit the server
   * refused — stale line, opaque rotation). Red-bordered variant of the
   * normal readout; auto-hides.
   */
  flashError(message: string): void {
    this.clearError();
    this.label.textContent = '';
    this.value.textContent = message;
    this.pill.classList.add('border-red-500/70');
    this.value.classList.add('text-red-500');
    this.place();
    this.pill.classList.remove('hidden');
    this.errorTimer = window.setTimeout(() => {
      this.errorTimer = null;
      const resting = this.resting;
      if (resting) {
        this.clearError();
        this.write(resting.label, resting.value);
        return;
      }
      this.hide();
    }, 2500);
  }

  private clearError(): void {
    if (this.errorTimer !== null) {
      window.clearTimeout(this.errorTimer);
      this.errorTimer = null;
    }
    this.pill.classList.remove('border-red-500/70');
    this.value.classList.remove('text-red-500');
  }

  /** Show + set the value, or hide when passed null. */
  update(readout: MateReadout | null): void {
    if (!readout) {
      this.hide();
      return;
    }
    this.clearError();
    this.resting = null;
    if (readout.kind === 'angle') {
      this.write('Angle', `${fmt1(readout.value)}°`);
    } else {
      this.write('Travel', `${fmt1(readout.value)} ${sceneUnit.current}`);
    }
  }

  /**
   * A tool's standing line — its prompt, or its live values — kept until
   * {@link hide}. A flashing error stays up to its end and gives way to the
   * latest line after it.
   */
  showText(label: string, value: string): void {
    this.resting = { label, value };
    if (this.errorTimer !== null) {
      return;
    }
    this.write(label, value);
  }

  hide(): void {
    this.clearError();
    this.resting = null;
    this.pill.classList.add('hidden');
  }

  private write(label: string, value: string): void {
    this.label.textContent = label;
    this.value.textContent = value;
    this.place();
    this.pill.classList.remove('hidden');
  }

  dispose(): void {
    this.pill.remove();
  }
}
