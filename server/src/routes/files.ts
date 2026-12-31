import path from 'path';
import { platform, type FileStat } from '../../../lib/dist/platform/index.js';
import { Bytes } from '../bytes.ts';
import { Router, type RouteResponse } from '../http/router.ts';
import { listProjectFiles, classifyFile } from '../files/file-tree.ts';
import { isDocumentFile, newFileContent } from '../file-kind.ts';
import { FileKinds } from '../file-kinds.ts';
import { DocumentSubjects } from '../files/document-subjects.ts';
import { resolveProjectFile, ProjectPathError, type ProjectFile } from '../files/project-paths.ts';
import { statOf } from '../files/stat-of.ts';
import { applyImportUpdates, planImportUpdates } from '../files/import-rewriter.ts';
import { PackageRoots } from '../packages/package-roots.ts';
import { ProjectScaffold } from '../project-scaffold.ts';

/**
 * File I/O for the in-page editor. With Monaco in the page there is no editor
 * host holding the buffers, so the server owns the disk — the same way it
 * already owns the engine and the source transforms.
 *
 * Every route resolves its path through {@link resolveProjectFile}, which
 * refuses anything outside `PROJECT_PATH`.
 */

export interface FilesRouterDeps {
  projectPath: string;
  /**
   * Render `absPath` as the current model — the HTTP equivalent of the IPC
   * `process-file` message a host would send.
   */
  openFile(absPath: string): Promise<void>;
  /**
   * The page closed `absPath`'s tab with no model tab left: if the scene was
   * rendered from it, empty the scene. Optional for hosts whose scene is not
   * the page's to close.
   */
  closeFile?(absPath: string): void;
  /**
   * `absPath` is gone from the project (removed, or renamed away): what the
   * server kept of it by path — the editor's last buffer above all — must
   * not be served for a file made under the same name later.
   */
  forgetFile?(absPath: string): void;
  /**
   * The model on screen now, absolute; null when none. A document's subject
   * that is already on screen is not rendered again.
   */
  currentFile?(): string | null;
  /**
   * The page just put `content` on disk at `absPath` (write or create). The
   * server keeps a short ledger of these so the `fluidcad serve` disk
   * watcher's echo of the same bytes is recognised as one, not as an edit.
   */
  onWrite?(absPath: string, content: string): void;
}

/** Text files only: Monaco has nothing to do with a STEP binary. */
const MAX_READ_BYTES = 8 * 1024 * 1024;

/**
 * The binary routes (`files/write-binary`, `files/raw`) carry the sketch
 * reference pictures: a decoded upload is capped well under the JSON body
 * limit, and a served file a little above it so a picture the user put in
 * the folder by hand still loads.
 */
const MAX_BINARY_WRITE_BYTES = 20 * 1024 * 1024;
const MAX_RAW_BYTES = 32 * 1024 * 1024;

/** Content types the raw route labels by extension; anything else is served as a plain byte stream. */
const RAW_CONTENT_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
  '.avif': 'image/avif',
};

/**
 * A sibling path that does not exist yet: `name.png`, then `name-2.png`,
 * `name-3.png`… — the `ifExists: 'unique'` policy of a binary write, so a
 * second upload of `side.png` never clobbers the first.
 */
function uniqueSibling(absPath: string): string {
  if (!platform.files.exists(absPath)) {
    return absPath;
  }
  const dir = path.dirname(absPath);
  const ext = path.extname(absPath);
  const stem = path.basename(absPath, ext);
  for (let n = 2; ; n++) {
    const candidate = path.join(dir, `${stem}-${n}${ext}`);
    if (!platform.files.exists(candidate)) {
      return candidate;
    }
  }
}

/** How many numbered names `files/create` tries with `ifExists: 'unique'` before it gives up: `name-2` to `name-1000`. */
const MAX_NUMBERED_NAMES = 1000;

/**
 * `absPath` numbered `n`, the number before the suffix of the file's kind:
 * `bench.quote.json` → `bench-2.quote.json`, `plate.part.js` →
 * `plate-2.part.js`; before the extension for a file of no kind
 * (`notes.txt` → `notes-2.txt`). The `ifExists: 'unique'` policy of a
 * create, so a document a workspace makes never replaces another.
 */
function numberedSibling(absPath: string, n: number): string {
  const base = path.basename(absPath);
  const kind = FileKinds.of(base);
  const suffix = (kind ? FileKinds.suffixesOf(kind).filter((candidate) => base.endsWith(candidate)) : [])
    .reduce((longest, candidate) => (candidate.length > longest.length ? candidate : longest), '')
    || path.extname(base);
  return path.join(path.dirname(absPath), `${base.slice(0, base.length - suffix.length)}-${n}${suffix}`);
}

function fileInfo(file: ProjectFile, stat: FileStat) {
  return {
    path: file.relPath,
    absPath: file.absPath,
    kind: classifyFile(file.relPath),
    size: stat.size,
    mtimeMs: stat.mtimeMs,
  };
}

/** `buffers` as sent by the page: a plain map of project-relative path → text, anything else ignored. */
function readBuffers(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof value === 'string') {
        out[key] = value;
      }
    }
  }
  return out;
}

/** A document's subject (`relPath`) as the routes name a project file; null when it is none. */
function subjectFile(projectPath: string, relPath: string): ProjectFile | null {
  try {
    return resolveProjectFile(projectPath, relPath);
  } catch {
    return null;
  }
}

/** Answers a thrown `ProjectPathError` with 403 and anything else with 500. */
function respondToError(res: RouteResponse, err: unknown): void {
  if (err instanceof ProjectPathError) {
    res.status(403).json({ error: err.message });
    return;
  }
  res.status(500).json({ error: (err as any)?.message ?? String(err) });
}

/**
 * {@link resolveProjectFile} for a route that writes, renames or deletes:
 * a project copy of an installed package (`packages/@scope/name/<version>/`)
 * and the installer's scratch are inside the project but never the
 * page's to change — installed packages are immutable (K8).
 */
function resolveWritableFile(projectPath: string, requested: unknown): ProjectFile {
  const file = resolveProjectFile(projectPath, requested);
  const owner = PackageRoots.owner(file.absPath, projectPath);
  if (owner) {
    throw new ProjectPathError(PackageRoots.readOnlySentence(owner, file.absPath));
  }
  if (PackageRoots.isManaged(file.absPath, projectPath)) {
    throw new ProjectPathError(`${file.relPath} is the package installer's scratch, which only the installer changes.`);
  }
  return file;
}

export function createFilesRouter(deps: FilesRouterDeps): Router {
  const router = new Router();
  const { projectPath } = deps;

  router.get('/files/tree', (_req, res) => {
    try {
      const { files, folders, truncated } = listProjectFiles(projectPath);
      res.json({ projectPath, files, folders, truncated });
    } catch (err) {
      respondToError(res, err);
    }
  });

  router.get('/files/read', (req, res) => {
    try {
      const file = resolveProjectFile(projectPath, req.query.path);
      const stat = statOf(file.absPath);
      if (stat.kind !== 'file') {
        res.status(400).json({ error: `Not a file: ${file.relPath}` });
        return;
      }
      if (stat.size > MAX_READ_BYTES) {
        res.status(413).json({ error: `${file.relPath} is too large to open in the editor.` });
        return;
      }
      res.json({ ...fileInfo(file, stat), content: platform.files.readText(file.absPath) });
    } catch (err: any) {
      if (err?.code === 'ENOENT') {
        res.status(404).json({ error: 'File not found.' });
        return;
      }
      respondToError(res, err);
    }
  });

  router.post('/files/write', (req, res) => {
    const { content } = req.body ?? {};
    if (typeof content !== 'string') {
      res.status(400).json({ error: 'Invalid request body: content must be a string.' });
      return;
    }
    try {
      const file = resolveWritableFile(projectPath, req.body?.path);
      platform.files.makeDirectory(path.dirname(file.absPath));
      platform.files.write(file.absPath, content);
      deps.onWrite?.(file.absPath, content);
      res.json(fileInfo(file, statOf(file.absPath)));
    } catch (err) {
      respondToError(res, err);
    }
  });

  router.post('/files/open', async (req, res) => {
    let file: ProjectFile;
    try {
      file = resolveProjectFile(projectPath, req.body?.path);
      if (!platform.files.exists(file.absPath)) {
        res.status(404).json({ error: 'File not found.' });
        return;
      }
    } catch (err) {
      respondToError(res, err);
      return;
    }
    // A document is never the scene: the model it is about is
    // (`DocumentSubjects`), unless that is on screen already. Without one the
    // scene stays as it is. The answer names the subject, so the page tells
    // the document's workspace; the render reports over the socket as any other.
    if (isDocumentFile(file.absPath)) {
      const found = await DocumentSubjects.of(projectPath, file.absPath, FileKinds.of(file.absPath)?.subject);
      let subject: { path: string; absPath: string } | null = null;
      const target = found === null ? null : subjectFile(projectPath, found);
      if (target !== null) {
        subject = { path: target.relPath, absPath: target.absPath };
        if (deps.currentFile?.() !== target.absPath) {
          Promise.resolve(deps.openFile(target.absPath)).catch((err) => {
            console.warn(`FluidCAD: could not render ${target.relPath}:`, err);
          });
        }
      }
      res.json({ success: true, path: file.relPath, absPath: file.absPath, subject });
      return;
    }
    // The render itself reports through the WS scene-rendered / compile-error
    // channel, exactly as the IPC path does — the route only confirms it started.
    await deps.openFile(file.absPath);
    res.json({ success: true, path: file.relPath, absPath: file.absPath });
  });

  router.post('/files/close', (req, res) => {
    let file: ProjectFile;
    try {
      file = resolveProjectFile(projectPath, req.body?.path);
    } catch (err) {
      respondToError(res, err);
      return;
    }
    if (!deps.closeFile) {
      res.status(501).json({ error: 'This host does not close scenes.' });
      return;
    }
    // Whether the scene actually empties is the server's call (it may show
    // another file by now); the page hears about it over the WebSocket.
    deps.closeFile(file.absPath);
    res.json({ success: true, path: file.relPath, absPath: file.absPath });
  });

  // A new file, never over one that is there: a taken name is refused
  // (409), or with `ifExists: 'unique'` the file is made under the first
  // free numbered name (`bench-2.quote.json`), whose path the answer gives.
  router.post('/files/create', (req, res) => {
    const { content, ifExists } = req.body ?? {};
    if (content !== undefined && typeof content !== 'string') {
      res.status(400).json({ error: 'Invalid request body: content must be a string.' });
      return;
    }
    if (ifExists !== undefined && ifExists !== 'refuse' && ifExists !== 'unique') {
      res.status(400).json({ error: "Invalid request body: ifExists must be 'refuse' or 'unique'." });
      return;
    }
    try {
      const requested = resolveWritableFile(projectPath, req.body?.path);
      platform.files.makeDirectory(path.dirname(requested.absPath));
      for (let n = 1; n <= MAX_NUMBERED_NAMES; n++) {
        const file = n === 1 ? requested : resolveWritableFile(projectPath, numberedSibling(requested.absPath, n));
        // A file created with no content still starts useful: a part file gets
        // an empty part() and an assembly file its assembly() wrapper, so what
        // the tools emit lands inside the body. The project's `init.js` gets
        // the engine.
        const initial = content || (file.relPath === ProjectScaffold.INIT_FILE ? ProjectScaffold.INIT_JS : newFileContent(file.relPath));
        try {
          // Made only if nothing is there, so no file is ever replaced, even one made meanwhile.
          platform.files.write(file.absPath, initial, { exclusive: true });
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== 'EEXIST') {
            throw err;
          }
          if (ifExists !== 'unique') {
            res.status(409).json({ error: `${file.relPath} already exists.` });
            return;
          }
          continue;
        }
        deps.onWrite?.(file.absPath, initial);
        res.json(fileInfo(file, statOf(file.absPath)));
        return;
      }
      res.status(409).json({ error: `${requested.relPath} and its numbered names up to ${MAX_NUMBERED_NAMES} already exist.` });
    } catch (err) {
      respondToError(res, err);
    }
  });

  /**
   * Create an empty folder. The `+` picker offers this for a name typed with a
   * trailing slash; a folder that already exists is fine, since the point is
   * for it to be there afterwards.
   */
  router.post('/files/mkdir', (req, res) => {
    try {
      const folder = resolveWritableFile(projectPath, req.body?.path);
      if (platform.files.exists(folder.absPath) && statOf(folder.absPath).kind !== 'directory') {
        res.status(409).json({ error: `${folder.relPath} already exists and is not a folder.` });
        return;
      }
      platform.files.makeDirectory(folder.absPath);
      res.json({ success: true, path: folder.relPath, absPath: folder.absPath });
    } catch (err) {
      respondToError(res, err);
    }
  });

  /**
   * Rename (or move) a file. With `updateImports`, every project file that
   * imports it is re-pointed at the new name and, if it changed folders, its
   * own relative imports are re-based — see `files/import-rewriter.ts`.
   * `buffers` carries the caller's unsaved texts by project-relative path:
   * those are rewritten from the buffer and handed back in `imports.updated`
   * with `mtimeMs: null` instead of being written over on disk.
   *
   * Ordering is the safety story. The rewrite is *planned* (read, parsed,
   * verified in memory) before the rename, so a failure there leaves the
   * disk exactly as it was; the rename is one atomic `rename(2)` that never
   * replaces an existing file; and only then are the planned files written,
   * atomically and one by one. Whatever couldn't be rewritten is listed in
   * `imports.skipped` — the response is 200, because the rename itself did
   * happen, and the caller says which importers still name the old file.
   */
  router.post('/files/rename', async (req, res) => {
    const updateImports = req.body?.updateImports === true;
    const buffers = readBuffers(req.body?.buffers);
    let from: ProjectFile;
    let to: ProjectFile;
    try {
      from = resolveWritableFile(projectPath, req.body?.path);
      to = resolveWritableFile(projectPath, req.body?.newPath);
    } catch (err) {
      respondToError(res, err);
      return;
    }
    try {
      let stat: FileStat;
      try {
        stat = statOf(from.absPath);
      } catch (err: any) {
        if (err?.code === 'ENOENT') {
          res.status(404).json({ error: 'File not found.' });
          return;
        }
        throw err;
      }
      if (stat.kind !== 'file') {
        res.status(400).json({ error: `Not a file: ${from.relPath}` });
        return;
      }
      if (from.absPath === to.absPath) {
        res.status(400).json({ error: 'The new name is the same as the old one.' });
        return;
      }
      // Never replace another file. The one exception is a case-only rename
      // on a case-insensitive filesystem, where "the destination exists"
      // means the source itself.
      if (platform.files.exists(to.absPath) && !platform.files.sameFile(from.absPath, to.absPath)) {
        res.status(409).json({ error: `${to.relPath} already exists.` });
        return;
      }

      const plan = updateImports
        ? await planImportUpdates({
            projectPath,
            oldAbsPath: from.absPath,
            oldRelPath: from.relPath,
            newAbsPath: to.absPath,
            newRelPath: to.relPath,
            buffers,
          })
        : null;

      platform.files.makeDirectory(path.dirname(to.absPath));
      platform.files.move(from.absPath, to.absPath);
      deps.forgetFile?.(from.absPath);
      // The `fluidcad serve` watcher sees the rename as a fresh model file and
      // would switch the viewport to it; the ledger lets it recognise the bytes.
      if (deps.onWrite && classifyFile(to.relPath) === 'model') {
        deps.onWrite(to.absPath, platform.files.readText(to.absPath));
      }

      const imports = plan ? applyImportUpdates(plan, deps.onWrite) : undefined;
      res.json({
        from: from.relPath,
        ...fileInfo(to, statOf(to.absPath)),
        ...(imports ? { imports } : {}),
      });
    } catch (err) {
      respondToError(res, err);
    }
  });

  // A binary file from the page (a sketch's reference picture), base64 in
  // JSON like `import-file`. `ifExists` is `'replace'` by default;
  // `'unique'` writes beside an existing file under a numbered name and
  // reports the path actually used. The parent folder is created.
  router.post('/files/write-binary', (req, res) => {
    const { data, ifExists } = req.body ?? {};
    if (typeof data !== 'string' || data === '') {
      res.status(400).json({ error: 'Invalid request body: data must be a base64 string.' });
      return;
    }
    if (ifExists !== undefined && ifExists !== 'replace' && ifExists !== 'unique') {
      res.status(400).json({ error: "Invalid request body: ifExists must be 'replace' or 'unique'." });
      return;
    }
    try {
      const requested = resolveProjectFile(projectPath, req.body?.path);
      const bytes = Bytes.ofBase64(data);
      if (bytes.length === 0) {
        res.status(400).json({ error: 'Invalid request body: data is not base64.' });
        return;
      }
      if (bytes.length > MAX_BINARY_WRITE_BYTES) {
        res.status(413).json({ error: `File too large (${bytes.length} bytes; the limit is ${MAX_BINARY_WRITE_BYTES}).` });
        return;
      }
      const absPath = ifExists === 'unique' ? uniqueSibling(requested.absPath) : requested.absPath;
      const file = resolveProjectFile(projectPath, absPath);
      platform.files.makeDirectory(path.dirname(file.absPath));
      platform.files.write(file.absPath, bytes);
      res.json({ path: file.relPath, absPath: file.absPath, size: bytes.length });
    } catch (err) {
      respondToError(res, err);
    }
  });

  // The bytes of a project file, labelled by extension — how the page
  // loads a sketch's reference picture. Confined like every file route.
  router.get('/files/raw', (req, res) => {
    try {
      const file = resolveProjectFile(projectPath, req.query.path);
      const stat = statOf(file.absPath);
      if (stat.kind !== 'file') {
        res.status(400).json({ error: `Not a file: ${file.relPath}` });
        return;
      }
      if (stat.size > MAX_RAW_BYTES) {
        res.status(413).json({ error: `File too large (${stat.size} bytes; the limit is ${MAX_RAW_BYTES}).` });
        return;
      }
      const type = RAW_CONTENT_TYPES[path.extname(file.absPath).toLowerCase()] ?? 'application/octet-stream';
      res.setHeader('Content-Type', type);
      res.setHeader('Content-Length', String(stat.size));
      res.setHeader('Cache-Control', 'no-cache');
      res.send(platform.files.readBytes(file.absPath));
    } catch (err: any) {
      if (err?.code === 'ENOENT') {
        res.status(404).json({ error: 'File not found.' });
        return;
      }
      respondToError(res, err);
    }
  });

  router.post('/files/delete', (req, res) => {
    try {
      const file = resolveWritableFile(projectPath, req.body?.path);
      const stat = statOf(file.absPath);
      if (stat.kind !== 'file') {
        res.status(400).json({ error: `Not a file: ${file.relPath}` });
        return;
      }
      platform.files.removeFile(file.absPath);
      deps.forgetFile?.(file.absPath);
      res.json({ success: true, path: file.relPath, absPath: file.absPath });
    } catch (err: any) {
      if (err?.code === 'ENOENT') {
        res.status(404).json({ error: 'File not found.' });
        return;
      }
      respondToError(res, err);
    }
  });

  return router;
}
