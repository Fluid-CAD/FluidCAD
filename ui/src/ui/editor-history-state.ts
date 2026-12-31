/** Which way the editor's history can be stepped. */
export type HistorySteps = { undo: boolean; redo: boolean };

/** A buffer's own undo stack, as much of it as can be asked: a Monaco model answers both. */
export type HistoryBuffer = { canUndo(): boolean; canRedo(): boolean };

export type EditorHistoryStateDeps = {
  /** An editor host has declared undo and redo (`editor-capabilities`): what the page's own Undo and Redo go by. */
  available(): boolean;
  /**
   * The buffer of the file on screen: null while it has none (the file is
   * not loaded in the editor, so nothing was edited there yet), and
   * `'unknown'` where the editor is not the page's own and its stack cannot
   * be asked (VS Code, Neovim): both steps are then offered for as long as
   * the editor is there, as the page's own buttons offer them.
   */
  buffer(): HistoryBuffer | null | 'unknown';
};

/**
 * Whether there is a step to undo and one to redo in the editor's history
 * of the file on screen, for the buttons that grey without one (a drawing's
 * Undo and Redo).
 *
 * The state is read, never kept apart from the editor: {@link refresh}
 * reads it again and tells the listeners when it changed. The page calls it
 * wherever the answer can change: a buffer's content changed (every edit,
 * undo and redo, and a file read again from disk), the file on screen
 * changed (a tab switch), the editor came or went.
 */
export class EditorHistoryState {
  private current: HistorySteps = { undo: false, redo: false };
  private readonly listeners = new Set<(steps: HistorySteps) => void>();

  constructor(private readonly deps: EditorHistoryStateDeps) {
    this.current = this.read();
  }

  /** The steps there are now, as last read. */
  get steps(): HistorySteps {
    return { ...this.current };
  }

  /** Whether `action` has a step to take, read now. */
  can(action: 'undo' | 'redo'): boolean {
    return this.read()[action];
  }

  /** Read the editor again; the listeners hear of a change. */
  refresh(): void {
    const next = this.read();
    if (next.undo === this.current.undo && next.redo === this.current.redo) {
      return;
    }
    this.current = next;
    for (const listener of [...this.listeners]) {
      listener({ ...next });
    }
  }

  /** Told at once of the steps there are, then of every change. */
  subscribe(listener: (steps: HistorySteps) => void): () => void {
    this.listeners.add(listener);
    listener(this.steps);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private read(): HistorySteps {
    if (!this.deps.available()) {
      return { undo: false, redo: false };
    }
    const buffer = this.deps.buffer();
    if (buffer === 'unknown') {
      return { undo: true, redo: true };
    }
    return buffer ? { undo: buffer.canUndo(), redo: buffer.canRedo() } : { undo: false, redo: false };
  }
}
