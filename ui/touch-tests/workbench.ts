import fs from 'node:fs';
import path from 'node:path';
import { chromium, type Browser, type BrowserContext, type BrowserContextOptions, type CDPSession, type Page } from 'playwright';
import type { AppServer } from './app-server.ts';
import { Finger, Mouse, Pen, sleep, type Pointer } from './pointers.ts';
import { modelBoundsIn, type Bounds } from './png.ts';

/** The constraint bar's buttons, by their accessible names, left to right. */
export const CONSTRAINTS = ['Coincident', 'Horizontal', 'Vertical', 'Parallel', 'Perpendicular', 'Tangent', 'Equal', 'Concentric', 'Collinear', 'Midpoint', 'Symmetric', 'Fix', 'Dimension', 'Angle', 'Delete'];

/** The tablet the evidence was recorded on: an 11 inch landscape screen in CSS pixels. */
export const TABLET = { width: 1180, height: 820 };

/**
 * `desk`: a mouse and nothing else, the regression baseline.
 * `tablet`: a touch screen with no mouse, which is also what a pen is used
 * on. The page then reports `(pointer: coarse)` and `(hover: none)`.
 */
export type DeviceName = 'desk' | 'tablet';

/**
 * Both at one picture pixel a CSS pixel: nothing these tests assert on
 * depends on the pixel ratio (the live run measured the same pan at 1, 2
 * and 3), and at 2 the software renderer draws four times the pixels on
 * every frame. A test that is about the ratio passes `deviceScaleFactor`
 * to `Workbench.open`.
 */
const DEVICES: Record<DeviceName, BrowserContextOptions> = {
  desk: { viewport: TABLET, deviceScaleFactor: 1 },
  tablet: {
    viewport: TABLET,
    deviceScaleFactor: 1,
    hasTouch: true,
    isMobile: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 14; SM-X910) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  },
};

/**
 * How a page is opened: the browser context's own options, and the density
 * of the controls. `compact` unless a test asks otherwise: it is the density
 * every baseline was written in, on the tablet as on the desk. A test of the
 * touch density, and the size census under it, pass `comfortable`; `auto` is
 * the setting a new user has, where the page chooses by the device.
 * `prepare` runs on the page before it goes to the workspace: a request to
 * hold up, a script that watches the page from its first frame.
 */
export type WorkbenchOptions = BrowserContextOptions & {
  density?: 'compact' | 'comfortable' | 'auto';
  prepare?: (page: Page) => Promise<void>;
};

/**
 * Chromium as the evidence was recorded in: the new headless mode, with
 * WebGL on the software renderer. The default headless shell zooms the page
 * on a pinch too, but has no swipe back, so the test of it would pass there
 * for the wrong reason.
 */
export function openBrowser(): Promise<Browser> {
  return chromium.launch({
    headless: true,
    channel: 'chromium',
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'],
  });
}

/** Where the camera is, as the page reports it to its server. */
export interface CameraPose {
  position: [number, number, number];
  /**
   * The origin in today's build, whatever the view looks at: the page reads
   * the target into a plain object, which the camera library does not fill
   * (`pushCameraState` in `ui/src/main.ts`). Until that is fixed, compare
   * `position`, or `modelBounds()` for where the model is on screen.
   */
  target: [number, number, number];
  up: [number, number, number];
  projection: 'orthographic' | 'perspective';
}

/** A control on screen: where to press it and how big it is, in CSS pixels. */
export interface Control {
  /** Its accessible name, tooltip or caption. */
  name: string;
  /** Its centre. */
  x: number;
  y: number;
  width: number;
  height: number;
  disabled: boolean;
  /** Computed opacity: 0 is a control that only a hovering pointer reveals. */
  opacity: number;
}

/** One row of the size census: a control and the part of the workspace it is in. */
export interface MeasuredControl extends Control {
  tag: string;
  region: 'topbar' | 'toolbar' | 'rail' | 'left-panel' | 'right' | 'viewport-overlay' | 'offscreen';
  /**
   * What it belongs to, where its markup says: a file tab, a docked feature
   * dialog, a History row, the sketch constraint bar, a row of touch chips,
   * the status row, the numpad of a value field, or one of the two circles
   * by the view sphere that only a finger or a pen brings (pen mode beside it,
   * look straight at the sketch under it). Null for the rest, which `region` places.
   */
  part: 'tab' | 'dialog' | 'history-row' | 'constraints' | 'chips' | 'status' | 'numpad' | 'hand-circle' | null;
  /**
   * How much of the page takes a press for it, through its centre: the run
   * of points, across and down, that hit the control itself (or the label
   * it is pressed by). Wider than its box where it reaches out past it,
   * narrower where a neighbour lies over a part of it. Null when a press on
   * its centre is not its own: it is disabled, something lies over it, or it
   * is scrolled out of the list it is in (`clipped`).
   */
  hit: { width: number; height: number } | null;
  /** Its centre is outside a box that scrolls or clips it: a row below the fold of its list, a tool past the end of its bar. */
  clipped: boolean;
}

/** One row of the History panel. */
export interface HistoryRow {
  name: string;
  /** Its centre. */
  x: number;
  y: number;
  current: boolean;
  /** Its buttons: the eye, the menu dots. */
  buttons: Control[];
}

/** One event as the page saw it, in the capture phase on `window`. */
export interface SeenEvent {
  /** Milliseconds since the recording started. */
  t: number;
  type: string;
  target: string;
  pointerType?: string;
  pointerId?: number;
  button?: number;
  buttons?: number;
  x?: number;
  y?: number;
  detail?: number;
}

const EVENT_RECORDER = `(() => {
  if (window.__touchTestEvents) { window.__touchTestEvents.length = 0; return; }
  const seen = window.__touchTestEvents = [];
  const t0 = performance.now();
  const describe = (el) => {
    if (!el || !el.tagName) { return String(el && el.nodeName); }
    const name = el.getAttribute('aria-label') || el.getAttribute('data-role');
    return el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (name ? '[' + name + ']' : '');
  };
  const types = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'gotpointercapture', 'lostpointercapture',
    'mousedown', 'mousemove', 'mouseup', 'click', 'dblclick', 'auxclick', 'contextmenu',
    'touchstart', 'touchmove', 'touchend', 'touchcancel', 'wheel', 'dragstart', 'dragend', 'drop', 'focusin', 'focusout'];
  for (const type of types) {
    window.addEventListener(type, (e) => {
      const row = { t: Math.round(performance.now() - t0), type, target: describe(e.target) };
      if ('pointerType' in e) { row.pointerType = e.pointerType; row.pointerId = e.pointerId; }
      if ('button' in e) { row.button = e.button; row.buttons = e.buttons; }
      if ('clientX' in e) { row.x = Math.round(e.clientX); row.y = Math.round(e.clientY); }
      if (e.detail) { row.detail = e.detail; }
      seen.push(row);
    }, { capture: true, passive: true });
  }
})()`;

/**
 * One page of the workspace in one emulated device, with the three pointers
 * to drive it and the readings a test asserts on. A test opens its own, so
 * every test starts from the default camera and an empty selection.
 */
export class Workbench {
  readonly finger: Finger;
  readonly pen: Pen;
  readonly mouse: Mouse;

  /** Files a test added to the workspace, removed with the page. */
  private readonly extraFiles: string[] = [];
  /** Tabs a test opened through the server, closed with the page. */
  private readonly extraTabs: string[] = [];

  private constructor(
    readonly device: DeviceName,
    readonly server: AppServer,
    readonly context: BrowserContext,
    readonly page: Page,
    readonly cdp: CDPSession,
  ) {
    this.finger = new Finger(cdp);
    this.pen = new Pen(cdp);
    this.mouse = new Mouse(page);
  }

  /**
   * Opens the workspace with `model` loaded and on screen.
   *
   * The model is rendered before the page exists, because a page frames the
   * first scene it is given and keeps that framing for the ones after: a
   * page opened on the previous test's model would show this one off
   * centre. It is then rendered again with the page there, since the server
   * answers a render that asks for it only once the page has drawn the
   * newest scene, which is the one moment "loaded" is a fact.
   */
  static async open(browser: Browser, server: AppServer, device: DeviceName, model: string, options: WorkbenchOptions = {}): Promise<Workbench> {
    const { density = 'compact', prepare, ...contextOptions } = options;
    // The preferences are the server's, so one test's open code editor or
    // dragged pane width would be the next one's layout; every page starts
    // from the defaults instead.
    await fetch(`${server.url}/api/preferences/reset`, { method: 'POST' });
    // Left to itself (Auto) the page takes the comfortable density on any
    // device with a touch screen, which moves and resizes every control the
    // baselines were measured against. The density is pinned through the
    // saved preference, not the page's own storage: the saved one has the
    // last word when the preferences arrive (`applyLoadedPreferences`).
    await fetch(`${server.url}/api/preferences`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ uiDensity: density }),
    });
    await Workbench.render(server, model, false);
    const context = await browser.newContext({ ...DEVICES[device], ...contextOptions });
    // A runner that compiles these files with names kept (tsx) wraps the
    // functions sent to the page in a helper the page has not.
    await context.addInitScript('globalThis.__name = (it) => it;');
    // The same pin where the page looks first, and the only one a server
    // built before the setting existed honours: it sends no saved density,
    // and the page keeps the one its own storage names.
    await context.addInitScript(`try { localStorage.setItem('fluidcad-density', ${JSON.stringify(density)}); } catch {}`);
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    if (device === 'tablet') {
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 10 });
    }
    await prepare?.(page);
    const bench = new Workbench(device, server, context, page, cdp);
    // A new tab is on `about:blank`, so the workspace is the second entry of
    // its history: a swipe back has somewhere to go, as in a tab a user
    // arrived in from another page.
    await page.goto(server.url, { waitUntil: 'load' });
    await page.locator('#fluidcad-scene canvas').first().waitFor({ state: 'visible' });
    await bench.loadModel(model);
    // The code editor loads after the scene and holds the page up while it
    // does; Undo, greyed until then, says when it is done and undoing works.
    await bench.enabledControl('Undo');
    // The first scene is framed with an eased move; a gesture that starts
    // during it is measured against a pose that was never the start.
    await bench.cameraAtRest();
    return bench;
  }

  async close(): Promise<void> {
    await this.context.close();
    for (const tab of this.extraTabs.splice(0)) {
      await this.post('/api/files/close', { path: tab });
    }
    for (const file of this.extraFiles.splice(0)) {
      fs.rmSync(file, { force: true });
    }
  }

  private post(route: string, body: unknown): Promise<Response> {
    return fetch(`${this.server.url}${route}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  /** The density of the controls in force: what `<html data-density>` says. */
  density(): Promise<string | null> {
    return this.page.evaluate(() => document.documentElement.getAttribute('data-density'));
  }

  /** `finger`, `pen` or `mouse` by name, for a test body run with each. */
  pointer(kind: Pointer['kind']): Pointer {
    return this[kind];
  }

  // ---------------------------------------------------------------------------
  // The model and its file
  // ---------------------------------------------------------------------------

  /**
   * Writes `code` to the workspace file and has the server render it; back
   * when this page has the scene on screen. The framing of the view stays
   * as it was: see `open` for a model that should be framed afresh.
   */
  async loadModel(code: string): Promise<void> {
    await Workbench.render(this.server, code, true);
  }

  /**
   * Puts a model of several files on screen: an assembly and the parts it
   * inserts. The files are written beside the workspace's own model, `entry`
   * is opened as a tab and rendered, and this page shows it when this
   * returns. All of it is gone again when the page closes: the tab, the
   * files, and the scene, which the next page's own model replaces.
   *
   * @param files Each file's name and code.
   * @param entry The name of the one to show.
   * @returns Where `entry` is on disk: what the UI writes its edits into.
   */
  async loadProject(files: Record<string, string>, entry: string): Promise<string> {
    const folder = path.dirname(this.server.modelFile);
    for (const [name, code] of Object.entries(files)) {
      const file = path.join(folder, name);
      fs.writeFileSync(file, code);
      this.extraFiles.push(file);
    }
    const shown = path.join(folder, entry);
    this.extraTabs.push(shown);
    await this.post('/api/files/open', { path: shown });
    const response = await this.post('/api/render', { filePath: shown, code: files[entry], awaitUi: true });
    const outcome = (await response.json()) as { state?: string; uiApplied?: boolean };
    if (outcome.state !== 'rendered' || outcome.uiApplied !== true) {
      throw new Error(`The project did not come on screen: ${JSON.stringify(outcome).slice(0, 400)}`);
    }
    // The page frames a model of another kind afresh, with an eased move.
    await this.cameraAtRest();
    return shown;
  }

  /** @param awaitPage Hold the answer until a connected page has drawn the scene, and fail if none has. */
  private static async render(server: AppServer, code: string, awaitPage: boolean): Promise<void> {
    fs.writeFileSync(server.modelFile, code);
    const response = await fetch(`${server.url}/api/render`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ filePath: server.modelFile, code, awaitUi: awaitPage }),
    });
    const outcome = (await response.json()) as { state?: string; uiApplied?: boolean; error?: string };
    if (outcome.state !== 'rendered') {
      throw new Error(`The model did not render: ${JSON.stringify(outcome).slice(0, 400)}`);
    }
    if (awaitPage && outcome.uiApplied !== true) {
      throw new Error('The model rendered, but the page did not put it on screen within the server\'s wait.');
    }
  }

  /** The workspace file as it is on disk: with no editor attached, the server writes every apply of the UI into it. */
  source(): string {
    return fs.readFileSync(this.server.modelFile, 'utf8');
  }

  /** The statements of the file that match, trimmed, in file order: `statements(/line\(/)`. */
  statements(matching: RegExp): string[] {
    return this.source().split('\n').map((line) => line.trim()).filter((line) => matching.test(line));
  }

  // ---------------------------------------------------------------------------
  // The camera
  // ---------------------------------------------------------------------------

  /** The pose the page last reported (it reports at most five times a second). */
  async camera(): Promise<CameraPose> {
    const response = await fetch(`${this.server.url}/api/camera/state`);
    if (!response.ok) {
      throw new Error(`No camera state: ${await response.text()}`);
    }
    return (await response.json()) as CameraPose;
  }

  /**
   * The pose once it has stopped changing: the camera eases to rest after a
   * gesture and the page reports it in steps, so one reading mid-ease is not
   * where the view ends up. Still for four readings in a row counts as rest.
   */
  async cameraAtRest(): Promise<CameraPose> {
    let last = JSON.stringify(await this.camera());
    let still = 0;
    const deadline = Date.now() + 10_000;
    while (still < 4) {
      if (Date.now() > deadline) {
        throw new Error('The camera was still moving after ten seconds.');
      }
      await sleep(120);
      const now = JSON.stringify(await this.camera());
      still = now === last ? still + 1 : 0;
      last = now;
    }
    return JSON.parse(last) as CameraPose;
  }

  /**
   * Where the model is on screen, from a picture of the page: the box
   * around the pixels of its faces. The camera pose alone cannot say this,
   * since it does not carry the zoom.
   */
  async modelBounds(): Promise<Bounds | null> {
    await this.cameraAtRest();
    return modelBoundsIn(await this.picture());
  }

  /**
   * The page as it is drawn now, at one picture pixel a CSS pixel. For what
   * only the 3D view shows (a rubber band, a highlight), compared with
   * `changedPixels` against a picture from before.
   */
  async picture(): Promise<Buffer> {
    // Two frames: what an event just changed is drawn in the next one.
    await this.page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    return this.page.screenshot({ scale: 'css' });
  }

  // ---------------------------------------------------------------------------
  // The page
  // ---------------------------------------------------------------------------

  /** `visualViewport.scale`: 1 unless the browser has zoomed the page itself. */
  pageScale(): Promise<number> {
    return this.page.evaluate(() => window.visualViewport!.scale);
  }

  /** The address the tab is on; `about:blank` after a swipe back out of the app. */
  url(): string {
    return this.page.url();
  }

  /** What the device tells stylesheets about itself. */
  media(): Promise<{ coarse: boolean; hover: boolean; anyFine: boolean; anyHover: boolean; maxTouchPoints: number; dpr: number }> {
    return this.page.evaluate(() => ({
      coarse: matchMedia('(pointer: coarse)').matches,
      hover: matchMedia('(hover: hover)').matches,
      anyFine: matchMedia('(any-pointer: fine)').matches,
      anyHover: matchMedia('(any-hover: hover)').matches,
      maxTouchPoints: navigator.maxTouchPoints,
      dpr: devicePixelRatio,
    }));
  }

  /** Starts recording input events, or empties the record. */
  async recordEvents(): Promise<void> {
    await this.page.evaluate(EVENT_RECORDER);
  }

  /** The events since `recordEvents()` or the last call, oldest first. */
  events(): Promise<SeenEvent[]> {
    return this.page.evaluate(() => {
      const seen = (window as unknown as { __touchTestEvents?: SeenEvent[] }).__touchTestEvents ?? [];
      return seen.splice(0);
    });
  }

  // ---------------------------------------------------------------------------
  // Selection
  // ---------------------------------------------------------------------------

  /**
   * What the 3D view says is selected: the lines of the selection card and
   * the measurement beside it, e.g. `['Plane', 'Area', '3685.84 mm²']`, and
   * `[]` when nothing is. The hint line ("Ctrl+click another…", "Tap
   * another…") is left out: it is advice, and its wording is not the
   * selection; `selectionHint()` reads it.
   */
  selection(): Promise<string[]> {
    return this.page.evaluate(() => {
      const row = document.querySelector('[data-ref="bottom-right-row"]');
      if (!row) {
        return [];
      }
      const lines: string[] = [];
      for (const member of row.children) {
        // The chips of the row (unit, grid spacing) are buttons a user
        // presses; the readouts of a selection cannot be pressed.
        if (!(member instanceof HTMLElement) || member.getClientRects().length === 0 || member.querySelector('button, input, select') || member.matches('button')) {
          continue;
        }
        for (const leaf of member.querySelectorAll('*')) {
          // An icon's parts are leaves too, and have no text of their own.
          const text = leaf instanceof HTMLElement && leaf.children.length === 0 ? leaf.innerText.trim() : '';
          if (text && !leaf.closest('[data-ref="measure-hint"]') && !/^Loading/.test(text)) {
            lines.push(text);
          }
        }
      }
      return lines;
    });
  }

  /** The advice under a selected face or edge on how to add the next one; null when none shows. */
  selectionHint(): Promise<string | null> {
    return this.page.evaluate(() => {
      const hint = document.querySelector<HTMLElement>('[data-ref="bottom-right-row"] [data-ref="measure-hint"]');
      return hint && hint.getClientRects().length > 0 ? hint.innerText.trim() : null;
    });
  }

  // ---------------------------------------------------------------------------
  // The sketcher
  // ---------------------------------------------------------------------------

  /**
   * The constraint bar's buttons that can be pressed now. The bar is the one
   * place the page says what a sketch selection is: a line enables
   * Horizontal, Vertical, Dimension and Delete, a point Fix and Dimension,
   * nothing leaves Dimension alone. Under the comfortable density those are
   * also all it shows (`constraintButtons`).
   */
  enabledConstraints(): Promise<string[]> {
    return this.page.evaluate((names) => [...document.querySelectorAll<HTMLButtonElement>('button')]
      .filter((button) => names.includes(button.getAttribute('aria-label') ?? '') && !button.disabled && button.getClientRects().length > 0)
      .map((button) => button.getAttribute('aria-label')!), CONSTRAINTS);
  }

  /** The constraint bar's buttons as they are shown, left to right: a greyed one with a `!` after its name. */
  constraintButtons(): Promise<string[]> {
    return this.page.evaluate((names) => [...document.querySelectorAll<HTMLButtonElement>('button')]
      .filter((button) => names.includes(button.getAttribute('aria-label') ?? '') && button.getClientRects().length > 0)
      .map((button) => `${button.getAttribute('aria-label')}${button.disabled ? '!' : ''}`), CONSTRAINTS);
  }

  /**
   * The numpad under the value field that is open, which a finger's or a
   * pen's tap on the readout brings: its box, and its keys by what they type
   * (`'7'`, `'.'`, `'-'`) or do (`'backspace'`, `'keyboard'`). Null while no
   * numpad is on screen.
   */
  numpad(): Promise<{ left: number; top: number; right: number; bottom: number; keys: Record<string, { x: number; y: number }> } | null> {
    return this.page.evaluate(() => {
      const pad = [...document.querySelectorAll<HTMLElement>('[data-ref="value-keypad"]')].find((el) => el.getClientRects().length > 0);
      if (!pad) {
        return null;
      }
      const box = pad.getBoundingClientRect();
      const keys = [...pad.querySelectorAll<HTMLElement>('[data-keypad-key]')]
        .filter((key) => key.getClientRects().length > 0)
        .map((key) => {
          const rect = key.getBoundingClientRect();
          return [key.dataset.keypadKey!, { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) }] as const;
        });
      return { left: box.left, top: box.top, right: box.right, bottom: box.bottom, keys: Object.fromEntries(keys) };
    });
  }

  /** Presses keys of the numpad one after the other, each where it is then. */
  async pressKeys(pointer: Pointer, keys: readonly string[]): Promise<void> {
    for (const name of keys) {
      const key = (await this.numpad())?.keys[name];
      if (!key) {
        throw new Error(`No key "${name}" on screen: ${JSON.stringify(await this.numpad())}`);
      }
      await pointer.tap(key.x, key.y);
    }
  }

  /** Whether a sketch is being edited: its toolbar has replaced the feature tools. */
  async inSketch(): Promise<boolean> {
    return (await this.control('Finish sketch')) !== null;
  }

  // ---------------------------------------------------------------------------
  // Panels and panes
  // ---------------------------------------------------------------------------

  /**
   * The feature tree's column (History; an assembly's Parts) and the scene
   * beside or behind it, in CSS px; `column` is null while the tree is closed.
   */
  tree(): Promise<{ column: { left: number; right: number; bottom: number } | null; scene: { left: number; right: number } }> {
    return this.page.evaluate(() => {
      const column = [...document.querySelectorAll('[data-rail-panel]')].find((el) => el.getClientRects().length > 0)?.getBoundingClientRect();
      const scene = document.querySelector('#fluidcad-scene canvas')!.getBoundingClientRect();
      return {
        column: column ? { left: Math.round(column.left), right: Math.round(column.right), bottom: Math.round(column.bottom) } : null,
        scene: { left: Math.round(scene.left), right: Math.round(scene.right) },
      };
    });
  }

  /**
   * Gives the window another size, as turning the tablet does, and waits until
   * the scene has taken it and the view has settled. The page draws everything
   * anew for it, and a tap in the middle of that is aimed at where things were.
   */
  async resize(viewport: { width: number; height: number }): Promise<void> {
    await this.page.setViewportSize(viewport);
    const deadline = Date.now() + 6_000;
    while ((await this.tree()).scene.right !== viewport.width) {
      if (Date.now() > deadline) {
        throw new Error(`The scene did not take the window's new width: ${JSON.stringify(await this.tree())}`);
      }
      await sleep(50);
    }
    await this.cameraAtRest();
  }

  /**
   * Opens the feature tree with its button on the rail. Under the comfortable
   * density a page starts with it closed, and it docks: the scene begins where
   * the column ends, and everything in it is that much further right, so the
   * coordinates of `models.ts` hold only while it is closed. (Compact, it is
   * open from the start and floats over the scene.)
   *
   * @param name The button's: `'Feature tree'`, or `'Parts'` in an assembly.
   */
  async openTree(pointer: Pointer, name = 'Feature tree'): Promise<void> {
    if ((await this.tree()).column) {
      throw new Error('The feature tree is open already.');
    }
    await this.press(pointer, name);
    const deadline = Date.now() + 6_000;
    for (;;) {
      const { column, scene } = await this.tree();
      if (column && scene.left === column.right) {
        break;
      }
      if (Date.now() > deadline) {
        throw new Error(`The feature tree did not dock beside the scene: ${JSON.stringify({ column, scene })}`);
      }
      await sleep(50);
    }
    // The canvas took its new width; the view settles on it.
    await this.cameraAtRest();
  }

  /**
   * The picks a feature dialog holds, one string a chip: `'Edge · Extrude 1'`.
   * @param panel The dialog, e.g. `#fluidcad-modify-pick-active`.
   */
  picks(panel: string): Promise<string[]> {
    return this.page.evaluate((selector) => [...document.querySelectorAll<HTMLElement>(`${selector} button`)]
      // A chip is what carries a remove button.
      .filter((button) => button.textContent!.trim() === '\u2715' || /^Remove/.test(button.getAttribute('aria-label') ?? ''))
      .map((button) => button.parentElement!.innerText.replace(/\s+/g, ' ').replace('\u2715', '').trim()), panel);
  }

  /**
   * The code pane on the left once it is open: how wide it is, and where
   * the handle on its edge is grabbed. Null while it is closed.
   */
  codePane(): Promise<{ width: number; handle: { x: number; y: number; width: number; touchAction: string } } | null> {
    return this.page.evaluate(() => {
      const editor = document.querySelector('.monaco-editor');
      const handle = [...document.querySelectorAll<HTMLElement>('[data-ref="resize"], [title="Drag to resize"]')]
        .find((candidate) => candidate.getBoundingClientRect().height > 0);
      if (!editor || editor.getClientRects().length === 0 || !handle) {
        return null;
      }
      const rect = handle.getBoundingClientRect();
      return {
        width: Math.round(editor.getBoundingClientRect().width),
        handle: {
          x: Math.round(rect.x + rect.width / 2),
          y: Math.round(rect.y + rect.height / 2),
          width: rect.width,
          touchAction: getComputedStyle(handle).touchAction,
        },
      };
    });
  }

  /**
   * Opens the code pane with `pointer` and returns it once its width has
   * stopped changing: the pane slides open, and a handle grabbed mid-slide
   * is not where it will be.
   */
  async openCodePane(pointer: Pointer): Promise<NonNullable<Awaited<ReturnType<Workbench['codePane']>>>> {
    await this.press(pointer, 'Code editor');
    await this.page.locator('.monaco-editor').first().waitFor({ state: 'visible' });
    let last = await this.codePane();
    for (let still = 0; still < 3;) {
      await sleep(100);
      const now = await this.codePane();
      still = now && last && now.width === last.width && now.handle.x === last.handle.x ? still + 1 : 0;
      last = now;
    }
    return last!;
  }

  /**
   * Opens `count` more files as tabs, through the strip's `+` and its
   * filter, so the strip holds more tabs than it shows. The files are new,
   * empty parts in the workspace, gone again when the page closes. Returns
   * their names in the order they were opened.
   */
  async openTabs(pointer: Pointer, count: number): Promise<string[]> {
    const names = Array.from({ length: count }, (_, index) => `strip-of-tabs-${index + 1}.part.js`);
    for (const name of names) {
      const file = path.join(path.dirname(this.server.modelFile), name);
      fs.writeFileSync(file, 'export {};\n');
      this.extraFiles.push(file);
    }
    for (const name of names) {
      const before = (await this.tabStrip()).tabs.length;
      await this.press(pointer, 'Open a file');
      await this.page.waitForFunction(() => document.activeElement instanceof HTMLInputElement);
      await this.page.keyboard.type(name);
      await this.page.keyboard.press('Enter');
      await this.page.waitForFunction((had) => document.querySelectorAll('[data-tab-key]').length > had, before);
    }
    // A tab opens before its model is the scene's, and the strip scrolls to
    // the scene's tab when that lands: a swipe begun meanwhile is undone.
    let last = JSON.stringify(await this.tabStrip());
    for (let still = 0; still < 5;) {
      await sleep(100);
      const now = JSON.stringify(await this.tabStrip());
      still = now === last ? still + 1 : 0;
      last = now;
    }
    return names;
  }

  /**
   * The file tabs in strip order, each with its box on the page, and the
   * part of the page the strip shows them through: a tab outside `left` to
   * `right` is scrolled out of view. `active` is the tab that wears the
   * active tab's background; `lifted` the tabs a press has picked up, which
   * follow the pointer until it lets go.
   */
  tabStrip(): Promise<{ tabs: { name: string; left: number; right: number; y: number }[]; left: number; right: number; active: string | null; lifted: string[] }> {
    return this.page.evaluate(() => {
      const tabs = [...document.querySelectorAll<HTMLElement>('[data-tab-key]')];
      const view = tabs[0]?.parentElement?.parentElement?.getBoundingClientRect();
      return {
        tabs: tabs.map((tab) => {
          const rect = tab.getBoundingClientRect();
          return { name: tab.dataset.tabKey!.split('/').pop()!, left: Math.round(rect.left), right: Math.round(rect.right), y: Math.round(rect.top + rect.height / 2) };
        }),
        left: Math.round(view?.left ?? 0),
        right: Math.round(view?.right ?? 0),
        active: tabs.find((tab) => tab.classList.contains('bg-base-300'))?.dataset.tabKey!.split('/').pop() ?? null,
        lifted: tabs.filter((tab) => tab.hasAttribute('data-dragging')).map((tab) => tab.dataset.tabKey!.split('/').pop()!),
      };
    });
  }

  // ---------------------------------------------------------------------------
  // Controls
  // ---------------------------------------------------------------------------

  /**
   * A visible control by its accessible name, tooltip or caption; null when
   * none is on screen. `exact: false` matches a part of the name.
   */
  control(name: string, exact = true): Promise<Control | null> {
    return this.page.evaluate(([name, exact]) => {
      const nameOf = (el: Element) => (el.getAttribute('aria-label') || (el as HTMLElement).title || el.textContent!.trim());
      const all = [...document.querySelectorAll<HTMLElement>('button, [role="button"], [role="menuitem"], [role="tab"], a, label, summary')]
        .filter((el) => el.getClientRects().length > 0);
      const found = all.find((el) => {
        const caption = el.textContent!.trim();
        return exact ? nameOf(el) === name || caption === name : nameOf(el).includes(name as string) || caption.includes(name as string);
      });
      if (!found) {
        return null;
      }
      const rect = found.getBoundingClientRect();
      return {
        name: nameOf(found).slice(0, 80),
        x: Math.round(rect.x + rect.width / 2),
        y: Math.round(rect.y + rect.height / 2),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        disabled: (found as HTMLButtonElement).disabled === true || found.getAttribute('aria-disabled') === 'true',
        opacity: Number(getComputedStyle(found).opacity),
      };
    }, [name, exact] as const);
  }

  /** The control, waited for: a toolbar swaps its buttons a moment after the mode changes. */
  async controlOnScreen(name: string, exact = true): Promise<Control> {
    const deadline = Date.now() + 15_000;
    for (;;) {
      const control = await this.control(name, exact);
      if (control) {
        return control;
      }
      if (Date.now() > deadline) {
        throw new Error(`No control named "${name}" came on screen.`);
      }
      await sleep(100);
    }
  }

  /** The control, waited for until it takes a press: some are greyed until what they work with has loaded. */
  async enabledControl(name: string, exact = true): Promise<Control> {
    const deadline = Date.now() + 15_000;
    for (;;) {
      const control = await this.controlOnScreen(name, exact);
      if (!control.disabled) {
        return control;
      }
      if (Date.now() > deadline) {
        throw new Error(`The control named "${name}" stayed greyed.`);
      }
      await sleep(100);
    }
  }

  /** Presses a control at its centre with the given pointer, once it is on screen. */
  async press(pointer: Pointer, name: string, exact = true): Promise<Control> {
    const control = await this.controlOnScreen(name, exact);
    await pointer.tap(control.x, control.y);
    return control;
  }

  /** The rows of the History panel, top to bottom. */
  historyRows(): Promise<HistoryRow[]> {
    return this.page.evaluate(() => [...document.querySelectorAll<HTMLElement>('[data-display-index]')]
      .filter((row) => row.getClientRects().length > 0)
      .map((row) => {
        const rect = row.getBoundingClientRect();
        return {
          name: (row.querySelector('span.truncate')?.textContent ?? row.innerText).replace(/\s+/g, ' ').trim(),
          x: Math.round(rect.x + rect.width / 2),
          y: Math.round(rect.y + rect.height / 2),
          current: row.dataset.current === 'true',
          buttons: [...row.querySelectorAll<HTMLElement>('button')].map((button) => {
            const box = button.getBoundingClientRect();
            return {
              name: button.getAttribute('aria-label') || button.title || button.textContent!.trim(),
              x: Math.round(box.x + box.width / 2),
              y: Math.round(box.y + box.height / 2),
              width: Math.round(box.width),
              height: Math.round(box.height),
              disabled: (button as HTMLButtonElement).disabled,
              opacity: Number(getComputedStyle(button).opacity),
            };
          }),
        };
      }));
  }

  /** The row of the History panel with this name, waited for. */
  async historyRow(name: string): Promise<HistoryRow> {
    const deadline = Date.now() + 15_000;
    for (;;) {
      const row = (await this.historyRows()).find((candidate) => candidate.name === name);
      if (row) {
        return row;
      }
      if (Date.now() > deadline) {
        throw new Error(`No History row named "${name}".`);
      }
      await sleep(100);
    }
  }

  /**
   * The captions of the rows of the menu that is open, top to bottom; `[]`
   * when none is. Covers the three kinds of menu the workspace has: the
   * shared popup menu (tabs, chips), the lists the History panel and its
   * rows open, and the 3D view's own selection menu. Section headers are
   * not rows, and a toolbar dropdown is not a menu: it is a grid of tool
   * buttons, found with `control()`.
   */
  menuItems(): Promise<string[]> {
    return this.page.evaluate(() => [...document.querySelectorAll<HTMLElement>('[role="menu"] button, [role="menu"] [role="menuitem"], ul.menu button, ul.menu a, #fluidcad-measure-select-menu button')]
      .filter((item) => item.getClientRects().length > 0)
      .map((item) => item.innerText.replace(/\s+/g, ' ').trim())
      .filter((caption) => caption.length > 0));
  }

  /**
   * The shared popup menu that is open (a tab's, a chip's): its box on the
   * page and the height of its shortest row; null when none is open.
   */
  popupMenu(): Promise<{ left: number; top: number; right: number; bottom: number; rowHeight: number } | null> {
    return this.page.evaluate(() => {
      const menu = [...document.querySelectorAll<HTMLElement>('[role="menu"]')].find((el) => el.getClientRects().length > 0);
      if (!menu) {
        return null;
      }
      const rect = menu.getBoundingClientRect();
      const rows = [...menu.querySelectorAll<HTMLElement>(':scope > [role="menuitem"]')].map((row) => row.getBoundingClientRect().height);
      return {
        left: Math.round(rect.left), top: Math.round(rect.top), right: Math.round(rect.right), bottom: Math.round(rect.bottom),
        rowHeight: Math.round(Math.min(...rows)),
      };
    });
  }

  /**
   * The size census: every control a finger could be asked to press, with
   * its rendered size, how much of the page takes a press for it, and the
   * part of the workspace it is in. The code editor's own controls are left
   * out; they are Monaco's.
   */
  controlSizes(): Promise<MeasuredControl[]> {
    return this.page.evaluate(() => {
      const nameOf = (el: Element) => (el.getAttribute('aria-label') || (el as HTMLElement).title || el.textContent!.trim() || el.className.toString().slice(0, 30))
        .replace(/\s+/g, ' ').slice(0, 40);
      const regionOf = (rect: DOMRect) => {
        if (rect.y < 48) { return 'topbar'; }
        if (rect.y < 104) { return 'toolbar'; }
        if (rect.x < 48) { return 'rail'; }
        if (rect.x < 290) { return 'left-panel'; }
        if (rect.x > 900 && rect.y < 700) { return 'right'; }
        return 'viewport-overlay';
      };
      const partOf = (el: Element): MeasuredControl['part'] => {
        if (el.closest('[data-tab-key]')) { return 'tab'; }
        if (el.closest('.fluidcad-dialog-column')) { return 'dialog'; }
        if (el.closest('[data-display-index]')) { return 'history-row'; }
        if (el.closest('[data-ref="touch-chips"]')) { return 'chips'; }
        if (el.closest('[data-ref="bottom-right-row"]')) { return 'status'; }
        if (el.closest('[data-ref="value-keypad"]')) { return 'numpad'; }
        if (el.matches('[data-role="pen-mode"], [data-role="normal-view"]')) { return 'hand-circle'; }
        // The constraint bar is the panel that holds Coincident.
        return el.closest('.panel-bg')?.querySelector(':scope > * > button[aria-label="Coincident"]') ? 'constraints' : null;
      };
      // No further than this from the centre: twice the size any control is asked to be.
      const REACH = 88;
      const hitOf = (el: HTMLElement, rect: DOMRect): MeasuredControl['hit'] => {
        const label = el.closest('label');
        const takes = (x: number, y: number) => {
          const at = document.elementFromPoint(x, y);
          return at !== null && (el.contains(at) || (label !== null && label.contains(at)));
        };
        const cx = rect.x + rect.width / 2;
        const cy = rect.y + rect.height / 2;
        if (!takes(cx, cy)) {
          return null;
        }
        const run = (dx: number, dy: number) => {
          let reach = 0;
          while (reach < REACH && takes(cx + dx * (reach + 1), cy + dy * (reach + 1))) {
            reach += 1;
          }
          return reach;
        };
        return { width: run(-1, 0) + run(1, 0) + 1, height: run(0, -1) + run(0, 1) + 1 };
      };
      const clippedAt = (el: HTMLElement, rect: DOMRect): boolean => {
        const cx = rect.x + rect.width / 2;
        const cy = rect.y + rect.height / 2;
        for (let box = el.parentElement; box && box !== document.body; box = box.parentElement) {
          const style = getComputedStyle(box);
          if (style.overflowX === 'visible' && style.overflowY === 'visible') {
            continue;
          }
          const frame = box.getBoundingClientRect();
          if ((style.overflowX !== 'visible' && (cx < frame.left || cx > frame.right)) || (style.overflowY !== 'visible' && (cy < frame.top || cy > frame.bottom))) {
            return true;
          }
        }
        return false;
      };
      const selector = 'button, [role="button"], [role="tab"], [role="menuitem"], a[href], input, select, summary, [draggable="true"], [class*="handle"], [class*="resize"], [class*="splitter"], [class*="grip"]';
      const seen = new Set<string>();
      const rows: MeasuredControl[] = [];
      for (const el of document.querySelectorAll<HTMLElement>(selector)) {
        if (el.getClientRects().length === 0 || el.closest('.monaco-editor')) {
          continue;
        }
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) {
          continue;
        }
        const offscreen = rect.right < 0 || rect.bottom < 0 || rect.x > innerWidth || rect.y > innerHeight;
        const key = nameOf(el) + Math.round(rect.x) + Math.round(rect.y);
        if (seen.has(key)) {
          continue;
        }
        seen.add(key);
        rows.push({
          name: nameOf(el),
          tag: el.tagName.toLowerCase(),
          region: offscreen ? 'offscreen' : regionOf(rect),
          part: partOf(el),
          hit: offscreen ? null : hitOf(el, rect),
          clipped: clippedAt(el, rect),
          x: Math.round(rect.x + rect.width / 2),
          y: Math.round(rect.y + rect.height / 2),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
          disabled: (el as HTMLButtonElement).disabled === true,
          opacity: Number(getComputedStyle(el).opacity),
        });
      }
      return rows;
    });
  }

  /** The visible text fields outside the code editor: where they are, what they hold, which has the focus. */
  textFields(): Promise<{
    value: string; x: number; y: number; width: number; height: number; type: string; inputMode: string | null; focused: boolean;
    /**
     * The value is selected as a whole for the next key to replace: by the
     * browser for a mouse, and by the app for a finger or a pen, with no more
     * than a caret of the browser's. A selection of the browser's under a
     * finger is what brings Android's text menu.
     */
    selected: 'browser' | 'app' | null;
  }[]> {
    return this.page.evaluate(() => [...document.querySelectorAll<HTMLInputElement>('input, textarea')]
      .filter((field) => field.getClientRects().length > 0 && !field.closest('.monaco-editor') && field.type !== 'checkbox')
      .map((field) => {
        const rect = field.getBoundingClientRect();
        return {
          value: field.value,
          x: Math.round(rect.x + rect.width / 2),
          y: Math.round(rect.y + rect.height / 2),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
          type: field.type,
          inputMode: field.getAttribute('inputmode'),
          focused: document.activeElement === field,
          selected: field.selectionStart !== field.selectionEnd
            ? 'browser' as const
            : field.hasAttribute('data-value-selected') && getComputedStyle(field).backgroundImage !== 'none' ? 'app' as const : null,
        };
      }));
  }
}

/**
 * Polls `read` for `ms` and returns its last value, or the first one that
 * fails `holds`. For "nothing happened" claims, which no event announces:
 * the reading has to hold for as long as the effect took when it did happen.
 */
export async function throughout<T>(ms: number, read: () => T | Promise<T>, holds: (value: T) => boolean): Promise<T> {
  const deadline = Date.now() + ms;
  let value = await read();
  while (holds(value) && Date.now() < deadline) {
    await sleep(100);
    value = await read();
  }
  return value;
}
