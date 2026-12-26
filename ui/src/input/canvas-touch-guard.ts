/**
 * What the 3D canvas needs of its own so that a finger's and a pen's
 * gestures stay the app's, wherever the canvas is mounted.
 *
 * The app's pages say most of this in styles.css, but those rules are keyed
 * on the app's own `<html>` (`data-fluidcad-app`), and the viewer is also
 * embedded in pages that are not the app. What is set here travels with the
 * canvas:
 *
 * - a `touchmove` listener that is not passive and prevents the default.
 *   On iPadOS, Scribble (handwriting into whatever is under the Pencil) has
 *   swallowed an Apple Pencil's pointer events on canvases, and this is the
 *   one defence documented for it (Apple Developer Forums thread 662874,
 *   WebKit bug 217430), beside `touch-action: none`. It also holds where
 *   `touch-action` was lost: an older WebKit, a host page's stylesheet.
 *   Pointer events do not depend on it either way — the canvas already has
 *   `touch-action: none`, under which the browser starts no pan to prevent
 *   and sends every pointer event; and nothing on the canvas reads the
 *   touch events themselves. Only the canvas: nothing that scrolls is
 *   inside it;
 * - no text selection and no callout from a press held on it: a long press
 *   is the viewer's own gesture (the context menu), and on iOS it would
 *   otherwise start a selection or open the system's callout over the model.
 *
 * Dependency-free.
 */

const INLINE: ReadonlyArray<readonly [property: string, value: string]> = [
  ['-webkit-touch-callout', 'none'],
  ['-webkit-user-select', 'none'],
  ['user-select', 'none'],
  ['-webkit-tap-highlight-color', 'transparent'],
];

function keepTouchMove(e: Event): void {
  // Not cancelable once the browser has made the gesture its own: nothing
  // to prevent by then, and asking would only log an intervention.
  if (e.cancelable) {
    e.preventDefault();
  }
}

/** Guard `canvas`; returns the undo. */
export function guardCanvasTouch(canvas: HTMLElement): () => void {
  // Said outright: browsers make a `touchmove` listener passive by default
  // on the window and the document, and a passive one can prevent nothing.
  canvas.addEventListener('touchmove', keepTouchMove, { passive: false });
  for (const [property, value] of INLINE) {
    canvas.style.setProperty(property, value);
  }
  return () => {
    canvas.removeEventListener('touchmove', keepTouchMove);
    for (const [property] of INLINE) {
      canvas.style.removeProperty(property);
    }
  };
}
