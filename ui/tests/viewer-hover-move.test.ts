// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { BufferGeometry, Group, LineBasicMaterial, LineSegments, Scene } from 'three';
import { Viewer } from '../src/viewer';

// The viewer dedups hover by entity: moving along the face/edge already
// hovered never re-fires the hover handler. The hover-move handler is how
// the anchor rails (Connector tool, Hole dialog) still see the cursor move —
// without it the suggestion stuck to whichever edge anchor was nearest on
// entry.

/** A stand-in already hovering edge 3 of `solid`, picking the same edge again. */
function hoveringEdge() {
  const edge = { shapeId: 'solid', sub: { type: 'edge' as const, index: 3 } };
  const hover = vi.fn();
  const move = vi.fn();
  const viewer = {
    selectionHandler: () => {},
    isMouseDown: false,
    hoverSuppressed: () => false,
    hoverPickOverlay: () => false,
    pickAt: () => ({ ...edge, instanceId: undefined }),
    standardPlanes: { setHover: () => false },
    standardAxes: { setHover: () => false },
    hoverSuppressForInstance: null,
    hoverState: { ...edge, instanceId: null },
    hoverHandler: hover,
    hoverMoveHandler: move,
  };
  const updateHover = (Viewer.prototype as unknown as {
    updateHover(this: unknown, x: number, y: number): void;
  }).updateHover;
  return { viewer, hover, move, updateHover: (x: number, y: number) => updateHover.call(viewer, x, y) };
}

describe('viewer hover move', () => {
  it('reports cursor moves along the hovered entity to the hover-move handler only', () => {
    const { hover, move, updateHover } = hoveringEdge();

    updateHover(120, 80);
    updateHover(140, 90);

    expect(hover).not.toHaveBeenCalled();
    // The last argument is the instance the entity belongs to — none in a
    // part scene; an assembly's mate dialog places its suggestion by it.
    expect(move.mock.calls).toEqual([
      ['solid', { type: 'edge', index: 3 }, 120, 80, null],
      ['solid', { type: 'edge', index: 3 }, 140, 90, null],
    ]);
  });
});

// A sub-shape the view shows selected — a dialog's own pick — paints no
// hover and is not told to the hover handler. A dialog that follows the
// pointer over its picks (a flange over several edges) hears of it through
// the selected-hover handler, once per sub-shape the cursor comes to.
describe('viewer hover over a selected sub-shape', () => {
  function overSelected() {
    let picked = { shapeId: 'solid', sub: { type: 'edge' as const, index: 3 } };
    const hover = vi.fn();
    const selectedHover = vi.fn();
    const viewer = {
      selectionHandler: () => {},
      isMouseDown: false,
      hoverSuppressed: () => false,
      hoverPickOverlay: () => false,
      pickAt: () => ({ ...picked, instanceId: undefined }),
      standardPlanes: { setHover: () => false },
      standardAxes: { setHover: () => false },
      hoverSuppressForInstance: null,
      hoverState: null,
      highlightedEntities: [{ shapeId: 'solid', sub: { type: 'edge', index: 3 } }, { shapeId: 'solid', sub: { type: 'edge', index: 5 } }],
      highlightedInstanceId: null,
      highlightedSketchWires: [],
      hoverHandler: hover,
      selectedHoverHandler: selectedHover,
      selectedHoverKey: null,
      clearHover: () => {},
    };
    const updateHover = (Viewer.prototype as unknown as {
      updateHover(this: unknown, x: number, y: number): void;
    }).updateHover;
    return {
      hover,
      selectedHover,
      moveTo: (index: number) => {
        picked = { shapeId: 'solid', sub: { type: 'edge', index } };
        updateHover.call(viewer, 10, 10);
      },
    };
  }

  it('tells the selected-hover handler, once per selected sub-shape, and never the hover handler', () => {
    const { hover, selectedHover, moveTo } = overSelected();
    moveTo(3);
    moveTo(3);
    moveTo(5);
    expect(hover).not.toHaveBeenCalled();
    expect(selectedHover.mock.calls).toEqual([
      ['solid', { type: 'edge', index: 3 }],
      ['solid', { type: 'edge', index: 5 }],
    ]);
  });
});

// While a dialog takes curves (its sketch wires armed), a click on an edge of
// a curve object takes the curve that edge lies on — the whole wire it is
// drawn in — so the hover lights every edge of that one curve, and no other
// curve of the object. Anywhere else the hover stays on the one edge.
describe('viewer hover on a curve of its own', () => {
  /** A curve's wire drawn as `edges` lines, each tagged as the edge of a curve object the scene draws. */
  function wire(shapeId: string, edges: number, curveEdge = true): Group {
    const holder = new Group();
    holder.userData.shapeId = shapeId;
    for (let edgeIndex = 0; edgeIndex < edges; edgeIndex++) {
      const line = new LineSegments(new BufferGeometry(), new LineBasicMaterial({ color: 0x0000ff }));
      Object.assign(line.userData, { edgeIndex, isEdgeLine: true, ...(curveEdge ? { curveEdge: true } : {}) });
      holder.add(line);
    }
    return holder;
  }

  /** Hover edge 0 of `ic-run` over an intersection's two curves (and a body's edges), with the sketch wires armed or not; the lit lines by wire. */
  function hover(pickSketchWires: boolean, shapeId = 'ic-run') {
    const scene = new Scene();
    const loop = wire('ic-loop', 1);
    const run = wire('ic-run', 2);
    const body = wire('block', 2, false);
    scene.add(loop, run, body);
    const viewer = { pickSketchWires, resolveScope: () => scene, ctx: { requestRender: () => {} } };
    const applyHoverEdge = (Viewer.prototype as unknown as {
      applyHoverEdge(this: unknown, shapeId: string, edgeIndex: number, instanceId: string | null): void;
    }).applyHoverEdge;
    applyHoverEdge.call(viewer, shapeId, 0, null);
    const lit = (holder: Group) => holder.children.map(line => (line as LineSegments).userData.hoverOriginalColor !== undefined);
    return { loop: lit(loop), run: lit(run), body: lit(body) };
  }

  it('lights every edge of the hovered curve while the dialog takes curves, and no other curve', () => {
    expect(hover(true)).toEqual({ loop: [false], run: [true, true], body: [false, false] });
  });

  it('lights the one edge with the sketch wires off, and on a body', () => {
    expect(hover(false)).toEqual({ loop: [false], run: [true, false], body: [false, false] });
    expect(hover(true, 'block')).toEqual({ loop: [false], run: [false, false], body: [true, false] });
  });
});
