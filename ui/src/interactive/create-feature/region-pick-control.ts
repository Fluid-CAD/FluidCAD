/** What the region row shows: the pick count, and whether a click in the viewport picks a region. */
export type RegionPickState = {
  /** How many regions the dialog holds picked. */
  count: number;
  /** The regions of the profile answer the pointer in the viewport. */
  live: boolean;
};

/**
 * The region row under a profile slot. With nothing picked the whole sketch
 * builds, and the row says how to narrow that down — "Click a region to build
 * only it" — for as long as the regions answer the pointer. Once regions are
 * picked it counts them, with a ✕ that goes back to the whole sketch. Pure
 * DOM — the service owns the picks and the overlay, and repaints this row
 * through {@link setState}. Nothing shows while there is neither a pick nor
 * a region to click.
 */
export class RegionPickControl {
  /** The ✕ was clicked — drop every pick. */
  onClear?: () => void;

  private readonly picksEl: HTMLSpanElement;
  private readonly countEl: HTMLSpanElement;
  private readonly hintEl: HTMLSpanElement;

  constructor(private readonly host: HTMLElement) {
    host.className = 'flex items-center justify-end gap-2 text-[11px] leading-none hidden';

    this.picksEl = document.createElement('span');
    this.picksEl.className = 'flex items-center gap-0.5';
    this.countEl = document.createElement('span');
    this.countEl.className = 'text-base-content/70 tabular-nums';
    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    // `comfortable:`: 44 px to hit around the same 16 px cross under the comfortable density (ui/density-styles.ts).
    clearBtn.className = 'btn btn-ghost btn-xs btn-square h-4 w-4 min-h-0 comfortable:size-11 comfortable:-m-3.5 text-[9px] text-base-content/50 hover:text-base-content';
    clearBtn.title = 'Build the whole sketch again';
    clearBtn.textContent = '✕';
    clearBtn.addEventListener('click', () => this.onClear?.());
    this.picksEl.append(this.countEl, clearBtn);

    this.hintEl = document.createElement('span');
    this.hintEl.className = 'text-base-content/50';
    this.hintEl.textContent = 'Click a region to build only it';

    host.append(this.hintEl, this.picksEl);
    this.setState({ count: 0, live: false });
  }

  setState(state: RegionPickState): void {
    const hasPicks = state.count > 0;
    this.host.classList.toggle('hidden', !state.live && !hasPicks);
    this.countEl.textContent = `${state.count} ${state.count === 1 ? 'region' : 'regions'}`;
    this.picksEl.classList.toggle('hidden', !hasPicks);
    this.hintEl.classList.toggle('hidden', hasPicks);
  }
}
