import { Scene, type SceneOptions } from "./scene.js";
import type { SceneObject, SourceLocation } from "../common/scene-object.js";
import { BreakpointHit } from "../common/breakpoint-hit.js";
import { PartDefinition } from "../features/part-definition.js";
import { Part } from "../features/part.js";
import { DEFAULT_CONFIGURATION } from "../param-registry.js";
import { getUnitRegistry, withUnit } from "../units/registry.js";
import type { Sheet, SheetDrawing, SheetFormat, SheetSize, SheetView } from "../io/drawing/index.js";
import { SheetObject } from "../features/drawing/sheet.js";
import type { SheetOrientation, SheetProjection, SheetStandard } from "../features/drawing/sheet.js";
import { DrawingViewObject } from "../features/drawing/view.js";
import type { ViewProperties } from "../features/drawing/view.js";
import { DimensionObject } from "../features/drawing/dimension.js";
import type { DimensionProperties } from "../features/drawing/dimension.js";
import { SheetFurniture } from "../features/drawing/sheet-furniture.js";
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
 * One row of a drawing: a sheet, a view on it, or a dimension of a view.
 * `id` is the row's id in the render's `result` (its
 * `SceneObjectRender.id`), for a view also the `id` of its `SheetView`, and
 * for a dimension the `source` of every sheet entity it draws — the one key
 * between the timeline, the code (`sourceLocation`) and what is drawn on
 * the page.
 */
export type DrawingRow = {
  id: string;
  kind: 'sheet' | 'view' | 'projected-view' | 'dimension';
  /** The name the timeline lists the row under: its `.name()`, else "Sheet 1", "View 2", "Dimension 3". */
  name: string;
  /** The sheet's row for a view or a dimension; null for a sheet. */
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
   * that reaches beyond its sheet is `'ok'`, with a warning. A dimension
   * whose references name nothing to measure is an `'error'` with
   * `dimension.dangling` set.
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
   * A dimension's row: the view it measures, its orientation and label
   * placement, its value and the text the sheet states — and whether it is
   * dangling. On every dimension's row, built or not.
   */
  dimension?: DimensionProperties;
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
  /** How many dimensions are dangling: their references name nothing to measure any more. */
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
export class DrawingScene extends Scene {
  private drawingName: string | null = null;
  private bodyRunning = false;
  private readonly sheets: SheetObject[] = [];
  private readonly views: DrawingViewObject[] = [];
  private readonly dimensions: DimensionObject[] = [];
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

  /** A `view()` or `projectedView()` statement: a row under the current sheet. */
  addView(view: DrawingViewObject): void {
    this.addSceneObject(view);
    this.views.push(view);
  }

  /** A `dimension()` statement: a row under the current sheet, after the view it measures. */
  addDimension(dimension: DimensionObject): void {
    this.addSceneObject(dimension);
    this.dimensions.push(dimension);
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
      return "a view (use projectedView(parent, side) for a view of a view)";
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

  getDimensionObjects(): readonly DimensionObject[] {
    return this.dimensions;
  }

  /**
   * The drawing as the last render left it: its sheets with the views and
   * the dimensions that built, and every row with its status. Read after the scene rendered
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
      const drawn: DimensionObject[] = [];
      // The sheet's statements in the order they are written: its views and its dimensions.
      for (const statement of sheetObject.getChildren()) {
        if (statement instanceof DimensionObject) {
          const properties = statement.getProperties();
          rows.push({ ...this.rowBase(statement, 'dimension', this.rowName(statement, statement.getDisplayType()), index), dimension: properties });
          if (properties.dangling) {
            dangling++;
          }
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
        const kind = view.getParentView() ? 'projected-view' : 'view';
        const row: DrawingRow = {
          ...this.rowBase(view, kind, this.rowName(view, view.getDisplayType()), index),
          view: null,
          properties: view.getProperties(),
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
          };
          sheet.views.push(sheetView);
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
        parts: [...parts.values()],
      });
      // After the border and the title block, so a page draws them over both.
      for (const dimension of drawn) {
        if (dimension.getError() === null) {
          sheet.entities!.push(...dimension.getEntities());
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
