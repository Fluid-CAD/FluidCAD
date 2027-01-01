import type { ObjectBuildWarning, SceneObjectRender } from '../types';
import { setDimensionLabel, setDistanceTangency, type PauseAfterResult, type RenameResult } from '../api';
import { SceneIndex } from '../helpers/scene-index';
import { TimelineView } from '../helpers/timeline-view';
import type { TimelineEntry } from '../../../lib/dist/common/timeline';
import { findActiveObject, findActiveSketch, findEnclosingPartRow, findMatchingRow, rollbackScopeIds, isRollbackViewTruncated, isHiddenTimelineRow, isHideableRow, isShowableConsumedRow } from '../helpers/scene-utils';
import type { EngineClient } from '../engine-client';
import { ICON_CIRCLE_CHECK, ICON_REFRESH, ICON_CHEVRON_RIGHT, ICON_DOTS_VERTICAL, ICON_CUBE, ICON_CHECK, ICON_ALERT_DOT, ICON_ALERT_TRIANGLE, ICON_PAUSE, ICON_PENCIL, ICON_ADJUSTMENTS, ICON_TRASH, ICON_EYE, ICON_EYE_OFF, ICON_COPY, ICON_SCALE, ICON_PALETTE, ICON_PACKAGE } from './icons';
import { ObjectIcons, ICON_IMG_FALLBACK, CONSTRAINT_KIND_ICONS } from './object-icons';
import { engineImages } from '../engine-transport/engine-images';
import { ShapesPanel } from './shapes-panel';
import { AccordionSection } from './accordion-section';
import { CLICK_THROUGH, PANEL_ROW_BTN_COMFORTABLE, PANEL_ROW_COMFORTABLE, PANEL_ROW_FOLD_COMFORTABLE, RAIL_PANEL_CLASS, TREE_COLUMN_WIDTH } from './rail-styles';
import { HEADER_BTN_COMFORTABLE, HEADER_BTN_END_COMFORTABLE } from './density-styles';
import { MENU_HEADER_CLASS } from './menu-styles';
import { closerOf, onLongPress } from './long-press';
import { MOUSE_OPENER, openerAt, openerOf, settleTouchMenu, type MenuOpener } from './touch-menu';
import { viewerSettings, type ViewerSettings } from '../scene/viewer-settings';
import { iconUrl } from './icon-url';
import { TimelineBreakpointBar, type BreakpointStop } from './timeline-breakpoint-bar';
import { ScrollEdgeFade } from './scroll-edge-fade';

function formatDuration(ms: number): string {
  if (ms < 1000) {
    return `${Math.round(ms)}ms`;
  }
  return `${(ms / 1000).toFixed(1)}s`;
}

/**
 * Objects the scene carries but the timeline never lists. Rows keep their
 * scene index either way, so rollback targets and the edit dialogs' row
 * lookups are unaffected. The rule lives in scene-utils: a replaying host
 * walks the same set.
 */
const isHiddenRow = isHiddenTimelineRow;

/** How wide the column is while it shows build timings, px: the `w-[270px]` it then carries. */
const TIMINGS_COLUMN_WIDTH = 270;

/**
 * Constraint statements of a solved sketch (sketch-rewrite P3). They render
 * grouped behind one "N constraints" toggle row under their sketch —
 * FreeCAD-style — instead of flooding the timeline.
 */
/**
 * What the active part's row wears: its tint, its name's colour and its dot.
 * An ordinary part wears the primary blue; a part that states sheet metal
 * rules the sheet metal colour (`--color-sheet-metal`).
 */
const PART_TONE = {
  plain: { tint: 'bg-primary/10', text: 'text-primary', dot: 'bg-primary' },
  sheetMetal: { tint: 'bg-sheet-metal/10', text: 'text-sheet-metal', dot: 'bg-sheet-metal' },
} as const;

function isConstraintRow(obj: SceneObjectRender): boolean {
  return obj.uniqueType?.startsWith('constraint-') === true;
}

/** A sketch's `region('name', …)` declarations: names for the extrude-family region picks, no geometry of their own. */
function isRegionRow(obj: SceneObjectRender): boolean {
  return obj.type === 'region';
}

/**
 * Child rows a container folds into their own sub-container instead of
 * listing inline: a part's declared mate connectors (`connector(…)`) and
 * published selections (`expose(…)`), a sketch's region declarations
 * (`region(…)`). All are references rather than geometry, so a container
 * with a dozen of them would otherwise bury its modeling history. Each kind
 * renders behind one "N connectors" / "N exposed" / "N regions" toggle row,
 * collapsed by default — the same shape the solved-sketch constraint group
 * uses. A `copy()` of connectors is one statement however many copies it
 * makes, so it lists among the features like any pattern.
 */
interface GroupKind {
  /** Key into expandedGroupKeys (`<containerId>:<key>`). */
  key: string;
  /** The container type the group sits under. */
  parent: 'part' | 'sketch';
  /** Whether a child row files into the group. */
  holds: (obj: SceneObjectRender) => boolean;
  label: (count: number) => string;
  icon: string;
}

const GROUP_KINDS: readonly GroupKind[] = [
  {
    key: 'connectors',
    parent: 'part',
    holds: (obj) => obj.type === 'connector',
    label: (n) => `— ${n} connector${n === 1 ? '' : 's'}`,
    icon: 'mate-connector',
  },
  { key: 'exposed', parent: 'part', holds: (obj) => obj.type === 'exposed', label: (n) => `— ${n} exposed`, icon: 'select' },
  { key: 'regions', parent: 'sketch', holds: (obj) => obj.type === 'region', label: (n) => `${n} region${n === 1 ? '' : 's'}`, icon: 'region' },
];

function groupOf(parent: SceneObjectRender | undefined, obj: SceneObjectRender): GroupKind | undefined {
  return GROUP_KINDS.find((kind) => parent?.type === kind.parent && kind.holds(obj));
}

/**
 * The display settings that decide which child rows the timeline lists —
 * the Settings dialog's Timeline tab. Read from the live store on every
 * render; a change re-renders.
 */
function timelineDisplayOf(s: ViewerSettings): Pick<ViewerSettings, 'timelineSketchChildren' | 'timelineShowConstraints' | 'timelineShowRegions'> {
  return { timelineSketchChildren: s.timelineSketchChildren, timelineShowConstraints: s.timelineShowConstraints, timelineShowRegions: s.timelineShowRegions };
}

/** Per-render inputs shared by every renderSubtree call. */
/** A row's toggle state, held by the row's source identity while a pause hides the row. */
interface ParkedRowState {
  row: SceneObjectRender;
  state: 'collapsed' | 'constraints' | 'group';
  /** The `:<groupKey>` tail of an expanded group key; empty for the id-keyed states. */
  suffix: string;
}

interface RenderContext {
  items: SceneObjectRender[];
  rollbackStop: number;
  /** Ids of every object that has at least one listed child (see listsRow). */
  parentIds: Set<string>;
  /** Ids of every container with an errored descendant at any depth. */
  erroredIds: Set<string>;
  scopedIds: Set<string> | null;
  pickedRowId: string | null;
}

/**
 * Which of the rail's sections a host mounts. Both default to true — the
 * desktop app and the standalone viewer show the full rail. A host that
 * embeds the rail as a *display* of the build (a docs page, a marketing
 * hero) can drop the chrome that only makes sense when the rail is the
 * primary navigation, leaving the feature rows alone on the surface.
 *
 * Hidden sections are built but never mounted, so every update path stays
 * uniform whatever the host asked for.
 */
export interface TimelinePanelOptions {
  /** The "History" accordion header: collapse toggle, feature count, overflow menu. */
  header?: boolean;
  /** The "Shapes" accordion below the feature rows. */
  shapes?: boolean;
  /**
   * The per-row rebuild marks (cached vs rebuilt this render), drawn while
   * "Show execution time" is on. They answer a question only someone editing
   * the model is asking; a host showing the tree as a picture of the build
   * turns them off.
   */
  status?: boolean;
  /**
   * Nested rows — a sketch's own primitives, a part's features. Off, every
   * container reads as a single row for the statement that wrote it, which is
   * the shape of the file rather than the shape of the scene.
   */
  children?: boolean;
  /**
   * The rows are statements to find rather than steps of a build — a
   * drawing's sheets and views. A click tells the host
   * ({@link TimelinePanel.onFeatureIntercept}) and shows the statement in the
   * code; nothing is rolled back to, no row reads as the current step or as
   * hidden, no breakpoint is placed or dragged, no row is moved, and a row's
   * menu offers Rename, and Remove where the host takes it on
   * ({@link TimelinePanel.onRemoveFeature}). The section's overflow menu and its build
   * timings are the part's, and are left out too.
   */
  statements?: boolean;
  /** The rows' section title; default "History". */
  title?: string;
  /** What the rows' section says while it has none, as HTML; default the part's hint. */
  empty?: string;
}

export class TimelinePanel {
  /**
   * Nesting levels the timeline renders: top-level features, their children
   * and grandchildren — enough for a sketch's curves and constraints to show
   * inside a part() container. Deeper rows fold into the nearest rendered
   * ancestor (see renderedDepth).
   */
  static readonly MAX_RENDER_DEPTH = 3;

  /** Left padding per depth; one level of indent per nesting step. */
  private static readonly INDENT_CLASSES = ['', 'pl-7', 'pl-11'];

  private static indentClass(depth: number): string {
    return TimelinePanel.INDENT_CLASSES[Math.min(depth, TimelinePanel.INDENT_CLASSES.length - 1)];
  }

  /**
   * Pre-empts a timeline row's default click (rollback preview + go to
   * source). An armed pick dialog consumes clicks on rows it can use —
   * e.g. the extrude dialog takes a sketch row as its profile — by
   * returning true.
   */
  onFeatureIntercept?: (obj: SceneObjectRender) => boolean;

  /**
   * The column changed width ({@link panelWidth}): build timings were
   * switched on or off. For whoever publishes how much of the scene the
   * column covers, or takes where it is docked (the panel rail).
   */
  onWidthChange?: () => void;

  /**
   * Point the timeline's ACTIVE part — the part whose callback body receives
   * newly created statements — at a part row, or with null step out of it to
   * the file's top level. Part rows don't navigate: instead of the rollback
   * preview a click toggles the active part, and the pause gestures point it
   * at the paused row's scope. The source jump stays. Returns whether the
   * active part changed. Unset (a host without the tracker), part rows keep
   * the default rollback.
   */
  setActivePart?: (part: SceneObjectRender | null) => boolean;

  /**
   * A connector or exposed row was clicked. These rows are references, not
   * modeling steps: instead of the rollback preview they point the viewer at
   * what they publish (the connector's gizmo, the exposure's faces).
   */
  onFeatureShow?: (obj: SceneObjectRender) => void;
  /**
   * A connector row's "Copy…": open the Copy dialog with that connector
   * already in its targets. Unset, connector rows offer no such item.
   */
  onCopyConnector?: (obj: SceneObjectRender) => void;
  /** A part row's Set material…: open the pick dialog for that part. */
  onSetMaterial?: (obj: SceneObjectRender) => void;
  /** A part row's Set appearance…: open the pick dialog for that part. */
  onSetAppearance?: (obj: SceneObjectRender) => void;
  /** Whether this part row is the active part: the one part row highlighted, blue and bold. */
  isPartRowActive?: (obj: SceneObjectRender) => boolean;

  /**
   * The eye on a consumed row (a sketch, plane or axis a feature used):
   * whether the viewer draws that object again, and the toggle. View state
   * only — the file never changes. Unset, consumed rows carry no eye.
   */
  isRowShown?: (obj: SceneObjectRender) => boolean;
  onToggleRowShown?: (obj: SceneObjectRender) => void;

  /**
   * The eye on an `image()` row: whether the viewer hides its reference
   * picture, and the toggle. View state only — the file never changes.
   * Unset, image rows carry no eye.
   */
  isImageHidden?: (obj: SceneObjectRender) => boolean;
  onToggleImageHidden?: (obj: SceneObjectRender) => void;


  /**
   * A row was double-clicked (the enter-breakpoint gesture). Fired after the
   * breakpoint is placed so an editable feature row can also open its edit
   * dialog against the paused scene. `index` is the row's position — the
   * edit session's rollback boundary and selection scope derive from it.
   * `pause` is that breakpoint edit's acknowledgment when the host gives
   * one: the dialog sequences its rollback after the render it triggers.
   */
  onFeatureEdit?: (obj: SceneObjectRender, index: number, pause?: Promise<PauseAfterResult | null>) => void;

  /**
   * Whether the gesture's pause should also lift the stop the build is
   * paused on: true while an open edit dialog holds the build there, so
   * replacing that dialog is one source edit and one render (the dialog then
   * closes without lifting it itself — `handoff`). Unset, nothing is lifted.
   */
  pauseLiftsActive?: (obj: SceneObjectRender) => boolean;

  /**
   * Whether double-clicking this row opens an edit dialog (vs. only placing
   * a breakpoint). Edit dialogs suspend the active sketch UI themselves and
   * restore it on exit, so their rows keep the double-click gesture even
   * while the scene-derived sketch mode blocks timeline navigation.
   */
  isFeatureEditable?: (obj: SceneObjectRender) => boolean;

  /**
   * Whether this row's edit dialog places its own pause (the 2D offset). The
   * double-click then skips the generic after-the-statement breakpoint: the
   * dialog pauses the build BEFORE the statement instead — once its parse has
   * captured the statement's text and line from the unshifted buffer.
   */
  managesOwnBreakpoint?: (obj: SceneObjectRender) => boolean;

  /**
   * Multi-selected rows were dropped onto a part row: move their statements
   * into the part's callback body. `lines` are the rows' 1-based source
   * lines (deduped, ascending); `partLoc` is the part row's own call site.
   * Unset, the timeline offers no selection or drag at all.
   */
  onMoveToPart?: (
    filePath: string,
    lines: number[],
    partLoc: { filePath: string; line: number; column: number },
  ) => void;

  /**
   * The row's "Remove" action. Set, the host owns the removal (the
   * dependant warning and the cascade); unset, the row's statement is
   * removed on its own through the editor client.
   */
  onRemoveFeature?: (obj: SceneObjectRender) => void;

  /**
   * An edit gesture (the double-click) on a row an installed package made:
   * packages are read-only, so the host says so instead of opening a dialog
   * or the file.
   */
  onReadOnlyRow?: (obj: SceneObjectRender) => void;
  /**
   * With {@link TimelinePanelOptions.statements}: whether the row's menu
   * offers Rename. False leaves the row without a menu; unset, every row
   * with a statement is renamed.
   */
  isRowRenamed?: (obj: SceneObjectRender) => boolean;
  /**
   * With {@link TimelinePanelOptions.statements}: a few quiet words after
   * a row's name — what the row comes to (a dimension's value). Null or
   * empty, the row is its name alone.
   */
  rowDetail?: (obj: SceneObjectRender) => string | null;
  /**
   * With {@link TimelinePanelOptions.statements}: what a row's menu offers
   * beside Rename and Remove, in order — a drawing's "Re-attach" of a
   * dangling annotation. `icon` is SVG markup of the app's own.
   */
  statementActions?: (obj: SceneObjectRender) => { id: string; label: string; icon: string; run(): void }[];
  /**
   * With {@link TimelinePanelOptions.statements}: the pointer came over a
   * row, or left the rows (null) — the host lights what the row stands for.
   */
  onRowHover?: (obj: SceneObjectRender | null) => void;
  /**
   * What the server answered a rename sent from a row's menu: the host
   * says a refusal, and what the rename could not follow.
   */
  onRenameAnswer?: (answer: RenameResult) => void;

  private panel: HTMLDivElement;
  private timelineBody: HTMLDivElement;
  /** Fades the History's last rows while more are below: the list never seems to end on a half-cut row. */
  private historyFade: ScrollEdgeFade | null = null;
  private breakpointBar: TimelineBreakpointBar | null = null;
  private breakpointFilePath: string | undefined;
  private breakpointStop = -1;
  /** Every `breakpoint();` of the document (see update); the pending ones get a marker. */
  private breakpointSites: { line: number; column: number }[] = [];
  private sceneRevision = 0;
  private contentWrapper: HTMLDivElement;
  private historySection: AccordionSection;
  private shapesPanel: ShapesPanel;
  /**
   * The sections at most one of which may be open: Shapes, and the Parameters
   * panel once a host attaches one. Both are browsable lists of the whole
   * model rather than steps of it, and either at full height leaves the
   * History nothing — so opening one closes the other. The History itself
   * stays independent; it is the column's subject.
   */
  private exclusiveSections: AccordionSection[] = [];
  private loaded = false;
  private userHidden = false;
  /** See {@link TimelinePanelOptions.statements}. */
  private readonly statements: boolean;
  /** What the rows' section says while it has none, as HTML. */
  private readonly emptyText: string;
  private sceneObjects: SceneObjectRender[] = [];
  private timelineView = new TimelineView([]);

  /**
   * The feature row the timeline shows for a source line, or null. A
   * statement can own several rows — `chamfer(1, e.endEdges())` is a
   * chamfer plus a lazy "Select" — and only the visible feature row is a
   * name a user would recognize.
   */
  visibleRowAt(filePath: string | undefined, line: number): SceneObjectRender | null {
    return this.sceneObjects.find((obj) => obj.sourceLocation?.line === line
      && (filePath === undefined || obj.sourceLocation.filePath === undefined || obj.sourceLocation.filePath === filePath)
      && !isHiddenRow(obj) && !isConstraintRow(obj)) ?? null;
  }
  private rollbackStop = -1;
  /** The displayed scene stopped early on a breakpoint — see update(). */
  private paused = false;
  /** The scene the pause interrupted: the rows it cut off are still known from here. */
  private sceneBeforePause: SceneObjectRender[] = [];
  /** Toggle state of rows the pause cut off, waiting for them to return — see carryRowStateOver(). */
  private parkedRowState: ParkedRowState[] = [];
  /**
   * Set while the displayed render is a part-scoped rollback (the server
   * derived it from the clicked row): only that part's rows past the stop
   * are the hidden tail — rows of every other part stay fully rendered, so
   * they must not read as "past".
   */
  private rollbackScopePartId: string | null = null;
  /**
   * The scene ends with an unconsumed sketch (scene-derived sketch mode).
   * While it does, the timeline doesn't navigate: a rollback or breakpoint
   * would tear the sketch view down mid-edit. Row clicks still jump to
   * source and armed dialogs still consume rows; rename/remove stay.
   */
  private sketchActive = false;
  private collapsedIds = new Set<string>();
  /** Sketch ids whose grouped constraint rows are shown (hidden by default). */
  private expandedConstraintIds = new Set<string>();
  /** `<partId>:<groupKey>` of part sub-containers whose rows are shown (hidden by default). */
  private expandedGroupKeys = new Set<string>();
  /**
   * Row highlight for a 3D viewer pick: the id of the feature the picked
   * face/edge attributed to. Cleared on every update() — ids are re-minted
   * per render and the viewer selection dies with the old scene anyway.
   */
  private pickedFeatureId: string | null = null;
  /** True only for the render setPickedFeature triggers — one-shot flash. */
  private pickedFlash = false;
  /**
   * Multi-selected top-level feature rows (flat indices), for drag-to-part.
   * Cleared on every update() — indices shift with each render, and any
   * scene change invalidates what the selection meant anyway.
   */
  private selectedIndices = new Set<number>();
  /** Anchor row of the last toggle gesture, for shift-range selection. */
  private selectionAnchor: number | null = null;
  /** Snapshot of the rows being dragged; null outside a drag. */
  private dragIndices: number[] | null = null;
  private activeDropdown: HTMLDivElement | null = null;
  private dropdownCleanup: (() => void) | null = null;
  /**
   * Non-fatal notices per row id from the render's `objectWarnings` (a part
   * naming an unknown material). Kept across a render that carries none —
   * a compile-error replay re-serves the same rows.
   */
  private rowWarnings = new Map<string, string[]>();
  private showBuildTimings = false;
  private readonly showStatusMarks: boolean;
  private readonly showChildren: boolean;
  private timelineDisplay = timelineDisplayOf(viewerSettings.current);
  private readonly unsubscribeSettings: () => void;
  private historyTotalLabel!: HTMLSpanElement;
  private hoverPopover: HTMLDivElement | null = null;

  constructor(
    container: HTMLElement,
    private client: EngineClient,
    onHighlightShape: (shapeId: string) => void,
    onExportShapes: (shapeIds: string[]) => void,
    onToggleShapeVisibility: (shapeId: string, visible: boolean) => void,
    isShapeHidden: (shapeId: string) => boolean,
    onSetShapeTransparency: (shapeId: string, opacity: number) => void,
    getShapeTransparency: (shapeId: string) => number,
    onResetAllTransparency: () => void,
    options: TimelinePanelOptions = {},
  ) {
    this.showStatusMarks = options.status !== false;
    this.showChildren = options.children !== false;
    this.statements = options.statements === true;
    this.emptyText = options.empty ?? 'No features yet — start with <code>sketch(...)</code>.';
    this.unsubscribeSettings = viewerSettings.subscribe((s) => {
      const next = timelineDisplayOf(s);
      const prev = this.timelineDisplay;
      if (next.timelineSketchChildren === prev.timelineSketchChildren
        && next.timelineShowConstraints === prev.timelineShowConstraints
        && next.timelineShowRegions === prev.timelineShowRegions) {
        return;
      }
      this.timelineDisplay = next;
      if (this.loaded) {
        this.renderTimeline();
      }
    });
    this.panel = document.createElement('div');
    // In the scene's left gutter, below the host chrome and any inset an
    // embedding host has claimed; docked beside the scene in tablet mode
    // (see RAIL_PANEL_CLASS).
    this.panel.className = RAIL_PANEL_CLASS;
    this.panel.dataset.railPanel = 'history';
    container.appendChild(this.panel);
    this.applyPanelWidth();

    this.contentWrapper = document.createElement('div');
    // Fills the column like the column fills the viewport, so it lets the
    // scene through its empty part the same way (see CLICK_THROUGH).
    this.contentWrapper.className = `flex-1 min-h-0 flex flex-col gap-1 overflow-y-auto ${CLICK_THROUGH}`;
    this.panel.appendChild(this.contentWrapper);

    // History accordion section
    this.historySection = new AccordionSection(options.title ?? 'History', {
      // Statements are listed over a sheet of white paper, not over the scene: the rows get the header's surface.
      sheet: this.statements,
      trailing: `
        <span data-ref="history-total" class="text-xs text-base-content/40 tabular-nums hidden"></span>
        <button data-ref="history-dots" class="ml-auto btn btn-ghost btn-square btn-xs ${HEADER_BTN_COMFORTABLE} ${HEADER_BTN_END_COMFORTABLE} text-base-content/40 hover:text-base-content/70 shrink-0${this.statements ? ' hidden' : ''}">${ICON_DOTS_VERTICAL}</button>
      `,
    });
    if (options.header !== false) {
      this.historySection.mount(this.contentWrapper);
    } else {
      // Rows alone on the surface: the header (collapse toggle, count,
      // overflow menu) is built but never mounted.
      this.contentWrapper.appendChild(this.historySection.body);
    }
    this.timelineBody = this.historySection.body;
    this.timelineBody.classList.add('relative');
    this.historyFade = new ScrollEdgeFade(this.timelineBody);
    if (this.client.editor?.moveTimelineBreakpoint && !this.statements) {
      this.breakpointBar = new TimelineBreakpointBar(this.timelineBody, async stop => {
        const row = stop.before ? this.timelineView.rows[Number(stop.before.dataset.displayIndex)] : undefined;
        if (row) this.enterScopeOf(row);
        // The bar is one stop: a move takes every other `breakpoint();` out,
        // wherever it sits. Several stops only come from editing a feature.
        return this.client.editor!.moveTimelineBreakpoint!(this.breakpointFilePath!, stop.source);
      });
    }
    this.historyTotalLabel = this.historySection.header.querySelector<HTMLSpanElement>('[data-ref="history-total"]')!;
    const historyDotsBtn = this.historySection.header.querySelector<HTMLButtonElement>('[data-ref="history-dots"]')!;
    historyDotsBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.showHistoryDropdown(historyDotsBtn);
    });

    // The profile popover is anchored to one row and lives only while the
    // pointer rests on that row. The row's own mouseleave covers the plain
    // hover-off, but not every way the pointer and the row part company:
    // a scroll slides a different row under a still pointer, and the
    // pointer can leave the panel through the popover itself (it hangs off
    // the panel's right edge). Both are handled here; a re-render, which
    // discards the row together with its listeners, closes it in
    // renderTimeline.
    this.panel.addEventListener('scroll', () => this.closeProfilePopover(), { capture: true, passive: true });
    this.panel.addEventListener('mouseleave', () => this.closeProfilePopover());

    // Shapes accordion section (delegated to ShapesPanel)
    this.shapesPanel = new ShapesPanel(
      this.panel,
      onHighlightShape,
      onExportShapes,
      onToggleShapeVisibility,
      isShapeHidden,
      onSetShapeTransparency,
      getShapeTransparency,
      onResetAllTransparency,
    );
    if (options.shapes !== false) {
      this.shapesPanel.mount(this.contentWrapper);
      this.addExclusiveSection(this.shapesPanel);
    }
  }

  /**
   * Mount a Parameters section under the Shapes one and join it to the pair
   * that opens one at a time. The section is owned by the host, not by this
   * panel: the rail rebuilds the panel on every part/assembly swap, and the
   * parameters — values, groups, open state — outlive that.
   */
  /**
   * Mount a section above the rows' own: a drawing's Sheets list over its
   * timeline. Owned by the host, as {@link attachParams}'s is; it opens and
   * closes on its own.
   */
  attachAbove(section: AccordionSection): void {
    const first = this.contentWrapper.firstChild;
    section.mount(this.contentWrapper);
    this.contentWrapper.insertBefore(section.header, first);
    this.contentWrapper.insertBefore(section.body, first);
  }

  attachParams(section: AccordionSection): void {
    section.mount(this.contentWrapper);
    section.setVisible(true);
    this.addExclusiveSection(section);
  }

  private addExclusiveSection(section: AccordionSection): void {
    // At most one of the group is ever open, joining sections included: the
    // Parameters panel arrives expanded (that is what its floating hosts'
    // toggle means) and comes in closed behind an already-open Shapes.
    if (this.exclusiveSections.some((other) => other.isExpanded)) {
      section.setExpanded(false);
    }
    this.exclusiveSections.push(section);
    section.onToggle = (opened) => {
      if (!opened.isExpanded) {
        return;
      }
      for (const other of this.exclusiveSections) {
        if (other !== opened) {
          other.setExpanded(false);
        }
      }
    };
  }

  /**
   * `paused` marks a scene the build stopped early on (a breakpoint): the
   * module threw out at the breakpoint, so every statement after it is
   * missing from `sceneObjects` rather than deleted from the source.
   *
   * The render that leaves the pause brings those rows back. It is not a
   * scene of new features: returning parts are not "new" (focusNewParts),
   * and the row state the pause cut off is re-adopted (carryRowStateOver).
   *
   * The panel scrolls on its own for one reason only — a feature was added
   * (firstAddedRow), and then to that feature's row, wherever it landed:
   * inside the active part, not necessarily at the bottom. Every other
   * render — a rebuild, a rollback preview, a breakpoint placed or lifted,
   * an edit dialog opening or closing — leaves the scroll position alone.
   */
  update(
    sceneObjects: SceneObjectRender[],
    rollbackStop: number,
    rollbackScopePartId: string | null = null,
    options: {
      paused?: boolean;
      warnings?: ObjectBuildWarning[];
      timeline?: TimelineEntry[];
      filePath?: string;
      breakpointStop?: number;
      /** Every `breakpoint();` of the document, in document order; absent keeps the last list. */
      breakpoints?: { line: number; column: number }[];
    } = {},
  ): void {
    const paused = options.paused === true;
    const view = new TimelineView(sceneObjects, paused ? options.timeline : undefined);
    if (options.warnings !== undefined) {
      this.rowWarnings = TimelinePanel.warningsByRow(sceneObjects, options.warnings);
    }
    if (options.breakpoints !== undefined) {
      this.breakpointSites = options.breakpoints;
    }
    const leavingPause = this.paused && !paused;
    if (paused && !this.paused) {
      this.sceneBeforePause = this.timelineView.rows;
    }
    // Rows a pause cut off come back when it lifts; that is never an addition.
    const addedRow = this.loaded && !leavingPause ? this.firstAddedRow(view.rows) : undefined;
    this.pickedFeatureId = null;
    this.selectedIndices.clear();
    this.selectionAnchor = null;
    this.dragIndices = null;
    this.carryRowStateOver(view.rows, paused);
    this.focusNewParts(view.rows);
    if (!paused) {
      this.sceneBeforePause = [];
    }
    this.paused = paused;
    this.sceneObjects = sceneObjects;
    this.timelineView = view;
    this.breakpointFilePath = options.filePath ?? view.rows.find(row => row.sourceLocation?.filePath)?.sourceLocation?.filePath;
    this.breakpointStop = options.breakpointStop ?? rollbackStop;
    this.sceneRevision++;
    this.rollbackStop = rollbackStop;
    this.rollbackScopePartId = rollbackScopePartId;
    this.loaded = true;
    this.syncVisibility();
    this.renderTimeline();
    if (addedRow) {
      const el = this.rowElementFor(addedRow);
      if (el) {
        this.revealRow(el, false);
      }
    }
    // A rollback preview keeps the Shapes list of the last complete render
    // and dims what the preview cuts off; a pause is a scene of its own.
    const previewing = !paused && isRollbackViewTruncated(sceneObjects, rollbackStop, rollbackScopePartId);
    this.shapesPanel.update(sceneObjects, previewing ? { stop: rollbackStop, scopePartId: rollbackScopePartId } : undefined);
    this.updateHistoryTotal();
  }

  /**
   * Re-draw the rows of the last scene: something a row reads from outside
   * the scene changed — its icon, whether a dialog edits it (the feature
   * catalog arriving or changing). Scroll and row state stay as they are.
   */
  refreshRows(): void {
    if (!this.loaded) {
      return;
    }
    this.renderTimeline();
  }

  /**
   * The first row of a feature this scene adds — the one row the panel
   * scrolls to — or undefined when nothing was added. Known rows are the
   * ones the previous scene (or the scene a pause interrupted) re-adopts by
   * source identity (findMatchingRow); everything else is new, a feature's
   * own row ahead of its children. A scene whose every row is new is a
   * different document, not an addition, and scrolls nowhere.
   */
  private firstAddedRow(next: SceneObjectRender[]): SceneObjectRender | undefined {
    const previous = [...this.timelineView.rows, ...this.sceneBeforePause];
    const listed = next.filter((obj) => obj.id != null && !isHiddenRow(obj));
    // Only a scene with more rows than before can have added a feature: a
    // rollback preview, a rebuild or a parameter change re-serves the rows
    // it had, however their ids were re-minted.
    if (listed.length <= previous.filter((obj) => !isHiddenRow(obj)).length) {
      return undefined;
    }
    // A row is known by id or by its call site — any previous row with the
    // same one vouches for it. Several rows share a call site (a repeat's
    // clones, the select a chamfer spawns), so this is a lookup of what the
    // previous scene had, not a one-to-one pairing. Names are no help: a
    // sketch's lines all read "Line".
    const ids = new Set<string>();
    const sites = new Set<string>();
    for (const prev of previous) {
      if (prev.id != null) {
        ids.add(prev.id);
      }
      if (prev.sourceLocation) {
        sites.add(`${prev.sourceLocation.filePath}:${prev.sourceLocation.line}:${prev.type}`);
      }
    }
    const added = listed.filter((obj) => {
      const loc = obj.sourceLocation;
      return loc != null && !ids.has(obj.id!) && !sites.has(`${loc.filePath}:${loc.line}:${obj.type}`);
    });
    if (added.length === 0 || added.length === listed.length) {
      return undefined;
    }
    return added[0];
  }

  /** Group a render's warnings by the row they name — by id, else by `index` into the scene. */
  private static warningsByRow(sceneObjects: SceneObjectRender[], warnings: ObjectBuildWarning[]): Map<string, string[]> {
    const out = new Map<string, string[]>();
    for (const warning of warnings) {
      const id = warning.id ?? sceneObjects[warning.index]?.id;
      if (id == null) {
        continue;
      }
      const list = out.get(id) ?? [];
      list.push(warning.message);
      out.set(id, list);
    }
    return out;
  }

  /**
   * A part that just appeared gets the timeline to itself: every other part
   * row collapses so the new one is the only open container. "New" means no
   * part in the previous scene re-adopts it by source identity
   * (findMatchingRow) — a part whose body merely changed keeps its state.
   * The first load and scenes with no new part leave collapse state alone.
   * A part the pause cut off is known from the scene before it — returning
   * on Continue doesn't make it new.
   */
  private focusNewParts(next: SceneObjectRender[]): void {
    if (!this.loaded) {
      return;
    }
    const survivors = new Set<string>();
    for (const prev of [...this.timelineView.rows, ...this.sceneBeforePause]) {
      if (prev.type === 'part') {
        const match = findMatchingRow(prev, next);
        if (match?.id != null) {
          survivors.add(match.id);
        }
      }
    }
    const fresh = next.filter((o) => o.type === 'part' && o.id != null && !survivors.has(o.id));
    if (fresh.length === 0) {
      return;
    }
    const keepOpen = new Set<string>();
    for (const part of fresh) {
      let cur: SceneObjectRender | undefined = part;
      while (cur?.id != null && !keepOpen.has(cur.id)) {
        keepOpen.add(cur.id);
        cur = SceneIndex.of(next).parent(cur);
      }
    }
    for (const obj of next) {
      if (obj.type === 'part' && obj.id != null) {
        if (keepOpen.has(obj.id)) {
          this.collapsedIds.delete(obj.id);
        } else {
          this.collapsedIds.add(obj.id);
        }
      }
    }
  }

  /**
   * Re-key the collapse / "N constraints" / "N connectors" toggle state onto
   * the incoming scene. Ids are minted per build and only survive an
   * unchanged object, so a sketch that just lost a constraint (or a part
   * whose body changed) arrives with a fresh id — and its open constraint
   * group would snap shut. Each remembered row is re-adopted by source
   * identity (findMatchingRow); rows that no longer resolve are dropped.
   *
   * Except into a paused scene: a row missing there was cut off by the
   * breakpoint, not deleted. Its state is parked with the row's source
   * identity and re-adopted by the first scene that has the row again, so a
   * part collapsed before the pause is still collapsed after Continue. The
   * first complete scene discards whatever is still parked — those rows
   * really are gone.
   */
  private carryRowStateOver(next: SceneObjectRender[], paused: boolean): void {
    if (this.collapsedIds.size === 0 && this.expandedConstraintIds.size === 0 && this.expandedGroupKeys.size === 0 && this.parkedRowState.length === 0) {
      return;
    }
    const stillParked: ParkedRowState[] = [];
    const park = (id: string, state: ParkedRowState['state'], suffix = ''): void => {
      const row = SceneIndex.of(this.timelineView.rows).byId(id);
      if (paused && row) {
        stillParked.push({ row, state, suffix });
      }
    };
    const nextIds = new Set<string>();
    for (const obj of next) {
      if (obj.id != null) {
        nextIds.add(obj.id);
      }
    }
    const resolved = new Map<string, string | null>();
    const resolve = (id: string): string | null => {
      if (nextIds.has(id)) {
        return id;
      }
      if (resolved.has(id)) {
        return resolved.get(id)!;
      }
      const prev = SceneIndex.of(this.timelineView.rows).byId(id);
      const match = prev ? findMatchingRow(prev, next) : undefined;
      const out = match?.id ?? null;
      resolved.set(id, out);
      return out;
    };
    const remapIds = (ids: Set<string>, state: ParkedRowState['state']): Set<string> => {
      const out = new Set<string>();
      for (const id of ids) {
        const to = resolve(id);
        if (to !== null) {
          out.add(to);
        } else {
          park(id, state);
        }
      }
      return out;
    };
    this.collapsedIds = remapIds(this.collapsedIds, 'collapsed');
    this.expandedConstraintIds = remapIds(this.expandedConstraintIds, 'constraints');
    const groupKeys = new Set<string>();
    for (const key of this.expandedGroupKeys) {
      // `<partId>:<groupKey>` — ids are UUIDs, so the first colon splits.
      const sep = key.indexOf(':');
      if (sep < 0) {
        continue;
      }
      const to = resolve(key.slice(0, sep));
      if (to !== null) {
        groupKeys.add(`${to}${key.slice(sep)}`);
      } else {
        park(key.slice(0, sep), 'group', key.slice(sep));
      }
    }
    this.expandedGroupKeys = groupKeys;

    for (const parked of this.parkedRowState) {
      const to = findMatchingRow(parked.row, next)?.id;
      if (to == null) {
        if (paused) {
          stillParked.push(parked);
        }
      } else if (parked.state === 'collapsed') {
        this.collapsedIds.add(to);
      } else if (parked.state === 'constraints') {
        this.expandedConstraintIds.add(to);
      } else {
        this.expandedGroupKeys.add(`${to}${parked.suffix}`);
      }
    }
    this.parkedRowState = stillParked;
  }

  /**
   * Highlight the row of the feature a 3D pick attributed to (null clears).
   * The row is revealed IDE-style: a collapsed enclosing group expands and
   * the row — or the nearest rendered ancestor standing in for it — flashes
   * and scrolls into view. The History accordion and the panel's own
   * visibility stay untouched; the highlight paints whenever they reopen.
   */
  setPickedFeature(id: string | null): void {
    if (id === this.pickedFeatureId) {
      if (id !== null) {
        this.scrollPickedIntoView();
      }
      return;
    }
    this.pickedFeatureId = id;
    if (id === null) {
      this.renderTimeline();
      return;
    }
    const rowId = this.resolvePickedRowId();
    if (rowId !== null) {
      const row = SceneIndex.of(this.sceneObjects).byId(rowId);
      if (row?.parentId != null) {
        for (const ancestor of this.ancestorsOf(row)) {
          if (ancestor.id != null) {
            this.collapsedIds.delete(ancestor.id);
          }
        }
        if (isConstraintRow(row)) {
          this.expandedConstraintIds.add(row.parentId);
        }
        const group = groupOf(SceneIndex.of(this.sceneObjects).parent(row), row);
        if (group) {
          this.expandedGroupKeys.add(`${row.parentId}:${group.key}`);
        }
      }
    }
    this.pickedFlash = true;
    this.renderTimeline();
    this.pickedFlash = false;
    this.scrollPickedIntoView();
  }

  /**
   * The rendered row standing in for pickedFeatureId: the feature's own row,
   * or the nearest ancestor that has one — rows nested deeper than
   * MAX_RENDER_DEPTH, descendants of hide-children containers, and hidden
   * rows have no row of their own.
   */
  private resolvePickedRowId(): string | null {
    if (this.pickedFeatureId === null) {
      return null;
    }
    const index = SceneIndex.of(this.sceneObjects);
    const byId = (id: string) => index.byId(id);
    const visited = new Set<string>();
    let obj = byId(this.pickedFeatureId);
    while (obj && obj.id != null && !visited.has(obj.id)) {
      visited.add(obj.id);
      if (this.renderedDepth(obj) !== null) {
        return obj.id;
      }
      obj = obj.parentId != null ? byId(obj.parentId) : undefined;
    }
    return null;
  }

  /**
   * Whether the timeline lists `obj` at all. The scene's own hidden rows
   * never show. A constraint or region row shows while its Timeline setting
   * is on. Any other child of a sketch shows unless only editable features
   * are wanted and this one has no edit dialog — a host that never says
   * which rows are editable keeps listing them all. Errors still climb out
   * of an unlisted row (see erroredAncestorIds), so a failing hidden
   * constraint keeps flagging its sketch.
   */
  private listsRow(obj: SceneObjectRender, parent: SceneObjectRender | undefined): boolean {
    if (isHiddenRow(obj)) {
      return false;
    }
    if (isConstraintRow(obj)) {
      return this.timelineDisplay.timelineShowConstraints;
    }
    if (isRegionRow(obj)) {
      return this.timelineDisplay.timelineShowRegions;
    }
    if (parent?.type === 'sketch' && this.timelineDisplay.timelineSketchChildren === 'editable' && this.isFeatureEditable) {
      return this.isFeatureEditable(obj);
    }
    return true;
  }

  /**
   * Nesting depth at which renderTimeline emits a row for this object
   * (0 = top level), or null when it never gets one: hidden and unlisted
   * rows, rows under a hidden or hide-children ancestor, and rows nested
   * deeper than MAX_RENDER_DEPTH. Collapse state is not considered.
   */
  private renderedDepth(obj: SceneObjectRender): number | null {
    const index = SceneIndex.of(this.timelineView.rows);
    if (!this.listsRow(obj, index.parent(obj))) {
      return null;
    }
    const visited = new Set<string>();
    let depth = 0;
    let cur = obj;
    while (cur.parentId != null) {
      if (visited.has(cur.parentId)) {
        return null;
      }
      visited.add(cur.parentId);
      const parent = index.parent(cur);
      if (!parent || !this.listsRow(parent, index.parent(parent)) || parent.hideChildren === true) {
        return null;
      }
      depth++;
      if (depth >= TimelinePanel.MAX_RENDER_DEPTH) {
        return null;
      }
      cur = parent;
    }
    return depth;
  }

  /** Every ancestor of `obj` in the scene list, nearest first. */
  private ancestorsOf(obj: SceneObjectRender): SceneObjectRender[] {
    return SceneIndex.of(this.timelineView.rows).ancestors(obj);
  }

  /** The rendered row for `obj`, or for its nearest ancestor when a collapsed group hides it. */
  private rowElementFor(obj: SceneObjectRender): HTMLElement | null {
    const index = SceneIndex.of(this.timelineView.rows);
    for (const candidate of [obj, ...index.ancestors(obj)]) {
      const liveIndex = this.timelineView.sceneIndex(candidate);
      const selector = liveIndex < 0 ? `[data-history-index="${index.position(candidate)}"]` : `[data-index="${liveIndex}"]`;
      const el = this.timelineBody.querySelector<HTMLElement>(selector);
      if (el) {
        return el;
      }
    }
    return null;
  }

  private scrollPickedIntoView(): void {
    const el = this.timelineBody.querySelector<HTMLElement>('[data-picked="true"]');
    if (el) {
      this.revealRow(el, true);
    }
  }

  /**
   * Bring a row into view inside the panel, and nowhere else.
   *
   * Deliberately not `scrollIntoView`. That walks *every* scrolling ancestor,
   * and when the timeline runs inside an embedded viewer those ancestors
   * include the host document across the iframe boundary: a build replay
   * stepping once a second drags the whole page back to the frame, so a
   * reader who scrolls away is pulled to the top again and again. Moving the
   * body's own `scrollTop` keeps the effect where it belongs.
   *
   * Rects rather than `offsetTop`: the row's offset parent is whatever
   * happens to be positioned above it, which is not necessarily the body.
   * The minimum-movement rule matches `block: 'nearest'`.
   */
  private revealRow(el: HTMLElement, smooth: boolean): void {
    const view = this.timelineBody;
    const viewRect = view.getBoundingClientRect();
    const rowRect = el.getBoundingClientRect();
    let delta = 0;
    if (rowRect.top < viewRect.top) {
      delta = rowRect.top - viewRect.top;
    } else if (rowRect.bottom > viewRect.bottom) {
      delta = rowRect.bottom - viewRect.bottom;
    }
    if (delta === 0) {
      return;
    }
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    view.scrollTo({ top: view.scrollTop + delta, behavior: smooth && !reduced ? 'smooth' : 'auto' });
  }

  setShowBuildTimings(value: boolean): void {
    if (this.showBuildTimings === value) {
      return;
    }
    this.showBuildTimings = value;
    this.applyPanelWidth();
    this.updateHistoryTotal();
    if (this.loaded) {
      this.renderTimeline();
    }
  }

  /** Toggle panel visibility, for a host that keeps no state of its own for it. */
  togglePanel(): void {
    this.setPanelOpen(this.userHidden);
  }

  /** Open or close the panel. Before the first scene it stays off screen, and then comes up as last said here. */
  setPanelOpen(open: boolean): void {
    this.userHidden = !open;
    this.syncVisibility();
  }

  get isPanelVisible(): boolean {
    return this.loaded && !this.userHidden;
  }

  private syncVisibility(): void {
    const visible = this.loaded && !this.userHidden;
    if (!visible) {
      this.closeProfilePopover();
    }
    this.panel.classList.toggle('hidden', !visible);
  }

  // ---------------------------------------------------------------------------
  // Timeline rendering
  // ---------------------------------------------------------------------------

  private renderTimeline(): void {
    this.renderTimelineRows();
    this.historyFade?.sync();
  }

  private renderTimelineRows(): void {
    const items = this.timelineView.rows;
    const rollbackStop = this.rollbackStop;

    // Mirrors the viewer's sketch-mode derivation: a non-truncated render
    // whose active scope ends in an open sketch — including a part-scoped
    // stop on the active part's tip sketch, which hides nothing and DOES
    // enter sketch editing; a `.close()`d tip sketch does not. Derived here
    // rather than in update() so a part-row click — which repoints the
    // active part and re-renders without a new scene — reads the new
    // scope's state.
    this.sketchActive = !isRollbackViewTruncated(this.sceneObjects, rollbackStop, this.rollbackScopePartId)
      && findActiveSketch(this.sceneObjects) !== undefined;

    const parentIds = new Set<string>();
    const sceneIndex = SceneIndex.of(items);
    for (const obj of items) {
      if (obj.parentId && this.listsRow(obj, sceneIndex.parent(obj))) {
        parentIds.add(obj.parentId);
      }
    }

    const ctx: RenderContext = {
      items,
      rollbackStop,
      parentIds,
      erroredIds: this.erroredAncestorIds(items),
      scopedIds: rollbackScopeIds(this.sceneObjects, this.rollbackScopePartId),
      pickedRowId: this.resolvePickedRowId(),
    };

    let html = '';
    for (let i = 0; i < items.length; i++) {
      if (items[i].parentId || isHiddenRow(items[i])) {
        continue;
      }
      html += this.renderSubtree(ctx, i, 0);
    }

    // Rebuilding the rows discards the hovered one along with its mouseleave
    // listener, so a popover anchored to it would otherwise outlive it.
    this.closeProfilePopover();
    this.breakpointBar?.prepareRender();
    this.timelineBody.innerHTML = html || AccordionSection.emptyState(this.emptyText);

    // Historical rows never join the live row handlers below. In particular,
    // double-click, modifier-click and dialog interception cannot edit or
    // select geometry that this evaluation did not produce.
    this.timelineBody.querySelectorAll<HTMLElement>('[data-history-index]').forEach(el => {
      const row = items[Number(el.dataset.historyIndex)];
      el.addEventListener('click', e => {
        if (!(e.target as HTMLElement).closest('[data-toggle]')) this.goToSource(row);
      });
      el.addEventListener('keydown', e => {
        if (e.key === 'Enter') { e.preventDefault(); this.goToSource(row); }
      });
    });

    this.timelineBody.querySelectorAll<HTMLElement>('[data-index]').forEach((el) => {
      el.addEventListener('click', (e) => {
        if ((e.target as HTMLElement).closest('[data-toggle]')) {
          return;
        }
        const index = parseInt(el.dataset.index!, 10);
        const rollbackIndex = parseInt(el.dataset.rollbackIndex ?? el.dataset.index!, 10);
        const obj = this.sceneObjects[index];
        if ((e.target as HTMLElement).closest('[data-show-eye]')) {
          // The eye is its own control: no rollback, no selection change.
          if (obj?.type === 'image') {
            this.onToggleImageHidden?.(obj);
            this.renderTimeline();
          } else if (obj) {
            this.onToggleRowShown?.(obj);

            this.renderTimeline();
          }
          return;
        }
        const dots = (e.target as HTMLElement).closest<HTMLElement>('[data-row-menu]');
        if (dots) {
          // A row's dots open its action menu under the button — the same
          // menu as a right-click — without rolling back to the row or
          // activating the part, and without dropping a drag-to-part
          // selection the menu's "Move into part…" may be about to move.
          const rect = dots.getBoundingClientRect();
          this.showRowContextMenu({ clientX: rect.left, clientY: rect.bottom }, index, openerOf(e));
          return;
        }
        // Ctrl/meta toggles a row into the drag-to-part selection, shift
        // extends it as a range; a plain click anywhere drops the selection
        // and keeps its normal meaning.
        if (!this.statements && (e.ctrlKey || e.metaKey || e.shiftKey) && this.handleSelectionClick(index, e)) {
          return;
        }
        this.clearSelection();
        if (obj && this.onFeatureIntercept?.(obj)) {
          return;
        }
        if (this.statements) {
          // A statement to find: its place in the code, and nothing rolled back.
          this.goToSource(obj);
          return;
        }
        if (obj && obj.type === 'part' && this.setActivePart && !TimelinePanel.isPackageRow(obj)) {
          // Part rows toggle the active part instead of rolling back: an
          // inactive row becomes the active part, the active one steps out to
          // the file's top level. A double-click's second click only
          // activates, so that gesture always ends inside the part. The
          // re-render repaints the rows from the tracker's state.
          const stepOut = e.detail < 2 && this.isPartRowActive?.(obj) === true;
          const changed = this.setActivePart(stepOut ? null : obj);
          this.goToSource(obj);
          if (changed) {
            this.renderTimeline();
          }
          return;
        }
        const publishes = obj !== undefined && (SceneIndex.copiesOnlyConnectors(obj)
          || groupOf(SceneIndex.of(this.sceneObjects).parent(obj), obj)?.parent === 'part');
        if (obj && publishes && this.onFeatureShow) {
          // Connector / exposed rows show what they publish instead of
          // rolling back — they are references, not modeling steps — and so
          // does a copy of connectors, listed among the features: it shows
          // its whole family. (A region row is a statement of its sketch and
          // rolls back like one.)
          this.onFeatureShow(obj);
          this.goToSource(obj);
          return;
        }
        if (this.sketchActive) {
          // No timeline navigation while sketching — the source jump stays.
          this.goToSource(obj);
          return;
        }
        this.rollbackTo(rollbackIndex);
        this.goToSource(obj);
      });
      el.addEventListener('dblclick', (e) => {
        if ((e.target as HTMLElement).closest('[data-toggle], [data-show-eye], [data-row-menu]')) {
          return;
        }
        const index = parseInt(el.dataset.index!, 10);
        const obj = this.sceneObjects[index];
        if (this.statements) {
          // No build to pause at a statement that is only found.
          return;
        }
        if (obj && TimelinePanel.isPackageRow(obj)) {
          // A package's rows are read-only: no breakpoint, no dialog.
          this.onReadOnlyRow?.(obj);
          return;
        }
        if (obj && obj.type === 'part') {
          // Parts have no edit dialog and their clicks already activated the
          // part — a double-click must not place a breakpoint. The context
          // menu's "Breakpoint here" stays the explicit path.
          return;
        }
        if (this.sketchActive && !(obj && this.isFeatureEditable?.(obj))) {
          // The enter-breakpoint gesture is navigation — blocked while
          // sketching, except for rows that open an edit dialog: the dialog
          // suspends the sketch UI itself and restores it on exit.
          return;
        }
        this.enterBreakpointAt(index);
      });
      el.addEventListener('contextmenu', (e) => {
        if ((e.target as HTMLElement).closest('[data-toggle]')) {
          return;
        }
        e.preventDefault();
        const index = parseInt(el.dataset.index!, 10);
        this.showRowContextMenu(e, index, openerAt(e));
      });
      // A finger's or a pen's right click: held still on the row, it opens
      // the same menu, with or without a `contextmenu` from the browser (an
      // iPad sends none). The dots stay the visible way in. A movable row is
      // `draggable`, and where a long press also starts a drag the menu has
      // the press: the drag is cancelled (long-press.ts) and "Move into
      // part…" in the menu does its job.
      onLongPress(el, (press) => {
        if ((press.target as Element | null)?.closest('[data-toggle]')) {
          return false;
        }
        this.showRowContextMenu(press, parseInt(el.dataset.index!, 10), openerAt(press));
        // A row with nothing to offer opens nothing: its tap stays a tap.
        return closerOf(() => this.activeDropdown, () => this.closeDropdown());
      });
    });

    this.timelineBody.querySelectorAll<HTMLElement>('[data-toggle]').forEach((el) => {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = el.dataset.toggle!;
        if (this.collapsedIds.has(id)) {
          this.collapsedIds.delete(id);
        } else {
          this.collapsedIds.add(id);
        }
        this.renderTimeline();
      });
    });

    this.timelineBody.querySelectorAll<HTMLElement>('[data-constraints-toggle]').forEach((el) => {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = el.dataset.constraintsToggle!;
        if (this.expandedConstraintIds.has(id)) {
          this.expandedConstraintIds.delete(id);
        } else {
          this.expandedConstraintIds.add(id);
        }
        this.renderTimeline();
      });
    });

    this.timelineBody.querySelectorAll<HTMLElement>('[data-group-toggle]').forEach((el) => {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        const key = el.dataset.groupToggle!;
        if (this.expandedGroupKeys.has(key)) {
          this.expandedGroupKeys.delete(key);
        } else {
          this.expandedGroupKeys.add(key);
        }
        this.renderTimeline();
      });
    });

    // Drag-to-part: any movable row drags — the whole selection when it is
    // part of one, itself alone otherwise. Part rows are the drop targets.
    this.timelineBody.querySelectorAll<HTMLElement>('[data-movable="true"]').forEach((el) => {
      el.addEventListener('dragstart', (e) => {
        const index = parseInt(el.dataset.index!, 10);
        if (!this.selectedIndices.has(index)) {
          // Re-rendering mid-dragstart would detach the source node and kill
          // the drag, so the highlight is painted directly and the full
          // repaint waits for dragend.
          this.selectedIndices.clear();
          this.selectedIndices.add(index);
          this.selectionAnchor = index;
          el.classList.add('bg-primary/15', 'ring-1', 'ring-inset', 'ring-primary/40');
        }
        this.dragIndices = [...this.selectedIndices].sort((a, b) => a - b);
        e.dataTransfer!.effectAllowed = 'move';
        e.dataTransfer!.setData('text/plain', String(this.dragIndices.length));
        if (this.dragIndices.length > 1) {
          const ghost = document.createElement('div');
          ghost.className = 'absolute px-2 py-1 rounded bg-base-100 border border-base-300 text-xs text-base-content shadow-md';
          ghost.style.top = '-1000px';
          ghost.textContent = `${this.dragIndices.length} features`;
          document.body.appendChild(ghost);
          e.dataTransfer!.setDragImage(ghost, 12, 12);
          window.setTimeout(() => ghost.remove(), 0);
        } else {
          e.dataTransfer!.setDragImage(el, 16, 12);
        }
      });
      el.addEventListener('dragend', () => {
        this.dragIndices = null;
        this.renderTimeline();
      });
    });

    this.timelineBody.querySelectorAll<HTMLElement>('[data-drop-part="true"]').forEach((el) => {
      el.addEventListener('dragover', (e) => {
        if (!this.dragIndices) {
          return;
        }
        e.preventDefault();
        e.dataTransfer!.dropEffect = 'move';
        el.classList.add('ring-1', 'ring-inset', 'ring-primary');
      });
      el.addEventListener('dragleave', () => {
        el.classList.remove('ring-1', 'ring-inset', 'ring-primary');
      });
      el.addEventListener('drop', (e) => {
        if (!this.dragIndices) {
          return;
        }
        e.preventDefault();
        el.classList.remove('ring-1', 'ring-inset', 'ring-primary');
        this.completeDrop(parseInt(el.dataset.index!, 10));
      });
    });

    if (this.statements && this.onRowHover) {
      // The rows were built anew: the one the pointer was over is gone, and with it the leave it would have told.
      this.onRowHover(null);
      this.timelineBody.querySelectorAll<HTMLElement>('[data-index]').forEach((el) => {
        const obj = this.sceneObjects[parseInt(el.dataset.index!, 10)];
        if (!obj) {
          return;
        }
        el.addEventListener('mouseenter', () => this.onRowHover?.(obj));
        el.addEventListener('mouseleave', () => this.onRowHover?.(null));
      });
    }

    if (this.showBuildTimings) {
      this.timelineBody.querySelectorAll<HTMLElement>('[data-index]').forEach((el) => {
        const index = parseInt(el.dataset.index!, 10);
        const obj = this.sceneObjects[index];
        if (!obj || !obj.profileCategories || obj.profileCategories.length === 0) {
          return;
        }
        el.addEventListener('mouseenter', () => {
          this.showProfilePopover(el, obj.profileCategories!, obj.buildDurationMs);
        });
        el.addEventListener('mouseleave', () => {
          this.closeProfilePopover();
        });
      });
    }

    this.syncBreakpointBar();
  }

  /** The bar snaps before source statements, including retained unevaluated rows. */
  private syncBreakpointBar(): void {
    if (!this.breakpointBar || !this.breakpointFilePath) return;
    const rows = this.timelineView.rows;
    const stops: BreakpointStop[] = [];
    const seen = new Set<string>();
    const normalize = (path: string | undefined) => path?.replace('virtual:live-render:', '').replaceAll('\\', '/');
    this.breakpointFilePath = normalize(this.breakpointFilePath);
    for (const el of this.timelineBody.querySelectorAll<HTMLElement>('[data-display-index]')) {
      const row = rows[Number(el.dataset.displayIndex)];
      const loc = row.sourceLocation;
      if (!loc || normalize(loc.filePath) !== this.breakpointFilePath || (loc.occurrence ?? 0) > 0) continue;
      const key = `${loc.line}:${loc.column}`;
      if (seen.has(key)) continue;
      seen.add(key);
      stops.push({ before: el, label: `Before ${row.name || row.type || 'feature'}`, source: { line: loc.line, column: loc.column } });
    }
    if (!stops.length && !this.paused) return;
    stops.push({ before: null, label: 'End of history', source: null });
    const currentRow = this.sceneObjects[this.breakpointStop];
    const currentDisplayIndex = currentRow ? rows.indexOf(currentRow) : -1;
    // Unrelated parts can still evaluate after a pause. The render's stop,
    // rather than the last evaluated row, is the authoritative boundary.
    let current = stops.length - 1;
    if (this.paused) {
      const next = stops.findIndex(stop => stop.before && Number(stop.before.dataset.displayIndex) > currentDisplayIndex);
      if (next >= 0) current = next;
    }
    this.breakpointBar.update({
      stops, current, paused: this.paused, revision: this.sceneRevision,
      // A running sketch owns navigation until Finish Sketch. A breakpoint
      // preview may itself expose an open sketch; the bar must remain usable
      // so dragging back and forward cannot strand the user there.
      disabled: this.sketchActive && !this.paused,
    });
    this.markPendingBreakpoints(stops, current);
  }

  /**
   * A dashed line at every `breakpoint();` the document holds besides the
   * one the build is paused on: the stops still pending, where the build
   * pauses next once this one is lifted. Each sits at the gap before the
   * first statement after it in source order (or the end of history), zero
   * height like the bar, so marking them moves no row.
   */
  private markPendingBreakpoints(stops: BreakpointStop[], current: number): void {
    const after = (a: { line: number; column: number }, b: { line: number; column: number }): boolean =>
      a.line > b.line || (a.line === b.line && a.column > b.column);
    const marked = new Set<number>();
    for (const site of this.breakpointSites) {
      let index = stops.length - 1;
      for (let i = 0; i < stops.length - 1; i++) {
        const source = stops[i].source;
        const best = stops[index].source;
        if (source && after(source, site) && (!best || after(best, source))) {
          index = i;
        }
      }
      // The paused stop is the bar's own; a second marker there would say nothing.
      if ((this.paused && index === current) || marked.has(index)) {
        continue;
      }
      marked.add(index);
      const marker = document.createElement('div');
      marker.className = 'timeline-breakpoint-pending';
      marker.dataset.pendingBreakpoint = String(site.line);
      marker.title = `Breakpoint — ${stops[index].label.toLowerCase()}. The build pauses here next.`;
      this.timelineBody.insertBefore(marker, stops[index].before);
    }
  }

  /**
   * Open `row`'s edit dialog as its double-click does. False when the
   * timeline does not list the row or cannot edit it.
   */
  editRow(row: SceneObjectRender): boolean {
    const index = this.sceneObjects.findIndex(listed => listed === row || (row.id != null && listed.id === row.id));
    if (index < 0 || !this.isFeatureEditable?.(this.sceneObjects[index])) {
      return false;
    }
    this.enterBreakpointAt(index);
    return true;
  }

  /**
   * The enter-breakpoint gesture, shared by row double-click and the context
   * menu's "Edit feature": place the breakpoint after the row (unless the
   * feature's edit manages its own pause), jump to the source line, and open
   * the feature's edit dialog when it has one.
   */
  private enterBreakpointAt(index: number): void {
    if (!this.client.editor) {
      return;
    }
    const obj = this.sceneObjects[index];
    if (obj) {
      this.enterScopeOf(obj);
    }
    const pause = obj && this.managesOwnBreakpoint?.(obj) ? undefined : this.pauseAfter(index);
    this.goToSource(obj);
    if (obj) {
      this.onFeatureEdit?.(obj, index, pause);
    }
  }

  /**
   * The edit gesture's pause after the row — acknowledged where the host
   * can (the answer is what the edit dialog waits on), the plain
   * fire-and-forget breakpoint otherwise.
   */
  private pauseAfter(index: number): Promise<PauseAfterResult | null> | undefined {
    const obj = this.sceneObjects[index];
    if (!obj || !obj.sourceLocation || !this.client.editor) {
      return undefined;
    }
    if (this.client.editor.pauseAfter) {
      const liftActive = this.pauseLiftsActive?.(obj) === true;
      return this.client.editor.pauseAfter(obj.sourceLocation, liftActive ? { liftActive } : undefined);
    }
    this.client.editor.addBreakpoint(obj.sourceLocation);
    return undefined;
  }

  /**
   * The pause gestures work "here": pausing a build makes the paused row's
   * scope the user's working scope — the part around a row inside one is
   * activated, the same path as clicking its row, and a top-level row steps
   * out of the active part to the file's top level. Without this the
   * breakpoint render derives sketch-mode entry (and every scope-sensitive
   * service) from the previously active scope — whose build the pause never
   * touches, since the leftover-definitions pass still materializes every
   * part fully — and a paused tip sketch never opens for editing. A part row
   * picks no scope: its statement only declares the part, whose body builds
   * after the pause either way. Skipped while sketching: the only gestures
   * allowed then either stay inside the active scope or open an edit dialog
   * that suspends the active sketch and restores it on exit, which a scope
   * switch would close for good instead.
   */
  private enterScopeOf(obj: SceneObjectRender): void {
    if (this.sketchActive || !this.setActivePart || obj.type === 'part') {
      return;
    }
    if (this.setActivePart(findEnclosingPartRow(obj, this.sceneObjects) ?? null)) {
      this.renderTimeline();
    }
  }

  /**
   * Ids of every container with an errored descendant (own error excluded,
   * any depth). A failing constraint marks its sketch AND the part around
   * it, so a collapsed ancestor still flags the failure — and so does a
   * row the Timeline settings leave unlisted, which is otherwise invisible.
   */
  private erroredAncestorIds(items: SceneObjectRender[]): Set<string> {
    const out = new Set<string>();
    for (const obj of items) {
      if (isHiddenRow(obj) || obj.hasError !== true) {
        continue;
      }
      for (const ancestor of this.ancestorsOf(obj)) {
        if (ancestor.id != null) {
          out.add(ancestor.id);
        }
      }
    }
    return out;
  }

  /**
   * The row for the object at `index` plus, when it is an expanded container
   * above the depth cap, its listed children — constraints and the grouped
   * kinds behind their summary rows, everything else recursing one level
   * deeper.
   * A hide-children container (e.g. a repeat) always shows as a single leaf
   * row; a container at the last rendered depth does too, with no chevron.
   */
  private renderSubtree(ctx: RenderContext, index: number, depth: number): string {
    const { items, rollbackStop, scopedIds, pickedRowId } = ctx;
    const obj = items[index];
    // A host that asked for no nesting treats every container as hide-children.
    const canExpand = this.showChildren && depth < TimelinePanel.MAX_RENDER_DEPTH - 1 && obj.hideChildren !== true;
    const hasChildren = canExpand && obj.id != null && ctx.parentIds.has(obj.id);
    const isCollapsed = obj.id != null && this.collapsedIds.has(obj.id);
    const effectiveError = obj.hasError === true || (obj.id != null && ctx.erroredIds.has(obj.id));
    const liveIndex = this.timelineView.sceneIndex(obj);
    const rollbackIndex = liveIndex >= 0 && (TimelinePanel.rollsBackToLastDescendant(obj) || !this.showChildren)
      ? this.lastDescendantIndex(this.sceneObjects, liveIndex) : liveIndex;

    let html = this.renderTimelineItem(obj, liveIndex, rollbackStop, depth, hasChildren, isCollapsed, effectiveError, rollbackIndex, scopedIds, pickedRowId !== null && obj.id === pickedRowId, index);
    if (!hasChildren || isCollapsed || obj.id == null) {
      return html;
    }

    const childDepth = depth + 1;
    const constraintRows: number[] = [];
    const grouped = new Map<string, number[]>();
    const sceneIndex = SceneIndex.of(items);
    for (const child of sceneIndex.children(obj.id)) {
      if (!this.listsRow(child, obj)) {
        continue;
      }
      const j = sceneIndex.position(child);
      if (isConstraintRow(items[j])) {
        constraintRows.push(j);
        continue;
      }
      const group = groupOf(obj, items[j]);
      if (group) {
        const list = grouped.get(group.key) ?? [];
        list.push(j);
        grouped.set(group.key, list);
        continue;
      }
      html += this.renderSubtree(ctx, j, childDepth);
    }
    if (constraintRows.length > 0) {
      const shown = this.expandedConstraintIds.has(obj.id);
      const anyError = constraintRows.some((j) => items[j].hasError === true);
      html += this.renderConstraintSummaryRow(obj.id, constraintRows.length, shown, anyError, childDepth);
      if (shown) {
        for (const j of constraintRows) {
          html += this.renderSubtree(ctx, j, childDepth);
        }
      }
    }
    for (const kind of GROUP_KINDS) {
      const rows = grouped.get(kind.key);
      if (!rows || rows.length === 0) {
        continue;
      }
      const groupKey = `${obj.id}:${kind.key}`;
      const shown = this.expandedGroupKeys.has(groupKey);
      const anyError = rows.some((j) => items[j].hasError === true);
      html += this.renderGroupSummaryRow(groupKey, kind, rows.length, shown, anyError, childDepth);
      if (shown) {
        for (const j of rows) {
          html += this.renderSubtree(ctx, j, childDepth);
        }
      }
    }
    return html;
  }

  /**
   * Rows whose one-click rollback targets their last descendant instead of
   * themselves: hide-children containers (a repeat stands in for its hidden
   * clones) and sketches — a sketch's geometry lives in its element children,
   * so stopping ON the sketch row would show the sketch with none of its
   * curves. Clicking either previews the scene with the whole feature
   * applied.
   */
  private static rollsBackToLastDescendant(obj: SceneObjectRender): boolean {
    return obj.hideChildren === true || obj.type === 'sketch';
  }

  /**
   * Index of the last descendant of the container at `index` in the flat
   * scene list — the rollback target that shows the scene with the whole
   * feature (e.g. a repeat and all its generated clones) applied.
   */
  private lastDescendantIndex(items: SceneObjectRender[], index: number): number {
    const rootId = items[index].id;
    if (rootId == null) {
      return index;
    }
    const descendantIds = new Set<string>([rootId]);
    let last = index;
    for (let j = index + 1; j < items.length; j++) {
      const parentId = items[j].parentId;
      if (parentId != null && descendantIds.has(parentId)) {
        if (items[j].id != null) {
          descendantIds.add(items[j].id!);
        }
        last = j;
      }
    }
    return last;
  }

  /**
   * The "N constraints" toggle row of a solved sketch. Carries no data-index
   * on purpose: it is not a statement — no rollback, rename or context menu —
   * only the show/hide toggle for the grouped constraint rows below it.
   */
  private renderConstraintSummaryRow(sketchId: string, count: number, shown: boolean, anyError: boolean, depth: number): string {
    const rotation = shown ? 'rotate-90' : '';
    const textClass = anyError ? 'text-error' : 'text-base-content/60';
    const errorDot = anyError
      ? `<span class="text-error shrink-0 [&>svg]:w-2.5 [&>svg]:h-2.5">${ICON_ALERT_DOT}</span>`
      : '';
    return `
      <div class="flex items-center gap-1 px-3 py-1.5 ${PANEL_ROW_COMFORTABLE} ${TimelinePanel.indentClass(depth)} cursor-pointer hover:bg-base-content/[0.06] text-sm ${textClass}" data-constraints-toggle="${sketchId}">
        <span class="flex items-center justify-center w-5 h-5 opacity-50 hover:opacity-100 transition-transform ${rotation}">
          ${ICON_CHEVRON_RIGHT}
        </span>
        ${errorDot}
        <img src="${iconUrl(CONSTRAINT_KIND_ICONS.horizontal)}" ${ICON_IMG_FALLBACK} class="w-4 h-4 object-contain" alt="" />
        <span class="truncate">${count} constraint${count === 1 ? '' : 's'}</span>
      </div>
    `;
  }

  /**
   * The "N connectors" / "N exposed" / "N regions" toggle row of a
   * sub-container. Carries no data-index on purpose: it is not a statement —
   * no rollback, rename or context menu — only the show/hide toggle for the
   * grouped rows below it.
   */
  private renderGroupSummaryRow(groupKey: string, kind: GroupKind, count: number, shown: boolean, anyError: boolean, depth: number): string {
    const rotation = shown ? 'rotate-90' : '';
    const textClass = anyError ? 'text-error' : 'text-base-content/60';
    const errorDot = anyError
      ? `<span class="text-error shrink-0 [&>svg]:w-2.5 [&>svg]:h-2.5">${ICON_ALERT_DOT}</span>`
      : '';
    return `
      <div class="flex items-center gap-1 px-3 py-1.5 ${PANEL_ROW_COMFORTABLE} ${TimelinePanel.indentClass(depth)} cursor-pointer hover:bg-base-content/[0.06] text-sm ${textClass}" data-group-toggle="${groupKey}">
        <span class="flex items-center justify-center w-5 h-5 opacity-50 hover:opacity-100 transition-transform ${rotation}">
          ${ICON_CHEVRON_RIGHT}
        </span>
        ${errorDot}
        <img src="${iconUrl(kind.icon)}" ${ICON_IMG_FALLBACK} class="w-4 h-4 object-contain" alt="" />
        <span class="truncate">${kind.label(count)}</span>
      </div>
    `;
  }

  private renderTimelineItem(obj: SceneObjectRender, index: number, rollbackStop: number, depth: number, hasChildren: boolean, isCollapsed: boolean, effectiveError: boolean, rollbackIndex: number, scopedIds: Set<string> | null, isPicked: boolean, displayIndex: number): string {
    const unevaluated = index < 0;
    // Rows outside a part-scoped rollback's part are fully rendered — they
    // never read as past or current, whatever their flat index.
    const inRollbackScope = !unevaluated && (scopedIds === null || (obj.id != null && scopedIds.has(obj.id)));
    // A row that stands in for hidden descendants (rollbackIndex > index) is
    // current whenever the rollback stop lands anywhere inside its range.
    const isCurrent = !this.statements && inRollbackScope && rollbackStop >= index && rollbackStop <= rollbackIndex;
    const isPast = !this.statements && inRollbackScope && index > rollbackStop;
    // `visible` reports whether a row put shapes on screen. A constraint
    // statement never has any, so it reads as false — dimming it would say
    // "hidden shape" about something that cannot be shown or hidden and
    // grayscale the constraint artwork out of the row it labels. An exposure
    // is likewise a reference, not geometry — dimming it would read as
    // "consumed" about something nothing can consume. A region declaration
    // is a name for a pick, with no shapes of its own, so it stays lit too.
    // An image row has no shapes either; it dims only while its eye hides
    // the picture.
    const isImageRow = obj.type === 'image';
    const isImageHidden = !unevaluated && isImageRow && this.isImageHidden?.(obj) === true;
    // A statement that is only found puts no shape on screen to be hidden.
    const isInvisible = this.statements ? false : isImageRow
      ? isImageHidden
      : (obj.visible === false && !isConstraintRow(obj) && !isRegionRow(obj) && obj.type !== 'exposed')
        || (!unevaluated && isHideableRow(obj) && this.isRowShown?.(obj) === false);
    const isTopLevel = depth === 0;
    const isActivePart = !unevaluated && isTopLevel && obj.type === 'part' && this.isPartRowActive?.(obj) === true;
    const isSelected = this.selectedIndices.has(index);
    const isDraggable = !unevaluated && !this.statements && !this.sketchActive && this.isMovableRow(obj);
    const isDropTarget = !unevaluated && this.onMoveToPart != null && !this.sketchActive && isTopLevel
      && obj.type === 'part' && obj.sourceLocation != null && !TimelinePanel.isPackageRow(obj);
    const name = obj.name || 'Unknown';
    let iconSrc = ObjectIcons.srcFor(obj.uniqueType, obj.type);
    // A part that states sheet metal rules wears the sheet metal colour
    // wherever a part wears the primary blue, and its cube wears it always:
    // the row says what kind of part it is before it is made active.
    const isSheetMetalPart = obj.type === 'part' && this.statesSheetMetalRules(obj);
    const partTone = isSheetMetalPart ? PART_TONE.sheetMetal : PART_TONE.plain;
    if (obj.type === 'part') {
      iconSrc = iconUrl(isSheetMetalPart ? 'box-sheet-metal' : isActivePart ? 'box-blue' : 'box');
    }

    let itemClass = `group ${this.statements ? 'relative ' : ''}flex items-center gap-1 px-3 py-1.5 ${PANEL_ROW_COMFORTABLE} cursor-pointer hover:bg-base-content/[0.06] text-sm`;
    const indent = TimelinePanel.indentClass(depth);
    if (indent) {
      itemClass += ` ${indent}`;
    }

    // Part rows opt out of the "current" navigation highlight: with part
    // clicks toggling activation instead of rolling back, a current-tinted
    // part next to the active one would read as two active parts. Only the
    // active part row is highlighted — tint, blue cube, bold name and dot.
    // Every other part row stays plain with the white cube, the one just
    // stepped out of included: a click on any of them activates it.
    const highlightCurrent = isCurrent && obj.type !== 'part';
    // A viewer pick outranks the navigation tints: the picked row answers
    // "which feature made this face?", so it must read distinctly even when
    // it is also the current or active-part row. Light gray (base-content
    // wash, like the hover state) rather than primary, so it never reads as
    // navigation. Tailwind resolves competing bg- classes by stylesheet
    // order, not class order — a branch, not an append.
    if (isSelected) {
      itemClass += ' bg-primary/15 ring-1 ring-inset ring-primary/40';
    } else if (isPicked) {
      itemClass += ' bg-base-content/10 ring-1 ring-inset ring-base-content/30';
      if (this.pickedFlash) {
        itemClass += ' animate-[timeline-pick-flash_0.9s_ease-out] motion-reduce:animate-none';
      }
    } else if (highlightCurrent) {
      itemClass += ' border-l-2 border-primary bg-primary/10';
    } else if (isActivePart) {
      itemClass += ` ${partTone.tint}`;
    }
    if (effectiveError) {
      itemClass += ' text-error';
    } else if (isActivePart) {
      itemClass += ` ${partTone.text}`;
    } else if (highlightCurrent) {
      itemClass += ' text-primary';
    } else if (unevaluated || isPast || isInvisible) {
      itemClass += ' text-base-content/60';
    } else {
      itemClass += ' text-base-content/80';
    }

    const imgClass = unevaluated || isInvisible ? 'w-4 h-4 object-contain grayscale opacity-60' : 'w-4 h-4 object-contain';
    const errorDot = effectiveError
      ? `<span class="text-error shrink-0 [&>svg]:w-2.5 [&>svg]:h-2.5">${ICON_ALERT_DOT}</span>`
      : '';
    // A statement to find that did not build says why where it is pointed at: there is no build beside it to read.
    const errorTitle = this.statements && obj.hasError === true && obj.errorMessage
      ? ` data-row-error="true" title="${this.escapeAttribute(obj.errorMessage)}"`
      : '';
    const detail = this.statements && !unevaluated ? this.rowDetail?.(obj) : null;
    const detailSpan = detail
      // It gives way before the name does: a value cut short says less than a name cut short hides.
      ? `<span class="min-w-0 shrink-[99] truncate text-xs tabular-nums opacity-60" data-row-detail>${this.escapeHtml(detail)}</span>`
      : '';
    // A non-fatal notice (an unknown material id) — the row built, so it
    // keeps its colour and gets a warning triangle carrying the message.
    const warnings = !unevaluated && obj.id != null ? this.rowWarnings.get(obj.id) : undefined;
    const warningMark = !effectiveError && warnings && warnings.length > 0
      ? `<span class="text-warning shrink-0 [&>svg]:w-3 [&>svg]:h-3" data-warning="${this.escapeHtml(warnings.join('\n'))}" title="${this.escapeHtml(warnings.join('\n'))}">${ICON_ALERT_TRIANGLE}</span>`
      : '';

    let chevron = '';
    if (hasChildren) {
      const rotation = isCollapsed ? '' : 'rotate-90';
      chevron = `<span data-toggle="${obj.id}" class="flex items-center justify-center w-5 h-5 ${PANEL_ROW_FOLD_COMFORTABLE} opacity-50 hover:opacity-100 transition-transform ${rotation}">
        ${ICON_CHEVRON_RIGHT}
      </span>`;
    } else if (!(this.statements && depth >= 2)) {
      chevron = '<span class="w-4"></span>';
    }
    // A statement under its view (a drawing's dimension under the view it
    // measures) holds nothing to fold: it has no place kept for a chevron, and
    // its name has that much more of a narrow column.

    // A consumed sketch, plane or axis (one a feature hid in this world)
    // carries an eye: shown ones wear it always, hidden ones reveal it on
    // hover — the shapes panel's own eye convention. The eye (and the row's
    // dots) fit the row's text line: a button taller than the line
    // would make a row grow when its sketch gets consumed and shrink when
    // a rollback or pause un-consumes it — rows jumping under the pointer
    // on every double-click and exit.
    let eyeBtn = '';
    const beingEdited = this.sketchActive && findActiveSketch(this.sceneObjects)?.id === obj.id;
    if (!unevaluated && isHideableRow(obj) && !beingEdited && this.onToggleRowShown) {
      // A sketch, plane or axis no feature used draws by default, so the
      // shapes panel's convention applies as is: a hidden one wears its
      // crossed eye always, a shown one reveals the eye on hover.
      // The sketch being edited has no eye: sketch mode keeps it on screen.
      const shown = this.isRowShown?.(obj) !== false;
      const eyeIcon = shown ? ICON_EYE : ICON_EYE_OFF;
      const eyeVisibility = shown ? 'opacity-0 group-hover:opacity-100 text-base-content/40' : 'opacity-100 text-base-content/70';
      const eyeTitle = shown ? `Hide the ${obj.type}` : `Show the ${obj.type}`;
      eyeBtn = `<button class="ml-auto btn btn-ghost btn-square btn-xs h-5 min-h-0 ${PANEL_ROW_BTN_COMFORTABLE} ${eyeVisibility} hover:text-base-content/70 shrink-0 [&>svg]:size-4" data-show-eye="${index}" title="${eyeTitle}">${eyeIcon}</button>`;
    } else if (!unevaluated && isShowableConsumedRow(obj) && this.onToggleRowShown) {
      const shown = this.isRowShown?.(obj) === true;
      const eyeIcon = shown ? ICON_EYE : ICON_EYE_OFF;
      const eyeVisibility = shown ? 'opacity-100 text-base-content/70' : 'opacity-0 group-hover:opacity-100 text-base-content/40';
      const eyeTitle = shown ? `Hide the ${obj.type} again` : `Show the ${obj.type} (a feature used it)`;
      eyeBtn = `<button class="ml-auto btn btn-ghost btn-square btn-xs h-5 min-h-0 ${PANEL_ROW_BTN_COMFORTABLE} ${eyeVisibility} hover:text-base-content/70 shrink-0 [&>svg]:size-4" data-show-eye="${index}" title="${eyeTitle}">${eyeIcon}</button>`;
    } else if (!unevaluated && isImageRow && obj.sourceLocation && this.onToggleImageHidden) {
      // An image is shown by default, so the shapes panel's convention
      // applies as is: a hidden one wears its crossed eye always, a shown
      // one reveals the eye on hover.
      const eyeIcon = isImageHidden ? ICON_EYE_OFF : ICON_EYE;
      const eyeVisibility = isImageHidden ? 'opacity-100 text-base-content/70' : 'opacity-0 group-hover:opacity-100 text-base-content/40';
      const eyeTitle = isImageHidden ? 'Show the reference image' : 'Hide the reference image';
      eyeBtn = `<button class="ml-auto btn btn-ghost btn-square btn-xs h-5 min-h-0 ${PANEL_ROW_BTN_COMFORTABLE} ${eyeVisibility} hover:text-base-content/70 shrink-0 [&>svg]:size-4" data-show-eye="${index}" title="${eyeTitle}">${eyeIcon}</button>`;
    }


    // A row carries a dots button opening its action menu (Rename, Edit
    // feature, Remove…) so the menu is reachable without a right-click: a
    // finger has none, and a long press is no substitute where the browser
    // sends no `contextmenu` for it (Safari on an iPad). The rows are the
    // ones a right-click answers with actions: an editor-less host has none
    // to offer, a row without a statement nothing to act on, and a package's
    // row only the note its badge already carries — so no button there.
    // A top-level part wears its dots always, as it did when it was the only
    // row with any; every other row reveals them on hover, so under a mouse
    // a long History stays a list of names. The reveal is the eye's own
    // pair of classes and nothing more: styles.css shows every
    // `group-hover:opacity-100` control outright where the pointer cannot
    // hover or is a finger, unless the control names an opacity of its own
    // for that case — which would take these dots out of that rule.
    let menuBtn = '';
    if (!unevaluated && obj.sourceLocation != null && this.client.editor && !TimelinePanel.isPackageRow(obj)
      && (!this.statements || this.isRowRenamed?.(obj) !== false)) {
      const menuTitle = this.statements ? 'Row actions' : obj.type === 'part' ? 'Part actions' : 'Feature actions';
      const menuVisibility = isTopLevel && obj.type === 'part'
        ? ''
        : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100 ';
      // Beside an eye the dots follow it: a second `ml-auto` would split the
      // row's free space between the two and strand the eye mid-row.
      // A statement's dots lie over the end of its row under a pointer that
      // hovers, where they show on hover alone: hidden, they take nothing of
      // the width a name and its value have. A finger sees them always, in
      // the row's own flow.
      const menuPush = this.statements
        ? 'ml-auto [@media(hover:hover)]:absolute [@media(hover:hover)]:right-2 [@media(hover:hover)]:top-1/2 [@media(hover:hover)]:-translate-y-1/2 [@media(hover:hover)]:bg-base-200 '
        : eyeBtn ? '' : 'ml-auto ';
      menuBtn = `<button class="${menuPush}btn btn-ghost btn-square btn-xs h-5 min-h-0 ${PANEL_ROW_BTN_COMFORTABLE} ${menuVisibility}text-base-content/40 hover:text-base-content/70 shrink-0 [&>svg]:size-4" data-row-menu="${index}" title="${menuTitle}" aria-label="${this.escapeAttribute(`${menuTitle}: ${name}`)}" aria-haspopup="menu">${ICON_DOTS_VERTICAL}</button>`;
    }

    // The eye or the dots, when present, is what pushes the right-aligned
    // cluster over; otherwise the duration (or the status mark) does.
    const pushRight = eyeBtn || menuBtn ? '' : 'ml-auto ';
    const showDuration = this.showBuildTimings && !obj.fromCache && obj.buildDurationMs != null;
    const durationSpan = showDuration
      ? `<span class="${pushRight}shrink-0 text-xs text-base-content/40 tabular-nums">${formatDuration(obj.buildDurationMs!)}</span>`
      : '';

    const statusIconClass = showDuration
      ? 'shrink-0 text-base-content/40 [&>svg]:w-4 [&>svg]:h-4'
      : `${pushRight}shrink-0 text-base-content/40 [&>svg]:w-4 [&>svg]:h-4`;
    // The marks ride along with "Show execution time": a cached row's check
    // explains why it carries no duration, and off the toggle they are noise.
    let statusIcon = '';
    if (unevaluated) {
      statusIcon = `<span class="${statusIconClass}" aria-label="Not evaluated">${ICON_PAUSE}</span>`;
    } else if (this.showStatusMarks && this.showBuildTimings) {
      statusIcon = obj.fromCache
        ? `<span class="${statusIconClass}">${ICON_CIRCLE_CHECK}</span>`
        : `<span class="${statusIconClass}">${ICON_REFRESH}</span>`;
    }

    // A row an installed package made wears the package mark: read-only.
    const packageBadge = obj.package
      ? `<span class="shrink-0 text-base-content/45 [&>svg]:size-3.5" data-package-badge="${this.escapeHtml(obj.package.name)}" title="${this.escapeHtml(TimelinePanel.packageNote(obj.package))}">${ICON_PACKAGE}</span>`
      : '';
    const activeDot = isActivePart
      ? `<span class="ml-0.5 w-1.5 h-1.5 rounded-full ${partTone.dot} shrink-0" title="Active part — new features land inside its body"></span>`
      : '';
    // Beside what it comes to (a statement's value) the name is whole for as long as the row has room for it: the value is cut first.
    const nameClass = isActivePart ? 'truncate font-semibold' : detail ? 'truncate shrink-0 max-w-[calc(100%-1.75rem)]' : 'truncate';
    const rowTarget = unevaluated
      ? `data-history-index="${displayIndex}" data-evaluated="false" tabindex="0" title="Not evaluated. Name and structure are from the last complete evaluation."`
      : `data-index="${index}" data-rollback-index="${rollbackIndex}"`;

    return `
      <div class="${itemClass}" ${rowTarget} data-display-index="${displayIndex}" data-container="${obj.isContainer ?? false}" data-current="${isCurrent}" data-active-part="${isActivePart}"${isSheetMetalPart ? ' data-sheet-metal="true"' : ''} data-picked="${isPicked}"${isDraggable ? ' draggable="true" data-movable="true"' : ''}${isDropTarget ? ' data-drop-part="true"' : ''}${errorTitle}>
        ${chevron}
        ${errorDot}${warningMark}
        <img src="${engineImages.srcOf(iconSrc)}" ${ICON_IMG_FALLBACK} class="${imgClass}" alt="" />
        <span class="${nameClass}"${this.statements && !errorTitle ? ` title="${this.escapeAttribute(name)}"` : ''}>${this.escapeHtml(name)}</span>
        ${detailSpan}${packageBadge}${activeDot}
        ${eyeBtn}${menuBtn}
        ${durationSpan}
        ${statusIcon}
      </div>
    `;
  }

  /** Whether the part row's body holds a `sheetMetal()` statement: a sheet metal part. */
  private statesSheetMetalRules(part: SceneObjectRender): boolean {
    return part.id != null && this.sceneObjects.some(row => row.type === 'sheet-metal-rules' && row.parentId === part.id);
  }

  // ---------------------------------------------------------------------------
  // Build timings
  // ---------------------------------------------------------------------------

  private hasBuildTimings(): boolean {
    return this.sceneObjects.some(
      (o) => !o.parentId && !o.fromCache && o.buildDurationMs != null,
    );
  }

  private updateHistoryTotal(): void {
    if (!this.showBuildTimings) {
      this.historyTotalLabel.classList.add('hidden');
      return;
    }
    let total = 0;
    let hasAny = false;
    for (const obj of this.sceneObjects) {
      if (obj.parentId) {
        continue;
      }
      if (obj.fromCache || obj.buildDurationMs == null) {
        continue;
      }
      total += obj.buildDurationMs;
      hasAny = true;
    }
    if (!hasAny) {
      this.historyTotalLabel.classList.add('hidden');
      return;
    }
    this.historyTotalLabel.textContent = `· ${formatDuration(total)}`;
    this.historyTotalLabel.classList.remove('hidden');
  }

  dispose(): void {
    this.breakpointBar?.dispose();
    this.unsubscribeSettings();
    if (this.activeDropdown) {
      this.activeDropdown.remove();
      this.activeDropdown = null;
    }
    if (this.dropdownCleanup) {
      this.dropdownCleanup();
      this.dropdownCleanup = null;
    }
    this.closeProfilePopover();
    this.panel.remove();
  }

  private applyPanelWidth(): void {
    this.panel.classList.toggle('w-[220px]', !this.showBuildTimings);
    this.panel.classList.toggle('w-[270px]', this.showBuildTimings);
    this.onWidthChange?.();
  }

  /** How wide the column is, px: wider while it shows build timings. */
  get panelWidth(): number {
    return this.showBuildTimings ? TIMINGS_COLUMN_WIDTH : TREE_COLUMN_WIDTH;
  }

  // ---------------------------------------------------------------------------
  // History dropdown
  // ---------------------------------------------------------------------------

  private showHistoryDropdown(anchor: HTMLElement): void {
    this.closeDropdown();

    const dropdown = document.createElement('div');
    dropdown.className = 'absolute z-[200] panel-bg border border-base-content/10 rounded-md shadow-[0_4px_12px_rgba(0,0,0,0.4)]';

    const rect = anchor.getBoundingClientRect();
    const panelRect = this.panel.getBoundingClientRect();
    dropdown.style.top = `${rect.bottom - panelRect.top + 2}px`;
    dropdown.style.right = `${panelRect.right - rect.right}px`;

    const checkIcon = this.showBuildTimings
      ? `<span class="flex items-center justify-center w-4 h-4 shrink-0 text-primary [&>svg]:size-3">${ICON_CHECK}</span>`
      : `<span class="w-4 h-4 shrink-0"></span>`;

    dropdown.innerHTML = `
      <ul class="menu menu-xs p-1 min-w-[180px]">
        <li><button data-action="recompute" class="flex items-center gap-2">
          <span class="flex items-center justify-center w-4 h-4 shrink-0 [&>svg]:size-3.5">${ICON_REFRESH}</span>
          <span>Recompute scene</span>
        </button></li>
        <li><button data-action="toggle-timings" class="flex items-center gap-2">
          ${checkIcon}
          <span>Show execution time</span>
        </button></li>
      </ul>
    `;

    this.panel.appendChild(dropdown);
    this.activeDropdown = dropdown;

    dropdown.querySelector('[data-action="toggle-timings"]')!.addEventListener('click', () => {
      const next = !this.showBuildTimings;
      this.showBuildTimings = next;
      this.applyPanelWidth();
      this.updateHistoryTotal();
      this.client.savePreference('showBuildTimings', next);
      this.closeDropdown();
      this.renderTimeline();
      // Build timings are only recorded for objects that actually rebuild, so
      // enabling the toggle on a fully-cached scene would show nothing. Force a
      // fresh recompute so the times populate immediately.
      if (next && !this.hasBuildTimings()) {
        this.recomputeScene();
      }
    });

    dropdown.querySelector('[data-action="recompute"]')!.addEventListener('click', () => {
      this.closeDropdown();
      this.recomputeScene();
    });

    const onClickOutside = (e: MouseEvent) => {
      if (!dropdown.contains(e.target as Node) && !anchor.contains(e.target as Node)) {
        this.closeDropdown();
      }
    };
    setTimeout(() => document.addEventListener('click', onClickOutside), 0);
    this.dropdownCleanup = () => document.removeEventListener('click', onClickOutside);
  }

  // ---------------------------------------------------------------------------
  // Row context menu
  // ---------------------------------------------------------------------------

  /**
   * Right-click menu on a timeline row: "Rename" swaps the menu for an
   * inline input editing the feature's chained `.name('…')`, "Edit feature"
   * (or "Edit sketch") runs the double-click gesture (breakpoint after the
   * row plus the feature's edit dialog), "Breakpoint here" places the breakpoint after
   * the row without opening a dialog, "Move into part…" lists the parts the
   * row could be dragged into and "Remove" deletes the feature's
   * statement from the code. Rows without a source location get no menu —
   * none of the actions can target them.
   */
  /**
   * Open the row's action menu at `position` (the right-click, the long
   * press, or the row's dots button). `opener` says who asked: a finger's or
   * a pen's menu has taller rows and, opened at the pointer, goes clear of it.
   */
  private showRowContextMenu(
    position: { clientX: number; clientY: number },
    index: number,
    opener: MenuOpener = MOUSE_OPENER,
  ): void {
    this.closeDropdown();
    // Every menu action edits or navigates source — nothing to offer
    // without an editor-backed host.
    if (!this.client.editor) {
      return;
    }
    const obj = this.sceneObjects[index];
    if (!obj || !obj.sourceLocation) {
      return;
    }

    const dropdown = document.createElement('div');
    dropdown.className = 'absolute z-[200] panel-bg border border-base-content/10 rounded-md shadow-[0_4px_12px_rgba(0,0,0,0.4)]';

    const panelRect = this.panel.getBoundingClientRect();
    dropdown.style.left = `${position.clientX - panelRect.left}px`;
    dropdown.style.top = `${position.clientY - panelRect.top}px`;

    if (obj.package) {
      // Every action edits the row's file, which is a package's: the menu
      // only says why there are none.
      this.showPackageRowMenu(dropdown, obj.package, opener);
      return;
    }

    if (this.statements) {
      // A statement to find has one action, where the host lets it be renamed.
      if (this.isRowRenamed?.(obj) === false) {
        return;
      }
      // Remove where the host takes it on (a drawing's rows): it confirms what goes along.
      const removes = this.onRemoveFeature !== undefined;
      const extra = this.statementActions?.(obj) ?? [];
      dropdown.innerHTML = `
        <ul class="menu menu-xs p-1 min-w-[160px]">${extra.map(action => `
          <li><button data-action="own:${this.escapeAttribute(action.id)}" class="flex items-center gap-2">
            <span class="flex items-center justify-center w-4 h-4 shrink-0 [&>svg]:size-3.5">${action.icon}</span>
            <span>${this.escapeHtml(action.label)}</span>
          </button></li>`).join('')}
          <li><button data-action="rename" class="flex items-center gap-2">
            <span class="flex items-center justify-center w-4 h-4 shrink-0 [&>svg]:size-3.5">${ICON_PENCIL}</span>
            <span>Rename</span>
          </button></li>${removes ? `
          <li class="border-t border-base-content/10 mt-1 pt-1"><button data-action="remove" class="flex items-center gap-2 text-error">
            <span class="flex items-center justify-center w-4 h-4 shrink-0 [&>svg]:size-3.5">${ICON_TRASH}</span>
            <span>Remove</span>
          </button></li>` : ''}
        </ul>
      `;
      this.panel.appendChild(dropdown);
      this.activeDropdown = dropdown;
      this.keepDropdownInView(dropdown);
      settleTouchMenu(dropdown, opener);
      dropdown.querySelector('[data-action="rename"]')!.addEventListener('click', (e) => {
        e.stopPropagation();
        this.showRenameInput(dropdown, obj);
      });
      dropdown.querySelector('[data-action="remove"]')?.addEventListener('click', () => {
        this.closeDropdown();
        this.onRemoveFeature?.(obj);
      });
      for (const button of dropdown.querySelectorAll('[data-action^="own:"]')) {
        const action = extra.find(candidate => `own:${candidate.id}` === button.getAttribute('data-action'));
        button.addEventListener('click', () => {
          this.closeDropdown();
          action?.run();
        });
      }
      this.closeDropdownOnOutsideClick(dropdown);
      return;
    }

    // The edit action mirrors double-click: rows with an edit dialog offer
    // it, and those work even while sketching — the dialog suspends the
    // sketch UI itself and restores it on exit. A sketch row offers it too
    // (the gesture pauses the build after the sketch and opens it, taking a
    // `.close()` chain off first), but only outside sketch mode: editing one
    // sketch from inside another would replace the active one, not suspend it.
    const sketchRow = obj.type === 'sketch' && !this.sketchActive;
    const editItem = !(sketchRow || this.isFeatureEditable?.(obj) === true) ? '' : `
        <li><button data-action="edit" class="flex items-center gap-2">
          <span class="flex items-center justify-center w-4 h-4 shrink-0 [&>svg]:size-3.5">${ICON_ADJUSTMENTS}</span>
          <span>${sketchRow ? 'Edit sketch' : 'Edit feature'}</span>
        </button></li>`;
    // The breakpoint action is timeline navigation — absent while sketching,
    // except on the active sketch's own children: a breakpoint there replays
    // the sketch up to that shape without leaving sketch mode.
    const activeSketchChild = this.sketchActive && obj.parentId != null
      && findActiveSketch(this.sceneObjects)?.id === obj.parentId;
    const breakpointItem = this.sketchActive && !activeSketchChild ? '' : `
        <li><button data-action="rollback" class="flex items-center gap-2">
          <span class="flex items-center justify-center w-4 h-4 shrink-0 [&>svg]:size-3.5">${ICON_PAUSE}</span>
          <span>Breakpoint here</span>
        </button></li>`;
    // A declared connector copies from its own menu — the Copy dialog opens
    // with it already in the targets. A copy of one is never copied again,
    // and one a copy() already copies is edited on that copy's row.
    const copyConnectorItem = !this.onCopyConnector || this.sketchActive || obj.type !== 'connector'
      || SceneIndex.isConnectorCopy(obj) || SceneIndex.of(this.sceneObjects).copyStatementOf(obj.id)
      ? '' : `
        <li><button data-action="copy-connector" class="flex items-center gap-2">
          <span class="flex items-center justify-center w-4 h-4 shrink-0 [&>svg]:size-3.5">${ICON_COPY}</span>
          <span>Copy…</span>
        </button></li>`;
    const tangencyAction = this.distanceTangencyAction(obj);
    const tangencyItem = !tangencyAction ? '' : `
        <li><button data-action="tangency" class="flex items-center gap-2">
          <span class="flex items-center justify-center w-4 h-4 shrink-0 [&>svg]:size-3.5">${ICON_REFRESH}</span>
          <span>${tangencyAction.label}</span>
        </button></li>`;
    // A dimension somebody dragged keeps its place until told otherwise:
    // this hands its value back to the automatic layout.
    const resetLabel = this.hasPlacedLabel(obj);
    const resetLabelItem = !resetLabel ? '' : `
        <li><button data-action="reset-label" class="flex items-center gap-2">
          <span class="flex items-center justify-center w-4 h-4 shrink-0 [&>svg]:size-3.5">${ICON_REFRESH}</span>
          <span>Reset label position</span>
        </button></li>`;
    // A part's material is set here and nowhere else: the Shape Properties
    // panel only reads it, and an assembly instance shows its part's.
    const materialItem = obj.type !== 'part' ? '' : `
        <li><button data-action="set-material" class="flex items-center gap-2">
          <span class="flex items-center justify-center w-4 h-4 shrink-0 [&>svg]:size-3.5">${ICON_SCALE}</span>
          <span>Set material…</span>
        </button></li>`;
    // The look beside the substance: a part's appearance is a chain on the
    // same statement, picked from the same menu.
    const appearanceItem = obj.type !== 'part' ? '' : `
        <li><button data-action="set-appearance" class="flex items-center gap-2">
          <span class="flex items-center justify-center w-4 h-4 shrink-0 [&>svg]:size-3.5">${ICON_PALETTE}</span>
          <span>Set appearance…</span>
        </button></li>`;
    // Dragging a row onto a part row, without the drag: an HTML5 drag does
    // not start under a finger in every browser, and where a long press
    // does start one it is the same press that opens this menu. Offered on
    // the rows that drag, and only while a part row would take the drop.
    const moveIndices = this.moveIndicesFor(index);
    const moveTargets = moveIndices ? this.moveTargetsFor(moveIndices) : [];
    const moveItem = !moveIndices || moveTargets.length === 0 ? '' : `
        <li><button data-action="move-to-part" class="flex items-center gap-2">
          <span class="flex items-center justify-center w-4 h-4 shrink-0 [&>svg]:size-3.5">${ICON_CUBE}</span>
          <span>${moveIndices.length > 1 ? `Move ${moveIndices.length} features into part…` : 'Move into part…'}</span>
        </button></li>`;
    dropdown.innerHTML = `
      <ul class="menu menu-xs p-1 min-w-[160px]">
        <li><button data-action="rename" class="flex items-center gap-2">
          <span class="flex items-center justify-center w-4 h-4 shrink-0 [&>svg]:size-3.5">${ICON_PENCIL}</span>
          <span>Rename</span>
        </button></li>${editItem}${materialItem}${appearanceItem}${copyConnectorItem}${tangencyItem}${resetLabelItem}${moveItem}${breakpointItem}
        <li><button data-action="remove" class="flex items-center gap-2 text-error">
          <span class="flex items-center justify-center w-4 h-4 shrink-0 [&>svg]:size-3.5">${ICON_TRASH}</span>
          <span>Remove</span>
        </button></li>
      </ul>
    `;

    this.panel.appendChild(dropdown);
    this.activeDropdown = dropdown;
    this.keepDropdownInView(dropdown);
    settleTouchMenu(dropdown, opener);

    dropdown.querySelector('[data-action="rename"]')!.addEventListener('click', (e) => {
      // Swapping to the input detaches the clicked button; without this the
      // bubbling click reaches the click-outside handler with a target no
      // longer inside the dropdown and instantly closes the menu.
      e.stopPropagation();
      this.showRenameInput(dropdown, obj);
    });

    dropdown.querySelector('[data-action="move-to-part"]')?.addEventListener('click', (e) => {
      // The list replaces the menu's rows, as the rename input does.
      e.stopPropagation();
      this.showMoveTargets(dropdown, moveIndices!, moveTargets);
    });

    dropdown.querySelector('[data-action="edit"]')?.addEventListener('click', () => {
      this.closeDropdown();
      this.enterBreakpointAt(index);
    });

    dropdown.querySelector('[data-action="copy-connector"]')?.addEventListener('click', () => {
      this.closeDropdown();
      this.onCopyConnector?.(obj);
    });

    dropdown.querySelector<HTMLButtonElement>('[data-action="set-material"]')?.addEventListener('click', () => {
      this.closeDropdown();
      this.onSetMaterial?.(obj);
    });

    dropdown.querySelector<HTMLButtonElement>('[data-action="set-appearance"]')?.addEventListener('click', () => {
      this.closeDropdown();
      this.onSetAppearance?.(obj);
    });

    dropdown.querySelector('[data-action="rollback"]')?.addEventListener('click', () => {
      this.closeDropdown();
      // Same scope rule as the edit gesture: the pause makes this row's scope
      // the working scope, so a paused tip sketch actually enters sketch mode.
      this.enterScopeOf(obj);
      this.addBreakpointAfter(index);
      this.goToSource(obj);
    });

    dropdown.querySelector('[data-action="tangency"]')?.addEventListener('click', () => {
      this.closeDropdown();
      void setDistanceTangency({
        line: obj.sourceLocation!.line,
        filePath: obj.sourceLocation!.filePath,
        tangency: tangencyAction!.tangency,
      });
    });

    dropdown.querySelector('[data-action="reset-label"]')?.addEventListener('click', () => {
      this.closeDropdown();
      void setDimensionLabel({
        line: obj.sourceLocation!.line,
        filePath: obj.sourceLocation!.filePath,
        position: null,
      });
    });

    dropdown.querySelector('[data-action="remove"]')!.addEventListener('click', () => {
      this.closeDropdown();
      if (this.onRemoveFeature) {
        this.onRemoveFeature(obj);
      } else {
        this.client.editor?.removeFeature(obj.sourceLocation!);
      }
    });

    this.closeDropdownOnOutsideClick(dropdown);
  }

  /** A click or a right-click outside the row menu closes it. */
  private closeDropdownOnOutsideClick(dropdown: HTMLDivElement): void {
    const onClickOutside = (ev: MouseEvent) => {
      if (!dropdown.contains(ev.target as Node)) {
        this.closeDropdown();
      }
    };
    setTimeout(() => {
      document.addEventListener('click', onClickOutside);
      document.addEventListener('contextmenu', onClickOutside);
    }, 0);
    this.dropdownCleanup = () => {
      document.removeEventListener('click', onClickOutside);
      document.removeEventListener('contextmenu', onClickOutside);
    };
  }

  /**
   * Swap the row context menu's content for the parts the rows at `indices`
   * can move into — the second step of "Move into part…", as the rename
   * input is Rename's. A list in the menu's place instead of a submenu
   * beside it: a submenu opens on hover, which a finger does not have, and
   * would hang off a panel with the scene on its other side. Picking a part
   * ends where dropping the rows on its row ends.
   */
  private showMoveTargets(dropdown: HTMLDivElement, indices: number[], targets: number[]): void {
    const rows = targets.map((partIndex) => {
      const part = this.sceneObjects[partIndex];
      const icon = iconUrl(this.statesSheetMetalRules(part) ? 'box-sheet-metal' : 'box');
      return `
        <li><button data-move-target="${partIndex}" class="flex items-center gap-2">
          <img src="${engineImages.srcOf(icon)}" ${ICON_IMG_FALLBACK} class="w-4 h-4 shrink-0 object-contain" alt="" />
          <span class="truncate">${this.escapeHtml(part.name || 'Unknown')}</span>
        </button></li>`;
    }).join('');
    // `flex-nowrap`: a daisyUI menu wraps its rows, and under a height cap a
    // long list would wrap into a second column instead of scrolling.
    dropdown.innerHTML = `
      <ul data-ref="move-targets" class="menu menu-xs flex-nowrap p-1 min-w-[160px] max-w-[240px] max-h-[240px] overflow-y-auto">
        <li class="${MENU_HEADER_CLASS}">${indices.length > 1 ? `Move ${indices.length} features into` : 'Move into'}</li>${rows}
      </ul>
    `;
    this.keepDropdownInView(dropdown);

    dropdown.querySelectorAll<HTMLElement>('[data-move-target]').forEach((el) => {
      el.addEventListener('click', () => {
        this.closeDropdown();
        this.moveIntoPart(indices, parseInt(el.dataset.moveTarget!, 10));
      });
    });
  }

  /**
   * Pull a row menu that would run past the window's bottom or right edge
   * back inside it. A row's dots are the only way to its menu under a
   * finger, and the newest features — the rows worked on — are the last
   * ones in the list: a menu cut off there would keep Remove out of reach.
   */
  private keepDropdownInView(dropdown: HTMLDivElement): void {
    const margin = 8;
    const rect = dropdown.getBoundingClientRect();
    const overflowX = rect.right - (window.innerWidth - margin);
    if (overflowX > 0) {
      dropdown.style.left = `${Math.max(0, dropdown.offsetLeft - overflowX)}px`;
    }
    const overflowY = rect.bottom - (window.innerHeight - margin);
    if (overflowY > 0) {
      dropdown.style.top = `${Math.max(0, dropdown.offsetTop - overflowY)}px`;
    }
  }

  /** The read-only row's menu: one line naming the package, no actions. */
  private showPackageRowMenu(dropdown: HTMLDivElement, pkg: { name: string; version: string }, opener: MenuOpener): void {
    dropdown.innerHTML = `
      <div data-ref="package-row-note" class="flex items-start gap-2 px-3 py-2 max-w-[240px] text-xs text-base-content/70 leading-snug">
        <span class="shrink-0 mt-0.5 [&>svg]:size-3.5">${ICON_PACKAGE}</span>
        <span>${this.escapeHtml(TimelinePanel.packageNote(pkg))}</span>
      </div>
    `;
    this.panel.appendChild(dropdown);
    this.activeDropdown = dropdown;
    // The note is read past the finger that asked for it.
    settleTouchMenu(dropdown, opener);
    const onClickOutside = (ev: MouseEvent) => {
      if (!dropdown.contains(ev.target as Node)) {
        this.closeDropdown();
      }
    };
    setTimeout(() => {
      document.addEventListener('click', onClickOutside);
      document.addEventListener('contextmenu', onClickOutside);
    }, 0);
    this.dropdownCleanup = () => {
      document.removeEventListener('click', onClickOutside);
      document.removeEventListener('contextmenu', onClickOutside);
    };
  }

  /** A row an installed package made (`row.package`, stamped by the engine): read-only, like every package file (K8). */
  static isPackageRow(obj: SceneObjectRender | undefined): boolean {
    return obj?.package != null;
  }

  /** "From @acme/gears 1.2.0. Packages are read-only: …" — the badge's tooltip and the row menu's line. */
  static packageNote(pkg: { name: string; version: string }): string {
    return `From ${pkg.name} ${pkg.version}. Installed packages are read-only, so this row can't be edited, renamed or removed.`;
  }

  /**
   * Whether the row is a dimension whose statement placed its value
   * (`.labelAt()`, written by dragging it in the sketcher) — the rows that
   * offer "Reset label position".
   */
  private hasPlacedLabel(obj: SceneObjectRender): boolean {
    return obj.uniqueType?.startsWith('constraint-') === true
      && Array.isArray(obj.object?.label)
      && !!obj.sourceLocation;
  }

  /**
   * The tangency rewrite a distance-constraint row offers ("Use min/max
   * tangent" — flip which side of the circle/arc the dimension measures
   * to), or null when the row isn't a distance against a circle/arc.
   */
  private distanceTangencyAction(
    obj: SceneObjectRender,
  ): { label: string; tangency: 'min' | 'max' } | null {
    if (obj.uniqueType !== 'constraint-distance' || !obj.sourceLocation) {
      return null;
    }
    const spec = obj.object?.spec;
    if (!spec || spec.axis !== undefined) {
      return null;
    }
    // Tangency needs a circle/arc ENTITY reference (a ref without a point
    // role, resolving to a sibling solved-circle/arc row).
    const hasRound = [spec.a, spec.b].some((ref: { entity: number; point?: string } | undefined) =>
      ref && ref.point === undefined && this.sceneObjects.some(o =>
        o.parentId === obj.parentId
        && (o.uniqueType === 'solved-circle' || o.uniqueType === 'solved-arc')
        && o.object?.entityId === ref.entity));
    if (!hasRound) {
      return null;
    }
    return spec.tangency === 'max'
      ? { label: 'Use min tangent', tangency: 'min' }
      : { label: 'Use max tangent', tangency: 'max' };
  }

  /**
   * Swap the row context menu's content for an inline rename input. The
   * input starts on the row's current name — the custom `.name('…')` or the
   * default `<Type> <n>` label the lib assigned — selected, so typing
   * replaces it. Enter commits a changed, non-empty name: a feature's chained
   * `.name('…')` is written or edited in place; a part is renamed in its
   * `part('…', …)` statement instead, and its variable with it. An empty
   * value or the unchanged name just closes: nothing is sent, the name stays
   * (clearing a name is a code edit, not a rename). Names are unique per
   * file: a name another row already holds keeps the input open with the
   * clash under it and sends nothing — the server refuses the same clash
   * with a toast when the panel's list is stale. Escape or the menu's
   * click-outside handler dismisses without committing.
   */
  private showRenameInput(dropdown: HTMLDivElement, obj: SceneObjectRender): void {
    const currentName = obj.name ?? '';

    dropdown.innerHTML = `
      <div class="p-1.5 w-[180px]">
        <input data-ref="rename-input" type="text" spellcheck="false"
          class="input input-xs input-bordered w-full bg-transparent"
          placeholder="${this.escapeHtml(currentName)}" />
        <div data-ref="rename-error" class="hidden mt-1 text-xs text-error leading-tight"></div>
      </div>
    `;

    const input = dropdown.querySelector<HTMLInputElement>('[data-ref="rename-input"]')!;
    const error = dropdown.querySelector<HTMLElement>('[data-ref="rename-error"]')!;
    input.value = currentName;
    input.focus();
    input.select();

    input.addEventListener('input', () => {
      input.classList.remove('input-error');
      error.classList.add('hidden');
    });

    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        const next = input.value.trim();
        if (!next || next === currentName) {
          this.closeDropdown();
          return;
        }
        const clash = this.findNameClash(next, obj);
        if (clash) {
          input.classList.add('input-error');
          error.textContent = `'${next}' is already used by ${clash.name ?? 'another row'}`;
          error.classList.remove('hidden');
          return;
        }
        const sent = obj.type === 'part'
          ? this.client.editor?.renamePart(obj.sourceLocation!, next)
          : this.client.editor?.renameFeature(obj.sourceLocation!, next);
        void Promise.resolve(sent).then((answer) => {
          if (answer) {
            this.onRenameAnswer?.(answer);
          }
        });
        this.closeDropdown();
      } else if (e.key === 'Escape') {
        this.closeDropdown();
      }
    });
  }

  /**
   * The row in the same file that already carries `name` — a custom
   * `.name('…')` or a part's name — other than the row being renamed. Default
   * `<Type> <n>` labels never clash: the lib renumbers them past a custom
   * name. Undefined when the name is free as far as this render knows.
   */
  private findNameClash(name: string, obj: SceneObjectRender): SceneObjectRender | undefined {
    const file = obj.sourceLocation?.filePath;
    return this.sceneObjects.find((row) => {
      if (row === obj || row.name !== name) {
        return false;
      }
      if (!row.hasCustomName && row.type !== 'part') {
        return false;
      }
      const rowFile = row.sourceLocation?.filePath;
      return file == null || rowFile == null || rowFile === file;
    });
  }

  private closeDropdown(): void {
    if (this.activeDropdown) {
      this.activeDropdown.remove();
      this.activeDropdown = null;
    }
    if (this.dropdownCleanup) {
      this.dropdownCleanup();
      this.dropdownCleanup = null;
    }
  }

  // ---------------------------------------------------------------------------
  // Profile popover
  // ---------------------------------------------------------------------------

  private showProfilePopover(
    anchor: HTMLElement,
    categories: { category: string; durationMs: number }[],
    totalBuildMs?: number,
  ): void {
    this.closeProfilePopover();

    const popover = document.createElement('div');
    popover.className = 'absolute z-[201] panel-bg border border-base-content/10 rounded-md shadow-[0_4px_12px_rgba(0,0,0,0.4)] p-3 min-w-[200px] max-w-[280px]';

    const rect = anchor.getBoundingClientRect();
    const panelRect = this.panel.getBoundingClientRect();
    popover.style.left = `${rect.right - panelRect.left + 8}px`;
    popover.style.top = `${Math.max(0, rect.top - panelRect.top - 4)}px`;

    const profiledTotal = categories.reduce((sum, c) => sum + c.durationMs, 0);
    const displayRows: { category: string; durationMs: number; isOther?: boolean }[] = categories.map(c => ({ ...c }));
    if (totalBuildMs !== undefined && totalBuildMs - profiledTotal > 0.5) {
      displayRows.push({
        category: 'Other',
        durationMs: Math.round((totalBuildMs - profiledTotal) * 10) / 10,
        isOther: true,
      });
    }
    const maxDuration = Math.max(...displayRows.map(c => c.durationMs), 0.1);

    let rowsHtml = '';
    for (const cat of displayRows) {
      const pct = maxDuration > 0 ? (cat.durationMs / maxDuration) * 100 : 0;
      const barColor = cat.isOther
        ? 'bg-base-content/25'
        : pct > 60 ? 'bg-warning/60' : 'bg-primary/40';
      rowsHtml += `
        <div class="mb-1.5">
          <div class="flex justify-between text-xs mb-0.5">
            <span class="text-base-content/80 truncate mr-2">${this.escapeHtml(cat.category)}</span>
            <span class="text-base-content/50 tabular-nums shrink-0">${formatDuration(cat.durationMs)}</span>
          </div>
          <div class="h-1 rounded-full bg-base-content/10 overflow-hidden">
            <div class="h-full rounded-full ${barColor}" style="width:${pct}%"></div>
          </div>
        </div>
      `;
    }

    const footerHtml = totalBuildMs !== undefined
      ? `<div class="flex justify-between text-xs text-base-content/40 mt-1 pt-1 border-t border-base-content/10">
           <span>Total</span>
           <span class="tabular-nums">${formatDuration(totalBuildMs)}</span>
         </div>`
      : '';

    popover.innerHTML = `
      <div class="text-xs font-medium text-base-content/60 mb-2">Build Time Breakdown</div>
      ${rowsHtml}
      ${footerHtml}
    `;

    this.panel.appendChild(popover);
    this.hoverPopover = popover;
  }

  private closeProfilePopover(): void {
    if (this.hoverPopover) {
      this.hoverPopover.remove();
      this.hoverPopover = null;
    }
  }

  // ---------------------------------------------------------------------------
  // Actions
  // ---------------------------------------------------------------------------

  private recomputeScene(): void {
    this.client.recompute();
  }

  private rollbackTo(index: number): void {
    // One-click preview: scope the rollback to the clicked row's enclosing
    // part — the rest of the scene keeps its full render. Rows outside any
    // part (and hosts that predate the scope) fall back to the global
    // prefix server-side.
    this.client.rollback(index, 'part');
  }

  private addBreakpointAfter(index: number): void {
    const obj = this.sceneObjects[index];
    if (!obj || !obj.sourceLocation) {
      return;
    }
    this.client.editor?.addBreakpoint(obj.sourceLocation);
  }

  /**
   * Follow a row into the code — passively. Every timeline gesture is about
   * the scene (roll back to here, activate this part, pause and edit this
   * feature), and none of them is a "show me the code" request, so none of
   * them pops a hidden editor open: the caret follows only in a pane that is
   * already visible. Opening the editor stays the user's own gesture.
   */
  private goToSource(obj: SceneObjectRender | undefined): void {
    // A package's file is read-only and, in the library, outside the
    // project: no editor follows a row into it.
    if (!obj || !obj.sourceLocation || TimelinePanel.isPackageRow(obj)) {
      return;
    }
    this.client.editor?.gotoSource(obj.sourceLocation, { revealEditor: false });
  }

  // ---------------------------------------------------------------------------
  // Drag-to-part selection
  // ---------------------------------------------------------------------------

  /**
   * Rows that can join the drag-to-part selection: top-level feature
   * statements. Parts themselves (nesting is refused), children (they
   * already live in a scope) and rows with no statement stay out.
   */
  private isMovableRow(obj: SceneObjectRender | undefined): obj is SceneObjectRender {
    return this.onMoveToPart != null
      && obj != null
      && obj.parentId == null
      && obj.type !== 'part'
      && obj.sourceLocation != null
      && !TimelinePanel.isPackageRow(obj)
      && !isHiddenRow(obj);
  }

  /** Flat indices of every selectable row, in timeline order. */
  private movableIndices(): number[] {
    const out: number[] = [];
    for (let i = 0; i < this.sceneObjects.length; i++) {
      if (this.isMovableRow(this.sceneObjects[i])) {
        out.push(i);
      }
    }
    return out;
  }

  /** The modifier-click selection gesture; false leaves the click to its default. */
  private handleSelectionClick(index: number, e: MouseEvent): boolean {
    const obj = this.sceneObjects[index];
    if (this.sketchActive || !this.isMovableRow(obj)) {
      return false;
    }
    if (e.shiftKey && this.selectionAnchor !== null) {
      const rows = this.movableIndices();
      const from = rows.indexOf(this.selectionAnchor);
      const to = rows.indexOf(index);
      if (from !== -1 && to !== -1) {
        this.selectedIndices.clear();
        for (const i of rows.slice(Math.min(from, to), Math.max(from, to) + 1)) {
          this.selectedIndices.add(i);
        }
      }
    } else if (this.selectedIndices.has(index)) {
      this.selectedIndices.delete(index);
      if (this.selectedIndices.size === 0) {
        this.selectionAnchor = null;
      }
    } else {
      this.selectedIndices.add(index);
      this.selectionAnchor = index;
    }
    this.renderTimeline();
    return true;
  }

  private clearSelection(): void {
    if (this.selectedIndices.size === 0) {
      return;
    }
    this.selectedIndices.clear();
    this.selectionAnchor = null;
    this.renderTimeline();
  }

  /**
   * The rows the menu's "Move into part…" moves from the row at `index`:
   * what dragging that row would carry — the whole selection when the row
   * is part of it, the row alone otherwise — or null on a row that does not
   * drag at all.
   */
  private moveIndicesFor(index: number): number[] | null {
    if (this.sketchActive || !this.isMovableRow(this.sceneObjects[index])) {
      return null;
    }
    return this.selectedIndices.has(index) ? [...this.selectedIndices].sort((a, b) => a - b) : [index];
  }

  /**
   * Flat indices of the part rows the rows at `indices` can move into, in
   * timeline order: the rows that take a drop right now — read off the
   * rendered rows, so the menu can never list a part the drag would not
   * land on — less those the drop itself would turn down.
   */
  private moveTargetsFor(indices: number[]): number[] {
    const out: number[] = [];
    for (const el of this.timelineBody.querySelectorAll<HTMLElement>('[data-drop-part="true"]')) {
      const partIndex = parseInt(el.dataset.index!, 10);
      const part = this.sceneObjects[partIndex];
      if (part && this.linesMovingInto(indices, part).length > 0) {
        out.push(partIndex);
      }
    }
    return out;
  }

  /** The selected rows landed on a part row — hand the move to the host. */
  private completeDrop(partIndex: number): void {
    const indices = this.dragIndices;
    this.dragIndices = null;
    if (indices) {
      this.moveIntoPart(indices, partIndex);
    }
  }

  /**
   * Hand the move of the rows at `indices` into the part at `partIndex` to
   * the host — where a drop on the part row and the menu's "Move into
   * part…" both end.
   */
  private moveIntoPart(indices: number[], partIndex: number): void {
    const part = this.sceneObjects[partIndex];
    if (!part || part.type !== 'part' || !part.sourceLocation || !this.onMoveToPart) {
      return;
    }
    const lines = this.linesMovingInto(indices, part);
    if (lines.length === 0) {
      return;
    }
    this.onMoveToPart(part.sourceLocation.filePath, lines, part.sourceLocation);
  }

  /** The 1-based source lines (deduped, ascending) of the rows at `indices` that can move into `part`. */
  private linesMovingInto(indices: number[], part: SceneObjectRender): number[] {
    const lines = new Set<number>();
    for (const i of indices) {
      const obj = this.sceneObjects[i];
      // Rows rendered from another file can't move into this one.
      if (obj?.sourceLocation && part.sourceLocation && obj.sourceLocation.filePath === part.sourceLocation.filePath) {
        lines.add(obj.sourceLocation.line);
      }
    }
    return [...lines].sort((a, b) => a - b);
  }

  private escapeHtml(text: string): string {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }

  /** {@link escapeHtml} for text inside a double-quoted attribute: a name may hold a quote. */
  private escapeAttribute(text: string): string {
    return this.escapeHtml(text).replace(/"/g, '&quot;');
  }

}
