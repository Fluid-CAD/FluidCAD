/**
 * The pixel ratio the 3D view renders at: how many drawing-buffer pixels a
 * CSS pixel gets.
 *
 * It has always been the screen's own (`devicePixelRatio`), and it still is
 * wherever it was: on every desktop setup, and on a tablet at 2 (an iPad).
 * The one case it is held back is a device with a finger or a pen whose
 * screen is denser than 2 — a 3x Android tablet renders at 2. The drawing
 * buffer grows with the square of the ratio, multisampled, and the depth
 * prepass and the picking targets with it; a tablet's GPU pays for all of
 * it out of the memory the page shares with the kernel, and WebKit answers
 * memory pressure by losing the WebGL context or reloading the tab.
 *
 * The figure is a starting point nobody has measured: no frame time was
 * taken on a real tablet. To measure, override the cap without a rebuild:
 * - `?pixelRatioCap=1.5` on the page's address, for that page; or
 * - `localStorage.setItem('fluidcad-pixel-ratio-cap', '1.5')`, which stays
 *   until removed (the desktop app has no address bar);
 * the address wins. The value is the highest ratio to render at, on ANY
 * device: `1` and `1.5` show what a lower cap buys, `none` (or a figure
 * above the screen's own ratio) renders at the screen's ratio as before.
 * The view picks it up at its next resize or reload.
 */

/** The highest ratio a device with a finger or a pen renders at, unless overridden. */
export const COARSE_POINTER_MAX_PIXEL_RATIO = 2;

/** The query parameter that overrides the cap. */
export const PIXEL_RATIO_CAP_PARAM = 'pixelRatioCap';
/** The `localStorage` key that overrides the cap. */
export const PIXEL_RATIO_CAP_KEY = 'fluidcad-pixel-ratio-cap';

/** `(any-pointer: coarse)`, not `(pointer: coarse)`: a 2-in-1 with its keyboard attached is still a tablet's GPU. */
const COARSE_QUERY = '(any-pointer: coarse)';

/** What the ratio is decided from; a parameter for the tests. */
export interface PixelRatioEnv {
  /** The screen's own ratio. */
  devicePixelRatio: number;
  /** Whether the device has a finger or a pen at all. */
  coarsePointer: boolean;
  /** The override as written (address or storage), or null where there is none. */
  override: string | null;
}

/**
 * The cap an override asks for: a ratio, `Infinity` for `none`, or null for
 * no override at all (absent, or not a figure a view could render at).
 */
export function parsePixelRatioCap(value: string | null | undefined): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  const text = value.trim().toLowerCase();
  if (text === 'none') {
    return Number.POSITIVE_INFINITY;
  }
  const cap = Number(text);
  // Below a quarter the view is a blur nobody would mistake for a measurement.
  return text !== '' && Number.isFinite(cap) && cap >= 0.25 ? cap : null;
}

/** The ratio to hand `WebGLRenderer.setPixelRatio`. */
export function renderPixelRatio(env: PixelRatioEnv = readEnv()): number {
  const device = Number.isFinite(env.devicePixelRatio) && env.devicePixelRatio > 0 ? env.devicePixelRatio : 1;
  const cap = parsePixelRatioCap(env.override)
    ?? (env.coarsePointer ? COARSE_POINTER_MAX_PIXEL_RATIO : Number.POSITIVE_INFINITY);
  return Math.min(device, cap);
}

function readEnv(): PixelRatioEnv {
  return {
    devicePixelRatio: window.devicePixelRatio,
    coarsePointer: typeof window.matchMedia === 'function' && window.matchMedia(COARSE_QUERY).matches,
    override: readOverride(),
  };
}

function readOverride(): string | null {
  try {
    const asked = new URLSearchParams(window.location.search).get(PIXEL_RATIO_CAP_PARAM);
    if (parsePixelRatioCap(asked) !== null) {
      return asked;
    }
  } catch {
    // No address to read (an unusual embedding): the storage may still say.
  }
  try {
    return window.localStorage.getItem(PIXEL_RATIO_CAP_KEY);
  } catch {
    // Storage refused (a private window, a sandboxed frame): no override.
    return null;
  }
}
