import type { BRepOffsetAPI_DraftAngle, TopAbs_ShapeEnum, TopoDS_Face, TopoDS_Shape } from "ocjs-fluidcad";
import { getOC } from "./init.js";
import { Convert } from "./convert.js";
import { Shape } from "../common/shape.js";
import { Face } from "../common/face.js";
import { Explorer } from "./explorer.js";
import { FaceOps } from "./face-ops.js";
import { ShapeFactory } from "../common/shape-factory.js";
import { ShapeOps } from "./shape-ops.js";
import { Vector3d } from "../math/vector3d.js";
import { Plane } from "../math/plane.js";
import { Point } from "../math/point.js";
import { ShapeHistory, ShapeHistoryTracker } from "../common/shape-history-tracker.js";

export type DraftResult = {
  shape: Shape;
  /** Maker history against the input solid — the caller records provenance. */
  history: ShapeHistory;
};

/**
 * What a draft tilts its faces about, as far as the statement says it:
 * whatever is left out is worked out from the drafted faces of each solid
 * (see {@link DraftOps.frameOf}).
 */
export type DraftReference = {
  /**
   * The neutral plane: the draft hinges where each face crosses it, so that
   * line of the face stays where it is. Its normal is the pull direction
   * unless `pull` gives another.
   */
  neutral?: Plane;
  /** The pull direction: the faces tilt by the angle away from it. */
  pull?: Vector3d;
};

/** The pull direction and the neutral plane one solid's draft uses, resolved. */
export type DraftFrame = { pull: Vector3d; neutral: Plane };

export class DraftOps {
  /** Two directions closer than this (as a sine or a cosine) count as parallel or perpendicular. */
  private static readonly ANGULAR_TOLERANCE = 1e-6;

  static applyDraft(solid: Shape, faceRaws: TopoDS_Shape[], angle: number, reference: DraftReference = {}): DraftResult | null {
    return DraftOps.withDraft(solid, faceRaws, angle, reference, (draftMaker) => {
      const result = draftMaker.Shape();
      const history = ShapeHistoryTracker.collect(draftMaker, [solid]);
      return { shape: ShapeFactory.fromShape(result), history };
    });
  }

  /**
   * The faces a draft tilts: what `applyDraft` makes of the given faces of
   * `solid`, as the drafted solid holds them — a preview draws them and
   * nothing else, so the faces the draft leaves alone don't cover the
   * model. Null when none of the faces is the solid's. Every face returned
   * is the caller's to free; the drafted solid itself is freed here.
   */
  static draftedFaces(solid: Shape, faceRaws: TopoDS_Shape[], angle: number, reference: DraftReference = {}): Face[] | null {
    const oc = getOC();
    return DraftOps.withDraft(solid, faceRaws, angle, reference, (draftMaker, drafted) => {
      // The draft reports a tilted face as generated from the one it tilts;
      // modified is read too, for whatever the kernel reports that way.
      const images = drafted.flatMap(face => [
        ...ShapeOps.shapeListToArray(draftMaker.Generated(face)),
        ...ShapeOps.shapeListToArray(draftMaker.Modified(face)),
      ]);
      const result = draftMaker.Shape();
      try {
        return Explorer.findShapes(result, oc.TopAbs_ShapeEnum.TopAbs_FACE as TopAbs_ShapeEnum)
          .filter(face => images.some(image => image.IsSame(face)))
          .map(face => Face.fromTopoDSFace(Explorer.toFace(face)));
      } finally {
        for (const image of images) {
          image.delete();
        }
        result.delete();
      }
    });
  }

  /**
   * The pull direction and the neutral plane a draft of `faces` — the
   * drafted faces of one solid — uses, `reference` filling what the
   * statement gave:
   *
   * - **Pull direction.** `reference.pull`; else the normal of
   *   `reference.neutral`; else the one inferred from the faces
   *   ({@link inferPull}).
   * - **Neutral plane.** `reference.neutral`; else the plane perpendicular
   *   to the pull direction at the lowest reach of the drafted faces along
   *   it — the root of a rib standing on a plate, not the plate's underside.
   *   For faces that span their solid (a box's sides) that is the bottom of
   *   the solid.
   */
  static frameOf(faces: TopoDS_Face[], reference: DraftReference = {}): DraftFrame {
    const pull = (reference.pull ?? reference.neutral?.normal ?? DraftOps.inferPull(faces)).normalize();
    if (reference.neutral) {
      return { pull, neutral: reference.neutral };
    }
    const along = Plane.fromPointAndNormal(new Point(0, 0, 0), pull);
    let lowest = Infinity;
    for (const face of faces) {
      lowest = Math.min(lowest, ShapeOps.extentAlongRaw(face, along).min);
    }
    const foot = pull.multiply(lowest);
    return { pull, neutral: Plane.fromPointAndNormal(new Point(foot.x, foot.y, foot.z), pull) };
  }

  /**
   * The pull direction a draft of `faces` takes when the statement names
   * none: the direction the faces were swept along, as far as they say it.
   *
   * 1. A cylindrical (or conical) face gives its axis — the first such face.
   * 2. Else two planar faces that are not parallel give the one direction
   *    both contain: the cross product of their normals. It is taken only
   *    when every other planar face drafted contains it too; faces that
   *    share no direction (walls already tapered, say) fall through to 3.
   * 3. Else +Z — which is what one planar face, or several parallel ones,
   *    get whenever they stand nearer to vertical than to horizontal. A
   *    planar face (or parallel ones) lying nearer to horizontal cannot be
   *    drafted about Z, and is pulled along +Y instead.
   *
   * A direction found by 1 or 2 only has a line to stand on, so it is
   * turned to point along its dominant world component: the component of
   * the largest magnitude comes out positive (Z, then Y, then X winning a
   * tie) — a model standing on the XY plane is pulled along +Z, one
   * standing on XZ along +Y.
   */
  static inferPull(faces: TopoDS_Face[]): Vector3d {
    const tolerance = DraftOps.ANGULAR_TOLERANCE;
    const normals: Vector3d[] = [];
    for (const face of faces) {
      const axis = FaceOps.axialSurfaceAxis(face);
      if (axis) {
        return DraftOps.dominantPositive(axis.direction.normalize());
      }
      const plane = FaceOps.tryGetPlane(face);
      if (plane) {
        normals.push(plane.normal.normalize());
      }
    }
    if (normals.length === 0) {
      return Vector3d.unitZ();
    }

    const first = normals[0];
    const other = normals.find(normal => first.cross(normal).length() > tolerance);
    if (!other) {
      // One planar direction: +Z while it can tilt the face, else +Y.
      return Math.abs(first.z) > Math.SQRT1_2 ? Vector3d.unitY() : Vector3d.unitZ();
    }
    const shared = first.cross(other).normalize();
    if (normals.some(normal => Math.abs(normal.dot(shared)) > tolerance)) {
      return Vector3d.unitZ();
    }
    return DraftOps.dominantPositive(shared);
  }

  /** `direction` or its negation: the one whose component of the largest magnitude is positive — Z, then Y, then X winning a tie. */
  private static dominantPositive(direction: Vector3d): Vector3d {
    let dominant = 0;
    for (const component of [direction.z, direction.y, direction.x]) {
      if (Math.abs(component) > Math.abs(dominant) + DraftOps.ANGULAR_TOLERANCE) {
        dominant = component;
      }
    }
    return dominant < 0 ? direction.negate() : direction;
  }

  /**
   * Draft `solid`'s faces that are among `faceRaws` by `angle` about the
   * neutral plane, pulling along the pull direction — both as
   * {@link frameOf} resolves them from `reference` and the drafted faces —
   * and hand the built maker to `read` with the faces it drafted. A positive
   * angle flares the faces outward along the pull direction. Null when none
   * of the faces is the solid's; throws when the draft fails.
   */
  private static withDraft<T>(
    solid: Shape,
    faceRaws: TopoDS_Shape[],
    angle: number,
    reference: DraftReference,
    read: (draftMaker: BRepOffsetAPI_DraftAngle, drafted: TopoDS_Face[]) => T,
  ): T | null {
    const oc = getOC();
    const solidRaw = solid.getShape();

    const drafted: TopoDS_Face[] = [];
    const explorer = new oc.TopExp_Explorer(
      solidRaw,
      oc.TopAbs_ShapeEnum.TopAbs_FACE,
      oc.TopAbs_ShapeEnum.TopAbs_SHAPE
    );
    while (explorer.More()) {
      const currentShape = explorer.Current();
      if (faceRaws.some(sel => sel.IsSame(currentShape))) {
        drafted.push(oc.TopoDS.Face(currentShape));
      }
      explorer.Next();
    }
    explorer.delete();

    if (drafted.length === 0) {
      return null;
    }

    const frame = DraftOps.frameOf(drafted, reference);
    const [dir, disposeDir] = Convert.toGpDir(frame.pull);
    const [pln, disposePln] = Convert.toGpPln(frame.neutral);

    try {
      const draftMaker = new oc.BRepOffsetAPI_DraftAngle(solidRaw);
      try {
        for (const face of drafted) {
          draftMaker.Add(face, dir, -angle, pln, true);
        }

        const progress = new oc.Message_ProgressRange();
        draftMaker.Build(progress);
        progress.delete();

        if (!draftMaker.IsDone()) {
          throw new Error("Failed to apply draft angle.");
        }

        return read(draftMaker, drafted);
      } finally {
        draftMaker.delete();
      }
    } finally {
      disposeDir();
      disposePln();
    }
  }
}
