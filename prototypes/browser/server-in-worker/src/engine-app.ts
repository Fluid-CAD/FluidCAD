// The composition root the browser would have: what server/src/index.ts does
// for these routers, without its process, sockets, watchers and packages.
import { FluidCadServer, sceneFactFields, sceneStopFields, sceneUnitFields } from '../../../../server/src/fluidcad-server/index.ts';
import type { SceneRenderedData } from '../../../../server/src/fluidcad-server/index.ts';
import { CompileErrors } from '../../../../server/src/fluidcad-server/compile-errors.ts';
import { createServerCore } from '../../../../server/src/server-core.ts';
import { attachEditorHostTransport } from '../../../../server/src/editor-host-transport.ts';
import { HostRegistry } from '../../../../server/src/host-registry.ts';
import { FeatureEditDispatcher } from '../../../../server/src/edit-dispatch.ts';
import { DirtyBufferState } from '../../../../server/src/routes/editor.ts';
import { createRenderRouter, type LiveRenderOptions, type RenderOutcome } from '../../../../server/src/routes/render.ts';
import { createSketchEditsRouter } from '../../../../server/src/routes/sketch-edits.ts';
import { createApplyFeatureRouter } from '../../../../server/src/routes/apply-feature/index.ts';
import { createExportRouter } from '../../../../server/src/routes/export.ts';
import { createScreenshotRouter } from '../../../../server/src/routes/screenshot.ts';
import { createSceneRouter } from '../../../../server/src/routes/scene.ts';
import { Router } from './transport/router.ts';
import { FakeSceneHost } from './fake-scene-host.ts';

export async function createEngineApp(projectPath: string) {
  const engine = new FluidCadServer(new FakeSceneHost());
  const core = createServerCore(undefined as never, { meshRefs: false });
  const hosts = new HostRegistry(() => false);
  const sendToHost = (message: any) => hosts.send(message);
  const dispatcher = new FeatureEditDispatcher(engine, sendToHost);
  const dirtyBufferState = new DirtyBufferState();
  attachEditorHostTransport({ core, hosts, dispatcher, dirtyBufferState });

  // index.ts holds this as module-level state and functions (`runLiveRender`,
  // `emitSuccess`, `emitCompileError`): a shortened copy, because nothing
  // can import it from there.
  let renderVersion = 0;
  const runLiveRender = async (fileName: string, code: string, { changes }: Partial<LiveRenderOptions> = {}): Promise<RenderOutcome> => {
    const startedAt = performance.now();
    const version = ++renderVersion;
    core.broadcastToUI({ type: 'render-version', version, state: 'start' });
    const durationMs = () => Math.round(performance.now() - startedAt);
    try {
      const data: SceneRenderedData | null = await engine.updateLiveCode(fileName, code, changes ? { changes: true } : undefined);
      if (version !== renderVersion) { return { state: 'superseded', version, durationMs: durationMs() }; }
      if (!data) { return { state: 'no-scene-manager', version, durationMs: durationMs() }; }
      engine.setCompileError(null);
      core.broadcastToUI({
        type: 'scene-rendered', result: data.result, absPath: data.absPath, sceneKind: data.sceneKind, ...sceneUnitFields(data),
        ...sceneStopFields(data), breakpointHit: data.breakpointHit, params: data.params, properties: data.properties,
        objectWarnings: data.objectWarnings, ...sceneFactFields(data),
      });
      core.broadcastToUI({ type: 'render-version', version, state: 'end', absPath: data.absPath });
      const outcome = { version, absPath: data.absPath, durationMs: durationMs(), ...(data.changes ? { changes: data.changes } : {}) };
      return data.objectErrors.length > 0 ? { state: 'build-error', ...outcome, objectErrors: data.objectErrors } : { state: 'rendered', ...outcome };
    } catch (error) {
      const compileError = CompileErrors.describe(fileName, error, engine.getPackageProblems());
      engine.setCompileError(compileError);
      core.broadcastToUI({ type: 'render-version', version, state: 'error', absPath: fileName });
      return { state: 'compile-error', version, durationMs: durationMs(), compileError };
    }
  };

  const app = Router();
  app.use('/api', createRenderRouter(runLiveRender, core.awaitLatestSceneApplied));
  app.use('/api', createSketchEditsRouter(engine, sendToHost, projectPath, dispatcher));
  app.use('/api', createApplyFeatureRouter(engine, sendToHost, { dispatcher }));
  app.use('/api', createExportRouter(engine, projectPath));
  app.use('/api', createScreenshotRouter(core.requestScreenshot));
  app.use('/api', createSceneRouter(engine, core.getLastCameraState));

  await engine.init(projectPath);
  core.broadcastToUI({ type: 'init-complete', success: engine.describeMissingEngine() === null });
  return { app, core, engine };
}
