/**
 * The editor's HTTP surface. Kept out of `ui/src/api.ts` (already ~3.6k lines
 * of modeling calls) so the editor stays one feature in one folder
 * (`feedback_split_files_for_organization`).
 */

const JSON_HEADERS = { 'Content-Type': 'application/json' };

export type FileKind = 'model' | 'source' | 'other';

export type WorkspaceFileEntry = {
  /** Workspace-relative, forward slashes. */
  path: string;
  absPath: string;
  kind: FileKind;
  size: number;
  mtimeMs: number;
};

export type FileContents = WorkspaceFileEntry & { content: string };

export type EngineTypeFile = { uri: string; content: string };

export type EngineSymbolEntry = { name: string; module: string };

export type EngineTypesPayload = {
  version: string;
  files: EngineTypeFile[];
  /** Symbol→module table for auto-import completions; absent on older servers. */
  symbols?: EngineSymbolEntry[];
  bytes: number;
};

/** `GET /api/packages/types`: the pinned packages' sources, for the language service. */
export type PackageTypesPayload = {
  /** Which packages, where, with which contents: the files are registered again only when it changes. */
  key: string;
  files: EngineTypeFile[];
  bytes: number;
};

/**
 * Every route here answers `{ error }` with a non-2xx on refusal — a traversal
 * attempt is a 403, a missing file a 404. Callers that can act on the reason
 * get it; the rest treat null as "couldn't".
 */
export class FileRequestError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = 'FileRequestError';
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    let message = `${res.status} ${res.statusText}`;
    try {
      const body = await res.json();
      if (typeof body?.error === 'string') {
        message = body.error;
      }
    } catch {
      // Non-JSON error body — the status line is all we have.
    }
    throw new FileRequestError(res.status, message);
  }
  return (await res.json()) as T;
}

function post<T>(url: string, body: unknown): Promise<T> {
  return request<T>(url, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body) });
}

export type WorkspaceListing = {
  workspacePath: string;
  files: WorkspaceFileEntry[];
  /** Every folder, workspace-relative — including empty ones, which no file path implies. */
  folders: string[];
  truncated: boolean;
};

export function listWorkspaceFiles(): Promise<WorkspaceListing> {
  return request('api/files/tree');
}

/**
 * One kind of workspace file, as `GET /api/file-kinds` lists it
 * (`server/src/file-kinds.ts`): the suffix the server knows it by, what it
 * is to the workspace, and — a document — the panel opening it opens.
 */
export type FileKindInfo = {
  /** Unique: `part`, `params`, a package's `@acme/nest:job`. */
  id: string;
  /** What a file of the kind ends in, and what a new one is named with. */
  suffix: string;
  /** Other suffixes read as the same kind: the part's legacy `.fluid.js`. */
  aliases?: string[];
  /** `model` renders as the scene; `document` opens its panel; `module` is imported source. */
  role: 'model' | 'document' | 'module';
  sceneKind?: 'part' | 'assembly';
  /** What one file of the kind is called, as at the start of a sentence: "Part", "Global params". */
  title: string;
  /** The panel a document opens (`parameters` is the Parameters column). */
  panel?: string;
  workbench?: string;
  subject?: 'import' | 'field' | 'none';
  /** A new file of the kind starts from a template: quick-open offers to create one from a bare name. */
  template: boolean;
};

/**
 * A package's kind of document the server does not use, and why: another
 * package opens its suffix, or its package can't be used here.
 */
export type FileKindRefusal = { id: string; suffix: string; title: string; package: string; reason: string };

/** The kinds of file the workspace knows by suffix, and the packages' kinds it leaves unused. */
export function fetchFileKinds(): Promise<{ kinds: FileKindInfo[]; refused?: FileKindRefusal[] }> {
  return request('api/file-kinds');
}

/**
 * Where a document's tab opens it: the server finds the model the document
 * is about, its subject (`DocumentSubjects`), and renders it as the scene
 * unless it is on screen already. `subject` is null when there is none: the
 * scene stays as it is.
 */
export function openDocumentFile(path: string): Promise<{ success: boolean; path: string; absPath: string; subject: { path: string; absPath: string } | null }> {
  return post('api/files/open', { path });
}

export function readWorkspaceFile(path: string): Promise<FileContents> {
  return request(`api/files/read?path=${encodeURIComponent(path)}`);
}

export function writeWorkspaceFile(path: string, content: string): Promise<WorkspaceFileEntry> {
  return post('api/files/write', { path, content });
}

export type BinaryWriteResult = { path: string; absPath: string; size: number };

/**
 * Put a binary file (base64) on disk — a sketch's reference picture. With
 * `ifExists: 'unique'` an existing file is kept and the new one lands
 * beside it under a numbered name; the result says where it went.
 */
export function writeWorkspaceBinaryFile(
  path: string,
  data: string,
  ifExists: 'replace' | 'unique' = 'replace',
): Promise<BinaryWriteResult> {
  return post('api/files/write-binary', { path, data, ifExists });
}

/** The URL that serves a workspace file's bytes (absolute or workspace-relative path). */
export function rawWorkspaceFileUrl(path: string): string {
  return `api/files/raw?path=${encodeURIComponent(path)}`;
}

/** Render this file as the current model — the scene follows. */
export function openWorkspaceFile(path: string): Promise<{ success: boolean; absPath: string }> {
  return post('api/files/open', { path });
}

/** The tab for `path` closed with no model tab left; the scene empties if it was showing it. */
export function closeWorkspaceFile(path: string): Promise<{ success: boolean; absPath: string }> {
  return post('api/files/close', { path });
}

export function createWorkspaceFile(path: string, content = ''): Promise<WorkspaceFileEntry> {
  return post('api/files/create', { path, content });
}

/** Create an empty folder; one that already exists is left as is. */
export function createWorkspaceFolder(path: string): Promise<{ success: boolean; path: string; absPath: string }> {
  return post('api/files/mkdir', { path });
}

export type SpecifierReplacement = { from: string; to: string };

/** One importer the server re-pointed at a renamed file. */
export type ImportUpdate = {
  /** Workspace-relative, as of after the rename. */
  path: string;
  absPath: string;
  content: string;
  replacements: SpecifierReplacement[];
  /** The disk's mtime after the write; null when an unsaved buffer was rewritten and the disk left alone. */
  mtimeMs: number | null;
};

export type ImportUpdateResult = {
  updated: ImportUpdate[];
  /** Importers still naming the old file, and why each was left. */
  skipped: { path: string; reason: string }[];
  /** The workspace listing hit its cap, so an importer past it went unchecked. */
  truncated: boolean;
};

export type RenameResult = WorkspaceFileEntry & { from: string; imports?: ImportUpdateResult };

export type RenameOptions = {
  /** Re-point every workspace importer at the new name. */
  updateImports?: boolean;
  /**
   * Unsaved texts by workspace-relative path. The server rewrites these from
   * the text given and returns the result instead of writing over the file.
   */
  buffers?: Record<string, string>;
};

export function renameWorkspaceFile(path: string, newPath: string, options: RenameOptions = {}): Promise<RenameResult> {
  return post('api/files/rename', { path, newPath, ...options });
}

export function deleteWorkspaceFile(path: string): Promise<{ success: boolean }> {
  return post('api/files/delete', { path });
}

export type WorkspaceEditorState = {
  /** Open tab paths, workspace-relative, in strip order. */
  openTabs: string[];
  activeTab: string | null;
};

/**
 * Which files were open last time. Per-workspace rather than in global
 * preferences: it describes the project, not the window.
 */
export function fetchWorkspaceEditorState(): Promise<WorkspaceEditorState> {
  return request('api/workspace/editor-state');
}

export function saveWorkspaceEditorState(state: WorkspaceEditorState): Promise<WorkspaceEditorState> {
  return post('api/workspace/editor-state', state);
}

/** The running engine's `.d.ts` files, for the language service. */
export function fetchEngineTypes(): Promise<EngineTypesPayload> {
  return request('api/engine/types');
}

/** The declarations of the OpenCascade binding the engine runs on — raw OpenCascade's types (about 2 MB). */
export function fetchOcctTypes(): Promise<EngineTypesPayload> {
  return request('api/engine/types/occt');
}

/** The pinned packages' `.js` (and `.d.ts`) files, under `file:///node_modules/@scope/name/…`. */
export function fetchPackageTypes(): Promise<PackageTypesPayload> {
  return request('api/packages/types');
}

/**
 * Settle a server-dispatched editor action. `apply-feature-edit` acks through
 * `POST /api/code/apply-feature` like every host; this is the channel for
 * `undo`/`redo`, which have no transform round-trip of their own, and for
 * `update-sketch-positions`, whose round-trip carries no editId.
 */
export function ackEdit(editId: string, error?: string): Promise<{ success: boolean }> {
  return post('api/editor/ack', { editId, error });
}
