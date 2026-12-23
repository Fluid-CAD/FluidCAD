/**
 * Programmatic API surface, published as `fluidcad/server/api`.
 *
 * This is the ONLY entry point downstream consumers (the private hub repo,
 * future tooling) are meant to import from. It re-exports the engine wrapper,
 * the SceneHost extension seam, the HTTP/WS plumbing, the read-only route
 * factories, the wire protocol types, and the old model packer + types
 * (`fluidcad publish`'s).
 *
 * Note: `fluidcad/server` (no `/api`) still resolves to the desktop server
 * BINARY (`./index.ts`), which boots Express + a WebSocket server at import
 * time — the editor extensions `fork()` that. THIS module, by contrast, has
 * NO side effects; import it freely from a library context.
 *
 * Anything a consumer needs that isn't exported here is a deliberate decision:
 * either add it to this surface on purpose, or reimplement it downstream. Keep
 * hub-specific concerns OUT of this file and out of the public repo.
 */

import type { Server } from 'http';
import type { WebSocketServer } from 'ws';
import { AgentCredentials } from './agent-credentials.ts';
import type { Preferences } from './preferences.ts';
import { FluidCadServer as HostedFluidCadServer } from './fluidcad-server/index.ts';
import { LocalSceneHost } from './host/local-scene-host.ts';
import type { SceneHost } from './host/scene-host.ts';
import { expressFactory } from './http/express.ts';
import * as health from './routes/health.ts';
import type { HealthInfo } from './routes/health.ts';
import * as hitTest from './routes/hit-test.ts';
import * as interfere from './routes/interfere.ts';
import * as preferences from './routes/preferences.ts';
import * as resolveSelection from './routes/resolve-selection.ts';
import * as scene from './routes/scene.ts';
import * as screenshot from './routes/screenshot.ts';
import * as validate from './routes/validate.ts';
import { createServerCore as createCore, type ServerCore as Core, type ServerCoreOptions } from './server-core.ts';
import { WebSocketConnections, type WebSocketConnectionsOptions } from './web-socket-connections.ts';

// --- Engine -----------------------------------------------------------------
/** The engine over the scene host given, or over the project directory when none is. */
export class FluidCadServer extends HostedFluidCadServer {
  constructor(host: SceneHost = new LocalSceneHost()) {
    super(host);
  }
}
export type {
  SceneRenderedData,
  SceneSummary,
  SceneSummaryInstance,
  SceneSummaryInstancePose,
  SceneSummaryInstancePoses,
  SceneSummaryMate,
  SceneSummaryMateOptions,
  SceneSummaryMateOutcome,
  SceneSummaryMateSide,
  SceneSummaryObject,
  SceneSummaryOccurrence,
  SceneSummaryRelation,
  SceneSummaryRelationMate,
  SceneSummaryShape,
  SceneSummarySolve,
  ShapeList,
  ShapeListEntry,
} from './fluidcad-server/index.ts';

// --- SceneHost extension point ---------------------------------------------
// Third parties (e.g. a hub runtime) implement `SceneHost` to feed scene code
// from somewhere other than the local filesystem.
export type { SceneHost };
export { LocalSceneHost };
export { BLOCKED_NODE_MODULES, getBlockedNodeModule } from './host/blocked-imports.ts';

// --- Server plumbing --------------------------------------------------------
/** The core as this surface has always had it: a screenshot is a Node `Buffer`. */
export type ServerCore = Omit<Core, 'requestScreenshot'> & {
  requestScreenshot(options: Record<string, unknown>): Promise<Buffer>;
};
/** The core over the WebSockets of the host's own HTTP server, with that `ws` server beside it. */
export function createServerCore(
  httpServer: Server,
  options: ServerCoreOptions & WebSocketConnectionsOptions = {},
): ServerCore & { wss: WebSocketServer } {
  const connections = new WebSocketConnections(httpServer, options);
  const core = createCore(connections, options);
  return {
    ...core,
    requestScreenshot: async (request) => Buffer.from(await core.requestScreenshot(request)),
    wss: connections.wss,
  };
}
export type { UIClient } from './server-core.ts';
export type { Connection } from './connections.ts';

// --- Read-only route factories ---------------------------------------------
// The subset a viewer-style server may safely mount. Mutating routers
// (params, timeline, sketch-edits, editor, render, lint, export, pack) are
// intentionally NOT exported — a read-only host should not be able to reach
// for them by accident.
// They make Express routers, to mount on the host's own Express app.
export const createHealthRouter = expressFactory((info: HealthInfo) => health.createHealthRouter({ pid: process.pid, ...info }));
export type { HealthInfo } from './routes/health.ts';
export const createSceneRouter = expressFactory(scene.createSceneRouter);
export type { CameraStateGetter } from './routes/scene.ts';
export const createHitTestRouter = expressFactory(hitTest.createHitTestRouter);
export const createResolveSelectionRouter = expressFactory(resolveSelection.createResolveSelectionRouter);
export const createValidateRouter = expressFactory(validate.createValidateRouter);
export { ValidateRequests } from './routes/validate.ts';
export const createInterfereRouter = expressFactory(interfere.createInterfereRouter);
export { InterfereRequests } from './routes/interfere.ts';
export const createScreenshotRouter = expressFactory(screenshot.createScreenshotRouter);
export { ScreenshotRequests } from './routes/screenshot-overlays.ts';
export type { ScreenshotOverlayOptions, ScreenshotSelectionResolver } from './routes/screenshot-overlays.ts';
/** With no key store given, a provider that goes takes its key with it from this machine's own. */
export const createPreferencesRouter = expressFactory((
  onSaved: (prefs: Preferences) => void = () => {},
  options: Partial<preferences.PreferencesRouterOptions> = {},
) => preferences.createPreferencesRouter(onSaved, { agentCredentials: options.agentCredentials ?? new AgentCredentials() }));

// --- Wire protocol (types only) --------------------------------------------
export type * from './ws-protocol.ts';

// --- Model package: packer + types -----------------------------------------
// The old model packer, kept only as `fluidcad publish`'s until `login` and
// `publish` are rewritten for the hub, which retires it (`fluidcad pack` now
// packs packages). Exposed here so a hub backend can pack uploads
// programmatically instead of shelling out.
// NOTE: there is no `unpackModel` here on purpose — unpacking is a hub concern
// and lives in the private repo.
export { packModel } from './model-package/pack.ts';
export type { PackInputs, PackResult } from './model-package/pack.ts';
// Renders a model once to capture its full param schema for the manifest
// (`fluidcad publish`); boots OC wasm, so it lives behind this side-effect-free
// surface rather than being called at import time.
export { captureParamDefinitions } from './model-package/capture-params.ts';
export type {
  ModelPackageManifest,
  ModelPackageCamera,
  ParamValue,
} from './model-package/types.ts';
// The length-unit vocabulary the manifest's `unit` / `fileUnits` use — the
// hub validates and displays against the same five codes the engine accepts.
export type { LengthUnit } from './project-config.ts';
export { LENGTH_UNITS } from './project-config.ts';
export {
  MANIFEST_FILENAME,
  BUNDLE_FILENAME,
  ASSETS_PREFIX,
  FILES_PREFIX,
} from './model-package/types.ts';
