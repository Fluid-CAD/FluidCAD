import type {
  DrawingRowLocation,
  DrawingViewPointsResult,
  DrawingViewPropertyChanges,
  InsertDetailViewRequest,
  InsertSectionViewRequest,
} from '../../api';
import type { DrawingRow } from './drawing-payload';
import type { OverlayShape } from './sheet-labels';
import type { SheetHit } from './sheet-picking';
import { DetailTool, SectionTool, type ToolPoint, type ToolSheet } from './section-drag';
import type { PaperPoint } from './view-drag';

/** The section and detail view tools of the sheet's toolbar, by their button. */
export type SectionToolId = 'section-view' | 'detail-view';

/** The server's routes for section and detail views, as the tools call them (`api/drawing-edits.ts`). */
export type SectionsApi = {
  insertDrawingSectionView(request: InsertSectionViewRequest): Promise<DrawingViewPointsResult>;
  insertDrawingDetailView(request: InsertDetailViewRequest): Promise<DrawingViewPointsResult>;
  setDrawingViewProperties(location: DrawingRowLocation, set: DrawingViewPropertyChanges): Promise<DrawingViewPointsResult>;
};

/** The drawing on screen, as the tools read it and steer it (`DrawingMode`). */
export type SectionsDrawing = {
  readonly active: boolean;
  readonly renders: number;
  readonly sheetRow: DrawingRow | null;
  row(rowId: string): DrawingRow | null;
  keepSelection(line: number, since: number): void;
};

/** The sheet pane, as the tools use it (`SheetPane`). */
export type SectionsPane = ToolSheet & {
  armPick(options: { hint: string; snaps?: boolean }): void;
  setPickHint(hint: string): void;
  setPreview(shapes: readonly OverlayShape[]): void;
  disarm(): void;
  focus(): void;
  resetPreview(): void;
};

export type SheetSectionsDeps = {
  api: SectionsApi;
  drawing: SectionsDrawing;
  pane(): SectionsPane;
  /** A refusal, and what an edit did beside what was asked. */
  toast(message: string): void;
  /** A tool's button is down or up. */
  setToolPressed(tool: SectionToolId, pressed: boolean): void;
  /** A tool took the pane: the picked row's panel is out of the way. */
  hidePanels(): void;
  /** The tool was put down: the picked row's panel is back. */
  showPanels(): void;
};

type Armed = { id: 'section-view'; tool: SectionTool } | { id: 'detail-view'; tool: DetailTool };

/** The radius of the ring on a point a tool has taken, in paper millimetres. */
const POINT_MARK_MM = 1.1;

/**
 * Section and detail views with the mouse, between the pane and the server
 * (docs/tech-drawings-plan.md, Phase 4): the two tools, and a cutting line
 * or a detail's circle dragged where the parent view shows it. As with
 * every edit of a drawing each gesture is one request and one step of the
 * editor's history, and nothing is drawn from here but what the cursor
 * carries: the render that follows the edit shows the view, cut anew.
 *
 * The tools pick below the views as the annotation tools do
 * ({@link SheetPane.armPick}): a click on a centre, a midpoint or an end is
 * sent as a pick, which the server writes as a reference so the cut follows
 * the model; any other click is two numbers. What each click takes, and
 * what is drawn meanwhile, is the tools' own ({@link SectionTool},
 * {@link DetailTool}). A tool is put down once its view is made, and the
 * view is the picked row.
 */
export class SheetSections {
  private armedTool: Armed | null = null;
  private busy = false;
  /** The render the tool's points are of. */
  private renders = -1;
  private cursor: { at: PaperPoint; hit: SheetHit | null; snap: boolean } | null = null;

  constructor(private readonly deps: SheetSectionsDeps) {}

  /** The tool armed, by its button; null for none. */
  get armed(): SectionToolId | null {
    return this.armedTool?.id ?? null;
  }

  /** A render, another sheet or another row picked: an armed tool starts over on the views as they are now. */
  changed(): void {
    const armed = this.armedTool;
    if (!armed) {
      return;
    }
    if (!this.deps.drawing.active) {
      this.cancelTool();
      return;
    }
    if (this.deps.drawing.renders !== this.renders) {
      // The views are the new render's: a point of the one before names no curve of them.
      this.renders = this.deps.drawing.renders;
      armed.tool.restart();
      this.draw();
    }
  }

  /** A tool's button: arm it, or put it down when it is the one armed. */
  toggle(id: SectionToolId): void {
    if (this.armedTool?.id === id) {
      this.cancelTool();
      return;
    }
    if (!this.deps.drawing.sheetRow) {
      this.deps.toast('This drawing has no sheet yet: add one in the Sheets list first.');
      return;
    }
    this.cancelTool();
    const pane = this.deps.pane();
    this.armedTool = id === 'section-view' ? { id, tool: new SectionTool(pane) } : { id, tool: new DetailTool(pane) };
    this.renders = this.deps.drawing.renders;
    this.cursor = null;
    pane.armPick({ hint: this.armedTool.tool.hint(), snaps: true });
    // Once the pane is the tool's: the panels show nothing while it is.
    this.deps.hidePanels();
    pane.focus();
    this.deps.setToolPressed(id, true);
  }

  /** No tool has the pane: its button is up. */
  cancelTool(): void {
    const armed = this.armedTool;
    if (!armed) {
      return;
    }
    this.armedTool = null;
    this.cursor = null;
    this.deps.pane().disarm();
    this.deps.setToolPressed(armed.id, false);
    if (this.deps.drawing.active) {
      this.deps.showPanels();
    }
  }

  /** Escape with a tool armed: the last click is taken back; with none, the tool is put down. */
  escape(): void {
    const armed = this.armedTool;
    if (!armed) {
      return;
    }
    if (armed.tool.back()) {
      this.draw();
    } else {
      this.cancelTool();
    }
  }

  /** Tab with the section tool armed: a line through one point runs the other way. */
  next(): void {
    const armed = this.armedTool;
    if (armed?.id === 'section-view') {
      armed.tool.toggleDirection();
      this.draw();
    }
  }

  /** The pointer moved with a tool armed. */
  pickMove(hit: SheetHit | null, cursor: PaperPoint, options: { snap: boolean }): void {
    if (this.armedTool) {
      this.cursor = { at: cursor, hit, snap: options.snap };
      this.draw();
    }
  }

  /** A click with a tool armed: a point of the view, or where the view to be goes. */
  async pickClick(hit: SheetHit | null, cursor: PaperPoint, options: { snap: boolean }): Promise<void> {
    const armed = this.armedTool;
    if (!armed || this.busy) {
      return;
    }
    this.cursor = { at: cursor, hit, snap: options.snap };
    const made = armed.tool.click(cursor, hit, options.snap);
    this.draw();
    if (!made) {
      return;
    }
    const parent = this.location(made.parentId);
    if (!parent) {
      return;
    }
    const done = await this.send(
      () => ('through' in made
        ? this.deps.api.insertDrawingSectionView({
          parent,
          through: made.through,
          ...(made.direction ? { direction: made.direction } : {}),
          ...(made.flip ? { flip: true } : {}),
          at: made.at,
        })
        : this.deps.api.insertDrawingDetailView({ parent, center: made.center, radius: made.radius, at: made.at })),
      'through' in made ? 'Can\'t add the section' : 'Can\'t add the detail',
    );
    if (done) {
      // One view a tool: the new view is the picked row, with its panel.
      this.cancelTool();
    }
  }

  /**
   * A cutting line was dropped at a new place on its parent: its points, in
   * turn, in the parent's plane; null for one left as written. A point that
   * was a reference and was moved is numbers from now on.
   */
  async moveCut(rowId: string, through: ([number, number] | null)[]): Promise<void> {
    await this.set(rowId, { through }, 'Can\'t move the cutting line');
  }

  /** A detail's circle was dropped at a new place on its parent, or at a new size. */
  async moveCircle(rowId: string, change: { center?: [number, number]; radius?: number }): Promise<void> {
    await this.set(rowId, change, 'Can\'t change the detail\'s circle');
  }

  // -------------------------------------------------------------------------

  private async set(rowId: string, changes: DrawingViewPropertyChanges, refusal: string): Promise<void> {
    const location = this.location(rowId);
    if (!location) {
      this.deps.pane().resetPreview();
      return;
    }
    await this.send(() => this.deps.api.setDrawingViewProperties(location, changes), refusal);
  }

  /** Say what the tool waits for, and draw what it would make with the pointer where it is. */
  private draw(): void {
    const armed = this.armedTool;
    if (!armed) {
      return;
    }
    const pane = this.deps.pane();
    pane.setPickHint(armed.tool.hint());
    const cursor = this.cursor;
    const carried = !cursor ? []
      : armed.id === 'section-view' ? armed.tool.preview(cursor.at, cursor.hit, cursor.snap)
      : armed.tool.preview(cursor.at, cursor.snap);
    pane.setPreview([...carried, ...armed.tool.points.flatMap(point => SheetSections.mark(point))]);
  }

  /** A ring on a point a tool has taken; a second inside it on one snapped to the model. */
  private static mark(point: ToolPoint): OverlayShape[] {
    const ring = (radius: number): OverlayShape => ({ kind: 'arc', arc: { center: [point.paper.x, point.paper.y], radius, a0: 0, sweep: 2 * Math.PI } });
    return point.snapped ? [ring(POINT_MARK_MM), ring(POINT_MARK_MM / 2.5)] : [ring(POINT_MARK_MM)];
  }

  private location(rowId: string): DrawingRowLocation | null {
    const location = this.deps.drawing.row(rowId)?.sourceLocation;
    return location ? { filePath: location.filePath, line: location.line } : null;
  }

  /**
   * Send one edit. One at a time: a second while the first is unanswered
   * is dropped. The statement the answer names is the picked row after the
   * render. A refusal is the page's notice, in the server's words, and the
   * pane puts back what it drew ahead of the answer. A feature the edit
   * named in its part's file on the way is told, and a point that was
   * picked on the model but written as numbers. Resolves to whether the
   * edit was taken.
   */
  private async send(request: () => Promise<DrawingViewPointsResult>, refusal: string): Promise<boolean> {
    const { drawing } = this.deps;
    if (this.busy) {
      this.deps.pane().resetPreview();
      return false;
    }
    this.busy = true;
    const since = drawing.renders;
    let result: DrawingViewPointsResult;
    try {
      result = await request();
    } finally {
      this.busy = false;
    }
    if (!result.success) {
      this.deps.pane().resetPreview();
      this.deps.toast(`${refusal}: ${result.reason ?? 'refused'}`);
      return false;
    }
    const told = [
      ...(result.named ?? []).map(named => `Named the feature “${named.name}” in the part's code, so the drawing keeps finding it.`),
      ...(result.unnamed ?? []).map(unnamed => `“${unnamed.name}” keeps its numbered name: ${unnamed.reason}.`),
      ...(result.literal ?? []).map(literal => `The point is written as numbers and will not follow the model: ${literal.reason}`),
    ];
    if (told.length > 0) {
      this.deps.toast(told.join(' '));
    }
    if (result.line !== undefined) {
      drawing.keepSelection(result.line, since);
    }
    return true;
  }
}
