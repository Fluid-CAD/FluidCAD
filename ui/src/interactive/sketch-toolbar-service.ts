import { SketchToolbar } from '../ui/sketch-toolbar';
import { SketchTool, ToolId } from './sketch-tool';
import type { ProjectionOp } from '../api';
import { LineTool } from './tools/line-tool';
import { CircleTool } from './tools/circle-tool';
import { EllipseTool } from './tools/ellipse-tool';
import { EllipticalArcTool } from './tools/elliptical-arc-tool';
import { CenterArcTool } from './tools/center-arc-tool';
import { ThreePointArcTool } from './tools/three-point-arc-tool';
import { RectTool } from './tools/rect-tool';
import { RoundedRectTool } from './tools/rounded-rect-tool';
import { SlotTool } from './tools/slot-tool';
import { PolylineTool } from './tools/polyline';
import { BezierTool } from './tools/bezier-tool';
import { SplineTool } from './tools/spline-tool';
import { PolygonTool } from './tools/polygon-tool';
import { TextTool } from './tools/text-tool';
import { ReferenceImageTool } from './tools/reference-image-tool';
import { DrawingImportTool, DXF_IMPORT, SVG_IMPORT } from './tools/drawing-import-tool';
import { ReferenceImageController } from '../scene/reference-image-controller';
import { SolvedDragHandler } from './drag-move-handler/solved-drag-handler';
import { DimensionLabelDragHandler } from './drag-move-handler/dimension-label-drag-handler';
import { SketchHoverSelectHandler, sketchClickPolicy } from './sketch-hover-select-handler';
import { SnapManager } from '../snapping/snap-manager';
import { SnapController } from '../snapping/snap-controller';
import {
  insertGeometry, insertSolvedGeometry, filletSketchCorners, addGuide, removeGuide, getScopeVariables, gotoSource,
  FeatureEditTarget, NewVariable, ParsedFeatureStatement,
} from '../api';
import { buildSettleWriteBack } from '../sketch-solver-client/write-back';
import type { SolvedEmissionRequest, SolvedEmitResult, SolvedToolContext } from './tools/solved-emission';
import type { SketchFilletRequest } from './tools/fillet-plan';
import { pendingEmissionOf, pruneRedundantInferred, type PendingEmission } from './tools/emission-redundancy';
import { findActiveSketch } from '../helpers/scene-utils';
import { SceneObjectRender, PlaneData, SourceLocation } from '../types';
import { Viewer } from '../viewer';
import { ProjectionPickService } from './projection-pick-service';
import {
  SketchOpDialog, SketchOpScope, SketchOpService, SketchOpSelection, SketchPickDescription, SolvedOpRail,
  SolvedPickRail,
} from './sketch-op-service';
import { ParsedSketchCopy, SketchCopyService } from './sketch-copy-service';
import { SketchMirrorService } from './sketch-mirror-service';
import { SketchSplitService } from './sketch-split-service';
import { SketchTrimService } from './sketch-trim-service';
import { SketchDeleteService } from './sketch-delete-service';
import type { SketchClickOpRail, SketchClickOpService } from './sketch-click-op-service';
import { SPLIT_SNAP_PX } from './tools/split-plan';
import { pixelToSketchThreshold } from './sketch-plane-utils';
import { FeatureGhostOverlay } from './create-feature/feature-ghost';
import { VariableInfo } from '../ui/expression-input';
import { ShortcutManager } from '../ui/shortcut-manager';
import { Navbar } from '../ui/navbar';
import { SketchDofStatus } from '../ui/sketch-dof-status';
import {
  buildSolvedSketchModel, computeSketchDofState, isSolvedSketch,
} from '../sketch-solver-client';
import { SolvedDimensionEditor } from './solved-dimension-editor';
import { SolvedConstraintToolbarService } from './solved-constraint-toolbar';
import { TouchChips } from './touch-chips';
import { NormalViewButton } from '../ui/settings-panel';
import { viewerSettings } from '../scene/viewer-settings';
import type { SolvedConstraintView } from '../sketch-solver-client/model';

/**
 * Where the sketch's own chips sit: centered on the scene, one row above the
 * readout pill (the Move tool's chips use the same spot in an assembly). An
 * armed drawing tool's chips have the same spot (sketch-tool.ts): the two are
 * never up together, see {@link SketchToolbarService.syncSketchChips}.
 *
 * `tight:` (styles.css: the comfortable density, or a window under the
 * desktop layout's width) raises the row as `max-lg:` does, and for the same
 * reason: the status chips in the corner are larger there and reach the
 * centre, so the pill below these chips goes up a row (ui/sketch-dof-status.ts)
 * and everything stacked on it follows.
 */
const SKETCH_CHIPS_CLASS = 'left-[calc(50%+var(--fluidcad-scene-left,0px)/2)] -translate-x-1/2 '
  + 'bottom-[72px] max-lg:bottom-[116px] tight:bottom-[116px] z-[111]';

export class SketchToolbarService {
  /**
   * The 2D op dialogs (fillet, offset) occupy the sketch dialog's docked
   * spot — main.ts wires this to suspend the sketch dialog while one is open
   * and restore it when it closes.
   */
  onOpDialogToggle?: (open: boolean) => void;

  /**
   * Fires when a sketch becomes active or inactive (the sketch toolbar shows
   * or hides). main.ts uses it to show the Finish Sketch button while a
   * sketch is being edited.
   */
  onActiveChange?: (active: boolean) => void;

  /**
   * Fires when a solved-sketch constraint badge/dimension is clicked. The
   * service already jumps to the statement's source; main.ts adds the
   * timeline row flash.
   */
  onConstraintPick?: (pick: { objId?: string; sourceLocation?: SourceLocation }) => void;

  /**
   * Whether the solved-sketch DOF pill occupies the bottom-center spot, so
   * main.ts can lift the breakpoint indicator clear of it.
   */
  onDofPillVisibilityChange?: (visible: boolean) => void;

  private viewer: Viewer;
  private container: HTMLElement;
  /**
   * The Project tool's dialog. It lives outside this service (main.ts routes
   * its 3D picks) because arming it suspends sketch editing — the picks are
   * solid edges and faces, not sketch geometry.
   */
  private projectionService: ProjectionPickService;
  private opServices: Partial<Record<ToolId, SketchOpDialog>> = {};
  /** Typed handles for the dialogs with members beyond the shared surface. */
  private filletOp!: SketchOpService;
  private offsetOp!: SketchOpService;
  private copyOp!: SketchCopyService;
  private mirrorOp!: SketchMirrorService;
  private splitOp!: SketchSplitService;
  private trimOp!: SketchTrimService;
  /** The Delete key's action on the selected edges (no toolbar button). */
  private deleteOp!: SketchDeleteService;
  /** The click tools by toolbar id — the ones with a hover preview. */
  private clickOps: Partial<Record<ToolId, SketchClickOpService<unknown>>> = {};
  private toolbar: SketchToolbar;
  /** The solved-sketch constraint bar (P4). */
  private solvedToolbar: SolvedConstraintToolbarService;
  /** Bottom-center DOF pill for solved sketches (hidden for legacy). */
  private dofStatus: SketchDofStatus;
  /** Value input behind a dimension glyph's double-click (solved sketches). */
  private solvedDimensionEditor: SolvedDimensionEditor;
  private activeSketchInfo: {
    sketchObj: SceneObjectRender;
    plane: PlaneData;
    sourceLocation: { filePath: string; line: number; column: number };
  } | null = null;
  /** The sketch statement's post-edit line reported by the last solved
   * emission — used until the next render refreshes activeSketchInfo, so a
   * rapid drawing chain can't target a line that an added import shifted. */
  private solvedEmitSketchLine: number | null = null;
  /** Solved emissions the render hasn't caught up with — geometry keyed by
   * the lines they landed on, so a rapid chain's redundancy trial can still
   * see its predecessors. Cleared by every fresh payload (update()), and
   * whenever an edit may have shifted earlier lines. */
  private pendingEmissions: PendingEmission[] = [];
  private activeDrawingTool: SketchTool | null = null;
  /**
   * The `image()` statement the Image tool re-opens (a timeline
   * double-click), or null when the tool places a new picture. Kept while
   * the tool is the armed one, so a re-render that re-creates it re-opens
   * the same statement.
   */
  private imageEditTarget: { filePath: string; line: number; column: number } | null = null;
  /** The re-open waits for its sketch: armed by the render that makes it the active sketch. */
  private imageEditPending = false;
  /** Solver-driven drag (P4). */
  private activeSolvedDragHandler: SolvedDragHandler | null = null;
  /** Drags a dimension's value to a new spot (`.labelAt()`); lives and dies
   * with the geometry drag handler. */
  private activeLabelDragHandler: DimensionLabelDragHandler | null = null;
  private activeHoverSelectHandler: SketchHoverSelectHandler | null = null;
  private shortcuts: ShortcutManager;
  private opMessageToast: HTMLDivElement | null = null;
  private opMessageTimer: number | null = null;
  /**
   * The on-screen twin of the sketch's own gesture, for a finger or a pen:
   * the double click that opens a dimension's value. See {@link TouchChips}
   * for when it shows.
   */
  private sketchChips: TouchChips;
  /** The on-screen twin of N, in the column under the view sphere. */
  private normalView: NormalViewButton;
  /** The dimension last picked by its label, and where: what "Edit value" opens. */
  private pickedDimension: { objId?: string; sourceLocation?: SourceLocation; clientX: number; clientY: number } | null = null;
  // Snap options, owned here; the sketch dialog's toggles write them via the
  // setters below (session-only state, deliberately not persisted).
  private snapToVertices = true;
  private snapToGrid = true;
  /** The sketch dialog's Auto-constraints toggle — whether solved-sketch
   * drawing infers constraints (snap coincidents, auto ortho H/V). Read live
   * by the tools through the solved context, so no push is needed. */
  private autoConstraints = true;
  /** Last-reported sketch-active state, so {@link onActiveChange} fires on edges only. */
  private lastActive = false;
  /**
   * Keep the sketch toolbar shown while a create-feature dialog launched from
   * this sketch is open. The dialog suspends sketch editing so the free 3D
   * view can be picked, which would normally hide the bar — pinning leaves the
   * sketch tools in place until the feature is applied (see {@link update}).
   */
  private keepToolbar = false;

  constructor(
    container: HTMLElement,
    viewer: Viewer,
    projectionService: ProjectionPickService,
    navbar: Navbar,
  ) {
    this.viewer = viewer;
    this.container = container;
    this.projectionService = projectionService;
    // An applied projection resumes lazily (its re-render is on the way); a
    // cancel arrives without options and resumes immediately. The exit is
    // explicit rather than left to the disarm below: while an edit session
    // runs, the hidden toolbar has dropped its active tool, so the disarm
    // would not find the tool armed.
    this.projectionService.onDone = (opts) => {
      this.projectionService.exit(opts);
      this.handleToolSelect(null);
    };
    this.projectionService.onVisibilityChange = (open) => this.onOpDialogToggle?.(open);

    // One manager for every sketch-mode shortcut (drawing tools, view keys,
    // constraints): shared so no letter can be a chord in one owner and a
    // chord prefix in another. Enabled with the sketch toolbar.
    this.shortcuts = new ShortcutManager({ timeout: 200 });
    const sketchGroup = navbar.addGroup('sketch', { visible: false, exclusive: true });
    this.toolbar = new SketchToolbar(
      sketchGroup,
      (toolId) => this.selectFromToolbar(toolId),
      (visible) => navbar.setGroupVisible('sketch', visible),
      () => this.handleGuidePress(),
      this.shortcuts,
    );

    this.shortcuts.register('n', () => this.lookAlongSketchNormal());
    // While an armed tool's coordinate pill is up it takes the next printable
    // key to open itself, so the chords stand down — the pill is a visible
    // field, and coordinates are expressions, not just digits.
    this.shortcuts.suspendWhile = () => this.activeDrawingTool?.wantsPrintableKeys() ?? false;


    this.dofStatus = new SketchDofStatus(container, (loc) => gotoSource(loc));
    this.dofStatus.onVisibilityChange = (visible) => this.onDofPillVisibilityChange?.(visible);

    const opSelection: SketchOpSelection = {
      ids: () => [...(this.activeHoverSelectHandler?.selectedIds ?? [])],
      describe: (shapeId) => this.describeOpPick(shapeId),
      clear: () => this.activeHoverSelectHandler?.resetSelection(),
      deselect: (shapeId) => this.activeHoverSelectHandler?.deselectShape(shapeId),
      select: (shapeIds) => this.activeHoverSelectHandler?.selectShapes(shapeIds),
    };
    // The op dialogs read their names in the active sketch: its variables
    // for the value fields, the end of its body for a created op's ghost.
    const opScope: SketchOpScope = {
      variables: () => this.fetchScopeVariables(),
      sketch: () => this.activeSketchInfo?.sourceLocation ?? null,
    };
    const opDone = () => this.handleToolSelect(null);
    // One shared overlay for the op dialogs' live geometry — only one dialog
    // is ever open; offset and fillet draw into it.
    const opGhost = new FeatureGhostOverlay(viewer);
    const opService = (config: ConstructorParameters<typeof SketchOpService>[1]) =>
      new SketchOpService(container, config, opSelection, opScope, opDone, opGhost);
    // Constraint-native fillet (P8): the create path reads the solved picks
    // + model for the corner math and applies through the fillet transform
    // (arc + coincident/tangent/radius rows, trimmed edges, corner
    // coincidents removed, virtual sharps). Bypasses the guide latch on
    // purpose — a fillet arc is real profile geometry.
    const opRail: SolvedOpRail = {
      picks: () => this.activeHoverSelectHandler?.getSolvedPicks() ?? [],
      model: () => this.activeSketchInfo
        ? buildSolvedSketchModel(this.activeSketchInfo.sketchObj, this.viewer.currentSceneObjects)
        : null,
      emit: (request) => this.emitSolved(request, { guide: false, toast: false }),
      fillet: (request) => this.filletSolved(request),
    };
    this.filletOp = new SketchOpService(container, {
      feature: 'fillet', title: 'Fillet', pickHint: 'Pick sketch edges to fillet',
      value: { label: 'Radius', defaultValue: '2', sign: 'positive' },
    }, opSelection, opScope, opDone, opGhost, opRail);
    // A copy direction or the mirror line may be one of the sketch's datum
    // axes — a solved pick, not an edge id — so both dialogs read the solved
    // rail.
    const datumRail: SolvedPickRail = {
      picks: opRail.picks,
      deselect: (pick) => this.activeHoverSelectHandler?.deselectSolvedPick(pick),
    };
    this.copyOp = new SketchCopyService(container, opSelection, opScope, opDone, opGhost, datumRail);
    // The mirror CREATE path is constraint-native like the fillet's: it
    // reads the picks + model, plans reflected geometry + symmetric rows
    // client-side and emits through the insert-solved rail.
    this.mirrorOp = new SketchMirrorService(container, opSelection, opDone, opGhost, { ...opRail, ...datumRail });
    // The offset CREATE path is constraint-native too: the server plans the
    // chain with OCCT (sharp corners), the dialog emits the primitives + one
    // offsetFrom statement through the same rail. Edits of an existing
    // `offset()` statement keep the synthesis rewrite.
    this.offsetOp = new SketchOpService(container, {
      feature: 'offset', title: 'Offset', pickHint: 'Pick sketch edges to offset',
      value: { label: 'Distance', defaultValue: '2', sign: 'nonzero' },
      toggles: [
        {
          key: 'close',
          label: 'Close ends',
          title: 'Cap an open offset back onto its original profile with two straight edges, '
            + 'making a closed loop (no-op on already-closed profiles)',
        },
      ],
    }, opSelection, opScope, opDone, opGhost, opRail);
    // The Split and Trim tools have no dialog: a single edge click is the
    // whole input, so they ride the op-dialog surface (hover handler active,
    // selection changes delivered) and act on the click's own pick.
    const clickRail: SketchClickOpRail = {
      picks: opRail.picks,
      model: opRail.model,
      // What a finger's press-slide-lift cut is made with: the canvas the
      // tool claims the press on, and the pick the hover handler has under
      // that finger.
      canvas: () => this.viewer.sceneContext.renderer.domElement,
      hoverPick: () => this.activeHoverSelectHandler?.hoverPick() ?? null,
      sketch: () => this.activeSketchInfo
        ? {
          filePath: this.activeSketchInfo.sourceLocation.filePath,
          sketchLine: this.solvedEmitSketchLine ?? this.activeSketchInfo.sourceLocation.line,
        }
        : null,
      clearSelection: opSelection.clear,
      message: (text) => this.showOpMessage(text),
      noteEdit: ({ sketchLine }) => {
        // The rewrite changed lines inside the body and may have added an
        // import: every pending emission's line is stale, and the sketch
        // statement may have moved.
        this.pendingEmissions = [];
        if (sketchLine !== undefined) {
          this.solvedEmitSketchLine = sketchLine;
        }
      },
    };
    this.splitOp = new SketchSplitService({
      ...clickRail,
      snapTolerance: () => pixelToSketchThreshold(this.viewer.sceneContext, SPLIT_SNAP_PX),
    });
    this.trimOp = new SketchTrimService(clickRail);
    this.clickOps = { split: this.splitOp, trim: this.trimOp };
    // The Delete key has no toolbar button: it acts on the selection the
    // hover handler holds while nothing else owns it, through the same rail
    // the cut tools edit on.
    this.deleteOp = new SketchDeleteService({
      ...clickRail,
      selectedShapeIds: () => [...(this.activeHoverSelectHandler?.selectedIds ?? [])],
      sceneObjects: () => this.viewer.currentSceneObjects,
      idle: () => this.toolbar.activeTool === null && this.activeDrawingTool === null,
    });
    this.opServices = {
      fillet: this.filletOp,
      copy: this.copyOp,
      mirror: this.mirrorOp,
      offset: this.offsetOp,
      ...this.clickOps,
    };
    for (const service of Object.values(this.opServices)) {
      service.onVisibilityChange = (open) => this.onOpDialogToggle?.(open);
    }
    this.solvedToolbar = new SolvedConstraintToolbarService(
      container,
      viewer.sceneContext,
      (message) => this.showOpMessage(message),
      () => this.fetchScopeVariables(),
      this.shortcuts,
      this.deleteOp,
    );
    this.solvedDimensionEditor = new SolvedDimensionEditor(
      container,
      () => this.fetchScopeVariables(),
      () => this.activeSketchInfo?.sourceLocation.line ?? null,
    );

    this.sketchChips = new TouchChips(container, [
      {
        id: 'edit-value',
        label: 'Edit value',
        ariaLabel: 'Type a new value for the picked dimension (double-click on it)',
        onPress: () => this.editPickedDimension(),
      },
    ], { label: 'Sketch', className: SKETCH_CHIPS_CLASS });

    this.normalView = new NormalViewButton(viewer.stayingCirclesHost, () => this.lookAlongSketchNormal());
    // The Lock camera switch, live: the sketch dialog's or the Project tool's.
    viewerSettings.subscribe(() => this.syncNormalView());
  }

  /**
   * The sketch-mode letter chords are live (the sketch toolbar is up). The
   * page's own letter binding stands down then: a letter must be a chord in
   * one manager at a time (ShortcutManager's rule), and in sketch mode this
   * service's manager owns them all.
   */
  get chordsActive(): boolean {
    return this.shortcuts.isEnabled;
  }

  /**
   * Bind a letter chord on the sketch-mode manager beside the drawing tools
   * and the constraints — for a page-wide key (Quick Find's) that must keep
   * working while a sketch is up. Throws if the chord is taken.
   */
  registerShortcut(keys: string, action: () => void): void {
    this.shortcuts.register(keys, action);
  }

  get hasActiveDrawingTool(): boolean {
    return this.activeDrawingTool !== null;
  }

  /** The op dialog (fillet, offset, copy, mirror, split, trim) of the currently armed toolbar tool. */
  private activeOpService(): SketchOpDialog | undefined {
    const tool = this.toolbar.activeTool;
    return tool ? this.opServices[tool] : undefined;
  }

  /** The toolbar tool of an op dialog rewriting a statement in place, if any. */
  private editingOpTool(): ToolId | null {
    for (const [tool, service] of Object.entries(this.opServices)) {
      if (service.isEditing) {
        return tool as ToolId;
      }
    }
    return null;
  }

  /**
   * Re-open the Image tool on the `image()` statement at `target` (timeline
   * double-click on a picture's row). The picture lives in a sketch body,
   * so the tool arms once that sketch is the one being edited — now, when
   * it already is, or on the render that brings it in.
   */
  enterImageEdit(target: { filePath: string; line: number; column: number }): void {
    this.handleToolSelect(null);
    this.imageEditTarget = target;
    this.imageEditPending = true;
    this.armPendingImageEdit(this.viewer.currentSceneObjects);
  }

  /** Arm the pending Image re-open when its statement is a picture of the active sketch. */
  private armPendingImageEdit(sceneObjects: SceneObjectRender[]): void {
    const target = this.imageEditTarget;
    if (!this.imageEditPending || !target || !this.activeSketchInfo) {
      return;
    }
    const key = ReferenceImageController.keyOf(target);
    const row = sceneObjects.find(o => o.type === 'image' && o.sourceLocation
      && ReferenceImageController.keyOf(o.sourceLocation) === key);
    if (!row || row.parentId !== this.activeSketchInfo.sketchObj.id) {
      return;
    }
    this.imageEditPending = false;
    this.handleToolSelect('image');
  }

  /** A toolbar button or shortcut: the Image tool armed this way places a new picture. */
  private selectFromToolbar(toolId: ToolId | null): void {
    this.imageEditTarget = null;
    this.imageEditPending = false;
    this.handleToolSelect(toolId);
  }

  /**
   * Open the offset dialog over the `offset()` statement at `target`
   * (timeline double-click). The gesture's breakpoint pauses the build just
   * BEFORE that statement — the sketch on its way in is the one the offset's
   * arguments see, without its result — and the render that brings it back
   * re-arms the toolbar and the picking handlers (see {@link update}).
   */
  enterOffsetEdit(
    target: FeatureEditTarget,
    parsed: Extract<ParsedFeatureStatement, { feature: 'offset' }>,
    expectedStatement: string,
  ): void {
    const service = this.offsetOp;
    // Disarming leaves an armed tool cleanly — except when the dialog is
    // already editing: that path would cancel it, clearing the breakpoint the
    // new double-click just placed. Its own re-entry closes it instead.
    if (!service.isEditing) {
      this.handleToolSelect(null);
    }
    this.toolbar.setActiveTool('offset');
    service.enterEdit(target, parsed, expectedStatement);
    if (this.activeSketchInfo) {
      service.noteSketchActive();
      this.activateDragHandler();
    }
  }

  /**
   * Open the fillet dialog over the 2D `fillet()` statement at `target`
   * (timeline double-click) — the same pause-before contract as the offset
   * edit: the sketch on screen is the one the fillet's arguments see, its
   * corner arcs absent and the original corner edges re-pickable.
   */
  enterFilletEdit(
    target: FeatureEditTarget,
    parsed: Extract<ParsedFeatureStatement, { feature: 'fillet' }>,
    expectedStatement: string,
  ): void {
    const service = this.filletOp;
    // Same contract as the offset edit: never disarm an already-editing
    // dialog here — that would cancel it and clear the fresh breakpoint.
    if (!service.isEditing) {
      this.handleToolSelect(null);
    }
    this.toolbar.setActiveTool('fillet');
    service.enterEdit(target, parsed, expectedStatement);
    if (this.activeSketchInfo) {
      service.noteSketchActive();
      this.activateDragHandler();
    }
  }

  /**
   * Open the copy dialog over the 2D `copy()` statement at `target`
   * (timeline double-click) — the same pause-before contract as the offset
   * edit: the sketch on screen is the one the copy's arguments see, the
   * originals visible and re-pickable, their copies absent.
   */
  enterCopyEdit(
    target: FeatureEditTarget,
    parsed: ParsedSketchCopy,
    expectedStatement: string,
  ): void {
    const service = this.copyOp;
    // Same contract as the offset edit: never disarm an already-editing
    // dialog here — that would cancel it and clear the fresh breakpoint.
    if (!service.isEditing) {
      this.handleToolSelect(null);
    }
    this.toolbar.setActiveTool('copy');
    service.enterEdit(target, parsed, expectedStatement);
    if (this.activeSketchInfo) {
      service.noteSketchActive();
      this.activateDragHandler();
    }
  }

  /**
   * Open the mirror dialog over the 2D `mirror()` statement at `target`
   * (timeline double-click) — the same pause-before contract as the copy
   * edit: the sketch on screen is the one the mirror's arguments see, the
   * originals visible and re-pickable, their reflections absent.
   */
  enterMirrorEdit(
    target: FeatureEditTarget,
    parsed: Extract<ParsedFeatureStatement, { feature: 'mirror' }>,
    expectedStatement: string,
  ): void {
    const service = this.mirrorOp;
    // Same contract as the offset edit: never disarm an already-editing
    // dialog here — that would cancel it and clear the fresh breakpoint.
    if (!service.isEditing) {
      this.handleToolSelect(null);
    }
    this.toolbar.setActiveTool('mirror');
    service.enterEdit(target, parsed, expectedStatement);
    if (this.activeSketchInfo) {
      service.noteSketchActive();
      this.activateDragHandler();
    }
  }

  /** The toolbar ids the projection service serves. */
  private static isProjectionTool(toolId: ToolId | null): toolId is ProjectionOp {
    return toolId === 'project' || toolId === 'intersect';
  }

  /**
   * Open the projection dialog over the `project()` / `intersect()` statement at `target`
   * (timeline double-click). The projection service's edit session rolls the
   * viewport back to just before that row (the fillet/chamfer edit pattern);
   * while it runs, sketch editing stays suspended and this service receives
   * empty scene lists, so the toolbar steps aside.
   */
  enterProjectionEdit(
    target: FeatureEditTarget,
    parsed: Extract<ParsedFeatureStatement, { feature: 'project' }>,
    info: { index: number; type: string; expectedStatement: string },
  ): void {
    // Same contract as the offset edit: never disarm an already-editing
    // dialog here — that path would cancel it and clear the breakpoint the
    // new double-click just placed. Its own re-entry closes it instead.
    if (!this.projectionService.isEditing) {
      this.handleToolSelect(null);
    }
    // 3D picking owns the viewport while the tool is armed — the sketch
    // drag/hover handlers a sketch-mode entry left active would fight it
    // (create mode tears them down in handleToolSelect the same way).
    this.deactivateDragHandler();
    // The statement's callee picks the toolbar button (Project or Intersect).
    this.toolbar.setActiveTool(parsed.op);
    this.projectionService.enterEdit(target, parsed, info);
  }

  /** The sketch dialog's snap-to-vertices toggle; live tools follow along. */
  setSnapToVertices(checked: boolean): void {
    this.snapToVertices = checked;
    if (this.activeDrawingTool) {
      this.activeDrawingTool['snapController'].snapToVertices = checked;
    }
    if (this.activeSolvedDragHandler) {
      this.activeSolvedDragHandler['snapController'].snapToVertices = checked;
    }
  }

  /** The sketch dialog's snap-to-grid toggle; live tools follow along. */
  setSnapToGrid(checked: boolean): void {
    this.snapToGrid = checked;
    if (this.activeDrawingTool) {
      this.activeDrawingTool['snapController'].snapToGrid = checked;
    }
    if (this.activeSolvedDragHandler) {
      this.activeSolvedDragHandler['snapController'].snapToGrid = checked;
    }
  }

  /** The sketch dialog's Auto-constraints toggle. Tools read the flag live
   * through their solved context, so there is nothing to push. */
  setAutoConstraints(checked: boolean): void {
    this.autoConstraints = checked;
  }

  /**
   * Pin (or release) the sketch toolbar while a create-feature dialog launched
   * from this sketch is open. main.ts derives this from the dialogs' own
   * suspend state and pushes it in before feeding the suspended (empty) scene.
   */
  setKeepToolbar(keep: boolean): void {
    this.keepToolbar = keep;
  }

  update(sceneObjects: SceneObjectRender[]): void {
    const lastRoot = findActiveSketch(sceneObjects) ?? null;

    if (lastRoot && lastRoot.id && lastRoot.object?.plane && lastRoot.sourceLocation) {
      const plane: PlaneData = lastRoot.object.plane;
      const prevSketchId = this.activeSketchInfo?.sketchObj.id;
      // Solved sketches are container-atomic in the render cache (P2): every
      // emission rebuilds the whole subtree and mints a NEW sketch id, so id
      // equality would tear down the drawing tool mid-chain. The statement
      // identity is the file + line — with the line tracked through the
      // emission's own shift report (an added import moves the statement).
      const prevLoc = this.activeSketchInfo?.sourceLocation;
      const sameSolvedStatement = isSolvedSketch(lastRoot)
        && prevLoc?.filePath === lastRoot.sourceLocation.filePath
        && (this.solvedEmitSketchLine ?? prevLoc?.line) === lastRoot.sourceLocation.line;
      const sameSketch = prevSketchId === lastRoot.id || sameSolvedStatement;
      this.activeSketchInfo = {
        sketchObj: lastRoot,
        plane,
        sourceLocation: lastRoot.sourceLocation,
      };
      // The fresh payload's sourceLocation is authoritative again.
      this.solvedEmitSketchLine = null;
      this.pendingEmissions = [];

      if (!this.toolbar.isVisible) {
        this.toolbar.show();
        this.shortcuts.enable();
      }
      this.solvedToolbar.show();

      // The sketch an edit dialog was opened over has arrived: re-arm its
      // toolbar button (the bar's own hide() dropped it while the breakpoint
      // render was in flight) so the picking handlers below come back with it.
      const editingTool = this.editingOpTool();
      if (editingTool) {
        this.opServices[editingTool]!.noteSketchActive();
        this.toolbar.setActiveTool(editingTool);
      }

      if (this.activeDrawingTool) {
        if (!sameSketch) {
          this.handleToolSelect(this.toolbar.activeTool);
        } else {
          this.activeDrawingTool.updatePlane(plane);
          this.activeDrawingTool.onSceneUpdate(sceneObjects, lastRoot.id);
        }
      } else if (this.activeSolvedDragHandler) {
        const dragHandler = this.activeSolvedDragHandler;
        dragHandler.updatePlane(plane);
        const snapManager = SnapManager.fromSceneObjects(sceneObjects, lastRoot.id, plane, this.viewer.sceneContext);
        const snapCtrl = new SnapController(snapManager, plane);
        snapCtrl.snapToVertices = this.snapToVertices;
        snapCtrl.snapToGrid = this.snapToGrid;
        dragHandler.updateSnapController(snapCtrl);
        dragHandler.updateSceneData(sceneObjects, lastRoot.id);
        if (this.activeLabelDragHandler) {
          this.activeLabelDragHandler.updatePlane(plane);
          this.activeLabelDragHandler.updateSceneData(lastRoot.id);
        }
        if (this.activeHoverSelectHandler) {
          this.activeHoverSelectHandler.updatePlane(plane);
          this.activeHoverSelectHandler.updateSceneData(sceneObjects, lastRoot.id);
        }
        // A re-render may have pruned selected edges — keep the preview honest.
        this.activeOpService()?.refresh();
      } else if (!this.toolbar.activeTool || this.activeOpService()) {
        // The op dialogs pick with the drag/hover handlers — an armed one
        // (or one that just regained its sketch) gets them back.
        this.activateDragHandler();
      }
      this.armPendingImageEdit(sceneObjects);

      // After the handlers have digested the new scene (ids change every
      // render): refresh the constraint bar. No selection exists while a
      // drawing tool is armed.
      this.solvedToolbar.sketchUpdated(
        sceneObjects,
        lastRoot,
        this.activeDrawingTool ? null : this.activeHoverSelectHandler,
      );

      this.dofStatus.update(computeSketchDofState(buildSolvedSketchModel(lastRoot, sceneObjects)));
      // A render may have removed the picked dimension.
      this.syncSketchChips();
      this.syncNormalView();
    } else {
      if (this.activeDrawingTool) {
        this.deactivateDrawingTool();
      }
      for (const service of Object.values(this.opServices)) {
        // An edit dialog opens before its sketch renders — the double-click's
        // breakpoint edit is still in flight — so the sketch-less scene it
        // opened over must not fold it away. Once that sketch has arrived,
        // losing it again closes the dialog like any other.
        if (service.isActive && !service.isAwaitingSketch) {
          service.exit();
          this.toolbar.setActiveTool(null);
        }
      }
      if (this.projectionService.isPicking && !this.projectionService.isEditing) {
        // The sketch it was projecting into is gone — or another dialog took
        // the viewport. Either way the caller owns the view now, so sketch
        // editing comes back lazily instead of forcing a render here. An
        // edit dialog is exempt: its session owns the (rolled-back) view and
        // handles its statement's disappearance itself.
        this.projectionService.exit({ resume: 'lazy' });
        this.toolbar.setActiveTool(null);
      }
      this.deactivateDragHandler();
      this.solvedToolbar.hide();
      this.solvedDimensionEditor.hide();
      this.dofStatus.update({ result: 'hidden' });
      this.activeSketchInfo = null;
      this.syncSketchChips();
      this.syncNormalView();
      this.solvedEmitSketchLine = null;
      this.pendingEmissions = [];
      if (this.keepToolbar) {
        // A create-feature dialog launched from this sketch has suspended
        // editing to pick in the free 3D view — keep (or restore, when a
        // switch between dialogs briefly dropped it) the bar on the sketch
        // tools until the feature is applied. keepToolbar is only set while
        // one of those dialogs is armed-and-suspended, which only happens
        // from an active sketch, so re-showing here can't be spurious. Drop
        // any armed tool so none looks active while the dialog owns the view.
        if (!this.toolbar.isVisible) {
          this.toolbar.show();
          this.shortcuts.enable();
        }
        this.toolbar.setActiveTool(null);
      } else {
        this.toolbar.hide();
        this.shortcuts.disable();
      }
    }

    const active = this.activeSketchInfo !== null || this.keepToolbar;
    if (active !== this.lastActive) {
      this.lastActive = active;
      this.onActiveChange?.(active);
    }
  }

  /**
   * Chip content for a picked sketch shape: its owning entity's timeline name
   * and the source line of the statement that drew it (the chip's jump badge).
   */
  private describeOpPick(shapeId: string): SketchPickDescription {
    const owner = this.viewer.currentSceneObjects.find(obj =>
      obj.sceneShapes?.some(shape => shape.shapeId === shapeId));
    const location = owner?.sourceLocation;
    return {
      label: owner?.name || 'Edge',
      uniqueType: owner?.uniqueType,
      line: location?.line,
      goTo: location ? () => gotoSource(location) : undefined,
    };
  }

  private async fetchScopeVariables(): Promise<VariableInfo[]> {
    if (!this.activeSketchInfo) {
      return [];
    }
    return getScopeVariables(this.activeSketchInfo.sourceLocation.line);
  }

  /**
   * Append `.guide()` to a statement drawn while the Guide latch is on. A
   * multi-line emission (`move(...)\nline(...)`, the text tool's
   * `move(...);\ntext(...)`) suffixes only its last line — the geometry
   * call; the leading cursor move is not geometry.
   */
  private withGuideSuffix(statement: string): string {
    if (!this.toolbar.guideModeChecked || statement.includes('.guide(')) {
      return statement;
    }
    const nl = statement.lastIndexOf('\n');
    const head = nl === -1 ? '' : statement.slice(0, nl + 1);
    let tail = nl === -1 ? statement : statement.slice(nl + 1);
    const semi = tail.endsWith(';');
    if (semi) {
      tail = tail.slice(0, -1);
    }
    return `${head}${tail}.guide()${semi ? ';' : ''}`;
  }

  /**
   * The Guide button (or `g`). With edges selected it is a one-shot converter:
   * each selected statement's guide state flips — real geometry gains
   * `.guide()`, construction geometry loses it — one splice per statement (a
   * rect is many edges but one line), fanned out through the same code-edit
   * rail as `.pick()`. The latch is untouched, so un-guiding never silently
   * arms construction mode. Without a selection it flips the latch.
   */
  private handleGuidePress(): void {
    if (this.keepToolbar && !this.activeSketchInfo) {
      return;
    }
    const ids = [...(this.activeHoverSelectHandler?.selectedIds ?? [])];
    if (ids.length === 0 || !this.activeSketchInfo) {
      this.toolbar.setGuideMode(!this.toolbar.guideModeChecked);
      return;
    }
    const seen = new Set<string>();
    for (const shapeId of ids) {
      const owner = this.viewer.currentSceneObjects.find(obj =>
        obj.sceneShapes?.some(shape => shape.shapeId === shapeId));
      const location = owner?.sourceLocation;
      if (!location) {
        continue;
      }
      const key = `${location.filePath}:${location.line}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      const shape = owner!.sceneShapes.find(s => s.shapeId === shapeId);
      if (shape?.isGuide) {
        removeGuide(location);
      } else {
        addGuide(location);
      }
    }
  }

  private createTool(
    toolId: ToolId,
    plane: PlaneData,
    sceneObjects: SceneObjectRender[],
    sketchId: string,
  ): SketchTool | null {
    const snapManager = SnapManager.fromSceneObjects(sceneObjects, sketchId, plane, this.viewer.sceneContext);
    const snapCtrl = new SnapController(snapManager, plane);
    snapCtrl.snapToVertices = this.snapToVertices;
    snapCtrl.snapToGrid = this.snapToGrid;

    const doInsertGeometry = (
      statement: string,
      newVariable?: { name: string; initializer: string } | { name: string; initializer: string }[],
    ) => {
      if (!this.activeSketchInfo) {
        return;
      }
      insertGeometry(this.withGuideSuffix(statement), this.activeSketchInfo.sourceLocation, newVariable);
    };

    const fetchVars = () => this.fetchScopeVariables();

    // Solved sketches (P5): tools emit fully-specified primitives + explicit
    // constraints through the atomic insert-solved rail. The guide latch is
    // applied here (per geometry entry — never to a constraint, which the
    // legacy last-line withGuideSuffix would decorate).
    const solved = this.activeSketchInfo && isSolvedSketch(this.activeSketchInfo.sketchObj);
    const solvedCtx: SolvedToolContext | null = solved
      ? {
        emit: (request) => this.emitSolved(request, { guide: this.toolbar.guideModeChecked, toast: true }),
        autoConstraints: () => this.autoConstraints,
      }
      : null;

    // bezier, spline and text create through the LEGACY insert rail on
    // purpose: their statements are anchor-point statements (P8), not solved
    // emission entities — insertGeometryCall places text in the derived-ops
    // tail and the curves in the geometry region, and all are solver-backed
    // after the re-render (draggable anchors, constraint targets).
    const applySolvedContext = (tool: SketchTool | null): SketchTool | null => {
      tool?.setSolvedContext(solvedCtx);
      return tool;
    };

    switch (toolId) {
      case 'line': {
        const tool = applySolvedContext(new LineTool(this.viewer.sceneContext, plane, snapCtrl, doInsertGeometry, this.container, fetchVars))!;
        tool.onSceneUpdate(sceneObjects, sketchId);
        return tool;
      }
      case 'circle':
        return applySolvedContext(new CircleTool(this.viewer.sceneContext, plane, snapCtrl, doInsertGeometry, this.container, fetchVars));
      case 'ellipse':
        return applySolvedContext(new EllipseTool(this.viewer.sceneContext, plane, snapCtrl, doInsertGeometry, this.container, fetchVars));
      case 'polygon':
        return applySolvedContext(new PolygonTool(this.viewer.sceneContext, plane, snapCtrl, doInsertGeometry, this.container, fetchVars, this.toolbar.polygonModeChecked));
      case 'arc2':
        return applySolvedContext(new CenterArcTool(this.viewer.sceneContext, plane, snapCtrl, doInsertGeometry, this.container, fetchVars));
      case 'earc': {
        const tool = applySolvedContext(new EllipticalArcTool(this.viewer.sceneContext, plane, snapCtrl, doInsertGeometry, this.container, fetchVars))!;
        tool.onSceneUpdate(sceneObjects, sketchId);
        return tool;
      }
      case 'arc3': {
        const tool = applySolvedContext(new ThreePointArcTool(this.viewer.sceneContext, plane, snapCtrl, doInsertGeometry, this.container, fetchVars))!;
        tool.onSceneUpdate(sceneObjects, sketchId);
        return tool;
      }
      case 'polyline': {
        const tool = applySolvedContext(new PolylineTool(this.viewer.sceneContext, plane, snapCtrl, doInsertGeometry, this.container, fetchVars))!;
        tool.onSceneUpdate(sceneObjects, sketchId);
        return tool;
      }
      case 'bezier': {
        // The statement grows through the legacy insert rail, but snapped
        // poles auto-constrain through the solved rail (coincident on
        // bz.point(i)) — the tool needs the emission context for that.
        const tool = applySolvedContext(new BezierTool(this.viewer.sceneContext, plane, snapCtrl, doInsertGeometry, this.container, fetchVars))!;
        tool.onSceneUpdate(sceneObjects, sketchId);
        return tool;
      }
      case 'spline': {
        // Same rail as the bezier: the spline is an anchor-point statement
        // whose fit points are its anchors (coincident on sp.point(i)).
        const tool = applySolvedContext(new SplineTool(this.viewer.sceneContext, plane, snapCtrl, doInsertGeometry, this.container, fetchVars))!;
        tool.onSceneUpdate(sceneObjects, sketchId);
        return tool;
      }
      case 'rect':
        return applySolvedContext(new RectTool(this.viewer.sceneContext, plane, snapCtrl, doInsertGeometry, this.container, fetchVars, this.toolbar.rectCenteredChecked));
      case 'rounded-rect':
        return applySolvedContext(new RoundedRectTool(this.viewer.sceneContext, plane, snapCtrl, doInsertGeometry, this.container, fetchVars, this.toolbar.rectCenteredChecked));
      case 'slot':
        return applySolvedContext(new SlotTool(this.viewer.sceneContext, plane, snapCtrl, doInsertGeometry, this.container, fetchVars, this.toolbar.slotCenteredChecked));
      case 'text': {
        const tool = new TextTool(this.viewer.sceneContext, plane, snapCtrl, doInsertGeometry, this.container,
          () => this.handleToolSelect(null), fetchVars);
        // Seed the path-pick index — without a scene re-render during the
        // dialog session, onSceneUpdate would otherwise never fire.
        tool.onSceneUpdate(sceneObjects, sketchId);
        return tool;
      }
      case 'image': {
        // The reference picture dialog: edits preview on the viewer's quad,
        // Apply writes an `image()` statement into the sketch body (or
        // rewrites the re-opened one) — no geometry emission.
        if (!this.activeSketchInfo) {
          return null;
        }
        return new ReferenceImageTool(this.viewer.sceneContext, plane, snapCtrl, doInsertGeometry, this.container, {
          host: this.viewer.referenceImage,
          sketchLocation: this.activeSketchInfo.sourceLocation,
          target: this.imageEditTarget,
          onRequestExit: () => this.handleToolSelect(null),
        });
      }
      case 'dxf':
      case 'svg':
        // The drawing is read and placed in the page; Import writes its
        // curves as the sketch's own statements through the solved rail,
        // in one edit. One tool for both formats: only the reader differs.
        return applySolvedContext(new DrawingImportTool(this.viewer.sceneContext, plane, snapCtrl, doInsertGeometry, this.container, {
          source: toolId === 'svg' ? SVG_IMPORT : DXF_IMPORT,
          onRequestExit: () => this.handleToolSelect(null),
        }));
      default:
        return null;
    }
  }

  /** A dimension glyph was double-clicked: resolve the constraint statement
   * in the current model and open its value input (P4). */
  private openSolvedDimensionEditor(pick: {
    objId?: string;
    clientX: number;
    clientY: number;
  }): void {
    if (!this.activeSketchInfo || !pick.objId) {
      return;
    }
    const model = buildSolvedSketchModel(this.activeSketchInfo.sketchObj, this.viewer.currentSceneObjects);
    if (!model) {
      return;
    }
    const constraint = model.constraints.find(c => c.obj.id === pick.objId);
    if (constraint && SolvedDimensionEditor.isDimensional(constraint)) {
      this.solvedDimensionEditor.show(constraint, pick.clientX, pick.clientY);
    }
  }

  /** The picked dimension in the current model, or null once it is gone (or was never a dimension). */
  private pickedDimensionView(): SolvedConstraintView | null {
    const pick = this.pickedDimension;
    if (!pick || !this.activeSketchInfo) {
      return null;
    }
    const model = buildSolvedSketchModel(this.activeSketchInfo.sketchObj, this.viewer.currentSceneObjects);
    if (!model) {
      return null;
    }
    // Render ids change with every render; the statement's line does not
    // until the file is edited above it.
    const line = pick.sourceLocation?.line;
    const constraint = model.constraints.find(c => c.obj.id === pick.objId)
      ?? (line !== undefined ? model.constraints.find(c => c.obj.sourceLocation?.line === line) : undefined);
    return constraint && SolvedDimensionEditor.isDimensional(constraint) ? constraint : null;
  }

  /**
   * "Edit value": open the picked dimension's value input, as a double click
   * on its label does. A finger's double tap on a small label is the hard
   * way in; a tap that picks it and a chip are the easy one.
   */
  private editPickedDimension(): void {
    const constraint = this.pickedDimensionView();
    if (constraint && this.pickedDimension) {
      this.solvedDimensionEditor.show(constraint, this.pickedDimension.clientX, this.pickedDimension.clientY);
    }
  }

  /**
   * "Edit value" is up while a dimension is picked, and the row with it: it is
   * the row's one chip. Never beside an armed drawing tool, whose own chips
   * have this spot: arming one takes the picking away and lets the picked
   * dimension go with it ({@link deactivateDragHandler}).
   */
  private syncSketchChips(): void {
    if (this.pickedDimension && !this.pickedDimensionView()) {
      this.pickedDimension = null;
    }
    this.sketchChips.setNeeded(this.pickedDimension !== null && this.activeDrawingTool === null);
  }

  /**
   * The Normal view circle is there while a sketch is being edited and the
   * view can be off it: with the camera held square to the sketch it would do
   * nothing ({@link Viewer.sketchViewHeld}).
   */
  private syncNormalView(): void {
    this.normalView.setNeeded(this.activeSketchInfo !== null && !this.viewer.sketchViewHeld);
  }

  /** The click tool (Trim, Split) that is armed, if one is. */
  private activeClickOp(): SketchClickOpService<unknown> | undefined {
    return this.toolbar.activeTool ? this.clickOps[this.toolbar.activeTool] : undefined;
  }

  /**
   * Whether an armed click tool holds a finger's press itself, to slide its
   * cut along an edge and make it at the lift. Neither sketch drag may claim
   * that press, and the hover handler makes no click of its own from it.
   */
  private clickOpHoldsContact(): boolean {
    return this.activeClickOp()?.holdsContact ?? false;
  }

  private activateDragHandler(): void {
    if (this.activeSolvedDragHandler || !this.activeSketchInfo) {
      return;
    }
    const snapManager = SnapManager.fromSceneObjects(this.viewer.currentSceneObjects, this.activeSketchInfo.sketchObj.id!, this.activeSketchInfo.plane, this.viewer.sceneContext);
    const snapCtrl = new SnapController(snapManager, this.activeSketchInfo.plane);
    snapCtrl.snapToVertices = this.snapToVertices;
    snapCtrl.snapToGrid = this.snapToGrid;
    this.activeSolvedDragHandler = new SolvedDragHandler(
      this.viewer.sceneContext,
      this.activeSketchInfo.plane,
      snapCtrl,
      (x, y) => (this.activeHoverSelectHandler?.hasBadgeAt(x, y) ?? false) || this.clickOpHoldsContact(),
      (message) => this.showOpMessage(message),
    );
    this.activeSolvedDragHandler.updateSceneData(this.viewer.currentSceneObjects, this.activeSketchInfo.sketchObj.id!);

    this.activeHoverSelectHandler = new SketchHoverSelectHandler(
      this.viewer.sceneContext,
      this.activeSketchInfo.plane,
      // Either drag owns the cursor while it runs: geometry, or a dimension
      // label on its way to a new spot.
      () => (this.activeSolvedDragHandler?.isResizing ?? false)
        || (this.activeLabelDragHandler?.isDragging ?? false),
      (kind) => sketchClickPolicy(this.toolbar.activeTool, this.solvedToolbar.isDimensionArmed, kind),
    );
    this.activeHoverSelectHandler.contactAnsweredElsewhere = () => this.clickOpHoldsContact();
    this.activeHoverSelectHandler.onSelectionChange = () => {
      // A pick of geometry (or of nothing) supersedes a picked dimension.
      this.pickedDimension = null;
      this.syncSketchChips();
      this.activeOpService()?.refresh();
      this.solvedToolbar.selectionChanged(this.activeHoverSelectHandler);
    };
    // The click tools preview on the hovered edge what their click would do
    // (the Split tool its cut point, the Trim tool the stretch it removes).
    this.activeHoverSelectHandler.hoverPreview = (entity, point2d, model) => {
      const tool = this.toolbar.activeTool;
      const clickOp = tool ? this.clickOps[tool] : undefined;
      return clickOp ? clickOp.previewFor(entity, point2d, model) : null;
    };
    this.activeHoverSelectHandler.onConstraintPick = (pick) => {
      if (pick.sourceLocation) {
        gotoSource(pick.sourceLocation, { revealEditor: false });
      }
      this.solvedToolbar.noteConstraintPick(pick);
      // A picked dimension offers its value for editing without the double
      // click (the chip shows for a finger and a pen; see syncSketchChips).
      this.pickedDimension = pick;
      this.syncSketchChips();
      this.onConstraintPick?.(pick);
    };
    this.activeHoverSelectHandler.onConstraintDoubleClick = (pick) => {
      this.openSolvedDimensionEditor(pick);
    };
    this.activeHoverSelectHandler.updateSceneData(this.viewer.currentSceneObjects, this.activeSketchInfo.sketchObj.id!);
    // The hover handler first, then the two drags: all three listen for the
    // press on the canvas in the capture phase, a drag that claims it stops
    // it there, and the handler must have heard it by then — it finds what a
    // finger's press is on, and reads the click from that press's release.
    this.activeHoverSelectHandler.activate();
    this.activeSolvedDragHandler.activate();

    // Dimension labels drag to where they read best. The grab is the hover
    // handler's own pick, so a press moves exactly what the hover lit; every
    // preview frame rebuilds the annotations, and the hover handler re-reads
    // its pick targets from them.
    this.activeLabelDragHandler = new DimensionLabelDragHandler(
      this.viewer.sceneContext,
      this.activeSketchInfo.plane,
      (x, y) => this.activeHoverSelectHandler?.glyphAt(x, y) ?? null,
      () => this.activeHoverSelectHandler?.refreshBadgeTargets(),
      (message) => this.showOpMessage(message),
    );
    this.activeLabelDragHandler.updateSceneData(this.activeSketchInfo.sketchObj.id!);
    this.activeLabelDragHandler.activate();
  }

  /**
   * The one path every solved emission takes to the insert-solved rail
   * (drawing tools, shape gestures, the constraint-native mirror). Before
   * the statement is written, the emission's INFERRED constraints go
   * through the redundancy trial against the live solver rebuild — an
   * inferred row the sketch already enforces (a vertical between two
   * vertices a rectangle stacks, a horizontal with both ends on the x
   * axis, a snap onto a vertex the chain junction ties) never reaches
   * the source. Explicit constraints always land.
   */
  private async emitSolved(
    request: SolvedEmissionRequest,
    opts: { guide: boolean; toast: boolean },
  ): Promise<SolvedEmitResult> {
    const info = this.activeSketchInfo;
    if (!info) {
      return { success: false, reason: 'no active sketch' };
    }
    const model = buildSolvedSketchModel(info.sketchObj, this.viewer.currentSceneObjects);
    const { constraints } = pruneRedundantInferred(model, request, this.pendingEmissions);
    // Emissions can outpace the render: an added import shifts the sketch
    // statement, and the route reports where it landed. The override is
    // cleared by every fresh payload (update()).
    const sketchLine = this.solvedEmitSketchLine ?? info.sourceLocation.line;
    // The guide latch applies per geometry entry — never to a constraint.
    const geometry = opts.guide ? request.geometry.map(g => ({ ...g, guide: true })) : request.geometry;
    const result = await insertSolvedGeometry({
      sketchLine,
      filePath: info.sourceLocation.filePath,
      geometry,
      constraints,
      ...(request.texts && request.texts.length > 0 ? { texts: request.texts } : {}),
      ...(request.newVariables && request.newVariables.length > 0
        ? { newVariables: request.newVariables } : {}),
      ...(request.removals && request.removals.length > 0
        ? { removals: request.removals } : {}),
      ...(request.settle && request.settle.length > 0
        ? { settle: request.settle } : {}),
    });
    if (!result.success) {
      if (opts.toast) {
        this.showOpMessage(result.reason ?? 'the sketch edit was refused');
      }
      return result;
    }
    if (result.sketchLine !== undefined) {
      this.solvedEmitSketchLine = result.sketchLine;
    }
    // Remember what just landed for the next trial — unless this edit may
    // have moved earlier statements (a hoisted declaration, a removal, an
    // import shift), in which case the earlier records' lines are stale.
    const shifted = (request.newVariables?.length ?? 0) > 0
      || (request.removals?.length ?? 0) > 0
      || (result.sketchLine !== undefined && result.sketchLine !== sketchLine);
    if (shifted) {
      this.pendingEmissions = [];
    }
    if (result.geometryLines) {
      this.pendingEmissions.push(pendingEmissionOf({ geometry, constraints }, result.geometryLines));
    }
    return result;
  }

  /**
   * The Fillet tool's Apply: the corner plans go to the fillet transform
   * with the settle write-back, so the literals it writes at the tangent
   * points agree with every untouched one and the re-solve has nothing to
   * move.
   */
  private async filletSolved(
    request: SketchFilletRequest & { newVariables?: NewVariable[] },
  ): Promise<SolvedEmitResult> {
    const info = this.activeSketchInfo;
    if (!info) {
      return { success: false, reason: 'no active sketch' };
    }
    const model = buildSolvedSketchModel(info.sketchObj, this.viewer.currentSceneObjects);
    const { edits: settle } = model ? buildSettleWriteBack(model) : { edits: [] };
    const result = await filletSketchCorners({
      sketchLine: this.solvedEmitSketchLine ?? info.sourceLocation.line,
      filePath: info.sourceLocation.filePath,
      corners: request.corners,
      radiusExpr: request.radiusExpr,
      ...(request.newVariables && request.newVariables.length > 0
        ? { newVariables: request.newVariables } : {}),
      ...(settle.length > 0 ? { settle } : {}),
    });
    if (result.success) {
      // The rewrite moved lines inside the body (removed coincidents, the
      // sharps) and may have added an import: every pending emission's line
      // is stale, and the sketch statement may have moved.
      this.pendingEmissions = [];
      if (result.sketchLine !== undefined) {
        this.solvedEmitSketchLine = result.sketchLine;
      }
    }
    return { success: result.success, ...(result.reason !== undefined ? { reason: result.reason } : {}) };
  }

  private deactivateDragHandler(): void {
    if (this.pickedDimension) {
      this.pickedDimension = null;
      this.syncSketchChips();
    }
    if (this.activeHoverSelectHandler) {
      this.activeHoverSelectHandler.deactivate();
      this.activeHoverSelectHandler = null;
    }
    if (this.activeSolvedDragHandler) {
      this.activeSolvedDragHandler.deactivate();
      this.activeSolvedDragHandler = null;
    }
    if (this.activeLabelDragHandler) {
      this.activeLabelDragHandler.deactivate();
      this.activeLabelDragHandler = null;
    }
  }

  private handleToolSelect(toolId: ToolId | null): void {
    // While a create-feature dialog has the toolbar pinned, sketch editing is
    // suspended and there is no active sketch — the tools are shown but inert.
    if (this.keepToolbar && !this.activeSketchInfo) {
      return;
    }
    if (!toolId && this.activeDrawingTool?.handleEscape?.()) {
      return;
    }
    // First Escape in a solved sketch closes the dimension value input or
    // disarms the two-pick dimension tool before anything else folds.
    if (!toolId && this.solvedToolbar.handleEscape()) {
      return;
    }

    if (toolId !== 'image') {
      // Any other tool (or none) ends a re-open: the next Image places a new picture.
      this.imageEditTarget = null;
      this.imageEditPending = false;
    }

    if (this.activeDrawingTool) {
      this.deactivateDrawingTool();
    }

    // Project and Intersect share the projection service; switching between
    // them re-arms it under the other op.
    if (SketchToolbarService.isProjectionTool(this.toolbar.activeTool) && toolId !== this.toolbar.activeTool) {
      this.projectionService.exit();
    }
    const previousOp = this.toolbar.activeTool ? this.opServices[this.toolbar.activeTool] : undefined;
    if (previousOp && this.toolbar.activeTool !== toolId) {
      previousOp.exit();
    }

    this.toolbar.setActiveTool(toolId);

    if (!toolId || !this.activeSketchInfo) {
      if (!toolId && this.activeSketchInfo) {
        this.activateDragHandler();
      }
      return;
    }

    // The op dialogs (fillet, offset) keep the drag/hover handlers active —
    // picking IS the input.
    const opService = this.opServices[toolId];
    if (opService) {
      this.activateDragHandler();
      opService.enter();
      return;
    }

    this.deactivateDragHandler();

    // Project and Intersect pick solid edges and faces, so they leave sketch
    // editing (the camera unlocks from the sketch normal) while keeping this
    // sketch as the statement's destination.
    if (SketchToolbarService.isProjectionTool(toolId)) {
      this.projectionService.enter(this.activeSketchInfo.sourceLocation, toolId);
      return;
    }

    const tool = this.createTool(toolId, this.activeSketchInfo.plane, this.viewer.currentSceneObjects, this.activeSketchInfo.sketchObj.id!);
    if (!tool) {
      // A tool unavailable in this sketch mode (bezier/text in a solved
      // sketch) — don't leave its button stuck armed with no tool behind it.
      this.toolbar.setActiveTool(null);
      this.activateDragHandler();
      return;
    }

    tool.activate();
    this.activeDrawingTool = tool;
    if (tool.docksDialog) {
      this.onOpDialogToggle?.(true);
    }
  }

  /** Drop the active drawing tool, giving the sketch dialog its dock back if the tool took it. */
  private deactivateDrawingTool(): void {
    const tool = this.activeDrawingTool;
    if (!tool) {
      return;
    }
    tool.deactivate();
    this.activeDrawingTool = null;
    if (tool.docksDialog) {
      this.onOpDialogToggle?.(false);
    }
  }

  /** Transient toast under the navbar (mirrors main.ts's edit-refusal toast). */
  private showOpMessage(message: string): void {
    if (!this.opMessageToast) {
      this.opMessageToast = document.createElement('div');
      // Below the constraint mini bar (top-[106px]) so refusals don't cover it.
      this.opMessageToast.className = 'absolute top-[152px] left-[calc(50%+var(--fluidcad-scene-left,0px)/2)] -translate-x-1/2 z-[1003] max-w-[440px] '
        + 'bg-base-100 border border-base-300 text-base-content rounded-lg px-3 py-2 text-xs leading-snug shadow-md';
      this.container.appendChild(this.opMessageToast);
    }
    this.opMessageToast.textContent = message;
    this.opMessageToast.classList.remove('hidden');
    if (this.opMessageTimer !== null) {
      window.clearTimeout(this.opMessageTimer);
    }
    this.opMessageTimer = window.setTimeout(() => {
      this.opMessageTimer = null;
      this.opMessageToast?.classList.add('hidden');
    }, 4000);
  }

  private lookAlongSketchNormal(): void {
    if (this.activeSketchInfo) {
      this.viewer.lookAlongSketchNormal(this.activeSketchInfo.plane);
    }
  }
}
