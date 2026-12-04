// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest';
import { Color } from 'three';
import { EdgeMesh } from '../src/meshes/shape-meshes/edge-mesh';
import { themeColors } from '../src/scene/theme-colors';
import { viewerSettings } from '../src/scene/viewer-settings';
import type { SceneObjectMesh } from '../src/types';

/**
 * The engine stamps `smooth` on a solid edge whose two faces are tangent
 * there. By default it draws like every other edge; the `dimTangentEdges`
 * setting pulls it toward the face color instead. An explicit color option
 * (a selection highlight, a ghost) always wins.
 */
function edgeMeshData(smooth: boolean, boundary = false): SceneObjectMesh {
  return {
    label: 'solid-edges',
    vertices: [0, 0, 0, 10, 0, 0],
    normals: [],
    indices: [0, 1],
    edgeIndex: 3,
    smooth,
    ...(boundary ? { boundary } : {}),
  };
}

function lineWidth(mesh: EdgeMesh): number {
  return (mesh.children[0] as unknown as { material: { linewidth: number } }).material.linewidth;
}

function materialColor(mesh: EdgeMesh): number {
  const line = mesh.children[0] as unknown as { material: { color: Color } };
  return line.material.color.getHex();
}

describe('EdgeMesh — tangent edges', () => {
  afterEach(() => {
    viewerSettings.update({ dimTangentEdges: false });
  });

  it('draws a plain edge in the edge color', () => {
    const mesh = new EdgeMesh({ shapeType: 'edge', meshes: [edgeMeshData(false)] });
    expect(materialColor(mesh)).toBe(themeColors.edgeColor.getHex());
    expect(mesh.children[0].userData.smoothEdge).toBeUndefined();
  });

  it('draws a smooth edge like any other edge by default, but tags the line', () => {
    const mesh = new EdgeMesh({ shapeType: 'edge', meshes: [edgeMeshData(true)] });
    expect(materialColor(mesh)).toBe(themeColors.edgeColor.getHex());
    expect(mesh.children[0].userData.smoothEdge).toBe(true);
  });

  it('pulls a smooth edge toward the face color when dimTangentEdges is on', () => {
    viewerSettings.update({ dimTangentEdges: true });
    const mesh = new EdgeMesh({ shapeType: 'edge', meshes: [edgeMeshData(true)] });
    const expected = themeColors.edgeColor.clone().lerp(themeColors.faceColor, 0.75).getHex();
    expect(materialColor(mesh)).toBe(expected);
    expect(materialColor(mesh)).not.toBe(themeColors.edgeColor.getHex());
    expect(mesh.children[0].userData.smoothEdge).toBe(true);
    expect(mesh.children[0].userData.edgeIndex).toBe(3);
  });

  it('an explicit color option overrides the dimming', () => {
    viewerSettings.update({ dimTangentEdges: true });
    const mesh = new EdgeMesh({ shapeType: 'edge', meshes: [edgeMeshData(true)] }, { color: '#ff0000' });
    expect(materialColor(mesh)).toBe(0xff0000);
  });
});

/**
 * The engine stamps `boundary` on an edge that bounds one face: the open rim
 * of a surface. It draws at the width every model edge draws at, a solid's
 * included, whatever width the caller asks for, and is never dimmed.
 */
describe("EdgeMesh — a surface's rim", () => {
  afterEach(() => {
    viewerSettings.update({ dimTangentEdges: false });
  });

  it.each([
    ['the default width', undefined],
    ['a width asked for', { lineWidth: 3 }],
    ['a restyled line (a highlight, a ghost)', { color: '#ff0000', lineWidth: 2 }],
  ])("draws the rim at a solid edge's width: %s", (_case, options) => {
    const solidEdge = new EdgeMesh({ shapeType: 'edge', meshes: [edgeMeshData(false)] }, options);
    const rim = new EdgeMesh({ shapeType: 'edge', meshes: [edgeMeshData(false, true)] }, options);
    expect(lineWidth(rim)).toBe(lineWidth(solidEdge));
    expect(materialColor(rim)).toBe(materialColor(solidEdge));
    expect(rim.children[0].userData.boundaryEdge).toBe(true);
  });

  it('keeps the rim in the plain edge colour when tangent edges are dimmed', () => {
    viewerSettings.update({ dimTangentEdges: true });
    const rim = new EdgeMesh({ shapeType: 'edge', meshes: [edgeMeshData(true, true)] });
    expect(materialColor(rim)).toBe(themeColors.edgeColor.getHex());
  });
});
