/**
 * An accessible name for every button that is an icon and nothing else.
 *
 * The chrome names its icon buttons in `title`: the attribute is assigned in
 * some 260 places and written into about 40 button templates, and most of
 * them say nothing else. A `title` is a tooltip, which a finger never sees,
 * and as a name it is the last resort of the browser's own rule: a screen
 * reader on a tablet may read it as a hint after "button", or not at all.
 * `aria-label` is the name outright.
 *
 * Rather than say it again at each of those places (and at every one added
 * later), it is said once, here: a button with a `title`, no words of its
 * own and no name given by its author gets the `title` as its `aria-label`,
 * and keeps it in step when the title changes (a toggle's "Show" and
 * "Hide"). A button that names itself is never touched: one with an
 * `aria-label` or `aria-labelledby` of its own, or with words in it, whose
 * `title` is then a description and stays one.
 *
 * Nothing on screen changes for anyone.
 *
 * Only on the app's own pages (`data-fluidcad-app`): an embedded viewer's
 * page is someone else's document, and is not watched.
 */

/**
 * On a button whose `aria-label` was put there by this module, holding the
 * label it put: so the label is kept in step and can be taken back, and so
 * a label the button's own code writes afterwards is known for the
 * author's and left alone.
 */
export const FROM_TITLE_ATTR = 'data-name-from-title';

/** Words: a letter or a digit. A cross, an arrow or a plus sign drawn as text is an icon. */
const WORD = /[\p{L}\p{N}]/u;

/** Give `button` its `title` as its name if it has no other, or take back the one given earlier. */
export function nameIconButton(button: Element): void {
  if (button.hasAttribute('aria-labelledby')) {
    return;
  }
  const given = button.getAttribute(FROM_TITLE_ATTR);
  const label = button.getAttribute('aria-label');
  if (label !== null && label !== given) {
    // Its author names it (now, if not before): theirs from here on.
    button.removeAttribute(FROM_TITLE_ATTR);
    return;
  }
  const title = button.getAttribute('title')?.trim() ?? '';
  if (title === '' || WORD.test(button.textContent ?? '')) {
    // Nothing to name it by, or it says its own name now.
    if (given !== null) {
      button.removeAttribute('aria-label');
      button.removeAttribute(FROM_TITLE_ATTR);
    }
    return;
  }
  if (label !== title) {
    button.setAttribute('aria-label', title);
    button.setAttribute(FROM_TITLE_ATTR, title);
  }
}

/**
 * Name the icon buttons under `root`, now and as they are built, re-titled
 * or filled in. Returns the stop.
 */
export function watchIconButtons(root: Element): () => void {
  const sweep = (el: Element) => {
    if (el.matches('button[title]')) {
      nameIconButton(el);
    }
    for (const button of el.querySelectorAll('button[title]')) {
      nameIconButton(button);
    }
  };
  sweep(root);
  if (typeof MutationObserver === 'undefined') {
    return () => {};
  }
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === 'attributes') {
        if (record.target instanceof Element && record.target.matches('button')) {
          nameIconButton(record.target);
        }
        continue;
      }
      for (const node of record.addedNodes) {
        if (node instanceof Element) {
          sweep(node);
        }
      }
      // What a button holds changed: an icon swapped for a word, or back.
      const owner = record.target instanceof Element ? record.target.closest('button[title]') : null;
      if (owner) {
        nameIconButton(owner);
      }
    }
  });
  // Our own writes are to `aria-label` and the mark, neither of which is
  // watched: the observer never wakes itself.
  observer.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['title'] });
  return () => observer.disconnect();
}

let watching = false;

/** Watch the page, once, where it is the app's. */
function start(): void {
  if (watching || typeof document === 'undefined' || !document.body) {
    return;
  }
  if (!document.documentElement.hasAttribute('data-fluidcad-app')) {
    return;
  }
  watching = true;
  watchIconButtons(document.body);
}

// Started as this module loads (the top bar imports it): the page's scripts
// are modules, which run once the body is there.
start();
