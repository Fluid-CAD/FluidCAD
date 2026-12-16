import { ICON_AGENT, ICON_BUG, ICON_CODE, ICON_LIST_TREE, ICON_SLIDERS } from './icons';
import { HubIcons } from './hub/hub-icons';
import { iconImage } from './object-icons';
import { ScrollEdgeFade } from './scroll-edge-fade';

/**
 * The gutter the rail owns down the left edge, published so everything to its
 * right can clear it: the editor pane docks at exactly this offset, and
 * `--fluidcad-panel-left` (styles.css) folds it together with the pane's own
 * width for the docked panel column. A host that never mounts a rail leaves it
 * unset, which resolves to 0px.
 */
const RAIL_WIDTH_VARIABLE = '--fluidcad-rail-width';
const RAIL_WIDTH = '48px';

/**
 * Below this the rail floats instead of docking — see the matching
 * `--fluidcad-scene-left` override in styles.css, which is what hands the
 * width back to the scene. Kept in one place on each side because a mismatch
 * would leave the bar painted over a scene that never made room for it.
 */
const FLOAT_QUERY = '(width < 40rem)';

/** Docked: real chrome down the left edge, flush against the editor pane. */
const BAR_RAIL =
  'absolute left-0 top-[var(--fluidcad-chrome-top,104px)] bottom-0 w-12 z-[116] ' +
  'flex flex-col items-center gap-1 py-2 panel-bg border-r border-base-content/10 ' +
  'select-none';
/**
 * Floating: no bar behind the buttons at all, so the element must not swallow
 * the scene's pointer events either — it hugs its buttons rather than running
 * to the bottom, and hands what it does cover back through the wraps.
 */
const FLOAT_RAIL =
  'absolute left-3 top-[calc(var(--fluidcad-chrome-top,104px)+12px)] z-[116] ' +
  'max-h-[calc(100%-var(--fluidcad-chrome-top,104px)-24px)] ' +
  'flex flex-col items-start gap-2 select-none pointer-events-none';

/**
 * The panels' buttons ({@link PanelRail.addPanel}), between the app's and the
 * bug report's: a column of its own that gives up its height first and
 * scrolls when the rail cannot hold them all, so the app's buttons never move
 * or leave. No scrollbar takes width from the narrow rail; the last row fades
 * while there is more below. As wide as the bar, so nothing of a button's
 * ring is cut at its sides.
 */
const BAR_PANELS =
  'self-stretch min-h-0 shrink overflow-y-auto overscroll-contain flex flex-col items-center gap-1 ' +
  '[scrollbar-width:none] [&::-webkit-scrollbar]:hidden';
/** Floating, the column hugs its circles, and leaves the scene's drags between them to the scene. */
const FLOAT_PANELS =
  'min-h-0 shrink overflow-y-auto overscroll-contain flex flex-col items-start gap-2 p-0.5 -m-0.5 ' +
  '[scrollbar-width:none] [&::-webkit-scrollbar]:hidden';

/** A button that a press does nothing on now, saying why in its tooltip. */
const BLOCKED = 'opacity-40';

const BAR_BTN = 'btn btn-ghost btn-square btn-sm text-base-content/60 [&>svg]:size-5';
/** A toggle whose surface is on screen — same latch the toolbar's armed tools use. */
const BAR_BTN_ACTIVE = 'btn btn-soft btn-primary btn-square btn-sm [&>svg]:size-5';
/**
 * With no bar to sit on, each floating button carries its own surface — the
 * same circle, translucent fill and hairline as the scene-settings column on
 * the other side of the viewport.
 */
const FLOAT_BTN =
  'btn btn-circle btn-sm panel-bg border border-base-content/10 text-base-content/60 [&>svg]:size-5';
const FLOAT_BTN_ACTIVE = 'btn btn-soft btn-primary btn-circle btn-sm [&>svg]:size-5';

interface RailButton {
  /** The tooltip host — daisyUI renders its `data-tip`. */
  wrap: HTMLSpanElement;
  button: HTMLButtonElement;
}

/** A panel's button, as the page asks for one ({@link PanelRail.addPanel}). */
export type RailPanelButton = {
  /** The panel's id: the button's `data-panel`. */
  id: string;
  /** The tooltip and the button's name: the panel, and the package that adds it. */
  label: string;
  /** SVG markup: an app's own panel. */
  icon?: string;
  /** An image URL, drawn as an `<img>`: a package's panel, whose picture is never markup in the page. */
  iconSrc?: string;
  isOpen(): boolean;
  /** Why a press does nothing now (the scene lacks what the panel waits on); null while it opens the panel. */
  blocked(): string | null;
  toggle(): void;
};

/** A panel's button on the rail. */
type PanelButton = RailButton & { panel: RailPanelButton };

export interface PanelRailHandlers {
  /** Toggle the docked panel column — the feature tree, or the assembly's parts. */
  onToggleTree: () => void;
  /** Whether that column is on screen, for the button's latch. */
  isTreeVisible: () => boolean;
  /** Its tooltip; the assembly rail names the column "Parts". */
  treeLabel?: () => string;
  /**
   * Toggle the code-editor pane. Absent on a viewport-only host, which is
   * what removes the button.
   */
  onToggleEditor?: () => void;
  isEditorOpen?: () => boolean;
  /** The editor button's tooltip — a read-only host says "Code" rather than "Code editor". */
  editorLabel?: string;
  /**
   * Toggle the project Parameters column (`*.params.js` exports). Absent on
   * a host without one, which removes the button.
   */
  onToggleGlobalParams?: () => void;
  isGlobalParamsOpen?: () => boolean;
  /**
   * Toggle the Hub panel (hub-plan H11). Its button sits below the editor's
   * and the Parameters column's, or below the tree's on a host without the
   * in-app editor (VS Code, Neovim); absent, there is no button.
   */
  onToggleHub?: () => void;
  isHubOpen?: () => boolean;
  /**
   * Toggle the Agent panel (docs/agent-chat-plan.md §10.1). Its button sits
   * last, below the Hub's; absent, there is no button.
   */
  onToggleAgent?: () => void;
  isAgentOpen?: () => boolean;
  /**
   * Whether the Agent button shows: only once the engine answered for an
   * agent runtime (`GET api/agent/agents`). Polled on {@link PanelRail.sync};
   * absent means shown.
   */
  isAgentAvailable?: () => boolean;
  /**
   * Toggle the bug report panel. Its button is not one of the workspace's
   * surfaces, so it sits apart from them, at the foot of the bar; absent,
   * there is no button.
   */
  onToggleBugReport?: () => void;
  isBugReportOpen?: () => boolean;
}

/**
 * The panel rail: a full-height vertical bar pinned to the window's left edge,
 * holding one latch button per surface it opens — the feature tree (timeline)
 * on top, the code-editor pane beneath it, the project Parameters column
 * under that, the Hub panel (H11), the Agent panel last, and the bug report
 * at the foot of the bar, apart from them. It replaces the top bar's hamburger
 * menu, which hid the
 * toggles behind a click and gave no sign of what was open.
 *
 * It is chrome, not an overlay: it takes width off the left the way the top
 * bars take height off the top, and everything else on that side — the editor
 * pane first, then the scene and its panels — starts where the rail ends. That
 * is what keeps it in place while the pane it opens slides in beside it, and
 * what keeps the tree reachable while the tree is hidden.
 *
 * Under {@link FLOAT_QUERY} that trade stops paying: a fixed 48px of chrome is
 * a big bite out of a narrow window. The bar drops away there and the buttons
 * float over the scene as circles carrying their own surface — the same shape
 * the scene-settings column uses on the right — and the scene takes the width
 * back. The buttons keep their gutter either way, so nothing else moves.
 *
 * Latch state is polled, never stored. The pane and the panels are also
 * toggled from the keyboard (Ctrl+B), the desktop menu and their own code, so
 * {@link sync} re-reads the handlers instead of tracking a copy that drifts.
 *
 * Workspace panels that ask for a button ({@link addPanel}: a package's
 * panel, or one of the app's) sit in a section of their own after the
 * app's buttons and before the bug report. However many there are, the
 * app's buttons stay where they are: the section scrolls, in both modes.
 * Their tooltips are drawn outside it, since a scrolling column would cut
 * them off.
 */
export class PanelRail {
  private readonly el: HTMLDivElement;
  private readonly editorBtn: RailButton | null;
  private readonly hubBtn: RailButton | null;
  private readonly agentBtn: RailButton | null;
  private readonly bugReportBtn: RailButton | null;
  private readonly treeBtn: RailButton;
  private readonly globalParamsBtn: RailButton | null;
  private readonly floatQuery: MediaQueryList | null;
  /** The panels' buttons' column, and their order in it. */
  private readonly panelSection: HTMLDivElement;
  private readonly panelButtons: PanelButton[] = [];
  private readonly panelFade: ScrollEdgeFade;
  /** The tooltip a panel's button shows, laid over the rail beside it. */
  private readonly panelTip: HTMLSpanElement;

  constructor(container: HTMLElement, private readonly handlers: PanelRailHandlers) {
    this.el = document.createElement('div');
    // Same reason the Navbar does it: a clicked button that keeps focus is
    // re-matched as :focus-visible when the window is re-activated, which
    // drops daisyUI's soft styling off a latched toggle.
    this.el.addEventListener('mousedown', (event) => {
      if (event.target instanceof Element && event.target.closest('button')) {
        event.preventDefault();
      }
    });
    container.appendChild(this.el);
    document.documentElement.style.setProperty(RAIL_WIDTH_VARIABLE, RAIL_WIDTH);

    // Tree (timeline) first, editor beneath it, project parameters, the Hub, the Agent last.
    this.treeBtn = this.addButton(ICON_LIST_TREE, handlers.onToggleTree);
    this.editorBtn = handlers.onToggleEditor
      ? this.addButton(ICON_CODE, handlers.onToggleEditor)
      : null;
    this.globalParamsBtn = handlers.onToggleGlobalParams
      ? this.addButton(ICON_SLIDERS, handlers.onToggleGlobalParams)
      : null;
    this.hubBtn = handlers.onToggleHub
      ? this.addButton(HubIcons.PACKAGES, handlers.onToggleHub)
      : null;
    this.agentBtn = handlers.onToggleAgent
      ? this.addButton(ICON_AGENT, handlers.onToggleAgent)
      : null;
    this.panelSection = document.createElement('div');
    this.panelSection.dataset.ref = 'rail-panels';
    this.panelSection.classList.add('hidden');
    this.panelSection.addEventListener('scroll', () => this.hidePanelTip(), { passive: true });
    this.el.appendChild(this.panelSection);
    this.panelFade = new ScrollEdgeFade(this.panelSection);
    this.panelTip = document.createElement('span');
    this.panelTip.dataset.ref = 'rail-panel-tip';
    this.panelTip.setAttribute('aria-hidden', 'true');
    this.panelTip.className = 'tooltip tooltip-right absolute pointer-events-none';
    this.bugReportBtn = handlers.onToggleBugReport
      ? this.addButton(ICON_BUG, handlers.onToggleBugReport)
      : null;
    // The foot of the docked bar; the floating column hugs its buttons, where this does nothing.
    this.bugReportBtn?.wrap.classList.add('mt-auto');
    this.el.appendChild(this.panelTip);

    this.floatQuery = window.matchMedia?.(FLOAT_QUERY) ?? null;
    this.floatQuery?.addEventListener('change', () => this.applyMode());
    this.applyMode();
  }

  /** Whether the window is narrow enough that the bar floats. */
  private get floating(): boolean {
    return this.floatQuery?.matches === true;
  }

  /** Repaint for the current mode — the shell, then the buttons inside it. */
  private applyMode(): void {
    // The z sits one above the editor pane so a tooltip, which opens rightward
    // across it, isn't painted under it — and below the bars, which own the
    // band overhead.
    this.el.className = this.floating ? FLOAT_RAIL : BAR_RAIL;
    this.panelSection.className = `${this.floating ? FLOAT_PANELS : BAR_PANELS}${this.panelButtons.length === 0 ? ' hidden' : ''}`;
    this.hidePanelTip();
    this.sync();
  }

  /**
   * A workspace panel's button, in the panels' section: a press toggles the
   * panel, and the button shows whether it is open, read again on every
   * {@link sync}. Returns its removal.
   */
  addPanel(panel: RailPanelButton): () => void {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.panel = panel.id;
    if (panel.iconSrc !== undefined) {
      button.appendChild(iconImage(panel.iconSrc, 'size-5 object-contain pointer-events-none'));
    } else {
      button.innerHTML = panel.icon ?? '';
    }
    const wrap = document.createElement('span');
    wrap.className = 'pointer-events-auto shrink-0';
    wrap.appendChild(button);
    const entry: PanelButton = { wrap, button, panel };
    button.addEventListener('click', () => {
      // Refused (aria-disabled, so the tooltip still says why): nothing to toggle.
      if (panel.blocked() === null) {
        panel.toggle();
      }
      this.sync();
    });
    const show = () => this.showPanelTip(entry);
    wrap.addEventListener('pointerenter', show);
    wrap.addEventListener('focusin', show);
    wrap.addEventListener('pointerleave', () => this.hidePanelTip());
    wrap.addEventListener('focusout', () => this.hidePanelTip());
    this.panelButtons.push(entry);
    this.panelSection.appendChild(wrap);
    this.panelSection.classList.remove('hidden');
    this.sync();
    this.panelFade.sync();
    let removed = false;
    return () => {
      if (removed) {
        return;
      }
      removed = true;
      this.panelButtons.splice(this.panelButtons.indexOf(entry), 1);
      wrap.remove();
      this.panelSection.classList.toggle('hidden', this.panelButtons.length === 0);
      if (this.panelTip.dataset.panel === panel.id) {
        this.hidePanelTip();
      }
      this.panelFade.sync();
    };
  }

  /** Re-read the handlers and repaint the latches. */
  sync(): void {
    if (this.editorBtn) {
      this.setState(
        this.editorBtn,
        this.handlers.isEditorOpen?.() === true,
        this.handlers.editorLabel ?? 'Code editor',
      );
    }
    this.setState(
      this.treeBtn,
      this.handlers.isTreeVisible(),
      this.handlers.treeLabel?.() ?? 'Feature tree',
    );
    if (this.globalParamsBtn) {
      this.setState(
        this.globalParamsBtn,
        this.handlers.isGlobalParamsOpen?.() === true,
        'Global Parameters',
      );
    }
    if (this.hubBtn) {
      this.setState(this.hubBtn, this.handlers.isHubOpen?.() === true, 'FluidCAD Hub');
    }
    if (this.agentBtn) {
      this.setState(this.agentBtn, this.handlers.isAgentOpen?.() === true, 'Agent');
      this.agentBtn.wrap.classList.toggle('hidden', this.handlers.isAgentAvailable?.() === false);
    }
    if (this.bugReportBtn) {
      this.setState(this.bugReportBtn, this.handlers.isBugReportOpen?.() === true, 'Report a bug');
    }
    for (const entry of this.panelButtons) {
      this.setPanelState(entry);
    }
  }

  /**
   * A panel's button as its panel is now: latched while it is open, faded
   * while a press does nothing. Its tooltip is the rail's
   * ({@link showPanelTip}): a daisyUI one on the wrap would be cut off by
   * the scrolling section.
   */
  private setPanelState(entry: PanelButton): void {
    const active = entry.panel.isOpen();
    const blocked = entry.panel.blocked();
    entry.button.className = `${this.floating
      ? (active ? FLOAT_BTN_ACTIVE : FLOAT_BTN)
      : (active ? BAR_BTN_ACTIVE : BAR_BTN)}${blocked !== null ? ` ${BLOCKED}` : ''}`;
    entry.button.setAttribute('aria-label', PanelRail.tipOf(entry.panel));
    entry.button.setAttribute('aria-pressed', String(active));
    // aria-disabled, not disabled: a disabled button gets no pointer, and so no tooltip saying why.
    if (blocked !== null) {
      entry.button.setAttribute('aria-disabled', 'true');
    } else {
      entry.button.removeAttribute('aria-disabled');
    }
    if (this.panelTip.dataset.panel === entry.panel.id) {
      this.panelTip.dataset.tip = PanelRail.tipOf(entry.panel);
    }
  }

  /** What a panel's button says when pointed at: the panel and its package, and why a press does nothing now. */
  private static tipOf(panel: RailPanelButton): string {
    const blocked = panel.blocked();
    return blocked === null ? panel.label : `${panel.label}: ${blocked}`;
  }

  /** The tooltip beside a panel's button, laid over the rail where the button is now. */
  private showPanelTip(entry: PanelButton): void {
    const rail = this.el.getBoundingClientRect();
    const box = entry.button.getBoundingClientRect();
    Object.assign(this.panelTip.style, {
      left: `${box.left - rail.left}px`,
      top: `${box.top - rail.top}px`,
      width: `${box.width}px`,
      height: `${box.height}px`,
    });
    this.panelTip.dataset.panel = entry.panel.id;
    this.panelTip.dataset.tip = PanelRail.tipOf(entry.panel);
    this.panelTip.classList.add('tooltip-open');
  }

  private hidePanelTip(): void {
    this.panelTip.classList.remove('tooltip-open');
    delete this.panelTip.dataset.panel;
  }

  private addButton(icon: string, onToggle: () => void): RailButton {
    const button = document.createElement('button');
    button.innerHTML = icon;
    button.addEventListener('click', () => {
      onToggle();
      // Whatever the handler did synchronously shows immediately; a toggle it
      // could only queue — an editor pane still being fetched — repaints when
      // the surface reports its open state.
      this.sync();
    });

    const wrap = document.createElement('span');
    // pointer-events-auto: the floating shell disowns them so the scene stays
    // draggable between the circles.
    wrap.className = 'tooltip tooltip-right pointer-events-auto';
    wrap.appendChild(button);
    this.el.appendChild(wrap);
    return { wrap, button };
  }

  private setState(entry: RailButton, active: boolean, label: string): void {
    entry.button.className = this.floating
      ? (active ? FLOAT_BTN_ACTIVE : FLOAT_BTN)
      : (active ? BAR_BTN_ACTIVE : BAR_BTN);
    entry.button.setAttribute('aria-label', label);
    entry.button.setAttribute('aria-pressed', String(active));
    entry.wrap.dataset.tip = label;
  }
}
