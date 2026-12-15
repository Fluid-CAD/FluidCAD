import type { FlatFaceRef, FlatFaceRequest, FlatPatternView } from '../../api';
import type { EngineClient } from '../../engine-client';
import { followStatement, statementRowAt } from '../../helpers/scene-utils';
import type { LiveHighlight, LiveHighlightEntry } from '../../scene/live-highlight';
import type { SceneObjectRender, SubSelection } from '../../types';
import type { FlatRegion } from './flat-svg';
import { FlatViewPane } from './flat-view-pane';

/** The menu cell the pane is toggled from. */
export interface FlatViewCell {
  onClick?: () => void;
  setActive(active: boolean): void;
}

/** What the service needs of the page around it. */
export type FlatViewHost = {
  /** The full-size element the scene and its chrome are in (`#fluidcad-viewer`). */
  container: HTMLElement;
  /** The element the 3D scene renders into (`#fluidcad-scene`). */
  scene: HTMLElement;
  client: EngineClient;
  /** The model's own highlight, drawn again after every render. */
  highlight: LiveHighlight;
  /** Whether the scene on screen is a part file (an assembly has no flat pane). */
  isPartScene: () => boolean;
  /** The workspace root the layout is remembered for; null when unknown. */
  workspaceKey: () => Promise<string | null>;
  /** The flat pane's Export: the export dialog on Flat pattern, for this part. */
  onExport: (view: FlatPatternView | null) => void;
  /** Told when the Set Face pick arms or ends, so other tools step aside. */
  onPickingChange?: () => void;
  /**
   * Frames the model in the scene again, as Fit to view does, clear of the
   * `coverLeft` px of the scene's left edge a side panel lies over: the pane
   * opened, closed or was resized.
   */
  refitModel?: (coverLeft: number) => void;
};

/** What is remembered per workspace. */
type FlatViewMemory = { open: boolean; ratio: number; stackedRatio: number; extents: boolean; collapsed: boolean };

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

const MEMORY_PREFIX = 'fluidcad.flatView:';
/** Air a refit leaves between the side panel and the model, in px. */
const SIDE_PANEL_AIR_PX = 12;

/** Narrower than this the panes stack: the model on top, the flat below. */
export const STACK_BELOW_PX = 1100;
/** The splitter's thickness. */
const SPLITTER_PX = 6;
/** The model's share of the width side by side, and of the height stacked. */
const DEFAULTS: FlatViewMemory = { open: false, ratio: 0.55, stackedRatio: 0.58, extents: true, collapsed: false };
/** How far the splitter goes either way: neither pane gets less than this share. */
const MIN_SHARE = 0.22;

/** The colours the model is lit in from the flat. */
const LIT = '#4DA5DF';
const ERROR = '#e5484d';

/**
 * The split view of a sheet metal part (step 15): the model on the left, its
 * flat pattern on the right, seen from above with the fixed face on the
 * bench, the bend table docked under the flat. On a window narrower than
 * {@link STACK_BELOW_PX} the flat goes under the model, the table beside it.
 * The splitter between them is dragged; where it sits, whether the pane is
 * open, the extents and the table's fold are remembered per workspace.
 *
 * Everything shown comes from the engine (`GET /api/flat-pattern`), asked
 * again after every render. A wall or bend under the pointer in the flat or
 * in the table lights its faces in the model, and a face under the pointer
 * in the model lights its wall or bend in the flat. A part that cannot be
 * unfolded shows why, the faces in the way lit in the model.
 *
 * "Set Face" arms a pick: the face clicked in the model lies on the bench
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
export class FlatViewService {
  readonly pane: FlatViewPane;
  private readonly splitter: HTMLDivElement;
  private readonly hint: HTMLDivElement;
  private open = false;
  private armed = false;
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
  private memory: FlatViewMemory = { ...DEFAULTS };
  private memoryKey: string | null = null;
  private fetchAbort: AbortController | null = null;
  private modelRegion: FlatRegion | null = null;
  private flatRegion: FlatRegion | null = null;
  private stacked = false;
  private dragging: { pointer: number; moved: boolean } | null = null;
  private refitFrame = 0;
  private readonly onKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && this.armed) {
      event.preventDefault();
      event.stopPropagation();
      this.cancelPick();
    }
  };

  constructor(private readonly cell: FlatViewCell, private readonly host: FlatViewHost) {
    this.pane = new FlatViewPane(host.container, {
      onClose: () => this.setOpen(false),
      onSet: () => (this.armed ? this.cancelPick() : this.armPick()),
      onCancelSet: () => this.cancelPick(),
      onReset: () => this.resetFace(),
      onExport: () => host.onExport(this.pane.current),
      onToggleExtents: (on) => this.remember({ extents: on }),
      onHover: (region) => this.hoverFlat(region),
      onSelectPart: (shapeId) => {
        this.shapeId = shapeId;
        this.pane.setData(this.views, shapeId);
        this.showFace();
        this.drawModelHighlight();
      },
      onTableCollapsed: (collapsed) => this.remember({ collapsed }),
    });
    this.splitter = document.createElement('div');
    this.splitter.dataset.ref = 'flat-splitter';
    this.splitter.className = 'absolute z-[91] hidden bg-base-content/10 hover:bg-primary/40 transition-colors';
    this.splitter.title = 'Drag to share the room between the model and the flat';
    host.container.appendChild(this.splitter);
    this.hint = document.createElement('div');
    this.hint.dataset.ref = 'flat-pick-hint';
    this.hint.className = 'absolute top-[calc(var(--fluidcad-chrome-top,104px)+12px)] z-[150] hidden -translate-x-1/2 '
      + 'panel-bg border border-primary/40 rounded-full px-4 py-1.5 text-xs text-base-content/85 shadow pointer-events-none';
    this.hint.textContent = 'Click the face that lies on the bench · Esc to cancel';
    host.container.appendChild(this.hint);
    this.bindSplitter();
    cell.onClick = () => this.setOpen(!this.open);
    window.addEventListener('resize', () => this.layout());
    void this.restore();
  }

  get isOpen(): boolean {
    return this.open;
  }

  /** The Set Face pick owns the viewport's clicks while armed. */
  get isPicking(): boolean {
    return this.armed;
  }

  /**
   * The faces set to lie on the bench, one a part at most, as a request
   * names them: what the flat pane's own requests carry, and what an export
   * of the flat patterns sends so the file shows what the pane shows.
   */
  get fixedFaces(): FlatFaceRequest[] {
    return this.faces.filter(held => held.lost === undefined).map(held => held.face);
  }

  setOpen(open: boolean): void {
    if (open === this.open) {
      return;
    }
    if (open && !this.host.isPartScene()) {
      return;
    }
    this.open = open;
    this.cell.setActive(open);
    if (!open) {
      this.cancelPick();
      // Closing the pane is the end of a face whose wall is gone: it is not told again.
      this.faces = this.faces.filter(held => held.lost === undefined);
      this.pane.hide();
      this.splitter.classList.add('hidden');
      this.host.highlight.draw([]);
      this.modelRegion = null;
      this.flatRegion = null;
    } else {
      this.pane.setExtents(this.memory.extents);
      this.pane.setTableCollapsed(this.memory.collapsed);
      this.pane.show();
      this.splitter.classList.remove('hidden');
      void this.refresh();
    }
    this.layout();
    this.refitModel();
    this.remember({ open });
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
  handleSceneRendered(render?: { rows: SceneObjectRender[]; filePath: string | null; complete: boolean }): void {
    if (render) {
      this.follow(render);
    }
    if (!this.host.isPartScene()) {
      if (this.open) {
        this.setOpen(false);
      }
      return;
    }
    if (this.open) {
      void this.refresh();
    } else if (this.memory.open && this.memoryKey !== null) {
      // Left open in this workspace: it opens again with the first part on screen.
      this.setOpen(true);
    }
  }

  /** A face under the pointer in the model: its wall or bend lit in the flat. */
  handleModelHover(shapeId: string | null, sub: SubSelection | null): void {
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
  handleClick(shapeId: string | null, sub: SubSelection | null): void {
    if (!this.armed) {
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
    if (this.armed) {
      return;
    }
    this.armed = true;
    this.pane.setArmed(true);
    this.pane.setMessage(null);
    this.hint.classList.remove('hidden');
    this.positionHint();
    window.addEventListener('keydown', this.onKey, true);
    this.host.onPickingChange?.();
  }

  private cancelPick(): void {
    if (!this.armed) {
      return;
    }
    this.armed = false;
    this.pane.setArmed(false);
    // Why a click was refused is about the pick: it goes with it.
    this.pane.setMessage(null);
    this.hint.classList.add('hidden');
    window.removeEventListener('keydown', this.onKey, true);
    this.host.onPickingChange?.();
  }

  /**
   * The face `index` of `view`'s folded part asked to lie on the bench. The
   * engine answers with the part unfolded about it and with the face's
   * name, which is what the pane holds from then on; a face that is no
   * wall's is answered with why, and nothing changes.
   */
  private async setFace(view: FlatPatternView, index: number): Promise<void> {
    const client = this.host.client;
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
      if (this.armed && this.open) {
        this.pane.setMessage(this.views.includes(view) ? (err?.message ?? String(err)) : rebuilt);
      }
      return;
    }
    const answer = views?.find(candidate => candidate.shapeId === view.shapeId);
    if (!this.armed || !this.open) {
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
  private follow(render: { rows: SceneObjectRender[]; filePath: string | null; complete: boolean }): void {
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
    const client = this.host.client;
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
      this.host.highlight.draw([]);
      return;
    }
    let entries: LiveHighlightEntry[] = [];
    if (view.error) {
      entries = view.error.faces.map(index => ({ shapeId: view.shapeId, kind: 'face' as const, index, color: ERROR }));
    } else if (this.flatRegion) {
      entries = FlatViewService.facesOf(view, this.flatRegion).map(index => ({ shapeId: view.shapeId, kind: 'face' as const, index, color: LIT }));
    }
    this.host.highlight.draw(entries);
  }

  // -------------------------------------------------------------------------
  // Layout

  /**
   * Seat the panes: side by side, the flat taking what the model leaves of
   * the width right of the scene's left gutter; stacked under a narrow
   * window, the flat taking the bottom of the height. The scene shrinks by
   * `--fluidcad-scene-right` / `--fluidcad-scene-bottom`, which the scene and
   * the chrome hung on its right and bottom edges read.
   */
  layout(): void {
    const style = this.host.container.style;
    if (!this.open) {
      style.removeProperty('--fluidcad-scene-right');
      style.removeProperty('--fluidcad-scene-bottom');
      return;
    }
    const containerRect = this.host.container.getBoundingClientRect();
    const sceneRect = this.host.scene.getBoundingClientRect();
    const left = Math.max(0, sceneRect.left - containerRect.left);
    const top = Math.max(0, sceneRect.top - containerRect.top);
    const width = containerRect.width;
    const height = containerRect.height;
    this.stacked = width < STACK_BELOW_PX;
    this.pane.setStacked(this.stacked);
    const pane = this.pane.root.style;
    const splitter = this.splitter.style;
    if (!this.stacked) {
      const room = Math.max(0, width - left);
      const paneWidth = Math.round(room * (1 - this.memory.ratio));
      style.setProperty('--fluidcad-scene-right', `${paneWidth + SPLITTER_PX}px`);
      style.removeProperty('--fluidcad-scene-bottom');
      Object.assign(pane, { top: `${top}px`, right: '0px', bottom: '0px', left: '', width: `${paneWidth}px`, height: '' });
      Object.assign(splitter, { top: `${top}px`, bottom: '0px', right: `${paneWidth}px`, left: '', width: `${SPLITTER_PX}px`, height: '', cursor: 'col-resize' });
      this.pane.root.classList.add('border-l');
      this.pane.root.classList.remove('border-t');
    } else {
      const room = Math.max(0, height - top);
      const paneHeight = Math.round(room * (1 - this.memory.stackedRatio));
      style.setProperty('--fluidcad-scene-bottom', `${paneHeight + SPLITTER_PX}px`);
      style.removeProperty('--fluidcad-scene-right');
      Object.assign(pane, { top: '', right: '0px', bottom: '0px', left: `${left}px`, width: '', height: `${paneHeight}px` });
      Object.assign(splitter, { top: '', bottom: `${paneHeight}px`, right: '0px', left: `${left}px`, width: '', height: `${SPLITTER_PX}px`, cursor: 'row-resize' });
      this.pane.root.classList.add('border-t');
      this.pane.root.classList.remove('border-l');
    }
    this.positionHint();
    // The scene's size changes with the variables; the pane draws once it has its own.
    requestAnimationFrame(() => this.pane.relayout());
  }

  /**
   * Frame the model in the room the pane leaves it, two frames on: the scene
   * takes its new size from the layout's variables and the canvas follows it
   * a frame later, and a fit solved before that would frame the old size.
   * Only on the edges — the pane opening or closing, the splitter let go —
   * never on a render.
   */
  private refitModel(): void {
    if (!this.host.refitModel) {
      return;
    }
    cancelAnimationFrame(this.refitFrame);
    this.refitFrame = requestAnimationFrame(() => {
      this.refitFrame = requestAnimationFrame(() => {
        this.refitFrame = 0;
        this.host.refitModel?.(this.sidePanelCover());
      });
    });
  }

  /**
   * How far into the scene, from its left edge, the History (or Parts) panel
   * reaches, with a little air: the room a refit leaves it. 0 when none shows.
   */
  sidePanelCover(): number {
    const sceneRect = this.host.scene.getBoundingClientRect();
    let cover = 0;
    for (const panel of this.host.container.querySelectorAll<HTMLElement>('[data-rail-panel]')) {
      if (panel.classList.contains('hidden') || panel.getClientRects().length === 0) {
        continue;
      }
      cover = Math.max(cover, panel.getBoundingClientRect().right - sceneRect.left + SIDE_PANEL_AIR_PX);
    }
    return Math.max(0, Math.round(cover));
  }

  private positionHint(): void {
    const containerRect = this.host.container.getBoundingClientRect();
    const sceneRect = this.host.scene.getBoundingClientRect();
    this.hint.style.left = `${sceneRect.left - containerRect.left + sceneRect.width / 2}px`;
  }

  private bindSplitter(): void {
    this.splitter.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) {
        return;
      }
      event.preventDefault();
      this.dragging = { pointer: event.pointerId, moved: false };
      this.splitter.setPointerCapture?.(event.pointerId);
    });
    this.splitter.addEventListener('pointermove', (event) => {
      if (!this.dragging) {
        return;
      }
      const containerRect = this.host.container.getBoundingClientRect();
      const sceneRect = this.host.scene.getBoundingClientRect();
      if (!this.stacked) {
        const left = sceneRect.left;
        const room = containerRect.right - left;
        const ratio = (event.clientX - left) / room;
        this.memory.ratio = Math.min(1 - MIN_SHARE, Math.max(MIN_SHARE, ratio));
      } else {
        const top = sceneRect.top;
        const room = containerRect.bottom - top;
        const ratio = (event.clientY - top) / room;
        this.memory.stackedRatio = Math.min(1 - MIN_SHARE, Math.max(MIN_SHARE, ratio));
      }
      this.dragging.moved = true;
      this.layout();
    });
    const release = (event: PointerEvent) => {
      if (this.dragging?.pointer === event.pointerId) {
        this.splitter.releasePointerCapture?.(event.pointerId);
        const moved = this.dragging.moved;
        this.dragging = null;
        this.remember({});
        if (moved) {
          this.refitModel();
        }
      }
    };
    this.splitter.addEventListener('pointerup', release);
    this.splitter.addEventListener('pointercancel', release);
  }

  // -------------------------------------------------------------------------
  // Memory

  private async restore(): Promise<void> {
    const key = await this.host.workspaceKey().catch(() => null);
    this.memoryKey = MEMORY_PREFIX + (key ?? 'default');
    try {
      const raw = globalThis.localStorage?.getItem(this.memoryKey);
      if (raw) {
        const saved = JSON.parse(raw) as Partial<FlatViewMemory>;
        this.memory = {
          open: saved.open === true,
          ratio: FlatViewService.share(saved.ratio, DEFAULTS.ratio),
          stackedRatio: FlatViewService.share(saved.stackedRatio, DEFAULTS.stackedRatio),
          extents: saved.extents !== false,
          collapsed: saved.collapsed === true,
        };
      }
    } catch {
      this.memory = { ...DEFAULTS };
    }
    this.pane.setExtents(this.memory.extents);
    this.pane.setTableCollapsed(this.memory.collapsed);
    if (this.memory.open && !this.open && this.host.isPartScene()) {
      this.setOpen(true);
    }
  }

  private remember(change: Partial<FlatViewMemory>): void {
    this.memory = { ...this.memory, ...change };
    if (!this.memoryKey) {
      return;
    }
    try {
      globalThis.localStorage?.setItem(this.memoryKey, JSON.stringify(this.memory));
    } catch {
      // A browser that keeps nothing: the layout is not remembered.
    }
  }

  private static share(value: unknown, fallback: number): number {
    return typeof value === 'number' && Number.isFinite(value) ? Math.min(1 - MIN_SHARE, Math.max(MIN_SHARE, value)) : fallback;
  }
}
