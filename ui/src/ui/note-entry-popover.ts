/**
 * The small form a note is written in, where the note tool was clicked on
 * the sheet: a few lines of text, Enter to write them, Shift+Enter for a
 * line break. One at a time; Escape, Cancel and a press beside it answer
 * nothing (null).
 */
export class NoteEntryPopover {
  private card: HTMLDivElement | null = null;
  private settle: ((value: string | null) => void) | null = null;
  private readonly onOutside = (event: MouseEvent) => {
    if (this.card && !this.card.contains(event.target as Node)) {
      this.close(null);
    }
  };

  constructor(private readonly container: HTMLElement) {}

  get isOpen(): boolean {
    return this.card !== null;
  }

  /** Ask at a place of the window; resolves with the text as typed, or null. */
  open(at: { clientX: number; clientY: number }, initial = ''): Promise<string | null> {
    this.close(null);
    const card = document.createElement('div');
    card.dataset.ref = 'note-entry';
    card.className = 'fixed z-[1004] w-64 flex flex-col gap-2 bg-base-100 text-base-content text-xs border border-base-300 rounded-lg shadow-md p-3';
    card.innerHTML = `
      <div class="font-medium text-sm">Note</div>
      <textarea data-ref="text" rows="3" spellcheck="false" placeholder="What the note says" class="textarea textarea-sm textarea-bordered w-full leading-snug resize-y"></textarea>
      <span class="text-[11px] leading-snug text-base-content/65">Enter adds it · Shift+Enter starts a new line</span>
      <div class="flex items-center justify-end gap-2">
        <button data-ref="cancel" type="button" class="btn btn-ghost btn-sm">Cancel</button>
        <button data-ref="ok" type="button" class="btn btn-primary btn-sm min-w-16">Add</button>
      </div>`;
    const text = card.querySelector<HTMLTextAreaElement>('[data-ref="text"]')!;
    text.value = initial;
    const accept = () => this.close(text.value.trim() === '' ? null : text.value.replace(/\s+$/, ''));
    card.querySelector('[data-ref="ok"]')!.addEventListener('click', accept);
    card.querySelector('[data-ref="cancel"]')!.addEventListener('click', () => this.close(null));
    card.addEventListener('keydown', (event) => {
      // The keys are the form's: none reaches the sheet's shortcuts under it.
      event.stopPropagation();
      if (event.key === 'Escape') {
        event.preventDefault();
        this.close(null);
      } else if (event.key === 'Enter' && !event.shiftKey && !(event.target instanceof HTMLButtonElement)) {
        event.preventDefault();
        accept();
      }
    });
    this.container.appendChild(card);
    this.card = card;
    // Just off the click, kept on the page.
    const box = card.getBoundingClientRect();
    const left = Math.max(8, Math.min(at.clientX + 12, window.innerWidth - box.width - 8));
    const top = Math.max(8, Math.min(at.clientY + 12, window.innerHeight - box.height - 8));
    card.style.left = `${left}px`;
    card.style.top = `${top}px`;
    document.addEventListener('mousedown', this.onOutside, true);
    text.focus();
    return new Promise((resolve) => {
      this.settle = resolve;
    });
  }

  /** Take the form away, answering `value` to whoever asked. */
  close(value: string | null = null): void {
    const card = this.card;
    if (!card) {
      return;
    }
    this.card = null;
    document.removeEventListener('mousedown', this.onOutside, true);
    card.remove();
    const settle = this.settle;
    this.settle = null;
    settle?.(value);
  }
}
