/**
 * What a workspace was given by the part picker (`docs/workspace-panels-plan.md`,
 * WP 5.10): the shapes the page and a framed workspace trade, and the store the
 * host keeps the picks in, past the frame and the page (WP 5.12).
 *
 * A pick is the workspace's grant, as a file chosen in a browser's file dialog
 * is a page's: a workspace holds no permission to read the project's parts,
 * and learns of a part or an assembly only when the user chose it for that
 * workspace in the picker. What it was told it picked, it may describe
 * (`parts.describe`) and build with other values (WP 5.11b.4), until the
 * user removes it from the workspace's title bar.
 */

/** What the picker lists: parts, sub-assemblies, or both. */
export type PickKind = 'part' | 'assembly';

/** Every kind, in the order the picker lists them. */
export const PICK_KINDS: readonly PickKind[] = ['part', 'assembly'];

/**
 * How a workspace asks for the picker: what it lists, whether the user may
 * choose several exports, whether each is chosen a number of times (the
 * Insert dialog's counts), and the line the workspace shows the user, already
 * cut to one line of at most `FRAME_HINT_MAX_CHARS` characters (null for
 * none).
 */
export type PartsPickOptions = {
  kinds: readonly PickKind[];
  multiple: boolean;
  quantities: boolean;
  hint: string | null;
};

/** One opening of the picker, for one workspace. */
export type PartPickRequest = PartsPickOptions & {
  /** The title of the workspace that asks: the picker names it, so the user knows who will be given what they choose. */
  workspace: string;
};

/**
 * One export the user chose, as the page keeps it. The frame is told all
 * of it but {@link absPath} and {@link package}.
 */
export type PartPick = {
  /** The defining file, absolute: never told to a frame. */
  absPath: string;
  /** The file from the project's root; for a package's file, `@scope/name/<module>`, as the part catalog names it. */
  path: string;
  exportName: string;
  kind: PickKind;
  /** The part's or the assembly's own name (`part('Bracket', …)`), else its export's. */
  name: string;
  /** How many the user chose; present only when the picker asked for counts. */
  quantity?: number;
  /** The installed package the file belongs to (read-only); absent for the project's own. */
  package?: { name: string; version: string };
};

/** One parameter of a picked definition, with its default value. */
export type PartParameter = {
  name: string;
  value: unknown;
  /** How the parameter is edited: `number`, `slider`, `checkbox`, `text`, `select`, … */
  type: string;
  min?: number;
  max?: number;
  step?: number;
  options?: { label: string; value: string | number }[];
  description?: string;
  group?: string;
};

/**
 * What `parts.describe` answers of a pick: the definition's parameters at
 * their defaults, its configuration rows, and its picture.
 */
export type PartDescription = {
  /** The unit the definition's lengths are in; null when the server can't say. A parameter has no unit of its own. */
  unit: string | null;
  parameters: PartParameter[];
  /** The rows of its `configurations()` table, in order: the name and the cells each sets. */
  configurations: { name: string; values: Record<string, unknown> }[];
  /** A PNG of the definition at its defaults, as a `data:image/png;base64,` URL; null when it draws nothing. */
  thumbnail: string | null;
};

/** The picker on screen, as one workspace's request holds it. */
export type PartPickSession = {
  /** What the user chose, in the order chosen; null when the picker was cancelled. */
  result: Promise<PartPick[] | null>;
  /** Close the picker as cancelled: the workspace that asked is gone. */
  cancel(): void;
};

/**
 * What the page lends a framed workspace for picks: the picker (one at a time
 * for the whole page) and the description of a pick.
 */
export type WorkspaceParts = {
  /** Whether a picker is on screen now, whichever workspace asked. */
  picking(): boolean;
  pick(request: PartPickRequest): PartPickSession;
  /** Rejects with a sentence the frame is told. */
  describe(pick: PartPick): Promise<PartDescription>;
};


/** A pick as a frame names it: its file's path as the frame was told it, and the export. */
export type PickRef = { path: string; exportName: string };

/**
 * Where the page keeps what it holds of picks: its `localStorage`, or a
 * fake of it. Any of the three may throw (a browser that keeps nothing, a
 * full store): the picks are then kept for the page's life only.
 */
export type WorkspacePicksStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/**
 * Told after the picks changed, with what changed them: the `origin` the
 * change was made with (a frame's life, the title bar's list), undefined
 * for the page's own doing (a file renamed, deleted or back, the store
 * read).
 */
export type WorkspacePicksListener = (origin: unknown) => void;

/** The picks one workspace holds for one document: the document as the store keys it ({@link WorkspacePicks.fileKey}), null for none. */
type HeldPicks = { workspace: string; document: string | null; picks: PartPick[] };

/** A pick a deletion took, kept in mind for the page's life: the workspace and document it was held for, and its place in their list. */
type DroppedPick = { workspace: string; document: string | null; pick: PartPick; index: number };

/** What the store keeps in `localStorage`, under {@link WorkspacePicks.storageKey}. */
type StoredPicks = { version: typeof STORED_VERSION; workspaces: HeldPicks[] };

/** The shape of {@link StoredPicks}: a stored value of any other is not read. */
const STORED_VERSION = 1;

/**
 * The picks the host holds for workspaces (WP 5.10, kept past the frame since
 * WP 5.12, D30): by workspace and by the document the workspace holds
 * (`WorkspaceContext.document`, null for none), outside any frame's reach. A
 * framed workspace adds what its frame was told it picked; the frame may use
 * those picks — describe them, build them — and so may every later frame
 * of the same workspace on the same document, until the user removes them
 * from the workspace's title bar or the frame forgets them itself. Another
 * workspace, or the same workspace on another document, holds none of them.
 *
 * The store is the page's, one for every framed workspace, and lasts past the
 * page: given a storage, it reads what it kept for the project once its
 * root is known ({@link load}) and writes every change, under a key of its
 * own per root (`fluidcad.workspace-picks:<root>`), the document by its path
 * from the root. What it keeps is what it holds: the pick's absolute path
 * and its package included, which no frame is ever told (a frame's origin
 * is opaque: it cannot read the page's storage either). A stored entry
 * that is broken or not of this shape is dropped as it is read. A workspace
 * holds at most {@link MAX} picks for one document: a grant past that is
 * refused whole ({@link grant}).
 *
 * Picks follow the project's files as the page sees them change
 * ({@link fileRenamed}, {@link fileRemoved}, {@link fileAdded}): a picked
 * file renamed keeps its picks under the new path, a deleted one loses
 * them; a workspace's document renamed carries its picks along, a deleted one
 * takes them. What a deletion took is kept in mind for the page's life, so
 * a rename it was the first half of (the watcher can tell the old name gone
 * before the rename answers) or the file back on disk (a checkout) gives it
 * back. A package's pick is kept as it was picked, that version: the page
 * never renames or deletes a package's file.
 *
 * Picks are matched by their file's path as the frame was told it and their
 * export: the frame names a pick by what it was told, never by anything
 * else. Every change is told to the listeners ({@link subscribe}) with what
 * made it, so a frame is not told of its own.
 */
export class WorkspacePicks {
  /** The most picks one workspace holds for one document. */
  static readonly MAX = 256;

  /** The start of the key the store is kept under in `localStorage`; the project's root follows it. */
  static readonly STORAGE_PREFIX = 'fluidcad.workspace-picks:';

  private readonly held = new Map<string, HeldPicks>();
  private readonly listeners = new Set<WorkspacePicksListener>();
  /** The project's root once {@link load} was told it; null before, and when it is not known. */
  private root: string | null = null;
  private loaded = false;
  /** The picks a deletion of their file took this page's life, by the file's absolute path ({@link absKey}). */
  private readonly droppedPicks = new Map<string, DroppedPick[]>();
  /** The picks a deletion of their workspace's document took this page's life, by the document's key. */
  private readonly droppedDocuments = new Map<string, HeldPicks[]>();

  /** `storage` null: the picks are kept for the page's life only (a frame's own store, a test). */
  constructor(private readonly storage: WorkspacePicksStorage | null = null) {}

  /** The page's `localStorage`; null where the page has none it may use. */
  static pageStorage(): WorkspacePicksStorage | null {
    try {
      return globalThis.localStorage ?? null;
    } catch {
      return null;
    }
  }

  /** The key of the store in `localStorage` for the project at `root`. */
  static storageKey(root: string): string {
    return `${WorkspacePicks.STORAGE_PREFIX}${root}`;
  }

  /** The key of a workspace and the document it holds, as {@link fileKey} names the document. */
  static keyOf(workspace: string, document: string | null): string {
    return `${workspace}\u0000${document ?? ''}`;
  }

  /**
   * A file as the store names a document: from the project's root, with
   * forward slashes (`cuts/plate.job.json`); a file outside the root, or any
   * while the root is not known, by its whole path, with forward slashes.
   * The same as the workspaces' memory names a model (`WorkspaceHost.fileKey`).
   */
  static fileKey(root: string | null, path: string): string {
    const file = path.replace(/\\/g, '/');
    const base = root?.replace(/\\/g, '/').replace(/\/+$/, '');
    return base && file.startsWith(`${base}/`) ? file.slice(base.length + 1) : file;
  }

  /** An absolute path as two of them are compared: with forward slashes. */
  private static absKey(path: string): string {
    return path.replace(/\\/g, '/');
  }

  /**
   * The project is known: what the store kept for it is read, once, and
   * what was granted before (its documents by their whole paths) is put
   * over it and written. A root that is not known (null) keeps the picks
   * for the page's life only. Called again, nothing.
   */
  load(root: string | null): void {
    if (this.loaded) {
      return;
    }
    this.loaded = true;
    const before = [...this.held.values()];
    this.root = root;
    this.held.clear();
    for (const entry of this.read()) {
      this.held.set(WorkspacePicks.keyOf(entry.workspace, entry.document), entry);
    }
    for (const entry of before) {
      const document = entry.document === null ? null : WorkspacePicks.fileKey(root, entry.document);
      this.merge(entry.workspace, document, entry.picks);
    }
    if (before.length > 0) {
      this.write();
    }
    if (this.held.size > 0) {
      this.notify(undefined);
    }
  }

  /** Be told after every change; returns the call that stops it. */
  subscribe(listener: WorkspacePicksListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Add `picks` to what the workspace holds for `document`: one of the same
   * file and export replaces the one held, its quantity with it; the others
   * are added after those held, in order. False, and nothing added, when
   * the workspace would hold more than {@link MAX} for the document.
   */
  grant(workspace: string, document: string | null, picks: readonly PartPick[], origin?: unknown): boolean {
    const key = this.keyFor(workspace, document);
    const held = [...(this.held.get(key)?.picks ?? [])];
    for (const pick of picks) {
      const at = held.findIndex(other => WorkspacePicks.same(other, pick));
      if (at >= 0) {
        held[at] = { ...pick };
      } else {
        held.push({ ...pick });
      }
    }
    if (held.length > WorkspacePicks.MAX) {
      return false;
    }
    if (picks.length === 0) {
      return true;
    }
    this.held.set(key, { workspace, document: this.documentKey(document), picks: held });
    this.changed(origin);
    return true;
  }

  /** The pick of that file and export the workspace holds for `document`; null when it holds none. */
  find(workspace: string, document: string | null, path: string, exportName: string): PartPick | null {
    const pick = (this.held.get(this.keyFor(workspace, document))?.picks ?? [])
      .find(other => other.path === path && other.exportName === exportName);
    return pick ? { ...pick } : null;
  }

  /** Everything the workspace holds for `document`, in the order granted. */
  list(workspace: string, document: string | null): PartPick[] {
    return (this.held.get(this.keyFor(workspace, document))?.picks ?? []).map(pick => ({ ...pick }));
  }

  /**
   * The workspace no longer holds the picks `which` names for `document`
   * (null: any). A pick it does not hold is passed over. What a deletion
   * took of those picks is forgotten too: the file back gives them back to
   * no one. Answers how many it held.
   */
  forget(workspace: string, document: string | null, which: readonly PickRef[] | null, origin?: unknown): number {
    const key = this.keyFor(workspace, document);
    const docKey = this.documentKey(document);
    const names = which === null ? null : new Set(which.map(ref => WorkspacePicks.refKey(ref)));
    const named = (pick: PartPick) => names === null || names.has(WorkspacePicks.refKey(pick));
    this.forgetDropped(workspace, docKey, named);
    const entry = this.held.get(key);
    if (!entry) {
      return 0;
    }
    const kept = entry.picks.filter(pick => !named(pick));
    const gone = entry.picks.length - kept.length;
    if (gone === 0) {
      return 0;
    }
    if (kept.length === 0) {
      this.held.delete(key);
    } else {
      this.held.set(key, { ...entry, picks: kept });
    }
    this.changed(origin);
    return gone;
  }

  /** The workspace holds nothing for `document`. */
  clear(workspace: string, document: string | null, origin?: unknown): void {
    this.forget(workspace, document, null, origin);
  }

  /**
   * A project file was renamed or moved (the editor's rename): its picks
   * are of the new path, in every workspace, and a workspace's picks for it as a
   * document are for the new path; what a deletion of the old path took
   * this page's life comes back under the new one.
   */
  fileRenamed(fromPath: string, toPath: string): void {
    const from = WorkspacePicks.absKey(fromPath);
    const fromKey = this.documentKey(fromPath)!;
    const toKey = this.documentKey(toPath)!;
    if (from === WorkspacePicks.absKey(toPath)) {
      return;
    }
    let changed = false;
    for (const [key, entry] of [...this.held]) {
      if (!entry.picks.some(pick => this.isOf(pick, from))) {
        continue;
      }
      const picks = entry.picks
        .map(pick => (this.isOf(pick, from) ? this.movedPick(pick, toPath) : pick))
        .filter((pick): pick is PartPick => pick !== null);
      this.held.set(key, { ...entry, picks: WorkspacePicks.unique(picks) });
      changed = true;
    }
    for (const dropped of this.takeDropped(this.droppedPicks, from)) {
      const pick = this.movedPick(dropped.pick, toPath);
      changed = (pick !== null && this.restore({ ...dropped, pick })) || changed;
    }
    if (fromKey !== toKey) {
      for (const [key, entry] of [...this.held]) {
        if (entry.document === fromKey) {
          this.held.delete(key);
          this.merge(entry.workspace, toKey, entry.picks);
          changed = true;
        }
      }
      for (const entry of this.takeDropped(this.droppedDocuments, fromKey)) {
        this.merge(entry.workspace, toKey, entry.picks);
        changed = true;
      }
    }
    if (changed) {
      this.changed(undefined);
    }
  }

  /**
   * A project file was deleted (the tab menu's Remove file, an agent, the
   * disk): its picks go from every workspace, and a workspace's picks for it as a
   * document go. Both are kept in mind for the page's life
   * ({@link fileRenamed}, {@link fileAdded}).
   */
  fileRemoved(path: string): void {
    const abs = WorkspacePicks.absKey(path);
    const docKey = this.documentKey(path)!;
    let changed = false;
    for (const [key, entry] of [...this.held]) {
      if (entry.document === docKey) {
        this.held.delete(key);
        WorkspacePicks.keep(this.droppedDocuments, docKey, entry);
        changed = true;
        continue;
      }
      const kept: PartPick[] = [];
      entry.picks.forEach((pick, index) => {
        if (this.isOf(pick, abs)) {
          WorkspacePicks.keep(this.droppedPicks, abs, { workspace: entry.workspace, document: entry.document, pick, index });
        } else {
          kept.push(pick);
        }
      });
      if (kept.length !== entry.picks.length) {
        changed = true;
        if (kept.length === 0) {
          this.held.delete(key);
        } else {
          this.held.set(key, { ...entry, picks: kept });
        }
      }
    }
    if (changed) {
      this.changed(undefined);
    }
  }

  /**
   * A file appeared on disk: what a deletion of it took this page's life
   * (a checkout that removed and wrote it again) is held again, where it
   * was, unless held again since or past {@link MAX}.
   */
  fileAdded(path: string): void {
    let changed = false;
    for (const dropped of this.takeDropped(this.droppedPicks, WorkspacePicks.absKey(path))) {
      changed = this.restore(dropped) || changed;
    }
    const docKey = this.documentKey(path)!;
    for (const entry of this.takeDropped(this.droppedDocuments, docKey)) {
      this.merge(entry.workspace, docKey, entry.picks);
      changed = true;
    }
    if (changed) {
      this.changed(undefined);
    }
  }

  /** The store's key of a workspace and a document as a caller names it (its absolute path, or none). */
  private keyFor(workspace: string, document: string | null): string {
    return WorkspacePicks.keyOf(workspace, this.documentKey(document));
  }

  /** A document as the store keys it ({@link fileKey}); null for none. */
  private documentKey(document: string | null): string | null {
    return document === null ? null : WorkspacePicks.fileKey(this.root, document);
  }

  /** Whether `pick` is of the project file at `abs` ({@link absKey}): a package's never is, the page never touches its files. */
  private isOf(pick: PartPick, abs: string): boolean {
    return pick.package === undefined && WorkspacePicks.absKey(pick.absPath) === abs;
  }

  /**
   * `pick` of its file at `toPath` now: the absolute path, and the path a
   * frame is told, from the same root the old one was from. Null when the
   * new path is not under it.
   */
  private movedPick(pick: PartPick, toPath: string): PartPick | null {
    const from = WorkspacePicks.absKey(pick.absPath);
    const to = WorkspacePicks.absKey(toPath);
    const base = from.endsWith(`/${pick.path}`) ? from.slice(0, from.length - pick.path.length) : null;
    const path = base !== null && to.startsWith(base) ? to.slice(base.length) : null;
    return path ? { ...pick, absPath: toPath, path } : null;
  }

  /** Put a pick a deletion took back where it was, unless the workspace holds it again or holds {@link MAX}. Whether it did. */
  private restore(dropped: DroppedPick): boolean {
    const key = WorkspacePicks.keyOf(dropped.workspace, dropped.document);
    const picks = [...(this.held.get(key)?.picks ?? [])];
    if (picks.length >= WorkspacePicks.MAX || picks.some(other => WorkspacePicks.same(other, dropped.pick))) {
      return false;
    }
    picks.splice(Math.min(dropped.index, picks.length), 0, dropped.pick);
    this.held.set(key, { workspace: dropped.workspace, document: dropped.document, picks });
    return true;
  }

  /** Add `picks` after what the workspace holds for the document keyed `document`, each file and export once, at most {@link MAX}. */
  private merge(workspace: string, document: string | null, picks: readonly PartPick[]): void {
    const key = WorkspacePicks.keyOf(workspace, document);
    const merged = WorkspacePicks.unique([...(this.held.get(key)?.picks ?? []), ...picks]).slice(0, WorkspacePicks.MAX);
    if (merged.length > 0) {
      this.held.set(key, { workspace, document, picks: merged });
    }
  }

  /** Forget what a deletion took of the workspace's picks for the document keyed `document` that `named` names. */
  private forgetDropped(workspace: string, document: string | null, named: (pick: PartPick) => boolean): void {
    for (const [file, list] of [...this.droppedPicks]) {
      const kept = list.filter(dropped => dropped.workspace !== workspace || dropped.document !== document || !named(dropped.pick));
      if (kept.length === 0) {
        this.droppedPicks.delete(file);
      } else {
        this.droppedPicks.set(file, kept);
      }
    }
    if (document !== null) {
      const list = (this.droppedDocuments.get(document) ?? [])
        .map(entry => (entry.workspace === workspace ? { ...entry, picks: entry.picks.filter(pick => !named(pick)) } : entry))
        .filter(entry => entry.picks.length > 0);
      if (list.length === 0) {
        this.droppedDocuments.delete(document);
      } else {
        this.droppedDocuments.set(document, list);
      }
    }
  }

  /** The list kept in `map` under `key`, taken out of it. */
  private takeDropped<T>(map: Map<string, T[]>, key: string): T[] {
    const list = map.get(key) ?? [];
    map.delete(key);
    return list;
  }

  /** Keep `value` in mind under `key`. */
  private static keep<T>(map: Map<string, T[]>, key: string, value: T): void {
    map.set(key, [...(map.get(key) ?? []), value]);
  }

  /** Something changed: it is written, then told. */
  private changed(origin: unknown): void {
    this.write();
    this.notify(origin);
  }

  private notify(origin: unknown): void {
    for (const listener of [...this.listeners]) {
      try {
        listener(origin);
      } catch (err) {
        console.error('FluidCAD: a listener of the workspaces\' picks failed.', err);
      }
    }
  }

  /** What the store kept for the project, each entry read leniently; nothing without a storage or a root. */
  private read(): HeldPicks[] {
    if (!this.storage || this.root === null) {
      return [];
    }
    let stored: unknown;
    try {
      const raw = this.storage.getItem(WorkspacePicks.storageKey(this.root));
      stored = raw === null ? null : JSON.parse(raw);
    } catch {
      return [];
    }
    const record = WorkspacePicks.isRecord(stored) ? stored : null;
    if (record?.version !== STORED_VERSION || !Array.isArray(record.workspaces)) {
      return [];
    }
    const entries = new Map<string, HeldPicks>();
    for (const raw of record.workspaces) {
      const entry = this.entryOf(raw);
      if (entry && !entries.has(WorkspacePicks.keyOf(entry.workspace, entry.document))) {
        entries.set(WorkspacePicks.keyOf(entry.workspace, entry.document), entry);
      }
    }
    return [...entries.values()];
  }

  /**
   * A stored entry as the store holds one: a workspace's id, a document's path
   * from the root (one that does not climb) or null, and its picks, each read by {@link pickOf}, each
   * file and export once, at most {@link MAX}. Null for an entry that is
   * broken or not of this shape, or holds no pick that is.
   */
  private entryOf(raw: unknown): HeldPicks | null {
    if (!WorkspacePicks.isRecord(raw) || typeof raw.workspace !== 'string' || raw.workspace === '' || !Array.isArray(raw.picks)) {
      return null;
    }
    const document = raw.document === null ? null : typeof raw.document === 'string' && WorkspacePicks.isRelative(raw.document) ? raw.document : undefined;
    if (document === undefined) {
      return null;
    }
    const picks = WorkspacePicks.unique(raw.picks.map(pick => this.pickOf(pick)).filter((pick): pick is PartPick => pick !== null))
      .slice(0, WorkspacePicks.MAX);
    return picks.length > 0 ? { workspace: raw.workspace, document, picks } : null;
  }

  /**
   * A stored pick made anew of the fields a {@link PartPick} has, each of
   * its kind: an absolute path, a path that is relative and does not climb,
   * an export, a kind, a name, a count and a package when it has them. A
   * project file's pick must name the same file both ways (the absolute
   * path ends with the relative one), as a rename reads it. Null for
   * anything else.
   */
  private pickOf(raw: unknown): PartPick | null {
    if (!WorkspacePicks.isRecord(raw)) {
      return null;
    }
    const { absPath, path, exportName, kind, name, quantity } = raw;
    const pkg = raw.package;
    if (typeof absPath !== 'string' || !/^([/\\]|[A-Za-z]:[/\\])/.test(absPath) || typeof path !== 'string' || !WorkspacePicks.isRelative(path)
      || typeof exportName !== 'string' || exportName === '' || (kind !== 'part' && kind !== 'assembly')) {
      return null;
    }
    const made: PartPick = { absPath, path, exportName, kind, name: typeof name === 'string' && name !== '' ? name : exportName };
    if (quantity !== undefined) {
      if (!Number.isSafeInteger(quantity) || (quantity as number) < 1) {
        return null;
      }
      made.quantity = quantity as number;
    }
    if (pkg !== undefined) {
      if (!WorkspacePicks.isRecord(pkg) || typeof pkg.name !== 'string' || pkg.name === '' || typeof pkg.version !== 'string' || pkg.version === '') {
        return null;
      }
      made.package = { name: pkg.name, version: pkg.version };
    } else if (!WorkspacePicks.absKey(absPath).endsWith(`/${path}`)) {
      return null;
    }
    return made;
  }

  /** Write what the store holds, under the project's key; nothing without a storage or a root. */
  private write(): void {
    if (!this.storage || this.root === null) {
      return;
    }
    const key = WorkspacePicks.storageKey(this.root);
    try {
      if (this.held.size === 0) {
        this.storage.removeItem(key);
        return;
      }
      const stored: StoredPicks = { version: STORED_VERSION, workspaces: [...this.held.values()] };
      this.storage.setItem(key, JSON.stringify(stored));
    } catch (err) {
      // A browser that keeps nothing, or a full store: the picks last the page's life.
      console.warn('FluidCAD: the workspaces\' picks could not be kept.', err);
    }
  }

  /** `picks` with each file and export once, the first kept. */
  private static unique(picks: readonly PartPick[]): PartPick[] {
    const seen = new Set<string>();
    return picks.filter((pick) => {
      const key = WorkspacePicks.refKey(pick);
      if (seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    });
  }

  /** Whether two picks are of the same file and export, as a frame names them. */
  private static same(a: PickRef, b: PickRef): boolean {
    return a.path === b.path && a.exportName === b.exportName;
  }

  /** A pick's file and export as one string. */
  private static refKey(ref: PickRef): string {
    return `${ref.path}\u0000${ref.exportName}`;
  }

  /** A path from a root: a string that is not empty, does not start at a root or a drive, and does not climb. */
  private static isRelative(path: string): boolean {
    return path !== '' && !/^([/\\]|[A-Za-z]:)/.test(path) && !path.split(/[/\\]/).includes('..');
  }

  private static isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }
}
