import type { BRepTools_History, TopAbs_ShapeEnum, TopoDS_Shape } from "ocjs-fluidcad";
import { getOC } from "./init.js";
import { ColorTransfer, type CarriedColor, type SourceColors } from "./color-transfer.js";
import { Explorer } from "./explorer.js";
import { RenderSeams } from "./render-seams.js";
import { SheetOps } from "./sheet-ops.js";
import { ShapeOps } from "./shape-ops.js";
import { requireValidSheet } from "./sheet-validation.js";
import type { BuildError } from "../common/build-error.js";
import type { BodyShape } from "../common/body-shape.js";
import type { Face } from "../common/face.js";
import { ShapeFactory } from "../common/shape-factory.js";
import { ShapeHistoryTracker, type ShapeHistory, type ShapeMaker } from "../common/shape-history-tracker.js";
import type { Shape } from "../common/shape.js";
import type { Sheet } from "../common/sheet.js";

/**
 * A finished operation read as a maker is read: its result, and what became
 * of each face and edge of the input, recorded by hand. For results no one
 * kernel maker builds (faces lifted out, then sewn to new ones), so the
 * history, colour and render-seam readers take them as they take any
 * maker.
 */
export class RecordedMaker implements ShapeMaker {
  constructor(private readonly result: TopoDS_Shape, private readonly history: BRepTools_History) {}

  Shape(): TopoDS_Shape {
    return this.result.Oriented(this.result.Orientation());
  }

  Modified(shape: TopoDS_Shape) {
    return this.history.Modified(shape);
  }

  Generated(shape: TopoDS_Shape) {
    return this.history.Generated(shape);
  }

  IsDeleted(shape: TopoDS_Shape): boolean {
    return this.history.IsRemoved(shape);
  }
}

/**
 * What a sewing must make of the surfaces it joins:
 *
 * - `surfaces`: surfaces, each checked sound. A surface stays one even
 *   where the new faces close it — a cap on a surface.
 * - `solid`: one solid, closed by the new faces; anything else is refused
 *   with `refusal` — a cap on a solid.
 * - `closed-solids`: each surface the sewing left with no rim a solid,
 *   oriented outward, the others surfaces — a fill joining the surface
 *   whose rim it fills.
 */
export type SewnClosing =
  | { kind: 'surfaces' }
  | { kind: 'solid'; refusal: BuildError }
  | { kind: 'closed-solids' };

/** New faces to sew into bodies, and what is traced through the sewing. */
export type SewRequest = {
  /**
   * The bodies whose faces and edges the sewing joins, with their colours:
   * what became of each face and edge of them is recorded, and the colours
   * are carried.
   */
  sources: readonly SourceColors[];
  /**
   * The surfaces sewn: the sources themselves, or surfaces of their faces
   * (what is left of a body once faces are taken out).
   */
  pieces: readonly Shape[];
  /** The new faces sewn in. */
  added: readonly Face[];
  /** The largest gap between two edges the sewing makes one. */
  tolerance: number;
  closing: SewnClosing;
  /** The statement's callee, which a refusal of what the sewing made leads with. */
  tool: string;
  /**
   * What became of the sources' faces and edges before the sewing — faces
   * taken out — which the sewing's own changes are added to. The caller's.
   * Absent where nothing happened to them before.
   */
  history?: BRepTools_History;
};

/** What a sewing made. Every shape in it is the caller's. */
export type Sewn = {
  /** One body per connected result, as the request's closing says. */
  bodies: BodyShape[];
  /**
   * What became of the sources' faces and edges — re-sewn (modified), or
   * taken out before (removed) — and the new faces and edges (added).
   */
  history: ShapeHistory;
  /** The sources' colours, carried onto the bodies. */
  colors: CarriedColor[];
  /** The new faces, as the bodies hold them. */
  added: Face[];
};

/**
 * Sews new faces into bodies and reads what the sewing did: the one place
 * a tool joins faces it made to bodies the scene holds — delete face's
 * caps, a fill along a surface's rim — so the history, the colours and the
 * closing into a solid are read the same for each.
 */
export class TracedSewing {
  /**
   * The request's pieces and new faces sewn into bodies
   * (`SheetOps.sewRaw`), made what the closing says, with what became of
   * every face and edge of the sources and their colours carried.
   */
  static sew(request: SewRequest): Sewn {
    const history = request.history ?? new (getOC().BRepTools_History)();
    const addedImages: TopoDS_Shape[] = [];
    let bodies: BodyShape[] = [];
    try {
      // What sewing made of each face and edge of the sources, and of each
      // new face, read while the sewing lives: a rim edge and the new face's
      // copy of it become one edge, and the faces holding them are rebuilt
      // round it.
      const { sewn, freeEdges } = SheetOps.sewRaw(
        [...request.pieces, ...request.added].map(shape => shape.getShape()),
        request.tolerance,
        sewing => {
          TracedSewing.eachKept(request.sources, history, sub => {
            if (sewing.IsModifiedSubShape(sub)) {
              const image = sewing.ModifiedSubShape(sub);
              try {
                if (!image.IsSame(sub)) {
                  history.AddModified(sub, image);
                }
              } finally {
                image.delete();
              }
            }
          });
          for (const face of request.added) {
            const raw = face.getShape();
            addedImages.push(sewing.IsModifiedSubShape(raw) ? sewing.ModifiedSubShape(raw) : raw.Oriented(raw.Orientation()));
          }
        },
      );
      bodies = TracedSewing.closed(sewn, freeEdges, request);
      const recorded = TracedSewing.recorded(request.sources, bodies, history);
      const added = bodies.flatMap(body => body.getFaces()).filter(face => addedImages.some(image => image.IsSame(face.getShape())));
      return { ...recorded, added };
    } catch (error) {
      bodies.forEach(body => body.dispose());
      throw error;
    } finally {
      Explorer.deleteAll(addedImages);
      if (!request.history) {
        history.delete();
      }
    }
  }

  /**
   * The history, colours and render seams of `bodies` against the sources,
   * read through `history`: what a face or edge became, or that it went.
   * A face or edge it does not name is in `bodies` as it was.
   */
  static recorded(sources: readonly SourceColors[], bodies: Shape[], history: BRepTools_History): { bodies: BodyShape[]; history: ShapeHistory; colors: CarriedColor[] } {
    const shapes = sources.map(source => source.shape);
    const output = ShapeOps.makeCompoundRaw(bodies.map(body => body.getShape()));
    const maker = new RecordedMaker(output, history);
    try {
      bodies.forEach(body => RenderSeams.throughHistory(body, shapes, maker));
      return {
        bodies: bodies as BodyShape[],
        history: ShapeHistoryTracker.collect(maker, shapes),
        colors: ColorTransfer.applyThroughMaker([...sources], bodies, maker),
      };
    } finally {
      output.delete();
    }
  }

  /** Calls `visit` with each face and edge of the sources that `history` does not mark removed, each handle freed after. */
  private static eachKept(sources: readonly SourceColors[], history: BRepTools_History, visit: (sub: TopoDS_Shape) => void): void {
    const oc = getOC();
    for (const { shape } of sources) {
      for (const kind of [oc.TopAbs_ShapeEnum.TopAbs_FACE, oc.TopAbs_ShapeEnum.TopAbs_EDGE] as TopAbs_ShapeEnum[]) {
        Explorer.withShapes(shape.getShape(), kind, subs => {
          for (const sub of subs) {
            if (!history.IsRemoved(sub)) {
              visit(sub);
            }
          }
        });
      }
    }
  }

  /**
   * What the sewing made, as the request's closing says it must be (see
   * {@link SewnClosing}). `sewn` is freed here.
   */
  private static closed(sewn: TopoDS_Shape, freeEdges: number, { closing, tool }: SewRequest): BodyShape[] {
    const made = ShapeFactory.adoptAll(sewn) as BodyShape[];
    const solids: BodyShape[] = [];
    try {
      if (made.some(shape => !shape.isSheet())) {
        throw new Error(`TracedSewing: sewing returned ${made.map(shape => shape.getType()).join(', ')}.`);
      }
      const sheets = made as Sheet[];
      if (closing.kind === 'solid') {
        if (sheets.length !== 1 || freeEdges > 0) {
          throw closing.refusal;
        }
        const solid = SheetOps.solidFromClosed(sheets[0]);
        sheets[0].dispose();
        return [solid];
      }
      const bodies = sheets.map(sheet => {
        if (closing.kind === 'closed-solids' && sheet.isClosed()) {
          const solid = SheetOps.solidFromClosed(sheet, tool);
          solids.push(solid);
          return solid;
        }
        requireValidSheet(sheet.getShape(), tool, 1);
        return sheet;
      });
      sheets.filter(sheet => !bodies.includes(sheet)).forEach(sheet => sheet.dispose());
      return bodies;
    } catch (error) {
      [...made, ...solids].forEach(shape => shape.dispose());
      throw error;
    }
  }

  /** Frees everything a sewing made: what a preview only checked, or a result a later refusal left unused. */
  static release(sewn: Pick<Sewn, 'bodies' | 'history' | 'colors'>): void {
    ShapeHistoryTracker.shapesOf(sewn.history).forEach(shape => shape.dispose());
    ColorTransfer.disposeCarried(sewn.colors);
    sewn.bodies.forEach(body => body.dispose());
  }
}
