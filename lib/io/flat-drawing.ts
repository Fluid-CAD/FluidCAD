import type { TopoDS_Shape } from "ocjs-fluidcad";
import type { Edge } from "../common/edge.js";
import type { Face } from "../common/face.js";
import { getOC } from "../oc/init.js";
import { EdgeToCurve2D } from "../oc/projection/edge-to-curve2d.js";
import type { BendLine, FlatPattern } from "../oc/sheet-metal/flat-pattern.js";
import type { Plane } from "../math/plane.js";
import type { LengthUnit } from "../units/units.js";
import { withUnit } from "../units/registry.js";
import { Affine } from "./drawing/affine.js";
import { DrawingCleanup } from "./drawing/cleanup.js";
import { Curves, DRAWING_TOLERANCE_MM } from "./drawing/drawing.js";
import type { Curve2D, Drawing2D, DrawingEntity, Vec2 } from "./drawing/drawing.js";
import { FlatLayers } from "./drawing/flat-layers.js";
import type { FlatLayerRow, FlatLineKind } from "./drawing/flat-layers.js";

/**
 * A flat pattern as a 2D drawing, the way the flat pane shows it and the
 * DXF and SVG write it: seen from above, the fixed face lying on the bench
 * (decided 2026-12-10). The pattern's plane is the fixed face's, its normal
 * out of that face — into the bench — so the view looks along it from the
 * other side: its x axis reversed, its y axis kept.
 *
 * A bend whose flange rises toward the viewer is Up. That is the inverse of
 * {@link BendLine.up}, which the engine measures toward the side the fixed
 * face looks out of; {@link isUp} is the one place the view's meaning is
 * read off it.
 *
 * The drawing is moved so its lower-left corner is the origin: a laser or
 * punch program places a part by its corner.
 */
export class FlatDrawing {
  /** The plane the flat is drawn on: the pattern's, seen from above the bench. */
  static viewPlane(pattern: FlatPattern): Plane {
    return pattern.plane.reverse();
  }

  /** Whether the bend line's flange rises toward the viewer of the flat (`BEND_UP`). */
  static isUp(line: BendLine): boolean {
    return !line.up;
  }

  /**
   * Every line of the flat on its kind's layer — the faces' outer wires on
   * `outer`, their holes on `inner`, each cut on `outer` when it reaches the
   * outline and `inner` when it lies within it, the bend lines on `bend-up`
   * or `bend-down`, the tangent lines on `bend-extent` — leaving out the
   * kinds `rows` does not export, and naming each layer as `rows` say.
   */
  static of(pattern: FlatPattern, rows: readonly FlatLayerRow[], unit: LengthUnit): Drawing2D {
    const exported = new Set(rows.filter(row => row.export).map(row => row.kind));
    const tolerance = Curves.tolerance(unit, DRAWING_TOLERANCE_MM);
    const plane = FlatDrawing.viewPlane(pattern);
    const raw: DrawingEntity[] = [];
    let approximated = 0;
    const add = (kind: FlatLineKind, edges: readonly Edge[]) => {
      if (!exported.has(kind)) {
        return;
      }
      for (const edge of edges) {
        const projected = EdgeToCurve2D.convert(edge.getShape(), plane, tolerance);
        if (projected.curve) {
          raw.push({ layer: kind, curve: projected.curve });
          approximated += projected.approximated ? 1 : 0;
        }
      }
    };
    withUnit(unit, () => {
      for (const face of pattern.faces) {
        add('outer', face.getOuterWire()?.getEdges() ?? []);
        add('inner', face.getHoleWires().flatMap(wire => wire.getEdges()));
      }
      const reaching = pattern.cuts.filter(cut => FlatDrawing.reachesOutline(cut, pattern.faces, tolerance));
      add('outer', reaching);
      add('inner', pattern.cuts.filter(cut => !reaching.includes(cut)));
      add('bend-up', pattern.bendLines.filter(line => FlatDrawing.isUp(line)).map(line => line.edge));
      add('bend-down', pattern.bendLines.filter(line => !FlatDrawing.isUp(line)).map(line => line.edge));
      add('bend-extent', pattern.bendExtents);
    });

    const offset = FlatDrawing.origin(pattern, plane, tolerance);
    const moved = raw.flatMap(entity => {
      const curve = Affine.curve(Affine.translation({ x: -offset.x, y: -offset.y }), entity.curve, tolerance);
      return curve ? [{ layer: entity.layer, curve }] : [];
    });
    const entities = DrawingCleanup.run(moved, tolerance);
    const warnings = approximated > 0
      ? [`${approximated} curve${approximated === 1 ? ' was' : 's were'} approximated by polylines: the kernel could not hand them over as splines.`]
      : [];
    return {
      unit,
      entities,
      bounds: Curves.boundsOf(entities),
      warnings,
      styles: FlatLayers.styles(rows),
    };
  }

  /**
   * The lower-left corner of the flat's outline in the view plane: what the
   * drawing is moved by, whichever kinds it leaves out, so a file with the
   * outline off still lines up with one that has it.
   */
  static origin(pattern: FlatPattern, plane: Plane, tolerance: number): Vec2 {
    const curves: Curve2D[] = [];
    for (const face of pattern.faces) {
      for (const edge of face.getOuterWire()?.getEdges() ?? []) {
        const projected = EdgeToCurve2D.convert(edge.getShape(), plane, tolerance);
        if (projected.curve) {
          curves.push(projected.curve);
        }
      }
    }
    const bounds = Curves.boundsOf(curves.map(curve => ({ layer: 'outer' as const, curve })));
    return bounds ? bounds.min : { x: 0, y: 0 };
  }

  /** Whether a cut touches the outer wire of a face: then it is part of the path the sheet is cut out along. */
  private static reachesOutline(cut: Edge, faces: readonly Face[], tolerance: number): boolean {
    return faces.some(face => {
      const outer = face.getOuterWire();
      return outer !== null && FlatDrawing.distance(cut.getShape(), outer.getShape()) <= tolerance * 10;
    });
  }

  private static distance(a: TopoDS_Shape, b: TopoDS_Shape): number {
    const oc = getOC();
    const progress = new oc.Message_ProgressRange();
    const extrema = new oc.BRepExtrema_DistShapeShape(
      a, b, oc.Extrema_ExtFlag.Extrema_ExtFlag_MIN, oc.Extrema_ExtAlgo.Extrema_ExtAlgo_Grad, progress,
    );
    try {
      return extrema.IsDone() ? extrema.Value() : Infinity;
    } finally {
      extrema.delete();
      progress.delete();
    }
  }
}
