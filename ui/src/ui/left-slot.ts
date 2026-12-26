/**
 * The left slot: one resizable area beside the panel rail that the code
 * editor, the Hub panel and whatever docks there next take turns in. Only
 * one occupant holds it at a time.
 *
 * Each occupant {@link register}s a `close()`. {@link take} closes every
 * other occupant first, then sizes the taker; {@link release} hands the
 * width back to the scene. An occupant closed because another one took the
 * slot calls `release` like any close, and that is a no-op: the slot is no
 * longer its to release, so the scene's edge goes straight from one width
 * to the next.
 *
 * The geometry is one CSS custom property on `<html>`,
 * `--fluidcad-editor-width` (registered in `styles.css`, so it animates),
 * which `--fluidcad-dock-left` and `--fluidcad-scene-left` fold in: the
 * slot takes width from the scene rather than covering it. The width is
 * shared: whoever drags the edge sets it for everyone, clamped to keep
 * 280 px of scene. The feature tree's column takes its own share of that
 * scene where it is docked (tablet mode, `--fluidcad-tree-width`), so it is
 * counted, and {@link layout} measures again when it comes or goes.
 *
 * Two layouts do not dock ({@link LeftSlot.modeFor}). Below 640 px the
 * holder covers the scene whole, as it always did. And from there up to the
 * desktop layout's width (the `medium` layout class, ui/layout-class.ts), a
 * holder that would leave the scene narrower than
 * {@link USABLE_SCENE_WIDTH} lies over the scene at its own width instead of
 * pushing it: an upright tablet with the code pane open kept 350 px of
 * scene, most of it under the History column, or 130 beside that column
 * docked. Lying over it (and over a docked History column), the holder is
 * a drawer: a finger's or a pen's tap on the scene beside it closes it.
 */

import { exceedsTapSlop } from '../input/pointer-kind';
import { MEDIUM_MIN_WIDTH, layoutClassFor } from './layout-class';
import { GLOBAL_PANEL_WIDTH_VARIABLE, TREE_WIDTH_VARIABLE } from './rail-styles';
// The holder ends above an on-screen keyboard (`[data-left-slot]` in
// styles.css reads `--keyboard-inset`); importing the tracker starts it.
import './keyboard-inset';

export interface LeftSlotOccupant {
  /**
   * Leave the slot: another occupant takes it. Hide, say so (onOpenChange),
   * and call {@link LeftSlot.release} as any close does. Called whether or
   * not this occupant is open, so it must be idempotent.
   */
  close(): void;
}

/** What {@link LeftSlot.take} sizes: the occupant's element, and the narrowest it goes. */
export type LeftSlotPanel = {
  el: HTMLElement;
  minWidth: number;
};

export type LeftSlotOptions = {
  /** The width before any is set (the saved preference arrives later, through {@link LeftSlot.setWidth}). */
  width?: number;
  /** The user dragged the slot's edge to `width` (the page saves it). */
  onResize?(width: number): void;
};

type Holder = LeftSlotPanel & { occupant: LeftSlotOccupant };

/**
 * How the holder sits: `dock` beside the scene, which it pushes; `overlay`
 * over the scene at its own width; `cover` over all of the scene.
 */
export type LeftSlotMode = 'dock' | 'overlay' | 'cover';

/** On the holder's element, so styles.css can tell how it sits: one of {@link LeftSlotMode}. */
export const LEFT_SLOT_ATTR = 'data-left-slot';

const WIDTH_VARIABLE = '--fluidcad-editor-width';
const ANIMATING_CLASS = 'fluidcad-editor-animating';
const DEFAULT_WIDTH = 420;
/** Leave at least this much scene visible, however hard the edge is dragged. */
const MIN_SCENE_WIDTH = 280;
/**
 * The narrowest scene worth docking beside, in the `medium` layout: the
 * width under which a whole window is laid out as a phone's
 * (`MEDIUM_MIN_WIDTH`). The History column (232 px where it floats) and a
 * docked feature dialog (256 px) lie over the scene's two sides, 488 px of
 * it: on a 1024 px window the code pane at its default width left a 556 px
 * scene, 68 px of it clear. A History column docked beside the scene takes
 * its width before this is asked, which comes to the same. A scene that narrow is not worked in, so the holder
 * lies over it instead and the scene keeps the window's width; a pane
 * dragged narrow enough to leave 640 px docks as it always did.
 */
export const USABLE_SCENE_WIDTH = MEDIUM_MIN_WIDTH;
/**
 * The resize handle is 4 px wide, which a mouse finds and a finger does not.
 * Where the main pointer is a finger an unseen strip around it takes the
 * press as well, 24 px in all, the way the History panel's breakpoint bar
 * grows its own reach (`timeline-breakpoint-bar.css`). It leans outward: 14 px
 * over the scene, where the gap before a floating column is (a docked one
 * keeps its rows' own padding there), and 6 px over the pane, where the code
 * editor keeps its scrollbar. A mouse gets the same
 * 4 px as ever, so no click beside the edge changes hands.
 *
 * The same under the comfortable density (`comfortable:`, ui/density.ts),
 * whatever the main pointer is: a 2-in-1 with its keyboard attached reports
 * a mouse while its screen is being touched, and the density is what knows.
 */
const HANDLE_REACH =
  'pointer-coarse:before:absolute pointer-coarse:before:inset-y-0 '
  + 'pointer-coarse:before:-left-1.5 pointer-coarse:before:-right-3.5 '
  + 'comfortable:before:absolute comfortable:before:inset-y-0 '
  + 'comfortable:before:-left-1.5 comfortable:before:-right-3.5';

export class LeftSlot {
  private readonly occupants = new Set<LeftSlotOccupant>();
  private holder: Holder | null = null;
  private current: number;
  /** The width the holder was last given, clamped for it. */
  private applied = 0;
  /** What the docked panels took from the scene when {@link applied} was worked out, px ({@link LeftSlot.panelsWidth}). */
  private panelsCounted = 0;
  /** Stops listening for the tap that closes an overlaid holder; null while none is listened for. */
  private unwatchOutside: (() => void) | null = null;
  private watchingWindow = false;

  constructor(private readonly options: LeftSlotOptions = {}) {
    this.current = options.width ?? DEFAULT_WIDTH;
  }

  /** Join the slot; the returned function leaves it (a destroyed panel). */
  register(occupant: LeftSlotOccupant): () => void {
    this.occupants.add(occupant);
    return () => {
      this.occupants.delete(occupant);
      if (this.holder?.occupant === occupant) {
        this.holder = null;
        this.watchOutside(false);
      }
    };
  }

  /**
   * `occupant` takes the slot: every other occupant closes, then `panel`
   * takes the shared width (animated), clamped to its own minimum.
   */
  take(occupant: LeftSlotOccupant, panel: LeftSlotPanel): void {
    // The one it takes the slot from no longer sits in it, however it sat.
    this.holder?.el.removeAttribute(LEFT_SLOT_ATTR);
    this.holder = { occupant, ...panel };
    this.watchWindow();
    for (const other of [...this.occupants]) {
      if (other !== occupant) {
        other.close();
      }
    }
    this.measure();
    this.fit(true);
  }

  /** `occupant` closed: if it held the slot, the width goes back to the scene. */
  release(occupant: LeftSlotOccupant): void {
    if (this.holder?.occupant !== occupant) {
      return;
    }
    this.holder.el.removeAttribute(LEFT_SLOT_ATTR);
    this.holder = null;
    this.watchOutside(false);
    LeftSlot.setWidthVariable(0, true);
  }

  /** How the holder sits now; null while nothing holds the slot. */
  mode(): LeftSlotMode | null {
    return this.holder ? LeftSlot.modeFor(this.applied, window.innerWidth, LeftSlot.dockedWidth()) : null;
  }

  /**
   * How a holder `width` px wide sits in a window `windowWidth` px wide where
   * `docked` px are taken from the scene already (the rail, and the feature
   * tree where it is docked): covering the scene in the narrow layout, over
   * it in the medium one when docking would leave less than
   * {@link USABLE_SCENE_WIDTH} of scene, docked beside it otherwise. The wide
   * layout always docks: the desktop's arrangement is not touched.
   */
  static modeFor(width: number, windowWidth: number, docked: number): LeftSlotMode {
    const layout = layoutClassFor(windowWidth);
    if (layout === 'narrow') {
      return 'cover';
    }
    return layout === 'medium' && windowWidth - docked - width < USABLE_SCENE_WIDTH ? 'overlay' : 'dock';
  }

  /** Whether `occupant` holds the slot. */
  holds(occupant: LeftSlotOccupant): boolean {
    return this.holder?.occupant === occupant;
  }

  /** The shared width: what the next occupant to take the slot opens at. */
  width(): number {
    return this.current;
  }

  /** Set the shared width; the holder, if any, follows at once. Not reported to `onResize`. */
  setWidth(width: number): void {
    if (!Number.isFinite(width)) {
      return;
    }
    this.current = width;
    if (this.holder) {
      this.measure();
      this.fit(false);
    }
  }

  /**
   * The window changed size, or the feature tree (or the Parameters column
   * beside it) was docked, undocked or resized: the holder covers the scene
   * or stops covering it. With docked panels in the reckoning, now or the
   * last time, its width is worked out again as well: narrower where they
   * leave the scene too little, and back to the width the user set once they
   * are gone.
   */
  layout(): void {
    if (!this.holder) {
      return;
    }
    if (LeftSlot.panelsWidth() > 0 || this.panelsCounted > 0) {
      this.measure();
    }
    this.fit(false);
  }

  /**
   * Close the holder if it lies over the scene, and leave a docked one: for
   * what is about to be shown under it (the docked feature tree, which a
   * drawer covers whole).
   */
  uncover(): void {
    if (this.holder && this.mode() !== 'dock') {
      this.holder.occupant.close();
    }
  }

  /** The drag handle for an occupant's right edge: it resizes whoever holds the slot. */
  resizeHandle(): HTMLElement {
    const handle = document.createElement('div');
    handle.dataset.ref = 'resize';
    // `touch-none`: the drag is ours from its first pixel. Without it the
    // browser takes a finger's (or a pen's) sideways movement for a pan of
    // the page after a few pixels and cancels the pointer, and the edge stops
    // a fifth of the way there.
    handle.className =
      `absolute top-0 right-0 bottom-0 w-1 cursor-col-resize touch-none hover:bg-primary/40 active:bg-primary/60 transition-colors ${HANDLE_REACH}`;
    handle.title = 'Drag to resize';
    handle.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      handle.setPointerCapture?.(event.pointerId);
      const pointer = event.pointerId;
      const startX = event.clientX;
      const startWidth = this.applied;
      // Only the pointer that took the edge moves it: a second finger, or a
      // palm coming to rest on the handle's strip, is another pointer.
      const onMove = (move: PointerEvent) => {
        if (move.pointerId === pointer) {
          this.drag(startWidth + (move.clientX - startX));
        }
      };
      // A lift, the browser taking the pointer back, or the capture going
      // any other way: the drag is over, and the width stays where it got to.
      const onEnd = (end: PointerEvent) => {
        if (end.pointerId !== pointer) {
          return;
        }
        handle.removeEventListener('pointermove', onMove);
        handle.removeEventListener('pointerup', onEnd);
        handle.removeEventListener('pointercancel', onEnd);
        handle.removeEventListener('lostpointercapture', onEnd);
      };
      handle.addEventListener('pointermove', onMove);
      handle.addEventListener('pointerup', onEnd);
      handle.addEventListener('pointercancel', onEnd);
      handle.addEventListener('lostpointercapture', onEnd);
    });
    return handle;
  }

  // ---------------------------------------------------------------------------

  private drag(width: number): void {
    if (!this.holder) {
      return;
    }
    const clamped = LeftSlot.fitting(width, this.holder.minWidth);
    this.setWidth(clamped);
    this.options.onResize?.(clamped);
  }

  /** Work out the holder's width again from the shared one. */
  private measure(): void {
    this.panelsCounted = LeftSlot.panelsWidth();
    this.applied = LeftSlot.fitting(this.current, this.holder!.minWidth);
  }

  /** Size the holder: its own element, and the room it takes from the scene. */
  private fit(animate: boolean): void {
    const el = this.holder!.el;
    const mode = LeftSlot.modeFor(this.applied, window.innerWidth, LeftSlot.dockedWidth());
    el.setAttribute(LEFT_SLOT_ATTR, mode);
    this.watchOutside(mode === 'overlay');
    if (mode === 'cover') {
      // Everything the rail hasn't taken: `100%` would hang off the right
      // edge by exactly the rail's width.
      el.style.width = 'calc(100% - var(--fluidcad-rail-width, 0px))';
      LeftSlot.setWidthVariable(0, animate);
      return;
    }
    el.style.width = `${this.applied}px`;
    // Over the scene, the holder takes nothing from it.
    LeftSlot.setWidthVariable(mode === 'overlay' ? 0 : this.applied, animate);
  }

  /**
   * Follow the window once something has held the slot: a tablet turned on
   * its side, or a window dragged across a layout's edge, changes how the
   * holder sits. (Some occupants also ask for {@link layout} themselves;
   * the code pane never did, and kept a phone's cover on a window grown
   * wide again.)
   */
  private watchWindow(): void {
    if (this.watchingWindow) {
      return;
    }
    this.watchingWindow = true;
    window.addEventListener('resize', () => this.layout());
  }

  /**
   * While the holder lies over the scene: a finger's or a pen's tap on the
   * scene beside it closes it, as a drawer closes. A tap, not a press: a
   * drag that orbits the model beside the drawer leaves it open. And the
   * scene only (`#fluidcad-scene`): the bars, the rail and the panels are
   * worked with the drawer open, the tab strip above all. A mouse does not
   * close it: its user chose a small window and works the scene beside the
   * pane as before.
   */
  private watchOutside(on: boolean): void {
    if (!on) {
      this.unwatchOutside?.();
      this.unwatchOutside = null;
      return;
    }
    if (this.unwatchOutside) {
      return;
    }
    let press: { id: number; x: number; y: number } | null = null;
    const onDown = (e: PointerEvent) => {
      const onScene = e.target instanceof Element && e.target.closest('#fluidcad-scene') !== null;
      press = onScene && (e.pointerType === 'touch' || e.pointerType === 'pen')
        ? { id: e.pointerId, x: e.clientX, y: e.clientY }
        : null;
    };
    const onUp = (e: PointerEvent) => {
      const tap = press;
      if (!tap || e.pointerId !== tap.id) {
        return;
      }
      press = null;
      if (!exceedsTapSlop(e.clientX - tap.x, e.clientY - tap.y, e.pointerType === 'pen' ? 'pen' : 'touch')) {
        this.holder?.occupant.close();
      }
    };
    const onCancel = () => {
      press = null;
    };
    // Capture: whatever the scene does with the press, it is seen here first.
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('pointerup', onUp, true);
    document.addEventListener('pointercancel', onCancel, true);
    this.unwatchOutside = () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('pointerup', onUp, true);
      document.removeEventListener('pointercancel', onCancel, true);
    };
  }

  /**
   * The whole geometry mechanism, in one line. Animated on open and close,
   * instant while dragging, because a transition mid-drag lags the pointer.
   */
  private static setWidthVariable(value: number, animate: boolean): void {
    const root = document.documentElement;
    root.classList.toggle(ANIMATING_CLASS, animate);
    root.style.setProperty(WIDTH_VARIABLE, `${value}px`);
    if (animate) {
      window.setTimeout(() => root.classList.remove(ANIMATING_CLASS), 220);
    }
  }

  /**
   * The width a holder that is to be `width` px wide gets. A docked feature
   * tree takes its share of the scene only beside a holder that is docked
   * too: one that lies over the scene lies over the tree as well, and
   * squeezing it would clear nothing.
   */
  private static fitting(width: number, minWidth: number): number {
    const over = LeftSlot.clamp(width, minWidth);
    return LeftSlot.modeFor(over, window.innerWidth, LeftSlot.dockedWidth()) === 'dock'
      ? LeftSlot.clamp(width, minWidth, LeftSlot.panelsWidth())
      : over;
  }

  /** `width` within `[minWidth, what leaves 280 px of scene]`, beside docked panels `panels` px wide. */
  static clamp(width: number, minWidth: number, panels = 0): number {
    // The rail is chrome the slot can never borrow from, so it comes off the
    // budget before the scene's own minimum does. So do docked panels.
    const max = Math.max(minWidth, window.innerWidth - LeftSlot.railWidth() - panels - MIN_SCENE_WIDTH);
    return Math.round(Math.min(max, Math.max(minWidth, Number.isFinite(width) ? width : DEFAULT_WIDTH)));
  }

  /** The gutter the panel rail owns, px; 0 on a host that mounts none. */
  private static railWidth(): number {
    return LeftSlot.published('--fluidcad-rail-width');
  }

  /**
   * What the docked feature tree takes from the scene, px (rail-styles.ts),
   * and the project Parameters column with it where that is open as well: a
   * landscape tablet with the two and the code pane open kept 232 px of
   * scene. 0 while the tree is closed or floats, whatever the Parameters
   * column does, so nothing outside tablet mode is sized differently.
   */
  private static panelsWidth(): number {
    const tree = LeftSlot.published(TREE_WIDTH_VARIABLE);
    return tree > 0 ? tree + LeftSlot.published(GLOBAL_PANEL_WIDTH_VARIABLE) : 0;
  }

  /** Everything docked beside the scene besides the holder, px. */
  private static dockedWidth(): number {
    return LeftSlot.railWidth() + LeftSlot.panelsWidth();
  }

  /** A length published on `<html>`, px; 0 while it is not. */
  private static published(variable: string): number {
    return parseFloat(getComputedStyle(document.documentElement).getPropertyValue(variable)) || 0;
  }
}
