// Keeps every request of the page to its engine on the one seam that carries
// them, whatever is behind it.
//
//   npx tsx scripts/engine-requests.ts            lists what goes past it
//
// `ui/src` asks its engine through `engineFetch`, and hears it through
// `engineTransport().openStream()` (`ui/src/engine-transport`): a page whose
// engine runs in a worker has no server that would answer anything else. So
// what opens a connection by itself — `fetch`, a WebSocket, an EventSource,
// an XMLHttpRequest, a beacon — is only for the files listed here, each for
// its reason.

import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import ts from 'typescript';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** File → what it opens a connection with. */
export type Connections = Record<string, string[]>;

export class EngineRequests {
  private static readonly SOURCES = 'ui/src';

  /** The files that may, and with what. */
  static readonly ALLOWED: Connections = {
    // The seam itself, over HTTP.
    'ui/src/engine-transport/http-engine-transport.ts': ['WebSocket', 'fetch'],
    // The declarations that lie beside the page, where the engine has no route for them.
    'ui/src/editor/editor-api.ts': ['fetch'],
    // The start screen talks to the launcher, before there is an engine.
    'ui/src/start/http-host.ts': ['EventSource', 'fetch'],
    // The agent's events: the agent runs only where there is a server.
    'ui/src/ui/chat/chat-client.ts': ['EventSource'],
  };

  private static readonly GLOBALS = new Set(['fetch', 'WebSocket', 'EventSource', 'XMLHttpRequest', 'sendBeacon']);

  /** Every file of the page that opens a connection, with what. */
  static scan(): Connections {
    const found: Connections = {};
    for (const file of EngineRequests.sourcesIn(EngineRequests.SOURCES).sort()) {
      const used = EngineRequests.connectionsOf(file, fs.readFileSync(path.join(REPO_ROOT, file), 'utf8'));
      if (used.length > 0) {
        found[file] = used;
      }
    }
    return found;
  }

  /** What `source`, the text of `file`, opens connections with, sorted. */
  static connectionsOf(file: string, source: string): string[] {
    const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.ESNext, true);
    const found = new Set<string>();
    const visit = (node: ts.Node): void => {
      const opened = EngineRequests.opened(node);
      if (opened !== null) {
        found.add(opened);
      }
      ts.forEachChild(node, visit);
    };
    visit(parsed);
    return [...found].sort();
  }

  /** What `found` holds that `allowed` does not. */
  static missingFrom(allowed: Connections, found: Connections): Connections {
    const out: Connections = {};
    for (const [file, used] of Object.entries(found)) {
      const missing = used.filter((what) => !(allowed[file] ?? []).includes(what));
      if (missing.length > 0) {
        out[file] = missing;
      }
    }
    return out;
  }

  /**
   * The connection a node opens: a call or a construction of one of the
   * globals, or `fetch` handed on to be called by another. A method or a
   * property of that name is somebody's own, but for the page's (`window.fetch`).
   */
  private static opened(node: ts.Node): string | null {
    if (!ts.isIdentifier(node) || !EngineRequests.GLOBALS.has(node.text)) {
      return null;
    }
    const { parent } = node;
    if (ts.isPropertyAccessExpression(parent) && parent.name === node) {
      return ['window', 'globalThis', 'self', 'navigator'].includes(parent.expression.getText()) && EngineRequests.isUsed(parent) ? node.text : null;
    }
    return EngineRequests.isUsed(node) ? node.text : null;
  }

  /** Whether an expression is called, constructed or passed as a value: not a type, a declaration, or a constant read off it (`WebSocket.OPEN`). */
  private static isUsed(node: ts.Expression): boolean {
    const { parent } = node;
    if (ts.isCallExpression(parent) || ts.isNewExpression(parent)) {
      return true;
    }
    return (ts.isVariableDeclaration(parent) || ts.isPropertyAssignment(parent) || ts.isParameter(parent) || ts.isPropertyDeclaration(parent)) && parent.initializer === node
      || ts.isShorthandPropertyAssignment(parent)
      || ts.isBinaryExpression(parent)
      || ts.isConditionalExpression(parent)
      || ts.isArrowFunction(parent) && parent.body === node
      || ts.isReturnStatement(parent);
  }

  private static sourcesIn(dir: string): string[] {
    return fs.readdirSync(path.join(REPO_ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
      const file = `${dir}/${entry.name}`;
      if (entry.isDirectory()) {
        return EngineRequests.sourcesIn(file);
      }
      return entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts') ? [file] : [];
    });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const added = EngineRequests.missingFrom(EngineRequests.ALLOWED, EngineRequests.scan());
  for (const [file, used] of Object.entries(added)) {
    console.error(`${file} uses ${used.join(', ')}: ask the engine through ui/src/engine-transport.`);
  }
  process.exitCode = Object.keys(added).length > 0 ? 1 : 0;
}
