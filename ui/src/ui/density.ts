import { lastPointerKind, onPointerKindChange, type PointerKind } from '../input/pointer-kind';

/**
 * How large the chrome's controls are: `compact`, the sizes the app has
 * always had, made for a mouse, or `comfortable`, the sizes a finger or a pen
 * can hit (and that anyone who wants larger controls can choose).
 *
 * The density is an attribute on `<html>`, `data-density`, and everything
 * that changes with it is CSS keyed on that attribute: the size tokens every
 * daisyUI control derives from and the `comfortable:` variant (both in
 * styles.css). Code that has to know reads {@link currentDensity}.
 *
 * The user's preference has three values. `compact` and `comfortable` are
 * said outright and always win. `auto`, the default, is comfortable once the
 * device is seen to have a finger or a pen: at the start, when
 * `(any-pointer: coarse)` matches, and from the first touch or pen event
 * after it. Not `(pointer: coarse)`, which tells the PRIMARY pointer only: a
 * Windows 2-in-1 with its keyboard attached reports a fine one while its
 * screen is being touched. Once Auto has gone comfortable it stays there for
 * the session: the chrome does not grow and shrink under someone who
 * alternates a mouse and a finger.
 *
 * Only on the app's own pages (`data-fluidcad-app` on `<html>`, as the
 * page-level rules of styles.css are scoped): this module is also part of
 * the viewer other pages embed, and their `<html>` is not ours to mark. An
 * embedding page opts in by writing `data-density` on its `<html>` itself:
 * `comfortable` or `compact` to say which, `auto` to have it chosen here.
 */

export type Density = 'compact' | 'comfortable';
export type DensityPreference = 'auto' | Density;

export const DENSITY_ATTR = 'data-density';
export const DENSITY_PREFERENCES: readonly DensityPreference[] = ['auto', 'compact', 'comfortable'];

/** On the `<html>` of a page that is the app, and not a document with a viewer in it. */
const APP_ATTR = 'data-fluidcad-app';
/**
 * The preference, kept where the next page of this origin can read it at
 * once: the saved preferences arrive only after the chrome is built, and a
 * page that began in the other density would visibly re-lay itself out. The
 * web version's theme is kept the same way (`web/start/early-theme.ts`).
 */
const PREFERENCE_KEY = 'fluidcad-density';
/** That a finger or a pen was seen, for the pages this tab opens next. */
const SEEN_KEY = 'fluidcad-density-touch';
const COARSE_QUERY = '(any-pointer: coarse)';

type Listener = (density: Density) => void;

/** Any value as a preference; `auto` for whatever is not one. */
export function parseDensityPreference(value: unknown): DensityPreference {
  return value === 'compact' || value === 'comfortable' ? value : 'auto';
}

/** What the controller reads the device and its storage through; a parameter for the tests. */
export interface DensityEnv {
  root: HTMLElement;
  /** Whether the device has a finger or a pen at all, and a way to hear that it got one. */
  coarse: Pick<MediaQueryList, 'matches' | 'addEventListener'> | null;
  /** Outlives the page: the preference. Null where the browser keeps nothing. */
  kept: Pick<Storage, 'getItem' | 'setItem'> | null;
  /** Lives as long as the tab: that a finger or a pen was seen. */
  session: Pick<Storage, 'getItem' | 'setItem'> | null;
  lastPointerKind(): PointerKind;
  onPointerKindChange(fn: (kind: PointerKind) => void): () => void;
}

export class DensityController {
  private preferenceValue: DensityPreference = 'auto';
  /** A finger or a pen was seen this session: what Auto resolves by, and never taken back. */
  private coarseSeen = false;
  private started = false;
  private readonly listeners = new Set<Listener>();

  constructor(private readonly env: DensityEnv) {}

  /**
   * Whether this page's `<html>` is ours to mark: the app's own page, or a
   * page that wrote the attribute itself.
   */
  private get eligible(): boolean {
    return this.env.root.hasAttribute(APP_ATTR) || this.env.root.hasAttribute(DENSITY_ATTR);
  }

  /**
   * Mark the page, before any of the chrome is built, and follow the
   * pointers from here on. Idempotent.
   *
   * The preference it starts from is the one the page already carries (the
   * server writes a saved Compact or Comfortable into the markup beside the
   * theme, see `sendIndexHtml`; an embedding page writes its own), else the
   * one the last page of this origin kept, else Auto. The saved preferences
   * replace it when they arrive ({@link setPreference}).
   */
  start(): void {
    if (this.started || !this.eligible) {
      return;
    }
    this.started = true;
    const { root, coarse } = this.env;
    const written = root.getAttribute(DENSITY_ATTR);
    this.preferenceValue = written === 'compact' || written === 'comfortable'
      ? written
      : root.hasAttribute(APP_ATTR) ? parseDensityPreference(read(this.env.kept, PREFERENCE_KEY)) : 'auto';
    this.coarseSeen = !!coarse?.matches
      || read(this.env.session, SEEN_KEY) === '1'
      || this.env.lastPointerKind() !== 'mouse';
    // A touch screen plugged in later, a tablet mode entered.
    coarse?.addEventListener('change', (e) => {
      if (e.matches) {
        this.sawCoarse();
      }
    });
    this.env.onPointerKindChange((kind) => {
      if (kind !== 'mouse') {
        this.sawCoarse();
      }
    });
    this.apply();
  }

  private sawCoarse(): void {
    if (this.coarseSeen) {
      return;
    }
    this.coarseSeen = true;
    // As in `apply`: a page that took its marks back is left alone from then
    // on, its storage included.
    if (this.eligible) {
      write(this.env.session, SEEN_KEY, '1');
    }
    this.apply();
  }

  /** The user's choice: `auto` until they made one. */
  get preference(): DensityPreference {
    return this.preferenceValue;
  }

  /**
   * Take `preference` as the user's choice and apply it. It is kept for the
   * next page of this origin; saving it with the other preferences
   * (`uiDensity`) is the caller's.
   */
  setPreference(preference: DensityPreference): void {
    this.start();
    this.preferenceValue = preference;
    // A page that is not ours to mark remembers the choice and nothing more.
    if (!this.started) {
      return;
    }
    write(this.env.kept, PREFERENCE_KEY, preference);
    this.apply();
  }

  /**
   * The density in force, read off the page: the attribute is the one truth
   * the CSS and the code share. Compact wherever nothing says otherwise (an
   * embedded viewer whose page did not opt in).
   */
  get density(): Density {
    return this.env.root.getAttribute(DENSITY_ATTR) === 'comfortable' ? 'comfortable' : 'compact';
  }

  /** Called whenever the density in force changes. Returns the unsubscribe. */
  onChange(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private apply(): void {
    // A page that took its marks back (both attributes gone) is left alone
    // from then on, as one that never had them is.
    if (!this.eligible) {
      return;
    }
    const next: Density = this.preferenceValue === 'auto'
      ? (this.coarseSeen ? 'comfortable' : 'compact')
      : this.preferenceValue;
    // Rewriting the same value would still wake whatever observes the attribute.
    if (this.env.root.getAttribute(DENSITY_ATTR) === next) {
      return;
    }
    this.env.root.setAttribute(DENSITY_ATTR, next);
    for (const fn of [...this.listeners]) {
      fn(next);
    }
  }
}

function read(storage: Pick<Storage, 'getItem'> | null, key: string): string | null {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    // Storage refused (a private window, a sandboxed frame): as if never set.
    return null;
  }
}

function write(storage: Pick<Storage, 'setItem'> | null, key: string, value: string): void {
  try {
    storage?.setItem(key, value);
  } catch {
    // Nothing is kept: the next page begins from the device alone.
  }
}

/** A storage of the window's, or null where reading the property itself throws (a sandboxed frame). */
function storage(name: 'localStorage' | 'sessionStorage'): Storage | null {
  try {
    return window[name];
  } catch {
    return null;
  }
}

let shared: DensityController | null = null;

/**
 * The page's own controller, started if the page is one it marks; null where
 * there is no page (a module loaded outside a browser).
 */
function controller(): DensityController | null {
  if (!shared && typeof document !== 'undefined') {
    shared = new DensityController({
      root: document.documentElement,
      coarse: typeof window.matchMedia === 'function' ? window.matchMedia(COARSE_QUERY) : null,
      kept: storage('localStorage'),
      session: storage('sessionStorage'),
      lastPointerKind,
      onPointerKindChange,
    });
  }
  // Again at each call, which costs nothing once it has started: a page
  // that gets its mark after this module loaded is picked up then.
  shared?.start();
  return shared;
}

/**
 * The density in force on this page: what its `<html>` says, and compact
 * where it says nothing. Read off the attribute and nothing else, so it is
 * right whoever wrote it.
 */
export function currentDensity(): Density {
  if (typeof document === 'undefined') {
    return 'compact';
  }
  return document.documentElement.getAttribute(DENSITY_ATTR) === 'comfortable' ? 'comfortable' : 'compact';
}

/** The user's choice: Auto, Compact or Comfortable. */
export function densityPreference(): DensityPreference {
  return controller()?.preference ?? 'auto';
}

/** Apply the user's choice to the page (see {@link DensityController.setPreference}). */
export function setDensityPreference(preference: DensityPreference): void {
  controller()?.setPreference(preference);
}

/** Called whenever the density in force changes. Returns the unsubscribe. */
export function onDensityChange(fn: Listener): () => void {
  return controller()?.onChange(fn) ?? (() => {});
}

// Where a page exists from the start (the app, the embeds), it is marked as
// this module loads: in the same task that builds the chrome, so the first
// paint of a control is already at its size. The pages' markup has nothing
// to size before that, and three of the four may not run a script written
// into them (their Content-Security-Policy allows only files).
controller();
