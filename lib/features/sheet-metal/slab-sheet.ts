import type { TopoDS_Face } from "ocjs-fluidcad";
import type { Face } from "../../common/face.js";
import type { SceneObject } from "../../common/scene-object.js";
import type { Solid } from "../../common/solid.js";
import type { Vector3d } from "../../math/vector3d.js";
import { FaceOps } from "../../oc/face-ops.js";
import { FaceQuery } from "../../oc/face-query.js";
import { ShapeProps } from "../../oc/props.js";
import { SheetModel } from "./sheet-model.js";

/** Why a body is no plain slab, in words for the user, with the faces that say so. */
export type SlabRefusal = {
  /** What is in the way: a face that is not square to the sheet, a taper, a step, or a body longer through than across (a bar). */
  cause: 'no-flat-face' | 'curved' | 'tapered' | 'stepped' | 'bar';
  message: string;
  hint: string;
  /** The faces of the body in the way, for the viewer to show; empty when the whole body is. */
  faces: Face[];
};

/** A flat face of the body, read once: the way it faces, a point of its plane, and its area. */
type FlatFace = { face: Face; normal: Vector3d; origin: Vector3d; area: number };

/** The flat faces lying in one plane and facing one way. */
type Level = { faces: Face[]; normal: Vector3d; height: number; area: number };

/**
 * Plain slabs: flat plates of one thickness that no sheet metal tool built
 * — an extruded panel, a laser-cut part of an assembly, an imported plate.
 * Such a body is a sheet with no bend, and its flat pattern is its outline
 * with its holes.
 *
 * A body is a slab when it has two flat sides, parallel, and every other
 * face runs square between them: the wall a cut straight through the plate
 * leaves, whatever its outline (a notch, a finger joint, a hole, a rounded
 * corner). The sides are told by size: the plane holding the most flat
 * area is one side, and the faces looking the other way are the other. So
 * a tapered plate is not read as a thick slab standing on its edge, and a
 * bracket bent from a plate is not read as a slab along its bend line.
 * The thickness is the distance between the two sides. A body thicker
 * than its sides are wide — a rod, a standoff, a bar cut to length — has
 * the same faces as a plate and is no sheet: it is refused by its
 * proportions, so the bolts and spacers of an assembly are not listed
 * among its panels.
 *
 * Everything is read off the solid's faces as they stand; nothing is kept.
 */
export class SlabSheets {
  /**
   * How far two directions may be from parallel, or from square, and still
   * count as it: the sine of the angle — unit: dimensionless. Loose enough
   * for a plate that went through a STEP file.
   */
  private static readonly ANGLE = 1e-6;

  /** How far apart two flat faces may lie and still be in one plane — unit: the model's length. */
  private static readonly LEVEL = 1e-6;

  /** How much the areas of the two sides may differ, as a share of the larger — unit: dimensionless. */
  private static readonly SAME_AREA = 1e-6;

  static isRefusal(answer: SheetModel | SlabRefusal): answer is SlabRefusal {
    return 'cause' in answer;
  }

  /**
   * The sheet model of `solid` as a plain slab — one wall, no bend, the
   * thickness found — or why it is not one. `maker` is the feature the
   * model names as the wall's: the one that made the body.
   */
  static of(solid: Solid, maker: SceneObject): SheetModel | SlabRefusal {
    const faces = solid.getFaces();
    const flat: FlatFace[] = [];
    for (const face of faces) {
      const plane = FaceOps.tryGetPlane(face);
      if (plane) {
        flat.push({ face, normal: plane.normal.normalize(), origin: plane.origin.toVector3d(), area: ShapeProps.surfaceArea(face.getShape()) });
      }
    }
    const top = SlabSheets.largestLevel(flat);
    if (!top) {
      return {
        cause: 'no-flat-face',
        message: "This body is not a flat sheet: it has no flat face.",
        hint: SlabSheets.WHAT_A_SLAB_IS,
        faces: [],
      };
    }
    const along = top.normal;
    const facing = (item: FlatFace) => item.normal.dot(along);
    const isSide = (item: FlatFace) => Math.abs(facing(item)) <= SlabSheets.ANGLE;
    const isUp = (item: FlatFace) => facing(item) >= 1 - SlabSheets.ANGLE;
    const isDown = (item: FlatFace) => facing(item) <= -1 + SlabSheets.ANGLE;

    // A curved face that does not run straight through the plate: a bend, a rounded edge, a countersink.
    const flatFaces = new Set(flat.map(item => item.face));
    const curved = faces.filter(face => !flatFaces.has(face) && !FaceOps.runsAlongRaw(face.getShape() as TopoDS_Face, along, SlabSheets.ANGLE));
    if (curved.length > 0) {
      const bent = curved.some(face => FaceQuery.forBuilding.surfaceType(face) === 'cylinder');
      return {
        cause: 'curved',
        message: bent
          ? "This body is not a flat sheet: it has rounded faces that do not run straight through it, as a bend or a rounded edge has."
          : "This body is not a flat sheet: it has curved faces that do not run straight through it, as a countersink or a domed face has.",
        hint: "A bent part unfolds when it is built with sheet metal tools: start it with tab() or contourFlange(). A flat plate is cut square through: take the fillet or the countersink off it.",
        faces: curved,
      };
    }

    // A flat face that neither lies in the sheet nor runs square through it: the plate tapers, or an edge is chamfered.
    const tilted = flat.filter(item => !isSide(item) && !isUp(item) && !isDown(item)).map(item => item.face);
    const below = SlabSheets.levelsOf(flat.filter(isDown), along);
    if (tilted.length > 0 || below.length === 0) {
      return {
        cause: 'tapered',
        message: tilted.length > 0
          ? "This body is not a flat sheet: a face is tilted against its largest flat face, as a taper, a draft or a chamfer is, so it has no single thickness."
          : "This body is not a flat sheet: no flat face lies opposite its largest one, so it has no single thickness.",
        hint: SlabSheets.WHAT_A_SLAB_IS,
        faces: tilted,
      };
    }

    // Flat faces at more than one height on a side: a step, or a pocket that is not cut through.
    const above = SlabSheets.levelsOf(flat.filter(isUp), along);
    if (above.length > 1 || below.length > 1) {
      const bottom = SlabSheets.largest(below);
      const stepped = [...above.filter(level => level !== SlabSheets.largest(above)), ...below.filter(level => level !== bottom)]
        .flatMap(level => level.faces);
      return {
        cause: 'stepped',
        message: "This body is not a flat sheet: it has a step or a pocket, so more than one thickness.",
        hint: "Cut a pocket through the whole plate, or make the stepped piece a part of its own: a slab has one thickness.",
        faces: stepped,
      };
    }

    const bottom = below[0];
    const thickness = above[0].height - bottom.height;
    if (!(thickness > SlabSheets.LEVEL) || Math.abs(above[0].area - bottom.area) > SlabSheets.SAME_AREA * Math.max(above[0].area, bottom.area)) {
      return {
        cause: 'tapered',
        message: "This body is not a flat sheet: its two flat sides do not have the same outline.",
        hint: SlabSheets.WHAT_A_SLAB_IS,
        faces: [...above[0].faces, ...bottom.faces],
      };
    }

    // Thicker than a square of the side's area is wide: a bar on end, not a sheet. A cube is still a slab.
    if (thickness * thickness > above[0].area * (1 + SlabSheets.SAME_AREA)) {
      return {
        cause: 'bar',
        message: "This body is not a flat sheet: it is thicker between its two flat faces than those faces are wide, as a rod, a bar or a standoff is.",
        hint: "A plain slab is cut from a sheet, so it is thinner than it is wide.",
        faces: [],
      };
    }

    const skin = new Set<Face>([...above[0].faces, ...bottom.faces]);
    const [sideA, sideB] = SlabSheets.liesOnBench(above[0].normal) ? [above[0].faces, bottom.faces] : [bottom.faces, above[0].faces];
    return SheetModel.slab({ solid, maker, thickness, sideA, sideB, rim: faces.filter(face => !skin.has(face)) });
  }

  private static readonly WHAT_A_SLAB_IS = "A plain slab is a flat plate of one thickness, cut square through: two parallel flat sides, and every edge face square to them.";

  /**
   * The flat faces grouped by the plane they lie in and the way they face
   * along `along`, each group with its height along it and its area.
   */
  private static levelsOf(faces: readonly FlatFace[], along: Vector3d): Level[] {
    const levels: Level[] = [];
    for (const item of faces) {
      const height = item.origin.dot(along);
      const level = levels.find(candidate => Math.abs(candidate.height - height) <= SlabSheets.LEVEL);
      if (level) {
        level.faces.push(item.face);
        level.area += item.area;
      } else {
        levels.push({ faces: [item.face], normal: item.normal, height, area: item.area });
      }
    }
    return levels;
  }

  /** The level holding the most area; of two that hold the same, the first. */
  private static largest(levels: readonly Level[]): Level {
    return levels.reduce((best, level) => (level.area > best.area ? level : best));
  }

  /**
   * Of every plane the body has flat faces in, the one holding the most
   * area: one side of the sheet, if the body is one. Null for a body with
   * no flat face.
   */
  private static largestLevel(flat: readonly FlatFace[]): Level | null {
    const directions: Vector3d[] = [];
    for (const item of flat) {
      if (!directions.some(direction => direction.dot(item.normal) >= 1 - SlabSheets.ANGLE)) {
        directions.push(item.normal);
      }
    }
    const levels = directions.flatMap(direction =>
      SlabSheets.levelsOf(flat.filter(item => item.normal.dot(direction) >= 1 - SlabSheets.ANGLE), direction));
    return levels.length > 0 ? SlabSheets.largest(levels) : null;
  }

  /**
   * Whether the side facing `normal` is the one to lay on the bench, so
   * the flat is drawn as the plate is usually looked at: from above when
   * it has any tilt towards z, else from the front (−y), else from the
   * right (+x). The side on the bench faces away from the viewer.
   */
  private static liesOnBench(normal: Vector3d): boolean {
    if (Math.abs(normal.z) > SlabSheets.ANGLE) {
      return normal.z < 0;
    }
    if (Math.abs(normal.y) > SlabSheets.ANGLE) {
      return normal.y > 0;
    }
    return normal.x < 0;
  }
}
