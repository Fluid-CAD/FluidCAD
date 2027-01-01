import type { TopoDS_Shape } from "ocjs-fluidcad";
import type { ViewShape } from "../../oc/projection/hidden-line.js";
import { ViewProjection } from "../../oc/projection/view-projection.js";
import type { ViewBody, ViewEdges, ViewOrigin, ViewStats } from "../../oc/projection/view-projection.js";
import { EdgeToCurve2D } from "../../oc/projection/edge-to-curve2d.js";
import { Plane, isStandardPlane, toPlane } from "../../math/plane.js";
import type { StandardPlane } from "../../math/plane.js";
import type { LengthUnit } from "../../units/units.js";
import { withUnit } from "../../units/registry.js";
import type { Drawing2D, DrawingEntity, DrawingLayer } from "./drawing.js";
import { Curves, DRAWING_TOLERANCE_MM, VIEW_CLASS_LAYERS, VIEW_CLASS_STYLES } from "./drawing.js";
import { DrawingCleanup } from "./cleanup.js";
import { DrawingViews } from "./views.js";
import type { DrawingView } from "./views.js";

export type { Curve2D, Drawing2D, DrawingBounds, DrawingEntity, DrawingLayer, DrawingRegion, DrawingSource, LayerStyle, LineType, Vec2, WrittenLayer } from "./drawing.js";
export { Curves, DRAWING_LAYERS, DRAWING_TOLERANCE_MM, DrawingLayers, MODEL_VIEW_STYLES, VIEW_CLASS_LAYERS, VIEW_CLASS_STYLES } from "./drawing.js";
export { DrawingViews } from "./views.js";
export type { DrawingView, DrawingViewDirection, DrawingViewName, ViewVector } from "./views.js";
export { Aci } from "./aci.js";
export { FlatLayers, FlatLayerError } from "./flat-layers.js";
export type { FlatLayerOverride, FlatLayerOverrides, FlatLayerRow, FlatLineKind, FlatLineType, LayerOverrides, LayerRow, LayerTable } from "./flat-layers.js";
export { DrawingCleanup } from "./cleanup.js";
export type { DrawingChain, DrawingChainItem } from "./cleanup.js";
export { DxfWriter } from "./dxf-writer.js";
export type { DxfSheetOptions } from "./dxf-writer.js";
export { DxfReader } from "./dxf-reader.js";
export { SvgReader } from "./svg-reader.js";
export type { SvgReadOptions } from "./svg-reader.js";
export { ImportedDrawings } from "./import.js";
export type { ImportedConstructionLine, ImportedDrawing, ImportedEntity, ImportedLayer, ImportedPoint, ImportedUnit } from "./import.js";
export { ImportedTexts } from "./imported-text.js";
export type { FontMeasure, FontMeasureRequest, ImportedText, ResolvedText, TextFont, TextIssue, TextRefusal } from "./imported-text.js";
export { ConstructionLines } from "./construction-lines.js";
export type { CutLine, EndlessLine } from "./construction-lines.js";
export { SketchImport } from "./sketch-import.js";
export type { SketchImportExtras, SketchImportOptions, SketchImportPlan, SketchJoin, SketchJoinEnd, SketchDrawnPrimitive, SketchPin, SketchPinPoint, SketchPrimitive, SketchTextPrimitive } from "./sketch-import.js";
export { Affine } from "./affine.js";
export type { Affine2 } from "./affine.js";
export { SvgWriter, SVG_DEFAULT_MARGIN_MM, SVG_DEFAULT_STROKE_WIDTH_MM } from "./svg-writer.js";
export type { SvgSheetOptions, SvgWriterOptions } from "./svg-writer.js";
import type { DxfSheetOptions } from "./dxf-writer.js";
import type { SvgSheetOptions } from "./svg-writer.js";
export { BORDER_SOURCE, BREAK_LAYER, CENTERLINE_LAYER, DIMENSION_LAYER, HATCH_LAYER, NOTE_LAYER, SECTION_LAYER, Sheets, TITLE_BLOCK_SOURCE } from "./sheet.js";
export type { HatchPattern, Sheet, SheetCurve, SheetDrawing, SheetEntity, SheetFill, SheetFont, SheetFormat, SheetHatch, SheetSize, SheetText, SheetView, Vec3, ViewBreak, ViewFrame, ViewScale } from "./sheet.js";
export { Hatches } from "./hatch.js";
export { DrawingClip } from "./clip.js";
export type { ClipCircle, ClipRect, ClipShape } from "./clip.js";
export { SHEET_FONT, SheetStyles } from "./sheet-style.js";
export type { SectionStyle } from "./sheet-style.js";
export type { DimensionStyle, DrawingStandard, ProjectionAngle, SheetLine, SheetLineType, SheetMargins, SheetStyle, SheetStyleOverrides, TangentEdgeMode, WidthClass } from "./sheet-style.js";
export { SheetTexts } from "./sheet-text.js";
export type { FittedText, TextExtent, TextPathCommand } from "./sheet-text.js";
export { BORDER_LAYER, SheetFrames, TITLE_BLOCK_LAYER } from "./sheet-frame.js";
export type { TitleBlockCell, TitleBlockField, TitleBlockFields } from "./sheet-frame.js";
export type { ViewShape } from "../../oc/projection/hidden-line.js";
export type { ViewBody, ViewStats } from "../../oc/projection/view-projection.js";
export type { SourceTally } from "../../oc/projection/piece-sources.js";

/**
 * How one sheet of a technical drawing is written: as an SVG page (the
 * default, `SvgWriter.writeSheet`) or as a DXF (`DxfWriter.writeSheet`),
 * with that writer's options.
 */
export type SheetWriteOptions = ({ format?: 'svg' } & SvgSheetOptions) | ({ format: 'dxf' } & DxfSheetOptions);

/** The 2D formats: a view of the model drawn on a plane. */
export type DrawingFormat = 'dxf' | 'svg';

/** What a drawing shows, whatever file it is written to. */
export interface DrawingViewOptions {
  /**
   * The plane the model is drawn on, seen from the side its normal points
   * to: `'top'` / `'xy'` looks down the Z axis, `'front'` / `'xz'` from −Y.
   */
  plane: StandardPlane;
  /** Draw the edges behind the model too, on their own dashed layer. Off by default. */
  hiddenLines?: boolean;
  /**
   * Draw the smooth joins between faces — a fillet's borders, a flat side
   * running into a round one — on their own layer. Off by default. Smooth is
   * read from the geometry, so it holds whatever feature built the faces.
   */
  tangentEdges?: boolean;
}

/** The options of a drawing export (`FileExport.exportShapes` with a 2D format). */
export interface DrawingExportOptions extends DrawingViewOptions {
  format: DrawingFormat;
  /** The unit the shapes' numbers are in; the drawing keeps them and declares it. Defaults as for STEP. */
  unit?: LengthUnit;
  /**
   * SVG only: how the drawing is put on the page, in millimetres on paper —
   * the stroke visible edges are drawn with (0.25 by default) and the blank
   * margin around the drawing (5 by default).
   */
  svg?: { strokeWidth?: number; margin?: number };
}

/** What a model view for a technical drawing shows and carries ({@link DrawingExport.fromView}). */
export interface ModelViewOptions {
  /** Where the model is seen from: a standard plane's name, `'iso'`, a direction with its upright, or a plane. */
  view: DrawingView;
  /** The unit the shapes' numbers are in; the drawing keeps them. */
  unit: LengthUnit;
  /** Draw the edges behind the model too. Off by default. */
  hiddenLines?: boolean;
  /** Draw the smooth joins between faces. Off by default. */
  tangentEdges?: boolean;
  /**
   * Give every entity its `sources`: the edge or face of the body it comes
   * from (`DrawingSource`). The curves are the ones the view has without
   * them. Off by default.
   */
  sources?: boolean;
  /**
   * Keep the classes of line apart: the entities are on the layers of
   * {@link VIEW_CLASS_LAYERS} — `sharp` and `outline` in place of
   * `visible`, `hidden-sharp` and `hidden-outline` in place of `hidden`,
   * and, with `hiddenLines` and `tangentEdges` both on, `hidden-tangent`
   * for the smooth joins behind the model, which a plane export drops. The
   * drawing names its layers' order and styles, so a writer puts them on
   * the layers a plane export writes. Off by default.
   */
  lineClasses?: boolean;
}

/**
 * Shapes → the drawing of their view on a plane: hidden-line removal, exact
 * projection of what is left, then the cleanup that makes it one clean curve
 * per edge. The writers (`DxfWriter`, `SvgWriter`) take it from here.
 */
export class DrawingExport {
  /**
   * The view of `shapes` on a standard plane. All shapes are drawn together,
   * so they hide each other as they would on screen. Model coordinates are
   * kept: nothing is recentred, a point at model (12, 7, z) is at (12, 7) in
   * a top view.
   *
   * A shape may come with the render seams its wrapper recorded
   * (`{ shape, renderSeams }`): the drawing leaves out every edge the viewer
   * does — those, and the kernel's own seams.
   */
  static fromShapes(shapes: readonly (TopoDS_Shape | ViewShape)[], options: DrawingViewOptions & { unit: LengthUnit }): Drawing2D {
    if (!isStandardPlane(options.plane)) {
      throw new Error(`Unknown drawing plane ${JSON.stringify(options.plane)}`);
    }
    const drawing = DrawingExport.onPlane(shapes, toPlane(options.plane), options);
    drawing.plane = options.plane;
    return drawing;
  }

  /** {@link fromShapes} for any plane — a face's, a `plane()` feature's. */
  static onPlane(
    shapes: readonly (TopoDS_Shape | ViewShape)[],
    plane: Plane,
    options: { unit: LengthUnit; hiddenLines?: boolean; tangentEdges?: boolean },
  ): Drawing2D {
    return DrawingExport.drawn(plane, options, () => ViewProjection.project(
      shapes.map((shape) => ('shape' in shape ? shape : { shape })), plane,
      { hidden: options.hiddenLines === true, tangent: options.tangentEdges === true },
    ));
  }

  /**
   * The view of `bodies` a technical drawing is made of: seen from any
   * direction, and on request with the classes of line apart and with each
   * curve's sources. A body is a shape where it stands, or one in its own
   * frame with the pose that places it (`ViewBody`); a source's `body` is
   * its place in `bodies`, and its edge or face index the one a pick
   * carries, so the caller that knows which scene shape it handed in at
   * that place has the `PickRef`.
   *
   * The 2D frame is the view plane's (`DrawingViews.plane`): X to the
   * right, Y up, the model's origin at (0, 0), model lengths kept. With
   * neither `sources` nor `lineClasses` and a standard plane this is the
   * drawing {@link fromBodies} makes.
   */
  static fromView(
    bodies: readonly (TopoDS_Shape | ViewBody)[],
    options: ModelViewOptions,
    onStats?: (stats: ViewStats) => void,
  ): Drawing2D {
    const plane = DrawingViews.plane(options.view);
    const hidden = options.hiddenLines === true;
    const tangent = options.tangentEdges === true;
    const classes = options.lineClasses === true;
    const drawing = DrawingExport.drawn(plane, options, () => {
      const edges = ViewProjection.project(bodies.map((body) => ('shape' in body ? body : { shape: body })), plane, {
        hidden,
        tangent,
        hiddenTangent: classes && hidden && tangent,
        sources: options.sources === true,
      });
      onStats?.(edges.stats);
      return edges;
    }, { classes, order: classes ? VIEW_CLASS_LAYERS : undefined });
    if (classes) {
      drawing.layerOrder = [...VIEW_CLASS_LAYERS];
      drawing.styles = { ...VIEW_CLASS_STYLES };
    }
    if (isStandardPlane(options.view)) {
      drawing.plane = options.view;
    }
    return drawing;
  }

  /**
   * The view of an assembly's bodies on a standard plane: each body a shape
   * in its own frame with the pose that places it. The drawing is the one
   * {@link fromShapes} would make of the placed shapes; it is computed body
   * by body (`ViewProjection`), which is what keeps an assembly's view
   * to seconds.
   */
  static fromBodies(
    bodies: readonly ViewBody[],
    options: DrawingViewOptions & { unit: LengthUnit },
    onStats?: (stats: ViewStats) => void,
  ): Drawing2D {
    if (!isStandardPlane(options.plane)) {
      throw new Error(`Unknown drawing plane ${JSON.stringify(options.plane)}`);
    }
    const plane = toPlane(options.plane);
    const drawing = DrawingExport.drawn(plane, options, () => {
      const edges = ViewProjection.project(bodies, plane, {
        hidden: options.hiddenLines === true,
        tangent: options.tangentEdges === true,
      });
      onStats?.(edges.stats);
      return edges;
    });
    drawing.plane = options.plane;
    return drawing;
  }

  /**
   * The edges of a view → the drawing: exact projection of each, then the
   * cleanup. An entity takes its edge's source when the view has one, and
   * with `classes` the layer of its edge's class rather than the plane
   * export's.
   */
  private static drawn(
    plane: Plane,
    options: { unit: LengthUnit },
    project: () => ViewEdges,
    layering: { classes: boolean; order?: readonly DrawingLayer[] } = { classes: false },
  ): Drawing2D {
    const tolerance = Curves.tolerance(options.unit, DRAWING_TOLERANCE_MM);
    const raw: DrawingEntity[] = [];
    let approximated = 0;

    // The kernel helpers read their tolerances from the active unit.
    withUnit(options.unit, () => {
      const edges = project();
      try {
        const lists = ['visible', 'tangent', 'hidden', 'hiddenTangent'] as const;
        for (const list of lists) {
          for (const edge of edges[list]) {
            const projected = EdgeToCurve2D.convert(edge, plane, tolerance);
            if (!projected.curve) {
              continue;
            }
            const origin = edges.origins.get(edge);
            const layer = layering.classes && origin ? DrawingExport.classLayer(origin) : list === 'hiddenTangent' ? 'hidden-tangent' : list;
            raw.push(origin?.sources ? { layer, curve: projected.curve, sources: origin.sources } : { layer, curve: projected.curve });
            if (projected.approximated) {
              approximated++;
            }
          }
        }
      } finally {
        edges.dispose();
      }
    });

    const entities = layering.order ? DrawingCleanup.run(raw, tolerance, layering.order) : DrawingCleanup.run(raw, tolerance);
    const warnings: string[] = [];
    if (approximated > 0) {
      warnings.push(
        `${approximated} curve${approximated === 1 ? ' was' : 's were'} approximated by polylines: `
        + 'the kernel could not hand them over as splines.',
      );
    }
    return { unit: options.unit, entities, bounds: Curves.boundsOf(entities), warnings };
  }

  /** The layer of {@link VIEW_CLASS_LAYERS} an edge of a view is drawn on. */
  private static classLayer(origin: ViewOrigin): DrawingLayer {
    return origin.hidden ? `hidden-${origin.lineClass}` : origin.lineClass;
  }
}
