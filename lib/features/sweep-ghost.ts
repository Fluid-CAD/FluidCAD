import { Edge } from "../common/edge.js";
import { Face } from "../common/face.js";
import { Shape } from "../common/shape.js";
import { Wire } from "../common/wire.js";
import { Plane } from "../math/plane.js";
import { FaceMaker2 } from "../oc/face-maker2.js";
import { SweepOps } from "../oc/sweep-ops.js";
import { ThinFaceMaker } from "../oc/thin-face-maker.js";
import { WireExtendOps } from "../oc/wire-extend-ops.js";
import { UnfillableProfile } from "./unfillable-profile.js";

/** The dialog values a ghost sweep is built from, all resolved. */
export type SweepGhostOptions = {
  op: 'add' | 'remove' | 'new';
  /** `.thin()` offsets, or null for a solid profile. */
  thin: [number] | [number, number] | null;
  /** The spine to run along, already resolved from the dialog's path slot. */
  path: Wire;
  /** `.extend('start', …)` lead-in along the spine's start tangent, or null. */
  extendStart?: number | null;
  /** `.extend('end', …)` run-out along the spine's end tangent, or null. */
  extendEnd?: number | null;
  /**
   * The picked `.region()` faces, already resolved from the profile's
   * regions — swept in place of the profile's own regions. Ignored by a thin
   * sweep, which offsets the whole profile (the kernel's own rule). Owned by
   * the caller, who disposes them with the scratch.
   */
  faces?: Face[];
};

export type SweepGhostSolids = {
  /** The bodies to mesh — empty when the profile yields no region. */
  solids: Shape[];
  /** Everything built on the way there; dispose it alongside `solids`. */
  scratch: Shape[];
  /**
   * Why there is nothing to sweep, where the apply would fail the same way
   * and the dialog should say so: a profile that is open. A profile with no
   * curve yet is not one: it is only not drawn.
   */
  refusal?: string;
};

/**
 * Inner closed regions of the profile are holes. The dialog can't say
 * otherwise — `.drill(false)` is API-only, and the edit transform rewrites the
 * statement from op + thin + sources, so it would drop the chain anyway.
 */
const DRILL_HOLES = true;

/**
 * Build the standalone ghost bodies for a sweep: the solid(s) the statement
 * would run along its path, from a profile and a spine alone — no scene, no
 * boolean against anything outside this function. For a cut that is the
 * *tool*, the way SolidWorks previews a cut, not the boolean result; a swept
 * tool is the same body either way, so only the overlay's color changes.
 *
 * The branching mirrors `Sweep.build` (sweep.ts) minus everything scene-bound
 * — face classification, fusion scope, `removeShapes`, the cut itself. The
 * `.extend()` lead-in/run-out is applied to the spine exactly as
 * `Sweep.spineWire` does, so the ghost runs as far past the path as the
 * statement the dialog writes.
 *
 * The caller owns disposal: every returned shape, `scratch` included, must be
 * `dispose()`d once meshed. None of it is reachable from scene state, so
 * `SceneDisposal` never collects it and leaks compound per keystroke.
 */
export function buildSweepGhostSolids(
  profile: { getGeometries(): Edge[]; getPlane(): Plane },
  options: SweepGhostOptions,
): SweepGhostSolids {
  const scratch: Shape[] = [];
  const solids: Shape[] = [];
  try {
    const refusal = collectSolids(profile, options, solids, scratch);
    return refusal ? { solids, scratch, refusal } : { solids, scratch };
  } catch (err) {
    // A throw strands everything built so far out of the caller's reach —
    // free it here so a failed ghost costs nothing. One region can sweep
    // before a later one fails, so the solids go too.
    for (const shape of [...solids, ...scratch]) {
      shape.dispose();
    }
    throw err;
  }
}

/** Sweeps the profile's faces into `solids`; answers why there is none to sweep, when the build would refuse it. */
function collectSolids(
  profile: { getGeometries(): Edge[]; getPlane(): Plane },
  options: SweepGhostOptions,
  solids: Shape[],
  scratch: Shape[],
): string | undefined {
  const plane = profile.getPlane();
  const geometries = profile.getGeometries();
  if (!plane || geometries.length === 0) {
    return undefined;
  }

  const faces = profileFaces(geometries, plane, options, scratch);
  if (faces.length === 0) {
    // Picked regions that resolved to none, or thin offsets that leave no
    // wall, have nothing to show. A profile read whole that encloses no
    // region is open: the build refuses it, in these words.
    return options.faces || options.thin ? undefined : UnfillableProfile.open('sweep').diagnostic;
  }

  // One body per region, as the kernel builds them (sweep-ops.ts:70) — no fuse
  // here, unlike the revolve: separate regions stay separate bodies through
  // the apply too, so the ghost has no coincident walls to merge away.
  const swept = SweepOps.makeSweep(extendedSpine(options, scratch), faces, plane);
  solids.push(...swept.solids);
  // The ghost only meshes bodies; the cap handles would outlive the scratch.
  swept.firstShape.delete();
  swept.lastShape.delete();
  return undefined;
}

/**
 * The faces to sweep: the picked regions when the dialog named some, else
 * the profile's own regions. Thin profiles sweep their offset shell — for a
 * cut too, where the thin faces are the tool's source (sweep.ts:65). Faces
 * made here land in `scratch`; picked ones stay the caller's.
 */
function profileFaces(
  geometries: Edge[],
  plane: Plane,
  options: SweepGhostOptions,
  scratch: Shape[],
): Face[] {
  if (options.thin) {
    const faces = ThinFaceMaker.make(geometries, plane, options.thin[0], options.thin[1]).faces;
    scratch.push(...faces);
    return faces;
  }
  if (options.faces) {
    return options.faces;
  }
  const faces = FaceMaker2.getRegions(geometries, plane, DRILL_HOLES);
  scratch.push(...faces);
  return faces;
}

/**
 * The spine with the dialog's lead-in/run-out applied, as `Sweep.spineWire`
 * builds it (sweep.ts), for the solid preview and the surface's alike. `extendWire` returns its input untouched for a
 * closed wire or a non-positive length. Newly allocated wires belong to the
 * scratch list, including their independently owned analytic descriptors.
 */
export function extendedSpine(options: Pick<SweepGhostOptions, 'path' | 'extendStart' | 'extendEnd'>, scratch: Shape[]): Wire {
  let wire = options.path;
  for (const [side, amount] of [["start", options.extendStart], ["end", options.extendEnd]] as const) {
    if (amount == null) continue;
    const extended = WireExtendOps.extendWire(wire, side, amount);
    if (extended !== wire) scratch.push(extended);
    wire = extended;
  }
  return wire;
}
