import fs from 'fs';
import http from 'http';
import path from 'path';
import express from 'express';
import { FluidCadServer, sceneFactFields, scenePreviewFields, sceneStopFields, sceneUnitFields } from './fluidcad-server/index.ts';
import { CompileErrors } from './fluidcad-server/compile-errors.ts';
import { LocalSceneHost } from './host/local-scene-host.ts';
import { AssemblyPreviews } from './assembly-preview/assembly-previews.ts';
import { createAssemblyPreviewRouter } from './routes/assembly-preview.ts';
import type { SceneRenderedData } from './fluidcad-server/index.ts';
import { Router } from './http/router.ts';
import { toExpress } from './http/express.ts';
import { createServerCore } from './server-core.ts';
import { WebSocketConnections } from './web-socket-connections.ts';
import { MeshesRoute } from './routes/meshes.ts';
import { createHostGuard, createHostGuardVerifyClient } from './host-guard.ts';
import { createParamsRouter } from './routes/params.ts';
import { createConfigurationsRouter, sceneRenderedBroadcaster } from './routes/configurations.ts';
import { createPropertyEditsRouter } from './routes/property-edits.ts';
import { createPropertiesRouter } from './routes/properties.ts';
import { createHitTestRouter } from './routes/hit-test.ts';
import { createMeasureRouter } from './routes/measure.ts';
import { createResolveSelectionRouter } from './routes/resolve-selection.ts';
import { createValidateRouter } from './routes/validate.ts';
import { createInterfereRouter } from './routes/interfere.ts';
import { createTimelineRouter } from './routes/timeline.ts';
import { createSketchEditsRouter } from './routes/sketch-edits.ts';
import { createApplyFeatureRouter } from './routes/apply-feature/index.ts';
import { createExportRouter } from './routes/export.ts';
import { createFlatPatternRouter } from './routes/flat-pattern.ts';
import { createQueryRouter } from './routes/query.ts';
import { createHtmlViewRouter } from './routes/html-view.ts';
import { HtmlViews } from './html-view/html-views.ts';
import { createPrintViewRouter } from './routes/print-view.ts';
import { PrintViews } from './html-view/print-views.ts';
import { createScreenshotRouter } from './routes/screenshot.ts';
import { createConfigurationScreenshot } from './routes/screenshot-configuration.ts';
import { createPreferencesRouter } from './routes/preferences.ts';
import { loadPreferences, updateAgentPreferences } from './preferences.ts';
import { createHealthRouter } from './routes/health.ts';
import { createSceneRouter } from './routes/scene.ts';
import { createEditorRouter, DirtyBufferState } from './routes/editor.ts';
import { createRenderRouter, UI_APPLY_WAIT_MS, type LiveRenderOptions, type RenderOutcome } from './routes/render.ts';
import { createLintRouter } from './routes/lint.ts';
import { createPackRouter } from './routes/pack.ts';
import { createPublishRouter } from './routes/publish.ts';
import { createPackagesRouter } from './routes/packages.ts';
import { createHubRouter } from './routes/hub.ts';
import { createHostActionsRouter } from './routes/host-actions.ts';
import { AgentCredentials } from './agent-credentials.ts';
import { HubAppLogin } from './hub/hub-app-login.ts';
import { HubConfig } from './hub/hub-config.ts';
import { HubCredentials } from './hub/hub-credentials.ts';
import { HubFileCache } from './hub/hub-file-cache.ts';
import { HubPublisher } from './hub/hub-publisher.ts';
import { HubReleases } from './hub/hub-releases.ts';
import { HubTransport } from './hub/hub-transport.ts';
import { PackageInstaller } from './packages/package-installer.ts';
import { PackageEditGuard } from './packages/package-edit-guard.ts';
import { PackageFileKinds } from './packages/package-file-kinds.ts';
import { PackageProviders } from './packages/package-providers.ts';
import { PackageData } from './packages/package-data.ts';
import { PackageDataWatcher } from './packages/package-data-watcher.ts';
import { PackagePins } from './packages/package-pins.ts';
import { PackageRoots } from './packages/package-roots.ts';
import { createShareRouter } from './routes/share.ts';
import { createPartCatalogRouter } from './routes/part-catalog.ts';
import { createScratchBuildRouter } from './routes/scratch-build.ts';
import { createModelBuildsRouter } from './routes/model-builds.ts';
import { createFeatureCatalogRouter } from './routes/feature-catalog.ts';
import { createWorkspaceCatalogRouter } from './routes/workspace-catalog.ts';
import { createPackageUiRouter } from './routes/package-ui.ts';
import { createPackageDataRouter } from './routes/package-data.ts';
import { FeatureCatalog } from './feature-catalog/catalog.ts';
import { createInstancePoseRouter } from './routes/instance-pose.ts';
import { createSectionRouter } from './routes/section.ts';
import { createAssemblyMateRouter } from './routes/assembly-mate.ts';
import { createAssemblyConnectorRouter } from './routes/assembly-connector.ts';
import { createAssemblyReplicateRouter } from './routes/assembly-replicate.ts';
import { createTextRouter } from './routes/text.ts';
import { createFeatureGhostRouter } from './routes/feature-ghost/index.ts';
import { createFilesRouter } from './routes/files.ts';
import { createFileKindsRouter } from './routes/file-kinds.ts';
import { createEngineTypesRouter } from './routes/engine-types.ts';
import { createProjectStateRouter, ProjectUiStateStore } from './routes/project-state.ts';
import { createAgentRoutes } from './routes/agent.ts';
import type { AgentRenderState } from './agent-host.ts';
import { broadcastProjectRecompute, createUnitRouter } from './routes/unit.ts';
import { createGlobalParamsRouter, type GlobalParamsRouterDeps } from './routes/global-params.ts';
import { GlobalParamCatalog } from './global-params/catalog.ts';
import { createProjectWatcher, type ProjectWatcher } from './files/project-watcher.ts';
import { RenderInputChanges } from './files/render-input-changes.ts';
import { ParamsDiskEdits } from './files/params-disk-edits.ts';
import { FeatureEditDispatcher } from './edit-dispatch.ts';
import { SceneCallees } from './scene-callees.ts';
import { HostRegistry } from './host-registry.ts';
import { attachEditorHostTransport, broadcastEditorCapabilities } from './editor-host-transport.ts';
import { normalizePath } from './normalize-path.ts';
import {
  PROJECT_CONFIG_FILENAME,
  readProjectConfig,
  describeEnginePinMismatch,
  describeProjectUnitProblem,
  describeProjectPackageProblem,
  describeProjectDependenciesProblem,
  type LengthUnit,
} from './project-config.ts';
import { serverPlatform } from './platform/index.ts';
import { PageWriteLedger } from './files/page-write-ledger.ts';
import { importFileProject, type CompileError, type ExportPosesSource, type SerializedAssembly, type ServerToUIMessage } from './ws-protocol.ts';
import { detectKind, isDocumentFile, isParamsFile } from './file-kind.ts';
import type { FluidScriptKind } from './file-kind.ts';
import { writeInstanceFile, deleteInstanceFile } from './instance-file.ts';
import { addInstance, removeInstance } from './global-registry.ts';
import { describeOcException, KernelTraps } from '../../lib/dist/index.js';
import { EngineHealth } from './engine-health.ts';
import { createEngineRouter } from './routes/engine.ts';
import { setMaxWorkers } from '../../lib/dist/oc/init.js';
import { projectPathFromEnv } from '../../lib/dist/common/project-env.js';
import { STANDARD_PLANES, isStandardPlane } from '../../lib/dist/math/plane.js';

// Load-bearing for every sourceLocation the engine reports: user modules run
// through vite's SSR wrapper, whose transform shifts raw stack lines (+3) and
// mangles columns unless Node applies the inline sourcemaps. Launchers pass
// --enable-source-maps, but this must not depend on how the process was
// forked — a launcher that forgets the flag silently mis-targets every
// call-site-addressed edit (breakpoints, apply-feature, dimensions).
process.setSourceMapsEnabled(true);

const PORT = parseInt(process.env.FLUIDCAD_SERVER_PORT || '3100', 10);
// Loopback only: the server has no authentication, so the network boundary
// is the security boundary (host-guard.ts). Set FLUIDCAD_SERVER_HOST to
// expose it deliberately, which also lifts the Host header check.
const HOST = process.env.FLUIDCAD_SERVER_HOST || '127.0.0.1';
const PROJECT_PATH = normalizePath(projectPathFromEnv((name) => process.env[name]));
const UI_DIST = path.resolve(import.meta.dirname, '../../ui/dist');

const PACKAGE_VERSION = serverPlatform.engineVersion;
const STARTED_AT = new Date().toISOString();
// Read once at startup: the pin describes the project, and a project doesn't
// change which engine it was authored against while its server is running.
const PROJECT_CONFIG = readProjectConfig(PROJECT_PATH);
// What an error replay reports as the scene's unit when no render of that
// file has succeeded yet: the project unit, which is what a file without its
// own `unit()` statement resolves to anyway. Read live, not from the startup
// snapshot: the unit chip can rewrite fluidcad.json while the server runs.
const projectUnitNow = (): LengthUnit => readProjectConfig(PROJECT_PATH).unit ?? 'mm';


// ---------------------------------------------------------------------------
// Editor hosts — IPC and the in-page Monaco host
// ---------------------------------------------------------------------------

/** Returns true when a host process received the message (IPC connected). */
function sendToExtension(msg: any): boolean {
  if (process.send) {
    process.send(msg);
    return true;
  }
  return false;
}

/**
 * Host-directed messages go through here, not `sendToExtension`: the in-page
 * editor is a host too, and the routers must not care which one is listening.
 * Lifecycle messages (`ready`, `scene-rendered`, `export-complete`, …) keep
 * using `sendToExtension` directly — the page already gets those over the UI
 * socket, and duplicating them would be a second render, not a second reader.
 */
const hosts = new HostRegistry(sendToExtension);

// ---------------------------------------------------------------------------
// Express app
// ---------------------------------------------------------------------------

const fluidCadServer = new FluidCadServer(new LocalSceneHost());

// Installed packages are read-only (K8): no host message edits one of their
// files. A refused send throws, and the error handler below answers the
// route's request with the sentence.
const packageEdits = new PackageEditGuard(
  () => PROJECT_PATH || null,
  () => fluidCadServer.getCurrentFileName() || null,
  () => fluidCadServer.getGeneratedRows(),
);
const sendToHost = packageEdits.guardSend((msg: any): boolean => hosts.send(msg));
const dirtyBufferState = new DirtyBufferState();

const app = express();
app.use(createHostGuard(HOST));
app.use(express.json({ limit: '50mb' }));

// ---------------------------------------------------------------------------
// HTTP + WebSocket server (set up early so routes can reference its helpers)
// ---------------------------------------------------------------------------

const httpServer = http.createServer(app);
// Pages that keep a mesh cache are sent `meshRef`s for meshes they hold;
// `POST /api/meshes` (mounted below) answers the ones they no longer do.
const core = createServerCore(
  new WebSocketConnections(httpServer, { verifyClient: createHostGuardVerifyClient(HOST) }),
  { meshRefs: true },
);

/**
 * Every message for the pages goes out through here: the assembly preview
 * hears it first, so a scene that is not its own ends the preview showing
 * — announced before that scene (`AssemblyPreviews.noteBroadcast`).
 * Answers the message's size in bytes.
 */
function broadcastToUI(msg: ServerToUIMessage): number {
  assemblyPreviews?.noteBroadcast(msg);
  return core.broadcastToUI(msg);
}
/** Set once its dependencies exist (below); nothing broadcasts before then. */
let assemblyPreviews: AssemblyPreviews | null = null;
const requestScreenshot = core.requestScreenshot;
const getLastCameraState = core.getLastCameraState;

// The project's custom features: the `*.feature.js` modules' builders. The
// toolbar lists them, and every transform and synthesis probe follows a
// file's imports through it, so their calls bind, repeat and move like the
// built-ins'.
const featureCatalog = new FeatureCatalog({
  projectPath: PROJECT_PATH,
  scan: (absPath) => fluidCadServer.scanFeaturesInFile(absPath),
  hasLiveBuffer: (absPath) => fluidCadServer.hasLiveBuffer(absPath),
});

// What the code-writing layer binds a statement as: the catalog's callees
// read over the rendered scene, so a wire input names any statement the last
// render holds a curve of. The dispatcher's dry run, the apply-feature
// previews and the editor's round trip share it.
const sceneCallees = new SceneCallees(featureCatalog, fluidCadServer);

// Whether the engine can still be trusted: a trap of the OpenCascade kernel
// (most likely a custom feature's raw OpenCascade code) may have corrupted
// its heap. Every page hears of it and is offered the restart this host
// supports; a trapped row whose feature reaches raw OpenCascade says so.
const engineHealth = new EngineHealth({
  broadcast: (msg) => broadcastToUI(msg),
  feature: (type) => featureCatalog.disclosure(type),
});
engineHealth.watch(KernelTraps);

// ---------------------------------------------------------------------------
// Global parameters — the `*.params.js` catalog every consumer reads
// ---------------------------------------------------------------------------

const globalParamCatalog = new GlobalParamCatalog({
  projectPath: PROJECT_PATH,
  readBuffer: (absPath) => fluidCadServer.getLiveBuffer(absPath),
  projectUnit: projectUnitNow,
});

// Every router that writes source dispatches through this one instance: the
// ack that settles a dispatch arrives at /code/apply-feature, so a router with
// its own registry would never hear about its own edits. It applies edits in
// memory (an assembly preview) with the callees and globals the apply-feature
// router's `/code/apply-feature` applies them with.
const editDispatcher = new FeatureEditDispatcher(fluidCadServer, sendToHost, {
  callees: sceneCallees, packages: packageEdits, globals: globalParamCatalog,
});

// The assembly dialogs' live preview (G4): the file on screen rendered with
// a dialog's edit applied in memory. Its renders take versions from the
// counter every render shares; `/end` renders the saved code as a live
// update does.
const previews = new AssemblyPreviews({
  engine: fluidCadServer,
  edits: editDispatcher,
  projectPath: PROJECT_PATH,
  broadcast: (msg) => core.broadcastToUI(msg),
  versions: { next: () => ++renderVersion, isLatest: (version) => version === renderVersion },
  renderSaved: (file, code) => runLiveRender(file, code),
});
assemblyPreviews = previews;

/**
 * Push the catalog to every page. Bursts coalesce: a push already in flight
 * is followed by exactly one more, which reads whatever the catalog holds by
 * then.
 */
let globalParamsPush: Promise<void> | null = null;
let globalParamsPushAgain = false;
function broadcastGlobalParams(): Promise<void> {
  if (globalParamsPush) {
    globalParamsPushAgain = true;
    return globalParamsPush;
  }
  globalParamsPush = (async () => {
    do {
      globalParamsPushAgain = false;
      try {
        const snapshot = await globalParamCatalog.snapshot();
        broadcastToUI({ type: 'global-params', ...snapshot });
      } catch (err: any) {
        console.warn(`FluidCAD: could not list the global parameters: ${err?.message ?? err}`);
      }
    } while (globalParamsPushAgain);
  })().finally(() => {
    globalParamsPush = null;
  });
  return globalParamsPush;
}

/** A params file's text changed somewhere — in a buffer, on disk, through a route. */
function noteParamsFileChange(absPath: string): Promise<void> {
  if (!globalParamCatalog.noteFileChange(absPath)) {
    return Promise.resolve();
  }
  return broadcastGlobalParams();
}

/**
 * What the global-parameter routes write with: `/global-params/set` and
 * the `/params/add|update|remove` routes on a `*.params.js` file share it.
 */
const globalParamsDeps: GlobalParamsRouterDeps = {
  catalog: globalParamCatalog,
  dispatcher: editDispatcher,
  projectPath: PROJECT_PATH,
  // An announced host applies the edit to its buffer; an IPC channel alone
  // (`fluidcad serve`) is not an editor, so the route writes the disk then.
  hasEditorHost: () => hosts.effectiveCapabilities() !== null,
  readFile: async (absPath) => fluidCadServer.getLiveBuffer(absPath)
    ?? fs.promises.readFile(absPath, 'utf8').catch((): null => null),
  writeFile: async (absPath, code) => {
    // Recorded as a page write so the CLI watcher's echo of this save is not
    // replayed as a second live-update.
    pageWrites.record(absPath, code);
    await fs.promises.writeFile(absPath, code, 'utf8');
  },
  runLiveRender: (fileName, code, options) => runLiveRender(fileName, code, options),
  onChanged: noteParamsFileChange,
};

// Every router of `/api/`, in the order they are asked.
const api = new Router();
api.use(createHealthRouter({
  version: PACKAGE_VERSION,
  projectPath: PROJECT_PATH,
  startedAt: STARTED_AT,
  enginePin: PROJECT_CONFIG.engine,
  unit: PROJECT_CONFIG.unit,
  readUnit: projectUnitNow,
  pid: process.pid,
}));
api.use(createPropertiesRouter(fluidCadServer));
api.use(createParamsRouter(fluidCadServer, sendToHost, broadcastToUI, editDispatcher, core.awaitLatestSceneApplied, PROJECT_PATH, globalParamsDeps));
api.use(createConfigurationsRouter(fluidCadServer, sendToHost, broadcastToUI, editDispatcher));
api.use(createPropertyEditsRouter(fluidCadServer, editDispatcher, PROJECT_PATH));
api.use(createHitTestRouter(fluidCadServer));
api.use(createMeasureRouter(fluidCadServer));
api.use(createResolveSelectionRouter(fluidCadServer, featureCatalog));
api.use(createValidateRouter(fluidCadServer));
api.use(createInterfereRouter(fluidCadServer));
api.use(createTimelineRouter(fluidCadServer, sendToHost, broadcastToUI, {
  dispatcher: editDispatcher, projectPath: PROJECT_PATH, callees: featureCatalog, renderVersion: () => renderVersion,
}));
api.use(createSketchEditsRouter(fluidCadServer, sendToHost, PROJECT_PATH, editDispatcher, globalParamCatalog));
api.use(createApplyFeatureRouter(fluidCadServer, sendToHost, {
  dispatcher: editDispatcher, callees: sceneCallees, catalog: featureCatalog, globals: globalParamCatalog,
}));
api.use(createExportRouter(fluidCadServer, PROJECT_PATH));
api.use(createFlatPatternRouter(fluidCadServer, PROJECT_PATH));
api.use(createQueryRouter(fluidCadServer));
api.use(createShareRouter(fluidCadServer, PROJECT_PATH, PACKAGE_VERSION));
api.use(createScreenshotRouter(
  requestScreenshot,
  request => fluidCadServer.resolveSelection(request),
  () => fluidCadServer.getSceneTargetIds(),
  id => fluidCadServer.getSceneSummary()?.objects.find(o => o.id === id) ?? null,
  createConfigurationScreenshot(
    fluidCadServer,
    sceneRenderedBroadcaster(sendToHost, broadcastToUI),
    () => core.awaitLatestSceneApplied(UI_APPLY_WAIT_MS),
  ),
));
api.use(createPreferencesRouter((prefs) => setMaxWorkers(prefs.maxWorkers), { agentCredentials: new AgentCredentials() }));
api.use(createSceneRouter(fluidCadServer, getLastCameraState, async () =>
  (await globalParamCatalog.list()).map(({ name, label, value, relPath }) => ({ name, label, value, file: relPath }))));
api.use(createEditorRouter(dirtyBufferState, editDispatcher));
api.use(createRenderRouter((fileName, code, options) => runLiveRender(fileName, code, options), core.awaitLatestSceneApplied));
api.use(createLintRouter({ projectUnit: projectUnitNow, globals: () => globalParamCatalog.list() }));
api.use(createTextRouter(fluidCadServer));
api.use(createFeatureGhostRouter(fluidCadServer, { catalog: featureCatalog, globals: globalParamCatalog }));
api.use(createFilesRouter({
  projectPath: PROJECT_PATH,
  openFile: (absPath) => processFile(absPath),
  closeFile: (absPath) => closeFile(absPath),
  currentFile: () => currentFile,
  onWrite: (absPath, content) => pageWrites.record(absPath, content),
}));
// The packages' kinds of document are brought up to date before the page
// reads the kinds: a pin another process wrote, or a package installed into
// the library, is seen then.
api.use(createFileKindsRouter({
  sync: () => projectPackagesChanged(),
  refused: () => PackageFileKinds.refused(),
}));
api.use(createEngineTypesRouter(PACKAGE_VERSION));
api.use(createEngineRouter(engineHealth, {
  exit: (code) => {
    cleanupDiscovery();
    process.exit(code);
  },
}));
api.use(createProjectStateRouter(PROJECT_PATH));
api.use(createUnitRouter({
  projectPath: PROJECT_PATH,
  fluidCadServer,
  sendToExtension: sendToHost,
  broadcastToUI,
}));
api.use(createPackRouter(fluidCadServer, PROJECT_PATH, PACKAGE_VERSION));
const hubTransport = new HubTransport({ version: PACKAGE_VERSION, client: 'app' });
const hubCredentials = HubCredentials.store();
api.use(createPublishRouter({
  projectPath: PROJECT_PATH,
  engine: fluidCadServer,
  publisher: (config, pack) => new HubPublisher({
    config,
    credential: hubCredentials.read(config.origin),
    version: PACKAGE_VERSION,
    transport: hubTransport,
    pack,
  }),
}));
api.use(createPackagesRouter({
  projectPath: PROJECT_PATH,
  releases: new HubReleases({ engineVersion: PACKAGE_VERSION, transport: hubTransport }),
  // A package installed, copied or removed: the packages' kinds of document,
  // providers and outputs follow.
  onChanged: () => projectPackagesChanged(),
}));
api.use(createHubRouter({
  projectPath: PROJECT_PATH,
  engineVersion: PACKAGE_VERSION,
  transport: hubTransport,
  credentials: hubCredentials,
  cache: new HubFileCache(),
  login: new HubAppLogin({ config: () => HubConfig.resolve(), version: PACKAGE_VERSION }),
  // An agent installed or pinned a package (`POST /api/hub/install`). The
  // page didn't do it, so it is told what it tells itself after its own
  // install: the toolbar's catalog, the Packages dialog and the editors'
  // package types follow. A pin written to fluidcad.json reaches the
  // watcher as well; this also covers an install that left the pin alone
  // (a missing package downloaded) and a project the watcher doesn't cover.
  onInstalled: () => {
    if (!PROJECT_PATH) {
      return;
    }
    const config = `${normalizePath(PROJECT_PATH)}/${PROJECT_CONFIG_FILENAME}`;
    featureCatalog.noteFileChange(config);
    fluidCadServer.refreshEditorTypes();
    projectPackagesChanged();
    broadcastToUI({ type: 'features-changed', absPath: config });
  },
}));
api.use(createHostActionsRouter({ send: sendToHost, hasHost: () => hosts.effectiveCapabilities() !== null }));
api.use(createPartCatalogRouter(fluidCadServer, PROJECT_PATH, editDispatcher));
api.use(createScratchBuildRouter(fluidCadServer, PROJECT_PATH));
// The workspaces' off-screen builds: no model text, a store of their own, behind the user's renders.
api.use(createModelBuildsRouter(fluidCadServer, PROJECT_PATH));
api.use(createFeatureCatalogRouter(featureCatalog, PROJECT_PATH));
api.use(createWorkspaceCatalogRouter(PROJECT_PATH));
api.use(createGlobalParamsRouter(globalParamsDeps));
api.use(createInstancePoseRouter(fluidCadServer, editDispatcher, PROJECT_PATH));
api.use(createSectionRouter(fluidCadServer, editDispatcher));
api.use(createAssemblyMateRouter(fluidCadServer, editDispatcher, featureCatalog));
api.use(createAssemblyReplicateRouter(fluidCadServer, editDispatcher));
api.use(createAssemblyConnectorRouter(fluidCadServer, editDispatcher));
api.use(createAssemblyPreviewRouter(previews));
// The in-app agent (agent/), loaded on its first request. On the app itself:
// it streams its events, so its routes are Express's own.
app.use('/api', createAgentRoutes({
  projectPath: PROJECT_PATH,
  port: PORT,
  version: PACKAGE_VERSION,
  startedAt: STARTED_AT,
  currentFile: () => fluidCadServer.getCurrentFileName() || null,
  renderState: agentRenderState,
  unit: projectUnitNow,
  loadPreferences,
  updateAgentPreferences,
  // The Hub panel's choice for this project first, as its Install dropdown starts.
  installTarget: async () => {
    const target = ProjectUiStateStore.read(PROJECT_PATH).hubInstallTarget ?? (await loadPreferences()).packageInstallTarget;
    return PackageRoots.targetFor(target, PROJECT_PATH);
  },
  modelParams: () => fluidCadServer.getParamDefinitions(),
}));
// HTML views (docs/workspace-panels-plan.md, 2.9): pages shown in the page's
// Page workspace beside the model, by an agent or from a project .html file,
// each served isolated under /api/html-view/<id>/. Held in memory: a
// restart forgets them.
api.use(createHtmlViewRouter({
  projectPath: PROJECT_PATH,
  views: new HtmlViews(),
  broadcast: (msg) => broadcastToUI(msg),
  pages: () => [...core.uiClients].filter(client => client.connection.isOpen).length,
}));
// Print views (docs/workspace-improvements-plan.md, 3.3.1): a document a
// workspace hands over to print, served alone so it prints alone, running
// only the print script the server puts in it. Held in memory, briefly.
api.use(createPrintViewRouter({ views: new PrintViews() }));
// The pages of package workspaces (docs/workspace-panels-plan.md, 2.11): a
// package's ui/ folder, served isolated under /api/package-ui/ as an HTML
// view is.
api.use(createPackageUiRouter(PROJECT_PATH));
// The files packages keep of their own (docs/workspace-improvements-plan.md,
// 3.1): `<project>/data/@scope/name/` and `~/.fluidcad/data/@scope/name/`.
api.use(createPackageDataRouter({
  projectPath: PROJECT_PATH,
  // The first write may have made the folder the watcher could not see.
  onWrite: () => {
    void packageDataWatcher.noteWrite();
  },
}));
api.use(MeshesRoute.router(core.meshes));
api.use(PackageEditGuard.errorHandler());
app.use('/api', toExpress(api));

/** How the open model's last render went, as the agent is told each turn (§7.2). */
function agentRenderState(): AgentRenderState {
  const compileError = fluidCadServer.getCompileError();
  if (compileError) {
    return { state: 'compile-error', message: compileError.message };
  }
  const summary = fluidCadServer.getSceneSummary();
  if (!summary) {
    return { state: 'none' };
  }
  const failed = summary.objects.find((o) => o.hasError);
  return failed ? { state: 'build-error', message: failed.errorMessage || 'A feature failed to build.' } : { state: 'rendered' };
}

// Static files — serve UI build, with SPA fallback. index.html goes through
// sendIndexHtml so the saved theme is on <html> before the first paint — the
// UI's async /api/preferences fetch lands after render and would flash the
// built-in dark default.
async function sendIndexHtml(res: express.Response): Promise<void> {
  res.setHeader('Cache-Control', 'no-cache');
  try {
    const html = await fs.promises.readFile(path.join(UI_DIST, 'index.html'), 'utf8');
    const theme = (await loadPreferences()).theme.replace(/[^\w-]/g, '') || 'fluidcad-dark';
    res.type('html').send(html.replace('data-theme="fluidcad-dark"', `data-theme="${theme}"`));
  } catch {
    res.sendFile(path.join(UI_DIST, 'index.html'));
  }
}
app.get(['/', '/index.html'], (_req, res) => {
  void sendIndexHtml(res);
});
app.use(express.static(UI_DIST, {
  index: false,
  setHeaders(res, filePath) {
    if (path.extname(filePath) === '.html') {
      res.setHeader('Cache-Control', 'no-cache');
    }
  },
}));
app.get('*splat', (_req, res) => {
  void sendIndexHtml(res);
});

// ---------------------------------------------------------------------------
// IPC message handling — extension host → server
// ---------------------------------------------------------------------------

let currentFile: string | null = null;
let renderVersion = 0;
let projectWatcher: ProjectWatcher | null = null;

// A file the open model is built from changed on disk — an imported
// `*.feature.js` or helper saved in any editor, `fluidcad.json`, a part file
// an assembly inserts: render the model again, from the same buffer. The
// model file's own edits keep their host's path (see RenderInputChanges).
const renderInputChanges = new RenderInputChanges({
  isRenderBehind: (absPath) => fluidCadServer.isRenderBehind(absPath),
  rerender: async () => {
    const fileName = currentFile;
    if (fileName === null) {
      return;
    }
    const code = fluidCadServer.getLiveBuffer(fileName)
      ?? await fs.promises.readFile(fileName, 'utf8').catch((): null => null);
    if (code !== null) {
      await runLiveRender(fileName, code);
    }
  },
});
/**
 * What the in-page host last put on disk, so the `fluidcad serve` disk
 * watcher's echo of that same save is recognised. The host has already
 * rendered its own edit with the right `keepCurrent` — replaying the echo as
 * a plain live-update would switch the viewport to whichever file it saved
 * (a PART the assembly's mate dialog just wrote a connector into).
 */
const pageWrites = new PageWriteLedger();

/**
 * The project's packages' kinds of document into the file kinds registry
 * (`PackageFileKinds`): at start, and wherever the pins or the installed
 * packages may have changed while the server runs.
 */
function syncPackageFileKinds(): void {
  try {
    PackageFileKinds.sync(PROJECT_PATH || null);
  } catch (err) {
    // Never out of a route or the watcher: the kinds stay as they were.
    console.warn('FluidCAD: the packages\' document kinds could not be brought up to date:', err);
  }
}

/**
 * The project's packages may have changed (its pins written, a package
 * installed, copied or removed, the page about to read the kinds): their
 * kinds of document follow at once, their providers and outputs as soon as
 * the engine has evaluated them (`syncPackageProviders`).
 */
function projectPackagesChanged(): void {
  syncPackageFileKinds();
  void syncPackageProviders();
  syncPackageData();
}

/**
 * A change in a package's own folders (`PackageData`), in the project or in
 * the FluidCAD folder, told to the page, which tells the package's
 * workspaces. Only the folders of the packages whose workspaces the page may
 * open, and that declare the permission `files`, are watched.
 */
const packageDataWatcher = new PackageDataWatcher({
  project: PROJECT_PATH || null,
  onChange: (change) => {
    broadcastToUI({ type: 'package-data-changed', ...change });
  },
});

/** Watch the folders of the packages in use now: at start, and wherever the packages may have changed. Never throws. */
function syncPackageData(): void {
  try {
    void packageDataWatcher.watch(PackageData.packagesInUse(PROJECT_PATH || null));
  } catch (err) {
    console.warn('FluidCAD: the packages\' data folders could not be watched:', err);
  }
}

/**
 * The project's packages' providers and outputs into the engine's
 * registries (`PackageProviders`, workspace-panels WP 5.7a): after the
 * engine starts, and wherever the packages, or the project's own
 * provider modules, may have changed. When anything changed, the page
 * reads the workspace catalog again (a package whose module did not load has
 * its workspaces closed) and the current model renders again, for the facts
 * its scene tells (`SceneFacts`), which name the providers'. Never throws.
 */
async function syncPackageProviders(): Promise<void> {
  let changed = false;
  try {
    changed = await PackageProviders.sync(PROJECT_PATH || null, fluidCadServer);
  } catch (err) {
    console.warn('FluidCAD: the packages\' providers could not be brought up to date:', err);
  }
  if (!changed || !PROJECT_PATH) {
    return;
  }
  broadcastToUI({ type: 'features-changed', absPath: `${normalizePath(PROJECT_PATH)}/${PROJECT_CONFIG_FILENAME}` });
  try {
    const data = await fluidCadServer.recomputeCurrentFile();
    if (data) {
      broadcastProjectRecompute({ sendToExtension: sendToHost, broadcastToUI }, data);
    }
  } catch (err) {
    console.warn('FluidCAD: the model could not render again after the packages\' providers changed:', err);
  }
}
// A params file edited on disk under a buffer the server still holds for it.
const paramsDiskEdits = new ParamsDiskEdits({
  getBuffer: (absPath) => fluidCadServer.getLiveBuffer(absPath),
  readFile: (absPath) => fs.promises.readFile(absPath, 'utf8').catch((): null => null),
  isPageWrite: (absPath, code) => pageWrites.isEcho(absPath, code),
  render: (absPath, code) => runLiveRender(absPath, code, { keepCurrent: true }),
});
const lastSceneByFile = new Map<string, {
  result: any[];
  rollbackStop: number;
  rollbackScopePartId?: string;
  breakpointHit?: boolean;
  timeline?: SceneRenderedData['timeline'];
  sceneKind: FluidScriptKind;
  unit: LengthUnit;
  declaredUnit: LengthUnit | null;
  assembly?: SerializedAssembly;
  /** The render's facts, replayed with a compile error: the scene on screen is still this one. */
  facts?: string[];
}>();

attachEditorHostTransport({ core, hosts, dispatcher: editDispatcher, dirtyBufferState, replay: (send) => engineHealth.replay(send) });

/**
 * Broadcast a completed render. `fitView` rides along to the pages only —
 * see `UISceneRenderedMessage.fitView`; the editor hosts never move a camera.
 */
function emitSuccess(version: number, data: SceneRenderedData, { fitView = false }: { fitView?: boolean } = {}) {
  const { absPath, sceneKind, unit, declaredUnit, result, breakpointHit, assembly, properties, objectWarnings } = data;
  // A rollback re-emitting an assembly preview's scene: the pages see it as
  // the preview's; the editor hosts, whose code it isn't, never do, and an
  // error replay keeps showing the file's own last scene.
  const preview = data.preview !== undefined;
  if (!preview) {
    lastSceneByFile.set(absPath, { result, ...sceneStopFields(data), sceneKind, unit, declaredUnit, assembly, ...sceneFactFields(data) });
    fluidCadServer.setCompileError(null);
  }
  // A global registers with the render's registry like any param, but it is
  // the Parameters panel's row, not the History column's: the page gets it
  // through `global-params`, and the registry's runtime value only
  // cross-checks the catalog's static scan.
  const params = data.params?.filter((p) => p.kind !== 'global');
  const globals = data.params?.filter((p) => p.kind === 'global') ?? [];
  if (globals.length > 0) {
    globalParamCatalog.noteRendered(globals);
  }
  if (!preview) {
    sendToExtension({
      type: 'scene-rendered',
      absPath,
      sceneKind,
      ...sceneUnitFields(data),
      result,
      ...sceneStopFields(data),
      ...(assembly ? { assembly } : {}),
    });
  }
  broadcastToUI({
    type: 'scene-rendered',
    result,
    absPath,
    sceneKind,
    ...sceneUnitFields(data),
    ...sceneStopFields(data),
    breakpointHit,
    params,
    properties,
    objectWarnings,
    ...(data.configurations ? { configurations: data.configurations } : {}),
    ...(assembly ? { assembly } : {}),
    ...sceneFactFields(data),
    ...(fitView ? { fitView: true } : {}),
    ...scenePreviewFields(data),
  });
  broadcastToUI({ type: 'render-version', version, state: 'end', absPath });
}

function buildCompileError(filePath: string, err: any): CompileError {
  // A render that refused a package import says which, structured: the
  // missing-package banner offers to install it by name and version.
  return CompileErrors.describe(filePath, err, fluidCadServer.getPackageProblems());
}

function emitCompileError(version: number, filePath: string, err: any): CompileError {
  const compileError = buildCompileError(filePath, err);
  const key = compileError.filePath ?? normalizePath(filePath).replace('virtual:live-render:', '');
  const prev = lastSceneByFile.get(key);
  const result = prev?.result ?? [];
  const stop = sceneStopFields({ ...prev, rollbackStop: prev?.rollbackStop ?? -1 });
  const sceneKind = prev?.sceneKind ?? detectKind(key) ?? 'part';
  // The replayed scene is the last good one, so it keeps that render's
  // unit; the project unit is not the scene's and is read live.
  const units = {
    unit: prev?.unit ?? projectUnitNow(),
    declaredUnit: prev?.declaredUnit ?? null,
    projectUnit: projectUnitNow(),
  };
  const assembly = prev?.assembly;
  fluidCadServer.setCompileError(compileError);
  sendToExtension({
    type: 'scene-rendered',
    absPath: key,
    sceneKind,
    ...units,
    result,
    ...stop,
    compileError,
    ...(assembly ? { assembly } : {}),
  });
  broadcastToUI({
    type: 'scene-rendered',
    result,
    absPath: key,
    sceneKind,
    ...units,
    ...stop,
    compileError,
    ...(assembly ? { assembly } : {}),
    // The last good scene's facts with its rows; none with no rows to show.
    ...sceneFactFields(prev ?? { facts: [] }),
  });
  broadcastToUI({ type: 'render-version', version, state: 'error', absPath: key });
  return compileError;
}

/**
 * Report a render that could not even be attempted, because the project has
 * no engine — no `init.js`, so nothing to build the model with.
 *
 * Emitted as a compile error on purpose: the UI already hides its loading
 * overlay, shows the banner, and marks the file for one of those. Returning
 * quietly (which every render path used to do) left the page on "Loading
 * model…" forever with nothing to act on.
 *
 * @returns true when it spoke — i.e. there was no engine.
 */
function emitMissingEngine(version: number, filePath: string): boolean {
  const reason = fluidCadServer.describeMissingEngine();
  if (!reason) {
    return false;
  }
  const key = normalizePath(filePath).replace('virtual:live-render:', '');
  const compileError: CompileError = { message: reason, filePath: key };
  const prev = lastSceneByFile.get(key);
  const sceneKind = prev?.sceneKind ?? detectKind(key) ?? 'part';
  const units = {
    unit: prev?.unit ?? projectUnitNow(),
    declaredUnit: prev?.declaredUnit ?? null,
    projectUnit: projectUnitNow(),
  };
  fluidCadServer.setCompileError(compileError);
  sendToExtension({ type: 'scene-rendered', absPath: key, sceneKind, ...units, result: [], rollbackStop: -1, compileError });
  // Nothing rendered: no fact holds of an empty scene.
  broadcastToUI({ type: 'scene-rendered', result: [], absPath: key, sceneKind, ...units, rollbackStop: -1, compileError, facts: [] });
  broadcastToUI({ type: 'render-version', version, state: 'error', absPath: key });
  return true;
}

/**
 * Render-orchestration chokepoint shared by the IPC `live-update` handler and
 * the HTTP `/api/render` route. Bumps `renderVersion`, broadcasts the
 * lifecycle pings, runs the dedupable `updateLiveCode`, and emits success /
 * compile-error to the UI + extension. Returns a structured outcome so the
 * HTTP caller (MCP) can hand it straight to the agent. `changes` (MCP only)
 * adds the render's change summary to that outcome; the UI broadcasts never
 * carry it.
 */
async function runLiveRender(
  fileName: string,
  code: string,
  { keepCurrent = false, changes = false, fitView = false }: Partial<LiveRenderOptions> = {},
): Promise<RenderOutcome> {
  const startedAt = Date.now();
  // A `*.params.js` file is never the scene (`docs/global-parameters-plan.md`
  // §2.2): it only ever folds into the open model as a dependency, whatever
  // the caller's flag says. With no model open there is nothing to render —
  // its text is kept for the next model, and the catalog is refreshed.
  const paramsFile = isParamsFile(fileName);
  if (paramsFile && (currentFile === null || fileName === currentFile)) {
    await fluidCadServer.updateDependencyCode(fileName, code);
    void noteParamsFileChange(fileName);
    return { state: 'no-model', version: renderVersion, absPath: normalizePath(fileName), durationMs: Date.now() - startedAt };
  }
  const myVersion = ++renderVersion;
  broadcastToUI({ type: 'render-version', version: myVersion, state: 'start' });
  // A host-applied cross-file edit (the mate dialog writing a connector()
  // into a PART file while the assembly is viewed) marks its live-update
  // keepCurrent: the updated file folds in as a dependency and the CURRENT
  // file re-renders, instead of the viewport switching to the edited file.
  const dependency = (keepCurrent || paramsFile) && currentFile !== null && fileName !== currentFile;
  if (!dependency && fileName !== currentFile) {
    broadcastToUI({ type: 'processing-file' });
    currentFile = fileName;
  }
  try {
    const options = changes ? { changes: true } : undefined;
    const pending = dependency
      ? fluidCadServer.updateDependencyCode(fileName, code, options)
      : fluidCadServer.updateLiveCode(fileName, code, options);
    if (paramsFile) {
      // The buffer is set before the render starts, so the panel can show the
      // new declarations while the geometry is still being rebuilt.
      void noteParamsFileChange(fileName);
    }
    const data = await pending;
    if (data) {
      await engineHealth.explain(data);
    }
    if (myVersion !== renderVersion) {
      return { state: 'superseded', version: myVersion, durationMs: Date.now() - startedAt };
    }
    if (!data) {
      emitMissingEngine(myVersion, fileName);
      return { state: 'no-scene-manager', version: myVersion, durationMs: Date.now() - startedAt };
    }
    emitSuccess(myVersion, data, { fitView });
    // The scene is served either way — a feature that fails to build doesn't
    // abort the render, it just leaves its geometry out. But that is NOT a
    // successful render as far as the caller is concerned, so it gets its own
    // state rather than being reported as `rendered`.
    if (data.objectErrors.length > 0) {
      return {
        state: 'build-error',
        version: myVersion,
        absPath: data.absPath,
        durationMs: Date.now() - startedAt,
        objectErrors: data.objectErrors,
        ...(data.changes ? { changes: data.changes } : {}),
      };
    }
    return {
      state: 'rendered',
      version: myVersion,
      absPath: data.absPath,
      durationMs: Date.now() - startedAt,
      ...(data.changes ? { changes: data.changes } : {}),
    };
  } catch (err) {
    engineHealth.noteError(err, KernelTraps);
    if (myVersion !== renderVersion) {
      return { state: 'superseded', version: myVersion, durationMs: Date.now() - startedAt };
    }
    const compileError = emitCompileError(myVersion, fileName, err);
    return {
      state: 'compile-error',
      version: myVersion,
      durationMs: Date.now() - startedAt,
      compileError,
    };
  }
}

/**
 * Render `filePath` from disk as the current model. Shared by the IPC
 * `process-file` message an editor host sends and the `POST /api/files/open`
 * route the in-page host uses — the two hosts must land on identical
 * behaviour, so they land on identical code.
 */
async function processFile(filePath: string): Promise<void> {
  if (isDocumentFile(filePath)) {
    // A document (a params file, an `.html` page) is never the scene:
    // opening one opens the Parameters column or a workspace, or its code —
    // the editor's business; nothing here changes.
    return;
  }
  const myVersion = ++renderVersion;
  broadcastToUI({ type: 'render-version', version: myVersion, state: 'start' });
  broadcastToUI({ type: 'processing-file' });
  currentFile = filePath;
  try {
    const data = await fluidCadServer.processFile(filePath);
    if (data) {
      await engineHealth.explain(data);
    }
    if (myVersion !== renderVersion) { return; }
    if (data) {
      emitSuccess(myVersion, data);
      return;
    }
    // No data and no throw: there was nothing to render with. Say so rather
    // than leaving the page on its loading overlay.
    emitMissingEngine(myVersion, filePath);
  } catch (err) {
    engineHealth.noteError(err, KernelTraps);
    if (myVersion !== renderVersion) { return; }
    emitCompileError(myVersion, filePath, err);
  }
}

/**
 * The page closed the tab the scene was rendered from, with no model tab left
 * to take over. The scene goes with it: the server forgets its current file,
 * an in-flight render of it is superseded, and the page (every page — a
 * second browser included) is told to show an empty scene. A close for a
 * file that is NOT the one on screen is stale — the user already moved on to
 * another model — and leaves that scene alone.
 */
function closeFile(absPath: string): void {
  if (currentFile !== null && normalizePath(currentFile) !== normalizePath(absPath)) {
    return;
  }
  renderVersion++;
  currentFile = null;
  fluidCadServer.closeCurrentFile();
  broadcastToUI({ type: 'scene-closed' });
}

async function handleExtensionMessage(msg: any) {
  try {
    switch (msg.type) {
      case 'process-file': {
        await processFile(msg.filePath);
        break;
      }

      case 'live-update': {
        if (pageWrites.isEcho(msg.fileName, msg.code)) {
          break;
        }
        // An installed package's files never change under an edit (K8): a
        // disk watcher announcing one (`fluidcad serve`'s, as Copy into
        // project or an install renames a tree into `packages/`) is the
        // installer moving it, not a model to switch the scene to.
        if (PackageRoots.isManaged(msg.fileName, PROJECT_PATH)) {
          break;
        }
        // The CLI watcher announcing a params file the project watcher has
        // already folded in (`ParamsDiskEdits`): the buffer is this text.
        if (isParamsFile(msg.fileName) && fluidCadServer.getLiveBuffer(msg.fileName) === msg.code) {
          break;
        }
        await runLiveRender(msg.fileName, msg.code, { keepCurrent: msg.keepCurrent === true });
        break;
      }

      case 'rollback': {
        const myVersion = ++renderVersion;
        broadcastToUI({ type: 'render-version', version: myVersion, state: 'start' });
        const data = await fluidCadServer.rollback(msg.fileName, msg.index);
        if (data) {
          await engineHealth.explain(data);
        }
        if (myVersion !== renderVersion) { return; }
        if (data) {
          emitSuccess(myVersion, data);
        }
        break;
      }

      case 'import-file': {
        try {
          const report = await fluidCadServer.importFile(importFileProject(msg), msg.fileName, msg.data);
          // Older engines return nothing — the payload fields are optional for them.
          sendToExtension({
            type: 'import-complete',
            success: true,
            ...(report ? { solidCount: report.solidCount, sourceUnits: report.sourceUnits } : {}),
            ...(report && report.contents ? { contents: report.contents } : {}),
          });
        } catch (err: any) {
          sendToExtension({ type: 'error', message: describeOcException(err) });
        }
        break;
      }

      case 'highlight-shape': {
        broadcastToUI({ type: 'highlight-shape', shapeId: msg.shapeId });
        break;
      }

      case 'clear-highlight': {
        broadcastToUI({ type: 'clear-highlight' });
        break;
      }

      case 'show-shape-properties': {
        broadcastToUI({ type: 'show-shape-properties', shapeId: msg.shapeId });
        break;
      }

      case 'editor-dirty-state': {
        if (Array.isArray(msg.dirtyFiles)) {
          const paths = msg.dirtyFiles.filter((p: unknown): p is string => typeof p === 'string');
          dirtyBufferState.setDirtyFiles(paths);
        }
        break;
      }

      case 'editor-hello': {
        hosts.announce('ipc', { undoRedo: msg.capabilities?.undoRedo === true });
        engineHealth.noteEditor(msg.editor);
        broadcastEditorCapabilities(core, hosts);
        break;
      }

      case 'edit-ack': {
        if (typeof msg.editId === 'string') {
          editDispatcher.settle(msg.editId, typeof msg.error === 'string' ? msg.error : undefined);
        }
        break;
      }


      case 'export-scene': {
        try {
          // `assembly` (optionally with live poses) exports the whole
          // assembly; otherwise `shapeIds` picks solids, as the UI's route does.
          let result: { data: string | Uint8Array; fileName: string; warnings?: string[] } | null = null;
          let posesSource: ExportPosesSource | undefined;
          // A drawing format needs its plane — the refusal the HTTP route gives.
          const drawing = msg.options?.format === 'dxf' || msg.options?.format === 'svg';
          const drawingName = String(msg.options?.format ?? '').toUpperCase();
          if (drawing && !isStandardPlane(msg.options.plane)) {
            sendToExtension({
              type: 'export-complete',
              success: false,
              error: `${drawingName} draws the model's view on a plane: plane must be one of ${STANDARD_PLANES.join(', ')}.`,
            });
            break;
          }
          if (msg.assembly !== undefined) {
            const outcome = fluidCadServer.exportAssembly(msg.options, msg.assembly.poses);
            if (outcome) {
              if ('reason' in outcome) {
                sendToExtension({ type: 'export-complete', success: false, error: outcome.reason });
                break;
              }
              result = outcome;
              posesSource = outcome.posesSource;
            }
          } else {
            const exported = fluidCadServer.exportShapes(msg.shapeIds ?? [], msg.options);
            if (exported) {
              if ('reason' in exported) {
                sendToExtension({ type: 'export-complete', success: false, error: exported.reason });
                break;
              }
              result = exported;
            }
          }
          if (result) {
            const data = typeof result.data === 'string'
              ? Buffer.from(result.data, 'utf-8').toString('base64')
              : Buffer.from(result.data).toString('base64');
            sendToExtension({
              type: 'export-complete',
              success: true,
              data,
              fileName: result.fileName,
              ...(posesSource ? { posesSource } : {}),
              ...(result.warnings && result.warnings.length > 0 ? { warnings: result.warnings } : {}),
            });
          } else {
            sendToExtension({ type: 'export-complete', success: false, error: 'No active scene to export.' });
          }
        } catch (err: any) {
          sendToExtension({ type: 'export-complete', success: false, error: err.message || String(err) });
        }
        break;
      }
    }
  } catch (err: any) {
    sendToExtension({
      type: 'error',
      message: err.stack || err.message || String(err),
    });
  }
}

// Listen for IPC messages from the parent process
process.on('message', (msg: any) => {
  handleExtensionMessage(msg);
});

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

// The project's packages' kinds of document are file kinds before the first request.
syncPackageFileKinds();

httpServer.listen(PORT, HOST, () => {
  const url = `http://localhost:${PORT}`;
  // Name the engine that is actually running, not just the port. A project can
  // pin a version (P0-4) and the whole point of the pin is that which kernel
  // built the geometry is worth stating out loud.
  console.log(`FluidCAD engine ${PACKAGE_VERSION} listening on ${url}`);

  // Warned here rather than in `bin/commands/serve.js` so that every host
  // reaches it: the desktop launcher forks this file directly and never runs
  // the CLI, and `serve` pipes our stdout through to the terminal anyway.
  const pinWarning = describeEnginePinMismatch(PROJECT_CONFIG, PACKAGE_VERSION);
  if (pinWarning) {
    console.warn(pinWarning);
  }
  const unitWarning = describeProjectUnitProblem(PROJECT_CONFIG);
  if (unitWarning) {
    console.warn(unitWarning);
  }
  const packageWarning = describeProjectPackageProblem(PROJECT_CONFIG);
  if (packageWarning) {
    console.warn(packageWarning);
  }
  const dependenciesWarning = describeProjectDependenciesProblem(PROJECT_CONFIG);
  if (dependenciesWarning) {
    console.warn(dependenciesWarning);
  }
  for (const warning of PackagePins.describeProblems(PROJECT_PATH || null)) {
    console.warn(warning);
  }

  // What an install killed mid-way left in the package roots' scratch
  // (`<root>/.tmp/<pid>-…` of a process that is gone). Housekeeping only.
  try {
    PackageInstaller.sweep(PROJECT_PATH || null);
  } catch {
    // An unreadable root sweeps on a later start.
  }

  // Tell the page about edits made outside it. Announcement only — the CLI's
  // watcher still owns re-rendering on an external change, so nothing here
  // changes what an existing host sees.
  if (PROJECT_PATH) {
    try {
      projectWatcher = createProjectWatcher(PROJECT_PATH, (event) => {
        broadcastToUI(event);
        // Feature code saved (a `*.feature.js`, or a module one imports):
        // what was built with the old code rebuilds on the next render — the
        // re-render below — and the next ghost draws the new code.
        fluidCadServer.noteFileChange(event.absPath);
        // One of the project's own provider modules (or a file one
        // imports) changed: the engine loads them again.
        if (PackageProviders.noteFileChange(event.absPath)) {
          void syncPackageProviders();
        }
        // A feature module (or a file one imports) changed: the toolbar's
        // catalog is stale. UI-only — editor hosts never see this message.
        if (featureCatalog.noteFileChange(event.absPath)) {
          broadcastToUI({ type: 'features-changed', absPath: event.absPath });
        }
        // The pins, or the project's own package block, may have changed:
        // tsserver's package types, the packages' kinds of document and
        // their providers and outputs follow.
        if (normalizePath(event.absPath) === `${normalizePath(PROJECT_PATH)}/${PROJECT_CONFIG_FILENAME}`) {
          fluidCadServer.refreshEditorTypes();
          projectPackagesChanged();
        }
        // A params file saved from outside first replaces the buffer a column
        // edit left for it; the catalog and the render below read that buffer.
        void paramsDiskEdits.note(event.type, event.absPath).then(() => {
          renderInputChanges.note(event.absPath);
          // The catalog follows every external edit of a params file — even
          // one no open model imports, since the panel must still update.
          void noteParamsFileChange(event.absPath);
        });
      });
    } catch (err: any) {
      console.warn(`Failed to watch the project: ${err?.message ?? err}`);
    }
  }

  // Publish this instance so a standalone MCP process can discover us.
  // Discovery is best-effort: an MCP-less workflow must keep working even if
  // we can't write the file (read-only FS, permissions, …).
  if (PROJECT_PATH) {
    try {
      writeInstanceFile({
        schemaVersion: 1,
        port: PORT,
        pid: process.pid,
        projectPath: PROJECT_PATH,
        version: PACKAGE_VERSION,
        startedAt: STARTED_AT,
        unit: PROJECT_CONFIG.unit,
      });
    } catch (err: any) {
      console.warn(`Failed to write instance file: ${err?.message ?? err}`);
    }
    try {
      addInstance({
        projectPath: PROJECT_PATH,
        port: PORT,
        pid: process.pid,
        version: PACKAGE_VERSION,
        startedAt: STARTED_AT,
      });
    } catch (err: any) {
      console.warn(`Failed to update global registry: ${err?.message ?? err}`);
    }
  }
  // The packages' own folders, the project's and the FluidCAD folder's:
  // after the registry, whose write makes the FluidCAD folder on a first start.
  syncPackageData();

  // Signal ready immediately so the parent can open the viewport
  sendToExtension({ type: 'ready', port: PORT, url });

  // Initialize FluidCAD server in the background. The stored worker count
  // reaches the kernel first: loading it (from the project's init.js) fixes
  // how many workers it starts with.
  loadPreferences().then((prefs) => {
    setMaxWorkers(prefs.maxWorkers);
    return fluidCadServer.init(PROJECT_PATH);
  }).then(() => {
    // Starting without an engine is legal — the UI and the editor still work —
    // but it is never what someone wants silently, so it lands in the terminal
    // as well as in the page.
    const missingEngine = fluidCadServer.describeMissingEngine();
    if (missingEngine) {
      console.warn(`FluidCAD: ${missingEngine}`);
    }
    // The packages' providers and outputs answer from the first render on.
    return syncPackageProviders();
  }).then(() => {
    sendToExtension({ type: 'init-complete', success: true });
    broadcastToUI({ type: 'init-complete', success: true });
  }).catch((err: any) => {
    const error = err.stack || err.message || String(err);
    sendToExtension({ type: 'init-complete', success: false, error });
    broadcastToUI({ type: 'init-complete', success: false, error });
  });
});

// ---------------------------------------------------------------------------
// Shutdown — clean up the instance file and registry entry
// ---------------------------------------------------------------------------

let cleanedUp = false;
function cleanupDiscovery(): void {
  if (cleanedUp || !PROJECT_PATH) {
    return;
  }
  cleanedUp = true;
  projectWatcher?.close();
  projectWatcher = null;
  void packageDataWatcher.close();
  renderInputChanges.dispose();
  deleteInstanceFile(PROJECT_PATH, process.pid);
  try {
    removeInstance(PROJECT_PATH, process.pid);
  } catch {
    // Registry cleanup is best-effort; stale entries are pruned by readers.
  }
}

process.on('exit', cleanupDiscovery);
process.on('SIGINT', () => {
  cleanupDiscovery();
  process.exit(0);
});
process.on('SIGTERM', () => {
  cleanupDiscovery();
  process.exit(0);
});
// Every host that forks the engine (the desktop shell, `fluidcad serve`, the
// editor extensions) holds the IPC channel for the engine's lifetime, so the
// channel closing means the host is gone — crashed, killed, or quit before
// this engine finished starting. Nothing is served to nobody; exit rather
// than linger as an orphan on the port.
if (process.send) {
  process.on('disconnect', () => {
    cleanupDiscovery();
    process.exit(0);
  });
}
