import type { TopoDS_Edge, TopoDS_Face } from "ocjs-fluidcad";
import { BuildSceneObjectContext, SceneObject } from "../common/scene-object.js";
import { BuildError } from "../common/build-error.js";
import { Edge } from "../common/edge.js";
import { Face } from "../common/face.js";
import type { Shape } from "../common/shape.js";
import { Wire } from "../common/wire.js";
import type { BodyShape } from "../common/body-shape.js";
import { CurveOperand } from "../helpers/curve-operand.js";
import { FaceOperand } from "../helpers/face-operand.js";
import { liveOperandShapes, type LiveSolidOptions } from "../helpers/live-solids.js";
import { Matrix4 } from "../math/matrix4.js";
import { Plane } from "../math/plane.js";
import { Explorer } from "../oc/explorer.js";
import { FaceOps } from "../oc/face-ops.js";
import { ShapeOps } from "../oc/shape-ops.js";
import { SplitOps, type SplitCutter, type SplitKeep } from "../oc/split-ops.js";
import { mmTol } from "../units/tolerance.js";
import { CutterFromSketchEdge, type SketchEdgeCutter } from "./cutter-from-sketch-edge.js";
import { PlaneObjectBase } from "./plane-renderable-base.js";
import { ProjectedCurve } from "./projected-curve.js";
import type { Vector3d } from "../math/vector3d.js";
import { LazySelectionSceneObject } from "./lazy-scene-object.js";
import type { SplitMode, StockBody } from "./split-stock.js";

/** What a split's first argument turned out to be, once the scene is built: the cutter the kernel cuts with ({@link SplitCutter}). */
export type ResolvedCut = SplitCutter;

/** What a split cut with: a plane, a sketched curve's sheet, a surface, or a curve on the target. */
export type SplitCutKind = ResolvedCut['kind'];

/**
 * What a split names as its cut: a plane datum (an origin plane, a
 * `plane()` statement), the cutter a sketched edge seeds, or any other
 * scene object — a surface, a curve, a selection of faces or edges — that
 * stands for what it holds once built.
 */
export type SplitCut = PlaneObjectBase | CutterFromSketchEdge | SceneObject;

/**
 * How a split reads its first argument, at build time — when a selection
 * has resolved and a surface or a curve shows what it holds:
 *
 * | It holds | Cut |
 * |---|---|
 * | a plane datum, or only planar selected faces on one plane | `plane` |
 * | a sketched edge | `sheet`: the sheet it sweeps out of its sketch |
 * | a surface, a split's whole pieces (`sp.front()` of solids cut or a surface split whole, flat or not), or selected faces not all flat on one plane | `surface` |
 * | only edges (a curve, a sketch, an edge selection) | `curve` |
 *
 * Anything else — a solid, faces and edges together — is refused. Shared
 * with the split's preview, which reads the dialog's picks the same way.
 */
export class SplitCutSource {
  /** The refusal of a first argument that is no cut, at parse time or once built. */
  static readonly NOT_A_CUT = "split(): the first argument is the cut — 'xy', 'xz', 'yz', a plane() statement, a planar face selection, a sketched edge, a surface, or a curve.";

  /** How the readers of the cut name it in a refusal. */
  private static readonly LABEL = "split: the cut";

  /** Whether `cut` stands for what it holds once built, rather than for a plane datum or a sketched edge's cutter. */
  static isHeld(cut: SplitCut): boolean {
    return !(cut instanceof PlaneObjectBase) && !(cut instanceof CutterFromSketchEdge);
  }

  /**
   * The cutter the statement's cut stands for, read where the split builds:
   * a plane datum's plane, a sketched edge's plane or sheet, or what any
   * other object holds ({@link ofOperands}). A plane datum or a seed edge
   * that failed to build is refused with its own error.
   */
  static resolve(cut: SplitCut, context: BuildSceneObjectContext): ResolvedCut {
    if (cut instanceof CutterFromSketchEdge) {
      const seed = cut.getCutter();
      if (!seed) {
        throw new BuildError(cut.getError() ?? "split: the sketched edge it names did not build.");
      }
      return SplitCutSource.ofSketchEdge(seed);
    }
    if (cut instanceof PlaneObjectBase) {
      const plane = cut.getPlane();
      if (!plane) {
        throw new BuildError(cut.getError() ?? "split: the plane it names did not build.");
      }
      return { kind: 'plane', plane };
    }
    return SplitCutSource.ofOperands([cut], [], context.getSceneObjects());
  }

  /** The cutter a sketched edge seeds: the plane a line stands for, or the sheet a curve sweeps. */
  static ofSketchEdge(seed: SketchEdgeCutter): ResolvedCut {
    return seed.kind === 'plane'
      ? { kind: 'plane', plane: seed.plane }
      : { kind: 'sheet', edges: seed.edges.map(edge => edge.getShape() as TopoDS_Edge), normal: seed.normal };
  }

  /**
   * The cut `objects` and `picked` shapes stand for together, by what they
   * hold (each object read as an operand is, wherever the features since
   * left its bodies; `options` read them as of an earlier point):
   *
   * - only edges — a curve, a sketch, an edge selection, picked edges: that
   *   curve, the objects' edges in statement order then the picked ones;
   * - only faces of selections and picked faces, all flat on one plane:
   *   that plane, the first face's (a planar face selection keeps meaning
   *   an infinite plane) — unless they name whole surfaces
   *   ({@link namesSurfaces});
   * - faces and surfaces otherwise: those faces, as they are;
   * - anything else: refused ({@link NOT_A_CUT}).
   *
   * Faces of a surface or a solid are read against the bodies of `scope`,
   * as `FaceOperand` reads them.
   */
  static ofOperands(
    objects: readonly SceneObject[],
    picked: readonly Shape[],
    scope: SceneObject[],
    options?: LiveSolidOptions,
  ): ResolvedCut {
    const held = [
      ...objects.flatMap(obj => liveOperandShapes(obj, undefined, undefined, options).map(entry => entry.shape)),
      ...picked,
    ];
    if (held.length > 0 && held.every(shape => shape.isEdge() || shape.isWire())) {
      const edges = [...CurveOperand.held(objects, SplitCutSource.LABEL), ...picked.flatMap(SplitCutSource.edgesOf)];
      const view = picked.length === 0 ? SplitCutSource.viewOf(objects) : null;
      return { kind: 'curve', edges: edges.map(edge => edge.getShape() as TopoDS_Edge), ...(view ? { view } : {}) };
    }
    if (held.length > 0 && held.every(shape => shape.isFace() || shape.isSheet())) {
      const faces = [
        ...FaceOperand.faces(objects, scope, SplitCutSource.LABEL, options).map(held => held.face),
        ...(picked as Face[]),
      ];
      const plane = held.every(shape => shape.isFace()) && !SplitCutSource.namesSurfaces(objects, picked as Face[], scope, options)
        ? SplitCutSource.commonPlane(faces)
        : null;
      return plane
        ? { kind: 'plane', plane }
        : { kind: 'surface', faces: faces.map(face => face.getShape() as TopoDS_Face) };
    }
    throw new BuildError(SplitCutSource.NOT_A_CUT);
  }

  /**
   * Refuses what `cut` cannot do to `bodies`, before any body is touched —
   * the checks the build and the preview share. `named` is whether the
   * statement names its targets; `keep` the side it keeps.
   *
   * - A curve with no target: the faces it lies on are not known.
   * - A surface or a curve given solids to cut ({@link SplitOps.solidRefusal}):
   *   they divide faces, never part a solid.
   * - A side kept with a solid's faces among those divided
   *   ({@link SplitOps.keepRefusal}): removing them would open the solid.
   * - A surface cutting a body that holds it: it cannot cut itself.
   * - A curve lying nowhere on the faces of a body it is to divide
   *   ({@link SplitOps.offSurfaceRefusal}).
   */
  static refuse(
    cut: ResolvedCut,
    { mode, bodies, named, keep }: { mode: SplitMode; bodies: readonly StockBody[]; named: boolean; keep: SplitKeep },
  ): void {
    if (cut.kind === 'curve' && !named) {
      throw new BuildError("split: name the surface the curve lies on: split(curve, surface).");
    }
    if (mode === 'face' && keep !== 'both' && bodies.some(({ shape }) => shape.isSolid())) {
      throw SplitOps.keepRefusal(keep);
    }
    if (cut.kind !== 'surface' && cut.kind !== 'curve') {
      return;
    }
    if (mode === 'solid') {
      throw SplitOps.solidRefusal(cut.kind);
    }
    for (const { shape, faces, name } of bodies) {
      if (cut.kind === 'surface') {
        if (cut.faces.some(face => (shape as BodyShape).hasFace(face))) {
          throw new BuildError(`split: ${name} cannot cut itself.`);
        }
      } else {
        SplitOps.curveOn(cut.edges, (faces ?? [shape]).map(held => held.getShape()), name);
      }
    }
  }

  /**
   * The cut moved by `matrix` — how a repeated split reads a cut that stays
   * where it is and moves what it cuts with by the instance's transform. A
   * plane moves with its normal, so `front` stays the image of the
   * original's, as a datum's does. A surface's faces move with theirs (the
   * kernel turns a mirrored face so its outward normal is the image of the
   * original's). A curve's edges move, and a mirroring move also turns them
   * around: its front is tangent × the surface's normal, which a mirror
   * would flip. The moved shapes join `scratch`, the caller's to free.
   */
  static move(cut: Exclude<ResolvedCut, { kind: 'sheet' }>, matrix: Matrix4, scratch: Shape[]): ResolvedCut {
    if (cut.kind === 'plane') {
      return { kind: 'plane', plane: cut.plane.applyMatrix(matrix) };
    }
    if (cut.kind === 'surface') {
      const faces = cut.faces.map(face => {
        const moved = ShapeOps.transformRaw(face, matrix);
        const wrapped = Face.fromTopoDSFace(Explorer.toFace(moved));
        moved.delete();
        scratch.push(wrapped);
        return wrapped.getShape() as TopoDS_Face;
      });
      return { kind: 'surface', faces };
    }
    const mirrors = matrix.isMirroring();
    const edges = cut.edges.map(edge => {
      const moved = ShapeOps.transformRaw(edge, matrix);
      const typed = Explorer.toEdge(moved);
      moved.delete();
      const wrapped = Edge.fromTopoDSEdge(mirrors ? SplitCutSource.reversed(typed) : typed);
      scratch.push(wrapped);
      return wrapped.getShape() as TopoDS_Edge;
    });
    // The view moves as the edges do: the mirrored edges, turned around, seen
    // along the mirrored view keep the image of the original's front.
    return { kind: 'curve', edges: mirrors ? edges.reverse() : edges, ...(cut.view ? { view: matrix.transformDirection(cut.view) } : {}) };
  }

  /**
   * The direction the cut's curves were all laid on their surface along —
   * every object a projection along one direction — or null: curves drawn
   * or picked on the surface are seen from its outer side.
   */
  private static viewOf(objects: readonly SceneObject[]): Vector3d | null {
    const views = objects.map(object => object instanceof ProjectedCurve ? object.laidAlong : null);
    const [first] = views;
    if (!first || !views.every(view => view !== null && view.normalize().dot(first.normalize()) > 1 - 1e-9)) {
      return null;
    }
    return first.normalize();
  }

  /** `edge` run the other way, as a new handle; `edge` is freed. */
  private static reversed(edge: TopoDS_Edge): TopoDS_Edge {
    const flipped = edge.Reversed();
    try {
      return Explorer.toEdge(flipped);
    } finally {
      flipped.delete();
      edge.delete();
    }
  }

  /** A picked curve's edges: the edge itself, or a wire's edges in its walk. */
  private static edgesOf(shape: Shape): Edge[] {
    if (shape instanceof Edge) {
      return [shape];
    }
    return shape instanceof Wire ? shape.getEdges() : [];
  }

  /**
   * Whether the faces name whole surfaces, which stand for themselves —
   * finite, as a surface object does — however flat they are: a selection
   * reading a bucket of whole bodies (`sp.front()` where the split's build
   * listed whole pieces: of solids cut, or of a surface split whole), or
   * picks that are every face of each surface they lie on (a click on a
   * piece). Any other face selection names faces — a split's divided faces
   * of a solid or some faces of a surface among them — whose plane a flat
   * set stands for.
   */
  static namesSurfaces(
    objects: readonly SceneObject[],
    picked: readonly Face[],
    scope: SceneObject[],
    options?: LiveSolidOptions,
  ): boolean {
    if (objects.some(obj => obj instanceof LazySelectionSceneObject && obj.namesWholeBodies)) {
      return true;
    }
    if (picked.length === 0) {
      return false;
    }
    const bodies = FaceOperand.bodiesIn(scope, options).map(({ body }) => body as BodyShape);
    const covered = (face: Face) => picked.some(pick => pick.getShape().IsSame(face.getShape()));
    return picked.every(pick => {
      const owner = bodies.find(body => body.hasFace(pick.getShape() as TopoDS_Face));
      return !!owner && owner.isSheet() && owner.getFaces().every(covered);
    });
  }

  /** The plane every face lies flat on — the first face's — or null when one is not flat, or not on it. */
  static commonPlane(faces: readonly Face[]): Plane | null {
    const [first, ...rest] = faces.map(face => FaceOps.tryGetPlane(face));
    if (!first || rest.some(plane => !plane || !first.isCoplanarWith(plane, mmTol(1e-6), 1e-9))) {
      return null;
    }
    return first;
  }
}
