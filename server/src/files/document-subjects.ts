import path from 'path';
import type { Plugin } from 'esbuild';
import { platform } from '../../../lib/dist/platform/index.js';
import { detectKind } from '../file-kind.ts';
import type { FileKindSubject } from '../file-kinds.ts';
import { normalizePath } from '../normalize-path.ts';
import { ImportGraph } from '../packages/import-graph.ts';
import { ModuleClosure } from '../packages/module-closure.ts';
import { serverPlatform } from '../platform/index.ts';
import { statOf } from './stat-of.ts';

/**
 * The model a document is about, its subject (workspace-panels-plan 2.5,
 * WP 4.3), found the way its kind says (`FileKindEntry.subject`):
 *
 * - `import`, a code document: the first of its own imports that resolves
 *   to a model file of the project. Resolved by esbuild
 *   ({@link ModuleClosure}), as the packers and share-by-link resolve a
 *   model's imports, so `../bracket.part.js` and `./bracket.part` find the
 *   file the render would load. Only the document is read: every module it
 *   imports is taken as empty, so a model's own imports and its syntax are
 *   never walked; a bare specifier (`fluidcad/core`, a package, an npm
 *   module) and an import that does not resolve are skipped.
 * - `field`, a data document: the `"model"` string of its JSON, a path
 *   relative to the document's own folder.
 * - `none`: no subject.
 *
 * A subject is a model file (`detectKind`) that exists inside the
 * project; anything else, a document that can't be read or parsed
 * included, is no subject, and the scene is left as it is. Nothing here
 * renders: the caller does.
 */
export class DocumentSubjects {
  /** The largest data document read for its `"model"`: what the files route reads at most (`MAX_READ_BYTES`). */
  static readonly MAX_DOCUMENT_BYTES = 8 * 1024 * 1024;

  /**
   * The subject of the document `documentAbs`, a file of `projectAbs`, as
   * a project-relative path with forward slashes; null when it has none.
   */
  static async of(projectAbs: string, documentAbs: string, subject: FileKindSubject | undefined): Promise<string | null> {
    if (subject !== 'import' && subject !== 'field') {
      return null;
    }
    let project: string;
    let document: string;
    try {
      project = normalizePath(platform.files.canonical(projectAbs));
      document = normalizePath(platform.files.canonical(documentAbs));
    } catch {
      return null;
    }
    const rel = DocumentSubjects.inside(project, document);
    if (rel === null) {
      return null;
    }
    const found = subject === 'import'
      ? await DocumentSubjects.firstModelImport(project, document, rel)
      : DocumentSubjects.modelField(document, rel);
    if (found === null || detectKind(found) === null) {
      return null;
    }
    try {
      const real = normalizePath(platform.files.canonical(path.join(project, found)));
      return statOf(real).kind === 'file' ? DocumentSubjects.inside(project, real) : null;
    } catch {
      return null;
    }
  }

  /** The first import of the code document `rel` that resolves to a model file, project-relative. */
  private static async firstModelImport(project: string, document: string, rel: string): Promise<string | null> {
    const isModel = (imported: string) => !ModuleClosure.isOutsideProject(imported) && detectKind(imported) !== null;
    if (serverPlatform.loadBundler === null) {
      try {
        return ImportGraph.importsOf(document).map((file) => normalizePath(path.relative(project, file))).find(isModel) ?? null;
      } catch {
        return null;
      }
    }
    const own: Plugin = {
      name: 'document-imports',
      setup(b) {
        // A bare specifier names no file of the project: a package, an npm module, the engine.
        b.onResolve({ filter: /^[^./]/ }, (args) => (path.isAbsolute(args.path) ? null : { external: true }));
        // An import that does not resolve is skipped, not a failure of the whole document.
        b.onResolve({ filter: /^\.\.?(\/|$)/ }, async (args) => {
          if (args.pluginData?.documentImports === true) {
            return null;
          }
          const resolved = await b.resolve(args.path, {
            kind: args.kind,
            importer: args.importer,
            resolveDir: args.resolveDir,
            pluginData: { documentImports: true },
          });
          return resolved.errors.length > 0 || resolved.external
            ? { external: true }
            : { path: resolved.path, namespace: resolved.namespace };
        });
        // Only the document's own imports matter: every module it reaches reads as empty.
        b.onLoad({ filter: /.*/ }, (args) => (normalizePath(args.path) === document ? null : { contents: '', loader: 'js' }));
      },
    };
    let closure: ModuleClosure;
    try {
      closure = await ModuleClosure.of(project, { entries: [`./${rel}`], wrapperName: '__document_subject__.js', plugins: [own] });
    } catch {
      return null;
    }
    return closure.importsOf(rel).find(isModel) ?? null;
  }

  /** The `"model"` of the data document `rel`, resolved against its folder, project-relative. */
  private static modelField(document: string, rel: string): string | null {
    let model: unknown;
    try {
      if (statOf(document).size > DocumentSubjects.MAX_DOCUMENT_BYTES) {
        return null;
      }
      const parsed = JSON.parse(platform.files.readText(document)) as unknown;
      model = parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>).model : undefined;
    } catch {
      return null;
    }
    if (typeof model !== 'string' || model.trim() === '' || model.includes('\u0000')) {
      return null;
    }
    const written = model.replace(/\\/g, '/');
    if (written.startsWith('/') || /^[A-Za-z]:/.test(written)) {
      return null;
    }
    const joined = path.posix.normalize(path.posix.join(path.posix.dirname(rel), written));
    return ModuleClosure.isOutsideProject(joined) ? null : joined;
  }

  /** `file` from `project`, both real paths; null when it is not inside. */
  private static inside(project: string, file: string): string | null {
    const rel = normalizePath(path.relative(project, file));
    return rel === '' || ModuleClosure.isOutsideProject(rel) || path.isAbsolute(rel) ? null : rel;
  }
}
