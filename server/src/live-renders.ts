import type { EngineHealth } from './engine-health.ts';
import { detectKind, isDocumentFile, isParamsFile, type FluidScriptKind } from './file-kind.ts';
import { CompileErrors } from './fluidcad-server/compile-errors.ts';
import { hostSceneRendered, pageSceneRendered, sceneFactFields, scenePanelFields, scenePreviewFields, sceneStopFields } from './fluidcad-server/index.ts';
import type { FluidCadServer, SceneRenderedData } from './fluidcad-server/index.ts';
import type { GlobalParamCatalog } from './global-params/catalog.ts';
import type { HostSend } from './host-registry.ts';
import { normalizePath } from './normalize-path.ts';
import type { LengthUnit } from './project-config.ts';
import type { LiveRenderOptions, RenderOutcome } from './routes/render.ts';
import type { CompileError, SerializedAssembly, ServerToUIMessage } from './ws-protocol.ts';
import { KernelTraps } from '../../lib/dist/index.js';
import { platform } from '../../lib/dist/platform/index.js';

export interface LiveRendersDeps {
  fluidCadServer: FluidCadServer;
  engineHealth: EngineHealth;
  globalParamCatalog: GlobalParamCatalog;
  /** To the editor host in the process that started this one, which hears of every scene; the page's own editor does as a page. */
  sendToExtension: HostSend;
  broadcastToUI: (msg: ServerToUIMessage) => void;
  /** The unit of a file that states none, read at each call. */
  projectUnitNow: () => LengthUnit;
  /** A params file's text changed: the catalog, and the pages, follow. */
  noteParamsFileChange: (absPath: string) => Promise<void>;
  /** The engine's start while it goes on, null before and after. */
  starting: () => Promise<void> | null;
}

/**
 * The renders of the model on screen, whoever asks for them, and what the
 * pages and the editor host are told of each. They share one counter: a
 * render that a later one has overtaken by the time it is done says nothing.
 *
 * One asked for while the engine starts waits for it. Pages and editor hosts
 * are answered from the first moment, and without an engine a render would
 * say that the project has none. It is announced only then too: a page takes
 * its "Loading" away once the engine has started.
 */
export interface LiveRenders {
  runLiveRender(fileName: string, code: string, options?: Partial<LiveRenderOptions>): Promise<RenderOutcome>;
  processFile(filePath: string): Promise<void>;
  /** Render the model on screen again, from its buffer or its file; nothing without one. */
  renderCurrentFile(): Promise<void>;
  /** Show the scene of `fileName` as it was after its row `index`. */
  rollback(fileName: string, index: number): Promise<void>;
  closeFile(absPath: string): void;
  /** The file was removed or renamed away: its buffer and its last scene are not those of a file made there later. */
  forgetFile(absPath: string): void;
  /** The file on screen, as it was named when it was opened; null when none is. */
  currentFile(): string | null;
  /** The newest render's version. */
  version(): number;
  /** Take the next version, for a render made elsewhere: every earlier one is overtaken. */
  nextVersion(): number;
}

export function createLiveRenders(deps: LiveRendersDeps): LiveRenders {
  const { fluidCadServer, engineHealth, globalParamCatalog, sendToExtension, broadcastToUI, projectUnitNow, noteParamsFileChange, starting } = deps;
  let currentFile: string | null = null;
  let renderVersion = 0;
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
    drawing?: SceneRenderedData['drawing'];
    /** The render's facts, replayed with a compile error: the scene on screen is still this one. */
    facts?: string[];
  }>();

  /**
   * Broadcast a completed render. `fitView` rides along to the pages only —
   * see `UISceneRenderedMessage.fitView`; the editor hosts never move a camera.
   */
  function emitSuccess(version: number, data: SceneRenderedData, { fitView = false }: { fitView?: boolean } = {}) {
    const { absPath, sceneKind, unit, declaredUnit, result, breakpointHit, assembly, drawing, properties, objectWarnings } = data;
    // A rollback re-emitting an assembly preview's scene: the pages see it as
    // the preview's; the editor hosts, whose code it isn't, never do, and an
    // error replay keeps showing the file's own last scene.
    const preview = data.preview !== undefined;
    if (!preview) {
      lastSceneByFile.set(absPath, { result, ...sceneStopFields(data), sceneKind, unit, declaredUnit, assembly, drawing, ...sceneFactFields(data) });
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
      sendToExtension(hostSceneRendered(data));
    }
    broadcastToUI({
      ...pageSceneRendered(data),
      breakpointHit,
      ...scenePanelFields({ params, properties, configurations: data.configurations }),
      objectWarnings,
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
    const drawing = prev?.drawing;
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
      ...(drawing ? { drawing } : {}),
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
      ...(drawing ? { drawing } : {}),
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
    // A host-applied cross-file edit (the mate dialog writing a connector()
    // into a PART file while the assembly is viewed) marks its live-update
    // keepCurrent: the updated file folds in as a dependency and the CURRENT
    // file re-renders, instead of the viewport switching to the edited file.
    const dependency = (keepCurrent || paramsFile) && currentFile !== null && fileName !== currentFile;
    const switches = !dependency && fileName !== currentFile;
    if (switches) {
      currentFile = fileName;
    }
    const start = starting();
    if (start) {
      await start;
    }
    broadcastToUI({ type: 'render-version', version: myVersion, state: 'start' });
    // Another model may have been opened, or this one closed, while it waited.
    if (switches && currentFile === fileName) {
      broadcastToUI({ type: 'processing-file' });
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
    currentFile = filePath;
    const start = starting();
    if (start) {
      await start;
      // Another model was opened meanwhile, or this one closed again.
      if (currentFile !== filePath) { return; }
    }
    broadcastToUI({ type: 'render-version', version: myVersion, state: 'start' });
    broadcastToUI({ type: 'processing-file' });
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

  function forgetFile(absPath: string): void {
    lastSceneByFile.delete(normalizePath(absPath));
    fluidCadServer.forgetFile(absPath);
  }

  async function renderCurrentFile(): Promise<void> {
    const fileName = currentFile;
    if (fileName === null) {
      return;
    }
    const code = fluidCadServer.getLiveBuffer(fileName)
      ?? await platform.files.readTextLater(fileName).catch((): null => null);
    if (code !== null) {
      await runLiveRender(fileName, code);
    }
  }

  async function rollback(fileName: string, index: number): Promise<void> {
    const myVersion = ++renderVersion;
    broadcastToUI({ type: 'render-version', version: myVersion, state: 'start' });
    const data = await fluidCadServer.rollback(fileName, index);
    if (data) {
      await engineHealth.explain(data);
    }
    if (myVersion !== renderVersion) { return; }
    if (data) {
      emitSuccess(myVersion, data);
    }
  }

  return {
    runLiveRender,
    processFile,
    renderCurrentFile,
    rollback,
    closeFile,
    forgetFile,
    currentFile: () => currentFile,
    version: () => renderVersion,
    nextVersion: () => ++renderVersion,
  };
}
