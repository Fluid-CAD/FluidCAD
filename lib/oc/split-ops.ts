import type { BRepAlgoAPI_Splitter, TopAbs_ShapeEnum, TopoDS_Edge, TopoDS_Face, TopoDS_Shape, TopTools_MapOfShape } from "ocjs-fluidcad";
import { getOC } from "./init.js";
import { Convert } from "./convert.js";
import { EdgeOps } from "./edge-ops.js";
import { Explorer } from "./explorer.js";
import { FaceOps } from "./face-ops.js";
import { ShapeOps } from "./shape-ops.js";
import { BooleanBuilders } from "./boolean-builders.js";
import { ShapeProps } from "./props.js";
import { ColorTransfer, type CarriedColor, type SourceColors } from "./color-transfer.js";
import { RenderSeams } from "./render-seams.js";
import { SheetOps } from "./sheet-ops.js";
import { requireValidSheet } from "./sheet-validation.js";
import { BuildError } from "../common/build-error.js";
import { Face } from "../common/face.js";
import type { Shape } from "../common/shape.js";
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
 *
 * A surface and a curve cut surfaces only ({@link SplitOps.solidRefusal}).
 */
export type SplitCutter =
  | { kind: 'plane'; plane: Plane }
  | { kind: 'sheet'; edges: TopoDS_Edge[]; normal: Vector3d }
  | { kind: 'surface'; faces: TopoDS_Face[] }
  | { kind: 'curve'; edges: TopoDS_Edge[] };

/** A sheet cutter, for the callers that have already told the kinds apart. */
export type SplitSheet = Extract<SplitCutter, { kind: 'sheet' }>;

/** What a split cuts: a solid, or a surface. */
export type SplitBody = Solid | Sheet;

/** One piece a split made of a body, with which side of the cut it lies on. */
export type SplitPiece<B extends SplitBody = SplitBody> = {
  body: B;
  /** `front` is the side the cutter's front points to (see {@link SplitCutter}). */
  side: 'front' | 'back';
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

/** A surface's pieces, each side in the order the kernel returned them. */
export type SplitSheetResult = SplitResult<Sheet>;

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
   * The refusal of a surface or a curve cutter given a solid: they cut
   * surfaces only (surfaces as tools for solids are out of scope).
   */
  static solidRefusal(kind: 'surface' | 'curve'): BuildError {
    return new BuildError(`split: a ${kind} cuts surfaces, not solids.`, "Cut the solid with a plane or a sketched edge.");
  }

  /**
   * The refusal of a curve that lies nowhere on the surface it is to cut;
   * `name` names the surface.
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
    const split = SplitOps.withSplitter(solid, cutter, 'solid', (splitter, result, _tool, diagonal): SplitSolidResult => {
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

        const sourceVolume = ShapeProps.getVolumeAndCentroid(solid.getShape()).volume;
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

        const budget = Math.max(mmTol3(1e-6), Math.abs(sourceVolume) * 1e-5);
        if (!Number.isFinite(piecesVolume) || Math.abs(piecesVolume - sourceVolume) > budget) {
          throw new Error(
            `split: the pieces do not add up to the solid (${piecesVolume} vs ${sourceVolume}) — the kernel lost material at the cut.`,
          );
        }

        pieces.sort((a, b) => {
          if (a.side !== b.side) {
            return a.side === 'front' ? -1 : 1;
          }
          return Math.abs(a.distance) - Math.abs(b.distance);
        });
        return SplitOps.resultOf(source, pieces.map(({ body, side }) => ({ body, side })), splitter);
      } finally {
        Explorer.deleteAll(rawPieces);
      }
    });
    return split ?? SplitOps.notDivided();
  }

  /**
   * Splits a surface with the cutter: the surface's faces, divided where
   * the cut crosses them, fall apart along the cut into the pieces on
   * either side, each a surface of its own. The cut must run from rim to
   * rim, or close on itself inside the surface: a cut that stops short, or
   * that leaves the two sides joined through faces it never reached (a slit
   * across one wall of a tube), does not divide the surface, and no pieces
   * are reported, so the caller keeps the surface as it is.
   *
   * A plane and a sketched curve's sheet are sized past the surface's
   * bounds, as for a solid; a surface cutter's faces and a curve's edges
   * cut as they are. A curve cuts with the edges of it that lie on the
   * surface (within the kernel's tolerance); one lying nowhere on it is
   * refused ({@link offSurfaceRefusal}, naming the surface `name`).
   *
   * Each piece's side is read beside the cut, a step into one of its faces
   * from an edge the cut made — never from far away, where a finite cutter
   * has no side to tell. The pieces are checked for sound faces, and their
   * areas against the surface's: a splitter result that lost or doubled
   * part of the surface is a kernel failure, refused here.
   */
  static splitSheet(source: SourceColors, cutter: SplitCutter, name = 'the surface'): SplitSheetResult {
    const sheet = source.shape;
    const cut: SplitCutter = cutter.kind === 'curve' ? { kind: 'curve', edges: SplitOps.curveOn(cutter.edges, sheet, name) } : cutter;
    const split = SplitOps.withSplitter(sheet, cut, 'surface', (splitter, result, tool): SplitSheetResult => {
      const oc = getOC();
      const FACE = oc.TopAbs_ShapeEnum.TopAbs_FACE as TopAbs_ShapeEnum;
      const faces = Explorer.findShapes(result, FACE).map(raw => {
        const face = Face.fromTopoDSFace(Explorer.toFace(raw));
        raw.delete();
        return face;
      });
      const cuts: CutEdge[] = [];
      try {
        const sets = SplitOps.piecesAcross(sheet, faces, splitter, tool, cuts);
        if (sets.length < 2) {
          return SplitOps.notDivided();
        }
        const setOf = new Map<Face, number>();
        sets.forEach((set, i) => set.forEach(face => setOf.set(face, i)));
        const sides = sets.map((_, i) => SplitOps.sideOfPiece(i, cuts, setOf, cut));

        const pieces: SplitPiece<Sheet>[] = [];
        sets.forEach((set, i) => {
          for (const body of SheetOps.fromFaces(set)) {
            pieces.push({ body, side: sides[i] });
          }
        });
        try {
          for (const piece of pieces) {
            requireValidSheet(piece.body.getShape(), 'split', 1);
          }
          const sourceArea = ShapeProps.surfaceArea(sheet.getShape());
          const piecesArea = pieces.reduce((sum, piece) => sum + ShapeProps.surfaceArea(piece.body.getShape()), 0);
          const budget = Math.max(mmTol2(1e-6), Math.abs(sourceArea) * 1e-5);
          if (!Number.isFinite(piecesArea) || Math.abs(piecesArea - sourceArea) > budget) {
            throw new Error(
              `split: the pieces do not add up to the surface (${piecesArea} vs ${sourceArea}) — the kernel lost part of it at the cut.`,
            );
          }
        } catch (error) {
          pieces.forEach(piece => piece.body.dispose());
          throw error;
        }
        // Front first; each side keeps the kernel's order.
        pieces.sort((a, b) => (a.side === b.side ? 0 : a.side === 'front' ? -1 : 1));
        return SplitOps.resultOf(source, pieces, splitter);
      } finally {
        cuts.forEach(({ edge }) => edge.delete());
        faces.forEach(face => face.dispose());
      }
    });
    return split ?? SplitOps.notDivided();
  }

  /**
   * Of a curve's edges, those lying on `sheet` (every interior sample within
   * the kernel's tolerance of it): what a curve cuts the sheet with. None is
   * the "does not lie on" refusal, naming the sheet `name`.
   */
  static curveOn(edges: readonly TopoDS_Edge[], sheet: Shape, name: string): TopoDS_Edge[] {
    const on = edges.filter(edge => EdgeOps.edgeLiesOnRaw(edge, [sheet.getShape()], SplitOps.onTolerance(edge)));
    if (on.length === 0) {
      throw SplitOps.offSurfaceRefusal(name);
    }
    return on;
  }

  /**
   * The faces of a split surface in the sets the cut leaves apart: faces
   * joined by any shared edge the cut did not make. An edge the cut made is
   * one the splitter added — no image of an edge of the surface — or an
   * edge of the surface lying on the cut tool (a cut along an existing
   * edge, a plane through a tube's seam). Each such edge between two faces
   * is handed to `cuts`, with its faces, for the caller to free.
   */
  private static piecesAcross(
    sheet: Shape,
    faces: Face[],
    splitter: BRepAlgoAPI_Splitter,
    tool: TopoDS_Shape,
    cuts: CutEdge[],
  ): Face[][] {
    const oc = getOC();
    const images = SplitOps.edgeImages(sheet, splitter);
    try {
      return SheetOps.connectedSets(faces, (shared, bounding) => {
        const edge = oc.TopoDS.Edge(shared);
        const cut = !images.Contains(edge) || EdgeOps.edgeLiesOnRaw(edge, [tool], SplitOps.onTolerance(edge));
        if (!cut) {
          edge.delete();
          return true;
        }
        cuts.push({ edge, faces: bounding });
        return false;
      });
    } finally {
      images.delete();
    }
  }

  /** What became of the source's edges in the splitter's result: their pieces, or each itself where it was left whole. */
  private static edgeImages(source: Shape, splitter: BRepAlgoAPI_Splitter): TopTools_MapOfShape {
    const oc = getOC();
    const EDGE = oc.TopAbs_ShapeEnum.TopAbs_EDGE as TopAbs_ShapeEnum;
    const images = new oc.TopTools_MapOfShape();
    // The map keeps its own references; the explorer copies and the lists' items go.
    Explorer.withShapes(source.getShape(), EDGE, edges => {
      for (const edge of edges) {
        const modified = ShapeOps.shapeListToArray(splitter.Modified(edge));
        if (modified.length === 0 && !splitter.IsDeleted(edge)) {
          images.Add(edge);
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
   * The side of the cut piece `index` lies on: read at the first edge the
   * cut made between one of its faces and a face of another piece, a step
   * into its own face.
   */
  private static sideOfPiece(
    index: number,
    cuts: readonly CutEdge[],
    setOf: ReadonlyMap<Face, number>,
    cutter: SplitCutter,
  ): 'front' | 'back' {
    for (const { edge, faces } of cuts) {
      const own = faces.find(face => setOf.get(face) === index);
      if (!own || faces.every(face => setOf.get(face) === index)) {
        continue;
      }
      const probe = SplitOps.probeBeside(own.getShape() as TopoDS_Face, edge);
      if (probe) {
        return SplitOps.sideOf(probe.point, cutter, probe.normal).side;
      }
    }
    throw new Error("split: could not tell which side of the cut a piece of the surface lies on.");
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
   * failure is an error naming the `body` and the cutter.
   */
  private static withSplitter<R>(
    argument: Shape,
    cutter: SplitCutter,
    body: 'solid' | 'surface',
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

    const oc = getOC();
    const argumentList = new oc.TopTools_ListOfShape();
    const toolList = new oc.TopTools_ListOfShape();
    const progress = new oc.Message_ProgressRange();
    const splitter = new oc.BRepAlgoAPI_Splitter();
    let result: TopoDS_Shape | undefined;
    try {
      // The lists store their own copies; the references `Append` hands back are fresh handles to free.
      argumentList.Append(argument.getShape()).delete();
      toolList.Append(tool).delete();
      splitter.SetArguments(argumentList);
      splitter.SetTools(toolList);
      splitter.SetNonDestructive(true);
      splitter.SetRunParallel(true);
      splitter.SetFuzzyValue(SplitOps.SPLIT_FUZZY);
      splitter.Build(progress);

      if (!splitter.IsDone() || splitter.HasErrors()) {
        throw new Error(`split: the kernel could not split the ${body} with this ${SplitOps.CUT_WORDS[cutter.kind]}.`);
      }
      result = splitter.Shape();
      if (result.IsNull()) {
        throw new Error("split: the kernel returned no shape for the split.");
      }
      return read(splitter, result, tool, diagonal);
    } finally {
      result?.delete();
      BooleanBuilders.release(splitter);
      progress.delete();
      argumentList.delete();
      toolList.delete();
      tool.delete();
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
   * The pieces' own colours and history, read off the splitter: render
   * seams carried through it, the source's colours carried onto the pieces
   * (a cap face bled from its neighbours), and the maker history against
   * the source.
   */
  private static resultOf<B extends SplitBody>(source: SourceColors, pieces: SplitPiece<B>[], splitter: BRepAlgoAPI_Splitter): SplitResult<B> {
    const bodies = pieces.map(piece => piece.body);
    bodies.forEach(target => RenderSeams.throughHistory(target, [source.shape], splitter));
    const colors = ColorTransfer.applyThroughMaker([source], bodies, splitter);
    colors.push(...ColorTransfer.applyBleeding([source], bodies, splitter, undefined, colors));
    return { pieces, history: ShapeHistoryTracker.collect(splitter, [source.shape]), colors };
  }

  /** The answer for a body the cut does not divide. */
  private static notDivided<B extends SplitBody>(): SplitResult<B> {
    return { pieces: [], history: null, colors: [] };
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
        return SplitOps.sideAlong(point, cutter.edges, normal);
    }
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
