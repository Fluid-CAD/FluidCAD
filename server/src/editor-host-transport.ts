import type { ServerCore } from './server-core.ts';
import type { ServerToUIMessage } from './ws-protocol.ts';
import type { HostRegistry } from './host-registry.ts';
import type { FeatureEditDispatcher } from './edit-dispatch.ts';
import type { DirtyBufferState } from './routes/editor.ts';

/**
 * The in-page editor host's transport. An IPC host talks over `process.send`;
 * the Monaco host in the page talks over the WebSocket it already has, and
 * this is the server side of that.
 *
 * Only three messages need a new pipe. `live-update` doesn't — `POST
 * /api/render` already is that route — and `apply-feature-edit` acks already
 * ride `POST /api/code/apply-feature` for every host.
 */

export interface EditorHostTransportDeps {
  core: ServerCore;
  hosts: HostRegistry;
  dispatcher: FeatureEditDispatcher;
  dirtyBufferState: DirtyBufferState;
  /** Other state a page that connects late is told (the engine's health), sent after the host's capabilities. */
  replay?: (send: (msg: ServerToUIMessage) => void) => void;
}

/**
 * Tell every client what the winning host offers. A `false` is meaningful, not
 * merely absent: it's how the UI turns its history controls off again when the
 * page that was hosting goes away.
 */
export function broadcastEditorCapabilities(core: ServerCore, hosts: HostRegistry): void {
  const capabilities = hosts.effectiveCapabilities();
  core.broadcastToUI({ type: 'editor-capabilities', undoRedo: capabilities?.undoRedo === true });
}

/** The dirty-state source of one page's connection. */
export function uiDirtySource(sessionId: string): string {
  return `ui:${sessionId}`;
}

export function attachEditorHostTransport(deps: EditorHostTransportDeps): void {
  const { core, hosts, dispatcher, dirtyBufferState } = deps;

  // An IPC hello usually lands before the first UI connection (the host forks
  // the server, then opens the viewport), so late joiners get a replay.
  // Nothing is sent when no host ever announced — the UI's default is "no
  // editor", and a server without one must not claim otherwise.
  core.setConnectionHandler((_sessionId, connection) => {
    const capabilities = hosts.effectiveCapabilities();
    if (capabilities) {
      connection.send(JSON.stringify({ type: 'editor-capabilities', ...capabilities }));
    }
    deps.replay?.((msg) => connection.send(JSON.stringify(msg)));
  });

  core.setMessageHandler((sessionId, msg, connection) => {
    switch (msg?.type) {
      case 'editor-hello': {
        hosts.attachUiHost(sessionId, (hostMsg) => {
          if (!connection.isOpen) {
            return false;
          }
          connection.send(JSON.stringify({ type: 'host-message', message: hostMsg }));
          return true;
        });
        hosts.announce('ui', { undoRedo: msg.capabilities?.undoRedo === true });
        broadcastEditorCapabilities(core, hosts);
        break;
      }

      case 'editor-dirty-state': {
        if (Array.isArray(msg.dirtyFiles)) {
          // This page's own set: another tab's unsaved files stay as that tab said.
          dirtyBufferState.setDirtyFiles(
            msg.dirtyFiles.filter((p: unknown): p is string => typeof p === 'string'),
            uiDirtySource(sessionId),
          );
        }
        break;
      }

      case 'edit-ack': {
        if (typeof msg.editId === 'string') {
          dispatcher.settle(msg.editId, typeof msg.error === 'string' ? msg.error : undefined);
        }
        break;
      }
    }
  });

  core.setDisconnectHandler((sessionId) => {
    // The page's unsaved buffers closed with it: they no longer block writes.
    dirtyBufferState.forget(uiDirtySource(sessionId));
    // Only when the page that was hosting went away — an ordinary viewer tab
    // closing must not make the surviving clients rethink their toolbar.
    if (hosts.detachUiHost(sessionId)) {
      broadcastEditorCapabilities(core, hosts);
    }
  });
}
