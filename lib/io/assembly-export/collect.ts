import { AssemblyScene } from "../../rendering/assembly-scene.js";
import { Part } from "../../features/part.js";
import { Solid } from "../../common/solid.js";
import { ColoredBodies } from "../../common/colored-body.js";
import { IDENTITY_POSE, relativePose } from "../../math/pose.js";
import type { Pose } from "../../math/pose.js";
import type { AssemblyExportNode, AssemblyExportPart, AssemblyExportPose, AssemblyExportTree } from "./tree.js";

export type CollectAssemblyOptions = {
  /** The root product's name. */
  name: string;
  /**
   * Live world poses, one per instance. When given they must cover every
   * instance in the scene — a partial list would silently mix a viewer's
   * configuration with the engine's, so it is refused instead.
   */
  livePoses?: AssemblyExportPose[];
};

export type CollectAssemblyResult =
  | { ok: true; tree: AssemblyExportTree }
  | { ok: false; reason: string };

/**
 * Builds the export tree of an assembly scene: every instance where the
 * mates put it (the scene's own solve), or at the client's live pose when
 * it handed poses in, each expressed LOCAL to its owner so nesting survives
 * while the geometry lands exactly where the solver put it. Occurrence
 * frames stay at their statement poses — the solver moves instances, never
 * the frames they hang off. Part templates are collected once per `Part.id` via the same
 * scope-less read the features use (hard removals honoured, meta and guide
 * shapes excluded), each with the material and the `property()` values its
 * part states, for a writer that carries them on.
 */
export function collectAssemblyExportTree(scene: AssemblyScene, options: CollectAssemblyOptions): CollectAssemblyResult {
  const instances = scene.getSerializedInstances();
  const occurrences = scene.getSerializedOccurrences();

  const live = new Map<string, Pose>();
  if (options.livePoses !== undefined) {
    const known = new Set(instances.map(i => i.instanceId));
    for (const pose of options.livePoses) {
      if (!known.has(pose.instanceId)) {
        return { ok: false, reason: `Unknown instance "${pose.instanceId}" in the live poses.` };
      }
      live.set(pose.instanceId, { position: pose.position, quaternion: pose.quaternion });
    }
    const missing = instances.filter(i => !live.has(i.instanceId));
    if (missing.length > 0) {
      const names = missing.slice(0, 3).map(i => i.name).join(", ");
      const more = missing.length > 3 ? ` and ${missing.length - 3} more` : "";
      return { ok: false, reason: `Live poses are missing for ${names}${more} — the export needs one per instance.` };
    }
  }

  const partsById = new Map<string, Part>();
  for (const object of scene.getAllSceneObjects()) {
    if (object instanceof Part) {
      partsById.set(object.id, object);
    }
  }

  const parts = new Map<string, AssemblyExportPart>();
  for (const inst of instances) {
    if (parts.has(inst.partId)) {
      continue;
    }
    const part = partsById.get(inst.partId);
    if (!part) {
      return { ok: false, reason: `The part of instance "${inst.name}" is not in the scene.` };
    }
    const solids = part.getShapes(undefined, "solid")
      .filter((s): s is Solid => s.isSolid())
      .map(solid => ColoredBodies.fromHolder(part, solid));
    const material = part.getMaterial();
    const properties = part.getPropertyValues();
    parts.set(inst.partId, {
      partId: inst.partId,
      name: configuredName(inst.partName, inst.configuration),
      solids,
      ...(material !== null ? { material } : {}),
      ...(Object.keys(properties).length > 0 ? { properties } : {}),
    });
  }

  const world = scene.occurrenceWorldPoses();
  const occurrenceNodes = new Map<string, Extract<AssemblyExportNode, { kind: 'occurrence' }>>();
  const rootChildren: AssemblyExportNode[] = [];
  const childrenOf = (owner: string): AssemblyExportNode[] =>
    owner === "" ? rootChildren : (occurrenceNodes.get(owner)?.children ?? rootChildren);

  // Occurrences arrive parent-first (insert order nests), so a parent's node
  // exists before its children look it up.
  for (const occ of occurrences) {
    const node: Extract<AssemblyExportNode, { kind: 'occurrence' }> = {
      kind: 'occurrence',
      occurrenceId: occ.occurrenceId,
      name: configuredName(occ.name, occ.configuration),
      pose: { position: occ.position, quaternion: occ.quaternion },
      children: [],
    };
    occurrenceNodes.set(occ.occurrenceId, node);
    childrenOf(occ.parentPath).push(node);
  }

  const solution = options.livePoses === undefined ? scene.getSolution() : null;
  const placed = solution ? scene.getPlacedPoses() : live;
  for (const inst of instances) {
    const worldPose = placed.get(inst.instanceId) ?? { position: inst.position, quaternion: inst.quaternion };
    const ownerWorld = world.get(inst.owner) ?? IDENTITY_POSE;
    childrenOf(inst.owner).push({
      kind: 'instance',
      instanceId: inst.instanceId,
      name: configuredName(inst.name, inst.configuration),
      partId: inst.partId,
      pose: relativePose(ownerWorld, worldPose),
    });
  }

  return {
    ok: true,
    tree: {
      name: options.name,
      unit: scene.unit,
      parts,
      children: rootChildren,
      posesSource: solution ? solution.posesSource : 'live',
    },
  };
}

/**
 * A product or occurrence name with the configuration it was inserted with
 * — `frame (Wide)` — so a BOM downstream can tell variants apart. Untouched
 * when the record shows the literals.
 */
function configuredName(name: string, configuration: string | undefined): string {
  return configuration === undefined ? name : `${name} (${configuration})`;
}
