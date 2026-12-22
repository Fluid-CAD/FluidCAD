// What a provider reads of the rendered model (`context.model`): in a part
// file its parts and the solids outside every part, in an assembly its part
// templates, each once, with its instances and sub-assemblies. The scenes
// here are real renders, and the model is read the way a provider reads it,
// through a query.

import { describe, it, expect, afterEach } from "vitest";
import { setupOC, render } from "../setup.js";
import { getSceneManager } from "../../scene-manager.js";
import type { Scene } from "../../rendering/scene.js";
import sketch from "../../core/sketch.js";
import extrude from "../../core/extrude.js";
import select from "../../core/select.js";
import part from "../../core/part.js";
import param from "../../core/param.js";
import property from "../../core/property.js";
import configurations from "../../core/configurations.js";
import assembly from "../../core/assembly.js";
import insert from "../../core/insert.js";
import connector from "../../core/connector.js";
import expose from "../../core/expose.js";
import mate from "../../core/mate.js";
import replicate from "../../core/replicate.js";
import { face } from "../../filters/index.js";
import { testRect } from "../helpers/profiles.js";
import { defineProvider, type ProviderContext } from "../../sdk/provider.js";
import { Providers } from "../../sdk/provider-registry.js";
import { ProviderModels, type ProviderModel } from "../../sdk/provider-model.js";
import { ShapeOps } from "../../oc/shape-ops.js";

const ROOT = "/ws";

/** A provider that hands back the model it was given, so a test reads it as a provider does. */
const modelOf = defineProvider<unknown, ProviderModel>({ id: "test-model", compute: ({ model }: ProviderContext) => model });

/** The size of the box round `solids`, rounded. */
function sizeOf(solids: readonly { getShape(): unknown }[]): number[] {
  const box = ShapeOps.unionBoundingBoxes(solids.map(solid => ShapeOps.getExactBoundingBox(solid as never)));
  return [box.maxX - box.minX, box.maxY - box.minY, box.maxZ - box.minZ].map(value => Math.round(value * 1e6) / 1e6);
}

/** A `w` × `d` × `h` block: a rectangle on XY, extruded. */
function block(w: number, d: number, h: number): void {
  sketch("xy", () => { testRect(w, d); });
  extrude(h);
}

describe("the provider model", () => {
  setupOC();

  const unregisters: (() => void)[] = [];
  function query(scene: Scene, root: string | null = ROOT): ProviderModel {
    if (unregisters.length === 0) {
      unregisters.push(Providers.register(modelOf));
    }
    return Providers.query(scene, scene.unit, modelOf.id, undefined, { root }) as ProviderModel;
  }

  afterEach(() => {
    while (unregisters.length > 0) {
      unregisters.pop()!();
    }
  });

  describe("of a part file", () => {
    /** Two parts, the plate in steel with two properties, and a block outside every part. */
    function partFile(): Scene {
      const scene = getSceneManager().startScene();
      part("Plate", () => {
        block(40, 20, 5);
        property("Finish", "finish", "oak");
        property("Holes", "holes", [6, 8]);
      }).material("fluidcad-steel-1020").setSourceLocation({ filePath: `${ROOT}/parts/plate.part.js`, line: 3, column: 1 });
      part("Pin", () => {
        block(6, 6, 12);
      });
      block(10, 10, 30);
      render();
      return scene;
    }

    it("lists each part() with its solids, material, properties and file, and the solids outside every part", () => {
      const model = query(partFile());
      expect(model.kind).toBe("part");
      const [plate, pin] = model.parts();
      expect(model.parts()).toHaveLength(2);
      expect(plate).toMatchObject({
        name: "Plate",
        file: "parts/plate.part.js",
        material: "fluidcad-steel-1020",
        properties: { finish: "oak", holes: [6, 8] },
        configuration: null,
      });
      expect(plate.solids).toHaveLength(1);
      expect(sizeOf(plate.solids)).toEqual([40, 20, 5]);
      // A part with no location (written in no script) has no file, and no material or property.
      expect(pin).toMatchObject({ name: "Pin", file: null, material: null, properties: {}, configuration: null });
      expect(sizeOf(pin.solids)).toEqual([6, 6, 12]);

      expect(model.solids()).toHaveLength(1);
      expect(sizeOf(model.solids())).toEqual([10, 10, 30]);
      expect(model.instances()).toEqual([]);
      expect(model.occurrences()).toEqual([]);
      expect(model.mates()).toEqual([]);
      expect(model.solution()).toBeNull();
    });

    it("names each part by its render's id and each solid by the id a page names it by", () => {
      const scene = partFile();
      const [plate] = query(scene).parts();
      const object = scene.getAllSceneObjects().find(candidate => candidate.getType() === "part" && candidate.getParent() === null)!;
      expect(plate.id).toBe(object.id);
      expect(plate.solids[0].id).toBe(object.getShapes(undefined, "solid")[0].id);
    });

    it("is one model per scene, its lists worked out once, read-only", () => {
      const scene = partFile();
      const model = query(scene);
      expect(ProviderModels.of(scene, ROOT)).toBe(model);
      expect(model.parts()).toBe(model.parts());
      expect(Object.isFrozen(model.parts())).toBe(true);
      expect(Object.isFrozen(model.parts()[0])).toBe(true);
      expect(Object.isFrozen(model.parts()[0].properties)).toBe(true);
      expect(() => { (model.parts() as unknown[]).push(null); }).toThrow();
    });

    it("has no file for a part without a known project root, and the scene manager tells its own root", () => {
      const scene = partFile();
      expect(query(scene, null).parts()[0].file).toBeNull();

      const manager = getSceneManager();
      const before = manager.rootPath;
      manager.rootPath = `${ROOT}/parts`;
      try {
        expect(manager.query<ProviderModel>(scene, modelOf.id).parts()[0].file).toBe("plate.part.js");
      } finally {
        manager.rootPath = before;
      }
    });
  });

  describe("of an assembly", () => {
    /** A part with three seats along its top, for a block to sit on. */
    function rail() {
      return part("rail", () => {
        block(100, 20, 10);
        connector("s1", select(face().planar().onPlane("xy", 10))).offset(-30, 0, 0);
        connector("s2", select(face().planar().onPlane("xy", 10)));
        connector("s3", select(face().planar().onPlane("xy", 10))).offset(30, 0, 0);
      }).material("fluidcad-aluminium-6061").setSourceLocation({ filePath: `${ROOT}/rail.part.js`, line: 1, column: 1 });
    }

    /** A block that sits on its bottom face, and comes in a long configuration. */
    function seat() {
      return part("seat", () => {
        configurations({ Long: { Length: 40 } });
        const length = param("Length", 20) as number;
        block(length, 20, 10);
        connector("bottom", select(face().planar().onPlane("xy", 0)));
        property("Grain", "grain", "x");
      }).setSourceLocation({ filePath: `${ROOT}/parts/seat.part.js`, line: 1, column: 1 });
    }

    /**
     * A rail, a seat mated on it and replicated onto a second place, a long
     * seat, and a drawer sub-assembly holding a knob and a sub-assembly of
     * its own holding another seat.
     */
    function rig(): Scene {
      getSceneManager().startScene();
      const scene = getSceneManager().startAssemblyScene();
      const railPart = rail();
      const seatPart = seat();
      const knob = part("knob", () => { block(5, 5, 5); });
      const base = insert(railPart).grounded();
      const first = insert(seatPart);
      mate("fastened", first.connectors.bottom, base.connectors.s1);
      replicate(first, [base.connectors.s1], [[base.connectors.s2]]);
      insert(seatPart, "Long").name("long seat");
      const inner = assembly("tray", () => ({ seat: insert(seatPart) }));
      insert(assembly("drawer", () => ({ knob: insert(knob), tray: insert(inner) }))).name("top drawer");
      render();
      return scene;
    }

    it("lists each part template once, in the order first inserted, two configurations of a part as two", () => {
      const model = query(rig());
      expect(model.kind).toBe("assembly");
      expect(model.parts().map(p => [p.name, p.configuration, p.file])).toEqual([
        ["rail", null, "rail.part.js"],
        ["seat", null, "parts/seat.part.js"],
        ["seat", "Long", "parts/seat.part.js"],
        ["knob", null, null],
      ]);
      const [railTemplate, seatTemplate, longSeat] = model.parts();
      expect(railTemplate.material).toBe("fluidcad-aluminium-6061");
      expect(seatTemplate.properties).toEqual({ grain: "x" });
      // In the part's own frame: the template's solid, wherever an instance places it.
      expect(sizeOf(seatTemplate.solids)).toEqual([20, 20, 10]);
      expect(sizeOf(longSeat.solids)).toEqual([40, 20, 10]);
      expect(seatTemplate.id).not.toBe(longSeat.id);
      expect(model.solids()).toEqual([]);
    });

    it("lists every instance, nested ones and replicas included, each with the template it is of", () => {
      const model = query(rig());
      const [railTemplate, seatTemplate, longSeat, knob] = model.parts();
      expect(model.instances().map(i => [i.id, i.name, i.owner, i.part.name, i.replica])).toEqual([
        ["inst-0", "rail", "", "rail", false],
        ["inst-1", "seat", "", "seat", false],
        ["inst-2", "seat (2)", "", "seat", true],
        ["inst-3", "long seat", "", "seat", false],
        ["asm-0/inst-0", "knob", "asm-0", "knob", false],
        ["asm-0/asm-0/inst-0", "seat", "asm-0/asm-0", "seat", false],
      ]);
      const parts = model.instances().map(i => i.part);
      expect(parts).toEqual([railTemplate, seatTemplate, seatTemplate, longSeat, knob, seatTemplate]);
      expect(parts[1]).toBe(seatTemplate);
      expect(parts[5]).toBe(seatTemplate);
    });

    it("lists the sub-assemblies, a parent before its children", () => {
      const model = query(rig());
      expect(model.occurrences()).toEqual([
        { id: "asm-0", name: "top drawer", assembly: "drawer", parent: "" },
        { id: "asm-0/asm-0", name: "tray", assembly: "tray", parent: "asm-0" },
      ]);
    });

    it("lists the mates as they are written, the replicated one included, each side with its instance", () => {
      const model = query(rig());
      const [, first, second] = model.instances();
      const [base] = model.instances();
      expect(model.mates()).toEqual([
        {
          id: "mate-0", name: null, owner: "", type: "fastened",
          a: { kind: "connector", instance: first, name: "bottom" },
          b: { kind: "connector", instance: base, name: "s1" },
          rotate: 0, flip: false, offset: [0, 0, 0], limits: null, propagate: true, replica: false,
        },
        {
          id: "mate-1", name: null, owner: "", type: "fastened",
          a: { kind: "connector", instance: second, name: "bottom" },
          b: { kind: "connector", instance: base, name: "s2" },
          rotate: 0, flip: false, offset: [0, 0, 0], limits: null, propagate: true, replica: true,
        },
      ]);
      // The very objects instances() lists, so mates are joined to instances by identity.
      expect(model.mates()[0].a.instance).toBe(first);
      expect(model.mates()[1].b.instance).toBe(base);
      expect(model.mates()).toBe(model.mates());
      expect(Object.isFrozen(model.mates())).toBe(true);
      expect(Object.isFrozen(model.mates()[0].a)).toBe(true);
    });

    it("tells a mate's name, options, assembly connector and the sub-assembly it is written in", () => {
      getSceneManager().startScene();
      const scene = getSceneManager().startAssemblyScene();
      const railPart = rail();
      const seatPart = seat();
      const post = connector("post", [0, 0, 50]);
      const base = insert(railPart);
      mate("fastened", base.connectors.s2, post).name("stand");
      const slide = insert(seatPart);
      mate("slider", slide.connectors.bottom, base.connectors.s1).name("carriage").offset(0, 0, 4).limits(-10, 25).rotate(90).flip();
      insert(assembly("pair", () => {
        const lower = insert(railPart).grounded();
        const upper = insert(seatPart);
        mate("revolute", upper.connectors.bottom, lower.connectors.s3).limits(-45, 45);
        return {};
      }));
      render();
      const model = query(scene);
      const byId = new Map(model.instances().map(i => [i.id, i]));
      expect(model.mates()).toEqual([
        {
          id: "mate-0", name: "stand", owner: "", type: "fastened",
          a: { kind: "connector", instance: byId.get("inst-0"), name: "s2" },
          b: { kind: "assembly-connector", instance: null, name: "post" },
          rotate: 0, flip: false, offset: [0, 0, 0], limits: null, propagate: true, replica: false,
        },
        {
          id: "mate-1", name: "carriage", owner: "", type: "slider",
          a: { kind: "connector", instance: byId.get("inst-1"), name: "bottom" },
          b: { kind: "connector", instance: byId.get("inst-0"), name: "s1" },
          rotate: 90, flip: true, offset: [0, 0, 4], limits: [-10, 25], propagate: true, replica: false,
        },
        {
          id: "asm-0/mate-0", name: null, owner: "asm-0", type: "revolute",
          a: { kind: "connector", instance: byId.get("asm-0/inst-1"), name: "bottom" },
          b: { kind: "connector", instance: byId.get("asm-0/inst-0"), name: "s3" },
          rotate: 0, flip: false, offset: [0, 0, 0], limits: [-45, 45], propagate: true, replica: false,
        },
      ]);
    });

    it("tells a tangent mate's sides as the geometry each part exposed", () => {
      getSceneManager().startScene();
      const scene = getSceneManager().startAssemblyScene();
      const slab = part("slab", () => {
        block(20, 20, 10);
        expose("top", select(face().planar().onPlane("xy", 10)));
      });
      const lower = insert(slab).grounded();
      const upper = insert(slab);
      mate("tangent", upper.features.top, lower.features.top).noPropagate();
      render();
      const model = query(scene);
      const [first, second] = model.instances();
      expect(model.mates()).toEqual([
        {
          id: "mate-0", name: null, owner: "", type: "tangent",
          a: { kind: "exposed", instance: second, name: "top" },
          b: { kind: "exposed", instance: first, name: "top" },
          rotate: 0, flip: false, offset: [0, 0, 0], limits: null, propagate: false, replica: false,
        },
      ]);
    });

    it("tells where the mates put each instance, and how each mate came out", () => {
      const scene = rig();
      const model = query(scene);
      const solution = model.solution()!;
      expect(solution.status).toBe("okay");
      expect(solution.error).toBeNull();
      expect(solution.dof).toBe((scene as unknown as { getSolution(): { dof: number } }).getSolution().dof);
      expect(solution.poses.map(pose => pose.instance)).toEqual(model.instances());
      const [base, first, second] = model.instances();
      // The rail stays where it was inserted; each seat sits on its place of the rail's top, 10 up.
      expect(solution.poseOf(base).position).toEqual([0, 0, 0]);
      expect(solution.poseOf(second).position[0] - solution.poseOf(first).position[0]).toBeCloseTo(30, 6);
      expect(solution.poseOf(first).position[2]).toBeCloseTo(10, 6);
      expect(solution.poseOf(second).position[2]).toBeCloseTo(10, 6);
      // The turn twice over: a unit quaternion, and the directions the part's axes point along.
      const pose = solution.poseOf(first);
      expect(Math.hypot(...pose.quaternion)).toBeCloseTo(1, 9);
      expect(pose.axes[2][2]).toBeCloseTo(1, 6);
      expect(solution.poseOf(first)).toBe(solution.poses[1]);
      expect(solution.mates.map(state => [state.mate, state.status, state.value, state.outsideLimits, state.gap, state.gapAxis, state.tilt])).toEqual([
        [model.mates()[0], "satisfied", null, false, null, null, null],
        [model.mates()[1], "satisfied", null, false, null, null, null],
      ]);
      expect(solution.stateOf(model.mates()[1])).toBe(solution.mates[1]);
      expect(model.solution()).toBe(solution);
      expect(Object.isFrozen(solution)).toBe(true);
      expect(Object.isFrozen(solution.poses[0].axes[0])).toBe(true);
      expect(() => solution.poseOf({ ...base })).toThrow(/model\.instances\(\)/);
    });

    it("tells a joint's value against its limits, and a mate the assembly cannot close", () => {
      getSceneManager().startScene();
      const scene = getSceneManager().startAssemblyScene();
      const railPart = rail();
      const seatPart = seat();
      const base = insert(railPart).grounded();
      const slide = insert(seatPart);
      mate("slider", slide.connectors.bottom, base.connectors.s2).limits(5, 25);
      const stuck = insert(seatPart);
      mate("fastened", stuck.connectors.bottom, base.connectors.s1);
      mate("fastened", stuck.connectors.bottom, base.connectors.s3);
      render();
      const model = query(scene);
      const solution = model.solution()!;
      expect(solution.status).toBe("inconsistent");
      const [travel, ...torn] = solution.mates;
      expect(travel.status).toBe("satisfied");
      expect(travel.value).toBeGreaterThanOrEqual(5 - 1e-6);
      expect(travel.value).toBeLessThanOrEqual(25 + 1e-6);
      expect(travel.outsideLimits).toBe(false);
      const failed = torn.filter(state => state.status === "failed");
      expect(failed.length).toBeGreaterThan(0);
      for (const state of failed) {
        expect(state.gap).toBeGreaterThan(0);
        expect(state.gapAxis).toBe("x");
        expect(state.tilt).toBeCloseTo(0, 6);
      }
    });

    it("names each mate by the id the scene gives it", () => {
      const scene = rig();
      const ids = (scene as unknown as { getMates(): { mateId: string }[] }).getMates().map(m => m.mateId);
      expect(query(scene).mates().map(m => m.id)).toEqual(ids);
    });

    it("names each instance by the id the scene gives it", () => {
      const scene = rig();
      const ids = (scene as unknown as { getInstances(): { instanceId: string }[] }).getInstances().map(i => i.instanceId);
      expect(query(scene).instances().map(i => i.id)).toEqual(ids);
    });
  });

  describe("a part's file", () => {
    it("is relative to the project's root, with forward slashes, and null outside it", () => {
      expect(ProviderModels.relative("/ws/parts/plate.part.js", "/ws")).toBe("parts/plate.part.js");
      expect(ProviderModels.relative("/ws/plate.part.js", "/ws/")).toBe("plate.part.js");
      expect(ProviderModels.relative("virtual:live-render:/ws/plate.part.js", "/ws")).toBe("plate.part.js");
      expect(ProviderModels.relative("C:\\proj\\parts\\plate.part.js", "c:/proj")).toBe("parts/plate.part.js");
      expect(ProviderModels.relative("/ws2/plate.part.js", "/ws")).toBeNull();
      expect(ProviderModels.relative("/elsewhere/plate.part.js", "/ws")).toBeNull();
      expect(ProviderModels.relative("/ws", "/ws")).toBeNull();
      expect(ProviderModels.relative("/ws/plate.part.js", null)).toBeNull();
      expect(ProviderModels.relative(null, "/ws")).toBeNull();
    });
  });
});
