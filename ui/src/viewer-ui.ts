/**
 * fluidcad/viewer-ui — the read-only viewer core as a library. Everything a
 * viewing host (the browser viewer shell) needs to display a rendered scene
 * and offer the non-editing panels, with all engine access routed through the
 * EngineClient interface: no `/api` fetch, no WebSocket, no editing service
 * reaches this graph. The desktop app composes these same classes in main.ts
 * with an HttpEngineClient.
 */
import './styles.css';
import { setIconBase } from './ui/icon-url';

// Embedded anywhere on a docs page, which serves the icons at its root.
setIconBase('/icons/');

export { Viewer } from './viewer';
export type { FitPolicy, SelectedEntity } from './viewer';
export type { FitMode, FitOptions } from './scene/camera-fit';
export type { NamedView, ScreenshotView } from './screenshot-view';
export { SceneContext } from './scene/scene-context';
export { themeColors, onThemeChange, SceneLook } from './scene/theme-colors';
export type { SceneLookName } from './scene/theme-colors';
export { viewerSettings, applyPreferences } from './scene/viewer-settings';
export { sceneUnit } from './units/scene-unit';
export * from './units/units';

export { TimelinePanel } from './ui/timeline-panel';
export { AccordionSection } from './ui/accordion-section';
export type { AccordionSectionOptions } from './ui/accordion-section';
export type { TimelinePanelOptions } from './ui/timeline-panel';
export type { TimelineEntry, TimelineRow } from '../../lib/dist/common/timeline';
export { isHiddenTimelineRow, timelineStepIndexes } from './helpers/scene-utils';
export { ShapesPanel } from './ui/shapes-panel';
export { ParamsPanel } from './ui/params-panel';
export { ShapePropertiesModal } from './ui/shape-properties-modal';
export { ExportDialog, exportBaseName } from './ui/export-dialog';
export type { ExportViewProvider } from './ui/export-drawing-views';
export { ErrorBanner } from './ui/error-banner';
export { LoadingOverlay } from './ui/loading-overlay';
export { TopBar } from './ui/top-bar';
export type { TopBarHandlers } from './ui/top-bar';
export type { TopBarAction, TopBarActionHandlers, TopBarExportHandlers } from './ui/top-bar-actions';
export { PanelRail } from './ui/panel-rail';
export type { PanelRailHandlers } from './ui/panel-rail';
export type { FileTab, FileTabsHandlers } from './editor/tabs';
export { PartsPanel } from './ui/parts-panel';
export type { PartsPanelOptions } from './ui/parts-panel';
export { JointsPanel } from './ui/joints-panel';
export type { JointsPanelOptions } from './ui/joints-panel';
export { ConnectorsPanel } from './ui/connectors-panel';
export type { ConnectorsPanelOptions } from './ui/connectors-panel';
export { DragReadout } from './ui/drag-readout';
// A viewing host has no workspace host: its animate bar is the standalone one,
// built as `new AnimateBar(container, host, onClose)` and seated where the
// app's bottom slot seats it.
export { StandaloneAnimateBar as AnimateBar } from './ui/animate-bar';
export type { AnimateBarHost, AnimateOptions, AnimateTarget } from './ui/animate-bar';
export { describeMateFailure } from './ui/mate-failure-text';
export { SelectionInfoOverlay } from './ui/selection-info-overlay';
export { MeasureController } from './ui/measure/measure-controller';
export { captureScreenshot, captureScreenshotMulti } from './screenshot';
export type { ScreenshotOptions } from './screenshot';
export { SectionController, SectionPlaneMath } from './scene/section-controller';
export type { SectionSpec, SectionPlaneSpec, SectionPlaneName } from './scene/section-controller';

export type { EngineClient, EngineEditorClient } from './engine-client';
export type {
  Material,
  MeasureEntityRef,
  MeasureResult,
  ShapeProperties,
  SourceLocationParam,
  UserPreferences,
} from './api';
export type {
  SceneObjectRender,
  SceneObjectPart,
  UIParamDefinition,
  SubSelection,
  SerializedAssembly,
  SerializedAssemblyInstance,
  SerializedAssemblyMate,
  SerializedAssemblyOccurrence,
  SerializedAssemblyConnector,
  RenderedInstance,
} from './types';
