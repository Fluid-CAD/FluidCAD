import {
  addBreakpoint,
  addConfiguration,
  commitConfigurationTable,
  getConfigurationTables,
  removeConfiguration,
  renameConfiguration,
  writeParamValue,
  moveTimelineBreakpoint,
  pauseAfterStatement,
  editorRedo,
  editorUndo,
  exportShapes,
  exportOutput,
  getFlatExportLayers,
  getFlatPatterns,
  listOutputs,
  queryProvider,
  saveFlatExportLayers,
  getEdgeProperties,
  getFaceProperties,
  getMaterials,
  getPartProperties,
  getShapeProperties,
  gotoSource,
  loadPreferences,
  measureEntities,
  moveToPart,
  previewRemoveFeature,
  recompute,
  removeFeature,
  removeFeatureCascade,
  renameFeature,
  renamePart,
  rollback,
  savePreference,
  setDocumentUnit,
  setPartMaterial,
  setPartAppearance,
  setProjectUnit,
} from './api';
import type { FlatExportTable, FlatFaceRequest, FlatLayerOverrides, FlatPatternView, OutputExportRequestBody, OutputExportResult, OutputSnapshot } from './api';
import type { CatalogParamValue, ConfigurationEditResult, ConfigurationSourceTable, ConfigurationTableCommit, EdgeProperties, EditorHistoryResult, ExportRequestBody, ExportResult, FaceProperties, Material, MeasureEntityRef, MeasureResult, MoveToPartResult, PartProperties, PauseAfterOptions, PauseAfterResult, RemoveFeaturePreview, RemoveFeatureResult, RenameResult, SetUnitResult, ShapeProperties, SourceLocation, SourceLocationParam, UserPreferences } from './api';
import type { EngineClient, EngineEditorClient } from './engine-client';
import type { LengthUnit } from './units/units';
import { engineFetch } from './engine-transport/engine-transport';

class HttpEngineEditorClient implements EngineEditorClient {
  moveTimelineBreakpoint(filePath: string, before: { line: number; column: number } | null): Promise<SetUnitResult> {
    return moveTimelineBreakpoint(filePath, before);
  }

  addBreakpoint(sourceLocation: SourceLocationParam): void {
    addBreakpoint(sourceLocation);
  }

  pauseAfter(sourceLocation: SourceLocationParam, options?: PauseAfterOptions): Promise<PauseAfterResult | null> {
    return pauseAfterStatement(sourceLocation, options);
  }

  gotoSource(sourceLocation: SourceLocationParam, opts?: { revealEditor?: boolean }): void {
    gotoSource(sourceLocation, opts);
  }

  removeFeature(sourceLocation: SourceLocationParam): void {
    removeFeature(sourceLocation);
  }

  previewRemoveFeature(sourceLocation: SourceLocationParam): Promise<RemoveFeaturePreview> {
    return previewRemoveFeature(sourceLocation);
  }

  removeFeatureCascade(sourceLocation: SourceLocationParam): Promise<RemoveFeatureResult> {
    return removeFeatureCascade(sourceLocation);
  }

  renameFeature(sourceLocation: SourceLocationParam, name: string | null): Promise<RenameResult> {
    return renameFeature(sourceLocation, name);
  }

  renamePart(sourceLocation: SourceLocationParam, name: string): Promise<RenameResult> {
    return renamePart(sourceLocation, name);
  }

  undo(filePath: string): Promise<EditorHistoryResult> {
    return editorUndo(filePath);
  }

  redo(filePath: string): Promise<EditorHistoryResult> {
    return editorRedo(filePath);
  }

  moveToPart(
    filePath: string,
    lines: number[],
    part: { line: number; column: number },
    opts?: { dryRun?: boolean },
  ): Promise<MoveToPartResult> {
    return moveToPart(filePath, lines, part, opts);
  }

  setDocumentUnit(filePath: string, unit: LengthUnit | null): Promise<SetUnitResult> {
    return setDocumentUnit(filePath, unit);
  }

  setProjectUnit(unit: LengthUnit): Promise<SetUnitResult> {
    return setProjectUnit(unit);
  }

  setPartMaterial(sourceLocation: SourceLocationParam, material: string | null): Promise<SetUnitResult> {
    return setPartMaterial(sourceLocation, material);
  }

  setPartAppearance(sourceLocation: SourceLocationParam, appearance: string | null): Promise<SetUnitResult> {
    return setPartAppearance(sourceLocation, appearance);
  }
}

/**
 * The desktop EngineClient: same-origin `/api` HTTP, results arriving over
 * the WebSocket scene-rendered stream — behavior identical to the direct
 * api.ts calls the panels made before the transport existed.
 */
export class HttpEngineClient implements EngineClient {
  readonly editor: EngineEditorClient = new HttpEngineEditorClient();

  recompute(): void {
    recompute();
  }

  rollback(index: number, scope?: 'part'): void {
    rollback(index, scope);
  }

  setParam(label: string, value: unknown, body?: string): void {
    engineFetch('api/set-param', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body === undefined ? { label, value } : { label, value, body }),
    }).catch(err => console.error('Set param failed:', err));
  }

  resetParams(params?: { label: string; body?: string }[]): void {
    engineFetch('api/reset-params', params === undefined
      ? { method: 'POST' }
      : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ params }) })
      .catch(err => console.error('Reset params failed:', err));
  }

  selectConfiguration(name: string): void {
    engineFetch('api/configurations/select', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    }).catch(err => console.error('Select configuration failed:', err));
  }

  addConfiguration(name: string, values?: Record<string, CatalogParamValue>, part?: SourceLocation | null): Promise<ConfigurationEditResult> {
    return addConfiguration(name, values, part);
  }

  writeParam(label: string, value: unknown, body?: string, configuration?: string): Promise<ConfigurationEditResult> {
    return writeParamValue(label, value, body, configuration);
  }

  renameConfiguration(from: string, to: string): Promise<ConfigurationEditResult> {
    return renameConfiguration(from, to);
  }

  removeConfiguration(name: string): Promise<ConfigurationEditResult> {
    return removeConfiguration(name);
  }

  getConfigurationTables(): Promise<ConfigurationSourceTable[] | null> {
    return getConfigurationTables();
  }

  commitConfigurationTable(commit: ConfigurationTableCommit): Promise<ConfigurationEditResult> {
    return commitConfigurationTable(commit);
  }

  getShapeProperties(shapeId: string): Promise<ShapeProperties | null> {
    return getShapeProperties(shapeId);
  }

  getFaceProperties(shapeId: string, faceIndex: number, signal?: AbortSignal): Promise<FaceProperties | null> {
    return getFaceProperties(shapeId, faceIndex, signal);
  }

  getEdgeProperties(shapeId: string, edgeIndex: number, signal?: AbortSignal): Promise<EdgeProperties | null> {
    return getEdgeProperties(shapeId, edgeIndex, signal);
  }

  getMaterials(): Promise<Material[] | null> {
    return getMaterials();
  }

  getPartProperties(partId: string): Promise<PartProperties | null> {
    return getPartProperties(partId);
  }

  measureEntities(entities: MeasureEntityRef[], signal?: AbortSignal): Promise<MeasureResult | null> {
    return measureEntities(entities, signal);
  }

  exportShapes(body: ExportRequestBody): Promise<ExportResult> {
    return exportShapes(body);
  }

  getFlatPatterns(signal?: AbortSignal, fixed?: readonly FlatFaceRequest[]): Promise<FlatPatternView[] | null> {
    return getFlatPatterns(signal, fixed);
  }

  query<T = unknown>(id: string, args?: unknown, signal?: AbortSignal): Promise<T | null> {
    return queryProvider<T>(id, args, signal);
  }

  getFlatExportLayers(): Promise<FlatExportTable | null> {
    return getFlatExportLayers();
  }

  saveFlatExportLayers(layers: FlatLayerOverrides | null): Promise<FlatExportTable> {
    return saveFlatExportLayers(layers);
  }

  listOutputs(): Promise<OutputSnapshot[] | null> {
    return listOutputs();
  }

  exportOutput(body: OutputExportRequestBody): Promise<OutputExportResult> {
    return exportOutput(body);
  }

  loadPreferences(): Promise<UserPreferences | null> {
    return loadPreferences();
  }

  savePreference<K extends keyof UserPreferences>(key: K, value: UserPreferences[K]): void {
    savePreference(key, value);
  }
}
