import { Scene } from "./rendering/scene.js";
import { AssemblyScene } from "./rendering/assembly-scene.js";
import { DrawingScene } from "./rendering/drawing-scene.js";
import { loadOC } from "./load.js";
import { FontRegistry } from "./io/font-registry.js";
import { createManager, getCurrentScene, getSceneManager } from "./scene-manager.js";
import { SceneObject, SourceLocation } from "./common/scene-object.js";
import { SelectSceneObject } from "./features/select.js";
import { Sketch } from "./features/2d/sketch.js";
import { Extrudable } from "./helpers/types.js";
import { StackFrames, type StackFrame } from "./common/stack-frames.js";
import { projectPathFromEnv } from "./common/project-env.js";
import { platform } from "./platform/index.js";
import { getActiveUnit, getUnitRegistry } from "./units/registry.js";
// After the kernel's own modules: the feature base extends SceneObject.
import { FeatureMetas, type FeatureMeta } from "./sdk/meta.js";

/**
 * The suffixes a FluidCAD script carries. A `*.params.js` file is one too —
 * not a model (it never renders as the scene), but a frame in it is a frame
 * the engine attributes, so a top-level `param()` can be told apart from one
 * misplaced in a part file (see `isParamsFile`). So is a `*.drawing.js`
 * file: its sheets and views are timeline rows, located by their frames like
 * any statement, though it is no model and nothing inserts it.
 */
const SCRIPT_SUFFIXES = ['.part.js', '.assembly.js', '.drawing.js', '.fluid.js', '.params.js'];

export function isFluidScriptFile(p: string): boolean {
  return SCRIPT_SUFFIXES.some(s => p.endsWith(s));
}

/** Whether `p` is a global-parameters module — the one legal home of a top-level `param()`. */
export function isParamsFile(p: string): boolean {
  return p.endsWith('.params.js');
}

export function captureSourceLocation(): SourceLocation | null {
  return locationOf(StackFrames.find(isScriptFrame));
}

/**
 * Where a thrown error came from in a fluid script: the first script frame
 * of its stack. A V8 stack opens with the error's own header (`Error:
 * <message>`), which is left out — a message that names a script location
 * (`bolt.instance(4) was skipped by the copy at flange.part.js:21`) reads
 * like a frame to the parser, but it is not where anything was thrown.
 * Stacks without the header (Firefox, Safari) parse as they are: the message
 * may still be found in one, as a part of a function's name or a path.
 */
export function extractErrorSourceLocation(error: unknown): SourceLocation | null {
  const stack = (error as { stack?: unknown } | null)?.stack;
  if (typeof stack !== 'string' || stack === '') {
    return null;
  }
  const message = (error as { message?: unknown }).message;
  const header = typeof message === 'string' && message !== '' ? stack.indexOf(message) : -1;
  if (header < 0) {
    return extractSourceLocation(stack);
  }
  const rest = stack.slice(header + (message as string).length);
  const hasHeader = /^\s+at /m.test(stack) || rest === '' || rest.startsWith('\n');
  return extractSourceLocation(hasHeader ? rest : stack);
}

/** The first frame of `stack` in a fluid script, its path read as `StackFrames.filePath` reads it. */
export function extractSourceLocation(stack: string): SourceLocation | null {
  return locationOf(StackFrames.findIn(stack, isScriptFrame));
}

function isScriptFrame(frame: StackFrame): boolean {
  return isFluidScriptFile(frame.filePath);
}

function locationOf(frame: StackFrame | null): SourceLocation | null {
  return frame && { filePath: frame.filePath, line: frame.line, column: frame.column };
}

export type SceneParserContext = {
  addSceneObject(obj: SceneObject): void;
  addSceneObjects(objs: SceneObject[]): void;
  getLastExtrudable(): Extrudable | null;
  /** The last statement of the scope being written that `test` accepts (see `Scene.getLastStatement`). */
  getLastStatement(test: (object: SceneObject) => boolean): SceneObject | null;
  getLastSelection(): SelectSceneObject | null;
  getLastSelections(): SelectSceneObject[] | null;
  startProgressiveContainer(obj: SceneObject): void;
  endProgressiveContainer(): void;
  getSceneObjects(): SceneObject[];
  getActiveSketch(): Sketch | null;
}

export type RegisterBuilderOptions = {
  /**
   * Allow the command at the top level of an *.assembly.js file (outside any
   * part() block). Almost every command is part-design only; `connector()`
   * opts in so its own part-scope check can raise a pointed error (declare
   * inside the part) instead of the generic part-design-only one, and
   * `copy()` so it can copy the assembly's own connectors under its own
   * rules there.
   */
  allowAssemblyTopLevel?: boolean;
  /**
   * The feature the builder makes, described for the editor: its toolbar
   * button, its dialog's values and the call the dialog writes. Checked
   * here, so a mistake fails where the module loads; the builder carries
   * it from then on (`getFeatureMeta`), and the editor finds it by
   * scanning the module's exports.
   */
  feature?: FeatureMeta;
  /** @internal The engine's own builders: their features may take the engine's own types (`draft`) and are never keyed by a package. */
  builtIn?: boolean;
};

export function registerBuilder<T extends Function>(
  builder: (context: SceneParserContext) => T,
  options: RegisterBuilderOptions = {},
): T {

  const meta = options.feature === undefined ? null : FeatureMetas.forBuilder(options);

  const fn: Function = function() {

    let scene = getCurrentScene();
    if (scene instanceof AssemblyScene && !scene.getActivePart() && !options.allowAssemblyTopLevel) {
      throw new Error("This command is part-design only and cannot be used at the top level of an *.assembly.js file.");
    }
    // A drawing draws parts, it does not make them: a part's own body runs
    // here when a view builds it, and nothing else does.
    if (scene instanceof DrawingScene && !scene.getActivePart()) {
      throw new Error("This command is part-design only and cannot be used in a *.drawing.js file — a drawing places sheet() and view() statements.");
    }
    const sourceLocation = captureSourceLocation();
    // Geometry has started for this file: a later unit() in it is an error.
    getUnitRegistry().markGeometry(sourceLocation?.filePath);

    // An object's source location is the statement that CREATED it. Builders
    // re-add pre-existing inputs (loft/sweep/extrude profiles) to register
    // stragglers, and that must not re-attribute them to the consuming call.
    // The unit follows the same first-registration rule.
    const stamp = (obj: SceneObject) => {
      if (sourceLocation && !obj.getSourceLocation()) {
        obj.setSourceLocation(sourceLocation);
      }
      if (!obj.hasUnit()) {
        obj.setUnit(getActiveUnit());
      }
    };

    const context: SceneParserContext = {
      addSceneObject(obj: SceneObject) {
        stamp(obj);
        scene.addSceneObject(obj);
      },
      addSceneObjects(objs: SceneObject[]) {
        for (const obj of objs) {
          stamp(obj);
          scene.addSceneObject(obj);
        }
      },
      getLastExtrudable() {
        return scene.getLastExtrudable();
      },
      getLastStatement(test) {
        return scene.getLastStatement(test);
      },
      getLastSelection() {
        return scene.getLastSelection();
      },
      getLastSelections() {
        return scene.getLastSelections();
      },
      startProgressiveContainer(obj: SceneObject) {
        stamp(obj);
        scene.startProgressiveContainer(obj);
      },
      endProgressiveContainer() {
        scene.endProgressiveContainer();
      },
      getSceneObjects() {
        return scene.getPartScopedSceneObjects();
      },
      getActiveSketch(): Sketch | null {
        return scene.getActiveSketch();
      }
    };

    const originalFn = builder(context) as ReturnType<typeof builder>;

    // A selection handed to this call as an operand is spoken for: it must
    // not double as the implicit last selection of a later bare call. A
    // feature's call may hand them over in a list or its object of options,
    // and one written inline in the arguments is internal to this call.
    SelectSceneObject.claimOperands(meta ? FeatureMetas.operands(arguments) : arguments, sourceLocation);

    return originalFn(...arguments);
  };

  if (meta) {
    FeatureMetas.attach(fn, meta);
  }

  return fn as ReturnType<typeof builder>;;
}

export { getFeatureMeta, listFeatureAssets, listFeatureExports, snapshotFeatureMeta } from './sdk/meta.js';
export type {
  FeatureMeta, ResolvedFeatureMeta, FeatureMetaSnapshot, FeatureExport, FeatureGroup, FeatureKind, FeatureContext,
  ParamSpec, ParamSpecSnapshot, ScalarParamSpec, ScalarParamType, PickerParamSpec, PickerKind, VisibleWhen,
  OptionWhen, OptionCase, PickCondition, PickedSurface, ConditionalDefault,
  UnionPickerSpec,
} from './sdk/meta.js';
export type {
  FeatureLayout, FeatureLayoutItem, FeatureLayoutRow, FeatureLayoutSection, FeatureLayoutTabs, FeatureLayoutTab,
  FeatureLayoutNote, FeatureLayoutImage, FeatureLayoutDivider, FeatureStaticItem, FeatureDialogWidth,
} from './sdk/layout.js';
export { FeatureCall, CallShapeMismatch } from './sdk/call-shape.js';
export { FeatureDocs } from './sdk/feature-docs.js';
export type { DocGap, DocGapReason } from './sdk/feature-docs.js';
export type { FeatureBucketSpec, FeatureBucketSpecs } from './sdk/feature-buckets.js';
export { GeneratedSchemas } from './sdk/generated-schema.js';
export type { GeneratedSchema, GeneratedKind, GeneratedAssetBase, GeneratedAssetModules, GeneratedMarker } from './sdk/generated-schema.js';
export { ModuleExports } from './common/module-exports.js';
export { FeatureKey } from './sdk/feature-key.js';
export { FeatureNamespaces } from './sdk/feature-namespaces.js';
export type { FeatureNamespaceSource } from './sdk/feature-namespaces.js';
export { SceneTypes } from './common/scene-types.js';
export type {
  CallShape, CallShapeSlot, CallArgument, CallChain, CallLayout, CallLayoutOptions, CallOperation, CallReader, ChainReading,
  FeatureOperation,
} from './sdk/call-shape.js';

export { createParamRegistry, getParamRegistry, setParamRegistry, pushParamScope, popParamScope, activeParamScope, coerceParamOverride } from './param-registry.js';
export type { ParamRegistry, ParamDefinition, MultiControlType, SelectOption, ParamVal, ParamScalar, ParamOverrides, ParamScope } from './param-registry.js';
export { ParamKey } from './param-key.js';
export type { ParamLabelResolution } from './param-key.js';
export { SessionParamOverrides } from './session-param-overrides.js';
export type { SessionParamOverride } from './session-param-overrides.js';
export { PartDefinition } from './features/part-definition.js';
export { PartRules } from './features/part-rules.js';
export { Assembly } from './features/assembly.js';
export { Drawing } from './features/drawing/drawing-definition.js';
export type { DrawingRender, DrawingRenderOptions, DrawingRow, DrawingSheetInfo } from './rendering/drawing-scene.js';
export type { DimensionKind, DimensionOrientation, DimensionProperties } from './features/drawing/dimension.js';
export type { CenterlineProperties } from './features/drawing/centerline.js';
export type { SectionViewProperties } from './features/drawing/section-view.js';
export type { DetailViewProperties } from './features/drawing/detail-view.js';
export type { AuxiliaryViewProperties } from './features/drawing/auxiliary-view.js';
export type { ViewBreakProperties, ViewCropProperties } from './features/drawing/view.js';
export type { NoteProperties } from './features/drawing/note.js';
export { AnnotationGhosts } from './features/drawing/annotation-ghosts.js';
export { DrawingPicks } from './features/drawing/drawing-picks.js';
export type { DrawingPick, DrawingPickPurpose, DrawingPickSource, DrawingPicksRequest, DrawingPicksResult, PickedFeature, PickedReference, ReferenceTier } from './features/drawing/drawing-picks.js';
export { DimensionInference } from './drafting/dimension-inference.js';
export type { InferenceAnchor, InferencePoint, InferredDimension, InferredOrientation, WantedDimension } from './drafting/dimension-inference.js';
export { ViewCache } from './features/drawing/view-cache.js';
export type { ViewCacheLimits, ViewCacheStats } from './features/drawing/view-cache.js';
export { DxfWriter, Sheets, SvgWriter } from './io/drawing/index.js';
export type { Sheet, SheetDrawing, SheetFormat, SheetSize, SheetView, ViewFrame, ViewScale, SvgSheetOptions, DxfSheetOptions, SheetWriteOptions } from './io/drawing/index.js';
export { setAssetProvider } from './io/file-import.js';
export type { AssetProvider, ImportMeta, ImportFileResult } from './io/file-import.js';
export { AssetRoots } from './io/asset-roots.js';
export type { AssetRoot, AssetRootSource, AssetFrom } from './io/asset-roots.js';
export type { StepFileUnits } from './oc/step-units.js';
export type { ImportReport, AssemblyExportOutcome, GeneratedRenderReport } from './scene-manager.js';
export type { RenderDetail, SceneOptions } from './rendering/scene.js';
export type {
  GeneratedBuildReport, GeneratedLayoutTiming, GeneratedTemplateTiming, GeneratedTemplateSource, GeneratedVariantTiming,
} from './rendering/generated-build-report.js';
export type { GeneratedCacheLimits, GeneratedCacheStats } from './rendering/generated-template-cache.js';
export { RenderChangeTracker } from './rendering/render-changes.js';
export type { SceneCompareOptions } from './rendering/scene-compare.js';
export type { RenderChanges, RenderChangeEntry, RenderChangeRemoval, RenderChangeBounds } from './rendering/render-changes.js';
export type {
  ResolveSelectionRequest, ResolveSelectionResult, ResolveSelectionErrorCode, ResolvedSelectionMatch, ResolvedSelectionScope,
  SelectionScopeInput,
} from './selection/resolve-selection.js';
export type {
  SynthesizedSelection, SynthesizedSelectionPart, SynthesizedProducer, SynthesizedForm,
} from './selection/synthesize-selection.js';
export type {
  FeatureSlotRequest, FeatureSlotPicks, FeatureSlotOptions, FeatureSlotPicker, FeatureSlotResult, FeatureSlotSynthesis,
  FeatureSlotPoint,
} from './selection/feature-slots.js';
export type { FeatureSourcesResult, FeatureSources, SourceSlot } from './selection/feature-sources.js';
export { Producers } from './selection/producers.js';
export type { StatementProduct } from './selection/producers.js';
export type { EntitySummary } from './oc/measure/entity-summary.js';
export type {
  ValidateSceneRequest, SceneValidationOutcome, SceneValidationReport, SceneValidationFinding, SceneValidationRefusalCode,
  ValidatedShape, SkippedShape,
} from './validation/scene-validator.js';
export type { ShapeFindingKind, ShapeFinding, ShapeValidation } from './oc/shape-validator.js';
export type {
  InterferenceRequest, InterferencePose, InterferenceBody, InterferencePair, InterferenceFailure,
  SceneInterferenceReport, SceneInterferenceRefusalCode, SceneInterferenceOutcome,
} from './validation/scene-interference.js';
export type { AssemblyExportPose, AssemblyExportPosesSource } from './io/assembly-export/index.js';
export type { ExportOptions, ExportResult, SolidExportOptions, DrawingExportOptions, FlatExportOptions } from './io/file-export.js';
export { FlatLayers, FlatLayerError } from './io/drawing/flat-layers.js';
export type { FlatLayerOverride, FlatLayerOverrides, FlatLayerRow, FlatLineKind, FlatLineType, LayerOverrides, LayerRow, LayerTable } from './io/drawing/flat-layers.js';
export { Aci } from './io/drawing/aci.js';
export type { FlatPatternView, FlatWallView, FlatBendView, FlatPoint } from './features/sheet-metal/flat-pattern-view.js';
export type { FlatFacePick, FlatFaceRef, FlatFaceRequest } from './features/sheet-metal/flat-face-request.js';
export type { FlatPatternsOptions } from './features/sheet-metal/flat-pattern-service.js';
export type { FlatPatternExportRequest, FlatPatternExportOutcome, OutputRunRequest, OutputRunOutcome } from './scene-manager.js';
export type { OutputFile, OutputScene, OutputSnapshot, OutputOptionSnapshot, LayerTableOptionSnapshot } from './sdk/output.js';
export { STANDARD_PLANES, isStandardPlane, standardPlaneView } from './math/plane.js';
export type { StandardPlane, StandardView } from './math/plane.js';
export type {
  AssemblySolution, AssemblyInstancePose, AssemblyMateState, AssemblyMateStatus, AssemblyRelationState,
  AssemblyRelationStatus,
} from './rendering/assembly-solution.js';
export { getSceneManager } from './scene-manager.js';
export { describeOcException } from './oc/errors.js';
export { KernelTraps } from './oc/kernel-traps.js';
export type { KernelTrapReport } from './oc/kernel-traps.js';
export type { LengthUnit } from './units/units.js';
export { LENGTH_UNITS, MM_PER_UNIT, parseLengthUnit, isLengthUnit, convertLength, unitFactor } from './units/units.js';
export { getUnitRegistry, createUnitRegistry, setUnitRegistry, getActiveUnit, withUnit } from './units/registry.js';
export { mmTol, mmTol2, mmTol3 } from './units/tolerance.js';
export { MESH_PRESETS, DEFAULT_MESH_QUALITY, DEFAULT_MESH_CONFIG, resolveLinearDeflection, resolveMeshConfigFor } from './oc/mesh.js';
export type { MeshQuality, MeshPreset, MeshConfig, MeshSettings } from './oc/mesh.js';

export interface FluidCADOptions {
  mesh?: {
    /** Display density preset; `standard` when omitted. */
    quality?: 'draft' | 'standard' | 'fine';
    /** Pin the linear deflection, in document units (the project unit). Marks the quality `custom`. */
    lineDeflection?: number;
    /** Pin the angular deflection, radians. Marks the quality `custom`. */
    angularDeflection?: number;
  };
  /**
   * Programmatic project-unit override (hosts and tests) — takes precedence
   * over the project's `fluidcad.json` "unit". Any name parseLengthUnit
   * accepts. Files without unit() run in this unit.
   */
  unit?: string;
}

export async function init(options?: FluidCADOptions) {
  await Promise.all([loadOC(), FontRegistry.init()]);
  const existing = getSceneManager();
  if (existing) {
    return existing;
  }
  // '' in the browser (BrowserEngineHost): project paths are meaningless
  // there anyway, since assets come from the AssetProvider.
  return createManager(projectPathFromEnv(platform.env), options);
}
