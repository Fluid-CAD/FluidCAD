import type { FileKindInfo, FileKindRefusal } from './editor-api';

/**
 * The kinds of project file, as the server's registry lists them
 * (`GET /api/file-kinds`, `server/src/file-kinds.ts`): which tab is a model,
 * which a document and which workspace opening it opens, and which kinds
 * quick-open offers to create. Read here rather than kept as suffixes in
 * each place that asks.
 *
 * Fetched once, with the file tree, as the editor loads
 * (`fetchFileKinds`, handed in by the editor so this table holds no route of
 * its own), and again ({@link reload}) when the project's packages change:
 * a package's kinds of document come and go with it. Until the answer lands
 * — and against a server that predates the route — the core kinds
 * ({@link CORE}, the server's own) stand in, so a params file opens as one
 * from the first moment.
 */
export class FileKinds {
  /** The kinds the server registers itself, as it serves them; a test keeps the two the same. */
  static readonly CORE: readonly FileKindInfo[] = [
    { id: 'part', suffix: '.part.js', aliases: ['.fluid.js'], role: 'model', sceneKind: 'part', title: 'Part', template: true },
    { id: 'assembly', suffix: '.assembly.js', role: 'model', sceneKind: 'assembly', title: 'Assembly', template: true },
    { id: 'drawing', suffix: '.drawing.js', role: 'model', sceneKind: 'drawing', title: 'Drawing', workspace: 'sheet', template: true },
    { id: 'params', suffix: '.params.js', role: 'document', title: 'Global params', workspace: 'parameters', subject: 'none', template: true },
    { id: 'feature', suffix: '.feature.js', role: 'module', title: 'Feature', template: true },
    { id: 'html', suffix: '.html', aliases: ['.htm'], role: 'document', title: 'HTML page', workspace: 'html-page', subject: 'none', template: false },
  ];

  private static kinds: readonly FileKindInfo[] = FileKinds.CORE;
  private static refusals: readonly FileKindRefusal[] = [];
  private static loading: Promise<void> | null = null;
  /** Counts the asks: only the last one's answer is taken. */
  private static asked = 0;

  /**
   * Ask the server for its kinds through `fetchKinds` (`GET
   * /api/file-kinds`); every later call shares the first. A failed or
   * malformed answer keeps what is known: the core kinds.
   */
  static load(fetchKinds: () => Promise<{ kinds: unknown; refused?: unknown }>): Promise<void> {
    FileKinds.loading ??= FileKinds.ask(fetchKinds);
    return FileKinds.loading;
  }

  /**
   * Ask the server again, after the project's packages changed (a pin, an
   * install, a removal, the project's own package block): a package's
   * kinds of document come and go with it. A tab already open is read
   * against the new table the next time it is activated. A failed or
   * malformed answer keeps what is known. Resolves to whether the table
   * changed.
   */
  static async reload(fetchKinds: () => Promise<{ kinds: unknown; refused?: unknown }>): Promise<boolean> {
    const before = JSON.stringify(FileKinds.kinds);
    FileKinds.loading = FileKinds.ask(fetchKinds);
    await FileKinds.loading;
    return JSON.stringify(FileKinds.kinds) !== before;
  }

  /** Use these kinds, as if the server had answered them (tests). */
  static use(kinds: readonly FileKindInfo[]): void {
    FileKinds.kinds = kinds;
  }

  /** Back to the core kinds, the server not asked yet (tests). */
  static reset(): void {
    FileKinds.kinds = FileKinds.CORE;
    FileKinds.refusals = [];
    FileKinds.loading = null;
  }

  /** The packages' kinds of document the server leaves unused, each with why, as it last answered. */
  static refused(): readonly FileKindRefusal[] {
    return FileKinds.refusals;
  }

  /** One ask of the server: its answer is taken when it is the last ask and holds together. */
  private static ask(fetchKinds: () => Promise<{ kinds: unknown; refused?: unknown }>): Promise<void> {
    const ticket = ++FileKinds.asked;
    return Promise.resolve()
      .then(fetchKinds)
      .then(({ kinds, refused }) => {
        if (ticket !== FileKinds.asked || !Array.isArray(kinds) || !kinds.every(FileKinds.isKind)) {
          return;
        }
        FileKinds.kinds = kinds;
        FileKinds.refusals = Array.isArray(refused) ? refused.filter(FileKinds.isRefusal) : [];
      })
      .catch(() => undefined);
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

  private static isRefusal(value: unknown): value is FileKindRefusal {
    const refusal = value as Partial<FileKindRefusal> | null;
    return typeof refusal === 'object' && refusal !== null
      && typeof refusal.id === 'string' && typeof refusal.suffix === 'string' && typeof refusal.title === 'string'
      && typeof refusal.package === 'string' && typeof refusal.reason === 'string';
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

export type { FileKindInfo, FileKindRefusal };
