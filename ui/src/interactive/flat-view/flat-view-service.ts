import type { FlatFaceRef, FlatFaceRequest, FlatPatternView } from '../../api';
import type { EngineClient } from '../../engine-client';
import { followStatement, statementRowAt } from '../../helpers/scene-utils';
import type { LiveHighlightEntry } from '../../scene/live-highlight';
import type { SceneObjectRender, SubSelection } from '../../types';
import type {
  PanelContext, PanelInstance, PanelLayout, PanelModule, PanelPick, PanelPickSession, PanelSceneRender,
} from '../../workspace/panel';
import type { FlatRegion } from './flat-svg';
import { FlatViewPane } from './flat-view-pane';

/** What the flat pane needs besides its panel: the engine it asks and where its Export goes. */
export type FlatViewDeps = {
  client: Pick<EngineClient, 'getFlatPatterns'>;
  /** The flat pane's Export: the export dialog on Flat pattern, for this part. */
  onExport: (view: FlatPatternView | null) => void;
};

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

/** The line over the model while the Set Face pick is armed. */
const PICK_HINT = 'Click the face that lies on the bench · Esc to cancel';

/** The colours the model is lit in from the flat. */
const LIT = '#4DA5DF';
const ERROR = '#e5484d';

/**
 * The flat pattern of a sheet metal part, as a workspace panel (step 15;
 * `docs/workspace-panels-plan.md`): the part unfolded, seen from above with
 * the fixed face on the bench, the bend table docked under the flat. The
 * panel host seats it beside the model, opens and closes it, and remembers
 * its place; this class is what is sheet metal about it.
 *
 * Everything shown comes from the engine (`GET /api/flat-pattern`), asked
 * again after every render. A wall or bend under the pointer in the flat or
 * in the table lights its faces in the model, and a face under the pointer
 * in the model lights its wall or bend in the flat. A part that cannot be
 * unfolded shows why, the faces in the way lit in the model.
 *
 * "Set Face" arms a pick of the model ({@link PanelContext.model}): the face clicked lies on the bench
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
 * screen, and "Reset" drops it.
 */
export class FlatViewService implements PanelInstance {
  readonly pane: FlatViewPane;
  private pick: PanelPickSession | null = null;
  private views: FlatPatternView[] = [];
  private shapeId: string | null = null;
  /** The faces set, at most one a part. */
  private faces: HeldFace[] = [];
  /** The rows of the last complete build: where the statements of the set faces are followed from. */
  private rows: SceneObjectRender[] = [];
  /** The file those rows are of: the set faces are that file's. */
  private filePath: string | null = null;
  /** The set faces of the files that are not on screen, each with its rows as they last were: a file keeps its faces while another tab shows. */
  private readonly away = new Map<string, { faces: HeldFace[]; rows: SceneObjectRender[] }>();
  /** Whether the scene on screen is the whole build: not rolled back, not stopped at a breakpoint. */
  private complete = true;
  private fetchAbort: AbortController | null = null;
  private modelRegion: FlatRegion | null = null;
  private flatRegion: FlatRegion | null = null;

  /** The flat pane as the panel host mounts it. */
  static module(deps: FlatViewDeps): PanelModule<FlatViewService> {
    return { mount: context => new FlatViewService(context, deps) };
  }

  constructor(private readonly panel: PanelContext, private readonly deps: FlatViewDeps) {
    this.pane = new FlatViewPane(panel, {
      onSet: () => (this.pick ? this.cancelPick() : this.armPick()),
      onCancelSet: () => this.cancelPick(),
      onReset: () => this.resetFace(),
      onExport: () => deps.onExport(this.pane.current),
      onToggleExtents: (on) => panel.state.set('extents', on),
      onHover: (region) => this.hoverFlat(region),
      onSelectPart: (shapeId) => {
        this.shapeId = shapeId;
        this.pane.setData(this.views, shapeId);
        this.showFace();
        this.drawModelHighlight();
      },
      onTableCollapsed: (collapsed) => panel.state.set('collapsed', collapsed),
    });
  }

  private get open(): boolean {
    return this.panel.isOpen;
  }

  /**
   * The faces set to lie on the bench, one a part at most, as a request
   * names them: what the flat pane's own requests carry, and what an export
   * of the flat patterns sends so the file shows what the pane shows.
   */
  get fixedFaces(): FlatFaceRequest[] {
    return this.faces.filter(held => held.lost === undefined).map(held => held.face);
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
    this.faces = this.faces.filter(held => held.lost === undefined);
    this.modelRegion = null;
    this.flatRegion = null;
  }

  onLayout(layout: PanelLayout): void {
    this.pane.setStacked(layout.stacked);
  }

  onResized(): void {
    this.pane.relayout();
  }

  /** The extents and the table's fold, as the workspace remembers them. */
  private applyState(): void {
    this.pane.setExtents(this.panel.state.get('extents', true));
    this.pane.setTableCollapsed(this.panel.state.get('collapsed', false));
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
  onSceneRendered(render?: PanelSceneRender): void {
    if (render) {
      this.follow(render);
    }
    if (this.open) {
      void this.refresh();
    }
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
  private picked({ shapeId, sub }: PanelPick): void {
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
    this.pick = this.panel.model.pick({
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
    const client = this.deps.client;
    if (!client.getFlatPatterns) {
      return;
    }
    this.pane.setMessage(null);
    const others = this.faces.filter(held => !FlatViewService.isOf(held, view));
    // The model rebuilt under the click has new shape ids: the pane shows the new one, the pick stays armed.
    const rebuilt = 'The model changed: click the face again.';
    let views: FlatPatternView[] | null;
    try {
      const asked = others.filter(held => held.lost === undefined).map(held => held.face);
      views = await client.getFlatPatterns(undefined, [...asked, { part: view.shapeId, face: index }]);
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
   * faces: this one's are put away with its rows, and followed from them
   * when the file is on screen again.
   */
  private follow(render: PanelSceneRender): void {
    this.complete = render.complete;
    if (render.filePath !== this.filePath) {
      if (this.filePath !== null && this.faces.length > 0) {
        this.away.set(this.filePath, { faces: this.faces, rows: this.rows });
      }
      const kept = render.filePath !== null ? this.away.get(render.filePath) : undefined;
      if (render.filePath !== null) {
        this.away.delete(render.filePath);
      }
      this.filePath = render.filePath;
      this.faces = kept?.faces ?? [];
      this.rows = kept?.rows ?? [];
    }
    if (!render.complete) {
      return;
    }
    this.faces = this.faces.map(held => {
      if (held.lost !== undefined) {
        const back = FlatViewService.statementAt(held.face.statement, render.rows) === held.lost;
        return back ? { face: held.face, part: held.part } : held;
      }
      const statement = followStatement(held.face.statement, this.rows, render.rows);
      if (!statement) {
        return { ...held, lost: FlatViewService.statementAt(held.face.statement, this.rows) ?? '' };
      }
      return { ...held, face: { ...held.face, statement } };
    });
    this.rows = render.rows;
  }

  /** What the statement at `location` is, in the words of its row: its type, its name and its values. Null when no statement is there. */
  private static statementAt(location: FlatFaceRef['statement'], rows: SceneObjectRender[]): string | null {
    const row = statementRowAt(location, rows);
    return row ? JSON.stringify([row.type, row.name, row.object ?? null]) : null;
  }

  private async refresh(): Promise<void> {
    const client = this.deps.client;
    if (!client.getFlatPatterns) {
      this.views = [];
      this.pane.setData([], null);
      return;
    }
    this.fetchAbort?.abort();
    const abort = new AbortController();
    this.fetchAbort = abort;
    let views: FlatPatternView[] | null;
    try {
      views = await client.getFlatPatterns(abort.signal, this.fixedFaces);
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

  /** The engine's answer on screen: the parts, the one shown, and what the pane holds for it. */
  private show(views: FlatPatternView[]): void {
    this.views = views;
    if (!this.views.some(view => view.shapeId === this.shapeId)) {
      // The part on screen was rebuilt under a new id: keep the same part by its label.
      const before = this.pane.current;
      this.shapeId = this.views.find(view => before && view.label === before.label)?.shapeId ?? this.views[0]?.shapeId ?? null;
    }
    if (this.complete) {
      // A lost face of a part that is no longer in the file has no pane to be told in.
      this.faces = this.faces.filter(held => held.lost === undefined || views.some(view => view.label === held.part));
    }
    // A held face goes by the label its part has now.
    for (const held of this.faces) {
      if (held.lost !== undefined) {
        continue;
      }
      const part = this.views.find(view => view.fixed.explicit && FlatViewService.sameFace(view.fixed.face, held.face));
      if (part) {
        held.part = part.label;
      }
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
      this.panel.model.highlight([]);
      return;
    }
    let entries: LiveHighlightEntry[] = [];
    if (view.error) {
      entries = view.error.faces.map(index => ({ shapeId: view.shapeId, kind: 'face' as const, index, color: ERROR }));
    } else if (this.flatRegion) {
      entries = FlatViewService.facesOf(view, this.flatRegion).map(index => ({ shapeId: view.shapeId, kind: 'face' as const, index, color: LIT }));
    }
    this.panel.model.highlight(entries);
  }
}
