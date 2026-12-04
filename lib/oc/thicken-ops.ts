import type { TopAbs_ShapeEnum, TopoDS_Shape } from "ocjs-fluidcad";
import { getOC } from "./init.js";
import { EdgeOps } from "./edge-ops.js";
import { Explorer } from "./explorer.js";
import { KernelTraps } from "./kernel-traps.js";
import { OffsetOps, type OffsetSheetResult } from "./offset-ops.js";
import { ShapeProps } from "./props.js";
import { SheetOps } from "./sheet-ops.js";
import { requireValidSolid } from "./solid-validation.js";
import { BuildError } from "../common/build-error.js";
import { ShapeFactory } from "../common/shape-factory.js";
import { Face } from "../common/face.js";
import type { Edge } from "../common/edge.js";
import type { Sheet } from "../common/sheet.js";
import type { Solid } from "../common/solid.js";

/** A surface given a thickness: the solid, and its faces by where they lie. */
export type ThickenResult = {
  solid: Solid;
  /** The faces on the side the thickening starts from: the surface's own, or for a symmetric one the faces at −thickness/2. */
  startFaces: Face[];
  /** The faces on the offset side. */
  endFaces: Face[];
  /** The wall between the two rims. */
  sideFaces: Face[];
};

/**
 * Gives surfaces a thickness: every face of a sheet moved along its normal
 * by the thickness (positive the way the normal points), the space between
 * the sheet and its offset closed into a solid by a wall round the rim.
 * Faces that meet smoothly are offset each on its own; where faces meet at
 * a sharp edge, the offset faces are extended or trimmed to meet again.
 */
export class ThickenOps {

  /**
   * How far the solid's volume may stray from the slab it should be — the
   * thickness times the mean of its start and end areas — before it is
   * taken for a wall the kernel collapsed or a face it turned inside out:
   * a factor each way.
   */
  private static readonly VOLUME_FACTOR = 2;

  /**
   * `sheet` thickened by `thickness`: along its faces' normals for a
   * positive one, against them for a negative one, or with `symmetric` half
   * of it to each side. Each refusal is a `BuildError` in the tool's words:
   * a zero thickness; a closed sheet, which has no rim to build a wall
   * round; a thickness that reaches past the sheet's tightest bend on a
   * side it grows to, where the offset would fold over itself
   * ({@link SheetOps.folds}); and a result that is no sound solid
   * whose volume fits the thickness. The sheet is left as it was.
   */
  static thicken(sheet: Sheet, thickness: number, symmetric: boolean): ThickenResult {
    if (thickness === 0) {
      throw ThickenOps.zeroRefusal();
    }
    if (sheet.isClosed()) {
      throw new BuildError(
        "thicken: the surface is closed, so thickening it would enclose a void.",
        "To make it a solid body, this needs a tool that is not available yet.",
      );
    }
    if (SheetOps.folds(sheet, thickness, symmetric)) {
      throw new BuildError(
        "thicken: the thickness is larger than the surface's tightest bend allows on this side.",
        "Use a smaller thickness, the other side, or .symmetric().",
      );
    }
    if (!symmetric) {
      return ThickenOps.thickenBy(sheet, thickness);
    }
    const near = ThickenOps.attempt(() => OffsetOps.offsetSheet(sheet, -thickness / 2));
    try {
      if (near.sheets.length !== 1) {
        throw ThickenOps.unbuilt(`offsetting it by half the thickness parted it into ${near.sheets.length} surfaces`);
      }
      try {
        return ThickenOps.thickenBy(near.sheets[0], thickness);
      } catch (error) {
        if (KernelTraps.isTrap(error)) {
          throw error;
        }
      }
      // The far side offset from the sheet itself, not from its near
      // offset: free-form faces already extended or trimmed to meet at a
      // sharp edge seldom offset soundly a second time.
      return ThickenOps.attempt(() => ThickenOps.joined(sheet, thickness / 2, near));
    } finally {
      for (const half of near.sheets) half.dispose();
    }
  }

  /**
   * The refusal of a zero thickness, which has no side to grow to: what the
   * build says, and what the editor says of a dialog's literal zero before
   * it is written.
   */
  static zeroRefusal(): BuildError {
    return new BuildError("thicken: the thickness is zero.", "Give a thickness, positive or negative.");
  }

  /**
   * The simple route on its own: `MakeThickSolidBySimple`, which offsets
   * each face along its normal by `offset` and builds the wall round the
   * rim, for one face or a shell whose faces meet smoothly. Every solid the
   * kernel makes, oriented outward ({@link SheetOps.orientOutward}), or as
   * made when the kernel cannot tell its inside. `subject` names what is
   * thickened in the two failures it throws: "… failed", "… did not
   * produce a solid".
   */
  static simpleSolids(shape: TopoDS_Shape, offset: number, subject: string): Solid[] {
    const oc = getOC();
    const maker = new oc.BRepOffsetAPI_MakeThickSolid();
    maker.MakeThickSolidBySimple(shape, offset);
    if (!maker.IsDone()) {
      maker.delete();
      throw new Error(`${subject} failed`);
    }
    const made = maker.Shape();
    maker.delete();

    const SOLID = oc.TopAbs_ShapeEnum.TopAbs_SOLID as TopAbs_ShapeEnum;
    try {
      return Explorer.withShapes(made, SOLID, solids => {
        if (solids.length === 0) {
          throw new Error(`${subject} did not produce a solid`);
        }
        return solids.map(solid => ShapeFactory.adopt(SheetOps.orientOutward(solid) ?? oc.TopoDS.Solid(solid)) as Solid);
      });
    } finally {
      made.delete();
    }
  }

  /**
   * `sheet` thickened one way by `thickness`. A smooth sheet takes the
   * simple route ({@link simpleSolids}); a sheet with a sharp edge, and a
   * smooth one the simple route cannot keep sound, the joined route
   * ({@link joined}).
   */
  private static thickenBy(sheet: Sheet, thickness: number): ThickenResult {
    if (SheetOps.isSmooth(sheet)) {
      try {
        return ThickenOps.attempt(() => {
          const solids = ThickenOps.simpleSolids(sheet.getShape(), thickness, "thickening the surface");
          if (solids.length !== 1) {
            for (const solid of solids) solid.dispose();
            throw new Error(`the kernel made ${solids.length} solids of one surface`);
          }
          return ThickenOps.checked(solids[0], sheet, thickness);
        });
      } catch (error) {
        if (KernelTraps.isTrap(error)) {
          throw error;
        }
      }
    }
    return ThickenOps.attempt(() => ThickenOps.joined(sheet, thickness));
  }

  /**
   * The joined route: the sheet offset by `reach` with its faces extended
   * and trimmed to meet again at its sharp edges
   * ({@link OffsetOps.offsetSheet}), a wall face ruled between each rim
   * edge's two images, and the start side, the offset and the walls sewn
   * into a closed shell and made a solid. The start side is the sheet
   * itself, or `near`: an offset of the sheet to the other side, the caller's
   * to free, which a symmetric thickening starts from. The start side's
   * faces and the offset's come through the sewing as they were.
   */
  private static joined(sheet: Sheet, reach: number, near?: OffsetSheetResult): ThickenResult {
    const offset = OffsetOps.offsetSheet(sheet, reach);
    const walls: Face[] = [];
    const sewn: Sheet[] = [];
    try {
      if (offset.sheets.length !== 1) {
        throw new Error(`the offset parted it into ${offset.sheets.length} surfaces`);
      }
      const start = near ? near.sheets[0] : sheet;
      for (const edge of sheet.getBoundaryEdges()) {
        const from = near ? ThickenOps.rimImage(near, edge) : edge;
        walls.push(ThickenOps.wall(from, ThickenOps.rimImage(offset, edge)));
      }
      sewn.push(...SheetOps.sew([start, offset.sheets[0], ...walls]));
      if (sewn.length !== 1) {
        throw new Error(`the surface, its offset and the walls sewed into ${sewn.length} pieces`);
      }
      return ThickenOps.checked(SheetOps.solidFromClosed(sewn[0]), start, near ? reach * 2 : reach);
    } finally {
      for (const shape of [...sewn, ...walls, ...offset.sheets]) shape.dispose();
    }
  }

  /** The one edge a rim edge of the source became in its offset. */
  private static rimImage(offset: OffsetSheetResult, edge: Edge): Edge {
    const images = offset.imageOf(edge);
    if (images.length !== 1) {
      throw new Error(`a rim edge has ${images.length} images in the offset`);
    }
    return images[0] as Edge;
  }

  /**
   * The face ruled between a rim edge and its image, the two run the same
   * way so the face does not twist. A wall that lies in one plane — a flat
   * rim offset across or along its plane — is made a plane face on the
   * same edges, not the ruled B-spline that describes it: what meets it in
   * a later fuse is then cut against a plane, which the kernel does
   * directly. Ruled, the band round a can's rim met the offset of a lid
   * tangent to the wall in a face-to-face intersection that ran for
   * minutes at the fuse's fuzzy tolerance.
   */
  private static wall(edge: Edge, image: Edge): Face {
    const oc = getOC();
    const rim = oc.TopoDS.Edge(edge.getShape());
    const along = oc.TopoDS.Edge(image.getShape());
    const quarter = EdgeOps.pointAlongRaw(rim, 0.25);
    const opposite = quarter.distanceTo(EdgeOps.pointAlongRaw(along, 0.25)) > quarter.distanceTo(EdgeOps.pointAlongRaw(along, 0.75));
    const parallel = opposite ? EdgeOps.reverseEdgeRaw(along) : along;
    try {
      const ruled = oc.BRepFill.Face(rim, parallel);
      const wire = oc.BRepTools.OuterWire(ruled);
      const flat = new oc.BRepBuilderAPI_MakeFace(wire, true);
      try {
        if (flat.IsDone()) {
          ruled.delete();
          return Face.fromTopoDSFace(flat.Face());
        }
        return Face.fromTopoDSFace(ruled);
      } finally {
        flat.delete();
        wire.delete();
      }
    } finally {
      if (parallel !== along) {
        parallel.delete();
      }
      along.delete();
      rim.delete();
    }
  }

  /** What `step` makes, or — when the kernel cannot make it or makes it unsound — the refusal saying why. */
  private static attempt<T>(step: () => T): T {
    try {
      return step();
    } catch (error) {
      if (KernelTraps.isTrap(error)) {
        throw error;
      }
      throw ThickenOps.unbuilt(error instanceof BuildError ? error.diagnostic : error instanceof Error ? error.message : String(error));
    }
  }

  /**
   * The solid with its faces sorted, once it is sound: the faces `IsSame` a
   * face of `base` are the start, the faces that share an edge with one of
   * those are the wall, the rest the end. A solid that is not valid, that
   * lost a face of `base`, or whose volume strays from `thickness` times its
   * mean area by more than {@link VOLUME_FACTOR}, is freed and refused.
   */
  private static checked(solid: Solid, base: Sheet, thickness: number): ThickenResult {
    try {
      const volume = requireValidSolid(solid.getShape(), "thicken result", 1).solidVolumes[0];
      const result = ThickenOps.classify(solid, base);
      if (result.startFaces.length !== base.getFaces().length) {
        throw new Error(`${result.startFaces.length} of the surface's ${base.getFaces().length} faces came through`);
      }
      const expected = Math.abs(thickness) * (ThickenOps.area(result.startFaces) + ThickenOps.area(result.endFaces)) / 2;
      if (!(volume > expected / ThickenOps.VOLUME_FACTOR && volume < expected * ThickenOps.VOLUME_FACTOR)) {
        throw new Error(`its volume is ${volume.toPrecision(4)}, where the thickness and the area give about ${expected.toPrecision(4)}`);
      }
      return result;
    } catch (error) {
      solid.dispose();
      throw error;
    }
  }

  private static classify(solid: Solid, base: Sheet): ThickenResult {
    const oc = getOC();
    const baseFaces = new oc.TopTools_MapOfShape();
    const startEdges = new oc.TopTools_MapOfShape();
    try {
      for (const face of base.getFaces()) {
        baseFaces.Add(face.getShape());
      }
      const faces = solid.getFaces();
      const startFaces = faces.filter(face => baseFaces.Contains(face.getShape()));
      for (const face of startFaces) {
        for (const edge of face.getEdges()) {
          startEdges.Add(edge.getShape());
        }
      }
      const rest = faces.filter(face => !startFaces.includes(face));
      const sideFaces = rest.filter(face => face.getEdges().some(edge => startEdges.Contains(edge.getShape())));
      const endFaces = rest.filter(face => !sideFaces.includes(face));
      return { solid, startFaces, endFaces, sideFaces };
    } finally {
      startEdges.delete();
      baseFaces.delete();
    }
  }

  private static area(faces: Face[]): number {
    return faces.reduce((sum, face) => sum + ShapeProps.measure(face).surfaceAreaMm2, 0);
  }

  /** The refusal of a solid the kernel could not make, or made unsound: `detail` says what went wrong. */
  private static unbuilt(detail: string): BuildError {
    return new BuildError(
      `thicken: could not build a solid from this surface (${detail.replace(/\.$/, '')}).`,
      "Try the other side, a smaller thickness, or thicken the surface's faces in smaller groups.",
    );
  }
}
