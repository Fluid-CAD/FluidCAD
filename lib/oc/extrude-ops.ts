import type { gp_Pln, gp_Vec, TopAbs_ShapeEnum, TopoDS_Face, TopoDS_Shape } from "ocjs-fluidcad";
import { getOC } from "./init.js";
import { Convert } from "./convert.js";
import { Vector3d } from "../math/vector3d.js";
import { Matrix4 } from "../math/matrix4.js";
import { Plane } from "../math/plane.js";
import { Explorer } from "./explorer.js";
import { OrientedFaces } from "./oriented-faces.js";
import { Shape } from "../common/shape.js";
import { ShapeFactory } from "../common/shape-factory.js";
import { ShapeOps } from "./shape-ops.js";
import { SweptSurface, type SweptSurfaceParts } from "./swept-surface.js";
import type { Wire } from "../common/wire.js";

export class ExtrudeOps {
  static makePrism(shape: Shape, direction: Vector3d, distance: number): Shape {
    const oc = getOC();
    const [vec, disposeVec] = Convert.toGpVec(direction.multiply(distance));
    const prism = new oc.BRepPrimAPI_MakePrism(shape.getShape(), vec, false, true);
    const result = prism.Shape();
    prism.delete();
    disposeVec();
    return ShapeFactory.adopt(result);
  }

  /**
   * A wire swept along `direction` without being filled: one surface, with
   * a face per edge of the wire (edges that meet tangentially keep a face
   * each) and no caps.
   *
   * The profile's first position is the wire moved `start` along
   * `direction`, its last `length` further (against the direction when
   * negative): the start edges lie at the first, the end edges at the last.
   * The kernel always sweeps along `direction`, from the lower of the two
   * positions, so the faces face the same way whatever the sign of
   * `length`. The wire itself is copied, never part of the surface.
   */
  static prismOfWire(wire: Wire, direction: Vector3d, start: number, length: number): SweptSurfaceParts {
    const oc = getOC();
    const along = direction.normalize();
    const low = Math.min(start, start + length);
    const profile = low === 0
      ? wire
      : ShapeOps.transform(wire, Matrix4.fromTranslationVector(along.multiply(low)));
    const [vec, disposeVec] = Convert.toGpVec(along.multiply(Math.abs(length)));
    const prism = new oc.BRepPrimAPI_MakePrism(profile.getShape(), vec, true, true);
    try {
      if (!prism.IsDone()) {
        throw new Error("Extrusion failed");
      }
      const parts = SweptSurface.ofMaker(prism, profile.getShape());
      // Swept from the far end: the kernel's first position is the profile's last.
      return length < 0 ? SweptSurface.reversed(parts) : parts;
    } finally {
      prism.delete();
      disposeVec();
      if (profile !== wire) {
        profile.dispose();
      }
    }
  }

  /**
   * Build a prism by sweeping `shape` along `vec`. `firstFace` is the cap at the
   * profile location, `lastFace` the cap at `profile + vec`.
   *
   * When `canonicalizeSweep` is set, the sweep is reoriented to a canonical
   * direction (see below). The swept lateral surfaces (cylinders, cones from a
   * non-drafted profile) take their axis/parametrization from the sweep
   * direction, and OCCT 8's `ShapeUpgrade_UnifySameDomain` refuses to merge two
   * such faces swept in opposite directions. So a symmetric extrude (one half
   * up, one half down) otherwise fuses into a solid whose lateral surface stays
   * split at the mid-plane. Canonicalizing makes anti-parallel extrudes share
   * parametrization so the fused result merges cleanly.
   *
   * This must stay OFF for drafted extrudes: `BRepOffsetAPI_DraftAngle` tilts
   * each side face relative to its own parametrization, so flipping the sweep
   * would invert the draft. Drafted halves are cones of differing half-angle
   * anyway and are not expected to merge across the mid-plane.
   */
  static makePrismFromVec(
    shape: Shape,
    vec: Vector3d,
    canonicalizeSweep = false,
  ): { solid: Shape; firstFace: Shape; lastFace: Shape } {
    const oc = getOC();

    // Sweep toward the hemisphere whose dominant component is positive; for a
    // `v` / `-v` pair this resolves to the same direction. When we flip, sweep
    // a copy of the profile translated to the far end, then swap the caps back.
    const flip = canonicalizeSweep && !ExtrudeOps.isCanonicalSweep(vec);
    const sweep = flip ? vec.multiply(-1) : vec;
    const profile = flip
      ? ShapeOps.transform(shape, Matrix4.fromTranslationVector(vec))
      : shape;

    const [gpVec, disposeVec] = Convert.toGpVec(sweep);
    const prism = new oc.BRepPrimAPI_MakePrism(profile.getShape(), gpVec, true, true);
    if (!prism.IsDone()) {
      prism.delete();
      disposeVec();
      throw new Error("Extrusion failed");
    }
    const solid = prism.Shape();
    // When flipped, the swept profile is the far cap: FirstShape is the far end
    // and LastShape sits at the original profile location — swap them back to
    // preserve the (firstFace = profile, lastFace = far end) contract.
    const first = prism.FirstShape();
    const last = prism.LastShape();
    prism.delete();
    disposeVec();
    if (flip) {
      profile.dispose();
    }
    return {
      solid: ShapeFactory.adopt(solid),
      firstFace: ShapeFactory.adopt(flip ? last : first),
      lastFace: ShapeFactory.adopt(flip ? first : last),
    };
  }

  /**
   * Whether a sweep vector points into the canonical hemisphere (dominant
   * component positive). Anti-parallel vectors map to opposite results, so a
   * `v` / `-v` pair always agree on a single canonical sweep direction — which
   * is what keeps their swept surfaces mergeable. `>=` ties pick the same axis
   * for `v` and `-v`.
   */
  private static isCanonicalSweep(vec: Vector3d): boolean {
    const ax = Math.abs(vec.x);
    const ay = Math.abs(vec.y);
    const az = Math.abs(vec.z);
    if (az >= ax && az >= ay) {
      return vec.z > 0;
    }
    if (ay >= ax) {
      return vec.y > 0;
    }
    return vec.x > 0;
  }

  static makePrismInfinite(shape: Shape, direction: Vector3d): Shape {
    const oc = getOC();
    const [vec, disposeVec] = Convert.toGpVec(direction);
    const prism = new oc.BRepPrimAPI_MakePrism(shape.getShape(), vec, true, true);
    const result = prism.Shape();
    prism.delete();
    disposeVec();
    return ShapeFactory.adopt(result);
  }

  static makePrismSymmetric(shape: Shape, direction: Vector3d): Shape {
    const oc = getOC();
    const [dir, disposeDir] = Convert.toGpDir(direction);
    const prism = new oc.BRepPrimAPI_MakePrism(shape.getShape(), dir, true, false, true);
    if (!prism.IsDone()) {
      prism.delete();
      disposeDir();
      throw new Error("Symmetric extrusion failed");
    }
    const result = prism.Shape();
    prism.delete();
    disposeDir();
    return ShapeFactory.adopt(result);
  }

  static applyDraftOnSideFaces(
    solid: Shape,
    firstFace: Shape,
    lastFace: Shape,
    plane: Plane,
    angle: number,
    excludeFaces: Shape[] = [],
  ): { solid: Shape; firstFace: Shape; lastFace: Shape; remapFace: (face: Shape) => Shape[]; dispose: () => void } {
    const oc = getOC();
    const [dir, disposeDir] = Convert.toGpDir(plane.normal);
    const [pln, disposePln] = Convert.toGpPln(plane);

    const solidRaw = solid.getShape();
    const firstFaceRaw = firstFace.getShape();
    const lastFaceRaw = lastFace.getShape();
    const excludeRaw = excludeFaces.map(s => s.getShape());

    const draftMaker = new oc.BRepOffsetAPI_DraftAngle(solidRaw);
    // Explorer copies: the ones not drafted go now, the side faces live on
    // as the remap's keys until `dispose`.
    const allFaces = Explorer.findShapes(solidRaw, Explorer.getOcShapeType("face"));
    const sideFaces = allFaces.filter(
      f =>
        !f.IsSame(firstFaceRaw)
        && !f.IsSame(lastFaceRaw)
        && !excludeRaw.some(e => f.IsSame(e))
    );
    Explorer.deleteAll(allFaces.filter(f => !sideFaces.includes(f)));

    for (const face of sideFaces) {
      // Skip faces whose surface normal is parallel to the draft pull
      // direction — drafting them is geometrically degenerate (you can't
      // tilt a face around an axis parallel to the face's own normal) and
      // OCC fails the whole Build() if any such face is added. Non-planar
      // faces get drafted unconditionally.
      const typed = Explorer.toFace(face);
      try {
        const adaptor = new oc.BRepAdaptor_Surface(typed, true);
        try {
          if (adaptor.GetType() === oc.GeomAbs_SurfaceType.GeomAbs_Plane) {
            // Each gp getter hands back a fresh copy.
            const facePlane = adaptor.Plane();
            const axis = facePlane.Axis();
            const ax = axis.Direction();
            const dot = Math.abs(ax.Dot(dir));
            ax.delete();
            axis.delete();
            facePlane.delete();
            if (dot > 0.999) {
              continue;
            }
          }
        } finally {
          adaptor.delete();
        }
        draftMaker.Add(typed, dir, angle, pln, true);
      } finally {
        typed.delete();
      }
    }

    const progress = new oc.Message_ProgressRange();
    draftMaker.Build(progress);
    progress.delete();

    if (!draftMaker.IsDone()) {
      draftMaker.delete();
      disposeDir();
      disposePln();
      Explorer.deleteAll(sideFaces);
      throw new Error("Draft application failed");
    }

    const result = draftMaker.Shape();
    // The draft maker's images carry no in-result orientation; every face
    // handed to the caller is the instance the drafted solid contains. The
    // wrappers made here are the caller's once `remapFace` (or the result)
    // hands them out; `dispose` frees the rest.
    const resultFaces = new OrientedFaces(result);
    const images: Shape[] = [];
    const handedOut = new Set<Shape>();
    const image = (raw: TopoDS_Shape): Shape => {
      const wrapped = resultFaces.wrapFace(raw);
      images.push(wrapped);
      return wrapped;
    };
    // The maker's image lists are copies the wrappers do not keep.
    const imagesOf = (raws: TopoDS_Shape[]): Shape[] => {
      try {
        return raws.map(image);
      } finally {
        Explorer.deleteAll(raws);
      }
    };

    const modifiedFirst = ShapeOps.shapeListToArray(draftMaker.Modified(firstFaceRaw));
    const modifiedLast = ShapeOps.shapeListToArray(draftMaker.Modified(lastFaceRaw));

    const newFirstFace = modifiedFirst.length > 0 ? imagesOf([modifiedFirst[0]])[0] : firstFace;
    const newLastFace = modifiedLast.length > 0 ? imagesOf([modifiedLast[0]])[0] : lastFace;
    Explorer.deleteAll(modifiedFirst.slice(1));
    Explorer.deleteAll(modifiedLast.slice(1));
    handedOut.add(newFirstFace);
    handedOut.add(newLastFace);

    // Capture the post-draft images of every input face we care about
    // BEFORE deleting the maker. This lets the caller remap pre-draft
    // face buckets onto the drafted result.
    const remapMap = new Map<TopoDS_Shape, Shape[]>();
    const captureRemap = (raw: TopoDS_Shape) => {
      const list = ShapeOps.shapeListToArray(draftMaker.Modified(raw));
      remapMap.set(raw, list.length > 0 ? imagesOf(list) : [image(raw)]);
    };
    captureRemap(firstFaceRaw);
    captureRemap(lastFaceRaw);
    for (const ex of excludeRaw) {
      captureRemap(ex);
    }
    for (const sf of sideFaces) {
      captureRemap(sf);
    }

    resultFaces.delete();
    draftMaker.delete();
    disposeDir();
    disposePln();

    const remapFace = (face: Shape): Shape[] => {
      const raw = face.getShape();
      for (const [k, v] of remapMap) {
        if (k.IsSame(raw)) {
          v.forEach(s => handedOut.add(s));
          return v;
        }
      }
      return [face];
    };

    let disposed = false;
    const dispose = () => {
      if (disposed) {
        return;
      }
      disposed = true;
      for (const wrapped of images) {
        if (!handedOut.has(wrapped)) wrapped.dispose();
      }
      remapMap.clear();
      Explorer.deleteAll(sideFaces);
    };

    try {
      return {
        solid: ShapeFactory.fromShape(result),
        firstFace: newFirstFace,
        lastFace: newLastFace,
        remapFace,
        dispose,
      };
    } finally {
      // The wrapper took its own typed copy of the drafted solid.
      result.delete();
    }
  }

  static applyDraft(shape: TopoDS_Shape, direction: Vector3d, angle: number): TopoDS_Shape {
    const oc = getOC();
    const [dir, disposeDir] = Convert.toGpDir(direction);

    const draftMaker = new oc.BRepOffsetAPI_DraftAngle(shape);
    const explorer = new oc.TopExp_Explorer(shape, oc.TopAbs_ShapeEnum.TopAbs_FACE, oc.TopAbs_ShapeEnum.TopAbs_SHAPE);

    while (explorer.More()) {
      const face = oc.TopoDS.Face(explorer.Current());
      const adaptor = new oc.BRepAdaptor_Surface(face, true);

      if (adaptor.GetType() !== oc.GeomAbs_SurfaceType.GeomAbs_Plane) {
        adaptor.delete();
        explorer.Next();
        continue;
      }

      const facePlane = adaptor.Plane();
      const faceNormal = facePlane.Axis().Direction();
      const dot = Math.abs(faceNormal.Dot(dir));
      faceNormal.delete();
      adaptor.delete();

      if (dot > 0.999) {
        facePlane.delete();
        explorer.Next();
        continue;
      }

      draftMaker.Add(face, dir, angle, facePlane, true);
      facePlane.delete();
      explorer.Next();
    }

    explorer.delete();
    const progress = new oc.Message_ProgressRange();
    draftMaker.Build(progress);
    progress.delete();

    if (!draftMaker.IsDone()) {
      draftMaker.delete();
      disposeDir();
      throw new Error("Draft operation failed");
    }

    const result = draftMaker.Shape();
    draftMaker.delete();
    disposeDir();
    return result;
  }
}
