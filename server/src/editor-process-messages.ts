import { Bytes } from './bytes.ts';
import type { FeatureEditDispatcher } from './edit-dispatch.ts';
import { broadcastEditorCapabilities } from './editor-host-transport.ts';
import type { EngineHealth } from './engine-health.ts';
import { isParamsFile } from './file-kind.ts';
import type { PageWriteLedger } from './files/page-write-ledger.ts';
import type { FluidCadServer } from './fluidcad-server/index.ts';
import type { HostRegistry, HostSend } from './host-registry.ts';
import type { LiveRenders } from './live-renders.ts';
import { PackageRoots } from './packages/package-roots.ts';
import type { DirtyBufferState } from './routes/editor.ts';
import type { ServerCore } from './server-core.ts';
import { importFileProject, type ExportPosesSource, type ServerToUIMessage } from './ws-protocol.ts';
import { describeOcException } from '../../lib/dist/index.js';
import { STANDARD_PLANES, isStandardPlane } from '../../lib/dist/math/plane.js';

export interface EditorProcessMessagesDeps {
  projectPath: string;
  fluidCadServer: FluidCadServer;
  renders: LiveRenders;
  core: ServerCore;
  hosts: HostRegistry;
  editDispatcher: FeatureEditDispatcher;
  dirtyBufferState: DirtyBufferState;
  engineHealth: EngineHealth;
  /** What the page wrote to disk, whose echo from the host's watcher is no edit. */
  pageWrites: PageWriteLedger;
  sendToExtension: HostSend;
  broadcastToUI: (msg: ServerToUIMessage) => void;
}

/**
 * Answers the messages of an editor host in another process
 * (`ExtensionToServerMessage`), whatever brings them. The page's own editor
 * has the routes and `editor-host-transport.ts` instead.
 */
export function createEditorProcessMessages(deps: EditorProcessMessagesDeps): (msg: any) => Promise<void> {
  const { projectPath, fluidCadServer, renders, core, hosts, editDispatcher, dirtyBufferState, engineHealth, pageWrites, sendToExtension, broadcastToUI } = deps;

  return async function handleExtensionMessage(msg: any): Promise<void> {
    try {
      switch (msg.type) {
        case 'process-file': {
          await renders.processFile(msg.filePath);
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
          if (PackageRoots.isManaged(msg.fileName, projectPath)) {
            break;
          }
          // The CLI watcher announcing a params file the project watcher has
          // already folded in (`ParamsDiskEdits`): the buffer is this text.
          if (isParamsFile(msg.fileName) && fluidCadServer.getLiveBuffer(msg.fileName) === msg.code) {
            break;
          }
          await renders.runLiveRender(msg.fileName, msg.code, { keepCurrent: msg.keepCurrent === true });
          break;
        }

        case 'rollback': {
          await renders.rollback(msg.fileName, msg.index);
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
              const data = Bytes.toBase64(typeof result.data === 'string' ? Bytes.ofText(result.data) : result.data);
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
  };
}
