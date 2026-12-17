import type { FlatFaceRef, FlatFaceRequest, FlatPatternView } from '../../api';
import { findEnclosingPartRow, followStatement, statementRowAt } from '../../helpers/scene-utils';
import type { LiveHighlightEntry } from '../../scene/live-highlight';
import type { SceneObjectRender, SubSelection } from '../../types';
import type {
  WorkspaceContext, WorkspaceInstance, WorkspaceLayout, WorkspaceModule, WorkspacePick, WorkspacePickSession, WorkspaceSceneRender, WorkspaceSelection,
  WorkspaceSession,
} from '../../workspace/workspace';
import type { FlatRegion } from './flat-svg';
import { FlatViewPane } from './flat-view-pane';

/**
 * A face set to lie on the bench, as the pane holds it: how a request names
 * it (the statement that built its wall, which of its walls, the side), and
 * the part it was set on, by the label the pane shows.
 *
 * `lost` is set once the statement is no longer in the file: what the
 * statement was, so the face is the part's again if the very statement
 * comes back where it was (an undo of its removal). A lost face is asked of
 * nothing.
 */
type HeldFace = { face: FlatFaceRef; part: string; lost?: string };

/** What the pane tells when the wall of a set face is no longer in the part. */
export const FACE_GONE = 'The fixed wall is gone, so the flat is back on the first wall. Pick again with Set Face.';

/** The engine's provider the pane draws from: every sheet metal part unfolded ({@link FlatPatternView}[]). */
const PROVIDER = 'flat-patterns';

/** The engine's output the pane's Export writes: one sheet metal part's flat pattern, as a DXF or an SVG. */
const OUTPUT = 'flat-pattern';

/** The session key of the faces set for a file ({@link HeldFace}[]). */
const FACES = 'faces';
/**
 * The session key of the rows the file's set faces are followed from at
 * its next whole build: its last whole build's. Kept only while the file
 * holds a face — the rows carry the meshes.
 */
const ROWS = 'rows';

/** The line over the model while the Set Face pick is armed. */
const PICK_HINT = 'Click the face that lies on the bench · Esc to cancel';

/** The colours the model is lit in from the flat. */
const LIT = '#4DA5DF';
const ERROR = '#e5484d';

/**
 * The flat pattern of a sheet metal part, as a workspace (step 15;
 * `docs/workspace-panels-plan.md`): the part unfolded, seen from above with
 * the fixed face on the bench, the bend table docked under the flat. The
 * workspace host seats it beside the model, opens and closes it, and remembers
 * its place; this class is what is sheet metal about it.
 *
 * Everything shown comes from the engine's `flat-patterns` provider (the
 * answer `GET /api/flat-pattern` gives too), asked through the workspace
 * ({@link WorkspaceContext.data}) again after every render, and Export opens the
 * page's Export dialog on the engine's `flat-pattern` output for the part
 * on screen ({@link WorkspaceContext.outputs}). A wall or bend
 * under the pointer in the flat or in the table lights its faces in the
 * model, and a face under the pointer in the model lights its wall or bend
 * in the flat. A part that cannot be unfolded shows why, the faces in the
 * way lit in the model.
 *
 * "Set Face" arms a pick of the model ({@link WorkspaceContext.model}): the face clicked lies on the bench
 * and its wall stays fixed. That choice is view state, as the timeline's eye
 * is: the pane holds it while the file is open and says it again with every
 * request — it is never written to the model file or to the project, and
 * the server keeps none of it, so a reload is back on the first wall. It is
 * held as "which wall of which statement, and which side", never as a shape
 * id or a face index, and follows its statement when the file changes
 * ({@link followStatement}); when the statement is gone the flat returns to
 * the default and the pane says so, until the face is set again, reset, or
 * the pane closed — or the statement is back, as after an undo. Each sheet
 * metal part has its own, a file keeps its own while another tab is on
 * screen, and "Reset" drops it. The faces live in the workspace's session
 * ({@link WorkspaceContext.session}), not in this class, so the page reads them
 * through the workspace's handle ({@link FlatViewService.fixedFacesIn}) for an
 * export from anywhere.
 *
 * With several sheet metal parts the pane shows the one the user works on
 * (sheet metal follow-up F3): the part of the row the timeline has active
 * — the row a rollback stopped at, else the active part — whenever that
 * row comes to name another part, and the part a selection in the model
 * lands on. The part select in the title bar chooses any of them, and its
 * choice stays over rebuilds until one of those changes.
 */
export class FlatViewService implements WorkspaceInstance {
  readonly pane: FlatViewPane;
  private pick: WorkspacePickSession | null = null;
  private views: FlatPatternView[] = [];
  private shapeId: string | null = null;
  /** Whether the scene on screen is the whole build: not rolled back, not stopped at a breakpoint. */
  private complete = true;
  /** The file the scene on screen is of. */
  private sceneFile: string | null = null;
  /** The last whole build on screen, and its file: what a face set now is followed from at the next. */
  private whole: { filePath: string | null; rows: SceneObjectRender[] } = { filePath: null, rows: [] };
  /** The rows of the scene on screen, whole or not: where the timeline's active row is placed. */
  private sceneRows: SceneObjectRender[] = [];
  /** The row the timeline has active, one of {@link sceneRows}; null for none. */
  private activeRow: SceneObjectRender | null = null;
  /**
   * The label of the part the active row named when the pane last looked:
   * the pane turns to the part the row names only when that changes, so a
   * part chosen in the select stays over a rebuild.
   */
  private followed: string | null = null;
  private fetchAbort: AbortController | null = null;
  private modelRegion: FlatRegion | null = null;
  private flatRegion: FlatRegion | null = null;

  /** The flat pane as the workspace host mounts it. */
  static module(): WorkspaceModule<FlatViewService> {
    return { mount: context => new FlatViewService(context) };
  }

  constructor(private readonly workspace: WorkspaceContext) {
    this.pane = new FlatViewPane(workspace, {
      onSet: () => (this.pick ? this.cancelPick() : this.armPick()),
      onCancelSet: () => this.cancelPick(),
      onReset: () => this.resetFace(),
      onExport: () => this.exportPart(),
      onToggleExtents: (on) => workspace.state.set('extents', on),
      onHover: (region) => this.hoverFlat(region),
      onSelectPart: (shapeId) => this.showPart(shapeId),
      onTableCollapsed: (collapsed) => workspace.state.set('collapsed', collapsed),
    });
    workspace.selection.subscribe(selection => this.selected(selection));
  }

  private get open(): boolean {
    return this.workspace.isOpen;
  }

  /** The faces set for the file on screen, at most one a part: in the workspace's session, where the page reads them too. */
  private get faces(): HeldFace[] {
    return this.workspace.session.get<HeldFace[]>(FACES, []);
  }

  /**
   * Hold `faces` for the file on screen, with the rows they are followed
   * from at the next whole build: those they were last followed on, else
   * the file's last whole build. A file that holds none keeps nothing.
   */
  private set faces(faces: HeldFace[]) {
    const session = this.workspace.session;
    session.set(FACES, faces);
    if (faces.length === 0) {
      session.set(ROWS, null);
    } else if (session.get<SceneObjectRender[] | null>(ROWS, null) === null) {
      session.set(ROWS, this.whole.filePath === this.sceneFile ? this.whole.rows : []);
    }
  }

  /**
   * The faces set to lie on the bench for the file on screen, one a part at
   * most, as a request names them: what the flat pane's own requests carry.
   */
  get fixedFaces(): FlatFaceRequest[] {
    return FlatViewService.fixedFacesIn(this.workspace.session);
  }

  /**
   * The faces set to lie on the bench in a session of the flat pane, as a
   * request names them: what an export of the flat patterns sends so the
   * file shows what the pane shows. The page reads the session through the
   * workspace's handle, open or not.
   */
  static fixedFacesIn(session: Pick<WorkspaceSession, 'get'>): FlatFaceRequest[] {
    return session.get<HeldFace[]>(FACES, []).filter(held => held.lost === undefined).map(held => held.face);
  }

  onStateRestored(): void {
    this.applyState();
  }

  onShow(): void {
    this.applyState();
    this.pane.shown();
    void this.refresh();
  }

  onHide(): void {
    this.cancelPick();
    // Closing the pane is the end of a face whose wall is gone: it is not told again.
    const faces = this.faces;
    if (faces.some(held => held.lost !== undefined)) {
      this.faces = faces.filter(held => held.lost === undefined);
    }
    this.modelRegion = null;
    this.flatRegion = null;
  }

  onLayout(layout: WorkspaceLayout): void {
    this.pane.setStacked(layout.stacked);
  }

  onResized(): void {
    this.pane.relayout();
  }

  /** The extents and the table's fold, as the project remembers them. */
  private applyState(): void {
    this.pane.setExtents(this.workspace.state.get('extents', true));
    this.pane.setTableCollapsed(this.workspace.state.get('collapsed', false));
  }

  /**
   * After every render: the set faces follow their statements to where the
   * file now has them, then the pane asks again for what it shows and the
   * model is lit again (the render dropped it).
   *
   * `render` is the scene as it arrived. Its rows are read only from a
   * whole build (`complete`): a scene rolled back or stopped at a
   * breakpoint lacks the rows after the stop, and a face set on one of
   * them is kept for when the build is whole again.
   */
  onSceneRendered(render?: WorkspaceSceneRender): void {
    this.sceneFile = render?.filePath ?? null;
    this.sceneRows = render?.rows ?? [];
    this.activeRow = render?.activeRow ?? null;
    if (render) {
      this.follow(render);
    }
    if (this.open) {
      void this.refresh();
    }
  }

  /** The timeline made another row active (a part row clicked): the pane turns to its sheet metal part, if it names another. */
  onActiveRow(row: SceneObjectRender | null): void {
    this.activeRow = row;
    if (this.open && this.views.length > 0 && this.followActiveRow()) {
      this.showPart(this.shapeId);
    }
  }

  /**
   * The selection changed: a face or an edge of a sheet metal part, the
   * last one picked, brings its part on screen. The timeline marks the
   * feature that made it; the pane shows the part it belongs to.
   */
  private selected(selection: WorkspaceSelection[]): void {
    if (!this.open) {
      return;
    }
    for (let i = selection.length - 1; i >= 0; i--) {
      const view = this.views.find(candidate => candidate.shapeId === selection[i].shapeId);
      if (view) {
        if (view.shapeId !== this.shapeId) {
          this.showPart(view.shapeId);
        }
        return;
      }
    }
  }

  /**
   * The sheet metal part a timeline row is about, among `views`: the one
   * the row holds (the build stopped at one of its features), else the one
   * built in the row's `part()` — the row itself, or the part it is written
   * in. Null for a row about none: a sketch at the file's top level, a part
   * with no sheet metal.
   */
  static partOfRow(row: SceneObjectRender, rows: SceneObjectRender[], views: readonly FlatPatternView[]): FlatPatternView | null {
    const held = views.find(view => row.sceneShapes?.some(shape => shape.shapeId === view.shapeId));
    if (held) {
      return held;
    }
    const part = row.type === 'part' ? row : findEnclosingPartRow(row, rows);
    if (!part?.name) {
      return null;
    }
    return views.find(view => view.partName === part.name) ?? null;
  }

  /**
   * Turn to the part the active row names when it names another than it
   * did when the pane last looked. True when the part on screen changes.
   */
  private followActiveRow(): boolean {
    const named = this.activeRow ? FlatViewService.partOfRow(this.activeRow, this.sceneRows, this.views) : null;
    const label = named?.label ?? null;
    const turned = named !== null && label !== this.followed;
    this.followed = label;
    if (!turned || named.shapeId === this.shapeId) {
      return false;
    }
    this.shapeId = named.shapeId;
    return true;
  }

  /** One part on screen, by the select, the active row or the selection: its flat, its face, nothing of the last one lit. */
  private showPart(shapeId: string | null): void {
    this.shapeId = shapeId;
    this.modelRegion = null;
    this.flatRegion = null;
    this.pane.setData(this.views, shapeId);
    this.pane.setHighlight(null);
    this.showFace();
    this.drawModelHighlight();
  }

  /** A face under the pointer in the model: its wall or bend lit in the flat. */
  onModelHover(shapeId: string | null, sub: SubSelection | null): void {
    if (!this.open) {
      return;
    }
    const view = this.pane.current;
    let region: FlatRegion | null = null;
    if (view && shapeId === view.shapeId && sub?.type === 'face') {
      region = FlatViewService.regionOfFace(view, sub.index);
    }
    this.modelRegion = region;
    this.pane.setHighlight(this.flatRegion ?? region);
  }

  /**
   * A click while the Set Face pick is armed: a face of a wall of a sheet
   * metal part becomes the face on the bench; a bend's face, a face on the
   * thickness or one of another body says why, changes nothing and stays
   * armed.
   */
  private picked({ shapeId, sub }: WorkspacePick): void {
    if (!this.pick) {
      return;
    }
    if (!shapeId || sub?.type !== 'face') {
      this.pane.setMessage('Click a face: the face of a wall that lies on the bench.');
      return;
    }
    const view = this.views.find(candidate => candidate.shapeId === shapeId);
    if (!view) {
      this.pane.setMessage('That face is not on a sheet metal part.');
      return;
    }
    void this.setFace(view, sub.index);
  }

  /** The wall or bend a face of the folded part belongs to; null for a face on the thickness. */
  static regionOfFace(view: FlatPatternView, index: number): FlatRegion | null {
    const wall = view.walls.find(candidate => candidate.faces.includes(index));
    if (wall) {
      return { kind: 'wall', id: wall.id };
    }
    const bend = view.bends.find(candidate => candidate.faces.includes(index));
    return bend ? { kind: 'bend', id: bend.id } : null;
  }

  /** The faces of the folded part a region of the flat is. */
  static facesOf(view: FlatPatternView, region: FlatRegion): number[] {
    const found = region.kind === 'wall'
      ? view.walls.find(wall => wall.id === region.id)
      : view.bends.find(bend => bend.id === region.id);
    return found?.faces ?? [];
  }

  // -------------------------------------------------------------------------

  private armPick(): void {
    if (this.pick) {
      return;
    }
    this.pane.setArmed(true);
    this.pane.setMessage(null);
    this.pick = this.workspace.model.pick({
      hint: PICK_HINT,
      onPick: pick => this.picked(pick),
      onCancel: () => this.cancelPick(),
    });
  }

  private cancelPick(): void {
    const pick = this.pick;
    if (!pick) {
      return;
    }
    this.pick = null;
    this.pane.setArmed(false);
    // Why a click was refused is about the pick: it goes with it.
    this.pane.setMessage(null);
    pick.end();
  }

  /**
   * The face `index` of `view`'s folded part asked to lie on the bench. The
   * engine answers with the part unfolded about it and with the face's
   * name, which is what the pane holds from then on; a face that is no
   * wall's is answered with why, and nothing changes.
   */
  private async setFace(view: FlatPatternView, index: number): Promise<void> {
    this.pane.setMessage(null);
    const others = this.faces.filter(held => !FlatViewService.isOf(held, view));
    // The model rebuilt under the click has new shape ids: the pane shows the new one, the pick stays armed.
    const rebuilt = 'The model changed: click the face again.';
    let views: FlatPatternView[] | null;
    try {
      const asked = others.filter(held => held.lost === undefined).map(held => held.face);
      views = await this.ask([...asked, { part: view.shapeId, face: index }]);
    } catch (err: any) {
      if (this.pick && this.open) {
        this.pane.setMessage(this.views.includes(view) ? (err?.message ?? String(err)) : rebuilt);
      }
      return;
    }
    const answer = views?.find(candidate => candidate.shapeId === view.shapeId);
    if (!this.pick || !this.open) {
      return;
    }
    if (!views || !answer) {
      this.pane.setMessage(rebuilt);
      return;
    }
    if (answer.error?.reason === 'fixed-not-wall') {
      this.pane.setMessage([answer.error.message.split('\nHint:')[0], answer.error.hint].filter(Boolean).join(' '));
      return;
    }
    this.cancelPick();
    this.faces = answer.fixed.face ? [...others, { face: answer.fixed.face, part: answer.label }] : others;
    this.shapeId = answer.shapeId;
    // A request the render sent meanwhile asked with the faces as they were: it is dropped for this answer.
    this.fetchAbort?.abort();
    this.fetchAbort = null;
    this.show(views);
  }

  /**
   * "Export": the page's Export dialog on the flat pattern of the part on
   * screen. The dialog reads the faces set to lie on the bench from the
   * workspace's session, so the file shows the part as the pane does.
   */
  private exportPart(): void {
    const view = this.pane.current;
    this.workspace.outputs.open(OUTPUT, view ? { part: view.shapeId } : undefined);
  }

  /** "Reset": the part on screen back on its default face. */
  private resetFace(): void {
    const view = this.pane.current;
    if (!view) {
      return;
    }
    this.cancelPick();
    this.pane.setMessage(null);
    this.faces = this.faces.filter(held => !FlatViewService.isOf(held, view));
    void this.refresh();
  }

  /** Whether a held face is `view`'s: the one its answer names, or one set on the part of its label. */
  private static isOf(held: HeldFace, view: FlatPatternView): boolean {
    return held.part === view.label || FlatViewService.sameFace(held.face, view.fixed.face);
  }

  static sameFace(a: FlatFaceRef | null, b: FlatFaceRef | null): boolean {
    return a !== null && b !== null && a.wall === b.wall && a.side === b.side
      && a.statement.filePath === b.statement.filePath && a.statement.line === b.statement.line && a.statement.column === b.statement.column;
  }

  /**
   * The set faces carried over a rebuild: each follows its statement to its
   * new place in the file. One whose statement is gone is lost — kept, asked
   * of nothing, and told in the pane — and found again only if that very
   * statement is back where it was. Another file on screen has its own set
   * faces: the session is that file's (the host turns it with the render),
   * and this file's wait in it with their rows, followed from them when the
   * file is on screen again.
   */
  private follow(render: WorkspaceSceneRender): void {
    this.complete = render.complete;
    if (!render.complete) {
      return;
    }
    this.whole = { filePath: render.filePath, rows: render.rows };
    const faces = this.faces;
    if (faces.length > 0) {
      const before = this.workspace.session.get<SceneObjectRender[] | null>(ROWS, null) ?? [];
      this.workspace.session.set(ROWS, render.rows);
      this.faces = faces.map(held => {
        if (held.lost !== undefined) {
          const back = FlatViewService.statementAt(held.face.statement, render.rows) === held.lost;
          return back ? { face: held.face, part: held.part } : held;
        }
        const statement = followStatement(held.face.statement, before, render.rows);
        if (!statement) {
          return { ...held, lost: FlatViewService.statementAt(held.face.statement, before) ?? '' };
        }
        return { ...held, face: { ...held.face, statement } };
      });
    }
  }

  /** What the statement at `location` is, in the words of its row: its type, its name and its values. Null when no statement is there. */
  private static statementAt(location: FlatFaceRef['statement'], rows: SceneObjectRender[]): string | null {
    const row = statementRowAt(location, rows);
    return row ? JSON.stringify([row.type, row.name, row.object ?? null]) : null;
  }

  /**
   * Every sheet metal part unfolded, asked of the engine's provider with
   * `fixed` on the bench, `fixed` left out when no face is set (the engine
   * reads none from either). Null when there is none to ask: nothing
   * rendered, an older engine, the request aborted. Throws with the
   * engine's reason for a face it cannot find.
   */
  private async ask(fixed: readonly FlatFaceRequest[], signal?: AbortSignal): Promise<FlatPatternView[] | null> {
    const views = await this.workspace.data.query<FlatPatternView[]>(PROVIDER, fixed.length > 0 ? { fixed } : {}, signal);
    return Array.isArray(views) ? views : null;
  }

  private async refresh(): Promise<void> {
    this.fetchAbort?.abort();
    const abort = new AbortController();
    this.fetchAbort = abort;
    let views: FlatPatternView[] | null;
    try {
      views = await this.ask(this.fixedFaces, abort.signal);
    } catch (err: any) {
      if (abort.signal.aborted || !this.open) {
        return;
      }
      this.fetchAbort = null;
      this.pane.setMessage(err?.message ?? String(err));
      return;
    }
    if (abort.signal.aborted || !this.open) {
      return;
    }
    this.fetchAbort = null;
    this.show(views ?? []);
  }

  /**
   * The engine's answer on screen: the parts, the one shown — the active
   * row's when it names another than before, else the same part as before,
   * else the first — and what the pane holds for it.
   */
  private show(views: FlatPatternView[]): void {
    this.views = views;
    this.followActiveRow();
    if (!this.views.some(view => view.shapeId === this.shapeId)) {
      // The part on screen was rebuilt under a new id: keep the same part by its label.
      const before = this.pane.current;
      this.shapeId = this.views.find(view => before && view.label === before.label)?.shapeId ?? this.views[0]?.shapeId ?? null;
    }
    const held = this.faces;
    let faces = held;
    if (this.complete) {
      // A lost face of a part that is no longer in the file has no pane to be told in.
      faces = faces.filter(candidate => candidate.lost === undefined || views.some(view => view.label === candidate.part));
    }
    // A held face goes by the label its part has now.
    faces = faces.map(candidate => {
      if (candidate.lost !== undefined) {
        return candidate;
      }
      const part = this.views.find(view => view.fixed.explicit && FlatViewService.sameFace(view.fixed.face, candidate.face));
      return part && part.label !== candidate.part ? { ...candidate, part: part.label } : candidate;
    });
    if (faces.length !== held.length || faces.some((face, i) => face !== held[i])) {
      this.faces = faces;
    }
    this.pane.setData(this.views, this.shapeId);
    this.showFace();
    // A render drops the model's hover without saying so: nothing stays lit
    // until the pointer moves again, in either pane.
    this.modelRegion = null;
    this.flatRegion = null;
    this.pane.setHighlight(null);
    this.drawModelHighlight();
  }

  /**
   * What the pane holds for the part on screen: whether a face is set for
   * it (Reset then shows, and drops it), and the notice when that face's
   * wall is not in the part — its statement gone from the file, or, in a
   * whole build, its wall no longer built.
   */
  private showFace(): void {
    const view = this.pane.current;
    if (!view) {
      this.pane.setFace({ set: false, notice: null });
      return;
    }
    const held = this.faces.filter(candidate => candidate.part === view.label);
    const answered = view.fixed.explicit ? view.fixed.face : null;
    const gone = held.some(candidate => candidate.lost !== undefined
      || (this.complete && !FlatViewService.sameFace(candidate.face, answered)));
    this.pane.setFace({ set: held.length > 0, notice: gone ? FACE_GONE : null });
  }

  private hoverFlat(region: FlatRegion | null): void {
    this.flatRegion = region;
    this.pane.setHighlight(region ?? this.modelRegion);
    this.drawModelHighlight();
  }

  /** The model's light: the region hovered in the flat, else a part's error faces. */
  private drawModelHighlight(): void {
    const view = this.pane.current;
    if (!this.open || !view) {
      this.workspace.model.highlight([]);
      return;
    }
    let entries: LiveHighlightEntry[] = [];
    if (view.error) {
      entries = view.error.faces.map(index => ({ shapeId: view.shapeId, kind: 'face' as const, index, color: ERROR }));
    } else if (this.flatRegion) {
      entries = FlatViewService.facesOf(view, this.flatRegion).map(index => ({ shapeId: view.shapeId, kind: 'face' as const, index, color: LIT }));
    }
    this.workspace.model.highlight(entries);
  }
}
