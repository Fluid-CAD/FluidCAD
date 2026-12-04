import type { BRepBuilderAPI_MakeShape, TopAbs_ShapeEnum, TopoDS_Shape } from "ocjs-fluidcad";
import { getOC } from "../oc/init.js";
import { Explorer } from "../oc/explorer.js";
import { OrientedFaces } from "../oc/oriented-faces.js";
import { ShapeOps } from "../oc/shape-ops.js";
import { Face } from "./face.js";
import { Edge } from "./edge.js";
import { Shape } from "./shape.js";

export type ShapeHistoryRecord<T> = {
  sources: T[];
  results: T[];
};

/**
 * What the history and colour readers ask of an operation: its result, and
 * what became of each face and edge of its input. A kernel maker answers
 * it; so does a history recorded by hand over a finished result (see
 * `DeleteFaceOps`), for an operation no single maker performs.
 */
export type ShapeMaker = Pick<BRepBuilderAPI_MakeShape, 'Shape' | 'Modified' | 'Generated' | 'IsDeleted'>;

export type ShapeHistory = {
  addedFaces: Face[];
  modifiedFaces: ShapeHistoryRecord<Face>[];
  generatedFaces: ShapeHistoryRecord<Face>[];
  removedFaces: Face[];
  addedEdges: Edge[];
  modifiedEdges: ShapeHistoryRecord<Edge>[];
  generatedEdges: ShapeHistoryRecord<Edge>[];
  removedEdges: Edge[];
};

export class ShapeHistoryTracker {
  /** Every wrapper a history holds — sources and results of each record, the removed and the added. */
  static shapesOf(history: ShapeHistory): Shape[] {
    const out: Shape[] = [];
    const records = [...history.modifiedFaces, ...history.generatedFaces, ...history.modifiedEdges, ...history.generatedEdges];
    for (const record of records) {
      out.push(...record.sources, ...record.results);
    }
    out.push(...history.addedFaces, ...history.removedFaces, ...history.addedEdges, ...history.removedEdges);
    return out;
  }

  /**
   * A history collected over several inputs, split by input: for each, the
   * records about its own faces and edges — what each became, or that it
   * went — and, apart, what belongs to none of them: the additions. For an
   * operation whose inputs have different owners, each of which records
   * its own share of the lineage. The wrappers are the history's, shared.
   */
  static partition(history: ShapeHistory, inputs: readonly Shape[]): { parts: ShapeHistory[]; rest: ShapeHistory } {
    const oc = getOC();
    const empty = (): ShapeHistory => ({
      addedFaces: [], modifiedFaces: [], generatedFaces: [], removedFaces: [],
      addedEdges: [], modifiedEdges: [], generatedEdges: [], removedEdges: [],
    });
    const parts = inputs.map(empty);
    const rest: ShapeHistory = { ...empty(), addedFaces: history.addedFaces, addedEdges: history.addedEdges };
    const owned = inputs.map(input => {
      const map = new oc.TopTools_MapOfShape();
      for (const kind of [oc.TopAbs_ShapeEnum.TopAbs_FACE, oc.TopAbs_ShapeEnum.TopAbs_EDGE] as TopAbs_ShapeEnum[]) {
        Explorer.withShapes(input.getShape(), kind, raws => raws.forEach(raw => map.Add(raw)));
      }
      return map;
    });
    try {
      const ownerOf = (source: Shape): ShapeHistory => {
        const at = owned.findIndex(map => map.Contains(source.getShape()));
        return at < 0 ? rest : parts[at];
      };
      history.modifiedFaces.forEach(record => ownerOf(record.sources[0]).modifiedFaces.push(record));
      history.generatedFaces.forEach(record => ownerOf(record.sources[0]).generatedFaces.push(record));
      history.modifiedEdges.forEach(record => ownerOf(record.sources[0]).modifiedEdges.push(record));
      history.generatedEdges.forEach(record => ownerOf(record.sources[0]).generatedEdges.push(record));
      history.removedFaces.forEach(face => ownerOf(face).removedFaces.push(face));
      history.removedEdges.forEach(edge => ownerOf(edge).removedEdges.push(edge));
      return { parts, rest };
    } finally {
      owned.forEach(map => map.delete());
    }
  }

  /**
   * Remap a list of pre-operation faces through a `ShapeHistory`'s
   * modifications. For each input face:
   *   - If it appears as a source in `modifiedFaces`, emit the corresponding
   *     result faces (1:N).
   *   - Otherwise, pass it through unchanged (it survived the operation with
   *     the same TShape pointer).
   *
   * Use this to keep classification arrays (start/end/side/…) valid after a
   * fusion has modified some of their faces.
   */
  static remapFaces(faces: Face[], history: ShapeHistory): Face[] {
    const result: Face[] = [];
    for (const face of faces) {
      const record = history.modifiedFaces.find(m =>
        m.sources.some(s => s.getShape().IsSame(face.getShape()))
      );
      if (record) {
        result.push(...record.results);
      } else {
        result.push(face);
      }
    }
    return result;
  }

  static remapEdges(edges: Edge[], history: ShapeHistory): Edge[] {
    const result: Edge[] = [];
    for (const edge of edges) {
      const record = history.modifiedEdges.find(m =>
        m.sources.some(s => s.getShape().IsSame(edge.getShape()))
      );
      if (record) {
        result.push(...record.results);
      } else {
        result.push(edge);
      }
    }
    return result;
  }

  /**
   * Collect history for `inputs` against `maker`'s output. When `opts.skipAdded`
   * is set, the added* fields come back empty — callers that compute additions
   * themselves (e.g. `recordFusionHistory` aggregates across all scene shapes)
   * skip the per-call output traversal and per-result claimed-map updates.
   *
   * Every face the history returns is canonicalized to its instance in the
   * output ({@link OrientedFaces}): the maker's image lists carry no
   * in-result orientation, and the faces recorded here become classified
   * buckets and lineage whose normals must be the solid's. A caller that
   * collects several times against one maker passes its own
   * `opts.resultFaces` so the output is indexed once.
   */
  static collect(
    maker: ShapeMaker,
    inputs: Shape[],
    opts: { skipAdded?: boolean; resultFaces?: OrientedFaces } = {},
  ): ShapeHistory {
    const oc = getOC();
    const FACE = oc.TopAbs_ShapeEnum.TopAbs_FACE as TopAbs_ShapeEnum;
    const EDGE = oc.TopAbs_ShapeEnum.TopAbs_EDGE as TopAbs_ShapeEnum;

    const skipAdded = opts.skipAdded === true;
    const output = maker.Shape();
    const outputFaces = skipAdded ? [] : Explorer.findShapes(output, FACE);
    const outputEdges = skipAdded ? [] : Explorer.findShapes(output, EDGE);
    const resultFaces = opts.resultFaces ?? new OrientedFaces(output);

    try {
      const faces = ShapeHistoryTracker.collectForType(
        maker,
        inputs,
        FACE,
        outputFaces,
        (raw) => resultFaces.wrapFace(raw),
        skipAdded,
      );
      const edges = ShapeHistoryTracker.collectForType(
        maker,
        inputs,
        EDGE,
        outputEdges,
        (raw) => Edge.fromTopoDSEdge(Explorer.toEdge(raw)),
        skipAdded,
      );

      return {
        addedFaces: faces.added,
        modifiedFaces: faces.modified,
        generatedFaces: faces.generated,
        removedFaces: faces.removed,
        addedEdges: edges.added,
        modifiedEdges: edges.modified,
        generatedEdges: edges.generated,
        removedEdges: edges.removed,
      };
    } finally {
      if (resultFaces !== opts.resultFaces) {
        resultFaces.delete();
      }
      // Every wrapper took its own copy; the explorer's and the maker's go.
      Explorer.deleteAll(outputFaces);
      Explorer.deleteAll(outputEdges);
      output.delete();
    }
  }

  private static collectForType<T extends Shape>(
    maker: ShapeMaker,
    inputs: Shape[],
    type: TopAbs_ShapeEnum,
    outputRaws: TopoDS_Shape[],
    wrap: (raw: TopoDS_Shape) => T,
    skipAdded: boolean,
  ) {
    const oc = getOC();

    const modified: ShapeHistoryRecord<T>[] = [];
    const generated: ShapeHistoryRecord<T>[] = [];
    const removed: T[] = [];

    // Track which output raws are claimed by a Modified/Generated record so the
    // remaining outputs can be reported as pure additions. An input the maker
    // hands back as it was claims itself: it was there before, and is no more
    // an addition than its modified neighbours. When `skipAdded`, we don't
    // compute additions, so skip the bookkeeping entirely.
    const claimed = skipAdded ? null : new oc.TopTools_MapOfShape();

    const isOfType = (raw: TopoDS_Shape) => raw.ShapeType() === type;

    for (const input of inputs) {
      const inputRaws = Explorer.findShapes(input.getShape(), type);
      // Copies the wrappers below do not keep: the image lists' entries and
      // the explorer's.
      const scratch: TopoDS_Shape[] = [...inputRaws];

      for (const inputRaw of inputRaws) {
        if (claimed) {
          claimed.Add(inputRaw);
        }
        const modifiedAll = ShapeOps.shapeListToArray(maker.Modified(inputRaw));
        const generatedAll = ShapeOps.shapeListToArray(maker.Generated(inputRaw));
        scratch.push(...modifiedAll, ...generatedAll);
        const modifiedRaws = modifiedAll.filter(isOfType);
        const generatedRaws = generatedAll.filter(isOfType);

        if (modifiedRaws.length > 0) {
          modified.push({
            sources: [wrap(inputRaw)],
            results: modifiedRaws.map(wrap),
          });
          if (claimed) {
            for (const r of modifiedRaws) {
              claimed.Add(r);
            }
          }
        }

        if (generatedRaws.length > 0) {
          generated.push({
            sources: [wrap(inputRaw)],
            results: generatedRaws.map(wrap),
          });
          if (claimed) {
            for (const r of generatedRaws) {
              claimed.Add(r);
            }
          }
        }

        // IsDeleted is only meaningful when the input has no successor. If
        // Modified or Generated produced anything, that record already
        // captures its fate — skip the (relatively expensive) IsDeleted call.
        if (modifiedRaws.length === 0 && generatedRaws.length === 0
          && maker.IsDeleted(inputRaw)) {
          removed.push(wrap(inputRaw));
        }
      }
      Explorer.deleteAll(scratch);
    }

    const added: T[] = [];
    if (claimed) {
      for (const raw of outputRaws) {
        if (!claimed.Contains(raw)) {
          added.push(wrap(raw));
        }
      }
      claimed.delete();
    }

    return { added, modified, generated, removed };
  }
}
