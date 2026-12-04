import type { TopoDS_Wire } from "ocjs-fluidcad";
import { WireOps } from "../oc/wire-ops.js";
import { ShapeType } from "./shape-type.js";
import { Shape } from "./shape.js";
import { Vector3d } from "../math/vector3d.js";
import type { Point } from "../math/point.js";
import { Vertex } from "./vertex.js";
import { Explorer } from "../oc/explorer.js";
import { Edge } from "./edge.js";
import type { Face } from "./face.js";
import { EdgeOps } from "../oc/edge-ops.js";

export class Wire extends Shape<TopoDS_Wire> {
  vertices: Vertex[] | null = null;
  edges: Edge[] | null = null;

  constructor(wire: TopoDS_Wire) {
    super(wire);
  }

  getType(): ShapeType {
    return "wire";
  }

  override isWire(): boolean {
    return true;
  }

  isCW(normal: Vector3d): boolean {
    return WireOps.isCW(this, normal);
  }

  getSubShapes(type: 'face'): Face[];
  getSubShapes(type: 'edge'): Edge[];
  getSubShapes(type: ShapeType): Shape[];
  getSubShapes(type: ShapeType): Shape[] {
    if (type === 'edge') {
      return this.getEdges();
    }

    if (type === 'wire') {
      return [this];
    }

    return [];
  }

  getEdges() {
    if (this.edges) {
      return this.edges;
    }

    // Use BRepTools_WireExplorer (via findEdgesInWireOrderWrapped) instead of
    // TopExp_Explorer to get edges in wire-parametric order. TopExp_Explorer
    // returns edges in topology-graph order which varies depending on how the
    // shape was constructed (e.g. mirrored vs original extrusions).
    let edges = Explorer.findEdgesInWireOrderWrapped(this);

    // For closed wires, the starting edge from BRepTools_WireExplorer is still
    // construction-dependent. Normalize by rotating to start from the edge with
    // the lexicographically smallest midpoint, making indices geometry-based.
    if (this.isClosed() && edges.length > 1) {
      edges = Wire.normalizeStartEdge(edges);
    }

    this.edges = edges;
    return this.edges;
  }

  // Rotates the edge list so it starts from the edge with the smallest midpoint
  // (lexicographic x → y → z). This ensures consistent indexing regardless of
  // how OCCT constructed the wire internally.
  private static normalizeStartEdge(edges: Edge[]): Edge[] {
    // unit: length, but a sub-Confusion ordering tie-break — deliberately unscaled.
    const eps = 1e-10;
    let minIdx = 0;
    let minMid = EdgeOps.getEdgeMidPoint(edges[0]);

    for (let i = 1; i < edges.length; i++) {
      const mid = EdgeOps.getEdgeMidPoint(edges[i]);
      if (mid.x < minMid.x - eps
          || (Math.abs(mid.x - minMid.x) < eps && mid.y < minMid.y - eps)
          || (Math.abs(mid.x - minMid.x) < eps && Math.abs(mid.y - minMid.y) < eps && mid.z < minMid.z - eps)) {
        minIdx = i;
        minMid = mid;
      }
    }

    if (minIdx === 0) {
      return edges;
    }

    return [...edges.slice(minIdx), ...edges.slice(0, minIdx)];
  }

  getFirstVertex(): Vertex {
    const edges = this.getEdges();
    if (edges.length === 0) {
      return null;
    }

    const firstEdge = edges[0];
    return firstEdge.getFirstVertex();
  }

  getLastVertex(): Vertex {
    const edges = this.getEdges();
    if (edges.length === 0) {
      return null;
    }

    const lastEdge = edges[edges.length - 1];
    return lastEdge.getLastVertex();
  }

  /** Where the wire starts (null for an empty wire); the vertex read for it is freed here. */
  getFirstPoint(): Point | null {
    const edges = this.getEdges();
    return edges.length === 0 ? null : edges[0].getFirstPoint();
  }

  /** Where the wire ends (null for an empty wire); the vertex read for it is freed here. */
  getLastPoint(): Point | null {
    const edges = this.getEdges();
    return edges.length === 0 ? null : edges[edges.length - 1].getLastPoint();
  }

  static fromTopoDSWire(wire: TopoDS_Wire): Wire {
    return new Wire(wire);
  }

  /**
   * A wire that lists its edges as its builder walked them: `edges` are the
   * wire's own edges, in that order. {@link getEdges} then answers that walk
   * as it is, where a wire read off the kernel starts a closed walk at the
   * edge with the smallest midpoint.
   */
  static alongWalk(wire: TopoDS_Wire, edges: Edge[]): Wire {
    const walked = new Wire(wire);
    walked.edges = edges;
    return walked;
  }

  isClosed(): boolean {
    return this.getShape().Closed();
  }

  getVertices() {
    if (this.vertices) {
      return this.vertices;
    }

    this.vertices = Explorer.findVerticesWrapped(this);
    return this.vertices;
  }

  override getLinkedShapes(): Shape[] {
    const linked = super.getLinkedShapes();
    if (this.edges) {
      linked.push(...this.edges);
    }
    if (this.vertices) {
      linked.push(...this.vertices);
    }
    return linked;
  }

  override release(retainedRaw: ReadonlySet<object>, deletedRaw: Set<object>): void {
    if (this.isReleased()) {
      return;
    }
    this.edges = null;
    this.vertices = null;
    super.release(retainedRaw, deletedRaw);
  }

  protected override disposeSubShapes(): void {
    for (const edge of this.edges ?? []) edge.dispose();
    for (const vertex of this.vertices ?? []) vertex.dispose();
    this.edges = null;
    this.vertices = null;
  }
}
