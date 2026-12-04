import type { BRepAlgoAPI_Splitter, TopAbs_ShapeEnum, TopoDS_Edge, TopoDS_Face, TopoDS_Shape, TopTools_MapOfShape } from "ocjs-fluidcad";
import { getOC } from "./init.js";
import { Convert } from "./convert.js";
import { EdgeOps } from "./edge-ops.js";
import { Explorer } from "./explorer.js";
import { FaceOps } from "./face-ops.js";
import { ShapeOps, type CleanShapeLineage } from "./shape-ops.js";
import { BooleanBuilders } from "./boolean-builders.js";
import { ShapeProps } from "./props.js";
import { ShapeHasher } from "./shape-hash.js";
import { ColorTransfer, type CarriedColor, type SourceColors } from "./color-transfer.js";
import { RenderSeams } from "./render-seams.js";
import { SheetOps } from "./sheet-ops.js";
import { requireValidSheet } from "./sheet-validation.js";
import { ShapeValidator } from "./shape-validator.js";
import { BuildError } from "../common/build-error.js";
import { Face } from "../common/face.js";
import type { Shape } from "../common/shape.js";
import type { BodyShape } from "../common/body-shape.js";
import { Sheet } from "../common/sheet.js";
import { Solid } from "../common/solid.js";
import { ShapeHistory, ShapeHistoryTracker } from "../common/shape-history-tracker.js";
import type { BoundingBox } from "../helpers/types.js";
import { Plane } from "../math/plane.js";
import { Point } from "../math/point.js";
import { Vector3d } from "../math/vector3d.js";
import { mmTol, mmTol2, mmTol3 } from "../units/tolerance.js";

/**
 * What a split cuts with:
 *
 * - `plane`: an infinite plane; `front` is the side its normal points to.
 * - `sheet`: the sheet a sketched curve sweeps out of its sketch — the
 *   curve's edges extruded along the sketch normal both ways, far enough to
 *   pass every body. The edges are oriented head to tail when they chain, so
 *   one side of the sheet is `front` all along: the side to the right of the
 *   curve when travelling it from the sketch's front (tangent × sketch
 *   normal).
 * - `surface`: faces as they are, finite — a surface, or faces of bodies
 *   (each carrying its orientation in its body); `front` is the side their
 *   normals point to.
 * - `curve`: edges lying on the surface they cut, which divide its faces
 *   along themselves; `front` is to the right of the curve travelled the way
 *   its edges run, seen from the surface's outer side (tangent × the
 *   surface's normal) — the sheet's rule, with the surface's own normal in
 *   place of the sketch's.
 *   A curve laid on the surface along one direction (a projection) carries
 *   that direction as `view`, and is seen along it instead, as the sketch it
 *   came from is: its images on the near and the far side of a body, which
 *   run the same way in space, then have the same side in front. Where the
 *   surface runs along the direction, its own normal is used.
 *
 * A surface and a curve cut faces and surfaces, never a solid whole
 * ({@link SplitOps.solidRefusal}).
 */
export type SplitCutter =
  | { kind: 'plane'; plane: Plane }
  | { kind: 'sheet'; edges: TopoDS_Edge[]; normal: Vector3d }
  | { kind: 'surface'; faces: TopoDS_Face[] }
  | { kind: 'curve'; edges: TopoDS_Edge[]; view?: Vector3d };

/** A sheet cutter, for the callers that have already told the kinds apart. */
export type SplitSheet = Extract<SplitCutter, { kind: 'sheet' }>;

/** A side of the cut: `front` is where the cutter's front points (see {@link SplitCutter}). */
export type SplitSide = 'front' | 'back';

/** Which pieces a split keeps — both sides, or one of them. */
export type SplitKeep = 'both' | SplitSide;

/** What a split cuts: a solid, or a surface. */
export type SplitBody = Solid | Sheet;

/** One piece a split made of a solid, with which side of the cut it lies on. */
export type SplitPiece<B extends SplitBody = SplitBody> = {
  body: B;
  side: SplitSide;
};

export type SplitResult<B extends SplitBody = SplitBody> = {
  /**
   * The pieces the cut made of the body, front side first. Empty when the
   * cut does not divide the body — the body is then not split at all.
   */
  pieces: SplitPiece<B>[];
  /** Maker history against the input body, for the caller's provenance records. Null when nothing was split. */
  history: ShapeHistory | null;
  /** The source's colours carried onto the pieces — the caller records them. */
  colors: CarriedColor[];
};

/** A solid's pieces, each side ordered by distance from the cut; cap faces take their neighbours' colours. */
export type SplitSolidResult = SplitResult<Solid>;

/**
 * The side of the cut a piece of a target face lies on: read beside the
 * cut for a piece the cut bounds, and carried to the pieces joined to it
 * across edges the cut did not make; `none` for a piece of a target region
 * the cut never reached.
 */
export type FaceSide = SplitSide | 'none';

/** A face of a divided body that is a piece of a target face, with its side. */
export type SidedFace = { face: Face; side: FaceSide };

/** A body a face split made, with its faces that are pieces of the target faces — the body's own face wrappers — each with its side. */
export type DividedBody<B extends SplitBody = SplitBody> = { body: B; pieces: SidedFace[] };

export type SplitFacesResult<B extends SplitBody = SplitBody> = {
  /**
   * What the body became: a solid, the one solid with its target faces
   * divided in place; a surface, the surfaces it falls into where the cut
   * parts it — one, its faces divided, where the cut does not — less the
   * faces of the side `keep` drops. Surfaces lying on the front only come
   * first, then those on the back. Empty when the cut divides no target
   * face, or `keep` dropped every face.
   */
  bodies: DividedBody<B>[];
  /** The faces `keep` dropped, as surfaces of their own: what a preview paints. The caller frees them. */
  dropped: Sheet[];
  /** Maker history against the input body. Null when the cut divides no target face. */
  history: ShapeHistory | null;
  /** The source's colours carried onto the bodies — the caller records them. */
  colors: CarriedColor[];
};

type Sided = { side: 'front' | 'back'; distance: number };

type SidedPiece = SplitPiece<Solid> & { distance: number };

/** A cut edge of a split surface, with the faces it bounds there. */
type CutEdge = { edge: TopoDS_Edge; faces: Face[] };

export class SplitOps {
  /**
   * Fuzzy tolerance for the splitter, the same the feature booleans use: a
   * cut lying exactly on a face of the solid (a split at a step, at a
   * symmetry plane that is also a face) would otherwise leave the kernel
   * with a near-coincident contact it resolves at random.
   */
  private static get SPLIT_FUZZY(): number {
    return mmTol(1e-4);
  }

  /** Splits `solid` with the infinite plane — see {@link splitSolid}. */
  static splitSolidByPlane(source: SourceColors, plane: Plane): SplitSolidResult {
    return SplitOps.splitSolid(source, { kind: 'plane', plane });
  }

  /**
   * The refusal of a surface or a curve cutter given a solid whole: they
   * divide faces — of a surface, or a solid's own — never part a solid.
   */
  static solidRefusal(kind: 'surface' | 'curve'): BuildError {
    return new BuildError(
      `split: a ${kind} cuts surfaces, not solids.`,
      "Cut the solid with a plane or a sketched edge, or name its faces to divide them: split(cut, select(face()…)).",
    );
  }

  /**
   * The refusal of a curve that lies nowhere on the faces it is to divide;
   * `name` names them.
   */
  static offSurfaceRefusal(name: string): BuildError {
    return new BuildError(`split: the curve does not lie on ${name}.`, "Project it onto the surface first: project(curve, surface).");
  }

  /**
   * Splits `solid` with the cutter: every part of the solid on one side of
   * the cut comes back as its own piece, capped where the cut went. A solid
   * the cut never reaches — or merely touches along a face or an edge, or
   * that a sheet enters without coming out the other side — is left as it
   * is and reports no pieces, so the caller keeps the original body
   * untouched. The tool is sized from the solid's bounds: a square face on
   * the plane, or the sheet extruded past the bounds both ways, which is
   * what the kernel's splitter is built for; an unbounded surface is not.
   * A surface or a curve cutter is refused ({@link solidRefusal}).
   *
   * The pieces' volumes are checked against the input's: a splitter result
   * that lost or doubled material is a kernel failure, never geometry a user
   * asked for, so it is refused here instead of reaching the scene.
   */
  static splitSolid(source: SourceColors, cutter: SplitCutter): SplitSolidResult {
    if (cutter.kind === 'surface' || cutter.kind === 'curve') {
      throw SplitOps.solidRefusal(cutter.kind);
    }
    const solid = source.shape;
    const split = SplitOps.withSplitter(solid.getShape(), cutter, 'solid', (splitter, result, _tool, diagonal): SplitSolidResult => {
      const oc = getOC();
      const SOLID = oc.TopAbs_ShapeEnum.TopAbs_SOLID as TopAbs_ShapeEnum;
      // The explorer copies of the result's solids: each wrapper below takes
      // its own typed copy, so they go with the splitter.
      const rawPieces = Explorer.findShapes(result, SOLID);
      try {
        // One solid back means the cut grazed the body without parting it (a
        // face or an edge on the plane, a curve that stops inside the body):
        // keep the original, not the copy.
        if (rawPieces.length < 2) {
          return SplitOps.notDivided();
        }

        let piecesVolume = 0;
        const pieces: SidedPiece[] = [];
        for (const raw of rawPieces) {
          const wrapped = Solid.fromTopoDSSolid(Explorer.toSolid(raw));
          const { volume, centroid } = ShapeProps.getVolumeAndCentroid(raw);
          piecesVolume += volume;
          const probe = new Point(centroid.x, centroid.y, centroid.z);
          const sided = cutter.kind === 'plane'
            ? SplitOps.sideOfPlane(probe, cutter.plane)
            : SplitOps.sideOfSheet(SplitOps.interiorPoint(raw, probe, diagonal), cutter);
          pieces.push({ body: wrapped, ...sided });
        }
        try {
          SplitOps.requireVolume(solid, piecesVolume, () => rawPieces.reduce((sum, raw) => sum + SplitOps.exactVolume(raw), 0));
        } catch (error) {
          pieces.forEach(piece => piece.body.dispose());
          throw error;
        }

        pieces.sort((a, b) => {
          if (a.side !== b.side) {
            return a.side === 'front' ? -1 : 1;
          }
          return Math.abs(a.distance) - Math.abs(b.distance);
        });
        const kept = pieces.map(({ body, side }) => ({ body, side }));
        return { pieces: kept, ...SplitOps.resultOf(source, kept.map(piece => piece.body), splitter) };
      } finally {
        Explorer.deleteAll(rawPieces);
      }
    });
    return split ?? SplitOps.notDivided();
  }

  /**
   * Divides faces of a body with the cutter — `targets`, faces of the body;
   * null for every face of a surface. The cut divides the target faces
   * alone, along where it crosses them; the rest of the body only takes the
   * vertices where the cut meets their shared edges.
   *
   * - A solid stays one solid, its target faces divided in place: the same
   *   material, more faces (`keep` is for surfaces: removing faces would
   *   open the solid, {@link keepRefusal}).
   * - A surface falls apart into the surfaces either side wherever the cut
   *   parts it — along edges the cut made, or existing edges lying on it (a
   *   plane through a tube's seam). Where the cut divides faces without
   *   parting the surface (a slit across one wall of a tube, a cut stopping
   *   at an edge two divided faces still share), it stays one surface, its
   *   faces divided. `keep` first removes the target faces' pieces on the
   *   dropped side, then the rest regroups the same way: a trim.
   *
   * A plane and a sketched curve's sheet are sized past the target faces'
   * bounds; a surface cutter's faces and a curve's edges cut as they are. A
   * curve cuts with the edges of it that lie on the target faces (within the
   * kernel's tolerance); one lying nowhere on them is refused
   * ({@link offSurfaceRefusal}, naming them `name`).
   *
   * Every face the division made is given its side, read beside the cut a
   * small step into it ({@link probeBeside}) and carried across the edges
   * the cut did not make (see {@link FaceSide}). The result is checked: one
   * solid of the same volume, or sound surfaces whose areas, with the
   * dropped faces', make the source's. A cut dividing no target face — one
   * that misses them, stops short inside one, or runs along their edges —
   * divides nothing: no bodies, no history.
   */
  static splitFaces<B extends SplitBody = SplitBody>(
    source: SourceColors,
    targets: readonly TopoDS_Face[] | null,
    cutter: SplitCutter,
    options: { keep?: SplitKeep; name?: string } = {},
  ): SplitFacesResult<B> {
    const body = source.shape;
    const keep = options.keep ?? 'both';
    if (body.isSolid() && keep !== 'both') {
      throw SplitOps.keepRefusal(keep);
    }
    const name = options.name ?? (body.isSolid() ? 'the faces' : 'the surface');
    const onto = targets ?? [body.getShape()];
    const cut: SplitCutter = cutter.kind === 'curve' ? { ...cutter, edges: SplitOps.curveOn(cutter.edges, onto, name) } : cutter;
    const read = (splitter: BRepAlgoAPI_Splitter, result: TopoDS_Shape, tool: TopoDS_Shape) =>
      SplitOps.dividedResult<B>(source, targets, cut, keep, splitter, result, tool);
    const split = targets === null
      ? SplitOps.withSplitter(body.getShape(), cut, 'surface', read)
      : SplitOps.withImprint(body, targets, cut, read);
    return split ?? SplitOps.notDividedFaces();
  }

  /**
   * Merges back what the splitter left of a periodic target face in
   * fragments: two pieces on one side meeting along the face's own seam (a
   * rod's side cut through its axis, the seam on one half). Every other
   * edge of the body is kept (`KeepShape`), so the division stays, as does
   * any division the body had before. The merged body with its pieces, the
   * body's own face wrappers, and the cleanup the caller chains the history
   * and the colours through and frees; null when the body holds no such
   * fragments, or when the merge does not keep the body sound — the
   * fragments are then left as they are.
   */
  static mergeFragments<B extends SplitBody>(divided: DividedBody<B>): { divided: DividedBody<B>; cleanup: CleanShapeLineage } | null {
    const oc = getOC();
    const EDGE = oc.TopAbs_ShapeEnum.TopAbs_EDGE as TopAbs_ShapeEnum;
    const { body, pieces } = divided;
    const sideOf = new Map(pieces.map(piece => [piece.face, piece.side]));
    const seams = new oc.TopTools_MapOfShape();
    const keep: TopoDS_Shape[] = [];
    let cleanup: CleanShapeLineage | null = null;
    try {
      SheetOps.connectedSets(pieces.map(piece => piece.face), (shared, bounding) => {
        if (bounding.length === 2 && sideOf.get(bounding[0]) === sideOf.get(bounding[1])) {
          const edge = oc.TopoDS.Edge(shared);
          const face = oc.TopoDS.Face(bounding[0].getShape());
          try {
            if (oc.BRep_Tool.IsClosed(edge, face)) {
              seams.Add(shared);
            }
          } finally {
            edge.delete();
            face.delete();
          }
        }
        return true;
      });
      if (seams.Extent() === 0) {
        return null;
      }
      for (const raw of Explorer.findShapes(body.getShape(), EDGE)) {
        if (seams.Contains(raw)) {
          raw.delete();
        } else {
          keep.push(raw);
        }
      }
      try {
        cleanup = ShapeOps.cleanShapeWithLineage(body, { keep, requireLineage: true });
      } catch {
        return null;
      }
      const merged = cleanup.shape as BodyShape;
      const sound = merged.getFaces().length < (body as BodyShape).getFaces().length
        && (body.isSolid() ? SplitOps.keepsVolume(body, merged) : SplitOps.keepsArea(body, merged));
      if (!sound) {
        return null;
      }
      const result = { divided: { body: merged as unknown as B, pieces: SplitOps.remapPieces(pieces, merged, cleanup) }, cleanup };
      cleanup = null;
      return result;
    } finally {
      cleanup?.dispose();
      Explorer.deleteAll(keep);
      seams.delete();
    }
  }

  /** `pieces` carried through `cleanup` onto `merged`'s own face wrappers, each image once, with its piece's side. */
  private static remapPieces(pieces: readonly SidedFace[], merged: BodyShape, cleanup: CleanShapeLineage): SidedFace[] {
    const hasher = new ShapeHasher();
    try {
      const sideOf = new Map<number, FaceSide>();
      for (const { face, side } of pieces) {
        const images = cleanup.remapFace(face) ?? [face];
        for (const image of images) {
          sideOf.set(hasher.key(image.getShape()), side);
          if (image !== face) {
            image.dispose();
          }
        }
      }
      return merged.getFaces().flatMap(face => {
        const side = sideOf.get(hasher.key(face.getShape()));
        return side ? [{ face, side }] : [];
      });
    } finally {
      hasher.delete();
    }
  }

  /** Whether `merged` is one sound solid holding `solid`'s volume. */
  private static keepsVolume(solid: Shape, merged: Shape): boolean {
    if (!merged.isSolid()) {
      return false;
    }
    try {
      SplitOps.requireVolume(solid, ShapeProps.getVolumeAndCentroid(merged.getShape()).volume, () => SplitOps.exactVolume(merged.getShape()));
      return ShapeValidator.validate(merged.getShape()).findings.length === 0;
    } catch {
      return false;
    }
  }

  /** Whether `merged` is one sound surface holding `sheet`'s area. */
  private static keepsArea(sheet: Shape, merged: Shape): boolean {
    if (!merged.isSheet()) {
      return false;
    }
    try {
      requireValidSheet(merged.getShape(), 'split', 1);
      SplitOps.requireArea(sheet, [merged]);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * The refusal of `keep` on a solid's faces: the pieces on one side are
   * faces, and taking them away would leave the solid open.
   */
  static keepRefusal(keep: SplitSide): BuildError {
    return new BuildError(
      `split: .keep('${keep}') would remove faces of a solid, which would open it.`,
      "Leave .keep() out to divide the solid's faces in place, or split the solid itself — split(cut, solid).keep('" + keep + "') — to cut it.",
    );
  }

  /**
   * Of a curve's edges, those lying on `onto` — a surface, or faces — every
   * interior sample within the kernel's tolerance of them: what a curve
   * divides them with. None is the "does not lie on" refusal, naming them
   * `name`.
   */
  static curveOn(edges: readonly TopoDS_Edge[], onto: readonly TopoDS_Shape[], name: string): TopoDS_Edge[] {
    const on = edges.filter(edge => EdgeOps.edgeLiesOnRaw(edge, onto, SplitOps.onTolerance(edge)));
    if (on.length === 0) {
      throw SplitOps.offSurfaceRefusal(name);
    }
    return on;
  }

  /**
   * Divides `targets`, some faces of `body`, in place, and hands `read` the
   * splitter of the body: the cut first splits the target faces alone, and
   * the edges it made between two of their pieces are then imprinted on the
   * whole body, so the faces sharing an edge with a target take the new
   * vertices and the body stays whole (a solid stays one solid). Null when
   * the cut divides none of the target faces.
   */
  private static withImprint<R>(
    body: Shape,
    targets: readonly TopoDS_Face[],
    cut: SplitCutter,
    read: (splitter: BRepAlgoAPI_Splitter, result: TopoDS_Shape, tool: TopoDS_Shape) => R | null,
  ): R | null {
    const faces = ShapeOps.makeCompoundRaw([...targets]);
    try {
      return SplitOps.withSplitter(faces, cut, 'faces', (first, firstResult, tool) => {
        const edges = SplitOps.dividingEdges(faces, first, firstResult);
        if (edges.length === 0) {
          return null;
        }
        const imprint = ShapeOps.makeCompoundRaw(edges);
        try {
          const failure = `split: the kernel could not divide the faces of the ${body.isSolid() ? 'solid' : 'surface'} in place.`;
          const divided = SplitOps.runSplitter(body.getShape(), imprint, failure, (splitter, result) => read(splitter, result, tool));
          if (divided === null) {
            throw new Error(failure);
          }
          return divided;
        } finally {
          imprint.delete();
          edges.forEach(edge => edge.delete());
        }
      });
    } finally {
      faces.delete();
    }
  }

  /**
   * The edges a cut made between two pieces of the faces `split` divided —
   * no image of an edge `faces` had — fresh handles the caller frees. An
   * edge the cut left dangling inside a face (it stopped short) divides
   * nothing and is left out.
   */
  private static dividingEdges(faces: TopoDS_Shape, splitter: BRepAlgoAPI_Splitter, result: TopoDS_Shape): TopoDS_Edge[] {
    const oc = getOC();
    const images = SplitOps.edgeImages(faces, splitter);
    const pieces = SplitOps.facesOf(result);
    const edges: TopoDS_Edge[] = [];
    try {
      SheetOps.connectedSets(pieces, (shared, bounding) => {
        if (!images.Contains(shared) && new Set(bounding).size > 1) {
          edges.push(oc.TopoDS.Edge(shared));
        }
        return true;
      });
      return edges;
    } finally {
      images.delete();
      pieces.forEach(face => face.dispose());
    }
  }

  /**
   * What the splitter of a body made of its target faces (null: every face
   * of a surface), read into the result {@link splitFaces} returns; null
   * when no target face was divided. The cut edges are those bounding a
   * piece of a target face that the cut made — no image of an edge of the
   * body — or that lie on the cut tool; the sides are read beside them.
   */
  private static dividedResult<B extends SplitBody>(
    source: SourceColors,
    targets: readonly TopoDS_Face[] | null,
    cutter: SplitCutter,
    keep: SplitKeep,
    splitter: BRepAlgoAPI_Splitter,
    result: TopoDS_Shape,
    tool: TopoDS_Shape,
  ): SplitFacesResult<B> | null {
    const oc = getOC();
    const body = source.shape;
    const faces = SplitOps.facesOf(result);
    const images = SplitOps.edgeImages(body.getShape(), splitter);
    const targetPieces = targets ? SplitOps.faceImages(targets, splitter) : null;
    const isPiece = (face: Face) => !targetPieces || targetPieces.Contains(face.getShape());
    const cutMap = new oc.TopTools_MapOfShape();
    const cuts: CutEdge[] = [];
    const links: Face[][] = [];
    const hasher = new ShapeHasher();
    try {
      const pieces = faces.filter(isPiece);
      const sourceFaces = targets ? targets.length : (body as BodyShape).getFaces().length;
      if (pieces.length <= sourceFaces) {
        return null;
      }
      SheetOps.connectedSets(faces, (shared, bounding) => {
        if (!bounding.some(isPiece)) {
          return true;
        }
        const edge = oc.TopoDS.Edge(shared);
        if (images.Contains(edge) && !EdgeOps.edgeLiesOnRaw(edge, [tool], SplitOps.onTolerance(edge))) {
          edge.delete();
          links.push(bounding.filter(isPiece));
          return true;
        }
        cutMap.Add(edge);
        cuts.push({ edge, faces: bounding });
        return false;
      });
      const sides = SplitOps.sidesOf(pieces, cuts, links, cutter);
      const sideOf = new Map<number, FaceSide>();
      sides.forEach((side, face) => sideOf.set(hasher.key(face.getShape()), side));
      const piecesOf = (divided: BodyShape): SidedFace[] => divided.getFaces().flatMap(face => {
        const side = sideOf.get(hasher.key(face.getShape()));
        return side ? [{ face, side }] : [];
      });

      if (body.isSolid()) {
        const solid = SplitOps.onlySolid(result);
        try {
          SplitOps.requireVolume(body, ShapeProps.getVolumeAndCentroid(solid.getShape()).volume, () => SplitOps.exactVolume(solid.getShape()));
        } catch (error) {
          solid.dispose();
          throw error;
        }
        const divided = [{ body: solid as B, pieces: piecesOf(solid) }];
        return { bodies: divided, dropped: [], ...SplitOps.resultOf(source, [solid], splitter) };
      }

      const droppedSide = keep === 'front' ? 'back' : keep === 'back' ? 'front' : null;
      const droppedFaces = faces.filter(face => droppedSide !== null && sides.get(face) === droppedSide);
      const kept = faces.filter(face => !droppedFaces.includes(face));
      const sheets = SheetOps.connectedSets(kept, shared => !cutMap.Contains(shared)).flatMap(set => SheetOps.fromFaces(set));
      const dropped = SheetOps.fromFaces(droppedFaces);
      try {
        for (const sheet of sheets) {
          requireValidSheet(sheet.getShape(), 'split', 1);
        }
        SplitOps.requireArea(body, [...sheets, ...dropped]);
      } catch (error) {
        [...sheets, ...dropped].forEach(sheet => sheet.dispose());
        throw error;
      }
      const divided = sheets
        .map(sheet => ({ body: sheet as B, pieces: piecesOf(sheet) }))
        .sort((a, b) => SplitOps.sideRank(a.pieces) - SplitOps.sideRank(b.pieces));
      return { bodies: divided, dropped, ...SplitOps.resultOf(source, sheets, splitter) };
    } finally {
      hasher.delete();
      cuts.forEach(({ edge }) => edge.delete());
      cutMap.delete();
      targetPieces?.delete();
      images.delete();
      faces.forEach(face => face.dispose());
    }
  }

  /**
   * The side of each piece of a target face: read beside the first cut edge
   * bounding it where a probe finds its own face ({@link probeBeside}), then
   * carried, ring by ring, to the pieces `links` join to it — each link the
   * pieces sharing an edge the cut did not make — so a piece takes the side
   * of the nearest piece the cut bounds. A piece no chain of links leads to
   * from the cut is `none`.
   */
  private static sidesOf(pieces: readonly Face[], cuts: readonly CutEdge[], links: readonly Face[][], cutter: SplitCutter): Map<Face, FaceSide> {
    const sides = new Map<Face, FaceSide>();
    const own = new Set(pieces);
    for (const { edge, faces } of cuts) {
      for (const face of faces) {
        if (!own.has(face) || sides.has(face)) {
          continue;
        }
        const probe = SplitOps.probeBeside(face.getShape() as TopoDS_Face, edge);
        if (probe) {
          sides.set(face, SplitOps.sideOf(probe.point, cutter, probe.normal).side);
        }
      }
    }
    for (let ring = new Map<Face, FaceSide>(); ; ring = new Map()) {
      for (const link of links) {
        const from = link.find(face => sides.has(face));
        if (from) {
          link.filter(face => !sides.has(face) && !ring.has(face)).forEach(face => ring.set(face, sides.get(from)!));
        }
      }
      if (ring.size === 0) {
        break;
      }
      ring.forEach((side, face) => sides.set(face, side));
    }
    for (const face of pieces) {
      if (!sides.has(face)) {
        sides.set(face, 'none');
      }
    }
    return sides;
  }

  /** Where a divided body sorts: lying on the front only first, on the back only next, the rest after. */
  private static sideRank(pieces: readonly SidedFace[]): number {
    const sided = pieces.filter(piece => piece.side !== 'none');
    if (sided.length > 0 && sided.every(piece => piece.side === 'front')) {
      return 0;
    }
    return sided.length > 0 && sided.every(piece => piece.side === 'back') ? 1 : 2;
  }

  /** The one solid of a splitter result, its own wrapper; a result holding none or several is a kernel failure. */
  private static onlySolid(result: TopoDS_Shape): Solid {
    const oc = getOC();
    const raws = Explorer.findShapes(result, oc.TopAbs_ShapeEnum.TopAbs_SOLID as TopAbs_ShapeEnum);
    try {
      if (raws.length !== 1) {
        throw new Error(`split: dividing the solid's faces made ${raws.length} solids — the kernel parted it.`);
      }
      return Solid.fromTopoDSSolid(Explorer.toSolid(raws[0]));
    } finally {
      Explorer.deleteAll(raws);
    }
  }

  /** The faces of a shape, each its own wrapper (the explorer copies go). */
  private static facesOf(shape: TopoDS_Shape): Face[] {
    const oc = getOC();
    return Explorer.findShapes(shape, oc.TopAbs_ShapeEnum.TopAbs_FACE as TopAbs_ShapeEnum).map(raw => {
      const face = Face.fromTopoDSFace(Explorer.toFace(raw));
      raw.delete();
      return face;
    });
  }

  /**
   * A splitter result that lost or doubled material is a kernel failure,
   * never geometry a user asked for: `volume` must be the solid's.
   *
   * `volume` is read by the fixed-order quadrature, which is cheap and
   * misreads a face trimmed by fitted curves — a freeform face a fuse cut
   * a hole in, or one divided along a projected curve — by a share that
   * changes when the face is divided: measured on a lofted body with a
   * wing fused in, 9e-5 of the volume, with no material lost. So a volume
   * it finds off is read again by the adaptive integration, `exact` for
   * the result and the same for the solid, before the split is refused.
   */
  private static requireVolume(solid: Shape, volume: number, exact: () => number): void {
    const sourceVolume = ShapeProps.getVolumeAndCentroid(solid.getShape()).volume;
    if (SplitOps.sameVolume(volume, sourceVolume)) {
      return;
    }
    const exactVolume = exact();
    const exactSource = SplitOps.exactVolume(solid.getShape());
    if (!SplitOps.sameVolume(exactVolume, exactSource)) {
      throw new Error(`split: the pieces do not add up to the solid (${exactVolume} vs ${exactSource}) — the kernel lost material at the cut.`);
    }
  }

  /** Whether a result's volume is the source's, within what the integration itself is off by. */
  private static sameVolume(volume: number, sourceVolume: number): boolean {
    const budget = Math.max(mmTol3(1e-6), Math.abs(sourceVolume) * 1e-5);
    return Number.isFinite(volume) && Math.abs(volume - sourceVolume) <= budget;
  }

  /** A shape's volume by the adaptive integration ({@link ShapeProps.adaptiveVolume}), the same for a solid and its pieces. */
  private static exactVolume(shape: TopoDS_Shape): number {
    return ShapeProps.adaptiveVolume(shape).volume;
  }

  /** {@link requireVolume} for a surface: the pieces' areas must make the surface's. */
  private static requireArea(sheet: Shape, pieces: readonly Shape[]): void {
    const sourceArea = ShapeProps.surfaceArea(sheet.getShape());
    const piecesArea = pieces.reduce((sum, piece) => sum + ShapeProps.surfaceArea(piece.getShape()), 0);
    const budget = Math.max(mmTol2(1e-6), Math.abs(sourceArea) * 1e-5);
    if (!Number.isFinite(piecesArea) || Math.abs(piecesArea - sourceArea) > budget) {
      throw new Error(`split: the pieces do not add up to the surface (${piecesArea} vs ${sourceArea}) — the kernel lost part of it at the cut.`);
    }
  }

  /** What became of the source's edges in the splitter's result: their pieces, or each itself where it was left whole. */
  private static edgeImages(source: TopoDS_Shape, splitter: BRepAlgoAPI_Splitter): TopTools_MapOfShape {
    return SplitOps.imagesOf(source, getOC().TopAbs_ShapeEnum.TopAbs_EDGE as TopAbs_ShapeEnum, splitter);
  }

  /** What became of `faces` in the splitter's result: their pieces, or each itself where it was left whole. */
  private static faceImages(faces: readonly TopoDS_Face[], splitter: BRepAlgoAPI_Splitter): TopTools_MapOfShape {
    const compound = ShapeOps.makeCompoundRaw([...faces]);
    try {
      return SplitOps.imagesOf(compound, getOC().TopAbs_ShapeEnum.TopAbs_FACE as TopAbs_ShapeEnum, splitter);
    } finally {
      compound.delete();
    }
  }

  /** The images, in the splitter's result, of the sub-shapes of `type` of `source`. */
  private static imagesOf(source: TopoDS_Shape, type: TopAbs_ShapeEnum, splitter: BRepAlgoAPI_Splitter): TopTools_MapOfShape {
    const oc = getOC();
    const images = new oc.TopTools_MapOfShape();
    // The map keeps its own references; the explorer copies and the lists' items go.
    Explorer.withShapes(source, type, shapes => {
      for (const shape of shapes) {
        const modified = ShapeOps.shapeListToArray(splitter.Modified(shape));
        if (modified.length === 0 && !splitter.IsDeleted(shape)) {
          images.Add(shape);
        }
        for (const image of modified) {
          images.Add(image);
          image.delete();
        }
      }
    });
    return images;
  }

  /**
   * A point inside `face` a small step from the middle of `edge`, which
   * bounds it, with the face's outward normal there: where the face meets
   * the cut, seen from its own side. The step is taken across the edge's
   * curve on the face, in the face's own parameters, and each way across is
   * classified there — on a closed surface a point just past the boundary
   * in space projects back onto the face's own side. Null when the edge
   * has no curve on the face, or neither way is inside the face (a sliver
   * narrower than the step).
   */
  private static probeBeside(face: TopoDS_Face, edge: TopoDS_Edge): { point: Point; normal: Vector3d } | null {
    const oc = getOC();
    // The edge as the face holds it: a seam carries two curves on the
    // surface, and the edge's orientation in the face picks its own.
    const EDGE = oc.TopAbs_ShapeEnum.TopAbs_EDGE as TopAbs_ShapeEnum;
    const occurrences = Explorer.findShapes(face, EDGE);
    const own = occurrences.find(candidate => candidate.IsSame(edge));
    const held = own ? Explorer.toEdge(own) : null;
    Explorer.deleteAll(occurrences);
    if (!held) {
      return null;
    }
    const rep = oc.BRep_ToolExt.CurveOnFace(held, face);
    const pcurve = rep.returnValue;
    const at = new oc.gp_Pnt2d();
    const along = new oc.gp_Vec2d();
    try {
      // A null handle arrives as JS null, never as a wrapper.
      if (!pcurve) {
        return null;
      }
      pcurve.D1((rep.First + rep.Last) / 2, at, along);
      const length = Math.hypot(along.X(), along.Y());
      const bounds = oc.BRepTools.UVBounds(face);
      const step = SplitOps.PROBE_SHARE * Math.min(bounds.UMax - bounds.UMin, bounds.VMax - bounds.VMin);
      if (!(length > 0) || !(step > 0)) {
        return null;
      }
      for (const way of [1, -1]) {
        const uv = { u: at.X() - way * step * along.Y() / length, v: at.Y() + way * step * along.X() / length };
        if (SplitOps.insideFace(face, uv)) {
          const normal = FaceOps.outwardNormalRaw(face, uv);
          return normal ? { point: FaceOps.pointAtRaw(face, uv), normal } : null;
        }
      }
      return null;
    } finally {
      along.delete();
      at.delete();
      pcurve?.delete();
      rep[Symbol.dispose]?.();
      held.delete();
    }
  }

  /**
   * How far a probe steps off a cut edge into its face, as a share of the
   * face's narrower parameter range: far enough to leave the edge, near
   * enough to stay in the face and on its side of the cut.
   */
  private static readonly PROBE_SHARE = 1e-3;

  /** Whether the face's parameters `uv` lie strictly inside it. */
  private static insideFace(face: TopoDS_Face, uv: { u: number; v: number }): boolean {
    const oc = getOC();
    const point = new oc.gp_Pnt2d(uv.u, uv.v);
    const classifier = new oc.BRepClass_FaceClassifier(face, point, oc.Precision.PConfusion(), true, oc.Precision.Confusion());
    try {
      return classifier.State() === oc.TopAbs_State.TopAbs_IN;
    } finally {
      classifier.delete();
      point.delete();
    }
  }

  /** The tolerance an edge lies on a shape within: its own, never under the splitter's fuzzy value. */
  private static onTolerance(edge: TopoDS_Edge): number {
    return Math.max(SplitOps.SPLIT_FUZZY, getOC().BRep_Tool.Tolerance(edge));
  }

  /**
   * Runs the kernel's splitter on `argument` with the tool `cutter` stands
   * for ({@link toolFor}) and hands `read` the splitter, its result, the
   * tool and the argument's diagonal while they live; every one of them is
   * freed after. Null when the cut cannot reach the argument. A kernel
   * failure is an error naming what the argument is (`body`) and the cutter.
   */
  private static withSplitter<R>(
    argument: TopoDS_Shape,
    cutter: SplitCutter,
    body: 'solid' | 'surface' | 'faces',
    read: (splitter: BRepAlgoAPI_Splitter, result: TopoDS_Shape, tool: TopoDS_Shape, diagonal: number) => R,
  ): R | null {
    const bbox = ShapeOps.getBoundingBox(argument);
    const diagonal = SplitOps.diagonalOf(bbox);
    if (!Number.isFinite(diagonal) || diagonal <= 0) {
      return null;
    }
    const tool = SplitOps.toolFor(cutter, bbox, diagonal);
    if (!tool) {
      return null;
    }
    try {
      const failure = `split: the kernel could not split the ${body} with this ${SplitOps.CUT_WORDS[cutter.kind]}.`;
      return SplitOps.runSplitter(argument, tool, failure, (splitter, result) => read(splitter, result, tool, diagonal));
    } finally {
      tool.delete();
    }
  }

  /**
   * The kernel's splitter of `argument` by `tool`, non-destructive and with
   * the feature booleans' fuzzy value, handed to `read` with its result while
   * they live; both are freed after. A kernel failure throws `failure`.
   */
  private static runSplitter<R>(
    argument: TopoDS_Shape,
    tool: TopoDS_Shape,
    failure: string,
    read: (splitter: BRepAlgoAPI_Splitter, result: TopoDS_Shape) => R,
  ): R {
    const oc = getOC();
    const argumentList = new oc.TopTools_ListOfShape();
    const toolList = new oc.TopTools_ListOfShape();
    const progress = new oc.Message_ProgressRange();
    const splitter = new oc.BRepAlgoAPI_Splitter();
    let result: TopoDS_Shape | undefined;
    try {
      // The lists store their own copies; the references `Append` hands back are fresh handles to free.
      argumentList.Append(argument).delete();
      toolList.Append(tool).delete();
      splitter.SetArguments(argumentList);
      splitter.SetTools(toolList);
      splitter.SetNonDestructive(true);
      splitter.SetRunParallel(true);
      splitter.SetFuzzyValue(SplitOps.SPLIT_FUZZY);
      splitter.Build(progress);

      if (!splitter.IsDone() || splitter.HasErrors()) {
        throw new Error(failure);
      }
      result = splitter.Shape();
      if (result.IsNull()) {
        throw new Error("split: the kernel returned no shape for the split.");
      }
      return read(splitter, result);
    } finally {
      result?.delete();
      BooleanBuilders.release(splitter);
      progress.delete();
      argumentList.delete();
      toolList.delete();
    }
  }

  /** How a kernel failure names each cutter. */
  private static readonly CUT_WORDS: Record<SplitCutter['kind'], string> = {
    plane: 'plane',
    sheet: 'sketched curve',
    surface: 'surface',
    curve: 'curve',
  };

  /**
   * The shape the kernel cuts `bounds` with, which the caller frees: a
   * square face on a plane or the sheet a sketched curve sweeps, each sized
   * past the bounds, or a surface's faces or a curve's edges as they are.
   * Null when the cut cannot reach the bounds: a plane that leaves every
   * corner on one side, or a tool whose own bounds miss them.
   */
  private static toolFor(cutter: SplitCutter, bounds: BoundingBox, diagonal: number): TopoDS_Shape | null {
    if (cutter.kind === 'plane') {
      // Cheap miss test before any boolean: a plane that leaves every corner
      // of the bounds on one side cannot cross the body.
      const distances = ShapeOps.boundingBoxCorners(bounds).map(c => cutter.plane.signedDistanceToPoint(c));
      const touch = mmTol(1e-6);
      if (distances.every(d => d > touch) || distances.every(d => d < -touch)) {
        return null;
      }
      return SplitOps.makePlaneTool(cutter.plane, bounds, diagonal);
    }
    const tool = cutter.kind === 'sheet'
      ? SplitOps.makeSheetTool(cutter, bounds)
      : ShapeOps.makeCompoundRaw(cutter.kind === 'surface' ? cutter.faces : cutter.edges);
    if (!SplitOps.boundsOverlap(bounds, ShapeOps.getBoundingBox(tool), mmTol(1e-6))) {
      tool.delete();
      return null;
    }
    return tool;
  }

  /**
   * The bodies' own colours and history, read off the splitter: render
   * seams carried through it, the source's colours carried onto the bodies
   * (a cap face bled from its neighbours), and the maker history against
   * the source.
   */
  private static resultOf(source: SourceColors, bodies: Shape[], splitter: BRepAlgoAPI_Splitter): { history: ShapeHistory; colors: CarriedColor[] } {
    bodies.forEach(target => RenderSeams.throughHistory(target, [source.shape], splitter));
    const colors = ColorTransfer.applyThroughMaker([source], bodies, splitter);
    colors.push(...ColorTransfer.applyBleeding([source], bodies, splitter, undefined, colors));
    return { history: ShapeHistoryTracker.collect(splitter, [source.shape]), colors };
  }

  /** The answer for a body the cut does not divide. */
  private static notDivided<B extends SplitBody>(): SplitResult<B> {
    return { pieces: [], history: null, colors: [] };
  }

  /** {@link notDivided} for a face split. */
  private static notDividedFaces<B extends SplitBody>(): SplitFacesResult<B> {
    return { bodies: [], dropped: [], history: null, colors: [] };
  }

  /**
   * The sheet a sketched curve cuts with, sized to `bounds`: each edge of
   * the curve extruded along the sketch normal from below the bounds to
   * above them, the faces sewn into one shell where the edges chain. Shared
   * with the split ghost, which draws it. The caller owns the shape.
   */
  static makeSheetTool(sheet: SplitSheet, bounds: BoundingBox): TopoDS_Shape {
    const oc = getOC();
    const normal = sheet.normal.normalize();
    const reach = SplitOps.diagonalOf(bounds) + mmTol(1);
    const center = SplitOps.centerOf(bounds);
    // Every edge lies in the sketch plane, so one shift along the normal
    // takes them all to the level `reach` below the bounds' centre.
    const onPlane = SplitOps.edgeStart(sheet.edges[0]);
    const shift = center.subtract(onPlane).toVector3d().dot(normal) - reach;

    const [trsf, disposeTrsf] = Convert.toGpTrsfTranslationVec(normal.multiply(shift));
    const [sweep, disposeSweep] = Convert.toGpVec(normal.multiply(2 * reach));
    const faces: TopoDS_Shape[] = [];
    try {
      for (const edge of sheet.edges) {
        const transformer = new oc.BRepBuilderAPI_Transform(trsf);
        transformer.Perform(edge, true);
        const moved = transformer.Shape();
        const prism = new oc.BRepPrimAPI_MakePrism(moved, sweep, false, true);
        faces.push(prism.Shape());
        prism.delete();
        moved.delete();
        transformer.delete();
      }
    } finally {
      disposeSweep();
      disposeTrsf();
    }

    if (faces.length === 1) {
      return faces[0];
    }
    try {
      const { sewn } = SheetOps.sewRaw(faces, mmTol(1e-5));
      if (!sewn.IsNull()) {
        return sewn;
      }
      sewn.delete();
      return ShapeOps.makeCompoundRaw(faces);
    } finally {
      for (const face of faces) {
        face.delete();
      }
    }
  }

  /**
   * Where `point` stands relative to the cutter, and how far from it: the
   * plane's side, the side of a sheet's curve or of a curve its foot on
   * the curve puts it on, the side of a surface's faces its foot on them
   * puts it on. `normal` is the cut surface's own normal at the point,
   * which a curve's front is turned by; the other cutters carry their own.
   */
  static sideOf(point: Point, cutter: SplitCutter, normal: Vector3d): Sided {
    switch (cutter.kind) {
      case 'plane':
        return SplitOps.sideOfPlane(point, cutter.plane);
      case 'sheet':
        return SplitOps.sideOfSheet(point, cutter);
      case 'surface':
        return SplitOps.sideOfSurface(point, cutter.faces);
      case 'curve':
        return SplitOps.sideAlong(point, cutter.edges, SplitOps.seenFrom(cutter, normal));
    }
  }

  /**
   * Where a curve cutter is seen from at a point of the surface whose
   * normal there is `normal`: along its `view` where it has one and the
   * surface faces it or faces away, else from the surface's outer side.
   */
  static seenFrom(cutter: Extract<SplitCutter, { kind: 'curve' }>, normal: Vector3d): Vector3d {
    if (!cutter.view) {
      return normal;
    }
    const view = cutter.view.normalize();
    // unit: dimensionless — the cosine under which the surface runs along the view.
    return Math.abs(view.dot(normal.normalize())) > 1e-3 ? view : normal;
  }

  /**
   * Where `point` stands relative to a sheet: the side of the curve its
   * foot on the curve puts it on, and how far from the sheet it is. Works
   * for any point off the sheet; the caller hands in one inside the piece.
   */
  static sideOfSheet(point: Point, sheet: SplitSheet): Sided {
    return SplitOps.sideAlong(point, sheet.edges, sheet.normal);
  }

  /** The front direction of a sheet at the point of its curve nearest `point` — the ghost's arrow. */
  static sheetFrontAt(point: Point, sheet: SplitSheet): { foot: Point; front: Vector3d } {
    return SplitOps.curveFrontAt(point, sheet.edges, sheet.normal);
  }

  /**
   * The front direction of a curve at its point nearest `point`, turned by
   * `normal` (tangent × normal): to the right of the curve travelled as its
   * edges run, seen from where `normal` points.
   */
  static curveFrontAt(point: Point, edges: TopoDS_Edge[], normal: Vector3d): { foot: Point; front: Vector3d } {
    const nearest = SplitOps.nearestOnCurve(point, edges);
    return { foot: nearest.foot, front: nearest.tangent.cross(normal).normalize() };
  }

  /** The side of a curve turned by `normal` that `point` lies on ({@link curveFrontAt}), and how far that way. */
  private static sideAlong(point: Point, edges: TopoDS_Edge[], normal: Vector3d): Sided {
    const { foot, front } = SplitOps.curveFrontAt(point, edges, normal);
    const distance = point.subtract(foot).toVector3d().dot(front);
    return { side: distance >= 0 ? 'front' : 'back', distance };
  }

  /**
   * The side of a surface's faces `point` lies on: along the outward normal
   * of the nearest face, at the point's foot on it.
   */
  private static sideOfSurface(point: Point, faces: TopoDS_Face[]): Sided {
    const face = FaceOps.nearest(point, faces);
    const foot = face ? FaceOps.nearestOnSurfaceRaw(face, point) : null;
    if (!foot) {
      throw new Error("split: could not find the cutting surface from the piece.");
    }
    const distance = point.subtract(foot.point).toVector3d().dot(foot.normal);
    return { side: distance >= 0 ? 'front' : 'back', distance };
  }

  private static sideOfPlane(point: Point, plane: Plane): Sided {
    const distance = plane.signedDistanceToPoint(point);
    return { side: distance >= 0 ? 'front' : 'back', distance };
  }

  private static makePlaneTool(plane: Plane, bounds: BoundingBox, diagonal: number): TopoDS_Face {
    const toolPlane = new Plane(plane.projectPoint(SplitOps.centerOf(bounds)), plane.xDirection, plane.normal);
    // Half-size past every corner of the bounds, whatever the plane's tilt.
    return FaceOps.makeSquareFace(toolPlane, diagonal + mmTol(1));
  }

  /**
   * A point strictly inside `solid`: its centroid when that is inside (any
   * convex piece), else a point just under one of its faces. A piece of a
   * sheet split can wrap around the cut — the outer part of a plate split
   * by a circle — so its centroid may sit on the far side of the curve; a
   * point of its own material never does. Falls back to the centroid.
   */
  private static interiorPoint(solid: TopoDS_Shape, centroid: Point, diagonal: number): Point {
    const oc = getOC();
    const tolerance = mmTol(1e-7);
    const inside = (candidate: Point): boolean => {
      const [gpPnt, dispose] = Convert.toGpPnt(candidate);
      const classifier = new oc.BRepClass3d_SolidClassifier(solid, gpPnt, tolerance);
      try {
        return classifier.State() === oc.TopAbs_State.TopAbs_IN;
      } finally {
        classifier.delete();
        dispose();
      }
    };
    if (inside(centroid)) {
      return centroid;
    }
    const step = Math.max(mmTol(1e-3), diagonal * 1e-4);
    const FACE = oc.TopAbs_ShapeEnum.TopAbs_FACE as TopAbs_ShapeEnum;
    for (const face of Explorer.findShapes(solid, FACE)) {
      const probe = SplitOps.probeFace(Explorer.toFace(face));
      if (!probe) {
        continue;
      }
      const candidate = probe.point.subtract(probe.outward.multiply(step));
      if (inside(candidate)) {
        return candidate;
      }
    }
    return centroid;
  }

  /** A point on the face's surface at its parametric middle, with the face's outward normal there. */
  private static probeFace(face: TopoDS_Face): { point: Point; outward: Vector3d } | null {
    const oc = getOC();
    const bounds = oc.BRepTools.UVBounds(face);
    const surface = oc.BRep_Tool.Surface(face);
    const props = new oc.GeomLProp_SLProps(surface, (bounds.UMin + bounds.UMax) / 2, (bounds.VMin + bounds.VMax) / 2, 1, 1e-6);
    try {
      if (!props.IsNormalDefined()) {
        return null;
      }
      let normal = Convert.toVector3dFromGpDir(props.Normal());
      if (face.Orientation() === oc.TopAbs_Orientation.TopAbs_REVERSED) {
        normal = normal.negate();
      }
      return { point: Convert.toPoint(props.Value()), outward: normal.normalize() };
    } catch {
      return null;
    } finally {
      props.delete();
      surface.delete();
    }
  }

  /**
   * The point of the curve nearest `point`, with the curve's tangent there
   * in the edges' own direction (a reversed edge runs backwards along its
   * curve). For a sketched curve, planar, the foot of a point off its plane
   * is the foot of the point's projection.
   */
  static nearestOnCurve(point: Point, edges: TopoDS_Edge[]): { foot: Point; tangent: Vector3d } {
    const oc = getOC();
    let best: { distance: number; foot: Point; tangent: Vector3d } | null = null;
    const [gpPnt, disposePnt] = Convert.toGpPnt(point);
    const vertexMaker = new oc.BRepBuilderAPI_MakeVertex(gpPnt);
    const vertex = vertexMaker.Shape();
    try {
      for (const edge of edges) {
        const adaptor = new oc.BRepAdaptor_Curve(edge);
        const progress = new oc.Message_ProgressRange();
        const extrema = new oc.BRepExtrema_DistShapeShape(
          vertex, edge, oc.Extrema_ExtFlag.Extrema_ExtFlag_MIN, oc.Extrema_ExtAlgo.Extrema_ExtAlgo_Grad, progress,
        );
        try {
          if (!extrema.IsDone() || extrema.NbSolution() === 0) {
            continue;
          }
          const distance = extrema.Value();
          if (best && distance >= best.distance) {
            continue;
          }
          const first = adaptor.FirstParameter();
          const last = adaptor.LastParameter();
          let parameter: number;
          if (Explorer.isEdge(extrema.SupportOnShape2(1))) {
            parameter = extrema.ParOnEdgeS2(1).t;
          } else {
            // The nearest point is a vertex: the parameter is that end's.
            const atFirst = Convert.toPoint(adaptor.Value(first), true);
            const atLast = Convert.toPoint(adaptor.Value(last), true);
            parameter = point.distanceTo(atFirst) <= point.distanceTo(atLast) ? first : last;
          }
          const pnt = new oc.gp_Pnt();
          const vec = new oc.gp_Vec();
          try {
            adaptor.D1(parameter, pnt, vec);
            let tangent = Convert.toVector3d(vec).normalize();
            if (edge.Orientation() === oc.TopAbs_Orientation.TopAbs_REVERSED) {
              tangent = tangent.negate();
            }
            best = { distance, foot: Convert.toPoint(pnt), tangent };
          } finally {
            vec.delete();
            pnt.delete();
          }
        } finally {
          extrema.delete();
          progress.delete();
          adaptor.delete();
        }
      }
    } finally {
      vertex.delete();
      vertexMaker.delete();
      disposePnt();
    }
    if (!best) {
      throw new Error("split: could not find the cutting curve from the piece.");
    }
    return { foot: best.foot, tangent: best.tangent };
  }

  private static edgeStart(edge: TopoDS_Edge): Point {
    const oc = getOC();
    const adaptor = new oc.BRepAdaptor_Curve(edge);
    try {
      return Convert.toPoint(adaptor.Value(adaptor.FirstParameter()), true);
    } finally {
      adaptor.delete();
    }
  }

  private static diagonalOf(bounds: BoundingBox): number {
    const dx = bounds.maxX - bounds.minX;
    const dy = bounds.maxY - bounds.minY;
    const dz = bounds.maxZ - bounds.minZ;
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  }

  private static centerOf(bounds: BoundingBox): Point {
    return new Point(
      (bounds.minX + bounds.maxX) / 2,
      (bounds.minY + bounds.maxY) / 2,
      (bounds.minZ + bounds.maxZ) / 2,
    );
  }

  private static boundsOverlap(a: BoundingBox, b: BoundingBox, slack: number): boolean {
    return a.minX <= b.maxX + slack && b.minX <= a.maxX + slack
      && a.minY <= b.maxY + slack && b.minY <= a.maxY + slack
      && a.minZ <= b.maxZ + slack && b.minZ <= a.maxZ + slack;
  }
}
