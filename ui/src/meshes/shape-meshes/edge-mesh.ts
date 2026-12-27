import { Color, DoubleSide, Group } from 'three';
import type { LineMaterialParameters } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { EdgeMeshOptions, SceneObjectMesh, SceneObjectPart } from '../../types';
import { themeColors } from '../../scene/theme-colors';
import { viewerSettings } from '../../scene/viewer-settings';
import { LineResolutionRegistry } from './line-resolution';
import { createEdgeLineMaterial, faceSidesOf, FaceEdgeGeometry } from './face-edge-line';
import { CurveLineMaterial } from './curve-line';

/**
 * One line object for each edge mesh of a shape: a wire's edges, a curve's,
 * a sketch's lines, a lone edge — each its own to pick, to restyle and, in
 * a sketch, to rewrite. The edges of a body are not drawn this way: there
 * are thousands of them in a detailed part, and they are one line between
 * them (body-edges.ts).
 */

/**
 * How far a tangent-junction edge's color is pulled from the edge color
 * toward the face color: 1 would hide it, 0 would draw it as a crease.
 */
const SMOOTH_EDGE_BLEND = 0.75;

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
      // A geometry of its own: a sketch's line is rewritten in place while it
      // is dragged. (A body's edges share theirs, as one line: body-edges.ts.)
      const geometry = EdgeMesh.buildGeometry(meshData);

      // A surface's open rim draws as a model edge of a solid does, in the
      // plain edge colour at the same width: it is never dimmed as a tangent
      // junction, and a colour of its own would read as a selection.
      const smooth = meshData.smooth === true && meshData.boundary !== true;
      const parameters = EdgeMesh.lineParameters(options, smooth);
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
   * What an edge line's material is made with: the options over the
   * defaults, and the resting colour of a line that is (`smooth`) or is not
   * a tangent junction. One edge's line and the line of a body's edges
   * (body-edges.ts) draw by the same.
   */
  static lineParameters(options: EdgeMeshOptions, smooth: boolean): LineMaterialParameters {
    const opts = { ...DEFAULTS, ...options };
    return {
      color: EdgeMesh.lineColor(smooth, opts.color),
      linewidth: opts.lineWidth,
      transparent: opts.transparent || opts.opacity < 1,
      opacity: opts.opacity,
      side: DoubleSide,
      depthWrite: opts.depthWrite,
      depthTest: opts.depthWrite,
    };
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
