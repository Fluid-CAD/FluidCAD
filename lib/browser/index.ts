/**
 * fluidcad/browser — the engine surface a browser viewer embeds in a Web
 * Worker. lib reaches Node only through `platform/default.js`: a bundler
 * replaces that module with `platform/browser.js`, or gives the Node modules
 * it imports inert stubs, unreached once an AssetProvider is installed.
 */
export { BrowserEngineHost, detectSceneKind, type ModuleEvaluator } from "./host.js";
export { VIEWER_PROTOCOL_VERSION } from "./types.js";
export { ParamKey } from "../param-key.js";
export type { BrowserRenderOptions, BrowserRenderResult, BrowserObjectBuildError, BrowserSceneKind, BrowserSerializedAssembly, BrowserSerializedDrawing, EngineInfo, GeneratedOutcome } from "./types.js";
export type { RenderDetail } from "../rendering/scene.js";
export { ENGINE_NAMESPACE_SPECIFIERS, installEngineNamespaces, engineShimModuleSource } from "./linking.js";
export { BLOCKED_NODE_MODULES, getBlockedNodeModule } from "./blocked-imports.js";
export { getMaterials, mergeMaterials, resolveMaterial, materialDensityGcm3, densityToGcm3 } from "../common/materials.js";
export type { Material, ProjectMaterial, ProjectMaterials, DensityUnit, MaterialSource } from "../common/materials.js";
