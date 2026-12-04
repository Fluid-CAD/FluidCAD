import { Solid } from "../common/solid.js";
import { Wire } from "../common/wire.js";
import { SkinnedLoft, LoftEndCondition, LoftConditionKind, ThinLoftWalls } from "./loft/skinned-loft.js";
import { GuidedLoft } from "./loft/guided-loft.js";
import { Skinning, type LoftWall } from "./loft/skinning.js";
import type { SweptSurfaceParts } from "./swept-surface.js";
import { Point } from "../math/point.js";

export type { LoftEndCondition, LoftConditionKind, ThinLoftWalls };

export interface LoftOptions {
  /** Constrains how the surface leaves the first profile. */
  startCondition?: LoftEndCondition;
  /** Constrains how the surface arrives at the last profile. */
  endCondition?: LoftEndCondition;
  /** One or two side rails the loft surface must follow. */
  guides?: Wire[];
  /** Each connection joins one world-space profile vertex per section. */
  connections?: Point[][];
}

export class LoftOps {
  /**
   * Lofts through the section wires on the in-house skin, capped into a
   * solid, so every wire must close. See {@link wall} for how the wall is
   * skinned.
   */
  static makeLoft(wires: Wire[], options?: LoftOptions): Solid[] {
    if (!options?.connections?.length) {
      const open = wires.findIndex(wire => !wire.isClosed());
      if (open >= 0) {
        throw new Error(`Loft requires closed profiles; profile ${open + 1} is open.`);
      }
    }
    const { uBasis, grid, vBasis } = LoftOps.wall(wires, options);
    return [Skinning.buildLoftSolid(uBasis, grid, vBasis)];
  }

  /**
   * Lofts through the section wires on the same skin as {@link makeLoft},
   * left open: the wall alone, as one surface, its edges by where they lie
   * — along the first section, along the last, or running between them.
   * The edges are rebuilt by the skin, so they are the surface's, not the
   * wires'. The wires are all closed, or all open: open ones are turned to
   * run the same way, their ends corresponding, and carry neither guides,
   * connections nor a tangent condition.
   */
  static loftSurface(wires: Wire[], options?: LoftOptions): SweptSurfaceParts {
    const { uBasis, grid, vBasis } = LoftOps.wall(wires, options);
    return Skinning.buildLoftSheet(uBasis, grid, vBasis);
  }

  /**
   * Thin-walled loft: both walls are skinned with the same constraints and
   * assembled directly with ring caps — see `SkinnedLoft.buildThin`.
   * Connections are stated on the profiles and carried onto each wall.
   */
  static makeThinLoft(walls: ThinLoftWalls[], options?: LoftOptions): Solid[] {
    return SkinnedLoft.buildThin(walls, options?.startCondition, options?.endCondition, options?.connections);
  }

  /**
   * The loft's wall through the section wires. Guides dispatch to
   * `GuidedLoft` (virtual sections carried onto the rails); everything else
   * — plain lofts, connections, start/end conditions — to `SkinnedLoft`.
   * OCC can neither constrain end tangency nor follow rails without
   * distorting sections, and running plain lofts on the same skin keeps a
   * loft's edges and faces stable when options are added or removed.
   * Conditions compose with guides: the condition fades out around each
   * guide contact (the rails own their sides of the surface). Connections
   * compose with both: they pin the sections, and rail contacts align
   * around the pins.
   */
  private static wall(wires: Wire[], options?: LoftOptions): LoftWall {
    const guides = options?.guides ?? [];
    if (guides.length > 0) {
      return GuidedLoft.skin(wires, guides, options?.startCondition, options?.endCondition, options?.connections);
    }
    return SkinnedLoft.skin(wires, options?.startCondition, options?.endCondition, options?.connections);
  }
}
