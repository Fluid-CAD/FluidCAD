import type { TopoDS_Vertex } from "ocjs-fluidcad";
import type { Face } from "../../common/face.js";
import type { Wire } from "../../common/wire.js";
import type { Vector3d } from "../../math/vector3d.js";
import type { Matrix4 } from "../../math/matrix4.js";
import type { Point } from "../../math/point.js";
import { Plane } from "../../math/plane.js";
import type { Shape } from "../../common/shape.js";
import { WireOps } from "../wire-ops.js";
import { mmTol } from "../../units/tolerance.js";
import type { ResolvedHelixGeometry } from "../../math/helix-geometry.js";
import { SpineAnalysis } from "./spine-analysis.js";
import { placeCylindricalProfile } from "./helix-placement.js";
import { resolveSweepTolerances, type SweepTolerancePolicy } from "./tolerances.js";

export type { SweepTolerancePolicy } from "./tolerances.js";

/** Kernel transport laws; true Frenet and corrected Frenet are distinct. */
export type SweepTransport =
  | { kind: "binormal"; axis: Vector3d }
  | { kind: "helix"; geometry: ResolvedHelixGeometry }
  | { kind: "frenet" }
  | { kind: "correctedFrenet" };

/**
 * Placement is independent of transport. Legacy localization/correction is
 * explicitly named until station and alignment resolution replace it. A
 * resolved vertex preserves the drawn offset with contact/correction off.
 */
export type SweepPlacement =
  | { kind: "legacyAutomatic"; withCorrection: boolean }
  | { kind: "atVertex"; vertex: TopoDS_Vertex }
  | { kind: "atStart"; transform: Matrix4; station: Point };

/**
 * How a section is carried along a path: everything settled before a pipe is
 * built, the same for a solid's faces and for a surface's wires.
 */
export interface SweepSetup {
  readonly spine: SpineAnalysis;
  /** Authored path geometry is independent of the selected transport law. */
  readonly helixGeometry?: ResolvedHelixGeometry;
  readonly transport: SweepTransport;
  readonly placement: SweepPlacement;
  readonly tolerances: SweepTolerancePolicy;
}

export interface ResolvedSweepSpec extends SweepSetup {
  readonly profileFaces: readonly Face[];
}

type SweepOverrides = { transport?: SweepTransport; placement?: SweepPlacement };

/**
 * Shared by commit and ghost through SweepOps. Authored cylindrical paths
 * use their exact axis, independent of pitch, winding and sample count.
 * Explicit options are internal qualification hooks, not public API controls.
 */
export function resolveSweepSpec(
  wire: Wire,
  profileFaces: readonly Face[],
  options: SweepOverrides & { profilePlane?: Plane } = {},
): ResolvedSweepSpec {
  if (profileFaces.length === 0) {
    throw new Error("Could not extract profile faces from extrudable.");
  }
  const setup = resolveSetup(wire, profileFaces, () => options.profilePlane ?? profileFaces[0].getPlane(), true, options);
  return { ...setup, profileFaces: [...profileFaces] };
}

/**
 * The setup for a surface: one wire of the profile carried as a solid's
 * profile on the same path is. `sketchPlanes` are the planes of the sketches
 * the profile was drawn in; the wire is read in the one it lies in, which
 * keeps that sketch's station on the path, and otherwise in its own plane.
 *
 * A wire that spans no plane (a straight line, a curve in space) is read in
 * the first sketch's plane, or one square to the path's start, and is
 * carried as it stands: the kernel can square to the path only a section
 * that has a plane of its own.
 */
export function resolveSurfaceSweepSetup(wire: Wire, section: Wire, sketchPlanes: readonly Plane[]): SweepSetup {
  const own = WireOps.planeOfEdges(section.getEdges());
  const drawnIn = own ? sketchPlanes.find(plane => plane.isCoplanarWith(own, mmTol(1e-6), 1e-6)) ?? own : sketchPlanes[0];
  return resolveSetup(wire, [section], spine => drawnIn ?? Plane.upright(spine.startPoint, spine.startTangent), own !== null);
}

/** The caller owns the setup's spine, which holds edge copies: `spine.dispose()` once the pipes are built. */
function resolveSetup(
  wire: Wire,
  sections: readonly Shape[],
  planeOf: (spine: SpineAnalysis) => Plane,
  squarable: boolean,
  options: SweepOverrides = {},
): SweepSetup {
  const spine = new SpineAnalysis(wire);
  try {
    return resolveWithSpine(spine, wire, sections, planeOf(spine), squarable, options);
  } catch (error) {
    // The setup owns the spine; on failure there is no setup to carry it.
    spine.dispose();
    throw error;
  }
}

function resolveWithSpine(
  spine: SpineAnalysis,
  wire: Wire,
  sections: readonly Shape[],
  plane: Plane,
  squarable: boolean,
  options: SweepOverrides,
): SweepSetup {
  const descriptors = spine.edges.map(edge => wire.getHelixEdges().find(entry => entry.edge.IsSame(edge.edge))?.geometry);
  const helixIndex = descriptors.findIndex(Boolean);
  const geometry = descriptors[helixIndex];
  // One authored helix, optionally continued by tangent lines. Tapers retain
  // the approximate axis-binormal transport and legacy placement until their
  // separate qualification; do not advertise that as exact screw motion.
  const helixRun = geometry && !spine.hasCorners
    && spine.edges.every((edge, i) => i === helixIndex || (edge.isLine && !descriptors[i]));
  const cylindrical = helixRun && geometry.startRadius === geometry.endRadius;
  const transport = options.transport ?? (cylindrical
    ? { kind: "helix" as const, geometry }
    : helixRun ? { kind: "binormal" as const, axis: geometry.frame.mainDirection } : spine.trihedron(plane));
  const placement = options.placement ?? (transport.kind === "helix" && cylindrical ? {
    kind: "atStart" as const, ...placeCylindricalProfile(spine, helixIndex, geometry, plane, sections),
  } : {
    kind: "legacyAutomatic",
    withCorrection: squarable && plane.normal.dot(spine.startTangent) >= -0.999,
  });
  // Corner overshoots change the run's vertices. Do not silently discard an
  // explicit station until the corner builder can carry it through its joins.
  if (spine.hasCorners && placement.kind !== "legacyAutomatic") {
    throw new Error("Explicit sweep stations are currently supported only on smooth paths.");
  }
  return {
    spine, helixGeometry: helixRun ? geometry : undefined, placement,
    transport,
    tolerances: resolveSweepTolerances(),
  };
}
