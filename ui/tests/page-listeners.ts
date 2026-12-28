type AddListener = EventTarget['addEventListener'];

type Listening = {
  target: EventTarget;
  type: string;
  listener: EventListenerOrEventListenerObject | null;
  options?: boolean | AddEventListenerOptions;
};

/** One place `addEventListener` was replaced, and how to put it back. */
type Watched = { holder: { addEventListener: AddListener }; original: AddListener; watching: AddListener };

/**
 * What one test file hangs on the window and the document, to take it off
 * again when the file ends.
 *
 * Every file shares one window and one document (the suite runs without
 * isolation, see dom-reset.ts), and a listener on either outlives whoever
 * added it: a dialog a test opened and never closed still hears every
 * Escape of the files after it, and takes the key before their own dialog
 * does; a screen of an earlier file still redraws on every focus. Which
 * file ran before is the runner's choice, so the same test passes one run
 * and fails the next. Elements go with the body dom-reset.ts empties; the
 * window, the document and the three elements that stay do not.
 */
export class PageListeners {
  private readonly added: Listening[] = [];
  private readonly watched: Watched[] = [];

  /** Remember every listener added from now on to what outlives a file. */
  static watch(): PageListeners {
    const listeners = new PageListeners();
    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      listeners.watchWindow();
      listeners.watchDocument();
    }
    return listeners;
  }

  /** The window's method is its own: the runner hands each global out bound to the page. */
  private watchWindow(): void {
    const original = window.addEventListener;
    this.replace(window, original, (type, listener, options) => {
      this.added.push({ target: window, type, listener, options });
      return original.call(window, type, listener, options);
    });
  }

  /**
   * The document and its lasting elements inherit theirs, and stay that way:
   * the method is replaced where they inherit it from, so none of them gets
   * one of its own (a test may tell that the page left none behind).
   */
  private watchDocument(): void {
    const lasting = new Set<EventTarget>([document, document.documentElement, document.head, document.body].filter(Boolean));
    let holder: object | null = document;
    while (holder && !Object.hasOwn(holder, 'addEventListener')) {
      holder = Object.getPrototypeOf(holder);
    }
    if (!holder) {
      return;
    }
    const inherited = holder as { addEventListener: AddListener };
    const original = inherited.addEventListener;
    const added = this.added;
    this.replace(inherited, original, function (this: EventTarget, type, listener, options) {
      if (lasting.has(this)) {
        added.push({ target: this, type, listener, options });
      }
      return original.call(this, type, listener, options);
    });
  }

  private replace(holder: { addEventListener: AddListener }, original: AddListener, watching: AddListener): void {
    holder.addEventListener = watching;
    this.watched.push({ holder, original, watching });
  }

  /** Take off what was added, and stop remembering. */
  release(): void {
    for (const { target, type, listener, options } of this.added.splice(0)) {
      target.removeEventListener(type, listener, options);
    }
    for (const { holder, original, watching } of this.watched.splice(0)) {
      // A test that put its own in place and left it there keeps it: this one is then never called again.
      if (holder.addEventListener === watching) {
        holder.addEventListener = original;
      }
    }
  }
}
