import { FluidCadServer } from './fluidcad-server/index.ts';
import type { SceneHost } from './host/scene-host.ts';
import type { ConnectionSource } from './connections.ts';
import { AssemblyPreviews } from './assembly-preview/assembly-previews.ts';
import { createAssemblyPreviewRouter } from './routes/assembly-preview.ts';
import { Router } from './http/router.ts';
import { createServerCore } from './server-core.ts';
import { MeshesRoute } from './routes/meshes.ts';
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
import { createPreferencesRouter, type PreferencesRouterOptions } from './routes/preferences.ts';
import { loadPreferences } from './preferences.ts';
import { createHealthRouter } from './routes/health.ts';
import { createSceneRouter } from './routes/scene.ts';
import { createEditorRouter, DirtyBufferState } from './routes/editor.ts';
import { createRenderRouter, UI_APPLY_WAIT_MS } from './routes/render.ts';
import { createLintRouter } from './routes/lint.ts';
import { createPackRouter } from './routes/pack.ts';
import { createPublishRouter } from './routes/publish.ts';
import { createPackagesRouter } from './routes/packages.ts';
import { createHubRouter } from './routes/hub.ts';
import { createHostActionsRouter } from './routes/host-actions.ts';
import type { HubPublisherFactory } from './hub/hub-app-publish.ts';
import type { HubCredentialStore } from './hub/hub-credential-store.ts';
import type { HubFileStore } from './hub/hub-file-store.ts';
import { HubReleases } from './hub/hub-releases.ts';
import type { HubSender } from './hub/hub-sender.ts';
import type { HubSignIn } from './hub/hub-sign-in.ts';
import { PackageEditGuard } from './packages/package-edit-guard.ts';
import { PackageFileKinds } from './packages/package-file-kinds.ts';
import { PackageProviders } from './packages/package-providers.ts';
import type { PackageDataWatcher, PackageDataWatcherOptions } from './packages/package-data-watcher.ts';
import { createPackageSync } from './packages/package-sync.ts';
import { createShareRouter } from './routes/share.ts';
import { createPartCatalogRouter } from './routes/part-catalog.ts';
import { createDrawingEditsRouter } from './routes/drawing-edits.ts';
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
import { createProjectStateRouter } from './routes/project-state.ts';
import { createUnitRouter } from './routes/unit.ts';
import { createGlobalParamsRouter, type GlobalParamsRouterDeps } from './routes/global-params.ts';
import { GlobalParamCatalog } from './global-params/catalog.ts';
import type { ProjectFileEvent } from './files/project-watcher.ts';
import { RenderInputChanges } from './files/render-input-changes.ts';
import { ParamsDiskEdits } from './files/params-disk-edits.ts';
import { EDIT_ACK_TIMEOUT_MS, FeatureEditDispatcher } from './edit-dispatch.ts';
import { SceneCallees } from './scene-callees.ts';
import { HostRegistry, type HostSend } from './host-registry.ts';
import { attachEditorHostTransport } from './editor-host-transport.ts';
import { createEditorProcessMessages } from './editor-process-messages.ts';
import { createLiveRenders } from './live-renders.ts';
import { normalizePath } from './normalize-path.ts';
import { PROJECT_CONFIG_FILENAME, readProjectConfig, type LengthUnit, type ProjectConfig } from './project-config.ts';
import { serverPlatform } from './platform/index.ts';
import { PageWriteLedger } from './files/page-write-ledger.ts';
import type { ServerToUIMessage } from './ws-protocol.ts';
import { KernelTraps } from '../../lib/dist/index.js';
import { EngineHealth } from './engine-health.ts';
import { createEngineRouter } from './routes/engine.ts';
import { setMaxWorkers } from '../../lib/dist/oc/init.js';
import { platform } from '../../lib/dist/platform/index.js';

/** The hub, as an engine that can reach it does. */
export interface EngineHub {
  /** The hub's address; left out, the one `HubConfig` finds. */
  url?: string;
  /** What carries every request to the hub, naming the app. */
  transport: HubSender;
  /** Where the hub's files and screenshots are kept; without one the hub is asked each time. */
  cache?: HubFileStore;
  /** Left out where nobody can sign in: the hub is read as anyone may, and nothing is published. */
  account?: EngineHubAccount;
}

/** What acts on the hub as someone. */
export interface EngineHubAccount {
  /** The sign-ins of this machine, where {@link login} leaves its own. */
  credentials: HubCredentialStore;
  login: HubSignIn;
  /** Makes the publisher each request goes through, signed in as this machine is then. */
  publisher: HubPublisherFactory;
}

export interface EngineAppOptions {
  /** The project the engine works on, absolute; empty when it runs without one. */
  projectPath: string;
  /** Loads and evaluates the project's models. */
  host: SceneHost;
  /** How the pages reach the engine besides {@link EngineApp.api}. */
  connections: ConnectionSource;
  /** When this engine started (ISO), by which a client tells one run from the next. */
  startedAt: string;
  /** The engine's process, for the same; left out where there is none. */
  pid?: number;
  /** Hands a message to the editor host in another process, and answers whether there is one; left out, the page's own editor is the only host. */
  sendToExtension?: HostSend;
  /** The one page there is brings the editor, which loads behind the first scene: an edit asked for before that waits for it, where it is otherwise dropped. */
  waitsForPageEditor?: boolean;
  /** Ends this engine with a code whoever runs it starts a new one on. Without it `/engine/restart` refuses. */
  exit?: (code: number) => void;
  /** The declarations the page's editor completes from (`/engine/types`); without them those routes are not there. */
  engineTypes?: Router;
  /** Without it, neither the hub's routes nor those that publish are there, and a pin's newer version is looked for in the library alone. */
  hub?: EngineHub;
  /**
   * Whether the pages can show pages the engine has, in a frame or to
   * print; default true. Without them there are no HTML views, no
   * workspaces of packages and no printing.
   */
  pages?: boolean;
  /** Nothing answers a frame where the pages are, so they are told which files a package's page may load, to hand them to its frame (`PageFiles`). */
  handsPages?: boolean;
  /** Where the agent's API keys are kept, to forget one with its provider; left out where there is no agent, which the pages are then told. */
  agentCredentials?: PreferencesRouterOptions['agentCredentials'];
  /** Watches the packages' own folders from outside the engine; left out where nothing else writes to them. */
  watchPackageData?: (onChange: PackageDataWatcherOptions['onChange']) => Pick<PackageDataWatcher, 'watch' | 'noteWrite' | 'close'>;
}

export interface EngineApp {
  /** Every route, to mount at `/api`. */
  api: Router;
  fluidCadServer: FluidCadServer;
  /**
   * The project's config, read once at startup: the pin describes the
   * project, and a project doesn't change which engine it was authored
   * against while its server is running.
   */
  projectConfig: ProjectConfig;
  /** Answers a message of the editor host behind {@link EngineAppOptions.sendToExtension}. */
  handleExtensionMessage(msg: any): Promise<void>;
  /** A file of the project was changed by something other than the engine's routes, or by one of them: whoever watches the project tells it. */
  noteProjectFileEvent(event: ProjectFileEvent): void;
  /** The model on screen, or the one that will be once the engine has started; null when none was asked for. */
  currentFile(): string | null;
  /** Watch the folders of the packages in use now. */
  syncPackageData(): void;
  /** Tells the pages how much of the kernel has come, in bytes, where it is downloaded before {@link start} is over. */
  noteKernelDownload(loaded: number, total: number): void;
  /**
   * Loads the engine the project names, and tells the pages and the editor
   * host once it can render, or why it can't. Never rejects. The routes answer
   * without it, but for a render, which waits until it is over.
   */
  start(): Promise<void>;
  /** Stops what would go on by itself: the watches and the renders they wait to start. */
  close(): void;
}

/**
 * The engine over one project as its pages and its editor host use it: its
 * renders and what everyone is told of them, its catalogs, its routes. It
 * owns no process, port or socket. What reaches it, and what it needs of the
 * machine beyond the installed platforms, is handed to it, so the desktop
 * (`index.ts`) and a browser's worker run the same.
 *
 * All it keeps, it keeps itself, except what is the process's own: the
 * kernel, and the registries of the packages' document kinds and providers,
 * which hold one project's at a time.
 */
export function createEngineApp(options: EngineAppOptions): EngineApp {
  const { projectPath, startedAt, pages = true } = options;
  const sendToExtension = options.sendToExtension ?? (() => false);
  const { engineVersion } = serverPlatform;
  const projectConfig = readProjectConfig(projectPath);
  // What an error replay reports as the scene's unit when no render of that
  // file has succeeded yet: the project unit, which is what a file without its
  // own `unit()` statement resolves to anyway. Read live, not from the startup
  // snapshot: the unit chip can rewrite fluidcad.json while the server runs.
  const projectUnitNow = (): LengthUnit => readProjectConfig(projectPath).unit ?? 'mm';

  /**
   * Host-directed messages go through here, not `sendToExtension`: the in-page
   * editor is a host too, and the routers must not care which one is listening.
   * Lifecycle messages (`ready`, `scene-rendered`, `export-complete`, …) keep
   * using `sendToExtension` directly — the page already gets those over the UI
   * socket, and duplicating them would be a second render, not a second reader.
   */
  const hosts = new HostRegistry(sendToExtension, options.waitsForPageEditor ? EDIT_ACK_TIMEOUT_MS : 0);

  const fluidCadServer = new FluidCadServer(options.host);

  // Installed packages are read-only (K8): no host message edits one of their
  // files. A refused send throws, and the error handler below answers the
  // route's request with the sentence.
  const packageEdits = new PackageEditGuard(
    () => projectPath || null,
    () => fluidCadServer.getCurrentFileName() || null,
    () => fluidCadServer.getGeneratedRows(),
  );
  const sendToHost = packageEdits.guardSend((msg: any): boolean => hosts.send(msg));
  const dirtyBufferState = new DirtyBufferState();

  // Pages that keep a mesh cache are sent `meshRef`s for meshes they hold;
  // `POST /api/meshes` (mounted below) answers the ones they no longer do.
  const core = createServerCore(options.connections, { meshRefs: true });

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
    projectPath,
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
    ...(options.exit ? {} : { restart: { kind: 'none' } }),
  });
  const unwatchTraps = engineHealth.watch(KernelTraps);

  // Global parameters: the `*.params.js` catalog every consumer reads.
  const globalParamCatalog = new GlobalParamCatalog({
    projectPath,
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

  /** {@link EngineApp.start} while it goes on. */
  let starting: Promise<void> | null = null;

  const renders = createLiveRenders({
    fluidCadServer, engineHealth, globalParamCatalog, sendToExtension, broadcastToUI, projectUnitNow, noteParamsFileChange,
    starting: () => starting,
  });

  // The assembly dialogs' live preview (G4): the file on screen rendered with
  // a dialog's edit applied in memory. Its renders take versions from the
  // counter every render shares; `/end` renders the saved code as a live
  // update does.
  const previews = new AssemblyPreviews({
    engine: fluidCadServer,
    edits: editDispatcher,
    projectPath,
    broadcast: (msg) => core.broadcastToUI(msg),
    versions: { next: renders.nextVersion, isLatest: (version) => version === renders.version() },
    renderSaved: (file, code) => renders.runLiveRender(file, code),
  });
  assemblyPreviews = previews;

  /**
   * What the in-page host last put on disk, so the `fluidcad serve` disk
   * watcher's echo of that same save is recognised. The host has already
   * rendered its own edit with the right `keepCurrent` — replaying the echo as
   * a plain live-update would switch the viewport to whichever file it saved
   * (a PART the assembly's mate dialog just wrote a connector into).
   */
  const pageWrites = new PageWriteLedger();

  // A file the open model is built from changed on disk — an imported
  // `*.feature.js` or helper saved in any editor, `fluidcad.json`, a part file
  // an assembly inserts: render the model again, from the same buffer. The
  // model file's own edits keep their host's path (see RenderInputChanges).
  const renderInputChanges = new RenderInputChanges({
    isRenderBehind: (absPath) => fluidCadServer.isRenderBehind(absPath),
    rerender: () => renders.renderCurrentFile(),
  });

  // A params file edited on disk under a buffer the server still holds for it.
  const paramsDiskEdits = new ParamsDiskEdits({
    getBuffer: (absPath) => fluidCadServer.getLiveBuffer(absPath),
    readFile: (absPath) => platform.files.readTextLater(absPath).catch((): null => null),
    isPageWrite: (absPath, code) => pageWrites.isEcho(absPath, code),
    render: (absPath, code) => renders.runLiveRender(absPath, code, { keepCurrent: true }),
  });

  /**
   * A change in a package's own folders (`PackageData`), in the project or in
   * the FluidCAD folder, told to the page, which tells the package's
   * workspaces. Only the folders of the packages whose workspaces the page may
   * open, and that declare the permission `files`, are watched.
   */
  const packageDataWatcher = options.watchPackageData?.((change) => {
    broadcastToUI({ type: 'package-data-changed', ...change });
  }) ?? null;

  const packages = createPackageSync({ projectPath, fluidCadServer, sendToHost, broadcastToUI, dataWatcher: packageDataWatcher });

  /**
   * What the global-parameter routes write with: `/global-params/set` and
   * the `/params/add|update|remove` routes on a `*.params.js` file share it.
   */
  const globalParamsDeps: GlobalParamsRouterDeps = {
    catalog: globalParamCatalog,
    dispatcher: editDispatcher,
    projectPath,
    // An announced host applies the edit to its buffer; an IPC channel alone
    // (`fluidcad serve`) is not an editor, so the route writes the disk then.
    hasEditorHost: () => hosts.effectiveCapabilities() !== null,
    readFile: async (absPath) => fluidCadServer.getLiveBuffer(absPath)
      ?? platform.files.readTextLater(absPath).catch((): null => null),
    writeFile: async (absPath, code) => {
      // Recorded as a page write so the CLI watcher's echo of this save is not
      // replayed as a second live-update.
      pageWrites.record(absPath, code);
      platform.files.write(absPath, code);
    },
    runLiveRender: (fileName, code, options) => renders.runLiveRender(fileName, code, options),
    onChanged: noteParamsFileChange,
  };

  // Every router of `/api/`, in the order they are asked.
  const api = new Router();
  api.use(createHealthRouter({
    version: engineVersion,
    projectPath,
    startedAt,
    enginePin: projectConfig.engine,
    unit: projectConfig.unit,
    readUnit: projectUnitNow,
    pid: options.pid ?? null,
    has: { hub: options.hub !== undefined, account: options.hub?.account !== undefined, agent: options.agentCredentials !== undefined, pages },
  }));
  api.use(createPropertiesRouter(fluidCadServer));
  api.use(createParamsRouter(fluidCadServer, sendToHost, broadcastToUI, editDispatcher, core.awaitLatestSceneApplied, projectPath, globalParamsDeps));
  api.use(createConfigurationsRouter(fluidCadServer, sendToHost, broadcastToUI, editDispatcher));
  api.use(createPropertyEditsRouter(fluidCadServer, editDispatcher, projectPath));
  api.use(createHitTestRouter(fluidCadServer));
  api.use(createMeasureRouter(fluidCadServer));
  api.use(createResolveSelectionRouter(fluidCadServer, featureCatalog));
  api.use(createValidateRouter(fluidCadServer));
  api.use(createInterfereRouter(fluidCadServer));
  api.use(createTimelineRouter(fluidCadServer, sendToHost, broadcastToUI, {
    dispatcher: editDispatcher, projectPath, callees: featureCatalog, renderVersion: renders.version,
  }));
  api.use(createSketchEditsRouter(fluidCadServer, sendToHost, projectPath, editDispatcher, globalParamCatalog));
  api.use(createApplyFeatureRouter(fluidCadServer, sendToHost, {
    dispatcher: editDispatcher, callees: sceneCallees, catalog: featureCatalog, globals: globalParamCatalog,
  }));
  api.use(createExportRouter(fluidCadServer, projectPath));
  api.use(createFlatPatternRouter(fluidCadServer, projectPath));
  api.use(createQueryRouter(fluidCadServer));
  api.use(createShareRouter(fluidCadServer, projectPath, engineVersion));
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
  api.use(createPreferencesRouter((prefs) => setMaxWorkers(prefs.maxWorkers), { agentCredentials: options.agentCredentials ?? null }));
  api.use(createSceneRouter(fluidCadServer, getLastCameraState, async () =>
    (await globalParamCatalog.list()).map(({ name, label, value, relPath }) => ({ name, label, value, file: relPath }))));
  api.use(createEditorRouter(dirtyBufferState, editDispatcher));
  api.use(createRenderRouter(renders.runLiveRender, core.awaitLatestSceneApplied));
  api.use(createLintRouter({ projectUnit: projectUnitNow, globals: () => globalParamCatalog.list() }));
  api.use(createTextRouter(fluidCadServer));
  api.use(createFeatureGhostRouter(fluidCadServer, { catalog: featureCatalog, globals: globalParamCatalog }));
  api.use(createFilesRouter({
    projectPath,
    openFile: renders.processFile,
    closeFile: renders.closeFile,
    forgetFile: renders.forgetFile,
    currentFile: renders.currentFile,
    onWrite: (absPath, content) => pageWrites.record(absPath, content),
  }));
  // The packages' kinds of document are brought up to date before the page
  // reads the kinds: a pin another process wrote, or a package installed into
  // the library, is seen then.
  api.use(createFileKindsRouter({
    sync: packages.projectPackagesChanged,
    refused: () => PackageFileKinds.refused(),
    pages,
  }));
  if (options.engineTypes) {
    api.use(options.engineTypes);
  }
  api.use(createEngineRouter(engineHealth, {
    exit: (code) => options.exit?.(code),
  }));
  api.use(createProjectStateRouter(projectPath));
  api.use(createUnitRouter({
    projectPath,
    fluidCadServer,
    sendToExtension: sendToHost,
    broadcastToUI,
  }));
  api.use(createPackRouter(fluidCadServer, projectPath, engineVersion));
  const { hub } = options;
  if (hub?.account) {
    api.use(createPublishRouter({ projectPath, engine: fluidCadServer, publisher: hub.account.publisher }));
  }
  api.use(createPackagesRouter({
    projectPath,
    releases: hub && new HubReleases({ hub: hub.url, engineVersion, transport: hub.transport }),
    // A package installed, copied or removed: the packages' kinds of document,
    // providers and outputs follow.
    onChanged: packages.projectPackagesChanged,
  }));
  if (hub) {
    api.use(createHubRouter({
      projectPath,
      engineVersion,
      hub: hub.url,
      transport: hub.transport,
      credentials: hub.account?.credentials,
      cache: hub.cache,
      login: hub.account?.login,
      // An agent installed or pinned a package (`POST /api/hub/install`). The
      // page didn't do it, so it is told what it tells itself after its own
      // install: the toolbar's catalog, the Packages dialog and the editors'
      // package types follow. A pin written to fluidcad.json reaches the
      // watcher as well; this also covers an install that left the pin alone
      // (a missing package downloaded) and a project the watcher doesn't cover.
      onInstalled: () => {
        if (!projectPath) {
          return;
        }
        const config = `${normalizePath(projectPath)}/${PROJECT_CONFIG_FILENAME}`;
        featureCatalog.noteFileChange(config);
        fluidCadServer.refreshEditorTypes();
        packages.projectPackagesChanged();
        broadcastToUI({ type: 'features-changed', absPath: config });
      },
    }));
  }
  api.use(createHostActionsRouter({ send: sendToHost, hasHost: () => hosts.effectiveCapabilities() !== null }));
  api.use(createPartCatalogRouter(fluidCadServer, projectPath, editDispatcher));
  // What the mouse does to a drawing: views moved, inserted, deleted, sheets added, a drawing made of a part.
  api.use(createDrawingEditsRouter({
    fluidCadServer,
    dispatcher: editDispatcher,
    projectPath,
    onWrite: (absPath, content) => pageWrites.record(absPath, content),
  }));
  api.use(createScratchBuildRouter(fluidCadServer, projectPath));
  // The workspaces' off-screen builds: no model text, a store of their own, behind the user's renders.
  api.use(createModelBuildsRouter(fluidCadServer, projectPath));
  api.use(createFeatureCatalogRouter(featureCatalog, projectPath));
  api.use(createWorkspaceCatalogRouter(projectPath, { pages }));
  api.use(createGlobalParamsRouter(globalParamsDeps));
  api.use(createInstancePoseRouter(fluidCadServer, editDispatcher, projectPath));
  api.use(createSectionRouter(fluidCadServer, editDispatcher));
  api.use(createAssemblyMateRouter(fluidCadServer, editDispatcher, featureCatalog));
  api.use(createAssemblyReplicateRouter(fluidCadServer, editDispatcher));
  api.use(createAssemblyConnectorRouter(fluidCadServer, editDispatcher));
  api.use(createAssemblyPreviewRouter(previews));
  if (pages) {
    // HTML views (docs/workspace-panels-plan.md, 2.9): pages shown in the page's
    // Page workspace beside the model, by an agent or from a project .html file,
    // each served isolated under /api/html-view/<id>/. Held in memory: a
    // restart forgets them.
    api.use(createHtmlViewRouter({
      projectPath,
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
    api.use(createPackageUiRouter(projectPath, { listsFiles: options.handsPages }));
  }
  // The files packages keep of their own (docs/workspace-improvements-plan.md,
  // 3.1): `<project>/data/@scope/name/` and `~/.fluidcad/data/@scope/name/`.
  api.use(createPackageDataRouter({
    projectPath,
    // The first write may have made the folder the watcher could not see.
    onWrite: () => {
      void packageDataWatcher?.noteWrite();
    },
  }));
  api.use(MeshesRoute.router(core.meshes));
  api.use(PackageEditGuard.errorHandler());

  attachEditorHostTransport({ core, hosts, dispatcher: editDispatcher, dirtyBufferState, replay: (send) => engineHealth.replay(send) });

  const handleExtensionMessage = createEditorProcessMessages({
    projectPath, fluidCadServer, renders, core, hosts, editDispatcher, dirtyBufferState, engineHealth, pageWrites, sendToExtension, broadcastToUI,
  });

  /** A file of the project changed on disk, told by whatever watches it. */
  function noteProjectFileEvent(event: ProjectFileEvent): void {
    broadcastToUI(event);
    // Feature code saved (a `*.feature.js`, or a module one imports):
    // what was built with the old code rebuilds on the next render — the
    // re-render below — and the next ghost draws the new code.
    fluidCadServer.noteFileChange(event.absPath);
    // One of the project's own provider modules (or a file one
    // imports) changed: the engine loads them again.
    if (PackageProviders.noteFileChange(event.absPath)) {
      void packages.syncPackageProviders();
    }
    // A feature module (or a file one imports) changed: the toolbar's
    // catalog is stale. UI-only — editor hosts never see this message.
    if (featureCatalog.noteFileChange(event.absPath)) {
      broadcastToUI({ type: 'features-changed', absPath: event.absPath });
    }
    // The pins, or the project's own package block, may have changed:
    // tsserver's package types, the packages' kinds of document and
    // their providers and outputs follow.
    if (normalizePath(event.absPath) === `${normalizePath(projectPath)}/${PROJECT_CONFIG_FILENAME}`) {
      fluidCadServer.refreshEditorTypes();
      packages.projectPackagesChanged();
    }
    // A params file saved from outside first replaces the buffer a column
    // edit left for it; the catalog and the render below read that buffer.
    void paramsDiskEdits.note(event.type, event.absPath).then(() => {
      renderInputChanges.note(event.absPath);
      // The catalog follows every external edit of a params file — even
      // one no open model imports, since the panel must still update.
      void noteParamsFileChange(event.absPath);
    });
  }

  /** The last share told, in whole percent: the pages show no finer. */
  let kernelPercent = -1;
  function noteKernelDownload(loaded: number, total: number): void {
    const percent = Math.min(100, Math.floor((loaded / total) * 100));
    if (percent !== kernelPercent) {
      kernelPercent = percent;
      broadcastToUI({ type: 'init-progress', percent });
    }
  }

  function start(): Promise<void> {
    // The stored worker count reaches the kernel first: loading it (from the
    // project's init.js) fixes how many workers it starts with.
    starting = loadPreferences().then((prefs) => {
      setMaxWorkers(prefs.maxWorkers);
      return fluidCadServer.init(projectPath);
    }).then(() => {
      // Starting without an engine is legal — the UI and the editor still work —
      // but it is never what someone wants silently, so it lands in the terminal
      // as well as in the page.
      const missingEngine = fluidCadServer.describeMissingEngine();
      if (missingEngine) {
        console.warn(`FluidCAD: ${missingEngine}`);
      }
      // The packages' providers and outputs answer from the first render on.
      return packages.syncPackageProviders();
    }).then(() => {
      sendToExtension({ type: 'init-complete', success: true });
      broadcastToUI({ type: 'init-complete', success: true });
    }).catch((err: any) => {
      const error = err.stack || err.message || String(err);
      sendToExtension({ type: 'init-complete', success: false, error });
      broadcastToUI({ type: 'init-complete', success: false, error });
    }).finally(() => {
      starting = null;
    });
    return starting;
  }

  function close(): void {
    unwatchTraps();
    void packageDataWatcher?.close();
    renderInputChanges.dispose();
  }

  // The project's packages' kinds of document are file kinds before the first request.
  packages.syncPackageFileKinds();

  return {
    api,
    fluidCadServer,
    projectConfig,
    handleExtensionMessage,
    noteProjectFileEvent,
    currentFile: renders.currentFile,
    syncPackageData: packages.syncPackageData,
    noteKernelDownload,
    start,
    close,
  };
}
