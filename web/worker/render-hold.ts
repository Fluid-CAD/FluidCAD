import type { Connection } from '../../server/src/connections.ts';
import { isFluidScriptFile } from '../../server/src/file-kind.ts';
import type { ProjectFileEvent } from '../../server/src/files/project-watcher.ts';
import type { RouteCall, RouteReply } from '../../server/src/http/dispatch.ts';
import { PackageData } from '../../server/src/packages/package-data.ts';
import type { UIRenderHeldMessage } from '../../server/src/ws-protocol.ts';

export interface RenderHoldOptions {
  /** The project's folder. */
  root: string;
  /** The model to render first, absolute, if there is one. */
  opening: string | null;
  /** Loads the engine, and then renders `file` where one is given. */
  start(file: string | null): Promise<void>;
  onReleased(): void;
}

/**
 * Keeps an engine from running any of the project's code. It has the place
 * of one the user stopped, and the code that hung that one would hang it as
 * well. It answers what needs no model, so files are read and saved; it goes
 * on when a model is edited, when a file of the project changes, or when the
 * user asks.
 *
 * To the page a held engine says which model it would render
 * (`render-held`), so that the editor has a file to edit.
 */
export class RenderHold {
  private readonly connections = new Set<Connection>();
  private file: string | null;
  private started: Promise<void> | null = null;

  constructor(private readonly options: RenderHoldOptions) {
    this.file = options.opening;
  }

  get isOver(): boolean {
    return this.started !== null;
  }

  /** Tells the page behind `connection`. */
  greet(connection: Connection): void {
    if (this.isOver) {
      return;
    }
    this.connections.add(connection);
    connection.onClose(() => this.connections.delete(connection));
    this.tell(connection);
  }

  /** The user asks for the model. */
  release(): Promise<void> {
    return this.go(this.file);
  }

  /**
   * A file changed. That the model which hung was saved as it is changes
   * nothing: an edit of it is rendered as it is typed. Nor is it an edit when
   * a package's workspace keeps its data, which it may do by itself.
   */
  noteFile({ absPath, path }: ProjectFileEvent, isFromOutside: boolean): void {
    if (!this.isOver && (isFromOutside || (absPath !== this.file && !path.startsWith(`${PackageData.DIR}/`)))) {
      void this.go(this.file);
    }
  }

  /** What `call` is answered in the engine's place, or null once the engine may answer it itself. */
  async before(call: RouteCall): Promise<RouteReply | null> {
    const route = call.method === 'POST' ? call.url.split('?')[0] : null;
    if (route === '/api/render') {
      // The text of the model comes with it. Of anything else a model is made with, the model is needed too.
      const isModel = isFluidScriptFile(String(RenderHold.bodyOf(call).filePath ?? ''));
      await this.go(isModel ? null : this.file);
    } else if (route === '/api/files/open') {
      const path = String(RenderHold.bodyOf(call).path ?? '');
      if (!this.isOver && isFluidScriptFile(path)) {
        return this.look(path);
      }
      await this.started;
    }
    return null;
  }

  private go(file: string | null): Promise<void> {
    if (this.started === null) {
      this.connections.clear();
      this.started = this.options.start(file);
      this.options.onReleased();
    }
    return this.started;
  }

  /** Another model is the one to render. A page opens the tabs it had by itself, so this is not yet to be taken for a wish. */
  private look(path: string): RouteReply {
    this.file = path.startsWith('/') ? path : `${this.options.root}/${path}`;
    this.connections.forEach((connection) => this.tell(connection));
    return {
      status: 200,
      headers: { 'content-type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ success: true, path: this.file.slice(this.options.root.length + 1), absPath: this.file }),
    };
  }

  private tell(connection: Connection): void {
    const message: UIRenderHeldMessage = { type: 'render-held', absPath: this.file };
    connection.send(JSON.stringify(message));
  }

  private static bodyOf({ body }: RouteCall): { path?: unknown; filePath?: unknown } {
    try {
      return JSON.parse(typeof body === 'string' ? body : new TextDecoder().decode(body ?? undefined)) ?? {};
    } catch {
      // The route says what is wrong with it.
      return {};
    }
  }
}
