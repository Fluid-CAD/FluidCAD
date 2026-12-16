import type { FileKindInfo } from './editor-api';

/**
 * The kinds of workspace file, as the server's registry lists them
 * (`GET /api/file-kinds`, `server/src/file-kinds.ts`): which tab is a model,
 * which a document and which panel opening it opens, and which kinds
 * quick-open offers to create. Read here rather than kept as suffixes in
 * each place that asks.
 *
 * Fetched once, with the file tree, as the editor loads
 * (`fetchFileKinds`, handed in by the editor so this table holds no route of
 * its own). Until the answer lands — and against a server that predates the
 * route — the core kinds ({@link CORE}, the server's own) stand in, so a
 * params file opens as one from the first moment.
 */
export class FileKinds {
  /** The kinds the server registers itself, as it serves them; a test keeps the two the same. */
  static readonly CORE: readonly FileKindInfo[] = [
    { id: 'part', suffix: '.part.js', aliases: ['.fluid.js'], role: 'model', sceneKind: 'part', title: 'Part', template: true },
    { id: 'assembly', suffix: '.assembly.js', role: 'model', sceneKind: 'assembly', title: 'Assembly', template: true },
    { id: 'params', suffix: '.params.js', role: 'document', title: 'Global params', panel: 'parameters', subject: 'none', template: true },
    { id: 'feature', suffix: '.feature.js', role: 'module', title: 'Feature', template: true },
    { id: 'html', suffix: '.html', aliases: ['.htm'], role: 'document', title: 'HTML page', panel: 'html-view', subject: 'none', template: false },
  ];

  private static kinds: readonly FileKindInfo[] = FileKinds.CORE;
  private static loading: Promise<void> | null = null;

  /**
   * Ask the server for its kinds through `fetchKinds` (`GET
   * /api/file-kinds`); every later call shares the first. A failed or
   * malformed answer keeps what is known: the core kinds.
   */
  static load(fetchKinds: () => Promise<{ kinds: unknown }>): Promise<void> {
    FileKinds.loading ??= Promise.resolve()
      .then(fetchKinds)
      .then(({ kinds }) => {
        if (Array.isArray(kinds) && kinds.every(FileKinds.isKind)) {
          FileKinds.kinds = kinds;
        }
      })
      .catch(() => undefined);
    return FileKinds.loading;
  }

  /** Use these kinds, as if the server had answered them (tests). */
  static use(kinds: readonly FileKindInfo[]): void {
    FileKinds.kinds = kinds;
  }

  /** Back to the core kinds, the server not asked yet (tests). */
  static reset(): void {
    FileKinds.kinds = FileKinds.CORE;
    FileKinds.loading = null;
  }

  /** Every kind, in the server's order. */
  static list(): readonly FileKindInfo[] {
    return FileKinds.kinds;
  }

  /** The kind of `path` by its suffix — the longest that matches — or null. */
  static of(path: string): FileKindInfo | null {
    let found: FileKindInfo | null = null;
    let length = 0;
    for (const kind of FileKinds.kinds) {
      for (const suffix of [kind.suffix, ...(kind.aliases ?? [])]) {
        if (suffix.length > length && path.endsWith(suffix)) {
          found = kind;
          length = suffix.length;
        }
      }
    }
    return found;
  }

  /** The document kind of `path`: what opening its tab opens. Null for a model, a module or plain source. */
  static documentOf(path: string): FileKindInfo | null {
    const kind = FileKinds.of(path);
    return kind?.role === 'document' ? kind : null;
  }

  /** A project-parameters file: its exports are the catalog the Parameters column lists. */
  static isParamsFile(path: string): boolean {
    return FileKinds.of(path)?.id === 'params';
  }

  /** The kinds quick-open offers to create from a bare name, in order: the ones with a template. */
  static creatable(): FileKindInfo[] {
    return FileKinds.kinds.filter(kind => kind.template);
  }

  private static isKind(value: unknown): value is FileKindInfo {
    const kind = value as Partial<FileKindInfo> | null;
    return typeof kind === 'object' && kind !== null
      && typeof kind.id === 'string' && typeof kind.suffix === 'string' && kind.suffix.length > 0
      && typeof kind.title === 'string'
      && (kind.role === 'model' || kind.role === 'document' || kind.role === 'module')
      && (kind.aliases === undefined || (Array.isArray(kind.aliases) && kind.aliases.every(alias => typeof alias === 'string' && alias.length > 0)));
  }
}

export type { FileKindInfo };
