import type { Solid } from "../../common/solid.js";
import type { Face } from "../../common/face.js";
import { EdgeToCurve2D } from "../../oc/projection/edge-to-curve2d.js";
import { FaceOps } from "../../oc/face-ops.js";
import { FaceQuery } from "../../oc/face-query.js";
import { SectionCut } from "../../oc/projection/section-cut.js";
import type { SectionCutLine } from "../../oc/projection/section-cut.js";
import { Curves, DRAWING_TOLERANCE_MM, DrawingExport } from "../../io/drawing/index.js";
import type { Curve2D, Drawing2D, DrawingEntity, DrawingRegion, DrawingSource, Vec2, Vec3, ViewFrame } from "../../io/drawing/index.js";
import type { LengthUnit } from "../../units/units.js";
import { withUnit } from "../../units/registry.js";
import { BuildError } from "../../common/build-error.js";
import { ViewFrames } from "./view-frames.js";

/** Above this (cosine of the angle) a face lies in the view's plane: it is seen from the front. */
const FACING = 1 - 1e-9;

/**
 * Where a section view cuts, as its parent view has it: the cutting line's
 * points in the parent's drawing coordinates (model lengths from where the
 * model's origin is seen), and the direction the section is seen in, a unit
 * vector of the same plane. A straight cut is two points; a list, so that
 * a line with jogs is the same thing with more of them.
 */
export type SectionLine = { points: Vec2[]; sight: Vec2 };

/**
 * The drawing of a section view: the model cut along a line of its parent
 * view and seen square to the cut.
 */
export class SectionProjection {
  /**
   * The frame a section is drawn in: the parent's, folded about the
   * cutting line so that the viewer looks along `sight`. The direction of
   * the line is drawn in the section as it is drawn in the parent, so the
   * two views line up across it — a vertical line seen from the right
   * gives the frame of the parent's right view.
   */
  static frame(parent: ViewFrame, sight: Vec2): ViewFrame {
    // Along the line, with the sight to its left: then the frame comes out right-handed.
    const along: Vec2 = { x: sight.y, y: -sight.x };
    const mix = (a: Vec3, fa: number, b: Vec3, fb: number): Vec3 => SectionProjection.clean([fa * a[0] + fb * b[0], fa * a[1] + fb * b[1], fa * a[2] + fb * b[2]]);
    const line = mix(parent.x, along.x, parent.y, along.y);
    const towards = mix(parent.x, sight.x, parent.y, sight.y);
    // A direction of the paper, a·along + b·sight, shows a·(the line) + b·(the parent's normal): what was behind the line is now beside it.
    return ViewFrames.withName({
      origin: parent.origin,
      x: mix(line, along.x, parent.normal, sight.x),
      y: mix(line, along.y, parent.normal, sight.y),
      normal: [-towards[0] + 0, -towards[1] + 0, -towards[2] + 0],
    });
  }

  /** The cut in space: the parent's points lifted onto the plane through the model's origin it is drawn on. */
  static inSpace(parent: ViewFrame, line: SectionLine): SectionCutLine {
    const lift = (p: Vec2): Vec3 => [
      parent.origin[0] + p.x * parent.x[0] + p.y * parent.y[0],
      parent.origin[1] + p.x * parent.x[1] + p.y * parent.y[1],
      parent.origin[2] + p.x * parent.x[2] + p.y * parent.y[2],
    ];
    const sight = lift(line.sight).map((value, axis) => value - parent.origin[axis]) as unknown as Vec3;
    return { points: line.points.map(lift), depth: parent.normal, sight };
  }

  /**
   * One string per distinct cut, for the view cache: every number as it
   * is. A straight line is its plane — the way it is seen and how far along
   * that way it lies — so two points moved along their own line are the
   * same cut; a line with corners is its points.
   */
  static key(parent: ViewFrame, line: SectionLine): string {
    const cut = SectionProjection.inSpace(parent, line);
    const [first] = cut.points;
    const where = cut.points.length === 2
      ? [first[0] * cut.sight[0] + first[1] * cut.sight[1] + first[2] * cut.sight[2]]
      : cut.points.flat();
    return [...where, ...cut.depth, ...cut.sight].map((n) => n + 0).join(',');
  }

  /**
   * The section's drawing: the solids cut (`SectionCut`), what is left
   * projected like any view's, and the faces the cut made as `regions`.
   *
   * A curve's sources name the faces and edges of the **solids handed in**,
   * not of the cut pieces: the piece's own are traced back through the
   * cut, so a reference of the model is found in a section as in any view.
   * A line the cut made names the face the cut went through there — the
   * two lines a bore leaves name the bore's wall. The pieces themselves do
   * not outlive the call.
   *
   * Throws when the line cuts through none of the solids.
   */
  static project(solids: readonly Solid[], parent: ViewFrame, line: SectionLine, options: { unit: LengthUnit; hiddenLines: boolean }): Drawing2D {
    const frame = SectionProjection.frame(parent, line.sight);
    const plane = ViewFrames.plane(frame);
    const { unit, hiddenLines } = options;
    return withUnit(unit, () => {
      const cut = SectionCut.cut(solids, SectionProjection.inSpace(parent, line));
      try {
        const facing = cut.cutFaces.filter(({ face }) => SectionProjection.faces(face, frame));
        if (facing.length === 0) {
          throw new BuildError(
            "sectionView(): the cutting line does not pass through the model.",
            "Move it with .through(...) to where the part is.",
          );
        }
        const drawing = DrawingExport.fromView(
          cut.solids.map((solid) => ({ shape: solid.getShape(), renderSeams: solid.getRenderSeams() })),
          { view: plane, unit, hiddenLines, tangentEdges: true, sources: true, lineClasses: true },
        );
        const traced = (source: DrawingSource): DrawingSource[] => {
          if (source.sub.type === 'face') {
            const face = cut.faces[source.body]?.[source.sub.index];
            return face ? [{ ...face, ...(source.ambiguous ? { ambiguous: true as const } : {}) }] : [];
          }
          return (cut.edges[source.body]?.[source.sub.index] ?? []).map((edge) => ({ ...edge, ...(source.ambiguous ? { ambiguous: true as const } : {}) }));
        };
        const entities = drawing.entities.map((entity): DrawingEntity => {
          const sources: DrawingSource[] = [];
          for (const source of (entity.sources ?? []).flatMap(traced)) {
            if (!sources.some((known) => known.body === source.body && known.sub.type === source.sub.type && known.sub.index === source.sub.index)) {
              sources.push(source);
            }
          }
          return { layer: entity.layer, curve: entity.curve, sources };
        });

        const tolerance = Curves.tolerance(unit, DRAWING_TOLERANCE_MM);
        const loop = (edges: readonly { getShape(): Parameters<typeof EdgeToCurve2D.convert>[0] }[]): Curve2D[] =>
          edges.flatMap((edge) => {
            const { curve } = EdgeToCurve2D.convert(edge.getShape(), plane, tolerance);
            return curve ? [curve] : [];
          });
        const regions: DrawingRegion[] = facing.flatMap(({ face, body }) => {
          const outer = loop(face.getOuterWire()?.getEdges() ?? []);
          return outer.length === 0 ? [] : [{ outer, holes: face.getHoleWires().map((wire) => loop(wire.getEdges())).filter((hole) => hole.length > 0), body }];
        });
        return { ...drawing, entities, regions };
      } finally {
        cut.dispose();
      }
    });
  }

  /** Whether a face the cut made is seen from the front: a flat face in the view's plane. Another — the step of a jogged line — is seen edge-on and hatched by nobody. */
  private static faces(face: Face, frame: ViewFrame): boolean {
    if (!FaceQuery.isPlanarFace(face)) {
      return false;
    }
    const normal = FaceOps.calculateNormal(face).normalize();
    return Math.abs(normal.x * frame.normal[0] + normal.y * frame.normal[1] + normal.z * frame.normal[2]) >= FACING;
  }

  /** A direction without the rounding a fold leaves: an axis stays an axis. */
  private static clean(v: Vec3): Vec3 {
    const one = (n: number) => (Math.abs(n) < 1e-12 ? 0 : Math.abs(Math.abs(n) - 1) < 1e-12 ? Math.sign(n) : n);
    return [one(v[0]), one(v[1]), one(v[2])];
  }
}
