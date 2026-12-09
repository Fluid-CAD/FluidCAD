import type { Solid } from "../../common/solid.js";
import { EdgeWallOps, type EdgeFrame, type WallCorner } from "./edge-wall-ops.js";

/** The shape of the cut at the end of one bend. */
export type BendReliefShape = 'rectangle' | 'obround' | 'tear';

/** The end of a bend that stops inside a wall: where its relief is cut. */
export type BendReliefSite = {
  /** The frame of the edge the bend runs along. */
  frame: EdgeFrame;
  /** Where the bend ends, along the edge from its start. */
  at: number;
  /** The way along the edge the relief lies from there, away from the bend: 1 towards the edge's end, -1 towards its start. */
  away: 1 | -1;
  /** Where the bend starts, along the frame's `outward` from the edge: 0 or less. */
  bendLine: number;
};

/** The two sizes of a bend relief; a tear has neither, only the width of its cut. */
export type BendReliefSize = {
  /** How far the relief runs into the wall past the line the bend starts on. */
  depth: number;
  /** How wide it is along the edge. */
  width: number;
};

/**
 * The cuts that let a sheet fold where a bend stops short of the wall's
 * end. Each is a cutter through the wall's thickness, beside the bend.
 */
export class ReliefOps {
  /**
   * How far a relief of `type` reaches into the wall past the bend's line.
   * A rectangle reaches its depth. An obround keeps its full width up to
   * that line, so its round end — half its width deep — lies past it even
   * when the depth asked for is less. A tear stops on the line.
   */
  static reach(type: BendReliefShape, size: BendReliefSize): number {
    switch (type) {
      case 'rectangle':
        return size.depth;
      case 'obround':
        return Math.max(size.depth, size.width / 2);
      case 'tear':
        return 0;
    }
  }

  /**
   * The cutter of one bend relief: a slot from the wall's edge to past the
   * bend's line, square or round ended; for a tear, a slit `size.width`
   * wide that stops on that line.
   */
  static bendRelief(site: BendReliefSite, type: BendReliefShape, size: BendReliefSize, thickness: number): Solid {
    const far = site.at + site.away * size.width;
    const low = Math.min(site.at, far);
    const high = Math.max(site.at, far);
    const deep = site.bendLine - ReliefOps.reach(type, size);
    let corners: WallCorner[];
    if (type === 'obround') {
      const centre = deep + size.width / 2;
      corners = [
        { x: centre, y: low, via: { x: deep, y: (low + high) / 2 } },
        { x: 0, y: low },
        { x: 0, y: high },
        { x: centre, y: high },
      ];
    } else {
      corners = [
        { x: deep, y: low },
        { x: 0, y: low },
        { x: 0, y: high },
        { x: deep, y: high },
      ];
    }
    return EdgeWallOps.throughWall(site.frame, thickness, corners);
  }
}
