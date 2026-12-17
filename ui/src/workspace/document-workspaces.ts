import type { WorkspaceDocumentKind, WorkspaceHost } from './workspace-host';

/** A document's kind as the page reads it (`FileKinds` of the editor): its workspace, and how a file of it names its model. */
export type DocumentWorkspaceKind = WorkspaceDocumentKind & { readonly id: string };

/**
 * What a workspace a package's document opened is shown with
 * (workspace-panels-plan WP 4.3, step 7): the document, and the model it is
 * about, each as a path from the project's root; `subject` null when the
 * document names no model that could be found. A frame is never told an
 * absolute path.
 */
export type DocumentShowArgs = { document: string; subject: string | null };

/** What {@link DocumentWorkspaces} needs of the page. */
export type DocumentWorkspacesDeps = {
  host: Pick<WorkspaceHost, 'openForDocument' | 'leaveDocument' | 'updateDocument' | 'documentPath'>;
  /** `absPath` from the project's root, with forward slashes; null for a file outside it, or while the root is not known. */
  relativePath(absPath: string): string | null;
  /**
   * The server finds the model the document is about and renders it as the
   * scene unless it is on screen already (`POST /api/files/open`): the
   * document's and the subject's paths from the project's root, the
   * subject null when there is none.
   */
  openSubject(absPath: string): Promise<DocumentShowArgs>;
  /** Whether the workspace is a package's, in a sandboxed frame, which is told paths from the project's root. */
  isFramed(workspaceId: string): boolean;
};

/**
 * The page's side of a document's tab (`EditorSurfaceDeps.onOpenDocument`):
 * the kind's workspace opens on the file, and for a document about a model the
 * server renders that model first.
 *
 * - A kind about no model (`subject` `none`: an `.html` page, a package's
 *   nesting job) opens its workspace at once, in the model's place
 *   (`WorkspaceHost.openForDocument`). A package's workspace is shown the
 *   document's path from the project's root and no subject; the host's own
 *   workspaces what the host gives them.
 * - A kind about a model (`import`, `field`) asks the server for the model
 *   ({@link DocumentWorkspacesDeps.openSubject}), which renders it, and then
 *   opens its workspace beside the model, shown {@link DocumentShowArgs}. The
 *   model stays where it was when none is found, and the workspace is told so.
 *   The file changing on disk while its tab stays active (the workspace wrote
 *   another model into it) finds the model again.
 *
 * Only the last activation counts: a tab left, or another activated, before
 * the server answered opens nothing.
 */
export class DocumentWorkspaces {
  /** Counts activations, departures and changes: an answer for an older one is dropped. */
  private ticket = 0;
  /** The document whose tab is active, whatever its kind; null while none is. */
  private current: { absPath: string; kind: DocumentWorkspaceKind } | null = null;
  /** The server is being asked for {@link current}'s model. */
  private pending = false;

  constructor(private readonly deps: DocumentWorkspacesDeps) {}

  /** Whether a document of the kind is about a model. */
  static isAboutModel(kind: Pick<WorkspaceDocumentKind, 'subject'>): boolean {
    return kind.subject === 'import' || kind.subject === 'field';
  }

  /**
   * A document's tab became active. Answers whether its workspace took the
   * model's place at once (a kind about no model whose workspace is the host's,
   * of the full slot): the tab is then the one the main area shows.
   */
  open(absPath: string, kind: DocumentWorkspaceKind): boolean {
    const ticket = ++this.ticket;
    const before = this.current?.kind.workspace;
    this.current = { absPath, kind };
    this.pending = false;
    if (!DocumentWorkspaces.isAboutModel(kind)) {
      if (kind.workspace === undefined || !this.deps.isFramed(kind.workspace)) {
        return this.deps.host.openForDocument(kind, absPath);
      }
      const document = this.deps.relativePath(absPath);
      if (document === null) {
        // A package's workspace is told no file it can't be told the path of.
        this.deps.host.leaveDocument();
        return false;
      }
      return this.deps.host.openForDocument(kind, absPath, { document, subject: null } satisfies DocumentShowArgs);
    }
    if (before !== kind.workspace) {
      // Another kind's workspace goes at once; one of the same kind stays open until it is told the new file.
      this.deps.host.leaveDocument();
    }
    void this.find(ticket, 'open');
    return false;
  }

  /** The document's tab is no longer active: its workspace closes, and an answer on its way opens nothing. */
  leave(): void {
    this.ticket += 1;
    this.current = null;
    this.pending = false;
    this.deps.host.leaveDocument();
  }

  /**
   * The packages' workspaces were put on the page (the workspace catalog read): the
   * active document whose package workspace was not there yet when its tab
   * became active (the page still loading) opens it now.
   */
  workspacesChanged(): void {
    const current = this.current;
    if (current && !this.pending && current.kind.workspace !== undefined && this.deps.isFramed(current.kind.workspace)
      && this.deps.host.documentPath !== current.absPath) {
      this.open(current.absPath, current.kind);
    }
  }

  /**
   * A file changed on disk: the active document about a model finds its
   * model again, and its workspace is told what changed. A workspace the user
   * closed stays closed.
   */
  fileChanged(absPath: string): void {
    const current = this.current;
    if (current?.absPath === absPath && DocumentWorkspaces.isAboutModel(current.kind)) {
      void this.find(++this.ticket, 'update');
    }
  }

  /**
   * Ask the server for the active document's model, then open its workspace on
   * it (`open`), or tell the workspace the document holds what changed
   * (`update`).
   */
  private async find(ticket: number, how: 'open' | 'update'): Promise<void> {
    const current = this.current;
    if (!current) {
      return;
    }
    this.pending = true;
    let args: DocumentShowArgs | null;
    try {
      args = await this.deps.openSubject(current.absPath);
    } catch {
      const document = this.deps.relativePath(current.absPath);
      args = document === null ? null : { document, subject: null };
    }
    if (ticket !== this.ticket) {
      return;
    }
    this.pending = false;
    if (args === null) {
      this.deps.host.leaveDocument();
      return;
    }
    if (how === 'update' && this.deps.host.documentPath === current.absPath) {
      this.deps.host.updateDocument(current.absPath, args);
      return;
    }
    this.deps.host.openForDocument(current.kind, current.absPath, args);
  }
}
