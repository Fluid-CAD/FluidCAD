import { describe, it, expect } from "vitest";
import { setupOC, render } from "../setup.js";
import { getSceneManager } from "../../scene-manager.js";
import sketch from "../../core/sketch.js";
import extrude from "../../core/extrude.js";
import part from "../../core/part.js";
import insert from "../../core/insert.js";
import { } from "../../core/2d/index.js";
import { Part } from "../../features/part.js";
import { AssemblyScene } from "../../rendering/assembly-scene.js";
import { synthesizeApplyFeature } from "../../selection/explain.js";
import { suggestConnectorAnchors, suggestConnectorFrames } from "../../selection/connector-anchors.js";
import { resolveMatePick } from "../../selection/mate-pick.js";
import connector from "../../core/connector.js";
import select from "../../core/select.js";
import { face } from "../../filters/index.js";
import { faceRefsWhere, findSolid, setLocation } from "./pick-helpers.js";
import type { PickRef } from "../../selection/types.js";
import { testRect } from "../helpers/profiles.js";

const ASSEMBLY_FILE = "/ws/rig.assembly.js";

/**
 * Connector synthesis under an ASSEMBLY render: the Connector tool works on
 * assembly scenes too, but the statement always lands in the picked part's
 * own file (connectors are part-owned — assembly-scoped connectors were
 * removed). An assembly with two instances of a 100×50×30 box part; the
 * part's statements carry part-file locations, the inserts assembly-file
 * ones.
 */
describe("connector synthesis on an assembly render", () => {
  setupOC();

  function makeAssembly(): { scene: AssemblyScene; topFace: PickRef } {
    getSceneManager().startAssemblyScene();
    const p = part("housing", () => {
      sketch("xy", () => {
          testRect(100, 50);
        });
      const e = extrude(30);
      setLocation(e, 5);
    }) as unknown as Part;
    setLocation(p, 2);
    const a = insert(p);
    a.record.sourceLocation = { filePath: ASSEMBLY_FILE, line: 3, column: 0 };
    const b = insert(p);
    b.record.sourceLocation = { filePath: ASSEMBLY_FILE, line: 4, column: 0 };
    const rendered = render() as AssemblyScene;
    const solid = findSolid(rendered);
    const tops = faceRefsWhere(solid, m => Math.abs(m.z - 30) < 1e-6);
    expect(tops).toHaveLength(1);
    return { scene: rendered, topFace: tops[0] };
  }

  it("targets the picked part's own file, not the assembly file", () => {
    const { scene, topFace } = makeAssembly();
    const result = synthesizeApplyFeature(scene, [topFace], 'connector', 'mount');
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.spec.connector?.part).toEqual({ line: 2, column: 0 });
      expect(result.spec.filePath).toBe('/ws/model.fluid.js');
    }
  });

  it("suggests anchors with the part file and a part-unique default name", () => {
    const { scene, topFace } = makeAssembly();
    const suggestion = suggestConnectorAnchors(scene, topFace);
    expect(suggestion.ok).toBe(true);
    if (suggestion.ok) {
      expect(suggestion.defaultName).toBe('c1');
      expect(suggestion.filePath).toBe('/ws/model.fluid.js');
      expect(suggestion.anchors.length).toBeGreaterThan(0);
    }
  });

  it("names the part a pick belongs to, with the connector names it holds", () => {
    const { scene, topFace } = makeAssembly();
    const resolution = resolveMatePick(scene, topFace);
    expect(resolution).toEqual({
      ok: true,
      part: {
        partName: 'housing',
        filePath: '/ws/model.fluid.js',
        line: 2,
        column: 0,
        connectorNames: [],
        generated: false,
        foreignUnit: false,
      },
    });
  });

  it("synthesizes a variable-free selector when no statement may be bound", () => {
    // The form an assembly writes for a part it cannot edit: the selector
    // has to stand on its own, with no part-file variable in it.
    const { scene, topFace } = makeAssembly();
    const result = synthesizeApplyFeature(scene, [topFace], 'connector', 'mount', [], {
      bindable: () => false,
      connector: { anchor: { kind: 'center' } },
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.args.startsWith('select(')).toBe(true);
      expect(result.args.endsWith('.center()')).toBe(true);
      expect(result.args).not.toContain('{{');
      // The one producer left only anchors the statement; nothing is bound to a variable.
      expect(result.spec.producers.every(producer => producer.bind === false)).toBe(true);
    }
  });
});

describe("hover anchors over a part that already has connectors", () => {
  setupOC();

  function makeAssembly(): { scene: AssemblyScene; topFace: PickRef; bottomFace: PickRef } {
    getSceneManager().startAssemblyScene();
    const p = part("housing", () => {
      sketch("xy", () => {
          testRect(100, 50);
        });
      const e = extrude(30);
      setLocation(e, 5);
      connector("lid", select(face().planar().onPlane("xy", 30)).center());
      connector("raised", select(face().planar().onPlane("xy", 0)).center()).offset(0, 0, 4);
    }) as unknown as Part;
    setLocation(p, 2);
    insert(p);
    const rendered = render() as AssemblyScene;
    const solid = findSolid(rendered);
    const tops = faceRefsWhere(solid, m => Math.abs(m.z - 30) < 1e-6);
    const bottoms = faceRefsWhere(solid, m => Math.abs(m.z) < 1e-6);
    expect(tops).toHaveLength(1);
    expect(bottoms).toHaveLength(1);
    return { scene: rendered, topFace: tops[0], bottomFace: bottoms[0] };
  }

  it("reports the connector standing on the hovered anchor", () => {
    const { scene, topFace } = makeAssembly();
    const frames = suggestConnectorFrames(scene, topFace);
    expect(frames.ok).toBe(true);
    if (frames.ok) {
      expect(frames.anchors[0].existing).toEqual({ name: 'lid' });
      // The default name steps over the names taken.
      expect(frames.defaultName).toBe('c1');
    }
  });

  it("reports none where a connector stands off the anchor", () => {
    const { scene, bottomFace } = makeAssembly();
    const frames = suggestConnectorFrames(scene, bottomFace);
    expect(frames.ok).toBe(true);
    if (frames.ok) {
      expect(frames.anchors[0].existing).toBeUndefined();
    }
  });

  it("lists the part's connector names for a new one to avoid", () => {
    const { scene, topFace } = makeAssembly();
    const resolution = resolveMatePick(scene, topFace);
    expect(resolution.ok && resolution.part.connectorNames).toEqual(['lid', 'raised']);
  });
});
