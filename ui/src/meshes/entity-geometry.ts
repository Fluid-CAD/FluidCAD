import { BufferGeometry, Color, DoubleSide, Mesh, MeshPhongMaterial, Object3D } from 'three';
import type { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { EdgeRuns, type SegmentRange } from './shape-meshes/edge-runs';

/** The triangles of one B-rep face, in the owning mesh's local space. */
export type FaceTriangles = {
  /** The solid's face mesh the triangles were lifted from — overlays attach beside it. */
  mesh: Mesh;
  /** Flat xyz triples, three vertices per triangle. */
  positions: Float32Array;
};

/**
 * One B-rep edge as the scene draws it: a line object, and the segments of
 * it that are the edge. `segments` is null where the whole line is the edge
 * (a curve's line, a wire's, a lone edge's): that line can be restyled
 * itself. An edge of a body is a run of its body's line (body-edges.ts),
 * which draws many edges and is shared with every other instance of the
 * part: it is marked by drawing its run again over the line
 * (`BodyEdges.overlay`), as a face is marked over its mesh.
 */
export type DrawnEdge = {
  line: LineSegments2;
  segments: SegmentRange | null;
};

/** An edge of a body: a run of its body's line (see {@link DrawnEdge}). */
export type BodyEdge = DrawnEdge & { segments: SegmentRange };

/**
 * Locates the rendered geometry of a B-rep face or edge — the triangles a
 * `faceMapping` assigns to a face index, the fat line carrying an edge
 * index or the run of a body's line that is the edge — under a traversal
 * root. The viewer's selection highlight and the screenshot overlay both
 * build their meshes from this one lookup, so an entity picked on screen and
 * an entity named through the API light up the same pixels.
 */
export class EntityGeometry {

  /** Whether `obj` sits inside the non-meta shape group with this id. */
  static belongsToShape(obj: Object3D, shapeId: string): boolean {
    let cur: Object3D | null = obj;
    while (cur) {
      if (cur.userData.shapeId === shapeId && !cur.userData.isMetaShape) {
        return true;
      }
      cur = cur.parent;
    }
    return false;
  }

  /**
   * The material of an overlay drawn over a face's own triangles — the
   * selection tint and the hover tint. No depth write, and pulled in front
   * of the face it tints: with the overlay slotted between the faces
   * (renderOrder 1) and the edge lines (renderOrder 2), edges depth-test
   * against the pushed-back base face and draw on top, so the boundary
   * between two tinted faces stays visible. Two-sided, as the face under it
   * is drawn: a surface shows the back of its faces, and a face picked from
   * behind is tinted like one picked from the front.
   */
  static faceOverlayMaterial(color: Color): MeshPhongMaterial {
    return new MeshPhongMaterial({
      color,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -1,
      side: DoubleSide,
    });
  }

  /**
   * The triangles of face `faceIndex` on shape `shapeId`, one entry per face
   * mesh that carries some of them (a shape renders as one mesh, but an
   * instance group may hold clones). Empty when nothing under `scope`
   * matches.
   */
  static faceTriangles(scope: Object3D, shapeId: string, faceIndex: number): FaceTriangles[] {
    return EntityGeometry.trianglesOf(scope, shapeId, faceIndex);
  }

  /**
   * The triangles of every face of shape `shapeId`: a whole solid (or
   * surface), as its face meshes draw it, one entry per face mesh. The same
   * lookup as {@link faceTriangles}, every face index at once, so a body
   * of many faces costs one walk of `scope`. Empty when nothing under
   * `scope` matches, and for a shape with no faces (a wire).
   */
  static shapeTriangles(scope: Object3D, shapeId: string): FaceTriangles[] {
    return EntityGeometry.trianglesOf(scope, shapeId, null);
  }

  /** The triangles of face `faceIndex` of the shape, or of all its faces for null, per face mesh. */
  private static trianglesOf(scope: Object3D, shapeId: string, faceIndex: number | null): FaceTriangles[] {
    const found: FaceTriangles[] = [];
    scope.traverse((obj) => {
      if (!(obj as Mesh).isMesh) {
        return;
      }
      const mapping: number[] | undefined = obj.userData.faceMapping;
      if (!mapping || !EntityGeometry.belongsToShape(obj, shapeId)) {
        return;
      }
      const mesh = obj as Mesh;
      const positions = EntityGeometry.liftTriangles(mesh.geometry as BufferGeometry, mapping, faceIndex);
      if (positions) {
        found.push({ mesh, positions });
      }
    });
    return found;
  }

  /** Whether `obj` is a line an edge is drawn by. */
  static isEdgeLine(obj: Object3D): boolean {
    return Boolean((obj as { isLine?: boolean }).isLine || obj.userData.isEdgeLine);
  }

  /**
   * The edge a raycast hit on an edge line is of: the hit segment's, on the
   * line of a body's edges; the line's own otherwise. Undefined for a line
   * that names no edge.
   */
  static edgeIndexOfHit(hit: { object: Object3D; faceIndex?: number | null }): number | undefined {
    const runs = EdgeRuns.ofObject(hit.object);
    if (runs) {
      return hit.faceIndex == null ? undefined : runs.edgeIndexOfSegment(hit.faceIndex);
    }
    const edgeIndex = hit.object.userData.edgeIndex;
    return typeof edgeIndex === 'number' ? edgeIndex : undefined;
  }

  /**
   * Whether `obj` is a line a pick can take an edge from: one that carries
   * an edge's index, or the line of a body's edges.
   */
  static isPickableEdgeLine(obj: Object3D): boolean {
    if (!EntityGeometry.isEdgeLine(obj)) {
      return false;
    }
    return obj.userData.edgeIndex !== undefined || EdgeRuns.ofObject(obj)?.hasIndexedEdges === true;
  }

  /** Edge `edgeIndex` of shape `shapeId` as it is drawn under `scope`: see {@link DrawnEdge}. */
  static edges(scope: Object3D, shapeId: string, edgeIndex: number): DrawnEdge[] {
    const found: DrawnEdge[] = [];
    scope.traverse((obj) => {
      if (!EntityGeometry.isEdgeLine(obj)) {
        return;
      }
      const line = obj as LineSegments2;
      const runs = EdgeRuns.of(line.geometry);
      if (runs) {
        const ranges = runs.rangesOfEdge(edgeIndex);
        if (ranges.length > 0 && EntityGeometry.belongsToShape(obj, shapeId)) {
          found.push(...ranges.map(segments => ({ line, segments })));
        }
        return;
      }
      if (obj.userData.edgeIndex === edgeIndex && EntityGeometry.belongsToShape(obj, shapeId)) {
        found.push({ line, segments: null });
      }
    });
    return found;
  }

  /**
   * Every line of a curve of its own (`userData.curveEdge`: a helix, a
   * composite curve) in shape `shapeId` under `scope`, each its edge whole:
   * what a dialog taking curves whole lights for a hover on one edge of it.
   */
  static curveLines(scope: Object3D, shapeId: string): DrawnEdge[] {
    const found: DrawnEdge[] = [];
    scope.traverse((obj) => {
      if (EntityGeometry.isEdgeLine(obj) && obj.userData.curveEdge && EntityGeometry.belongsToShape(obj, shapeId)) {
        found.push({ line: obj as LineSegments2, segments: null });
      }
    });
    return found;
  }

  /** The triangles `mapping` assigns to `faceIndex` (null: every triangle of a face), as flat xyz triples; null for none. */
  private static liftTriangles(geometry: BufferGeometry, mapping: number[], faceIndex: number | null): Float32Array | null {
    const indexAttr = geometry.index;
    if (!indexAttr) {
      return null;
    }
    const indices = indexAttr.array;
    const positions = geometry.getAttribute('position').array as Float32Array;
    const lifted: number[] = [];
    for (let tri = 0; tri < mapping.length; tri++) {
      if (faceIndex !== null && mapping[tri] !== faceIndex) {
        continue;
      }
      for (let corner = 0; corner < 3; corner++) {
        const base = (indices[tri * 3 + corner] as number) * 3;
        lifted.push(positions[base], positions[base + 1], positions[base + 2]);
      }
    }
    if (lifted.length === 0) {
      return null;
    }
    return new Float32Array(lifted);
  }
}
