/** Errors a frame's badge keeps, the first ones. */
const MAX_ERRORS = 50;

/**
 * What a sandboxed frame's page reported going wrong, as its workspace shows
 * it: a quiet badge for the title bar that counts the errors, and the list
 * the badge opens, for the top of the body. The workspace puts the two elements
 * where it wants them. An error's text comes from the frame, so it is only
 * ever set as text.
 */
export class FrameErrors {
  /** The badge: hidden while there is no error; a press opens and closes {@link list}. */
  readonly badge: HTMLButtonElement;
  /** The errors, one a line: hidden until the badge is pressed. */
  readonly list: HTMLUListElement;
  private errors: string[] = [];

  constructor() {
    this.badge = document.createElement('button');
    this.badge.type = 'button';
    this.badge.dataset.ref = 'errors';
    this.badge.className = 'hidden btn btn-ghost btn-xs h-5 min-h-0 comfortable:h-8 px-1.5 rounded-full text-[11px] font-normal text-error/80 hover:text-error shrink-0';
    this.list = document.createElement('ul');
    this.list.dataset.ref = 'error-list';
    this.list.className = 'hidden max-h-32 overflow-auto px-3 py-1.5 text-xs text-error/90 border-b border-base-content/10 select-text space-y-0.5';
    this.badge.addEventListener('click', () => this.list.classList.toggle('hidden'));
  }

  /** One more error; past the first {@link MAX_ERRORS} it is not kept. */
  add(message: string): void {
    if (this.errors.length < MAX_ERRORS) {
      this.errors.push(message);
      this.render();
    }
  }

  /** No error: the frame is gone or a new one is loading. */
  clear(): void {
    this.errors = [];
    this.render();
  }

  /** The badge: how many errors the frame reported, their text in its tooltip and in the list it opens. */
  render(): void {
    const count = this.errors.length;
    this.badge.classList.toggle('hidden', count === 0);
    if (count === 0) {
      this.list.classList.add('hidden');
      this.list.replaceChildren();
      return;
    }
    this.badge.textContent = count === 1 ? '1 error' : `${count} errors`;
    this.badge.title = `The page reported ${count === 1 ? 'an error' : `${count} errors`}:\n${this.errors.slice(0, 10).join('\n')}`;
    this.list.replaceChildren(...this.errors.map((message) => {
      const item = document.createElement('li');
      item.textContent = message;
      return item;
    }));
  }
}
