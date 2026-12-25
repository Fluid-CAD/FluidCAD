import type { ViewportGizmo } from 'three-viewport-gizmo';

/**
 * Makes a press on the view sphere (three-viewport-gizmo) always end.
 *
 * The library starts every press the same way: it fires `start` — which
 * switches the camera controls off, and with them the sleeping of the render
 * loop — and listens on the document for `pointermove` and `pointerup`. Only
 * that `pointerup` ends the press. Two presses therefore never ended:
 *
 *  - one the browser takes away. A pan it decides to start, a palm it
 *    rejects, a pen arriving over a finger: the pointer gets `pointercancel`
 *    and no `pointerup`. The controls stayed off, every frame rendered, and
 *    the library's `pointermove` listener was still on the document — the
 *    next pointer to move anywhere went on turning the view from where the
 *    lost drag began.
 *  - one that neither dragged nor hit an axis (a tap beside the labels,
 *    which a fingertip makes often): the library ends a drag and animates an
 *    axis click to its end, but fires nothing for this one.
 *
 * `touch-action: none` on the sphere removes the commonest cause of the
 * first (without it a pen on Windows or a finger pans the page from here),
 * and a `pointercancel` now ends the press the way `pointerup` does, minus
 * the click. The library offers no hook for either, so the listeners it adds
 * during its `pointerdown` are noted as it adds them — that is the only way
 * to take them off again.
 */
export function guardViewSphere(gizmo: ViewportGizmo): void {
  const internals = gizmo as unknown as { _domElement?: HTMLElement; _dragging?: boolean };
  const element = internals._domElement;
  const libraryDown = element?.onpointerdown;
  if (!element || !libraryDown) {
    // Not the wiring this was written against: the library is left alone,
    // and the sphere works as it does unguarded. Said once, not thrown: a
    // press the browser cancels can leave the camera controls off again, and
    // whoever updated the library should hear of it without losing the view.
    warnUnguarded(!element ? 'it has no `_domElement`' : 'its element has no `onpointerdown`');
    return;
  }
  element.style.touchAction = 'none';

  // A `start` that no `end` has answered yet: the controls are off.
  let open = false;
  gizmo.addEventListener('start', () => {
    open = true;
  });
  gizmo.addEventListener('end', () => {
    open = false;
  });

  const pressed = new Set<number>();
  let libraryListeners: NotedListener[] = [];

  const settle = (): void => {
    pressed.clear();
    libraryListeners = [];
    document.removeEventListener('pointerup', onUp);
    document.removeEventListener('pointercancel', onCancel, true);
    // A drag has fired its `end`; an axis click is animating and fires it
    // when it arrives. Anything else would leave the controls off.
    if (open && !gizmo.animating) {
      gizmo.dispatchEvent({ type: 'end' });
    }
  };

  // Added after the library's own `pointerup` listener, so it has run.
  const onUp = (): void => settle();

  const onCancel = (e: PointerEvent): void => {
    if (!pressed.has(e.pointerId)) {
      return;
    }
    const libraryUp = libraryListeners.find(l => l.type === 'pointerup');
    for (const { type, listener, options } of libraryListeners) {
      document.removeEventListener(type, listener, options);
    }
    if (internals._dragging && typeof libraryUp?.listener === 'function') {
      // What a release would have run: it ends the drag and fires `end`.
      // (Run while still dragging, it cannot take the press for a click.)
      libraryUp.listener.call(document, e);
    }
    settle();
  };

  element.onpointerdown = (e: PointerEvent): void => {
    const noted = notingDocumentListeners(() => libraryDown.call(element, e));
    if (!noted.some(l => l.type === 'pointerup')) {
      return; // the sphere is disabled or mid-animation: no press began
    }
    libraryListeners.push(...noted);
    pressed.add(e.pointerId);
    // Re-added on every press, to stay behind the library's newest listener.
    document.removeEventListener('pointerup', onUp);
    document.addEventListener('pointerup', onUp);
    document.addEventListener('pointercancel', onCancel, true);
  };
}

let warned = false;

/** Say, once a page, that the view sphere runs without its guard, and why. */
function warnUnguarded(why: string): void {
  if (warned) {
    return;
  }
  warned = true;
  console.warn(
    `guardViewSphere: three-viewport-gizmo is not wired the way the guard expects (${why}). `
    + 'The view sphere is left unguarded: a press the browser cancels may leave the camera controls switched off.',
  );
}

/** Forget that the warning was given. For tests: the suite shares one copy of this module. */
export function forgetViewSphereWarning(): void {
  warned = false;
}

type NotedListener = {
  type: string;
  listener: EventListenerOrEventListenerObject;
  options?: boolean | AddEventListenerOptions;
};

/** Run `fn`, returning the `pointermove` / `pointerup` listeners it added to the document. */
function notingDocumentListeners(fn: () => void): NotedListener[] {
  const noted: NotedListener[] = [];
  const own = Object.getOwnPropertyDescriptor(document, 'addEventListener');
  const add = document.addEventListener;
  document.addEventListener = function (
    this: Document,
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions,
  ): void {
    if (type === 'pointermove' || type === 'pointerup') {
      noted.push({ type, listener, options });
    }
    add.call(this, type, listener, options);
  } as typeof document.addEventListener;
  try {
    fn();
  } finally {
    if (own) {
      Object.defineProperty(document, 'addEventListener', own);
    } else {
      delete (document as { addEventListener?: unknown }).addEventListener;
    }
  }
  return noted;
}
