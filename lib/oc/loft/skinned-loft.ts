import type { TopoDS_Shape } from "ocjs-fluidcad";
import { Wire } from "../../common/wire.js";
import { Face } from "../../common/face.js";
import { Solid } from "../../common/solid.js";
import { FaceOps } from "../face-ops.js";
import { Explorer } from "../explorer.js";
import { SectionCompatibility, CompatibleSections } from "./section-compatibility.js";
import { Skinning, LoftEndCondition, LoftWall } from "./skinning.js";
import { Point } from "../../math/point.js";
import { ConnectionResolver } from "./connection-resolver.js";
import { ThinConnections } from "./thin-connections.js";

export type { LoftConditionKind, LoftEndCondition } from "./skinning.js";

/** One thin profile's two walls, with the profile they offset for carrying connections across. */
export interface ThinLoftWalls {
  outer: Wire;
  inner: Wire;
  source: Wire;
  /** Unsigned offsets of each wall from `source`. */
  outerDistance: number;
  innerDistance: number;
}

/**
 * The loft kernel: profiles become compatible B-spline sections
 * (`SectionCompatibility`), matching pole columns are interpolated along the
 * loft — with the end derivatives pinned when a condition asks for it — into
 * the loft's wall, which `Skinning` caps and sews into a solid, or sews
 * alone into a surface.
 *
 * Every loft runs here, plain ones included, so the topology (cap edges cut
 * from the section curve, walls split at profile creases) is the same
 * whether or not a loft carries connections or conditions; OCC's
 * `BRepOffsetAPI_ThruSections` can enforce neither, and switching kernels
 * per option changed the result's edges and faces along with its shape.
 *
 * Conditions:
 * - `normal`: the surface leaves the profile along the profile's plane
 *   normal — a perpendicular takeoff.
 * - `tangent`: the surface leaves the profile inside the profile's plane,
 *   directed outward — profiles become tangency planes (e.g. a barrel from
 *   two stacked circles). Negative magnitudes direct it inward.
 */
export class SkinnedLoft {
  /** The wall skinned through the section wires. */
  static skin(
    wires: Wire[],
    startCondition?: LoftEndCondition,
    endCondition?: LoftEndCondition,
    connections?: Point[][],
  ): LoftWall {
    return SkinnedLoft.skinCompatible(SkinnedLoft.skinWires(wires, connections), startCondition, endCondition);
  }

  /**
   * Thin-walled loft, assembled directly: outer wall, inner wall, and two
   * planar ring caps sewn into one solid. Cutting the inner loft out of the
   * outer with a boolean instead takes OCC seconds — two nearly-parallel
   * B-spline shells are the pave-filler's worst case — and the walls are
   * already exact offsets, so no boolean is needed.
   *
   * Connections are stated on the profiles; each wall receives its own
   * image of every connection vertex (`ThinConnections`).
   */
  static buildThin(
    walls: ThinLoftWalls[],
    startCondition?: LoftEndCondition,
    endCondition?: LoftEndCondition,
    connections?: Point[][],
  ): Solid[] {
    const rebuilt: Wire[] = [];
    try {
      const wall = (side: 'outer' | 'inner'): { wires: Wire[]; connections?: Point[][] } => {
        const wires = walls.map(w => w[side]);
        if (!connections?.length) {
          return { wires };
        }
        const mapped = ThinConnections.map(walls.map(w => ({
          wall: w[side], source: w.source, distance: side === 'outer' ? w.outerDistance : w.innerDistance,
        })), connections, side);
        rebuilt.push(...mapped.rebuilt);
        return mapped;
      };
      const outerSide = wall('outer');
      const innerSide = wall('inner');
      const outer = SkinnedLoft.skinWires(outerSide.wires, outerSide.connections);
      const inner = SkinnedLoft.skinWires(innerSide.wires, innerSide.connections);
      const outerWall = SkinnedLoft.skinWall(outer, startCondition, endCondition);
      const innerWall = SkinnedLoft.skinWall(inner, startCondition, endCondition);

      // The faces are the sewing's inputs; the sewn shell holds its own.
      const sideFaces: TopoDS_Shape[] = [];
      const caps: Face[] = [];
      try {
        sideFaces.push(...Skinning.sideFaces(outerWall.uBasis, outerWall.grid, outerWall.vBasis));
        sideFaces.push(...Skinning.sideFaces(innerWall.uBasis, innerWall.grid, innerWall.vBasis));
        caps.push(SkinnedLoft.ringCap(outerWall, innerWall, false), SkinnedLoft.ringCap(outerWall, innerWall, true));
        return [Skinning.sewSolid([...sideFaces, ...caps.map(cap => cap.getShape())])];
      } finally {
        Explorer.deleteAll(sideFaces);
        for (const cap of caps) {
          cap.dispose();
        }
      }
    } finally {
      for (const wire of rebuilt) {
        wire.dispose();
      }
    }
  }

  private static skinWires(wires: Wire[], connections?: Point[][]): CompatibleSections {
    if (connections?.length) {
      const pins = ConnectionResolver.resolve(wires, connections);
      return SectionCompatibility.build(wires.map(wire => wire.getShape()), pins);
    }
    for (const [k, wire] of wires.entries()) {
      if (!wire.isClosed()) {
        throw new Error(`Loft requires closed profiles; profile ${k + 1} is open.`);
      }
    }
    return SectionCompatibility.build(wires.map(w => w.getShape()));
  }

  /** The wall of compatible sections, on a basis fine enough for their conditions. */
  private static skinCompatible(
    compatible: CompatibleSections,
    startCondition?: LoftEndCondition,
    endCondition?: LoftEndCondition,
  ): LoftWall {
    const refined = Skinning.refineForConditions(compatible, startCondition, endCondition);
    const { grid, vBasis } = Skinning.skinSections(refined, startCondition, endCondition);
    return { uBasis: refined, grid, vBasis };
  }

  /** One thin wall's skin with its smooth knots relaxed — the form both its faces and its cap boundaries are cut from. */
  private static skinWall(
    compatible: CompatibleSections,
    startCondition?: LoftEndCondition,
    endCondition?: LoftEndCondition,
  ): LoftWall {
    const { uBasis, grid, vBasis } = SkinnedLoft.skinCompatible(compatible, startCondition, endCondition);
    return { ...Skinning.relaxSmoothKnots(uBasis, grid, vBasis), vBasis };
  }

  /** Planar ring between the outer and inner wall boundaries at one end; the caller disposes it. */
  private static ringCap(outer: LoftWall, inner: LoftWall, isEnd: boolean): Face {
    const column = (grid: number[][][]) =>
      grid.map(row => row[isEnd ? row.length - 1 : 0]);

    const outerWire = new Wire(Skinning.capWire(outer.uBasis, column(outer.grid)));
    const innerWire = new Wire(Skinning.capWire(inner.uBasis, column(inner.grid)));
    try {
      const ring = FaceOps.makeFaceWithHoles(outerWire, [innerWire]);
      try {
        return FaceOps.fixFaceOrientation(ring);
      } finally {
        ring.dispose();
      }
    } finally {
      outerWire.dispose();
      innerWire.dispose();
    }
  }
}
