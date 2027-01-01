import { Scene, type SceneOptions } from "./scene.js";
import type { SceneObject, SourceLocation } from "../common/scene-object.js";
import { BreakpointHit } from "../common/breakpoint-hit.js";
import { PartDefinition } from "../features/part-definition.js";
import { Part } from "../features/part.js";
import { DEFAULT_CONFIGURATION } from "../param-registry.js";
import { getUnitRegistry, withUnit } from "../units/registry.js";
import type { Sheet, SheetDrawing, SheetEntity, SheetFormat, SheetSize, SheetView } from "../io/drawing/index.js";
import { SheetObject } from "../features/drawing/sheet.js";
import type { SheetOrientation, SheetProjection, SheetStandard } from "../features/drawing/sheet.js";
import { DrawingViewObject } from "../features/drawing/view.js";
import type { ViewProperties } from "../features/drawing/view.js";
import { SectionViewObject } from "../features/drawing/section-view.js";
import type { SectionViewProperties } from "../features/drawing/section-view.js";
import { DetailViewObject } from "../features/drawing/detail-view.js";
import type { DetailViewProperties } from "../features/drawing/detail-view.js";
import { AuxiliaryViewObject } from "../features/drawing/auxiliary-view.js";
import type { AuxiliaryViewProperties } from "../features/drawing/auxiliary-view.js";
import type { ViewBreakProperties, ViewCropProperties } from "../features/drawing/view.js";
import { ViewLabels } from "../features/drawing/view-labels.js";
import type { ViewLetters } from "../features/drawing/view-labels.js";
import { AnnotationObject } from "../features/drawing/annotation.js";
import { DimensionBase } from "../features/drawing/dimension-base.js";
import type { DimensionProperties } from "../features/drawing/dimension-base.js";
import { CenterlineObject } from "../features/drawing/centerline.js";
import type { CenterlineProperties } from "../features/drawing/centerline.js";
import { NoteObject } from "../features/drawing/note.js";
import type { NoteProperties } from "../features/drawing/note.js";
import { SheetFurniture } from "../features/drawing/sheet-furniture.js";
import { SheetPlacement } from "../features/drawing/sheet-placement.js";
import { TitleBlockMass, type MassMaterial } from "../features/drawing/title-block-mass.js";

/** A sheet as its row describes it, beside the paper the `Sheet` itself carries. */
export type DrawingSheetInfo = {
  /** The named format, or null for a size given in millimetres. */
  format: SheetFormat | null;
  size: SheetSize;
  orientation: SheetOrientation;
  standard: SheetStandard;
  /** What the standard makes of the layout of projected views: `'iso'` first angle, `'asme'` third. */
  projection: SheetProjection;
};

/**
 * One row of a drawing: a sheet, a view on it — a `view()`, a projected
 * view, a section, a detail or an auxiliary view of another view — or an annotation — a
 * dimension of a view (linear, diameter, radius or angle: `dimension.kind`
 * says which), a centerline, a center mark, a note.
 * `id` is the row's id in the render's `result` (its
 * `SceneObjectRender.id`), for a view also the `id` of its `SheetView` and
 * the `source` of the centerlines it draws by itself, and for an annotation
 * the `source` of every sheet entity it draws — the one key between the
 * timeline, the code (`sourceLocation`) and what is drawn on the page.
 */
export type DrawingRow = {
  id: string;
  kind: 'sheet' | 'view' | 'projected-view' | 'section-view' | 'detail-view' | 'auxiliary-view' | 'dimension' | 'centerline' | 'center-mark' | 'note';
  /** The name the timeline lists the row under: its `.name()`, else "Sheet 1", "View 2", "Dimension 3", "Diameter 1", "Note 2". */
  name: string;
  /** The sheet's row for a view or an annotation; null for a sheet. */
  parentId: string | null;
  /** The row's sheet, as its place in `DrawingRender.drawing.sheets`. */
  sheet: number;
  /**
   * A view's place in its sheet's `views`; null for a view that did not
   * build, which is not on the sheet. Absent on a sheet's row.
   */
  view?: number | null;
  /**
   * `'error'` when the row did not build; `message` then says why. A view
   * that reaches beyond its sheet is `'ok'`, with a warning. An annotation
   * whose references name nothing any more is an `'error'` with `dangling`
   * set in its properties.
   */
  status: 'ok' | 'error';
  message?: string;
  /** Notices of a row that built: surfaces left out, curves approximated, a view beyond the sheet's edge. */
  warnings: string[];
  sourceLocation?: SourceLocation;
  /** A view that built: whether this render projected it (`true`) or the view cache answered (`false`). */
  projected?: boolean;
  /** A sheet's row: its format, standard and projection. */
  info?: DrawingSheetInfo;
  /**
   * A view's row: its values as it is drawn, which of them its own
   * statement set, and the configurations its model has — what a
   * properties panel shows and writes back. On every view's row, built or
   * not.
   */
  properties?: ViewProperties;
  /**
   * A section view's row, beside its `properties`: the view it cuts, its
   * letter, the cutting line as the statement gives it (each point two
   * numbers or a reference) and as it is drawn — in the parent's plane and
   * on the paper —, the direction it is seen in, whether it is flipped,
   * and its hatch. On every section's row, built or not.
   */
  section?: SectionViewProperties;
  /**
   * A detail view's row, beside its `properties`: the view it enlarges a
   * part of, its letter, and the circle as the statement gives it and as
   * it came out — in the parent's plane, on the parent and round the
   * detail. On every detail's row, built or not.
   */
  detail?: DetailViewProperties;
  /**
   * An auxiliary view's row, beside its `properties`: the view it is
   * folded from, the edge it is folded about as the statement gives it and
   * as it came out — in the parent's plane and on the paper —, the
   * direction it is seen in and whether it is flipped. On every auxiliary
   * view's row, built or not.
   */
  auxiliary?: AuxiliaryViewProperties;
  /**
   * A cropped view's row: the circle or the rectangle it is cut to, in the
   * view's plane and — once it built — on the paper, and whether the
   * boundary is drawn. Absent on a view that is not cropped.
   */
  crop?: ViewCropProperties;
  /**
   * A broken view's row: each break in the order written — its direction,
   * the strip left out in the view's plane, the blank it leaves and, once
   * the view built, where the two break lines are on the paper. Absent on a
   * view with no break. Such a view's `SheetView` carries the same strips
   * as `breaks`, and `Sheets.toPaper` / `Sheets.toDrawing` map through them.
   */
  breaks?: ViewBreakProperties[];
  /**
   * A dimension's row: what kind it is, the view it measures, its
   * orientation and label placement with the frame that is read in, its
   * value and the text the sheet states, how that is stated (precision,
   * prefix, suffix) — and whether it is dangling. On every dimension's row,
   * built or not.
   */
  dimension?: DimensionProperties;
  /** A centerline's or a center mark's row: the view it is drawn on, and whether it is dangling. */
  centerline?: CenterlineProperties;
  /** A note's row: its text, where it is, whether it has a leader and into which view, and whether it is dangling. */
  note?: NoteProperties;
  /**
   * A dangling annotation's row: what it drew the last time it built in
   * this session, in paper millimetres, moved along with its view — where
   * it was, for a page to show until the reference is written again. Not
   * part of the sheet: no export draws it. Absent when the annotation never
   * built in this session.
   */
  ghost?: SheetEntity[];
};

/**
 * What a render of a `*.drawing.js` file made, beside the rows every scene
 * renders: the display list, and the rows that made it.
 *
 * `drawing` is plain data (`SheetDrawing`): it crosses a WebSocket or a
 * worker's MessagePort as it is, and `SvgWriter.writeSheet` writes any of
 * its sheets. A view's curves are shared with the view cache and with other
 * renders: read them, send them, do not change them.
 */
export type DrawingRender = {
  /** The drawing's name — `drawing('Bracket', …)`; null when the file ran none. */
  name: string | null;
  drawing: SheetDrawing;
  /** Each sheet's row, then the rows of its views and dimensions, in the order they are written. */
  rows: DrawingRow[];
  /** How many annotations are dangling: their references name nothing to measure or point at any more. */
  dangling: number;
  /** What the render's views cost: how many were projected, and how many the view cache answered. */
  cache: { projections: number; hits: number };
  /**
   * Notices about the drawing as a whole, which no row carries: the font
   * its text is set in is not on this machine. Empty when there is none.
   */
  warnings: string[];
};

/** What `DrawingScene.getDrawing` is told by whoever knows more than the scene. */
export type DrawingRenderOptions = {
  /**
   * The material a part's `.material(id)` names: the name a title block
   * states for it, and the density its mass is worked out with
   * (`TitleBlockMass`) — the host's materials table, then the built-in
   * list. Without it, or for an id it does not know, the cell states the
   * id itself and the mass stays empty.
   */
  material?: (id: string) => ({ name: string } & MassMaterial) | undefined;
};

/** Structural view of a `Drawing` definition — the scene never imports the class, which imports this file. */
type TrackedDrawing = { readonly drawingName: string; wasRun(): boolean };

/**
 * The scene of a `*.drawing.js` file: the parts its views draw, built here
 * as an assembly's are (one template per variant, top-level), then its
 * sheets, each the container of its views.
 *
 * Every template comes before the first sheet in build order, whichever
 * view asked for it first: a view is built after the part it draws, and a
 * compare pairs the templates with the render before without a sheet or a
 * view in between ({@link topLevelAnchor}).
 */
export class DrawingScene extends Scene implements ViewLetters {
  private drawingName: string | null = null;
  private bodyRunning = false;
  private readonly sheets: SheetObject[] = [];
  private readonly views: DrawingViewObject[] = [];
  private readonly annotations: AnnotationObject[] = [];
  /** How many annotations of each reading this render has had so far: the place of the next among those that read alike. */
  private readonly alike = new Map<string, number>();
  private readonly definitions: TrackedDrawing[] = [];
  /** How many `runTopLevel` calls are running, one inside another. */
  private templateDepth = 0;

  constructor(options: SceneOptions = {}) {
    super(options);
  }

  /** Note a `drawing()` definition created while this scene was current — see {@link getDanglingDrawingNames}. */
  trackDefinition(definition: TrackedDrawing): void {
    this.definitions.push(definition);
  }

  /**
   * The drawings the file declared and nothing ran: a bare
   * `drawing('name', () => { … })` no export holds renders an empty sheet
   * list, and a host says so instead.
   */
  getDanglingDrawingNames(): string[] {
    return this.definitions.filter(definition => !definition.wasRun()).map(definition => definition.drawingName);
  }

  /** The name of the drawing the scene ran, or null. */
  getDrawingName(): string | null {
    return this.drawingName;
  }

  /** `Drawing.run` is about to run its body. A file holds one drawing: a second is refused. */
  beginDrawing(name: string): void {
    if (this.drawingName !== null) {
      throw new Error(
        `drawing('${name}'): a *.drawing.js file holds one drawing, and this one already renders '${this.drawingName}' — `
        + "add a sheet() to it, or put the second drawing in a file of its own.",
      );
    }
    this.drawingName = name;
    this.bodyRunning = true;
  }

  /** The drawing's body returned or threw: the sheet still open ends with it. */
  endDrawing(): void {
    this.closeSheet();
    this.bodyRunning = false;
  }

  /** Whether a `drawing()` body is running: the only place `sheet()`, `view()` and `projectedView()` are written. */
  isBodyRunning(): boolean {
    return this.bodyRunning;
  }

  /** The sheet the statements being run belong to: the last `sheet()` of the body, or null before the first. */
  getCurrentSheet(): SheetObject | null {
    const active = this.getActiveContainer();
    return active instanceof SheetObject ? active : null;
  }

  /** A `sheet()` statement: the sheet before it ends, and this one takes the statements that follow. */
  addSheet(sheet: SheetObject): void {
    this.closeSheet();
    this.startProgressiveContainer(sheet);
    this.sheets.push(sheet);
  }

  /** A `view()`, `projectedView()`, `sectionView()`, `detailView()` or `auxiliaryView()` statement: a row under the current sheet. */
  addView(view: DrawingViewObject): void {
    this.addSceneObject(view);
    this.views.push(view);
  }

  /**
   * The letter a section or a detail view is named with: its own
   * `.label()`, else the next one of the drawing's sequence — sections and
   * details together, in the order written, over all its sheets — that no
   * view states itself (`ViewLabels.assign`).
   */
  letterOf(view: DrawingViewObject): string {
    const lettered = this.views.filter((candidate): candidate is SectionViewObject | DetailViewObject =>
      candidate instanceof SectionViewObject || candidate instanceof DetailViewObject);
    const letters = ViewLabels.assign(lettered.map((candidate) => candidate.getOwnLabel()));
    return letters[lettered.indexOf(view as SectionViewObject)] ?? '';
  }

  /**
   * A `dimension()`, `diameter()`, `radius()`, `angle()`, `centerline()`,
   * `centerMark()` or `note()` statement: a row under the current sheet,
   * after the view it is written about. It is given the key its drawing is
   * remembered under from one render to the next (`AnnotationGhosts`): the
   * drawing's file, its sheet, what the statement reads, and its place
   * among the statements that read the same.
   */
  addAnnotation(annotation: AnnotationObject): void {
    this.addSceneObject(annotation);
    this.annotations.push(annotation);
    const reading = `${annotation.getSourceLocation()?.filePath ?? ''}\n${this.sheets.indexOf(annotation.getSheet())}\n${annotation.signature()}`;
    const place = this.alike.get(reading) ?? 0;
    this.alike.set(reading, place + 1);
    annotation.setGhostKey(`${reading}\n${place}`);
  }

  private closeSheet(): void {
    if (this.getCurrentSheet()) {
      this.endProgressiveContainer();
    }
  }

  /**
   * Build the part each `view()` draws, now that the drawing's body has run
   * and every view knows its configuration: the variant `insert()` would
   * build (`PartDefinition.materializeVariant`), one template per variant
   * however many views draw it. A part is built in its own file's unit and
   * drawn in it — nothing is rescaled; a view's scale is a ratio of true
   * lengths whatever that unit is.
   *
   * A model that is no part definition, an assembly, and a configuration
   * the part does not declare are the view's build error; the others still
   * render.
   */
  resolveModels(): void {
    for (const view of this.views) {
      const request = view.getModelRequest();
      if (!request || view.getRefusal() !== null) {
        continue;
      }
      const { model } = request;
      const configuration = request.configuration === DEFAULT_CONFIGURATION ? undefined : request.configuration;
      if (DrawingScene.typeOf(model) === 'assembly') {
        view.refuse("view(): an assembly cannot be drawn yet — a view takes a part(...) definition.");
        continue;
      }
      if (!(model instanceof PartDefinition)) {
        view.refuse(
          "view(): the first argument is the part to draw — a part(...) definition, e.g. view(bracket, 'front') — got "
          + `${DrawingScene.describe(model)}.`,
        );
        continue;
      }
      try {
        const unit = getUnitRegistry().resolve(model.getSourceLocation()?.filePath);
        const part = withUnit(unit, () => model.materializeVariant(this, undefined, configuration));
        if (configuration !== undefined && !(part.configurations ?? []).includes(configuration)) {
          view.refuse(`view(): '${part.partName}' has no configuration '${configuration}' — it declares no configurations().`);
          continue;
        }
        view.bindPart(part);
      } catch (error) {
        if (error instanceof BreakpointHit) {
          throw error;
        }
        view.refuse(`view(): ${(error as Error)?.message ?? String(error)}`);
      }
    }
  }

  private static typeOf(value: unknown): string | null {
    try {
      const getType = (value as { getType?: unknown } | null)?.getType;
      return typeof getType === 'function' ? String(getType.call(value)) : null;
    } catch {
      return null;
    }
  }

  private static describe(value: unknown): string {
    if (value instanceof Part) {
      return "a built part";
    }
    if (value instanceof DrawingViewObject) {
      return "a view (use projectedView(parent, side), sectionView(parent), detailView(parent) or auxiliaryView(parent, edge) for a view of a view)";
    }
    return value === null ? "null" : Array.isArray(value) ? "an array" : `${/^[aeiou]/.test(typeof value) ? 'an' : 'a'} ${typeof value}`;
  }

  override runTopLevel<T>(fn: () => T): T {
    this.templateDepth++;
    try {
      return super.runTopLevel(fn);
    } finally {
      this.templateDepth--;
    }
  }

  /**
   * A template lands before the first sheet. Only the outermost of nested
   * builds is moved there — a part another part reads mid-body stays before
   * its reader, as in every scene, and goes along with it.
   */
  protected override topLevelAnchor(container: SceneObject | null): SceneObject | null {
    return this.templateDepth === 1 ? (this.sheets[0] ?? container) : container;
  }

  getSheetObjects(): readonly SheetObject[] {
    return this.sheets;
  }

  getViewObjects(): readonly DrawingViewObject[] {
    return this.views;
  }

  /** The drawing's dimensions of every kind, in the order written. */
  getDimensionObjects(): readonly DimensionBase[] {
    return this.annotations.filter((annotation): annotation is DimensionBase => annotation instanceof DimensionBase);
  }

  /** Everything written about the drawing's views — dimensions, centerlines, center marks, notes — in the order written. */
  getAnnotationObjects(): readonly AnnotationObject[] {
    return this.annotations;
  }

  /**
   * The drawing as the last render left it: its sheets with the views and
   * the annotations that built, and every row with its status. Read after the scene rendered
   * (`SceneManager.getDrawingData`); before that no view is placed, and
   * every sheet is empty. Each sheet comes with its style, border and title
   * block (`SheetFurniture`).
   */
  getDrawing(options: DrawingRenderOptions = {}): DrawingRender {
    const rows: DrawingRow[] = [];
    const sheets: Sheet[] = [];
    let projections = 0;
    let hits = 0;
    let dangling = 0;

    this.sheets.forEach((sheetObject, index) => {
      // Every statement of the sheet has built: what nobody placed is now placed against all of them.
      SheetPlacement.settle(sheetObject);
      const sheet: Sheet = { name: this.rowName(sheetObject, `Sheet ${index + 1}`), size: sheetObject.getSize(), views: [] };
      rows.push({
        ...this.rowBase(sheetObject, 'sheet', sheet.name!, index),
        info: {
          format: sheetObject.getFormat(),
          size: sheetObject.getSize(),
          orientation: sheetObject.getOrientation(),
          standard: sheetObject.getStandard(),
          projection: sheetObject.getProjection(),
        },
      });

      const parts = new Map<Part, { name: string; material: string | null; mass?: string }>();
      const drawn: AnnotationObject[] = [];
      const shown: DrawingViewObject[] = [];
      // The sheet's statements in the order they are written: its views and what is written about them.
      for (const statement of sheetObject.getChildren()) {
        if (statement instanceof AnnotationObject) {
          const kind = statement instanceof DimensionBase ? 'dimension' : statement instanceof NoteObject ? 'note' : statement.getType() as 'centerline' | 'center-mark';
          const row: DrawingRow = this.rowBase(statement, kind, this.rowName(statement, statement.getDisplayType()), index);
          if (statement instanceof DimensionBase) {
            row.dimension = statement.getProperties();
          } else if (statement instanceof NoteObject) {
            row.note = statement.getProperties();
          } else if (statement instanceof CenterlineObject) {
            row.centerline = statement.getProperties();
          }
          if (statement.isDangling()) {
            dangling++;
            const ghost = statement.getGhost();
            if (ghost) {
              row.ghost = ghost;
            }
          }
          rows.push(row);
          drawn.push(statement);
          continue;
        }
        if (!(statement instanceof DrawingViewObject)) {
          continue;
        }
        const view = statement;
        const part = view.getRootView().getPart();
        if (part && !parts.has(part)) {
          const material = part.getMaterial();
          const known = material === null ? undefined : options.material?.(material);
          const mass = known ? TitleBlockMass.of(part, known) : undefined;
          parts.set(part, {
            name: part.partName,
            material: material === null ? null : known?.name ?? material,
            ...(mass !== undefined ? { mass } : {}),
          });
        }
        const kind = view.getType() as 'view' | 'projected-view' | 'section-view' | 'detail-view' | 'auxiliary-view';
        const crop = view.getCropProperties();
        const breaks = view.getBreakProperties();
        const row: DrawingRow = {
          ...this.rowBase(view, kind, this.rowName(view, view.getDisplayType()), index),
          view: null,
          properties: view.getProperties(),
          ...(view instanceof SectionViewObject ? { section: view.getSectionProperties() } : {}),
          ...(view instanceof DetailViewObject ? { detail: view.getDetailProperties() } : {}),
          ...(view instanceof AuxiliaryViewObject ? { auxiliary: view.getAuxiliaryProperties() } : {}),
          ...(crop ? { crop } : {}),
          ...(breaks.length > 0 ? { breaks } : {}),
        };
        const placed = row.status === 'ok' ? view.getPlaced() : null;
        if (placed) {
          row.view = sheet.views.length;
          row.projected = placed.projected;
          placed.projected ? projections++ : hits++;
          const sheetView: SheetView = {
            id: view.id,
            view: placed.frame,
            drawing: placed.drawing,
            at: { ...placed.at },
            scale: { ...placed.scale },
            tangentEdges: placed.tangentEdges,
            ...(placed.breaks ? { breaks: placed.breaks.map((gone) => ({ ...gone })) } : {}),
          };
          sheet.views.push(sheetView);
          shown.push(view);
        }
        rows.push(row);
      }

      SheetFurniture.attach(sheet, {
        drawing: this.drawingName,
        index,
        count: this.sheets.length,
        format: sheetObject.getFormat(),
        orientation: sheetObject.getOrientation(),
        standard: sheetObject.getStandard(),
        projection: sheetObject.getProjection(),
        style: sheetObject.getStyle(),
        parts: [...parts.values()],
      });
      // After the border and the title block, so a page draws them over both: each view's hatch, cutting line, circles and
      // labels, its own centerlines, then what is written about the views.
      for (const view of shown) {
        sheet.entities!.push(...view.getFurniture());
      }
      for (const view of shown) {
        sheet.entities!.push(...view.getCenterlines());
      }
      for (const annotation of drawn) {
        if (annotation.getError() === null) {
          sheet.entities!.push(...annotation.getEntities());
        }
      }
      sheets.push(sheet);
    });

    // One notice for the drawing, whichever of its sheets has text.
    const notices = new Set<string>();
    for (const sheetObject of this.sheets) {
      const notice = SheetFurniture.notice(sheetObject.getStandard());
      if (notice !== null) {
        notices.add(notice);
      }
    }
    return { name: this.drawingName, drawing: { sheets }, rows, dangling, cache: { projections, hits }, warnings: [...notices] };
  }

  /** The name the render listed the row under, else what it would be listed under before any render. */
  private rowName(object: SceneObject, fallback: string): string {
    return this.getRenderedObject(object)?.name ?? (object.hasCustomName() ? object.getName() : fallback);
  }

  private rowBase(object: SceneObject, kind: DrawingRow['kind'], name: string, sheet: number): DrawingRow {
    const error = object.getError();
    const location = object.getSourceLocation();
    return {
      id: object.id,
      kind,
      name,
      parentId: object.parentId,
      sheet,
      status: error ? 'error' : 'ok',
      ...(error ? { message: error } : {}),
      warnings: [...object.getWarnings()],
      ...(location ? { sourceLocation: location } : {}),
    };
  }
}
