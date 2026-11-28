import type { TopoDS_Edge, TopoDS_Wire, TopAbs_ShapeEnum, TopoDS_Vertex, TopoDS_Face } from "ocjs-fluidcad";
import { getOC } from "./init.js";
import { Vector3d } from "../math/vector3d.js";
import { Point } from "../math/point.js";
import { Wire } from "../common/wire.js";
import { Edge } from "../common/edge.js";
import { Vertex } from "../common/vertex.js";
import { Explorer } from "./explorer.js";
import { Convert } from "./convert.js";
import { Plane } from "../math/plane.js";
import { ShapeOps } from "./shape-ops.js";
import { mmTol } from "../units/tolerance.js";
import { inheritHelixGeometry } from "./helix-metadata.js";

/**
 * One step of a walk along edges: an edge, and whether the walk runs it the
 * way its curve does (`forward`) or against it — whatever the orientation
 * the edge itself carries.
 */
export type WalkStep = { edge: Edge; forward: boolean };

export class WireOps {
  static isCW(wire: Wire, normal: Vector3d): boolean {
    return WireOps.isCWRaw(wire.getShape() as TopoDS_Wire, normal);
  }

  static makeWireFromEdges(edges: Edge[]): Wire {
    return inheritHelixGeometry(Wire.fromTopoDSWire(WireOps.makeWireFromEdgesRaw(edges.map(e => e.getShape() as TopoDS_Edge))), edges);
  }

  static reverseWire(wire: Wire): Wire {
    return inheritHelixGeometry(Wire.fromTopoDSWire(WireOps.reverseWireRaw(wire.getShape() as TopoDS_Wire)), [wire]);
  }

  static buildWire(edges: Edge[]): Wire {
    return inheritHelixGeometry(Wire.fromTopoDSWire(WireOps.buildWireRaw(edges.map(e => e.getShape() as TopoDS_Edge))), edges);
  }

  static offsetWire(shape: Wire | Edge, distance: number, isOpen: boolean, plane?: Plane): Wire {
    const wire = shape instanceof Wire ? shape : WireOps.makeWireFromEdges([shape]);
    return Wire.fromTopoDSWire(WireOps.offsetWireRaw(wire.getShape() as TopoDS_Wire, distance, isOpen, plane));
  }

  /**
   * Offsets a wire by `distance` on `plane`, handling open/closed wires and
   * negative distances.
   *
   * The plane is passed as a reference face so BRepOffsetAPI_MakeOffset can
   * resolve an offset direction even for wires with no curvature to imply a
   * plane (e.g. a single straight segment, which otherwise fails outright).
   *
   * For open wires a negative distance offsets to the *opposite* side — the
   * face-based offset does not flip sides on a sign change by itself, so the
   * wire is reversed, offset by the magnitude, then reversed back.
   *
   * For closed wires the sign means outward (+) / inward (-) regardless of
   * the wire's own direction. BRepOffsetAPI_MakeOffset offsets relative to
   * the direction of travel, so a clockwise wire — a projected hole loop, a
   * hand-drawn clockwise polyline — would otherwise swap sides and every
   * consumer that reads the sign as inward/outward (the thin-profile ring
   * builder picks its outer/inner wire from it) would build an inverted
   * region. The wire is normalized to counter-clockwise around the plane
   * normal for the offset and the result is handed back in the caller's
   * direction. The plane-less offset is tried first (the path circles rely
   * on) and the face-based offset is the fallback.
   */
  static offsetWireOnPlane(wire: Wire, distance: number, isClosed: boolean, plane: Plane): Wire {
    if (!isClosed) {
      if (distance < 0) {
        const reversed = WireOps.reverseWire(wire);
        const offsetResult = WireOps.offsetWire(reversed, -distance, true, plane);
        return WireOps.reverseWire(offsetResult);
      }
      return WireOps.offsetWire(wire, distance, true, plane);
    }

    const clockwise = WireOps.isCW(wire, plane.normal);
    const source = clockwise ? WireOps.reverseWire(wire) : wire;
    let result: Wire;
    try {
      result = WireOps.offsetWire(source, distance, false);
    } catch {
      result = WireOps.offsetWire(source, distance, false, plane);
    }
    return clockwise ? WireOps.reverseWire(result) : result;
  }

  static isCWRaw(wire: TopoDS_Wire, normal: Vector3d): boolean {
    const oc = getOC();
    const adaptor = new oc.BRepAdaptor_CompCurve(wire, false);
    const u0 = adaptor.FirstParameter();
    const u1 = adaptor.LastParameter();
    if (!(u1 > u0)) {
      // A wire of INTERNAL/EXTERNAL edges has nothing to traverse; sampling
      // it faults inside OCC instead of throwing.
      adaptor.delete();
      throw new Error("Wire orientation: the wire has no traversable edges");
    }
    const N = 64;
    let signedArea = 0;

    for (let i = 0; i < N; i++) {
      const ua = u0 + (u1 - u0) * i / N;
      const ub = u0 + (u1 - u0) * (i + 1) / N;
      const a = adaptor.Value(ua);
      const b = adaptor.Value(ub);

      signedArea += (a.Y() * b.Z() - a.Z() * b.Y()) * normal.x
                  + (a.Z() * b.X() - a.X() * b.Z()) * normal.y
                  + (a.X() * b.Y() - a.Y() * b.X()) * normal.z;

      a.delete();
      b.delete();
    }
    adaptor.delete();

    return signedArea < 0;
  }

  /**
   * Groups edges into connected chains — one wire per chain — via
   * `ShapeAnalysis_FreeBounds.ConnectEdgesToWires`. Edge ends within
   * `tolerance` of each other connect; disconnected groups come back as
   * separate wires (e.g. a guide sketch holding a curve and its mirror).
   *
   * V8-binding gotcha: the plain-name dispatcher can resolve to the
   * deprecated out-parameter overload, which returns a `{ wires }` envelope
   * instead of the sequence itself — unwrap at runtime.
   */
  static connectEdgesToWires(edges: Edge[], tolerance = mmTol(1e-6)): Wire[] {
    const oc = getOC();
    const input = new oc.NCollection_HSequence_TopoDS_Shape();
    for (const edge of edges) {
      input.Append(edge.getShape());
    }

    const result = oc.ShapeAnalysis_FreeBounds.ConnectEdgesToWires(input, tolerance, false) as any;
    const isEnvelope = result && typeof result.Sequence !== "function" && result.wires;
    const handle = isEnvelope ? result.wires : result;

    const wires: Wire[] = [];
    // `Sequence()` and each `Value(i)` are copies of their own: every
    // wrapper takes a typed copy, and the rest go here.
    const sequence = handle.Sequence();
    for (let i = 1; i <= sequence.Length(); i++) {
      const value = sequence.Value(i);
      wires.push(inheritHelixGeometry(Wire.fromTopoDSWire(oc.TopoDS.Wire(value)), edges));
      value.delete();
    }
    sequence.delete();

    input.delete();
    if (isEnvelope && typeof result[Symbol.dispose] === "function") {
      result[Symbol.dispose]();
    } else if (typeof handle.delete === "function") {
      handle.delete();
    }
    return wires;
  }

  static makeWireFromEdgesRaw(edges: TopoDS_Edge[]): TopoDS_Wire {
    const oc = getOC();
    const wireMaker = new oc.BRepBuilderAPI_MakeWire();
    const edgeList = new oc.TopTools_ListOfShape();

    for (const edge of edges) {
      const typed = oc.TopoDS.Edge(edge);
      edgeList.Append(typed).delete();
      typed.delete();
    }

    wireMaker.Add(edgeList);
    edgeList.delete();

    if (!wireMaker.IsDone()) {
      wireMaker.delete();
      throw new Error("Failed to create wire from edges");
    }

    const wire = wireMaker.Wire();
    wireMaker.delete();
    return wire;
  }

  static reverseWireRaw(wire: TopoDS_Wire): TopoDS_Wire {
    const oc = getOC();
     const wd = new oc.ShapeExtend_WireData(wire, true, true);
    wd.Reverse();
    const result = wd.Wire();
    wd.delete();
    return result;

    // const oc = getOC();
    // return oc.TopoDS.Wire(wire.Reversed());
  }

  static buildWireRaw(edges: TopoDS_Edge[]): TopoDS_Wire {
    const oc = getOC();
    const wireMaker = new oc.BRepBuilderAPI_MakeWire();

    for (const edge of edges) {
      wireMaker.Add(edge);
    }

    if (!wireMaker.IsDone()) {
      wireMaker.delete();
      throw new Error("Failed to create Wire: " + wireMaker.Error());
    }

    const wire = wireMaker.Wire();
    wireMaker.delete();
    return wire;
  }

  static fixWire(wire: Wire, plane: Plane): Wire {
    const oc = getOC();
    const [pln, disposePlane] = Convert.toGpPln(plane);
    const faceMaker = new oc.BRepBuilderAPI_MakeFace(pln)
    if (!faceMaker.IsDone()) {
      faceMaker.delete();
      disposePlane();
      throw new Error("Failed to create face for wire fixing");
    }

    const face = faceMaker.Face();
    faceMaker.delete();
    const fixedWire = WireOps.fixWireRaw(wire.getShape() as TopoDS_Wire, face);
    disposePlane();
    return Wire.fromTopoDSWire(fixedWire);
  }

  static fixWireRaw(wire: TopoDS_Wire, face: TopoDS_Face): TopoDS_Wire {
    const oc = getOC();
    const fixer = new oc.ShapeFix_Wire(wire, face, oc.Precision.Confusion());
    fixer.FixDegenerated();
    fixer.FixGaps2d();
    fixer.FixEdgeCurves();
    fixer.FixConnected(oc.Precision.Confusion());
    fixer.FixReorder(true);

    fixer.Perform()
    const fixed = fixer.Wire();
    fixer.delete();
    return oc.TopoDS.Wire(fixed);
  }

  /**
   * Returns the two chain-end vertices of a connected edge set, or a single
   * vertex (start === end) for a closed loop. Returns null if branching is
   * detected (more than two unique endpoints).
   *
   * "Chain end" is a vertex that appears in exactly one edge; interior junction
   * vertices appear in two or more. Vertex equivalence is tolerance-based so
   * boundary representations with separately-built endpoints still match.
   */
  static findChainEndpoints(edges: Edge[]): { start: Vertex, end: Vertex } | null {
    if (edges.length === 0) {
      return null;
    }

    const entries: { vertex: Vertex, count: number }[] = [];
    const findOrAdd = (vertex: Vertex) => {
      for (const entry of entries) {
        if (WireOps.verticesMatch(entry.vertex, vertex)) {
          return entry;
        }
      }
      const created = { vertex, count: 0 };
      entries.push(created);
      return created;
    };

    for (const edge of edges) {
      findOrAdd(edge.getFirstVertex()).count++;
      findOrAdd(edge.getLastVertex()).count++;
    }

    const ends = entries.filter(e => e.count === 1);

    if (ends.length === 0) {
      const v = edges[0].getFirstVertex();
      return { start: v, end: v };
    }

    if (ends.length === 2) {
      return { start: ends[0].vertex, end: ends[1].vertex };
    }

    return null;
  }

  /**
   * Builds one or more wires from a connected edge group. Edges that share
   * exact vertices go through `BRepBuilderAPI_MakeWire`, preserving the
   * incoming order/orientation semantics. When that fails — edges that only
   * meet within `tolerance`, e.g. hand-drawn sketch profiles whose endpoints
   * miss by a few hundredths — the group is chained tolerantly via
   * `ShapeAnalysis_FreeBounds.ConnectEdgesToWires`, which also reorients
   * edges consistently along the chain.
   */
  static makeChainWires(edges: Edge[], tolerance: number): Wire[] {
    try {
      return [WireOps.makeWireFromEdges(edges)];
    } catch {
      return WireOps.connectEdgesToWires(edges, tolerance);
    }
  }

  /**
   * Edges chained into wires — exact first, then within the size-relative
   * {@link connectTolerance} hand-drawn profiles need — one wire per
   * connected chain, chains in the order of their earliest edge. The one
   * chaining of loose edges: a section's and a projection's edges go
   * through it, and a curve argument's edges and a preview's picks are
   * chained the same way by `CurveOperand.chain`, which sets closed edges
   * apart first.
   */
  static chainEdges(edges: readonly Edge[]): Wire[] {
    const tolerance = WireOps.connectTolerance([...edges]);
    return WireOps.groupConnectedEdges([...edges], tolerance)
      .flatMap(group => WireOps.makeChainWires(group, tolerance));
  }

  /**
   * A wire of its own along a walk: a copy of each edge — topology of its
   * own, the curve shared — turned to run the way the walk does, the copies
   * joined in the order given. Two consecutive ends share one vertex,
   * whether they met exactly or only within `tolerance`, and so do the last
   * end and the first of a `closed` walk. The wire lists its edges in the
   * walk's order (`Wire.alongWalk`), a closed one from the walk's first
   * edge.
   *
   * Edges that share a vertex among themselves keep sharing it: they are
   * copied together. Nothing of the result is a shape of its sources, so a
   * source that is removed or changed later leaves the wire as it is.
   */
  static wireAlong(steps: readonly WalkStep[], tolerance: number, closed: boolean): Wire {
    const oc = getOC();
    const compound = ShapeOps.makeCompoundRaw(steps.map(step => step.edge.getShape()));
    const copier = new oc.BRepBuilderAPI_Copy(compound, false, false);
    const data = new oc.ShapeExtend_WireData();
    const fixer = new oc.ShapeFix_Wire();
    try {
      for (const step of steps) {
        const image = copier.ModifiedShape(step.edge.getShape());
        const turned = image.Oriented(step.forward ? oc.TopAbs_Orientation.TopAbs_FORWARD : oc.TopAbs_Orientation.TopAbs_REVERSED);
        const edge = oc.TopoDS.Edge(turned);
        data.Add(edge, 0);
        edge.delete();
        turned.delete();
        image.delete();
      }
      fixer.Load(data);
      // Joint `i` is where edge `i` starts: at the end of the edge before
      // it, and for the first edge of a closed walk at the end of the last.
      // One edge has no joint to make: closed, its two ends are one vertex.
      const firstJoint = closed ? 1 : 2;
      for (let i = firstJoint; steps.length > 1 && i <= steps.length; i++) {
        fixer.FixConnected(i, tolerance, true);
      }
      const raw = fixer.Wire();
      if (closed) {
        raw.Closed(true);
      }
      const walked: Edge[] = [];
      for (let i = 1; i <= data.NbEdges(); i++) {
        walked.push(Edge.fromTopoDSEdge(data.Edge(i)));
      }
      const sources = steps.map(step => step.edge);
      walked.forEach(edge => inheritHelixGeometry(edge, sources));
      return inheritHelixGeometry(Wire.alongWalk(raw, walked), sources);
    } finally {
      fixer.delete();
      data.delete();
      copier.delete();
      compound.delete();
    }
  }

  /**
   * Endpoint-connect tolerance for chaining sketch profile edges: 1/1000 of
   * the largest single-edge extent, floored at 1e-6. Relative to edge size so
   * tiny sketches don't get unrelated geometry merged, while a few
   * hundredths of drawing slop on a normal-sized profile still chains.
   * Every consumer of one profile (op build, its ghost, its selection check)
   * must chain with the same tolerance or they disagree on adjacency.
   */
  static connectTolerance(edges: Edge[]): number {
    let size = 0;
    for (const edge of edges) {
      const bbox = ShapeOps.getBoundingBox(edge);
      size = Math.max(size, bbox.maxX - bbox.minX, bbox.maxY - bbox.minY, bbox.maxZ - bbox.minZ);
    }
    // The relative part is unit-free; only the absolute floor is a length.
    return Math.max(mmTol(1e-6), size * 1e-3);
  }

  /**
   * The plane every edge lies in, or null when there is none — the edges
   * leave every plane, or they are collinear and lie in all of them. The
   * origin is the foot of the perpendicular from the world origin, as
   * `FaceOps` gives a planar face's plane, so the same plane compares equal
   * however it was found.
   */
  static planeOfEdges(edges: Edge[]): Plane | null {
    if (edges.length === 0) {
      return null;
    }
    const oc = getOC();
    const compound = ShapeOps.makeCompoundRaw(edges.map(edge => edge.getShape()));
    const finder = new oc.BRepBuilderAPI_FindPlane(compound, mmTol(1e-6));
    try {
      if (!finder.Found()) {
        return null;
      }
      const plane = finder.Plane();
      const pln = plane.Pln();
      const location = pln.Location();
      const axis = pln.Axis();
      const direction = axis.Direction();
      try {
        const normal = new Vector3d(direction.X(), direction.Y(), direction.Z()).normalize();
        const along = normal.dot(new Vector3d(location.X(), location.Y(), location.Z()));
        const origin = normal.multiply(along);
        return Plane.upright(new Point(origin.x, origin.y, origin.z), normal);
      } finally {
        direction.delete();
        axis.delete();
        location.delete();
        pln.delete();
        plane.delete();
      }
    } finally {
      finder.delete();
      compound.delete();
    }
  }

  static groupConnectedEdges(edges: Edge[], tolerance = mmTol(1e-7)): Edge[][] {
    if (edges.length === 0) {
      return [];
    }

    const visited = new Set<number>();
    const groups: Edge[][] = [];

    // Each edge's endpoints, read once: the vertex wrappers the reads go
    // through are freed as they are read (a same vertex is a zero distance).
    const ends = edges.map(edge => [edge.getFirstPoint(), edge.getLastPoint()] as const);
    const tolSq = tolerance * tolerance;
    const match = (a: Point, b: Point) => {
      const dx = a.x - b.x;
      const dy = a.y - b.y;
      const dz = a.z - b.z;
      return (dx * dx + dy * dy + dz * dz) < tolSq;
    };

    for (let i = 0; i < edges.length; i++) {
      if (visited.has(i)) {
        continue;
      }

      const group: Edge[] = [];
      const queue = [i];
      visited.add(i);

      while (queue.length > 0) {
        const idx = queue.shift()!;
        group.push(edges[idx]);

        const [v1, v2] = ends[idx];

        for (let j = 0; j < edges.length; j++) {
          if (visited.has(j)) {
            continue;
          }

          const [ov1, ov2] = ends[j];

          if (
            match(v1, ov1) || match(v1, ov2) ||
            match(v2, ov1) || match(v2, ov2)
          ) {
            visited.add(j);
            queue.push(j);
          }
        }
      }

      groups.push(group);
    }

    return groups;
  }

  private static verticesMatch(v1: Vertex, v2: Vertex, tolerance = mmTol(1e-7)): boolean {
    if (v1.compareTo(v2)) {
      return true;
    }
    const p1 = v1.toPoint();
    const p2 = v2.toPoint();
    const dx = p1.x - p2.x;
    const dy = p1.y - p2.y;
    const dz = p1.z - p2.z;
    return (dx * dx + dy * dy + dz * dz) < tolerance * tolerance;
  }

  static offsetFaceOutline(face: TopoDS_Face, distance: number): Wire[] {
    return WireOps.offsetFaceOutlineRaw(face, distance).map(w => Wire.fromTopoDSWire(w));
  }

  /**
   * Offsets ALL wires of a planar face together by initializing
   * BRepOffsetAPI_MakeOffset with the face itself. Unlike per-wire offsets,
   * this gives region semantics: a positive distance grows the face outline
   * outward while holes shrink, and colliding offset wires merge instead of
   * self-intersecting.
   */
  static offsetFaceOutlineRaw(face: TopoDS_Face, distance: number): TopoDS_Wire[] {
    const oc = getOC();
    const maker = new oc.BRepOffsetAPI_MakeOffset();
    maker.Init(face, oc.GeomAbs_JoinType.GeomAbs_Arc, false);
    maker.Perform(distance, 0);

    if (!maker.IsDone()) {
      maker.delete();
      throw new Error("Failed to offset face outline");
    }

    const result = maker.Shape();
    maker.delete();

    if (Explorer.isWire(result)) {
      return [oc.TopoDS.Wire(result)];
    }

    const wires = Explorer.findShapes<TopoDS_Wire>(result, oc.TopAbs_ShapeEnum.TopAbs_WIRE as TopAbs_ShapeEnum);
    if (wires.length === 0) {
      throw new Error("Offset produced no wires");
    }
    return wires.map(w => oc.TopoDS.Wire(w));
  }

  /**
   * Offset a wire and keep the maker's provenance: which offset edge(s) each
   * spine edge generated. `join` picks the corner treatment — GeomAbs_Arc
   * rounds salient corners with an arc, GeomAbs_Intersection prolongs the two
   * offset edges to their crossing (the sketcher's constrained offset, whose
   * corners are plain coincidents). Same sign, side and plane conventions as
   * {@link offsetWireRaw}; the caller owns the returned wire.
   */
  static offsetWireGenerated(
    wire: Wire,
    distance: number,
    isOpen: boolean,
    plane: Plane | undefined,
    join: 'arc' | 'intersection',
  ): { wire: Wire; generated: (spineEdge: Edge) => Edge[] } {
    const oc = getOC();
    const maker = new oc.BRepOffsetAPI_MakeOffset();
    const joinType = join === 'arc' ? oc.GeomAbs_JoinType.GeomAbs_Arc : oc.GeomAbs_JoinType.GeomAbs_Intersection;
    if (plane) {
      const [pln, disposePlane] = Convert.toGpPln(plane);
      const faceMaker = new oc.BRepBuilderAPI_MakeFace(pln);
      if (!faceMaker.IsDone()) {
        faceMaker.delete();
        disposePlane();
        maker.delete();
        throw new Error("Failed to create reference face for wire offset");
      }
      const face = faceMaker.Face();
      faceMaker.delete();
      disposePlane();
      maker.Init(face, joinType, isOpen);
      // The maker holds its own reference to the reference face.
      face.delete();
    } else {
      maker.Init(joinType, isOpen);
    }
    maker.AddWire(wire.getShape() as TopoDS_Wire);
    maker.Perform(distance, 0);
    if (!maker.IsDone()) {
      maker.delete();
      throw new Error("Failed to offset wire");
    }
    // `Shape()` and the explorer copies are the maker's leftovers: only the
    // typed copy the wrapper takes lives on.
    const result = maker.Shape();
    let resultWire: TopoDS_Wire;
    try {
      if (Explorer.isWire(result)) {
        resultWire = oc.TopoDS.Wire(result);
      } else {
        resultWire = Explorer.withShapes(result, oc.TopAbs_ShapeEnum.TopAbs_WIRE as TopAbs_ShapeEnum, wires => {
          if (wires.length === 0) {
            throw new Error("Offset produced no wires");
          }
          return oc.TopoDS.Wire(wires[0]);
        });
      }
    } catch (error) {
      maker.delete();
      throw error;
    } finally {
      result.delete();
    }
    // Read the provenance for every spine edge NOW — the maker goes with it.
    const provenance = new Map<Edge, Edge[]>();
    for (const spineEdge of wire.getEdges()) {
      const list = maker.Generated(spineEdge.getShape());
      const edges: Edge[] = [];
      // The list's entries are copies: each wrapper takes a typed one.
      const images = ShapeOps.shapeListToArray(list);
      for (const shape of images) {
        if (Explorer.isEdge(shape)) {
          edges.push(Edge.fromTopoDSEdge(oc.TopoDS.Edge(shape)));
        }
      }
      Explorer.deleteAll(images);
      provenance.set(spineEdge, edges);
    }
    maker.delete();
    return {
      wire: Wire.fromTopoDSWire(resultWire),
      generated: (spineEdge) => {
        for (const [edge, edges] of provenance) {
          if (edge === spineEdge || edge.getShape().IsSame(spineEdge.getShape())) {
            return edges;
          }
        }
        return [];
      },
    };
  }

  static offsetWireRaw(wire: TopoDS_Wire, distance: number, isOpen: boolean, plane?: Plane): TopoDS_Wire {
    const oc = getOC();
    const maker = new oc.BRepOffsetAPI_MakeOffset();

    // BRepOffsetAPI_MakeOffset can't infer an offset direction from a wire with
    // no curvature (e.g. a single straight segment), so the face-less Init
    // fails with "Failed to offset wire". Initializing it with a planar
    // reference face supplies the normal it needs — pass `plane` whenever the
    // offset happens on a known sketch/target plane.
    if (plane) {
      const [pln, disposePlane] = Convert.toGpPln(plane);
      const faceMaker = new oc.BRepBuilderAPI_MakeFace(pln);
      if (!faceMaker.IsDone()) {
        faceMaker.delete();
        disposePlane();
        maker.delete();
        throw new Error("Failed to create reference face for wire offset");
      }
      const face = faceMaker.Face();
      faceMaker.delete();
      disposePlane();
      maker.Init(face, oc.GeomAbs_JoinType.GeomAbs_Arc, isOpen);
      // The maker holds its own reference to the reference face.
      face.delete();
    } else {
      maker.Init(oc.GeomAbs_JoinType.GeomAbs_Arc, isOpen);
    }

    maker.AddWire(wire);
    maker.Perform(distance, 0);

    if (!maker.IsDone()) {
      maker.delete();
      throw new Error("Failed to offset wire");
    }

    const result = maker.Shape();
    maker.delete();

    // `Shape()` and the explorer copies are the maker's leftovers: only the
    // typed copy handed back lives on.
    try {
      if (Explorer.isWire(result)) {
        return oc.TopoDS.Wire(result);
      }

      return Explorer.withShapes(result, oc.TopAbs_ShapeEnum.TopAbs_WIRE as TopAbs_ShapeEnum, wires => {
        if (wires.length === 0) {
          throw new Error("Offset produced no wires");
        }
        return oc.TopoDS.Wire(wires[0]);
      });
    } finally {
      result.delete();
    }
  }
}
