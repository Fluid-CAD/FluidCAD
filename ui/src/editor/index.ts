import { setupMonaco, monaco } from './monaco-setup';
import { EditorPane } from './editor-pane';
import { editorUnderTouch, opensOnArrival } from './editor-touch';
import type { LeftSlot, LeftSlotOccupant } from '../ui/left-slot';
import { ProjectModels, type ModelEntry } from './models';
import { loadEngineTypes, loadOcctTypes, packageTypes } from './engine-types';
import { OcctTypes } from './occt-types';
import { QuickOpen } from './quick-open';
import type { FileTab, OtherTabs } from './tabs';
import {
  createProjectFile,
  createProjectFolder,
  deleteProjectFile,
  fetchFileKinds,
  fetchProjectEditorState,
  closeProjectFile,
  openProjectFile,
  readProjectFile,
  renameProjectFile,
  saveProjectEditorState,
  type FileKind,
  type ImportUpdateResult,
  type RenameResult,
} from './editor-api';
import { EditorHost } from './host/editor-host';
import { FileKinds, type FileKindInfo } from './file-kinds';
import { splitModelName } from './model-name';
import { replaceSpecifiers } from './import-specifiers';
import { Diagnostics, type CompileError } from './diagnostics';
import { EditorDrafts, type Clash } from './drafts';
import { Breakpoints } from './breakpoints';
import type { DraftKeeper } from '../project/kept-project';
import type { SceneObjectRender, SourceLocation } from '../types';

/**
 * The in-page code editor, assembled.
 *
 * Reached through a dynamic `import()` from `main.ts`, so Monaco lands in its
 * own chunk: a viewport-only host (`?editor=0`, the hub)
 * never downloads it, and the scene renders before the editor is even fetched.
 * The scene is the product; the editor is a pane beside it (Invariant 7).
 */

export interface EditorSurfaceDeps {
  /** `#fluidcad-viewer` — the positioning context every overlay shares. */
  container: HTMLElement;
  /** Send a message to the server over the UI WebSocket. */
  send(msg: unknown): boolean;
  /**
   * Hand the top bar the tab strip's state to render: `shownPath` is the
   * tab whose content fills the project (the underline), the scene's
   * model or a document whose page is in its place.
   */
  setTabs(tabs: FileTab[], activePath: string | null, currentModelPath: string | null, shownPath: string | null): void;
  /** Name the project in the top bar, once loading it reveals its root. */
  setProjectName?(name: string): void;
  /** The left slot the pane docks in, and the editor's place in it (see `EditorPaneOptions`). */
  slot: LeftSlot;
  occupant: LeftSlotOccupant;
  initialOpen?: boolean;
  /**
   * Whether {@link initialOpen} is the user's own press for the pane (true)
   * or the "open at startup" preference alone (false). Under touch only a
   * press opens the pane (editor-touch.ts). Absent: the editor goes by
   * whether the panel rail's Code button was pressed.
   */
  initialOpenAsked?: boolean;
  onOpenChange?(open: boolean): void;
  /** Report a refused edit to the user, through the UI's own toast. */
  onEditRefused?(message: string): void;
  /** "Create drawing…" of a part's file, asked for in the `+` picker: the owner's dialog, as for the tab menu's. */
  onCreateDrawing?(absPath: string): void;
  /**
   * A document's tab became active: a file whose kind (`FileKinds`) is
   * `document`, such as a `*.params.js` or an `.html` file. What it is for
   * is what its kind opens (`kind.workspace`: the Parameters column for a params file, the
   * page in the model's place for an `.html` one), so that is what opening
   * it shows; its code only on an explicit {@link EditorSurface.gotoSource}
   * or the pane's toggle. Called on every activation, the same tab's again
   * included, with how it came about ({@link DocumentActivation}): the page
   * decides what opens on a jump to the code or a restored session.
   * Returns true when what it opened is in the model's place (an `.html`
   * page): the tab is then the one the main area shows, and wears the
   * underline the model's tab otherwise wears.
   */
  onOpenDocument?(absPath: string, kind: FileKindInfo, activation: DocumentActivation): boolean | void;
  /**
   * The document {@link onOpenDocument} opened is no longer the active tab:
   * another tab became active, or it was closed or renamed with none to
   * follow it. Not called between two documents: the next
   * {@link onOpenDocument} says the last one is left.
   */
  onLeaveDocument?(): void;
  /**
   * A tab's file was renamed (`POST /api/files/rename`, which rewrote the
   * files importing it): its absolute path before and after. Called once
   * the server answered, before the scene is pointed at the new name. The
   * server's watcher tells the same rename as the old file removed and a new
   * one added, in either order against this call.
   */
  onFileRenamed?(fromAbsPath: string, toAbsPath: string): void;
  /**
   * Where no server is behind the page, and a tab that ends would take what
   * is typed with it: unsaved text is kept, and comes back ({@link EditorDrafts}).
   */
  unsaved?: {
    keeper: DraftKeeper;
    /** The unsaved texts of these files are back, as the project was opened. */
    onRestored(paths: string[]): void;
    /** All the files that changed under an unsaved text, now that there is one more or less. */
    onClashes(clashes: Clash[]): void;
    /** The user saves over such a file: asks which text stays. Resolves once {@link EditorSurface.settleClash} was called, or the question dismissed. */
    ask(clash: Clash): Promise<void>;
  };
  /**
   * The engine renders nothing until the user edits or asks, and unsaved text
   * coming back is neither. True only where the page can stop its engine.
   */
  isRenderHeld?(): boolean;
}

/**
 * How a document's tab became active ({@link EditorSurfaceDeps.onOpenDocument}).
 * `reveal` absent: the user opened it, by a tab click or a quick-open pick.
 * True: a jump to its code ({@link EditorSurface.gotoSource}), the code pane
 * opening with it. False: activated with the pane left as it is — the last
 * session's tabs coming back, a closed tab's neighbour taking over.
 */
export type DocumentActivation = { reveal?: boolean };

/** Fence languages {@link EditorSurface.colorize} knows, to the Monaco language that tokenizes them. */
const COLORIZE_LANGUAGES: Record<string, string> = {
  js: 'javascript',
  javascript: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  ts: 'typescript',
  typescript: 'typescript',
  tsx: 'typescript',
};

export class EditorSurface {
  readonly pane: EditorPane;
  readonly models = new ProjectModels();
  private readonly quickOpen: QuickOpen;
  private readonly host: EditorHost;
  private readonly diagnostics: Diagnostics;
  private readonly breakpoints: Breakpoints;
  /** Open tabs, in strip order. Absolute paths. */
  private openTabs: string[] = [];
  private activePath: string | null = null;
  /** The model (`.part.js` / `.assembly.js` / `.fluid.js`) the scene was last rendered from. */
  private currentModelPath: string | null = null;
  /** The document tab {@link EditorSurfaceDeps.onOpenDocument} opened, while it stays the active tab. */
  private documentPath: string | null = null;
  /** {@link documentPath}'s workspace is in the model's place: its tab is the one the main area shows. */
  private documentShown = false;
  private drafts: EditorDrafts | null = null;
  /** No scene came since the page was connected, so the next is of the files as they are saved. */
  private isEngineNew = true;

  private constructor(private readonly deps: EditorSurfaceDeps) {
    this.pane = new EditorPane({
      container: deps.container,
      slot: deps.slot,
      occupant: deps.occupant,
      // Under touch only a press opens the pane, never the preference.
      initialOpen: opensOnArrival(deps.initialOpen, deps.initialOpenAsked),
      onOpenChange: deps.onOpenChange,
    });
    this.quickOpen = new QuickOpen({
      onOpen: (entry) => void this.openFile(entry.absPath),
      onCreate: (relPath) => void this.createFile(relPath),
      onCreateFolder: (relPath) => this.createFolder(relPath),
      // A drawing asked for while a part's tab is active is a drawing of that part.
      drawingSubject: () => {
        const active = this.activePath ? this.models.get(this.activePath) : undefined;
        const isPart = active && splitModelName(active.relPath.split('/').pop() ?? active.relPath)?.type === 'Part';
        return isPart ? { path: active.relPath, absPath: active.absPath } : null;
      },
      onCreateDrawing: deps.onCreateDrawing ? (absPath) => deps.onCreateDrawing?.(absPath) : undefined,
    });
    this.diagnostics = new Diagnostics(this.models);
    this.breakpoints = new Breakpoints({
      models: this.models,
      applyCode: (absPath, newCode) => this.host.applyExternalResult(absPath, newCode),
    });
    this.host = new EditorHost({
      models: this.models,
      currentModelPath: () => this.currentModelPath,
      reveal: (absPath, line, column, revealPane) =>
        this.gotoSource({ filePath: absPath, line: line ?? 1, column: column ?? 0 }, { revealPane }),
      onBreakpointsChanged: (absPath) => this.breakpoints.refresh(absPath),
      onError: (message) => deps.onEditRefused?.(message),
    });
    this.models.onDirtyChange((dirtyPaths) => {
      this.renderTabs();
      // The MCP source tools read this before writing, so an agent never
      // clobbers something the user has unsaved in the page.
      this.deps.send({ type: 'editor-dirty-state', dirtyFiles: dirtyPaths });
    });
  }

  static async install(deps: EditorSurfaceDeps): Promise<EditorSurface> {
    setupMonaco();
    const surface = new EditorSurface(deps);
    // Models first: they are what the language service knows about, and the
    // declarations are only useful once there is something to check. The
    // file kinds come with them: which tab is a model and which a document.
    await Promise.all([
      surface.models.loadProject().catch((err) => {
        console.warn('FluidCAD: could not load project files:', err);
      }),
      FileKinds.load(fetchFileKinds),
    ]);
    const root = surface.models.projectPath;
    if (root) {
      deps.setProjectName?.(root.split(/[\\/]/).pop() || root);
    }
    void loadEngineTypes();
    // The pinned packages' sources; the page refreshes them when the pins change.
    void surface.refreshPackageTypes();
    // Raw OpenCascade's declarations (~2 MB) only once a file reaches it.
    OcctTypes.watch(monaco.editor, loadOcctTypes);
    surface.installEditorCommands();
    await surface.restoreTabs().catch(() => undefined);
    await surface.restoreDrafts();
    return surface;
  }

  /** From here on unsaved text is kept, where the page has to; what is there from before is put back first. */
  private async restoreDrafts(): Promise<void> {
    const { unsaved } = this.deps;
    if (!unsaved) {
      return;
    }
    const restored: ModelEntry[] = [];
    this.drafts = new EditorDrafts({
      models: this.models,
      keeper: unsaved.keeper,
      onRestored: (entry) => restored.push(entry),
      onClashes: () => unsaved.onClashes(this.drafts!.clashes),
      ask: (clash) => unsaved.ask(clash),
    });
    await this.drafts.restore();
    for (const { absPath } of restored) {
      await this.openFile(absPath, { activate: this.activePath === null, reveal: false });
    }
    if (restored.length > 0) {
      if (!this.deps.isRenderHeld?.()) {
        void this.host.renderUnsaved();
      }
      unsaved.onRestored(restored.map(({ relPath }) => relPath));
    }
  }

  /** The user said which text stays of a file that changed under an unsaved one. */
  settleClash(clash: Clash, keep: 'mine' | 'theirs'): void {
    this.drafts?.settle(clash, keep);
    this.breakpoints.refresh(clash.absPath);
    this.host.scheduleLiveRender(clash.absPath);
    this.renderTabs();
  }

  // ---------------------------------------------------------------------------
  // Pane
  // ---------------------------------------------------------------------------

  isOpen(): boolean {
    return this.pane.isOpen();
  }

  toggle(): void {
    this.pane.toggle();
    if (this.pane.isOpen() && this.activePath) {
      void this.showFile(this.activePath);
    }
  }

  setOpen(open: boolean): void {
    this.pane.setOpen(open);
  }

  // ---------------------------------------------------------------------------
  // Tabs
  // ---------------------------------------------------------------------------

  /** The `+` button in the top bar — and the desktop menu's Find File. */
  showQuickOpen(anchor: HTMLElement): void {
    void this.quickOpen.open(anchor);
  }

  /**
   * Save the active buffer.
   *
   * Public because the desktop shell's File ▸ Save takes the accelerator before
   * the page ever sees the keystroke: a native menu item claims Cmd/Ctrl+S at
   * the application level, so Monaco's own binding never fires and the menu has
   * to reach the same code.
   */
  async saveActive(): Promise<void> {
    if (this.activePath) {
      await this.models.save(this.activePath);
    }
  }

  /** Every dirty buffer, for File ▸ Save All. */
  async saveAll(): Promise<void> {
    for (const absPath of this.openTabs) {
      if (this.models.isDirty(absPath)) {
        await this.models.save(absPath);
      }
    }
  }

  /**
   * Open a file as a tab and make it active. Activating a model (any fluid
   * script kind) re-renders the scene from it; a helper leaves the viewport
   * alone.
   */
  async openFile(path: string, options: { activate?: boolean; reveal?: boolean } = {}): Promise<void> {
    let entry: ModelEntry;
    try {
      entry = await this.models.ensure(path);
    } catch (err) {
      console.warn(`FluidCAD: could not open ${path}:`, err);
      return;
    }
    if (!this.openTabs.includes(entry.absPath)) {
      this.openTabs.push(entry.absPath);
      this.persistTabs();
    }
    if (options.activate !== false) {
      await this.activateTab(entry.absPath, { reveal: options.reveal });
    } else {
      this.renderTabs();
    }
  }

  /**
   * @param reveal open the pane as part of activating. For a model, only an
   * explicit "show me the code" gesture ({@link gotoSource}) passes true — the
   * editor is hidden by default and neither a tab click, a quick-open pick nor
   * following the scene into a new file may pop it open (Invariant 7). A plain
   * source file is the exception: it has no scene, so its code is the only
   * thing opening it can mean, and the pane opens unless the caller says
   * otherwise. A document (a params file, an `.html` page) is not plain
   * source: opening it opens the Parameters column or its workspace instead
   * ({@link EditorSurfaceDeps.onOpenDocument}, told how it was activated:
   * an `.html` page shows whatever the `reveal`, a params file's column
   * only with none), and only an explicit reveal opens its code. Activating
   * any other tab leaves the document. If the file has to be loaded into
   * Monaco first, that happens while the pane is still hidden.
   */
  async activateTab(absPath: string, options: { reveal?: boolean } = {}): Promise<void> {
    const entry = this.models.get(absPath);
    if (!entry) {
      return;
    }
    this.activePath = absPath;
    this.persistTabs();
    const documentKind = FileKinds.documentOf(absPath);
    if (options.reveal ?? (entry.kind !== 'model' && documentKind === null)) {
      this.pane.setOpen(true);
    }
    if (documentKind) {
      this.enterDocument(absPath, documentKind, options.reveal === undefined ? {} : { reveal: options.reveal });
    } else if (this.documentPath !== null) {
      this.leaveDocument();
    }
    await this.showFile(absPath);
    // A model tab owns the scene. `currentModelPath` follows the render, not
    // the click, so it doesn't lie while the render is still in flight.
    if (entry.kind === 'model' && absPath !== this.currentModelPath) {
      await openProjectFile(entry.relPath).catch((err) => {
        console.warn(`FluidCAD: could not render ${entry.relPath}:`, err);
      });
    }
    this.renderTabs();
  }

  closeTab(absPath: string): void {
    const index = this.openTabs.indexOf(absPath);
    if (index === -1) {
      return;
    }
    // Never orphan the scene: prefer another model tab, then anything.
    this.dropTabs([absPath], (remaining) =>
      remaining.find((path) => this.models.get(path)?.kind === 'model') ??
      remaining[Math.min(index, remaining.length - 1)] ??
      null);
  }

  /**
   * The tab menu's Close other tabs: close every tab but `absPath`, or only
   * those on one side of it. If the active tab is among them, `absPath` takes
   * over — it is the tab the user is pointing at.
   */
  closeOtherTabs(absPath: string, which: OtherTabs): void {
    const index = this.openTabs.indexOf(absPath);
    if (index === -1) {
      return;
    }
    const closing = this.openTabs.filter((_, i) =>
      which === 'left' ? i < index : which === 'right' ? i > index : i !== index);
    if (closing.length > 0) {
      this.dropTabs(closing, () => absPath);
    }
  }

  /**
   * Take `closing` off the strip. When the active tab goes, `successor` names
   * the tab to activate from the ones that remain.
   */
  private dropTabs(closing: string[], successor: (remaining: string[]) => string | null): void {
    const current = this.currentModelPath;
    this.openTabs = this.openTabs.filter((path) => !closing.includes(path));
    this.persistTabs();

    // The scene shows an open model tab, or nothing. Closing the file it was
    // rendered from, with no other model tab to fall back on, empties it —
    // a viewport still showing a file nobody has open would be a lie.
    const entry = current && closing.includes(current) ? this.models.get(current) : undefined;
    const modelTabRemains = this.openTabs.some((path) => this.models.get(path)?.kind === 'model');
    if (entry && !modelTabRemains) {
      this.currentModelPath = null;
      void closeProjectFile(entry.relPath).catch((err) => {
        console.warn(`FluidCAD: could not close ${entry.relPath}:`, err);
      });
    }

    if (this.activePath && closing.includes(this.activePath)) {
      const next = successor(this.openTabs);
      this.activePath = next;
      if (next) {
        void this.activateTab(next, { reveal: this.pane.isOpen() });
        return;
      }
      // No tab is active now: nor is the document that was.
      this.leaveDocument();
    }
    // Closing a tab does not dispose its model — the language service still
    // needs it to cross-complete.
    this.renderTabs();
  }

  /**
   * Delete the file behind a tab from disk — the tab menu's Remove file, once
   * the user has confirmed it. The tab closes and the buffer goes with it,
   * unsaved edits included.
   */
  async removeFile(absPath: string): Promise<void> {
    const entry = this.models.get(absPath);
    if (!entry) {
      return;
    }
    try {
      await deleteProjectFile(entry.relPath);
    } catch (err) {
      this.deps.onEditRefused?.(`Could not remove ${entry.relPath}: ${(err as Error).message}`);
      return;
    }
    const wasActive = this.activePath === absPath;
    this.closeTab(absPath);
    // Closing re-targets the scene through the tab it activates, or empties
    // it when no model tab is left. A scene rendered from this file while
    // another tab was active would keep showing a file that no longer
    // exists: hand it to the first model tab still open.
    if (!wasActive && this.currentModelPath === absPath) {
      const next = this.openTabs.map((path) => this.models.get(path)).find((open) => open?.kind === 'model');
      if (next) {
        void openProjectFile(next.relPath).catch((err) => {
          console.warn(`FluidCAD: could not render ${next.relPath}:`, err);
        });
      }
    }
    // Gone from the language service too: its importers now report the
    // missing file, as they would after any deletion.
    this.breakpoints.forget(absPath);
    this.models.forget(absPath);
  }

  /** The strip was dragged into a new order. Only a permutation of the open tabs is accepted. */
  reorderTabs(absPaths: string[]): void {
    const current = this.openTabs.slice().sort();
    const proposed = absPaths.slice().sort();
    if (current.length !== proposed.length || current.some((path, index) => path !== proposed[index])) {
      return;
    }
    this.openTabs = absPaths.slice();
    this.persistTabs();
    this.renderTabs();
  }

  /**
   * Rename the file behind a tab, in its own folder. The tab keeps its slot
   * and its buffer — unsaved edits included — and if the scene was rendered
   * from the file, the server is re-pointed at the new name so the viewport
   * keeps following the same file.
   */
  async renameTab(absPath: string, newBasename: string): Promise<void> {
    const entry = this.models.get(absPath);
    if (!entry) {
      return;
    }
    const folder = entry.relPath.includes('/') ? entry.relPath.slice(0, entry.relPath.lastIndexOf('/') + 1) : '';
    const newRelPath = `${folder}${newBasename}`;
    if (newRelPath === entry.relPath) {
      return;
    }
    // Unsaved buffers go along: their imports are rewritten in the text we
    // hold, not on the disk underneath them.
    const buffers: Record<string, string> = {};
    for (const dirtyPath of this.models.dirtyPaths()) {
      const dirty = this.models.get(dirtyPath);
      if (dirty) {
        buffers[dirty.relPath] = dirty.model.getValue();
      }
    }
    let renamed: RenameResult;
    try {
      renamed = await renameProjectFile(entry.relPath, newRelPath, { updateImports: true, buffers });
    } catch (err) {
      this.deps.onEditRefused?.(`Could not rename ${entry.relPath}: ${(err as Error).message}`);
      this.renderTabs();
      return;
    }
    const next = this.models.rename(absPath, renamed.absPath, renamed.path, renamed.kind, renamed.mtimeMs);
    if (!next) {
      return;
    }
    // What the page keeps per file (the workspaces open beside a model) follows it.
    this.deps.onFileRenamed?.(absPath, next.absPath);

    // Same slot, new key — and never the same file twice, should the watcher
    // have opened the new path in the meantime.
    const index = this.openTabs.indexOf(absPath);
    this.openTabs = this.openTabs.filter((path) => path !== next.absPath);
    if (index !== -1) {
      this.openTabs.splice(Math.min(index, this.openTabs.length), 0, next.absPath);
    }
    if (this.activePath === absPath) {
      this.activePath = next.absPath;
    }
    // The document opened under the old name is left: the workspace it opened
    // goes. Still the active tab, and still a document, it is entered again
    // under its new name, so the tab keeps showing what it was for.
    if (this.documentPath === absPath) {
      this.leaveDocument();
      const renamedKind = FileKinds.documentOf(next.absPath);
      if (renamedKind && this.activePath === next.absPath) {
        this.enterDocument(next.absPath, renamedKind, { reveal: false });
      }
    }
    const wasCurrentModel = this.currentModelPath === absPath;
    if (wasCurrentModel) {
      this.currentModelPath = next.absPath;
    }

    // Swap the visible buffer before the old model goes, keeping the caret
    // and scroll where they were.
    const editor = this.pane.getEditor();
    if (editor && editor.getModel() === entry.model) {
      const viewState = editor.saveViewState();
      editor.setModel(next.model);
      if (viewState) {
        editor.restoreViewState(viewState);
      }
    }
    this.breakpoints.forget(absPath);
    this.models.forget(absPath);
    this.adoptImportUpdates(renamed.imports, buffers, entry.relPath, next.relPath);
    this.breakpoints.refreshAll();
    this.persistTabs();
    this.renderTabs();
    this.reportSkippedImports(renamed.imports, entry.relPath, next.relPath);

    // The server still holds the old name as its current file. A live render
    // of the buffer under the new one re-points it — and, unlike re-opening
    // from disk, keeps whatever is unsaved on screen.
    if (wasCurrentModel) {
      this.host.scheduleLiveRender(next.absPath);
    }
  }

  private async createFolder(relPath: string): Promise<void> {
    try {
      await createProjectFolder(relPath);
    } catch (err) {
      console.warn(`FluidCAD: could not create folder ${relPath}:`, err);
      throw err;
    }
  }

  private async createFile(relPath: string): Promise<void> {
    try {
      const created = await createProjectFile(relPath);
      await this.openFile(created.absPath);
    } catch (err) {
      console.warn(`FluidCAD: could not create ${relPath}:`, err);
    }
  }

  /**
   * Land the importer rewrites a rename produced. A file the server wrote on
   * disk is adopted as saved text; one it rewrote from a buffer we sent lands
   * as an edit and stays unsaved. Either way the buffer may have moved on
   * during the round trip — then only the import paths are substituted, so
   * nothing typed meanwhile is lost.
   */
  private adoptImportUpdates(
    imports: ImportUpdateResult | undefined,
    sent: Record<string, string>,
    oldRelPath: string,
    newRelPath: string,
  ): void {
    if (!imports) {
      return;
    }
    for (const update of imports.updated) {
      const target = this.models.get(update.absPath);
      if (!target) {
        continue;
      }
      // The renamed file was sent under its old name.
      const sentText = sent[update.path === newRelPath ? oldRelPath : update.path];
      const current = target.model.getValue();
      const unchangedSinceSent = sentText !== undefined ? current === sentText : !this.models.isDirty(update.absPath);
      if (unchangedSinceSent) {
        this.models.setContentAsEdit(update.absPath, update.content);
        if (update.mtimeMs !== null) {
          this.models.markSaved(update.absPath, update.mtimeMs);
        }
      } else {
        this.models.setContentAsEdit(update.absPath, replaceSpecifiers(current, update.replacements));
      }
    }
  }

  /** The rename went through, but these importers still name the old file — say so. */
  private reportSkippedImports(imports: ImportUpdateResult | undefined, oldRelPath: string, newRelPath: string): void {
    if (!imports || (imports.skipped.length === 0 && !imports.truncated)) {
      return;
    }
    const reasons = imports.skipped.map((skip) => `${skip.path} (${skip.reason})`);
    if (imports.truncated) {
      reasons.push('files past the project listing cap were not checked');
    }
    this.deps.onEditRefused?.(
      `Renamed to ${newRelPath}, but some imports still point at ${oldRelPath}: ${reasons.join('; ')}.`,
    );
  }

  /** A document's tab is active: the page opens its workspace. Entering it leaves the last document, if another: the page is told once. */
  private enterDocument(absPath: string, kind: FileKindInfo, activation: DocumentActivation): void {
    this.documentPath = absPath;
    this.documentShown = this.deps.onOpenDocument?.(absPath, kind, activation) === true;
  }

  /** The document tab is no longer active: the page puts away what opening it opened. */
  private leaveDocument(): void {
    if (this.documentPath === null) {
      return;
    }
    this.documentPath = null;
    this.documentShown = false;
    this.deps.onLeaveDocument?.();
  }

  private tabRelPaths(): string[] {
    return this.openTabs.map((absPath) => this.models.get(absPath)?.relPath).filter((p): p is string => !!p);
  }

  /**
   * Losing which tabs were open is a papercut, not a failure — a read-only
   * project still edits fine, so this never surfaces an error.
   */
  private persistTabs(): void {
    void saveProjectEditorState({
      openTabs: this.tabRelPaths(),
      activeTab: this.activePath ? this.models.get(this.activePath)?.relPath ?? null : null,
    }).catch(() => undefined);
  }

  /**
   * Reopen last session's tabs. Called after the project's models are
   * loaded; anything that has since been deleted is skipped rather than
   * reported — the file is simply gone.
   */
  private async restoreTabs(): Promise<void> {
    const state = await fetchProjectEditorState().catch(() => null);
    if (!state || state.openTabs.length === 0) {
      return;
    }
    for (const relPath of state.openTabs) {
      await this.openFile(relPath, { activate: false }).catch(() => undefined);
    }
    const active = state.activeTab
      ? this.models.list().find((entry) => entry.relPath === state.activeTab)
      : undefined;
    if (active) {
      // Reopening last session is not the user opening a file: the pane comes
      // back the way they left it, whatever kind of tab was active.
      await this.activateTab(active.absPath, { reveal: false });
    }
  }

  private renderTabs(): void {
    const tabs: FileTab[] = this.openTabs.flatMap((absPath) => {
      const entry = this.models.get(absPath);
      return entry
        ? [{
            absPath,
            relPath: entry.relPath,
            kind: entry.kind as FileKind,
            dirty: this.models.isDirty(absPath),
          }]
        : [];
    });
    const shownPath = this.documentShown ? this.documentPath : this.currentModelPath;
    this.deps.setTabs(tabs, this.activePath, this.currentModelPath, shownPath);
  }

  // ---------------------------------------------------------------------------
  // Following the scene
  // ---------------------------------------------------------------------------

  /** The scene was emptied (this page's close, or another page's): no tab owns it now. */
  clearSceneFile(): void {
    if (this.currentModelPath === null) {
      return;
    }
    this.currentModelPath = null;
    this.renderTabs();
  }

  /** The file the scene was last rendered from — the editor follows it. Or the one that is to be, by an engine that renders nothing yet. */
  setSceneFile(absPath: string): void {
    const isHeld = this.deps.isRenderHeld?.() === true;
    const isFromFiles = this.isEngineNew && !isHeld;
    this.isEngineNew = isHeld;
    if (this.currentModelPath !== absPath) {
      this.currentModelPath = absPath;
      void this.openFile(absPath, { activate: this.activePath === null }).then(() => this.renderTabs());
    }
    if (this.drafts && isFromFiles) {
      // The unsaved text came back with the page, or outlived the engine.
      void this.host.renderUnsaved();
    }
  }

  /**
   * An explicit "show me this line" — a "Show in source" action, a click on a
   * compile error. The call site is the user asking for the editor, so
   * opening it is the answer, not a side effect.
   *
   * @param revealPane false for a passive navigation — a timeline row click,
   * whose subject is the scene, not the code. The caret follows along in a
   * pane that is already open; a hidden pane stays hidden, and the jump is
   * dropped rather than queued for whenever the pane next opens (Invariant 7:
   * nothing but an explicit gesture pops the editor).
   */
  async gotoSource(
    location: Partial<SourceLocation> & { line: number },
    options: { revealPane?: boolean } = {},
  ): Promise<void> {
    const absPath = location.filePath ?? this.currentModelPath;
    if (!absPath) {
      return;
    }
    const reveal = options.revealPane !== false;
    if (!reveal && !this.pane.isOpen()) {
      return;
    }
    if (reveal) {
      this.pane.setOpen(true);
    }
    await this.openFile(absPath, { reveal });
    const editor = this.pane.getEditor();
    if (!editor) {
      return;
    }
    const position = { lineNumber: location.line, column: (location.column ?? 0) + 1 };
    editor.revealLineInCenter(position.lineNumber);
    editor.setPosition(position);
    // A passive jump scrolls the caret into view but leaves the keyboard
    // where the user put it — they clicked the timeline, so Escape and the
    // arrow keys still belong to the scene, not to Monaco. Under touch no
    // jump takes the focus: it would raise the on-screen keyboard over the
    // line the user asked to see.
    if (reveal && !editorUnderTouch()) {
      editor.focus();
    }
  }

  /**
   * `code` coloured the way the editor colours it (Monaco's
   * `editor.colorize`, in the editor's theme): token spans as an HTML
   * string, for the Agent panel's code blocks, which allowlist it before it
   * reaches the page. Null for a language this editor has no tokenizer for
   * (it ships JavaScript and TypeScript only).
   */
  async colorize(code: string, language: string): Promise<string | null> {
    const id = COLORIZE_LANGUAGES[language.toLowerCase()];
    if (!id) {
      return null;
    }
    return monaco.editor.colorize(code, id, { tabSize: 2 });
  }

  private async showFile(absPath: string): Promise<void> {
    const entry = this.models.get(absPath) ?? await this.models.ensure(absPath).catch(() => undefined);
    if (!entry) {
      return;
    }
    const editor = this.pane.ensureEditor();
    if (editor.getModel() !== entry.model) {
      editor.setModel(entry.model);
    }
  }

  // ---------------------------------------------------------------------------
  // Host contract
  // ---------------------------------------------------------------------------

  /** A message the server addressed to the editor host. */
  handleServerMessage(msg: { type: string; [key: string]: any }): void {
    void this.host.handle(msg);
  }

  /**
   * A render finished. Two things follow from it: the failures it reported
   * become markers, and the breakpoint dots are re-derived — the source may
   * have been rewritten by the very transform that triggered this render.
   */
  onSceneRendered(objects: SceneObjectRender[], compileError: CompileError | null): void {
    this.diagnostics.update(objects, compileError);
    this.breakpoints.refreshAll();
  }

  /**
   * The project's packages may have changed (a pin written or removed, a
   * package installed, copied into the project or taken out): the language
   * service follows. Called whenever the page refreshes its package
   * overview; does nothing when the pins' sources are unchanged.
   */
  refreshPackageTypes(): Promise<void> {
    return packageTypes.refresh();
  }

  /** The server process died — its verdicts are stale. */
  onServerLost(): void {
    this.diagnostics.clear();
  }

  /**
   * A project file changed on disk outside this page (an agent through MCP,
   * a `git checkout`). Adopt it when the buffer is clean; leave the user's
   * unsaved work alone when it isn't.
   */
  async onFileEvent(event: {
    type: string;
    absPath: string;
    path: string;
    kind: FileKind;
    mtimeMs?: number;
  }): Promise<void> {
    if (event.kind === 'other') {
      return;
    }
    // Our own writes come back through the watcher. Nothing older than what
    // this page last wrote can tell it anything it doesn't know.
    const known = this.models.get(event.absPath);
    if (known && event.mtimeMs !== undefined && event.mtimeMs <= known.mtimeMs) {
      return;
    }
    if (event.type === 'file-removed') {
      // The model stays: a file deleted out from under an open tab is more
      // often a `git checkout` mid-flight than an intent to lose the buffer.
      return;
    }
    if (!this.models.get(event.absPath)) {
      if (event.type === 'file-added') {
        // New file in the project — the language service should know about
        // it even though nothing opened it.
        await this.models.ensure(event.path).catch(() => undefined);
      }
      return;
    }
    const contents = await readProjectFile(event.path).catch(() => null);
    if (!contents) {
      return;
    }
    const outcome = this.models.adoptExternalChange(event.absPath, contents.content, contents.mtimeMs);
    if (outcome === 'conflict' && this.drafts) {
      this.drafts.clash(known!, contents.content);
      return;
    }
    if (outcome === 'conflict') {
      this.deps.onEditRefused?.(
        `${event.path} changed on disk, but you have unsaved changes here — save or undo to pick up the new version.`,
      );
      return;
    }
    this.breakpoints.refresh(event.absPath);
  }

  /**
   * Re-announce after a reconnect — the server forgets hosts on disconnect,
   * and the unsaved files a connection reported go with it, so say them
   * again.
   */
  onSocketOpen(): void {
    this.isEngineNew = true;
    this.deps.send({ type: 'editor-hello', editor: 'monaco', capabilities: { undoRedo: true } });
    const dirty = this.models.dirtyPaths();
    if (dirty.length > 0) {
      this.deps.send({ type: 'editor-dirty-state', dirtyFiles: dirty });
    }
  }

  private installEditorCommands(): void {
    const editor = this.pane.ensureEditor();
    this.breakpoints.attach(editor);
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
      const absPath = this.activePath;
      if (absPath) {
        void this.models.save(absPath);
      }
    });
    // Typing re-renders the scene, the way saving does with an external editor.
    editor.onDidChangeModelContent(() => {
      const entry = editor.getModel() ? this.models.findByModel(editor.getModel()!) : undefined;
      if (entry) {
        this.host.scheduleLiveRender(entry.absPath);
      }
    });
  }
}

export { monaco };
export type { FileTab };
