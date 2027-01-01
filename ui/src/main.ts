import { Viewer, type SelectedEntity } from './viewer';
import { HttpEngineClient } from './http-engine-client';
import { EngineFacilities } from './engine-facilities';
import { ShapePropertiesModal } from './ui/shape-properties-modal';
import { SetMaterialDialog } from './ui/set-material-dialog';
import { SetAppearanceDialog } from './ui/set-appearance-dialog';
import { SelectionInfoOverlay } from './ui/selection-info-overlay';
import { TimelinePanel } from './ui/timeline-panel';
import { iconUrl } from './ui/icon-url';
import { PartsPanel } from './ui/parts-panel';
import { JointsPanel } from './ui/joints-panel';
import { ConnectorsPanel } from './ui/connectors-panel';
import { parseDensityPreference, setDensityPreference } from './ui/density';
import { onInputModeChange, parsePenModePreference, penModePreference, setPenModePreference, type PenModePreference } from './input/input-mode';
import { DragReadout } from './ui/drag-readout';
import { ANIMATE_WORKSPACE, AnimateBar } from './ui/animate-bar';
import { ParamsPanel } from './ui/params-panel';
import { openConfigurationsGrid } from './ui/configurations-grid-dialog';
import { ParamEditorDialog } from './ui/param-editor-dialog';
import { PropertyEditorDialog } from './ui/property-editor-dialog';
import { ExportDialog, exportBaseName, type ExportTarget } from './ui/export-dialog';
import { BreakpointIndicator } from './ui/breakpoint-indicator';
import { ErrorBanner } from './ui/error-banner';
import { EngineSuspectBanner } from './ui/engine-suspect-banner';
import { LoadingOverlay } from './ui/loading-overlay';
import { FileImporter } from './ui/file-importer';
import { TopBar } from './ui/top-bar';
import type { TopBarAction } from './ui/top-bar-actions';
import { ShareDialog } from './ui/share-dialog';
import { PublishDialog } from './ui/publish/publish-dialog';
import { PublishState } from './ui/publish/publish-state';
import { PanelRail } from './ui/panel-rail';
import { TreePanelState } from './ui/tree-panel-state';
import { isTabletMode } from './ui/layout-class';
import { DEFAULT_PARAMS_FILE, GlobalParamsPanel } from './ui/global-params-panel';
import {
  createProjectFile, fetchFileKinds, listProjectFiles, openDocumentFile, rawProjectFileUrl, readProjectFile, writeProjectFile,
} from './editor/editor-api';
import { FileKinds } from './editor/file-kinds';
import { Navbar } from './ui/navbar';
import { TOOLBAR_BTN_BASE, TOOLBAR_BTN_LABEL } from './ui/toolbar-styles';
import { AssemblyToolbar } from './ui/assembly-toolbar';
import { InsertPartDialog } from './ui/insert-part/insert-part-dialog';
import { PartPickerDialog } from './ui/insert-part/part-picker-dialog';
import { EditParamsDialog } from './ui/edit-params-dialog';
import { EditorHistoryState } from './ui/editor-history-state';
import { HISTORY_SHORTCUTS, HistoryToolbar } from './ui/history-toolbar';
import { ShortcutManager } from './ui/shortcut-manager';
import { QuickFindPins } from './ui/quick-find/quick-find-pins';
import { QuickFindPopover } from './ui/quick-find/quick-find-popover';
import { toolIndex } from './ui/quick-find/tool-index';
import { SelectionContextMenu } from './interactive/selection-menu';
import { ProjectionPickService } from './interactive/projection-pick-service';
import { SketchToolbarService } from './interactive/sketch-toolbar-service';
import { ModifyPickService } from './interactive/modify-pick/modify-pick-service';
import { ExtrudeFeatureService } from './interactive/create-feature/extrude-service';
import { RibFeatureService } from './interactive/create-feature/rib-service';
import { HoleFeatureService } from './interactive/create-feature/hole/hole-service';
import { RevolveFeatureService } from './interactive/create-feature/revolve-service';
import { SweepFeatureService } from './interactive/create-feature/sweep-service';
import { LoftFeatureService } from './interactive/create-feature/loft-service';
import { WrapFeatureService } from './interactive/create-feature/wrap-service';
import { HelixFeatureService } from './interactive/create-feature/helix-service';
import { IntersectionCurveFeatureService } from './interactive/create-feature/intersection-curve-service';
import { ProjectedCurveFeatureService } from './interactive/create-feature/projected-curve-service';
import { OffsetCurveFeatureService } from './interactive/create-feature/offset-curve-service';
import { FillFeatureService } from './interactive/create-feature/fill-service';
import { DeleteFaceFeatureService } from './interactive/create-feature/delete-face-service';
import { OffsetSurfaceFeatureService } from './interactive/create-feature/offset-surface-service';
import { BridgeFeatureService } from './interactive/create-feature/bridge-service';
import { RepeatFeatureService } from './interactive/create-feature/repeat-service';
import { CopyFeatureService } from './interactive/create-feature/copy-service';
import { MirrorFeatureService } from './interactive/create-feature/mirror-service';
import { RotateFeatureService } from './interactive/create-feature/rotate-service';
import { TranslateFeatureService } from './interactive/create-feature/translate-service';
import { SplitFeatureService } from './interactive/create-feature/split-service';
import { ConnectorFeatureService } from './interactive/create-feature/connector-service';
import { BooleanFeatureService } from './interactive/create-feature/boolean-service';
import { ColorFeatureService } from './interactive/create-feature/color-service';
import { CompositeCurveFeatureService } from './interactive/create-feature/composite-curve-service';
import { ThickenFeatureService } from './interactive/create-feature/thicken-service';
import { SheetMetalRulesService, SHEET_METAL_RULES_ROW } from './interactive/create-feature/sheet-metal-rules-service';
import { SheetMetalToolLock } from './interactive/create-feature/sheet-metal-tool-lock';
import { FLAT_WORKSPACE } from './interactive/flat-view/flat-view-pane';
import { HTML_PAGE_WORKSPACE, HTML_WORKSPACE, HtmlPageWorkspace, HtmlViewWorkspace } from './workspace/html-view-workspace';
import { FlatViewService } from './interactive/flat-view/flat-view-service';
import { WorkspaceHost } from './workspace/workspace-host';
import { ModelBuilds } from './workspace/model-builds';
import { commandRegistry } from './workspace/commands';
import { ContributedWorkspaces } from './workspace/contributed-workspaces';
import { PackageDataClient } from './workspace/package-data-client';
import { DocumentWorkspaces } from './workspace/document-workspaces';
import { DrawingMode } from './interactive/sheet-view/drawing-mode';
import { DrawingRail } from './interactive/sheet-view/drawing-rail';
import { SHEET_WORKSPACE, SheetWorkspace } from './interactive/sheet-view/sheet-workspace';
import { SheetExportDialog } from './ui/sheet-export-dialog';
import { SheetEdits } from './interactive/sheet-view/sheet-edits';
import { SheetAnnotations } from './interactive/sheet-view/sheet-annotations';
import { SheetSections } from './interactive/sheet-view/sheet-sections';
import { AnnotationPropertiesPanel } from './interactive/sheet-view/annotation-properties-panel';
import { NoteEntryPopover } from './ui/note-entry-popover';
import { ViewPropertiesPanel } from './interactive/sheet-view/view-properties-panel';
import { InsertViewPanel } from './interactive/sheet-view/insert-view-panel';
import { SheetSettingsPopover } from './ui/sheet-settings-popover';
import { CreateDrawingDialog } from './ui/create-drawing-dialog';
import * as drawingEditsApi from './api/drawing-edits';
import { getPartCatalogFiles, scanPartCatalogFile, type CatalogPart } from './api/part-catalog';
import { PartThumbnailRenderer } from './ui/insert-part/part-thumbnails';
import { PackageToolbar } from './workspace/package-toolbar';
import { PrintHost } from './workspace/print-host';
import type { WorkspaceHandle } from './workspace/workspace';
import { TabFeatureService, type TabPlace } from './interactive/create-feature/tab-service';
import { FlangeFeatureService } from './interactive/create-feature/flange-service';
import { ContourFlangeFeatureService } from './interactive/create-feature/contour-flange-service';
import { LoftedFlangeFeatureService } from './interactive/create-feature/lofted-flange-service';
import { RipMarkerOverlay } from './interactive/create-feature/rip-marker-overlay';
import { HemFeatureService } from './interactive/create-feature/hem-service';
import { CutoutFeatureService } from './interactive/create-feature/cutout-service';
import { UnbendFeatureService } from './interactive/create-feature/unbend-service';
import { RebendFeatureService } from './interactive/create-feature/rebend-service';
import { FlangeSpanOverlay } from './interactive/create-feature/flange-span-overlay';
import { BendFeatureService } from './interactive/create-feature/bend-service';
import { BendSideOverlay } from './interactive/create-feature/bend-side-overlay';
import { JogFeatureService } from './interactive/create-feature/jog-service';
import { PlaneFeatureService } from './interactive/create-feature/plane-service';
import { isPlaneStatementRow } from './interactive/create-feature/plane-bases';
import { FinishSketchButton } from './interactive/create-feature/finish-sketch-button';
import { FeatureCatalogDialogs } from './interactive/create-feature/schema/feature-catalog-dialogs';
import { ToolMenu } from './interactive/create-feature/tool-menu';
import { ToolbarPins } from './ui/toolbar-pins';
import { SchemaFeatureService } from './interactive/create-feature/schema/schema-feature-service';
import { PartToolButton } from './interactive/create-feature/part-tool';
import { ActivePartTracker } from './interactive/active-part-tracker';
import { SolidPickSelection } from './interactive/solid-pick';
import { MeasureController } from './ui/measure/measure-controller';
import { captureScreenshot, captureScreenshotMulti, ScreenshotPng } from './screenshot';
import { ScreenshotShapeFraming } from './screenshot-shape-framing';
import { LiveHighlight } from './scene/live-highlight';
import { RenderedInstance, SerializedAssembly, SerializedAssemblyConnector, SerializedAssemblyInstance, SerializedAssemblyMate, SerializedAssemblyRelation } from './types';
import { onThemeChange } from './scene/theme-colors';
import { engineFetch, engineTransport, type EngineStream } from './engine-transport/engine-transport';
import { fetchWorkspaceCatalog, listHtmlViews, packageUiUrl, workspaceAssetUrl, queryProvider, reportHtmlView, showHtmlFile, showHtmlViewAgain } from './api';
import { loadPreferences, savePreference, savePreferenceNow, resetPreferences, gotoSource, parseFeatureAt, addBreakpoint, pauseAfterStatement, removeFeature, setSketchClosed, applyInstancePose, renameInstance, setInstanceTransparency, getInstancePoseExpressions, getScopeVariables, setActivePartProvider, explainSelection, getEngineInfo, getEngineVersion, applyAssemblyConnectorCopy, restartEngine, getGlobalParams, setGlobalParam, EVERY_SOLID, type PauseAfterResult, type ShapeSelection, type UserPreferences } from './api';
import { SceneIndex } from './helpers/scene-index';
import { setActivePartLocationProvider, isRollbackViewTruncated, sourceLocKey, findActiveSketch, isHideableRow } from './helpers/scene-utils';
import { renderVersions } from './render-versions';
import { consumedReveal } from './interactive/create-feature/consumed-reveal';
import { AssemblyGizmoDriver } from './interactive/gizmo/assembly-gizmo-driver';
import { AssemblyMoveTool } from './interactive/assembly-move/move-tool';
import { GeneratedDialog, type GeneratedEditTarget } from './interactive/generated/generated-dialog';
import { GeneratedDefinitionsMenu } from './interactive/generated/generated-menu';
import type { GeneratedDefinition } from './interactive/generated/generated-definition';
import { previewScene } from './interactive/generated/preview-scene';
import { PreviewTokens } from './interactive/generated/preview-tokens';
import { AssemblyPoseWrites } from './scene/assembly-pose-writes';
import { SectionViewService } from './interactive/section-view/section-view-service';
import { AssemblyMateService } from './interactive/assembly-mate/mate-service';
import { MateAnchorRail } from './interactive/assembly-mate/mate-anchor-rail';
import { AssemblyRelationService } from './interactive/assembly-relation/relation-service';
import { AssemblyReplicateService } from './interactive/assembly-replicate/replicate-service';
import { normalizeAssemblyPayload } from './scene/assembly-payload';
import { seedHasMates } from './interactive/assembly-replicate/replicate-columns';
import { ConnectorPropsEditor } from './interactive/assembly-mate/connector-props-editor';
import { AssemblyConnectorService } from './interactive/assembly-connector/connector-service';
import { AssemblyConnectorCopyService } from './interactive/assembly-connector-copy/copy-service';
import { TextEditService } from './interactive/create-feature/text-edit-service';
import { FeatureDialogRegistry } from './interactive/feature-dialog-registry';
import { PartFeatureDialogs } from './interactive/part-feature-dialogs';
import type { ConnectorData, SceneObjectRender, UIConfigurations, UIParamDefinition } from './types';
import { ICON_CLOUD_UPLOAD, ICON_DRAWING, ICON_LIST_TREE, ICON_PACKAGE, ICON_SEARCH, ICON_SHARE, ICON_TRASH, ICON_UNDO } from './ui/icons';
import { HubPanelState } from './ui/hub/hub-panel-state';
import { escapeHtml } from './ui/expression-core';
import { applyPreferences, viewerSettings } from './scene/viewer-settings';
import { applyEditorPreferences } from './editor/editor-prefs';
import { SettingsModal } from './ui/settings';
import { applyNewProjectPreferences } from './ui/settings/new-project-defaults';
import { applyEnginePreferences } from './ui/settings/engine-settings';
import { applyGlobalMaterialsPreferences } from './ui/settings/global-materials';
import { applyPackagePreferences, packageSettings } from './ui/settings/package-settings';
import { agentSettings, applyAgentPreferences, rememberEffort, rememberModel } from './ui/settings/agent-settings';
import { HttpChatClient } from './ui/chat/chat-client';
import type { ChatPanel } from './ui/chat/chat-panel';
import { DesktopAgentPanel } from './ui/desktop-agent-panel';
import { viewportCaptureSize } from './ui/chat/markup';
import { isChatComposer } from './editable-target';
import { HttpHubClient, HttpPackagesClient, HttpPublishClient, ProjectUiStateClient, recompute, fetchMeshes, exportSheet, renameMessage, type RenameResult } from './api';
import { MeshCache, meshCache } from './scene/mesh-cache';
import { SceneMeshes } from './scene/scene-meshes';
import { SceneTimings } from './scene/scene-timings';
import { ServerInbox } from './scene/server-inbox';
import { PackagesState } from './ui/packages/packages-state';
import { ProjectPackagesDialog } from './ui/packages/project-packages-dialog';
import { PackageConsentDialog } from './ui/packages/package-consent-dialog';
import { HubPanel } from './ui/hub/hub-panel';
import { LeftSlot, type LeftSlotOccupant } from './ui/left-slot';
import { HubTargetMemories } from './ui/hub/hub-install-control';
import { HubMissingInstall } from './ui/hub/hub-missing-install';
import { ExternalLinks } from './ui/external-links';
import { sceneUnit } from './units/scene-unit';
import { describeMateFailure } from './ui/mate-failure-text';
import { sceneDocument } from './units/scene-document';
import type { LengthUnit } from './units/units';
import { keptPage, keptProject } from './project/kept-project';
import { canCaptureDesktopWindow, captureDesktopWindow, deliverFile, desktop, installDesktopMenu, type DesktopMenuHandlers } from './desktop';
import { BugReportClipboard, BugReportPanel } from './ui/bug-report/bug-report-panel';
import { BugReportEnvironment } from './ui/bug-report/bug-report';
import { ConfigurationExport } from './ui/export-configurations';
import type { EditorSurface } from './editor';

const container = document.getElementById('fluidcad-viewer') || document.body;

/**
 * Whether this page hosts the code editor. `?editor=0` is the explicit switch
 * the hub's embedded viewer uses; an iframe is the implicit one, since a page
 * embedded in another host must not fight it for the same buffer (`docs/desktop/05-editor-surface-design.md`).
 */
const editorSurfaceEnabled =
  new URLSearchParams(window.location.search).get('editor') !== '0' &&
  window.parent === window;

let editorSurface: EditorSurface | null = null;
/** The file the scene last rendered from, held for a late-arriving surface. */
let editorSceneFile: string | null = null;
/** The engine said that it renders nothing for now (`render-held`). */
let isRenderHeld = false;
let editorSurfaceStarted = false;
/**
 * Actions that arrived before the surface finished loading — a menu command
 * fired in the first seconds, typically. They run in order once it is there,
 * rather than being dropped on the floor.
 */
const pendingEditorActions: ((surface: EditorSurface) => void)[] = [];

/** Run `action` against the editor, pulling it in first if it hasn't loaded. */
function withEditorSurface(action: (surface: EditorSurface) => void): void {
  if (editorSurface) {
    action(editorSurface);
    return;
  }
  pendingEditorActions.push(action);
  startEditorSurface();
}

/**
 * Fetch and attach the editor. Deferred until the scene is on screen: Monaco
 * plus the TypeScript service is ~11 MB of lazily-chunked JS, and none of it is
 * needed to look at a model. Nothing is lost by waiting — every edit the host
 * applies is triggered by a user action, which comes later still.
 */
function startEditorSurface(): void {
  if (editorSurfaceStarted || !editorSurfaceEnabled) {
    return;
  }
  editorSurfaceStarted = true;
  import('./editor').then(async ({ EditorSurface }) => {
    editorSurface = await EditorSurface.install({
      container,
      send: sendToServer,
      setTabs: (tabs, activePath, currentModelPath, shownPath) => topBar.setTabs(tabs, activePath, currentModelPath, shownPath),
      setProjectName: (name) => topBar.setProjectName(name),
      unsaved: kept ? {
        keeper: kept.drafts,
        onRestored: (paths) => void projectUi!.then((ui) => ui.tellRestored(paths)),
        onClashes: (clashes) => void projectUi!.then((ui) => ui.showClashes(clashes)),
        ask: async (clash) => (await projectUi!).settle(clash),
      } : undefined,
      isRenderHeld: () => isRenderHeld,
      onEditRefused: (message) => showToast(message),
      onCreateDrawing: (absPath) => openCreateDrawing(absPath),
      // A document's tab opens its kind's workspace: one of the workspace host's, in
      // the model's place — an `.html` file's page, shown however the tab was
      // activated, its code beside it on a jump to it — or beside the model
      // the document is about, which the server renders first (a package's
      // document); or, a `*.params.js` file, the Parameters column, which is
      // the page's own and opens only on a tab click or a quick-open pick.
      // The host is told either way, so it leaves the last document. The
      // page in the model's place makes its tab the one the main area shows.
      onOpenDocument: (absPath, kind, activation) => {
        if (documentWorkspaces.open(absPath, kind)) {
          return true;
        }
        if (kind.workspace === 'parameters' && activation.reveal === undefined) {
          globalParamsPanel.showFile(absPath);
        }
        return false;
      },
      onLeaveDocument: () => {
        documentWorkspaces.leave();
        // A drawing still the scene under the page that left: its sheet is back.
        drawingMode.resume();
      },
      // A model renamed from its tab keeps the workspaces open beside it; a
      // picked file or a workspace's document renamed keeps the workspaces' picks.
      onFileRenamed: (fromAbsPath, toAbsPath) => {
        workspaceHost.handleFileRenamed(fromAbsPath, toAbsPath);
        contributedWorkspaces.picks.fileRenamed(fromAbsPath, toAbsPath);
      },
      slot: leftSlot,
      occupant: editorOccupant,
      initialOpen: editorPaneOpenOnArrival || editorPreferences.open,
      // Under touch only a press opens the pane (editor-touch.ts), and the
      // press may have come while the editor was loading, by any of its
      // routes: the rail's button, Ctrl+B, the desktop menu.
      initialOpenAsked: editorPaneOpenOnArrival,
      // Whether the pane opens at startup is a Settings choice, not the last
      // state the pane was left in — so nothing is saved here.
      onOpenChange: () => {
        // Ctrl+B, the desktop menu and the restored preference all land here,
        // so the rail's latch follows the pane however it was opened.
        panelRail.sync();
      },
    });
    if (editorSceneFile) {
      editorSurface.setSceneFile(editorSceneFile);
    }
    // Every change of a buffer, an undo and a redo among them, and a file read again from disk.
    // Once more after the change is through: the editor may move the step between its stacks after it tells.
    editorSurface.models.onContentChange(() => {
      editorHistory.refresh();
      queueMicrotask(() => editorHistory.refresh());
    });
    editorHistory.refresh();
    // The kinds came with the editor: a package's kind of document left unused is said now.
    tellRefusedFileKinds();
    editorSurface.onSocketOpen();
    const queued = pendingEditorActions.splice(0);
    for (const action of queued) {
      action(editorSurface);
    }
  }).catch((err) => {
    console.warn('FluidCAD: the code editor could not be loaded:', err);
    historyToolbar.editorFailed();
  });
}

// A project with nothing to render never emits `scene-rendered`, so the
// editor must not depend on one to exist.
setTimeout(startEditorSurface, 3000);

/**
 * Toggle the editor pane from the keyboard. Deliberately *not* registered
 * through `ShortcutManager`: that one matches bare-letter chords and is only
 * enabled inside sketch mode, while this has to work everywhere — including
 * from inside the editor, which is how you close the pane you are typing in.
 */
if (editorSurfaceEnabled) {
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'b') {
      // Typing to the agent never moves the panels under it.
      if (isChatComposer(e.target)) {
        return;
      }
      e.preventDefault();
      toggleEditorPane();
    }
  });
}

/**
 * The menu's Code editor item. The surface may not have arrived yet — a click
 * that lands first pulls it in and opens it, rather than doing nothing.
 */
function toggleEditorPane(): void {
  if (editorSurface) {
    editorSurface.toggle();
    return;
  }
  startEditorSurface();
  editorPaneOpenOnArrival = true;
}
let editorPaneOpenOnArrival = false;
let pendingShowBuildTimings = false;

/**
 * The left slot beside the rail: the code editor and the Hub panel take
 * turns in it (H11 decision 5), at one shared width — the `editorWidth`
 * preference, saved when the user drags the slot's edge.
 */
const leftSlot = new LeftSlot({ onResize: (width) => savePreference('editorWidth', width) });
/**
 * The editor's place in the slot, there before the editor has loaded:
 * another panel taking the slot closes the pane, or, while it is still
 * loading, cancels an open that was asked for.
 */
const editorOccupant: LeftSlotOccupant = {
  close: () => {
    editorPaneOpenOnArrival = false;
    editorSurface?.setOpen(false);
  },
};
leftSlot.register(editorOccupant);

const loadingOverlay = new LoadingOverlay(container);
const engineClient = new HttpEngineClient();
const viewer = new Viewer('fluidcad-viewer', engineClient);

onThemeChange(() => viewer.rebuildSceneMesh());

// Edge materials read the tangent-edge style when they are built, so a
// change to the setting re-meshes the scene the way a theme change does.
let dimTangentEdges = viewerSettings.current.dimTangentEdges;
viewerSettings.subscribe((s) => {
  if (s.dimTangentEdges !== dimTangentEdges) {
    dimTangentEdges = s.dimTangentEdges;
    viewer.rebuildSceneMesh();
  }
});

// Whether the editor pane opens at startup, read before the surface is loaded
// so a session that had it open comes back with it open.
const editorPreferences = { open: false };

/**
 * The pen mode switch as the server last had it or was last sent it: the
 * switch is saved when the user flips it, and only then. Null until the
 * saved preferences have arrived: the page stands on the switch the last
 * page kept until then, which is not news to save, and what arrives has the
 * last word.
 */
let savedPenMode: PenModePreference | null = null;
// The switch is the viewport's button (ui/viewport-chrome.ts), which knows
// nothing of preferences; this is where a flip of it is saved. The mode
// coming on by itself at the first pen contact leaves the choice at Auto,
// and saves nothing.
onInputModeChange(() => {
  const choice = penModePreference();
  if (savedPenMode !== null && choice !== savedPenMode) {
    savedPenMode = choice;
    savePreference('penMode', choice);
  }
});

/**
 * Apply a full preference set to the page: at startup, and again after the
 * Settings dialog resets everything — the same routine, so a reset leaves
 * the page exactly as a fresh start would.
 */
function applyLoadedPreferences(prefs: UserPreferences): void {
  // The server pre-applies the saved theme when it serves index.html;
  // re-setting the same value would still fire the theme MutationObserver
  // and trigger a needless full scene re-mesh.
  if (document.documentElement.getAttribute('data-theme') !== prefs.theme) {
    document.documentElement.setAttribute('data-theme', prefs.theme);
  }
  // The page began on the density it could tell by itself (the one the
  // server wrote beside the theme, or the device's); the saved choice has
  // the last word. A server from before the setting sends none, and the
  // page keeps what it has.
  if (prefs.uiDensity !== undefined) {
    setDensityPreference(parseDensityPreference(prefs.uiDensity));
  }
  // Pen mode likewise: the page began on the switch the last page of this
  // origin kept, and the saved one has the last word (as above, a server
  // from before the setting sends none).
  if (prefs.penMode !== undefined) {
    savedPenMode = parsePenModePreference(prefs.penMode);
    setPenModePreference(savedPenMode);
  } else {
    savedPenMode = penModePreference();
  }
  applyPreferences(prefs);
  applyEditorPreferences(prefs);
  applyNewProjectPreferences(prefs);
  applyEnginePreferences(prefs);
  applyGlobalMaterialsPreferences(prefs);
  applyPackagePreferences(prefs);
  applyAgentPreferences(prefs);
  toolbarPins.set(prefs.toolbarTools ?? [], prefs.toolbarPackages ?? []);
  quickFindPins.set(prefs.quickFindPins ?? null);
  pendingShowBuildTimings = !!prefs.showBuildTimings;
  if (currentRail?.kind === 'part') {
    currentRail.timeline.setShowBuildTimings(pendingShowBuildTimings);
  }
  measureController.applyPreferences(prefs);
  editorPreferences.open = prefs.editorOpen === true;
  // The saved width is the slot's until the editor has loaded; from then on
  // the width on screen stands, and a reset reaches it on the next load.
  if (!editorSurface) {
    leftSlot.setWidth(typeof prefs.editorWidth === 'number' ? prefs.editorWidth : 420);
  }
}

loadPreferences().then((prefs) => {
  if (prefs) {
    applyLoadedPreferences(prefs);
  }
});

// ---------------------------------------------------------------------------
// UI components
// ---------------------------------------------------------------------------

const shapePropertiesModal = new ShapePropertiesModal(container, engineClient);
// Materials are managed globally in Settings → Materials (the dialog is
// built further down; these handlers run only on a click). The part row's
// Set material… dialog re-reads the merged list every time it opens, and
// the server copies a picked global material into fluidcad.json itself.
const openMaterialSettings = () => settingsModal.show('materials');
shapePropertiesModal.setManageMaterialsHandler(openMaterialSettings);
const setMaterialDialog = new SetMaterialDialog(container, engineClient, { onManage: openMaterialSettings });
// The look beside the substance: the same row menu's Set appearance… picks
// from the built-in appearance table (no server list to fetch).
const setAppearanceDialog = new SetAppearanceDialog(container, engineClient);
// The properties panel's whole-solid picker (single mode) — the copy dialog
// shares the component in multiple mode for its targets slot.
const propertiesSolidPick = new SolidPickSelection(viewer);
// Its Part mode: every final solid of the selected part, highlighted together.
const propertiesPartPick = new SolidPickSelection(viewer, { multiple: true });
const selectionInfoOverlay = new SelectionInfoOverlay(container, engineClient);
const measureController = new MeasureController(
  container, engineClient, viewer,
  (handlers) => new SelectionContextMenu(container, 'fluidcad-measure-select-menu', handlers),
  {
    // The viewer owns the live instance poses (drags, mate drives, the
    // animate bar); the engine's own solve only knows the rest
    // configuration. Each measured entity carries the live one.
    poseOf: (instanceId) => {
      const pose = viewer.getAssemblyController()?.getInstancePose(instanceId);
      if (!pose) {
        return null;
      }
      return {
        position: { x: pose.position.x, y: pose.position.y, z: pose.position.z },
        quaternion: { x: pose.quaternion.x, y: pose.quaternion.y, z: pose.quaternion.z, w: pose.quaternion.w },
      };
    },
    instanceLabel: (instanceId) => findInstance(instanceId)?.name ?? null,
  },
);
measureController.onNotice = (message) => showToast(message);
viewer.referenceImage.onStatus = (message) => {
  if (message) {
    showToast(message);
  }
};
// The whole-assembly export ships the same live poses measure does — the
// viewer owns them, the engine's own solve only knows the rest configuration.
const exportDialog = new ExportDialog(container, engineClient, viewer.sceneContext, {
  instances: () => (lastAssemblyPayload?.instances ?? []).map(i => ({ instanceId: i.instanceId, name: i.name })),
  poseOf: (instanceId) => {
    const pose = viewer.getAssemblyController()?.getInstancePose(instanceId);
    if (!pose) {
      return null;
    }
    return {
      position: { x: pose.position.x, y: pose.position.y, z: pose.position.z },
      quaternion: { x: pose.quaternion.x, y: pose.quaternion.y, z: pose.quaternion.z, w: pose.quaternion.w },
    };
  },
  fileBaseName: () => exportBaseName(sceneDocument.current?.absPath ?? ''),
}, {
  // A drawing export opens on Top, or on the standard view the camera
  // clearly faces (`DrawingViews.facing`). The camera looks down its own
  // −Z, so its +Z axis in the world — the third column of its world
  // matrix — points from the model back to the eye.
  eyeDirection: () => {
    const camera = viewer.sceneContext.camera;
    camera.updateMatrixWorld();
    const m = camera.matrixWorld.elements;
    return { x: m[8], y: m[9], z: m[10] };
  },
});

/** The rendered file's `configurations()` table as its last render reported it — the export and share dialogs read it. */
let renderedConfigurations: UIConfigurations | null = null;
/** The rendered file's parameters as its last render reported them — what a chat's parameter card draws its controls from. */
let renderedParams: UIParamDefinition[] = [];
/** Told after every render: the Agent panel's parameter cards follow the model on screen. */
const modelParamsListeners = new Set<() => void>();
/** What the Agent points at with `show_user` (docs/agent-chat-plan.md §27), drawn over the model until it is cleared. */
const agentHighlight = new LiveHighlight(() => viewer.sceneContext);
/**
 * `?configuration=Name` — a link that opens on a `configurations()` row.
 * Selected once, on the first render of a file, when that render shows
 * another row; the server falls back to Default (with a notice) on a name
 * the file does not declare.
 */
let urlConfiguration: string | null = new URLSearchParams(window.location.search).get('configuration');
function selectUrlConfiguration(absPath: string | undefined): void {
  if (urlConfiguration === null || !absPath) {
    return;
  }
  const wanted = urlConfiguration;
  urlConfiguration = null;
  if (wanted !== (renderedConfigurations?.active ?? 'Default')) {
    engineClient.selectConfiguration(wanted);
  }
}

// Built detached: it is a section of the part rail's docked column, and that
// column is torn down and rebuilt on every part/assembly swap. Owning the
// panel here is what carries the parameter values, their groups' collapse
// state and the section's own across those rebuilds — buildPartRail() mounts
// this same instance into whichever column is current.
const paramEditorDialog = new ParamEditorDialog(container);
const propertyEditorDialog = new PropertyEditorDialog(container);
const paramsPanel = new ParamsPanel(null, engineClient, paramEditorDialog, 'part', propertyEditorDialog);
const assemblyParamEditor = new ParamEditorDialog(container, 'assembly');
const assemblyParamsPanel = new ParamsPanel(null, engineClient, assemblyParamEditor, 'assembly');
// Both panels' configuration bands prompt over the scene with the other
// dialogs; deleting a row asks through the confirm the destructive flows
// use, and a refused value write, ↺ or Delete reads as a toast.
for (const panel of [paramsPanel, assemblyParamsPanel]) {
  panel.dialogHost = container;
  panel.confirmDelete = (name) => confirmDialog({
    title: 'Delete configuration',
    icon: ICON_TRASH,
    message: `Delete the configuration ${name}? Its row is removed from the configurations() table.`,
    confirmLabel: 'Delete',
    danger: true,
  });
  panel.confirmGridDelete = (name) => confirmDialog({
    title: 'Delete configuration',
    icon: ICON_TRASH,
    message: `Delete the configuration ${name}? It is removed from the configurations() table when you apply the grid.`,
    confirmLabel: 'Delete',
    danger: true,
  });
  panel.onError = (message) => showToast(message);
  // Manage… opens the table grid over the scene, its header noting the document's length unit.
  panel.openGrid = (opts) => openConfigurationsGrid(container, { ...opts, unit: sceneUnit.current });
}

// ---------------------------------------------------------------------------
// Left-rail abstraction. The same DOM container hosts either the part-design
// rail (TimelinePanel, History + Shapes + Parameters) or the assembly rail
// (PartsPanel + JointsPanel + the AnimateBar panel). `ensureRailFor(kind)` swaps them
// when the current scene's `sceneKind` changes.
// ---------------------------------------------------------------------------

/**
 * Whether that column is open. Kept here and not in the panels, which are
 * rebuilt with every swap: each new one is mounted into this and comes up as
 * the last one was left.
 */
const treePanel = new TreePanelState(() => {
  panelRail.sync();
  // A drawing's sheet keeps clear of the column while it shows.
  sheetPanelChanged?.();
});
/** Tells the sheet pane that the column opened or closed; null until the pane is on the page. */
let sheetPanelChanged: (() => void) | null = null;

type LeftRail =
  | { kind: 'part'; timeline: TimelinePanel }
  // A drawing's column: its Sheets list over the timeline of its sheets and views.
  | { kind: 'drawing'; rail: DrawingRail }
  | { kind: 'assembly'; parts: PartsPanel; connectors: ConnectorsPanel; joints: JointsPanel; dragReadout: DragReadout; animateWorkspace: WorkspaceHandle<AnimateBar>; instanceVisibility: Map<string, boolean> };

let currentRail: LeftRail | null = null;

const fileImporter = new FileImporter(container, {
  showLoading: (text) => loadingOverlay.show(text),
  hideLoading: () => loadingOverlay.hide(),
  // The import writes a load() into the open model, and load() is part
  // design: said here, before the picker, and held to by the server.
  refusal: () => {
    const doc = sceneDocument.current;
    if (!doc) {
      return 'Open a part first: a STEP file is imported into the part that is open.';
    }
    if (doc.kind === 'assembly') {
      return 'A STEP file is imported into a part, not an assembly. Open a part, import the file there, then insert that part into the assembly.';
    }
    if (doc.kind === 'drawing') {
      return 'A STEP file is imported into a part, not a drawing. Open a part and import the file there; the drawing draws that part.';
    }
    return null;
  },
});

// Always the live part-rail TimelinePanel — rebuilt (and re-wired) whenever
// the rail flips back from assembly to part mode.
let timelinePanel: TimelinePanel;

// The timeline's active part — one part is ALWAYS selected while the scene
// contains any (last part by default; a part-row click re-points it, no
// rollback), and it is the active part unless the user stepped out of it to
// the file's top level (a click on the active row). Creates whose inputs pin
// no other scope (pick-less sketch, standard plane/helix, features of
// sketches drawn at the top level) land inside the active part's callback
// body, or at the top level with none. Every apply-feature payload carries
// its location through the provider below.
const activePartTracker = new ActivePartTracker();
setActivePartProvider(() => activePartTracker.location);
// The Parameters panel's Part dropdown (and the Add dialog's, which opens on
// the panel's choice) list the same parts and default to the selected one —
// active or stepped out of, since a param() only lives in a part body — and a
// new param() lands in the chosen part's callback body.
const partChoices = () => ({ parts: activePartTracker.parts, selected: activePartTracker.selectedLocation });
paramsPanel.setPartProvider(partChoices);
paramEditorDialog.setPartProvider(partChoices);
propertyEditorDialog.setPartProvider(partChoices);
// The scene-utils scope helpers (findActiveObject & co.) read the same
// tracker: the "active" feature is the active part's last child — the top
// level's last statement once the user stepped out — so the viewer, sketch
// toolbar, timeline and pick services all follow the scope a timeline click
// chose instead of whatever part the file happens to end in.
setActivePartLocationProvider(() => activePartTracker.location);

function disposeRail(): void {
  if (!currentRail) return;
  if (currentRail.kind === 'part') {
    currentRail.timeline.dispose();
  } else if (currentRail.kind === 'drawing') {
    currentRail.rail.dispose();
  } else if (currentRail.kind === 'assembly') {
    currentRail.parts.dispose();
    currentRail.connectors.dispose();
    currentRail.joints.dispose();
    currentRail.dragReadout.dispose();
    currentRail.animateWorkspace.dispose();
  }
  currentRail = null;
}

// A create dialog holding a consumed sketch, plane or axis reveals it in the
// viewport for as long as it holds it (see the sketch, plane and axis slot
// controls); the registry hands the viewer the whole set whenever it changes.
consumedReveal.onChange = (keys) => viewer.setRevealed(keys);


function buildPartRail(): Extract<LeftRail, { kind: 'part' }> {
  const timeline = new TimelinePanel(
    container,
    engineClient,
    (shapeId) => viewer.highlightShape(shapeId),
    (shapeIds) => exportDialog.show(shapesExportTarget(shapeIds)),
    (shapeId, visible) => viewer.setShapeVisibility(shapeId, visible),
    (shapeId) => viewer.isShapeHidden(shapeId),
    (shapeId, opacity) => viewer.setShapeTransparency(shapeId, opacity),
    (shapeId) => viewer.getShapeTransparency(shapeId),
    () => viewer.resetAllTransparency(),
  );
  timeline.setShowBuildTimings(pendingShowBuildTimings);
  timeline.attachParams(paramsPanel);
  timelinePanel = timeline;
  wireTimelinePanel(timeline);
  treePanel.mount(timeline);
  return { kind: 'part', timeline };
}

/** A drawing's rail: the Sheets list and the timeline of its sheets and views, in the part rail's place. */
function buildDrawingRail(): Extract<LeftRail, { kind: 'drawing' }> {
  const rail = new DrawingRail(container, engineClient, {
    onSheet: (index) => drawingMode.showSheet(index),
    onRow: (rowId) => drawingMode.pickRow(rowId),
    onRowHover: (rowId) => drawingMode.hoverRow(rowId),
    onRenameAnswer: showRenameAnswer,
    onWidthChange: () => panelRail.sync(),
    // The mouse's edits of the drawing (SheetEdits): each one request, one step of the editor's history.
    onRemove: (rowId) => void sheetEdits.remove(rowId),
    onReattach: (rowId) => {
      sheetEdits.cancelTool();
      sheetSections.cancelTool();
      sheetAnnotations.reattach(rowId);
    },
    // Crop and Break of a view's menu: the view is the picked row, and the tool draws on it.
    onTrim: (tool, rowId) => {
      sheetEdits.cancelTool();
      sheetAnnotations.cancelTool();
      drawingMode.pickRow(rowId);
      sheetSections.startTrim(tool, rowId);
    },
    onSheetAdd: (anchor) => void sheetEdits.addSheet(anchor),
    onSheetAction: (action, sheet, anchor) => void sheetEdits.sheetAction(action, sheet, anchor),
  });
  treePanel.mount(rail.timeline);
  return { kind: 'drawing', rail };
}

function buildAssemblyRail(): LeftRail {
  const visibility = new Map<string, boolean>();
  /**
   * Transparency… per instance: the last write, settled when its popover
   * closes, and a session count so a write settling after the popover was
   * reopened leaves the new session's preview alone.
   */
  const transparencyWrites = new Map<string, Promise<boolean>>();
  const transparencySessions = new Map<string, number>();
  let joints!: JointsPanel;
  const parts = new PartsPanel(
    container,
    (id) => {
      joints.setSelected(null);
      viewer.highlightInstance(id);
      toolSelectedInstanceId = id;
    },
    (id, visible) => {
      visibility.set(id, visible);
      viewer.setInstanceVisibility(id, visible);
      if (!visible) {
        measureController.dropInstance(id);
      }
    },
    (id) => {
      const inst = findInstance(id);
      if (inst?.sourceLocation) {
        gotoSource(inst.sourceLocation);
      }
    },
    (id, grounded) => {
      const inst = findInstance(id);
      // Occurrence-owned instances' statements live in the sub-assembly's
      // file, engine-owned ones are read-only, and a preview's rows are the
      // previewed code's — the panel hides these actions, this is the backstop.
      if (!ownsInsertStatement(inst)) return;
      updateInsertChain(inst.sourceLocation, { ground: grounded }, id);
    },
    (id, newName) => {
      const inst = findInstance(id);
      if (!ownsInsertStatement(inst)) return;
      void renameInsert(inst.sourceLocation, newName, inst.partName, id);
    },
    (id) => {
      const inst = findInstance(id);
      if (!ownsInsertStatement(inst)) return;
      // Drops the whole `insert(...)` statement, its `const` binding included;
      // the server sweeps every mate() and replicate() that referenced the
      // binding along with it (same path as the timeline's Remove).
      removeFeature(inst.sourceLocation, id);
    },
    // Occurrence header actions — the occurrence's own `insert(subAsm())`
    // chain lives in the OPEN file, so the same statement edits instances
    // use apply verbatim.
    {
      onShowInSource: (id) => {
        const occ = findOccurrence(id);
        if (occ?.sourceLocation) {
          gotoSource(occ.sourceLocation);
        }
      },
      onSetGround: (id, grounded) => {
        const occ = findOccurrence(id);
        if (!occ?.sourceLocation || occ.replica || previewScene.active) return;
        updateInsertChain(occ.sourceLocation, { ground: grounded }, id);
      },
      onRename: (id, newName) => {
        const occ = findOccurrence(id);
        if (!occ?.sourceLocation || occ.replica || previewScene.active) return;
        void renameInsert(occ.sourceLocation, newName, occ.assemblyName, id);
      },
      onDelete: (id) => {
        const occ = findOccurrence(id);
        if (!occ?.sourceLocation || occ.replica || previewScene.active) return;
        removeFeature(occ.sourceLocation, id);
      },
    },
    // Edit parameters — instance rows read control metadata off their part
    // template, occurrence headers carry their own; both merge into the
    // insert() statement's second argument.
    // A generated part's instance or a generated assembly's occurrence
    // opens its definition's dialog instead, previewing as it is edited.
    (kind, id) => {
      if (kind === 'instance') {
        const inst = findInstance(id);
        if (!ownsInsertStatement(inst)) return;
        const generated = GeneratedDialog.editTargetOf(inst);
        if (generated) {
          void openGeneratedEdit(generated.definition, generated.target);
          return;
        }
        const defs = lastPartTemplates.get(inst.partId)?.params;
        if (!Array.isArray(defs) || defs.length === 0) return;
        editParamsDialog.show({
          title: `${inst.name} — parameters`,
          subtitle: inst.partName,
          defs,
          currentValues: inst.paramValues ?? {},
          filePath: inst.sourceLocation.filePath,
          line: inst.sourceLocation.line,
          configuration: inst.configuration,
          configurations: lastPartTemplates.get(inst.partId)?.configurations,
          row: id,
        });
      } else {
        const occ = findOccurrence(id);
        if (!occ?.sourceLocation || occ.replica || previewScene.active) return;
        const generated = GeneratedDialog.editTargetOf(occ);
        if (generated) {
          void openGeneratedEdit(generated.definition, generated.target);
          return;
        }
        if (!occ.params?.length) return;
        editParamsDialog.show({
          title: `${occ.name} — parameters`,
          subtitle: occ.assemblyName,
          defs: occ.params,
          currentValues: occ.paramValues ?? {},
          filePath: occ.sourceLocation.filePath,
          line: occ.sourceLocation.line,
          configuration: occ.configuration,
          configurations: occ.configurations,
          row: id,
        });
      }
    },
    {
      // Replicate — a mated root record onto new targets (its statement is
      // the seed's file); replica rows edit/trim the replicate() statement.
      replicate: {
        canReplicate: (kind, id) => lastAssemblyPayload !== null && seedHasMates(lastAssemblyPayload, { kind, id }),
        onReplicate: (kind, id) => assemblyReplicateService.begin({ kind, id }),
        onEditReplicate: (kind, id) => {
          const record = findReplicateOf(kind, id);
          if (record) {
            assemblyReplicateService.beginEdit(record);
          }
        },
        onRemoveReplica: (kind, id) => {
          const record = findReplicateOf(kind, id);
          const row = kind === 'instance' ? findInstance(id)?.replica?.row : findOccurrence(id)?.replica?.row;
          if (!record || row === undefined) {
            return;
          }
          void assemblyReplicateService.removeReplica(record, row).then((result) => {
            if (!result.success && currentRail?.kind === 'assembly') {
              currentRail.dragReadout.flashError(result.reason ?? 'Could not remove the replica');
            }
          });
        },
      },
      // Transparency… — the slider fades the part through the viewer and
      // each release writes `.transparent(v)`. Display only: the render the
      // write triggers keeps every part where it is on screen.
      transparency: {
        open: (id) => {
          transparencySessions.set(id, (transparencySessions.get(id) ?? 0) + 1);
          transparencyWrites.delete(id);
          return viewer.getInstanceTransparency(id);
        },
        preview: (id, transparency) => viewer.previewInstanceTransparency(id, transparency),
        commit: (id, transparency) => {
          const inst = findInstance(id);
          // Occurrence-owned, engine-owned and replica rows never offer the item; backstop.
          if (!ownsInsertStatement(inst)) return;
          const write = setInstanceTransparency(inst.sourceLocation, transparency > 0 ? transparency : null, id)
            .then((result) => {
              if (!result.success && currentRail?.kind === 'assembly') {
                currentRail.dragReadout.flashError(result.reason ?? 'Could not set the transparency');
              }
              return result.success;
            });
          transparencyWrites.set(id, write);
        },
        end: (id) => {
          // A written value stays on screen until the render brings it; with
          // nothing written — or the write refused — the source's shows now.
          const write = transparencyWrites.get(id);
          const session = transparencySessions.get(id);
          transparencyWrites.delete(id);
          if (!write) {
            viewer.endInstanceTransparencyPreview(id, false);
            return;
          }
          void write.then((written) => {
            if (transparencySessions.get(id) === session) {
              viewer.endInstanceTransparencyPreview(id, written);
            }
          });
        },
      },
    },
  );
  joints = new JointsPanel(
    parts.getJointsHost(),
    (mateId) => {
      parts.setSelected(null);
      const mate = findMate(mateId);
      if (!mate) return;
      viewer.highlightMate(mate);
    },
    (id) => {
      const mate = findMate(id);
      if (mate?.sourceLocation) {
        gotoSource(mate.sourceLocation);
      }
    },
    (id) => {
      const mate = findMate(id);
      // Owned mates' statements live in the sub-assembly's file — the panel
      // hides Edit for these, this is the backstop.
      if (!mate?.sourceLocation || mate.owner || mate.replica) return;
      assemblyMateService.beginEdit(mate);
    },
    (_id) => { /* phase 06+ */ },
    (id) => {
      const mate = findMate(id);
      // Owned mates' statements live in the sub-assembly's file — the panel
      // hides Delete for these, this is the backstop.
      if (!mate?.sourceLocation || mate.owner || mate.replica || previewScene.active) return;
      // Drops the whole `mate(...)` statement.
      removeFeature(mate.sourceLocation, id);
    },
    {
      onAnimate: (id) => {
        const mate = findMate(id);
        if (!mate || (mate.type !== 'revolute' && mate.type !== 'slider')) return;
        const state = viewer.getAssemblyController()?.getMateDriveState(id);
        if (!state) {
          // A closure edge (the loop's redundant mate) has no follower of
          // its own to drive — the tree edges own the configuration.
          dragReadout.flashError('Mate closes a loop — animate one of its neighbours instead');
          return;
        }
        // The selected joints row + mate highlight say which mate is
        // animating; the bar itself carries no label.
        joints.setSelected(id);
        viewer.highlightMate(mate);
        animateWorkspace.open({ mateId: id, kind: state.kind, limits: mate.options?.limits });
      },
      // Relation rows: the two coupled joints highlight together; the ⋮
      // menu edits the statement in the relation dialog or drops it.
      onSelectRelation: (id) => {
        parts.setSelected(null);
        const relation = findRelation(id);
        if (!relation) return;
        viewer.highlightMates(relationMates(relation));
      },
      onShowRelationInSource: (id) => {
        const relation = findRelation(id);
        if (relation?.sourceLocation) {
          gotoSource(relation.sourceLocation);
        }
      },
      onEditRelation: (id) => {
        const relation = findRelation(id);
        if (!relation?.sourceLocation || relation.owner) return;
        assemblyRelationService.beginEdit(relation);
      },
      onDeleteRelation: (id) => {
        const relation = findRelation(id);
        if (!relation?.sourceLocation || relation.owner || previewScene.active) return;
        // Drops the whole `relation(...)` statement; nothing references it.
        removeFeature(relation.sourceLocation, id);
      },
    },
  );
  const dragReadout = new DragReadout(container);
  // The animate bar is the workspace of the host's bottom slot, for as long as
  // this rail lives: a joint row's Animate… opens it on that mate.
  const animateWorkspace = workspaceHost.register(ANIMATE_WORKSPACE, AnimateBar.module({
    getMateDriveState: (id) => viewer.getAssemblyController()?.getMateDriveState(id) ?? null,
    driveMateValue: (id, value) => {
      const out = viewer.getAssemblyController()?.driveMateValue(id, value);
      return out !== null && out !== undefined;
    },
    settle: () => viewer.getAssemblyController()?.refreshSolve(),
  }));
  // A drag's readout lifts above the open bar.
  dragReadout.setObstacle(() => workspaceHost.openElement('bottom'));
  assemblyParamsPanel.mount(parts.getParamsHost());
  assemblyParamsPanel.setVisible(true);
  // The assembly's own connectors, between Parts and Joints: a connector's
  // row opens the connector dialog on it, a copy's row the Copy dialog on
  // the statement that made it; the eye hides a gizmo by label.
  const connectors = new ConnectorsPanel(parts.getConnectorsHost(), {
    // While a dialog is picking, a row is a pick (no gizmo to hunt for
    // under a coincident part connector).
    onPick: (connector) => {
      if (assemblyConnectorCopyService.isPicking) {
        assemblyConnectorCopyService.pickWorldConnector(connector.connectorId);
        return;
      }
      if (assemblyMateService.isPicking) {
        assemblyMateService.pickWorldConnector(connector.connectorId);
        return;
      }
      if (assemblyReplicateService.isPicking) {
        assemblyReplicateService.pickWorldConnector(connector.connectorId);
      }
    },
    onEdit: (connector) => void assemblyConnectorService.edit(connector),
    onEditCopy: (copy) => void editAssemblyConnectorCopy(copy),
    onCopy: (connector) => assemblyConnectorCopyService.enterWithConnector(connector.connectorId),
    onShowInSource: (connector) => {
      if (connector.sourceLocation) {
        gotoSource(connector.sourceLocation);
      }
    },
    // Drops the whole `connector(...)` statement; the server sweeps the
    // mates, replicate cells and copy() statements that named it (the same
    // path as the parts panel's Delete).
    onDelete: (connector) => {
      if (connector.sourceLocation) {
        removeFeature(connector.sourceLocation);
      }
    },
    onRemoveCopies: (copy) => void removeAssemblyConnectorCopy(copy),
    onToggleVisibility: (label, visible) => viewer.getAssemblyController()?.setWorldConnectorHidden(label, !visible),
    isHidden: (label) => viewer.getAssemblyController()?.isWorldConnectorHidden(label) ?? false,
  });
  treePanel.mount(parts);
  return { kind: 'assembly', parts, connectors, joints, dragReadout, animateWorkspace, instanceVisibility: visibility };
}

function ensureRailFor(kind: 'part' | 'assembly' | 'drawing'): LeftRail {
  if (currentRail?.kind === kind) {
    return currentRail;
  }
  disposeRail();
  currentRail = kind === 'assembly' ? buildAssemblyRail() : kind === 'drawing' ? buildDrawingRail() : buildPartRail();
  return currentRail;
}

let lastAssemblyPayload: SerializedAssembly | null = null;
let lastFailedMateIds = new Set<string>();
/** Relations the last solve could not hold — the joints panel's red dots on relation rows. */
let lastFailedRelationIds = new Set<string>();
/** partId → template serialize payload ({ name, params, paramValues }) of the last assembly render. */
const lastPartTemplates = new Map<string, any>();

/**
 * A copy row's editor: the Copy dialog over the `copy()` statement that
 * made it (the copy's own location) — or, when that statement can't be
 * edited here, the reason as a toast.
 */
async function editAssemblyConnectorCopy(copy: SerializedAssemblyConnector): Promise<void> {
  if (!copy.sourceLocation) {
    return;
  }
  const refused = await assemblyConnectorCopyService.enterEdit(copy.sourceLocation);
  if (refused) {
    showToast(refused);
  }
}

/** A copy row's "Remove copies": the `copy()` statement goes, with every mate and replicate cell on its copies. */
async function removeAssemblyConnectorCopy(copy: SerializedAssemblyConnector): Promise<void> {
  const location = copy.sourceLocation;
  if (!location) {
    return;
  }
  const result = await applyAssemblyConnectorCopy(location.filePath, { remove: { sourceLine: location.line } });
  if (!result.success) {
    showToast(result.reason ?? 'Could not remove the copies.');
  }
}

function findInstance(instanceId: string) {
  return lastAssemblyPayload?.instances.find(i => i.instanceId === instanceId);
}

/**
 * Whether a parts-panel row may rewrite its instance's own `insert()`:
 * the open file's own statement (not a sub-assembly body's, a replica's or
 * an engine-owned part's — `generatedBy`, G8), with nothing but the file's
 * own scene on screen (a preview's rows are the previewed code's).
 */
function ownsInsertStatement(
  inst: SerializedAssemblyInstance | undefined,
): inst is SerializedAssemblyInstance & { sourceLocation: NonNullable<SerializedAssemblyInstance['sourceLocation']> } {
  return !!inst?.sourceLocation && !inst.owner && !inst.replica && !inst.generatedBy && !previewScene.active;
}

function findOccurrence(occurrenceId: string) {
  return lastAssemblyPayload?.occurrences?.find(o => o.occurrenceId === occurrenceId);
}

function findMate(mateId: string) {
  return lastAssemblyPayload?.mates.find(m => m.mateId === mateId);
}

function findRelation(relationId: string) {
  return lastAssemblyPayload?.relations?.find(r => r.relationId === relationId);
}

/** The two mates a relation couples, as the viewport highlights them (a missing side is skipped). */
function relationMates(relation: SerializedAssemblyRelation): SerializedAssemblyMate[] {
  return [relation.mateA, relation.mateB]
    .map(findMate)
    .filter((m): m is SerializedAssemblyMate => m !== undefined);
}

/** The replicate statement that produced a replica record (by its tag), or undefined. */
function findReplicateOf(kind: 'instance' | 'occurrence', id: string) {
  const tag = kind === 'instance' ? findInstance(id)?.replica : findOccurrence(id)?.replica;
  if (!tag) {
    return undefined;
  }
  return lastAssemblyPayload?.replicates?.find(r => r.replicateId === tag.statement);
}

/**
 * The instance the last viewport/parts-panel click selected — what the
 * toolbar's Replicate button opens on (its top-level occurrence for a
 * sub-assembly member); null arms a seed pick instead.
 */
let toolSelectedInstanceId: string | null = null;

function instanceHasMate(instanceId: string): boolean {
  if (!lastAssemblyPayload) return false;
  for (const m of lastAssemblyPayload.mates) {
    const aId = m.connectorA?.instanceId ?? m.geometryA?.instanceId;
    const bId = m.connectorB?.instanceId ?? m.geometryB?.instanceId;
    if (aId === instanceId || bId === instanceId) {
      return true;
    }
  }
  return false;
}

/**
 * The parts panel's Rename on an instance or an occurrence header.
 * `defaultName` is what the row shows without a `.name()` of its own — the
 * part's or the assembly's name. A refusal is flashed on the rail.
 */
async function renameInsert(
  sourceLocation: { filePath: string; line: number },
  name: string,
  defaultName: string,
  row?: string,
): Promise<void> {
  const result = await renameInstance(sourceLocation, name, defaultName, row);
  if (!result.success && currentRail?.kind === 'assembly') {
    currentRail.dragReadout.flashError(result.reason ?? 'Could not rename');
  }
}

async function updateInsertChain(
  sourceLocation: { filePath: string; line: number },
  edit: {
    ground?: boolean;
    translate?: [number, number, number] | null;
  },
  /** The record's id: the row the write comes from (G8). */
  row?: string,
): Promise<void> {
  try {
    await engineFetch('api/update-insert-chain', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sourceLocation, edit, ...(row ? { row } : {}) }),
    });
  } catch (err) {
    console.error('Update insert chain failed:', err);
  }
}

function applyAssemblyToRail(rail: LeftRail & { kind: 'assembly' }, assembly: SerializedAssembly): void {
  lastAssemblyPayload = assembly;
  for (const id of [...rail.instanceVisibility.keys()]) {
    if (!assembly.instances.find(i => i.instanceId === id)) {
      rail.instanceVisibility.delete(id);
    }
  }
  for (const id of [...lastFailedMateIds]) {
    if (!assembly.mates.find(m => m.mateId === id)) {
      lastFailedMateIds.delete(id);
    }
  }
  for (const id of [...lastFailedRelationIds]) {
    if (!assembly.relations?.find(r => r.relationId === id)) {
      lastFailedRelationIds.delete(id);
    }
  }
  const rendered: RenderedInstance[] = assembly.instances.map(i => ({
    ...i,
    visible: rail.instanceVisibility.get(i.instanceId) ?? true,
  }));
  rail.parts.update(rendered, assembly.occurrences ?? []);
  rail.connectors.update(assembly.connectors ?? []);
  rail.joints.update(
    matesWithStatus(assembly.mates, lastFailedMateIds),
    rendered,
    assembly.connectors ?? [],
    assembly.relations ?? [],
    lastFailedRelationIds,
  );
  // The animated mate vanished from the source (deleted / renamed) — the
  // bar would keep driving a ghost.
  const animated = rail.animateWorkspace.instance.mateId();
  if (animated !== null && !assembly.mates.find(m => m.mateId === animated)) {
    rail.animateWorkspace.setOpen(false);
  }
}

function matesWithStatus(
  mates: SerializedAssembly['mates'],
  failed: Set<string>,
): SerializedAssembly['mates'] {
  if (failed.size === 0) {
    return mates;
  }
  return mates.map(m =>
    failed.has(m.mateId) ? { ...m, status: 'inconsistent' as const } : m,
  );
}

// Start in part mode — the first scene-rendered will switch to assembly if needed.
const initialRail = buildPartRail();
currentRail = initialRail;

// Top application bar (logo, project, file tabs) and the secondary tool bar
// below it (host for conditionally-visible tool groups).
// Packages: one copy of what the library and the project hold, and the
// project's Packages dialog. Packages install only from the hub (HD31),
// through the Hub panel (H11) and the missing-package banner. Nothing
// broadcasts after an install, a copy or a removal, so each one refetches
// here: the overview, the feature catalog (library entries come and go, a
// copy moves a module), the scene (a pin that now resolves elsewhere, or at
// all) and the Hub panel's marks.
const packagesClient = new HttpPackagesClient();
const packagesState = new PackagesState(packagesClient);
const hubClient = new HttpHubClient();
/** What this page's engine has: what it lacks is not offered. */
const facilities = new EngineFacilities();
const hasHub = () => facilities.current.hub;
const hasHubAccount = () => hasHub() && facilities.current.account;
function packagesChanged(options: { fromHubPanel?: boolean } = {}): void {
  void packagesState.refresh();
  void featureCatalog.refresh();
  void contributedWorkspaces.refresh();
  void reloadFileKinds();
  if (generatedMenu.isLoaded) {
    void generatedMenu.refresh();
  }
  recompute();
  if (!options.fromHubPanel && hubPanel.isOpen()) {
    hubPanel.packagesChanged();
  }
}
/**
 * The kinds of file again (`FileKinds.reload`), when the packages or the
 * pins may have changed: a package's kinds of document come and go with
 * it, without a reload of the page. A tab already open is read against the
 * new table the next time it is activated. Nothing before the editor loads,
 * which reads them then.
 */
async function reloadFileKinds(): Promise<void> {
  if (!editorSurface) {
    return;
  }
  await FileKinds.reload(fetchFileKinds);
  tellRefusedFileKinds();
}
/** The refusals of a package's kind of document already said on this page. */
const toldFileKindRefusals = new Set<string>();
/**
 * Say once a page each kind of document a package declares that the server
 * leaves unused, with why: another package opens files of its suffix, or
 * its package can't be used here. The sentence is the server's.
 */
function tellRefusedFileKinds(): void {
  for (const refusal of FileKinds.refused()) {
    const key = `${refusal.id}\n${refusal.reason}`;
    if (!toldFileKindRefusals.has(key)) {
      toldFileKindRefusals.add(key);
      showToast(refusal.reason);
    }
  }
}
/** Whether this page shows a project (pins, the project install target); assumed until the first overview says. */
function projectOpen(): boolean {
  const overview = packagesState.current;
  return overview ? overview.project !== null : true;
}
const hasLibrary = () => packagesState.hasLibrary;
// The consent dialog, for the missing-package banner's Install from the hub
// (it keeps its consent, the user's decision of 2026-10-10); the Hub panel's
// own Install has none (H11 decision 6).
const packageConsentDialog = new PackageConsentDialog(container, packagesClient);
const missingPackageInstall = new HubMissingInstall({
  hub: hubClient,
  consent: packageConsentDialog,
  installSetting: () => packageSettings.current.installTarget,
  projectOpen,
  hasLibrary,
  onBusy: (busy) => errorBanner.setInstallBusy(busy),
  onError: (message) => showToast(message),
  onInstalled: () => packagesChanged(),
});
const projectPackagesDialog = new ProjectPackagesDialog(container, {
  state: packagesState,
  onChanged: () => packagesChanged(),
  hasHub,
  onFindPackages: () => hubPanel.show(),
  onInstallMissing: (pin) => void missingPackageInstall.run(pin),
});

// The agent API's client (docs/agent-chat-plan.md §7): the Agent panel's, the
// Settings → Agent tab's, and the probe that shows the rail's Agent button.
const chatClient = new HttpChatClient();
let agentPanel: ChatPanel | null = null;
let agentPanelLoading: Promise<ChatPanel> | null = null;
/** Told after every render cleared the idle selection (the Agent panel drops its unsent references). */
const sceneRenderedListeners = new Set<() => void>();
/** The last part render was a rollback: the view stops before the last feature. */
let sceneRolledBack = false;
/** Whether the engine has an agent runtime (`GET api/agent/agents` answered). */
let agentAvailable = false;

// The global Settings dialog — part of the page in every host; only a
// viewport-only host (`?editor=0`, an embed) leaves the gear off the bar.
const settingsModal = new SettingsModal(container, {
  savePreference,
  resetPreferences,
  applyPreferences: applyLoadedPreferences,
  loadMaterials: () => engineClient.getMaterials(),
  packages: {
    state: packagesState,
    onLibraryChanged: () => packagesChanged(),
    hub: {
      isAvailable: hasHub,
      hasAccount: hasHubAccount,
      status: async () => {
        const answer = await hubClient.status();
        return answer.ok ? answer.status : null;
      },
      onFindPackages: () => {
        settingsModal.hide();
        hubPanel.show();
      },
    },
  },
  agent: {
    isAvailable: () => facilities.current.agent,
    agents: async (fresh) => {
      const answer = await chatClient.agents(fresh);
      return answer.ok ? answer.value : null;
    },
    // Awaited, so the detection that follows reads the new API-key choice.
    save: (value) => savePreferenceNow('agent', value),
    onSaved: () => agentPanel?.settingsChanged(),
    // The `api` agent's keys go to the engine by their own routes, never
    // through the preferences; the page only learns whether each is set.
    providers: async () => {
      const answer = await chatClient.providers();
      return answer.ok ? answer.value : null;
    },
    setKey: async (id, apiKey) => {
      const answer = await chatClient.setProviderKey(id, apiKey);
      return answer.ok === false ? answer.error : null;
    },
    removeKey: async (id) => {
      const answer = await chatClient.removeProviderKey(id);
      return answer.ok === false ? answer.error : null;
    },
  },
});

const topBar = new TopBar(container, {
  // A viewport-only host gets no tab affordances: the handler set is absent,
  // which is what removes them.
  tabs: editorSurfaceEnabled ? {
    // Switching to a model tab re-targets the scene; it never opens the pane,
    // which shows only when toggled on explicitly (menu / Ctrl+B) — Invariant
    // 7. A plain source tab has no scene to show, so activating one opens it.
    onActivate: (absPath) => void editorSurface?.activateTab(absPath),
    onClose: (absPath) => editorSurface?.closeTab(absPath),
    onAdd: (anchor) => editorSurface?.showQuickOpen(anchor),
    onReorder: (absPaths) => editorSurface?.reorderTabs(absPaths),
    onRename: (absPath, newBasename) => void editorSurface?.renameTab(absPath, newBasename),
    onCloseOthers: (absPath, which) => editorSurface?.closeOtherTabs(absPath, which),
    onRemove: (absPath) => void confirmRemoveFile(absPath),
    onCreateDrawing: (absPath) => openCreateDrawing(absPath),
  } : undefined,
  saveTheme: (theme) => savePreference('theme', theme),
  onSettings: editorSurfaceEnabled ? () => settingsModal.show() : undefined,
  // The bar's Export dropdown picks ONE solid — its thumbnail is what makes
  // the choice — or one of the rows ahead of them: the whole assembly where
  // it sits, or a part that holds several solids, whole. A part that is its
  // file's entire output exports as File ▸ Export does — every solid of the
  // configuration exported, not the ids on screen.
  export: {
    // A drawing has no body to pick: the button opens the export of its sheets.
    takesPress: () => {
      if (!drawingMode.active) {
        return false;
      }
      openSceneExport();
      return true;
    },
    onExport: (shapeId) => exportDialog.show(shapesExportTarget([shapeId])),
    captureThumbnail: (shapeId) => viewer.captureSolidThumbnail(shapeId),
    onExportAssembly: () => exportDialog.show({ kind: 'assembly' }),
    captureAssemblyThumbnail: () => viewer.captureSceneThumbnail(),
    onExportPart: (shapeIds, everySolid) => exportDialog.show(shapesExportTarget(everySolid ? EVERY_SOLID : shapeIds)),
    capturePartThumbnail: (shapeIds) => viewer.captureSolidsThumbnail(shapeIds),
  },
  onImport: () => fileImporter.openPicker(),
});
/** The start page's picture of the project, before it is cut to the model: as the desktop's launcher takes it. */
const THUMBNAIL_SIZE = 1024;
// A page with no server behind it keeps the project itself, and says how that
// goes. Loaded only there: to every other page the project is the server's.
const kept = keptProject();
const projectUi = kept && import('./project/project-ui').then(({ ProjectUi }) => new ProjectUi({
  container,
  project: kept,
  mount: (header) => topBar.mountProject(header),
  settleClash: (clash, keep) => editorSurface?.settleClash(clash, keep),
  toast: (message) => showToast(message),
  menu: { commands: menuCommands, page: keptPage()!, openExternal: (url) => void ExternalLinks.open(url) },
}));
void getEngineInfo().then((engine) => {
  if (engine?.version) {
    topBar.setEngineVersion(engine.version);
  }
  facilities.update(engine?.has);
});

// Share: the rendered model opens in the public viewer as a link that
// carries its source — after the user confirms it goes public.
const shareDialog = new ShareDialog(container);
const shareAction: TopBarAction = {
  icon: ICON_SHARE,
  title: 'Share this model in the FluidCAD viewer',
  label: 'Share',
  onClick: () => shareDialog.show(currentSceneAbsPath, renderedConfigurations?.active ?? null),
};
// Publish (ui-packages-plan U6/U7): in a package project — a `package`
// block in fluidcad.json, readable or not — Share's seat is Publish, which
// runs `fluidcad publish` through the engine (PublishDialog). The overview
// says which, and refreshes on every fluidcad.json change, so a block that
// appears or vanishes swaps the button; every host gets it, since the
// action is the bar's own.
const publishDialog = new PublishDialog(container, {
  state: new PublishState(new HttpPublishClient(), {
    hubUrl: async () => {
      const answer = await hubClient.status();
      return answer.ok ? answer.status.hubUrl : null;
    },
  }),
  signIn: () => hubPanel.signIn(),
  openExternal: (url) => void ExternalLinks.open(url),
  onVersionChanged: () => void packagesState.refresh(),
});
const publishAction: TopBarAction = {
  icon: ICON_CLOUD_UPLOAD,
  title: 'Publish this package on the hub',
  label: 'Publish',
  // The word alone in a bordered accent button (the user's ask): publishing
  // is the step the bar should draw the eye to, not one tool among the icons.
  look: 'accent',
  onClick: () => publishDialog.show(),
};
// A drawing has no viewer link: the public viewer shows a model, and a
// drawing's page is a sheet. The button stays in its seat, disabled, and
// says so.
const shareUnavailableAction: TopBarAction = {
  ...shareAction,
  title: 'A drawing has no viewer link — share the part it draws',
  disabled: true,
};
const shareButton = topBar.addAction(shareAction);
let shareSeat: TopBarAction = shareAction;
function syncPublish(): void {
  const publish = packagesState.isPackageProject && hasHubAccount();
  const seat = publish ? publishAction : sceneDocument.current?.kind === 'drawing' ? shareUnavailableAction : shareAction;
  if (seat !== shareSeat) {
    shareSeat = seat;
    topBar.setAction(shareButton, seat);
  }
}
packagesState.subscribe(syncPublish);
facilities.follow(syncPublish);

// Packages: the project's pins and where each loads from. A project action
// beside Share, in every host (Neovim and VS Code show the page without the
// editor pane, and still need Install). A dot marks a pin installed nowhere.
const packagesButton = topBar.addAction({
  icon: ICON_PACKAGE,
  title: 'Packages in this project',
  label: 'Packages',
  onClick: () => projectPackagesDialog.show(),
});
packagesButton.classList.add('relative');
const packagesMissingDot = document.createElement('span');
packagesMissingDot.className = 'absolute top-1 right-1 size-1.5 rounded-full bg-error hidden';
packagesMissingDot.dataset.ref = 'packages-missing';
packagesButton.appendChild(packagesMissingDot);
// Every overview refresh follows something that may have changed the pins
// or where they load from (init-complete, features-changed — fluidcad.json —
// and every package action), so the editor's package types follow it.
packagesState.subscribe(() => {
  void editorSurface?.refreshPackageTypes();
});
packagesState.subscribe(() => {
  const missing = packagesState.missing.length;
  packagesMissingDot.classList.toggle('hidden', missing === 0);
  packagesButton.title = missing > 0 ? `Packages in this project: ${missing} not installed` : 'Packages in this project';
});

// The Hub panel (H11): searching, reading and installing packages, from the
// rail's Hub button. It shares the left slot and its width with the editor
// pane (decision 5): opening either closes the other (`leftSlot.take`).
// Every host has it — VS Code
// and Neovim too, where its button sits under the tree's — and links leave
// through the host (ExternalLinks).
const hubPanel = new HubPanel({
  container,
  hub: hubClient,
  packages: packagesClient,
  installSetting: () => packageSettings.current.installTarget,
  projectOpen,
  hasLibrary,
  hasAccount: hasHubAccount,
  targetMemory: HubTargetMemories.project(new ProjectUiStateClient()),
  openExternal: (url) => void ExternalLinks.open(url),
  onPackagesChanged: () => packagesChanged({ fromHubPanel: true }),
  slot: leftSlot,
  onOpenChange: () => panelRail.sync(),
});
facilities.follow(() => hubPanel.syncAccount());

// The bug report panel, from the bug button at the foot of the rail (and the
// desktop's Help → Report an Issue): a title, a description, a screenshot of
// the scene and any project files, handed to GitHub's new-issue page. It
// shares the left slot with the editor, the Hub and the Agent.
const bugReportPanel = new BugReportPanel({
  container,
  slot: leftSlot,
  listFiles: async () => (await listProjectFiles()).files,
  readFile: async (file) => {
    const res = await engineFetch(rawProjectFileUrl(file.absPath));
    if (!res.ok) {
      throw new Error(res.status === 413 ? 'it is too large' : `the engine answered ${res.status}`);
    }
    return res.blob();
  },
  currentFile: () => currentSceneAbsPath,
  // The view on screen, at the viewport's proportions, with the grid and the axes.
  capture: () => {
    const width = 1600;
    const aspect = container.clientWidth > 0 && container.clientHeight > 0
      ? container.clientHeight / container.clientWidth
      : 0.625;
    return captureScreenshot(viewer.sceneContext, {
      width,
      height: Math.round(width * Math.min(1.25, Math.max(0.4, aspect))),
      view: { kind: 'current' },
      showGrid: true,
      showAxes: true,
    });
  },
  // The desktop app pictures its whole window instead, toolbars and panels included.
  captureWindow: canCaptureDesktopWindow() ? () => captureDesktopWindow() : undefined,
  environment: async () => BugReportEnvironment.lines({
    version: await getEngineVersion(),
    desktopPlatform: desktop()?.platform ?? null,
    framed: window.parent !== window,
    userAgent: navigator.userAgent,
  }),
  copyImage: (image) => BugReportClipboard.copyImage(image),
  archive: (files) => ConfigurationExport.archive(files),
  deliver: (blob, name, filters) => deliverFile(blob, name, filters),
  openExternal: (url) => void ExternalLinks.open(url),
  onOpenChange: () => panelRail.sync(),
});

// The project Parameters column: every `*.params.js` file's exports, the
// same column in both workbenches — it is not part of the rail that
// ensureRailFor() swaps. Declaration edits go through the part dialog in its
// params-file mode; the + with no params file yet creates project.params.js
// at the project root.
const globalParamsPanel = new GlobalParamsPanel(container, {
  fetch: getGlobalParams,
  setValue: setGlobalParam,
  openFile: (file, line, column) => withEditorSurface((surface) => {
    void surface.gotoSource({ filePath: file, line, column });
  }),
  onAdd: (file) => {
    if (file !== null) {
      paramEditorDialog.openForCreateInFile(file);
      return;
    }
    void projectRoot().then((root) => {
      paramEditorDialog.openForCreateInFile(root ? `${root}/${DEFAULT_PARAMS_FILE}` : DEFAULT_PARAMS_FILE);
    });
  },
  onEdit: (def) => paramEditorDialog.openForEditGlobal(def),
  onError: (message) => showToast(message),
  onOpenChange: () => {
    panelRail.sync();
    // Beside a docked tree, this column counts against the slot's width too.
    leftSlot.layout();
  },
});

/**
 * The project's absolute root: what the editor learned from the file
 * tree, or — the editor not loaded yet — the tree itself. Null when the
 * server cannot be reached; the caller then sends a relative path for the
 * server to resolve.
 */
async function projectRoot(): Promise<string | null> {
  const known = editorSurface?.models.projectPath;
  if (known) {
    return known;
  }
  const listing = await listProjectFiles().catch(() => null);
  knownProjectRoot = listing?.projectPath ?? knownProjectRoot;
  return listing?.projectPath ?? null;
}
/** The project's root as last learned, for what must answer at once (a package workspace's file path); null until then. */
let knownProjectRoot: string | null = null;

// The panel rail on the window's left edge: one latch button per surface it
// opens. Its tree button covers whichever rail the scene kind mounted — the
// part-design timeline or the assembly parts/joints column — the editor
// button is absent on a viewport-only host, and the Hub button is in all.
const panelRail = new PanelRail(container, {
  onToggleTree: () => {
    treePanel.toggle();
    // The docked tree starts where the left slot does: a drawer open there
    // would hide the panel just asked for.
    if (treePanel.open && isTabletMode()) {
      leftSlot.uncover();
    }
  },
  isTreeVisible: () => currentRail?.kind === 'assembly'
    ? currentRail.parts.isPanelVisible
    : currentRail?.kind === 'drawing' ? currentRail.rail.timeline.isPanelVisible : timelinePanel.isPanelVisible,
  treeLabel: () => currentRail?.kind === 'assembly' ? 'Parts' : currentRail?.kind === 'drawing' ? 'Sheets' : 'Feature tree',
  // The History column is wider while it shows build timings.
  treeWidth: () => currentRail?.kind === 'part' ? currentRail.timeline.panelWidth : undefined,
  treeChoice: { get: () => treePanel.choice, set: (choice) => treePanel.restore(choice) },
  // Docked, the column moves the scene's left edge: the left slot keeps a
  // least width of scene beside it, and a workspace beside or under the model
  // is seated from that edge.
  onTreeDock: () => {
    leftSlot.layout();
    workspaceHost.layout();
  },
  onToggleEditor: editorSurfaceEnabled ? () => toggleEditorPane() : undefined,
  isEditorOpen: editorSurfaceEnabled ? () => editorSurface?.isOpen() === true : undefined,
  onToggleGlobalParams: () => globalParamsPanel.toggle(),
  isGlobalParamsOpen: () => globalParamsPanel.isOpen,
  onToggleHub: () => hubPanel.toggle(),
  isHubOpen: () => hubPanel.isOpen(),
  isHubAvailable: hasHub,
  onToggleAgent: () => toggleAgentPanel(),
  isAgentOpen: () => (facilities.current.agent ? agentPanel : desktopAgentPanel)?.isOpen() === true,
  // An engine that has none says so, and the button is where the user learns why.
  isAgentAvailable: () => agentAvailable || !facilities.current.agent,
  onToggleBugReport: () => bugReportPanel.toggle(),
  isBugReportOpen: () => bugReportPanel.isOpen(),
});

// The Agent panel (docs/agent-chat-plan.md §10): a chat with the user's own
// Claude Code, in the left slot with the editor and the Hub. Its code (and
// streaming-markdown) is fetched on the first open; the rail button shows
// once the engine answers for an agent runtime, whether or not a CLI is
// installed — the panel explains what is missing. On a page whose engine says
// that it has no agent, the button opens a panel that says where there is one.
let desktopAgentPanel: DesktopAgentPanel | null = null;
function toggleAgentPanel(): void {
  if (!facilities.current.agent) {
    desktopAgentPanel ??= new DesktopAgentPanel(container, leftSlot, (url) => void ExternalLinks.open(url), () => panelRail.sync());
    desktopAgentPanel.toggle();
    return;
  }
  if (agentPanel) {
    agentPanel.toggle();
    panelRail.sync();
    return;
  }
  void loadAgentPanel().then((panel) => {
    panel.show();
    panelRail.sync();
  }).catch((err) => {
    console.warn('FluidCAD: the Agent panel could not be loaded:', err);
    showToast('The Agent panel could not be loaded.');
  });
}

function loadAgentPanel(): Promise<ChatPanel> {
  agentPanelLoading ??= Promise.all([
    import('./ui/chat/chat-panel'),
    import('./ui/scratch-build/scratch-build-views'),
  ]).then(([{ ChatPanel }, { ScratchBuildViews }]) => {
    agentPanel = new ChatPanel({
      container,
      client: chatClient,
      slot: leftSlot,
      settings: () => agentSettings.current,
      openExternal: (url) => void ExternalLinks.open(url),
      openSettings: (section) => settingsModal.show('agent', section ?? 'api-keys'),
      // The engine saved "Always" for installs itself: Settings → Agent shows it from now on.
      onInstallsAlwaysAllowed: () => agentSettings.update({ ...agentSettings.current, alwaysAllowInstalls: true }),
      // Where an install card puts a package is the project's choice, as the Hub panel's Install dropdown keeps it.
      onInstallTargetChosen: (target) => hubPanel.setInstallTarget(target),
      // `@` in the composer names a project file: the `+` picker's listing.
      listFiles: async () => (await listProjectFiles()).files,
      openSource: editorSurfaceEnabled
        ? (filePath, line, column) => withEditorSurface((surface) => {
            // The render reports 1-based columns; the editor counts from 0.
            void surface.gotoSource({ filePath, line, column: Math.max(0, column - 1) });
          })
        : undefined,
      // The eye on a `show_html` card: its page in the Page workspace again,
      // shown again by the server when it no longer holds it.
      showPage: (page) => HtmlViewWorkspace.reopen(htmlWorkspace, page).catch((err) => {
        showToast(`The page could not be shown again: ${err instanceof Error ? err.message : String(err)}`);
      }),
      colorizer: () => (editorSurface ? (code, language) => editorSurface!.colorize(code, language) : null),
      onAgentChosen: (kind) => {
        const next = { ...agentSettings.current, defaultAgent: kind };
        agentSettings.update(next);
        savePreference('agent', { defaultAgent: kind } as UserPreferences['agent']);
      },
      // The panel's mode chip is the same preference as Settings → Agent's.
      onPermissionModeChosen: (mode) => {
        agentSettings.update({ ...agentSettings.current, permissionMode: mode });
        savePreference('agent', { permissionMode: mode } as UserPreferences['agent']);
      },
      // The model and effort chips set each agent's default for new chats.
      onModelChosen: (kind, model) => savePreference('agent', rememberModel(kind, model) as UserPreferences['agent']),
      onEffortChosen: (kind, effort) => savePreference('agent', rememberEffort(kind, effort) as UserPreferences['agent']),
      confirm: ({ kind, ...options }) => confirmDialog({ ...options, icon: kind === 'delete' ? ICON_TRASH : ICON_UNDO }),
      onOpenChange: () => panelRail.sync(),
      // The variants the agent proposes (§24) and a change waiting for approval (§25): their pictures, and the one shown over the model.
      variants: new ScratchBuildViews(viewer),
      // What the agent points at (§27): faces and edges of the model on
      // screen, kept highlighted in the colours of their chips.
      point: {
        // Set before the render's listeners are told, unlike `currentSceneAbsPath`.
        file: () => sceneDocument.current?.absPath ?? null,
        draw: (highlight) => agentHighlight.draw(highlight),
        addRenderListener: (fn) => {
          sceneRenderedListeners.add(fn);
          return () => {
            sceneRenderedListeners.delete(fn);
          };
        },
      },
      // The parameter cards the agent offers (§26): a control sets a session
      // value as a read-only host's Parameters panel does, Keep writes it as
      // this host's panel writes a committed value.
      params: {
        model: () => ({
          file: currentSceneAbsPath,
          params: renderedParams,
          configuration: renderedConfigurations?.active ?? 'Default',
        }),
        onModelChange: (listener) => {
          modelParamsListeners.add(listener);
          return () => {
            modelParamsListeners.delete(listener);
          };
        },
        set: (label, value, body) => engineClient.setParam(label, value, body),
        reset: (params) => engineClient.resetParams(params),
        ...(engineClient.writeParam
          ? { keep: (label, value, body, configuration) => engineClient.writeParam!(label, value, body, configuration) }
          : {}),
      },
      // Attaching the selected geometry to a message (§11).
      scene: {
        selection: () => measureController.selection,
        addSelectionListener: (fn) => measureController.addSelectionListener(() => fn()),
        addRenderListener: (fn) => {
          sceneRenderedListeners.add(fn);
          return () => {
            sceneRenderedListeners.delete(fn);
          };
        },
        clearSelection: () => measureController.clearSelection(),
        isRolledBack: () => sceneRolledBack,
        currentFile: () => currentSceneAbsPath,
        // A question answered by picking (§27) says this in place of its pick
        // button: the selector synthesis reads a part file's own geometry.
        unpickable: () => {
          const doc = sceneDocument.current;
          if (!doc) {
            return 'No model is on screen to pick from.';
          }
          return doc.kind === 'assembly' ? 'Faces and edges of an assembly cannot be picked yet.' : null;
        },
        // The idle selection's amber is left out of the picture (back on
        // screen right after): when it goes with the message, `highlight`
        // draws it in its reference's colour instead.
        // Nor is what the agent pointed at: its colours are the references' own.
        capture: (highlight) => agentHighlight.hidden(() => measureController.withSelectionHidden(() => captureScreenshot(viewer.sceneContext, {
          width: 1024,
          height: 768,
          view: { kind: 'current' },
          fitTo: 'highlight',
          highlight,
        }))),
        // The composer's Capture button (§28): the view on screen at the
        // viewport's proportions, with what it shows (grid, axes, the
        // selection, what the agent pointed at), for the user to draw on.
        captureViewport: () => {
          const canvas = viewer.sceneContext.renderer.domElement;
          const { width, height, pixelRatio } = viewportCaptureSize(canvas.clientWidth, canvas.clientHeight);
          return captureScreenshot(viewer.sceneContext, { width, height, pixelRatio, view: { kind: 'current' }, keepHelpers: true });
        },
      },
    });
    return agentPanel;
  }).catch((err) => {
    // A failed fetch (the engine restarting) is tried again on the next click.
    agentPanelLoading = null;
    throw err;
  });
  return agentPanelLoading;
}

void chatClient.agents().then((answer) => {
  agentAvailable = answer.ok;
  panelRail.sync();
});

facilities.follow(() => panelRail.sync());

const navbar = new Navbar(container);

// Undo/Redo — registered first so the group leads the bar, ahead of every
// other tool. The buttons step the attached editor's native undo stack
// (each UI-applied operation is one editor edit). On a page that hosts the
// editor they are there from the first frame, greyed until the editor host
// announces the capability over the WebSocket; on any other page the group
// appears with that announcement, which an editor-less server never makes.
// The file targeted is whatever the last render came from — the same file
// every other toolbar action edits.
let currentSceneAbsPath: string | null = null;
// Set while the last render carried a compile error — drag-to-part refuses
// then: the timeline's rows describe the previous scene, so their line
// anchors can't be trusted against the broken buffer.
let activeCompileError = false;
// The last authoritative breakpoint state — the timeline is told which
// scenes stopped early, so the render that leaves the pause (Continue, or
// the breakpoint removed in the editor) isn't read as a scene of new rows.
let breakpointActive = false;
/**
 * Armed after a successful move-to-part ack: if the render that follows
 * fails to compile, the move is undone automatically (it applied as exactly
 * one editor undo step) instead of leaving the timeline serving stale rows
 * against a broken buffer. A successful render — or the timeout — disarms.
 */
let moveRevertGuard: { filePath: string; expiresAt: number } | null = null;
/** Steps the editor's history; resolves to whether there was a step to take. */
const runEditorHistory = async (action: 'undo' | 'redo'): Promise<boolean> => {
  const editor = engineClient.editor;
  if (!editor || !currentSceneAbsPath) {
    return false;
  }
  const result = await editor[action](currentSceneAbsPath);
  if (!result.success) {
    console.warn(`${action} failed:`, result.reason);
  }
  editorHistory.refresh();
  return result.success;
};
const historyToolbar = new HistoryToolbar(navbar, {
  onUndo: () => runEditorHistory('undo'),
  onRedo: () => runEditorHistory('redo'),
}, { editorExpected: editorSurfaceEnabled });
/**
 * Whether the history of the file on screen has a step to undo and one to
 * redo, for a drawing's Undo and Redo, which grey without one. The page's
 * own editor says it of the file's buffer. Read again wherever it can
 * change: a buffer changed, the file on screen did, the editor came or went.
 */
const editorHistory = new EditorHistoryState({
  available: () => historyToolbar.isAvailable,
  buffer: () => (currentSceneAbsPath ? editorSurface?.models.get(currentSceneAbsPath)?.model : null) ?? null,
});
// A quick tap with two fingers on the canvas is a press of Undo, as it is in
// drawing apps. No button goes down under the fingers to say so, so a notice
// does, once the editor has answered that there was something to undo: short,
// for a hand that taps several times in a row.
const UNDO_NOTICE_MS = 1200;
viewer.setTwoFingerTapHandler(() => {
  if (!historyToolbar.isAvailable) {
    return;
  }
  void runEditorHistory('undo').then((undone) => {
    if (undone) {
      showToast('Undo', UNDO_NOTICE_MS);
    }
  });
});

// The Part tool appends an empty part() statement — constructed right after
// the history toolbar so its group registers (and therefore renders) between
// Undo/Redo and the create group, leaving the Part button fenced off from
// both: `Undo Redo | Part | Sketch Extrude …`. The fresh part becomes the
// active part on the render that carries it, so the next sketch/plane lands
// inside its callback body.
const partTool = new PartToolButton(navbar, {
  onCreated: () => activePartTracker.activateLastOnNextRender(),
  onRefused: (reason) => showToast(reason),
});

/**
 * Shortcuts that hold in every mode and both workbenches. Letter chords stay
 * on the sketch-mode manager (sketch-toolbar-service) — this one carries
 * modifier combos, plus the one letter the whole page answers to (Quick
 * Find's <kbd>s</kbd>, below), which stands down while the sketch chords are
 * live so the two never contend for a key. Undo/Redo bind only while the
 * editor host has declared the capability: without it the keys are not
 * consumed and keep their browser meaning. A focused field — the code editor
 * included — keeps its native history.
 */
const globalShortcuts = new ShortcutManager();
const historyAvailable = () => historyToolbar.isAvailable;
// On a drawing the keys are the sheet's Undo and Redo, which are greyed
// without a step to take: the keys then do nothing either.
const stepHistory = (action: 'undo' | 'redo') => {
  if (drawingMode.active && !editorHistory.can(action)) {
    return;
  }
  void runEditorHistory(action);
};
globalShortcuts.register(HISTORY_SHORTCUTS.undo, () => stepHistory('undo'), { when: historyAvailable });
globalShortcuts.register(HISTORY_SHORTCUTS.redo, () => stepHistory('redo'), { when: historyAvailable });
globalShortcuts.register(HISTORY_SHORTCUTS.redoAlt, () => stepHistory('redo'), { when: historyAvailable });
globalShortcuts.enable();

/**
 * The desktop shell's application menu. It sends intents, never actions — each
 * one lands on exactly the code the equivalent in-page affordance uses, so
 * there is one implementation and the browser build is unaffected (nothing
 * below is installed when `window.fluidcadDesktop` is absent, but for a page
 * that keeps its project itself, which has the same commands in its project's
 * menu).
 *
 * These also settle the keybindings a browser tab was stealing: Ctrl/Cmd+S no
 * longer offers to save the HTML, and Ctrl+N no longer opens a window.
 */
const menuCommands: DesktopMenuHandlers = {
  save: () => void editorSurface?.saveActive(),
  'save-all': () => void editorSurface?.saveAll(),
  'new-file': () => withEditorSurface((surface) => surface.showQuickOpen(topBar.tabAddAnchor)),
  'quick-open': () => withEditorSurface((surface) => surface.showQuickOpen(topBar.tabAddAnchor)),
  'toggle-editor': () => toggleEditorPane(),
  undo: () => runEditorHistory('undo'),
  redo: () => runEditorHistory('redo'),
  'report-bug': () => bugReportPanel.show(),
  import: () => fileImporter.openPicker(),
  export: () => openSceneExport(),
};
installDesktopMenu(menuCommands);

/** An export of `shapeIds` in the scene on screen — see {@link ExportDialog.shapesTarget}. */
function shapesExportTarget(shapeIds: ShapeSelection): ExportTarget {
  return ExportDialog.shapesTarget(shapeIds, sceneDocument.current);
}

/**
 * What File ▸ Export exports, and what a workspace's output is written from:
 * an assembly whole, where its parts sit; a part scene every solid of the
 * scene exported — the server collects them from the configuration's own
 * render, so a row that adds a body exports it.
 */
function sceneExportTarget(): ExportTarget {
  return currentRail?.kind === 'assembly' ? { kind: 'assembly' } : shapesExportTarget(EVERY_SOLID);
}

/**
 * File ▸ Export: the file's kind decides what it means. A drawing exports
 * its sheets, in a dialog of its own; a part or an assembly its model.
 */
function openSceneExport(): void {
  if (!drawingMode.active) {
    exportDialog.show(sceneExportTarget());
    return;
  }
  const drawing = drawingMode.onScreen;
  if (!drawing) {
    showToast('This drawing has no render to export yet: fix what its file reports first.');
    return;
  }
  sheetExportDialog.show({
    fileBase: exportBaseName(drawing.absPath),
    sheets: drawing.sheets.map(sheet => ({ number: sheet.index + 1, name: sheet.name })),
    current: drawing.current + 1,
  });
}

// The tools pinned to the toolbar from its dropdowns (Curves, Surfaces,
// Transform, Custom, the assembly bar's Generate Parts): one preference, so
// a pin rides every bench and project that offers the tool. The packages
// pinned whole before pins were per tool are kept until their first unpin.
const toolbarPins = new ToolbarPins();
toolbarPins.onChange = (tools, packages) => {
  savePreference('toolbarTools', tools);
  savePreference('toolbarPackages', packages);
};

// Assembly workbench groups (Insert / Translate / mates), shown instead of
// the part-design tools whenever the scene kind is assembly (navbar.setMode
// in the scene-rendered handler). Insert opens the part-catalog browser;
// the rest are placeholders for now.
const insertPartDialog = new InsertPartDialog(container, { hasLibrary });
// Parts-panel "Edit parameters…" — merges changed values into an inserted
// instance's/occurrence's insert() statement.
const editParamsDialog = new EditParamsDialog(container);
// The Insert dialog reuses `currentSceneAbsPath` (declared with the history
// toolbar above) to exclude the open assembly from inserting into itself.
const assemblyToolbar = new AssemblyToolbar(navbar, {
  onInsert: () => {
    generatedDialog.cancel();
    assemblyMoveTool.exit();
    insertPartDialog.show(currentSceneAbsPath);
  },
  // The tool is constructed later (it needs the gizmo driver); toolbar
  // clicks only ever fire after startup completes.
  onMove: () => assemblyMoveTool.toggle(),
  onConnector: () => void assemblyConnectorService.enter(),
  // The service is constructed later (it needs the gizmo driver); toolbar
  // clicks only ever fire after startup completes.
  onMate: (type) => assemblyMateService.enter(type),
  onRelation: (type) => assemblyRelationService.enter(type),
  onReplicate: () => {
    const inst = toolSelectedInstanceId ? findInstance(toolSelectedInstanceId) : undefined;
    if (!inst) {
      assemblyReplicateService.armSeedPick();
      return;
    }
    const owner = inst.owner ?? '';
    assemblyReplicateService.begin(owner
      ? { kind: 'occurrence', id: owner.split('/')[0] }
      : { kind: 'instance', id: inst.instanceId });
  },
  isOpen: (tool) => {
    switch (tool) {
      case 'move':
        return assemblyMoveTool.isActive;
      case 'connector':
        return assemblyConnectorService.isActive;
      case 'replicate':
        return assemblyReplicateService.isActive;
      default:
        return assemblyMateService.openType === tool || assemblyRelationService.openType === tool;
    }
  },
});

// The assembly bar's Custom dropdown — generated parts and assemblies
// (definePart, defineAssembly) grouped by package like the part bar's
// Custom features — and the dialog each opens: the custom-feature dialog
// over the definition's values, previewing the real result as it is
// edited (G4). A generated tile of the Insert dialog and Edit parameters on
// a generated occurrence or part open the same dialog.
const generatedMenu = new GeneratedDefinitionsMenu(navbar, undefined, toolbarPins);
const generatedDialog = new GeneratedDialog(container, {
  onEnter: () => {
    // One assembly dialog at a time, and the viewport free of selection.
    assemblyMoveTool.exit();
    assemblyGizmo.handleSelection(null);
    viewer.clearHighlight();
    viewer.clearInstanceHighlight();
    selectionInfoOverlay.hide();
    assemblyMateService.exit();
    assemblyReplicateService.exit();
    assemblyConnectorCopyService.exit();
    assemblyRelationService.exit();
    assemblyConnectorService.exit();
    editParamsDialog.hide();
  },
  onActiveChange: (definition) => generatedMenu.setActive(definition),
  notify: (message) => showToast(message),
});
generatedMenu.onOpen = (definition) => {
  if (generatedDialog.definition?.key === definition.key && !generatedDialog.isEditing) {
    generatedDialog.cancel();
    return;
  }
  openGeneratedCreate(definition);
};
// With nothing generated to list, the dropdown sends the user to the Hub panel.
facilities.follow(() => generatedMenu.setEmptyAction(hasHub() ? () => hubPanel.show() : null));
// A generated tile of the Insert dialog opens the definition's dialog.
insertPartDialog.onGenerated = (definition) => openGeneratedCreate(definition);
insertPartDialog.sceneBounds = () => viewer.getGeometryBounds();

/** Insert a generated definition into the assembly on screen through its dialog. */
function openGeneratedCreate(definition: GeneratedDefinition): void {
  const filePath = currentSceneAbsPath;
  if (!filePath || sceneDocument.current?.kind !== 'assembly') {
    showToast('Open an assembly to insert a generated part or assembly.');
    return;
  }
  generatedDialog.openCreate(definition, filePath);
}

/** Edit the values of a generated insert through its definition's dialog. */
async function openGeneratedEdit(definitionId: string, target: GeneratedEditTarget): Promise<void> {
  const definition = await generatedMenu.find(definitionId);
  if (!definition) {
    showToast(`The generated definition '${definitionId}' isn't in this project's catalog, so its values can't be edited here.`);
    return;
  }
  await generatedDialog.openEdit(definition, target);
}

// A tab reloaded (or navigated away) with a dialog's preview showing: end it.
void PreviewTokens.endOrphan();

// The Project sketch tool. It is armed from the sketch toolbar, but
// its picks are solid edges and faces in the free 3D view, so the routing
// below hands it viewport clicks while it is armed.
const projectionService = new ProjectionPickService(container, viewer);
// The part-mode feature dialogs. Each service below is constructed in toolbar
// order and registered once all of them exist (PartFeatureDialogs.register,
// after the connector); every sibling exit, toolbar sync, timeline edit and
// pick chain on this page iterates the registry rather than naming them.
const featureDialogs = new FeatureDialogRegistry();

/**
 * Every part-mode dialog's onEnter. One dialog owns the viewport at a time:
 * opening one closes the Project tool, the modify tools and every other
 * registered dialog, and drops the neutral-mode highlight. A live sketch
 * session is stashed before the modify exit drops it (unless the caller keeps
 * it), so the sketch dialog comes back when this dialog exits with the sketch
 * still active. The measure selection and the neutral-mode pending plane (a
 * clicked quad, held for the Sketch button) are captured before the exits
 * clear them — the dialogs that seed from the current selection read them
 * from the answer. `id` is the opening dialog's registry id (null for a
 * dialog outside the registry).
 */
function enterPartDialog(
  id: string | null,
  opts: { keepSketchSession?: boolean; clearPendingPlane?: boolean } = {},
): { selection: SelectedEntity[]; pendingPlane: string | null } {
  const pendingPlane = modifyService.pendingPlane;
  projectionService.exit({ resume: 'lazy' });
  if (!opts.keepSketchSession) {
    modifyService.displaceSketchSession();
  }
  modifyService.exit();
  featureDialogs.exitAll(id === null ? {} : { except: id });
  const selection = [...measureController.selection];
  measureController.clearSelection();
  if (opts.clearPendingPlane) {
    modifyService.clearPendingPlane();
  }
  viewer.clearHighlight();
  selectionInfoOverlay.hide();
  return { selection, pendingPlane };
}

// While a create-feature dialog launched from an active sketch is open,
// keep the sketch toolbar pinned in place — the bar stays on the sketch tools
// until the feature is applied — even though the dialog suspends sketch editing
// so the free 3D view can be picked. Derived from the dialogs' own suspend
// state: the sketch-finishing dialogs (`pinsSketchToolbar`) suspend only when
// armed from an active sketch, so a suspended-and-still-armed one means the
// finishing flow is live. An EDIT session (timeline double-click) suspends
// unconditionally — its rollback owns the view, no sketch is being finished —
// so it never pins. On apply the service disarms (isActive false) before
// it resumes, so this reads false at that point and the bar hands off to the
// 3D toolbar; on cancel it resumes the sketch. (The modify service's
// sketch-on-face / New Sketch flow keeps the plain hooks — starting a new
// sketch does drop the bar.)
const syncKeepToolbar = () => sketchService.setKeepToolbar(featureDialogs.pinsSketchToolbar);
// The Sketch button (create group) stays visible while a create dialog is
// up — it disables instead. Recomputed on every dialog arm/disarm, alongside
// the toolbar pin (this fires after a dialog disarms, clearing the pin on apply).
const syncSketchButtonBlocked = () => {
  modifyService.setCreateDialogActive(featureDialogs.blocksSketchButton);
  syncKeepToolbar();
  syncEditFreeze();
};
// A feature edit session (timeline double-click) owns the view: it rolls the
// model back to just before the edited statement. The bar keeps the layout of
// the last full render meanwhile, frozen and inert, until the session ends
// and a full render lands (runSceneServices unfreezes there).
// Only the freeze is driven from the services' armed flips; the unfreeze
// waits for that render so the bar never flashes the rolled-back layout.
const featureEditOpen = () => modifyService.isEditing || featureDialogs.isEditing;
const syncEditFreeze = () => {
  if (featureEditOpen()) {
    navbar.freeze();
  }
};
// The create dialogs' shared sketch-UI suspend/resume: recompute the pin first
// (so it is set before the suspended empty scene would hide the bar), then
// hide/restore the live sketch editing.
const suspendSketchForFeature = () => {
  syncKeepToolbar();
  sketchService.update([]);
};
const resumeSketchForFeature = () => {
  syncKeepToolbar();
  sketchService.update(viewer.currentSceneObjects);
};
// Registered before the sketch toolbar so the create group renders ahead of
// the sketch tools; its `immune` flag keeps it visible in sketch mode, where
// extruding the active sketch is the primary flow.
const extrudeService = new ExtrudeFeatureService(container, viewer, navbar, {
  // The current selection seeds the dialog: one selected face opens as the
  // profile, a curve or edges of a body as the profile of a surface.
  // enterPartDialog captures it before its exits clear it.
  onEnter: () => {
    const { selection } = enterPartDialog('extrude');
    return { seed: selection };
  },
  onActiveChange: syncSketchButtonBlocked,
  onSuspendSketchUI: suspendSketchForFeature,
  onResumeSketchUI: resumeSketchForFeature,
});
// Constructed right after Extrude so its button lands between Extrude and
// Sweep in the create group.
const revolveService = new RevolveFeatureService(container, viewer, navbar, {
  // The current selection seeds the dialog: a curve or edges of a body open
  // it on Surface as the profile. enterPartDialog captures it before its
  // exits clear it.
  onEnter: () => {
    const { selection } = enterPartDialog('revolve');
    return { seed: selection };
  },
  onActiveChange: syncSketchButtonBlocked,
  onSuspendSketchUI: suspendSketchForFeature,
  onResumeSketchUI: resumeSketchForFeature,
});
const sweepService = new SweepFeatureService(container, viewer, navbar, {
  // The current selection seeds the dialog: a closed curve or a loop of
  // edges opens it on Surface as the profile, a helix, an open curve or an
  // open chain of edges is the path. enterPartDialog captures it before its
  // exits clear it.
  onEnter: () => {
    const { selection } = enterPartDialog('sweep');
    return { seed: selection };
  },
  onActiveChange: syncSketchButtonBlocked,
  onSuspendSketchUI: suspendSketchForFeature,
  onResumeSketchUI: resumeSketchForFeature,
});
const loftService = new LoftFeatureService(container, viewer, navbar, {
  // The current selection seeds the dialog: two or more curves or chains of
  // edges open it on Surface as its profiles, two or more faces on Solid.
  // enterPartDialog captures it before its exits clear it.
  onEnter: () => {
    const { selection } = enterPartDialog('loft');
    return { seed: selection };
  },
  onActiveChange: syncSketchButtonBlocked,
  onSuspendSketchUI: suspendSketchForFeature,
  onResumeSketchUI: resumeSketchForFeature,
});
// Constructed after the other create services: its button prepends ahead of
// Extrude, and the Sketch button (modify service) prepends ahead of it —
// the group reads Sketch, Plane, Extrude, Sweep, Loft.
const planeService = new PlaneFeatureService(container, viewer, navbar, {
  // The current highlight seeds the dialog (one edge → edge type, one face →
  // offset, two faces → mid, a selected plane quad → offset on that plane),
  // like the modify tools.
  onEnter: () => {
    // Pending plane and measure selection are mutually exclusive (each click
    // kind clears the other), so at most one of the two seeds is non-empty.
    const { selection, pendingPlane } = enterPartDialog('plane');
    return { entities: selection, planeShapeId: pendingPlane };
  },
  onActiveChange: syncSketchButtonBlocked,
  onSuspendSketchUI: suspendSketchForFeature,
  onResumeSketchUI: resumeSketchForFeature,
});
// The text edit dialog (timeline double-click on a text row). Pick-less:
// it registers with no pick channel and no toolbar button, so it sits
// outside the create group and every pick chain.
const textEditService = new TextEditService(container, viewer, {
  onActiveChange: () => syncEditFreeze(),
  onEnter: () => {
    enterPartDialog('text', { keepSketchSession: true });
  },
  onSuspendSketchUI: suspendSketchForFeature,
  onResumeSketchUI: resumeSketchForFeature,
});
// Applied to every part-rail TimelinePanel — the rail rebuilds the panel when
// the scene kind flips back from assembly, and the hooks must ride along.
function wireTimelinePanel(panel: TimelinePanel): void {
  // A rename's answer: a refusal, or the drawing references it could not follow.
  panel.onRenameAnswer = showRenameAnswer;
  // An armed create dialog takes sketch (or plane) rows clicked in the
  // timeline as its input instead of the default rollback-preview.
  panel.onFeatureIntercept = (obj) => featureDialogs.routeTimelinePick(obj);
  // The rail publishes how much of the scene the column covers, or takes.
  panel.onWidthChange = () => panelRail.sync();
  // Part rows don't navigate: a click makes that part the active part — new
  // statements land inside its callback body instead of at top level — and
  // a click on the active part steps out to the file's top level, the part
  // staying selected in the Parameters panel. Either way the view re-derives
  // its mode from the new scope (a scope ending in an open sketch enters
  // sketch editing).
  panel.setActivePart = (part) => {
    const changed = part === null ? activePartTracker.deactivate() : activePartTracker.activate(part);
    if (changed) {
      paramsPanel.syncParts();
      refreshActivePartScope();
      sheetMetalToolLock.sync();
      sheetMetalWallToolLock.sync();
      // The Shape Properties panel's Part mode shows the timeline's part.
      shapePropertiesModal.syncSelectedPart();
      // The workspaces follow the timeline's active row (the flat pane shows that part's flat).
      workspaceHost.handleActiveRow(activeTimelineRow());
    }
    return changed;
  };
  panel.isPartRowActive = (obj) => activePartTracker.isActive(obj);
  panel.onSetMaterial = (obj) => setMaterialDialog.open(obj);
  panel.onSetAppearance = (obj) => setAppearanceDialog.open(obj);
  // The eye on a sketch, plane or axis row: view state in the viewer, keyed
  // by source location so it survives re-renders. Never written to the
  // file. A row a feature used is hidden until shown; one no feature used
  // is shown until hidden.
  panel.isRowShown = (obj) => {
    if (!obj.sourceLocation) {
      return false;
    }
    const key = sourceLocKey(obj.sourceLocation);
    return isHideableRow(obj) ? !viewer.isRowHidden(key) : viewer.isShown(key);
  };
  panel.onToggleRowShown = (obj) => {
    if (!obj.sourceLocation) {
      return;
    }
    const key = sourceLocKey(obj.sourceLocation);
    if (isHideableRow(obj)) {
      viewer.setRowHidden(key, !viewer.isRowHidden(key));
    } else {
      viewer.setShown(key, !viewer.isShown(key));
    }
  };
  // The eye on an `image()` row: whether its reference picture draws. View
  // state like the one above, never written to the file.
  panel.isImageHidden = (obj) => obj.sourceLocation !== undefined && viewer.isImageHidden(sourceLocKey(obj.sourceLocation));
  panel.onToggleImageHidden = (obj) => {
    if (!obj.sourceLocation) {
      return;
    }
    const key = sourceLocKey(obj.sourceLocation);
    viewer.setImageHidden(key, !viewer.isImageHidden(key));
  };

  // Connector / exposed rows are references, not modeling steps: a click
  // shows what they publish in the viewer instead of a rollback preview. A
  // copy row that copies only connectors shows its whole family — the seeds
  // and every copy.
  panel.onFeatureShow = (obj) => {
    if (obj.type === 'connector' && obj.id != null) {
      viewer.highlightConnector([obj.id]);
    } else if (SceneIndex.copiesOnlyConnectors(obj)) {
      viewer.highlightConnector(SceneIndex.of(viewer.currentSceneObjects).connectorFamilyOf(obj));
    } else if (obj.type === 'exposed') {
      viewer.highlightDetachedShapes(obj.referencedShapes ?? []);
    }
  };
  // A connector row's "Copy…" opens the Copy dialog on that connector.
  panel.onCopyConnector = (obj) => {
    if (obj.id != null) {
      copyService.enterWithConnector(obj.id);
    }
  };
  // Multi-selected rows dropped onto a part row → move their statements
  // into its callback body: dry-run analysis, a confirm for any companion
  // statements, then the acked dispatcher write with auto-revert if the
  // compile still breaks.
  panel.onMoveToPart = (filePath, lines, partLoc) => {
    void handleMoveToPart(filePath, lines, partLoc);
  };
  // The row's Remove: a feature no later statement references goes at
  // once; one that is referenced warns with the list of features the
  // removal takes along and deletes the whole closure on confirm.
  panel.onRemoveFeature = (obj) => {
    void handleRemoveFeature(obj, (line) => panel.visibleRowAt(obj.sourceLocation?.filePath, line)?.name ?? null);
  };
  // Double-clicking an editable feature row (the enter-breakpoint gesture)
  // also opens that feature's dialog prefilled from its statement.
  panel.onFeatureEdit = (obj, index, pause) => {
    void openFeatureEditor(obj, index, pause);
  };
  // An open edit dialog holds the build on its own stop; the gesture's pause
  // lifts it in the same edit, and openFeatureEditor hands the dialog off.
  panel.pauseLiftsActive = () => featureEditOpen();
  // Rows with an edit dialog keep the double-click gesture even while the
  // trailing sketch is active — the dialog suspends the sketch UI itself. A
  // plane row only qualifies when it is a plane() statement's own: the plane a
  // sketch builds for itself opens that sketch, and sketch rows stay blocked
  // while another sketch is being edited. (A project kernel new enough to
  // flag its internal objects leaves that row out of the timeline entirely.)
  // A row an installed package made is read-only (K8): its double-click
  // says so instead of placing a breakpoint in the package's file.
  panel.onReadOnlyRow = (obj) => {
    const file = obj.sourceLocation?.filePath.split('/').pop() ?? 'This row';
    showToast(`${file} belongs to ${obj.package!.name} ${obj.package!.version}, an installed package, so it is read-only: `
      + "its rows can't be edited and its file isn't opened here.");
  };
  panel.isFeatureEditable = (obj) =>
    (obj.package == null && obj.type != null && isEditableRowType(obj.type) && obj.sourceLocation != null
    && !SceneIndex.isConnectorCopy(obj)
    && (obj.type !== 'plane' || isPlaneStatementRow(obj, viewer.currentSceneObjects)))
    || isImageRowEditable(obj);
  // A 2D offset row's edit pauses the build BEFORE its statement (see
  // openFeatureEditor), so its double-click defers the generic breakpoint. A
  // closed sketch row defers it too: its `.close()` must come off first, or
  // the paused build would end in a finished sketch and enter nothing.
  // A picture row pauses after its whole sketch, not after its own
  // statement at the top of the body (see enterImageEdit).
  panel.managesOwnBreakpoint = (obj) =>
    (obj.type != null && PAUSE_BEFORE_ROW_TYPES.has(obj.type)) || isCopy2DRow(obj) || isMirror2DRow(obj)
    || (obj.type === 'sketch' && obj.closed === true) || obj.type === 'image'
    // The sheet metal rules pick nothing: their dialog opens over the whole
    // model, with no pause at the statement.
    || obj.type === SHEET_METAL_RULES_ROW;
}

/** Rows whose edit dialog pauses the build before its own statement. */
const PAUSE_BEFORE_ROW_TYPES = new Set(['offset', 'fillet2d']);

/**
 * A copy statement parses identically in 2D and 3D — the row's unique type
 * tells them apart. The 2D one lives inside a sketch body and follows the
 * offset edit's pause-before contract.
 */
function isCopy2DRow(obj: SceneObjectRender): boolean {
  return obj.uniqueType === 'copy-linear-2d' || obj.uniqueType === 'copy-circular-2d';
}

/**
 * A mirror statement parses identically in 2D and 3D — the row's unique type
 * tells them apart. The 2D one lives inside a sketch body (its first argument
 * is an axis, not a plane) and follows the offset edit's pause-before
 * contract.
 */
function isMirror2DRow(obj: SceneObjectRender): boolean {
  return obj.uniqueType === 'mirror-shape-2d';
}


/**
 * Timeline rows edited outside the registry's dialogs: the modify tools'
 * (shell, fillet, chamfer), and the 2D ops that sit under their sketch and
 * re-open over it there (offset, 2D fillet, projection; an intersect row
 * parses as the project feature and shares its dialog). Slot rows are
 * deliberately absent — the slot edit dialog was removed; a slot statement
 * is edited in code or redrawn.
 */
const OTHER_EDITABLE_ROW_TYPES = new Set([
  'shell', 'fillet', 'chamfer',
  'offset',
  'fillet2d',
  'projection',
  'intersect',
]);

/** Timeline `type` → whether a double-click opens a dialog over the row. */
function isEditableRowType(type: string): boolean {
  return featureDialogs.editsRowType(type) || OTHER_EDITABLE_ROW_TYPES.has(type);
}

/**
 * Each sketch's consumed state (`!visible`) from the last COMPLETE
 * build, keyed by source location. Read when a double-click opens a sketch for
 * editing to decide the Finish Sketch button's behavior — the timeline's own
 * row can't be trusted at that moment, because the gesture's first click rolls
 * the build back to the sketch, which drops its geometry out of scope and
 * flips an unconsumed sketch to `visible: false`. The full-build snapshot is
 * stable across that rollback.
 */
const sketchConsumedByKey = new Map<string, boolean>();

function sketchLocKey(loc: { filePath: string; line: number; column: number }): string {
  return `${loc.filePath}:${loc.line}:${loc.column}`;
}

/**
 * Parse the double-clicked row's statement and open the matching dialog in
 * edit mode. The row index and its exact statement text ride along: the
 * edit session rolls the viewport back to just before that row (the world
 * the statement's arguments see, where its sources can be re-picked) and
 * the text guards the apply against code that drifted mid-session.
 * Statements the dialogs can't faithfully represent (variable dimensions,
 * unrecognized chains) surface the parse refusal as a toast and leave the
 * plain breakpoint behavior in place.
 *
 * `pause` is the gesture's breakpoint edit, acknowledged — the dialog's
 * session rolls back after the render it triggers (see `EditSession.begin`).
 * The pause-before rows place theirs here instead, on the same terms.
 *
 * A dialog already open when the gesture lands is handed off, not
 * cancelled: the pause the timeline placed lifted that dialog's stop with
 * the new one (`pauseLiftsActive`), so the dialog must not lift it again —
 * that second edit's unpaused render used to land after the new dialog's
 * rollback and clear the ghost it had just drawn.
 */
async function openFeatureEditor(
  obj: SceneObjectRender,
  index: number,
  pause?: Promise<PauseAfterResult | null>,
): Promise<void> {
  if (pause && featureEditOpen()) {
    handOffFeatureDialogs();
  }
  if (obj.package) {
    // An installed package's statement: read-only, nothing to open.
    return;
  }
  if (obj.type === 'sketch' && obj.sourceLocation) {
    await enterSketchEdit(obj.sourceLocation, obj.closed === true);
    return;
  }
  if (obj.type === 'image' && obj.sourceLocation) {
    await enterImageEdit(obj);
    return;
  }
  // A connector copy shares its copy statement's call site but is no
  // statement of its own: it never opens a dialog — the copy row edits the
  // pattern, the seed's pen its frame.
  if (!obj.type || !isEditableRowType(obj.type) || !obj.sourceLocation || SceneIndex.isConnectorCopy(obj)) {
    return;
  }
  const target = obj.sourceLocation;
  // A pause-before row (offset, 2D fillet, 2D copy, 2D mirror) deferred the
  // double-click's breakpoint so the parse above reads the unshifted buffer;
  // every outcome except that row's own dialog owes the gesture its classic
  // after-the-statement pause.
  const deferredBreakpoint = (obj.type != null && PAUSE_BEFORE_ROW_TYPES.has(obj.type))
    || isCopy2DRow(obj) || isMirror2DRow(obj);
  const result = await parseFeatureAt(target);
  if (result.ok === false) {
    if (deferredBreakpoint) {
      addBreakpoint(target);
    }
    showEditRefusal(result.reason);
    return;
  }
  if (deferredBreakpoint && result.parsed.feature !== 'offset'
    && result.parsed.feature !== 'fillet' && !(result.parsed.feature === 'copy' && isCopy2DRow(obj))
    && !(result.parsed.feature === 'mirror' && isMirror2DRow(obj))) {
    const liftActive = featureEditOpen();
    if (liftActive) {
      handOffFeatureDialogs();
    }
    pause = pauseAfterStatement(target, liftActive ? { liftActive } : undefined);
  }
  if (result.parsed.feature === 'sketch') {
    // The row's line holds a sketch(), not the feature the row's type
    // suggested: a statement can register objects of another type at its own
    // call site — `sketch('xy', …)` builds itself a plane. The statement is
    // what the dialogs edit, so it opens as the sketch it is (the breakpoint
    // the gesture placed already landed after it).
    await enterSketchEdit(target);
    return;
  }
  const info = { index, type: obj.type, expectedStatement: result.statement, pause };
  const parsed = result.parsed;
  if (parsed.feature === 'copy' && isCopy2DRow(obj)) {
    if (parsed.kind === 'pattern') {
      // Following a repeat is 3D only — a 2D row never parses as it.
      addBreakpoint(target);
      showEditRefusal('This copy follows a repeat — edit it in the source.');
      return;
    }
    // A 2D copy lives inside a sketch body and edits on the sketch rails —
    // the offset edit's pause-before contract, its originals visible and
    // re-pickable in the paused sketch.
    closeFeatureDialogs();
    pauseBeforeSketchStatement(obj, index);
    sketchService.enterCopyEdit(target, { ...parsed, kind: parsed.kind }, result.statement);
    return;
  }
  if (parsed.feature === 'mirror' && isMirror2DRow(obj)) {
    // A 2D mirror lives inside a sketch body and edits on the sketch rails
    // — the copy edit's pause-before contract, its originals visible and
    // re-pickable in the paused sketch. The parse's plane text is its axis.
    closeFeatureDialogs();
    pauseBeforeSketchStatement(obj, index);
    sketchService.enterMirrorEdit(target, parsed, result.statement);
    return;
  }
  // The registered dialog that edits this statement kind. `repeat('mirror' |
  // 'rotate', …)` rows parse as feature 'repeat', so only `mirror()` and
  // `rotate()` rows reach those dialogs; a custom feature's statement goes to
  // its own feature's dialog.
  const dialog = featureDialogs.forStatement(parsed);
  if (dialog?.enterEdit) {
    dialog.enterEdit(target, parsed, info, obj);
    return;
  }
  if (parsed.feature === 'custom') {
    showEditRefusal(`No dialog for ${parsed.id} — the feature catalog doesn't offer it right now. Edit the statement in the code.`);
    return;
  }
  if (parsed.feature === 'offset') {
    // A 2D op lives inside a sketch body: pausing the build just BEFORE its
    // statement puts the sketch its arguments see on screen — the offset's
    // result absent, a removed original visible and re-pickable — the 2D
    // counterpart of EditSession's pre-statement rollback. (The forms of
    // `offset` outside a sketch make offset-surface and offset-curve rows,
    // which the registry's dialogs edit.)
    closeFeatureDialogs();
    pauseBeforeSketchStatement(obj, index);
    sketchService.enterOffsetEdit(target, parsed, result.statement);
  } else if (parsed.feature === 'fillet' && obj.type === 'fillet2d') {
    // A fillet statement parses identically in 2D and 3D — the row's type
    // tells them apart. The 2D one follows the offset's pause-before
    // contract: the paused sketch shows the corners before their arcs.
    closeFeatureDialogs();
    pauseBeforeSketchStatement(obj, index);
    sketchService.enterFilletEdit(target, parsed, result.statement);
  } else if (parsed.feature === 'project') {
    // A projection (or an intersection — same feature, `parsed.op` tells)
    // lives inside a sketch body but reads the 3D scene before
    // it: its edit session rolls the viewport back to just before its row
    // (the fillet/chamfer edit pattern) — the projected edges absent, the
    // statement's sources highlighted and re-pickable in the free 3D view.
    // keepProjection: an already-editing projection dialog must not be
    // cancelled here (that would clear the breakpoint the double-click just
    // placed) — its own re-entry closes it.
    closeFeatureDialogs({ keepProjection: true });
    sketchService.enterProjectionEdit(target, parsed, info);
  } else if (parsed.feature === 'shell' || parsed.feature === 'fillet' || parsed.feature === 'chamfer') {
    // The shell/fillet/chamfer dialog's.
    modifyService.enterEdit(target, parsed, info);
  }
  // A slot statement has no dialog: its rows are not editable (the slot edit
  // dialog was removed), so it never reaches here.
}

/**
 * A picture row edits inside its own sketch: it opens while no sketch is
 * being edited, or while its own is — never over another sketch's session.
 */
function isImageRowEditable(obj: SceneObjectRender): boolean {
  if (obj.type !== 'image' || !obj.sourceLocation) {
    return false;
  }
  return !viewer.isSketchMode || findActiveSketch(viewer.currentSceneObjects)?.id === obj.parentId;
}

/**
 * Re-open a reference picture: its `image()` statement sits at the top of
 * a sketch body, so the sketch opens for editing — paused after the whole
 * sketch, its lines on screen to align the picture against — and the
 * sketch toolbar's Image tool arms on the statement once the sketch is in
 * (at once when it already is the one being edited).
 */
async function enterImageEdit(obj: SceneObjectRender): Promise<void> {
  const sketch = SceneIndex.of(viewer.currentSceneObjects).parent(obj);
  if (sketch?.type !== 'sketch' || !sketch.sourceLocation) {
    showEditRefusal('this picture is not inside a sketch.');
    return;
  }
  closeFeatureDialogs();
  const editing = viewer.isSketchMode && findActiveSketch(viewer.currentSceneObjects)?.id === sketch.id;
  if (!editing) {
    if (sketch.closed !== true) {
      addBreakpoint(sketch.sourceLocation);
    }
    await enterSketchEdit(sketch.sourceLocation, sketch.closed === true);
  }
  sketchService.enterImageEdit(obj.sourceLocation!);
}

/**
 * Pause the build just before a sketch-body statement: the breakpoint goes
 * after the previous statement in the same sketch, so the paused sketch shows
 * what that statement's arguments see. The statement itself shifts down with
 * the inserted `breakpoint();` line — the apply route re-locates it by its
 * captured text (see resolveEditedStatementLine, server side). With no
 * previous sibling the pause degrades to the classic after-the-statement spot.
 */
function pauseBeforeSketchStatement(obj: SceneObjectRender, index: number): void {
  const objects = viewer.currentSceneObjects;
  const line = obj.sourceLocation!.line;
  for (let i = index - 1; i >= 0; i--) {
    const prev = objects[i];
    // A same-line sibling is the statement's own argument registering under
    // its call site — the select a `project(b.endFaces())` spawns — and a
    // breakpoint after it would land after the statement itself.
    if (prev?.parentId != null && prev.parentId === obj.parentId && prev.sourceLocation
      && prev.sourceLocation.line < line) {
      addBreakpoint(prev.sourceLocation);
      return;
    }
  }
  addBreakpoint(obj.sourceLocation!);
}

/**
 * Close the create-feature dialogs. A 2D op dialog docks in the same spot and
 * owns the viewport the same way, so opening one has to clear them — but not
 * the sketch dialog, which it only suspends (`onOpDialogToggle`) and hands
 * back when it closes. A modify pick armed over the old scene retires itself
 * once the render that brings the sketch in arrives.
 */
/**
 * Close every edit dialog for a gesture whose own pause edit lifts the stop
 * the open one holds the build on (see {@link openFeatureEditor}): the
 * sibling closes a dialog's `onEnter` runs, with `handoff` in place of their
 * cancel so none of them lifts that stop a second time.
 */
function handOffFeatureDialogs(): void {
  const editEnd = 'handoff' as const;
  projectionService.exit({ resume: 'lazy', editEnd });
  modifyService.exit({ editEnd });
  featureDialogs.exitAll({ editEnd });
}

function closeFeatureDialogs(opts: { keepProjection?: boolean } = {}): void {
  if (!opts.keepProjection) {
    projectionService.exit({ resume: 'lazy' });
  }
  featureDialogs.exitAll();
  measureController.clearSelection();
  viewer.clearHighlight();
  selectionInfoOverlay.hide();
}

/**
 * Open a sketch statement for editing. Sketch has no edit dialog of its own:
 * the double-click's breakpoint truncates the build at the sketch, and the
 * sketch dialog adopts the render that ends in it. Flag that adoption as the
 * edit it is, so the dialog owns the breakpoint and its close leaves the
 * statement alone. Whether a later feature consumes the sketch (Finish Sketch
 * just removes the breakpoint) or not (Finish Sketch writes `.close()`) comes
 * from the last complete build's snapshot, not the row — the gesture's own
 * rollback has already flipped its `visible` by dropping its geometry out of
 * scope.
 *
 * A sketch that already carries `.close()` is finished, and a build paused
 * after it would end in a closed sketch and enter nothing. Its chain comes
 * off first (an acked edit), and only then does the breakpoint the timeline
 * deferred for this row (`managesOwnBreakpoint`) go in — two host edits in
 * flight would race on the buffer. The edit request is noted after the chain
 * edit rather than before it: the removal's own render may adopt the sketch
 * as a plain session meanwhile, and the note upgrades that session in place.
 */
async function enterSketchEdit(
  loc: { filePath: string; line: number; column: number },
  closedHint?: boolean,
): Promise<void> {
  const row = viewer.currentSceneObjects.find(o =>
    o.type === 'sketch' && o.sourceLocation && sketchLocKey(o.sourceLocation) === sketchLocKey(loc));
  const consumed = sketchConsumedByKey.get(sketchLocKey(loc))
    ?? row?.visible === false;
  const closed = closedHint ?? row?.closed === true;
  if (closed) {
    const result = await setSketchClosed(loc, false);
    if (!result.success) {
      showToast(`Can't reopen the sketch: ${result.reason ?? 'the edit was refused'}`);
      return;
    }
  }
  modifyService.noteSketchEditRequest(loc, consumed, closed);
  if (closed) {
    addBreakpoint(loc);
  }
}

// Transient toast for messages with no dialog to carry them — an edit the
// server refused, a file that changed on disk under an unsaved buffer, an
// undo no button was pressed for.
let editRefusalToast: HTMLDivElement | null = null;
let editRefusalTimer: number | null = null;

function showToast(message: string, ms = 5000): void {
  if (!editRefusalToast) {
    editRefusalToast = document.createElement('div');
    // Below the constraint mini bar (top-[106px]) so refusals don't cover it,
    // and centered on the scene rather than the window — the panel rail and
    // the editor pane take real width off the left.
    editRefusalToast.className = 'fluidcad-scene-message fluidcad-under-constraint-bar absolute left-[calc(50%+var(--fluidcad-scene-left,0px)/2)] '
      + '-translate-x-1/2 z-[1003] max-w-[440px] '
      + 'bg-base-100 border border-base-300 text-base-content rounded-lg px-3 py-2 text-xs leading-snug shadow-md';
    container.appendChild(editRefusalToast);
  }
  editRefusalToast.textContent = message;
  editRefusalToast.classList.remove('hidden');
  if (editRefusalTimer !== null) {
    window.clearTimeout(editRefusalTimer);
  }
  editRefusalTimer = window.setTimeout(() => {
    editRefusalTimer = null;
    editRefusalToast?.classList.add('hidden');
  }, ms);
}

/**
 * What the server answered a rename, said as the page's notice: why it was
 * refused, or which references it could not follow into the drawings (they
 * are left as written). A rename that went through whole says nothing, and
 * a name the file already holds is the editor's host's to say, as before.
 */
function showRenameAnswer(answer: RenameResult): void {
  const message = renameMessage(answer);
  if (message !== null) {
    // A sentence naming files and lines is read slower than a refusal.
    showToast(message, answer.success ? 9000 : 5000);
  }
}

function showEditRefusal(reason: string): void {
  showToast(`Can't edit this feature in a dialog: ${reason}`);
}

/**
 * The timeline drop: dry-run the move so a dependency-closed selection
 * applies silently, an incomplete one confirms its companion set first,
 * and anything unmovable toasts the server's refusal.
 */
async function handleMoveToPart(
  filePath: string,
  lines: number[],
  partLoc: { filePath: string; line: number; column: number },
): Promise<void> {
  const editor = engineClient.editor;
  if (!editor) {
    return;
  }
  if (activeCompileError) {
    showToast("Can't move features while the file has a compile error — fix it first");
    return;
  }
  const part = { line: partLoc.line, column: partLoc.column };
  const probe = await editor.moveToPart(filePath, lines, part, { dryRun: true });
  let moveLines = lines;
  if (!probe.success) {
    if (!probe.needs || probe.needs.length === 0) {
      showToast(`Can't move: ${probe.reason ?? 'unknown error'}`);
      return;
    }
    const confirmed = await confirmMoveDialog(
      'These features depend on others that must move with them. Also moves:',
      probe.needs.map((n) => `${n.name} (line ${n.line})`),
    );
    if (!confirmed) {
      return;
    }
    moveLines = [...new Set([...lines, ...probe.needs.map((n) => n.line)])].sort((a, b) => a - b);
  }
  const result = await editor.moveToPart(filePath, moveLines, part);
  if (!result.success) {
    showToast(`Can't move: ${result.reason ?? 'unknown error'}`);
    return;
  }
  // The move acked: the next render is its verdict. A compile error inside
  // this window auto-reverts through the editor's history.
  moveRevertGuard = { filePath, expiresAt: Date.now() + 10_000 };
}

/**
 * The timeline row's Remove. Sketch geometry and features nothing later
 * references are removed at once, exactly as before; a feature that later
 * statements reference (an extrude's sketch, a fillet's extrude, …) first
 * shows what the removal takes along — the timeline's own names for those
 * rows where it has them — and deletes the whole closure on "Delete". A
 * hole's connectors that nothing else reads go with it either way, unasked:
 * nothing depends on them.
 */
async function handleRemoveFeature(obj: SceneObjectRender, rowNameAt: (line: number) => string | null): Promise<void> {
  const editor = engineClient.editor;
  const loc = obj.sourceLocation;
  if (!editor || !loc) {
    return;
  }
  const probe = await editor.previewRemoveFeature(loc);
  const dependents = probe.dependents ?? [];
  const connectors = probe.connectors ?? [];
  if (!probe.success || (dependents.length === 0 && connectors.length === 0)) {
    // Nothing else goes — or nothing to analyze against (an imported file,
    // a stale render): the plain host-side removal, as before.
    editor.removeFeature(loc);
    return;
  }
  if (dependents.length > 0) {
    const nameFor = (dep: { name: string; line: number }): string =>
      rowNameAt(dep.line) ?? `${dep.name} (line ${dep.line})`;
    const confirmed = await confirmDialog({
      title: 'Delete feature',
      icon: ICON_TRASH,
      message: `${obj.name} is used by later features. Deleting it also deletes:`,
      items: dependents.map(nameFor),
      confirmLabel: 'Delete',
      danger: true,
    });
    if (!confirmed) {
      return;
    }
  }
  const result = await editor.removeFeatureCascade(loc);
  if (!result.success) {
    showToast(`Can't delete: ${result.reason ?? 'unknown error'}`);
  }
}

/**
 * The tab menu's Remove file: deleting from disk can't be undone, so the
 * user confirms first — and hears that unsaved edits go too.
 */
async function confirmRemoveFile(absPath: string): Promise<void> {
  const surface = editorSurface;
  const entry = surface?.models.get(absPath);
  if (!surface || !entry) {
    return;
  }
  const unsaved = surface.models.isDirty(absPath) ? ' Its unsaved changes will be lost.' : '';
  const confirmed = await confirmDialog({
    title: 'Remove file',
    icon: ICON_TRASH,
    message: `This deletes the file from disk and can't be undone.${unsaved}`,
    items: [entry.relPath],
    confirmLabel: 'Remove',
    danger: true,
  });
  if (confirmed) {
    await surface.removeFile(absPath);
  }
}

/**
 * The move-to-part drop's confirm: the dependency closure the server
 * computed, one accept, one cancel.
 */
function confirmMoveDialog(message: string, items: string[]): Promise<boolean> {
  return confirmDialog({ title: 'Move to part', icon: ICON_LIST_TREE, message, items, confirmLabel: 'Move all' });
}

/**
 * A confirm in the feature dialogs' own chrome — the same body box, the
 * icon-and-title header, the primary-plus-ghost footer — centered over the
 * scene. `items` render as a short list under the message. Escape / Enter /
 * backdrop all settle it; the promise resolves exactly once. `danger`
 * styles the accept as a destructive action.
 */
function confirmDialog(opts: {
  title: string;
  icon: string;
  message: string;
  items?: string[];
  confirmLabel: string;
  danger?: boolean;
}): Promise<boolean> {
  return new Promise((resolve) => {
    const backdrop = document.createElement('div');
    backdrop.className = 'absolute inset-0 z-[1004] flex items-end sm:items-center justify-center';
    const card = document.createElement('div');
    card.className = 'flex flex-col items-stretch gap-3.5 bg-base-100 text-base-content text-xs select-none shadow-md '
      + 'w-full border-t border-base-300 rounded-t-xl px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] '
      + 'max-sm:animate-[dialog-slide-up_0.25s_ease-out] motion-reduce:animate-none '
      + 'sm:w-[340px] sm:border sm:rounded-lg sm:pb-4';
    const items = (opts.items ?? []).map((item) => `<li class="truncate">${escapeHtml(item)}</li>`).join('');
    card.innerHTML = `
      <div class="flex items-center gap-2.5">
        <span class="flex items-center justify-center w-4 h-4 shrink-0 [&>svg]:size-4 ${opts.danger ? 'text-error' : 'text-base-content/70'}">${opts.icon}</span>
        <span class="font-medium text-sm">${escapeHtml(opts.title)}</span>
      </div>
      <div class="flex flex-col gap-1.5">
        <p class="text-base-content/70 leading-snug">${escapeHtml(opts.message)}</p>
        ${items ? `<ul class="flex flex-col gap-0.5 pl-3 border-l-2 border-base-300 text-base-content">${items}</ul>` : ''}
      </div>
      <div class="flex items-center justify-end gap-2 pt-1">
        <button data-role="cancel" class="btn btn-ghost btn-sm">Cancel</button>
        <button data-role="ok" class="btn ${opts.danger ? 'btn-error' : 'btn-primary'} btn-sm min-w-20">${escapeHtml(opts.confirmLabel)}</button>
      </div>
    `;
    backdrop.appendChild(card);
    container.appendChild(backdrop);
    const okBtn = card.querySelector<HTMLButtonElement>('[data-role="ok"]')!;
    const cancelBtn = card.querySelector<HTMLButtonElement>('[data-role="cancel"]')!;
    let settled = false;
    const finish = (value: boolean) => {
      if (settled) {
        return;
      }
      settled = true;
      document.removeEventListener('keydown', onKey, true);
      backdrop.remove();
      resolve(value);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        finish(false);
      } else if (e.key === 'Enter') {
        e.stopPropagation();
        finish(true);
      }
    };
    document.addEventListener('keydown', onKey, true);
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) {
        finish(false);
      }
    });
    okBtn.addEventListener('click', () => finish(true));
    cancelBtn.addEventListener('click', () => finish(false));
  });
}

const sketchService = new SketchToolbarService(container, viewer, projectionService, navbar);
sketchService.onConstraintPick = (pick) => {
  if (currentRail?.kind === 'part' && pick.objId) {
    currentRail.timeline.setPickedFeature(pick.objId);
  }
};
const modifyService = new ModifyPickService(container, viewer, navbar, {
  onActiveChange: () => syncEditFreeze(),
  // Hand the current highlight over as the tool's initial input: whatever the
  // user already clicked (measure owns that selection) seeds the pick set.
  onEnter: () => {
    projectionService.exit({ resume: 'lazy' });
    featureDialogs.exitAll();
    const seed = [...measureController.selection];
    measureController.clearSelection();
    selectionInfoOverlay.hide();
    return seed;
  },
  // Sketch-on-face armed from inside a sketch: the sketch toolbar and tools
  // release input while faces are picked, and return if the pick is cancelled.
  onSuspendSketchUI: suspendSketchForFeature,
  onResumeSketchUI: resumeSketchForFeature,
  // Snap options live in the sketch dialog; the toolbar service owns the
  // state and pushes changes into the live tools' snap controllers.
  onSnapVerticesChange: (checked) => sketchService.setSnapToVertices(checked),
  onSnapGridChange: (checked) => sketchService.setSnapToGrid(checked),
  onAutoConstraintsChange: (checked) => sketchService.setAutoConstraints(checked),
});
// The dialogs dock at top-[196px] right-4: the sketch dialog steps aside
// while a 2D op dialog (fillet, offset) is open and returns when it closes.
sketchService.onOpDialogToggle = (open) => modifyService.setSketchPanelSuspended(open);
// Wrap, Rib and Hole share a navbar group of their own, built after the
// modify service so it follows Fillet, Chamfer and Draft and comes ahead of
// Repeat and Copy (…, Loft, Shell, | Fillet, Chamfer, Draft, | Wrap, Rib,
// Hole, | Repeat, Copy). Wrap registers the group; Rib and Hole join it in
// construction order.
const wrapService = new WrapFeatureService(container, viewer, navbar, {
  onEnter: () => {
    enterPartDialog('wrap');
  },
  onActiveChange: syncSketchButtonBlocked,
  onSuspendSketchUI: suspendSketchForFeature,
  onResumeSketchUI: resumeSketchForFeature,
});
const ribService = new RibFeatureService(container, viewer, navbar, {
  onEnter: () => {
    enterPartDialog('rib');
  },
  onActiveChange: syncSketchButtonBlocked,
  onSuspendSketchUI: suspendSketchForFeature,
  onResumeSketchUI: resumeSketchForFeature,
});
const holeService = new HoleFeatureService(container, viewer, navbar, {
  onEnter: () => {
    enterPartDialog('hole');
  },
  onActiveChange: syncSketchButtonBlocked,
  onSuspendSketchUI: suspendSketchForFeature,
  onResumeSketchUI: resumeSketchForFeature,
});
// Constructed after the Wrap, Rib and Hole group so its solo navbar group
// registers after it — Repeat and Copy follow Hole on the bar.
const repeatService = new RepeatFeatureService(container, viewer, navbar, {
  // The current selection state seeds the dialog: a pending plane or one
  // face opens the Mirror type with it as the plane, one edge the Linear type
  // with it as the axis. enterPartDialog captures both before its exits clear
  // them.
  onEnter: () => {
    const { selection, pendingPlane } = enterPartDialog('repeat', { clearPendingPlane: true });
    return { seed: selection, pendingPlaneShapeId: pendingPlane };
  },
  onActiveChange: syncSketchButtonBlocked,
  onSuspendSketchUI: suspendSketchForFeature,
  onResumeSketchUI: resumeSketchForFeature,
});
// Constructed after the repeat service so the two solid-level replay buttons
// sit together at the end of the bar (…, Repeat, Copy).
const copyService = new CopyFeatureService(container, viewer, navbar, {
  // The current selection seeds the dialog: every selected face/edge
  // resolves to its owning solid, opening as a target chip. enterPartDialog
  // captures it before its exits clear it.
  onEnter: () => {
    const { selection } = enterPartDialog('copy', { clearPendingPlane: true });
    return { seed: selection };
  },
  onActiveChange: syncSketchButtonBlocked,
  onSuspendSketchUI: suspendSketchForFeature,
  onResumeSketchUI: resumeSketchForFeature,
});
// Constructed after the copy service so its own navbar group follows the
// repeat group (…, Repeat, Copy, | Boolean, Split, | Transform ▾).
const booleanService = new BooleanFeatureService(container, viewer, navbar, {
  // The current selection seeds the dialog: every selected face/edge
  // resolves to its owning solid, opening as a target chip. enterPartDialog
  // captures it before its exits clear it.
  onEnter: () => {
    const { selection } = enterPartDialog('boolean', { clearPendingPlane: true });
    return { seed: selection };
  },
  onActiveChange: syncSketchButtonBlocked,
  onSuspendSketchUI: suspendSketchForFeature,
  onResumeSketchUI: resumeSketchForFeature,
});
// Constructed after the boolean service so Split joins its group, right
// after the Boolean button: the tools that combine or part bodies.
const splitService = new SplitFeatureService(container, viewer, navbar, {
  // The current selection seeds the dialog: every selected face/edge
  // resolves to its owning solid or surface, opening as a target chip, and
  // a pending plane fills the cut slot. enterPartDialog captures both before
  // its exits clear them.
  onEnter: () => {
    const { selection, pendingPlane } = enterPartDialog('split', { clearPendingPlane: true });
    return { seed: selection, pendingPlaneShapeId: pendingPlane };
  },
  onActiveChange: syncSketchButtonBlocked,
  onSuspendSketchUI: suspendSketchForFeature,
  onResumeSketchUI: resumeSketchForFeature,
  filePath: () => currentSceneAbsPath,
});
// The toolbar's dropdowns: Transform after the boolean group, then Curves and
// Surfaces, each in a group of its own (`… Repeat, Copy | Boolean, Split |
// Transform ▾ | Curves ▾ | Surfaces ▾ | Color …`), in the order built here.
// Each tool in them is a hand-wired dialog service opened from the cell its
// menu's `add()` returns, with the cell's label, tip, icon and order written
// there. A tool pinned from its dropdown sits on the bar right after the
// menu's button (`toolbarPins`, shared with the Custom dropdowns).
const transformMenu = new ToolMenu(navbar, {
  group: 'transform',
  label: 'Transform',
  icon: 'transform',
  tip: 'Transform tools',
  tool: 'transform',
  bench: 'Transform',
  quickFindPrefix: 'part',
  emptyText: 'No tools yet',
  pins: toolbarPins,
});
// The Transform dropdown's tools, in its order: Mirror, Translate, Rotate.
const mirrorService = new MirrorFeatureService(container, viewer, navbar,
  transformMenu.add({
    id: 'mirror',
    label: 'Mirror',
    iconSrc: iconUrl('mirror'),
    tip: 'Mirror solids across a plane',
    order: 0,
  }),
  {
    // The current selection state seeds the dialog: every selected face/edge
    // resolves to its owning solid, opening as a target chip, and a pending
    // plane fills the plane slot. enterPartDialog captures both before its
    // exits clear them.
    onEnter: () => {
      const { selection, pendingPlane } = enterPartDialog('mirror', { clearPendingPlane: true });
      return { seed: selection, pendingPlaneShapeId: pendingPlane };
    },
    onActiveChange: syncSketchButtonBlocked,
    onSuspendSketchUI: suspendSketchForFeature,
    onResumeSketchUI: resumeSketchForFeature,
    // A sheet metal part mirrors a body as a new body only: the dialog's
    // Add tab is ruled out there, for a new statement and an edited one.
    inSheetMetalPart: (target) => target
      ? sheetMetalRulesService.statesRulesAround(target)
      : sheetMetalRulesService.partStatesRules,
  });
const translateCell = transformMenu.add({
  id: 'translate',
  label: 'Translate',
  iconSrc: iconUrl('translate'),
  tip: 'Translate solids along the world axes',
  order: 10,
});
const translateService = new TranslateFeatureService(container, viewer, navbar, translateCell,
  {
    // The current selection seeds the dialog: every selected face/edge
    // resolves to its owning solid, opening as a target chip. enterPartDialog
    // captures it before its exits clear it.
    onEnter: () => {
      const { selection } = enterPartDialog('translate', { clearPendingPlane: true });
      return { seed: selection };
    },
    onActiveChange: syncSketchButtonBlocked,
    onSuspendSketchUI: suspendSketchForFeature,
    onResumeSketchUI: resumeSketchForFeature,
  });
const rotateCell = transformMenu.add({
  id: 'rotate',
  label: 'Rotate',
  iconSrc: iconUrl('rotate'),
  tip: 'Rotate solids around an axis',
  order: 20,
});
const rotateService = new RotateFeatureService(container, viewer, navbar, rotateCell,
  {
    // The current selection seeds the dialog: every selected face/edge
    // resolves to its owning solid, opening as a target chip. enterPartDialog
    // captures it before its exits clear it.
    onEnter: () => {
      const { selection } = enterPartDialog('rotate', { clearPendingPlane: true });
      return { seed: selection };
    },
    onActiveChange: syncSketchButtonBlocked,
    onSuspendSketchUI: suspendSketchForFeature,
    onResumeSketchUI: resumeSketchForFeature,
  });
// The Curves and Surfaces dropdowns, built after the transform tools so
// their groups sit between the Transform dropdown and Color.
const curvesMenu = new ToolMenu(navbar, {
  group: 'curves',
  label: 'Curves',
  icon: 'curves',
  tip: 'Curve tools',
  tool: 'curves',
  bench: 'Curves',
  quickFindPrefix: 'part',
  emptyText: 'No tools yet',
  pins: toolbarPins,
});
const surfacesMenu = new ToolMenu(navbar, {
  group: 'surfaces',
  label: 'Surfaces',
  icon: 'surfaces',
  tip: 'Surface tools',
  tool: 'surfaces',
  bench: 'Surfaces',
  quickFindPrefix: 'part',
  emptyText: 'No tools yet',
  pins: toolbarPins,
});
// The Sheet Metal dropdown follows Surfaces; each sheet metal tool adds its cell.
const sheetMetalMenu = new ToolMenu(navbar, {
  group: 'sheet-metal',
  label: 'Sheet Metal',
  icon: 'sheet-metal',
  tip: 'Sheet metal tools',
  tool: 'sheet-metal',
  bench: 'Sheet Metal',
  quickFindPrefix: 'part',
  emptyText: 'No tools yet',
  pins: toolbarPins,
});
const sheetMetalRulesService = new SheetMetalRulesService(container, viewer,
  sheetMetalMenu.add({
    id: 'sheet-metal-rules',
    label: 'Rules',
    iconSrc: iconUrl('sheet-metal-rules'),
    tip: 'Set the sheet thickness, bend radius, K-factor and reliefs of the part',
    order: 0,
  }),
  {
    onEnter: () => {
      enterPartDialog('sheet-metal-rules');
    },
    onActiveChange: syncSketchButtonBlocked,
    onSuspendSketchUI: suspendSketchForFeature,
    onResumeSketchUI: resumeSketchForFeature,
    activePart: () => activePartTracker.location,
    // A part that states its rules already has them edited, not stated twice.
    onEditRow: (row) => openSheetMetalRules(row),
  });
/** Open the Rules dialog over `rules`, the row of a part's own statement, or for a new statement without one. */
function openSheetMetalRules(rules: SceneObjectRender | null): void {
  if (!rules || currentRail?.kind !== 'part' || !currentRail.timeline.editRow(rules)) {
    sheetMetalRulesService.enter();
  }
}
const tabService = new TabFeatureService(container, viewer,
  sheetMetalMenu.add({
    id: 'tab',
    label: 'Tab',
    iconSrc: iconUrl('tab'),
    tip: 'Make a flat wall of the sheet from a sketch',
    order: 10,
  }),
  {
    onEnter: () => {
      enterPartDialog('tab');
    },
    onActiveChange: syncSketchButtonBlocked,
    onSuspendSketchUI: suspendSketchForFeature,
    onResumeSketchUI: resumeSketchForFeature,
    // The thickness is the rules': the dialog shows what the part states and links to where it is stated.
    rulesFor: (tab) => rulesOfTab(tab),
    onEditRules: (tab) => openSheetMetalRules(rulesOfTab(tab)),
  });
/** The rules row a tab follows: those around an existing statement, or of the part a new one lands in. */
function rulesOfTab(tab: TabPlace): SceneObjectRender | null {
  return 'statement' in tab ? sheetMetalRulesService.rulesAround(tab.statement) : sheetMetalRulesService.rulesInPart(tab.part);
}
const flangeCell = sheetMetalMenu.add({
  id: 'flange',
  label: 'Flange',
  iconSrc: iconUrl('flange'),
  tip: 'Bend a wall up from an edge of a wall',
  order: 20,
});
const flangeService = new FlangeFeatureService(container, viewer, flangeCell,
  {
    onEnter: () => {
      enterPartDialog('flange');
    },
    onActiveChange: syncSketchButtonBlocked,
    onSuspendSketchUI: suspendSketchForFeature,
    onResumeSketchUI: resumeSketchForFeature,
    // The thickness and what a bend follows are the rules': the dialog shows what the part states and links to where it is stated.
    rulesFor: (flange) => rulesOfTab(flange),
    onEditRules: (flange) => openSheetMetalRules(rulesOfTab(flange)),
  });
// A flange narrower than its edge wears its distances on the model while
// its dialog is open: each a dimension to type into, each end an arrow to drag.
const flangeSpanOverlay = new FlangeSpanOverlay(viewer, container, flangeService);
flangeService.onFrameChanged = () => flangeSpanOverlay.refresh();
const contourFlangeService = new ContourFlangeFeatureService(container, viewer,
  sheetMetalMenu.add({
    id: 'contour-flange',
    label: 'Contour Flange',
    iconSrc: iconUrl('contour-flange'),
    tip: 'Fold an open sketch profile into walls and bends',
    order: 30,
  }),
  {
    onEnter: () => {
      enterPartDialog('contour-flange');
    },
    onActiveChange: syncSketchButtonBlocked,
    onSuspendSketchUI: suspendSketchForFeature,
    onResumeSketchUI: resumeSketchForFeature,
    // The thickness is the rules': the dialog shows what the part states, or asks for it to start a part without rules.
    rulesFor: (place) => rulesOfTab(place),
    onEditRules: (place) => openSheetMetalRules(rulesOfTab(place)),
  });
// Along edges a contour flange is placed on them as a flange is: the same dimensions on the model.
const contourFlangeSpanOverlay = new FlangeSpanOverlay(viewer, container, contourFlangeService);
contourFlangeService.onFrameChanged = () => contourFlangeSpanOverlay.refresh();
const loftedFlangeService = new LoftedFlangeFeatureService(container, viewer,
  sheetMetalMenu.add({
    id: 'lofted-flange',
    label: 'Lofted Flange',
    iconSrc: iconUrl('lofted-flange'),
    tip: 'Join two sketch profiles with a sheet that unfolds: a square-to-round, a cone, a hopper',
    order: 35,
  }),
  {
    onEnter: () => {
      enterPartDialog('lofted-flange');
    },
    onActiveChange: syncSketchButtonBlocked,
    onSuspendSketchUI: suspendSketchForFeature,
    onResumeSketchUI: resumeSketchForFeature,
    // The thickness is the rules': the dialog shows what the part states, or asks for it to start a part without rules.
    rulesFor: (place) => rulesOfTab(place),
    onEditRules: (place) => openSheetMetalRules(rulesOfTab(place)),
  });
// Where a lofted flange's sheet is split wears a marker on the first profile while its dialog is open.
const loftedFlangeRipMarker = new RipMarkerOverlay(viewer, loftedFlangeService);
loftedFlangeService.onRipChanged = () => loftedFlangeRipMarker.refresh();
const bendCell = sheetMetalMenu.add({
  id: 'bend',
  label: 'Bend',
  iconSrc: iconUrl('bend'),
  tip: 'Fold a wall along a line drawn on it',
  order: 40,
});
const bendService = new BendFeatureService(container, viewer, bendCell,
  {
    onEnter: () => {
      enterPartDialog('bend');
    },
    onActiveChange: syncSketchButtonBlocked,
    onSuspendSketchUI: suspendSketchForFeature,
    onResumeSketchUI: resumeSketchForFeature,
    // The thickness and what a bend follows are the rules': the dialog shows what the part states and links to where it is stated.
    rulesFor: (place) => rulesOfTab(place),
    onEditRules: (place) => openSheetMetalRules(rulesOfTab(place)),
  });
// The side a bend keeps wears an arrow on each line while its dialog is
// open: a click on one keeps the other side.
const bendSideOverlay = new BendSideOverlay(viewer, container, bendService);
bendService.onFrameChanged = () => bendSideOverlay.refresh();
const jogCell = sheetMetalMenu.add({
  id: 'jog',
  label: 'Jog',
  iconSrc: iconUrl('jog'),
  tip: 'Step a wall along a line drawn on it: two opposite bends',
  order: 45,
});
const jogService = new JogFeatureService(container, viewer, jogCell,
  {
    onEnter: () => {
      enterPartDialog('jog');
    },
    onActiveChange: syncSketchButtonBlocked,
    onSuspendSketchUI: suspendSketchForFeature,
    onResumeSketchUI: resumeSketchForFeature,
    // The thickness and what both bends follow are the rules': the dialog shows what the part states and links to where it is stated.
    rulesFor: (place) => rulesOfTab(place),
    onEditRules: (place) => openSheetMetalRules(rulesOfTab(place)),
  });
// The side a jog keeps wears an arrow on its line, as a bend's does: a
// click on it keeps the other side.
const jogSideOverlay = new BendSideOverlay(viewer, container, jogService);
jogService.onFrameChanged = () => jogSideOverlay.refresh();
const hemCell = sheetMetalMenu.add({
  id: 'hem',
  label: 'Hem',
  iconSrc: iconUrl('hem'),
  tip: 'Fold the border of a wall back on itself',
  order: 50,
});
const hemService = new HemFeatureService(container, viewer, hemCell,
  {
    onEnter: () => {
      enterPartDialog('hem');
    },
    onActiveChange: syncSketchButtonBlocked,
    onSuspendSketchUI: suspendSketchForFeature,
    onResumeSketchUI: resumeSketchForFeature,
    // The thickness and what a hem follows are the rules': the dialog shows what the part states and links to where it is stated.
    rulesFor: (place) => rulesOfTab(place),
    onEditRules: (place) => openSheetMetalRules(rulesOfTab(place)),
  });
// A hem narrower than its edge is placed on it as a flange is: the same dimensions on the model.
const hemSpanOverlay = new FlangeSpanOverlay(viewer, container, hemService);
hemService.onFrameChanged = () => hemSpanOverlay.refresh();
const cutoutCell = sheetMetalMenu.add({
  id: 'cutout',
  label: 'Cut-out',
  iconSrc: iconUrl('cutout'),
  tip: 'Cut a sketch profile out of the walls, square to the sheet',
  order: 60,
});
const cutoutService = new CutoutFeatureService(container, viewer, cutoutCell,
  {
    onEnter: () => {
      enterPartDialog('cutout');
    },
    onActiveChange: syncSketchButtonBlocked,
    onSuspendSketchUI: suspendSketchForFeature,
    onResumeSketchUI: resumeSketchForFeature,
  });
const unbendCell = sheetMetalMenu.add({
  id: 'unbend',
  label: 'Unbend',
  iconSrc: iconUrl('unbend'),
  tip: 'Lay bends flat to cut across them, then fold them back with Rebend',
  order: 70,
});
const unbendService = new UnbendFeatureService(container, viewer, unbendCell,
  {
    onEnter: () => {
      enterPartDialog('unbend');
    },
    onActiveChange: syncSketchButtonBlocked,
    onSuspendSketchUI: suspendSketchForFeature,
    onResumeSketchUI: resumeSketchForFeature,
  });
const rebendCell = sheetMetalMenu.add({
  id: 'rebend',
  label: 'Rebend',
  iconSrc: iconUrl('rebend'),
  tip: 'Fold back the bends an unbend laid flat',
  order: 71,
});
const rebendService = new RebendFeatureService(container, viewer, rebendCell,
  {
    onEnter: () => {
      enterPartDialog('rebend');
    },
    onActiveChange: syncSketchButtonBlocked,
    onSuspendSketchUI: suspendSketchForFeature,
    onResumeSketchUI: resumeSketchForFeature,
  });
// A sheet metal part's body cannot be moved, turned or copied as it is: the
// three tools are off, saying why, while such a part is the active one.
const sheetMetalToolLock = new SheetMetalToolLock(
  [translateCell, rotateCell, copyService],
  () => sheetMetalRulesService.partStatesRules,
);
// A flange grows from a wall of a sheet metal part, a bend and a hem fold
// one, a jog steps one, a cut-out cuts one, and an unbend and a rebend lay
// its bends flat and fold them back: their cells are off, saying so, while
// the part new statements land in states no rules.
const sheetMetalWallToolLock = new SheetMetalToolLock(
  [flangeCell, bendCell, jogCell, hemCell, cutoutCell, unbendCell, rebendCell],
  () => !sheetMetalRulesService.partStatesRules,
  FlangeFeatureService.NEEDS_RULES,
);
/**
 * The facts the engine told of the scene on screen (`scene-rendered`'s
 * `facts`: `sheetMetal`, `mates`, `sectionView`, a provider's id): what a
 * workspace waits on (`WorkspaceSpec.when`). Null before the first scene, and for
 * a scene told with none (an engine that predates facts).
 */
let sceneFacts: readonly string[] | null = null;
// Models a workspace builds off screen (docs/offscreen-models-plan.md): the model on
// screen with other values, or a part the user picked, built one at a time for
// every workspace behind the user's renders, and drawn by one thumbnail renderer;
// the scene, its camera and the session's values are never touched.
const modelBuilds = new ModelBuilds();
// The workspaces: each beside the model with its own title bar and
// buttons, seated, opened and remembered by the host (docs/workspace-panels-plan.md).
// The buttons are the page's commands, in Quick Find while their workspace is open.
// A workspace waits on a fact of the scene (the flat pane on `sheetMetal`), and its
// launcher is off, saying why, while the scene does not hold it. A split workspace
// belongs to the model file it was opened beside: it goes when another model is
// on screen and comes back with its own (the files remembered from the
// project's root, which `projectKey` gives).
const workspaceHost = new WorkspaceHost({
  container,
  scene: document.getElementById('fluidcad-scene') ?? container,
  highlight: new LiveHighlight(() => viewer.sceneContext),
  sceneKind: () => sceneDocument.current?.kind ?? null,
  sceneFacts: () => sceneFacts,
  projectKey: () => projectRoot(),
  refitModel: (coverLeft) => viewer.fitViewBeside(coverLeft),
  commands: commandRegistry,
  // A document's page in the model's place (an `.html` tab) takes the bar over: its buttons only.
  toolbar: navbar,
  // What a workspace reads of the model's selection: the measure selection, as the chat's scene host lends it.
  selection: {
    selection: () => measureController.selection,
    addSelectionListener: (fn) => measureController.addSelectionListener(() => fn()),
    clearSelection: () => measureController.clearSelection(),
  },
  // A workspace's session values are the file's on screen, each file keeping its own while another tab shows.
  filePath: () => sceneDocument.current?.absPath ?? null,
  // What a workspace asks the engine's providers (the flat pane its flat patterns).
  query: queryProvider,
  // What a workspace builds off screen: one line of builds for the page, shared by every workspace.
  models: modelBuilds,
  // A workspace's Export (the flat pane's): the Export dialog on one of the engine's outputs, for the scene on screen, with the data a page hands it.
  openOutput: (id, args, input) => exportDialog.showOutput(sceneExportTarget(), id, args, input),
  // A workspace that asks for one has a button in the side rail, after the app's.
  rail: panelRail,
});
// The flat pattern of the sheet metal parts on screen, in a workspace beside the
// model (under it on a narrow window) with the bend table; its cell toggles it.
const flatWorkspace = workspaceHost.register(FLAT_WORKSPACE, FlatViewService.module());
flatWorkspace.bindLauncher(
  sheetMetalMenu.add({
    id: 'flat-pattern',
    label: 'Flat Pattern',
    iconSrc: iconUrl('flat-pattern'),
    tip: 'Show the part unfolded beside the model, with its bend table',
    order: 90,
  }),
);
// A flat pattern exported from anywhere lies on the face the pane shows it on:
// read from the workspace's session for the file on screen, open or not.
exportDialog.setFlatFaces(() => FlatViewService.fixedFacesIn(flatWorkspace.session()));
// The Page workspace: an agent's HTML page beside the model, shown through the
// server (/api/html-view) in a sandboxed frame of its own. Only an agent
// opens it (MCP's show_html with `reveal`); no toolbar or rail button, and
// Quick Find's "Page" brings it back while the server holds a page an agent
// showed, as does the eye on the chat card of the call that showed it. It
// shares the split slot with the flat pane, one at a time.
const htmlWorkspace = workspaceHost.register(HTML_WORKSPACE, HtmlViewWorkspace.module({
  list: listHtmlViews,
  report: reportHtmlView,
  showAgain: showHtmlViewAgain,
  // "Open source" of a file an agent showed: its tab with its code in the
  // in-page editor (the page in the model's place), or the file in the host's.
  openSource: (absPath) => {
    if (editorSurfaceEnabled) {
      withEditorSurface((surface) => {
        void surface.gotoSource({ filePath: absPath, line: 1, column: 0 });
      });
    } else {
      gotoSource({ filePath: absPath, line: 1, column: 0 });
    }
  },
}));
HtmlViewWorkspace.registerQuickFind(commandRegistry, htmlWorkspace);
// An `.html` / `.htm` file's tab: its page in the model's place (the full
// slot), served the same way, while the tab is active. The `html` file kind
// names it; the Code editor button shows the file's code beside it. It never
// touches the Page workspace, which stays beside it when an agent has it open.
const htmlPageWorkspace = workspaceHost.register(HTML_PAGE_WORKSPACE, HtmlPageWorkspace.module({
  list: listHtmlViews,
  report: reportHtmlView,
  showFile: showHtmlFile,
}));
// A drawing's sheet in the model's place while a `*.drawing.js` file is the
// scene (its file kind names the workspace): the sheet pane, with the panel
// column kept beside it for the Sheets list and the drawing's timeline. The
// drawing on screen holds it open (DrawingMode), as a document's tab would.
const sheetWorkspace = workspaceHost.register(SHEET_WORKSPACE, SheetWorkspace.module({
  onPick: (viewId) => drawingMode.pickView(viewId),
  onExport: () => openSceneExport(),
  // The views with the mouse (SheetEdits): a drop, a nudge, a tool's click, the Delete key.
  onMove: (viewId, at) => void sheetEdits.move(viewId, at),
  onDelete: (viewId) => void sheetEdits.remove(viewId),
  onInsert: (at) => void sheetEdits.insert(at),
  onProject: (parentId, side, at) => void sheetEdits.project(parentId, side, at),
  // Escape: an annotation tool and a section tool step back a pick before they are put down; a view tool is put down.
  onToolCancel: () => (sheetSections.armed !== null ? sheetSections.escape() : sheetAnnotations.armed !== null ? sheetAnnotations.escape() : sheetEdits.cancelTool()),
  // One tool has the pane: arming one puts the other kinds down first.
  onInsertTool: () => {
    sheetAnnotations.cancelTool();
    sheetSections.cancelTool();
    sheetEdits.toggleInsert();
  },
  onProjectedTool: () => {
    sheetAnnotations.cancelTool();
    sheetSections.cancelTool();
    sheetEdits.toggleProjected();
  },
  // Section and detail views with the mouse (SheetSections): the two tools, a dragged cutting line, a dragged circle.
  onSectionTool: (tool) => {
    sheetEdits.cancelTool();
    sheetAnnotations.cancelTool();
    sheetSections.toggle(tool);
  },
  onCutMove: (rowId, through) => void sheetSections.moveCut(rowId, through),
  onCircleMove: (rowId, change) => void sheetSections.moveCircle(rowId, change),
  onCutAdd: (rowId, index, point) => void sheetSections.addCutPoint(rowId, index, point),
  onRectangleMove: (rowId, corners) => void sheetSections.moveRectangle(rowId, corners),
  onCropMove: (rowId, crop) => void sheetSections.moveCrop(rowId, crop),
  onBreakMove: (rowId, change) => void sheetSections.moveBreak(rowId, change),
  // Backspace takes the last point of a cutting line being drawn back; no other tool keeps points to take.
  onToolBack: () => sheetSections.backspace(),
  // The annotations with the mouse (SheetAnnotations): the tools' picks, a dragged value, a dragged note.
  onAnnotationTool: (tool) => {
    sheetEdits.cancelTool();
    sheetSections.cancelTool();
    sheetAnnotations.toggle(tool);
  },
  onPickMove: (hit, cursor, options) => (sheetSections.armed !== null ? sheetSections.pickMove(hit, cursor, options) : sheetAnnotations.pickMove(hit, cursor, options)),
  onPickClick: (hit, cursor, options) => void (sheetSections.armed !== null ? sheetSections.pickClick(hit, cursor, options) : sheetAnnotations.pickClick(hit, cursor, options)),
  // A crop, a break and a detail's boundary are drawn by a drag as by two clicks; the annotation tools take none.
  onPickDragStart: (hit, cursor, options) => sheetSections.pickDragStart(hit, cursor, options),
  onPickDragCancel: () => sheetSections.pickDragCancel(),
  onToolNext: () => (sheetSections.armed !== null ? sheetSections.next() : sheetAnnotations.next()),
  onLabelMove: (rowId, labelAt) => void sheetAnnotations.moveLabel(rowId, labelAt),
  onNoteMove: (rowId, at) => void sheetAnnotations.moveNote(rowId, at),
  // The page's own Undo and Redo are under the sheet's buttons: these step the same history.
  onHistory: (action) => void runEditorHistory(action),
  onDangling: () => drawingMode.pickDangling(),
}));
const drawingMode = new DrawingMode({
  host: workspaceHost,
  workspace: sheetWorkspace,
  rail: () => (currentRail?.kind === 'drawing' ? currentRail.rail : null),
  gotoSource: (location) => engineClient.editor?.gotoSource(location, { revealEditor: false }),
  changed: () => {
    editorHistory.refresh();
    sheetEdits.changed();
    sheetAnnotations.changed();
    sheetSections.changed();
  },
});
// The sheet's Undo and Redo: greyed without a step to take, whenever that changes.
editorHistory.subscribe(steps => sheetWorkspace.instance.setHistory(steps));
sheetPanelChanged = () => sheetWorkspace.instance.panelChanged();
const sheetExportDialog = new SheetExportDialog(container, { exportSheet, deliver: deliverFile });
const sheetSettingsPopover = new SheetSettingsPopover(container);
// The pictures of the parts a drawing's part choices list (the Insert view panel, Create drawing): drawn of
// each part's scan by the renderer the Insert dialog's tiles have, and its GL context let go of once a list is drawn.
const drawingPartThumbs = new PartThumbnailRenderer();
const drawingPartThumbnails = {
  of: (part: CatalogPart) => drawingPartThumbs.render(part.objects, part.rootId),
  release: () => drawingPartThumbs.dispose(),
};
const sheetEdits: SheetEdits = new SheetEdits({
  api: { ...drawingEditsApi, getPartCatalogFiles: () => getPartCatalogFiles(), scanPartCatalogFile: (absPath) => scanPartCatalogFile(absPath) },
  drawing: drawingMode,
  pane: () => sheetWorkspace.instance.pane,
  properties: new ViewPropertiesPanel(container, {
    onSet: (changes) => void sheetEdits.setProperties(changes),
    onAlign: (aligned) => void sheetEdits.align(aligned),
    // "Crop" and "Add a break": the tool that draws the one or the other on the picked view.
    onTrim: (tool) => {
      const picked = drawingMode.picked;
      if (picked) {
        sheetEdits.cancelTool();
        sheetAnnotations.cancelTool();
        sheetSections.startTrim(tool, picked.id);
      }
    },
    onRename: (name) => sheetEdits.renamePicked(name),
    onDelete: () => void sheetEdits.removePicked(),
    onClose: () => drawingMode.pickView(null),
  }),
  insertPanel: new InsertViewPanel(container, {
    onChange: () => sheetEdits.insertChanged(),
    onCancel: () => sheetEdits.cancelTool(),
  }),
  rename: (location, name) => void engineClient.editor?.renameFeature(location, name).then(showRenameAnswer),
  confirm: (options) => confirmDialog({ ...options, icon: ICON_TRASH, danger: true }),
  toast: (message) => showToast(message),
  askSheet: (anchor, request) => sheetSettingsPopover.open(anchor, request),
  setToolPressed: (tool, pressed) => sheetWorkspace.instance.setToolPressed(tool, pressed),
  thumbnails: drawingPartThumbnails,
});
// A drawing's annotations with the mouse: the dimension, centerline and note tools, a dragged value,
// the picked annotation's properties, and re-attaching one whose reference broke.
const noteEntryPopover = new NoteEntryPopover(container);
const sheetAnnotations: SheetAnnotations = new SheetAnnotations({
  api: drawingEditsApi,
  drawing: drawingMode,
  pane: () => sheetWorkspace.instance.pane,
  panel: new AnnotationPropertiesPanel(container, {
    onSet: (changes) => void sheetAnnotations.setProperties(changes),
    onRename: (name) => sheetAnnotations.renamePicked(name),
    onReattach: () => {
      sheetEdits.cancelTool();
      sheetSections.cancelTool();
      sheetAnnotations.reattachPicked();
    },
    onDelete: () => void sheetEdits.removePicked(),
    onClose: () => drawingMode.pickView(null),
  }),
  askNote: (at) => noteEntryPopover.open(at),
  rename: (location, name) => void engineClient.editor?.renameFeature(location, name).then(showRenameAnswer),
  toast: (message) => showToast(message),
  setToolPressed: (tool, pressed) => sheetWorkspace.instance.setToolPressed(tool, pressed),
});
// Section, detail and auxiliary views with the mouse, and a view's crop and breaks: the tools, and a cutting line,
// a detail's circle or rectangle, a crop or a break line dragged on its view.
const sheetSections: SheetSections = new SheetSections({
  api: drawingEditsApi,
  drawing: drawingMode,
  pane: () => sheetWorkspace.instance.pane,
  toast: (message) => showToast(message),
  rowAtLine: (line) => drawingMode.sheetViews.find(row => row.sourceLocation?.line === line) ?? null,
  setToolPressed: (tool, pressed) => sheetWorkspace.instance.setToolPressed(tool, pressed),
  // The picked row's panel is out of the way while the sheet is to be clicked on, and back once the tool is put down.
  hidePanels: () => {
    sheetEdits.changed();
    sheetAnnotations.changed();
  },
  showPanels: () => {
    sheetEdits.changed();
    sheetAnnotations.changed();
  },
});
// "Create drawing of…" for a part: a new drawing file beside the part, opened in a tab. Asked for from
// the part's tab menu, from the `+` picker while the part's tab is active, and from Quick Find on the part's bench.
const createDrawingDialog = new CreateDrawingDialog(container, {
  scan: (absPath) => scanPartCatalogFile(absPath),
  create: (request) => drawingEditsApi.createDrawing(request),
  open: (absPath) => editorSurface?.openFile(absPath),
  notify: (message) => showToast(message),
  thumbnails: drawingPartThumbnails,
});
function openCreateDrawing(absPath: string): void {
  const relPath = editorSurface?.models.get(absPath)?.relPath ?? absPath;
  createDrawingDialog.show({ absPath, label: relPath.split('/').pop() ?? relPath });
}
commandRegistry.register({
  id: 'part:create-drawing',
  title: 'Create drawing',
  tip: 'Make a drawing of this part: a sheet with its views',
  icon: ICON_DRAWING,
  bench: 'Drawing',
  keywords: ['drawing', 'sheet', 'views', '2d', 'technical drawing', 'blueprint', 'paper'],
  context: 'part',
}, {
  run: () => {
    if (currentSceneAbsPath) {
      openCreateDrawing(currentSceneAbsPath);
    }
  },
  // The drawing opens in a tab: a host that shows the viewport alone has none to open it in.
  isAvailable: () => editorSurfaceEnabled && currentSceneAbsPath !== null,
});
// The workspaces and commands the project's packages add (the workspace catalog):
// each workspace a sandboxed page of its package beside the model, toggled from
// Quick Find and, when it asks, the side rail; each command in Quick Find
// and, when it names a group, on the toolbar. Read again when the packages,
// the pins or the project's own fluidcad.json change; what is the same is
// left as it is.
const contributedWorkspaces = new ContributedWorkspaces(workspaceHost, commandRegistry, {
  fetchCatalog: () => fetchWorkspaceCatalog(),
  pageUrl: packageUiUrl,
  iconUrl: (key, packagePath, ref) => workspaceAssetUrl(key, packagePath, ref?.version),
  relativePath: (absPath) => ContributedWorkspaces.relativeTo(editorSurface?.models.projectPath ?? knownProjectRoot, absPath),
  // The file on screen as the render's listeners see it: set before they are
  // told, unlike `currentSceneAbsPath`. An assembly's scene has no render to
  // name its file, so a frame is told this one.
  sceneFile: () => sceneDocument.current?.absPath ?? null,
  sceneKind: () => sceneDocument.current?.kind ?? null,
  sceneFacts: () => sceneFacts,
  openOutput: (id, args) => exportDialog.showOutput(sceneExportTarget(), id, args),
  // A workspace hands the user a file it made as the Export dialog does (the
  // desktop's Save dialog, a browser's download), copies text from the app's
  // page, and prints a document of its own alone (the shell's native print,
  // a browser's from a hidden frame): the frame's sandbox can do none of it.
  deliver: (blob, name, filters) => deliverFile(blob, name, filters),
  copyText: text => navigator.clipboard.writeText(text),
  print: (request, signal) => new PrintHost().print(request, signal),
  toolbar: new PackageToolbar(navbar, commandRegistry),
  // A workspace a document's tab opened reads and writes that file through the
  // routes the editor uses: the editor's buffer and the file watcher see a
  // write. A buffer with unsaved changes is the user's: the workspace's write
  // waits for it to be saved or undone.
  documents: {
    read: async (absPath) => (await readProjectFile(absPath)).content,
    write: async (absPath, text) => {
      if (editorSurface?.models.isDirty(absPath)) {
        throw new Error('The document has changes in the code editor that are not saved: save or undo them, then try again.');
      }
      await writeProjectFile(absPath, text);
    },
  },
  // A workspace granted files keeps files of its package's own, in the
  // project's data/@scope/name/ and the FluidCAD folder's, through the package
  // data routes, bound to its package: the frame never names one.
  data: new PackageDataClient(),
  // And makes documents of its package's own kinds (WP D3), beside the model on
  // screen, numbered rather than over a file; open, its tab opens as the file
  // list's would, which opens the kind's workspace on it.
  documentKinds: {
    list: () => FileKinds.list(),
    create: async (path, text) => {
      const made = await createProjectFile(path, text, { ifExists: 'unique' });
      return { path: made.path, absPath: made.absPath };
    },
    open: (absPath) => withEditorSurface((surface) => void surface.openFile(absPath)),
  },
  // A workspace asks the user to choose parts and assemblies with the Insert
  // dialog's grid (WP 5.10), from a click: it is told what was chosen, and
  // may describe only that.
  parts: new PartPickerDialog(container, { hasLibrary }).workspaceParts(),
  // A workspace opens the tab of a project file the user picked for it, from a
  // click (WP F2), as Quick Open does: the tab is activated and the scene
  // follows it, the editor's pane left as it is. A page without the editor
  // (embedded) has no tabs, and refuses.
  ...(editorSurfaceEnabled ? {
    openModel: async (absPath: string) => withEditorSurface((surface) => void surface.openFile(absPath)),
  } : {}),
  // A workspace puts the assembly on screen back as it opens, from a click:
  // every instance (or the ones it names) where the last render placed it,
  // solved again, as the Move tool does before it picks a sub-assembly up.
  // What the user dragged in the view is undone; nothing is written.
  resetPose: (instances) => {
    const controller = viewer.getAssemblyController();
    const held = controller?.getInstanceIds() ?? [];
    if (!controller || held.length === 0) {
      return 'none';
    }
    const named = instances === null ? null : new Set(instances);
    const ids = named === null ? held : held.filter(id => named.has(id));
    if (ids.length === 0) {
      return controller.isDragGestureActive() ? 'busy' : 'reset';
    }
    return controller.restoreRenderedPoses(ids) ? 'reset' : 'busy';
  },
  // A workspace granted scene:read takes pictures of the model on screen and
  // reads its parameters (WP 5.11a). A picture is drawn off screen as an
  // agent's screenshot is, without what the agent pointed at, and the
  // user's camera is left exactly as it was. The parameters are what the
  // last render told the Parameters panel (each value as the user sees it:
  // the active row's, a value set for the session), with the project's
  // parameters read from the server each time. The materials are the table
  // the Properties panel picks from, read from the server each time too.
  model: {
    picture: async ({ width, height, view, transparent, fitToModel, hide, focus, fitTo }) => {
      if (!currentSceneAbsPath) {
        throw new Error('No model is on screen.');
      }
      // The ids a workspace names are passed over when the model holds none
      // of them, as `hide` and `focus` do: `fitTo` frames the shapes drawn,
      // and with none drawn there is nothing to frame.
      const framed = fitTo ? ScreenshotShapeFraming.drawn(viewer.sceneContext.scene, fitTo.shapes) : [];
      if (fitTo && framed.length === 0) {
        return null;
      }
      const png = await agentHighlight.hidden(() => captureScreenshot(viewer.sceneContext, {
        width,
        height,
        transparent,
        fitToModel,
        view: view === null ? { kind: 'current' } : { kind: 'named', name: view },
        hide,
        focus,
        fitTo: fitTo ? { shapes: framed, ...(fitTo.margin !== null ? { margin: fitTo.margin } : {}) } : null,
        // A picture about some shapes is of the model's bodies: no sketch, plane or axis in it.
        solidsOnly: hide.length > 0 || focus.length > 0 || fitTo !== null,
      }));
      return ScreenshotPng.dataUrlOf(png);
    },
    parameters: async () => {
      const file = currentSceneAbsPath;
      return {
        file,
        kind: file ? sceneDocument.current?.kind ?? null : null,
        unit: file ? sceneUnit.current : null,
        params: file ? renderedParams : [],
        configurations: file ? renderedConfigurations : null,
        globals: await getGlobalParams().catch(() => null),
      };
    },
    materials: async () => {
      const materials = await engineClient.getMaterials();
      if (!materials) {
        throw new Error('The materials could not be read.');
      }
      return materials;
    },
  },
  onApplied: () => documentWorkspaces.workspacesChanged(),
});
void contributedWorkspaces.refresh();
// A document's tab and its workspace: the server finds and renders the model a
// package's document is about, and the workspace opens on the document beside it.
const documentWorkspaces = new DocumentWorkspaces({
  host: workspaceHost,
  relativePath: (absPath) => ContributedWorkspaces.relativeTo(editorSurface?.models.projectPath ?? knownProjectRoot, absPath),
  openSubject: async (absPath) => {
    const opened = await openDocumentFile(absPath);
    return { document: opened.path, subject: opened.subject?.path ?? null };
  },
  isFramed: (workspaceId) => contributedWorkspaces.workspace(workspaceId) !== null,
});
sceneRenderedListeners.add(() => workspaceHost.handleSceneRendered(lastPartRender
  ? { rows: lastPartRender.result, filePath: lastPartRender.absPath, complete: lastPartRender.complete, activeRow: activeTimelineRow() }
  : undefined));
const helixService = new HelixFeatureService(container, viewer, navbar,
  curvesMenu.add({
    id: 'helix',
    label: 'Helix',
    iconSrc: iconUrl('helix'),
    tip: 'Build a helix around an axis or on a cylindrical face',
    order: 0,
  }),
  {
    onEnter: () => {
      enterPartDialog('helix');
    },
    onActiveChange: syncSketchButtonBlocked,
    onSuspendSketchUI: suspendSketchForFeature,
    onResumeSketchUI: resumeSketchForFeature,
  });
const intersectionCurveService = new IntersectionCurveFeatureService(container, viewer, navbar,
  curvesMenu.add({
    id: 'intersection-curve',
    label: 'Intersect',
    iconSrc: iconUrl('intersection-curve'),
    tip: 'The curve where two sets of faces or surfaces meet',
    order: 10,
  }),
  {
    onEnter: () => {
      enterPartDialog('intersection-curve');
    },
    onActiveChange: syncSketchButtonBlocked,
    onSuspendSketchUI: suspendSketchForFeature,
    onResumeSketchUI: resumeSketchForFeature,
  });
const projectedCurveService = new ProjectedCurveFeatureService(container, viewer, navbar,
  curvesMenu.add({
    id: 'projected-curve',
    label: 'Project',
    iconSrc: iconUrl('projected-curve'),
    // The sketch's own Project tool keeps its tip: this one throws curves
    // onto faces, that one lays geometry onto the sketch plane.
    tip: 'Project a curve onto faces',
    order: 20,
  }),
  {
    onEnter: () => {
      enterPartDialog('projected-curve');
    },
    onActiveChange: syncSketchButtonBlocked,
    onSuspendSketchUI: suspendSketchForFeature,
    onResumeSketchUI: resumeSketchForFeature,
  });
const offsetCurveService = new OffsetCurveFeatureService(container, viewer, navbar,
  curvesMenu.add({
    id: 'offset-curve',
    label: 'Offset',
    iconSrc: iconUrl('offset-curve'),
    // The sketch's Offset and Surfaces › Offset keep their own tips: this
    // one runs a curve beside edges, along the faces they lie on.
    tip: 'Offset a curve along faces',
    order: 30,
  }),
  {
    onEnter: () => {
      enterPartDialog('offset-curve');
    },
    onActiveChange: syncSketchButtonBlocked,
    onSuspendSketchUI: suspendSketchForFeature,
    onResumeSketchUI: resumeSketchForFeature,
  });
const bridgeService = new BridgeFeatureService(container, viewer, navbar,
  curvesMenu.add({
    id: 'bridge',
    label: 'Bridge',
    iconSrc: iconUrl('bridge'),
    tip: 'Join two curve ends smoothly',
    order: 40,
  }),
  {
    onEnter: () => {
      enterPartDialog('bridge');
    },
    onActiveChange: syncSketchButtonBlocked,
    onSuspendSketchUI: suspendSketchForFeature,
    onResumeSketchUI: resumeSketchForFeature,
  });
const compositeCurveService = new CompositeCurveFeatureService(container, viewer, navbar,
  curvesMenu.add({
    id: 'curve',
    label: 'Composite',
    iconSrc: iconUrl('curve'),
    tip: 'Join curves and edges into one curve',
    order: 50,
  }),
  {
    onEnter: () => {
      enterPartDialog('curve');
    },
    onActiveChange: syncSketchButtonBlocked,
    onSuspendSketchUI: suspendSketchForFeature,
    onResumeSketchUI: resumeSketchForFeature,
  });
const thickenService = new ThickenFeatureService(container, viewer, navbar,
  surfacesMenu.add({
    id: 'thicken',
    label: 'Thicken',
    iconSrc: iconUrl('thicken'),
    tip: 'Give a surface a thickness: make a solid of it',
    order: 10,
  }),
  {
    // The current selection seeds the dialog: surfaces and faces of solids
    // selected before it opens fill its Surfaces row. enterPartDialog
    // captures it before its exits clear it.
    onEnter: () => {
      const { selection } = enterPartDialog('thicken');
      return { seed: selection };
    },
    onActiveChange: syncSketchButtonBlocked,
    onSuspendSketchUI: suspendSketchForFeature,
    onResumeSketchUI: resumeSketchForFeature,
  });
const offsetSurfaceService = new OffsetSurfaceFeatureService(container, viewer, navbar,
  surfacesMenu.add({
    id: 'offset-surface',
    label: 'Offset',
    iconSrc: iconUrl('offset-surface'),
    // The sketch's Offset and Curves › Offset keep their own tips: this one
    // lays a surface beside faces.
    tip: 'Offset faces into a new surface',
    order: 20,
  }),
  {
    // The current selection seeds the dialog: faces of solids and surfaces
    // selected before it opens fill its Faces row. enterPartDialog captures
    // it before its exits clear it.
    onEnter: () => {
      const { selection } = enterPartDialog('offset-surface');
      return { seed: selection };
    },
    onActiveChange: syncSketchButtonBlocked,
    onSuspendSketchUI: suspendSketchForFeature,
    onResumeSketchUI: resumeSketchForFeature,
  });
const fillService = new FillFeatureService(container, viewer, navbar,
  surfacesMenu.add({
    id: 'fill',
    label: 'Fill',
    iconSrc: iconUrl('fill'),
    tip: 'Fill a closed loop of edges with a surface',
    order: 30,
  }),
  {
    // The current selection seeds the dialog: edges selected before it
    // opens fill its Boundary row. enterPartDialog captures it before its
    // exits clear it.
    onEnter: () => {
      const { selection } = enterPartDialog('fill');
      return { seed: selection };
    },
    onActiveChange: syncSketchButtonBlocked,
    onSuspendSketchUI: suspendSketchForFeature,
    onResumeSketchUI: resumeSketchForFeature,
  });
const deleteFaceService = new DeleteFaceFeatureService(container, viewer, navbar,
  surfacesMenu.add({
    id: 'delete-face',
    label: 'Delete face',
    iconSrc: iconUrl('delete-face'),
    tip: 'Delete faces of a solid or a surface: heal the gap, cap it or leave it open',
    order: 60,
  }),
  {
    // The current selection seeds the dialog: faces selected before it
    // opens fill its Faces row. enterPartDialog captures it before its
    // exits clear it.
    onEnter: () => {
      const { selection } = enterPartDialog('delete-face');
      return { seed: selection };
    },
    onActiveChange: syncSketchButtonBlocked,
    onSuspendSketchUI: suspendSketchForFeature,
    onResumeSketchUI: resumeSketchForFeature,
  });

// Constructed after the curve and surface tools so its own navbar group
// follows the Surfaces dropdown — appearance after the shape tools
// (…, | Boolean, Split, | Curves ▾, | Surfaces ▾, | Color).
const colorService = new ColorFeatureService(container, viewer, navbar, {
  // The current selection seeds the dialog: faces alone open the Face tab
  // picked; anything else resolves to its solids on the Shape tab.
  // enterPartDialog captures it before its exits clear it.
  onEnter: () => {
    const { selection } = enterPartDialog('color', { clearPendingPlane: true });
    return { seed: selection };
  },
  onActiveChange: syncSketchButtonBlocked,
  onSuspendSketchUI: suspendSketchForFeature,
  onResumeSketchUI: resumeSketchForFeature,
});

// Constructed after every other part-mode tool — the connector is assembly
// prep rather than modelling, so its group registers last and the Connector
// button sits at the very end of the bar (…, | Surfaces ▾, | Color, | Connector).
const connectorService = new ConnectorFeatureService(container, viewer, navbar, {
  onEnter: () => {
    enterPartDialog('connector', { clearPendingPlane: true });
  },
  onActiveChange: syncSketchButtonBlocked,
  onSuspendSketchUI: suspendSketchForFeature,
  onResumeSketchUI: resumeSketchForFeature,
});

// Every part-mode dialog exists now: register them, in the order every
// fan-out and pick chain below runs.
PartFeatureDialogs.register(featureDialogs, {
  extrude: extrudeService,
  rib: ribService,
  hole: holeService,
  revolve: revolveService,
  sweep: sweepService,
  wrap: wrapService,
  loft: loftService,
  helix: helixService,
  intersectionCurve: intersectionCurveService,
  projectedCurve: projectedCurveService,
  offsetCurve: offsetCurveService,
  bridge: bridgeService,
  compositeCurve: compositeCurveService,
  thicken: thickenService,
  offsetSurface: offsetSurfaceService,
  fill: fillService,
  deleteFace: deleteFaceService,
  sheetMetalRules: sheetMetalRulesService,
  tab: tabService,
  flange: flangeService,
  contourFlange: contourFlangeService,
  loftedFlange: loftedFlangeService,
  bend: bendService,
  jog: jogService,
  hem: hemService,
  cutout: cutoutService,
  unbend: unbendService,
  rebend: rebendService,
  repeat: repeatService,
  copy: copyService,
  mirror: mirrorService,
  translate: translateService,
  rotate: rotateService,
  split: splitService,
  connector: connectorService,
  boolean: booleanService,
  color: colorService,
  plane: planeService,
  text: textEditService,
});

// The project's custom features (its `*.feature.js` builders): one schema
// dialog per feature the catalog offers, registered after the built-ins and
// rebuilt whenever a feature module changes (`features-changed`). They open
// from the toolbar's Custom dropdown, a group of its own that this, built
// after every tool group, puts last on the bar; a built-in described the
// same way (Draft) gets a regular button closing its group. Each takes the
// same hooks as a built-in.
const featureCatalog = new FeatureCatalogDialogs(featureDialogs, navbar, (schema, iconSrc, launcher) =>
  new SchemaFeatureService(container, viewer, navbar, schema, iconSrc, {
    onEnter: () => {
      enterPartDialog(SchemaFeatureService.dialogId(schema.id));
    },
    onActiveChange: syncSketchButtonBlocked,
    onSuspendSketchUI: suspendSketchForFeature,
    onResumeSketchUI: resumeSketchForFeature,
  }, launcher), toolbarPins);
// With no custom features the Custom dropdown stays on the bar (H11): it says
// none are installed and opens the Hub panel.
facilities.follow(() => featureCatalog.menu.setEmptyAction(hasHub() ? () => hubPanel.show() : null));

// While a sketch is active, a green "Finish Sketch" button heads the create
// group and the create-feature buttons leave the bar. It marks the sketch
// done — writing `.close()` onto its statement, or clearing the edit
// breakpoint of a consumed sketch — and sketch mode ends with the render that
// follows, bringing the 3D toolbar back for the follow-up feature.
// Constructed after every create service so its button prepends ahead of theirs.
const finishSketchButton = new FinishSketchButton(navbar.getGroup('create')!, () => [
  ...featureDialogs.toolbarButtons,
  ...featureCatalog.brokenButtons,
  featureCatalog.menu,
  curvesMenu,
  surfacesMenu,
  sheetMetalMenu,
  modifyService.sketchButton,
  partTool.button,
]);
// A catalog change adds or drops buttons and changes which rows a dialog
// edits (and their icons): the sketch-mode swap and the timeline re-read it.
featureCatalog.onChange = () => {
  finishSketchButton.sync();
  if (currentRail?.kind === 'part') {
    currentRail.timeline.refreshRows();
  }
};
finishSketchButton.onClick = () => {
  void modifyService.finishSketch(breakpointActive);
};
// The breakpoint chip steps aside while sketching: Finish Sketch is the one
// way out of a sketch, paused or not, so it also lifts the pause — except
// for a new sketch written at the user's breakpoint, which returns to it.
sketchService.onActiveChange = (active) => {
  finishSketchButton.setVisible(active);
  breakpointIndicator.setSketchActive(active);
  errorBanner.setSketchActive(active);
};

// Quick Find: <kbd>s</kbd>, or the bar's Find button, opens a search over
// every tool the toolbars register (toolIndex) where the pointer is, with
// the user's six pins first; with no tool matching it asks the hub, through
// a search of its own so the Hub panel's results stay put. The letter lives
// on the page manager outside sketch mode and on the sketch-mode manager
// inside it (ShortcutManager's one-manager rule: `sl`, `sp` and `sy` share
// its prefix there, so it fires after the chord pause). The pins are the
// user's (a preference, by tool id), so they follow them into every project.
const quickFindPins = new QuickFindPins(toolIndex);
quickFindPins.onChange = (pins) => savePreference('quickFindPins', pins);
const quickFind = new QuickFindPopover({
  index: toolIndex,
  pins: quickFindPins,
  hub: {
    isAvailable: hasHub,
    state: new HubPanelState(hubClient),
    openPackage: (name) => {
      hubPanel.show();
      void hubPanel.openPackage(name);
    },
    searchHub: (q) => hubPanel.searchFor(q),
  },
});
globalShortcuts.register('s', () => quickFind.toggleAtPointer(), { when: () => !sketchService.chordsActive });
sketchService.registerShortcut('s', () => quickFind.toggleAtPointer());
// The commands' own keys (the toolbar dropdowns' tools, the workspaces' buttons)
// live on the same page manager; a letter stands down while the sketch
// chords are live, as `s` does. A command of one bench is offered on that
// bench only.
commandRegistry.bindShortcuts(globalShortcuts, { chordsWhen: () => !sketchService.chordsActive });
// A drawing is neither bench: no command of the part's or the assembly's is offered on it.
commandRegistry.setContext(() => (currentRail?.kind === 'drawing' ? null : currentRail?.kind ?? null));
// The mouse's way in: a toolbar group of its own, just before the Part
// button (`Undo Redo | Find | Part | Sketch …`). `mode: 'all'` keeps it in
// both benches and `immune` keeps it reachable while the sketch toolbar owns
// the bar — the <kbd>s</kbd> it mirrors answers in every one of those.
const quickFindGroup = navbar.addGroup('find', { immune: true, mode: 'all', before: 'part' });
const quickFindButton = document.createElement('button');
quickFindButton.className = TOOLBAR_BTN_BASE;
quickFindButton.setAttribute('aria-label', 'Find a tool');
quickFindButton.innerHTML =
  `<span class="w-7 h-7 shrink-0 flex items-center justify-center [&>svg]:w-6 [&>svg]:h-6">${ICON_SEARCH}</span>`
  + `<span class="${TOOLBAR_BTN_LABEL}">Find</span>`;
quickFindButton.addEventListener('click', () => quickFind.toggleBelow(quickFindButton));
const quickFindWrap = document.createElement('span');
quickFindWrap.className = 'tooltip tooltip-bottom shrink-0';
quickFindWrap.dataset.tip = 'Find a tool (S)';
quickFindWrap.dataset.tool = 'quick-find';
quickFindWrap.appendChild(quickFindButton);
quickFindGroup.appendChild(quickFindWrap);

const breakpointIndicator = new BreakpointIndicator(container, () => {
  // Continue leaves the paused build: open edit sessions end WITHOUT their
  // cancel-restore rollback — the full render Continue triggers supersedes
  // it, and a session re-assert would fight the view the user asked for.
  if (modifyService.isEditing) {
    modifyService.exit({ editEnd: 'continue' });
  }
  featureDialogs.continueEdits();
});
// Both live at the bottom-center spot: while the solved-sketch DOF chip is up
// (double-clicking a consumed sketch pauses the build on a breakpoint), the
// indicator stacks one pill-height above it instead of on top of it.
sketchService.onDofPillVisibilityChange = (visible) => breakpointIndicator.setRaised(visible);
const errorBanner = new ErrorBanner(container, (loc) => {
  gotoSource(loc);
});
// The missing-package banner: a render that stopped because a pinned
// package is installed nowhere names the command that downloads it, and
// Install from the hub downloads it, asks for consent and installs it
// (never through the Hub panel).
facilities.follow(() => errorBanner.setInstallMissingHandler(hasHub() ? (pkg) => void missingPackageInstall.run(pkg) : null));
// The engine's kernel trapped: its memory may be damaged until it restarts.
// The desktop shell restarts its own engine; elsewhere the engine ends
// itself and its host starts a fresh one, or the banner says how.
const engineSuspectBanner = new EngineSuspectBanner(container, {
  desktop: desktop() ? () => desktop()!.restartEngine() : null,
  engine: restartEngine,
});

// ---------------------------------------------------------------------------
// Selection handling
// ---------------------------------------------------------------------------

shapePropertiesModal.setOpenHandler(() => {
  measureController.clearSelection();
  viewer.clearHighlight();
  selectionInfoOverlay.hide();
});

shapePropertiesModal.setCentroidHandler((centroid) => {
  if (centroid) {
    viewer.showCentroid(centroid);
  } else {
    viewer.clearCentroid();
  }
});

// Part mode reads the scene for a solid's part and follows the timeline's
// selected part; its selection paints the part's solids as one highlight.
shapePropertiesModal.setSceneProvider(() => viewer.currentSceneObjects);
shapePropertiesModal.setSelectedPartProvider(() => activePartTracker.selectedLocation);
shapePropertiesModal.setPartSelectionHandler((part) => {
  const ids = part ? ShapePropertiesModal.partSolidShapeIds(part, viewer.currentSceneObjects) : [];
  propertiesPartPick.set(ids);
  if (ids.length === 0 && propertiesSolidPick.first === null) {
    viewer.clearHighlight();
    return;
  }
  propertiesPartPick.refreshHighlight();
});

// A free drag writes the part's new place into its insert() — when the
// shared pose rule says it may (AssemblyPoseWrites: the file's own scene,
// the file's own statement, grounded or unmated); every other drag is
// live-only, the part moving along its joints with nothing written.
viewer.setInstanceDragReleaseHandler((instanceId, position) => {
  const inst = findInstance(instanceId);
  if (!AssemblyPoseWrites.writable(inst, instanceHasMate)) {
    return;
  }
  updateInsertChain(inst.sourceLocation, {
    translate: [position.x, position.y, position.z],
  }, instanceId);
});

viewer.setDragValueHandler((readout) => {
  if (currentRail?.kind !== 'assembly') return;
  currentRail.dragReadout.update(readout);
});

// The assembly transform gizmo: click a non-locked part to attach the triad,
// drag/typed commits rewrite the insert() chain via /api/instance-pose.
const assemblyGizmo = new AssemblyGizmoDriver({
  viewer,
  container,
  findInstance,
  instanceHasMate,
  applyInstancePose,
  getPoseExpressions: getInstancePoseExpressions,
  fetchScopeVariables: (sourceLine) => getScopeVariables(sourceLine),
  flashError: (message) => {
    if (currentRail?.kind === 'assembly') {
      currentRail.dragReadout.flashError(message);
    }
  },
});

// The assembly Move tool (toolbar Move, the M key): pick a vertex of a free
// part or of an inserted sub-assembly, click where it goes — its insert()
// gets the new .translate() through /api/instance-pose, the gizmo's
// endpoint. No joint is written.
const assemblyMoveTool = new AssemblyMoveTool({
  viewer,
  assembly: () => lastAssemblyPayload,
  applyInstancePose,
  getPoseExpressions: getInstancePoseExpressions,
  readout: () => (currentRail?.kind === 'assembly' ? currentRail.dragReadout : null),
  currentFile: () => currentSceneAbsPath,
  onEnter: () => {
    // The tool owns the viewport: no triad, no selection, no other dialog.
    assemblyGizmo.handleSelection(null);
    viewer.clearHighlight();
    viewer.clearInstanceHighlight();
    selectionInfoOverlay.hide();
    assemblyMateService.exit();
    assemblyReplicateService.exit();
    assemblyConnectorCopyService.exit();
    assemblyRelationService.exit();
    assemblyConnectorService.exit();
    generatedDialog.cancel();
  },
  onActiveChange: (active) => assemblyToolbar.setMoveActive(active),
});
// SketchUp's key for its move. Assembly only: a part scene's letters are the sketcher's.
globalShortcuts.register('m', () => assemblyMoveTool.toggle(), {
  when: () => currentRail?.kind === 'assembly' && !sketchService.chordsActive,
});

// The section views: the viewport's section button lists the scene's
// section() statements; one clips the scene live, its arrow rewrites the
// statement's offset, and "New section view…" writes a new statement.
const sectionViewService = new SectionViewService(container, viewer, {
  onEnter: () => {
    assemblyMoveTool.exit();
    enterPartDialog(null, { clearPendingPlane: true });
  },
  onActiveChange: syncSketchButtonBlocked,
  onSuspendSketchUI: suspendSketchForFeature,
  onResumeSketchUI: resumeSketchForFeature,
  filePath: () => currentSceneAbsPath,
  canEdit: () => engineClient.editor !== null,
  removeView: (sourceLocation) => engineClient.editor?.removeFeature(sourceLocation),
  instanceIds: () => (lastAssemblyPayload?.instances ?? []).map(i => i.instanceId),
  poseOf: (instanceId) => {
    const pose = viewer.getAssemblyController()?.getInstancePose(instanceId);
    return pose
      ? { position: { x: pose.position.x, y: pose.position.y, z: pose.position.z }, quaternion: { x: pose.quaternion.x, y: pose.quaternion.y, z: pose.quaternion.z, w: pose.quaternion.w } }
      : null;
  },
});

// The mate dialog: a toolbar mate button opens it armed for connector
// picking; apply writes the mate() statement via /api/assembly-mate.
const assemblyMateService = new AssemblyMateService(container, viewer, {
  getAssembly: () => lastAssemblyPayload,
  // A face or an edge of a part is a mate side too: the connector that
  // would stand on it floats under the cursor, and Apply makes it.
  anchors: new MateAnchorRail(viewer),
  onEnter: () => {
    // The dialog owns the viewport: dismiss the transform gizmo and any
    // face/edge selection so picks read unambiguously as connector picks.
    assemblyMoveTool.exit();
    assemblyGizmo.handleSelection(null);
    viewer.clearHighlight();
    viewer.clearInstanceHighlight();
    selectionInfoOverlay.hide();
    // One picking dialog at a time: a replicate, copy or relation session
    // yields to the mate dialog (and vice versa below).
    assemblyReplicateService.exit();
    assemblyConnectorCopyService.exit();
    assemblyRelationService.exit();
    generatedDialog.cancel();
    if (currentRail?.kind === 'assembly') {
      currentRail.connectors.setPickMode(true);
    }
  },
  onExit: () => {
    connectorPropsEditor.close();
    if (currentRail?.kind === 'assembly') {
      currentRail.connectors.setPickMode(false);
    }
  },
  // The pen on a picked chip: the connector's own property editor, docked
  // beside the mate dialog, editing the connector() statement in its part
  // file.
  onEditConnector: (state) => void connectorPropsEditor.open(state),
  // The pen on an assembly-connector chip: the connector dialog in edit
  // mode on that statement — a copy's seed's, since a copy has none of its
  // own and follows its seed.
  onEditWorldConnector: (state) => {
    const connectors = lastAssemblyPayload?.connectors ?? [];
    const picked = connectors.find(c => c.connectorId === state.connectorId);
    const connector = picked?.copy ? connectors.find(c => c.connectorId === picked.copy!.seedId) : picked;
    if (connector) {
      void assemblyConnectorService.edit(connector);
    }
  },
});
const connectorPropsEditor = new ConnectorPropsEditor(container, viewer, {
  onRenamed: (slot, newName) => assemblyMateService.noteConnectorRenamed(slot, newName),
});

// The relation dialog: a toolbar Gear / Rack button opens it armed for
// joint picking — rows of the Joints panel, or parts in the viewport — and
// apply writes the relation() statement via /api/assembly-relation.
const assemblyRelationService = new AssemblyRelationService(container, viewer, {
  getAssembly: () => lastAssemblyPayload,
  onEnter: () => {
    assemblyMoveTool.exit();
    assemblyGizmo.handleSelection(null);
    viewer.clearHighlight();
    viewer.clearInstanceHighlight();
    selectionInfoOverlay.hide();
    // One picking dialog at a time.
    assemblyMateService.exit();
    assemblyReplicateService.exit();
    assemblyConnectorCopyService.exit();
    assemblyConnectorService.exit();
    generatedDialog.cancel();
    if (currentRail?.kind === 'assembly') {
      currentRail.joints.setPickMode((mate) => assemblyRelationService.pickMate(mate.mateId), 'Click a joint to pick it for the relation');
    }
  },
  onExit: () => {
    if (currentRail?.kind === 'assembly') {
      currentRail.joints.setPickMode(null);
    }
  },
});

// The assembly-connector dialog: the toolbar's Connector button opens it in
// create mode; rail rows and mate-chip pens open it in edit mode. Apply
// writes the connector() statement via /api/assembly-connector.
const assemblyConnectorService = new AssemblyConnectorService(container, viewer, {
  getAssembly: () => lastAssemblyPayload,
  getCurrentFile: () => currentSceneAbsPath,
  onEnter: () => {
    assemblyMoveTool.exit();
    assemblyGizmo.handleSelection(null);
    viewer.clearHighlight();
    viewer.clearInstanceHighlight();
    selectionInfoOverlay.hide();
    assemblyConnectorCopyService.exit();
    assemblyRelationService.exit();
    generatedDialog.cancel();
  },
});

// The assembly Copy dialog: a Connectors row's "Copy…" opens it on that
// connector, a copy's row (or "Edit copy…") on the copy() statement that
// made it. Apply writes the statement via /api/assembly-connector-copy.
const assemblyConnectorCopyService = new AssemblyConnectorCopyService(container, viewer, {
  getAssembly: () => lastAssemblyPayload,
  getCurrentFile: () => currentSceneAbsPath,
  onEnter: () => {
    assemblyMoveTool.exit();
    assemblyGizmo.handleSelection(null);
    viewer.clearHighlight();
    viewer.clearInstanceHighlight();
    selectionInfoOverlay.hide();
    // One picking dialog at a time.
    assemblyMateService.exit();
    assemblyReplicateService.exit();
    assemblyConnectorService.exit();
    assemblyRelationService.exit();
    generatedDialog.cancel();
  },
  // The rail's rows pick for the armed slot: a copy's row only as the axis
  // (a copy is never copied again), so it sits inert while targets are picked.
  onPickingChange: (picking) => {
    if (currentRail?.kind === 'assembly') {
      currentRail.connectors.setPickMode(
        true,
        picking === 'axis' ? 'Pick as the copy axis' : 'Pick for the copy',
        picking === 'axis' ? 'pick' : 'inert',
      );
    }
  },
  onExit: () => {
    if (currentRail?.kind === 'assembly') {
      currentRail.connectors.setPickMode(false);
    }
  },
});

// The replicate dialog: a parts-panel row, or the toolbar's Replicate
// button, opens it on a seed (the toolbar without a selection arms a seed
// pick); apply writes the replicate() statement via /api/assembly-replicate.
const assemblyReplicateService = new AssemblyReplicateService(container, viewer, {
  getAssembly: () => lastAssemblyPayload,
  onEnter: () => {
    assemblyMoveTool.exit();
    assemblyGizmo.handleSelection(null);
    viewer.clearHighlight();
    viewer.clearInstanceHighlight();
    selectionInfoOverlay.hide();
    assemblyMateService.exit();
    assemblyConnectorCopyService.exit();
    assemblyRelationService.exit();
    generatedDialog.cancel();
    if (currentRail?.kind === 'assembly') {
      currentRail.connectors.setPickMode(true);
    }
  },
  onExit: () => {
    if (currentRail?.kind === 'assembly') {
      currentRail.connectors.setPickMode(false);
    }
  },
});

viewer.setSolverUpdateHandler((output) => {
  if (currentRail?.kind !== 'assembly') return;
  // An active section view follows the moved instances (throttled inside).
  sectionViewService.handleInstancesMoved();
  // Diff the failed set against the previous frame BEFORE replacing it.
  // The joints panel only re-renders when this set changes, and during a
  // drag the solver fires per pointermove (1000+ Hz on modern mice) — a
  // full panel re-render every event pegs the CPU.
  const newFailed = new Set(output.failed);
  const newFailedRelations = new Set(output.failedRelations ?? []);
  const failedChanged = failedSetsDiffer(lastFailedMateIds, newFailed)
    || failedSetsDiffer(lastFailedRelationIds, newFailedRelations);
  lastFailedMateIds = newFailed;
  lastFailedRelationIds = newFailedRelations;
  // Misclosure per failing mate ("6.0 mm gap along Y") — the joints panel
  // shows it on the inconsistent rows, patching text in place per frame.
  const failureDetails = new Map(
    output.failures.map(f => [f.mateId, describeMateFailure(f, sceneUnit.current)]),
  );
  if (failedChanged && lastAssemblyPayload) {
    const rendered: RenderedInstance[] = lastAssemblyPayload.instances.map(i => ({
      ...i,
      visible: currentRail!.kind === 'assembly'
        ? currentRail!.instanceVisibility.get(i.instanceId) ?? true
        : true,
    }));
    currentRail.joints.update(
      matesWithStatus(lastAssemblyPayload.mates, lastFailedMateIds),
      rendered,
      lastAssemblyPayload.connectors ?? [],
      lastAssemblyPayload.relations ?? [],
      lastFailedRelationIds,
    );
  }
  currentRail.joints.setFailureDetails(failureDetails);
  // A solve moved instances without a re-render (mate drive, animate bar,
  // gizmo nudge): the measurement follows the entities.
  measureController.onPosesChanged();
});

function failedSetsDiffer(a: Set<string>, b: Set<string>): boolean {
  if (a.size !== b.size) return true;
  for (const v of a) if (!b.has(v)) return true;
  return false;
}

// An armed modify mode (fillet/chamfer) owns hover (teach-mode tooltip) and
// right-click (tangent-chain selection). Otherwise the anchor rails take it:
// the armed connector tool and the hole dialog float their anchor suggestion
// at the hovered face/edge — the gizmo nearest the cursor.
viewer.setHoverHandler((shapeId, sub, clientX, clientY, instanceId) => {
  // The open workspaces are told what is under the pointer (the flat pane lights its wall or bend); they take nothing from the tools.
  workspaceHost.handleModelHover(shapeId, sub);
  // The armed mate dialog reads a part's face or edge as a connector to be.
  if (currentRail?.kind === 'assembly' && assemblyMateService.isPicking) {
    assemblyMateService.handleHover(shapeId, sub, clientX, clientY, instanceId);
    return;
  }
  if (modifyService.isActive) {
    modifyService.handleHover(shapeId, sub, clientX, clientY);
  } else {
    featureDialogs.routeHover(shapeId, sub, clientX, clientY);
  }
});

// Resting on one of a dialog's own picks: a flange over several edges shows
// the distances of the edge under the pointer.
viewer.setSelectedHoverHandler((shapeId, sub) => {
  if (!modifyService.isActive) {
    featureDialogs.routeSelectedHover(shapeId, sub);
  }
});

// Moving along the hovered face/edge: the anchor rails re-pick the anchor
// nearest the cursor (an edge's ends vs its center).
viewer.setHoverMoveHandler((shapeId, sub, clientX, clientY, instanceId) => {
  if (currentRail?.kind === 'assembly' && assemblyMateService.isPicking) {
    assemblyMateService.handleHover(shapeId, sub, clientX, clientY, instanceId);
    return;
  }
  if (modifyService.isActive) {
    return;
  }
  featureDialogs.routeHover(shapeId, sub, clientX, clientY);
});

// A dialog only owns the viewport while it consumes picks (each dialog's
// `isPicking`). Edit sessions own picking like create mode (their slots
// re-pick against the rolled-back scene) — extrude's included, whose profile
// slot takes a face — except sweep, whose profile comes from
// dropdown/timeline/wire clicks only.
const createDialogPicking = () => featureDialogs.isPicking || projectionService.isPicking;

/**
 * What closes the pick menu that is showing; false when none is. Every route
 * the handler below hands the request to closes its menu first and opens it
 * only for a pick it has a menu for — at once, its rows to follow from the
 * server — so asked right after a route this says whether that route opened
 * one. The menus are the viewport's `SelectionContextMenu`s, which know which
 * of them are open.
 */
const pickMenuCloser = (): false | (() => void) => SelectionContextMenu.closerOfOpen();

// Returns what closes the menu that was opened, or false. A finger or a pen asks by holding
// still, and a press held on something no menu is offered for — a vertex,
// anything at all while the mate dialog picks — has to stay an ordinary
// press: answered as if a menu had opened, it would be spent with nothing
// shown, and its lift would select nothing.
viewer.setContextMenuHandler((shapeId, sub, clientX, clientY, instanceId) => {
  if (currentRail?.kind === 'assembly') {
    // The multi-select menu over an instance's face/edge; members inherit
    // the seed's instance. Nothing while the mate dialog or the Move tool
    // owns the viewport.
    if (!assemblyMateService.isPicking && !assemblyReplicateService.isPicking
      && !assemblyConnectorCopyService.isPicking && !assemblyRelationService.isPicking
      && !assemblyMoveTool.isActive) {
      measureController.handleContextMenu(shapeId, sub, clientX, clientY, instanceId);
      return pickMenuCloser();
    }
    return false;
  }
  if (modifyService.isActive) {
    modifyService.handleContextMenu(shapeId, sub, clientX, clientY);
    return pickMenuCloser();
  }
  // The sweep dialog's live path picking takes the same tangent-chain menu.
  if (featureDialogs.routeContextMenu(shapeId, sub, clientX, clientY)) {
    return pickMenuCloser();
  }
  if (projectionService.isPicking) {
    // The armed Project tool filters its picks through the same menu as the
    // modify tools — right-click an edge for its tangent chain or bucket.
    projectionService.handleContextMenu(shapeId, sub, clientX, clientY);
    return pickMenuCloser();
  }
  if (!createDialogPicking() && !shapePropertiesModal.isOpen) {
    // Neutral mode: the multi-select menu accumulates a measure selection,
    // which seeds the modify tools when one arms.
    measureController.handleContextMenu(shapeId, sub, clientX, clientY);
    return pickMenuCloser();
  }
  return false;
});

viewer.setDoubleClickHandler((shapeId, sub) => {
  if (modifyService.isActive) {
    modifyService.handleDoubleClick(shapeId, sub);
  } else if (projectionService.isPicking) {
    // The armed Project tool: a rim edge takes its loop, any other pick its bucket.
    void projectionService.handleDoubleClick(shapeId, sub);
  } else {
    featureDialogs.routeDoubleClick(shapeId, sub);
  }
});

viewer.setSelectionHandler((shapeId, sub, instanceId, modifiers) => {
  // Assembly mode: instance-aware viewport selection drives the parts/joints
  // panels and the measure tool; the part-design pick services aren't
  // active here.
  if (currentRail?.kind === 'assembly') {
    // The open Copy dialog owns every viewport click: an assembly
    // connector's gizmo fills its armed slot.
    if (assemblyConnectorCopyService.isPicking) {
      assemblyConnectorCopyService.handleClick(shapeId, sub, instanceId, modifiers);
      return;
    }
    // The armed mate dialog owns every viewport click: connector picks fill
    // its slots; nothing below (gizmo attach, face highlight) may run.
    if (assemblyMateService.isPicking) {
      assemblyMateService.handleClick(shapeId, sub, instanceId, modifiers);
      return;
    }
    // The armed relation dialog: a click on a part offers its joints.
    if (assemblyRelationService.isPicking) {
      assemblyRelationService.handleClick(shapeId, sub, instanceId, modifiers);
      return;
    }
    // Likewise the armed replicate dialog (or its seed pick).
    if (assemblyReplicateService.isPicking) {
      assemblyReplicateService.handleClick(shapeId, sub, instanceId, modifiers);
      return;
    }
    toolSelectedInstanceId = instanceId ?? null;
    if (shapeId && sub && (sub.type === 'face' || sub.type === 'edge')) {
      // A face/edge pick is a measure click, as in a part file: plain click
      // replaces, ctrl/shift-click accumulates. The controller stamps the
      // instance and its live pose, highlights per instance, and its
      // onSelectionChanged drives the info overlay + properties modal. A
      // no-move click on a movable part arrives here too (the viewer lets
      // it through the drag claim), so every part measures.
      measureController.handleClick(shapeId, sub, modifiers.additive, instanceId);
      // One click on a part attaches the transform gizmo at its origin
      // (non-locked instances only; the driver decides).
      assemblyGizmo.handleSelection(instanceId);
    } else if (shapeId) {
      // Some other pickable (a connector/axis/plane hit outside a dialog).
      measureController.clearSelection();
      assemblyGizmo.handleSelection(instanceId);
    } else if (instanceId) {
      // Instance-only selection: a click on a draggable part whose pick
      // resolved to no face/edge — the id alone attaches the gizmo.
      measureController.clearSelection();
      assemblyGizmo.handleSelection(instanceId);
    } else {
      // Click in empty 3D space — clear face/edge selection AND the
      // parts/joints panel-driven instance tint so the user has a clean
      // way to deselect a row.
      measureController.clearSelection();
      viewer.clearInstanceHighlight();
      currentRail.parts.setSelected(null);
      currentRail.joints.setSelected(null);
      assemblyGizmo.handleSelection(null);
    }
    return;
  }
  // The armed Project sketch tool owns every viewport click: each edge or
  // face pick toggles into the set of sources its sketch projects.
  if (projectionService.isPicking) {
    projectionService.handleClick(shapeId, sub);
    return;
  }
  // A connector-gizmo pick exists only while a part dialog armed connector
  // picking (viewer.setConnectorPicking) — the Copy dialog takes it as a
  // target or its axis; the Repeat dialog explains that Copy does.
  if (sub?.type === 'connector') {
    featureDialogs.routeConnectorPick(shapeId, modifiers);
    return;
  }
  // A sketch-wire pick exists only while a create dialog is armed (the
  // dialogs enable viewer.pickSketchWires) — it selects that sketch as the
  // dialog's input and never reaches the measure selection. (The plane
  // dialog's From-edge type takes a single-curve sketch as the edge its
  // plane is normal to.)
  if (sub?.type === 'sketch') {
    if (shapeId) {
      featureDialogs.routeSketchPick(shapeId);
    }
    return;
  }
  // An axis-line pick exists only while a dialog with an axis slot is armed
  // (they enable viewer.pickAxes) — it selects that axis statement.
  if (sub?.type === 'axis') {
    featureDialogs.routeAxisPick(shapeId, sub);
    return;
  }
  // A plane-quad pick exists while the sketch mode is armed (sketch on that
  // plane right away), while the repeat dialog's Mirror type is up (the quad
  // is the mirror plane), while the plane dialog's offset/mid types are up
  // (the quad is a base), or in neutral mode (hold it as the pending sketch
  // plane — the Sketch button consumes it). Never part of the measure set.
  if (sub?.type === 'plane') {
    if (shapeId) {
      if (sectionViewService.isPlanePicking) {
        sectionViewService.handlePlanePick(shapeId);
        return;
      }
      if (featureDialogs.routePlanePick(shapeId)) {
        return;
      }
      if (!modifyService.isActive) {
        measureController.clearSelection();
        selectionInfoOverlay.hide();
      }
      modifyService.handlePlanePick(shapeId);
    }
    return;
  }
  // A workspace's pick owns the clicks while armed (the flat pane's Set Face: the face clicked lies on the bench).
  if (workspaceHost.isPicking) {
    workspaceHost.handleClick(shapeId, sub);
    return;
  }
  // Any other click drops a neutral-mode pending plane.
  modifyService.clearPendingPlane();
  // An armed modify mode (fillet/chamfer/shell) owns clicks outright, edit
  // sessions included — re-picking is the point of the rolled-back view.
  if (modifyService.isActive) {
    modifyService.handleClick(shapeId, sub);
    return;
  }
  // The armed section dialog owns clicks — a face is the cut plane. (It
  // steps aside whenever another dialog opens, so it never shares the
  // viewport with one.)
  if (sectionViewService.isPicking) {
    sectionViewService.handleClick(shapeId, sub);
    return;
  }
  // An armed dialog owns the clicks of whichever slot is armed — see each
  // dialog's click claim in PartFeatureDialogs.
  if (featureDialogs.routeClick(shapeId, sub)) {
    return;
  }

  if (shapePropertiesModal.isOpen) {
    measureController.clearSelection();
    if (shapePropertiesModal.mode === 'part') {
      // Part mode: the click selects the whole part the shape belongs to
      // (the panel's selection handler highlights every solid of it).
      propertiesSolidPick.set([]);
      shapePropertiesModal.selectPartOfShape(shapeId);
      selectionInfoOverlay.hide();
      return;
    }
    // The shared whole-solid picker: any face or edge click selects (and
    // highlights) the owning shape whole — the copy dialog's targets slot
    // rides the same component in multiple mode.
    propertiesSolidPick.handleClick(shapeId);
    shapePropertiesModal.setSelectedShape(propertiesSolidPick.first);
    selectionInfoOverlay.hide();
    return;
  }

  // The measure controller owns the selection set (plain click replaces,
  // ctrl/shift-click accumulates, right-click menu merges groups) and the
  // matching viewer highlights; onSelectionChanged reflects every change
  // into the info overlay and the properties modal.
  measureController.handleClick(shapeId, sub, modifiers.additive);
});

// A neutral-mode pick highlights the creating feature's timeline row. The
// AbortController doubles as the sequence token: every new selection (and
// every scene render) aborts the in-flight explain so a stale response can
// never repaint a highlight that was just cleared or superseded.
let timelinePickAbort: AbortController | null = null;

function updateTimelinePickHighlight(selection: SelectedEntity[]): void {
  timelinePickAbort?.abort();
  timelinePickAbort = null;
  if (currentRail?.kind !== 'part') {
    return;
  }
  if (selection.length !== 1) {
    currentRail.timeline.setPickedFeature(null);
    return;
  }
  const abort = new AbortController();
  timelinePickAbort = abort;
  void resolveTimelinePick(selection[0], abort.signal);
}

async function resolveTimelinePick(entity: SelectedEntity, signal: AbortSignal): Promise<void> {
  let featureId: string | null = null;
  try {
    const result = await explainSelection([entity], signal);
    const pick = result?.picks?.[0];
    // The classified producer is the feature that CREATED the sub-entity
    // (an early extrude's side face stays the extrude's, whoever owns the
    // tip solid now). creatorId covers what buckets can't: the classified
    // ancestor of a since-reshaped face and the recorded creator of
    // unclassified geometry (fillet/chamfer/draft surfaces). The solid's
    // owning statement is the last resort.
    featureId = pick?.producer?.featureId ?? pick?.creatorId ?? pick?.solidOwnerId ?? null;
  } catch {
    // Aborted or unreachable — the shapeId join below still resolves the
    // owning statement.
  }
  if (signal.aborted) {
    return;
  }
  if (featureId === null) {
    const owner = viewer.currentSceneObjects.find(
      (o) => o.sceneShapes?.some((s) => s.shapeId === entity.shapeId));
    featureId = owner?.id ?? null;
  }
  if (currentRail?.kind === 'part') {
    currentRail.timeline.setPickedFeature(featureId);
  }
}

measureController.onSelectionChanged = (selection) => {
  if (selection.length === 1) {
    const entity = selection[0];
    shapePropertiesModal.setSelectedShape(entity.shapeId);
    if (entity.sub.type === 'face') {
      selectionInfoOverlay.showForFace(entity.shapeId, entity.sub.index);
    } else {
      selectionInfoOverlay.showForEdge(entity.shapeId, entity.sub.index);
    }
  } else {
    shapePropertiesModal.setSelectedShape(selection.length > 0 ? selection[0].shapeId : null);
    selectionInfoOverlay.hide();
  }
  updateTimelinePickHighlight(selection);
};

// ---------------------------------------------------------------------------
// Screenshot handling
// ---------------------------------------------------------------------------

async function handleScreenshotRequest(ws: EngineStream, requestId: string, options: any) {
  try {
    const opts = { ...(options || {}) };
    const multi = !!opts.multi;
    delete opts.multi;
    // What the agent pointed at for the user (§27) is not part of a picture it
    // asks for: a capture draws its own highlight. The render is synchronous;
    // only the PNG encoding is awaited.
    const blob = await agentHighlight.hidden(() => (multi
      ? captureScreenshotMulti(viewer.sceneContext, opts)
      : captureScreenshot(viewer.sceneContext, opts)));

    const buffer = await blob.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    ws.send(JSON.stringify({
      type: 'screenshot-result',
      requestId,
      success: true,
      data: btoa(binary),
    }));
  } catch (err: any) {
    ws.send(JSON.stringify({
      type: 'screenshot-result',
      requestId,
      success: false,
      error: err.message || String(err),
    }));
  }
}

// ---------------------------------------------------------------------------
// WebSocket connection
// ---------------------------------------------------------------------------

// Push camera state to the server at most ~5 Hz so /api/camera/state and the
// MCP `get_camera_state` tool can answer without a round-trip through the UI.
const CAMERA_STATE_INTERVAL_MS = 200;
let lastCameraStatePush = 0;
let cameraStatePending = false;
let activeWs: EngineStream | null = null;

/** @returns true when a socket was open to take it. */
function sendToServer(msg: unknown): boolean {
  if (!activeWs || activeWs.readyState !== WebSocket.OPEN) {
    return false;
  }
  activeWs.send(JSON.stringify(msg));
  return true;
}

function pushCameraState(): void {
  if (!activeWs || activeWs.readyState !== WebSocket.OPEN) {
    return;
  }
  const ctx = viewer.sceneContext;
  const cam: any = ctx.camera;
  const tgt = { x: 0, y: 0, z: 0 };
  ctx.cameraControls.getTarget(tgt as any);
  activeWs.send(JSON.stringify({
    type: 'camera-state',
    position: [cam.position.x, cam.position.y, cam.position.z],
    target: [tgt.x, tgt.y, tgt.z],
    up: [cam.up.x, cam.up.y, cam.up.z],
    projection: cam.isOrthographicCamera ? 'orthographic' : 'perspective',
  }));
}

function scheduleCameraStatePush(): void {
  const now = Date.now();
  if (now - lastCameraStatePush >= CAMERA_STATE_INTERVAL_MS) {
    lastCameraStatePush = now;
    pushCameraState();
    return;
  }
  if (cameraStatePending) {
    return;
  }
  cameraStatePending = true;
  const wait = CAMERA_STATE_INTERVAL_MS - (now - lastCameraStatePush);
  setTimeout(() => {
    cameraStatePending = false;
    lastCameraStatePush = Date.now();
    pushCameraState();
  }, Math.max(0, wait));
}

// subscribeCameraChange survives projection switches, which rebuild the
// controls and would orphan a listener attached to the instance.
viewer.sceneContext.subscribeCameraChange(scheduleCameraStatePush);

/**
 * The scope-sensitive service cascade every scene render runs (and a
 * timeline part-row click replays — see {@link refreshActivePartScope}):
 * the sketch toolbar, and each dialog
 * service's own scene handling, in the order the services expect.
 */
function runSceneServices(result: SceneObjectRender[], renderStop: number, isRollback: boolean): void {
  if (isRollback) {
    sketchService.update([]);
  } else {
    // While a pick mode has sketch editing suspended, the sketch
    // toolbar must not re-take the bar on incoming renders. An open
    // projection EDIT counts too (its session owns the rolled-back
    // view); the create-armed Project tool does not — its sketch
    // staying in the scene is what keeps it armed.
    const sketchSuspended = modifyService.sketchUISuspended
      || featureDialogs.sketchUISuspended
      || sectionViewService.sketchUISuspended
      || projectionService.isEditing;
    sketchService.update(sketchSuspended ? [] : result);
  }
  // The edit-capable services see every render: an open edit session
  // keeps the view rolled back to just before its statement and
  // rebuilds options/seeds at that boundary; without one this is the
  // plain update (empty list on rollbacks, as before).
  modifyService.handleSceneRendered(result, renderStop, isRollback);
  // The projection service sees every render: an open edit session
  // keeps the view rolled back to just before its statement and
  // re-seeds its sources there; without one, a (non-rollback) render
  // drops an armed tool's now-unaddressable picks.
  projectionService.handleSceneRendered(result, renderStop, isRollback);
  // Then every registered dialog, in registration order.
  featureDialogs.handleSceneRendered(result, renderStop, isRollback);
  // The rules dialog now holds this render's rows: the tools a sheet metal
  // part cannot take, and those only one can, follow the part at hand.
  sheetMetalToolLock.sync();
  sheetMetalWallToolLock.sync();
  // A full render with no edit session open is the bar's resting state:
  // release a freeze the last session left (its exit scheduled this render)
  // and remember the layout for the next one. A full render that lands
  // mid-session is transient — the session re-asserts its rollback — so
  // the bar stays frozen on the layout it captured before.
  if (!isRollback && !featureEditOpen()) {
    navbar.unfreeze();
    navbar.captureLayout();
  }
}

/**
 * The last part-scene render, kept so a timeline part-row click can replay
 * it: activation changes the active scope without a new render arriving.
 * Cleared on assembly renders (their rail has no part rows to click).
 */
let lastPartRender: {
  result: SceneObjectRender[];
  isRollback: boolean;
  rollbackStop?: number;
  /** The file the scene is of. */
  absPath: string | null;
  /** The whole build is on screen: not rolled back, not stopped at a breakpoint. */
  complete: boolean;
} | null = null;

/**
 * The row the timeline has active, as the workspaces are told it: the row a
 * rollback (or a breakpoint) stopped at, else the active part's row. Null
 * for a whole build at the file's top level, and on an assembly. One of the
 * last render's rows.
 */
function activeTimelineRow(): SceneObjectRender | null {
  if (!lastPartRender) {
    return null;
  }
  const rows = lastPartRender.result;
  if (lastPartRender.isRollback && lastPartRender.rollbackStop != null) {
    return rows[lastPartRender.rollbackStop] ?? null;
  }
  return rows.find(row => activePartTracker.isActive(row)) ?? null;
}

/**
 * A part-row click repointed the active part (or stepped out of it to the
 * top level): re-run the render cascade's scope-derived pieces against the
 * current scene so the view reacts now — a new scope ending in an open
 * sketch enters sketch editing (camera, ghosting, toolbar, sketch dialog);
 * anything else leaves it. Safe by construction: this is the exact sequence
 * a real render runs, and every service already handles the scene's active
 * sketch appearing or vanishing between renders. Rolled-back views are left
 * alone — their mode derives from the rollback stop, not the active scope,
 * and the next full render re-derives everything.
 */
function refreshActivePartScope(): void {
  if (!lastPartRender || lastPartRender.isRollback) {
    return;
  }
  const { result, rollbackStop } = lastPartRender;
  viewer.updateView(result, false, rollbackStop);
  runSceneServices(result, rollbackStop ?? result.length - 1, false);
}

/**
 * Tell the server the scene stamped `version` is on screen: applied, and a
 * frame of it drawn — two animation frames, since the first callback runs
 * before its frame paints. A hidden tab gets no animation frames, so a timer
 * sends the acknowledgement there instead.
 */
function acknowledgeSceneApplied(ws: EngineStream, version: unknown): void {
  if (typeof version !== 'number') {
    return;
  }
  let sent = false;
  const send = () => {
    if (sent) {
      return;
    }
    sent = true;
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'scene-applied', version }));
    }
  };
  requestAnimationFrame(() => requestAnimationFrame(send));
  setTimeout(send, 500);
}

/**
 * Apply a scene to the page — the viewer, every scene service, the rail, the
 * top bar, the banners. Shared by a real render and by the scene closing:
 * an empty scene goes through exactly the path an empty file's render would,
 * so nothing is left standing that a render would have replaced.
 */
/** What the model's services are handed while a drawing is on screen: no rows. */
const NO_MODEL_ROWS: SceneObjectRender[] = [];

function applySceneRendered(msg: any): void {
    // A scene list is never mutated after receipt — SceneIndex keys its
    // lookups on the array. Dev builds make a violation throw at the write
    // instead of serving a stale index.
    if (import.meta.env.DEV && Array.isArray(msg.result)) {
      Object.freeze(msg.result);
    }
    // An assembly preview (G4) — a dialog's edit applied in memory, not the
    // file's own code: while it shows, no row of it is written and the
    // editor's markers stay as they are (see previewScene).
    const previewToken: string | null = typeof msg.preview?.token === 'string' ? msg.preview.token : null;
    previewScene.set(previewToken);
    // The document's unit — every readout suffixes with it. Missing on
    // older servers, which means mm.
    sceneUnit.set((msg as { unit?: LengthUnit }).unit ?? 'mm');
    // "Rolled back" means something is actually hidden. A part-scoped
    // stop on that part's LAST feature hides nothing — the view is the
    // full render and must stay fully interactive (sketch-mode entry,
    // service triggers), with only the timeline marking the clicked row.
    const sceneKind: 'part' | 'assembly' | 'drawing' = msg.sceneKind === 'assembly' ? 'assembly' : msg.sceneKind === 'drawing' ? 'drawing' : 'part';
    // A drawing puts no model in the 3D scene: the parts its views draw are
    // rendered with it (their rows come first in `result`), but it is the
    // sheet that shows them. Whatever draws or reads the model is handed
    // none of it — to the model's services a drawing is a part scene with
    // nothing in it — while the rail, the editor's markers and the error
    // banner read the render's own rows.
    const modelRows: SceneObjectRender[] = sceneKind === 'drawing' ? NO_MODEL_ROWS : msg.result;
    const modelKind: 'part' | 'assembly' = sceneKind === 'assembly' ? 'assembly' : 'part';
    const isRollback = sceneKind !== 'drawing' && msg.rollbackStop != null
      && isRollbackViewTruncated(msg.result, msg.rollbackStop, msg.rollbackScopePartId ?? null);
    // The unit chip's dropup routes a pick by this: a part rewrites its
    // own file, an assembly the project config — and checks either the
    // declared unit or "Same as project". A server predating the field
    // can't tell the two apart; its unit is taken as declared so the
    // menu still checks what the chip shows.
    const units = msg as { unit?: LengthUnit; declaredUnit?: LengthUnit | null; projectUnit?: LengthUnit };
    const declaredUnit = units.declaredUnit === undefined ? sceneUnit.current : units.declaredUnit;
    sceneDocument.set(msg.absPath, sceneKind, declaredUnit, units.projectUnit ?? 'mm');
    syncPublish();
    if (sceneKind !== 'drawing') {
      // The sheet gives the model its place back before the model is drawn.
      drawingMode.leave();
    }
    // What the scene holds, as the engine tells it with every render: the
    // workspaces gate on it when the render's listeners tell them.
    sceneFacts = Array.isArray(msg.facts) ? msg.facts.filter((fact: unknown): fact is string => typeof fact === 'string') : null;
    // Re-resolve the active part BEFORE the viewer or any service reads
    // this render — the scope helpers (findActiveObject & co.) consult the
    // tracker, so a stale activation would derive the sketch-mode entry
    // (and the timeline highlight) from the wrong part. Assembly scenes
    // have no parts timeline — a stale activation must not survive the
    // flip.
    if (sceneKind === 'part') {
      activePartTracker.sync(msg.result);
    } else {
      activePartTracker.clear();
    }
    if (sceneKind === 'assembly') {
      const assembly: SerializedAssembly = msg.assembly ?? { instances: [], mates: [] };
      // Template serialize payloads (name, params, paramValues) keyed by
      // partId — the Edit-parameters dialog reads control metadata here.
      lastPartTemplates.clear();
      for (const o of msg.result as SceneObjectRender[]) {
        if (o.type === 'part') {
          lastPartTemplates.set(o.id, o.object);
        }
      }
      const viewStart = performance.now();
      viewer.updateAssemblyView(msg.result, assembly);
      SceneTimings.viewed(msg, performance.now() - viewStart, viewer.getAssemblyController()?.getLastUpdateStats());
      lastPartRender = null;
      sceneRolledBack = false;
    } else {
      // A drawing has no part rows for the workspaces to read: to them it is a scene with none, as an assembly is.
      lastPartRender = sceneKind === 'drawing' ? null : {
        result: msg.result, isRollback, rollbackStop: msg.rollbackStop,
        absPath: msg.absPath ?? null, complete: !isRollback && msg.breakpointHit !== true,
      };
      sceneRolledBack = isRollback;
      const viewStart = performance.now();
      viewer.updateView(modelRows, isRollback, sceneKind === 'drawing' ? undefined : msg.rollbackStop);
      SceneTimings.viewed(msg, performance.now() - viewStart);
      // Snapshot every sketch's consumed state from complete builds only —
      // rollbacks (and breakpoint truncations) make a tip sketch look
      // unconsumed. The Finish Sketch edit flow reads this snapshot.
      if (!isRollback && msg.breakpointHit !== true) {
        sketchConsumedByKey.clear();
        for (const o of modelRows) {
          if (o.type === 'sketch' && o.sourceLocation) {
            sketchConsumedByKey.set(sketchLocKey(o.sourceLocation), o.visible === false);
          }
        }
      }
    }
    // A render an agent asked to be framed (the MCP write tools): whoever is
    // watching the modeling sees the edit land in frame, instead of off-screen
    // or at the zoom of a detail they were looking at. Snapped, not flown — the
    // scene-applied ack goes out right after this, and an agent's screenshot
    // on that ack must find the camera settled.
    if (msg.fitView === true) {
      viewer.fitView({}, { transition: false });
    }
    // The render wipes the viewer selection and the timeline clears its
    // pick highlight in update() below — a pre-render explain response
    // must not repaint it.
    timelinePickAbort?.abort();
    timelinePickAbort = null;
    measureController.onSceneRendered();
    for (const listener of [...sceneRenderedListeners]) {
      listener();
    }
    if (msg.absPath) {
      topBar.setFileName(msg.absPath);
      currentSceneAbsPath = msg.absPath;
      editorSceneFile = msg.absPath;
      editorSurface?.setSceneFile(msg.absPath);
      editorHistory.refresh();
      startEditorSurface();
    }
    // Build failures become editor markers, and the breakpoint dots are
    // re-derived — the source may have been rewritten by the very
    // transform that triggered this render. A preview's rows are by the
    // previewed code's lines, not the editor's: its markers are skipped.
    if (editorSurface && previewToken === null) {
      editorSurface.onSceneRendered(msg.result as SceneObjectRender[], msg.compileError ?? null);
    }
    const renderStop = msg.rollbackStop ?? msg.result.length - 1;
    runSceneServices(modelRows, sceneKind === 'drawing' ? -1 : renderStop, isRollback);
    sectionViewService.handleSceneRendered(modelRows, modelKind);
    // Swap the toolbar to the matching workbench alongside the left rail —
    // part-design groups hide and the assembly groups show (or back).
    navbar.setMode(sceneKind);
    const rail = ensureRailFor(sceneKind);
    // The normalized assembly payload when this is an assembly scene —
    // the Export list filters its parts by it.
    let renderedAssembly: SerializedAssembly | undefined;
    if (rail.kind === 'part') {
      // Responses without an authoritative flag (compile errors) serve the
      // last scene, so the last known state still describes it.
      rail.timeline.update(msg.result, renderStop, msg.rollbackScopePartId ?? null, {
        filePath: msg.absPath ?? currentSceneAbsPath,
        breakpointStop: msg.breakpointStop,
        // Every `breakpoint();` the file holds — absent on a compile-error
        // replay, which keeps the last render's.
        breakpoints: msg.breakpoints,
        paused: msg.breakpointHit ?? breakpointActive,
        timeline: msg.timeline,
        // Non-fatal per-row notices (an unknown material id) — absent on a
        // compile-error replay, which keeps the last render's.
        warnings: msg.objectWarnings,
      });
      assemblyGizmo.handleModeExit();
    } else if (rail.kind === 'drawing') {
      // The rail and the sheet pane, from the drawing the render made; a
      // compile error with none keeps the last good sheet of the file.
      drawingMode.render(msg.absPath ?? currentSceneAbsPath ?? '', msg.drawing, msg.result);
      assemblyGizmo.handleModeExit();
    } else {
      const assembly = normalizeAssemblyPayload(msg.assembly);
      renderedAssembly = assembly;
      applyAssemblyToRail(rail, assembly);
      // A preview's rows can't be written; the file's own scene's can.
      rail.parts.setReadOnly(previewScene.active);
      rail.joints.setReadOnly(previewScene.active);
      rail.connectors.setReadOnly(previewScene.active);
      // The assembly bar's Custom dropdown lists the generated definitions
      // from the first assembly on (a part-only session never asks).
      void generatedMenu.ensureLoaded();
      // Instance groups were just rebuilt/re-posed — re-anchor the
      // gizmo (or dismiss it if its instance is gone or now locked).
      assemblyGizmo.handleSceneRendered();
    }
    // The panel column becomes visible on its first update, and a
    // part/assembly swap renames the button it hangs off.
    panelRail.sync();
    // Re-adopt the part the properties panel reads its material from — ids
    // are re-minted, and a Set material… edit just re-rendered its row.
    shapePropertiesModal.onSceneRendered();
    // The mate dialog re-resolves its picks against the re-minted scene
    // ids (or closes, when the render switched to a part scene).
    assemblyMateService.handleSceneRendered(modelKind);
    // The Move tool closes on a part scene or another file, and re-reads
    // which parts may move (a render can ground or mate one).
    assemblyMoveTool.handleSceneRendered(modelKind);
    assemblyConnectorService.handleSceneRendered(modelKind);
    assemblyReplicateService.handleSceneRendered(modelKind);
    assemblyConnectorCopyService.handleSceneRendered(modelKind);
    assemblyRelationService.handleSceneRendered(modelKind);
    // The generated dialog follows its file and its insert through the
    // renders, and rebuilds a preview a render replaced.
    generatedDialog.handleSceneRendered({
      absPath: msg.absPath ?? null,
      sceneKind: modelKind,
      previewToken,
      assembly: renderedAssembly ?? null,
    });
    if (msg.params !== undefined) {
      (rail.kind === 'assembly' ? assemblyParamsPanel : paramsPanel).update(msg.params, msg.properties ?? [], msg.configurations);
      renderedConfigurations = msg.configurations ?? null;
      renderedParams = msg.params;
      exportDialog.setConfigurations(renderedConfigurations);
      selectUrlConfiguration(msg.absPath);
    }
    // After the file and its parameters are both this render's.
    for (const listener of [...modelParamsListeners]) {
      listener();
    }
    errorBanner.update(msg.result, msg.compileError ?? null);
    if (msg.compileError?.packageProblems?.length) {
      // A package went missing under the project (removed elsewhere): the
      // top bar's mark and the Packages dialog follow.
      void packagesState.refresh();
    }
    topBar.updateSolids(modelRows, renderedAssembly);
    const compileError = msg.compileError ?? null;
    activeCompileError = compileError !== null;
    if (compileError === null) {
      moveRevertGuard = null;
    } else if (moveRevertGuard !== null) {
      const guard = moveRevertGuard;
      moveRevertGuard = null;
      if (Date.now() <= guard.expiresAt && engineClient.editor) {
        // The render right after a timeline move failed to compile:
        // step the editor's history once (the move applied as one undo
        // entry) so the buffer and the served scene reconverge.
        void engineClient.editor.undo(guard.filePath).then((result) => {
          if (result.success) {
            showToast(`Move undone — the file failed to compile: ${compileError.message ?? 'compile error'}`);
          } else {
            showToast(`The move broke the compile — undo it in the editor (${result.reason ?? 'undo unavailable'})`);
          }
        });
      }
    }
    // Only update the breakpoint indicator when the server sends an
    // authoritative value. Rollback responses don't re-run the module but
    // carry the last full render's state (so a refresh whose replayed
    // scene is a rollback still restores the indicator); compile-error
    // responses omit the flag and the last known state persists.
    if (msg.breakpointHit !== undefined) {
      breakpointActive = msg.breakpointHit;
      breakpointIndicator.setActive(msg.breakpointHit);
    }
}

/**
 * The scenes' meshes (S6b): payloads kept by key in the page's mesh cache,
 * references resolved from it, the rest fetched. Off — whole scenes, no
 * cache, geometry per object, as before — with
 * `localStorage['fluidcad.meshCache'] = '0'` (read at each connection).
 */
const sceneMeshes = new SceneMeshes(meshCache, fetchMeshes);

function connectWebSocket() {
  const ws = engineTransport().openStream();

  // One answer per connection: the hello announces it, every scene follows it.
  const cacheOn = MeshCache.enabled();
  // Handled in arrival order: a scene waiting for meshes holds what follows it.
  const inbox = new ServerInbox<any>({
    // A drawing's scene draws no mesh: none is kept, resolved or fetched for it.
    prepare: (msg) => (msg.type === 'scene-rendered' && cacheOn && SceneMeshes.drawn(msg) ? sceneMeshes.ready(msg) : 'handle'),
    handle: (msg) => handleMessage(msg),
    skip: (msg) => {
      SceneTimings.skipped(msg);
      // Not drawn, yet answered: a screenshot waits on the newest scene,
      // which is the one that replaces it.
      acknowledgeSceneApplied(ws, msg.sceneVersion);
    },
  });

  ws.addEventListener('open', () => {
    activeWs = ws;
    // Promise an acknowledgement for every scene this page is sent — the
    // server holds screenshots until the scene they follow is on screen —
    // and announce the mesh cache: payloads it holds then come by reference.
    ws.send(JSON.stringify({
      type: 'ui-hello',
      sceneAcks: true,
      ...(cacheOn ? { meshCache: { capacity: meshCache.capacity } } : {}),
    }));
    pushCameraState();
    // The server drops its host registration when a socket closes, so the
    // hello has to be re-sent on every reconnect, not just the first.
    editorSurface?.onSocketOpen();
    // A fresh connection: an engine still suspect says so again at once, a
    // restarted one never does.
    engineSuspectBanner.hide();
    // The server's HTML views, which a restarted one no longer holds.
    void htmlWorkspace.instance.refresh();
    void htmlPageWorkspace.instance.refresh();
  });

  ws.addEventListener('message', (event) => {
    const start = performance.now();
    const msg = JSON.parse(event.data);
    if (msg?.type === 'scene-rendered') {
      SceneTimings.received(msg, typeof event.data === 'string' ? event.data.length : 0, performance.now() - start);
    }
    inbox.push(msg);
  });

  const handleMessage = (msg: any): void => {
    switch (msg.type) {
      case 'render-held':
        isRenderHeld = true;
        loadingOverlay.hide();
        if (msg.absPath) {
          editorSceneFile = msg.absPath;
          editorSurface?.setSceneFile(msg.absPath);
        }
        startEditorSurface();
        break;
      case 'init-complete':
        isRenderHeld = false;
        // The engine is up; nothing is rendering yet. A model that is about to
        // open announces itself with `processing-file` (replayed on connect
        // while it is in flight), so a project with nothing to open — an
        // empty folder — lands on an empty scene instead of a spinner that
        // waits for a render that never comes.
        if (msg.success === false) {
          loadingOverlay.fail(`FluidCAD failed to start: ${msg.error ?? 'unknown error'}`);
          featureCatalog.releasePlaces();
        } else {
          loadingOverlay.hide();
          // The engine is up: the project's custom features can be listed,
          // and the project's packages, and the workspaces they add.
          void featureCatalog.refresh();
          void packagesState.refresh();
          void contributedWorkspaces.refresh();
        }
        break;
      case 'init-progress':
        loadingOverlay.show(`Loading FluidCAD... ${msg.percent}%`);
        break;
      case 'features-changed':
        // A feature module (or a file one imports) changed: its dialog follows.
        // So does fluidcad.json — the pins — which the packages read too —
        // and the generated definitions a feature or a pin may change.
        void featureCatalog.refresh({ changed: true });
        void packagesState.refresh();
        // The workspaces and commands the pins and the project's own package
        // declare, and the kinds of document they add.
        void contributedWorkspaces.refresh();
        void reloadFileKinds();
        if (generatedMenu.isLoaded) {
          void generatedMenu.refresh();
        }
        break;
      case 'assembly-preview-ended':
        // A preview stopped showing (G4): its dialog closes or rebuilds it.
        generatedDialog.handlePreviewEnded(msg.token, msg.reason);
        break;
      case 'engine-suspect':
        // The kernel trapped (raw OpenCascade, most likely): offer a restart.
        engineSuspectBanner.show(msg);
        break;
      case 'processing-file':
        loadingOverlay.show('Loading model...');
        break;
      case 'render-version':
        // Every pass's start and settle — the edit session sequences its
        // rollback on these (see RenderVersions).
        renderVersions.note(msg);
        break;
      case 'scene-rendered': {
        loadingOverlay.hide();
        const start = performance.now();
        try {
          applySceneRendered(msg);
        } finally {
          // Acknowledged even when applying threw: this page will not get any
          // further with that scene, and a screenshot must not wait on it.
          acknowledgeSceneApplied(ws, msg.sceneVersion);
        }
        // The meshes this scene names stay; past its capacity the cache lets
        // the least recently used others go.
        meshCache.setOnScreen(SceneMeshes.drawn(msg) ? SceneMeshes.keysOf(msg) : []);
        meshCache.trim();
        SceneTimings.applied(msg, performance.now() - start, meshCache.stats());
        // A drawing's 3D scene is empty: the project keeps the picture of its last model.
        if (kept && viewer.showsWholeModel && !drawingMode.active) {
          kept.shown(() => viewer.captureSceneThumbnail(THUMBNAIL_SIZE));
        }
        break;
      }
      case 'scene-closed': {
        // The file the scene came from was closed with no model tab left.
        // Same path as a render of nothing, then the file identity goes too.
        loadingOverlay.hide();
        applySceneRendered({
          type: 'scene-rendered',
          result: [],
          absPath: '',
          sceneKind: 'part',
          unit: sceneUnit.current,
          declaredUnit: null,
          projectUnit: sceneDocument.current?.projectUnit ?? 'mm',
          rollbackStop: -1,
          breakpointHit: false,
          facts: [],
        });
        topBar.setFileName('');
        currentSceneAbsPath = null;
        editorSceneFile = null;
        editorHistory.refresh();
        editorSurface?.clearSceneFile();
        acknowledgeSceneApplied(ws, msg.sceneVersion);
        meshCache.setOnScreen([]);
        break;
      }
      case 'highlight-shape':
        measureController.clearSelection();
        viewer.highlightShape(msg.shapeId);
        shapePropertiesModal.setSelectedShape(msg.shapeId);
        break;
      case 'clear-highlight':
        measureController.clearSelection();
        viewer.clearHighlight();
        shapePropertiesModal.setSelectedShape(null);
        selectionInfoOverlay.hide();
        break;
      case 'show-shape-properties':
        measureController.clearSelection();
        viewer.clearHighlight();
        selectionInfoOverlay.hide();
        shapePropertiesModal.show(msg.shapeId);
        break;
      case 'take-screenshot':
        handleScreenshotRequest(ws, msg.requestId, msg.options);
        break;
      case 'editor-capabilities':
        historyToolbar.setAvailable(msg.undoRedo === true);
        editorHistory.refresh();
        break;
      case 'host-message':
        // An edit the server addressed to whichever editor host is attached —
        // here, the in-page one.
        editorSurface?.handleServerMessage(msg.message);
        break;
      case 'file-added':
      case 'file-changed':
      case 'file-removed':
        // An edit made outside the page: an agent through MCP, a git checkout.
        void editorSurface?.onFileEvent(msg);
        // The active document may name another model now.
        if (msg.type === 'file-changed') {
          documentWorkspaces.fileChanged(msg.absPath);
          // A model a workspace built off screen from this file may be out of date: its holder is told.
          modelBuilds.fileChanged(msg.path, msg.absPath);
        }
        // A file's page on screen loads again, beside the model or in its tab.
        htmlWorkspace.instance.handleFileEvent(msg);
        htmlPageWorkspace.instance.handleFileEvent(msg);
        // And so does an open workspace of the project's own package, its page under ui/ edited (an installed package's never).
        contributedWorkspaces.fileChanged(msg.path);
        // A model deleted takes the workspaces remembered open beside it, and a
        // file deleted the workspaces' picks of it (and for it, a document's);
        // one back on disk this page's life (a checkout) gets them back.
        if (msg.type === 'file-removed') {
          workspaceHost.handleFileRemoved(msg.absPath);
          contributedWorkspaces.picks.fileRemoved(msg.absPath);
        } else if (msg.type === 'file-added') {
          workspaceHost.handleFileAdded(msg.absPath);
          contributedWorkspaces.picks.fileAdded(msg.absPath);
        }
        break;
      case 'package-data-changed':
        // Files of a package's own folders changed on disk, in the project's or
        // the FluidCAD folder's: that package's workspaces tell their frames,
        // each but for its own writes.
        contributedWorkspaces.dataChanged(msg);
        break;
      case 'html-view':
      case 'html-view-closed':
        // A page shown beside the model, or gone: the Page workspace lists it,
        // and opens on one shown with `reveal` without taking the keyboard.
        // A file tab's own view, replaced or gone, is its page's business.
        HtmlViewWorkspace.receive(htmlWorkspace, msg);
        HtmlPageWorkspace.receive(htmlPageWorkspace, msg);
        break;
      case 'global-params':
        // The params catalog changed — a value written from the column, a
        // params file edited anywhere. Pushed even when no model imports it.
        globalParamsPanel.update(msg);
        break;
    }
  };

  ws.addEventListener('close', () => {
    inbox.close();
    if (activeWs === ws) {
      activeWs = null;
    }
    errorBanner.update([], null);
    // The server's verdicts are stale once it is gone, so its markers go too.
    editorSurface?.onServerLost();
    setTimeout(connectWebSocket, 1000);
  });
}

connectWebSocket();
