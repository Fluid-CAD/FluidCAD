import type { LengthUnit } from "../../units/units.js";
import { MM_PER_UNIT } from "../../units/units.js";
import type { Curve2D, Drawing2D, DrawingBounds, DrawingLayer, LineType, Vec2, WrittenLayer } from "./drawing.js";
import { Curves, DrawingLayers } from "./drawing.js";
import { BSplineCurve2D } from "./bspline.js";
import type { Sheet, SheetText } from "./sheet.js";
import { Sheets } from "./sheet.js";
import { Hatches } from "./hatch.js";
import type { SheetLine, SheetLineType, SheetStyle } from "./sheet-style.js";
import { SheetStyles } from "./sheet-style.js";
import { SheetTexts } from "./sheet-text.js";
import type { TextPathCommand } from "./sheet-text.js";

/** `$INSUNITS`: the unit one drawing unit stands for. */
const INSUNITS: Record<LengthUnit, number> = { in: 1, ft: 2, mm: 4, cm: 5, m: 6 };

/** `$MEASUREMENT`: 0 imperial, 1 metric — which linetype and hatch files a reader pairs the drawing with. */
const MEASUREMENT: Record<LengthUnit, number> = { in: 0, ft: 0, mm: 1, cm: 1, m: 1 };

const CONTINUOUS = 'Continuous';

/**
 * The broken line types, by the names AutoCAD's `acadiso.lin` gives them,
 * with their patterns in millimetres (a dash positive, a gap negative): a
 * reader that knows the name draws its own, one that does not reads these.
 * In the order their table entries are written.
 */
const BROKEN_LINETYPES: readonly { type: Exclude<LineType, 'continuous'>; name: string; description: string; patternMm: number[] }[] = [
  { type: 'hidden', name: 'HIDDEN', description: 'Hidden __ __ __ __ __ __ __ __', patternMm: [6.35, -3.175] },
  { type: 'dashed', name: 'DASHED', description: 'Dashed __  __  __  __  __  __', patternMm: [12.7, -6.35] },
  { type: 'chain', name: 'CENTER', description: 'Center ____ _ ____ _ ____ _ ____', patternMm: [31.75, -6.35, 6.35, -6.35] },
];

/** The table name of a line type. */
function linetypeName(type: LineType): string {
  return type === 'continuous' ? CONTINUOUS : BROKEN_LINETYPES.find((entry) => entry.type === type)!.name;
}

/** Decimals a real is written with; trailing zeros are trimmed. */
const REAL_DECIMALS = 9;

const RAD_TO_DEG = 180 / Math.PI;

/**
 * How far the cubic written for a spline of higher degree may be from it,
 * in millimetres — the distance under which the drawing takes two points
 * for one (`DRAWING_TOLERANCE_MM`), so the cubic is the same curve by the
 * drawing's own measure.
 */
const SPLINE_FIT_TOLERANCE_MM = 1e-5;

/** A layer's lineweight left to the reader's default (group 370). */
const LINEWEIGHT_DEFAULT = -3;

/** The lineweights DXF has, in hundredths of a millimetre: group 370 takes one of these and no other. */
const LINEWEIGHTS: readonly number[] = [0, 5, 9, 13, 15, 18, 20, 25, 30, 35, 40, 50, 53, 60, 70, 80, 90, 100, 106, 120, 140, 158, 200, 211];

/** The table name a sheet's broken line types are written under: a narrow line's, a wide one's with {@link WIDE_SUFFIX} after it. */
const SHEET_LINETYPES: Record<Exclude<SheetLineType, 'continuous'>, { name: string; description: string }> = {
  hidden: { name: 'HIDDEN', description: 'Hidden __ __ __ __ __ __ __ __' },
  dashed: { name: 'DASHED', description: 'Dashed __ __ __ __ __ __ __ __' },
  chain: { name: 'CENTER', description: 'Center ____ _ ____ _ ____ _ ____' },
  phantom: { name: 'PHANTOM', description: 'Phantom _____ _ _ _____ _ _ _____' },
};
const WIDE_SUFFIX = '_WIDE';

/** The layer every text of a sheet is written on. */
const TEXT_LAYER = 'TEXT';

/**
 * The files the families a sheet is usually set in come as, regular, bold,
 * italic and both: what a `STYLE` names its font by. Any other family is
 * named by a file of its own name, which is often right (`ISOCPEUR.ttf`);
 * the family written beside it is what a reader goes by when it is not.
 */
const FONT_FILES: Readonly<Record<string, readonly [string, string, string, string]>> = {
  'liberation sans': ['LiberationSans-Regular.ttf', 'LiberationSans-Bold.ttf', 'LiberationSans-Italic.ttf', 'LiberationSans-BoldItalic.ttf'],
  'liberation serif': ['LiberationSerif-Regular.ttf', 'LiberationSerif-Bold.ttf', 'LiberationSerif-Italic.ttf', 'LiberationSerif-BoldItalic.ttf'],
  'liberation mono': ['LiberationMono-Regular.ttf', 'LiberationMono-Bold.ttf', 'LiberationMono-Italic.ttf', 'LiberationMono-BoldItalic.ttf'],
  'arial': ['arial.ttf', 'arialbd.ttf', 'ariali.ttf', 'arialbi.ttf'],
  'times new roman': ['times.ttf', 'timesbd.ttf', 'timesi.ttf', 'timesbi.ttf'],
  'courier new': ['cour.ttf', 'courbd.ttf', 'couri.ttf', 'courbi.ttf'],
};

/** What a sheet's DXF is written with. */
export interface DxfSheetOptions {
  /**
   * The width visible edges are drawn with, in millimetres on the paper, in
   * place of the style's wide lines; its narrow lines take half of it. It
   * sets the layers' lineweights (the nearest DXF has) and, since dashes are
   * counted in widths, the line types' lengths. Without one, the style's
   * own widths.
   */
  strokeWidth?: number;
  /** The style the page is drawn with, in place of the sheet's own. */
  style?: SheetStyle;
  /**
   * How text is written. `'text'` (the default): a `TEXT` entity naming the
   * font — editable, and drawn in the reader's own font of that name, or in
   * another when it has none. `'outlines'`: the outline of each letter as
   * closed curves, the same on every machine, not filled.
   */
  text?: 'text' | 'outlines';
}

/** A line type of the file: its table name and its dashes (positive) and gaps (negative), in drawing units. */
type DxfLinetype = { name: string; description: string; pattern: number[] };

/** A layer of the file. `lineweight` is hundredths of a millimetre, or {@link LINEWEIGHT_DEFAULT}. */
type DxfLayer = { name: string; color: number; linetype: string; lineweight: number };

/** A text style of the file beside `Standard`: a TrueType font by its file and its family. */
type DxfFont = { name: string; file: string; family: string; bold: boolean; italic: boolean };

/** A `TEXT` as it is written: `horizontal` and `vertical` are groups 72 and 73, `rotation` degrees. */
type DxfTextLine = { content: string; start: Vec2; at: Vec2; height: number; rotation: number; style: string; horizontal: number; vertical: number };

/** One entity of the file on its layer; `linetype` and `lineweight` only where it is not drawn as its layer is. */
type DxfEntity = { layer: string; linetype?: string; lineweight?: number } & ({ curve: Curve2D } | { text: DxfTextLine });

/** A whole file, as {@link DxfWriter} writes it out. */
type DxfDocument = {
  unit: LengthUnit;
  /** What `$EXTMIN` / `$EXTMAX` state and the viewport frames; null for an empty drawing. */
  extents: DrawingBounds | null;
  linetypes: DxfLinetype[];
  /** Layer 0, which is always there. */
  zero: DxfLayer;
  layers: DxfLayer[];
  fonts: DxfFont[];
  entities: DxfEntity[];
  /** A sheet: the extents are its paper, stated as the limits too, and lineweights are shown. */
  paper: boolean;
};

/**
 * A `Drawing2D` as an AutoCAD 2000 (`AC1015`) ASCII DXF.
 *
 * The version is the usual baseline: it has `ELLIPSE`, `SPLINE` and
 * `LWPOLYLINE`, and every current reader takes it. Unlike R12 it is not
 * forgiving: AutoCAD refuses a file whose tables, block records or object
 * dictionary are missing, even though lenient readers load an
 * entities-only file. So the whole skeleton is written, every time:
 *
 * - `HEADER` — version, extents, units, the next free handle;
 * - `CLASSES` — empty (no custom objects);
 * - `TABLES` — `VPORT`, `LTYPE`, `LAYER`, `STYLE`, `VIEW`, `UCS`, `APPID`,
 *   `DIMSTYLE`, `BLOCK_RECORD`, with the entries a reader requires;
 * - `BLOCKS` — model space and paper space;
 * - `ENTITIES`;
 * - `OBJECTS` — the root dictionary and `ACAD_GROUP`.
 *
 * Every object has a unique handle and names its owner. The output depends
 * on nothing but the drawing: no date, no random id — the same drawing is
 * the same bytes.
 */
export class DxfWriter {
  static write(drawing: Drawing2D): string {
    // A malformed spline is named as such, before its bad numbers surface
    // as an unexplained NaN somewhere in the header.
    for (const entity of drawing.entities) {
      if (entity.curve.kind === 'bspline') {
        const invalid = BSplineCurve2D.invalidReason(entity.curve);
        if (invalid) {
          throw new Error(`Cannot write B-spline to DXF: ${invalid}`);
        }
      }
    }
    drawing = DxfWriter.readable(drawing);
    // Layer 0 is always there: a kind of line named "0" is written on it,
    // with its style, rather than as a second layer of that name.
    const written = DrawingLayers.written(drawing);
    const zero = written.find((layer) => layer.style.name === '0') ?? null;
    const nameOf = new Map<DrawingLayer, string>();
    for (const layer of written) {
      for (const kind of layer.layers) {
        nameOf.set(kind, layer.style.name);
      }
    }
    // A pattern is a length: sized in the drawing's own unit, so a dash is
    // the same length on paper whatever the document counts in.
    const perUnit = 1 / MM_PER_UNIT[drawing.unit];
    const record = (layer: WrittenLayer): DxfLayer => ({
      name: layer.style.name,
      color: layer.style.color,
      linetype: linetypeName(layer.style.lineType),
      lineweight: LINEWEIGHT_DEFAULT,
    });
    return DxfWriter.document({
      unit: drawing.unit,
      extents: drawing.bounds,
      linetypes: BROKEN_LINETYPES
        .filter((entry) => written.some((layer) => layer.style.lineType === entry.type))
        .map((entry) => ({ name: entry.name, description: entry.description, pattern: entry.patternMm.map((length) => length * perUnit) })),
      zero: zero ? record(zero) : { name: '0', color: 7, linetype: CONTINUOUS, lineweight: LINEWEIGHT_DEFAULT },
      layers: written.filter((layer) => layer !== zero).map(record),
      fonts: [],
      entities: drawing.entities.map((entity) => ({ layer: nameOf.get(entity.layer)!, curve: entity.curve })),
      paper: false,
    });
  }

  /**
   * One sheet of a technical drawing as an AutoCAD 2000 DXF, as {@link write}
   * writes a drawing: the same skeleton, the same native entities.
   *
   * - **Size.** One drawing unit is one millimetre of paper (`$INSUNITS` 4,
   *   `$MEASUREMENT` metric), origin at the paper's bottom-left corner, Y up
   *   — the sheet's own coordinates, with no flip. `$EXTMIN` / `$EXTMAX` and
   *   the limits are the paper. Everything is in model space at the size it
   *   has on the paper: a view's curves are scaled by its factor and moved
   *   to its place, which keeps each the kind it is — a circle a `CIRCLE`,
   *   an arc an `ARC`, an ellipse and a spline exactly themselves. A view
   *   seen at an angle or turned on the paper has that in its curves
   *   already (its frame), so nothing is turned here.
   * - **Layers** are by kind of line, shared by every view: a model view's
   *   `VISIBLE` (creases and silhouettes), `HIDDEN`, `TANGENT` and
   *   `HIDDEN-TANGENT`, under the names and colours a plane export writes
   *   them with (`MODEL_VIEW_STYLES`, `VIEW_CLASS_STYLES`); one per layer
   *   of the sheet's own curves, its name in capitals (`BORDER`,
   *   `TITLE-BLOCK`); and `TEXT` for every text. A layer carries its
   *   colour, its line type and its lineweight (group 370: the style's wide
   *   or narrow width, as the nearest lineweight DXF has), and an entity
   *   leaves all three to its layer. The exception is an entity drawn
   *   unlike the first of its layer — a narrow line between the title
   *   block's cells, the projection symbol's centre lines, the smooth joins
   *   of a `'phantom'` view beside those of a `'solid'` one — which states
   *   its own line type and lineweight. A view's smooth joins follow its
   *   `tangentEdges`; in `'hidden'` mode they are not written.
   * - **Line types** are the sheet style's, in millimetres of paper: the
   *   dashes and gaps of `SheetStyles.dashes`, the same lengths the SVG page
   *   shows, under the usual names — `HIDDEN`, `DASHED`, `CENTER` (a chain
   *   line), `PHANTOM` — with `_WIDE` after the name for a wide line's, whose
   *   dashes are longer. `$LTSCALE` is 1.
   * - **Text** is a `TEXT` entity (`options.text` `'text'`, the default):
   *   its height is the height of a capital, which is what a sheet's text
   *   states too; it is justified as the sheet aligns it (72: left, centre,
   *   right; 73: baseline, bottom, middle, top — middle is half the
   *   capital's height in both) with the sheet's point as its alignment
   *   point (11) and the start of its baseline, measured in the sheet's
   *   font, as its first (10); its rotation in degrees. Its style names the
   *   font: one `STYLE` per family, weight and slant, with the TrueType
   *   file's name and, as AutoCAD writes it, the family as extended data. A
   *   program without the font draws the text in another, wider or narrower:
   *   `'outlines'` writes each letter's outline instead, as closed curves on
   *   the `TEXT` layer — a `SPLINE` of the font's own Bézier pieces, an
   *   `LWPOLYLINE` for a contour of straight sides — the same on every
   *   machine, not filled, and no longer text.
   * - **Dimensions are exploded**: a dimension is on the sheet as lines,
   *   arrowheads and a text (`DIMENSION_LAYER`), and is written as that —
   *   `LINE`s and each arrowhead a closed `LWPOLYLINE` of its outline (not
   *   filled) on the layer `DIMENSIONS`, the value a `TEXT` on the layer
   *   `TEXT` with the sheet's other text. No
   *   `DIMENSION` entity and no dimension style: the file states what the
   *   page shows, and a program that opens it cannot re-measure it.
   * - **A hatch is exploded** too: its lines as `LINE`s on the layer
   *   `HATCH`, cut to the area (`Hatches.lines`). No `HATCH` entity: a
   *   program that opens the file cannot change the pattern.
   * - **No block, no group, no source.** A view is not a block reference,
   *   and its entities are not gathered in a `GROUP` either: AutoCAD writes
   *   a group with a reactor on each of its entities, which is more than a
   *   flat file is worth. The model edge a curve came from, which a sheet's
   *   SVG carries, has no standard place in a DXF and is left out.
   *
   * Nothing is clipped to the paper. The output depends on nothing but the
   * sheet and the options.
   */
  static writeSheet(sheet: Sheet, options: DxfSheetOptions = {}): string {
    const { strokeWidth } = options;
    if (strokeWidth !== undefined && (!Number.isFinite(strokeWidth) || strokeWidth <= 0)) {
      throw new Error(`DXF stroke width must be a positive number of millimetres, got ${strokeWidth}`);
    }
    const textAs = options.text ?? 'text';
    if (textAs !== 'text' && textAs !== 'outlines') {
      throw new Error(`A sheet's text is written as "text" or as "outlines", got ${JSON.stringify(textAs)}`);
    }
    Sheets.check(sheet);
    const given = options.style ?? sheet.style ?? SheetStyles.preset('iso', sheet.size);
    const style: SheetStyle = strokeWidth === undefined ? given : { ...given, widths: { wide: strokeWidth, narrow: strokeWidth / 2 } };
    SheetStyles.check(style);

    const page = new SheetPage(style);
    for (const entity of sheet.entities ?? []) {
      if (entity.kind === 'text') {
        page.text(entity, textAs);
        continue;
      }
      if (entity.kind === 'fill') {
        // An arrowhead is its outline, closed: a dimension is written exploded, and a flat file has no fill worth the entity.
        page.curve(SheetPage.layerName(entity.layer), 7, { width: 'narrow', lineType: 'continuous' }, { kind: 'polyline', points: entity.outline, closed: true });
        continue;
      }
      if (entity.kind === 'hatch') {
        // A hatch is written exploded, like a dimension: the lines the page shows, on the hatch's layer.
        for (const [a, b] of Hatches.lines(entity)) {
          page.curve(SheetPage.layerName(entity.layer), 7, { width: 'narrow', lineType: 'continuous' }, { kind: 'line', a, b });
        }
        continue;
      }
      DxfWriter.checkSpline(entity.curve);
      const line: SheetLine = { width: entity.width, lineType: entity.lineType ?? 'continuous' };
      page.curve(SheetPage.layerName(entity.layer), 7, line, DxfWriter.cubic(entity.curve, SPLINE_FIT_TOLERANCE_MM));
    }
    for (const view of sheet.views) {
      const { drawing } = view;
      // The cubic a spline is written as is settled on the drawing at its
      // own tolerance, before the scale: a view is the same curves at every
      // scale, only larger.
      const tolerance = Curves.tolerance(drawing.unit, SPLINE_FIT_TOLERANCE_MM);
      const lineOf = new Map<DrawingLayer, { name: string; color: number; line: SheetLine } | null>();
      for (const layer of DrawingLayers.written(drawing)) {
        // The kinds of line that share a written layer are drawn alike; one the view leaves out takes its layer with it.
        const line = SheetStyles.viewLine(layer.layers[0], layer.style, view.tangentEdges);
        for (const kind of layer.layers) {
          lineOf.set(kind, line ? { name: SheetPage.layerName(layer.style.name), color: layer.style.color, line } : null);
        }
      }
      for (const entity of drawing.entities) {
        const on = lineOf.get(entity.layer);
        if (!on) {
          continue;
        }
        DxfWriter.checkSpline(entity.curve);
        page.curve(on.name, on.color, on.line, Sheets.curve(view, DxfWriter.cubic(entity.curve, tolerance)));
      }
    }

    const paper = { min: { x: 0, y: 0 }, max: { x: sheet.size.width, y: sheet.size.height } };
    return DxfWriter.document({
      unit: 'mm',
      extents: paper,
      linetypes: page.linetypes,
      zero: { name: '0', color: 7, linetype: CONTINUOUS, lineweight: LINEWEIGHT_DEFAULT },
      layers: page.layers,
      fonts: page.fonts,
      entities: page.entities,
      paper: true,
    });
  }

  /** What every DXF is made of, written out: {@link write}'s drawing and {@link writeSheet}'s page alike. */
  private static document(doc: DxfDocument): string {
    const out = new DxfText();
    const handles = new HandleAllocator();
    const { linetypes, layers, fonts, entities } = doc;

    // Handles are given out in file order, so the file reads top to bottom
    // with ascending handles and `$HANDSEED` is simply the next one.
    const h = {
      vportTable: handles.next(),
      vport: handles.next(),
      ltypeTable: handles.next(),
      ltypeByBlock: handles.next(),
      ltypeByLayer: handles.next(),
      ltypeContinuous: handles.next(),
      ltypeBroken: linetypes.map(() => handles.next()),
      layerTable: handles.next(),
      layer0: handles.next(),
      layers: layers.map(() => handles.next()),
      styleTable: handles.next(),
      style: handles.next(),
      fonts: fonts.map(() => handles.next()),
      viewTable: handles.next(),
      ucsTable: handles.next(),
      appidTable: handles.next(),
      appid: handles.next(),
      dimstyleTable: handles.next(),
      dimstyle: handles.next(),
      blockRecordTable: handles.next(),
      modelSpaceRecord: handles.next(),
      paperSpaceRecord: handles.next(),
      modelSpaceBlock: handles.next(),
      modelSpaceEndBlock: handles.next(),
      paperSpaceBlock: handles.next(),
      paperSpaceEndBlock: handles.next(),
      entities: entities.map(() => handles.next()),
      rootDictionary: handles.next(),
      groupDictionary: handles.next(),
    };

    DxfWriter.header(out, doc, handles.peek());

    out.section('CLASSES');
    out.endSection();

    out.section('TABLES');
    DxfWriter.vportTable(out, doc, h.vportTable, h.vport);
    DxfWriter.ltypeTable(out, linetypes, h);
    DxfWriter.layerTable(out, doc.zero, layers, h);
    DxfWriter.styleTable(out, fonts, h);
    out.table('VIEW', h.viewTable, 0);
    out.endTable();
    out.table('UCS', h.ucsTable, 0);
    out.endTable();
    DxfWriter.appidTable(out, h.appidTable, h.appid);
    DxfWriter.dimstyleTable(out, h.dimstyleTable, h.dimstyle, h.style);
    DxfWriter.blockRecordTable(out, h.blockRecordTable, h.modelSpaceRecord, h.paperSpaceRecord);
    out.endSection();

    out.section('BLOCKS');
    DxfWriter.block(out, '*Model_Space', h.modelSpaceBlock, h.modelSpaceEndBlock, h.modelSpaceRecord, false);
    DxfWriter.block(out, '*Paper_Space', h.paperSpaceBlock, h.paperSpaceEndBlock, h.paperSpaceRecord, true);
    out.endSection();

    out.section('ENTITIES');
    entities.forEach((entity, index) => {
      DxfWriter.entity(out, entity, h.entities[index], h.modelSpaceRecord);
    });
    out.endSection();

    out.section('OBJECTS');
    out.text(0, 'DICTIONARY');
    out.text(5, h.rootDictionary);
    out.text(330, '0');
    out.text(100, 'AcDbDictionary');
    out.int(281, 1);
    out.text(3, 'ACAD_GROUP');
    out.text(350, h.groupDictionary);
    out.text(0, 'DICTIONARY');
    out.text(5, h.groupDictionary);
    out.text(330, h.rootDictionary);
    out.text(100, 'AcDbDictionary');
    out.int(281, 1);
    out.endSection();

    out.text(0, 'EOF');
    return out.toString();
  }

  /** A real as DXF text: fixed notation, never an exponent, never `-0`. Exposed for the tests. */
  static real(value: number): string {
    return DxfText.real(value);
  }

  // ─── Sections ───────────────────────────────────────────────────────────

  private static header(out: DxfText, doc: DxfDocument, handSeed: string): void {
    const min = doc.extents?.min ?? { x: 0, y: 0 };
    const max = doc.extents?.max ?? { x: 0, y: 0 };
    out.section('HEADER');
    out.text(9, '$ACADVER');
    out.text(1, 'AC1015');
    out.text(9, '$DWGCODEPAGE');
    out.text(3, 'ANSI_1252');
    out.text(9, '$INSBASE');
    out.point(10, 0, 0, 0);
    out.text(9, '$EXTMIN');
    out.point(10, min.x, min.y, 0);
    out.text(9, '$EXTMAX');
    out.point(10, max.x, max.y, 0);
    out.text(9, '$LTSCALE');
    out.real(40, 1);
    out.text(9, '$LUNITS');
    out.int(70, 2);
    out.text(9, '$MEASUREMENT');
    out.int(70, MEASUREMENT[doc.unit]);
    out.text(9, '$INSUNITS');
    out.int(70, INSUNITS[doc.unit]);
    if (doc.paper) {
      // A sheet: its limits are the paper, and its lines are shown as wide as their lineweights say.
      out.text(9, '$LIMMIN');
      out.point2(10, min.x, min.y);
      out.text(9, '$LIMMAX');
      out.point2(10, max.x, max.y);
      out.text(9, '$LWDISPLAY');
      out.int(290, 1);
    }
    out.text(9, '$HANDSEED');
    out.text(5, handSeed);
    out.endSection();
  }

  /** The active viewport, framed on the drawing so the file opens looking at it. */
  private static vportTable(out: DxfText, doc: DxfDocument, table: string, record: string): void {
    const min = doc.extents?.min ?? { x: 0, y: 0 };
    const max = doc.extents?.max ?? { x: 1, y: 1 };
    const aspect = 1.5;
    const height = (Math.max(max.y - min.y, (max.x - min.x) / aspect) || 1) * 1.1;
    out.table('VPORT', table, 1);
    out.text(0, 'VPORT');
    out.text(5, record);
    out.text(330, table);
    out.text(100, 'AcDbSymbolTableRecord');
    out.text(100, 'AcDbViewportTableRecord');
    out.text(2, '*ACTIVE');
    out.int(70, 0);
    out.point2(10, 0, 0);
    out.point2(11, 1, 1);
    out.point2(12, (min.x + max.x) / 2, (min.y + max.y) / 2);
    out.point2(13, 0, 0);
    out.point2(14, 10, 10);
    out.point2(15, 10, 10);
    out.point(16, 0, 0, 1);
    out.point(17, 0, 0, 0);
    out.real(40, height);
    out.real(41, aspect);
    out.real(42, 50);
    out.real(43, 0);
    out.real(44, 0);
    out.real(50, 0);
    out.real(51, 0);
    out.int(71, 0);
    out.int(72, 100);
    out.int(73, 1);
    out.int(74, 3);
    out.int(75, 0);
    out.int(76, 0);
    out.int(77, 0);
    out.int(78, 0);
    out.endTable();
  }

  private static ltypeTable(
    out: DxfText,
    broken: readonly DxfLinetype[],
    h: { ltypeTable: string; ltypeByBlock: string; ltypeByLayer: string; ltypeContinuous: string; ltypeBroken: string[] },
  ): void {
    const record = (handle: string, name: string, description: string, pattern: number[]) => {
      out.text(0, 'LTYPE');
      out.text(5, handle);
      out.text(330, h.ltypeTable);
      out.text(100, 'AcDbSymbolTableRecord');
      out.text(100, 'AcDbLinetypeTableRecord');
      out.text(2, name);
      out.int(70, 0);
      out.text(3, description);
      out.int(72, 65);
      out.int(73, pattern.length);
      out.real(40, pattern.reduce((sum, length) => sum + Math.abs(length), 0));
      for (const length of pattern) {
        out.real(49, length);
        out.int(74, 0);
      }
    };
    out.table('LTYPE', h.ltypeTable, 3 + broken.length);
    record(h.ltypeByBlock, 'ByBlock', '', []);
    record(h.ltypeByLayer, 'ByLayer', '', []);
    record(h.ltypeContinuous, CONTINUOUS, 'Solid line', []);
    broken.forEach((entry, index) => {
      record(h.ltypeBroken[index], entry.name, entry.description, entry.pattern);
    });
    out.endTable();
  }

  /**
   * Layer 0, then one record per layer: its colour (group 62), line type
   * (group 6) and lineweight (group 370; −3 is the reader's default). The
   * entities leave them to their layer ("by layer"), which is what CAM
   * programs sort a drawing by.
   */
  private static layerTable(out: DxfText, zero: DxfLayer, layers: readonly DxfLayer[], h: { layerTable: string; layer0: string; layers: string[] }): void {
    const record = (handle: string, name: string, color: number, linetype: string, lineweight: number) => {
      out.text(0, 'LAYER');
      out.text(5, handle);
      out.text(330, h.layerTable);
      out.text(100, 'AcDbSymbolTableRecord');
      out.text(100, 'AcDbLayerTableRecord');
      out.text(2, name);
      out.int(70, 0);
      out.int(62, color);
      out.text(6, linetype);
      out.int(370, lineweight);
    };
    out.table('LAYER', h.layerTable, layers.length + 1);
    record(h.layer0, '0', zero.color, zero.linetype, zero.lineweight);
    layers.forEach((layer, index) => {
      record(h.layers[index], layer.name, layer.color, layer.linetype, layer.lineweight);
    });
    out.endTable();
  }

  /**
   * `Standard`, the pen font every file has, then one style per font a
   * sheet's text is set in: the TrueType file's name (group 3) and, as
   * AutoCAD writes a TrueType style, its family, weight and slant as
   * extended data of `ACAD` — a string (1000) and a number (1071) whose bits
   * 0x2000000 and 0x1000000 are bold and italic.
   */
  private static styleTable(out: DxfText, fonts: readonly DxfFont[], h: { styleTable: string; style: string; fonts: string[] }): void {
    const record = (handle: string, name: string, file: string) => {
      out.text(0, 'STYLE');
      out.text(5, handle);
      out.text(330, h.styleTable);
      out.text(100, 'AcDbSymbolTableRecord');
      out.text(100, 'AcDbTextStyleTableRecord');
      out.text(2, name);
      out.int(70, 0);
      out.real(40, 0);
      out.real(41, 1);
      out.real(50, 0);
      out.int(71, 0);
      out.real(42, 2.5);
      out.text(3, file);
      out.text(4, '');
    };
    out.table('STYLE', h.styleTable, 1 + fonts.length);
    record(h.style, 'Standard', 'txt');
    fonts.forEach((font, index) => {
      record(h.fonts[index], font.name, font.file);
      out.text(1001, 'ACAD');
      out.text(1000, DxfText.string(font.family));
      out.int(1071, (font.bold ? 0x2000000 : 0) + (font.italic ? 0x1000000 : 0));
    });
    out.endTable();
  }

  private static appidTable(out: DxfText, table: string, record: string): void {
    out.table('APPID', table, 1);
    out.text(0, 'APPID');
    out.text(5, record);
    out.text(330, table);
    out.text(100, 'AcDbSymbolTableRecord');
    out.text(100, 'AcDbRegAppTableRecord');
    out.text(2, 'ACAD');
    out.int(70, 0);
    out.endTable();
  }

  /** The one table whose entries carry their handle under 105, not 5. */
  private static dimstyleTable(out: DxfText, table: string, record: string, style: string): void {
    out.table('DIMSTYLE', table, 1);
    out.text(100, 'AcDbDimStyleTable');
    out.int(71, 1);
    out.text(340, record);
    out.text(0, 'DIMSTYLE');
    out.text(105, record);
    out.text(330, table);
    out.text(100, 'AcDbSymbolTableRecord');
    out.text(100, 'AcDbDimStyleTableRecord');
    out.text(2, 'Standard');
    out.int(70, 0);
    out.text(340, style);
    out.endTable();
  }

  private static blockRecordTable(out: DxfText, table: string, modelSpace: string, paperSpace: string): void {
    const record = (handle: string, name: string) => {
      out.text(0, 'BLOCK_RECORD');
      out.text(5, handle);
      out.text(330, table);
      out.text(100, 'AcDbSymbolTableRecord');
      out.text(100, 'AcDbBlockTableRecord');
      out.text(2, name);
    };
    out.table('BLOCK_RECORD', table, 2);
    record(modelSpace, '*Model_Space');
    record(paperSpace, '*Paper_Space');
    out.endTable();
  }

  private static block(out: DxfText, name: string, begin: string, end: string, record: string, paperSpace: boolean): void {
    out.text(0, 'BLOCK');
    out.text(5, begin);
    out.text(330, record);
    out.text(100, 'AcDbEntity');
    if (paperSpace) {
      out.int(67, 1);
    }
    out.text(8, '0');
    out.text(100, 'AcDbBlockBegin');
    out.text(2, name);
    out.int(70, 0);
    out.point(10, 0, 0, 0);
    out.text(3, name);
    out.text(1, '');
    out.text(0, 'ENDBLK');
    out.text(5, end);
    out.text(330, record);
    out.text(100, 'AcDbEntity');
    if (paperSpace) {
      out.int(67, 1);
    }
    out.text(8, '0');
    out.text(100, 'AcDbBlockEnd');
  }

  // ─── Entities ───────────────────────────────────────────────────────────

  /**
   * One entity: a curve as its native entity, or a text. Colour, linetype
   * and lineweight are left to the layer unless the entity states its own.
   * Every entity lies in the world XY plane with the default +Z extrusion,
   * which is what lets arcs be written without the arbitrary-axis
   * transform: the drawing model's counter-clockwise is DXF's.
   */
  private static entity(out: DxfText, entity: DxfEntity, handle: string, owner: string): void {
    const begin = (type: string, subclass: string) => {
      out.text(0, type);
      out.text(5, handle);
      out.text(330, owner);
      out.text(100, 'AcDbEntity');
      out.text(8, entity.layer);
      if (entity.linetype !== undefined) {
        out.text(6, entity.linetype);
      }
      if (entity.lineweight !== undefined) {
        out.int(370, entity.lineweight);
      }
      out.text(100, subclass);
    };
    if ('text' in entity) {
      // The first point is where the baseline starts; a text justified any
      // other way than left on its baseline is placed by its second.
      const { text } = entity;
      begin('TEXT', 'AcDbText');
      out.point(10, text.start.x, text.start.y, 0);
      out.real(40, text.height);
      out.text(1, DxfText.string(text.content));
      if (text.rotation !== 0) {
        out.real(50, text.rotation);
      }
      out.text(7, text.style);
      if (text.horizontal !== 0) {
        out.int(72, text.horizontal);
      }
      if (text.horizontal !== 0 || text.vertical !== 0) {
        out.point(11, text.at.x, text.at.y, 0);
      }
      out.text(100, 'AcDbText');
      if (text.vertical !== 0) {
        out.int(73, text.vertical);
      }
      return;
    }
    const { curve } = entity;
    switch (curve.kind) {
      case 'line':
        begin('LINE', 'AcDbLine');
        out.point(10, curve.a.x, curve.a.y, 0);
        out.point(11, curve.b.x, curve.b.y, 0);
        return;
      case 'circle':
        begin('CIRCLE', 'AcDbCircle');
        out.point(10, curve.center.x, curve.center.y, 0);
        out.real(40, curve.radius);
        return;
      case 'arc':
        // Angles are degrees here — the one entity that is not in radians.
        begin('ARC', 'AcDbCircle');
        out.point(10, curve.center.x, curve.center.y, 0);
        out.real(40, curve.radius);
        out.text(100, 'AcDbArc');
        out.real(50, DxfWriter.degrees(curve.start));
        out.real(51, DxfWriter.degrees(curve.end));
        return;
      case 'ellipse':
        // The major axis is an end point relative to the centre; the
        // parameters are radians, counter-clockwise, `end` past `start`.
        begin('ELLIPSE', 'AcDbEllipse');
        out.point(10, curve.center.x, curve.center.y, 0);
        out.point(11, curve.major.x, curve.major.y, 0);
        out.point(210, 0, 0, 1);
        out.real(40, curve.ratio);
        out.real(41, curve.start);
        out.real(42, curve.end);
        return;
      case 'bspline': {
        begin('SPLINE', 'AcDbSpline');
        out.point(210, 0, 0, 1);
        // 8: planar. 4: rational. Never closed or periodic: the model's
        // splines are clamped, and a clamped spline that happens to end
        // where it starts is still written as it is.
        out.int(70, 8 + (curve.weights ? 4 : 0));
        out.int(71, curve.degree);
        out.int(72, curve.knots.length);
        out.int(73, curve.poles.length);
        out.int(74, 0);
        out.real(42, 1e-7);
        out.real(43, 1e-7);
        for (const knot of curve.knots) {
          out.real(40, knot);
        }
        curve.poles.forEach((pole, index) => {
          out.point(10, pole.x, pole.y, 0);
          if (curve.weights) {
            out.real(41, curve.weights[index]);
          }
        });
        return;
      }
      case 'polyline':
        begin('LWPOLYLINE', 'AcDbPolyline');
        out.int(90, curve.points.length);
        out.int(70, curve.closed ? 1 : 0);
        for (const point of curve.points) {
          out.point2(10, point.x, point.y);
        }
        return;
    }
  }

  /** Names a malformed spline as such, before its bad numbers surface as an unexplained NaN. */
  private static checkSpline(curve: Curve2D): void {
    if (curve.kind === 'bspline') {
      const invalid = BSplineCurve2D.invalidReason(curve);
      if (invalid) {
        throw new Error(`Cannot write B-spline to DXF: ${invalid}`);
      }
    }
  }

  /** The curve as it is written: a spline above a cubic as the cubic within `tolerance` of it (see {@link readable}). */
  private static cubic(curve: Curve2D, tolerance: number): Curve2D {
    return curve.kind === 'bspline' && curve.degree > 3 ? BSplineCurve2D.toCubic(curve, tolerance) : curve;
  }

  /**
   * The drawing with every spline in a form readers draw: degree 3 at most.
   * DXF allows any degree and the kernel's intersection curves are of
   * degree 5 or 6, but LibreCAD (and the importers built on the same
   * reader) show nothing at all for a spline above a cubic — the curve
   * where a wall meets a pipe was simply missing from the drawing. Such a
   * spline is written as the cubic within {@link SPLINE_FIT_TOLERANCE_MM}
   * of it; lower degrees, rational ones included, are written as they are.
   */
  private static readable(drawing: Drawing2D): Drawing2D {
    if (!drawing.entities.some((e) => e.curve.kind === 'bspline' && e.curve.degree > 3)) {
      return drawing;
    }
    const tolerance = Curves.tolerance(drawing.unit, SPLINE_FIT_TOLERANCE_MM);
    return {
      ...drawing,
      entities: drawing.entities.map((entity) =>
        entity.curve.kind === 'bspline' && entity.curve.degree > 3
          ? { ...entity, curve: BSplineCurve2D.toCubic(entity.curve, tolerance) }
          : entity),
    };
  }

  /** Radians → degrees in [0, 360). */
  private static degrees(radians: number): number {
    const degrees = (radians * RAD_TO_DEG) % 360;
    return degrees < 0 ? degrees + 360 : degrees;
  }
}

/**
 * A sheet on its way to a file: the layers, line types and fonts its
 * entities turn out to need, each in the order it is first met.
 */
class SheetPage {
  readonly linetypes: DxfLinetype[] = [];
  readonly layers: DxfLayer[] = [];
  readonly fonts: DxfFont[] = [];
  readonly entities: DxfEntity[] = [];
  /** Each layer by its name in capitals, as DXF tells names apart, with the line its entities are drawn as when they say nothing. */
  private readonly lineOf = new Map<string, { layer: DxfLayer; line: SheetLine | null }>();

  constructor(private readonly style: SheetStyle) {}

  /**
   * A name a layer can have: DXF refuses `< > / \ " : ; ? * | =`, a backtick and a
   * comma in one, and has no use for spaces at its ends.
   */
  static layerName(name: string): string {
    const clean = name.trim().toUpperCase().replace(/[<>/\\":;?*|=`,\x00-\x1f]/g, '_');
    return clean === '' ? 'SHEET' : clean;
  }

  /**
   * A curve on `layer`, drawn as `line`. The first curve of a layer gives
   * it its colour, line type and lineweight; one drawn another way states
   * its own.
   */
  curve(layer: string, color: number, line: SheetLine, curve: Curve2D): void {
    const on = this.layer(layer, color, line);
    const linetype = this.linetype(line);
    const lineweight = SheetPage.lineweight(this.style.widths[line.width]);
    this.entities.push({
      layer: on.name,
      ...(linetype !== on.linetype ? { linetype } : {}),
      ...(lineweight !== on.lineweight ? { lineweight } : {}),
      curve,
    });
  }

  /** A text, as a `TEXT` in its font's style or as its letters' outlines. */
  text(text: SheetText, textAs: 'text' | 'outlines'): void {
    if (textAs === 'outlines') {
      // An outline is the letter's edge, not a stroke of the pen: the thinnest line there is.
      const on = this.layer(TEXT_LAYER, 7, null, 0);
      for (const curve of SheetPage.contours(SheetTexts.outline(text, this.style))) {
        this.entities.push({ layer: on.name, ...(on.lineweight !== 0 ? { lineweight: 0 } : {}), curve });
      }
      return;
    }
    if (text.text.trim() === '') {
      return;
    }
    const on = this.layer(TEXT_LAYER, 7, null, SheetPage.lineweight(this.style.widths.narrow));
    const { start } = SheetTexts.baseline(text, this.style);
    let degrees = (((text.rotation ?? 0) * RAD_TO_DEG) % 360 + 360) % 360;
    if (Math.abs(degrees - 360) < 1e-9) {
      degrees = 0;
    }
    this.entities.push({
      layer: on.name,
      text: {
        content: text.text,
        start,
        at: text.at,
        height: text.height,
        rotation: degrees,
        style: this.font(text),
        horizontal: { left: 0, center: 1, right: 2 }[text.align],
        vertical: { baseline: 0, bottom: 1, middle: 2, top: 3 }[text.valign],
      },
    });
  }

  /** The layer of that name, made on its first use with what its first entity is drawn as. */
  private layer(name: string, color: number, line: SheetLine | null, lineweight?: number): DxfLayer {
    const key = name.toUpperCase();
    const known = this.lineOf.get(key);
    if (known) {
      return known.layer;
    }
    const layer: DxfLayer = {
      name,
      color,
      linetype: line ? this.linetype(line) : CONTINUOUS,
      lineweight: lineweight ?? SheetPage.lineweight(this.style.widths[line?.width ?? 'narrow']),
    };
    this.layers.push(layer);
    this.lineOf.set(key, { layer, line });
    return layer;
  }

  /** The table name of the line type `line` is drawn in, its entry made on first use from the style's dashes. */
  private linetype(line: SheetLine): string {
    if (line.lineType === 'continuous') {
      return CONTINUOUS;
    }
    const entry = SHEET_LINETYPES[line.lineType];
    const name = line.width === 'wide' ? `${entry.name}${WIDE_SUFFIX}` : entry.name;
    if (!this.linetypes.some((known) => known.name === name)) {
      const pattern = SheetStyles.dashes(this.style, line).map((length, index) => (index % 2 === 0 ? length : -length));
      this.linetypes.push({ name, description: entry.description, pattern });
    }
    return name;
  }

  /** The style of the font `text` is set in, its entry made on first use. */
  private font(text: SheetText): string {
    const family = SheetTexts.family(text.font, this.style);
    const bold = (text.font?.weight ?? 400) >= 600;
    const italic = text.font?.italic ?? false;
    // A style's name has a layer's limits.
    const name = `${family}${bold ? ' Bold' : ''}${italic ? ' Italic' : ''}`.replace(/[<>/\\":;?*|=`,\x00-\x1f]/g, '_');
    if (!this.fonts.some((known) => known.name.toUpperCase() === name.toUpperCase())) {
      const files = FONT_FILES[family.toLowerCase()];
      const file = files ? files[(bold ? 1 : 0) + (italic ? 2 : 0)] : `${family.replace(/[\\/]/g, '_')}.ttf`;
      this.fonts.push({ name, file, family, bold, italic });
    }
    return name;
  }

  /** A width in millimetres as the nearest lineweight DXF has. */
  static lineweight(mm: number): number {
    return LINEWEIGHTS.reduce((best, weight) => (Math.abs(weight - mm * 100) < Math.abs(best - mm * 100) - 1e-9 ? weight : best));
  }

  /**
   * A text's outline as closed curves, one per contour: a contour of
   * straight sides a closed `polyline`, any other one spline made of the
   * font's own Bézier pieces — of degree two for a TrueType font's, three
   * when the font has cubics — its straight sides raised to that degree, so
   * it is the outline exactly.
   */
  static contours(commands: readonly TextPathCommand[]): Curve2D[] {
    const curves: Curve2D[] = [];
    /** The pieces of the contour being read, each its Bézier points from its start to its end. */
    let pieces: Vec2[][] = [];
    let first: Vec2 | null = null;
    let pen: Vec2 | null = null;
    const close = () => {
      if (first && pen && (pen.x !== first.x || pen.y !== first.y)) {
        pieces.push([pen, first]);
      }
      if (pieces.length > 0) {
        curves.push(SheetPage.contour(pieces));
      }
      pieces = [];
      first = null;
      pen = null;
    };
    for (const command of commands) {
      switch (command.op) {
        case 'M':
          close();
          first = command.to;
          pen = command.to;
          break;
        case 'L':
          if (pen && (pen.x !== command.to.x || pen.y !== command.to.y)) {
            pieces.push([pen, command.to]);
          }
          pen = command.to;
          break;
        case 'Q':
          pieces.push([pen!, command.control, command.to]);
          pen = command.to;
          break;
        case 'C':
          pieces.push([pen!, command.control1, command.control2, command.to]);
          pen = command.to;
          break;
        case 'Z':
          close();
          break;
      }
    }
    close();
    return curves;
  }

  /** One closed contour from its Bézier pieces, end to start. */
  private static contour(pieces: Vec2[][]): Curve2D {
    const degree = Math.max(...pieces.map((piece) => piece.length - 1));
    if (degree === 1) {
      return { kind: 'polyline', points: pieces.map((piece) => piece[0]), closed: true };
    }
    const mix = (a: Vec2, b: Vec2, t: number): Vec2 => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    /** The same piece with one more control point. */
    const raised = (piece: Vec2[]): Vec2[] => {
      const n = piece.length - 1;
      return Array.from({ length: n + 2 }, (_, i) => (i === 0 ? piece[0] : i === n + 1 ? piece[n] : mix(piece[i], piece[i - 1], i / (n + 1))));
    };
    const poles: Vec2[] = [pieces[0][0]];
    for (let piece of pieces) {
      while (piece.length - 1 < degree) {
        piece = raised(piece);
      }
      poles.push(...piece.slice(1));
    }
    // Clamped at both ends, each joint a knot repeated `degree` times: the pieces meet and nothing more is asked of them.
    const knots: number[] = [];
    for (let joint = 0; joint <= pieces.length; joint++) {
      const times = joint === 0 || joint === pieces.length ? degree + 1 : degree;
      for (let i = 0; i < times; i++) {
        knots.push(joint);
      }
    }
    return { kind: 'bspline', degree, knots, poles };
  }
}

/** Hands out handles: unique, ascending, upper-case hex, never zero (zero is "no owner"). */
class HandleAllocator {
  private last = 0;

  next(): string {
    this.last++;
    return this.last.toString(16).toUpperCase();
  }

  /** The handle the next `next()` would return — what `$HANDSEED` declares. */
  peek(): string {
    return (this.last + 1).toString(16).toUpperCase();
  }
}

/** The file as it is written: a group code on one line, its value on the next. */
class DxfText {
  private readonly lines: string[] = [];

  text(code: number, value: string): void {
    this.lines.push(String(code), value);
  }

  int(code: number, value: number): void {
    if (!Number.isInteger(value)) {
      throw new Error(`DXF group ${code} takes an integer, got ${value}`);
    }
    this.lines.push(String(code), String(value));
  }

  real(code: number, value: number): void {
    this.lines.push(String(code), DxfText.real(value));
  }

  /** A 3D point: `code`, `code + 10`, `code + 20`. */
  point(code: number, x: number, y: number, z: number): void {
    this.real(code, x);
    this.real(code + 10, y);
    this.real(code + 20, z);
  }

  /** A 2D point: `code`, `code + 10`. */
  point2(code: number, x: number, y: number): void {
    this.real(code, x);
    this.real(code + 10, y);
  }

  section(name: string): void {
    this.text(0, 'SECTION');
    this.text(2, name);
  }

  endSection(): void {
    this.text(0, 'ENDSEC');
  }

  /** A symbol table's opening: name, handle, no owner, and how many entries follow. */
  table(name: string, handle: string, count: number): void {
    this.text(0, 'TABLE');
    this.text(2, name);
    this.text(5, handle);
    this.text(330, '0');
    this.text(100, 'AcDbSymbolTable');
    this.int(70, count);
  }

  endTable(): void {
    this.text(0, 'ENDTAB');
  }

  toString(): string {
    return this.lines.join('\r\n') + '\r\n';
  }

  /**
   * A string as a file of this version holds it. The file is in a code
   * page, so a character outside ASCII is written `\U+XXXX`; a line break
   * would end the value, so one is a space. In a `TEXT`, `%%` opens a
   * control code (`%%d`, a degree sign) and `%%%` is one percent sign: a
   * text's own `%%` is written as two of those. A caret opens a control
   * character and is itself written `^ `.
   */
  static string(value: string): string {
    let out = '';
    const text = value.replace(/[\r\n\t]/g, ' ').replace(/%%/g, '%%%%%%').replace(/\^/g, '^ ');
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      out += code >= 0x20 && code < 0x7f ? text[i] : code < 0x20 ? ' ' : `\\U+${code.toString(16).toUpperCase().padStart(4, '0')}`;
    }
    return out;
  }

  /**
   * Fixed notation with the trailing zeros trimmed down to one decimal.
   * Readers disagree on exponents and choke on `nan`, so neither is ever
   * written: a value that cannot be written this way is an error.
   */
  static real(value: number): string {
    if (!Number.isFinite(value)) {
      throw new Error(`Cannot write ${value} to DXF`);
    }
    if (Math.abs(value) >= 1e15) {
      throw new Error(`Cannot write ${value} to DXF: too large for fixed notation`);
    }
    let text = value.toFixed(REAL_DECIMALS).replace(/0+$/, '');
    if (text.endsWith('.')) {
      text += '0';
    }
    return text === '-0.0' ? '0.0' : text;
  }
}
