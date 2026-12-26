import { ICON_AGENT, ICON_BUG, ICON_CODE, ICON_LIST_TREE, ICON_SLIDERS } from './icons';
import { HubIcons } from './hub/hub-icons';
import { iconImage } from './object-icons';
import { ScrollEdgeFade } from './scroll-edge-fade';
import { onDensityChange } from './density';
import { PanelLayoutMemory, isTabletMode, onLayoutClassChange, type LayoutClass } from './layout-class';
import { TREE_CLEAR_VARIABLE, TREE_COLUMN_WIDTH, TREE_WIDTH_VARIABLE, treeClearWidth } from './rail-styles';
import { noteEditorAsked } from '../editor/editor-touch';
import { holdTooltipOnLongPress } from './touch-tooltips';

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
 * The workspaces' buttons ({@link PanelRail.addWorkspace}), between the app's and the
 * bug report's: a column of its own that gives up its height first and
 * scrolls when the rail cannot hold them all, so the app's buttons never move
 * or leave. No scrollbar takes width from the narrow rail; the last row fades
 * while there is more below. As wide as the bar, so nothing of a button's
 * ring is cut at its sides.
 */
const BAR_WORKSPACES =
  'self-stretch min-h-0 shrink overflow-y-auto overscroll-contain flex flex-col items-center gap-1 ' +
  '[scrollbar-width:none] [&::-webkit-scrollbar]:hidden';
/** Floating, the column hugs its circles, and leaves the scene's drags between them to the scene. */
const FLOAT_WORKSPACES =
  'min-h-0 shrink overflow-y-auto overscroll-contain flex flex-col items-start gap-2 p-0.5 -m-0.5 ' +
  '[scrollbar-width:none] [&::-webkit-scrollbar]:hidden';

/** A button that a press does nothing on now, saying why in its tooltip. */
const BLOCKED = 'opacity-40';

/**
 * What a docked button adds under the comfortable density (ui/density.ts):
 * its name, in small print under a slightly smaller icon. A finger gets no
 * tooltip to read an icon by, and the button is 44 px there, which holds
 * both. Inert under the compact density, where the button is the icon alone
 * as it always was (the label is in the markup and `hidden`).
 */
const BAR_BTN_LABELLED = 'comfortable:flex-col comfortable:gap-0.5 comfortable:[&>svg]:size-[18px] comfortable:[&>img]:size-[18px]';
const BAR_BTN = `btn btn-ghost btn-square btn-sm text-base-content/60 [&>svg]:size-5 ${BAR_BTN_LABELLED}`;
/** A toggle whose surface is on screen — same latch the toolbar's armed tools use. */
const BAR_BTN_ACTIVE = `btn btn-soft btn-primary btn-square btn-sm [&>svg]:size-5 ${BAR_BTN_LABELLED}`;
/**
 * The name under a docked button's icon, shown under the comfortable density
 * only. No wider than the button: a workspace's name can be anything, and is
 * cut short there (its tooltip and its accessible name say it whole).
 */
const BAR_LABEL = 'hidden comfortable:block max-w-10 truncate text-[9px] leading-none font-normal pointer-events-none';
/** The floating circles carry no label: there is no bar to read down, and a circle has no room. */
const FLOAT_LABEL = 'hidden';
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
  /** The name under the icon ({@link BAR_LABEL}). */
  label: HTMLSpanElement;
}

/** The surfaces the rail opens, as {@link PanelRail.followLayout} keeps them apart for each layout. */
type RailPanel = 'tree' | 'editor' | 'globalParams' | 'hub' | 'agent' | 'bugReport';

/** A workspace's button, as the page asks for one ({@link PanelRail.addWorkspace}). */
export type RailWorkspaceButton = {
  /** The workspace's id: the button's `data-workspace`. */
  id: string;
  /** The tooltip and the button's name: the workspace, and the package that adds it. */
  label: string;
  /** A word or two for under the icon, where the comfortable density shows one. Defaults to {@link label}, cut to fit. */
  shortLabel?: string;
  /** SVG markup: an app's own workspace. */
  icon?: string;
  /** An image URL, drawn as an `<img>`: a package's workspace, whose picture is never markup in the page. */
  iconSrc?: string;
  isOpen(): boolean;
  /** Why a press does nothing now (the scene lacks what the workspace waits on); null while it opens the workspace. */
  blocked(): string | null;
  toggle(): void;
};

/** A workspace's button on the rail. */
type WorkspaceButton = RailButton & { workspace: RailWorkspaceButton };

export interface PanelRailHandlers {
  /** Toggle the docked panel column — the feature tree, or the assembly's parts. */
  onToggleTree: () => void;
  /** Whether that column is on screen, for the button's latch. */
  isTreeVisible: () => boolean;
  /** Its tooltip; the assembly rail names the column "Parts". */
  treeLabel?: () => string;
  /**
   * How wide that column is on screen, px, where it is not the rails' usual
   * width (the History column showing build timings). The host calls
   * {@link PanelRail.sync} when it changes.
   */
  treeWidth?: () => number | undefined;
  /**
   * What the user has made of that column, where the host opens and closes
   * it by a default until they do (tree-panel-state.ts): whether they left it
   * open, or null while the default stands. {@link PanelRail.followLayout}
   * keeps this for each layout class, and not whether the column happened to
   * be open: a column open by the compact density's default would otherwise
   * be opened again on a tablet turned back, where the default has since
   * become closed. Absent, whether it is open is all there is to keep.
   */
  treeChoice?: { get(): boolean | null; set(choice: boolean | null): void };
  /**
   * The docked column's width changed, or it came or went (tablet mode only:
   * a floating column takes nothing). The scene's left edge has moved with
   * it, so whatever is measured from that edge measures again.
   */
  onTreeDock?: () => void;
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
  /** Whether the engine has a hub to show; the button is hidden while it says no. */
  isHubAvailable?: () => boolean;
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
   * Toggle the bug report panel. Its button is not one of the project's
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
 * Workspaces that ask for a button ({@link addWorkspace}: a package's
 * workspace, or one of the app's) sit in a section of their own after the
 * app's buttons and before the bug report. However many there are, the
 * app's buttons stay where they are: the section scrolls, in both modes.
 * Their tooltips are drawn outside it, since a scrolling column would cut
 * them off.
 *
 * Under the comfortable density (ui/density.ts) each docked button also
 * says its name under its icon ({@link BAR_LABEL}): a finger has no hover
 * to find the tooltip with. And which surfaces are open is kept apart for
 * each layout class ({@link followLayout}), so a tablet turned on its side
 * finds each way up as it was left.
 *
 * The rail also says what the tree column does to the scene: how much of it
 * the floating column covers, or how much the docked one takes
 * ({@link publishTree}).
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
  /** The workspaces' buttons' column, and their order in it. */
  private readonly workspaceSection: HTMLDivElement;
  private readonly workspaceButtons: WorkspaceButton[] = [];
  private readonly workspaceFade: ScrollEdgeFade;
  /** The tooltip a workspace's button shows, laid over the rail beside it. */
  private readonly workspaceTip: HTMLSpanElement;
  /** Which surfaces were open in each layout class the window has been in. */
  private readonly layoutMemory = new PanelLayoutMemory<RailPanel>();
  /** And what the user had made of the tree in each ({@link PanelRailHandlers.treeChoice}). */
  private readonly treeChoices = new Map<LayoutClass, boolean | null>();
  /** The width the docked tree takes from the scene, px, as last published; 0 while it takes none. */
  private treeDocked = 0;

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
      ? this.addButton(ICON_CODE, () => {
        // A press here is the user asking for the pane, which the editor
        // has to know when it has not loaded yet (editor/editor-touch.ts).
        noteEditorAsked();
        handlers.onToggleEditor?.();
      })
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
    this.workspaceSection = document.createElement('div');
    this.workspaceSection.dataset.ref = 'rail-workspaces';
    this.workspaceSection.classList.add('hidden');
    this.workspaceSection.addEventListener('scroll', () => this.hideWorkspaceTip(), { passive: true });
    this.el.appendChild(this.workspaceSection);
    this.workspaceFade = new ScrollEdgeFade(this.workspaceSection);
    this.workspaceTip = document.createElement('span');
    this.workspaceTip.dataset.ref = 'rail-workspace-tip';
    this.workspaceTip.setAttribute('aria-hidden', 'true');
    this.workspaceTip.className = 'tooltip tooltip-right absolute pointer-events-none';
    this.bugReportBtn = handlers.onToggleBugReport
      ? this.addButton(ICON_BUG, handlers.onToggleBugReport)
      : null;
    // The foot of the docked bar; the floating column hugs its buttons, where this does nothing.
    this.bugReportBtn?.wrap.classList.add('mt-auto');
    this.el.appendChild(this.workspaceTip);

    this.floatQuery = window.matchMedia?.(FLOAT_QUERY) ?? null;
    this.floatQuery?.addEventListener('change', () => this.applyMode());
    this.applyMode();
    onLayoutClassChange((next, previous) => this.followLayout(next, previous));
    // The tree column floats at one density and is docked at the other.
    onDensityChange(() => this.sync());
  }

  /**
   * The window went from one layout class to another (a tablet turned on its
   * side, a window dragged across the edge): `previous` is remembered as it
   * was left, and `next` gets back the surfaces it had open when it was last
   * left. A class not visited before keeps what is open now, so the first
   * turn moves nothing.
   *
   * The closes go first: the left slot holds one surface at a time, and an
   * open that had to push another out would be undone by that one's own
   * close a moment later.
   *
   * The tree goes by what the user chose, where the host tells that apart
   * from its default ({@link PanelRailHandlers.treeChoice}).
   */
  followLayout(next: LayoutClass, previous: LayoutClass): void {
    const { treeChoice } = this.handlers;
    if (treeChoice) {
      this.treeChoices.set(previous, treeChoice.get());
      const chosen = this.treeChoices.get(next);
      if (chosen !== undefined) {
        treeChoice.set(chosen);
      }
    }
    const panels = this.panels();
    const open = {} as Record<RailPanel, boolean>;
    for (const [name, panel] of panels) {
      open[name] = panel.isOpen();
    }
    this.layoutMemory.remember(previous, open);
    const kept = this.layoutMemory.recall(next);
    if (kept) {
      for (const wanted of [false, true]) {
        for (const [name, panel] of panels) {
          if (kept[name] === wanted && panel.isOpen() !== wanted) {
            panel.toggle();
          }
        }
      }
    }
    this.sync();
  }

  /** The surfaces {@link followLayout} keeps by whether they are open: how to ask, and how to toggle each. */
  private panels(): [RailPanel, { isOpen(): boolean; toggle(): void }][] {
    const h = this.handlers;
    const all: [RailPanel, (() => void) | undefined, (() => boolean) | undefined][] = [
      ['tree', h.treeChoice ? undefined : h.onToggleTree, h.isTreeVisible],
      ['editor', h.onToggleEditor, h.isEditorOpen],
      ['globalParams', h.onToggleGlobalParams, h.isGlobalParamsOpen],
      ['hub', h.onToggleHub, h.isHubOpen],
      ['agent', h.onToggleAgent, h.isAgentOpen],
      ['bugReport', h.onToggleBugReport, h.isBugReportOpen],
    ];
    const present: [RailPanel, { isOpen(): boolean; toggle(): void }][] = [];
    for (const [name, toggle, isOpen] of all) {
      if (toggle && isOpen) {
        present.push([name, { isOpen: () => isOpen() === true, toggle }]);
      }
    }
    return present;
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
    this.workspaceSection.className = `${this.floating ? FLOAT_WORKSPACES : BAR_WORKSPACES}${this.workspaceButtons.length === 0 ? ' hidden' : ''}`;
    this.hideWorkspaceTip();
    this.sync();
  }

  /**
   * A workspace's button, in the workspaces' section: a press toggles the
   * workspace, and the button shows whether it is open, read again on every
   * {@link sync}. Returns its removal.
   */
  addWorkspace(workspace: RailWorkspaceButton): () => void {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.workspace = workspace.id;
    if (workspace.iconSrc !== undefined) {
      button.appendChild(iconImage(workspace.iconSrc, 'size-5 object-contain pointer-events-none'));
    } else {
      button.innerHTML = workspace.icon ?? '';
    }
    const label = document.createElement('span');
    label.dataset.ref = 'rail-label';
    label.textContent = workspace.shortLabel ?? workspace.label;
    button.appendChild(label);
    const wrap = document.createElement('span');
    wrap.className = 'pointer-events-auto shrink-0';
    wrap.appendChild(button);
    const entry: WorkspaceButton = { wrap, button, label, workspace };
    button.addEventListener('click', () => {
      // Refused (aria-disabled, so the tooltip still says why): nothing to toggle.
      if (workspace.blocked() === null) {
        workspace.toggle();
      }
      this.sync();
    });
    const show = () => this.showWorkspaceTip(entry);
    wrap.addEventListener('pointerenter', show);
    wrap.addEventListener('focusin', show);
    wrap.addEventListener('pointerleave', () => this.hideWorkspaceTip());
    wrap.addEventListener('focusout', () => this.hideWorkspaceTip());
    this.workspaceButtons.push(entry);
    this.workspaceSection.appendChild(wrap);
    this.workspaceSection.classList.remove('hidden');
    this.sync();
    this.workspaceFade.sync();
    let removed = false;
    return () => {
      if (removed) {
        return;
      }
      removed = true;
      this.workspaceButtons.splice(this.workspaceButtons.indexOf(entry), 1);
      wrap.remove();
      this.workspaceSection.classList.toggle('hidden', this.workspaceButtons.length === 0);
      if (this.workspaceTip.dataset.workspace === workspace.id) {
        this.hideWorkspaceTip();
      }
      this.workspaceFade.sync();
    };
  }

  /** Re-read the handlers and repaint the latches. */
  sync(): void {
    if (this.editorBtn) {
      this.setState(
        this.editorBtn,
        this.handlers.isEditorOpen?.() === true,
        this.handlers.editorLabel ?? 'Code editor',
        'Code',
      );
    }
    const treeVisible = this.handlers.isTreeVisible();
    const treeLabel = this.handlers.treeLabel?.() ?? 'Feature tree';
    // The assembly's column is named in one word already; the part's is "the tree".
    this.setState(this.treeBtn, treeVisible, treeLabel, treeLabel.includes(' ') ? 'Tree' : treeLabel);
    this.publishTree(treeVisible ? this.handlers.treeWidth?.() ?? TREE_COLUMN_WIDTH : 0);
    if (this.globalParamsBtn) {
      this.setState(
        this.globalParamsBtn,
        this.handlers.isGlobalParamsOpen?.() === true,
        'Global Parameters',
        'Params',
      );
    }
    if (this.hubBtn) {
      this.setState(this.hubBtn, this.handlers.isHubOpen?.() === true, 'FluidCAD Hub', 'Hub');
      this.hubBtn.wrap.classList.toggle('hidden', this.handlers.isHubAvailable?.() === false);
    }
    if (this.agentBtn) {
      this.setState(this.agentBtn, this.handlers.isAgentOpen?.() === true, 'Agent', 'Agent');
      this.agentBtn.wrap.classList.toggle('hidden', this.handlers.isAgentAvailable?.() === false);
    }
    if (this.bugReportBtn) {
      this.setState(this.bugReportBtn, this.handlers.isBugReportOpen?.() === true, 'Report a bug', 'Bug');
    }
    for (const entry of this.workspaceButtons) {
      this.setWorkspaceState(entry);
    }
  }

  /**
   * Publish what the tree column, `width` px wide (0 while it is hidden),
   * does to the scene (rail-styles.ts). In tablet mode it is docked: it takes
   * its width from the scene, which then starts past it, and covers nothing.
   * Anywhere else it takes nothing and covers the scene's left, which the
   * bars laid over the scene keep clear of. So does the tablet's panel on a
   * window too narrow to give the width up ({@link floating}): it lies over
   * the scene there, which starts at the window's edge, so the rail's gutter
   * counts as covered too.
   */
  private publishTree(width: number): void {
    const style = document.documentElement.style;
    const tablet = isTabletMode();
    const docked = tablet && !this.floating ? width : 0;
    let clear = '0px';
    if (width > 0 && docked === 0) {
      clear = tablet ? `calc(var(${RAIL_WIDTH_VARIABLE}, 0px) + ${width}px)` : treeClearWidth(width);
    }
    style.setProperty(TREE_CLEAR_VARIABLE, clear);
    style.setProperty(TREE_WIDTH_VARIABLE, `${docked}px`);
    if (docked !== this.treeDocked) {
      this.treeDocked = docked;
      this.handlers.onTreeDock?.();
    }
  }

  /**
   * A workspace's button as its workspace is now: latched while it is open, faded
   * while a press does nothing. Its tooltip is the rail's
   * ({@link showWorkspaceTip}): a daisyUI one on the wrap would be cut off by
   * the scrolling section.
   */
  private setWorkspaceState(entry: WorkspaceButton): void {
    const active = entry.workspace.isOpen();
    const blocked = entry.workspace.blocked();
    entry.button.className = `${this.floating
      ? (active ? FLOAT_BTN_ACTIVE : FLOAT_BTN)
      : (active ? BAR_BTN_ACTIVE : BAR_BTN)}${blocked !== null ? ` ${BLOCKED}` : ''}`;
    entry.label.className = this.floating ? FLOAT_LABEL : BAR_LABEL;
    entry.button.setAttribute('aria-label', PanelRail.tipOf(entry.workspace));
    entry.button.setAttribute('aria-pressed', String(active));
    // aria-disabled, not disabled: a disabled button gets no pointer, and so no tooltip saying why.
    if (blocked !== null) {
      entry.button.setAttribute('aria-disabled', 'true');
    } else {
      entry.button.removeAttribute('aria-disabled');
    }
    if (this.workspaceTip.dataset.workspace === entry.workspace.id) {
      this.workspaceTip.dataset.tip = PanelRail.tipOf(entry.workspace);
    }
  }

  /** What a workspace's button says when pointed at: the workspace and its package, and why a press does nothing now. */
  private static tipOf(workspace: RailWorkspaceButton): string {
    const blocked = workspace.blocked();
    return blocked === null ? workspace.label : `${workspace.label}: ${blocked}`;
  }

  /** The tooltip beside a workspace's button, laid over the rail where the button is now. */
  private showWorkspaceTip(entry: WorkspaceButton): void {
    const rail = this.el.getBoundingClientRect();
    const box = entry.button.getBoundingClientRect();
    Object.assign(this.workspaceTip.style, {
      left: `${box.left - rail.left}px`,
      top: `${box.top - rail.top}px`,
      width: `${box.width}px`,
      height: `${box.height}px`,
    });
    this.workspaceTip.dataset.workspace = entry.workspace.id;
    this.workspaceTip.dataset.tip = PanelRail.tipOf(entry.workspace);
    this.workspaceTip.classList.add('tooltip-open');
  }

  private hideWorkspaceTip(): void {
    this.workspaceTip.classList.remove('tooltip-open');
    delete this.workspaceTip.dataset.workspace;
  }

  private addButton(icon: string, onToggle: () => void): RailButton {
    const button = document.createElement('button');
    button.innerHTML = icon;
    const label = document.createElement('span');
    label.dataset.ref = 'rail-label';
    button.appendChild(label);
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
    // A finger's or a pen's long press reads the tooltip, as a hover does.
    holdTooltipOnLongPress(wrap);
    return { wrap, button, label };
  }

  /** `label` is the button's whole name (its tooltip, its accessible name); `short` the word under its icon. */
  private setState(entry: RailButton, active: boolean, label: string, short: string): void {
    entry.button.className = this.floating
      ? (active ? FLOAT_BTN_ACTIVE : FLOAT_BTN)
      : (active ? BAR_BTN_ACTIVE : BAR_BTN);
    entry.label.className = this.floating ? FLOAT_LABEL : BAR_LABEL;
    entry.label.textContent = short;
    entry.button.setAttribute('aria-label', label);
    entry.button.setAttribute('aria-pressed', String(active));
    entry.wrap.dataset.tip = label;
  }
}
