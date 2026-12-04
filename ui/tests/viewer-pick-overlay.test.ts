// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { Viewer } from '../src/viewer';
import type { PickOverlay } from '../src/interactive/pick-overlay';

// A pick overlay (the region picker's faces) shares the pointer with the
// scene instead of suspending its picking: a target under the pointer takes
// the hover ahead of the face behind it — or of nothing — while the finer
// scene picks (an edge, a sketch wire, an axis, a datum) keep theirs, and
// everywhere off the overlay the scene picks as usual.

type Pick = { shapeId: string; sub: { type: string; index: number } } | { standardAxis: string } | null;

function standIn(opts: { over: boolean; hoverState?: unknown }) {
  const overlay: PickOverlay = {
    contains: () => opts.over,
    hoverAt: vi.fn(),
    clearHover: vi.fn(),
    clickAt: vi.fn(),
  };
  const proto = Viewer.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
  const viewer = {
    pickOverlay: overlay,
    pickOverlayHovered: false,
    hoverState: opts.hoverState ?? null,
    clearSceneHover: vi.fn(),
    ctx: { renderer: { domElement: { style: { cursor: '' } } } },
    pickOverlayHolds: proto.pickOverlayHolds,
    releasePickOverlayHover: proto.releasePickOverlayHover,
  };
  const hover = (result: Pick) => proto.hoverPickOverlay.call(viewer, result, 10, 20) as boolean;
  return { viewer, overlay, hover };
}

const face: Pick = { shapeId: 'solid', sub: { type: 'face', index: 2 } };

describe('viewer pick overlay', () => {
  it('takes the hover over empty space and ahead of the face behind it', () => {
    for (const result of [null, face]) {
      const { viewer, overlay, hover } = standIn({ over: true, hoverState: result });
      expect(hover(result)).toBe(true);
      expect(overlay.hoverAt).toHaveBeenCalledWith(10, 20);
      expect(viewer.ctx.renderer.domElement.style.cursor).toBe('pointer');
      // The face lit a moment ago goes dark under the overlay.
      expect(viewer.clearSceneHover).toHaveBeenCalledTimes(result ? 1 : 0);
    }
  });

  it('leaves edges, sketch wires, axes and datums to the scene', () => {
    const finer: Pick[] = [
      { shapeId: 'solid', sub: { type: 'edge', index: 0 } },
      { shapeId: 'sketch', sub: { type: 'sketch', index: 0 } },
      { shapeId: 'axis', sub: { type: 'axis', index: 0 } },
      { standardAxis: 'x' },
    ];
    for (const result of finer) {
      const { overlay, hover } = standIn({ over: true });
      expect(hover(result)).toBe(false);
      expect(overlay.hoverAt).not.toHaveBeenCalled();
    }
  });

  it('lets go of its hover when the pointer moves off it or onto a finer pick', () => {
    const { viewer, overlay, hover } = standIn({ over: true });
    hover(null);
    expect(hover({ shapeId: 'solid', sub: { type: 'edge', index: 0 } })).toBe(false);
    expect(overlay.clearHover).toHaveBeenCalledTimes(1);
    expect(viewer.ctx.renderer.domElement.style.cursor).toBe('');
    // Nothing more to release on the next move.
    hover({ shapeId: 'solid', sub: { type: 'edge', index: 0 } });
    expect(overlay.clearHover).toHaveBeenCalledTimes(1);
  });

  it('stays out of the way off its targets', () => {
    const { overlay, hover } = standIn({ over: false });
    expect(hover(face)).toBe(false);
    expect(overlay.hoverAt).not.toHaveBeenCalled();
  });
});
