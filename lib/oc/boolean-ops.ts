import type { BRepAlgoAPI_Cut, TopAbs_ShapeEnum, TopoDS_Face, TopoDS_Shape, TopoDS_Wire } from "ocjs-fluidcad";
import { getOC } from "./init.js";
import { Explorer } from "./explorer.js";
import { ShapeOps } from "./shape-ops.js";
import { Shape } from "../common/shape.js";
import { Solid } from "../common/solid.js";
import { ShapeFactory } from "../common/shape-factory.js";
import { Edge } from "../common/edge.js";
import { Face } from "../common/face.js";
import { EdgeOps } from "./edge-ops.js";
import { Plane } from "../math/plane.js";
import { mmTol, mmTol3 } from "../units/tolerance.js";
import { DirectFaces, DirectFacesResult } from "./direct-faces.js";
import { SameDomainMerge, SameDomainMergeResult } from "./same-domain-merge.js";
import { requireValidSolid } from "./solid-validation.js";
import { ShapeValidator } from "./shape-validator.js";
import { BooleanBuilders } from "./boolean-builders.js";
import { CutToolImages } from "./cut-tool-images.js";
import { FuseAttribution, type FuseHistory } from "./fuse-attribution.js";

export class BooleanOps {
  // Fuzzy tolerance (mm) for the feature cut/fuse builders. A swept tube whose
  // path lies on a face it's cut from / fused to (e.g. a helical thread at the
  // cylinder's own radius) touches that face tangentially along the contact
  // curves; at zero fuzz OCCT's BOPAlgo silently no-ops (cut removes nothing,
  // fuse returns an empty compound → "Unknown shape type"). A small fuzzy value
  // resolves the near-coincident contact into clean intersections. 1e-4 is the
  // smallest that works reliably here (1e-5 lands in a worse-than-zero regime);
  // at 1e-4 mm it's far below any real feature size, so well-separated geometry
  // is unaffected. Authored in mm and read in the active unit: a metre
  // document would otherwise fuzz at 0.1 mm and merge real 0.2 mm gaps.
  private static get FEATURE_BOOLEAN_FUZZY(): number {
    return mmTol(1e-4);
  }

  /**
   * Boolean inputs that hold two coincident periodic surfaces of opposite
   * handedness (a clockwise-arc ear and the boss sharing its rounded top, a
   * mirrored boss on its twin) are normalized to direct frames before the
   * builder sees them: the face merge the builders run afterwards corrupts
   * such a pair, and it cannot be fed a normalized result — see DirectFaces.
   * Inputs without such a pair pass through untouched, so their face and
   * edge enumeration stays exactly what the caller built.
   */
  private static normalizeMixedInputs(raws: TopoDS_Shape[]): { raws: TopoDS_Shape[]; direct: DirectFacesResult | null } {
    if (raws.length === 0) {
      return { raws, direct: null };
    }
    const compound = ShapeOps.makeCompoundRaw(raws);
    try {
      if (!DirectFaces.hasMixedHandedness(compound)) {
        return { raws, direct: null };
      }
      const direct = DirectFaces.applyRaw(compound);
      return { raws: raws.map(r => direct.modified(r)), direct };
    } finally {
      compound.delete();
    }
  }

  /**
   * The builder's lineage queries, addressed by the pre-normalization inputs
   * the caller holds: each query first follows the input through the
   * rebuild. An input the rebuild copied but the boolean left alone still
   * reports its rebuilt copy as its image, since that copy is what the result
   * contains. `result` stands in for the builder's shape when the result was
   * simplified outside it — see `simplifyResult`.
   */
  private static adaptMaker(builder: any, direct: DirectFacesResult | null, result?: TopoDS_Shape): any {
    const oc = getOC();
    // The rebuild answers with a fresh copy for an input it rebuilt and the
    // input itself otherwise; a copy lives for the one query it serves.
    const through = <T>(s: TopoDS_Shape, query: (rebuilt: TopoDS_Shape) => T): T => {
      const rebuilt = direct?.modifiedOrNull(s) ?? s;
      try {
        return query(rebuilt);
      } finally {
        if (rebuilt !== s) {
          rebuilt.delete();
        }
      }
    };
    const listOf = (items: TopoDS_Shape[]) => {
      const list = new oc.TopTools_ListOfShape();
      for (const item of items) {
        list.Append(item).delete();
      }
      return list;
    };
    return {
      // A fresh copy each call, as the builder's own Shape() hands out: the
      // callers free what they are given.
      Shape: () => result ? result.Oriented(result.Orientation()) : builder.Shape(),
      IsDone: () => builder.IsDone(),
      HasErrors: () => builder.HasErrors(),
      HasWarnings: () => builder.HasWarnings(),
      History: () => builder.History(),
      Modified: (s: TopoDS_Shape) => through(s, rebuilt => {
        if (rebuilt.IsSame(s)) {
          return builder.Modified(s);
        }
        const images = ShapeOps.shapeListToArray(builder.Modified(rebuilt));
        try {
          return listOf(images.length > 0 || builder.IsDeleted(rebuilt) ? images : [rebuilt]);
        } finally {
          Explorer.deleteAll(images);
        }
      }),
      Generated: (s: TopoDS_Shape) => through(s, rebuilt => builder.Generated(rebuilt)),
      IsDeleted: (s: TopoDS_Shape) => through(s, rebuilt => builder.IsDeleted(rebuilt)),
      delete: () => BooleanBuilders.release(builder),
    };
  }

  static cutShapes(shape: Shape, tool: Shape): Shape {
    const result = BooleanOps.cutShapesRaw(shape.getShape(), tool.getShape());
    return ShapeFactory.adopt(result);
  }

  static cutShapesRaw(shape: TopoDS_Shape, tool: TopoDS_Shape): TopoDS_Shape {
    const oc = getOC();
    const inputs = BooleanOps.normalizeMixedInputs([shape, tool]);
    const progress = new oc.Message_ProgressRange();
    let cutter: BRepAlgoAPI_Cut;
    try {
      cutter = new oc.BRepAlgoAPI_Cut(inputs.raws[0], inputs.raws[1], progress);
      cutter.Build(progress);
    } catch {
      progress.delete();
      inputs.direct?.dispose();
      throw new Error("Cut failed");
    }

    if (!cutter.IsDone() || cutter.HasErrors()) {
      BooleanBuilders.release(cutter);
      progress.delete();
      inputs.direct?.dispose();
      throw new Error("Cut failed");
    }

    const result = cutter.Shape();
    BooleanBuilders.release(cutter);
    progress.delete();
    inputs.direct?.dispose();
    return result;
  }

  /** Shared feature/hole cut policy and history. Caller owns result and dispose(). */
  static cutWithHistory(stocks: TopoDS_Shape[], tools: TopoDS_Shape[], options: { validate?: boolean; stage?: string } = {}) {
    const oc = getOC();
    const stage = options.stage ?? "Cut result";
    const inputs = BooleanOps.normalizeMixedInputs([...stocks, ...tools]);
    const stockRaws = inputs.raws.slice(0, stocks.length);
    const stockList = new oc.TopTools_ListOfShape();
    const toolList = new oc.TopTools_ListOfShape();
    const progress = new oc.Message_ProgressRange();
    const builder = new oc.BRepAlgoAPI_Cut();
    const maker = inputs.direct ? BooleanOps.adaptMaker(builder, inputs.direct) : builder;
    let disposed = false;
    const dispose = () => {
      if (disposed) return;
      disposed = true;
      BooleanBuilders.release(builder); progress.delete(); stockList.delete(); toolList.delete(); inputs.direct?.dispose();
    };
    let result: TopoDS_Shape | undefined;
    try {
      stockRaws.forEach(shape => stockList.Append(shape).delete());
      inputs.raws.slice(stocks.length).forEach(shape => toolList.Append(shape).delete());
      builder.SetArguments(stockList); builder.SetTools(toolList);
      builder.SetNonDestructive(true); builder.SetRunParallel(true);
      builder.SetFuzzyValue(BooleanOps.FEATURE_BOOLEAN_FUZZY);
      builder.Build(progress);
      if (!builder.IsDone() || builder.HasErrors()) throw new Error(`${stage}: the boolean operation reported an error.`);
      if (builder.HasWarnings()) console.warn(`${stage}: kernel warnings reported.`);
      result = builder.Shape();
      if (result.IsNull()) throw new Error(`${stage}: the boolean operation returned a null shape.`);
      const contents = new oc.TopoDS_Iterator(result, true, true);
      let empty: boolean;
      try { empty = result.ShapeType() === oc.TopAbs_ShapeEnum.TopAbs_COMPOUND && !contents.More(); }
      finally { contents.delete(); }
      // An empty, successful CUT is valid only when its history deletes every
      // stock. No solid wrappers are constructed for complete removal.
      if (empty && !stocks.every(stock => maker.IsDeleted(stock))) {
        throw new Error(`${stage}: empty result without complete stock-removal history.`);
      }
      if (empty) {
        // OCCT can also return an empty compound AND deletion history after
        // a failed intersection. The tools' total volume must at least cover
        // each stock. Compare individually: distinct stocks may overlap.
        const available = tools.reduce((sum, tool) => sum + Math.abs(ShapeValidator.signedVolume(tool)), 0);
        for (const stock of stocks) {
          const required = Math.abs(ShapeValidator.signedVolume(stock));
          // Numerical allowance for adaptive volume integration, not added
          // geometric/boolean fuzz. This is only a necessary condition.
          const errorBudget = Math.max(mmTol3(1e-6), required * 1e-5);
          if (!Number.isFinite(available) || !Number.isFinite(required) || required - available > errorBudget) {
            throw new Error(`${stage}: empty result is inconsistent with cutter volume (${available}) and stock volume (${required}).`);
          }
        }
      }
      if (options.validate && !empty) requireValidSolid(result, stage);
      return { result, maker, stockRaws, empty, dispose };
    } catch (error) {
      result?.delete(); dispose();
      throw error;
    }
  }

  /**
   * `tools` cut out of every stock — one boolean per stock, because a cut
   * subtracts from each body on its own and no single builder call says
   * that. Stocks handed to one builder as separate arguments are intersected
   * with each other before the tools reach them: bodies resting against one
   * another come back with each other's outline imprinted and every face
   * around the contact rebuilt, bodies that overlap come back split along
   * each other. Stocks bundled into one compound are an argument that
   * interferes with itself, which the builder does not resolve — a tool
   * crossing the overlap of two of them leaves both uncut.
   *
   * `modified` gives the solids a stock became, and none for a stock the cut
   * left as it was (see `cutStock`); `makerOf` gives the boolean that ran
   * against a stock, for its lineage. `sectionEdges` and `internalFaces` are
   * the geometry the cut created, across the stocks it changed.
   *
   * `options.trackTool` names faces and edges of the tools to follow (a
   * feature's named members): `toolImages` then gives each one's images in
   * the uncleaned results, across the stocks the cut changed, in stock
   * order (see `CutToolImages.inCut`) — none for a member not tracked.
   * Tracking only reads the builders; without it nothing is gathered.
   */
  static cutMultiShape(stocks: Shape[], tools: Shape[], plane?: Plane, cutDistance: number = 0,
                       options: { validate?: boolean; stage?: string; trackTool?: Shape[] } = {}) {
    const oc = getOC();
    const toolRaws = tools.map(s => s.getShape());
    const tracked = options.trackTool ?? [];
    const cuts = new Map<Shape, ReturnType<typeof BooleanOps.cutStock>>();
    let disposed = false;
    const dispose = () => {
      if (disposed) return;
      disposed = true;
      for (const cut of cuts.values()) cut.dispose();
    };
    try {
      for (const stock of stocks) {
        cuts.set(stock, BooleanOps.cutStock(stock, toolRaws, options, tracked));
      }
      const changed = [...cuts.values()].filter(cut => cut.changed);
      const toolImages = CutToolImages.lookup(tracked, tracked.map((_, i) => changed.flatMap(cut => cut.toolImages[i] ?? [])));
      const modified = (shape: Shape) => {
        const cut = cuts.get(shape);
        if (!cut || !cut.changed) {
          return [];
        }
        return ShapeOps.shapeListToArray(cut.maker.Modified(shape.getShape())).map(raw => {
          try { return ShapeFactory.fromShape(raw); }
          finally { raw.delete(); }
        });
      };
      const makerOf = (shape: Shape) => cuts.get(shape)!.maker;

      const sectionEdges = changed.flatMap(cut => cut.sectionEdges);

      // Classify section edges into start, end, and internal groups using signed
      // distance from the cut plane. Through-all cuts use min/max projection.
      const startEdges: Edge[] = [];
      const endEdges: Edge[] = [];
      const internalEdges: Edge[] = [];

      if (plane && sectionEdges.length > 0) {
        const tolerance = oc.Precision.Confusion();
        const isThroughAll = cutDistance === 0;

        const dists = sectionEdges.map(edge => ({
          edge,
          d: plane.signedDistanceToPoint(EdgeOps.getEdgeMidPoint(edge))
        }));

        const startDist = isThroughAll ? Math.max(...dists.map(e => e.d)) : 0;
        const endDist = isThroughAll ? Math.min(...dists.map(e => e.d)) : -cutDistance;

        for (const { edge, d } of dists) {
          if (Math.abs(d - startDist) < tolerance) {
            startEdges.push(edge);
          } else if (Math.abs(d - endDist) < tolerance) {
            endEdges.push(edge);
          } else {
            internalEdges.push(edge);
          }
        }
      }

      const internalFaces = changed.flatMap(cut => cut.internalFaces);

      return {
        empty: [...cuts.values()].every(cut => cut.empty),
        modified,
        makerOf,
        sectionEdges,
        startEdges,
        endEdges,
        internalEdges,
        internalFaces,
        toolImages,
        dispose,
      };
    } catch (error) {
      dispose();
      throw error;
    }
  }

  /**
   * One stock against the tools, with the geometry the boolean created in
   * it: every result face and edge that is neither a sub-shape of the stock
   * nor the `Modified()` image of one.
   *
   * `changed` tells a cut from a touch. The kernel reports a stock Modified
   * as soon as a tool lands on it — a hole whose floor stops on one of its
   * faces, a wall running flush along its side — and hands back a copy with
   * that face split along the contact: the body it was. A stock the cut
   * changed holds a face that descends from none of its own (the tool's
   * wall, laid bare inside it), or has lost one of its own.
   *
   * `toolImages` holds, parallel to `tracked`, where a stock the cut changed
   * put each tracked tool face or edge (see `CutToolImages.inCut`); it is
   * empty for a stock the cut left as it was.
   */
  private static cutStock(stock: Shape, tools: TopoDS_Shape[], options: { validate?: boolean; stage?: string }, tracked: readonly Shape[] = []) {
    const oc = getOC();
    const cut = BooleanOps.cutWithHistory([stock.getShape()], tools, options);
    const { result, maker: cutMaker, stockRaws } = cut;
    const owned: TopoDS_Shape[] = [];
    const own = (raw: TopoDS_Shape) => { owned.push(raw); return raw; };
    const stockEdgeMap = new oc.TopTools_MapOfShape();
    const stockFaceMap = new oc.TopTools_MapOfShape();
    try {
      let disposed = false;
      const dispose = () => {
        if (disposed) return;
        disposed = true;
        result.delete(); cut.dispose();
      };

      // A stock with no image is in the result as it was, or gone from it;
      // either way the boolean created nothing in it.
      const images = cutMaker.Modified(stock.getShape());
      const imageCount = images.Size();
      images.delete();
      if (imageCount === 0) {
        return { maker: cutMaker, empty: cut.empty, changed: cut.empty, sectionEdges: [] as Edge[], internalFaces: [] as Face[], toolImages: [] as Shape[][], dispose };
      }

      // Build maps of all edges and faces that came from the original stock (unchanged or modified).
      // Any result edge/face not in these maps is new, created by the cut.
      let lostFace = false;
      for (const stockRaw of stockRaws) {
        const rawEdges = Explorer.findShapes(stockRaw, Explorer.getOcShapeType("edge")).map(own);
        for (const rawEdge of rawEdges) {
          stockEdgeMap.Add(rawEdge);
          // Also track modified versions of this edge so we don't misidentify them as new.
          const modifiedList = cutMaker.Modified(rawEdge);
          while (modifiedList.Size() > 0) {
            stockEdgeMap.Add(own(modifiedList.First()));
            modifiedList.RemoveFirst();
          }
          modifiedList.delete();
        }

        const rawFaces = Explorer.findShapes(stockRaw, Explorer.getOcShapeType("face")).map(own);
        for (const rawFace of rawFaces) {
          stockFaceMap.Add(rawFace);
          const modifiedList = cutMaker.Modified(rawFace);
          if (modifiedList.Size() === 0 && cutMaker.IsDeleted(rawFace)) {
            lostFace = true;
          }
          while (modifiedList.Size() > 0) {
            stockFaceMap.Add(own(modifiedList.First()));
            modifiedList.RemoveFirst();
          }
          modifiedList.delete();
        }
      }

      const resultRawEdges = Explorer.findShapes(result, Explorer.getOcShapeType("edge")).map(own);
      const sectionEdges = resultRawEdges
        .filter(re => !stockEdgeMap.Contains(re))
        .map(re => Edge.fromTopoDSEdge(Explorer.toEdge(re)));

      const resultRawFaces = Explorer.findShapes(result, Explorer.getOcShapeType("face")).map(own);
      const internalFaces = resultRawFaces
        .filter(rf => !stockFaceMap.Contains(rf))
        .map(rf => Face.fromTopoDSFace(Explorer.toFace(rf)));

      const changed = internalFaces.length > 0 || lostFace;
      return {
        maker: cutMaker,
        empty: cut.empty,
        changed,
        sectionEdges,
        internalFaces,
        toolImages: changed ? CutToolImages.inCut(cutMaker, result, tracked) : [],
        dispose,
      };
    } catch (error) {
      result.delete(); cut.dispose();
      throw error;
    } finally {
      owned.forEach(shape => shape.delete()); stockEdgeMap.delete(); stockFaceMap.delete();
    }
  }

  /**
   * Fuse with proper OpenCascade argument-vs-tool separation. Use this for
   * operations that fuse newly built geometry into an existing scene (extrude,
   * revolve, sweep, loft) where we need `maker.Modified(stockFace)` lineage to
   * track which existing face became which result face.
   *
   * Returns the underlying `BRepAlgoAPI_Fuse` so the caller can query
   * `Modified()` / `Generated()` / `IsDeleted()` for history tracking. The
   * caller MUST invoke `dispose()` exactly once to release the maker.
   *
   * Do not use this for the user-facing `Fuse` scene object (keep
   * `BooleanOps.fuse` for that — it treats all inputs as symmetric peers).
   */
  /**
   * Whether a fuse result is safe to adopt. A BOP can come back empty without
   * raising an error — it marks the inputs deleted and returns no solid (seen
   * with a strongly skewed loft fused into a sweep body) — and a fuse that
   * consumed stock but produced no solid would leave the scene with nothing.
   * A fuse that consumed nothing and produced nothing is fine: the callers
   * keep the tools as they are.
   */
  static diagnoseFuseResult(
    result: Shape[],
    modifiedShapes: Shape[],
    maker: { HasErrors(): boolean },
  ): { ok: true } | { ok: false; reason: string } {
    if (maker.HasErrors()) {
      return { ok: false, reason: 'the kernel reported a boolean error' };
    }
    const producedSolid = result.some(s => s.getType() === 'solid');
    if (!producedSolid && modifiedShapes.length > 0) {
      return { ok: false, reason: 'the boolean consumed the existing solid but returned no solid' };
    }
    return { ok: true };
  }

  /**
   * The stock solids the tools reach, by index. Bounding boxes, padded well
   * past the fuse's fuzzy value, rule out what is plainly apart. A lone
   * candidate is taken as it is: the fuse hands it back unchanged when it
   * doesn't really touch, and nothing else is near enough to merge with it.
   * Two or more are each checked exactly — boundaries within the padding,
   * or one inside the other — so a solid the tools miss doesn't merge with
   * a reached one it happens to touch.
   */
  private static stockReachedBy(stock: Shape[], tools: Shape[]): number[] {
    const all = stock.map((_, i) => i);
    if (stock.length === 0 || tools.length === 0) {
      return all;
    }
    const oc = getOC();
    const pad = BooleanOps.FEATURE_BOOLEAN_FUZZY * 10;
    const boxOf = (raw: TopoDS_Shape) => {
      const box = new oc.Bnd_Box();
      oc.BRepBndLib.Add(raw, box, false);
      box.Enlarge(pad);
      return box;
    };
    const toolBoxes = tools.map(tool => boxOf(tool.getShape()));
    try {
      const near = all.map(i => {
        const box = boxOf(stock[i].getShape());
        try {
          return toolBoxes.flatMap((toolBox, t) => (box.IsOut(toolBox) ? [] : [t]));
        } finally {
          box.delete();
        }
      });
      const candidates = all.filter(i => near[i].length > 0);
      if (candidates.length <= 1) {
        return candidates;
      }
      return candidates.filter(i => near[i].some(t => BooleanOps.touches(stock[i].getShape(), tools[t].getShape(), pad)));
    } finally {
      for (const box of toolBoxes) box.delete();
    }
  }

  /** Whether any two of `solids` have overlapping bounding boxes, padded as `stockReachedBy` pads them. */
  private static mayOverlap(solids: Shape[]): boolean {
    if (solids.length < 2) {
      return false;
    }
    const oc = getOC();
    const pad = BooleanOps.FEATURE_BOOLEAN_FUZZY * 10;
    const boxes = solids.map(solid => {
      const box = new oc.Bnd_Box();
      oc.BRepBndLib.Add(solid.getShape(), box, false);
      box.Enlarge(pad);
      return box;
    });
    try {
      return boxes.some((box, i) => boxes.slice(i + 1).some(other => !box.IsOut(other)));
    } finally {
      for (const box of boxes) box.delete();
    }
  }

  /** Whether two solids meet: their boundaries within `tolerance`, or one inside the other. A distance the kernel can't settle counts as meeting. */
  private static touches(a: TopoDS_Shape, b: TopoDS_Shape, tolerance: number): boolean {
    const oc = getOC();
    const progress = new oc.Message_ProgressRange();
    const distance = new oc.BRepExtrema_DistShapeShape(
      a, b,
      oc.Extrema_ExtFlag.Extrema_ExtFlag_MIN,
      oc.Extrema_ExtAlgo.Extrema_ExtAlgo_Grad,
      progress,
    );
    try {
      if (!distance.IsDone() || distance.Value() <= tolerance) {
        return true;
      }
    } finally {
      distance.delete();
      progress.delete();
    }
    return BooleanOps.insideOf(a, b, tolerance) || BooleanOps.insideOf(b, a, tolerance);
  }

  /** Whether `shape` lies inside one of `container`'s solids, judged by its first vertex: their boundaries don't meet, so one point decides. */
  private static insideOf(shape: TopoDS_Shape, container: TopoDS_Shape, tolerance: number): boolean {
    const oc = getOC();
    const vertices = new oc.TopExp_Explorer(shape, oc.TopAbs_ShapeEnum.TopAbs_VERTEX as TopAbs_ShapeEnum, oc.TopAbs_ShapeEnum.TopAbs_SHAPE as TopAbs_ShapeEnum);
    if (!vertices.More()) {
      vertices.delete();
      return false;
    }
    const current = vertices.Current();
    const vertex = oc.TopoDS.Vertex(current);
    const point = oc.BRep_Tool.Pnt(vertex);
    vertex.delete();
    current.delete();
    vertices.delete();
    const solids = new oc.TopExp_Explorer(container, oc.TopAbs_ShapeEnum.TopAbs_SOLID as TopAbs_ShapeEnum, oc.TopAbs_ShapeEnum.TopAbs_SHAPE as TopAbs_ShapeEnum);
    try {
      for (; solids.More(); solids.Next()) {
        const solid = solids.Current();
        const classifier = new oc.BRepClass3d_SolidClassifier(solid, point, tolerance);
        const state = classifier.State();
        classifier.delete();
        solid.delete();
        if (state === oc.TopAbs_State.TopAbs_IN) {
          return true;
        }
      }
      return false;
    } finally {
      solids.delete();
      point.delete();
    }
  }

  static fuseStockAndTools(
    stock: Shape[],
    tools: Shape[],
    opts?: { glue?: 'full' | 'shift'; skipSimplify?: boolean }
  ): {
    result: Shape[];
    modifiedShapes: Shape[];
    newShapes: Shape[];
    /** Reached stock the fuse rebuilt but merged with nothing — handed back as it went in, see `stockLeftApart`. */
    apart: Shape[];
    maker: any;
    dispose: () => void;
  } {
    const oc = getOC();
    // Only the stock the tools reach takes part: a solid the tools can't
    // touch comes out of the fuse as it went in, so it stays out of the
    // builder and the face merge. Its lineage is unchanged either way: the
    // builder reports a shape it never saw as neither modified nor deleted.
    const reached = BooleanOps.stockReachedBy(stock, tools).map(i => stock[i]);
    const inputs = BooleanOps.normalizeMixedInputs([...reached, ...tools].map(s => s.getShape()));
    const stockRaws = inputs.raws.slice(0, reached.length);
    const toolRaws = inputs.raws.slice(reached.length);
    const builder = new oc.BRepAlgoAPI_Fuse();
    builder.SetNonDestructive(true);
    builder.SetCheckInverted(true);
    builder.SetRunParallel(true);
    builder.SetFuzzyValue(BooleanOps.FEATURE_BOOLEAN_FUZZY);
    if (opts?.glue === 'full') {
      builder.SetGlue((oc as any).BOPAlgo_GlueEnum.BOPAlgo_GlueFull);
    } else if (opts?.glue === 'shift') {
      builder.SetGlue((oc as any).BOPAlgo_GlueEnum.BOPAlgo_GlueShift);
    }

    // The reached stock goes in as one compound argument: OCC's pave filling
    // computes intersections between distinct arguments, so stocks passed
    // separately would merge with each other wherever they touch, and the
    // compound is also what fixes the order the result's faces come in — the
    // order index selections (`e.sideFaces(1)`) count by. Stocks that may
    // overlap each other are the exception: bundled, they make a
    // self-interfering argument and the fuse drops one of them, so they go
    // in one argument each and their overlap is computed. The tools reach
    // every one of them, so the fuse joins them through the tools anyway.
    // The builder copies the lists: the handles here are freed once set.
    const stockList = new oc.TopTools_ListOfShape();
    if (BooleanOps.mayOverlap(reached)) {
      for (const raw of stockRaws) {
        stockList.Append(raw).delete();
      }
    } else {
      const stockCompound = ShapeOps.makeCompoundRaw(stockRaws);
      stockList.Append(stockCompound).delete();
      stockCompound.delete();
    }

    const toolList = new oc.TopTools_ListOfShape();
    for (const raw of toolRaws) {
      toolList.Append(raw).delete();
    }

    builder.SetArguments(stockList);
    builder.SetTools(toolList);
    stockList.delete();
    toolList.delete();

    const progress = new oc.Message_ProgressRange();
    builder.Build(progress);
    const built = builder.Shape();
    const resultShape = opts?.skipSimplify
      ? built
      : BooleanOps.simplifyResult(builder, built, BooleanOps.FEATURE_BOOLEAN_FUZZY, stockRaws);
    const rawShapes = Explorer.findAllShapes(resultShape);
    const result = rawShapes.map(s => ShapeFactory.adopt(s));

    const maker = inputs.direct || resultShape !== built
      ? BooleanOps.adaptMaker(builder, inputs.direct, resultShape)
      : builder;

    const allInputs = [...reached, ...tools];
    const rebuilt = allInputs.filter((_, index) => builder.IsDeleted(inputs.raws[index]));

    // A stock the fuse rebuilt without merging — split where a tool only
    // touches it, along a tangent line or at a corner — is no stock the fuse
    // consumed: as a cut that only lands on a face does, it hands the body
    // back as it was. Such a stock stays out of `modifiedShapes`, with its
    // holder, and its rebuilt twin leaves the result.
    const apart = BooleanOps.stockLeftApart(reached, allInputs, rebuilt, result, maker);
    const apartImages = new Set(apart.map(entry => entry.image));
    for (const image of apartImages) {
      image.dispose();
    }
    const kept = result.filter(s => !apartImages.has(s));
    const apartStock = apart.map(entry => entry.stock);
    const modifiedShapes = rebuilt.filter(shape => !apartStock.includes(shape));

    const newShapes: Shape[] = [];
    for (const s of kept) {
      const existsInArgs = inputs.raws.some(raw => raw.IsPartner(s.getShape()));
      if (!existsInArgs) {
        newShapes.push(s);
      }
    }

    let disposed = false;
    const dispose = () => {
      if (disposed) {
        return;
      }
      disposed = true;
      BooleanBuilders.release(builder);
      progress.delete();
      inputs.direct?.dispose();
      // The result handles live as long as the maker answers for them.
      if (resultShape !== built) {
        resultShape.delete();
      }
      built.delete();
    };

    return { result: kept, newShapes, modifiedShapes, apart: apartStock, maker, dispose };
  }

  /**
   * The reached stock the fuse rebuilt but merged with nothing, each with its
   * rebuilt twin among `result`. Read off the result's faces (see
   * {@link FuseAttribution}): a stock is apart when the result holding its
   * faces holds no face of any other input. An input no result holds a face
   * of — a tool buried whole in a stock — leaves the attribution incomplete,
   * and the builder's word stands: nothing is apart.
   */
  private static stockLeftApart(
    stock: Shape[],
    inputs: Shape[],
    rebuilt: Shape[],
    result: Shape[],
    maker: FuseHistory,
  ): { stock: Shape; image: Shape }[] {
    if (!stock.some(solid => rebuilt.includes(solid))) {
      return [];
    }
    const attribution = new FuseAttribution(result, maker);
    try {
      const into = inputs.map(input => attribution.resultOf(input));
      if (into.some(index => index < 0)) {
        return [];
      }
      const apart: { stock: Shape; image: Shape }[] = [];
      stock.forEach((solid, index) => {
        if (!rebuilt.includes(solid)) {
          return;
        }
        const target = into[index];
        const alone = into.every((other, i) => i === index || other !== target);
        if (alone) {
          apart.push({ stock: solid, image: result[target] });
        }
      });
      return apart;
    } finally {
      attribution.delete();
    }
  }

  /**
   * The builder's own `SimplifyResult(false, true, angular)` — the same
   * unifier with the same settings — run through `SameDomainMerge` instead.
   * `SimplifyResult` overwrites the builder's result with whatever the
   * unifier hands back, and a merge the kernel gives up on can hand back a
   * BRepCheck-invalid body that no later cleanup recovers. Here such a merge
   * is retried, and one that stays invalid is dropped: the unsimplified
   * result is returned and the caller's cleanup merges what it can.
   *
   * The merge's history is folded into the builder's, as `SimplifyResult`
   * does, so the lineage queries keep following the merged faces. The
   * builder's own `Shape()` stays unsimplified — hand the returned shape on.
   *
   * A result solid that is one of `unchanged` (an argument the builder
   * handed back as it went in) is left out of the merge: rebuilt by it, the
   * solid would no longer be the argument's partner, and the caller would
   * take an untouched solid for a new one and add it a second time.
   */
  private static simplifyResult(builder: any, built: TopoDS_Shape, linearTolerance: number, unchanged: TopoDS_Shape[] = []): TopoDS_Shape {
    if (unchanged.length === 0) {
      return BooleanOps.mergeSameDomain(builder, built, linearTolerance);
    }
    const kept: TopoDS_Shape[] = [];
    const merged: TopoDS_Shape[] = [];
    for (const child of Explorer.findAllShapes(built)) {
      (unchanged.some(raw => raw.IsPartner(child)) ? kept : merged).push(child);
    }
    try {
      if (kept.length === 0) {
        return BooleanOps.mergeSameDomain(builder, built, linearTolerance);
      }
      if (merged.length === 0) {
        return built;
      }
      const toMerge = ShapeOps.makeCompoundRaw(merged);
      try {
        const simplified = BooleanOps.mergeSameDomain(builder, toMerge, linearTolerance);
        if (simplified === toMerge) {
          // The merge gave up: the result stays the builder's own.
          return built;
        }
        const parts = Explorer.findAllShapes(simplified);
        try {
          return ShapeOps.makeCompoundRaw([...parts, ...kept]);
        } finally {
          for (const part of parts) part.delete();
          simplified.delete();
        }
      } finally {
        toMerge.delete();
      }
    } finally {
      for (const child of [...kept, ...merged]) child.delete();
    }
  }

  /** `SameDomainMerge` over `built`, its history folded into the builder's; `built` itself when the merge fails or comes out invalid. */
  private static mergeSameDomain(builder: any, built: TopoDS_Shape, linearTolerance: number): TopoDS_Shape {
    const oc = getOC();
    let merge: SameDomainMergeResult;
    try {
      merge = SameDomainMerge.run(built, {
        unifyEdges: false,
        unifyFaces: true,
        concatBSplines: true,
        linearTolerance,
        angularTolerance: oc.Precision.Angular(),
        safeInput: true,
        allowInternalEdges: false,
        trustSafeMerge: true,
      });
    } catch {
      return built;
    }
    try {
      if (!merge.valid) {
        // The dropped merge's output is the caller's to free — see SameDomainMerge.run.
        merge.shape.delete();
        return built;
      }
      const history = builder.History();
      history.Merge(merge.history);
      history.delete();
      return merge.shape;
    } finally {
      merge.dispose();
    }
  }

  /**
   * `keepFaces` leaves the faces as the fuse made them: no merge of faces on
   * one surface — for a caller whose seams between such faces carry meaning
   * (an unbent strip between its two walls).
   */
  static fuse(args: Shape[], opts?: { glue?: 'full' | 'shift'; keepFaces?: boolean }): {
    result: Shape[];
    modifiedShapes: Shape[];
    newShapes: Shape[];
    maker: any;
    dispose: () => void;
  } {
    const oc = getOC();
    const builder = new oc.BRepAlgoAPI_Fuse();
    builder.SetNonDestructive(true);
    builder.SetCheckInverted(true);
    builder.SetRunParallel(true);
    if (opts?.glue === 'full') {
      builder.SetGlue((oc as any).BOPAlgo_GlueEnum.BOPAlgo_GlueFull);
    } else if (opts?.glue === 'shift') {
      builder.SetGlue((oc as any).BOPAlgo_GlueEnum.BOPAlgo_GlueShift);
    }

    const inputs = BooleanOps.normalizeMixedInputs(args.map(a => a.getShape()));
    const argsList = new oc.TopTools_ListOfShape();
    for (const raw of inputs.raws) {
      argsList.Append(raw).delete();
    }

    const empty = ShapeOps.makeCompoundRaw([])
    const list = new oc.TopTools_ListOfShape();
    list.Append(empty).delete();
    builder.SetArguments(list);
    builder.SetTools(argsList);
    list.delete();
    argsList.delete();
    empty.delete();


    const progress = new oc.Message_ProgressRange();
    builder.Build(progress);

    // The same face merge the feature booleans run, retried where the
    // kernel gives up on a periodic group (see simplifyResult); its history
    // is folded into the builder's, so the lineage queries below follow it.
    const builtShape = builder.Shape();
    const simplifiedShape = opts?.keepFaces ? builtShape : BooleanOps.simplifyResult(builder, builtShape, oc.Precision.Confusion());
    const resultShape = BooleanOps.unifyEdgesSplitByBoolean(
      builder,
      inputs.raws,
      simplifiedShape,
    );

    const rawShapes = Explorer.findAllShapes(resultShape);
    const result = rawShapes.map(s => ShapeFactory.adopt(s));
    if (resultShape !== simplifiedShape) {
      resultShape.delete();
    }
    if (simplifiedShape !== builtShape) {
      simplifiedShape.delete();
    }
    builtShape.delete();

    const modifiedShapes: Shape[] = [];
    args.forEach((shape, index) => {
      if (builder.IsDeleted(inputs.raws[index])) {
        modifiedShapes.push(shape);
      }
    });

    const newShapes: Shape[] = [];

    for (const s of result) {
      const existsInArgs = inputs.raws.some(raw => raw.IsPartner(s.getShape()));

      if (!existsInArgs) {
        newShapes.push(s);
      }
    }

    let disposed = false;
    const dispose = () => {
      if (disposed) {
        return;
      }
      disposed = true;
      BooleanBuilders.release(builder);
      progress.delete();
      inputs.direct?.dispose();
    };

    const maker = inputs.direct ? BooleanOps.adaptMaker(builder, inputs.direct) : builder;
    return { result, newShapes, modifiedShapes, maker, dispose };
  }

  /**
   * Merge result edges that the fuse split at vertices the boolean itself
   * created. A fuse's pave filler cuts smooth edges wherever the arguments'
   * faces intersect — e.g. two coaxial equal-radius cylinders joined end to
   * end leave each junction circle as two 180° arcs — and `SimplifyResult`
   * runs with edge unification off, so those splits survive.
   *
   * A global edge-unify would also merge colinear/co-curve edges the USER
   * modeled (breakpoint splits, chained segments) and churn the TShape
   * identity callers match with IsSame. So merging is restricted to the
   * boolean's own artifacts: every STRUCTURAL input vertex — one bounding
   * two or more distinct input edges — is registered via `KeepShape`
   * (together with the substituted copies the NonDestructive boolean records
   * under `Modified`), leaving as merge candidates only vertices the boolean
   * created plus closure vertices of closed input edges. A closure vertex
   * (the parametric origin a full circle's single vertex sits at) is an
   * accident of parametrization, not modeling intent — and it is exactly
   * what survives as the split points when a fuse unifies two coincident
   * circles whose origins differ (e.g. one argument rotated 180°: the
   * junction circle comes out as two 180° arcs). Faces adjacent to merged
   * vertices necessarily contain a split or re-imprinted edge, so they are
   * boolean-rebuilt TShapes, never subshapes shared with an input — which is
   * what makes the in-place `SetSafeInputMode(false)` pass (needed to keep
   * untouched faces' identity) safe.
   *
   * The unifier's history is merged into the builder's, exactly like
   * `SimplifyResult` does internally, so the maker's `Modified` /
   * `Generated` / `IsDeleted` lineage queries (color transfer, history
   * recording) keep answering correctly for rebuilt faces.
   *
   * Returns the input shape unchanged when the boolean created no vertices
   * or the unified result fails validation.
   */
  private static unifyEdgesSplitByBoolean(
    builder: any,
    argRaws: TopoDS_Shape[],
    resultShape: TopoDS_Shape,
  ): TopoDS_Shape {
    const oc = getOC();
    const VERTEX = Explorer.getOcShapeType("vertex");

    const EDGE = Explorer.getOcShapeType("edge");

    // A closure vertex is the single distinct vertex of a closed input edge
    // (a full circle); it may also bound open edges (a cylinder's seam), so
    // collect closure vertices first and exclude them from the kept set.
    const closureVertices = new oc.TopTools_MapOfShape();
    for (const raw of argRaws) {
      Explorer.withShapes(raw, EDGE, edges => {
        for (const e of edges) {
          Explorer.withShapes(e, VERTEX, edgeVertices => {
            if (edgeVertices.length === 1) {
              closureVertices.Add(edgeVertices[0]);
            }
          });
        }
      });
    }

    const structuralVertices = new oc.TopTools_MapOfShape();
    for (const raw of argRaws) {
      Explorer.withShapes(raw, VERTEX, vertices => {
        for (const v of vertices) {
          if (closureVertices.Contains(v)) {
            continue;
          }
          structuralVertices.Add(v);
          const modifiedList = builder.Modified(v);
          while (modifiedList.Size() > 0) {
            const first = modifiedList.First();
            structuralVertices.Add(first);
            first.delete();
            modifiedList.RemoveFirst();
          }
          modifiedList.delete();
        }
      });
    }
    closureVertices.delete();

    const keptVertices: TopoDS_Shape[] = [];
    let candidateCount = 0;
    for (const v of Explorer.findShapes(resultShape, VERTEX)) {
      if (structuralVertices.Contains(v)) {
        keptVertices.push(v);
      } else {
        candidateCount++;
        v.delete();
      }
    }
    structuralVertices.delete();

    if (candidateCount === 0) {
      Explorer.deleteAll(keptVertices);
      return resultShape;
    }

    try {
      const unify = new oc.ShapeUpgrade_UnifySameDomain(resultShape, true, false, false);
      unify.SetSafeInputMode(false);
      for (const v of keptVertices) {
        unify.KeepShape(v);
      }
      unify.Build();
      const unified = unify.Shape();

      const checker = new oc.BRepCheck_Analyzer(unified, true, true);
      const valid = checker.IsValid();
      checker.delete();
      if (!valid) {
        unify.delete();
        unified.delete();
        return resultShape;
      }

      const builderHistory = builder.History();
      const unifyHistory = unify.History();
      builderHistory.Merge(unifyHistory);
      unifyHistory.delete();
      builderHistory.delete();
      unify.delete();
      return unified;
    } catch {
      return resultShape;
    } finally {
      Explorer.deleteAll(keptVertices);
    }
  }

  static fuseFaces(args: Shape[]): {
    result: Shape[];
    modifiedShapes: Shape[];
    newShapes: Shape[];
  } {
    const oc = getOC();
    const builder = new oc.BRepAlgoAPI_Fuse();
    const progress = new oc.Message_ProgressRange();
    const scratch: { delete(): void }[] = [];
    let unify: { delete(): void } | null = null;
    try {
      builder.SetNonDestructive(true);
      builder.SetRunParallel(true);

      const argsList = new oc.TopTools_ListOfShape();
      scratch.push(argsList);
      for (const arg of args) {
        argsList.Append(arg.getShape()).delete();
      }

      const empty = ShapeOps.makeCompoundRaw([]);
      const list = new oc.TopTools_ListOfShape();
      scratch.push(empty, list);
      list.Append(empty).delete();
      builder.SetArguments(list);

      builder.SetTools(argsList);

      builder.Build(progress);

      const resultShape = builder.Shape();
      scratch.push(resultShape);

      unify = new oc.ShapeUpgrade_UnifySameDomain(resultShape, true, true, false);
      (unify as any).Build();
      const mergedShape = (unify as any).Shape();
      scratch.push(mergedShape);

      const rawShapes = Explorer.findAllShapes(mergedShape);

      if (rawShapes.length === args.length || rawShapes.length === 0) {
        Explorer.deleteAll(rawShapes);
        return {
          result: args,
          newShapes: [],
          modifiedShapes: []
        }
      }

      const result = rawShapes.map(s => ShapeFactory.adopt(s));

      const modifiedShapes: Shape[] = [];
      for (const shape of args) {
        if (builder.IsDeleted(shape.getShape())) {
          modifiedShapes.push(shape);
        }
      }

      const newShapes: Shape[] = [];

      for (const s of result) {
        const existsInArgs = args.some(arg => arg.getShape().IsPartner(s.getShape()));

        if (!existsInArgs) {
          newShapes.push(s);
        }
      }

      // The cleaned wrappers are what the caller keeps; the pre-clean ones
      // were only ever the inputs to that cleanup.
      const cleanResult = result.map(s => ShapeOps.cleanShape(s));
      const cleanNewShapes = newShapes.map(s => ShapeOps.cleanShape(s));
      for (const s of result) s.dispose();

      return { result: cleanResult, newShapes: cleanNewShapes, modifiedShapes };
    } finally {
      unify?.delete();
      Explorer.deleteAll(scratch);
      BooleanBuilders.release(builder);
      progress.delete();
    }
  }

  static splitShape(shape: Shape, tool: Shape): Shape[] {
    const oc = getOC();
    // The API splitter, not BOPAlgo_Splitter: that one keeps its
    // intersection data on the heap however it is released (BooleanBuilders).
    const splitter = new oc.BRepAlgoAPI_Splitter();
    splitter.SetRunParallel(true);
    splitter.SetNonDestructive(true);
    const args = new oc.TopTools_ListOfShape();
    args.Append(shape.getShape());
    const tools = new oc.TopTools_ListOfShape();
    tools.Append(tool.getShape());
    splitter.SetArguments(args);
    splitter.SetTools(tools);

    const progress = new oc.Message_ProgressRange();
    splitter.Build(progress);
    progress.delete();
    args.delete();
    tools.delete();

    if (!splitter.IsDone() || splitter.HasErrors()) {
      BooleanBuilders.release(splitter);
      throw new Error("Splitter failed");
    }

    const resultShape = splitter.Shape();
    BooleanBuilders.release(splitter);

    if (Explorer.isSolid(resultShape)) {
      return [ShapeFactory.adopt(resultShape)];
    }

    try {
      return Explorer.findShapes(resultShape, Explorer.getOcShapeType("solid"))
        .map(s => ShapeFactory.adopt(s));
    } finally {
      resultShape.delete();
    }
  }

  static common(args: Shape[]): {
    result: Shape[];
    modifiedShapes: Shape[];
    newShapes: Shape[];
  } {
    const oc = getOC();

    const inputs = BooleanOps.normalizeMixedInputs(args.map(a => a.getShape()));
    const argsList = new oc.TopTools_ListOfShape();
    for (const raw of inputs.raws) {
      argsList.Append(raw).delete();
    }

    const progress = new oc.Message_ProgressRange();

    const builder = new oc.BOPAlgo_CellsBuilder();
    builder.SetArguments(argsList);
    argsList.delete();
    builder.SetNonDestructive(true);
    builder.SetCheckInverted(true);
    builder.SetRunParallel(true);
    builder.Perform(progress);

    if (builder.HasErrors()) {
      BooleanBuilders.release(builder);
      progress.delete();
      inputs.direct?.dispose();
      throw new Error('Common operation failed');
    }

    builder.RemoveAllFromResult();
    const inside = new oc.TopTools_ListOfShape();
    for (const arg of args) {
      inside.Append(arg.getShape()).delete();
    }

    const outside = new oc.TopTools_ListOfShape();
    builder.AddToResult(inside, outside, 0, false);
    inside.delete();
    outside.delete();
    builder.MakeContainers()

    const resultShape = builder.Shape();

    const rawShapes = Explorer.findAllShapes(resultShape);
    const result = rawShapes.map(s => ShapeFactory.adopt(s));
    resultShape.delete();

    const modifiedShapes: Shape[] = [];

    args.forEach((shape, index) => {
      if (builder.IsDeleted(inputs.raws[index])) {
        modifiedShapes.push(shape);
      }
      else {
        const modified = builder.Modified(inputs.raws[index]);
        if (modified.Size() > 0) {
          modifiedShapes.push(shape);
        }
        modified.delete();
      }
    });

    BooleanBuilders.release(builder);
    progress.delete();
    inputs.direct?.dispose();

    const newShapes: Shape[] = [];

    for (const s of result) {
      const existsInArgs = inputs.raws.some(raw => raw.IsPartner(s.getShape()));

      if (!existsInArgs) {
        newShapes.push(s);
      }
    }

    const cleanResult = result.map(s => ShapeOps.cleanShape(s));
    const cleanNewShapes = newShapes.map(s => ShapeOps.cleanShape(s));

    return { result: cleanResult, newShapes: cleanNewShapes, modifiedShapes };
  }

  static doShapesIntersect(shape1: Shape, shape2: Shape): boolean {
    const oc = getOC();
    const raw1 = shape1.getShape();
    const raw2 = shape2.getShape();

    const bbox1 = new oc.Bnd_Box();
    const bbox2 = new oc.Bnd_Box();
    oc.BRepBndLib.Add(raw1, bbox1, false);
    oc.BRepBndLib.Add(raw2, bbox2, false);

    if (bbox1.IsOut(bbox2)) {
      bbox1.delete();
      bbox2.delete();
      return false;
    }

    bbox1.delete();
    bbox2.delete();

    const progress = new oc.Message_ProgressRange();
    const distCalc = new oc.BRepExtrema_DistShapeShape(
      raw1, raw2,
      oc.Extrema_ExtFlag.Extrema_ExtFlag_MIN,
      oc.Extrema_ExtAlgo.Extrema_ExtAlgo_Grad,
      progress
    );

    distCalc.SetMultiThread(true);

    const distance = distCalc.IsDone() ? distCalc.Value() : Infinity;
    distCalc.delete();

    if (distance <= 0) {
      return true;
    }

    const common = new oc.BRepAlgoAPI_Common(raw1, raw2, progress);
    common.SetRunParallel(true);
    common.Build(new oc.Message_ProgressRange());

    if (!common.IsDone()) {
      BooleanBuilders.release(common);
      return false;
    }

    const props = new oc.GProp_GProps();
    oc.BRepGProp.VolumeProperties(common.Shape(), props, false, false, false);
    const volume = props.Mass();

    props.delete();
    BooleanBuilders.release(common);

    return volume > mmTol3(1e-9);
  }
}
