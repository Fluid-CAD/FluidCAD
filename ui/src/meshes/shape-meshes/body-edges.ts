import {
  Box3,
  type BufferAttribute,
  type Camera,
  type Color,
  DoubleSide,
  Group,
  type InterleavedBufferAttribute,
  type Intersection,
  Line3,
  MathUtils,
  Matrix4,
  type Raycaster,
  Sphere,
  type Vector2,
  Vector3,
  Vector4,
} from 'three';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import type { EdgeMeshOptions, SceneObjectMesh } from '../../types';
import { meshCache } from '../../scene/mesh-cache';
import { viewerSettings } from '../../scene/viewer-settings';
import { LineResolutionRegistry } from './line-resolution';
import { EdgeMesh } from './edge-mesh';
import { EdgeRuns, type SegmentRange } from './edge-runs';
import { createEdgeLineMaterial, FACE_SIDE_STRIDE, FaceEdgeGeometry } from './face-edge-line';

/** Floats a segment takes in a fat line's geometry: its start and its end. */
const SEGMENT_STRIDE = 6;

/** How an edge is drawn over its body's line: the mark's colour and its width in pixels. */
export type EdgeOverlayStyle = {
  color: Color;
  lineWidth: number;
  /** Draw it through whatever stands in front (a capture's highlight). Default: hidden as the edge is. */
  onTop?: boolean;
  /** Its opacity where it is not the line's own (a capture's highlight). */
  opacity?: number;
};

/** The edges of a body that draw with one material, and what the mesh cache names their geometry by. */
type EdgeClass = { role: string; tangent: boolean; edges: readonly SceneObjectMesh[] };

/**
 * The edges of one body, drawn together.
 *
 * The engine meshes a body's edges one mesh each, and each used to be a line
 * object of its own with a material of its own. Drawing is paid per object
 * (three.js walks, sorts and binds every one, each frame) long before it is
 * paid per segment: a gear rack of 7 000 edges cost 7 000 draw calls, an
 * assembly of 85 parts 55 000, and turning it took a third of a second a
 * frame on a GPU that draws its five million triangles in a few
 * milliseconds.
 *
 * So the edges that draw alike are one line: their segments back to back in
 * one geometry, with the runs that are each edge kept beside it
 * ({@link EdgeRuns}), as a body's faces are one mesh with a `faceMapping`.
 * Edges draw alike unless tangent junctions are dimmed (the
 * `dimTangentEdges` setting), which is a second colour and so a second
 * line. What used to address an edge by its object reads the runs instead: a
 * pick asks which edge the hit segment is of, a hover or a selection draws
 * the edge's run again over the line ({@link overlay}).
 *
 * The group stands where the edge lines stood: `renderOrder` 2 on it puts
 * every line in it, and every overlay added to it, after the faces.
 */
export class BodyEdges extends Group {
  constructor(edges: readonly SceneObjectMesh[], options: EdgeMeshOptions = {}) {
    super();
    for (const { role, tangent, edges: members } of BodyEdges.classify(edges, options.color)) {
      const geometry = options.sharedGeometry
        ? meshCache.mergedGeometryOf(members, role, () => BodyEdges.buildGeometry(members))
        : BodyEdges.buildGeometry(members);
      const material = createEdgeLineMaterial(geometry, EdgeMesh.lineParameters(options, tangent));
      LineResolutionRegistry.register(material);

      const line = new BodyEdgeLine(geometry, material);
      line.userData.isEdgeLine = true;
      if (tangent) {
        line.userData.smoothEdge = true;
      }
      this.add(line);
    }
  }

  /**
   * The edges split by how they draw: all of them in one class, or the
   * tangent junctions apart from the rest while those are dimmed. A class's
   * role names its choice of edges, which depends on the meshes alone, so
   * the same role of the same body is the same geometry in every render.
   */
  private static classify(edges: readonly SceneObjectMesh[], explicitColor: string | undefined): EdgeClass[] {
    if (edges.length === 0) {
      return [];
    }
    if (!explicitColor && viewerSettings.current.dimTangentEdges) {
      const tangents = edges.filter(BodyEdges.isTangent);
      if (tangents.length === edges.length) {
        return [{ role: 'edges', tangent: true, edges }];
      }
      if (tangents.length > 0) {
        return [
          { role: 'edges:crease', tangent: false, edges: edges.filter(edge => !BodyEdges.isTangent(edge)) },
          { role: 'edges:tangent', tangent: true, edges: tangents },
        ];
      }
    }
    return [{ role: 'edges', tangent: false, edges }];
  }

  /** A tangent junction the dimming applies to: a surface's open rim is never one. */
  private static isTangent(edge: SceneObjectMesh): boolean {
    return edge.smooth === true && edge.boundary !== true;
  }

  /**
   * One fat-line geometry of every segment of `edges`, edge after edge, with
   * its {@link EdgeRuns}. The line lies on the faces either side of it
   * (face-edge-line.ts) when any edge knows its faces; an edge that does not
   * has no face there and keeps its centerline depth, as a line of its own
   * would.
   */
  static buildGeometry(edges: readonly SceneObjectMesh[]): LineSegmentsGeometry {
    const counts = edges.map(edge => edge.indices.length >> 1);
    const total = counts.reduce((sum, count) => sum + count, 0);
    const positions = new Float32Array(total * SEGMENT_STRIDE);
    let sides: Float32Array | null = null;
    let segment = 0;
    edges.forEach((edge, i) => {
      const { vertices, indices, faceSides } = edge;
      const count = counts[i];
      for (let corner = 0, out = segment * SEGMENT_STRIDE; corner < count * 2; corner++, out += 3) {
        const vertex = indices[corner] * 3;
        positions[out] = vertices[vertex];
        positions[out + 1] = vertices[vertex + 1];
        positions[out + 2] = vertices[vertex + 2];
      }
      if (count > 0 && faceSides?.length === count * FACE_SIDE_STRIDE) {
        sides ??= new Float32Array(total * FACE_SIDE_STRIDE);
        sides.set(faceSides, segment * FACE_SIDE_STRIDE);
      }
      segment += count;
    });

    const geometry = sides ? new FaceEdgeGeometry().setFaceSides(sides) : new LineSegmentsGeometry();
    geometry.setPositions(positions);
    new EdgeRuns(edges.map(edge => edge.edgeIndex), counts).attachTo(geometry);
    return geometry;
  }

  /**
   * A line over one edge of a body's line: the segments `segments` of `line`
   * again, on their faces as they are there, in `style`. It draws as the
   * line under it does (as see-through, as deep) unless the style says
   * otherwise, a depth step nearer: the line under it is still drawn, at
   * the same depth, and so is the line of any body that shares the edge (two
   * parts set flush), and the mark is to win over both wherever they
   * overlap. A pick passes through it. Not added to the scene: it belongs
   * beside the line (`line.parent`), and its geometry and material are the
   * caller's to dispose.
   */
  static overlay(line: LineSegments2, segments: SegmentRange, style: EdgeOverlayStyle): LineSegments2 {
    const source = line.material;
    const geometry = BodyEdges.sliceGeometry(line.geometry, segments);
    const material = createEdgeLineMaterial(geometry, {
      color: style.color.getHex(),
      linewidth: style.lineWidth,
      transparent: style.opacity !== undefined || source.transparent,
      opacity: style.opacity ?? source.opacity,
      depthTest: style.onTop ? false : source.depthTest,
      depthWrite: style.onTop ? false : source.depthWrite,
      side: DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: 0,
      polygonOffsetUnits: -1,
    });
    LineResolutionRegistry.register(material);
    const overlay = new LineSegments2(geometry, material);
    overlay.userData.isEdgeOverlay = true;
    overlay.raycast = () => {};
    return overlay;
  }

  /**
   * A geometry of its own holding the segments `range` of `geometry`, on
   * their faces as they are there: what draws one edge of a body's line
   * again (a hover, a selection).
   */
  static sliceGeometry(geometry: LineSegmentsGeometry, range: SegmentRange): LineSegmentsGeometry {
    const from = range.start * SEGMENT_STRIDE;
    const to = (range.start + range.count) * SEGMENT_STRIDE;
    const points = (geometry.getAttribute('instanceStart') as InterleavedBufferAttribute).data.array as Float32Array;
    const sides = (geometry.getAttribute('instanceSideA') as InterleavedBufferAttribute | undefined)?.data.array as Float32Array | undefined;
    const slice = sides
      ? new FaceEdgeGeometry().setFaceSides(sides.slice(range.start * FACE_SIDE_STRIDE, (range.start + range.count) * FACE_SIDE_STRIDE))
      : new LineSegmentsGeometry();
    slice.setPositions(points.slice(from, to));
    return slice;
  }
}

const _sphere = new Sphere();
const _box = new Box3();
const _center = new Vector3();
const _clipToWorld = new Vector4();
const _screenOrigin = new Vector4();
const _screenOrigin3 = new Vector3();
const _modelView = new Matrix4();
const _start = new Vector4();
const _end = new Vector4();
const _segment = new Line3();
const _closest = new Vector3();

/** A camera as a pick's raycaster carries it: either projection has a near plane. */
type PickCamera = Camera & { near: number; isOrthographicCamera?: boolean };

/**
 * How far, in world units at `distance` from the camera, a band `lineWidth`
 * pixels wide reaches from its centerline: three's own measure for a fat
 * line's raycast (`getWorldSpaceHalfWidth` in LineSegments2.js).
 */
function bandReach(camera: Camera, distance: number, resolution: Vector2, lineWidth: number): number {
  _clipToWorld.set(0, 0, -distance, 1).applyMatrix4(camera.projectionMatrix);
  _clipToWorld.multiplyScalar(1 / _clipToWorld.w);
  _clipToWorld.x = lineWidth / resolution.x;
  _clipToWorld.y = lineWidth / resolution.y;
  _clipToWorld.applyMatrix4(camera.projectionMatrixInverse);
  _clipToWorld.multiplyScalar(1 / _clipToWorld.w);
  return Math.abs(Math.max(_clipToWorld.x, _clipToWorld.y));
}

/**
 * The line of a body's edges ({@link BodyEdges}).
 *
 * `LineSegments2` culls a raycast by the line's bounds and then tests every
 * segment. That suited a line that was one edge; the line of a whole body
 * is under the cursor's ray whenever the body is, and holds thousands of
 * segments. This raycast culls by each run's own sphere first, as the edge's
 * own line object used to be culled, and tests the segments of the runs
 * that are left exactly as three does (`raycastScreenSpace` in
 * LineSegments2.js, which takes no range): the hits three finds testing
 * every segment, each with the segment's index in the line as its
 * `faceIndex`. A test holds the two to the same answers.
 */
export class BodyEdgeLine extends LineSegments2 {
  override raycast(raycaster: Raycaster, intersects: Intersection[]): void {
    const runs = EdgeRuns.of(this.geometry);
    const camera = raycaster.camera as PickCamera | null;
    const material = this.material;
    // Lines sized in world units, and a ray with no camera to measure pixels by, are three's to answer.
    if (!runs || !camera || material.worldUnits) {
      super.raycast(raycaster, intersects);
      return;
    }

    const geometry = this.geometry;
    const ray = raycaster.ray;
    const matrixWorld = this.matrixWorld;
    const resolution = material.resolution;
    const lineWidth = material.linewidth + (raycaster.params.Line2?.threshold || 0);

    // The whole line first, by its sphere and its box, each grown by the
    // band's reach. In perspective the band reaches further the further it
    // is from the eye, so the reach is taken at the far side of what it is
    // added to: a cull must never drop a segment the test below would take.
    if (geometry.boundingSphere === null) {
      geometry.computeBoundingSphere();
    }
    _sphere.copy(geometry.boundingSphere!).applyMatrix4(matrixWorld);
    const farSide = _sphere.center.distanceTo(ray.origin) + _sphere.radius;
    const lineReach = bandReach(camera, Math.max(camera.near, farSide), resolution, lineWidth);
    _sphere.radius += lineReach;
    if (!ray.intersectsSphere(_sphere)) {
      return;
    }
    if (geometry.boundingBox === null) {
      geometry.computeBoundingBox();
    }
    _box.copy(geometry.boundingBox!).applyMatrix4(matrixWorld).expandByScalar(lineReach);
    if (!ray.intersectsBox(_box)) {
      return;
    }

    // Then run by run. An orthographic band reaches as far at any depth.
    const spheres = runs.spheresOf(geometry);
    const scale = matrixWorld.getMaxScaleOnAxis();
    const flatReach = camera.isOrthographicCamera ? lineReach : null;
    const segments = Math.min(geometry.instanceCount, runs.segmentCount);
    let prepared = false;
    for (let run = 0; run < runs.count; run++) {
      const at = run * 4;
      _center.set(spheres[at], spheres[at + 1], spheres[at + 2]).applyMatrix4(matrixWorld);
      const radius = spheres[at + 3] * scale;
      const reach = flatReach
        ?? bandReach(camera, Math.max(camera.near, _center.distanceTo(ray.origin) + radius), resolution, lineWidth);
      if (ray.distanceSqToPoint(_center) > (radius + reach) * (radius + reach)) {
        continue;
      }
      if (!prepared) {
        this.prepareScreenSpace(raycaster, camera);
        prepared = true;
      }
      const { start, count } = runs.rangeOf(run);
      this.raycastSegments(start, Math.min(start + count, segments), raycaster, camera, lineWidth, intersects);
    }
  }

  /** The ray as a point on screen, and this line's model-view matrix: what every segment is tested against. */
  private prepareScreenSpace(raycaster: Raycaster, camera: PickCamera): void {
    const resolution = this.material.resolution;
    // A point one unit out along the ray: its origin can sit on the camera,
    // where the projection's w is 0.
    raycaster.ray.at(1, _screenOrigin as unknown as Vector3);
    _screenOrigin.w = 1;
    _screenOrigin.applyMatrix4(camera.matrixWorldInverse);
    _screenOrigin.applyMatrix4(camera.projectionMatrix);
    _screenOrigin.multiplyScalar(1 / _screenOrigin.w);
    _screenOrigin.x *= resolution.x / 2;
    _screenOrigin.y *= resolution.y / 2;
    _screenOrigin.z = 0;
    _screenOrigin3.set(_screenOrigin.x, _screenOrigin.y, 0);
    _modelView.multiplyMatrices(camera.matrixWorldInverse, this.matrixWorld);
  }

  /** The segments `from` up to `to` against the ray, on screen: a hit for each within the band's reach. */
  private raycastSegments(
    from: number, to: number, raycaster: Raycaster, camera: PickCamera, lineWidth: number, intersects: Intersection[],
  ): void {
    const projectionMatrix = camera.projectionMatrix;
    const resolution = this.material.resolution;
    const matrixWorld = this.matrixWorld;
    // Interleaved, which every vector reads as it reads a plain attribute.
    const instanceStart = this.geometry.getAttribute('instanceStart') as BufferAttribute;
    const instanceEnd = this.geometry.getAttribute('instanceEnd') as BufferAttribute;
    const ray = raycaster.ray;
    const near = -camera.near;

    for (let i = from; i < to; i++) {
      _start.fromBufferAttribute(instanceStart, i);
      _end.fromBufferAttribute(instanceEnd, i);
      _start.w = 1;
      _end.w = 1;

      // Camera space: a segment wholly behind the near plane is not on
      // screen, one that crosses it is cut there.
      _start.applyMatrix4(_modelView);
      _end.applyMatrix4(_modelView);
      if (_start.z > near && _end.z > near) {
        continue;
      }
      if (_start.z > near) {
        _start.lerp(_end, (_start.z - near) / (_start.z - _end.z));
      } else if (_end.z > near) {
        _end.lerp(_start, (_end.z - near) / (_end.z - _start.z));
      }

      // Clip space, normalized, then pixels.
      _start.applyMatrix4(projectionMatrix);
      _end.applyMatrix4(projectionMatrix);
      _start.multiplyScalar(1 / _start.w);
      _end.multiplyScalar(1 / _end.w);
      _start.x *= resolution.x / 2;
      _start.y *= resolution.y / 2;
      _end.x *= resolution.x / 2;
      _end.y *= resolution.y / 2;

      _segment.start.set(_start.x, _start.y, 0);
      _segment.end.set(_end.x, _end.y, 0);
      const along = _segment.closestPointToPointParameter(_screenOrigin3, true);
      _segment.at(along, _closest);

      const depth = MathUtils.lerp(_start.z, _end.z, along);
      const inClipSpace = depth >= -1 && depth <= 1;
      const inside = _screenOrigin3.distanceTo(_closest) < lineWidth * 0.5;
      if (!inClipSpace || !inside) {
        continue;
      }

      _segment.start.fromBufferAttribute(instanceStart, i).applyMatrix4(matrixWorld);
      _segment.end.fromBufferAttribute(instanceEnd, i).applyMatrix4(matrixWorld);
      const pointOnLine = new Vector3();
      const point = new Vector3();
      ray.distanceSqToSegment(_segment.start, _segment.end, point, pointOnLine);
      intersects.push({
        point,
        pointOnLine,
        distance: ray.origin.distanceTo(point),
        object: this,
        face: null,
        faceIndex: i,
        uv: undefined,
        uv1: undefined,
      } as Intersection);
    }
  }
}
