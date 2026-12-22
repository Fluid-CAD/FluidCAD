/**
 * `fluidcad/sdk` — what a custom feature is written with: the {@link Feature}
 * base class, whose `Feature.with()` declares the feature's values and its
 * named buckets, and `defineFeature` to turn the class into the builder a
 * model calls.
 *
 * ```js
 * import { Feature, defineFeature } from 'fluidcad/sdk';
 *
 * class Standoff extends Feature.with({
 *   face: { picker: 'face', surface: 'planar' },
 *   height: { type: 'length', default: 10, min: 0 },
 * }) {
 *   static id = 'standoff';
 *   buildTool() {
 *     const { height } = this.values;   // a number
 *     …
 *   }
 * }
 *
 * export const standoff = defineFeature(Standoff, {
 *   label: 'Standoff', group: 'create', operations: ['add', 'new'],
 *   call: ['face', { height: 'height' }],
 * });
 * ```
 *
 * Plain JavaScript is typed by inference alone: `this.values`, the call
 * shape's names and the builder's arguments. The metadata gives the feature
 * its toolbar button and dialog; the editor finds it by scanning the
 * module's exports.
 *
 * `registerBuilder` with the whole metadata (`{ feature: { class, kind,
 * params, call, … } }`) and `parseCall` to read the arguments by it build
 * the same feature from a plain `Feature` subclass.
 *
 * `definePart` turns a feature into an insertable part: its typed-in values
 * become the part's interface, passed by id (`insert(gearPart, { teeth: 18 })`),
 * and the frames its class declares (`Feature.with(params, { frames: { axis:
 * {} } })`, set in the build with `this.setFrames({ axis: plane })`) become
 * the part's connectors.
 *
 * ```js
 * // parts/gear.part.js
 * export const gearPart = definePart(Gear, { label: 'Gear', icon: '../features/icons/gear.png' });
 * ```
 *
 * `Generator` and `defineAssembly` make an insertable sub-assembly by code:
 * a generator class declares its values with `Generator.with({ … })`, lays
 * out its parts and joints in `layout(g)` (`g.part()`, `g.mate()`,
 * `g.relation()`), and builds each part in `static build(type, inputs,
 * ctx)`; the assembly takes its values by id (`insert(cabinet, { width: 900 })`).
 *
 * ```js
 * // assemblies/cabinet.assembly.js
 * export const cabinet = defineAssembly(Cabinet, { label: 'Cabinet' });
 * ```
 *
 * `defineProvider` and `defineOutput` work on the rendered model rather
 * than build it. A provider is a named question the engine answers about a
 * rendered scene (its parts and their sizes, its flat patterns), asked by
 * id from a workspace, the MCP `query` tool or `GET /api/query`; an output is
 * a kind of file the engine writes from a provider's answer, listed in the
 * Export dialog beside FluidCAD's own. A package exports them from the
 * modules of its `providers/` folder, and the engine loads those modules
 * whenever a project that can use the package is open, and registers what
 * they export under the package's name (`@acme/parts-summary:parts`): a
 * module never registers anything itself. A provider reads the model
 * through `context.model` ({@link ProviderModel}): whether it is a part file
 * or an assembly, its parts with their files, materials, properties and
 * solids, and an assembly's instances, sub-assemblies and mates, with
 * where the mates put the instances; the materials table through `context.materials`; and another provider's answer through
 * `context.query(id, args)`.
 *
 * ```js
 * // providers/parts-summary.provider.js
 * export const parts = defineProvider({ id: 'parts', compute: ({ model, unit }) => … });
 * export const partsTable = defineOutput({ id: 'parts-table', title: 'Parts table', formats: ['csv'], from: parts, write: … });
 * ```
 *
 * The geometry a tool is built from lives in `fluidcad/sdk/kernel`.
 */
// The engine's root entry first: it evaluates the kernel's modules in the
// one order their import cycles allow. Reaching scene-object.js through
// feature.js first would extend SceneObject before it exists.
export { registerBuilder } from "../index.js";
export type { RegisterBuilderOptions, SceneParserContext } from "../index.js";
export { Feature } from "./feature.js";
export type { FeatureBuckets, FeatureBuildContext, FeatureClass, FeatureWith, FeatureWithOptions } from "./feature.js";
export type { FeatureFrameSpec, FeatureFrameSpecs, NamedFrames } from "./feature-frames.js";
export type {
  FeatureBucketSpec, FeatureBucketSpecs, BucketAccessors, NamedBuckets, FeatureBucketBrand, BucketSpecsOf,
} from "./feature-buckets.js";
export { defineFeature } from "./define-feature.js";
export type { DefinableFeatureClass, DefineFeatureMeta } from "./define-feature.js";
export { definePart } from "./define-part.js";
export type { DefinablePartClass, DefinePartMeta, GeneratedPartDefinition, TypedInParams } from "./define-part.js";
export { Generator } from "./generator.js";
export type {
  GeneratorWith, GeneratorParams, GeneratorLayout, GeneratedInstance, GeneratedMateBuilder, GeneratedPartSpec, GeneratedPose,
} from "./generator.js";
export type { GeneratorBuildContext, GeneratorDetail, GeneratedFrameSpec, JsonValue, JsonVector } from "./generated-template.js";
export { defineAssembly } from "./define-assembly.js";
export type { DefinableGeneratorClass, DefineAssemblyMeta, GeneratedAssemblyDefinition, LayoutResult } from "./define-assembly.js";
export type { GeneratedSchema, GeneratedMeta, GeneratedKind, GeneratedAssetBase, GeneratedMarker } from "./generated-schema.js";
export type { FeatureParams, ValuesOf, ValueOf, FeatureCallShape, FeatureArgs } from "./feature-params.js";
export type { FeatureValue, FeatureValues, FeatureScalar, FeatureReferenceSummary } from "./feature-inputs.js";
export { parseCall } from "./meta.js";
export { SDK_VERSION } from "./version.js";
// A package's `providers/*.provider.js` modules define these and export
// them; the engine registers what they export (never `Providers` or
// `Outputs`, which stay the engine's).
export { defineProvider, ProviderArgsError } from "./provider.js";
export type { ProviderSpec, ProviderContext } from "./provider.js";
export type { ProviderModel, ProviderPart, ProviderInstance, ProviderOccurrence, ProviderMate, ProviderMateSide, ProviderSolution, ProviderPose, ProviderMateState } from "./provider-model.js";
export type { ProviderMaterial, ProviderMaterials } from "./provider-materials.js";
export { defineOutput, OutputRefusal } from "./output.js";
export type { OutputSpec, OutputContext, OutputFile, OutputWritten, OutputOptionSpec, LayerTableOptionSpec } from "./output.js";
export type {
  FeatureLayout, FeatureLayoutItem, FeatureLayoutRow, FeatureLayoutSection, FeatureLayoutTabs, FeatureLayoutTab,
  FeatureLayoutNote, FeatureLayoutImage, FeatureLayoutDivider, FeatureStaticItem, FeatureDialogWidth,
} from "./layout.js";
export type {
  FeatureMeta, FeatureGroup, FeatureKind, FeatureContext, FeatureGhostMode, ParamSpec, ScalarParamSpec, ScalarParamType,
  NumberParamSpec, BooleanParamSpec, SelectParamSpec, RadioParamSpec, ChoiceOption, TextParamSpec, PickerParamSpec, PickerKind, VisibleWhen, VisibleCase,
  OptionWhen, OptionCase, PickCondition, PickedSurface, ConditionalDefault,
  SketchPickerSpec, FacePickerSpec, EdgePickerSpec, AxisPickerSpec, PlanePickerSpec, SolidPickerSpec, FeaturePickerSpec,
  ConnectorPickerSpec, PointPickerSpec, AnchorPickerSpec, UnionPickerSpec,
} from "./meta.js";
export type { CallShape, CallShapeSlot, FeatureOperation } from "./call-shape.js";
export type { SelectOption } from "../param-registry.js";
export type { ISceneObject, ISelection } from "../core/interfaces.js";
