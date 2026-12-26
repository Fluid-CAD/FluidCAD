// The unified selection UI every pick-driven dialog shares: a labeled slot
// holding the current picks as chips. Single-pick slots (an extrude profile)
// render one bare chip; multi-pick slots (loft profiles, fillet edges, sweep
// path edges) wrap their chips in a bordered container. An empty slot shows
// its prompt ("Pick edges in 3D") instead. Picking itself happens in the 3D
// view / timeline — the slot only renders state and reports gestures.

/** One rendered chip in a {@link PickSlot}. */
export type PickSlotChip = {
  label: string;
  /** A selectable row, such as a connection being edited. */
  onSelect?: () => void;
  active?: boolean;
  /** Badge text — a number for ordered lists, '●' for single slots, 'G' for guides. */
  badge?: string;
  /** Neutral badge tint instead of primary (loft guides). */
  badgeMuted?: boolean;
  /** Offer the ✕ button; chips with nothing to revert to opt out. */
  removable?: boolean;
  /** Hover tooltip; defaults to the label. */
  title?: string;
  /** Source line of the chip's statement — shown muted and right-aligned with
   * a jump arrow; clicking it fires `onGoto`. Sketch chips carry it. */
  line?: number;
  /** Navigate to the chip's source line (the line badge was clicked). */
  onGoto?: () => void;
  /** Pen button beside the ✕ — chips whose referent has editable properties
   * (a mate dialog's picked connector). Clicking it fires this without
   * arming the slot. */
  onEdit?: () => void;
  /** Hover tooltip for the pen button. */
  editTitle?: string;
};

/** The jump-to-source arrow beside a chip's line number. */
const GOTO_ARROW = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="7" y1="17" x2="17" y2="7"/><polyline points="7 7 17 7 17 17"/></svg>';

/** The pen on a chip's edit button (see {@link PickSlotChip.onEdit}). */
const PEN_ICON = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"/></svg>';

// The empty-slot prompt. Standalone (single slots) it is the classic count
// box: primary outline while it awaits picks, neutral fill when picking is
// not available. Inside a multi-slot container it is a plain text row — the
// container border already carries the armed signal.
const PROMPT_BARE_BASE = 'flex items-center gap-2 rounded-md px-3 py-2.5 border transition-colors';
const PROMPT_BARE_IDLE = 'bg-base-200 border-base-300 text-base-content/70';
const PROMPT_BARE_ARMED = 'bg-primary/10 border-primary text-primary';
const PROMPT_LISTED_BASE = 'flex items-center gap-2 rounded px-2 py-1.5 transition-colors';
const PROMPT_LISTED_IDLE = 'text-base-content/60';
const PROMPT_LISTED_ARMED = 'text-primary';

// Boxed containers stop growing past this many chip rows; the next row is
// cut in half at the fold so the overflow is visible at a glance.
const VISIBLE_ROWS = 4;

// The multi-pick container; the primary border marks the slot picks land in.
const LIST_BASE = 'flex flex-col gap-1 rounded-md border p-1 transition-colors';
const LIST_IDLE = 'border-base-300';
const LIST_ARMED = 'border-primary';

const ROW_BASE = 'flex items-center gap-1.5 rounded-md pr-1 py-1 bg-base-200 border';
const ROW_IDLE = 'border-base-300';
const ROW_ARMED = 'border-primary';
/** Reorderable rows carry 2px top/bottom borders that become drop markers. */
const ROW_DRAG_EXTRA = 'border-t-2 border-b-2 border-t-transparent border-b-transparent';

/** What the line number on a chip is pressed by: see where it is used. */
const GOTO_HIT_AREA = 'py-1.5 -my-1.5 pl-1.5 -ml-1.5 '
  + 'comfortable:h-11 comfortable:py-0 comfortable:-my-4 comfortable:pl-[17px] comfortable:-ml-[17px]';
/**
 * A chip's square button (its cross, its pencil) under the comfortable
 * density (`comfortable:`, see styles.css): a `btn-xs`, 33 px there, in a
 * box of 44. The margins hand back all it grew by, so the chip is as tall
 * as it was and the label as wide. Sideways the box closes the 6 px gap to
 * what is on its left; the cross, the last thing in the chip, takes the
 * rest from the chip's own padding on its right, and the pencil stands the
 * rest over the tail of the label. One margin each way to a button: the two
 * strings are never worn together.
 */
const CHIP_BTN_COMFORTABLE = 'comfortable:size-11 comfortable:-my-[5.5px]';
const CHIP_EDIT_COMFORTABLE = `${CHIP_BTN_COMFORTABLE} comfortable:-ml-[11px]`;
const CHIP_REMOVE_COMFORTABLE = `${CHIP_BTN_COMFORTABLE} comfortable:-mr-1 comfortable:-ml-[7px]`;

/**
 * A pick slot: header label, the picked chips, and a prompt while (more)
 * picks are wanted. `multiple` wraps the chips in a bordered container;
 * `reorderable` adds drag grips (chip order is argument order). `setArmed`
 * marks the slot as the live pick target — the container/chip wears the
 * primary border and the prompt its active tint. Clicking anywhere in the
 * slot fires `onArm` so dialogs with competing slots can re-aim picks.
 */
export class PickSlot {
  /** The slot was clicked — the dialog arms it as the pick target. */
  onArm?: () => void;
  /** The chip at `index` asked to be removed. */
  onRemove?: (index: number) => void;
  /** The chip at `from` was dragged to position `to` (reorderable slots). */
  onReorder?: (from: number, to: number) => void;
  /** A chip row is hovered (its index) or left (null) — viewport previews. */
  onChipHover?: (index: number | null) => void;

  private labelEl: HTMLSpanElement;
  private countEl: HTMLSpanElement;
  private listEl: HTMLDivElement;
  private chips: PickSlotChip[] = [];
  private prompt: string | null = null;
  private armed = false;
  /** Why the slot takes no picks for now, or null while it does. */
  private blocked: string | null = null;
  private multiple: boolean;
  /** Opt a single-pick slot into the bordered container box (heights then
   * match a sibling multi slot — the sweep dialog's profile beside its path);
   * defaults to following `multiple`. */
  private readonly forceBoxed?: boolean;
  private readonly reorderable: boolean;
  /** Chip index a drag started from; null while no drag is live. */
  private dragIndex: number | null = null;
  private rows: HTMLElement[] = [];

  constructor(
    private readonly host: HTMLElement,
    opts: { label: string; multiple: boolean; reorderable?: boolean; boxed?: boolean; sublabel?: string },
  ) {
    this.multiple = opts.multiple;
    this.forceBoxed = opts.boxed;
    this.reorderable = opts.reorderable ?? false;
    host.classList.add('flex', 'flex-col', 'gap-1.5');
    this.labelEl = document.createElement('span');
    this.labelEl.className = 'text-base-content/70';
    this.labelEl.textContent = opts.label;
    this.countEl = document.createElement('span');
    this.countEl.className = 'text-base-content/40 tabular-nums';
    const header = document.createElement('div');
    header.className = 'flex items-center gap-1.5';
    header.append(this.labelEl, this.countEl);
    this.listEl = document.createElement('div');
    if (opts.sublabel !== undefined) {
      // A muted italic line under the label — what the slot stands in for
      // ("replaces c1"), kept out of the label so the label stays scannable.
      const sublabel = document.createElement('span');
      sublabel.className = 'italic text-[11px] text-base-content/50 leading-snug';
      sublabel.textContent = opts.sublabel;
      const head = document.createElement('div');
      head.className = 'flex flex-col gap-0.5';
      head.append(header, sublabel);
      host.append(head, this.listEl);
    } else {
      host.append(header, this.listEl);
    }
    host.addEventListener('click', () => {
      if (this.blocked === null) {
        this.onArm?.();
      }
    });
    this.render();
  }

  setLabel(text: string): void {
    this.labelEl.textContent = text;
  }

  /** Switch container mode (the plane dialog's type flips its base count). */
  setMultiple(multiple: boolean): void {
    if (this.multiple === multiple) {
      return;
    }
    this.multiple = multiple;
    this.render();
  }

  setChips(chips: PickSlotChip[]): void {
    this.chips = chips;
    this.dragIndex = null;
    this.render();
  }

  /** Prompt shown while the slot wants (more) picks; null hides it. */
  setPrompt(text: string | null): void {
    if (this.prompt === text) {
      return;
    }
    this.prompt = text;
    this.render();
  }

  /**
   * Block the slot while the dialog's other inputs exclude what it holds
   * (a loft's guides beside an open profile), or lift the block (null).
   * Blocked, the slot is greyed with `reason` as its tooltip and in its
   * prompt's place, and a click does not arm it; its chips stay on show,
   * and their ✕ still takes them off.
   */
  setBlocked(reason: string | null): void {
    if (this.blocked === reason) {
      return;
    }
    this.blocked = reason;
    this.host.classList.toggle('opacity-50', reason !== null);
    this.host.title = reason ?? '';
    this.render();
  }

  /** Whether the slot takes no picks for now ({@link setBlocked}). */
  get isBlocked(): boolean {
    return this.blocked !== null;
  }

  /** Mark the slot as the live pick target. */
  setArmed(armed: boolean): void {
    if (this.armed === armed) {
      return;
    }
    this.armed = armed;
    this.render();
  }

  /** Whether the chips sit inside the bordered container box. */
  private get boxed(): boolean {
    return this.forceBoxed ?? this.multiple;
  }

  private render(): void {
    // Multi slots surface their pick count beside the label; single slots
    // (and empty multi slots) leave the header bare.
    this.countEl.textContent = this.multiple && this.chips.length > 0 ? String(this.chips.length) : '';
    this.rows = this.chips.map((chip, index) => this.renderChip(chip, index));
    // A single slot never shows chip and prompt together; a container keeps
    // the prompt under its chips while more picks are wanted.
    const promptWanted = (this.blocked ?? this.prompt) !== null && (this.multiple || this.rows.length === 0);
    const promptEl = promptWanted ? this.renderPrompt() : null;
    if (this.boxed) {
      this.listEl.className = `${LIST_BASE} ${this.armed ? LIST_ARMED : LIST_IDLE}`;
    } else {
      this.listEl.className = 'flex flex-col gap-1';
    }
    this.listEl.replaceChildren(...this.rows, ...(promptEl ? [promptEl] : []));
    this.listEl.classList.toggle('hidden', this.rows.length === 0 && !promptEl);
    this.applyScrollCap();
  }

  /** Cap a boxed container at {@link VISIBLE_ROWS} full chip rows plus the
   * half-visible next row; further rows scroll. Row heights vary (dot badges
   * vs. remove buttons), so the fold is measured, not hardcoded. */
  private applyScrollCap(retry = true): void {
    const fold = this.rows[VISIBLE_ROWS];
    if (!this.boxed || !fold) {
      this.listEl.classList.remove('overflow-y-auto');
      this.listEl.style.maxHeight = '';
      return;
    }
    const foldRect = fold.getBoundingClientRect();
    if (foldRect.height === 0) {
      // Not laid out yet (host still detached or hidden) — measure next frame.
      if (retry) {
        requestAnimationFrame(() => this.applyScrollCap(false));
      }
      return;
    }
    const listTop = this.listEl.getBoundingClientRect().top;
    const half = foldRect.top - listTop + this.listEl.scrollTop + foldRect.height / 2;
    this.listEl.classList.add('overflow-y-auto');
    this.listEl.style.maxHeight = `${Math.ceil(half)}px`;
  }

  private renderPrompt(): HTMLElement {
    const el = document.createElement('div');
    el.className = this.boxed
      ? `${PROMPT_LISTED_BASE} ${this.armed ? PROMPT_LISTED_ARMED : PROMPT_LISTED_IDLE}`
      : `${PROMPT_BARE_BASE} ${this.armed ? PROMPT_BARE_ARMED : PROMPT_BARE_IDLE}`;
    const text = document.createElement('span');
    text.className = 'leading-snug';
    text.textContent = this.blocked ?? this.prompt ?? '';
    el.appendChild(text);
    return el;
  }

  private renderChip(chip: PickSlotChip, index: number): HTMLElement {
    const row = document.createElement('div');
    // A bare single chip carries the armed border itself; inside a container
    // the container border does.
    const outline = chip.active || (!this.boxed && this.armed) ? ROW_ARMED : ROW_IDLE;
    row.className = `${ROW_BASE} ${outline} ${this.reorderable ? `pl-1.5 ${ROW_DRAG_EXTRA}` : 'pl-2'}`;

    if (this.reorderable) {
      row.appendChild(this.renderGrip(row, index));
      this.wireDropTarget(row, index);
    }

    if (chip.badge === '●') {
      // The single-pick indicator is a compact dot, not a padded pill badge —
      // a pill's inline padding floats the dot far off the chip's left edge.
      const dot = document.createElement('span');
      dot.className = `w-2 h-2 rounded-full shrink-0 ${chip.badgeMuted ? 'bg-base-content/40' : 'bg-primary'}`;
      row.appendChild(dot);
    } else if (chip.badge) {
      const badge = document.createElement('span');
      badge.className = `badge badge-sm badge-soft shrink-0${chip.badgeMuted ? '' : ' badge-primary'}`;
      badge.textContent = chip.badge;
      row.appendChild(badge);
    }

    const label = document.createElement(chip.onSelect ? 'button' : 'span');
    label.className = 'flex-1 truncate';
    if (chip.onSelect) {
      label.classList.add('text-left');
      label.setAttribute('type', 'button');
      label.setAttribute('aria-pressed', String(!!chip.active));
      label.addEventListener('click', () => chip.onSelect?.());
    }
    label.textContent = chip.label;
    label.title = chip.title ?? chip.label;
    row.appendChild(label);

    if (chip.line != null) {
      // The source line: muted and pushed to the right by the flex label,
      // with a jump arrow. Clicking navigates to the line without arming the
      // slot (a re-pick would otherwise fire from the row's click handler).
      const goto = document.createElement('button');
      goto.type = 'button';
      // The number and its arrow are 19 x 13 px: too little to press, so the
      // button's own box is larger than what it shows. 25 x 25 by padding
      // that negative margins hand straight back: it takes up the gap to the
      // label and nothing of the label, and the row is no taller. Under the
      // comfortable density 36 x 44, the size of a History row's buttons:
      // the full height of the chip, and to the left over the tail of the
      // label, which is cut there with an ellipsis and loses none of its
      // room. The button after it closes the gap on the right.
      goto.className = 'flex items-center gap-0.5 shrink-0 text-[10px] tabular-nums text-base-content/40 hover:text-base-content transition-colors '
        + GOTO_HIT_AREA;
      goto.title = `Go to line ${chip.line}`;
      goto.innerHTML = `<span>${chip.line}</span>${GOTO_ARROW}`;
      goto.addEventListener('click', (e) => {
        e.stopPropagation();
        chip.onGoto?.();
      });
      row.appendChild(goto);
    }

    if (chip.onEdit) {
      const edit = document.createElement('button');
      edit.className = `btn btn-ghost btn-xs btn-square text-base-content/50 hover:text-base-content shrink-0 ${CHIP_EDIT_COMFORTABLE}`;
      edit.title = chip.editTitle ?? 'Edit properties';
      edit.innerHTML = PEN_ICON;
      edit.addEventListener('click', (e) => {
        e.stopPropagation();
        chip.onEdit?.();
      });
      row.appendChild(edit);
    }

    if (chip.removable) {
      const remove = document.createElement('button');
      remove.className = 'btn btn-ghost btn-xs btn-square text-base-content/50 hover:text-base-content shrink-0 text-[9px] '
        + CHIP_REMOVE_COMFORTABLE;
      remove.title = 'Remove this selection';
      remove.textContent = '✕';
      remove.addEventListener('click', () => this.onRemove?.(index));
      row.appendChild(remove);
    }

    row.addEventListener('mouseenter', () => this.onChipHover?.(index));
    row.addEventListener('mouseleave', () => this.onChipHover?.(null));
    return row;
  }

  /** The drag grip; dragging a row's grip reorders it within the slot. */
  private renderGrip(row: HTMLElement, index: number): HTMLElement {
    const handle = document.createElement('span');
    handle.className = 'cursor-grab active:cursor-grabbing text-base-content/40 hover:text-base-content select-none shrink-0 leading-none';
    handle.textContent = '⠿';
    handle.title = 'Drag to reorder';
    handle.draggable = true;
    handle.addEventListener('dragstart', (e) => {
      this.dragIndex = index;
      row.classList.add('opacity-50');
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', String(index));
        e.dataTransfer.setDragImage(row, 16, 12);
      }
    });
    handle.addEventListener('dragend', () => {
      this.dragIndex = null;
      row.classList.remove('opacity-50');
      this.clearDropMarkers();
    });
    return handle;
  }

  private wireDropTarget(row: HTMLElement, index: number): void {
    row.addEventListener('dragover', (e) => {
      if (this.dragIndex === null || this.dragIndex === index) {
        return;
      }
      e.preventDefault();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = 'move';
      }
      this.markDrop(row, this.dropsBefore(row, e.clientY));
    });
    row.addEventListener('dragleave', () => this.unmarkDrop(row));
    row.addEventListener('drop', (e) => {
      const from = this.dragIndex;
      this.dragIndex = null;
      this.clearDropMarkers();
      if (from === null || from === index) {
        return;
      }
      e.preventDefault();
      let to = index + (this.dropsBefore(row, e.clientY) ? 0 : 1);
      if (to > from) {
        to -= 1;
      }
      if (to !== from) {
        this.onReorder?.(from, to);
      }
    });
  }

  /** Whether a drop at `clientY` lands before (above) the hovered row. */
  private dropsBefore(row: HTMLElement, clientY: number): boolean {
    const rect = row.getBoundingClientRect();
    return clientY < rect.top + rect.height / 2;
  }

  private markDrop(row: HTMLElement, before: boolean): void {
    this.unmarkDrop(row);
    row.classList.remove(before ? 'border-t-transparent' : 'border-b-transparent');
    row.classList.add(before ? 'border-t-primary' : 'border-b-primary');
  }

  private unmarkDrop(row: HTMLElement): void {
    row.classList.remove('border-t-primary', 'border-b-primary');
    row.classList.add('border-t-transparent', 'border-b-transparent');
  }

  private clearDropMarkers(): void {
    for (const row of this.rows) {
      this.unmarkDrop(row);
    }
  }
}
