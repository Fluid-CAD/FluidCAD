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
import type { ViewPiece } from "./view.js";

/** Above this (cosine of the angle) a face lies in the view's plane: it is seen from the front. */
const FACING = 1 - 1e-9;

/**
 * Where a section view cuts, as its parent view has it: the cutting line's
 * points in the parent's drawing coordinates (model lengths from where the
 * model's origin is seen), and the direction the section is seen in, a unit
 * vector of the same plane. A straight cut is two points; a list, so that
 * a line with jogs is the same thing with more of them.
 */
export type SectionLine = {
  points: Vec2[];
  sight: Vec2;
  /**
   * `'half'`: two points, and only what lies beyond the first towards the
   * second is cut — the rest of the model stays whole. `'unfolded'`: every
   * stretch of the line cuts, each seen square to itself, and the pictures
   * are laid side by side along the first stretch — `sight` is the first
   * stretch's. Without it: a full cut, and a line with corners is a stepped
   * one, seen along `sight` throughout.
   */
  kind?: 'half' | 'unfolded';
};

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
    return SectionProjection.folded(parent, sight, sight, 0);
  }

  /**
   * The parent's frame folded about a line seen along `sight`, drawn as a
   * fold seen along `drawn` would be — the same for a plain fold — and
   * moved `shift` along the line. A stretch of an unfolded section is
   * folded about itself and drawn as the first stretch is.
   */
  private static folded(parent: ViewFrame, sight: Vec2, drawn: Vec2, shift: number): ViewFrame {
    // Along the line, with the sight to its left: then the frame comes out right-handed.
    const along: Vec2 = { x: sight.y, y: -sight.x };
    const paper: Vec2 = { x: drawn.y, y: -drawn.x };
    const mix = (a: Vec3, fa: number, b: Vec3, fb: number): Vec3 => SectionProjection.clean([fa * a[0] + fb * b[0], fa * a[1] + fb * b[1], fa * a[2] + fb * b[2]]);
    const line = mix(parent.x, along.x, parent.y, along.y);
    const towards = mix(parent.x, sight.x, parent.y, sight.y);
    // A direction of the paper, a·along + b·sight, shows a·(the line) + b·(the parent's normal): what was behind the line is now beside it.
    return ViewFrames.withName({
      origin: shift === 0 ? parent.origin : [parent.origin[0] - shift * line[0], parent.origin[1] - shift * line[1], parent.origin[2] - shift * line[2]],
      x: mix(line, paper.x, parent.normal, drawn.x),
      y: mix(line, paper.y, parent.normal, drawn.y),
      normal: [-towards[0] + 0, -towards[1] + 0, -towards[2] + 0],
    });
  }

  /**
   * The stretches of an unfolded section: for each, the two points it runs
   * between, the direction it is seen in, and the piece of the view it
   * makes — the frame it is drawn in, folded about the stretch itself and
   * moved along so that it carries on where the stretch before it ended,
   * and the part of the model it shows.
   */
  static stretches(parent: ViewFrame, line: SectionLine): { ends: [Vec2, Vec2]; sight: Vec2; piece: ViewPiece }[] {
    const { points } = line;
    const lift = (v: Vec2): Vec3 => [v.x * parent.x[0] + v.y * parent.y[0], v.x * parent.x[1] + v.y * parent.y[1], v.x * parent.x[2] + v.y * parent.y[2]];
    const runs = points.slice(1).map((point, index): Vec2 => {
      const [dx, dy] = [point.x - points[index].x, point.y - points[index].y];
      const length = Math.hypot(dx, dy);
      return { x: dx / length, y: dy / length };
    });
    // The first stretch is seen to its left, or to its right: so is every other.
    const side = Math.sign(-runs[0].y * line.sight.x + runs[0].x * line.sight.y) || 1;
    const sights = runs.map((run): Vec2 => ({ x: -run.y * side + 0, y: run.x * side + 0 }));
    let shift = 0;
    return runs.map((run, index) => {
      const sight = sights[index];
      const along: Vec2 = { x: sight.y, y: -sight.x };
      if (index > 0) {
        const before: Vec2 = { x: sights[index - 1].y, y: -sights[index - 1].x };
        const corner = points[index];
        shift += corner.x * (before.x - along.x) + corner.y * (before.y - along.y);
      }
      const reach = (point: Vec2) => point.x * run.x + point.y * run.y;
      return {
        ends: [points[index], points[index + 1]] as [Vec2, Vec2],
        sight,
        piece: {
          frame: SectionProjection.folded(parent, sight, sights[0], shift),
          origin: parent.origin,
          along: lift(run),
          from: index === 0 ? null : reach(points[index]),
          to: index === runs.length - 1 ? null : reach(points[index + 1]),
        },
      };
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
    return { points: line.points.map(lift), depth: parent.normal, sight, ...(line.kind === 'half' ? { half: true } : {}) };
  }

  /**
   * One string per distinct cut, for the view cache: every number as it
   * is. A straight line is its plane — the way it is seen and how far along
   * that way it lies — so two points moved along their own line are the
   * same cut; a line with corners is its corners and the way it runs to
   * and from them; a half section also where its cut starts.
   */
  static key(parent: ViewFrame, line: SectionLine): string {
    const cut = SectionProjection.inSpace(parent, line);
    const [first] = cut.points;
    const numbers = (values: number[]) => values.map((n) => n + 0).join(',');
    if (cut.points.length === 2 && line.kind === undefined) {
      return numbers([first[0] * cut.sight[0] + first[1] * cut.sight[1] + first[2] * cut.sight[2], ...cut.depth, ...cut.sight]);
    }
    // The ends of a line only say which way its first and last stretch run: moved along them, the cut is the same.
    const way = (from: readonly number[], to: readonly number[]): number[] => {
      const length = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
      return [0, 1, 2].map((axis) => SectionProjection.clean([(to[axis] - from[axis]) / length, 0, 0])[0]);
    };
    const last = cut.points.length - 1;
    const where = [
      ...(line.kind === 'half' ? first : []),
      ...way(first, cut.points[1]),
      ...cut.points.slice(1, last).flat(),
      ...way(cut.points[last - 1], cut.points[last]),
    ];
    return `${line.kind ?? 'stepped'}:${numbers([...where, ...cut.depth, ...cut.sight])}`;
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
    const { unit } = options;
    return withUnit(unit, () => {
      const cuts = line.kind === 'unfolded'
        ? SectionProjection.stretches(parent, line).map((stretch, index, all) => ({
          frame: stretch.piece.frame,
          cut: { ...SectionProjection.inSpace(parent, { points: stretch.ends, sight: stretch.sight }), keep: { from: index > 0, to: index < all.length - 1 } },
        }))
        : [{ frame: SectionProjection.frame(parent, line.sight), cut: SectionProjection.inSpace(parent, line) }];
      const pieces = cuts.map(({ frame, cut }) => SectionProjection.piece(solids, frame, cut, options));
      if (pieces.every((piece) => piece.regions.length === 0)) {
        throw new BuildError(
          "sectionView(): the cutting line does not pass through the model.",
          "Move it with .through(...) to where the part is.",
        );
      }
      if (pieces.length === 1) {
        return pieces[0];
      }
      // Side by side: each piece fills its own stretch of the paper.
      const entities = pieces.flatMap((piece) => piece.entities);
      return {
        ...pieces[0],
        entities,
        bounds: Curves.boundsOf(entities),
        warnings: [...new Set(pieces.flatMap((piece) => piece.warnings))],
        regions: pieces.flatMap((piece) => piece.regions),
      };
    });
  }

  /**
   * One cut and what is left of the solids, drawn in `frame`; to be called
   * with the unit current. The lines of a face the cut made that is not
   * seen from the front — the step of a stepped line, the end of a half
   * section's cut, the border between two stretches of an unfolded one —
   * are left out: such a face is where the cut turns, not an edge of the
   * part.
   */
  private static piece(solids: readonly Solid[], frame: ViewFrame, line: SectionCutLine, options: { unit: LengthUnit; hiddenLines: boolean }): Drawing2D & { regions: DrawingRegion[] } {
    const plane = ViewFrames.plane(frame);
    const { unit, hiddenLines } = options;
    const cut = SectionCut.cut(solids, line);
    try {
      const facing = cut.cutFaces.filter(({ face }) => SectionProjection.faces(face, frame));
      if (cut.solids.length === 0) {
        return { unit, entities: [], bounds: null, warnings: [], regions: [] };
      }
      const drawing = DrawingExport.fromView(
        cut.solids.map((solid) => ({ shape: solid.getShape(), renderSeams: solid.getRenderSeams() })),
        { view: plane, unit, hiddenLines, tangentEdges: true, sources: true, lineClasses: true },
      );
      const turns = new Set<string>();
      for (const made of cut.cutFaces) {
        if (!facing.includes(made)) {
          made.edges.forEach((edge) => turns.add(`${made.solid}:${edge}`));
        }
      }
      const traced = (source: DrawingSource): DrawingSource[] => {
        if (source.sub.type === 'face') {
          const face = cut.faces[source.body]?.[source.sub.index];
          return face ? [{ ...face, ...(source.ambiguous ? { ambiguous: true as const } : {}) }] : [];
        }
        return (cut.edges[source.body]?.[source.sub.index] ?? []).map((edge) => ({ ...edge, ...(source.ambiguous ? { ambiguous: true as const } : {}) }));
      };
      const kept = turns.size === 0 ? drawing.entities : drawing.entities.filter((entity) => {
        const from = entity.sources ?? [];
        // A line of a turn alone: its edges, and the face itself, which is seen edge-on.
        const turn = (source: DrawingSource) => (source.sub.type === 'edge'
          ? turns.has(`${source.body}:${source.sub.index}`)
          : cut.faces[source.body]?.[source.sub.index] === null);
        return from.length === 0 || !from.every(turn);
      });
      const entities = kept.map((entity): DrawingEntity => {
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
      return { ...drawing, entities, ...(turns.size === 0 ? {} : { bounds: Curves.boundsOf(entities) }), regions };
    } finally {
      cut.dispose();
    }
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
