import type { DraftKeeper } from '../project/kept-project';
import type { ModelEntry, ProjectModels } from './models';

export interface EditorDraftsOptions {
  models: ProjectModels;
  keeper: DraftKeeper;
  /** Shows a file whose unsaved text came back. */
  onRestored(entry: ModelEntry): void;
  /** {@link EditorDrafts.clashes} changed. */
  onClashes(): void;
  /** The user saves a file that is in {@link EditorDrafts.clashes}: asks which text stays. Resolves once that is settled, or left. */
  ask(clash: Clash): Promise<void>;
}

/** An unsaved text, and what another program made of its file meanwhile. */
export interface Clash {
  absPath: string;
  path: string;
  /** As it is when it is read: the typing goes on. */
  readonly mine: string;
  /** Null when the file is gone. */
  theirs: string | null;
}

/** How long after a keystroke the text is kept. */
const KEEP_MS = 250;

/**
 * What is typed and not saved, kept outside the page while it is unsaved,
 * and brought back when the project opens again. A file still changes only
 * when it is saved.
 *
 * It also stands between an unsaved text and a file that changed under it:
 * neither replaces the other until the user says which. That is asked for by
 * the desktop's editors in their own way; here the page has to.
 */
export class EditorDrafts {
  private readonly models: ProjectModels;
  private readonly keeper: DraftKeeper;
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** The files a draft is kept of, by absolute path, with their relative ones. */
  private readonly kept = new Map<string, string>();
  /** What the files held that are unsaved, and changed under it. */
  private readonly changed = new Map<string, string | null>();
  private writing: Promise<unknown> = Promise.resolve();
  private writes = 0;

  constructor(private readonly options: EditorDraftsOptions) {
    this.models = options.models;
    this.keeper = options.keeper;
    this.models.onContentChange((entry) => this.schedule(entry));
    this.models.onDirtyChange(() => this.sweep());
    this.models.beforeSave = (entry) => this.maySave(entry);
    this.keeper.onStored(() => this.sweep());
    this.keeper.beforeLeaving({
      isBehind: () => this.timers.size > 0 || this.writes > 0,
      flush: () => this.flush(),
    });
  }

  get clashes(): Clash[] {
    return [...this.changed].flatMap(([absPath, theirs]) => {
      const entry = this.models.get(absPath);
      return entry ? [{ absPath, path: entry.relPath, get mine() { return entry.model.getValue(); }, theirs }] : [];
    });
  }

  /** Puts back what was unsaved when the project was last open. */
  async restore(): Promise<void> {
    for (const { path, text, base } of await this.keeper.all().catch(() => [])) {
      let entry = this.models.list().find(({ relPath }) => relPath === path);
      const theirs = entry ? entry.model.getValue() : null;
      if (theirs === text) {
        await this.keeper.drop(path);
        continue;
      }
      if (!entry) {
        // The typing outlives the file: it needs one to be in.
        entry = this.models.createUnsaved(path, base);
      }
      this.kept.set(entry.absPath, path);
      entry.savedText = base;
      this.models.setContentAsEdit(entry.absPath, text);
      if (theirs !== base) {
        this.clash(entry, theirs);
      }
      this.options.onRestored(entry);
    }
  }

  /** The file of an unsaved text was changed by another program. */
  clash(entry: ModelEntry, theirs: string | null): void {
    if (theirs === entry.savedText) {
      this.changed.delete(entry.absPath);
    } else {
      this.changed.set(entry.absPath, theirs);
    }
    this.options.onClashes();
  }

  /** The user chose. Theirs replaces the text; mine stays, unsaved, and may now replace the file. */
  settle({ absPath, theirs }: Clash, keep: 'mine' | 'theirs'): void {
    const entry = this.models.get(absPath);
    this.changed.delete(absPath);
    if (entry && keep === 'mine') {
      entry.savedText = theirs ?? '';
      this.schedule(entry);
    } else if (entry && theirs === null) {
      this.drop(absPath);
      this.models.forget(absPath);
    } else if (entry) {
      this.models.setContentAsEdit(absPath, theirs!);
      this.models.markSaved(absPath, entry.mtimeMs);
    }
    this.options.onClashes();
  }

  async flush(): Promise<void> {
    [...this.timers.keys()].forEach((absPath) => this.keep(absPath));
    await this.writing;
  }

  private async maySave(entry: ModelEntry): Promise<boolean> {
    const clash = this.clashes.find(({ absPath }) => absPath === entry.absPath);
    if (clash) {
      await this.options.ask(clash);
    }
    return !this.changed.has(entry.absPath) && this.models.isDirty(entry.absPath);
  }

  private schedule({ absPath }: ModelEntry): void {
    if (!this.timers.has(absPath)) {
      this.timers.set(absPath, setTimeout(() => this.keep(absPath), KEEP_MS));
    }
  }

  private keep(absPath: string): void {
    clearTimeout(this.timers.get(absPath));
    this.timers.delete(absPath);
    const entry = this.models.get(absPath);
    if (!entry || !this.isNeeded(absPath)) {
      this.sweep();
      return;
    }
    this.kept.set(absPath, entry.relPath);
    this.write(() => this.keeper.keep({ path: entry.relPath, text: entry.model.getValue(), base: entry.savedText }));
  }

  /** Drops the drafts of what is saved, and stored. A file that got another name is unsaved under it without a keystroke. */
  private sweep(): void {
    for (const absPath of this.models.dirtyPaths()) {
      if (!this.kept.has(absPath)) {
        this.schedule(this.models.get(absPath)!);
      }
    }
    for (const absPath of this.changed.keys()) {
      if (!this.models.isDirty(absPath)) {
        this.changed.delete(absPath);
        this.options.onClashes();
      }
    }
    for (const absPath of this.kept.keys()) {
      if (!this.isNeeded(absPath)) {
        this.drop(absPath);
      }
    }
  }

  private isNeeded(absPath: string): boolean {
    const entry = this.models.get(absPath);
    return entry !== undefined && (this.models.isDirty(absPath) || !this.keeper.isStored(entry.relPath, entry.savedText));
  }

  private drop(absPath: string): void {
    const path = this.kept.get(absPath);
    if (path !== undefined) {
      this.kept.delete(absPath);
      this.write(() => this.keeper.drop(path));
    }
  }

  /** One after the other: a draft that is dropped must not come after itself. A browser that keeps none has the text in the page. */
  private write(action: () => Promise<void>): void {
    this.writes++;
    this.writing = this.writing.then(action).catch(() => undefined).finally(() => { this.writes--; });
  }
}
