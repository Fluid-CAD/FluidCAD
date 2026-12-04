import { describe, expect, it } from 'vitest';
import {
  curveClosure, edgeChains, edgeLineOf, entityEdgeLine, shapeEdgeLines, type EdgeLine,
} from '../src/helpers/edge-chains';
import type { SceneObjectPart, SceneObjectRender } from '../src/types';
import { BOX_EDGES, HELIX, SQUARE_LOOP, circlePoints, edgeLine } from './fixtures/edge-lines';

// Whether edges are open or closed, read off the lines the scene draws them
// with — what a dialog tells a selected path from a selected profile by,
// without asking the engine: each edge's ends and size, the runs they chain
// into as the engine chains loose edges, and a curve's verdict taken whole.

const FACES = { vertices: [0, 0, 0, 1, 0, 0, 0, 1, 0], normals: [], indices: [0, 1, 2], faceMapping: [0] };
const box = { shapeId: 'box-solid', shapeType: 'solid', meshes: [FACES, ...BOX_EDGES] } as unknown as SceneObjectPart;
const helix = { shapeId: 'coil-edge', shapeType: 'edge', meshes: [HELIX] } as unknown as SceneObjectPart;
const square = { shapeId: 'ring-wire', shapeType: 'wire', meshes: SQUARE_LOOP } as unknown as SceneObjectPart;

const lines = (part: SceneObjectPart, ...indexes: number[]) => indexes.map(index => edgeLineOf(part, index)!);
const shapes = (chains: ReturnType<typeof edgeChains>) => chains.map(chain => [chain.shape, chain.members]);

describe('edge lines — an edge as the scene draws it', () => {
  it('reads a body\'s and a wire\'s edges by their index, and a lone edge as edge 0, its ends and its size', () => {
    expect(edgeLineOf(box, 4)).toEqual({ start: [0, 0, 0], end: [0, 0, 10], size: 10 });
    expect(edgeLineOf(square, 1)).toEqual({ start: [10, 0, 20], end: [10, 10, 20], size: 10 });
    expect(edgeLineOf(helix, 0)).toMatchObject({ start: [3, 0, 0], size: 64 });
    expect(edgeLineOf(helix, 1)).toBeNull();
    // A face's mesh draws no edge.
    expect(edgeLineOf(box, 9)).toBeNull();
  });

  it('reads every edge a shape draws, and nothing of a shape that draws none', () => {
    expect(shapeEdgeLines(square)).toHaveLength(4);
    expect(shapeEdgeLines(helix)).toHaveLength(1);
    expect(shapeEdgeLines({ shapeId: 'x', shapeType: 'wire', meshes: [] } as unknown as SceneObjectPart)).toBeNull();
  });

  it('finds the edge a viewport pick names in the scene, and no line for a face or an unknown shape', () => {
    const scene = [{ id: 'box', sceneShapes: [box], ownShapes: [] }] as unknown as SceneObjectRender[];
    expect(entityEdgeLine({ shapeId: 'box-solid', sub: { type: 'edge', index: 5 } }, scene)?.end).toEqual([10, 0, 10]);
    expect(entityEdgeLine({ shapeId: 'box-solid', sub: { type: 'face', index: 0 } }, scene)).toBeNull();
    expect(entityEdgeLine({ shapeId: 'gone', sub: { type: 'edge', index: 0 } }, scene)).toBeNull();
  });
});

describe('edgeChains — the runs edges make', () => {
  it('tells a loop, an open chain and a fork', () => {
    expect(shapes(edgeChains(lines(box, 0, 1, 2, 3)))).toEqual([['closed', [0, 1, 2, 3]]]);
    expect(shapes(edgeChains(lines(box, 0, 1)))).toEqual([['open', [0, 1]]]);
    expect(shapes(edgeChains(lines(box, 4)))).toEqual([['open', [0]]]);
    // Three ends meet at the top's corner 1.
    expect(shapes(edgeChains(lines(box, 0, 1, 5)))).toEqual([['forked', [0, 1, 2]]]);
  });

  it('keeps runs that do not touch apart, in the order of their first edge, whatever order their edges come in', () => {
    expect(shapes(edgeChains(lines(box, 4, 6)))).toEqual([['open', [0]], ['open', [1]]]);
    expect(shapes(edgeChains(lines(box, 2, 8, 0, 3, 1)))).toEqual([['closed', [0, 2, 3, 4]], ['closed', [1]]]);
  });

  it('makes an edge closed on itself a loop of its own, which no other edge joins', () => {
    expect(shapes(edgeChains(lines(box, 8)))).toEqual([['closed', [0]]]);
    const spoke: EdgeLine = { start: [7, 5, 10], end: [7, 5, 20], size: 10 };
    expect(shapes(edgeChains([...lines(box, 8), spoke]))).toEqual([['closed', [0]], ['open', [1]]]);
  });

  it('meets two ends within a thousandth of the edges\' size, as the engine chains them, and no farther', () => {
    const near: EdgeLine = { start: [10, 0.005, 10], end: [10, 10, 10], size: 10 };
    expect(shapes(edgeChains([...lines(box, 0), near]))).toEqual([['open', [0, 1]]]);
    const far: EdgeLine = { start: [10, 0.5, 10], end: [10, 10, 10], size: 10 };
    expect(shapes(edgeChains([...lines(box, 0), far]))).toEqual([['open', [0]], ['open', [1]]]);
  });
});

describe('curveClosure — a curve taken whole', () => {
  it('is closed when every run is a loop, open when it is one open run, and neither otherwise', () => {
    expect(curveClosure(shapeEdgeLines(square)!)).toBe('closed');
    expect(curveClosure([...shapeEdgeLines(square)!, ...lines(box, 8)])).toBe('closed');
    expect(curveClosure(shapeEdgeLines(helix)!)).toBe('open');
    expect(curveClosure(lines(box, 4, 6))).toBeNull();
    expect(curveClosure([...shapeEdgeLines(square)!, ...shapeEdgeLines(helix)!])).toBeNull();
    expect(curveClosure([])).toBeNull();
  });

  it('reads a closed spline drawn as one edge as closed', () => {
    const blob = edgeLine(circlePoints([0, 0, 0], 5, 24));
    expect(curveClosure(shapeEdgeLines({ shapeId: 'b', shapeType: 'edge', meshes: [blob] } as unknown as SceneObjectPart)!)).toBe('closed');
  });
});
