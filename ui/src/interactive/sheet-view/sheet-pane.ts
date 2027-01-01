import { DrawingView, type DrawingDragSession, type DrawingPadding, type DrawingRegion, type DrawingViewState } from '../flat-view/drawing-view';
import { MM_PER_UNIT } from '../../../../lib/units/units';
import type { DimensionStyle } from '../../../../lib/dist/io/drawing/sheet-style';
import type { DrawingPage, DrawingRow, Sheet } from './drawing-payload';
import { AnnotationRows } from './annotation-rows';
import { SheetLabels, type OverlayShape } from './sheet-labels';
import { SheetOverlay } from './sheet-overlay';
import { SheetPage, type SheetPageContent } from './sheet-page';
import { SheetPicking, type SheetHit } from './sheet-picking';
import { SectionLines } from '../../../../lib/drafting/section-line';
import { SectionDrag, type BreakDrag, type CircleDrag, type CropDrag, type CropShape, type CutDrag, type RectangleDrag, type ToolView } from './section-drag';
import type { ViewPlacement } from '../../../../lib/drafting/view-mapping';
import { ViewDrag, ViewGhost, type GhostPlacement, type PaperDelta, type PaperPoint, type SnapGuide, type ViewSide } from './view-drag';

/** A sheet for the pane to show. */
export type SheetPaneSheet = {
  /**
   * What the view of the sheet is kept under: the document and the sheet's
   * place in it. The same key again is the same sheet drawn anew (the pan
   * and zoom stay); another key is another sheet, which comes up as it was
   * last left, or fitted.
   */
  key: string;
  sheet: Sheet;
  /** The sheet written as a page; absent when the engine sent none. */
  page: DrawingPage | undefined;
  /**
   * The drawing's rows: what tells a drag which views are lined up with
   * which (`properties`). Without them a view cannot be dragged.
   */
  rows?: readonly DrawingRow[];
  /** The sheet's projection, which a projected view's ghost is worked out with; first angle when not said. */
  projection?: 'first' | 'third';
};

/** A view to insert, as the pane draws its ghost: the model's name among the sheet's views, where it is seen from, and its scale. */
export type InsertGhostSpec = {
  model: string | null;
  orientation: string;
  scale: [number, number];
  /**
   * The part's box about its origin, in `unit`, when it was measured: the
   * ghost is then the view's own size whatever the sheet shows of the part.
   * Without it the views of `model` on the sheet tell what they can.
   */
  box?: { min: [number, number, number]; max: [number, number, number]; unit: string };
};

export type SheetPaneEvents = {
  /** A click on a view or on an annotation (its row's id), or on the paper or beside it (null). */
  onPick?: (rowId: string | null) => void;
  /** The view or the annotation under the pointer changed (its row's id); null when it is on none. */
  onHover?: (rowId: string | null) => void;
  /**
   * A view was dropped at a new place, or nudged there with the arrow keys:
   * where its model's origin is now, paper millimetres, Y up. The pane
   * keeps drawing it there until the next render, or {@link SheetPane.resetPreview}.
   */
  onMove?: (viewId: string, at: [number, number]) => void;
  /** Delete or Backspace with a view or an annotation selected (its row's id). */
  onDelete?: (rowId: string) => void;
  /** The insert tool's click: where the new view's model origin goes. */
  onInsert?: (at: [number, number]) => void;
  /** The projected view tool's click: the parent, the side of it and where the new view's model origin goes. */
  onProject?: (parentId: string, side: ViewSide, at: [number, number]) => void;
  /** Escape with a tool armed. */
  onToolCancel?: () => void;
  /**
   * The pick tool ({@link SheetPane.armPick}): the pointer moved, over the
   * curve of a view `hit` tells of or over none. `snap` is false while Alt,
   * Ctrl or Cmd is held: what is placed then lands on no whole millimetre.
   */
  onPickMove?: (hit: SheetHit | null, cursor: PaperPoint, options: { snap: boolean }) => void;
  /** The pick tool's click: on a curve of a view, or on none. */
  onPickClick?: (hit: SheetHit | null, cursor: PaperPoint, options: { snap: boolean; clientX: number; clientY: number }) => void;
  /**
   * A press with the pick tool armed moved past the slop: the tool is asked
   * whether it draws with a drag from where the press landed (`hit`,
   * `cursor`). True, and the press is the tool's: its moves are told as the
   * pointer's ({@link onPickMove}) and its release as a click where it was
   * let go ({@link onPickClick}) — a drag is the two clicks of a shape in
   * one gesture. False, or no answer, and the press pans the sheet.
   */
  onPickDragStart?: (hit: SheetHit | null, cursor: PaperPoint, options: { snap: boolean }) => boolean;
  /** The drag the pick tool took was called off (Escape, a render, a second finger): what its press gave the tool is taken back. */
  onPickDragCancel?: () => void;
  /** Tab with the pick tool armed: the tool's other choice, where it has one. */
  onToolNext?: () => void;
  /**
   * A dimension's value was dropped at a new place: its row's id and the
   * placement, in the dimension's own frame (`.labelAt(u, v)`). The pane
   * keeps drawing it there until the next render, or {@link SheetPane.resetPreview}.
   */
  onLabelMove?: (rowId: string, labelAt: [number, number]) => void;
  /** A note was dropped at a new place: where its first line starts now, paper millimetres. */
  onNoteMove?: (rowId: string, at: [number, number]) => void;
  /**
   * A section's cutting line was dropped at a new place on its parent —
   * the whole of it, or one end: the statement's points in turn, in the
   * parent's plane (model lengths), null for a point left as it is written.
   * The pane keeps drawing the line there until the next render, or
   * {@link SheetPane.resetPreview}; the section is cut again by that render.
   */
  onCutMove?: (rowId: string, through: ([number, number] | null)[]) => void;
  /** A point was drawn out of a cutting line between two of its points and dropped: its place among the statement's points, and where it is in the parent's plane. */
  onCutAdd?: (rowId: string, index: number, point: [number, number]) => void;
  /** A detail's circle was dropped at a new place on its parent, or at a new size: its centre in the parent's plane, or its radius, in model lengths. */
  onCircleMove?: (rowId: string, change: { center?: [number, number]; radius?: number }) => void;
  /** A detail's rectangle was dropped at a new place on its parent, or a corner of it: its two corners in the parent's plane, null for one left as written. */
  onRectangleMove?: (rowId: string, corners: [[number, number] | null, [number, number] | null]) => void;
  /** A view's crop was dropped at a new place or a new size: the shape, in the view's own plane. */
  onCropMove?: (rowId: string, crop: CropShape) => void;
  /** A line of a view's break was dropped at a new place: the break by its place among the view's, and the end of its strip that moved. */
  onBreakMove?: (rowId: string, change: { index: number; from?: number; to?: number }) => void;
  /** Backspace with the pick tool armed: the tool's last point is taken back, where it keeps points. */
  onToolBack?: () => void;
};

/** The tool that has the pane's clicks. */
type SheetTool =
  | { kind: 'insert'; spec: InsertGhostSpec }
  | { kind: 'projected'; parentId: string | null; box?: ModelBox }
  | PickTool;

/** A tool that picks the curves of views: what is under the pointer, what was picked, and what the tool draws of what it is making. */
type PickTool = {
  kind: 'pick';
  snaps: boolean;
  hint: string;
  hovered: SheetHit | null;
  /** The curve last pointed at: its centre stays a point to pick once the pointer has left its rim. */
  last: SheetHit | null;
  picked: SheetHit[];
  preview: OverlayShape[];
};

/** A model's box about its origin, in the model's unit. */
export type ModelBox = { min: [number, number, number]; max: [number, number, number] };

/** Pixels a fit keeps clear round the paper. */
const PADDING = 28;
/** The narrowest a line of the page is drawn on screen, in pixels ({@link SheetPane.THIN_VARIABLE}). */
const THINNEST_PX = 1;
/** As far in as the wheel goes: millimetres of paper to a pixel. */
const FINEST_MM_PER_PX = 0.01;
/** As far out as the wheel goes: the sheet this much of the pane, along the side that fills it first. */
const SMALLEST_FRACTION = 0.1;
/** How near, in pixels, a dragged view's origin comes to another's level or upright line to be held on it. */
const SNAP_PX = 6;
/** How near, in pixels, the pointer comes to a curve of a view to be on it. */
const PICK_PX = 7;
/** How near, in pixels, it comes to a point of that curve to be on the point: nearer, or the middle of a short line is all of it. */
const SNAP_POINT_PX = 5;
/** The radius of the mark on a point of a curve, in pixels. */
const SNAP_MARK_PX = 4.5;
/** How long the arrow keys are waited on before the nudges so far are written as one move, in milliseconds. */
const NUDGE_WAIT_MS = 400;
const SVG_NS = 'http://www.w3.org/2000/svg';
/**
 * What a dimension carried by the cursor is drawn with on a sheet that came
 * without a style: sizes near any standard's, for a sheet no engine of this
 * version sends.
 */
const UNSTYLED: DimensionStyle = {
  textHeight: 3.5, arrowLength: 3, arrowWidth: 0.8, extensionGap: 1, extensionOvershoot: 2, textGap: 1, offset: 10, spacing: 8,
  text: 'aligned', decimalSeparator: '.', centerlineOvershoot: 3, centerMarkSize: 1.5, leaderLanding: 4,
};

/**
 * The sheet pane: one sheet of a drawing on a neutral ground, to look at
 * and to pick its views in. Pan by dragging, zoom with the wheel or two
 * fingers, fit; the view under the pointer lights, and a click selects it.
 * So does an annotation — a dimension's lines and value, a note — which is
 * pointed at, selected and deleted as a view is, and moves with its view
 * while that is dragged. A dimension is dragged by its value, which moves
 * in the dimension's own frame ({@link SheetPaneEvents.onLabelMove}), and a
 * note by its text ({@link SheetPaneEvents.onNoteMove}); neither is nudged.
 *
 * What is drawn is the page an export writes ({@link SheetPage}), on white
 * paper with black lines in either theme, as it prints. The pan and zoom of
 * each sheet are kept while the page lives, by the sheet's key: a render of
 * the same sheet changes what is drawn and not where it is looked at from,
 * and going to another sheet or another drawing and back finds the view as
 * it was left.
 *
 * A view is moved by dragging it ({@link SheetPaneEvents.onMove}): the
 * drag is drawn at once, the view and the views lined up with it shifted
 * where they stand, and written once on the drop. A projected view lined up
 * with its parent slides along the line between the two only. The drop
 * snaps to whole millimetres, and a free view to the level or upright line
 * through another view's origin, shown as a thin guide; Alt or Ctrl held
 * snaps to nothing. Escape calls the drag off. The arrow keys nudge the
 * selected view a millimetre (ten with Shift), written as one move once
 * the keys rest. A tool ({@link armInsert}, {@link armProjected}) takes the
 * clicks meanwhile and draws the view to be as a ghost under the pointer.
 *
 * The pick tool ({@link armPick}) goes below the views: the curve of a view
 * under the pointer lights, with the points of it a pick can be of — the
 * ends and the middle of a line, the centre of a circle — and a click tells
 * whoever armed it ({@link SheetPaneEvents.onPickClick}), who says what is
 * picked ({@link setPicked}) and what to draw of the annotation being made
 * ({@link setPreview}). What is under the pointer is worked out from the
 * sheet's display list ({@link SheetPicking}), not hit-tested on the page.
 *
 * Pure DOM in the element it is given, which is to be positioned and to
 * clip.
 *
 * On screen only, a line is never thinner than a pixel: at a fit a narrow
 * line of 0.25 mm would be drawn over half a pixel and all but vanish. Every
 * stroke of the page is drawn wider by the one amount that brings the
 * narrowest to a pixel ({@link THIN_VARIABLE}, which styles.css adds to each
 * stroke's true width), so wide stays heavier than narrow; zoomed in to
 * where the narrowest is a pixel wide by itself the amount is 0 and the
 * widths are the paper's. The written page, and so an export, is untouched.
 */
export class SheetPane {
  /**
   * Set on the pane: the millimetres of paper each stroke of the page is
   * drawn wider than its true width, 0 or more.
   */
  static readonly THIN_VARIABLE = '--sheet-thin';
  /** Set on the pane: the millimetres of paper a pixel of the screen shows, for what is drawn some pixels wide at any zoom. */
  static readonly PIXEL_VARIABLE = '--sheet-px';

  private readonly drawing: DrawingView;
  private readonly notice: HTMLElement;
  /** Each sheet's view as it was left, by its key. */
  private readonly views = new Map<string, DrawingViewState>();
  private key: string | null = null;
  private content: SheetPageContent | null = null;
  private hovered: string | null = null;
  /** The row lit from outside the pane ({@link setHighlighted}): a row of the timeline the pointer is over. */
  private highlighted: string | null = null;
  private selected: string | null = null;
  private clearTop = 0;
  /** What the fit on screen keeps clear on the right, and what the next one is to ({@link setClearRight}). */
  private clearRight = 0;
  private nextClearRight = 0;
  private sheet: SheetPaneSheet | null = null;
  private readonly overlay: SVGGElement;
  /** What a tool or a drag draws of an annotation that is not the page's yet, and the marks on the points of a curve. */
  private readonly previewLayer: SVGGElement;
  private readonly hint: HTMLElement;
  private tool: SheetTool | null = null;
  /** The drag under way: of a view, a dimension's value, a note or a handle (`id`: its row's), or the pick tool's own (`id`: empty). */
  private dragging: { id: string; session: DrawingDragSession } | null = null;
  /** The arrow keys' moves of the selected view not written yet. */
  private nudge: { id: string; delta: PaperDelta; timer: ReturnType<typeof setTimeout> } | null = null;
  /** What the page draws for each section and detail view beside its curves, by the view it lies on ({@link furnitureOwners}); null until asked for. */
  private furniture: Map<Element, string> | null = null;

  constructor(private readonly host: HTMLElement, private readonly events: SheetPaneEvents = {}) {
    host.classList.add('sheet-pane', 'relative', 'overflow-hidden', 'bg-base-300', 'select-none', 'touch-none');
    host.insertAdjacentHTML('beforeend', `
      <div data-ref="sheet-notice" class="hidden absolute inset-x-6 top-1/2 -translate-y-1/2 text-center text-xs text-base-content/60 pointer-events-none"></div>
      <div data-ref="sheet-hint" class="hidden absolute left-1/2 -translate-x-1/2 top-3 max-w-[80%] truncate bg-base-100 border border-primary/40 rounded-full px-4 py-1.5 text-xs text-base-content/85 shadow pointer-events-none"></div>
    `);
    this.notice = host.querySelector<HTMLElement>(':scope > [data-ref="sheet-notice"]')!;
    this.hint = host.querySelector<HTMLElement>(':scope > [data-ref="sheet-hint"]')!;
    this.drawing = new DrawingView(host, {
      padding: this.padding(),
      framed: true,
      limits: { finest: FINEST_MM_PER_PX, smallest: SMALLEST_FRACTION },
      onHover: region => this.hover(SheetPane.rowOf(region)),
      onClick: (region, event) => this.click(region, event),
      onDragStart: (region, event, press) => this.beginRegionDrag(region, event, press),
    });
    // The paper is its own colours whatever the theme's text colour is.
    this.drawing.svg.classList.remove('text-base-content');
    // What is drawn over the page and is none of it: a snap's guide, a tool's ghost.
    this.overlay = document.createElementNS(SVG_NS, 'g');
    this.overlay.setAttribute('data-ref', 'sheet-overlay');
    this.overlay.setAttribute('pointer-events', 'none');
    this.drawing.svg.appendChild(this.overlay);
    this.previewLayer = document.createElementNS(SVG_NS, 'g');
    this.previewLayer.setAttribute('data-ref', 'sheet-preview');
    this.previewLayer.setAttribute('pointer-events', 'none');
    this.drawing.svg.appendChild(this.previewLayer);
    // The keys are the pane's while it has the focus, which a press on it gives.
    host.tabIndex = 0;
    host.classList.add('outline-none');
    this.drawing.svg.addEventListener('pointerdown', () => host.focus({ preventScroll: true }));
    this.drawing.svg.addEventListener('pointermove', event => this.onPointerMove(event));
    this.drawing.svg.addEventListener('pointerleave', () => {
      if (this.tool) {
        this.overlay.replaceChildren();
      }
      if (this.tool?.kind === 'pick' && this.tool.hovered) {
        this.tool.hovered = null;
        this.markPicks();
        this.drawPreview();
      }
    });
    host.addEventListener('keydown', event => this.onKey(event));
  }

  /**
   * Draw a sheet; null empties the pane and says `message` in its place (a
   * drawing with no sheet yet, a file that did not compile and has no
   * render to keep).
   */
  show(sheet: SheetPaneSheet | null, message = ''): void {
    // What the keys moved is written before the views they moved are drawn anew.
    this.flushNudge();
    this.drawing.cancelDrag();
    this.overlay.replaceChildren();
    this.previewLayer.replaceChildren();
    this.sheet = sheet;
    if (this.tool?.kind === 'pick') {
      // The curves are another render's: what was pointed at and picked names none of them.
      this.tool.hovered = null;
      this.tool.last = null;
      this.tool.picked = [];
      this.tool.preview = [];
    }
    if (this.tool?.kind === 'projected' && this.tool.parentId !== null && !sheet?.sheet.views.some(view => view.id === (this.tool as { parentId: string }).parentId)) {
      // The view projected from is not on what is shown now (row ids are minted anew by a render): whoever armed the tool names it again.
      this.tool = { kind: 'projected', parentId: null };
    }
    this.sayHint();
    if (this.key !== null) {
      const state = this.drawing.state;
      if (state) {
        this.views.set(this.key, state);
      }
    }
    if (!sheet) {
      this.key = null;
      this.content = null;
      this.hovered = null;
      this.drawing.setContent(null);
      this.say(message);
      return;
    }
    if (sheet.key !== this.key) {
      // Another sheet: as it was last left, or fitted — a new fit, in the room there is now.
      const kept = this.views.get(sheet.key) ?? null;
      if (!kept?.moved) {
        this.takeClearRight();
      }
      this.drawing.setState(kept);
      this.hovered = null;
    }
    this.key = sheet.key;
    const index = this.sheetIndex();
    this.content = SheetPage.content(
      sheet.sheet,
      sheet.page,
      (sheet.rows ?? []).filter(row => AnnotationRows.is(row)).map(row => row.id),
      // What a dangling annotation of this sheet drew while its reference held: the engine remembers it for the session.
      (sheet.rows ?? []).filter(row => row.sheet === index && AnnotationRows.dangling(row) && row.ghost && row.ghost.length > 0).map(row => ({ id: row.id, entities: row.ghost! })),
      // The cutting lines and detail circles of the sheet's views, to take them by where their parents show them.
      SheetPage.handlesOf(sheet.rows ?? [], index, sheet.sheet),
    );
    this.furniture = null;
    const thinnest = this.content.thinnest;
    this.drawing.setContent({
      size: this.content.size,
      geometry: this.content.markup,
      // No labels: what is told the scale is the stroke's floor, with every pan and zoom.
      labels: (mmPerPixel) => {
        const widen = thinnest === null ? 0 : Math.max(0, THINNEST_PX * mmPerPixel - thinnest);
        this.host.style.setProperty(SheetPane.THIN_VARIABLE, String(Number(widen.toFixed(4))));
        this.host.style.setProperty(SheetPane.PIXEL_VARIABLE, String(Number(mmPerPixel.toFixed(5))));
        // The marks on the points of a curve are some pixels wide at any zoom.
        if (this.tool?.kind === 'pick') {
          this.drawPreview();
        }
        return '';
      },
    });
    this.say(this.content.error ?? '');
    this.mark();
  }

  /** The view or the annotation drawn as selected: its row's id, or null for none. One that is not on the sheet marks nothing. */
  setSelected(rowId: string | null): void {
    if (rowId === this.selected) {
      return;
    }
    this.selected = rowId;
    this.mark();
  }

  /**
   * Light a view or an annotation as the pointer over it would, by its
   * row's id, without the pointer being there: its row in the timeline is
   * pointed at. Null puts it out.
   */
  setHighlighted(rowId: string | null): void {
    if (rowId === this.highlighted) {
      return;
    }
    this.highlighted = rowId;
    this.mark();
  }

  /** Show the whole sheet, and keep fitting it until it is moved again. */
  fit(): void {
    this.takeClearRight();
    this.drawing.fit();
  }

  /** The pane has a new size. */
  relayout(): void {
    this.drawing.relayout();
  }

  /**
   * How much of the pane's top a banner lies over, in pixels: a fit keeps
   * the paper clear of it.
   */
  setClearTop(pixels: number): void {
    const clear = Math.max(0, Math.round(pixels));
    if (clear === this.clearTop) {
      return;
    }
    this.clearTop = clear;
    // What a tool waits for is said under the banner, not behind it.
    this.hint.style.top = clear > 0 ? `${clear + 8}px` : '';
    this.drawing.setPadding(this.padding());
  }

  /**
   * How much of the pane's right a docked panel lies over, in pixels (a
   * view's properties). Unlike {@link setClearTop} this moves nothing: the
   * panel comes with a pick and goes with it, and a pick does not move the
   * paper. The next fit that is asked for — the Fit button, a sheet shown
   * for the first time — keeps the paper clear of it, and a fit already on
   * screen stays as it was made.
   */
  setClearRight(pixels: number): void {
    this.nextClearRight = Math.max(0, Math.round(pixels));
  }

  private takeClearRight(): void {
    if (this.nextClearRight === this.clearRight) {
      return;
    }
    this.clearRight = this.nextClearRight;
    this.drawing.setPadding(this.padding());
  }

  /** Forget the view kept for every sheet whose key starts with `prefix` (a document that is gone). */
  forget(prefix: string): void {
    for (const key of [...this.views.keys()]) {
      if (key.startsWith(prefix)) {
        this.views.delete(key);
      }
    }
  }

  /** A point of the window on the paper of the sheet shown, millimetres from its bottom-left corner, Y up; null with no sheet. */
  toPaper(clientX: number, clientY: number): PaperPoint | null {
    const page = this.drawing.toDrawing(clientX, clientY);
    return page && this.content ? ViewDrag.toPaper(page, this.content.size.height) : null;
  }

  /** Put the views and the annotations back where the page has them: a move the pane still draws was refused. */
  resetPreview(): void {
    this.preview(new Map(), []);
    for (const el of this.drawing.svg.querySelectorAll('[data-dragged]')) {
      el.removeAttribute('data-dragged');
      el.removeAttribute('transform');
    }
    if (this.tool?.kind !== 'pick') {
      this.previewLayer.replaceChildren();
    }
  }

  /**
   * The pick tool: the curve of a view under the pointer lights and a click
   * tells of it ({@link SheetPaneEvents.onPickClick}). `snaps`: the points
   * of a curve are picked too, before the curve they are of. It stays armed
   * until {@link disarm}; armed again it keeps nothing of what it had.
   */
  armPick(options: { hint: string; snaps?: boolean }): void {
    this.tool = { kind: 'pick', snaps: options.snaps !== false, hint: options.hint, hovered: null, last: null, picked: [], preview: [] };
    this.overlay.replaceChildren();
    this.markPicks();
    this.drawPreview();
    this.sayHint();
    // A tool that picks curves lights curves: the row lit under the pointer is put out.
    this.hover(null);
  }

  /** What the pick tool says it waits for. */
  setPickHint(hint: string): void {
    if (this.tool?.kind === 'pick' && this.tool.hint !== hint) {
      this.tool.hint = hint;
      this.sayHint();
    }
  }

  /** The curves the pick tool has taken so far: they stay lit. */
  setPicked(hits: readonly SheetHit[]): void {
    if (this.tool?.kind === 'pick') {
      this.tool.picked = [...hits];
      this.markPicks();
      this.drawPreview();
    }
  }

  /** What the pick tool draws of the annotation it is making; none, nothing. */
  setPreview(shapes: readonly OverlayShape[]): void {
    if (this.tool?.kind === 'pick') {
      this.tool.preview = [...shapes];
      this.drawPreview();
    }
  }

  /**
   * Where a view of the sheet shown lies on the paper: its origin, the
   * paper millimetres one unit of its drawing is drawn as, and the strips a
   * broken view leaves out — what `ViewMapping` maps a point by. Null for a
   * view that is not there.
   */
  placement(viewId: string): ViewPlacement | null {
    const view = this.view(viewId);
    const placement = view ? SheetPicking.placementOf(view) : null;
    return placement && placement.factor > 0 ? placement : null;
  }

  /** The sheet's projection, which says on which side of its cutting line a section sits. */
  get projection(): 'first' | 'third' {
    return this.sheet?.projection ?? 'first';
  }

  /** The view whose box holds a point of the paper — the smallest, where views overlap; null on the bare paper. */
  viewAt(cursor: PaperPoint): string | null {
    const height = this.content?.size.height;
    if (height === undefined) {
      return null;
    }
    let found: { id: string; area: number } | null = null;
    for (const box of this.content!.views) {
      const y = height - cursor.y;
      if (cursor.x >= box.x && cursor.x <= box.x + box.width && y >= box.y && y <= box.y + box.height && (!found || box.width * box.height < found.area)) {
        found = { id: box.id, area: box.width * box.height };
      }
    }
    return found?.id ?? null;
  }

  /** A view of the sheet shown as a tool reads it; null for one that is not there or draws nothing. */
  toolView(viewId: string): ToolView | null {
    const view = this.view(viewId);
    const box = view ? ViewGhost.boxOf(view) : null;
    const factor = view ? SheetPicking.factor(view) : 0;
    if (!view || !box || !(factor > 0)) {
      return null;
    }
    return {
      id: view.id,
      at: { x: view.at.x, y: view.at.y },
      factor,
      box,
      frame: { x: view.view.x, y: view.view.y, normal: view.view.normal },
      scale: [view.scale.paper, view.scale.model],
      ...(view.breaks?.length ? { breaks: view.breaks } : {}),
      ...(ViewGhost.extents(view) ? { extents: ViewGhost.extents(view)! } : {}),
    };
  }

  /** The middle of the cylinder a hit is an outline of, in its view's coordinates; null for any other curve. */
  axisOf(hit: SheetHit): PaperPoint | null {
    const view = this.view(hit.viewId);
    return view ? SheetPicking.axisPoint(view, hit.entity) : null;
  }

  /**
   * The box a section of `parentId` seen along `sight` would fill, sitting
   * towards `towards` of its parent, as near `cursor` as its line allows:
   * what the section tool draws before the section is cut.
   */
  sectionGhost(parentId: string, sight: PaperPoint, towards: PaperPoint, cursor: PaperPoint): GhostPlacement | null {
    const parent = this.view(parentId);
    if (!parent) {
      return null;
    }
    // The views that show the whole model tell how deep it is; a section or a detail shows a part of it.
    const whole = this.siblings(parentId).filter((view) => {
      const kind = this.row(view.id)?.kind;
      return kind === 'view' || kind === 'projected-view';
    });
    return ViewGhost.section(parent, whole, SectionLines.frame(parent.view, sight), towards, cursor);
  }

  /** How the sheet shown draws its dimensions: what its style says, which the engine sends with every sheet. */
  get dimensionStyle(): DimensionStyle {
    return this.sheet?.sheet.style?.dimension ?? UNSTYLED;
  }

  /** The insert tool: the clicks place a view ({@link SheetPaneEvents.onInsert}), whose ghost follows the pointer. */
  armInsert(spec: InsertGhostSpec): void {
    this.tool = { kind: 'insert', spec };
    this.overlay.replaceChildren();
    this.sayHint();
  }

  /**
   * The projected view tool: with a parent (a view's row id), the ghost is
   * on the side of it the pointer is on and a click makes the view
   * ({@link SheetPaneEvents.onProject}); without one, the first click on a
   * view picks it. It stays armed until {@link disarm}. `box` is the
   * parent's model as it was measured: the ghost is then the view's own
   * size, where otherwise the sheet's views of the model tell what they can.
   */
  armProjected(parentId: string | null, box?: ModelBox): void {
    this.tool = { kind: 'projected', parentId, ...(box && parentId !== null ? { box } : {}) };
    this.overlay.replaceChildren();
    this.sayHint();
  }

  /** Give the clicks back: no tool is armed. */
  disarm(): void {
    if (!this.tool) {
      return;
    }
    if (this.tool.kind === 'pick' && this.dragging) {
      // The tool's own drag goes with the tool.
      this.drawing.cancelDrag();
    }
    this.tool = null;
    this.overlay.replaceChildren();
    this.previewLayer.replaceChildren();
    this.markPicks();
    this.sayHint();
  }

  /** The tool armed, by its kind; null for none. */
  get armed(): 'insert' | 'projected' | 'pick' | null {
    return this.tool?.kind ?? null;
  }

  /** The view the projected view tool projects from; null while it has none. */
  get projectedParent(): string | null {
    return this.tool?.kind === 'projected' ? this.tool.parentId : null;
  }

  /** Whether the projected view tool was told its parent's measured model. */
  get projectedMeasured(): boolean {
    return this.tool?.kind === 'projected' && this.tool.box !== undefined;
  }

  /** The pane takes the keys. */
  focus(): void {
    this.host.focus({ preventScroll: true });
  }

  // -------------------------------------------------------------------------

  /** The place among the drawing's sheets of the one shown, as its rows say it; -1 when none does. */
  private sheetIndex(): number {
    const sheet = this.sheet;
    const first = sheet?.sheet.views[0];
    const byView = first ? sheet.rows?.find(row => row.id === first.id)?.sheet : undefined;
    if (byView !== undefined) {
      return byView;
    }
    // A sheet without a view: its key ends in its place ("<file>#<index>").
    const place = Number(sheet?.key.slice(sheet.key.lastIndexOf('#') + 1));
    return Number.isInteger(place) ? place : -1;
  }

  private row(viewId: string): DrawingRow | undefined {
    return this.sheet?.rows?.find(row => row.id === viewId);
  }

  private view(viewId: string): Sheet['views'][number] | undefined {
    return this.sheet?.sheet.views.find(view => view.id === viewId);
  }

  /** The views of the sheet that draw the model `row` draws, the view itself left out. */
  private siblings(viewId: string): Sheet['views'] {
    const properties = this.row(viewId)?.properties;
    if (!properties || !this.sheet) {
      return [];
    }
    return this.sheet.sheet.views.filter((view) => {
      const other = this.row(view.id)?.properties;
      return view.id !== viewId && other !== undefined && other.model === properties.model && other.configuration === properties.configuration;
    });
  }

  /**
   * Where a move of `viewId` by `delta` lands once it is held to the view's
   * axis and snapped: every view that moves and how far, and the guides to
   * draw.
   */
  private moved(viewId: string, delta: PaperDelta, snap: boolean): { moves: Map<string, PaperDelta>; guides: SnapGuide[]; at: PaperPoint } | null {
    const rows = this.sheet?.rows ?? [];
    const view = this.view(viewId);
    const row = this.row(viewId);
    if (!view || !row) {
      return null;
    }
    // What a view is placed by: its model's origin, or for a detail the middle of its circle or of its rectangle.
    const square = row.detail?.rectangle?.boundary;
    const boundary = row.detail?.circle?.boundary.center ?? (square ? [(square.from[0] + square.to[0]) / 2, (square.from[1] + square.to[1]) / 2] : undefined);
    const origin: PaperPoint = boundary ? { x: boundary[0], y: boundary[1] } : view.at;
    const held = ViewDrag.constrain(row, delta);
    const direction = ViewDrag.directionOf(row);
    const axis = ViewDrag.axisOf(row);
    let at: PaperPoint;
    let guides: SnapGuide[] = [];
    if (direction && axis === null) {
      // A section across a leaning line slides along its line of sight, which is neither level nor upright.
      at = ViewDrag.snapAlong(origin, held, direction, snap);
    } else {
      const rough = ViewDrag.deltas(rows, viewId, held);
      const others = this.sheet!.sheet.views.filter(other => !rough.has(other.id)).map(other => other.at);
      const scale = this.drawing.unitsPerPixel ?? 0;
      const snapped = ViewDrag.snap({ x: origin.x + held.dx, y: origin.y + held.dy }, others, { axis, tolerance: SNAP_PX * scale, enabled: snap });
      at = snapped.at;
      guides = snapped.guides;
    }
    const moves = ViewDrag.deltas(rows, viewId, { dx: at.x - origin.x, dy: at.y - origin.y });
    return { moves, guides, at };
  }

  /**
   * The view each shape of a section's or a detail's furniture lies on:
   * the cutting line, its arrows and letters, and a detail's circle are
   * drawn on the parent; the hatch, the boundary and the label under the
   * view on the view itself. The written page names them all by the view's
   * row (`data-source`), so each is told by where it starts: on whichever
   * of the two views' boxes it is nearer. Worked out once for a page.
   */
  private furnitureOwners(): Map<Element, string> {
    if (this.furniture) {
      return this.furniture;
    }
    const owners = new Map<Element, string>();
    this.furniture = owners;
    const boxes = new Map((this.content?.views ?? []).map(box => [box.id, box]));
    const parents = new Map<string, string>();
    for (const row of this.sheet?.rows ?? []) {
      const parent = row.section?.parent ?? row.detail?.parent;
      if (parent !== undefined) {
        parents.set(row.id, parent);
      }
    }
    if (parents.size === 0) {
      return owners;
    }
    const away = (box: { x: number; y: number; width: number; height: number } | undefined, x: number, y: number): number => (box
      ? Math.hypot(Math.max(box.x - x, 0, x - box.x - box.width), Math.max(box.y - y, 0, y - box.y - box.height))
      : Infinity);
    for (const el of this.drawing.svg.querySelectorAll(SheetPane.ANNOTATION_DRAWN)) {
      const id = el.getAttribute('data-source') ?? '';
      const parent = parents.get(id);
      if (parent === undefined) {
        continue;
      }
      const start = /M\s*(-?[\d.]+)[\s,]+(-?[\d.]+)/.exec(el.getAttribute('d') ?? '');
      const x = Number(start?.[1] ?? el.getAttribute('cx') ?? el.getAttribute('x1') ?? el.getAttribute('x'));
      const y = Number(start?.[2] ?? el.getAttribute('cy') ?? el.getAttribute('y1') ?? el.getAttribute('y'));
      owners.set(el, Number.isFinite(x) && Number.isFinite(y) && away(boxes.get(parent), x, y) < away(boxes.get(id), x, y) ? parent : id);
    }
    return owners;
  }

  /** Draw the views shifted by `moves` where they stand, and `guides` over the page. Nothing is drawn again. */
  private preview(moves: Map<string, PaperDelta>, guides: SnapGuide[]): void {
    const svg = this.drawing.svg;
    const shift = (el: Element, move: PaperDelta | undefined) => {
      if (move && (move.dx !== 0 || move.dy !== 0)) {
        // The page's Y runs down, the paper's up.
        el.setAttribute('transform', `translate(${Number(move.dx.toFixed(4))} ${Number((-move.dy).toFixed(4))})`);
      } else {
        el.removeAttribute('transform');
      }
    };
    for (const el of svg.querySelectorAll('.sheet-view-frame[data-id], g[data-view]')) {
      shift(el, moves.get(el.getAttribute('data-id') ?? el.getAttribute('data-view') ?? ''));
    }
    // A cutting line and a detail's circle go with the view they are drawn on, the hatch and the label with their own.
    for (const [el, owner] of this.furnitureOwners()) {
      shift(el, moves.get(owner));
    }
    for (const el of svg.querySelectorAll('[data-owner]')) {
      shift(el, moves.get(el.getAttribute('data-owner') ?? ''));
    }
    // An annotation goes with the view it measures: its lines start at that view's edges.
    const views = this.annotationViews();
    if (views.size > 0) {
      for (const el of svg.querySelectorAll(`${SheetPane.ANNOTATION_DRAWN}, ${SheetPane.ANNOTATION_HIT}`)) {
        const view = views.get(el.getAttribute('data-source') ?? el.getAttribute('data-id') ?? '');
        if (view !== undefined) {
          shift(el, moves.get(view));
        }
      }
    }
    this.drawGuides(guides);
  }

  private drawGuides(guides: SnapGuide[]): void {
    const size = this.content?.size;
    if (!size) {
      this.overlay.replaceChildren();
      return;
    }
    this.overlay.replaceChildren(...guides.map((guide) => {
      const line = document.createElementNS(SVG_NS, 'line');
      line.setAttribute('class', 'sheet-snap-guide');
      line.setAttribute('data-axis', guide.axis);
      line.setAttribute('vector-effect', 'non-scaling-stroke');
      if (guide.axis === 'x') {
        line.setAttribute('x1', String(guide.at));
        line.setAttribute('x2', String(guide.at));
        line.setAttribute('y1', '0');
        line.setAttribute('y2', String(size.height));
      } else {
        line.setAttribute('x1', '0');
        line.setAttribute('x2', String(size.width));
        line.setAttribute('y1', String(size.height - guide.at));
        line.setAttribute('y2', String(size.height - guide.at));
      }
      return line;
    }));
  }

  /** A press moved past the slop: what is dragged is what it landed on — a view, an annotation's value, a cutting line or an end of it, a detail's circle or its rim. */
  private beginRegionDrag(region: DrawingRegion | null, event: PointerEvent, press: { clientX: number; clientY: number }): DrawingDragSession | null {
    if (this.tool?.kind === 'pick') {
      // The pane is a tool's: the press draws with it, or pans — nothing of the page is dragged meanwhile.
      return this.beginPickDrag(this.tool, event, press);
    }
    if (!region) {
      return null;
    }
    if (region.kind === 'annotation') {
      return this.beginLabelDrag(region.key, press);
    }
    if (region.kind === 'cut-line') {
      return this.beginCutDrag(region.key, null, press);
    }
    if (region.kind.startsWith('cut-end:')) {
      return this.beginCutDrag(region.key, Number(region.kind.slice('cut-end:'.length)), press);
    }
    if (region.kind.startsWith('cut-add:')) {
      return this.beginCutAdd(region.key, Number(region.kind.slice('cut-add:'.length)));
    }
    if (region.kind === 'detail-circle' || region.kind === 'detail-radius') {
      return this.beginCircleDrag(region.key, region.kind === 'detail-radius', press);
    }
    if (region.kind === 'detail-rect' || region.kind.startsWith('detail-corner:')) {
      return this.beginRectangleDrag(region.key, region.kind === 'detail-rect' ? null : Number(region.kind.slice('detail-corner:'.length)), press);
    }
    if (region.kind === 'crop-move' || region.kind === 'crop-radius' || region.kind.startsWith('crop-corner:')) {
      const handle = region.kind === 'crop-move' ? 'move' : region.kind === 'crop-radius' ? 'radius' : Number(region.kind.slice('crop-corner:'.length));
      return this.beginCropDrag(region.key, handle, press);
    }
    if (region.kind.startsWith('break:')) {
      const [, index, end] = region.kind.split(':');
      return this.beginBreakDrag(region.key, Number(index), end === 'to' ? 'to' : 'from', press);
    }
    return this.beginDrag(SheetPane.viewOf(region), press);
  }

  /**
   * A drag of what a view shows on its parent — a cutting line, a detail's
   * circle: `at` says what the pointer makes of it, `shapes` what to draw
   * of that, `changed` whether it is anything new, `drop` tells of it. What
   * the page has of the view is dimmed meanwhile, and the new line or
   * circle is drawn over it until the render that follows the drop: the
   * view itself is drawn again then, not while the pointer moves.
   */
  private handleDrag<T>(
    rowId: string,
    options: { at: (event: PointerEvent) => T | null; shapes: (to: T) => OverlayShape[]; changed: (to: T) => boolean; drop: (to: T) => void },
  ): DrawingDragSession | null {
    const height = this.content?.size.height;
    if (height === undefined) {
      return null;
    }
    this.flushNudge();
    if (rowId !== this.selected) {
      this.events.onPick?.(rowId);
    }
    this.host.classList.add('sheet-dragging');
    const drawn = [...this.drawing.svg.querySelectorAll(SheetPane.ANNOTATION_DRAWN)].filter(el => el.getAttribute('data-source') === rowId);
    const draw = (to: T) => {
      for (const el of drawn) {
        el.setAttribute('data-dragged', '');
      }
      this.previewLayer.innerHTML = SheetOverlay.markup(options.shapes(to), height, 'class="sheet-preview" vector-effect="non-scaling-stroke"');
    };
    const done = () => {
      this.dragging = null;
      this.host.classList.remove('sheet-dragging');
    };
    const session: DrawingDragSession = {
      move: (event) => {
        const to = options.at(event);
        if (to) {
          draw(to);
        }
      },
      end: (event) => {
        done();
        const to = options.at(event);
        if (!to || !options.changed(to)) {
          this.resetPreview();
          return;
        }
        draw(to);
        options.drop(to);
      },
      cancel: () => {
        done();
        this.resetPreview();
      },
    };
    this.dragging = { id: rowId, session };
    return session;
  }

  /**
   * A press on a section's cutting line moved past the slop: the whole
   * line is dragged (`end` null) or one of its ends. The drop lands on
   * whole millimetres of the paper, and an end square to the point next to
   * it when it is nearly so, unless Alt, Ctrl or Cmd is held.
   */
  private beginCutDrag(rowId: string, end: number | null, press: { clientX: number; clientY: number }): DrawingDragSession | null {
    const section = this.row(rowId)?.section;
    const parent = section ? this.view(section.parent) : undefined;
    const start = this.toPaper(press.clientX, press.clientY);
    const placement = parent ? SheetPicking.placementOf(parent) : null;
    if (!section || !section.line || !parent || !placement || this.tool || !start || !(placement.factor > 0) || (end === null ? !SectionDrag.movable(section) : !SectionDrag.hasEnds(section))) {
      return null;
    }
    const was = end === null && section.through.length === 1 ? section.line.paper.map(([x, y]) => ({ x, y })) : SectionDrag.drawn(section);
    return this.handleDrag<CutDrag>(rowId, {
      at: (event) => {
        const now = this.toPaper(event.clientX, event.clientY);
        if (!now) {
          return null;
        }
        const whole = !(event.altKey || event.ctrlKey || event.metaKey);
        if (end === null) {
          const [dx, dy] = [now.x - start.x, now.y - start.y];
          return SectionDrag.moveLine(section, whole ? { dx: Math.round(dx), dy: Math.round(dy) } : { dx, dy }, placement.breaks ? placement : placement.factor);
        }
        return SectionDrag.moveEnd(section, end, whole ? { x: Math.round(now.x), y: Math.round(now.y) } : now, parent.at, placement.factor, whole, placement.breaks);
      },
      shapes: to => SectionDrag.lineShapes(to.paper),
      changed: to => to.paper.length !== was.length || to.paper.some((point, index) => Math.hypot(point.x - was[index].x, point.y - was[index].y) > 1e-6),
      drop: to => this.events.onCutMove?.(rowId, to.through),
    });
  }

  /** A press on the mark half-way between two points of a cutting line moved past the slop: a point is drawn out of the line there, and dropped as one more point of it. */
  private beginCutAdd(rowId: string, index: number): DrawingDragSession | null {
    const section = this.row(rowId)?.section;
    const parent = section ? this.view(section.parent) : undefined;
    const placement = parent ? SheetPicking.placementOf(parent) : null;
    if (!section || !placement || this.tool || !SectionDrag.hasEnds(section)) {
      return null;
    }
    return this.handleDrag<{ index: number; point: [number, number]; paper: PaperPoint[] }>(rowId, {
      at: (event) => {
        const now = this.toPaper(event.clientX, event.clientY);
        const whole = !(event.altKey || event.ctrlKey || event.metaKey);
        return now ? SectionDrag.addPoint(section, index, whole ? { x: Math.round(now.x), y: Math.round(now.y) } : now, placement) : null;
      },
      shapes: to => SectionDrag.lineShapes(to.paper),
      changed: () => true,
      drop: to => this.events.onCutAdd?.(rowId, to.index, to.point),
    });
  }

  /** A press on a detail's rectangle where its parent shows it moved past the slop: the rectangle is dragged whole (`corner` null), or by one corner. */
  private beginRectangleDrag(rowId: string, corner: number | null, press: { clientX: number; clientY: number }): DrawingDragSession | null {
    const detail = this.row(rowId)?.detail;
    const parent = detail ? this.view(detail.parent) : undefined;
    const start = this.toPaper(press.clientX, press.clientY);
    const placement = parent ? SheetPicking.placementOf(parent) : null;
    if (!detail || !detail.rectangle || !placement || this.tool || !start || !(placement.factor > 0)) {
      return null;
    }
    const was = detail.rectangle.paper;
    return this.handleDrag<RectangleDrag>(rowId, {
      at: (event) => {
        const now = this.toPaper(event.clientX, event.clientY);
        if (!now) {
          return null;
        }
        const whole = !(event.altKey || event.ctrlKey || event.metaKey);
        if (corner === null) {
          const [dx, dy] = [now.x - start.x, now.y - start.y];
          return SectionDrag.moveRectangle(detail, null, whole ? { dx: Math.round(dx), dy: Math.round(dy) } : { dx, dy }, placement);
        }
        return SectionDrag.moveRectangle(detail, corner, whole ? { x: Math.round(now.x), y: Math.round(now.y) } : now, placement);
      },
      shapes: to => SectionDrag.boxShapes(to.paper),
      changed: to => Math.hypot(to.paper.min.x - was.from[0], to.paper.min.y - was.from[1]) > 1e-6 || Math.hypot(to.paper.max.x - was.to[0], to.paper.max.y - was.to[1]) > 1e-6,
      drop: to => this.events.onRectangleMove?.(rowId, to.corners),
    });
  }

  /** A press on a view's crop moved past the slop: the crop is dragged whole, by a corner of its rectangle, or by its circle's rim. */
  private beginCropDrag(rowId: string, handle: 'move' | 'radius' | number, press: { clientX: number; clientY: number }): DrawingDragSession | null {
    const crop = this.row(rowId)?.crop;
    const placement = this.placement(rowId);
    const start = this.toPaper(press.clientX, press.clientY);
    if (!crop || !crop.paper || !placement || this.tool || !start) {
      return null;
    }
    const same = (to: CropDrag) => JSON.stringify(to.crop) === JSON.stringify(crop.kind === 'circle' ? { center: crop.center, radius: crop.radius } : { from: crop.from, to: crop.to });
    return this.handleDrag<CropDrag>(rowId, {
      at: (event) => {
        const now = this.toPaper(event.clientX, event.clientY);
        if (!now) {
          return null;
        }
        const whole = !(event.altKey || event.ctrlKey || event.metaKey);
        if (handle === 'move') {
          const [dx, dy] = [now.x - start.x, now.y - start.y];
          return SectionDrag.moveCrop(crop, 'move', whole ? { dx: Math.round(dx), dy: Math.round(dy) } : { dx, dy }, placement);
        }
        return SectionDrag.moveCrop(crop, handle, whole && handle !== 'radius' ? { x: Math.round(now.x), y: Math.round(now.y) } : now, placement, whole);
      },
      shapes: to => ('center' in to.paper ? SectionDrag.circleShapes(to.paper) : SectionDrag.boxShapes(to.paper)),
      changed: to => !same(to),
      drop: to => this.events.onCropMove?.(rowId, to.crop),
    });
  }

  /** A press on a line of a view's break moved past the slop: the line is dragged along the break's direction. */
  private beginBreakDrag(rowId: string, index: number, end: 'from' | 'to', press: { clientX: number; clientY: number }): DrawingDragSession | null {
    const gone = this.row(rowId)?.breaks?.[index];
    const view = this.view(rowId);
    const box = view ? ViewGhost.boxOf(view) : null;
    const factor = view ? SheetPicking.factor(view) : 0;
    if (!gone || !gone.paper || !view || !box || this.tool || !(factor > 0) || !this.toPaper(press.clientX, press.clientY)) {
      return null;
    }
    const axis = gone.direction === 'horizontal' ? 'x' : 'y';
    return this.handleDrag<BreakDrag>(rowId, {
      at: (event) => {
        const now = this.toPaper(event.clientX, event.clientY);
        if (!now) {
          return null;
        }
        const whole = !(event.altKey || event.ctrlKey || event.metaKey);
        return SectionDrag.moveBreak(gone, index, end, whole ? Math.round(now[axis]) : now[axis], factor);
      },
      shapes: to => SectionDrag.lineShapes(axis === 'x'
        ? [{ x: to.paper, y: box.min.y - SheetPage.FRAME_MARGIN }, { x: to.paper, y: box.max.y + SheetPage.FRAME_MARGIN }]
        : [{ x: box.min.x - SheetPage.FRAME_MARGIN, y: to.paper }, { x: box.max.x + SheetPage.FRAME_MARGIN, y: to.paper }]),
      changed: to => Math.abs(to.paper - gone.paper![end]) > 1e-6,
      drop: to => this.events.onBreakMove?.(rowId, { index: to.index, ...(to.from !== undefined ? { from: to.from } : {}), ...(to.to !== undefined ? { to: to.to } : {}) }),
    });
  }

  /** A press on a detail's circle where its parent shows it moved past the slop: the circle is dragged by its centre, or by its rim to another size. */
  private beginCircleDrag(rowId: string, rim: boolean, press: { clientX: number; clientY: number }): DrawingDragSession | null {
    const detail = this.row(rowId)?.detail;
    const parent = detail ? this.view(detail.parent) : undefined;
    const start = this.toPaper(press.clientX, press.clientY);
    const factor = parent ? SheetPicking.factor(parent) : 0;
    if (!detail || !detail.circle || !parent || this.tool || !start || !(factor > 0)) {
      return null;
    }
    const was = detail.circle.paper;
    return this.handleDrag<CircleDrag>(rowId, {
      at: (event) => {
        const now = this.toPaper(event.clientX, event.clientY);
        if (!now) {
          return null;
        }
        const whole = !(event.altKey || event.ctrlKey || event.metaKey);
        if (rim) {
          return SectionDrag.resizeCircle(detail, now, factor, whole);
        }
        const [dx, dy] = [now.x - start.x, now.y - start.y];
        return SectionDrag.moveCircle(detail, whole ? { dx: Math.round(dx), dy: Math.round(dy) } : { dx, dy }, factor);
      },
      shapes: to => SectionDrag.circleShapes(to.paper),
      changed: to => Math.hypot(to.paper.center.x - was.center[0], to.paper.center.y - was.center[1]) > 1e-6 || Math.abs(to.paper.radius - was.radius) > 1e-6,
      drop: to => this.events.onCircleMove?.(rowId, { ...(to.center ? { center: to.center } : {}), ...(to.radius !== undefined ? { radius: to.radius } : {}) }),
    });
  }

  /**
   * A press with the pick tool armed moved past the slop: the tool's drag,
   * when it takes one ({@link SheetPaneEvents.onPickDragStart}) — the press
   * is its first point and the release its second, with what it draws
   * following the pointer between the two. Escape calls it off.
   */
  private beginPickDrag(tool: PickTool, event: PointerEvent, press: { clientX: number; clientY: number }): DrawingDragSession | null {
    const start = this.toPaper(press.clientX, press.clientY);
    if (!start || !this.events.onPickDragStart) {
      return null;
    }
    const snap = !(event.altKey || event.ctrlKey || event.metaKey);
    const hit = this.hitAt(tool, start);
    if (!this.events.onPickDragStart(hit, start, { snap })) {
      return null;
    }
    const session: DrawingDragSession = {
      move: moved => this.pickMove(tool, moved),
      end: (released) => {
        this.dragging = null;
        this.pickClick(tool, released);
      },
      cancel: () => {
        this.dragging = null;
        this.events.onPickDragCancel?.();
        this.drawPreview();
      },
    };
    this.dragging = { id: '', session };
    return session;
  }

  /** The pick tool's click, or the end of its drag: what is under the pointer there is told. */
  private pickClick(tool: PickTool, event: PointerEvent): void {
    const cursor = this.toPaper(event.clientX, event.clientY);
    if (!cursor || this.tool !== tool) {
      return;
    }
    // Worked out where the click is: a finger moves nothing before it lands.
    tool.hovered = this.hitAt(tool, cursor);
    this.markPicks();
    this.events.onPickClick?.(tool.hovered, cursor, { snap: !(event.altKey || event.ctrlKey || event.metaKey), clientX: event.clientX, clientY: event.clientY });
  }

  /** The pointer moved with the pick tool armed, free or in the tool's drag. */
  private pickMove(tool: PickTool, event: PointerEvent): void {
    const cursor = this.toPaper(event.clientX, event.clientY);
    if (!cursor || this.tool !== tool) {
      return;
    }
    const hit = this.hitAt(tool, cursor);
    if (!SheetPicking.same(hit, tool.hovered)) {
      tool.hovered = hit;
      this.markPicks();
    }
    if (hit) {
      tool.last = hit;
    }
    this.events.onPickMove?.(hit, cursor, { snap: !(event.altKey || event.ctrlKey || event.metaKey) });
    this.drawPreview();
  }

  /** A press on a view moved past the slop: the view is dragged, unless a tool has the pane or the rows are not known. */
  private beginDrag(viewId: string | null, press: { clientX: number; clientY: number }): DrawingDragSession | null {
    if (viewId === null || this.tool || !this.row(viewId)?.properties || !this.view(viewId)) {
      return null;
    }
    const start = this.drawing.toDrawing(press.clientX, press.clientY);
    if (!start) {
      return null;
    }
    this.flushNudge();
    // The view dragged is the one selected, as in any drawing program.
    if (viewId !== this.selected) {
      this.events.onPick?.(viewId);
    }
    this.host.classList.add('sheet-dragging');
    const at = (event: PointerEvent) => {
      const now = this.drawing.toDrawing(event.clientX, event.clientY);
      return now ? this.moved(viewId, ViewDrag.paperDelta(start, now), !(event.altKey || event.ctrlKey || event.metaKey)) : null;
    };
    const done = () => {
      this.dragging = null;
      this.host.classList.remove('sheet-dragging');
    };
    const session: DrawingDragSession = {
      move: (event) => {
        const moved = at(event);
        if (moved) {
          this.preview(moved.moves, moved.guides);
        }
      },
      end: (event) => {
        done();
        const moved = at(event);
        const own = moved?.moves.get(viewId);
        if (!moved || !own || (own.dx === 0 && own.dy === 0)) {
          this.resetPreview();
          return;
        }
        // The views stay where they were dropped until the render that follows draws them there.
        this.preview(moved.moves, []);
        this.events.onMove?.(viewId, ViewDrag.written(moved.at));
      },
      cancel: () => {
        done();
        this.resetPreview();
      },
    };
    this.dragging = { id: viewId, session };
    return session;
  }

  private click(region: DrawingRegion | null, event: PointerEvent): void {
    const tool = this.tool;
    if (!tool) {
      this.events.onPick?.(SheetPane.rowOf(region));
      return;
    }
    if (tool.kind === 'pick') {
      this.pickClick(tool, event);
      return;
    }
    // A tool places views and projects from views: an annotation under its click is the paper.
    const viewId = SheetPane.viewOf(region);
    const cursor = this.toPaper(event.clientX, event.clientY);
    if (!cursor) {
      return;
    }
    if (tool.kind === 'insert') {
      this.events.onInsert?.(ViewDrag.written(this.insertGhost(tool.spec, cursor).at));
      return;
    }
    if (tool.parentId === null) {
      // The first click names the view to project from.
      if (viewId !== null) {
        this.tool = { kind: 'projected', parentId: viewId };
        this.events.onPick?.(viewId);
        this.sayHint();
      }
      return;
    }
    const ghost = this.projectedGhost(tool.parentId, cursor);
    if (ghost) {
      this.events.onProject?.(tool.parentId, ghost.side, ViewDrag.written(ghost.at));
    }
  }

  private onPointerMove(event: PointerEvent): void {
    const tool = this.tool;
    if (!tool || event.buttons !== 0) {
      return;
    }
    if (tool.kind === 'pick') {
      this.pickMove(tool, event);
      return;
    }
    const cursor = this.toPaper(event.clientX, event.clientY);
    if (!cursor) {
      return;
    }
    if (tool.kind === 'insert') {
      this.drawGhost(this.insertGhost(tool.spec, cursor), null);
    } else if (tool.parentId !== null) {
      const ghost = this.projectedGhost(tool.parentId, cursor);
      if (ghost) {
        this.drawGhost(ghost, tool.parentId);
      }
    }
  }

  /** The curve of a view under `cursor`, and the point of it, for the pick tool. */
  private hitAt(tool: PickTool, cursor: PaperPoint): SheetHit | null {
    const sheet = this.sheet?.sheet;
    const scale = this.drawing.unitsPerPixel ?? 0;
    return sheet && scale > 0 ? SheetPicking.hit(sheet, cursor, PICK_PX * scale, { snaps: tool.snaps, last: tool.last, snapTolerance: SNAP_POINT_PX * scale }) : null;
  }

  /** Light the curves the pick tool points at and has taken (`data-pick` on the written page's own elements). */
  private markPicks(): void {
    const svg = this.drawing.svg;
    for (const el of svg.querySelectorAll('[data-pick]')) {
      el.removeAttribute('data-pick');
    }
    const tool = this.tool;
    if (tool?.kind !== 'pick') {
      return;
    }
    const set = (hit: SheetHit | null, value: string) => {
      if (!hit) {
        return;
      }
      for (const group of svg.querySelectorAll('[data-ref="sheet-page"] g[data-view]')) {
        if (group.getAttribute('data-view') === hit.viewId) {
          group.querySelector(`[data-entity="${hit.entity}"]`)?.setAttribute('data-pick', value);
        }
      }
    };
    set(tool.hovered, 'hover');
    for (const hit of tool.picked) {
      set(hit, 'picked');
    }
  }

  /** Draw what the pick tool is making, and a mark on each point of a curve it points at or has taken. */
  private drawPreview(): void {
    const tool = this.tool;
    const height = this.content?.size.height;
    if (tool?.kind !== 'pick' || height === undefined) {
      return;
    }
    const radius = SNAP_MARK_PX * (this.drawing.unitsPerPixel ?? 0);
    const mark = (hit: SheetHit | null, state: string) => (hit?.snap && radius > 0
      ? `<circle class="sheet-snap-point" data-state="${state}" data-snap="${hit.snap.kind}" cx="${hit.snap.at.x}" cy="${height - hit.snap.at.y}" r="${radius}" vector-effect="non-scaling-stroke"/>`
      : '');
    this.previewLayer.innerHTML = SheetOverlay.markup(tool.preview, height, 'class="sheet-preview" vector-effect="non-scaling-stroke"')
      + tool.picked.map(hit => mark(hit, 'picked')).join('')
      + mark(tool.hovered, 'hover');
  }

  /**
   * A press on an annotation moved past the slop: a dimension is dragged by
   * its value, a note by its text, unless a tool has the pane. The value's
   * text keeps under the pointer where it was taken; the dimension is drawn
   * anew as it moves, by the engine's own layout, and what the page has of
   * it is dimmed meanwhile. The drop lands on whole millimetres of the
   * dimension's frame — of the paper, for a note — unless Alt, Ctrl or Cmd
   * is held.
   */
  private beginLabelDrag(rowId: string, press: { clientX: number; clientY: number }): DrawingDragSession | null {
    const row = this.row(rowId);
    const start = this.toPaper(press.clientX, press.clientY);
    const height = this.content?.size.height;
    if (!row || this.tool || !start || height === undefined) {
      return null;
    }
    const dimension = row.dimension?.frame && row.dimension.labelAt && row.dimension.text ? row.dimension : null;
    const note = row.note?.at ? row.note : null;
    if (!dimension && !note) {
      return null;
    }
    const style = this.dimensionStyle;
    const width = dimension ? SheetLabels.widthOf(dimension.text!, style) : 0;
    const from = dimension ? SheetLabels.centerOf(dimension.frame!, dimension.labelAt!, style, width) : null;
    if (dimension && !from) {
      return null;
    }
    this.flushNudge();
    if (rowId !== this.selected) {
      this.events.onPick?.(rowId);
    }
    this.host.classList.add('sheet-dragging');
    const drawn = [...this.drawing.svg.querySelectorAll(SheetPane.ANNOTATION_DRAWN)].filter(el => el.getAttribute('data-source') === rowId);
    /** Where the pointer has the value now: a dimension's placement, a note's place, and how far that is from where it was. */
    const at = (event: PointerEvent): { labelAt?: [number, number]; noteAt?: [number, number]; moved: boolean } | null => {
      const now = this.toPaper(event.clientX, event.clientY);
      if (!now) {
        return null;
      }
      const whole = !(event.altKey || event.ctrlKey || event.metaKey);
      const [dx, dy] = [now.x - start.x, now.y - start.y];
      if (dimension) {
        const labelAt = SheetLabels.written(SheetLabels.coordsForCenter(dimension.frame!, [from![0] + dx, from![1] + dy], style, width), whole);
        return { labelAt, moved: labelAt[0] !== dimension.labelAt![0] || labelAt[1] !== dimension.labelAt![1] };
      }
      const noteAt = SheetLabels.written([note!.at![0] + dx, note!.at![1] + dy], whole);
      return { noteAt, moved: noteAt[0] !== note!.at![0] || noteAt[1] !== note!.at![1] };
    };
    const draw = (to: NonNullable<ReturnType<typeof at>>) => {
      if (to.labelAt) {
        for (const el of drawn) {
          el.setAttribute('data-dragged', '');
        }
        this.previewLayer.innerHTML = SheetOverlay.markup(SheetLabels.shapes({ frame: dimension!.frame! }, to.labelAt, dimension!.text!, style), height, 'class="sheet-preview" vector-effect="non-scaling-stroke"');
      } else if (to.noteAt) {
        // The text goes with the pointer; its leader is drawn again by the render that follows the drop.
        const shift = `translate(${Number((to.noteAt[0] - note!.at![0]).toFixed(4))} ${Number((-(to.noteAt[1] - note!.at![1])).toFixed(4))})`;
        for (const el of drawn) {
          el.setAttribute('data-dragged', el.hasAttribute('data-text') ? 'moved' : '');
          if (el.hasAttribute('data-text')) {
            el.setAttribute('transform', shift);
          }
        }
      }
    };
    const done = () => {
      this.dragging = null;
      this.host.classList.remove('sheet-dragging');
    };
    const session: DrawingDragSession = {
      move: (event) => {
        const to = at(event);
        if (to) {
          draw(to);
        }
      },
      end: (event) => {
        done();
        const to = at(event);
        if (!to || !to.moved) {
          this.resetPreview();
          return;
        }
        // It stays where it was dropped until the render that follows draws it there.
        draw(to);
        if (to.labelAt) {
          this.events.onLabelMove?.(rowId, to.labelAt);
        } else {
          this.events.onNoteMove?.(rowId, to.noteAt!);
        }
      },
      cancel: () => {
        done();
        this.resetPreview();
      },
    };
    this.dragging = { id: rowId, session };
    return session;
  }

  /** The ghost of a view of `spec` with the middle of its box under the pointer. */
  private insertGhost(spec: InsertGhostSpec, cursor: PaperPoint): GhostPlacement {
    const views = (this.sheet?.sheet.views ?? []).filter((view) => {
      const properties = this.row(view.id)?.properties;
      return properties !== undefined && spec.model !== null && properties.model === spec.model && properties.configuration === 'Default';
    });
    const unit = spec.box?.unit ?? views[0]?.drawing.unit ?? 'mm';
    const factor = (spec.scale[0] / spec.scale[1]) * (MM_PER_UNIT[unit as keyof typeof MM_PER_UNIT] ?? 1);
    const frame = ViewGhost.namedFrame(spec.orientation);
    const ghost = spec.box
      ? ViewGhost.placedBox([0, 1, 2].map(axis => [spec.box!.min[axis], spec.box!.max[axis]] as [number, number]), frame, factor, cursor)
      : ViewGhost.placed(views, frame, factor, cursor);
    // To whole millimetres, as a dragged view lands.
    const at = { x: Math.round(ghost.at.x), y: Math.round(ghost.at.y) };
    const shift = { x: at.x - ghost.at.x, y: at.y - ghost.at.y };
    return {
      exact: ghost.exact,
      at,
      box: {
        min: { x: ghost.box.min.x + shift.x, y: ghost.box.min.y + shift.y },
        max: { x: ghost.box.max.x + shift.x, y: ghost.box.max.y + shift.y },
      },
    };
  }

  private projectedGhost(parentId: string, cursor: PaperPoint): (GhostPlacement & { side: ViewSide }) | null {
    const parent = this.view(parentId);
    const box = this.tool?.kind === 'projected' ? this.tool.box : undefined;
    const measured = box ? [0, 1, 2].map(axis => [box.min[axis], box.max[axis]] as [number, number]) : undefined;
    const ghost = parent ? ViewGhost.projected(parent, this.siblings(parentId), this.sheet?.projection ?? 'first', cursor, measured) : null;
    if (!ghost || !parent) {
      return null;
    }
    // Along the line to its parent the view lands on a whole millimetre, as a dragged view does; across it, where its parent is.
    const along = ghost.side === 'left' || ghost.side === 'right';
    const at = along ? { x: Math.round(ghost.at.x), y: parent.at.y } : { x: parent.at.x, y: Math.round(ghost.at.y) };
    const shift = { x: at.x - ghost.at.x, y: at.y - ghost.at.y };
    return {
      ...ghost,
      at,
      box: {
        min: { x: ghost.box.min.x + shift.x, y: ghost.box.min.y + shift.y },
        max: { x: ghost.box.max.x + shift.x, y: ghost.box.max.y + shift.y },
      },
    };
  }

  /** Draw a view to be: its box, dashed, and the line that ties it to the view it is projected from. */
  private drawGhost(ghost: GhostPlacement, parentId: string | null): void {
    const height = this.content?.size.height;
    if (height === undefined) {
      return;
    }
    const margin = SheetPage.FRAME_MARGIN;
    const rect = document.createElementNS(SVG_NS, 'rect');
    rect.setAttribute('class', 'sheet-ghost');
    rect.setAttribute('data-exact', String(ghost.exact));
    rect.setAttribute('x', String(ghost.box.min.x - margin));
    rect.setAttribute('y', String(height - ghost.box.max.y - margin));
    rect.setAttribute('width', String(ghost.box.max.x - ghost.box.min.x + 2 * margin));
    rect.setAttribute('height', String(ghost.box.max.y - ghost.box.min.y + 2 * margin));
    rect.setAttribute('rx', '1');
    rect.setAttribute('vector-effect', 'non-scaling-stroke');
    const drawn: SVGElement[] = [rect];
    const parent = parentId === null ? undefined : this.view(parentId);
    const parentBox = parent ? ViewGhost.boxOf(parent) : null;
    if (parentBox) {
      // From the middle of the parent to the middle of the ghost: the line the two are lined up on.
      const line = document.createElementNS(SVG_NS, 'line');
      line.setAttribute('class', 'sheet-ghost-tie');
      line.setAttribute('vector-effect', 'non-scaling-stroke');
      line.setAttribute('x1', String((parentBox.min.x + parentBox.max.x) / 2));
      line.setAttribute('y1', String(height - (parentBox.min.y + parentBox.max.y) / 2));
      line.setAttribute('x2', String((ghost.box.min.x + ghost.box.max.x) / 2));
      line.setAttribute('y2', String(height - (ghost.box.min.y + ghost.box.max.y) / 2));
      drawn.unshift(line);
    }
    this.overlay.replaceChildren(...drawn);
  }

  private sayHint(): void {
    const tool = this.tool;
    const text = !tool ? ''
      : tool.kind === 'pick' ? tool.hint
      : tool.kind === 'insert' ? 'Click on the sheet to place the view · Esc to cancel'
      : tool.parentId === null ? 'Click the view to project from · Esc to cancel'
      : 'Move to a side of the view and click to place a projected view · Esc to finish';
    this.hint.textContent = text;
    this.hint.classList.toggle('hidden', text === '');
    this.host.classList.toggle('sheet-tool-armed', tool !== null);
  }

  private onKey(event: KeyboardEvent): void {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    const taken = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    if (event.key === 'Escape') {
      if (this.dragging) {
        taken();
        this.drawing.cancelDrag();
      } else if (this.tool) {
        taken();
        this.events.onToolCancel?.();
      } else if (this.selected !== null) {
        taken();
        this.events.onPick?.(null);
      }
      return;
    }
    if (event.key === 'Tab' && this.tool?.kind === 'pick' && !this.dragging && this.events.onToolNext) {
      taken();
      this.events.onToolNext();
      return;
    }
    if (event.key === 'Backspace' && this.tool?.kind === 'pick' && !this.dragging && this.events.onToolBack) {
      taken();
      this.events.onToolBack();
      return;
    }
    if (this.dragging || this.tool || this.selected === null) {
      return;
    }
    if (event.key === 'Delete' || event.key === 'Backspace') {
      taken();
      this.flushNudge();
      this.events.onDelete?.(this.selected);
      return;
    }
    const step = event.shiftKey ? 10 : 1;
    const move = event.key === 'ArrowLeft' ? { dx: -step, dy: 0 }
      : event.key === 'ArrowRight' ? { dx: step, dy: 0 }
      : event.key === 'ArrowUp' ? { dx: 0, dy: step }
      : event.key === 'ArrowDown' ? { dx: 0, dy: -step }
      : null;
    if (move && this.row(this.selected)?.properties && this.view(this.selected)) {
      taken();
      this.nudgeBy(this.selected, move);
    }
  }

  /** One press of an arrow key: drawn at once, written with the presses that follow it closely as one move. */
  private nudgeBy(viewId: string, move: PaperDelta): void {
    if (this.nudge && this.nudge.id !== viewId) {
      this.flushNudge();
    }
    const delta = { dx: (this.nudge?.delta.dx ?? 0) + move.dx, dy: (this.nudge?.delta.dy ?? 0) + move.dy };
    if (this.nudge) {
      clearTimeout(this.nudge.timer);
    }
    this.nudge = { id: viewId, delta, timer: setTimeout(() => this.flushNudge(), NUDGE_WAIT_MS) };
    const moved = this.moved(viewId, delta, false);
    if (moved) {
      this.preview(moved.moves, []);
    }
  }

  /** Write what the arrow keys moved so far, as one move. */
  private flushNudge(): void {
    const nudge = this.nudge;
    if (!nudge) {
      return;
    }
    clearTimeout(nudge.timer);
    this.nudge = null;
    const moved = this.moved(nudge.id, nudge.delta, false);
    const own = moved?.moves.get(nudge.id);
    if (moved && own && (own.dx !== 0 || own.dy !== 0)) {
      this.events.onMove?.(nudge.id, ViewDrag.written(moved.at));
    } else {
      this.resetPreview();
    }
  }

  private padding(): DrawingPadding {
    return { left: PADDING, right: PADDING + this.clearRight, top: PADDING + this.clearTop, bottom: PADDING };
  }

  /** What the written page draws for an annotation, and what takes the pointer for it ({@link SheetPage.hits}). */
  private static readonly ANNOTATION_DRAWN = '[data-ref="sheet-page"] [data-source]';
  private static readonly ANNOTATION_HIT = '.sheet-annotation-hit[data-id]';

  /** The view under a region of the page; null for the paper, and for an annotation. */
  private static viewOf(region: DrawingRegion | null): string | null {
    return region?.kind === 'view' ? region.key : null;
  }

  /** The row under a region of the page — a view's, an annotation's, or a section's or a detail's by what its parent shows of it; null for the paper. */
  private static rowOf(region: DrawingRegion | null): string | null {
    if (!region) {
      return null;
    }
    const { kind } = region;
    // Every handle of the page's names the row it is of (`SheetPage.handles`).
    return kind === 'view' || kind === 'annotation' || /^(cut-|detail-|crop-|break:)/.test(kind) ? region.key : null;
  }

  /** Each annotation of the sheet shown that measures a view, by its row's id: that view's. */
  private annotationViews(): Map<string, string> {
    const views = new Map<string, string>();
    for (const row of this.sheet?.rows ?? []) {
      const view = AnnotationRows.viewOf(row);
      if (view !== null) {
        views.set(row.id, view);
      }
    }
    return views;
  }

  private hover(rowId: string | null): void {
    // A tool that picks curves lights curves: no row is pointed at meanwhile.
    if (this.tool?.kind === 'pick') {
      rowId = null;
    }
    if (rowId === this.hovered) {
      return;
    }
    this.hovered = rowId;
    this.mark();
    this.events.onHover?.(rowId);
  }

  private say(message: string): void {
    this.notice.textContent = message;
    this.notice.classList.toggle('hidden', message === '');
  }

  /**
   * Mark the hovered and the selected row on what is drawn: a view's frame
   * and its group of the written page (`g[data-view]`), an annotation's
   * shapes there (`data-source`), which styles.css tints. Attributes on the
   * few elements that change: nothing is drawn again.
   */
  private mark(): void {
    const svg = this.drawing.svg;
    for (const el of svg.querySelectorAll('[data-hover], [data-selected]')) {
      el.removeAttribute('data-hover');
      el.removeAttribute('data-selected');
    }
    const set = (rowId: string | null, attribute: string) => {
      if (rowId === null) {
        return;
      }
      for (const el of svg.querySelectorAll(`.sheet-view-frame[data-id], g[data-view], ${SheetPane.ANNOTATION_DRAWN}, .sheet-annotation-ghost[data-id], [data-ref="sheet-handles"] [data-id]`)) {
        if ((el.getAttribute('data-id') ?? el.getAttribute('data-view') ?? el.getAttribute('data-source')) === rowId) {
          el.setAttribute(attribute, '');
        }
      }
    };
    set(this.hovered, 'data-hover');
    set(this.highlighted, 'data-hover');
    set(this.selected, 'data-selected');
  }
}
