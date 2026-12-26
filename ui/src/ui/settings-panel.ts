import { viewerSettings } from '../scene/viewer-settings';
import { VIEW_SPHERE_INSET, VIEW_SPHERE_SIZE } from '../scene/view-sphere-box';
import { viewportChrome } from './viewport-chrome';
import type { EngineClient } from '../engine-client';
import { onInputModeChange, penModeOn, penSeen, setPenMode } from '../input/input-mode';
import { lastPointerKind, onPointerKindChange } from '../input/pointer-kind';
import { ICON_FIT, ICON_VIDEO, ICON_GRID, ICON_GIZMO, ICON_EYE, ICON_CLOSE, ICON_ADJUSTMENTS, ICON_SECTION_VIEW, ICON_PENCIL, ICON_LOOK_STRAIGHT } from './icons';

const FAB_BTN = 'btn btn-ghost btn-circle btn-sm text-base-content/60';
const FAB_BTN_ACTIVE = 'btn btn-soft btn-primary btn-circle btn-sm';
const CIRCLE_BTN = 'btn btn-circle btn-sm panel-bg border border-base-content/10 text-base-content/60';
const STACK_BTN = `${CIRCLE_BTN} mt-2`;
const STACK_BTN_ACTIVE = `${FAB_BTN_ACTIVE} mt-2`;

/**
 * The column of circles. It sits directly under the viewport gizmo (80px
 * wide, 10px in from the top-right of the scene): top clears its bottom
 * edge, and right-[34px] puts the 32px buttons' centre on the gizmo's centre
 * (10 + 40 - 16). The buttons are 32 px wide, and 44 under the comfortable
 * density (ui/density.ts): 6 px further right there, so the column keeps the
 * axis it is centred on, 50 px in from the scene's edge.
 */
const COLUMN = 'absolute right-[calc(var(--fluidcad-scene-right,0px)+34px)] comfortable:right-[calc(var(--fluidcad-scene-right,0px)+28px)] '
  + 'top-[calc(var(--fluidcad-chrome-top,104px)+92px)] z-[100] flex flex-col items-end select-none';
/**
 * While a dialog floats in the column's corner the column is no box of its
 * own (`contents`), so what stays of it is placed in the container the
 * dialog is placed in. Below `sm:` the dialogs are bottom sheets and the
 * corner is free: the column stands where it stood, what stays at its head,
 * clear of a sheet that takes half the screen.
 */
const COLUMN_DOCKED = `${COLUMN} sm:contents`;

/** What stays while a dialog is docked: the foot of the column. */
const STAYING = 'flex flex-col items-end';
/** How far left of the dialog it stands, px. */
const BESIDE_DIALOG_GAP = 8;
/** From the container's right edge to where it ends, px: kept at the dialog's real left edge by {@link SettingsPanel}. */
const BESIDE_DIALOG_VARIABLE = '--fluidcad-beside-dialog';
/**
 * The same beside a docked dialog, its top level with the dialog's (`-mt-2`
 * takes back the margin a circle of the column has over it).
 *
 * `fluidcad-dialog-dock` is what the dialogs wear for their top edge: the
 * rule on it in styles.css moves `--fluidcad-dialog-top` down when the sketch
 * constraint bar wraps, and wearing it too keeps the two level with nothing
 * measured. Sideways there is no such rule, since a dialog is as wide as its
 * kind, so that edge is measured. Never further right than the column's own
 * place: with a workspace frame open on the right a dialog lies over the
 * frame, and a circle beside it would be under the frame's edge. 264 px is the
 * common dialog: 16 px in, 240 wide, and the gap.
 */
const STAYING_DOCKED = `${STAYING} fluidcad-dialog-dock sm:absolute sm:z-[100] sm:-mt-2 sm:top-[var(--fluidcad-dialog-top,196px)] `
  + 'sm:right-[max(var(--fluidcad-beside-dialog,264px),calc(var(--fluidcad-scene-right,0px)+34px))] '
  + 'comfortable:sm:right-[max(var(--fluidcad-beside-dialog,264px),calc(var(--fluidcad-scene-right,0px)+28px))]';

/**
 * What of the open dialogs stands level with that circle: each one's box,
 * and the card some float to the left of it. Not the rows docked under the
 * box (the statement preview, a message): they run wider than it, and start
 * below where the circle ends.
 */
function dockedDialogEdges(): HTMLElement[] {
  return viewportChrome.openDialogElements.flatMap(dialog =>
    [...dialog.querySelectorAll<HTMLElement>('[data-role="box"], [data-role="side-card"]')]);
}

export class SettingsPanel {
  private wrapper: HTMLDivElement;
  /** The circles that step aside while a dialog is docked: all of this panel's own. */
  private circlesEl: HTMLDivElement;
  /** What stays ({@link stayingHost}). */
  private stayingEl: HTMLDivElement;
  /** Watches the docked dialogs' width, where there is something to watch it with. */
  private readonly dialogEdges = typeof ResizeObserver === 'undefined'
    ? null
    : new ResizeObserver(() => this.placeBesideDialog());
  private readonly subscriptions: (() => void)[] = [];
  private fabEl: HTMLDivElement;
  private sectionEl: HTMLButtonElement;
  private fitEl: HTMLButtonElement;
  private paramsEl: HTMLButtonElement;
  private onFitView: (() => void) | null = null;
  private onSectionClick: ((anchor: HTMLElement) => void) | null = null;
  /** Sketch mode takes the section menu away; the host gate can take it and fit-to-view for good. */
  private sectionVisibleForScene = true;
  private fitEnabled = true;
  private onParamsToggle: (() => void) | null = null;

  constructor(
    private container: HTMLElement,
    private client: EngineClient,
    private onCameraSwitch: (mode: 'perspective' | 'orthographic') => void,
  ) {
    const style = document.createElement('style');
    style.textContent = `
      .settings-fab:not(:focus-within) > :nth-child(n+3) {
        display: none !important;
      }
    `;
    document.head.appendChild(style);

    this.wrapper = document.createElement('div');
    container.appendChild(this.wrapper);
    this.circlesEl = document.createElement('div');
    this.circlesEl.className = 'flex flex-col items-end';
    this.stayingEl = document.createElement('div');
    this.wrapper.append(this.circlesEl, this.stayingEl);
    const circles = this.circlesEl;

    // FAB speed dial
    this.fabEl = document.createElement('div');
    this.fabEl.className = 'fab settings-fab !relative !bottom-auto !end-auto !flex-col';
    this.fabEl.innerHTML = this.buildFabHTML();
    circles.appendChild(this.fabEl);

    // Section views: opens the menu of the scene's saved section views.
    this.sectionEl = document.createElement('button');
    this.sectionEl.className = STACK_BTN;
    this.sectionEl.title = 'Section views';
    this.sectionEl.setAttribute('aria-haspopup', 'menu');
    this.sectionEl.setAttribute('aria-expanded', 'false');
    this.sectionEl.dataset.role = 'section-views';
    this.sectionEl.innerHTML = ICON_SECTION_VIEW;
    circles.appendChild(this.sectionEl);

    // Standalone fit-to-view button
    this.fitEl = document.createElement('button');
    this.fitEl.className = 'btn btn-circle btn-sm panel-bg border border-base-content/10 text-base-content/60 mt-2';
    this.fitEl.title = 'Fit to view';
    this.fitEl.innerHTML = ICON_FIT;
    circles.appendChild(this.fitEl);

    // Parameters toggle button
    this.paramsEl = document.createElement('button');
    this.paramsEl.className = 'btn btn-circle btn-sm panel-bg border border-base-content/10 text-base-content/60 mt-2';
    this.paramsEl.title = 'Toggle parameters';
    this.paramsEl.innerHTML = ICON_ADJUSTMENTS;
    this.paramsEl.style.display = 'none';
    circles.appendChild(this.paramsEl);

    this.bindEvents();
    this.subscriptions.push(
      viewerSettings.subscribe(() => this.sync()),
      viewportChrome.subscribeDialogs(() => this.syncDocked()),
    );
    this.syncDocked();
  }

  /** Stop following the settings and the dialogs. */
  dispose(): void {
    for (const unsubscribe of this.subscriptions.splice(0)) {
      unsubscribe();
    }
    this.dialogEdges?.disconnect();
  }

  /**
   * A feature dialog docks in this same corner and takes the space over: the
   * circles step out of its way (params panel included) for as long as it is
   * open, and the one that stays moves to its left. Run at every change of
   * which dialogs are open, since the next one can be of another width.
   */
  private syncDocked(): void {
    const docked = viewportChrome.dialogOpen;
    this.circlesEl.style.display = docked ? 'none' : '';
    this.wrapper.className = docked ? COLUMN_DOCKED : COLUMN;
    this.stayingEl.className = docked ? STAYING_DOCKED : STAYING;
    this.dialogEdges?.disconnect();
    for (const edge of dockedDialogEdges()) {
      this.dialogEdges?.observe(edge);
    }
    this.placeBesideDialog();
  }

  /**
   * Keep the staying circle left of the docked dialog. Again whenever its
   * box or its side card changes size: a dialog says it is open before it has
   * filled in, and a card comes and goes with what is chosen in it. A resize
   * of the window needs nothing, both being placed from the same right edge.
   */
  private placeBesideDialog(): void {
    const lefts = dockedDialogEdges()
      .map(edge => edge.getBoundingClientRect())
      // A card that is not shown, a dialog that has stepped aside for another: no box.
      .filter(rect => rect.width > 0)
      .map(rect => rect.left);
    if (lefts.length === 0) {
      this.stayingEl.style.removeProperty(BESIDE_DIALOG_VARIABLE);
      return;
    }
    const clear = this.container.getBoundingClientRect().right - Math.min(...lefts) + BESIDE_DIALOG_GAP;
    this.stayingEl.style.setProperty(BESIDE_DIALOG_VARIABLE, `${Math.round(clear)}px`);
  }

  private buildFabHTML(): string {
    const s = viewerSettings.current;
    const cameraLabel = s.cameraMode === 'orthographic' ? 'Orthographic' : 'Perspective';

    return `
      <div tabindex="0" role="button" class="btn btn-circle btn-sm panel-bg border border-base-content/10 text-base-content/60" title="View">${ICON_EYE}</div>
      <div class="fab-close !top-0 !bottom-auto">
        <span class="btn btn-circle btn-sm panel-bg border border-base-content/10">${ICON_CLOSE}</span>
      </div>
      <div>Grid <button class="${s.showGrid ? FAB_BTN_ACTIVE : FAB_BTN}" data-action="grid" title="Toggle grid">${ICON_GRID}</button></div>
      <div>
        <span data-camera-label>${cameraLabel}</span>
        <button class="${FAB_BTN}" data-action="camera" title="Toggle projection">${ICON_VIDEO}</button>
      </div>
      <div>Connectors <button class="${s.showConnectors ? FAB_BTN_ACTIVE : FAB_BTN}" data-action="connectors" title="Toggle connector gizmos">${ICON_GIZMO}</button></div>
    `;
  }

  private bindEvents(): void {
    this.fitEl.addEventListener('click', () => {
      this.onFitView?.();
    });

    this.sectionEl.addEventListener('click', () => {
      this.onSectionClick?.(this.sectionEl);
    });

    this.paramsEl.addEventListener('click', () => {
      this.onParamsToggle?.();
    });

    this.fabEl.querySelector<HTMLButtonElement>('[data-action="camera"]')?.addEventListener('click', () => {
      const next = viewerSettings.current.cameraMode === 'perspective' ? 'orthographic' : 'perspective';
      viewerSettings.update({ cameraMode: next });
      this.client.savePreference('cameraMode', next);
      this.onCameraSwitch(next);
    });

    this.fabEl.querySelector<HTMLButtonElement>('[data-action="grid"]')?.addEventListener('click', () => {
      const next = !viewerSettings.current.showGrid;
      viewerSettings.update({ showGrid: next });
      this.client.savePreference('showGrid', next);
    });

    this.fabEl.querySelector<HTMLButtonElement>('[data-action="connectors"]')?.addEventListener('click', () => {
      const next = !viewerSettings.current.showConnectors;
      viewerSettings.update({ showConnectors: next });
      this.client.savePreference('showConnectors', next);
    });
  }

  get panelHost(): HTMLElement {
    return this.wrapper;
  }

  /**
   * Where a circle of the column goes that must stay in reach while a dialog
   * is docked (the {@link NormalViewButton}): at the foot of the column, and
   * beside the dialog while there is one.
   */
  get stayingHost(): HTMLElement {
    return this.stayingEl;
  }

  setFitHandler(fn: () => void): void {
    this.onFitView = fn;
  }

  /**
   * Per-scene visibility of the section-views menu: sketch mode hides it (the
   * sketch owns the clip there), leaving it restores it. Gated by
   * {@link setFitButtonEnabled} so a host that never wants the button can't
   * have it handed back by the next render.
   */
  setSectionButtonVisible(visible: boolean): void {
    this.sectionVisibleForScene = visible;
    this.applyFitVisibility();
  }

  /** Host-level gate on the fit-to-view button and the section-views menu. */
  setFitButtonEnabled(enabled: boolean): void {
    this.fitEnabled = enabled;
    this.applyFitVisibility();
  }

  private applyFitVisibility(): void {
    // Fit-to-view stays in sketch mode too: nothing re-frames a sketch on its
    // own, so the button is how the user brings it back into view.
    this.fitEl.style.display = this.fitEnabled ? '' : 'none';
    this.sectionEl.style.display = this.fitEnabled && this.sectionVisibleForScene ? '' : 'none';
  }

  /** The section-views button was clicked; `anchor` is the button, for the menu to hang off. */
  setSectionHandler(fn: (anchor: HTMLElement) => void): void {
    this.onSectionClick = fn;
  }

  /** Lit while a section view is active. */
  setSectionButtonActive(active: boolean): void {
    this.sectionEl.className = active ? STACK_BTN_ACTIVE : STACK_BTN;
  }

  /**
   * The scene-settings speed dial. Hidden by hosts that embed the viewport as
   * a display rather than a tool, where grid and projection are the page's
   * decision and not the visitor's.
   */
  setSettingsButtonVisible(visible: boolean): void {
    this.fabEl.style.display = visible ? '' : 'none';
  }

  setParamsToggleHandler(fn: () => void): void {
    this.onParamsToggle = fn;
  }

  setParamsButtonVisible(visible: boolean): void {
    this.paramsEl.style.display = visible ? '' : 'none';
  }

  setParamsButtonActive(active: boolean): void {
    this.paramsEl.className = active ? STACK_BTN_ACTIVE : STACK_BTN;
  }

  setProjectionLocked(locked: boolean): void {
    const btn = this.fabEl.querySelector<HTMLButtonElement>('[data-action="camera"]');
    if (btn) { btn.disabled = locked; }
  }

  private sync(): void {
    const s = viewerSettings.current;
    const gridBtn = this.fabEl.querySelector<HTMLButtonElement>('[data-action="grid"]');
    if (gridBtn) {
      gridBtn.className = s.showGrid ? FAB_BTN_ACTIVE : FAB_BTN;
    }
    const connectorsBtn = this.fabEl.querySelector<HTMLButtonElement>('[data-action="connectors"]');
    if (connectorsBtn) {
      connectorsBtn.className = s.showConnectors ? FAB_BTN_ACTIVE : FAB_BTN;
    }
    const cameraLabel = this.fabEl.querySelector<HTMLElement>('[data-camera-label]');
    if (cameraLabel) {
      cameraLabel.textContent = s.cameraMode === 'orthographic' ? 'Orthographic' : 'Perspective';
    }
  }
}

/**
 * Between the view sphere's box and the {@link PenModeToggle}, px. The middle
 * of the ball at the sphere's left is 11 px inside the box at its furthest out
 * (a view straight down an axis), so a finger that takes the sphere by it is
 * 19 px and more from the button.
 */
const BESIDE_SPHERE_GAP = 8;
/**
 * On the viewer's container for as long as the {@link PenModeToggle} stands
 * beside the view sphere. What else is laid out along the scene's top reads
 * it in styles.css, where it stands for the room the button takes.
 */
export const PEN_BUTTON_ATTR = 'data-pen-button';

/**
 * The switch for pen mode (input/input-mode.ts): the pen acts on the model,
 * fingers move the view. A circle like those of the column under the view
 * sphere, lit while the mode is on like the ones that latch, but not one of
 * them: it stands left of the sphere, its centre level with the point where
 * the axes cross.
 *
 * The mode switches itself on at the first pen contact, and a mode nobody
 * asked for has to be seen and has to be reversible: from that contact on
 * this button is beside the sphere, says which way the mode is, and flips it.
 * Where no pen has ever touched the screen there is no mode to speak of and
 * no button.
 *
 * A flip is the user's choice from then on (input-mode.ts keeps it for the
 * next page, the app saves it with the preferences). A page that begins
 * with the mode left on shows the button from the start, before any pen:
 * fingers already select nothing there. One that begins with it left off
 * shows it at the first pen contact, as ever — the mode stays off.
 *
 * The dialogs dock under the sphere, so it is in one place whether or not one
 * is open. A sketch has its own docked for as long as it is edited, and there
 * a finger that draws and selects nothing is what most needs its switch in
 * reach.
 */
export class PenModeToggle {
  readonly element: HTMLButtonElement;
  /** What is placed, and centred on its place. Not the button: a pressed one moves by a `translate` of its own. */
  private readonly seat: HTMLDivElement;
  private readonly unsubscribe: () => void;
  private besideSphere = true;

  /** @param container The viewer's: the full-size element the scene's overlays hang on. */
  constructor(private readonly container: HTMLElement) {
    this.seat = document.createElement('div');
    this.seat.className = 'absolute z-[100] -translate-y-1/2 select-none';
    this.seat.style.top = `calc(var(--fluidcad-chrome-top, 104px) + ${VIEW_SPHERE_INSET + VIEW_SPHERE_SIZE / 2}px)`;
    this.element = document.createElement('button');
    this.element.type = 'button';
    this.element.dataset.role = 'pen-mode';
    this.element.setAttribute('aria-label', 'Pen mode');
    this.element.innerHTML = ICON_PENCIL;
    this.element.addEventListener('click', () => setPenMode(!penModeOn()));
    this.seat.appendChild(this.element);
    container.appendChild(this.seat);
    this.unsubscribe = onInputModeChange(() => this.sync());
    this.sync();
  }

  /**
   * Whether there is a sphere to stand beside. In a view that hides it the
   * button takes the sphere's own place: level as ever, and over the middle
   * of the column of circles rather than beside an empty corner.
   */
  setSphereVisible(visible: boolean): void {
    this.besideSphere = visible;
    this.sync();
  }

  dispose(): void {
    this.unsubscribe();
    this.seat.remove();
    this.container.removeAttribute(PEN_BUTTON_ATTR);
  }

  private sync(): void {
    const on = penModeOn();
    const inset = this.besideSphere ? VIEW_SPHERE_INSET + VIEW_SPHERE_SIZE + BESIDE_SPHERE_GAP : VIEW_SPHERE_INSET + VIEW_SPHERE_SIZE / 2;
    this.seat.style.right = `calc(var(--fluidcad-scene-right, 0px) + ${inset}px)`;
    this.seat.classList.toggle('translate-x-1/2', !this.besideSphere);
    this.container.toggleAttribute(PEN_BUTTON_ATTR, penSeen() && this.besideSphere);
    this.element.style.display = penSeen() ? '' : 'none';
    this.element.className = on ? FAB_BTN_ACTIVE : CIRCLE_BTN;
    this.element.setAttribute('aria-pressed', String(on));
    this.element.title = on
      ? 'Pen mode is on: the pen selects and drags, fingers only move the view. Press to let fingers select too.'
      : 'Pen mode is off: fingers select and drag as the pen does. Press to keep fingers to moving the view.';
  }
}

/**
 * The on-screen twin of a sketch's N: swing the view back to look straight at
 * the sketch. The circle of the column that stays while a dialog is docked
 * ({@link SettingsPanel.stayingHost}): a sketch has its own docked for as long
 * as it is edited.
 *
 * Shown only when both hold, as a row of on-screen keys is (interactive/
 * touch-chips.ts): its owner needs it ({@link setNeeded}: there is a sketch
 * to look at and a view that can be off it), and the pointer in use is a
 * finger or a pen. A mouse comes with the key itself.
 *
 * An action, not a state: it is never lit.
 */
export class NormalViewButton {
  readonly element: HTMLButtonElement;
  private readonly unsubscribe: () => void;
  private needed = false;

  /** @param host Where a circle stays beside a docked dialog ({@link SettingsPanel.stayingHost}). */
  constructor(host: HTMLElement, onPress: () => void) {
    this.element = document.createElement('button');
    this.element.type = 'button';
    this.element.className = STACK_BTN;
    this.element.dataset.role = 'normal-view';
    this.element.title = 'Look straight at the sketch (N)';
    this.element.setAttribute('aria-label', this.element.title);
    this.element.innerHTML = ICON_LOOK_STRAIGHT;
    // Takes no focus, as the chip it replaces took none: a value field open
    // in the sketch keeps the caret and the on-screen keyboard.
    this.element.addEventListener('mousedown', (e) => e.preventDefault());
    this.element.addEventListener('click', () => onPress());
    host.appendChild(this.element);
    this.unsubscribe = onPointerKindChange(() => this.sync());
    this.sync();
  }

  /** The owner's half of the rule: pressing it can change the view now. */
  setNeeded(needed: boolean): void {
    this.needed = needed;
    this.sync();
  }

  dispose(): void {
    this.unsubscribe();
    this.element.remove();
  }

  private sync(): void {
    this.element.style.display = this.needed && lastPointerKind() !== 'mouse' ? '' : 'none';
  }
}
