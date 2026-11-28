import { Color, DoubleSide, Group } from 'three';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { EdgeMeshOptions, SceneObjectMesh, SceneObjectPart } from '../../types';
import { meshCache } from '../../scene/mesh-cache';
import { themeColors } from '../../scene/theme-colors';
import { viewerSettings } from '../../scene/viewer-settings';
import { LineResolutionRegistry } from './line-resolution';
import { createEdgeLineMaterial, faceSidesOf, FaceEdgeGeometry } from './face-edge-line';
import { CurveLineMaterial } from './curve-line';

/**
 * How far a tangent-junction edge's color is pulled from the edge color
 * toward the face color: 1 would hide it, 0 would draw it as a crease.
 */
const SMOOTH_EDGE_BLEND = 0.75;

/** How much wider than a model edge a surface's open rim draws. */
const BOUNDARY_EXTRA_WIDTH = 1;

const DEFAULTS: Required<EdgeMeshOptions> = {
  color: '',
  lineWidth: 1,
  opacity: 1,
  depthWrite: true,
  transparent: false,
  sharedGeometry: false,
  curve: false,
};

export class EdgeMesh extends Group {
  constructor(shape: SceneObjectPart, options: EdgeMeshOptions = {}) {
    super();
    const opts = { ...DEFAULTS, ...options };

    for (const meshData of shape.meshes) {
      const geometry = opts.sharedGeometry
        ? meshCache.geometryOf(meshData, () => EdgeMesh.buildGeometry(meshData))
        : EdgeMesh.buildGeometry(meshData);

      // A surface's open rim draws in the plain edge colour, a step wider:
      // the width alone marks it, since a colour of its own would read as a
      // selection. An explicit colour (a highlight, a ghost) restyles every
      // line alike.
      const rim = meshData.boundary === true && !opts.color;
      const parameters = {
        color: rim ? EdgeMesh.lineColor(false, opts.color) : EdgeMesh.lineColor(meshData.smooth === true, opts.color),
        linewidth: rim ? opts.lineWidth + BOUNDARY_EXTRA_WIDTH : opts.lineWidth,
        transparent: opts.transparent || opts.opacity < 1,
        opacity: opts.opacity,
        side: DoubleSide,
        depthWrite: opts.depthWrite,
        depthTest: opts.depthWrite,
      };
      // A curve's line tests its centerline against the faces' depth; one
      // drawn over everything (a ghost) has nothing to test.
      const material = opts.curve && opts.depthWrite
        ? new CurveLineMaterial(parameters)
        : createEdgeLineMaterial(geometry, parameters);
      LineResolutionRegistry.register(material);

      const ls = new LineSegments2(geometry, material);
      ls.userData.isEdgeLine = true;
      if (meshData.edgeIndex !== undefined) {
        ls.userData.edgeIndex = meshData.edgeIndex;
      }
      if (meshData.smooth) {
        ls.userData.smoothEdge = true;
      }
      if (meshData.boundary) {
        ls.userData.boundaryEdge = true;
      }
      if (opts.curve) {
        // A line of a curve of its own: where it lies on a body's edge, a
        // dialog taking curves whole picks it ahead of that edge.
        ls.userData.curveEdge = true;
      }
      this.add(ls);
    }
  }

  /**
   * The segments of one edge mesh, as a fat line draws them. A solid's edge
   * knows the faces either side of it: its line is drawn on them (see
   * face-edge-line.ts). Any other line draws as it always has.
   */
  static buildGeometry(meshData: SceneObjectMesh): LineSegmentsGeometry {
    const positions = EdgeMesh.expandIndexedPositions(meshData.vertices, meshData.indices);
    const faceSides = faceSidesOf(meshData);
    const geometry = faceSides ? new FaceEdgeGeometry().setFaceSides(faceSides) : new LineSegmentsGeometry();
    geometry.setPositions(positions);
    return geometry;
  }

  /**
   * The resting color of one edge line. An explicit color option (selection
   * highlights, ghosts, sketch wires) always wins; otherwise a tangent (G1)
   * junction the engine flagged `smooth` draws like any other edge unless
   * the `dimTangentEdges` setting pulls it toward the face color.
   */
  static lineColor(smooth: boolean, explicit: string): number {
    if (explicit) {
      return new Color(explicit).getHex();
    }
    if (smooth && viewerSettings.current.dimTangentEdges) {
      return themeColors.edgeColor.clone().lerp(themeColors.faceColor, SMOOTH_EDGE_BLEND).getHex();
    }
    return themeColors.edgeColor.getHex();
  }

  /**
   * LineSegmentsGeometry wants a flat positions array of segment-pair endpoints
   * (no index buffer). Expand the indexed input into that form.
   */
  static expandIndexedPositions(vertices: number[], indices: number[]): Float32Array {
    const positions = new Float32Array(indices.length * 3);
    for (let i = 0; i < indices.length; i++) {
      const v = indices[i] * 3;
      positions[i * 3] = vertices[v];
      positions[i * 3 + 1] = vertices[v + 1];
      positions[i * 3 + 2] = vertices[v + 2];
    }
    return positions;
  }
}
