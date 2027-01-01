import type {
  DrawingCropShape,
  DrawingRowLocation,
  DrawingViewPointsResult,
  DrawingViewPropertyChanges,
  InsertAuxiliaryViewRequest,
  InsertDetailViewRequest,
  InsertSectionViewRequest,
} from '../../api';
import type { DrawingRow } from './drawing-payload';
import type { OverlayShape } from './sheet-labels';
import type { SheetHit } from './sheet-picking';
import { AuxiliaryTool, BreakTool, CropTool, DetailTool, SectionTool, type ToolPoint, type ToolSheet } from './section-drag';
import type { PaperPoint } from './view-drag';

/** The view tools of the sheet's toolbar this class runs, by their button. */
export type SectionToolId = 'section-view' | 'detail-view' | 'auxiliary-view';

/** What a selected view is cut down with: no button of the toolbar, but an action of the view's panel and of its row. */
export type ViewTrimTool = 'crop' | 'break';

/** The server's routes for section, detail and auxiliary views, as the tools call them (`api/drawing-edits.ts`). */
export type SectionsApi = {
  insertDrawingSectionView(request: InsertSectionViewRequest): Promise<DrawingViewPointsResult>;
  insertDrawingDetailView(request: InsertDetailViewRequest): Promise<DrawingViewPointsResult>;
  insertDrawingAuxiliaryView(request: InsertAuxiliaryViewRequest): Promise<DrawingViewPointsResult>;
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
  setPicked(hits: readonly SheetHit[]): void;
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
  /** The view of the sheet shown whose statement is at `line`: how a view being cropped or broken is found again after a render. */
  rowAtLine?(line: number): DrawingRow | null;
  /** A tool's button is down or up. */
  setToolPressed(tool: SectionToolId, pressed: boolean): void;
  /** A tool took the pane: the picked row's panel is out of the way. */
  hidePanels(): void;
  /** The tool was put down: the picked row's panel is back. */
  showPanels(): void;
};

type Armed =
  | { id: 'section-view'; tool: SectionTool }
  | { id: 'detail-view'; tool: DetailTool }
  | { id: 'auxiliary-view'; tool: AuxiliaryTool }
  /** `line`: the statement of the view being cut down, by which it is found again after a render. */
  | { id: 'crop'; tool: CropTool; line: number }
  | { id: 'break'; tool: BreakTool; line: number };

/** The radius of the ring on a point a tool has taken, in paper millimetres. */
const POINT_MARK_MM = 1.1;

/**
 * Section, detail and auxiliary views with the mouse, and a view's crop
 * and breaks, between the pane and the server (docs/tech-drawings-plan.md,
 * Phase 4): the tools, and a cutting line, a detail's circle or rectangle,
 * a crop or a break line dragged where its view shows it. As with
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
 *
 * A shape two clicks draw — a crop, a break's strip, a detail's circle or
 * rectangle — is drawn by one drag as well ({@link pickDragStart}): the
 * press is the first click and the release the second, so a drag asks for
 * exactly what the two clicks do.
 */
export class SheetSections {
  private armedTool: Armed | null = null;
  private busy = false;
  /** The render the tool's points are of. */
  private renders = -1;
  private cursor: { at: PaperPoint; hit: SheetHit | null; snap: boolean } | null = null;
  /** A drag is drawing the armed tool's shape: its press was the tool's first click. */
  private dragging = false;

  constructor(private readonly deps: SheetSectionsDeps) {}

  /** The tool armed, by its button or its action; null for none. */
  get armed(): SectionToolId | ViewTrimTool | null {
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
      if (armed.id === 'crop' || armed.id === 'break') {
        // The view being cut down has a new row: the tool is armed on it again, or put down when it is gone.
        this.trim(armed.id, armed.line);
        return;
      }
      armed.tool.restart();
      this.deps.pane().setPicked([]);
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
    this.arm(id === 'section-view' ? { id, tool: new SectionTool(pane) } : id === 'detail-view' ? { id, tool: new DetailTool(pane) } : { id, tool: new AuxiliaryTool(pane) });
    this.deps.setToolPressed(id, true);
  }

  /**
   * "Crop" or "Break" of a view (its panel's button, its row's menu): the
   * tool that draws the shape to keep, or the strip to leave out, on it.
   * Asked for again while it is armed on the same view, it is put down.
   */
  startTrim(id: ViewTrimTool, rowId: string): void {
    const line = this.deps.drawing.row(rowId)?.sourceLocation?.line;
    if (line === undefined) {
      return;
    }
    if (this.armedTool?.id === id && this.armedTool.line === line) {
      this.cancelTool();
      return;
    }
    this.cancelTool();
    this.trim(id, line);
  }

  /** Arm a crop or a break tool on the view whose statement is at `line`; nothing, and no tool, when that view is not on the sheet shown. */
  private trim(id: ViewTrimTool, line: number): void {
    const pane = this.deps.pane();
    const row = this.viewAtLine(line);
    const view = row ? pane.toolView(row.id) : null;
    if (!view) {
      if (this.armedTool) {
        this.cancelTool();
      } else {
        this.deps.toast(id === 'crop' ? 'This view draws nothing to crop.' : 'This view draws nothing to break.');
      }
      return;
    }
    this.arm(id === 'crop' ? { id, tool: new CropTool(view), line } : { id, tool: new BreakTool(view), line });
  }

  /** The view of the drawing whose statement is at `line`, as the render on screen has it. */
  private viewAtLine(line: number): DrawingRow | null {
    return this.deps.rowAtLine?.(line) ?? null;
  }

  private arm(armed: Armed): void {
    const pane = this.deps.pane();
    this.armedTool = armed;
    this.renders = this.deps.drawing.renders;
    this.cursor = null;
    this.dragging = false;
    pane.armPick({ hint: armed.tool.hint(), snaps: armed.tool.snaps });
    // Once the pane is the tool's: the panels show nothing while it is.
    this.deps.hidePanels();
    pane.focus();
  }

  /** No tool has the pane: its button is up. */
  cancelTool(): void {
    const armed = this.armedTool;
    if (!armed) {
      return;
    }
    this.armedTool = null;
    this.cursor = null;
    this.dragging = false;
    this.deps.pane().disarm();
    if (armed.id !== 'crop' && armed.id !== 'break') {
      this.deps.setToolPressed(armed.id, false);
    }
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

  /** Backspace with the section tool armed: the last point of the line is taken back. The tool stays. */
  backspace(): void {
    const armed = this.armedTool;
    if (armed?.id === 'section-view' && armed.tool.removeLast()) {
      this.draw();
    }
  }

  /**
   * Tab with a tool armed: its other choice. A cutting line through one
   * point, and a stepped one, runs the other way, and two points are the
   * line between them or the places a stepped one passes through; a detail
   * and a crop are a circle or a rectangle; a break runs across the sheet
   * or up it.
   */
  next(): void {
    const armed = this.armedTool;
    if (!armed) {
      return;
    }
    if (armed.id === 'section-view' || armed.id === 'break') {
      armed.tool.toggleDirection();
    } else if (armed.id === 'detail-view' || armed.id === 'crop') {
      armed.tool.toggleShape();
    }
    this.draw();
  }

  /** The pointer moved with a tool armed. */
  pickMove(hit: SheetHit | null, cursor: PaperPoint, options: { snap: boolean }): void {
    if (this.armedTool) {
      this.cursor = { at: cursor, hit, snap: options.snap };
      this.draw();
    }
  }

  /**
   * A press with a tool armed was dragged: true when the tool draws its
   * shape with it — a crop, a break's strip, the circle or the rectangle of
   * a detail, none of which has a point yet. The press is then the tool's
   * first click, and the click the pane tells where the press is let go
   * ({@link pickClick}) its second. False — any other tool, a shape already
   * begun with a click, a detail begun beside every view — and the press
   * pans the sheet as it always did.
   */
  pickDragStart(hit: SheetHit | null, cursor: PaperPoint, options: { snap: boolean }): boolean {
    const armed = this.armedTool;
    if (!armed || this.busy || !(armed.id === 'crop' || armed.id === 'break' || armed.id === 'detail-view') || !armed.tool.takesDrag) {
      return false;
    }
    if (armed.id === 'detail-view') {
      armed.tool.click(cursor, hit, options.snap);
    } else {
      armed.tool.click(cursor, options.snap);
    }
    if (armed.tool.takesDrag) {
      // The press named no view to take a detail of.
      return false;
    }
    this.dragging = true;
    this.cursor = { at: cursor, hit, snap: options.snap };
    this.draw();
    return true;
  }

  /** The drag was called off (Escape, a render): the point its press gave the tool is taken back. The tool stays. */
  pickDragCancel(): void {
    const armed = this.armedTool;
    if (!armed || !this.dragging) {
      return;
    }
    this.dragging = false;
    armed.tool.back();
    this.draw();
  }

  /** A click with a tool armed, or the end of its drag: a point of the view, or where the view to be goes. */
  async pickClick(hit: SheetHit | null, cursor: PaperPoint, options: { snap: boolean }): Promise<void> {
    const armed = this.armedTool;
    this.dragging = false;
    if (!armed || this.busy) {
      return;
    }
    this.cursor = { at: cursor, hit, snap: options.snap };
    let request: (() => Promise<DrawingViewPointsResult>) | null = null;
    let refusal = '';
    if (armed.id === 'section-view') {
      const made = armed.tool.click(cursor, hit, options.snap);
      const parent = made ? this.location(made.parentId) : null;
      if (made && parent) {
        refusal = 'Can\'t add the section';
        request = () => this.deps.api.insertDrawingSectionView({
          parent,
          through: made.through,
          ...(made.direction ? { direction: made.direction } : {}),
          ...(made.stepped ? { stepped: true } : {}),
          ...(made.flip ? { flip: true } : {}),
          at: made.at,
        });
      }
    } else if (armed.id === 'detail-view') {
      const made = armed.tool.click(cursor, hit, options.snap);
      const parent = made ? this.location(made.parentId) : null;
      if (made && parent) {
        refusal = 'Can\'t add the detail';
        request = () => this.deps.api.insertDrawingDetailView('rectangle' in made
          ? { parent, rectangle: made.rectangle, at: made.at }
          : { parent, center: made.center, radius: made.radius, at: made.at });
      }
    } else if (armed.id === 'auxiliary-view') {
      const made = armed.tool.click(cursor, hit);
      const parent = made ? this.location(made.parentId) : null;
      if (made && parent) {
        refusal = 'Can\'t add the auxiliary view';
        request = () => this.deps.api.insertDrawingAuxiliaryView({ parent, edge: made.edge, ...(made.flip ? { flip: true } : {}), at: made.at });
      }
    } else {
      const made = armed.tool.click(cursor, options.snap);
      const location = made ? this.location(made.viewId) : null;
      if (made && location) {
        refusal = armed.id === 'crop' ? 'Can\'t crop the view' : 'Can\'t break the view';
        const changes: DrawingViewPropertyChanges = 'crop' in made ? { crop: made.crop } : { addBreak: made.break };
        request = () => this.deps.api.setDrawingViewProperties(location, changes);
      }
    }
    this.draw();
    if (request && await this.send(request, refusal)) {
      // One view a tool: the new view — or the view cut down — is the picked row, with its panel.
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

  /** A point was drawn out of a cutting line and dropped: one more point of the statement's, at `index` among them. */
  async addCutPoint(rowId: string, index: number, point: [number, number]): Promise<void> {
    await this.set(rowId, { addThrough: { index, point } }, 'Can\'t add the point');
  }

  /** A detail's circle was dropped at a new place on its parent, or at a new size. */
  async moveCircle(rowId: string, change: { center?: [number, number]; radius?: number }): Promise<void> {
    await this.set(rowId, change, 'Can\'t change the detail\'s circle');
  }

  /** A detail's rectangle was dropped at a new place on its parent, or a corner of it: its two corners, null for one left as written. */
  async moveRectangle(rowId: string, corners: [[number, number] | null, [number, number] | null]): Promise<void> {
    await this.set(rowId, { rectangle: corners }, 'Can\'t change the detail\'s rectangle');
  }

  /** A view's crop was dropped at a new place or a new size. */
  async moveCrop(rowId: string, crop: DrawingCropShape): Promise<void> {
    await this.set(rowId, { crop }, 'Can\'t change the crop');
  }

  /** A line of a view's break was dropped at a new place. */
  async moveBreak(rowId: string, change: { index: number; from?: number; to?: number }): Promise<void> {
    await this.set(rowId, { setBreak: change }, 'Can\'t move the break');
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
      : armed.id === 'detail-view' ? armed.tool.preview(cursor.at, cursor.snap, cursor.hit)
      : armed.id === 'auxiliary-view' ? armed.tool.preview(cursor.at)
      : armed.tool.preview(cursor.at, cursor.snap);
    if (armed.id === 'auxiliary-view') {
      // The edge taken stays lit while the view is placed.
      pane.setPicked(armed.tool.picked ? [armed.tool.picked] : []);
    }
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
