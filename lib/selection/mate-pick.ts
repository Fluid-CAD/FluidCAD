import { SceneObject } from "../common/scene-object.js";
import { Shape } from "../common/shape.js";
import { Part } from "../features/part.js";
import { SelectionIndex } from "./selection-index.js";
import { attributePick } from "./attribution.js";
import { PickRef, SelectionScene } from "./types.js";
import type { AssemblyScene } from "../rendering/assembly-scene.js";

/**
 * What a mate dialog needs to know of a picked face or edge before it adds
 * a connector for it: the part the pick belongs to, and what kind of part
 * that is — which decides where the connector's statement can be written.
 */
export type MatePickResolution =
  | {
    ok: true;
    part: {
      partName: string;
      /** The file the part is defined in: a `part()` call's, or a `definePart()` export's. */
      filePath: string;
      line: number;
      column: number;
      /** Every connector name the part already declares — a new one must differ. */
      connectorNames: string[];
      /**
       * A generated part (`definePart`), or a part a generator made: it has
       * no body a `connector()` statement could be written into.
       */
      generated: boolean;
      /**
       * The part is built in another unit than the scene reads it in. Its
       * numbers on screen are then not the numbers its own statements use.
       */
      foreignUnit: boolean;
    };
  }
  | { ok: false; reason: string };

/**
 * Resolve a face/edge pick of an assembly render to the part that owns it.
 * Read-only over a built scene.
 */
export function resolveMatePick(scene: SelectionScene, ref: PickRef): MatePickResolution {
  const index = new SelectionIndex(scene);
  let picked: Shape | null;
  let solidOwner: SceneObject | null;
  try {
    const attribution = attributePick(scene, index, ref);
    picked = attribution.picked;
    solidOwner = attribution.solidOwner;
  } finally {
    index.dispose();
  }
  if (!picked) {
    return { ok: false, reason: 'pick does not resolve to a sub-shape in the current scene' };
  }
  const enclosing = solidOwner ? scene.findEnclosingPart(solidOwner) : null;
  if (!(enclosing instanceof Part)) {
    return { ok: false, reason: 'the picked geometry lies outside any part() — a mate connector attaches to a part' };
  }
  const location = enclosing.getSourceLocation();
  if (!location) {
    return { ok: false, reason: 'the picked part has no source location — re-render and try again' };
  }
  return {
    ok: true,
    part: {
      partName: enclosing.partName,
      filePath: location.filePath,
      line: location.line,
      column: location.column,
      connectorNames: enclosing.getDeclaredConnectors().map(c => c.connectorName),
      generated: enclosing.generatedBy !== undefined || enclosing.generatedVariant !== undefined,
      foreignUnit: enclosing.getDefinitionUnit() !== enclosing.getTargetUnit(),
    },
  };
}

/**
 * A connector a mate dialog made (`.implicit()`) that a mate of the scene
 * reads, as its statement is found in the source: the name it registers and
 * where the statement stands — in a part's file, or in the assembly's own
 * for one declared on a definition.
 */
export type ImplicitMateConnector = {
  name: string;
  filePath: string;
  line: number;
  column: number;
};

/**
 * Every implicit connector the scene's mates read, each once. A removal in
 * the assembly asks this before it runs: a connector on the list that
 * nothing reads afterwards goes with it.
 */
export function implicitMateConnectors(scene: AssemblyScene): ImplicitMateConnector[] {
  const out: ImplicitMateConnector[] = [];
  const seen = new Set<string>();
  for (const mate of scene.getMates()) {
    for (const side of [mate.connectorA, mate.connectorB]) {
      const connector = side?.connector;
      // A copy stands or falls with its seed's copy() statement, not with a mate.
      if (!connector || !connector.isImplicit() || connector.copySlot() !== undefined) {
        continue;
      }
      const location = connector.getSourceLocation();
      if (!location) {
        continue;
      }
      const key = `${location.filePath}:${location.line}:${connector.connectorName}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      out.push({ name: connector.connectorName, filePath: location.filePath, line: location.line, column: location.column });
    }
  }
  return out;
}
